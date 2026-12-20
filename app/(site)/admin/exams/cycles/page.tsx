import React from "react";
import { AdminService } from "@/services/admin.service";
import { RecruitmentCycles } from "@/components/admin/cycles/recruitment-cycles";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { loadPickerMeta } from "@/lib/admin/exam-picker-list";
import { toPickerExams } from "@/lib/admin/exam-picker-core";
import { getIstCurrentDateTime } from "@/lib/utils";
import { studentsSeeById } from "@/lib/admin/cycles-students";
import { loadCycleAiExams } from "@/lib/admin/cycle-ai-exams";

export const dynamic = "force-dynamic";

export const revalidate = 0;

interface Props {
  searchParams: Promise<{ category?: string }>;
}

/**
 * Exams › Cycles — recruitment cycles only. ADMIN-UX-5 (approved mockup section 2): the 7-day daily program moved to
 * Tests › Test programs (/admin/mock-tests/programs). Same guard, same URL (?category=<exam slug>), same reads.
 */
export default async function AdminSchedulesPage({ searchParams }: Props) {
  await requireAdminPage({ permission: "exams.edit", path: "/admin/exams/cycles" });
  const params = await searchParams;
  const categoryFilter = params.category;

  const [schedules, categories] = await Promise.all([
    AdminService.getAdminSchedules(categoryFilter),
    AdminService.getAdminCategories({ includeDrafts: true }), // ADMIN-DRAFT-EXAMS: draft exams too (setup before go-live)
  ]);
  const chosen = categories.find((c) => c.slug === categoryFilter || c.id === categoryFilter) ?? null;
  // ADMIN-UX-5 (decision 137): the shared exam picker's list — the same exams, grouped by category, internal (QA) hidden
  const pickerExams = toPickerExams(
    categories.map((c) => ({ id: c.id, title: c.title, isActive: c.isActive, slug: c.slug })),
    await loadPickerMeta(),
    chosen?.id,
  );
  // no exam in the URL: the first exam the picker offers (never a hidden internal exam)
  const exam = chosen ?? categories.find((c) => c.id === pickerExams[0]?.id) ?? null;
  const cycles = exam
    ? schedules
        .filter((s) => s.categoryId === exam.id || s.categorySlug.toLowerCase() === exam.slug.toLowerCase())
        .map((s) => ({
          id: s.id,
          cycleYear: s.cycleYear,
          status: s.status,
          notificationDate: s.notificationDate,
          applicationStartDate: s.applicationStartDate,
          applicationEndDate: s.applicationEndDate,
          examWindowStart: s.examWindowStart,
          examWindowEnd: s.examWindowEnd,
          admitCardDate: s.admitCardDate,
          resultDate: s.resultDate,
          officialNoticeUrl: s.officialNoticeUrl,
          totalVacancies: s.totalVacancies,
          datesTentative: s.datesTentative,
        }))
    : [];

  // CYCLE-AI-PREFILL: the prompt facts of every exam the panel can pick (read-only; any failure = no AI fill)
  const aiExams = await loadCycleAiExams(pickerExams.map((e) => e.id));

  return (
    <RecruitmentCycles
      exam={exam ? { id: exam.id, title: exam.title, slug: exam.slug, isActive: exam.isActive } : null}
      pickerExams={pickerExams}
      cycles={cycles}
      studentsSee={exam ? studentsSeeById(cycles, exam.isActive) : {}}
      todayIst={getIstCurrentDateTime().istDateStr}
      aiExams={aiExams}
    />
  );
}
