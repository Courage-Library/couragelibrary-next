import Link from "next/link";
import { UNDO_DAYS, daysLeft, formatEraseDate, type DeleteErrorCode } from "@/lib/privacy/account-deletion";
import { AmberBox, DeletionScreen, ErrorBox, HappensItem, PRIMARY_CLASS, QUIET_CLASS } from "@/components/privacy/deletion-ui";
import { DeleteConfirmForm } from "@/components/privacy/delete-confirm-form";
import { UnderstoodForm } from "@/components/privacy/understood-form";

/**
 * PRIVACY-1 Phase A (mockup 127): the five deletion screens as plain views — no session, no database, no flag. The
 * pages (app/(site)/settings/…, app/(site)/account/…) load the data and decide WHICH screen to show; these only draw
 * it, so a local fixture build can show the exact same screens without a sign-in (owner screenshots). Screen 1 (the
 * Settings group) lives in privacy-settings-section.tsx: the profile page must not load the confirm form's code.
 */

type FormAction = (formData: FormData) => void | Promise<void>;

/** screen 2: "What happens" + one tick. A plain GET form: the tick travels to the confirm screen as ?understood=1 */
export function WhatHappensScreen({ coins, pro }: { coins: number; pro: boolean }) {
  return (
    <DeletionScreen title="Delete your account?" sub={`You have ${UNDO_DAYS} days to change your mind.`} marker="what-happens">
      <ul className="flex flex-col gap-3" aria-label="What happens">
        <HappensItem kind="lost">Profile, progress, mistakes and notes are deleted</HappensItem>
        {/* owner 24 Dec 2026: the coins line only when the student has coins (hidden at 0) */}
        {coins > 0 && (
          <HappensItem kind="lost">
            Your {coins.toLocaleString("en-IN")} {coins === 1 ? "coin is" : "coins are"} lost
          </HappensItem>
        )}
        {pro && <HappensItem kind="lost">Library Pro ends now. Refund only within 7 days of buying</HappensItem>}
        {/* owner 21 Dec 2026: interim wording; the final one follows the CA's answer (PRIVACY-1 Phase C) */}
        <HappensItem kind="kept">Payment records and invoices are kept as the law requires.</HappensItem>
        <HappensItem kind="kept">Your community posts stay, shown as &ldquo;Deleted user&rdquo;</HappensItem>
      </ul>
      <UnderstoodForm />
    </DeletionScreen>
  );
}

/** screen 3: a fresh sign-in (Google only for an account with a Google sign-in, the password box only with a password) */
export function ConfirmScreen(props: {
  google: React.ComponentProps<typeof DeleteConfirmForm>["google"];
  captcha: React.ComponentProps<typeof DeleteConfirmForm>["captcha"];
  hasPassword: boolean;
  initialError: DeleteErrorCode | null;
}) {
  return (
    <DeletionScreen title="Confirm it's you" sub="Sign in again to delete your account." marker="confirm">
      {props.google || props.hasPassword ? (
        <DeleteConfirmForm google={props.google} captcha={props.captcha} hasPassword={props.hasPassword} initialError={props.initialError} />
      ) : (
        // no way to sign in again here (e.g. Google sign-in switched off for a Google-only account)
        <p className="text-body text-cl-slate" data-delete-no-method="">
          We can&apos;t check it&apos;s you right now. Please try again later.
        </p>
      )}
      <Link href="/settings/privacy" className={QUIET_CLASS} data-keep-account="">
        Keep my account
      </Link>
    </DeletionScreen>
  );
}

/** screen 4: shown signed OUT right after the request; `until` is null when the date is unknown (general wording) */
export function PendingScreen({ until }: { until: Date | null }) {
  const left = until ? daysLeft(until) : UNDO_DAYS;
  return (
    <DeletionScreen title="Account set to be deleted" marker="pending">
      <AmberBox title={until ? `Your account will be deleted on ${formatEraseDate(until)}` : `Your account will be deleted in ${UNDO_DAYS} days`} marker="pending">
        {/* owner 26 Dec 2026 (ONBOARD-FIX-1 Part B): signing in alone does not restore it — the tap does. Shown signed out
            (the student's language is unknown), so English and Hindi both */}
        You&apos;ve been signed out on all devices. Sign in and tap Restore my account before then.
        <span lang="hi" className="mt-1 block" data-pending-hi="">
          आपको सभी डिवाइस से साइन आउट कर दिया गया है। उससे पहले साइन इन करें और “Restore my account” दबाएँ।
        </span>
      </AmberBox>
      <div className="flex flex-col items-center gap-1 py-4" data-days-left={left}>
        <p className="font-heading text-display font-bold text-cl-charcoal">{left}</p>
        <p className="text-body text-cl-slate">{left === 1 ? "day left to change your mind" : "days left to change your mind"}</p>
      </div>
      <Link href="/" className={PRIMARY_CLASS} data-back-home="">
        Back to home
      </Link>
    </DeletionScreen>
  );
}

export const RESTORE_ERRORS = {
  "too-late": `The ${UNDO_DAYS} days are over, so this account can't be restored.`,
  failed: "Something went wrong. Your account is still set to be deleted. Please try again.",
} as const;
export type RestoreErrorCode = keyof typeof RESTORE_ERRORS;

/** screen 5: the explicit "Restore my account" tap (a form; nothing restores on sign-in alone) */
export function RestoreScreen({ date, tooLate, error, restoreAction, keepDeletingAction }: {
  date: string | null;
  tooLate: boolean;
  error: RestoreErrorCode | null;
  restoreAction: FormAction;
  keepDeletingAction: FormAction;
}) {
  return (
    <DeletionScreen title="Your account is set to be deleted" sub={date && !tooLate ? `It will be deleted on ${date}. Restore it to keep your progress, mistakes and coins.` : undefined} marker="restore">
      {error && <ErrorBox code={error}>{RESTORE_ERRORS[error]}</ErrorBox>}
      {!tooLate && (
        <p className="rounded-control border border-line bg-cl-cloud px-4 py-3.5 text-body text-cl-charcoal" data-restore-note="">
          Everything is still here until then.{date ? ` After ${date} it can't be recovered.` : ""}
        </p>
      )}
      {!tooLate && (
        <form action={restoreAction}>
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
