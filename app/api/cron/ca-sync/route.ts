import { NextRequest, NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { caSyncBothSwitchesOn, CA_SYNC_REPO_SWITCH_HEADER } from "@/lib/current-affairs/sync-switch";
import { runScheduledSync } from "@/services/current-affairs-scheduled-sync.service";
import { createSupabaseSyncLog, resolveSyncMaps } from "@/services/current-affairs-sync-log.service";
import { CA_FEED_EXAM_SLUGS } from "@/services/current-affairs-feed-adapter.service";

/**
 * CA-8.1 scheduled Current Affairs fetch (owner brief 30 Dec 2026; CA-7.5 Step 0 §2). The workflow ca-sync.yml only
 * TRIGGERS it (every 3 h; owner-only switches, default OFF). Same pattern as /api/cron/emails:
 *   - POST only (no GET handler → 405); the ONLY auth is `Authorization: Bearer $CRON_SECRET` (≥ 16 chars), compared in
 *     constant time over SHA-256 digests; anything else → 401, before any read
 *   - BOTH switches must be exactly "true" — the Worker variable CA_SYNC_ENABLED and the repository variable
 *     CA_SYNC_ENABLED (sent by the workflow in the X-CA-Sync-Switch header) — else 200 { skipped: "SWITCH_OFF" }
 *     before anything is read (no feed, no database)
 *   - body { trigger: "schedule" | "manual", dryRun: boolean } (anything else → 400, nothing read)
 *   - DRAFT only, through the 7.5a runner and all five gates; nothing can approve, compile or publish from here
 *   - answers / logs COUNTS and stable codes only (never a headline, link, host, key or id)
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const digest = (s: string) => createHash("sha256").update(s).digest();
function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET ?? "";
  if (secret.length < 16) return false;
  return timingSafeEqual(digest(req.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`));
}

async function readInput(req: NextRequest): Promise<{ trigger: "schedule" | "manual"; dryRun: boolean } | null> {
  const raw = await req.text().catch(() => "");
  if (raw.length > 200) return null;
  let b: unknown;
  try {
    b = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!b || typeof b !== "object" || Array.isArray(b)) return null;
  const o = b as Record<string, unknown>;
  const keys = Object.keys(o).sort().join(",");
  if (keys !== "dryRun,trigger") return null;
  if ((o.trigger !== "schedule" && o.trigger !== "manual") || typeof o.dryRun !== "boolean") return null;
  return { trigger: o.trigger, dryRun: o.dryRun };
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ ok: false }, { status: 401 });
  if (!caSyncBothSwitchesOn(process.env, req.headers.get(CA_SYNC_REPO_SWITCH_HEADER))) {
    return NextResponse.json({ ok: true, skipped: "SWITCH_OFF" }, { headers: { "Cache-Control": "no-store" } });
  }
  const input = await readInput(req);
  if (!input) return NextResponse.json({ ok: false, error: "BAD_INPUT" }, { status: 400 });

  const a = await runScheduledSync(input, {
    store: createSupabaseSyncLog(),
    fetchImpl: (url, init) => fetch(url, init),
    resolveMaps: () => resolveSyncMaps(CA_FEED_EXAM_SLUGS),
  });
  console.log(
    `[cron ca-sync] trigger=${a.trigger} dry_run=${a.dryRun} status=${a.status} code=${a.errorCode ?? "-"} level=${a.level} alert=${a.alert} ${Object.entries(a.counts)
      .map(([k, n]) => `${k}=${n}`)
      .join(" ")}`,
  );
  return NextResponse.json(a, { headers: { "Cache-Control": "no-store" } });
}
