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
    id: 'knowledge (2)', route: '/admin/exams/knowledge', file: 'components/admin/exam-knowledge/exam-knowledge-studio-view.tsx',
    picker: /<ExamPicker exams=\{pickerExams\} selectedId=\{selectedExamId\} onChange=\{\(v\) => \{ setSelectedExamId\(v\); setSelectedCycleId\(""\); \}\} \/>[\s\S]*<ExamPicker exams=\{pickerExams\} selectedId=\{selectedExamId\} onChange=\{\(v\) => \{ setSelectedExamId\(v\); setSelectedCycleId\(""\); \}\} \/>/,
    same: [['components/admin/exam-knowledge/exam-knowledge-studio-view.tsx', /examId: selectedExamId,/], ['app/(site)/admin/exams/knowledge/page.tsx', /initialSelectedExamId=\{params\?\.examId\}/]],
    gone: [/value=\{selectedExamId\} onChange=\{\(e\) =>/, /Target Examination<\/label>/],
    nc: ['<ExamPicker exams={pickerExams} selectedId={selectedExamId}', '<ExamPicker valueKey="slug" exams={pickerExams} selectedId={selectedExamId}'], value: 'state: exam id',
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
    id: 'cycles exam', route: '/admin/exams/cycles', file: 'components/admin/admin-schedules-manager.tsx',
    picker: /<ExamPicker exams=\{pickerExams\} valueKey="slug" selectedId=\{activeCategoryObj\?\.slug \?\? ""\} onChange=\{handleCategoryChange\} \/>/,
    same: [['components/admin/admin-schedules-manager.tsx', /router\.push\(`\/admin\/exams\/cycles\?category=\$\{cat\}`\);/], ['app/(site)/admin/exams/cycles/page.tsx', /const categoryFilter = params\.category;/]],
    gone: [/id="sched-exam"/],
    nc: ['valueKey="slug" selectedId={activeCategoryObj?.slug ?? ""}', 'selectedId={activeCategoryObj?.id ?? ""}'], value: '?category=<exam slug>',
  },
  {
    id: 'new cycle', route: '/admin/exams/cycles', file: 'components/admin/admin-schedules-manager.tsx',
    picker: /<ExamPicker exams=\{pickerExams\} name="categoryId" selectedId=\{activeCategoryObj \? activeCategoryObj\.id : pickerExams\[0\]\?\.id \|\| ""\} \/>/,
    action: ['createScheduleAction', /const categoryId = formData\.get\("categoryId"\) as string;/],
    gone: [/Target Exam Category/],
    nc: ['name="categoryId" selectedId={activeCategoryObj ?', 'name="exam" selectedId={activeCategoryObj ?'], value: 'categoryId = exam id',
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
  'app/(site)/admin/actions.ts': 'ecad1222225e810c',
  'app/(site)/admin/mock-tests/patterns/from-ai/actions.ts': '654c5593cec33cae',
  'app/(site)/admin/live-tests/actions.ts': '294c503c1a7ab343',
  'actions/admin-exam-knowledge.actions.ts': '880c0cb6b2a915c7',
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
  'app/(site)/admin/exams/knowledge/page.tsx',
  'app/(site)/admin/live-tests/page.tsx',
  'app/(site)/admin/mock-tests/patterns/from-ai/page.tsx',
  'app/(site)/admin/mock-tests/patterns/page.tsx',
  'app/(site)/admin/mock-tests/page.tsx',
  'app/(site)/admin/exams/cycles/page.tsx',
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
    const g = c.indexOf('await guardAdminAction({ allowStaff: true })');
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
const GUARDS = {
  'app/(site)/admin/exams/notes/page.tsx': 'await requireAdminPage({ path: "/admin/exams/notes" });',
  'app/(site)/admin/exams/knowledge/page.tsx': 'await requireAdminPage({ allowStaff: true, path: "/admin/exams/knowledge" });',
  'app/(site)/admin/live-tests/page.tsx': 'await requireAdminPage({ allowStaff: true, path: "/admin/live-tests" });',
  'app/(site)/admin/mock-tests/patterns/from-ai/page.tsx': 'await requireAdminPage({ allowStaff: true, path: "/admin/mock-tests/patterns" });',
  'app/(site)/admin/mock-tests/patterns/page.tsx': 'await requireAdminPage({ allowStaff: true, path: "/admin/mock-tests/patterns" });',
  'app/(site)/admin/mock-tests/page.tsx': 'await requireAdminPage({ allowStaff: true, path: "/admin/mock-tests" });',
  'app/(site)/admin/exams/cycles/page.tsx': 'await requireAdminPage({ allowStaff: true, path: "/admin/exams/cycles" });',
  'app/(site)/admin/coverage/page.tsx': null,
};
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
    }
  };
  rule(read);
  fires(() => rule((f) => (f === 'app/(site)/admin/mock-tests/page.tsx' ? read(f).replace('allowStaff: true, path: "/admin/mock-tests"', 'path: "/admin/mock-tests"') : read(f))), 'a guard option changed');
  fires(() => rule((f) => (f === 'app/(site)/admin/exams/knowledge/page.tsx' ? read(f).replace('  await requireAdminPage({ allowStaff: true, path: "/admin/exams/knowledge" });\n', '  const meta0 = await loadPickerMeta();\n  await requireAdminPage({ allowStaff: true, path: "/admin/exams/knowledge" });\n') : read(f))), 'a read before the guard');
  return `${Object.keys(GUARDS).length} pages`;
});

// ================================================================ P-07
const OUT_OF_SCOPE = [
  'components/admin/admin-question-manager.tsx',
  'components/admin/question-factory/generate-tab.tsx',
  'components/admin/question-factory/review-queue-tab.tsx',
  'components/admin/admin-bulk-import-studio.tsx',
  'components/admin/syllabus/intake-wizard.tsx',
];
test('P-07 scope: /admin/questions/** (the W1-B question-entry lane) and the old intake wizard are not touched by this lane', () => {
  const rule = (get) => {
    for (const f of OUT_OF_SCOPE) assert(!/exam-picker|ADMIN-UX-5/.test(get(f)), `${f} belongs to another lane`);
  };
  rule(read);
  fires(() => rule((f) => (f === OUT_OF_SCOPE[0] ? `${read(f)}\n// ADMIN-UX-5\n` : read(f))), 'a question-lane file changed');
  return `${OUT_OF_SCOPE.length} files`;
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
