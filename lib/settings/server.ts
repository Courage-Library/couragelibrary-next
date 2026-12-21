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
