/**
 * LEARN-CANONICAL L2 (decision 118): the Learn tab (/learn) view model — pure (no data access), shared by the loader
 * (services/learning/learn-index.service.ts), the page and gate LEARN-CANONICAL-L2.
 *
 * Owner rules (mockup approved 21 Dec 2026):
 *   - status words are Read / In progress / Not started only (no mastery labels)
 *   - every lesson is free: no lock and no Pro tag on any lesson
 *   - a topic without a lesson stays listed: "Lesson coming soon" + "Practice N" (N = the real count, at most 10)
 *   - no exam → all lessons by subject + "Choose exam"; a course not live → the lessons already covering that exam's
 *     topics, else "No lessons for <exam> yet"
 *   - "Counts for" only for a lesson whose topic is in another of the student's OWN exams
 *   - Hindi medium → the Hindi lesson when it is published, else the English one with "Hindi coming soon"
 * UI-4 LEARN (owner D1–D15, 1 Jan 2027, "calm study desk"): subjects are rows that open the subject screen
 * (?subject=, server-rendered); a topic is "learned" only when every lesson in it is read (the one rail step with data
 * until TM-1b); no mastery status; "Continue reading" says how far the saved position is.
 */
import type { LessonStatus } from "@/lib/learning/course-view";
import type { CourseStructure } from "@/lib/learning/course-structure";

export const LEARN_STATUS_TEXT: Record<LessonStatus, string> = { COMPLETED: "Read", READING: "In progress", NOT_STARTED: "Not started" };
export const LEARN_ACTION_TEXT: Record<LessonStatus, string> = { COMPLETED: "Open", READING: "Continue", NOT_STARTED: "Start" };

/**
 * Settings › My exams (/settings/exams) ships with ONBOARD-1 Phase C. Flip to true in the same change that adds
 * app/(site)/settings/exams/page.tsx — gate LEARN-CANONICAL-L2 fails when this and the route file disagree.
 */
export const SETTINGS_EXAMS_READY = true;
export const SETTINGS_EXAMS_HREF = "/settings/exams";

/** "Choose exam": Settings › My exams (onboarding on); until then the setup flow (onboarding on), else the exam list. */
export function chooseExamHref(signedIn: boolean, onboardingEnabled: boolean, settingsReady: boolean = SETTINGS_EXAMS_READY): string {
  if (!signedIn) return "/exams";
  // ONBOARD-1 Phase C: Settings › My exams is an ONBOARDING_ENABLED page (404 while off) — never a link to a 404
  if (settingsReady && onboardingEnabled) return SETTINGS_EXAMS_HREF;
  return onboardingEnabled ? "/onboarding" : "/exams";
}

/**
 * The Learn tab's practice link (a topic row) and the lesson end's main action. Decision 118 writes "Practise 10 on this
 * topic"; the site keeps ONE spelling (UX-FIX-1 X-10: "Practice", as in the Practice tab), so the labels read "Practice".
 */
export const practiceShortLabel = (n: number) => `Practice ${n}`;
export const lessonEndPracticeLabel = (n: number) => `Practice ${n} on this topic`;

export interface LearnLesson {
  id: string;
  title: string;
  topic: string;
  href: string;
  minutes: number | null;
  status: LessonStatus;
  /** a Hindi-medium student and no published Hindi version: the English lesson is shown with "Hindi coming soon" */
  hindiSoon: boolean;
  /** the student's OTHER exams whose syllabus has this lesson's topic */
  countsFor: string[];
}

export interface LearnTopic {
  key: string;
  title: string;
  state: "READY" | "COMING_SOON";
  lessons: LearnLesson[];
  read: number;
  practice: { href: string; count: number } | null;
  /** UI-4 + TM-1b: the master topic id for the row's StatusChip / TopicRail (getTopicMastery); null = no status read */
  topicId: string | null;
}

export interface LearnSubject {
  slug: string;
  title: string;
  lessons: number;
  readyTopics: number;
  topics: LearnTopic[];
}

export type LearnMode = "COURSE" | "PARTIAL" | "EMPTY" | "ALL";

export interface LearnExam {
  slug: string;
  title: string;
}

export interface LearnIndexView {
  /** COURSE = the exam's course is live; PARTIAL = not live, lessons that already cover its topics; EMPTY = none; ALL = every lesson */
  mode: LearnMode;
  exam: LearnExam | null;
  /** the student's own exams (main exam first) — the picker shows only with 2 or more */
  exams: LearnExam[];
  language: "en" | "hi";
  signedIn: boolean;
  /** shown in ALL mode when the student has no exam (null otherwise) */
  chooseExamHref: string | null;
  subjects: LearnSubject[];
  /** UI-4 D1: the subject screen (?subject=<slug> naming one of `subjects`), else null = the Learn tab itself */
  subject: LearnSubject | null;
  /** UI-4 D7: "+ add exam" (Settings › My exams) while the student has 1–2 exams; null otherwise */
  addExamHref: string | null;
  totals: { lessons: number; read: number };
  continueLesson: { documentId: string; href: string; title: string; subject: string; topic: string; percent?: number; minutesLeft?: number } | null;
}

const STATUS_RANK: Record<LessonStatus, number> = { NOT_STARTED: 0, READING: 1, COMPLETED: 2 };

/** One status per lesson from the progress rows (any language; COMPLETED wins over READING). */
export function statusMap(rows: { document_id: string; status: string }[]): Map<string, LessonStatus> {
  const out = new Map<string, LessonStatus>();
  for (const r of rows) {
    const s: LessonStatus = r.status === "COMPLETED" ? "COMPLETED" : r.status === "READING" ? "READING" : "NOT_STARTED";
    const was = out.get(r.document_id);
    if (!was || STATUS_RANK[s] > STATUS_RANK[was]) out.set(r.document_id, s);
  }
  return out;
}

/** The Hindi link when a Hindi version is published and the student reads in Hindi; the English link otherwise. */
export function lessonLink(href: string, hiAvailable: boolean, language: "en" | "hi"): { href: string; hindiSoon: boolean } {
  if (language !== "hi") return { href, hindiSoon: false };
  if (hiAvailable && href.startsWith("/learn/")) return { href: `/hi${href}`, hindiSoon: false };
  return { href, hindiSoon: true };
}

/**
 * An exam course structure → the Learn tab's subjects. COURSE keeps every topic (coming-soon topics stay listed);
 * PARTIAL keeps only topics that already have a lesson. Current-affairs topics are not lessons (they live under More).
 */
export function subjectsFromCourse(
  structure: Pick<CourseStructure, "subjects">,
  opts: { partial: boolean; language: "en" | "hi"; countsFor?: Map<string, string[]> },
): LearnSubject[] {
  const out: LearnSubject[] = [];
  for (const s of structure.subjects) {
    const topics: LearnTopic[] = [];
    for (const t of s.topics) {
      if (t.state === "CURRENT_AFFAIRS") continue;
      if (opts.partial && t.state !== "READY") continue;
      const lessons: LearnLesson[] = t.lessons.map((l) => {
        const link = lessonLink(l.href, l.hiAvailable, opts.language);
        return {
          id: l.documentId,
          title: l.name,
          topic: t.title,
          href: link.href,
          minutes: l.minutes ?? null,
          status: l.status,
          hindiSoon: link.hindiSoon,
          countsFor: opts.countsFor?.get(l.documentId) ?? [],
        };
      });
      topics.push({
        key: t.unitId,
        title: t.title,
        state: lessons.length ? "READY" : "COMING_SOON",
        lessons,
        read: lessons.filter((l) => l.status === "COMPLETED").length,
        practice: t.practice && t.practice.count > 0 ? { href: t.practice.href, count: t.practice.count } : null,
        topicId: t.topicId ?? null,
      });
    }
    if (!topics.length) continue;
    if (opts.partial && !topics.some((t) => t.lessons.length)) continue;
    out.push({ slug: s.slug, title: s.title, topics, lessons: topics.reduce((n, t) => n + t.lessons.length, 0), readyTopics: topics.filter((t) => t.state === "READY").length });
  }
  return out;
}

export interface AllLessonRow {
  documentId: string;
  title: string;
  href: string;
  hiAvailable: boolean;
  minutes: number | null;
  subject: { slug: string; title: string; order: number };
  topic: { id: string; title: string; order: number };
  /** the lesson's own place under its topic */
  order: number;
}

/** Every servable lesson grouped by subject → topic (ALL mode: no exam, or "All lessons"). No topic status here (topicId
 * null: no syllabus unit → master topic mapping in this mode), so rows keep the learned-only rail. */
export function subjectsFromAll(rows: AllLessonRow[], status: Map<string, LessonStatus>, language: "en" | "hi"): LearnSubject[] {
  const subjects = new Map<string, { s: AllLessonRow["subject"]; topics: Map<string, { t: AllLessonRow["topic"]; rows: AllLessonRow[] }> }>();
  for (const r of rows) {
    const s = subjects.get(r.subject.slug) ?? { s: r.subject, topics: new Map() };
    subjects.set(r.subject.slug, s);
    const t = s.topics.get(r.topic.id) ?? { t: r.topic, rows: [] };
    s.topics.set(r.topic.id, t);
    t.rows.push(r);
  }
  const byOrder = <T extends { order: number; title: string }>(a: T, b: T) => a.order - b.order || a.title.localeCompare(b.title);
  return [...subjects.values()]
    .sort((a, b) => byOrder(a.s, b.s))
    .map(({ s, topics }) => {
      const list: LearnTopic[] = [...topics.values()]
        .sort((a, b) => byOrder(a.t, b.t))
        .map(({ t, rows: rs }) => {
          const lessons = [...rs].sort(byOrder).map((r) => {
            const link = lessonLink(r.href, r.hiAvailable, language);
            const st = status.get(r.documentId) ?? "NOT_STARTED";
            return { id: r.documentId, title: r.title, topic: t.title, href: link.href, minutes: r.minutes, status: st, hindiSoon: link.hindiSoon, countsFor: [] };
          });
          return { key: t.id, title: t.title, state: "READY" as const, lessons, read: lessons.filter((l) => l.status === "COMPLETED").length, practice: null, topicId: null };
        });
      return { slug: s.slug, title: s.title, topics: list, lessons: list.reduce((n, t) => n + t.lessons.length, 0), readyTopics: list.length };
    });
}

/** "Continue reading": the newest lesson in progress that is on this page (never a lesson the student has not started). */
export function continueFrom(subjects: LearnSubject[], reading: { document_id: string; updated_at: string }[]): LearnIndexView["continueLesson"] {
  const where = new Map<string, { l: LearnLesson; subject: string }>();
  for (const s of subjects) for (const t of s.topics) for (const l of t.lessons) where.set(l.id, { l, subject: s.title });
  const newest = [...reading].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).map((r) => where.get(r.document_id)).find((x) => x && x.l.status === "READING");
  return newest ? { documentId: newest.l.id, href: newest.l.href, title: newest.l.title, subject: newest.subject, topic: newest.l.topic } : null;
}

/** UI-4 D1: the subject the URL names (one of this page's subjects); anything else = the Learn tab. */
export function pickSubject(subjects: LearnSubject[], slug: string | null | undefined): LearnSubject | null {
  return (slug && subjects.find((s) => s.slug === slug)) || null;
}

/**
 * UI-4 D5: how far the saved block is — percent of the blocks up to and including it, and the reading minutes of the
 * blocks after it. Null (no numbers) when the block is not in the lesson, or when it is the last block.
 */
export function readingPosition(blocks: unknown[], lastBlockId: string | null | undefined, minutesOf: (blocks: unknown[]) => number | null): { percent: number; minutesLeft: number } | null {
  const ids = blocks.map((b) => (b && typeof b === "object" ? (b as { id?: unknown }).id : null));
  const i = lastBlockId ? ids.indexOf(lastBlockId) : -1;
  if (i < 0 || i >= ids.length - 1) return null;
  const left = minutesOf(blocks.slice(i + 1));
  if (left === null || !Number.isFinite(left)) return null;
  return { percent: Math.min(99, Math.max(1, Math.round(((i + 1) / ids.length) * 100))), minutesLeft: Math.max(1, Math.round(left)) };
}

/** UI-4 D2: a topic is learned only when it has lessons and every one of them is read. */
export const topicLearned = (t: LearnTopic) => t.lessons.length > 0 && t.lessons.every((l) => l.status === "COMPLETED");

/** UI-4 D9: "6 topics · 3 with a lesson · 1 read" — counts only what exists ("read" = learned topics). */
export function subjectLine(s: LearnSubject): string {
  const learned = s.topics.filter(topicLearned).length;
  if (s.readyTopics === 0) return `${plural(s.topics.length, "topic")} · lessons coming soon`;
  return [plural(s.topics.length, "topic"), s.readyTopics < s.topics.length ? `${s.readyTopics} with a lesson` : null, learned > 0 ? `${learned} read` : null].filter(Boolean).join(" · ");
}

/** A lesson row's quiet line: its status word, minutes, and the tags (topic when asked). */
export function lessonLine(l: LearnLesson, showTopic = false): string {
  return [showTopic ? l.topic : null, LEARN_STATUS_TEXT[l.status], l.minutes !== null ? `${l.minutes} min` : null, l.countsFor.length ? `Counts for: ${l.countsFor.join(", ")}` : null, l.hindiSoon ? "Hindi coming soon" : null]
    .filter(Boolean)
    .join(" · ");
}

/** For each lesson, the student's other exams whose course has it (only the student's own exams; never the current one). */
export function countsForMap(current: string, others: { title: string; slug: string; documentIds: string[] }[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const o of others) {
    if (o.slug === current) continue;
    for (const id of new Set(o.documentIds)) out.set(id, [...(out.get(id) ?? []), o.title]);
  }
  return out;
}

export function totalsOf(subjects: LearnSubject[]): LearnIndexView["totals"] {
  const all = subjects.flatMap((s) => s.topics.flatMap((t) => t.lessons));
  return { lessons: all.length, read: all.filter((l) => l.status === "COMPLETED").length };
}

const norm = (s: string) => s.toLocaleLowerCase("en-IN").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();

/** Simple search over the lessons already on the page: every word of the query in the lesson title or its topic name. */
export function searchLessons(subjects: LearnSubject[], query: string): (LearnLesson & { subject: string })[] {
  const words = norm(query).split(" ").filter(Boolean);
  if (!words.length) return [];
  const out: (LearnLesson & { subject: string })[] = [];
  for (const s of subjects)
    for (const t of s.topics)
      for (const l of t.lessons) {
        const hay = norm(`${l.title} ${l.topic}`);
        if (words.every((w) => hay.includes(w))) out.push({ ...l, subject: s.title });
      }
  return out;
}

/** "4 of 6 topics ready" / "3 lessons" — counts only what exists. */
export const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
export function topicLine(t: LearnTopic): string {
  if (t.state === "COMING_SOON") return "Lesson coming soon";
  return t.read > 0 ? `${plural(t.lessons.length, "lesson")} · ${t.read} read` : plural(t.lessons.length, "lesson");
}
