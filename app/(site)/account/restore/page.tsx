import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getSessionState } from "@/lib/auth/session-state";
import { RESTORE_PATH, formatEraseDate } from "@/lib/privacy/account-deletion";
import { deletionStatus } from "@/services/account-deletion.service";
import { DeletionScreen, ErrorBox, PRIMARY_CLASS, QUIET_CLASS } from "@/components/privacy/deletion-ui";
import { keepDeletingAction, restoreAccountAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Restore your account", robots: { index: false, follow: false } };

const ERRORS: Record<string, string> = {
  "too-late": "The 7 days are over, so this account can't be restored.",
  failed: "Something went wrong. Your account is still set to be deleted. Please try again.",
};

/**
 * PRIVACY-1 Phase A, screen 5 (mockup 127): a pending account that signs in within the 7 days lands here (the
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
  const error = tooLate ? ERRORS["too-late"] : typeof sp.e === "string" ? ERRORS[sp.e] : status.ok ? undefined : ERRORS.failed;

  return (
    <DeletionScreen title="Your account is set to be deleted" sub={date && !tooLate ? `It will be deleted on ${date}. Restore it to keep your progress, mistakes and coins.` : undefined} marker="restore">
      {error && <ErrorBox code={tooLate ? "too-late" : "failed"}>{error}</ErrorBox>}
      {!tooLate && (
        <p className="rounded-control border border-line bg-cl-cloud px-4 py-3.5 text-body text-cl-charcoal" data-restore-note="">
          Everything is still here until then.{date ? ` After ${date} it can't be recovered.` : ""}
        </p>
      )}
      {!tooLate && (
        <form action={restoreAccountAction}>
          <button type="submit" className={PRIMARY_CLASS} data-restore-account="">
            Restore my account
          </button>
        </form>
      )}
      <form action={keepDeletingAction}>
        <button type="submit" className={QUIET_CLASS} data-keep-deleting="">
          {tooLate ? "Sign out" : "Keep deleting and sign out"}
        </button>
      </form>
    </DeletionScreen>
  );
}
