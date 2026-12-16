import "server-only";
import type { AppSupabaseClient } from "@/lib/supabase/types";
import { pageAll } from "@/lib/supabase/page-all";
import type { SubtopicVocab } from "@/lib/questions/subtopic-suggest";
import { groupImports, type ImportBatchRow, type RecentImport } from "@/lib/admin/bulk-check";

/**
 * BULK-IMPORTER-2 (decision 157) — the bulk importer page's READ-ONLY data. Strictly selects: no insert / update /
 * delete / upsert / rpc (gate BULK-IMPORTER-2 B-03). The import itself is unchanged (importBulkQuestionsAction →
 * the 5 gates → fn_import_question_drafts); nothing here is ever sent to it except a subtopic id the person confirmed.
 * Call ONLY after the page / action guard, with the service-role client (question_import_batches and
 * question_version_authoring are service-role tables).
 */

type Db = AppSupabaseClient;

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SubjectVocab {
  /** the section's topics — the SAME table and is_active rule the importer matches a topic name against */
  topics: Array<{ id: string; name: string; slug: string; aliases: string[] }>;
  /** their active subtopics with the keyword vocabulary (name, aliases, outline) for the suggestion */
  subtopics: SubtopicVocab[];
}

/** node id → its other names (every one, or null when a read failed or was cut short) */
async function readAliases(db: Db, nodeIds: string[]): Promise<Map<string, string[]> | null> {
  const out = new Map<string, string[]>();
  for (let i = 0; i < nodeIds.length; i += 200) {
    const part = nodeIds.slice(i, i + 200);
    const r = await pageAll<{ node_id: string; alias: string }>((from, to) =>
      db.from("taxonomy_node_aliases").select("node_id, alias").in("node_id", part).order("id").range(from, to),
    );
    if (r.error || r.truncated) return null;
    for (const a of r.data) out.set(a.node_id, [...(out.get(a.node_id) ?? []), a.alias]);
  }
  return out;
}

/** A section's topics + subtopics (+ aliases and outlines) — for topic ✓ / ✗, Pick and the suggested subtopic. */
export async function loadSubjectVocab(db: Db, subjectId: string): Promise<SubjectVocab | null> {
  if (!UUID_RE.test(subjectId)) return null;
  const t = await db.from("topics").select("id, name, slug").eq("subject_id", subjectId).eq("is_active", true).order("name").limit(1000);
  if (t.error) return null;
  const rows = (t.data ?? []) as Array<{ id: string; name: string; slug: string }>;
  if (rows.length === 0) return { topics: [], subtopics: [] };
  const topicAliases = await readAliases(db, rows.map((r) => r.id));
  if (!topicAliases) return null;
  const topics = rows.map((r) => ({ id: r.id, name: r.name, slug: r.slug ?? "", aliases: topicAliases.get(r.id) ?? [] }));

  const subs: Array<{ id: string; name: string; topic_id: string }> = [];
  for (let i = 0; i < topics.length; i += 200) {
    const part = topics.slice(i, i + 200).map((x) => x.id);
    const r = await pageAll<{ id: string; name: string; topic_id: string }>((from, to) =>
      db.from("subtopics").select("id, name, topic_id").in("topic_id", part).eq("is_active", true).order("id").range(from, to),
    );
    if (r.error || r.truncated) return null;
    subs.push(...r.data);
  }

  const outlines = new Map<string, string[]>();
  const ids = subs.map((s) => s.id);
  const aliases = await readAliases(db, ids);
  if (!aliases) return null;
  for (let i = 0; i < ids.length; i += 200) {
    const part = ids.slice(i, i + 200);
    const o = await db.from("taxonomy_node_outlines").select("node_id, items").in("node_id", part).limit(1000);
    if (o.error) return null;
    for (const r of (o.data ?? []) as Array<{ node_id: string; items: string[] | null }>) outlines.set(r.node_id, r.items ?? []);
  }
  return {
    topics,
    subtopics: subs.map((s) => ({ id: s.id, topicId: s.topic_id, name: s.name, nameHi: null, aliases: aliases.get(s.id) ?? [], outline: outlines.get(s.id) ?? [] })),
  };
}

/**
 * The batches of the import this person just ran: bulk-import (CSV_IMPORT) batches they created since the import
 * started. The import action does not return batch ids (it is byte-pinned), so the page asks afterwards.
 */
export async function loadImportBatchIds(db: Db, actorId: string, sinceIso: string): Promise<string[] | null> {
  const r = await db
    .from("question_import_batches")
    .select("id")
    .eq("origin", "CSV_IMPORT")
    .eq("created_by", actorId)
    .gte("created_at", sinceIso)
    .order("created_at", { ascending: false })
    .limit(200);
  if (r.error) return null;
  return ((r.data ?? []) as Array<{ id: string }>).map((x) => x.id);
}

const RECENT_BATCHES = 300;
const OPEN: ReadonlySet<string> = new Set(["DRAFT", "IN_REVIEW", "CHANGES_REQUESTED"]);

/**
 * Recent imports (everyone's; `mine` is decided here, so no other person's id leaves the server): the newest
 * bulk-import batches, grouped into imports (same person, exam and section, within ~10 minutes), with
 * approved (APPROVED + PUBLISHED) / total. Both count QUESTIONS, each once (IMPORTER-POLISH-A): when a revision is
 * published the imported version is superseded, and the revision has no batch — the question is still approved.
 */
export async function loadRecentImports(db: Db, viewerId: string, limit = 10): Promise<RecentImport[] | null> {
  const b = await db
    .from("question_import_batches")
    .select("id, target_exam_id, target_topic_id, created_by, created_at")
    .eq("origin", "CSV_IMPORT")
    .order("created_at", { ascending: false })
    .limit(RECENT_BATCHES);
  if (b.error) return null;
  const batches = (b.data ?? []) as Array<{ id: string; target_exam_id: string | null; target_topic_id: string; created_by: string | null; created_at: string }>;
  if (batches.length === 0) return [];

  const examIds = [...new Set(batches.map((x) => x.target_exam_id).filter((x): x is string => !!x))];
  const topicIds = [...new Set(batches.map((x) => x.target_topic_id))];
  const [ex, tp] = await Promise.all([
    examIds.length ? db.from("exams").select("id, title").in("id", examIds) : Promise.resolve({ data: [], error: null }),
    db.from("topics").select("id, subject_id").in("id", topicIds),
  ]);
  if (ex.error || tp.error) return null;
  const examTitle = new Map(((ex.data ?? []) as Array<{ id: string; title: string }>).map((e) => [e.id, e.title]));
  const subjectOf = new Map(((tp.data ?? []) as Array<{ id: string; subject_id: string | null }>).map((t) => [t.id, t.subject_id]));
  const subjectIds = [...new Set([...subjectOf.values()].filter((x): x is string => !!x))];
  const sj = subjectIds.length ? await db.from("canonical_taxonomy_nodes").select("id, name").in("id", subjectIds) : { data: [], error: null };
  if (sj.error) return null;
  const subjectName = new Map(((sj.data ?? []) as Array<{ id: string; name: string }>).map((s) => [s.id, s.name]));

  const questions = new Map<string, { batchId: string; approved: boolean; open: boolean }>();
  const ids = batches.map((x) => x.id);
  for (let i = 0; i < ids.length; i += 100) {
    const part = ids.slice(i, i + 100);
    const r = await pageAll<{ version_id: string; import_batch_id: string | null; question_versions: { question_id: string; lifecycle_status: string } | null }>((from, to) =>
      db.from("question_version_authoring").select("version_id, import_batch_id, question_versions!inner(question_id, lifecycle_status)").in("import_batch_id", part).order("version_id").range(from, to),
    );
    if (r.error || r.truncated) return null;
    for (const row of r.data) {
      const v = row.question_versions;
      if (!row.import_batch_id || !v) continue;
      const q = questions.get(v.question_id) ?? { batchId: row.import_batch_id, approved: false, open: false };
      if (v.lifecycle_status === "APPROVED" || v.lifecycle_status === "PUBLISHED") q.approved = true;
      if (OPEN.has(v.lifecycle_status)) q.open = true;
      questions.set(v.question_id, q);
    }
  }
  // the imported version is no longer open or approved (superseded, retired, rejected): look at the question's other
  // versions. A question has at most ONE open version, so an open imported version never has another one beside it.
  const closed = [...questions].filter(([, q]) => !q.approved && !q.open).map(([id]) => id);
  for (let i = 0; i < closed.length; i += 100) {
    const part = closed.slice(i, i + 100);
    const r = await pageAll<{ id: string; question_id: string }>((from, to) =>
      db.from("question_versions").select("id, question_id").in("question_id", part).in("lifecycle_status", ["APPROVED", "PUBLISHED"]).order("id").range(from, to),
    );
    if (r.error || r.truncated) return null;
    for (const row of r.data) {
      const q = questions.get(row.question_id);
      if (q) q.approved = true;
    }
  }
  const counts = new Map<string, { total: number; approved: number }>();
  for (const q of questions.values()) {
    const c = counts.get(q.batchId) ?? { total: 0, approved: 0 };
    c.total += 1;
    if (q.approved) c.approved += 1;
    counts.set(q.batchId, c);
  }

  const rows: ImportBatchRow[] = batches.map((x) => {
    const subj = subjectOf.get(x.target_topic_id) ?? null;
    return {
      id: x.id,
      createdAt: x.created_at,
      who: x.created_by ?? "",
      mine: !!x.created_by && x.created_by === viewerId,
      examTitle: (x.target_exam_id && examTitle.get(x.target_exam_id)) || "No exam",
      sectionName: (subj && subjectName.get(subj)) || "",
      total: counts.get(x.id)?.total ?? 0,
      approved: counts.get(x.id)?.approved ?? 0,
    };
  });
  return groupImports(rows).slice(0, limit);
}
