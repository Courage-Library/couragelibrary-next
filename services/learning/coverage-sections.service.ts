import "server-only";

import { guardAdminAction } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { pageAll } from "@/lib/supabase/page-all";
import { sectionsFromSyllabus, type CoverageSection, type SyllabusNodeLite } from "@/lib/learning/coverage-view";
import type { PickerExam } from "@/lib/admin/exam-picker-core";

/**
 * ADMIN-UX-4 (/admin/coverage): the extra READS of the redesigned coverage page, kept apart from coverage.service.ts
 * (which stays byte-identical to main: the live gate EXAM-INTAKE-E2 L-1a pins every course reader). Read only, admin
 * only (the page calls requireAdminPage first; every function here checks the admin guard again), service-role client
 * after the guard — the same model as CoverageService. Nothing here writes, and nothing changes what students see.
 *   - sections: which syllabus SECTION (else PAPER) each mapped master node sits under, for the exam's published
 *     syllabus of the cycle the course uses (the same version filter as CoverageService.forExam)
 *   - lastLessonAt: the newest publish time of an English lesson among the exam's mapped nodes
 *   - picker: the exams with their category (internal / QA categories left out, as on /admin/syllabus)
 */
type Result<T> = { success: true; data: T } | { success: false; error: string };

async function db() {
  const auth = await guardAdminAction({ permission: ["system.view", "lessons.edit"] });
  return auth.ok ? createAdminServerSupabaseClient() : null;
}

export interface CoverageExtras {
  sections: CoverageSection[];
  lastLessonAt: string | null;
}

export async function loadCoverageExtras(examId: string, cycleId: string | null, nodeIds: string[]): Promise<Result<CoverageExtras>> {
  const c = await db();
  if (!c) return { success: false, error: "Unauthorized." };
  let vq = c.from("exam_syllabus_versions").select("id").eq("exam_id", examId).eq("status", "PUBLISHED").eq("is_active", true);
  vq = cycleId ? vq.eq("exam_cycle_id", cycleId) : vq.is("exam_cycle_id", null);
  const [versions, servable] = await Promise.all([
    vq,
    pageAll<{ node_id: string; published_at: string | null }>((from, to) => c.rpc("fn_servable_node_lessons").select("node_id, published_at").order("document_id").range(from, to)),
  ]);
  if (versions.error || servable.error || servable.truncated) return { success: false, error: "Could not load the syllabus sections." };
  const versionIds = (versions.data || []).map((v) => v.id);
  const nodes = versionIds.length
    ? await pageAll<SyllabusNodeLite>((from, to) =>
        c
          .from("exam_syllabus_nodes")
          .select("id, parent_node_id, node_kind, raw_title, display_order, exam_syllabus_canonical_mappings(canonical_node_id)")
          .in("syllabus_version_id", versionIds)
          .order("id")
          .range(from, to),
      )
    : { data: [] as SyllabusNodeLite[], error: null, truncated: false };
  if (nodes.error || nodes.truncated) return { success: false, error: "Could not load the syllabus sections." };

  const wanted = new Set(nodeIds);
  let lastLessonAt: string | null = null;
  for (const s of servable.data) if (wanted.has(s.node_id) && s.published_at && (!lastLessonAt || s.published_at > lastLessonAt)) lastLessonAt = s.published_at;
  return { success: true, data: { sections: sectionsFromSyllabus(nodes.data), lastLessonAt } };
}

/** The shared exam picker's list: active exams (the coverage list), with categories; internal (QA) exams left out. */
export async function loadCoveragePickerExams(examIds: string[], selectedId: string | null): Promise<Result<PickerExam[]>> {
  const c = await db();
  if (!c) return { success: false, error: "Unauthorized." };
  const [exams, categories] = await Promise.all([
    c.from("exams").select("id, title, is_active, category_id").in("id", examIds.length ? examIds : ["00000000-0000-0000-0000-000000000000"]),
    c.from("exam_categories").select("id, name, display_order, is_internal"),
  ]);
  if (exams.error || categories.error) return { success: false, error: "Could not load the exams." };
  const catOf = new Map((categories.data || []).map((x) => [x.id, x]));
  const list = (exams.data || []).filter((e) => e.id === selectedId || !(e.category_id && catOf.get(e.category_id)?.is_internal));
  return {
    success: true,
    data: list.map((e) => {
      const cat = e.category_id ? catOf.get(e.category_id) : undefined;
      return { id: e.id, title: e.title, isActive: e.is_active, categoryId: cat ? cat.id : null, categoryName: cat?.name ?? null, categoryOrder: cat?.display_order ?? 0 };
    }),
  };
}
