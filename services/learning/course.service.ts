/**
 * COURAGE LIBRARY — EXAM COURSE SERVICE (CA-5 → COURSE-UX-1, server-only)
 *
 * An exam course is GENERATED, never copied (design E). COURSE-UX-1 shows the WHOLE published syllabus (partial
 * launch): every topic, open when it has a published lesson, "Coming soon" otherwise, Practice with the real count.
 *   - loadCourseData (cached, tag "learn" — every lesson publish revalidates it): PUBLISHED-ONLY public data — the
 *     outline (fn_exam_course_outline = published syllabus ∩ servable lessons), the syllabus read model, master paths,
 *     reading minutes per lesson (word count) and the servable practice count per master topic.
 *   - getCourse (per request): LIVE launch (else 404; a team member with lessons.preview may PREVIEW an unlaunched course — noindex,
 *     labelled), access per lesson from its master-chapter position + settings (payments off → free), and the
 *     signed-in student's own progress (ONE record per lesson, any language — migration 135).
 * No user id is ever accepted from the caller; the session decides.
 */
import { cache } from "react";
import { unstable_cache } from "next/cache";
import { must } from "@/lib/data/read-error";
import { createAdminServerSupabaseClient, createServerSupabaseClient, createPublicServerSupabaseClient } from "@/lib/supabase/server";
import { getAccess } from "@/lib/auth/access";
import { answerState } from "@/lib/access/answer-state";
import { accessMany } from "@/lib/access/policy";
import { userContentLanguage } from "@/lib/exams/exam-page-server";
import { LearningResolverService } from "@/services/learning/learning-resolver.service";
import { courseFromOutline, type LessonStatus } from "@/lib/learning/course-view";
import { buildCourseStructure, continueLesson, readModelNodes, type CourseLesson, type CourseStructure, type ReadModelNodeLite } from "@/lib/learning/course-structure";
import { readingMinutes } from "@/lib/lessons/reading-time";
import { learnHref } from "@/lib/learn/paths";
import { isPracticeEnabled } from "@/lib/practice/flag";
import { servableTopicCounts } from "@/lib/practice/server";
import { LEARN_CACHE_TAG } from "@/services/learning/master-lesson.service";
import { canonicalLessonPath, EMPTY_TOPIC_CANON } from "@/lib/learn/topic-canon";
import { loadTopicCanon } from "@/services/learning/topic-canon.service";
import { withOfficialSectionTitles } from "@/lib/exams/section-names";
import { loadExamSectionNames } from "@/lib/exams/section-names-server";

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface CourseData {
  exam: { id: string; slug: string; title: string };
  state: "AVAILABLE" | "NO_SYLLABUS";
  lessons: CourseLesson[];
  nodes: ReadModelNodeLite[];
  paths: Record<string, string>;
  practice: [string, number][];
}

async function loadCourseDataUncached(examSlug: string): Promise<CourseData | null> {
  const admin = createAdminServerSupabaseClient();
  // the two public read RPCs run as anon (cookie-free): their EXECUTE is granted to the public roles, not service_role
  const pub = createPublicServerSupabaseClient();
  // LIVE-GREEN-1 3c: a failed read THROWS (never null → a 404 cached for 15 min); null only for a missing exam
  const exam = must(await admin.from("exams").select("id, slug, title").eq("slug", examSlug).eq("is_active", true).maybeSingle(), "exam");
  if (!exam) return null;
  const [{ data: outline, error }, { data: rm, error: rmError }, sectionNames] = await Promise.all([
    pub.rpc("fn_exam_course_outline", { p_exam_id: exam.id, p_language: "en" }),
    pub.rpc("fn_exam_syllabus_read_model", { p_exam_id: exam.id }),
    loadExamSectionNames(exam.id),
  ]);
  // a failed read is never cached as an empty course
  if (error || !outline || rmError) throw new Error("COURSE_DATA_UNAVAILABLE");
  const view = courseFromOutline(outline, { slug: exam.slug, title: exam.title }, "en");
  // OFFICIAL-SECTION-NAMES-1: the subject cards show the exam's section names (slugs and links unchanged)
  const nodes = withOfficialSectionTitles({ nodes: readModelNodes(rm) }, sectionNames).nodes;
  const base = view.chapters.flatMap((c) => c.lessons);
  const nodeIds = [...new Set([...base.map((l) => l.nodeId), ...nodes.flatMap((n) => n.mapped.map((m) => m.nodeId)).filter((x): x is string => !!x)])];
  const topicIds = [...new Set(nodes.flatMap((n) => n.mapped.map((m) => m.topicId)).filter((x): x is string => !!x))];
  const docIds = base.map((l) => l.documentId);
  const [pathsRes, versionsRes, practice, canon] = await Promise.all([
    nodeIds.length ? admin.from("canonical_taxonomy_nodes").select("id, hierarchy_path").in("id", nodeIds) : Promise.resolve({ data: [] as { id: string; hierarchy_path: string }[] }),
    docIds.length
      ? admin.from("document_versions").select("document_id, blocks, lesson_meta").in("document_id", docIds).eq("language", "en").eq("is_current", true).eq("is_published", true).eq("review_status", "PUBLISHED").eq("content_format", "BLOCKS")
      : Promise.resolve({ data: [] as { document_id: string; blocks: unknown; lesson_meta: unknown }[] }),
    isPracticeEnabled() && topicIds.length ? servableTopicCounts(admin, topicIds, exam.id).catch(() => new Map<string, number>()) : Promise.resolve(new Map<string, number>()),
    loadTopicCanon().catch(() => EMPTY_TOPIC_CANON),
  ]);
  const paths = must(pathsRes, "course lesson paths");
  const versions = must(versionsRes, "course lesson versions");
  const pathOf = Object.fromEntries((paths || []).map((n) => [n.id, n.hierarchy_path]));
  const minutes = new Map((versions || []).map((v) => [v.document_id, Array.isArray(v.blocks) ? readingMinutes(v.blocks) : null]));
  // COURSE-POLISH-1: students see the lesson's published title, never the internal node label
  const titles = new Map(
    (versions || []).map((v) => {
      const t = v.lesson_meta && typeof v.lesson_meta === "object" ? (v.lesson_meta as { title?: unknown }).title : null;
      return [v.document_id, typeof t === "string" && t.trim() ? t.trim() : null] as const;
    }),
  );
  return {
    exam,
    state: view.state,
    // SEO-TOPIC-CANON-1: lesson links (outline, previous / next) use the canonical URL; `paths` (tree matching) stays the node's own
    lessons: base.map((l) => ({ ...l, name: titles.get(l.documentId) ?? l.name, href: pathOf[l.nodeId] ? learnHref(canonicalLessonPath(pathOf[l.nodeId], canon)) : l.href, minutes: minutes.get(l.documentId) ?? null })),
    nodes,
    paths: pathOf,
    practice: [...practice.entries()],
  };
}

/** Cached per exam; every lesson publish revalidates the "learn" tag (app/admin/lessons/actions.ts). */
// a failed read REJECTS (never cached, never shown as "not found"): the page shows its error state ("Try again")
const loadCourseData = (examSlug: string): Promise<CourseData | null> =>
  unstable_cache(() => loadCourseDataUncached(examSlug), ["course-ux-1", "v5" /* OFFICIAL-SECTION-NAMES-1: official section titles */, examSlug], { tags: [LEARN_CACHE_TAG], revalidate: 900 })();

/**
 * LEARN-CANONICAL L2 (decision 118): the same cached, published-only course data for the Learn tab, in ANY launch state
 * (the tab shows a course that is not live only as "lessons that already cover this exam's topics"). A bad slug → null.
 */
export function learnCourseData(examSlug: string): Promise<CourseData | null> {
  return SLUG_RE.test(examSlug || "") ? loadCourseData(examSlug) : Promise.resolve(null);
}

export interface CourseView extends CourseStructure {
  exam: { slug: string; title: string };
  state: "AVAILABLE" | "NO_SYLLABUS";
  language: "en" | "hi";
  /** a team member with lessons.preview (MFA included) looking at a course that is not launched (noindex, labelled) */
  preview: boolean;
  signedIn: boolean;
  continueLesson: { href: string; name: string; started: boolean; subject: string | null; topic: string | null } | null;
}

/** The reader's link into a course lesson: the master page (EN or HI when published) with the course context. */
export function courseLessonHref(l: { href: string; hiAvailable: boolean }, examSlug: string, language: "en" | "hi"): string {
  const href = language === "hi" && l.hiAvailable && l.href.startsWith("/learn/") ? `/hi${l.href}` : l.href;
  return `${href}?${new URLSearchParams({ course: examSlug })}`;
}

// one read per request for the page and its metadata (and the reader's outline)
const getCourseCached = cache(async (examSlug: string): Promise<CourseView | null> => {
    if (!SLUG_RE.test(examSlug || "")) return null;
    const supabase = await createServerSupabaseClient();
    // RBAC-FIX R-A (G4): the session and its permissions from the one access read; preview = lessons.preview, MFA included
    const [data, session] = await Promise.all([loadCourseData(examSlug), getAccess()]);
    if (!data) return null;
    const isLive = await isCourseLive(data.exam.id);
    const preview = !isLive && session.state === "user" && session.access.permissions.has("lessons.preview");
    if (!isLive && !preview) return null;

    const ids = data.lessons.map((l) => l.documentId);
    // PAY-1 B3: every lesson's tier + lock from the central check, one call (fail-closed)
    const [language, acc] = await Promise.all([userContentLanguage(), accessMany("LESSON", ids)]);
    let progress: Array<{ document_id: string; status: string; updated_at: string }> = [];
    if (session.state === "user" && ids.length) {
      // COURSE-UX-1 (135): one record per lesson, any language (before 135 a lesson may have two rows: COMPLETED wins)
      const { data: rows } = await supabase.from("user_lesson_progress").select("document_id, status, updated_at").in("document_id", ids);
      progress = rows || [];
    }
    const status = new Map<string, LessonStatus>();
    for (const p of progress) {
      const s: LessonStatus = p.status === "COMPLETED" ? "COMPLETED" : p.status === "READING" ? "READING" : "NOT_STARTED";
      if (status.get(p.document_id) !== "COMPLETED") status.set(p.document_id, s);
    }
    const lessons: CourseLesson[] = data.lessons.map((l) => ({
      ...l,
      href: courseLessonHref(l, data.exam.slug, language),
      access: (acc.get(l.documentId)?.tier === "FREE" ? "FREE" : "PRO") as "FREE" | "PRO",
      locked: !(acc.get(l.documentId)?.allowed === true),
      // RESIL-ACCESS R16: no answer → still locked, but the row says "couldn't check", never "Pro"
      accessUnknown: answerState(acc.get(l.documentId)) === "unknown",
    }));
    const structure = buildCourseStructure({ nodes: data.nodes, lessons, paths: data.paths, practice: new Map(data.practice), status });
    const next = session.state === "user" ? continueLesson(structure.order, progress.filter((p) => p.status === "READING").map((p) => ({ documentId: p.document_id, updatedAt: p.updated_at }))) : null;
    const where = next ? structure.subjects.flatMap((s) => s.topics.map((t) => ({ s, t }))).find(({ t }) => t.lessons.some((l) => l.documentId === next.documentId)) : null;
    return {
      ...structure,
      exam: { slug: data.exam.slug, title: data.exam.title },
      state: data.state,
      language,
      preview,
      signedIn: session.state === "user",
      continueLesson: next ? { href: next.href, name: next.name, started: next.status === "READING", subject: where?.s.title ?? null, topic: where?.t.title ?? null } : null,
    };
});

export class ExamCourseService {
  static async getCourse(examSlug: string): Promise<CourseView | null> {
    return getCourseCached(examSlug);
  }

  /** The course context of the reader (?course=<exam>): order, outline and neighbours — null when not LIVE / previewable. */
  static async getCourseForReader(examSlug: string | null | undefined): Promise<CourseView | null> {
    if (!examSlug || !SLUG_RE.test(examSlug)) return null;
    // the lesson always renders: without its course data it simply shows no course outline
    return ExamCourseService.getCourse(examSlug).catch(() => null);
  }
}

/**
 * CA-7: true when the exam's course is LIVE (launched) — the public read (anon RLS sees LIVE launch rows only).
 * LIVE-GREEN-1 3c: a failed read THROWS — it is never "not launched" (the course page answered 404 on a read error).
 */
export async function isCourseLive(examId: string): Promise<boolean> {
  const data = must(await createPublicServerSupabaseClient().from("exam_course_launches").select("status").eq("exam_id", examId).eq("status", "LIVE").limit(1), "course launch");
  return Boolean(data?.length);
}
