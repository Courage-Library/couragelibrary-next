import { notFound } from "next/navigation";
import { FeedbackDashboard } from "@/components/admin/feedback/feedback-dashboard";
import { summarizeFeedback } from "@/lib/expo/feedback-summary";
import { applyFeedbackFilter, parseFeedbackFilter, showingLine } from "@/lib/expo/feedback-filter";
import type { FeedbackRowLike } from "@/lib/expo/feedback-view";
import { FixtureScreens } from "./screens.fixture";
import { FIXTURE_SCREENS, NOW, type FixtureScreen } from "./constants.fixture";

/**
 * ADMIN-UX-13 test fixture: the REAL Students / Library Pro / Reports & support / Feedback screens with made-up rows, for
 * the owner's screenshots — WITHOUT any sign-in, session or Supabase call. Safety:
 *   - a route only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a deployed build; and a
 *     404 on a production deployment anyway (defence in depth)
 *   - no server read: every row is invented (fake ids, @example.com / test-domain e-mails); the buttons call the real
 *     actions, which refuse without an admin session (nothing can change)
 * ?screen= students (default) | library-pro | tickets | reports | flags | inbox-empty | feedback | feedback-expo; ?open=1 opens the
 *   panel; ?test=1 shows test accounts; ?staff=1 draws Feedback as staff see it (no CSV)
 */
export const dynamic = "force-dynamic";

const ROLES = ["STUDENT", "STUDENT", "ASPIRANT", "FACULTY", "STUDENT", "JUDGE", "INDUSTRY", "STUDENT", "ASPIRANT", "STUDENT", "FACULTY", "STUDENT", "STUDENT", "ASPIRANT"];
const LIKED = ["LEARNING_LOOP", "EXAM_ENGINE", "LEARNING_LOOP", "DESIGN", null, "EXAM_ENGINE", "RESPONSIBLE_AI", "LEARNING_LOOP", "DESIGN", "EXAM_ENGINE", "LEARNING_LOOP", null, "DESIGN", "LEARNING_LOOP"];
const RATINGS = [5, 5, 4, 4, 5, 3, 4, 5, 2, 4, 5, 1, 4, 5];
const REFS = ["ainexus", "ainexus", "booth", "ainexus", "booth", "booth", null, "ainexus", "ainexus", "booth", "ainexus", null, "booth", "ainexus"];
const COMMENTS: Array<string | null> = [
  "The mistake vault idea is brilliant — I always forget what I got wrong.",
  null,
  "Would love more Hindi content for state exams.",
  "Clean design. Show this to our placement cell.",
  null,
  "Explain how the AI checks its answers.",
  null,
  "Mock tests felt like the real exam.",
  "The app was slow on the booth tablet.",
  null,
  "Great for students who cannot afford coaching.",
  "Could not sign in with my college e-mail.",
  null,
  "Please add a dark mode!",
];
const ROWS: FeedbackRowLike[] = ROLES.map((role, i) => ({
  created_at: new Date(Date.parse("2026-12-07T10:15:00+05:30") + i * 23 * 60e3).toISOString(),
  source: "ainexus-2026",
  visitor_role: role,
  rating: RATINGS[i],
  liked: LIKED[i],
  would_use: RATINGS[i] >= 4 ? "YES" : RATINGS[i] === 3 ? "MAYBE" : "NO",
  comment: COMMENTS[i],
  ref: REFS[i],
}));

export default async function AdminUx13Fixture({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (process.env.VERCEL_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const sp = await searchParams;
  const screen = (FIXTURE_SCREENS as readonly string[]).includes(String(sp.screen)) ? (sp.screen as FixtureScreen) : "students";
  if (screen === "feedback" || screen === "feedback-expo") {
    const filter = parseFeedbackFilter({ ...sp, screen: undefined, open: undefined, staff: undefined, view: screen === "feedback-expo" ? "expo" : sp.view });
    const rows = applyFeedbackFilter(ROWS, filter);
    const s = summarizeFeedback(rows);
    const n = (over: Partial<typeof filter>) => applyFeedbackFilter(ROWS, { ...filter, ...over }).length;
    const counts = { view: { all: n({ view: "all" }), expo: n({ view: "expo" }) }, show: { all: n({ show: "all" }), comment: n({ show: "comment" }), low: n({ show: "low" }) } };
    return <FeedbackDashboard rows={rows} summary={s} filter={filter} showing={showingLine(filter, s.total)} counts={counts} nowMs={NOW} canDownload={sp.staff !== "1"} limitNote={null} />;
  }
  return <FixtureScreens screen={screen} open={sp.open === "1"} showTest={sp.test === "1"} />;
}
