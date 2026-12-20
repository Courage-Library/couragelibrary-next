import React from "react";
import { AdminService } from "@/services/admin.service";
import { AdminPatternsManager, type PatternCycleOption } from "@/components/admin/admin-patterns-manager";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { safeAdminReturnTo } from "@/lib/admin/return-to";
import { loadPickerMeta } from "@/lib/admin/exam-picker-list";
import { toPickerExams } from "@/lib/admin/exam-picker-core";
import { readinessByPattern, type PatternReadiness } from "@/lib/admin/pattern-readiness";

export const dynamic = "force-dynamic";

export const revalidate = 0;

interface Props {
  searchParams: Promise<{ category?: string; new?: string; exam?: string; cycle?: string; returnTo?: string }>;
}

export default async function AdminPatternsPage({ searchParams }: Props) {
  await requireAdminPage({ permission: "mocks.edit", path: "/admin/mock-tests/patterns" });
  const params = await searchParams;
  const categoryFilter = params.category;

  // EXAM-INTAKE-1 E2: the cycles a new pattern can be attached to (read-only, after the page guard; inactive exams too)
  const admin = createAdminServerSupabaseClient();
  // ADMIN-UX-12: + the sections, for each pattern's readiness bar — ONE read for the whole list (one counts rpc per exam
  // inside getAdminSections; never one read per pattern)
  const [patterns, categories, cyclesRes, sections] = await Promise.all([
    AdminService.getAdminPatterns(categoryFilter),
    AdminService.getAdminCategories({ includeDrafts: true }), // ADMIN-DRAFT-EXAMS: draft exams too (setup before go-live)
    admin.from("exam_cycles").select("id, exam_id, cycle_year, status").order("cycle_year", { ascending: false }),
    AdminService.getAdminSections(undefined, categoryFilter),
  ]);
  const readiness: Record<string, PatternReadiness> = Object.fromEntries(readinessByPattern(sections));
  const cycles: PatternCycleOption[] = (cyclesRes.data ?? []).map((c) => ({ id: c.id, examId: c.exam_id, year: c.cycle_year, status: c.status }));
  // ADMIN-UX-2 fixes (decision 134): "Create pattern" from the syllabus page opens New pattern with the exam and cycle
  // filled in, and comes back after a save. Only known ids are used; returnTo is checked here, on the server.
  const prefillExam = categories.find((c) => c.id === params.exam)?.id ?? null;
  const prefillCycle = prefillExam ? (cycles.find((c) => c.id === params.cycle && c.examId === prefillExam)?.id ?? null) : null;
  const prefill = params.new === "1" ? { examId: prefillExam, cycleId: prefillCycle } : null;
  const returnTo = safeAdminReturnTo(params.returnTo);
  // ADMIN-UX-5 (decision 137): the shared exam picker's list — the same exams, grouped by category, internal (QA) hidden
  const pickerExams = toPickerExams(categories.map((c) => ({ id: c.id, title: c.title, isActive: c.isActive, slug: c.slug })), await loadPickerMeta(), [
    prefillExam,
    categories.find((c) => c.slug === categoryFilter || c.id === categoryFilter)?.id,
  ]);

  return (
    <AdminPatternsManager
      patterns={patterns}
      readiness={readiness}
      categories={categories}
      pickerExams={pickerExams}
      cycles={cycles}
      currentCategory={categoryFilter}
      prefill={prefill}
      returnTo={returnTo}
    />
  );
}
