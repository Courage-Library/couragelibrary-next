/**
 * ADMIN-IA-1 phase B (owner rulings 2026-10-29; docs/ux/ADMIN_IA_1_PROPOSAL.md): the ONLY source of the admin sidebar,
 * the per-section tab bars, the page actions, the breadcrumbs and the Ctrl-K "Go to" entries (pure: no React, no env —
 * the gates load it).
 *   - the sidebar holds NOUNS only, grouped by workflow (≤ 7 groups, ≤ 6 items each); actions (New lesson,
 *     Import questions) are page buttons (`actions`), never sidebar items
 *   - a section's sub-pages are route TABS (`tabs`): each tab is its own page with its OWN guard, so a merged page never
 *     widens access — RBAC-FIX R-A: `permission` is the SAME key as that page's requireAdminPage (gate RBAC-RA checks
 *     every entry against the page file), and ROUTE_PERMISSIONS lists every admin page route with its key (the layout
 *     answers a request for a page the viewer lacks the key of with the site 404 before anything renders)
 *   - an item is shown when at least one of its tabs is visible to the viewer, and links to its first visible tab
 * Visibility is UI only: every page still authorizes itself. Moved addresses redirect (lib/admin/nav-redirects.ts).
 */
import type { PermissionKey } from "@/lib/auth/permissions";

/** RBAC-FIX R-A: does the viewer hold this permission? (the guard's answer; MFA already applied) */
export type Can = (key: PermissionKey) => boolean;
export type NavFlag = "ADAPTIVE" | "LIVE_TESTS" | "SUPPORT" | "PAYMENTS";
/**
 * ADMIN-UX-16 (owner design 153): ONE icon per sidebar item, never shared (the ADMIN-UX-16 gate fails on a duplicate);
 * components/admin/admin-sidebar.tsx maps each key to its Lucide icon.
 */
export type NavIcon =
  | "dashboard" | "exams" | "syllabus" | "library" | "coverage" | "learning" | "questions" | "news" | "tree" | "mocks"
  | "testTypes" | "users" | "reports" | "feedback" | "settings" | "institutes" | "rewards" | "coins" | "badge" | "live"
  | "adaptive" | "team" | "security" | "access" | "prompts" | "design";

/**
 * live counts shown as a badge next to a link (ADMIN-UX-16: lib/admin/sidebar-counts.ts, on the server after the
 * guard; never from the client). Hidden when 0 or unreadable.
 *   inReview = questions waiting review · caDrafts = current-affairs drafts · supportWaiting = reports & support waiting
 */
export type NavBadge = "inReview" | "caDrafts" | "supportWaiting";
export type NavBadges = Partial<Record<NavBadge, number | null>>;

/** A sub-page of a section (its own route + guard). */
export interface NavTab {
  label: string;
  href: string;
  permission: PermissionKey;
  flag?: NavFlag;
  /**
   * BULK-IMPORTER-2 (decision 157): deeper pages under this tab that appear ONLY in the top-bar path (never as a tab, in
   * the sidebar or in Ctrl-K), e.g. Content / Questions / Add questions / Bulk importer. Each is its own page with its own
   * guard, at or under this tab's address.
   */
  pages?: ReadonlyArray<{ label: string; href: string }>;
}

/** A page button (a verb): shown in the section bar (or by the page itself) and in Ctrl-K, never in the sidebar. */
export interface NavAction {
  label: string;
  href: string;
  permission: PermissionKey;
  /** the page renders this button itself (same label + href; NAV-IA-1 checks it), so the section bar does not */
  inPage?: boolean;
}

export interface NavItem {
  label: string;
  href: string;
  icon: NavIcon;
  permission: PermissionKey;
  flag?: NavFlag;
  /** "exact": active only on this path (Today); default: longest matching prefix wins */
  match?: "exact";
  badge?: NavBadge;
  /** the section's route tabs (the first is the item's own page) */
  tabs?: NavTab[];
  actions?: NavAction[];
}

export interface NavGroup {
  id: string;
  label: string | null;
  /** starts collapsed (dormant features) */
  collapsed?: boolean;
  /** ADMIN-UX-16: "bottom" = pinned to the foot of the sidebar (Coming later), no group heading */
  placement?: "bottom";
  items: NavItem[];
}

export const ADMIN_NAV: NavGroup[] = [
  {
    id: "today",
    label: null,
    // ADMIN-UX-16: "Dashboard" (was "Today"), same route
    items: [{ label: "Dashboard", href: "/admin", icon: "dashboard", permission: "team.dashboard", match: "exact" }],
  },
  {
    id: "exams",
    label: "Exams",
    items: [
      {
        label: "Exams", href: "/admin/exams", icon: "exams", permission: "exams.edit",
        tabs: [
          // ADMIN-UX-17 (decision 160): one exam's page, in the top-bar path only (the page puts the exam's name there)
          { label: "Exams", href: "/admin/exams", permission: "exams.edit", pages: [{ label: "Exam", href: "/admin/exams/onboarding" }] },
          { label: "Categories", href: "/admin/exams/categories", permission: "exams.edit" },
          { label: "Conducting bodies", href: "/admin/exams/bodies", permission: "exams.edit" }, // ADMIN-UX-3
          { label: "Cycles", href: "/admin/exams/cycles", permission: "exams.edit" },
          { label: "Notes", href: "/admin/exams/notes", permission: "lessons.edit" },
        ],
      },
      // ADMIN-UX-2 (owner decision 134): one page, no tabs and no section action. The old intake (/admin/syllabus/intake) and
      // /admin/syllabus/map stay reachable by URL only (still admin-only: ADMIN_ONLY_ROUTES + their page guards); the
      // exam-by-exam flow is the first item of the page's own "New draft" menu.
      { label: "Syllabus", href: "/admin/syllabus", icon: "syllabus", permission: "syllabus.edit" },
      // ADMIN-UX-6 (owner decision 139): Knowledge is its own item (was a tab of Exams); its Modules · Write · Queue are
      // in-page route tabs (the page renders them), the old /admin/exams/knowledge redirects here (page-level, guard first)
      { label: "Knowledge", href: "/admin/knowledge", icon: "library", permission: "knowledge.edit" },
      { label: "Coverage & launch", href: "/admin/coverage", icon: "coverage", permission: "system.view" },
    ],
  },
  {
    id: "content",
    label: "Content",
    items: [
      {
        label: "Lessons", href: "/admin/lessons", icon: "learning", permission: "lessons.edit",
        // ADMIN-UX-9 (owner, 14 Dec 2026): no route tabs — the "Legacy (read only)" tab is retired (it held only the
        // archived QA unit); /admin/lessons/legacy stays an admin-only address that redirects here (guard first)
        actions: [{ label: "New lesson", href: "/admin/lessons/new", permission: "lessons.edit", inPage: true }],
      },
      {
        label: "Questions", href: "/admin/questions", icon: "questions", permission: "questions.view", badge: "inReview",
        tabs: [
          // ADMIN-UX-11 (owner design 147): three tabs. Subtopics is not a tab — Bank's "No subtopic" view opens
          // /admin/questions/subtopics (a real page); typing, AI generation and the bulk importer are Add questions' sub-tabs
          { label: "Bank", href: "/admin/questions", permission: "questions.view" },
          // BULK-IMPORTER-2 (decision 157): the bulk importer is its own page under Add questions (shown in the path only)
          { label: "Add questions", href: "/admin/questions/add", permission: "questions.add", pages: [{ label: "Bulk importer", href: "/admin/questions/add/bulk" }] },
          { label: "Review", href: "/admin/questions/review", permission: "questions.review" },
        ],
      },
      {
        label: "Current affairs", href: "/admin/current-affairs", icon: "news", permission: "current_affairs.edit", badge: "caDrafts",
        // CA-8.2 (owner-approved mockup "Admin review"): the fast review screen is its own tab, as Questions › Review
        tabs: [
          { label: "Studio", href: "/admin/current-affairs", permission: "current_affairs.edit" },
          { label: "Review", href: "/admin/current-affairs/review", permission: "current_affairs.edit" },
        ],
      },
      { label: "Master tree", href: "/admin/master-tree", icon: "tree", permission: "taxonomy.manage" },
    ],
  },
  {
    id: "tests",
    label: "Tests",
    items: [
      {
        label: "Mock tests", href: "/admin/mock-tests", icon: "mocks", permission: "mocks.edit",
        // ADMIN-UX-12 (owner D3): two tabs; the sections live on each pattern's page (/admin/mock-tests/patterns/[id])
        tabs: [
          { label: "Mock tests", href: "/admin/mock-tests", permission: "mocks.edit" },
          { label: "Patterns", href: "/admin/mock-tests/patterns", permission: "mocks.edit" },
        ],
      },
      {
        // ADMIN-UX-5 (D1): the daily program moved here from Exams › Cycles; "Daily program" is the first tab.
        // ADMIN-UX-16 (D6): the item is "Test types" (was "Test programs"), same URL
        label: "Test types", href: "/admin/mock-tests/programs", icon: "testTypes", permission: "mocks.edit",
        tabs: [{ label: "Daily program", href: "/admin/mock-tests/programs", permission: "mocks.edit" }],
      },
    ],
  },
  {
    id: "students",
    label: "Students",
    items: [
      {
        label: "Students", href: "/admin/students", icon: "users", permission: "students.view_basic",
        tabs: [
          { label: "Students", href: "/admin/students", permission: "students.view_basic" },
          { label: "Library Pro", href: "/admin/students/library-pro", permission: "pro.grant" },
        ],
      },
      {
        label: "Reports & support", href: "/admin/support", icon: "reports", permission: "tickets.view", badge: "supportWaiting",
        tabs: [
          { label: "Tickets", href: "/admin/support", permission: "tickets.view", flag: "SUPPORT" },
          { label: "Question reports", href: "/admin/support/question-reports", permission: "question_reports.manage" },
          { label: "Community flags", href: "/admin/support/flags", permission: "moderation.act" },
        ],
      },
      // FEEDBACK-1: the read-only /expo visitor feedback (its page guard: requireAdminPage allowStaff → staff + admin).
      // ADMIN-UX-16: the nav label is "Feedback" (was "Expo feedback"); the page itself is ADMIN-UX-13's
      { label: "Feedback", href: "/admin/feedback", icon: "feedback", permission: "feedback.view" },
    ],
  },
  {
    // RBAC-RB follow-up (owner 23 Dec 2026): a "Settings" GROUP like Content / Students, with direct items — no tab row.
    // Each page keeps its address (old /admin/settings?tab=… links redirect: lib/admin/nav-redirects.ts) and its own
    // guard, so owner-only items show only to the Owner and staff see only what they can open (Security (MFA)).
    id: "settings",
    label: "Settings",
    items: [
      // RBAC-RB (owner mockup 127): members, roles and the team activity log — the Owner only (roles.manage)
      { label: "Team & roles", href: "/admin/team", icon: "team", permission: "roles.manage" },
      // the MFA page keeps its own address: the admin-MFA redirect (lib/auth/mfa.ts ADMIN_MFA_PATH) points there
      { label: "Security (MFA)", href: "/admin/mfa", icon: "security", permission: "team.dashboard" },
      {
        // PAY-1 B2a: the admin-controlled access policy (Free vs Pro per item; paywall switch) — the Owner only. The two
        // payments pages ride here as tabs (owner-only, and only while PAYMENTS is on): with the flag off there is one
        // tab, so no tab row
        label: "Free & Pro", href: "/admin/access", icon: "access", permission: "pricing.manage",
        tabs: [
          { label: "Free & Pro", href: "/admin/access", permission: "pricing.manage" },
          { label: "Plans & payments", href: "/admin/payments", permission: "payments.view", flag: "PAYMENTS" },
          { label: "Premium access", href: "/admin/payments/premium", permission: "payments.view", flag: "PAYMENTS" },
        ],
      },
      { label: "Prompt templates", href: "/admin/prompts", icon: "prompts", permission: "prompts.manage" },
      { label: "System", href: "/admin/system", icon: "settings", permission: "system.view" },
      { label: "Design system", href: "/admin/system/design", icon: "design", permission: "system.view" },
    ],
  },
  {
    // ADMIN-UX-16 (D2): "Coming later", folded by default (open state remembered per browser); flag-off items hidden
    id: "dormant",
    label: "Coming later",
    collapsed: true,
    placement: "bottom",
    items: [
      { label: "Institutes", href: "/admin/institutes", icon: "institutes", permission: "institutes.manage" },
      { label: "Rewards store", href: "/admin/rewards", icon: "rewards", permission: "rewards.manage" },
      { label: "Coins", href: "/admin/gamification", icon: "coins", permission: "rewards.manage" },
      { label: "Achievements", href: "/admin/achievements", icon: "badge", permission: "achievements.manage", flag: "LIVE_TESTS" },
      { label: "Live tests", href: "/admin/live-tests", icon: "live", permission: "live_tests.manage", flag: "LIVE_TESTS" },
      { label: "Adaptive Testing", href: "/admin/adaptive", icon: "adaptive", permission: "adaptive.view", flag: "ADAPTIVE" },
    ],
  },
];

export type NavFlags = Record<NavFlag, boolean>;

function canSee(item: { permission: PermissionKey; flag?: NavFlag }, can: Can, flags: NavFlags): boolean {
  if (!can(item.permission)) return false;
  if (item.flag && !flags[item.flag]) return false;
  return true;
}

/**
 * The sidebar for this viewer + flags: an item with tabs keeps only the tabs the viewer may open and links to the first
 * of them (hidden when none is left); hidden items removed, empty groups dropped.
 */
export function visibleNav(can: Can, flags: NavFlags, nav: NavGroup[] = ADMIN_NAV): NavGroup[] {
  const out: NavGroup[] = [];
  for (const g of nav) {
    const items: NavItem[] = [];
    for (const it of g.items) {
      if (it.flag && !flags[it.flag]) continue;
      if (it.tabs) {
        const tabs = it.tabs.filter((t) => canSee(t, can, flags));
        if (!tabs.length) continue;
        items.push({ ...it, href: tabs[0].href, permission: tabs[0].permission, tabs, actions: (it.actions ?? []).filter((a) => canSee(a, can, flags)) });
      } else if (canSee(it, can, flags)) items.push({ ...it, actions: (it.actions ?? []).filter((a) => canSee(a, can, flags)) });
    }
    if (items.length) out.push({ ...g, items });
  }
  return out;
}

/** Every route an item stands for: its tabs, else itself. */
const itemRoutes = (it: NavItem): Array<{ href: string; match?: "exact" }> => (it.tabs?.length ? it.tabs : [it]);
const hits = (pathname: string, href: string, match?: "exact") => (match === "exact" ? pathname === href : pathname === href || pathname.startsWith(href + "/"));

/** Every sidebar item of a nav tree. */
export function navLeaves(nav: NavGroup[]): NavItem[] {
  return nav.flatMap((g) => g.items);
}

/** The active section + tab for a pathname: the longest matching route (tab or item) on a "/" boundary. */
export function activeSection(pathname: string, nav: NavGroup[]): { group: NavGroup; item: NavItem; tab: NavTab | null } | null {
  let best: { group: NavGroup; item: NavItem; tab: NavTab | null; len: number } | null = null;
  for (const group of nav)
    for (const item of group.items)
      for (const r of itemRoutes(item))
        if (hits(pathname, r.href, r.match) && (!best || r.href.length > best.len))
          best = { group, item, tab: item.tabs?.find((t) => t.href === r.href) ?? null, len: r.href.length };
  return best ? { group: best.group, item: best.item, tab: best.tab } : null;
}

/** The ONE active sidebar item href for a pathname (an item is active on any of its tabs). */
export function activeHref(pathname: string, nav: NavGroup[]): string | null {
  return activeSection(pathname, nav)?.item.href ?? null;
}

/** Header title + group for a pathname (falls back to "Admin"); the tab's label when it is not the section's first. */
export function pageContext(pathname: string, nav: NavGroup[] = ADMIN_NAV): { title: string; group: string | null } {
  const a = activeSection(pathname, nav);
  if (!a) return { title: "Admin", group: null };
  const sub = subPage(pathname, a.tab);
  if (sub) return { title: sub.label, group: a.group.label };
  return { title: a.tab && a.item.tabs && a.tab !== a.item.tabs[0] ? a.tab.label : a.item.label, group: a.group.label };
}

/** BULK-IMPORTER-2: the deeper page of a tab (NavTab.pages) this pathname is on, if any. */
function subPage(pathname: string, tab: NavTab | null): { label: string; href: string } | null {
  return tab?.pages?.find((p) => hits(pathname, p.href)) ?? null;
}

/**
 * The path for a pathname, derived from the nav: Group / Section / Tab (the last one is the current page).
 * ADMIN-UX-2 fixes (decision 134, D1): the group links to its first page this role can open (the nav is role-filtered);
 * a group and section with the same label ("Exams / Exams") are shown once, as the section.
 */
export function breadcrumbs(pathname: string, nav: NavGroup[]): Array<{ label: string; href: string | null }> {
  const a = activeSection(pathname, nav);
  if (!a) return [];
  const out: Array<{ label: string; href: string | null }> = [];
  if (a.group.label && a.group.label !== a.item.label) out.push({ label: a.group.label, href: a.group.items[0]?.href ?? null });
  out.push({ label: a.item.label, href: a.item.href });
  if (a.tab && a.item.tabs && a.tab !== a.item.tabs[0]) out.push({ label: a.tab.label, href: a.tab.href });
  const sub = subPage(pathname, a.tab);
  if (sub) out.push({ label: sub.label, href: sub.href });
  return out;
}

/** Ctrl-K "Go to" + action entries for this role's visible nav (nouns first, then the verbs). */
export function searchEntries(nav: NavGroup[]): Array<{ label: string; hint: string; href: string; kind: "page" | "action" }> {
  const out: Array<{ label: string; hint: string; href: string; kind: "page" | "action" }> = [];
  for (const g of nav)
    for (const it of g.items) {
      for (const t of it.tabs ?? [it]) out.push({ label: t === it || (it.tabs && t === it.tabs[0]) ? it.label : `${it.label} › ${t.label}`, hint: g.label ?? (it.label === "Settings" ? "Settings" : "Dashboard"), href: t.href, kind: "page" });
      for (const a of it.actions ?? []) out.push({ label: a.label, hint: it.label, href: a.href, kind: "action" });
    }
  return out;
}

/**
 * SEC-1C L-04 / RBAC-FIX R-A: EVERY admin page route with the permission its page guard names — the single source the
 * admin layout uses to answer a request for a page the viewer lacks the key of with the site 404 BEFORE the admin shell
 * renders (gate RBAC-RA: equal to the page files). Per-page guards stay as defence in depth. ADMIN-IA-1: moved addresses
 * are listed at their NEW place (the old ones redirect in next.config.ts). /admin itself and /admin/mfa are team pages.
 */
export const ROUTE_PERMISSIONS: ReadonlyArray<readonly [string, PermissionKey]> = [
  ["/admin/access", "pricing.manage"],
  ["/admin/achievements", "achievements.manage"],
  ["/admin/adaptive", "adaptive.view"],
  ["/admin/coverage", "system.view"],
  ["/admin/current-affairs", "current_affairs.edit"],
  ["/admin/current-affairs/review", "current_affairs.edit"],
  ["/admin/exams", "exams.edit"],
  ["/admin/exams/[id]", "exams.edit"],
  ["/admin/exams/ai-onboarding", "exams.edit"],
  ["/admin/exams/bodies", "exams.edit"],
  ["/admin/exams/categories", "exams.edit"],
  ["/admin/exams/cycles", "exams.edit"],
  ["/admin/exams/knowledge", "knowledge.edit"],
  ["/admin/exams/notes", "lessons.edit"],
  ["/admin/exams/onboarding", "exams.edit"],
  ["/admin/feedback", "feedback.view"],
  ["/admin/gamification", "rewards.manage"],
  ["/admin/institutes", "institutes.manage"],
  ["/admin/knowledge", "knowledge.edit"],
  ["/admin/knowledge/[id]", "knowledge.edit"],
  ["/admin/knowledge/queue", "knowledge.review"],
  ["/admin/knowledge/write", "knowledge.edit"],
  ["/admin/lessons", "lessons.edit"],
  ["/admin/lessons/[id]", "lessons.edit"],
  ["/admin/lessons/[id]/translate", "lessons.edit"],
  ["/admin/lessons/legacy", "lessons.edit"],
  ["/admin/lessons/new", "lessons.edit"],
  ["/admin/live-tests", "live_tests.manage"],
  ["/admin/live-tests/[id]/intelligence", "analytics.view"],
  ["/admin/live-tests/[id]/results", "analytics.view"],
  ["/admin/live-tests/intelligence", "analytics.view"],
  ["/admin/master-tree", "taxonomy.manage"],
  ["/admin/mock-tests", "mocks.edit"],
  ["/admin/mock-tests/patterns", "mocks.edit"],
  ["/admin/mock-tests/patterns/[id]", "mocks.edit"],
  ["/admin/mock-tests/patterns/from-ai", "mocks.edit"],
  ["/admin/mock-tests/programs", "mocks.edit"],
  ["/admin/payments", "payments.view"],
  ["/admin/payments/premium", "payments.view"],
  ["/admin/prompts", "prompts.manage"],
  ["/admin/questions", "questions.view"],
  ["/admin/questions/add", "questions.add"],
  ["/admin/questions/add/bulk", "questions.add"],
  ["/admin/questions/add/generate", "questions.add"],
  ["/admin/questions/review", "questions.review"],
  ["/admin/questions/subtopics", "questions.edit"],
  ["/admin/rewards", "rewards.manage"],
  ["/admin/students", "students.view_basic"],
  ["/admin/students/library-pro", "pro.grant"],
  ["/admin/support", "tickets.view"],
  ["/admin/support/flags", "moderation.act"],
  ["/admin/support/question-reports", "question_reports.manage"],
  ["/admin/syllabus", "syllabus.edit"],
  ["/admin/syllabus/[id]", "syllabus.edit"],
  ["/admin/syllabus/exams/[examId]", "syllabus.intake"],
  ["/admin/syllabus/exams/[examId]/add", "syllabus.intake"],
  ["/admin/syllabus/exams/[examId]/review/[sessionId]", "syllabus.intake"],
  ["/admin/syllabus/intake", "syllabus.intake"],
  ["/admin/syllabus/intake/[id]", "syllabus.intake"],
  ["/admin/syllabus/map", "syllabus.intake"],
  ["/admin/syllabus/map/[id]", "syllabus.intake"],
  ["/admin/system", "system.view"],
  ["/admin/system/design", "system.view"],
  ["/admin/team", "roles.manage"],
];

const routeRe = (r: string) => new RegExp("^" + r.replace(/[.*+?^${}()|\\]/g, "\\$&").replace(/\[[^\]]+\]/g, "[^/]+") + "(?:/.*)?$");
// the most specific route first (a [param] segment counts as less specific than a fixed one)
const ROUTE_RE = [...ROUTE_PERMISSIONS]
  .sort((a, b) => b[0].split("/").length - a[0].split("/").length || Number(a[0].includes("[")) - Number(b[0].includes("[")))
  .map(([r, k]) => [routeRe(r), k] as const);

/** The permission of the admin page this pathname is on (or below), or null (not a listed page). Pure. */
export function routePermission(pathname: string | null | undefined): PermissionKey | null {
  if (!pathname) return null;
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return ROUTE_RE.find(([re]) => re.test(p))?.[1] ?? null;
}
