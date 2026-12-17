/**
 * COURAGE LIBRARY — QUESTION TAXONOMY RESOLVER
 * Phase QF-1: Question Factory Core
 *
 * The ONE module through which all Question Factory code resolves topics,
 * subtopics, subjects and exams (decision D2).
 *
 * INVARIANTS:
 * - Strictly read-only: this module never inserts, updates or deletes anything.
 *   Taxonomy and exam structure belong to curriculum management / Exam Onboarding.
 * - Fail closed: any lookup error throws; callers treat a throw as a gate failure.
 */

import { normalizeTaxonomyName } from '@/lib/taxonomy/normalize';
import { examRefKey, matchExamRef } from '@/lib/questions/exam-ref';
import { pluralFreeName } from '@/lib/taxonomy/plural';

export interface ResolvedTopic {
  id: string;
  name: string;
  slug: string;
  description: string;
  subjectId: string;
  subjectName: string;
  subjectDescription: string;
}

export interface ResolvedSubtopic {
  id: string;
  name: string;
  description: string;
}

export interface ResolvedExam {
  id: string;
  slug: string;
  title: string;
}

export interface TaxonomyResolution {
  ok: boolean;
  errors: string[];
  topic: ResolvedTopic | null;
  subtopic: ResolvedSubtopic | null;
  exam: ResolvedExam | null;
}

export interface TaxonomyTargetInput {
  topicId: string;
  subtopicId?: string | null;
  examId?: string | null;
}

type SupabaseLike = any;

function lookupError(what: string, err: { message?: string } | null | undefined): Error {
  return new Error(`${what} lookup failed: ${err?.message || 'unknown error'}`);
}

/** an exams row with its category's internal flag (EXAM-QUESTION-LINK-1) */
interface ExamRowWithCategory {
  id: string;
  title: string;
  slug: string;
  is_active: boolean | null;
  exam_categories?: { is_internal?: boolean | null } | Array<{ is_internal?: boolean | null }> | null;
}
/** an internal (QA) exam never takes real questions */
export function isInternalExamRow(e: ExamRowWithCategory): boolean {
  const cat = Array.isArray(e.exam_categories) ? e.exam_categories[0] : e.exam_categories;
  return cat?.is_internal === true;
}

export class QuestionTaxonomyResolver {
  constructor(private readonly supabase: SupabaseLike) {}

  /** Verifies topic (active), subtopic ∈ topic (active) and exam (active). Throws on lookup error. */
  async resolveTarget(target: TaxonomyTargetInput): Promise<TaxonomyResolution> {
    const errors: string[] = [];
    const topic = await this.getTopicById(target.topicId);
    if (!topic) errors.push(`Topic "${target.topicId}" was not found or is inactive.`);

    let subtopic: ResolvedSubtopic | null = null;
    if (target.subtopicId) {
      const { data, error } = await this.supabase
        .from('subtopics')
        .select('id, name, description, topic_id, is_active')
        .eq('id', target.subtopicId)
        .maybeSingle();
      if (error) throw lookupError('Subtopic', error);
      if (!data || data.is_active === false) {
        errors.push(`Subtopic "${target.subtopicId}" was not found or is inactive.`);
      } else if (data.topic_id !== target.topicId) {
        errors.push(`Subtopic "${data.name}" does not belong to the target topic.`);
      } else {
        subtopic = { id: data.id, name: data.name, description: data.description || '' };
      }
    }

    // EXAM-QUESTION-LINK-1 (decision #91): every question belongs to exactly ONE exam — the target exam is REQUIRED
    // (active or draft; never an internal / QA exam). fn_import_question_drafts re-checks it inside the transaction.
    let exam: ResolvedExam | null = null;
    if (!target.examId) {
      errors.push('Every question needs its exam: choose the exam this question is written for.');
    } else {
      exam = await this.getTargetExamById(target.examId);
      if (!exam) errors.push(`Exam "${target.examId}" was not found (or is an internal exam).`);
    }

    return { ok: errors.length === 0, errors, topic, subtopic, exam };
  }

  async getTopicById(topicId: string): Promise<ResolvedTopic | null> {
    const { data, error } = await this.supabase
      .from('topics')
      .select('id, name, slug, description, is_active, subject_id, subjects:canonical_taxonomy_nodes!topics_subject_id_node_fkey(id, name, is_active)')
      .eq('id', topicId)
      .maybeSingle();
    if (error) throw lookupError('Topic', error);
    if (!data || data.is_active === false) return null;
    const subject = Array.isArray(data.subjects) ? data.subjects[0] : data.subjects;
    return {
      id: data.id,
      name: data.name,
      slug: data.slug,
      description: data.description || '',
      subjectId: data.subject_id,
      subjectName: subject?.name || '',
      subjectDescription: '',
    };
  }

  /** EXAM-QUESTION-LINK-1: the exam a question is written for — active OR draft; an internal (QA) exam is refused. */
  async getTargetExamById(examId: string): Promise<ResolvedExam | null> {
    const { data, error } = await this.supabase
      .from('exams')
      .select('id, slug, title, is_active, exam_categories!exams_category_id_fkey(is_internal)')
      .eq('id', examId)
      .maybeSingle();
    if (error) throw lookupError('Exam', error);
    if (!data || isInternalExamRow(data)) return null;
    return { id: data.id, slug: data.slug, title: data.title };
  }

  /** EXAM-QUESTION-LINK-1: every exam a question may be written for (active and draft; internal exams left out). */
  async listTargetExams(): Promise<Array<{ id: string; title: string; slug: string; isActive: boolean }>> {
    const { data, error } = await this.supabase
      .from('exams')
      .select('id, title, slug, is_active, exam_categories!exams_category_id_fkey(is_internal)')
      .order('title');
    if (error) throw lookupError('Exam', error);
    return (data || []).filter((e: ExamRowWithCategory) => !isInternalExamRow(e)).map((e: ExamRowWithCategory) => ({ id: e.id, title: e.title, slug: e.slug, isActive: e.is_active !== false }));
  }

  /** Resolves an exam slug (case-insensitive) to an active exam id, or null. */
  /**
   * Gate 4 (past-paper provenance) only: the exam a PYQ came from must EXIST — active or not (architect ruling B,
   * 2026-10-27), exactly like fn_import_question_drafts, which checks the exam row and the year. Visibility is a separate
   * rule: an inactive exam stays hidden from students, and the importer maps no exam (target exams still go through
   * resolveTarget / getTargetExamById: active OR draft, never internal — EXAM-QUESTION-LINK-1).
   */
  async resolveExamSlug(slug: string): Promise<string | null> {
    const normalized = String(slug || '').trim().toLowerCase();
    if (!normalized) return null;
    const { data, error } = await this.supabase
      .from('exams')
      .select('id, slug')
      .eq('slug', normalized)
      .maybeSingle();
    if (error) throw lookupError('Exam slug', error);
    return data ? data.id : null;
  }

  /**
   * IMPORTER-FIXPACK (F3, F17): the exam a past paper came from, from what a person or an AI wrote — slug or display name,
   * any case, spaces / hyphens / underscores alike (lib/questions/exam-ref.ts, the one shared rule). Any EXISTING exam, as
   * Gate 4 requires (active or not). Exactly one exam or null. Throws on a lookup error (fail closed).
   */
  async resolvePastPaperExam(ref: string): Promise<ResolvedExam | null> {
    if (!examRefKey(ref)) return null;
    const { data, error } = await this.supabase.from('exams').select('id, slug, title');
    if (error) throw lookupError('Past-paper exam', error);
    if (!Array.isArray(data)) throw new Error('Past-paper exam lookup failed: unexpected response');
    const hit = matchExamRef(ref, data as ResolvedExam[]);
    return hit ? { id: hit.id, slug: hit.slug, title: hit.title } : null;
  }

  /**
   * QUESTION-EDIT-FIX: the slug of a past paper's exam from what the Bank form sends (the exam's TITLE, or already a slug).
   * IMPORTER-FIXPACK (F17): the same rule as the bulk importer (resolvePastPaperExam). No exam, or more than one: the text
   * comes back unchanged and Gate 4 refuses it.
   */
  async pastPaperExamSlug(ref: string): Promise<string> {
    const text = String(ref || '').trim();
    if (!text) return text;
    const exam = await this.resolvePastPaperExam(text);
    return exam ? exam.slug : text;
  }

  /**
   * CSV resolution by human references. Never creates anything: an unknown
   * subject/topic/exam yields an explicit error message instead.
   */
  async resolveByReferences(refs: {
    subject?: string | null;
    topic: string;
    subtopic?: string | null;
    exam?: string | null;
  }): Promise<{ target: TaxonomyTargetInput | null; error: string | null }> {
    const topicRef = String(refs.topic || '').trim();
    if (!topicRef) return { target: null, error: 'Topic is required.' };

    let subjectId: string | null = null;
    const subjectRef = String(refs.subject || '').trim();
    if (subjectRef) {
      const { data, error } = await this.supabase
        .from('subjects')
        .select('id, name, slug, is_active')
        .eq('is_active', true);
      if (error) throw lookupError('Subject', error);
      const lower = subjectRef.toLowerCase();
      const match = (data || []).find(
        (s: { id: string; name: string; slug: string }) =>
          s.id === subjectRef || s.slug.toLowerCase() === lower || s.name.toLowerCase() === lower
      );
      if (!match) {
        return { target: null, error: `Subject '${subjectRef}' not found — create it via curriculum/onboarding first.` };
      }
      subjectId = match.id;
    }

    let topicQuery = this.supabase.from('topics').select('id, name, slug, subject_id, is_active').eq('is_active', true);
    if (subjectId) topicQuery = topicQuery.eq('subject_id', subjectId);
    const { data: topics, error: topicErr } = await topicQuery;
    if (topicErr) throw lookupError('Topic', topicErr);
    const topicLower = topicRef.toLowerCase();
    let topicMatches = (topics || []).filter(
      (t: { id: string; name: string; slug: string }) =>
        t.id === topicRef || t.slug.toLowerCase() === topicLower || t.name.toLowerCase() === topicLower
    );
    if (topicMatches.length === 0) topicMatches = await this.topicsByOtherName(topicRef, topics || []);
    if (topicMatches.length === 0) {
      return { target: null, error: `Topic '${topicRef}' not found — create it via curriculum/onboarding first.` };
    }
    if (topicMatches.length > 1) {
      return { target: null, error: `Topic '${topicRef}' is ambiguous across subjects — specify the subject.` };
    }
    const topicId = topicMatches[0].id as string;

    let subtopicId: string | null = null;
    const subtopicRef = String(refs.subtopic || '').trim();
    if (subtopicRef) {
      const { data, error } = await this.supabase
        .from('subtopics')
        .select('id, name, slug, is_active')
        .eq('topic_id', topicId)
        .eq('is_active', true);
      if (error) throw lookupError('Subtopic', error);
      const lower = subtopicRef.toLowerCase();
      const match = (data || []).find(
        (s: { id: string; name: string; slug: string }) =>
          s.id === subtopicRef || s.slug.toLowerCase() === lower || s.name.toLowerCase() === lower
      );
      if (!match) {
        return { target: null, error: `Subtopic '${subtopicRef}' not found under topic '${topicRef}' — create it via curriculum/onboarding first.` };
      }
      subtopicId = match.id;
    }

    // EXAM-QUESTION-LINK-1: every row names its exam (active or draft; never an internal / QA exam) — no exam, no import.
    const examRef = String(refs.exam || '').trim();
    if (!examRef) return { target: null, error: 'Every question needs its exam: fill the exam column (id, slug or title).' };
    const exams = await this.listTargetExams();
    const lower = examRef.toLowerCase();
    const match = exams.find((e) => e.id === examRef || e.slug.toLowerCase() === lower || e.title.toLowerCase() === lower);
    if (!match) return { target: null, error: `Exam '${examRef}' not found — create it via Exam Onboarding first.` };
    const examId: string = match.id;

    return { target: { topicId, subtopicId, examId }, error: null };
  }

  /**
   * IMPORTER-POLISH-A: no exact match → the master tree's own name rule (normalizeTaxonomyName = SQL fn_taxonomy_normalize:
   * case, punctuation and "&" = "and") on the topics' names and aliases. Only among the ACTIVE topics already read for the
   * section; two different topics stay ambiguous (the caller refuses), nothing is guessed. The browser's matchTopic
   * (lib/admin/bulk-check.ts) is the same rule.
   */
  private async topicsByOtherName<T extends { id: string; name: string }>(ref: string, topics: T[]): Promise<T[]> {
    const wanted = normalizeTaxonomyName(ref);
    if (!wanted) return [];
    const { data, error } = await this.supabase.from('taxonomy_node_aliases').select('node_id').eq('normalized_alias', wanted).limit(1000);
    if (error) throw lookupError('Topic alias', error);
    const aliased = new Set((data || []).map((a: { node_id: string }) => a.node_id));
    const hits = topics.filter((t) => aliased.has(t.id) || normalizeTaxonomyName(t.name) === wanted);
    if (hits.length > 0) return hits;
    return this.topicsByPluralFreeName(ref, topics);
  }

  /**
   * IMPORTER-FIXPACK (F6): still nothing → the same names and other names without plural endings (lib/taxonomy/plural.ts),
   * among the same ACTIVE topics of the section. The browser's matchTopic (lib/admin/bulk-check.ts) is the same rule.
   */
  private async topicsByPluralFreeName<T extends { id: string; name: string }>(ref: string, topics: T[]): Promise<T[]> {
    const wanted = pluralFreeName(ref);
    if (!wanted || topics.length === 0) return [];
    const { data, error } = await this.supabase
      .from('taxonomy_node_aliases')
      .select('node_id, normalized_alias')
      .in('node_id', topics.map((t) => t.id))
      .limit(5000);
    if (error) throw lookupError('Topic alias', error);
    // like topicsByOtherName: no list = no other names (this step only ADDS a match; without one the row is refused as before)
    const aliased = new Set((Array.isArray(data) ? data : []).filter((a: { normalized_alias: string }) => pluralFreeName(a.normalized_alias) === wanted).map((a: { node_id: string }) => a.node_id));
    return topics.filter((t) => aliased.has(t.id) || pluralFreeName(t.name) === wanted);
  }

  /** Resolves a pattern_section id to its subject id (legacy CSV column). Read-only. */
  async resolvePatternSectionSubject(patternSectionId: string): Promise<string | null> {
    const { data, error } = await this.supabase
      .from('pattern_sections')
      .select('id, subject_id')
      .eq('id', patternSectionId)
      .maybeSingle();
    if (error) throw lookupError('Pattern section', error);
    return data?.subject_id ?? null;
  }

  /** Lists active subjects → topics → subtopics for the admin Generate tab. */
  async listTaxonomyTree(): Promise<{
    subjects: Array<{ id: string; name: string }>;
    topics: Array<{ id: string; name: string; subjectId: string }>;
    subtopics: Array<{ id: string; name: string; topicId: string }>;
    exams: Array<{ id: string; title: string; slug: string }>;
  }> {
    const [s, t, st, e] = await Promise.all([
      this.supabase.from('subjects').select('id, name').eq('is_active', true).order('name'),
      this.supabase.from('topics').select('id, name, subject_id').eq('is_active', true).order('name'),
      this.supabase.from('subtopics').select('id, name, topic_id').eq('is_active', true).order('name'),
      this.listTargetExams(), // EXAM-QUESTION-LINK-1: draft exams too (a bank is built before go-live); no internal exam
    ]);
    for (const [label, res] of [['Subject', s], ['Topic', t], ['Subtopic', st]] as const) {
      if (res.error) throw lookupError(label, res.error);
    }
    return {
      subjects: (s.data || []).map((r: { id: string; name: string }) => ({ id: r.id, name: r.name })),
      topics: (t.data || []).map((r: { id: string; name: string; subject_id: string }) => ({ id: r.id, name: r.name, subjectId: r.subject_id })),
      subtopics: (st.data || []).map((r: { id: string; name: string; topic_id: string }) => ({ id: r.id, name: r.name, topicId: r.topic_id })),
      // a draft exam is shown as "<title> (Draft)" so the author sees it is not live yet
      exams: e.map((r) => ({ id: r.id, title: r.isActive ? r.title : `${r.title} (Draft)`, slug: r.slug })),
    };
  }
}
