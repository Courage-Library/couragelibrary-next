#!/usr/bin/env node
/**
 * IMPORTER-MESSAGES (owner, 26 Dec) — the words of step 3 of the bulk importer (Check & import). Wording only: the checks, the
 * counts, the import (DRAFT, admin-only commit) and the server are unchanged; this gate reads the server's REAL messages.
 *   M-01 rows to fix and look-alikes never read as the same rows: the look-alike line names its rows and links to them (All);
 *        a look-alike is never counted as a duplicate; the bar's duplicates are the rows the Duplicates filter shows
 *   M-02 each cause is said once: "Rows 18 and 20: question text is longer than 2,000 characters." (no "(stem exceeds …)")
 *   M-03 every reason the server and the CSV step can send has a short plain tag ("Too long", never "Other problem")
 *   M-04 no code words in what step 3 shows (stem, explanationMd, pyq.…, correctKey, clientRef, gate numbers, field_names)
 *   M-05 the bar says the outcome once, each skipped row counted once: "43 will import · 2 skipped (too long) See them"
 *   M-06 a too-long question with a passage (cloze / comprehension) gets the passage-groups note, a plain one does not
 * Every rule has negative controls: the same rule on a changed source must fail.
 * Run: node scripts/test_importer_messages.cjs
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
  return { load, C, L, facts, groups, why: L.whyNote(rows.length, groups), problems: groups.filter((g) => g.kind === 'problem'), counts, note: L.importNote(counts, groups), label: C.importLabel(counts).button };
}
const many = (n, patch) => Array.from({ length: n }, (_, i) => row(typeof patch === 'function' ? patch(i) : patch));
const textOf = (html) => html.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const nothing = () => {};
const whyLine = (v) => renderToStaticMarkup(React.createElement(v.load(VIEW).WhyLine, { note: v.why, onShow: nothing, onMore: nothing }));
const bar = (v) => renderToStaticMarkup(React.createElement(v.load(VIEW).ImportBarNote, { note: v.note, onSee: nothing, onMore: nothing }));
/** the links of the bar (or of the "Why" line) as a click finds them: [the problem, link, the rows the click shows] */
function links(v, where = 'bar') {
  const seen = [];
  const on = (g) => seen.push(g.rows);
  const more = () => seen.push('more');
  const tree = where === 'why' ? v.load(VIEW).WhyLine({ note: v.why, onShow: on, onMore: more }) : v.load(VIEW).ProblemLinks({ note: v.note, onSee: on, onMore: more });
  const out = [];
  const walk = (n, problem) => {
    if (Array.isArray(n)) return n.forEach((c) => walk(c, problem));
    if (!n || typeof n !== 'object') return;
    const key = n.props['data-bulk-problem'] ?? n.props['data-bulk-cause'] ?? problem;
    if (n.type === 'button') {
      n.props.onClick();
      out.push([key ?? null, textOf(renderToStaticMarkup(n)), seen[seen.length - 1]]);
    } else walk(n.props.children, key);
  };
  walk(tree, undefined);
  return out;
}

// ------------------------------------------------------------------------------------------------- IMPORTER-MESSAGES
const LONG = `Study the arrangement and answer the question. ${'Eight friends sit around a round table facing the centre; each likes a different colour. '.repeat(24)}Who sits second to the left?`;
const CLOZE = `Read the passage and fill blank (1). ${'In the cloze passage, (1) and (2) are blanks: the village market opened before sunrise and traders arranged fruit. '.repeat(18)}`;
const longRows = (over, n, longAt, patch = () => ({})) => {
  const rows = many(n, (i) => ({ question_text: longAt.includes(i) ? (i === longAt[longAt.length - 1] && patch.cloze ? CLOZE : LONG) : `Find the missing number ${i + 1}.`, ...patch(i) }));
  const says = rows.map(serverSays);
  const load = loader(over);
  const C = load(CHECK);
  const L = load(LIB);
  const checks = says.map((e) => C.classifyRow(e));
  const facts = rows.map((r, i) => ({ index: i, status: checks[i].status, reasons: checks[i].reasons, marker: null, explanation: r.explanation ?? '', question: r.question_text }));
  const groups = L.groupProblems(facts);
  const counts = C.countChecks(checks);
  return { load, C, L, rows, says, checks, facts, groups, counts, why: L.whyNote(rows.length, groups), note: L.importNote(counts, groups) };
};
const CODE_WORDS = /\bstem\b|explanationMd|\bpyq\b|pyq\.|correctKey|clientRef|timeSensitive|distractorRationale|cognitiveTrap|fail-closed|\bGate \d|\b[a-z]+_[a-z_]+\b|\b[a-z]+[A-Z][a-zA-Z]+\b|Other problem/;

// M-01
function ruleApart(over = {}) {
  const s = code(over[STUDIO] ?? read(STUDIO));
  // the look-alike line: rows by number + its own link; the old count-only sentence is gone
  assert(/\{lookalikeGroup && <LookalikeLine group=\{lookalikeGroup\} onShow=\{showGroup\} \/>\}/.test(s), 'the summary has no look-alike line with rows');
  const line = /function LookalikeLine\([\s\S]*?\n\}/.exec(s)?.[0] ?? '';
  assert(/rowNumbers\(group\.rows\)/.test(line) && /onClick=\{\(\) => onShow\(group\)\}/.test(line) && /not a duplicate/.test(line) && /not duplicates/.test(line), 'the look-alike line does not name its rows, link to them, or say they are not duplicates');
  assert(!/look-alike\{nearDupWarnings/.test(s) && !/nearDupWarnings/.test(s), 'the count-only look-alike sentence is back');
  assert(/const lookalikeRows = useMemo\(\(\) => rowsView\.filter\(\(x\) => x\.check\?\.status === "ready" && x\.check\.warnings\.some\(\(w\) => LOOKALIKE\.test\(w\)\)\)\.map\(\(x\) => x\.i\), \[rowsView\]\);/.test(s), 'a look-alike row is not a READY row (it would read as a row to fix)');
  assert(/showRows\(g\.key === "lookalike" \? "all" :/.test(s), '"Show them" of the look-alikes opens a filter they are not in');
  assert(/<FilterPills filter=\{filter\} counts=\{\{ all: rowsView\.length, problems: counts\.problem, duplicates: counts\.inBank \+ counts\.repeat \}\}/.test(s), 'the Duplicates filter counts something else than the skipped copies');
  // the bar: a row to fix that is ALSO repeated counts once (under its problem); its duplicates part = the Duplicates filter
  const IN_CSV2 = '[GATE_5_ANTI_DUPLICATE] Exact duplicate of batch item "row-1".';
  const load = loader(over);
  const C = load(CHECK);
  const L = load(LIB);
  const says = ['', `${serverSays(row({ question_text: LONG }))} ${IN_CSV2}`, IN_BANK, IN_CSV2, '', ''];
  const checks = says.map((e) => C.classifyRow(e));
  const facts = checks.map((c, i) => ({ index: i, status: c.status, reasons: c.reasons, marker: null, explanation: GOOD, question: i === 1 ? LONG : 'Find it.' }));
  const groups = L.groupProblems(facts);
  const counts = C.countChecks(checks);
  const note = L.importNote(counts, groups);
  same(textOf(bar({ load, note })), '3 will import · 3 skipped: too long (1) See it · already in bank (1) See it · repeated in this CSV (1) See it', 'the bar counts a row once');
  same(note.parts.reduce((n, p) => n + p.group.rows.length, 0), counts.skipped, 'the parts add up to the skipped rows');
  same(note.parts.filter((p) => p.group.kind === 'duplicate').reduce((n, p) => n + p.group.rows.length, 0), counts.inBank + counts.repeat, 'the duplicates said = the Duplicates filter');
  return 'look-alikes by row; bar = filter';
}

// M-02
function ruleOnce(over = {}) {
  const v = longRows(over, 45, [17, 19]);
  assert(/^\[GATE_1_SCHEMA\] stem exceeds (\d+) characters\.$/.test(v.says[17].split(' [GATE_')[0]), `the server's own message changed: ${v.says[17]}`);
  same(textOf(whyLine(v)), 'Why: Rows 18 and 20: question text is longer than 2,000 characters. Show them', 'the "Why" line');
  // an unknown message: its own words once, never in brackets after itself
  const u = view(over, [row(), row()], ['[GATE_2_SECURITY] A rule nobody has named yet.', '']);
  const t = textOf(whyLine(u));
  same(t, 'Why: Row 1: A rule nobody has named yet. Show it', 'an unknown message');
  same(t.split('nobody has named').length - 1, 1, 'said once');
  return 'one sentence per cause';
}

// M-03 + M-04: the messages the server and the CSV step really send (their own templates), each → a plain tag
const MESSAGES = [
  '[GATE_1_SCHEMA] stem exceeds 2000 characters.', '[GATE_1_SCHEMA] Option 3 text exceeds 500 characters.', '[GATE_1_SCHEMA] explanationMd exceeds 4000 characters.',
  '[GATE_1_SCHEMA] explanationMd must be at least 40 characters.', '[GATE_2_SECURITY] explanationMd is shorter than 40 characters after sanitization.', '[GATE_1_SCHEMA] stem is required.', '[GATE_2_SECURITY] stem is empty after sanitization.',
  '[GATE_1_SCHEMA] Option 2 text is empty.', '[GATE_2_SECURITY] options[1].text is empty after sanitization.', '[GATE_1_SCHEMA] Exactly 4 options are required.', '[GATE_1_SCHEMA] Option 1 key must be one of A, B, C, D.',
  '[GATE_1_SCHEMA] Duplicate option text in option 2.', '[GATE_1_SCHEMA] correctKey must be one of A, B, C, D.', '[GATE_1_SCHEMA] difficulty must be one of easy, medium, hard.', '[GATE_1_SCHEMA] language must be one of en, hi.',
  '[GATE_1_SCHEMA] timeSensitive must be true or false.', 'exam_date "x" must be a date like 22 Oct 2026 or 2026-10-22.', 'shift "7" must be a number from 1 to 6.', 'right_pct "abc" must be a number from 0 to 100.', 'time_sensitive "maybe" must be yes or no.',
  'exam_date and shift need pyq_year and pyq_source.', '[GATE_4_PROVENANCE] pyq.year must be a 4-digit year between 1950 and 2026.', '[GATE_4_PROVENANCE] pyq.reference is required.', '[GATE_4_PROVENANCE] pyq.reference exceeds 200 characters.',
  '[GATE_4_PROVENANCE] PYQ items require a pyq block (examSlug, year, reference).', '[GATE_4_PROVENANCE] ORIGINAL items must not carry a pyq block.', '[GATE_4_PROVENANCE] pyq.examDate must be YYYY-MM-DD.', '[GATE_4_PROVENANCE] pyq.examSlug is required.',
  '[GATE_4_PROVENANCE] pyq.examSlug "xyz" does not match an existing exam.', "Topic 'Word Power' not found — create it via curriculum/onboarding first.", "Topic 'Series' is ambiguous across subjects — specify the subject.", 'Topic is required.',
  "Subtopic 'x' not found under topic 'y' — create it via curriculum/onboarding first.", "Subject 'x' not found — create it via curriculum/onboarding first.", "pattern_section_id 'x' not found — create it via Exam Onboarding first.", "Exam 'x' not found — create it via Exam Onboarding first.",
  '[GATE_2_SECURITY] stem: raw HTML is not allowed.', '[GATE_2_SECURITY] stem: script/iframe/embedded markup is forbidden.', '[GATE_2_SECURITY] explanationMd: dangerous URL scheme (javascript:/data:/file:/blob:) detected.',
  '[GATE_2_SECURITY] stem: an image inside the text is not accepted; use the image columns.', '[GATE_2_SECURITY] stem: residual citation artifacts after sanitization.', '[GATE_2_SECURITY] question_image was not found in our images. Upload it again and paste the new link.',
  '[GATE_3_TAXONOMY] Taxonomy lookup failed (fail-closed): timeout', '[GATE_2_SECURITY] Image lookup failed (fail-closed): timeout', '[GATE_5_ANTI_DUPLICATE] Checksum missing from database response (fail-closed).', 'Payload exceeds 81920 bytes.',
  'This row is incomplete: 9 of 15 columns.', '[GATE_1_SCHEMA] Duplicate option image in option 3.', '[GATE_5_ANTI_DUPLICATE] Conflicting answer: the same question and options as row 2 of this CSV, but another right answer.',
  '[GATE_5_ANTI_DUPLICATE] Exact duplicate of existing question "Find it" on this topic — already in exam: SSC CGL.', '[GATE_5_ANTI_DUPLICATE] Exact duplicate of batch item "row-1".', 'Same question as row 3 of this CSV.',
  'Row 4: question_text is empty', 'Row 4: options is not valid JSON — check double-quote escaping', 'Row 4: options missing A/B/C/D keys', 'Row 4: correct_answer "E" must be A, B, C, or D', 'Row 4: difficulty "x" must be easy, medium, or hard',
];
function ruleTags(over = {}) {
  const L = loader(over)(LIB);
  const named = MESSAGES.map((m) => [m, L.nameProblem(m, { index: 0, status: 'problem', reasons: [m], marker: null, explanation: '', question: 'Find it.' })]);
  const fallback = named.filter(([, p]) => p.tag === 'Not accepted' || p.tag === 'Other problem').map(([m]) => m);
  same(fallback, [], 'a reason without its own plain tag');
  const long = named.filter(([, p]) => p.tag.split(' ').length > 4 || p.tag.length > 24).map(([, p]) => p.tag);
  same(long, [], 'a tag that is not short');
  same(L.nameProblem('[GATE_2_SECURITY] A rule nobody has named yet.', { index: 0, status: 'problem', reasons: [], marker: null, explanation: '' }).tag, 'Not accepted', 'the last fallback');
  same(L.nameProblem('[GATE_1_SCHEMA] stem exceeds 2000 characters.', { index: 0, status: 'problem', reasons: [], marker: null, explanation: '' }).tag, 'Too long', 'the owner\'s tag');
  // the status cell of a row to fix names it
  const W = loader(over)(VIEW);
  same(W.statusWords([named[0][1]]), 'Too long', 'the Status cell');
  return `${named.length} messages, ${new Set(named.map(([, p]) => p.tag)).size} tags`;
}
function ruleNoCode(over = {}) {
  const L = loader(over)(LIB);
  const bad = [];
  for (const m of MESSAGES) {
    const p = L.nameProblem(m, { index: 0, status: 'problem', reasons: [m], marker: null, explanation: '', question: 'Find it.' });
    for (const k of ['tag', 'what', 'one', 'many', 'hint']) if (p[k] && CODE_WORDS.test(p[k])) bad.push(`${k}: ${p[k]}`);
  }
  same(bad, [], 'code words in a tag or sentence');
  // a message nobody named, and the open row's words: plainWords takes the server's field names out
  for (const m of ['stem exceeds 2000 characters.', 'options[2].text is empty after sanitization.', 'distractorRationale.B must be a string ≤ 300 chars.', 'cognitiveTrap exceeds 300 characters.', 'Taxonomy lookup failed (fail-closed): x', 'clientRef must be a non-empty string ≤ 64 chars.']) {
    const t = L.plainWords(m);
    assert(!CODE_WORDS.test(t), `plainWords left a code word: ${t}`);
  }
  same(L.plainWords('stem exceeds 2000 characters.'), 'question text exceeds 2,000 characters.', 'plainWords');
  same(L.plainWords('Stem exceeds 2000 characters.'), 'Question text exceeds 2,000 characters.', 'plainWords at the start of the open row sentence');
  same(L.lookalikeWords('Likely duplicate (0.93): all 4 options are the same as existing question "Find it" on this topic — it imports; check it in Review.'), 'Looks like existing question "Find it" on this topic: all 4 options are the same. It imports — check it in Review.', 'a look-alike in plain words');
  const s = code(over[STUDIO] ?? read(STUDIO));
  const reason = /const rowReason = [\s\S]*?\n\};/.exec(s)?.[0] ?? '';
  assert(/const text = plainWords\(reasonText\(/.test(reason) && !/Gate/.test(reason), 'the open row shows field names or gate numbers');
  assert(/\{plainMessage\(lookalikeWords\(text\)\)\}/.test(s), 'the look-alike note shows the server\'s words');
  const ed = code(read('components/admin/questions/bulk-row-editor.tsx'));
  assert(!/set by right_pct/.test(ed), 'the row editor shows a column name');
  return 'plain words';
}

// M-05
function ruleBarOnce(over = {}) {
  const v = longRows(over, 45, [17, 19]);
  same(textOf(bar(v)), '43 will import · 2 skipped (too long) See them', 'the owner\'s sentence');
  same(links(v), [['skipped:Too long', 'See them', [17, 19]]], 'See them shows the two rows');
  const w = longRows(over, 10, [2], (i) => ({ explanation: i === 5 || i === 6 ? '' : GOOD }));
  same(textOf(bar(w)), '7 will import · 3 skipped: no explanation (2) See them · too long (1) See it', 'two reasons');
  same(textOf(bar(longRows(over, 45, []))), '45 will import', 'a clean batch');
  return '43 will import · 2 skipped (too long)';
}

// M-06
function rulePassage(over = {}) {
  const f = (q) => ({ index: 0, status: 'problem', reasons: ['[GATE_1_SCHEMA] stem exceeds 2000 characters.'], marker: null, explanation: GOOD, question: q });
  const L = loader(over)(LIB);
  const cloze = L.groupProblems([f(CLOZE)]);
  const plain = L.groupProblems([f(LONG)]);
  same(cloze.map((g) => [g.tag, g.fix]), [['Too long', L.PASSAGE_NOTE]], 'a passage: the passage-groups note');
  // IMPORTER-PASSAGE-COPY (owner, 27 Dec 2026): passage sets are live — the note says how to make one (was "keep this row aside")
  same(L.PASSAGE_NOTE, 'This question carries a long passage. Put the passage in passage_text (first row of the set) and give each question of the passage the same passage_key.', 'the owner\'s words');
  assert(plain[0].fix !== L.PASSAGE_NOTE && !plain[0].note, 'a plain long question gets the passage note');
  const v = longRows(over, 45, [17, 19], Object.assign(() => ({}), { cloze: true }));
  same(textOf(whyLine(v)), 'Why: Row 18: question text is longer than 2,000 characters. Show it Row 20: question text (with its passage) is longer than 2,000 characters. This question carries a long passage. Put the passage in passage_text (first row of the set) and give each question of the passage the same passage_key. Show it', 'the "Why" line');
  same(textOf(bar(v)), '43 will import · 2 skipped (too long) See them', 'one part for both');
  const s = code(over[STUDIO] ?? read(STUDIO));
  assert(/problemsOf\.get\(x\.i\)\?\.some\(\(p\) => p\.key === "question-long-passage"\) && <PassageNote \/>/.test(s), 'the open row has no passage note'); // IMPORTER-PASSAGE-COPY: its own component
  return 'cloze → passage groups';
}

(async () => {
  console.log('IMPORTER-MESSAGES · step 3 of the bulk importer, its words — offline gate');
  const go = (name, rule, list) =>
    test(name, async () => {
      const info = await rule();
      return `${info ? `${info}; ` : ''}${await controls(rule, list)} controls`;
    });
  await go('M-01 rows to fix and look-alikes never read as the same rows', ruleApart, [
    ['the count-only line is back', STUDIO, '{lookalikeGroup && <LookalikeLine group={lookalikeGroup} onShow={showGroup} />}', '{lookalikeGroup && <span>{lookalikeRows.length} look-alikes</span>}'],
    ['a look-alike link opens Problems', STUDIO, 'showRows(g.key === "lookalike" ? "all" :', 'showRows(g.key === "lookalike" ? "problems" :'],
    ['a row is counted per reason', LIB, '    if (b) b.rows = [...b.rows, ...g.first].sort((x, y) => x - y);\n    else byTag.set(g.tag, { ...g, key: `skipped:${g.tag}`, what: inSentence(g.tag), rows: [...g.first], first: [...g.first] });', '    if (b) b.rows = [...b.rows, ...g.rows].sort((x, y) => x - y);\n    else byTag.set(g.tag, { ...g, key: `skipped:${g.tag}`, what: inSentence(g.tag), rows: [...g.rows], first: [...g.rows] });'],
    ['the first problem is not the first', LIB, '      if (k === 0) g.first.push(r.index);', '      g.first.push(r.index);'],
  ]);
  await go('M-02 each cause is said once', ruleOnce, [
    ['the hint repeats the cause', LIB, 'const hint = h && !g.what.includes(h) ? ` (${h})` : "";', 'const hint = h || g.fix ? ` (${h || g.what})` : "";'],
    ['stem is not named', LIB, '  [/^stem exceeds (\\d+) characters/, (m, f) => questionLong(m[1], f)],\n', ''],
    ['the fallback repeats itself', LIB, 'const what = plainWords(text).replace(/\\.$/, "");', 'const what = `${plainWords(text)} (${text})`;'],
  ]);
  await go('M-03 every reason has a short plain tag', ruleTags, [
    ['the owner\'s case falls back', LIB, '  [/^stem exceeds (\\d+) characters/, (m, f) => questionLong(m[1], f)],\n', ''],
    ['a lookup failure falls back', LIB, '  [/^(?:Taxonomy lookup failed|PYQ exam lookup failed|Image lookup failed|Checksum missing|Taxonomy could not be resolved)/, () => notChecked()],\n', ''],
    ['"Other problem" is back', LIB, 'tag: "Not accepted"', 'tag: "Other problem"'],
  ]);
  await go('M-04 no code words in step 3', ruleNoCode, [
    ['stem stays', LIB, '.replace(/\\b([Ss])tem\\b/g, (_, c: string) => (c === "S" ? "Question text" : "question text"))', ''],
    ['Stem stays at the start', LIB, '(c === "S" ? "Question text" : "question text")', '(c === "S" ? "Stem" : "question text")'],
    ['right_pct in a tag', LIB, 'same("right-pct", "Wrong % right"', 'same("right-pct", "Wrong right_pct"'],
    ['the gate number is back', STUDIO, 'return `${text.charAt(0).toUpperCase()}${text.slice(1)}${questionId', 'return `${text.charAt(0).toUpperCase()}${text.slice(1)} (Gate 1)${questionId'],
    ['the look-alike note is raw', STUDIO, '{plainMessage(lookalikeWords(text))}', '{text}'],
  ]);
  await go('M-05 the bar says the outcome once', ruleBarOnce, [
    ['"will be skipped:" is back', LIB, 'lead: `${ready} will import · ${skipped} skipped${alone ? "" : ":"}`,', 'lead: `${ready} will import · ${skipped} will be skipped:`,'],
    ['the cause is the long sentence', LIB, 'what: inSentence(g.tag), rows', 'what: g.what, rows'],
  ]);
  await go('M-06 a long passage gets the passage-groups note', rulePassage, [
    ['no passage note', LIB, '  if (hasPassage(f.question)) {', '  if (hasPassage(f.question) && f.index < 0) {'],
    ['every long row is a passage', LIB, '  if (hasPassage(f.question)) {', '  if (true) {'],
    ['the "Why" line drops the note', LIB, '.${noteFor(g.note, n)}` };\n      const rows', '.` };\n      const rows'],
  ]);
  console.log(`IMPORTER-MESSAGES: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
