/**
 * CA-8.4 (owner D3, 31 Dec 2026): a time-sensitive question is served only while its stale_after date (IST) is still
 * ahead. stale_after NULL on a time-sensitive question = served nowhere (the IMPORTER-POLISH-B meaning, unchanged).
 * The SQL twin is fn_qf_version_is_servable (migration 196); both must say the same thing (gate CA-8-4).
 * Pure: no env, no network.
 */

/** Default days from the story's news date to stale_after; the live value is the Worker var CA_STALE_AFTER_DAYS. */
export const CA_STALE_AFTER_DAYS_DEFAULT = 365;
const STALE_DAYS_MIN = 30;
const STALE_DAYS_MAX = 1095;

/** Today's date in IST as YYYY-MM-DD. */
export function istToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** The admin config value (Worker var), clamped to 30–1095; anything unreadable → the default. */
export function staleAfterDays(env: Record<string, string | undefined> = process.env): number {
  const raw = env.CA_STALE_AFTER_DAYS;
  if (raw === undefined || !/^\d{1,4}$/.test(raw.trim())) return CA_STALE_AFTER_DAYS_DEFAULT;
  return Math.min(STALE_DAYS_MAX, Math.max(STALE_DAYS_MIN, Number(raw.trim())));
}

/** stale_after for a CA question: news date (YYYY-MM-DD) + days. null for an unreadable date (the caller refuses). */
export function staleAfterFor(newsDate: string, days: number): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(newsDate)) return null;
  const t = Date.parse(`${newsDate}T00:00:00Z`);
  if (Number.isNaN(t)) return null;
  return new Date(t + days * 86_400_000).toISOString().slice(0, 10);
}

/** A question may be served today: not time-sensitive, or time-sensitive with stale_after still ahead. */
export function isQuestionFresh(q: { time_sensitive?: boolean | null; stale_after?: string | null } | null | undefined, todayIst: string): boolean {
  if (!q) return false;
  if (q.time_sensitive !== true) return true;
  return typeof q.stale_after === 'string' && q.stale_after.slice(0, 10) > todayIst;
}
