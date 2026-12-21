import type { Metadata } from "next";
import { SettingsFrame } from "@/components/settings/settings-frame";
import { settingsPage } from "@/lib/settings/page";
import { AboutForm } from "@/components/settings/about-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Qualification and state", robots: { index: false, follow: false } };

/** ONBOARD-1 Phase C (mockup screen 5): both optional, "Clear" removes them. Signed-in only; ONBOARDING_ENABLED off → 404. */
export default async function AboutPage() {
  const { data: d, groups } = await settingsPage("/settings/about");
  return (
    <SettingsFrame active="about" groups={groups}>
      <AboutForm qualification={d.state.qualification} homeState={d.state.homeState} />
    </SettingsFrame>
  );
}
