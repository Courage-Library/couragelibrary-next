#!/usr/bin/env node
/**
 * IMPORTER-PASSAGE-COPY (owner, 27 Dec 2026) — passage sets are live (PASSAGE-GROUPS P1), so the bulk importer says how to use
 * them. UI and prompt text only: the checks, the import (DRAFT, admin-only commit) and the server are unchanged.
 *   C-01 the too-long passage hint: the owner's words (one row) and their plural (many rows), in the "Why" line and the open
 *        row; "keep aside" / "passage groups" is gone from the importer
 *   C-02 "See an example" in the open row: three rows that the REAL set rules accept as one set of two + a question without
 *        a passage (lib/questions/passage-set.ts findPassageSets)
 *   C-03 the AI prompt (the real function, run): 17 columns ending passage_key, passage_text; the passage once on the first row
 *        of a set, the rows of a set together, 2–10 questions; the page accepts the prompt's header
 *   C-04 STEP3-ALIGN-PAGES P-9 (local browser gate) pins the open row's facts with their "Language: …" part
 *   C-05 bug HIGH (owner, 27 Dec — CGL26-AISKILLS row 17): two options of one question are equal only when the same text
 *        after trimming, collapsing whitespace and case-folding — punctuation counts (", " vs "; " is accepted), through
 *        the REAL CSV → item step and Gate 1; truly equal options, and options that differ only in spaces or case, are refused
 * Every rule has negative controls: the same rule on a changed source must fail.
 * Run: node scripts/test_importer_passage_copy.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co';
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const LIB = 'lib/admin/check-groups.ts';
const EXAMPLE = 'lib/admin/passage-example.ts';
const SET = 'lib/questions/passage-set.ts';
const STUDIO = 'components/admin/admin-bulk-import-studio.tsx';
const P9 = 'scripts/live/test_step3_align_pages.cjs';
const GATES = 'services/question-factory/question-validation.service.ts';
const CSV = 'services/question-factory/question-csv-importer.service.ts';

const NOTE_ONE = 'This question carries a long passage. Put the passage in passage_text (first row of the set) and give each question of the passage the same passage_key.';
const NOTE_MANY = 'These questions carry long passages. Put each passage in passage_text (first row of its set) and give each question of a passage the same passage_key.';

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const info = await fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.stack ? e.stack : e).slice(0, 1800)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
const same = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

function loader(overrides = {}) {
  const cache = new Map();
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const file = path.join(ROOT, rel);
    const js = ts.transpileModule(overrides[rel] ?? read(rel), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    const m = new Module(file, module);
    cache.set(rel, m);
    m.filename = file;
    m.paths = Module._nodeModulePaths(path.dirname(file));
    m.require = (id) => {
      if (id === 'server-only') return {};
      let t = null;
      if (id.startsWith('@/')) t = id.slice(2);
      else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
      if (t === null) return require(id);
      const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
      if (!cand) throw new Error(`unresolved ${id}`);
      return load(cand);
    };
    m._compile(js, file);
    return m.exports;
  };
  return load;
}
/** each control: [what, file, from, to] — the rule on the changed source must fail */
async function controls(rule, list) {
  for (const [what, file, from, to] of list) {
    const src = read(file);
    if (src.split(from).length < 2) throw new Error(`control setup "${what}": text not in ${file}`);
    let threw = false;
    try {
      await rule({ [file]: src.replace(from, () => to) });
    } catch {
      threw = true;
    }
    if (!threw) throw new Error(`negative control not caught: ${what}`);
  }
  return list.length;
}

// ------------------------------------------------------------------------------------------------------------- C-01
const LONG = '[GATE_1_SCHEMA] stem exceeds 2000 characters.';
const CLOZE = `Read the passage and fill in the blanks. ${'The rains came late that year (1) and the river (2) rose slowly. '.repeat(40)}`;
const facts = (index) => ({ index, status: 'problem', reasons: [LONG], marker: null, explanation: 'x'.repeat(60), question: CLOZE });
function ruleHint(over = {}) {
  const L = loader(over)(LIB);
  same(L.PASSAGE_NOTE, NOTE_ONE, "the owner's words");
  same(L.PASSAGE_NOTE_MANY, NOTE_MANY, 'their plural');
  const one = L.groupProblems([facts(17)]);
  same(one.map((g) => [g.key, g.tag, g.fix, g.note]), [['question-long-passage', 'Too long', NOTE_ONE, NOTE_ONE]], 'one passage row');
  same(L.whyNote(45, one).parts.map((p) => p.text), [`Row 18: question text (with its passage) is longer than 2,000 characters. ${NOTE_ONE}`], 'the "Why" line, one row');
  const two = L.groupProblems([facts(17), facts(19)]);
  same(L.whyNote(45, two).parts.map((p) => p.text), [`Rows 18 and 20: question text (with its passage) is longer than 2,000 characters. ${NOTE_MANY}`], 'the "Why" line, two rows');
  const s = code(over[STUDIO] ?? read(STUDIO));
  assert(/problemsOf\.get\(x\.i\)\?\.some\(\(p\) => p\.key === "question-long-passage"\) && <PassageNote \/>/.test(s), 'the open row has no passage note');
  assert(/function PassageNote\(\)[\s\S]*?\{PASSAGE_NOTE\.split\(\/\(passage_text\|passage_key\)\/\)/.test(s), 'the open row does not show PASSAGE_NOTE');
  for (const [file, src] of [[LIB, code(over[LIB] ?? read(LIB))], [STUDIO, s]]) {
    assert(!/keep (?:this row|these rows) aside|supported with passage groups/i.test(src), `${file} still says "keep aside"`);
  }
  return 'one row + two rows';
}

// ------------------------------------------------------------------------------------------------------------- C-02
function ruleExample(over = {}) {
  const load = loader(over);
  const E = load(EXAMPLE);
  const S = load(SET);
  same([...E.PASSAGE_EXAMPLE_COLUMNS], ['passage_key', 'passage_text', 'question_text', 'correct_answer'], 'the example columns');
  same(E.PASSAGE_EXAMPLE_ROWS.map((r) => r.row), [1, 2, 3], 'three rows');
  const found = S.findPassageSets(E.PASSAGE_EXAMPLE_ROWS.map((r) => ({ passage_key: r.passage_key, passage_text: r.passage_text, question_text: r.question_text, correct_answer: r.correct_answer })));
  same([...found.problems.entries()], [], 'the real set rules find a problem in the example');
  same(found.sets.map((x) => [x.key, x.start, x.end]), [['RC1', 0, 2]], 'one set of rows 1 and 2');
  assert(found.setOf[2] === null, 'row 3 is not in a set');
  const s = code(over[STUDIO] ?? read(STUDIO));
  const fn = s.slice(s.indexOf('function PassageNote()'), s.indexOf('function LookalikeLine('));
  assert(/aria-expanded=\{open\}/.test(fn) && /\{open \? "Hide the example" : "See an example"\}/.test(fn) && /data-bulk-passage-example-link=""/.test(fn), 'no "See an example" link');
  assert(/\{open && \(\s*<div className="max-w-full overflow-x-auto[^"]*" data-bulk-passage-example="">/.test(fn), 'the example does not open in place, or can push the page sideways');
  assert(/PASSAGE_EXAMPLE_ROWS\.map/.test(fn) && /PASSAGE_EXAMPLE_COLUMNS\.map/.test(fn) && /\{PASSAGE_EXAMPLE_NOTE\}/.test(fn), 'the example rows are not the shared ones');
  return `rows ${found.sets[0].start + 1}–${found.sets[0].end} a set, row 3 alone`;
}

// ------------------------------------------------------------------------------------------------------------- C-03
function promptOf(studio) {
  const a = studio.indexOf('function handleGeneratePrompt() {');
  const body = studio.slice(a, studio.indexOf('\n  }\n', a) + 4);
  const b0 = studio.indexOf('const EXAM_BENCHMARKS');
  const js = ts.transpileModule(
    `${studio.slice(b0, studio.indexOf('\n};\n', b0) + 3)}\nconst activeCategoryObj = { title: "SSC CGL" }, activeSectionObj = { name: "English" }, categoryUuid = "c", sectionUuid = "s", typeText = true, typeFigText = false, typeFigOpts = false, typeImgOpts = false, difficulty = "mixed", isPyq = false, pyqSource = "", pyqYear = "", language = "english", imgCode = "E";\n${body}\nhandleGeneratePrompt();`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  let out = '';
  new Function('setGeneratedPrompt', js)((v) => (out = v));
  return out;
}
function rulePrompt(over = {}) {
  const studio = over[STUDIO] ?? read(STUDIO);
  const p = promptOf(studio);
  const header = p.split('\n')[p.split('\n').findIndex((l) => /EXACTLY these 17 columns in this order:/.test(l)) + 1];
  const cols = (header ?? '').split(', ');
  same(cols.slice(-2), ['passage_key', 'passage_text'], 'the prompt header ends with the two set columns');
  assert(cols.length === 17, `17 columns (${cols.length})`);
  const L = loader(over);
  const S = L(SET);
  const known = cols.filter((c) => !/^(question_text|options|options_type|correct_answer|difficulty|topic|explanation|category_id|pattern_section_id|section_name|question_image|pyq_year|pyq_source|is_active|language)$/.test(c));
  assert(known.every((c) => S.PASSAGE_COLS.includes(c)), 'the page does not know a column the prompt asks for');
  const rules = [
    /\n16\. passage_key {4}— Only for a question that belongs to a passage \(reading comprehension or cloze\): .*the same on every question of the passage/,
    /\n17\. passage_text {3}— The full passage, ONCE: on the FIRST row of its set only \(100 to 6,000 characters\)\. Leave it blank "" on the other rows of the set and on every question without a passage\./,
    /\nPASSAGE SETS \(several questions on one passage — reading comprehension, cloze\):\n/,
    /\n- Put the rows of a set together, one after another, in the order of the paper\.\n/,
    /\n- A set has 2 to 10 questions\.\n/,
    /\n- The passage goes only in passage_text of the first row of the set — never inside question_text\./,
    /\n- Double-check: the rows of a passage set are side by side with the same passage_key, and only the first row of the set has passage_text\.\n/,
  ];
  rules.forEach((r, i) => assert(r.test(p), `prompt rule ${i + 1} missing: ${r}`));
  assert(S.SET_MIN_QUESTIONS === 2 && S.SET_MAX_QUESTIONS === 10 && S.PASSAGE_MIN_CHARS === 100 && S.PASSAGE_MAX_CHARS === 6000, 'the prompt numbers are not the set rules');
  return `${rules.length} rules, 17 columns`;
}

// ------------------------------------------------------------------------------------------------------------- C-04
function ruleP9(over = {}) {
  const s = over[P9] ?? read(P9);
  assert(s.includes("facts === 'Language: English · PYQ · SSC CGL 2026 · 22 Oct · Shift 2 · 71% answered right, so easy · Time-sensitive: not used in mock tests, practice or Daily 10Q'"), 'P-9 does not pin the facts with their Language part');
  const st = code(over[STUDIO] ?? read(STUDIO));
  assert(/const out: string\[\] = \[`Language: \$\{LANGUAGE_NAME\[rowLanguage\(r\)\]\}`\];/.test(st), 'rowFacts does not start with the language');
  return 'P-9 = rowFacts';
}

// ------------------------------------------------------------------------------------------------------------- C-05
const opts = (A, B, C, D) => JSON.stringify({ A, B, C, D });
const csvRow = (options) => ({
  question_text: 'Choose the punctuation mark that correctly fills the blank: "She wanted three things ___ time, money and rest."',
  options, options_type: 'text', correct_answer: 'C', difficulty: 'medium', topic: 'Spelling',
  explanation: 'A colon introduces a list that explains what came before it, so the colon is the right mark here.',
  category_id: '', pattern_section_id: '', section_name: 'English', question_image: '', pyq_year: '', pyq_source: '', is_active: 'true', language: 'english',
});
function gate1(over, options) {
  const load = loader(over);
  const item = load(CSV).csvRowToItem(csvRow(options), 1);
  const g1 = { gate: 'G1', passed: true, errors: [], warnings: [] };
  load(GATES).QuestionValidationService.gate1Item(item, g1, { origin: 'CSV_IMPORT' });
  return g1.errors.filter((e) => /^Duplicate option text/.test(e));
}
function ruleOptions(over = {}) {
  same(gate1(over, opts(',', ';', ':', '—')), [], 'punctuation options (, ; : —) refused as equal');
  same(gate1(over, opts('Comma (,)', 'Semicolon (;)', 'Colon (:)', 'Dash (—)')), [], 'named punctuation options refused');
  same(gate1(over, opts('time, money', 'time; money', 'time: money', 'time money')), [], 'options that differ only in punctuation refused');
  same(gate1(over, opts('Paris', 'Paris', 'Rome', 'Berlin')), ['Duplicate option text in option 2.'], 'truly equal options accepted');
  same(gate1(over, opts('New  Delhi', 'New Delhi', 'Rome', 'Berlin')), ['Duplicate option text in option 2.'], 'a double space made two options different');
  same(gate1(over, opts('  Rome', 'ROME ', 'Paris', 'Berlin')), ['Duplicate option text in option 2.'], 'case or outer spaces made two options different');
  const L = loader(over)(GATES);
  same(['  A,  b ', 'A, B', 'a; b'].map(L.normalizeOptionForEquality), ['a, b', 'a, b', 'a; b'], 'the equality words');
  assert(/const norm = normalizeOptionForEquality\(opt\.text\);\n\s+if \(texts\.has\(norm\)\) e\.push\(`Duplicate option text in option/.test((over[GATES] ?? read(GATES)).replace(/\r\n/g, '\n')), 'Gate 1 does not use the equality words');
  return ', vs ; vs : accepted; equal, spaces-only and case-only refused';
}

(async () => {
  console.log('IMPORTER-PASSAGE-COPY · the importer says how to use passage sets — offline gate');
  const go = (name, rule, list) =>
    test(name, async () => {
      const info = await rule();
      return `${info ? `${info}; ` : ''}${await controls(rule, list)} controls`;
    });
  await go('C-01 the too-long passage hint says how to make a set', ruleHint, [
    ['the old note is back', LIB, '"This question carries a long passage.', '"Long passages will be supported with passage groups — keep this row aside for now. This question carries a long passage.'],
    ['the plural is the singular', LIB, ' ${n === 1 || note !== PASSAGE_NOTE ? note : PASSAGE_NOTE_MANY}', ' ${note}'],
    ['the open row drops the note', STUDIO, '&& <PassageNote />}', '&& null}'],
    ['the "Why" line drops the note', LIB, '.${noteFor(g.note, n)}` };\n      const rows', '.` };\n      const rows'],
  ]);
  await go('C-02 "See an example" opens a set the real rules accept', ruleExample, [
    ['the passage is on row 2 too', EXAMPLE, '{ row: 2, passage_key: "RC1", passage_text: ""', '{ row: 2, passage_key: "RC1", passage_text: "x".repeat(120)'],
    ['the set has one question', EXAMPLE, '{ row: 2, passage_key: "RC1"', '{ row: 2, passage_key: "RC2"'],
    ['no link', STUDIO, '{open ? "Hide the example" : "See an example"}', '{open ? "Hide" : "More"}'],
    ['the table can push the page sideways', STUDIO, '<div className="max-w-full overflow-x-auto rounded-card', '<div className="rounded-card'],
  ]);
  await go('C-03 the AI prompt asks for passage sets', rulePrompt, [
    ['the columns are 15 again', STUDIO, ', language, passage_key, passage_text\n', ', language\n'],
    ['the passage on every row', STUDIO, 'The full passage, ONCE: on the FIRST row of its set only', 'The full passage, on every row of its set'],
    ['sets of any size', STUDIO, '- A set has 2 to 10 questions.\n', ''],
    ['rows of a set apart', STUDIO, '- Put the rows of a set together, one after another, in the order of the paper.\n', ''],
  ]);
  await go('C-04 P-9 pins the open row\'s facts with the language first', ruleP9, [
    ['the old drift is back', P9, "facts === 'Language: English · PYQ", "facts === 'PYQ"],
  ]);
  await go('C-05 options that differ only in punctuation are different options (Gate 1)', ruleOptions, [
    ['punctuation is stripped again', GATES, "  return String(text || '').replace(/\\s+/g, ' ').trim().toLowerCase();", "  return String(text || '').toLowerCase().replace(/[^\\p{L}\\p{N}\\s]/gu, ' ').replace(/\\s+/g, ' ').trim();"],
    ['spaces are not collapsed', GATES, "  return String(text || '').replace(/\\s+/g, ' ').trim().toLowerCase();", "  return String(text || '').trim().toLowerCase();"],
    ['no check at all', GATES, '          if (texts.has(norm)) e.push(`Duplicate option text in option ${idx + 1}.`);', '          if (false) e.push(`Duplicate option text in option ${idx + 1}.`);'],
    ['Gate 1 back on the shingling words', GATES, '          const norm = normalizeOptionForEquality(opt.text);', '          const norm = normalizeForComparison(opt.text);'],
  ]);
  console.log(`IMPORTER-PASSAGE-COPY: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
