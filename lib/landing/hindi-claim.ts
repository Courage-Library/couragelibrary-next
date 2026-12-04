/**
 * HINDI-CLAIM-1 (owner, 2026-12-04, after live dispatch 47156238782 L-11): the landing claims "Hindi & English" only when
 * at least HINDI_CLAIM_MIN_LESSONS published Hindi LESSONS exist. Hindi questions (and current affairs) alone never
 * trigger the claim: one published Hindi question turned the claim on (2026-12-03) and overclaimed. Below the bar the
 * owner's "Hindi on the way" lines stay. Unknown counts (a failed read) → no claim.
 */
export const HINDI_CLAIM_MIN_LESSONS = 10;

export function hindiClaimLive(h: { lessons: number } | null | undefined): boolean {
  return !!h && Number.isFinite(h.lessons) && h.lessons >= HINDI_CLAIM_MIN_LESSONS;
}
