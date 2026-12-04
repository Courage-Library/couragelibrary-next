/**
 * EXAM-INTAKE-1 E2 (owner rule 2, 2026-12-04): which exams a master node belongs to — EXPLICIT MAPPINGS ONLY, the same
 * rule as the course outline (fn_exam_course_outline, migration 154):
 *   - a node belongs to exam E when E's PUBLISHED, active syllabus (the cycle the course uses: the exam-wide version
 *     first, else the latest published) maps the node itself, or
 *   - the node is an active CONCEPT whose parent is mapped there.
 * A TOPIC mapping no longer pulls in its subtopics, and a subtopic mapping no longer lists the exam on its topic's page.
 * Server-only (service-role reads after the caller's own checks; published data only). Pure helpers are exported for
 * the offline gate.
 */
import "server-only";
import { must } from "@/lib/data/read-error";
import type { AppSupabaseClient } from "@/lib/supabase/types";

export interface MembershipVersion {
  id: string;
  examId: string;
  cycleId: string | null;
  publishedAt: string | null;
  tier: string | null;
}

/** The node ids whose mapping puts `node` in an exam: the node itself, plus the parent of a CONCEPT. */
export function membershipIds(node: { id: string; nodeType: string; parentId: string | null }): string[] {
  return node.nodeType === "CONCEPT" && node.parentId ? [node.id, node.parentId] : [node.id];
}

/**
 * Per exam, the cycle its course reads (fn_exam_course_outline with no cycle asked): the exam-wide version (cycle null)
 * first, else the most recently published one. Returns examId → the chosen cycle (null = exam-wide).
 */
export function courseCycleByExam(versions: MembershipVersion[]): Map<string, string | null> {
  const best = new Map<string, MembershipVersion>();
  for (const v of versions) {
    const cur = best.get(v.examId);
    const better =
      !cur ||
      (v.cycleId === null && cur.cycleId !== null) ||
      ((v.cycleId === null) === (cur.cycleId === null) && String(v.publishedAt ?? "") > String(cur.publishedAt ?? ""));
    if (better) best.set(v.examId, v);
  }
  return new Map([...best.entries()].map(([examId, v]) => [examId, v.cycleId]));
}

export interface MembershipUnit {
  /** exam_syllabus_nodes id of the mapped syllabus node */
  unitId: string;
  versionId: string;
  examId: string;
  tier: string | null;
}

/**
 * The PUBLISHED syllabus nodes (of the course cycle of each exam) that put this node in an exam. `examId` limits the
 * read to one exam. An empty list = the node is in no exam's course.
 */
export async function explicitExamUnits(
  admin: AppSupabaseClient,
  node: { id: string; nodeType: string; parentId: string | null },
  examId?: string,
): Promise<MembershipUnit[]> {
  const ids = membershipIds(node);
  const maps = must(await admin.from("exam_syllabus_canonical_mappings").select("syllabus_node_id").in("canonical_node_id", ids), "syllabus mappings");
  const unitIds = [...new Set((maps || []).map((m) => m.syllabus_node_id))];
  if (!unitIds.length) return [];
  const units = must(await admin.from("exam_syllabus_nodes").select("id, syllabus_version_id").in("id", unitIds), "syllabus units");
  const versionIds = [...new Set((units || []).map((u) => u.syllabus_version_id))];
  if (!versionIds.length) return [];
  let q = admin.from("exam_syllabus_versions").select("id, exam_id").in("id", versionIds).eq("status", "PUBLISHED").eq("is_active", true);
  if (examId) q = q.eq("exam_id", examId);
  const hit = must(await q, "syllabus versions");
  const examIds = [...new Set((hit || []).map((v) => v.exam_id))];
  if (!examIds.length) return [];
  // every PUBLISHED version of those exams: the course reads ONE cycle per exam
  const all = must(
    await admin.from("exam_syllabus_versions").select("id, exam_id, exam_cycle_id, published_at, tier").in("exam_id", examIds).eq("status", "PUBLISHED").eq("is_active", true),
    "published syllabus versions",
  );
  const versions: MembershipVersion[] = (all || []).map((v) => ({ id: v.id, examId: v.exam_id, cycleId: v.exam_cycle_id, publishedAt: v.published_at, tier: v.tier }));
  const cycleOf = courseCycleByExam(versions);
  const courseVersion = new Map(versions.filter((v) => cycleOf.has(v.examId) && cycleOf.get(v.examId) === v.cycleId).map((v) => [v.id, v]));
  return (units || [])
    .filter((u) => courseVersion.has(u.syllabus_version_id))
    .map((u) => {
      const v = courseVersion.get(u.syllabus_version_id) as MembershipVersion;
      return { unitId: u.id, versionId: v.id, examId: v.examId, tier: v.tier };
    });
}
