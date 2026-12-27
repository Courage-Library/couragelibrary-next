#!/usr/bin/env node
/**
 * ADMIN-UX-5 · exam picker everywhere (owner decision 137) + Categories polish + Cycles redesign + Test programs —
 * offline gate. No network, no DB. Every rule runs on the real source AND on a broken copy (negative control: it must fire).
 *
 * Part (a) — the shared exam picker everywhere (admin only; /admin/questions/** and /admin/syllabus/intake are out of scope):
 *   P-01 the picker's three modes render without JS: navigate = GET form + select named <param>; field = a named, required
 *        select INSIDE the page's form (no nested form); change = a select; values are exam ids, or slugs with
 *        valueKey="slug"; allowAll adds the page's own "All" value first; hideTag drops "Live / Draft"
 *   P-02 hydrated picker: navigate pushes only in navigate mode (admin path), the other modes call the page's handler; the
 *        form field submits only a value the picker shows (never a hidden / unknown exam); hideTag hides both tags
 *   P-03 FORM / URL CONTRACT (owner, 13 Dec): every replaced control submits the SAME field name and the SAME value type
 *        as before (slug vs id per page) — one row per location, each with its own negative control; the old control
 *        is gone; the page / handler / action that receives it is unchanged
 *   P-04 the actions behind those forms are byte-identical to admin-ux-4 (pins) and still read the same fields
 *   P-05 internal (QA) exams are hidden: toPickerExams drops them (except the one already selected), every rolled-out
 *        page passes its own list through it; the meta reader is server-only, read only, guard first, paged (ROW-LIMIT)
 *   P-06 page guards unchanged: requireAdminPage is the first awaited call of every page touched, same options
 *   P-07 scope: the question-entry lane's files (/admin/questions/**) and the old intake wizard do not use the picker
 * Part (b) — screens (approved mockup sections 1–3):
 *   P-08 Categories: green only for Live, ↑ / ↓ disabled at the ends with "Move X up / down" names, ⋯ menu Delete only
 *        for admins on a category with 0 exams (ADMIN-DATA-1; the rules themselves: test_admin_data_1.cjs), exam counts link to the Exams tab filtered by the category, internal card footer
 *   P-09 Cycles: title, picker + Add cycle, timeline of the dates incl. admit card + result (IST, ADMIN-DATA-1), "Students see" from the student logic,
 *        past cycles folded, no daily program and no "moved to" note
 *   P-10 the cycle side panel submits the fields to the same actions (edit keeps the exam window dates; ADMIN-DATA-1: the
 *        actions read every field through lib/admin/cycle-input.ts readCycleForm, only the fields the form sent)
 *   P-11 Test programs: picker with its tag hidden, one program status, summary strip, 7-row table, no per-day "Live",
 *        launch ONLY through the confirm
 *   P-12 Test programs keep the same actions, form fields and data (?exam=<id>, old ?category=<slug>)
 *   P-13 route / nav / redirect / guard / SEC1C
 *   P-14 48 px targets, text ≥ 12 px, focus rings, India time on the new screens
 *   P-15 bundle boundary: the new admin client code imports no student-site module (keeps /exams/[slug] in budget)
 *   P-16 loadPickerMeta never throws, leaves no unhandled rejection and logs every failure server-side (live dispatch
 *        49039910776 SEC1C-LIVE crashed on CRASH:TypeError@lib/admin/exam-picker-list.ts before this)
 *   G-1  registered in the CI offline list
 * Run: node scripts/test_admin_ux5.cjs
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

let passed = 0;
let failed = 0;
const pending = [];
function test(name, fn) {
  pending.push(async () => {
    try {
      const note = await fn();
      passed++;
      console.log(`  PASS  ${name}${note ? ` — ${note}` : ''}`);
    } catch (e) {
      failed++;
      console.log(`  FAIL  ${name}\n        ${e && e.message ? e.message : e}`);
    }
  });
}
const assert = (c, m) => {
  if (!c) throw new Error(m);
};
const fires = (rule, label) => {
  let threw = false;
  try {
    rule();
  } catch (e) {
    if (e && e.setup) throw e;
    threw = true;
  }
  assert(threw, `negative control did not fire: ${label}`);
};
const swap = (src, a, b) => {
  if (!src.includes(a)) throw Object.assign(new Error(`negative control setup: "${a.slice(0, 70)}" not in the source`), { setup: true });
  return src.replace(a, b);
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
        const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => exists(c));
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
const STUBS = {
  'next/link': { __esModule: true, default: ({ href, children, prefetch, ...p }) => h('a', { href, ...p }, children) },
  'next/navigation': { useRouter: () => ({ push() {}, refresh() {}, replace() {} }), usePathname: () => '/admin', useSearchParams: () => new URLSearchParams() },
};

const PICKER = 'components/admin/exam-picker/exam-picker.tsx';
const CORE = 'lib/admin/exam-picker-core.ts';
const META = 'lib/admin/exam-picker-list.ts';
const ACTIONS = 'app/(site)/admin/actions.ts';

const EXAMS = [
  { id: 'e1', slug: 'ssc-cgl', title: 'SSC CGL', isActive: true, categoryId: 'c1', categoryName: 'SSC', categoryOrder: 1 },
  { id: 'e2', slug: 'ssc-mts', title: 'SSC MTS', isActive: false, categoryId: 'c1', categoryName: 'SSC', categoryOrder: 1 },
  { id: 'e3', slug: 'rrb-ntpc', title: 'RRB NTPC', isActive: true, categoryId: 'c2', categoryName: 'Railway', categoryOrder: 2 },
];
const renderPicker = (src, props, coreSrc) => {
  const L = loader(STUBS, { [PICKER]: src, ...(coreSrc ? { [CORE]: coreSrc } : {}) });
  return renderToStaticMarkup(h(L(PICKER).ExamPicker, { exams: EXAMS, ...props }));
};
const optionValues = (html) => [...html.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]);

// ================================================================ P-01
test('P-01 picker modes without JS: navigate GET form · field named + required inside the page form · id / slug values · All · hideTag', () => {
  const rule = (src, coreSrc) => {
    const nav = renderPicker(src, { selectedId: 'e1', action: '/admin/exams/notes', param: 'exam' }, coreSrc);
    const form = (nav.match(/<form [^>]*>/) || [''])[0];
    assert(/method="get"/.test(form) && /action="\/admin\/exams\/notes"/.test(form) && /data-exam-picker-mode="navigate"/.test(form) && /<select [^>]*name="exam"/.test(nav), 'navigate: GET form, select named by param');
    assert(JSON.stringify(optionValues(nav)) === JSON.stringify(['e1', 'e2', 'e3']) && /SSC MTS · Draft<\/option>/.test(nav), `navigate: exam ids + tags (${optionValues(nav)})`);
    const field = renderPicker(src, { selectedId: 'e1', name: 'categoryId' }, coreSrc);
    assert(!/<form/.test(field) && /<select [^>]*name="categoryId"[^>]*required=""/.test(field) && /data-exam-picker-mode="field"/.test(field), 'field: a named, required select, no nested form');
    assert(JSON.stringify(optionValues(field)) === JSON.stringify(['e1', 'e2', 'e3']), `field: exam ids (${optionValues(field)})`);
    const slug = renderPicker(src, { selectedId: 'ALL', valueKey: 'slug', allowAll: { value: 'ALL', label: 'All exams' }, onChange() {} }, coreSrc);
    assert(JSON.stringify(optionValues(slug)) === JSON.stringify(['ALL', 'ssc-cgl', 'ssc-mts', 'rrb-ntpc']) && /<option value="ALL"[^>]*>All exams<\/option>/.test(slug), `slug + All: ${optionValues(slug)}`);
    assert(/data-exam-picker-mode="change"/.test(slug) && !/name=/.test(slug.match(/<select[^>]*>/)[0]), 'change: an unnamed select (the page handler decides)');
    const hidden = renderPicker(src, { selectedId: 'e1', action: '/admin/coverage', hideTag: true }, coreSrc);
    assert(!/· (Live|Draft)/.test(hidden) && /SSC MTS<\/option>/.test(hidden), 'hideTag: no Live / Draft text');
  };
  const src = read(PICKER);
  const core = read(CORE);
  rule(src, core);
  fires(() => rule(swap(src, 'name={name}', 'name={param}'), core), 'field mode submits the wrong name');
  fires(() => rule(src, swap(core, '(key === "slug" ? (e.slug ?? "") : e.id)', 'e.id')), 'slug pages get ids');
  fires(() => rule(swap(src, '{allowAll && <option value={allowAll.value}>{allowAll.label}</option>}', ''), core), 'All option lost');
  fires(() => rule(swap(src, '{hideTag ? e.title : `${e.title} · ${e.isActive ? "Live" : "Draft"}`}', '{`${e.title} · ${e.isActive ? "Live" : "Draft"}`}'), core), 'hideTag ignored without JS');
  fires(() => rule(swap(src, 'required={mode === "field" || undefined}', ''), core), 'field not required');
  return '3 modes';
});

// ================================================================ P-02
test('P-02 hydrated picker: navigate only in navigate mode, handler otherwise; the field submits only a shown value; hideTag both tags', () => {
  const rule = (src) => {
    const c = code(src);
    assert(/if \(mode === "navigate" && action\) \{\s*const href: AdminPath = `\$\{action\}\?\$\{param\}=\$\{encodeURIComponent\(o\.value\)\}`;\s*start\(\(\) => router\.push\(href\)\);\s*return;\s*\}\s*onChange\?\.\(o\.value\);/.test(c), 'navigate pushes an admin path; other modes call onChange');
    assert((c.match(/router\.push\(/g) || []).length === 1, 'one navigation call');
    assert(/\{mode === "field" && <input type="hidden" name=\{name\} value=\{selected \|\| isAll \? value : ""\} data-exam-picker-field=\{name\} \/>\}/.test(c), 'the field submits only a shown value');
    assert(/\{!hideTag && selected && <StatusTag live=\{selected\.isActive\} \/>\}/.test(c) && /\{!hideTag && <StatusTag live=\{e\.isActive\} \/>\}/.test(c), 'hideTag hides the button tag and the option tags');
    assert(/const mode: "navigate" \| "field" \| "change" = action \? "navigate" : name \? "field" : "change";/.test(c), 'one mode, decided by the props');
    assert(/export type ExamPickerProps = PickerBase & \(NavigateMode \| FieldMode \| ChangeMode\);/.test(c) && /action\?: never;/.test(c), 'modes are exclusive (typed)');
  };
  const src = read(PICKER);
  rule(src);
  fires(() => rule(swap(src, 'value={selected || isAll ? value : ""}', 'value={value}')), 'a hidden exam submitted');
  fires(() => rule(swap(src, '{!hideTag && <StatusTag live={e.isActive} />}', '<StatusTag live={e.isActive} />')), 'option tag shown with hideTag');
  fires(() => rule(swap(src, 'if (mode === "navigate" && action) {', 'if (action || name) {')), 'field mode navigates');
  return 'ok';
});

// ================================================================ P-03 the contract table
const CONTRACT = [
  {
    id: 'notes', route: '/admin/exams/notes', file: 'components/admin/lessons/exam-notes-editor.tsx',
    picker: /<ExamPicker exams=\{exams\} selectedId=\{examId \?\? ""\} action="\/admin\/exams\/notes" param="exam" \/>/,
    same: [['app/(site)/admin/exams/notes/page.tsx', /const \{ exam \} = await searchParams;/], ['app/(site)/admin/exams/notes/page.tsx', /exam && list\.some\(\(e\) => e\.id === exam\) \? exam/]],
    gone: [/href=\{`\/admin\/exams\/notes\?exam=\$\{e\.id\}`\}/],
    nc: ['param="exam"', 'param="examId"'], value: '?exam=<exam id>',
  },
  {
    // ADMIN-UX-6 (owner decision 139) rebuilt Knowledge: the two in-page pickers became one navigate picker per screen
    // (Modules, Write) — the same value (an exam id), now carried in the URL (?examId=<exam id>, the old deep-link param)
    id: 'knowledge', route: '/admin/knowledge', file: 'components/admin/knowledge/knowledge-modules.tsx',
    picker: /<ExamPicker exams=\{pickerExams\} selectedId=\{examId\} action="\/admin\/knowledge" param="examId" \/>/,
    same: [['app/(site)/admin/knowledge/page.tsx', /loadKnowledgeExams\(params\.examId \?\? null\)/], ['lib/admin/knowledge-data.ts', /const wanted = cleanId\(selectedId\);/]],
    gone: [/Target Examination<\/label>/],
    nc: ['action="/admin/knowledge" param="examId" />', 'action="/admin/knowledge" param="exam" />'], value: '?examId=<exam id>',
  },
  {
    id: 'live tests', route: '/admin/live-tests', file: 'components/admin/live-tests/admin-live-tests-manager.tsx',
    picker: /<ExamPicker exams=\{exams\} selectedId=\{newExamId\} onChange=\{setNewExamId\} \/>/,
    same: [['components/admin/live-tests/admin-live-tests-manager.tsx', /exam_id: newExamId,/]],
    gone: [/value=\{newExamId\}\s*onChange=\{\(e\) => setNewExamId\(e\.target\.value\)\}/],
    nc: ['selectedId={newExamId} onChange={setNewExamId}', 'selectedId={newExamId} valueKey="slug" onChange={setNewExamId}'], value: 'exam_id = exam id',
  },
  {
    id: 'pattern from AI', route: '/admin/mock-tests/patterns/from-ai', file: 'components/admin/patterns/pattern-from-ai.tsx',
    picker: /<ExamPicker\s+exams=\{pickerExams\}\s+selectedId=\{chosenExam\}\s+onChange=\{\(v\) => \{\s*setChosenExam\(v\);\s*setChosenCycle\(""\);\s*\}\}\s*\/>/,
    same: [['components/admin/patterns/pattern-from-ai.tsx', /router\.push\(`\/admin\/mock-tests\/patterns\/from-ai\?exam=\$\{chosenExam\}&cycle=\$\{chosenCycle\}`\)/], ['app/(site)/admin/mock-tests/patterns/from-ai/page.tsx', /PatternIntakeService\.screen\(exam \?\? null, cycle \?\? null\)/]],
    gone: [/<option value="">Choose the exam<\/option>/],
    nc: ['selectedId={chosenExam}', 'valueKey="slug" selectedId={chosenExam}'], value: '?exam=<exam id>',
  },
  {
    id: 'patterns filter', route: '/admin/mock-tests/patterns', file: 'components/admin/admin-patterns-manager.tsx',
    picker: /<ExamPicker\s+exams=\{pickerExams\}\s+valueKey="slug"\s+allowAll=\{\{ value: "ALL", label: "All exams" \}\}\s+selectedId=\{selectedCategory === "ALL" \? "ALL" : \(activeCategoryObj\?\.slug \?\? selectedCategory\)\}\s+onChange=\{handleCategoryChange\}\s*\/>/,
    same: [['components/admin/admin-patterns-manager.tsx', /router\.push\(cat === "ALL" \? "\/admin\/mock-tests\/patterns" : `\/admin\/mock-tests\/patterns\?category=\$\{cat\}`\);/]],
    gone: [/id="pt-category"/],
    nc: ['valueKey="slug"\n              allowAll={{ value: "ALL", label: "All exams" }}\n              selectedId={selectedCategory === "ALL" ? "ALL" : (activeCategoryObj?.slug ?? selectedCategory)}\n              onChange={handleCategoryChange}', 'allowAll={{ value: "ALL", label: "All exams" }}\n              selectedId={selectedCategory === "ALL" ? "ALL" : (activeCategoryObj?.slug ?? selectedCategory)}\n              onChange={handleCategoryChange}'], value: '?category=<exam slug> | ALL',
  },
  {
    id: 'new pattern', route: '/admin/mock-tests/patterns', file: 'components/admin/admin-patterns-manager.tsx',
    picker: /<ExamPicker exams=\{pickerExams\} name="categoryId" selectedId=\{newExamId\} onChange=\{chooseNewExam\} \/>/,
    action: ['createPatternAction', /const categoryId = String\(formData\.get\("categoryId"\) \|\| ""\)\.trim\(\);/],
    gone: [/id="pt-new-category"/],
    nc: ['name="categoryId" selectedId={newExamId}', 'name="examId" selectedId={newExamId}'], value: 'categoryId = exam id',
  },
  {
    id: 'mock tests filter', route: '/admin/mock-tests', file: 'components/admin/admin-mock-tests-manager.tsx',
    picker: /<ExamPicker\s+exams=\{pickerExams\}\s+valueKey="slug"\s+allowAll=\{\{ value: "ALL", label: "All exams" \}\}\s+selectedId=\{selectedCategory === "ALL" \? "ALL" : \(activeCategoryObj\?\.slug \?\? selectedCategory\)\}\s+onChange=\{handleCategoryChange\}\s*\/>/,
    same: [['components/admin/admin-mock-tests-manager.tsx', /router\.push\(cat === "ALL" \? "\/admin\/mock-tests" : `\/admin\/mock-tests\?category=\$\{cat\}`\);/]],
    gone: [/id="mt-category"/, /All categories/],
    nc: ['allowAll={{ value: "ALL", label: "All exams" }}\n              selectedId={selectedCategory === "ALL"', 'allowAll={{ value: "", label: "All exams" }}\n              selectedId={selectedCategory === "ALL"'], value: '?category=<exam slug> | ALL',
  },
  {
    id: 'new mock test', route: '/admin/mock-tests', file: 'components/admin/admin-mock-tests-manager.tsx',
    picker: /<ExamPicker exams=\{pickerExams\} name="categoryId" selectedId=\{formCategoryId\} onChange=\{setFormCategoryId\} \/>/,
    action: ['createMockTestAction', /const categoryId = formData\.get\("categoryId"\) as string;/],
    gone: [/id="mt-new-category"/],
    nc: ['name="categoryId" selectedId={formCategoryId}', 'name="categoryId" valueKey="slug" selectedId={formCategoryId}'], value: 'categoryId = exam id',
  },
];
CONTRACT.push(
  {
    // part (b): Exams › Cycles is now components/admin/cycles/recruitment-cycles.tsx — same URL, same field
    id: 'cycles exam', route: '/admin/exams/cycles', file: 'components/admin/cycles/recruitment-cycles.tsx',
    picker: /<ExamPicker exams=\{pickerExams\} valueKey="slug" selectedId=\{exam\?\.slug \?\? ""\} onChange=\{chooseExam\} \/>/,
    same: [['components/admin/cycles/recruitment-cycles.tsx', /router\.push\(`\/admin\/exams\/cycles\?category=\$\{slug\}`\)/], ['app/(site)/admin/exams/cycles/page.tsx', /const categoryFilter = params\.category;/]],
    gone: [/id="sched-exam"/],
    nc: ['valueKey="slug" selectedId={exam?.slug ?? ""}', 'selectedId={exam?.id ?? ""}'], value: '?category=<exam slug>',
  },
  {
    id: 'new cycle', route: '/admin/exams/cycles', file: 'components/admin/cycles/recruitment-cycles.tsx',
    picker: /<ExamPicker exams=\{pickerExams\} name="categoryId" selectedId=\{exam\?\.id \?\? pickerExams\[0\]\?\.id \?\? ""\} \/>/,
    action: ['createScheduleAction', /const categoryId = formData\.get\("categoryId"\) as string;/],
    gone: [/Target Exam Category/],
    nc: ['name="categoryId" selectedId={exam?.id ??', 'name="exam" selectedId={exam?.id ??'], value: 'categoryId = exam id',
  },
  {
    id: 'test programs exam', route: '/admin/mock-tests/programs', file: 'components/admin/test-programs/daily-program.tsx',
    picker: /<ExamPicker exams=\{pickerExams\} selectedId=\{examId\} action="\/admin\/mock-tests\/programs" param="exam" hideTag \/>/,
    same: [['app/(site)/admin/mock-tests/programs/page.tsx', /const wanted = params\.exam \|\| params\.category \|\| "";/]],
    gone: [/id="sched-exam"/],
    nc: ['selectedId={examId} action="/admin/mock-tests/programs"', 'selectedId={examId} valueKey="slug" action="/admin/mock-tests/programs"'], value: '?exam=<exam id> (the old ?category=<slug> still read)',
  },
);

const actionBody = (src, name) => (src.match(new RegExp(`export async function ${name}\\([\\s\\S]*?\\n\\}\\n`)) || [''])[0];
const contractRule = (row, file) => {
  const c = code(file);
  assert(row.picker.test(c), `${row.id}: the shared picker with the contracted props (${row.value})`);
  for (const g of row.gone) assert(!g.test(c), `${row.id}: the old control is still there (${g})`);
  for (const [f, re] of row.same || []) assert(re.test(f === row.file ? file : read(f)), `${row.id}: the receiving side changed (${f}: ${re})`);
  if (row.action) assert(row.action[1].test(actionBody(read(ACTIONS), row.action[0])), `${row.id}: ${row.action[0]} no longer reads the field`);
  assert(/import \{ ExamPicker \} from "@\/components\/admin\/exam-picker\/exam-picker";/.test(file), `${row.id}: imports the shared picker`);
};
const rowsTest = (rows, label) =>
  test(label, () => {
    for (const row of rows) {
      const file = read(row.file);
      contractRule(row, file);
      fires(() => contractRule(row, swap(file, row.nc[0], row.nc[1])), `${row.id}: ${row.nc[1].slice(0, 50)}`);
    }
    return rows.map((r) => `${r.id} (${r.value})`).join(' · ');
  });
rowsTest(CONTRACT, 'P-03 form / URL contract: same field name and value type at every rolled-out location (one negative control each)');

// ================================================================ P-04
const PINS = {
  // ADMIN-DATA-1 (owner answers 2026-12-13): the cycle actions validate on the server + write through the audited
  // fn_exam_cycle_save (their rules: test_admin_data_1.cjs); nothing else in the file changed
  // CF-IMAGES-HEALTH Part 1 (owner, 2026-12-15): re-pinned — only uploadBulkImportImageAction changed (+ one import); the
  // rest of actions.ts is byte-pinned to main a34109f8 by CF-IMAGES-HEALTH U-14
  // QUESTION-EDIT-FIX (owner, 2026-12-16): re-pinned — only updateQuestionHierarchyAction changed (a form naming another exam is refused)
  // BULK-IMPORT-IMAGES (owner, 2026-12-16): re-pinned — only questionFormToItem (the question form's image fields) changed
  // IMPORTER-POLISH-B (owner, 2026-12-17): re-pinned — past-paper date and shift, optional CSV columns, AI mark, time-sensitive; gate: test_importer_polish_b.cjs
  // IMPORTER-FIXPACK (owner, 2026-12-17): re-pinned — exam by name or slug (F3/F17), the duplicate rule of migration 175 (options +
  // right answer), the raw CSV row text for "incomplete row" (F8); gate: test_importer_fixpack.cjs + db/test-importer-fixpack-local.cjs
  // RBAC-FIX R-A (owner GO 20 Dec 2026): re-pinned (guard names its permission) — the four files below changed ONLY in
  // their guard lines (guardAdminAction / requireAdmin({ allowStaff }) → { permission: "<key>" }); each key is checked
  // against the pre-change baseline by test_rbac_ra.cjs
  // RBAC-RB (owner 20 Dec 2026): re-pinned — only the three cycle guards changed (mocks.edit → exams.edit, the Cycles page key)
  // MOCK-RULES 2a (owner go 27 Dec 2026): re-pinned — only createMockTestAction's new-template insert names the kind (...MOCK_KIND_FIELDS("SERIES"), migration 193 makes mock_kind NOT NULL) + its import; gate: test_mock_rules_2a.cjs K-03
  'app/(site)/admin/actions.ts': '6f32aa37e2205ded',
  'app/(site)/admin/mock-tests/patterns/from-ai/actions.ts': '1ba0b43d89091cdf',
  'app/(site)/admin/live-tests/actions.ts': 'ff1b81c688c27710',
  // ADMIN-UX-6 option A (owner-approved): approve checks 10/10 server-side + writes the EXAM_KNOWLEDGE_APPROVE audit row;
  // the service is untouched (its own pin lives in test_admin_ux6_knowledge.cjs K-08)
  // ADMIN-SEC-1 (owner-approved): approve decided from SAVED state (fn_exam_doc_approve); checklist saved per point
  'actions/admin-exam-knowledge.actions.ts': 'd7b7a218853b4d4d', // RBAC-FIX R-A: re-pinned (guard names its permission)
};
test('P-04 the server actions behind the rolled-out forms are byte-identical (pinned at admin-ux-4) and read the same fields', () => {
  const rule = (get) => {
    for (const [f, pin] of Object.entries(PINS)) assert(sha(get(f)) === pin, `${f} changed (${sha(get(f))} ≠ ${pin}): server-action logic is out of scope`);
    const a = get(ACTIONS);
    for (const n of ['createPatternAction', 'createMockTestAction', 'createScheduleAction']) assert(/formData\.get\("categoryId"\)/.test(actionBody(a, n)), `${n} reads categoryId`);
  };
  rule(read);
  fires(() => rule((f) => (f === ACTIONS ? read(f).replace('formData.get("categoryId")', 'formData.get("examId")') : read(f))), 'an action reads another field');
  return `${Object.keys(PINS).length} pins`;
});

// ================================================================ P-05
const ROLLED_PAGES = [
  'app/(site)/admin/exams/notes/page.tsx',
  'lib/admin/knowledge-data.ts', // ADMIN-UX-6: the Knowledge pages share this loader (guard first in each page)
  'app/(site)/admin/live-tests/page.tsx',
  'app/(site)/admin/mock-tests/patterns/from-ai/page.tsx',
  'app/(site)/admin/mock-tests/patterns/page.tsx',
  'app/(site)/admin/mock-tests/page.tsx',
  'app/(site)/admin/exams/cycles/page.tsx',
  'app/(site)/admin/mock-tests/programs/page.tsx',
];
test('P-05 internal (QA) exams hidden: toPickerExams drops them (keeps the selected one); every page uses it; the meta reader is read-only, guarded, paged', () => {
  const pure = (coreSrc) => {
    const C = loader({}, { [CORE]: coreSrc })(CORE);
    const meta = new Map([
      ['a', { slug: 'ssc-cgl', isActive: true, categoryId: 'c1', categoryName: 'SSC', categoryOrder: 1, isInternal: false }],
      ['q', { slug: 'qa-exam', isActive: true, categoryId: 'cq', categoryName: 'Internal', categoryOrder: 9, isInternal: true }],
      ['d', { slug: 'draft-x', isActive: false, categoryId: 'c1', categoryName: 'SSC', categoryOrder: 1, isInternal: false }],
    ]);
    const rows = [{ id: 'a', title: 'A', isActive: true }, { id: 'q', title: 'Q', isActive: true }, { id: 'd', title: 'D' }, { id: 'x', title: 'X', isActive: true, slug: 'x-own' }];
    const out = C.toPickerExams(rows, meta);
    assert(JSON.stringify(out.map((e) => e.id)) === JSON.stringify(['a', 'd', 'x']), `internal dropped: ${out.map((e) => e.id)}`);
    assert(out[0].slug === 'ssc-cgl' && out[0].categoryName === 'SSC' && out[1].isActive === false && out[2].slug === 'x-own' && out[2].categoryId === null, 'slug / category / isActive filled from the meta');
    assert(C.toPickerExams(rows, meta, 'q').some((e) => e.id === 'q') && C.toPickerExams(rows, meta, [null, 'q']).some((e) => e.id === 'q'), 'the selected internal exam stays (a direct link)');
    assert(C.pickerValue(out[0], 'slug') === 'ssc-cgl' && C.pickerValue(out[0], 'id') === 'a', 'pickerValue');
  };
  const core = read(CORE);
  pure(core);
  fires(() => pure(swap(core, '    if (m?.isInternal && !kept.has(r.id)) continue;\n', '')), 'internal exams listed');

  const readerRule = (m) => {
    const c = code(m);
    assert(/^import "server-only";/.test(m), 'server-only');
    // RBAC-FIX R-A: the guard names the picker pages' keys (any-of); "staff" = the Staff preset holds one of them
    const g = c.indexOf('await guardAdminAction({ permission: [');
    const keys = [...(c.slice(g).match(/^await guardAdminAction\(\{ permission: \[([^\]]*)\]/) || ['', ''])[1].matchAll(/"([a-z_.]+)"/g)].map((x) => x[1]);
    assert(keys.some((k) => STAFF_UX5.includes(k)), `picker meta guard: no Staff-preset key in [${keys}]`);
    assert(g > 0 && g < c.indexOf('createAdminServerSupabaseClient()') && /if \(!auth\.ok\) return new Map\(\);/.test(c), 'guard before the service-role client');
    assert(!/\.(insert|update|delete|upsert|rpc)\(/.test(c), 'read only');
    assert(/pageAll</.test(c) && /\.order\("id"\)\.range\(from, to\)/.test(c) && /exams\.truncated/.test(c), 'every exam row read (ROW-LIMIT), truncation not ignored');
  };
  const m = read(META);
  readerRule(m);
  fires(() => readerRule(swap(m, '  if (!auth.ok) return new Map();\n', '')), 'no guard check');
  fires(() => readerRule(m.replace('return out;', 'await c.from("exams").update({}).eq("id", "x");\n  return out;')), 'a write');

  const pagesRule = (get) => {
    for (const p of ROLLED_PAGES) {
      const c = code(get(p));
      assert(/toPickerExams\(/.test(c) && /loadPickerMeta\(\)/.test(c), `${p}: the picker list goes through toPickerExams (internal hidden)`);
    }
  };
  pagesRule(read);
  fires(() => pagesRule((f) => (f === ROLLED_PAGES[1] ? read(f).replace('const pickerExams = toPickerExams(', 'const pickerExams = ((x) => x)(') : read(f))), 'a page passes its raw list');
  return `${ROLLED_PAGES.length} pages`;
});

// ================================================================ P-06
// RBAC-FIX R-A: each guard names its page's key; STAFF_PAGE says who could open it before (allowStaff: true ⇔ the Staff
// preset holds the key; admin only ⇔ it does not)
const PRESETS_UX5 = require('./lib/rbac-access-fixture.cjs').readPresets(ROOT).presets;
const STAFF_UX5 = PRESETS_UX5.staff.permissions;
const GUARDS = {
  'app/(site)/admin/exams/notes/page.tsx': 'await requireAdminPage({ permission: "lessons.edit", path: "/admin/exams/notes" });',
  'app/(site)/admin/exams/knowledge/page.tsx': 'await requireAdminPage({ permission: "knowledge.edit", path: "/admin/exams/knowledge" });',
  'app/(site)/admin/live-tests/page.tsx': 'await requireAdminPage({ permission: "live_tests.manage", path: "/admin/live-tests" });',
  'app/(site)/admin/mock-tests/patterns/from-ai/page.tsx': 'await requireAdminPage({ permission: "mocks.edit", path: "/admin/mock-tests/patterns" });',
  'app/(site)/admin/mock-tests/patterns/page.tsx': 'await requireAdminPage({ permission: "mocks.edit", path: "/admin/mock-tests/patterns" });',
  'app/(site)/admin/mock-tests/page.tsx': 'await requireAdminPage({ permission: "mocks.edit", path: "/admin/mock-tests" });',
  'app/(site)/admin/exams/cycles/page.tsx': 'await requireAdminPage({ permission: "exams.edit", path: "/admin/exams/cycles" });',
  'app/(site)/admin/mock-tests/programs/page.tsx': 'await requireAdminPage({ permission: "mocks.edit", path: "/admin/mock-tests/programs" });',
  'app/(site)/admin/coverage/page.tsx': null,
};
const ADMIN_ONLY_PAGES_UX5 = new Set(['app/(site)/admin/exams/notes/page.tsx', 'app/(site)/admin/coverage/page.tsx']);
const firstAwait = (src) => {
  const c = code(src);
  const body = c.slice(c.indexOf('export default async function'));
  const m = body.match(/await [^;]+;/);
  return m ? m[0] : '';
};
test('P-06 page guards unchanged: requireAdminPage is the first awaited call of every touched page, same options', () => {
  const rule = (get) => {
    for (const [p, g] of Object.entries(GUARDS)) {
      const fa = firstAwait(get(p));
      if (g) assert(fa === g, `${p}: first await is "${fa}"`);
      else assert(/^await requireAdminPage\(\{[^}]*path: "\/admin\/coverage"[^}]*\}\);$/.test(fa), `${p}: first await is "${fa}"`);
      const key = (fa.match(/permission: "([a-z_.]+)"/) || [])[1];
      assert(key && STAFF_UX5.includes(key) === !ADMIN_ONLY_PAGES_UX5.has(p) && PRESETS_UX5.admin.permissions.includes(key), `${p}: ${key} — staff access changed`);
    }
  };
  rule(read);
  fires(() => rule((f) => (f === 'app/(site)/admin/mock-tests/page.tsx' ? read(f).replace('permission: "mocks.edit", path: "/admin/mock-tests"', 'permission: "mocks.publish", path: "/admin/mock-tests"') : read(f))), 'a guard option changed');
  fires(() => rule((f) => (f === 'app/(site)/admin/exams/knowledge/page.tsx' ? read(f).replace('  await requireAdminPage({ permission: "knowledge.edit", path: "/admin/exams/knowledge" });\n', '  const meta0 = await loadPickerMeta();\n  await requireAdminPage({ permission: "knowledge.edit", path: "/admin/exams/knowledge" });\n') : read(f))), 'a read before the guard');
  // RBAC-FIX R-A: the coverage page (admin only) handed a Staff-preset key must fail
  fires(() => rule((f) => (f === 'app/(site)/admin/coverage/page.tsx' ? read(f).replace('permission: "system.view", path: "/admin/coverage"', 'permission: "questions.view", path: "/admin/coverage"') : read(f))), 'an admin-only page opened to staff');
  return `${Object.keys(GUARDS).length} pages`;
});

// ================================================================ P-07
// ADMIN-UX-11 (owner design #147): the question screens now belong to lane ADMIN-UX-11, which adopts the shared exam
// picker on purpose (the brief: "shared exam picker"). For them the fence keeps its ADMIN-UX-5 meaning (this lane did
// not touch them: no ADMIN-UX-5 marker); the old intake wizard keeps both checks. The Factory files are gone.
const QUESTION_LANE = [
  'components/admin/admin-question-manager.tsx',
  'components/admin/questions/generate-questions.tsx',
  'components/admin/questions/review-queue.tsx',
  'components/admin/questions/type-question-form.tsx',
  'components/admin/admin-bulk-import-studio.tsx',
];
const OUT_OF_SCOPE = [...QUESTION_LANE, 'components/admin/syllabus/intake-wizard.tsx'];
test('P-07 scope: /admin/questions/** (now lane ADMIN-UX-11) and the old intake wizard are not touched by this lane', () => {
  const rule = (get) => {
    for (const f of OUT_OF_SCOPE) assert(!(QUESTION_LANE.includes(f) ? /ADMIN-UX-5/ : /exam-picker|ADMIN-UX-5/).test(get(f)), `${f} belongs to another lane`);
  };
  rule(read);
  fires(() => rule((f) => (f === OUT_OF_SCOPE[0] ? `${read(f)}\n// ADMIN-UX-5\n` : read(f))), 'a question-lane file changed');
  fires(() => rule((f) => (f === 'components/admin/syllabus/intake-wizard.tsx' ? `${read(f)}\nimport "@/components/admin/exam-picker/exam-picker";\n` : read(f))), 'the intake wizard took the picker');
  return `${OUT_OF_SCOPE.length} files`;
});

// ================================================================ part (b) — screens (approved mockup sections 1–3)
const CYC = 'components/admin/cycles/recruitment-cycles.tsx';
const CYC_VIEW = 'lib/admin/cycles-view.ts';
const CYC_STUDENTS = 'lib/admin/cycles-students.ts';
const PROG = 'components/admin/test-programs/daily-program.tsx';
const PROG_PAGE = 'app/(site)/admin/mock-tests/programs/page.tsx';
const CATS = 'components/admin/exam-onboarding/categories-panel.tsx';
const CAT_MENU = 'components/admin/exam-onboarding/category-menu.tsx';
const noop = async () => null;
const B_STUBS = {
  ...STUBS,
  '@/app/(site)/admin/actions': {
    createScheduleAction: noop, updateScheduleAction: noop, saveDailyMockProgramAction: noop, updateDailyMockProgramAction: noop,
    deactivateDailyMockProgramAction: noop, toggleDailyMockDayAction: noop,
  },
  '@/app/(site)/admin/exams/logo-actions': { saveCategoryAction: noop },
  '@/components/admin/logos/logo-drawer': { LogoDrawer: () => null },
  '@/components/exams/category-icon': { CategoryIcon: ({ category }) => h('span', { 'data-icon': category.iconKey }) },
};
const renderB = (rel, name, props, overrides = {}) => renderToStaticMarkup(h(loader(B_STUBS, overrides)(rel)[name], props));

// ---- Categories (section 1)
const cat = (o) => ({ id: o.slug, slug: o.slug, name: o.name, shortDesc: '', displayOrder: o.order, isActive: o.isActive ?? true, isInternal: o.isInternal ?? false, iconKey: o.iconKey ?? 'ssc', icon: null, activeExams: o.active ?? 0, totalExams: o.total ?? 0 });
const CAT_ROWS = [
  cat({ slug: 'ssc', name: 'SSC', order: 1, active: 3, total: 4 }),
  cat({ slug: 'defence', name: 'Defence', order: 2, iconKey: 'defence', active: 0, total: 2 }),
  cat({ slug: 'banking', name: 'Banking', order: 3, active: 1, total: 1 }),
  cat({ slug: 'qa', name: 'Internal QA', order: 9, isInternal: true, total: 1 }),
];
test('P-08 Categories: green only for Live; ↑ disabled on the first, ↓ on the last; named arrows; ⋯ menu has no Delete; exam counts link to the filtered Exams tab', () => {
  const rule = (src, menuSrc) => {
    const html = renderB(CATS, 'CategoriesPanel', { categories: CAT_ROWS, canEdit: true }, { [CATS]: src, [CAT_MENU]: menuSrc });
    const card = (slug) => (html.match(new RegExp(`<li[^>]*data-category="${slug}"[\\s\\S]*?</li>`)) || [''])[0];
    const green = (s) => /success-/.test((s.match(/<span[^>]*data-category-pill="[^"]*"[^>]*>/) || [''])[0]);
    assert(/data-category-status="live"/.test(card('ssc')) && green(card('ssc')), 'SSC (live) is green');
    for (const s of ['defence', 'qa']) assert(!green(card(s)), `${s}: a non-live status is green`);
    assert(/Coming soon/.test(card('defence')) && /Never shown on the student site/.test(card('qa')), 'Coming soon / internal footer');
    const btn = (c, k) => (c.match(new RegExp(`<button[^>]*data-category-${k}=""[^>]*>`)) || [''])[0];
    assert(/disabled=""/.test(btn(card('ssc'), 'up')) && !/disabled=""/.test(btn(card('ssc'), 'down')), 'first card: ↑ disabled, ↓ enabled');
    assert(/disabled=""/.test(btn(card('banking'), 'down')) && !/disabled=""/.test(btn(card('banking'), 'up')), 'last card: ↓ disabled, ↑ enabled');
    assert(/aria-label="Move SSC up"/.test(html) && /aria-label="Move Banking down"/.test(html), 'arrows named "Move X up/down"');
    assert(!btn(card('qa'), 'up') && !/data-category-menu/.test(card('qa')), 'internal: no arrows, no menu');
    assert(/href="\/admin\/exams\?category=ssc"/.test(card('ssc')) && /href="\/admin\/exams\?category=qa&amp;internal=1"/.test(card('qa')), 'N total exams → the Exams tab filtered by the category');
    assert(!/Built-in icon/.test(html) && /data-category-icon-kind/.test(html), 'built-in icon is small text, not a pill');
    // ADMIN-DATA-1: Delete exists only when the panel passes onDelete — admins, 0 exams (internal cards have no menu)
    assert(/\{onDelete && \(/.test(menuSrc) && /onDelete=\{canEdit && c\.totalExams === 0 \? \(\) => askDelete\(c\) : null\}/.test(src), 'Delete only for admins on a category with 0 exams');
    assert(/View on student site/.test(menuSrc) && /\{live && \(/.test(menuSrc), 'View on student site only when live');
  };
  const src = read(CATS);
  const menu = read(CAT_MENU);
  rule(src, menu);
  fires(() => rule(swap(src, '<span className={tone === "ok" ? pillLive : pillDraft}', '<span className={pillLive}'), menu), 'every status green');
  fires(() => rule(swap(src, 'disabled={first}', 'disabled={false}'), menu), '↑ enabled on the first card');
  fires(() => rule(swap(src, 'disabled={last}', 'disabled={false}'), menu), '↓ enabled on the last card');
  fires(() => rule(swap(src, 'canEdit && c.totalExams === 0 ?', 'canEdit ?'), menu), 'Delete offered on a category with exams');
  return 'statuses, arrows, menu, links';
});

// ---- Cycles (section 2)
const CY = (o) => ({ id: o.id, cycleYear: o.year, status: o.status ?? 'ACTIVE', notificationDate: o.n ?? null, applicationStartDate: o.as ?? null, applicationEndDate: o.ae ?? null, examWindowStart: o.es ?? null, examWindowEnd: o.ee ?? null });
const CYCLES = [
  CY({ id: 'c26', year: 2026, n: '2026-06-01', as: '2026-06-10', ae: '2026-07-04', es: '2027-01-10', ee: '2027-02-20' }),
  CY({ id: 'c25', year: 2025, status: 'completed', n: '2025-06-01', es: '2025-09-01', ee: '2025-09-20' }),
];
test('P-09 Cycles: "Recruitment cycles", picker + Add cycle, timeline of the existing dates, "Students see" from the student logic, past folded, no daily program', () => {
  // "Students see" is built on the server (CYC_STUDENTS, the student page's own cycleInfo) and passed as a prop; a fixed
  // "now" (13 Dec 2026, IST) keeps the expected "Next: …" line stable over time
  const NOW = new Date('2026-12-13T06:30:00Z');
  const rule = (src, viewSrc) => {
    const see = loader({ ...B_STUBS, 'server-only': {} }, { [CYC_VIEW]: viewSrc })(CYC_STUDENTS).studentsSeeById(CYCLES, true, NOW);
    const props = { exam: { id: 'e1', title: 'SSC CGL', slug: 'ssc-cgl', isActive: true }, pickerExams: EXAMS, cycles: CYCLES, studentsSee: see, todayIst: '2026-12-13' };
    const html = renderB(CYC, 'RecruitmentCycles', props, { [CYC]: src, [CYC_VIEW]: viewSrc });
    assert(/>Recruitment cycles</.test(html) && /data-cycle-add=""/.test(html), 'title + Add cycle');
    assert(/data-cycles-header-picker=""[\s\S]*?data-exam-picker=""/.test(html), 'the shared exam picker in the header');
    const cur = (html.match(/<article[^>]*data-cycle="c26"[\s\S]*?<\/article>/) || [''])[0];
    for (const l of ['Notification', 'Apply opens', 'Apply closes', 'Admit card', 'Exam window', 'Result']) assert(cur.includes(`>${l}<`), `timeline step ${l}`);
    assert(/10 Jan 2027 – 20 Feb 2027/.test(cur) && /4 Jul 2026/.test(cur), 'India dates');
    assert(/Students see: <\/span>“Cycle 2026 · Active · Next: exam starts on 10 Jan 2027”/.test(cur), `students see: ${(cur.match(/Students see:[^<]*<\/span>[^<]*/) || [''])[0]}`);
    assert(/<details[^>]*data-cycles-past=""[\s\S]*data-cycle="c25"/.test(html) && !/<details[^>]*open/.test(html), 'past cycles folded');
    assert(/data-cycle-facts=""[\s\S]*?Number of posts: [\s\S]*?Not set/.test(cur), 'ADMIN-DATA-1: the facts line (posts) under the timeline');
    const c = code(src);
    assert(!/daily|Daily|DailyMock|Daily program|moved to/i.test(c), 'no daily program (and no "moved to" note) on Cycles');
    assert(!/Target Exam Category/.test(c), 'the label is "Exam"');
  };
  const src = read(CYC);
  const view = read(CYC_VIEW);
  rule(src, view);
  fires(() => rule(swap(src, 'title="Recruitment cycles"', 'title="Schedules"'), view), 'old title');
  fires(() => rule(swap(src, '<details className="group', '<details open className="group'), view), 'past cycles unfolded');
  fires(() => rule(src.replace('</section>\n  );\n}', '<p>Daily program moved to Tests</p></section>\n  );\n}'), view), 'a "moved to" note');
  fires(() => rule(src, swap(view, 'byYear.find((c) => ["ACTIVE", "UPCOMING"].includes(c.status)) || byYear[0]', 'byYear[byYear.length - 1]')), 'students-see uses another cycle');
  // the student logic it mirrors: exam-knowledge-candidate.service.ts' cycle choice and the student page's cycleInfo()
  const svc = read('services/exam-knowledge/exam-knowledge-candidate.service.ts');
  assert(/cyclesData\.find\(\(c\) => \['ACTIVE', 'UPCOMING'\]\.includes\(c\.status\)\) \|\|\s*cyclesData\[0\]/.test(svc), 'the student cycle choice changed — re-mirror studentCycle()');
  const students = read(CYC_STUDENTS);
  assert(/^import "server-only";/.test(students) && /import \{ cycleInfo \} from "@\/lib\/exams\/exam-page";/.test(students), 'Students see uses the student page function, server-only');
  assert(/studentsSee=\{exam \? studentsSeeById\(cycles, exam\.isActive\) : \{\}\}/.test(read('app/(site)/admin/exams/cycles/page.tsx')), 'the page computes Students see on the server');
  return 'header, timeline, students see, past folded';
});

// the admin client screens never import the student site's modules: doing so regrouped webpack's chunks and grew the
// student /exams/[slug] first load past its BRAND2 P-07 budget (found by the release build, 13 Dec 2026)
const CLIENT_SCREENS = [CYC, CYC_VIEW, PROG, 'components/admin/exam-picker/exam-picker.tsx', 'lib/admin/exam-picker-core.ts', 'components/admin/exam-onboarding/category-menu.tsx'];
test('P-15 bundle boundary: the new admin client code imports no student-site module (lib/exams, content, the student page)', () => {
  const rule = (get) => {
    for (const f of CLIENT_SCREENS) {
      const imports = [...get(f).matchAll(/^import [^;]* from "([^"]+)";/gm)].map((m) => m[1]);
      const bad = imports.filter((p) => /^@\/(lib\/exams|content\/|app\/\(site\)\/exams)/.test(p));
      assert(bad.length === 0, `${f} imports ${bad.join(', ')}`);
    }
  };
  rule(read);
  fires(() => rule((f) => (f === CYC_VIEW ? read(f).replace('import { formatDateShort } from "@/lib/format";', 'import { formatDateShort } from "@/lib/format";\nimport { cycleInfo } from "@/lib/exams/exam-page";') : read(f))), 'a student module in the client view');
  return `${CLIENT_SCREENS.length} files`;
});

test('P-10 Cycle side panel: the existing form fields for both actions (edit keeps the exam window), "Exam" label', () => {
  const rule = (src) => {
    const c = code(src);
    for (const n of ['cycleYear', 'status', 'notificationDate', 'applicationStartDate', 'applicationEndDate', 'examWindowStart', 'examWindowEnd']) assert(new RegExp(`name="${n}"`).test(c), `field ${n}`);
    assert(/<input type="hidden" name="id" value=\{panel\.cycle\.id\} \/>/.test(c), 'edit sends id');
    assert(/action=\{panel\.mode === "add" \? createAction : editAction\}/.test(c) && /useActionState\(createScheduleAction, null\)/.test(c) && /useActionState\(updateScheduleAction, null\)/.test(c), 'same actions');
    assert(/<StudioDrawer\b/.test(c), 'side panel');
    const a = read(ACTIONS);
    // ADMIN-DATA-1: both actions read every field through readCycleForm (only the fields the form sent)
    for (const n of ['createScheduleAction', 'updateScheduleAction']) assert(/readCycleForm\(\(n\) => formData\.get\(n\), \(n\) => formData\.has\(n\)\)/.test(actionBody(a, n)), `${n} reads the form through readCycleForm`);
    const input = read('lib/admin/cycle-input.ts');
    for (const n of ['examWindowStart', 'examWindowEnd', 'notificationDate', 'cycleYear']) assert(new RegExp(`name: "${n}"`).test(input), `the actions read ${n}`);
  };
  const src = read(CYC);
  rule(src);
  fires(() => rule(swap(src, 'name="examWindowEnd"', 'name="examEnd"')), 'a renamed field');
  fires(() => rule(swap(src, '<input type="hidden" name="id" value={panel.cycle.id} />', '')), 'edit without id');
  return '7 fields, 2 actions';
});

// ---- Test programs (section 3)
const DAY = (dow, label, o = {}) => ({ templateId: o.t ?? null, dayOfWeek: dow, dayLabel: label, testType: o.type ?? 'daily_sectional', patternId: 'p1', patternName: 'Tier 1', activeSectionId: 's1', activeSectionName: 'Reasoning', questionCount: 25, durationMinutes: 15, totalMarks: 50, negativeMark: 0.5, language: 'english', isActive: o.on ?? true });
const WEEK = [['monday', 'Monday'], ['tuesday', 'Tuesday'], ['wednesday', 'Wednesday'], ['thursday', 'Thursday'], ['friday', 'Friday'], ['saturday', 'Saturday', { on: false }], ['sunday', 'Sunday', { type: 'full_mock' }]].map(([d, l, o]) => DAY(d, l, o));
const PROGRAM = (o = {}) => ({
  program: { categoryId: 'e1', categoryName: 'SSC CGL', categorySlug: 'ssc-cgl', launchDate: '2026-12-20', launchTime: '09:00', defaultLanguage: 'english', isActive: false, isLaunched: false, status: 'NOT_LAUNCHED', days: WEEK, totalWeeklyQuestions: 0, totalWeeklyMarks: 0, activeDaysCount: 6, ...o },
  availablePatterns: [{ id: 'p1', name: 'Tier 1', durationMinutes: 60, totalQuestions: 100, totalMarks: 200, negativeMarkValue: 0.5, sections: [{ id: 's1', name: 'Reasoning', questionCount: 25, marksPerQuestion: 2, negativeMark: 0.5 }] }],
  categories: [],
});
test('P-11 Test programs: picker (tag hidden), one program status, summary strip, 7-row table, no per-day "Live" before launch, launch only through the confirm', () => {
  const rule = (src) => {
    const html = renderB(PROG, 'DailyProgram', { data: PROGRAM(), pickerExams: EXAMS }, { [PROG]: src });
    assert(/data-programs-picker=""[\s\S]*?data-exam-picker=""/.test(html) && !/· Live<\/option>|· Draft<\/option>/.test(html), 'the shared picker with its tag hidden');
    assert(/data-program-pill="not_launched"[^>]*>Not launched</.test(html), 'one program status');
    const strip = (html.match(/<dl[^>]*data-program-summary=""[\s\S]*?<\/dl>/) || [''])[0];
    for (const t of ['Active days', '6 of 7', 'Questions a week', '150', 'Starts', '20 Dec 2026, 09:00 IST', 'Medium', 'English']) assert(strip.includes(t), `summary: ${t}`);
    assert((html.match(/<tr[^>]*data-day="/g) || []).length === 7, '7 day rows');
    const tbody = (html.match(/<tbody>[\s\S]*?<\/tbody>/) || [''])[0];
    assert(!/>Live</.test(tbody), 'a day shows "Live" while the program is not launched');
    assert((tbody.match(/role="switch"/g) || []).length === 7 && (tbody.match(/data-day-edit="/g) || []).length === 7, 'On/Off + Edit per day');
    const c = code(src);
    assert(/<button type="button" className=\{btnPrimary\} onClick=\{\(\) => setConfirmLaunch\(true\)\}[^>]*data-program-launch=""/.test(c), '"Launch program…" opens the confirm');
    assert((c.match(/\blaunchAction\b/g) || []).length === 2 && /<form action=\{launchAction\}[^>]*data-launch-confirm=""/.test(c), 'the launch action is used ONLY by the confirm form');
    assert(/<Dialog\s+open=\{confirmLaunch\}/.test(c), 'the confirm is a dialog');
  };
  const src = read(PROG);
  rule(src);
  fires(() => rule(swap(src, 'onClick={() => setConfirmLaunch(true)}', 'onClick={() => launchAction(new FormData())}')), 'launch without the confirm');
  fires(() => rule(swap(src, 'action="/admin/mock-tests/programs" param="exam" hideTag />', 'action="/admin/mock-tests/programs" param="exam" />')), 'tag shown');
  fires(() => rule(swap(src, '{d.isActive ? "On" : "Off"}', '{d.isActive ? "Live" : "Off"}')), 'per-day Live');
  fires(() => rule(swap(src, '["Medium", "English"],', '["Medium", "Both"],')), 'summary medium');
  return 'picker, status, strip, table, confirm';
});

test('P-12 Test programs keep the same actions, fields and data: launch / update / stop / day toggle', () => {
  const rule = (src, pageSrc) => {
    const c = code(src);
    for (const a of ['saveDailyMockProgramAction', 'updateDailyMockProgramAction', 'deactivateDailyMockProgramAction']) assert(new RegExp(`useActionState\\(${a}, null\\)`).test(c), `${a}`);
    assert(/toggleDailyMockDayAction\(d\.templateId!, d\.isActive\)/.test(c), 'day toggle: the same action and arguments');
    for (const n of ['categoryId', 'launchDate', 'launchTime', 'defaultLanguage', 'daysJson']) assert(new RegExp(`<input type="hidden" name="${n}" value=`).test(c), `program field ${n}`);
    assert(/name="confirmationText" value=\{stopText\}/.test(c) && /stopText !== "DEACTIVATE"/.test(c), 'stop keeps the typed DEACTIVATE');
    assert(/AdminService\.getAdminDailyMockProgram\(filter\)/.test(code(pageSrc)) && /params\.exam \|\| params\.category/.test(pageSrc), 'same data; ?exam=<id> and the old ?category=<slug>');
    const a = read(ACTIONS);
    for (const n of ['saveDailyMockProgramAction', 'updateDailyMockProgramAction']) for (const f of ['categoryId', 'launchDate', 'launchTime', 'defaultLanguage', 'daysJson']) assert(new RegExp(`formData\\.get\\("${f}"\\)`).test(actionBody(a, n)), `${n} reads ${f}`);
  };
  const src = read(PROG);
  const page = read(PROG_PAGE);
  rule(src, page);
  fires(() => rule(swap(src, '<input type="hidden" name="daysJson"', '<input type="hidden" name="days"'), page), 'a renamed field');
  fires(() => rule(src, swap(page, 'params.exam || params.category', 'params.exam')), 'old ?category= dropped');
  return '3 form actions + toggle';
});

test('P-13 route, nav, redirect and security: Test types (ADMIN-UX-16: was "Test programs") below Mock tests (staff), guard first, SEC1C lists it, old daily-program URL redirects', () => {
  const rule = (get) => {
    const nav = get('lib/admin/nav.ts');
    const mt = nav.indexOf('label: "Mock tests", href: "/admin/mock-tests"');
    // ADMIN-UX-16 (D6): the item is "Test types" with its own icon (same URL, same staff access)
    // RBAC-FIX R-A: nav entries name a permission; "staff access" = mocks.edit, a key the Staff preset holds
    const tp = nav.indexOf('label: "Test types", href: "/admin/mock-tests/programs", icon: "testTypes", permission: "mocks.edit"');
    assert(STAFF_UX5.includes('mocks.edit'), 'mocks.edit is in the Staff preset');
    // ADMIN-UX-12 (owner D3): Mock tests has 2 tabs now (Mock tests · Patterns; Sections moved into each pattern's page),
    // so the item + its tabs = 3 labels; any other item between them still fails
    assert(mt > 0 && tp > mt && nav.slice(mt, tp).split('label: "').length - 1 === 3, 'Test types is the item directly below Mock tests');
    assert(!/label: "Test programs"/.test(nav), 'no "Test programs" label left');
    assert(/\{ from: "\/admin\/exams\/cycles\/daily-program", to: "\/admin\/mock-tests\/programs" \}/.test(get('lib/admin/nav-redirects.ts')), 'redirect');
    assert(firstAwait(get(PROG_PAGE)) === 'await requireAdminPage({ permission: "mocks.edit", path: "/admin/mock-tests/programs" });', 'guard first');
    assert(/mock-tests\/programs/.test(get('scripts/test_sec1c_admin_pages.cjs')), 'SEC1C page list');
    // ADMIN-UX-12: the link moved from each Patterns row to the pattern's own page (same URL); ADMIN-UX-16 (D6): it reads "Test types"
    assert(/\/admin\/mock-tests\/programs\?category=\$\{pattern\.categorySlug\}`\} className=\{studioQuietAction\}>\s*Test types\s*<\/Link>/.test(get('components/admin/admin-sections-manager.tsx')), 'the pattern page links the new page ("Test types")');
    assert(!exists('app/(site)/admin/exams/cycles/daily-program/page.tsx'), 'no page at the old address (the redirect owns it)');
  };
  rule(read);
  fires(() => rule((f) => (f === 'lib/admin/nav-redirects.ts' ? read(f).replace('"/admin/exams/cycles/daily-program"', '"/admin/exams/daily-program"') : read(f))), 'redirect gone');
  fires(() => rule((f) => (f === PROG_PAGE ? read(f).replace('permission: "mocks.edit", path: "/admin/mock-tests/programs"', 'permission: "taxonomy.manage", path: "/admin/mock-tests/programs"') : read(f))), 'guard changed');
  fires(() => rule((f) => (f === 'lib/admin/nav.ts' ? read(f).replace('icon: "testTypes", permission: "mocks.edit",\n        tabs: [{ label: "Daily program"', 'icon: "testTypes", permission: "taxonomy.manage",\n        tabs: [{ label: "Daily program"') : read(f))), 'nav access changed');
  return 'nav, redirect, guard, SEC1C';
});

const NEW_SCREENS = [CATS, CAT_MENU, CYC, PROG];
test('P-14 touch, text, focus, India time on the new screens: buttons ≥ 48 px, no text under 12 px, focus rings, IST', () => {
  const rule = (get) => {
    for (const f of NEW_SCREENS) {
      const c = code(get(f));
      const small = c.match(/text-\[(\d+(?:\.\d+)?)px\]/g) || [];
      for (const s of small) assert(Number(s.match(/\d+(?:\.\d+)?/)[0]) >= 12, `${f}: ${s} under 12 px`);
      assert(!/\btext-(xs|\[1[01]px\]|\[11\.5px\])\b/.test(c), `${f}: text-xs / 11 px`);
      for (const m of c.matchAll(/<(button|summary)\b((?:=>|[^>])*)>/g)) { // "=>" of an inline handler is not the tag end
        const cls = m[2];
        const ok = /btn(Primary|Secondary|Icon)\b|menuItem|min-h-12|\bh-12\b/.test(cls);
        assert(ok, `${f}: a ${m[1]} under 48 px (${cls.slice(0, 90)})`);
        assert(/focus-ring|btn(Primary|Secondary|Icon)|menuItem|studioQuietAction/.test(cls), `${f}: a ${m[1]} without a focus ring`); // studioQuietAction carries focus-ring
      }
    }
    const p = code(get(PROG));
    assert(/IST/.test(p) && /getIstCurrentDateTime|getIstTomorrowDateStr/.test(p), 'test programs: India time');
    assert(/Asia\/Kolkata/.test(get('lib/format/index.ts')) && /formatDateShort/.test(get(CYC_VIEW)), 'cycle dates: India time');
  };
  rule(read);
  fires(() => rule((f) => (f === CYC ? read(f).replace('<span className="block text-[14px] font-semibold text-fg">{s.label}', '<span className="block text-[11px] font-semibold text-fg">{s.label}') : read(f))), 'text under 12 px');
  fires(() => rule((f) => (f === PROG ? read(f).replace('className={cn("focus-ring inline-flex min-h-12 min-w-16', 'className={cn("inline-flex min-h-9 min-w-16') : read(f))), 'a small target without focus');
  return `${NEW_SCREENS.length} files`;
});

// ================================================================ P-16
test('P-16 loadPickerMeta never throws, leaves no unhandled rejection, logs every failure, still groups real rows', async () => {
  // SEC1C-style client: every call returns a promise, so .select() on it is a sync TypeError.
  const recorder = () => new Proxy(function () {}, { get: (_t, p) => (p === 'then' ? undefined : recorder()), apply: () => Promise.resolve({ data: null, error: null }) });
  const q = (rows) => { const b = { select: () => b, order: () => b, range: async () => ({ data: rows, error: null }), then: (r) => r({ data: rows, error: null }) }; return b; };
  const good = { from: (t) => (t === 'exams' ? q([{ id: 'e1', slug: 'ssc-cgl', is_active: true, category_id: 'c1' }]) : q([{ id: 'c1', name: 'SSC', display_order: 2, is_internal: false }])) };
  const run = async (src, client) => {
    const stubs = { 'server-only': {}, '@/lib/auth/require-admin': { guardAdminAction: async () => ({ ok: true, isAdmin: true, role: 'admin', userId: 'u' }) }, '@/lib/supabase/server': { createAdminServerSupabaseClient: () => client } };
    let unhandled = 0;
    const logs = [];
    const on = () => { unhandled++; };
    process.on('unhandledRejection', on);
    const ce = console.error;
    console.error = (...a) => { logs.push(a.join(' ')); };
    let out;
    try { out = { map: await loader(stubs, { [META]: src })(META).loadPickerMeta() }; } catch (e) { out = { threw: e.constructor.name }; } finally { console.error = ce; }
    await new Promise((r) => setTimeout(r, 30));
    process.off('unhandledRejection', on);
    return { ...out, unhandled, logs };
  };
  const rule = async (src) => {
    const bad = await run(src, recorder());
    assert(!bad.threw && bad.map instanceof Map && bad.map.size === 0 && bad.unhandled === 0, `throwing client: ${JSON.stringify({ threw: bad.threw, size: bad.map && bad.map.size, unhandled: bad.unhandled })}`);
    assert(bad.logs.length === 1 && /^\[loadPickerMeta\] picker data unavailable/.test(bad.logs[0]), 'throwing client: no server log ' + JSON.stringify(bad.logs));
    const dbErr = { from: () => { const b = { select: () => b, order: () => b, range: async () => ({ data: null, error: { message: 'permission denied for table exams' } }), then: (r) => r({ data: [], error: null }) }; return b; } };
    const de = await run(src, dbErr);
    assert(de.map && de.map.size === 0 && de.logs.length === 1 && /permission denied for table exams/.test(de.logs[0]), 'returned DB error: not logged ' + JSON.stringify(de.logs));
    const ok = await run(src, good);
    const m = ok.map && ok.map.get('e1');
    assert(m && m.slug === 'ssc-cgl' && m.categoryName === 'SSC' && m.categoryOrder === 2 && m.isInternal === false, 'real rows: ' + JSON.stringify(m));
    assert(ok.logs.length === 0, 'success logged an error');
  };
  const src = read(META);
  await rule(src);
  // negative control: the pre-fix shape (no try, a sync query in Promise.all) must fail the rule
  const broken = swap(swap(src, '  try {\n    const c = createAdminServerSupabaseClient();', '  {\n    const c = createAdminServerSupabaseClient();'), '  } catch (err) {\n    logPickerFailure(err);\n    return new Map();\n  }\n}', '  }\n}');
  const brokenSync = swap(broken, '(async () => c.from("exam_categories").select("id, name, display_order, is_internal"))()', 'c.from("exam_categories").select("id, name, display_order, is_internal")');
  let fired = false;
  try { await rule(brokenSync); } catch (e) { if (e && e.setup) throw e; fired = true; }
  assert(fired, 'negative control did not fire: pre-fix loadPickerMeta');
  let firedLog = false;
  try { await rule(swap(src, '      logPickerFailure(exams.error ?? categories.error ?? new Error("exams read truncated"));\n', '')); } catch (e) { if (e && e.setup) throw e; firedLog = true; }
  assert(firedLog, 'negative control did not fire: a returned DB error without a log');
  return 'throwing client / DB error → empty map + one server log, 0 unhandled; real rows grouped, no log';
});

// ================================================================ G-1
test('G-1 registered in the CI offline list', () => {
  assert(/q ADMIN-UX-5 node scripts\/test_admin_ux5\.cjs \|\| fail=1/.test(read('.github/workflows/ci-gates.yml')), 'not in ci-gates.yml');
});

(async () => {
  for (const t of pending) await t();
  console.log(`\nADMIN-UX-5 offline: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
