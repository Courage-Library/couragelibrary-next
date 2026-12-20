/**
 * IMPORTER-POLISH-A (owner, 2026-12-16) — bulk importer and Review, lane A. OFFLINE: no database, no network. The services,
 * the gates and the browser rules are the real ones; the database is an in-memory double that cuts every answer at 1,000
 * rows, as the Data API does.
 *   A-01 a revised question stays in its import's Review view, and Recent imports counts it once (approved when any version
 *        of it is approved or published)
 *   A-02 topic names: the exact match first; then names and other names of the master tree without case, punctuation and
 *        "&" / "and". Two topics, an inactive topic or another section's topic are never chosen; a failed read refuses.
 *        The browser's rule gives the same answer as the server's
 *   A-03 duplicates in the same exam under another topic: an exact copy (wording + figures, options do not count) is refused
 *        and names the topic; a near copy is a warning. Another exam under another topic is not refused at import
 *   A-04 the duplicate lookups read EVERY page; a page that fails, an answer that is not a list, or more questions than the
 *        bound refuses the row
 *   A-05 "Repeated in this CSV" across slices and topics = what the import then refuses; the wording rule = the SQL rule
 * Every rule has negative controls: a broken copy of the source must fail it.
 * Run: node scripts/test_importer_polish_a.cjs
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'; // made-up host
const ROOT = path.resolve(__dirname, '..');
const STAFF_PA = require('./lib/rbac-access-fixture.cjs').readPresets(ROOT).presets.staff.permissions; // RBAC-FIX R-A
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const assert = (c, m) => {
  if (!c) throw new Error(m);
};
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const note = await fn();
    passed++;
    console.log(`  PASS  ${name}${note ? ` — ${note}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${e && e.message ? e.message : e}`);
  }
}
/** the rule must fail on each broken copy: [label, file, from, to] */
async function controls(rule, list) {
  for (const [label, file, from, to] of list) {
    const src = read(file);
    assert(src.split(from).length === 2, `negative control setup: "${from.slice(0, 70)}" is not once in ${file}`);
    let threw = false;
    try {
      await rule({ [file]: src.replace(from, () => to) });
    } catch (e) {
      if (process.env.GATE_DEBUG) console.log(`    [${label}] ${e.message}`);
      threw = true;
    }
    assert(threw, `negative control did not fire: ${label}`);
  }
  return `${list.length} controls`;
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

const SVC = 'services/question-factory/admin-question-factory.service.ts';
const READS = 'lib/admin/bulk-import-reads.ts';
const RESOLVER = 'services/question-factory/question-taxonomy-resolver.ts';
const CHECK = 'lib/admin/bulk-check.ts';
const GATES = 'services/question-factory/question-validation.service.ts';
const IMP = 'services/question-factory/question-factory-importer.service.ts';
const RULE = 'lib/questions/duplicate-rule.ts'; // IMPORTER-FIXPACK: the one duplicate rule (Gate 5 + step 3)
const CSV = 'services/question-factory/question-csv-importer.service.ts';
const PAGES = 'lib/supabase/page-all.ts';
const QUEUE = 'components/admin/questions/review-queue.tsx';
const STUDIO = 'components/admin/admin-bulk-import-studio.tsx';
const CORE_SQL = 'supabase/migrations/20261012000063_qf1_question_factory_core.sql';

const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const h = (c) => c.repeat(64);
const img = (c) => `https://projectref.supabase.co/storage/v1/object/public/question-images/questions/${h(c)}.webp`;

// ------------------------------------------------------------------------------------------------- the in-memory database
const API_MAX = 1000;
const at = (row, col) => col.split('.').reduce((o, k) => (o == null ? undefined : o[k]), row);
/** filters (also on joined columns), order, limit and range are applied; `fail(table, from)` may break a read */
function fakeDb(tables, { fail, rpc } = {}) {
  const from = (table) => {
    let rows = [...(tables[table] || [])];
    let lo = 0;
    let hi = Infinity;
    let single = false;
    const b = {
      select: () => b,
      eq: (c, v) => ((rows = rows.filter((r) => at(r, c) === v)), b),
      neq: (c, v) => ((rows = rows.filter((r) => at(r, c) !== v)), b),
      in: (c, vs) => ((rows = rows.filter((r) => vs.includes(at(r, c)))), b),
      order: (c, o) => {
        const d = o && o.ascending === false ? -1 : 1;
        rows.sort((x, y) => (at(x, c) < at(y, c) ? -d : at(x, c) > at(y, c) ? d : 0));
        return b;
      },
      limit: (n) => ((hi = Math.min(hi, lo + n - 1)), b),
      range: (f, t) => ((lo = f), (hi = t), b),
      maybeSingle: () => ((single = true), b),
      then: (res, rej) => {
        const broken = fail && fail(table, lo);
        if (broken) return Promise.resolve(broken).then(res, rej);
        const data = rows.slice(lo, Math.min(hi + 1, lo + API_MAX));
        return Promise.resolve({ data: single ? data[0] ?? null : data, error: null }).then(res, rej);
      },
    };
    return b;
  };
  return { from, rpc: rpc || (async () => ({ data: null, error: { message: 'no rpc here' } })) };
}

// --------------------------------------------------------------------------------------------------- A-01 an edited question
const B1 = U(701);
const B2 = U(702);
/** [question, version, lifecycle, batch] */
const VERSIONS = [
  ['q1', 1, 'DRAFT', B1],
  ['q2', 1, 'PUBLISHED', B1], // published, then a revision was started in the Bank (no batch of its own)
  ['q2', 2, 'DRAFT', null],
  ['q3', 1, 'SUPERSEDED', B1], // its revision is published
  ['q3', 2, 'PUBLISHED', null],
  ['q4', 1, 'SUPERSEDED', B1], // two versions that both carry the batch: still one question
  ['q4', 2, 'APPROVED', B1],
  ['q5', 1, 'REJECTED', B1],
  ['q6', 1, 'DRAFT', B2],
];
function batchWorld() {
  const versions = VERSIONS.map(([q, n, life, batch], i) => ({
    id: `${q}-v${n}`, question_id: q, version_number: n, question_text: `Question ${q}`, difficulty: 'easy', language: 'en', lifecycle_status: life, created_at: `2026-12-16T10:0${i}:00Z`,
    questions: { canonical_topic_id: U(21), exam_id: U(1), topics: { name: 'Percentage' } }, question_version_authoring: { origin: batch ? 'CSV_IMPORT' : 'MANUAL', import_batch_id: batch },
  }));
  return {
    question_versions: versions,
    question_version_authoring: versions.map((v) => ({ version_id: v.id, import_batch_id: v.question_version_authoring.import_batch_id, question_versions: { question_id: v.question_id, lifecycle_status: v.lifecycle_status } })),
    question_import_batches: [{ id: B1, origin: 'CSV_IMPORT', target_exam_id: U(1), target_topic_id: U(21), created_by: 'me', created_at: '2026-12-16T10:00:00Z' }],
    exams: [{ id: U(1), title: 'SSC CGL' }],
    topics: [{ id: U(21), subject_id: U(11) }],
    canonical_taxonomy_nodes: [{ id: U(11), name: 'Quantitative Aptitude' }],
  };
}
async function ruleBatch(overrides = {}) {
  const db = fakeDb(batchWorld());
  const load = loader({
    'server-only': {},
    // RBAC-FIX R-A: the guard's context carries can(key) (no role); a Staff-preset member, as the old role-less mock was
    '@/lib/auth/require-admin': { guardAdminAction: async () => ({ ok: true, userId: U(9), userEmail: 'admin', isOwner: false, roleNames: ['Staff'], permissions: STAFF_PA, can: (k) => STAFF_PA.includes(k) }), safeMessage: (m) => m },
    '@/lib/supabase/server': { createAdminServerSupabaseClient: () => db },
    '@/lib/admin/studio-settings': {},
    '@/lib/syllabus/published-topic-exams': {},
  }, overrides);
  const { AdminQuestionFactoryService } = load(SVC);
  const list = async (batchId) => {
    const r = await AdminQuestionFactoryService.listReviewQueue({ batchId, limit: 500 });
    assert(r.success, `Review list: ${JSON.stringify(r)}`);
    return r.data.map((x) => x.versionId).sort().join();
  };
  assert((await list(B1)) === 'q1-v1,q2-v2,q4-v2', `the import's Review view: ${await list(B1)} (want q1-v1, q2-v2, q4-v2)`);
  assert((await list(B2)) === 'q6-v1' && (await list(U(799))) === '', 'another import\'s questions are in the view');
  const recent = await load(READS).loadRecentImports(db, 'me');
  assert(recent && recent.length === 1, 'recent imports');
  assert(recent[0].count === 5 && recent[0].approved === 3, `Recent imports: ${recent[0].approved} of ${recent[0].count} approved (want 3 of 5: q2, q3, q4)`);
  const text = overrides[QUEUE] ?? read(QUEUE);
  assert(!/becomes a new version and leaves this view/.test(text) && /An edited question stays in this view until it is published or rejected\./.test(text), 'the Review sentence is wrong');
}

// ------------------------------------------------------------------------------------------------------- A-02 topic names
const topic = (n, name, slug, subject, active = true) => ({ id: U(n), name, slug, subject_id: U(subject), is_active: active });
const TAXONOMY = {
  subjects: [{ id: U(11), name: 'Quantitative Aptitude', slug: 'quant', is_active: true }, { id: U(12), name: 'Reasoning', slug: 'reasoning', is_active: true }],
  topics: [
    topic(21, 'Percentage', 'percentage', 11),
    topic(24, 'Time & Work', 'time-work', 11),
    topic(25, 'Time, Speed & Distance', 'tsd', 11),
    topic(26, 'Boats & Streams', 'boats', 11, false), // inactive
    topic(27, 'Number Series', 'number-series', 11),
    topic(28, 'Series', 'reasoning-series', 12),
    topic(29, 'Coding / Decoding', 'coding-a', 12),
    topic(30, 'Coding-Decoding', 'coding-b', 12), // the database forbids such twins today; the rule must not depend on it
  ],
  taxonomy_node_aliases: [
    [25, 'Speed Distance and Time', 'speed distance and time'],
    [26, 'Upstream Downstream', 'upstream downstream'],
    [27, 'Missing Number', 'missing number'],
    [28, 'Missing Number', 'missing number'],
    [21, 'Number Series', 'number series'], // another topic's exact name: the exact match wins
    [99, 'Sets', 'sets'], // not a topic
  ].map(([n, alias, normalized_alias], i) => ({ id: U(900 + i), node_id: U(n), alias, normalized_alias })),
  exams: [{ id: U(1), title: 'SSC CGL', slug: 'ssc-cgl', is_active: true, exam_categories: { is_internal: false } }],
};
/** [what the CSV says, the section, the topic it must find (null = refused)] */
const NAMES = [
  ['Time & Work', 'quant', 24], ['time-work', 'quant', 24], [U(24), 'quant', 24],
  ['Time and Work', 'quant', 24], ['TIME  AND WORK.', 'quant', 24], ['Time, Speed and Distance', 'quant', 25],
  ['Speed, Distance & Time', 'quant', 25], ['Number Series', 'quant', 27], ['Missing number', 'quant', 27], ['missing-number', 'reasoning', 28],
  ['Boats & Streams', 'quant', null], ['boats and streams', 'quant', null], ['upstream / downstream', 'quant', null],
  ['Coding Decoding', 'reasoning', null], ['Time and Work', 'reasoning', null], ['Sets', 'quant', null], ['Work', 'quant', null], ['&', 'reasoning', null], ['...', 'quant', null],
];
async function ruleTopics(overrides = {}) {
  const load = loader({ 'server-only': {} }, overrides);
  const { QuestionTaxonomyResolver } = load(RESOLVER);
  const C = load(CHECK);
  const db = fakeDb(TAXONOMY);
  const resolve = (name, subject, d = db) => new QuestionTaxonomyResolver(d).resolveByReferences({ subject, topic: name, exam: 'ssc-cgl' });
  for (const [name, subject, want] of NAMES) {
    const r = await resolve(name, subject);
    const got = r.target ? r.target.topicId : null;
    assert(got === (want ? U(want) : null), `server: "${name}" in ${subject} → ${got ?? r.error} (want ${want ? U(want) : 'refused'})`);
    if (!want) assert(C.classifyRow(r.error).topicFound === false, `"${name}": the page does not offer Pick for "${r.error}"`);
    const vocab = await load(READS).loadSubjectVocab(db, TAXONOMY.subjects.find((s) => s.slug === subject).id);
    const m = C.matchTopic(name, vocab.topics);
    assert((m ? m.id : null) === got, `browser: "${name}" in ${subject} → ${m ? m.name : null}, the server says ${got}`);
  }
  // no section given: the same other name on two topics stays ambiguous, never guessed
  const two = await resolve('Missing Number', null);
  assert(!two.target && /is ambiguous/.test(two.error), `two topics: ${JSON.stringify(two)}`);
  // the other names cannot be read: an error (the row is refused), not "not found" and never a guess
  const broken = fakeDb(TAXONOMY, { fail: (t) => (t === 'taxonomy_node_aliases' ? { data: null, error: { message: 'timeout' } } : null) });
  let threw = false;
  await resolve('Time and Work', 'quant', broken).catch(() => (threw = true));
  assert(threw, 'a failed alias read is not an error');
  assert((await load(READS).loadSubjectVocab(broken, U(11))) === null, 'the page shows topics without their other names after a failed read');
  // the page shows what was matched
  const tw = { id: U(24), name: 'Time & Work', slug: 'time-work' };
  assert(C.topicWrittenAs(' Time and Work ', tw) === 'Time and Work' && C.topicWrittenAs('time & work', tw) === null && C.topicWrittenAs('time-work', tw) === null && C.topicWrittenAs('x', null) === null, 'topicWrittenAs');
  assert(/\{topicWrittenAs\(x\.r\.topic \?\? "", x\.topic\)\} → /.test(overrides[STUDIO] ?? read(STUDIO)), 'the page does not show the matched topic');
}

// ------------------------------------------------------------------------------------------------ A-03 / A-04 duplicates
const STEM = 'A train three hundred metres long crosses a platform two hundred metres long in twenty five seconds find its speed in kilometres per hour today';
const WORDS = STEM.split(' ');
const variant = (k) => WORDS.map((w, i) => (i < k ? `zq${i}x` : w)).join(' ');
const CGL = U(1);
const GD = U(2);
const ALGEBRA = U(31);
const TRAINS = U(32);
const checksum = (stem) => crypto.createHash('sha256').update(loader()(CHECK).stemKey(stem)).digest('hex'); // = the SQL rule (A-05)
const ck = new Map();
const sum = (stem) => ck.get(stem) ?? ck.set(stem, checksum(stem)).get(stem);

/** a stored version */
const stored = (n, stem, { exam = CGL, on = ALGEBRA, life = 'PUBLISHED', image = null } = {}) => ({
  id: `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`, question_id: `q${n}`, question_text: stem, question_image_url: image, lifecycle_status: life,
  content_checksum: sum(image ? `${stem}\nqimg${image.match(/([0-9a-f]{64})/)[1]}` : stem),
  // IMPORTER-FIXPACK (owner rule 17 Dec 2026): a version has its 4 options and its right answer — the duplicate rule compares them
  question_options: ['60', '72', '84', '96'].map((t, i) => ({ option_key: 'ABCD'[i], option_text: t, option_image_url: null })), question_answers: [{ correct_option_key: 'B' }], questions: { exam_id: exam, canonical_topic_id: on, topics: { name: on === ALGEBRA ? 'Algebra' : 'Trains' }, exams: { title: exam === CGL ? 'SSC CGL' : 'SSC GD' } },
});
const csvRow = (stem, patch = {}) => ({
  question_text: stem, options: JSON.stringify({ A: '60', B: '72', C: '84', D: '96' }), options_type: 'text', correct_answer: 'B', difficulty: 'easy', topic: 'Trains', section_name: 'quant', exam: 'ssc-cgl', category_id: CGL,
  explanation: 'The train covers 500 m in 25 s, so its speed is 20 m/s, which is 72 km/h.', question_image: '', is_active: 'true', language: 'english', ...patch,
});
/** the database of an import: the bank + the two database functions the importer calls */
function importDb(bank, opts = {}) {
  const tables = {
    question_versions: [...bank],
    subjects: [{ id: U(11), name: 'Quantitative Aptitude', slug: 'quant', is_active: true }],
    topics: [topic(31, 'Algebra', 'algebra', 11), topic(32, 'Trains', 'trains', 11)],
    taxonomy_node_aliases: [],
    exams: [{ id: CGL, title: 'SSC CGL', slug: 'ssc-cgl', is_active: true, exam_categories: { is_internal: false } }, { id: GD, title: 'SSC GD', slug: 'ssc-gd', is_active: true, exam_categories: { is_internal: false } }],
    mistake_cognitive_types: [],
  };
  let next = 5000;
  const written = [];
  const db = fakeDb(tables, {
    ...opts,
    rpc: async (name, args) => {
      if (name === 'fn_qf_find_exact_duplicates') {
        const on = tables.question_versions.filter((v) => v.questions.canonical_topic_id === args.p_topic_id && v.lifecycle_status !== 'REJECTED' && v.question_id !== args.p_exclude_question_id);
        return { data: args.p_stems.map((s, index) => ({ index, checksum: sum(s), duplicate_version_id: on.find((v) => v.content_checksum === sum(s))?.id ?? null })), error: null };
      }
      assert(name === 'fn_import_question_drafts', `unexpected rpc ${name}`);
      const t = args.p_batch.target ?? args.p_batch;
      const items = args.p_batch.items.map((it) => {
        const v = stored(next++, it.stem, { exam: t.exam_id ?? t.target_exam_id, on: t.topic_id ?? t.target_topic_id, life: 'DRAFT' });
        tables.question_versions.push(v);
        written.push(v);
        return { client_ref: it.client_ref, question_id: v.question_id, version_id: v.id };
      });
      return { data: { success: true, batch_id: `b${next}`, items }, error: null };
    },
  });
  db.storage = { from: () => ({ list: async (_f, { search }) => ({ data: [{ name: search }], error: null }) }) };
  return { db, written };
}
async function importRows(load, bank, rows, { mode = 'dry-run', ...opts } = {}) {
  const { db, written } = importDb(bank, opts);
  const r = await load(CSV).QuestionCsvImporterService.run({ rows, mode, actorId: U(9), supabase: db });
  return { rows: r.rows, written };
}
const why = (r) => `${r.status} ${[...r.errors, ...r.warnings].join(' | ')}`;

async function ruleSameExam(overrides = {}) {
  const load = loader({ 'server-only': {} }, overrides);
  const C = load(CHECK);
  const one = async (bank, patch = {}, stem = STEM) => (await importRows(load, bank, [csvRow(stem, patch)])).rows[0];
  // refused: the same question (wording, options, right answer) in the same exam under another topic, whatever the spelling of the text
  // IMPORTER-FIXPACK (owner rule 17 Dec 2026): other options = another question (it imports); the message quotes the question, no version id
  const copy = await one([stored(1, STEM)], { options: JSON.stringify({ A: '96', B: '72', C: '84', D: '60' }) }, `  ${STEM.toUpperCase()}?`);
  assert(copy.status === 'REJECTED' && copy.errors.some((e) => /Exact duplicate of existing question "A train three hundred metres long [^"]*…" in another topic of this exam \(Algebra\)\.( \[question:[0-9a-f-]{36}\])?$/.test(e)), `exact copy in the same exam, another topic: ${why(copy)}`);
  const otherOptions = await one([stored(1, STEM)], { options: JSON.stringify({ A: '1', B: '2', C: '3', D: '4' }) }, `  ${STEM.toUpperCase()}?`);
  assert(otherOptions.status === 'ACCEPTED', `the same wording with other options is another question: ${why(otherOptions)}`);
  assert(C.classifyRow(copy.errors.join(' ')).status === 'inBank', 'the page does not label it "Already in bank"');
  // accepted: another exam under another topic; a rejected copy; other figures (a warning)
  const other = await one([stored(1, STEM, { exam: GD })]);
  assert(other.status === 'ACCEPTED' && other.warnings.length === 0, `a copy in another exam and topic: ${why(other)}`);
  const rejected = await one([stored(1, STEM, { life: 'REJECTED' })]);
  assert(rejected.status === 'ACCEPTED' && rejected.warnings.length === 0, `a rejected copy: ${why(rejected)}`);
  const figure = await one([stored(1, STEM, { image: img('a') })], { question_image: img('b') });
  assert(figure.status === 'ACCEPTED' && figure.warnings.some((w) => /Same wording as existing question "A train [^"]*" in another topic of this exam \(Algebra\) but different figures/.test(w)), `the same wording with another figure: ${why(figure)}`);
  const sameFigure = await one([stored(1, STEM, { image: img('a') })], { question_image: img('a') });
  assert(sameFigure.status === 'REJECTED', `the same wording with the same figure: ${why(sameFigure)}`);
  // near copies (all 4 options the same): a "Likely duplicate" warning, never a refusal (IMPORTER-FIXPACK, owner 17 Dec 2026)
  const { jaccardSimilarity } = load(GATES);
  const near = [1, 2, 3, 4, 5].map(variant).find((s) => jaccardSimilarity(s, STEM) >= 0.85 && s !== STEM);
  const far = [1, 2, 3, 4, 5].map(variant).find((s) => jaccardSimilarity(s, STEM) >= 0.7 && jaccardSimilarity(s, STEM) < 0.85);
  assert(near && far, 'could not build near / far stems');
  const n = await one([stored(1, STEM)], {}, near);
  const LIKELY = /Likely duplicate \(0\.\d\d\): all 4 options are the same as existing question "A train [^"]*" in another topic of this exam \(Algebra\) — it imports/;
  assert(n.status === 'ACCEPTED' && n.warnings.some((w) => LIKELY.test(w)), `a near copy under another topic: ${why(n)}`);
  const f = await one([stored(1, STEM)], {}, far);
  assert(f.status === 'ACCEPTED' && f.warnings.every((w) => LIKELY.test(w)), `a farther copy under another topic: ${why(f)}`);
  // the rules on the SAME topic are as before: any exam
  const sameTopic = await one([stored(1, STEM, { on: TRAINS, exam: GD })]);
  assert(sameTopic.status === 'REJECTED' && /on this topic — already in exam: SSC GD\./.test(sameTopic.errors.join(' ')), `the same topic in another exam: ${why(sameTopic)}`);
  const nearTopic = await one([stored(1, STEM, { on: TRAINS })], {}, near);
  assert(nearTopic.status === 'ACCEPTED' && nearTopic.warnings.some((w) => /^\[GATE_5_ANTI_DUPLICATE\] Likely duplicate \(0\.\d\d\): all 4 options are the same as existing question "A train [^"]*" on this topic/.test(w)), `a near copy on the same topic: ${why(nearTopic)}`);
  // an edit does not collide with its own question
  const { db } = importDb([stored(1, STEM)]);
  assert((await load(IMP).createDbGateLookups(db, { excludeQuestionId: 'q1' }).listExamStems(CGL, TRAINS)).length === 0, 'an edited question is a copy of itself');
}

async function ruleEveryPage(overrides = {}) {
  const load = loader({ 'server-only': {} }, overrides);
  const filler = (n, o) => Array.from({ length: n }, (_, i) => stored(10 + i, `Filler number ${i} about something else entirely`, o));
  const one = async (bank, stem, opts) => (await importRows(load, bank, [csvRow(stem)], opts)).rows[0];
  // row 1,401 of the topic, row 1,401 of the exam: beyond the API's 1,000
  const near = await one([...filler(1400, { on: TRAINS }), stored(9000, STEM, { on: TRAINS })], variant(1));
  // IMPORTER-FIXPACK (owner 17 Dec 2026): a near copy is a warning; that it is NAMED proves page 2 was read
  assert(near.status === 'ACCEPTED' && near.warnings.some((w) => /Likely duplicate \(0\.\d\d\): all 4 options are the same as existing question "A train [^"]*" on this topic/.test(w)), `a near copy after row 1,000 of the topic: ${why(near)}`);
  const exact = await one([...filler(1400), stored(9000, STEM)], STEM);
  assert(exact.status === 'REJECTED' && /Exact duplicate of existing question "A train [^"]*" in another topic/.test(exact.errors.join(' ')), `a copy after row 1,000 of the exam: ${why(exact)}`);
  // a later page fails / answers with something that is not a list → refused, whichever lookup it is
  for (const on of [TRAINS, ALGEBRA]) {
    for (const [label, answer] of [['fails', { data: null, error: { message: 'timeout' } }], ['is not a list', { data: null, error: null }]]) {
      const r = await one(filler(1400, { on }), STEM, { fail: (t, from) => (t === 'question_versions' && from === 1000 ? answer : null) });
      assert(r.status === 'REJECTED' && /fail-closed/.test(r.errors.join(' ')), `page 2 ${label} (${on === TRAINS ? 'topic' : 'exam'}): ${why(r)}`);
    }
  }
  // more questions than one check compares → refused, never half-compared
  const { MAX_STEMS_FOR_DUPLICATE_CHECK: max } = load(IMP);
  assert(max === 20_000, `the bound is ${max}`);
  const many = (on) => {
    const base = stored(1, 'x', { on });
    return Array.from({ length: max }, (_, i) => ({ ...base, id: String(i).padStart(8, '0') }));
  };
  for (const on of [TRAINS, ALGEBRA]) {
    const r = await one(many(on), STEM);
    assert(r.status === 'REJECTED' && /fail-closed/.test(r.errors.join(' ')), `${max} questions (${on === TRAINS ? 'topic' : 'exam'}): ${why(r).slice(0, 200)}`);
  }
}

// --------------------------------------------------------------------------------------------- A-05 repeated in this CSV
async function ruleRepeats(overrides = {}) {
  const load = loader({ 'server-only': {} }, overrides);
  const C = load(CHECK);
  const ready = { status: 'ready', topicFound: true, reasons: [], warnings: [] };
  const problem = { status: 'problem', topicFound: true, reasons: ['x'], warnings: [] };
  const labels = (checks, rows) => C.markRepeats(checks, rows).map((c) => c.status).join();
  // what the import does with the same CSV (two topics, so two groups): the second copy is refused
  const rows = [csvRow(STEM), csvRow(`${STEM}?`, { topic: 'Algebra' }), csvRow('Solve for x when three x plus nine equals thirty six', { topic: 'Algebra' })];
  const dry = await importRows(load, [], rows);
  assert(dry.rows.every((r) => r.status === 'ACCEPTED'), `dry run: ${dry.rows.map(why).join(' / ')}`);
  const run = await importRows(load, [], rows, { mode: 'commit' });
  assert(run.rows.map((r) => r.status).join() === 'IMPORTED,REJECTED,IMPORTED' && run.written.length === 2, `import: ${run.rows.map(why).join(' / ')}`);
  assert(labels([ready, ready, ready], rows) === 'ready,repeat,ready', `labels: ${labels([ready, ready, ready], rows)} — the import skips row 2`);
  assert(C.markRepeats([ready, ready], rows)[1].reasons.join() === 'Same question as row 1 of this CSV.', 'the reason');
  // only a row that imports counts as the earlier one; another exam, other figures or (IMPORTER-FIXPACK, owner 17 Dec 2026) other
  // options are another question
  assert(labels([problem, ready], rows) === 'problem,ready', 'a row that is not imported hides the next one');
  assert(labels([ready, ready], [rows[0], csvRow(STEM, { category_id: GD })]) === 'ready,ready', 'another exam');
  assert(labels([ready, ready], [csvRow(STEM, { question_image: img('a') }), csvRow(STEM, { question_image: img('b') })]) === 'ready,ready', 'other figures');
  assert(labels([ready, ready], [csvRow(STEM, { question_image: img('a') }), csvRow(STEM, { question_image: img('a') })]) === 'ready,repeat', 'the same figure');
  const opt = (c) => ({ options_type: 'image', options: JSON.stringify({ A: img(c), B: img('1'), C: img('2'), D: img('3') }) });
  assert(labels([ready, ready], [csvRow(STEM, opt('a')), csvRow(STEM, opt('b'))]) === 'ready,ready' && labels([ready, ready], [csvRow(STEM, opt('a')), csvRow(STEM, opt('a'))]) === 'ready,repeat', 'image options');
  assert(labels([ready, ready], [csvRow(STEM), csvRow(STEM, { options: JSON.stringify({ A: '1', B: '2', C: '3', D: '4' }) })]) === 'ready,ready', 'other options');
  assert(/setChecks\(markRepeats\(out, rows\)\);/.test(overrides[STUDIO] ?? read(STUDIO)), 'the page does not use markRepeats');
  // the wording rule = the SQL rule (fn_question_stem_checksum)
  const sql = read(CORE_SQL);
  const fn = sql.slice(sql.indexOf('FUNCTION public.fn_question_stem_checksum'), sql.indexOf("'hex');", sql.indexOf('FUNCTION public.fn_question_stem_checksum')));
  const chars = (cls) => [...new Set([...cls.replace(/\\(.)/g, '$1')])].sort().join('');
  const sqlClass = /'\[((?:''|[^'])+?)\]', ' ', 'g'\)/.exec(fn);
  // IMPORTER-FIXPACK: stemKey reads the ONE copy of the rule, checksumText (lib/questions/duplicate-rule.ts)
  assert(/export function stemKey\(stem: string\): string \{\s*return checksumText\(stem\);/.test(overrides[CHECK] ?? read(CHECK)), 'stemKey is not the shared rule');
  const RULE_SRC = overrides[RULE] ?? read(RULE);
  const tsClass = /\.replace\(\/\[((?:\\.|[^\]])+)\]\/g, " "\)/.exec(RULE_SRC.slice(RULE_SRC.indexOf('export function checksumText')));
  assert(sqlClass && tsClass && chars(sqlClass[1].replace(/''/g, "'")) === chars(tsClass[1]), 'the punctuation differs from the SQL rule');
  assert(fn.includes("'(^|[^0-9])\\.|\\.([^0-9]|$)', '\\1 \\2', 'g'") && fn.includes("lower(normalize(COALESCE(p_stem, ''), NFKC))"), 'the SQL rule changed');
  for (const [a, b, same] of [['What is 3.5 + 2?', 'what is  3.5 + 2', true], ['What is 3.5 + 2?', 'What is 35 + 2?', false], ['Find x.', '(Find) “x”', true], ['5 - 3', '5 + 3', false], ['ＦＩＮＤ x', 'find x', true]]) assert((C.stemKey(a) === C.stemKey(b)) === same, `"${a}" / "${b}"`);
}

(async () => {
  console.log('IMPORTER-POLISH-A · topic names, duplicates and edited questions — offline gate');

  await test('A-01 an edited question stays in its import, counted once', async () => {
    await ruleBatch();
    return controls(ruleBatch, [
      ['the old filter: only versions that carry the batch', SVC, "query = query.in('question_id', batchQuestionIds);", "query = query.eq('question_version_authoring.import_batch_id', filters.batchId);"],
      ['no filter at all', SVC, "if (batchQuestionIds) query = query.in('question_id', batchQuestionIds);", ''],
      ['each version counted', READS, 'questions.set(v.question_id, q);', 'questions.set(row.version_id, q);'],
      ['a published revision is not looked up', READS, 'if (q) q.approved = true;', ''],
      ['the old sentence', QUEUE, 'An edited question stays in this view until it is published or rejected.', 'A draft edited in Review becomes a new version and leaves this view.'],
    ]);
  });
  await test('A-02 topic names: exact, then other names; never a guess; the browser = the server', async () => {
    await ruleTopics();
    return `${NAMES.length} names; ${await controls(ruleTopics, [
      // IMPORTER-FIXPACK (F6): the exact-name step now keeps its hits in `hits` (a plural-free fallback follows it)
      ['two topics: the first is taken (server)', RESOLVER, 'const hits = topics.filter((t) => aliased.has(t.id) || normalizeTaxonomyName(t.name) === wanted);', 'const hits = topics.filter((t) => aliased.has(t.id) || normalizeTaxonomyName(t.name) === wanted).slice(0, 1);'],
      ['two topics: the first is taken (browser)', CHECK, 'return hits.length === 1 ? hits[0] : null;', 'return hits[0] ?? null;'],
      ['inactive topics are matched', RESOLVER, "this.supabase.from('topics').select('id, name, slug, subject_id, is_active').eq('is_active', true);", "this.supabase.from('topics').select('id, name, slug, subject_id, is_active');"],
      ['another section\'s topic is matched', RESOLVER, "if (subjectId) topicQuery = topicQuery.eq('subject_id', subjectId);", ''],
      ['a failed alias read is ignored', RESOLVER, ".eq('normalized_alias', wanted).limit(1000);\n    if (error) throw lookupError('Topic alias', error);", ".eq('normalized_alias', wanted).limit(1000);"],
      ['other names before the exact name', RESOLVER, 'if (topicMatches.length === 0) topicMatches = await this.topicsByOtherName(topicRef, topics || []);', 'topicMatches = [...new Set([...topicMatches, ...(await this.topicsByOtherName(topicRef, topics || []))])];'],
      ['no other names in the browser', CHECK, '[t.name, ...(t.aliases ?? [])]', '[t.name]'],
      ['the page hides a failed read', READS, '    if (r.error || r.truncated) return null;\n    for (const a of r.data)', '    for (const a of r.data)'],
    ])}`;
  });
  await test('A-03 the same exam under another topic: an exact copy is refused, a near copy is a warning', async () => {
    await ruleSameExam();
    return controls(ruleSameExam, [
      // IMPORTER-FIXPACK (owner rule 17 Dec 2026): the controls follow the code to the shared rule and the new Gate 5
      ['the other-topic check is removed', GATES, "      inExam.forEach(({ row: stored, id }) => judge(", "      [].forEach(({ row: stored, id }) => judge("],
      ['every exam is compared', IMP, "          .eq('questions.exam_id', examId)\n", ''],
      ['rejected copies count', IMP, "          .neq('questions.canonical_topic_id', topicId)\n          .neq('lifecycle_status', 'REJECTED')", "          .neq('questions.canonical_topic_id', topicId)"],
      ['a near copy is refused', RULE, '  if (all > 0 && shared === all) return { kind: "likely", similarity };', '  if (all > 0 && shared === all) return { kind: "exact" };'],
      ['a near copy is silent', RULE, '  if (similarity < QF_NEAR_DUP_WARN_THRESHOLD) return null;', '  return null;'],
      ['an edit collides with itself', IMP, "      return rows\n        .filter((r) => !excludeQuestionId || r.question_id !== excludeQuestionId)\n        .map((r) => storedForDuplicates(r));\n    },\n    findMissingImages", '      return rows\n        .map((r) => storedForDuplicates(r));\n    },\n    findMissingImages'],
      ['the page cannot label it', GATES, "if (v.kind === 'exact') errors.push(`Exact duplicate of ${quote(stored)} ${where}", "if (v.kind === 'exact') errors.push(`Copy of ${quote(stored)} ${where}"],
    ]);
  });
  await test('A-04 the duplicate lookups read every page; a failed or cut-short lookup refuses the row', async () => {
    await ruleEveryPage();
    return controls(ruleEveryPage, [
      ['the old read: the first 1,000 rows, silently', PAGES, 'if (rows.length < to - from + 1) return', 'return'],
      ['a cut-short list passes', PAGES, 'if (r.truncated) throw new RowLimitError(', 'if (false) throw new RowLimitError('],
      ['a failed page passes', PAGES, 'if (r.error) throw new RowLimitError(', 'if (false) throw new RowLimitError('],
      ['an answer that is not a list passes', IMP, "{ data: null, error: error || new Error('unexpected stem response') }", '{ data: [], error }'],
      ['a failed exam lookup passes', GATES, 'const msg = `Duplicate lookup in this exam failed (fail-closed): ${errMessage(err)}`;\n      candidates.forEach((c) => itemReports[c.index].gates.GATE_5_ANTI_DUPLICATE.errors.push(msg));', ''],
      ['a failed topic lookup passes', GATES, 'const msg = `Near-duplicate lookup failed (fail-closed): ${errMessage(err)}`;\n      candidates.forEach((c) => itemReports[c.index].gates.GATE_5_ANTI_DUPLICATE.errors.push(msg));', ''],
    ]);
  });
  await test('A-05 "Repeated in this CSV" = what the import skips; the wording rule = the SQL rule', async () => {
    await ruleRepeats();
    return controls(ruleRepeats, [
      // IMPORTER-FIXPACK: markRepeats reads the shared rule (lib/questions/duplicate-rule.ts); the controls follow it
      ['no label', CHECK, 'if (v.kind === "exact") return { ...c, status: "repeat" as const', 'if (false) return { ...c, status: "repeat" as const'],
      ['a row that is not imported counts', CHECK, '    if (c.status !== "ready" || !stemKey(r.question_text ?? "")) return c;', '    if (!stemKey(r.question_text ?? "")) return c;\n    if (c.status !== "ready") { earlier.push({ i, exam: String(r.category_id ?? "").trim().toLowerCase(), id: questionIdentity(rowQuestion(r)) }); return c; }'],
      ['the exam is ignored', CHECK, '      if (e.exam !== exam) continue;\n', ''],
      ['the figures are ignored', RULE, '  const sameText = sameChecksum ?? (a.wording === b.wording && a.figure === b.figure && pics(a) === pics(b));', '  const sameText = sameChecksum ?? a.wording === b.wording;'],
      ['a decimal point is dropped', RULE, '/(^|[^0-9])\\.|\\.([^0-9]|$)/g, "$1 $2"', '/\\./g, ""'],
      ['another punctuation list', RULE, '…–—·।॥]/g', '…–—·।]/g'],
      ['the page does not label', STUDIO, 'setChecks(markRepeats(out, rows));', 'setChecks(out);'],
    ]);
  });

  console.log(`\nIMPORTER-POLISH-A: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
