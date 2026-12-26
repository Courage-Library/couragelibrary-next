/**
 * STEP3-ALIGN (owner's mockup v4 + brief, 17 Dec 2026; decisions 127 and 159) — step 3 of the bulk importer: scrolling, causes,
 * filters, a row fixed in place, "Start over". OFFLINE: no database, no network. The server's gates 1 / 2, the CSV step, the
 * parser, the classifier and the naming are the REAL ones; page functions are cut out of the page and RUN where possible.
 * The same behaviour in a browser (scroll positions, clicks, phone): scripts/live/test_step3_align_pages.cjs.
 *
 *   A-01 a follow-on message ("Skipped: earlier gate failed.") is never counted or named beside its cause; every such line of
 *        the server is known; one without a cause still shows
 *   A-02 a row fixed in place: only its cells change, every other row stays as pasted (quotes, new lines, markers, Hindi); it is
 *        ready only when the checks say so; a 10-character explanation stays "Explanation too short" (IMPORTER-MESSAGES); HTML is refused, as text
 *   A-03 "Save row" writes nothing to the server and cannot import: no check result = no import; the check is the same dry-run
 *   A-04 "Copy fixed CSV" = the CSV held by the page, with the fixed row
 *   A-05 the filters are round; icon-only ones are named ("Problems 39") with a tooltip; the status label is the squared tag
 *   A-06 "Start over" asks inside the page first, in step 2 and step 3; no browser dialog
 *   A-07 no Answer column; the right option is marked under the question; a problem row has a red line, no tint
 *   A-08 the filter is remembered per batch, in try / catch, without any text of the CSV; restored by a new check
 *   A-09 "Next problem" walks the rows to fix in order and wraps to the first
 *   A-10 one scroller on a desktop: the list is the containing block of its hidden texts; under 620 px of height the page
 *        scrolls; the fixture has the admin shell's own boxes, so the browser check sees what the admin sees
 *   A-12 with IMPORTER-POLISH-B: a fixed row keeps its optional columns; each of their 5 problems has its short label and cause;
 *        a difficulty set by right_pct is shown, not edited; the open row and the import bar carry that lane's details
 *   A-11 text only: no HTML writer, no env value, storage only in the filter module
 *
 * Every rule has negative controls: the same rule on a changed source must fail.
 * Run: node scripts/test_step3_align.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co';
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const GROUPS = 'lib/admin/check-groups.ts';
const CHECK = 'lib/admin/bulk-check.ts';
const EDIT = 'lib/admin/csv-row-edit.ts';
const FILTER = 'lib/admin/step3-filter.ts';
const VIEW = 'components/admin/questions/bulk-check-view.tsx';
const EDITOR = 'components/admin/questions/bulk-row-editor.tsx';
const START = 'components/admin/questions/start-over.tsx';
const CONFIRM = 'components/admin/patterns/inline-confirm.tsx';
const SLOTS = 'components/admin/questions/bulk-image-slots.tsx';
const STUDIO = 'components/admin/admin-bulk-import-studio.tsx';
const CSS = 'app/globals.css';
const LAYOUT = 'app/(site)/admin/layout.tsx';
const SHELL = 'app/(questions-fixture)/dev/questions-fixture/shell.fixture.tsx';
const GATES = 'services/question-factory/question-validation.service.ts';
const CSVSTEP = 'services/question-factory/question-csv-importer.service.ts';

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
    if (/\.tsx?$/.test(file)) {
      const bad = ts.transpileModule(changed, { fileName: file, reportDiagnostics: true, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 } }).diagnostics;
      if (bad.length) throw new Error(`control setup "${what}": the changed source has a syntax error`);
    }
    let threw = null;
    try {
      await rule({ [file]: changed });
    } catch (e) {
      threw = e;
    }
    assert(threw, `negative control did not fire: ${what}`);
    assert(!(threw instanceof ReferenceError || threw instanceof SyntaxError), `control "${what}" only broke the source: ${threw.message}`);
  }
  return list.length;
}

// ------------------------------------------------------------------------------------------------------------- helpers
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const html = (el) => renderToStaticMarkup(el);
const textOf = (h) => h.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const nothing = () => {};
const FIELDS = ['question_text', 'options', 'options_type', 'correct_answer', 'difficulty', 'topic', 'explanation', 'category_id', 'pattern_section_id', 'section_name', 'question_image', 'pyq_year', 'pyq_source', 'is_active', 'language'];
const opts = (A, B, C, D) => JSON.stringify({ A, B, C, D });
const GOOD = 'Each term adds 2 to the one before it, so the missing number is 14.';
const row = (patch = {}) => ({
  question_text: 'Find the missing number.', options: opts('12', '14', '16', '18'), options_type: 'text', correct_answer: 'B', difficulty: 'easy', topic: 'number-series', explanation: GOOD,
  category_id: 'c1', pattern_section_id: 's1', section_name: 'Reasoning', question_image: '', pyq_year: '', pyq_source: '', is_active: 'true', language: 'english', ...patch,
});
const SERVER = loader();
/** every "did not run" line of the server's checks: [gate, text] */
const SAYS = [...read(GATES).matchAll(/gates\.(GATE_\d_[A-Z_]+)\.errors\.push\('(Skipped[^']*)'\)/g)].map((m) => [m[1], m[2]]);
/** a row through the REAL CSV → item step and gates 1 and 2, with the server's own lines for the checks that did not run */
function serverSays(r) {
  const item = SERVER(CSVSTEP).csvRowToItem(r, 1);
  const V = SERVER(GATES).QuestionValidationService;
  const g1 = { gate: 'G1', passed: true, errors: [], warnings: [] };
  const g2 = { gate: 'G2', passed: true, errors: [], warnings: [] };
  V.gate1Item(item, g1, { origin: 'CSV_IMPORT' });
  if (g1.errors.length === 0) V.gate2Item(item, g2);
  const skipped = (from) => SAYS.filter(([g]) => Number(g[5]) > from).map(([g, t]) => `[${g}] ${t}`);
  if (g1.errors.length) return [...g1.errors.map((e) => `[GATE_1_SCHEMA] ${e}`), ...skipped(1)].join(' ');
  if (g2.errors.length) return [...g2.errors.map((e) => `[GATE_2_SECURITY] ${e}`), ...skipped(2)].join(' ');
  return '';
}
/** rows → what step 3 shows about them, through the page's own path */
function step3(over, rows, says = rows.map(serverSays)) {
  const load = loader(over);
  const C = load(CHECK);
  const L = load(GROUPS);
  const checks = says.map((e) => C.classifyRow(e));
  const facts = rows.map((r, i) => ({ index: i, status: checks[i].status, reasons: checks[i].reasons, marker: null, explanation: r.explanation ?? '' }));
  const groups = L.groupProblems(facts);
  return { load, C, L, checks, facts, groups, why: L.whyNote(rows.length, groups), words: facts.map((f) => (f.status === 'problem' ? load(VIEW).statusWords(L.rowProblems(f)) : f.status)) };
}
/** a function of the page, as source text */
const fnOf = (src, head) => {
  const a = src.indexOf(head);
  const b = src.indexOf('\n  }\n', a);
  assert(a >= 0 && b > a, `not in the page: ${head}`);
  return src.slice(a, b + 5);
};
const js = (s) => ts.transpileModule(s, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
const studioOf = (over) => over[STUDIO] ?? read(STUDIO);

// ---------------------------------------------------------------------------------------------------------------- A-01
function ruleFollowOn(over = {}) {
  assert(SAYS.length === 3, `the server has ${SAYS.length} "Skipped" lines, 3 known: look at the new one`);
  const rows = Array.from({ length: 39 }, () => row({ explanation: '' }));
  const says = rows.map(serverSays);
  assert((says[0].match(/Skipped:/g) || []).length === 3, `the server's answer: ${says[0]}`);
  const v = step3(over, rows, says);
  same(v.groups.map((g) => [g.key, g.rows.length]), [['explanation', 39]], 'one cause is counted once');
  same([...new Set(v.words)], ['No explanation'], 'the status cell names the cause only');
  same(textOf(html(React.createElement(v.load(VIEW).WhyLine, { note: v.why, onShow: nothing, onMore: nothing }))), 'Why: all 39 rows have no explanation (at least 40 characters needed). Show them', 'the "Why" line');
  const L = v.L;
  for (const [g, t] of SAYS) {
    same(L.realReasons(['[GATE_1_SCHEMA] x', `[${g}] ${t}`]), ['[GATE_1_SCHEMA] x'], `${g}: beside a cause`);
    same(L.realReasons([`[${g}] ${t}`]), [`[${g}] ${t}`], `${g}: alone it still shows`);
  }
  same(L.realReasons([`[${SAYS[0][0]}] ${SAYS[0][1]}`], true), [], 'an image marker is a cause too');
  same(L.realReasons(['[GATE_1_SCHEMA] x', '[GATE_2_SECURITY] Skipped the last word.']).length, 2, 'another message that starts with "Skipped"');
  // two real problems of one row stay two
  const two = step3(over, [row({ explanation: '', correct_answer: 'E' })]);
  same([two.groups.length, two.words], [2, [`${two.L.rowProblems(two.facts[0])[0].tag} +1`]], 'two causes');
  assert(/realReasons\(x\.check\.reasons, !!x\.marker\)\.map\(/.test(code(studioOf(over))), 'the open row lists the follow-on lines');
  return `${SAYS.length} server lines folded`;
}

// ---------------------------------------------------------------------------------------------------------------- A-02
function ruleFix(over = {}) {
  const load = loader(over);
  const { withRow } = load(EDIT);
  const { toCsv } = load(CHECK);
  const { parseCSV } = load('lib/admin/csv-parser.ts');
  const { changedCells } = load(EDITOR);
  const rows = [
    row({ question_text: 'He said "stop", then left.\nWhat next?' }),
    row({ explanation: '' }),
    row({ question_text: 'निम्न में से कौन सा सही है?', question_image: '[IMAGE R-Q3]', explanation: '' }),
  ];
  // as an AI writes it: only some cells quoted, \r\n line ends, an empty line
  const pasted = [FIELDS.join(','), '', ...rows.map((r) => FIELDS.map((f) => (/[",\n]/.test(r[f]) ? `"${r[f].replace(/"/g, '""')}"` : r[f])).join(','))].join('\r\n');
  const recordsOf = (t) => load('lib/admin/import-rows.ts').csvRecords(t);
  const fix = (patch, at = 1) => withRow(pasted, at, changedCells(parseCSV(pasted).data[at], patch));
  const NEW = 'Because it adds 2 each time, "14" fits,\nand no other option does.';
  const next = fix({ explanation: NEW });
  same(parseCSV(next).data, [rows[0], { ...rows[1], explanation: NEW }, rows[2]], 'the fixed CSV, read by the real parser');
  const others = (t) => [0, 1, 3].map((i) => recordsOf(t)[i]);
  same(others(next), others(pasted), 'the other rows are not as they were pasted');
  assert(next.includes('[IMAGE R-Q3]'), 'a marker is gone');
  // ready only when the checks say so (the check gets a placed picture, not its marker)
  const check = (csv) => step3(over, parseCSV(csv).data.map((r) => ({ ...r, question_image: '' })));
  same(check(pasted).words, ['ready', 'No explanation', 'No explanation'], 'before');
  same(check(next).words, ['ready', 'ready', 'No explanation'], 'after');
  const short = fix({ explanation: 'Ten chars.' });
  assert(parseCSV(short).data[1].explanation.length === 10, 'setup: 10 characters');
  same(check(short).words[1], 'Explanation too short', 'a 10-character explanation');
  // HTML: refused by the server's own gate, and text in the box
  const evil = '<img src=x onerror=alert(1)> is why this option is the right one here, as shown.';
  const bad = fix({ explanation: evil });
  same([parseCSV(bad).data[1].explanation, check(bad).checks[1].status], [evil, 'problem'], 'HTML in an explanation');
  const editor = (r, patch = {}) =>
    html(React.createElement(load(EDITOR).RowEditor, { row: r, n: 2, draft: {}, onDraft: nothing, topics: [{ id: 't1', name: 'Number Series', slug: 'number-series' }, { id: 't2', name: 'Dice', slug: 'dice' }], topicId: 't1', topicOk: true, sectionName: 'Reasoning', busy: false, onSave: nothing, ...patch }));
  const h = editor(row({ explanation: '</textarea><script>window.x=1</script>' }));
  assert(!/<script/.test(h) && (h.match(/<\/textarea>/g) || []).length === 1 && h.includes('&lt;script&gt;'), 'the editor writes HTML');
  // the editor: 4 fields, only allowed values, nothing to save until something changed
  const e = editor(rows[1]);
  for (const t of ['Explanation', 'Correct answer', 'Difficulty', 'Topic', '0 characters · at least 40 needed']) assert(textOf(e).includes(t), `the editor has no ${t}`);
  same([...e.matchAll(/<input[^>]*type="radio"[^>]*>/g)].map((m) => /value="([^"]*)"/.exec(m[0])[1]), ['A', 'B', 'C', 'D'], 'the answers');
  same([...e.matchAll(/<option[^>]*value="([^"]*)"/g)].map((m) => m[1]), ['easy', 'medium', 'hard', 'Number Series', 'Dice'], 'the allowed values');
  const off = (x) => /<button[^>]*type="submit"[^>]*\sdisabled=""/.test(x);
  assert(/data-bulk-save-row=""/.test(e) && off(e) && !off(editor(rows[1], { draft: { explanation: 'x' } })), '"Save row" without a change');
  assert(off(editor(rows[1], { draft: { explanation: 'x' }, busy: true })), '"Save row" while a check runs');
  assert(textOf(editor(row({ topic: 'Word Power' }), { topicId: null, topicOk: false })).includes('“Word Power” is not in the list'), 'a topic that is not in the list');
  same(changedCells(row({ topic: 'a ' }), { topic: 'a', difficulty: 'easy', explanation: undefined }), {}, 'nothing changed');
  // a column the CSV does not have, and a row that does not exist
  const small = toCsv(['question_text', 'options'], [{ question_text: 'Q', options: '{}' }]);
  same(parseCSV(withRow(small, 0, { explanation: NEW })).data, [{ question_text: 'Q', options: '{}', explanation: NEW }], 'a CSV without the column');
  same(withRow(pasted, 9, { explanation: 'x' }), pasted, 'a row that does not exist');
  return 'quotes, new lines, \\r\\n, Hindi, markers';
}

// ---------------------------------------------------------------------------------------------------------------- A-03
function ruleSave(over = {}) {
  const raw = studioOf(over);
  const s = code(raw);
  const save = fnOf(raw, '  function saveRow(index: number, patch: RowPatch) {');
  assert(!/Action\(|await |fetch\(|supabase|runImport|handleImportToDatabase/.test(code(save)), '"Save row" calls the server');
  // run it: the pasted CSV is rewritten and a new check is asked for; an unchanged row does nothing
  const run = (next) => {
    const log = {};
    const set = (k) => (v) => (log[k] = typeof v === 'function' ? 'fn' : v);
    new Function('csvSource', 'withRow', 'setCsvSource', 'setDrafts', 'setSavedRow', 'setFixedRows', 'setCopiedCsv', 'setRecheckAfterPick', `${js(save)}\nsaveRow(4, { explanation: 'x' });`)('old', () => next, set('csv'), set('drafts'), set('saved'), set('fixed'), set('copied'), set('again'));
    return log;
  };
  const r = run('new');
  same([r.csv, r.saved, r.again, r.copied], ['new', 4, true, 'no'], '"Save row"');
  same(run('old'), {}, 'an unchanged row');
  // the same check as "Check the CSV"; the old result is only shown, never counted
  assert(/setRecheckAfterPick\(false\);\s*runCheck\(true\);/.test(s), 'the fixed row is not checked again');
  const check = fnOf(raw, '  function runCheck(sameView = false) {');
  assert(/handleValidateCsv\(\);/.test(check) && /setCheckRun\(\(n\) => n \+ 1\);/.test(check) && /setLastChecks\(sameView \? checks : null\);\s*setChecks\(null\);/.test(check), 'the last result still counts while the new check runs');
  assert(/const checked = checks !== null && !isChecking && checkIsCurrent;/.test(s), 'the kept result switches the import on');
  assert(/const server = checks\?\.\[i\] \?\? \(i === savedRow \? null : \(lastChecks\?\.\[i\] \?\? null\)\);/.test(s), 'the saved row shows its old result');
  same((s.match(/importBulkQuestionsAction\(/g) || []).length, 2, 'calls of the import action (check + import)');
  // IMPORTER-FIXPACK (F8): the dry-run also carries the rows' CSV text
  assert(/: await importBulkQuestionsAction\(slice\.map\(checkRecord\), "dry-run", csv\);/.test(s), 'the check is not the dry-run');
  assert(/preload\?\.dryRun \?/.test(s) && !/preload|dryRun/.test(code(read('app/(site)/admin/questions/add/bulk/page.tsx'))), 'the real page can get a made-up check');
  assert(/disabled=\{isImporting \|\| !checked \|\| /.test(s), 'the import does not need a check');
  return 'no server write before Import';
}

// ---------------------------------------------------------------------------------------------------------------- A-04
async function ruleCopy(over = {}) {
  const raw = studioOf(over);
  const fn = fnOf(raw, '  async function copyFixedCsv() {');
  const go = async (works) => {
    let sent = null;
    let state = null;
    const nav = {
      clipboard: {
        writeText: async (t) => {
          if (!works) throw new Error('blocked');
          sent = t;
        },
      },
    };
    await new Function('csvSource', 'csvText', 'navigator', 'setCopiedCsv', `${js(fn)}\nreturn copyFixedCsv();`)('the CSV with markers', 'the CSV with links', nav, (v) => (state = v));
    return [sent, state];
  };
  same(await go(true), ['the CSV with markers', 'yes'], 'the copy');
  same(await go(false), [null, 'blocked'], 'a browser that blocks copying');
  const s = code(raw);
  assert(/\{fixedRows\.size > 0 && \(\s*<button type="button" onClick=\{copyFixedCsv\}/.test(s) && /\{copiedCsv === "yes" \? "Copied ✓" : "Copy fixed CSV"\}/.test(s), 'the button');
  assert(/copiedCsv === "blocked" && \([\s\S]{0,400}<textarea readOnly value=\{csvSource\}/.test(s), 'no text to copy by hand');
  assert(/setFixedRows\(new Set\(\)\);/.test(code(fnOf(raw, '  function editSource(csv: string) {'))), 'a new paste still says it was fixed here');
}

// ---------------------------------------------------------------------------------------------------------------- A-05
function ruleFilters(over = {}) {
  const V = loader(over)(VIEW);
  const picked = [];
  const el = V.FilterPills({ filter: 'problems', counts: { all: 39, problems: 38, duplicates: 1 }, onPick: (k) => picked.push(k) });
  const buttons = [...html(el).matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map((m) => ({ attrs: m[1], inner: m[2] }));
  same(buttons.map((b) => [/aria-label="([^"]*)"/.exec(b.attrs)?.[1], /title="([^"]*)"/.exec(b.attrs)?.[1], textOf(b.inner)]), [['All 39', 'All', 'All 39'], ['Problems 38', 'Problems', '38'], ['Duplicates 1', 'Duplicates', '1']], 'name, tooltip, what is seen');
  assert(buttons.every((b) => /\brounded-full\b/.test(b.attrs)) && /aria-pressed="true"/.test(buttons[1].attrs) && /aria-pressed="false"/.test(buttons[0].attrs), 'round, with a pressed state');
  assert(/lucide-circle-alert/.test(buttons[1].inner) && /text-danger-700/.test(buttons[1].inner) && /lucide-copy/.test(buttons[2].inner) && [1, 2].every((i) => /<svg[^>]*aria-hidden="true"/.test(buttons[i].inner)), 'the icons');
  const walk = (n) => (Array.isArray(n) ? n.forEach(walk) : n && n.props && (n.type === 'button' ? n.props.onClick() : walk(n.props.children)));
  walk(el);
  same(picked, ['all', 'problems', 'duplicates'], 'each filter');
  // decision 159 / gate ADMIN-BUTTONS-1 A-07: the status label is the squared tag
  const s = code(studioOf(over));
  const at = s.indexOf('data-bulk-status=""');
  const cell = s.slice(at, s.indexOf('</td>', at));
  assert(/<SquareTag tone=\{STATUS_TAG\[x\.check\.status\]\.tone\}>\{x\.check\.status === "problem" \? statusWords\(/.test(cell) && !/rounded-full/.test(cell), 'the status label is not the squared tag');
  assert(/rounded-none/.test(html(React.createElement(loader(over)('components/admin/questions/question-ui.tsx').SquareTag, { tone: 'red' }, 'No explanation'))), 'the tag is not squared');
  same((s.match(/rounded-full border border-line bg-surface px-4 py-1\.5 font-medium text-fg">\{(examChip|sectionChip)\}/g) || []).length, 2, 'the exam and section chips are round');
  assert(/\{onlyGroup && listedRows\.length < shownRows\.length && \(/.test(s), '"Only …" beside a filter that shows the same rows');
}

// ---------------------------------------------------------------------------------------------------------------- A-06
function ruleStartOver(over = {}) {
  const load = loader(over);
  let cleared = 0;
  const h = html(React.createElement(load(START).StartOver, { onConfirm: () => cleared++, className: 'x' }));
  assert(textOf(h) === 'Start over' && /^<button/.test(h) && cleared === 0, `closed: ${h}`);
  const c = code(over[START] ?? read(START));
  assert(/onClick=\{\(\) => setAsking\(true\)\}/.test(c) && (c.match(/onConfirm\(\);/g) || []).length === 1 && /<InlineConfirm[\s\S]*?onConfirm=\{\(\) => \{\s*setAsking\(false\);\s*onConfirm\(\);\s*\}\}/.test(c), 'it clears before the question is answered');
  assert(/The pasted CSV, the rows you fixed here and the pictures you added are cleared/.test(c), 'the question does not say what is cleared');
  const q = html(React.createElement(load(CONFIRM).InlineConfirm, { question: 'Start over?', confirmLabel: 'Yes, clear it', danger: true, onConfirm: nothing, onCancel: nothing }));
  assert(/role="group"/.test(q) && textOf(q) === 'Start over? Keep Yes, clear it', 'the question');
  // both steps; the one direct call is "Import more", after a finished import
  const s = code(studioOf(over));
  const slots = code(over[SLOTS] ?? read(SLOTS));
  same([(s.match(/<StartOver onConfirm=\{startOver\}/g) || []).length, (slots.match(/<StartOver onConfirm=\{onStartOver\}/g) || []).length], [2, 1], 'step 3 (rows, paste box) and step 2');
  assert(!/onClick=\{onStartOver\}/.test(slots), 'step 2 clears at once');
  same([...s.matchAll(/onClick=\{startOver\}[^>]*>\s*([^<]*?)\s*</g)].map((m) => m[1]), ['Import more'], 'buttons that clear without a question');
  for (const f of [STUDIO, SLOTS, START, EDITOR, VIEW]) assert(!/(?<![\w])confirm\(/.test(code(over[f] ?? read(f))), `${f}: a browser dialog`);
}

// ---------------------------------------------------------------------------------------------------------------- A-07
function ruleColumns(over = {}) {
  const s = code(studioOf(over));
  const head = /<tr>\s*\{\[([^\]]*)\]\.map\(\(h\) => \(\s*<th /.exec(s.slice(s.indexOf('data-bulk-table=""')));
  assert(head, 'the header row');
  same(JSON.parse(`[${head[1]}]`), ['#', 'Question', 'Difficulty', 'Topic', 'Subtopic', 'Status'], 'the columns');
  const at = s.indexOf('{listedRows.map((x) => {');
  const body = s.slice(at, s.indexOf('{open && (', at));
  assert((body.match(/<td\b/g) || []).length === 6 && !/\{x\.r\.correct_answer\}/.test(body), 'an Answer cell');
  const V = loader(over)(VIEW);
  const h = html(React.createElement(V.QuestionCell, { row: row({ correct_answer: 'C', question_text: 'Pick [[u]]one[[/u]]' }), open: false }));
  assert(/<span class="[^"]*text-success-800[^"]*" data-option="C" data-right="">/.test(h) && /<u [^>]*>one<\/u>/.test(h), 'the right option is not marked under the question');
  assert(/const redLine = x\.check\?\.status === "problem" \? "shadow-\[inset_3px_0_0_var\(--color-danger-700\)\]" : "";/.test(s), 'no red line');
  const tr = /<tr\s+onClick[\s\S]*?className=\{`([^`]*)`\}/.exec(body)?.[1] ?? '';
  assert(/hover:bg-/.test(tr) && !/bg-danger|bg-warning/.test(tr), 'a problem row is tinted (or has no hover)');
  assert(/\(suggested\)\{" "\}\s*<button type="button" onClick=\{\(\) => x\.suggestion && setRowSubtopic\(x\.r, x\.suggestion\.id\)\}/.test(body), 'no "Use" in the Subtopic cell');
}

// ---------------------------------------------------------------------------------------------------------------- A-08
function ruleMemory(over = {}) {
  const F = loader(over)(FILTER);
  const batch = F.batchOf([row({ category_id: ' C1 ', pattern_section_id: 'S1' }), row()]);
  same([batch, F.batchOf([])], ['c1|s1', ''], 'the batch');
  const had = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const setWindow = (value) => Object.defineProperty(globalThis, 'window', { value, configurable: true, writable: true });
  try {
    const store = new Map();
    setWindow({ localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) } });
    F.keepFilter(batch, 'problems');
    same(F.readFilter(F.batchOf([row({ category_id: 'C1', pattern_section_id: 's1', explanation: 'fixed', question_text: 'another' })])), 'problems', 'the same batch, pasted again');
    same(F.readFilter('c1|s2'), 'all', 'another section');
    const kept = [...store.values()].join('');
    assert(store.size === 1 && !/Find the missing|number-series/.test(kept) && kept.length < 120, `what is kept: ${kept}`);
    for (const bad of ['{', 'null', '[]', '"problems"', JSON.stringify({ b: batch, f: 'x' }), JSON.stringify({ b: batch, f: ['problems'] })]) {
      store.set(F.FILTER_KEY, bad);
      same(F.readFilter(batch), 'all', `a broken value: ${bad}`);
    }
    F.forgetFilter();
    same(store.size, 0, 'forgotten');
    setWindow({
      get localStorage() {
        throw new Error('storage is off');
      },
    });
    F.keepFilter(batch, 'problems');
    F.forgetFilter();
    same(F.readFilter(batch), 'all', 'a browser without storage');
  } finally {
    if (had) Object.defineProperty(globalThis, 'window', had);
    else delete globalThis.window;
  }
  const raw = studioOf(over);
  const check = fnOf(raw, '  function runCheck(sameView = false) {');
  const stop = check.indexOf('if (sameView) return;');
  assert(stop > 0 && check.indexOf('setFilter(readFilter(batchOf(parseCSV(csvText).data)));') > stop, 'a new check does not restore the filter (or a fixed row changes it)');
  assert(/keepFilter\(batchOf\(parsedRows\), k\);/.test(fnOf(raw, '  function showRows(k: CheckFilter) {')), 'a chosen filter is not kept');
  assert(/forgetFilter\(\);/.test(fnOf(raw, '  function startOver() {')) && /if \(importFinished && imported > 0\) forgetFilter\(\);/.test(raw), 'the filter outlives its batch');
}

// ---------------------------------------------------------------------------------------------------------------- A-09
function ruleNext(over = {}) {
  const fn = js(fnOf(studioOf(over), '  function goToNextProblem() {'));
  const walk = (problemRows, times, start = null) => {
    let at = start;
    const seen = [];
    const tops = [];
    const box = {
      scrollHeight: 2000,
      clientHeight: 300,
      querySelector: (q) => (q === 'thead' ? { offsetHeight: 40 } : { offsetTop: Number(/"(\d+)"/.exec(q)[1]) * 60 + 40 }),
      scrollTo: (o) => tops.push(o.top),
    };
    for (let i = 0; i < times; i++) {
      new Function('problemRows', 'nextRow', 'setNextRow', 'setFlashRow', 'list', 'window', `${fn}\ngoToNextProblem();`)(problemRows, at, (v) => (at = v), (v) => seen.push(v), { current: box }, { matchMedia: () => ({ matches: true }) });
    }
    return { seen, tops };
  };
  same(walk([2, 5, 30], 5), { seen: [2, 5, 30, 2, 5], tops: [120, 300, 1800, 120, 300] }, 'in order, then from the first; the row lands under the header');
  same(walk([4], 3).seen, [4, 4, 4], 'one problem');
  same(walk([], 2).seen, [], 'no problem');
  same(walk([2, 30], 1, 5).seen, [30], 'the last row was fixed meanwhile');
  const s = code(studioOf(over));
  assert(/const problemRows = listedRows\.filter\(\(x\) => x\.check\?\.status === "problem"\)\.map\(\(x\) => x\.i\);/.test(s), 'the rows it walks');
  assert(/\{problemRows\.length > 0 && \(\s*<button type="button" onClick=\{goToNextProblem\}/.test(s) && s.includes('flashRow === x.i ? "bg-primary-100" : ""') && /setTimeout\(\(\) => setFlashRow\(null\), \d{4}\)/.test(s), 'the button / the short highlight');
  const at = s.indexOf('onClick={goToNextProblem}');
  assert(s.indexOf('data-bulk-summary=""') < at && at < s.indexOf('data-bulk-filter=""'), 'not beside the filters');
}

// ---------------------------------------------------------------------------------------------------------------- A-10
function ruleScroll(over = {}) {
  const s = code(studioOf(over));
  const cls = (hook) => (new RegExp(`className="([^"]*)" ${hook}=""`).exec(s) || [])[1]?.split(' ') ?? [];
  for (const c of ['relative', 'overflow-auto', 'desk:min-h-0', 'desk:flex-1']) assert(cls('data-bulk-table').includes(c), `the list: ${c} is gone`);
  assert(/<thead className="sticky top-0 z-10 bg-surface /.test(s), 'the header row does not stay');
  assert(/rowsShown \? "desk:h-\[calc\(100dvh-7rem\)\] desk:overflow-hidden desk:pb-0"/.test(s), 'the page has no desktop height');
  for (const hook of ['data-bulk-summary', 'data-bulk-table']) assert(cls(hook).length > 3 && !cls(hook).some((c) => /^m[bty]?-/.test(c)), `${hook}: a gap above the header row`);
  const css = code(over[CSS] ?? read(CSS));
  assert(/@custom-variant desk \(@media \(min-width: 64rem\) and \(min-height: 620px\)\);/.test(css), 'desk = desktop width and 620 px of height');
  const from = s.indexOf('data-bulk-csv-bar=""');
  assert(!/(?<![\w-])lg:/.test(s.slice(from, s.indexOf('<StudioDrawer', from))), 'a low window keeps a fixed part');
  // 7rem = the top bar (h-16) + the padding above and below (py-6 twice); the fixture has the same boxes
  const layout = code(over[LAYOUT] ?? read(LAYOUT));
  const shell = code(over[SHELL] ?? read(SHELL));
  const boxes = (x) => [/<div data-admin-shell="" (?:data-palette="b" )?data-no-glass="" className="([^"]*)"/, /<div className="(relative flex min-h-0 [^"]*)"/, /<div id="admin-content" tabIndex=\{-1\} className="([^"]*)"/, /<div className="(mx-auto [^"]*)"/].map((r) => r.exec(x)?.[1]);
  assert(boxes(layout).every(Boolean), 'the admin layout changed: read it again');
  same(boxes(shell), boxes(layout), 'the fixture shell is not the admin shell');
  assert(/xl:py-6$/.test(boxes(layout)[2]) && /className="flex h-16 shrink-0 /.test(read('components/admin/admin-top-header.tsx')) && /<div className="flex h-16 shrink-0 /.test(shell), 'the 7rem of the page height no longer fit');
}

// ---------------------------------------------------------------------------------------------------------------- A-12
function ruleOptional(over = {}) {
  const load = loader(over);
  const { withRow } = load(EDIT);
  const { parseCSV } = load('lib/admin/csv-parser.ts');
  const { toCsv } = load(CHECK);
  // a paper's row: the new cells stay when the row is fixed, whatever the order of the columns
  const extra = { exam_date: '22 Oct 2026', shift: 'Shift 2', right_pct: '22.3%', time_sensitive: 'yes' };
  const paper = row({ ...extra, pyq_year: '2026', pyq_source: 'SSC CGL', explanation: '' });
  const fixed = parseCSV(withRow(toCsv(['shift', ...FIELDS, 'right_pct', 'exam_date', 'time_sensitive'], [row(extra), paper]), 1, { explanation: GOOD })).data;
  same([fixed[1].explanation, ...Object.keys(extra).map((k) => fixed[1][k]), fixed[0].shift], [GOOD, ...Object.values(extra), 'Shift 2'], 'the optional cells of a fixed row');
  // the five new problems, in the server's own words
  const P = SERVER('lib/questions/past-paper.ts');
  const says = [P.parseExamDate('10/11/2026').error, P.parseShift('7').error, P.parseRightPct('abc').error, P.parseTimeSensitive('maybe').error, /'(exam_date and shift need [^']*)'/.exec(read(CSVSTEP))[1]];
  assert(says.every(Boolean), 'the server no longer refuses these cells');
  const v = step3(over, says.map(() => row()), says.map((t) => `[GATE_1_SCHEMA] ${t}`));
  same(v.words, ['Wrong exam date', 'Wrong shift', 'Wrong % right', 'Wrong time-sensitive', 'No past paper'], 'the status labels');
  same(v.groups.map((g) => g.rows.length), [1, 1, 1, 1, 1], 'five causes');
  // IMPORTER-FIXPACK (F25): a cause of 1 to 3 rows names them
  assert(/^Row 1: a wrong exam date\b/.test(v.why.parts[0].text) && v.why.more === 2, `"Why": ${JSON.stringify(v.why.parts.map((p) => p.text))}`);
  // the editor: right_pct decides; a wrong word in the CSV's own difficulty must still be fixed
  const editor = (r) => html(React.createElement(load(EDITOR).RowEditor, { row: r, n: 2, draft: {}, onDraft: nothing, topics: [], topicId: null, topicOk: true, sectionName: '', busy: false, onSave: nothing }));
  const level = (h) => { const m = /<select id="bulk-fix-2-difficulty"([^>]*)>([\s\S]*?)<\/select>/.exec(h); return [/disabled=""/.test(m[1]), /<option value="([^"]*)" selected=""/.exec(m[2])?.[1], h.includes('set by % answered right')]; };
  same(level(editor(paper)), [true, 'hard', true], 'right_pct 22.3 over "easy"');
  same(level(editor(row())), [false, 'easy', false], 'a row without right_pct');
  same(level(editor(row({ right_pct: 'abc' }))), [false, 'easy', false], 'a wrong right_pct decides nothing');
  same(level(editor(row({ right_pct: '71', difficulty: 'simple' })))[0], false, 'a wrong difficulty word beside right_pct');
  // the page: that lane's details in this layout
  const s = code(studioOf(over));
  const detail = s.slice(s.indexOf('data-bulk-detail=""'), s.indexOf('{listedRows.length === 0'));
  assert(detail.includes('data-bulk-facts=""') && detail.indexOf('data-bulk-facts=""') < detail.indexOf('<RowEditor'), 'the open row has no past-paper details');
  assert(/<td className=\{`\$\{cell\} capitalize max-md:hidden`\}>\{rowDifficulty\(x\.r\)\}<\/td>/.test(s), 'the Difficulty column shows the CSV value');
  const at = s.indexOf('data-bulk-import-bar=""');
  const mark = s.indexOf('data-bulk-ai-mark=""');
  assert(at > 0 && mark > at && mark < s.indexOf('onClick={runImport}') && !/hidden/.test(s.slice(s.lastIndexOf('<label', mark), mark)), 'the AI switch is not in the import bar (or is hidden on a phone)');
  return '5 labels, 4 cells';
}

// ---------------------------------------------------------------------------------------------------------------- A-11
function ruleSafe(over = {}) {
  for (const f of [GROUPS, EDIT, FILTER, VIEW, EDITOR, START, STUDIO]) {
    const c = code(over[f] ?? read(f));
    assert(!/dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML|document\.write/.test(c), `${f}: HTML is written`);
    assert(!/process\.env/.test(c), `${f}: an env value`);
    if (f !== FILTER) assert(!/localStorage|sessionStorage|indexedDB/.test(c), `${f}: storage outside the filter module`);
    if (f !== STUDIO) assert(!/fetch\(|supabase|"use server"|\/actions"/.test(c), `${f}: reaches the server`);
  }
  const f = code(over[FILTER] ?? read(FILTER));
  same([(f.match(/localStorage\./g) || []).length, (f.match(/try \{/g) || []).length], [3, 3], 'every storage access in its own try / catch');
}

(async () => {
  console.log('STEP3-ALIGN · step 3 of the bulk importer, mockup v4 — offline gate');
  const go = (name, rule, list) =>
    test(name, async () => {
      const info = await rule();
      return `${info ? `${info}; ` : ''}${await controls(rule, list)} controls`;
    });
  await go('A-01 a follow-on message is never a second problem', ruleFollowOn, [
    ['Gate 1’s follow-on counts again', GROUPS, 'Skipped: (?:Gate \\d|earlier gate) failed', 'Skipped: earlier gate failed'],
    ['both count again', GROUPS, 'reasons.filter((r) => !FOLLOW_ON.test(r))', '[...reasons]'],
    ['a lonely one disappears', GROUPS, 'real.length > 0 || hasOtherCause ? real : [...reasons]', 'real'],
    ['any "Skipped" is dropped', GROUPS, 'Skipped: (?:Gate \\d|earlier gate) failed\\.?$/', 'Skipped/'],
    ['the status hides the second cause', VIEW, 'tags.length > 1 ?', 'tags.length > 9 ?'],
    ['the open row lists them', STUDIO, 'realReasons(x.check.reasons, !!x.marker).map(', 'x.check.reasons.map('],
  ]);
  await go('A-02 a row fixed in place: one row changes, ready only after the checks', ruleFix, [
    ['the row above is written', EDIT, 'i === index + 1 ? line : r', 'i === index ? line : r'],
    ['every row is written again', EDIT, 'if (known && records.length === data.length + 1) {', 'if (known && records.length === -1) {'],
    ['the new text is lost', EDIT, '{ ...data[index], ...patch }', '{ ...patch, ...data[index] }'],
    ['a missing column is dropped', EDIT, 'const known = Object.keys(patch).every((f) => fields.includes(f));', 'const known = true;'],
    ['any text counts as an explanation', CHECK, 'const status: RowStatus = other.length > 0 ? "problem"', 'const status: RowStatus = other.length > 0 && !/explanationMd must/.test(errorText) ? "problem"'],
    ['a free topic', EDITOR, '{topics.map((t) => (', '{[...topics, { id: "x", name: "Anything" }].map((t) => ('],
    ['a fifth answer', EDITOR, '["A", "B", "C", "D"] as const', '["A", "B", "C", "D", "E"] as const'],
    ['"Save row" without a change', EDITOR, 'disabled={busy || Object.keys(patch).length === 0}', 'disabled={busy}'],
    ['"Save row" during a check', EDITOR, 'disabled={busy || Object', 'disabled={Object'],
  ]);
  await go('A-03 "Save row" never reaches the database', ruleSave, [
    ['it imports', STUDIO, '    setCsvSource(next);\n', '    setCsvSource(next);\n    void runImport();\n'],
    ['no new check', STUDIO, '    setCopiedCsv("no");\n    setRecheckAfterPick(true);', '    setCopiedCsv("no");'],
    ['the old result counts', STUDIO, 'setLastChecks(sameView ? checks : null);\n      setChecks(null);', 'setLastChecks(sameView ? checks : null);'],
    ['a kept result is a check', STUDIO, 'const checked = checks !== null && ', 'const checked = (checks ?? lastChecks) !== null && '],
    ['the saved row keeps its old result', STUDIO, '(i === savedRow ? null : (lastChecks?.[i] ?? null))', '(lastChecks?.[i] ?? null)'],
    ['the check commits', STUDIO, ': await importBulkQuestionsAction(slice.map(checkRecord), "dry-run", csv)', ': await importBulkQuestionsAction(slice.map(checkRecord), "commit", csv)'], // IMPORTER-FIXPACK: + the CSV text (F8)
  ]);
  await go('A-04 "Copy fixed CSV" = the CSV held by the page', ruleCopy, [
    ['the links are copied, not the markers', STUDIO, 'writeText(csvSource)', 'writeText(csvText)'],
    ['a blocked copy says "Copied"', STUDIO, 'setCopiedCsv("blocked");', 'setCopiedCsv("yes");'],
    ['always there', STUDIO, '{fixedRows.size > 0 && (', '{fixedRows.size >= 0 && ('],
    ['a new paste is "fixed here"', STUDIO, '    setFixedRows(new Set()); // the box', '    // the box'],
  ]);
  await go('A-05 round filters with names; squared status label', ruleFilters, [
    ['no name', VIEW, 'aria-label={`${name} ${counts[k]}`}', ''],
    ['a name without its count', VIEW, 'aria-label={`${name} ${counts[k]}`}', 'aria-label={name}'],
    ['no tooltip', VIEW, '            title={name}\n', ''],
    ['"All" is an icon', VIEW, '["all", "All", null]', '["all", "All", Copy]'],
    ['the icons are swapped', VIEW, '["problems", "Problems", CircleAlert]', '["problems", "Problems", Copy]'],
    ['not round', VIEW, 'gap-1.5 rounded-full border px-4', 'gap-1.5 rounded-control border px-4'],
    ['a round status label', STUDIO, '<SquareTag tone={STATUS_TAG[x.check.status].tone}>', '<span className="rounded-full px-3">x</span><SquareTag tone={STATUS_TAG[x.check.status].tone}>'],
    ['square chips', STUDIO, 'rounded-full border border-line bg-surface px-4 py-1.5 font-medium text-fg">{sectionChip}', 'rounded-control border border-line bg-surface px-4 py-1.5 font-medium text-fg">{sectionChip}'],
  ]);
  await go('A-06 "Start over" asks first, in step 2 and step 3', ruleStartOver, [
    ['step 2 clears at once', SLOTS, '<StartOver onConfirm={onStartOver} className={studioQuietAction} />', '<button type="button" onClick={onStartOver} className={studioQuietAction}>Start over</button>'],
    ['step 3 clears at once', STUDIO, '                <StartOver onConfirm={startOver} className={studioQuietAction} />\n              </div>\n              <ul', '                <button type="button" onClick={startOver} className={studioQuietAction}>Start over</button>\n              </div>\n              <ul'],
    ['the first click clears', START, 'onClick={() => setAsking(true)}', 'onClick={() => onConfirm()}'],
    ['Keep clears', START, '        kept.current = true;\n', '        kept.current = true;\n        onConfirm();\n'],
    ['a browser dialog', START, '        setAsking(false);\n        onConfirm();', '        setAsking(false);\n        window.confirm("Sure?");\n        onConfirm();'],
    ['it does not mention the pictures', START, ' and the pictures you added are cleared', ' are cleared'],
  ]);
  await go('A-07 no Answer column; red line, no tint', ruleColumns, [
    ['the column is back', STUDIO, '"#", "Question", "Difficulty"', '"#", "Question", "Answer", "Difficulty"'],
    ['the cell is back', STUDIO, '<td className={`${cell} capitalize max-md:hidden`}>', '<td>{x.r.correct_answer}</td><td className={`${cell} capitalize max-md:hidden`}>'],
    ['the answer is not marked', VIEW, 'const on = o.key === right;', 'const on = false;'],
    ['a red row', STUDIO, '${flashRow === x.i ? "bg-primary-100" : ""}`', '${x.check?.status === "problem" ? "bg-danger-50" : ""}`'],
    ['no red line', STUDIO, '"shadow-[inset_3px_0_0_var(--color-danger-700)]"', '""'],
    ['no "Use"', STUDIO, '{x.suggestion.name} (suggested){" "}\n                                  <button', '{x.suggestion.name} (suggested){" "}\n                                  <button hidden'],
  ]);
  await go('A-08 the filter is remembered for the batch', ruleMemory, [
    ['for every batch', FILTER, 'b === batch && (', '('],
    ['any value is taken', FILTER, '(f === "problems" || f === "duplicates") ? f : "all"', '!!f ? (f as CheckFilter) : "all"'],
    ['a browser without storage hides rows', FILTER, '  } catch {\n    return "all";\n  }', '  } catch {\n    return "problems";\n  }'],
    ['the CSV is kept too', FILTER, 'JSON.stringify({ b: batch, f: filter })', 'JSON.stringify({ b: batch, f: filter, t: "Find the missing number." })'],
    ['not restored', STUDIO, '    setFilter(readFilter(batchOf(parseCSV(csvText).data)));\n    setOnly(null);', '    setFilter("all");\n    setOnly(null);'],
    ['a choice is not kept', STUDIO, '    keepFilter(batchOf(parsedRows), k);\n', ''],
    ['Start over keeps it', STUDIO, '    slots.reset();\n    forgetFilter();\n', '    slots.reset();\n'],
  ]);
  await go('A-09 "Next problem" in order, then from the first', ruleNext, [
    ['it stops at the last', STUDIO, '?? problemRows[0];', '?? problemRows[problemRows.length - 1];'],
    ['always the first', STUDIO, 'nextRow !== null && i > nextRow', 'nextRow !== null && i > 999'],
    ['it stays on the row', STUDIO, 'nextRow !== null && i > nextRow', 'nextRow !== null && i >= nextRow'],
    ['under the header', STUDIO, 'tr.offsetTop - (box.querySelector("thead")?.offsetHeight ?? 0)', 'tr.offsetTop'],
    ['ready rows too', STUDIO, 'listedRows.filter((x) => x.check?.status === "problem").map((x) => x.i)', 'listedRows.map((x) => x.i)'],
    ['no highlight', STUDIO, 'flashRow === x.i ? "bg-primary-100" : ""', 'flashRow === x.i ? "" : ""'],
  ]);
  await go('A-10 one scroller on a desktop, the page on a phone or in a low window', ruleScroll, [
    ['the page scrolls behind the list', STUDIO, 'className="relative overflow-auto ', 'className="overflow-auto '],
    ['the list does not scroll', STUDIO, 'desk:min-h-0 desk:flex-1" data-bulk-table', '" data-bulk-table'],
    ['the header scrolls away', STUDIO, '<thead className="sticky top-0 z-10 ', '<thead className="'],
    ['a low window is cut', CSS, ' and (min-height: 620px)', ''],
    ['a gap above the header', STUDIO, 'border-b border-line px-4 py-2.5 sm:px-5" data-bulk-summary', 'mb-4 border-b border-line px-4 py-2.5 sm:px-5" data-bulk-summary'],
    ['the fixture has another shell', SHELL, 'overflow-y-auto overscroll-contain p-4', 'overflow-hidden overscroll-contain p-4'],
    ['the admin shell changed', LAYOUT, 'xl:px-[30px] xl:py-6">', 'xl:px-[30px] xl:py-8">'],
  ]);
  await go('A-12 IMPORTER-POLISH-B in this layout', ruleOptional, [
    ['a fixed row loses its new cells', EDIT, '{ ...data[index], ...patch }', '{ ...data[index], exam_date: "", ...patch }'],
    ['no label for a wrong shift', GROUPS, '[/^shift /', '[/^never /'],
    ['the editor ignores right_pct', EDITOR, 'const locked = pctLevel !== null && ', 'const locked = false && '],
    ['a wrong difficulty cannot be fixed', EDITOR, 'pctLevel !== null && (level === "" || LEVELS.some((l) => l === level))', 'pctLevel !== null'],
    ['the CSV difficulty is shown', STUDIO, '<td className={`${cell} capitalize max-md:hidden`}>{rowDifficulty(x.r)}', '<td className={`${cell} capitalize max-md:hidden`}>{x.r.difficulty}'],
    ['no details in the open row', STUDIO, 'data-bulk-facts=""', ''],
    ['no AI switch on a phone', STUDIO, '<label className="flex min-h-9', '<label className="max-md:hidden flex min-h-9'],
  ]);
  await go('A-11 text only, no env value, storage only for the filter', ruleSafe, [
    ['HTML in the editor', EDITOR, '{length} characters', '<i dangerouslySetInnerHTML={{ __html: text }} />{length} characters'],
    ['an env value', FILTER, 'cl-bulk-step3-filter-1"', 'cl-bulk-step3-filter-1" + (process.env.X ?? "")'],
    ['drafts are stored', EDITOR, 'const patch = changedCells(row, draft);', 'const patch = changedCells(row, draft);\n  window.localStorage.setItem("x", text);'],
  ]);
  console.log(`\nSTEP3-ALIGN: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
