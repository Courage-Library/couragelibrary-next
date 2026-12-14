import "server-only";
import { AdminQuestionFactoryService } from "@/services/question-factory/admin-question-factory.service";
import { loadPickerMeta } from "@/lib/admin/exam-picker-list";
import { toPickerExams, type PickerExam } from "@/lib/admin/exam-picker-core";
import type { FactoryTaxonomy } from "@/components/admin/questions/taxonomy";

/**
 * ADMIN-UX-11: what Add questions › Type / Generate choose from — the Question Factory taxonomy tree (the existing
 * guarded read) and the shared exam picker's list. Call ONLY after the page guard.
 */
export async function loadAddQuestionsData(): Promise<{ taxonomy: FactoryTaxonomy; taxonomyError: string | null; pickerExams: PickerExam[] }> {
  const res = await AdminQuestionFactoryService.getTaxonomyTree();
  const taxonomy: FactoryTaxonomy = res.success && res.data ? (res.data as FactoryTaxonomy) : { subjects: [], topics: [], subtopics: [], exams: [] };
  const pickerExams = toPickerExams(taxonomy.exams.map((e) => ({ id: e.id, title: e.title, slug: e.slug })), await loadPickerMeta());
  return { taxonomy, taxonomyError: res.success ? null : res.error || "The topics could not be loaded.", pickerExams };
}
