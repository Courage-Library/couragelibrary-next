"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PillRouteTabs } from "@/components/admin/pill-tabs";
import { activeSection, type NavGroup } from "@/lib/admin/nav";

/**
 * ADMIN-IA-1 phase B: above every admin page — for a section with several pages, its route tabs + its page actions
 * (pill tabs, decision 136 / DESIGN_SYSTEM §17: components/admin/pill-tabs.tsx)
 * (ADMIN-UX-2 fixes, decision 134: the path lives in the top bar only — no second breadcrumb line here) (verbs: Syllabus import, New lesson, Import questions). Everything comes from
 * the role-filtered nav the layout passes (lib/admin/nav.ts), so a tab or action the role cannot open is never shown;
 * the pages still guard themselves. Client side because the admin layout persists across navigations.
 */
export function AdminSectionBar({ nav, pathname: pathnameOverride }: { nav: NavGroup[]; /** test fixtures only (ADMIN-UX-16) */ pathname?: string }) {
  const realPath = usePathname();
  const pathname = pathnameOverride ?? (realPath || "/admin");
  const a = activeSection(pathname, nav);
  if (!a || a.item.href === "/admin") return null;
  // BULK-IMPORTER-2 (decision 157): a tab's deeper page (NavTab.pages, e.g. the Bulk importer) is a full page of its own —
  // no section tabs above it; the top-bar path leads back
  if (a.tab?.pages?.some((p) => pathname === p.href || pathname.startsWith(p.href + "/"))) return null;
  const tabs = a.item.tabs ?? [];
  const actions = (a.item.actions ?? []).filter((x) => !x.inPage);
  if (tabs.length <= 1 && actions.length === 0) return null;
  return (
    <div className="mb-5 flex flex-col gap-3" data-section-bar="">
      {(tabs.length > 1 || actions.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {tabs.length > 1 ? (
            <PillRouteTabs label={`${a.item.label} pages`} tabs={tabs} current={a.tab?.href ?? null} data-section-tabs="" />
          ) : (
            <span />
          )}
          {actions.length > 0 && (
            <div className="flex flex-wrap gap-2" data-section-actions="">
              {actions.map((x) => (
                <Link
                  key={x.href + x.label}
                  href={x.href}
                  className="focus-ring inline-flex min-h-10 items-center gap-1.5 rounded-control border border-line-control bg-surface px-3 text-[13px] font-semibold text-fg hover:bg-ink-50"
                >
                  {x.label}
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
