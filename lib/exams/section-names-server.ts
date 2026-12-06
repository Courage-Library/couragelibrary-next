/**
 * OFFICIAL-SECTION-NAMES-1: the exam's official section names (lib/exams/section-names.ts) from its ACTIVE patterns.
 * Read with the service-role client because the master SUBJECT names (canonical_taxonomy_nodes) are staff-read under
 * RLS; only public facts are read (active patterns, their section names and the master subject name).
 * Server code only (it uses the service-role client; not marked "server-only" so the offline gates that load the exam
 * services can stub it). Fail-soft: a failed read gives no names, so the student sees the master names (never an error page).
 */
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { EXAM_SECTION_NAMES_SELECT, NO_SECTION_NAMES, examSectionNames, sectionNameRows, type ExamSectionNames } from "@/lib/exams/section-names";

export async function loadExamSectionNames(examId: string | null | undefined): Promise<ExamSectionNames> {
  if (!examId) return NO_SECTION_NAMES;
  try {
    const admin = createAdminServerSupabaseClient();
    const { data, error } = await admin.from("exam_patterns").select(EXAM_SECTION_NAMES_SELECT).eq("exam_cycles.exam_id", examId).eq("is_active", true);
    if (error) return NO_SECTION_NAMES;
    return examSectionNames(sectionNameRows(data));
  } catch {
    return NO_SECTION_NAMES;
  }
}
