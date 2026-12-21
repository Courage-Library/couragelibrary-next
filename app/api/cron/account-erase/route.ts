import { NextRequest, NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { eraseNext } from "@/services/account-deletion.service";

/**
 * PRIVACY-1 Phase A: the daily erase job (migration 181). A GitHub Actions schedule only TRIGGERS this route
 * (.github/workflows/account-erase.yml); the work is fn_erase_next_account, ONE due request per call, in its own
 * database transaction (a failure is rolled back and retried after 20 h, FAILED after 3 tries; a team / staff-history /
 * institute account is BLOCKED and left for the owner).
 *   - POST only (no GET → 405); the ONLY auth is `Authorization: Bearer $CRON_SECRET` (≥ 16 chars), constant time over
 *     SHA-256 digests; anything else → 401 before any read (as /api/cron/reconcile)
 *   - at most MAX_PER_RUN accounts per run, and stops early on a database error
 *   - migration 181 not applied → 200 { skipped: "NOT_INSTALLED" } (DEPLOY-BEFORE-ACTIVATE)
 *   - answers and logs COUNTS only (never ids or user data)
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_PER_RUN = 25;
const digest = (s: string) => createHash("sha256").update(s).digest();
function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET ?? "";
  if (secret.length < 16) return false;
  return timingSafeEqual(digest(req.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`));
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ ok: false }, { status: 401 });
  const admin = createAdminServerSupabaseClient();
  const counts = { DONE: 0, BLOCKED: 0, RETRY: 0, FAILED: 0 };
  let error: string | null = null;
  for (let i = 0; i < MAX_PER_RUN; i++) {
    const step = await eraseNext(admin);
    if ("missing" in step) return NextResponse.json({ ok: true, skipped: "NOT_INSTALLED" });
    if ("error" in step) {
      error = step.error;
      break;
    }
    if (!step.processed) break;
    counts[step.status] += 1;
  }
  console.log(`[cron account-erase] done=${counts.DONE} blocked=${counts.BLOCKED} retry=${counts.RETRY} failed=${counts.FAILED}${error ? ` error=${error}` : ""}`);
  return NextResponse.json({ ok: error === null, counts, ...(error ? { error } : {}) }, { status: error ? 500 : 200 });
}
