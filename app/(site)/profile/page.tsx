import type { Metadata } from "next";
import { ProfileView } from "@/components/settings/profile-view";
import { settingsCategoryPage } from "@/lib/settings/page";
import { loadSettings, loadStreak } from "@/lib/settings/server";
import { profileExams } from "@/lib/settings/views";
import { isOnboardingEnabled } from "@/lib/onboarding/flag";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Profile", robots: { index: false, follow: false } };

/**
 * ONBOARD-1 Phase C v3 → ONBOARD-FIX-1 (mockup v4): the Profile page inside the app shell. Own rows only; the streak from
 * real data. ?edit=1 (the old /settings/avatar link) opens Edit profile.
 */
export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const { supabase, user, profile } = await settingsCategoryPage("/profile");
  const onboarding = isOnboardingEnabled();
  const [d, streak, sp] = await Promise.all([onboarding ? loadSettings(supabase, user.id) : Promise.resolve(null), loadStreak(supabase, user.id), searchParams]);
  return (
    <ProfileView
      username={profile.username}
      displayName={profile.displayName}
      avatarChoice={profile.avatarChoice}
      joinedAt={profile.joinedAt}
      exams={d ? profileExams(d) : []}
      streak={streak}
      editable={onboarding}
      openEdit={sp?.edit === "1"}
    />
  );
}
