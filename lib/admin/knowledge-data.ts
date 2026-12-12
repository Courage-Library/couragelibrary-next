import "server-only";
import { AdminExamKnowledgeService } from "@/services/exam-knowledge/admin-exam-knowledge.service";
import { loadPickerMeta } from "@/lib/admin/exam-picker-list";
import { toPickerExams, type PickerExam } from "@/lib/admin/exam-picker-core";
import { cleanId } from "@/lib/admin/knowledge-view";

/**
 * ADMIN-UX-6: the shared reads of the Knowledge pages (server only, read only). Every page calls requireAdminPage FIRST
 * and only then these. They use the same service reads as the old studio page (getExamsAndCycles, getDraftsList) and
 * the shared picker list (decision 137: grouped, internal / QA exams hidden).
 */
export interface KnowledgeExam {
  id: string;
  name: string;
  slug: string;
  cycles: Array<{ id: string; year: number }>;
}

export async function loadKnowledgeExams(selectedId: string | null): Promise<{ exams: KnowledgeExam[]; pickerExams: PickerExam[]; selected: KnowledgeExam | null }> {
  const data = await AdminExamKnowledgeService.getExamsAndCycles().catch(() => ({ exams: [] as Awaited<ReturnType<typeof AdminExamKnowledgeService.getExamsAndCycles>>["exams"] }));
  const exams: KnowledgeExam[] = (data.exams || []).map((e) => ({ id: e.id, name: e.name, slug: e.slug, cycles: (e.cycles || []).map((c) => ({ id: c.id, year: c.year })) }));
  const wanted = cleanId(selectedId);
  const meta = await loadPickerMeta();
  const pickerExams = toPickerExams(
    (data.exams || []).map((e) => ({ id: e.id, title: e.name, isActive: e.is_active, slug: e.slug })),
    meta,
    wanted,
  );
  // no (or an unknown) exam in the URL: the first exam the picker offers — never a hidden internal exam
  const selected = exams.find((e) => e.id === wanted) ?? exams.find((e) => e.id === pickerExams[0]?.id) ?? null;
  return { exams, pickerExams, selected };
}

/** the unpublished versions (the Queue), newest first — the service's own list (it never selects whole payloads) */
export async function loadQueue(examId?: string | null) {
  const id = cleanId(examId);
  return AdminExamKnowledgeService.getDraftsList(id ? { examId: id } : undefined).catch(() => []);
}
