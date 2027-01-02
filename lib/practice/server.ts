import "server-only";

/**
 * F2 topic practice (decision #79) — reads for the chooser and a set. Every read uses the caller's RLS session
 * (published questions / versions / options are readable; practice_answers only the caller's own rows). Answer keys
 * and explanations are NEVER read here: they live in question_answers (no client grant) and reach the client only
 * through fn_check_practice_answer, one answered question at a time. Hierarchy: exam → pattern sections (SUBJECT
 * nodes) → TOPIC nodes → servable questions (published question + current published version, key-valid by 087, never a
 * time-sensitive one: questions.time_sensitive, IMPORTER-POLISH-B). PASSAGE-GROUPS P2b: plus whole reading / cloze sets —
 * a topic offers a set when any of its questions is in the topic; the set comes whole, in passage order, never cut.
 */
import type { AppSupabaseClient } from "@/lib/supabase/types";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { pageAll } from "@/lib/supabase/page-all";
import { reportWriteFailure } from "@/lib/ops/write-failure";
import { MistakeService } from "@/services/mistake.service";
import { sourceTag } from "@/lib/questions/past-paper";
import { groupPassages, type PassageEmbedRow, type PassageInfo } from "@/lib/assessment/passage-groups";
import { chooseVersion, toPracticeQuestion, type Candidate, type ContentLanguage, type PracticeQuestion, type PracticeUnit, type VersionRow } from "./engine";

export type PracticeExam = { id: string; slug: string; title: string; mine: boolean };
export type PracticeTopic = { id: string; name: string; count: number };
export type PracticeSection = { id: string; name: string; topics: PracticeTopic[] };

/** Active exams; the student's active goals first (onboarding / "Add to my exams"). */
export async function practiceExams(supabase: AppSupabaseClient, userId: string | null): Promise<PracticeExam[]> {
  const [{ data: exams }, goals] = await Promise.all([
    supabase.from("exams").select("id, slug, title").eq("is_active", true).order("title", { ascending: true }),
    userId ? supabase.from("user_exam_goals").select("exam_id, priority_rank").eq("user_id", userId).eq("is_active", true) : Promise.resolve({ data: [] as Array<{ exam_id: string; priority_rank: number }> }),
  ]);
  const rank = new Map((goals.data ?? []).map((g) => [g.exam_id, g.priority_rank]));
  return (exams ?? [])
    .map((e) => ({ id: e.id, slug: e.slug, title: e.title, mine: rank.has(e.id) }))
    .sort((a, b) => Number(b.mine) - Number(a.mine) || (rank.get(a.id) ?? 99) - (rank.get(b.id) ?? 99) || a.title.localeCompare(b.title));
}

/**
 * UI-3 (owner D7, 1 Jan 2027): "Suggested for you" on /practice — the student's OPEN mistakes per topic (Mistake Vault rows
 * with at least one real mistake, not yet mastered), for the given topics only. The session client: RLS returns the
 * student's own rows and nothing else. A read error → an empty map (the section is hidden, never guessed).
 */
export async function openMistakesByTopic(supabase: AppSupabaseClient, userId: string, topicIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!topicIds.length) return out;
  const { data, error } = await supabase
    .from("user_mistake_vault")
    .select("topic_id")
    .eq("user_id", userId)
    .gte("total_mistakes_count", 1)
    .in("lifecycle_status", ["UNRESOLVED", "REVISITING"])
    .in("topic_id", topicIds)
    .limit(2000);
  if (error || !data) return out;
  for (const r of data as Array<{ topic_id: string | null }>) if (r.topic_id) out.set(r.topic_id, (out.get(r.topic_id) ?? 0) + 1);
  return out;
}

/** Sections (SUBJECT nodes of the exam's active pattern sections) with their topics; topics with 0 servable questions hidden. */
export async function examSections(supabase: AppSupabaseClient, examId: string): Promise<PracticeSection[]> {
  const { data: patterns } = await supabase
    .from("exam_patterns")
    .select("id, exam_cycles!inner(exam_id), pattern_sections(subject_id, section_name, section_order)")
    .eq("exam_cycles.exam_id", examId)
    .eq("is_active", true);
  const order = new Map<string, { name: string; order: number }>();
  for (const p of patterns ?? []) {
    for (const s of p.pattern_sections ?? []) {
      if (!s.subject_id) continue;
      const prev = order.get(s.subject_id);
      if (!prev || s.section_order < prev.order) order.set(s.subject_id, { name: s.section_name, order: s.section_order });
    }
  }
  const sectionIds = [...order.keys()];
  if (sectionIds.length === 0) return [];
  const { data: topics } = await supabase
    .from("canonical_taxonomy_nodes")
    .select("id, name, parent_id, display_order")
    .eq("node_type", "TOPIC")
    .eq("is_active", true)
    .in("parent_id", sectionIds)
    .order("display_order", { ascending: true });
  const counts = await servableCounts(supabase, (topics ?? []).map((t) => t.id), examId); // EXAM-QUESTION-LINK-1: this exam only
  return sectionIds
    .sort((a, b) => order.get(a)!.order - order.get(b)!.order)
    .map((id) => ({
      id,
      name: order.get(id)!.name,
      topics: (topics ?? []).filter((t) => t.parent_id === id && (counts.get(t.id) ?? 0) > 0).map((t) => ({ id: t.id, name: t.name, count: counts.get(t.id) ?? 0 })),
    }));
}

/**
 * PAY-1 B2b (D2 + E1 = b): question content is read on the SERVER (service role) with the visibility filters stated
 * explicitly (published question, current PUBLISHED version) — clients lose direct reads of question_versions /
 * question_options in the revoke migration. Questions reserved for a PRO mock (fn_reserved_question_ids: the
 * admin-controlled tier) never reach practice or Memory Lock. Fails CLOSED: if the reserved list cannot be read,
 * nothing is delivered.
 */
async function reservedQuestionIds(): Promise<Set<string> | null> {
  const { data, error } = await createAdminServerSupabaseClient().rpc("fn_reserved_question_ids");
  if (error) return null;
  return new Set((data ?? []).map(String));
}

/**
 * EXAM-QUESTION-LINK-1 (decision #91): questions are exam-specific. Every practice read names its scope:
 *   - an exam id → that exam's questions only (exam practice, diagnostic, a mock's result page, an exam course);
 *   - "PUBLIC_EXAMS" → questions of ACTIVE exams only (a topic opened from an exam-agnostic lesson): a draft exam's bank
 *     never reaches students. Fails CLOSED: an unreadable exam list delivers nothing.
 */
export type PracticeExamScope = string | "PUBLIC_EXAMS";

async function scopeExamIds(scope: PracticeExamScope): Promise<string[] | null> {
  if (scope !== "PUBLIC_EXAMS") return [scope];
  const { data, error } = await createAdminServerSupabaseClient().from("exams").select("id").eq("is_active", true);
  if (error) return null;
  return (data ?? []).map((e) => e.id);
}

/**
 * PASSAGE-GROUPS P2b (owner 29 Dec 2026, §10 Q3 / Q4): a whole reading / cloze set the scope may serve — every question of
 * its passage version is a published, current, not time-sensitive question of the scope's exam(s), never reserved for a
 * PRO mock, on the current PUBLISHED version of a published passage (the 192 rule, fn_qf_passage_member_servable; the
 * answer check enforces it again, migration 194). `key` (the passage version id) stays on the SERVER (P3-05).
 * A set is offered in topic T when ANY of its questions is in T; it is served whole, in passage order.
 */
type WholeSet = { key: string; language: string; questionIds: string[]; topicIds: Set<string> };
type PracticePool = { singles: Map<string, string[]>; sets: WholeSet[] };

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

/** one slice of set members (current PUBLISHED versions of the given passage versions); the row type comes from this read */
function setMembers(keys: string[]) {
  return createAdminServerSupabaseClient()
    .from("question_versions")
    .select("id, question_id, passage_version_id, passage_position, questions!inner(status, time_sensitive, exam_id, canonical_topic_id), passage_versions!inner(language, question_count, is_current, lifecycle_status, passages!inner(status))")
    .in("passage_version_id", keys)
    .eq("is_current", true)
    .eq("lifecycle_status", "PUBLISHED");
}
type SetMemberRow = NonNullable<Awaited<ReturnType<typeof setMembers>>["data"]>[number];

/** passage version ids → their whole sets (null = a read failed: the caller serves no set, fails closed) */
async function wholeSets(keys: string[], examIds: string[], reserved: Set<string>, preferred: ContentLanguage): Promise<WholeSet[] | null> {
  if (keys.length === 0) return [];
  const rows: SetMemberRow[] = [];
  for (let i = 0; i < keys.length; i += 200) {
    const { data, error } = await setMembers(keys.slice(i, i + 200));
    if (error) {
      reportWriteFailure({ fn: "PracticeSetPool", table: "question_versions", op: "select", code: (error as { code?: string }).code ?? "READ_FAILED" });
      return null;
    }
    rows.push(...(data ?? []));
  }
  const byKey = new Map<string, SetMemberRow[]>();
  for (const r of rows) if (r.passage_version_id) byKey.set(r.passage_version_id, [...(byKey.get(r.passage_version_id) ?? []), r]);
  const sets: WholeSet[] = [];
  for (const [key, members] of byKey) {
    const pv = one(members[0].passage_versions);
    if (!pv || !pv.is_current || pv.lifecycle_status !== "PUBLISHED" || one(pv.passages)?.status !== "published") continue;
    const ok = members.filter((m) => {
      const q = one(m.questions);
      return q && q.status === "published" && !q.time_sensitive && q.exam_id && examIds.includes(q.exam_id) && !reserved.has(m.question_id);
    });
    const positions = new Set(ok.map((m) => m.passage_position));
    const questionIds = new Set(ok.map((m) => m.question_id));
    // whole: every question of the passage version, each once, positions 1..n — else the set is not served at all
    if (ok.length !== pv.question_count || positions.size !== ok.length || questionIds.size !== ok.length) continue;
    if (![...positions].every((p) => typeof p === "number" && p >= 1 && p <= ok.length)) continue;
    ok.sort((a, b) => (a.passage_position ?? 0) - (b.passage_position ?? 0));
    sets.push({ key, language: pv.language, questionIds: ok.map((m) => m.question_id), topicIds: new Set(ok.map((m) => one(m.questions)?.canonical_topic_id).filter((t): t is string => Boolean(t))) });
  }
  // the same question in two sets (a translated passage): the content language's set, else English, else the first
  const rank = (s: WholeSet) => (s.language === preferred ? 0 : s.language === "en" ? 1 : 2);
  sets.sort((a, b) => rank(a) - rank(b) || a.key.localeCompare(b.key));
  const used = new Set<string>();
  return sets.filter((s) => {
    if (s.questionIds.some((id) => used.has(id))) return false;
    s.questionIds.forEach((id) => used.add(id));
    return true;
  });
}

/** topic id → servable SINGLE question ids of the scope's exam(s), plus the whole sets with a question in one of the topics. */
async function practicePool(supabase: AppSupabaseClient, topicIds: string[], scope: PracticeExamScope, preferred: ContentLanguage = "en"): Promise<PracticePool> {
  const out: PracticePool = { singles: new Map(), sets: [] };
  if (topicIds.length === 0) return out;
  const reserved = await reservedQuestionIds();
  if (!reserved) return out;
  const examIds = await scopeExamIds(scope);
  if (!examIds || examIds.length === 0) return out;
  // COVERAGE-MAPPINGS-PAGING (owner, 2026-12-28): the WHOLE pool in pages of 1,000 (stable order by id + .range): a
  // `.limit(5000)` was still cut at 1,000 by the Data API (1,003 servable on 27 Dec). Same filters as before; the picking
  // (lib/practice/engine.ts) runs on the full pool, unchanged. A failed or cut-short read → no pool (as a failed read was
  // before), with the reason in the server log.
  const admin = createAdminServerSupabaseClient();
  const pool = await pageAll((from, to) =>
    admin
      .from("questions")
      .select("id, canonical_topic_id, question_versions!inner(id, passage_version_id)")
      .eq("status", "published")
      .in("exam_id", examIds)
      .eq("question_versions.is_current", true)
      .eq("question_versions.lifecycle_status", "PUBLISHED")
      .eq("time_sensitive", false)
      .in("canonical_topic_id", topicIds)
      .order("id")
      .range(from, to),
  );
  if (pool.error || pool.truncated) {
    reportWriteFailure({ fn: "PracticeServablePool", table: "questions", op: "select", code: pool.truncated ? "CUT_SHORT" : ((pool.error as { code?: string } | null)?.code ?? "READ_FAILED") });
    return out;
  }
  const data = pool.data;
  const setKeys = new Set<string>();
  for (const q of data ?? []) {
    if (!q.canonical_topic_id || reserved.has(q.id)) continue;
    // PASSAGE-GROUPS P2b: a question of a set is served only with its whole set (never as a single)
    const keys = (q.question_versions ?? []).map((v) => v.passage_version_id).filter((k): k is string => Boolean(k));
    if (keys.length > 0) {
      keys.forEach((k) => setKeys.add(k));
      continue;
    }
    out.singles.set(q.canonical_topic_id, [...(out.singles.get(q.canonical_topic_id) ?? []), q.id]);
  }
  out.sets = (await wholeSets([...setKeys], examIds, reserved, preferred)) ?? [];
  return out;
}

/** F4: topic id → servable question count (the result page links "Practice <topic>" only when > 0). */
export async function servableTopicCounts(supabase: AppSupabaseClient, topicIds: string[], scope: PracticeExamScope): Promise<Map<string, number>> {
  return servableCounts(supabase, topicIds, scope);
}

/** PASSAGE-GROUPS P2b: a set counts as its n questions in every topic it is offered in (any of its questions in the topic). */
async function servableCounts(supabase: AppSupabaseClient, topicIds: string[], scope: PracticeExamScope): Promise<Map<string, number>> {
  const pool = await practicePool(supabase, topicIds, scope);
  const counts = new Map([...pool.singles.entries()].map(([k, v]) => [k, v.length]));
  for (const s of pool.sets) for (const t of s.topicIds) if (topicIds.includes(t)) counts.set(t, (counts.get(t) ?? 0) + s.questionIds.length);
  return counts;
}

/** When the student last answered each question in practice (own rows; none before migration 093 is applied). */
async function lastAnswered(supabase: AppSupabaseClient, userId: string, questionIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (questionIds.length === 0) return out;
  const { data, error } = await supabase
    .from("practice_answers")
    .select("question_id, answered_at")
    .eq("user_id", userId)
    .in("question_id", questionIds)
    .order("answered_at", { ascending: false })
    .limit(2000);
  if (error) return out;
  for (const r of data ?? []) if (!out.has(r.question_id)) out.set(r.question_id, r.answered_at);
  return out;
}

/** The diagnostic's candidates: single questions only (owner §10 Q6: no set in the diagnostic). */
export async function topicCandidates(supabase: AppSupabaseClient, userId: string, topicIds: string[], scope: PracticeExamScope): Promise<Map<string, Candidate[]>> {
  const by = (await practicePool(supabase, topicIds, scope)).singles;
  const last = await lastAnswered(supabase, userId, [...by.values()].flat());
  return new Map([...by.entries()].map(([t, ids]) => [t, ids.map((id) => ({ questionId: id, lastAnsweredAt: last.get(id) ?? null }))]));
}

/**
 * PASSAGE-GROUPS P2b: one topic's units for a topic set (lib/practice/engine pickUnits) — its single questions and every
 * whole set with a question in the topic. `setVersions` (question id → passage version id) stays on the server: it tells
 * loadPracticeContent which version of a set question to show (the one of the set that was picked).
 */
export async function topicUnits(
  supabase: AppSupabaseClient,
  userId: string,
  topicId: string,
  scope: PracticeExamScope,
  preferred: ContentLanguage,
): Promise<{ units: PracticeUnit[]; setVersions: Map<string, string> }> {
  const pool = await practicePool(supabase, [topicId], scope, preferred);
  const singles = pool.singles.get(topicId) ?? [];
  const sets = pool.sets.filter((s) => s.topicIds.has(topicId));
  const last = await lastAnswered(supabase, userId, [...singles, ...sets.flatMap((s) => s.questionIds)]);
  const latest = (ids: string[]) => ids.map((id) => last.get(id) ?? null).filter((d): d is string => Boolean(d)).sort().pop() ?? null;
  const setVersions = new Map<string, string>();
  for (const s of sets) for (const id of s.questionIds) setVersions.set(id, s.key);
  return {
    units: [...singles.map((id) => ({ questionIds: [id], lastAnsweredAt: last.get(id) ?? null })), ...sets.map((s) => ({ questionIds: s.questionIds, lastAnsweredAt: latest(s.questionIds) }))],
    setVersions,
  };
}

/** The chosen questions as client payloads, in the given order — text and options only (no key, no explanation). */
export async function loadPracticeQuestions(supabase: AppSupabaseClient, questionIds: string[], preferred: ContentLanguage): Promise<PracticeQuestion[]> {
  return (await loadPracticeContent(supabase, questionIds, preferred)).questions;
}

/**
 * PASSAGE-GROUPS P2b (Memory Lock): the passages of already-loaded questions, keyed by the group each question carries —
 * the passage version its OWN shown version points at, only when current and PUBLISHED on a published passage (else the
 * question shows without a passage text: never invented). Plain text; no id of a passage reaches the client (P3-05).
 */
export async function loadPracticePassages(questions: PracticeQuestion[]): Promise<Record<string, PassageInfo>> {
  const withSet = questions.filter((q) => q.passage);
  const out: Record<string, PassageInfo> = {};
  if (withSet.length === 0) return out;
  const { data } = await createAdminServerSupabaseClient()
    .from("question_versions")
    .select("id, passage_versions(title, passage_text, question_count, is_current, lifecycle_status, passages(kind, status))")
    .in("id", withSet.map((q) => q.versionId))
    .not("passage_version_id", "is", null);
  const byVersion = new Map((data ?? []).map((r) => [r.id, one(r.passage_versions)]));
  for (const q of withSet) {
    const group = q.passage?.group;
    const pv = byVersion.get(q.versionId);
    if (!group || out[group] || !pv || !pv.is_current || pv.lifecycle_status !== "PUBLISHED" || one(pv.passages)?.status !== "published") continue;
    out[group] = { kind: one(pv.passages)?.kind === "cloze" ? "cloze" : "reading", title: pv.title, text: pv.passage_text };
  }
  return out;
}

type PracticeVersionRow = VersionRow & {
  topicId: string | null;
  pyqTag: string | null;
  passageVersionId: string | null;
  passageServable: boolean;
  questionCount: number | null;
  embed: PassageEmbedRow;
};

/**
 * The chosen questions as client payloads, in the given order, plus their sets' passages (each text ONCE, keyed by an
 * opaque group "p1", "p2" … — P3-05: no passage or version id of a passage reaches the client).
 * PASSAGE-GROUPS P2b: a set question is shown only on the current PUBLISHED version of a published passage (the 194 answer
 * check refuses anything else), never with a language toggle (Q7). `setVersions` (topic practice): each set question on
 * the version of the picked set, and a set that is no longer whole is dropped entirely (never cut). Without it (Memory
 * Lock), each set question stands alone with its passage.
 */
export async function loadPracticeContent(
  supabase: AppSupabaseClient,
  questionIds: string[],
  preferred: ContentLanguage,
  setVersions?: ReadonlyMap<string, string>,
): Promise<{ questions: PracticeQuestion[]; passages: Record<string, PassageInfo> }> {
  const none = { questions: [], passages: {} };
  if (questionIds.length === 0) return none;
  const reserved = await reservedQuestionIds();
  if (!reserved) return none;
  questionIds = questionIds.filter((id) => !reserved.has(id));
  if (questionIds.length === 0) return none;
  const { data } = await createAdminServerSupabaseClient()
    .from("question_versions")
    .select("id, question_id, language, question_text, question_image_url, options_type, passage_version_id, passage_position, passage_versions(title, passage_text, question_count, is_current, lifecycle_status, passages(kind, status)), question_options(option_key, option_text, option_image_url, order_index), questions!inner(canonical_topic_id, status, time_sensitive, question_sources(source_type, exam_name, year, exam_date, shift))")
    .in("question_id", questionIds)
    .eq("is_current", true)
    .eq("lifecycle_status", "PUBLISHED")
    .eq("questions.status", "published")
    .eq("questions.time_sensitive", false);
  const byQuestion = new Map<string, PracticeVersionRow[]>();
  for (const v of data ?? []) {
    const q = Array.isArray(v.questions) ? v.questions[0] : v.questions;
    const pv = one(v.passage_versions);
    const row: PracticeVersionRow = {
      id: v.id,
      question_id: v.question_id,
      language: v.language,
      question_text: v.question_text,
      question_image_url: v.question_image_url,
      options_type: v.options_type,
      options: v.question_options ?? [],
      topicId: q?.canonical_topic_id ?? null,
      pyqTag: sourceTag(q?.question_sources),
      passageVersionId: v.passage_version_id ?? null,
      passageServable: Boolean(pv && pv.is_current && pv.lifecycle_status === "PUBLISHED" && one(pv.passages)?.status === "published"),
      questionCount: pv?.question_count ?? null,
      embed: { passage_version_id: v.passage_version_id, passage_position: v.passage_position, passage_versions: pv ? { title: pv.title, passage_text: pv.passage_text, passages: one(pv.passages) } : null },
    };
    byQuestion.set(v.question_id, [...(byQuestion.get(v.question_id) ?? []), row]);
  }
  let chosen = questionIds
    .map((id) => {
      const all = byQuestion.get(id) ?? [];
      const pin = setVersions?.get(id);
      const versions = pin ? all.filter((v) => v.passageVersionId === pin) : all;
      const { primary, alternates } = chooseVersion(versions, preferred);
      if (!primary || primary.options.length !== 4) return null;
      if (primary.passageVersionId && !primary.passageServable) return null; // a set question only on its published passage
      return { primary, alternates: primary.passageVersionId ? [] : alternates }; // Q7: no language toggle on a set question
    })
    .filter((x): x is { primary: PracticeVersionRow; alternates: PracticeVersionRow[] } => x !== null);
  if (setVersions) {
    // never cut: a set whose questions are not all here (one became unservable meanwhile) is dropped entirely
    const present = new Map<string, number>();
    for (const c of chosen) if (c.primary.passageVersionId) present.set(c.primary.passageVersionId, (present.get(c.primary.passageVersionId) ?? 0) + 1);
    chosen = chosen.filter((c) => !c.primary.passageVersionId || present.get(c.primary.passageVersionId) === c.primary.questionCount);
  }
  const { passages, refs } = groupPassages(chosen.map((c) => c.primary.embed));
  return {
    questions: chosen.map((c, i) => ({ ...toPracticeQuestion(c.primary, c.alternates, c.primary.topicId, c.primary.pyqTag), passage: refs[i] })),
    passages,
  };
}

/** The canonical topic article ("Learn more"), only when one is published and open to the student. */
export async function topicArticles(topicIds: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  try {
    const res = await MistakeService.getBatchLearningContentForTopics(topicIds);
    for (const [t, r] of Object.entries(res)) {
      const p = r.primaryResource;
      if (r.hasLearningContent && p && !p.isLocked && typeof p.canonicalUrl === "string" && p.canonicalUrl.startsWith("/")) out[t] = p.canonicalUrl;
    }
  } catch {
    /* no "Learn more" when the lookup fails */
  }
  return out;
}

/** Topic → name / section / next topic in the same section (for "Next topic"). */
export async function topicContext(supabase: AppSupabaseClient, topicId: string): Promise<{ id: string; name: string; sectionId: string | null } | null> {
  const { data } = await supabase.from("canonical_taxonomy_nodes").select("id, name, parent_id, node_type, is_active").eq("id", topicId).maybeSingle();
  if (!data || data.node_type !== "TOPIC" || !data.is_active) return null;
  return { id: data.id, name: data.name, sectionId: data.parent_id };
}
