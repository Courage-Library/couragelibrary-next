/**
 * ONBOARD-1 Phase A (decision 119 as amended 19 Dec 2026: D1, D2, D8, D10, Q4) — pure rules shared by the setup screens
 * (client), the server action and the offline gate (scripts/test_onboard1.cjs). The database RPC (fn_save_onboarding,
 * migration 177) enforces the same rules again; this module only gives the user an early, friendly answer.
 *   2 steps: exam (up to 3; the first = main; "Not sure yet" → qualification + state, D8: stored only) → medium (D1:
 *   English or Hindi, the CONTENT language; required). No skip (D2). "Decide later" finishes with no main exam (Q4).
 *   The attempt band, exam date and minutes are no longer asked here (D10; Phase B asks the rest at the right moment).
 * No network, no React.
 */

export const LANGUAGES = ["en", "hi"] as const;
/** ONBOARD-FIX-1 Part B (migration 187): "postgraduate" added — the CHECK and fn_save_onboarding take the same four */
export const QUALIFICATIONS = ["10th", "12th", "graduate", "postgraduate"] as const;
export const MAX_EXAMS = 3;
export const TOTAL_STEPS = 2;
/** Exam slugs as stored (the same shape the RPC checks). */
export const EXAM_SLUG_RX = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Home state / UT (ISO 3166-2:IN codes) — the same 36 codes as user_profiles.home_state (migration 177). */
export const STATES = [
  ["AN", "Andaman and Nicobar Islands"], ["AP", "Andhra Pradesh"], ["AR", "Arunachal Pradesh"], ["AS", "Assam"], ["BR", "Bihar"],
  ["CH", "Chandigarh"], ["CG", "Chhattisgarh"], ["DH", "Dadra and Nagar Haveli and Daman and Diu"], ["DL", "Delhi"], ["GA", "Goa"],
  ["GJ", "Gujarat"], ["HR", "Haryana"], ["HP", "Himachal Pradesh"], ["JK", "Jammu and Kashmir"], ["JH", "Jharkhand"],
  ["KA", "Karnataka"], ["KL", "Kerala"], ["LA", "Ladakh"], ["LD", "Lakshadweep"], ["MP", "Madhya Pradesh"], ["MH", "Maharashtra"],
  ["MN", "Manipur"], ["ML", "Meghalaya"], ["MZ", "Mizoram"], ["NL", "Nagaland"], ["OD", "Odisha"], ["PY", "Puducherry"],
  ["PB", "Punjab"], ["RJ", "Rajasthan"], ["SK", "Sikkim"], ["TN", "Tamil Nadu"], ["TS", "Telangana"], ["TR", "Tripura"],
  ["UP", "Uttar Pradesh"], ["UK", "Uttarakhand"], ["WB", "West Bengal"],
] as const;
export const STATE_CODES: readonly string[] = STATES.map(([c]) => c);

export type Language = (typeof LANGUAGES)[number];
export type Qualification = (typeof QUALIFICATIONS)[number];

export type OnboardingAnswers = {
  language: Language;
  /** the ordered picks (live or coming soon); [0] = the main exam; [] = "Decide later" */
  examSlugs: string[];
  qualification: Qualification | null;
  homeState: string | null;
};

/** A saved language that is not offered any more (D1: 'hinglish') is read as English. */
export function languageOrDefault(v: unknown): Language {
  return v === "hi" ? "hi" : "en";
}

export type ValidationResult = { ok: true; value: OnboardingAnswers } | { ok: false; field: "language" | "examSlugs" | "qualification" | "homeState" };

/**
 * Validates raw (untrusted) answers. `allowedSlugs` = the exams the setup listed (server side: live + coming soon);
 * when given, every pick must be one of them.
 */
export function validateAnswers(raw: unknown, opts: { allowedSlugs?: readonly string[] } = {}): ValidationResult {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (!LANGUAGES.includes(r.language as Language)) return { ok: false, field: "language" };

  const slugsRaw = r.examSlugs ?? [];
  if (!Array.isArray(slugsRaw) || slugsRaw.some((x) => typeof x !== "string" || !EXAM_SLUG_RX.test(x) || x.length > 60)) return { ok: false, field: "examSlugs" };
  const examSlugs = [...new Set(slugsRaw as string[])];
  if (examSlugs.length > MAX_EXAMS) return { ok: false, field: "examSlugs" };
  if (opts.allowedSlugs) {
    const allowed = new Set(opts.allowedSlugs);
    if (examSlugs.some((x) => !allowed.has(x))) return { ok: false, field: "examSlugs" };
  }

  const qualification = r.qualification ?? null;
  if (qualification !== null && !QUALIFICATIONS.includes(qualification as Qualification)) return { ok: false, field: "qualification" };
  const homeState = r.homeState ?? null;
  if (homeState !== null && (typeof homeState !== "string" || !STATE_CODES.includes(homeState))) return { ok: false, field: "homeState" };

  return { ok: true, value: { language: r.language as Language, examSlugs, qualification: qualification as Qualification | null, homeState: homeState as string | null } };
}

// ---------------------------------------------------------------- existing goals (F0-a: non-destructive)
/** The step shows the user's existing ACTIVE goals pre-selected: those that are listed, in priority order, at most 3. */
export function shownGoals(activeGoalExamIds: readonly string[], listedExamIds: readonly string[]): string[] {
  const listed = new Set(listedExamIds.map((x) => x.toLowerCase()));
  return activeGoalExamIds.filter((x) => listed.has(x.toLowerCase())).slice(0, MAX_EXAMS);
}

/** Only goals that were SHOWN pre-selected and then explicitly UNTICKED are removed; every other goal is untouched. */
export function goalChanges(shown: readonly string[], selected: readonly string[]): { remove: string[] } {
  const keep = new Set(selected.map((x) => x.toLowerCase()));
  return { remove: [...new Set(shown.map((x) => x.toLowerCase()))].filter((x) => !keep.has(x)) };
}

/** What the exam step shows pre-selected: the saved picks, else (older accounts) the top 3 listed goals. */
export function initialPicks(state: { examSlugs: readonly string[]; goalSlugs: readonly string[] }, listed: readonly string[]): string[] {
  const ok = new Set(listed);
  return (state.examSlugs.length ? state.examSlugs : state.goalSlugs).filter((x) => ok.has(x)).slice(0, MAX_EXAMS);
}

// ---------------------------------------------------------------- picks (the exam step)
export type PickResult = { picks: string[]; full: boolean };

/** Tap an exam: add it at the end (the first pick is main) or remove it; a 4th pick is refused (full: true). */
export function togglePick(picks: readonly string[], slug: string): PickResult {
  if (picks.includes(slug)) return { picks: picks.filter((x) => x !== slug), full: false };
  if (picks.length >= MAX_EXAMS) return { picks: [...picks], full: true };
  return { picks: [...picks, slug], full: false };
}

/** "Make main" / drag to the top: the slug moves to position 0; the others keep their order. */
export function makeMain(picks: readonly string[], slug: string): string[] {
  if (!picks.includes(slug)) return [...picks];
  return [slug, ...picks.filter((x) => x !== slug)];
}

/** Drag: move the pick at `from` to `to` (both clamped). */
export function movePick(picks: readonly string[], from: number, to: number): string[] {
  const out = [...picks];
  if (from < 0 || from >= out.length) return out;
  const [x] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, x);
  return out;
}

// ---------------------------------------------------------------- the exam list
export type ListedExam = {
  slug: string;
  title: string;
  /** null for a coming-soon exam that has no database row */
  id: string | null;
  status: "LIVE" | "SOON";
  categorySlug: string;
  categoryName: string;
};

/** The short text tile of an exam ("SSC CGL" → "SSC"; at most 4 letters). */
export function examTile(title: string): string {
  const first = (title.trim().split(/\s+/)[0] || "").replace(/[^A-Za-z0-9]/g, "");
  return first.slice(0, 4).toUpperCase() || "EX";
}

/** Search + category: live first, then coming soon, each A–Z. `category` "popular" = every exam. */
export function filterExams(exams: readonly ListedExam[], query: string, category: string): ListedExam[] {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return exams
    .filter((e) => category === "popular" || e.categorySlug === category)
    .filter((e) => {
      const hay = `${e.title} ${e.slug.replace(/-/g, " ")} ${e.categoryName}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => (a.status === b.status ? a.title.localeCompare(b.title) : a.status === "LIVE" ? -1 : 1));
}

// ---------------------------------------------------------------- the main exam
/** The main exam: the first saved pick; else the top active goal (older accounts); else none. */
export function mainExamSlug(state: { examSlugs: readonly string[]; goalSlugs: readonly string[] }): string | null {
  return state.examSlugs[0] ?? state.goalSlugs[0] ?? null;
}

/** Today's date in India (YYYY-MM-DD). */
export function todayInIndia(now: Date = new Date()): string {
  return new Date(now.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- post-login redirect (pure decision)
export type OnboardingStatus = { completed: boolean } | null;

/**
 * Where to send a user right after sign-in. ONBOARD-1 (D2, no skip): to /onboarding while the setup is not completed,
 * decided from the SERVER state on every sign-in (no device cookie). Unknown status (RPC failing) → no redirect (fail
 * open). The setup itself, admin and auth pages and the 18+ confirmation are never redirected. `target` must already be sanitized.
 */
export function onboardingRedirectDecision(input: { enabled: boolean; status: OnboardingStatus; target: string }): string {
  const { enabled, status, target } = input;
  if (!enabled || !status || status.completed) return target;
  // never: the setup itself, admin pages, auth pages (password reset / update) and the 18+ confirmation
  if (/^\/(onboarding|admin|auth|confirm-age)(?:[/?#]|$)/.test(target)) return target;
  return "/onboarding";
}
