/**
 * COURAGE LIBRARY — ADMIN QUESTION FACTORY SERVICE
 * Phase QF-1: Question Factory Core
 *
 * Server-side orchestration for the Question Factory admin studio:
 * generate prompt → import (dry-run / commit) → review queue → transitions → atomic publish.
 *
 * INVARIANTS:
 * - Every public method begins with the canonical guard (guardAdminAction / requireAdmin) (D11).
 * - The service-role client is created here, server-side only; never sent to the client.
 * - Lifecycle writes go exclusively through the QF SQL functions.
 * - Every mutation writes admin_audit_logs (actor_id, actor_email, action_type,
 *   target_entity, target_id, old_value, new_value, reason); insert failures are
 *   logged as a non-sensitive warning, never silently swallowed.
 */

import { guardAdminAction, safeMessage } from '@/lib/auth/require-admin';
import { createAdminServerSupabaseClient } from '@/lib/supabase/server';
import { readAllRows } from '@/lib/supabase/page-all';
import {
  QuestionAuthoringItem,
  QuestionAuthoringTarget,
  QuestionContextRequest,
  QuestionCoverageRow,
  QuestionDifficulty,
  QuestionFactoryError,
  QuestionImportMode,
  QuestionImportResult,
  QuestionItemGateReport,
  QuestionLifecycleStatus,
  QuestionOrigin,
  QuestionPassageSetDetail,
  QuestionPassageSetRef,
  QuestionReviewChecklist,
  QuestionReviewQueueFilters,
  QuestionReviewQueueItem,
  QuestionVersionDetail,
  QUESTION_CONTRACT_VERSION,
  QUESTION_SPEC_VERSION,
  QF_DIFFICULTIES,
  QF_LIFECYCLE_STATUSES,
  QF_REVIEW_CHECKLIST_ITEMS,
  QF_REVIEW_TRANSITIONS,
  QF_STEM_PREVIEW_CHARS,
} from '@/types/question-factory';
import { QuestionContextBuilder } from './question-context-builder.service';
import { computeAutoChecks, blockingFailures, type AutoCheck } from '@/lib/question-factory/auto-checks';
import { sameChecksumMatches, type QuestionLike, type SameChecksumMatches } from '@/lib/questions/duplicate-rule';
import { REVIEW_VIEWED_ACTION, VIEW_MARK_MAX_AGE_MS, batchIds, isReviewSessionId, isReviewable, seenInSession, type ViewMark } from '@/lib/question-factory/fast-review';
import { reviewErrorMessage } from '@/lib/question-factory/review-messages';
import { PASSAGE_SET_CHECK, SET_TRANSITIONS, setErrorMessage } from '@/lib/questions/passage-set';
import { getAdminStudioSettings } from '@/lib/admin/studio-settings';
import { loadPublishedExamsForTopics } from '@/lib/syllabus/published-topic-exams';
import { QuestionPromptBuilder, QuestionPromptResult } from './question-prompt-builder.service';
import { QuestionTaxonomyResolver } from './question-taxonomy-resolver';
import { explanationIsAi, keepStoredPastPaper, mergeAuthoringMetadata, withoutAiMark } from './question-edit-authoring';
import { parseShift, pastPaperTag } from '@/lib/questions/past-paper';
import { QuestionValidationService, QUESTION_GATE_IDS } from './question-validation.service';
import {
  QuestionFactoryImporterService,
  createDbGateLookups,
  fetchCognitiveTrapCodes,
  toRpcContent,
} from './question-factory-importer.service';

type SupabaseLike = any;

interface AdminContext {
  userId: string;
  userEmail: string;
  /** REVIEW-STUDENT-FIXPACK F16: fast review (direct approve, Approve all seen, bulk publish) is admin-only */
  role: 'admin' | 'staff';
  supabase: SupabaseLike;
}

export interface ServiceResult<T> {
  success: boolean;
  data?: T;
  error?: string;
  errorCode?: string;
}

type TransitionResult = { versionId: string; from: QuestionLifecycleStatus; to: QuestionLifecycleStatus };
/** REVIEW-STUDENT-FIXPACK F16: how an approval was made (written to its audit row) */
export type ApproveVia = 'button' | 'key_A';
/** a bulk run: the ids that went through and, per id, why the others did not */
export type BulkOutcome = { done: string[]; failed: Array<{ id: string; message: string }> };

function preview(text: string): string {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length > QF_STEM_PREVIEW_CHARS ? `${t.slice(0, QF_STEM_PREVIEW_CHARS)}…` : t;
}

function fail<T>(errorCode: string, error: string): ServiceResult<T> {
  // SEC-1B: QF workflow messages (QF_*) are user-facing; raw database text is not.
  const message = /^QF_[A-Z_]+/.test(error || '') ? error : safeMessage(error || 'Operation failed.');
  return { success: false, errorCode, error: message };
}

function extractQfCode(message: string | undefined): string {
  return QuestionFactoryImporterService.extractQfCode(message) || 'OPERATION_FAILED';
}

export class AdminQuestionFactoryService {
  // ---------------------------------------------------------------------------
  // Auth + audit
  // ---------------------------------------------------------------------------
  private static async requireAdmin(): Promise<AdminContext> {
    const auth = await guardAdminAction({ permission: ["questions.view", "questions.add", "questions.edit", "questions.review", "questions.publish", "questions.import_bulk", "questions.bulk_publish"] });
    if (!auth.ok || !auth.userId) {
      throw new QuestionFactoryError('UNAUTHORIZED', 'Unauthorized: administrative staff privileges required.');
    }
    return { userId: auth.userId, userEmail: auth.userEmail || 'unknown', // RBAC-FIX R-A: the admin-only review paths (direct approve of a draft, viewed marks, approve-all-seen, bulk publish)
      // need questions.bulk_publish; this internal label is derived from that permission, never from a role
      role: auth.can('questions.bulk_publish') ? 'admin' : 'staff', supabase: createAdminServerSupabaseClient() };
  }

  private static async audit(
    ctx: AdminContext,
    actionType: string,
    targetId: string | null,
    oldValue: Record<string, unknown> | null,
    newValue: Record<string, unknown> | null,
    reason: string | null = null
  ): Promise<void> {
    const { error } = await ctx.supabase.from('admin_audit_logs').insert({
      actor_id: ctx.userId,
      actor_email: ctx.userEmail,
      action_type: actionType,
      target_entity: 'question_version',
      target_id: targetId,
      old_value: oldValue,
      new_value: newValue,
      reason,
    });
    if (error) {
      console.warn(`[AdminQuestionFactoryService] audit log insert failed for action ${actionType}: ${error.code || 'unknown'}`);
    }
  }

  private static async guard<T>(fn: (ctx: AdminContext) => Promise<ServiceResult<T>>): Promise<ServiceResult<T>> {
    let ctx: AdminContext;
    try {
      ctx = await this.requireAdmin();
    } catch (err) {
      if (err instanceof QuestionFactoryError) return fail(err.code, err.message);
      return fail('UNAUTHORIZED', 'Unauthorized.');
    }
    try {
      return await fn(ctx);
    } catch (err) {
      if (err instanceof QuestionFactoryError) return fail(err.code, err.message);
      return fail('OPERATION_FAILED', err instanceof Error ? err.message : 'Operation failed.');
    }
  }

  // ---------------------------------------------------------------------------
  // Generate
  // ---------------------------------------------------------------------------
  static async getTaxonomyTree() {
    return this.guard(async (ctx) => ({
      success: true,
      data: await new QuestionTaxonomyResolver(ctx.supabase).listTaxonomyTree(),
    }));
  }

  static async generatePrompt(request: QuestionContextRequest): Promise<ServiceResult<QuestionPromptResult & { contextCharacters: number }>> {
    return this.guard(async (ctx) => {
      const context = await QuestionContextBuilder.buildContext(ctx.supabase, request);
      const prompt = QuestionPromptBuilder.buildPrompt(context);
      return { success: true, data: { ...prompt, contextCharacters: context.contextCharacters } };
    });
  }

  // ---------------------------------------------------------------------------
  // Import
  // ---------------------------------------------------------------------------
  static async importAiPayload(rawInput: string, mode: QuestionImportMode): Promise<ServiceResult<QuestionImportResult>> {
    return this.guard(async (ctx) => {
      const result = await QuestionFactoryImporterService.run({
        mode,
        origin: 'AI_EXTERNAL',
        actorId: ctx.userId,
        supabase: ctx.supabase,
        rawInput,
      });
      if (mode === 'commit' && result.status === 'IMPORTED') {
        await this.audit(ctx, 'QF_IMPORT_DRAFTS', result.batchId ?? null, null, {
          origin: 'AI_EXTERNAL',
          accepted: result.report.acceptedCount,
          rejected: result.report.rejectedCount,
        });
      }
      return { success: result.status !== 'REJECTED', data: result, error: result.errorMessage, errorCode: result.errorCode };
    });
  }

  /** Manual single-question creation (admin question manager) → DRAFT via the same gates. */
  static async createManualDraft(target: QuestionAuthoringTarget, item: QuestionAuthoringItem): Promise<ServiceResult<QuestionImportResult>> {
    return this.guard(async (ctx) => {
      const spec = {
        specVersion: QUESTION_SPEC_VERSION,
        contractVersion: QUESTION_CONTRACT_VERSION,
        contextHash: '',
        target,
        items: [item],
      };
      const result = await QuestionFactoryImporterService.run({
        mode: 'commit',
        origin: 'MANUAL',
        actorId: ctx.userId,
        supabase: ctx.supabase,
        spec,
      });
      if (result.status === 'IMPORTED') {
        await this.audit(ctx, 'QF_CREATE_MANUAL_DRAFT', result.imported?.[0]?.versionId ?? null, null, { origin: 'MANUAL' });
      }
      return { success: result.status === 'IMPORTED', data: result, error: result.errorMessage ?? result.report.items[0]?.errors.join(' '), errorCode: result.errorCode };
    });
  }

  // ---------------------------------------------------------------------------
  // Review queue
  // ---------------------------------------------------------------------------
  static async listReviewQueue(filters: QuestionReviewQueueFilters = {}): Promise<ServiceResult<QuestionReviewQueueItem[]>> {
    return this.guard(async (ctx) => {
      // IMPORTER-POLISH-A: a batch = its QUESTIONS. A revision made in the Bank carries no batch of its own, so the filter
      // goes through the question: whatever version of it is open now stays in the import's view.
      let batchQuestionIds: string[] | null = null;
      if (filters.batchId) {
        const inBatch = await readAllRows<{ question_id: string }>('Questions of the import', (from, to) =>
          ctx.supabase
            .from('question_versions')
            .select('id, question_id, question_version_authoring!inner(import_batch_id)')
            .eq('question_version_authoring.import_batch_id', filters.batchId)
            .order('id')
            .range(from, to)
        );
        batchQuestionIds = [...new Set(inBatch.map((r) => r.question_id))];
        if (batchQuestionIds.length === 0) return { success: true, data: [] };
      }

      let query = ctx.supabase
        .from('question_versions')
        .select(
          'id, question_id, version_number, question_text, difficulty, language, lifecycle_status, created_at, questions!inner(canonical_topic_id, exam_id, topics:canonical_taxonomy_nodes!questions_canonical_topic_id_node_fkey(name)), question_version_authoring!inner(origin, import_batch_id)'
        )
        .order('created_at', { ascending: false })
        .limit(Math.min(Math.max(filters.limit ?? 100, 1), 500));

      if (filters.lifecycleStatus) {
        if (!QF_LIFECYCLE_STATUSES.includes(filters.lifecycleStatus)) return fail('INVALID_FILTER', 'Unknown lifecycle status.');
        query = query.eq('lifecycle_status', filters.lifecycleStatus);
      } else {
        query = query.in('lifecycle_status', ['DRAFT', 'IN_REVIEW', 'CHANGES_REQUESTED', 'APPROVED']);
      }
      if (filters.origin) query = query.eq('question_version_authoring.origin', filters.origin);
      if (filters.topicId) query = query.eq('questions.canonical_topic_id', filters.topicId);
      if (batchQuestionIds) query = query.in('question_id', batchQuestionIds);

      // EXAM-QUESTION-LINK-1 (decision #91): the question's OWN exam (questions.exam_id; mappings are no longer written)
      if (filters.examId) query = query.eq('questions.exam_id', filters.examId);

      const { data, error } = await query;
      if (error) return fail('LOOKUP_FAILED', error.message);
      // PASSAGE-GROUPS P1: the questions of a passage set carry their set (one row per set in the list)
      return { success: true, data: await this.withPassageSets(ctx, (data || []).map((r: Record<string, unknown>) => this.toQueueItem(r))) };
    });
  }

  private static toQueueItem(r: Record<string, unknown>): QuestionReviewQueueItem {
    const q = (Array.isArray(r.questions) ? r.questions[0] : r.questions) as
      | { canonical_topic_id?: string; topics?: { name?: string } | Array<{ name?: string }> }
      | undefined;
    const topic = Array.isArray(q?.topics) ? q?.topics[0] : q?.topics;
    const authoring = this.authoringOf(r);
    return {
      versionId: r.id as string,
      questionId: r.question_id as string,
      versionNumber: r.version_number as number,
      stemPreview: preview(r.question_text as string),
      difficulty: r.difficulty as string,
      language: r.language as string,
      lifecycleStatus: r.lifecycle_status as QuestionLifecycleStatus,
      origin: (authoring.origin as QuestionOrigin) ?? 'LEGACY_UNKNOWN',
      topicId: q?.canonical_topic_id ?? null,
      topicName: topic?.name ?? null,
      importBatchId: (authoring.import_batch_id as string) ?? null,
      createdAt: r.created_at as string,
    };
  }

  /** Internal authoring/review record (question_version_authoring, service-role only). */
  private static authoringOf(r: Record<string, unknown>): Record<string, unknown> {
    const a = r.question_version_authoring;
    return ((Array.isArray(a) ? a[0] : a) || {}) as Record<string, unknown>;
  }

  static async getVersionDetail(versionId: string): Promise<ServiceResult<QuestionVersionDetail>> {
    return this.guard(async (ctx) => {
      const detail = await this.loadVersionDetail(ctx, versionId);
      return detail ? { success: true, data: detail } : fail('QF_VERSION_NOT_FOUND', 'Question version not found.');
    });
  }

  private static async loadVersionDetail(ctx: AdminContext, versionId: string): Promise<QuestionVersionDetail | null> {
    const { data, error } = await ctx.supabase
      .from('question_versions')
      .select(
        '*, questions!inner(canonical_topic_id, time_sensitive, topics:canonical_taxonomy_nodes!questions_canonical_topic_id_node_fkey(name)), question_options(option_key, option_text, option_image_url, order_index), question_answers(correct_option_key, explanation_md), question_version_authoring(*)'
      )
      .eq('id', versionId)
      .maybeSingle();
    if (error) throw new QuestionFactoryError('LOOKUP_FAILED', error.message);
    if (!data) return null;

    const base = this.toQueueItem(data);
    const answer = Array.isArray(data.question_answers) ? data.question_answers[0] : data.question_answers;
    const options = [...(data.question_options || [])]
      .sort((a: { order_index: number }, b: { order_index: number }) => a.order_index - b.order_index)
      .map((o: { option_key: string; option_text: string; option_image_url: string | null }) => ({ key: o.option_key, text: o.option_text, imageUrl: o.option_image_url ?? null }));

    const authoring = this.authoringOf(data);
    let gateReport: QuestionItemGateReport | null = null;
    if (authoring.import_batch_id) {
      const { data: batch, error: batchErr } = await ctx.supabase
        .from('question_import_batches')
        .select('gate_report')
        .eq('id', authoring.import_batch_id)
        .maybeSingle();
      if (batchErr) throw new QuestionFactoryError('LOOKUP_FAILED', batchErr.message);
      const meta = (authoring.authoring_metadata || {}) as Record<string, unknown>;
      const items = ((batch?.gate_report as { items?: QuestionItemGateReport[] } | null)?.items || []) as QuestionItemGateReport[];
      const clientRef = typeof meta.clientRef === 'string' ? meta.clientRef : null;
      gateReport = (clientRef && items.find((i) => i.clientRef === clientRef)) || null;
    }

    const stored = (authoring.authoring_metadata as Record<string, unknown> | null) ?? {};
    const rightPct = (stored.importInfo as { rightPct?: unknown } | null | undefined)?.rightPct;
    return {
      ...base,
      pastPaperTag: await this.pastPaperOf(ctx, stored),
      explanationIsAi: explanationIsAi(stored, base.lifecycleStatus),
      rightPct: typeof rightPct === 'number' ? rightPct : null,
      timeSensitive: (Array.isArray(data.questions) ? data.questions[0] : data.questions)?.time_sensitive === true,
      stem: data.question_text,
      imageUrl: data.question_image_url ?? null,
      options,
      correctKey: answer?.correct_option_key ?? null,
      explanationMd: answer?.explanation_md ?? null,
      authoringMetadata: (authoring.authoring_metadata as Record<string, unknown>) || {},
      contractVersion: (authoring.contract_version as string) ?? null,
      contextHash: (authoring.context_hash as string) ?? null,
      reviewedBy: (authoring.reviewed_by as string) ?? null,
      reviewedAt: (authoring.reviewed_at as string) ?? null,
      reviewNotes: (authoring.review_notes as string) ?? null,
      gateReport,
      publishedAt: data.published_at ?? null,
      isCurrent: Boolean(data.is_current),
    };
  }

  /** IMPORTER-POLISH-B: the past paper in a version's own authoring data (a waiting revision shows its NEW values here). */
  private static async pastPaperOf(ctx: AdminContext, stored: Record<string, unknown>): Promise<string | null> {
    const pyq = stored.sourceType === 'PYQ' ? (stored.pyq as { examSlug?: string; year?: number; shift?: string | null; examDate?: string | null } | null) : null;
    if (!pyq?.examSlug || !pyq.year) return null;
    const { data, error } = await ctx.supabase.from('exams').select('title').eq('slug', pyq.examSlug.toLowerCase()).maybeSingle();
    if (error) throw new QuestionFactoryError('LOOKUP_FAILED', error.message);
    const shift = parseShift(pyq.shift);
    return pastPaperTag({ examTitle: data?.title ?? pyq.examSlug, year: pyq.year, examDate: pyq.examDate, shift: shift.ok ? shift.value : null });
  }

  /**
   * IMPORTER-POLISH-B: the reviewer's switch. A time-sensitive question is never selected for mocks, practice or Daily 10Q; a
   * mock already built keeps it (the count is returned so the page can say so). Audited: no audit row → the change is undone.
   */
  static async setTimeSensitive(questionId: string, value: boolean): Promise<ServiceResult<{ timeSensitive: boolean; mocks: number }>> {
    return this.guard(async (ctx) => {
      if (typeof value !== 'boolean') return fail('INVALID_INPUT', 'Choose on or off.');
      const { data: q, error } = await ctx.supabase.from('questions').select('id, time_sensitive, question_versions(id)').eq('id', questionId).maybeSingle();
      if (error) return fail('LOOKUP_FAILED', error.message);
      if (!q) return fail('QF_QUESTION_NOT_FOUND', 'Question not found.');

      const versionIds = (q.question_versions ?? []).map((v: { id: string }) => v.id);
      const used = versionIds.length
        ? await ctx.supabase.from('mock_questions').select('mock_test_id, mock_tests!inner(status, is_dynamic)').in('question_version_id', versionIds).eq('mock_tests.is_dynamic', false).neq('mock_tests.status', 'archived')
        : { data: [], error: null };
      if (used.error) return fail('LOOKUP_FAILED', used.error.message);
      const mocks = new Set((used.data ?? []).map((m: { mock_test_id: string }) => m.mock_test_id)).size;
      if (q.time_sensitive === value) return { success: true, data: { timeSensitive: value, mocks } };

      const { error: uErr } = await ctx.supabase.from('questions').update({ time_sensitive: value }).eq('id', questionId);
      if (uErr) return fail('OPERATION_FAILED', uErr.message);
      const { error: aErr } = await ctx.supabase.from('admin_audit_logs').insert({
        actor_id: ctx.userId,
        actor_email: ctx.userEmail,
        action_type: value ? 'QUESTION_TIME_SENSITIVE_ON' : 'QUESTION_TIME_SENSITIVE_OFF',
        target_entity: 'question',
        target_id: questionId,
        old_value: { time_sensitive: q.time_sensitive },
        new_value: { time_sensitive: value },
        reason: null,
      });
      if (aErr) {
        await ctx.supabase.from('questions').update({ time_sensitive: q.time_sensitive }).eq('id', questionId);
        return fail('OPERATION_FAILED', aErr.message);
      }
      return { success: true, data: { timeSensitive: value, mocks } };
    });
  }

  /** Courage Studio auto checks for a loaded version (server data only). */
  private static async computeChecks(ctx: AdminContext, detail: QuestionVersionDetail): Promise<AutoCheck[]> {
    const other = detail.language === 'hi' ? 'en' : 'hi';
    const [{ count: otherLang, error: lErr }, own] = await Promise.all([
      ctx.supabase.from('question_versions').select('id', { count: 'exact', head: true }).eq('question_id', detail.questionId).eq('language', other).not('lifecycle_status', 'in', '(REJECTED,SUPERSEDED)'),
      ctx.supabase.from('question_versions').select('content_checksum').eq('id', detail.versionId).maybeSingle(),
    ]);
    if (lErr || own.error) throw new QuestionFactoryError('LOOKUP_FAILED', (lErr || own.error)!.message);
    // DUP-KEY-OPTIONS (owner, 27 Dec 2026): the versions with the same checksum (wording + figures; the whole bank, not
    // REJECTED / SUPERSEDED) are only CANDIDATES — the import's own rule decides (sameChecksumMatches → duplicateVerdict): the
    // same option set + the same right option = duplicate, another right option = conflict, other options = another question
    const matches = await this.sameChecksumMatchesOf(ctx, detail, own.data?.content_checksum ?? null);
    const duplicateCount = matches.duplicates.length;
    const conflictCount = matches.conflicts.length;
    const matchIds = duplicateCount > 0 ? matches.duplicates : matches.conflicts;
    return computeAutoChecks({
      correctKey: detail.correctKey,
      optionKeys: detail.options.map((o) => o.key),
      explanationMd: detail.explanationMd,
      topicId: detail.topicId,
      topicName: detail.topicName,
      difficulty: detail.difficulty,
      language: detail.language,
      hasOtherLanguage: (otherLang ?? 0) > 0,
      bilingualRequired: await this.bilingualRequired(ctx, detail.topicId),
      languageSubject: await this.isLanguageSubject(ctx, detail.topicId),
      duplicateCount,
      conflictCount,
      matchIds,
    });
  }

  /** DUP-KEY-OPTIONS: the other questions with this version's checksum, judged by the shared duplicate rule (fail closed: a failed read throws) */
  private static async sameChecksumMatchesOf(ctx: AdminContext, detail: QuestionVersionDetail, checksum: string | null): Promise<SameChecksumMatches> {
    if (!checksum) return { duplicates: [], conflicts: [] };
    type Row = { id: string; question_id: string; question_options: Array<{ option_key: string; option_text: string | null; option_image_url: string | null }> | null; question_answers: { correct_option_key: string | null } | Array<{ correct_option_key: string | null }> | null };
    let rows: Row[];
    try {
      rows = await readAllRows<Row>('Duplicate check', (from, to) =>
        ctx.supabase
          .from('question_versions')
          .select('id, question_id, question_options(option_key, option_text, option_image_url), question_answers(correct_option_key)')
          .eq('content_checksum', checksum)
          .neq('question_id', detail.questionId)
          .not('lifecycle_status', 'in', '(REJECTED,SUPERSEDED)')
          .order('id')
          .range(from, to)
      );
    } catch (err) {
      throw new QuestionFactoryError('LOOKUP_FAILED', err instanceof Error ? err.message : 'Duplicate check failed.');
    }
    const asLike = (options: Row['question_options'], correctKey: string | null): QuestionLike => ({
      // the checksum already says the wording and figures are the same; the rule compares the options and the right option
      stem: detail.stem,
      question_image_url: detail.imageUrl,
      options: (options ?? []).map((o) => ({ key: o.option_key, text: o.option_text, option_image_url: o.option_image_url })),
      correctKey,
    });
    return sameChecksumMatches(
      asLike(detail.options.map((o) => ({ option_key: o.key, option_text: o.text, option_image_url: o.imageUrl })), detail.correctKey),
      rows.map((r) => {
        const answer = Array.isArray(r.question_answers) ? r.question_answers[0] : r.question_answers;
        return { questionId: r.question_id, question: asLike(r.question_options, answer?.correct_option_key ?? null) };
      })
    );
  }

  /**
   * REVIEW-STUDENT-FIXPACK F28: is the topic's subject a LANGUAGE subject (canonical subject_type)? Then the question has
   * no other-language version by nature and the check is not shown. A failed read keeps the check (false).
   */
  private static async isLanguageSubject(ctx: AdminContext, topicId: string | null): Promise<boolean> {
    if (!topicId) return false;
    const { data: node, error } = await ctx.supabase.from('canonical_taxonomy_nodes').select('root_subject_id, subject_type').eq('id', topicId).maybeSingle();
    if (error || !node) return false;
    if (node.subject_type) return node.subject_type === 'LANGUAGE';
    if (!node.root_subject_id) return false;
    const { data: subject, error: sErr } = await ctx.supabase.from('canonical_taxonomy_nodes').select('subject_type').eq('id', node.root_subject_id).maybeSingle();
    return !sErr && subject?.subject_type === 'LANGUAGE';
  }

  /** EXAM_REQUIRES_BILINGUAL: does this question's topic belong to (a published syllabus of) a listed exam? */
  private static async bilingualRequired(ctx: AdminContext, topicId: string | null): Promise<boolean> {
    const { bilingualExamIds } = await getAdminStudioSettings();
    if (!topicId || bilingualExamIds.length === 0) return false;
    const map = await loadPublishedExamsForTopics(ctx.supabase, [topicId]);
    if (!map) throw new QuestionFactoryError('LOOKUP_FAILED', 'Exam mapping lookup failed.');
    return (map.get(topicId) ?? []).some((e) => bilingualExamIds.includes(e.examId));
  }

  /** The admin who moved this version to APPROVED (audit log; null when unknown). */
  private static async approverOf(ctx: AdminContext, versionId: string): Promise<string | null> {
    const { data, error } = await ctx.supabase
      .from('admin_audit_logs')
      .select('actor_id')
      .eq('target_id', versionId)
      .eq('action_type', 'QF_TRANSITION_APPROVED')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new QuestionFactoryError('LOOKUP_FAILED', error.message);
    return data?.actor_id ?? null;
  }

  /** Courage Studio focus review: the version + the other-language stem (when linked) + the server auto checks. */
  static async getFocusItem(versionId: string, reviewSessionId?: string | null): Promise<ServiceResult<{ detail: QuestionVersionDetail; otherLanguageStem: string | null; checks: AutoCheck[] }>> {
    return this.guard(async (ctx) => {
      const detail = await this.loadVersionDetail(ctx, versionId);
      if (!detail) return fail('QF_VERSION_NOT_FOUND', 'Question version not found.');
      const checks = await this.computeChecks(ctx, detail);
      // REVIEW-STUDENT-FIXPACK F16 c: the server's own "viewed" mark — an ADMIN opened this version in the review panel
      // during this visit to Review (the session id). Only these marks let "Approve all seen" approve a question.
      if (ctx.role === 'admin' && isReviewSessionId(reviewSessionId) && isReviewable(detail.lifecycleStatus)) {
        await this.audit(ctx, REVIEW_VIEWED_ACTION, versionId, null, { session: reviewSessionId, lifecycle_status: detail.lifecycleStatus });
      }
      const other = detail.language === 'hi' ? 'en' : 'hi';
      const { data: sib, error } = await ctx.supabase
        .from('question_versions')
        .select('question_text')
        .eq('question_id', detail.questionId)
        .eq('language', other)
        .not('lifecycle_status', 'in', '(REJECTED,SUPERSEDED)')
        .order('version_number', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new QuestionFactoryError('LOOKUP_FAILED', error.message);
      return { success: true, data: { detail, otherLanguageStem: sib?.question_text ?? null, checks } };
    });
  }

  private static async getLifecycle(ctx: AdminContext, versionId: string): Promise<QuestionLifecycleStatus> {
    const { data, error } = await ctx.supabase
      .from('question_versions')
      .select('id, lifecycle_status')
      .eq('id', versionId)
      .maybeSingle();
    if (error) throw new QuestionFactoryError('LOOKUP_FAILED', error.message);
    if (!data) throw new QuestionFactoryError('QF_VERSION_NOT_FOUND', 'Question version not found.');
    return data.lifecycle_status as QuestionLifecycleStatus;
  }

  // ---------------------------------------------------------------------------
  // Transitions
  // ---------------------------------------------------------------------------
  private static transition(
    to: QuestionLifecycleStatus,
    versionId: string,
    notes: string | null,
    checklist: QuestionReviewChecklist | null
  ): Promise<ServiceResult<TransitionResult>> {
    return this.guard((ctx) => this.transitionIn(ctx, to, versionId, notes, checklist, null));
  }

  /** the checks Approve needs (the six ticked + no failed blocking auto check); null = may approve */
  private static async approvalRefusal(ctx: AdminContext, versionId: string, checklist: QuestionReviewChecklist | null): Promise<ServiceResult<TransitionResult> | null> {
    const missing = QF_REVIEW_CHECKLIST_ITEMS.filter((i) => checklist?.[i.id] !== true);
    if (!checklist || missing.length > 0) return fail('QF_CHECKLIST_REQUIRED', reviewErrorMessage('QF_CHECKLIST_REQUIRED'));
    // Courage Studio (#84 Q3): server-side auto checks — a failed blocking check stops Approve with its reason
    const detail = await this.loadVersionDetail(ctx, versionId);
    if (!detail) return fail('QF_VERSION_NOT_FOUND', reviewErrorMessage('QF_VERSION_NOT_FOUND'));
    const failed = blockingFailures(await this.computeChecks(ctx, detail));
    if (failed.length) return fail('QF_AUTO_CHECK_FAILED', `Approval blocked: ${failed.map((c) => c.reason).join(' ')}`);
    return null;
  }

  /**
   * One stage change through fn_transition_question_version (unchanged). REVIEW-STUDENT-FIXPACK F14: every refusal is
   * plain English (reviewErrorMessage); the error codes are unchanged. `auditExtra` joins the audit row's new_value
   * (F16 b: the six checks and how the approval was made).
   */
  private static async transitionIn(
    ctx: AdminContext,
    to: QuestionLifecycleStatus,
    versionId: string,
    notes: string | null,
    checklist: QuestionReviewChecklist | null,
    auditExtra: Record<string, unknown> | null
  ): Promise<ServiceResult<TransitionResult>> {
    const from = await this.getLifecycle(ctx, versionId);
    if (!QF_REVIEW_TRANSITIONS[from]?.includes(to)) {
      return fail('QF_ILLEGAL_TRANSITION', reviewErrorMessage('QF_ILLEGAL_TRANSITION', { from, to }));
    }
    if (to === 'APPROVED') {
      const refused = await this.approvalRefusal(ctx, versionId, checklist);
      if (refused) return refused;
    }
    if ((to === 'CHANGES_REQUESTED' || to === 'REJECTED') && !String(notes || '').trim()) {
      return fail('QF_NOTES_REQUIRED', reviewErrorMessage('QF_NOTES_REQUIRED'));
    }

    const { data, error } = await ctx.supabase.rpc('fn_transition_question_version', {
      p_version_id: versionId,
      p_to: to,
      p_actor: ctx.userId,
      p_notes: notes,
      p_checklist: checklist,
    });
    if (error || !data?.success) {
      const code = extractQfCode(error?.message);
      if (code === 'OPERATION_FAILED') return fail(code, error?.message || 'Transition failed.');
      return fail(code, reviewErrorMessage(code, { raw: error?.message }));
    }

    const recorded = to === 'APPROVED' && checklist ? { checklist } : {};
    await this.audit(ctx, `QF_TRANSITION_${to}`, versionId, { lifecycle_status: from }, { lifecycle_status: to, ...recorded, ...(auditExtra ?? {}) }, notes);
    return { success: true, data: { versionId, from, to } };
  }

  static submitForReview(versionId: string, notes?: string) {
    return this.transition('IN_REVIEW', versionId, notes ?? null, null);
  }

  static requestChanges(versionId: string, notes: string) {
    return this.transition('CHANGES_REQUESTED', versionId, notes, null);
  }

  /**
   * Approve. REVIEW-STUDENT-FIXPACK F16 a: an ADMIN may approve a DRAFT directly — the same checks first (the six ticked,
   * no failed blocking auto check), then the two existing steps DRAFT → IN_REVIEW → APPROVED through the unchanged
   * function. Staff keep the old flow (a draft must be sent for review first). F16 b: `via` (button / key_A) is written
   * to the audit row with the six checks.
   */
  static approve(versionId: string, checklist: QuestionReviewChecklist, notes?: string, via: ApproveVia = 'button') {
    return this.guard((ctx) => this.approveIn(ctx, versionId, checklist, notes ?? null, { via }));
  }

  private static async approveIn(
    ctx: AdminContext,
    versionId: string,
    checklist: QuestionReviewChecklist | null,
    notes: string | null,
    auditExtra: Record<string, unknown>
  ): Promise<ServiceResult<TransitionResult>> {
    const from = await this.getLifecycle(ctx, versionId);
    if (from !== 'DRAFT' || ctx.role !== 'admin') return this.transitionIn(ctx, 'APPROVED', versionId, notes, checklist, auditExtra);
    const refused = await this.approvalRefusal(ctx, versionId, checklist);
    if (refused) return refused;
    const sent = await this.transitionIn(ctx, 'IN_REVIEW', versionId, 'Approved directly by an admin', null, { direct_approve: true });
    if (!sent.success) return sent;
    const approved = await this.transitionIn(ctx, 'APPROVED', versionId, notes, checklist, { ...auditExtra, direct_approve: true });
    if (!approved.success) {
      return { ...approved, error: `${approved.error ?? 'Not approved.'} The question is now in review.` };
    }
    return { success: true, data: { versionId, from: 'DRAFT', to: 'APPROVED' } };
  }

  /**
   * REVIEW-STUDENT-FIXPACK F16 c — "Approve all seen" (admin only, server-authoritative). Each id must have this admin's
   * QF_REVIEW_VIEWED mark from THIS review session, at most 12 hours old and newer than the version's last change; an
   * unseen id is refused, never approved. At most 50 (a larger request is refused whole). Each seen id goes through the
   * same approve path as one approval (the six checks recorded as confirmed, the blocking auto checks still apply).
   * One summary audit row: "bulk-approved by <admin>, N items".
   */
  static async approveAllSeen(versionIds: string[], reviewSessionId: string): Promise<ServiceResult<BulkOutcome>> {
    return this.guard(async (ctx) => {
      if (ctx.role !== 'admin') return fail('QF_ADMIN_ONLY', reviewErrorMessage('QF_ADMIN_ONLY'));
      const ids = batchIds(versionIds);
      if (!ids) return fail('QF_BATCH_TOO_LARGE', reviewErrorMessage('QF_BATCH_TOO_LARGE'));
      if (!isReviewSessionId(reviewSessionId)) return fail('QF_NOT_VIEWED', reviewErrorMessage('QF_NOT_VIEWED'));
      if (ids.length === 0) return { success: true, data: { done: [], failed: [] } };

      const since = new Date(Date.now() - VIEW_MARK_MAX_AGE_MS).toISOString();
      const [marksRes, changedRes] = await Promise.all([
        ctx.supabase
          .from('admin_audit_logs')
          .select('target_id, created_at, new_value')
          .eq('actor_id', ctx.userId)
          .eq('action_type', REVIEW_VIEWED_ACTION)
          .in('target_id', ids)
          .gte('created_at', since)
          .limit(5000),
        ctx.supabase.from('question_version_authoring').select('version_id, updated_at').in('version_id', ids),
      ]);
      if (marksRes.error || changedRes.error) throw new QuestionFactoryError('LOOKUP_FAILED', (marksRes.error || changedRes.error).message);
      const marks = (marksRes.data ?? []) as ViewMark[];
      const changed = new Map<string, string>(((changedRes.data ?? []) as Array<{ version_id: string; updated_at: string }>).map((r) => [r.version_id, r.updated_at]));

      const all = Object.fromEntries(QF_REVIEW_CHECKLIST_ITEMS.map((i) => [i.id, true])) as QuestionReviewChecklist;
      const done: string[] = [];
      const failed: Array<{ id: string; message: string }> = [];
      for (const id of ids) {
        if (!seenInSession(marks, id, reviewSessionId, changed.get(id) ?? null)) {
          failed.push({ id, message: reviewErrorMessage('QF_NOT_VIEWED') });
          continue;
        }
        const res = await this.approveIn(ctx, id, all, null, { via: 'approve_all_seen' }).catch((e: unknown) =>
          fail<TransitionResult>('OPERATION_FAILED', e instanceof Error ? e.message : 'Not approved.')
        );
        if (res.success) done.push(id);
        else failed.push({ id, message: res.error || reviewErrorMessage(res.errorCode) });
      }
      await this.audit(ctx, 'QF_BULK_APPROVED_SEEN', null, null, { approved: done, refused: failed.map((f) => f.id), session: reviewSessionId }, `bulk-approved by ${ctx.userEmail}, ${done.length} items`);
      return { success: true, data: { done, failed } };
    });
  }

  static reject(versionId: string, notes: string) {
    return this.transition('REJECTED', versionId, notes, null);
  }

  // ---------------------------------------------------------------------------
  // Edit draft (re-runs G1, G2, G5) & revisions
  // ---------------------------------------------------------------------------
  /**
   * QUESTION-EDIT-FIX: `target` is the question's OWN topic and exam, read from the database by the caller. The client never
   * chooses the exam: it is fixed on the question (questions.exam_id, QUESTION_EXAM_IMMUTABLE) and Gate 1 requires it.
   * `stored` is the authoring data of the version being edited: what the forms cannot show is kept.
   */
  private static async gateSingleItem(
    ctx: AdminContext,
    sent: QuestionAuthoringItem,
    target: { topicId: string; examId: string | null },
    stored: Record<string, unknown>,
    excludeQuestionId: string | null,
    passageText?: string
  ): Promise<{ ok: boolean; errors: string[]; warnings: string[]; sanitized: QuestionAuthoringItem | null }> {
    const cognitiveTrapCodes = await fetchCognitiveTrapCodes(ctx.supabase);
    // The Bank form shows (and sends) the past paper's exam TITLE; Gate 4 checks a slug. A name that matches no exam, or
    // more than one, is passed on unchanged and Gate 4 refuses it.
    let item = sent;
    if (typeof sent?.pyq?.examSlug === 'string') {
      const examSlug = await new QuestionTaxonomyResolver(ctx.supabase).pastPaperExamSlug(sent.pyq.examSlug);
      item = { ...sent, pyq: { ...sent.pyq, examSlug } };
    }
    if (item) item = keepStoredPastPaper(item, stored);
    const report = await QuestionValidationService.validateBatch(
      {
        specVersion: QUESTION_SPEC_VERSION,
        contractVersion: QUESTION_CONTRACT_VERSION,
        contextHash: '',
        target: { topicId: target.topicId, examId: target.examId },
        items: [item],
      },
      passageText === undefined
        ? createDbGateLookups(ctx.supabase, { excludeQuestionId })
        : // PASSAGE-GROUPS P1: a question of a set is compared WITH its passage. The passage itself is checked by
          // fn_save_passage_set, which leaves the set's own passage out (this lookup would find it).
          { ...createDbGateLookups(ctx.supabase, { excludeQuestionId }), findPassageDuplicate: async () => null },
      { origin: 'MANUAL', requireContextHash: false, cognitiveTrapCodes, ...(passageText === undefined ? {} : { passageText }) }
    );
    const ir = report.items[0];
    // Edits re-run G1/G2/G5 (+ G4 provenance); G3 target is unchanged by an edit.
    const relevant = QUESTION_GATE_IDS.filter((g) => g !== 'GATE_3_TAXONOMY');
    const errors = [
      ...report.errors,
      ...(ir ? relevant.flatMap((g) => ir.gates[g].errors.map((e) => `[${g}] ${e}`)) : ['Item was not evaluated.']),
    ];
    return {
      ok: errors.length === 0,
      errors,
      warnings: ir?.warnings ?? [],
      sanitized: ir?.normalizedItem ?? null,
    };
  }

  private static async topicOfVersion(ctx: AdminContext, versionId: string): Promise<{
    questionId: string;
    topicId: string;
    examId: string | null;
    lifecycle: QuestionLifecycleStatus;
    stored: Record<string, unknown>;
  }> {
    const { data, error } = await ctx.supabase
      .from('question_versions')
      .select('id, question_id, lifecycle_status, questions!inner(canonical_topic_id, exam_id), question_version_authoring(authoring_metadata)')
      .eq('id', versionId)
      .maybeSingle();
    if (error) throw new QuestionFactoryError('LOOKUP_FAILED', error.message);
    if (!data) throw new QuestionFactoryError('QF_VERSION_NOT_FOUND', 'Question version not found.');
    const q = Array.isArray(data.questions) ? data.questions[0] : data.questions;
    return { questionId: data.question_id, topicId: q.canonical_topic_id, examId: q.exam_id ?? null, lifecycle: data.lifecycle_status, stored: this.storedAuthoring(data) };
  }

  private static storedAuthoring(version: Record<string, unknown> | null | undefined): Record<string, unknown> {
    return version ? ((this.authoringOf(version).authoring_metadata as Record<string, unknown> | null) ?? {}) : {};
  }

  /** The version a revision starts from: the published (current) one, else the newest. */
  private static async revisionBase(ctx: AdminContext, questionId: string): Promise<Record<string, unknown>> {
    const { data, error } = await ctx.supabase
      .from('question_versions')
      .select('id, is_current, version_number, question_version_authoring(authoring_metadata)')
      .eq('question_id', questionId)
      .order('is_current', { ascending: false })
      .order('version_number', { ascending: false })
      .limit(1);
    if (error) throw new QuestionFactoryError('LOOKUP_FAILED', error.message);
    const base = (data || [])[0];
    const stored = this.storedAuthoring(base);
    return base?.is_current ? withoutAiMark(stored) : stored;
  }

  static async editDraft(versionId: string, item: QuestionAuthoringItem): Promise<ServiceResult<{ versionId: string; warnings: string[] }>> {
    return this.guard(async (ctx) => {
      const info = await this.topicOfVersion(ctx, versionId);
      if (info.lifecycle !== 'DRAFT' && info.lifecycle !== 'CHANGES_REQUESTED') {
        return fail('QF_ILLEGAL_TRANSITION', `Only DRAFT or CHANGES_REQUESTED versions can be edited (current: ${info.lifecycle}).`);
      }
      const gated = await this.gateSingleItem(ctx, item, { topicId: info.topicId, examId: info.examId }, info.stored, info.questionId);
      if (!gated.ok || !gated.sanitized) return fail('GATES_FAILED', gated.errors.join(' '));

      const s = gated.sanitized;
      const { data, error } = await ctx.supabase.rpc('fn_update_question_draft', {
        p_version_id: versionId,
        p_actor: ctx.userId,
        p_payload: this.toPayload(s, gated.warnings, info.stored),
      });
      if (error || !data?.success) return fail(extractQfCode(error?.message), error?.message || 'Edit failed.');
      await this.audit(ctx, 'QF_EDIT_DRAFT', versionId, { lifecycle_status: info.lifecycle }, { lifecycle_status: 'DRAFT' });
      return { success: true, data: { versionId, warnings: gated.warnings } };
    });
  }

  /** New DRAFT version of an existing (typically published) question — never edits in place. */
  static async createRevision(questionId: string, item: QuestionAuthoringItem): Promise<ServiceResult<{ versionId: string; warnings: string[] }>> {
    return this.guard(async (ctx) => {
      const { data: q, error: qErr } = await ctx.supabase
        .from('questions')
        .select('id, canonical_topic_id, exam_id')
        .eq('id', questionId)
        .maybeSingle();
      if (qErr) return fail('LOOKUP_FAILED', qErr.message);
      if (!q) return fail('QF_QUESTION_NOT_FOUND', 'Question not found.');

      const stored = await this.revisionBase(ctx, questionId);
      const gated = await this.gateSingleItem(ctx, item, { topicId: q.canonical_topic_id, examId: q.exam_id ?? null }, stored, questionId);
      if (!gated.ok || !gated.sanitized) return fail('GATES_FAILED', gated.errors.join(' '));

      const { data, error } = await ctx.supabase.rpc('fn_create_question_revision', {
        p_question_id: questionId,
        p_actor: ctx.userId,
        p_payload: this.toPayload(gated.sanitized, gated.warnings, stored),
      });
      if (error || !data?.success) return fail(extractQfCode(error?.message), error?.message || 'Revision failed.');
      await this.audit(ctx, 'QF_CREATE_REVISION', data.version_id, null, { question_id: questionId, version_number: data.version_number });
      return { success: true, data: { versionId: data.version_id, warnings: gated.warnings } };
    });
  }

  private static toPayload(s: QuestionAuthoringItem, warnings: string[], stored: Record<string, unknown>): Record<string, unknown> {
    return {
      stem: s.stem,
      difficulty: s.difficulty,
      language: s.language,
      ...toRpcContent(s),
      correct_key: s.correctKey,
      explanation_md: s.explanationMd,
      authoring_metadata: mergeAuthoringMetadata(stored, {
        sourceType: s.sourceType,
        distractorRationale: s.distractorRationale ?? null,
        cognitiveTrap: s.cognitiveTrap ?? null,
        pyq: s.pyq ?? null,
        gateWarnings: warnings,
      }),
    };
  }

  // ---------------------------------------------------------------------------
  // Publish
  // ---------------------------------------------------------------------------
  static async publish(versionId: string): Promise<ServiceResult<{ versionId: string; supersededVersionId: string | null }>> {
    return this.guard((ctx) => this.publishIn(ctx, versionId, null));
  }

  /** one publish: APPROVED only (read on the server), the second-reviewer rule, then the unchanged fn_publish_question_version */
  private static async publishIn(
    ctx: AdminContext,
    versionId: string,
    auditExtra: Record<string, unknown> | null
  ): Promise<ServiceResult<{ versionId: string; supersededVersionId: string | null }>> {
    const from = await this.getLifecycle(ctx, versionId);
    if (from !== 'APPROVED') {
      return fail('QF_ILLEGAL_TRANSITION', reviewErrorMessage('QF_ILLEGAL_TRANSITION', { from, to: 'PUBLISHED' }));
    }
    // Courage Studio (#84 Q4): who approved this version? Self-approve + publish needs a second reviewer when the
    // admin setting require_second_reviewer is on; when it is off it is allowed and written to the audit log.
    const approver = await this.approverOf(ctx, versionId);
    const selfApproved = !!approver && approver === ctx.userId;
    if (selfApproved && (await getAdminStudioSettings()).requireSecondReviewer) {
      return fail('QF_SECOND_REVIEWER_REQUIRED', reviewErrorMessage('QF_SECOND_REVIEWER_REQUIRED'));
    }
    const { data, error } = await ctx.supabase.rpc('fn_publish_question_version', {
      p_version_id: versionId,
      p_actor: ctx.userId,
    });
    if (error || !data?.success) {
      const code = extractQfCode(error?.message);
      if (code === 'OPERATION_FAILED') return fail(code, error?.message || 'Publish failed.');
      return fail(code, reviewErrorMessage(code, { raw: error?.message, from, to: 'PUBLISHED' }));
    }
    await this.audit(ctx, 'QF_PUBLISH', versionId, { lifecycle_status: from }, {
      lifecycle_status: 'PUBLISHED',
      superseded_version_id: data.superseded_version_id ?? null,
      ...(auditExtra ?? {}),
    });
    if (selfApproved) await this.audit(ctx, 'QF_SELF_APPROVED_PUBLISH', versionId, null, { approved_and_published_by_same_person: true });
    return { success: true, data: { versionId, supersededVersionId: data.superseded_version_id ?? null } };
  }

  /**
   * REVIEW-STUDENT-FIXPACK F16 d — bulk Publish (admin only, server-authoritative): each selected id goes through the SAME
   * publish as one question (APPROVED only, read on the server; the second-reviewer rule; fn_publish_question_version
   * unchanged). Anything not APPROVED is refused with its reason, nothing is skipped silently. At most 50 (a larger request
   * is refused whole). One summary audit row.
   */
  static async bulkPublish(versionIds: string[]): Promise<ServiceResult<BulkOutcome>> {
    return this.guard(async (ctx) => {
      if (ctx.role !== 'admin') return fail('QF_ADMIN_ONLY', reviewErrorMessage('QF_ADMIN_ONLY'));
      const ids = batchIds(versionIds);
      if (!ids) return fail('QF_BATCH_TOO_LARGE', reviewErrorMessage('QF_BATCH_TOO_LARGE'));
      const done: string[] = [];
      const failed: Array<{ id: string; message: string }> = [];
      for (const id of ids) {
        const res = await this.publishIn(ctx, id, { via: 'bulk_publish' }).catch((e: unknown) =>
          fail<{ versionId: string; supersededVersionId: string | null }>('OPERATION_FAILED', e instanceof Error ? e.message : 'Not published.')
        );
        if (res.success) done.push(id);
        else failed.push({ id, message: res.error || reviewErrorMessage(res.errorCode) });
      }
      if (ids.length > 0) {
        await this.audit(ctx, 'QF_BULK_PUBLISH', null, null, { published: done, refused: failed.map((f) => f.id) }, `bulk-published by ${ctx.userEmail}, ${done.length} items`);
      }
      return { success: true, data: { done, failed } };
    });
  }

  // ---------------------------------------------------------------------------
  // Coverage (read-only)
  // ---------------------------------------------------------------------------
  // ---------------------------------------------------------------------------
  // PASSAGE-GROUPS P1 (190): a passage set is reviewed, approved, rejected, published and edited as ONE unit.
  // The set functions run with the service-role client, after the same permission check as one question; the database
  // refuses a question of a set on its own (QF_PASSAGE_SET_ONLY). Every set decision writes its own audit row
  // (target passage_version).
  // ---------------------------------------------------------------------------

  /**
   * The set of each question in the list. Before 190 is applied the column does not exist (42703): the list then shows
   * single questions only, exactly as before. Any other read error fails the list.
   */
  private static async withPassageSets(ctx: AdminContext, items: QuestionReviewQueueItem[]): Promise<QuestionReviewQueueItem[]> {
    if (items.length === 0) return items;
    const links = new Map<string, { pv: string; position: number }>();
    for (let i = 0; i < items.length; i += 200) {
      const { data, error } = await ctx.supabase
        .from('question_versions')
        .select('id, passage_version_id, passage_position')
        .in('id', items.slice(i, i + 200).map((x) => x.versionId));
      if (error) {
        if (error.code === '42703') return items;
        throw new QuestionFactoryError('LOOKUP_FAILED', error.message);
      }
      for (const r of (data || []) as Array<{ id: string; passage_version_id: string | null; passage_position: number | null }>) {
        if (r.passage_version_id) links.set(r.id, { pv: r.passage_version_id, position: r.passage_position ?? 0 });
      }
    }
    if (links.size === 0) return items;
    const pvIds = [...new Set([...links.values()].map((l) => l.pv))];
    const sets = new Map<string, Omit<QuestionPassageSetRef, 'position'>>();
    for (let i = 0; i < pvIds.length; i += 200) {
      const { data, error } = await ctx.supabase
        .from('passage_versions')
        .select('id, source_key, title, lifecycle_status, question_count, pyq_exam_name, pyq_year, pyq_shift, pyq_exam_date, passages!inner(kind)')
        .in('id', pvIds.slice(i, i + 200));
      if (error) throw new QuestionFactoryError('LOOKUP_FAILED', error.message);
      for (const r of (data || []) as Array<Record<string, unknown>>) sets.set(r.id as string, this.toSetRef(r));
    }
    return items.map((item) => {
      const link = links.get(item.versionId);
      const set = link ? sets.get(link.pv) : undefined;
      return set && link ? { ...item, passageSet: { ...set, position: link.position } } : item;
    });
  }

  private static toSetRef(r: Record<string, unknown>): Omit<QuestionPassageSetRef, 'position'> {
    const passage = (Array.isArray(r.passages) ? r.passages[0] : r.passages) as { kind?: string } | undefined;
    return {
      passageVersionId: r.id as string,
      key: r.source_key as string,
      kind: passage?.kind === 'cloze' ? 'cloze' : 'reading',
      title: (r.title as string | null) ?? null,
      lifecycleStatus: r.lifecycle_status as QuestionLifecycleStatus,
      questionCount: r.question_count as number,
      pastPaper: this.setPastPaper(r),
    };
  }

  /** the set's own past paper (the passage carries it; its questions inherit it) */
  private static setPastPaper(r: Record<string, unknown>): string | null {
    if (!r.pyq_exam_name || !r.pyq_year) return null;
    return pastPaperTag({ examTitle: String(r.pyq_exam_name), year: Number(r.pyq_year), examDate: (r.pyq_exam_date as string | null) ?? null, shift: (r.pyq_shift as number | null) ?? null });
  }

  private static async loadPassageSet(ctx: AdminContext, passageVersionId: string): Promise<QuestionPassageSetDetail | null> {
    const { data: pv, error } = await ctx.supabase
      .from('passage_versions')
      .select('id, passage_id, version_number, lifecycle_status, is_current, language, source_key, title, passage_text, question_count, review_notes, reviewed_by, pyq_exam_name, pyq_year, pyq_shift, pyq_exam_date, passages!inner(kind)')
      .eq('id', passageVersionId)
      .maybeSingle();
    if (error) throw new QuestionFactoryError('LOOKUP_FAILED', error.message);
    if (!pv) return null;
    const { data: members, error: mErr } = await ctx.supabase
      .from('question_versions')
      .select('id, passage_position')
      .eq('passage_version_id', passageVersionId)
      .order('passage_position', { ascending: true });
    if (mErr) throw new QuestionFactoryError('LOOKUP_FAILED', mErr.message);
    const ref = this.toSetRef(pv);
    const questions: QuestionVersionDetail[] = [];
    const blocking: string[] = [];
    for (const m of (members || []) as Array<{ id: string; passage_position: number }>) {
      const detail = await this.loadVersionDetail(ctx, m.id);
      if (!detail) continue;
      questions.push({ ...detail, passageSet: { ...ref, position: m.passage_position } });
      for (const c of blockingFailures(await this.computeChecks(ctx, detail))) blocking.push(`Question ${m.passage_position}: ${c.reason}`);
    }
    return {
      ...ref,
      versionNumber: pv.version_number,
      isCurrent: Boolean(pv.is_current),
      language: pv.language,
      passageText: pv.passage_text,
      reviewNotes: pv.review_notes ?? null,
      questions,
      blocking,
    };
  }

  static async getPassageSet(passageVersionId: string): Promise<ServiceResult<QuestionPassageSetDetail>> {
    return this.guard(async (ctx) => {
      const set = await this.loadPassageSet(ctx, passageVersionId);
      return set ? { success: true, data: set } : fail('QF_VERSION_NOT_FOUND', setErrorMessage('QF_VERSION_NOT_FOUND'));
    });
  }

  private static async auditSet(ctx: AdminContext, actionType: string, passageVersionId: string, oldValue: Record<string, unknown> | null, newValue: Record<string, unknown> | null, reason: string | null = null): Promise<void> {
    const { error } = await ctx.supabase.from('admin_audit_logs').insert({
      actor_id: ctx.userId,
      actor_email: ctx.userEmail,
      action_type: actionType,
      target_entity: 'passage_version',
      target_id: passageVersionId,
      old_value: oldValue,
      new_value: newValue,
      reason,
    });
    if (error) console.warn(`[AdminQuestionFactoryService] audit log insert failed for action ${actionType}: ${error.code || 'unknown'}`);
  }

  private static async setStage(ctx: AdminContext, passageVersionId: string): Promise<{ stage: QuestionLifecycleStatus; isCurrent: boolean; reviewedBy: string | null }> {
    const { data, error } = await ctx.supabase.from('passage_versions').select('id, lifecycle_status, is_current, reviewed_by').eq('id', passageVersionId).maybeSingle();
    if (error) throw new QuestionFactoryError('LOOKUP_FAILED', error.message);
    if (!data) throw new QuestionFactoryError('QF_VERSION_NOT_FOUND', setErrorMessage('QF_VERSION_NOT_FOUND'));
    return { stage: data.lifecycle_status, isCurrent: Boolean(data.is_current), reviewedBy: data.reviewed_by ?? null };
  }

  /** one stage move of the whole set through fn_transition_passage_set (each question through the unchanged question move) */
  private static async transitionSetIn(
    ctx: AdminContext,
    to: QuestionLifecycleStatus,
    passageVersionId: string,
    notes: string | null,
    checklist: Record<string, boolean> | null,
    auditExtra: Record<string, unknown> | null
  ): Promise<ServiceResult<{ passageVersionId: string; from: QuestionLifecycleStatus; to: QuestionLifecycleStatus }>> {
    const { stage: from } = await this.setStage(ctx, passageVersionId);
    if (!SET_TRANSITIONS[from]?.includes(to)) return fail('QF_ILLEGAL_TRANSITION', setErrorMessage('QF_ILLEGAL_TRANSITION', null, { from, to }));
    if (to === 'APPROVED') {
      const missing = [PASSAGE_SET_CHECK, ...QF_REVIEW_CHECKLIST_ITEMS].filter((i) => checklist?.[i.id] !== true);
      if (!checklist || missing.length > 0) return fail('QF_CHECKLIST_REQUIRED', setErrorMessage('QF_CHECKLIST_REQUIRED'));
      const set = await this.loadPassageSet(ctx, passageVersionId);
      if (!set) return fail('QF_VERSION_NOT_FOUND', setErrorMessage('QF_VERSION_NOT_FOUND'));
      if (set.blocking.length) return fail('QF_AUTO_CHECK_FAILED', `Approval blocked: ${set.blocking.join(' ')}`);
    }
    if ((to === 'CHANGES_REQUESTED' || to === 'REJECTED') && !String(notes || '').trim()) return fail('QF_NOTES_REQUIRED', setErrorMessage('QF_NOTES_REQUIRED'));

    const { data, error } = await ctx.supabase.rpc('fn_transition_passage_set', {
      p_passage_version_id: passageVersionId,
      p_to: to,
      p_actor: ctx.userId,
      p_notes: notes,
      p_checklist: checklist,
    });
    if (error || !data?.success) {
      const code = extractQfCode(error?.message);
      return fail(code, setErrorMessage(code, error?.message, { from, to }));
    }
    await this.auditSet(ctx, `QF_SET_TRANSITION_${to}`, passageVersionId, { lifecycle_status: from }, { lifecycle_status: to, questions: data.questions ?? null, ...(to === 'APPROVED' && checklist ? { checklist } : {}), ...(auditExtra ?? {}) }, notes);
    return { success: true, data: { passageVersionId, from, to } };
  }

  static submitSetForReview(passageVersionId: string, notes?: string) {
    return this.guard((ctx) => this.transitionSetIn(ctx, 'IN_REVIEW', passageVersionId, notes ?? null, null, null));
  }

  static requestSetChanges(passageVersionId: string, notes: string) {
    return this.guard((ctx) => this.transitionSetIn(ctx, 'CHANGES_REQUESTED', passageVersionId, notes, null, null));
  }

  static rejectSet(passageVersionId: string, notes: string) {
    return this.guard((ctx) => this.transitionSetIn(ctx, 'REJECTED', passageVersionId, notes, null, null));
  }

  /** Approve set: as for one question, an admin may approve a DRAFT set directly (the same checks first, then two moves) */
  static approveSet(passageVersionId: string, checklist: Record<string, boolean>, notes?: string) {
    return this.guard(async (ctx) => {
      const { stage } = await this.setStage(ctx, passageVersionId);
      if (stage !== 'DRAFT' || ctx.role !== 'admin') return this.transitionSetIn(ctx, 'APPROVED', passageVersionId, notes ?? null, checklist, null);
      const missing = [PASSAGE_SET_CHECK, ...QF_REVIEW_CHECKLIST_ITEMS].filter((i) => checklist?.[i.id] !== true);
      if (missing.length > 0) return fail('QF_CHECKLIST_REQUIRED', setErrorMessage('QF_CHECKLIST_REQUIRED'));
      const sent = await this.transitionSetIn(ctx, 'IN_REVIEW', passageVersionId, 'Approved directly by an admin', null, { direct_approve: true });
      if (!sent.success) return sent;
      const approved = await this.transitionSetIn(ctx, 'APPROVED', passageVersionId, notes ?? null, checklist, { direct_approve: true });
      if (!approved.success) return { ...approved, error: `${approved.error ?? 'Not approved.'} The set is now in review.` };
      return { success: true, data: { passageVersionId, from: 'DRAFT' as QuestionLifecycleStatus, to: 'APPROVED' as QuestionLifecycleStatus } };
    });
  }

  /** Publish set: APPROVED only, the second-reviewer rule (the set's approver), then fn_publish_passage_set — all or none */
  static publishSet(passageVersionId: string) {
    return this.guard(async (ctx): Promise<ServiceResult<{ passageVersionId: string; supersededPassageVersionId: string | null }>> => {
      const { stage: from, reviewedBy } = await this.setStage(ctx, passageVersionId);
      if (from !== 'APPROVED') return fail('QF_ILLEGAL_TRANSITION', setErrorMessage('QF_ILLEGAL_TRANSITION', null, { from, to: 'PUBLISHED' }));
      const selfApproved = !!reviewedBy && reviewedBy === ctx.userId;
      if (selfApproved && (await getAdminStudioSettings()).requireSecondReviewer) return fail('QF_SECOND_REVIEWER_REQUIRED', setErrorMessage('QF_SECOND_REVIEWER_REQUIRED'));
      const { data, error } = await ctx.supabase.rpc('fn_publish_passage_set', { p_passage_version_id: passageVersionId, p_actor: ctx.userId });
      if (error || !data?.success) {
        const code = extractQfCode(error?.message);
        return fail(code, code === 'QF_ILLEGAL_TRANSITION' ? setErrorMessage(code, null, { from, to: 'PUBLISHED' }) : setErrorMessage(code, error?.message));
      }
      await this.auditSet(ctx, 'QF_SET_PUBLISH', passageVersionId, { lifecycle_status: from }, { lifecycle_status: 'PUBLISHED', questions: data.questions ?? null, superseded_passage_version_id: data.superseded_passage_version_id ?? null });
      if (selfApproved) await this.auditSet(ctx, 'QF_SET_SELF_APPROVED_PUBLISH', passageVersionId, null, { approved_and_published_by_same_person: true });
      return { success: true, data: { passageVersionId, supersededPassageVersionId: data.superseded_passage_version_id ?? null } };
    });
  }

  /**
   * Edit set: a draft (or a set sent back for changes) is changed in place; a published set gets a NEW set version (the
   * passage and every question, as drafts). Each question runs the same checks as one edited question first, with its
   * passage (the duplicate check compares a question of a set with its passage), then fn_save_passage_set.
   */
  static saveSet(passageVersionId: string, edit: { title: string | null; text: string; items: Array<QuestionAuthoringItem & { position: number }> }) {
    return this.guard(async (ctx): Promise<ServiceResult<{ passageVersionId: string; mode: 'draft' | 'revision'; warnings: string[] }>> => {
      const { stage, isCurrent } = await this.setStage(ctx, passageVersionId);
      if (!(stage === 'DRAFT' || stage === 'CHANGES_REQUESTED' || (stage === 'PUBLISHED' && isCurrent))) {
        return fail('QF_ILLEGAL_TRANSITION', `A set that is ${stage === 'IN_REVIEW' ? 'in review' : stage === 'APPROVED' ? 'approved' : 'at this stage'} cannot be edited. Send it back for changes first.`);
      }
      const set = await this.loadPassageSet(ctx, passageVersionId);
      if (!set) return fail('QF_VERSION_NOT_FOUND', setErrorMessage('QF_VERSION_NOT_FOUND'));
      const text = String(edit?.text ?? '').trim();
      const items = Array.isArray(edit?.items) ? edit.items : [];
      const warnings: string[] = [];
      const payloadItems: Array<Record<string, unknown>> = [];
      for (const q of set.questions) {
        const position = q.passageSet?.position ?? set.questions.indexOf(q) + 1;
        const sent = items.find((i) => Number(i?.position) === position);
        if (!sent) return fail('QF_PASSAGE_SET_SIZE', `Send every question of the set once (${set.questionCount} questions).`);
        const info = await this.topicOfVersion(ctx, q.versionId);
        const gated = await this.gateSingleItem(ctx, { ...sent, language: q.language === 'hi' ? 'hi' : 'en' }, { topicId: info.topicId, examId: info.examId }, info.stored, info.questionId, text);
        if (!gated.ok || !gated.sanitized) return fail('GATES_FAILED', `Question ${position}: ${gated.errors.join(' ')}`);
        const s = gated.sanitized;
        warnings.push(...gated.warnings.map((w) => `Question ${position}: ${w}`));
        payloadItems.push({ position, stem: s.stem, difficulty: s.difficulty, options: s.options.map((o) => ({ key: o.key, text: o.text })), correct_key: s.correctKey, explanation_md: s.explanationMd });
      }
      const { data, error } = await ctx.supabase.rpc('fn_save_passage_set', {
        p_passage_version_id: passageVersionId,
        p_actor: ctx.userId,
        p_payload: { title: edit?.title ?? null, text, items: payloadItems },
      });
      if (error || !data?.success) {
        const code = extractQfCode(error?.message);
        return fail(code, setErrorMessage(code, error?.message));
      }
      await this.auditSet(ctx, data.mode === 'revision' ? 'QF_SET_NEW_VERSION' : 'QF_SET_EDIT_DRAFT', data.passage_version_id, { lifecycle_status: stage, from_passage_version_id: passageVersionId }, { lifecycle_status: 'DRAFT', questions: payloadItems.length });
      return { success: true, data: { passageVersionId: data.passage_version_id, mode: data.mode, warnings } };
    });
  }

  static async getCoverage(subjectId?: string): Promise<ServiceResult<QuestionCoverageRow[]>> {
    return this.guard(async (ctx) => {
      let topicQuery = ctx.supabase.from('topics').select('id, name, subject_id').eq('is_active', true).order('name');
      if (subjectId) topicQuery = topicQuery.eq('subject_id', subjectId);
      const { data: topics, error: tErr } = await topicQuery;
      if (tErr) return fail('LOOKUP_FAILED', tErr.message);

      const rows = new Map<string, QuestionCoverageRow>();
      const emptyCounts = () =>
        Object.fromEntries(
          QF_LIFECYCLE_STATUSES.map((s) => [s, { easy: 0, medium: 0, hard: 0, other: 0 }])
        ) as QuestionCoverageRow['counts'];
      (topics || []).forEach((t: { id: string; name: string }) => {
        rows.set(t.id, { topicId: t.id, topicName: t.name, counts: emptyCounts(), total: 0 });
      });
      if (rows.size === 0) return { success: true, data: [] };

      const pageSize = 1000;
      for (let from = 0; ; from += pageSize) {
        const { data, error } = await ctx.supabase
          .from('question_versions')
          .select('lifecycle_status, difficulty, questions!inner(canonical_topic_id)')
          .in('questions.canonical_topic_id', Array.from(rows.keys()))
          .range(from, from + pageSize - 1);
        if (error) return fail('LOOKUP_FAILED', error.message);
        (data || []).forEach((r: { lifecycle_status: QuestionLifecycleStatus; difficulty: string; questions: unknown }) => {
          const q = (Array.isArray(r.questions) ? r.questions[0] : r.questions) as { canonical_topic_id: string };
          const row = rows.get(q?.canonical_topic_id);
          if (!row || !row.counts[r.lifecycle_status]) return;
          const diff = (QF_DIFFICULTIES as readonly string[]).includes(r.difficulty) ? (r.difficulty as QuestionDifficulty) : 'other';
          row.counts[r.lifecycle_status][diff]++;
          row.total++;
        });
        if (!data || data.length < pageSize) break;
      }
      return { success: true, data: Array.from(rows.values()) };
    });
  }
}
