import "server-only";
import { unstable_cache } from "next/cache";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { reportWriteFailure } from "@/lib/ops/write-failure";
import type { AdminRole, NavBadges, NavFlags } from "./nav";

/**
 * ADMIN-UX-16 (owner D3 / D4): the sidebar's blue counts — ONE cached summary for the admin layout (and for ADMIN-UX-15 to
 * reuse; the Dashboard is not changed here).
 *   inReview       questions waiting review (question_versions IN_REVIEW) — Questions › Review is a staff tab
 *   caDrafts       current-affairs drafts (current_affairs_articles DRAFT) — a staff page
 *   supportWaiting what waits under Reports & support, counted ONLY from the sources this role can open:
 *                  question reports OPEN / UNDER_REVIEW (admin-only tab: admin only) + tickets OPEN / IN_PROGRESS
 *                  (only while SUPPORT is on) + community flags PENDING (staff tab)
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

async function readCounts(role: AdminRole, support: boolean): Promise<Required<NavBadges>> {
  const sb = createAdminServerSupabaseClient();
  const head = { count: "exact" as const, head: true };
  const sources = supportSources(role, support);
  const [inReview, caDrafts, ...waiting] = await Promise.all([
    headCount("question_versions", sb.from("question_versions").select("id", head).eq("lifecycle_status", "IN_REVIEW")),
    headCount("current_affairs_articles", sb.from("current_affairs_articles").select("id", head).eq("status", "DRAFT")),
    ...sources.map((s) =>
      s === "reports"
        ? headCount("question_errata_reports", sb.from("question_errata_reports").select("id", head).in("status", ["OPEN", "UNDER_REVIEW"]))
        : s === "tickets"
          ? headCount("support_tickets", sb.from("support_tickets").select("id", head).in("status", ["OPEN", "IN_PROGRESS"]))
          : headCount("discussion_moderation_flags", sb.from("discussion_moderation_flags").select("id", head).eq("status", "PENDING")),
    ),
  ]);
  return { inReview, caDrafts, supportWaiting: waiting.reduce((a, n) => a + n, 0) };
}

/** The sidebar counts for this role + flags (cached 60 s; {} on any failure — never throws). */
export async function getSidebarCounts(role: AdminRole, flags: NavFlags): Promise<NavBadges> {
  const support = flags.SUPPORT === true;
  try {
    return await unstable_cache(() => readCounts(role, support), ["admin-sidebar-counts", "v1", role, support ? "support" : "no-support"], {
      revalidate: SIDEBAR_COUNTS_TTL_S,
    })();
  } catch {
    return {};
  }
}
