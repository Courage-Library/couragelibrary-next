import "server-only";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { reportWriteFailure } from "@/lib/ops/write-failure";
import { isSupportTicketsEnabled } from "@/lib/support/tickets";
import { WAITING_STATUSES, type WaitingCounts } from "./support-inbox";

/**
 * ADMIN-UX-13 (#150): the waiting counts of Reports & support (head counts, service role, server-only). Called by the
 * inbox pages after their guard. Question reports are admin-only, so a staff viewer gets reports: null (never the
 * number). ADMIN-UX-16 can use the same function for the sidebar badge / section tabs. A failed count is null ("—").
 */
export async function loadWaitingCounts(isAdmin: boolean): Promise<WaitingCounts> {
  const sb = createAdminServerSupabaseClient();
  const head = { count: "exact" as const, head: true };
  const count = async (table: string, p: PromiseLike<{ count: number | null; error: { code?: string } | null }>) => {
    const { count: n, error } = await p;
    if (error) {
      reportWriteFailure({ fn: "loadWaitingCounts", table, op: "select", code: error.code ?? null, ids: { table } });
      return null;
    }
    return n ?? 0;
  };
  const [tickets, reports, flags] = await Promise.all([
    isSupportTicketsEnabled() ? count("support_tickets", sb.from("support_tickets").select("id", head).in("status", [...WAITING_STATUSES.tickets])) : Promise.resolve(null),
    isAdmin ? count("question_errata_reports", sb.from("question_errata_reports").select("id", head).in("status", [...WAITING_STATUSES.reports])) : Promise.resolve(null),
    count("discussion_moderation_flags", sb.from("discussion_moderation_flags").select("id", head).in("status", [...WAITING_STATUSES.flags])),
  ]);
  return { tickets, reports, flags };
}
