import React from "react";
import { AdminExamKnowledgeService } from "@/services/exam-knowledge/admin-exam-knowledge.service";
import { ExamKnowledgeStudioView } from "@/components/admin/exam-knowledge/exam-knowledge-studio-view";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { loadPickerMeta } from "@/lib/admin/exam-picker-list";
import { toPickerExams } from "@/lib/admin/exam-picker-core";

export const dynamic = "force-dynamic";

export const revalidate = 0;

interface PageProps {
  searchParams?: Promise<{ examId?: string; cycleId?: string; tab?: string; versionId?: string; mode?: string }>;
}

export default async function AdminExamKnowledgePage({ searchParams }: PageProps) {
  await requireAdminPage({ allowStaff: true, path: "/admin/exams/knowledge" });
  const params = searchParams ? await searchParams : {};
  const [kpis, examsData] = await Promise.all([
    AdminExamKnowledgeService.getDashboardKPIs().catch(() => ({
      totalExams: 0,
      activeExams: 0,
      activeCycles: 0,
      totalDocuments: 0,
      draftsAwaitingReview: 0,
      publishedDocuments: 0,
      unverifiedSources: 0,
      claimsRequiringReview: 0,
    })),
    AdminExamKnowledgeService.getExamsAndCycles().catch(() => ({ exams: [] })),
  ]);
  // ADMIN-UX-5 (decision 137): the shared exam picker's list — the same exams, grouped by category, internal (QA) hidden
  const meta = await loadPickerMeta();
  const pickerExams = toPickerExams((examsData.exams || []).map((e) => ({ id: e.id, title: e.name, isActive: e.is_active, slug: e.slug })), meta, params?.examId ?? null);

  return (
    <ExamKnowledgeStudioView
      initialKpis={kpis}
      initialExams={examsData.exams || []}
      pickerExams={pickerExams}
      initialSelectedExamId={params?.examId}
      initialSelectedCycleId={params?.cycleId}
      initialTab={params?.tab as any}
      initialVersionId={params?.versionId}
      initialAuthoringMode={params?.mode as any}
    />
  );
}
