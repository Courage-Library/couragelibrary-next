import type { Metadata } from "next";
import { ScreenCard, SettingsColumns } from "@/components/settings/settings-frame";
import { settingsPage } from "@/lib/settings/page";
import { StudyPlanForm } from "@/components/settings/study-plan-form";
import { studyPlanExams } from "@/lib/settings/views";
import { maxOwnDate } from "@/lib/settings/study-plan";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Study plan", robots: { index: false, follow: false } };

/** ONBOARD-1 Phase C (mockup screen 4): daily time + exam dates (official first). Settings › Preparation. ONBOARDING_ENABLED off → 404. */
export default async function Page() {
  const { data: d, categories } = await settingsPage("/settings/study-plan");
  return (
    <SettingsColumns active={"preparation"} categories={categories} back="preparation">
      <ScreenCard>
        <StudyPlanForm minutes={d.state.dailyMinutes} exams={studyPlanExams({ ...d, ownExamDates: d.state.ownExamDates })} today={d.today} maxDate={maxOwnDate(d.today)} />
      </ScreenCard>
    </SettingsColumns>
  );
}
