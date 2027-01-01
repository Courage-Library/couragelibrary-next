import "server-only";

/**
 * DAILY-STUDY-PLAN Phase 1 — the facts "Today's plan" is built from. The student's OWN rows only, through their session
 * (RLS own-row reads), counts wherever a count is enough (no 5,000-row Memory Lock read). Content that the session cannot
 * read since PAY-1 B2b (today's Daily Mock template, today's Daily 10Q mock) is read narrowly by slug with the service
 * role, exactly as the mock pages do; the servable-question check is the practice module's own (servableTopicCounts).
 * The rules live in lib/study-plan/plan.ts (buildTodayPlan) — nothing here decides what goes into the plan.
 *
 * Fails CLOSED: any read error or a read cut short → { kind: "error" } (the dashboard hides the card, /plan shows its
 * error state) — never a guessed plan. A hidden / QA topic (SECURITY-HARDENING 167) is not readable through the session,
 * so it has no name here and is never shown (it is NOT filled from the server, unlike the student's own vault pages).
 */
import type { AppSupabaseClient } from "@/lib/supabase/types";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { getOnboardingState } from "@/lib/onboarding/server";
import { mainExamSlug } from "@/lib/onboarding/schema";
import { officialDate, pickCycle, examDateView, type CycleRow, type ExamDateView } from "@/lib/settings/study-plan";
import { addDays, istDay, istDayStart, queueCap } from "@/lib/memory-lock/scheduler";
import { learnHref } from "@/lib/learn/paths";
import { servableTopicCounts } from "@/lib/practice/server";
import { ExamCourseService } from "@/services/learning/course.service";
import { loadExamAvailability, examHasPublishedMock } from "@/lib/exams/availability";
import { buildTodayPlan, daysToExam, pickWeakTopic, pickWeakTopics, practiceSetSize, weakTopicCandidates, DEFAULT_DAILY_MINUTES, type PlanInput, type TodayPlan } from "./plan";

/**
 * UI-1 TODAY (owner D5): the Weak topics rows — the same ranking as the plan's weak topic (most open mistakes, visible
 * names only, servable for the exam), top 3. `learned` is the topic rail's only drawn step until TM-1b: every published
 * lesson of the topic COMPLETED (true) / not all (false) / no published lesson or the read failed (null = not drawn).
 */
export type WeakTopicRow = { id: string; name: string; openMistakes: number; href: string; learned: boolean | null };
export type PlanResult =
  | { kind: "plan"; plan: TodayPlan; examDate: ExamDateView; weakTopics: WeakTopicRow[]; examCount: number }
  | { kind: "no-exam" }
  | { kind: "error" };
const WEAK_TOPICS_SHOWN = 3;

const OPEN_MISTAKE_ROWS = 2000;
const ATTEMPT_ROWS = 200;
const PROGRESS_ROWS = 20;
const TOPIC_NAME_IDS = 50;
const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

class PlanReadError extends Error {}
type Res<T> = { data: T | null; error: unknown; count?: number | null };
function must<T>(r: Res<T>): T {
  if (r.error) throw new PlanReadError("read failed");
  return r.data as T;
}
function count(r: Res<unknown>): number {
  if (r.error || typeof r.count !== "number") throw new PlanReadError("count failed");
  return r.count;
}
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

/** the IST day of the week of a YYYY-MM-DD day ("monday") — the Daily Mock's weekday key */
export function istWeekday(day: string): string {
  return DAY_NAMES[new Date(`${day}T00:00:00Z`).getUTCDay()];
}

export async function loadTodayPlan(supabase: AppSupabaseClient, userId: string, now: Date = new Date()): Promise<PlanResult> {
  try {
    const today = istDay(now);
    const yesterday = addDays(today, -1);
    const tStart = istDayStart(today).toISOString();
    const yStart = istDayStart(yesterday).toISOString();
    const tmStart = istDayStart(addDays(today, 1)).toISOString();

    const onboarding = await getOnboardingState(supabase);
    if (onboarding.status === null) return { kind: "error" }; // unreadable → never a guess
    const slug = mainExamSlug(onboarding);
    if (!slug) return { kind: "no-exam" };

    const vault = () => supabase.from("user_mistake_vault").select("id", { count: "exact", head: true }).eq("user_id", userId);
    const answers = () => supabase.from("practice_answers").select("id", { count: "exact", head: true }).eq("user_id", userId);
    const [examRes, dueRes, revTodayRes, revYesterdayRes, revBeforeRes, openRes, mistakesBeforeRes, topicTodayRes, diagTodayRes, pracYesterdayRes, pracBeforeRes, attemptsRes, attemptsBeforeRes, progressRes] =
      await Promise.all([
        supabase.from("exams").select("id, slug, title").eq("slug", slug).eq("is_active", true).maybeSingle(),
        // D4: Memory Lock items due today (due day ≤ today, India time); a time-sensitive question is never due
        supabase
          .from("user_mistake_vault")
          .select("id, questions!inner(time_sensitive)", { count: "exact", head: true })
          .eq("user_id", userId)
          .lt("ml_due_at", tmStart)
          .eq("questions.time_sensitive", false),
        vault().gte("ml_last_reviewed_at", tStart),
        vault().gte("ml_last_reviewed_at", yStart).lt("ml_last_reviewed_at", tStart),
        vault().lt("ml_last_reviewed_at", yStart),
        supabase
          .from("user_mistake_vault")
          .select("topic_id", { count: "exact" })
          .eq("user_id", userId)
          .in("lifecycle_status", ["UNRESOLVED", "REVISITING"])
          .gte("total_mistakes_count", 1)
          .not("topic_id", "is", null)
          .limit(OPEN_MISTAKE_ROWS),
        vault().gte("total_mistakes_count", 1).lt("first_mistake_at", tStart),
        answers().eq("mode", "TOPIC").gte("answered_at", tStart),
        answers().eq("mode", "DIAGNOSTIC").gte("answered_at", tStart),
        answers().gte("answered_at", yStart).lt("answered_at", tStart),
        answers().lt("answered_at", yStart),
        supabase
          .from("test_attempts")
          .select("mock_test_id, started_at, submitted_at", { count: "exact" })
          .eq("user_id", userId)
          .not("submitted_at", "is", null)
          .gte("submitted_at", yStart)
          .order("submitted_at", { ascending: false })
          .limit(ATTEMPT_ROWS),
        supabase.from("test_attempts").select("id", { count: "exact", head: true }).eq("user_id", userId).not("submitted_at", "is", null).lt("submitted_at", yStart),
        supabase.from("user_lesson_progress").select("document_id, status, updated_at").eq("user_id", userId).order("updated_at", { ascending: false }).limit(PROGRESS_ROWS),
      ]);

    const exam = must(examRes);
    if (!exam) return { kind: "no-exam" }; // the main exam is not live (coming soon / retired): nothing to plan for
    const openRows = must(openRes) ?? [];
    if (count(openRes) > openRows.length) return { kind: "error" }; // cut short
    const attempts = must(attemptsRes) ?? [];
    if (count(attemptsRes) > attempts.length) return { kind: "error" };
    const progress = must(progressRes) ?? [];

    const openByTopic = new Map<string, number>();
    for (const r of openRows) if (r.topic_id) openByTopic.set(r.topic_id, (openByTopic.get(r.topic_id) ?? 0) + 1);
    const topicIds = [...openByTopic.entries()].sort((a, b) => b[1] - a[1]).slice(0, TOPIC_NAME_IDS).map(([id]) => id);

    const admin = createAdminServerSupabaseClient();
    const weekday = istWeekday(today);
    const [cyclesRes, patternRes, namesRes, templatesRes, quizRes, course, availability] = await Promise.all([
      supabase.from("exam_cycles").select("exam_id, status, cycle_year, created_at, exam_window_start, exam_window_end, dates_tentative").eq("exam_id", exam.id),
      supabase.from("exam_patterns").select("duration_minutes, exam_cycles!inner(exam_id)").eq("exam_cycles.exam_id", exam.id).eq("is_active", true),
      // the session read: a hidden / QA topic answers no row (never shown)
      topicIds.length ? supabase.from("canonical_taxonomy_nodes").select("id, name").in("id", topicIds) : Promise.resolve({ data: [] as Array<{ id: string; name: string }>, error: null }),
      // today's Daily Mock (= the mock page's rule: the exam's "<slug>-daily-<weekday>" template, its published fixed mock)
      admin
        .from("mock_templates")
        .select("slug, mock_tests(id, title, duration_minutes, total_questions, status, is_dynamic)")
        .eq("exam_id", exam.id)
        .eq("is_active", true)
        .like("slug", `%-daily-${weekday}`),
      // today's Daily 10Q (the current-affairs quiz mock of today's India date; only when published)
      admin.from("mock_tests").select("id, duration_minutes").eq("slug", `ca-daily-${today}`).eq("status", "published").limit(1),
      // the exam course's own "continue / next lesson" (null when the course is not live); a failed read throws
      ExamCourseService.getCourse(exam.slug),
      // UI-1 D8: THE availability source — a Full mock item only when the exam has ≥ 1 published mock (audit #7)
      loadExamAvailability(),
    ]);

    // exam date: official (wins) → own → none — the Study plan screen's rules
    const cycles: CycleRow[] = (must(cyclesRes) ?? []).map((c) => ({ examId: c.exam_id, status: c.status, cycleYear: c.cycle_year, createdAt: c.created_at, windowStart: c.exam_window_start, windowEnd: c.exam_window_end, tentative: c.dates_tentative === true }));
    const official = officialDate(pickCycle(cycles), today);
    const own = onboarding.ownExamDates[exam.slug] ?? null;
    const examDate = examDateView(official, own, today);
    const days = daysToExam(today, official, official ? null : own);

    const patternMinutes = (must(patternRes) ?? []).map((p) => Number(p.duration_minutes)).filter((m) => Number.isFinite(m) && m > 0);
    const visibleNames = new Map((must(namesRes) ?? []).map((t) => [t.id, t.name]));

    // the Daily Mock template: the exact slug first, else one that ends with the weekday (as the mock page)
    const templates = must(templatesRes) ?? [];
    const tpl = templates.find((t) => t.slug === `${exam.slug}-daily-${weekday}`) ?? templates.find((t) => String(t.slug ?? "").endsWith(`-daily-${weekday}`)) ?? null;
    const dm = tpl ? (Array.isArray(tpl.mock_tests) ? tpl.mock_tests : [tpl.mock_tests]).find((m) => m && m.status === "published" && m.is_dynamic === false) ?? null : null;
    const quizRow = one(must(quizRes));

    // the weak topic: visible names only, then the practice module's servable check for this exam
    const cands = weakTopicCandidates(openByTopic, visibleNames);
    const servable = cands.length ? await servableTopicCounts(supabase, cands, exam.id) : new Map<string, number>();
    const candCounts = new Map(cands.map((id) => [id, openByTopic.get(id) ?? 0]));
    const weakTopic = pickWeakTopic(candCounts, visibleNames, servable);
    const weakRanked = pickWeakTopics(candCounts, visibleNames, servable, WEAK_TOPICS_SHOWN);
    const learned = await learnedSteps(supabase, userId, weakRanked.map((t) => t.id));
    const setSize = practiceSetSize(onboarding.dailyMinutes && onboarding.dailyMinutes > 0 ? onboarding.dailyMinutes : DEFAULT_DAILY_MINUTES);
    const weakTopics: WeakTopicRow[] = weakRanked.map((t) => ({
      ...t,
      href: `/practice/session?${new URLSearchParams({ topic: t.id, exam: exam.slug, n: String(setSize) }).toString()}`,
      learned: learned.get(t.id) ?? null,
    }));

    // lessons: the course's continue / next lesson; else the newest lesson being read anywhere
    const reading = progress.filter((p) => p.status === "READING");
    const todayRow = progress.find((p) => p.updated_at >= tStart) ?? null;
    const inCourse = (id: string) => course?.order.find((l) => l.documentId === id) ?? null;
    const needDocs = [...new Set([...(course?.continueLesson ? [] : reading.slice(0, 1).map((p) => p.document_id)), ...(todayRow && !inCourse(todayRow.document_id) ? [todayRow.document_id] : [])])];
    const docs = needDocs.length
      ? must(
          await supabase
            .from("learning_documents")
            .select("id, node:canonical_taxonomy_nodes!learning_documents_node_id_fkey(name, hierarchy_path)")
            .in("id", needDocs)
            .eq("status", "PUBLISHED"),
        ) ?? []
      : [];
    const docById = new Map(docs.map((d) => [d.id, one(d.node)]));
    let lesson: PlanInput["lesson"] = null;
    if (course?.continueLesson) {
      lesson = { name: course.continueLesson.name, href: course.continueLesson.href, started: course.continueLesson.started, first: !course.continueLesson.started && course.totals.completed === 0 };
    } else if (reading[0]) {
      const n = docById.get(reading[0].document_id);
      if (n?.hierarchy_path) lesson = { name: n.name, href: learnHref(n.hierarchy_path), started: true, first: false };
    }
    const todayName = todayRow ? (inCourse(todayRow.document_id)?.name ?? docById.get(todayRow.document_id)?.name ?? null) : null;

    // mocks done (D5: a submitted attempt; today's Daily Mock = started today, as the mock page counts an occurrence)
    const submittedToday = attempts.filter((a) => a.submitted_at && a.submitted_at >= tStart);
    const dailyMockDoneToday = Boolean(dm && attempts.some((a) => a.mock_test_id === dm.id && a.started_at && istDay(a.started_at) === today));
    const quizDoneToday = Boolean(quizRow && submittedToday.some((a) => a.mock_test_id === quizRow.id));
    const otherMockDoneToday = submittedToday.some((a) => a.mock_test_id !== dm?.id && a.mock_test_id !== quizRow?.id);

    // history (fixed for the day)
    const activeYesterday =
      attempts.some((a) => a.submitted_at && a.submitted_at < tStart) || count(pracYesterdayRes) > 0 || count(revYesterdayRes) > 0 || progress.some((p) => p.updated_at >= yStart && p.updated_at < tStart);
    const activeBeforeYesterday =
      count(attemptsBeforeRes) > 0 || count(pracBeforeRes) > 0 || count(revBeforeRes) > 0 || progress.some((p) => p.updated_at < yStart) || progress.length === PROGRESS_ROWS;
    const activeBeforeToday = activeYesterday || activeBeforeYesterday || count(mistakesBeforeRes) > 0;

    const input: PlanInput = {
      today,
      dailyMinutes: onboarding.dailyMinutes,
      exam: { slug: exam.slug, title: exam.title, daysToExam: days },
      history: { activeBeforeToday, activeYesterday, activeBeforeYesterday },
      revise: { dueNow: count(dueRes), reviewedToday: count(revTodayRes), cap: queueCap(onboarding.dailyMinutes) },
      weakTopic,
      practice: { topicAnswersToday: count(topicTodayRes), diagnosticAnswersToday: count(diagTodayRes) },
      lesson,
      lessonToday: todayName ? { name: todayName } : null,
      quiz: quizRow ? { id: quizRow.id, minutes: quizRow.duration_minutes ?? null } : null,
      quizDoneToday,
      dailyMock: dm ? { id: dm.id, title: dm.title, minutes: Number(dm.duration_minutes) || 0, questions: Number(dm.total_questions) || 0 } : null,
      dailyMockDoneToday,
      fullMock: patternMinutes.length && examHasPublishedMock(availability, exam.id) ? { minutes: Math.max(...patternMinutes) } : null,
      otherMockDoneToday,
    };
    return { kind: "plan", plan: buildTodayPlan(input), examDate, weakTopics, examCount: onboarding.examSlugs.length };
  } catch {
    return { kind: "error" };
  }
}

/**
 * UI-1 D5: the rail's "learned" step for the weak topics — 2 own-row reads (published NODE_LESSON documents of the topics,
 * then the student's COMPLETED progress on them). Optional: a failed read leaves every step undrawn (null), it never
 * fails the plan. TM-1b replaces this with fn_topic_status (197), which also counts the active subtopics' lessons.
 */
async function learnedSteps(supabase: AppSupabaseClient, userId: string, topicIds: string[]): Promise<Map<string, boolean | null>> {
  const out = new Map<string, boolean | null>();
  if (!topicIds.length) return out;
  try {
    const docsRes = await supabase.from("learning_documents").select("id, node_id").in("node_id", topicIds).eq("document_type", "NODE_LESSON").eq("status", "PUBLISHED").limit(500);
    if (docsRes.error || !Array.isArray(docsRes.data)) return out;
    const docs = docsRes.data.filter((d): d is { id: string; node_id: string } => typeof d?.id === "string" && typeof d?.node_id === "string");
    if (docs.length >= 500) return out; // cut short → unknown, never a guess
    const doneRes = docs.length
      ? await supabase.from("user_lesson_progress").select("document_id").eq("user_id", userId).eq("status", "COMPLETED").in("document_id", docs.map((d) => d.id))
      : { data: [] as Array<{ document_id: string }>, error: null };
    if (doneRes.error || !Array.isArray(doneRes.data)) return out;
    const done = new Set(doneRes.data.map((r) => r.document_id));
    for (const id of topicIds) {
      const mine = docs.filter((d) => d.node_id === id);
      out.set(id, mine.length ? mine.every((d) => done.has(d.id)) : null);
    }
    return out;
  } catch {
    return out;
  }
}
