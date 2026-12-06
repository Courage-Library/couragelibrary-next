#!/usr/bin/env node
/**
 * MOCK-SECTION-PATTERN (owner decision #91, 2026-12-06; reworked for MOCK-SAFETY-1) — offline gate (no network, no DB).
 * The old lazy builder read pattern_sections WITHOUT a pattern filter, so a new SSC CGL mock took every pattern's
 * sections (SSC GD's five, Hindi included). MOCK-SAFETY-1 moved the targeting rule into lib/mocks/mock-plan.ts
 * (planMockSections) and the build into fn_mock_build (migration 160). This gate runs the real planMockSections on a
 * CGL pattern (4 sections) and a GD pattern (5 sections, Hindi), and pins the database side:
 *   M-1 a CGL full-length mock plans exactly the 4 CGL sections, in order; no GD section, no Hindi
 *   M-2 a CGL weekday sectional ("monday") plans ONE section (CGL #1), not one per pattern
 *   M-3 a CGL "friday" mixed mock plans CGL #1 + #2 only
 *   M-4 a GD full-length mock plans exactly the 5 GD sections
 *   M-5 a template without a pattern plans nothing (never all sections)
 *   M-6 a sectional template with questionCount 10 plans required 10; full-length uses each section's num_questions
 *   W-1 fn_mock_build accepts only sections of the mock's own pattern (ps.pattern_id = v_mock.pattern_id)
 *   W-2 EXAM-QUESTION-LINK-1: fn_mock_build and fn_mock_section_counts draw only the mock's exam's questions
 *       (q.exam_id = v_exam / p_exam_id), the exam taken from the pattern's cycle; no exam → refuse
 *   W-3 the old lazy builder is gone from assessment.service.ts (a start never builds)
 *   G-1 registered in the CI offline list
 *   N-1 negative control: the plan's pattern filter removed → M-1 FAILS (GD sections + Hindi enter the CGL mock)
 *   N-2 negative control: the no-pattern return removed → M-5 FAILS
 *   N-3 negative control: the builder's SQL exam filter removed → W-2 FAILS
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const PLAN_REL = 'lib/mocks/mock-plan.ts';
const PLAN = read(PLAN_REL);
const MIG = read('supabase/migrations/20261206000160_mock_safety_1.sql');
const SVC = read('services/assessment.service.ts');
const CI = read('.github/workflows/ci-gates.yml');

let passed = 0;
let failed = 0;
const lines = [];
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  lines.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 600)}`}`);
};

const transpile = (text, f) => ts.transpileModule(text, { fileName: f, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
let n = 0;
function loadPlan(text) {
  const f = path.join(ROOT, PLAN_REL.replace(/\.ts$/, `.__msp${n++}.ts`));
  const m = new Module(f, module);
  m.filename = f;
  m.paths = Module._nodeModulePaths(path.dirname(f));
  m._compile(transpile(text, f), f);
  return m.exports;
}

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
const tpl = (type, patternId, desc = '{}') => ({ pattern_id: patternId, test_type: type, description: desc });
const CGL4 = ['Quantitative Aptitude', 'General Intelligence and Reasoning', 'English Comprehension', 'General Awareness'];
const GD5 = ['General Intelligence and Reasoning', 'General Knowledge and General Awareness', 'Elementary Mathematics', 'English', 'Hindi'];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const names = (plan) => plan.map((p) => p.sectionName);

function m1(text) {
  const p = loadPlan(text).planMockSections(tpl('full_length', 'p-cgl'), 'cgl-full-1', SECTIONS);
  return { ok: same(names(p), CGL4) && p.every((s) => s.patternSectionId.startsWith('cgl-')), detail: names(p).join(' | ') };
}
function m5(text) {
  const p = loadPlan(text).planMockSections(tpl('full_length', null), 'nopattern-full', SECTIONS);
  return { ok: p.length === 0, detail: names(p).join(' | ') };
}
// the SQL exam filter: both the counter and the builder's pick take only the mock's exam's questions
function w2(sql) {
  const counts = sql.slice(sql.indexOf('CREATE FUNCTION public.fn_mock_section_counts'), sql.indexOf('CREATE FUNCTION public.fn_mock_build_state'));
  const build = sql.slice(sql.indexOf('CREATE FUNCTION public.fn_mock_build('), sql.indexOf('CREATE FUNCTION public.fn_mock_publish'));
  const okCounts = (counts.match(/WHERE q\.exam_id = p_exam_id AND t\.root_subject_id = s\.sid/g) || []).length === 2;
  const okBuild = /WHERE q\.exam_id = v_exam AND t\.root_subject_id = v_ps\.subject_id AND q\.status = 'published'/.test(build)
    && /SELECT cy\.exam_id INTO v_exam\s+FROM public\.exam_patterns p JOIN public\.exam_cycles cy ON cy\.id = p\.exam_cycle_id\s+WHERE p\.id = v_mock\.pattern_id;\s+IF v_exam IS NULL THEN\s+RAISE EXCEPTION/.test(build);
  return { ok: okCounts && okBuild, detail: `counts ${okCounts} build ${okBuild}` };
}

try {
  const P = loadPlan(PLAN);
  let r = m1(PLAN); check('M-1 a CGL full-length mock plans exactly the 4 CGL sections (no GD section, no Hindi)', r.ok, r.detail);
  let p = P.planMockSections(tpl('daily_sectional', 'p-cgl'), 'cgl-monday-sectional', SECTIONS);
  check('M-2 a CGL "monday" sectional plans ONE section (CGL #1)', same(names(p), ['Quantitative Aptitude']), names(p).join(' | '));
  p = P.planMockSections(tpl('mixed', 'p-cgl'), 'cgl-friday-mixed', SECTIONS);
  check('M-3 a CGL "friday" mixed mock plans CGL #1 + #2 only', same(names(p), CGL4.slice(0, 2)), names(p).join(' | '));
  p = P.planMockSections(tpl('full_length', 'p-gd'), 'gd-full-1', SECTIONS);
  check('M-4 a GD full-length mock plans exactly the 5 GD sections', same(names(p), GD5), names(p).join(' | '));
  r = m5(PLAN); check('M-5 a template without a pattern plans nothing', r.ok, r.detail);
  const s10 = P.planMockSections(tpl('sectional', 'p-cgl', JSON.stringify({ activeSectionId: 'cgl-3', questionCount: 10 })), 'cgl-x', SECTIONS);
  const full = P.planMockSections(tpl('full_length', 'p-gd', JSON.stringify({ questionCount: 10 })), 'gd-x', SECTIONS);
  check('M-6 sectional questionCount 10 → required 10; full-length → each section\'s num_questions', same(names(s10), ['English Comprehension']) && s10[0].required === 10 && full.every((s) => s.required === 2), JSON.stringify([s10.map((s) => s.required), full.map((s) => s.required)]));

  check('W-1 fn_mock_build accepts only sections of the mock\'s own pattern', /WHERE ps\.id = \(v_item ->> 'pattern_section_id'\)::uuid AND ps\.pattern_id = v_mock\.pattern_id;\n\s+IF NOT FOUND THEN\n\s+RAISE EXCEPTION 'MOCK_BUILD: section % is not a section of the mock''s pattern'/.test(MIG));
  r = w2(MIG); check('W-2 the counter and the builder take only the mock\'s exam\'s questions; no exam → refuse', r.ok, r.detail);
  check('W-3 the old lazy builder is gone (a start never builds)', !/ensureMockTestQuestions\s*\(/.test(SVC) && !/from\("mock_sections"\)\s*\.insert|from\("mock_questions"\)\s*\.insert/.test(SVC));
  check('G-1 registered in the CI offline list', /q MOCK-SECTION-PATTERN node scripts\/test_mock_section_pattern\.cjs \|\| fail=1/.test(CI));

  const brk = (src, from, to) => { if (!src.includes(from)) throw new Error(`negative control did not change the source: ${from.slice(0, 60)}`); return src.replace(from, to); };
  r = m1(brk(PLAN, '.filter((ps) => ps.pattern_id === patternId)', ''));
  check('N-1 the plan\'s pattern filter removed → the CGL mock takes GD sections + Hindi (must fail)', !r.ok, 'the broken copy still passed');
  r = m5(brk(brk(PLAN, '  if (!patternId) return [];\n', ''), '.filter((ps) => ps.pattern_id === patternId)', ''));
  check('N-2 the no-pattern return removed → a pattern-less mock takes every section (must fail)', !r.ok, 'the broken copy still passed');
  r = w2(brk(MIG, 'WHERE q.exam_id = v_exam AND t.root_subject_id = v_ps.subject_id', 'WHERE t.root_subject_id = v_ps.subject_id'));
  check('N-3 the builder\'s exam filter removed → W-2 (must fail)', !r.ok, 'the broken copy still passed');
} catch (e) {
  check('MOCK-SECTION-PATTERN ran', false, e.stack);
}

for (const l of lines) console.log(l);
console.log(`\nMOCK-SECTION-PATTERN: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
