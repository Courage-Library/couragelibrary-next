/**
 * IMPORTER-STEP3-LAYOUT (mockup v2, decision #127: no problem banner; import bar texts by the owner, 16 Dec 2026) — step 3 of the bulk
 * importer: what it SHOWS. OFFLINE: no database, no network. The server's gates 1 / 2, the row classifier, the counts, the
 * button label and the CSV parser are the REAL ones; the parts of the page are rendered on the server, the page is read as source.
 *
 *   L-01 one problem on many rows is named once ("39 rows need an explanation  See them"), from the real gate 1's own message
 *   L-02 different problems = different groups; nothing is lost: every "To fix" row is in a group, an unknown message keeps its
 *        own words; a duplicate is never called a problem
 *   L-03 the import bar names each distinct problem with its OWN "See them" / "See it" link to exactly its rows, and says below
 *        what fixes it; at most 3, then "+n more"; also when a CSV error or an image marker blocks; there is no banner
 *   L-04 the import bar: "38 will import · 1 will be skipped: needs an explanation  See it"; "Import blocked: 39 rows need an
 *        explanation  See them"; at most 3 reasons, then "+n more"
 *   L-05 the button follows TODAY's rule (owner: no blocking rule changes): 38 ready + 1 bad = "Import 38 as drafts", on;
 *        0 ready, a CSV format error, an open image marker, no check or an old check = off. Its condition is run, not read
 *   L-06 the row: all 4 options, the right one marked ✓; new lines and [[u]] underlines; picture options; full text when open
 *   L-07 a CSV cell is text: <script>, <img onerror> and friends never become HTML, in any part of the page
 *   L-08 the layout: slim bars, the table takes the height that is left and scrolls inside, sticky header and import bar;
 *        a phone scrolls the page and finds the hidden columns in the open row; step bar and chips as before
 *   L-09 display only: no server call, no env value, no change of the checks; the made-up screens stay *.fixture files
 *
 * Every rule has negative controls: the same rule on a changed source must fail.
 * Run: node scripts/test_importer_step3_layout.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co';
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const LIB = 'lib/admin/check-groups.ts';
const CHECK = 'lib/admin/bulk-check.ts';
const VIEW = 'components/admin/questions/bulk-check-view.tsx';
const UNDER = 'components/questions/underline-text.tsx';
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
const opts = (A, B, C, D) => JSON.stringify({ A, B, C, D });
const GOOD = 'Each term adds 2 to the one before it, so the missing number is 14.';
const row = (patch = {}) => ({
  question_text: 'Find the missing number.', options: opts('12', '14', '16', '18'), options_type: 'text', correct_answer: 'B', difficulty: 'easy', topic: 'number-series', explanation: GOOD,
  category_id: '', pattern_section_id: '', section_name: 'Reasoning', question_image: '', pyq_year: '', pyq_source: '', is_active: 'true', language: 'english', ...patch,
});
const SERVER = loader();
/** a row through the REAL CSV → item step and gates 1 and 2, as the action words it */
function serverSays(r) {
  const item = SERVER(CSV).csvRowToItem(r, 1);
  const V = SERVER(GATES).QuestionValidationService;
  const g1 = { gate: 'G1', passed: true, errors: [], warnings: [] };
  const g2 = { gate: 'G2', passed: true, errors: [], warnings: [] };
  V.gate1Item(item, g1, { origin: 'CSV_IMPORT' });
  if (g1.errors.length === 0) V.gate2Item(item, g2);
  return [...g1.errors.map((e) => `[GATE_1_SCHEMA] ${e}`), ...g2.errors.map((e) => `[GATE_2_SECURITY] ${e}`)].join(' ');
}
const IN_BANK = '[GATE_5_ANTI_DUPLICATE] Exact duplicate of existing question version 0000c0de on this topic — already in exam: SSC CGL.';
const IN_CSV = '[GATE_5_ANTI_DUPLICATE] Exact duplicate of batch item "row-1".';
const NO_TOPIC = (t) => `Topic '${t}' not found — create it via curriculum/onboarding first.`;
/** rows + what the server says about each → the page's own path: classifier → facts → groups, counts, bar */
function view(over, rows, says, markers = {}) {
  const load = loader(over);
  const C = load(CHECK);
  const L = load(LIB);
  const checks = says.map((e, i) => (markers[i] ? { ...C.classifyRow(e), status: 'problem', reasons: [] } : C.classifyRow(e)));
  const facts = rows.map((r, i) => ({ index: i, status: checks[i].status, reasons: checks[i].reasons, marker: markers[i] ?? null, explanation: r.explanation ?? '' }));
  const groups = L.groupProblems(facts);
  const counts = C.countChecks(checks);
  return { load, C, L, facts, groups, problems: groups.filter((g) => g.kind === 'problem'), counts, note: L.importNote(counts, groups), label: C.importLabel(counts).button };
}
const many = (n, patch) => Array.from({ length: n }, (_, i) => row(typeof patch === 'function' ? patch(i) : patch));
const textOf = (html) => html.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const nothing = () => {};
const bar = (v) => renderToStaticMarkup(React.createElement(v.load(VIEW).ImportBarNote, { note: v.note, onSee: nothing, onMore: nothing }));
/** the links of the bar as a click finds them: [text of the problem, link, the rows the click shows] */
function links(v) {
  const seen = [];
  const tree = v.load(VIEW).ProblemLinks({ note: v.note, onSee: (g) => seen.push(g.rows), onMore: () => seen.push('more') });
  const out = [];
  const walk = (n, problem) => {
    if (Array.isArray(n)) return n.forEach((c) => walk(c, problem));
    if (!n || typeof n !== 'object') return;
    const key = n.props['data-bulk-problem'] ?? problem;
    if (n.type === 'button') {
      n.props.onClick();
      out.push([key ?? null, textOf(renderToStaticMarkup(n)), seen[seen.length - 1]]);
    } else walk(n.props.children, key);
  };
  walk(tree, undefined);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------- L-01
function ruleShared(over = {}) {
  const rows = many(39, { explanation: '' });
  const says = rows.map(serverSays);
  assert(/^\[GATE_1_SCHEMA\] explanationMd must be at least \d+ characters\.$/.test(says[0]), `the server's own message changed: ${says[0]}`);
  const min = /(\d+) characters/.exec(says[0])[1];
  const v = view(over, rows, says);
  same(v.problems.map((g) => [g.what, g.rows.length]), [['explanation missing', 39]], 'one shared problem');
  same(textOf(bar(v)), 'Import blocked: 39 rows need an explanation See them', 'the bar');
  same(links(v), [['explanation', 'See them', v.facts.map((f) => f.index)]], 'one link, to all 39 rows');
  same(v.note.fixes, [`Each explanation needs at least ${min} characters.`], 'what fixes it');
  // the cell decides between missing and too short; both together are still one problem
  const short = many(3, { explanation: 'Too short.' });
  same(view(over, short, short.map(serverSays)).problems.map((g) => g.what), ['explanation too short'], 'a short explanation');
  const both = [row({ explanation: '' }), row({ explanation: 'Too short.' }), row()];
  same(view(over, both, both.map(serverSays)).problems.map((g) => [g.what, g.rows]), [['explanation missing or too short', [0, 1]]], 'missing and short');
  return `needs at least ${min} characters`;
}

// ---------------------------------------------------------------------------------------------------------------- L-02
function ruleDistinct(over = {}) {
  const rows = [row({ explanation: '' }), row(), row({ correct_answer: 'E' }), row({ explanation: '', options: opts('a', 'a', 'b', 'c') }), row(), row(), row({ question_text: 'Is <b>this</b> right?' }), row()];
  const says = rows.map(serverSays);
  says[4] = NO_TOPIC('Word Power');
  says[5] = IN_BANK;
  says[7] = `[GATE_1_SCHEMA] A rule nobody has named yet 7. ${IN_CSV}`;
  const v = view(over, rows, says);
  const by = Object.fromEntries(v.groups.map((g) => [g.key, g.rows]));
  same(by.explanation, [0, 3], 'explanation');
  same(by.answer, [2], 'answer');
  same(by['option-twice'], [3], 'equal options');
  same(by.topic, [4], 'topic');
  same(by.html, [6], 'HTML');
  same(by['in-bank'], [5], 'duplicate of the bank');
  same(by['other:A rule nobody has named yet 7.'], [7], 'an unknown message keeps its words');
  assert(v.groups.find((g) => g.key.startsWith('other:')).what === 'A rule nobody has named yet 7.', 'an unknown message is reworded');
  assert(v.groups.filter((g) => g.kind === 'duplicate').map((g) => g.key).join() === 'in-bank' && !v.problems.some((g) => /in-/.test(g.key)), 'a duplicate is called a problem (or a problem row a duplicate)');
  // nothing is lost: every row that is not ready is in at least one group, no ready row is in any
  for (const f of v.facts) assert(v.groups.some((g) => g.rows.includes(f.index)) === (f.status !== 'ready'), `row ${f.index + 1} (${f.status}) is ${f.status === 'ready' ? 'in' : 'missing from'} the groups`);
  // the page's own CSV check and the image markers, beside the server
  const L = v.L;
  const f = (reasons, marker = null) => [{ index: 0, status: 'problem', reasons, marker, explanation: GOOD }];
  same(L.groupProblems(f(['Row 2: options is not valid JSON — check double-quote escaping', 'Row 2: question_text is empty'])).map((g) => g.key).sort(), ['options-read', 'question'], 'the CSV check');
  same(L.groupProblems(f([], { texts: ['x'], fix: 'picture' })).map((g) => g.what), ['picture missing'], 'an empty slot');
  same(L.groupProblems(f([], { texts: ['x'], fix: 'csv' })).map((g) => g.what), ['image marker is wrong'], 'a wrong marker');
  same(L.groupProblems(f([])).length, 1, 'a refused row without a message still has a line');
  same(L.groupProblems(many(3).map((_, i) => ({ index: i, status: 'problem', reasons: [`[GATE_2_SECURITY] new rule ${i % 2}`], marker: null, explanation: GOOD }))).map((g) => g.rows), [[0, 2], [1]], 'unknown messages are grouped only when they are the same');
  return `${v.groups.length} groups`;
}

// ---------------------------------------------------------------------------------------------------------------- L-03
function ruleLinks(over = {}) {
  const rows = many(12, (i) => ({ explanation: i < 4 ? '' : GOOD, correct_answer: i === 5 || i === 6 ? 'E' : 'B', difficulty: i === 8 ? 'huge' : 'easy', question_text: i === 9 ? '' : 'Find it.' }));
  const says = rows.map(serverSays);
  says[10] = NO_TOPIC('Word Power');
  const v = view(over, rows, says);
  assert(v.groups.length === 5, `5 different problems expected: ${v.groups.map((g) => g.key)}`);
  same(textOf(bar(v)), '3 will import · 9 will be skipped: 4 need an explanation See them · 2 need an answer A to D See them · 1 needs a difficulty See it +2 more', 'the bar');
  same(links(v), [['explanation', 'See them', [0, 1, 2, 3]], ['answer', 'See them', [5, 6]], ['difficulty', 'See it', [8]], [null, '+2 more', 'more']], 'each problem has its own link to its own rows');
  same(v.note.fixes, ['Each explanation needs at least 40 characters.', 'The answer must be A, B, C or D.', 'The difficulty must be easy, medium or hard.'], 'what fixes each');
  assert((bar(v).match(/<button[^>]*class="[^"]*\bunderline\b[^"]*"/g) || []).length === 4 && !/rounded-full|adm-btn|bg-/.test(bar(v)), 'a See link is not plain underlined text');
  const other = view(over, [row(), row()], ['[GATE_1_SCHEMA] A rule nobody has named yet.', '']);
  same([links(other)[0][2], other.note.fixes], [[0], ['A rule nobody has named yet.']], 'an unknown problem is said in its own words');
  const twoTopics = view(over, [row(), row()], [NO_TOPIC('a'), "Topic 'b' is ambiguous."]);
  same(twoTopics.note.fixes, ['Open the row and pick its topic.'], 'the same advice once');
  // the page: no banner; the links also under the two other blocked sentences; a missing column is said in words
  const s = code(over[STUDIO] ?? read(STUDIO));
  const c = code(over[VIEW] ?? read(VIEW));
  const step = s.slice(s.indexOf('data-bulk-check=""'), s.indexOf('<StudioDrawer', s.indexOf('data-bulk-check=""')));
  const top = step.slice(0, step.indexOf('data-bulk-table=""'));
  assert(top.length > 500 && !/Banner|data-bulk-problems|bg-danger|Show these rows|groups\.map|group\.what/.test(top) && !/Banner|role="alert"|bg-danger/.test(c), 'a problem banner above the rows');
  const foot = step.slice(step.indexOf('data-bulk-import-bar=""'));
  assert(/then check it again\.\{seeLinks\}<\/span>/.test(foot) && /: slots\.blocked\}\{seeLinks\}<\/span>/.test(foot), 'a blocked CSV does not name its problems');
  assert(/const blockedNote = groups\.length > 0 \? importNote\(\{ ready: 0, skipped: counts\.skipped \}, groups\) : null;/.test(s) && /<ProblemLinks note=\{blockedNote\} onSee=\{showGroup\} onMore=\{showRest\} \/>/.test(s), 'the links of the blocked sentences');
  assert(/<span data-bulk-fixes="">\{\[\.\.\.csvErrors, \.\.\.\(barNote\?\.fixes \?\? \[\]\)\]\.join\(" "\)\} <\/span>/.test(foot), 'the second line does not say what fixes it');
  assert(/const csvErrors = validationMessages\.filter\(\(m\) => m\.type === "error" && !\/\^Row \\d\+: \/\.test\(m\.text\)\)\.map\(/.test(s), 'a missing column is not said');
}

// ---------------------------------------------------------------------------------------------------------------- L-04
function ruleBar(over = {}) {
  const one = many(39, (i) => ({ explanation: i === 4 ? '' : GOOD }));
  const a = view(over, one, one.map(serverSays));
  same(textOf(bar(a)), '38 will import · 1 will be skipped: needs an explanation See it', '38 ready, 1 bad');
  assert(/data-bulk-import-note="ready"/.test(bar(a)), '38 ready is shown as blocked');
  const all = many(39, { explanation: '' });
  const b = view(over, all, all.map(serverSays));
  same(textOf(bar(b)), 'Import blocked: 39 rows need an explanation See them', '0 ready');
  assert(/data-bulk-import-note="blocked"/.test(bar(b)), '0 ready is not shown as blocked');
  const two = view(over, many(5), [IN_BANK, NO_TOPIC('x'), NO_TOPIC('y'), '', '']);
  same(textOf(bar(two)), '2 will import · 3 will be skipped: 2 need a topic from the list See them · 1 is already in the bank See it', 'two reasons');
  const rows = many(12, (i) => ({ explanation: i < 4 ? '' : GOOD, correct_answer: i === 5 || i === 6 ? 'E' : 'B', difficulty: i === 8 ? 'huge' : 'easy', question_text: i === 9 ? '' : 'Find it.' }));
  const c = view(over, rows, rows.map(serverSays));
  same([c.note.parts.length, c.note.more], [3, 1], 'at most 3 reasons, then +n more');
  assert(textOf(bar(c)).endsWith('+1 more'), `+n more: ${textOf(bar(c))}`);
  same(textOf(bar(view(over, many(3), ['', '', '']))), '3 will import', 'all ready');
  same(view(over, [], []).note, null, 'no rows');
  const s = code(over[STUDIO] ?? read(STUDIO));
  assert(/const barNote = importNote\(counts, groups\);/.test(s) && /checked && barNote && <ImportBarNote note=\{barNote\}/.test(s), 'the page does not show the sentence of its own counts');
}

// ---------------------------------------------------------------------------------------------------------------- L-05
function ruleButton(over = {}) {
  const s = code(over[STUDIO] ?? read(STUDIO));
  const tag = /<button type="button" onClick=\{runImport\} disabled=\{([^}]*)\}[^>]*data-bulk-import-button="">\s*\{isImporting \? "Importing…" : importText\.button\}/.exec(s);
  assert(tag, 'the import button');
  const off = (st) => !!new Function(...Object.keys(st), `return (${tag[1]});`)(...Object.values(st));
  const state = (counts, patch = {}) => ({ isImporting: false, checked: true, slots: { blocked: null }, counts, validationErrorsCount: 0, ...patch });
  const one = many(39, (i) => ({ explanation: i === 4 ? '' : GOOD }));
  const a = view(over, one, one.map(serverSays));
  same([a.label, off(state(a.counts))], ['Import 38 as drafts', false], '38 ready + 1 bad');
  const all = many(39, { explanation: '' });
  const b = view(over, all, all.map(serverSays));
  same([b.label, off(state(b.counts))], ['Import 0 as drafts', true], '0 ready');
  const dup = view(over, many(2), [IN_BANK, IN_CSV]);
  same(off(state(dup.counts)), true, 'duplicates only');
  same(off(state(a.counts, { validationErrorsCount: 1 })), true, 'a CSV format error in 1 of 39 rows');
  same(off(state(a.counts, { validationErrorsCount: null })), true, 'no CSV check');
  same(off(state(a.counts, { slots: { blocked: 'Import is blocked: 1 empty slot' } })), true, 'an open image marker');
  same(off(state(a.counts, { checked: false })), true, 'no server check, or an old one');
  same(off(state(a.counts, { isImporting: true })), true, 'importing');
  assert(/const importText = importLabel\(counts\);/.test(s) && /const counts = useMemo\(\(\) => countChecks\(rowsView\.map\(\(x\) => x\.check\)\), \[rowsView\]\);/.test(s), 'the label does not count the checks');
  // the other two blocked texts are today's, not softened
  for (const t of ['Fix the CSV problems first (Edit CSV), then check it again.', 'Import is blocked: ${markerRows} row${markerRows === 1 ? " has" : "s have"} image markers to fix', 'Nothing is imported until every marker is fixed.', 'Only an admin can import; staff can prepare and check.']) assert(s.includes(t), `text missing: ${t}`);
}

// ---------------------------------------------------------------------------------------------------------------- L-06
function ruleRow(over = {}) {
  const V = loader(over)(VIEW);
  const cell = (r, open = false) => renderToStaticMarkup(React.createElement(V.QuestionCell, { row: r, open }));
  const h = cell(row({ correct_answer: ' c ', question_text: 'Choose the synonym.\nThe trust is [[u]]implicit[[/u]] here.', options: opts('Stated', '[[u]]Hidden[[/u]]', 'Unspoken', 'Confusing') }));
  same([...h.matchAll(/data-option="([A-D])"/g)].map((m) => m[1]), ['A', 'B', 'C', 'D'], 'all 4 options');
  const right = [...h.matchAll(/<span class="([^"]*)" data-option="([A-D])" data-right="">([\s\S]*?)<\/svg>/g)];
  same(right.map((m) => m[2]), ['C'], 'the marked option');
  assert(/text-success-800/.test(right[0][1]) && h.includes('(correct answer)') && (h.match(/<svg/g) || []).length === 1, 'the right option is not green with ✓ (and said to a screen reader)');
  assert(/<u [^>]*>implicit<\/u>/.test(h) && /<u [^>]*>Hidden<\/u>/.test(h) && !/\[\[\/?u\]\]/.test(h.replace(/title="[^"]*"/, '')), 'the underline marks');
  assert(/whitespace-pre-line/.test(h) && /Choose the synonym\.\nThe trust/.test(h) && /line-clamp-2/.test(h), 'new lines, 2 lines at most');
  const o = cell(row({ options: opts('x'.repeat(200), '2', '3', '4') }), true);
  assert(!/line-clamp|truncate/.test(o) && o.includes('x'.repeat(200)), 'the open row is cut');
  const closed = cell(row({ options: opts('x'.repeat(200), '2', '3', '4') }));
  assert(/truncate/.test(closed), 'a long option hides the others');
  // pictures: said in words (the thumbnails below are IMAGE-SLOTS'), read as the student preview reads them
  const link = `https://projectref.supabase.co/storage/v1/object/public/question-images/questions/${'a'.repeat(64)}.webp`;
  const p = textOf(cell(row({ options_type: 'image', options: opts(link, link, link, '[IMAGE R-Q2-D]') })));
  assert(p.includes('A picture') && p.includes('D no picture yet') && !p.includes('supabase'), `picture options: ${p}`);
  assert(textOf(cell(row({ options_type: 'mixed', options: JSON.stringify({ A: { text: 'One', image: link }, B: 'Two', C: '', D: '4' }) }))).includes('A One + picture B Two (correct answer) C (empty) D 4'), 'mixed options');
  assert(textOf(cell(row({ options: 'not json' }))).includes('The options could not be read.'), 'unreadable options');
  assert(textOf(cell(row({ correct_answer: 'E' }))).includes('(correct answer)') === false, 'a wrong answer letter marks an option');
  const U = loader(over)(UNDER);
  same(U.underlineParts('a [[u]]b[[/u]] c [[u]]d'), [{ text: 'a ', u: false }, { text: 'b', u: true }, { text: ' c [[u]]d', u: false }], 'a mark without its pair stays as typed');
  same(textOf(renderToStaticMarkup(React.createElement(V.UnderlineNote, { text: 'a [[u]]b[[/u]] [[u]]c[[/u]]' }))), 'Underlined: b , c — check it against the paper.', 'the note');
  same(renderToStaticMarkup(React.createElement(V.UnderlineNote, { text: 'plain' })), '', 'a note without an underline');
  const s = code(over[STUDIO] ?? read(STUDIO));
  assert(/<QuestionCell row=\{x\.r\} open=\{open\} \/>\s*<RowPictures row=\{x\.r\} /.test(s) && /<UnderlineNote text=\{x\.r\.question_text \?\? ""\} \/>/.test(s), 'the page does not use the row parts');
  assert(/\{x\.check\.reasons\.map\(\(m, k\) => \(\s*<li key=\{k\}>\{rowReason\(m\)\}<\/li>/.test(s), 'the open row does not list every reason');
}

// ---------------------------------------------------------------------------------------------------------------- L-07
function ruleText(over = {}) {
  const evil = ['<script>window.x = 1</script>', '<img src=x onerror=alert(1)>', '[[u]]<svg onload=alert(1)>[[/u]]', '"><iframe src="javascript:alert(1)"></iframe>', '</span><b>bold</b>'];
  const V = loader(over)(VIEW);
  const allowed = new Set(['span', 'svg', 'path', 'u', 'div', 'ul', 'li', 'strong', 'button', 'p']);
  const clean = (h, what) => {
    for (const m of h.matchAll(/<\/?([a-zA-Z][\w-]*)([^>]*)>/g)) assert(allowed.has(m[1]) && !/\son\w+=/.test(m[2].replace(/"[^"]*"/g, '""')), `${what}: <${m[1]}> came out of a CSV cell`);
    assert(!/<svg[^>]*onload/.test(h), `${what}: an <svg> of the CSV`);
  };
  for (const e of evil) {
    for (const open of [false, true]) {
      const h = renderToStaticMarkup(React.createElement(V.QuestionCell, { row: row({ question_text: e, options: opts(e, e, e, e), correct_answer: e }), open }));
      clean(h, 'the row');
      assert(h.includes('&lt;'), `the row hides the text: ${e}`);
    }
    const v = view(over, [row()], [NO_TOPIC(e)]);
    clean(bar(v), 'the import bar');
    const other = view(over, [row()], [`[GATE_1_SCHEMA] new rule ${e}`]);
    clean(bar(other), 'the import bar, an unknown message');
    clean(renderToStaticMarkup(React.createElement(V.UnderlineNote, { text: `[[u]]${e.replace(/\[\[\/?u\]\]/g, '')}[[/u]]` })), 'the underline note');
  }
  for (const f of [VIEW, UNDER, STUDIO]) assert(!/dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML|document\.write/.test(code(over[f] ?? read(f))), `${f}: HTML is written`);
  return `${evil.length} hostile cells`;
}

// ---------------------------------------------------------------------------------------------------------------- L-08
function ruleLayout(over = {}) {
  const s = code(over[STUDIO] ?? read(STUDIO));
  const a = s.indexOf('data-bulk-check=""');
  const b = s.indexOf('<StudioDrawer', a);
  assert(a > 0 && b > a, 'the checked view');
  const step = s.slice(a, b);
  const cls = (hook) => (new RegExp(`className="([^"]*)" ${hook}=""`).exec(s) || [])[1]?.split(' ') ?? [];
  const has = (hook, ...want) => want.forEach((w) => assert(cls(hook).includes(w), `${hook}: ${w} is gone`));
  has('data-bulk-check', 'flex', 'flex-col', 'lg:min-h-0', 'lg:flex-1');
  has('data-bulk-table', 'overflow-auto', 'lg:min-h-0', 'lg:flex-1');
  has('data-bulk-csv-bar', 'flex-none');
  has('data-bulk-import-bar', 'flex-none', 'max-lg:sticky', 'max-lg:bottom-0');
  assert(!cls('data-bulk-table').some((c) => /^(h-|max-h-|min-h-)/.test(c)), 'the table has a fixed height');
  const order = ['data-bulk-csv-bar', 'data-bulk-warnings', 'data-bulk-filter', 'data-bulk-table', 'data-bulk-import-bar'].map((x) => step.indexOf(x));
  assert(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1])), `the order of the parts: ${order}`);
  assert(/<thead className="sticky top-0 /.test(step), 'the table header does not stay');
  assert((step.match(/<StudioPanel\b/g) || []).length === 0, 'a second card takes height from the rows');
  // a phone: 3 columns hidden, shown again in the open row
  assert((step.match(/<td className="[^"]*max-md:hidden">/g) || []).length === 3, 'Difficulty / Topic / Subtopic on a phone');
  const detail = step.slice(step.indexOf('data-bulk-detail=""'), step.indexOf('{listedRows.length === 0'));
  for (const t of ['>Difficulty<', '>Topic<', '>Subtopic<', 'data-bulk-pick=""', 'data-bulk-subtopic=""', 'Suggested: {x.suggestion.name}']) assert(detail.includes(t), `the open row has no ${t}`);
  assert(/aria-expanded=\{open\} aria-label=\{`Row \$\{x\.i \+ 1\}: /.test(step), 'the keyboard cannot open a row');
  // every row of the filter is listed; "See them" narrows to that problem only
  assert(/const listedRows = onlyGroup \? shownRows\.filter\(\(x\) => onlyGroup\.rows\.includes\(x\.i\)\) : shownRows;/.test(s) && /\{listedRows\.map\(\(x\) => \{/.test(step) && !/listedRows\.slice|shownRows\.slice/.test(s), 'rows are left out');
  assert(/setFilter\(g\.kind === "duplicate" \? "duplicates" : "problems"\);\s*setOnly\(g\.key\);/.test(s), '"See them" does not set the Problems filter');
  // step bar and chips: as before
  assert(/role="tablist"[\s\S]{0,200}border-b border-line/.test(s) && /border-b-2 px-1 text-\[14px\] font-semibold \$\{activeTab === key \? "border-primary-700 text-primary-800"/.test(s), 'the step bar');
  assert(/className=\{`\$\{chipClass\(filter === k\)\} lg:min-h-9`\}/.test(step), 'the chips');
}

// ---------------------------------------------------------------------------------------------------------------- L-09
function ruleDisplay(over = {}) {
  for (const f of [LIB, VIEW, UNDER]) {
    const c = code(over[f] ?? read(f));
    assert(!/process\.env|fetch\(|actions"|supabase|"use server"|localStorage|XMLHttpRequest|sendBeacon/.test(c), `${f}: more than display`);
  }
  const s = code(over[STUDIO] ?? read(STUDIO));
  assert(!/process\.env/.test(s), 'the page reads an env value');
  // the facts are the checks' own words: nothing is filtered or changed before it is named
  assert(/const facts = useMemo<RowFacts\[\]>\(\(\) => rowsView\.map\(\(x\) => \(\{ index: x\.i, status: x\.check\?\.status \?\? null, reasons: x\.check\?\.reasons \?\? \[\], marker: x\.marker, explanation: x\.r\.explanation \?\? "" \}\)\), \[rowsView\]\);/.test(s), 'the groups read other facts than the checks');
  const call = s.slice(s.indexOf('async function runImport()'), s.indexOf('await handleImportToDatabase();'));
  assert(call && !/groups|barNote|problemsOf|onlyGroup|listedRows|filter/.test(call), 'the import depends on what is shown');
  const page = code(over['app/(site)/admin/questions/add/bulk/page.tsx'] ?? read('app/(site)/admin/questions/add/bulk/page.tsx'));
  assert(!/preload|fixture/i.test(page), 'the real page passes made-up data');
  const dir = path.join(ROOT, 'app/(questions-fixture)');
  const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
  assert(files.length >= 3 && files.every((f) => f.endsWith('.fixture.tsx')), `a fixture screen that is not *.fixture.tsx: ${files}`);
  const fx = over['app/(questions-fixture)/dev/questions-fixture/page.fixture.tsx'] ?? read('app/(questions-fixture)/dev/questions-fixture/page.fixture.tsx');
  assert(/"bulk8", "bulk9", "bulk10"/.test(fx) && /if \(process\.env\.VERCEL_ENV === "production" \|\| process\.env\.EXAM_UX_FIXTURE !== "1"\) notFound\(\);/.test(fx), 'the fixture screens are not a 404 outside a fixture build');
}

(async () => {
  console.log('IMPORTER-STEP3-LAYOUT · step 3 of the bulk importer, what it shows — offline gate');
  const go = (name, rule, list) =>
    test(name, async () => {
      const info = await rule();
      return `${info ? `${info}; ` : ''}${await controls(rule, list)} controls`;
    });
  await go('L-01 one problem on many rows is named once', ruleShared, [
    ['one group per row', LIB, 'const g = groups.get(p.key);', 'const g = groups.get(p.key + r.index);'],
    ['missing is called too short', LIB, 'empty === ex.rows.length ? "empty"', 'empty === ex.rows.length ? "short"'],
    ['the number is invented', LIB, '`Each explanation needs at least ${min} characters.`', '`Each explanation needs at least 20 characters.`'],
    ['missing and short are mixed up', LIB, 'empty === 0 ? "short" : "both"', 'empty === 0 ? "short" : "empty"'],
  ]);
  await go('L-02 different problems stay apart, none is lost', ruleDistinct, [
    ['all problems in one group', LIB, 'if (m) return { kind: "problem", ...to(m, facts) };', 'if (m) return { kind: "problem", ...to(m, facts), key: "explanation" };'],
    ['only the first problem of a row', LIB, 'if (!out.some((x) => x.key === p.key)) out.push(p);', 'if (out.length === 0) out.push(p);'],
    ['an unknown message is dropped', LIB, 'return { key: `other:${text}`, kind: "problem"', 'return { key: `other:${text}`, kind: "duplicate"'],
    ['unknown messages are merged', LIB, 'key: `other:${text}`', 'key: "other:"'],
    ['a duplicate is a problem', LIB, '"is already in the bank", "are already in the bank"), kind: "duplicate" }', '"is already in the bank", "are already in the bank") }'],
    ['a refused row without words is lost', LIB, 'real.length > 0 ? real : [nameProblem("The server did not accept this row.", f)]', 'real'],
    ['markers are ignored', LIB, 'if (f.marker) {', 'if (f.marker && f.reasons.length > 99) {'],
  ]);
  await go('L-03 the import bar names each distinct problem with its own See link; no banner', ruleLinks, [
    ['only the first problem is named', LIB, 'groups.slice(0, MAX_LINES).map((g) => {', 'groups.slice(0, 1).map((g) => {'],
    ['the problems share one link', VIEW, '<button type="button" onClick={() => onSee(p.group)} className={seeLink} aria-label={`${p.link}: ${p.group.what}`}>\n            {p.link}\n          </button>', '{i === 0 && <button type="button" onClick={() => onSee(p.group)} className={seeLink}>{p.link}</button>}'],
    ['every link shows the first problem', VIEW, 'onClick={() => onSee(p.group)}', 'onClick={() => onSee(note.parts[0].group)}'],
    ['the rest is not said', VIEW, '{note.more > 0 && (', '{note.more > 99 && ('],
    ['the rarest problem first', LIB, 'b.rows.length - a.rows.length', 'a.rows.length - b.rows.length'],
    ['what fixes it is not said', LIB, 'flatMap((g) => (g.fix ? [g.fix] : []))', 'flatMap(() => [])'],
    ['the page drops the second line', STUDIO, '[...csvErrors, ...(barNote?.fixes ?? [])]', '[...csvErrors]'],
    ['a missing column is hidden', STUDIO, '[...csvErrors, ...(barNote?.fixes ?? [])]', '[...(barNote?.fixes ?? [])]'],
    ['an image marker hides the other problems', STUDIO, ': slots.blocked}{seeLinks}</span>', ': slots.blocked}</span>'],
    ['the link is a button', VIEW, 'text-link underline underline-offset-[3px]', 'text-link bg-primary-50'],
    ['the banner is back', STUDIO, 'data-bulk-warnings="">', 'data-bulk-warnings=""><span className="bg-danger-50">{groups.map((g) => g.what)}</span>'],
  ]);
  await go('L-04 the import bar’s two sentences', ruleBar, [
    ['some ready is called blocked', LIB, 'const blocked = ready === 0;', 'const blocked = skipped > 0;'],
    ['none ready is not called blocked', LIB, 'const blocked = ready === 0;', 'const blocked = false;'],
    ['skipped rows are not said', LIB, '`${ready} will import · ${skipped} will be skipped:`', '`${ready} will import`'],
    ['the reason is not said', LIB, 'groups.slice(0, MAX_LINES).map((g) => {', 'groups.slice(0, 0).map((g) => {'],
    ['no limit', LIB, 'more: Math.max(0, groups.length - MAX_LINES)', 'more: 0'],
    ['no link', VIEW, '            {p.link}\n          </button>', '            {""}\n          </button>'],
    ['the page shows it for an old check', STUDIO, 'checked && barNote && <ImportBarNote', 'barNote && <ImportBarNote'],
  ]);
  await go('L-05 the button: today’s rule, run on each state', ruleButton, [
    ['one bad row blocks the 38', STUDIO, 'counts.ready === 0 || validationErrorsCount', 'counts.problem > 0 || validationErrorsCount'],
    ['0 ready imports', STUDIO, 'counts.ready === 0 || validationErrorsCount', 'validationErrorsCount'],
    ['a CSV format error imports', STUDIO, ' || validationErrorsCount !== 0} className', '} className'],
    ['an open marker imports', STUDIO, 'slots.blocked !== null || ', ''],
    ['an unchecked CSV imports', STUDIO, 'isImporting || !checked || ', 'isImporting || '],
    ['the button counts the skipped row', CHECK, 'button: `Import ${c.ready} as drafts`', 'button: `Import ${c.ready + c.skipped} as drafts`'],
    ['a blocked text is softened', STUDIO, 'Fix the CSV problems first (Edit CSV), then check it again.', 'You may want to look at the CSV.'],
  ]);
  await go('L-06 the row: options with ✓, underline, pictures, open = everything', ruleRow, [
    ['the answer is not marked', VIEW, 'const on = o.key === right;', 'const on = o.key === right && open;'],
    ['always A', VIEW, 'const on = o.key === right;', 'const on = o.key === "A";'],
    ['option D is missing', VIEW, '["A", "B", "C", "D"].map((key) => {', '["A", "B", "C"].map((key) => {'],
    ['the marks stay as text', VIEW, '<UnderlineText text={row.question_text ?? ""} />', '{row.question_text}'],
    ['new lines are lost', VIEW, '`whitespace-pre-line break-words leading', '`break-words leading'],
    ['a broken mark underlines the rest', UNDER, 'if (j === undefined) continue;', 'if (j === undefined) { plain(at, marks[i].at); out.push({ text: text.slice(marks[i].end), u: true }); return out; }'],
    ['the open row is still cut', VIEW, '${open ? "block" : "line-clamp-2"}', 'line-clamp-2'],
    ['an empty slot is called a picture', VIEW, 'o.waiting ? "no picture yet" : "picture"', '"picture"'],
    ['the thumbnails are gone', STUDIO, '<RowPictures row={x.r}', '<RowPictures row={{}}'],
    ['only the first reason', STUDIO, '{x.check.reasons.map((m, k) => (', '{x.check.reasons.slice(0, 1).map((m, k) => ('],
  ]);
  await go('L-07 a CSV cell is never HTML', ruleText, [
    ['the question as HTML', VIEW, '<UnderlineText text={row.question_text ?? ""} />', '<b dangerouslySetInnerHTML={{ __html: row.question_text ?? "" }} />'],
    ['the underlined word as HTML', UNDER, '            {p.text}\n          </u>', '            <i dangerouslySetInnerHTML={{ __html: p.text }} />\n          </u>'],
    ['the message as HTML', VIEW, '</span>} {p.text}{" "}', '</span>} <i dangerouslySetInnerHTML={{ __html: p.group.what }} />{" "}'],
    ['the page writes HTML', STUDIO, '<CodeText text={t} /></li>', '<i dangerouslySetInnerHTML={{ __html: t }} /></li>'],
  ]);
  await go('L-08 the rows take the height that is left; phone; step bar and chips', ruleLayout, [
    ['a fixed table height', STUDIO, 'lg:min-h-0 lg:flex-1" data-bulk-table', 'h-40 lg:min-h-0 lg:flex-1" data-bulk-table'],
    ['the card does not grow', STUDIO, 'lg:-mt-3 lg:min-h-0 lg:flex-1" data-bulk-check', 'lg:-mt-3" data-bulk-check'],
    ['the header scrolls away', STUDIO, '<thead className="sticky top-0 ', '<thead className="'],
    ['the phone’s import bar scrolls away', STUDIO, 'max-lg:sticky max-lg:bottom-0 ', ''],
    ['the phone loses the difficulty', STUDIO, '>Difficulty</span>', '>Level</span>'],
    ['rows are cut', STUDIO, '{listedRows.map((x) => {', '{listedRows.slice(0, 20).map((x) => {'],
    ['another filter', STUDIO, '"duplicates" : "problems");\n    setOnly', '"duplicates" : "all");\n    setOnly'],
    ['another chip', STUDIO, '`${chipClass(filter === k)} lg:min-h-9`', '"rounded-full px-3"'],
    ['no underline in the step bar', STUDIO, 'border-b-2 px-1 text-[14px]', 'px-1 text-[14px]'],
  ]);
  await go('L-09 display only; fixtures stay fixtures', ruleDisplay, [
    ['the naming reads an env value', LIB, 'export const MAX_LINES = 3;', 'export const MAX_LINES = Number(process.env.MAX_LINES ?? 3);'],
    ['a reason is dropped before it is named', STUDIO, 'reasons: x.check?.reasons ?? [], marker', 'reasons: (x.check?.reasons ?? []).slice(0, 1), marker'],
    ['the filter decides what is imported', STUDIO, 'if (slots.blocked || !checkIsCurrent || hasLeftoverMarker(parsedRows)) return;', 'if (slots.blocked || !checkIsCurrent || hasLeftoverMarker(parsedRows) || listedRows.length === 0) return;'],
    ['the real page passes made-up data', 'app/(site)/admin/questions/add/bulk/page.tsx', '<AdminBulkImportStudio ', '<AdminBulkImportStudio preload={{ tab: "csv" }} '],
    ['the fixture answers in production', 'app/(questions-fixture)/dev/questions-fixture/page.fixture.tsx', 'process.env.VERCEL_ENV === "production" || ', ''],
  ]);
  console.log(`\nIMPORTER-STEP3-LAYOUT: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
