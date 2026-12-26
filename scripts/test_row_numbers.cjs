/**
 * ROW-NUMBERS (owner, 17 Dec 2026) — the bulk importer names the CSV's own rows. OFFLINE: no database, no network.
 * One numbering: the first question is row 1 (step 3's table). The page's import function, its CSV check, the parser and the
 * classifier are the REAL ones, run here; only the server's answer is made up (numbered from 1 in every call, as the action does).
 *
 *   R-01 a 45-row file: row 23 and row 41 are called 23 and 41, each with its reason (and not 3 and 1)
 *   R-02 skipped rows across the slice edges (1, 20, 21, 40, 41, 45), several in one slice, several reasons, ";" in a reason
 *   R-03 "batch item row-N" names the CSV's row: in the result, in step 3's row details, in "What the import said"; a
 *        duplicate stays a duplicate
 *   R-04 "CSV checks" counts like the table; a message without a row is unchanged; the check itself is unchanged
 *   R-05 no row is lost: a refused call, a call without an answer; a line that cannot be read gets NO number
 *   R-06 the copy = the header + the skipped rows exactly as in the CSV box (quotes, new lines in a cell, empty lines, markers)
 *   R-07 the page shows all of this, text only; the import sends every row as before
 *
 * Every rule has negative controls: the same rule on a changed source must fail.
 * Run: node scripts/test_row_numbers.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co';
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const LIB = 'lib/admin/import-rows.ts';
const CSV = 'lib/admin/csv-parser.ts';
const GROUPS = 'lib/admin/check-groups.ts';
const PLAIN = 'components/admin/questions/plain-message.ts';
const LIST = 'components/admin/questions/bulk-skipped-rows.tsx';
const STUDIO = 'components/admin/admin-bulk-import-studio.tsx';
const ACTIONS = 'app/(site)/admin/actions.ts';
const SERVICE = 'services/question-factory/question-csv-importer.service.ts';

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
const toJs = (src, file) => ts.transpileModule(src, { fileName: file, reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } });

function loader(overrides = {}) {
  const cache = new Map();
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const file = path.join(ROOT, rel);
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
    m._compile(toJs(overrides[rel] ?? read(rel), file).outputText, file);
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
    if (toJs(changed, file).diagnostics.length) throw new Error(`control setup "${what}": the changed source has a syntax error`);
    let threw = null;
    try {
      await rule({ [file]: changed });
    } catch (e) {
      threw = e;
    }
    assert(threw, `negative control did not fire: ${what}`);
    assert(!(threw instanceof ReferenceError || threw instanceof SyntaxError || threw instanceof TypeError), `control "${what}" only broke the source: ${threw.message}`);
  }
  return list.length;
}

// ------------------------------------------------------------------------------------------------------------- helpers
/** one function of the page, as written */
function fnOf(src, name) {
  const a = src.indexOf(`  ${name}`);
  assert(a > 0, `${name} missing`);
  return src.slice(a, src.indexOf('\n  }\n', a) + 4);
}
/** the page's REAL import function, run: `answer(rows)` is the server's answer to one call → the lines it wrote + what it sent */
async function runImport(studio, parsedRows, answer) {
  let logs = [];
  const sent = [];
  const env = {
    parsedRows,
    validationErrorsCount: 0,
    explanationsAreAi: true, // IMPORTER-POLISH-B: the switch in the import bar
    setIsImporting: () => {},
    setImportProgress: () => {},
    setImportLogs: (v) => (logs = typeof v === 'function' ? v(logs) : v),
    importBulkQuestionsAction: async (rows) => (sent.push(rows), answer(rows, sent.length - 1)),
    // IMPORTER-FIXPACK (F8): each slice also sends its rows' CSV text; the server's answer here does not depend on it
    csvSourceAt: () => undefined,
    // PASSAGE-GROUPS P1: the slices never split a set — the page's own importSlices on the real set rules
    ...(({ sliceBounds, findPassageSets }) => ({ sliceBounds, findPassageSets }))(loader()('lib/questions/passage-set.ts')),
    SLICE: Number((/^const SLICE = (\d+);$/m.exec(studio) || [])[1]),
  };
  // IMPORTER-POLISH-B: the import also sends the optional columns, through the page's own helper (its real source)
  const cols = /^const OPTIONAL_COLS = \[.*\];$/m.exec(studio);
  const cells = /^function optionalCells\([\s\S]*?\n\}\n/m.exec(studio);
  const slices = /^function importSlices\([\s\S]*?\n\}\n/m.exec(studio);
  assert(cols && cells && slices, 'the page has no OPTIONAL_COLS / optionalCells / importSlices');
  const js = toJs(`${cols[0]}\n${cells[0]}${slices[0]}${fnOf(studio, 'async function handleImportToDatabase() {')}\nreturn handleImportToDatabase();`, 'import.ts').outputText;
  await new Function(...Object.keys(env), js)(...Object.values(env));
  return { logs, sent };
}
const Q = (n) => `Question number ${n}?`;
const rowsOf = (total) => Array.from({ length: total }, (_, i) => ({ question_text: Q(i + 1), topic: 'Percentage' }));
/** the action's wording: rows numbered from 1 inside the call; `bad` = CSV row → the row's error text */
const server = (bad) => (rows) => {
  const errors = rows.flatMap((r, i) => {
    const n = Number(/\d+/.exec(r.question_text)[0]);
    return bad[n] === undefined ? [] : [`Row ${i + 1}: ${bad[n]}`];
  });
  return { success: errors.length === 0, inserted: rows.length - errors.length, failed: errors.length, errors, warnings: [] };
};
const sliceOf = (studio) => Number((/const SLICE = (\d+);/.exec(studio) || [])[1]);
const TOPIC = "Topic 'Word Power' not found — create it via curriculum/onboarding first.";
const SHORT = '[GATE_1_SCHEMA] explanationMd must be at least 40 characters.';
async function skippedOf(over, total, bad, answer) {
  const studio = over[STUDIO] ?? read(STUDIO);
  const { logs } = await runImport(studio, rowsOf(total), answer ?? server(bad));
  return { logs, ...loader(over)(LIB).skippedRows(logs, total, sliceOf(studio)) };
}

// ---------------------------------------------------------------------------------------------------------------- R-01
async function ruleNumbers(over = {}) {
  const r = await skippedOf(over, 45, { 23: SHORT, 41: TOPIC });
  same(r.rows, [{ row: 23, reasons: [SHORT] }, { row: 41, reasons: [TOPIC] }], 'rows 23 and 41 of 45');
  same(r.unread, [], 'unread lines');
  const { realLog } = loader(over)(LIB);
  const lines = r.logs.map((l) => realLog(l.message)).filter((m) => / rejected — /.test(m));
  same(lines, [`Rows 21–40: 1 rejected — Row 23: ${SHORT}`, `Rows 41–45: 1 rejected — Row 41: ${TOPIC}`], '"What the import said"');
  same((await skippedOf(over, 45, {})).rows, [], 'all rows imported');
  // the made-up server words its rows as the real action and service do
  assert(read(ACTIONS).includes('.map((r) => `Row ${r.row}: ${r.errors.join(" ") || "Rejected."}`);') && read(SERVICE).includes('row: i + 1,'), 'the action words its rows in another way');
  return '45 rows in 3 calls';
}

// ---------------------------------------------------------------------------------------------------------------- R-02
async function ruleEdges(over = {}) {
  const two = `${SHORT} [GATE_5_ANTI_DUPLICATE] Skipped: earlier gate failed. [GATE_3_PROVENANCE] pyq.year is wrong; give a year.`;
  const bad = { 1: SHORT, 20: TOPIC, 21: two, 22: 'Rejected.', 40: TOPIC, 41: SHORT, 45: TOPIC };
  const r = await skippedOf(over, 45, bad);
  same(r.rows.map((x) => x.row), [1, 20, 21, 22, 40, 41, 45], 'the rows at the edges of the slices');
  same(r.rows[2].reasons, [SHORT, '[GATE_3_PROVENANCE] pyq.year is wrong; give a year.'], 'two reasons of one row, a ";" inside');
  same(r.rows[3].reasons, ['Rejected.'], 'a row without words');
  const all = await skippedOf(over, 45, Object.fromEntries(Array.from({ length: 45 }, (_, i) => [i + 1, TOPIC])));
  same(all.rows.map((x) => x.row), Array.from({ length: 45 }, (_, i) => i + 1), 'every row skipped');
  for (const total of [1, 20, 21, 40]) same((await skippedOf(over, total, { [total]: TOPIC })).rows.map((x) => x.row), [total], `the last of ${total}`);
  return '7 + 45 + 4 rows';
}

// ---------------------------------------------------------------------------------------------------------------- R-03
const DUP = (k) => `[GATE_5_ANTI_DUPLICATE] Exact duplicate of batch item "row-${k}".`;
const NEAR = (k) => `[GATE_5_ANTI_DUPLICATE] Near-duplicate (0.91) of batch item "row-${k}".`;
async function ruleDuplicates(over = {}) {
  const L = loader(over);
  const { checksAt, realLog } = L(LIB);
  const { plainMessage } = L(PLAIN);
  // the result: row 23 copies row 21 (the 1st of its call), row 43 is close to row 42
  const r = await skippedOf(over, 45, { 23: DUP(1), 43: NEAR(2) });
  same(r.rows, [{ row: 23, reasons: [DUP(21)] }, { row: 43, reasons: [NEAR(42)] }], 'the result');
  assert(r.logs.some((l) => realLog(l.message) === `Rows 21–40: 1 rejected — Row 23: ${DUP(21)}`), '"What the import said"');
  // step 3: the check sends the same slices
  const c = checksAt(20, 20, [`Row 3: ${DUP(1)}`], ['Row 4: [GATE_5_ANTI_DUPLICATE] Possible near-duplicate (0.74) of batch item "row-2" — reviewer must check.']);
  same([c.length, c[2].status, c[2].reasons, c[0].status], [20, 'repeat', [DUP(21)], 'ready'], 'step 3, second slice');
  assert(c[3].status === 'ready' && c[3].warnings[0].includes('"row-22"'), 'step 3: a warning');
  same(checksAt(0, 3, [`Row 3: ${DUP(1)}`])[2].reasons, [DUP(1)], 'step 3, first slice');
  // in plain words; still named a duplicate by the import bar
  same(plainMessage('Exact duplicate of batch item "row-21".'), 'Exact duplicate of row 21 of this CSV.', 'plain words');
  same(plainMessage('Exact duplicate of batch item "q1".'), 'Exact duplicate of batch item "q1".', 'Generate with AI keeps its own names');
  same(L(GROUPS).nameProblem(c[2].reasons[0], { index: 22, status: 'repeat', reasons: [], marker: null, explanation: '' }).key, 'in-csv', 'the import bar');
  const s = code(over[STUDIO] ?? read(STUDIO));
  assert(/out\.push\(\.\.\.checksAt\(i, slice\.length, res\.errors, res\.warnings \?\? \[\]\)\);/.test(s) && !/checksForSlice/.test(s), 'step 3 does not add the slice’s start');
  // IMPORTER-FIXPACK (F12): each reason through ReasonLine (rowReason's words + "Open it in the Bank" for a duplicate)
  assert(/realReasons\(x\.check\.reasons, !!x\.marker\)\.map\(\(m, k\) => \(\s*<li key=\{k\}><ReasonLine m=\{m\} \/><\/li>/.test(s) && /function ReasonLine\(\{ m \}: \{ m: string \}\) \{\s*const line = rowReason\(m\);/.test(s), 'the row details show other reasons');
}

// ---------------------------------------------------------------------------------------------------------------- R-04
/** the page's REAL structural check, run on a CSV → its messages */
function csvCheck(studio, csvText) {
  let msgs = [];
  const cols = (name) => {
    const a = studio.indexOf(`const ${name} = [`);
    return studio.slice(a, studio.indexOf('];', a) + 2);
  };
  const env = { csvText, parseCSV: loader()(CSV).parseCSV, alert: () => {}, setParsedRows: () => {}, setValidationMessages: (m) => (msgs = m), setValidationErrorsCount: () => {}, setValidationWarningsCount: () => {} };
  const js = toJs(`${cols('REQUIRED_COLS')}\n${cols('ALL_COLS')}\n${fnOf(studio, 'function handleValidateCsv() {')}\nhandleValidateCsv();`, 'check.ts').outputText;
  new Function(...Object.keys(env), js)(...Object.values(env));
  return msgs;
}
function ruleChecks(over = {}) {
  const studio = over[STUDIO] ?? read(STUDIO);
  const { checkLabel } = loader(over)(LIB);
  const id = '00000000-0000-4000-8000-000000000001';
  const line = (n) => `${Q(n)},"{""A"":""1"",""B"":""2"",""C"":""3"",""D"":""4""}",${n === 23 ? 'E' : 'B'},${n === 41 ? 'huge' : 'easy'},Percentage,${n === 1 ? 'x' : id},${id}`;
  const msgs = csvCheck(studio, ['question_text,options,correct_answer,difficulty,topic,category_id,pattern_section_id', ...Array.from({ length: 45 }, (_, i) => line(i + 1))].join('\n'));
  const named = msgs.map((m) => /^Row (\d+): (\w+)/.exec(checkLabel(m.text))).filter(Boolean).map((m) => `${m[1]} ${m[2]}`);
  same(named, ['1 category_id', '23 correct_answer', '41 difficulty'], '"CSV checks" for the rows 1, 23 and 41');
  for (const t of ['All 45 rows passed structural validation', 'Missing required columns: options', 'All required columns found (7 total columns)']) same(checkLabel(t), t, 'a message without a row');
  const s = code(studio);
  assert(/\{validationMessages\.map\(\(m\) => \(\{ \.\.\.m, text: checkLabel\(m\.text\) \}\)\)\.map\(\(msg, idx\) => \(/.test(s), '"CSV checks" does not show the table’s numbers');
  // the rows the check marks are found as before (its own numbers are not changed)
  assert(/m\.set\(Number\(p\[1\]\) - 2,/.test(s) && /const n = i \+ 2;/.test(s), 'the check itself changed');
}

// ---------------------------------------------------------------------------------------------------------------- R-05
async function ruleNoneLost(over = {}) {
  const L = loader(over)(LIB);
  const nums = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const refused = { success: false, inserted: 0, failed: 0, errors: ['Not allowed.'] };
  const a = await skippedOf(over, 45, {}, (rows, k) => (k === 1 ? refused : server({ 41: TOPIC })(rows)));
  same(a.rows.map((x) => x.row), [...nums(21, 40), 41], 'a refused call');
  assert(a.rows[0].reasons[0] === L.NOT_TAKEN && a.rows[20].reasons[0] === TOPIC, 'the reason of a refused row');
  const b = await skippedOf(over, 45, {}, (rows, k) => {
    if (k === 2) throw new Error('timeout');
    return server({ 3: TOPIC })(rows);
  });
  same(b.rows.map((x) => x.row), [3, ...nums(41, 45)], 'a call without an answer');
  assert(b.rows[1].reasons[0] === L.NO_ANSWER && /may have been saved/.test(L.NO_ANSWER), 'a row that may be saved is called not saved');
  // not certain = no number: a wrong count, rows out of order, a row outside the slice, an answer that does not add up
  const odd = (errors, failedN, inserted) => skippedOf(over, 45, {}, (rows, k) => (k === 1 ? { success: false, inserted, failed: failedN, errors } : server({ 1: TOPIC })(rows)));
  for (const [what, args] of [
    ['a wrong count', [['Row 3: x'], 2, 18]],
    ['out of order', [['Row 5: x', 'Row 3: y'], 2, 18]],
    ['a row outside the slice', [['Row 21: x'], 1, 19]],
    ['no row number', [['Something else'], 1, 19]],
    ['a short answer', [['Row 3: x'], 1, 5]],
  ]) {
    const r = await odd(...args);
    same(r.rows.map((x) => x.row), [1], `${what}: a number was invented`);
    assert(r.unread.length > 0 && r.unread.every((m) => /^Rows 21–40: /.test(m)), `${what}: the line is lost`);
  }
  same(L.realLog('Rows 21–40: 2 rejected — Row 3: x'), 'Rows 21–40: 2 rejected — Row 3: x', 'a line that cannot be read was changed');
  same(L.skippedRows([], 45, 20), { rows: [], unread: [] }, 'no import yet');
}

// ---------------------------------------------------------------------------------------------------------------- R-06
function ruleCopy(over = {}) {
  const L = loader(over)(LIB);
  const { parseCSV } = loader()(CSV);
  const HEAD = 'question_text,options,"topic" ,explanation';
  const plain = (n) => `${Q(n)},"{""A"":""1"",""B"":""2""}",Percentage,  why ${n} `;
  const special = {
    20: '"Two lines\nin one, cell","{""A"":""say \\""hi\\""""}",Percentage,"a\n\nb"',
    23: '"Row ""23"", with a comma",[IMAGE M-Q23],"Profit & Loss",<b>x</b>',
    41: 'क्या है?,"",,',
    45: '"Last, row",x,y,"ends\nhere"',
  };
  const lines = Array.from({ length: 45 }, (_, i) => special[i + 1] ?? plain(i + 1));
  const want = [1, 20, 23, 41, 45]; // row 1 ends with a space: it stays
  for (const [what, eol, between] of [['plain', '\n', ''], ['Windows line ends', '\r\n', ''], ['empty lines', '\n', '\n , ,\n']]) {
    const raw = `\n${[HEAD, ...lines].map((l) => l + between).join(eol)}${eol}`;
    const out = L.rowsAsCsv(raw, want, 45);
    same(out, [HEAD, ...want.map((n) => lines[n - 1])].join('\n'), `${what}: the copy is not the original lines`);
    same(parseCSV(out).data, want.map((n) => parseCSV(raw).data[n - 1]), `${what}: the copy reads as other rows`);
    same(L.csvRecords(raw).length, parseCSV(raw).data.length + 1, `${what}: records`);
  }
  // not certain = no copy
  const raw = [HEAD, ...lines].join('\n');
  same([L.rowsAsCsv(raw, want, 44), L.rowsAsCsv(raw, [46], 45), L.rowsAsCsv(raw, [0], 45), L.rowsAsCsv(raw, [], 45), L.rowsAsCsv('', [1], 45)], [null, null, null, null, null], 'a copy of rows that do not match');
  return '3 kinds of line ends';
}

// ---------------------------------------------------------------------------------------------------------------- R-07
async function rulePage(over = {}) {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const studio = over[STUDIO] ?? read(STUDIO);
  const s = code(studio);
  const { SkippedRowsList } = loader(over)(LIST);
  const html = (p) => renderToStaticMarkup(React.createElement(SkippedRowsList, { rows: [], unread: false, csv: null, ...p })).replace(/<!-- -->/g, '');
  const h = html({ rows: [{ row: 23, reasons: ['First.', '<img src=x onerror=1>'] }, { row: 41, reasons: ['Second.'] }], csv: 'a\nb' });
  same([...h.matchAll(/data-skipped-row="(\d+)"><span[^>]*>Row (\d+)<\/span><span[^>]*>([^<]*)/g)].map((m) => m.slice(1)), [['23', '23', 'First. &lt;img src=x onerror=1&gt;'], ['41', '41', 'Second.']], 'the list');
  assert(/>2 rows not imported</.test(h) && />Copy skipped rows as CSV</.test(h) && !/<img/.test(h), 'the heading, the button, text only');
  const one = html({ rows: [{ row: 1, reasons: ['x'] }] });
  assert(/>1 row not imported</.test(one) && !/Copy skipped/.test(one), 'a button without a copy');
  same(html({}), '', 'nothing skipped = nothing shown');
  assert(/numbers could not be read/.test(html({ unread: true })), 'an unread line is not said');
  const list = code(over[LIST] ?? read(LIST));
  assert(/navigator\.clipboard\.writeText\(csv\)/.test(list) && !/dangerouslySetInnerHTML|fetch\(|actions"|supabase|localStorage/.test(list + code(over[LIB] ?? read(LIB))), 'the list does more than show and copy');
  // the page: the import's own lines, the CSV of the moment "Import" was pressed (with its markers), reasons in plain words
  // PASSAGE-GROUPS P1: the slices of the import itself (a set is never cut)
  assert(/const skipped = useMemo\(\(\) => skippedRows\(importLogs, parsedRows\.length, importSlices\(parsedRows\)\), \[importLogs, parsedRows\]\);/.test(s), 'the page reads other rows');
  assert(/importFinished && skipped\.unread\.length === 0 \? rowsAsCsv\(sentCsv, skipped\.rows\.map\(\(x\) => x\.row\), parsedRows\.length\) : null/.test(s), 'the copy is not the sent CSV, or misses rows');
  const run = fnOf(studio, 'async function runImport() {');
  assert(run.includes('setSentCsv(csvSource);') && run.indexOf('setSentCsv(csvSource);') < run.indexOf('await handleImportToDatabase();'), 'the CSV is not kept when Import is pressed');
  const done = s.slice(s.indexOf('data-bulk-done=""'), s.indexOf('data-bulk-log=""') + 400);
  assert(/<SkippedRowsList rows=\{skipped\.rows\.map\(\(x\) => \(\{ row: x\.row, reasons: x\.reasons\.map\(rowReason\) \}\)\)\} unread=\{skipped\.unread\.length > 0\} csv=\{skippedCsv\} \/>/.test(done), 'the result does not list the skipped rows');
  assert(/importLogs\.map\(\(l\) => \(\{ \.\.\.l, message: realLog\(l\.message\) \}\)\)\.map\(\(log, idx\) => \(/.test(done), '"What the import said" has the slice’s numbers');
  // the import sends every row, in the same slices
  const { sent } = await runImport(studio, rowsOf(45), server({ 23: TOPIC }));
  same(sent.map((x) => x.length), [20, 20, 5], 'the slices');
  same(sent.flat().map((r) => r.question_text), rowsOf(45).map((r) => r.question_text), 'the rows sent');
  // PASSAGE-GROUPS P1: a set on rows 18–24 is never cut — the first slice ends before it; the skipped rows follow those slices
  const withSet = rowsOf(45).map((r, i) => (i >= 17 && i <= 23 ? { ...r, passage_key: 'RC-12', ...(i === 17 ? { passage_text: 'P'.repeat(150) } : {}) } : r));
  const setRun = await runImport(studio, withSet, server({ 30: TOPIC }));
  same(setRun.sent.map((x) => x.length), [17, 20, 8], 'the slices around a set');
  same(setRun.sent[1].filter((r) => r.passage_key).length, 7, 'the set is sent whole');
  const L = loader(over)(LIB);
  same(L.skippedRows(setRun.logs, 45, [[0, 17], [17, 37], [37, 45]]).rows.map((x) => x.row), [30], 'the skipped row across set slices');
}

(async () => {
  console.log('ROW-NUMBERS · the bulk importer names the CSV’s own rows — offline gate');
  const go = (name, rule, list) =>
    test(name, async () => {
      const info = await rule();
      return `${info ? `${info}; ` : ''}${await controls(rule, list)} controls`;
    });
  const OLD_BUG = ['the numbers restart in every slice (the old bug)', LIB, 'const row = p ? p[0] + from - 1 : 0;\n    if (!p || row < from', 'const row = p ? p[0] : 0;\n    if (!p || row < 1'];
  await go('R-01 row 23 and row 41 of 45 rows', ruleNumbers, [
    OLD_BUG,
    ['one too high (header = row 1)', LIB, 'const row = p ? p[0] + from - 1 : 0;', 'const row = p ? p[0] + from : 0;'],
    ['the reason is lost', LIB, 'reasons: classifyRow(text).reasons', 'reasons: ["Not imported."]'],
    ['"What the import said" keeps the old numbers', LIB, 'return read ? `Rows', 'return read && read.length > 99 ? `Rows'],
  ]);
  await go('R-02 skipped rows across the slice edges', ruleEdges, [
    OLD_BUG,
    // PASSAGE-GROUPS P1: the slices are [start, end) pairs now (a set is never cut); a fixed size makes the same pairs
    ['the last slice is left out', LIB, 'Math.ceil(total / slice)', 'Math.floor(total / slice)'],
    ['only the first row of a slice', LIB, 'if (read) found.push(...read.map(', 'if (read) found.push(...read.slice(0, 1).map('],
    ['a ";" in a reason splits the row', LIB, 'text.split(/; (?=Row \\d+: )/)', 'text.split("; ")'],
  ]);
  await go('R-03 "row-N" of a duplicate = the CSV’s row (result + step 3)', ruleDuplicates, [
    ['the duplicate’s number restarts, result (the old bug)', LIB, 'out.push([row, realRowRefs(p[1], from - 1)]);', 'out.push([row, p[1]]);'],
    ['the duplicate’s number restarts, step 3 (the old bug)', LIB, 'const real = (m: string) => realRowRefs(m, offset);', 'const real = (m: string) => realRowRefs(m, 0);'],
    ['one too high', LIB, 'Number(n) + offset', 'Number(n) + offset + 1'],
    ['step 3 forgets the slice’s start', STUDIO, 'checksAt(i, slice.length', 'checksAt(0, slice.length'],
    ['not in plain words', PLAIN, '"row $1 of this CSV"', '"batch item $1"'],
    ['the AI’s own names are changed', PLAIN, '/batch item "row-(\\d+)"/g', '/batch item "\\D*(\\d+)"/g'],
  ]);
  await go('R-04 "CSV checks" counts like the table', ruleChecks, [
    ['the header is counted (the old bug)', LIB, '`Row ${Number(n) - 1}: `', '`Row ${Number(n)}: `'],
    ['one too low', LIB, '`Row ${Number(n) - 1}: `', '`Row ${Number(n) - 2}: `'],
    ['the page shows the old number', STUDIO, 'text: checkLabel(m.text)', 'text: m.text'],
    ['the check’s own numbers changed', STUDIO, 'const n = i + 2;', 'const n = i + 1;'],
  ]);
  await go('R-05 no row is lost, no number is invented', ruleNoneLost, [
    ['a refused call is silent (the old bug)', LIB, 'all(NOT_TAKEN);', 'void all;'],
    ['a call without an answer is silent', LIB, 'if (broken) all(NO_ANSWER);', 'if (broken) continue;'],
    ['a possibly saved row is called not taken', LIB, 'if (broken) all(NO_ANSWER);', 'if (broken) all(NOT_TAKEN);'],
    ['a wrong count is accepted', LIB, 'return out.length === count ? out : null;', 'return out;'],
    ['rows out of order are accepted', LIB, ' || (out.length > 0 && row <= out[out.length - 1][0])', ''],
    ['a row outside the slice is accepted', LIB, ' || row > to', ''],
    ['an answer that does not add up is accepted', LIB, 'readable && seen === to - from + 1', 'readable'],
    ['an unread line is dropped', LIB, 'else unread.push(...lines.map((l) => l.message));', 'else unread.push();'],
  ]);
  await go('R-06 the copy = the original lines', ruleCopy, [
    ['no header', LIB, 'return [records[0], ...rows', 'return [...rows'],
    ['the row before', LIB, 'rows.map((n) => records[n])', 'rows.map((n) => records[n - 1])'],
    ['a new line in a cell ends the row', LIB, "} else if (c === '\"') quoted = true;", "} else if (c === '\"') quoted = false;"],
    ['empty lines are counted', LIB, 'if (filled) out.push(text.slice(start, i));', 'out.push(text.slice(start, i));'],
    ['the line end stays', LIB, 'out.push(text.slice(start, i));', 'out.push(text.slice(start, i + 1));'],
    ['spaces are trimmed', LIB, 'rows.map((n) => records[n])', 'rows.map((n) => records[n].trim())'],
    ['another CSV is copied', LIB, 'records.length !== total + 1 || parseCSV(raw).data.length !== total', 'false'],
  ]);
  await go('R-07 the page: the list, the copy, every row sent', rulePage, [
    ['the result has no list', STUDIO, '<SkippedRowsList rows=', '<SkippedRowsList data-x="" rows='],
    ['the copy has the picture links, not the markers', STUDIO, 'setSentCsv(csvSource);', 'setSentCsv(csvText);'],
    ['a copy that misses rows', STUDIO, 'importFinished && skipped.unread.length === 0 ? rowsAsCsv', 'importFinished ? rowsAsCsv'],
    ['the old lines', STUDIO, 'message: realLog(l.message)', 'message: l.message'],
    ['another slice size', STUDIO, 'skippedRows(importLogs, parsedRows.length, importSlices(parsedRows))', 'skippedRows(importLogs, parsedRows.length, 25)'],
    ['the import leaves rows out', STUDIO, 'const slice = parsedRows.slice(i, end);\n      const batchRecords', 'const slice = parsedRows.slice(i, end - 1);\n      const batchRecords'],
    ['a slice cuts a set', STUDIO, '  return sliceBounds(rows.length, size, findPassageSets(rows).setOf);', '  return sliceBounds(rows.length, size, rows.map(() => null));'],
    ['the list shows its own count', LIST, 'Row {x.row}</span>', 'Row {rows.indexOf(x) + 1}</span>'],
    // IMPORTER-FIXPACK (F12/F13): the reasons are written by SkippedReason now
    ['HTML in a reason', LIST, '      {read.map((r) => plainMessage(r.text)).join(" ")}\n', '      <span dangerouslySetInnerHTML={{ __html: read.map((r) => r.text).join(" ") }} />\n'],
  ]);
  console.log(`\nROW-NUMBERS: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
