"use server";

import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { PENDING_PATH, RESTORE_PATH } from "@/lib/privacy/account-deletion";
import { deletionStatus, restoreAccount } from "@/services/account-deletion.service";

/**
 * PRIVACY-1 Phase A, screen 5 (owner decision 3): restoring needs this explicit tap — signing in alone never restores.
 * fn_restore_account works on auth.uid() only and refuses once the 15 days are over (TOO_LATE).
 */
export async function restoreAccountAction(): Promise<void> {
  const supabase = await createServerSupabaseClient();
  const code = await restoreAccount(supabase);
  if (code === "RESTORED" || code === "NO_REQUEST") {
    // the database removed the pending flag from app_metadata; a refresh puts it into this browser's token too
    await supabase.auth.refreshSession().catch(() => undefined);
    redirect("/dashboard");
  }
  redirect(`${RESTORE_PATH}?e=${code === "TOO_LATE" ? "too-late" : "failed"}`);
}

/** "Keep deleting and sign out": nothing changes in the database; this browser is signed out. */
export async function keepDeletingAction(): Promise<void> {
  const supabase = await createServerSupabaseClient();
  const status = await deletionStatus(supabase);
  await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
  redirect(status.eraseAfter ? `${PENDING_PATH}?until=${encodeURIComponent(status.eraseAfter.toISOString())}` : PENDING_PATH);
}
