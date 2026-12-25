"use server";

import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getSessionState } from "@/lib/auth/session-state";
import { isOnboardingEnabled } from "@/lib/onboarding/flag";
import { goalChanges, initialPicks, MAX_EXAMS, QUALIFICATIONS, STATE_CODES, type Qualification } from "@/lib/onboarding/schema";
import { getOnboardingState, setupExams } from "@/lib/onboarding/server";
import { loadSettings } from "@/lib/settings/server";
import { checkOwnDates, isOwnTime } from "@/lib/settings/study-plan";
import { isAvatarChoice } from "@/lib/settings/avatar";
import { cleanDisplayName } from "@/lib/settings/nav";
import { normalisePhone } from "@/lib/settings/phone";
import { isLegalV2Live } from "@/lib/legal/legal-version";

/**
 * ONBOARD-1 Phase C server actions (decisions 119 / 131; migration 183). The account is ALWAYS the session user: exam picks
 * and the study plan go through fn_save_onboarding / fn_save_study_plan (auth.uid() inside, never an argument); the profile
 * answers (qualification, home state, Courage animal; ONBOARD-FIX-1: the display name) are a column UPDATE on the caller's
 * own row, which the database allows only for those columns (183 grants; full_name since F0) and only on the own row (RLS). Every input is checked here AND by
 * the database; only fixed codes go back to the browser, never database text. Roles are never read (decision 60).
 */
export type SettingsSaveCode = "SAVED" | "INVALID" | "NOT_SIGNED_IN" | "DISABLED" | "FAILED";
export type SettingsSaveResult = { code: SettingsSaveCode; field?: string };

/** ONBOARD-FIX-1: one Settings page (every /settings/* URL) and the Profile page */
const SETTINGS_PAGE = "/settings/[[...section]]";
const PROFILE_PAGE = "/profile";

type Session = { ok: true; userId: string } | { ok: false; code: SettingsSaveCode };

/** the signed-in user of THIS request (the session client: RLS + the grants of authenticated) — never an id from the input */
async function sessionUser(supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>): Promise<Session> {
  const session = await getSessionState(supabase);
  if (session.state !== "user") return { ok: false, code: session.state === "none" ? "NOT_SIGNED_IN" : "FAILED" };
  return { ok: true, userId: session.user.id };
}

const rpcCode = (data: unknown, error: unknown): { ok: boolean; code: string | null; field?: string } => {
  const r = (data ?? {}) as { success?: boolean; code?: string; field?: string };
  return { ok: !error && r.success === true, code: typeof r.code === "string" ? r.code : null, field: typeof r.field === "string" ? r.field : undefined };
};

/** My exams: 1–3 distinct listed exams, [0] = main. A live exam taken off the list keeps its attempts and mistakes. */
export async function saveMyExamsAction(input: { examSlugs: unknown }): Promise<SettingsSaveResult> {
  if (!isOnboardingEnabled()) return { code: "DISABLED" };
  const supabase = await createServerSupabaseClient();
  const s = await sessionUser(supabase);
  if (!s.ok) return { code: s.code };
  const raw = Array.isArray(input?.examSlugs) ? input.examSlugs : null;
  const [{ exams }, state] = await Promise.all([setupExams(supabase), getOnboardingState(supabase)]);
  const listed = exams.map((e) => e.slug);
  if (!raw || raw.length < 1 || raw.length > MAX_EXAMS || !raw.every((x) => typeof x === "string" && listed.includes(x)) || new Set(raw).size !== raw.length) {
    return { code: "INVALID", field: "exam_slugs" };
  }
  const slugs = raw as string[];
  // non-destructive (F0-a): only goals that were shown and are now dropped are deactivated (their history stays)
  const liveIdBySlug = new Map(exams.filter((e) => e.id).map((e) => [e.slug, e.id as string]));
  const removeIds = goalChanges(initialPicks(state, listed), slugs).remove.map((x) => liveIdBySlug.get(x)).filter((x): x is string => !!x);
  const { data, error } = await supabase.rpc("fn_save_onboarding", {
    p_language: state.language,
    p_exam_slugs: slugs,
    p_remove_exam_ids: removeIds.length ? removeIds : undefined,
  });
  const r = rpcCode(data, error);
  if (!r.ok) {
    console.error("[settings] exams save failed", { code: r.code ?? (error as { code?: string } | null)?.code ?? null });
    return r.code === "INVALID_INPUT" ? { code: "INVALID", field: r.field } : { code: "FAILED" };
  }
  revalidatePath(SETTINGS_PAGE, "page");
  revalidatePath(PROFILE_PAGE);
  return { code: "SAVED" };
}

/** Study plan: minutes 30 / 60 / 90 / 120 (null = unchanged; 10–600 in 5-minute steps after migration 186) + own dates only for picked exams WITHOUT an official date. */
export async function saveStudyPlanAction(input: { minutes: unknown; ownDates: unknown }): Promise<SettingsSaveResult> {
  if (!isOnboardingEnabled()) return { code: "DISABLED" };
  const supabase = await createServerSupabaseClient();
  const s = await sessionUser(supabase);
  if (!s.ok) return { code: s.code };
  const minutes = input?.minutes ?? null;
  // ONBOARD-FIX-1 Part B (187): 10–600 minutes in 5-minute steps (the presets are inside it)
  if (minutes !== null && !isOwnTime(minutes)) return { code: "INVALID", field: "daily_minutes" };
  const d = await loadSettings(supabase, s.userId);
  const open = d.picks.filter((slug) => !d.official[slug]); // an official date always wins: no own date for that exam
  const raw = input?.ownDates && typeof input.ownDates === "object" && !Array.isArray(input.ownDates) ? (input.ownDates as Record<string, unknown>) : null;
  if (!raw) return { code: "INVALID", field: "own_exam_dates" };
  const kept = Object.fromEntries(Object.entries(raw).filter(([k, v]) => open.includes(k) && v !== "" && v !== null));
  const check = checkOwnDates(kept, open, d.today);
  if (!check.ok) return { code: "INVALID", field: `own_exam_dates:${check.reason}` };
  const { data, error } = await supabase.rpc("fn_save_study_plan", { p_daily_minutes: minutes ?? undefined, p_own_exam_dates: check.value });
  const r = rpcCode(data, error);
  if (!r.ok) {
    console.error("[settings] study plan save failed", { code: r.code ?? (error as { code?: string } | null)?.code ?? null });
    return r.code === "INVALID_INPUT" ? { code: "INVALID", field: r.field } : { code: "FAILED" };
  }
  revalidatePath(SETTINGS_PAGE, "page");
  return { code: "SAVED" };
}

/**
 * ONBOARD-FIX-1 Part B (migration 187): the optional phone number — an Indian mobile number saved as "+91" + 10 digits
 * (the database CHECK says the same), or null to remove it. Own row only (RLS), this column only. Works only while the
 * v2 legal text is live (LEGAL_V2_DATE): the policy explains the phone before we collect it (owner, 26 Dec 2026).
 * Server log: classification fields only, never the number.
 */
export async function savePhoneAction(input: { phone: unknown }): Promise<SettingsSaveResult> {
  if (!isLegalV2Live()) return { code: "DISABLED" };
  const supabase = await createServerSupabaseClient();
  const s = await sessionUser(supabase);
  if (!s.ok) return { code: s.code };
  // removing needs an explicit null; a missing field is refused (never a silent clear)
  const raw = input && typeof input === "object" && "phone" in input ? input.phone : undefined;
  if (raw === undefined) return { code: "INVALID", field: "phone" };
  const value = raw === null ? null : normalisePhone(raw);
  if (raw !== null && value === null) return { code: "INVALID", field: "phone" };
  const { error, count } = await supabase
    .from("user_profiles")
    .update({ phone: value, updated_at: new Date().toISOString() }, { count: "exact" })
    .eq("id", s.userId);
  if (error || count !== 1) {
    console.error("[settings] phone save failed", { code: error?.code ?? null, rows: count ?? null });
    return error?.code === "23514" ? { code: "INVALID", field: "phone" } : { code: "FAILED" };
  }
  revalidatePath(SETTINGS_PAGE, "page");
  return { code: "SAVED" };
}

/** Qualification + home state: both optional; null clears ("Clear these answers"). Own row only (RLS), these columns only. */
export async function saveAboutAction(input: { qualification: unknown; homeState: unknown }): Promise<SettingsSaveResult> {
  if (!isOnboardingEnabled()) return { code: "DISABLED" };
  const supabase = await createServerSupabaseClient();
  const s = await sessionUser(supabase);
  if (!s.ok) return { code: s.code };
  const q = input?.qualification ?? null;
  const st = input?.homeState ?? null;
  if (q !== null && !QUALIFICATIONS.includes(q as Qualification)) return { code: "INVALID", field: "qualification" };
  if (st !== null && !(typeof st === "string" && STATE_CODES.includes(st))) return { code: "INVALID", field: "home_state" };
  const { error, count } = await supabase
    .from("user_profiles")
    .update({ qualification: q as Qualification | null, home_state: st as string | null, updated_at: new Date().toISOString() }, { count: "exact" })
    .eq("id", s.userId);
  if (error || count !== 1) {
    console.error("[settings] about save failed", { code: error?.code ?? null, rows: count ?? null });
    return { code: "FAILED" };
  }
  revalidatePath(SETTINGS_PAGE, "page");
  return { code: "SAVED" };
}

/**
 * ONBOARD-FIX-1 Edit profile (mockup v4): the Courage animal (one of the 10 student animals or "initials", never the tiger:
 * Veer's) and the display name (owner 25 Dec 2026: "Not shown to other students"; 1–40 letters, spaces, . ' -). Own row only.
 */
export async function saveProfileAction(input: { choice: unknown; displayName: unknown }): Promise<SettingsSaveResult> {
  if (!isOnboardingEnabled()) return { code: "DISABLED" };
  const supabase = await createServerSupabaseClient();
  const s = await sessionUser(supabase);
  if (!s.ok) return { code: s.code };
  if (!isAvatarChoice(input?.choice)) return { code: "INVALID", field: "avatar_choice" };
  const name = cleanDisplayName(input?.displayName);
  if (!name) return { code: "INVALID", field: "full_name" };
  const { error, count } = await supabase
    .from("user_profiles")
    .update({ avatar_choice: input.choice, full_name: name, updated_at: new Date().toISOString() }, { count: "exact" })
    .eq("id", s.userId);
  if (error || count !== 1) {
    console.error("[settings] profile save failed", { code: error?.code ?? null, rows: count ?? null });
    return { code: "FAILED" };
  }
  revalidatePath(PROFILE_PAGE);
  return { code: "SAVED" };
}

/** Language (owner 21 Dec 2026): English / हिंदी in Settings. Writes language_preference ONLY (own row; the content medium). */
export async function saveLanguageAction(input: { language: unknown }): Promise<SettingsSaveResult> {
  if (!isOnboardingEnabled()) return { code: "DISABLED" };
  const supabase = await createServerSupabaseClient();
  const s = await sessionUser(supabase);
  if (!s.ok) return { code: s.code };
  if (input?.language !== "en" && input?.language !== "hi") return { code: "INVALID", field: "language" };
  const { error, count } = await supabase
    .from("user_profiles")
    .update({ language_preference: input.language }, { count: "exact" })
    .eq("id", s.userId);
  if (error || count !== 1) {
    console.error("[settings] language save failed", { code: error?.code ?? null, rows: count ?? null });
    return { code: "FAILED" };
  }
  revalidatePath(SETTINGS_PAGE, "page");
  return { code: "SAVED" };
}
