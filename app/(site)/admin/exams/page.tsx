import React from "react";
import { ExamOnboardingService } from "@/services/exam-onboarding/exam-onboarding.service";
import { ExamManagementView } from "@/components/admin/exam-onboarding/exam-management-view";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { listCategoryOptions } from "@/lib/exams/category-admin";
import { visibleBodies } from "@/lib/qa/fixtures";
import { loadAdminExamsList } from "@/lib/admin/exams-list";
import { applyExamFilters, categoryChoices, parseExamFilters, type ExamListRow } from "@/lib/admin/exams-list-core";

export const dynamic = "force-dynamic";

export const revalidate = 0;

/**
 * ADMIN-UX-3: the exams list. Guard first (staff + admin, unchanged); then the server-only read model; the URL
 * (?status, ?q, ?category, ?internal=1) filters on the server, so it works without JavaScript and internal (QA) exams
 * reach the browser only when "Show internal (QA)" is ticked.
 */
export default async function AdminExamsPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await requireAdminPage({ permission: "exams.edit", path: "/admin/exams" });
  const filters = parseExamFilters(await searchParams);
  const [all, orgs, categoryOptions] = await Promise.all([
    loadAdminExamsList().catch(() => null as ExamListRow[] | null),
    ExamOnboardingService.getConductingOrgs().catch(() => []),
    listCategoryOptions().catch(() => []),
  ]);
  const { rows, counts } = applyExamFilters(all ?? [], filters);

  return (
    <ExamManagementView
      rows={rows}
      counts={counts}
      filters={filters}
      categories={categoryChoices(all ?? [], filters.internal)}
      loadFailed={all === null}
      conductingOrgs={visibleBodies(orgs, viewer.userEmail)}
      canEditLogos={viewer.can("exams.branding")}
      categoryOptions={categoryOptions}
    />
  );
}
