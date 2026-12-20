import React from "react";
import { AdminService } from "@/services/admin.service";
import { AdminQuestionReportsManager, AdminQuestionReportItem } from "@/components/admin/admin-question-reports-manager";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { loadWaitingCounts } from "@/lib/admin/support-inbox.server";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Question Reports | Admin Studio",
};

/**
 * F2 (#79): "Report this question" review list — ADMIN ONLY (reports are never shown to other users; staff no longer
 * read them — /admin/reports redirects here). Data: question_errata_reports via the service-role AdminService.
 * ADMIN-UX-13 (item 150): drawn in the shared Reports & support inbox layout.
 */
const REPORT_STATUSES = ["OPEN", "UNDER_REVIEW", "VERIFIED", "RESOLVED", "REJECTED"];

export default async function AdminQuestionReportsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requireAdminPage({ permission: "question_reports.manage", path: "/admin/support/question-reports" });
  const sp = await searchParams;
  const [initialReports, waiting] = await Promise.all([AdminService.getQuestionReports(), loadWaitingCounts(true)]);
  // ADMIN-UX-1 phase B: Today deep link (?status=OPEN) — initial filter only
  const initialStatus = REPORT_STATUSES.includes(String(sp.status)) ? String(sp.status) : "ALL";

  return <AdminQuestionReportsManager initialReports={initialReports as unknown as AdminQuestionReportItem[]} initialStatus={initialStatus} waiting={waiting} />;
}
