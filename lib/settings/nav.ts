/**
 * ONBOARD-1 Phase C → ONBOARD-FIX-1 (settings mockup v4, owner-approved 25 Dec 2026) — the Settings categories and the
 * current value each row shows. Pure: the window, the screenshot fixture and the offline gates read the same rows.
 * Values never include the real name. The URL table lives in lib/settings/sections.ts.
 */
import { STATES, type ListedExam } from "@/lib/onboarding/schema";
import { SETTINGS_COPY as C } from "@/content/settings";
import { ANIMAL_NAME, resolveAvatar } from "@/lib/settings/avatar";
import { SETTINGS_CATEGORIES, categoryPath, type SettingsCategory } from "@/lib/settings/sections";

export { SETTINGS_ROOT, PROFILE_PATH, PROFILE_EDIT_PATH, HOME_PATH, SETTINGS_CATEGORIES, categoryPath, type SettingsCategory } from "@/lib/settings/sections";

/** the icon of each category (lucide name, drawn by the window) */
export type CategoryIcon = "user" | "graduation-cap" | "shield" | "credit-card" | "bell" | "circle-help";
export type CategoryLink = { key: SettingsCategory; label: string; href: string; icon: CategoryIcon; soon?: true };

const ICON: Record<SettingsCategory, CategoryIcon> = {
  account: "user",
  preparation: "graduation-cap",
  privacy: "shield",
  billing: "credit-card",
  notifications: "bell",
  help: "circle-help",
};

/** mockup v4: Account, Preparation, Privacy, Plan & billing, Notifications · soon, Help — every one with its icon */
export function settingsCategories(): CategoryLink[] {
  return SETTINGS_CATEGORIES.map((key) => ({ key, label: C.categories[key], href: categoryPath(key), icon: ICON[key], ...(key === "notifications" ? { soon: true as const } : {}) }));
}

/** My exams row: "SSC CGL (main), SSC GD Constable" — the main exam first */
export function examsValue(picks: readonly string[], exams: readonly Pick<ListedExam, "slug" | "title">[]): string {
  const titles = picks.map((s) => exams.find((e) => e.slug === s)?.title).filter((t): t is string => !!t);
  if (!titles.length) return C.preparation.none;
  return [`${titles[0]} (main)`, ...titles.slice(1)].join(", ");
}

/** "Graduate · Uttar Pradesh" (the state's NAME, not its code) */
export function aboutValue(qualification: string | null, homeState: string | null): string {
  const q = qualification ? ((C.personalPopup.qualifications as Record<string, string>)[qualification] ?? null) : null;
  const s = homeState ? (STATES.find(([c]) => c === homeState)?.[1] ?? null) : null;
  return [q, s].filter(Boolean).join(" · ") || C.privacy.notAdded;
}

export function avatarValue(choice: string | null, username: string | null): string {
  const av = resolveAvatar(choice, username);
  return av.kind === "animal" ? ANIMAL_NAME[av.animal] : C.editProfile.initials;
}

/** an automatic name a student never chose: the older aspirant_NNNNNN names (134) → "Pick your Courage ID" banner */
export function needsUsernamePick(username: string | null): boolean {
  return !username || /^aspirant_\d{6,7}$/.test(username);
}

/** "jan8••••@gmail.com": at most 4 characters of the local part, never the whole address */
export function maskEmail(email: string | null | undefined): string {
  if (!email || !email.includes("@")) return "";
  const at = email.lastIndexOf("@");
  const local = email.slice(0, at);
  const keep = Math.max(1, Math.min(4, local.length - 1));
  return `${local.slice(0, keep)}••••${email.slice(at)}`;
}

export type SignInMethods = { google: boolean; email: boolean };
/** from the session user's identities (display only — never an authorization) */
export function signInMethods(identities: readonly { provider?: string | null }[] | null | undefined): SignInMethods {
  const p = new Set((identities ?? []).map((i) => i.provider));
  return { google: p.has("google"), email: p.has("email") };
}

/** "Chrome on Windows" from the request's User-Agent (display only; never stored). Unknown → "This browser". */
export function deviceLabel(ua: string | null | undefined): string {
  const s = String(ua ?? "");
  const browser = /Edg\//.test(s) ? "Edge" : /OPR\/|Opera/.test(s) ? "Opera" : /SamsungBrowser/.test(s) ? "Samsung Internet" : /Firefox\//.test(s) ? "Firefox" : /Chrome\//.test(s) ? "Chrome" : /Safari\//.test(s) ? "Safari" : null;
  const os = /Android/.test(s) ? "Android" : /iPhone|iPad|iPod/.test(s) ? "iPhone" : /Windows/.test(s) ? "Windows" : /Mac OS X|Macintosh/.test(s) ? "Mac" : /Linux/.test(s) ? "Linux" : null;
  return browser && os ? `${browser} on ${os}` : browser ?? os ?? "This browser";
}

/** Display name (owner 25 Dec 2026: ships in Part A, "Not shown to other students"): 1–40 letters (any script), spaces,
 *  dots, apostrophes, hyphens; trimmed, inner spaces collapsed. null = not acceptable. */
export const DISPLAY_NAME_MAX = 40;
export function cleanDisplayName(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.normalize("NFC").replace(/\s+/g, " ").trim();
  if (s.length < 1 || s.length > DISPLAY_NAME_MAX) return null;
  if (!/^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u.test(s)) return null;
  return s;
}
