import Link from "next/link";
import { DELETE_START_PATH } from "@/lib/privacy/account-deletion";

/**
 * PRIVACY-1 Phase A (mockup 127), screen 1: Settings › Profile, the Privacy group (flag on) — a red text link, never a
 * button. Its own file: the profile page must not load the deletion screens' code (ROUTE-JS-BUDGET).
 */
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
