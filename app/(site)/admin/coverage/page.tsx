import type { Metadata } from "next";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { CoverageService } from "@/services/learning/coverage.service";
import { loadCoverageExtras, loadCoveragePickerExams } from "@/services/learning/coverage-sections.service";
import { CoverageMatrix } from "@/components/admin/lessons/coverage-matrix";

export const metadata: Metadata = { title: "Coverage and launch", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * CA-7 (design H) → ADMIN-UX-4: per exam — how much of its mapped syllabus has a published EN / HI lesson, by syllabus
 * section, and the course launch. Admin only. The counts and the launch are CoverageService (unchanged); the section
 * split, the newest lesson time and the picker's categories are extra reads (coverage-sections.service, read only).
 */
export default async function CoveragePage({ searchParams }: { searchParams: Promise<{ exam?: string }> }) {
  await requireAdminPage({ permission: "system.view", path: "/admin/coverage" }); // admin only
  const { exam } = await searchParams;
  const exams = await CoverageService.listExams();
  const list = exams.success ? exams.data : [];
  const selectedId = exam && list.some((e) => e.id === exam) ? exam : (list.find((e) => e.launch)?.id ?? list[0]?.id ?? null);
  const [view, picker] = await Promise.all([
    selectedId ? CoverageService.forExam(selectedId) : Promise.resolve(null),
    loadCoveragePickerExams(
      list.map((e) => e.id),
      selectedId,
    ),
  ]);
  const ok = view && view.success ? view.data : null;
  const extras = ok && ok.state === "OK" ? await loadCoverageExtras(ok.exam.id, ok.cycleId, ok.coverage.rows.map((r) => r.nodeId)) : null;
  return (
    <CoverageMatrix
      exams={list}
      pickerExams={picker.success ? picker.data : []}
      view={ok}
      sections={extras && extras.success ? extras.data.sections : extras ? null : []}
      lastLessonAt={extras && extras.success ? extras.data.lastLessonAt : null}
      loadError={!exams.success ? exams.error : view && !view.success ? view.error : null}
    />
  );
}
