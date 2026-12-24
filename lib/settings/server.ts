import "server-only";

import type { AppSupabaseClient } from "@/lib/supabase/types";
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

export async function loadOwnSettingsProfile(supabase: AppSupabaseClient, userId: string): Promise<OwnSettingsProfile> {
  const { data } = await supabase
    .from("user_profiles")
    .select("username, username_changed_at, avatar_choice, language_preference, qualification, home_state, profile_public, adult_confirmed_at, leaderboard_opt_in, created_at")
    .eq("id", userId)
    .maybeSingle()
    .then((r) => r, () => ({ data: null }));
  return {
    username: data?.username ?? null,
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

/** Profile "progress at a glance": REAL own data only; null = nothing yet (the page shows its empty state, never a 0 made up) */
export type ProfileStats = { mocks: number; accuracy: number | null; streak: number; lessons: number };

export async function loadProfileStats(supabase: AppSupabaseClient, userId: string): Promise<ProfileStats> {
  const none = { data: null, count: null } as const;
  const [results, streak, lessons] = await Promise.all([
    supabase.from("test_results").select("correct_count, attempted_count").eq("user_id", userId).limit(1000).then((r) => r, () => none),
    supabase.from("user_streaks").select("current_streak").eq("user_id", userId).maybeSingle().then((r) => r, () => none),
    supabase.from("user_lesson_progress").select("document_id", { count: "exact", head: true }).eq("user_id", userId).not("completed_at", "is", null).then((r) => r, () => none),
  ]);
  const rows = (results.data ?? []) as { correct_count: number | null; attempted_count: number | null }[];
  const attempted = rows.reduce((s, r) => s + Math.max(0, Number(r.attempted_count) || 0), 0);
  const correct = rows.reduce((s, r) => s + Math.max(0, Number(r.correct_count) || 0), 0);
  const cur = Number((streak.data as { current_streak?: number } | null)?.current_streak ?? 0);
  return {
    mocks: rows.length,
    accuracy: attempted > 0 ? Math.round((100 * correct) / attempted) : null,
    streak: Number.isFinite(cur) && cur > 0 ? Math.floor(cur) : 0,
    lessons: Math.max(0, Number(lessons.count ?? 0) || 0),
  };
}
