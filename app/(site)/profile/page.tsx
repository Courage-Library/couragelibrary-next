import type { Metadata } from "next";
import { ProfileView } from "@/components/settings/profile-view";
import { settingsCategoryPage } from "@/lib/settings/page";
import { loadProfileStats, loadSettings } from "@/lib/settings/server";
import { profileExams } from "@/lib/settings/views";
import { isOnboardingEnabled } from "@/lib/onboarding/flag";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Profile", robots: { index: false, follow: false } };

/** ONBOARD-1 Phase C v3: the Profile page (separate from Settings). Own rows only; stats from real data, else an empty state. */
export default async function ProfilePage() {
  const { supabase, user, profile } = await settingsCategoryPage("/profile");
  const [d, stats] = await Promise.all([isOnboardingEnabled() ? loadSettings(supabase, user.id) : Promise.resolve(null), loadProfileStats(supabase, user.id)]);
  return (
    <ProfileView
      username={profile.username}
      avatarChoice={profile.avatarChoice}
      joinedAt={profile.joinedAt}
      exams={d ? profileExams(d) : []}
      stats={stats}
      qualification={profile.qualification}
      homeState={profile.homeState}
    />
  );
}
