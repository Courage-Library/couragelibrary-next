import "server-only";

import type { AppSupabaseClient } from "@/lib/supabase/types";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { isOnboardingEnabled } from "@/lib/onboarding/flag";
import { syncAgeConfirmationOnSignIn } from "@/lib/auth/age-confirm";
import { COMING_SOON_EXAMS } from "@/content/public-pages";
import { ExamCourseService } from "@/services/learning/course.service";
import { languageOrDefault, onboardingRedirectDecision, QUALIFICATIONS, STATE_CODES, type Language, type ListedExam, type OnboardingStatus, type Qualification } from "@/lib/onboarding/schema";
import { pickTopicTest, todaysDailyMock, type DailyTemplate, type StartInputs, type StartTopic } from "@/lib/onboarding/start";

/**
 * ONBOARD-1 Phase A (decision 119; F0 #76 before it) — server side. Reads go through fn_get_my_onboarding (RLS: own rows only);
 * any error fails OPEN (no redirect, no card). Roles are never read here (#60).
 * D2 (no skip): the post-login redirect is decided from the server state on every sign-in — no device cookie.
 */

export type OnboardingState = {
  status: OnboardingStatus;
  language: Language;
  /** the saved picks ([0] = main), live or coming soon */
  examSlugs: string[];
  /** ALL active goals in priority order (older accounts: the main exam when no picks were saved) */
  goalIds: string[];
  goalSlugs: string[];
  qualification: Qualification | null;
  homeState: string | null;
  username: string | null;
  /** ONBOARD-1 Phase C (183): the study time (minutes a day), own exam dates by slug and the Courage animal choice */
  dailyMinutes: number | null;
  ownExamDates: Record<string, string>;
  avatarChoice: string | null;
};

const EMPTY: OnboardingState = { status: null, language: "en", examSlugs: [], goalIds: [], goalSlugs: [], qualification: null, homeState: null, username: null, dailyMinutes: null, ownExamDates: {}, avatarChoice: null };
/** {slug: "YYYY-MM-DD"} only (before 183 the field is absent → {}) */
const dateMap = (v: unknown): Record<string, string> =>
  v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e[1])).slice(0, 3)) : {};
const strings = (v: unknown, max: number): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, max) : []);

/** The caller's own onboarding state; any error (no session, RPC missing / failing) → status null. */
export async function getOnboardingState(supabase: AppSupabaseClient): Promise<OnboardingState> {
  try {
    const { data, error } = await supabase.rpc("fn_get_my_onboarding");
    if (error || !data || typeof data !== "object" || Array.isArray(data)) return EMPTY;
    const d = data as Record<string, unknown>;
    return {
      status: { completed: Boolean(d.completed_at) },
      language: languageOrDefault(d.language),
      examSlugs: strings(d.exam_slugs, 3),
      goalIds: strings(d.exam_ids, 50),
      goalSlugs: strings(d.goal_exam_slugs, 50),
      qualification: QUALIFICATIONS.includes(d.qualification as Qualification) ? (d.qualification as Qualification) : null,
      homeState: typeof d.home_state === "string" && STATE_CODES.includes(d.home_state) ? d.home_state : null,
      username: typeof d.username === "string" ? d.username : null,
      dailyMinutes: typeof d.daily_minutes === "number" ? d.daily_minutes : null,
      ownExamDates: dateMap(d.own_exam_dates),
      avatarChoice: typeof d.avatar_choice === "string" ? d.avatar_choice : null,
    };
  } catch {
    return EMPTY;
  }
}

/**
 * Post-login target (server actions / route handlers). `target` must already be sanitized (lib/auth/safe-redirect).
 * Until the setup is completed every sign-in lands on /onboarding (D2: there is no "skip").
 */
export async function postLoginTarget(supabase: AppSupabaseClient, target: string): Promise<string> {
  // AGE-18: an email sign-up's checkbox time is copied to the profile on the first sign-in (no-op when the flag is off).
  // The 18+ gate itself runs in the middleware, BEFORE onboarding: an unconfirmed user opens /confirm-age first.
  await syncAgeConfirmationOnSignIn(supabase);
  if (!isOnboardingEnabled()) return target;
  const { status } = await getOnboardingState(supabase);
  return onboardingRedirectDecision({ enabled: true, status, target });
}

export type SetupCategory = { slug: string; name: string };
export type SetupExams = { exams: ListedExam[]; categories: SetupCategory[] };

/**
 * The exam step's list: active exams (LIVE) + the listed coming-soon exams (SOON) that are not active yet, with their
 * public category. Never the service role. A failed read → no exams (the page says so).
 */
export async function setupExams(supabase: AppSupabaseClient): Promise<SetupExams> {
  try {
    const [examsRes, catsRes] = await Promise.all([
      supabase.from("exams").select("id, title, slug, category_id").eq("is_active", true).order("title", { ascending: true }),
      supabase.from("exam_categories").select("id, slug, name, display_order, is_active, is_internal").order("display_order").order("name"),
    ]);
    if (examsRes.error || catsRes.error) return { exams: [], categories: [] };
    const cats = (catsRes.data ?? []).filter((c) => c.is_active && !c.is_internal);
    const byId = new Map(cats.map((c) => [c.id, c]));
    const bySlug = new Map(cats.map((c) => [c.slug, c]));
    const live: ListedExam[] = (examsRes.data ?? [])
      .filter((e) => e.slug && byId.has(e.category_id))
      .map((e) => ({ slug: e.slug, title: e.title, id: e.id, status: "LIVE", categorySlug: byId.get(e.category_id)!.slug, categoryName: byId.get(e.category_id)!.name }));
    const soon: ListedExam[] = COMING_SOON_EXAMS.filter((c) => !live.some((l) => l.slug === c.slug)).map((c) => ({
      slug: c.slug,
      title: c.title,
      id: null,
      status: "SOON",
      categorySlug: c.category,
      categoryName: bySlug.get(c.category)?.name ?? c.category.toUpperCase(),
    }));
    return { exams: [...live, ...soon], categories: cats.map((c) => ({ slug: c.slug, name: c.name })) };
  } catch {
    return { exams: [], categories: [] };
  }
}

/** Today's Daily Mock + whether the exam has any published mock (server read of templates, like the mock hub). */
async function mockFacts(examId: string): Promise<{ daily: StartInputs["daily"]; hasAnyMock: boolean }> {
  try {
    const ad = createAdminServerSupabaseClient();
    const { data, error } = await ad
      .from("mock_templates")
      .select("slug, test_type, mock_tests(id, status, is_dynamic, total_questions, duration_minutes)")
      .eq("exam_id", examId)
      .eq("is_active", true);
    if (error) return { daily: { state: "none" }, hasAnyMock: true }; // unknown → never claim "coming soon"
    const templates: DailyTemplate[] = (data ?? []).map((t) => ({
      slug: t.slug ?? "",
      tests: (t.mock_tests ?? []).map((m) => ({ id: m.id, status: m.status, isDynamic: m.is_dynamic, questions: m.total_questions, minutes: m.duration_minutes })),
    }));
    const hasAnyMock = templates.some((t) => t.tests.some((m) => m.status === "published" && m.isDynamic === false));
    return { daily: todaysDailyMock(templates), hasAnyMock };
  } catch {
    return { daily: { state: "none" }, hasAnyMock: true };
  }
}

/** Topics of the exam's course with a practice count, in course order; the first free lesson. */
async function courseFacts(examSlug: string): Promise<{ topics: StartTopic[]; lesson: StartInputs["lesson"] }> {
  const course = await ExamCourseService.getCourse(examSlug).catch(() => null);
  if (!course || course.preview) return { topics: [], lesson: null };
  const topics: StartTopic[] = [];
  let order = 0;
  for (const s of course.subjects) {
    for (const t of s.topics) {
      order++;
      const id = t.practice ? new URL(t.practice.href, "https://x.invalid").searchParams.get("topic") : null;
      if (id && t.practice) topics.push({ id, name: t.title, tier: t.weightageTier, count: t.practice.count, order });
    }
  }
  const first = course.order.find((l) => !l.locked);
  return { topics, lesson: first ? { name: first.name, href: first.href, minutes: first.minutes } : null };
}

/**
 * The Start screen inputs for the main exam. `count` in the course view is capped at 10 per session: a topic qualifies
 * for the 10-question test when its capped count is 10 (= at least 10 servable questions).
 */
export async function loadStartInputs(supabase: AppSupabaseClient, mainSlug: string, language: Language): Promise<StartInputs | null> {
  const { exams } = await setupExams(supabase);
  const exam = exams.find((e) => e.slug === mainSlug);
  if (!exam) return null;
  if (exam.status === "SOON" || !exam.id) {
    return { exam: { slug: exam.slug, title: exam.title, status: "SOON", categorySlug: exam.categorySlug }, language, daily: { state: "none" }, hasAnyMock: false, topic: null, lesson: null };
  }
  const [mocks, course] = await Promise.all([mockFacts(exam.id), courseFacts(exam.slug)]);
  return {
    exam: { slug: exam.slug, title: exam.title, status: "LIVE", categorySlug: exam.categorySlug },
    language,
    daily: mocks.daily,
    hasAnyMock: mocks.hasAnyMock,
    topic: pickTopicTest(course.topics),
    lesson: course.lesson,
  };
}
