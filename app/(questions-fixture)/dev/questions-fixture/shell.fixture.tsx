"use client";

import { useMemo, type ReactNode } from "react";
import { AdminSidebar } from "@/components/admin/admin-sidebar";
import { visibleNav } from "@/lib/admin/nav";
import { presetViewer } from "@/lib/admin/viewer";

const FIXTURE_PATH = "/dev/questions-fixture";
const BULK_PATH = "/admin/questions/add/bulk";

/**
 * STEP3-ALIGN (?shell=1): the real admin shell around a fixture screen — the same boxes and classes as
 * app/(site)/admin/layout.tsx (sidebar, #admin-content as the one scroller; a plain box as high as the top bar stands in for it:
 * gate ADMIN-UX-8 keeps the real bar in the admin layout). Without it a page that scrolls behind
 * its own list cannot be seen in a fixture. Gate scripts/test_step3_align.cjs compares the classes with the layout's.
 */
export function FixtureAdminShell({ children }: { children: ReactNode }) {
  const nav = useMemo(
    () =>
      visibleNav(presetViewer("admin").can, { ADAPTIVE: true, LIVE_TESTS: true, SUPPORT: true, PAYMENTS: true }).map((g) => ({
        ...g,
        items: g.items.map((it) => ({ ...it, tabs: it.tabs?.map((t) => ({ ...t, pages: t.pages?.map((p) => (p.href === BULK_PATH ? { ...p, href: FIXTURE_PATH } : p)) })) })),
      })),
    [],
  );
  return (
    <div className="fixed inset-0 z-50">
      <div data-admin-shell="" data-no-glass="" className="relative flex h-dvh max-h-dvh w-full flex-col overflow-hidden bg-canvas text-fg antialiased md:flex-row">
        <AdminSidebar nav={nav} badges={{ inReview: 12 }} />
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex h-16 shrink-0 items-center border-b border-line bg-surface px-4 text-[14px] font-medium text-fg sm:px-6">Questions › Add questions › Bulk importer</div>
          <div id="admin-content" tabIndex={-1} className="relative min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-4 outline-none sm:p-6 xl:px-[30px] xl:py-6">
            <div className="mx-auto w-full max-w-[1500px]">{children}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
