#!/usr/bin/env node
/**
 * PASSAGE-GROUPS-P1 — offline gate (owner "go", 26 Dec 2026; decisions docs/ops/PASSAGE_GROUPS_STEP0.md §9; mockup #127).
 * The REAL rules, CSV importer, duplicate check and review code over small doubles (no network, no database). The SQL
 * behaviour itself is proved on a local PostgreSQL by scripts/db/test-passage-groups-local.cjs (27 checks) and, after the
 * apply, by the live gate; here the SQL is read as text.
 *
 *   PG-01 set rules: 2–10 rows side by side, passage text 100–6,000 characters on the first row only, key ≤ 32, past paper
 *         on the first row, same topic / exam / section / language, no pictures; a normal row is checked as before
 *   PG-02 import slices never split a set (500 random layouts), every row sent once
 *   PG-03 the importer: a set imports whole (ONE fn_import_passage_set call, the past paper inherited); one bad row skips its
 *         own set only (the other rows and sets import); the 2,000-character limit of a normal question is unchanged
 *   PG-04 broken contiguity: every row of that set is refused with a clear reason, nothing of it is sent
 *   PG-05 duplicates read the passage: "Blank 1" of another passage is NOT a duplicate (exact text and identity), a normal
 *         "Blank 1" does not block a set question, the same passage again is refused, normal duplicates unchanged
 *   PG-06 SQL (migration 190): publish together (no member published alone, no error swallowed), immutability (published
 *         content frozen, PUBLISHED → SUPERSEDED only, the link fixed), all-or-none import, least privilege (RLS on, no
 *         policy, no anon / authenticated grant, no SECURITY DEFINER), and question versions of a set are not servable
 *   PG-07 no student read path: every student read of published questions that leaves out time-sensitive questions also
 *         leaves out a question of a set; no student file reads the passage tables; the Daily 10Q pool too.
 *         PASSAGE-GROUPS P2a (owner OK by name): the mock session + result (assessment.service) and the Mistake Vault
 *         (mistake.service) read a set's passage ONLY as an embed of the question version they already hold (the pinned
 *         passage version), and the pure lib/assessment/passage-groups.ts names it in a type; nothing else
 *   PG-08 the Review drawer: guarded set actions with the same permission as one question; the drawer imports no data
 *         module; a question of a set is never selected for a bulk action or stepped to on its own
 *   PG-09 every set message of the page has its own plain name (IMPORTER-MESSAGES style)
 * Every rule also runs on broken copies (negative controls) and must fail there.
 *
 * Run: node scripts/test_passage_groups_p1.cjs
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
    console.log(`  FAIL  ${name}\n        ${String((e && e.message) || e).slice(0, 1500)}`);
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
    assert(src.split(from).length === 2, `negative control setup (${label}): "${from.slice(0, 90)}" is not once in ${file}`);
    let threw = false;
    try {
      await rule({ [file]: src.replace(from, () => to) });
    } catch {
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

const SET = 'lib/questions/passage-set.ts';
const CSV = 'services/question-factory/question-csv-importer.service.ts';
const IMP = 'services/question-factory/question-factory-importer.service.ts';
const GATES = 'services/question-factory/question-validation.service.ts';
const RULE = 'lib/questions/duplicate-rule.ts';
const GROUPS = 'lib/admin/check-groups.ts';
const SERVICE = 'services/question-factory/admin-question-factory.service.ts';
const QF_ACTIONS = 'actions/question-factory.actions.ts';
const PANEL = 'components/admin/questions/passage-set-panel.tsx';
const QUEUE = 'components/admin/questions/review-queue.tsx';
const TYPES = 'types/question-factory.ts';
const M190 = 'supabase/migrations/20261226000190_passage_groups_p1.sql';
const R190 = 'docs/database/rollback/190_rollback.sql';
const DAILY = 'services/current-affairs-daily-quiz.service.ts';
const PRACTICE = 'lib/practice/server.ts';
const STATS = 'lib/landing/public-stats.server.ts';
const LIVE_GATE = 'scripts/db/test-passage-groups-local.cjs';
const REMEDIATION = 'services/adaptive/adaptive-remediation.service.ts';
const SELECTION = 'services/adaptive/adaptive-selection.service.ts';

const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PASSAGE_1 = 'Through the summer the village waited for rain. When it finally came in July, it fell in a steady rhythm for a whole week, soaking the dry fields. The farmers changed their plans and sowed pulses.';
const PASSAGE_2 = 'The old library on the hill kept its doors open every evening. Students walked up after school, read by the tall windows and walked home in the dusk, talking about the books they had found there.';
const BLANK1 = 'Blank (1): choose the word that fits the passage.';
const opts = (a, b, c, d) => JSON.stringify({ A: a, B: b, C: c, D: d });
/** one bulk-import row (the columns of the importer's CSV) */
const row = (patch = {}) => ({
  question_text: 'Choose the word closest in meaning to "brief".', options: opts('long', 'short', 'loud', 'late'), options_type: 'text', correct_answer: 'B', difficulty: 'easy', topic: 'Synonyms',
  explanation: 'Brief describes something that lasts a short time, so short is the closest meaning.', category_id: U(1), pattern_section_id: '', section_name: 'english', question_image: '', pyq_year: '', pyq_source: '', is_active: 'true', language: 'english', ...patch,
});
/** a set of n rows with key k; the passage text and the past paper on its first row only */
const setRows = (k, n, passage = PASSAGE_1, first = {}) =>
  Array.from({ length: n }, (_, i) =>
    row({
      passage_key: k,
      passage_text: i === 0 ? passage : '',
      question_text: i === 0 ? BLANK1 : `Question ${i + 1} of set ${k}: what does the passage say about the evening?`,
      options: opts(`word ${i}a`, `word ${i}b`, `word ${i}c`, `word ${i}d`),
      explanation: `The passage says so in its own words, which is why option B fits question ${i + 1} best.`,
      ...(i === 0 ? first : {}),
    }),
  );

// ---------------------------------------------------------------------------------------------------------- PG-01
function ruleSetRules(overrides = {}) {
  const S = loader({}, overrides)(SET);
  const probs = (rows) => [...S.findPassageSets(rows).problems.entries()].map(([r, list]) => `${r}: ${list.join(' / ')}`);
  const good = S.findPassageSets([row(), ...setRows('RC-1', 3), row()]);
  same(good.sets.map((s) => [s.key, s.start, s.end, s.kind]), [['RC-1', 1, 4, 'reading']], 'a good set (rows 1 to 3, end exclusive)');
  same([...good.problems.keys()], [], 'a good set has no problem');
  same(good.setOf, [null, 0, 0, 0, null], 'the rows of the set');
  const cloze = S.findPassageSets(setRows('CL-1', 2, `${PASSAGE_1} (1) ____ and (2) ____ were the words.`));
  same(cloze.sets.map((s) => s.kind), ['cloze'], 'numbered blanks = a cloze');
  const has = (rows, re, what) => assert(probs(rows).some((p) => re.test(p)), `${what}: ${JSON.stringify(probs(rows))}`);
  has([...setRows('RC-1', 2), row(), ...setRows('RC-1', 1).map((r) => ({ ...r, passage_text: '' }))], /Rows of set RC-1 must sit together\./, 'rows apart');
  has(setRows('RC-1', 3).map((r, i) => ({ ...r, passage_text: i === 1 ? PASSAGE_1 : '' })), /The passage text of set RC-1 goes on its first row\./, 'no text on the first row');
  has(setRows('RC-1', 3, 'x'.repeat(99)), /has 99 characters; it needs 100 to 6,000\./, 'passage of 99');
  has(setRows('RC-1', 3, 'x'.repeat(6001)), /has 6,001 characters; it needs 100 to 6,000\./, 'passage of 6,001');
  same(probs(setRows('RC-1', 3, 'x'.repeat(100))), [], 'a passage of 100');
  same(probs(setRows('RC-1', 3, 'x'.repeat(6000))), [], 'a passage of 6,000');
  has(setRows('RC-1', 1), /Set RC-1 has 1 question; a set has 2 to 10\./, 'a set of 1');
  has(setRows('RC-1', 11), /Set RC-1 has 11 questions; a set has 2 to 10\./, 'a set of 11');
  same(probs(setRows('RC-1', 10)), [], 'a set of 10');
  has(setRows('A'.repeat(33), 2), /passage_key "A{33}" must be/, 'a key of 33');
  has(setRows('RC 1', 2), /passage_key "RC 1" must be/, 'a key with a space');
  same(probs(setRows('A'.repeat(32), 2)), [], 'a key of 32');
  has(setRows('RC-1', 3).map((r, i) => ({ ...r, passage_text: i === 2 ? PASSAGE_2 : r.passage_text })), /The passage text goes on the first row of set RC-1 only\./, 'text on a later row');
  has(setRows('RC-1', 3).map((r, i) => ({ ...r, pyq_year: i === 1 ? '2025' : '' })), /The past paper goes on the first row of set RC-1; the set shares it\./, 'past paper on a later row');
  has(setRows('RC-1', 3).map((r, i) => ({ ...r, topic: i === 2 ? 'Antonyms' : r.topic })), /Every row of set RC-1 needs the same/, 'mixed topics');
  has(setRows('RC-1', 3).map((r, i) => ({ ...r, question_image: i === 1 ? 'https://x/y.png' : '' })), /Pictures are not used in passage sets yet\./, 'a picture');
  has([row({ passage_text: PASSAGE_1 })], /This row has passage text but no passage_key\./, 'text without a key');
  // a normal question is checked exactly as before (no passage cells = no set problem); its limit stays 2,000
  same(probs([row(), row({ question_text: 'x'.repeat(2500) })]), [], 'normal rows are not set rows');
  const T = loader({}, overrides)(TYPES);
  same(T.QF_MAX_STEM_CHARS, 2000, 'the 2,000-character limit of a normal question');
  same([S.PASSAGE_MIN_CHARS, S.PASSAGE_MAX_CHARS, S.SET_MIN_QUESTIONS, S.SET_MAX_QUESTIONS, S.PASSAGE_KEY_MAX], [100, 6000, 2, 10, 32], 'the owner limits');
}

// ---------------------------------------------------------------------------------------------------------- PG-02
function ruleSlices(overrides = {}) {
  const S = loader({}, overrides)(SET);
  let seed = 7;
  const rnd = (n) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % n);
  for (let t = 0; t < 500; t++) {
    const setOf = [];
    let setId = 0;
    while (setOf.length < 5 + rnd(80)) {
      if (rnd(3) === 0) {
        const n = 2 + rnd(9);
        for (let i = 0; i < n; i++) setOf.push(setId);
        setId++;
      } else setOf.push(null);
    }
    const size = [5, 8, 10, 20, 25][rnd(5)];
    const bounds = S.sliceBounds(setOf.length, size, setOf);
    let at = 0;
    for (const [a, b] of bounds) {
      assert(a === at && b > a, `layout ${t}: slices are not consecutive (${JSON.stringify(bounds)})`);
      assert(b - a <= Math.max(size, 10), `layout ${t}: a slice of ${b - a} rows`);
      if (b < setOf.length && setOf[b] !== null) assert(setOf[b - 1] !== setOf[b], `layout ${t}: set ${setOf[b]} is split at row ${b}`);
      at = b;
    }
    assert(at === setOf.length, `layout ${t}: rows left out`);
  }
  return '500 layouts';
}

// ---------------------------------------------------------------------------------------------------------- PG-03 … PG-05
/** a small read-only database: the taxonomy, one exam, the bank given; it records what the import sends */
function importDb(bank = { versions: [], passages: [] }) {
  const exam = { id: U(1), title: 'SSC CGL', slug: 'ssc-cgl', is_active: true, exam_categories: { is_internal: false } };
  const subject = { id: U(11), name: 'English', slug: 'english', is_active: true };
  const tables = {
    exams: [exam],
    subjects: [subject],
    topics: [{ id: U(31), name: 'Synonyms', slug: 'synonyms', description: '', is_active: true, subject_id: U(11), subjects: subject }],
    taxonomy_node_aliases: [],
    question_versions: bank.versions,
    passage_versions: bank.passages,
    mistake_cognitive_types: [],
  };
  const sent = { sets: [], drafts: [], exactTexts: [] };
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
    if (name === 'fn_qf_find_exact_duplicates') {
      sent.exactTexts.push(...args.p_stems);
      return { data: args.p_stems.map((s, index) => ({ index, checksum: s, duplicate_version_id: null })), error: null };
    }
    if (name === 'fn_import_passage_set') {
      sent.sets.push(args.p_set);
      return { data: { success: true, batch_id: 'b', items: args.p_set.items.map((it, i) => ({ client_ref: it.client_ref, question_id: `sq${sent.sets.length}-${i}`, version_id: `sv${sent.sets.length}-${i}` })) }, error: null };
    }
    assert(name === 'fn_import_question_drafts', `unexpected rpc ${name}`);
    sent.drafts.push(...args.p_batch.items);
    return { data: { success: true, batch_id: 'b', items: args.p_batch.items.map((it, i) => ({ client_ref: it.client_ref, question_id: `q${i}`, version_id: `v${i}` })) }, error: null };
  };
  return { db: { from, rpc, storage: { from: () => ({ list: async () => ({ data: [], error: null }) }) } }, sent };
}
async function importCsv(overrides, rows, bank) {
  const { db, sent } = importDb(bank);
  const r = await loader({ 'server-only': {} }, overrides)(CSV).QuestionCsvImporterService.run({ rows, mode: 'commit', actorId: U(9), supabase: db, rowMetadata: rows.map(() => null) });
  return { rows: r.rows, sent };
}
const statusOf = (r) => r.rows.map((x) => x.status);
const why = (r) => r.rows.map((x, i) => `${i + 1} ${x.status} ${x.errors.join(' | ')}`).join('; ');

async function ruleWholeSets(overrides = {}) {
  // a normal row, a good set of 3 (past paper on its first row), a set of 3 with one bad row, a normal row
  const rows = [row(), ...setRows('RC-1', 3, PASSAGE_1, { pyq_year: '2026', pyq_source: 'ssc-cgl', exam_date: '22 Oct 2026', shift: '2' }), ...setRows('RC-2', 3, PASSAGE_2).map((r, i) => (i === 1 ? { ...r, correct_answer: 'E' } : r)), row({ question_text: 'Choose the word opposite in meaning to "early".', options: opts('late', 'soon', 'first', 'new') })];
  const r = await importCsv(overrides, rows);
  same(statusOf(r), ['IMPORTED', 'IMPORTED', 'IMPORTED', 'IMPORTED', 'REJECTED', 'REJECTED', 'REJECTED', 'IMPORTED'], `statuses (${why(r)})`);
  same(r.sent.sets.length, 1, 'ONE set call for the good set');
  const s = r.sent.sets[0];
  assert(s.passage && s.passage.key === 'RC-1' && s.passage.text === PASSAGE_1 && s.items.length === 3, `the set sent: ${JSON.stringify(s).slice(0, 300)}`);
  assert(s.passage.pyq && Number(s.passage.pyq.year) === 2026, `the passage carries the past paper: ${JSON.stringify(s.passage.pyq)}`);
  assert(s.items.every((it) => (it.pyq_year ?? it.pyq?.year ?? s.passage.pyq.year) && it.source_type === 'PYQ'), `every question inherits the past paper: ${JSON.stringify(s.items.map((it) => it.source_type))}`);
  same(r.sent.drafts.length, 2, 'the two normal rows import as before');
  // the skipped set: the bad row says its own reason; the good rows wait for their set and name the bad row
  assert(/correct|answer/i.test(r.rows[5].errors.join(' ')), `the bad row's own reason: ${r.rows[5].errors}`);
  same([r.rows[4].errors.join(' '), r.rows[6].errors.join(' ')], ['Set RC-2 is skipped because of row 6.', 'Set RC-2 is skipped because of row 6.'], 'the good rows of the skipped set');
  // the 2,000-character limit of a normal question is unchanged
  const long = await importCsv(overrides, [row({ question_text: `${'Long question '.repeat(143)}?`.slice(0, 2001) }), row({ question_text: `${'Long question '.repeat(143)}`.slice(0, 1999) + '?' })]);
  same(statusOf(long), ['REJECTED', 'IMPORTED'], `2,001 / 2,000 characters (${why(long)})`);
}

async function ruleContiguity(overrides = {}) {
  const rows = [...setRows('RC-1', 2), row(), { ...setRows('RC-1', 1)[0], passage_text: '', question_text: 'A third question of set RC-1, apart from the rest.' }];
  const r = await importCsv(overrides, rows);
  same(statusOf(r), ['REJECTED', 'REJECTED', 'IMPORTED', 'REJECTED'], `statuses (${why(r)})`);
  assert([0, 1, 3].every((i) => r.rows[i].errors.some((e) => e === 'Rows of set RC-1 must sit together.')), `every row of the set says why: ${why(r)}`);
  same(r.sent.sets.length, 0, 'nothing of the broken set is sent');
}

async function ruleDuplicates(overrides = {}) {
  const R = loader({}, overrides)(RULE);
  const S = loader({}, overrides)(SET);
  // the pure rule: another passage = another question; the same passage and question = a duplicate
  const q = { stem: BLANK1, options: [{ key: 'A', text: 'rain' }, { key: 'B', text: 'sun' }, { key: 'C', text: 'wind' }, { key: 'D', text: 'snow' }], correctKey: 'A' };
  same(R.duplicateVerdict(R.questionIdentity({ ...q, passage: PASSAGE_1 }), R.questionIdentity({ ...q, passage: PASSAGE_2 })), null, '"Blank 1" of two passages');
  same(R.duplicateVerdict(R.questionIdentity({ ...q, passage: PASSAGE_1 }), R.questionIdentity(q)), null, 'a set "Blank 1" and a normal "Blank 1"');
  assert(R.duplicateVerdict(R.questionIdentity({ ...q, passage: PASSAGE_1 }), R.questionIdentity({ ...q, passage: ` ${PASSAGE_1}  ` })), 'the same passage and question are not a duplicate');
  assert(R.duplicateVerdict(R.questionIdentity(q), R.questionIdentity(q)), 'normal duplicates are not found any more');
  assert(S.passageDuplicateText(BLANK1, PASSAGE_1) !== S.passageDuplicateText(BLANK1, PASSAGE_2) && S.passageDuplicateText(BLANK1, PASSAGE_1).includes(S.PASSAGE_MARK), 'the exact text of a set question does not carry its passage');
  // the importer over a bank with set RC-1 (PASSAGE_1, its "Blank 1") and a normal "Blank 1" with the same options
  const stored = (id, passage) => ({ id, question_id: `q-${id}`, question_text: BLANK1, question_image_url: null, content_checksum: null, question_options: q.options.map((o) => ({ option_key: o.key, option_text: o.text, option_image_url: null })), question_answers: [{ correct_option_key: 'A' }], passage_versions: passage ? { passage_text: passage } : null });
  const bank = { versions: [stored('set1', PASSAGE_1), stored('plain', null)], passages: [{ source_key: 'RC-1', passage_text: PASSAGE_1 }] };
  const sameBlank = (rows) => rows.map((r, i) => (i === 0 ? { ...r, options: opts('rain', 'sun', 'wind', 'snow'), correct_answer: 'A' } : r));
  const other = await importCsv(overrides, sameBlank(setRows('RC-9', 2, PASSAGE_2)), bank);
  same(statusOf(other), ['IMPORTED', 'IMPORTED'], `"Blank 1" of another passage imports (${why(other)})`);
  assert(other.sent.exactTexts.includes(S.passageDuplicateText(BLANK1, PASSAGE_2)), 'the exact lookup does not read the passage');
  const again = await importCsv(overrides, sameBlank(setRows('RC-1', 2, PASSAGE_1)), bank);
  same(statusOf(again), ['REJECTED', 'REJECTED'], `the same passage again is refused (${why(again)})`);
  assert(/This passage is already in the bank: set RC-1\./.test(again.rows[0].errors.join(' ')), `the reason names the set: ${why(again)}`);
  const plain = await importCsv(overrides, [row({ question_text: BLANK1, options: opts('rain', 'sun', 'wind', 'snow'), correct_answer: 'A' })], bank);
  same(statusOf(plain), ['REJECTED'], `a normal duplicate is still refused (${why(plain)})`);
}

// ---------------------------------------------------------------------------------------------------------- PG-06
const sqlCode = (s) => s.replace(/--[^\n]*/g, '');
const fnBody = (sql, name) => {
  const i = sql.indexOf(`CREATE FUNCTION public.${name}(`);
  assert(i >= 0, `${name} is missing`);
  const start = sql.indexOf('AS $$', i);
  return sql.slice(start, sql.indexOf('$$;', start + 5));
};
function ruleSql(overrides = {}) {
  const sql = sqlCode(overrides[M190] ?? read(M190));
  // least privilege
  assert(!/SECURITY DEFINER/.test(sql), 'a SECURITY DEFINER function in 190');
  for (const t of ['passages', 'passage_versions']) {
    assert(new RegExp(`ALTER TABLE public\\.${t} ENABLE ROW LEVEL SECURITY;`).test(sql), `RLS is not on for ${t}`);
    assert(new RegExp(`REVOKE ALL ON public\\.${t} FROM PUBLIC, anon, authenticated;`).test(sql), `${t} is not revoked from the clients`);
  }
  assert(!/CREATE POLICY/.test(sql), 'a policy opens a passage table to a client');
  assert(!/GRANT [^;]*\bTO\b[^;]*\b(anon|authenticated|PUBLIC)\b/i.test(sql), 'a grant to a client role');
  assert(/EXECUTE format\('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f\);/.test(sql) && /EXECUTE format\('GRANT EXECUTE ON FUNCTION %s TO service_role', f\);/.test(sql), 'the new functions are not service_role only');
  // all or none: no set function swallows an error
  for (const fn of ['fn_import_passage_set', 'fn_transition_passage_set', 'fn_publish_passage_set', 'fn_save_passage_set']) assert(!/EXCEPTION\s+WHEN/i.test(fnBody(sql, fn)), `${fn} catches an error (a set could be saved in part)`);
  // publish together
  const pub = fnBody(sql, 'fn_publish_passage_set');
  const iApproved = pub.indexOf("IF v_pv.lifecycle_status <> 'APPROVED' THEN");
  const iWhole = pub.indexOf('PERFORM public.fn_qf_passage_set_whole(p_passage_version_id);');
  const iLoop = pub.indexOf('FOR v_qv IN SELECT id FROM public.question_versions WHERE passage_version_id = p_passage_version_id ORDER BY passage_position LOOP');
  assert(iApproved > 0 && iWhole > iApproved && iLoop > iWhole && /PERFORM public\.fn_publish_question_version\(v_qv\.id, p_actor\);/.test(pub), 'the set is not published whole (APPROVED, whole, then every question)');
  const move = fnBody(sql, 'fn_transition_passage_set');
  assert(/PERFORM public\.fn_qf_passage_set_whole\(p_passage_version_id\);/.test(move) && /PERFORM public\.fn_transition_question_version\(v_qv\.id, p_to, p_actor, p_notes,/.test(move), 'the set is not reviewed whole');
  assert(/IF p_to = 'APPROVED' AND COALESCE\(\(p_checklist->>'passage_checked'\)::boolean, false\) IS NOT TRUE THEN/.test(move), 'a set is approved without the passage check');
  // a question of a set alone: refused
  const guard = fnBody(sql, 'fn_qf_passage_link_guard');
  assert(/RAISE EXCEPTION 'QF_PASSAGE_SET_ONLY: the passage of a question version cannot change'/.test(guard), 'the link of a question version can change');
  assert(/RAISE EXCEPTION 'QF_PASSAGE_SET_ONLY: a question of a passage set is reviewed, published and edited with its whole set'/.test(guard), 'a question of a set moves alone');
  assert(/current_setting\('app\.qf_passage_set_write', true\)/.test(guard), 'the guard does not read the set-write switch');
  // immutability
  const pv = fnBody(sql, 'fn_passage_versions_integrity');
  assert(/RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: content of % passage version % is frozen'/.test(pv), 'published passage content is not frozen');
  assert(/RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: % -> % is not allowed'/.test(pv), 'a published passage can move anywhere');
  assert(/RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: % passage version % cannot be deleted'/.test(pv), 'a reviewed passage version can be deleted');
  // not servable in P1
  const serv = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.fn_qf_version_is_servable'), sql.indexOf('$$;', sql.indexOf('CREATE OR REPLACE FUNCTION public.fn_qf_version_is_servable')));
  assert(/AND \(q\.time_sensitive OR v\.passage_version_id IS NOT NULL\)\);/.test(serv), 'a question of a set is servable');
  // the rollback refuses while sets exist and restores the 174 body
  const rb = read(R190);
  assert(/fd44ee47aa0981d9b678ab9cbc03babf/.test(rb) && /passage/i.test(rb), 'the rollback does not restore the 174 servable body');
}

// ---------------------------------------------------------------------------------------------------------- PG-07
function walk(dir) {
  const out = [];
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return out;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name !== 'node_modules' && !e.name.startsWith('.')) out.push(...walk(rel));
    } else if (/\.(ts|tsx)$/.test(e.name)) out.push(rel);
  }
  return out;
}
const ALL = ['app', 'components', 'lib', 'services', 'actions'].flatMap((d) => walk(d));
const isStaffFile = (f) => /(^|\/)admin|fixture|^services\/question-factory\/|^actions\/question-factory|^types\/database/.test(f);
const statements = (src) => [...src.matchAll(/\.from\(["'](questions|question_versions)["']\)/g)].map((m) => ({ table: m[1], text: src.slice(m.index, src.indexOf(';', m.index)) }));
// PASSAGE-GROUPS P2a: the only student-facing passage readers — file → the exact number of pinned-version embeds
const P2A_EMBED = 'passage_versions(title, passage_text, passages(kind))';
const P2A_READERS = { 'services/assessment.service.ts': 2, 'services/mistake.service.ts': 1, 'lib/assessment/passage-groups.ts': 0 };
// PASSAGE-GROUPS P2b (migration 194, owner OK by name, #175): practice (whole sets) and the landing count may return a set
// question — ONLY through these exact selects, and only while the same file keeps every published-passage guard below.
const P2B_SET_READS = {
  'lib/practice/server.ts': {
    selects: [
      'id, question_id, passage_version_id, passage_position, questions!inner(status, time_sensitive, exam_id, canonical_topic_id), passage_versions!inner(language, question_count, is_current, lifecycle_status, passages!inner(status))',
      'id, canonical_topic_id, question_versions!inner(id, passage_version_id)',
      'id, passage_versions(title, passage_text, question_count, is_current, lifecycle_status, passages(kind, status))',
      'id, question_id, language, question_text, question_image_url, options_type, passage_version_id, passage_position, passage_versions(title, passage_text, question_count, is_current, lifecycle_status, passages(kind, status)), question_options(option_key, option_text, option_image_url, order_index), questions!inner(canonical_topic_id, status, time_sensitive, question_sources(source_type, exam_name, year, exam_date, shift))',
    ],
    guards: [
      'if (!pv || !pv.is_current || pv.lifecycle_status !== "PUBLISHED" || one(pv.passages)?.status !== "published") continue;',
      'if (!group || out[group] || !pv || !pv.is_current || pv.lifecycle_status !== "PUBLISHED" || one(pv.passages)?.status !== "published") continue;',
      'passageServable: Boolean(pv && pv.is_current && pv.lifecycle_status === "PUBLISHED" && one(pv.passages)?.status === "published"),',
      'if (primary.passageVersionId && !primary.passageServable) return null;',
    ],
  },
  'lib/landing/public-stats.server.ts': {
    selects: ['id, canonical_topic_id, question_versions!inner(id, passage_version_id, passage_versions(is_current, lifecycle_status, passages(status)))'],
    guards: ['return Boolean(pv && pv.is_current && pv.lifecycle_status === "PUBLISHED" && pa?.status === "published");', '&& onPublishedPassage(q.question_versions)).length;'],
  },
};
const countOf = (s, t) => s.split(t).length - 1;
function ruleNoStudentPath(overrides = {}) {
  const src = (f) => overrides[f] ?? read(f);
  const open = [];
  let checked = 0;
  for (const f of ALL.filter((x) => !isStaffFile(x))) {
    const s0 = src(f);
    let code0 = s0.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
    if (f in P2A_READERS) {
      const n = code0.split(P2A_EMBED).length - 1;
      if (n !== P2A_READERS[f]) open.push(`${f}: ${n} pinned-version passage embeds (want ${P2A_READERS[f]})`);
      code0 = code0.split(P2A_EMBED).join('');
      if (P2A_READERS[f] === 0) {
        if (/\.from\(|\.rpc\(/.test(code0)) open.push(`${f}: the pure passage module reads the database`);
        code0 = code0.replace(/\bpassage_versions\b/g, ''); // property names of the embed row type only
      }
    }
    const p2b = P2B_SET_READS[f];
    if (p2b) {
      for (const g of p2b.guards) if (countOf(code0, g) !== 1) open.push(`${f}: published-passage guard found ${countOf(code0, g)}× (want 1): ${g.slice(0, 70)}`);
      for (const t of p2b.selects) {
        if (countOf(code0, t) !== 1) open.push(`${f}: pinned P2b select found ${countOf(code0, t)}× (want 1): ${t.slice(0, 70)}`);
        code0 = code0.split(t).join('');
      }
      // the rows of the pinned selects carry passage_versions as a property (r.passage_versions, a type field); a
      // .from("passage_versions") or a new embed (passage_versions(…)) is still caught below
      code0 = code0.replace(/\.passage_versions\b|\bpassage_versions(?=\??:)/g, '');
    }
    if (/passage_versions|\.from\(["']passages["']\)|fn_(?:import|transition|publish|save)_passage_set/.test(code0)) open.push(`${f}: reads a passage table or set function`);
    for (const s of statements(s0)) {
      const published = (s.table === 'questions' ? /\.eq\(["']status["'], ["']published["']\)/ : /\.eq\(["']questions\.status["'], ["']published["']\)/).test(s.text);
      const selection = /\.eq\(["'](?:questions\.)?time_sensitive["'], false\)/.test(s.text);
      if (!published || !selection) continue;
      checked++;
      if (p2b && p2b.selects.some((t) => s.text.includes(t))) continue; // a pinned P2b read: its guards are pinned above
      const filter = s.table === 'questions' ? /\.is\(["']question_versions\.passage_version_id["'], null\)/ : /\.is\(["']passage_version_id["'], null\)/;
      if (!filter.test(s.text)) open.push(`${f}: ${s.text.slice(0, 90).replace(/\s+/g, ' ')}`);
    }
  }
  same(open, [], 'student reads that can return a question of a passage set');
  assert(checked >= 7, `only ${checked} student selections found: the scan is blind`);
  const pools = src(DAILY).split('`').filter((t) => /JOIN public\.questions q /.test(t) && /q\.status = 'published'/.test(t));
  assert(pools.length >= 1 && pools.every((t) => /AND qv\.passage_version_id IS NULL/.test(t)), `the Daily 10Q pool can pick a question of a set (${pools.length} pools)`);
  return `${checked} student selections + the Daily 10Q pool; mocks, drills and answers go through fn_qf_version_is_servable (PG-06)`;
}

// ---------------------------------------------------------------------------------------------------------- PG-08
function bodyOf(src, head) {
  const i = src.indexOf(head);
  if (i < 0) return null;
  const open = src.indexOf('{', src.indexOf(')', i));
  let d = 0;
  for (let k = open; k < src.length; k++) {
    if (src[k] === '{') d++;
    else if (src[k] === '}' && --d === 0) return src.slice(i, k + 1);
  }
  return null;
}
function ruleDrawer(overrides = {}) {
  const src = (f) => overrides[f] ?? read(f);
  const acts = src(QF_ACTIONS);
  const want = { qfGetPassageSetAction: 'questions.view', qfSubmitSetForReviewAction: 'questions.edit', qfApproveSetAction: 'questions.review', qfRequestSetChangesAction: 'questions.review', qfRejectSetAction: 'questions.review', qfPublishSetAction: 'questions.publish', qfSaveSetAction: 'questions.edit' };
  // (qfSetTimeSensitiveAction is the IMPORTER-POLISH-B switch, not a set action)
  const found = [...acts.matchAll(/export async function (qf\w*Set\w*Action)\(/g)].map((m) => m[1]).filter((n) => n !== 'qfSetTimeSensitiveAction').sort();
  same(found, Object.keys(want).sort(), 'the set actions');
  for (const [fn, perm] of Object.entries(want)) {
    const b = bodyOf(acts, `export async function ${fn}(`);
    assert(b && new RegExp(`\\) \\{\\n  const __auth = await guardAdminAction\\(\\{ permission: "${perm.replace('.', '\\.')}" \\}\\);\\n  if \\(!__auth\\.ok\\) return __auth;`).test(b), `${fn}: not guarded first with ${perm}`);
    assert(/sanitizeActionResult\(/.test(b), `${fn}: the result is not sanitized`);
  }
  const svc = src(SERVICE);
  for (const m of ['static async getPassageSet(', 'static submitSetForReview(', 'static requestSetChanges(', 'static rejectSet(', 'static approveSet(', 'static publishSet(', 'static saveSet(']) {
    const b = bodyOf(svc, m);
    assert(b && /return this\.guard\(/.test(b), `${m} does not check the permission again (this.guard)`);
  }
  for (const [rpc, n] of [["rpc('fn_transition_passage_set'", 1], ["rpc('fn_publish_passage_set'", 1], ["rpc('fn_save_passage_set'", 1]]) same((svc.match(new RegExp(rpc.replace(/[()]/g, '\\$&'), 'g')) || []).length, n, `calls of ${rpc}`);
  assert(/await this\.auditSet\(ctx, `QF_SET_TRANSITION_\$\{to\}`/.test(svc) && /await this\.auditSet\(ctx, 'QF_SET_PUBLISH'/.test(svc) && /await this\.auditSet\(ctx, data\.mode === 'revision' \? 'QF_SET_NEW_VERSION' : 'QF_SET_EDIT_DRAFT'/.test(svc), 'a set decision writes no audit row');
  assert(/const gated = await this\.gateSingleItem\(ctx, \{ \.\.\.sent, language: [^\n]+, info\.questionId, text\);/.test(svc), 'an edited set question is not checked with its passage');
  const panel = src(PANEL);
  assert(/^"use client";/.test(panel), 'the drawer is not a client component');
  const imports = [...panel.matchAll(/^import [\s\S]*? from "([^"]+)";$/gm)].map((m) => m[1]);
  assert(imports.every((m) => /^(react|@\/actions\/question-factory\.actions|@\/types\/question-factory|@\/lib\/questions\/passage-set|@\/components\/admin\/studio\/studio-drawer|@\/components\/admin\/studio\/studio-page|@\/components\/admin\/questions\/question-ui|@\/components\/questions\/underline-text|@\/components\/ui\/dialog)$/.test(m)), `drawer imports: ${imports.join(', ')}`);
  assert(!/supabase|SERVICE_ROLE|services\//.test(panel), 'the drawer reaches the database');
  assert(/const canApprove = approvable && allTicked && \(set\?\.blocking\.length \?\? 0\) === 0 && !isPending;/.test(panel) && /disabled=\{!canApprove\}/.test(panel) && !/defaultChecked/.test(panel), 'Approve set without every check ticked');
  const queue = src(QUEUE);
  assert(/const shownIds = shown\.filter\(\(i\) => !i\.passageSet\)\.map\(\(i\) => i\.versionId\);/.test(queue), 'J / K steps to a question of a set');
  assert(/const rejectable = shown\.filter\(\(i\) => !i\.passageSet && canSelect\(i\.lifecycleStatus\)\);/.test(queue), 'a question of a set can be selected for a bulk action');
  assert(/const seenIds = isAdmin \? items\.filter\(\(i\) => !i\.passageSet && /.test(queue), 'Approve all seen can approve a question of a set');
  const types = src(TYPES);
  const ref = types.slice(types.indexOf('export interface QuestionPassageSetRef {'), types.indexOf('}', types.indexOf('export interface QuestionPassageSetRef {')));
  assert(ref && !/correct|explanation|options|answer|passageText/i.test(ref), 'a list row carries the answer or the passage');
}

// ---------------------------------------------------------------------------------------------------------- PG-09
/** P1-LIVE-OWN-ROWS (owner 27 Dec 2026): no passage count is compared with a fixed number; P-3 / P-9 use their BEFORE. */
function ruleOwnRows(overrides = {}) {
  const src = overrides[LIVE_GATE] ?? read(LIVE_GATE);
  const absolute = src.match(/\b(?:pc|passageCounts\(\)\))\.pv?\s*===\s*\d+/g) || [];
  assert(absolute.length === 0, `passage counts compared with a fixed number: ${absolute.join(' | ')}`);
  assert(/const pcBefore = await passageCounts\(\);\s*\n\s*const bad = await importSet\(/.test(src) && src.includes('pc.p === pcBefore.p && pc.pv === pcBefore.pv'), 'P-3 does not compare with its own BEFORE');
  assert(/'P-9': async \(\) => \{\s*\n\s*const pcBefore = await passageCounts\(\);/.test(src) && src.includes('(await passageCounts()).pv === pcBefore.pv + 1'), 'P-9 does not compare with its own BEFORE');
  return 'P-3 delta 0, P-9 delta +1; no fixed passage count';
}
function ruleNames(overrides = {}) {
  const G = loader({}, overrides)(GROUPS);
  const S = loader({}, overrides)(SET);
  const facts = { row: 4, stem: 'x', reasons: [] };
  const messages = [
    'Rows of set RC-1 must sit together.',
    'The passage text of set RC-1 goes on its first row.',
    'The passage of set RC-1 has 99 characters; it needs 100 to 6,000.',
    'Set RC-1 has 1 question; a set has 2 to 10.',
    'passage_key "A B" must be up to 32 letters, digits, - or _.',
    'passage_kind must be reading or cloze.',
    'The passage text goes on the first row of set RC-1 only.',
    'The past paper goes on the first row of set RC-1; the set shares it.',
    'Every row of set RC-1 needs the same topic.',
    'Pictures are not used in passage sets yet.',
    'This row has passage text but no passage_key.',
    S.waitsForSetReason('RC-1', [6]),
    S.waitsForSetReason('RC-1', [3, 5, 7]),
    'This passage is already in the bank: set RC-1.',
    'Set RC-1 is skipped: a set imports whole or not at all.',
  ];
  const keys = messages.map((m) => G.nameProblem(m, facts).key);
  const unnamed = messages.filter((m, i) => !/^set-/.test(keys[i]));
  same(unnamed, [], 'set messages without their own name');
  same(S.waitsForSetReason('RC-1', [3, 5, 7]), 'Set RC-1 is skipped because of rows 3, 5 and 7.', 'the waiting reason');
  // IMPORTER-PASSAGE-COPY (owner, 27 Dec 2026): the owner's new words, now that sets are live (pinned in full by IMPORTER-PASSAGE-COPY)
  same(G.PASSAGE_NOTE, 'This question carries a long passage. Put the passage in passage_text (first row of the set) and give each question of the passage the same passage_key.', 'the owner words of PASSAGE_NOTE');
  return `${messages.length} messages`;
}

(async () => {
  await test('PG-01 set rules: side by side, 100–6,000 characters on the first row, 2–10 questions, key ≤ 32, past paper on the first row', async () => {
    ruleSetRules();
    return controls(ruleSetRules, [
      ['passage limit 99', SET, 'export const PASSAGE_MIN_CHARS = 100;', 'export const PASSAGE_MIN_CHARS = 99;'],
      ['a set of 11', SET, 'export const SET_MAX_QUESTIONS = 10;', 'export const SET_MAX_QUESTIONS = 11;'],
      ['the normal limit raised', TYPES, 'export const QF_MAX_STEM_CHARS = 2000;', 'export const QF_MAX_STEM_CHARS = 6000;'],
    ]);
  });
  await test('PG-02 import slices never split a set', async () => {
    const note = ruleSlices();
    const c = await controls(ruleSlices, [['a slice cuts a set', SET, 'export function sliceBounds(total: number, size: number, setOf: ReadonlyArray<number | null>): Array<[number, number]> {', 'export function sliceBounds(total: number, size: number, setOf: ReadonlyArray<number | null>): Array<[number, number]> {\n  if (total > 0) return Array.from({ length: Math.ceil(total / size) }, (_, i) => [i * size, Math.min(total, (i + 1) * size)] as [number, number]);']]);
    return `${note}; ${c}`;
  });
  await test('PG-03 a set imports whole (one call, past paper inherited); one bad row skips only its set; normal limit 2,000', async () => {
    await ruleWholeSets();
    return controls(ruleWholeSets, [
      ['the good rows of a bad set import', IMP, "if (report.items.length !== spec.items.length || report.items.some((i) => !i.passed || !i.normalizedItem)) {", 'if (report.items.length !== spec.items.length) {'],
    ]);
  });
  await test('PG-04 broken contiguity: every row of the set refused with a clear reason, nothing sent', async () => {
    await ruleContiguity();
    return 'rows 1, 2 and 4 refused; the normal row between imports';
  });
  await test('PG-05 duplicates read the passage: cross-passage "Blank 1" is not a duplicate; the same passage again is refused', async () => {
    await ruleDuplicates();
    return controls(ruleDuplicates, [
      ['the passage left out of the identity', RULE, 'if ((a.passage ?? "") !== (b.passage ?? "")) return null;', ''],
      ['the passage left out of the exact text', SET, '  return `${stem}${PASSAGE_MARK}${passageText.trim()}`;', '  return stem;'],
    ]);
  });
  await test('PG-06 SQL 190: publish together, all or none, immutability, least privilege, not servable', async () => {
    ruleSql();
    return controls(ruleSql, [
      ['a SECURITY DEFINER set function', M190, 'CREATE FUNCTION public.fn_publish_passage_set(p_passage_version_id UUID, p_actor UUID)\nRETURNS JSONB\nLANGUAGE plpgsql\nSECURITY INVOKER', 'CREATE FUNCTION public.fn_publish_passage_set(p_passage_version_id UUID, p_actor UUID)\nRETURNS JSONB\nLANGUAGE plpgsql\nSECURITY DEFINER'],
      ['a policy for students', M190, 'ALTER TABLE public.passage_versions ENABLE ROW LEVEL SECURITY;', 'ALTER TABLE public.passage_versions ENABLE ROW LEVEL SECURITY;\nCREATE POLICY p ON public.passage_versions FOR SELECT TO authenticated USING (true);'],
      ['a grant to students', M190, 'GRANT ALL ON public.passages TO service_role;', 'GRANT ALL ON public.passages TO service_role;\nGRANT SELECT ON public.passages TO authenticated;'],
      ['publish skips a failing question', M190, '        PERFORM public.fn_publish_question_version(v_qv.id, p_actor);\n    END LOOP;', '        BEGIN PERFORM public.fn_publish_question_version(v_qv.id, p_actor); EXCEPTION WHEN OTHERS THEN NULL; END;\n    END LOOP;'],
      ['published before APPROVED is checked', M190, "    IF v_pv.lifecycle_status <> 'APPROVED' THEN\n        RAISE EXCEPTION 'QF_ILLEGAL_TRANSITION: only an APPROVED set can be published", "    IF v_pv.lifecycle_status = 'REJECTED' THEN\n        RAISE EXCEPTION 'QF_ILLEGAL_TRANSITION: only an APPROVED set can be published"],
      ['servable for a set', M190, 'AND (q.time_sensitive OR v.passage_version_id IS NOT NULL));', 'AND q.time_sensitive);'],
    ]);
  });
  await test('PG-07 no student read path: every student selection leaves a question of a set out; no student file reads the passage tables', async () => {
    const note = ruleNoStudentPath();
    const c = await controls(ruleNoStudentPath, [
      // PASSAGE-GROUPS P2b (owner OK by name, #175): the five P2b controls replace "practice serves a set question"
      ['practice without the published-passage check', PRACTICE, 'if (!pv || !pv.is_current || pv.lifecycle_status !== "PUBLISHED" || one(pv.passages)?.status !== "published") continue;', 'if (!pv) continue;'],
      ['practice shows a set question on an unpublished passage', PRACTICE, 'if (primary.passageVersionId && !primary.passageServable) return null;', ''],
      ['practice widens a P2b select', PRACTICE, '"id, canonical_topic_id, question_versions!inner(id, passage_version_id)"', '"id, canonical_topic_id, question_versions!inner(id, passage_version_id, passage_versions(passage_text))"'],
      ['practice adds a new unfiltered student read', PRACTICE, '/** PASSAGE-GROUPS P2b: a set counts as its n questions', 'const extra = (sb: any) => sb.from("questions").select("id").eq("status", "published").eq("time_sensitive", false);\n/** PASSAGE-GROUPS P2b: a set counts as its n questions'],
      ['the landing count without onPublishedPassage', STATS, '&& onPublishedPassage(q.question_versions)).length;', ').length;'],
      ['a P2b file reads the passage table directly', PRACTICE, '/** PASSAGE-GROUPS P2b: a set counts as its n questions', 'const P = (sb: any) => sb.from("passage_versions");\n/** PASSAGE-GROUPS P2b: a set counts as its n questions'],
      ['adaptive selection serves a set question', SELECTION, '      .is("passage_version_id", null) // PASSAGE-GROUPS P1', '      // PASSAGE-GROUPS P1'],
      ['public samples show a set question', STATS, '        .is("passage_version_id", null), // PASSAGE-GROUPS P1 / P2b', '        , // PASSAGE-GROUPS P1 / P2b'],
      ['Daily 10Q picks a set question', DAILY, '        AND qv.passage_version_id IS NULL\n', ''],
      ['a student file reads the passages', 'lib/practice/engine.ts', '/**\n * F2 topic practice (decision #79)', 'const P = (sb: any) => sb.from("passage_versions");\n/**\n * F2 topic practice (decision #79)'],
      ['a P2a reader reads the passage table directly', 'services/mistake.service.ts', 'async function loadPassagesOfVersions(', 'const P2 = (sb: any) => sb.from("passages");\nasync function loadPassagesOfVersions('],
      ['a P2a reader adds a third embed', 'services/assessment.service.ts', 'export interface ActiveTestQuestion {', 'const X = "passage_versions(title, passage_text, passages(kind))";\nexport interface ActiveTestQuestion {'],
      ['the pure passage module reads the database', 'lib/assessment/passage-groups.ts', 'export type PassageKind', 'const R = (sb: any) => sb.from("question_versions");\nexport type PassageKind'],
    ]);
    return `${note}; ${c}`;
  });
  await test('PG-08 the Review drawer: guarded set actions, same permissions as one question; no data module; never a single question of a set', async () => {
    ruleDrawer();
    return controls(ruleDrawer, [
      ['set save open to viewers', QF_ACTIONS, 'export async function qfSaveSetAction(passageVersionId: string, edit: { title: string | null; text: string; items: Array<QuestionAuthoringItem & { position: number }> }) {\n  const __auth = await guardAdminAction({ permission: "questions.edit" });', 'export async function qfSaveSetAction(passageVersionId: string, edit: { title: string | null; text: string; items: Array<QuestionAuthoringItem & { position: number }> }) {\n  const __auth = await guardAdminAction({ permission: "questions.view" });'],
      ['set reject without the guard', QF_ACTIONS, 'export async function qfRejectSetAction(passageVersionId: string, notes: string) {\n  const __auth = await guardAdminAction({ permission: "questions.review" });\n  if (!__auth.ok) return __auth;\n', 'export async function qfRejectSetAction(passageVersionId: string, notes: string) {\n'],
      ['bulk select a set question', QUEUE, 'const rejectable = shown.filter((i) => !i.passageSet && canSelect(i.lifecycleStatus));', 'const rejectable = shown.filter((i) => canSelect(i.lifecycleStatus));'],
      ['the drawer reads the database', PANEL, 'import { Dialog } from "@/components/ui/dialog";', 'import { Dialog } from "@/components/ui/dialog";\nimport { createAdminServerSupabaseClient } from "@/lib/supabase/server";'],
      ['an edit checked without its passage', SERVICE, 'info.stored, info.questionId, text);', 'info.stored, info.questionId);'],
    ]);
  });
  await test('PG-09 every set message has its own plain name', async () => {
    const note = ruleNames();
    const c = await controls(ruleNames, [['a set message without a name', GROUPS, '  [/^Rows of set [\\s\\S]* must sit together/', '  [/^Rows of set NEVER/']]);
    return `${note}; ${c}`;
  });

  await test('PG-10 the live gate compares passage-table counts only with its own BEFORE (P1-LIVE-OWN-ROWS: the live tables hold real sets)', async () => {
    const note = ruleOwnRows();
    const c = await controls(ruleOwnRows, [
      ['P-3 back to an absolute 0', LIVE_GATE, 'pc.p === pcBefore.p && pc.pv === pcBefore.pv', 'pc.p === 0 && pc.pv === 0'],
      ['P-9 back to an absolute 1', LIVE_GATE, '(await passageCounts()).pv === pcBefore.pv + 1', '(await passageCounts()).pv === 1'],
    ]);
    return `${note}; ${c}`;
  });

  console.log(`\nPASSAGE-GROUPS-P1: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
