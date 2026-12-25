import Link from "next/link";
import { DELETE_START_PATH, UNDO_DAYS } from "@/lib/privacy/account-deletion";
import { DeleteSurveyLink } from "@/components/settings/delete-flow";

/**
 * PRIVACY-1 Phase A (mockup 127), screen 1 — THE shared "Your data" block (flag on): Download my data (Coming soon) and a
 * red "Delete my account" text link, never a button. ONBOARD-1 Phase C v3 (owner 24 Dec 2026) shows it in Settings ›
 * Privacy as grouped rows; the link and its text are unchanged. Its own file: Settings must not load the deletion
 * screens' code (ROUTE-JS-BUDGET).
 * ONBOARD-FIX-1 Part B (188): the link is wrapped by the 4-question survey popup (optional answers, then this same
 * href); the link itself, its text and colour are unchanged.
 */
export function PrivacySettingsSection() {
  return (
    <section aria-labelledby="privacy-settings" className="mb-7" data-delete-account="in-app">
      <h2 id="privacy-settings" className="mb-3 font-heading text-h3 font-semibold text-cl-charcoal">
        Your data
      </h2>
      <ul className="overflow-hidden rounded-card border border-cl-line bg-cl-white">
        <li className="flex min-h-14 items-center justify-between gap-3 border-b border-cl-line px-4 py-3 text-body-sm sm:px-5" data-download-data="soon">
          <span className="font-semibold text-cl-charcoal">Download my data</span>
          <span className="rounded-full bg-cl-cloud px-2.5 py-0.5 text-caption font-semibold text-cl-slate">Coming soon</span>
        </li>
        <li className="px-4 py-3 sm:px-5">
          <DeleteSurveyLink>
            <DeleteRow />
          </DeleteSurveyLink>
        </li>
      </ul>
    </section>
  );
}

function DeleteRow() {
  return (
    <span className="flex flex-col gap-0.5">
      <Link href={DELETE_START_PATH} className="focus-ring inline-flex min-h-12 w-fit items-center rounded-badge text-body-sm font-semibold text-danger-700 underline-offset-2 hover:underline" data-delete-link="">
        Delete my account
      </Link>
      <span className="text-caption text-cl-slate">Removed after {UNDO_DAYS} days; you can restore it until then. Payment records and invoices are kept as the law requires.</span>
    </span>
  );
}
