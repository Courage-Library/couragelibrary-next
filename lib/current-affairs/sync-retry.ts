/**
 * CA-7.5a (owner-approved spec, 28 Dec 2026): the retry policy of Current Affairs machine ingestion.
 *
 * Pure: no imports, no I/O, no clock. Errors are classified by TYPED fields (HTTP status, Postgres / PostgREST code,
 * our own stable error codes, network error codes, error name), never by searching free error text.
 *
 *   retries      network errors, timeouts, HTTP 408 / 429 / 5xx, Postgres 08xxx, 40001, 40P01, 53300, 57014, 57P01
 *   never        other 4xx, malformed feed, gate rejects, duplicates (gate 5 / 23505), unknown errors
 *   aborts run   authentication, authorization, configuration (no retry: the next item would fail the same way)
 *
 * 3 attempts in all; the waits before attempts 2 and 3 are 2 s and 6 s (±20 % jitter); at most 10 s of waiting per run.
 * An item that is still failing after 3 attempts ends FAILED; a later run may try it again. A Retry-After over 10 s
 * means "not in this run".
 */

export type SyncErrorClass =
  | 'TRANSIENT'
  | 'RATE_LIMITED'
  | 'PERMANENT_VALIDATION'
  | 'DUPLICATE'
  | 'AUTHENTICATION'
  | 'AUTHORIZATION'
  | 'CONFIGURATION'
  | 'FEED_MALFORMED'
  | 'UNKNOWN';

export interface SyncErrorInput {
  /** HTTP status of a response (feed fetch or a remote call). */
  httpStatus?: number;
  /** Postgres SQLSTATE or PostgREST code (e.g. 23505, 08006, PGRST301). */
  dbCode?: string;
  /** Our own stable error code (DraftCreationResult.errorCode, FEED_MALFORMED, CONFIG_MISSING …). */
  code?: string;
  /** Error.name (AbortError / TimeoutError from fetch). */
  name?: string;
  /** Node / undici network error code (ECONNRESET, UND_ERR_CONNECT_TIMEOUT …). */
  netCode?: string;
}

export interface ClassifiedSyncError {
  cls: SyncErrorClass;
  /** May this item be tried again within the same run? */
  retry: boolean;
  /** Must the whole run stop now? */
  abortRun: boolean;
}

export const SYNC_RETRY = Object.freeze({
  maxAttempts: 3,
  /** wait before attempt 2, before attempt 3 */
  delaysMs: Object.freeze([2000, 6000]) as readonly number[],
  jitter: 0.2,
  maxTotalSleepMs: 10_000,
  fetchTimeoutMs: 10_000,
  maxRetryAfterMs: 10_000,
});

const TRANSIENT_DB_CODES = new Set(['40001', '40P01', '53300', '57014', '57P01', '57P02', '57P03']);
const TRANSIENT_NET_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'EPIPE',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
]);
/** Our own stable codes (import service, feed reader, runner). */
const OWN_CODES: Record<string, SyncErrorClass> = {
  GATE_VALIDATION_FAILED: 'PERMANENT_VALIDATION',
  GATE_READ_FAILED: 'TRANSIENT',
  INVALID_INPUT: 'PERMANENT_VALIDATION',
  DUPLICATE: 'DUPLICATE',
  FEED_MALFORMED: 'FEED_MALFORMED',
  CONFIG_MISSING: 'CONFIGURATION',
  UNAUTHENTICATED: 'AUTHENTICATION',
  FORBIDDEN: 'AUTHORIZATION',
  TIMEOUT: 'TRANSIENT',
};

function verdict(cls: SyncErrorClass): ClassifiedSyncError {
  switch (cls) {
    case 'TRANSIENT':
    case 'RATE_LIMITED':
      return { cls, retry: true, abortRun: false };
    case 'AUTHENTICATION':
    case 'AUTHORIZATION':
    case 'CONFIGURATION':
      return { cls, retry: false, abortRun: true };
    default:
      return { cls, retry: false, abortRun: false };
  }
}

/** Classifies one failure. The first typed field that decides wins: own code, DB code, HTTP status, network, name. */
export function classifySyncError(e: SyncErrorInput): ClassifiedSyncError {
  if (e.code && Object.prototype.hasOwnProperty.call(OWN_CODES, e.code)) return verdict(OWN_CODES[e.code]);

  const db = e.dbCode;
  if (db) {
    if (db.startsWith('08') || TRANSIENT_DB_CODES.has(db)) return verdict('TRANSIENT');
    if (db === '23505') return verdict('DUPLICATE');
    if (db.startsWith('23') || db.startsWith('22')) return verdict('PERMANENT_VALIDATION');
    if (db === '42501') return verdict('AUTHORIZATION');
    if (db === 'PGRST301' || db === 'PGRST302') return verdict('AUTHENTICATION');
    if (db === '42P01' || db === '42703' || db === '42883' || db === 'PGRST202' || db === 'PGRST204' || db === 'PGRST205') return verdict('CONFIGURATION');
  }

  const s = e.httpStatus;
  if (typeof s === 'number' && s > 0) {
    if (s === 401) return verdict('AUTHENTICATION');
    if (s === 403) return verdict('AUTHORIZATION');
    if (s === 404 || s === 410) return verdict('CONFIGURATION');
    if (s === 408) return verdict('TRANSIENT');
    if (s === 429) return verdict('RATE_LIMITED');
    if (s >= 500 && s <= 599) return verdict('TRANSIENT');
    if (s >= 400 && s <= 499) return verdict('PERMANENT_VALIDATION');
  }

  if (e.netCode && TRANSIENT_NET_CODES.has(e.netCode)) return verdict('TRANSIENT');
  if (e.name === 'AbortError' || e.name === 'TimeoutError') return verdict('TRANSIENT');

  return verdict('UNKNOWN');
}

/**
 * Wait (ms) after failed attempt `failedAttempt` (1-based) before the next one; null when no further attempt is allowed.
 * `rand` returns [0, 1); jitter is ±SYNC_RETRY.jitter of the base delay.
 */
export function backoffDelayMs(failedAttempt: number, rand: () => number = Math.random): number | null {
  if (!Number.isInteger(failedAttempt) || failedAttempt < 1 || failedAttempt >= SYNC_RETRY.maxAttempts) return null;
  const base = SYNC_RETRY.delaysMs[failedAttempt - 1];
  const r = Math.min(Math.max(rand(), 0), 0.999999);
  return Math.round(base * (1 - SYNC_RETRY.jitter + 2 * SYNC_RETRY.jitter * r));
}

/**
 * Retry-After header → ms, or null when absent / unparseable. A value over SYNC_RETRY.maxRetryAfterMs is returned as
 * Infinity (the caller must leave the item for a later run).
 */
export function retryAfterMs(header: string | null | undefined, nowMs?: number): number | null {
  if (header == null) return null;
  const v = String(header).trim();
  if (!v) return null;
  let ms: number;
  if (/^\d+$/.test(v)) ms = Number(v) * 1000;
  else {
    const t = Date.parse(v);
    if (!Number.isFinite(t) || nowMs === undefined) return null;
    ms = Math.max(0, t - nowMs);
  }
  return ms > SYNC_RETRY.maxRetryAfterMs ? Infinity : ms;
}

/** Per-run sleep budget: a run never waits more than SYNC_RETRY.maxTotalSleepMs in total. */
export class SleepBudget {
  private used = 0;
  constructor(private readonly limitMs: number = SYNC_RETRY.maxTotalSleepMs) {}
  /** The wait actually allowed for a requested delay (0 when the budget is spent → caller must not retry). */
  take(requestedMs: number): number {
    const left = this.limitMs - this.used;
    if (!(requestedMs > 0) || left <= 0 || requestedMs > left) return 0;
    this.used += requestedMs;
    return requestedMs;
  }
  get spentMs(): number {
    return this.used;
  }
}

/** Reads the typed fields of an unknown thrown value (never its message). */
export function errorInputOf(err: unknown): SyncErrorInput {
  if (!err || typeof err !== 'object') return {};
  const o = err as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  const cause = o.cause && typeof o.cause === 'object' ? (o.cause as Record<string, unknown>) : undefined;
  const status = typeof o.status === 'number' ? o.status : typeof o.httpStatus === 'number' ? o.httpStatus : undefined;
  const rawCode = str(o.code);
  const ownOrDb = rawCode && /^[A-Z_]+$/.test(rawCode) && !rawCode.startsWith('E') && !rawCode.startsWith('UND_ERR') ? rawCode : undefined;
  const dbLike = rawCode && (/^[0-9A-Z]{5}$/.test(rawCode) || rawCode.startsWith('PGRST')) ? rawCode : undefined;
  const net = rawCode && (rawCode.startsWith('E') || rawCode.startsWith('UND_ERR')) ? rawCode : str(cause?.code);
  return {
    httpStatus: status,
    dbCode: str(o.dbCode) ?? dbLike,
    code: str(o.errorCode) ?? (ownOrDb && !dbLike ? ownOrDb : undefined),
    name: str(o.name),
    netCode: net && TRANSIENT_NET_CODES.has(net) ? net : undefined,
  };
}
