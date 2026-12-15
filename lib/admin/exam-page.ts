/**
 * ADMIN-UX-17 (owner decision 160): the one exam page (/admin/exams/onboarding?examId=…). Pure: no React, no env, no
 * reads — the gate loads it. The SERVER decides what passes and what blocks (ExamReadinessService); this file only says
 * it in plain words, keyed by check id, and where to fix it. An id without an entry fails the gate (X-08).
 */
import type { ExamDeletionDependencies } from "@/services/exam-onboarding/exam-onboarding.service";
import type { ExamReadinessReport, ReadinessCheckItem } from "@/services/exam-onboarding/exam-readiness.service";

/** what the page shows of the server's readiness report */
export type ExamPageReport = Omit<ExamReadinessReport, "dimensionBreakdown">;

export const EXAM_TABS = [
  { key: "overview", label: "Overview" },
  { key: "details", label: "Details" },
  { key: "cycle", label: "Cycle & dates" },
  { key: "posts", label: "Posts" },
  { key: "syllabus", label: "Syllabus" },
  { key: "guides", label: "Guides" },
] as const;
export type ExamTabKey = (typeof EXAM_TABS)[number]["key"];

/** the old ?step= links (1–6) still open the matching tab */
const STEP_TAB: Record<string, ExamTabKey> = { "1": "details", "2": "cycle", "3": "posts", "4": "syllabus", "5": "guides", "6": "overview" };
export function parseExamTab(tab: string | undefined, step?: string): ExamTabKey {
  return EXAM_TABS.find((t) => t.key === tab)?.key ?? STEP_TAB[step ?? ""] ?? "overview";
}

/** the tab after this one, for a new exam's "Next →" (null on the last tab) */
export function nextExamTab(tab: ExamTabKey): (typeof EXAM_TABS)[number] | null {
  return EXAM_TABS[EXAM_TABS.findIndex((t) => t.key === tab) + 1] ?? null;
}

/** where a failed check is fixed: a tab of this page, or another admin page */
export type FixTarget = { tab: Exclude<ExamTabKey, "overview"> } | { href: (examId: string) => string; adminOnly?: boolean };
interface CheckCopy {
  /** what is missing, said when the check fails */
  title: string;
  hint: string;
  /** the same check once it passes (the folded list) */
  passed: string;
  action: string;
  fix: FixTarget;
}

export const CHECK_COPY: Record<string, CheckCopy> = {
  CHK_ID_EXAM_EXISTS: { title: "Exam name missing", hint: "Give the exam the name students know.", passed: "exam name", action: "Fix", fix: { tab: "details" } },
  CHK_ID_SLUG_VALID: { title: "Page address not valid", hint: "Use small letters, numbers and hyphens, e.g. ssc-chsl.", passed: "page address", action: "Fix", fix: { tab: "details" } },
  CHK_ID_DESC_EXISTS: { title: "Description missing", hint: "One or two sentences about the exam.", passed: "description", action: "Add description", fix: { tab: "details" } },
  CHK_ORG_BOUND: { title: "No conducting body", hint: "Choose who conducts the exam.", passed: "conducting body", action: "Fix", fix: { tab: "details" } },
  CHK_ORG_ACTIVE: { title: "Conducting body not active", hint: "The exam's conducting body must be active.", passed: "conducting body active", action: "Open conducting bodies", fix: { href: () => "/admin/exams/bodies" } },
  CHK_CYC_EXISTS: { title: "No recruitment cycle", hint: "Add the cycle year, e.g. 2026.", passed: "recruitment cycle", action: "Fix", fix: { tab: "cycle" } },
  CHK_DATES_NOTIF: { title: "Notification date missing", hint: "Students see it once you fill it in.", passed: "notification date", action: "Add date", fix: { tab: "cycle" } },
  CHK_DATES_APP_WINDOW: { title: "Application dates missing", hint: "When applications open and close.", passed: "application dates", action: "Add dates", fix: { tab: "cycle" } },
  CHK_POSTS_CONFIGURED: { title: "No posts added", hint: "The jobs this exam recruits for, e.g. LDC/JSA, PA/SA, DEO.", passed: "posts", action: "Add posts", fix: { tab: "posts" } },
  CHK_ELIGIBILITY_DEFINED: { title: "Eligibility missing", hint: "Publish the eligibility guide.", passed: "eligibility", action: "Open guides", fix: { tab: "guides" } },
  CHK_SYL_SUBJECTS_PROJECTED: { title: "No published syllabus", hint: "Students need a syllabus to see topics and lessons.", passed: "published syllabus", action: "Fix", fix: { tab: "syllabus" } },
  CHK_SYL_TOPICS_PROJECTED: { title: "Syllabus units not linked to topics", hint: "Link the units to topics in the syllabus editor, then publish.", passed: "units linked to topics", action: "Fix", fix: { tab: "syllabus" } },
  CHK_SRC_REGISTERED: { title: "No official source added", hint: "Add the official notice or website the guides are based on.", passed: "official source", action: "Fix", fix: { tab: "guides" } },
  CHK_SRC_VERIFIED: { title: "Sources not verified", hint: "Someone has to check the official sources.", passed: "sources verified", action: "Open guides", fix: { tab: "guides" } },
  CHK_KNOW_CORE_PUBLISHED: { title: "Required guides not published", hint: "Overview, eligibility, selection process and exam pattern.", passed: "required guides", action: "Fix", fix: { tab: "guides" } },
  CHK_KNOW_COMPREHENSIVE_COVERAGE: { title: "Few guides published", hint: "Students look for more than the basics.", passed: "guides", action: "Open guides", fix: { tab: "guides" } },
  CHK_LRN_UNITS_MAPPED: { title: "No lessons yet", hint: "Lessons are added in Coverage & launch.", passed: "lessons", action: "Open Coverage & launch", fix: { href: (id) => `/admin/coverage?exam=${id}`, adminOnly: true } },
  CHK_QB_MAPPINGS_EXIST: { title: "No practice questions yet", hint: "Students practise with this exam's own questions.", passed: "practice questions", action: "Add questions", fix: { href: (id) => `/admin/questions/add?category=${id}` } },
  CHK_MCK_TEMPLATES_CONFIGURED: { title: "No mock test yet", hint: "Set one up in Mock tests.", passed: "mock test", action: "Open mock tests", fix: { href: () => "/admin/mock-tests" } },
  CHK_SEO_ROUTES_RESOLVABLE: { title: "Student page address not ready", hint: "It needs an exam name and a valid page address.", passed: "student page address", action: "Fix", fix: { tab: "details" } },
  CHK_CD_DATA_DELIVERY_SAFE: { title: "Student page not ready", hint: "It needs a page address, a conducting body and a cycle.", passed: "student page", action: "Fix", fix: { tab: "details" } },
};
/** a check the server added before this file knew it: still shown, never hidden */
const UNKNOWN_CHECK: CheckCopy = { title: "Another check needs attention", hint: "Ask a developer to look at this check.", passed: "another check", action: "Look", fix: { tab: "details" } };

const SYLLABUS_CHECKS = ["CHK_SYL_SUBJECTS_PROJECTED", "CHK_SYL_TOPICS_PROJECTED"];
export const SYLLABUS_UNREADABLE = "Couldn't check the syllabus";

export interface PlainCheck {
  id: string;
  title: string;
  hint: string;
  action: string;
  fix: FixTarget | { reload: true };
}

/** One failed check in plain words. A syllabus that could not be READ never reads as "not published" (owner answer 3). */
export function plainCheck(check: Pick<ReadinessCheckItem, "id">, report: Pick<ExamReadinessReport, "syllabusState" | "cycleId">): PlainCheck {
  const c = CHECK_COPY[check.id] ?? UNKNOWN_CHECK;
  if (report.syllabusState === "UNAVAILABLE" && SYLLABUS_CHECKS.includes(check.id))
    return {
      id: check.id,
      title: check.id === SYLLABUS_CHECKS[0] ? SYLLABUS_UNREADABLE : "Couldn't check the syllabus topics",
      hint: "The syllabus could not be read just now. Reload the page to check again.",
      action: "Reload",
      fix: { reload: true },
    };
  // the student page is usually held up by the missing cycle, not by the details
  if (check.id === "CHK_CD_DATA_DELIVERY_SAFE" && !report.cycleId) return { id: check.id, title: c.title, hint: c.hint, action: c.action, fix: { tab: "cycle" } };
  return { id: check.id, title: c.title, hint: c.hint, action: c.action, fix: c.fix };
}

export const passedLabel = (id: string): string => (CHECK_COPY[id] ?? UNKNOWN_CHECK).passed;

export type TabState = "blocked" | "advice" | "ok";
export const TAB_STATE_TEXT: Record<TabState, string> = { blocked: "something required is missing", advice: "something worth doing", ok: "all done" };

/** the state dot of each tab: red = a required check fails, orange = a recommended one, green = none. Overview = all checks. */
export function tabStates(report: ExamPageReport): Record<ExamTabKey, TabState> {
  const out = Object.fromEntries(EXAM_TABS.map((t) => [t.key, "ok"])) as Record<ExamTabKey, TabState>;
  const mark = (checks: ReadinessCheckItem[], state: TabState) => {
    for (const c of checks) {
      const fix = plainCheck(c, report).fix;
      const tab = "tab" in fix ? fix.tab : "reload" in fix ? "syllabus" : null;
      if (tab) out[tab] = state;
      out.overview = state;
    }
  };
  mark(report.warnings, "advice");
  mark(report.blockingIssues, "blocked");
  return out;
}

const things = (n: number) => `${n} thing${n === 1 ? "" : "s"}`;
/** the readiness line, always on screen: a lead (bold) + the details */
export function readinessLine(report: ExamPageReport): { lead: string; rest: string; blocked: boolean } {
  const n = report.blockingIssues.length;
  if (n > 0) {
    const names = report.blockingIssues.map((c) => {
      const t = plainCheck(c, report).title;
      return t.charAt(0).toLowerCase() + t.slice(1);
    });
    return { lead: report.isActive ? `${things(n)} need${n === 1 ? "s" : ""} fixing:` : `${things(n)} block${n === 1 ? "s" : ""} publishing:`, rest: `${names.join(" · ")}.`, blocked: true };
  }
  const w = report.warnings.length;
  return { lead: report.isActive ? "Live for students." : "Nothing blocks publishing.", rest: w ? `${things(w)} worth doing.` : "Every check passed.", blocked: false };
}

/** Publish is off exactly when the server would refuse it or the exam is already live (X-03); the reason is shown with it. */
export function publishState(report: Pick<ExamReadinessReport, "isPublishable" | "isActive"> & { blockingIssues: unknown[] }): { disabled: boolean; reason: string | null } {
  if (report.isActive) return { disabled: true, reason: "This exam is already live." };
  if (!report.isPublishable) return { disabled: true, reason: `Fix the ${report.blockingIssues.length === 1 ? "blocking item" : `${report.blockingIssues.length} blocking items`} first.` };
  return { disabled: false, reason: null };
}

/** why an exam cannot be deleted, in plain words (the server's own blockers decide; these only name them) */
export function deleteReasons(report: { blockers: string[]; dependencies: Partial<ExamDeletionDependencies>; exam: { isActive: boolean } }): string[] {
  const d = report.dependencies;
  const say = (n: number | undefined, one: string, many: string) => (n && n > 0 ? [`${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`] : []);
  const out = [
    ...say(d.testAttempts, "student attempt", "student attempts"),
    ...say(d.userExamGoals, "student is preparing for it", "students are preparing for it"),
    ...say(d.userExamReadiness, "student progress record", "student progress records"),
    ...say(d.mockTemplates, "mock test", "mock tests"),
    ...say(d.liveTests, "live test", "live tests"),
    ...say(d.adaptiveTestConfigs, "adaptive test setup", "adaptive test setups"),
    ...say(d.questionMappings, "question", "questions"),
    ...say(d.syllabi, "syllabus version (its history is kept for good)", "syllabus versions (their history is kept for good)"),
  ];
  if (report.blockers.some((b) => /^Failed to /.test(b))) out.push("Some numbers could not be read, so deleting is off for safety.");
  if (report.exam.isActive && report.blockers.some((b) => /^Published /.test(b))) out.push("It is live with published guides. Archive it instead.");
  return out.length ? out : ["Something still depends on this exam."];
}

/** the page's syllabus numbers; null = could not be read (shown as a dash, never as 0) */
export interface ExamSyllabusNumbers {
  publishedVersions: number | null;
  drafts: number | null;
  unitsLinked: number | null;
}

/** the AI prompt button of each tab: the server's own prompt number (unchanged) + the name in the label */
export const AI_PROMPT: Record<ExamTabKey, { step: 1 | 2 | 3 | 4 | 5 | 6; subject: string }> = {
  overview: { step: 6, subject: "the final check" },
  details: { step: 1, subject: "details" },
  cycle: { step: 2, subject: "cycle & dates" },
  posts: { step: 3, subject: "posts" },
  syllabus: { step: 4, subject: "syllabus" },
  guides: { step: 5, subject: "guides" },
};

/** the guides the server requires before an exam can go live (ExamReadinessService: CORE_BLOCKING_MODULES; the gate compares) */
export const REQUIRED_GUIDES: readonly string[] = ["EXAM_OVERVIEW", "ELIGIBILITY", "SELECTION_PROCESS", "EXAM_PATTERN"];
