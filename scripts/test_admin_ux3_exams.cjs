#!/usr/bin/env node
/**
 * ADMIN-UX-3 (owner, approved design admin-exams-v2) — offline gate for the redesigned /admin/exams list and its new
 * Exams › Conducting bodies tab (no network, no DB). Each rule runs on the real source AND on a broken copy (negative
 * control: the rule must fire).
 *   X-01 internal (QA) exams hidden by default, shown with ?internal=1 — filtered on the SERVER (the view never gets
 *        the unfiltered list)
 *   X-02 filters via the URL: parse / href round trip; a GET form (q, category, internal=1, status kept) with a
 *        <noscript> Apply; the switch is plain links; with JS the bar follows changes at once (router.replace)
 *   X-03 authorization unchanged: page guards first (staff + admin), loader is server-only and never in a client file,
 *        create = staff (exams.edit, a Staff-preset key — RBAC-FIX R-A), every logo action admin-only on the server, Change logo shown to admins only
 *   X-04 Conducting bodies tab: nav tab (staff, after Categories), its page with the same guard + QA-fixture rule, the
 *        list no longer renders the bodies grid, the add-exam form links to the tab
 *   X-05 logo flow: the ⋯ item opens the same LogoDrawer (EXAM mode); no logo action called outside the drawer
 *   X-06 status + setup: Live green / Draft neutral, chips green when present / grey when missing; no amber / yellow
 *   X-07 Design System v2: v3 tokens, 12 px controls, 16 px cards, 48 px targets, ≥ 12 px text, focus rings, labelled
 *        controls, keyboard ⋯ menu, table scrolls inside its card (no page sideways scroll at 390 px)
 *   X-08 removed: the three stat cards, per-card links ("Guides and sources", "Manage exam", "Advanced: …")
 *   X-09 sort: live first, then category order, then name; switch counts follow the other filters
 *   X-10 loader: the Setup definitions (pattern / syllabus / questions / mocks), internal = category is_internal, a
 *        failed setup read → null ("—"), a failed exams read → error (runs the real module against stub clients)
 * Run: node scripts/test_admin_ux3_exams.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const note = await fn();
    passed++;
    console.log(`  PASS  ${name}${note ? ` — ${note}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${e && e.message ? e.message : e}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m);
};
const fires = (rule, label) => {
  let threw = false;
  try {
    rule();
  } catch {
    threw = true;
  }
  assert(threw, `negative control did not fire: ${label}`);
};
const firesAsync = async (rule, label) => {
  let threw = false;
  try {
    await rule();
  } catch {
    threw = true;
  }
  assert(threw, `negative control did not fire: ${label}`);
};

function loader(stubs = {}, overrides = {}) {
  const cache = new Map();
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const file = path.join(ROOT, rel);
    const src = overrides[rel] ?? read(rel);
    const js = ts.transpileModule(src, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    const m = new Module(file, module);
    cache.set(rel, m);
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
        return load(cand);
      }
      return require(id);
    };
    m._compile(js, file);
    return m.exports;
  };
  return load;
}

const PAGE = 'app/(site)/admin/exams/page.tsx';
const BODIES = 'app/(site)/admin/exams/bodies/page.tsx';
const VIEW = 'components/admin/exam-onboarding/exam-management-view.tsx';
const BAR = 'components/admin/exam-onboarding/exams-filter-bar.tsx';
const MENU = 'components/admin/exam-onboarding/exam-row-menu.tsx';
const ADD = 'components/admin/exam-onboarding/add-exam-dialog.tsx';
const UI = 'components/admin/exam-onboarding/exams-ui.ts';
const LOGO = 'components/admin/exam-onboarding/exam-logo-override.tsx';
const PANEL = 'components/admin/exam-onboarding/conducting-bodies-panel.tsx';
const CORE = 'lib/admin/exams-list-core.ts';
const LOADER = 'lib/admin/exams-list.ts';
const NAV_FILE = 'lib/admin/nav.ts';
const ACTIONS = 'app/(site)/admin/exams/actions.ts';
const LOGO_ACTIONS = 'app/(site)/admin/exams/logo-actions.ts';
// RBAC-FIX R-A: "staff" = a key the Staff preset holds, "admin" = a key it lacks (presets: lib/auth/permissions.ts)
const STAFF = require('./lib/rbac-access-fixture.cjs').readPresets(ROOT).presets.staff.permissions;
const tier = (k) => (STAFF.includes(k) ? 'staff' : 'admin');
const UX3_FILES = [PAGE, BODIES, VIEW, BAR, MENU, ADD, UI, LOGO, PANEL, CORE, LOADER];

const CAT = { ssc: { id: '11111111-1111-1111-1111-111111111111', name: 'SSC', order: 1 }, def: { id: '22222222-2222-2222-2222-222222222222', name: 'Defence', order: 3 }, qa: { id: '99999999-9999-9999-9999-999999999999', name: 'Internal QA', order: 99 } };
const row = (o) => ({
  id: o.slug,
  title: o.title,
  slug: o.slug,
  isActive: Boolean(o.live),
  isInternal: Boolean(o.internal),
  category: o.cat,
  body: { id: 'b', name: o.body || 'Staff Selection Commission', logoPath: null, logoAlt: null },
  logoOverridePath: null,
  logoOverrideAlt: null,
  cycle: null,
  guides: 0,
  setup: { pattern: false, syllabus: false, questions: 0, mocks: 0 },
});
const ROWS = [
  row({ slug: 'ssc-mts', title: 'SSC MTS', cat: CAT.ssc }),
  row({ slug: 'army-gd', title: 'Indian Army Agniveer GD', cat: CAT.def, body: 'Indian Army', live: true }),
  row({ slug: 'ssc-cgl', title: 'SSC CGL', cat: CAT.ssc }),
  row({ slug: 'qa-syllabus-test', title: 'QA Syllabus Test (internal)', cat: CAT.qa, internal: true }),
  row({ slug: 'ssc-chsl', title: 'SSC CHSL', cat: CAT.ssc }),
];

(async () => {
  console.log('ADMIN-UX-3 · /admin/exams list + Conducting bodies tab (offline)');
  const CORE_MOD = loader()(CORE);

  // ---------------------------------------------------------------- X-01
  await test('X-01 internal (QA) exams hidden by default, shown with ?internal=1, filtered on the server', () => {
    const rule = (core, page, view) => {
      const off = core.applyExamFilters(ROWS, core.parseExamFilters({}));
      const on = core.applyExamFilters(ROWS, core.parseExamFilters({ internal: '1' }));
      assert(!off.rows.some((r) => r.isInternal) && off.counts.all === 4, `default must hide internal (got ${off.rows.map((r) => r.slug)})`);
      assert(on.rows.some((r) => r.slug === 'qa-syllabus-test') && on.counts.all === 5, 'ticked must show internal');
      assert(core.parseExamFilters({ internal: 'true' }).internal === false && core.parseExamFilters({ internal: '1' }).internal === true, 'only internal=1 turns it on');
      assert(!core.categoryChoices(ROWS, false).some((c) => c.id === CAT.qa.id) && core.categoryChoices(ROWS, true).some((c) => c.id === CAT.qa.id), 'internal category offered only while shown');
      const p = code(page);
      assert(/const filters = parseExamFilters\(await searchParams\);/.test(p) && /const \{ rows, counts \} = applyExamFilters\(all \?\? \[\], filters\);/.test(p) && /rows=\{rows\}/.test(p) && !/rows=\{all/.test(p), 'the page filters on the server and passes only the filtered rows');
      assert(!/loadAdminExamsList|applyExamFilters\(/.test(code(view)), 'the client view must not load or filter the full list');
    };
    rule(CORE_MOD, read(PAGE), read(VIEW));
    const broken = loader({}, { [CORE]: read(CORE).replace('(f.internal || !r.isInternal) && ', '') })(CORE);
    fires(() => rule(broken, read(PAGE), read(VIEW)), 'internal filter removed');
    fires(() => rule(CORE_MOD, read(PAGE).replace('rows={rows}', 'rows={all ?? []}'), read(VIEW)), 'page passes the unfiltered list');
    return 'default 4 of 5, ticked 5 of 5';
  });

  // ---------------------------------------------------------------- X-02
  await test('X-02 filters via the URL (GET form + <noscript> Apply; plain links for the switch; instant with JS)', () => {
    const rule = (core, bar) => {
      const f = core.parseExamFilters({ status: 'live', q: '  cgl ', category: CAT.def.id, internal: '1' });
      assert(f.status === 'live' && f.q === 'cgl' && f.category === CAT.def.id && f.internal, 'parse');
      assert(core.parseExamFilters({ status: 'nope', category: "x' or 1=1" }).status === 'all' && core.parseExamFilters({ category: "x' or 1=1" }).category === '', 'unknown values fall back');
      const href = core.examsHref(f);
      const back = core.parseExamFilters(Object.fromEntries(new URL(href, 'http://x').searchParams));
      assert(JSON.stringify(back) === JSON.stringify(f), `round trip ${href}`);
      assert(core.examsHref(core.parseExamFilters({})) === '/admin/exams', 'defaults leave the plain address');
      const def = core.applyExamFilters(ROWS, core.parseExamFilters({ category: CAT.def.id }));
      assert(def.rows.length === 1 && def.rows[0].slug === 'army-gd', 'category filter (Defence)');
      for (const q of ['indian army', '/exams/ssc-c', 'CHSL']) assert(core.applyExamFilters(ROWS, core.parseExamFilters({ q })).rows.length >= 1, `search ${q}`);
      assert(core.applyExamFilters(ROWS, core.parseExamFilters({ q: 'zzz-nothing' })).rows.length === 0, 'empty search result');
      const b = code(bar);
      assert(/<form\s+method="get"\s+action="\/admin\/exams"/.test(b), 'GET form to /admin/exams');
      assert(/name="q"/.test(b) && /name="category"/.test(b) && /name="internal"\s+value="1"/.test(b) && /<input type="hidden" name="status" value=\{filters\.status\} \/>/.test(b), 'form fields q / category / internal=1 / status');
      assert(/<noscript>\s*<button type="submit"[^>]*>\s*Apply\s*<\/button>\s*<\/noscript>/.test(b), 'no-JS Apply');
      assert(/<Link\s+key=\{key\}\s+href=\{examsHref\(filters, \{ status: key \}\)\}/.test(b), 'switch = links');
      assert(/router\.replace\(examsHref\(filters, patch\)/.test(b) && /onChange=\{\(e\) => go\(\{ category: e\.target\.value \}\)\}/.test(b) && /onChange=\{\(e\) => go\(\{ internal: e\.target\.checked \}\)\}/.test(b), 'instant with JS');
      assert(/aria-current=\{on \? "page" : undefined\}/.test(b), 'switch marks the current status');
    };
    rule(CORE_MOD, read(BAR));
    fires(() => rule(CORE_MOD, read(BAR).replace('method="get"', 'method="post"')), 'POST form');
    fires(() => rule(CORE_MOD, read(BAR).replace(/<noscript>[\s\S]*?<\/noscript>/, '')), 'no Apply fallback');
    fires(() => rule(loader({}, { [CORE]: read(CORE).replace('if (n.internal) u.set("internal", "1");', '') })(CORE), read(BAR)), 'href drops internal');
    return 'parse/href round trip, GET form, Apply, links';
  });

  // ---------------------------------------------------------------- X-03
  await test('X-03 authorization unchanged: guards first, server-only loader, staff vs admin on the server', () => {
    const rule = (page, bodies, loaderSrc, menu, view, actions, logoActions) => {
      for (const [src, p] of [[page, '/admin/exams'], [bodies, '/admin/exams/bodies']]) {
        const c = code(src);
        const body = c.slice(c.indexOf('export default async function'));
        // RBAC-FIX R-A: staff + admin = exams.edit (a Staff-preset key); logo editing = exams.branding (not in the Staff preset)
        assert(new RegExp(`const viewer = await requireAdminPage\\(\\{ permission: "exams\\.edit", path: "${p.replace(/\//g, '\\/')}" \\}\\);`).test(body) && tier('exams.edit') === 'staff' && body.indexOf('await requireAdminPage') === body.indexOf('await '), `${p}: guard unchanged and first`);
        assert(/canEditLogos=\{viewer\.can\("exams\.branding"\)\}|canEdit=\{viewer\.can\("exams\.branding"\)\}/.test(c) && tier('exams.branding') === 'admin', `${p}: logo editing = admins`);
      }
      assert(/^import "server-only";/.test(loaderSrc) && /createAdminServerSupabaseClient/.test(loaderSrc), 'loader: server-only + service role');
      const clientFiles = fs.readdirSync(path.join(ROOT, 'components/admin/exam-onboarding')).map((f) => `components/admin/exam-onboarding/${f}`).filter((f) => /\.tsx?$/.test(f));
      for (const f of clientFiles) assert(!/["']@\/lib\/admin\/exams-list["']/.test(read(f)), `${f} imports the server-only loader`);
      assert(/\{canEditLogos && \(\s*<button\s+role="menuitem"/.test(code(menu)) && /\{canEditLogos && logoOpen && \(/.test(code(menu)), 'Change logo shown to admins only');
      assert(/import \{ createExamDraftAction \}/.test(read(ADD)) && !/createExamDraftAction/.test(code(view)), 'add exam uses the same action');
      const create = actions.slice(actions.indexOf('export async function createExamDraftAction('));
      assert(/const auth = await guardAdminAction\(\{ permission: "exams\.edit" \}\);\s*\n\s*if \(!auth\.ok\) return auth;/.test(create.slice(0, 400)), 'create exam: staff + admin, guard first');
      for (const fn of ['uploadOrgLogoAction', 'removeOrgLogoAction', 'uploadExamLogoOverrideAction', 'removeExamLogoOverrideAction', 'createConductingOrgWithLogoAction']) {
        const s = logoActions.slice(logoActions.indexOf(`export async function ${fn}(`));
        assert(/const auth = await guardAdminAction\(\{ permission: "exams\.branding" \}\);/.test(s.slice(0, 300)), `${fn}: admin only`);
      }
    };
    const args = () => [read(PAGE), read(BODIES), read(LOADER), read(MENU), read(VIEW), read(ACTIONS), read(LOGO_ACTIONS)];
    rule(...args());
    let a = args();
    a[0] = a[0].replace('permission: "exams.edit", path: "/admin/exams"', 'permission: "exams.branding", path: "/admin/exams"');
    fires(() => rule(...a), 'exams page guard changed');
    a = args();
    a[1] = a[1].replace('await requireAdminPage', 'await Promise.resolve(); await requireAdminPage');
    fires(() => rule(...a), 'bodies guard not first');
    a = args();
    a[2] = a[2].replace('import "server-only";\n', '');
    fires(() => rule(...a), 'loader without server-only');
    a = args();
    a[3] = a[3].replace('{canEditLogos && (\n            <button', '{(\n            <button');
    fires(() => rule(...a), 'logo item shown to staff');
    a = args();
    a[6] = a[6].replace(/export async function uploadExamLogoOverrideAction\(formData: FormData\): Promise<LogoActionResult> \{\n  const auth = await guardAdminAction\(\{ permission: "exams\.branding" \}\);/, 'export async function uploadExamLogoOverrideAction(formData: FormData): Promise<LogoActionResult> {\n  const auth = await guardAdminAction({ permission: "exams.edit" });');
    fires(() => rule(...a), 'logo action opened to staff');
    a = args();
    a[0] = a[0].replace('canEditLogos={viewer.can("exams.branding")}', 'canEditLogos={viewer.can("exams.edit")}');
    fires(() => rule(...a), 'Change logo decided by a staff key');
    return 'guards first; loader server-only; admin-only logo actions';
  });

  // ---------------------------------------------------------------- X-04
  await test('X-04 Conducting bodies tab: nav (staff), same guard + QA-fixture rule, moved off the list', () => {
    const rule = (nav, bodies, view, add) => {
      const tabs = /label: "Exams", href: "\/admin\/exams", icon: "exams", permission: "exams\.edit",\s*tabs: \[([\s\S]*?)\n\s*\],/.exec(nav); // ADMIN-UX-17: to the list's own end (a tab may hold a pages: […] list)
      assert(tabs, 'Exams item');
      // RBAC-FIX R-A: each tab names its page's key; staff / admin = whether the Staff preset holds it
      const labels = [...tabs[1].matchAll(/label: "([^"]+)", href: "([^"]+)", permission: "([a-z_.]+)"/g)].map((m) => `${m[1]}|${m[2]}|${tier(m[3])}`);
      assert(JSON.stringify(labels) === JSON.stringify(['Exams|/admin/exams|staff', 'Categories|/admin/exams/categories|staff', 'Conducting bodies|/admin/exams/bodies|staff', /* ADMIN-UX-6: Knowledge is its own sidebar item now */ 'Cycles|/admin/exams/cycles|staff', 'Notes|/admin/exams/notes|admin']), `tabs ${labels}`);
      assert(/<ConductingBodiesPanel orgs=\{visibleBodies\(orgs, viewer\.userEmail\)\}/.test(bodies) && /loadBodyUsage\(\)/.test(bodies), 'bodies page: same panel, QA logo fixtures only for QA identities');
      assert(!/ConductingBodiesPanel|#conducting-bodies/.test(code(view)) && !/#conducting-bodies/.test(add) && /href="\/admin\/exams\/bodies"/.test(add), 'list has no bodies grid; add-exam links to the tab');
      const route = /\["\/admin\/exams\/bodies", "([a-z_.]+)"\]/.exec(nav.slice(nav.indexOf('export const ROUTE_PERMISSIONS')));
      assert(route && tier(route[1]) === 'staff' && /permission: "exams\.edit", path: "\/admin\/exams\/bodies"/.test(bodies) && route[1] === 'exams.edit', 'not admin-only (staff read-only, as before)');
    };
    rule(read(NAV_FILE), read(BODIES), read(VIEW), read(ADD));
    fires(() => rule(read(NAV_FILE).replace('          { label: "Conducting bodies", href: "/admin/exams/bodies", permission: "exams.edit" }, // ADMIN-UX-3\n', ''), read(BODIES), read(VIEW), read(ADD)), 'tab missing');
    fires(() => rule(read(NAV_FILE).replace('["/admin/exams/bodies", "exams.edit"]', '["/admin/exams/bodies", "exams.branding"]'), read(BODIES), read(VIEW), read(ADD)), 'bodies route made admin-only');
    fires(() => rule(read(NAV_FILE), read(BODIES).replace('orgs={visibleBodies(orgs, viewer.userEmail)}', 'orgs={orgs}'), read(VIEW), read(ADD)), 'QA fixtures shown to everyone');
    fires(() => rule(read(NAV_FILE), read(BODIES), read(VIEW) + '\n<ConductingBodiesPanel />', read(ADD)), 'grid still on the list');
    return '6 tabs in order; bodies page guarded';
  });

  // ---------------------------------------------------------------- X-05
  await test('X-05 logo flow: ⋯ › Change logo opens the same LogoDrawer (EXAM); no action outside the drawer', () => {
    const rule = (logo, menu) => {
      assert(/<LogoDrawer\s+open\s+onClose=\{onClose\}\s+mode=\{\{ kind: "EXAM", id: examId, name: examTitle, bodyName \}\}/.test(logo) && /canRemove/.test(logo) && /router\.refresh\(\)/.test(logo), 'the existing drawer, EXAM mode, refresh after save');
      assert(/<ExamLogoDrawer/.test(menu) && /data-exam-logo-advanced=""/.test(menu) && /setLogoOpen\(true\)/.test(menu), 'menu item opens it');
      const actions = /\b(uploadOrgLogoAction|removeOrgLogoAction|uploadExamLogoOverrideAction|removeExamLogoOverrideAction|createConductingOrgWithLogoAction)\(/;
      for (const s of [logo, menu, read(VIEW), read(ADD), read(BAR)]) assert(!actions.test(s), 'a logo action called outside the drawer');
    };
    rule(read(LOGO), read(MENU));
    fires(() => rule(read(LOGO).replace('kind: "EXAM"', 'kind: "ORG"'), read(MENU)), 'wrong drawer mode');
    fires(() => rule(read(LOGO), read(MENU) + '\nremoveExamLogoOverrideAction(id);'), 'direct action call');
    return 'ok';
  });

  // ---------------------------------------------------------------- X-06
  await test('X-06 status pills + setup chips; no amber / yellow anywhere in the lane', () => {
    const rule = (ui, view, files) => {
      assert(/pillLive = cn\(PILL, "border-success-200 bg-success-50 text-success-800"\)/.test(ui) && /pillDraft = cn\(PILL, "border-cl-line bg-cl-cloud text-cl-slate"\)/.test(ui), 'Live green, Draft neutral');
      assert(/chipOn = cn\(CHIP, "bg-success-50 text-success-800"\)/.test(ui) && /chipOff = cn\(CHIP, "bg-cl-cloud text-cl-slate"\)/.test(ui), 'chips green / grey');
      assert(/className=\{exam\.isActive \? pillLive : pillDraft\}/.test(view) && /\{exam\.isActive \? "Live" : "Draft"\}/.test(view), 'status pill per row');
      for (const t of ['Pattern', 'Syllabus']) assert(new RegExp(`text=\\{\`\\$\\{s\\.${t.toLowerCase()} \\? "✓" : "○"\\} ${t}\`\\}`).test(view), `chip ${t}`);
      assert(/n\(s\.questions, "Q", "Q"\)/.test(view) && /n\(s\.mocks, "mock", "mocks"\)/.test(view), 'N Q / N mocks');
      for (const [f, s] of files) assert(!/amber|yellow|warning-/.test(code(s)), `${f}: amber / yellow / warning`);
    };
    const files = () => UX3_FILES.map((f) => [f, read(f)]);
    rule(read(UI), read(VIEW), files());
    fires(() => rule(read(UI).replace('border-cl-line bg-cl-cloud text-cl-slate"', 'border-amber-200 bg-amber-50 text-amber-800"'), read(VIEW), files()), 'amber draft pill');
    fires(() => rule(read(UI), read(VIEW), [...files(), ['x', 'className="bg-yellow-100"']]), 'yellow class');
    return 'ok';
  });

  // ---------------------------------------------------------------- X-07
  await test('X-07 Design System v2: tokens, 48 px, ≥ 12 px text, focus rings, labels, keyboard menu, 390 px', () => {
    const rule = (files, ui, bar, menu, view) => {
      for (const [f, s] of files) {
        const c = code(s);
        assert(!/text-\[(?:[0-9]|1[01])px\]|text-\[0?\.[0-6]\d*rem\]|text-xs\b|text-\[10px\]/.test(c), `${f}: text under 12 px`);
        assert(!/transition-all/.test(c), `${f}: transition-all`);
      }
      assert(/h-12/.test(ui) && /rounded-control/.test(ui) && /focus-ring/.test(ui) && /bg-cl-blue text-cl-white hover:bg-cl-blue-hover/.test(ui) && /export const card = "rounded-card border border-cl-line bg-cl-white";/.test(ui), 'v3 buttons + 16 px cards');
      for (const id of ['exams-search', 'exams-category', 'exams-internal']) assert(new RegExp(`htmlFor="${id}"`).test(bar) && new RegExp(`id="${id}"`).test(bar), `${id} labelled`);
      assert(/role="menu"/.test(menu) && /role="menuitem"/.test(menu) && /aria-haspopup="menu"/.test(menu) && /aria-expanded=\{open\}/.test(menu), 'menu roles');
      for (const k of ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape', 'Tab']) assert(new RegExp(`e\\.key === "${k}"`).test(menu), `menu key ${k}`);
      assert(/close\(true\)/.test(menu) && /trigger\.current\?\.focus\(\)/.test(menu), 'Esc returns focus to the button');
      assert(/aria-label=\{`More actions for \$\{exam\.title\}`\}/.test(menu) && /className=\{btnIcon\}/.test(menu), '⋯ button labelled, 48 px');
      assert(/className="fixed z-40/.test(menu), 'menu panel not clipped by the table scroller');
      assert(/<div className=\{cn\(card, "min-w-0 overflow-hidden"\)\}>\s*<div className="relative overflow-x-auto" data-exams-scroller="">\s*<table className="w-full min-w-\[60rem\]/.test(view), 'table scrolls inside its card');
      assert(/<th key=\{h\} scope="col"/.test(view) && /<span className="sr-only">Actions<\/span>/.test(view) && /<caption className="sr-only">/.test(view), 'table headers + caption');
    };
    const files = () => UX3_FILES.map((f) => [f, read(f)]);
    const args = () => [files(), read(UI), read(BAR), read(MENU), read(VIEW)];
    rule(...args());
    fires(() => rule([...files(), ['x', 'className="text-[11px]"']], read(UI), read(BAR), read(MENU), read(VIEW)), '11 px text');
    let a = args();
    a[3] = a[3].replace('else if (e.key === "Escape")', 'else if (e.key === "Esc")');
    fires(() => rule(...a), 'no Escape');
    a = args();
    a[4] = a[4].replace('relative overflow-x-auto', 'relative');
    fires(() => rule(...a), 'table not scrollable');
    a = args();
    a[2] = a[2].replace('htmlFor="exams-category"', 'htmlFor="x"');
    fires(() => rule(...a), 'unlabelled select');
    return 'ok';
  });

  // ---------------------------------------------------------------- X-08
  await test('X-08 removed: stat cards, per-card links, bottom bodies grid', () => {
    const rule = (view) => {
      const v = code(view);
      for (const gone of ['All exams', 'publishedExams', 'draftExams', 'Guides and sources', 'Manage exam', 'Advanced: use a different logo', 'data-exam-card', 'ConductingBodiesPanel', 'grid-cols-3']) assert(!v.includes(gone), `still there: ${gone}`);
      assert((v.match(/<Link href=\{manageHref\(exam\)\}/g) || []).length === 2, 'name + Manage button → Manage');
      assert(/aria-label=\{`Manage \$\{exam\.title\}`\}/.test(v), 'Manage button names its exam');
    };
    rule(read(VIEW));
    fires(() => rule(read(VIEW) + '\n<span>All exams</span>'), 'stat card back');
    fires(() => rule(read(VIEW) + '\n<Link href={guidesHref(exam)}>Guides and sources</Link>'), 'per-row guides link back');
    return 'ok';
  });

  // ---------------------------------------------------------------- X-09
  await test('X-09 sort: live first, then category order, then name; counts follow the other filters', () => {
    const rule = (core) => {
      const r = core.applyExamFilters(ROWS, core.parseExamFilters({}));
      assert(JSON.stringify(r.rows.map((x) => x.slug)) === JSON.stringify(['army-gd', 'ssc-cgl', 'ssc-chsl', 'ssc-mts']), `order ${r.rows.map((x) => x.slug)}`);
      assert(JSON.stringify(r.counts) === JSON.stringify({ all: 4, live: 1, draft: 3 }), `counts ${JSON.stringify(r.counts)}`);
      const d = core.applyExamFilters(ROWS, core.parseExamFilters({ status: 'draft', q: 'ssc' }));
      assert(d.rows.length === 3 && JSON.stringify(d.counts) === JSON.stringify({ all: 3, live: 0, draft: 3 }), 'draft + search');
    };
    rule(CORE_MOD);
    fires(() => rule(loader({}, { [CORE]: read(CORE).replace('Number(b.isActive) - Number(a.isActive) ||', '') })(CORE)), 'live-first removed');
    return 'ok';
  });

  // ---------------------------------------------------------------- X-10
  await test('X-10 loader: Setup definitions, internal = category is_internal, failures honest', async () => {
    const E1 = 'e1', E2 = 'e2';
    const tables = (over = {}) => ({
      exams: { data: [
        { id: E1, title: 'SSC CGL', slug: 'ssc-cgl', is_active: true, category_id: 'c1', logo_override_path: null, logo_override_alt: null, conducting_org: { id: 'o1', name: 'SSC', logo_path: 'orgs/o1/x.webp', logo_alt: 'SSC' } },
        { id: E2, title: 'QA', slug: 'qa-syllabus-test', is_active: false, category_id: 'cq', logo_override_path: null, logo_override_alt: null, conducting_org: [{ id: 'o1', name: 'SSC', logo_path: null, logo_alt: null }] },
      ] },
      exam_categories: { data: [{ id: 'c1', name: 'SSC', display_order: 1, is_internal: false }, { id: 'cq', name: 'Internal QA', display_order: 99, is_internal: true }] },
      exam_cycles: { data: [{ id: 'y2026', exam_id: E1, cycle_year: 2026, exam_patterns: [{ id: 'p', is_active: true }] }, { id: 'y2025', exam_id: E1, cycle_year: 2025, exam_patterns: [] }, { id: 'q1', exam_id: E2, cycle_year: 2026, exam_patterns: [{ id: 'p2', is_active: false }] }] },
      exam_syllabus_versions: { data: [{ exam_id: E1 }] },
      questions: { count: { [E1]: 12, [E2]: 0 } },
      mock_templates: { data: [{ id: 't1', exam_id: E1 }, { id: 't2', exam_id: E2 }] },
      mock_tests: { data: [{ id: 'm1', template_id: 't1' }, { id: 'm2', template_id: 't1' }] },
      exam_knowledge_documents: { data: [{ exam_id: E1, status: 'PUBLISHED', current_published_version_id: 'v' }, { exam_id: E1, status: 'DRAFT', current_published_version_id: null }] },
      ...over,
    });
    const seen = [];
    const makeDb = (t) => ({
      from(table) {
        const st = { table, filters: [] };
        const b = {
          select(cols, opts) { st.cols = cols; st.head = opts && opts.head; return b; },
          in(c, v) { st.filters.push(['in', c, v]); return b; },
          eq(c, v) { st.filters.push(['eq', c, v]); return b; },
          order() { return b; },
          range() { return b; },
          then(res, rej) {
            seen.push(st);
            const conf = t[table];
            if (!conf || conf.error) return Promise.resolve({ data: null, error: { message: 'x' }, count: null }).then(res, rej);
            if (st.head) {
              const id = (st.filters.find((f) => f[0] === 'eq' && f[1] === 'exam_id') || [])[2];
              return Promise.resolve({ data: null, error: null, count: conf.count[id] ?? 0 }).then(res, rej);
            }
            return Promise.resolve({ data: conf.data, error: null }).then(res, rej);
          },
        };
        return b;
      },
    });
    const load = (t) => loader({ 'server-only': {}, '@/lib/supabase/server': { createAdminServerSupabaseClient: () => makeDb(t) } })(LOADER);
    const rows = await load(tables()).loadAdminExamsList();
    const cgl = rows.find((r) => r.slug === 'ssc-cgl');
    const qa = rows.find((r) => r.slug === 'qa-syllabus-test');
    assert(JSON.stringify(cgl.setup) === JSON.stringify({ pattern: true, syllabus: true, questions: 12, mocks: 2 }), `cgl setup ${JSON.stringify(cgl.setup)}`);
    assert(JSON.stringify(qa.setup) === JSON.stringify({ pattern: false, syllabus: false, questions: 0, mocks: 0 }), `qa setup ${JSON.stringify(qa.setup)} (inactive pattern does not count)`);
    assert(cgl.cycle && cgl.cycle.year === 2026 && cgl.guides === 1 && !cgl.isInternal && qa.isInternal && cgl.category.name === 'SSC', 'cycle / guides / internal / category');
    const f = (table, kind, col, val) => seen.some((s) => s.table === table && s.filters.some((x) => x[0] === kind && x[1] === col && (val === undefined || x[2] === val)));
    assert(f('exam_syllabus_versions', 'eq', 'status', 'PUBLISHED') && f('exam_syllabus_versions', 'eq', 'is_active', true), 'syllabus = PUBLISHED + is_active');
    assert(f('questions', 'eq', 'status', 'PUBLISHED') && seen.some((s) => s.table === 'questions' && s.head), 'questions = PUBLISHED, exact head count');
    assert(f('mock_tests', 'eq', 'status', 'published') && f('mock_tests', 'eq', 'is_dynamic', false), 'mocks = published, not dynamic');
    // failures: a setup read failing → null; the exams read failing → throws
    const partial = await load(tables({ questions: { error: true }, mock_templates: { error: true }, exam_syllabus_versions: { error: true }, exam_cycles: { error: true } })).loadAdminExamsList();
    assert(partial.every((r) => r.setup.questions === null && r.setup.mocks === null && r.setup.syllabus === null && r.setup.pattern === null), 'failed reads → null');
    await firesAsync(() => load(tables({ exams: { error: true } })).loadAdminExamsList(), 'exams read failure must throw');
    // negative control: a loader counting every question (not only published) is caught
    const brokenSrc = read(LOADER).replace('.eq("exam_id", id).eq("status", "PUBLISHED")', '.eq("exam_id", id)');
    seen.length = 0;
    await loader({ 'server-only': {}, '@/lib/supabase/server': { createAdminServerSupabaseClient: () => makeDb(tables()) } }, { [LOADER]: brokenSrc })(LOADER).loadAdminExamsList();
    fires(() => assert(f('questions', 'eq', 'status', 'PUBLISHED'), 'x'), 'unpublished questions counted');
    return 'pattern ✓ syllabus ✓ 12 Q 2 mocks; failures → —';
  });

  console.log(`\nADMIN-UX-3 offline: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
