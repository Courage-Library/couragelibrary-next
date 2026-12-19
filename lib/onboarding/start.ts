/**
 * ONBOARD-1 Phase A — the Start screen (decision 119; owner D7: the fallback order). Pure; the server loads the inputs
 * (lib/onboarding/server.ts → loadStartInputs) and the offline gate checks every branch.
 *   order   today's Daily Mock (open 05:00–23:59 IST, published) → a 10-question topic test of the highest-weightage
 *           topic that has ≥ 10 practice questions → the first free lesson → the exam page
 *   honest  when the exam has no published mock at all: "Full <exam> mocks are coming soon" (R12); when mocks exist but
 *           no Daily Mock is open today: closed before 5 am / none today
 *   rows    the other choices that exist (a lesson, the exam page; the topic test when the hero is the Daily Mock)
 * A main exam that is not live yet ("coming soon") gets an honest card that opens its category.
 */
import { ONBOARDING_COPY as C } from "@/content/onboarding";

export const DAILY_OPEN_HOUR = 5;
export const TOPIC_TEST_SIZE = 10;
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
const TIER_RANK: Record<string, number> = { HIGH_YIELD: 0, CORE: 1, MODERATE: 2, LOW: 3, OPTIONAL: 4 };

/** IST weekday name and hour for a moment. */
export function istClock(now: Date = new Date()): { weekday: (typeof WEEKDAYS)[number]; hour: number } {
  const ist = new Date(now.getTime() + 330 * 60 * 1000);
  return { weekday: WEEKDAYS[ist.getUTCDay()], hour: ist.getUTCHours() };
}

export type DailyTemplate = {
  slug: string;
  tests: Array<{ id: string; status: string | null; isDynamic: boolean | null; questions: number | null; minutes: number | null }>;
};
export type DailyMock = { state: "open"; testId: string; questions: number; minutes: number } | { state: "closed" } | { state: "none" };

/** Today's Daily Mock of ONE exam: its template slug ends with "-daily-<IST weekday>" and has a published, static test. */
export function todaysDailyMock(templates: readonly DailyTemplate[], now: Date = new Date()): DailyMock {
  const { weekday, hour } = istClock(now);
  for (const t of templates) {
    if (!t.slug.endsWith(`-daily-${weekday}`)) continue;
    const test = t.tests.find((x) => x.status === "published" && x.isDynamic === false);
    if (!test) continue;
    if (hour < DAILY_OPEN_HOUR) return { state: "closed" };
    return { state: "open", testId: test.id, questions: test.questions ?? 0, minutes: test.minutes ?? 0 };
  }
  return { state: "none" };
}

export type StartTopic = { id: string; name: string; tier: string | null; count: number; order: number };

/** The highest-weightage topic with at least 10 practice questions (ties: course order). */
export function pickTopicTest(topics: readonly StartTopic[]): StartTopic | null {
  const rank = (t: StartTopic) => TIER_RANK[t.tier ?? ""] ?? 5;
  return [...topics].filter((t) => t.count >= TOPIC_TEST_SIZE).sort((a, b) => rank(a) - rank(b) || a.order - b.order)[0] ?? null;
}

export type StartExam = { slug: string; title: string; status: "LIVE" | "SOON"; categorySlug: string | null };
export type StartInputs = {
  exam: StartExam;
  language: "en" | "hi";
  daily: DailyMock;
  hasAnyMock: boolean;
  topic: StartTopic | null;
  lesson: { name: string; href: string; minutes: number | null } | null;
};
export type StartCard = { kind: "daily" | "topic" | "lesson" | "exam" | "soon"; eyebrow: string; title: string; meta: string; href: string; cta: string };
export type StartRow = { label: string; href: string };
export type StartPlan = { hero: StartCard; note: string | null; rows: StartRow[] };

export const topicTestHref = (topicId: string, examSlug: string) =>
  `/practice/session?${new URLSearchParams({ topic: topicId, exam: examSlug, n: String(TOPIC_TEST_SIZE) })}`;
export const examPageHref = (slug: string) => `/exams/${encodeURIComponent(slug)}`;

export function resolveStart(i: StartInputs): StartPlan {
  const { exam } = i;
  const eyebrow = C.start.eyebrow(exam.title);
  if (exam.status === "SOON") {
    const href = exam.categorySlug ? examPageHref(exam.categorySlug) : "/exams";
    return { hero: { kind: "soon", eyebrow, title: C.start.soonExam.title(exam.title), meta: C.start.soonExam.meta, href, cta: C.start.soonExam.cta }, note: null, rows: [{ label: C.start.rowDashboard, href: "/dashboard" }] };
  }
  const medium = i.language === "hi" ? "Hindi" : "English";
  const examRow: StartRow = { label: C.start.rowExam(exam.title), href: examPageHref(exam.slug) };
  const lessonRow: StartRow | null = i.lesson ? { label: C.start.rowLesson, href: i.lesson.href } : null;
  const topicRow: StartRow | null = i.topic ? { label: C.start.rowTopic, href: topicTestHref(i.topic.id, exam.slug) } : null;

  if (i.daily.state === "open") {
    const hero: StartCard = { kind: "daily", eyebrow, title: C.start.daily.title, meta: C.start.daily.meta(i.daily.questions, i.daily.minutes), href: `/mock-tests/${encodeURIComponent(i.daily.testId)}`, cta: C.start.go };
    return { hero, note: null, rows: [topicRow, lessonRow, examRow].filter((r): r is StartRow => !!r).slice(0, 2) };
  }

  let hero: StartCard;
  let what: string | null = null;
  if (i.topic) {
    hero = { kind: "topic", eyebrow, title: C.start.topic.title, meta: C.start.topic.meta(medium, i.topic.name), href: topicTestHref(i.topic.id, exam.slug), cta: C.start.go };
    what = C.start.whatTopic;
  } else if (i.lesson) {
    hero = { kind: "lesson", eyebrow, title: C.start.lesson.title, meta: C.start.lesson.meta(i.lesson.name, i.lesson.minutes), href: i.lesson.href, cta: C.start.go };
    what = C.start.whatLesson;
  } else {
    hero = { kind: "exam", eyebrow, title: C.start.examPage.title(exam.title), meta: C.start.examPage.meta, href: examPageHref(exam.slug), cta: C.start.go };
  }

  let note: string | null = null;
  if (!i.hasAnyMock) note = what ? C.start.mocksSoon(exam.title, what) : null;
  else if (i.daily.state === "closed") note = C.start.dailyClosed;
  else note = C.start.noDailyToday(exam.title);

  const rows = [hero.kind === "lesson" ? null : lessonRow, hero.kind === "exam" ? null : examRow].filter((r): r is StartRow => !!r);
  return { hero, note, rows };
}

/** Veer greets by first name only when it is a plain name (never an e-mail part); else no name. */
export function greetingName(fullName: unknown): string | null {
  if (typeof fullName !== "string") return null;
  const first = fullName.trim().split(/\s+/)[0] ?? "";
  return /^\p{L}[\p{L}\p{M}'-]{0,29}$/u.test(first) ? first : null; // \p{M}: Devanagari vowel signs
}
