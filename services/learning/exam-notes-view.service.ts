import "server-only";

import { guardAdminAction } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { pageAll } from "@/lib/supabase/page-all";
import { QA_RUN_SLUG_LIKE } from "@/lib/qa/fixtures";
import { sectionsFromSyllabus, type CoverageSection, type SyllabusNodeLite } from "@/lib/learning/coverage-view";

/**
 * ADMIN-UX-7 (/admin/exams/notes): the extra READS of the redesigned notes screen, kept apart from coverage.service.ts and
 * lib/learning/coverage.ts (both stay byte-identical to main: ADMIN-UX-4 C-01 and the live gate EXAM-INTAKE-E2 L-1a pin
 * them). Read only, admin only (the page calls requireAdminPage first; this checks the admin guard again), service-role
 * client after the guard — the same model as CoverageService / coverage-sections.service. Nothing here writes, and
 * nothing changes what students see. Tables: the ones those readers already read.
 *   - sections: which syllabus SECTION (else PAPER) each mapped master node sits under (the Coverage & launch split),
 *     for the exam's published syllabus of the cycle the course uses (the same version filter as CoverageService.forExam)
 *   - expected questions per master node: from the syllabus units mapped to it (the unit with the highest maximum)
 *   - the master-tree path names of each node (its ancestors, top first), QA run topics left out
 */
type Result<T> = { success: true; data: T } | { success: false; error: string };

export interface NoteExtras {
  sections: CoverageSection[];
  expected: Record<string, { min: number | null; max: number | null }>;
  pathNames: Record<string, string[]>;
}

type UnitRow = SyllabusNodeLite & { expected_questions_min: number | null; expected_questions_max: number | null };

export async function loadNoteExtras(examId: string, cycleId: string | null, nodeIds: string[]): Promise<Result<NoteExtras>> {
  const auth = await guardAdminAction({ permission: "lessons.edit" });
  if (!auth.ok) return { success: false, error: "Unauthorized." };
  const c = createAdminServerSupabaseClient();
  let vq = c.from("exam_syllabus_versions").select("id").eq("exam_id", examId).eq("status", "PUBLISHED").eq("is_active", true);
  vq = cycleId ? vq.eq("exam_cycle_id", cycleId) : vq.is("exam_cycle_id", null);
  const [versions, tree] = await Promise.all([
    vq,
    pageAll<{ id: string; parent_id: string | null; name: string }>((from, to) =>
      c.from("canonical_taxonomy_nodes").select("id, parent_id, name").not("slug", "like", QA_RUN_SLUG_LIKE).order("id").range(from, to),
    ),
  ]);
  if (versions.error || tree.error || tree.truncated) return { success: false, error: "Could not load the topic details." };
  const versionIds = (versions.data || []).map((v) => v.id);
  const units = versionIds.length
    ? await pageAll<UnitRow>((from, to) =>
        c
          .from("exam_syllabus_nodes")
          .select("id, parent_node_id, node_kind, raw_title, display_order, expected_questions_min, expected_questions_max, exam_syllabus_canonical_mappings(canonical_node_id)")
          .in("syllabus_version_id", versionIds)
          .order("id")
          .range(from, to),
      )
    : { data: [] as UnitRow[], error: null, truncated: false };
  if (units.error || units.truncated) return { success: false, error: "Could not load the topic details." };

  const wanted = new Set(nodeIds);
  const expected: NoteExtras["expected"] = {};
  for (const u of units.data) {
    if (u.expected_questions_min === null && u.expected_questions_max === null) continue;
    for (const m of u.exam_syllabus_canonical_mappings ?? []) {
      const id = m.canonical_node_id;
      if (!id || !wanted.has(id)) continue;
      const prev = expected[id];
      const top = u.expected_questions_max ?? u.expected_questions_min ?? 0;
      if (!prev || top > (prev.max ?? prev.min ?? 0)) expected[id] = { min: u.expected_questions_min, max: u.expected_questions_max };
    }
  }

  const byId = new Map(tree.data.map((n) => [n.id, n]));
  const pathNames: NoteExtras["pathNames"] = {};
  for (const id of nodeIds) {
    const names: string[] = [];
    for (let p = byId.get(id)?.parent_id ?? null, i = 0; p && i < 8; p = byId.get(p)?.parent_id ?? null, i++) {
      const n = byId.get(p);
      if (!n) break;
      names.unshift(n.name);
    }
    pathNames[id] = names;
  }
  return { success: true, data: { sections: sectionsFromSyllabus(units.data), expected, pathNames } };
}
