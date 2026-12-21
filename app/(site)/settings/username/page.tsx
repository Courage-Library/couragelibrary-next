import type { Metadata } from "next";
import { SettingsFrame } from "@/components/settings/settings-frame";
import { settingsPage } from "@/lib/settings/page";
import { UsernameForm } from "@/components/settings/username-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Change username", robots: { index: false, follow: false } };

/** ONBOARD-1 Phase C (mockup screen 3; decision 120): the F8 username rules, checked by fn_set_username. PROFILES_ENABLED off → 404. */
export default async function UsernamePage() {
  const { data: d, groups } = await settingsPage("/settings/username", "profiles");
  return (
    <SettingsFrame active="username" groups={groups}>
      <UsernameForm username={d.username} usernameChangedAt={d.usernameChangedAt} />
    </SettingsFrame>
  );
}
