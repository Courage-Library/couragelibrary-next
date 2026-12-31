import type { NavLabels } from "@/content/nav/labels";
import { LEARN_INDEX_READY } from "@/lib/nav/visitor-nav";
import type { BrandIconName } from "@/lib/icons/brand-icon-data";

/**
 * NAV-1 Stage B — pure rules of the student navigation (docs/design/NAV_V1_SPEC.md §2–§4), gated by scripts/test_nav1.cjs.
 * Owner decisions (23 Nov 2026): the shell follows the SESSION (every per-request page when signed in); avatar menu =
 * spec items + "Admin studio" (staff only) + "Billing" (payments on) + "Study preferences" (onboarding on) + the coin
 * balance in the top bar (lesson coins on); "Results" stays hidden until a results list page exists. Only routes that
 * exist are shown.
 * LEARN-CANONICAL L2 (owner, Learn tab mockup approved 21 Dec 2026): "Learn" right after Home in the sidebar; the phone
 * bottom bar is Home · Learn · Practice · Mocks · More, with Current Affairs and Mistake Vault under More (it replaces
 * the centre "Today's mock" button; the Mocks list still shows today's daily mock first).
 * UI-0 FOUNDATION (owner, "calm study desk", 31 Dec 2026): the phone bottom bar is exactly Today · Practice · Mocks ·
 * Learn (no "More"); Current Affairs and Mistake Vault sit in the avatar sheet on phones; the sidebar (>= 1024 px) is
 * Today · Practice · Mocks · Learn · Current Affairs · Mistake Vault. /plan lights Today; /mistakes and /memory-lock light
 * Mistake Vault in the sidebar and Today on the phone bar; Current Affairs lights no phone tab. No coin balance in the shell.
 */

export type StudentKey = "home" | "practice" | "mocks" | "currentAffairs" | "results" | "mistakeVault" | "learn";
/** BRAND-ICONS-1: the nav shows THE brand icon of each meaning (components/icons/brand-icon.tsx) */
export type StudentIcon = Extract<BrandIconName, "home" | "practice" | "mocks" | "current-affairs" | "results" | "mistake-vault" | "learn">;

export interface StudentItem {
  key: StudentKey;
  href: string;
  label: string;
  icon: StudentIcon;
  /** the PRO chip (coral) — Mistake Vault only, only while the paywall master switch is on */
  pro?: boolean;
}

export interface StudentFlags {
  practice: boolean;
  payments: boolean;
  paywall: boolean;
}

/** No results list page exists yet (results live on each mock's own result page) — "Results" / "My results" stay hidden. */
export const RESULTS_ROUTE: string | null = null;
export const STUDENT_HOME = "/dashboard";

export function studentItems(t: NavLabels, f: StudentFlags, learnReady: boolean = LEARN_INDEX_READY): StudentItem[] {
  const items: StudentItem[] = [{ key: "home", href: STUDENT_HOME, label: t.today, icon: "home" }];
  if (f.practice) items.push({ key: "practice", href: "/practice", label: t.practice, icon: "practice" });
  items.push({ key: "mocks", href: "/mock-tests", label: t.mocks, icon: "mocks" });
  if (learnReady) items.push({ key: "learn", href: "/learn", label: t.learn, icon: "learn" });
  items.push({ key: "currentAffairs", href: "/current-affairs", label: t.currentAffairs, icon: "current-affairs" });
  if (RESULTS_ROUTE) items.push({ key: "results", href: RESULTS_ROUTE, label: t.results, icon: "results" });
  items.push({ key: "mistakeVault", href: "/mistakes", label: t.mistakeVault, icon: "mistake-vault", pro: f.paywall });
  return items;
}

/**
 * UI-0: the phone bottom bar = exactly Today · Practice · Mocks · Learn (Practice only while practice is on), and the
 * phone-only part of the avatar sheet = Current Affairs · Mistake Vault. `lights` = the active keys that light a tab
 * (Mistake Vault / Memory Lock are reached from Today on phones, so they light Today; Current Affairs lights none).
 */
export function bottomItems(t: NavLabels, f: StudentFlags, learnReady: boolean = LEARN_INDEX_READY): { tabs: StudentItem[]; sheet: StudentItem[] } {
  const tabs: StudentItem[] = [{ key: "home", href: STUDENT_HOME, label: t.today, icon: "home" }];
  if (f.practice) tabs.push({ key: "practice", href: "/practice", label: t.practice, icon: "practice" });
  tabs.push({ key: "mocks", href: "/mock-tests", label: t.mocks, icon: "mocks" });
  if (learnReady) tabs.push({ key: "learn", href: "/learn", label: t.learn, icon: "learn" });
  const sheet: StudentItem[] = [
    { key: "currentAffairs", href: "/current-affairs", label: t.currentAffairs, icon: "current-affairs" },
    { key: "mistakeVault", href: "/mistakes", label: t.mistakeVault, icon: "mistake-vault" },
  ];
  return { tabs, sheet };
}

/** UI-0: the active keys that light each phone tab (its own key first). */
export function tabLights(key: StudentKey): string {
  return key === "home" ? "home,mistakeVault" : key;
}

export interface AccountView {
  name: string;
  isStaff: boolean;
  profile?: boolean;
  /** the Settings window (ONBOARD-FIX-1: a popup over the current page; /settings is also a page in this shell) */
  settings?: boolean;
}

export interface MenuLink {
  key: "results" | "mistakeVault" | "profile" | "settings" | "help" | "billing" | "admin";
  href: string;
  label: string;
  /**
   * ADMIN-SHELL-NESTED (owner, 2026-12-08): a FULL page load (a plain <a>), never a client-side navigation. /admin lives
   * under the same app/(site) layout as the student pages, and a shared layout is not re-rendered on client navigation:
   * AppShell picks the shell from the request path, so a soft /dashboard → /admin keeps the STUDENT shell and nests the
   * admin workspace inside it (since NAV-1 Stage B, 2026-11-22). A full load renders AppShell for /admin (no student shell).
   */
  document?: true;
}

/**
 * The avatar menu (desktop) / sheet (phone). Desktop: Profile, Settings, Help, Billing, Admin studio (the
 * sidebar already has Mistake Vault); the sheet adds My results (when a list exists) and Mistake Vault first.
 * Language and Sign out are rendered by the component (a switch and the existing sign-out form).
 */
export function accountLinks(t: NavLabels, a: AccountView, f: StudentFlags, sheet: boolean): MenuLink[] {
  const out: MenuLink[] = [];
  if (sheet && RESULTS_ROUTE) out.push({ key: "results", href: RESULTS_ROUTE, label: t.myResults });
  // ONBOARD-1 Phase C v3 (owner 24 Dec 2026): Profile · Settings · Help · Sign out — "Study preferences" removed
  if (a.profile) out.push({ key: "profile", href: "/profile", label: t.profile });
  if (a.settings) out.push({ key: "settings", href: "/settings", label: t.settings });
  out.push({ key: "help", href: "/help", label: t.help });
  if (f.payments) out.push({ key: "billing", href: "/billing", label: t.billing });
  if (a.isStaff) out.push({ key: "admin", href: "/admin", label: t.adminStudio, document: true });
  return out;
}

/** Spec §3 exam focus: a live attempt shows only the exam console — no visitor header, sidebar or bottom bar. */
export const EXAM_FOCUS_ROUTES: readonly RegExp[] = [/^\/mock-tests\/[^/]+\/take(?:\/|$)/, /^\/live-tests\/[^/]+\/take(?:\/|$)/];
export function isExamFocus(pathname: string): boolean {
  const p = pathname.split(/[?#]/)[0] || "/";
  return EXAM_FOCUS_ROUTES.some((r) => r.test(p));
}

/** Which student item is the current page (for aria-current + the active style). */
export function activeStudentKey(pathname: string): StudentKey | null {
  const p = pathname.split(/[?#]/)[0] || "/";
  const under = (b: string) => p === b || p.startsWith(`${b}/`);
  if (under("/dashboard") || under("/plan")) return "home";
  if (under("/practice")) return "practice";
  if (under("/mock-tests") || under("/live-tests")) return "mocks";
  if (under("/current-affairs")) return "currentAffairs";
  if (RESULTS_ROUTE && under(RESULTS_ROUTE)) return "results";
  if (under("/mistakes") || under("/memory-lock")) return "mistakeVault";
  if (LEARN_INDEX_READY && (under("/learn") || under("/hi/learn"))) return "learn";
  return null;
}

/** The desktop top bar's page title: the active item's label (NOT a heading — each page keeps its own <h1>). */
export function studentTitle(t: NavLabels, pathname: string, f: StudentFlags): string | null {
  const k = activeStudentKey(pathname);
  return k ? studentItems(t, f).find((i) => i.key === k)?.label ?? null : null;
}

/** "JM" from "Jan Mohammad"; one letter for one word; "?" never — "S" (Student) fallback. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "S";
  return (parts.length === 1 ? parts[0].slice(0, 1) : parts[0].slice(0, 1) + parts[parts.length - 1].slice(0, 1)).toUpperCase();
}
