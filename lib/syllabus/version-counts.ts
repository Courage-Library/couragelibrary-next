/**
 * ADMIN-UX-2 (owner decision 134): the four count tiles of a LIVE syllabus version on /admin/syllabus — Subjects, Topics,
 * Subtopics, Questions linked. Read-only, server-side, no new database objects.
 *
 * 1. fn_exam_syllabus_read_model(exam, cycle) — the same read model the student pages use. Used ONLY when the version
 *    it picked is the card's version (it picks one published version per exam / cycle; with several live tiers it can
 *    pick another one).
 * 2. Otherwise the exact-version fallback, with the same definitions as the read model (migration 159):
 *    - topics            DISTINCT mapping.topic_id of the version's nodes (mappings with a canonical node)
 *    - subtopics         DISTINCT mapping.canonical_node_id whose canonical_node_type is SUBTOPIC
 *    - subjects          DISTINCT root_subject_id of those topics
 *    - questions linked  published questions of THIS exam whose canonical_topic_id is one of those topics
 * Any failed or cut-short read → null (the tiles show "—"), never a partial number.
 */
import { pageAll } from "@/lib/supabase/page-all";
import type { AppSupabaseClient } from "@/lib/supabase/types";

export interface SyllabusVersionCounts {
  subjects: number;
  topics: number;
  subtopics: number;
  questionsLinked: number;
}

const CHUNK = 100;
const chunks = <T,>(xs: T[]): T[][] => Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) => xs.slice(i * CHUNK, (i + 1) * CHUNK));
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Counts from a read-model result — null unless it is AVAILABLE and describes exactly `versionId`. Pure. */
export function countsFromReadModel(model: unknown, versionId: string): SyllabusVersionCounts | null {
  const m = obj(model);
  if (!m || m.state !== "AVAILABLE" || obj(m.version)?.id !== versionId) return null;
  const totals = obj(m.totals);
  const topics = num(totals?.topics);
  const questionsLinked = num(totals?.published_questions);
  if (topics === null || questionsLinked === null || !Array.isArray(m.nodes)) return null;
  const subjects = new Set<string>();
  const subtopics = new Set<string>();
  for (const n of m.nodes) {
    const list = obj(n)?.topics;
    if (!Array.isArray(list)) continue;
    for (const t of list) {
      const x = obj(t);
      if (typeof x?.subject_id === "string") subjects.add(x.subject_id);
      if (x?.node_type === "SUBTOPIC" && typeof x.node_id === "string") subtopics.add(x.node_id);
    }
  }
  return { subjects: subjects.size, topics, subtopics: subtopics.size, questionsLinked };
}

type MappingRow = { topic_id: string | null; canonical_node_id: string | null; canonical_node_type: string | null };

/** The fallback's arithmetic on already-read rows. Pure. */
export function countsFromRows(mappings: MappingRow[], subjectOf: Map<string, string | null>, questionsLinked: number): SyllabusVersionCounts {
  const live = mappings.filter((r) => r.canonical_node_id);
  const topics = new Set(live.map((r) => r.topic_id).filter((t): t is string => Boolean(t)));
  const subtopics = new Set(live.filter((r) => r.canonical_node_type === "SUBTOPIC").map((r) => r.canonical_node_id as string));
  const subjects = new Set([...topics].map((t) => subjectOf.get(t)).filter((s): s is string => Boolean(s)));
  return { subjects: subjects.size, topics: topics.size, subtopics: subtopics.size, questionsLinked };
}

/** The exact-version fallback (session client: the admin / staff read policies the page already relies on). */
export async function loadExactVersionCounts(supabase: AppSupabaseClient, examId: string, versionId: string): Promise<SyllabusVersionCounts | null> {
  const nodes = await pageAll((from, to) =>
    supabase
      .from("exam_syllabus_nodes")
      .select("id, exam_syllabus_canonical_mappings(topic_id, canonical_node_id, canonical_node_type)")
      .eq("syllabus_version_id", versionId)
      .order("id")
      .range(from, to),
  );
  if (nodes.error || nodes.truncated) return null;
  const mappings: MappingRow[] = nodes.data.flatMap((n) => n.exam_syllabus_canonical_mappings ?? []);
  const topicIds = [...new Set(mappings.filter((r) => r.canonical_node_id && r.topic_id).map((r) => r.topic_id as string))];

  const subjectOf = new Map<string, string | null>();
  let questionsLinked = 0;
  for (const ids of chunks(topicIds)) {
    const [tax, q] = await Promise.all([
      supabase.from("canonical_taxonomy_nodes").select("id, root_subject_id").in("id", ids),
      supabase.from("questions").select("id", { count: "exact", head: true }).eq("status", "published").eq("exam_id", examId).in("canonical_topic_id", ids),
    ]);
    if (tax.error || q.error || q.count === null) return null;
    for (const t of tax.data ?? []) subjectOf.set(t.id, t.root_subject_id);
    questionsLinked += q.count; // the chunks are disjoint, so the sum is exact
  }
  return countsFromRows(mappings, subjectOf, questionsLinked);
}

/** Read model first; the exact-version fallback when it describes another version (or fails). */
export async function loadLiveVersionCounts(
  supabase: AppSupabaseClient,
  version: { id: string; exam_id: string; exam_cycle_id: string | null },
): Promise<SyllabusVersionCounts | null> {
  try {
    const { data, error } = await supabase.rpc("fn_exam_syllabus_read_model", { p_exam_id: version.exam_id, p_exam_cycle_id: version.exam_cycle_id ?? undefined });
    const fromModel = error ? null : countsFromReadModel(data, version.id);
    return fromModel ?? (await loadExactVersionCounts(supabase, version.exam_id, version.id));
  } catch {
    return null;
  }
}

/**
 * ADMIN-UX-2 · Screen 2 ("In bank", owner decision D4): published questions per canonical topic and per subtopic, for the
 * topics a version maps. The SAME definition as the checks' TOPIC_NO_PUBLISHED_QUESTIONS (questions.canonical_topic_id,
 * status 'published', any exam), so a count of 0 and the "no questions" check always agree. Read-only, session client.
 * Any failed or cut-short read → null (the page falls back to the checks' has / has-not), never a partial number.
 */
export async function loadTopicQuestionCounts(
  supabase: AppSupabaseClient,
  topicIds: string[],
): Promise<{ byTopic: Record<string, number>; bySubtopic: Record<string, number> } | null> {
  const byTopic: Record<string, number> = {};
  const bySubtopic: Record<string, number> = {};
  try {
    for (const ids of chunks([...new Set(topicIds)])) {
      const rows = await pageAll((from, to) =>
        supabase.from("questions").select("id, canonical_topic_id, subtopic_id").eq("status", "published").in("canonical_topic_id", ids).order("id").range(from, to),
      );
      if (rows.error || rows.truncated) return null;
      for (const q of rows.data) {
        byTopic[q.canonical_topic_id] = (byTopic[q.canonical_topic_id] ?? 0) + 1;
        if (q.subtopic_id) bySubtopic[q.subtopic_id] = (bySubtopic[q.subtopic_id] ?? 0) + 1;
      }
    }
    return { byTopic, bySubtopic };
  } catch {
    return null;
  }
}
