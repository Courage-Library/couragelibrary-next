import type { Metadata } from "next";
// ADMIN-BUTTONS-1: the admin button / status-label styles, scoped to [data-admin-shell] as in the admin layout
import "../(site)/admin/admin-buttons.css";
import "../(site)/admin/admin-polish.css";
// DESIGN-V2-1 P1: the admin keeps palette B (generated; gate ADMIN-PALETTE-PIN) — only under data-palette="b"
import "../(site)/admin/admin-palette-pin.css";

/**
 * ADMIN-UX-15 test fixture group — exists ONLY in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions); never
 * in a deployed build. The admin content area only (no admin shell, no sign-in): page width and background as /admin.
 */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function DashboardFixtureLayout({ children }: { children: React.ReactNode }) {
  return (
    <main data-palette="b" id="main-content" tabIndex={-1} className="min-h-dvh bg-canvas px-4 py-6 text-fg outline-none sm:px-6 xl:px-[30px]" data-dashboard-fixture="">
      <div className="mx-auto w-full max-w-[1500px]" data-admin-shell="">
        {children}
      </div>
    </main>
  );
}
