import type { Metadata } from "next";
import { ScreenCard, SettingsColumns } from "@/components/settings/settings-frame";
import { settingsPage } from "@/lib/settings/page";
import { MyExamsForm } from "@/components/settings/my-exams-form";
import { examDateLines } from "@/lib/settings/views";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "My exams", robots: { index: false, follow: false } };

/** ONBOARD-1 Phase C (mockup screen 2): up to 3 exams, one main. Settings › Preparation. ONBOARDING_ENABLED off → 404. */
export default async function Page() {
  const { data: d, categories } = await settingsPage("/settings/exams");
  return (
    <SettingsColumns active={"preparation"} categories={categories} back="preparation">
      <ScreenCard>
        <MyExamsForm exams={d.exams} categories={d.categories} initialPicks={d.picks} dateLines={examDateLines({ ...d, ownExamDates: d.state.ownExamDates })} />
      </ScreenCard>
    </SettingsColumns>
  );
}
