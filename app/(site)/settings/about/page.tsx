import type { Metadata } from "next";
import { ScreenCard, SettingsColumns } from "@/components/settings/settings-frame";
import { settingsPage } from "@/lib/settings/page";
import { AboutForm } from "@/components/settings/about-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Qualification and state", robots: { index: false, follow: false } };

/** ONBOARD-1 Phase C (mockup screen 5): Profile › Edit profile (private). Both optional, Clear removes them. ONBOARDING_ENABLED off → 404. */
export default async function Page() {
  const { data: d, categories } = await settingsPage("/settings/about");
  return (
    <SettingsColumns active={null} categories={categories} back="profile">
      <ScreenCard>
        <AboutForm qualification={d.state.qualification} homeState={d.state.homeState} />
      </ScreenCard>
    </SettingsColumns>
  );
}
