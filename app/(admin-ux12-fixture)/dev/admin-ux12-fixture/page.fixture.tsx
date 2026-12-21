import { notFound } from "next/navigation";
import { AdminMockTestsManager, type MockPatternReadiness, type MockTestItem } from "@/components/admin/admin-mock-tests-manager";
import { AdminPatternsManager } from "@/components/admin/admin-patterns-manager";
import { AdminPatternPage } from "@/components/admin/admin-sections-manager";
import type { AdminCategoryItem, AdminPatternItem, AdminSectionItem } from "@/services/admin.service";
import type { PickerExam } from "@/lib/admin/exam-picker-core";
import { readinessByPattern, sectionReadiness, type PatternReadiness } from "@/lib/admin/pattern-readiness";

/**
 * ADMIN-UX-12 test fixture: the three REAL redesigned screens (Mock tests, Patterns, one pattern's page) with made-up data,
 * for the owner's screenshots — WITHOUT any sign-in, session or Supabase call. Safety:
 *   - a route only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a deployed build; and a
 *     404 unless that variable is set (defence in depth)
 *   - no server read: every row below is invented (fake ids, exam names only, no people); buttons that submit call the
 *     real server actions, which refuse without an admin session (nothing can change)
 * ?screen= mocks (default) | mocks-empty | patterns | pattern | pattern-empty
 */
export const dynamic = "force-dynamic";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const T = "2026-12-10T09:30:00.000Z";

const cat = (n: number, title: string, slug: string): AdminCategoryItem => ({ id: id(n), title, slug, category: "SSC", description: null, isActive: true, patternsCount: 2, schedulesCount: 1, mockTestsCount: 3, questionsCount: 900, createdAt: T });
const CATS = [cat(1, "SSC GD Constable", "ssc-gd-constable"), cat(2, "SSC CGL", "ssc-cgl")];
const PICKER: PickerExam[] = CATS.map((c) => ({ id: c.id, title: c.title, isActive: true, categoryId: id(90), categoryName: "SSC", categoryOrder: 1, slug: c.slug }));

const pat = (n: number, exam: AdminCategoryItem, name: string, tier: string, q: number, marks: number, min: number, neg: number, active: boolean, secs: number, mocks: number): AdminPatternItem => ({
  id: id(n), name, tierName: tier, cycleYear: 2026, durationMinutes: min, totalQuestions: q, totalMarks: marks, negativeMarkValue: neg, isActive: active,
  categoryId: exam.id, categoryName: exam.title, categorySlug: exam.slug, sectionsCount: secs, mockTestsCount: mocks, questionsCount: q, createdAt: T,
});
const GD = pat(11, CATS[0], "SSC GD Tier 1", "Tier 1 (CBE)", 80, 160, 60, 0.25, true, 5, 2);
const CGL1 = pat(12, CATS[1], "SSC CGL Tier 1", "Tier 1 (CBE)", 100, 200, 60, 0.5, true, 4, 1);
const CGL2 = pat(13, CATS[1], "SSC CGL Tier 2", "Tier 2 (Paper 1)", 150, 450, 135, 1, false, 0, 0);
const PATTERNS = [GD, CGL1, CGL2];

const sec = (n: number, p: AdminPatternItem, name: string, subject: string, need: number, bank: number, pub: number, group: string | null = null): AdminSectionItem => ({
  id: id(n), name, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), categoryId: p.categoryId, categoryName: p.categoryName, categorySlug: p.categorySlug, patternId: p.id, patternName: p.name,
  subjectName: subject, subjectId: id(n + 500), questionCount: need, questionsInBank: bank, questionsPublished: pub, topicsCount: 6, marksPerQuestion: 2, totalMarks: need * 2, negativeMark: 0.25, isActive: true, choiceGroup: group,
});
const SECTIONS: AdminSectionItem[] = [
  sec(21, GD, "General Intelligence and Reasoning", "Reasoning", 20, 64, 31),
  sec(22, GD, "General Knowledge and General Awareness", "General Awareness", 20, 40, 12),
  sec(23, GD, "Elementary Mathematics", "Quantitative Aptitude", 20, 55, 28),
  sec(24, GD, "English", "English Language", 20, 30, 20, "language"),
  sec(25, GD, "Hindi", "Hindi Language", 20, 18, 9, "language"),
  sec(31, CGL1, "General Intelligence and Reasoning", "Reasoning", 25, 90, 40),
  sec(32, CGL1, "General Awareness", "General Awareness", 25, 70, 30),
  sec(33, CGL1, "Quantitative Aptitude", "Quantitative Aptitude", 25, 88, 33),
  sec(34, CGL1, "English Comprehension", "English Language", 25, 61, 26),
];

const mock = (n: number, p: AdminPatternItem, title: string, published: boolean, attempts: number, updated: string, medium: "en" | "hi" | null = null): MockTestItem => ({
  id: id(n), title, slug: title.toLowerCase().replace(/[^a-z0-9]+/g, "-"), durationMinutes: p.durationMinutes, totalQuestions: p.totalQuestions, totalMarks: p.totalMarks,
  isPublished: published, status: published ? "published" : "draft", createdAt: T, updatedAt: updated, attemptsCount: attempts,
  categoryId: p.categoryId, categoryName: p.categoryName, categorySlug: p.categorySlug, patternId: p.id, patternName: p.name, sectionsCount: 1, medium,
});
const MOCKS = [
  mock(41, CGL1, "SSC CGL 2026 Full Mock 01", true, 214, "2026-12-08T10:00:00.000Z"),
  mock(42, GD, "SSC GD 2026 Full Mock 01", true, 96, "2026-12-11T08:00:00.000Z", "en"),
  mock(43, GD, "SSC GD 2026 Full Mock 02", false, 0, "2026-12-13T12:00:00.000Z"),
  mock(44, CGL1, "SSC CGL 2026 Full Mock 02", false, 0, "2026-12-14T06:00:00.000Z"),
];

function mockReadiness(sections: AdminSectionItem[]) {
  const out: Record<string, MockPatternReadiness> = {};
  for (const [pid, r] of readinessByPattern(sections)) {
    const short = sections.find((s) => s.patternId === pid && !sectionReadiness(s).ready);
    out[pid] = { ...r, examId: short?.categoryId ?? "", shortSubjectId: short?.subjectId ?? null, shortSubjectName: short?.subjectName ?? null };
  }
  return out;
}

export default async function AdminUx12Fixture({ searchParams }: { searchParams: Promise<{ screen?: string }> }) {
  if (process.env.APP_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const { screen = "mocks" } = await searchParams;

  if (screen === "mocks" || screen === "mocks-empty") {
    const empty = screen === "mocks-empty";
    return (
      <AdminMockTestsManager
        tests={empty ? [] : MOCKS}
        categories={CATS}
        pickerExams={PICKER}
        patterns={PATTERNS.filter((p) => p.isActive && (!empty || p.categoryId === CATS[0].id))}
        readiness={mockReadiness(SECTIONS)}
        currentCategory={empty ? CATS[0].slug : undefined}
      />
    );
  }
  if (screen === "patterns") {
    const readiness: Record<string, PatternReadiness> = Object.fromEntries(readinessByPattern(SECTIONS));
    return <AdminPatternsManager patterns={PATTERNS} readiness={readiness} categories={CATS} pickerExams={PICKER} cycles={[]} />;
  }
  if (screen === "pattern" || screen === "pattern-empty") {
    const p = screen === "pattern" ? GD : CGL2;
    const subjects = [...new Set(SECTIONS.map((s) => s.subjectName ?? ""))].map((name, i) => ({ id: id(700 + i), name }));
    return <AdminPatternPage pattern={p} sections={SECTIONS.filter((s) => s.patternId === p.id)} subjects={subjects} mockCount={p.mockTestsCount} />;
  }
  notFound();
}
