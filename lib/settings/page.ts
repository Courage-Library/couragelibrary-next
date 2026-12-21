import "server-only";

import { notFound, redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getSessionState } from "@/lib/auth/session-state";
import { isOnboardingEnabled } from "@/lib/onboarding/flag";
import { isProfilesEnabled } from "@/lib/profile/flag";
import { loadSettings, type SettingsData } from "@/lib/settings/server";
import { settingsGroups, type SettingsGroup } from "@/lib/settings/nav";

/**
 * ONBOARD-1 Phase C — the guard of every settings sub-page (the page's own layer; the middleware answers a signed-out
 * request first: lib/auth/signed-in-routes.ts). Flag off → 404. Signed out → sign-in, then back here. Only the session
 * user's own data is read (lib/settings/server.ts).
 */
export async function settingsPage(path: string, flag: "onboarding" | "profiles" = "onboarding"): Promise<{ data: SettingsData; groups: SettingsGroup[] }> {
  if (!(flag === "profiles" ? isProfilesEnabled() : isOnboardingEnabled())) notFound();
  const supabase = await createServerSupabaseClient();
  const session = await getSessionState(supabase);
  if (session.state === "none") redirect(`/auth/login?next=${encodeURIComponent(path)}`);
  if (session.state === "error") redirect(`/auth/unavailable?next=${encodeURIComponent(path)}`);
  const data = await loadSettings(supabase, session.user.id);
  return { data, groups: groupsOf(data) };
}

export function groupsOf(d: SettingsData): SettingsGroup[] {
  return settingsGroups({
    picks: d.picks,
    exams: d.exams,
    language: d.state.language,
    dailyMinutes: d.state.dailyMinutes,
    qualification: d.state.qualification,
    homeState: d.state.homeState,
    avatarChoice: d.state.avatarChoice,
    username: d.username,
  });
}
