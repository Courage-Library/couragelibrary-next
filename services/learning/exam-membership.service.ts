/**
 * EXAM-INTAKE-1 E2 (owner rule 2, 2026-12-04): which exams a master node belongs to — EXPLICIT MAPPINGS ONLY, the same
 * rule as the course outline (fn_exam_course_outline, migration 154):
 *   - a node belongs to exam E when E's PUBLISHED, active syllabus (the cycle the course uses: the exam-wide version
 *     first, else the latest published) maps the node itself, or
 *   - the node is an active CONCEPT whose parent is mapped there.
 * Explicit applies DOWNWARD (content: course, lesson lists, counts, prompts): a TOPIC mapping does not pull in its
 * subtopics. LABELS go UPWARD (owner, 2026-12-04): coveringExamUnits — an exam covers a node it maps OR whose descendant
 * it maps, so a topic page names the exam when the exam maps one of its subtopics.
 * Server-only (service-role reads after the caller's own checks; published data only). Pure helpers are exported for
 * the offline gate.
 */
import "server-only";
import { must } from "@/lib/data/read-error";
import type { AppSupabaseClient } from "@/lib/supabase/types";
import { pageAll } from "@/lib/supabase/page-all";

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

/** One unit, with the master node whose mapping it is (for the "mapped children" list of a topic page). */
export interface CoverageUnit extends MembershipUnit {
  canonicalId: string;
}

/**
 * The PUBLISHED syllabus nodes (of the course cycle of each exam) that map any of `ids`. `examId` limits the read to
 * one exam. In-lists are chunked at 200 (Max rows = 1000 is never changed).
 */
async function unitsForIds(admin: AppSupabaseClient, ids: string[], examId?: string): Promise<CoverageUnit[]> {
  const maps: { syllabus_node_id: string; canonical_node_id: string | null }[] = [];
  for (let k = 0; k < ids.length; k += 200) {
    maps.push(...(must(await admin.from("exam_syllabus_canonical_mappings").select("syllabus_node_id, canonical_node_id").in("canonical_node_id", ids.slice(k, k + 200)), "syllabus mappings") || []));
  }
  const unitIds = [...new Set(maps.map((m) => m.syllabus_node_id))];
  if (!unitIds.length) return [];
  const units: { id: string; syllabus_version_id: string }[] = [];
  for (let k = 0; k < unitIds.length; k += 200) {
    units.push(...(must(await admin.from("exam_syllabus_nodes").select("id, syllabus_version_id").in("id", unitIds.slice(k, k + 200)), "syllabus units") || []));
  }
  const versionIds = [...new Set(units.map((u) => u.syllabus_version_id))];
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
  const versionOfUnit = new Map(units.map((u) => [u.id, u.syllabus_version_id]));
  const out: CoverageUnit[] = [];
  for (const m of maps) {
    const v = courseVersion.get(versionOfUnit.get(m.syllabus_node_id) ?? "");
    if (v && m.canonical_node_id) out.push({ unitId: m.syllabus_node_id, versionId: v.id, examId: v.examId, tier: v.tier, canonicalId: m.canonical_node_id });
  }
  return out;
}

/**
 * CONTENT (course, lesson lists, counts, prompts) — EXPLICIT, downward never: the PUBLISHED syllabus nodes that put this
 * node in an exam's course (the node itself, or the parent of a CONCEPT). An empty list = the node is in no course.
 */
export async function explicitExamUnits(
  admin: AppSupabaseClient,
  node: { id: string; nodeType: string; parentId: string | null },
  examId?: string,
): Promise<MembershipUnit[]> {
  const seen = new Set<string>();
  const out: MembershipUnit[] = [];
  for (const u of await unitsForIds(admin, membershipIds(node), examId)) {
    if (seen.has(u.unitId)) continue;
    seen.add(u.unitId);
    out.push({ unitId: u.unitId, versionId: u.versionId, examId: u.examId, tier: u.tier });
  }
  return out;
}

export interface CoverageNode {
  id: string;
  parentId: string | null;
  name: string;
  nodeType: string;
  hierarchyPath: string;
  displayOrder: number;
}

/**
 * LABELS (which exams a lesson page names, whether /exams/<exam>/<path> renders) — UPWARD (owner, 2026-12-04): an exam
 * covers a node when it covers it explicitly (explicitExamUnits) OR maps any of its descendants. `units` carry the
 * mapped master node; `descendants` = the node's active, public branch (scoped by "<path>.%" and paged).
 */
export async function coveringExamUnits(
  admin: AppSupabaseClient,
  node: { id: string; nodeType: string; parentId: string | null; hierarchyPath: string },
  examId?: string,
): Promise<{ units: CoverageUnit[]; descendants: CoverageNode[] }> {
  const like = `${node.hierarchyPath.replace(/[\\%_]/g, (ch) => `\\${ch}`)}.%`;
  const desc = await pageAll(
    (from, to) => admin.from("canonical_taxonomy_nodes").select("id, parent_id, name, node_type, hierarchy_path, display_order").like("hierarchy_path", like).eq("is_active", true).eq("is_internal", false).order("id").range(from, to),
    5000,
  );
  if (desc.error) throw new Error("taxonomy descendants");
  const descendants: CoverageNode[] = desc.data.map((d) => ({ id: d.id, parentId: d.parent_id, name: d.name, nodeType: d.node_type, hierarchyPath: d.hierarchy_path, displayOrder: d.display_order ?? 0 }));
  const units = await unitsForIds(admin, [...new Set([...membershipIds(node), ...descendants.map((d) => d.id)])], examId);
  return { units, descendants };
}

/**
 * The direct children of `nodeId` that the exam maps, themselves or through a mapped descendant — never an unmapped
 * sibling. The subtopic a flagged topic serves (`lessonNodeId`) IS this page, so it is not listed. Display order.
 */
export function mappedChildren(nodeId: string, lessonNodeId: string, descendants: CoverageNode[], cover: CoverageUnit[]): CoverageNode[] {
  const byId = new Map(descendants.map((d) => [d.id, d]));
  const picked = new Set<string>();
  for (const u of cover) {
    let cur = byId.get(u.canonicalId);
    for (let hop = 0; cur && cur.parentId !== nodeId && hop < 8; hop++) cur = byId.get(cur.parentId ?? "");
    if (cur && cur.parentId === nodeId && cur.id !== lessonNodeId) picked.add(cur.id);
  }
  return descendants.filter((d) => picked.has(d.id)).sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
}
