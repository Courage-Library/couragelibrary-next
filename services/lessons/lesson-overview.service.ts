import "server-only";

import { guardAdminAction } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { pageAll } from "@/lib/supabase/page-all";
import { courseCycleByExam, membershipIds, type MembershipVersion } from "@/services/learning/exam-membership.service";
import { examCoverage, loadTree, pathOf, type Ctx } from "@/services/lessons/lesson-authoring.service";
import type { LessonEditorContext, LessonListData, LessonListRow, LessonListSubject } from "@/lib/lessons/admin-types";

/**
 * ADMIN-UX-9 (Admin › Content › Lessons, approved design, decision 145): the READS of the redesigned list and editor. Read only,
 * admin only (the pages call requireAdminPage first; every function here checks the admin guard again), service-role
 * client after the guard — the same model as LessonAdminService. Nothing here writes; save / check / publish are
 * unchanged (LessonAdminService + app/(site)/admin/lessons/actions.ts).
 *   - list: ONE batched read — documents, versions, the master tree, the published syllabus versions, their units with
 *     mappings, the servable lessons — then everything per row in memory (no per-row query; `reads` counts requests)
 *   - Used by: the exams whose PUBLISHED course (the cycle the course reads, courseCycleByExam) maps the lesson's node
 *     itself, or the parent of a CONCEPT (membershipIds) — EXAM-INTAKE-1 E2, the rule of the course outline
 *   - Topics without a lesson: the Coverage rule (CoverageService.forExam + computeCoverage) over every active exam —
 *     mapped, active, non-internal, non-QA master nodes of the course versions with no servable lesson, counted once
 *   - editor: the topic path, the exams (examCoverage, the publish checklist's own reader), the versions of the language
 */
type Result<T> = { success: true; data: T } | { success: false; code: string; error: string };
const fail = <T>(code: string, error: string): Result<T> => ({ success: false, code, error });
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function ctx(): Promise<Ctx | null> {
  const auth = await guardAdminAction({ permission: "lessons.edit" });
  if (!auth.ok) return null;
  return { userId: auth.userId || null, userEmail: auth.userEmail || "unknown", supabase: createAdminServerSupabaseClient() };
}

const newest = (a: string | null, b: string | null | undefined) => (b && (!a || b > a) ? b : a);
const one = <T>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? (x[0] ?? null) : (x ?? null));

export class LessonOverviewService {
  static async list(): Promise<Result<LessonListData>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    const db = c.supabase;
    let reads = 0;
    const counted = <T>(p: PromiseLike<T>): PromiseLike<T> => {
      reads++;
      return p;
    };

    type DocRow = {
      id: string;
      canonical_slug: string;
      status: string;
      current_published_version_id: string | null;
      node_id: string | null;
      is_test_content: boolean;
      updated_at: string | null;
      learning_units: { title: string } | { title: string }[] | null;
      node: { name: string } | { name: string }[] | null;
    };
    type VersionRow = { id: string; document_id: string; version_number: number; content_format: string; review_status: string; is_published: boolean; is_current: boolean; language: string; translated_from_version_id: string | null; updated_at: string | null };
    type SylVersion = { id: string; exam_id: string; exam_cycle_id: string | null; published_at: string | null; tier: string | null; exam: { title: string; is_active: boolean } | { title: string; is_active: boolean }[] | null };

    const [docs, versions, tree, syl, servable] = await Promise.all([
      pageAll<DocRow>((from, to) =>
        counted(
          db
            .from("learning_documents")
            .select("id, canonical_slug, status, current_published_version_id, node_id, is_test_content, updated_at, learning_units(title), node:canonical_taxonomy_nodes!learning_documents_node_id_fkey(name)")
            .order("id")
            .range(from, to),
        ) as PromiseLike<{ data: DocRow[] | null; error: unknown }>,
      ),
      pageAll<VersionRow>((from, to) =>
        counted(
          db
            .from("document_versions")
            .select("id, document_id, version_number, content_format, review_status, is_published, is_current, language, translated_from_version_id, updated_at")
            .order("id")
            .range(from, to),
        ),
      ),
      (reads++, loadTree(c)),
      pageAll<SylVersion>((from, to) =>
        counted(
          db
            .from("exam_syllabus_versions")
            .select("id, exam_id, exam_cycle_id, published_at, tier, exam:exams(title, is_active)")
            .eq("status", "PUBLISHED")
            .eq("is_active", true)
            .order("id")
            .range(from, to),
        ) as PromiseLike<{ data: SylVersion[] | null; error: unknown }>,
      ),
      pageAll<{ node_id: string }>((from, to) => counted(db.rpc("fn_servable_node_lessons").select("node_id").order("document_id").range(from, to)) as PromiseLike<{ data: { node_id: string }[] | null; error: unknown }>),
    ]);
    if (docs.error || docs.truncated || versions.error || versions.truncated || !tree) return fail("DB_ERROR", "Could not load the lessons.");

    // the course of each ACTIVE exam reads ONE cycle (courseCycleByExam, the same choice as fn_exam_course_outline)
    let examsRead = !syl.error && !syl.truncated && !servable.error && !servable.truncated;
    const examTitle = new Map<string, string>();
    const courseVersions = new Map<string, string>(); // version id → exam id
    if (examsRead) {
      const active = syl.data.filter((v) => one(v.exam)?.is_active === true);
      for (const v of active) examTitle.set(v.exam_id, one(v.exam)?.title || "Exam");
      const mv: MembershipVersion[] = active.map((v) => ({ id: v.id, examId: v.exam_id, cycleId: v.exam_cycle_id, publishedAt: v.published_at, tier: v.tier }));
      const cycleOf = courseCycleByExam(mv);
      for (const v of mv) if (cycleOf.has(v.examId) && cycleOf.get(v.examId) === v.cycleId) courseVersions.set(v.id, v.examId);
    }
    type Unit = { id: string; syllabus_version_id: string; exam_syllabus_canonical_mappings: { canonical_node_id: string | null }[] | null };
    const units = examsRead && courseVersions.size
      ? await pageAll<Unit>((from, to) =>
          counted(
            db
              .from("exam_syllabus_nodes")
              .select("id, syllabus_version_id, exam_syllabus_canonical_mappings(canonical_node_id)")
              .in("syllabus_version_id", [...courseVersions.keys()])
              .order("id")
              .range(from, to),
          ) as PromiseLike<{ data: Unit[] | null; error: unknown }>,
        )
      : { data: [] as Unit[], error: null, truncated: false };
    if (units.error || units.truncated) examsRead = false;

    // master node → the exams whose course maps it
    const examsOfNode = new Map<string, Set<string>>();
    if (examsRead) {
      for (const u of units.data) {
        const examId = courseVersions.get(u.syllabus_version_id);
        if (!examId) continue;
        for (const m of u.exam_syllabus_canonical_mappings ?? []) {
          if (!m.canonical_node_id) continue;
          const s = examsOfNode.get(m.canonical_node_id) ?? new Set<string>();
          s.add(examId);
          examsOfNode.set(m.canonical_node_id, s);
        }
      }
    }

    const subjectOf = (nodeId: string | null): string | null => {
      const n = nodeId ? tree.get(nodeId) : undefined;
      if (!n) return null;
      return n.root_subject_id ?? (n.node_type === "SUBJECT" ? n.id : null);
    };

    // Topics without a lesson (the Coverage rule): mapped nodes in the active tree (loadTree leaves out inactive,
    // INTERNAL and QA-run nodes, as Coverage does) with no servable lesson
    let missing: LessonListData["missing"] = null;
    if (examsRead) {
      const servableNodes = new Set(servable.data.map((s) => s.node_id));
      const bySubject: Record<string, number> = {};
      let total = 0;
      for (const nodeId of examsOfNode.keys()) {
        if (!tree.has(nodeId) || servableNodes.has(nodeId)) continue;
        total++;
        const s = subjectOf(nodeId);
        if (s) bySubject[s] = (bySubject[s] ?? 0) + 1;
      }
      missing = { total, bySubject };
    }

    const vsOf = new Map<string, VersionRow[]>();
    for (const v of versions.data) vsOf.set(v.document_id, [...(vsOf.get(v.document_id) ?? []), v]);
    const subjectIds = new Set<string>();
    const rows: LessonListRow[] = docs.data.map((d) => {
      const vs = vsOf.get(d.id) ?? [];
      const cur = vs.find((v) => v.id === d.current_published_version_id);
      const hiCur = vs.find((v) => v.language === "hi" && v.is_current);
      const hiDraft = vs.some((v) => v.language === "hi" && !v.is_published && v.review_status === "DRAFT");
      const node = d.node_id ? tree.get(d.node_id) : undefined;
      const subjectId = subjectOf(d.node_id);
      if (subjectId) subjectIds.add(subjectId);
      let usedBy: string[] = [];
      if (node && examsRead) {
        const exams = new Set<string>();
        for (const id of membershipIds({ id: node.id, nodeType: node.node_type, parentId: node.parent_id })) for (const e of examsOfNode.get(id) ?? []) exams.add(e);
        usedBy = [...exams].map((e) => examTitle.get(e) || "Exam").sort((a, b) => a.localeCompare(b));
      }
      let updatedAt: string | null = d.updated_at;
      for (const v of vs) updatedAt = newest(updatedAt, v.updated_at);
      return {
        id: d.id,
        title: one(d.learning_units)?.title || one(d.node)?.name || d.canonical_slug,
        topicPath: node ? pathOf(tree, node.id) : null,
        subjectId,
        status: d.status,
        publishedVersion: cur && cur.content_format === "BLOCKS" ? cur.version_number : null,
        hasDraft: vs.some((v) => v.language === "en" && v.content_format === "BLOCKS" && !v.is_published && v.review_status === "DRAFT"),
        hiState: hiDraft ? "DRAFT" : hiCur ? (hiCur.translated_from_version_id === d.current_published_version_id ? "PUBLISHED" : "OUTDATED") : "NONE",
        usedBy,
        updatedAt,
        isTest: d.is_test_content === true,
      };
    });
    if (missing) for (const s of Object.keys(missing.bySubject)) subjectIds.add(s);
    const subjects: LessonListSubject[] = [...subjectIds].flatMap((id) => {
      const n = tree.get(id);
      return n ? [{ id, name: n.name, order: n.display_order }] : [];
    });
    return { success: true, data: { rows, subjects, missing, examsRead, reads } };
  }

  /** The editor's surroundings for (document, language): topic path, exams, versions. */
  static async editorContext(documentId: string, language: "en" | "hi"): Promise<Result<LessonEditorContext>> {
    const c = await ctx();
    if (!c) return fail("UNAUTHORIZED", "Unauthorized.");
    if (!UUID_RE.test(documentId) || (language !== "en" && language !== "hi")) return fail("NOT_FOUND", "Lesson not found.");
    const [doc, versions, tree] = await Promise.all([
      c.supabase.from("learning_documents").select("canonical_slug, node_id").eq("id", documentId).maybeSingle(),
      c.supabase.from("document_versions").select("version_number, language, content_format, review_status, is_published, is_current, published_at, updated_at").eq("document_id", documentId).order("version_number", { ascending: false }),
      loadTree(c),
    ]);
    if (doc.error || versions.error || !tree) return fail("DB_ERROR", "Could not load the lesson.");
    if (!doc.data) return fail("NOT_FOUND", "Lesson not found.");
    const nodeId = doc.data.node_id;
    const exams = nodeId && tree.has(nodeId) ? await examCoverage(c, tree, nodeId) : [];
    const all = versions.data || [];
    const mine = all.filter((v) => v.language === language && v.content_format === "BLOCKS");
    const draft = mine.find((v) => !v.is_published && v.review_status === "DRAFT");
    const live = mine.find((v) => v.is_current);
    const maxNumber = all.reduce((m, v) => Math.max(m, v.version_number), 0);
    return {
      success: true,
      data: {
        slug: doc.data.canonical_slug,
        topicPath: nodeId && tree.has(nodeId) ? pathOf(tree, nodeId) : null,
        usedBy: [...new Set(exams.map((x) => x.exam))].sort((a, b) => a.localeCompare(b)),
        publishedVersionNumber: live?.version_number ?? null,
        nextVersionNumber: draft?.version_number ?? maxNumber + 1,
        history: mine.map((v) => ({
          versionNumber: v.version_number,
          state: v.is_current ? "LIVE" : v.is_published ? "EARLIER" : "DRAFT",
          at: v.is_published ? (v.published_at ?? v.updated_at) : v.updated_at,
        })),
      },
    };
  }
}
