#!/usr/bin/env node
/**
 * IMPORTER-FIXPACK (owner's live test, 17 Dec 2026) — offline gate. No database, no network: the REAL modules run on fixtures.
 *   FIX-EXAM   F3 a past paper's exam by name or slug, any case or spacing → its slug; unknown = "Wrong exam" (F4); F17 the Edit form
 *              reads the same rule; F5 a PYQ of another exam imports with "PYQ from …"; F1 step 3 shows the exam's name; the
 *              ROUND TRIP: the prompt's pyq_source passes Gate 4
 *   FIX-DUP    the owner's duplicate rule (exact = same wording + figures + option set + right answer; same options with another
 *              answer = "Conflicting answer"; look-alikes import with a warning): the synonym / antonym of ABATE pair, the odd-one-out
 *              pair, the picture-option pair — in the shared rule, in Gate 5 (bank, other topic, batch), and in step 3 across
 *              slices (F7); F11 a row that fails Gate 1 still says "Already in bank"; F12 the existing question's text + a Bank link,
 *              no version id; fail closed when the stored copy cannot be compared
 *   FIX-F8     a short row: "This row is incomplete: 12 of 19 columns", nothing else; the SERVER counts the cells from the CSV text
 *   FIX-MSG    F13 the result shows each skipped row's first real reason; F25 the Why line names rows and specific labels;
 *              F2 "CSV format ✓" + "All N rows have the right columns."
 *   FIX-IMG    F22 a marker keeps its slot when a later row reuses it; F24 only the later row is flagged; F23 one picture rule
 *   FIX-LANG   F27 each row's language + a script mismatch warning; F28 a Hindi row in an English-only section
 *   FIX-TOPIC  F6 a topic matched with singular / plural and any case
 *   FIX-HEAD   F26 the header names exam · section, may show the CSV's, never sets the section rows import into
 *   FIX-175    migration 175: CREATE OR REPLACE of 3 functions only; each body = its 174 body + the duplicate check only; no data
 *              change; the rollback = the 174 bodies; the local-PG gate pins the same md5s
 *   FIX-NEG    still refused: script / HTML, broken options JSON, an answer outside A–D, < 4 options, a bad shift / date / right_pct
 *   N-*        negative controls: each weakened rule must fail its check
 * Usage: node scripts/test_importer_fixpack.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co';
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const RULE = 'lib/questions/duplicate-rule.ts';
const EXAM = 'lib/questions/exam-ref.ts';
const PLURAL = 'lib/taxonomy/plural.ts';
const LANG = 'lib/admin/row-language.ts';
const CHECK = 'lib/admin/bulk-check.ts';
const GROUPS = 'lib/admin/check-groups.ts';
const MARKERS = 'lib/admin/image-markers.ts';
const PARSER = 'lib/admin/csv-parser.ts';
const VIEW = 'components/admin/questions/bulk-check-view.tsx';
const SKIPPED = 'components/admin/questions/bulk-skipped-rows.tsx';
const PLAIN = 'components/admin/questions/plain-message.ts';
const STUDIO = 'components/admin/admin-bulk-import-studio.tsx';
const SLOTS = 'components/admin/questions/bulk-image-slots.tsx';
const GATES = 'services/question-factory/question-validation.service.ts';
const CSV = 'services/question-factory/question-csv-importer.service.ts';
const RESOLVER = 'services/question-factory/question-taxonomy-resolver.ts';
const IMPORTER = 'services/question-factory/question-factory-importer.service.ts';
const ACTIONS = 'app/(site)/admin/actions.ts';
const M174 = 'supabase/migrations/20261217000174_past_paper_details.sql';
const M175 = 'supabase/migrations/20261218000175_duplicate_option_set.sql';
const R175 = 'docs/database/rollback/175_rollback.sql';
const LOCAL = 'scripts/db/test-importer-fixpack-local.cjs';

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
    const changed = src.replace(from, () => to);
    let threw = null;
    try {
      await rule({ [file]: changed });
    } catch (e) {
      threw = e;
    }
    assert(threw, `negative control did not fire: ${what}`);
    assert(!(threw instanceof ReferenceError || threw instanceof SyntaxError), `control "${what}" only broke the source: ${threw.message}`);
  }
  return `${list.length} controls`;
}

// ------------------------------------------------------------------------------------------------------------ fixtures
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const QID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const pic = (ch) => `https://projectref.supabase.co/storage/v1/object/public/question-images/questions/${ch.repeat(64)}.webp`;
const KEYS = ['A', 'B', 'C', 'D'];
const q = (stem, options, correctKey = 'A', figure = null) => ({
  stem, question_image_url: figure,
  options: options.map((o, i) => (typeof o === 'string' ? { key: KEYS[i], text: o, option_image_url: null } : { key: KEYS[i], text: '', option_image_url: pic(o.img) })),
  correctKey,
});
const ABATE = ['lessen', 'increase', 'praise', 'hide'];
const SYN = q('Choose the synonym of ABATE.', ABATE, 'A');
const ANT = q('Choose the antonym of ABATE.', ABATE, 'B');
const ODD1 = q('Find the odd one out.', ['apple', 'mango', 'carrot', 'banana'], 'C');
const ODD2 = q('Find the odd one out.', ['red', 'blue', 'green', 'chair'], 'D');
const PICS = [{ img: 'a' }, { img: 'b' }, { img: 'c' }, { img: 'd' }];
const FIG1 = q('Which figure completes the pattern?', PICS, 'A');
const FIG_OTHER = q('Which figure completes the pattern?', [{ img: 'e' }, { img: 'f' }, { img: 'a' }, { img: 'b' }], 'A');
const FIG_SHUFFLED = q('Which figure completes the pattern?', [PICS[1], PICS[0], PICS[3], PICS[2]], 'B');
const FIG_OTHER_RIGHT = q('Which figure completes the pattern?', [PICS[1], PICS[0], PICS[3], PICS[2]], 'A');

const EXAMS = [
  { id: U(1), slug: 'ssc-cgl', title: 'SSC CGL' },
  { id: U(2), slug: 'ssc-chsl', title: 'SSC CHSL' },
  { id: U(3), slug: 'ssc-gd', title: 'SSC GD Constable' },
];
const GOOD = 'Abate means to become less intense; the right option names that meaning.';
const opts = (A, B, C, D) => JSON.stringify({ A, B, C, D });
const csvRow = (patch = {}) => ({
  question_text: 'Choose the synonym of ABATE.', options: opts(...ABATE), options_type: 'text', correct_answer: 'A', difficulty: 'easy', topic: 'Synonyms', explanation: GOOD,
  category_id: U(1), pattern_section_id: '', section_name: 'English', question_image: '', pyq_year: '', pyq_source: '', is_active: 'true', language: 'english', ...patch,
});

/** a small read-only database: the taxonomy, three exams, the bank rows given; it records what the import sends */
function importDb({ bank = [], examError = false } = {}) {
  const subject = { id: U(11), name: 'English', slug: 'english', is_active: true };
  const tables = {
    exams: EXAMS.map((e) => ({ ...e, is_active: true, exam_categories: { is_internal: false } })),
    subjects: [subject],
    topics: [{ id: U(31), name: 'Synonyms', slug: 'synonyms', description: '', is_active: true, subject_id: U(11), subjects: subject }],
    taxonomy_node_aliases: [],
    question_versions: bank,
    mistake_cognitive_types: [],
  };
  const sent = [];
  const from = (table) => {
    let rows = [...(tables[table] || [])];
    let single = false;
    let columns = '';
    const b = {};
    for (const m of ['order', 'limit', 'range', 'not', 'or', 'neq', 'is', 'in']) b[m] = () => b;
    b.select = (c) => ((columns = String(c || '')), b);
    b.eq = (c, v) => ((rows = rows.filter((r) => r[c] === undefined || r[c] === v)), b);
    b.ilike = (c, v) => ((rows = rows.filter((r) => String(r[c]).toLowerCase() === v.replace(/\\(.)/g, '$1').toLowerCase())), b);
    b.maybeSingle = b.single = () => ((single = true), b);
    b.then = (f, r) => {
      if (table === 'exams' && examError && columns === 'id, slug, title') return Promise.resolve({ data: null, error: { message: 'down', code: 'X' } }).then(f, r);
      return Promise.resolve({ data: single ? rows[0] ?? null : rows, error: null, count: rows.length }).then(f, r);
    };
    return b;
  };
  const rpc = async (name, args) => {
    if (name === 'fn_qf_find_exact_duplicates') {
      return { data: args.p_stems.map((s, index) => { const hit = bank.find((v) => v.content_checksum === s); return { index, checksum: s, duplicate_version_id: hit ? hit.id : null, duplicate_exam_title: hit ? 'SSC CGL' : null }; }), error: null };
    }
    assert(name === 'fn_import_question_drafts', `unexpected rpc ${name}`);
    sent.push(...args.p_batch.items);
    return { data: { success: true, batch_id: 'b', items: args.p_batch.items.map((it, i) => ({ client_ref: it.client_ref, question_id: `q${i}`, version_id: `v${i}` })) }, error: null };
  };
  return { db: { from, rpc, storage: { from: () => ({ list: async () => ({ data: [], error: null }) }) } }, sent };
}
async function importCsv(overrides, rows, extra = {}, dbOpts = {}) {
  const { db, sent } = importDb(dbOpts);
  const r = await loader(overrides)(CSV).QuestionCsvImporterService.run({ rows, mode: 'commit', actorId: U(9), supabase: db, ...extra });
  return { rows: r.rows, sent };
}
const why = (r) => r.rows.map((x) => `${x.status} ${x.errors.join(' | ')} ${x.warnings.join(' | ')}`).join('; ');

// ------------------------------------------------------------------------------------------------------------ FIX-EXAM
function ruleExamRef(over = {}) {
  const E = loader(over)(EXAM);
  for (const t of ['SSC CHSL', 'ssc-chsl', ' Ssc  Chsl ', 'ssc - chsl', 'ssc chsl', 'ＳＳＣ ＣＨＳＬ']) same(E.matchExamRef(t, EXAMS)?.slug, 'ssc-chsl', `exam "${t}"`);
  same(E.matchExamRef('SSC GD Constable', EXAMS)?.slug, 'ssc-gd', 'by title');
  same(E.matchExamRef(U(1), EXAMS)?.slug, 'ssc-cgl', 'by id');
  same([E.matchExamRef('SSC', EXAMS), E.matchExamRef('', EXAMS), E.matchExamRef('ssc-cgl-2', EXAMS), E.matchExamRef(null, EXAMS), E.matchExamRef('SSC_CGL', EXAMS), E.matchExamRef('SSC%', EXAMS), E.matchExamRef('%', EXAMS)], [null, null, null, null, null, null, null], 'unknown; never a wildcard');
  same(E.matchExamRef('Same', [{ id: '1', slug: 'a', title: 'Same' }, { id: '2', slug: 'b', title: 'same' }]), null, 'two exams with one name: no guess');
}
async function ruleExamImport(over = {}) {
  // F3: the name, the slug, any case → the slug; F5: another exam → imports with "PYQ from SSC CHSL"
  const r = await importCsv(over, [csvRow({ pyq_source: 'SSC CGL', pyq_year: '2024' }), csvRow({ question_text: 'Pick the word that means the same as BRIEF.', options: opts('short', 'long', 'tall', 'wide'), pyq_source: ' ssc  chsl ', pyq_year: '2023' })]);
  assert(r.sent.length === 2, `refused: ${why(r)}`);
  same(r.sent.map((s) => s.pyq.exam_slug), ['ssc-cgl', 'ssc-chsl'], 'the slugs sent');
  same(r.sent.map((s) => s.pyq.reference), ['SSC CGL 2024', 'ssc  chsl 2023'.replace('  ', ' ').replace('ssc chsl', ' ssc  chsl'.trim())], 'the reference is what the CSV wrote');
  assert(!r.rows[0].warnings.some((w) => /PYQ from/.test(w)), 'a PYQ of the batch exam is warned');
  assert(r.rows[1].warnings.some((w) => /^\[GATE_4_PROVENANCE\] PYQ from SSC CHSL\b/.test(w)), `no "PYQ from SSC CHSL": ${why(r)}`);
  // F4: unknown → refused, labelled "Wrong exam" with a Why line
  const bad = await importCsv(over, [csvRow({ pyq_source: 'SSC XYZ', pyq_year: '2024' })]);
  assert(bad.sent.length === 0 && bad.rows[0].status === 'REJECTED', `an unknown exam imported: ${why(bad)}`);
  const L = loader(over)(GROUPS);
  const facts = [{ index: 0, status: 'problem', reasons: bad.rows[0].errors.map((e) => (e.startsWith('[') ? e : `[GATE_4_PROVENANCE] ${e}`)), marker: null, explanation: GOOD }];
  const p = L.rowProblems(facts[0]);
  same(p.map((x) => x.tag), ['Wrong exam'], `the label of an unknown exam (${bad.rows[0].errors.join(' | ')})`);
  assert(/Row 1: an exam that is not here\./.test(L.whyNote(5, L.groupProblems(facts)).parts[0].text), 'the Why line');
  // fail closed: the exam list cannot be read → every PYQ row refused, never imported with a guessed exam
  const down = await importCsv(over, [csvRow({ pyq_source: 'SSC CGL', pyq_year: '2024' })], {}, { examError: true });
  assert(down.sent.length === 0, 'a failed exam lookup imported a row');
}
async function ruleEditForm(over = {}) {
  // F17: the Edit form's pastPaperExamSlug reads the same rule (name, slug, any case)
  const { db } = importDb();
  const R = new (loader(over)(RESOLVER).QuestionTaxonomyResolver)(db);
  same(await Promise.all(['SSC CHSL', 'ssc chsl', 'ssc-chsl', 'SSC GD Constable', 'nope'].map((t) => R.pastPaperExamSlug(t))), ['ssc-chsl', 'ssc-chsl', 'ssc-chsl', 'ssc-gd', 'nope'], 'the Edit form');
  const src = code(read(RESOLVER));
  assert(/async pastPaperExamSlug[\s\S]*?this\.resolvePastPaperExam\(/.test(src), 'pastPaperExamSlug does not use resolvePastPaperExam');
  assert(/resolvePastPaperExam/.test(code(read(CSV))), 'the importer does not use resolvePastPaperExam');
}
async function ruleRoundTrip(over = {}) {
  // the prompt writes the exam's slug: what the studio derives for a typed name, then that value in a CSV passes Gate 4
  const studio = code(over[STUDIO] ?? read(STUDIO));
  assert(/const pyqSource = pyqSourceInput\.trim\(\) \? \(pyqExam\?\.slug \?\? pyqSourceInput\.trim\(\)\) : \(activeCategoryObj\?\.slug \?\? ""\);/.test(studio), 'the prompt does not get the slug');
  assert(/pyq_source\s+— \$\{isPyq \? `"\$\{pyqSource \|\| "source exam name"\}"`/.test(studio) && /Set pyq_source = "\$\{pyqSource \|\| "SOURCE_EXAM"\}"/.test(studio), 'the prompt does not write pyqSource');
  const E = loader(over)(EXAM);
  for (const typed of ['SSC CHSL', 'ssc chsl', '']) {
    const slug = typed ? E.matchExamRef(typed, EXAMS)?.slug : 'ssc-cgl'; // empty = the chosen exam
    const r = await importCsv(over, [csvRow({ pyq_source: slug, pyq_year: '2024' })]);
    assert(r.sent.length === 1 && r.rows[0].status !== 'REJECTED', `the prompt's value "${slug}" fails Gate 4: ${why(r)}`);
  }
  // F1: step 3 shows the exam's NAME for a slug
  assert(/const exam = matchExamRef\(r\.pyq_source, exams\);\s*out\.push\(pastPaperTag\(\{ examTitle: exam\?\.title \?\? r\.pyq_source\.trim\(\)/.test(studio), 'step 3 shows the slug');
}

// ------------------------------------------------------------------------------------------------------------ FIX-DUP
function ruleShared(over = {}) {
  const D = loader(over)(RULE);
  const v = (a, b, s) => D.duplicateVerdict(D.questionIdentity(a), D.questionIdentity(b), s);
  // the synonym / antonym of ABATE: both import; a strong warning at most
  const sa = v(ANT, SYN);
  assert(!sa || sa.kind === 'likely' || sa.kind === 'possible', `synonym / antonym refused: ${JSON.stringify(sa)}`);
  // the odd-one-out pair: the same wording, other options → not a duplicate at all
  same(v(ODD2, ODD1, true), null, 'odd-one-out');
  // pictures
  same(v(FIG_OTHER, FIG1)?.kind, 'figures', 'other pictures: another question, "same wording, other figures" (a warning)');
  same(v(FIG_SHUFFLED, FIG1, true)?.kind, 'exact', 'the same pictures shuffled, the same right picture');
  same(v(FIG_OTHER_RIGHT, FIG1, true)?.kind, 'conflict', 'the same pictures, another right picture');
  // text
  same(v(q('Choose the synonym of ABATE.', ['hide', 'lessen', 'praise', 'increase'], 'B'), SYN, true)?.kind, 'exact', 'options shuffled, the same right option');
  same(v(q('Choose the synonym of ABATE.', ['hide', 'lessen', 'praise', 'increase'], 'D'), SYN, true)?.kind, 'conflict', 'another right option');
  same(v(q('  choose the SYNONYM of abate ', ['Lessen', 'increase.', 'praise', 'hide'], 'A'), SYN)?.kind, 'exact', 'the checksum normalisation');
  same(v(q('Choose the synonym of ABATE:', ['lessen', 'grow', 'praise', 'hide'], 'A'), SYN)?.kind, 'possible', '3 of 4 options');
  same(v(q('Choose the synonym of ABATE.', ['lessen', 'grow', 'praise', 'hide'], 'A'), SYN, true)?.kind, 'possible', 'the same wording with one option changed: a soft warning, it imports');
  same(v(ANT, SYN)?.kind, 'likely', 'the owner\'s example is named as a likely duplicate (and imports)');
  same(v(q('Which planet is the largest?', ABATE, 'A'), SYN), null, 'other wording, the same options');
  const fig = (f) => q('Choose the synonym of ABATE.', ABATE, 'A', pic(f));
  same(v(fig('1'), fig('2'))?.kind, 'figures', 'another figure: imports with the figures warning');
  same(v(q('Which planet is the largest?', ABATE, 'A', pic('1')), fig('2')), null, 'another figure, other wording: nothing');
  // F9 (owner, 18 Dec 2026: zero false warnings between different words): the real CSV's sentences, about different words, even with
  // all 4 options the same by chance → nothing; the same word marked another way, or one side adding an exam name → still warned
  const SELECT = (w) => `Select the most appropriate synonym of the given word. ${w}`;
  same([D.keyWords(SELECT('ESOTERIC')), D.keyWords('Choose the most appropriate synonym of the underlined word.\nThere is a [[u]]tacit[[/u]] agreement.'), D.keyWords('What is the synonym of the word "serene"?'), D.keyWords('Which one is NOT a fruit?'), D.keyWords('कौन सा शब्द समानार्थी है?')], [['esoteric'], ['tacit'], ['serene'], ['not'], []], 'F9 the key words');
  const SHARED = ['Obscure', 'Common', 'Simple', 'Plain'];
  same(v(q(SELECT('ESOTERIC'), SHARED, 'A'), q(SELECT('ABSTRUSE'), SHARED, 'A')), null, 'F9 different words, all 4 options the same: nothing');
  same(v(q(SELECT('ESOTERIC'), ['Obscure', 'Common', 'Simple', 'Rare'], 'A'), q(SELECT('ABSTRUSE'), SHARED, 'A')), null, 'F9 different words, 3 of 4: nothing');
  same(v(q('Choose the synonym of the underlined word: a [[u]]lucid[[/u]] answer.', SHARED, 'A'), q('Choose the synonym of the underlined word: a [[u]]cogent[[/u]] answer.', SHARED, 'A')), null, 'F9 underlined, different words: nothing');
  same(v(q('Choose the synonym of the word "abate".', ABATE, 'A'), SYN)?.kind, 'likely', 'F9 the same word in quotes and in capitals: still a likely duplicate');
  same(v(q('(SSC CGL 2023) Choose the synonym of ABATE.', ABATE, 'A'), SYN)?.kind, 'likely', 'F9 one side adds an exam name: still a likely duplicate');
  same([D.questionPreview('x'.repeat(100)).length, D.questionPreview('x'.repeat(100)).endsWith('…')], [80, true], 'the preview is 80 characters with its …');
  same([D.questionRef(QID), D.questionRef('v123'), D.questionRef(null)], [` [question:${QID}]`, '', ''], 'the Bank ref');
}
function stored(item, over = {}) {
  return { versionId: U(500), questionId: QID, stem: item.stem, figures: '', checksum: 'SUM', figureUrl: item.question_image_url, options: item.options, correctKey: item.correctKey, examTitle: 'SSC CGL', ...over };
}
async function gate5(over, items, { bank = [], dupVersion = null, examStems = [], probes = [], sums } = {}) {
  const V = loader(over)(GATES).QuestionValidationService;
  const reports = items.map((_, i) => ({ index: i, clientRef: `row-${i + 1}`, passed: true, gates: { GATE_5_ANTI_DUPLICATE: { gateId: 'GATE_5_ANTI_DUPLICATE', passed: true, errors: [], warnings: [] } }, errors: [], warnings: [], nearDuplicates: [] }));
  const authoring = (x) => (x ? { stem: x.stem, question_image_url: x.question_image_url ?? undefined, options: x.options.map((o) => ({ key: o.key, text: o.text, ...(o.option_image_url ? { option_image_url: o.option_image_url } : {}) })), correctKey: x.correctKey } : null);
  const lookups = {
    findExactDuplicates: async (_t, stems) => stems.map((_, index) => ({ index, checksum: sums ? sums[index] : 'SUM', duplicateVersionId: dupVersion, duplicateExamTitle: dupVersion ? 'SSC CGL' : null })),
    listExistingStems: async () => bank,
    listExamStems: async () => examStems,
  };
  await V.gate5Batch(U(31), reports, items.map(authoring), lookups, U(1), probes.map(authoring));
  return reports.map((r) => r.gates.GATE_5_ANTI_DUPLICATE);
}
async function ruleGate5(over = {}) {
  // exact copy in the bank: refused, with the existing question's text and a Bank link, no version id
  let [g] = await gate5(over, [q('Choose the synonym of ABATE.', ['hide', 'lessen', 'praise', 'increase'], 'B')], { bank: [stored(SYN)], dupVersion: U(500) });
  same(g.errors, [`Exact duplicate of existing question "Choose the synonym of ABATE." on this topic — already in exam: SSC CGL. [question:${QID}]`], 'exact');
  assert(!/version|0{8}/.test(g.errors[0].replace(` [question:${QID}]`, '')), 'a version id is shown');
  // conflicting answer
  [g] = await gate5(over, [q('Choose the synonym of ABATE.', ['hide', 'lessen', 'praise', 'increase'], 'D')], { bank: [stored(SYN)], dupVersion: U(500) });
  assert(g.errors.length === 1 && /^Conflicting answer: the same question and options as existing question "Choose the synonym of ABATE\." on this topic, but another right answer\./.test(g.errors[0]), `conflict: ${g.errors}`);
  // the antonym of a stored synonym: imports, warned
  [g] = await gate5(over, [ANT], { bank: [stored(SYN, { checksum: 'OTHER' })], sums: ['SUM2'] });
  assert(g.errors.length === 0, `the antonym is refused: ${g.errors}`);
  // the odd-one-out pair: the database finds the same checksum; the options differ → imports, no warning
  [g] = await gate5(over, [ODD2], { bank: [stored(ODD1)], dupVersion: U(500) });
  assert(g.errors.length === 0 && g.warnings.length === 0, `odd-one-out: ${g.errors} ${g.warnings}`);
  // picture options
  [g] = await gate5(over, [FIG_SHUFFLED], { bank: [stored(FIG1)], dupVersion: U(500) });
  assert(/^Exact duplicate/.test(g.errors[0] || ''), 'the same pictures shuffled pass');
  [g] = await gate5(over, [FIG_OTHER_RIGHT], { bank: [stored(FIG1)], dupVersion: U(500) });
  assert(/^Conflicting answer/.test(g.errors[0] || ''), 'another right picture passes');
  // a likely duplicate: imports with the strong warning (all 4 options)
  [g] = await gate5(over, [q('Choose the synonym of ABATE!', ABATE, 'A')], { bank: [stored(q('Choose a synonym of ABATE.', ABATE, 'A'), { checksum: 'OTHER' })], sums: ['SUM2'] });
  assert(g.errors.length === 0 && /^Likely duplicate \(0\.\d\d\): all 4 options are the same as existing question "Choose a synonym of ABATE\." on this topic — it imports; check it in Review\./.test(g.warnings[0] || ''), `likely: ${g.errors} ${g.warnings}`);
  // fail closed: the database's copy is not in the list, or its options are unread
  [g] = await gate5(over, [ODD2], { bank: [], dupVersion: U(500) });
  assert(/^Exact duplicate of an existing question on this topic/.test(g.errors[0] || ''), `an uncompared copy passes: ${g.errors}`);
  [g] = await gate5(over, [ODD2], { bank: [stored(ODD1, { options: undefined })], dupVersion: U(500) });
  assert(/^Exact duplicate/.test(g.errors[0] || ''), 'unread stored options pass');
  // another topic of the exam: exact is refused there too
  [g] = await gate5(over, [SYN], { examStems: [{ ...stored(SYN), topicName: 'Vocabulary' }] });
  assert(/^Exact duplicate of existing question "Choose the synonym of ABATE\." in another topic of this exam \(Vocabulary\)/.test(g.errors[0] || ''), `other topic: ${g.errors}`);
  // the batch: an exact copy and a conflict of an earlier row; the odd-one-out pair both import
  const b = await gate5(over, [SYN, q('Choose the synonym of ABATE.', ['hide', 'lessen', 'praise', 'increase'], 'B'), q('Choose the synonym of ABATE.', ABATE, 'C'), ODD1, ODD2], { sums: ['S1', 'S1', 'S1', 'S2', 'S2'] });
  same(b.map((x) => x.errors[0] ?? null), [null, 'Exact duplicate of batch item "row-1".', 'Conflicting answer: the same question and options as batch item "row-1", but another right answer.', null, null], 'the batch');
  // F11: a row that failed Gate 1 (no item, only its probe) still says it is in the bank; it is never "the earlier row"
  const f11 = await gate5(over, [null, SYN], { probes: [SYN, null], bank: [stored(SYN)], dupVersion: U(500) });
  assert(/^Exact duplicate of existing question/.test(f11[0].errors[0] || '') && !f11[0].errors.includes('Skipped: earlier gate failed.'), `F11: ${f11[0].errors}`);
  assert(/^Exact duplicate of existing question/.test(f11[1].errors[0] || '') && !f11[1].errors.some((e) => /batch item/.test(e)), 'a failed row counted as the earlier one');
  const gates = code(read(GATES));
  // PASSAGE-GROUPS P1: a set's passage text follows the probes
  assert(/gate5Batch\([^;]*rawItems\.map\(duplicateProbe\)(?:, options\.passageText)?\)/.test(gates), 'validateBatch does not send the probes');
}
function ruleSteps(over = {}) {
  const load = loader(over);
  const C = load(CHECK);
  const L = load(GROUPS);
  const W = load(VIEW);
  const rows = [
    csvRow(),
    csvRow({ question_text: 'Choose the antonym of ABATE.', correct_answer: 'B' }),
    csvRow({ options: opts('hide', 'lessen', 'praise', 'increase'), correct_answer: 'B' }),
    csvRow({ options: opts('hide', 'lessen', 'praise', 'increase'), correct_answer: 'D' }),
    csvRow({ question_text: 'Find the odd one out.', options: opts('apple', 'mango', 'carrot', 'banana'), correct_answer: 'C' }),
    csvRow({ question_text: 'Find the odd one out.', options: opts('red', 'blue', 'green', 'chair'), correct_answer: 'D' }),
    csvRow({ question_text: 'Choose the synonym of ABATE!', category_id: U(2) }),
  ];
  const ready = rows.map(() => ({ status: 'ready', topicFound: true, reasons: [], warnings: [] }));
  const m = C.markRepeats(ready, rows);
  same(m.map((x) => x.status), ['ready', 'ready', 'repeat', 'problem', 'ready', 'ready', 'ready'], 'step 3 across slices');
  same(m[2].reasons, ['Same question as row 1 of this CSV.'], 'repeated');
  assert(/^Conflicting answer: the same question and options as row 1 of this CSV/.test(m[3].reasons[0]), 'the conflict');
  assert(m[1].warnings.some((w) => /^\[GATE_5_ANTI_DUPLICATE\] Likely duplicate \(0\.\d\d\): all 4 options are the same as row 1 of this CSV/.test(w)), `F7: the antonym is not warned: ${m[1].warnings}`);
  assert(m[6].warnings.length === 0, 'a row of another exam was compared');
  // the labels (F4, F8, F23, F25) and F11
  const tag = (msg) => L.rowProblems({ index: 0, status: 'problem', reasons: [msg], marker: null, explanation: GOOD }).map((p) => p.tag);
  same(tag('[GATE_1_SCHEMA] This row is incomplete: 12 of 19 columns.'), ['Incomplete row'], 'incomplete');
  same(tag('[GATE_4_PROVENANCE] pyq.examSlug "ssc-xyz" does not match an existing exam.'), ['Wrong exam'], 'wrong exam');
  same(tag('[GATE_1_SCHEMA] Duplicate option image in option 2.'), ['Same picture'], 'same picture');
  same(tag('[GATE_5_ANTI_DUPLICATE] Conflicting answer: the same question and options as row 1 of this CSV, but another right answer.'), ['Conflicting answer'], 'conflict');
  same(tag('[GATE_2_SECURITY] something new'), ['Not accepted'], 'the fallback (IMPORTER-MESSAGES: was Other problem)');
  const both = L.rowProblems({ index: 0, status: 'problem', reasons: ['[GATE_1_SCHEMA] explanationMd must be at least 40 characters.', `[GATE_5_ANTI_DUPLICATE] Exact duplicate of existing question "x" on this topic — already in exam: SSC CGL. [question:${QID}]`], marker: null, explanation: '' });
  assert(both.some((p) => p.kind === 'problem') && both.some((p) => p.tag === 'Already in bank'), `F11 the label: ${JSON.stringify(both)}`);
  assert(/ · Already in bank$/.test(W.statusWords(both)), `F11 the status: ${W.statusWords(both)}`);
  const facts = [0, 1, 2, 3, 4].map((i) => ({ index: i, status: 'problem', reasons: [i === 1 || i === 4 ? '[GATE_4_PROVENANCE] pyq.examSlug "x" does not match an existing exam.' : '[GATE_1_SCHEMA] explanationMd must be at least 40 characters.'], marker: null, explanation: i === 1 || i === 4 ? GOOD : '' }));
  const why = L.whyNote(9, L.groupProblems(facts)).parts.map((p) => p.text);
  assert(why.includes('Rows 1, 3 and 4: no explanation (at least 40 characters needed).') && why.includes('Rows 2 and 5: an exam that is not here.'), `F25: ${why}`);
  // F12: the Bank id is never text
  same(load(PLAIN).plainMessage(`Exact duplicate of existing question "x" on this topic. [question:${QID}]`), 'Exact duplicate of existing question "x" on this topic.', 'plainMessage');
  same(L.readReason(`[GATE_5_ANTI_DUPLICATE] Row 3: Exact duplicate of x. [question:${QID}]`), { text: 'Exact duplicate of x.', questionId: QID }, 'readReason');
}

// ------------------------------------------------------------------------------------------------------------ FIX-F8
const HEADER = 'question_text,options,options_type,correct_answer,difficulty,topic,explanation,category_id,pattern_section_id,section_name,question_image,pyq_year,pyq_source,is_active,language,exam_date,shift,right_pct,time_sensitive';
async function ruleIncomplete(over = {}) {
  const load = loader(over);
  const P = load(PARSER);
  const text = `${HEADER}\n${['A?', '"{""A"":""1"",""B"":""2"",""C"":""3"",""D"":""4""}"', 'text', 'A', 'easy', 'Synonyms', `"${GOOD}"`, U(1), '', 'English', '', '', ''].join(',')}\n${Array(19).fill('x').join(',')}`;
  const src = P.csvSourceOf(text);
  same(src.rows.length, 2, 'the rows');
  const S = load(CSV);
  same(S.incompleteRows(src, 2), ['This row is incomplete: 13 of 19 columns.', null], 'the server counts');
  let threw = 0;
  for (const bad of [{ ...src, rows: src.rows.slice(0, 1) }, { header: src.header, rows: [src.rows[0], 'a\nb'] }, { header: 5, rows: src.rows }]) {
    try {
      S.incompleteRows(bad, 2);
    } catch {
      threw++;
    }
  }
  same(threw, 3, 'text that does not belong to the rows is refused');
  // through run(): the short row says only that; the other row is untouched
  const rows = P.parseCSV(text).data;
  const r = await importCsv(over, [csvRow(), csvRow({ question_text: 'Pick the word that means the same as BRIEF.', options: opts('short', 'long', 'tall', 'wide') })], { csv: { header: src.header, rows: src.rows } });
  same(r.rows[0].errors, ['This row is incomplete: 13 of 19 columns.'], 'the short row');
  assert(r.rows[1].status !== 'REJECTED' && r.sent.length === 1, `the full row: ${why(r)}`);
  // a mismatch refuses every row (fail closed); no text = the old behaviour
  const mm = await importCsv(over, [csvRow()], { csv: { header: src.header, rows: src.rows } });
  assert(mm.sent.length === 0 && /^The CSV text did not arrive with these rows/.test(mm.rows[0].errors[0] || ''), `a mismatch: ${why(mm)}`);
  assert(rows.length === 2, 'parse');
  // the client sends the text (never a count) in the check and in the import
  const studio = code(read(STUDIO));
  assert(/importBulkQuestionsAction\(slice\.map\(checkRecord\), "dry-run", csv\)/.test(studio) && /importBulkQuestionsAction\(batchRecords, "commit", csvSourceAt\(i, slice\.length\)\)/.test(studio), 'the studio does not send the CSV text');
  const action = code(read(ACTIONS));
  assert(/export async function importBulkQuestionsAction\(\s*rows: [^,]*,\s*mode[^,]*,\s*csv\?: \{ header: string; rows: string\[\] \}\s*\)/.test(action), 'the action signature');
  assert(!/cells|count/i.test(/csv\?: \{[^}]*\}/.exec(action)[0]), 'the action takes a count from the client');
}

// ------------------------------------------------------------------------------------------------------------ FIX-MSG
function ruleMessages(over = {}) {
  const load = loader(over);
  const L = load(GROUPS);
  same(L.realReasons(['[GATE_5_ANTI_DUPLICATE] Skipped: earlier gate failed.', '[GATE_1_SCHEMA] explanationMd must be at least 40 characters.']), ['[GATE_1_SCHEMA] explanationMd must be at least 40 characters.'], 'F13 the follow-on is folded');
  const html = renderToStaticMarkup(React.createElement(load(SKIPPED).SkippedRowsList, { rows: [{ row: 3, reasons: ['Skipped: earlier gate failed.', `Exact duplicate of existing question "Choose the synonym of ABATE." on this topic. [question:${QID}]`] }], unread: false, csv: null }));
  assert(!/earlier gate failed|\[question:/.test(html) && html.includes(`/admin/questions?question=${QID}`) && /Open it in the Bank/.test(html), `F13/F12 the result: ${html.slice(0, 600)}`);
  same(load(PLAIN).plainMessage('All 39 rows passed structural validation'), 'All 39 rows have the right columns.', 'F2 the message');
  assert(/data-bulk-csv-format="ok">\s*· CSV format <Check/.test(read(STUDIO)), 'F2 the green "CSV format ✓"');
}

// ------------------------------------------------------------------------------------------------------------ FIX-IMG
function ruleImages(over = {}) {
  const M = loader(over)(MARKERS);
  const r = (patch) => ({ ...csvRow(), section_name: 'Reasoning', ...patch });
  const rows = [r({ question_image: '[IMAGE R-Q1]' }), r({ question_text: 'B?' }), r({ question_text: 'C?', question_image: '[IMAGE R-Q1]' })];
  const scan = M.scanMarkers(rows);
  same(scan.slots.map((s) => [s.name, s.row]), [['R-Q1', 0]], 'F22 the first row keeps the slot');
  same(scan.problems.map((p) => p.rows.map((x) => x.row)), [[2]], 'F24 only the later row is flagged');
  assert(/^Row 3 uses a marker of row 1\.$/.test(scan.problems[0].lead), scan.problems[0].lead);
  const states = M.slotStates(scan, rows, { 'R-Q1': { url: pic('a'), sig: M.rowSignature(rows[0]) } });
  const csv = 'q,[IMAGE R-Q1]\nq,x\nq,[IMAGE R-Q1]';
  same(M.resolveMarkers(csv, states), `q,${pic('a')}\nq,x\nq,[IMAGE R-Q1]`, 'F22 the first place gets the picture; the later copy stays');
  same([...M.rowIssues(scan, states).keys()], [2], 'only the later row is to fix');
  // F23: one picture rule
  const s = (name, row, option, url) => ({ name, row, option, label: '', url, old: null });
  const w = M.pictureRules([s('R-Q1-A', 0, 'A', pic('a')), s('R-Q1-B', 0, 'B', pic('a')), s('R-Q1-C', 0, 'C', pic('c')), s('R-Q2', 1, null, pic('c'))]);
  same(w.map((x) => [x.kind, x.rows ?? [x.row]]), [['samePictureInRow', [0]], ['samePicture', [0, 1]]], 'F23 in one question / across questions');
  assert(/skipped/.test(w[0].text) && !/skipped/.test(w[1].text), 'F23 the words');
  assert(M.samePictures === M.pictureRules, 'step 2 reads the rule');
  const studio = read(STUDIO);
  assert(/slots\.warnings\.filter\(\(w\) => w\.kind === "samePicture"/.test(studio), 'step 3 does not show the warning');
  // Gate 1 is unchanged: the same picture on two options of one question is refused
  assert(/Duplicate option image in option/.test(read(GATES)), 'Gate 1 lost the same-picture refusal');
}

// ------------------------------------------------------------------------------------------------------------ FIX-LANG / TOPIC / HEAD
function ruleLanguage(over = {}) {
  const G = loader(over)(LANG);
  same(G.languageNotes(csvRow(), 'English Language'), [], 'an English row in an English section');
  const hindi = csvRow({ question_text: 'ABATE का पर्यायवाची चुनिए।', options: opts('कम होना', 'बढ़ना', 'प्रशंसा', 'छिपाना'), language: 'hindi' });
  same(G.languageNotes(hindi, 'General Awareness'), [], 'a Hindi row');
  same(G.languageNotes(hindi, 'English Language'), ['This section is English-only: a Hindi question does not belong here.'], 'F28');
  assert(/says English, but the question is written in Hindi/.test(G.languageNotes({ ...hindi, language: 'english' }, 'Reasoning')[0] || ''), 'F27 Devanagari marked English');
  assert(/says Hindi, but the question is written in English/.test(G.languageNotes(csvRow({ language: 'hi' }), 'Reasoning')[0] || ''), 'F27 Latin marked Hindi');
  same([G.rowLanguage({ language: 'HI' }), G.rowLanguage({ language: 'Hindi' }), G.rowLanguage({ language: 'english' }), G.rowLanguage({})], ['hi', 'hi', 'en', 'en'], 'the stored language');
  assert(/Language: \$\{LANGUAGE_NAME\[rowLanguage\(r\)\]\}/.test(read(STUDIO)) && /languageNotes\(x\.r, x\.sectionName\)/.test(read(STUDIO)), 'step 3 does not show the language');
}
function ruleTopic(over = {}) {
  const load = loader(over);
  const P = load(PLURAL);
  same(['Synonyms', 'synonym', 'Analogies', 'analogy', 'Bus', 'Glass'].map(P.pluralFreeName), ['synonym', 'synonym', 'analogy', 'analogy', 'bus', 'glass'], 'singular');
  same(P.pluralFreeName('Number Series'), P.pluralFreeName('number series'), 'a key: the same for the same name');
  const C = load(CHECK);
  const topics = [{ id: 't1', name: 'Synonyms', slug: 'synonyms', aliases: [] }, { id: 't2', name: 'Analogy', slug: 'analogy', aliases: [] }];
  same(['synonym', 'SYNONYMS', 'Analogies', 'analogy'].map((t) => C.matchTopic(t, topics)?.id ?? null), ['t1', 't1', 't2', 't2'], 'F6 step 3');
  assert(/topicsByPluralFreeName/.test(code(read(RESOLVER))), 'F6 the server');
}
function ruleHeader() {
  const s = code(read(STUDIO));
  const block = /const csvBatch = useMemo\([\s\S]*?const otherSection = [^\n]*\n/.exec(s);
  assert(block, 'the header rule is missing');
  assert(!/setSelectedSection|setSelectedCategory|pattern_section_id\s*=/.test(block[0]), 'the header changes the section');
  assert(/\{chipFromCsv && <span[^>]*data-bulk-chip-source="csv">from the CSV<\/span>\}/.test(s) && /data-bulk-chip-other/.test(s), 'the header does not say where the chips come from');
  assert(!/setSelectedSection\([^)]*csv/i.test(s) && !/setSelectedCategory\([^)]*csv/i.test(s), 'the CSV sets the exam or section');
}

// ------------------------------------------------------------------------------------------------------------ FIX-175
function rule175() {
  const m174 = read(M174);
  const m175 = read(M175);
  const blk = (src, start, end) => {
    const i = src.indexOf(start);
    assert(i >= 0, `${start} missing`);
    return src.slice(i, src.indexOf(end, i) + end.length);
  };
  const FNS = [
    ['CREATE OR REPLACE FUNCTION public.fn_import_question_drafts(p_batch jsonb, p_actor uuid)', '\nEND;\n$function$;\n'],
    ['CREATE OR REPLACE FUNCTION public.fn_update_question_draft(', '\nEND;\n$$;\n'],
    ['CREATE OR REPLACE FUNCTION public.fn_create_question_revision(', '\nEND;\n$$;\n'],
  ];
  // only these three functions; no table, data, grant or other function change outside their bodies
  same((m175.match(/CREATE OR REPLACE FUNCTION public\.(\w+)/g) || []).map((x) => x.split('.')[1]), ['fn_import_question_drafts', 'fn_update_question_draft', 'fn_create_question_revision'], 'the functions');
  let outside = m175;
  for (const [a, b] of FNS) outside = outside.replace(blk(m175, a, b), '');
  outside = outside.replace(/DO \$pre\$[\s\S]*?\$pre\$;/, '').replace(/DO \$proof\$[\s\S]*?\$proof\$;/, '').replace(/^--.*$/gm, '');
  assert(!/\b(INSERT|UPDATE|DELETE|ALTER|DROP|GRANT|REVOKE|CREATE|TRUNCATE|COMMIT|BEGIN)\b/i.test(outside), `a statement outside the functions: ${outside.trim().slice(0, 200)}`);
  // each body = the 174 body + the duplicate check only (undo the 175 block → the 174 body, byte for byte)
  for (const [a, b] of FNS) {
    const before = blk(m174, a, b);
    const after = blk(m175, a, b);
    let undo = after.replace(/    v_options TEXT\[\];         -- 175\n    v_answer TEXT;            -- 175\n    v_dup_same_answer BOOLEAN; -- 175\n/, '');
    undo = undo.replace(/\n( *)-- 175 IMPORTER-FIXPACK[^\n]*\n[^\n]*\n[^\n]*\n *v_options := [^\n]*\n *v_answer := [^\n]*\n/, '\n');
    undo = undo.replace(/SELECT qv\.id, COALESCE\(de\.title, 'no exam yet'\),\n[\s\S]*?IS NOT DISTINCT FROM v_answer\n\s*INTO v_dup, v_dup_exam, v_dup_same_answer/, "SELECT qv.id, COALESCE(de.title, 'no exam yet') INTO v_dup, v_dup_exam");
    undo = undo.replace(/SELECT qv\.id,\n[\s\S]*?IS NOT DISTINCT FROM v_answer\n\s*INTO v_dup, v_dup_same_answer/, 'SELECT qv.id INTO v_dup');
    undo = undo.replace(/\n *AND \(SELECT array_agg\(public\.fn_question_stem_checksum\(COALESCE\(so\.option_text[^\n]*IS NOT DISTINCT FROM v_options\n *ORDER BY \d DESC/, '');
    undo = undo.replace(/IF v_dup IS NOT NULL AND v_dup_same_answer THEN/, 'IF v_dup IS NOT NULL THEN');
    undo = undo.replace(/\n *ELSIF v_dup IS NOT NULL THEN\n *RAISE EXCEPTION 'QF_CONFLICTING_ANSWER: [^\n]*/, '');
    assert(undo === before, `${a.slice(27, 70)}: more than the duplicate check changed`);
    assert(after !== before, `${a.slice(27, 70)}: unchanged`);
    // the rollback holds the 174 body exactly
    assert(read(R175).includes(before), `${a.slice(27, 70)}: the rollback is not the 174 body`);
  }
  assert(/ROLLBACK-CHAIN: run first: none/.test(read(R175)), 'the rollback chain line');
  // the checksum formula and the lock are unchanged; QF_DUPLICATE keeps its message
  assert((m175.match(/pg_advisory_xact_lock\(hashtextextended\(v_topic_id::text \|\| ':' \|\| v_checksum, 0\)\)/g) || []).length === 3, 'the lock');
  assert(m175.includes("RAISE EXCEPTION 'QF_DUPLICATE: % duplicates existing question version % (already in exam: %)', v_label, left(v_dup::text, 8), v_dup_exam;"), 'the import message');
  // the md5 pins of the preflight = the local-PG gate's
  const local = read(LOCAL);
  for (const m of (m175.match(/\('public\.[^']+', '[0-9a-f]{32}'\)/g) || []).slice(0, 6)) {
    const md5 = /'([0-9a-f]{32})'/.exec(m)[1];
    assert(local.includes(md5), `the local gate does not pin ${m}`);
  }
}

// ------------------------------------------------------------------------------------------------------------ FIX-NEG
async function ruleNegatives(over = {}) {
  const cases = {
    'a script': csvRow({ question_text: 'Choose the synonym of ABATE <script>alert(1)</script>' }),
    'HTML': csvRow({ question_text: 'Choose the <b onclick="x()">synonym</b> of ABATE.' }),
    'broken options': csvRow({ options: '{"A":"lessen","B":' }),
    'answer E': csvRow({ correct_answer: 'E' }),
    '3 options': csvRow({ options: JSON.stringify({ A: 'a', B: 'b', C: 'c' }) }),
    'shift 9': csvRow({ pyq_source: 'ssc-cgl', pyq_year: '2024', shift: '9' }),
    'a date of 2019': csvRow({ pyq_source: 'ssc-cgl', pyq_year: '2024', exam_date: '22 Oct 2019' }),
    'right_pct 150': csvRow({ right_pct: '150' }),
  };
  const through = [];
  for (const [k, row] of Object.entries(cases)) {
    const r = await importCsv(over, [row]);
    if (r.sent.length !== 0 || r.rows[0].status !== 'REJECTED') through.push(k);
  }
  same(through, [], 'still refused');
}

(async () => {
  console.log('IMPORTER-FIXPACK offline gate');
  await test('FIX-EXAM-1 an exam by name or slug, any case or spacing; unknown or two = no guess', () => ruleExamRef());
  await test('FIX-EXAM-2 F3 the import sends the slug; F5 "PYQ from SSC CHSL"; F4 "Wrong exam" + Why; fails closed', () => ruleExamImport());
  await test('FIX-EXAM-3 F17 the Edit form reads the same rule', () => ruleEditForm());
  await test('FIX-EXAM-4 ROUND TRIP: the prompt writes the slug and it passes Gate 4; F1 step 3 shows the name', () => ruleRoundTrip());
  await test('FIX-DUP-1 the rule: synonym / antonym of ABATE, odd-one-out, picture options, exact, conflict, 3 of 4; F9 different words', () => ruleShared());
  await test('FIX-DUP-2 Gate 5: bank, other topic, batch; F11; F12 the text + Bank link, no version id; fails closed', () => ruleGate5());
  await test('FIX-DUP-3 step 3 across slices (F7) + the labels (F4, F8, F23, F25) + F11 + F12', () => ruleSteps());
  await test('FIX-F8 the server counts the cells from the CSV text; only that message; a mismatch refuses all', () => ruleIncomplete());
  await test('FIX-MSG F13 the first real reason + Bank link; F2 "CSV format ✓"', () => ruleMessages());
  await test('FIX-IMG F22 the slot stays, F24 the later row only, F23 one picture rule', () => ruleImages());
  await test('FIX-LANG F27 the language + script check, F28 English-only section', () => ruleLanguage());
  await test('FIX-TOPIC F6 singular / plural, any case', () => ruleTopic());
  await test('FIX-HEAD F26 the header shows the CSV\'s chips and never sets the section', () => ruleHeader());
  await test('FIX-175 three functions, the duplicate check only, no data change; rollback = 174; md5 pins', () => rule175());
  await test('FIX-NEG still refused: script, HTML, broken JSON, answer E, 3 options, shift, date, right_pct', () => ruleNegatives());
  await test('N-1 negative controls', async () => {
    let n = 0;
    n += parseInt(await controls(ruleShared, [
      ['F9 the key words are not compared', RULE, '  if (otherKeyWords(a.keys, b.keys)) return null;\n', ''],
      ['F9 one side adding a word is enough', RULE, 'return a.some((w) => !b.includes(w)) && b.some((w) => !a.includes(w));', 'return a.some((w) => !b.includes(w)) || b.some((w) => !a.includes(w));'],
      ['F9 the underline is not read', RULE, '  for (const m of t.matchAll(/\\[\\[u\\]\\]([\\s\\S]*?)\\[\\[\\/u\\]\\]/g)) found.push(m[1]);\n', ''],
      ['the answer is not compared', RULE, '|| a.answer === b.answer ? { kind: "exact" }', '|| true ? { kind: "exact" }'],
    ]), 10);
    n += parseInt(await controls((o) => ruleSteps(o), [
      ['markRepeats compares other exams', CHECK, '      if (e.exam !== exam) continue;\n', ''],
    ]), 10);
    n += parseInt(await controls((o) => ruleGate5(o), [
      ['no probes for a failed row', GATES, '.map((item, index) => ({ item: item ?? probes[index] ?? null, index, importing: item !== null }))', '.map((item, index) => ({ item, index, importing: item !== null }))'],
      ['an uncompared database copy passes', GATES, "      if (row.duplicateVersionId && !existing!.some(", "      if (false && row.duplicateVersionId && !existing!.some("],
    ]), 10);
    n += parseInt(await controls((o) => ruleImages(o), [
      ['every use of a reused marker is flagged', MARKERS, '    u.filter((g) => g.row !== first).forEach((g) => bad.add(g));', '    u.forEach((g) => bad.add(g));'],
    ]), 10);
    n += parseInt(await controls((o) => ruleExamRef(o), [
      ['the exam is matched by its exact text only', EXAM, 't = t.normalize("NFKC");', 't = t.normalize("NFC");'],
    ]), 10);
    return `${n} controls`;
  });
  console.log(`\nIMPORTER-FIXPACK: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
