/**
 * ONBOARD-1 Phase C v3 (owner 24 Dec 2026: Settings and Profile are SEPARATE pages) — the Settings categories, the paths of
 * every settings screen and the current value each row shows. Pure: the pages and the screenshot fixture read the same
 * rows. Values never include the real name.
 */
import { STATES, type ListedExam } from "@/lib/onboarding/schema";
import { SETTINGS_COPY as C } from "@/content/settings";
import { ANIMAL_NAME, resolveAvatar } from "@/lib/settings/avatar";

export type SettingsCategory = "account" | "preparation" | "privacy" | "billing" | "notifications" | "help";

export const SETTINGS_ROOT = "/settings";
export const PROFILE_PATH = "/profile";
export const HOME_PATH = "/dashboard";
export const CATEGORY_PATHS: Record<SettingsCategory, string> = {
  account: "/settings/account",
  preparation: "/settings/preparation",
  privacy: "/settings/privacy",
  billing: "/settings/billing",
  notifications: "/settings/notifications",
  help: "/settings/help",
};
/** the sub-pages: Preparation (exams, study plan) and Edit profile (username, avatar, qualification + state) */
export const SETTINGS_PATHS = {
  exams: "/settings/exams",
  studyPlan: "/settings/study-plan",
  about: "/settings/about",
  avatar: "/settings/avatar",
  username: "/settings/username",
} as const;
export type SubPage = keyof typeof SETTINGS_PATHS;
/** which category a sub-page belongs to (null = Edit profile: its back link goes to the Profile page) */
export const SUB_PAGE_CATEGORY: Record<SubPage, SettingsCategory | null> = { exams: "preparation", studyPlan: "preparation", about: null, avatar: null, username: null };

export type CategoryLink = { key: SettingsCategory | "profile"; label: string; href: string; soon?: true; external?: true; value?: string };

/** the category list (desktop: the left column; phone: the Settings screen). Profile ↗ opens the separate Profile page. */
export function settingsCategories(username: string | null): CategoryLink[] {
  return [
    { key: "account", label: C.categories.account, href: CATEGORY_PATHS.account },
    { key: "preparation", label: C.categories.preparation, href: CATEGORY_PATHS.preparation },
    { key: "privacy", label: C.categories.privacy, href: CATEGORY_PATHS.privacy },
    { key: "billing", label: C.categories.billing, href: CATEGORY_PATHS.billing, value: C.categories.free },
    { key: "notifications", label: C.categories.notifications, href: CATEGORY_PATHS.notifications, soon: true, value: C.categories.soon },
    { key: "help", label: C.categories.help, href: CATEGORY_PATHS.help },
    { key: "profile", label: C.categories.profile, href: PROFILE_PATH, external: true, ...(username ? { value: `@${username}` } : {}) },
  ];
}

/** My exams row: "SSC CGL (main), SSC GD Constable" — the main exam first */
export function examsValue(picks: readonly string[], exams: readonly Pick<ListedExam, "slug" | "title">[]): string {
  const titles = picks.map((s) => exams.find((e) => e.slug === s)?.title).filter((t): t is string => !!t);
  if (!titles.length) return C.exams.none;
  return C.preparation.examsValue(titles[0], titles.slice(1));
}

/** "Graduate · Uttar Pradesh" (the state's NAME, not its code) */
export function aboutValue(qualification: string | null, homeState: string | null): string {
  const q = qualification ? ((C.about.qualifications as Record<string, string>)[qualification] ?? null) : null;
  const s = homeState ? (STATES.find(([c]) => c === homeState)?.[1] ?? null) : null;
  return [q, s].filter(Boolean).join(" · ") || "Not added";
}

export function avatarValue(choice: string | null, username: string | null): string {
  const av = resolveAvatar(choice, username);
  return av.kind === "animal" ? ANIMAL_NAME[av.animal] : C.avatar.initials;
}

/** an automatic name a student never chose: the older aspirant_NNNNNN names (134) → "Pick your username" banner */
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
