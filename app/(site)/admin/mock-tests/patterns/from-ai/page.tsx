import type { Metadata } from "next";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { PatternIntakeService } from "@/services/patterns/pattern-intake.service";
import { PatternFromAiView } from "@/components/admin/patterns/pattern-from-ai";
import { loadPickerMeta } from "@/lib/admin/exam-picker-list";
import { toPickerExams } from "@/lib/admin/exam-picker-core";

export const metadata: Metadata = { title: "Pattern from AI | Courage Library Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * PATTERN-INTAKE-1 P2: "Pattern from AI" — choose the exam + cycle, copy the prompt, paste the answer, review every value,
 * create the pattern(s) INACTIVE. Same people as the New pattern form (admin + staff).
 */
export default async function PatternFromAiPage({ searchParams }: { searchParams: Promise<{ exam?: string; cycle?: string }> }) {
  await requireAdminPage({ permission: "mocks.edit", path: "/admin/mock-tests/patterns" }); // first
  const { exam, cycle } = await searchParams;
  const r = await PatternIntakeService.screen(exam ?? null, cycle ?? null);
  if (!r.success) return <PatternFromAiView screen={null} loadError={r.error} examId={exam ?? ""} />;
  // ADMIN-UX-5 (decision 137): the shared exam picker's list — the screen's own exams, grouped by category, internal hidden
  const pickerExams = toPickerExams(r.data.exams, await loadPickerMeta(), exam ?? null);
  return <PatternFromAiView screen={r.data} loadError={null} examId={exam ?? ""} pickerExams={pickerExams} />;
}
