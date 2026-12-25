import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getSessionState } from "@/lib/auth/session-state";
import { RESTORE_PATH, formatEraseDate } from "@/lib/privacy/account-deletion";
import { deletionStatus } from "@/services/account-deletion.service";
import { RestoreScreen, type RestoreErrorCode } from "@/components/privacy/deletion-screens";
import { keepDeletingAction, restoreAccountAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Restore your account", robots: { index: false, follow: false } };

/**
 * PRIVACY-1 Phase A, screen 5 (mockup 127): a pending account that signs in within the 15 days lands here (the
 * middleware sends every other page here). No flag check: an account that is already pending is never stuck.
 */
export default async function RestoreAccountPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const supabase = await createServerSupabaseClient();
  const session = await getSessionState(supabase);
  if (session.state === "none") redirect(`/auth/login?next=${encodeURIComponent(RESTORE_PATH)}`);
  if (session.state === "error") redirect(`/auth/unavailable?next=${encodeURIComponent(RESTORE_PATH)}`);
  const status = await deletionStatus(supabase);
  if (status.ok && !status.pending) redirect("/dashboard");

  const date = status.eraseAfter ? formatEraseDate(status.eraseAfter) : null;
  const tooLate = sp.e === "too-late" || (status.eraseAfter !== null && status.eraseAfter.getTime() <= Date.now());
  const error: RestoreErrorCode | null = tooLate ? "too-late" : sp.e === "failed" || !status.ok ? "failed" : null;
  return <RestoreScreen date={date} tooLate={tooLate} error={error} restoreAction={restoreAccountAction} keepDeletingAction={keepDeletingAction} />;
}
