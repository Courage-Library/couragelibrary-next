#!/usr/bin/env node
/**
 * IMPORTER-POLISH-B (owner, 17 Dec 2026) — past-paper details, difficulty from right_pct, the AI-written mark, time-sensitive.
 * Offline: the REAL parsers, CSV mapping, gates, importer, edit path and loaders over small doubles (no network, no database).
 * The database half (migration 174) is scripts/db/test-importer-polish-b-local.cjs.
 *
 *   B-01 the cells: date, shift, right_pct, time_sensitive; the difficulty bands; the tag's text
 *   B-02 an old 15-column CSV is imported exactly as before (the only new key is an empty exam_date of a past paper)
 *   B-03 the new columns reach the database payload, in any column order; right_pct decides the difficulty
 *   B-04 wrong values (right_pct abc / 150, shift 7, 10/11/2026, a future date, "maybe") refuse the row: it is not sent
 *   B-05 the importer page sends the same cells to the check and to the import, and shows what will be stored
 *   B-06 the prompt asks for an explanation of 40+ characters in own words
 *   B-07 AI mark: from the import, gone on approval, not inherited by a revision of a published version, off with the switch
 *   B-08 AI mark and right_pct never reach a student file or payload
 *   B-09 a time-sensitive question is never selected: practice, Memory Lock, Daily 10Q, adaptive, remediation, home page;
 *        every other read of published questions is in a list with its reason
 *   B-10 the switch: audited, undone when the audit row fails, says how many mock tests have the question
 *   B-11 the student tag: practice, results, Mistake Vault; never in a mock or live test that is being taken
 *   B-14 Generate: "2" / "Shift 2" / a plain 2 reach the database as "2"; any other shift is refused on Check, with the reason
 *   B-12 edits: date and shift are kept, changed and cleared
 *   B-13 migration 174: five function bodies, the freeze check untouched, the rollback states its chain
 * Every rule also runs on broken copies (negative controls) and must fail there.
 *
 * Run: node scripts/test_importer_polish_b.cjs
 */
require('./db/safe-net.cjs'); // SAFE-NET: masked output
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const note = await fn();
    passed++;
    console.log(`  PASS  ${name}${note ? ` — ${note}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String((e && e.message) || e).slice(0, 1200)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m);
};
const same = (a, b, what) => assert(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
/** the rule must fail on each broken copy: [label, file, from, to] */
async function controls(rule, list) {
  for (const [label, file, from, to] of list) {
    const src = read(file);
    assert(src.includes(from), `negative control setup: "${from.slice(0, 80)}" is not in ${file}`);
    let threw = false;
    try {
      await rule({ [file]: src.split(from).join(to) });
    } catch (e) {
      if (process.env.GATE_DEBUG) console.log(`    [${label}] ${e.message}`);
      threw = true;
    }
    assert(threw, `negative control did not fire: ${label}`);
  }
  return `${list.length}/${list.length} broken copies caught`;
}
function loader(stubs = {}, overrides = {}) {
  const cache = new Map();
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const file = path.join(ROOT, rel);
    const js = ts.transpileModule(overrides[rel] ?? read(rel), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    const m = new Module(file, module);
    cache.set(rel, m);
    m.filename = file;
    m.paths = Module._nodeModulePaths(path.dirname(file));
    m.require = (id) => {
      if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
      const t = id.startsWith('@/') ? id.slice(2) : id.startsWith('.') ? path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/') : null;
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
globalThis.fetch = async () => {
  throw new Error('network disabled in this gate');
};
globalThis.WebSocket ??= class {};

const PAPER = 'lib/questions/past-paper.ts';
const CSV = 'services/question-factory/question-csv-importer.service.ts';
const IMP = 'services/question-factory/question-factory-importer.service.ts';
const GATES = 'services/question-factory/question-validation.service.ts';
const AUTH = 'services/question-factory/question-edit-authoring.ts';
const SERVICE = 'services/question-factory/admin-question-factory.service.ts';
const ACTIONS = 'app/(site)/admin/actions.ts';
const QF_ACTIONS = 'actions/question-factory.actions.ts';
const STUDIO = 'components/admin/admin-bulk-import-studio.tsx';
const BANK = 'components/admin/admin-question-manager.tsx';
const GROUPS = 'lib/admin/check-groups.ts';
const PRACTICE = 'lib/practice/server.ts';
const ENGINE = 'lib/practice/engine.ts';
const LOCK = 'lib/memory-lock/server.ts';
const DAILY = 'services/current-affairs-daily-quiz.service.ts';
const FRESH = 'lib/current-affairs/ca-question-freshness.ts'; // CA-8.4
const RESULT = 'services/assessment.service.ts';
const M174 = 'supabase/migrations/20261217000174_past_paper_details.sql';
const R174 = 'docs/database/rollback/174_rollback.sql';

/** a function's source, from its head to the line that closes it */
const body = (src, head) => {
  const i = src.indexOf(head);
  assert(i >= 0, `${head} is missing`);
  const indent = /[ ]*$/.exec(src.slice(0, i))[0];
  return src.slice(i, src.indexOf(`\n${indent}}\n`, i) + indent.length + 2);
};

// ---------------------------------------------------------------------------------------------------------- B-01
function ruleCells(overrides = {}) {
  const P = loader({}, overrides)(PAPER);
  const val = (c) => (c.ok ? c.value : 'refused');
  for (const [raw, want] of [['22 Oct 2026', '2026-10-22'], ['2026-10-22', '2026-10-22'], [' 3 September 2026 ', '2026-09-03'], ['', null], [undefined, null], ['10/11/2026', 'refused'], ['22 Oct', 'refused'], ['31 Feb 2026', 'refused'], ['2026-13-01', 'refused'], ['22 Foo 2026', 'refused']]) same(val(P.parseExamDate(raw)), want, `date ${raw}`);
  for (const [raw, want] of [['1', 1], ['6', 6], ['Shift 2', 2], ['shift-3', 3], ['', null], ['0', 'refused'], ['7', 'refused'], ['2.5', 'refused'], ['morning', 'refused']]) same(val(P.parseShift(raw)), want, `shift ${raw}`);
  for (const [raw, want] of [['65.79', 65.79], ['65.79%', 65.79], ['0', 0], ['100', 100], ['', null], ['abc', 'refused'], ['150', 'refused'], ['-5', 'refused'], ['100.01', 'refused'], ['1e1', 'refused']]) same(val(P.parseRightPct(raw)), want, `right_pct ${raw}`);
  for (const [raw, want] of [['yes', true], ['TRUE', true], ['1', true], ['no', false], ['', false], [undefined, false], ['maybe', 'refused']]) same(val(P.parseTimeSensitive(raw)), want, `time_sensitive ${raw}`);
  for (const [pct, want] of [[100, 'easy'], [60, 'easy'], [59.99, 'medium'], [30, 'medium'], [29.99, 'hard'], [0, 'hard']]) same(P.difficultyFromRightPct(pct), want, `${pct}%`);
  const tag = (p) => P.pastPaperTag({ examTitle: 'SSC CGL', year: 2026, ...p });
  same(tag({ examDate: '2026-10-22', shift: 2 }), 'PYQ · SSC CGL 2026 · 22 Oct · Shift 2', 'tag');
  same(tag({}), 'PYQ · SSC CGL 2026', 'tag without details');
  same(tag({ examDate: '2027-01-04' }), 'PYQ · SSC CGL 2026 · 4 Jan 2027', 'a day of another year');
  const src = { source_type: 'PYQ', exam_name: 'SSC CGL', year: 2026, exam_date: '2026-10-22', shift: 2 };
  same([P.sourceTag([src]), P.sourceTag(src)], Array(2).fill('PYQ · SSC CGL 2026 · 22 Oct · Shift 2'), 'stored tag');
  same([P.sourceTag([{ ...src, source_type: 'ORIGINAL' }]), P.sourceTag([]), P.sourceTag(null)], [null, null, null], 'no past paper, no tag');
  same([P.examDateProblem('2026-10-22', 2026, '2026-12-17'), P.examDateProblem('2027-01-04', 2026, '2027-02-01')], [null, null], 'a fitting date');
  assert(P.examDateProblem('2026-12-18', 2026, '2026-12-17') && P.examDateProblem('2024-10-22', 2026, '2026-12-17'), 'a future date / a date of another paper is accepted');
}

// ---------------------------------------------------------------------------------------------------------- B-02 … B-04
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OLD_COLUMNS = ['question_text', 'options', 'options_type', 'correct_answer', 'difficulty', 'topic', 'explanation', 'category_id', 'pattern_section_id', 'section_name', 'question_image', 'pyq_year', 'pyq_source', 'is_active', 'language'];
const oldRow = (patch = {}) => ({
  question_text: 'Choose the word closest in meaning to "brief".', options: JSON.stringify({ A: 'long', B: 'short', C: 'loud', D: 'late' }), options_type: 'text', correct_answer: 'B', difficulty: 'easy', topic: 'Synonyms',
  explanation: 'Brief describes something that lasts a short time, so short is closest.', category_id: U(1), pattern_section_id: '', section_name: 'english', question_image: '', pyq_year: '2026', pyq_source: 'ssc-cgl', is_active: 'true', language: 'english', ...patch,
});
/** a small read-only database: the taxonomy, one exam, an empty bank; it records what the import sends */
function importDb() {
  const exam = { id: U(1), title: 'SSC CGL', slug: 'ssc-cgl', is_active: true, exam_categories: { is_internal: false } };
  const subject = { id: U(11), name: 'English', slug: 'english', is_active: true };
  const tables = { exams: [exam], subjects: [subject], topics: [{ id: U(31), name: 'Synonyms', slug: 'synonyms', description: '', is_active: true, subject_id: U(11), subjects: subject }], taxonomy_node_aliases: [], question_versions: [], mistake_cognitive_types: [] };
  const sent = [];
  const from = (table) => {
    let rows = [...(tables[table] || [])];
    let single = false;
    const b = {};
    for (const m of ['select', 'order', 'limit', 'range', 'not', 'or', 'neq', 'is', 'in']) b[m] = () => b;
    b.eq = (c, v) => ((rows = rows.filter((r) => r[c] === undefined || r[c] === v)), b);
    b.ilike = (c, v) => ((rows = rows.filter((r) => String(r[c]).toLowerCase() === v.replace(/\\(.)/g, '$1').toLowerCase())), b);
    b.maybeSingle = b.single = () => ((single = true), b);
    b.then = (f, r) => Promise.resolve({ data: single ? rows[0] ?? null : rows, error: null, count: rows.length }).then(f, r);
    return b;
  };
  const rpc = async (name, args) => {
    if (name === 'fn_qf_find_exact_duplicates') return { data: args.p_stems.map((s, index) => ({ index, checksum: s, duplicate_version_id: null })), error: null };
    assert(name === 'fn_import_question_drafts', `unexpected rpc ${name}`);
    sent.push(...args.p_batch.items);
    return { data: { success: true, batch_id: 'b', items: args.p_batch.items.map((it, i) => ({ client_ref: it.client_ref, question_id: `q${i}`, version_id: `v${i}` })) }, error: null };
  };
  return { db: { from, rpc, storage: { from: () => ({ list: async () => ({ data: [], error: null }) }) } }, sent };
}
async function importCsv(overrides, rows, rowMetadata) {
  const { db, sent } = importDb();
  const r = await loader({ 'server-only': {} }, overrides)(CSV).QuestionCsvImporterService.run({ rows, mode: 'commit', actorId: U(9), supabase: db, rowMetadata });
  return { rows: r.rows, sent };
}
const why = (r) => r.rows.map((x) => `${x.status} ${x.errors.join(' | ')}`).join('; ');

async function ruleOldCsv(overrides = {}) {
  same(Object.keys(oldRow()), OLD_COLUMNS, 'the old columns');
  const r = await importCsv(overrides, [oldRow(), oldRow({ question_text: 'Pick the option that means the same as "vast" here.', pyq_year: '', pyq_source: '' })]);
  assert(r.sent.length === 2, `refused: ${why(r)}`);
  const base = { language: 'en', difficulty: 'easy', options: [{ key: 'A', text: 'long' }, { key: 'B', text: 'short' }, { key: 'C', text: 'loud' }, { key: 'D', text: 'late' }], correct_key: 'B' };
  for (const it of r.sent) {
    for (const [k, v] of Object.entries(base)) same(it[k], v, k);
    assert(!('time_sensitive' in it) && !('importInfo' in it.authoring_metadata), 'a new field was added to an old CSV');
  }
  same(r.sent[0].pyq, { exam_id: U(1), exam_slug: 'ssc-cgl', year: 2026, tier: null, shift: null, exam_date: null, reference: 'ssc-cgl 2026' }, 'the past paper of an old row');
  same(r.sent[0].authoring_metadata.pyq, { examSlug: 'ssc-cgl', year: 2026, reference: 'ssc-cgl 2026' }, 'its authoring data');
  assert(!r.sent[1].pyq, 'an original question got a past paper');
}

async function ruleNewColumns(overrides = {}) {
  const extra = { exam_date: '22 Oct 2026', shift: '2', right_pct: '22.3', time_sensitive: 'yes' };
  const first = await importCsv(overrides, [{ ...oldRow(), ...extra }]);
  const last = await importCsv(overrides, [Object.fromEntries(Object.entries({ ...oldRow(), ...extra }).reverse())]);
  assert(first.sent.length === 1, `refused: ${why(first)}`);
  const it = first.sent[0];
  same(it, last.sent[0], 'another column order');
  same([it.difficulty, it.time_sensitive, it.pyq.exam_date, Number(it.pyq.shift)], ['hard', true, '2026-10-22', 2], 'stored values');
  same(it.authoring_metadata.importInfo, { rightPct: 22.3 }, 'importInfo');
  same([it.authoring_metadata.pyq.examDate, it.authoring_metadata.pyq.shift], ['2026-10-22', '2'], 'authoring metadata');
  for (const [pct, want] of [['60', 'easy'], ['59.9', 'medium'], ['30', 'medium'], ['7.5', 'hard']]) {
    const r = await importCsv(overrides, [oldRow({ right_pct: pct })]);
    same(r.sent[0] && r.sent[0].difficulty, want, `right_pct ${pct} (${why(r)})`);
  }
}

async function ruleRefused(overrides = {}) {
  const bad = [
    [{ right_pct: 'abc' }, /right_pct "abc"/], [{ right_pct: '150' }, /right_pct "150"/], [{ shift: '7' }, /shift "7"/], [{ exam_date: '10/11/2026' }, /exam_date "10\/11\/2026"/], [{ exam_date: '31 Dec 2098', pyq_year: '2098' }, /future|year/],
    [{ exam_date: '22 Oct 2020' }, /does not fit/], [{ time_sensitive: 'maybe' }, /time_sensitive "maybe"/], [{ shift: '2', pyq_year: '', pyq_source: '' }, /need pyq_year and pyq_source/],
  ];
  const { nameProblem } = loader({}, overrides)(GROUPS);
  for (const [patch, re] of bad) {
    const r = await importCsv(overrides, [oldRow(patch)]);
    const errors = r.rows[0].errors;
    assert(r.sent.length === 0 && errors.some((e) => re.test(e)), `${JSON.stringify(patch)}: sent ${r.sent.length}, ${why(r)}`);
    if (patch.pyq_year === '2098') continue; // the year itself is refused first
    const named = nameProblem(errors.find((e) => re.test(e)), { index: 0, status: 'problem', reasons: errors, marker: null, explanation: '' });
    assert(!named.key.startsWith('other:'), `the page has no name for "${errors.join(' | ')}"`);
  }
  // one bad row never blocks the others
  const two = await importCsv(overrides, [oldRow({ right_pct: 'abc' }), oldRow()]);
  assert(two.sent.length === 1 && two.rows[0].errors.length > 0 && two.rows[1].errors.length === 0, `one bad row: ${why(two)}`);
}

// ---------------------------------------------------------------------------------------------------------- B-05 / B-06
function pageFunctions(overrides) {
  const src = overrides[STUDIO] ?? read(STUDIO);
  const P = loader({}, overrides)(PAPER);
  const code = ['function checkRecord', 'function optionalCells', 'function rowDifficulty', 'function rowFacts'].map((f) => body(src, f)).join('\n');
  const cols = /const OPTIONAL_COLS = \[[^\]]*\];/.exec(src);
  assert(cols, 'OPTIONAL_COLS is missing');
  const js = ts.transpileModule(`${cols[0]}\n${code}\nout.f = { checkRecord, optionalCells, rowDifficulty, rowFacts, OPTIONAL_COLS };`, { compilerOptions: { module: ts.ModuleKind.None, target: ts.ScriptTarget.ES2022 } }).outputText;
  const out = {};
  // IMPORTER-FIXPACK (F1, F27): rowFacts names the exam (the shared exam rule) and the row's language — their real modules
  const load = loader({}, overrides);
  const env = { ...P, matchExamRef: load('lib/questions/exam-ref.ts').matchExamRef, ...(({ LANGUAGE_NAME, rowLanguage }) => ({ LANGUAGE_NAME, rowLanguage }))(load('lib/admin/row-language.ts')) };
  new Function('out', ...Object.keys(env), js)(out, ...Object.values(env));
  return { src, ...out.f };
}
function rulePage(overrides = {}) {
  const f = pageFunctions(overrides);
  const row = { ...oldRow(), exam_date: '22 Oct 2026', shift: '2', right_pct: '22.3', time_sensitive: 'yes' };
  same(f.OPTIONAL_COLS, ['exam_date', 'shift', 'right_pct', 'time_sensitive'], 'optional columns');
  same(Object.keys(f.checkRecord(oldRow())), OLD_COLUMNS, 'an old CSV: the check sends other cells');
  same(Object.keys(f.checkRecord(row)), [...OLD_COLUMNS, ...f.OPTIONAL_COLS], 'the check does not send the new cells');
  const imp = body(f.src, 'async function handleImportToDatabase');
  assert(/\.\.\.optionalCells\(r\),\n\s+explanation_ai: explanationsAreAi,/.test(imp), 'the import does not send the new cells and the AI mark');
  assert(/!ALL_COLS\.includes\(c\) && !OPTIONAL_COLS\.includes\(c\)/.test(f.src), 'the page calls the new columns unknown');
  same([f.rowDifficulty(row), f.rowDifficulty(oldRow()), f.rowDifficulty(oldRow({ right_pct: 'abc' }))], ['hard', 'easy', 'easy'], 'the difficulty the page shows');
  assert((f.src.match(/\{rowDifficulty\(x\.r\)/g) || []).length === 2 && !/\{x\.r\.difficulty/.test(f.src), 'step 3 shows the CSV difficulty');
  // IMPORTER-FIXPACK (F1): the exam's NAME for its slug; (F27) every row says its language
  const EXAMS = [{ id: U(1), slug: 'ssc-cgl', title: 'SSC CGL' }];
  same(f.rowFacts(row, EXAMS), ['Language: English', 'PYQ · SSC CGL 2026 · 22 Oct · Shift 2', '22.3% answered right, so hard', 'Time-sensitive: not used in mock tests, practice or Daily 10Q'], 'the open row');
  same(f.rowFacts(oldRow({ pyq_year: '', pyq_source: '' }), EXAMS), ['Language: English'], 'the open row of an original question');
  assert(/const \[explanationsAreAi, setExplanationsAreAi\] = useState\(true\);/.test(f.src) && /checked=\{explanationsAreAi\}/.test(f.src), 'the AI switch is not on by default');
}
function rulePrompt(overrides = {}) {
  const p = body(overrides[STUDIO] ?? read(STUDIO), 'function handleGeneratePrompt');
  assert(!/Blank if unknown/.test(p), 'the prompt still allows an empty explanation');
  const line = p.slice(p.indexOf('7. explanation'), p.indexOf('8. category_id'));
  const { QF_MIN_EXPLANATION_CHARS } = loader()('types/question-factory.ts');
  assert(QF_MIN_EXPLANATION_CHARS > 0 && line.includes(`at least ${QF_MIN_EXPLANATION_CHARS} characters`), `the prompt and the gate disagree on the length (${QF_MIN_EXPLANATION_CHARS})`);
  assert(/REQUIRED/.test(line) && /in your own words/.test(line) && /Never copy an explanation/.test(line), `the explanation rule: ${line}`);
}

// ---------------------------------------------------------------------------------------------------------- B-07 / B-08
async function ruleAiMark(overrides = {}) {
  const A = loader({ 'server-only': {} }, overrides)(AUTH);
  const marked = { importInfo: { explanationAi: true, rightPct: 7.5 } };
  same(['DRAFT', 'IN_REVIEW', 'CHANGES_REQUESTED', 'APPROVED', 'PUBLISHED', 'SUPERSEDED', 'REJECTED'].map((s) => A.explanationIsAi(marked, s)), [true, true, true, false, false, false, false], 'until a reviewer approves');
  same([A.explanationIsAi({}, 'DRAFT'), A.explanationIsAi({ importInfo: { rightPct: 1 } }, 'DRAFT')], [false, false], 'no mark');
  same(A.withoutAiMark(marked), { importInfo: { rightPct: 7.5 } }, 'a revision of a published version');
  const on = await importCsv(overrides, [oldRow({ right_pct: '7.5' })], [{ explanationAi: true }]);
  same(on.sent[0].authoring_metadata.importInfo, { explanationAi: true, rightPct: 7.5 }, 'import with the switch on');
  const off = await importCsv(overrides, [oldRow()], [null]);
  assert(off.sent.length === 1 && !('importInfo' in off.sent[0].authoring_metadata), 'import with the switch off still marks');
  assert(/explanation_ai === false \? null : \{ explanationAi: true \}/.test(overrides[ACTIONS] ?? read(ACTIONS)), 'the action does not write the mark');
  assert(/return base\?\.is_current \? withoutAiMark\(stored\) : stored;/.test(overrides[SERVICE] ?? read(SERVICE)), 'a revision inherits the mark');
}
const walk = (dir, out = []) => {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(rel, out);
    else if (/\.tsx?$/.test(e.name)) out.push(rel);
  }
  return out;
};
const ALL = ['app', 'components', 'lib', 'services', 'actions'].flatMap((d) => walk(d));
const isStaffFile = (f) => /(^|\/)admin|fixture|^services\/question-factory\/|^actions\/question-factory/.test(f);
function ruleStaffOnly(overrides = {}) {
  const seen = ALL.filter((f) => !isStaffFile(f) && f !== PAPER && /explanationAi|explanationIsAi|explanation_ai|importInfo|question_version_authoring|\brightPct\b|AI-written/.test(overrides[f] ?? read(f)));
  same(seen, [], 'student files that know the mark');
  const { toPracticeQuestion } = loader({ 'server-only': {} }, overrides)(ENGINE);
  const v = { id: 'v', question_id: 'q', language: 'en', question_text: 't', question_image_url: null, options_type: 'text', options: [{ option_key: 'A', option_text: 'x', option_image_url: null, order_index: 0 }], authoring_metadata: { importInfo: { explanationAi: true } } };
  const sent = JSON.stringify(toPracticeQuestion(v, [], null, 'PYQ · SSC CGL 2026'));
  assert(/PYQ · SSC CGL 2026/.test(sent) && !/explanationAi|authoring_metadata/.test(sent), `practice payload: ${sent}`);
}

// ---------------------------------------------------------------------------------------------------------- B-09
/** reads of PUBLISHED questions that do not pick a question for a student, each with its reason */
const NOT_A_SELECTION = {
  'lib/syllabus/publish-impact.ts': 'admin: what publishing a syllabus touches (counts)',
  'lib/syllabus/version-counts.ts': 'admin: questions per syllabus node (counts)',
  'services/exam-knowledge/exam-knowledge-context-builder.service.ts': 'admin: topics and years for an AI prompt, no question text',
  'services/learning/exam-topic.service.ts': 'how often a past paper asked about a topic: still true for a time-sensitive question',
};
/** CA-8.4 (owner named OK, 31 Dec 2026): reads of published questions that keep a time-sensitive one only while it is
 *  fresh (isQuestionFresh, in TS right after the read); each pinned below */
const FRESH_READS = {
  'app/(site)/current-affairs/actions.ts': /\.select\("id, time_sensitive, stale_after"\)[\s\S]{0,160}qs\.filter\(\(q\) => isQuestionFresh\(q, today\)\)/,
};
const statements = (src) => [...src.matchAll(/\.from\(["'](questions|question_versions)["']\)/g)].map((m) => ({ table: m[1], text: src.slice(m.index, src.indexOf(';', m.index)) }));
async function ruleNeverSelected(overrides = {}) {
  const src = (f) => overrides[f] ?? read(f);
  // practice (and Memory Lock, which loads through it): the real functions over a database of one good and one flagged question
  const bank = [['good', false], ['flagged', true]].map(([id, flagged]) => ({ id, canonical_topic_id: U(31), exam_id: U(1), status: 'published', time_sensitive: flagged }));
  const sources = [{ source_type: 'PYQ', exam_name: 'SSC CGL', year: 2026, exam_date: '2026-10-22', shift: 2 }];
  const version = (x) => ({ id: `v-${x.id}`, question_id: x.id, language: 'en', question_text: 't', question_image_url: null, options_type: 'text', is_current: true, lifecycle_status: 'PUBLISHED', question_options: ['A', 'B', 'C', 'D'].map((k, i) => ({ option_key: k, option_text: k, option_image_url: null, order_index: i })), questions: { ...x, question_sources: sources } });
  const from = (table) => {
    let rows = table === 'questions' ? bank.map((x) => ({ ...x, question_versions: [{ id: `v-${x.id}`, is_current: true, lifecycle_status: 'PUBLISHED' }] })) : table === 'question_versions' ? bank.map(version) : table === 'exams' ? [{ id: U(1), slug: 'ssc-cgl', is_active: true }] : [];
    const at = (r, c) => c.split('.').reduce((o, k) => (Array.isArray(o) ? o[0] : o)?.[k], r);
    const b = {};
    for (const m of ['select', 'order', 'limit', 'range', 'not', 'or', 'neq', 'is']) b[m] = () => b;
    b.eq = (c, v) => ((rows = rows.filter((r) => at(r, c) === undefined || at(r, c) === v)), b);
    b.in = (c, vs) => ((rows = rows.filter((r) => at(r, c) === undefined || vs.includes(at(r, c)))), b);
    b.maybeSingle = async () => ({ data: rows[0] ?? null, error: null });
    b.then = (f, r) => Promise.resolve({ data: rows, error: null }).then(f, r);
    return b;
  };
  const sb = { from, rpc: async () => ({ data: [], error: null }) };
  const server = { createAdminServerSupabaseClient: () => sb, createServerSupabaseClient: async () => sb, createPublicServerSupabaseClient: () => sb };
  const P = loader({ 'server-only': {}, 'next/cache': { unstable_cache: (fn) => fn }, '@/lib/supabase/server': server, '@/services/mistake.service': { MistakeService: {} } }, overrides)(PRACTICE);
  const served = await P.loadPracticeQuestions(sb, ['good', 'flagged'], 'en');
  same(served.map((x) => [x.questionId, x.pyqTag]), [['good', 'PYQ · SSC CGL 2026 · 22 Oct · Shift 2']], 'practice serves');
  same([...(await P.servableTopicCounts(sb, [U(31)], 'PUBLIC_EXAMS')).values()], [1], 'practice counts');
  // Daily 10Q: the pool read; mocks, drills, battles and answers use fn_qf_version_is_servable (B-13 + the local DB test)
  // CA-8.4 (owner named OK, 31 Dec 2026): a time-sensitive question is left out only once its stale_after (IST) is reached
  // (isQuestionFresh = the SQL rule of migration 196); a time-sensitive question with no stale_after is always left out.
  const fresh = src(FRESH);
  assert(/if \(q\.time_sensitive !== true\) return true;\n  return typeof q\.stale_after === 'string' && q\.stale_after\.slice\(0, 10\) > todayIst;/.test(fresh), 'the freshness rule serves a stale or undated time-sensitive question');
  assert(/select\('id, status, time_sensitive, stale_after, canonical_topic_id'\)/.test(src(DAILY)) && /questions\.filter\(\(q\) => q\.status === 'published' && isQuestionFresh\(q, todayIst\)\)/.test(src(DAILY)), 'Daily 10Q can pick a stale time-sensitive question');
  assert(/const servable = items\.filter\(\(r\) => isQuestionFresh\([^\n]*, today\)\);/.test(src(LOCK)) && /questions\(time_sensitive, stale_after\)/.test(src(LOCK)) && (src(LOCK).match(/servable\.map\(/g) || []).length === 2, 'Memory Lock counts a stale time-sensitive question as due');
  // every read of PUBLISHED questions either leaves them out or is in the list above
  const open = [];
  let checked = 0;
  for (const f of ALL.filter((x) => !isStaffFile(x))) {
    for (const s of statements(src(f))) {
      const published = (s.table === 'questions' ? /\.eq\(["']status["'], ["']published["']\)/ : /\.eq\(["']questions\.status["'], ["']published["']\)/).test(s.text);
      if (!published) continue;
      checked++;
      if (!/\.eq\(["'](?:questions\.)?time_sensitive["'], false\)/.test(s.text) && !NOT_A_SELECTION[f] && !(FRESH_READS[f] && FRESH_READS[f].test(src(f)))) open.push(`${f}: ${s.text.slice(0, 90).replace(/\s+/g, ' ')}`);
    }
  }
  same(open, [], 'reads of published questions that can return a time-sensitive one');
  for (const f of Object.keys(NOT_A_SELECTION)) assert(statements(src(f)).length > 0, `${f} reads no question any more: take it off the list`);
  assert(checked >= 7, `only ${checked} reads found: the scan is blind`);
}

// ---------------------------------------------------------------------------------------------------------- B-10
async function ruleSwitch(overrides = {}) {
  const run = async (value, { stored = false, auditFails = false, mocks = [] } = {}) => {
    const calls = [];
    const row = { id: 'q1', time_sensitive: stored, question_versions: [{ id: 'v1' }] };
    const from = (table) => {
      let op = null;
      const b = {};
      for (const m of ['select', 'eq', 'in', 'neq']) b[m] = () => b;
      for (const m of ['insert', 'update']) b[m] = (arg) => ((op = [table, m, arg]), calls.push(op), b);
      const answer = () => {
        if (op && op[0] === 'questions') row.time_sensitive = op[2].time_sensitive;
        if (op && op[0] === 'admin_audit_logs' && auditFails) return { data: null, error: { message: 'no audit' } };
        return { data: table === 'mock_questions' ? mocks.map((m) => ({ mock_test_id: m })) : table === 'questions' ? { ...row } : [], error: null };
      };
      b.maybeSingle = async () => answer();
      b.then = (f, r) => Promise.resolve(answer()).then(f, r);
      return b;
    };
    const sb = { from };
    const server = { createAdminServerSupabaseClient: () => sb, createServerSupabaseClient: async () => sb, createPublicServerSupabaseClient: () => sb };
    const S = loader({ 'server-only': {}, 'next/cache': { unstable_cache: (fn) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined }, 'next/headers': { cookies: async () => ({}), headers: async () => new Map() }, '@/lib/supabase/server': server }, overrides)(SERVICE).AdminQuestionFactoryService;
    S.requireAdmin = async () => ({ supabase: sb, userId: 'staff', userEmail: 'staff@courage-library.test' });
    return { res: await S.setTimeSensitive('q1', value), row, calls };
  };
  const on = await run(true, { mocks: ['m1', 'm1', 'm2'] });
  assert(on.res.success && on.row.time_sensitive === true && on.res.data.mocks === 2, `on: ${JSON.stringify(on.res)}`);
  const audit = on.calls.find((c) => c[0] === 'admin_audit_logs');
  assert(audit, 'no audit row');
  same([audit[2].action_type, audit[2].target_id, audit[2].old_value, audit[2].new_value], ['QUESTION_TIME_SENSITIVE_ON', 'q1', { time_sensitive: false }, { time_sensitive: true }], 'audit row');
  assert(!on.calls.some((c) => /^mock/.test(c[0])), 'a mock test was changed');
  const broken = await run(true, { auditFails: true });
  assert(!broken.res.success && broken.row.time_sensitive === false, 'the change stands without an audit row');
  const again = await run(true, { stored: true });
  assert(again.res.success && again.calls.length === 0, 'no change, but something was written');
  const act = body(overrides[QF_ACTIONS] ?? read(QF_ACTIONS), 'export async function qfSetTimeSensitiveAction');
  // RBAC-FIX R-A: the guard names its permission (was allowStaff: true) — questions.edit, which the Staff preset holds
  assert(/guardAdminAction\(\{ permission: "questions\.edit" \}\);\n\s+if \(!__auth\.ok\) return __auth;/.test(act), 'the action has no guard');
  assert(require('./lib/rbac-access-fixture.cjs').readPresets(ROOT).presets.staff.permissions.includes('questions.edit'), 'the Staff preset lacks questions.edit');
}

// ---------------------------------------------------------------------------------------------------------- B-11
const TAG_FILES = [
  // UI-3: the mock review is result-review (the old review card and client view are gone); it and practice hand the tag
  // to the answer player's stem slot — the stem itself never knows the tag (the drill passes none and does not load it)
  'app/(site)/mistakes/[id]/page.tsx', 'components/assessment/result-review.tsx', 'components/mistakes/mistake-card.tsx', 'components/practice/practice-runner.tsx', 'components/questions/past-paper-tag.tsx',
  ENGINE, PRACTICE, 'lib/questions/versions-server.ts', RESULT, 'services/mistake.service.ts',
];
function ruleStudentTag(overrides = {}) {
  const src = (f) => overrides[f] ?? read(f);
  for (const [f, re] of [
    ['components/practice/practice-runner.tsx', /<QuestionStem [^>]*tag=\{<PastPaperTag tag=\{q\.pyqTag\} \/>\}/],
    ['components/assessment/result-review.tsx', /<QuestionStem [^>]*tag=\{<PastPaperTag tag=\{q\.pyqTag\} \/>\}/],
    ['components/mistakes/mistake-card.tsx', /<PastPaperTag tag=\{mistake\.pyqTag\} \/>/],
    ['app/(site)/mistakes/[id]/page.tsx', /<PastPaperTag tag=\{mistake\.pyqTag\}/],
  ]) assert(re.test(src(f)), `${f} does not show the tag`);
  // the only student files that may know the tag: no runner of a mock or live test is among them
  same(ALL.filter((f) => !isStaffFile(f) && /PastPaperTag|pyqTag|loadPastPaperTags/.test(src(f))).sort(), [...TAG_FILES].sort(), 'files that know the tag');
  // assessment.service also feeds the mock player: only the result reads the past paper
  const a = src(RESULT);
  const at = a.indexOf('question_sources(');
  assert(at > a.indexOf('static async getTestResult') && a.indexOf('question_sources(', at + 1) === -1 && (a.match(/pyqTag: /g) || []).length === 1, 'the mock player also reads the past paper');
  assert(!ALL.some((f) => /pyqInfo=\{/.test(src(f))), 'the mock player shows the past paper');
}

// ---------------------------------------------------------------------------------------------------------- B-12
function ruleEdits(overrides = {}) {
  const { keepStoredPastPaper } = loader({ 'server-only': {} }, overrides)(AUTH);
  const stored = { sourceType: 'PYQ', pyq: { examSlug: 'ssc-cgl', year: 2026, tier: 'Tier-I', shift: '2', examDate: '2026-10-22', reference: 'SSC CGL 2026' } };
  const edit = (pyq) => keepStoredPastPaper({ sourceType: 'PYQ', pyq: { examSlug: 'ssc-cgl', year: 2026, reference: 'x', ...pyq } }, stored).pyq;
  const g = (p) => [p.examDate ?? null, p.shift ?? null, p.tier ?? null];
  same(g(edit({})), ['2026-10-22', '2', 'Tier-I'], 'an editor that does not send them keeps them');
  same(g(edit({ examDate: '2026-10-23', shift: '3' })), ['2026-10-23', '3', 'Tier-I'], 'changed');
  same(g(edit({ examDate: null, shift: null })), [null, null, 'Tier-I'], 'cleared');
  same(g(edit({ year: 2025 })), [null, null, null], 'another paper keeps nothing');
  const form = overrides[BANK] ?? read(BANK);
  assert(/formData\.append\("pyqExamDate", editPyqDate\);/.test(form) && /formData\.append\("pyqShift", editPyqShift\);/.test(form), 'the Bank form does not send date and shift');
}

// ---------------------------------------------------------------------------------------------------------- B-14
/** the importer service itself, as Generate calls it (one pasted item): the Check's errors, and what Save sends */
async function ruleGenerateShift(overrides = {}) {
  const go = async (mode, shift) => {
    const { db, sent } = importDb();
    const load = loader({ 'server-only': {} }, overrides);
    const item = { clientRef: 'q1', stem: 'Choose the word closest in meaning to "brief".', language: 'en', difficulty: 'easy', options: ['long', 'short', 'loud', 'late'].map((text, i) => ({ key: 'ABCD'[i], text })), correctKey: 'B', explanationMd: 'Brief describes something that lasts a short time, so short is closest.', sourceType: 'PYQ', pyq: { examSlug: 'ssc-cgl', year: 2026, reference: 'SSC CGL 2026', ...(shift === undefined ? {} : { shift }) } };
    const { QUESTION_CONTRACT_VERSION: contractVersion, QUESTION_SPEC_VERSION: specVersion } = load('types/question-factory.ts');
    const contextHash = 'a'.repeat(64);
    const spec = { specVersion, contractVersion, contextHash, target: { topicId: U(31), subtopicId: null, examId: U(1) }, items: [item] };
    const lookups = { ...load(IMP).createDbGateLookups(db), resolveTarget: async () => ({ ok: true, errors: [] }), resolveExamSlug: async () => U(1), rebuildContextHash: async () => contextHash };
    const r = await load(IMP).QuestionFactoryImporterService.run({ rawInput: JSON.stringify(spec), mode, origin: 'AI_EXTERNAL', actorId: U(9), supabase: db, lookups, currentYear: 2026 });
    assert(r.report.items.length === 1, `the item was not read: ${JSON.stringify(r).slice(0, 400)}`);
    return { passed: r.report.items[0].passed, errors: r.report.items[0].errors, sent };
  };
  for (const [shift, want] of [['2', '2'], ['Shift 2', '2'], ['shift-3', '3'], [' 4 ', '4'], ['5\n', '5'], [1, '1'], [2, '2'], [6, '6'], ['', null], [null, null], [undefined, null]]) {
    const check = await go('dry-run', shift);
    assert(check.passed && check.sent.length === 0, `Check refuses ${JSON.stringify(shift)}: ${check.errors.join(' | ')}`);
    const save = await go('commit', shift);
    assert(save.sent.length === 1, `Save sends nothing for ${JSON.stringify(shift)}: ${save.errors.join(' | ')}`);
    same([save.sent[0].pyq.shift, save.sent[0].authoring_metadata.pyq.shift ?? null], [want, want], `stored shift of ${JSON.stringify(shift)}`);
  }
  for (const shift of ['Morning', '0', '7', '2.5', 'Shift II', '2 (evening)', 0, 7, -2, 2.5, 22, true, [2], { n: 2 }]) {
    const check = await go('dry-run', shift);
    assert(!check.passed && check.errors.some((e) => /shift .*1 to 6/.test(e)), `Check lets ${JSON.stringify(shift)} through or gives no clear reason: ${check.errors.join(' | ')}`);
    assert((await go('commit', shift)).sent.length === 0, `Save sends ${JSON.stringify(shift)} to the database`);
  }
}

// ---------------------------------------------------------------------------------------------------------- B-13
const FIVE = ['fn_create_question_revision', 'fn_import_question_drafts', 'fn_publish_question_version', 'fn_qf_version_is_servable', 'fn_update_question_draft'];
function ruleMigration(overrides = {}) {
  const m = overrides[M174] ?? read(M174);
  const r = overrides[R174] ?? read(R174);
  const fns = (s) => [...s.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)/g)].map((x) => x[1]).sort();
  same(fns(m), FIVE, 'functions changed by 174');
  same(fns(r), FIVE, 'functions put back by the rollback');
  assert(/d0ed49f682fd6ee8d91502be28f3ae45/.test(m) && /the version freeze check changed/.test(m), '174 does not prove the freeze check');
  assert(/time_sensitive boolean NOT NULL DEFAULT false/i.test(m) && /question_sources_shift_1_6/.test(m), 'columns');
  assert(!/CREATE (?:POLICY|TABLE|TRIGGER)|DROP POLICY|ALTER POLICY|^\s*(?:GRANT|REVOKE)\b/m.test(m.replace(/--[^\n]*/g, '')), '174 changes a policy, a grant, a table or a trigger');
  assert(/q\.time_sensitive/.test(m.slice(m.indexOf('FUNCTION public.fn_qf_version_is_servable'))), 'the servable check does not know the flag');
  assert(/^-- ROLLBACK-CHAIN: run first: none$/m.test(r), 'the rollback does not state its chain');
}

(async () => {
  const run = (name, rule, list) =>
    test(name, async () => {
      await rule();
      return controls(rule, list);
    });
  await run('B-01 cells, difficulty bands, tag text', ruleCells, [
    ['150 % accepted', PAPER, '<= 100', '<= 1000'],
    ['60 % is medium', PAPER, 'pct >= 60', 'pct > 60'],
    ['shift 7 accepted', PAPER, '([1-6])$/i', '([1-9])$/i'],
    ['a future date accepted', PAPER, 'if (date > today)', 'if (false)'],
    ['an original question gets a tag', PAPER, 'r.source_type === "PYQ" && ', ''],
  ]);
  await run('B-02 an old 15-column CSV imports exactly as before', ruleOldCsv, [
    ['the flag is always sent', CSV, 'if (details.timeSensitive) item.timeSensitive = true;', 'item.timeSensitive = true;'],
    ['difficulty always from right_pct', CSV, 'details.rightPct !== null ? difficultyFromRightPct(details.rightPct)', 'true ? difficultyFromRightPct(details.rightPct ?? 0)'],
    ['an empty date refuses the row', PAPER, 'if (!s) return value<string>(null);', ''],
  ]);
  await run('B-03 the new columns reach the database, in any order', ruleNewColumns, [
    ['the date is lost', IMP, 'exam_date: item.pyq.examDate ?? null', 'exam_date: null'],
    ['the CSV difficulty wins', CSV, 'details.rightPct !== null ? difficultyFromRightPct(details.rightPct) : ', ''],
    ['the flag is lost', IMP, '...(item.timeSensitive ? { time_sensitive: true } : {}),', ''],
  ]);
  await run('B-04 wrong values refuse the row, it is not sent', ruleRefused, [
    ['errors ignored', CSV, 'if (details[i].errors.length > 0) {', 'if (false) {'],
    ['the year of the date is not checked', GATES, 'Number.isInteger(year) ? examDateProblem(item.pyq.examDate, year) : null', 'null'],
    ['no name on the page', GROUPS, '/^right_pct /', '/^never /'],
  ]);
  await run('B-05 the page: same cells for check and import, what will be stored', rulePage, [
    ['the check leaves them out', STUDIO, '    language: r.language,\n    ...optionalCells(r),\n  };', '    language: r.language,\n  };'],
    ['the import leaves them out', STUDIO, '        ...optionalCells(r),\n        explanation_ai: explanationsAreAi,\n', ''],
    ['off by default', STUDIO, 'setExplanationsAreAi] = useState(true)', 'setExplanationsAreAi] = useState(false)'],
    ['the CSV difficulty is shown', STUDIO, '{rowDifficulty(x.r)}', '{x.r.difficulty}'],
  ]);
  await run('B-06 the prompt requires an explanation in own words', rulePrompt, [
    ['blank allowed', STUDIO, 'REQUIRED for every row, at least 40 characters: why the answer is correct, in your own words.', 'Short explanation. Blank if unknown.'],
    ['copying allowed', STUDIO, 'Never copy an explanation from the source, a book or a website.', ''],
  ]);
  await run('B-07 AI mark: until approval, not inherited, can be switched off', ruleAiMark, [
    ['shown after approval', AUTH, "status === 'CHANGES_REQUESTED')", "status === 'CHANGES_REQUESTED' || status === 'APPROVED')"],
    ['a revision keeps it', SERVICE, 'base?.is_current ? withoutAiMark(stored) : stored', 'stored'],
    ['the switch does nothing', ACTIONS, 'explanation_ai === false ? null : ', ''],
  ]);
  await run('B-08 the AI mark never reaches a student', ruleStaffOnly, [
    ['in the practice payload', ENGINE, '    pyqTag,\n', '    pyqTag,\n    ...(primary as object),\n'],
    ['in a result', RESULT, 'pyqTag: sourceTag(', 'explanationIsAi: true, pyqTag: sourceTag('],
  ]);
  await run('B-09 a time-sensitive question is never selected', ruleNeverSelected, [
    ['practice loads it', PRACTICE, '\n    .eq("questions.time_sensitive", false)', ''],
    ['practice counts it', PRACTICE, '    .eq("time_sensitive", false)\n', ''],
    ['Daily 10Q picks a stale one', DAILY, "q.status === 'published' && isQuestionFresh(q, todayIst)", "q.status === 'published'"],
    ['the rule serves a stale one', FRESH, 'q.stale_after.slice(0, 10) > todayIst', 'q.stale_after.slice(0, 10) >= "0000"'],
    ['the rule serves an undated one', FRESH, "return typeof q.stale_after === 'string' && ", 'return q.stale_after == null || '],
    ['adaptive picks it', 'services/adaptive/adaptive-selection.service.ts', '.eq("questions.time_sensitive", false)', ''],
    ['remediation picks it', 'services/adaptive/adaptive-remediation.service.ts', '.eq("time_sensitive", false)', ''],
    ['the home page samples it', 'lib/landing/public-stats.server.ts', '.eq("questions.time_sensitive", false)', ''],
    ['Save to revise offers a stale one', 'app/(site)/current-affairs/actions.ts', 'qs.filter((q) => isQuestionFresh(q, today))', 'qs'],
    ['Memory Lock says a stale one is due', LOCK, 'items.filter((r) => isQuestionFresh(', 'items.filter((r) => Boolean('],
  ]);
  await run('B-10 the switch is audited and says which mocks have it', ruleSwitch, [
    ['not undone', SERVICE, 'update({ time_sensitive: q.time_sensitive })', 'update({ time_sensitive: value })'],
    ['no audit', SERVICE, "action_type: value ? 'QUESTION_TIME_SENSITIVE_ON'", "action_type: value ? 'NOTHING'"],
    ['no guard', QF_ACTIONS, 'export async function qfSetTimeSensitiveAction(questionId: string, value: boolean) {\n  const __auth = await guardAdminAction({ permission: "questions.edit" });', 'export async function qfSetTimeSensitiveAction(questionId: string, value: boolean) {\n  const __auth = { ok: true } as const;'],
  ]);
  await run('B-11 the student tag: practice, results, Mistake Vault; never in a timed mock', ruleStudentTag, [
    ['not in practice', 'components/practice/practice-runner.tsx', ' tag={<PastPaperTag tag={q.pyqTag} />} eager />', ' eager />'],
    ['not in the review', 'components/assessment/result-review.tsx', ' tag={<PastPaperTag tag={q.pyqTag} />} compact />', ' compact />'],
    ['in the mock player', 'components/assessment/question-renderer.tsx', 'export', '/* PastPaperTag */ export'],
    ['the mock player reads it', RESULT, 'static async getTestResult', 'static x = "question_sources("; static async getTestResult'],
  ]);
  await run('B-12 edits keep, change and clear date and shift', ruleEdits, [
    ['an emptied date is kept', AUTH, '...(examDate !== undefined ? { examDate } : {})', '...(examDate ? { examDate } : {})'],
    ['the stored shift is lost', AUTH, '...(shift !== undefined ? { shift } : {})', 'shift'],
    ['the form does not send the shift', BANK, 'formData.append("pyqShift", editPyqShift);', ''],
  ]);
  await run('B-14 Generate: the shift is a number 1 to 6, decided on Check', ruleGenerateShift, [
    ['not normalised', GATES, 'else item.pyq = { ...item.pyq, shift: shift.value === null ? null : String(shift.value) };', ''],
    ['not refused on Check', GATES, 'if (!shift.ok) gate.errors.push(shift.error);', 'if (!shift.ok) { /* nothing */ }'],
    ['a plain integer is refused', GATES, "!['string', 'number'].includes(typeof item.pyq.shift)", "typeof item.pyq.shift !== 'string'"],
    ['any number passes', GATES, 'const shift = parseShift(item.pyq.shift);', "const shift = typeof item.pyq.shift === 'number' ? ({ ok: true, value: item.pyq.shift, error: '' } as const) : parseShift(item.pyq.shift);"],
    ['true, a list or an object passes the type check', GATES, "gate.errors.push('shift must be a number from 1 to 6, or text like \"Shift 2\".')", 'void 0'],
  ]);
  await run('B-13 migration 174: five bodies, freeze check untouched, rollback chain', ruleMigration, [
    ['a sixth function', M174, 'DO $proof$', 'CREATE OR REPLACE FUNCTION public.fn_other() $$;\nDO $proof$'],
    ['no chain line', R174, '-- ROLLBACK-CHAIN: run first: none', '-- chain'],
    ['a new policy', M174, 'DO $proof$', 'CREATE POLICY p ON public.questions FOR SELECT USING (true);\nDO $proof$'],
  ]);
  console.log(`\nIMPORTER-POLISH-B: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
