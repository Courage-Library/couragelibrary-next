/**
 * RESIL-ACCESS R15 (owner 31 Dec 2026): the pure pieces of a store redemption — the client idempotency key, the ledger
 * key built from it, and the student-facing words for a refusal from fn_claim_reward_item. No I/O (offline gate
 * RESIL-ACCESS tests them directly).
 */

/** The client's idempotency key: one random UUID per confirm, reused on every retry of that confirm. */
export const REDEEM_KEY_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isRedeemKey(value: unknown): value is string {
  return typeof value === "string" && REDEEM_KEY_RX.test(value);
}

/**
 * The coin_ledger.idempotency_key (UNIQUE) for one redemption. Scoped to the user, so another account can never collide
 * with (or replay) someone else's key. Deterministic: the same confirm always gives the same key — never a clock value.
 */
export function redeemLedgerKey(userId: string, clientKey: string): string {
  return `redeem:${userId}:${clientKey.toLowerCase()}`;
}

/** The database refused inside the transaction (nothing was written): fixed words, never the raw provider text. */
export function redeemRefusal(message: string | null | undefined): string {
  const m = String(message ?? "");
  if (/insufficient coin balance/i.test(m)) return "Insufficient CL Coins for this reward.";
  if (/out of stock/i.test(m)) return "This reward is currently out of stock.";
  if (/not available|does not exist/i.test(m)) return "This reward is currently unavailable.";
  return "Redemption failed. Your balance is untouched.";
}
