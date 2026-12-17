/**
 * REVIEW-STUDENT-FIXPACK F16 (owner decision, 17 Dec 2026): FAST REVIEW rules. Pure (no server imports): the service
 * applies them on the server and the offline gate loads this file directly.
 *   · "Approve all seen" approves ONLY versions this admin opened in the review panel during this visit to Review: a
 *     QF_REVIEW_VIEWED audit row written by the SERVER when the panel loaded the version, with this visit's session id,
 *     at most 12 hours old and newer than the version's last change. Anything else is refused.
 *   · At most 50 per batch (Approve all seen, bulk publish); a larger request is refused whole.
 */

export const REVIEW_VIEWED_ACTION = "QF_REVIEW_VIEWED";
export const FAST_REVIEW_MAX = 50;
export const VIEW_MARK_MAX_AGE_MS = 12 * 60 * 60 * 1000;

/** the stages a reviewer can approve from (an admin may approve a DRAFT directly) */
const REVIEWABLE = new Set(["DRAFT", "IN_REVIEW"]);
export const isReviewable = (lifecycle: string | null | undefined): boolean => REVIEWABLE.has(String(lifecycle ?? ""));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
/** the review session id: a random UUID made when the Review page opens (one per visit) */
export const isReviewSessionId = isUuid;

export type ViewMark = { target_id: string; created_at: string; new_value: { session?: unknown } | null };

/**
 * Was this version seen in this session, after its last change? `lastChangedAt` = the version's authoring row updated_at
 * (every edit and every stage change writes it); null when the version has no review record yet.
 */
export function seenInSession(marks: ViewMark[], versionId: string, sessionId: string, lastChangedAt: string | null, now: number = Date.now()): boolean {
  if (!isReviewSessionId(sessionId)) return false;
  const changed = lastChangedAt ? Date.parse(lastChangedAt) : Number.NEGATIVE_INFINITY;
  return marks.some((m) => {
    if (m.target_id !== versionId || m.new_value?.session !== sessionId) return false;
    const at = Date.parse(m.created_at);
    return Number.isFinite(at) && now - at <= VIEW_MARK_MAX_AGE_MS && at >= changed;
  });
}

/** the ids of one batch: distinct, valid ids only; null when the batch is over the cap (refused whole) */
export function batchIds(ids: unknown, max: number = FAST_REVIEW_MAX): string[] | null {
  const list = Array.isArray(ids) ? [...new Set(ids.filter(isUuid))] : [];
  return list.length > max ? null : list;
}
