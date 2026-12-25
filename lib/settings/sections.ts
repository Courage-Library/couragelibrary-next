/**
 * ONBOARD-FIX-1 (settings mockup v4, owner-approved 25 Dec 2026) — which Settings pane and popup a /settings/* URL opens.
 * Pure: the full page (/settings/[[...section]]), the popup (@modal/(.)settings/[[...section]]), the window's own
 * category switch and the offline gate all read the same table. Every URL that existed before still works:
 *   /settings                       → phone: the category list; desktop: Account
 *   /settings/<category>            → that category
 *   the Phase C sub-pages           → their category with the matching popup open
 *   /settings/profile (F8 → v3)     → Privacy, as before
 *   /settings/avatar                → the Profile page with Edit profile open (the avatar lives there since v4)
 * Anything else is "not found". The delete screens (/settings/account/delete[/confirm]) are their own pages and never
 * reach this table (a static segment wins over the catch-all).
 */
export type SettingsCategory = "account" | "preparation" | "privacy" | "billing" | "notifications" | "help";
export const SETTINGS_CATEGORIES: readonly SettingsCategory[] = ["account", "preparation", "privacy", "billing", "notifications", "help"];

/** the popups a URL may open on arrival (every other popup opens only from its row) */
export type ArrivalPopup = "courageId" | "addExam" | "studyTime" | "personal";

export type SettingsSection =
  | { kind: "window"; category: SettingsCategory | null; popup: ArrivalPopup | null }
  | { kind: "redirect"; to: string }
  | { kind: "notFound" };

export const SETTINGS_ROOT = "/settings";
export const PROFILE_PATH = "/profile";
export const PROFILE_EDIT_PATH = "/profile?edit=1";
export const HOME_PATH = "/dashboard";

export const categoryPath = (c: SettingsCategory): string => `${SETTINGS_ROOT}/${c}`;

/** the Phase C sub-pages (and the older /settings/profile) → their v4 place */
export const LEGACY_SECTIONS: Readonly<Record<string, { category: SettingsCategory; popup: ArrivalPopup | null }>> = {
  exams: { category: "preparation", popup: "addExam" },
  "study-plan": { category: "preparation", popup: "studyTime" },
  username: { category: "account", popup: "courageId" },
  about: { category: "privacy", popup: "personal" },
  profile: { category: "privacy", popup: null },
};

export function parseSection(section: readonly string[] | undefined | null): SettingsSection {
  const s = section ?? [];
  if (s.length === 0) return { kind: "window", category: null, popup: null };
  if (s.length > 1) return { kind: "notFound" };
  const one = s[0];
  if ((SETTINGS_CATEGORIES as readonly string[]).includes(one)) return { kind: "window", category: one as SettingsCategory, popup: null };
  if (one === "avatar") return { kind: "redirect", to: PROFILE_EDIT_PATH };
  const legacy = Object.prototype.hasOwnProperty.call(LEGACY_SECTIONS, one) ? LEGACY_SECTIONS[one] : null;
  return legacy ? { kind: "window", category: legacy.category, popup: legacy.popup } : { kind: "notFound" };
}

/** the pane a pathname shows (client side, after the window switched category with the History API) */
export function categoryFromPath(pathname: string): SettingsCategory | null {
  const p = (pathname.split(/[?#]/)[0] || "/").replace(/\/+$/, "");
  if (p === SETTINGS_ROOT) return null;
  if (!p.startsWith(`${SETTINGS_ROOT}/`)) return null;
  const r = parseSection(p.slice(SETTINGS_ROOT.length + 1).split("/"));
  return r.kind === "window" ? r.category : null;
}

/** true while a pathname belongs to the Settings window (the popup hides itself on any other page) */
export function isSettingsPath(pathname: string): boolean {
  const p = (pathname.split(/[?#]/)[0] || "/").replace(/\/+$/, "") || "/";
  if (p === SETTINGS_ROOT) return true;
  if (!p.startsWith(`${SETTINGS_ROOT}/`)) return false;
  return parseSection(p.slice(SETTINGS_ROOT.length + 1).split("/")).kind === "window";
}
