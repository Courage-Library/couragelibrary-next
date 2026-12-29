/**
 * CA-8.1 (migration 195): the run log of the scheduled Current Affairs sync — types, the store interface, and the PURE
 * rules for health (OK / WARN / ALERT) and for the workflow alert. Counts and stable codes only: no headline, link,
 * host, key or person ever enters a row, an answer or a log line.
 *
 * Health (Step 0 §2, owner-approved):
 *   ALERT  the switch is on and there has been no successful real run in 26 h (once the log is older than 26 h),
 *          or the last run was ABORTED, or the last 3 real runs all FAILED
 *   WARN   the last run was PARTIAL or FAILED, or a RUNNING run is older than 10 minutes (stale),
 *          or the switch is on and no run has been logged yet
 *   OK     otherwise
 * A successful run = a REAL (not dry) run that ended COMPLETED or PARTIAL.
 */

export const CA_SYNC_STALE_MS = 10 * 60 * 1000;
export const CA_SYNC_NO_SUCCESS_ALERT_MS = 26 * 60 * 60 * 1000;
export const CA_SYNC_RETENTION_DAYS = 90;
export const CA_SYNC_FAILED_IN_A_ROW = 3;

export type CaSyncTrigger = 'schedule' | 'manual' | 'qa';
export type CaSyncRunStatus = 'RUNNING' | 'COMPLETED' | 'PARTIAL' | 'FAILED' | 'ABORTED' | 'SKIPPED' | 'STALE';
export type CaSyncItemOutcome = 'DRAFT_CREATED' | 'REJECTED' | 'DUPLICATE' | 'FAILED';
export type CaSyncGate = 'ADAPTER' | 'GATE_1' | 'GATE_2' | 'GATE_3' | 'GATE_4' | 'GATE_5';

export interface CaSyncRunCounts {
  inspected: number;
  drafted: number;
  recovered: number;
  duplicates: number;
  rejected: number;
  failed: number;
  retries: number;
  rejected_adapter: number;
  rejected_gate1: number;
  rejected_gate2: number;
  rejected_gate3: number;
  rejected_gate4: number;
  gate_read_failures: number;
  feed_files_read: number;
}

export const EMPTY_COUNTS: Readonly<CaSyncRunCounts> = Object.freeze({
  inspected: 0,
  drafted: 0,
  recovered: 0,
  duplicates: 0,
  rejected: 0,
  failed: 0,
  retries: 0,
  rejected_adapter: 0,
  rejected_gate1: 0,
  rejected_gate2: 0,
  rejected_gate3: 0,
  rejected_gate4: 0,
  gate_read_failures: 0,
  feed_files_read: 0,
});

export interface CaSyncItemRow {
  feed: string;
  external_key: string;
  payload_checksum: string;
  outcome: CaSyncItemOutcome;
  recovered: boolean;
  gate: CaSyncGate | null;
  error_code: string | null;
  attempts: number;
  article_id: string | null;
}

/** One run as the health check reads it (no ids). */
export interface CaSyncRunRow extends CaSyncRunCounts {
  started_at: string;
  ended_at: string | null;
  trigger: CaSyncTrigger;
  status: CaSyncRunStatus;
  dry_run: boolean;
  error_code: string | null;
}

export type StartRunResult = { ok: true; runId: string } | { ok: false; lockHeld: true };

/**
 * What the scheduled sync needs from the database. Every method THROWS on a read / write failure (never a silent 0).
 * Production: services/current-affairs-sync-log.service.ts (Supabase, service role). The live gate uses an SQL copy.
 */
export interface CaSyncLogStore {
  /** RUNNING rows started before `cutoffIso` → STALE (ended now). Returns how many. */
  markStale(cutoffIso: string): Promise<number>;
  /** Inserts a RUNNING row; the single-RUNNING index refuses a second one (→ lockHeld). */
  startRun(trigger: CaSyncTrigger, dryRun: boolean): Promise<StartRunResult>;
  /** A run that never took the lock (status SKIPPED, ended at once). */
  logSkipped(trigger: CaSyncTrigger, dryRun: boolean, errorCode: string): Promise<void>;
  /** "external_key|payload_checksum" of the given keys that already have a final outcome (DRAFT_CREATED / REJECTED / DUPLICATE). */
  decidedKeys(feed: string, externalKeys: string[]): Promise<Set<string>>;
  /** Writes one decided item. A clash on the item key is not an error: answers { duplicateKey: true }. */
  writeItem(runId: string, item: CaSyncItemRow): Promise<{ duplicateKey: boolean }>;
  /** Ends the RUNNING row. */
  finishRun(runId: string, status: Exclude<CaSyncRunStatus, 'RUNNING' | 'SKIPPED' | 'STALE'>, counts: CaSyncRunCounts, errorCode: string | null): Promise<void>;
  /** Deletes runs (and, by cascade, their items) that started before `cutoffIso`. Returns how many runs. */
  purgeBefore(cutoffIso: string): Promise<number>;
  /** Runs started at or after `sinceIso`, newest first (at most `limit`). */
  recentRuns(sinceIso: string, limit: number): Promise<CaSyncRunRow[]>;
  /** started_at of the newest successful real run (COMPLETED / PARTIAL, not dry), or null. */
  lastSuccessAt(): Promise<string | null>;
  /** started_at of the oldest run in the log, or null when the log is empty. */
  oldestRunAt(): Promise<string | null>;
}

export const isSuccess = (r: Pick<CaSyncRunRow, 'status' | 'dry_run'>) => !r.dry_run && (r.status === 'COMPLETED' || r.status === 'PARTIAL');

export type CaSyncHealthLevel = 'OK' | 'WARN' | 'ALERT';

export interface CaSyncRunLogHealth {
  level: CaSyncHealthLevel;
  /** Stable reason codes (e.g. NO_SUCCESS_26H, LAST_RUN_ABORTED, FAILED_3_IN_A_ROW, LAST_RUN_PARTIAL, STALE_RUN). */
  reasons: string[];
  lastRun: { startedAt: string; status: CaSyncRunStatus; dryRun: boolean; trigger: CaSyncTrigger; errorCode: string | null; counts: CaSyncRunCounts } | null;
  lastSuccessAt: string | null;
  lastSuccessAgeMs: number | null;
  runsLast24h: number;
  /** Rejects per gate over the last 7 days (real runs). */
  rejects7d: { adapter: number; gate1: number; gate2: number; gate3: number; gate4: number; duplicates: number; failed: number };
  staleRunning: boolean;
}

/** Pure: the run-log health from the rows the store returned (`runs7d` newest first). */
export function computeRunLogHealth(input: {
  nowMs: number;
  switchOn: boolean;
  runs7d: CaSyncRunRow[];
  lastSuccessAt: string | null;
  oldestRunAt: string | null;
}): CaSyncRunLogHealth {
  const { nowMs, switchOn } = input;
  const runs = input.runs7d.filter((r) => r && typeof r.started_at === 'string');
  const t = (iso: string | null) => (iso ? Date.parse(iso) : NaN);
  const reasons: string[] = [];
  const ended = runs.filter((r) => r.status !== 'RUNNING' && r.status !== 'SKIPPED' && r.status !== 'STALE');
  const last = ended[0] || null;
  const staleRunning = runs.some((r) => r.status === 'RUNNING' && nowMs - t(r.started_at) > CA_SYNC_STALE_MS);
  const lastSuccessMs = t(input.lastSuccessAt);
  const lastSuccessAgeMs = Number.isFinite(lastSuccessMs) ? Math.max(0, nowMs - lastSuccessMs) : null;
  const oldestMs = t(input.oldestRunAt);

  let alert = false;
  let warn = false;
  if (switchOn && Number.isFinite(oldestMs) && nowMs - oldestMs > CA_SYNC_NO_SUCCESS_ALERT_MS && (lastSuccessAgeMs === null || lastSuccessAgeMs > CA_SYNC_NO_SUCCESS_ALERT_MS)) {
    alert = true;
    reasons.push('NO_SUCCESS_26H');
  }
  if (last && last.status === 'ABORTED') {
    alert = true;
    reasons.push('LAST_RUN_ABORTED');
  }
  const real = ended.filter((r) => !r.dry_run);
  if (real.length >= CA_SYNC_FAILED_IN_A_ROW && real.slice(0, CA_SYNC_FAILED_IN_A_ROW).every((r) => r.status === 'FAILED')) {
    alert = true;
    reasons.push('FAILED_3_IN_A_ROW');
  }
  if (last && last.status === 'PARTIAL') {
    warn = true;
    reasons.push('LAST_RUN_PARTIAL');
  }
  if (last && last.status === 'FAILED' && !reasons.includes('FAILED_3_IN_A_ROW')) {
    warn = true;
    reasons.push('LAST_RUN_FAILED');
  }
  if (staleRunning) {
    warn = true;
    reasons.push('STALE_RUN');
  }
  if (switchOn && runs.length === 0 && !Number.isFinite(oldestMs)) {
    warn = true;
    reasons.push('NO_RUN_YET');
  }

  const rejects7d = { adapter: 0, gate1: 0, gate2: 0, gate3: 0, gate4: 0, duplicates: 0, failed: 0 };
  for (const r of real) {
    rejects7d.adapter += r.rejected_adapter || 0;
    rejects7d.gate1 += r.rejected_gate1 || 0;
    rejects7d.gate2 += r.rejected_gate2 || 0;
    rejects7d.gate3 += r.rejected_gate3 || 0;
    rejects7d.gate4 += r.rejected_gate4 || 0;
    rejects7d.duplicates += r.duplicates || 0;
    rejects7d.failed += r.failed || 0;
  }

  return {
    level: alert ? 'ALERT' : warn ? 'WARN' : 'OK',
    reasons,
    lastRun: last
      ? { startedAt: last.started_at, status: last.status, dryRun: last.dry_run, trigger: last.trigger, errorCode: last.error_code, counts: countsOf(last) }
      : null,
    lastSuccessAt: Number.isFinite(lastSuccessMs) ? input.lastSuccessAt : null,
    lastSuccessAgeMs,
    runsLast24h: runs.filter((r) => nowMs - t(r.started_at) <= 24 * 60 * 60 * 1000 && r.status !== 'SKIPPED').length,
    rejects7d,
    staleRunning,
  };
}

/** Only the count fields of a row (drops everything else). */
export function countsOf(r: Partial<CaSyncRunCounts>): CaSyncRunCounts {
  const out = { ...EMPTY_COUNTS } as CaSyncRunCounts;
  for (const k of Object.keys(EMPTY_COUNTS) as Array<keyof CaSyncRunCounts>) {
    const v = Number(r[k]);
    out[k] = Number.isInteger(v) && v >= 0 ? v : 0;
  }
  return out;
}

/** The workflow's alert: the run answer says alert:true → the workflow fails → GitHub e-mails the owner (D3). */
export function alertReasons(h: Pick<CaSyncRunLogHealth, 'level' | 'reasons'>): string[] {
  return h.level === 'ALERT' ? h.reasons.filter((r) => r === 'NO_SUCCESS_26H' || r === 'LAST_RUN_ABORTED' || r === 'FAILED_3_IN_A_ROW') : [];
}

const CODE_RX = /^[A-Z0-9_]{1,64}$/;
/** A stable error code or null (anything that is not UPPER_SNAKE ≤ 64 chars is dropped, never stored). */
export function safeCode(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const head = v.split(':')[0].trim();
  return CODE_RX.test(head) ? head : null;
}
