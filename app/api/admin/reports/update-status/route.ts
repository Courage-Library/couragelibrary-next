import { guardAdminRoute } from "@/lib/auth/require-admin";
import { NextRequest, NextResponse } from "next/server";
import { AdminService } from "@/services/admin.service";
import { DISMISS_REASON_MIN, validDismissReason } from "@/lib/admin/support-inbox";

export async function POST(req: NextRequest) {
  try {
    // F2 (#79): question reports are admin-only (staff no longer read or change them)
    const authCheck = await guardAdminRoute({ permission: "question_reports.manage" });
    if (!authCheck.ok) return authCheck.response;

    const body = await req.json();
    const { reportId, status, resolutionNotes } = body;

    if (!reportId || !status) {
      return NextResponse.json({ success: false, error: "Missing required fields" }, { status: 400 });
    }
    // ADMIN-UX-13 (owner decision 4): Dismiss (REJECTED) needs a reason; every other status is unchanged
    if (status === "REJECTED" && !validDismissReason(resolutionNotes)) {
      return NextResponse.json({ success: false, error: `Give a reason of at least ${DISMISS_REASON_MIN} characters to dismiss a report.` }, { status: 400 });
    }

    const success = await AdminService.updateQuestionReportStatus(reportId, status, resolutionNotes);
    return NextResponse.json({ success });
  } catch (error) {
    console.error("[admin/reports/update-status] Handler error:", error);
    return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 });
  }
}
