"use server";

/**
 * EXAM-INTAKE-1 E2 — exam-by-exam syllabus, server actions. ADMIN ONLY (decisions write the master tree). Every action:
 * guardAdminAction first, then ExamIntakeService / SyllabusIntakeService (service role after their own guard; the
 * database re-checks every rule and audits). Publish reuses the existing validate + publish actions unchanged.
 * Nothing here writes exams / exam_cycles / exam_patterns / pattern_sections / stages (owner: no new exam-data store).
 */
import { revalidatePath } from "next/cache";
import { guardAdminAction, sanitizeActionResult } from "@/lib/auth/require-admin";
import { ExamIntakeService, type ExamIntakeResult } from "@/services/syllabus/exam-intake.service";
import { SyllabusIntakeService, type IntakeResult } from "@/services/syllabus/intake.service";
import { INTAKE_DECISIONS, type IntakeDecision } from "@/lib/syllabus/intake-types";

/** Close matches are decided one at a time (owner): bulk is only "reuse all exact" and "approve all new subtopics". */
const E2_BULK = ["LINK_EXACT", "APPROVE_CHILDREN"] as const;

function done<T>(r: ExamIntakeResult<T> | IntakeResult<T>, examId?: string | null, sessionId?: string | null) {
  if (r.success) {
    revalidatePath("/admin/syllabus");
    if (examId) revalidatePath(`/admin/syllabus/exams/${examId}`);
    if (examId && sessionId) revalidatePath(`/admin/syllabus/exams/${examId}/review/${sessionId}`);
  }
  return r;
}

export async function openExamDraftAction(examId: string, patternId: string) {
  const a = await guardAdminAction({ permission: "syllabus.intake" });
  if (!a.ok) return a;
  return sanitizeActionResult("openExamDraftAction", done(await ExamIntakeService.openDraft(examId, patternId), examId));
}

export async function createSubjectPasteAction(input: { examId: string; patternId: string; subjectId: string; json: string }) {
  const a = await guardAdminAction({ permission: "syllabus.intake" });
  if (!a.ok) return a;
  const r = await ExamIntakeService.createPaste(input);
  return sanitizeActionResult("createSubjectPasteAction", done(r, input.examId, r.success ? r.data.sessionId : null));
}

export async function decideExamItemAction(examId: string, sessionId: string, itemId: string, decision: string, nodeId: string | null) {
  const a = await guardAdminAction({ permission: "syllabus.intake" });
  if (!a.ok) return a;
  if (!INTAKE_DECISIONS.includes(decision as IntakeDecision) || decision === "OUTLINE") return { success: false as const, code: "VALIDATION", error: "Unknown decision." };
  return sanitizeActionResult("decideExamItemAction", done(await SyllabusIntakeService.decide(itemId, decision as IntakeDecision, nodeId), examId, sessionId));
}

export async function bulkExamItemsAction(examId: string, sessionId: string, action: string, itemIds: string[]) {
  const a = await guardAdminAction({ permission: "syllabus.intake" });
  if (!a.ok) return a;
  if (!(E2_BULK as readonly string[]).includes(action)) return { success: false as const, code: "VALIDATION", error: "Close matches are decided one at a time." };
  return sanitizeActionResult("bulkExamItemsAction", done(await SyllabusIntakeService.bulk(sessionId, action as (typeof E2_BULK)[number], itemIds), examId, sessionId));
}

export async function undoExamBulkAction(examId: string, sessionId: string) {
  const a = await guardAdminAction({ permission: "syllabus.intake" });
  if (!a.ok) return a;
  return sanitizeActionResult("undoExamBulkAction", done(await SyllabusIntakeService.undoBulk(sessionId), examId, sessionId));
}

export async function setExamOutlineAction(examId: string, sessionId: string, itemId: string, action: string) {
  const a = await guardAdminAction({ permission: "syllabus.intake" });
  if (!a.ok) return a;
  if (action !== "REPLACE" && action !== "KEEP") return { success: false as const, code: "VALIDATION", error: "Choose Keep or Replace." };
  return sanitizeActionResult("setExamOutlineAction", done(await ExamIntakeService.setOutlineAction(itemId, action), examId, sessionId));
}

export async function addSubjectToExamAction(examId: string, sessionId: string) {
  const a = await guardAdminAction({ permission: "syllabus.intake" });
  if (!a.ok) return a;
  const r = await ExamIntakeService.importSubject(sessionId);
  if (r.success) revalidatePath(`/admin/syllabus/${r.data.versionId}`);
  return sanitizeActionResult("addSubjectToExamAction", done(r, examId, sessionId));
}

export async function discardSubjectPasteAction(examId: string, sessionId: string) {
  const a = await guardAdminAction({ permission: "syllabus.intake" });
  if (!a.ok) return a;
  return sanitizeActionResult("discardSubjectPasteAction", done(await SyllabusIntakeService.discard(sessionId), examId, sessionId));
}
