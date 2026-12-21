import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getSessionState } from "@/lib/auth/session-state";
import { DELETE_CONFIRM_PATH, DELETE_START_PATH, RESTORE_PATH, UNDERSTOOD_FIELD, UNDO_DAYS, isAccountDeletionEnabled } from "@/lib/privacy/account-deletion";
import { loadDeleteSummary } from "@/lib/privacy/account-deletion-server";
import { deletionStatus } from "@/services/account-deletion.service";
import { AskTheOwner, DANGER_OUTLINE_CLASS, DeletionScreen, HappensItem, QUIET_CLASS, TryAgain } from "@/components/privacy/deletion-ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Delete your account?", robots: { index: false, follow: false } };

/**
 * PRIVACY-1 Phase A, screen 2 (mockup 127): "What happens" + one tick. A plain GET form: the tick travels to the
 * confirm screen as ?understood=1 (and is checked again there and in the database). Nothing is written here.
 */
export default async function DeleteAccountPage() {
  if (!isAccountDeletionEnabled()) notFound();
  const supabase = await createServerSupabaseClient();
  const session = await getSessionState(supabase);
  if (session.state === "none") redirect(`/auth/login?next=${encodeURIComponent(DELETE_START_PATH)}`);
  if (session.state === "error") redirect(`/auth/unavailable?next=${encodeURIComponent(DELETE_START_PATH)}`);

  const status = await deletionStatus(supabase);
  if (!status.ok) return <TryAgain />;
  if (status.pending) redirect(RESTORE_PATH);
  if (status.blocked) return <AskTheOwner />;
  const summary = await loadDeleteSummary(supabase, session.user.id);

  return (
    <DeletionScreen title="Delete your account?" sub={`You have ${UNDO_DAYS} days to change your mind.`} marker="what-happens">
      <ul className="flex flex-col gap-3" aria-label="What happens">
        <HappensItem kind="lost">Profile, progress, mistakes and notes are deleted</HappensItem>
        <HappensItem kind="lost">
          Your {summary.coins.toLocaleString("en-IN")} {summary.coins === 1 ? "coin is" : "coins are"} lost
        </HappensItem>
        {summary.pro && <HappensItem kind="lost">Library Pro ends now. Refund only within 7 days of buying</HappensItem>}
        {/* owner 21 Dec 2026: interim wording; the final one follows the CA's answer (PRIVACY-1 Phase C) */}
        <HappensItem kind="kept">Payment records and invoices are kept as the law requires.</HappensItem>
        <HappensItem kind="kept">Your community posts stay, shown as &ldquo;Deleted user&rdquo;</HappensItem>
      </ul>
      <form action={DELETE_CONFIRM_PATH} method="get" className="flex flex-col gap-4">
        <label className="flex min-h-12 cursor-pointer items-start gap-3 rounded-control border border-line px-3.5 py-3 text-body text-cl-charcoal">
          <input type="checkbox" name={UNDERSTOOD_FIELD} value="1" required className="mt-1 size-5 shrink-0 accent-cl-coral-text" data-understood="" />
          <span>I understand this can&apos;t be undone after {UNDO_DAYS} days</span>
        </label>
        <button type="submit" className={DANGER_OUTLINE_CLASS} data-continue-delete="">
          Continue to delete
        </button>
        <Link href="/settings/profile" className={QUIET_CLASS} data-keep-account="">
          Keep my account
        </Link>
      </form>
    </DeletionScreen>
  );
}
