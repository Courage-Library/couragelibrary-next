import { notFound } from "next/navigation";
import { StudentFooter } from "@/components/footer/student-footer";
import { SettingsTopBar } from "@/components/settings/settings-top-bar";
import { CategoryList, ScreenCard, SettingsColumns, CategoryTitle } from "@/components/settings/settings-frame";
import { AccountView, BillingView, HelpView, NotificationsView, PreparationView, VisibilitySection } from "@/components/settings/category-views";
import { PrivacySettingsSection } from "@/components/privacy/privacy-settings-section";
import { ProfileView } from "@/components/settings/profile-view";
import { MyExamsForm } from "@/components/settings/my-exams-form";
import { UsernameForm } from "@/components/settings/username-form";
import { StudyPlanForm } from "@/components/settings/study-plan-form";
import { AboutForm } from "@/components/settings/about-form";
import { AvatarForm } from "@/components/settings/avatar-form";
import { SETTINGS_COPY } from "@/content/settings";
import { examsValue, settingsCategories, type SettingsCategory } from "@/lib/settings/nav";
import { examDateLines, profileExams, studyPlanExams, studyPlanValue } from "@/lib/settings/views";
import { maxOwnDate, type OfficialDate } from "@/lib/settings/study-plan";
import { todayInIndia, type ListedExam } from "@/lib/onboarding/schema";

/**
 * ONBOARD-1 Phase C v3 test fixture: the REAL Settings categories, Profile and sub-pages (v3 approved 24 Dec 2026) in THE
 * settings frame (slim top bar), with made-up data, for the owner's phone + desktop screenshots, English and Hindi medium
 * (screenshots-prefer-fixtures). Safety (no production data, ever):
 *   - a route only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a deployed build; and a
 *     404 on a production deployment anyway (defence in depth)
 *   - no session, no server read: every value below is synthetic ("jan8••••@example.com", eagle_4821, fake ids); no button
 *     is pressed by the capture (without a session every save answers "NOT_SIGNED_IN")
 * ?screen= settings (default) | account | preparation | privacy | billing | notifications | help | profile | exams | study |
 *          username | about | avatar   &medium= en | hi   &legacy=1 (an old aspirant_ name)   &empty=1 (a new student)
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
const CATEGORY_SCREENS: SettingsCategory[] = ["account", "preparation", "privacy", "billing", "notifications", "help"];

/** a fake official window ~6 months ahead (tentative), so the screens show every date state whatever today is */
function fakeOfficial(today: string): Record<string, OfficialDate | null> {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 6, 12);
  const start = d.toISOString().slice(0, 10);
  d.setUTCDate(28);
  return { "ssc-cgl": { start, end: d.toISOString().slice(0, 10), tentative: true }, "ssc-gd": null, "ssc-chsl": null };
}

export default async function SettingsFixturePage({ searchParams }: { searchParams: Promise<{ screen?: string; medium?: string; legacy?: string; empty?: string }> }) {
  if (process.env.VERCEL_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const sp = await searchParams;
  const screen = sp.screen ?? "settings";
  const language = sp.medium === "hi" ? "hi" : "en";
  const username = sp.legacy === "1" ? "aspirant_092899" : "eagle_4821";
  const empty = sp.empty === "1";
  const today = todayInIndia();
  const picks = ["ssc-cgl", "ssc-gd"];
  const official = fakeOfficial(today);
  const view = { exams: EXAMS, picks, official, ownExamDates: {} as Record<string, string>, today };
  const categories = settingsCategories(username);
  const account = <AccountView email="jan8••••@example.com" methods={{ google: true, email: false }} username={username} />;

  const category = (key: SettingsCategory) => {
    if (key === "account") return account;
    if (key === "preparation") return <PreparationView onboarding language={language} examsValue={examsValue(picks, EXAMS)} studyValue={studyPlanValue({ ...view, minutes: 60 })} />;
    if (key === "privacy")
      return (
        <>
          <CategoryTitle>{SETTINGS_COPY.categories.privacy}</CategoryTitle>
          <VisibilitySection username={username} profilePublic={false} adultConfirmed={false} leaderboardOptIn={false} />
          <PrivacySettingsSection />
        </>
      );
    if (key === "billing") return <BillingView />;
    if (key === "notifications") return <NotificationsView />;
    return <HelpView reportHref="/help/tickets" />;
  };

  let body: React.ReactNode;
  if (screen === "settings") {
    body = (
      <>
        <div className="mx-auto max-w-xl px-4 py-6 lg:hidden">
          <CategoryList categories={categories} />
        </div>
        <div className="hidden lg:block">
          <SettingsColumns active="account" categories={categories} back={null}>
            {account}
          </SettingsColumns>
        </div>
      </>
    );
  } else if ((CATEGORY_SCREENS as string[]).includes(screen)) {
    const key = screen as SettingsCategory;
    body = (
      <SettingsColumns active={key} categories={categories}>
        {category(key)}
      </SettingsColumns>
    );
  } else if (screen === "profile") {
    body = (
      <ProfileView
        username={username}
        avatarChoice={null}
        joinedAt="2026-12-03T10:00:00Z"
        exams={empty ? [] : profileExams(view)}
        stats={empty ? { mocks: 0, accuracy: null, streak: 0, lessons: 0 } : { mocks: 12, accuracy: 64, streak: 7, lessons: 18 }}
        qualification="graduate"
        homeState="UP"
      />
    );
  } else {
    const sub =
      screen === "username" ? (
        <UsernameForm username={username} usernameChangedAt={null} />
      ) : screen === "study" ? (
        <StudyPlanForm minutes={60} exams={studyPlanExams(view)} today={today} maxDate={maxOwnDate(today)} />
      ) : screen === "about" ? (
        <AboutForm qualification="graduate" homeState="UP" />
      ) : screen === "avatar" ? (
        <AvatarForm choice={null} username={username} />
      ) : (
        <MyExamsForm exams={EXAMS} categories={CATEGORIES} initialPicks={picks} dateLines={examDateLines(view)} />
      );
    const prep = screen === "study" || screen === "exams" || !["username", "about", "avatar"].includes(screen);
    body = (
      <SettingsColumns active={prep ? "preparation" : null} categories={categories} back={prep ? "preparation" : "profile"}>
        <ScreenCard>{sub}</ScreenCard>
      </SettingsColumns>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col bg-cl-cloud">
      <SettingsTopBar avatarChoice={null} username={username} />
      <main className="flex-1">{body}</main>
      <StudentFooter />
    </div>
  );
}
