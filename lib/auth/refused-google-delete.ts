import "server-only";

import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { isRemovableRefusedGoogleAccount } from "@/lib/auth/google-signin";
import { isQaIdentity } from "@/lib/qa/fixtures";

/**
 * IDENTITY-GUARD-G07 (owner, 2026-12-02): THE app-side guarded delete of an auth user — the only place outside
 * scripts/qa/qa-identity-guard.cjs that may call auth.admin.deleteUser (gate: scripts/test_qa_identity_guard.cjs G-07).
 * It removes exactly one kind of account: the one Supabase created for a REFUSED new Google sign-in. Before deleting it
 *   1. re-reads the account from Auth BY ID (the caller's user object is never trusted),
 *   2. refuses every QA identity (the shared QA-domain rule, lib/qa/fixtures.ts — the permanent identities can never go),
 *   3. re-checks the rule on the re-read account: Google-only identities, created < 2 min ago, no profile row,
 *   4. fails closed: any read error → nothing is deleted ("failed").
 * Each delete writes ONE admin_audit_logs row (the system-actor convention: actor_id NULL, actor_email "system:auth"; the
 * real columns — the SEC-1B audit-column lesson): the user id, the fixed refusal reason, the time. Never an e-mail or a
 * name. A failed audit write is logged with its code only (never swallowed silently; the delete is already done).
 */
export type RefusedDeleteOutcome = "removed" | "kept" | "failed";
export const REFUSED_DELETE_AUDIT_ACTION = "AUTH_REFUSED_GOOGLE_ACCOUNT_REMOVED";
export const REFUSED_DELETE_AUDIT_ACTOR = "system:auth";

type AuthUserLike = { id: string; email?: string | null; created_at?: string | null; identities?: { provider?: string | null }[] | null };
type Res<T> = { data: T; error: { code?: string; message?: string } | null };
/** the slice of the service-role client this helper uses (injectable for the unit tests) */
export interface RefusedDeleteAdmin {
  auth: { admin: { getUserById(id: string): Promise<Res<{ user: AuthUserLike | null } | null>>; deleteUser(id: string): Promise<{ error: { code?: string } | null }> } };
  from(table: string): any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

const REASON = /^[a-z0-9-]{1,40}$/;

export async function deleteRefusedGoogleAccount(userId: string, reason: string, deps: { admin?: RefusedDeleteAdmin; now?: number } = {}): Promise<RefusedDeleteOutcome> {
  if (!userId || !REASON.test(reason)) return "failed";
  try {
    const admin = deps.admin ?? (createAdminServerSupabaseClient() as unknown as RefusedDeleteAdmin);
    // 1. re-read by id
    const reread = await admin.auth.admin.getUserById(userId);
    if (reread.error || !reread.data || !reread.data.user || reread.data.user.id !== userId) return "failed";
    const fresh = reread.data.user;
    // 2. never a QA identity
    if (isQaIdentity(fresh.email)) return "kept";
    // 3. the rule, on the re-read account (profile re-read too)
    const profile = await admin.from("user_profiles").select("id").eq("id", userId).maybeSingle();
    if (profile.error) return "failed";
    if (!isRemovableRefusedGoogleAccount(fresh, !!profile.data, deps.now)) return "kept";
    const del = await admin.auth.admin.deleteUser(userId);
    if (del.error) return "failed";
    // one audit row per delete: id + reason + time (created_at default); never personal data
    const audit = await admin.from("admin_audit_logs").insert({
      actor_id: null,
      actor_email: REFUSED_DELETE_AUDIT_ACTOR,
      action_type: REFUSED_DELETE_AUDIT_ACTION,
      target_entity: "auth.users",
      target_id: userId,
      new_value: { reason },
      reason: `refused new Google sign-in (${reason})`,
    });
    if (audit && audit.error) console.error("[auth] refused Google account removed; audit write failed", { code: audit.error.code ?? "unknown", action: REFUSED_DELETE_AUDIT_ACTION });
    return "removed";
  } catch {
    return "failed";
  }
}
