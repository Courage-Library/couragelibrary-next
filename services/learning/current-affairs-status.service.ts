/**
 * TEST-CONTENT-PUBLIC-COUNT: how many Current Affairs articles are PUBLISHED — decides the Current Affairs row on the
 * exam page and the course (lib/learning/current-affairs-row.ts). The visitor's own client (anon-readable, as on the
 * landing page). A failed read counts as 0: the row then says "Coming soon" without a link, never a dead link.
 */
import "server-only";
import type { AppSupabaseClient } from "@/lib/supabase/types";

export async function publishedCurrentAffairsCount(supabase: AppSupabaseClient): Promise<number> {
  try {
    const r = await supabase.from("current_affairs_articles").select("id", { count: "exact", head: true }).eq("status", "PUBLISHED");
    return r.error ? 0 : r.count ?? 0;
  } catch {
    return 0;
  }
}
