import { guardAdminRoute, toRouteErrorResponse, sanitizeActionResult } from "@/lib/auth/require-admin";
import { NextRequest, NextResponse } from 'next/server';
import { AdminCurrentAffairsService } from '@/services/admin-current-affairs.service';
import { parseReviewRecord } from '@/lib/current-affairs/review-rules';

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await guardAdminRoute({ permission: "current_affairs.publish" });
    if (!authCheck.ok) return authCheck.response;

    const { id } = await params;
    const body = await req.json();
    const { versionId } = body;
    // CA-8.2: Current Affairs › Review sends what the reviewer confirmed (3 checks + event date); the studio sends none
    const review = body && body.review !== undefined ? parseReviewRecord(body.review) : null;

    if (!versionId) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'BAD_REQUEST',
            message: 'versionId is required.',
          },
        },
        { status: 400 }
      );
    }

    const result = await AdminCurrentAffairsService.approveDraft(id, versionId, review);
    if (!result.success) {
      return NextResponse.json(
        sanitizeActionResult("admin/current-affairs/articles/[id]/approve", {
          success: false,
          error: {
            code: 'APPROVAL_FAILED',
            message: result.error || 'Failed to approve draft',
          },
        }),
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    return toRouteErrorResponse("admin/current-affairs/articles/[id]/approve POST", error);
  }
}
