/**
 * RESIL-ACCESS R16 (owner 31 Dec 2026, D5): the three answers a page needs — locked-and-Pro ("denied") vs
 * locked-because-we-could-not-check ("unknown"). Pure (no server imports), so services and gates can use it without the
 * access-policy module. `unknown` = the database did not answer (error, timeout, missing key): the item stays LOCKED, but
 * pages show "we couldn't check your access — try again", never a Pro upsell. A real answer never carries `unknown`.
 */
export type AccessTier = "FREE" | "PRO";
export type AccessAnswer = { tier: AccessTier; allowed: boolean; unknown?: true };
export type AccessState = "allowed" | "denied" | "unknown";

/** The state of one answer from accessMany (a missing answer is "unknown", never "denied"). */
export function answerState(a: AccessAnswer | undefined): AccessState {
  if (!a || a.unknown) return "unknown";
  return a.allowed ? "allowed" : "denied";
}
