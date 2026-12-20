import React from "react";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { isFeatureEnabled } from "@/config/features";
import { isPaymentsEnabled } from "@/config/payments";
import { isSupportTicketsEnabled } from "@/lib/support/tickets";
import { getAdminBlock, getNeedsYou, getReadiness, liveVersion } from "@/lib/admin/dashboard";
import { parsePeriod } from "@/lib/admin/dashboard-core";
import { DashboardView } from "./_dashboard/dashboard-view";

export const dynamic = "force-dynamic";

export const revalidate = 0;

/**
 * ADMIN-UX-15 — the admin Dashboard (owner design 152; replaces Today). READ ONLY. Guard first; then, server side:
 *   every role   Needs you (live counts, role-aware) + Content readiness (cached 5 min)
 *   admin only   KPIs, chart, ₹ this month, recent admin activity, site — getAdminBlock is NEVER called for staff, so
 *                staff never receive those values (not in props, not in HTML)
 * ?period=7|30|90 (anything else → 30). Read model: lib/admin/dashboard.ts; logic: lib/admin/dashboard-core.ts.
 */
export default async function AdminDashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireAdminPage({ permission: "team.dashboard", path: "/admin" });
  const period = parsePeriod((await searchParams).period);
  const flags = { ADAPTIVE: isFeatureEnabled("ADAPTIVE"), LIVE_TESTS: isFeatureEnabled("LIVE_TESTS"), SUPPORT: isSupportTicketsEnabled(), PAYMENTS: isPaymentsEnabled() };
  // RBAC-FIX R-A: each part by permission — stats analytics.view; the ₹ figure payments.view (Owner only) and recent
  // activity audit.view. The admin block is one shared cached read (service role); a part the viewer may not see is
  // nulled HERE, before it reaches props or HTML.
  const view = { stats: ctx.can("analytics.view"), money: ctx.can("payments.view"), coverage: ctx.can("system.view") };
  const auditView = ctx.can("audit.view");
  const [needs, readiness, adminBlock] = await Promise.all([getNeedsYou({ can: ctx.can, flags }), getReadiness(), view.stats ? getAdminBlock(period) : Promise.resolve(null)]);
  const todayLabel = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "short", timeZone: "Asia/Kolkata" }).format(new Date());
  return (
    <DashboardView
      view={view}
      period={period}
      todayLabel={todayLabel}
      needs={needs}
      readiness={readiness}
      admin={view.stats && adminBlock ? { ...adminBlock, paidThisMonth: view.money ? adminBlock.paidThisMonth : null, recent: auditView ? adminBlock.recent : null, version: liveVersion() } : null}
    />
  );
}
