#!/usr/bin/env node
/**
 * MOCK-SECTION-PATTERN (owner decision #91, 2026-12-06) — offline gate (no network, no DB).
 * ensureMockTestQuestions read pattern_sections WITHOUT a pattern filter, so a new SSC CGL mock took every pattern's
 * sections (SSC GD's five, Hindi included). A mock is now built only from the sections of its own template's pattern.
 * The real ensureMockTestQuestions runs against a fake client holding a CGL pattern (4 sections) and a GD pattern
 * (5 sections, Hindi):
 *   M-1 a CGL full-length mock gets exactly the 4 CGL sections, in order; no GD section, no Hindi
 *   M-2 a CGL weekday sectional ("monday") gets ONE section (CGL #1), not one per pattern
 *   M-3 a CGL "friday" mixed mock gets CGL #1 + #2 only
 *   M-4 a GD full-length mock gets exactly the 5 GD sections
 *   M-5 a template without a pattern builds nothing (never all sections)
 *   M-6 a failed sections read builds nothing (no partial / foreign sections)
 *   M-7 an already built mock is left alone
 *   M-8 EXAM-QUESTION-LINK-1: a CGL mock draws ONLY CGL questions, a GD mock ONLY GD questions (the pool holds both
 *       exams' questions on the same subjects); a pattern without an exam builds nothing
 *   W-1 the source: the read filters .eq("pattern_id", patternId) and returns when the template has no pattern
 *   G-1 registered in the CI offline list
 *   N-1 negative control: the pattern filter removed → M-1 FAILS (GD sections + Hindi enter the CGL mock)
 *   N-2 negative control: the no-pattern return removed → M-5 FAILS
 *   N-3 negative control: the pool's exam filter removed → M-8 FAILS (a GD question enters the CGL mock)
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const REL = 'services/assessment.service.ts';
const SRC = read(REL);
const CI = read('.github/workflows/ci-gates.yml');

let passed = 0;
let failed = 0;
const lines = [];
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  lines.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 600)}`}`);
};

// ---------- fixtures ----------
const SUBJ = { qa: 'sub-qa', gir: 'sub-gir', en: 'sub-en', ga: 'sub-ga', hi: 'sub-hi' };
const SECTIONS = [
  { id: 'cgl-1', pattern_id: 'p-cgl', subject_id: SUBJ.qa, section_name: 'Quantitative Aptitude', num_questions: 3, marks_per_question: 2, negative_mark: 0.5, section_order: 1 },
  { id: 'cgl-2', pattern_id: 'p-cgl', subject_id: SUBJ.gir, section_name: 'General Intelligence and Reasoning', num_questions: 3, marks_per_question: 2, negative_mark: 0.5, section_order: 2 },
  { id: 'cgl-3', pattern_id: 'p-cgl', subject_id: SUBJ.en, section_name: 'English Comprehension', num_questions: 3, marks_per_question: 2, negative_mark: 0.5, section_order: 3 },
  { id: 'cgl-4', pattern_id: 'p-cgl', subject_id: SUBJ.ga, section_name: 'General Awareness', num_questions: 3, marks_per_question: 2, negative_mark: 0.5, section_order: 4 },
  { id: 'gd-1', pattern_id: 'p-gd', subject_id: SUBJ.gir, section_name: 'General Intelligence and Reasoning', num_questions: 2, marks_per_question: 2, negative_mark: 0.25, section_order: 1 },
  { id: 'gd-2', pattern_id: 'p-gd', subject_id: SUBJ.ga, section_name: 'General Knowledge and General Awareness', num_questions: 2, marks_per_question: 2, negative_mark: 0.25, section_order: 2 },
  { id: 'gd-3', pattern_id: 'p-gd', subject_id: SUBJ.qa, section_name: 'Elementary Mathematics', num_questions: 2, marks_per_question: 2, negative_mark: 0.25, section_order: 3 },
  { id: 'gd-4', pattern_id: 'p-gd', subject_id: SUBJ.en, section_name: 'English', num_questions: 2, marks_per_question: 2, negative_mark: 0.25, section_order: 4 },
  { id: 'gd-5', pattern_id: 'p-gd', subject_id: SUBJ.hi, section_name: 'Hindi', num_questions: 2, marks_per_question: 2, negative_mark: 0.25, section_order: 5 },
];
// EXAM-QUESTION-LINK-1: the pool holds BOTH exams' questions on the same subjects (GD's are older → first in the order)
const EXAM_OF = { 'p-cgl': 'e-cgl', 'p-gd': 'e-gd', 'p-noexam': null };
const POOL = ['e-gd', 'e-cgl'].flatMap((ex) => Object.values(SUBJ).flatMap((s) => [1, 2, 3, 4].map((i) => ({ id: `q-${ex}-${s}-${i}`, exam_id: ex, status: 'published', canonical_topic_id: `t-${s}`, topics: { subject_id: s }, question_versions: [{ id: `v-${ex}-${s}-${i}` }] }))));

function fakeDb(scn) {
  const inserted = { mock_sections: [], mock_questions: [] };
  let secN = 0;
  const from = (table) => {
    const st = { table, filters: [], op: 'select', head: false, payload: null };
    const resolve = () => {
      if (st.op === 'insert') {
        if (table === 'mock_sections') { const id = `ms-${++secN}`; inserted.mock_sections.push({ ...st.payload, id }); return { data: { id }, error: null }; }
        if (table === 'mock_questions') { inserted.mock_questions.push(...st.payload); return { data: null, error: null }; }
        return { data: null, error: null };
      }
      if (table === 'mock_questions') return { data: null, count: scn.built ? 5 : 0, error: null };
      if (table === 'mock_tests') return { data: scn.test, error: null };
      if (table === 'exam_patterns') {
        const id = (st.filters.find(([col]) => col === 'id') || [])[1];
        return { data: id in EXAM_OF ? { id, exam_cycles: EXAM_OF[id] ? { exam_id: EXAM_OF[id] } : null } : null, error: null };
      }
      if (table === 'questions') {
        let rows = POOL.slice();
        for (const [col, val] of st.filters) if (!col.includes('.')) rows = rows.filter((r) => r[col] === val);
        return { data: rows, error: null };
      }
      if (table === 'pattern_sections') {
        if (scn.failSections) return { data: null, error: { code: '57014', message: 'statement timeout' } };
        let rows = SECTIONS.slice();
        for (const [col, val] of st.filters) rows = rows.filter((r) => r[col] === val);
        return { data: rows.sort((a, b) => a.section_order - b.section_order), error: null };
      }
      return { data: [], error: null };
    };
    const b = {
      select(_s, opts) { if (opts && opts.head) st.head = true; return b; },
      insert(p) { st.op = 'insert'; st.payload = p; return b; },
      eq(col, val) { st.filters.push([col, val]); return b; },
      order() { return b; }, range() { return b; }, limit() { return b; },
      single() { return Promise.resolve(resolve()); }, maybeSingle() { return Promise.resolve(resolve()); },
      then(ok, ko) { return Promise.resolve(resolve()).then(ok, ko); },
    };
    return b;
  };
  return { db: { from }, inserted };
}

const transpile = (text, f) => ts.transpileModule(text, { fileName: f, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
const anyStub = () => new Proxy(function () {}, { get: (_t, p) => (p === '__esModule' ? true : anyStub()), apply: () => undefined });
let n = 0;
function loadService(text, fake) {
  const f = path.join(ROOT, REL.replace(/\.ts$/, `.__msp${n++}.ts`));
  const m = new Module(f, module);
  m.filename = f;
  m.paths = Module._nodeModulePaths(path.dirname(f));
  m.require = (id) => {
    if (id === '@/lib/supabase/server') return { createServerSupabaseClient: async () => fake.db, createAdminServerSupabaseClient: () => fake.db };
    if (id === '@/lib/supabase/page-all') return { readAllRows: async (_label, page) => (await page(0, 9999)).data };
    if (id.startsWith('@/') || id === 'next/cache') return anyStub();
    return require(id);
  };
  m._compile(transpile(text, f), f);
  return m.exports.AssessmentService;
}
const mock = (slug, type, patternId) => ({ id: `m-${slug}`, title: slug, slug, template_id: 'tpl', mock_templates: { id: 'tpl', title: 't', slug: 't', test_type: type, pattern_id: patternId, exam_id: 'e', description: '{}' } });
async function build(text, scn) {
  const fake = fakeDb(scn);
  await loadService(text, fake).ensureMockTestQuestions(scn.test ? scn.test.id : 'x');
  const secs = fake.inserted.mock_sections;
  return { names: secs.map((s) => s.section_name), ids: secs, qs: fake.inserted.mock_questions, examsOf: [...new Set(fake.inserted.mock_questions.map((q) => q.question_version_id.split('-').slice(1, 3).join('-')))] };
}
const CGL4 = ['Quantitative Aptitude', 'General Intelligence and Reasoning', 'English Comprehension', 'General Awareness'];
const GD5 = ['General Intelligence and Reasoning', 'General Knowledge and General Awareness', 'Elementary Mathematics', 'English', 'Hindi'];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function m1(text) {
  const r = await build(text, { test: mock('cgl-full-1', 'full_length', 'p-cgl') });
  return { ok: same(r.names, CGL4) && !r.names.includes('Hindi') && r.qs.length === 12, detail: `${r.names.join(' | ')} (${r.qs.length} q)` };
}
async function m8(text) {
  const cgl = await build(text, { test: mock('cgl-full-x', 'full_length', 'p-cgl') });
  const gd = await build(text, { test: mock('gd-full-x', 'full_length', 'p-gd') });
  const none = await build(text, { test: mock('noexam-full', 'full_length', 'p-noexam') });
  const ok = cgl.qs.length > 0 && same(cgl.examsOf, ['e-cgl']) && gd.qs.length > 0 && same(gd.examsOf, ['e-gd']) && none.qs.length === 0;
  return { ok, detail: `cgl→${cgl.examsOf.join(',')} gd→${gd.examsOf.join(',')} noexam→${none.qs.length}` };
}
async function m5(text) {
  const r = await build(text, { test: mock('nopattern-full', 'full_length', null) });
  return { ok: r.names.length === 0 && r.qs.length === 0, detail: r.names.join(' | ') };
}

(async () => {
  let r;
  r = await m1(SRC); check('M-1 a CGL full-length mock gets exactly the 4 CGL sections (no GD section, no Hindi)', r.ok, r.detail);
  r = await build(SRC, { test: mock('cgl-monday-sectional', 'daily_sectional', 'p-cgl') });
  check('M-2 a CGL "monday" sectional gets ONE section (CGL #1)', same(r.names, ['Quantitative Aptitude']), r.names.join(' | '));
  r = await build(SRC, { test: mock('cgl-friday-mixed', 'mixed', 'p-cgl') });
  check('M-3 a CGL "friday" mixed mock gets CGL #1 + #2 only', same(r.names, CGL4.slice(0, 2)), r.names.join(' | '));
  r = await build(SRC, { test: mock('gd-full-1', 'full_length', 'p-gd') });
  check('M-4 a GD full-length mock gets exactly the 5 GD sections', same(r.names, GD5), r.names.join(' | '));
  r = await m5(SRC); check('M-5 a template without a pattern builds nothing', r.ok, r.detail);
  r = await build(SRC, { test: mock('cgl-full-2', 'full_length', 'p-cgl'), failSections: true });
  check('M-6 a failed sections read builds nothing', r.names.length === 0 && r.qs.length === 0, r.names.join(' | '));
  r = await m8(SRC); check('M-8 a CGL mock draws only CGL questions, a GD mock only GD questions; no exam → nothing', r.ok, r.detail);
  r = await build(SRC, { test: mock('cgl-full-3', 'full_length', 'p-cgl'), built: true });
  check('M-7 an already built mock is left alone', r.names.length === 0, r.names.join(' | '));

  const fnStart = SRC.indexOf('static async ensureMockTestQuestions(');
  const body = SRC.slice(fnStart, SRC.indexOf('\n  static ', fnStart + 10));
  check('W-1 the sections read filters by the template\'s pattern; no pattern → return', /const patternId: string \| null = tpl\?\.pattern_id \?\? null;\n\s+if \(!patternId\) return;/.test(body) && /\.from\("pattern_sections"\)[\s\S]{0,200}?\.eq\("pattern_id", patternId\)/.test(body));
  check('G-1 registered in the CI offline list', /q MOCK-SECTION-PATTERN node scripts\/test_mock_section_pattern\.cjs \|\| fail=1/.test(CI));

  const brk = (from, to) => { if (!SRC.includes(from)) throw new Error(`negative control did not change the source: ${from.slice(0, 60)}`); return SRC.replace(from, to); };
  const noFilter = brk('        .eq("pattern_id", patternId)\n', '').replace('.filter((ps) => ps.pattern_id === patternId)', '');
  r = await m1(noFilter); check('N-1 the pattern filter removed → the CGL mock takes GD sections + Hindi (must fail)', !r.ok, 'the broken copy still passed');
  r = await m5(brk('      if (!patternId) return;\n', '').replace('.eq("pattern_id", patternId)', '').replace('.filter((ps) => ps.pattern_id === patternId)', '').replace('      if (!mockExamId) return;\n', ''));
  check('N-2 the no-pattern return removed → a pattern-less mock takes every section (must fail)', !r.ok, 'the broken copy still passed');

  r = await m8(brk('        .eq("exam_id", mockExamId) // EXAM-QUESTION-LINK-1: this mock\'s exam only\n', ''));
  check('N-3 the pool\'s exam filter removed → a GD question enters the CGL mock (must fail)', !r.ok, 'the broken copy still passed');

  for (const l of lines) console.log(l);
  console.log(`\nMOCK-SECTION-PATTERN: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FAIL  MOCK-SECTION-PATTERN crashed:', e.stack); process.exit(1); });
