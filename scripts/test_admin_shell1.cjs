#!/usr/bin/env node
/**
 * ADMIN-SHELL-1 gate (bug ADMIN-SHELL-NESTED, owner 2026-12-08) — offline, no network, no DB.
 * "Admin studio" in the student avatar menu rendered the admin workspace INSIDE the student shell. Cause: /admin lives
 * under app/(site), the same layout as the student pages; AppShell picks the shell from the request path, and a shared
 * layout is NOT re-rendered on a client-side navigation — so a soft /dashboard → /admin kept the student shell (since
 * NAV-1 Stage B, 2026-11-22). A hard load of /admin was always correct. Fix: crossings into /admin are full page loads.
 *   AS-1 the menu data: a staff account's "Admin studio" item (and any /admin item) is a full-load item (document: true);
 *        a student account has no admin item
 *   AS-2 the rendered menu (real StudentShell, next/link stubbed to mark client links): the admin item is a plain <a>
 *        (data-full-load), never a client link; the other menu items stay client links
 *   AS-3 no client-side navigation INTO /admin from non-admin code (Link / router.push / replace / prefetch to /admin;
 *        an { href: "/admin…" } menu entry without document: true)
 *   AS-4 no client-side navigation from admin code into a student (app/(site)) page: a literal Link / router target in
 *        admin code is /admin…, the landing "/" (its own route group and layout), or opens a new tab
 *   AS-5 the live check (scripts/smoke/signed-in-smoke.cjs admin-home, CI SMOKE-ADMIN-HOME): hard load AND the menu
 *        path; a full page load; no student shell; one sidebar, one header; plus a runtime negative control
 *   AS-6 negative controls: each broken variant is caught
 * Run: node scripts/test_admin_shell1.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let passed = 0;
let failed = 0;
const results = [];
function test(name, fn) {
  try {
    const info = fn();
    passed++;
    results.push(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    results.push(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 900)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

// next/link stubbed: a client link is an <a data-next-link=""> so the HTML tells it apart from a plain <a>
const STUBS = {
  'next/link': { __esModule: true, default: ({ href, children, prefetch, ...p }) => React.createElement('a', { href: String(href), 'data-next-link': '', ...p }, children) },
};
function loadTs(rel, src, stubs = STUBS) {
  const file = path.join(ROOT, rel);
  const js = ts.transpileModule(src ?? read(rel), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m.require = (id) => {
    if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
    let t = null;
    if (id.startsWith('@/')) t = id.slice(2);
    else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
    if (t !== null) {
      const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
      if (!cand) throw new Error(`unresolved ${id}`);
      return loadTs(cand, undefined, stubs);
    }
    return require(id);
  };
  m._compile(js, file);
  return m.exports;
}

const SN_REL = 'lib/nav/student-nav.ts';
const SS_REL = 'components/nav/student-shell.tsx';
const LB_REL = 'content/nav/labels.ts';
const SMOKE_REL = 'scripts/smoke/signed-in-smoke.cjs';
const SRC = { sn: read(SN_REL), ss: read(SS_REL), smoke: read(SMOKE_REL) };

// ------------------------------------------------------------------ AS-1
function checkMenuData(snSrc = SRC.sn) {
  const SN = loadTs(SN_REL, snSrc);
  const L = loadTs(LB_REL);
  const f = { practice: true, payments: true, paywall: false };
  const staff = { name: 'A', isStaff: true, profile: true, settings: true };
  const student = { ...staff, isStaff: false };
  for (const sheet of [false, true]) {
    const items = SN.accountLinks(L.NAV_EN, staff, f, sheet);
    const admin = items.filter((l) => /^\/admin(\/|$)/.test(l.href));
    assert(admin.length === 1 && admin[0].key === 'admin', `staff ${sheet ? 'sheet' : 'menu'}: exactly one admin item (got ${admin.length})`);
    assert(admin.every((l) => l.document === true), `staff ${sheet ? 'sheet' : 'menu'}: the /admin item is not a full page load (document: true)`);
    assert(items.filter((l) => l.document).every((l) => /^\/admin(\/|$)/.test(l.href)), 'a non-admin item became a full page load (only crossings into /admin need it)');
    assert(!SN.accountLinks(L.NAV_EN, student, f, sheet).some((l) => /^\/admin/.test(l.href)), 'a student account sees an admin item');
  }
  return 'staff: one Admin studio item, document: true (menu + sheet); student: none';
}

// ------------------------------------------------------------------ AS-2
function renderMenu(o = {}) {
  const SN = loadTs(SN_REL, o.sn ?? SRC.sn);
  const stubs = { ...STUBS, '@/app/(site)/auth/actions': { logoutAction: async () => {} }, './student-nav-enhancer': { StudentNavEnhancer: () => null }, './coin-balance': { CoinBalance: () => null }, '@/app/nav-student.css': {}, '@/lib/nav/student-nav': SN };
  const SS = loadTs(SS_REL, o.ss ?? SRC.ss, stubs);
  const L = loadTs(LB_REL);
  const props = { t: L.NAV_EN, account: { name: 'Asha Verma', isStaff: true, profile: true, settings: true }, flags: { practice: true, payments: true }, paywall: Promise.resolve(false), pathname: '/dashboard', lessonCoins: false, footer: React.createElement('footer', null, 'f'), children: React.createElement('h1', null, 'Page') };
  return renderToStaticMarkup(React.createElement(SS.StudentShell, props));
}
function checkMenuRender(o = {}) {
  const html = renderMenu(o);
  const tags = [...html.matchAll(/<a\b[^>]*data-account-item="([a-zA-Z]+)"[^>]*>/g)].map((m) => ({ key: m[1], tag: m[0] }));
  const admin = tags.filter((t) => t.key === 'admin');
  assert(admin.length >= 1, 'the staff menu renders no Admin studio item');
  for (const a of admin) {
    assert(/\shref="\/admin"/.test(a.tag), `Admin studio href: ${a.tag}`);
    assert(!/data-next-link/.test(a.tag), 'Admin studio is a client-side link (next/link) — a soft navigation nests the admin workspace in the student shell');
    assert(/data-full-load=""/.test(a.tag), 'Admin studio is not marked as a full page load (data-full-load)');
  }
  const others = tags.filter((t) => t.key !== 'admin');
  assert(others.length >= 3 && others.every((t) => /data-next-link/.test(t.tag)), 'the other menu items must stay client links (only the admin crossing is a full load)');
  return `Admin studio = plain <a href="/admin" data-full-load> (${admin.length}×); ${others.length} other items client links`;
}

// ------------------------------------------------------------------ AS-3 / AS-4 source scans
const ADMIN_AREAS = [/^app\/\(site\)\/admin\//, /^app\/\(site\)\/\(admin-auth\)\//, /^components\/admin\//, /^lib\/admin\//];
function sourceFiles() {
  const out = {};
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name !== 'node_modules' && !e.name.startsWith('.')) walk(r);
      } else if (/\.(tsx?|jsx?)$/.test(e.name) && !/\.test\./.test(e.name)) out[r] = read(r);
    }
  };
  for (const d of ['app', 'components', 'lib']) walk(d);
  return out;
}
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`])\/\/[^\n]*/g, '$1');
function checkIntoAdmin(files) {
  const bad = [];
  for (const [rel, src0] of Object.entries(files)) {
    if (ADMIN_AREAS.some((re) => re.test(rel))) continue;
    const src = stripComments(src0);
    if (/<Link\b[^>]*\bhref=\{?\s*["'`]\/admin(?=["'`/?#])/.test(src)) bad.push(`${rel}: <Link> into /admin`);
    if (/router\.(push|replace|prefetch)\(\s*["'`]\/admin(?=["'`/?#])/.test(src)) bad.push(`${rel}: router navigation into /admin`);
    for (const m of src.matchAll(/\{[^{}]*\bhref:\s*["'`]\/admin(?=["'`/?#])[^{}]*\}/g)) if (!/\bdocument:\s*true\b/.test(m[0])) bad.push(`${rel}: an { href: "/admin…" } entry without document: true`);
  }
  assert(bad.length === 0, `client-side navigation into /admin: ${bad.join(' | ')}`);
  return 'no Link / router / menu entry navigates into /admin on the client from student code';
}
function checkOutOfAdmin(files) {
  const bad = [];
  for (const [rel, src0] of Object.entries(files)) {
    if (!ADMIN_AREAS.some((re) => re.test(rel))) continue;
    const src = stripComments(src0);
    for (const m of src.matchAll(/<Link\b[^>]*?\bhref=\{?\s*["'`]([^"'`]*)["'`][^>]*>/g)) {
      const href = m[1];
      if (/^\/admin(?=$|[/?#$])/.test(href) || href === '/' || /^https?:/.test(href) || /target=["'{]_blank/.test(m[0])) continue;
      bad.push(`${rel}: <Link href="${href}"> leaves admin on the client`);
    }
    for (const m of src.matchAll(/router\.(?:push|replace)\(\s*["'`]([^"'`]*)["'`]/g)) {
      if (/^\/admin(?=$|[/?#$])/.test(m[1])) continue;
      bad.push(`${rel}: router navigation to "${m[1]}" leaves admin on the client`);
    }
  }
  assert(bad.length === 0, bad.join(' | '));
  return 'admin code links only within /admin, to the landing "/" (own layout) or to a new tab';
}

// ------------------------------------------------------------------ AS-5
function checkLiveSmoke(smoke = SRC.smoke, wf = read('.github/workflows/ci-gates.yml')) {
  const code = smoke.replace(/\/\*[\s\S]*?\*\//g, '');
  assert(/if \(CHECK === 'admin-home'\) await adminShellChecks\(page\);/.test(code), 'admin-home does not run the admin-shell checks');
  const fn = (code.match(/async function adminShellChecks\(page\) \{[\s\S]*?\n\}\n/) || [])[0] || '';
  assert(fn, 'adminShellChecks is missing');
  assert(/const adminAlone = \(c\) => c\.student === 0 && c\.admin === 1 && c\.sidebars === 1 && c\.adminSidebar === 1 && c\.headers === 1 && c\.adminHeader === 1;/.test(code), 'the "admin alone" rule must require: no student shell, one admin shell, one sidebar (the admin one), one header (the admin one)');
  assert(/student: document\.querySelectorAll\('\[data-student-shell\]'\)\.length/.test(code) && /sidebars: outside\('aside'\)\.length/.test(code) && /headers: outside\('header'\)\.length/.test(code), 'readShell does not count the student shell / every visible sidebar / every visible header');
  const hard = fn.indexOf('const hard = await page.evaluate(readShell);');
  const softClick = fn.indexOf(`page.locator('[data-account-item="admin"]')`);
  assert(hard >= 0 && /check\('ADMIN-SHELL hard load \/admin[^']*', adminAlone\(hard\)/.test(fn), 'no hard-load check of /admin');
  assert(softClick > hard && /page\.goto\(BASE \+ '\/dashboard'/.test(fn) && /\[data-account-toggle\]/.test(fn), 'no soft path: a student page, the avatar menu, the Admin studio item');
  assert(/window\.__clSameDocument = 1/.test(fn) && /const fullLoad = await page\.evaluate\(\(\) => window\.__clSameDocument === undefined\);/.test(fn) && /fullLoad && adminAlone\(soft\)/.test(fn), 'the menu path does not prove a full page load AND the admin shell alone');
  assert(/r\.push\('\/admin'\)/.test(fn) && /!adminAlone\(nested\) && nested\.student === 1/.test(fn) && /vacuous\+\+/.test(fn), 'no runtime negative control (a client navigation must be detected as nested; VACUOUS when not available)');
  assert(/SMOKE-ADMIN-HOME -- node scripts\/smoke\/signed-in-smoke\.cjs admin-home /.test(wf), 'CI does not run SMOKE-ADMIN-HOME');
  return 'SMOKE-ADMIN-HOME: hard load + the menu path (full load), no student shell, one sidebar + one header, runtime negative control';
}

test('AS-1 menu data: Admin studio is a full page load (document: true); students have no admin item', () => checkMenuData());
test('AS-2 rendered menu: Admin studio is a plain <a> (no client link); other items stay client links', () => checkMenuRender());
const FILES = sourceFiles();
test('AS-3 no client-side navigation into /admin from student code', () => checkIntoAdmin(FILES));
test('AS-4 no client-side navigation from admin code into student pages', () => checkOutOfAdmin(FILES));
test('AS-5 live check: soft path + hard load, full load, no student shell, one sidebar, one header (+ runtime control)', () => checkLiveSmoke());

test('AS-6 negative controls: each broken variant is caught', () => {
  const mut = (src, a, b) => {
    if (!src.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 60)}`);
    return src.replace(a, b);
  };
  // ONBOARD-FIX-1: the menu items carry their icon before the label (anchor follows; the control is unchanged)
  const SS_ANCHOR = '      <a className="cl-ss__mi" href={l.href} data-account-item={l.key} data-full-load="">\n        {icon}\n        {l.label}\n      </a>';
  const cases = [
    ['admin item without document (the bug)', () => checkMenuData(mut(SRC.sn, 'label: t.adminStudio, document: true });', 'label: t.adminStudio });'))],
    ['help item made a full load too', () => checkMenuData(mut(SRC.sn, 'out.push({ key: "help", href: "/help", label: t.help });', 'out.push({ key: "help", href: "/help", label: t.help, document: true });'))],
    ['MenuItem renders a client link for document items', () => checkMenuRender({ ss: mut(SRC.ss, SS_ANCHOR, '      <Link className="cl-ss__mi" href={l.href} data-account-item={l.key} data-full-load="">\n        {icon}\n        {l.label}\n      </Link>') })],
    ['the menu list bypasses MenuItem (back to <Link>)', () => checkMenuRender({ ss: mut(SRC.ss, '                {links.map((l) => (\n                  <li key={l.key}>\n                    <MenuItem l={l} />', '                {links.map((l) => (\n                  <li key={l.key}>\n                    <Link className="cl-ss__mi" href={l.href} data-account-item={l.key}>{l.label}</Link>') })],
    ['every menu item made a plain <a>', () => checkMenuRender({ ss: mut(SRC.ss, '  if (l.document) {', '  if (true) {') })],
    ['a dashboard card links to /admin with <Link>', () => checkIntoAdmin({ ...FILES, 'components/dashboard/x.tsx': 'import Link from "next/link";\nexport const X = () => <Link href="/admin/questions">Q</Link>;\n' })],
    ['a student button router.push("/admin")', () => checkIntoAdmin({ ...FILES, 'components/nav/y.tsx': 'const go = () => router.push("/admin");\n' })],
    ['a nav entry { href: "/admin" } without document', () => checkIntoAdmin({ ...FILES, 'lib/nav/z.ts': 'export const L = [{ key: "a", href: "/admin", label: "Admin" }];\n' })],
    ['admin header links to /dashboard on the client', () => checkOutOfAdmin({ ...FILES, 'components/admin/admin-top-header.tsx': FILES['components/admin/admin-top-header.tsx'].replace('<Link href="/"', '<Link href="/dashboard"') })],
    ['admin code router.push("/mistakes")', () => checkOutOfAdmin({ ...FILES, 'components/admin/w.tsx': 'const go = () => router.push("/mistakes");\n' })],
    ['smoke: admin-home skips the shell checks', () => checkLiveSmoke(mut(SRC.smoke, "    if (CHECK === 'admin-home') await adminShellChecks(page);\n", ''))],
    ['smoke: no hard-load check', () => checkLiveSmoke(mut(SRC.smoke, "check('ADMIN-SHELL hard load /admin: the admin shell alone (no student shell; one sidebar, one header)', adminAlone(hard), JSON.stringify(hard));", 'void hard;'))],
    ['smoke: menu path does not require a full load', () => checkLiveSmoke(mut(SRC.smoke, 'fullLoad && adminAlone(soft)', 'adminAlone(soft)'))],
    ['smoke: "alone" ignores the student shell', () => checkLiveSmoke(mut(SRC.smoke, 'const adminAlone = (c) => c.student === 0 && c.admin === 1', 'const adminAlone = (c) => c.admin === 1'))],
    ['smoke: "alone" allows two sidebars', () => checkLiveSmoke(mut(SRC.smoke, 'c.sidebars === 1 && c.adminSidebar === 1', 'c.sidebars >= 1 && c.adminSidebar === 1'))],
    ['smoke: "alone" ignores the headers', () => checkLiveSmoke(mut(SRC.smoke, ' && c.headers === 1 && c.adminHeader === 1;', ';'))],
    ['smoke: no runtime negative control', () => checkLiveSmoke(mut(SRC.smoke, "    r.push('/admin');\n", ''))],
  ];
  const missed = [];
  for (const [name, fn] of cases) {
    try {
      fn();
      missed.push(name);
    } catch (e) {
      if (/mutation anchor missing/.test(e.message)) missed.push(`${name} (${e.message})`);
    }
  }
  assert(missed.length === 0, `not caught: ${missed.join(' | ')}`);
  return `${cases.length} broken variants caught`;
});

console.log('ADMIN-SHELL-1 — the admin workspace never inside the student shell');
for (const r of results) console.log(r);
console.log(`\nADMIN-SHELL-1: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
