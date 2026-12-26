/**
 * IMAGE-SLOTS (decision #158 stage A; mockup + prompt text approved by the owner, 16 Dec 2026) — image markers and slots in the
 * bulk importer. OFFLINE: no database, no network. The marker module, the CSV parser, the CSV → item step and gates 1 / 2 are
 * the REAL ones; the page is read as source and step 2 is rendered on the server.
 *
 *   S-01 the marker's form ([IMAGE R-Q4], [IMAGE R-Q2-A]) and the section codes R / M / G / E / H, else the first letter
 *   S-02 the 9 rules: 6 block the import, 3 only warn; every message says the row and what to write; nothing is corrected
 *   S-03 fails closed: any marker-like text in any cell is a slot or a problem; "not blocked" = no marker text is left
 *        (a marker in a mixed option passes the server as TEXT: the reason for this rule, proved with the real gates)
 *   S-04 a filled marker is replaced by its link in its own cell; every other character of the CSV stays; the row imports
 *   S-05 a picture belongs to its question: a new batch that starts again at Q1 never gets an old picture
 *   S-06 the page: the check and the import read the RESOLVED CSV; runImport looks once more; the button is off while blocked;
 *        a changed CSV or picture makes the check old; a Pick keeps the markers
 *   S-07 the prompt: exactly the 13 approved pieces (4 lines in every prompt, 13 with pictures); every other line is the same
 *   S-08 kept in this browser: only a fresh, well-formed save with https links; only with markers; cleared by Start over
 *   S-09 the upload: the existing preparation + action; no other server call; only our own stored pictures are drawn
 *   S-10 step 2 and the step 3 thumbnails, rendered: labels, states, the blocked line, the folded old panel
 *
 * Every rule has negative controls: the same rule on a changed source must fail.
 * Run: node scripts/test_image_slots.cjs
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');
const { PROMPT_CHANGES, PASSAGE_PROMPT_CHANGES, promptBefore } = require('./image-slots-prompt.cjs');

const ROOT = path.resolve(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co';
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const LIB = 'lib/admin/image-markers.ts';
const UI = 'components/admin/questions/bulk-image-slots.tsx';
const STUDIO = 'components/admin/admin-bulk-import-studio.tsx';
const GATES = 'services/question-factory/question-validation.service.ts';
const CSV = 'services/question-factory/question-csv-importer.service.ts';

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
/** each control: [what, file, from, to] — the rule on the changed source must fail (a source that no longer loads is a setup error) */
async function controls(rule, list) {
  for (const [what, file, from, to] of list) {
    const src = read(file);
    if (src.split(from).length < 2) throw new Error(`control setup "${what}": text not in ${file}`);
    const changed = src.replace(from, () => to);
    const bad = ts.transpileModule(changed, { fileName: file, reportDiagnostics: true, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 } }).diagnostics;
    if (bad.length) throw new Error(`control setup "${what}": the changed source has a syntax error`);
    let threw = false;
    try {
      await rule({ [file]: changed });
    } catch {
      threw = true;
    }
    assert(threw, `negative control did not fire: ${what}`);
  }
  return list.length;
}

// ------------------------------------------------------------------------------------------------------------- helpers
const FIELDS = ['question_text', 'options', 'options_type', 'correct_answer', 'difficulty', 'topic', 'explanation', 'category_id', 'pattern_section_id', 'section_name', 'question_image', 'pyq_year', 'pyq_source', 'is_active', 'language'];
const opts = (A, B, C, D) => JSON.stringify({ A, B, C, D });
let uniq = 0;
const row = (patch = {}) => ({
  question_text: `Find the missing number in series ${++uniq}.`, options: opts('12', '14', '16', '18'), options_type: 'text', correct_answer: 'B', difficulty: 'easy', topic: 'number-series',
  explanation: 'Each term adds 2 to the one before it, so the missing number is 14.', category_id: '', pattern_section_id: '', section_name: 'Reasoning', question_image: '', pyq_year: '', pyq_source: '', is_active: 'true', language: 'english', ...patch,
});
const pics = (n, c = 'R') => opts(...['A', 'B', 'C', 'D'].map((k) => `[IMAGE ${c}-Q${n}-${k}]`));
const link = (seed) => `https://projectref.supabase.co/storage/v1/object/public/question-images/questions/${crypto.createHash('sha256').update(String(seed)).digest('hex')}.webp`;
/** the page's own path: rows → CSV text → parsed → scan + states → resolved CSV → parsed again */
function run(over, rows, fills = {}) {
  const load = loader(over);
  const L = load(LIB);
  const { toCsv } = load('lib/admin/bulk-check.ts');
  const { parseCSV } = load('lib/admin/csv-parser.ts');
  const csv = toCsv(FIELDS, rows);
  const src = parseCSV(csv).data;
  const scan = L.scanMarkers(src);
  const f = fills === 'all' ? Object.fromEntries(scan.slots.map((s) => [s.name, { url: link(s.name), sig: L.rowSignature(src[s.row]) }])) : fills;
  const states = L.slotStates(scan, src, f);
  const text = L.resolveMarkers(csv, states);
  const empty = states.filter((s) => !s.url).length;
  return { L, csv, src, scan, states, text, out: parseCSV(text).data, blocked: L.blockText(scan.problems.length, empty, 0), issues: L.rowIssues(scan, states) };
}
/** one resolved row through the real CSV → item step and gates 1 and 2 */
const SERVER = loader();
function gates(r) {
  const { csvRowToItem } = SERVER(CSV);
  const { QuestionValidationService: V } = SERVER(GATES);
  const item = csvRowToItem(r, 1);
  const g1 = { gate: 'G1', passed: true, errors: [], warnings: [] };
  const g2 = { gate: 'G2', passed: true, errors: [], warnings: [] };
  V.gate1Item(item, g1, { origin: 'CSV_IMPORT' });
  let cleaned = null;
  try {
    cleaned = V.gate2Item(item, g2);
  } catch (e) {
    g2.errors.push(String(e && e.message));
  }
  return { item, cleaned, errors: [...g1.errors, ...g2.errors] };
}

// ---------------------------------------------------------------------------------------------------------------- S-01
function ruleForm(over = {}) {
  const L = loader(over)(LIB);
  for (const t of ['[IMAGE R-Q4]', '[IMAGE M-Q1]', '[IMAGE GS-Q12]', '[IMAGE ABC-Q999]']) {
    const { scan } = run(over, [row({ question_image: t })]);
    assert(scan.slots.length === 1 && scan.problems.length === 0, `a good marker is refused: ${t}`);
  }
  const bad = ['[IMAGE RQ5]', '[IMAGE R-5]', '[image R-Q5]', '[IMAGE r-Q5]', '[IMAGE R-Q05]', '[IMAGE R-Q0]', '[IMAGE R-Q1000]', '[IMAGE R-Q5', '[IMAGE  R-Q5]', '[IMAGE: R-Q5]', '[ IMAGE R-Q5 ]', '[IMAGE R-Q5-E]', '[IMAGE R-Q5-a]', '[IMAGE ABCD-Q5]', 'IMAGE R-Q5', '(IMAGE R-Q5)', '[IMAGE]', '[IMAGE R-Q5] shown', '![fig]([IMAGE R-Q5])', '[IMAGE R–Q5]'];
  for (const t of bad) {
    const { scan, blocked } = run(over, [row({ question_image: t })]);
    assert(scan.slots.length === 0 && scan.problems.length === 1 && blocked, `a bad marker is not a problem: ${t}`);
  }
  const codes = { Reasoning: 'R', 'General Intelligence & Reasoning': 'R', 'Reasoning Ability': 'R', 'Quantitative Aptitude': 'M', 'Elementary Mathematics': 'M', 'Numerical Ability': 'M', 'General Awareness': 'G', 'General Knowledge': 'G', 'English Language': 'E', 'General English': 'E', Hindi: 'H', 'General Hindi': 'H', 'Computer Knowledge': 'C', Physics: 'P', 'Banking Awareness': 'B' };
  for (const [n, c] of Object.entries(codes)) assert(L.sectionCode(n) === c, `section code of ${n}: ${L.sectionCode(n)} ≠ ${c}`);
  return `${bad.length} wrong forms caught, ${Object.keys(codes).length} sections`;
}

// ---------------------------------------------------------------------------------------------------------------- S-02
/** [what, rows, the kind (null = an empty slot), the rows named, what the message must tell] */
const BLOCKS = [
  ['1 an empty slot', [row(), row({ question_image: '[IMAGE R-Q2]' })], null, [1], /^Import is blocked: 1 empty slot$/],
  ['2 not written correctly', [row({ question_image: '[IMAGE RQ5]' })], 'malformed', [0], /`\[IMAGE RQ5\]` should be `\[IMAGE R-Q5\]`/],
  ['2 not alone in its cell', [row({ question_image: '[IMAGE R-Q5] (figure)' })], 'malformed', [0], /alone in its cell/],
  // IMPORTER-FIXPACK (F22/F24, owner 2026-12-17): the first row keeps its marker and slot; only the later row is to fix
  ['3 used twice', [row({ question_image: '[IMAGE R-Q6]' }), row({ question_image: '[IMAGE R-Q6]' })], 'duplicate', [1], /^Row 2 uses a marker of row 1\. .*Give row 2 its own number, for example `\[IMAGE R-Q2\]`/],
  ['3 a whole question copied', [row({ options_type: 'image', options: pics(3) }), row({ options_type: 'image', options: pics(3) })], 'duplicate', [1], /^Row 2 uses a marker of row 1\./],
  ['4 an option marker in question_image', [row({ question_image: '[IMAGE R-Q2-A]' })], 'place', [0], /Write `\[IMAGE R-Q2\]` there/],
  ['4 the wrong letter', [row({ options_type: 'mixed', options: opts('1', '[IMAGE R-Q2-C]', '3', '4') })], 'place', [0], /option B has the marker for option C\. Write `\[IMAGE R-Q2-B\]`/],
  ['4 in the question text', [row({ question_text: 'See [IMAGE R-Q2] and answer.' })], 'place', [0], /in the question text/],
  ['4 in the explanation', [row({ explanation: 'See [IMAGE R-Q2] for the steps.' })], 'place', [0], /in the explanation/],
  ['4 in the text of an option', [row({ options_type: 'mixed', options: opts({ text: '[IMAGE R-Q2-A]' }, '2', '3', '4') })], 'place', [0], /the text of option A/],
  ['5 two question numbers', [row({ question_image: '[IMAGE R-Q2]', options_type: 'image', options: pics(3) })], 'numbers', [0], /`\[IMAGE R-Q2\]` and `\[IMAGE R-Q3\]`/],
  ['6 picture options in a text row', [row({ options: pics(8) })], 'type', [0], /the row says text\. Change its `options_type` to `image`/],
  ['6 one picture option, no type', [row({ options_type: '', options: opts('[IMAGE R-Q8-A]', '2', '3', '4') })], 'type', [0], /says nothing\. Change its `options_type` to `mixed`/],
];
function ruleNine(over = {}) {
  for (const [what, rows, kind, at, says] of BLOCKS) {
    const r = run(over, rows);
    assert(r.blocked, `${what}: the import is not blocked`);
    if (kind) {
      const mine = r.scan.problems.filter((p) => p.kind === kind);
      assert(mine.length === 1, `${what}: ${JSON.stringify(r.scan.problems.map((p) => p.kind))}`);
      same(mine[0].rows.map((x) => x.row), at, `${what}: rows`);
      assert(says.test(`${mine[0].lead} ${mine[0].rest}`), `${what}: says "${mine[0].lead} ${mine[0].rest}"`);
      assert(r.csv.split(mine[0].find.text).length > mine[0].find.nth + 1, `${what}: "Show in CSV" finds nothing`);
      // F22: a reused marker keeps the first row's slot; any other wrong marker offers none
      assert(kind === 'duplicate' ? r.scan.slots.length > 0 && r.scan.slots.every((x) => x.row === 0) : r.scan.slots.length === 0, `${what}: slots ${JSON.stringify(r.scan.slots.map((x) => [x.name, x.row]))}`);
    } else assert(says.test(r.blocked), `${what}: says "${r.blocked}"`);
    // F22: the first row of a reused marker keeps its slot, so with no picture it is "To fix" for its EMPTY slot only
    const toFix = kind === 'duplicate' ? [0, ...at] : at;
    same([...r.issues.keys()].sort(), toFix, `${what}: the rows marked "To fix"`);
    if (kind === 'duplicate') {
      const filled = run(over, rows, 'all');
      same([...filled.issues.keys()], at, `${what}: with its picture, the first row is fine`);
    }
    // never corrected: without pictures the CSV is the pasted one, to the last character
    assert(r.text === r.csv, `${what}: the CSV was changed`);
  }
  assert(run(over, BLOCKS[3][1]).scan.problems[0].find.nth === 1, '"Show in CSV" does not open the second use');

  const warn = (rows, kind, fills) => {
    const r = run(over, rows, fills);
    const w = [...r.scan.warnings, ...r.L.samePictures(r.states)];
    return { hit: w.filter((x) => x.kind === kind).length, blocked: r.blocked };
  };
  same(warn([row({ question_image: '[IMAGE M-Q4]' })], 'code', 'all'), { hit: 1, blocked: null }, '7 another section’s code');
  same(warn([row({ question_image: '[IMAGE R-Q4]' })], 'code', 'all'), { hit: 0, blocked: null }, '7 its own code');
  same(warn([row({ question_text: 'How many triangles are there in the given figure?' })], 'missing'), { hit: 1, blocked: null }, '8 a figure without a marker');
  same(warn([row({ question_text: 'Figure out the next number.' }), row({ question_text: 'How many triangles are in the given figure?', question_image: link('x') })], 'missing'), { hit: 0, blocked: null }, '8 no figure / already a link');
  const two = [row({ question_image: '[IMAGE R-Q1]' }), row({ question_image: '[IMAGE R-Q2]' })];
  const r = run(over, two);
  const url = link('same');
  same(warn(two, 'samePicture', { 'R-Q1': { url, sig: r.L.rowSignature(r.src[0]) }, 'R-Q2': { url, sig: r.L.rowSignature(r.src[1]) } }), { hit: 1, blocked: null }, '9 one picture twice');
  const sameOne = r.L.samePictures(r.states.map((s) => ({ ...s, url })))[0];
  assert(r.L.rowLabel(sameOne.rows) === 'Rows 1 and 2', `9 names the rows: ${r.L.rowLabel(sameOne.rows)}`);
  same(warn(two, 'samePicture', 'all'), { hit: 0, blocked: null }, '9 two pictures');
  return `${BLOCKS.length} blocking cases, 3 warnings`;
}

// ---------------------------------------------------------------------------------------------------------------- S-03
function ruleClosed(over = {}) {
  // why the browser must stop it: the real gates take a marker in a mixed option as plain text
  const asText = gates(row({ options_type: 'mixed', options: opts('[IMAGE R-Q2-A]', '2', '3', '4') }));
  assert(asText.errors.length === 0 && asText.cleaned.options[0].text === '[IMAGE R-Q2-A]', `the server now refuses a leftover marker in a mixed option (this rule’s reason changed): ${asText.errors.join('; ')}`);
  // 600 made-up CSVs: marker-like text is never ignored, and "not blocked" leaves none
  let seed = 7;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const pick = (a) => a[rnd(a.length)];
  const bits = ['[IMAGE R-Q1]', '[IMAGE R-Q2]', '[IMAGE R-Q1-A]', '[IMAGE R-Q2-B]', '[IMAGE R-Q3-C]', '[IMAGE RQ4]', '[image r-q4]', 'IMAGE R-Q4', '[IMAGE', '[ Image of a cube ]', 'plain', '12', '', 'a "quoted" word', link('z')];
  const plain = ['plain', '12', '7', 'a "quoted" word', link('z')];
  const left = (rows) => rows.some((x) => Object.values(x).some((c) => /\[\s*image/i.test(c) || /IMAGE R-?Q/.test(c)));
  let clean = 0;
  let stopped = 0;
  for (let i = 0; i < 600; i++) {
    const easy = rnd(3) === 0; // a third of the CSVs: at most one good marker per row, so both outcomes are seen often
    const rows = Array.from({ length: 1 + rnd(3) }, (_, n) => {
      if (easy) return row(rnd(2) ? { question_image: `[IMAGE R-Q${n + 1}]` } : { options_type: 'mixed', options: opts(`[IMAGE R-Q${n + 1}-A]`, pick(plain), pick(plain), pick(plain)) });
      const v = () => (rnd(4) === 0 ? { text: pick(['x', 'y', pick(bits)]), image: pick(bits) } : pick(bits));
      return row({
        options_type: pick(['text', 'image', 'mixed', '']), options: rnd(12) === 0 ? `{"A": ${pick(bits)}` : opts(v(), v(), v(), v()),
        ...(rnd(2) ? { question_image: pick(bits) } : {}), ...(rnd(5) === 0 ? { question_text: `Look: ${pick(bits)}` } : {}), ...(rnd(8) === 0 ? { [pick(['topic', 'explanation', 'pyq_source', 'section_name', 'correct_answer'])]: pick(bits) } : {}),
      });
    });
    const r = run(over, rows, 'all');
    const bad = left(r.out);
    assert(!bad || r.blocked, `marker text is left and the import is not blocked: ${JSON.stringify(rows)}`);
    assert(!bad || r.L.hasLeftoverMarker(r.out), `the last guard misses it: ${JSON.stringify(rows)}`);
    if (r.blocked) stopped++;
    else clean++;
  }
  assert(clean > 100 && stopped > 200, `a weak sample: ${clean} clean, ${stopped} stopped`);
  for (const t of ['The mirror image of 5 is shown.', 'Image of Q5 in the paper', 'A water image of the word QUIZ', '[[u]]image[[/u]] of a point', 'Q4. What is an image?']) {
    const r = run(over, [row({ question_text: t })]);
    assert(!r.blocked && !r.L.hasLeftoverMarker(r.out), `ordinary text is blocked: ${t}`);
  }
  // beside a good marker in the same cell, a marker in an option's text is still found
  const beside = run(over, [row({ options_type: 'mixed', options: opts({ text: '[IMAGE R-Q2-A]', image: '' }, '[IMAGE R-Q2-B]', '3', '4') })], 'all');
  assert(beside.blocked && beside.scan.problems.length === 1, 'a marker in the text of an option is not stopped');
  // each cell on its own
  for (const f of FIELDS) {
    const r = run(over, [row({ [f]: '[IMAGE R-Q9] x' })], 'all');
    assert(r.blocked && r.L.hasLeftoverMarker(r.out), `a marker in ${f} is not stopped`);
  }
  return `600 random CSVs: ${stopped} blocked, ${clean} clean; all ${FIELDS.length} columns`;
}

// ---------------------------------------------------------------------------------------------------------------- S-04
function ruleResolve(over = {}) {
  const rows = [
    row({ question_text: 'He said "look", then:\nline two, at 5,000 m', question_image: '[IMAGE R-Q1]' }),
    row({ options_type: 'image', options: pics(2), question_image: '[IMAGE R-Q2]' }),
    row({ options_type: 'mixed', options: opts('[IMAGE R-Q3-A]', { text: 'both', image: '[IMAGE R-Q3-B]' }, '3', 'None of these') }),
    row(),
  ];
  const r = run(over, rows, 'all');
  assert(r.scan.slots.length === 8 && r.scan.problems.length === 0 && !r.blocked, `slots ${r.scan.slots.length}, blocked ${r.blocked}`);
  same(r.states.map((s) => s.name), ['R-Q1', 'R-Q2', 'R-Q2-A', 'R-Q2-B', 'R-Q2-C', 'R-Q2-D', 'R-Q3-A', 'R-Q3-B'], 'slot order');
  let want = r.csv;
  for (const s of r.states) want = want.replace(`[IMAGE ${s.name}]`, () => link(s.name));
  assert(r.text === want, 'another character changed');
  same(r.out[0], { ...rows[0], question_image: link('R-Q1') }, 'row 1');
  same(JSON.parse(r.out[1].options), Object.fromEntries(['A', 'B', 'C', 'D'].map((k) => [k, link(`R-Q2-${k}`)])), 'row 2 options');
  same(r.out[3], rows[3], 'a row without markers');
  r.out.forEach((x, i) => same(gates(x).errors, [], `row ${i + 1} with its pictures (real gates)`));
  const g = gates(r.out[2]).cleaned;
  same([g.options[0].option_image_url, g.options[1].option_image_url, g.options[1].text, g.options[3].text], [link('R-Q3-A'), link('R-Q3-B'), 'both', 'None of these'], 'mixed options');
  // a marker that also stands in another cell is never replaced
  const twice = run(over, [row({ question_image: '[IMAGE R-Q1]', explanation: 'As in [IMAGE R-Q1], count the sides of it.' })], 'all');
  assert(twice.blocked && twice.text === twice.csv, 'a marker in the explanation got a link');
  return '8 pictures, the real gates accept all 4 rows';
}

// ---------------------------------------------------------------------------------------------------------------- S-05
function ruleOwner(over = {}) {
  const one = run(over, [row({ question_text: 'Which figure comes next in the series?', question_image: '[IMAGE R-Q1]', explanation: 'The arrow turns right each time, so it points left.' })], 'all');
  const keep = (r) => Object.fromEntries(r.states.map((s) => [s.name, { url: s.url, sig: r.L.rowSignature(r.src[s.row]) }]));
  const fills = keep(one);
  const then = (r) => run(over, [r], fills).states[0];
  assert(then(one.src[0]).url, 'the same row lost its picture');
  assert(then({ ...one.src[0], topic: 'Series', difficulty: 'hard', options_type: 'Text' }).url, 'a topic or difficulty change dropped the picture');
  // the next batch: the same marker and often the same wording, but another question
  for (const [what, patch] of [['explanation', { explanation: 'The dot moves one corner each time, so it is at the top.' }], ['answer', { correct_answer: 'C' }], ['options', { options: opts('1', '2', '3', '4') }], ['wording', { question_text: 'Which figure is different?' }]]) {
    const r = run(over, [{ ...one.src[0], ...patch }], fills);
    assert(!r.states[0].url && r.states[0].old && r.blocked && r.text === r.csv, `another question (${what}) got the old picture`);
  }
  // correcting one marker of a row keeps the row's other pictures
  const broken = row({ options_type: 'image', options: opts('[IMAGE R-Q2-A]', '[IMAGE R-Q2-B]', '[IMAGE R-Q2-C]', '[IMAGE RQ2-D]') });
  const b = run(over, [broken], 'all');
  assert(b.states.length === 3 && b.scan.problems.length === 1, 'three good markers and one wrong');
  same(run(over, [{ ...broken, options: pics(2) }], keep(b)).states.map((s) => !!s.url), [true, true, true, false], 'the corrected row');
}

// ---------------------------------------------------------------------------------------------------------------- S-06
function ruleStudio(over = {}) {
  const s = code(over[STUDIO] ?? read(STUDIO));
  const fn = (name) => {
    const i = s.indexOf(name);
    assert(i > 0, `${name} missing`);
    return s.slice(i, s.indexOf('\n  }\n', i));
  };
  assert(/const csvText = slots\.csvText;/.test(s) && /useImageSlots\(\{ csv: csvSource, setCsv: setCsvSource, uploadImage, save: !preload,/.test(s), 'csvText is not the resolved CSV');
  assert(/parseCSV\(csvText\)/.test(fn('function handleValidateCsv')), 'the check does not read the resolved CSV');
  const imp = fn('async function runImport');
  const guard = 'if (slots.blocked || !checkIsCurrent || hasLeftoverMarker(parsedRows)) return;';
  assert(imp.includes(guard) && imp.indexOf(guard) < imp.indexOf('await'), 'runImport does not look first');
  const off = (/onClick=\{runImport\} disabled=\{([^}]*)\}/.exec(s) || [])[1] || '';
  assert(/slots\.blocked !== null/.test(off) && /!checked/.test(off), `the import button: ${off}`);
  assert(/const checkIsCurrent = checkedText === csvText;/.test(s) && /const checked = checks !== null && !isChecking && checkIsCurrent;/.test(s), 'an old check counts');
  // STEP3-ALIGN: the same condition, named: the rows are shown only with a check of this very CSV
  assert(/const rowsShown = activeTab === "csv" && !importFinished && !\(csvOpen \|\| validationErrorsCount === null \|\| \(!checkIsCurrent && !recheckAfterPick\)\);/.test(s) && /\) : !rowsShown \? \(/.test(s), 'an old check is still shown');
  assert(/setCheckedText\(csvText\);/.test(fn('function runCheck')), 'the check does not remember its CSV');
  const pick = fn('function saveRow'); // STEP3-ALIGN: a row fixed in place (the topic Pick is one of its fields)
  assert(/withRow\(csvSource, index, patch\)/.test(pick) && !/csvText|parsedRows/.test(pick), 'a fixed row writes the resolved CSV back (markers lost)');
  assert(/const marker = slots\.issues\.get\(i\) \?\? null;/.test(s) && /st \|\| marker \? \{ status: "problem"/.test(s) && /x\.check\.status === "problem" \? statusWords\(/.test(s), 'a row with a marker left is not "To fix"');
  assert(/slots\.reset\(\);/.test(fn('function startOver')), 'Start over keeps the pictures');
  assert(/matches\("textarea, input"\) && e\.clipboardData\?\.getData\("text\/plain"\)\) return;/.test(s), 'cells copied from a spreadsheet are taken as a picture');
  assert(/hold && !on \? "!"/.test(s) && /const hold = key === "images" && !!slots\.blocked/.test(s), 'the Images step has no "!"');
  assert(/description="Turn the AI's CSV and its figures into draft questions\."/.test(s), 'the header line');
  assert(/<RowPictures row=\{x\.r\} states=\{slots\.states\.filter\(\(s\) => s\.row === x\.i\)\} \/>/.test(s), 'no thumbnails under the question');
}

// ---------------------------------------------------------------------------------------------------------------- S-07
function promptBody(studio) {
  const a = studio.indexOf('function handleGeneratePrompt() {');
  return studio.slice(a, studio.indexOf('\n  }\n', a) + 4);
}
/** the real function, run: what the prompt box shows */
function promptOf(studio, body, section, images, letter) {
  const b0 = studio.indexOf('const EXAM_BENCHMARKS');
  const js = ts.transpileModule(
    `${studio.slice(b0, studio.indexOf('\n};\n', b0) + 3)}\nconst activeCategoryObj = { title: "SSC GD Constable" }, activeSectionObj = { name: ${JSON.stringify(section)} }, categoryUuid = "c", sectionUuid = "s", typeText = true, typeFigText = ${images}, typeFigOpts = ${images}, typeImgOpts = ${images}, difficulty = "easy", isPyq = false, pyqSource = "", pyqYear = "", language = "english", imgCode = ${JSON.stringify(letter)};\n${body}\nhandleGeneratePrompt();`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  let out = '';
  new Function('setGeneratedPrompt', js)((v) => (out = v));
  return out;
}
function rulePrompt(over = {}) {
  const studio = over[STUDIO] ?? read(STUDIO);
  const L = loader(over)(LIB);
  const now = promptBody(studio);
  const before = promptBefore(now);
  const h = crypto.createHash('sha256').update(before).digest('hex').slice(0, 16);
  assert(h === '9d1a69b6b050efcc', `the prompt differs from the approved text (${h})`);
  assert(PROMPT_CHANGES.length === 13, '13 approved pieces');
  assert(/const imgCode = sectionCode\(activeSectionObj\?\.name \|\| "General"\);/.test(studio), 'the letter is not the section’s');
  // IMPORTER-POLISH-B (owner, 17 Dec 2026, item 5): + the one explanation line, in every prompt
  // IMPORTER-PASSAGE-COPY (owner, 27 Dec 2026): + the four passage-set pieces; they are undone first, so the 13 + 1 count below
  // is the same as before, and the passage lines are counted on their own (2 changed: the column count and list; the rest added)
  let plain = now;
  for (const [bef, aft] of [...PASSAGE_PROMPT_CHANGES].reverse()) {
    assert(plain.split(aft).length === 2, `the approved passage-set text is not there exactly once: ${aft.slice(0, 60)}`);
    plain = plain.replace(aft, () => bef);
  }
  const added = PASSAGE_PROMPT_CHANGES.reduce((n, [bef, aft]) => n + aft.split('\n').length - bef.split('\n').length, 0);
  assert(PASSAGE_PROMPT_CHANGES.length === 4 && added === 10, `4 approved passage pieces adding 10 lines (${PASSAGE_PROMPT_CHANGES.length}, ${added})`);
  for (const images of [false, true]) {
    const p = promptOf(studio, plain, 'Reasoning', images, L.sectionCode('Reasoning')).split('\n');
    const q = promptOf(studio, now, 'Reasoning', images, L.sectionCode('Reasoning'));
    assert(q.split('\n').length === p.length + added, 'passage pieces: lines were added or removed beyond the approved ones');
    assert(q.includes('EXACTLY these 17 columns') && /, language, passage_key, passage_text\n/.test(q) && /\n16\. passage_key {4}— /.test(q) && /\n17\. passage_text {3}— /.test(q) && q.includes('\nPASSAGE SETS ('), 'the passage-set rules are in the prompt');
  }
  for (const [images, n] of [[false, 4 + 1], [true, 13 + 1]]) {
    const x = promptOf(studio, before, 'Reasoning', images, 'R').split('\n');
    const y = promptOf(studio, plain, 'Reasoning', images, L.sectionCode('Reasoning')).split('\n');
    assert(x.length === y.length, 'lines were added or removed');
    const diff = x.filter((l, i) => l !== y[i]).length;
    assert(diff === n, `${images ? 'picture' : 'text'} batch: ${diff} lines changed, approved ${n}`);
    assert(!/https?:|\bURLs?\b/.test(y.join('\n')), 'the prompt still asks for links');
  }
  const maths = promptOf(studio, now, 'Quantitative Aptitude', true, L.sectionCode('Quantitative Aptitude'));
  assert(maths.includes('[IMAGE M-Q4]') && !maths.includes('[IMAGE R-'), 'a Maths batch does not use M');
  // the prompt's own example is accepted by the page
  const m = /CORRECT example for image options:\n"(.*)"\n/.exec(promptOf(studio, now, 'Reasoning', true, 'R'));
  assert(m, 'no example in the prompt');
  const r = run(over, [row({ options_type: 'image', options: m[1].replace(/""/g, '"') })]);
  assert(r.scan.slots.length === 4 && r.scan.problems.length === 0, 'the prompt’s own example is not accepted');
  return '4 lines in every prompt, 13 with pictures, + the explanation line (IMPORTER-POLISH-B); the old hash returns';
}

// ---------------------------------------------------------------------------------------------------------------- S-08
function ruleSaved(over = {}) {
  const L = loader(over)(LIB);
  const now = 1_800_000_000_000;
  const fills = { 'R-Q1': { url: link('a'), sig: 's' } };
  same(L.readSaved(L.packSaved('csv', fills, now), now + 1000), { csv: 'csv', fills }, 'a fresh save comes back');
  assert(L.readSaved(L.packSaved('csv', fills, now), now + 8 * 86400000) === null, 'an 8-day-old save comes back');
  for (const raw of [null, '', 'x', '[]', '{}', 'null', JSON.stringify({ at: now, csv: '', fills: {} }), JSON.stringify({ at: 'x', csv: 'a', fills: {} })]) assert(L.readSaved(raw, now) === null, `a broken save is read: ${raw}`);
  const withFill = (name, f) => L.readSaved(JSON.stringify({ at: now, csv: 'a', fills: { [name]: f } }), now).fills;
  for (const url of ['javascript:alert(1)', 'http://x.example/a.webp', 'data:image/png;base64,AA', 'https://x" onerror="y', 5]) same(withFill('R-Q1', { url, sig: 's' }), {}, `a bad link is kept: ${url}`);
  same(withFill('anything', { url: link('a'), sig: 's' }), {}, 'a bad slot name is kept');
  const ui = code(over[UI] ?? read(UI));
  assert(/if \(!save\) return;\s+if \(scan\.markers === 0\) \{/.test(ui), 'a CSV without markers is kept');
  assert(/const reset = \(\) => \{\s+batch\.current \+= 1;[\s\S]*?forget\(\);\s+\};/.test(ui), 'Start over does not clear the save');
  assert((ui.match(/if \(run (?:===|!==) batch\.current\)/g) || []).length === 2, 'an upload of the old batch can land in the new one');
  assert(/if \(importFinished && imported > 0\) forget\(\);/.test(code(over[STUDIO] ?? read(STUDIO))), 'an imported batch is kept (or a refused one is lost)');
}

// ---------------------------------------------------------------------------------------------------------------- S-09
function ruleUpload(over = {}) {
  const c = code(over[UI] ?? read(UI));
  assert(/import type \{ uploadBulkImportImageAction \} from "@\/app\/\(site\)\/admin\/actions";/.test(c) && (c.match(/actions"/g) || []).length === 1, 'step 2 calls a server action of its own');
  assert(/const prepared = await prepareContentImage\(/.test(c) && /form\.append\("file", prepared\.file\);\s+const res = await uploadImage\(form\);/.test(c) && !/append\("folder"/.test(c), 'not the existing preparation + upload');
  assert(!/\bfetch\(|XMLHttpRequest|sendBeacon|dangerouslySetInnerHTML|importBulkQuestionsAction/.test(c + code(over[LIB] ?? read(LIB))), 'another way out of the browser');
  const imgs = c.match(/<img\b[^>]*>/g) || [];
  assert(imgs.length === 1 && /src=\{src\}/.test(imgs[0]) && /const src = questionImageSrc\(url\);/.test(c), 'a picture is drawn from another address');
  assert(/if \(res\.success && res\.url\)/.test(c) && /error = res\.message \?\? res\.error/.test(c), 'the server’s reason is not shown');
}

// ---------------------------------------------------------------------------------------------------------------- S-10
function ruleRender(over = {}) {
  const load = loader(over);
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const U = load(UI);
  const { toCsv } = load('lib/admin/bulk-check.ts');
  const rows = [row({ options_type: 'image', options: pics(1), question_image: '[IMAGE R-Q1]', question_text: 'Which comes <next>?' }), row({ question_image: '[IMAGE RQ2]' })];
  const csv = toCsv(FIELDS, rows);
  const view = (text, pictures) => {
    const P = () => {
      const slots = U.useImageSlots({ csv: text, setCsv() {}, uploadImage: async () => ({ success: false }), save: false, initialFills: pictures });
      return React.createElement(U.BulkImageSlots, { slots, csv: text, onCsv() {}, onStartOver() {}, onNext() {} }, React.createElement('i', null, 'OLD PANEL'));
    };
    return renderToStaticMarkup(React.createElement(P));
  };
  const four = Object.fromEntries(['R-Q1', 'R-Q1-A', 'R-Q1-B', 'R-Q1-C'].map((n) => [n, link(n)]));
  const h = view(csv, four);
  for (const t of ['2 rows, 6 image markers', '4 of 5 added', 'Row 2: this marker is not written correctly.', 'Show in CSV', 'Import is blocked: 1 empty slot and 1 marker problem', 'Pictures are saved in this browser, so a refresh keeps them.', 'Which comes &lt;next&gt;?', 'Press Ctrl V', 'Tap to add', 'Question figure', 'Option D']) assert(h.includes(t), `step 2 does not say "${t}"`);
  assert((h.match(/data-slot-state="filled"/g) || []).length === 4 && (h.match(/data-slot-state="empty"/g) || []).length === 1 && /data-slot="R-Q1-D" data-slot-state="empty"/.test(h), 'slot states');
  assert((h.match(/<img [^>]*src="\/media\/questions\/[0-9a-f]{64}\.webp"/g) || []).length === 4 && !/supabase/.test(h.replace(/<textarea[\s\S]*?<\/textarea>/, '')), 'a thumbnail is not loaded from our own address');
  assert(/<details [^>]*data-old-upload=""><summary[^>]*>(?:<svg[\s\S]*?<\/svg>)?Upload a picture without a marker<\/summary>[\s\S]*OLD PANEL/.test(h), 'the old panel is not folded under its line');
  assert(/<textarea[^>]*aria-label="The CSV with its image markers"/.test(h) && (h.match(/aria-label="Choose a file for [^"]*\[IMAGE R-Q1-D\]"/g) || []).length === 2, 'names for a screen reader');
  const good = view(toCsv(FIELDS, rows.slice(0, 1)), { ...four, 'R-Q1-D': link('d') });
  assert(good.includes('All 5 pictures are added') && !good.includes('Import is blocked') && !/data-slots-blocked/.test(good), 'a finished batch is blocked');
  assert(view(toCsv(FIELDS, [row()])).includes('This CSV has no image markers. Go on to step 3.') && view('').includes('Paste the CSV first.'), 'the empty states');
  const mini = renderToStaticMarkup(React.createElement(U.RowPictures, { row: { ...rows[0], question_image: link('f'), options: opts(link('a'), 'two', 'https://elsewhere.example/x.png', '[IMAGE R-Q1-D]') }, states: [{ name: 'R-Q1-D', row: 0, option: 'D', label: 'Option D', url: null, old: null }] }));
  assert((mini.match(/<img /g) || []).length === 2 && /aria-label="Option D: no picture yet"/.test(mini) && !/No preview/.test(mini), `thumbnails: ${mini}`);
  assert(renderToStaticMarkup(React.createElement(U.RowPictures, { row: row(), states: [] })) === '', 'a text row got a thumbnail line');
}

(async () => {
  console.log('IMAGE-SLOTS · image markers and slots in the bulk importer — offline gate');
  const go = (name, rule, list) =>
    test(name, async () => {
      const info = await rule();
      return `${info ? `${info}; ` : ''}${await controls(rule, list)} controls`;
    });
  await go('S-01 the marker’s form and the section codes', ruleForm, [
    ['small letters accepted', LIB, '(?:-([A-D]))?\\]$/;', '(?:-([A-D]))?\\]$/i;'],
    ['number 0 / leading zero', LIB, '-Q([1-9]\\d{0,2})(?:-([A-D]))?\\]$/', '-Q(\\d{1,3})(?:-([A-D]))?\\]$/'],
    ['only exact markers are looked for', LIB, 'const LOOKS = [/\\[\\s*image\\b/i,', 'const LOOKS = [/\\[IMAGE [A-Z]+-Q\\d+/,'],
    ['Maths without its own letter', LIB, 'return "M";', 'return "Q";'],
  ]);
  await go('S-02 the 9 rules', ruleNine, [
    ['1 an empty slot does not block', LIB, 'empty > 0 ? `${empty} empty slot', 'empty > 99 ? `${empty} empty slot'],
    ['2 a wrong form is ignored', LIB, '    } else if (!m) {', '    } else if (!m && f.text.length < 60) {\n      continue;\n    } else if (!m) {'],
    ['2 text beside the marker is another rule', LIB, 'if (alone) add(', 'if (alone && !alone) add('],
    ['3 the same marker is allowed twice', LIB, 'if (u.length < 2) continue;', 'if (u.length > 0) continue;'],
    // IMPORTER-FIXPACK (F24): "Show in CSV" opens the LATER row's use, never the first row's
    ['3 the wrong one is shown', LIB, 'find: u.filter((g) => g.row === later).slice(-1)[0].find,', 'find: u[0].find,'],
    ['3 the first row is flagged too (F24)', LIB, 'rows: [{ row: later, text:', 'rows: [{ row: first, text: "" }, { row: later, text:'],
    ['3 the first row loses its slot (F22)', LIB, 'u.filter((g) => g.row !== first).forEach((g) => bad.add(g));', 'u.forEach((g) => bad.add(g));'],
    ['4 the wrong letter passes', LIB, 'if (markerText(name) !== f.text) {', 'if (markerText(name) !== f.text && f.at === "question_image") {'],
    ['4 the question text is not read', LIB, '    if (f.at === null) {\n', '    if (f.where === "the question text") continue;\n    if (f.at === null) {\n'],
    ['5 two numbers pass', LIB, 'if (bases.length > 1) {', 'if (bases.length > 2) {'],
    ['6 a text row passes', LIB, 'if (pics.length > 0 && type !== "image"', 'if (pics.length > 0 && type !== "text" && type !== "image"'],
    ['6 a row without a type passes', LIB, 'if (pics.length > 0 && type !== "image"', 'if (pics.length > 0 && type && type !== "image"'],
    ['7 no warning for another code', LIB, 'if (other) warnings.push', 'if (other && !other) warnings.push'],
    ['8 no warning for a missing marker', LIB, 'FIGURE_WORDS.test(r.question_text ?? "")', 'FIGURE_WORDS.test(r.topic ?? "")'],
    // IMPORTER-FIXPACK (F23): one shared picture rule (pictureRules) for step 2 and step 3
    ['9 no warning for one picture twice', LIB, '    if (rows.length > 1) out.push({ kind: "samePicture"', '    if (rows.length > 2) out.push({ kind: "samePicture"'],
    ['9 only one row is named', LIB, '[...new Set(u.map((s) => s.row))]', '[u[0].row]'],
    ['a problem does not block', LIB, 'problems > 0 ? `${problems} marker problem', 'problems > 99 ? `${problems} marker problem'],
    ['an empty slot is not shown in step 3', LIB, 'if (!s.url) empty.set(', 'if (s.url) empty.set('],
  ]);
  await go('S-03 fails closed: no marker text is ever imported', ruleClosed, [
    ['topic, explanation … are not read', LIB, 'if (!looksLikeMarker(value)) continue;', 'if (!looksLikeMarker(value) || !["options", "question_image"].includes(col)) continue;'],
    ['a broken options cell is ignored', LIB, 'else if (!options) out.push', 'else if (!options && col === "options") continue;\n    else if (!options) out.push'],
    ['the text of an option is not read', LIB, 'Object.entries(v as Record<string, unknown>)) {', 'Object.entries(v as Record<string, unknown>).filter(([p]) => p === "image")) {'],
    ['an ordinary "image" is blocked', LIB, 'const LOOKS = [/\\[\\s*image\\b/i,', 'const LOOKS = [/image\\b/i,'],
    ['the last guard is off', LIB, 'rows.some((r) => Object.values(r).some(looksLikeMarker))', 'rows.length < 0'],
  ]);
  await go('S-04 a marker becomes its link, nothing else changes', ruleResolve, [
    ['every use is replaced', LIB, 'if (parts.length === 2) out', 'if (parts.length >= 2) out'],
    ['other characters change', LIB, 'let out = csv;', 'let out = csv.replace(/, /g, ",");'],
    ['options before their figure', LIB, '(a.option ?? "").localeCompare(b.option ?? "")', '(b.option ?? "").localeCompare(a.option ?? "")'],
    ['the figure is not put in', LIB, 'const parts = s.url ?', 'const parts = s.url && s.option ?'],
  ]);
  await go('S-05 a picture belongs to its question', ruleOwner, [
    ['the marker’s name is enough', LIB, 'const fits = !!f && f.sig === rowSignature(rows[s.row]);', 'const fits = !!f;'],
    ['the explanation is not compared', LIB, '[r.question_text, r.options, r.correct_answer, r.explanation]', '[r.question_text, r.options, r.correct_answer]'],
    ['the answer is not compared', LIB, '[r.question_text, r.options, r.correct_answer, r.explanation]', '[r.question_text, r.options, r.explanation]'],
    ['a corrected marker drops the row’s pictures', LIB, '.replace(/\\[\\s*image\\b[^\\][\\n"]*\\]?/gi, "[]")', ''],
  ]);
  await go('S-06 the page checks and imports the resolved CSV only', ruleStudio, [
    ['the pasted CSV is imported', STUDIO, 'const csvText = slots.csvText;', 'const csvText = csvSource;'],
    ['no last look', STUDIO, 'if (slots.blocked || !checkIsCurrent || hasLeftoverMarker(parsedRows)) return;', ''],
    ['the last look ignores the rows', STUDIO, ' || hasLeftoverMarker(parsedRows)) return;', ') return;'],
    ['the button is on while blocked', STUDIO, 'slots.blocked !== null || ', ''],
    ['an old check counts', STUDIO, '!isChecking && checkIsCurrent;', '!isChecking;'],
    ['a fixed row writes links over the markers', STUDIO, 'withRow(csvSource, index, patch)', 'withRow(csvText, index, patch)'],
    ['a marker row shows Ready', STUDIO, 'st || marker ? {', 'st ? {'],
    ['Start over keeps the pictures', STUDIO, '    slots.reset();\n', ''],
    ['a spreadsheet paste becomes a picture', STUDIO, 'e.target.matches("textarea, input")', 'e.target.matches("select")'],
    ['no thumbnails', STUDIO, '<RowPictures row={x.r}', '<RowPictures row={{}}'],
  ]);
  await go('S-07 the prompt: the 13 approved pieces only', rulePrompt, [
    ['another line changed', STUDIO, '- First line must be the header row.', '- The first line must be the header row.'],
    ['an approved line worded differently', STUDIO, 'I add the pictures later. NEVER write a link.', 'I add the pictures later.'],
    ['a 14th change', STUDIO, '- Every question = one row.', '- Every question = one row. Use image markers.'],
    ['always R', STUDIO, 'sectionCode(activeSectionObj?.name || "General")', '"R"'],
  ]);
  await go('S-08 the work is kept in this browser, safely', ruleSaved, [
    ['any link is restored', LIB, '/^https:\\/\\/[^\\s"\'<>\\\\]+$/.test(f.url)', 'f.url'],
    ['kept for ever', LIB, 'now - s.at > SAVED_DAYS * 86_400_000 || ', ''],
    ['text-only CSVs are kept', UI, 'if (scan.markers === 0) {', 'if (scan.markers < 0) {'],
    ['a refused import loses the work', STUDIO, 'if (importFinished && imported > 0) forget();', 'if (importFinished) forget();'],
    ['an old upload lands in the new batch', UI, 'if (run === batch.current) setFills', 'setFills'],
  ]);
  await go('S-09 the existing upload, our own pictures only', ruleUpload, [
    ['the stored address is loaded directly', UI, 'const src = questionImageSrc(url);', 'const src = url;'],
    ['no preparation', UI, 'const prepared = await prepareContentImage(', 'const prepared = await Promise.resolve('],
    ['the server’s reason is hidden', UI, 'error = res.message ?? res.error ?? error;', 'error = "Try again.";'],
  ]);
  await go('S-10 step 2 and the thumbnails, rendered', ruleRender, [
    ['the old panel is gone', UI, '<div className="pb-3">{children}</div>', ''],
    ['the blocked line is hidden', UI, '{blocked ?? (', '{(blocked ? "" : null) ?? ('],
    ['a missing picture is not shown', UI, 'if (open(k)) cells.push({ key: k, url: null });', 'if (open(k)) continue;'],
    ['an outside link gets a box', UI, 'else if (questionImageSrc(url)) cells.push({ key: k, url });', 'else if (url) cells.push({ key: k, url });'],
  ]);
  console.log(`\nIMAGE-SLOTS: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
