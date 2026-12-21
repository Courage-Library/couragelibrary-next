import "server-only";

import type { AppSupabaseClient } from "@/lib/supabase/types";
import { getProEnd } from "@/lib/payments/pro-server";

/**
 * PRIVACY-1 Phase A — typed server reads for the "What happens" screen (the deletion functions themselves are in
 * services/account-deletion.service.ts). Pro comes from the reviewed Pro primitive (getProEnd), never an own read.
 */

export interface DeleteSummary {
  coins: number;
  /** Library Pro is active now (it ends with the account) */
  pro: boolean;
}

/** The coin balance (own row) and whether Pro is active; best effort → 0 / false (the list then leaves the Pro line out). */
export async function loadDeleteSummary(supabase: AppSupabaseClient, userId: string): Promise<DeleteSummary> {
  const [wallet, pro] = await Promise.all([
    supabase.from("coin_wallets").select("current_balance").eq("user_id", userId).maybeSingle().then((r) => r.data, () => null),
    getProEnd(userId).then((e) => e.unlimited || e.endsAt !== null, () => false),
  ]);
  const coins = Number(wallet?.current_balance ?? 0);
  return { coins: Number.isFinite(coins) && coins > 0 ? Math.floor(coins) : 0, pro };
}
