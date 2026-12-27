import type { Metadata } from "next";
import "../(site)/admin/admin-buttons.css";
import "../(site)/admin/admin-polish.css";
// DESIGN-V2-1 P1: the admin keeps palette B (generated; gate ADMIN-PALETTE-PIN) — only under data-palette="b"
import "../(site)/admin/admin-palette-pin.css";

/**
 * ADMIN-BUTTONS-1 test fixture group — exists ONLY in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions);
 * never in a deployed build. The admin content area only (no sidebar, header or sign-in): the same padding, width and
 * [data-admin-shell] scope as /admin (app/(site)/admin/layout.tsx), so the admin button stylesheet applies.
 */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function AdminButtonsFixtureLayout({ children }: { children: React.ReactNode }) {
  return (
    <main data-palette="b" id="main-content" tabIndex={-1} className="min-h-dvh bg-canvas text-fg outline-none" data-admin-buttons-fixture="">
      <div data-admin-shell="" className="p-4 sm:p-6 xl:px-[30px] xl:py-6">
        <div className="mx-auto w-full max-w-[1500px]">{children}</div>
      </div>
    </main>
  );
}
