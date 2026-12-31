#!/usr/bin/env node
/**
 * ADMIN-UX-1 phase B (architect GO 2026-10-26) — offline gate: shell, role-aware sidebar, Ctrl/Cmd+K search, Today.
 * UI only — every rule below proves that NO authorization changed and NO new data is exposed.
 *   AB-01 every nav link's `permission` equals the key its page's requireAdminPage guard names (RBAC-FIX R-A; was
 *         access staff/admin ↔ allowStaff; a requireTeamPage page = team.dashboard)
 *   AB-02 visibleNav(can): the Staff preset never sees a link to a page that was admin-only before R-A; flags hide
 *         items / the Payments tabs; no empty groups
 *   AB-03 one active link (longest prefix over every item's tabs; /admin exact; retired /admin/mock-tests-management lights nothing)
 *   AB-04 layout: the guard unchanged and first; ONE <main> (the root shell's); admin skip link; never-glass; no e-mail
 *         or hard-coded role in the shell; sidebar scrolls (never clipped); header shows the real role
 *   AB-05 search: existing guard first; users only for admins, tickets only while support is on; LIKE wildcards escaped;
 *         results = id / label / detail / href only; the client imports only the action
 *   AB-06 admin home — the Dashboard (ADMIN-UX-15; was Today v2, #84): guard first; read model server-only + service role; admin-only items / the admin block only for admins; no actor e-mails;
 *         failed reads show "Not available" (no invented values); no write-failure / nightly cards (Q5)
 *   AB-07 deep links: factory / CA / question reports / support accept only known values, after the guard
 *   AB-08 status chips: six kinds, text always shown; mapping of the existing statuses
 *   AB-10 SEC-1C L-04 (a): ROUTE_PERMISSIONS = every admin page with its guard's key; the layout 404s a viewer who
 *         lacks the key before the shell (the Staff preset is refused on every route that was admin-only before R-A)
 *   AB-09 a11y (static): aria-current, aria-expanded buttons, no clickable divs in the shell, combobox / listbox,
 *         focus rings, ≥ 36 px targets, loading + error states for /admin
 * Run: node scripts/test_admin_ux1b.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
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
const ts = require('typescript');
// IMPORTER-POLISH-A: lib/admin/bulk-check.ts imports a pure "@/lib/…" helper; resolve the alias as the app does
const Module = require('module');
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return resolveFilename.call(this, request.startsWith('@/') ? path.join(ROOT, `${request.slice(2)}.ts`) : request, ...rest);
};
require.extensions['.ts'] = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
  module._compile(out.outputText, filename);
};
const NAV = require(path.join(ROOT, 'lib/admin/nav.ts'));
const SEARCH = require(path.join(ROOT, 'lib/admin/search-core.ts'));
const STATUS = require(path.join(ROOT, 'lib/admin/status.ts'));
const ALL_ON = { ADAPTIVE: true, LIVE_TESTS: true, SUPPORT: true, PAYMENTS: true };
const ALL_OFF = { ADAPTIVE: false, LIVE_TESTS: false, SUPPORT: false, PAYMENTS: false };
// RBAC-FIX R-A: a viewer is a `can` built from the presets in lib/auth/permissions.ts (STAFF / ADMIN presets; OWNER =
// every key — the only one who holds the owner-only pricing / payments / pro keys)
const { readPresets } = require('./lib/rbac-access-fixture.cjs');
const RBAC = readPresets(ROOT);
const canOf = (keys) => { const s = new Set(keys); return (k) => s.has(k); };
const STAFF = canOf(RBAC.presets.staff.permissions);
const ADMIN = canOf(RBAC.presets.admin.permissions);
const OWNER = canOf(RBAC.all);
// RBAC-FIX R-A: who could open each page BEFORE R-A (scripts/fixtures/rbac_ra_baseline.json: staff = staff + admin)
const BASELINE = JSON.parse(read('scripts/fixtures/rbac_ra_baseline.json')).calls.filter((c) => c.kind === 'requireAdminPage');
const pageFile = (href) => [`app${href}/page.tsx`, `app/(site)${href}/page.tsx`, `app/(site)/(admin-auth)${href}/page.tsx`].find((f) => fs.existsSync(path.join(ROOT, f)));
// CA-8.2 (owner named OK 31 Dec 2026): pages added AFTER R-A (no baseline row; the baseline file stays the pre-R-A record) with
// the key their guard must name — such a page counts as staff only while its guard names exactly that key
const AFTER_RA = { '/admin/current-affairs/review': 'current_affairs.edit' }; // CA-8.2: same key as the Studio
const beforeOf = (href) => {
  const f = pageFile(href);
  const b = f && BASELINE.find((c) => c.f === f);
  if (b) return b.before;
  if (f && AFTER_RA[href]) return pageKey(read(f)) === AFTER_RA[href] ? 'staff' : `after R-A, guard is not ${AFTER_RA[href]}`;
  return undefined;
};
/** the key a page's guard names: requireAdminPage({ permission: "k" }) → k; requireTeamPage (any team member) → team.dashboard */
const pageKey = (src) => {
  const m = code(src).match(/requireAdminPage\(\{([^}]*)\}\)/);
  if (m) { const k = m[1].match(/permission:\s*"([a-z_.]+)"/); return k ? k[1] : null; }
  return /requireTeamPage\(\{[^}]*\}\)/.test(code(src)) ? 'team.dashboard' : null;
};
// ADMIN-IA-1: every route a nav entry stands for — an item's tabs (or the item itself) and its page actions
const allLeaves = (nav) => nav.flatMap((g) => g.items.flatMap((it) => [...(it.tabs && it.tabs.length ? it.tabs : [it]), ...(it.actions || [])]));

test('AB-01 every nav link mirrors its page guard (no authorization change)', () => {
  const bad = [];
  for (const it of allLeaves(NAV.ADMIN_NAV)) {
    const file = [`app${it.href}/page.tsx`, `app/(site)${it.href}/page.tsx`, `app/(site)/(admin-auth)${it.href}/page.tsx`].find((f) => fs.existsSync(path.join(ROOT, f))) || `app${it.href}/page.tsx`; // PERF-HOME-1 route group
    if (!fs.existsSync(path.join(ROOT, file))) { bad.push(`${it.href}: no page`); continue; }
    const guard = pageKey(read(file));
    if (!guard) { bad.push(`${it.href}: no requireAdminPage({ permission }) / requireTeamPage`); continue; }
    if (guard !== it.permission) bad.push(`${it.href}: nav ${it.permission} ≠ page ${guard}`);
  }
  assert(bad.length === 0, bad.join('; '));
  return `${allLeaves(NAV.ADMIN_NAV).length} links checked against their pages`;
});

test('AB-02 role-aware + flag-aware visibility', () => {
  const staff = allLeaves(NAV.visibleNav(STAFF, ALL_ON));
  assert(staff.every((l) => STAFF(l.permission)), 'staff sees a link whose key the Staff preset lacks');
  // RBAC-FIX R-A: the same intent as "access === staff": every link the Staff preset sees opens a page staff could open before
  const widened = staff.filter((l) => beforeOf(l.href) !== 'staff').map((l) => `${l.href} (before: ${beforeOf(l.href)})`);
  assert(widened.length === 0, `staff sees a link to a page that was admin-only before R-A: ${widened.join(', ')}`);
  for (const h of ['/admin/students', '/admin/support/question-reports', '/admin/master-tree', '/admin/students/library-pro', '/admin/payments/premium', '/admin/payments', '/admin/system', '/admin/system/design', '/admin/exams/notes', '/admin/syllabus/intake'])
    assert(!staff.some((l) => l.href === h), `staff sees ${h}`);
  const items = (nav) => nav.flatMap((g) => g.items);
  const adminOff = NAV.visibleNav(OWNER, ALL_OFF); // RBAC-FIX R-A: the Owner sees every page, so only a flag can hide one
  // ADMIN-UX-16 (D1): Plans & payments + Premium access are Settings tabs, shown only while PAYMENTS is on
  const payTabs = (nav) => items(nav).flatMap((i) => i.tabs ?? []).filter((t) => t.href === '/admin/payments' || t.href === '/admin/payments/premium');
  assert(payTabs(adminOff).length === 0, 'Payments shown while PAYMENTS_ENABLED is off');
  assert(payTabs(NAV.visibleNav(OWNER, ALL_ON)).length === 2 && payTabs(NAV.visibleNav(OWNER, ALL_ON)).every((t) => t.label === 'Plans & payments' || t.label === 'Premium access'), 'Payments hidden while on');
  // RBAC-FIX R-A: payments.view is owner-only, so the Admin and Staff presets never see the Payments tabs
  assert(payTabs(NAV.visibleNav(ADMIN, ALL_ON)).length === 0 && payTabs(NAV.visibleNav(STAFF, ALL_ON)).length === 0, 'a preset sees the owner-only Payments tabs');
  for (const h of ['/admin/support', '/admin/adaptive', '/admin/live-tests', '/admin/achievements']) assert(!allLeaves(adminOff).some((l) => l.href === h), `${h} shown while its flag is off`);
  for (const g of [...adminOff, ...NAV.visibleNav(ADMIN, ALL_OFF), ...NAV.visibleNav(STAFF, ALL_OFF)]) assert(g.items.length > 0, `empty group ${g.id}`);
  // ADMIN-IA-1 (owner rulings 2026-10-29) + ADMIN-UX-16 (#153): Dashboard · Exams · Content · Tests · Students · (foot) Settings · Coming later
  assert(JSON.stringify(NAV.ADMIN_NAV.map((g) => g.id)) === '["today","exams","content","tests","students","settings","dormant"]', 'IA groups');
  assert(JSON.stringify(NAV.ADMIN_NAV.find((g) => g.id === 'content').items.map((i) => i.label)) === '["Lessons","Questions","Current affairs","Master tree"]', 'CONTENT items');
  const q = items(NAV.ADMIN_NAV).find((i) => i.label === 'Questions');
  assert(q && STAFF(q.permission) && ADMIN(q.permission) && q.badge === 'inReview' && q.tabs.some((t) => t.label === 'Review' && t.href === '/admin/questions/review' && t.permission === 'questions.review' && STAFF(t.permission) && ADMIN(t.permission)),'Focus review: the Review tab of Questions (staff + admin), count badge on Questions');
  // an item whose first tab is admin-only links a staff user to the first tab they may open
  // (ADMIN-UX-16 D1 → RBAC-RB follow-up, owner 23 Dec 2026: Settings is a group of direct items — staff see Security (MFA) only)
  const sys = NAV.visibleNav(STAFF, ALL_ON).find((g) => g.id === 'settings');
  assert(sys && sys.label === 'Settings' && JSON.stringify(sys.items.map((i) => [i.label, i.href])) === '[["Security (MFA)","/admin/mfa"]]', 'staff: Settings = Security (MFA) only');
  assert(!items(NAV.visibleNav(STAFF, ALL_ON)).some((i) => i.label === 'System'), 'no separate System item');
  const sup = items(NAV.visibleNav(STAFF, ALL_OFF)).find((i) => i.label === 'Reports & support');
  assert(sup && sup.href === '/admin/support/flags', 'tickets off: Reports & support opens on Community flags');
  assert(!items(NAV.visibleNav(STAFF, ALL_ON)).some((i) => i.label === 'Students'), 'staff: no Students item (both tabs admin-only)');
  assert(NAV.ADMIN_NAV.find((g) => g.id === 'dormant').collapsed === true && NAV.ADMIN_NAV.find((g) => g.id === 'dormant').items.some((i) => i.label === 'Institutes'), 'dormant group collapsed, Institutes inside (Q-I)');
  assert(NAV.ADMIN_NAV.find((g) => g.id === 'dormant').label === 'Coming later' && NAV.ADMIN_NAV.find((g) => g.id === 'dormant').placement === 'bottom', 'dormant group = "Coming later", at the foot');
});

test('AB-03 exactly one active link', () => {
  const nav = NAV.visibleNav(OWNER, ALL_ON); // RBAC-FIX R-A: the Owner sees every tab (was role admin, who saw Free & Pro)
  const cases = [['/admin', '/admin'], ['/admin/questions/drafts', '/admin/questions'], ['/admin/questions', '/admin/questions'], ['/admin/syllabus/abc', '/admin/syllabus'], ['/admin/syllabus/intake/x', '/admin/syllabus'], ['/admin/lessons/legacy', '/admin/lessons'], ['/admin/mock-tests-management', null], ['/admin/mock-tests/patterns', '/admin/mock-tests'], ['/admin/live-tests/x/results', '/admin/live-tests'], ['/admin/questions/review', '/admin/questions'], ['/admin/system/design', '/admin/system/design'], ['/admin/system', '/admin/system'], ['/admin/mfa', '/admin/mfa'], ['/admin/team', '/admin/team'], ['/admin/payments/premium', '/admin/access']];
  for (const [p, want] of cases) assert(NAV.activeHref(p, nav) === want, `${p} → ${NAV.activeHref(p, nav)} (want ${want})`);
  assert(NAV.pageContext('/admin/support/question-reports', nav).title === 'Question reports' && NAV.pageContext('/nowhere', nav).title === 'Admin', 'header title');
});

test('AB-04 layout: guard unchanged + first, one <main>, skip link, never-glass, no e-mail / fake role', () => {
  const l = code(read('app/(site)/admin/layout.tsx'));
  const body = l.slice(l.indexOf('export default async function AdminLayout('));
  // RBAC-FIX R-A: the layout's guard is requireTeamPage (any team member; was requireAdminPage allowStaff), still first
  assert(/const ctx = await requireTeamPage\(\{ path: "\/admin" \}\);/.test(body) && body.indexOf('await requireTeamPage') === body.indexOf('await '), 'guard first (requireTeamPage)');
  assert(!/<main\b/.test(l) && /id="admin-content"/.test(l) && /href="#admin-content"/.test(l), 'one <main> (root shell); admin skip link');
  assert(/data-no-glass=""/.test(l) && !/userEmail|@couragelibrary/.test(l), 'never-glass; no e-mail');
  const h = code(read('components/admin/admin-top-header.tsx'));
  // RBAC-FIX R-A: the real role = viewer.label ("Owner" or the role names, from the guard's answer); no hard-coded role
  const vw = code(read('lib/admin/viewer.ts'));
  assert(!/Super Admin|Live Sync|PROD|userEmail|Bell/.test(h) && /<AccountMenu label=\{viewer\.label\}/.test(h) && /data-badge="">\s*\{label\}\s*<\/span>/.test(h) && !/"(Admin|Staff)"/.test(h) && /label: ctx\.isOwner \? "Owner" : ctx\.roleNames\.join\(", "\)/.test(vw), 'header: real role, no decoration');
  const s = code(read('components/admin/admin-sidebar.tsx'));
  // ADMIN-UX-16: ONE <aside> (full or narrow) + the drawer — each is its own scroller, never clipped
  assert(!/overflow-hidden/.test(s) && /<aside\s+data-admin-sidebar=""[^>]*className="[^"]*\boverflow-y-auto\b/.test(s) && /className="[^"]*\boverflow-y-auto\b[^"]*" data-admin-drawer-scroll=""/.test(s), 'sidebar scrolls, never clipped');
  assert(!/href="\/admin\/[a-z]/.test(s), 'sidebar has no hard-coded section links (nav.ts only; the brand links to Today)');
});

test('AB-05 search: guard first; role rules per group; escaped LIKE; minimal fields', () => {
  const a = code(read('app/(site)/admin/search/actions.ts'));
  const fn = a.slice(a.indexOf('export async function adminSearchAction('));
  assert(/const auth = await guardAdminAction\(\{ permission: "team\.dashboard" \}\);\s*\n\s*if \(!auth\.ok\) return auth;/.test(fn) && fn.indexOf('guardAdminAction') < fn.indexOf('createAdminServerSupabaseClient'), 'guard first');
  // RBAC-FIX R-A: each group by the key of the page its results open (questions / students / support), never a role name
  assert(/searchableGroups\(\{ questions: auth\.can\("questions\.view"\), users: auth\.can\("students\.view_basic"\), tickets: auth\.can\("tickets\.view"\) \}, isSupportTicketsEnabled\(\)\)/.test(fn), 'groups from permissions + flag');
  assert(NAV.routePermission('/admin/questions') === 'questions.view' && NAV.routePermission('/admin/students') === 'students.view_basic' && NAV.routePermission('/admin/support') === 'tickets.view', 'search group keys = the keys of the pages they open');
  const gv = (can) => ({ questions: can('questions.view'), users: can('students.view_basic'), tickets: can('tickets.view') });
  assert(JSON.stringify(SEARCH.searchableGroups(gv(STAFF), true)) === '["Questions","Tickets"]' && JSON.stringify(SEARCH.searchableGroups(gv(ADMIN), false)) === '["Questions","Users"]' && JSON.stringify(SEARCH.searchableGroups({ questions: true, users: false, tickets: false }, true)) === '["Questions"]', 'users not for the Staff preset; tickets only while on and with tickets.view');
  assert(SEARCH.likePattern('50%_a\\b') === '%50\\%\\_a\\\\b%' && SEARCH.normalizeQuery(' a ') === null && SEARCH.normalizeQuery('ab') === 'ab' && SEARCH.normalizeQuery('x'.repeat(121)) === null, 'escaping + bounds');
  assert(SEARCH.snippet('<b>Find</b> $x$ **now**') === 'Find x now', 'snippet');
  const pushes = [...fn.matchAll(/results\.push\(\{(.*)\}\);?\s*$/gm)].map((m) => m[1]);
  assert(pushes.length >= 3 && pushes.every((p) => !/actor_email|message|staff_reply|phone|full_name/.test(p)), 'result fields');
  const c = read('components/admin/admin-search.tsx');
  assert(/^"use client";/.test(c) && !/createAdmin|users-directory"|SERVICE_ROLE/.test(c) && /adminSearchAction/.test(c), 'client imports only the action');
});

test('AB-06 admin home (ADMIN-UX-15 Dashboard, was Today v2): guard first, server-only read model, admin-only items, no e-mails, honest failures', () => {
  const p = code(read('app/(site)/admin/page.tsx'));
  const body = p.slice(p.indexOf('export default async function AdminDashboardPage('));
  assert(body.length > 100 && body.indexOf('await requireAdminPage({ permission: "team.dashboard", path: "/admin" })') > 0 && body.indexOf('await requireAdminPage') === body.indexOf('await '), 'guard first');
  const t = read('lib/admin/dashboard.ts');
  assert(/^import "server-only";/.test(t) && /createAdminServerSupabaseClient\(\)/.test(t), 'server-only, service role');
  const tc = code(t);
  // ADMIN-UX-15 after ADMIN-UX-13: tickets / reports / flags come from UX-13's loadWaitingCounts(isAdmin) (reports: null for
  // staff inside it), AND the reports row exists only for an admin — two locks, staff never get the number
  // RBAC-FIX R-A: "admin only" = the key of the page the row opens, which the Staff preset lacks
  assert(!STAFF('question_reports.manage') && !STAFF('pro.grant') && !STAFF('analytics.view') && !ADMIN('payments.view'), 'the Staff preset holds an admin-only dashboard key / the Admin preset holds payments.view');
  assert(/const isAdmin = can\("question_reports\.manage"\);/.test(tc) && /loadWaitingCounts\(isAdmin\)/.test(tc) && /if \(isAdmin\) items\.push\(\{ key: "reports"/.test(tc), 'question reports: admin only');
  assert(/can\("pro\.grant"\)\s*\? count\(\s*"user_entitlements",\s*\(\) => sb\.from\("user_entitlements"\)\.select\("id", head\)\.eq\("source", "LIBRARY"\)/.test(tc), 'Library Pro: admin only');
  // the admin block (KPIs, ₹, chart, recent activity) is read only for an admin — staff never receive it
  assert(/const view = \{ stats: ctx\.can\("analytics\.view"\), money: ctx\.can\("payments\.view"\), coverage: ctx\.can\("system\.view"\) \};/.test(p) && /view\.stats \? getAdminBlock\(period\) : Promise\.resolve\(null\)/.test(p) && (p.match(/getAdminBlock\(/g) || []).length === 1, 'recent activity / admin block: admin only (analytics.view)');
  assert(/paidThisMonth: view\.money \? adminBlock\.paidThisMonth : null/.test(p), 'the ₹ figure only with payments.view (Owner)');
  assert((tc.match(/recentActivity\(sb\)/g) || []).length === 1 && tc.indexOf('recentActivity(sb)') > tc.indexOf('async function adminUncached('), 'recent activity only inside the admin block');
  assert(/let q = sb\.from\("admin_audit_logs"\)\.select\("action_type, actor_id, created_at"\);/.test(tc), 'recent: no actor e-mail / values selected');
  assert(/if \(input\.flags\.SUPPORT && can\("tickets\.view"\)\) items\.push\(\{ key: "tickets"/.test(tc), 'tickets only while support is on');
  // QA-FIXTURE-EXCLUSION (2026-10-31) + ADMIN-UX-15 (+ ADMIN-UX-13's test-account rule): the ONLY allowed mentions are two server-side WHERE filters on the
  // audit read (QA identities, gate actors) and the QA classification of an account (never stored, returned or shown)
  const ALLOWED = ['q = q.not("actor_email", "like", `%${d}`)', '.not("actor_email", "like", "gate:%")', 'test: isTestAccount(u.email)'];
  for (const a of ALLOWED) assert(tc.split(a).length - 1 === 1, `the allowed form appears exactly once: ${a}`);
  const noEmail = (src) => !/actor_email|old_value|new_value|\bemail\b/.test(ALLOWED.reduce((s, a) => s.split(a).join(''), src));
  assert(noEmail(tc), 'no e-mails / values read');
  assert(!noEmail('.select("action_type, actor_email")' + ALLOWED[0]) && !noEmail(ALLOWED[0] + '.or("actor_email.eq.x")') && !noEmail(ALLOWED[2] + ', email: u.email'), 'negative control: reading an e-mail beside the allowed forms was not caught');
  const v = code(read('app/(site)/admin/_dashboard/dashboard-view.tsx'));
  assert(/export const NA = "Not available";/.test(read('app/(site)/admin/_dashboard/dashboard-view.tsx')) && /value === null \? NA/.test(v) && /return null;\s*\}\s*return n \?\? 0;/.test(t), 'failed read → null → Not available');
  assert(!/write.?failure|nightly/i.test(p + v) && !/key: "(write|nightly)/.test(tc), 'Q5: no write-failure / nightly cards');
  // owner design #152: Today's mission card, its focus / import primary, the F shortcut and the queue cards are gone
  assert(!/data-today-|mission-gradient|FocusShortcut|IMPORT_HREF|Import questions|Start focus session|Start reviewing/.test(p + v), "Today's mission card / primary / queue cards are still on the admin home");
  // ADMIN-UX-8 (design 143): the first name moved into the avatar menu, which lives in the header file — same rule, never weaker:
  // the name is still shown (in the menu), the avatar still shows the initial, and the header + menu file has no e-mail
  const h = code(read('components/admin/admin-top-header.tsx'));
  const menu = h.slice(h.indexOf('role="menu"'));
  assert(h.includes('role="menu"') && /\{firstName && <span[^>]*>\{firstName\}<\/span>\}/.test(menu) && /data-admin-avatar=""[\s\S]*\{initial\}/.test(h) && !/email/i.test(h), 'header: first name (avatar menu) + initial avatar, never the e-mail');
});

test('AB-07 deep links accept only known values, after the guard', () => {
  // ADMIN-UX-11: the drafts page (its ?status= whitelist) is retired → Questions › Review, which reads NO URL parameter
  // (nothing to whitelist: stricter than a whitelist). /admin/questions/drafts now redirects.
  const rv = code(read('app/(site)/admin/questions/review/page.tsx'));
  // BULK-IMPORTER-2 (decision 157): Review reads ONE parameter, ?batch=, AFTER the guard and only through parseBatchParam
  // (well-formed ids only, at most 50; anything else is ignored) — a whitelist of form, like the deep links above
  const rvBody = rv.slice(rv.indexOf('export default async function QuestionsReviewPage('));
  const params = [...rv.matchAll(/\(await searchParams\)\.(\w+)/g)].map((m) => m[1]);
  assert(params.join() === 'batch' && /const batchIds = parseBatchParam\(\(await searchParams\)\.batch\);/.test(rvBody) && rvBody.indexOf('await requireAdminPage(') < rvBody.indexOf('await searchParams') && !/params\b(?!\.)/.test(rv.replace(/searchParams/g, '')) && !fs.existsSync(path.join(ROOT, 'app/(site)/admin/questions/drafts/page.tsx')), 'questions/review reads a URL parameter other than batch / before the guard / unchecked; or the drafts page is back');
  const { parseBatchParam } = require(path.join(ROOT, 'lib/admin/bulk-check.ts'));
  const okId = '00000000-0000-4000-8000-000000000001';
  assert(parseBatchParam(`${okId},../x,'; drop,${okId}`).join() === okId && parseBatchParam([...Array(51)].map((_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`).join(',')).length === 50, '?batch= accepts more than well-formed ids / more than 50');
  for (const [file, marker] of [['app/(site)/admin/current-affairs/page.tsx', 'CA_STATUSES.includes('], ['app/(site)/admin/support/question-reports/page.tsx', 'REPORT_STATUSES.includes('], ['app/(site)/admin/support/page.tsx', 'Object.keys(TICKET_STATUSES).includes(']]) {
    const s = code(read(file));
    assert(s.includes(marker), `${file}: whitelist`);
    const body = s.slice(s.indexOf('export default async function'));
    assert(body.indexOf('await requireAdminPage') >= 0 && body.indexOf('await requireAdminPage') < body.indexOf('await searchParams'), `${file}: guard before params`);
  }
});

test('AB-08 status chips: six kinds, text always', () => {
  const k = STATUS.chipKind;
  assert(k('DRAFT') === 'draft' && k('IN_REVIEW') === 'review' && k('CHANGES_REQUESTED') === 'review' && k('APPROVED') === 'approved' && k('COMPILED') === 'approved' && k('PUBLISHED') === 'published' && k('REJECTED') === 'rejected' && k('ARCHIVED') === 'archived' && k('SUPERSEDED') === 'archived', 'mapping');
  assert(k('LIVE') !== 'rejected' && STATUS.chipLabel('COMPILED') === 'Ready to publish' && STATUS.chipLabel('IN_REVIEW') === 'In review', 'labels; LIVE is not red');
  assert(Object.keys(STATUS.CHIP_CLASSES).length === 6, 'six kinds');
  assert(/\{chipLabel\(status\)\}/.test(read('components/admin/status-chip.tsx')), 'text rendered');
});

test('AB-09 a11y (static): current page, expandable groups, combobox, focus, targets, states', () => {
  const s = code(read('components/admin/admin-sidebar.tsx'));
  // ADMIN-IA-1: flat sidebar (one expandable control: the dormant group); section tabs are links with aria-current
  assert(/aria-current=\{on \? "page" : undefined\}/.test(s) && (s.match(/aria-expanded=/g) || []).length >= 1 && !/<div[^>]*onClick/.test(s.replace(/<dialog[\s\S]*?>/, '')), 'sidebar semantics');
  const bar = code(read('components/admin/admin-section-bar.tsx'));
  // ADMIN-UX-2 fixes (decision 134): the breadcrumb moved to the top bar (one path per page)
  const top = code(read('components/admin/admin-top-header.tsx'));
  // decision 136: route tabs are the shared pill tabs (links, aria-current, 48 px — PILL-TABS-48)
  const pills = code(read('components/admin/pill-tabs.tsx'));
  assert(/<PillRouteTabs /.test(bar) && /aria-current=\{on \? "page" : undefined\}/.test(pills) && /min-h-12/.test(pills) && /<nav aria-label="Breadcrumb"/.test(top) && /min-h-10/.test(bar) && !/<div[^>]*onClick/.test(bar), 'section bar semantics');
  assert(/<dialog/.test(s) && /showModal\(\)/.test(s) && /aria-label="Open admin menu"/.test(s), 'phone drawer is a modal dialog');
  assert(!/min-h-[5-8]\b|\bh-6\b|\bh-7\b|text-\[1[01]px\]|text-\[9px\]/.test(s + read('components/admin/admin-top-header.tsx') + read('components/admin/admin-search.tsx')), 'no tiny targets / text');
  const c = read('components/admin/admin-search.tsx');
  assert(/role="combobox"/.test(c) && /role="listbox"/.test(c) && /role="option"/.test(c) && /aria-activedescendant/.test(c) && /aria-live="polite"/.test(c), 'combobox pattern');
  // ADMIN-UX-16: the white sidebar uses the design-system ring on every row (brand, links, Coming later, Collapse)
  assert(/focus-ring/.test(c) && /const ROW = "cl-nav-row cl-nav-fit focus-ring /.test(s) && (s.match(/cn\(\s*ROW,/g) || []).length >= 3 && /className="cl-nav-row focus-ring /.test(s) && !/focus-ring-on-dark/.test(s), 'focus rings');
  assert(fs.existsSync(path.join(ROOT, 'app/(site)/admin/loading.tsx')) && fs.existsSync(path.join(ROOT, 'app/(site)/admin/error.tsx')), 'loading + error states');
});

test('AB-10 SEC-1C L-04 (a): staff on an admin-only route → the site 404 from the LAYOUT, before any admin shell', () => {
  // RBAC-FIX R-A: the single source (ROUTE_PERMISSIONS) equals every admin page with the key its guard names (was
  // ADMIN_ONLY_ROUTES = the pages without allowStaff). /admin itself is a team page (layout requireTeamPage + its own
  // team.dashboard guard), so it is not listed (a "/admin" entry would match every unlisted route).
  const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : e.name === 'page.tsx' ? [`${d}/page.tsx`] : []));
  const pages = walk('app/(site)/admin').map((f) => ['/' + f.replace(/^app\/(?:\([^/]+\)\/)?/, '').replace(/\/page\.tsx$/, ''), f]);
  const noKey = pages.filter(([, f]) => !pageKey(read(f))).map(([r]) => r);
  assert(noKey.length === 0, `admin pages whose guard names no permission: ${noKey.join(', ')}`);
  const want = pages.filter(([r]) => r !== '/admin').map(([r, f]) => `${r}=${pageKey(read(f))}`).sort();
  const listed = NAV.ROUTE_PERMISSIONS.map(([r, k]) => `${r}=${k}`).sort();
  assert(JSON.stringify(listed) === JSON.stringify(want), `ROUTE_PERMISSIONS ≠ the admin pages' guards: missing ${want.filter((x) => !listed.includes(x)).join(', ') || '-'}; extra ${listed.filter((x) => !want.includes(x)).join(', ') || '-'}`);
  // the original intent: staff on a route that was admin-only (before R-A) → 404. The Staff preset lacks the key the
  // layout resolves for every such page (checked through routePermission, the layout's own lookup)
  const wasAdmin = pages.filter(([, f]) => (BASELINE.find((c) => c.f === f) || {}).before === 'admin');
  assert(wasAdmin.length >= 25, `only ${wasAdmin.length} admin-only pages in the baseline`);
  const opened = wasAdmin.map(([r]) => r.replace(/\[[^\]]+\]/g, 'x1')).filter((p) => { const k = NAV.routePermission(p); return !k || STAFF(k); });
  assert(opened.length === 0, `the layout lets the Staff preset through on a route that was admin-only: ${opened.join(', ')}`);
  const f = (p) => { const k = NAV.routePermission(p); return Boolean(k && !STAFF(k)); }; // was isAdminOnlyPath (staff 404)
  for (const [p, want] of [['/admin/students', true], ['/admin/students/', true], ['/admin/students/x', true], ['/admin/system', true], ['/admin/settingsx', false], ['/admin/live-tests', false], ['/admin/live-tests/abc', false], ['/admin/live-tests/abc/results', true], ['/admin/live-tests/intelligence', true], ['/admin', false], ['/admin/questions/review', false], [null, false], ['', false]]) assert(f(p) === want, `staff 404 on ${p} = ${f(p)} (routePermission ${NAV.routePermission(p)})`);
  // layout: the guard stays the first await; the permission check comes right after it, before any data read / shell
  const l = code(read('app/(site)/admin/layout.tsx'));
  const body = l.slice(l.indexOf('export default async function AdminLayout('));
  const iGuard = body.indexOf('await requireTeamPage');
  const iNeed = body.indexOf('const need = routePermission((await headers()).get(PATHNAME_HEADER));');
  const iCheck = body.indexOf('if (need && !ctx.can(need)) notFound();');
  assert(iGuard >= 0 && iGuard === body.indexOf('await ') && iNeed > iGuard && iCheck > iNeed && iCheck < body.indexOf('getSidebarCounts(') && iCheck < body.indexOf('visibleNav(') && iCheck < body.indexOf('return ('), 'layout: guard first, then the permission 404, then data / shell');
  // middleware: always overwrites the header on the forwarded request; still no role decision (S-06)
  const m = code(read('lib/supabase/middleware.ts'));
  assert(/headers\.set\(PATHNAME_HEADER, request\.nextUrl\.pathname\);/.test(m) && (m.match(/forward\(\)/g) || []).length >= 2 && !/NextResponse\.next\(\{\s*request,?\s*\}\)/.test(m), 'header always overwritten on every forwarded request');
  assert(!/app_metadata|resolveRole|role\s*===/.test(m), 'middleware makes no role decision');
  assert(!/role|session|user/i.test(code(read('lib/http/pathname-header.ts'))), 'the header carries the pathname only');
  return `${listed.length} routes with their keys; ${wasAdmin.length} pre-R-A admin-only routes refused to the Staff preset`;
});

console.log(`\nADMIN-UX-1 phase B: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
