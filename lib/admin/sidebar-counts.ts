import "server-only";
import { unstable_cache } from "next/cache";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { reportWriteFailure } from "@/lib/ops/write-failure";
import { loadWaitingCounts } from "./support-inbox.server";
import type { AdminRole, NavBadges, NavFlags } from "./nav";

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

/** Pure: which sources a role may see (the same rules as the nav tabs: question reports are admin-only). */
export function supportSources(role: AdminRole, support: boolean): Array<"reports" | "tickets" | "flags"> {
  return [...(role === "admin" ? (["reports"] as const) : []), ...(support ? (["tickets"] as const) : []), "flags" as const];
}

/**
 * Pure: the Reports & support badge from loadWaitingCounts. Only this role's sources are summed; one of them null means
 * its read failed (loadWaitingCounts reports it) → throw, so nothing is cached and every badge is hidden (never an
 * undercount).
 */
export function supportWaitingFrom(w: { tickets: number | null; reports: number | null; flags: number | null }, role: AdminRole, support: boolean): number {
  const parts = supportSources(role, support).map((s) => w[s]);
  if (parts.some((n) => n === null)) throw new Error("SIDEBAR_COUNT_READ_FAILED");
  return (parts as number[]).reduce((a, n) => a + n, 0);
}

async function readCounts(role: AdminRole, support: boolean): Promise<Required<NavBadges>> {
  const sb = createAdminServerSupabaseClient();
  const head = { count: "exact" as const, head: true };
  const [inReview, caDrafts, waiting] = await Promise.all([
    headCount("question_versions", sb.from("question_versions").select("id", head).eq("lifecycle_status", "IN_REVIEW")),
    headCount("current_affairs_articles", sb.from("current_affairs_articles").select("id", head).eq("status", "DRAFT")),
    loadWaitingCounts(role === "admin"),
  ]);
  return { inReview, caDrafts, supportWaiting: supportWaitingFrom(waiting, role, support) };
}

/** The sidebar counts for this role + flags (cached 60 s; {} on any failure — never throws). */
export async function getSidebarCounts(role: AdminRole, flags: NavFlags): Promise<NavBadges> {
  const support = flags.SUPPORT === true;
  try {
    return await unstable_cache(() => readCounts(role, support), ["admin-sidebar-counts", "v2", role, support ? "support" : "no-support"], {
      revalidate: SIDEBAR_COUNTS_TTL_S,
    })();
  } catch {
    return {};
  }
}
