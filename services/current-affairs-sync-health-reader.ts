import "server-only";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import type { SyncHealthReader } from "@/services/current-affairs-production-sync.service";
import { createSupabaseSyncLog } from "@/services/current-affairs-sync-log.service";
import { computeRunLogHealth } from "@/lib/current-affairs/sync-log";

/**
 * CA-7.5a: the read-only DB reader behind GET /api/admin/current-affairs/sync-status. Two reads of
 * current_affairs_articles: the number of DRAFT rows with no author, and the newest one's created_at. No id, slug,
 * headline or author is read or returned. A read error THROWS (the health check reports UNREACHABLE, never a 0).
 * CA-8.1: also the run log (ca_sync_runs: counts, statuses, codes, times — no ids) for OK / WARN / ALERT.
 */
export function createSyncHealthReader(): SyncHealthReader {
  return {
    async runLog(nowMs: number, switchOn: boolean) {
      const log = createSupabaseSyncLog();
      const [runs7d, lastSuccessAt, oldestRunAt] = await Promise.all([
        log.recentRuns(new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString(), 500),
        log.lastSuccessAt(),
        log.oldestRunAt(),
      ]);
      return computeRunLogHealth({ nowMs, switchOn, runs7d, lastSuccessAt, oldestRunAt });
    },
    async authorlessDrafts() {
      const supabase = createAdminServerSupabaseClient();
      const counted = await supabase
        .from("current_affairs_articles")
        .select("id", { count: "exact", head: true })
        .eq("status", "DRAFT")
        .is("created_by", null);
      if (counted.error) throw Object.assign(new Error("CA_HEALTH_READ_FAILED"), { dbCode: counted.error.code });
      const newest = await supabase
        .from("current_affairs_articles")
        .select("created_at")
        .eq("status", "DRAFT")
        .is("created_by", null)
        .order("created_at", { ascending: false })
        .limit(1);
      if (newest.error) throw Object.assign(new Error("CA_HEALTH_READ_FAILED"), { dbCode: newest.error.code });
      const row = (newest.data || [])[0] as { created_at?: unknown } | undefined;
      if (typeof counted.count !== "number") throw new Error("CA_HEALTH_COUNT_MISSING");
      return {
        count: counted.count,
        lastCreatedAt: typeof row?.created_at === "string" ? row.created_at : null,
      };
    },
  };
}
