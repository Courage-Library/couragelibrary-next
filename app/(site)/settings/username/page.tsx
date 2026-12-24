import type { Metadata } from "next";
import { ScreenCard, SettingsColumns } from "@/components/settings/settings-frame";
import { settingsPage } from "@/lib/settings/page";
import { UsernameForm } from "@/components/settings/username-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Change username", robots: { index: false, follow: false } };

/** ONBOARD-1 Phase C (mockup screen 3; decision 120): Profile › Edit profile. The rules are checked by fn_set_username. PROFILES_ENABLED off → 404. */
export default async function Page() {
  const { data: d, profile, categories } = await settingsPage("/settings/username", "profiles");
  return (
    <SettingsColumns active={null} categories={categories} back="profile">
      <ScreenCard>
        <UsernameForm username={profile.username ?? d.username} usernameChangedAt={profile.usernameChangedAt ?? d.usernameChangedAt} />
      </ScreenCard>
    </SettingsColumns>
  );
}
