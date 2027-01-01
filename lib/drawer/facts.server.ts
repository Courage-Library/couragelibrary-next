import "server-only";
import type { AppSupabaseClient } from "@/lib/supabase/types";
import { getOnboardingState } from "@/lib/onboarding/server";
import { mainExamSlug } from "@/lib/onboarding/schema";
import { loadLiveStreak } from "@/lib/streak/live";
import { isMemoryLockEnabled } from "@/lib/memory-lock/flag";
import { addDays, istDay, istDayStart } from "@/lib/memory-lock/scheduler";
import { isQuestionFresh } from "@/lib/current-affairs/ca-question-freshness";
import { accessState, paywallSwitchForDisplay } from "@/lib/access/policy";
import { CurrentAffairsStudentService } from "@/services/current-affairs-student.service";
import { drawerFactsView, type DrawerFacts } from "./facts";

/**
 * UI-1 avatar drawer — the reads behind its facts, run ONLY when the student opens the drawer (the lazy chunk calls
 * DRAWER_FACTS_PATH; no page render reads any of this). The student's own rows through their session (RLS); Today's
 * Current Affairs and the paywall switch are the same public / cached reads their pages use. Each read stands alone:
 * one that fails hides only its own fact (drawerFactsView), never the drawer.
 */
const DUE_ROWS = 1000;

async function mainExamTitle(supabase: AppSupabaseClient): Promise<string | null> {
  try {
    const onboarding = await getOnboardingState(supabase);
    const slug = onboarding.status === null ? null : mainExamSlug(onboarding);
    if (!slug) return null;
    const { data, error } = await supabase.from("exams").select("title").eq("slug", slug).eq("is_active", true).maybeSingle();
    return error || !data ? null : (data.title ?? null);
  } catch {
    return null;
  }
}

/** Memory Lock: locked items (the meter) and items due today — the Memory Lock page's rules (lib/memory-lock/server.ts:
 *  due day ≤ today in India time; a time-sensitive question only while fresh). Off / not allowed / failed → null. */
async function memoryLockCounts(supabase: AppSupabaseClient, userId: string, now: Date): Promise<{ due: number; locked: number } | null> {
  if (!isMemoryLockEnabled()) return null;
  try {
    if ((await accessState("FEATURE", "MEMORY_LOCK")) !== "allowed") return null;
    const today = istDay(now);
    const tomorrow = istDayStart(addDays(today, 1)).toISOString();
    const [lockedRes, dueRes] = await Promise.all([
      supabase.from("user_mistake_vault").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("ml_state", "locked"),
      supabase.from("user_mistake_vault").select("ml_due_at, questions(time_sensitive, stale_after)", { count: "exact" }).eq("user_id", userId).lt("ml_due_at", tomorrow).limit(DUE_ROWS),
    ]);
    if (lockedRes.error || typeof lockedRes.count !== "number") return null;
    if (dueRes.error || !Array.isArray(dueRes.data) || typeof dueRes.count !== "number" || dueRes.count > dueRes.data.length) return null;
    const due = dueRes.data.filter((r) => isQuestionFresh((Array.isArray(r.questions) ? r.questions[0] : r.questions) ?? {}, today)).length;
    return { due, locked: lockedRes.count };
  } catch {
    return null;
  }
}

async function caPublishedToday(now: Date): Promise<boolean | null> {
  try {
    const day = await CurrentAffairsStudentService.readDay(istDay(now));
    if (day.state === "error") return null;
    return day.state === "ok" && day.stories.length > 0;
  } catch {
    return null;
  }
}

export async function loadDrawerFacts(supabase: AppSupabaseClient, userId: string, now: Date = new Date()): Promise<DrawerFacts> {
  const [examTitle, streak, memoryLock, caToday, paywall] = await Promise.all([
    mainExamTitle(supabase),
    loadLiveStreak(supabase, userId, now),
    memoryLockCounts(supabase, userId, now),
    caPublishedToday(now),
    paywallSwitchForDisplay().catch(() => "unknown" as const),
  ]);
  return drawerFactsView({ examTitle, streak, memoryLock, caPublishedToday: caToday, paywall });
}
