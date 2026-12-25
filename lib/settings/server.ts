import "server-only";

import { cache } from "react";
import type { AppSupabaseClient } from "@/lib/supabase/types";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { examLogo, type ExamLogo } from "@/lib/logos/exam-logo";
import { getOnboardingState, setupExams, type OnboardingState, type SetupCategory } from "@/lib/onboarding/server";
import { initialPicks, todayInIndia, type ListedExam } from "@/lib/onboarding/schema";
import { officialDate, pickCycle, type CycleRow, type OfficialDate } from "@/lib/settings/study-plan";
import { loadOwnProfile } from "@/lib/profile/server";

/**
 * ONBOARD-1 Phase C — what the settings sub-pages read. Only the caller's RLS session (own rows; exam_cycles is the public
 * read of non-archived cycles). Never the service role, never another account. Any failed read gives empty values (the
 * pages still render; saving is checked again on the server).
 */
export type SettingsData = {
  state: OnboardingState;
  exams: ListedExam[];
  categories: SetupCategory[];
  /** the picks shown ([0] = main): the saved picks, else (older accounts) the top listed goals */
  picks: string[];
  /** official exam date per picked LIVE exam (null = not announced); coming-soon exams have no cycle */
  official: Record<string, OfficialDate | null>;
  username: string | null;
  usernameChangedAt: string | null;
  today: string;
};

async function officialDates(supabase: AppSupabaseClient, exams: readonly ListedExam[], today: string): Promise<Record<string, OfficialDate | null>> {
  const live = exams.filter((e) => e.id);
  const out: Record<string, OfficialDate | null> = Object.fromEntries(exams.map((e) => [e.slug, null]));
  if (!live.length) return out;
  try {
    const { data, error } = await supabase
      .from("exam_cycles")
      .select("exam_id, status, cycle_year, created_at, exam_window_start, exam_window_end, dates_tentative")
      .in("exam_id", live.map((e) => e.id as string));
    if (error) return out;
    for (const e of live) {
      const rows: CycleRow[] = (data ?? [])
        .filter((c) => c.exam_id === e.id)
        .map((c) => ({ examId: c.exam_id, status: c.status, cycleYear: c.cycle_year, createdAt: c.created_at, windowStart: c.exam_window_start, windowEnd: c.exam_window_end, tentative: c.dates_tentative === true }));
      out[e.slug] = officialDate(pickCycle(rows), today);
    }
    return out;
  } catch {
    return out;
  }
}

export async function loadSettings(supabase: AppSupabaseClient, userId: string): Promise<SettingsData> {
  const today = todayInIndia();
  const [state, { exams, categories }, profile] = await Promise.all([getOnboardingState(supabase), setupExams(supabase), loadOwnProfile(supabase, userId).catch(() => null)]);
  const picks = initialPicks(state, exams.map((e) => e.slug));
  const picked = exams.filter((e) => picks.includes(e.slug));
  return {
    state,
    exams,
    categories,
    picks,
    official: await officialDates(supabase, picked, today),
    username: profile?.username ?? state.username,
    usernameChangedAt: profile?.usernameChangedAt ?? null,
    today,
  };
}

/** ONBOARD-1 Phase C v3 — the student's own profile row as Settings and Profile show it (RLS: own row only). */
export type OwnSettingsProfile = {
  username: string | null;
  /** ONBOARD-FIX-1: the display name (user_profiles.full_name; own row only, never shown to other students) */
  displayName: string | null;
  usernameChangedAt: string | null;
  avatarChoice: string | null;
  language: "en" | "hi";
  qualification: string | null;
  homeState: string | null;
  profilePublic: boolean;
  adultConfirmed: boolean;
  leaderboardOptIn: boolean;
  joinedAt: string | null;
};

/** ONBOARD-FIX-1 Part B: the student's OWN phone (own-row RLS) — read only while the v2 legal text is live (the caller checks) */
export async function loadOwnPhone(supabase: AppSupabaseClient, userId: string): Promise<string | null> {
  const { data } = await supabase
    .from("user_profiles")
    .select("phone")
    .eq("id", userId)
    .maybeSingle()
    .then((r) => r, () => ({ data: null }));
  return typeof data?.phone === "string" && data.phone ? data.phone : null;
}

export async function loadOwnSettingsProfile(supabase: AppSupabaseClient, userId: string): Promise<OwnSettingsProfile> {
  const { data } = await supabase
    .from("user_profiles")
    .select("username, username_changed_at, full_name, avatar_choice, language_preference, qualification, home_state, profile_public, adult_confirmed_at, leaderboard_opt_in, created_at")
    .eq("id", userId)
    .maybeSingle()
    .then((r) => r, () => ({ data: null }));
  return {
    username: data?.username ?? null,
    displayName: data?.full_name?.trim() || null,
    usernameChangedAt: data?.username_changed_at ?? null,
    avatarChoice: data?.avatar_choice ?? null,
    language: data?.language_preference === "hi" ? "hi" : "en",
    qualification: data?.qualification ?? null,
    homeState: data?.home_state ?? null,
    profilePublic: data?.profile_public === true,
    adultConfirmed: Boolean(data?.adult_confirmed_at),
    leaderboardOptIn: data?.leaderboard_opt_in === true,
    joinedAt: data?.created_at ?? null,
  };
}

/** Profile (mockup v4): the current streak only — REAL own data; 0 when there is none (never a made-up number) */
export async function loadStreak(supabase: AppSupabaseClient, userId: string): Promise<number> {
  const r = await supabase.from("user_streaks").select("current_streak").eq("user_id", userId).maybeSingle().then((x) => x, () => ({ data: null }));
  const cur = Number((r.data as { current_streak?: number } | null)?.current_streak ?? 0);
  return Number.isFinite(cur) && cur > 0 ? Math.floor(cur) : 0;
}

/**
 * ONBOARD-FIX-1 (EXAM-LOGO-1): the logo of each listed exam that has a database row — its own override, else its
 * conducting body's; null → the initials tile. One read for all of them (anon may read active exams and bodies: RLS).
 */
export async function loadExamLogos(supabase: AppSupabaseClient, slugs: readonly string[]): Promise<Record<string, ExamLogo | null>> {
  const out: Record<string, ExamLogo | null> = Object.fromEntries(slugs.map((s) => [s, null]));
  const ok = slugs.filter((s) => /^[a-z0-9-]{1,80}$/.test(s));
  if (!ok.length) return out;
  try {
    const { data, error } = await supabase
      .from("exams")
      .select("slug, logo_override_path, logo_override_alt, conducting_org:conducting_orgs(logo_path, logo_alt)")
      .in("slug", ok)
      .eq("is_active", true);
    if (error) return out;
    for (const row of data ?? []) {
      const org = Array.isArray(row.conducting_org) ? row.conducting_org[0] : row.conducting_org;
      out[row.slug] = examLogo({ override: { path: row.logo_override_path, alt: row.logo_override_alt }, org: org ? { path: org.logo_path, alt: org.logo_alt } : null });
    }
    return out;
  } catch {
    return out;
  }
}

/**
 * ONBOARD-FIX-1 — what the app shell shows for the signed-in student (one avatar everywhere): Courage ID, the avatar
 * choice and the display name. The caller's own row only (RLS), once per request (cache), never rejects: null on any
 * failure (the shell then shows a neutral placeholder).
 */
export type ShellProfile = { username: string | null; avatarChoice: string | null; displayName: string | null };
export const loadShellProfile = cache(async (userId: string): Promise<ShellProfile | null> => {
  try {
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.from("user_profiles").select("username, avatar_choice, full_name").eq("id", userId).maybeSingle();
    if (error || !data) return null;
    return { username: data.username ?? null, avatarChoice: data.avatar_choice ?? null, displayName: data.full_name?.trim() || null };
  } catch {
    return null;
  }
});
