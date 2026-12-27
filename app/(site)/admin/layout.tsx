import React from "react";
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { requireTeamPage } from "@/lib/auth/require-admin";
import { AdminSidebar } from "@/components/admin/admin-sidebar";
import { isFeatureEnabled } from "@/config/features";
import { isPaymentsEnabled } from "@/config/payments";
import { isSupportTicketsEnabled } from "@/lib/support/tickets";
import { AdminTopHeader } from "@/components/admin/admin-top-header";
import { AdminSectionBar } from "@/components/admin/admin-section-bar";
import { routePermission, visibleNav, type NavFlags } from "@/lib/admin/nav";
import { viewerOf } from "@/lib/admin/viewer";
import { PATHNAME_HEADER } from "@/lib/http/pathname-header";
import { getAdminFirstName } from "@/lib/admin/today";
import { getSidebarCounts } from "@/lib/admin/sidebar-counts";
import { readSidebarPrefs, SIDEBAR_PREFS_COOKIE } from "@/lib/admin/sidebar-prefs";
// ADMIN-BUTTONS-1: admin pill buttons + squared status labels, scoped to [data-admin-shell]; only the admin loads it
import "./admin-buttons.css";
import "./admin-polish.css";
// DESIGN-V2-1 P1: the admin keeps palette B (generated; gate ADMIN-PALETTE-PIN) — only under data-palette="b"
import "./admin-palette-pin.css";

interface AdminLayoutProps {
  children: React.ReactNode;
}

export default async function AdminLayout({ children }: AdminLayoutProps) {
  // SEC-1C / RBAC-FIX R-A: team members only (anonymous → login, students → 404, MFA still due → the MFA page). Not a
  // security boundary on its own — each page authorizes itself, by its own permission, before fetching.
  const ctx = await requireTeamPage({ path: "/admin" });
  const { userId } = ctx;

  // SEC-1C L-04: a request for a page whose permission the viewer lacks gets the site 404 here, BEFORE any admin shell
  // renders or streams (single source: ROUTE_PERMISSIONS in lib/admin/nav.ts; the middleware forwards the pathname).
  // The page's own guard stays as defence in depth.
  const need = routePermission((await headers()).get(PATHNAME_HEADER));
  if (need && !ctx.can(need)) notFound();
  const viewer = viewerOf(ctx);

  // ADMIN-UX-1 phase B (Q1) / RBAC-FIX R-A: only pages this viewer can open (by permission), only live features
  const flags: NavFlags = { ADAPTIVE: isFeatureEnabled("ADAPTIVE"), LIVE_TESTS: isFeatureEnabled("LIVE_TESTS"), SUPPORT: isSupportTicketsEnabled(), PAYMENTS: isPaymentsEnabled() };
  const nav = visibleNav(ctx.can, flags);
  // ADMIN-UX-16 (D3/D4): the sidebar counts — one cached, role-aware summary (counts only; read after the guard, server
  // side). D5: this browser's narrow / Coming-later choice comes from its own cookie, so the server renders the right
  // width (no layout jump on load).
  const [badges, firstName, cookieStore] = await Promise.all([getSidebarCounts(viewer, flags), getAdminFirstName(userId), cookies()]);
  const prefs = readSidebarPrefs(cookieStore.get(SIDEBAR_PREFS_COOKIE)?.value);
  const searchPlaceholder = viewer.searchUsers ? "Search questions, users, tickets…" : "Search questions and tickets…";

  return (
    // BRAND-2 (#72): admin is a "never glass" zone (data-no-glass turns every backdrop blur off)
    // SHELL-SCROLL-FIX-1: exactly one viewport tall and a containing block (relative): absolutely positioned descendants
    // (sr-only labels, menus) are clipped here instead of stretching the document; #admin-content is the ONE scroller
    <div data-admin-shell="" data-palette="b" data-no-glass="" className="relative flex h-dvh max-h-dvh w-full flex-col overflow-hidden bg-canvas text-fg antialiased md:flex-row">
      <a
        href="#admin-content"
        className="sr-only z-90 rounded-control bg-surface px-4 py-3 text-body-sm font-semibold text-primary-700 shadow-e2 focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus-ring"
      >
        Skip to admin content
      </a>
      <AdminSidebar nav={nav} badges={badges} prefs={prefs} />

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <AdminTopHeader nav={nav} viewer={viewer} firstName={firstName} searchPlaceholder={searchPlaceholder} />
        {/* the only scrolling region; the root shell already provides the single <main> landmark */}
        <div id="admin-content" tabIndex={-1} className="relative min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-4 outline-none sm:p-6 xl:px-[30px] xl:py-6">
          <div className="mx-auto w-full max-w-[1500px]">
            {/* ADMIN-IA-1: breadcrumbs + the section's route tabs + its page actions, all from the role-filtered nav */}
            <AdminSectionBar nav={nav} />
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
