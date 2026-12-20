/**
 * COURAGE LIBRARY — EXAM-BY-EXAM SYLLABUS (EXAM-INTAKE-1 E2, server-only)
 *
 * Screens 2–4 of the owner's mockup v4: one exam (its cycle + tier = an EXISTING pattern), add a subject (one paste),
 * review. Database layer = migration 154 (fn_syllabus_exam_draft_open / _intake_create / _summary / _set_outline_action /
 * _intake_import, fn_taxonomy_node_used_by) + the v3 decide / bulk / undo / discard functions, reused unchanged.
 *
 * INVARIANTS (owner, 2026-12-04):
 * - NO new place to enter or store exam data: exam, cycles, tiers and the pattern are READ from exams / exam_cycles /
 *   exam_patterns / pattern_sections (edited in Exams and Mock Tests › Patterns); the subject list is the pattern's
 *   sections; the draft's paper carries the pattern's NAME only (owner decision 2 — no copy of the numbers).
 * - ADMIN ONLY (decisions write the master tree): the canonical admin guard, then the service-role client; the 154
 *   functions are INVOKER + service_role only and re-check every rule.
 * - Nothing is created silently: every write is one audited RPC.
 */
import "server-only";
import { guardAdminAction } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import type { AppSupabaseClient } from "@/lib/supabase/types";
import type { Json } from "@/types/database";
import { extractJson } from "@/lib/prompts/paste-extract";
import { pageAll } from "@/lib/supabase/page-all";
import { QA_RUN_SLUG_LIKE } from "@/lib/qa/fixtures";
import { matchIntake, type MatchCandidate } from "@/lib/syllabus/tree-matcher";
import { mapIntakeDbError } from "@/services/syllabus/intake.service";
import { checkSubjectPaste, isHindiLanguageSubject, needsHindiNames, tierSlugOf, type SubjectPasteError, type SubjectPasteItem } from "@/lib/syllabus/exam-intake-contract";
import { patternSums, sectionChoiceLabels, subjectRow, type SubjectRow, type ReviewItemInput } from "@/lib/syllabus/exam-intake-view";

export type ExamIntakeResult<T> = { success: true; data: T } | { success: false; code: string; error: string; errors?: SubjectPasteError[] };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);
const fail = <T>(code: string, error: string, errors?: SubjectPasteError[]): ExamIntakeResult<T> => ({ success: false, code, error, ...(errors ? { errors } : {}) });
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

interface Ctx {
  userId: string | null;
  userEmail: string;
  db: AppSupabaseClient;
}

async function ctx(): Promise<Ctx | null> {
  const auth = await guardAdminAction({ permission: "syllabus.intake" });
  if (!auth.ok) return null;
  return { userId: auth.userId || null, userEmail: auth.userEmail || "unknown", db: createAdminServerSupabaseClient() };
}

// ---------------------------------------------------------------- views

export interface PatternOption {
  id: string;
  cycleId: string;
  cycleYear: number;
  name: string;
  tierName: string | null;
  tierSlug: string | null;
  isActive: boolean;
}

export interface PatternView extends PatternOption {
  totalQuestions: number | null;
  totalMarks: number | null;
  durationMinutes: number | null;
  negativeMarkingType: string | null;
  negativeMarkValue: number | null;
  sections: { order: number; name: string; questions: number | null; marks: number | null; marksPerQuestion: number | null; choiceGroup: string | null; subjectId: string; subjectName: string; subjectSlug: string | null }[];
}

export interface ExamScreen {
  exam: { id: string; slug: string; title: string; isActive: boolean };
  patterns: PatternOption[];
  cyclesWithoutPattern: { id: string; year: number }[];
  selected: null | {
    pattern: PatternView;
    stages: string[];
    sums: { questions: number; marks: number; questionsOk: boolean; marksOk: boolean };
    draft: { id: string; versionNumber: number; paperNodeId: string | null } | null;
    /** an older DRAFT of the same exam / cycle / tier that is NOT an exam-by-exam draft (must be archived first) */
    blockingDraft: { id: string; versionNumber: number } | null;
    published: { id: string; versionNumber: number } | null;
    subjects: SubjectRow[];
  };
  history: { id: string; versionNumber: number; status: string; tier: string | null; cycleYear: number | null; examIntake: boolean; createdAt: string }[];
  oldIntakes: { id: string; status: string; contractVersion: number; createdAt: string }[];
}

export interface AddScreen {
  exam: { id: string; slug: string; title: string };
  pattern: PatternOption;
  subject: { id: string; name: string; slug: string | null; questions: number | null; needsHindi: boolean };
  preferred: { topic: string; subtopics: string[] }[];
  openReviewId: string | null;
  inDraft: boolean;
  blockingDraft: { id: string; versionNumber: number } | null;
}

export interface ReviewItemView extends ReviewItemInput {
  key: string;
  position: number;
  path: string[];
  nameHi: string | null;
  candidates: (MatchCandidate & { path: string[] })[];
  matchedPath: string[] | null;
  decisionPath: string[] | null;
  masterOutline: string[] | null;
  usedBy: { examTitle: string; status: string; via: string }[];
  origin: string | null;
  uncertain: boolean;
  uncertainReason: string | null;
}

export interface ReviewScreen {
  session: { id: string; status: string; createdAt: string; basedOn: string | null };
  exam: { id: string; slug: string; title: string };
  patternId: string | null;
  subject: { id: string; name: string };
  summary: { items: number; reused: number; newToMaster: number; close: number; ignored: number; undecided: number; sharedOutlineChanges: number; sharedOutlineOpen: number; outlineLines: number };
  items: ReviewItemView[];
  lastBatch: { id: string; action: string; count: number; createdNodes: number } | null;
}

// ---------------------------------------------------------------- helpers

async function loadPatterns(db: AppSupabaseClient, examId: string) {
  const cycles = await db.from("exam_cycles").select("id, cycle_year").eq("exam_id", examId).order("cycle_year", { ascending: false });
  if (cycles.error) return null;
  const ids = (cycles.data || []).map((c) => c.id);
  const pats = ids.length
    ? await db
        .from("exam_patterns")
        .select("id, exam_cycle_id, name, tier_name, is_active, total_questions, total_marks, duration_minutes, negative_marking_type, negative_mark_value, created_at")
        .in("exam_cycle_id", ids)
    : { data: [], error: null };
  if (pats.error) return null;
  const yearOf = new Map((cycles.data || []).map((c) => [c.id, c.cycle_year]));
  const options: (PatternOption & { raw: NonNullable<typeof pats.data>[number] })[] = (pats.data || [])
    .map((p) => ({ id: p.id, cycleId: p.exam_cycle_id, cycleYear: yearOf.get(p.exam_cycle_id) ?? 0, name: p.name, tierName: p.tier_name, tierSlug: tierSlugOf(p.tier_name), isActive: p.is_active !== false, raw: p }))
    .sort((a, b) => b.cycleYear - a.cycleYear || String(a.tierName ?? "").localeCompare(String(b.tierName ?? "")));
  const withPattern = new Set(options.map((o) => o.cycleId));
  return { options, cyclesWithoutPattern: (cycles.data || []).filter((c) => !withPattern.has(c.id)).map((c) => ({ id: c.id, year: c.cycle_year })) };
}

async function patternView(db: AppSupabaseClient, o: PatternOption & { raw: Record<string, unknown> }): Promise<PatternView | null> {
  const secs = await db.from("pattern_sections").select("section_order, section_name, num_questions, marks_per_question, subject_id, choice_group").eq("pattern_id", o.id).order("section_order");
  if (secs.error) return null;
  const sids = [...new Set((secs.data || []).map((s) => s.subject_id))];
  const subs = sids.length ? await db.from("canonical_taxonomy_nodes").select("id, name, slug").in("id", sids) : { data: [], error: null };
  if (subs.error) return null;
  const sub = new Map((subs.data || []).map((s) => [s.id, s]));
  const r = o.raw;
  return {
    ...o,
    totalQuestions: num(r.total_questions),
    totalMarks: num(r.total_marks),
    durationMinutes: num(r.duration_minutes),
    negativeMarkingType: typeof r.negative_marking_type === "string" ? r.negative_marking_type : null,
    negativeMarkValue: num(r.negative_mark_value),
    sections: (secs.data || []).map((s) => {
      const q = num(s.num_questions);
      const mpq = num(s.marks_per_question);
      return { order: s.section_order, name: s.section_name, questions: q, marks: q !== null && mpq !== null ? Math.round(q * mpq * 100) / 100 : null, marksPerQuestion: mpq, choiceGroup: s.choice_group ?? null, subjectId: s.subject_id, subjectName: sub.get(s.subject_id)?.name ?? s.section_name, subjectSlug: sub.get(s.subject_id)?.slug ?? null };
    }),
  };
}

async function hindiBlocked(db: AppSupabaseClient, subjects: { id: string; name: string; slug: string | null }[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const s of subjects) {
    // only a Hindi-LANGUAGE subject is checked (owner decision 4); others never read their topics here.
    // HINDI-EMPTY-SUBJECT: an empty Hindi subject is open (no topics → not blocked); the paste check needs the names.
    if (!isHindiLanguageSubject(s)) continue;
    const t = await db.from("canonical_taxonomy_nodes").select("name_hi").eq("parent_id", s.id).eq("node_type", "TOPIC").eq("is_active", true);
    if (t.error || needsHindiNames(s, (t.data || []).map((x) => ({ nameHi: x.name_hi })))) out.add(s.id);
  }
  return out;
}

async function versionsFor(db: AppSupabaseClient, examId: string, cycleId: string, tier: string | null) {
  let q = db.from("exam_syllabus_versions").select("id, version_number, status, metadata, tier, exam_cycle_id").eq("exam_id", examId).eq("exam_cycle_id", cycleId).in("status", ["DRAFT", "PUBLISHED"]);
  q = tier === null ? q.is("tier", null) : q.eq("tier", tier);
  return q.order("version_number", { ascending: false });
}

const isExamIntake = (m: unknown) => Object.prototype.hasOwnProperty.call(obj(m), "exam_intake");

function pathOf(id: string | null, nodes: Map<string, { name: string; parent_id: string | null }>): string[] | null {
  if (!id || !nodes.has(id)) return null;
  const out: string[] = [];
  for (let cur: string | null = id, hop = 0; cur && nodes.has(cur) && hop < 8; hop++) {
    const n: { name: string; parent_id: string | null } = nodes.get(cur) as { name: string; parent_id: string | null };
    out.unshift(n.name);
    cur = n.parent_id;
  }
  return out;
}

// ---------------------------------------------------------------- service

export class ExamIntakeService {
  /** Screen 2: one exam — its patterns (cycle + tier), the chosen pattern read-only, the subject checklist, history. */
  static async examScreen(examId: string, patternId: string | null): Promise<ExamIntakeResult<ExamScreen>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    if (!isUuid(examId) || (patternId !== null && !isUuid(patternId))) return fail("NOT_FOUND", "Exam not found.");
    const exam = await c.db.from("exams").select("id, slug, title, is_active").eq("id", examId).maybeSingle();
    if (exam.error) return fail("DB_ERROR", "Could not load the exam.");
    if (!exam.data) return fail("NOT_FOUND", "Exam not found.");
    const pats = await loadPatterns(c.db, examId);
    if (!pats) return fail("DB_ERROR", "Could not load the exam's pattern.");
    const [hist, intakes, cyc] = await Promise.all([
      c.db.from("exam_syllabus_versions").select("id, version_number, status, tier, metadata, exam_cycle_id, created_at").eq("exam_id", examId).order("version_number", { ascending: false }).limit(50),
      c.db.from("syllabus_intake_sessions").select("id, status, contract_version, created_at").eq("exam_id", examId).neq("contract_version", 4).order("created_at", { ascending: false }).limit(20),
      c.db.from("exam_cycles").select("id, cycle_year").eq("exam_id", examId),
    ]);
    if (hist.error || intakes.error || cyc.error) return fail("DB_ERROR", "Could not load the exam's versions.");
    const yearOf = new Map((cyc.data || []).map((x) => [x.id, x.cycle_year]));
    const screen: ExamScreen = {
      exam: { id: exam.data.id, slug: exam.data.slug, title: exam.data.title, isActive: exam.data.is_active !== false },
      patterns: pats.options.map((o) => ({ id: o.id, cycleId: o.cycleId, cycleYear: o.cycleYear, name: o.name, tierName: o.tierName, tierSlug: o.tierSlug, isActive: o.isActive })),
      cyclesWithoutPattern: pats.cyclesWithoutPattern,
      selected: null,
      history: (hist.data || []).map((v) => ({ id: v.id, versionNumber: v.version_number, status: v.status, tier: v.tier, cycleYear: v.exam_cycle_id ? yearOf.get(v.exam_cycle_id) ?? null : null, examIntake: isExamIntake(v.metadata), createdAt: v.created_at })),
      oldIntakes: (intakes.data || []).map((s) => ({ id: s.id, status: s.status, contractVersion: s.contract_version, createdAt: s.created_at })),
    };
    const chosen = pats.options.find((o) => o.id === patternId) ?? pats.options.find((o) => o.isActive) ?? pats.options[0] ?? null;
    if (!chosen) return { success: true, data: screen };
    const pattern = await patternView(c.db, chosen);
    if (!pattern) return fail("DB_ERROR", "Could not load the pattern.");

    const [vers, stages] = await Promise.all([
      versionsFor(c.db, examId, chosen.cycleId, chosen.tierSlug),
      c.db.from("exam_selection_stages").select("name, position, exam_cycle_id").eq("exam_id", examId).eq("status", "PUBLISHED").order("position"),
    ]);
    if (vers.error || stages.error) return fail("DB_ERROR", "Could not load the exam's syllabus.");
    const drafts = (vers.data || []).filter((v) => v.status === "DRAFT");
    const intakeDraft = drafts.find((v) => isExamIntake(v.metadata)) ?? null;
    const blocking = intakeDraft ? null : drafts[0] ?? null;
    const published = (vers.data || []).find((v) => v.status === "PUBLISHED") ?? null;
    const stageRows = (stages.data || []).filter((s) => s.exam_cycle_id === chosen.cycleId);
    const stageList = (stageRows.length ? stageRows : (stages.data || []).filter((s) => s.exam_cycle_id === null)).map((s) => s.name);

    let paperNodeId: string | null = null;
    const sectionsBySubject = new Set<string>();
    const sessionsBySubject = new Map<string, { open: { id: string } | null; last: { id: string } | null }>();
    if (intakeDraft) {
      const [nodes, sess] = await Promise.all([
        c.db.from("exam_syllabus_nodes").select("id, node_kind, metadata, display_order").eq("syllabus_version_id", intakeDraft.id).in("node_kind", ["PAPER", "SECTION"]).order("display_order"),
        c.db.from("syllabus_intake_sessions").select("id, status, subject_node_id, created_at").eq("contract_version", 4).eq("target_version_id", intakeDraft.id).in("status", ["REVIEW", "IMPORTED"]).order("created_at", { ascending: false }),
      ]);
      if (nodes.error || sess.error) return fail("DB_ERROR", "Could not load the draft.");
      paperNodeId = (nodes.data || []).find((n) => n.node_kind === "PAPER")?.id ?? null;
      for (const n of nodes.data || []) if (n.node_kind === "SECTION" && typeof obj(n.metadata).subject_id === "string") sectionsBySubject.add(obj(n.metadata).subject_id as string);
      for (const s of sess.data || []) {
        if (!s.subject_node_id) continue;
        const e = sessionsBySubject.get(s.subject_node_id) ?? { open: null, last: null };
        if (s.status === "REVIEW" && !e.open) e.open = { id: s.id };
        if (s.status === "IMPORTED" && !e.last) e.last = { id: s.id };
        sessionsBySubject.set(s.subject_node_id, e);
      }
    }
    const blocked = await hindiBlocked(c.db, pattern.sections.map((s) => ({ id: s.subjectId, name: s.subjectName, slug: s.subjectSlug })));
    const subjects: SubjectRow[] = [];
    const choiceLabels = sectionChoiceLabels(pattern.sections);
    for (const [i, s] of pattern.sections.entries()) {
      const ses = sessionsBySubject.get(s.subjectId);
      const sumId = ses?.open?.id ?? ses?.last?.id ?? null;
      const sum = sumId ? await c.db.rpc("fn_syllabus_exam_intake_summary", { p_session_id: sumId }) : null;
      const sm = obj(sum?.data);
      subjects.push(
        subjectRow({
          subjectId: s.subjectId,
          name: s.subjectName,
          questions: s.questions,
          needsHindi: blocked.has(s.subjectId),
          inDraft: sectionsBySubject.has(s.subjectId),
          openReview: ses?.open ? { sessionId: ses.open.id, undecided: num(sm.undecided) ?? 0, outlineOpen: num(sm.shared_outline_open) ?? 0 } : null,
          counts: sumId ? { reused: num(sm.reused) ?? 0, newToMaster: num(sm.new_to_master) ?? 0 } : null,
          choiceLabel: choiceLabels[i],
        }),
      );
    }
    // SECTION-CHOICE-GROUP: ONE member per choice group counts (SSC GD: English or Hindi → 80 questions / 160 marks)
    const { questions: qSum, marks: mSum } = patternSums(pattern.sections);
    screen.selected = {
      pattern,
      stages: stageList,
      sums: { questions: qSum, marks: mSum, questionsOk: pattern.totalQuestions !== null && qSum === pattern.totalQuestions, marksOk: pattern.totalMarks !== null && mSum === pattern.totalMarks },
      draft: intakeDraft ? { id: intakeDraft.id, versionNumber: intakeDraft.version_number, paperNodeId } : null,
      blockingDraft: blocking ? { id: blocking.id, versionNumber: blocking.version_number } : null,
      published: published ? { id: published.id, versionNumber: published.version_number } : null,
      subjects,
    };
    return { success: true, data: screen };
  }

  /** Opens (or returns) the exam-by-exam DRAFT of this exam / cycle / tier; its one paper = the pattern's NAME only. */
  static async openDraft(examId: string, patternId: string): Promise<ExamIntakeResult<{ versionId: string; created: boolean }>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    return openDraftWith(c, examId, patternId);
  }

  /** Screen 3: the exam, the pattern, the subject (from the pattern's sections) and the master names under it. */
  static async addScreen(examId: string, patternId: string, subjectId: string): Promise<ExamIntakeResult<AddScreen>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    if (![examId, patternId, subjectId].every(isUuid)) return fail("NOT_FOUND", "Not found.");
    const r = await ExamIntakeService.examScreen(examId, patternId);
    if (!r.success) return r;
    const sel = r.data.selected;
    if (!sel || sel.pattern.id !== patternId) return fail("NOT_FOUND", "This exam has no such pattern.");
    const section = sel.pattern.sections.find((s) => s.subjectId === subjectId);
    if (!section) return fail("NOT_FOUND", "This subject is not in the exam's pattern. Add it in Mock Tests › Patterns first.");
    const row = sel.subjects.find((s) => s.subjectId === subjectId);
    const tree = await pageAll((from, to) =>
      c.db
        .from("canonical_taxonomy_nodes")
        .select("id, parent_id, node_type, name, display_order")
        .eq("root_subject_id", subjectId)
        .eq("is_active", true)
        .eq("is_internal", false)
        .in("node_type", ["TOPIC", "SUBTOPIC"])
        .not("slug", "like", QA_RUN_SLUG_LIKE)
        .order("display_order")
        .order("id")
        .range(from, to),
    );
    if (tree.error) return fail("DB_ERROR", "Could not load the master tree.");
    const topics = (tree.data || []).filter((n) => n.node_type === "TOPIC" && n.parent_id === subjectId);
    const preferred = topics.map((t) => ({ topic: t.name, subtopics: (tree.data || []).filter((n) => n.parent_id === t.id && n.node_type === "SUBTOPIC").map((n) => n.name) }));
    return {
      success: true,
      data: {
        exam: { id: r.data.exam.id, slug: r.data.exam.slug, title: r.data.exam.title },
        pattern: { id: sel.pattern.id, cycleId: sel.pattern.cycleId, cycleYear: sel.pattern.cycleYear, name: sel.pattern.name, tierName: sel.pattern.tierName, tierSlug: sel.pattern.tierSlug, isActive: sel.pattern.isActive },
        subject: { id: subjectId, name: section.subjectName, slug: section.subjectSlug, questions: section.questions, needsHindi: row?.status === "NEEDS_HINDI" },
        preferred,
        openReviewId: row?.openReview?.sessionId ?? null,
        inDraft: row?.status === "ADDED",
        blockingDraft: sel.blockingDraft,
      },
    };
  }

  /**
   * Checks one subject paste, opens the draft if needed, matches the items under the chosen master subject and stores
   * the paste for review (fn_syllabus_exam_intake_create). Nothing touches the master tree or the draft's syllabus yet.
   */
  static async createPaste(input: { examId: string; patternId: string; subjectId: string; json: string }): Promise<ExamIntakeResult<{ sessionId: string }>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    const a = await ExamIntakeService.addScreen(input.examId, input.patternId, input.subjectId);
    if (!a.success) return a;
    if (a.data.subject.needsHindi) return fail("VALIDATION", "This subject needs Hindi names in the master tree first (TAXONOMY-HINDI-1).");
    if (a.data.openReviewId) return fail("VALIDATION", "A review of this subject is already open. Finish or discard it first.");
    const x = extractJson(String(input.json ?? ""));
    if (!x.ok) return fail("VALIDATION", x.message);
    // HINDI-EMPTY-SUBJECT: a Hindi subject's items need a Latin "name" and a Devanagari "name_hi" (refused otherwise)
    const chk = checkSubjectPaste(x.data, { examSlug: a.data.exam.slug, subjectName: a.data.subject.name, hindiSubject: isHindiLanguageSubject({ name: a.data.subject.name, slug: a.data.subject.slug }) });
    if (!chk.ok) return fail("VALIDATION", "The answer has errors.", chk.errors);

    const draft = await openDraftWith(c, input.examId, input.patternId);
    if (!draft.success) return draft;
    const paper = await c.db.from("exam_syllabus_nodes").select("id").eq("syllabus_version_id", draft.data.versionId).eq("node_kind", "PAPER").order("display_order").limit(1);
    if (paper.error || !(paper.data || [])[0]) return fail("DB_ERROR", "The draft has no paper.");

    const matched = await matchUnderSubject(c.db, input.subjectId, a.data.subject.name, chk.items);
    if (!matched) return fail("DB_ERROR", "Could not load the master tree.");
    const { data, error } = await c.db.rpc("fn_syllabus_exam_intake_create", {
      p_version_id: draft.data.versionId,
      p_paper_node_id: (paper.data || [])[0].id,
      p_subject_node_id: input.subjectId,
      p_payload: JSON.parse(JSON.stringify({ ...chk.payload, based_on: chk.basedOn })) as Json,
      p_items: JSON.parse(JSON.stringify(matched)) as Json,
      p_actor_id: c.userId as string,
      p_actor_email: c.userEmail,
    });
    if (error || !data) {
      const m = mapIntakeDbError(error);
      return fail(m.code, m.error);
    }
    return { success: true, data: { sessionId: data } };
  }

  /** Screen 4: one subject paste — items, the master's names / outlines, "Used by" for every shared-outline change. */
  static async review(sessionId: string): Promise<ExamIntakeResult<ReviewScreen>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    if (!isUuid(sessionId)) return fail("NOT_FOUND", "Paste not found.");
    const s = await c.db.from("syllabus_intake_sessions").select("id, status, created_at, based_on, contract_version, exam_id, exam_cycle_id, tier, subject_node_id").eq("id", sessionId).maybeSingle();
    if (s.error) return fail("DB_ERROR", "Could not load the paste.");
    if (!s.data || s.data.contract_version !== 4 || !s.data.subject_node_id) return fail("NOT_FOUND", "Paste not found.");
    const subjectId = s.data.subject_node_id;
    const [exam, subj, items, sum, batch, tree, pats] = await Promise.all([
      c.db.from("exams").select("id, slug, title").eq("id", s.data.exam_id).maybeSingle(),
      c.db.from("canonical_taxonomy_nodes").select("id, name").eq("id", subjectId).maybeSingle(),
      // up to 1000 items + the SUBJECT root: paged (Max rows = 1000)
      pageAll((from, to) =>
        c.db
          .from("syllabus_intake_items")
          .select("id, parent_item_id, item_key, level, position, raw_name, raw_name_hi, match_status, matched_node_id, candidates, decision, decision_node_id, outline, outline_action, origin, uncertain, uncertain_reason")
          .eq("session_id", sessionId)
          .order("id")
          .range(from, to),
      ),
      c.db.rpc("fn_syllabus_exam_intake_summary", { p_session_id: sessionId }),
      c.db.from("syllabus_intake_batches").select("id, action, item_ids, created_node_ids").eq("session_id", sessionId).is("undone_at", null).order("seq", { ascending: false }).limit(1),
      pageAll((from, to) => c.db.from("canonical_taxonomy_nodes").select("id, name, parent_id").eq("root_subject_id", subjectId).order("id").range(from, to)),
      s.data.exam_cycle_id ? c.db.from("exam_patterns").select("id, tier_name").eq("exam_cycle_id", s.data.exam_cycle_id) : Promise.resolve({ data: [] as { id: string; tier_name: string | null }[], error: null }),
    ]);
    if (exam.error || subj.error || items.error || sum.error || batch.error || tree.error || pats.error || !exam.data || !subj.data) return fail("DB_ERROR", "Could not load the paste.");
    const nodes = new Map<string, { name: string; parent_id: string | null }>((tree.data || []).map((n) => [n.id, { name: n.name, parent_id: n.parent_id }]));
    nodes.set(subj.data.id, { name: subj.data.name, parent_id: null });
    const decidedNodes = [...new Set((items.data || []).map((i) => i.decision_node_id ?? i.matched_node_id).filter((x): x is string => Boolean(x)))];
    const masterOutline = new Map<string, string[]>();
    for (let k = 0; k < decidedNodes.length; k += 200) {
      // in-lists of 200 ids: short URLs, each well under Max rows
      const o = await c.db.from("taxonomy_node_outlines").select("node_id, items").in("node_id", decidedNodes.slice(k, k + 200));
      if (o.error) return fail("DB_ERROR", "Could not load the master outlines.");
      for (const r of o.data || []) masterOutline.set(r.node_id, Array.isArray(r.items) ? (r.items as string[]) : []);
    }
    const byId = new Map((items.data || []).map((i) => [i.id, i]));
    const itemPath = (id: string): string[] => {
      const out: string[] = [];
      for (let cur = byId.get(id), hop = 0; cur && hop < 6; cur = cur.parent_item_id ? byId.get(cur.parent_item_id) : undefined, hop++) out.unshift(cur.raw_name);
      return out;
    };
    const views: ReviewItemView[] = [];
    for (const i of items.data || []) {
      const node = i.decision_node_id ?? i.matched_node_id;
      const mo = node ? masterOutline.get(node) ?? null : null;
      const outline = Array.isArray(i.outline) ? (i.outline as string[]) : null;
      const changes = Boolean(node && outline && outline.length && mo && mo.length && (mo.length !== outline.length || mo.some((l, k) => l !== outline[k])));
      let usedBy: ReviewItemView["usedBy"] = [];
      if (changes && node) {
        const u = await c.db.rpc("fn_taxonomy_node_used_by", { p_node_id: node });
        usedBy = (Array.isArray(u.data) ? u.data : []).map((x) => obj(x)).map((x) => ({ examTitle: String(x.exam_title ?? "Exam"), status: String(x.status ?? ""), via: String(x.via ?? "") }));
      }
      const cands = (Array.isArray(i.candidates) ? i.candidates : []).map((x) => obj(x)).filter((x) => typeof x.node_id === "string" && typeof x.name === "string");
      views.push({
        id: i.id,
        parentId: i.parent_item_id,
        key: i.item_key,
        position: i.position,
        level: i.level as ReviewItemView["level"],
        name: i.raw_name,
        nameHi: i.raw_name_hi,
        path: itemPath(i.id),
        match: i.match_status as ReviewItemView["match"],
        matchedNodeId: i.matched_node_id,
        matchedPath: pathOf(i.matched_node_id, nodes),
        decision: (i.decision as ReviewItemView["decision"]) ?? null,
        decisionNodeId: i.decision_node_id,
        decisionPath: pathOf(i.decision_node_id, nodes),
        outline,
        outlineAction: (i.outline_action as ReviewItemView["outlineAction"]) ?? null,
        masterOutline: mo,
        usedBy,
        candidates: cands.map((x) => ({ node_id: x.node_id as string, name: x.name as string, score: Number(x.score ?? 0), reason: x.reason === "WORDS" ? "WORDS" : "SIMILAR", path: pathOf(x.node_id as string, nodes) ?? [x.name as string] })),
        origin: i.origin,
        uncertain: i.uncertain === true,
        uncertainReason: i.uncertain_reason,
      });
    }
    const order = (k: string) => k.split(".").map((p) => p.replace(/\d+/g, (d) => d.padStart(5, "0"))).join(".");
    views.sort((x, y) => order(x.key).localeCompare(order(y.key)));
    const sm = obj(sum.data);
    const b = (batch.data || [])[0];
    const pattern = (pats.data || []).find((p) => tierSlugOf(p.tier_name) === (s.data?.tier ?? null)) ?? null;
    return {
      success: true,
      data: {
        session: { id: s.data.id, status: s.data.status, createdAt: s.data.created_at, basedOn: s.data.based_on },
        exam: exam.data,
        patternId: pattern?.id ?? null,
        subject: { id: subj.data.id, name: subj.data.name },
        summary: {
          items: num(sm.items) ?? 0,
          reused: num(sm.reused) ?? 0,
          newToMaster: num(sm.new_to_master) ?? 0,
          close: num(sm.close) ?? 0,
          ignored: num(sm.ignored) ?? 0,
          undecided: num(sm.undecided) ?? 0,
          sharedOutlineChanges: num(sm.shared_outline_changes) ?? 0,
          sharedOutlineOpen: num(sm.shared_outline_open) ?? 0,
          outlineLines: num(sm.outline_lines) ?? 0,
        },
        items: views,
        lastBatch: b ? { id: b.id, action: b.action, count: (b.item_ids || []).length, createdNodes: (b.created_node_ids || []).length } : null,
      },
    };
  }

  /** Keep the master outline, or Replace it for every exam (fn_syllabus_exam_intake_set_outline_action, audited with "Used by"). */
  static async setOutlineAction(itemId: string, action: "REPLACE" | "KEEP"): Promise<ExamIntakeResult<{ action: string }>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    if (!isUuid(itemId) || (action !== "REPLACE" && action !== "KEEP")) return fail("VALIDATION", "Choose Keep or Replace.");
    const { error } = await c.db.rpc("fn_syllabus_exam_intake_set_outline_action", { p_item_id: itemId, p_action: action, p_actor_id: c.userId as string, p_actor_email: c.userEmail });
    if (error) {
      const m = mapIntakeDbError(error);
      return fail(m.code, m.error);
    }
    return { success: true, data: { action } };
  }

  /** "Add to exam": this subject's section replaces its earlier one in the same draft (fn_syllabus_exam_intake_import). */
  static async importSubject(sessionId: string): Promise<ExamIntakeResult<{ versionId: string; examId: string; replaced: boolean }>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    if (!isUuid(sessionId)) return fail("NOT_FOUND", "Paste not found.");
    const s = await c.db.from("syllabus_intake_sessions").select("exam_id, contract_version").eq("id", sessionId).maybeSingle();
    if (s.error || !s.data || s.data.contract_version !== 4) return fail("NOT_FOUND", "Paste not found.");
    const { data, error } = await c.db.rpc("fn_syllabus_exam_intake_import", { p_session_id: sessionId, p_actor_id: c.userId as string, p_actor_email: c.userEmail });
    if (error || !data) {
      const m = mapIntakeDbError(error);
      return fail(m.code, m.error);
    }
    const r = obj(data);
    return { success: true, data: { versionId: String(r.version_id ?? ""), examId: s.data.exam_id, replaced: r.replaced_section === true } };
  }
}

async function openDraftWith(c: Ctx, examId: string, patternId: string): Promise<ExamIntakeResult<{ versionId: string; created: boolean }>> {
  if (!isUuid(examId) || !isUuid(patternId)) return fail("NOT_FOUND", "Not found.");
  const pats = await loadPatterns(c.db, examId);
  if (!pats) return fail("DB_ERROR", "Could not load the exam's pattern.");
  const p = pats.options.find((o) => o.id === patternId);
  if (!p) return fail("NOT_FOUND", "This exam has no such pattern.");
  // owner decision 2: the paper carries the pattern's NAME only — the numbers stay in exam_patterns (single source)
  const paperName = (p.name || p.tierName || "Paper").trim().slice(0, 200);
  const { data, error } = await c.db.rpc("fn_syllabus_exam_draft_open", {
    p_exam_id: examId,
    p_exam_cycle_id: p.cycleId,
    p_tier: p.tierSlug as string,
    p_papers: [{ name: paperName }] as unknown as Json,
    p_actor_id: c.userId as string,
    p_actor_email: c.userEmail,
  });
  if (error || !data) {
    const m = mapIntakeDbError(error);
    return fail(m.code, m.error);
  }
  const r = obj(data);
  return { success: true, data: { versionId: String(r.version_id ?? ""), created: r.created === true } };
}

/**
 * The matcher, scoped to the chosen master subject: a synthetic SUBJECT item (key "s") is matched against that subject
 * only, its topics / subtopics below it; the "s" item is then dropped (the database pre-links the root itself) and
 * topics get parent_key null — the contract-4 item shape fn_syllabus_exam_intake_create takes.
 */
async function matchUnderSubject(db: AppSupabaseClient, subjectId: string, subjectName: string, items: SubjectPasteItem[]) {
  const [nodesRes, aliasRes] = await Promise.all([
    pageAll((from, to) =>
      db.from("canonical_taxonomy_nodes").select("id, parent_id, node_type, name, name_hi, is_active").eq("root_subject_id", subjectId).in("node_type", ["TOPIC", "SUBTOPIC"]).not("slug", "like", QA_RUN_SLUG_LIKE).order("id").range(from, to),
    ),
    pageAll((from, to) => db.from("taxonomy_node_aliases").select("node_id, normalized_alias").order("node_id").order("normalized_alias").range(from, to)),
  ]);
  if (nodesRes.truncated || aliasRes.truncated) return null;
  if (nodesRes.error || aliasRes.error) return null;
  const nodes = [{ id: subjectId, parentId: null, nodeType: "SUBJECT", name: subjectName, nameHi: null, isActive: true }, ...(nodesRes.data || []).map((n) => ({ id: n.id, parentId: n.parent_id, nodeType: n.node_type, name: n.name, nameHi: n.name_hi, isActive: n.is_active }))];
  const root: SubjectPasteItem = { ...items[0], key: "s", parent_key: null, level: "SUBJECT", position: 0, name: subjectName, name_hi: null, aliases: [], outline: null, origin: null, avg_questions: null, weightage_tier: null, uncertain: false, uncertain_reason: null };
  const forMatcher = [root, ...items.map((i) => (i.level === "TOPIC" ? { ...i, parent_key: "s" } : i))];
  const matched = matchIntake(forMatcher, nodes, (aliasRes.data || []).map((a) => ({ nodeId: a.node_id, normalized: a.normalized_alias })));
  return matched
    .filter((m) => m.key !== "s")
    .map((m) => ({
      key: m.key,
      parent_key: m.level === "TOPIC" ? null : m.parent_key,
      level: m.level,
      position: m.position,
      name: m.name,
      name_hi: m.name_hi,
      aliases: m.aliases,
      weightage_tier: m.weightage_tier,
      uncertain: m.uncertain,
      uncertain_reason: m.uncertain_reason,
      origin: m.origin,
      avg_questions: m.avg_questions,
      outline: (m as unknown as SubjectPasteItem).outline,
      match_status: m.match_status,
      matched_node_id: m.match_status === "EXACT" || m.match_status === "ALIAS" ? m.matched_node_id : null,
      candidates: m.candidates,
    }));
}
