/**
 * CA-8.1 (owner decision D7, 28 Dec 2026; host named by the owner 30 Dec 2026): the ONLY place the scheduled sync reads
 * the external news feed. The old RSS → Worker → NEWS_KV → GitHub → Pages pipeline is not touched; the app only reads
 * its public Cloudflare Pages output.
 *
 *   allow-list  https only, exactly CA_FEED_HOST, paths /latest.json and /date/DDMMYYYY.json; no query, fragment,
 *               userinfo or port; redirects are refused (fetch redirect: 'manual', any 3xx = FEED_REDIRECT)
 *   order       /latest.json first, then the date files of today and yesterday (India time) as catch-up
 *   limits      256 KiB per file (Content-Length and the bytes actually read), at most 100 items per file, 10 s per fetch
 *   shape       a JSON array of feed items (ExternalNewsFeedItem); anything else is FEED_MALFORMED
 *
 * Pure apart from the injected fetch: no DB, no env, no secrets. Errors carry a stable code and the HTTP status only —
 * never the host, the URL or any feed text.
 */
import { createHash } from 'crypto';
import type { ExternalNewsFeedItem } from '@/types/current-affairs';
import { SYNC_RETRY } from '@/lib/current-affairs/sync-retry';

export const CA_FEED_HOST = 'courage-library-news-feed.pages.dev' as const;
/** The feed's id in the run log (ca_sync_items.feed). */
export const CA_FEED_ID = 'news-feed-pages' as const;
export const CA_FEED_MAX_BYTES = 256 * 1024;
export const CA_FEED_MAX_ITEMS = 100;
/**
 * Version of the feed → payload mapping (feed adapter aliases, taxonomy rule). Part of every payload checksum, so a
 * mapping change gives earlier REJECTED items one new look; gate 5 still refuses a second draft of the same content.
 */
export const CA_FEED_MAPPING_VERSION = 'ca-sync-v1' as const;

export type FeedFileKind = 'latest' | 'date';

export type FeedErrorCode =
  | 'FEED_NOT_FOUND'
  | 'FEED_REDIRECT'
  | 'FEED_HTTP_ERROR'
  | 'FEED_UNAVAILABLE'
  | 'FEED_TIMEOUT'
  | 'FEED_OVERSIZE'
  | 'FEED_MALFORMED'
  | 'FEED_TOO_MANY_ITEMS'
  | 'FEED_URL_REFUSED';

export class FeedError extends Error {
  readonly errorCode: FeedErrorCode;
  readonly status?: number;
  constructor(errorCode: FeedErrorCode, status?: number) {
    super(errorCode);
    this.name = 'FeedError';
    this.errorCode = errorCode;
    if (typeof status === 'number') this.status = status;
  }
}

const PATH_RX = /^\/(latest\.json|date\/(0[1-9]|[12][0-9]|3[01])(0[1-9]|1[0-2])20[0-9]{2}\.json)$/;

/** True only for an allowed feed URL (exact host, https, allowed path, nothing else). */
export function isAllowedFeedUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  return (
    u.protocol === 'https:' &&
    u.hostname === CA_FEED_HOST &&
    u.host === CA_FEED_HOST &&
    u.port === '' &&
    u.username === '' &&
    u.password === '' &&
    u.search === '' &&
    u.hash === '' &&
    PATH_RX.test(u.pathname) &&
    raw === `https://${CA_FEED_HOST}${u.pathname}`
  );
}

/** India-time calendar date (DDMMYYYY) of `ms`, and of the day before. */
export function istDateKeys(nowMs: number): { today: string; yesterday: string } {
  const fmt = (ms: number) => {
    const d = new Date(ms + 330 * 60 * 1000); // IST = UTC+05:30, no daylight saving
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    return `${dd}${mm}${d.getUTCFullYear()}`;
  };
  return { today: fmt(nowMs), yesterday: fmt(nowMs - 24 * 60 * 60 * 1000) };
}

/** The files one run reads, in order: latest, today, yesterday (IST). */
export function feedFileUrls(nowMs: number): Array<{ kind: FeedFileKind; url: string }> {
  const { today, yesterday } = istDateKeys(nowMs);
  return [
    { kind: 'latest', url: `https://${CA_FEED_HOST}/latest.json` },
    { kind: 'date', url: `https://${CA_FEED_HOST}/date/${today}.json` },
    { kind: 'date', url: `https://${CA_FEED_HOST}/date/${yesterday}.json` },
  ];
}

export type FetchLike = (url: string, init: { method: 'GET'; redirect: 'manual'; signal: AbortSignal; headers: Record<string, string> }) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  body?: ReadableStream<Uint8Array> | null;
  text?: () => Promise<string>;
}>;

async function readCapped(res: Awaited<ReturnType<FetchLike>>, maxBytes: number): Promise<string> {
  const len = Number(res.headers.get('content-length'));
  if (Number.isFinite(len) && len > maxBytes) throw new FeedError('FEED_OVERSIZE');
  if (res.body && typeof (res.body as ReadableStream<Uint8Array>).getReader === 'function') {
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            /* ignore */
          }
          throw new FeedError('FEED_OVERSIZE');
        }
        chunks.push(value);
      }
    }
    const all = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      all.set(c, off);
      off += c.byteLength;
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(all);
  }
  if (typeof res.text === 'function') {
    const t = await res.text();
    if (Buffer.byteLength(t, 'utf8') > maxBytes) throw new FeedError('FEED_OVERSIZE');
    return t;
  }
  throw new FeedError('FEED_MALFORMED');
}

const isStr = (v: unknown): v is string => typeof v === 'string';

/** The shape check of one item: only the fields the adapter needs, with their types. Anything else → FEED_MALFORMED. */
function isFeedItem(v: unknown): v is ExternalNewsFeedItem {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return (
    isStr(o.id) &&
    o.id.length > 0 &&
    o.id.length <= 300 &&
    isStr(o.title) &&
    Array.isArray(o.summary) &&
    o.summary.every(isStr) &&
    isStr(o.link) &&
    isStr(o.primaryCategory) &&
    isStr(o.source) &&
    isStr(o.date) &&
    (o.examTags === undefined || (Array.isArray(o.examTags) && o.examTags.every(isStr))) &&
    (o.secondaryCategories === undefined || (Array.isArray(o.secondaryCategories) && o.secondaryCategories.every(isStr)))
  );
}

/** Parses one feed file body. Throws FeedError FEED_MALFORMED / FEED_TOO_MANY_ITEMS. */
export function parseFeedBody(text: string): ExternalNewsFeedItem[] {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    throw new FeedError('FEED_MALFORMED');
  }
  if (!Array.isArray(j)) throw new FeedError('FEED_MALFORMED');
  if (j.length > CA_FEED_MAX_ITEMS) throw new FeedError('FEED_TOO_MANY_ITEMS');
  if (!j.every(isFeedItem)) throw new FeedError('FEED_MALFORMED');
  return j as ExternalNewsFeedItem[];
}

/**
 * Reads ONE feed file once (no retry here; the caller applies the retry policy). A date file that does not exist yet
 * (404) answers `null`; /latest.json 404 is FEED_NOT_FOUND (a configuration error).
 */
export async function fetchFeedFile(
  kind: FeedFileKind,
  url: string,
  fetchImpl: FetchLike,
  timeoutMs: number = SYNC_RETRY.fetchTimeoutMs,
): Promise<ExternalNewsFeedItem[] | null> {
  if (!isAllowedFeedUrl(url)) throw new FeedError('FEED_URL_REFUSED');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await fetchImpl(url, { method: 'GET', redirect: 'manual', signal: ctrl.signal, headers: { accept: 'application/json' } });
    } catch (e) {
      const name = e && typeof e === 'object' ? (e as { name?: unknown }).name : undefined;
      if (name === 'AbortError' || name === 'TimeoutError' || ctrl.signal.aborted) throw new FeedError('FEED_TIMEOUT');
      throw new FeedError('FEED_UNAVAILABLE');
    }
    const s = res.status;
    if (s >= 300 && s <= 399) throw new FeedError('FEED_REDIRECT', s);
    if (s === 404) {
      if (kind === 'date') return null;
      throw new FeedError('FEED_NOT_FOUND', s);
    }
    if (s !== 200) throw new FeedError(s >= 500 || s === 429 || s === 408 ? 'FEED_UNAVAILABLE' : 'FEED_HTTP_ERROR', s);
    let text: string;
    try {
      text = await readCapped(res, CA_FEED_MAX_BYTES);
    } catch (e) {
      if (e instanceof FeedError) throw e;
      if (ctrl.signal.aborted) throw new FeedError('FEED_TIMEOUT');
      throw new FeedError('FEED_UNAVAILABLE');
    }
    return parseFeedBody(text);
  } finally {
    clearTimeout(timer);
  }
}

/** Is this feed failure worth another attempt in the same run? (timeouts, network, 408 / 429 / 5xx) */
export function feedErrorRetryable(e: FeedError): boolean {
  return e.errorCode === 'FEED_TIMEOUT' || e.errorCode === 'FEED_UNAVAILABLE';
}

/** Does this feed failure stop the run as ABORTED (configuration)? */
export function feedErrorAborts(e: FeedError): boolean {
  return e.errorCode === 'FEED_NOT_FOUND' || e.errorCode === 'FEED_REDIRECT' || e.errorCode === 'FEED_URL_REFUSED' || e.errorCode === 'FEED_HTTP_ERROR';
}

function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

/** sha256 of the feed's item id (the id is a headline slug, so only this hash is stored). */
export function externalKeyOf(item: ExternalNewsFeedItem): string {
  return createHash('sha256').update(String(item.id ?? ''), 'utf8').digest('hex');
}

/** sha256 of the item as received (canonical JSON, keys sorted) with the mapping version in front. */
export function payloadChecksumOf(item: ExternalNewsFeedItem): string {
  return createHash('sha256').update(`${CA_FEED_MAPPING_VERSION}\n${canonicalJson(item)}`, 'utf8').digest('hex');
}
