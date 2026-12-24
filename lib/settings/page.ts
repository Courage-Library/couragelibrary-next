import "server-only";

import { notFound, redirect } from "next/navigation";
import type { User } from "@supabase/supabase-js";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getSessionState } from "@/lib/auth/session-state";
import { isOnboardingEnabled } from "@/lib/onboarding/flag";
import { isProfilesEnabled } from "@/lib/profile/flag";
import { loadOwnSettingsProfile, loadSettings, type OwnSettingsProfile, type SettingsData } from "@/lib/settings/server";
import { settingsCategories, type CategoryLink } from "@/lib/settings/nav";

/**
 * ONBOARD-1 Phase C v3 — the guard of every Settings / Profile page (the page's own layer; the middleware answers a
 * signed-out request first: lib/auth/signed-in-routes.ts). Flag off → 404. Signed out → sign-in, then back here. Only the
 * session user's own rows are read (lib/settings/server.ts: the session client, RLS), never the service role.
 */
type Flag = "onboarding" | "profiles";
const flagOn = (f: Flag) => (f === "profiles" ? isProfilesEnabled() : isOnboardingEnabled());

async function sessionUser(path: string, flag: Flag) {
  if (!flagOn(flag)) notFound();
  const supabase = await createServerSupabaseClient();
  const session = await getSessionState(supabase);
  if (session.state === "none") redirect(`/auth/login?next=${encodeURIComponent(path)}`);
  if (session.state === "error") redirect(`/auth/unavailable?next=${encodeURIComponent(path)}`);
  return { supabase, user: session.user as User };
}

/** a Settings category page or the Profile page: the session user + their own profile row + the category list */
export async function settingsCategoryPage(path: string): Promise<{ supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>; user: User; profile: OwnSettingsProfile; categories: CategoryLink[] }> {
  const { supabase, user } = await sessionUser(path, "profiles");
  const profile = await loadOwnSettingsProfile(supabase, user.id);
  return { supabase, user, profile, categories: settingsCategories(profile.username) };
}

/** a sub-page (My exams, Study plan, username, avatar, qualification + state): + the setup data (exams, picks, dates) */
export async function settingsPage(path: string, flag: Flag = "onboarding"): Promise<{ data: SettingsData; profile: OwnSettingsProfile; categories: CategoryLink[] }> {
  const { supabase, user } = await sessionUser(path, flag);
  const [data, profile] = await Promise.all([loadSettings(supabase, user.id), loadOwnSettingsProfile(supabase, user.id)]);
  return { data, profile, categories: settingsCategories(profile.username) };
}
