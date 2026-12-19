"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getSessionState } from "@/lib/auth/session-state";
import { isOnboardingEnabled } from "@/lib/onboarding/flag";
import { goalChanges, initialPicks, validateAnswers } from "@/lib/onboarding/schema";
import { getOnboardingState, setupExams } from "@/lib/onboarding/server";

/**
 * ONBOARD-1 Phase A server action (decision 119; F0 #76 before it). The user is always the session user (auth.uid() inside
 * the RPC — never an argument); roles are never read or written (#60). Inputs are validated here AND again by
 * fn_save_onboarding (migration 177). Only fixed codes go back to the client; database error text is never returned.
 * There is no "skip" any more (D2): "Decide later" saves the medium with no exam (Q4).
 */
export type OnboardingSaveResult = { ok: true; removed: string[]; mainExamSlug: string | null } | { ok: false; code: "disabled" | "auth" | "invalid" | "failed"; field?: string };

export async function saveOnboardingAction(raw: unknown): Promise<OnboardingSaveResult> {
  if (!isOnboardingEnabled()) return { ok: false, code: "disabled" };
  const supabase = await createServerSupabaseClient();
  if ((await getSessionState(supabase)).state !== "user") return { ok: false, code: "auth" };

  const [{ exams }, state] = await Promise.all([setupExams(supabase), getOnboardingState(supabase)]);
  const v = validateAnswers(raw, { allowedSlugs: exams.map((e) => e.slug) });
  if (!v.ok) return { ok: false, code: "invalid", field: v.field };
  const a = v.value;

  // F0-a (non-destructive): computed on the server from the user's own goals — only goals the exam step SHOWED
  // pre-selected (initialPicks) and the user removed are deactivated; every other goal is left exactly as it is
  const liveIdBySlug = new Map(exams.filter((e) => e.id).map((e) => [e.slug, e.id as string]));
  const { remove } = goalChanges(initialPicks(state, exams.map((e) => e.slug)), a.examSlugs);
  const removeIds = remove.map((s) => liveIdBySlug.get(s)).filter((x): x is string => !!x);

  const { data, error } = await supabase.rpc("fn_save_onboarding", {
    p_language: a.language,
    p_exam_slugs: a.examSlugs,
    p_remove_exam_ids: removeIds.length ? removeIds : undefined,
    p_qualification: a.qualification ?? undefined,
    p_home_state: a.homeState ?? undefined,
  });
  const res = (data ?? {}) as { success?: boolean; code?: string; field?: string; removed?: unknown; main_exam_slug?: unknown };
  if (error || !res.success) {
    console.error("[onboarding] save failed", { code: res.code ?? error?.code ?? null });
    return res.code === "INVALID_INPUT" ? { ok: false, code: "invalid", field: res.field } : { ok: false, code: "failed" };
  }
  const removedIds = new Set(Array.isArray(res.removed) ? res.removed.filter((x): x is string => typeof x === "string") : []);
  const removed = exams.filter((e) => e.id && removedIds.has(e.id)).map((e) => e.title);
  return { ok: true, removed, mainExamSlug: typeof res.main_exam_slug === "string" ? res.main_exam_slug : null };
}

