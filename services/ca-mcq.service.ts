/**
 * CA-8.4 (owner decisions 31 Dec 2026) — the Daily 10Q question of an important story: an AI draft (Workers AI,
 * owner-only switch, hard daily cap, story text only) or a reviewer's own text → ONE DRAFT question in the canonical
 * question bank (time-sensitive, stale_after = news date + CA_STALE_AFTER_DAYS) → linked to the story while the story
 * is still in review and has never been published (M1; no CA-VERSION-MAPPINGS) → approved by a human in the existing
 * question review queue (D4). Nothing here approves, publishes or touches a published story.
 * Rules: lib/current-affairs/ca-mcq.ts (pure). Gate: CA-8-4.
 */
import { createAdminServerSupabaseClient } from '@/lib/supabase/server';
import { guardAdminAction } from '@/lib/auth/require-admin';
import { runWorkersAiJson, workersAiConfigured } from '@/lib/ai/workers-ai';
import {
  CA_AI_DRAFT_AUDIT_ACTION,
  CA_AI_MODEL,
  MCQ_BLOCK_TEXT,
  MCQ_JSON_SCHEMA,
  aiReplyBody,
  buildMcqMessages,
  caAiDailyCap,
  caAiDraftOn,
  mcqBlock,
  parseMcqDraft,
  type McqDraft,
} from '@/lib/current-affairs/ca-mcq';
import { istToday, staleAfterDays, staleAfterFor } from '@/lib/current-affairs/ca-question-freshness';
import { QuestionFactoryImporterService } from '@/services/question-factory/question-factory-importer.service';
import { QuestionContextBuilder } from '@/services/question-factory/question-context-builder.service';
import { QUESTION_CONTRACT_VERSION, QUESTION_SPEC_VERSION } from '@/types/question-factory';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sb = any;
type Actor = { userId: string; userEmail: string; canAddQuestions: boolean };
type AiSeam = { run(model: string, input: Record<string, unknown>): Promise<unknown> } | null;
export type McqResult<T> = { success: true; data: T } | { success: false; code: string; error: string };

const fail = <T>(code: string, error: string): McqResult<T> => ({ success: false, code, error });
const codeOf = (e: unknown) => {
  const c = (e as { code?: unknown } | null)?.code;
  return typeof c === 'string' && c ? c.slice(0, 16) : 'unknown';
};

type StoryRead = {
  id: string;
  status: string;
  importanceTier: string;
  publishedVersionId: string | null;
  newsDate: string;
  version: { id: string; status: string; headline: string; summary: string; keyPoints: string[]; keyFacts: string[] };
  examIds: string[];
  topicIds: string[];
  questionCount: number;
};

export type McqContext = {
  block: string | null;
  blockText: string | null;
  aiOn: boolean;
  exams: Array<{ id: string; title: string }>;
  topics: Array<{ id: string; name: string; primary: boolean }>;
  defaultExamId: string | null;
  defaultTopicId: string | null;
};

export class CaMcqService {
  /** test seams (production passes neither) */
  static seams: { sb?: Sb; env?: Record<string, string | undefined>; now?: () => Date; ai?: AiSeam; actor?: Actor } = {};

  private static env() {
    return this.seams.env ?? process.env;
  }
  private static now() {
    return this.seams.now ? this.seams.now() : new Date();
  }
  private static db(): Sb {
    return this.seams.sb ?? createAdminServerSupabaseClient();
  }

  private static async actor(): Promise<Actor | null> {
    if (this.seams.actor) return this.seams.actor;
    const auth = await guardAdminAction({ permission: 'current_affairs.edit' });
    if (!auth.ok || !auth.userId) return null;
    return { userId: auth.userId, userEmail: auth.userEmail || 'unknown', canAddQuestions: auth.can('questions.add') };
  }

  /** the story as stored — every read checked (a failed read refuses; it never looks like "no question yet") */
  private static async readStory(db: Sb, articleId: string): Promise<StoryRead | { error: string }> {
    if (!/^[0-9a-f-]{36}$/i.test(articleId)) return { error: 'NOT_FOUND' };
    const a = await db.from('current_affairs_articles').select('id, status, importance_tier, published_version_id, news_date').eq('id', articleId).maybeSingle();
    if (a.error) return { error: `READ_FAILED: story (${codeOf(a.error)})` };
    if (!a.data) return { error: 'NOT_FOUND' };
    const [v, ex, tx, qm] = await Promise.all([
      db.from('current_affairs_article_versions').select('id, status, headline, summary_md, key_takeaways, important_facts, version_number').eq('article_id', articleId).order('version_number', { ascending: false }).limit(1).maybeSingle(),
      db.from('current_affairs_exam_mappings').select('exam_id, is_high_yield, display_priority').eq('article_id', articleId).order('exam_id'),
      db.from('current_affairs_taxonomy_mappings').select('taxonomy_node_id, is_primary').eq('article_id', articleId).order('taxonomy_node_id'),
      db.from('current_affairs_question_mappings').select('id', { count: 'exact', head: true }).eq('article_id', articleId),
    ]);
    for (const [label, r] of [['version', v], ['exam mappings', ex], ['taxonomy mappings', tx], ['question mappings', qm]] as const) {
      if (r.error) return { error: `READ_FAILED: ${label} (${codeOf(r.error)})` };
    }
    if (!v.data) return { error: 'NOT_FOUND' };
    const exams = [...(ex.data || [])].sort(
      (x: { is_high_yield: boolean; display_priority: number; exam_id: string }, y: { is_high_yield: boolean; display_priority: number; exam_id: string }) =>
        Number(y.is_high_yield) - Number(x.is_high_yield) || x.display_priority - y.display_priority || x.exam_id.localeCompare(y.exam_id),
    );
    const topics = [...(tx.data || [])].sort((x: { is_primary: boolean }, y: { is_primary: boolean }) => Number(y.is_primary) - Number(x.is_primary));
    return {
      id: a.data.id,
      status: a.data.status,
      importanceTier: a.data.importance_tier,
      publishedVersionId: a.data.published_version_id ?? null,
      newsDate: String(a.data.news_date).slice(0, 10),
      version: {
        id: v.data.id,
        status: v.data.status,
        headline: v.data.headline || '',
        summary: v.data.summary_md || '',
        keyPoints: Array.isArray(v.data.key_takeaways) ? v.data.key_takeaways.map(String) : [],
        keyFacts: Array.isArray(v.data.important_facts) ? v.data.important_facts.map(String) : [],
      },
      examIds: exams.map((e: { exam_id: string }) => e.exam_id),
      topicIds: topics.map((t: { taxonomy_node_id: string }) => t.taxonomy_node_id),
      questionCount: qm.count ?? 0,
    };
  }

  private static blockOf(s: StoryRead) {
    return mcqBlock({ status: s.status, versionStatus: s.version.status, publishedVersionId: s.publishedVersionId, importanceTier: s.importanceTier, questionCount: s.questionCount });
  }

  /** what the review drawer needs to show the question panel (names of the story's own exams and topics) */
  static async context(articleId: string): Promise<McqResult<McqContext>> {
    const who = await this.actor();
    if (!who) return fail('UNAUTHORIZED', 'Admin or staff privileges required.');
    const db = this.db();
    const s = await this.readStory(db, articleId);
    if ('error' in s) return fail(s.error.startsWith('READ_FAILED') ? 'READ_FAILED' : s.error, s.error);
    const [ex, tx] = await Promise.all([
      s.examIds.length ? db.from('exams').select('id, title').in('id', s.examIds) : { data: [], error: null },
      s.topicIds.length ? db.from('canonical_taxonomy_nodes').select('id, name').in('id', s.topicIds) : { data: [], error: null },
    ]);
    if (ex.error || tx.error) return fail('READ_FAILED', 'READ_FAILED: exam / topic names');
    const examTitle = new Map((ex.data || []).map((e: { id: string; title: string }) => [e.id, e.title]));
    const topicName = new Map((tx.data || []).map((t: { id: string; name: string }) => [t.id, t.name]));
    const block = this.blockOf(s);
    return {
      success: true,
      data: {
        block,
        blockText: block ? MCQ_BLOCK_TEXT[block] : null,
        aiOn: caAiDraftOn(this.env()),
        exams: s.examIds.map((id) => ({ id, title: String(examTitle.get(id) ?? 'Exam') })),
        topics: s.topicIds.map((id, n) => ({ id, name: String(topicName.get(id) ?? 'Topic'), primary: n === 0 })),
        defaultExamId: s.examIds[0] ?? null,
        defaultTopicId: s.topicIds[0] ?? null,
      },
    };
  }

  /**
   * One AI draft. Order: permission → switch → secrets configured (else AI_NOT_CONFIGURED: no row, no call) → story rules → the counter row (audit, BEFORE the call; no row = no call)
   * → the count for today (IST) ≤ cap → the call (story text only) → schema + sanitizing. Nothing is saved: the reviewer
   * gets the draft in the form and saves it (or not).
   */
  static async draftWithAi(articleId: string): Promise<McqResult<{ draft: McqDraft; model: string }>> {
    const who = await this.actor();
    if (!who) return fail('UNAUTHORIZED', 'Admin or staff privileges required.');
    const env = this.env();
    if (!caAiDraftOn(env)) return fail('AI_DRAFT_OFF', 'AI drafts are switched off. Write the question yourself.');
    if (this.seams.ai === undefined && !workersAiConfigured(env)) return fail('AI_NOT_CONFIGURED', 'AI is not configured yet (the owner sets the Workers AI secrets). Write the question yourself.');
    const db = this.db();
    const s = await this.readStory(db, articleId);
    if ('error' in s) return fail(s.error.startsWith('READ_FAILED') ? 'READ_FAILED' : s.error, s.error);
    const block = this.blockOf(s);
    if (block) return fail(block, MCQ_BLOCK_TEXT[block]);

    const now = this.now();
    const day = istToday(now);
    const ins = await db.from('admin_audit_logs').insert({
      actor_id: who.userId,
      actor_email: who.userEmail,
      action_type: CA_AI_DRAFT_AUDIT_ACTION,
      target_entity: 'current_affair',
      target_id: articleId,
      old_value: null,
      new_value: { model: CA_AI_MODEL, day },
      reason: null,
    });
    if (ins.error) return fail('CAP_CHECK_FAILED', 'The daily count could not be recorded, so no draft was asked for.');
    // since IST midnight (= 18:30 UTC the day before)
    const since = new Date(Date.parse(`${day}T00:00:00Z`) - 330 * 60_000).toISOString();
    const cnt = await db.from('admin_audit_logs').select('id', { count: 'exact', head: true }).eq('action_type', CA_AI_DRAFT_AUDIT_ACTION).gte('created_at', since);
    if (cnt.error || typeof cnt.count !== 'number') return fail('CAP_CHECK_FAILED', 'The daily count could not be read, so no draft was asked for.');
    const cap = caAiDailyCap(env);
    if (cnt.count > cap) return fail('DAILY_CAP_REACHED', `Today's limit of ${cap} AI drafts is reached. Write the question yourself, or try tomorrow.`);

    const r = await runWorkersAiJson(CA_AI_MODEL, buildMcqMessages({ ...s.version, summary: s.version.summary, eventDate: s.newsDate }), MCQ_JSON_SCHEMA, {
      seam: this.seams.ai,
      env,
    });
    if (!r.ok) return fail(r.code, 'The AI did not answer. Write the question yourself, or try again.');
    const parsed = parseMcqDraft(aiReplyBody(r.body));
    if (!parsed.ok) return fail('AI_OUTPUT_REJECTED', `The AI answer was refused: ${parsed.errors.join(' ')}`);
    return { success: true, data: { draft: parsed.draft, model: CA_AI_MODEL } };
  }

  /**
   * Save the question (AI draft or the reviewer's own text, edited or not) as ONE DRAFT question and link it.
   * Steps, each checked: permission (current_affairs.edit + questions.add) → the same parse as the AI reply → story rules
   * → exam / topic from the story's own mappings → question gates + fn_import_question_drafts (DRAFT) → time_sensitive +
   * stale_after on that draft question → story re-read (still unpublished, still no question) → the mapping row.
   */
  static async save(
    articleId: string,
    input: { draft: unknown; examId: unknown; topicId: unknown; aiDrafted: unknown },
  ): Promise<McqResult<{ questionId: string; versionId: string; staleAfter: string }>> {
    const who = await this.actor();
    if (!who) return fail('UNAUTHORIZED', 'Admin or staff privileges required.');
    if (!who.canAddQuestions) return fail('FORBIDDEN', 'Saving a question needs the "add questions" permission.');
    const parsed = parseMcqDraft(input?.draft);
    if (!parsed.ok) return fail('INVALID_QUESTION', parsed.errors.join(' '));
    const aiDrafted = input?.aiDrafted === true;
    const db = this.db();
    const s = await this.readStory(db, articleId);
    if ('error' in s) return fail(s.error.startsWith('READ_FAILED') ? 'READ_FAILED' : s.error, s.error);
    const block = this.blockOf(s);
    if (block) return fail(block, MCQ_BLOCK_TEXT[block]);
    const examId = typeof input.examId === 'string' ? input.examId : '';
    const topicId = typeof input.topicId === 'string' ? input.topicId : '';
    if (!s.examIds.includes(examId)) return fail('EXAM_NOT_MAPPED', "Choose one of the story's exams.");
    if (!s.topicIds.includes(topicId)) return fail('TOPIC_NOT_MAPPED', "Choose one of the story's topics.");
    const staleAfter = staleAfterFor(s.newsDate, staleAfterDays(this.env()));
    if (!staleAfter) return fail('NO_NEWS_DATE', 'The story has no valid event date.');

    const d = parsed.draft;
    const clientRef = `ca84-${articleId.slice(0, 8)}`;
    const target = { topicId, examId };
    let contextHash = '';
    if (aiDrafted) {
      try {
        contextHash = await QuestionContextBuilder.rebuildContextHash(db, target);
      } catch {
        return fail('TARGET_INVALID', 'That topic cannot hold questions; choose another of the story\'s topics.');
      }
    }
    const result = await QuestionFactoryImporterService.run({
      mode: 'commit',
      origin: aiDrafted ? 'AI_EXTERNAL' : 'MANUAL',
      actorId: who.userId,
      supabase: db,
      spec: {
        specVersion: QUESTION_SPEC_VERSION,
        contractVersion: QUESTION_CONTRACT_VERSION,
        contextHash,
        target,
        items: [{ clientRef, stem: d.stem, language: 'en', difficulty: d.difficulty, options: d.options, correctKey: d.correctKey, explanationMd: d.explanationMd, sourceType: 'ORIGINAL' }],
      },
      itemMetadata: { [clientRef]: { source: 'CA_8_4', articleId, aiDrafted, model: aiDrafted ? CA_AI_MODEL : null } },
    });
    const imported = result.status === 'IMPORTED' ? result.imported?.[0] : undefined;
    if (!imported) {
      const reasons = result.report?.items?.[0]?.errors?.join(' ') || result.errorMessage || 'The question gates refused it.';
      return fail(result.errorCode || 'IMPORT_FAILED', `Nothing was saved: ${reasons}`);
    }

    // the draft question becomes time-sensitive with its freshness date (it is a DRAFT: served nowhere yet)
    const up = await db.from('questions').update({ time_sensitive: true, stale_after: staleAfter }).eq('id', imported.questionId).eq('status', 'draft').select('id');
    if (up.error || !Array.isArray(up.data) || up.data.length !== 1) {
      return fail('FRESHNESS_NOT_SET', `The draft question ${imported.questionId} was created but not marked time-sensitive, so it was NOT linked. Find it in Questions › Review.`);
    }

    // M1 again right before the link (the story may have moved on since the first read)
    const again = await this.readStory(db, articleId);
    if ('error' in again) return fail('READ_FAILED', `The draft question ${imported.questionId} was created but the story could not be read again, so it was NOT linked.`);
    const blockNow = this.blockOf(again);
    if (blockNow) return fail(blockNow, `The draft question ${imported.questionId} was created but NOT linked: ${MCQ_BLOCK_TEXT[blockNow]}`);
    const link = await db.from('current_affairs_question_mappings').insert({ article_id: articleId, question_id: imported.questionId, display_order: 1 });
    if (link.error) return fail('LINK_FAILED', `The draft question ${imported.questionId} was created but NOT linked (${codeOf(link.error)}).`);

    const audit = await db.from('admin_audit_logs').insert({
      actor_id: who.userId,
      actor_email: who.userEmail,
      action_type: 'CA_MCQ_SAVED',
      target_entity: 'current_affair',
      target_id: articleId,
      old_value: null,
      new_value: { questionId: imported.questionId, versionId: imported.versionId, aiDrafted, staleAfter },
      reason: null,
    });
    if (audit.error) console.error('[CaMcqService.save] audit insert failed', codeOf(audit.error));
    return { success: true, data: { questionId: imported.questionId, versionId: imported.versionId, staleAfter } };
  }
}
