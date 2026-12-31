/**
 * COURAGE LIBRARY — CURRENT AFFAIRS DAILY 10Q QUIZ ENGINE
 * Phase CA-4 rules (exactly 10; same-day first, then same-week (Mon–Sun, IST date) backfill; else SHORTAGE_BLOCKED).
 *
 * CA-8.4 (owner, 31 Dec 2026):
 *  - D7 / CA-QUIZ-READER-FAILSAFE: every read goes through the Supabase client, typed and paged; a failed or cut-short
 *    read is READ_FAILED — never "no rows", never SHORTAGE_BLOCKED. The old SQL-string adapter is gone from this file.
 *  - D3: a time-sensitive question counts only while its stale_after (IST) is ahead (isQuestionFresh, = the SQL rule of
 *    fn_qf_version_is_servable, migration 196); a question of a passage set never counts.
 *  - D6 / CA-QUIZ-TEMPLATE-FK: the platform template is anchored on SSC CGL's real cycle + pattern and is created with
 *    mock_kind 'CA10' (an existing kind; the full-mock list hides it). No anchor → CONFIG_MISSING, nothing written.
 *  - Audit rows use the real admin_audit_logs columns (actor_id, actor_email, action_type, target_entity, target_id).
 *  - Every write's error is checked.
 */

import { createAdminServerSupabaseClient } from '@/lib/supabase/server';
import { errorCode, reportWriteFailure } from '@/lib/ops/write-failure';
import { guardAdminAction } from '@/lib/auth/require-admin';
import { pageAll } from '@/lib/supabase/page-all';
import { isQuestionFresh, istToday } from '@/lib/current-affairs/ca-question-freshness';
import {
  DailyQuizEligibilityReport,
  DailyQuizEligibilityStatus,
  DailyQuizGenerationResult,
  DailyQuizQuestionPreview,
  CurrentAffairsCategory,
} from '@/types/current-affairs';

export const CA_QUIZ_TEMPLATE_SLUG = 'ca-daily-quiz-template';
/** D6: the anchor exam of the platform template (its real cycle + pattern satisfy the FKs; the CA template is exempt from the exam match). */
export const CA_QUIZ_ANCHOR_EXAM_SLUG = 'ssc-cgl';
/** D6: an existing mock_kind (migration 193); the full-mock list hides DAILY and CA10. */
export const CA_QUIZ_MOCK_KIND = 'CA10';
const REQUIRED = 10;
const IN_CHUNK = 150;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sb = any;
type Actor = { userId: string; userEmail?: string | null };

/** A read that failed or would be cut short. Only the stage and the DB code travel — never DB text. */
export class CaQuizReadError extends Error {
  constructor(public stage: string, public dbCode: string | null) {
    super(`READ_FAILED: ${stage}${dbCode ? ` (${dbCode})` : ''}`);
    this.name = 'CaQuizReadError';
  }
}

const codeOf = (e: unknown): string | null => {
  const c = (e as { code?: unknown } | null)?.code;
  return typeof c === 'string' && c ? c.slice(0, 16) : null;
};

/** Every row of a stable-ordered read, or CaQuizReadError. */
async function readAll<T>(stage: string, build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const r = await pageAll<T>(build, 5000);
  if (r.error) throw new CaQuizReadError(stage, codeOf(r.error));
  if (r.truncated) throw new CaQuizReadError(`${stage}: cut short`, null);
  return r.data;
}

/** readAll over an id list, in chunks (URL length). */
async function readIn<T>(stage: string, ids: string[], build: (chunk: string[], from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const chunk = ids.slice(i, i + IN_CHUNK);
    out.push(...(await readAll<T>(stage, (from, to) => build(chunk, from, to))));
  }
  return out;
}

/** One row or null; an error → CaQuizReadError. */
async function readOne<T>(stage: string, q: PromiseLike<{ data: T | null; error: unknown }>): Promise<T | null> {
  const { data, error } = await q;
  if (error) throw new CaQuizReadError(stage, codeOf(error));
  return data ?? null;
}

const one = <T>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);

type ArticleRow = { id: string; news_date: string; category: string; published_version_id: string | null };
type VersionRow = { id: string; article_id: string; headline: string | null; status: string };
type MappingRow = { id: string; article_id: string; question_id: string; display_order: number | null };
type QuestionRow = { id: string; status: string; time_sensitive: boolean | null; stale_after: string | null; canonical_topic_id: string | null };
type QvRow = {
  id: string;
  question_id: string;
  question_text: string | null;
  question_options: Array<{ option_key: string; option_text: string | null }> | null;
  question_answers: { correct_option_key: string | null } | Array<{ correct_option_key: string | null }> | null;
};
type NodeRow = { id: string; name: string | null; slug: string | null };

export class CurrentAffairsDailyQuizService {
  /** Deterministic Monday-to-Sunday week bounds for a YYYY-MM-DD date. */
  static getWeekBounds(dateStr: string): { weekStart: string; weekEnd: string } {
    const parts = dateStr.split('-').map((p) => parseInt(p, 10));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || parts.length !== 3 || parts.some((n) => isNaN(n))) {
      throw new Error(`Invalid date format for Daily Quiz: "${dateStr}". Must be YYYY-MM-DD.`);
    }
    const [year, month, day] = parts;
    const target = new Date(Date.UTC(year, month - 1, day));
    const dayOfWeek = target.getUTCDay();
    const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    const monday = new Date(target.getTime() - diffToMonday * 86400000);
    const sunday = new Date(monday.getTime() + 6 * 86400000);
    const ymd = (d: Date) => d.toISOString().slice(0, 10);
    return { weekStart: ymd(monday), weekEnd: ymd(sunday) };
  }

  private static emptyReport(dateStr: string, weekStart: string, weekEnd: string, status: DailyQuizEligibilityStatus): DailyQuizEligibilityReport {
    return {
      date: dateStr,
      weekStartDate: weekStart,
      weekEndDate: weekEnd,
      status,
      requiredCount: REQUIRED,
      totalEligibleCount: 0,
      sameDayCount: 0,
      sameWeekCount: 0,
      shortageCount: REQUIRED,
      questions: [],
      existingMockTestId: null,
      existingMockStatus: null,
    };
  }

  /**
   * Eligibility for the quiz of `dateStr`. A failed read → status READ_FAILED (readError = the stage), never SHORTAGE.
   * `sb` / `now` are test seams; production passes neither.
   */
  static async calculateEligibility(dateStr: string, sb?: Sb, now: Date = new Date()): Promise<DailyQuizEligibilityReport> {
    const { weekStart, weekEnd } = this.getWeekBounds(dateStr);
    const db: Sb = sb ?? createAdminServerSupabaseClient();
    try {
      return await this.readEligibility(db, dateStr, weekStart, weekEnd, istToday(now));
    } catch (e) {
      if (e instanceof CaQuizReadError) {
        return { ...this.emptyReport(dateStr, weekStart, weekEnd, 'READ_FAILED'), shortageCount: 0, readError: e.message };
      }
      throw e;
    }
  }

  private static async readEligibility(db: Sb, dateStr: string, weekStart: string, weekEnd: string, todayIst: string): Promise<DailyQuizEligibilityReport> {
    // 1. the existing mock for this date
    const mock = await readOne<{ id: string; status: string }>(
      'mock_tests',
      db.from('mock_tests').select('id, status').eq('slug', `ca-daily-${dateStr}`).maybeSingle(),
    );

    // 2. PUBLISHED stories of the week whose published pointer is set and whose pointed-to version is PUBLISHED
    const articles = await readAll<ArticleRow>('current_affairs_articles', (from, to) =>
      db.from('current_affairs_articles')
        .select('id, news_date, category, published_version_id')
        .eq('status', 'PUBLISHED')
        .not('published_version_id', 'is', null)
        .gte('news_date', weekStart)
        .lte('news_date', weekEnd)
        .order('id')
        .range(from, to),
    );
    const pvIds = articles.map((a) => a.published_version_id).filter((v): v is string => Boolean(v));
    const versions = await readIn<VersionRow>('current_affairs_article_versions', pvIds, (chunk, from, to) =>
      db.from('current_affairs_article_versions').select('id, article_id, headline, status').in('id', chunk).order('id').range(from, to),
    );
    const vById = new Map(versions.map((v) => [v.id, v]));
    const live = new Map<string, { article: ArticleRow; headline: string }>();
    for (const a of articles) {
      const v = a.published_version_id ? vById.get(a.published_version_id) : undefined;
      if (v && v.status === 'PUBLISHED' && v.article_id === a.id) live.set(a.id, { article: a, headline: v.headline || 'Current Affairs Article' });
    }

    // 3. their question mappings
    const mappings = await readIn<MappingRow>('current_affairs_question_mappings', [...live.keys()], (chunk, from, to) =>
      db.from('current_affairs_question_mappings').select('id, article_id, question_id, display_order').in('article_id', chunk).order('id').range(from, to),
    );
    const qIds = [...new Set(mappings.map((m) => m.question_id))];

    // 4. the questions (published + fresh) and their current PUBLISHED, non-passage version with options + key
    const questions = await readIn<QuestionRow>('questions', qIds, (chunk, from, to) =>
      db.from('questions').select('id, status, time_sensitive, stale_after, canonical_topic_id').in('id', chunk).order('id').range(from, to),
    );
    const qOk = new Map(questions.filter((q) => q.status === 'published' && isQuestionFresh(q, todayIst)).map((q) => [q.id, q]));
    const qvs = await readIn<QvRow>('question_versions', [...qOk.keys()], (chunk, from, to) =>
      db.from('question_versions')
        .select('id, question_id, question_text, question_options(option_key, option_text), question_answers(correct_option_key)')
        .in('question_id', chunk)
        .eq('is_current', true)
        .eq('lifecycle_status', 'PUBLISHED')
        .is('passage_version_id', null)
        .order('id')
        .range(from, to),
    );
    const qvByQ = new Map(qvs.map((v) => [v.question_id, v]));
    const topicIds = [...new Set([...qOk.values()].map((q) => q.canonical_topic_id).filter((t): t is string => Boolean(t)))];
    const nodes = await readIn<NodeRow>('canonical_taxonomy_nodes', topicIds, (chunk, from, to) =>
      db.from('canonical_taxonomy_nodes').select('id, name, slug').in('id', chunk).order('id').range(from, to),
    );
    const nodeById = new Map(nodes.map((n) => [n.id, n]));

    // 5. filter + dedupe (a question at most once), split same-day / same-week
    const rows = mappings
      .map((m) => ({ m, s: live.get(m.article_id)! }))
      .sort((x, y) => (x.s.article.news_date === y.s.article.news_date ? (x.m.display_order ?? 1) - (y.m.display_order ?? 1) || x.m.question_id.localeCompare(y.m.question_id) : y.s.article.news_date.localeCompare(x.s.article.news_date)));
    const seen = new Set<string>();
    const sameDay: DailyQuizQuestionPreview[] = [];
    const sameWeek: DailyQuizQuestionPreview[] = [];
    for (const { m, s } of rows) {
      const q = qOk.get(m.question_id);
      const qv = qvByQ.get(m.question_id);
      if (!q || !qv || seen.has(q.id)) continue;
      const text = (qv.question_text || '').trim();
      const options = (qv.question_options || []).filter((o) => o && o.option_key);
      const key = one(qv.question_answers)?.correct_option_key || null;
      if (!text || options.length < 2 || !key || !options.some((o) => o.option_key === key)) continue;
      seen.add(q.id);
      const newsDate = String(s.article.news_date).slice(0, 10);
      const node = q.canonical_topic_id ? nodeById.get(q.canonical_topic_id) : undefined;
      const preview: DailyQuizQuestionPreview = {
        questionId: q.id,
        questionVersionId: qv.id,
        questionText: text,
        optionsCount: options.length,
        correctOptionKey: key,
        articleId: s.article.id,
        articleHeadline: s.headline,
        newsDate,
        category: s.article.category as CurrentAffairsCategory,
        isSameDay: newsDate === dateStr,
        displayOrder: m.display_order || 1,
        topicName: node?.name ?? null,
        topicSlug: node?.slug ?? null,
      };
      (preview.isSameDay ? sameDay : sameWeek).push(preview);
    }
    sameDay.sort((a, b) => a.displayOrder - b.displayOrder || a.questionId.localeCompare(b.questionId));
    sameWeek.sort((a, b) => b.newsDate.localeCompare(a.newsDate) || a.displayOrder - b.displayOrder || a.questionId.localeCompare(b.questionId));

    const total = sameDay.length + sameWeek.length;
    const selected = [...sameDay.slice(0, REQUIRED)];
    if (selected.length < REQUIRED) selected.push(...sameWeek.slice(0, REQUIRED - selected.length));

    let status: DailyQuizEligibilityStatus = 'READY';
    if (mock?.status === 'published') status = 'ALREADY_PUBLISHED';
    else if (mock) status = 'DRAFT_EXISTS';
    else if (total < REQUIRED) status = 'SHORTAGE_BLOCKED';

    return {
      date: dateStr,
      weekStartDate: weekStart,
      weekEndDate: weekEnd,
      status,
      requiredCount: REQUIRED,
      totalEligibleCount: total,
      sameDayCount: sameDay.length,
      sameWeekCount: sameWeek.length,
      shortageCount: Math.max(0, REQUIRED - total),
      questions: selected,
      existingMockTestId: mock?.id ?? null,
      existingMockStatus: mock?.status ?? null,
    };
  }

  /**
   * D6: the platform template — the existing one (must be CA10), or a new one on SSC CGL's real cycle + pattern.
   * Returns the id, or an error code. Nothing is written when the anchor is incomplete.
   */
  static async resolveTemplate(db: Sb): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
    const existing = await readOne<{ id: string; mock_kind: string | null }>(
      'mock_templates',
      db.from('mock_templates').select('id, mock_kind').eq('slug', CA_QUIZ_TEMPLATE_SLUG).maybeSingle(),
    );
    if (existing) {
      return existing.mock_kind === CA_QUIZ_MOCK_KIND
        ? { ok: true, id: existing.id }
        : { ok: false, error: `TEMPLATE_KIND_WRONG: the template "${CA_QUIZ_TEMPLATE_SLUG}" is not ${CA_QUIZ_MOCK_KIND}; nothing was written.` };
    }
    const exam = await readOne<{ id: string }>('exams', db.from('exams').select('id').eq('slug', CA_QUIZ_ANCHOR_EXAM_SLUG).maybeSingle());
    if (!exam) return { ok: false, error: `CONFIG_MISSING: anchor exam "${CA_QUIZ_ANCHOR_EXAM_SLUG}" not found; nothing was written.` };
    const cycle = await readOne<{ id: string }>(
      'exam_cycles',
      db.from('exam_cycles').select('id').eq('exam_id', exam.id).neq('status', 'archived').order('cycle_year', { ascending: false }).order('id').limit(1).maybeSingle(),
    );
    if (!cycle) return { ok: false, error: 'CONFIG_MISSING: the anchor exam has no cycle; nothing was written.' };
    const pattern = await readOne<{ id: string }>(
      'exam_patterns',
      db.from('exam_patterns').select('id').eq('exam_cycle_id', cycle.id).eq('is_active', true).order('created_at').order('id').limit(1).maybeSingle(),
    );
    if (!pattern) return { ok: false, error: 'CONFIG_MISSING: the anchor cycle has no active pattern; nothing was written.' };

    const { data: created, error } = await db
      .from("mock_templates")
      .insert({
        exam_id: exam.id,
        exam_cycle_id: cycle.id,
        pattern_id: pattern.id,
        title: 'Current Affairs Daily Quiz Template',
        slug: CA_QUIZ_TEMPLATE_SLUG,
        test_type: 'daily',
        description: JSON.stringify({ isPlatformDailyQuiz: true, questionCount: REQUIRED, durationMinutes: 10, totalMarks: 20 }),
        is_free: true,
        is_active: true,
        mock_kind: CA_QUIZ_MOCK_KIND,
      })
      .select('id')
      .single();
    if (error || !created) {
      // a parallel Generate created it first: read it again (it must be CA10)
      if (codeOf(error) === '23505') return this.resolveTemplate(db);
      return { ok: false, error: `TEMPLATE_CREATION_FAILED${codeOf(error) ? ` (${codeOf(error)})` : ''}` };
    }
    return { ok: true, id: created.id };
  }

  private static async audit(db: Sb, actor: Actor, action: string, mockTestId: string | null, value: Record<string, unknown>, fn: string): Promise<void> {
    const { error } = await db.from('admin_audit_logs').insert({
      actor_id: actor.userId,
      actor_email: actor.userEmail || 'unknown',
      action_type: action,
      target_entity: 'mock_tests',
      target_id: mockTestId,
      old_value: null,
      new_value: value,
      reason: null,
    });
    if (error) reportWriteFailure({ fn, table: 'admin_audit_logs', op: 'insert', code: errorCode(error), ids: { mockTestId: mockTestId ?? undefined } });
  }

  /** Generates (or regenerates, while a draft) the Daily 10Q mock of `dateStr`: exactly 10, else SHORTAGE_BLOCKED. */
  static async generateDailyQuiz(dateStr: string, actor?: Actor, sb?: Sb, now: Date = new Date()): Promise<DailyQuizGenerationResult> {
    // the route passes the actor it already guarded; without one the guard runs here (as before CA-8.4)
    let who: Actor | null = actor?.userId ? actor : null;
    if (!who) {
      const auth = await guardAdminAction({ permission: "current_affairs.edit" });
      if (!auth.ok || !auth.userId) return { success: false, error: 'UNAUTHORIZED: Admin or staff privileges required.' };
      who = { userId: auth.userId, userEmail: auth.userEmail };
    }
    const db: Sb = sb ?? createAdminServerSupabaseClient();
    const slug = `ca-daily-${dateStr}`;
    const title = `Current Affairs Daily Quiz — ${this.formatDisplayDate(dateStr)}`;

    const report = await this.calculateEligibility(dateStr, db, now);
    if (report.status === 'READ_FAILED') return { success: false, error: report.readError || 'READ_FAILED' };
    if (report.status === 'ALREADY_PUBLISHED') {
      return { success: true, isExisting: true, mockTestId: report.existingMockTestId || undefined, slug, title, totalQuestions: REQUIRED, status: 'published' };
    }
    if (report.totalEligibleCount < REQUIRED || report.questions.length < REQUIRED) {
      return {
        success: false,
        error: `SHORTAGE_BLOCKED: Exactly 10 eligible questions required. Found ${report.totalEligibleCount} (${report.sameDayCount} same-day, ${report.sameWeekCount} same-week backfill). Shortage: ${report.shortageCount}.`,
        shortageReport: report,
      };
    }
    const selected = report.questions.slice(0, REQUIRED);

    try {
      const tpl = await this.resolveTemplate(db);
      if (!tpl.ok) return { success: false, error: tpl.error };

      const subject = await readOne<{ id: string }>('subjects', db.from('subjects').select('id').eq('slug', 'general-awareness').maybeSingle());
      if (!subject) return { success: false, error: 'CONFIG_MISSING: subject "general-awareness" not found; nothing was written.' };
      // mock_sections.subject_id references a SUBJECT node (migration 075): the subject row must be one, else nothing is written
      const node = await readOne<{ id: string }>('canonical_taxonomy_nodes', db.from('canonical_taxonomy_nodes').select('id').eq('id', subject.id).eq('node_type', 'SUBJECT').maybeSingle());
      if (!node) return { success: false, error: 'CONFIG_MISSING: subject "general-awareness" is not a SUBJECT node; nothing was written.' };

      let mockTestId = report.existingMockTestId || null;
      if (!mockTestId) {
        const { data: created, error } = await db
          .from('mock_tests')
          .insert({
            template_id: tpl.id,
            title,
            slug,
            status: 'draft',
            duration_minutes: 10,
            total_questions: REQUIRED,
            total_marks: 20.0,
            is_free: true,
            is_dynamic: false,
            lifecycle_status: 'GENERATED',
            generation_metadata: { source: 'CURRENT_AFFAIRS_DAILY', date: dateStr, sameDayCount: report.sameDayCount, sameWeekCount: report.sameWeekCount },
          })
          .select('id')
          .single();
        if (error || !created) return { success: false, error: `MOCK_TEST_CREATION_FAILED${codeOf(error) ? ` (${codeOf(error)})` : ''}` };
        mockTestId = created.id as string;
      }

      const delQ = await db.from('mock_questions').delete().eq('mock_test_id', mockTestId);
      if (delQ.error) return { success: false, error: `MOCK_QUESTIONS_CLEAR_FAILED (${codeOf(delQ.error) ?? 'unknown'})` };
      const delS = await db.from('mock_sections').delete().eq('mock_test_id', mockTestId);
      if (delS.error) return { success: false, error: `MOCK_SECTIONS_CLEAR_FAILED (${codeOf(delS.error) ?? 'unknown'})` };

      const { data: section, error: secErr } = await db
        .from('mock_sections')
        .insert({ mock_test_id: mockTestId, subject_id: subject.id, section_name: 'Current Affairs', section_order: 1, num_questions: REQUIRED, marks_per_question: 2.0, negative_mark: 0.5, duration_minutes: 10 })
        .select('id')
        .single();
      if (secErr || !section) return { success: false, error: `MOCK_SECTION_CREATION_FAILED${codeOf(secErr) ? ` (${codeOf(secErr)})` : ''}` };

      const { error: mqErr } = await db.from('mock_questions').insert(
        selected.map((q, idx) => ({ mock_test_id: mockTestId, mock_section_id: section.id, question_version_id: q.questionVersionId, question_order: idx + 1, marks: 2.0, negative_mark: 0.5 })),
      );
      if (mqErr) return { success: false, error: `MOCK_QUESTIONS_INSERTION_FAILED${codeOf(mqErr) ? ` (${codeOf(mqErr)})` : ''}` };

      await this.audit(db, who, 'GENERATE_CA_DAILY_QUIZ', mockTestId, { date: dateStr, slug, totalQuestions: REQUIRED }, 'CurrentAffairsDailyQuizService.generate');
      return { success: true, mockTestId, slug, title, totalQuestions: REQUIRED, status: 'draft' };
    } catch (e) {
      if (e instanceof CaQuizReadError) return { success: false, error: e.message };
      return { success: false, error: 'QUIZ_GENERATION_FAILED' };
    }
  }

  /** Publishes the Daily 10Q of `dateStr` after re-checking 10 questions and eligibility. */
  static async publishDailyQuiz(dateStr: string, actor?: Actor, sb?: Sb, now: Date = new Date()): Promise<{ success: boolean; mockTestId?: string; error?: string }> {
    let who: Actor | null = actor?.userId ? actor : null;
    if (!who) {
      const auth = await guardAdminAction({ permission: "current_affairs.publish" });
      if (!auth.ok || !auth.userId) return { success: false, error: 'UNAUTHORIZED: Admin or staff privileges required.' };
      who = { userId: auth.userId, userEmail: auth.userEmail };
    }
    const db: Sb = sb ?? createAdminServerSupabaseClient();
    const slug = `ca-daily-${dateStr}`;
    try {
      const mockTest = await readOne<{ id: string; status: string }>('mock_tests', db.from('mock_tests').select('id, status').eq('slug', slug).maybeSingle());
      if (!mockTest) return { success: false, error: `MOCK_NOT_FOUND: No quiz generated for date "${dateStr}".` };

      const { count, error: countErr } = await db.from('mock_questions').select('id', { count: 'exact', head: true }).eq('mock_test_id', mockTest.id);
      if (countErr) return { success: false, error: `READ_FAILED: mock_questions${codeOf(countErr) ? ` (${codeOf(countErr)})` : ''}` };
      if (count !== REQUIRED) return { success: false, error: `INVALID_QUESTION_COUNT: Daily quiz requires exactly 10 questions (current: ${count ?? 0}).` };

      const report = await this.calculateEligibility(dateStr, db, now);
      if (report.status === 'READ_FAILED') return { success: false, error: report.readError || 'READ_FAILED' };
      if (report.totalEligibleCount < REQUIRED) {
        return { success: false, error: 'ELIGIBILITY_CHECK_FAILED: Mapped articles or questions are no longer fully published/eligible.' };
      }

      const at = now.toISOString();
      const { error: pubErr } = await db
        .from('mock_tests')
        .update({ status: 'published', published_at: at, lifecycle_status: 'PUBLISHED', updated_at: at })
        .eq('id', mockTest.id);
      if (pubErr) return { success: false, error: `PUBLICATION_FAILED${codeOf(pubErr) ? ` (${codeOf(pubErr)})` : ''}` };

      await this.audit(db, who, 'PUBLISH_CA_DAILY_QUIZ', mockTest.id, { date: dateStr, slug, publishedAt: at }, 'CurrentAffairsDailyQuizService.publish');
      return { success: true, mockTestId: mockTest.id };
    } catch (e) {
      if (e instanceof CaQuizReadError) return { success: false, error: e.message };
      return { success: false, error: 'PUBLICATION_FAILED' };
    }
  }

  /** "DD Mon YYYY" (e.g. "01 Oct 2026"). */
  static formatDisplayDate(dateStr: string): string {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const parts = dateStr.split('-');
    if (parts.length !== 3) return dateStr;
    const m = parseInt(parts[1], 10) - 1;
    return `${parts[2]} ${months[m] || parts[1]} ${parts[0]}`;
  }
}
