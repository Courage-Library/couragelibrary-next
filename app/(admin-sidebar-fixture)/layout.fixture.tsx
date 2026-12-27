import type { Metadata } from "next";
import "../(site)/admin/admin-buttons.css";
import "../(site)/admin/admin-polish.css";
// DESIGN-V2-1 P1: the admin keeps palette B (generated; gate ADMIN-PALETTE-PIN) — only under data-palette="b"
import "../(site)/admin/admin-palette-pin.css";

/**
 * ADMIN-UX-16 test fixture group — exists ONLY in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions);
 * never in a deployed build. The admin shell markup (same classes as app/(site)/admin/layout.tsx) with the REAL sidebar
 * and section bar, for the owner's screenshots — no sign-in, no session, no Supabase call.
 */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function AdminSidebarFixtureLayout({ children }: { children: React.ReactNode }) {
  return (
    <main data-palette="b" id="main-content" tabIndex={-1} className="outline-none" data-admin-sidebar-fixture="">
      {children}
    </main>
  );
}
