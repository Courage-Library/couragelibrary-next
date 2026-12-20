/**
 * QUESTION-SUBTOPIC-MAP (migration 164; owner S-1 B, S-2 A, S-3 A, S-4 A, S-5 A) — Questions › Subtopics.
 * The questions of every exam with exams.require_subtopic_on_publish (today SSC GD only) get their subtopic:
 *   1. keyword suggestions (lib/questions/subtopic-suggest.ts, the standard threshold; single-subtopic topics too) are
 *      stored as PENDING rows of question_subtopic_suggestions with their evidence — never applied;
 *   2. the remainder goes through the AI paste flow (lib/questions/subtopic-ai.ts): a prompt per topic, the pasted answer
 *      checked as UNTRUSTED input (here, against the database) and stored as PENDING "ai" suggestions — never applied;
 *   3. a reviewer approves / changes / skips in bulk through fn_question_subtopic_apply (the ONE audited writer; it
 *      refuses a subtopic of another topic and writes one admin_audit_logs row per question).
 * Who: admin + staff (the question bank's people). Every method guards first; the service-role client is created here,
 * server-side only; the actor of a write is the signed-in user, never an argument.
 */
import "server-only";
import { guardAdminAction } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import type { AppSupabaseClient } from "@/lib/supabase/types";
import type { Database, Json } from "@/types/database";
import { pageAll, readAllRows } from "@/lib/supabase/page-all";
import { extractJson } from "@/lib/prompts/paste-extract";
import { countKinds, storedSource, suggestAll, type QuestionText, type SubtopicVocab } from "@/lib/questions/subtopic-suggest";
import { SUBTOPIC_AI_BATCH_MAX, buildSubtopicPrompt, checkSubtopicAiPaste, type AiIssue } from "@/lib/questions/subtopic-ai";

export type SubtopicMapResult<T> = { success: true; data: T } | { success: false; code: string; error: string; errors?: AiIssue[] };

export const APPLY_ACTIONS = ["approve", "change", "skip"] as const;
export type ApplyAction = (typeof APPLY_ACTIONS)[number];
export interface ApplyItem {
  questionId: string;
  action: ApplyAction;
  subtopicId?: string | null;
  suggestionId?: string | null;
}
export const APPLY_MAX = 500;
const STEM_PREVIEW = 220;
const INSERT_CHUNK = 200;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);
const fail = <T>(code: string, error: string, errors?: AiIssue[]): SubtopicMapResult<T> => ({ success: false, code, error, ...(errors ? { errors } : {}) });

type SuggestionInsert = Database["public"]["Tables"]["question_subtopic_suggestions"]["Insert"];
/** a typed page of rows (the select strings above name exactly these columns) */
const pageOf = <T>(b: PromiseLike<{ data: unknown; error: unknown }>) => b as PromiseLike<{ data: T[] | null; error: unknown }>;
const rowsOf = <T>(d: unknown): T[] => (d ?? []) as T[];
const toJson = (v: object): NonNullable<Json> => JSON.parse(JSON.stringify(v));
type BatchFail = { ok: false; code: string; error: string };

interface Ctx {
  userId: string;
  userEmail: string;
  db: AppSupabaseClient;
}

async function ctx(): Promise<Ctx | null> {
  const auth = await guardAdminAction({ permission: "questions.edit" }); // = the question bank (Questions › Review / Drafts)
  if (!auth.ok || !auth.userId) return null;
  return { userId: auth.userId, userEmail: auth.userEmail || "unknown", db: createAdminServerSupabaseClient() };
}

// ---------------------------------------------------------------------------------------------------------- screen data
export interface SubtopicOption {
  id: string;
  name: string;
}
export interface PendingSuggestion {
  id: string;
  questionId: string;
  subtopicId: string;
  source: "keyword" | "single_subtopic" | "ai";
  /** untrusted data (matched keywords / the AI's rationale) — shown as plain text */
  evidence: string;
}
export interface QuestionBrief {
  id: string;
  status: string;
  language: string;
  preview: string;
  subtopicId: string | null;
}
export interface TopicGroup {
  topicId: string;
  topicName: string;
  subjectName: string;
  subtopics: SubtopicOption[];
  total: number;
  withSubtopic: number;
  questions: QuestionBrief[];
  pending: PendingSuggestion[];
}
export interface SubtopicMapScreen {
  exams: { id: string; slug: string; title: string }[];
  topics: TopicGroup[];
  totals: { questions: number; withSubtopic: number; pending: number };
}

interface QuestionRow {
  id: string;
  exam_id: string;
  canonical_topic_id: string;
  subtopic_id: string | null;
  status: string;
  question_versions: { id: string; version_number: number; language: string; question_text: string }[] | null;
}

const latest = (r: QuestionRow) => [...(r.question_versions ?? [])].sort((a, b) => b.version_number - a.version_number)[0] ?? null;
const preview = (t: string) => {
  const s = String(t || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return s.length > STEM_PREVIEW ? `${s.slice(0, STEM_PREVIEW)}…` : s;
};

/** the evidence jsonb → one line of plain text (it is data: never rendered as markup) */
export function evidenceLine(source: string, evidence: unknown): string {
  const e = (evidence && typeof evidence === "object" ? evidence : {}) as Record<string, unknown>;
  if (source === "single_subtopic") return "The only subtopic of this topic.";
  if (source === "ai") return typeof e.rationale === "string" && e.rationale ? `AI: ${e.rationale}` : "AI suggestion (no reason given).";
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 12) : []) as string[];
  const parts = [...list(e.phrases).map((p) => `"${p}"`), ...list(e.keywords)];
  const score = typeof e.score === "number" ? ` (score ${e.score}${typeof e.runnerUp === "number" ? ` vs ${e.runnerUp}` : ""})` : "";
  return parts.length ? `Matched ${parts.join(", ")}${score}` : `Keyword match${score}`;
}

async function flaggedExams(db: AppSupabaseClient): Promise<{ id: string; slug: string; title: string }[] | null> {
  const { data, error } = await db.from("exams").select("id, slug, title").eq("require_subtopic_on_publish", true).order("slug").limit(50);
  return error ? null : ((data ?? []) as { id: string; slug: string; title: string }[]);
}

async function loadQuestions(db: AppSupabaseClient, examIds: string[]): Promise<QuestionRow[]> {
  if (!examIds.length) return [];
  return readAllRows<QuestionRow>("subtopic map (questions of the flagged exams)", (from, to) =>
    pageOf<QuestionRow>(db
      .from("questions")
      .select("id, exam_id, canonical_topic_id, subtopic_id, status, question_versions(id, version_number, language, question_text)")
      .in("exam_id", examIds)
      .order("id")
      .range(from, to)),
  );
}

interface NodeRow {
  id: string;
  parent_id: string | null;
  name: string;
  name_hi: string | null;
  root_subject_id: string | null;
}

async function loadSubtopics(db: AppSupabaseClient, topicIds: string[]): Promise<NodeRow[] | null> {
  if (!topicIds.length) return [];
  const r = await pageAll<NodeRow>((from, to) =>
    pageOf<NodeRow>(db
      .from("canonical_taxonomy_nodes")
      .select("id, parent_id, name, name_hi, root_subject_id")
      .in("parent_id", topicIds)
      .eq("node_type", "SUBTOPIC")
      .eq("is_active", true)
      .order("id")
      .range(from, to)),
  );
  return r.error || r.truncated ? null : r.data;
}

async function loadNodes(db: AppSupabaseClient, ids: string[]): Promise<Map<string, NodeRow> | null> {
  const out = new Map<string, NodeRow>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db.from("canonical_taxonomy_nodes").select("id, parent_id, name, name_hi, root_subject_id").in("id", ids.slice(i, i + 200));
    if (error) return null;
    for (const n of (data ?? []) as NodeRow[]) out.set(n.id, n);
  }
  return out;
}

interface SuggestionRow {
  id: string;
  question_id: string;
  subtopic_id: string;
  source: PendingSuggestion["source"];
  evidence: Json;
}

async function loadPending(db: AppSupabaseClient): Promise<SuggestionRow[] | null> {
  const r = await pageAll<SuggestionRow>((from, to) =>
    pageOf<SuggestionRow>(db
      .from("question_subtopic_suggestions")
      .select("id, question_id, subtopic_id, source, evidence")
      .eq("status", "pending")
      .order("id")
      .range(from, to)),
  );
  return r.error || r.truncated ? null : r.data;
}

export class SubtopicMapService {
  /** the review screen: per topic of the flagged exams, its subtopics, questions and pending suggestions */
  static async screen(): Promise<SubtopicMapResult<SubtopicMapScreen>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    try {
      const exams = await flaggedExams(c.db);
      if (!exams) return fail("DB_ERROR", "The exams could not be read.");
      const rows = await loadQuestions(c.db, exams.map((e) => e.id));
      const topicIds = [...new Set(rows.map((r) => r.canonical_topic_id))].sort();
      const [subs, topics, pending] = await Promise.all([loadSubtopics(c.db, topicIds), loadNodes(c.db, topicIds), loadPending(c.db)]);
      if (!subs || !topics || !pending) return fail("DB_ERROR", "The subtopics could not be read.");
      const roots = await loadNodes(c.db, [...new Set([...topics.values()].map((t) => t.root_subject_id).filter((x): x is string => Boolean(x)))]);
      if (!roots) return fail("DB_ERROR", "The subjects could not be read.");
      const qIds = new Set(rows.map((r) => r.id));
      const groups = new Map<string, TopicGroup>();
      for (const id of topicIds) {
        const t = topics.get(id);
        groups.set(id, {
          topicId: id,
          topicName: t?.name ?? "Unknown topic",
          subjectName: (t?.root_subject_id && roots.get(t.root_subject_id)?.name) || "",
          subtopics: subs.filter((s) => s.parent_id === id).map((s) => ({ id: s.id, name: s.name })).sort((a, b) => a.name.localeCompare(b.name)),
          total: 0,
          withSubtopic: 0,
          questions: [],
          pending: [],
        });
      }
      const topicOf = new Map<string, string>();
      for (const r of rows) {
        const g = groups.get(r.canonical_topic_id)!;
        const v = latest(r);
        topicOf.set(r.id, r.canonical_topic_id);
        g.total++;
        if (r.subtopic_id) g.withSubtopic++;
        g.questions.push({ id: r.id, status: r.status, language: v?.language ?? "en", preview: preview(v?.question_text ?? ""), subtopicId: r.subtopic_id });
      }
      let nPending = 0;
      for (const s of pending) {
        if (!qIds.has(s.question_id)) continue;
        const g = groups.get(topicOf.get(s.question_id)!);
        if (!g) continue;
        g.pending.push({ id: s.id, questionId: s.question_id, subtopicId: s.subtopic_id, source: s.source, evidence: evidenceLine(s.source, s.evidence) });
        nPending++;
      }
      const list = [...groups.values()].sort((a, b) => a.subjectName.localeCompare(b.subjectName) || a.topicName.localeCompare(b.topicName));
      return {
        success: true,
        data: { exams, topics: list, totals: { questions: rows.length, withSubtopic: rows.filter((r) => r.subtopic_id).length, pending: nPending } },
      };
    } catch {
      return fail("DB_ERROR", "The questions could not be read.");
    }
  }

  /**
   * Keyword suggestions for every question of the flagged exams that has no subtopic and no pending suggestion: the
   * standard threshold (S-4 A); a single-subtopic topic → a single_subtopic suggestion (S-5 A). Stored PENDING with the
   * evidence; nothing is applied.
   */
  static async suggestKeywords(): Promise<SubtopicMapResult<{ single: number; matched: number; ambiguous: number; none: number; stored: number }>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    try {
      const exams = await flaggedExams(c.db);
      if (!exams) return fail("DB_ERROR", "The exams could not be read.");
      const rows = (await loadQuestions(c.db, exams.map((e) => e.id))).filter((r) => !r.subtopic_id);
      const pending = await loadPending(c.db);
      if (!pending) return fail("DB_ERROR", "The suggestions could not be read.");
      const hasPending = new Set(pending.map((p) => p.question_id));
      const todo = rows.filter((r) => !hasPending.has(r.id));
      const topicIds = [...new Set(todo.map((r) => r.canonical_topic_id))].sort();
      const subs = await loadSubtopics(c.db, topicIds);
      if (!subs) return fail("DB_ERROR", "The subtopics could not be read.");
      const vocab = await this.vocabulary(c.db, subs);
      if (!vocab) return fail("DB_ERROR", "The subtopic names could not be read.");
      const texts = await this.questionTexts(c.db, todo);
      if (!texts) return fail("DB_ERROR", "The question texts could not be read.");
      const result = suggestAll(texts, vocab);
      const insert = result
        .filter((s) => s.subtopicId && storedSource(s.kind))
        .map((s): SuggestionInsert => ({ question_id: s.questionId, subtopic_id: s.subtopicId as string, source: storedSource(s.kind) as string, evidence: toJson(s.evidence ?? {}) }));
      for (let i = 0; i < insert.length; i += INSERT_CHUNK) {
        const { error } = await c.db.from("question_subtopic_suggestions").insert(insert.slice(i, i + INSERT_CHUNK));
        if (error) return fail("DB_ERROR", `Suggestions could not be stored (${i} of ${insert.length} stored). Try again: stored ones are skipped.`);
      }
      return { success: true, data: { ...countKinds(result), stored: insert.length } };
    } catch {
      return fail("DB_ERROR", "The suggestions could not be computed.");
    }
  }

  /** the AI prompt for ONE topic: its questions without a subtopic and without a pending suggestion (at most the batch) */
  static async aiPrompt(topicId: string): Promise<SubtopicMapResult<{ prompt: string; questionIds: string[]; remaining: number }>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    if (!isUuid(topicId)) return fail("VALIDATION", "Choose a topic.");
    try {
      const batch = await this.aiBatch(c.db, topicId);
      if (!batch.ok) return fail(batch.code, batch.error);
      if (!batch.questions.length) return fail("VALIDATION", "Every question of this topic has a subtopic or a pending suggestion.");
      if (!batch.subtopics.length) return fail("VALIDATION", "This topic has no active subtopic.");
      const texts = await this.questionTexts(c.db, batch.questions);
      if (!texts) return fail("DB_ERROR", "The question texts could not be read.");
      const chosen = texts.slice(0, SUBTOPIC_AI_BATCH_MAX);
      const prompt = buildSubtopicPrompt({
        topicId,
        topicName: batch.topicName,
        subjectName: batch.subjectName,
        subtopics: batch.subtopics,
        questions: chosen.map((q) => ({ id: q.id, stem: q.stem, options: q.options })),
      });
      return { success: true, data: { prompt, questionIds: chosen.map((q) => q.id), remaining: Math.max(texts.length - chosen.length, 0) } };
    } catch {
      return fail("DB_ERROR", "The prompt could not be built.");
    }
  }

  /**
   * The pasted AI answer for ONE topic — UNTRUSTED: extracted, checked strictly against the database (the topic's
   * questions without a subtopic, the topic's active subtopics), all or nothing, then stored as PENDING "ai" suggestions.
   * Nothing is applied. A question that already has a pending suggestion is left alone (counted).
   */
  static async storeAi(topicId: string, json: string): Promise<SubtopicMapResult<{ stored: number; noFit: number; alreadyPending: number }>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    if (!isUuid(topicId)) return fail("VALIDATION", "Choose a topic.");
    const ex = extractJson(json);
    if (!ex.ok) return fail("VALIDATION", ex.message);
    try {
      const batch = await this.aiBatch(c.db, topicId, { includePending: true });
      if (!batch.ok) return fail(batch.code, batch.error);
      const check = checkSubtopicAiPaste(ex.data, {
        topicId,
        questionIds: new Set(batch.questions.map((q) => q.id)),
        subtopicIds: new Set(batch.subtopics.map((s) => s.id)),
      });
      if (!check.ok) return fail("VALIDATION", `${check.errors.length} problem(s) in the answer — nothing was stored.`, check.errors.slice(0, 50));
      const pendingAi = new Set(batch.pending.filter((p) => p.source === "ai").map((p) => p.question_id));
      const rows = check.items
        .filter((it) => !pendingAi.has(it.questionId))
        .map((it): SuggestionInsert => ({ question_id: it.questionId, subtopic_id: it.subtopicId, source: "ai", evidence: { rationale: it.rationale, contract_version: 1 } }));
      if (rows.length) {
        const { error } = await c.db.from("question_subtopic_suggestions").insert(rows);
        if (error) return fail(/SUBTOPIC_NOT_IN_TOPIC/.test(error.message || "") ? "VALIDATION" : "DB_ERROR", /SUBTOPIC_NOT_IN_TOPIC/.test(error.message || "") ? "A suggested subtopic is not a subtopic of this topic — nothing was stored." : "The suggestions could not be stored.");
      }
      return { success: true, data: { stored: rows.length, noFit: check.noFit, alreadyPending: check.items.length - rows.length } };
    } catch {
      return fail("DB_ERROR", "The answer could not be stored.");
    }
  }

  /** approve / change / skip in bulk — the ONE audited writer (fn_question_subtopic_apply), the signed-in actor */
  static async apply(items: ApplyItem[]): Promise<SubtopicMapResult<{ set: number; skipped: number; audited: number }>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    const v = validateApplyItems(items);
    if (!v.ok) return fail("VALIDATION", v.error);
    const { data, error } = await c.db.rpc("fn_question_subtopic_apply", { p_items: v.items, p_actor_id: c.userId, p_actor_email: c.userEmail });
    if (error) {
      const m = mapApplyError(error.message);
      return fail(m.code, m.error);
    }
    const r = (data ?? {}) as { set?: number; skipped?: number; audited?: number };
    return { success: true, data: { set: Number(r.set ?? 0), skipped: Number(r.skipped ?? 0), audited: Number(r.audited ?? 0) } };
  }

  // -------------------------------------------------------------------------------------------------------- helpers
  private static async aiBatch(db: AppSupabaseClient, topicId: string, opts: { includePending?: boolean } = {}) {
    const exams = await flaggedExams(db);
    if (!exams) return { ok: false, code: "DB_ERROR", error: "The exams could not be read." } as BatchFail;
    const { data: qs, error } = await db
      .from("questions")
      .select("id, exam_id, canonical_topic_id, subtopic_id, status, question_versions(id, version_number, language, question_text)")
      .eq("canonical_topic_id", topicId)
      .in("exam_id", exams.map((e) => e.id))
      .is("subtopic_id", null)
      .order("id")
      .limit(1000);
    if (error) return { ok: false, code: "DB_ERROR", error: "The questions could not be read." } as BatchFail;
    const rows = rowsOf<QuestionRow>(qs);
    const [subs, nodes, pending] = await Promise.all([loadSubtopics(db, [topicId]), loadNodes(db, [topicId]), loadPending(db)]);
    if (!subs || !nodes || !pending) return { ok: false, code: "DB_ERROR", error: "The topic could not be read." } as BatchFail;
    const topic = nodes.get(topicId);
    if (!topic) return { ok: false, code: "VALIDATION", error: "Unknown topic." } as BatchFail;
    const root = topic.root_subject_id ? (await loadNodes(db, [topic.root_subject_id]))?.get(topic.root_subject_id) : null;
    const ids = new Set(rows.map((r) => r.id));
    const myPending = pending.filter((p) => ids.has(p.question_id));
    const withPending = new Set(myPending.map((p) => p.question_id));
    return {
      ok: true as const,
      topicName: topic.name,
      subjectName: root?.name ?? "",
      subtopics: subs.map((s) => ({ id: s.id, name: s.name })).sort((a, b) => a.name.localeCompare(b.name)),
      questions: opts.includePending ? rows : rows.filter((r) => !withPending.has(r.id)),
      pending: myPending,
    };
  }

  private static async vocabulary(db: AppSupabaseClient, subs: NodeRow[]): Promise<SubtopicVocab[] | null> {
    const ids = subs.map((s) => s.id);
    const aliases = new Map<string, string[]>();
    const outlines = new Map<string, string[]>();
    for (let i = 0; i < ids.length; i += 200) {
      const part = ids.slice(i, i + 200);
      const [a, o] = await Promise.all([
        db.from("taxonomy_node_aliases").select("node_id, alias").in("node_id", part).limit(5000),
        db.from("taxonomy_node_outlines").select("node_id, items").in("node_id", part).limit(5000),
      ]);
      if (a.error || o.error) return null;
      for (const r of (a.data ?? []) as { node_id: string; alias: string }[]) aliases.set(r.node_id, [...(aliases.get(r.node_id) ?? []), r.alias]);
      for (const r of (o.data ?? []) as { node_id: string; items: string[] }[]) outlines.set(r.node_id, r.items ?? []);
    }
    return subs.map((s) => ({ id: s.id, topicId: s.parent_id as string, name: s.name, nameHi: s.name_hi, aliases: aliases.get(s.id) ?? [], outline: outlines.get(s.id) ?? [] }));
  }

  /** the LATEST version's stem + options (in order) + explanation of each question */
  private static async questionTexts(db: AppSupabaseClient, rows: QuestionRow[]): Promise<QuestionText[] | null> {
    const versionOf = new Map<string, { vid: string; topicId: string; stem: string }>();
    for (const r of rows) {
      const v = latest(r);
      if (v) versionOf.set(v.id, { vid: v.id, topicId: r.canonical_topic_id, stem: v.question_text });
    }
    const vids = [...versionOf.keys()];
    const options = new Map<string, { k: number; t: string }[]>();
    const expl = new Map<string, string | null>();
    for (let i = 0; i < vids.length; i += 100) {
      const part = vids.slice(i, i + 100);
      const [o, a] = await Promise.all([
        db.from("question_options").select("question_version_id, option_text, order_index").in("question_version_id", part).limit(1000),
        db.from("question_answers").select("question_version_id, explanation_md").in("question_version_id", part).limit(1000),
      ]);
      if (o.error || a.error) return null;
      for (const r of (o.data ?? []) as { question_version_id: string; option_text: string; order_index: number }[]) {
        options.set(r.question_version_id, [...(options.get(r.question_version_id) ?? []), { k: r.order_index, t: r.option_text }]);
      }
      for (const r of (a.data ?? []) as { question_version_id: string; explanation_md: string | null }[]) expl.set(r.question_version_id, r.explanation_md);
    }
    const out: QuestionText[] = [];
    for (const r of rows) {
      const v = latest(r);
      if (!v) continue;
      out.push({
        id: r.id,
        topicId: r.canonical_topic_id,
        stem: v.question_text,
        options: (options.get(v.id) ?? []).sort((x, y) => x.k - y.k).map((x) => x.t),
        explanation: expl.get(v.id) ?? null,
      });
    }
    return out;
  }
}

/** the apply items, checked before the RPC (the database checks everything again) */
export function validateApplyItems(items: unknown): { ok: true; items: Record<string, string>[] } | { ok: false; error: string } {
  if (!Array.isArray(items) || items.length === 0) return { ok: false, error: "Select at least one question." };
  if (items.length > APPLY_MAX) return { ok: false, error: `At most ${APPLY_MAX} questions at a time.` };
  const out: Record<string, string>[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const it = (raw ?? {}) as Partial<ApplyItem>;
    if (!isUuid(it.questionId) || !(APPLY_ACTIONS as readonly string[]).includes(String(it.action))) return { ok: false, error: "A selected row is not valid. Reload the page." };
    if (seen.has(it.questionId.toLowerCase())) return { ok: false, error: "A question is selected twice." };
    seen.add(it.questionId.toLowerCase());
    const row: Record<string, string> = { question_id: it.questionId, action: String(it.action) };
    if (it.suggestionId != null) {
      if (!isUuid(it.suggestionId)) return { ok: false, error: "A selected row is not valid. Reload the page." };
      row.suggestion_id = it.suggestionId;
    }
    if (it.subtopicId != null && it.action !== "skip") {
      if (!isUuid(it.subtopicId)) return { ok: false, error: "Choose a subtopic." };
      row.subtopic_id = it.subtopicId;
    }
    if ((it.action === "approve" || it.action === "skip") && !row.suggestion_id) return { ok: false, error: "Approve and skip need a suggestion." };
    if (it.action === "change" && !row.subtopic_id) return { ok: false, error: "Choose the subtopic for every changed question." };
    out.push(row);
  }
  return { ok: true, items: out };
}

/** the database refusals of fn_question_subtopic_apply as plain sentences; never raw SQL */
export function mapApplyError(message: string | undefined): { code: string; error: string } {
  const m = String(message || "");
  if (m.includes("SUBTOPIC_NOT_IN_TOPIC")) return { code: "SUBTOPIC_NOT_IN_TOPIC", error: "A chosen subtopic does not belong to the question's topic. Nothing was saved." };
  if (m.includes("SUGGESTION_NOT_PENDING")) return { code: "SUGGESTION_NOT_PENDING", error: "A suggestion was already reviewed by someone else. Reload the page. Nothing was saved." };
  if (m.includes("QUESTION_NOT_FOUND")) return { code: "VALIDATION", error: "A question no longer exists. Reload the page. Nothing was saved." };
  if (m.includes("SUBTOPIC_APPLY")) return { code: "VALIDATION", error: "The selection is not valid. Reload the page. Nothing was saved." };
  if (m.includes("QF_ACTOR_REQUIRED")) return { code: "UNAUTHORIZED", error: "Sign in again." };
  return { code: "DB_ERROR", error: "The change could not be saved. Please try again." };
}
