/**
 * ADMIN-UX-16 (owner D5): this browser's sidebar choices — narrow / full width and whether "Coming later" is open. Pure
 * (no React, no env): the admin layout reads the cookie on the server so the first paint already has the right width
 * (no layout jump); the sidebar writes it (try/catch: blocked storage only means the choice is not remembered).
 * The value is two words of UI state ("<width>.<later>", e.g. "narrow.0") — never anything about the user.
 */
export const SIDEBAR_PREFS_COOKIE = "cl_admin_nav";
export const SIDEBAR_PREFS_MAX_AGE_S = 60 * 60 * 24 * 365;

/** "auto" = no choice yet: full at ≥ 1280 px, narrow from 768 to 1279 px (CSS decides; the server cannot know the width) */
export type SidebarWidth = "auto" | "full" | "narrow";
export interface SidebarPrefs {
  width: SidebarWidth;
  /** "Coming later" open (folded by default) */
  later: boolean;
}

export const DEFAULT_SIDEBAR_PREFS: SidebarPrefs = { width: "auto", later: false };

/** Anything unexpected (missing, tampered, too long) → the defaults. */
export function readSidebarPrefs(raw: string | null | undefined): SidebarPrefs {
  const m = typeof raw === "string" && raw.length <= 16 ? /^(auto|full|narrow)\.([01])$/.exec(raw) : null;
  return m ? { width: m[1] as SidebarWidth, later: m[2] === "1" } : { ...DEFAULT_SIDEBAR_PREFS };
}

export function serializeSidebarPrefs(p: SidebarPrefs): string {
  return `${p.width}.${p.later ? 1 : 0}`;
}
