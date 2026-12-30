import { guardAdminRoute, toRouteErrorResponse, sanitizeActionResult } from "@/lib/auth/require-admin";
import { NextRequest, NextResponse } from 'next/server';
import { AdminCurrentAffairsService } from '@/services/admin-current-affairs.service';
import { revalidatePublicPages } from "@/lib/cache/revalidate-public";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await guardAdminRoute({ permission: "current_affairs.publish" });
    if (!authCheck.ok) return authCheck.response;

    const { id } = await params;
    // CA-8.2: Reject on Current Affairs › Review = this archive with a required reason, for a waiting story only.
    // The studio's archive sends no body (unchanged).
    const body = await req.json().catch(() => null);
    const reject = body && typeof body === 'object' && body.reject === true ? { reason: String(body.reason ?? '') } : null;

    const result = await AdminCurrentAffairsService.archiveItem(id, reject);
    if (!result.success) {
      return NextResponse.json(
        sanitizeActionResult("admin/current-affairs/articles/[id]/archive", {
          success: false,
          error: {
            code: 'ARCHIVE_FAILED',
            message: result.error || 'Failed to archive article',
          },
        }),
        { status: 400 }
      );
    }

    revalidatePublicPages(); // PERF-HOME-1: the cached public pages show the current-affairs count
    return NextResponse.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    return toRouteErrorResponse("admin/current-affairs/articles/[id]/archive POST", error);
  }
}
