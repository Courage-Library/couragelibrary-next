#!/usr/bin/env node
/**
 * QUESTION-EDIT-FIX (owner, 16 Dec 2026) — editing a question draft and creating a revision work again.
 * Since EXAM-QUESTION-LINK-1 (6 Dec) Gate 1 requires the exam, and the edit path sent none: every edit was refused.
 * Offline: the REAL server actions, service, resolver and five gates over a fake database (no network). The fake returns
 * only the columns a read asks for, so a read that forgets questions.exam_id fails here as it would live.
 *
 *   E  edits work: Bank (draft, changes requested, revision after publish) and Review; the exam is the stored one
 *   X  the exam cannot be changed or bypassed: another exam in the form or in the item is refused, nothing is written;
 *      a question without an exam, and one of an internal exam, stay refused; Gates 1, 2, 4 and 5 still refuse
 *   P  past paper: the exam title is looked up to its slug on the server; unknown / ambiguous names are refused
 *   K  authoring data the form does not send is kept (bulk-import source, wrong-option explanations, mistake type, the past
 *      paper's tier / shift / reference, "adapted"); what it does send wins
 *   N  negative controls: the same scenarios on a source with one part of the fix removed must fail
 *
 * Run: node scripts/test_question_edit_fix.cjs
 */
require('./db/safe-net.cjs'); // SAFE-NET: masked output
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const abs = (rel) => path.join(ROOT, rel);
const ACTIONS = 'app/(site)/admin/actions.ts';
const QF_ACTIONS = 'actions/question-factory.actions.ts';
const SERVICE = 'services/question-factory/admin-question-factory.service.ts';
const VALIDATION = 'services/question-factory/question-validation.service.ts';
const RESOLVER = 'services/question-factory/question-taxonomy-resolver.ts';
const EXAM_REF = 'lib/questions/exam-ref.ts'; // IMPORTER-FIXPACK: the shared exam rule
const AUTHORING = 'services/question-factory/question-edit-authoring.ts';

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String((e && e.message) || e).slice(0, 1200)}`);
  }
}
function assert(c, m) {
  if (!c) throw new Error(m || 'assertion failed');
}

// ---------- TS transpile, @/ alias, per-file source overrides ----------
let overrides = {}; // absolute path → source
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return resolveFilename.call(this, request.startsWith('@/') ? abs(request.slice(2)) : request, ...rest);
};
for (const ext of ['.ts', '.tsx'])
  require.extensions[ext] = (module, filename) =>
    module._compile(
      ts.transpileModule(overrides[filename] ?? fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
      }).outputText,
      filename,
    );

// ---------- fake database ----------
const TOPIC = '22222222-2222-4222-8222-222222222222';
const EXAM = '66666666-6666-4666-8666-666666666666';
const OTHER_EXAM = '77777777-7777-4777-8777-777777777777';
const QA_EXAM = '88888888-8888-4888-8888-888888888888';
// RBAC-FIX R-A: access comes from the team tables (fn_my_access), never app_metadata — the editor holds the Admin preset
const { myAccess } = require('./lib/rbac-access-fixture.cjs');
const ADMIN = { id: '11111111-1111-4111-8111-111111111111', email: 'admin@courage-library.test', app_metadata: {}, user_metadata: {} };
const TEAM = { [ADMIN.id]: 'admin' };
const EXAMS = [
  { id: EXAM, slug: 'ssc-cgl', title: 'SSC CGL', is_active: true, exam_categories: { is_internal: false } },
  { id: OTHER_EXAM, slug: 'ssc-gd', title: 'SSC GD', is_active: false, exam_categories: { is_internal: false } },
  { id: QA_EXAM, slug: 'qa-exam', title: 'QA exam', is_active: false, exam_categories: { is_internal: true } },
  { id: 'twin-1', slug: 'twin-a', title: 'Twin exam', is_active: true, exam_categories: { is_internal: false } },
  { id: 'twin-2', slug: 'twin-b', title: 'Twin exam', is_active: true, exam_categories: { is_internal: false } },
];
const IMPORT_INFO = { sourceRef: 'paper-7.pdf #12', flags: ['check-key'] };
const RATIONALE = { A: 'forgets 18/5', C: 'uses 3 s', D: 'wrong ratio' };
const STORED = { clientRef: 'row-12', sourceType: 'ORIGINAL', distractorRationale: RATIONALE, cognitiveTrap: 'UNIT_SLIP', pyq: null, gateWarnings: ['old warning'], importInfo: IMPORT_INFO };
const PAPER = { examSlug: 'ssc-cgl', year: 2022, tier: 'Tier-I', shift: 'Shift 2', reference: 'SSC CGL 2022 Tier-I Shift 2' };
/** IMPORTER-POLISH-B (owner, 2026-12-17): the validator writes a shift as its number ("Shift 2" → "2"); all else is kept as stored */
const PAPER_KEPT = { ...PAPER, shift: '2' };

const state = { calls: [] };
/** world: the stored question; every scenario starts from a fresh one */
function setWorld(w = {}) {
  Object.assign(state, { lifecycle: 'DRAFT', examId: EXAM, stored: STORED, older: null, duplicate: null, calls: [] }, w);
}
/** keep only what the select string names (a forgotten column is missing, as on the real Data API) */
const pick = (row, columns) => Object.fromEntries(Object.entries(row).filter(([k]) => new RegExp(`\\b${k}\\b`).test(columns)));

function rowsOf(table, columns, filters) {
  const eq = (col) => (filters.find((f) => f[0] === 'eq' && f[1] === col) || [])[2];
  if (table === 'exams') {
    let rows = EXAMS;
    for (const [op, col, v] of filters) {
      if (op === 'eq') rows = rows.filter((r) => r[col] === v);
      if (op === 'ilike') rows = rows.filter((r) => r[col].toLowerCase() === v.replace(/\\(.)/g, '$1').toLowerCase());
    }
    return rows.map((r) => pick(r, columns));
  }
  if (table === 'topics') return eq('id') === TOPIC ? [{ id: TOPIC, name: 'Speed', slug: 'speed', description: '', is_active: true, subject_id: 's1', subjects: { id: 's1', name: 'Quant', is_active: true } }] : [];
  if (table === 'mistake_cognitive_types') return [{ id: 'UNIT_SLIP' }];
  const version = { id: 'v1', question_id: 'q1', version_number: 1, is_current: state.lifecycle === 'PUBLISHED', lifecycle_status: state.lifecycle, question_version_authoring: [{ authoring_metadata: state.stored }] };
  if (table === 'questions') return [pick({ id: 'q1', canonical_topic_id: TOPIC, exam_id: state.examId, question_versions: [{ id: 'v1', lifecycle_status: state.lifecycle }] }, columns)];
  if (table === 'question_versions') {
    if (/question_text/.test(columns)) return []; // near-duplicate read: no other stem on the topic
    const inner = /questions!inner\(([^)]*)\)/.exec(columns);
    const rows = [version, ...(state.older ? [{ ...version, id: 'v0', is_current: false, version_number: 9, question_version_authoring: [{ authoring_metadata: state.older }] }] : [])];
    const orders = filters.filter((f) => f[0] === 'order');
    rows.sort((a, b) => {
      for (const [, col, o] of orders) if (a[col] !== b[col]) return (Number(a[col]) - Number(b[col])) * (o && o.ascending === false ? -1 : 1);
      return Number(b.version_number) - Number(a.version_number); // unordered: not the published one first
    });
    return rows.map((r) => ({ ...pick(r, columns), ...(inner ? { questions: pick({ canonical_topic_id: TOPIC, exam_id: state.examId }, inner[1]) } : {}) }));
  }
  return [];
}
function makeDb() {
  return {
    from(table) {
      let columns = '';
      const filters = [];
      const chain = {
        select: (c) => ((columns = c || ''), chain),
        limit: (n) => (filters.push(['limit', n]), chain),
      };
      for (const op of ['eq', 'neq', 'in', 'or', 'not', 'is', 'order', 'range', 'ilike']) chain[op] = (...a) => (filters.push([op, ...a]), chain);
      for (const op of ['insert', 'update', 'upsert', 'delete']) chain[op] = (arg) => (state.calls.push({ table, op, arg }), chain);
      const rows = () => {
        const n = (filters.find((f) => f[0] === 'limit') || [])[1];
        const r = rowsOf(table, columns, filters);
        return n ? r.slice(0, n) : r;
      };
      chain.maybeSingle = async () => ({ data: rows()[0] ?? null, error: null });
      chain.single = chain.maybeSingle;
      chain.then = (f, r) => Promise.resolve({ data: rows(), error: null, count: 0 }).then(f, r);
      return chain;
    },
    async rpc(name, args) {
      // the session's own access read (like getUser): not a data call
      if (name === 'fn_my_access') return { data: myAccess(ROOT, ADMIN, TEAM), error: null };
      if (name === 'fn_has_permission') return { data: myAccess(ROOT, ADMIN, TEAM).permissions.includes(args && args.p_key), error: null };
      if (name === 'fn_qf_find_exact_duplicates') return { data: args.p_stems.map((_, index) => ({ index, checksum: 'abc', duplicate_version_id: state.duplicate })), error: null };
      state.calls.push({ op: 'rpc', name, args });
      return { data: { success: true, version_id: 'v2', version_number: 2 }, error: null };
    },
    // BULK-IMPORT-IMAGES: the bucket holds exactly the images a…a and b…b
    storage: { from: () => ({ list: async (_folder, { search }) => ({ data: /^(a{64}|b{64})\.webp$/.test(search) ? [{ name: search }] : [], error: null }) }) },
    auth: { getUser: async () => ({ data: { user: ADMIN }, error: null }) },
  };
}
const MOCKS = {
  'server-only': {},
  'next/cache': { revalidatePath: () => undefined, revalidateTag: () => undefined, unstable_cache: (fn) => fn },
  'next/headers': { cookies: async () => ({ getAll: () => [], get: () => undefined, set: () => undefined }), headers: async () => new Map() },
  '@/lib/supabase/server': { createServerSupabaseClient: async () => makeDb(), createAdminServerSupabaseClient: () => makeDb(), createPublicServerSupabaseClient: () => makeDb() },
};
const load = Module._load;
Module._load = function (request, ...rest) {
  return Object.prototype.hasOwnProperty.call(MOCKS, request) ? MOCKS[request] : load.call(this, request, ...rest);
};
globalThis.fetch = async () => {
  throw new Error('network disabled in this gate');
};
globalThis.WebSocket ??= class {};
delete process.env.ADMIN_MFA_REQUIRED;
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'; // made-up host: only images of this host are ours

/** fresh copies of the edit path, with changed sources for the negative controls */
function loadPath(changed = {}) {
  overrides = Object.fromEntries(Object.entries(changed).map(([rel, src]) => [abs(rel), src]));
  for (const key of Object.keys(require.cache)) if (key.startsWith(abs('services/question-factory')) || key === abs(EXAM_REF) || key === abs(ACTIONS) || key === abs(QF_ACTIONS)) delete require.cache[key];
  const mods = { bank: require(abs(ACTIONS)), review: require(abs(QF_ACTIONS)) };
  overrides = {};
  return mods;
}

// ---------- what the two forms send ----------
const STEM = 'A train 120 m long passes a pole in 6 seconds. What is its speed in km/h?';
const EXPLANATION = 'Speed = 120 / 6 = 20 m/s, and 20 m/s times 18/5 equals 72 km/h.';
/** the Bank drawer's FormData (components/admin/admin-question-manager.tsx handleSaveEdit) */
function bankForm(extra = {}) {
  const f = new FormData();
  const fields = { questionId: 'q1', versionId: 'v1', statement: STEM, topicId: TOPIC, difficulty: 'medium', language: 'English', optionsType: 'text', correctOptionKey: 'B', explanation: EXPLANATION, optAText: '20 km/h', optBText: '72 km/h', optCText: '60 km/h', optDText: '54 km/h', ...extra };
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
}
/** the Review editor's item (components/admin/questions/review-queue.tsx DraftEditor) */
const reviewItem = (extra = {}) => ({
  clientRef: 'row-12', stem: STEM, language: 'en', difficulty: 'medium',
  options: [{ key: 'A', text: '20 km/h' }, { key: 'B', text: '72 km/h' }, { key: 'C', text: '60 km/h' }, { key: 'D', text: '54 km/h' }],
  correctKey: 'B', explanationMd: EXPLANATION, sourceType: 'ORIGINAL', distractorRationale: RATIONALE, cognitiveTrap: 'UNIT_SLIP', ...extra,
});
const writes = () => state.calls.filter((c) => c.op === 'rpc' || ['insert', 'update', 'upsert', 'delete'].includes(c.op));
const rpc = (name) => state.calls.find((c) => c.op === 'rpc' && c.name === name);
const meta = (name = 'fn_update_question_draft') => {
  const c = rpc(name);
  assert(c, `${name} was not called`);
  return c.args.p_payload.authoring_metadata;
};
const messageOf = (r) => String((r && (r.message || r.error)) || JSON.stringify(r));
const same = (a, b, what) => assert(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
function saved(r, name) {
  assert(r && r.success === true, `refused: ${messageOf(r)}`);
  assert(rpc(name), `${name} was not called`);
}
function refused(r, re) {
  assert(r && r.success !== true, 'the edit was accepted');
  if (re) assert(re.test(`${r.error} ${r.message}`), `another refusal: ${r.error} ${r.message}`);
  assert(writes().length === 0, `something was written: ${writes().map((c) => c.name || `${c.op} ${c.table}`).join(', ')}`);
}

/** every scenario: [id, text, run(mods)] — also what the negative controls run */
const SCENARIOS = [
  ['E-1', 'Bank edit of a draft is saved', async (m) => {
    setWorld();
    saved(await m.bank.updateQuestionHierarchyAction(null, bankForm()), 'fn_update_question_draft');
    assert(state.calls.some((c) => c.table === 'admin_audit_logs' && c.arg.action_type === 'QF_EDIT_DRAFT'), 'no audit row');
  }],
  ['E-2', 'Bank edit after "changes requested" is saved', async (m) => {
    setWorld({ lifecycle: 'CHANGES_REQUESTED' });
    saved(await m.bank.updateQuestionHierarchyAction(null, bankForm()), 'fn_update_question_draft');
  }],
  ['E-3', 'Bank edit of a published question creates a revision', async (m) => {
    setWorld({ lifecycle: 'PUBLISHED' });
    saved(await m.bank.updateQuestionHierarchyAction(null, bankForm()), 'fn_create_question_revision');
    assert(!rpc('fn_update_question_draft'), 'the published version was edited in place');
  }],
  ['E-4', 'Review edit of a draft is saved', async (m) => {
    setWorld();
    saved(await m.review.qfEditDraftAction('v1', reviewItem()), 'fn_update_question_draft');
  }],
  ['E-5', 'a question of a draft (not live) exam can be edited', async (m) => {
    setWorld({ examId: OTHER_EXAM });
    saved(await m.review.qfEditDraftAction('v1', reviewItem()), 'fn_update_question_draft');
  }],
  ['X-1', 'Bank form naming another exam is refused, nothing written (draft and published)', async (m) => {
    for (const lifecycle of ['DRAFT', 'PUBLISHED']) {
      setWorld({ lifecycle });
      refused(await m.bank.updateQuestionHierarchyAction(null, bankForm({ examId: OTHER_EXAM })), /cannot move to another exam/);
    }
    setWorld();
    saved(await m.bank.updateQuestionHierarchyAction(null, bankForm({ examId: EXAM })), 'fn_update_question_draft');
  }],
  ['X-2', 'an item carrying an exam, a target or the old exam field is refused by Gate 1', async (m) => {
    for (const extra of [{ examId: OTHER_EXAM }, { examId: EXAM }, { target: { topicId: TOPIC, examId: OTHER_EXAM } }, { exam_id: OTHER_EXAM }]) {
      setWorld();
      refused(await m.review.qfEditDraftAction('v1', reviewItem(extra)), /Unknown item field/);
    }
  }],
  ['X-3', 'no exam on the question → Gate 1 refuses (no default, no fallback)', async (m) => {
    for (const lifecycle of ['DRAFT', 'PUBLISHED']) {
      setWorld({ examId: null, lifecycle });
      refused(await m.bank.updateQuestionHierarchyAction(null, bankForm()), /target\.examId is required/);
    }
    setWorld({ examId: null });
    refused(await m.bank.updateQuestionHierarchyAction(null, bankForm({ examId: EXAM })), /cannot move to another exam/);
  }],
  ['X-4', 'a question of an internal (QA) exam is refused by Gate 3', async (m) => {
    setWorld({ examId: QA_EXAM });
    refused(await m.review.qfEditDraftAction('v1', reviewItem()), /internal exam/);
  }],
  ['X-5', 'Gates 1, 2, 4 and 5 still refuse a bad edit', async (m) => {
    const bad = [
      [{ correctKey: 'Z' }, /correctKey/],
      [{ explanationMd: 'short' }, /explanationMd/],
      [{ stem: `${STEM} <script>alert(1)</script>` }, /forbidden|not allowed/],
      [{ question_image_url: 'https://x.invalid/a.png' }, /not one of our uploaded images/],
      [{ sourceType: 'PYQ' }, /PYQ items require/],
      [{ sourceType: 'PYQ', pyq: { ...PAPER, year: 1900 } }, /pyq\.year/],
      [{ pyq: 'ssc-cgl' }, /pyq must be an object/],
    ];
    for (const [extra, re] of bad) {
      setWorld();
      refused(await m.review.qfEditDraftAction('v1', reviewItem(extra)), re);
    }
    setWorld({ duplicate: '99999999-9999-4999-8999-999999999999' });
    refused(await m.review.qfEditDraftAction('v1', reviewItem()), /Exact duplicate/);
    setWorld({ lifecycle: 'IN_REVIEW' });
    refused(await m.review.qfEditDraftAction('v1', reviewItem()), /Only DRAFT or CHANGES_REQUESTED/);
  }],
  // BULK-IMPORT-IMAGES (owner, 2026-12-16): a question with a figure and image options can be edited without losing them
  ['I-1', 'an edit (Bank, Review) and a revision keep the figure and the option images', async (m) => {
    const url = (c) => `https://projectref.supabase.co/storage/v1/object/public/question-images/questions/${c.repeat(64)}.webp`;
    const kept = (name) => {
      const p = rpc(name).args.p_payload;
      same([p.question_image_url, p.options.map((o) => o.option_image_url ?? null)], [url('a'), [null, url('b'), null, null]], `${name} images`);
    };
    const bank = () => bankForm({ questionImageUrl: url('a'), optBImg: url('b') });
    setWorld();
    saved(await m.bank.updateQuestionHierarchyAction(null, bank()), 'fn_update_question_draft');
    kept('fn_update_question_draft');
    setWorld({ lifecycle: 'PUBLISHED' });
    saved(await m.bank.updateQuestionHierarchyAction(null, bank()), 'fn_create_question_revision');
    kept('fn_create_question_revision');
    setWorld();
    const item = reviewItem({ question_image_url: url('a') });
    item.options = item.options.map((o) => (o.key === 'B' ? { ...o, option_image_url: url('b') } : o));
    saved(await m.review.qfEditDraftAction('v1', item), 'fn_update_question_draft');
    kept('fn_update_question_draft');
    setWorld();
    refused(await m.review.qfEditDraftAction('v1', reviewItem({ question_image_url: url('c') })), /GATE_2_SECURITY/);
  }],
  ['P-1', 'Bank past paper: the exam title becomes its slug (any case; an inactive exam too)', async (m) => {
    for (const [title, slug] of [['SSC CGL', 'ssc-cgl'], [' ssc cgl ', 'ssc-cgl'], ['SSC GD', 'ssc-gd'], ['ssc-cgl', 'ssc-cgl']]) {
      setWorld({ stored: {} });
      saved(await m.bank.updateQuestionHierarchyAction(null, bankForm({ pyqSource: title, pyqYear: '2021' })), 'fn_update_question_draft');
      assert(meta().pyq.examSlug === slug && meta().pyq.year === 2021 && meta().sourceType === 'PYQ', `${title}: ${JSON.stringify(meta().pyq)}`);
    }
    setWorld({ stored: {}, lifecycle: 'PUBLISHED' });
    saved(await m.bank.updateQuestionHierarchyAction(null, bankForm({ pyqSource: 'SSC CGL', pyqYear: '2021' })), 'fn_create_question_revision');
  }],
  ['P-2', 'an unknown, ambiguous or wildcard exam name is refused by Gate 4', async (m) => {
    for (const name of ['Not an exam', 'Twin exam', 'SSC%', 'SSC_CGL', '%']) {
      setWorld();
      refused(await m.bank.updateQuestionHierarchyAction(null, bankForm({ pyqSource: name, pyqYear: '2021' })), /does not match an existing exam/);
    }
  }],
  ['K-1', 'Bank edit keeps the import source, wrong-option explanations and mistake type', async (m) => {
    setWorld();
    await m.bank.updateQuestionHierarchyAction(null, bankForm());
    const a = meta();
    same(a.importInfo, IMPORT_INFO, 'importInfo');
    same(a.distractorRationale, RATIONALE, 'distractorRationale');
    assert(a.cognitiveTrap === 'UNIT_SLIP' && a.clientRef === 'row-12', `trap / clientRef: ${a.cognitiveTrap} / ${a.clientRef}`);
    same(a.gateWarnings, [], 'gateWarnings (the new check, not the old one)');
  }],
  ['K-2', 'Review edit keeps the import source; what it sends wins', async (m) => {
    setWorld();
    await m.review.qfEditDraftAction('v1', reviewItem({ distractorRationale: { A: 'new reason' } }));
    same(meta().importInfo, IMPORT_INFO, 'importInfo');
    same(meta().distractorRationale, { A: 'new reason' }, 'distractorRationale');
  }],
  ['K-3', 'a revision keeps the PUBLISHED version\'s authoring data (not a newer rejected one\'s)', async (m) => {
    setWorld({ lifecycle: 'PUBLISHED', older: { ...STORED, importInfo: { sourceRef: 'rejected' }, cognitiveTrap: null } });
    await m.bank.updateQuestionHierarchyAction(null, bankForm());
    const a = meta('fn_create_question_revision');
    same(a.importInfo, IMPORT_INFO, 'importInfo');
    assert(a.cognitiveTrap === 'UNIT_SLIP', `trap: ${a.cognitiveTrap}`);
  }],
  ['K-4', 'an unchanged past paper keeps its tier, shift and reference; a changed or cleared one is taken as sent', async (m) => {
    const stored = { ...STORED, sourceType: 'PYQ', pyq: PAPER };
    setWorld({ stored });
    await m.bank.updateQuestionHierarchyAction(null, bankForm({ pyqSource: 'SSC CGL', pyqYear: '2022' }));
    same(meta().pyq, PAPER_KEPT, 'unchanged paper');
    setWorld({ stored });
    await m.bank.updateQuestionHierarchyAction(null, bankForm({ pyqSource: 'SSC CGL', pyqYear: '2021' }));
    same(meta().pyq, { examSlug: 'ssc-cgl', year: 2021, reference: 'SSC CGL 2021' }, 'changed year');
    setWorld({ stored });
    await m.bank.updateQuestionHierarchyAction(null, bankForm());
    assert(meta().pyq === null && meta().sourceType === 'ORIGINAL', `cleared: ${JSON.stringify(meta())}`);
  }],
  ['K-5', 'an ADAPTED question edited in the Bank stays ADAPTED with its source', async (m) => {
    setWorld({ stored: { ...STORED, sourceType: 'ADAPTED', pyq: PAPER } });
    await m.bank.updateQuestionHierarchyAction(null, bankForm());
    assert(meta().sourceType === 'ADAPTED', `sourceType ${meta().sourceType}`);
    same(meta().pyq, PAPER_KEPT, 'pyq');
    setWorld({ stored: { ...STORED, sourceType: 'ADAPTED', pyq: null } });
    saved(await m.bank.updateQuestionHierarchyAction(null, bankForm()), 'fn_update_question_draft');
    assert(meta().sourceType === 'ADAPTED' && meta().pyq === null, JSON.stringify(meta()));
  }],
  ['K-6', 'a version without authoring data is edited as before', async (m) => {
    for (const stored of [{}, null]) {
      setWorld({ stored });
      saved(await m.bank.updateQuestionHierarchyAction(null, bankForm()), 'fn_update_question_draft');
      same(meta(), { sourceType: 'ORIGINAL', distractorRationale: null, cognitiveTrap: null, pyq: null, gateWarnings: [] }, 'metadata');
    }
  }],
];

const source = Object.fromEntries([ACTIONS, SERVICE, VALIDATION, RESOLVER, AUTHORING, EXAM_REF].map((f) => [f, fs.readFileSync(abs(f), 'utf8').replace(/\r\n/g, '\n')]));
const swap = (rel, from, to) => {
  const n = source[rel].split(from).length - 1;
  assert(n === 1, `negative control is stale: "${from.slice(0, 70)}" found ${n} times in ${rel}`);
  return { [rel]: source[rel].replace(from, () => to) };
};
/** the ids of the scenarios that fail on these sources */
async function failing(changed) {
  const mods = loadPath(changed);
  const out = [];
  for (const [id, , run] of SCENARIOS)
    try {
      await run(mods);
    } catch {
      out.push(id);
    }
  return out;
}
const CONTROLS = [
  ['N-1', 'the fix removed (no exam in the gate target)', () => swap(SERVICE, 'target: { topicId: target.topicId, examId: target.examId },', 'target: { topicId: target.topicId },'), ['E-1', 'E-2', 'E-3', 'E-4']],
  ['N-2', 'the draft read forgets questions.exam_id', () => swap(SERVICE, 'questions!inner(canonical_topic_id, exam_id), question_version_authoring', 'questions!inner(canonical_topic_id), question_version_authoring'), ['E-1', 'E-4']],
  ['N-3', 'the revision read forgets questions.exam_id', () => swap(SERVICE, "'id, canonical_topic_id, exam_id'", "'id, canonical_topic_id'"), ['E-3']],
  ['N-4', 'the exam taken from the client item', () => swap(SERVICE, 'let item = sent;', 'const { examId: clientExam, ...rest } = sent as any;\n    if (clientExam) target = { ...target, examId: clientExam };\n    let item = rest as QuestionAuthoringItem;'), ['X-2']],
  ['N-5', 'the Bank form\'s other exam ignored', () => swap(ACTIONS, 'if (formExamId && formExamId !== question.exam_id) {', 'if (false) {'), ['X-1']],
  ['N-6', 'Gate 1 no longer requires the exam', () => swap(VALIDATION, "if (typeof target.examId !== 'string' || !UUID_REGEX.test(target.examId)) {", "if (target.examId != null && !UUID_REGEX.test(String(target.examId))) {"), ['X-3']],
  ['N-7', 'a fallback exam when the question has none', () => swap(SERVICE, 'examId: target.examId },', `examId: target.examId ?? '${EXAM}' },`), ['X-3']],
  ['N-8', 'gate errors of the edit ignored', () => swap(SERVICE, 'ok: errors.length === 0,\n      errors,\n      warnings: ir?.warnings ?? [],\n      sanitized: ir?.normalizedItem ?? null,', 'ok: true,\n      errors,\n      warnings: [],\n      sanitized: ir?.normalizedItem ?? item,'), ['X-5']],
  ['N-9', 'the past-paper title not looked up', () => swap(SERVICE, 'await new QuestionTaxonomyResolver(ctx.supabase).pastPaperExamSlug(sent.pyq.examSlug)', 'sent.pyq.examSlug'), ['P-1', 'K-4']],
  // IMPORTER-FIXPACK (F17, owner 17 Dec 2026): the Edit form reads the shared exam rule (lib/questions/exam-ref.ts); the control moved with it
  ['N-10', 'the first of several exams with that title is taken', () => swap(EXAM_REF, 'return hits.size === 1 ? [...hits.values()][0] : null;', 'return [...hits.values()][0] ?? null;'), ['P-2']],
  ['N-11', 'authoring data replaced instead of merged', () => swap(AUTHORING, 'const merged: Stored = { ...stored };', 'stored = {};\n  const merged: Stored = {};'), ['K-1', 'K-2', 'K-3']],
  ['N-12', 'fields the form did not send are cleared', () => swap(AUTHORING, 'merged[key] = stored[key] ?? null;', 'merged[key] = null;'), ['K-1', 'K-3']],
  ['N-13', 'a revision starts from the newest version, published or not', () => swap(SERVICE, "      .order('is_current', { ascending: false })\n", ''), ['K-3']],
  ['N-14', 'the stored past paper / "adapted" not kept', () => swap(SERVICE, 'if (item) item = keepStoredPastPaper(item, stored);', ''), ['K-4', 'K-5']],
  ['N-15', 'an edit drops the images', () => swap(SERVICE, '...toRpcContent(s),', 'options: s.options.map((o) => ({ key: o.key, text: o.text })),'), ['I-1']],
];

(async () => {
  console.log('QUESTION-EDIT-FIX — offline (no network, no database)');
  const mods = loadPath();
  for (const [id, text, run] of SCENARIOS) await test(`${id} ${text}`, () => run(mods));
  for (const [id, text, change, expected] of CONTROLS)
    await test(`${id} negative control: ${text} → caught by ${expected.join(', ')}`, async () => {
      const got = await failing(change());
      const missed = expected.filter((e) => !got.includes(e));
      assert(missed.length === 0, `not caught by ${missed.join(', ')} (failing: ${got.join(', ') || 'none'})`);
    });
  console.log(`\nQUESTION-EDIT-FIX: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.log('SUITE ERROR', String((e && e.stack) || e).slice(0, 800));
  process.exit(1);
});
