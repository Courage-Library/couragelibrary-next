import { notFound } from "next/navigation";
import { StudentShell } from "@/components/nav/student-shell";
import { StudentFooter } from "@/components/footer/student-footer";
import { navLabels } from "@/content/nav/labels";
import { SettingsFrame } from "@/components/settings/settings-frame";
import { MyExamsForm } from "@/components/settings/my-exams-form";
import { UsernameForm } from "@/components/settings/username-form";
import { StudyPlanForm } from "@/components/settings/study-plan-form";
import { AboutForm } from "@/components/settings/about-form";
import { AvatarForm } from "@/components/settings/avatar-form";
import { settingsGroups, type SettingsKey } from "@/lib/settings/nav";
import { examDateLines, studyPlanExams } from "@/lib/settings/views";
import { maxOwnDate, type OfficialDate } from "@/lib/settings/study-plan";
import { todayInIndia, type ListedExam } from "@/lib/onboarding/schema";

/**
 * ONBOARD-1 Phase C test fixture: the REAL settings sub-pages (mockup approved 21 Dec 2026) inside THE student shell, with
 * made-up data, for the owner's phone + desktop screenshots, English and Hindi medium (screenshots-prefer-fixtures).
 * Safety (no production data, ever):
 *   - a route only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a deployed build; and a
 *     404 on a production deployment anyway (defence in depth)
 *   - no session, no server read: every value below is synthetic ("Fixture Student", eagle_4821, fake ids); no button is
 *     pressed by the capture (without a session every save answers "NOT_SIGNED_IN")
 * ?screen= exams (default) | username | study | about | avatar   &medium= en (default) | hi
 */
export const dynamic = "force-dynamic";

const EXAMS: ListedExam[] = [
  { slug: "ssc-cgl", title: "SSC CGL", id: "fx000000-0000-4000-8000-000000000001", status: "LIVE", categorySlug: "ssc", categoryName: "SSC" },
  { slug: "ssc-gd", title: "SSC GD Constable", id: "fx000000-0000-4000-8000-000000000002", status: "LIVE", categorySlug: "ssc", categoryName: "SSC" },
  { slug: "ssc-chsl", title: "SSC CHSL", id: null, status: "SOON", categorySlug: "ssc", categoryName: "SSC" },
  { slug: "ssc-mts", title: "SSC MTS", id: null, status: "SOON", categorySlug: "ssc", categoryName: "SSC" },
];
const CATEGORIES = [
  { slug: "ssc", name: "SSC" },
  { slug: "railways", name: "Railways" },
  { slug: "defence", name: "Defence" },
  { slug: "police", name: "Police" },
];
const KEYS: Record<string, SettingsKey> = { exams: "exams", username: "username", study: "studyPlan", about: "about", avatar: "avatar" };

/** a fake official window ~6 months ahead (tentative), so the screens show every date state whatever today is */
function fakeOfficial(today: string): Record<string, OfficialDate | null> {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 6, 12);
  const start = d.toISOString().slice(0, 10);
  d.setUTCDate(28);
  return { "ssc-cgl": { start, end: d.toISOString().slice(0, 10), tentative: true }, "ssc-gd": null, "ssc-chsl": null };
}

export default async function SettingsFixturePage({ searchParams }: { searchParams: Promise<{ screen?: string; medium?: string }> }) {
  if (process.env.VERCEL_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const sp = await searchParams;
  const key = KEYS[sp.screen ?? "exams"] ?? "exams";
  const language = sp.medium === "hi" ? "hi" : "en";
  const today = todayInIndia();
  const picks = ["ssc-cgl", "ssc-gd"];
  const official = fakeOfficial(today);
  const ownExamDates: Record<string, string> = {};
  const view = { exams: EXAMS, picks, official, ownExamDates, today };
  const groups = settingsGroups({ picks, exams: EXAMS, language, dailyMinutes: 60, qualification: "graduate", homeState: "UP", avatarChoice: null, username: "eagle_4821" });

  const body =
    key === "username" ? (
      <UsernameForm username="eagle_4821" usernameChangedAt={null} />
    ) : key === "studyPlan" ? (
      <StudyPlanForm minutes={60} exams={studyPlanExams(view)} today={today} maxDate={maxOwnDate(today)} />
    ) : key === "about" ? (
      <AboutForm qualification="graduate" homeState="UP" />
    ) : key === "avatar" ? (
      <AvatarForm choice={null} username="eagle_4821" />
    ) : (
      <MyExamsForm exams={EXAMS} categories={CATEGORIES} initialPicks={picks} dateLines={examDateLines(view)} />
    );

  return (
    <StudentShell
      t={navLabels("en")}
      account={{ name: "Fixture Student", isStaff: false }}
      flags={{ practice: true, payments: false }}
      paywall={Promise.resolve(false)}
      pathname={`/settings/${sp.screen === "study" ? "study-plan" : (sp.screen ?? "exams")}`}
      lessonCoins={false}
      studyPreferencesLabel="Study preferences"
      footer={<StudentFooter />}
    >
      <SettingsFrame active={key} groups={groups}>
        {body}
      </SettingsFrame>
    </StudentShell>
  );
}
