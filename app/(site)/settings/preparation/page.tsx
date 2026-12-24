import type { Metadata } from "next";
import { SettingsColumns } from "@/components/settings/settings-frame";
import { PreparationView } from "@/components/settings/category-views";
import { settingsCategoryPage } from "@/lib/settings/page";
import { loadSettings } from "@/lib/settings/server";
import { examsValue } from "@/lib/settings/nav";
import { studyPlanValue } from "@/lib/settings/views";
import { isOnboardingEnabled } from "@/lib/onboarding/flag";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Preparation", robots: { index: false, follow: false } };

/** ONBOARD-1 Phase C v3: Settings › Preparation — My exams, Study plan, Language (English / हिंदी, language_preference only). */
export default async function PreparationPage() {
  const { supabase, user, profile, categories } = await settingsCategoryPage("/settings/preparation");
  const onboarding = isOnboardingEnabled();
  const d = onboarding ? await loadSettings(supabase, user.id) : null;
  return (
    <SettingsColumns active="preparation" categories={categories}>
      <PreparationView
        onboarding={onboarding}
        language={profile.language}
        examsValue={d ? examsValue(d.picks, d.exams) : ""}
        studyValue={d ? studyPlanValue({ ...d, ownExamDates: d.state.ownExamDates, minutes: d.state.dailyMinutes }) : ""}
      />
    </SettingsColumns>
  );
}
