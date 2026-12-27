/**
 * COURAGE LIBRARY — EXAM-TOPIC PAGES (CA-6, server-only)
 *
 * /exams/<exam>/<subject>/<topic>[/<subtopic>[/<concept>]] = UNIQUE exam-specific content for one master node (design G):
 * how this exam asks it (its PUBLISHED syllabus units that cover the node, weightage tier, expected / average questions),
 * that exam's previous-year questions on the topic (published questions only — counts by year / tier / shift), practice
 * and mock links, a SHORT summary of the master lesson and a link to it (never the lesson's full text), and the exam note
 * once CA-7 adds it. Self-canonical. A node the exam's published syllabus does not cover is a 404. Published-only reads.
 */
import { unstable_cache } from "next/cache";
import { must } from "@/lib/data/read-error";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { examTopicHref, learnHref, segmentsToHierarchyPath } from "@/lib/learn/paths";
import { LEARN_CACHE_TAG, lessonTeaser, loadMasterData, type MasterData } from "@/services/learning/master-lesson.service";
import { coveringExamUnits, mappedChildren, membershipIds } from "@/services/learning/exam-membership.service";
import { pageAll } from "@/lib/supabase/page-all";

const TIER_ORDER = ["HIGH_YIELD", "CORE", "MODERATE", "LOW", "OPTIONAL"];

/** COVERAGE-MAPPINGS-PAGING: a pageAll result as a read result for must(): a cut-short read counts as a failed read. */
function asReadResult<T>(r: { data: T[]; error: unknown; truncated: boolean }, what: string): { data: T[]; error: unknown } {
  return { data: r.data, error: r.error ?? (r.truncated ? { message: `${what}: cut short` } : null) };
}

export interface ExamTopicData {
  exam: { id: string; slug: string; title: string };
  node: MasterData["node"];
  path: string;
  /** the exam's syllabus units covering this node: their path in the exam's syllabus */
  askedAs: { syllabusPath: string; tier: string | null }[];
  weightageTier: string | null;
  expectedQuestions: { min: number | null; max: number | null; avg: number | null };
  pyq: { total: number; byYear: { year: number; count: number; stages: string[] }[] };
  /** the exam maps this node itself (else only descendants: the page lists them, and shows no lesson summary) */
  selfMapped: boolean;
  /** the mapped children (mapped themselves or through a mapped descendant), in display order — ONLY those */
  children: { name: string; href: string }[];
  lesson: { title: string; summary: string | null; outline: string[]; href: string } | null;
  breadcrumbs: { name: string; href: string | null }[];
}

async function loadExamTopicUncached(examSlug: string, hierarchyPath: string): Promise<ExamTopicResult> {
  const admin = createAdminServerSupabaseClient();
  // LIVE-GREEN-1 3c: every read goes through must() — a failed read THROWS (never null → a 404 cached for 30 min);
  // null only for a genuinely missing exam / node / mapping
  const [examRes, master] = await Promise.all([
    admin.from("exams").select("id, slug, title, is_active").eq("slug", examSlug).eq("is_active", true).maybeSingle(),
    loadMasterData(hierarchyPath),
  ]);
  const exam = must(examRes, "exam");
  if (!exam || !master) return null;

  // EXAM-INTAKE-1 E2 (owner, 2026-12-04): the page is a LABEL, so upward — it renders when the exam maps this node (or the
  // parent of a CONCEPT) or ANY of its descendants, and lists only the mapped children; the lesson summary shows only
  // when the node itself is mapped (content stays explicit). A flagged topic serves its subtopic's lesson: that
  // subtopic's mapping counts as the topic's own.
  const mn = master.node;
  const { units: cover, descendants } = await coveringExamUnits(admin, { id: mn.id, nodeType: mn.nodeType, parentId: mn.parentId, hierarchyPath }, exam.id);
  if (!cover.length) {
    // owner decision 3: neither the node nor a descendant is mapped, but the OLD rule served the URL (an ancestor is
    // mapped) → 308 to the master lesson page; any other node stays a 404
    return (await legacyCovers(admin, exam.id, mn.id, hierarchyPath)) ? { kind: "learn", href: learnHref(hierarchyPath) } : null;
  }
  const selfIds = new Set([...membershipIds({ id: mn.id, nodeType: mn.nodeType, parentId: mn.parentId }), mn.lessonNodeId]);
  const selfMapped = cover.some((u) => selfIds.has(u.canonicalId));
  const children = mappedChildren(mn.id, mn.lessonNodeId, descendants, cover).map((c) => ({ name: c.name, href: examTopicHref(exam.slug, c.hierarchyPath) }));
  const unitIds = [...new Set(cover.map((m) => m.unitId))];
  const versions = [...new Map(cover.map((m) => [m.versionId, { id: m.versionId, tier: m.tier }])).values()];
  const vids = new Set(versions.map((v) => v.id));
  const syl = must(
    await admin
      .from("exam_syllabus_nodes")
      .select("id, parent_node_id, raw_title, weightage_tier, expected_questions_min, expected_questions_max, metadata, syllabus_version_id")
      .in("syllabus_version_id", [...vids]),
    "syllabus nodes",
  );
  const byId = new Map((syl || []).map((x) => [x.id, x]));
  const units = unitIds.map((id) => byId.get(id)).filter((u): u is NonNullable<typeof u> => Boolean(u));
  if (!units.length) return null;

  const tierOf = new Map((versions || []).map((v) => [v.id, v.tier]));
  const askedAs = [
    ...new Map(
      units.map((u) => {
        const titles: string[] = [];
        for (let cur: typeof u | undefined = u, hop = 0; cur && hop < 8; cur = cur.parent_node_id ? byId.get(cur.parent_node_id) : undefined, hop++) titles.unshift(cur.raw_title);
        const a = { syllabusPath: titles.join(" › "), tier: tierOf.get(u.syllabus_version_id) ?? null };
        return [`${a.syllabusPath}|${a.tier}`, a] as const;
      }),
    ).values(),
  ];
  const tiers = units.map((u) => u.weightage_tier).filter((t): t is string => Boolean(t)).sort((a, b) => TIER_ORDER.indexOf(a) - TIER_ORDER.indexOf(b));
  const nums = (k: "expected_questions_min" | "expected_questions_max") => units.map((u) => u[k]).filter((n): n is number => typeof n === "number");
  const avgs = units.map((u) => (u.metadata && typeof u.metadata === "object" && !Array.isArray(u.metadata) ? (u.metadata as Record<string, unknown>).avg_questions : null)).filter((n): n is number => typeof n === "number");

  // that exam's previous-year questions on the topic: PUBLISHED questions only, matched to this exam by its cycles
  let pyq: ExamTopicData["pyq"] = { total: 0, byYear: [] };
  if (master.node.topicId) {
    const [cyclesRes, qsRes] = await Promise.all([
      admin.from("exam_cycles").select("id").eq("exam_id", exam.id),
      // EXAM-QUESTION-LINK-1 (decision #91): this exam's OWN questions on the topic only. COVERAGE-MAPPINGS-PAGING: every
      // one in pages of 1,000 (a `.limit(5000)` was still cut at 1,000 by the Data API); cut short = a failed read.
      pageAll((from, to) => admin.from("questions").select("id").eq("canonical_topic_id", master.node.topicId as string).eq("status", "published").eq("exam_id", exam.id).order("id").range(from, to))
        .then((r) => asReadResult(r, "topic questions")),
    ]);
    const cycles = must(cyclesRes, "exam cycles");
    const qs = must(qsRes, "topic questions");
    const qIds = (qs || []).map((q) => q.id);
    const cycleIds = (cycles || []).map((c) => c.id);
    if (qIds.length && cycleIds.length) {
      const src = must(await admin.from("question_sources").select("question_id, year, tier_stage, shift").eq("source_type", "PYQ").in("exam_cycle_id", cycleIds).in("question_id", qIds), "question sources");
      const years = new Map<number, { count: number; stages: Set<string> }>();
      for (const s of src || []) {
        const y = years.get(s.year) || { count: 0, stages: new Set<string>() };
        y.count += 1;
        if (s.tier_stage) y.stages.add(s.tier_stage);
        years.set(s.year, y);
      }
      pyq = { total: (src || []).length, byYear: [...years.entries()].sort((a, b) => b[0] - a[0]).map(([year, y]) => ({ year, count: y.count, stages: [...y.stages].sort() })) };
    }
  }

  const v = selfMapped ? (master.lesson?.en ?? null) : null;
  const t = v ? lessonTeaser(v) : null;
  const data: ExamTopicData = {
    exam: { id: exam.id, slug: exam.slug, title: exam.title },
    node: master.node,
    path: examTopicHref(exam.slug, hierarchyPath),
    askedAs,
    weightageTier: tiers[0] ?? null,
    expectedQuestions: { min: nums("expected_questions_min").length ? Math.min(...nums("expected_questions_min")) : null, max: nums("expected_questions_max").length ? Math.max(...nums("expected_questions_max")) : null, avg: avgs.length ? Math.max(...avgs) : null },
    pyq,
    selfMapped,
    children,
    lesson: t ? { title: t.title, summary: t.intro, outline: t.outline.slice(0, 8), href: learnHref(hierarchyPath) } : null,
    breadcrumbs: [{ name: exam.title, href: `/exams/${exam.slug}` }, ...master.breadcrumbs.map((b) => ({ name: b.name, href: null })).slice(0, -1), { name: master.node.name, href: null }],
  };
  return { kind: "page", data };
}

/**
 * page = the exam-topic page; learn = the exam no longer covers the node under the explicit rule but did under the old
 * ancestor / descendant rule (the route answers 308 to the master lesson); null = 404.
 */
export type ExamTopicResult = { kind: "page"; data: ExamTopicData } | { kind: "learn"; href: string } | null;

export async function resolveExamTopic(examSlug: string, segments: string[]): Promise<ExamTopicResult> {
  const path = segmentsToHierarchyPath(segments);
  if (!path || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(examSlug)) return null;
  return unstable_cache(() => loadExamTopicUncached(examSlug, path), ["exam-topic", "v5" /* EXAM-INTAKE-1 E2: node or descendant mapped; mapped children; 308 */, examSlug, path], { tags: [LEARN_CACHE_TAG], revalidate: 1800 })();
}

/** The exam-topic page data, or null (no page: 404 or a redirect — use resolveExamTopic for the difference). */
export async function getExamTopic(examSlug: string, segments: string[]): Promise<ExamTopicData | null> {
  const r = await resolveExamTopic(examSlug, segments);
  return r && r.kind === "page" ? r.data : null;
}

/**
 * The OLD (pre-E2) rule, kept ONLY to tell "no longer matching" (308) from "never related" (404): the exam's PUBLISHED
 * syllabus maps this node, an ancestor or a descendant.
 */
async function legacyCovers(admin: ReturnType<typeof createAdminServerSupabaseClient>, examId: string, nodeId: string, hierarchyPath: string): Promise<boolean> {
  // scoped reads only (Max rows = 1000): the ancestors by their path prefixes, the descendants by "<path>.%" (paged)
  const parts = hierarchyPath.split(".");
  const prefixes = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("."));
  const anc = prefixes.length ? must(await admin.from("canonical_taxonomy_nodes").select("id").in("hierarchy_path", prefixes), "taxonomy ancestors") : [];
  const like = `${hierarchyPath.replace(/[\\%_]/g, (ch) => `\\${ch}`)}.%`;
  const desc = await pageAll((from, to) => admin.from("canonical_taxonomy_nodes").select("id").like("hierarchy_path", like).order("id").range(from, to), 5000);
  if (desc.error) throw new Error("taxonomy descendants");
  const related = [nodeId, ...(anc || []).map((a) => a.id), ...desc.data.map((d) => d.id)];
  const versions = must(await admin.from("exam_syllabus_versions").select("id").eq("exam_id", examId).eq("status", "PUBLISHED").eq("is_active", true), "syllabus versions");
  const vids = (versions || []).map((v) => v.id);
  if (!vids.length) return false;
  for (let k = 0; k < related.length; k += 200) {
    const maps = must(await admin.from("exam_syllabus_canonical_mappings").select("syllabus_node_id").in("canonical_node_id", related.slice(k, k + 200)), "syllabus mappings");
    const unitIds = [...new Set((maps || []).map((m) => m.syllabus_node_id))];
    for (let u = 0; u < unitIds.length; u += 200) {
      const hit = must(await admin.from("exam_syllabus_nodes").select("id").in("id", unitIds.slice(u, u + 200)).in("syllabus_version_id", vids).limit(1), "syllabus units");
      if ((hit || []).length > 0) return true;
    }
  }
  return false;
}
