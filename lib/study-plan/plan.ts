/**
 * DAILY-STUDY-PLAN Phase 1 (owner decisions D1–D8, mockup approved 28 Dec 2026) — THE rules of "Today's plan". Pure: the
 * dashboard card, the /plan page and the offline gate (scripts/test_daily_study_plan.cjs) all use buildTodayPlan; there is
 * no second copy of these rules. The server read model (lib/study-plan/server.ts) only gathers the student's own facts.
 *
 *   D3 order        revise mistakes due → weak-topic practice → one lesson → Daily 10Q (only when published) → today's
 *                   Daily Mock. 3 / 4 / 5 items for ≤ 30 / < 90 / ≥ 90 daily minutes; the estimated minutes of the plan
 *                   never exceed the daily minutes (an item that does not fit is left out).
 *   exam distance   < 30 days: revision and mocks first (revise → mock → practice → 10Q → lesson); < 7 days: no new
 *                   lesson (continuing one is fine); ≤ 30 days and a multiple of 3 days out: a full mock instead of the
 *                   Daily Mock when it fits the daily minutes. No exam date → none of these rules.
 *   D4 revision     Memory Lock items due today (ml_due_at, India time); the session size is the Memory Lock queue cap.
 *   D5 ticks        an item is done only from real activity today (India time) — never a manual tick.
 *   new student     no activity before today: a 10-question diagnostic takes the practice slot.
 *   missed day      active before yesterday, nothing yesterday: a lighter plan (¾ of the daily minutes, one item fewer).
 * Every input is fixed for the day (counts of "before today" / "yesterday" activity), so the plan does not reshuffle
 * while the student works through it: items only turn done.
 */
import { DIAGNOSTIC_SIZE } from "@/lib/practice/engine";
import { daysBetween } from "@/lib/memory-lock/scheduler";

export const DEFAULT_DAILY_MINUTES = 60;
export const REVISE_MIN_MINUTES = 5;
export const REVISE_MAX_MINUTES = 20;
export const LESSON_MINUTES = 15;
export const QUIZ_DEFAULT_MINUTES = 8;
export const CLOSE_DAYS = 30;
export const NO_NEW_LESSON_DAYS = 7;
export const FULL_MOCK_EVERY = 3;
export const MISSED_SHARE = 0.75;
export { DIAGNOSTIC_SIZE };

export type PlanItemKind = "revise" | "practice" | "diagnostic" | "lesson" | "quiz" | "daily-mock" | "full-mock";
export type PlanMode = "new" | "normal" | "missed" | "close";

export interface PlanItem {
  kind: PlanItemKind;
  title: string;
  reason: string;
  minutes: number;
  href: string;
  done: boolean;
}

export interface PlanInput {
  /** today in India, YYYY-MM-DD */
  today: string;
  /** user_onboarding.daily_minutes (null = not set yet) */
  dailyMinutes: number | null;
  exam: { slug: string; title: string; daysToExam: number | null };
  /** activity facts that do not change during the day */
  history: { activeBeforeToday: boolean; activeYesterday: boolean; activeBeforeYesterday: boolean };
  /** Memory Lock: items due now (due day ≤ today), items answered today, the session size */
  revise: { dueNow: number; reviewedToday: number; cap: number };
  /** the weak topic (most open mistakes, visible, servable for the exam) — null when there is none */
  weakTopic: { id: string; name: string; openMistakes: number } | null;
  practice: { topicAnswersToday: number; diagnosticAnswersToday: number };
  /** the lesson to continue / start (course order first) */
  lesson: { name: string; href: string; started: boolean; first: boolean } | null;
  /** a lesson the student read today (its name) — the lesson item is done */
  lessonToday: { name: string } | null;
  quiz: { id: string; minutes: number | null } | null;
  quizDoneToday: boolean;
  dailyMock: { id: string; title: string; minutes: number; questions: number } | null;
  dailyMockDoneToday: boolean;
  /** the exam's full mock length (minutes, from the active pattern) — null when unknown */
  fullMock: { minutes: number } | null;
  /** a submitted mock today that is neither today's Daily Mock nor the Daily 10Q */
  otherMockDoneToday: boolean;
}

export interface TodayPlan {
  today: string;
  mode: PlanMode;
  note: string | null;
  summary: string;
  items: PlanItem[];
  doneCount: number;
  allDone: boolean;
  totalMinutes: number;
  minutesLeft: number;
  dailyMinutes: number;
  dailyMinutesSet: boolean;
  daysToExam: number | null;
  examTitle: string;
  examSlug: string;
}

/** ≤ 30 → 3 items, < 90 → 4, ≥ 90 → 5 (D3). */
export function itemCountFor(minutes: number): number {
  return minutes <= 30 ? 3 : minutes < 90 ? 4 : 5;
}

export function isCloseToExam(days: number | null): boolean {
  return days !== null && days >= 0 && days < CLOSE_DAYS;
}

/** a full-mock day: ≤ 30 days out and a multiple of 3 days before the exam (deterministic for the day) */
export function isFullMockDay(days: number | null): boolean {
  return days !== null && days >= 0 && days <= CLOSE_DAYS && days % FULL_MOCK_EVERY === 0;
}

export function planMode(input: Pick<PlanInput, "history" | "exam">): PlanMode {
  if (isCloseToExam(input.exam.daysToExam)) return "close";
  if (!input.history.activeBeforeToday) return "new";
  if (input.history.activeBeforeYesterday && !input.history.activeYesterday) return "missed";
  return "normal";
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function examWhen(days: number): string {
  return days === 0 ? "Exam today" : days === 1 ? "Exam tomorrow" : `Exam in ${days} days`;
}

function noteFor(mode: PlanMode, days: number | null): string | null {
  if (mode === "close" && days !== null) return `${examWhen(days)}: revision and mocks first${days < NO_NEW_LESSON_DAYS ? ", no new lessons" : ""}.`;
  if (mode === "new") return "Your plan gets smarter as you practice: revision and weak-topic items appear once you have mistakes to work on.";
  if (mode === "missed") return "Welcome back. Here is a lighter plan to get going again.";
  return null;
}

/** the weak topic: most open mistakes first, then the topic name; only topics the student's session can read (a hidden /
 *  QA topic has no visible name and is never shown) and that have servable questions for the exam */
export function pickWeakTopic(
  openByTopic: ReadonlyMap<string, number>,
  visibleNames: ReadonlyMap<string, string>,
  servable: ReadonlyMap<string, number>,
): { id: string; name: string; openMistakes: number } | null {
  const ranked = [...openByTopic.entries()]
    .filter(([id, n]) => n > 0 && visibleNames.has(id) && (servable.get(id) ?? 0) > 0)
    .map(([id, n]) => ({ id, name: visibleNames.get(id) as string, openMistakes: n }))
    .sort((a, b) => b.openMistakes - a.openMistakes || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return ranked[0] ?? null;
}

/** UI-1 TODAY (D5): the Weak topics rows — exactly pickWeakTopic's ranking and filters, the first `max` topics */
export function pickWeakTopics(
  openByTopic: ReadonlyMap<string, number>,
  visibleNames: ReadonlyMap<string, string>,
  servable: ReadonlyMap<string, number>,
  max = 3,
): Array<{ id: string; name: string; openMistakes: number }> {
  return [...openByTopic.entries()]
    .filter(([id, n]) => n > 0 && visibleNames.has(id) && (servable.get(id) ?? 0) > 0)
    .map(([id, n]) => ({ id, name: visibleNames.get(id) as string, openMistakes: n }))
    .sort((a, b) => b.openMistakes - a.openMistakes || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .slice(0, Math.max(0, max));
}

/** the weak-topic candidates worth a servable check (most open mistakes first, visible names only) */
export function weakTopicCandidates(openByTopic: ReadonlyMap<string, number>, visibleNames: ReadonlyMap<string, string>, max = 5): string[] {
  return [...openByTopic.entries()]
    .filter(([id, n]) => n > 0 && visibleNames.has(id))
    .sort((a, b) => b[1] - a[1] || (visibleNames.get(a[0]) as string).localeCompare(visibleNames.get(b[0]) as string) || a[0].localeCompare(b[0]))
    .slice(0, max)
    .map(([id]) => id);
}

export function practiceSetSize(dailyMinutes: number): 5 | 10 {
  return dailyMinutes >= 45 ? 10 : 5;
}

const q = (v: Record<string, string>) => new URLSearchParams(v).toString();

/** every possible item for today, in the D3 order (or the exam-close order), before the count and minutes caps */
function candidates(input: PlanInput, daily: number, mode: PlanMode): { list: PlanItem[]; anchor: PlanItem | null } {
  const days = input.exam.daysToExam;
  const close = isCloseToExam(days);
  const done = "Done today";
  const out: Partial<Record<"revise" | "practice" | "lesson" | "quiz" | "mock", PlanItem>> = {};

  // revise — Memory Lock items due today (D4)
  const { dueNow, reviewedToday, cap } = input.revise;
  const target = Math.min(Math.max(1, cap), dueNow + reviewedToday);
  if (target > 0) {
    const isDone = dueNow === 0 || reviewedToday >= cap;
    out.revise = {
      kind: "revise",
      title: "Revise mistakes due",
      reason: isDone ? done : dueNow > cap ? `${cap} of ${dueNow} mistakes due today` : `${plural(dueNow, "mistake")} due today`,
      minutes: Math.min(REVISE_MAX_MINUTES, Math.max(REVISE_MIN_MINUTES, target)),
      href: "/memory-lock/session",
      done: isDone,
    };
  }

  // practice — a new student: the diagnostic; otherwise the weak topic
  if (mode === "new" || !input.history.activeBeforeToday) {
    const isDone = input.practice.diagnosticAnswersToday >= DIAGNOSTIC_SIZE;
    out.practice = {
      kind: "diagnostic",
      title: `${DIAGNOSTIC_SIZE}-question diagnostic`,
      reason: isDone ? done : "Find your strong and weak topics",
      minutes: 15,
      href: `/practice/session?${q({ exam: input.exam.slug, mode: "diagnostic" })}`,
      done: isDone,
    };
  } else {
    const n = practiceSetSize(daily);
    const isDone = input.practice.topicAnswersToday >= n;
    const t = input.weakTopic;
    if (t || isDone) {
      out.practice = {
        kind: "practice",
        title: isDone || !t ? "Topic practice" : `Practice: ${t.name}`,
        reason: isDone || !t ? done : `${plural(t.openMistakes, "open mistake")} here · ${n} questions`,
        minutes: n === 10 ? 15 : 8,
        href: t ? `/practice/session?${q({ topic: t.id, exam: input.exam.slug, n: String(n) })}` : "/practice",
        done: isDone,
      };
    }
  }

  // lesson — continue / next in course order; < 7 days before the exam only a lesson already started
  if (input.lessonToday) {
    out.lesson = { kind: "lesson", title: `Lesson: ${input.lessonToday.name}`, reason: done, minutes: LESSON_MINUTES, href: input.lesson?.href ?? "/learn", done: true };
  } else if (input.lesson && !(days !== null && days >= 0 && days < NO_NEW_LESSON_DAYS && !input.lesson.started)) {
    const l = input.lesson;
    out.lesson = {
      kind: "lesson",
      title: l.started ? `Continue lesson: ${l.name}` : `Start: ${l.name}`,
      reason: l.started ? "Pick up where you left off" : l.first ? "First lesson of your course" : "Next lesson of your course",
      minutes: LESSON_MINUTES,
      href: l.href,
      done: false,
    };
  }

  // Daily 10Q — only when today's quiz is published
  if (input.quiz) {
    out.quiz = {
      kind: "quiz",
      title: "Daily 10Q",
      reason: input.quizDoneToday ? done : "Today's current affairs quiz",
      minutes: input.quiz.minutes && input.quiz.minutes > 0 ? input.quiz.minutes : QUIZ_DEFAULT_MINUTES,
      href: `/mock-tests/${input.quiz.id}`,
      done: input.quizDoneToday,
    };
  }

  // the mock: a full mock on a full-mock day when it fits the daily minutes, else today's Daily Mock
  let anchor: PlanItem | null = null;
  if (isFullMockDay(days) && input.fullMock && input.fullMock.minutes > 0 && input.fullMock.minutes <= daily) {
    anchor = {
      kind: "full-mock",
      title: "Full mock",
      reason: input.otherMockDoneToday ? done : "Exam is close: a full mock every third day",
      minutes: input.fullMock.minutes,
      href: `/mock-tests?${q({ exam: input.exam.slug })}`,
      done: input.otherMockDoneToday,
    };
    out.mock = anchor;
  } else if (input.dailyMock && input.dailyMock.minutes > 0) {
    const m = input.dailyMock;
    out.mock = {
      kind: "daily-mock",
      title: "Today's Daily Mock",
      reason: input.dailyMockDoneToday ? done : `${plural(m.questions, "question")} · ${m.title}`,
      minutes: m.minutes,
      href: `/mock-tests/${m.id}`,
      done: input.dailyMockDoneToday,
    };
  }

  const order = close ? (["revise", "mock", "practice", "quiz", "lesson"] as const) : (["revise", "practice", "lesson", "quiz", "mock"] as const);
  return { list: order.flatMap((k) => (out[k] ? [out[k] as PlanItem] : [])), anchor };
}

export function buildTodayPlan(input: PlanInput): TodayPlan {
  const dailyMinutesSet = typeof input.dailyMinutes === "number" && input.dailyMinutes > 0;
  const daily = dailyMinutesSet ? (input.dailyMinutes as number) : DEFAULT_DAILY_MINUTES;
  const mode = planMode(input);
  const budget = mode === "missed" ? Math.max(5, Math.floor((daily * MISSED_SHARE) / 5) * 5) : daily;
  const maxItems = mode === "missed" ? Math.max(3, itemCountFor(daily) - 1) : itemCountFor(daily);
  const { list, anchor } = candidates(input, budget, mode);

  // the count and minutes caps, in order; a full mock on its day is placed first (it is the day's anchor)
  const picked = new Set<PlanItem>();
  let used = 0;
  if (anchor && anchor.minutes <= budget) {
    picked.add(anchor);
    used += anchor.minutes;
  }
  for (const it of list) {
    if (picked.has(it)) continue;
    if (picked.size >= maxItems) break;
    if (used + it.minutes > budget) continue;
    picked.add(it);
    used += it.minutes;
  }
  const items = list.filter((it) => picked.has(it));
  const doneCount = items.filter((i) => i.done).length;
  const totalMinutes = items.reduce((a, i) => a + i.minutes, 0);
  const minutesLeft = items.filter((i) => !i.done).reduce((a, i) => a + i.minutes, 0);
  const allDone = items.length > 0 && doneCount === items.length;
  const days = input.exam.daysToExam;
  const n = items.length;
  const summary = allDone
    ? "All done for today"
    : doneCount > 0
      ? `${doneCount} of ${n} done · about ${minutesLeft} min left`
      : mode === "new"
        ? `Your first plan · about ${totalMinutes} min`
        : mode === "missed"
          ? `A shorter plan today · about ${totalMinutes} min`
          : mode === "close" && days !== null
            ? `${plural(n, "item")} · about ${totalMinutes} min · ${examWhen(days).replace(/^Exam/, "exam")}`
            : `${plural(n, "item")} · about ${totalMinutes} min`;
  return {
    today: input.today,
    mode,
    note: noteFor(mode, days),
    summary,
    items,
    doneCount,
    allDone,
    totalMinutes,
    minutesLeft,
    dailyMinutes: daily,
    dailyMinutesSet,
    daysToExam: days,
    examTitle: input.exam.title,
    examSlug: input.exam.slug,
  };
}

/** days from today to the exam date the student sees (official window start wins, else the own date); a window that has
 *  started but not ended → 0; no date / over → null */
export function daysToExam(today: string, official: { start: string; end: string | null } | null, own: string | null | undefined): number | null {
  if (official) {
    if (official.start >= today) return daysBetween(today, official.start);
    if ((official.end ?? official.start) >= today) return 0;
    return null;
  }
  if (own && /^\d{4}-\d{2}-\d{2}$/.test(own) && own >= today) return daysBetween(today, own);
  return null;
}
