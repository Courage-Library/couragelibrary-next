/**
 * ADMIN-IA-1 phase B (owner rulings 2026-10-29; docs/ux/ADMIN_IA_1_PROPOSAL.md): the ONLY source of the admin sidebar,
 * the per-section tab bars, the page actions, the breadcrumbs and the Ctrl-K "Go to" entries (pure: no React, no env —
 * the gates load it).
 *   - the sidebar holds NOUNS only, grouped by workflow (≤ 7 groups, ≤ 6 items each); actions (New lesson,
 *     Import questions) are page buttons (`actions`), never sidebar items
 *   - a section's sub-pages are route TABS (`tabs`): each tab is its own page with its OWN guard, so a merged page never
 *     widens access — `access` mirrors that page's requireAdminPage ("staff" = allowStaff: true, "admin" = admin only;
 *     NAV-IA-1 and test_admin_ux1b check every entry against the page file) and admin-only tab routes are in
 *     ADMIN_ONLY_ROUTES (the layout answers a staff request with the site 404 before anything renders)
 *   - an item is shown when at least one of its tabs is visible to the role, and links to its first visible tab
 * Visibility is UI only: every page still authorizes itself. Moved addresses redirect (lib/admin/nav-redirects.ts).
 */
export type AdminRole = "admin" | "staff";
export type NavAccess = "staff" | "admin";
export type NavFlag = "ADAPTIVE" | "LIVE_TESTS" | "SUPPORT" | "PAYMENTS";
/**
 * ADMIN-UX-16 (owner design 153): ONE icon per sidebar item, never shared (the ADMIN-UX-16 gate fails on a duplicate);
 * components/admin/admin-sidebar.tsx maps each key to its Lucide icon.
 */
export type NavIcon =
  | "dashboard" | "exams" | "syllabus" | "library" | "coverage" | "learning" | "questions" | "news" | "tree" | "mocks"
  | "testTypes" | "users" | "reports" | "feedback" | "settings" | "institutes" | "rewards" | "coins" | "badge" | "live"
  | "adaptive";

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
  access: NavAccess;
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
  access: NavAccess;
  /** the page renders this button itself (same label + href; NAV-IA-1 checks it), so the section bar does not */
  inPage?: boolean;
}

export interface NavItem {
  label: string;
  href: string;
  icon: NavIcon;
  access: NavAccess;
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
  /** ADMIN-UX-16: "bottom" = pinned to the foot of the sidebar (Settings, Coming later), no group heading */
  placement?: "bottom";
  items: NavItem[];
}

export const ADMIN_NAV: NavGroup[] = [
  {
    id: "today",
    label: null,
    // ADMIN-UX-16: "Dashboard" (was "Today"), same route
    items: [{ label: "Dashboard", href: "/admin", icon: "dashboard", access: "staff", match: "exact" }],
  },
  {
    id: "exams",
    label: "Exams",
    items: [
      {
        label: "Exams", href: "/admin/exams", icon: "exams", access: "staff",
        tabs: [
          // ADMIN-UX-17 (decision 160): one exam's page, in the top-bar path only (the page puts the exam's name there)
          { label: "Exams", href: "/admin/exams", access: "staff", pages: [{ label: "Exam", href: "/admin/exams/onboarding" }] },
          { label: "Categories", href: "/admin/exams/categories", access: "staff" },
          { label: "Conducting bodies", href: "/admin/exams/bodies", access: "staff" }, // ADMIN-UX-3
          { label: "Cycles", href: "/admin/exams/cycles", access: "staff" },
          { label: "Notes", href: "/admin/exams/notes", access: "admin" },
        ],
      },
      // ADMIN-UX-2 (owner decision 134): one page, no tabs and no section action. The old intake (/admin/syllabus/intake) and
      // /admin/syllabus/map stay reachable by URL only (still admin-only: ADMIN_ONLY_ROUTES + their page guards); the
      // exam-by-exam flow is the first item of the page's own "New draft" menu.
      { label: "Syllabus", href: "/admin/syllabus", icon: "syllabus", access: "staff" },
      // ADMIN-UX-6 (owner decision 139): Knowledge is its own item (was a tab of Exams); its Modules · Write · Queue are
      // in-page route tabs (the page renders them), the old /admin/exams/knowledge redirects here (page-level, guard first)
      { label: "Knowledge", href: "/admin/knowledge", icon: "library", access: "staff" },
      { label: "Coverage & launch", href: "/admin/coverage", icon: "coverage", access: "admin" },
    ],
  },
  {
    id: "content",
    label: "Content",
    items: [
      {
        label: "Lessons", href: "/admin/lessons", icon: "learning", access: "admin",
        // ADMIN-UX-9 (owner, 14 Dec 2026): no route tabs — the "Legacy (read only)" tab is retired (it held only the
        // archived QA unit); /admin/lessons/legacy stays an admin-only address that redirects here (guard first)
        actions: [{ label: "New lesson", href: "/admin/lessons/new", access: "admin", inPage: true }],
      },
      {
        label: "Questions", href: "/admin/questions", icon: "questions", access: "staff", badge: "inReview",
        tabs: [
          // ADMIN-UX-11 (owner design 147): three tabs. Subtopics is not a tab — Bank's "No subtopic" view opens
          // /admin/questions/subtopics (a real page); typing, AI generation and the bulk importer are Add questions' sub-tabs
          { label: "Bank", href: "/admin/questions", access: "staff" },
          // BULK-IMPORTER-2 (decision 157): the bulk importer is its own page under Add questions (shown in the path only)
          { label: "Add questions", href: "/admin/questions/add", access: "staff", pages: [{ label: "Bulk importer", href: "/admin/questions/add/bulk" }] },
          { label: "Review", href: "/admin/questions/review", access: "staff" },
        ],
      },
      { label: "Current affairs", href: "/admin/current-affairs", icon: "news", access: "staff", badge: "caDrafts" },
      { label: "Master tree", href: "/admin/master-tree", icon: "tree", access: "admin" },
    ],
  },
  {
    id: "tests",
    label: "Tests",
    items: [
      {
        label: "Mock tests", href: "/admin/mock-tests", icon: "mocks", access: "staff",
        // ADMIN-UX-12 (owner D3): two tabs; the sections live on each pattern's page (/admin/mock-tests/patterns/[id])
        tabs: [
          { label: "Mock tests", href: "/admin/mock-tests", access: "staff" },
          { label: "Patterns", href: "/admin/mock-tests/patterns", access: "staff" },
        ],
      },
      {
        // ADMIN-UX-5 (D1): the daily program moved here from Exams › Cycles; "Daily program" is the first tab.
        // ADMIN-UX-16 (D6): the item is "Test types" (was "Test programs"), same URL
        label: "Test types", href: "/admin/mock-tests/programs", icon: "testTypes", access: "staff",
        tabs: [{ label: "Daily program", href: "/admin/mock-tests/programs", access: "staff" }],
      },
    ],
  },
  {
    id: "students",
    label: "Students",
    items: [
      {
        label: "Students", href: "/admin/students", icon: "users", access: "admin",
        tabs: [
          { label: "Students", href: "/admin/students", access: "admin" },
          { label: "Library Pro", href: "/admin/students/library-pro", access: "admin" },
        ],
      },
      {
        label: "Reports & support", href: "/admin/support", icon: "reports", access: "staff", badge: "supportWaiting",
        tabs: [
          { label: "Tickets", href: "/admin/support", access: "staff", flag: "SUPPORT" },
          { label: "Question reports", href: "/admin/support/question-reports", access: "admin" },
          { label: "Community flags", href: "/admin/support/flags", access: "staff" },
        ],
      },
      // FEEDBACK-1: the read-only /expo visitor feedback (its page guard: requireAdminPage allowStaff → staff + admin).
      // ADMIN-UX-16: the nav label is "Feedback" (was "Expo feedback"); the page itself is ADMIN-UX-13's
      { label: "Feedback", href: "/admin/feedback", icon: "feedback", access: "staff" },
    ],
  },
  {
    // ADMIN-UX-16 (D1): ONE "Settings" item at the foot of the sidebar; its pages are pill tabs at their OLD addresses
    // (no new route; /admin/settings keeps redirecting to /admin/system). Each tab keeps its page's own guard, so staff
    // see Settings → Security (MFA) only; Plans & payments only while PAYMENTS is on.
    id: "settings",
    label: null,
    placement: "bottom",
    items: [
      {
        label: "Settings", href: "/admin/access", icon: "settings", access: "staff",
        tabs: [
          // PAY-1 B2a: the admin-controlled access policy (Free vs Pro per item; paywall switch) — admin only
          { label: "Free & Pro", href: "/admin/access", access: "admin" },
          { label: "Prompt templates", href: "/admin/prompts", access: "admin" },
          { label: "System", href: "/admin/system", access: "admin" },
          // the MFA page keeps its own address: the admin-MFA redirect (lib/auth/mfa.ts ADMIN_MFA_PATH) points there
          { label: "Security (MFA)", href: "/admin/mfa", access: "staff" },
          { label: "Design system", href: "/admin/system/design", access: "admin" },
          { label: "Plans & payments", href: "/admin/payments", access: "admin", flag: "PAYMENTS" },
          { label: "Premium access", href: "/admin/payments/premium", access: "admin", flag: "PAYMENTS" },
        ],
      },
    ],
  },
  {
    // ADMIN-UX-16 (D2): "Coming later", folded by default (open state remembered per browser); flag-off items hidden
    id: "dormant",
    label: "Coming later",
    collapsed: true,
    placement: "bottom",
    items: [
      { label: "Institutes", href: "/admin/institutes", icon: "institutes", access: "staff" },
      { label: "Rewards store", href: "/admin/rewards", icon: "rewards", access: "admin" },
      { label: "Coins", href: "/admin/gamification", icon: "coins", access: "admin" },
      { label: "Achievements", href: "/admin/achievements", icon: "badge", access: "staff", flag: "LIVE_TESTS" },
      { label: "Live tests", href: "/admin/live-tests", icon: "live", access: "staff", flag: "LIVE_TESTS" },
      { label: "Adaptive Testing", href: "/admin/adaptive", icon: "adaptive", access: "admin", flag: "ADAPTIVE" },
    ],
  },
];

export type NavFlags = Record<NavFlag, boolean>;

function canSee(item: { access: NavAccess; flag?: NavFlag }, role: AdminRole, flags: NavFlags): boolean {
  if (item.access === "admin" && role !== "admin") return false;
  if (item.flag && !flags[item.flag]) return false;
  return true;
}

/**
 * The sidebar for this role + flags: an item with tabs keeps only the tabs the role may open and links to the first
 * of them (hidden when none is left); hidden items removed, empty groups dropped.
 */
export function visibleNav(role: AdminRole, flags: NavFlags, nav: NavGroup[] = ADMIN_NAV): NavGroup[] {
  const out: NavGroup[] = [];
  for (const g of nav) {
    const items: NavItem[] = [];
    for (const it of g.items) {
      if (it.flag && !flags[it.flag]) continue;
      if (it.tabs) {
        const tabs = it.tabs.filter((t) => canSee(t, role, flags));
        if (!tabs.length) continue;
        items.push({ ...it, href: tabs[0].href, access: tabs.some((t) => t.access === "staff") ? "staff" : "admin", tabs, actions: (it.actions ?? []).filter((a) => canSee(a, role, flags)) });
      } else if (canSee(it, role, flags)) items.push({ ...it, actions: (it.actions ?? []).filter((a) => canSee(a, role, flags)) });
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
 * SEC-1C L-04 (architect option (a), 2026-10-27): every ADMIN-ONLY admin page route — the single source the admin
 * layout uses to answer a staff user's request for an admin-only route with the site 404 BEFORE the admin shell
 * renders. Must equal the set of app/(site)/admin pages whose requireAdminPage has no allowStaff (gated: test_admin_ux1b AB-10).
 * Per-page guards stay as defence in depth. ADMIN-IA-1: the moved addresses are listed at their NEW place (the old
 * ones are redirects in next.config.ts, so a staff request lands here and gets the 404).
 */
export const ADMIN_ONLY_ROUTES: readonly string[] = [
  "/admin/access",
  "/admin/adaptive",
  "/admin/coverage",
  "/admin/exams/notes",
  "/admin/gamification",
  "/admin/lessons",
  "/admin/lessons/[id]",
  "/admin/lessons/[id]/translate",
  "/admin/lessons/legacy",
  "/admin/lessons/new",
  "/admin/live-tests/[id]/intelligence",
  "/admin/live-tests/[id]/results",
  "/admin/live-tests/intelligence",
  "/admin/master-tree",
  "/admin/payments",
  "/admin/payments/premium",
  "/admin/prompts",
  "/admin/rewards",
  "/admin/students",
  "/admin/students/library-pro",
  "/admin/support/question-reports",
  "/admin/syllabus/intake",
  "/admin/syllabus/intake/[id]",
  "/admin/syllabus/map",
  "/admin/syllabus/map/[id]",
  // EXAM-INTAKE-1 E2: exam-by-exam syllabus (decisions write the master tree)
  "/admin/syllabus/exams/[examId]",
  "/admin/syllabus/exams/[examId]/add",
  "/admin/syllabus/exams/[examId]/review/[sessionId]",
  "/admin/system",
  "/admin/system/design",
];

const routeRe = (r: string) => new RegExp("^" + r.replace(/[.*+?^${}()|\\]/g, "\\$&").replace(/\[[^\]]+\]/g, "[^/]+") + "(?:/.*)?$");
const ADMIN_ONLY_RE = ADMIN_ONLY_ROUTES.map(routeRe);

/** Is this pathname an admin-only route (or below one)? [param] segments match one path segment. Pure. */
export function isAdminOnlyPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return ADMIN_ONLY_RE.some((re) => re.test(p));
}
