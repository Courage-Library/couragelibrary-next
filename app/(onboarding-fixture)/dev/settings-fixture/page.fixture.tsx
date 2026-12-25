import { notFound } from "next/navigation";
import { StudentFooter } from "@/components/footer/student-footer";
import { SettingsWindow } from "@/components/settings/settings-window";
import { DangerZone } from "@/components/settings/danger-zone";
import { ProfileView } from "@/components/settings/profile-view";
import { parseSection } from "@/lib/settings/sections";
import { examDateLines, profileExams, studyPlanExams } from "@/lib/settings/views";
import type { OfficialDate } from "@/lib/settings/study-plan";
import { todayInIndia, type ListedExam } from "@/lib/onboarding/schema";
import type { SettingsWindowData } from "@/lib/settings/window-data";
import { WhatHappensScreen } from "@/components/privacy/deletion-screens";

/**
 * ONBOARD-1 Phase C → ONBOARD-FIX-1 (mockup v4) test fixture: THE Settings window (page variant) and the Profile page with
 * made-up data, for owner screenshots of states a fake session cannot easily reach (an old aspirant_ name, a new student).
 * Safety (no production data, ever):
 *   - a route only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a deployed build; and a
 *     404 on a production deployment anyway (defence in depth)
 *   - no session, no server read: every value below is synthetic ("jan8••••@example.com", eagle_4821, fake ids); no button
 *     is pressed by the capture (without a session every save answers "NOT_SIGNED_IN")
 * ?screen= settings (default) | account | preparation | privacy | billing | notifications | help | profile | delete-what
 *   &legacy=1 (an old aspirant_ name)   &empty=1 (a new student)
 *   ONBOARD-FIX-1 Part B: &phone=1 (phone row live, a made-up number) | &phone=none (live, no number) · &minutes=45 (own
 *   time) · &hi=1 (Hindi student). delete-what = the 15-day "What happens" screen (fake coins, no Pro).
 */
export const dynamic = "force-dynamic";

const EXAMS: ListedExam[] = [
  { slug: "ssc-cgl", title: "SSC CGL", id: "fx000000-0000-4000-8000-000000000001", status: "LIVE", categorySlug: "ssc", categoryName: "SSC" },
  { slug: "ssc-gd", title: "SSC GD Constable", id: "fx000000-0000-4000-8000-000000000002", status: "LIVE", categorySlug: "ssc", categoryName: "SSC" },
  { slug: "ssc-chsl", title: "SSC CHSL", id: null, status: "SOON", categorySlug: "ssc", categoryName: "SSC" },
  { slug: "rrb-ntpc", title: "RRB NTPC", id: null, status: "SOON", categorySlug: "railways", categoryName: "Railways" },
];

/** a fake official window ~6 months ahead (tentative), so the screens show every date state whatever today is */
function fakeOfficial(today: string): Record<string, OfficialDate | null> {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 6, 12);
  const start = d.toISOString().slice(0, 10);
  d.setUTCDate(28);
  return { "ssc-cgl": { start, end: d.toISOString().slice(0, 10), tentative: true }, "ssc-gd": null };
}

export default async function SettingsFixturePage({ searchParams }: { searchParams: Promise<{ screen?: string; legacy?: string; empty?: string; phone?: string; minutes?: string; hi?: string }> }) {
  if (process.env.APP_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const sp = await searchParams;
  const screen = sp.screen ?? "settings";
  const username = sp.legacy === "1" ? "aspirant_092899" : "eagle_4821";
  const empty = sp.empty === "1";
  const today = todayInIndia();
  const picks = empty ? [] : ["ssc-gd", "ssc-cgl"];
  const view = { exams: EXAMS, picks, official: fakeOfficial(today), ownExamDates: {} as Record<string, string>, today };
  const data: SettingsWindowData = {
    email: "jan8••••@example.com",
    methods: { google: true, email: false },
    device: "Chrome on Windows",
    username,
    usernameChangedAt: null,
    language: sp.hi === "1" ? "hi" : "en",
    qualification: empty ? null : sp.minutes ? "postgraduate" : "graduate",
    homeState: empty ? null : "UP",
    profilePublic: false,
    adultConfirmed: false,
    leaderboardOptIn: false,
    onboarding: true,
    exams: EXAMS.map((e) => ({ slug: e.slug, title: e.title, status: e.status, categoryName: e.categoryName, logo: null })),
    picks,
    dateLines: examDateLines(view),
    planExams: studyPlanExams(view),
    minutes: empty ? null : sp.minutes ? Number(sp.minutes) : 60,
    today,
    reportHref: "/help/tickets",
    phoneEnabled: sp.phone === "1" || sp.phone === "none",
    phone: sp.phone === "1" ? ["+91", "98765", "43210"].join("") : null, // a made-up number, built (NO-PERSONAL-DATA)
  };
  const s = parseSection(screen === "settings" ? [] : [screen]);
  const body =
    screen === "delete-what" ? (
      <WhatHappensScreen coins={120} pro={false} />
    ) : screen === "profile" ? (
      <ProfileView username={username} displayName="Jan Example" avatarChoice={null} joinedAt="2026-12-03T10:00:00Z" exams={profileExams(view)} streak={empty ? 0 : 7} editable openEdit={false} />
    ) : s.kind === "window" ? (
      <SettingsWindow data={data} variant="page" initialCategory={s.category} arrival={null} dangerZone={<DangerZone />} />
    ) : (
      notFound()
    );
  return (
    <div className="flex min-h-dvh flex-col bg-cl-cloud">
      <main className="flex-1">{body}</main>
      <StudentFooter />
    </div>
  );
}
