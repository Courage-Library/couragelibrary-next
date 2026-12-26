'use server';


import { guardAdminAction, sanitizeActionResult } from "@/lib/auth/require-admin";
/**
 * COURAGE LIBRARY — QUESTION FACTORY SERVER ACTIONS
 * Phase QF-1: Question Factory Core
 *
 * Thin server-action boundary for the admin Question Factory studio.
 * Authorization (AdminService.checkIsAdminOrStaff) is enforced inside every
 * AdminQuestionFactoryService method; the service-role client never leaves the server.
 */

import { revalidatePath } from 'next/cache';
import { AdminQuestionFactoryService } from '@/services/question-factory/admin-question-factory.service';
import { revalidatePublicPages } from "@/lib/cache/revalidate-public";
import type {
  QuestionAuthoringItem,
  QuestionContextRequest,
  QuestionImportMode,
  QuestionReviewChecklist,
  QuestionReviewQueueFilters,
} from '@/types/question-factory';

const FACTORY_PATH = '/admin/questions/drafts';

function refresh() {
  revalidatePath(FACTORY_PATH);
}

export async function qfGetTaxonomyTreeAction() {
  const __auth = await guardAdminAction({ permission: "questions.view" });
  if (!__auth.ok) return __auth;
  return sanitizeActionResult("qfGetTaxonomyTreeAction", await (AdminQuestionFactoryService.getTaxonomyTree()));
}

export async function qfGeneratePromptAction(request: QuestionContextRequest) {
  const __auth = await guardAdminAction({ permission: "questions.add" });
  if (!__auth.ok) return __auth;
  return sanitizeActionResult("qfGeneratePromptAction", await (AdminQuestionFactoryService.generatePrompt(request)));
}

export async function qfImportAction(rawInput: string, mode: QuestionImportMode) {
  const __auth = await guardAdminAction({ permission: "questions.add" });
  if (!__auth.ok) return __auth;
  const res = await AdminQuestionFactoryService.importAiPayload(rawInput, mode === 'commit' ? 'commit' : 'dry-run');
  if (mode === 'commit') refresh();
  return sanitizeActionResult("qfImportAction", await (res));
}

export async function qfListReviewQueueAction(filters: QuestionReviewQueueFilters) {
  const __auth = await guardAdminAction({ permission: "questions.review" });
  if (!__auth.ok) return __auth;
  return sanitizeActionResult("qfListReviewQueueAction", await (AdminQuestionFactoryService.listReviewQueue(filters)));
}

export async function qfGetVersionDetailAction(versionId: string) {
  const __auth = await guardAdminAction({ permission: "questions.view" });
  if (!__auth.ok) return __auth;
  return sanitizeActionResult("qfGetVersionDetailAction", await (AdminQuestionFactoryService.getVersionDetail(versionId)));
}

export async function qfSubmitForReviewAction(versionId: string, notes?: string) {
  const __auth = await guardAdminAction({ permission: "questions.edit" });
  if (!__auth.ok) return __auth;
  const res = await AdminQuestionFactoryService.submitForReview(versionId, notes);
  refresh();
  return sanitizeActionResult("qfSubmitForReviewAction", await (res));
}

export async function qfRequestChangesAction(versionId: string, notes: string) {
  const __auth = await guardAdminAction({ permission: "questions.review" });
  if (!__auth.ok) return __auth;
  const res = await AdminQuestionFactoryService.requestChanges(versionId, notes);
  refresh();
  return sanitizeActionResult("qfRequestChangesAction", await (res));
}

/** REVIEW-STUDENT-FIXPACK F16 a/b: an admin may approve a draft directly (decided in the service); `via` is audit detail only */
export async function qfApproveAction(versionId: string, checklist: QuestionReviewChecklist, notes?: string, via?: string) {
  const __auth = await guardAdminAction({ permission: "questions.review" });
  if (!__auth.ok) return __auth;
  const res = await AdminQuestionFactoryService.approve(versionId, checklist, notes, via === 'key_A' ? 'key_A' : 'button');
  refresh();
  return sanitizeActionResult("qfApproveAction", await (res));
}

export async function qfRejectAction(versionId: string, notes: string) {
  const __auth = await guardAdminAction({ permission: "questions.review" });
  if (!__auth.ok) return __auth;
  const res = await AdminQuestionFactoryService.reject(versionId, notes);
  refresh();
  return sanitizeActionResult("qfRejectAction", await (res));
}

export async function qfEditDraftAction(versionId: string, item: QuestionAuthoringItem) {
  const __auth = await guardAdminAction({ permission: "questions.edit" });
  if (!__auth.ok) return __auth;
  const res = await AdminQuestionFactoryService.editDraft(versionId, item);
  refresh();
  return sanitizeActionResult("qfEditDraftAction", await (res));
}

export async function qfPublishAction(versionId: string) {
  const __auth = await guardAdminAction({ permission: "questions.publish" });
  if (!__auth.ok) return __auth;
  const res = await AdminQuestionFactoryService.publish(versionId);
  refresh();
  revalidatePath('/admin/questions');
  revalidatePublicPages(); // PERF-HOME-1: the cached public pages show this
  return sanitizeActionResult("qfPublishAction", await (res));
}

/** IMPORTER-POLISH-B: the reviewer's time-sensitive switch (audited in the service) */
export async function qfSetTimeSensitiveAction(questionId: string, value: boolean) {
  const __auth = await guardAdminAction({ permission: "questions.edit" });
  if (!__auth.ok) return __auth;
  const res = await AdminQuestionFactoryService.setTimeSensitive(questionId, value);
  refresh();
  revalidatePath('/admin/questions');
  revalidatePublicPages(); // the public question count and samples leave these questions out
  return sanitizeActionResult("qfSetTimeSensitiveAction", await (res));
}

export async function qfGetCoverageAction(subjectId?: string) {
  const __auth = await guardAdminAction({ permission: "questions.view" });
  if (!__auth.ok) return __auth;
  return sanitizeActionResult("qfGetCoverageAction", await (AdminQuestionFactoryService.getCoverage(subjectId)));
}

/** Courage Studio focus review: one version with its server-side auto checks (same guard as every QF action). */
export async function qfGetFocusItemAction(versionId: string, reviewSessionId?: string) {
  const __auth = await guardAdminAction({ permission: "questions.view" });
  if (!__auth.ok) return __auth;
  // REVIEW-STUDENT-FIXPACK F16 c: the server writes an admin's "viewed" mark here (never the client)
  return sanitizeActionResult("qfGetFocusItemAction", await (AdminQuestionFactoryService.getFocusItem(versionId, reviewSessionId ?? null)));
}

/**
 * REVIEW-STUDENT-FIXPACK F16 c — "Approve all seen": ADMIN ONLY (no allowStaff here, and the service checks the role
 * again). Only versions with this admin's viewed mark from this review session are approved; the rest are refused.
 */
export async function qfApproveAllSeenAction(versionIds: string[], reviewSessionId: string) {
  const __auth = await guardAdminAction({ permission: "questions.bulk_publish" });
  if (!__auth.ok) return __auth;
  const res = await AdminQuestionFactoryService.approveAllSeen(versionIds, reviewSessionId);
  refresh();
  return sanitizeActionResult("qfApproveAllSeenAction", await (res));
}

/** REVIEW-STUDENT-FIXPACK F16 d — bulk Publish: ADMIN ONLY; each id through the same server publish (APPROVED only) */
export async function qfBulkPublishAction(versionIds: string[]) {
  const __auth = await guardAdminAction({ permission: "questions.bulk_publish" });
  if (!__auth.ok) return __auth;
  const res = await AdminQuestionFactoryService.bulkPublish(versionIds);
  refresh();
  revalidatePath('/admin/questions');
  revalidatePublicPages(); // PERF-HOME-1: the cached public pages show this
  return sanitizeActionResult("qfBulkPublishAction", await (res));
}

// ---------------------------------------------------------------------------------------------------------------------
// PASSAGE-GROUPS P1 (190): a passage set is reviewed, approved, rejected, published and edited as ONE unit. Each action
// has the same permission as the same action on one question; the service checks again and writes its audit row.
// ---------------------------------------------------------------------------------------------------------------------

export async function qfGetPassageSetAction(passageVersionId: string) {
  const __auth = await guardAdminAction({ permission: "questions.view" });
  if (!__auth.ok) return __auth;
  return sanitizeActionResult("qfGetPassageSetAction", await (AdminQuestionFactoryService.getPassageSet(passageVersionId)));
}

export async function qfSubmitSetForReviewAction(passageVersionId: string, notes?: string) {
  const __auth = await guardAdminAction({ permission: "questions.edit" });
  if (!__auth.ok) return __auth;
  const res = await AdminQuestionFactoryService.submitSetForReview(passageVersionId, notes);
  refresh();
  return sanitizeActionResult("qfSubmitSetForReviewAction", await (res));
}

export async function qfApproveSetAction(passageVersionId: string, checklist: Record<string, boolean>, notes?: string) {
  const __auth = await guardAdminAction({ permission: "questions.review" });
  if (!__auth.ok) return __auth;
  const res = await AdminQuestionFactoryService.approveSet(passageVersionId, checklist, notes);
  refresh();
  return sanitizeActionResult("qfApproveSetAction", await (res));
}

export async function qfRequestSetChangesAction(passageVersionId: string, notes: string) {
  const __auth = await guardAdminAction({ permission: "questions.review" });
  if (!__auth.ok) return __auth;
  const res = await AdminQuestionFactoryService.requestSetChanges(passageVersionId, notes);
  refresh();
  return sanitizeActionResult("qfRequestSetChangesAction", await (res));
}

export async function qfRejectSetAction(passageVersionId: string, notes: string) {
  const __auth = await guardAdminAction({ permission: "questions.review" });
  if (!__auth.ok) return __auth;
  const res = await AdminQuestionFactoryService.rejectSet(passageVersionId, notes);
  refresh();
  return sanitizeActionResult("qfRejectSetAction", await (res));
}

export async function qfPublishSetAction(passageVersionId: string) {
  const __auth = await guardAdminAction({ permission: "questions.publish" });
  if (!__auth.ok) return __auth;
  const res = await AdminQuestionFactoryService.publishSet(passageVersionId);
  refresh();
  revalidatePath('/admin/questions');
  return sanitizeActionResult("qfPublishSetAction", await (res));
}

export async function qfSaveSetAction(passageVersionId: string, edit: { title: string | null; text: string; items: Array<QuestionAuthoringItem & { position: number }> }) {
  const __auth = await guardAdminAction({ permission: "questions.edit" });
  if (!__auth.ok) return __auth;
  const res = await AdminQuestionFactoryService.saveSet(passageVersionId, edit);
  refresh();
  return sanitizeActionResult("qfSaveSetAction", await (res));
}
