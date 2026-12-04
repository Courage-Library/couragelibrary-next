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
import { explicitExamUnits } from "@/services/learning/exam-membership.service";

const TIER_ORDER = ["HIGH_YIELD", "CORE", "MODERATE", "LOW", "OPTIONAL"];

export interface ExamTopicData {
  exam: { id: string; slug: string; title: string };
  node: MasterData["node"];
  path: string;
  /** the exam's syllabus units covering this node: their path in the exam's syllabus */
  askedAs: { syllabusPath: string; tier: string | null }[];
  weightageTier: string | null;
  expectedQuestions: { min: number | null; max: number | null; avg: number | null };
  pyq: { total: number; byYear: { year: number; count: number; stages: string[] }[] };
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

  // EXAM-INTAKE-1 E2 (owner rule 2): the exam's PUBLISHED syllabus nodes that map THIS page's lesson node explicitly (the
  // node itself, or the parent of a CONCEPT) — the course rule. A flagged topic serves its subtopic's lesson: the
  // subtopic's mappings decide. Before E2: the node, any ancestor or any descendant.
  const mn = master.node;
  const memberNode = mn.lessonNodeId !== mn.id ? { id: mn.lessonNodeId, nodeType: "SUBTOPIC", parentId: mn.id } : { id: mn.id, nodeType: mn.nodeType, parentId: mn.parentId };
  const member = await explicitExamUnits(admin, memberNode, exam.id);
  if (!member.length) {
    // owner decision 3 (2026-12-04): a URL the OLD rule served (the exam maps an ancestor or a descendant) but the explicit
    // rule no longer does → 308 to the master lesson page; any other node stays a 404
    return (await legacyCovers(admin, exam.id, mn.id)) ? { kind: "learn", href: learnHref(hierarchyPath) } : null;
  }
  const unitIds = [...new Set(member.map((m) => m.unitId))];
  const versions = [...new Map(member.map((m) => [m.versionId, { id: m.versionId, tier: m.tier }])).values()];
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
  const askedAs = units.map((u) => {
    const titles: string[] = [];
    for (let cur: typeof u | undefined = u, hop = 0; cur && hop < 8; cur = cur.parent_node_id ? byId.get(cur.parent_node_id) : undefined, hop++) titles.unshift(cur.raw_title);
    return { syllabusPath: titles.join(" › "), tier: tierOf.get(u.syllabus_version_id) ?? null };
  });
  const tiers = units.map((u) => u.weightage_tier).filter((t): t is string => Boolean(t)).sort((a, b) => TIER_ORDER.indexOf(a) - TIER_ORDER.indexOf(b));
  const nums = (k: "expected_questions_min" | "expected_questions_max") => units.map((u) => u[k]).filter((n): n is number => typeof n === "number");
  const avgs = units.map((u) => (u.metadata && typeof u.metadata === "object" && !Array.isArray(u.metadata) ? (u.metadata as Record<string, unknown>).avg_questions : null)).filter((n): n is number => typeof n === "number");

  // that exam's previous-year questions on the topic: PUBLISHED questions only, matched to this exam by its cycles
  let pyq: ExamTopicData["pyq"] = { total: 0, byYear: [] };
  if (master.node.topicId) {
    const [cyclesRes, qsRes] = await Promise.all([
      admin.from("exam_cycles").select("id").eq("exam_id", exam.id),
      admin.from("questions").select("id").eq("canonical_topic_id", master.node.topicId).eq("status", "published").limit(5000),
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

  const v = master.lesson?.en ?? null;
  const t = v ? lessonTeaser(v) : null;
  const data: ExamTopicData = {
    exam: { id: exam.id, slug: exam.slug, title: exam.title },
    node: master.node,
    path: examTopicHref(exam.slug, hierarchyPath),
    askedAs,
    weightageTier: tiers[0] ?? null,
    expectedQuestions: { min: nums("expected_questions_min").length ? Math.min(...nums("expected_questions_min")) : null, max: nums("expected_questions_max").length ? Math.max(...nums("expected_questions_max")) : null, avg: avgs.length ? Math.max(...avgs) : null },
    pyq,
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
  return unstable_cache(() => loadExamTopicUncached(examSlug, path), ["exam-topic", "v4" /* EXAM-INTAKE-1 E2: explicit mappings + 308 */, examSlug, path], { tags: [LEARN_CACHE_TAG], revalidate: 1800 })();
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
async function legacyCovers(admin: ReturnType<typeof createAdminServerSupabaseClient>, examId: string, nodeId: string): Promise<boolean> {
  const nodes = must(await admin.from("canonical_taxonomy_nodes").select("id, parent_id, is_active").eq("is_active", true), "taxonomy nodes");
  const parent = new Map((nodes || []).map((x) => [x.id, x.parent_id]));
  const related: string[] = [nodeId];
  for (let p = parent.get(nodeId) ?? null, hop = 0; p && hop < 6; p = parent.get(p) ?? null, hop++) related.push(p);
  const stack = (nodes || []).filter((x) => x.parent_id === nodeId).map((x) => x.id);
  let seen = 0;
  while (stack.length && seen < 500) {
    const x = stack.pop() as string;
    related.push(x);
    seen++;
    for (const c of nodes || []) if (c.parent_id === x) stack.push(c.id);
  }
  const maps = must(await admin.from("exam_syllabus_canonical_mappings").select("syllabus_node_id").in("canonical_node_id", related), "syllabus mappings");
  const unitIds = [...new Set((maps || []).map((m) => m.syllabus_node_id))];
  if (!unitIds.length) return false;
  const versions = must(await admin.from("exam_syllabus_versions").select("id").eq("exam_id", examId).eq("status", "PUBLISHED").eq("is_active", true), "syllabus versions");
  const vids = (versions || []).map((v) => v.id);
  if (!vids.length) return false;
  const hit = must(await admin.from("exam_syllabus_nodes").select("id").in("id", unitIds).in("syllabus_version_id", vids).limit(1), "syllabus units");
  return (hit || []).length > 0;
}
