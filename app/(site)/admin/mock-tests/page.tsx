import React from "react";
import { AdminService } from "@/services/admin.service";
import { AdminMockTestsManager, MockTestItem } from "@/components/admin/admin-mock-tests-manager";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { loadPickerMeta } from "@/lib/admin/exam-picker-list";
import { toPickerExams } from "@/lib/admin/exam-picker-core";

export const dynamic = "force-dynamic";

export const revalidate = 0;

interface Props {
  searchParams: Promise<{
    category?: string;
    pattern?: string;
  }>;
}

export default async function AdminMockTestsPage({ searchParams }: Props) {
  await requireAdminPage({ allowStaff: true, path: "/admin/mock-tests" });
  const params = await searchParams;
  const categoryFilter = params.category;
  const patternFilter = params.pattern;

  const [tests, categories, patterns] = await Promise.all([
    AdminService.getAdminMockTests(patternFilter, categoryFilter),
    AdminService.getAdminCategories(),
    AdminService.getAdminPatterns(categoryFilter),
  ]);

  // ADMIN-UX-5 (decision 137): the shared exam picker's list — the same exams, grouped by category, internal (QA) hidden
  const pickerExams = toPickerExams(
    categories.map((c) => ({ id: c.id, title: c.title, isActive: c.isActive, slug: c.slug })),
    await loadPickerMeta(),
    categories.find((c) => c.slug === categoryFilter || c.id === categoryFilter)?.id,
  );

  return (
    <AdminMockTestsManager
      tests={tests as unknown as MockTestItem[]}
      categories={categories}
      pickerExams={pickerExams}
      // PATTERN-INACTIVE-LIST: the admin pattern list now includes inactive patterns; mock creation offers ACTIVE only
      patterns={patterns.filter((p) => p.isActive)}
      currentCategory={categoryFilter}
      currentPattern={patternFilter}
    />
  );
}
