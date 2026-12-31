#!/usr/bin/env node
/**
 * ADMIN-UX-16 (owner design #153) — offline gate for the white admin sidebar. Every rule takes a source getter so its
 * negative control can feed it a broken copy (the rule must FAIL on it).
 *   U16-01 order + labels exact: Dashboard · Exams (Exams, Syllabus, Knowledge, Coverage & launch) · Content (Lessons,
 *          Questions, Current affairs, Master tree) · Tests (Mock tests, Test types) · Students (Students, Reports &
 *          support, Feedback) · Settings (RBAC-RB follow-up, owner 23 Dec 2026: a group of direct items — Team & roles,
 *          Security (MFA), Free & Pro, Prompt templates, System, Design system; no tab row) · foot: Coming later; no old
 *          label left (Today, Test programs, Expo feedback, Not live yet, Plans & payments as an item, a "Settings" item)
 *   U16-02 icons: one Lucide icon per item, never shared (nav keys AND the sidebar's key → icon map), the approved ones
 *   U16-03 Coming later folded by default; the per-browser choice is a cookie written in try/catch and read safely
 *   U16-04 renamed routes resolve: every nav / tab href has a page; Settings items = the OLD addresses (no new route, no
 *          /admin/settings page, its redirect unchanged; /admin/settings?tab=<name> → that page, before it); Test types +
 *          Feedback keep their URLs; the Patterns link
 *   U16-05 staff filtering unchanged: the routes staff can reach (flags all on / all off) equal the pinned list from
 *          origin/main e378addc (RBAC-FIX R-A: the Staff preset; /admin/institutes left with institutes.manage); none is
 *          refused by the layout's route permission; staff Settings = Security (MFA) only
 *   U16-06 logo: the real mark.svg, file unmodified (sha256 pinned), shown square (never stretched / recoloured)
 *   U16-07 counts: badges on Questions / Current affairs / Reports & support only; role-aware sources (staff never get
 *          admin-only report counts; RBAC-FIX R-A: sources by permission via lib/admin/viewer.ts); cached 60 s by
 *          source set + SUPPORT only; hidden when 0; never throws
 *   U16-08 shell: ONE <aside data-admin-sidebar>; 40 px rows, 18 px icons, 14 px labels, 12 px slate group labels; the
 *          active row style; narrow rail 68 px with tooltip on hover AND focus + dot; phone drawer = modal dialog
 *   U16-09 fits a 900 px-tall screen with Coming later folded (static height budget from the classes + the admin nav):
 *          the Owner's sidebar with the compact rows (admin-sidebar.css .cl-nav-fit, screens shorter than the full
 *          sidebar) ≤ 900 px; the 40 px rows only on a screen at least as tall as the full sidebar
 * Run: node scripts/test_admin_ux16.cjs
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const loadSrc = (src) => {
  const m = { exports: {} };
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  new Function('module', 'exports', 'require', out)(m, m.exports, require);
  return m.exports;
};
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`])\/\/.*$/gm, '$1');
// RBAC-FIX R-A: lib/admin/viewer.ts imports "@/lib/auth/permissions" (the presets) — resolve the alias + .ts as the app does
const Module = require('module');
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return resolveFilename.call(this, request.startsWith('@/') ? path.join(ROOT, `${request.slice(2)}.ts`) : request, ...rest);
};
require.extensions['.ts'] = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
  module._compile(out.outputText, filename);
};
// RBAC-FIX R-A: viewers are `can` functions from the presets (lib/auth/permissions.ts); OWNER = every key
const { readPresets } = require('./lib/rbac-access-fixture.cjs');
const RBAC = readPresets(ROOT);
const canOf = (keys) => { const s = new Set(keys); return (k) => s.has(k); };
const STAFF = canOf(RBAC.presets.staff.permissions);
const ADMIN = canOf(RBAC.presets.admin.permissions);
const OWNER = canOf(RBAC.all);
const VIEWER_F = 'lib/admin/viewer.ts';

const NAV_F = 'lib/admin/nav.ts';
const SIDEBAR_F = 'components/admin/admin-sidebar.tsx';
const CSS_F = 'components/admin/admin-sidebar.css';
const COUNTS_F = 'lib/admin/sidebar-counts.ts';
const PREFS_F = 'lib/admin/sidebar-prefs.ts';
const LAYOUT_F = 'app/(site)/admin/layout.tsx';
const MARK_F = 'public/brand/courage-library-logo-suite/svg/mark.svg';
const MARK_SHA256 = 'ef1b2accf99795ca7a70aeadaf57ac6dead3762eee54fdb261e7e1132074c21c';

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    const info = fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 900)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
/** a negative control: the rule MUST throw on the broken input */
function fires(fn, what) {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  if (!threw) throw new Error(`negative control did not fire: ${what}`);
}
/** a getter that returns the real file, except one file with one replacement (which must apply) */
const mut = (file, from, to) => (f) => {
  const s = read(f);
  if (f !== file) return s;
  if (!s.includes(from)) throw new Error(`negative-control anchor missing in ${file}: ${from.slice(0, 80)}`);
  return s.split(from).join(to);
};

const OFF = { ADAPTIVE: false, LIVE_TESTS: false, SUPPORT: false, PAYMENTS: false };
const ON = { ADAPTIVE: true, LIVE_TESTS: true, SUPPORT: true, PAYMENTS: true };
const items = (nav) => nav.flatMap((g) => g.items);
const routesOf = (nav) => [...new Set(nav.flatMap((g) => g.items.flatMap((it) => [it.href, ...(it.tabs ?? []).map((t) => t.href), ...(it.actions ?? []).map((a) => a.href)])))].sort();

// ---------------------------------------------------------------- U16-01 order + labels
const EXPECT_TOP = [
  [null, ['Dashboard']],
  ['Exams', ['Exams', 'Syllabus', 'Knowledge', 'Coverage & launch']],
  ['Content', ['Lessons', 'Questions', 'Current affairs', 'Master tree']],
  ['Tests', ['Mock tests', 'Test types']],
  ['Students', ['Students', 'Reports & support', 'Feedback']],
  ['Settings', ['Security (MFA)', 'Prompt templates', 'System', 'Design system']], // the Admin preset (owner-only items hidden)
];
// RBAC-RB follow-up: System / Free & Pro / Prompt templates are items again (in the Settings group); "Settings" is a group label
const OLD_LABELS = ['Today', 'Test programs', 'Expo feedback', 'Not live yet', 'Plans & payments'];
function ruleLabels(get) {
  const N = loadSrc(get(NAV_F));
  const admin = N.visibleNav(ADMIN, OFF); // RBAC-FIX R-A: the Admin preset (was role admin)
  const top = admin.filter((g) => g.placement !== 'bottom').map((g) => [g.label, g.items.map((i) => i.label)]);
  assert(JSON.stringify(top) === JSON.stringify(EXPECT_TOP), `top groups ${JSON.stringify(top)}`);
  const bottom = N.ADMIN_NAV.filter((g) => g.placement === 'bottom');
  assert(JSON.stringify(bottom.map((g) => g.id)) === '["dormant"]', 'foot: Coming later only (Settings is a group now)');
  assert(bottom[0].label === 'Coming later' && JSON.stringify(bottom[0].items.slice(0, 3).map((i) => i.label)) === '["Institutes","Rewards store","Coins"]', 'Coming later: Institutes, Rewards store, Coins first');
  const all = items(N.ADMIN_NAV).map((i) => i.label);
  const left = OLD_LABELS.filter((l) => all.includes(l));
  assert(!left.length, `old sidebar label(s) left: ${left.join(', ')}`);
  assert(!N.ADMIN_NAV.some((g) => OLD_LABELS.includes(g.label)), 'old group label left');
  assert(!all.includes('Settings'), 'a "Settings" item left (Settings is the group label)');
  const sg = N.ADMIN_NAV.find((g) => g.id === 'settings');
  assert(sg && sg.label === 'Settings' && !sg.placement && !sg.collapsed, 'Settings: a labelled group in the main list (like Content / Students)');
  assert(JSON.stringify(sg.items.map((i) => i.label)) === '["Team & roles","Security (MFA)","Free & Pro","Prompt templates","System","Design system"]', `Settings items ${JSON.stringify(sg.items.map((i) => i.label))}`);
  // no tab row: only Free & Pro keeps tabs, and its other two are the PAYMENTS-only pages (one tab while the flag is off)
  const withTabs = sg.items.filter((i) => i.tabs && i.tabs.length);
  assert(withTabs.length === 1 && withTabs[0].label === 'Free & Pro' && JSON.stringify(withTabs[0].tabs.map((t) => [t.label, t.flag || null])) === '[["Free & Pro",null],["Plans & payments","PAYMENTS"],["Premium access","PAYMENTS"]]', 'Settings: no tab row (only Free & Pro, its payments tabs behind PAYMENTS)');
  const own = N.visibleNav(OWNER, OFF).find((g) => g.id === 'settings');
  assert(own && own.items.every((i) => !i.tabs || i.tabs.length <= 1), 'the Owner sees no settings tab row with PAYMENTS off');
  return `${all.length} items`;
}
test('U16-01 order + labels exact; no old label (negative controls: old labels back, a group label in capitals)', () => {
  const info = ruleLabels(read);
  fires(() => ruleLabels(mut(NAV_F, 'label: "Test types"', 'label: "Test programs"')), '"Test programs" back');
  fires(() => ruleLabels(mut(NAV_F, '{ label: "Dashboard", href: "/admin"', '{ label: "Today", href: "/admin"')), '"Today" back');
  fires(() => ruleLabels(mut(NAV_F, '{ label: "Feedback", href: "/admin/feedback"', '{ label: "Expo feedback", href: "/admin/feedback"')), '"Expo feedback" back');
  fires(() => ruleLabels(mut(NAV_F, 'label: "Coming later"', 'label: "Not live yet"')), '"Not live yet" back');
  fires(() => ruleLabels(mut(NAV_F, 'id: "tests",\n    label: "Tests"', 'id: "tests",\n    label: "TESTS"')), 'group label not sentence case');
  fires(() => ruleLabels(mut(NAV_F, 'id: "settings",\n    label: "Settings",', 'id: "settings",\n    label: null,\n    placement: "bottom",')), 'Settings back at the foot');
  fires(() => ruleLabels(mut(NAV_F, '{ label: "Prompt templates", href: "/admin/prompts", icon: "prompts", permission: "prompts.manage" },', '{ label: "Prompt templates", href: "/admin/prompts", icon: "prompts", permission: "prompts.manage", tabs: [{ label: "Prompt templates", href: "/admin/prompts", permission: "prompts.manage" }, { label: "System", href: "/admin/system", permission: "system.view" }] },')), 'a settings tab row back');
  return info;
});

// ---------------------------------------------------------------- U16-02 icons
const EXPECT_ICONS = {
  Dashboard: 'LayoutDashboard', Exams: 'GraduationCap', Syllabus: 'ScrollText', Knowledge: 'LibraryBig', 'Coverage & launch': 'Rocket',
  Lessons: 'BookOpen', Questions: 'CircleHelp', 'Current affairs': 'Newspaper', 'Master tree': 'Network', 'Mock tests': 'ClipboardCheck',
  'Test types': 'CalendarRange', Students: 'Users', 'Reports & support': 'Inbox', Feedback: 'MessageSquareHeart',
  // RBAC-RB follow-up (owner 23 Dec 2026): the Settings group, same Lucide style (one icon each, never shared)
  'Team & roles': 'UserCog', 'Security (MFA)': 'ShieldCheck', 'Free & Pro': 'Gem', 'Prompt templates': 'MessageSquareText', System: 'Settings', 'Design system': 'Palette',
};
function ruleIcons(get) {
  const N = loadSrc(get(NAV_F));
  const s = stripComments(get(SIDEBAR_F));
  const m = /const ICONS: Record<NavIcon,[^=]*= \{([\s\S]*?)\};/.exec(s);
  assert(m, 'ICONS map');
  const map = Object.fromEntries([...m[1].matchAll(/(\w+): (\w+)/g)].map((x) => [x[1], x[2]]));
  const vals = Object.values(map);
  assert(new Set(vals).size === vals.length, `an icon shared by two keys: ${vals.filter((v, i) => vals.indexOf(v) !== i)}`);
  const all = items(N.ADMIN_NAV);
  const keys = all.map((i) => i.icon);
  assert(new Set(keys).size === keys.length, `an icon key shared by two items: ${keys.filter((v, i) => keys.indexOf(v) !== i)}`);
  for (const it of all) assert(map[it.icon], `no icon for ${it.label}`);
  for (const [label, icon] of Object.entries(EXPECT_ICONS)) {
    const it = all.find((i) => i.label === label);
    assert(it && map[it.icon] === icon, `${label}: ${it ? map[it.icon] : 'missing'} (want ${icon})`);
  }
  assert(/<Hourglass /.test(s) && /<PanelLeftClose /.test(s) && /<PanelLeftOpen /.test(s), 'Coming later = hourglass; Collapse = panel-left-close / open');
  return `${all.length} items, ${vals.length} icons, all distinct`;
}
test('U16-02 one distinct, approved Lucide icon per item (negative controls: Master tree reuses Syllabus, the map reuses BookOpen)', () => {
  const info = ruleIcons(read);
  fires(() => ruleIcons(mut(NAV_F, 'icon: "tree"', 'icon: "syllabus"')), 'duplicate icon key');
  fires(() => ruleIcons(mut(SIDEBAR_F, 'library: LibraryBig,', 'library: BookOpen,')), 'duplicate Lucide icon');
  fires(() => ruleIcons(mut(SIDEBAR_F, 'reports: Inbox,', 'reports: Flag,')), 'Reports & support not Inbox');
  return info;
});

// ---------------------------------------------------------------- U16-03 Coming later folded
function ruleFolded(get) {
  const N = loadSrc(get(NAV_F));
  const P = loadSrc(get(PREFS_F));
  const d = N.ADMIN_NAV.find((g) => g.id === 'dormant');
  assert(d.collapsed === true && d.placement === 'bottom', 'Coming later folded + at the foot');
  assert(P.DEFAULT_SIDEBAR_PREFS.later === false && P.DEFAULT_SIDEBAR_PREFS.width === 'auto', 'defaults: folded, width by screen');
  for (const bad of [undefined, null, '', 'x', 'narrow.2', 'narrow.1;evil', 'full.1'.repeat(5)]) assert(JSON.stringify(P.readSidebarPrefs(bad)) === '{"width":"auto","later":false}', `garbage cookie ${JSON.stringify(bad)} not ignored`);
  assert(JSON.stringify(P.readSidebarPrefs('narrow.1')) === '{"width":"narrow","later":true}' && P.serializeSidebarPrefs({ width: 'full', later: false }) === 'full.0', 'round trip');
  const s = stripComments(get(SIDEBAR_F));
  assert(/const open = later \|\| g\.items\.some\(\(it\) => it\.href === active\);/.test(s) && /aria-expanded=\{open\}/.test(s), 'open only when chosen (or the current page is inside)');
  assert(/function savePrefs\(p: SidebarPrefs\) \{\s*try \{[\s\S]*?document\.cookie = [\s\S]*?\} catch \{/.test(s) && /Path=\/admin/.test(s) && /SameSite=Lax/.test(s), 'cookie written in try/catch, admin path only');
  assert(!/localStorage|sessionStorage/.test(s), 'no web storage (the server must see the choice)');
  const l = stripComments(get(LAYOUT_F));
  assert(/readSidebarPrefs\(cookieStore\.get\(SIDEBAR_PREFS_COOKIE\)\?\.value\)/.test(l), 'the layout reads the cookie (server renders the width: no jump)');
  return 'folded by default';
}
test('U16-03 Coming later folded by default; choice remembered safely (negative controls: open by default, no try/catch)', () => {
  const info = ruleFolded(read);
  fires(() => ruleFolded(mut(NAV_F, 'label: "Coming later",\n    collapsed: true,', 'label: "Coming later",\n    collapsed: false,')), 'not folded');
  fires(() => ruleFolded(mut(PREFS_F, '{ width: "auto", later: false }', '{ width: "auto", later: true }')), 'open by default');
  fires(() => ruleFolded(mut(SIDEBAR_F, '  } catch {\n    /* storage blocked', '  } finally {\n    /* storage blocked')), 'no catch');
  return info;
});

// ---------------------------------------------------------------- U16-04 routes resolve
const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : e.name === 'page.tsx' ? [`${d}/page.tsx`] : []));
const PAGES = new Set(walk('app').map((f) => '/' + f.replace(/^app\//, '').replace(/\([^/]+\)\//g, '').replace(/\/?page\.tsx$/, '')));
function ruleRoutes(get) {
  const N = loadSrc(get(NAV_F));
  const nav = N.visibleNav(OWNER, ON); // RBAC-FIX R-A: the Owner reaches every route (incl. the owner-only Settings tabs)
  const missing = routesOf(nav).filter((h) => !PAGES.has(h));
  assert(!missing.length, `no page for: ${missing.join(', ')}`);
  const it = (label) => items(N.ADMIN_NAV).find((i) => i.label === label);
  assert(it('Dashboard').href === '/admin' && it('Test types').href === '/admin/mock-tests/programs' && it('Feedback').href === '/admin/feedback', 'renamed items keep their URLs');
  // RBAC-RB follow-up (owner 23 Dec 2026): the Settings group's items keep every old address (Team & roles = /admin/team)
  const sg = N.ADMIN_NAV.find((g) => g.id === 'settings');
  const sHrefs = sg.items.flatMap((i) => [i.href, ...(i.tabs ?? []).map((t) => t.href)]);
  assert(JSON.stringify([...new Set(sHrefs)]) === '["/admin/team","/admin/mfa","/admin/access","/admin/payments","/admin/payments/premium","/admin/prompts","/admin/system","/admin/system/design"]', `Settings items = the old addresses: ${JSON.stringify(sHrefs)}`);
  const R = get('lib/admin/nav-redirects.ts');
  assert(!PAGES.has('/admin/settings') && /\{ from: "\/admin\/settings", to: "\/admin\/system" \}/.test(R), 'no new /admin/settings page; its redirect unchanged');
  // old /admin/settings?tab=<name> links → that page: exact values, every target a real page, placed before the plain redirect
  const tabs = [...R.matchAll(/\{ tab: "([a-z-]+)", to: "([^"]+)" \}/g)].map((m) => [m[1], m[2]]);
  assert(tabs.length >= 6 && tabs.every(([, to]) => PAGES.has(to) && sHrefs.includes(to)), `settings ?tab= redirects: ${JSON.stringify(tabs)}`);
  for (const h of sg.items.map((i) => i.href)) assert(tabs.some(([, to]) => to === h), `no ?tab= redirect to ${h}`);
  const cfg = get('next.config.ts');
  const iTab = cfg.indexOf('...SETTINGS_TAB_REDIRECTS.map((r) => ({ source: "/admin/settings", has: [{ type: "query" as const, key: "tab", value: r.tab }], destination: r.to, permanent: true })),');
  assert(iTab > 0 && iTab < cfg.indexOf('...ADMIN_REDIRECTS.map('), 'next.config: the ?tab= redirects (exact query value) come before /admin/settings → /admin/system');
  assert(/\/admin\/mock-tests\/programs\?category=\$\{pattern\.categorySlug\}`\} className=\{studioQuietAction\}>\s*Test types\s*<\/Link>/.test(get('components/admin/admin-sections-manager.tsx')), 'the pattern page links "Test types" (ADMIN-UX-12 moved the link from the Patterns rows)');
  const texts = ['app', 'components'].flatMap((d) => walk(d).concat([])).length; // pages only; link texts below
  const srcs = ['components/admin', 'app/(site)/admin'].flatMap((d) => fs.readdirSync(path.join(ROOT, d), { recursive: true }).filter((f) => /\.tsx$/.test(f)).map((f) => `${d}/${String(f).replace(/\\/g, '/')}`));
  const stale = srcs.filter((f) => />\s*Test programs\s*</.test(get(f)) || /"Test programs"/.test(stripComments(get(f))));
  assert(!stale.length, `"Test programs" link text left in: ${stale.join(', ')}`);
  return `${routesOf(nav).length} admin routes resolve (${texts} pages scanned)`;
}
test('U16-04 renamed routes resolve; Settings tabs are the old URLs; no new route (negative controls: a dead tab, a new /admin/settings target)', () => {
  const info = ruleRoutes(read);
  fires(() => ruleRoutes(mut(NAV_F, '{ label: "System", href: "/admin/system", icon: "settings", permission: "system.view" }', '{ label: "System", href: "/admin/settings", icon: "settings", permission: "system.view" }')), 'Settings item at a new URL');
  fires(() => ruleRoutes(mut('lib/admin/nav-redirects.ts', '{ tab: "team", to: "/admin/team" },', '{ tab: "team", to: "/admin/teams" },')), 'a ?tab= redirect to no page');
  fires(() => ruleRoutes(mut('lib/admin/nav-redirects.ts', '  { tab: "design", to: "/admin/system/design" },\n', '')), 'an item without a ?tab= redirect');
  fires(() => ruleRoutes((p) => (p === 'next.config.ts' ? read(p).replace(/    \/\/ RBAC-RB follow-up: \/admin\/settings\?tab=[^\n]*\n    (\.\.\.SETTINGS_TAB_REDIRECTS[^\n]*\n)(    \.\.\.ADMIN_REDIRECTS[^\n]*\n)/, '$2$1') : read(p))), '?tab= redirects after the plain one');
  fires(() => ruleRoutes(mut(NAV_F, 'label: "Test types", href: "/admin/mock-tests/programs"', 'label: "Test types", href: "/admin/test-types"')), 'renamed URL');
  fires(() => ruleRoutes(mut('components/admin/admin-sections-manager.tsx', '          Test types\n', '          Daily program\n')), 'pattern-page link text not renamed');
  return info;
});

// ---------------------------------------------------------------- U16-05 staff filtering unchanged
// pinned from origin/main e378addc (lib/admin/nav.ts before ADMIN-UX-16). Re-pinned on rebases: c34883e3 → 4ead5bde (ADMIN-UX-11
// replaced the Questions tabs drafts / import / subtopics with add) → e378addc (ADMIN-UX-12 removed the Sections tab): the routes a staff user can reach from the nav
// RBAC-FIX R-A: re-pinned for the Staff preset — /admin/institutes left both lists ONLY because institutes.manage leaves
// Staff (owner ★ decision, docs/auth/RBAC_FIX_DESIGN.md §2; gate RBAC-RA LEAVES_STAFF). A narrowing; nothing was added.
// CA-8.2 (owner named OK 31 Dec 2026): + /admin/current-affairs/review in both lists (the Review tab, current_affairs.edit = the Studio's key; no flag hides it).
const STAFF_ALL_ON = ['/admin', '/admin/achievements', '/admin/current-affairs', '/admin/current-affairs/review', '/admin/exams', '/admin/exams/bodies', '/admin/exams/categories', '/admin/exams/cycles', '/admin/feedback', '/admin/knowledge', '/admin/live-tests', '/admin/mfa', '/admin/mock-tests', '/admin/mock-tests/patterns', '/admin/mock-tests/programs', '/admin/questions', '/admin/questions/add', '/admin/questions/review', '/admin/support', '/admin/support/flags', '/admin/syllabus'];
const STAFF_ALL_OFF = ['/admin', '/admin/current-affairs', '/admin/current-affairs/review', '/admin/exams', '/admin/exams/bodies', '/admin/exams/categories', '/admin/exams/cycles', '/admin/feedback', '/admin/knowledge', '/admin/mfa', '/admin/mock-tests', '/admin/mock-tests/patterns', '/admin/mock-tests/programs', '/admin/questions', '/admin/questions/add', '/admin/questions/review', '/admin/support/flags', '/admin/syllabus'];
function ruleStaff(get) {
  const N = loadSrc(get(NAV_F));
  for (const [flags, want] of [[ON, STAFF_ALL_ON], [OFF, STAFF_ALL_OFF]]) {
    const got = routesOf(N.visibleNav(STAFF, flags));
    assert(JSON.stringify(got) === JSON.stringify(want), `staff routes changed: +${got.filter((h) => !want.includes(h))} −${want.filter((h) => !got.includes(h))}`);
    // was !isAdminOnlyPath: the layout (routePermission → can) never 404s the Staff preset on a route its nav shows
    const blocked = got.filter((h) => { const k = N.routePermission(h); return k && !STAFF(k); });
    assert(!blocked.length, `staff can reach an admin-only route: ${blocked.join(', ')}`);
  }
  const st = N.visibleNav(STAFF, ON).find((g) => g.id === 'settings');
  assert(st && JSON.stringify(st.items.map((i) => i.href)) === '["/admin/mfa"]', 'staff: Settings = Security (MFA) only');
  const ad = N.visibleNav(ADMIN, ON).find((g) => g.id === 'settings');
  assert(ad && !ad.items.some((i) => ['/admin/team', '/admin/access'].includes(i.href)), 'the Admin preset never sees an owner-only Settings item');
  return `${STAFF_ALL_ON.length} / ${STAFF_ALL_OFF.length} staff routes, as on main`;
}
test('U16-05 staff filtering unchanged (negative controls: Prompt templates opened to staff, MFA dropped)', () => {
  const info = ruleStaff(read);
  fires(() => ruleStaff(mut(NAV_F, '{ label: "Prompt templates", href: "/admin/prompts", icon: "prompts", permission: "prompts.manage" }', '{ label: "Prompt templates", href: "/admin/prompts", icon: "prompts", permission: "team.dashboard" }')), 'admin item opened to staff');
  fires(() => ruleStaff(mut(NAV_F, '{ label: "Security (MFA)", href: "/admin/mfa", icon: "security", permission: "team.dashboard" }', '{ label: "Security (MFA)", href: "/admin/mfa", icon: "security", permission: "system.view" }')), 'staff lose MFA');
  fires(() => ruleStaff(mut(NAV_F, '{ label: "Team & roles", href: "/admin/team", icon: "team", permission: "roles.manage" }', '{ label: "Team & roles", href: "/admin/team", icon: "team", permission: "system.view" }')), 'Team & roles shown to the Admin preset');
  fires(() => ruleStaff(mut(NAV_F, '  ["/admin/support/flags", "moderation.act"],', '  ["/admin/support/flags", "question_reports.manage"],')), 'the layout 404s staff on a route their nav shows');
  return info;
});

// ---------------------------------------------------------------- U16-06 logo
function ruleLogo(get, markBytes) {
  const sha = crypto.createHash('sha256').update(markBytes).digest('hex');
  assert(sha === MARK_SHA256, `mark.svg changed (sha256 ${sha.slice(0, 12)}…)`);
  const s = stripComments(get(SIDEBAR_F));
  assert(/const MARK = "\/brand\/courage-library-logo-suite\/svg\/mark\.svg";/.test(s), 'the real mark');
  const imgs = [...s.matchAll(/<img src=\{MARK\}[^>]*\/>/g)].map((m) => m[0]);
  assert(imgs.length === 2, `mark shown in the sidebar + phone bar (${imgs.length})`);
  for (const i of imgs) {
    const w = /width=\{(\d+)\}/.exec(i), h = /height=\{(\d+)\}/.exec(i), sz = /size-\[(\d+)px\]/.exec(i);
    assert(w && h && sz && w[1] === h[1] && sz[1] === w[1] && /object-contain/.test(i), `mark not square / may stretch: ${i}`);
    assert(!/style=|filter|fill|invert|hue|grayscale|brightness/.test(i), `mark recoloured: ${i}`);
  }
  assert(/Courage Library/.test(s) && />Admin</.test(s) && /--font-poppins-600/.test(s) && /fontWeight: 600/.test(s), '"Courage Library" (Poppins 600) + "Admin"');
  return 'mark sha256 pinned';
}
test('U16-06 logo: the real mark.svg, unmodified, square (negative controls: a changed file, a stretched mark)', () => {
  const bytes = fs.readFileSync(path.join(ROOT, MARK_F));
  const info = ruleLogo(read, bytes);
  fires(() => ruleLogo(read, Buffer.concat([bytes, Buffer.from(' ')])), 'mark file changed');
  fires(() => ruleLogo(mut(SIDEBAR_F, 'width={30} height={30}', 'width={40} height={30}'), bytes), 'stretched');
  return info;
});

// ---------------------------------------------------------------- U16-07 counts
function ruleCounts(get) {
  const N = loadSrc(get(NAV_F));
  const badged = items(N.ADMIN_NAV).filter((i) => i.badge).map((i) => `${i.label}:${i.badge}`);
  assert(JSON.stringify(badged) === '["Questions:inReview","Current affairs:caDrafts","Reports & support:supportWaiting"]', `badges ${JSON.stringify(badged)}`);
  const c = get(COUNTS_F);
  const src = stripComments(c);
  const fn = /export function supportSources[\s\S]*?\n\}/.exec(src);
  assert(fn, 'supportSources');
  const { supportSources } = loadSrc(fn[0].replace('export function', 'exports.supportSources = function'));
  // RBAC-FIX R-A: "staff" / "admin" = the Staff / Admin preset viewers from lib/admin/viewer.ts (its source, so a wrong
  // key mapping there fires below); each source flag = the key of the page it counts for (ROUTE_PERMISSIONS)
  const V = loadSrc(get(VIEWER_F));
  const SV = V.presetViewer('staff').viewer;
  const AV = V.presetViewer('admin').viewer;
  const vsrc = stripComments(get(VIEWER_F));
  const viewerKey = (field) => (new RegExp(`${field}: ctx\\.can\\("([a-z_.]+)"\\)`).exec(vsrc) || [])[1];
  for (const [field, page] of [['reports', '/admin/support/question-reports'], ['tickets', '/admin/support'], ['flags', '/admin/support/flags']]) assert(viewerKey(field) && viewerKey(field) === N.routePermission(page), `viewer.${field} = ${viewerKey(field)}, but ${page} needs ${N.routePermission(page)}`);
  assert(JSON.stringify(supportSources(SV, true)) === '["tickets","flags"]' && JSON.stringify(supportSources(SV, false)) === '["flags"]', 'staff: tickets (when on) + flags, never admin-only reports');
  assert(JSON.stringify(supportSources(AV, true)) === '["reports","tickets","flags"]' && JSON.stringify(supportSources(AV, false)) === '["reports","flags"]', 'admin: reports + tickets (when on) + flags');
  // one definition per number: the badge = ADMIN-UX-13's loadWaitingCounts (same statuses + role rules as the inbox pages)
  assert(/import \{ loadWaitingCounts \} from "\.\/support-inbox\.server";/.test(src) && /loadWaitingCounts\(v\.reports\)/.test(src), 'support badge = loadWaitingCounts(reports permission)');
  assert(!/support_tickets|question_errata_reports|discussion_moderation_flags/.test(src), 'no second copy of the waiting reads');
  const wf = /export function supportWaitingFrom[\s\S]*?\n\}/.exec(src);
  assert(wf, 'supportWaitingFrom');
  const { supportWaitingFrom } = loadSrc(
    fn[0].replace('export function supportSources', 'const supportSources = exports.supportSources = function') + ';\n' +
      wf[0].replace('export function', 'exports.supportWaitingFrom = function'),
  );
  const W = { tickets: 4, reports: 7, flags: 2 };
  assert(supportWaitingFrom(W, AV, true) === 13 && supportWaitingFrom(W, AV, false) === 9 && supportWaitingFrom(W, SV, true) === 6 && supportWaitingFrom(W, SV, false) === 2, 'sum of this role\'s sources only');
  assert(supportWaitingFrom({ ...W, reports: null }, SV, true) === 6, 'staff: reports null (not theirs) is fine');
  let threw = 0;
  for (const [w, r] of [[{ ...W, flags: null }, SV], [{ ...W, reports: null }, AV], [{ ...W, tickets: null }, AV]]) { try { supportWaitingFrom(w, r, true); } catch { threw++; } }
  assert(threw === 3, 'a failed source of this role → throw (never an undercount, never cached)');
  assert(/^import "server-only";/.test(c), 'server only');
  // RBAC-FIX R-A: cached by the viewer's source set (reports / tickets / flags booleans, was the role) + SUPPORT only
  assert(/const v = \{ reports: viewer\.reports, tickets: viewer\.tickets, flags: viewer\.flags \};/.test(src) && /const group = `r\$\{Number\(v\.reports\)\}t\$\{Number\(v\.tickets\)\}f\$\{Number\(v\.flags\)\}`;/.test(src), 'cache group = the source set only');
  assert(/unstable_cache\(\(\) => readCounts\(v, support\), \["admin-sidebar-counts", "v3", group, support \? "support" : "no-support"\], \{\s*revalidate: SIDEBAR_COUNTS_TTL_S,\s*\}\)/.test(src) && /SIDEBAR_COUNTS_TTL_S = 60;/.test(src), 'cached 60 s by source set + SUPPORT only');
  assert(!/userId|user_id|email|auth\.|cookies\(|headers\(/.test(src), 'nothing user-specific in the read');
  assert((src.match(/\.select\("id", head\)/g) || []).length === 2 && !/\.select\("(?!id")/.test(src) && /head: true/.test(src), 'count-only reads');
  assert(/try \{\s*return await unstable_cache[\s\S]*?\} catch \{\s*return \{\};\s*\}/.test(src) && /throw new Error\("SIDEBAR_COUNT_READ_FAILED"\)/.test(src), 'a failure is never cached; the caller gets {} (badges hidden)');
  const s = stripComments(get(SIDEBAR_F));
  assert(/function Count\([^)]*\) \{\s*if \(!n\) return null;/.test(s), 'hidden when 0 / unreadable');
  assert(/className="cl-nav-count [^"]*bg-cl-blue-text[^"]*text-white/.test(s) && /cl-nav-dot [^"]*bg-cl-blue-text/.test(s), 'blue count; dot in the rail');
  const l = stripComments(get(LAYOUT_F));
  // RBAC-FIX R-A: the layout guard is requireTeamPage; the counts are read after it AND after the route-permission 404
  const iRead = l.indexOf('getSidebarCounts(viewer, flags)');
  assert(l.indexOf('await requireTeamPage') >= 0 && l.indexOf('await requireTeamPage') < iRead && l.indexOf('if (need && !ctx.can(need)) notFound();') < iRead && /const viewer = viewerOf\(ctx\);/.test(l) && !/getFocusQueueCount/.test(l), 'read after the guard; replaces getFocusQueueCount');
  return 'role-aware, cached, count-only';
}
test('U16-07 counts: role-aware, cached by role + flag, count-only, hidden at 0 = loadWaitingCounts (negative controls: staff see report counts, a user id in the key, a failed source as 0, a copied read)', () => {
  const info = ruleCounts(read);
  fires(() => ruleCounts(mut(COUNTS_F, '...(v.reports ? (["reports"] as const) : [])', '...(["reports"] as const)')), 'staff get admin-only report counts');
  fires(() => ruleCounts(mut(COUNTS_F, '["admin-sidebar-counts", "v3", group,', '["admin-sidebar-counts", "v3", userId, group,')), 'user id in the cache key');
  fires(() => ruleCounts(mut(SIDEBAR_F, '  if (!n) return null;\n  const label', '  const label')), 'count shown at 0');
  fires(() => ruleCounts(mut(COUNTS_F, 'if (parts.some((n) => n === null)) throw new Error("SIDEBAR_COUNT_READ_FAILED");', '')), 'a failed source counted as 0 (undercount)');
  fires(() => ruleCounts(mut(COUNTS_F, 'loadWaitingCounts(v.reports)', 'loadWaitingCounts(true)')), 'staff read admin-only reports');
  fires(() => ruleCounts(mut(COUNTS_F, '    loadWaitingCounts(v.reports),', '    loadWaitingCounts(v.reports),\n    sb.from("support_tickets").select("id", head),')), 'a second copy of a waiting read');
  // RBAC-FIX R-A: the viewer's reports flag from a key the Staff preset holds → staff would get report counts
  fires(() => ruleCounts(mut(VIEWER_F, 'reports: ctx.can("question_reports.manage")', 'reports: ctx.can("tickets.view")')), 'viewer.reports from a staff key');
  return info;
});

// ---------------------------------------------------------------- U16-08 shell
function ruleShell(get) {
  const s = stripComments(get(SIDEBAR_F));
  assert((s.match(/<aside\b/g) || []).length === 1 && /<aside\s+data-admin-sidebar=""/.test(s), 'exactly ONE <aside data-admin-sidebar>');
  assert(/const ROW = "cl-nav-row cl-nav-fit focus-ring relative flex h-10 w-full items-center gap-3 rounded-\[10px\] px-3 text-\[14px\] font-medium/.test(s), '40 px rows (compact on short screens: U16-09), 14 px labels, focus ring');
  assert((s.match(/size-\[18px\]/g) || []).length >= 4 && !/className=\{cn\("size-5 shrink-0"/.test(s), '18 px icons');
  assert(/cl-nav-heading px-3 [^"]*text-\[12px\] [^"]*text-cl-slate/.test(s) && !/uppercase/.test(s), '12 px slate group labels, sentence case');
  assert(/on && "bg-cl-blue-tint font-semibold text-cl-blue-text shadow-\[inset_3px_0_0_var\(--color-cl-blue-text\)\]/.test(s), 'active: #EEF0FF + #3A4BEB 600 + 3 px blue line');
  assert(/aria-current=\{on \? "page" : undefined\}/.test(s), 'aria-current');
  assert(/className="hidden h-dvh shrink-0 flex-col overflow-y-auto border-r border-cl-line bg-white /.test(s), 'white, thin right border, scrolls on its own when the screen is short');
  const css = get(CSS_F);
  assert(/\[data-admin-sidebar\] \{\s*width: 248px;/.test(css) && /\[data-admin-sidebar\]\[data-nav-width="narrow"\] \{\s*width: 68px;/.test(css) && /@media \(max-width: 1279\.98px\) \{\s*\[data-admin-sidebar\]\[data-nav-width="auto"\] \{\s*width: 68px;/.test(css), 'full 248 / narrow 68 (auto: narrow below 1280)');
  assert(/onMouseEnter: [^,]*onTip\(/.test(s) && /onFocus: [^,]*onTip\(/.test(s) && /data-nav-tip=""/.test(s), 'tooltip on hover AND focus');
  assert(/<dialog\s+ref=\{dialogRef\}/.test(s) && /showModal\(\)/.test(s) && /aria-label="Open admin menu"/.test(s) && /aria-label="Close admin menu"/.test(s) && /className="m-0 h-dvh [^"]*bg-white/.test(s), 'phone: white modal drawer (focus trapped, Esc closes)');
  assert(/data-nav-width=\{width\}/.test(s) && /useState\(prefs\.width\)/.test(s), 'width from the server-read choice (no jump)');
  return 'one aside, design tokens, rail, drawer';
}
test('U16-08 shell: one aside, rows / icons / labels / active style, rail + tooltip, drawer (negative controls: a second aside, hover-only tooltip)', () => {
  const info = ruleShell(read);
  fires(() => ruleShell(mut(SIDEBAR_F, '      {/* the phone drawer', '      <aside data-admin-sidebar="" />\n      {/* the phone drawer')), 'a second aside');
  fires(() => ruleShell((f) => (f === SIDEBAR_F ? read(f).replace(/onFocus: \(e: FocusEvent<HTMLElement>\) => onTip\(e\.currentTarget, label\),/, '') : read(f))), 'tooltip on hover only');
  fires(() => ruleShell(mut(SIDEBAR_F, 'bg-cl-blue-tint font-semibold text-cl-blue-text shadow', 'bg-cl-blue-tint font-medium text-cl-blue-text shadow')), 'active not 600');
  return info;
});

// ---------------------------------------------------------------- U16-09 fits 900 px
const PX = { 'h-10': 40, 'h-11': 44, 'gap-0.5': 2, 'mt-2': 8, 'mt-1': 4, 'py-2.5': 20, 'pt-1.5': 6, 'pb-0.5': 2, 'leading-4': 16 };
function ruleFits(get) {
  const s = stripComments(get(SIDEBAR_F));
  const need = [
    [/const ROW = "[^"]*\bh-10\b/, 'rows h-10'],
    [/className="cl-nav-row focus-ring flex h-11 /, 'brand h-11'],
    [/<aside\s+data-admin-sidebar=""[\s\S]*?className="[^"]*\bpy-2\.5\b/, 'aside py-2.5'],
    [/<nav aria-label="Admin" className="mt-1 /, 'nav mt-1'],
    [/className=\{cn\(g\.label && "mt-2"\)\}/, 'group mt-2'],
    [/cl-nav-heading px-3 pb-0\.5 text-\[12px\] font-medium leading-4/, 'heading leading-4 pb-0.5'],
    [/<ul className="flex flex-col gap-0\.5" aria-label/, 'item gap-0.5'],
    [/<ul className="mt-auto flex flex-col gap-0\.5 border-t border-cl-line pt-1\.5"/, 'foot border + pt-1.5'],
  ];
  for (const [re, what] of need) assert(re.test(s), `height budget class changed: ${what}`);
  const N = loadSrc(get(NAV_F));
  // RBAC-FIX R-A: the Owner (every tab visible, incl. the owner-only ones) = the tallest sidebar; was role admin
  const nav = N.visibleNav(OWNER, { ADAPTIVE: false, LIVE_TESTS: false, SUPPORT: true, PAYMENTS: true });
  const top = nav.filter((g) => g.placement !== 'bottom');
  const groupH = (g) => (g.label ? PX['mt-2'] + PX['leading-4'] + PX['pb-0.5'] : 0) + g.items.length * PX['h-10'] + (g.items.length - 1) * PX['gap-0.5'];
  const foot = nav.filter((g) => g.placement === 'bottom').length + 1; // Settings, Coming later (folded), Collapse
  const totalAt = (row) => PX['py-2.5'] + PX['h-11'] + PX['mt-1'] + top.reduce((a, g) => a + groupH(g) - g.items.length * (PX['h-10'] - row), 0) + 1 + PX['pt-1.5'] + foot * row + (foot - 1) * PX['gap-0.5'];
  const full = totalAt(PX['h-10']);
  if (full <= 900) return `${full} px ≤ 900 (Owner, Coming later folded)`;
  // RBAC-RB follow-up (owner 23 Dec 2026): taller than 900 with 40 px rows → the item rows (.cl-nav-fit, never the brand)
  // tighten on any screen shorter than the full sidebar; with them the Owner's sidebar must fit 900 px
  assert(/const ROW = "cl-nav-row cl-nav-fit /.test(s), 'the item rows carry cl-nav-fit');
  const css = get('components/admin/admin-sidebar.css');
  const m = /@media \(min-width: 768px\) and \(max-height: ([\d.]+)px\) \{\s*\[data-admin-sidebar\] \.cl-nav-fit \{\s*height: (\d+)px;\s*\}\s*\}/.exec(css);
  assert(m, 'admin-sidebar.css: the compact-row media rule');
  const below = Number(m[1]), row = Number(m[2]);
  assert(below + 0.02 >= full, `40 px rows on a screen shorter than the full sidebar (${full} px; compact only below ${below})`);
  const compact = totalAt(row);
  assert(compact <= 900 && row >= 28, `compact sidebar is ${compact} px tall (> 900) or rows under 28 px (${row})`);
  return `${compact} px ≤ 900 with ${row} px rows on screens under ${Math.ceil(below)} px; ${full} px with 40 px rows above (Owner, Coming later folded)`;
}
test('U16-09 fits a 900 px-tall screen with Coming later folded (negative control: 48 px rows do not fit)', () => {
  const info = ruleFits(read);
  fires(() => ruleFits(mut(NAV_F, '{ label: "Feedback", href: "/admin/feedback", icon: "feedback", permission: "feedback.view" },', '{ label: "Feedback", href: "/admin/feedback", icon: "feedback", permission: "feedback.view" },\n      { label: "X1", href: "/admin/feedback", icon: "feedback", permission: "feedback.view" },\n      { label: "X2", href: "/admin/feedback", icon: "feedback", permission: "feedback.view" },\n      { label: "X3", href: "/admin/feedback", icon: "feedback", permission: "feedback.view" },\n      { label: "X4", href: "/admin/feedback", icon: "feedback", permission: "feedback.view" },')), 'four more rows');
  fires(() => ruleFits(mut(SIDEBAR_F, 'className="cl-nav-row focus-ring flex h-11 ', 'className="cl-nav-row focus-ring flex h-12 ')), 'brand height changed');
  fires(() => ruleFits(mut('components/admin/admin-sidebar.css', 'height: 30px;', 'height: 36px;')), 'compact rows too tall to fit');
  fires(() => ruleFits(mut('components/admin/admin-sidebar.css', 'max-height: 1119.98px', 'max-height: 999.98px')), 'full rows on a screen shorter than the sidebar');
  fires(() => ruleFits(mut(SIDEBAR_F, 'const ROW = "cl-nav-row cl-nav-fit ', 'const ROW = "cl-nav-row ')), 'rows not compacted');
  return info;
});

console.log(`\nADMIN-UX-16: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
