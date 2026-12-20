#!/usr/bin/env node
/**
 * ADMIN-UX-12 (owner design #148; Step 0 rulings D1–D5, 2026-12-14) — Admin › Tests › Mock tests + Patterns redesign.
 * Offline (no network, no database): reads the sources and runs the pure readiness module. Every rule has a negative
 * control (a broken copy that must fail).
 *
 *   U12-01 nav: Tests › Mock tests has exactly two tabs — "Mock tests" · "Patterns" — and NO Sections tab (D3)
 *   U12-02 the Sections page is gone; /admin/sections and /admin/mock-tests/sections 308 straight to Patterns (D4, no chain)
 *   U12-03 no "Bulk import" entry on Mock tests (BulkImportModal kept; Institutes keeps it) nor on a Patterns row;
 *          backlog MOCK-BULK-IMPORT-CLEANUP lists the files
 *   U12-04 readiness is never red: the bar has only green (ready) and orange (short); the rule = the build check's
 *          (PUBLISHED ≥ needed, never the bank); a pattern with no sections is never ready
 *   U12-05 risky steps are confirmed IN the page: no browser dialog in the three screens, the confirm is never a fixed overlay
 *   U12-06 "Add questions" opens ADMIN-UX-11's Add page (/admin/questions/add) on the exam + the section (D5, on the rebase)
 *   U12-07 D1: getAdminMockTests is admin-only (its callers are exactly the two guarded admin pages), lists drafts + updated_at
 *          + attempts in ONE query (embedded count; 2 queries in all with the templates read); the student mock list
 *          read keeps status = published
 *   U12-08 the pattern page: guard first, force-dynamic, an unknown / malformed id redirects to Patterns (never a 404)
 *   U12-09 New mock test: allowed with too few questions (warning), blocked ONLY for a pattern with no sections (the
 *          server's one refusal); publishing still goes through toggleMockTestPublishAction (fn_mock_publish)
 *   U12-10 no in-page breadcrumbs (ADMIN-UX-2-FIX F-01); Pattern from AI has no back link
 *   U12-11 registered in the CI offline list
 *   U12-12 a pattern with a choice group: a muted "Counts both language options" under its readiness bar (owner, screenshots)
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const exists = (f) => fs.existsSync(path.join(ROOT, f));

let passed = 0;
let failed = 0;
const test = (name, fn) => {
  try {
    const d = fn();
    passed++;
    console.log(`PASS ${name}${d ? ` — ${d}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}: ${e.message}`);
  }
};
const assert = (c, m) => {
  if (!c) throw new Error(m);
};
/** a negative control: the rule must throw on the broken input */
const fires = (fn, what) => {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  if (!threw) throw new Error(`negative control did not fire: ${what}`);
};
const swap = (s, a, b) => {
  if (!s.includes(a)) throw new Error(`negative-control anchor missing: ${a.slice(0, 70)}`);
  return s.replace(a, b);
};

const F = {
  nav: 'lib/admin/nav.ts',
  redirects: 'lib/admin/nav-redirects.ts',
  mocks: 'components/admin/admin-mock-tests-manager.tsx',
  patterns: 'components/admin/admin-patterns-manager.tsx',
  patternUi: 'components/admin/admin-sections-manager.tsx',
  fromAi: 'components/admin/patterns/pattern-from-ai.tsx',
  bar: 'components/admin/patterns/readiness-bar.tsx',
  confirm: 'components/admin/patterns/inline-confirm.tsx',
  menu: 'components/admin/patterns/row-menu.tsx',
  lib: 'lib/admin/pattern-readiness.ts',
  mocksPage: 'app/(site)/admin/mock-tests/page.tsx',
  patternsPage: 'app/(site)/admin/mock-tests/patterns/page.tsx',
  patternPage: 'app/(site)/admin/mock-tests/patterns/[id]/page.tsx',
  service: 'services/admin.service.ts',
  assessment: 'services/assessment.service.ts',
  institutes: 'components/admin/admin-institutes-manager.tsx',
  modal: 'components/admin/bulk-import-modal.tsx',
  backlog: 'docs/ops/BACKLOG.md',
  ci: '.github/workflows/ci-gates.yml',
};
const S = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));
const SCREENS = ['mocks', 'patterns', 'patternUi'];

/** load the pure readiness module from (possibly broken) source text */
function loadLib(text) {
  const out = ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const m = new Module(path.join(ROOT, F.lib), module);
  m.filename = path.join(ROOT, F.lib);
  m.paths = Module._nodeModulePaths(ROOT);
  m._compile(out, m.filename);
  return m.exports;
}

// ---------------------------------------------------------------- U12-01
const navRule = (nav) => {
  const i = nav.indexOf('label: "Mock tests", href: "/admin/mock-tests", icon: "mocks"');
  assert(i > 0, 'Mock tests nav item not found');
  const block = nav.slice(i, nav.indexOf('],', i));
  // RBAC-FIX R-A: nav entries name a permission (was access: "staff") — mocks.edit, which the Staff preset holds
  const tabs = [...block.matchAll(/\{ label: "([^"]+)", href: "([^"]+)", permission: "mocks\.edit" \}/g)].map((m) => `${m[1]}=${m[2]}`);
  assert(require('./lib/rbac-access-fixture.cjs').readPresets(ROOT).presets.staff.permissions.includes('mocks.edit'), 'the Staff preset lacks mocks.edit');
  assert(JSON.stringify(tabs) === JSON.stringify(['Mock tests=/admin/mock-tests', 'Patterns=/admin/mock-tests/patterns']), `tabs: ${tabs.join(', ')}`);
  assert(!/mock-tests\/sections/.test(nav), 'a Sections tab / link in the nav');
  return tabs.join(' · ');
};
test('U12-01 nav: Mock tests · Patterns, no Sections tab', () => {
  const d = navRule(S.nav);
  fires(() => navRule(swap(S.nav, '{ label: "Patterns", href: "/admin/mock-tests/patterns", permission: "mocks.edit" },', '{ label: "Patterns", href: "/admin/mock-tests/patterns", permission: "mocks.edit" },\n          { label: "Sections", href: "/admin/mock-tests/sections", permission: "mocks.edit" },')), 'Sections tab back');
  fires(() => navRule(swap(S.nav, '{ label: "Mock tests", href: "/admin/mock-tests", permission: "mocks.edit" }', '{ label: "Tests", href: "/admin/mock-tests", permission: "mocks.edit" }')), 'tab named "Tests" again');
  return d;
});

// ---------------------------------------------------------------- U12-02
const redirectRule = (red, pageExists) => {
  for (const from of ['/admin/sections', '/admin/mock-tests/sections']) {
    const m = new RegExp(`\\{ from: "${from.replace(/\//g, '\\/')}", to: "([^"]+)" \\}`).exec(red);
    assert(m && m[1] === '/admin/mock-tests/patterns', `${from} → ${m ? m[1] : 'no redirect'}`);
  }
  assert(!/to: "\/admin\/mock-tests\/sections"/.test(red), 'a redirect still points at the retired Sections page (a chain)');
  assert(!pageExists, 'app/(site)/admin/mock-tests/sections/page.tsx still exists (the redirect owns the address)');
};
test('U12-02 Sections retired: both old addresses 308 straight to Patterns', () => {
  redirectRule(S.redirects, exists('app/(site)/admin/mock-tests/sections/page.tsx'));
  fires(() => redirectRule(swap(S.redirects, '{ from: "/admin/sections", to: "/admin/mock-tests/patterns" }', '{ from: "/admin/sections", to: "/admin/mock-tests/sections" }'), false), 'a chained redirect');
  fires(() => redirectRule(S.redirects, true), 'the Sections page back');
  return '2 redirects';
});

// ---------------------------------------------------------------- U12-03
const bulkRule = (mocks, patterns, modalExists, institutes, backlog) => {
  assert(!/import \{[^}]*\bBulkImportModal\b|<BulkImportModal\b|bulk-import-modal"|setShowBulkImport|>\s*Bulk import\s*</.test(mocks), 'Mock tests still offers Bulk import');
  assert(!/questions\/import|>\s*Bulk import\s*</.test(patterns), 'a Patterns row still links Bulk import');
  assert(modalExists && /<BulkImportModal defaultEntity="institutes"/.test(institutes), 'BulkImportModal must stay (Institutes uses it)');
  const sec = backlog.slice(backlog.indexOf('MOCK-BULK-IMPORT-CLEANUP'));
  assert(backlog.includes('MOCK-BULK-IMPORT-CLEANUP') && ['components/admin/bulk-import-modal.tsx', 'lib/admin/bulk-importer.ts', 'executeBulkImportAction'].every((f) => sec.slice(0, 3000).includes(f)), 'backlog MOCK-BULK-IMPORT-CLEANUP with the file list');
};
test('U12-03 Bulk import entry hidden on Mock tests + Patterns rows; modal kept; backlog entry', () => {
  bulkRule(S.mocks, S.patterns, exists(F.modal), S.institutes, S.backlog);
  fires(() => bulkRule(swap(S.mocks, 'export function AdminMockTestsManager', 'import { BulkImportModal } from "x";\nexport function AdminMockTestsManager'), S.patterns, true, S.institutes, S.backlog), 'Bulk import back on Mock tests');
  fires(() => bulkRule(S.mocks, S.patterns + '\n<Link href="/admin/questions/import">Bulk import</Link>', true, S.institutes, S.backlog), 'Bulk import back on a row');
  fires(() => bulkRule(S.mocks, S.patterns, false, S.institutes, S.backlog), 'modal deleted');
  return 'ok';
});

// ---------------------------------------------------------------- U12-04
const RED = /\b(bg|text|border)-(danger|red)-\d+/;
const neverRedRule = (bar, lib, ui) => {
  assert(!RED.test(bar), 'the readiness bar uses a red / danger colour');
  assert(/ready: \{ bar: "bg-success-600"/.test(bar) && /short: \{ bar: "bg-warning-500"/.test(bar), 'bar tones: ready = green, short = orange');
  const L = loadLib(lib);
  const cases = [
    [{ questionCount: 25, questionsInBank: 30, questionsPublished: 0 }, false], // drafts only → short (never the bank)
    [{ questionCount: 25, questionsInBank: 30, questionsPublished: 25 }, true],
    [{ questionCount: 25, questionsInBank: 40, questionsPublished: 24 }, false],
    [{ questionCount: 25, questionsInBank: 0, questionsPublished: 30 }, true],
  ];
  for (const [s, want] of cases) {
    const r = L.sectionReadiness(s);
    assert(r.ready === want && r.tone === (want ? 'ready' : 'short'), `sectionReadiness ${JSON.stringify(s)} → ${r.ready}/${r.tone}`);
  }
  const short = L.sectionReadiness({ questionCount: 80, questionsInBank: 40, questionsPublished: 12 });
  assert(short.short === 68 && short.filled === 12 && L.sectionReadinessText(short) === '68 short · 40 in bank', `text: ${L.sectionReadinessText(short)}`);
  const p = L.patternReadiness([{ questionCount: 25, questionsInBank: 30, questionsPublished: 25 }, { questionCount: 25, questionsInBank: 5, questionsPublished: 40 }]);
  assert(p.ready && p.filled === 50 && p.needed === 50 && p.tone === 'ready', `pattern ready: ${JSON.stringify(p)}`); // over-full counts as needed only
  const none = L.patternReadiness([]);
  assert(!none.ready && none.tone === 'short', 'a pattern with no sections must never be ready');
  assert(['ready', 'short'].every((t) => new Set([...lib.matchAll(/tone: ready \? "(\w+)" : "(\w+)"/g)].flatMap((m) => [m[1], m[2]])).has(t)) && !/"(red|danger|error)"/.test(lib), 'tones are only ready / short');
  // the pattern page's row: the same rule (the UI's `ready` = the lib's) and only the two tones
  const m = /const ready = \(s: AdminSectionItem\) => ([^;]+);/.exec(ui);
  assert(m, 'the pattern page has no ready rule');
  const uiReady = new Function('s', `return ${m[1]};`);
  for (const [s, want] of cases) assert(uiReady(s) === want, `UI ready ${JSON.stringify(s)} → ${uiReady(s)}`);
  assert(/tone=\{ok \? "ready" : "short"\}/.test(ui), 'the row bar is green / orange by the rule');
  for (const k of SCREENS) {
    const src = S[k] === ui ? ui : S[k];
    for (const b of src.matchAll(/<ReadinessBar\b[\s\S]*?\/>/g)) assert(!RED.test(b[0]) && !/tone="(?!ready|short)/.test(b[0]), `${k}: a red readiness bar`);
  }
};
test('U12-04 readiness never red; the rule = PUBLISHED ≥ needed (the build check)', () => {
  neverRedRule(S.bar, S.lib, S.patternUi);
  fires(() => neverRedRule(swap(S.bar, 'short: { bar: "bg-warning-500"', 'short: { bar: "bg-danger-600"'), S.lib, S.patternUi), 'a red short bar');
  fires(() => neverRedRule(S.bar, swap(S.lib, 'const ready = needed > 0 && published >= needed;', 'const ready = needed > 0 && inBank >= needed;'), S.patternUi), 'readiness on the bank');
  fires(() => neverRedRule(S.bar, swap(S.lib, 'const ready = rs.length > 0 && shortSections === 0;', 'const ready = shortSections === 0;'), S.patternUi), 'an empty pattern "ready"');
  fires(() => neverRedRule(S.bar, S.lib, swap(S.patternUi, 'tone={ok ? "ready" : "short"}', 'tone={ok ? "ready" : "danger"}')), 'a third (red) tone');
  return '4 cases + pattern roll-up';
});

// ---------------------------------------------------------------- U12-05
const confirmRule = (screens, confirm, menu) => {
  for (const [k, src] of Object.entries(screens)) {
    assert(!/\b(window\.)?confirm\(|\balert\(|\bprompt\(/.test(src), `${k}: a browser dialog`);
    assert(!/fixed inset-0/.test(src), `${k}: a fixed overlay`);
  }
  const FIXED = /cn\(\s*"[^"]*\bfixed\b|className="[^"]*\bfixed\b|className=\{`[^`]*\bfixed\b/;
  assert(!FIXED.test(confirm) && !FIXED.test(menu), 'the confirm / menu must not be a fixed overlay');
  assert(/role="group"/.test(confirm) && /key === "Escape"/.test(confirm), 'the confirm is a named group; Escape cancels');
  // every risky action runs only from an InlineConfirm's onConfirm
  assert(/onConfirm=\{\(\) => togglePublish\(editingMock\)\}/.test(screens.mocks) && (screens.mocks.match(/togglePublish\(/g) || []).length === 1, 'mock publish runs only from its confirm');
  assert(/onConfirm=\{\(\) => toggle\(pattern\)\}/.test(screens.patterns) && (screens.patterns.match(/\btoggle\(pattern\)/g) || []).length === 1, 'pattern make-inactive runs only from its confirm');
  assert(/onConfirm=\{\(\) => remove\(pattern\)\}/.test(screens.patterns) && (screens.patterns.match(/\bremove\(pattern\)/g) || []).length === 1, 'pattern delete runs only from its confirm');
  assert(/onConfirm=\{\(\) => remove\(sec\)\}/.test(screens.patternUi) && (screens.patternUi.match(/\bremove\(sec\)/g) || []).length === 1, 'section delete runs only from its confirm');
};
test('U12-05 delete / inactive / publish confirmed in the page (no dialog, no overlay)', () => {
  const sc = { mocks: S.mocks, patterns: S.patterns, patternUi: S.patternUi };
  confirmRule(sc, S.confirm, S.menu);
  fires(() => confirmRule({ ...sc, patternUi: swap(S.patternUi, 'onSelect: () => setDeletingId(sec.id)', 'onSelect: () => remove(sec)') }, S.confirm, S.menu), 'section delete from the menu');
  fires(() => confirmRule({ ...sc, patterns: swap(S.patterns, 'const remove = (pattern: AdminPatternItem) => {', 'const remove = (pattern: AdminPatternItem) => {\n    if (!window.confirm("Delete?")) return;') }, S.confirm, S.menu), 'a browser dialog back');
  fires(() => confirmRule(sc, swap(S.confirm, 'className={cn("flex flex-wrap', 'className={cn("fixed inset-0 flex flex-wrap'), S.menu), 'an overlay confirm');
  fires(() => confirmRule({ ...sc, mocks: swap(S.mocks, 'onClick={() => setConfirmPublish(true)}', 'onClick={() => togglePublish(editingMock)}') }, S.confirm, S.menu), 'publish without the confirm');
  return '4 actions';
});

// ---------------------------------------------------------------- U12-06
const addRule = (lib, ui, mocks, addPage, form) => {
  const L = loadLib(lib);
  const h = L.addQuestionsHref('e-1', 's-1', 'General Awareness');
  assert(h === '/admin/questions/add?category=e-1&section=s-1&subject=General%20Awareness', `href: ${h}`);
  assert(L.addQuestionsHref('e 1', null) === '/admin/questions/add?category=e%201', `encoding / no section: ${L.addQuestionsHref('e 1', null)}`);
  assert(/href=\{addQuestionsHref\(pattern\.categoryId, sec\.subjectId, sec\.subjectName\)\}/.test(ui), 'the pattern page row passes the exam id + the section\'s subject');
  assert(/addQuestionsHref\(r\.examId \|\| p\.categoryId, r\.shortSubjectId, r\.shortSubjectName\)/.test(mocks), 'the Mock tests empty state passes the exam + the short section');
  // ADMIN-UX-11's Add page (guard first) resolves them on the server and the form STARTS on them
  const g = addPage.indexOf('await requireAdminPage({ permission: "questions.add", path: "/admin/questions/add" });'); // RBAC-FIX R-A (Staff holds questions.add)
  assert(g > -1 && g < addPage.indexOf('await searchParams'), 'Add page: the guard runs before the parameters are read');
  assert(/const initialExamId = taxonomy\.exams\.find\(\(e\) => e\.id === params\.category \|\| e\.slug === params\.category\)\?\.id \?\? "";/.test(addPage), 'Add page: ?category= → an exam of the list (else none)');
  assert(/taxonomy\.subjects\.find\(\(s\) => s\.id === params\.section\)\?\.id \?\?/.test(addPage) && /norm\(s\.name\) === norm\(params\.subject as string\)/.test(addPage), 'Add page: ?section= (id) then ?subject= (name) → a section of the list');
  assert(/initialExamId=\{initialExamId\} initialSubjectId=\{initialSubjectId\}/.test(addPage), 'Add page: passes both to the form');
  assert(/const \[examId, setExamId\] = useState\(initialExamId\);/.test(form) && /const \[subjectId, setSubjectId\] = useState\(initialSubjectId\);/.test(form), 'the form starts on the exam + section');
};
test('U12-06 "Add questions" opens ADMIN-UX-11\'s Add page on the exam + the section (D5)', () => {
  const AP = read('app/(site)/admin/questions/add/page.tsx');
  const TF = read('components/admin/questions/type-question-form.tsx');
  addRule(S.lib, S.patternUi, S.mocks, AP, TF);
  fires(() => addRule(S.lib, swap(S.patternUi, 'addQuestionsHref(pattern.categoryId, sec.subjectId, sec.subjectName)', 'addQuestionsHref(pattern.categoryId)'), S.mocks, AP, TF), 'section dropped');
  fires(() => addRule(swap(S.lib, 'parts.push(`category=${encodeURIComponent(examId)}`)', 'parts.push(`exam=${encodeURIComponent(examId)}`)'), S.patternUi, S.mocks, AP, TF), 'exam param renamed');
  fires(() => addRule(swap(S.lib, '`/admin/questions/add?${parts.join("&")}`', '`/admin/questions?${parts.join("&")}`'), S.patternUi, S.mocks, AP, TF), 'the old route');
  fires(() => addRule(S.lib, swap(S.patternUi, 'addQuestionsHref(pattern.categoryId,', 'addQuestionsHref(pattern.categorySlug,'), S.mocks, AP, TF), 'the slug instead of the exam id');
  fires(() => addRule(S.lib, S.patternUi, S.mocks, AP, swap(TF, 'useState(initialSubjectId)', 'useState("")')), 'the form ignores the section');
  fires(() => addRule(S.lib, S.patternUi, S.mocks, swap(AP, 'initialExamId={initialExamId} initialSubjectId={initialSubjectId} ', ''), TF), 'the page does not pass them');
  return 'ok';
});

// ---------------------------------------------------------------- U12-07
const walk = (dir) => fs.readdirSync(path.join(ROOT, dir), { recursive: true }).map((f) => path.join(dir, String(f)).replace(/\\/g, '/')).filter((f) => /\.(ts|tsx)$/.test(f));
const d1Rule = (svc, assessment, callerFiles, readF) => {
  const want = [F.mocksPage, F.patternPage].sort();
  assert(JSON.stringify(callerFiles.sort()) === JSON.stringify(want), `getAdminMockTests callers: ${callerFiles.join(', ')}`);
  for (const f of callerFiles) {
    const t = readF(f);
    const g = t.indexOf('await requireAdminPage(');
    assert(f.startsWith('app/(site)/admin/') && g > -1 && g < t.indexOf('AdminService.getAdminMockTests('), `${f}: not an admin page with its guard first`);
  }
  const i = svc.indexOf('static async getAdminMockTests(');
  const body = svc.slice(i, svc.indexOf('\n  /**', i));
  const froms = body.match(/\.from\("[a-z_]+"\)/g) || [];
  assert(JSON.stringify(froms) === JSON.stringify(['.from("mock_tests")', '.from("mock_templates")']), `queries: ${froms.join(' ')}`);
  assert(/\.select\("id, title, slug, duration_minutes, total_questions, total_marks, status, created_at, updated_at, template_id, medium, test_attempts\(count\)"\)/.test(body), 'one select with updated_at + the embedded attempts count');
  assert(/\.eq\("is_dynamic", false\)\s*\n\s*\.in\("status", \["draft", "published"\]\)/.test(body), 'static drafts + published only');
  assert(!/\.insert\(|\.update\(|\.delete\(|\.rpc\(/.test(body), 'a write in the read');
  assert(/if \(mockErr\) throw new Error\("ADMIN_MOCK_TESTS_READ_FAILED"\)/.test(body), 'a failed read must throw (never "no mock tests")');
  // the student-facing mock list keeps published only
  assert(/ad\.from\("mock_tests"\)\.select\("id, title, slug, duration_minutes, total_questions, total_marks, is_free, published_at, template_id, [^"]*"\)\.eq\("status", "published"\)/.test(assessment), 'the student mock list is no longer published-only');
  return `${callerFiles.length} admin callers · ${froms.length} queries`;
};
test('U12-07 D1: admin-only mock read with drafts + updated + attempts in one query; student list stays published-only', () => {
  const all = [...walk('app'), ...walk('components'), ...walk('lib'), ...walk('services')];
  const callers = all.filter((f) => /AdminService\.getAdminMockTests\(/.test(read(f)));
  const d = d1Rule(S.service, S.assessment, callers, read);
  fires(() => d1Rule(S.service, S.assessment, [...callers, 'app/(site)/mock-tests/page.tsx'], (f) => (f.startsWith('app/(site)/mock-tests/') ? 'AdminService.getAdminMockTests()' : read(f))), 'a student page calls it');
  fires(() => d1Rule(swap(S.service, '.in("status", ["draft", "published"])', '.in("status", ["draft", "published"])\n      .limit(1000);\n    await sb.from("test_attempts").select("id")'), S.assessment, callers, read), 'a second (per-row) attempts query');
  fires(() => d1Rule(S.service, swap(S.assessment, 'template_id, mock_templates(id, title, exam_id, test_type, exams(id, title, slug, category))").eq("status", "published")', 'template_id, mock_templates(id, title, exam_id, test_type, exams(id, title, slug, category))").in("status", ["draft", "published"])'), callers, read), 'students see drafts');
  fires(() => d1Rule(swap(S.service, '.in("status", ["draft", "published"])', '.neq("status", "deleted")'), S.assessment, callers, read), 'archived / other statuses listed');
  return d;
});

// ---------------------------------------------------------------- U12-08
const pageRule = (pg) => {
  const firstAwait = /await [^;]+;/.exec(pg);
  assert(firstAwait && firstAwait[0] === 'await requireAdminPage({ permission: "mocks.edit", path: "/admin/mock-tests/patterns" });', `first await: ${firstAwait && firstAwait[0]}`);
  assert(/export const dynamic = "force-dynamic";/.test(pg) && !/"use client"/.test(pg), 'force-dynamic server page');
  assert(/if \(!UUID\.test\(id \|\| ""\)\) redirect\("\/admin\/mock-tests\/patterns"\);/.test(pg) && /if \(!pattern\) redirect\("\/admin\/mock-tests\/patterns"\);/.test(pg), 'unknown / malformed id → Patterns');
  assert(!/notFound\(/.test(pg), 'a 404 (SEC1C-LIVE expects 200 / 30x)');
};
test('U12-08 the pattern page: guard first; unknown id → Patterns, never 404', () => {
  pageRule(S.patternPage);
  fires(() => pageRule(swap(S.patternPage, 'if (!pattern) redirect("/admin/mock-tests/patterns");', 'if (!pattern) notFound();')), 'a 404');
  fires(() => pageRule(swap(S.patternPage, 'await requireAdminPage({ permission: "mocks.edit", path: "/admin/mock-tests/patterns" });\n  const { id } = await params;', 'const { id } = await params;\n  await requireAdminPage({ permission: "mocks.edit", path: "/admin/mock-tests/patterns" });')), 'guard not first');
  return 'ok';
});

// ---------------------------------------------------------------- U12-09
const newMockRule = (mocks) => {
  assert(/disabled=\{isCreating \|\| !formPattern \|\| formNoSections\}/.test(mocks), 'the create button is blocked only while saving, with no pattern, or with no sections');
  assert(/const formNoSections = !!formPattern && \(!formReadiness \|\| formReadiness\.sections === 0\);/.test(mocks), 'blocked only for a pattern with no sections');
  assert(/data-mock-short-warning/.test(mocks) && /You can create the draft now; it can be published only when every section has enough published questions\./.test(mocks), 'a short pattern: warning, still allowed');
  assert(/toggleMockTestPublishAction\(mock\.id, mock\.isPublished\)/.test(mocks), 'publishing goes through the checked action (fn_mock_publish)');
};
test('U12-09 New mock test: too few questions = warning (allowed); no sections = blocked (server refuses)', () => {
  newMockRule(S.mocks);
  fires(() => newMockRule(swap(S.mocks, 'disabled={isCreating || !formPattern || formNoSections}', 'disabled={isCreating || !formPattern || formNoSections || !formReadiness?.ready}')), 'short pattern blocked');
  return 'ok';
});

// ---------------------------------------------------------------- U12-10
const crumbRule = (files) => {
  for (const [k, src] of Object.entries(files)) assert(!/aria-label="Breadcrumb"|\{" › "\}|data-back-link/.test(src), `${k}: an in-page breadcrumb / back link`);
};
test('U12-10 no in-page breadcrumbs; Pattern from AI has no back link (the path is in the top bar)', () => {
  const files = { mocks: S.mocks, patterns: S.patterns, patternUi: S.patternUi, fromAi: S.fromAi, patternPage: S.patternPage };
  crumbRule(files);
  fires(() => crumbRule({ ...files, fromAi: S.fromAi + '\n<Link href="/admin/mock-tests/patterns" data-back-link="">← Patterns</Link>' }), 'back link back');
  return `${Object.keys(files).length} files`;
});

// ---------------------------------------------------------------- U12-12
const noteRule = (lib, bar, screens) => {
  const L = loadLib(lib);
  assert(L.CHOICE_GROUP_NOTE === 'Counts both language options', `note text: ${L.CHOICE_GROUP_NOTE}`);
  assert(!/hindi/i.test(L.CHOICE_GROUP_NOTE), 'the note names a language (E-04)');
  const two = [{ questionCount: 20, questionsInBank: 30, questionsPublished: 20, choiceGroup: 'language' }, { questionCount: 20, questionsInBank: 9, questionsPublished: 9, choiceGroup: 'language' }, { questionCount: 20, questionsInBank: 20, questionsPublished: 20 }];
  const p = L.patternReadiness(two);
  assert(p.hasChoiceGroup === true && p.needed === 60 && p.filled === 49 && !p.ready, `choice-group pattern: ${JSON.stringify(p)} (both options count; publish rule unchanged)`);
  assert(L.patternReadiness(two.slice(2)).hasChoiceGroup === false, 'a pattern without a choice group gets no note');
  assert(/\{note \? \(\s*<span className="text-\[12px\] text-ink-500" data-readiness-note="">/.test(bar), 'the bar shows the note muted (text-ink-500), only when given');
  for (const [k, re] of [
    ['patterns', /note=\{r\.hasChoiceGroup \? CHOICE_GROUP_NOTE : undefined\}/],
    ['patternUi', /note=\{overall\.hasChoiceGroup \? CHOICE_GROUP_NOTE : undefined\}/],
    ['mocks', /note: r\.hasChoiceGroup \? CHOICE_GROUP_NOTE : undefined/],
  ]) assert(re.test(screens[k]), `${k}: the pattern bar does not pass the choice-group note`);
  assert(/if \(mock\.isPublished\) return \{ filled: mock\.totalQuestions, needed: mock\.totalQuestions, tone: "ready" as const \};/.test(screens.mocks), 'a published mock (the built paper) carries no note');
};
test('U12-12 a choice-group pattern: muted "Counts both language options" under its bar (publish rule unchanged)', () => {
  const sc = { mocks: S.mocks, patterns: S.patterns, patternUi: S.patternUi };
  noteRule(S.lib, S.bar, sc);
  fires(() => noteRule(swap(S.lib, 'export const CHOICE_GROUP_NOTE = "Counts both language options";', 'export const CHOICE_GROUP_NOTE = "Counts English and Hindi";'), S.bar, sc), 'a language named');
  fires(() => noteRule(swap(S.lib, 'const hasChoiceGroup = sections.some((s) => !!s.choiceGroup);', 'const hasChoiceGroup = false;'), S.bar, sc), 'note never shown');
  fires(() => noteRule(S.lib, swap(S.bar, 'className="text-[12px] text-ink-500" data-readiness-note=""', 'className="text-[12px] text-warning-800" data-readiness-note=""'), sc), 'the note as a warning');
  fires(() => noteRule(S.lib, S.bar, { ...sc, patterns: swap(S.patterns, ' note={r.hasChoiceGroup ? CHOICE_GROUP_NOTE : undefined}', '') }), 'Patterns row without the note');
  return '3 screens';
});

// ---------------------------------------------------------------- U12-11
test('U12-11 registered in the CI offline list', () => {
  assert(/q ADMIN-UX-12 node scripts\/test_admin_ux12\.cjs \|\| fail=1/.test(S.ci), 'not in ci-gates.yml');
});

console.log(`\nADMIN-UX-12 (Mock tests + Patterns redesign): ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
