import "server-only";

import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { User } from "@supabase/supabase-js";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getSessionState } from "@/lib/auth/session-state";
import { isOnboardingEnabled } from "@/lib/onboarding/flag";
import { todayInIndia } from "@/lib/onboarding/schema";
import { isProfilesEnabled } from "@/lib/profile/flag";
import { isSupportTicketsEnabled } from "@/lib/support/tickets";
import { loadExamLogos, loadOwnPhone, loadOwnSettingsProfile, loadSettings, type OwnSettingsProfile } from "@/lib/settings/server";
import { isLegalV2Live } from "@/lib/legal/legal-version";
import { deviceLabel, maskEmail, signInMethods } from "@/lib/settings/nav";
import { loadOwnDevices } from "@/lib/settings/devices-server";
import { examDateLines, studyPlanExams } from "@/lib/settings/views";
import type { SettingsWindowData } from "@/lib/settings/window-data";

/**
 * ONBOARD-1 Phase C → ONBOARD-FIX-1 — the guard of the Settings window (its full page AND its popup) and of the Profile
 * page: the page's own layer (the middleware answers a signed-out request first: lib/auth/signed-in-routes.ts). Flag off →
 * 404. Signed out → sign-in, then back here. Only the session user's own rows are read (lib/settings/server.ts: the
 * session client, RLS), never the service role.
 */
async function sessionUser(path: string) {
  if (!isProfilesEnabled()) notFound();
  const supabase = await createServerSupabaseClient();
  const session = await getSessionState(supabase);
  if (session.state === "none") redirect(`/auth/login?next=${encodeURIComponent(path)}`);
  if (session.state === "error") redirect(`/auth/unavailable?next=${encodeURIComponent(path)}`);
  return { supabase, user: session.user as User };
}

/** a Settings URL that only redirects (/settings/avatar → the Profile page): the same flag + session guard, no reads */
export async function requireSettingsSession(path: string): Promise<void> {
  await sessionUser(path);
}

/** the Profile page: the session user + their own profile row */
export async function settingsCategoryPage(path: string): Promise<{ supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>; user: User; profile: OwnSettingsProfile }> {
  const { supabase, user } = await sessionUser(path);
  const profile = await loadOwnSettingsProfile(supabase, user.id);
  return { supabase, user, profile };
}

/** the Settings window: the session user, their own rows, the listed exams (with logos) — everything it shows, read once */
export async function settingsWindowPage(path: string): Promise<SettingsWindowData> {
  const { supabase, user } = await sessionUser(path);
  const onboarding = isOnboardingEnabled();
  const phoneEnabled = isLegalV2Live();
  const [profile, d, ua, phone, devices] = await Promise.all([
    loadOwnSettingsProfile(supabase, user.id),
    onboarding ? loadSettings(supabase, user.id) : Promise.resolve(null),
    headers().then((h) => h.get("user-agent"), () => null),
    phoneEnabled ? loadOwnPhone(supabase, user.id) : Promise.resolve(null),
    loadOwnDevices(supabase),
  ]);
  const logos = d ? await loadExamLogos(supabase, d.exams.filter((e) => e.id).map((e) => e.slug)) : {};
  const view = d ? { ...d, ownExamDates: d.state.ownExamDates } : null;
  return {
    email: maskEmail(user.email),
    methods: signInMethods(user.identities),
    device: deviceLabel(ua),
    devices,
    username: profile.username,
    usernameChangedAt: profile.usernameChangedAt,
    language: profile.language,
    qualification: profile.qualification,
    homeState: profile.homeState,
    profilePublic: profile.profilePublic,
    adultConfirmed: profile.adultConfirmed,
    leaderboardOptIn: profile.leaderboardOptIn,
    onboarding,
    exams: d ? d.exams.map((e) => ({ slug: e.slug, title: e.title, status: e.status, categoryName: e.categoryName, logo: logos[e.slug] ?? null })) : [],
    picks: d ? d.picks : [],
    dateLines: view ? examDateLines(view) : {},
    planExams: view ? studyPlanExams(view) : [],
    minutes: d ? d.state.dailyMinutes : null,
    today: d ? d.today : todayInIndia(),
    reportHref: isSupportTicketsEnabled() ? "/help/tickets" : "/contact",
    phoneEnabled,
    phone,
  };
}
