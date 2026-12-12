#!/usr/bin/env node
/**
 * PATTERN-INTAKE-1 P0 (owner, 2026-12-05) — offline gate PATTERN-FORM (no network, no DB). The New pattern form showed
 * 100 / 200 / 60 / 0.5 / "Tier 1 (CBE)" for every exam and the server filled blanks with the same numbers silently; the
 * "Active" box was ignored (every new pattern active).
 *   F-1 parsePatternForm (lib/admin/pattern-form.ts): a complete form passes; EVERY blank field is refused (never a
 *       default); invalid values refused (0 / 1.5 / 501 questions, 0 marks, 0 / 601 minutes, negative mark < 0);
 *       Active = true only when ticked ("on"); unticked → false
 *   F-2 server: createPatternAction and updatePatternAction check through parsePatternForm; no `|| 100 / 200 / 60 / 0.5`
 *       or "Tier 1 (CBE)" fallback; create inserts is_active from the box; update never touches is_active
 *   F-3 form: the new pattern's fields start empty (no defaultValue 100 / 200 / 60 / 0.5 / "Tier 1 (CBE)"), are required,
 *       the Active box is unticked by default; changing the exam clears the fields; "Copy from" lists copySourcesFor
 *       (this exam only)
 *   F-4 copySourcesFor: only the selected exam's own patterns; no exam → none
 *   G-1 registered in the CI offline list
 *   N-1…N-6 negative controls (each must FAIL): a blank number defaulted; the server inserting is_active: true; the box
 *       ticked by default; Copy from offering every exam's patterns; a `|| 100` fallback back in the server; a
 *       defaultValue={100} back in the form
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 600)}`}`);
};
const loadText = (rel, text) => {
  const f = path.join(ROOT, rel);
  const m = new Module(f, module);
  m.filename = f;
  m._compile(ts.transpileModule(text, { fileName: f, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, f);
  return m.exports;
};

const F = {
  helper: 'lib/admin/pattern-form.ts',
  actions: 'app/(site)/admin/actions.ts',
  form: 'components/admin/admin-patterns-manager.tsx',
  ci: '.github/workflows/ci-gates.yml',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));

const FULL = { name: 'SSC GD CBE', tierName: 'Single stage (CBE)', totalQuestions: '80', totalMarks: '160', durationMinutes: '60', negativeMarkValue: '0.5' };
const getter = (o) => (k) => (k in o ? o[k] : null);
const fnBody = (src, name) => (src.match(new RegExp(`export async function ${name}\\([\\s\\S]*?\\n\\}\\n`)) || [''])[0];

function rules(H, src) {
  const bad = [];
  const rule = (name, ok, detail = '') => { if (!ok) bad.push(`${name}${detail ? ` (${String(detail).slice(0, 300)})` : ''}`); };

  // F-1
  const ok = H.parsePatternForm(getter(FULL));
  rule('F-1a a complete form passes with the typed values', ok.ok && ok.values.totalQuestions === 80 && ok.values.totalMarks === 160 && ok.values.durationMinutes === 60 && ok.values.negativeMarkValue === 0.5 && ok.values.tierName === 'Single stage (CBE)', JSON.stringify(ok));
  rule('F-1b unticked Active → inactive; ticked → active', ok.ok && ok.values.isActive === false && H.parsePatternForm(getter({ ...FULL, isActive: 'on' })).values?.isActive === true);
  for (const k of Object.keys(FULL)) {
    const r = H.parsePatternForm(getter({ ...FULL, [k]: '' }));
    rule(`F-1c blank ${k} refused (no default)`, r.ok === false, JSON.stringify(r));
    const r2 = H.parsePatternForm(getter(Object.fromEntries(Object.entries(FULL).filter(([x]) => x !== k))));
    rule(`F-1d missing ${k} refused (no default)`, r2.ok === false);
  }
  for (const [k, v] of [['totalQuestions', '0'], ['totalQuestions', '1.5'], ['totalQuestions', '501'], ['totalMarks', '0'], ['durationMinutes', '0'], ['durationMinutes', '601'], ['negativeMarkValue', '-0.25'], ['totalQuestions', 'abc']]) {
    rule(`F-1e ${k}=${v} refused`, H.parsePatternForm(getter({ ...FULL, [k]: v })).ok === false);
  }
  rule('F-1f negative mark 0 (no negative marking) is allowed', H.parsePatternForm(getter({ ...FULL, negativeMarkValue: '0' })).ok === true);

  // F-2
  const create = fnBody(src.actions, 'createPatternAction');
  const update = fnBody(src.actions, 'updatePatternAction');
  rule('F-2a create checks through parsePatternForm', /const form = parsePatternForm\(\(k\) => formData\.get\(k\)\);\n\s+if \(!form\.ok\) return \{ error: form\.error \};/.test(create));
  rule('F-2b update checks through parsePatternForm', /const form = parsePatternForm\(\(k\) => formData\.get\(k\)\);\n\s+if \(!form\.ok\) return \{ error: form\.error \};/.test(update));
  const fallback = /\|\|\s*(100|200|60|0\.5)\b|"Tier 1 \(CBE\)"/;
  rule('F-2c no silent default in create / update', !fallback.test(create) && !fallback.test(update), (create.match(fallback) || update.match(fallback) || [''])[0]);
  rule('F-2d create inserts is_active from the box', /is_active: isActive,/.test(create) && !/is_active: true/.test(create));
  rule('F-2e update never touches is_active', !/is_active/.test(update.replace(/\/\/[^\n]*/g, '')));

  // F-3
  rule('F-3a no fixed defaults in the new-pattern fields', !/id="pt-new-[a-z]+"[^>]*defaultValue=\{?("Tier 1 \(CBE\)"|100|200|60|0\.5)\}?/.test(src.form));
  for (const f of ['tier', 'questions', 'marks', 'duration', 'negative']) {
    rule(`F-3b pt-new-${f} is required and starts from the blank state`, new RegExp(`id="pt-new-${f}"[^>]*value=\\{newFields\\.[a-zA-Z]+\\}[^>]*required`).test(src.form));
  }
  rule('F-3c the fields start blank and the exam change clears them', /const BLANK = \{ tierName: "", totalQuestions: "", totalMarks: "", durationMinutes: "", negativeMarkValue: "" \};/.test(src.form) && /setNewExamId\(id\);\n\s+setNewFields\(BLANK\);/.test(src.form) && /<ExamPicker exams=\{pickerExams\} name="categoryId" selectedId=\{newExamId\} onChange=\{chooseNewExam\} \/>/.test(src.form)); // ADMIN-UX-5: the shared picker calls chooseNewExam
  rule('F-3d the Active box is unticked by default', /<input id="pt-new-active" type="checkbox" name="isActive" className="size-4" \/>/.test(src.form));
  rule('F-3e Copy from lists this exam only', /const copySources = useMemo\(\(\) => copySourcesFor\(patterns, newExamId\), \[patterns, newExamId\]\);/.test(src.form) && /copySources\.map\(/.test(src.form));

  // F-4
  const pats = [{ id: 'a', categoryId: 'gd' }, { id: 'b', categoryId: 'cgl' }, { id: 'c', categoryId: 'gd' }];
  rule('F-4 copySourcesFor: only the exam\'s own patterns; no exam → none', H.copySourcesFor(pats, 'gd').map((p) => p.id).join() === 'a,c' && H.copySourcesFor(pats, '').length === 0 && H.copySourcesFor(pats, 'x').length === 0);
  return bad;
}

const H = loadText(F.helper, SRC.helper);
const real = rules(H, SRC);
const groups = { 'F-1': 'parsePatternForm: blanks refused (no defaults), ranges, Active only when ticked', 'F-2': 'server: create + update checked, no fallbacks, is_active from the box', 'F-3': 'form: empty required fields, Active unticked, Copy from this exam only', 'F-4': 'copySourcesFor: the selected exam only' };
for (const [g, label] of Object.entries(groups)) {
  const f = real.filter((x) => x.startsWith(g));
  check(`${g} ${label}`, f.length === 0, f.join('; '));
}
check('G-1 registered in the CI offline list', /q PATTERN-FORM node scripts\/test_pattern_form\.cjs \|\| fail=1/.test(SRC.ci));

const mut = (text, a, b) => {
  if (!text.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 80)}`);
  return text.replace(a, b);
};
const NEG = [
  ['N-1 a blank number defaulted', { helper: mut(SRC.helper, '    errors.push(`${label} is required.`);\n    return NaN;', '    return 100;') }],
  ['N-2 the server inserting is_active: true', { actions: mut(SRC.actions, 'is_active: isActive, //', 'is_active: true, //') }],
  ['N-3 the Active box ticked by default', { form: mut(SRC.form, '<input id="pt-new-active" type="checkbox" name="isActive" className="size-4" />', '<input id="pt-new-active" type="checkbox" name="isActive" defaultChecked className="size-4" />') }],
  ['N-4 Copy from offering every exam', { helper: mut(SRC.helper, 'return patterns.filter((p) => p.categoryId === examId);', 'return patterns;') }],
  ['N-5 a `|| 100` fallback back in the server', { actions: mut(SRC.actions, '  const { name, tierName, durationMinutes, totalQuestions, totalMarks, negativeMarkValue, isActive } = form.values;', '  const { name, tierName, durationMinutes, totalMarks, negativeMarkValue, isActive } = form.values;\n  const totalQuestions = Number(formData.get("totalQuestions") || 100);') }],
  ['N-6 defaultValue={100} back in the form', { form: mut(SRC.form, 'type="number" min={1} value={newFields.totalQuestions} onChange={setNewField("totalQuestions")}', 'type="number" min={1} defaultValue={100}') }],
];
for (const [name, over] of NEG) {
  let caught;
  try {
    const src = { ...SRC, ...over };
    caught = rules(over.helper ? loadText(F.helper, over.helper) : H, src).length > 0;
  } catch (e) {
    caught = false;
    console.log(`        (${e.message})`);
  }
  check(`${name} → caught`, caught);
}

console.log(`\nPATTERN-FORM: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
