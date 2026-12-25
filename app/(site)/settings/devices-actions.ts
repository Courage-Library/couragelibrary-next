"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getSessionState } from "@/lib/auth/session-state";
import { isSessionId, parseSessions, signOutCode, type DeviceSignOutCode } from "@/lib/settings/devices";

/**
 * SIGNED-IN-DEVICES (owner 26 Dec 2026; migration 189) — the Signed-in devices card. The account is ALWAYS the session
 * user of THIS request (their own client: auth.uid() inside the database), never an id from the input; only fixed codes
 * go back to the browser. Nothing about a session (id, browser) is logged.
 *   signOutDeviceAction   ONE other device: public.fn_sign_out_session (own rows only; the current one refused; a team
 *                         member below AAL2 refused — owner decision 5, decided in the database)
 *   signOutOtherDevicesAction  every other device: Supabase's own POST /logout?scope=others, after the same team / AAL2
 *                         rule (fn_my_sessions' can_end_others: a team member below AAL2 is refused here, server-side)
 * "Sign out of all devices" (global, this one included) is signOutEverywhereAction in app/(site)/auth/actions.ts.
 */
export type DeviceActionResult = { code: DeviceSignOutCode };

const SETTINGS_PAGE = "/settings/[[...section]]";

export async function signOutDeviceAction(input: { id: unknown }): Promise<DeviceActionResult> {
  const id = input?.id;
  if (!isSessionId(id)) return { code: "NOT_FOUND" };
  const supabase = await createServerSupabaseClient();
  const session = await getSessionState(supabase);
  if (session.state !== "user") return { code: session.state === "none" ? "NOT_SIGNED_IN" : "FAILED" };
  const { data, error } = await supabase.rpc("fn_sign_out_session", { p_session_id: id });
  const code = signOutCode(data, error);
  if (code === "FAILED") console.error("[settings] device sign-out failed", { code: (error as { code?: string } | null)?.code ?? null });
  if (code === "SIGNED_OUT" || code === "NOT_FOUND") revalidatePath(SETTINGS_PAGE, "page");
  return { code };
}

export async function signOutOtherDevicesAction(): Promise<DeviceActionResult> {
  const supabase = await createServerSupabaseClient();
  const session = await getSessionState(supabase);
  if (session.state !== "user") return { code: session.state === "none" ? "NOT_SIGNED_IN" : "FAILED" };
  // owner decision 5: a team member must be at AAL2 (token aal2 AND its own session row aal2) — the database decides
  const { data, error } = await supabase.rpc("fn_my_sessions");
  const view = error ? null : parseSessions(data, new Date());
  if (!view) {
    console.error("[settings] other-devices check failed", { code: error?.code ?? null });
    return { code: "FAILED" };
  }
  if (!view.canEndOthers) return { code: "AAL2_REQUIRED" };
  const { error: outError } = await supabase.auth.signOut({ scope: "others" });
  if (outError) {
    console.error("[settings] other-devices sign-out failed", { status: outError.status ?? null });
    return { code: "FAILED" };
  }
  revalidatePath(SETTINGS_PAGE, "page");
  return { code: "OTHERS_SIGNED_OUT" };
}
