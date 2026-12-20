#!/usr/bin/env node
/**
 * ADMIN-UX-8 (owner design 143) — offline gate: admin top bar + search panel + avatar menu + page crumb label. UI only.
 *   U8-01 top bar: the right side is EXACTLY the search button + the avatar button (no "Student site", role tag or name
 *         in the bar itself); 64 px; one <header>, one path
 *   U8-02 avatar menu: name + role tag (from the session), "View student site" (<Link href="/">), divider, Sign out (the
 *         existing logoutAction as the form action); NO account / security / MFA / shortcuts item; accessible menu
 *   U8-03 Recent: this browser only, max 5, never a Users-scope search / a user result / an e-mail, cleared on sign out,
 *         every storage access guarded (a throwing storage never breaks the panel)
 *   U8-04 role: Pages = the role-filtered nav (staff never sees an admin-only page); staff has no Users chip; tickets
 *         only while support is on (RBAC-FIX R-A: "staff" / "admin" = the Staff / Admin preset viewers, by permission)
 *   U8-05 keyboard: Ctrl/Cmd+K opens, Esc closes (native dialog cancel), ↑ ↓ move, Enter opens; combobox + listbox
 *   U8-06 crumb label: replaces ONLY the last part's text (same href, same length); tied to its pathname (another page
 *         never shows it); no label = today's path; one Breadcrumb nav, none in pages
 *   U8-07 no <header> in the panel or the menu (the signed-in smoke counts exactly one visible header)
 *   U8-08 scope counts "6+" at the server's cap; All view 3 per group + "+N more"; match highlighting
 *   U8-09 HARD STOP pins: the search server code (actions.ts, search-core.ts) is byte-identical to before ADMIN-UX-8
 *         (RBAC-FIX R-A re-pinned both: the guard names its permission, groups by permission);
 *         the new client code imports no student-site module; only the admin layout renders the bar
 *   U8-10 negative controls: every rule above fires on a broken variant
 * Run: node scripts/test_admin_ux8.cjs
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');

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
const compile = (src, filename) => ts.transpileModule(src, { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
require.extensions['.ts'] = (module, filename) => module._compile(compile(fs.readFileSync(filename, 'utf8'), filename), filename);
/** Loads a .ts module from a (possibly mutated) source string, resolving its relative imports from its real place. */
function loadTs(rel, src = read(rel)) {
  const filename = path.join(ROOT, rel);
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(compile(src, filename), filename);
  return m.exports;
}

const HEADER = 'components/admin/admin-top-header.tsx';
const SEARCH = 'components/admin/admin-search.tsx';
const CRUMB = 'components/admin/admin-crumb-label.tsx';
const UI = 'lib/admin/search-ui.ts';
const STORE = 'lib/admin/crumb-label.ts';
const LAYOUT = 'app/(site)/admin/layout.tsx';
const NAV = loadTs('lib/admin/nav.ts');
// RBAC-FIX R-A: viewers come from the presets — lib/admin/viewer.ts presetViewer (imports "@/lib/auth/permissions": the
// alias is resolved as the app does)
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return resolveFilename.call(this, request.startsWith('@/') ? path.join(ROOT, `${request.slice(2)}.ts`) : request, ...rest);
};
const VIEWER = loadTs('lib/admin/viewer.ts');
const STAFF = VIEWER.presetViewer('staff');
const ADMIN = VIEWER.presetViewer('admin');
const ALL_ON = { ADAPTIVE: true, LIVE_TESTS: true, SUPPORT: true, PAYMENTS: true };
const SRC = { header: read(HEADER), search: read(SEARCH), crumb: read(CRUMB), ui: read(UI), store: read(STORE), layout: read(LAYOUT) };

/** The JSX of the AdminTopHeader function only (the bar), and of the AccountMenu function only (the menu). */
const barOf = (h) => code(h).slice(code(h).indexOf('export function AdminTopHeader('), code(h).indexOf('function AccountMenu('));
const menuOf = (h) => code(h).slice(code(h).indexOf('function AccountMenu('));

// ------------------------------------------------------------------ rules (each takes the sources, so NCs can mutate)
function ruleBar(h) {
  const bar = barOf(h);
  assert(bar && menuOf(h), 'AdminTopHeader + AccountMenu not found');
  const right = (bar.match(/<div [^>]*data-admin-bar-right="">([\s\S]*?)<\/div>/) || [])[1];
  assert(right !== undefined, 'no right side (data-admin-bar-right)');
  const kids = right.trim().split(/\s*\n\s*/).filter(Boolean);
  assert(kids.length === 2 && /^<AdminSearch\b[^>]*\/>$/.test(kids[0]) && /^<AccountMenu\b[^>]*\/>$/.test(kids[1]), `right side is not exactly search + avatar: ${kids.join(' | ')}`);
  assert(!/Student site|<Link href="\/"|>\s*\{firstName\}|"Admin" : "Staff"|data-admin-role/.test(bar), 'the bar itself shows the student-site link, the name or the role tag');
  assert(/<header data-admin-header="" className="[^"]*\bh-16\b/.test(bar), 'the bar is 64 px (h-16)');
  assert((code(h).match(/<header\b/g) || []).length === 1, 'exactly one <header> in the header file');
  assert((code(h).match(/aria-label="Breadcrumb"/g) || []).length === 1, 'exactly one path');
  return 'right = search + avatar';
}

function ruleMenu(h) {
  const m = menuOf(h);
  const menu = m.slice(m.indexOf('role="menu"'));
  assert(m.includes('role="menu"') && /aria-haspopup="menu"/.test(m) && /aria-expanded=\{open\}/.test(m), 'menu button pattern');
  assert(/\{firstName && <span[^>]*>\{firstName\}<\/span>\}/.test(menu) && /data-badge="">\s*\{label\}\s*<\/span>/.test(menu) && /function AccountMenu\(\{ label, firstName, pathname \}/.test(m) && /<AccountMenu label=\{viewer\.label\}/.test(code(h)), 'name + square role tag in the menu (RBAC-FIX R-A: viewer.label from the session)');
  const items = [...menu.matchAll(/role="menuitem"/g)].length;
  assert(items === 2, `exactly 2 menu items (student site, sign out), found ${items}`);
  assert(/<Link href="\/" role="menuitem"[\s\S]{0,200}?>\s*View student site/.test(menu), '"View student site" is a <Link href="/"> menu item');
  assert(/role="separator"/.test(menu), 'divider');
  assert(/<form action=\{logoutAction\} onSubmit=\{\(\) => clearRecent\(\)\}[^>]*>\s*<button type="submit" role="menuitem"[^>]*>[\s\S]*?Sign out/.test(menu), 'Sign out = the existing logoutAction form, clearing Recent first');
  assert(/import \{ logoutAction \} from "@\/app\/\(site\)\/auth\/actions";/.test(h), 'the existing sign-out action');
  assert(!/\/admin\/mfa|account &|security|shortcut|settings/i.test(menu.replace(/aria-label="Account"/, '')), 'no account / security / MFA / shortcuts item');
  assert(/e\.key === "Escape"/.test(m) && /e\.key === "ArrowDown"/.test(m) && /e\.key === "ArrowUp"/.test(m) && /btnRef\.current\?\.focus\(\)/.test(m) && /pointerdown/.test(m), 'menu keys: arrows, Esc returns focus, outside click closes');
  assert(!/email/i.test(code(h)), 'no e-mail in the header / menu file');
  return '2 items + name + role tag';
}

function ruleRecent(ui, search, header) {
  const U = loadTs(UI, ui);
  const mem = () => {
    const s = new Map();
    return { getItem: (k) => (s.has(k) ? s.get(k) : null), setItem: (k, v) => s.set(k, String(v)), removeItem: (k) => s.delete(k), _s: s };
  };
  let st = mem();
  U.addRecent('cgl tier', 'All', 'Pages', st);
  U.addRecent('rahul', 'Users', null, st);
  U.addRecent('rahul', 'All', 'Users', st);
  U.addRecent('a@b.test', 'All', null, st);
  U.addRecent('a@b.test', 'Questions', 'Questions', st);
  U.addRecent('x', 'All', 'Pages', st);
  let r = U.loadRecent(st);
  assert(r.length === 1 && r[0].q === 'cgl tier', `Recent kept a Users search / user result / e-mail / 1-letter query: ${JSON.stringify(r)}`);
  for (const q of ['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'Q6']) U.addRecent(q, 'Questions', 'Questions', st);
  r = U.loadRecent(st);
  assert(r.length === 5 && r[0].q === 'Q6' && !r.some((x) => x.q === 'q6'), `max 5, newest first, no duplicates: ${JSON.stringify(r)}`);
  // a Users entry planted in storage (older code, another tab) is never shown
  st = mem();
  st.setItem(U.RECENT_KEY, JSON.stringify([{ q: 'rahul', scope: 'Users' }, { q: 'a@b.test', scope: 'All' }, { q: 'ok one', scope: 'Tickets' }, 7, null]));
  r = U.loadRecent(st);
  assert(r.length === 1 && r[0].q === 'ok one', `planted Users / e-mail entries are shown: ${JSON.stringify(r)}`);
  U.clearRecent(st);
  assert(!st._s.has(U.RECENT_KEY) && U.loadRecent(st).length === 0, 'clearRecent removes Recent');
  // storage that throws: never breaks the panel
  const bad = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('blocked'); } };
  assert(Array.isArray(U.loadRecent(bad)) && Array.isArray(U.addRecent('abc', 'All', null, bad)) && (U.clearRecent(bad), true), 'a throwing storage throws');
  st = mem();
  st.setItem(U.RECENT_KEY, '{not json');
  assert(U.loadRecent(st).length === 0, 'broken JSON');
  assert(/localStorage/.test(ui) && !/sessionStorage|document\.cookie|fetch\(/.test(code(ui)), 'this browser only (localStorage), never sent anywhere');
  assert(/addRecent\(q, scope, o\.result\.group\)/.test(code(search)) && /setRecent\(loadRecent\(\)\)/.test(code(search)), 'the panel stores via addRecent (with the opened group) and reads via loadRecent');
  assert(/onSubmit=\{\(\) => clearRecent\(\)\}/.test(code(header)), 'sign out clears Recent');
  return 'Users / e-mail never stored; max 5; cleared on sign out';
}

function ruleRole(ui, search, layout) {
  const U = loadTs(UI, ui);
  const staffNav = NAV.visibleNav(STAFF.can, ALL_ON);
  const adminNav = NAV.visibleNav(ADMIN.can, ALL_ON);
  const staffPages = U.pageResults(NAV.searchEntries(staffNav), 'a').concat(U.goToPages(NAV.searchEntries(staffNav)));
  // was isAdminOnlyPath: a page whose key (routePermission, the layout's lookup) the Staff preset lacks
  const leak = staffPages.filter((p) => { const k = NAV.routePermission(p.href.split(/[?#]/)[0]); return k && !STAFF.can(k); });
  assert(staffPages.length > 0 && leak.length === 0, `staff Pages list an admin-only page: ${leak.map((p) => p.href).join(', ')}`);
  assert(U.pageResults(NAV.searchEntries(adminNav), 'coverage').some((p) => p.href === '/admin/coverage'), 'admin Pages find an admin page (control)');
  // a page action of the nav (whichever exists: the nav is UX-16's / other lanes' to change) is found inside Pages
  const act = NAV.searchEntries(adminNav).find((e) => e.kind === 'action');
  assert(act && U.pageResults(NAV.searchEntries(adminNav), act.label).some((p) => p.group === 'Actions' && p.href === act.href) && U.inScope(U.pageResults(NAV.searchEntries(adminNav), act.label), 'Pages', U.scopesFor(ADMIN.viewer.searchUsers, true)).length > 0, `page actions are inside Pages (${act ? act.label : 'no action in the nav'})`);
  const sU = STAFF.viewer.searchUsers;
  const aU = ADMIN.viewer.searchUsers;
  // RBAC-FIX R-A: the Users chip = students.view_basic, the key of the Students page the server search checks too
  assert(/searchUsers: ctx\.can\("students\.view_basic"\)/.test(code(read('lib/admin/viewer.ts'))) && NAV.routePermission('/admin/students') === 'students.view_basic', 'viewer.searchUsers is not the Students page key');
  assert(JSON.stringify(U.scopesFor(sU, true)) === '["All","Questions","Tickets","Pages"]', `staff chips: ${JSON.stringify(U.scopesFor(sU, true))}`);
  assert(JSON.stringify(U.scopesFor(aU, true)) === '["All","Questions","Users","Tickets","Pages"]' && JSON.stringify(U.scopesFor(aU, false)) === '["All","Questions","Users","Pages"]', 'admin chips; Tickets only while on');
  assert(!/users/i.test(U.placeholderFor(sU, true)) && /users/.test(U.placeholderFor(aU, true)) && !/tickets/.test(U.placeholderFor(aU, false)), 'placeholder follows the role and flag');
  assert(U.ticketsOnIn(NAV.visibleNav(STAFF.can, ALL_ON)) === true && U.ticketsOnIn(NAV.visibleNav(ADMIN.can, { ...ALL_ON, SUPPORT: false })) === false, 'tickets follow the SUPPORT flag of the nav');
  // a Users result can never show for staff, even if one arrived (the server sends none to staff)
  const fake = [{ group: 'Users', id: 'u', label: 'x', detail: null, href: '/admin/students' }];
  assert(U.inScope(fake, 'All', U.scopesFor(sU, true)).length === 0 && U.inScope(fake, 'Users', U.scopesFor(sU, true)).length === 0, 'staff could see a Users result');
  const s = code(search);
  assert(/const entries = useMemo\(\(\) => searchEntries\(nav\), \[nav\]\);/.test(s) && /const scopes = useMemo\(\(\) => scopesFor\(searchUsers, ticketsOn\)/.test(s), 'the panel uses the role-filtered nav + role');
  // RBAC-FIX R-A: the nav filtered by the guard's can(); the viewer (label, searchUsers) from the same guard answer
  assert(/const nav = visibleNav\(ctx\.can, flags\);/.test(code(layout)) && /const viewer = viewerOf\(ctx\);/.test(code(layout)) && /<AdminTopHeader nav=\{nav\} viewer=\{viewer\}/.test(code(layout)) && /<AdminSearch nav=\{nav\} searchUsers=\{viewer\.searchUsers\}/.test(code(read(HEADER))), 'the layout passes the role-filtered nav and the session role');
  return 'staff: no Users chip, no admin-only page';
}

function ruleKeys(search) {
  const s = code(search);
  assert(/\(e\.ctrlKey \|\| e\.metaKey\) && !e\.altKey && e\.key\.toLowerCase\(\) === "k"/.test(s) && /window\.addEventListener\("keydown", onKey\)/.test(s), 'Ctrl/Cmd+K');
  assert(/onCancel=\{\(e\) => \{\s*e\.preventDefault\(\);\s*close\(\);/.test(s) && /d\.showModal\(\)/.test(s) && /<dialog\b/.test(s) && /onClose=\{close\}/.test(s), 'Esc closes (native modal dialog cancel; a browser-side close keeps the state in step)');
  assert(/e\.key === "ArrowDown"/.test(s) && /e\.key === "ArrowUp"/.test(s) && /e\.key === "Enter"/.test(s), '↑ ↓ Enter');
  assert(/role="combobox"/.test(s) && /role="listbox"/.test(s) && /role="option"/.test(s) && /aria-activedescendant/.test(s) && /aria-live="polite"/.test(s), 'combobox pattern');
  assert(/triggerRef\.current\?\.focus\(\)/.test(s), 'focus returns to the button');
  assert(/text-\[16px\]/.test(s) && /aria-keyshortcuts="Control\+K Meta\+K"/.test(s) && />\s*Cancel\s*</.test(s), '16 px input, shortcut hint, phone Cancel');
  return 'Ctrl K · Esc · ↑ ↓ · Enter';
}

function ruleCrumb(store, header, crumb) {
  const S = loadTs(STORE, store);
  const path3 = [{ label: 'Exams', href: '/admin/exams' }, { label: 'Exams', href: '/admin/exams' }, { label: 'Cycles', href: '/admin/exams/cycles' }];
  const w = S.withCrumbLabel(path3, 'SSC CGL');
  assert(w.length === 3 && w[2].label === 'SSC CGL' && w[2].href === '/admin/exams/cycles' && w[0].label === 'Exams' && w[1].label === 'Exams' && w[0].href === '/admin/exams', `label replaces only the last part: ${JSON.stringify(w)}`);
  assert(S.withCrumbLabel(path3, null) === path3 && S.withCrumbLabel([], 'X').length === 0, 'no label = the path unchanged');
  S.setCrumbLabel('/admin/exams/1', '  SSC   CGL ');
  assert(S.crumbLabelFor(S.getCrumbLabelState(), '/admin/exams/1') === 'SSC CGL', 'label shown on its page');
  assert(S.crumbLabelFor(S.getCrumbLabelState(), '/admin/exams/2') === null, 'label leaks to the next page');
  S.clearCrumbLabel('/admin/other');
  assert(S.getCrumbLabelState() !== null, "another page's unmount cleared this page's label");
  S.clearCrumbLabel('/admin/exams/1');
  assert(S.getCrumbLabelState() === null && S.getServerCrumbLabelState() === null, 'cleared on unmount; server has none');
  assert(S.cleanCrumbLabel('x'.repeat(200)).length === S.MAX_CRUMB_LABEL && S.cleanCrumbLabel('  ') === null && S.cleanCrumbLabel(5) === null, 'label cleaned + bounded');
  const h = code(header);
  assert(/const crumbs = breadcrumbs\(pathname, nav\);/.test(h) && /const path = withCrumbLabel\(crumbs, crumbLabel\);/.test(h) && /crumbLabelFor\(useSyncExternalStore\(subscribeCrumbLabel, getCrumbLabelState, getServerCrumbLabelState\), pathname\)/.test(h), 'the bar reads the label for its pathname and applies it to the last part only');
  const c = code(crumb);
  assert(/return null;/.test(c) && /setCrumbLabel\(pathname, label\)/.test(c) && /return \(\) => clearCrumbLabel\(pathname\)/.test(c) && !/aria-label="Breadcrumb"|<nav|<ol/.test(c), 'AdminCrumbLabel renders nothing and clears on unmount');
  return 'last part only; never leaks';
}

function ruleNoHeader(search, header) {
  assert(!/<header\b/.test(code(search)), 'the search panel has a <header>');
  assert(!/<header\b/.test(menuOf(header)), 'the avatar menu has a <header>');
  return 'none';
}

function ruleCounts(ui) {
  const U = loadTs(UI, ui);
  const SC = loadTs('lib/admin/search-core.ts');
  const mk = (group, n) => Array.from({ length: n }, (_, i) => ({ group, id: `${group}${i}`, label: `${group} ${i}`, detail: null, href: '/admin' }));
  const scopes = U.scopesFor(true, true); // RBAC-FIX R-A: a viewer who may search users (was role admin)
  const res = [...mk('Pages', 2), ...mk('Actions', 2), ...mk('Questions', SC.PER_GROUP), ...mk('Users', 2), ...mk('Tickets', 1)];
  assert(U.countLabel(U.scopeCount(res, 'Questions', scopes)) === `${SC.PER_GROUP}+`, 'a full group reads "6+"');
  assert(U.countLabel(U.scopeCount(res, 'Users', scopes)) === '2' && U.countLabel(U.scopeCount(res, 'Pages', scopes)) === '4', 'exact below the cap; Pages = pages + actions');
  assert(U.countLabel(U.scopeCount(res, 'All', scopes)) === `${4 + SC.PER_GROUP + 2 + 1}+`, 'All = sum, "+" when a group is full');
  const all = U.sectionsFor(res, 'All', scopes);
  assert(all.map((s) => s.scope).join() === 'Pages,Questions,Users,Tickets' && all.every((s) => s.items.length <= U.ALL_VIEW_PER_GROUP), 'All: 3 per group');
  assert(all.find((s) => s.scope === 'Questions').more === SC.PER_GROUP - 3 && all.find((s) => s.scope === 'Pages').more === 1 && all.find((s) => s.scope === 'Users').more === 0, '"+N more"');
  const q = U.sectionsFor(res, 'Questions', scopes);
  assert(q.length === 1 && q[0].items.length === SC.PER_GROUP && q[0].more === 0, 'a scope shows all of its results');
  const p = U.highlightParts('Mock Tests › mock patterns', 'mock');
  assert(p.filter((x) => x.match).map((x) => x.text).join('|') === 'Mock|mock' && p.map((x) => x.text).join('') === 'Mock Tests › mock patterns', 'highlight every match, text intact');
  return '6+ · 3 per group · +N more';
}

// RBAC-FIX R-A: re-pinned (guard names its permission) — actions.ts: guardAdminAction({ permission: "team.dashboard" }) +
// searchableGroups by permission; search-core.ts: searchableGroups({ questions, users, tickets }, supportEnabled). Was
// 72e068ec… / 40683ba4… (the diff of both files is only that conversion; AB-05 + U8-04 check the new rules).
const PINS = {
  'app/(site)/admin/search/actions.ts': '4a5c829d42c3fcd863b3e2a1d65378b1c7b9b86a67a023b5cfea6f5d4fe52d60',
  'lib/admin/search-core.ts': '1313d872aa87b3419da4510144754917f505ef74a1d8a105c372550b47c5ba81',
};
const FIXTURE_SHELL = 'app/(admin-ux8-fixture)/dev/admin-ux8-fixture/shell.fixture.tsx';
function rulePins(files = Object.fromEntries(Object.keys(PINS).map((f) => [f, read(f)])), layout = SRC.layout) {
  for (const [f, want] of Object.entries(PINS)) {
    const got = crypto.createHash('sha256').update(files[f]).digest('hex');
    assert(got === want, `${f} changed (search permission / result code is a HARD STOP for ADMIN-UX-8)`);
  }
  for (const f of [HEADER, SEARCH, CRUMB, UI, STORE]) {
    const imports = [...read(f).matchAll(/^import [^;]* from "([^"]+)";/gm)].map((m) => m[1]);
    const bad = imports.filter((p) => /^@\/(lib\/exams|content\/|app\/\(site\)\/(exams|dashboard|learn))|^@\/components\/(nav|dashboard|landing)\//.test(p));
    assert(bad.length === 0, `${f} imports student-site modules: ${bad.join(', ')}`);
  }
  const users = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      const rel = `${d}/${e.name}`;
      if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) walk(rel); }
      else if (/\.tsx?$/.test(e.name) && /from "@\/components\/admin\/admin-top-header"/.test(read(rel))) users.push(rel);
    }
  };
  walk('app');
  walk('components');
  // the screenshot fixture (a route only in an EXAM_UX_FIXTURE=1 build, 404 on production) is the one other user
  assert(JSON.stringify(users.sort()) === JSON.stringify([FIXTURE_SHELL, LAYOUT].sort()), `the bar is rendered outside the admin layout: ${users.join(', ')}`);
  const fx = read('app/(admin-ux8-fixture)/dev/admin-ux8-fixture/page.fixture.tsx');
  assert(/if \(process\.env\.VERCEL_ENV === "production" \|\| process\.env\.EXAM_UX_FIXTURE !== "1"\) notFound\(\);/.test(fx) && !fs.existsSync(path.join(ROOT, 'app/(admin-ux8-fixture)/dev/admin-ux8-fixture/page.tsx')), 'fixture: build-flag route + production 404');
  // the real admin never swaps the server search: only the fixture passes `search`
  assert(/<AdminTopHeader nav=\{nav\} viewer=\{viewer\}[^>]*\/>/.test(code(layout)) && !/<AdminTopHeader[^>]*\ssearch=/.test(code(layout)), 'the admin layout passes a search stand-in');
  return 'search server byte-identical; no student modules';
}

// ------------------------------------------------------------------ run
test('U8-01 top bar: right side = exactly search + avatar; 64 px; one header, one path', () => ruleBar(SRC.header));
test('U8-02 avatar menu: name + role tag, View student site, divider, Sign out; no account item', () => ruleMenu(SRC.header));
test('U8-03 Recent: max 5, never Users / e-mail, cleared on sign out, storage guarded', () => ruleRecent(SRC.ui, SRC.search, SRC.header));
test('U8-04 role: Pages respect the role; staff has no Users chip; tickets follow the flag', () => ruleRole(SRC.ui, SRC.search, SRC.layout));
test('U8-05 keyboard: Ctrl/Cmd K, Esc, ↑ ↓, Enter; combobox', () => ruleKeys(SRC.search));
test('U8-06 crumb label: last part only, tied to its pathname, cleared; no label = today', () => ruleCrumb(SRC.store, SRC.header, SRC.crumb));
test('U8-07 no <header> in the panel or the menu', () => ruleNoHeader(SRC.search, SRC.header));
test('U8-08 counts 6+ at the cap; All = 3 per group + "+N more"; highlight', () => ruleCounts(SRC.ui));
test('U8-09 HARD STOP pins: search server unchanged; no student-site imports; bar only in the admin layout', () => rulePins());

test('U8-10 negative controls: each broken variant is caught', () => {
  const mut = (src, a, b) => {
    if (!src.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 70)}`);
    return src.replace(a, b);
  };
  const H = SRC.header;
  const RIGHT = '        <AccountMenu label={viewer.label} firstName={firstName} pathname={pathname} />\n';
  const cases = [
    ['bar: "Student site" link back on the right', () => ruleBar(mut(H, RIGHT, RIGHT + '        <Link href="/">Student site</Link>\n'))],
    ['bar: the name shown in the bar', () => ruleBar(mut(H, RIGHT, RIGHT + '        {firstName && <span>{firstName}</span>}\n'))],
    ['bar: a third control on the right', () => ruleBar(mut(H, RIGHT, RIGHT + '        <button type="button">Help</button>\n'))],
    ['bar: back to 56 px', () => ruleBar(mut(H, 'className="flex h-16 shrink-0', 'className="flex min-h-14 shrink-0'))],
    ['menu: an account & security item', () => ruleMenu(mut(H, '          <div role="separator"', '          <Link href="/admin/mfa" role="menuitem" className={itemClass}>My account & security</Link>\n          <div role="separator"'))],
    ['menu: sign out without clearing Recent', () => ruleMenu(mut(H, ' onSubmit={() => clearRecent()}', ''))],
    ['menu: the name dropped', () => ruleMenu(mut(H, '{firstName && <span className="min-w-0 truncate text-[14px] font-semibold text-fg">{firstName}</span>}', ''))],
    ['menu: an e-mail shown', () => ruleMenu(mut(H, '{firstName && <span className', '{userEmail}{firstName && <span className'))],
    ['Recent: Users-scope searches kept', () => ruleRecent(mut(SRC.ui, ' && scope !== "Users"', ''), SRC.search, H)],
    ['Recent: a user result kept', () => ruleRecent(mut(SRC.ui, ' && openedGroup !== "Users"', ''), SRC.search, H)],
    ['Recent: e-mail text kept', () => ruleRecent(mut(SRC.ui, ' && !t.includes("@")', ''), SRC.search, H)],
    ['Recent: no max', () => ruleRecent(mut(SRC.ui, 'export const MAX_RECENT = 5;', 'export const MAX_RECENT = 50;'), SRC.search, H)],
    ['Recent: unguarded clear on sign out', () => ruleRecent(mut(SRC.ui, '  try {\n    storage?.removeItem(RECENT_KEY);\n  } catch {\n    /* blocked storage: nothing was stored */\n  }', '  storage?.removeItem(RECENT_KEY);'), SRC.search, H)],
    ['role: staff gets the Users chip', () => ruleRole(mut(SRC.ui, '  if (searchUsers) s.push("Users");', '  s.push("Users");'), SRC.search, SRC.layout)],
    ['role: the panel ignores the viewer (Users chip for everyone)', () => ruleRole(SRC.ui, mut(SRC.search, 'scopesFor(searchUsers, ticketsOn)', 'scopesFor(true, ticketsOn)'), SRC.layout)],
    ['role: the layout filters the nav by a fixed answer', () => ruleRole(SRC.ui, SRC.search, mut(SRC.layout, 'const nav = visibleNav(ctx.can, flags);', 'const nav = visibleNav(() => true, flags);'))],
    ['menu: a hard-coded role tag', () => ruleMenu(mut(H, '              {label}\n', '              Admin\n'))],
    ['role: Pages from the full nav', () => ruleRole(SRC.ui, mut(SRC.search, 'searchEntries(nav), [nav]', 'searchEntries(ADMIN_NAV), [nav]'), SRC.layout)],
    ['keys: Esc does not close', () => ruleKeys(mut(SRC.search, '          e.preventDefault();\n          close();\n        }}', '          e.preventDefault();\n        }}'))],
    ['keys: no Ctrl K', () => ruleKeys(mut(SRC.search, 'e.key.toLowerCase() === "k"', 'e.key === "F2"'))],
    ['crumb: label replaces the first part', () => ruleCrumb(mut(SRC.store, 'i === crumbs.length - 1 ? { ...c, label }', 'i === 0 ? { ...c, label }'), H, SRC.crumb)],
    ['crumb: label also changes the link', () => ruleCrumb(mut(SRC.store, '{ ...c, label }', '{ ...c, label, href: null }'), H, SRC.crumb)],
    ['crumb: label shown on every page', () => ruleCrumb(mut(SRC.store, 'return s && s.pathname === pathname ? s.label : null;', 'return s ? s.label : null;'), H, SRC.crumb)],
    ['crumb: not cleared on unmount', () => ruleCrumb(SRC.store, H, mut(SRC.crumb, '    return () => clearCrumbLabel(pathname);\n', ''))],
    ['header in the panel', () => ruleNoHeader(mut(SRC.search, '<div className="flex min-h-0 flex-1 flex-col">', '<header className="flex min-h-0 flex-1 flex-col">'), H)],
    ['counts: no "+" at the cap', () => ruleCounts(mut(SRC.ui, 'capped: scope !== "Pages" && n >= PER_GROUP', 'capped: false'))],
    ['counts: All view shows every result', () => ruleCounts(mut(SRC.ui, 'all.slice(0, ALL_VIEW_PER_GROUP)', 'all'))],
    ['pins: the layout swaps the search', () => rulePins(undefined, SRC.layout.replace('searchPlaceholder={searchPlaceholder} />', 'searchPlaceholder={searchPlaceholder} search={x} />'))],
    ['pins: the search server changed', () => rulePins({ 'app/(site)/admin/search/actions.ts': read('app/(site)/admin/search/actions.ts').replace('PER_GROUP', 'PER_GROUP + 1'), 'lib/admin/search-core.ts': read('lib/admin/search-core.ts') })],
  ];
  const missed = [];
  for (const [name, fn] of cases) {
    let fired = false;
    try {
      fn();
    } catch (e) {
      fired = !/mutation anchor missing/.test(String(e.message));
      if (!fired) throw e;
    }
    if (!fired) missed.push(name);
  }
  assert(missed.length === 0, `not caught: ${missed.join(' | ')}`);
  return `${cases.length}/${cases.length} caught`;
});

console.log(`\nADMIN-UX-8: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
