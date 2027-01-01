import type { AppSupabaseClient } from "@/lib/supabase/types";
import { addDays, istDay } from "@/lib/memory-lock/scheduler";

/**
 * UI-1 TODAY — the streak a student may be SHOWN (Today's header chip, the avatar drawer chip). user_streaks keeps
 * current_streak until the next qualifying action rewrites it, so a broken streak can still read "12" days later: the
 * number counts only while its last qualifying day is today or yesterday (India time). Otherwise → 0 (shown as nothing).
 * The read is the student's own row (RLS); a failed read → null (the chip hides: unknown is never shown as 0 or a guess).
 */
export type StreakRow = { current_streak?: unknown; last_qualifying_date?: unknown } | null;
/** days = the streak to show (0 = show nothing); doneToday = today already counts (the flame's solid "on" state) */
export type LiveStreak = { days: number; doneToday: boolean };

export function liveStreak(row: StreakRow, today: string): LiveStreak {
  const none = { days: 0, doneToday: false };
  if (!row) return none;
  const n = Number(row.current_streak);
  const last = typeof row.last_qualifying_date === "string" ? row.last_qualifying_date.slice(0, 10) : null;
  if (!Number.isFinite(n) || n < 1 || !last) return none;
  if (last === today) return { days: Math.floor(n), doneToday: true };
  return last === addDays(today, -1) ? { days: Math.floor(n), doneToday: false } : none;
}

export async function loadLiveStreak(supabase: AppSupabaseClient, userId: string, now: Date = new Date()): Promise<LiveStreak | null> {
  try {
    const { data, error } = await supabase.from("user_streaks").select("current_streak, last_qualifying_date").eq("user_id", userId).maybeSingle();
    if (error) return null;
    return liveStreak(data, istDay(now));
  } catch {
    return null;
  }
}
