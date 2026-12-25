import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { blockerOf, parseEraseAfter, type DeletionBlocker } from "@/lib/privacy/account-deletion";
import type { SurveyPayload } from "@/lib/settings/delete-survey";

/**
 * PRIVACY-1 Phase A — the database calls of self-serve deletion (migration 181). Every client call runs as the SIGNED-IN
 * USER on the client the caller passes in (the confirm action passes the SAME client that just signed in, so the fresh
 * session is the one the database checks); the identity is auth.uid() in the database, never an id from the browser.
 *   - fn_account_deletion_status()          own request: pending / erase date / blocker              (authenticated)
 *   - fn_request_account_deletion(true[, survey]) after a fresh sign-in (the database checks the session) (authenticated);
 *     ONBOARD-FIX-1 Part B (188): the optional survey codes are sent ONLY when there is at least one answer
 *   - fn_restore_account()                  the explicit "Restore my account" tap                    (authenticated)
 *   - fn_erase_next_account()               the erase job, one request per call                      (service_role)
 * Every answer is parsed into fixed codes; anything unexpected fails CLOSED.
 *
 * Typed client since migration 181 was applied (23 Dec 2026) and `npm run db:types` lists the four functions; the
 * TYPES-1 quarantine entry of PRIVACY-1 is removed.
 */
type Client = SupabaseClient<Database>;

export interface DeletionStatus {
  /** the read worked (false → the screen shows "try again", never a delete button) */
  ok: boolean;
  pending: boolean;
  eraseAfter: Date | null;
  blocked: DeletionBlocker | null;
}
const UNKNOWN: DeletionStatus = { ok: false, pending: false, eraseAfter: null, blocked: null };

export async function deletionStatus(sb: Client): Promise<DeletionStatus> {
  try {
    const { data, error } = await sb.rpc("fn_account_deletion_status");
    const r = data as { signed_in?: unknown; pending?: unknown; erase_after?: unknown; blocked?: unknown } | null;
    if (error || !r || r.signed_in !== true) return UNKNOWN;
    return { ok: true, pending: r.pending === true, eraseAfter: parseEraseAfter(r.erase_after ?? null), blocked: blockerOf(r.blocked) };
  } catch {
    return UNKNOWN;
  }
}

export type RequestCode = "PENDING" | "ALREADY_PENDING" | "REAUTH_REQUIRED" | "NOT_CONFIRMED" | "BLOCKED" | "FAILED";
export async function requestDeletion(sb: Client, survey: SurveyPayload | null = null): Promise<{ code: RequestCode; eraseAfter: Date | null }> {
  try {
    const { data, error } = await sb.rpc("fn_request_account_deletion", survey ? { p_understood: true, p_survey: survey } : { p_understood: true });
    const r = data as { success?: unknown; code?: unknown; erase_after?: unknown } | null;
    if (error || !r) return { code: "FAILED", eraseAfter: null };
    if (r.success === true && (r.code === "PENDING" || r.code === "ALREADY_PENDING")) {
      const eraseAfter = parseEraseAfter(r.erase_after ?? null);
      return eraseAfter ? { code: r.code, eraseAfter } : { code: "FAILED", eraseAfter: null };
    }
    if (r.code === "REAUTH_REQUIRED" || r.code === "NOT_CONFIRMED") return { code: r.code, eraseAfter: null };
    if (blockerOf(r.code)) return { code: "BLOCKED", eraseAfter: null };
    return { code: "FAILED", eraseAfter: null };
  } catch {
    return { code: "FAILED", eraseAfter: null };
  }
}

export type RestoreCode = "RESTORED" | "NO_REQUEST" | "TOO_LATE" | "FAILED";
export async function restoreAccount(sb: Client): Promise<RestoreCode> {
  try {
    const { data, error } = await sb.rpc("fn_restore_account");
    const code = (data as { code?: unknown } | null)?.code;
    if (error) return "FAILED";
    return code === "RESTORED" || code === "NO_REQUEST" || code === "TOO_LATE" ? code : "FAILED";
  } catch {
    return "FAILED";
  }
}

export type EraseStep =
  | { processed: false }
  | { processed: true; status: "DONE" | "BLOCKED" | "RETRY" | "FAILED" }
  | { processed: false; missing: true }
  | { processed: false; error: string };
/** The erase job: ONE due request per call (service-role client). Counts only ever leave this function. */
export async function eraseNext(admin: Client): Promise<EraseStep> {
  try {
    const { data, error } = await admin.rpc("fn_erase_next_account");
    if (error) {
      const code = String((error as { code?: unknown }).code ?? "UNKNOWN");
      // PGRST202 / 42883: migration 181 is not applied yet (DEPLOY-BEFORE-ACTIVATE) → nothing to do
      return code === "PGRST202" || code === "42883" ? { processed: false, missing: true } : { processed: false, error: code.slice(0, 12) };
    }
    const r = data as { processed?: unknown; status?: unknown } | null;
    if (r?.processed !== true) return { processed: false };
    const s = r.status;
    return { processed: true, status: s === "DONE" || s === "BLOCKED" || s === "RETRY" || s === "FAILED" ? s : "FAILED" };
  } catch {
    return { processed: false, error: "THROWN" };
  }
}
