import type { Metadata } from "next";
import { SettingsFrame } from "@/components/settings/settings-frame";
import { settingsPage } from "@/lib/settings/page";
import { StudyPlanForm } from "@/components/settings/study-plan-form";
import { studyPlanExams } from "@/lib/settings/views";
import { maxOwnDate } from "@/lib/settings/study-plan";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Study plan", robots: { index: false, follow: false } };

/** ONBOARD-1 Phase C (mockup screen 4): daily time + exam dates (official first). Signed-in only; ONBOARDING_ENABLED off → 404. */
export default async function StudyPlanPage() {
  const { data: d, groups } = await settingsPage("/settings/study-plan");
  return (
    <SettingsFrame active="studyPlan" groups={groups}>
      <StudyPlanForm minutes={d.state.dailyMinutes} exams={studyPlanExams({ ...d, ownExamDates: d.state.ownExamDates })} today={d.today} maxDate={maxOwnDate(d.today)} />
    </SettingsFrame>
  );
}
