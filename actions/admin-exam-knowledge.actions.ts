"use server";


import { guardAdminAction, toActionFailure, sanitizeActionResult } from "@/lib/auth/require-admin";
/**
 * COURAGE LIBRARY — ADMIN EXAM KNOWLEDGE SERVER ACTIONS
 * Phase 3H.4: Administrative Control Plane Actions
 * 
 * All actions are guarded by the canonical guard (guardAdminAction, lib/auth/require-admin).
 * Browser clients are never trusted for authorization, validation, or publication.
 */

import { revalidatePath } from 'next/cache';
import { AdminService } from '@/services/admin.service';
import { AdminExamKnowledgeService } from '@/services/exam-knowledge/admin-exam-knowledge.service';
import { revalidatePublicPages } from "@/lib/cache/revalidate-public";
import { createAdminServerSupabaseClient } from '@/lib/supabase/server';
import { approveFromSavedState, saveReviewChecks } from '@/services/exam-knowledge/knowledge-approval.server';
import {
  ExamDocReviewStatus,
  ExamSourceVerificationStatus,
  ExamClaimVerificationStatus,
} from '@/types/exam-knowledge';

export async function getAdminExamKnowledgeDashboardAction() {
  const __auth = await guardAdminAction({ permission: ["knowledge.edit", "knowledge.review", "knowledge.publish"] });
  if (!__auth.ok) return __auth;

  try {
    const kpis = await AdminExamKnowledgeService.getDashboardKPIs();
    return { success: true, kpis };
  } catch (err: any) {
    return toActionFailure("getAdminExamKnowledgeDashboardAction", err);
  }
}

export async function getExamsAndCyclesAction() {
  const __auth1 = await guardAdminAction({ permission: ["knowledge.edit", "knowledge.review", "knowledge.publish"] });
  if (!__auth1.ok) return __auth1;

  try {
    const data = await AdminExamKnowledgeService.getExamsAndCycles();
    return { success: true, exams: data.exams };
  } catch (err: any) {
    return toActionFailure("getExamsAndCyclesAction", err);
  }
}

export async function getExamWorkspaceAction(examId: string, cycleId?: string | null) {
  const __auth2 = await guardAdminAction({ permission: ["knowledge.edit", "knowledge.review", "knowledge.publish"] });
  if (!__auth2.ok) return __auth2;

  if (!examId) {
    return { success: false, error: 'examId is required.' };
  }

  try {
    const workspace = await AdminExamKnowledgeService.getExamWorkspace(examId, cycleId);
    if (!workspace) {
      return { success: false, error: 'Exam not found.' };
    }
    return { success: true, workspace };
  } catch (err: any) {
    return toActionFailure("getExamWorkspaceAction", err);
  }
}

export async function getDraftsListAction(filters?: { examId?: string; reviewStatus?: ExamDocReviewStatus }) {
  const __auth3 = await guardAdminAction({ permission: ["knowledge.edit", "knowledge.review", "knowledge.publish"] });
  if (!__auth3.ok) return __auth3;

  try {
    const drafts = await AdminExamKnowledgeService.getDraftsList(filters);
    return { success: true, drafts };
  } catch (err: any) {
    return toActionFailure("getDraftsListAction", err);
  }
}

export async function getDocumentDetailAction(versionId: string) {
  const __auth4 = await guardAdminAction({ permission: ["knowledge.edit", "knowledge.review", "knowledge.publish"] });
  if (!__auth4.ok) return __auth4;

  if (!versionId) {
    return { success: false, error: 'versionId is required.' };
  }

  try {
    const detail = await AdminExamKnowledgeService.getDocumentDetail(versionId);
    if (!detail) {
      return { success: false, error: 'Document version not found.' };
    }
    return { success: true, detail };
  } catch (err: any) {
    return toActionFailure("getDocumentDetailAction", err);
  }
}

export async function getDocumentVersionHistoryAction(documentId: string) {
  const __auth5 = await guardAdminAction({ permission: ["knowledge.edit", "knowledge.review", "knowledge.publish"] });
  if (!__auth5.ok) return __auth5;

  if (!documentId) {
    return { success: false, error: 'documentId is required.' };
  }

  try {
    const res = await AdminExamKnowledgeService.getDocumentVersionHistory(documentId);
    return sanitizeActionResult("getDocumentVersionHistoryAction", await (res));
  } catch (err: any) {
    return toActionFailure("getDocumentVersionHistoryAction", err);
  }
}

export async function compareDocVersionsAction(params: {
  versionIdA: string;
  versionIdB: string;
}) {
  const __auth6 = await guardAdminAction({ permission: ["knowledge.edit", "knowledge.review", "knowledge.publish"] });
  if (!__auth6.ok) return __auth6;

  if (!params.versionIdA || !params.versionIdB) {
    return { success: false, error: 'Both versionIdA and versionIdB are required.' };
  }

  try {
    const res = await AdminExamKnowledgeService.compareDocVersions(params);
    return sanitizeActionResult("compareDocVersionsAction", await (res));
  } catch (err: any) {
    return toActionFailure("compareDocVersionsAction", err);
  }
}

/**
 * ADMIN-SEC-1 KNOWLEDGE-APPROVE-FROM-STATE: approval is decided on the server from SAVED state, never from the request.
 *   saveKnowledgeReviewCheckAction — saves / clears the reviewer's own points (reviewer = the session user).
 *   approveExamDocVersionAction    — takes only the version + document ids; fn_exam_doc_approve checks, in ONE
 *     transaction, document, IN_REVIEW, latest version and the reviewer's 10 saved points, sets APPROVED and writes the
 *     EXAM_KNOWLEDGE_APPROVE audit row (reviewer, the saved points with their times, bulkConfirmed).
 *   updateDocVersionReviewStatusAction refuses APPROVED and PUBLISHED (approve / publish have their own paths).
 */
export async function updateDocVersionReviewStatusAction(params: {
  versionId: string;
  newStatus: ExamDocReviewStatus;
  feedback?: string;
}) {
  const __auth7 = await guardAdminAction({ permission: "knowledge.review" });
  if (!__auth7.ok) return __auth7;
  const { userId } = __auth7;

  if (params.newStatus === 'APPROVED' || params.newStatus === 'PUBLISHED') {
    return { success: false, error: 'Use Approve or Publish for this step.' };
  }

  try {
    const res = await AdminExamKnowledgeService.updateDocVersionReviewStatus({
      versionId: params.versionId,
      newStatus: params.newStatus,
      feedback: params.feedback,
      userId: userId || undefined,
    });
    return sanitizeActionResult("updateDocVersionReviewStatusAction", await (res));
  } catch (err: any) {
    return toActionFailure("updateDocVersionReviewStatusAction", err);
  }
}

export async function saveKnowledgeReviewCheckAction(params: {
  versionId: string;
  pointIds: string[];
  checked: boolean;
  viaBulk?: boolean;
}) {
  const __auth17 = await guardAdminAction({ permission: "knowledge.review" });
  if (!__auth17.ok) return __auth17;
  const { userId } = __auth17;

  try {
    const res = await saveReviewChecks({
      versionId: params?.versionId,
      actorId: userId,
      pointIds: params?.pointIds,
      checked: params?.checked,
      viaBulk: params?.viaBulk === true,
    });
    return sanitizeActionResult("saveKnowledgeReviewCheckAction", res);
  } catch (err: any) {
    return toActionFailure("saveKnowledgeReviewCheckAction", err);
  }
}

export async function approveExamDocVersionAction(params: { versionId: string; documentId: string }) {
  const __auth18 = await guardAdminAction({ permission: "knowledge.review" });
  if (!__auth18.ok) return __auth18;
  const { userId, userEmail } = __auth18;

  try {
    const res = await approveFromSavedState({
      versionId: params?.versionId,
      documentId: params?.documentId,
      actorId: userId,
      actorEmail: userEmail,
    });
    if (res.success) {
      try {
        revalidatePath('/admin/knowledge', 'layout');
      } catch {
        // Cache revalidation failure should not block response
      }
    }
    return sanitizeActionResult("approveExamDocVersionAction", res);
  } catch (err: any) {
    return toActionFailure("approveExamDocVersionAction", err);
  }
}

export async function requestChangesExamDocVersionAction(params: {
  versionId: string;
  feedback: string;
}) {
  const __auth8 = await guardAdminAction({ permission: "knowledge.review" });
  if (!__auth8.ok) return __auth8;
  const { userId } = __auth8;

  if (!params.versionId) {
    return { success: false, error: 'versionId is required.' };
  }

  if (!params.feedback || !params.feedback.trim()) {
    return { success: false, error: 'Feedback is required when requesting changes.' };
  }

  try {
    const res = await AdminExamKnowledgeService.requestChangesExamDocVersion({
      versionId: params.versionId,
      feedback: params.feedback,
      userId: userId || undefined,
    });
    if (res.success) {
      try {
        revalidatePath('/admin/knowledge', 'layout');
      } catch {
        // Cache revalidation failure should not block response
      }
    }
    return sanitizeActionResult("requestChangesExamDocVersionAction", await (res));
  } catch (err: any) {
    return toActionFailure("requestChangesExamDocVersionAction", err);
  }
}

export async function compileExamDocVersionAction(versionId: string) {
  const __auth9 = await guardAdminAction({ permission: "knowledge.publish" });
  if (!__auth9.ok) return __auth9;

  try {
    const res = await AdminExamKnowledgeService.compileExamDocVersion(versionId);
    return sanitizeActionResult("compileExamDocVersionAction", await (res));
  } catch (err: any) {
    return toActionFailure("compileExamDocVersionAction", err);
  }
}

export async function publishExamDocVersionAction(versionId: string) {
  const __auth10 = await guardAdminAction({ permission: "knowledge.publish" });
  if (!__auth10.ok) return __auth10;
  const { userId } = __auth10;

  try {
    const res = await AdminExamKnowledgeService.publishExamDocVersion({
      versionId,
      userId: userId || undefined,
    });

    if (res.success) {
      try {
        revalidatePath('/exams');
        revalidatePublicPages(); // PERF-HOME-1: the cached public pages show this
        revalidatePath('/admin/knowledge', 'layout');
        if (res.examSlug) {
          revalidatePath(`/exams/${res.examSlug}`);
          if (res.moduleSlug) {
            revalidatePath(`/exams/${res.examSlug}/${res.moduleSlug}`);
          }
          if (res.cycleYear) {
            revalidatePath(`/exams/${res.examSlug}/cycle/${res.cycleYear}`);
            if (res.moduleSlug) {
              revalidatePath(`/exams/${res.examSlug}/cycle/${res.cycleYear}/${res.moduleSlug}`);
            }
          }
        }
      } catch {
        // Cache revalidation error should not block publishing response
      }
    }

    return sanitizeActionResult("publishExamDocVersionAction", await (res));
  } catch (err: any) {
    return toActionFailure("publishExamDocVersionAction", err);
  }
}

export async function createRevisionDraftAction(params: {
  documentId: string;
  baseVersionId: string;
}) {
  const __auth11 = await guardAdminAction({ permission: "knowledge.edit" });
  if (!__auth11.ok) return __auth11;
  const { userId } = __auth11;

  try {
    const res = await AdminExamKnowledgeService.createRevisionDraft({
      documentId: params.documentId,
      baseVersionId: params.baseVersionId,
      userId: userId || undefined,
    });
    return sanitizeActionResult("createRevisionDraftAction", await (res));
  } catch (err: any) {
    return toActionFailure("createRevisionDraftAction", err);
  }
}

export async function verifyExamSourceAction(params: {
  sourceId: string;
  status: ExamSourceVerificationStatus;
  notes?: string;
}) {
  const __auth12 = await guardAdminAction({ permission: "knowledge.review" });
  if (!__auth12.ok) return __auth12;
  const { userId } = __auth12;

  try {
    const res = await AdminExamKnowledgeService.updateSourceVerification({
      sourceId: params.sourceId,
      status: params.status,
      notes: params.notes,
      userId: userId || undefined,
    });
    return sanitizeActionResult("verifyExamSourceAction", await (res));
  } catch (err: any) {
    return toActionFailure("verifyExamSourceAction", err);
  }
}

export async function verifyExamClaimAction(params: {
  claimId: string;
  status: ExamClaimVerificationStatus;
}) {
  const __auth13 = await guardAdminAction({ permission: "knowledge.review" });
  if (!__auth13.ok) return __auth13;
  const { userId } = __auth13;

  try {
    const res = await AdminExamKnowledgeService.updateClaimVerification({
      claimId: params.claimId,
      status: params.status,
      userId: userId || undefined,
    });
    return sanitizeActionResult("verifyExamClaimAction", await (res));
  } catch (err: any) {
    return toActionFailure("verifyExamClaimAction", err);
  }
}

export async function discardDraftVersionAction(versionId: string) {
  const __auth14 = await guardAdminAction({ permission: "knowledge.edit" });
  if (!__auth14.ok) return __auth14;

  if (!versionId) {
    return { success: false, error: 'versionId is required.' };
  }

  try {
    const res = await AdminExamKnowledgeService.discardDraftVersion(versionId);
    if (res.success) {
      try {
        revalidatePath('/admin/knowledge', 'layout');
      } catch {
        // Cache revalidation error should not block response
      }
    }
    return sanitizeActionResult("discardDraftVersionAction", await (res));
  } catch (err: any) {
    return toActionFailure("discardDraftVersionAction", err);
  }
}

export async function updateDraftPayloadAction(params: {
  versionId: string;
  structuredPayload: any;
}) {
  const __auth15 = await guardAdminAction({ permission: "knowledge.edit" });
  if (!__auth15.ok) return __auth15;
  const { userId } = __auth15;

  if (!params.versionId) {
    return { success: false, error: 'versionId is required.' };
  }

  try {
    const res = await AdminExamKnowledgeService.updateDraftPayload({
      versionId: params.versionId,
      structuredPayload: params.structuredPayload,
      userId: userId || undefined,
    });
    return sanitizeActionResult("updateDraftPayloadAction", await (res));
  } catch (err: any) {
    return toActionFailure("updateDraftPayloadAction", err);
  }
}

export async function submitDraftForReviewAction(params: {
  versionId: string;
  feedback?: string;
}) {
  const __auth16 = await guardAdminAction({ permission: "knowledge.edit" });
  if (!__auth16.ok) return __auth16;
  const { userId } = __auth16;

  if (!params.versionId) {
    return { success: false, error: 'versionId is required.' };
  }

  try {
    const res = await AdminExamKnowledgeService.submitDraftForReview({
      versionId: params.versionId,
      feedback: params.feedback,
      userId: userId || undefined,
    });
    return sanitizeActionResult("submitDraftForReviewAction", await (res));
  } catch (err: any) {
    return toActionFailure("submitDraftForReviewAction", err);
  }
}

