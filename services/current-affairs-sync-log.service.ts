import "server-only";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import {
  EMPTY_COUNTS,
  countsOf,
  type CaSyncLogStore,
  type CaSyncRunRow,
  type CaSyncTrigger,
} from "@/lib/current-affairs/sync-log";

/**
 * CA-8.1: the run log store on Supabase (service role, server only; migration 195). Every read or write error THROWS
 * with its Postgres / PostgREST code only (never DB text); 23505 on the single-RUNNING index is the lock answer, 23505 on
 * the item key is a re-decided item. Counts and codes only — the columns read are named one by one.
 */

const RUN_COLS =
  "started_at, ended_at, trigger, status, dry_run, error_code, inspected, drafted, recovered, duplicates, rejected, failed, retries, rejected_adapter, rejected_gate1, rejected_gate2, rejected_gate3, rejected_gate4, gate_read_failures, feed_files_read";

function fail(stage: string, error: { code?: string } | null | undefined): never {
  throw Object.assign(new Error(`CA_SYNC_LOG_${stage}_FAILED`), { dbCode: error?.code || undefined, errorCode: "RUN_LOG_FAILED" });
}

// typed by the generated types since 195 is applied (types step, 30 Dec 2026)
type Db = ReturnType<typeof createAdminServerSupabaseClient>;

export function createSupabaseSyncLog(client?: Db): CaSyncLogStore {
  const db = (): Db => client ?? createAdminServerSupabaseClient();
  return {
    async markStale(cutoffIso) {
      const r = await db()
        .from("ca_sync_runs")
        .update({ status: "STALE", ended_at: new Date().toISOString(), error_code: "STALE_TAKEN_OVER" })
        .eq("status", "RUNNING")
        .lt("started_at", cutoffIso)
        .select("id");
      if (r.error) fail("STALE", r.error);
      return (r.data || []).length;
    },
    async startRun(trigger: CaSyncTrigger, dryRun: boolean) {
      const r = await db().from("ca_sync_runs").insert({ trigger, status: "RUNNING", dry_run: dryRun }).select("id").single();
      if (r.error) {
        if (r.error.code === "23505") return { ok: false, lockHeld: true } as const;
        fail("START", r.error);
      }
      const id = r.data?.id;
      if (typeof id !== "string") fail("START", { code: "NO_ID" });
      return { ok: true, runId: id } as const;
    },
    async logSkipped(trigger, dryRun, errorCode) {
      const now = new Date().toISOString();
      const r = await db().from("ca_sync_runs").insert({ trigger, status: "SKIPPED", dry_run: dryRun, started_at: now, ended_at: now, error_code: errorCode, ...EMPTY_COUNTS });
      if (r.error) fail("SKIPPED", r.error);
    },
    async decidedKeys(feed, externalKeys) {
      const out = new Set<string>();
      const keys = Array.from(new Set(externalKeys));
      for (let i = 0; i < keys.length; i += 50) {
        const r = await db()
          .from("ca_sync_items")
          .select("external_key, payload_checksum")
          .eq("feed", feed)
          .in("external_key", keys.slice(i, i + 50))
          .in("outcome", ["DRAFT_CREATED", "REJECTED", "DUPLICATE"])
          .limit(1000);
        if (r.error) fail("KEYS", r.error);
        for (const row of (r.data || []) as Array<{ external_key: string; payload_checksum: string }>) out.add(`${row.external_key}|${row.payload_checksum}`);
      }
      return out;
    },
    async writeItem(runId, item) {
      const r = await db().from("ca_sync_items").insert({ run_id: runId, ...item });
      if (r.error) {
        if (r.error.code === "23505") return { duplicateKey: true };
        fail("ITEM", r.error);
      }
      return { duplicateKey: false };
    },
    async finishRun(runId, status, counts, errorCode) {
      const r = await db()
        .from("ca_sync_runs")
        .update({ status, ended_at: new Date().toISOString(), error_code: errorCode, ...countsOf(counts) })
        .eq("id", runId)
        .eq("status", "RUNNING")
        .select("id");
      if (r.error) fail("FINISH", r.error);
      if ((r.data || []).length !== 1) fail("FINISH", { code: "NOT_RUNNING" });
    },
    async purgeBefore(cutoffIso) {
      const r = await db().from("ca_sync_runs").delete().lt("started_at", cutoffIso).neq("status", "RUNNING").select("id");
      if (r.error) fail("PURGE", r.error);
      return (r.data || []).length;
    },
    async recentRuns(sinceIso, limit) {
      const r = await db().from("ca_sync_runs").select(RUN_COLS).gte("started_at", sinceIso).order("started_at", { ascending: false }).limit(limit);
      if (r.error) fail("RECENT", r.error);
      return (r.data || []) as CaSyncRunRow[];
    },
    async lastSuccessAt() {
      const r = await db()
        .from("ca_sync_runs")
        .select("started_at")
        .eq("dry_run", false)
        .in("status", ["COMPLETED", "PARTIAL"])
        .order("started_at", { ascending: false })
        .limit(1);
      if (r.error) fail("LAST_SUCCESS", r.error);
      const v = (r.data || [])[0]?.started_at;
      return typeof v === "string" ? v : null;
    },
    async oldestRunAt() {
      const r = await db().from("ca_sync_runs").select("started_at").order("started_at", { ascending: true }).limit(1);
      if (r.error) fail("OLDEST", r.error);
      const v = (r.data || [])[0]?.started_at;
      return typeof v === "string" ? v : null;
    },
  };
}

/** The canonical topic every machine draft is mapped to first (a reviewer refines it in Studio, Option A review-first). */
export const CA_SYNC_TAXONOMY_SLUG = "current-affairs";

/**
 * CA-8.1: the ids the feed adapter needs, read once per run. Exactly ONE canonical node with slug "current-affairs" must
 * exist (0 or 2+ → TAXONOMY_UNRESOLVED, the run is ABORTED: a configuration error, never a guess). Exam tags resolve
 * only to the adapter's canonical exam slugs; a slug with no exam row is left out (the adapter warns, the draft keeps
 * no exam mapping for it).
 */
export async function resolveSyncMaps(slugs: readonly string[], client?: Db): Promise<{ taxonomyNodeId: string; examIdMap: Record<string, string> }> {
  const db: Db = client ?? createAdminServerSupabaseClient();
  const tax = await db.from("canonical_taxonomy_nodes").select("id").eq("slug", CA_SYNC_TAXONOMY_SLUG).limit(2);
  if (tax.error) fail("TAXONOMY", tax.error);
  const rows = (tax.data || []) as Array<{ id?: unknown }>;
  if (rows.length !== 1 || typeof rows[0].id !== "string") {
    throw Object.assign(new Error("CA_SYNC_TAXONOMY_UNRESOLVED"), { errorCode: "TAXONOMY_UNRESOLVED", found: rows.length });
  }
  const ex = await db.from("exams").select("id, slug").in("slug", [...slugs]);
  if (ex.error) fail("EXAMS", ex.error);
  const examIdMap: Record<string, string> = {};
  for (const r of (ex.data || []) as Array<{ id?: unknown; slug?: unknown }>) if (typeof r.id === "string" && typeof r.slug === "string") examIdMap[r.slug] = r.id;
  return { taxonomyNodeId: rows[0].id, examIdMap };
}
