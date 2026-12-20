import React from "react";
import { AdminService } from "@/services/admin.service";
import { DailyProgram } from "@/components/admin/test-programs/daily-program";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { loadPickerMeta } from "@/lib/admin/exam-picker-list";
import { toPickerExams } from "@/lib/admin/exam-picker-core";

export const dynamic = "force-dynamic";

export const revalidate = 0;

interface Props {
  searchParams: Promise<{ exam?: string; category?: string }>;
}

/**
 * Tests › Test programs — ADMIN-UX-5 (approved mockup section 3; owner decision D1). "Daily program" is the first tab:
 * the 7-day daily mock program, moved here from Exams › Cycles with the same guard (staff), the same reads
 * (AdminService.getAdminDailyMockProgram) and the same server actions. The exam comes from ?exam=<exam id>; the old
 * ?category=<exam slug> link (e.g. the redirect from /admin/exams/cycles/daily-program) still works.
 */
export default async function AdminTestProgramsPage({ searchParams }: Props) {
  await requireAdminPage({ permission: "mocks.edit", path: "/admin/mock-tests/programs" });
  const params = await searchParams;

  const categories = await AdminService.getAdminCategories({ includeDrafts: true });
  const wanted = params.exam || params.category || "";
  const chosen = wanted ? categories.find((c) => c.id === wanted || c.slug === wanted) ?? null : null;
  // ADMIN-UX-5 (decision 137): the shared exam picker's list — internal (QA) exams hidden unless chosen
  const pickerExams = toPickerExams(
    categories.map((c) => ({ id: c.id, title: c.title, isActive: c.isActive, slug: c.slug })),
    await loadPickerMeta(),
    chosen?.id,
  );
  // no exam in the URL: the first exam the picker offers (never a hidden internal exam)
  const filter = chosen?.id ?? pickerExams[0]?.id;
  const data = await AdminService.getAdminDailyMockProgram(filter);

  return (
    <div className="space-y-4" data-test-programs="">
      <DailyProgram data={data} pickerExams={pickerExams} />
    </div>
  );
}
