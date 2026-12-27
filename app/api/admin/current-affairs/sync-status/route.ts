import { guardAdminRoute, toRouteErrorResponse } from "@/lib/auth/require-admin";
import { NextResponse } from "next/server";
import { CurrentAffairsProductionSyncService } from "@/services/current-affairs-production-sync.service";
import { createSyncHealthReader } from "@/services/current-affairs-sync-health-reader";

export const dynamic = "force-dynamic";

/**
 * Protected Admin Endpoint: Current Affairs ingestion health (CA-7.5a).
 * Access: current_affairs.edit (admin / staff). Answers counts and states only — no host, key, feed URL, headline or
 * id. The DB is really read (no module memory); a read failure is reported as UNREACHABLE, never as connected.
 */
export async function GET() {
  try {
    const authCheck = await guardAdminRoute({ permission: "current_affairs.edit" });
    if (!authCheck.ok) return authCheck.response;

    const health = await CurrentAffairsProductionSyncService.checkHealth(createSyncHealthReader());

    return NextResponse.json(
      {
        success: true,
        data: health,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error: unknown) {
    return toRouteErrorResponse("admin/current-affairs/sync-status GET", error);
  }
}
