/**
 * COURAGE LIBRARY — LEARN TAB LOADER (LEARN-CANONICAL L2, decision 118; server only)
 *
 * The Learn tab (/learn) reads only what already exists — no migration, no new store:
 *   - the student's own exams: fn_get_my_onboarding (the picks, main exam first; else the goal exams), at most 3
 *   - an exam's course: the cached, published-only course data (services/learning/course.service.ts learnCourseData)
 *     and its launch state (isCourseLive)
 *   - every lesson (no exam, or "All lessons"): fn_servable_node_lessons (master lessons only — the canonical store),
 *     QA test content never listed (an unreadable flag counts as test content), cached with the "learn" tag
 *   - the signed-in student's own reading progress (user_lesson_progress, own rows by RLS)
 *   - UI-4 LEARN (owner D5, 1 Jan 2027): for "Continue reading" only, the published blocks of that ONE lesson — how far
 *     the saved position is ("62% read · 4 min left"); a failed read shows the row without the numbers
 * Access: every lesson is free (decision 118) — the tab never renders a lock or a Pro tag.
 * A failed read of one exam drops that exam (the page still renders); a failed read of the lesson list throws (the page
 * shows its error state, never an empty list cached as "no lessons").
 */
import { unstable_cache } from "next/cache";
import { must } from "@/lib/data/read-error";
import { createAdminServerSupabaseClient, createServerSupabaseClient } from "@/lib/supabase/server";
import { getAccess } from "@/lib/auth/access";
import { userContentLanguage } from "@/lib/exams/exam-page-server";
import { getOnboardingState } from "@/lib/onboarding/server";
import { isOnboardingEnabled } from "@/lib/onboarding/flag";
import { learnHref } from "@/lib/learn/paths";
import { canonicalLessonPath, EMPTY_TOPIC_CANON } from "@/lib/learn/topic-canon";
import { readingMinutes } from "@/lib/lessons/reading-time";
import { buildCourseStructure, type CourseLesson } from "@/lib/learning/course-structure";
import {
  chooseExamHref,
  continueFrom,
  pickSubject,
  readingPosition,
  countsForMap,
  statusMap,
  subjectsFromAll,
  subjectsFromCourse,
  totalsOf,
  type AllLessonRow,
  type LearnExam,
  type LearnIndexView,
} from "@/lib/learning/learn-index";
import { isCourseLive, learnCourseData, type CourseData } from "@/services/learning/course.service";
import { LEARN_CACHE_TAG } from "@/services/learning/master-lesson.service";
import { loadTopicCanon } from "@/services/learning/topic-canon.service";

export const LEARN_ALL = "all";
const MAX_EXAMS = 3;

type ProgressRow = { document_id: string; status: string; updated_at: string; last_block_id?: string | null };

async function loadAllLessonsUncached(): Promise<AllLessonRow[]> {
  const admin = createAdminServerSupabaseClient();
  const servable = must(await admin.rpc("fn_servable_node_lessons"), "servable lessons");
  const rows = (Array.isArray(servable) ? servable : []) as { document_id: string; node_id: string; topic_id: string | null; chapter_position: number | null; hi_current: boolean | null }[];
  if (!rows.length) return [];
  const docIds = rows.map((r) => r.document_id);
  const [flags, versions, canon] = await Promise.all([
    admin.from("learning_documents").select("id, is_test_content").in("id", docIds),
    admin.from("document_versions").select("document_id, blocks, lesson_meta").in("document_id", docIds).eq("language", "en").eq("is_current", true).eq("is_published", true).eq("review_status", "PUBLISHED").eq("content_format", "BLOCKS"),
    loadTopicCanon().catch(() => EMPTY_TOPIC_CANON),
  ]);
  const real = new Set((must(flags, "lesson flags") || []).filter((f) => f.is_test_content === false).map((f) => f.id));
  const listed = rows.filter((r) => real.has(r.document_id));
  if (!listed.length) return [];
  const nodeIds = [...new Set(listed.flatMap((r) => [r.node_id, r.topic_id].filter((x): x is string => !!x)))];
  type NodeRow = { id: string; name: string; slug: string; hierarchy_path: string; display_order: number | null; root_subject_id: string | null; is_active: boolean };
  const nodes = (must(await admin.from("canonical_taxonomy_nodes").select("id, name, slug, hierarchy_path, display_order, root_subject_id, is_active").in("id", nodeIds), "lesson nodes") || []) as NodeRow[];
  const byId = new Map(nodes.filter((n) => n.is_active).map((n) => [n.id, n]));
  const subjectIds = [...new Set([...byId.values()].map((n) => n.root_subject_id).filter((x): x is string => !!x))];
  const subjects = subjectIds.length ? ((must(await admin.from("canonical_taxonomy_nodes").select("id, name, slug, hierarchy_path, display_order, root_subject_id, is_active").in("id", subjectIds), "lesson subjects") || []) as NodeRow[]) : [];
  const subjectById = new Map(subjects.map((s) => [s.id, s]));
  const meta = new Map(
    ((must(versions, "lesson versions") || []) as { document_id: string; blocks: unknown; lesson_meta: unknown }[]).map((v) => {
      const t = v.lesson_meta && typeof v.lesson_meta === "object" ? (v.lesson_meta as { title?: unknown }).title : null;
      return [v.document_id, { title: typeof t === "string" && t.trim() ? t.trim() : null, minutes: Array.isArray(v.blocks) ? readingMinutes(v.blocks) : null }] as const;
    }),
  );
  const out: AllLessonRow[] = [];
  for (const r of listed) {
    const node = byId.get(r.node_id);
    const topic = byId.get(r.topic_id ?? r.node_id) ?? node;
    const subject = node?.root_subject_id ? subjectById.get(node.root_subject_id) : undefined;
    if (!node || !topic || !subject) continue;
    const m = meta.get(r.document_id);
    out.push({
      documentId: r.document_id,
      title: m?.title ?? node.name,
      href: learnHref(canonicalLessonPath(node.hierarchy_path, canon)),
      hiAvailable: r.hi_current === true,
      minutes: m?.minutes ?? null,
      subject: { slug: subject.slug, title: subject.name, order: subject.display_order ?? 0 },
      topic: { id: topic.id, title: topic.name, order: topic.display_order ?? 0 },
      order: r.chapter_position ?? 0,
    });
  }
  return out;
}

/** Every listed master lesson, cached; every lesson publish revalidates the "learn" tag. A failed read rejects. */
const loadAllLessons = (): Promise<AllLessonRow[]> => unstable_cache(loadAllLessonsUncached, ["learn-index-all", "v1"], { tags: [LEARN_CACHE_TAG], revalidate: 900 })();

async function progressRows(supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>, ids: string[]): Promise<ProgressRow[]> {
  if (!ids.length) return [];
  const { data } = await supabase.from("user_lesson_progress").select("document_id, status, updated_at, last_block_id").in("document_id", ids);
  return (data || []) as ProgressRow[];
}

/** UI-4 D5: how far the saved position is in that lesson's published blocks (its language from the link); null = no numbers. */
async function withPosition(view: LearnIndexView, progress: ProgressRow[]): Promise<LearnIndexView> {
  const c = view.continueLesson;
  const last = c ? progress.find((p) => p.document_id === c.documentId)?.last_block_id : null;
  if (!c || !last) return view;
  try {
    const { data } = await createAdminServerSupabaseClient()
      .from("document_versions")
      .select("blocks")
      .eq("document_id", c.documentId)
      .eq("language", c.href.startsWith("/hi/") ? "hi" : "en")
      .eq("is_current", true)
      .eq("is_published", true)
      .eq("review_status", "PUBLISHED")
      .eq("content_format", "BLOCKS")
      .maybeSingle();
    const row = (Array.isArray(data) ? data[0] : data) as { blocks?: unknown } | null | undefined;
    const pos = readingPosition(Array.isArray(row?.blocks) ? row.blocks : [], last, readingMinutes);
    return pos ? { ...view, continueLesson: { ...c, ...pos } } : view;
  } catch {
    return view;
  }
}

/**
 * The Learn tab for the current session. `examParam`: ?exam=<slug> (one of the student's own exams) or "all";
 * `subjectParam`: ?subject=<slug> (UI-4 D1: the subject screen, server-rendered on the same route).
 */
export async function loadLearnIndex(examParam: string | null | undefined, subjectParam: string | null | undefined = null): Promise<LearnIndexView> {
  const supabase = await createServerSupabaseClient();
  const [session, language] = await Promise.all([getAccess(), userContentLanguage()]);
  const signedIn = session.state === "user";
  const picks = signedIn ? await getOnboardingState(supabase) : null;
  const slugs = [...new Set(picks ? (picks.examSlugs.length ? picks.examSlugs : picks.goalSlugs) : [])].slice(0, MAX_EXAMS);
  // the student's exams (cached course data); a failed read drops that exam, never the page
  const datas = await Promise.all(slugs.map((s) => learnCourseData(s).catch(() => null)));
  const mine = datas.filter((d): d is CourseData => !!d);
  const exams: LearnExam[] = mine.map((d) => ({ slug: d.exam.slug, title: d.exam.title }));
  const current = examParam === LEARN_ALL ? null : (mine.find((d) => d.exam.slug === examParam) ?? mine[0] ?? null);
  // UI-4 D7: "+ add exam" next to the exam chips while the student has fewer than 3 exams (Settings › My exams)
  const addExamHref = signedIn && slugs.length > 0 && slugs.length < MAX_EXAMS && isOnboardingEnabled() ? chooseExamHref(true, true) : null;

  if (!current) {
    const rows = await loadAllLessons();
    const progress = signedIn ? await progressRows(supabase, rows.map((r) => r.documentId)) : [];
    const subjects = subjectsFromAll(rows, statusMap(progress), language);
    return withPosition({
      mode: "ALL",
      exam: null,
      exams,
      language,
      signedIn,
      // "Choose exam" only for a student without an exam (not for one who opened "All lessons")
      chooseExamHref: slugs.length ? null : chooseExamHref(signedIn, isOnboardingEnabled()),
      subjects,
      subject: pickSubject(subjects, subjectParam),
      addExamHref,
      totals: totalsOf(subjects),
      continueLesson: continueFrom(subjects, progress.filter((p) => p.status === "READING")),
    }, progress);
  }

  const live = await isCourseLive(current.exam.id).catch(() => false);
  const progress = signedIn ? await progressRows(supabase, current.lessons.map((l) => l.documentId)) : [];
  const status = statusMap(progress);
  // a live course keeps its context (?course=) so the lesson ends with the next lesson of this exam
  const query = live ? `?${new URLSearchParams({ course: current.exam.slug })}` : "";
  const lessons: CourseLesson[] = current.lessons.map((l) => ({ ...l, href: `${l.href}${query}`, access: "FREE", locked: false }));
  const structure = buildCourseStructure({ nodes: current.nodes, lessons, paths: current.paths, practice: new Map(current.practice), status });
  const countsFor = countsForMap(
    current.exam.slug,
    mine.map((d) => ({ slug: d.exam.slug, title: d.exam.title, documentIds: d.lessons.map((l) => l.documentId) })),
  );
  const subjects = subjectsFromCourse(structure, { partial: !live, language, countsFor });
  return withPosition({
    mode: live ? "COURSE" : subjects.length ? "PARTIAL" : "EMPTY",
    exam: { slug: current.exam.slug, title: current.exam.title },
    exams,
    language,
    signedIn,
    chooseExamHref: null,
    subjects,
    subject: pickSubject(subjects, subjectParam),
    addExamHref,
    totals: totalsOf(subjects),
    continueLesson: continueFrom(subjects, progress.filter((p) => p.status === "READING")),
  }, progress);
}
