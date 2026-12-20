import React from "react";
import { AdminService } from "@/services/admin.service";
import { AdminMockTestsManager, MockTestItem, type MockPatternReadiness } from "@/components/admin/admin-mock-tests-manager";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { loadPickerMeta } from "@/lib/admin/exam-picker-list";
import { toPickerExams } from "@/lib/admin/exam-picker-core";
import { readinessByPattern, sectionReadiness } from "@/lib/admin/pattern-readiness";

export const dynamic = "force-dynamic";

export const revalidate = 0;

interface Props {
  searchParams: Promise<{
    category?: string;
    pattern?: string;
  }>;
}

export default async function AdminMockTestsPage({ searchParams }: Props) {
  await requireAdminPage({ permission: "mocks.edit", path: "/admin/mock-tests" });
  const params = await searchParams;
  const categoryFilter = params.category;
  const patternFilter = params.pattern;

  // ADMIN-UX-12: + the sections (their readiness) — ONE read for every pattern of the chosen exam (one counts rpc per
  // exam inside getAdminSections; no per-pattern or per-mock read)
  const [tests, categories, patterns, sections] = await Promise.all([
    AdminService.getAdminMockTests(patternFilter, categoryFilter),
    AdminService.getAdminCategories(),
    AdminService.getAdminPatterns(categoryFilter),
    AdminService.getAdminSections(undefined, categoryFilter),
  ]);

  // ADMIN-UX-5 (decision 137): the shared exam picker's list — the same exams, grouped by category, internal (QA) hidden
  const pickerExams = toPickerExams(
    categories.map((c) => ({ id: c.id, title: c.title, isActive: c.isActive, slug: c.slug })),
    await loadPickerMeta(),
    categories.find((c) => c.slug === categoryFilter || c.id === categoryFilter)?.id,
  );

  // ADMIN-UX-12: each pattern's readiness + its first short section (where "Add questions" goes), computed here so the
  // client gets a small map, never the section rows
  const readiness: Record<string, MockPatternReadiness> = {};
  for (const [id, r] of readinessByPattern(sections)) {
    const short = sections.find((s) => s.patternId === id && !sectionReadiness(s).ready);
    readiness[id] = { ...r, examId: short?.categoryId ?? "", shortSubjectId: short?.subjectId ?? null, shortSubjectName: short?.subjectName ?? null };
  }

  return (
    <AdminMockTestsManager
      tests={tests as unknown as MockTestItem[]}
      categories={categories}
      pickerExams={pickerExams}
      // PATTERN-INACTIVE-LIST: the admin pattern list now includes inactive patterns; mock creation offers ACTIVE only
      patterns={patterns.filter((p) => p.isActive)}
      readiness={readiness}
      currentCategory={categoryFilter}
      currentPattern={patternFilter}
    />
  );
}
