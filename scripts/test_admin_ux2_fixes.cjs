#!/usr/bin/env node
/**
 * ADMIN-UX-2 · syllabus fixes (owner decision 134) + scrollbars (owner decision 135) — offline gate. No network, no DB.
 * Each rule runs on the real source AND on a broken copy (negative control: the rule must fire).
 *   F-01 one path per page: the top bar path links every part except the current page (aria-current="page"); the
 *        section bar and the admin pages draw no second breadcrumb (back links that add context stay)
 *   F-02 exam picker logic: search (every word, title or category), category filter, grouping by category, "Recent"
 *        (cleaned: known ids only, no repeats, at most 5; the newest first)
 *   F-03 internal (QA) exams never reach the picker list (the exam category's is_internal, as on /admin/exams); a direct
 *        ?exam= link to one still opens it (D3)
 *   F-04 the picker: combobox + listbox ARIA, arrows / Home / End / Enter / Esc, Recent in localStorage inside try/catch,
 *        an admin path only, and the no-JS fallback (GET form + labelled native select + submit) rendered on the server
 *   F-05 no-syllabus steps: 1 Add the exam pattern (Create pattern prefilled + back here; "Add a cycle first" without a
 *        cycle; ✓ when a pattern exists), 2 Build the syllabus (Add subjects disabled until a pattern; admin only)
 *   F-06 "New draft" menu: no pattern → "Add subjects from pattern" disabled with "Needs a pattern first · Create
 *        pattern"; "Copy of published" disabled when nothing is published
 *   F-07 returnTo: only a relative "/admin/" path (no "//", scheme, backslash, encoded tricks, ".."); checked on the
 *        server (patterns page) before New pattern uses it; anything else is ignored
 *   F-08 scrollbars (decision 135): the thin / soft rules + tokens exist, the dark sidebar thumb, nothing under forced
 *        colours, and no overflow / scroll rule changed (globals.css overflow declarations pinned; the block has none)
 *   F-09 pill tabs (decision 136, DESIGN_SYSTEM §17): one shared component — no underline; active tint + blue text,
 *        weight 600; 12 px count; 10 px radius; 8 / 14 px padding; 48 px (PILL-TABS-48); the row scrolls in its own box; route tabs
 *        stay links with aria-current; in-page tabs are ARIA tabs (roving tabindex, arrows wrap, Home / End); light and
 *        dark pairs ≥ 4.5:1 from the tokens; used by the section bar and the syllabus version page
 * Run: node scripts/test_admin_ux2_fixes.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
// RBAC-FIX R-A: viewers are `can` functions built from the presets in lib/auth/permissions.ts
const { readPresets } = require('./lib/rbac-access-fixture.cjs');
const RBAC = readPresets(ROOT);
const canOf = (keys) => { const s = new Set(keys); return (k) => s.has(k); };
const STAFF = canOf(RBAC.presets.staff.permissions);
const ADMIN = canOf(RBAC.presets.admin.permissions);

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
/** the rule must fire on the broken copy */
const fires = (rule, label) => {
  let threw = false;
  try {
    rule();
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

const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const h = React.createElement;

const NAV_FILE = 'lib/admin/nav.ts';
const TOP = 'components/admin/admin-top-header.tsx';
const BAR = 'components/admin/admin-section-bar.tsx';
const CORE = 'lib/admin/exam-picker-core.ts';
const PICKER = 'components/admin/exam-picker/exam-picker.tsx';
const PAGE = 'app/(site)/admin/syllabus/page.tsx';
const SETUP = 'lib/syllabus/setup.ts';
const STEPS = 'components/admin/syllabus/setup-steps.tsx';
const MENU = 'components/admin/syllabus/new-draft-menu.tsx';
const RT = 'lib/admin/return-to.ts';
const PAT_PAGE = 'app/(site)/admin/mock-tests/patterns/page.tsx';
const PAT_MGR = 'components/admin/admin-patterns-manager.tsx';
const CSS = 'app/globals.css';

const STUBS = {
  'next/link': { __esModule: true, default: ({ href, children, prefetch, ...p }) => h('a', { href, ...p }, children) },
  'next/navigation': { useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => '/admin/syllabus' },
};
const EXAMS = [
  { id: 'e1', title: 'SSC CGL', isActive: true, categoryId: 'c-ssc', categoryName: 'SSC', categoryOrder: 1 },
  { id: 'e2', title: 'SSC MTS', isActive: false, categoryId: 'c-ssc', categoryName: 'SSC', categoryOrder: 1 },
  { id: 'e3', title: 'Delhi Police Constable', isActive: false, categoryId: 'c-pol', categoryName: 'Police', categoryOrder: 2 },
  { id: 'e4', title: 'RRB NTPC', isActive: true, categoryId: 'c-rly', categoryName: 'Railway', categoryOrder: 4 },
  { id: 'e5', title: 'Agniveer Vāyu', isActive: true, categoryId: 'c-def', categoryName: 'Defence', categoryOrder: 3 },
  { id: 'e6', title: 'Loose exam', isActive: false, categoryId: null, categoryName: null, categoryOrder: 0 },
];
const ids = (list) => list.map((e) => e.id).join(',');

(async () => {
  // ---------------------------------------------------------------- F-01
  await test('F-01 one path per page: top bar parts are links (last = current page); no second breadcrumb on admin pages', () => {
    const rule = (top, bar, navSrc, pages) => {
      const NAV = loader({}, { [NAV_FILE]: navSrc })(NAV_FILE);
      const nav = NAV.visibleNav(ADMIN, { ADAPTIVE: true, LIVE_TESTS: true, SUPPORT: true, PAYMENTS: true });
      for (const p of ['/admin/syllabus', '/admin/exams/knowledge', '/admin/mock-tests/patterns', '/admin/questions/review']) {
        const c = NAV.breadcrumbs(p, nav);
        assert(c.length >= 1 && c.slice(0, -1).every((x) => typeof x.href === 'string' && x.href.startsWith('/admin')), `${p}: every part but the last links (${JSON.stringify(c)})`);
        for (let i = 1; i < c.length; i++) assert(c[i].label !== c[i - 1].label, `${p}: a label repeats`);
      }
      assert(/<nav aria-label="Breadcrumb"[^>]*data-admin-location=""/.test(top) && /const crumbs = breadcrumbs\(pathname, nav\);/.test(top), 'top bar renders the path');
      assert(/\{last \|\| !c\.href \? \(\s*<span aria-current=\{last \? "page" : undefined\}/.test(top) && /<Link href=\{c\.href\}/.test(top), 'links except the current page');
      assert(!/aria-label="Breadcrumb"/.test(bar) && !/breadcrumbs\(/.test(bar), 'the section bar has no breadcrumb');
      assert(/if \(tabs\.length <= 1 && actions\.length === 0\) return null;/.test(bar), 'an empty section bar is not drawn');
      const dup = Object.entries(pages).filter(([, s]) => /aria-label="Breadcrumb"|\{" › "\}|› Subtopics/.test(s)).map(([f]) => f);
      assert(dup.length === 0, `in-page breadcrumbs left: ${dup.join(', ')}`);
    };
    const pages = {};
    const walk = (d) => {
      for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
        const rel = `${d}/${e.name}`;
        if (e.isDirectory()) walk(rel);
        else if (/\.tsx$/.test(e.name) && rel !== TOP && !/design-system-preview/.test(rel)) pages[rel] = read(rel).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
      }
    };
    walk('components/admin');
    walk('app/(site)/admin');
    const top = read(TOP);
    const bar = read(BAR);
    const navSrc = read(NAV_FILE);
    rule(top, bar, navSrc, pages);
    fires(() => rule(top.replace('{last || !c.href ? (', '{!c.href ? ('), bar, navSrc, pages), 'the current page rendered as a link');
    fires(() => rule(top, bar, navSrc.replace('href: a.group.items[0]?.href ?? null', 'href: null'), pages), 'group part not a link');
    fires(() => rule(top, bar.replace('return (\n    <div className="mb-5', 'return (\n    <div aria-label="Breadcrumb" className="mb-5'), navSrc, pages), 'section bar breadcrumb back');
    const sub = 'components/admin/questions/subtopic-map-review.tsx';
    fires(() => rule(top, bar, navSrc, { ...pages, [sub]: pages[sub] + '\n<p>Questions › Subtopics</p>' }), 'an in-page crumb returns');
    return `${Object.keys(pages).length} admin files scanned`;
  });

  // ---------------------------------------------------------------- F-02
  await test('F-02 picker logic: search, category filter, grouping, Recent', () => {
    const rule = (src) => {
      const C = loader({}, { [CORE]: src })(CORE);
      assert(ids(C.filterExams(EXAMS, 'ssc', null)) === 'e1,e2', 'search by title');
      assert(ids(C.filterExams(EXAMS, 'police', null)) === 'e3', 'search by category');
      assert(ids(C.filterExams(EXAMS, 'vayu', null)) === 'e5' && ids(C.filterExams(EXAMS, 'SSC  mts', null)) === 'e2', 'every word, case + accents ignored');
      assert(ids(C.filterExams(EXAMS, '', 'c-ssc')) === 'e1,e2' && ids(C.filterExams(EXAMS, 'cgl', 'c-pol')) === '', 'category filter');
      const g = C.groupExams(EXAMS);
      assert(g.map((x) => x.label).join('|') === 'SSC|Police|Defence|Railway|Other' && ids(g[0].exams) === 'e1,e2', `grouped in category order: ${g.map((x) => x.label)}`);
      assert(C.pickerCategories(EXAMS).map((c) => c.name).join('|') === 'SSC|Police|Defence|Railway', 'chips');
      const known = new Set(EXAMS.map((e) => e.id));
      assert(ids(C.cleanRecent(['e3', 'x', 'e3', 7, 'e1'], known).map((id) => ({ id }))) === 'e3,e1' && C.cleanRecent('e1', known).length === 0 && C.cleanRecent(null, known).length === 0, 'Recent cleaned');
      let r = [];
      for (const id of ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e2']) r = C.pushRecent(r, id);
      assert(r.join(',') === 'e2,e6,e5,e4,e3' && r.length === C.RECENT_MAX && C.RECENT_MAX === 5, `Recent: newest first, max 5 (${r})`);
    };
    const src = read(CORE);
    rule(src);
    fires(() => rule(src.replace('if (categoryId && e.categoryId !== categoryId) return false;', '')), 'category filter removed');
    fires(() => rule(src.replace('words.every((w) => hay.includes(w))', 'words.some((w) => hay.includes(w))')), 'any word instead of every word');
    fires(() => rule(src.replace('return [id, ...list.filter((x) => x !== id)].slice(0, RECENT_MAX);', 'return [id, ...list.filter((x) => x !== id)];')), 'Recent not capped');
  });

  // ---------------------------------------------------------------- F-03
  await test('F-03 internal (QA) exams never reach the picker list; a direct ?exam= link still opens one (D3)', () => {
    const rule = (p) => {
      assert(/\.from\("exam_categories"\)\.select\("id, name, display_order, is_internal"\)/.test(p), 'reads the category flag');
      assert(/const isInternal = \(e: \{ category_id: string \| null \}\) => Boolean\(e\.category_id && catOf\.get\(e\.category_id\)\?\.is_internal\);/.test(p), 'the /admin/exams rule');
      assert(/const examList = allExams\.filter\(\(e\) => !isInternal\(e\)\);/.test(p), 'internal exams left out');
      assert(/const pickerExams = \[\.\.\.examList, \.\.\.\(selected && isInternal\(selected\) \? \[selected\] : \[\]\)\]\.map\(toPicker\);/.test(p), 'only the opened internal exam is added');
      assert(/<ExamPicker exams=\{pickerExams\}/.test(p) && /examList\.find\(\(e\) => e\.is_active\) \?\? examList\[0\]/.test(p), 'the picker and the default exam use the filtered list');
      // RBAC-FIX R-A: the guard names syllabus.edit (was allowStaff: true) — still a staff + admin page
      assert(/const ctx = await requireAdminPage\(\{ permission: "syllabus\.edit", path: "\/admin\/syllabus" \}\);/.test(p) && STAFF('syllabus.edit') && ADMIN('syllabus.edit') && p.indexOf('requireAdminPage') < p.indexOf('exam_categories'), 'reads after the guard');
    };
    const p = read(PAGE);
    rule(p);
    fires(() => rule(p.replace('const examList = allExams.filter((e) => !isInternal(e));', 'const examList = allExams;')), 'internal exams listed');
    fires(() => rule(p.replace('<ExamPicker exams={pickerExams}', '<ExamPicker exams={allExams.map(toPicker)}')), 'picker fed the unfiltered list');
  });

  // ---------------------------------------------------------------- F-04
  await test('F-04 picker: combobox/listbox ARIA, keys, Recent try/catch, admin path only; no-JS fallback renders', () => {
    const rule = (src) => {
      for (const re of [/role="combobox"/, /aria-controls=\{listId\}/, /aria-activedescendant=\{active \? optionId\(active\) : undefined\}/, /role="listbox"/, /role="option"/, /aria-selected=\{isSelected\}/, /const isSelected = !isAll && valueOf\(e\) === value;/, /aria-expanded=\{open\}/, /aria-live="polite"/, /aria-pressed=\{on\}/])
        assert(re.test(src), `ARIA: ${re}`);
      for (const k of ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', 'Escape']) assert(new RegExp(`e\\.key === "${k}"`).test(src), `key ${k}`);
      assert(/try \{\s*setRecent\(cleanRecent\(JSON\.parse\(window\.localStorage\.getItem\(RECENT_KEY\)/.test(src) && /try \{\s*const next = pushRecent\(recent, id\);\s*window\.localStorage\.setItem/.test(src), 'storage read and write inside try/catch');
      assert(/export type AdminPath = `\/admin\/\$\{string\}`;/.test(src) && /action: AdminPath;/.test(src) && /const href: AdminPath =/.test(src), 'navigates to an admin path only');
      assert(/<StatusTag live=\{e\.isActive\} \/>/.test(src) && !/\(inactive\)/.test(src), 'Live / Draft tags, no "(inactive)"');
      const P = loader(STUBS, { [PICKER]: src })(PICKER);
      const html = renderToStaticMarkup(h(P.ExamPicker, { exams: EXAMS, selectedId: 'e2', action: '/admin/syllabus' }));
      const form = (html.match(/<form [^>]*>/) || [''])[0];
      assert(/method="get"/.test(form) && /action="\/admin\/syllabus"/.test(form) && /data-exam-picker-fallback=""/.test(form), 'GET form');
      const sel = html.match(/<label for="([^"]+)"[^>]*>Exam<\/label>[\s\S]*?<select id="([^"]+)" name="exam"/);
      assert(sel && sel[1] === sel[2], 'labelled native select named exam');
      assert(/<button type="submit"[^>]*>Show<\/button>/.test(html), 'submit button');
      assert((html.match(/<option /g) || []).length === EXAMS.length && /<optgroup label="SSC">/.test(html) && /SSC MTS · Draft<\/option>/.test(html), 'every exam, grouped, with its tag');
    };
    const src = read(PICKER);
    rule(src);
    fires(() => rule(src.replace('if (!enhanced) {', 'if (false) {')), 'no fallback before hydration / without JS');
    fires(() => rule(src.replace(/try \{\s*const next = pushRecent/, '{\n      const next = pushRecent')), 'storage write without try');
    fires(() => rule(src.replace('} else if (e.key === "Escape") {', '} else if (e.key === "Esc") {')), 'Escape not handled');
  });

  // ---------------------------------------------------------------- F-05
  await test('F-05 no-syllabus steps: Create pattern (prefilled, back here) → Add subjects (disabled until a pattern; admin)', () => {
    const rule = (setupSrc, stepsSrc) => {
      const L = loader(STUBS, { [SETUP]: setupSrc, [STEPS]: stepsSrc });
      const S = L(SETUP);
      const { SyllabusSetupSteps } = L(STEPS);
      const base = { examId: 'e2', examSlug: 'ssc-mts', isAdmin: true };
      const none = S.buildSyllabusSetup({ ...base, cycles: [], patternCycleIds: new Set() });
      assert(!none.hasCycle && none.createPatternHref === null && none.addCycleHref === '/admin/exams/cycles?category=ssc-mts' && none.addSubjectsHref === null, 'no cycle → Add a cycle first (D5)');
      const noPat = S.buildSyllabusSetup({ ...base, cycles: [{ id: 'c27' }, { id: 'c26' }], patternCycleIds: new Set() });
      const back = encodeURIComponent('/admin/syllabus?exam=e2');
      assert(noPat.createPatternHref === `/admin/mock-tests/patterns?new=1&exam=e2&cycle=c27&returnTo=${back}` && noPat.addSubjectsHref === null && !noPat.hasPattern, `Create pattern prefilled: ${noPat.createPatternHref}`);
      const half = S.buildSyllabusSetup({ ...base, cycles: [{ id: 'c27' }, { id: 'c26' }], patternCycleIds: new Set(['c27']) });
      assert(half.hasPattern && half.addSubjectsHref === '/admin/syllabus/exams/e2' && /cycle=c26/.test(half.createPatternHref), 'pattern → Add subjects; next pattern goes to the cycle without one');
      const staff = S.buildSyllabusSetup({ ...base, isAdmin: false, cycles: [{ id: 'c27' }], patternCycleIds: new Set(['c27']) });
      assert(staff.addSubjectsHref === null && staff.createPatternHref !== null, 'staff: no Add subjects (D4)');
      const r = (setup) => renderToStaticMarkup(h(SyllabusSetupSteps, { examTitle: 'SSC MTS', setup }));
      const a = r(noPat);
      assert(/SSC MTS has no syllabus yet/.test(a) && /data-create-pattern=""[^>]*>Create pattern|href="\/admin\/mock-tests\/patterns\?new=1[^"]*"[^>]*data-create-pattern=""/.test(a), 'step 1: Create pattern');
      assert(/<button type="button"[^>]*disabled=""[^>]*data-add-subjects=""/.test(a) && /opens after step 1/.test(a) && !/data-done/.test(a), 'step 2 disabled until step 1');
      const b = r(half);
      assert(/data-setup-step="1" data-done="true"/.test(b) && /\(done\)/.test(b) && !/data-create-pattern/.test(b) && /<a href="\/admin\/syllabus\/exams\/e2"[^>]*data-add-subjects=""/.test(b), 'step 1 ✓, step 2 a link');
      const c = r(staff);
      assert(/An admin builds the syllabus/.test(c) && !/data-add-subjects/.test(c), 'staff note instead of the button');
      assert(/data-add-cycle-first=""/.test(r(none)) && !/data-create-pattern/.test(r(none)), 'no cycle: Add a cycle first');
    };
    const setupSrc = read(SETUP);
    const stepsSrc = read(STEPS);
    rule(setupSrc, stepsSrc);
    fires(() => rule(setupSrc.replace('addSubjectsHref: hasPattern && isAdmin ?', 'addSubjectsHref: isAdmin ?'), stepsSrc), 'Add subjects without a pattern');
    fires(() => rule(setupSrc.replace('&returnTo=${encodeURIComponent(back)}', ''), stepsSrc), 'no way back');
    fires(() => rule(setupSrc, stepsSrc.replace('disabled aria-describedby="setup-step2-note"', 'aria-describedby="setup-step2-note"')), 'step 2 not disabled');
  });

  // ---------------------------------------------------------------- F-06
  await test('F-06 New draft menu: "Needs a pattern first · Create pattern"; Copy of published disabled when nothing is published', () => {
    const real = loader(STUBS)('components/admin/syllabus/syllabus-ui.tsx');
    const menuStubs = {
      ...STUBS,
      '@/components/admin/syllabus/syllabus-ui': { ...real, Disclosure: ({ children }) => h('div', null, children(() => {})) },
      '@/components/admin/syllabus/import-draft': { SyllabusImportDraft: () => null },
      '@/app/(site)/admin/syllabus/actions': { createSyllabusDraftAction: async () => ({ ok: true, versionId: 'x' }) },
    };
    const S = loader({})(SETUP);
    const noPat = S.buildSyllabusSetup({ examId: 'e2', examSlug: 'ssc-mts', isAdmin: true, cycles: [{ id: 'c27' }], patternCycleIds: new Set() });
    const withPat = S.buildSyllabusSetup({ examId: 'e2', examSlug: 'ssc-mts', isAdmin: true, cycles: [{ id: 'c27' }], patternCycleIds: new Set(['c27']) });
    const rule = (src) => {
      const { NewDraftMenu } = loader(menuStubs, { [MENU]: src })(MENU);
      const r = (setup, versions = []) => renderToStaticMarkup(h(NewDraftMenu, { exam: { id: 'e2', slug: 'ssc-mts', title: 'SSC MTS' }, cycles: [{ id: 'c27', cycle_year: 2027 }], versions, isAdmin: true, setup }));
      const a = r(noPat);
      assert(/aria-disabled="true" data-exam-intake-entry="" data-disabled=""/.test(a) && /Needs a pattern first/.test(a) && /href="\/admin\/mock-tests\/patterns\?new=1[^"]*"[^>]*data-menu-create-pattern=""[^>]*>Create pattern/.test(a), 'no pattern: disabled + Create pattern');
      assert(!/href="\/admin\/syllabus\/exams\/e2"/.test(a), 'no dead link to exam by exam');
      assert(/<button type="button"[^>]*disabled=""[^>]*data-copy-published=""/.test(a) && /Nothing is published yet\./.test(a), 'Copy of published disabled + why');
      const b = r(withPat);
      assert(/<a href="\/admin\/syllabus\/exams\/e2"[^>]*data-exam-intake-entry=""/.test(b) && !/Needs a pattern first/.test(b), 'with a pattern: the link');
    };
    const src = read(MENU);
    rule(src);
    fires(() => rule(src.replace('{setup && !setup.hasPattern ? (', '{false ? (')), 'dead link shown without a pattern');
    fires(() => rule(src.replace('disabled={pending || !published} onClick={() => createDraft(true)}', 'disabled={pending} onClick={() => createDraft(true)}')), 'Copy of published enabled with nothing published');
  });

  // ---------------------------------------------------------------- F-07
  await test('F-07 returnTo: relative /admin/ paths only, checked on the server; anything else ignored', () => {
    const GOOD = ['/admin/syllabus?exam=6f1c2b1e-0000-4000-8000-000000000001', '/admin/syllabus', '/admin/mock-tests/patterns?category=ssc-cgl&new=1'];
    const BAD = [
      'https://evil.example/admin/x', 'http://localhost/admin/x', '//evil.example/admin/x', '/\\evil.example', '\\\\evil.example', '/admin//evil.example',
      '/admin/%2F%2Fevil.example', '/admin/%2f%2fevil', '/admin/%5Cevil', '/admin/%5cevil', 'javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x',
      '/admin/../account', '/admin/%2e%2e/account', '/admin/./x', 'admin/syllabus', '/adminx/y', '/admin', '/', '/dashboard', '/admin/x y', '/admin/x\nLocation: //e',
      '/admin/%0d%0aSet-Cookie:x', '/admin/%00', '/admin/x#frag', '/admin/http:%2F%2Fevil', '/admin/x"onmouseover', '/admin/<script>', '', ' /admin/x', null, undefined, 42, {}, ['/admin/x'],
      '/admin/%E0%A4%A', '/admin/' + 'a'.repeat(600),
    ];
    const rule = (src, page, mgr) => {
      const { safeAdminReturnTo } = loader({}, { [RT]: src })(RT);
      for (const g of GOOD) assert(safeAdminReturnTo(g) === g, `refused a good path: ${g}`);
      const leaked = BAD.filter((b) => safeAdminReturnTo(b) !== null);
      assert(leaked.length === 0, `accepted: ${JSON.stringify(leaked)}`);
      assert(/const returnTo = safeAdminReturnTo\(params\.returnTo\);/.test(page) && /returnTo=\{returnTo\}/.test(page) && !/params\.returnTo(?!\);)/.test(page.replace('safeAdminReturnTo(params.returnTo)', '')), 'the page passes only the checked value');
      assert(/const prefillExam = categories\.find\(\(c\) => c\.id === params\.exam\)\?\.id \?\? null;/.test(page) && /c\.id === params\.cycle && c\.examId === prefillExam/.test(page), 'prefill uses known ids only');
      assert(/if \(returnTo\) router\.push\(returnTo\);/.test(mgr) && !/window\.location|useSearchParams|URLSearchParams/.test(mgr), 'the manager navigates only to the checked returnTo (never reads the address itself)');
      // RBAC-FIX R-A: the guard names mocks.edit (was allowStaff: true) — still a staff + admin page
      assert(/await requireAdminPage\(\{ permission: "mocks\.edit", path: "\/admin\/mock-tests\/patterns" \}\);/.test(page) && STAFF('mocks.edit') && ADMIN('mocks.edit'), 'patterns page guard unchanged');
    };
    const src = read(RT);
    const page = read(PAT_PAGE);
    const mgr = read(PAT_MGR);
    rule(src, page, mgr);
    fires(() => rule(src.replace('  if (value.includes("//")) return null;\n', '').replace('decoded.includes("//") || ', ''), page, mgr), 'double slash allowed');
    fires(() => rule(src.replace('decoded.includes("\\\\") || ', '').replace('if (!/^[A-Za-z0-9\\-._~/?=&%+,]+$/.test(value)) return null;', ''), page, mgr), 'backslash allowed');
    fires(() => rule(src.replace('  if (/(^|\\/)\\.\\.?(\\/|$|\\?)/.test(decoded.split("?")[0])) return null;\n', ''), page, mgr), 'parent segment allowed');
    fires(() => rule(src, page.replace('const returnTo = safeAdminReturnTo(params.returnTo);', 'const returnTo = params.returnTo ?? null;'), mgr), 'unchecked returnTo passed on');
    fires(() => rule(src, page, mgr.replace('if (returnTo) router.push(returnTo);', 'if (returnTo) router.push(new URLSearchParams(window.location.search).get("returnTo") ?? returnTo);')), 'client reads the raw value');
    return `${GOOD.length} good, ${BAD.length} refused`;
  });

  // ---------------------------------------------------------------- F-08
  await test('F-08 scrollbars (decision 135): thin / soft tokens, dark sidebar, nothing under forced colours, no overflow change', () => {
    const rule = (css) => {
      const at = css.indexOf('SCROLLBARS (owner decision 135');
      assert(at > 0, 'the scrollbar block exists');
      const block = css.slice(at);
      for (const re of [
        /--scrollbar-thumb: #c9cdd6;/, /--scrollbar-thumb-hover: #8c93a3;/, /--scrollbar-surface: var\(--color-surface\);/,
        /\.studio-sidebar \{\s*--scrollbar-thumb: rgba\(255, 255, 255, 0\.28\);/,
        /@media not \(forced-colors: active\) \{\s*\* \{\s*scrollbar-width: thin;\s*scrollbar-color: var\(--scrollbar-thumb\) transparent;/,
        /::-webkit-scrollbar \{\s*width: 8px;\s*height: 8px;/, /::-webkit-scrollbar-track \{\s*background: transparent;/,
        /::-webkit-scrollbar-thumb \{\s*background: var\(--scrollbar-thumb\);\s*border-radius: 99px;\s*border: 2px solid var\(--scrollbar-surface\);/,
        /::-webkit-scrollbar-thumb:hover \{\s*background: var\(--scrollbar-thumb-hover\);/, /::-webkit-scrollbar-button \{\s*display: none;/,
      ])
        assert(re.test(block), `scrollbar rule: ${re}`);
      // every styling rule sits inside the forced-colours exclusion
      const media = block.indexOf('@media not (forced-colors: active)');
      assert(media > 0 && block.indexOf('scrollbar-width: thin;') > media && block.indexOf('::-webkit-scrollbar {') > media && block.indexOf('::-webkit-scrollbar-thumb {') > media, 'all styling excluded under forced colours');
      assert(/@layer base \{/.test(block.slice(0, media)), 'base layer: a component that hides its own bar still wins');
      // look only: no overflow / scroll behaviour in the block, and the file's overflow declarations are unchanged (2)
      assert(!/\boverflow|scroll-behavior|overscroll|scroll-snap|position:\s*(fixed|sticky)|\bheight:\s*100/.test(block.slice(block.indexOf('@layer base {')).replace(/\/\*[\s\S]*?\*\//g, '').replace(/::-webkit-scrollbar[\w-]*|scrollbar-[\w-]+|--scrollbar[\w-]+/g, '')), 'no scroll behaviour in the block');
      assert((css.match(/^\s*overflow(-x|-y)?\s*:/gm) || []).length === 2, 'globals.css overflow declarations unchanged (2)');
    };
    const css = read(CSS);
    rule(css);
    fires(() => rule(css.replace('@media not (forced-colors: active) {', '@media all {')), 'forced colours not excluded');
    fires(() => rule(css.replace('    * {\n      scrollbar-width: thin;', '    * {\n      overflow: auto;\n      scrollbar-width: thin;')), 'an overflow rule added');
    fires(() => rule(css.replace('--scrollbar-thumb: rgba(255, 255, 255, 0.28);', '--scrollbar-thumb: #c9cdd6;')), 'sidebar thumb not light on navy');
    const player = read('app/(site)/mock-tests/[id]/take/player-client.tsx');
    assert(/\[scrollbar-width:thin\]/.test(player), 'the exam player keeps its own scrollbar utility');
  });

  await test('F-09 pill tabs (decision 136): no underline, tint + blue, 12 px count, 10 px radius, 48 px, ARIA tabs, ≥ 4.5:1 light + dark', () => {
    const PILLS = 'components/admin/pill-tabs.tsx';
    const EDITOR = 'components/admin/syllabus/syllabus-editor.tsx';
    const lum = (hex) => {
      const c = hex.replace('#', '').match(/../g).map((x) => parseInt(x, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
    const rule = (src, css, bar, editor) => {
      const cls = (src.match(/export function pillTabClass[\s\S]*?\n\}/) || [''])[0];
      assert(cls, 'pillTabClass');
      assert(!/border-b|underline|decoration-/.test(cls), 'no underline');
      assert(/rounded-\[10px\]/.test(cls) && /px-3\.5 py-2/.test(cls) && /min-h-12/.test(cls) && /text-body-sm/.test(cls), '10 px radius, 8 / 14 px padding, 48 px, 14 px text');
      assert(/\? "bg-cl-blue-tint font-semibold text-cl-blue-text dark:bg-cl-tab-dark-tint dark:text-cl-blue-light"/.test(cls), 'active: tint + blue text, 600 (+ dark)');
      assert(/: "font-medium text-cl-slate hover:bg-cl-cloud[^"]*dark:text-cl-tab-dark-slate/.test(cls) && !/: "[^"]*\bbg-(?!cl-cloud|cl-charcoal-2)/.test(cls.split(': "')[1] || ''), 'inactive: slate, no background, cloud on hover (+ dark)');
      assert(/export function PillCount[\s\S]{0,160}text-caption/.test(src) && /--text-caption: 0\.75rem;/.test(css), 'count 12 px');
      assert(/export const pillRowClass = "[^"]*overflow-x-auto/.test(src) && /className=\{pillRowClass\}/.test(src), 'the row scrolls inside its own box');
      // route tabs: links with aria-current, no tab roles
      const route = src.slice(src.indexOf('export function PillRouteTabs'), src.indexOf('export interface PillTab '));
      assert(/<Link href=\{t\.href\} aria-current=\{on \? "page" : undefined\}/.test(route) && !/role="tab/.test(route), 'route tabs: links + aria-current');
      // in-page tabs: ARIA tabs
      const inpage = src.slice(Math.max(0, src.indexOf('export function PillTabs')));
      for (const re of [/role="tablist"/, /role="tab"/, /aria-selected=\{on\}/, /aria-controls=\{controls\}/, /tabIndex=\{t\.key === focusable \? 0 : -1\}/, /e\.key === "ArrowRight" \? \(i \+ 1\) % n/, /e\.key === "ArrowLeft" \? \(i - 1 \+ n\) % n/, /e\.key === "Home" \? 0/, /e\.key === "End" \? n - 1/, /\.focus\(\)/])
        assert(re.test(inpage), `ARIA tabs: ${re}`);
      // contrast from the tokens (light + dark)
      const tok = (n) => (css.match(new RegExp(`--color-${n}: (#[0-9a-f]{6});`, 'i')) || [])[1];
      for (const [fg, bg] of [['cl-blue-text', 'cl-blue-tint'], ['cl-slate', 'cl-white'], ['cl-slate', 'cl-cloud'], ['cl-blue-light', 'cl-tab-dark-tint'], ['cl-tab-dark-slate', 'cl-charcoal'], ['cl-tab-dark-slate', 'cl-charcoal-2']]) {
        assert(tok(fg) && tok(bg), `token ${fg} / ${bg}`);
        const r = ratio(tok(fg), tok(bg));
        assert(r >= 4.5, `${fg} on ${bg}: ${r.toFixed(2)}:1 < 4.5`);
      }
      // users
      assert(/<PillRouteTabs /.test(bar) && !/border-b-2/.test(bar), 'the section bar uses the route pills');
      assert(/<PillTabs\s[\s\S]{0,900}data-section-tabs=""/.test(editor) && !/rounded-t-control border-b-2/.test(editor), 'the version page section tabs use the pills');
    };
    const src = read(PILLS);
    const css = read(CSS);
    const bar = read(BAR);
    const editor = read(EDITOR);
    rule(src, css, bar, editor);
    // render: one selected tab, the only one in the tab order
    const P = loader(STUBS)(PILLS);
    const html = renderToStaticMarkup(h(P.PillTabs, { label: 'Sections', tabs: [{ key: 'a', label: 'A', count: '1/52' }, { key: 'b', label: 'B' }, { key: 'c', label: 'C' }], selected: 'b', onSelect: () => {}, controls: 'p' }));
    assert((html.match(/aria-selected="true"/g) || []).length === 1 && (html.match(/tabindex="0"/g) || []).length === 1 && /id="tab-b"[^>]*tabindex="0"|tabindex="0"[^>]*id="tab-b"/.test(html), 'render: one selected tab in the tab order');
    assert(/data-pill-count="">1\/52</.test(html), 'render: the count beside the name');
    const routes = renderToStaticMarkup(h(P.PillRouteTabs, { label: 'Mock tests pages', tabs: [{ href: '/admin/mock-tests', label: 'Tests' }, { href: '/admin/mock-tests/patterns', label: 'Patterns' }], current: '/admin/mock-tests/patterns' }));
    assert((routes.match(/aria-current="page"/g) || []).length === 1 && !/role="tab/.test(routes), 'render: route tabs are links, one current');
    // negative controls
    fires(() => rule(src.replace('"focus-ring inline-flex min-h-12', '"focus-ring inline-flex min-h-12 border-b-2'), css, bar, editor), 'an underline back');
    fires(() => rule(src.replace('rounded-[10px]', 'rounded-full'), css, bar, editor), 'not 10 px radius');
    fires(() => rule(src.replace('min-h-12', 'min-h-11'), css, bar, editor), 'under 48 px (back to 44)');
    fires(() => rule(src.replace('bg-cl-blue-tint font-semibold text-cl-blue-text', 'bg-cl-blue-tint font-semibold text-cl-blue'), css, bar, editor), 'active text not the readable blue');
    fires(() => rule(src.replace('<span className="text-caption', '<span className="text-body-sm'), css, bar, editor), 'count not 12 px');
    fires(() => rule(src.replace('export const pillRowClass = "flex min-w-0 max-w-full gap-1.5 overflow-x-auto', 'export const pillRowClass = "flex min-w-0 max-w-full gap-1.5 flex-wrap'), css, bar, editor), 'row does not scroll');
    fires(() => rule(src.replace('e.key === "Home" ? 0', 'e.key === "PageUp" ? 0'), css, bar, editor), 'no Home key');
    fires(() => rule(src.replace('<Link href={t.href} aria-current={on ? "page" : undefined}', '<Link href={t.href} role="tab" aria-current={on ? "page" : undefined}'), css, bar, editor), 'route tabs given tab roles');
    fires(() => rule(src, css.replace('--color-cl-tab-dark-tint: #262b4d;', '--color-cl-tab-dark-tint: #4a5290;'), bar, editor), 'dark active pair under 4.5:1');
    fires(() => rule(src, css.replace('--color-cl-tab-dark-slate: #a9aebb;', '--color-cl-tab-dark-slate: #5b6070;'), bar, editor), 'dark inactive text under 4.5:1');
    fires(() => rule(src, css, bar.replace('<PillRouteTabs ', '<OldTabs '), editor), 'section bar not on the pills');
    fires(() => rule(src, css, bar, editor.replace('<PillTabs', '<OldTabs')), 'version page not on the pills');
  });

  console.log(`\nADMIN-UX-2 fixes offline: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
