import type { Metadata } from "next";
import { SettingsFrame } from "@/components/settings/settings-frame";
import { settingsPage } from "@/lib/settings/page";
import { AvatarForm } from "@/components/settings/avatar-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your Courage animal", robots: { index: false, follow: false } };

/** ONBOARD-1 Phase C (mockup screen 6; decision 131): 10 animals or initials, Cub stage only. ONBOARDING_ENABLED off → 404. */
export default async function AvatarPage() {
  const { data: d, groups } = await settingsPage("/settings/avatar");
  return (
    <SettingsFrame active="avatar" groups={groups}>
      <AvatarForm choice={d.state.avatarChoice} username={d.username} />
    </SettingsFrame>
  );
}
