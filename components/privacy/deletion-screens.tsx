import Link from "next/link";
import { DELETE_CONFIRM_PATH, DELETE_START_PATH, UNDERSTOOD_FIELD, UNDO_DAYS, daysLeft, formatEraseDate, type DeleteErrorCode } from "@/lib/privacy/account-deletion";
import { AmberBox, DANGER_OUTLINE_CLASS, DeletionScreen, ErrorBox, HappensItem, PRIMARY_CLASS, QUIET_CLASS } from "@/components/privacy/deletion-ui";
import { DeleteConfirmForm } from "@/components/privacy/delete-confirm-form";

/**
 * PRIVACY-1 Phase A (mockup 127): the five deletion screens as plain views — no session, no database, no flag. The
 * pages (app/(site)/settings/…, app/(site)/account/…) load the data and decide WHICH screen to show; these only draw
 * it, so a local fixture build can show the exact same screens without a sign-in (owner screenshots).
 */

type FormAction = (formData: FormData) => void | Promise<void>;

/** screen 1: Settings › Profile, the Privacy group (flag on) — a red text link, never a button */
export function PrivacySettingsSection() {
  return (
    <section aria-labelledby="privacy-settings" className="flex flex-col gap-1 border-t border-line pt-6" data-delete-account="in-app">
      <h2 id="privacy-settings" className="text-h3 font-semibold text-fg">
        Privacy
      </h2>
      <p className="flex min-h-12 items-center justify-between gap-3 text-body text-fg-secondary" data-download-data="soon">
        <span>Download my data</span>
        <span className="text-body-sm text-fg-muted">Coming soon</span>
      </p>
      <Link href={DELETE_START_PATH} className="focus-ring inline-flex min-h-12 w-fit items-center rounded-badge font-medium text-danger-700 underline-offset-2 hover:underline" data-delete-link="">
        Delete my account
      </Link>
    </section>
  );
}

/** screen 2: "What happens" + one tick. A plain GET form: the tick travels to the confirm screen as ?understood=1 */
export function WhatHappensScreen({ coins, pro }: { coins: number; pro: boolean }) {
  return (
    <DeletionScreen title="Delete your account?" sub={`You have ${UNDO_DAYS} days to change your mind.`} marker="what-happens">
      <ul className="flex flex-col gap-3" aria-label="What happens">
        <HappensItem kind="lost">Profile, progress, mistakes and notes are deleted</HappensItem>
        <HappensItem kind="lost">
          Your {coins.toLocaleString("en-IN")} {coins === 1 ? "coin is" : "coins are"} lost
        </HappensItem>
        {pro && <HappensItem kind="lost">Library Pro ends now. Refund only within 7 days of buying</HappensItem>}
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
      <Link href="/settings/profile" className={QUIET_CLASS} data-keep-account="">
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
        You&apos;ve been signed out on all devices. Sign in before then to restore it.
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
  "too-late": "The 7 days are over, so this account can't be restored.",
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
