import "server-only";
import { unstable_cache } from "next/cache";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { reportWriteFailure } from "@/lib/ops/write-failure";
import { loadWaitingCounts } from "./support-inbox.server";
import type { NavBadges, NavFlags } from "./nav";
import type { AdminViewer } from "./viewer";

/**
 * ADMIN-UX-16 (owner D3 / D4): the sidebar's blue counts — ONE cached summary for the admin layout (and for ADMIN-UX-15 to
 * reuse; the Dashboard is not changed here).
 *   inReview       questions waiting review (question_versions IN_REVIEW) — Questions › Review is a staff tab
 *   caDrafts       current-affairs drafts (current_affairs_articles DRAFT) — a staff page
 *   supportWaiting what waits under Reports & support = ADMIN-UX-13's loadWaitingCounts (one definition per number: the
 *                  same statuses and role rules as the inbox pages), summed ONLY over the sources this role can open:
 *                  question reports (admin only) + tickets (only while SUPPORT is on) + community flags
 * Count-only (head: true) reads, service role, called ONLY after the layout's requireAdminPage. Cached 60 s per
 * role + SUPPORT flag: no user id, e-mail or row content in the key or the value. A failed read throws inside the cache
 * function (a throw is never cached) and the caller gets {} — every badge hidden; this function never throws.
 */
export const SIDEBAR_COUNTS_TTL_S = 60;

type Head = PromiseLike<{ count: number | null; error: { code?: string } | null }>;

async function headCount(table: string, q: Head): Promise<number> {
  const { count, error } = await q;
  if (error) {
    reportWriteFailure({ fn: "AdminSidebarCounts", table, op: "select", code: error.code ?? null, ids: { table } });
    throw new Error("SIDEBAR_COUNT_READ_FAILED");
  }
  return count ?? 0;
}

/** Pure: which sources this viewer may see (RBAC-FIX R-A: the same permissions as those pages). */
export function supportSources(v: Pick<AdminViewer, "reports" | "tickets" | "flags">, support: boolean): Array<"reports" | "tickets" | "flags"> {
  return [...(v.reports ? (["reports"] as const) : []), ...(support && v.tickets ? (["tickets"] as const) : []), ...(v.flags ? (["flags"] as const) : [])];
}

/**
 * Pure: the Reports & support badge from loadWaitingCounts. Only this role's sources are summed; one of them null means
 * its read failed (loadWaitingCounts reports it) → throw, so nothing is cached and every badge is hidden (never an
 * undercount).
 */
export function supportWaitingFrom(w: { tickets: number | null; reports: number | null; flags: number | null }, v: Pick<AdminViewer, "reports" | "tickets" | "flags">, support: boolean): number {
  const parts = supportSources(v, support).map((s) => w[s]);
  if (parts.some((n) => n === null)) throw new Error("SIDEBAR_COUNT_READ_FAILED");
  return (parts as number[]).reduce((a, n) => a + n, 0);
}

async function readCounts(v: Pick<AdminViewer, "reports" | "tickets" | "flags">, support: boolean): Promise<Required<NavBadges>> {
  const sb = createAdminServerSupabaseClient();
  const head = { count: "exact" as const, head: true };
  const [inReview, caDrafts, waiting] = await Promise.all([
    headCount("question_versions", sb.from("question_versions").select("id", head).eq("lifecycle_status", "IN_REVIEW")),
    headCount("current_affairs_articles", sb.from("current_affairs_articles").select("id", head).eq("status", "DRAFT")),
    loadWaitingCounts(v.reports),
  ]);
  return { inReview, caDrafts, supportWaiting: supportWaitingFrom(waiting, v, support) };
}

/** The sidebar counts for this viewer + flags (cached 60 s per source set; {} on any failure — never throws). */
export async function getSidebarCounts(viewer: AdminViewer, flags: NavFlags): Promise<NavBadges> {
  const support = flags.SUPPORT === true;
  const v = { reports: viewer.reports, tickets: viewer.tickets, flags: viewer.flags };
  const group = `r${Number(v.reports)}t${Number(v.tickets)}f${Number(v.flags)}`;
  try {
    return await unstable_cache(() => readCounts(v, support), ["admin-sidebar-counts", "v3", group, support ? "support" : "no-support"], {
      revalidate: SIDEBAR_COUNTS_TTL_S,
    })();
  } catch {
    return {};
  }
}
