import { notFound } from "next/navigation";
import { StudentShell } from "@/components/nav/student-shell";
import { StudentFooter } from "@/components/footer/student-footer";
import { navLabels } from "@/content/nav/labels";
import { Container } from "@/components/ui/layout";
import { OnboardingWizard, type Screen } from "@/app/(site)/onboarding/onboarding-wizard";
import { StartView } from "@/components/onboarding/start-view";
import { PickExamCard } from "@/components/onboarding/pick-exam-card";
import { resolveStart } from "@/lib/onboarding/start";
import type { ListedExam } from "@/lib/onboarding/schema";

/**
 * ONBOARD-1 test fixture: the REAL onboarding screens (mockup decision 127) inside THE student shell, with made-up data, for the
 * owner's phone + desktop screenshots (screenshots-prefer-fixtures). Safety (no production data, ever):
 *   - a route only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a deployed build; and a
 *     404 on a production deployment anyway (defence in depth)
 *   - no session, no server read: every value below is synthetic ("Fixture Student", eagle_4821, fake ids); the save
 *     button is never pressed by the capture (without a session it answers "auth")
 * ?screen= exam (default) | notsure | medium | start | dashboard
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
  { slug: "banking", name: "Banking" },
];
const SCREENS: Record<string, Screen> = { exam: "exam", notsure: "notSure", medium: "medium" };

export default async function OnboardingFixturePage({ searchParams }: { searchParams: Promise<{ screen?: string }> }) {
  if (process.env.VERCEL_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const screen = (await searchParams).screen ?? "exam";

  let body: React.ReactNode;
  let pathname = "/onboarding";
  if (screen === "start") {
    pathname = "/onboarding/start";
    const plan = resolveStart({
      exam: { slug: "ssc-cgl", title: "SSC CGL", status: "LIVE", categorySlug: "ssc" },
      language: "en",
      daily: { state: "none" },
      hasAnyMock: false,
      topic: { id: "fx000000-0000-4000-8000-0000000000t1", name: "Synonyms", tier: "HIGH_YIELD", count: 10, order: 1 },
      lesson: { name: "Synonyms: the basics", href: "/learn/fixture-lesson?course=ssc-cgl", minutes: 6 },
    });
    body = <StartView plan={plan} name="Fixture" />;
  } else if (screen === "dashboard") {
    pathname = "/dashboard";
    body = (
      <div className="min-h-[calc(100vh-4rem)] bg-slate-50/50 py-8">
        <Container className="space-y-8">
          <PickExamCard />
        </Container>
      </div>
    );
  } else {
    body = (
      <OnboardingWizard
        exams={EXAMS}
        categories={CATEGORIES}
        initial={{ language: "en", examSlugs: screen === "exam" ? ["ssc-cgl"] : [], qualification: screen === "notsure" ? "12th" : null, homeState: screen === "notsure" ? "UP" : null }}
        username="eagle_4821"
        next={null}
        startScreen={SCREENS[screen] ?? "exam"}
      />
    );
  }

  return (
    <StudentShell
      t={navLabels("en")}
      account={{ name: "Fixture Student", isStaff: false }}
      flags={{ practice: true, payments: false }}
      paywall={Promise.resolve(false)}
      pathname={pathname}
      lessonCoins={false}
      studyPreferencesLabel="Study preferences"
      footer={<StudentFooter />}
    >
      {body}
    </StudentShell>
  );
}
