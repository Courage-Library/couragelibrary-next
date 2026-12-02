import "server-only";

import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { deleteRefusedGoogleAccount, type RefusedDeleteOutcome } from "@/lib/auth/refused-google-delete";

/**
 * AUTH-HARDEN-1 — server side of the Google new-account rules (service role, server only).
 * "New" = the signed-in user has no user_profiles row yet: every account gets one on its first completed sign-in
 * (UserProfileService.ensureProfile on every sign-in path), so an account without one has never been let in.
 * Never reads or writes roles; never logs ids or e-mails.
 */

/** true = no profile row (a new account). Throws on a lookup error (the caller fails closed). */
export async function isNewAccount(userId: string): Promise<boolean> {
  const admin = createAdminServerSupabaseClient();
  const { data, error } = await admin.from("user_profiles").select("id").eq("id", userId).maybeSingle();
  if (error) throw new Error("profile lookup failed");
  return !data;
}

/**
 * Removes the account Supabase created for a REFUSED new Google sign-in. IDENTITY-GUARD-G07: only through THE guarded
 * helper (lib/auth/refused-google-delete.ts) — it re-reads the account by id, refuses QA identities, re-checks Google-only
 * + < 2 min + no profile, fails closed and writes one audit row. Only the id and the fixed refusal reason go in; the
 * caller's user object is never trusted for the decision. Returns what happened; never throws.
 */
export async function removeRefusedGoogleAccount(user: { id: string }, reason: string): Promise<RefusedDeleteOutcome> {
  return deleteRefusedGoogleAccount(user.id, reason);
}
