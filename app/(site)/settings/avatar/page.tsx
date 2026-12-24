import type { Metadata } from "next";
import { ScreenCard, SettingsColumns } from "@/components/settings/settings-frame";
import { settingsPage } from "@/lib/settings/page";
import { AvatarForm } from "@/components/settings/avatar-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your Courage animal", robots: { index: false, follow: false } };

/** ONBOARD-1 Phase C (mockup screen 6; decision 131): Profile › Edit profile. 10 animals or initials, Cub stage only. ONBOARDING_ENABLED off → 404. */
export default async function Page() {
  const { data: d, profile, categories } = await settingsPage("/settings/avatar");
  return (
    <SettingsColumns active={null} categories={categories} back="profile">
      <ScreenCard>
        <AvatarForm choice={profile.avatarChoice ?? d.state.avatarChoice} username={profile.username ?? d.username} />
      </ScreenCard>
    </SettingsColumns>
  );
}
