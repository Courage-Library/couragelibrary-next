import React from "react";
import { AdminService } from "@/services/admin.service";
import { AdminSchedulesManager } from "@/components/admin/admin-schedules-manager";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { loadPickerMeta } from "@/lib/admin/exam-picker-list";
import { toPickerExams } from "@/lib/admin/exam-picker-core";

export const dynamic = "force-dynamic";

export const revalidate = 0;

interface Props {
  searchParams: Promise<{ category?: string }>;
}

export default async function AdminSchedulesPage({ searchParams }: Props) {
  await requireAdminPage({ allowStaff: true, path: "/admin/exams/cycles" });
  const params = await searchParams;
  const categoryFilter = params.category;

  const [schedules, categories, dailyProgramData] = await Promise.all([
    AdminService.getAdminSchedules(categoryFilter),
    AdminService.getAdminCategories({ includeDrafts: true }), // ADMIN-DRAFT-EXAMS: draft exams too (setup before go-live)
    AdminService.getAdminDailyMockProgram(categoryFilter),
  ]);

  // ADMIN-UX-5 (decision 137): the shared exam picker's list — the same exams, grouped by category, internal (QA) hidden
  const pickerExams = toPickerExams(
    categories.map((c) => ({ id: c.id, title: c.title, isActive: c.isActive, slug: c.slug })),
    await loadPickerMeta(),
    categories.find((c) => c.slug === categoryFilter || c.id === categoryFilter)?.id,
  );

  return (
    <AdminSchedulesManager
      schedules={schedules}
      categories={categories}
      pickerExams={pickerExams}
      dailyProgramData={dailyProgramData}
      currentCategory={categoryFilter}
    />
  );
}
