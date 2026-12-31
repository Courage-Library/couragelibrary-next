#!/usr/bin/env node
/**
 * CA-PREPUBLISH — offline gate for the two "must fix before the first publish" lanes (owner, 2026-12-31; D1–D6).
 *
 * A) CA-STUDIO-B2 — a draft save never wipes mappings (services/admin-current-affairs.service.ts saveDraft,
 *    lib/current-affairs/mapping-save.ts, the Studio drawer). Runs the REAL service on an in-memory database:
 *    P-01 planner: a list left out = keep; only rows gone from a sent list are removed; a value left out keeps the stored one
 *    P-02 a Studio save (no mapping lists) keeps all four mapping tables; the gates check the STORED taxonomy
 *    P-03 an explicit removal removes only that one row; an unchanged full list writes nothing
 *    P-04 an empty taxonomy list is refused by the real gate 1 and nothing is written
 *    P-05 every save runs the five gates once (runAllGates, this article excluded); a gate failure writes nothing
 *    P-06 D2: only DRAFT / IN_REVIEW versions are saved (APPROVED / COMPILED / ARCHIVED refused, PUBLISHED immutable)
 *    P-07 D3: a story with a published version: a save keeps its mappings; a mapping change is refused, nothing written
 *    P-08 fail-closed: a failed mapping read writes nothing; a failed mapping write stops the save
 *    P-09 the Studio drawer leaves the four lists out of an edit save; the review drawer still sends them all
 * B) CA2-SUITE-QUARANTINE (+ owner scope 31 Dec) — 7 legacy suites refuse anything but a local database:
 *    S-01 each starts with the same local-only guard (sha256 pinned), before any require but fs / path
 *    S-02 each refuses (exit 1 + REFUSED line, no module load, no fetch) with: no env, a production-like env, a local env
 *         but a production-like ../.env.local, a broken URL, a missing API URL, a missing database URL
 *    S-03 each passes the guard with a local env (127.0.0.1 / localhost / ::1) and is stopped by the trap at its first
 *         module load — so nothing can connect in this gate
 *    S-04 no workflow, CI runner or package script runs any of the 7
 * Every check has negative controls (the old behaviour, or a broken guard, must make it fail).
 * Offline: no network, no database; the suites run as copies in a temp folder under a preload that blocks every module
 * load except fs / path, and fetch.
 * Run: node scripts/test_ca_prepublish.cjs
 */
require('./db/safe-net.cjs'); // SAFE-NET: masked output
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const { spawnSync } = require('child_process');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const results = [];
async function test(name, fn) {
  try {
    const note = await fn();
    results.push({ name, ok: true, note });
  } catch (e) {
    results.push({ name, ok: false, note: e && e.message ? e.message : String(e) });
  }
}
function assert(c, m) {
  if (!c) throw new Error(m);
}
async function fires(fn, label) {
  let threw = false;
  try {
    await fn();
  } catch {
    threw = true;
  }
  assert(threw, `negative control did not fire: ${label}`);
}
function swap(src, a, b) {
  assert(src.includes(a), `swap target missing: ${a.slice(0, 90)}`);
  return src.replace(a, b);
}

function loader(stubs = {}, overrides = {}) {
  const cache = new Map();
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const file = path.join(ROOT, rel);
    const src = overrides[rel] ?? read(rel);
    const js = ts.transpileModule(src, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    const m = new Module(file, module);
    cache.set(rel, m);
    m.filename = file;
    m.paths = Module._nodeModulePaths(path.dirname(file));
    m.require = (id) => {
      if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
      let t = null;
      if (id.startsWith('@/')) t = id.slice(2);
      else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
      if (t !== null) {
        const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
        if (!cand) throw new Error(`unresolved ${id}`);
        return load(cand);
      }
      return require(id);
    };
    m._compile(js, file);
    return m.exports;
  };
  return load;
}

// =================================================================================================== A) CA-STUDIO-B2
const F = {
  service: 'services/admin-current-affairs.service.ts',
  planner: 'lib/current-affairs/mapping-save.ts',
  drawer: 'components/admin/current-affairs/current-affairs-editor-drawer.tsx',
  reviewRules: 'lib/current-affairs/review-rules.ts',
  validation: 'services/current-affairs-validation.service.ts',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));
const MAP_TABLES = ['current_affairs_taxonomy_mappings', 'current_affairs_exam_mappings', 'current_affairs_learning_mappings', 'current_affairs_question_mappings'];

/** the real gate 1 (schema: an empty taxonomy list fails it) — loaded once from the real validation service */
const REAL_GATE1 = (() => {
  const V = loader({ '@/lib/supabase/server': { createAdminServerSupabaseClient: () => ({}) } })(F.validation);
  return (p) => V.CurrentAffairsValidationService.validateGate1_Schema(p);
})();

/** an in-memory database answering the chainable Supabase calls the service makes; `failOn(q)` injects an error */
function memDb(seed, failOn) {
  const T = JSON.parse(JSON.stringify(seed));
  const calls = [];
  const match = (row, filters) => filters.every(([op, c, v]) => (op === 'eq' ? row[c] === v : op === 'neq' ? row[c] !== v : op === 'in' ? v.includes(row[c]) : true));
  const from = (table) => {
    const q = { table, op: 'select', filters: [], payload: null, single: null };
    const b = {
      select() { return b; },
      update(p) { q.op = 'update'; q.payload = p; return b; },
      insert(p) { q.op = 'insert'; q.payload = p; return b; },
      delete() { q.op = 'delete'; return b; },
      eq(c, v) { q.filters.push(['eq', c, v]); return b; },
      neq(c, v) { q.filters.push(['neq', c, v]); return b; },
      in(c, v) { q.filters.push(['in', c, v]); return b; },
      order() { return b; },
      limit() { return b; },
      maybeSingle() { q.single = 'maybe'; return b; },
      single() { q.single = 'one'; return b; },
      then(ok, bad) {
        calls.push(q);
        return Promise.resolve(answer(q)).then(ok, bad);
      },
    };
    return b;
  };
  function answer(q) {
    if (failOn && failOn(q)) return { data: null, error: { message: 'injected failure' } };
    const rows = T[q.table] || (T[q.table] = []);
    if (q.op === 'select') {
      const r = rows.filter((x) => match(x, q.filters)).map((x) => ({ ...x }));
      if (q.single === 'one') return r.length === 1 ? { data: r[0], error: null } : { data: null, error: { message: 'not one row' } };
      if (q.single === 'maybe') return { data: r[0] || null, error: null };
      return { data: r, error: null };
    }
    if (q.op === 'insert') {
      rows.push(...(Array.isArray(q.payload) ? q.payload : [q.payload]).map((x) => ({ ...x })));
      return { data: null, error: null };
    }
    if (q.op === 'update') {
      rows.filter((x) => match(x, q.filters)).forEach((x) => Object.assign(x, q.payload));
      return { data: null, error: null };
    }
    if (q.op === 'delete') {
      T[q.table] = rows.filter((x) => !match(x, q.filters));
      return { data: null, error: null };
    }
    return { data: null, error: null };
  }
  return { db: { from }, calls, T };
}

const SEED = (over = {}) => ({
  current_affairs_articles: [{ id: 'a-1', published_version_id: null, category: 'ECONOMY', ...(over.article || {}) }],
  current_affairs_article_versions: [{ id: 'v-1', article_id: 'a-1', status: 'DRAFT', version_number: 1, ...(over.version || {}) }],
  current_affairs_sources: [],
  current_affairs_taxonomy_mappings: [{ article_id: 'a-1', taxonomy_node_id: 't1', is_primary: true, relevance_score: 1 }],
  current_affairs_exam_mappings: [
    { article_id: 'a-1', exam_id: 'e1', relevance_weight: 'HIGH', is_high_yield: true, display_priority: 10 },
    { article_id: 'a-1', exam_id: 'e2', relevance_weight: 'LOW', is_high_yield: false, display_priority: 100 },
  ],
  current_affairs_learning_mappings: [{ article_id: 'a-1', learning_document_id: 'l1', display_order: 1 }],
  current_affairs_question_mappings: [{ article_id: 'a-1', question_id: 'q1', display_order: 2 }],
  admin_audit_logs: [],
});
const TEXT = () => ({
  headline: 'RBI keeps repo rate at 5.25% in December policy',
  newsDate: '2026-12-30',
  category: 'ECONOMY',
  importanceTier: 'HIGH',
  summaryMd: 'The Monetary Policy Committee kept the policy repo rate unchanged at 5.25% in December.',
  keyTakeaways: ['Repo rate unchanged at 5.25%.'],
  importantFacts: [],
  sources: [{ title: 'Statement', publisher: 'Reserve Bank of India', url: 'https://example.test/rbi', tier: 'TIER_1' }],
});
/** what the CA-8.2 review screen sends: every stored list back as it is (no display priority for exams) */
const FULL = () => ({
  ...TEXT(),
  taxonomyMappings: [{ taxonomyNodeId: 't1', isPrimary: true, relevanceScore: 1 }],
  examMappings: [{ examId: 'e1', relevanceWeight: 'HIGH', isHighYield: true }, { examId: 'e2', relevanceWeight: 'LOW', isHighYield: false }],
  learningMappings: [{ learningDocumentId: 'l1', displayOrder: 1 }],
  questionMappings: [{ questionId: 'q1', displayOrder: 2 }],
});

function service({ serviceSrc = SRC.service, plannerSrc = SRC.planner, seed = SEED(), failOn, gate } = {}) {
  const mem = memDb(seed, failOn);
  const gateCalls = [];
  const stubs = {
    '@/lib/auth/require-admin': { guardAdminAction: async () => ({ ok: true, userId: 'u-1' }), requireAdmin: async () => ({}) },
    '@/lib/supabase/server': { createAdminServerSupabaseClient: () => mem.db },
    'next/cache': { revalidatePath() {} },
    '@/services/current-affairs-compiler.service': { CurrentAffairsCompilerService: {} },
    '@/services/current-affairs-import.service': { CurrentAffairsImportService: { importDraft: async () => ({ success: true }) } },
    '@/services/current-affairs-validation.service': {
      CurrentAffairsValidationService: {
        // the one entry that runs all five gates; gate 1 is the REAL schema gate, the rest pass unless `gate` says no
        runAllGates: async (...a) => {
          gateCalls.push(a);
          const g1 = REAL_GATE1(a[0]);
          if (!g1.passed) return { passed: false, errors: g1.errors, gates: {}, checksumSha256: '' };
          return gate || { passed: true, errors: [], gates: {}, checksumSha256: 'c' };
        },
      },
    },
  };
  const svc = loader(stubs, { [F.service]: serviceSrc, [F.planner]: plannerSrc })(F.service).AdminCurrentAffairsService;
  return { svc, mem, gateCalls };
}
const mapWrites = (calls) => calls.filter((q) => MAP_TABLES.includes(q.table) && q.op !== 'select');
const anyWrites = (calls) => calls.filter((q) => q.op !== 'select' && q.table !== 'admin_audit_logs');
const mapState = (T) => JSON.stringify(MAP_TABLES.map((t) => (T[t] || []).map((r) => JSON.stringify(r)).sort()));

// ---------------------------------------------------------------------------------------------------- the rules
function ruleP01(plannerSrc = SRC.planner) {
  const P = loader({}, { [F.planner]: plannerSrc })(F.planner);
  const seed = SEED();
  const stored = {
    taxonomy: seed.current_affairs_taxonomy_mappings,
    exam: seed.current_affairs_exam_mappings,
    learning: seed.current_affairs_learning_mappings,
    question: seed.current_affairs_question_mappings,
  };
  const none = P.planMappingSave({}, stored);
  assert(none.plans.length === 0 && !none.changed, `lists left out still planned: ${JSON.stringify(none)}`);
  const same = P.planMappingSave(FULL(), stored);
  assert(!same.changed, `an unchanged full list plans changes: ${JSON.stringify(same.plans)}`);
  const drop = P.planMappingSave({ examMappings: [FULL().examMappings[0]] }, stored);
  const ex = drop.plans.find((p) => p.kind === 'exam');
  assert(drop.plans.length === 1 && ex && JSON.stringify(ex.remove) === '["e2"]' && ex.insert.length === 0 && ex.update.length === 0, `removal plan: ${JSON.stringify(drop.plans)}`);
  const add = P.planMappingSave({ questionMappings: [{ questionId: 'q1', displayOrder: 2 }, { questionId: 'q2' }] }, stored);
  const qp = add.plans[0];
  assert(qp.remove.length === 0 && qp.insert.length === 1 && qp.insert[0].question_id === 'q2' && qp.insert[0].display_order === 1, `add plan: ${JSON.stringify(qp)}`);
  const w = P.planMappingSave({ examMappings: [{ examId: 'e1', relevanceWeight: 'CRITICAL', isHighYield: true }, { examId: 'e2', relevanceWeight: 'LOW', isHighYield: false }] }, stored).plans[0];
  assert(w.remove.length === 0 && w.insert.length === 0 && w.update.length === 1 && JSON.stringify(w.update[0]) === '{"key":"e1","patch":{"relevance_weight":"CRITICAL"}}', `update plan (display priority must be kept): ${JSON.stringify(w)}`);
  assert(P.isEditableVersionStatus('DRAFT') && P.isEditableVersionStatus('IN_REVIEW') && !['APPROVED', 'COMPILED', 'PUBLISHED', 'ARCHIVED', undefined].some(P.isEditableVersionStatus), 'editable statuses');
  return 'left out = keep; removal / add / update touch only their own rows; display priority kept';
}

async function ruleP02(o = {}) {
  const { svc, mem, gateCalls } = service(o);
  const before = mapState(mem.T);
  const r = await svc.saveDraft('a-1', 'v-1', TEXT());
  assert(r.success, `a Studio save failed: ${JSON.stringify(r)}`);
  assert(mapWrites(mem.calls).length === 0, `a Studio save wrote mappings: ${JSON.stringify(mapWrites(mem.calls).map((q) => [q.table, q.op]))}`);
  assert(mapState(mem.T) === before, 'the mapping tables changed');
  assert(gateCalls.length === 1 && gateCalls[0][2] === 'a-1', `gates: ${gateCalls.length} call(s)`);
  const tx = gateCalls[0][0].taxonomyMappings;
  assert(Array.isArray(tx) && tx.length === 1 && tx[0].taxonomyNodeId === 't1', `the gates did not check the stored taxonomy: ${JSON.stringify(tx)}`);
  assert(mem.T.current_affairs_article_versions[0].headline === TEXT().headline, 'the text was not saved');
  return 'all 4 mapping tables untouched; gates checked the stored taxonomy; text saved';
}

async function ruleP03(o = {}) {
  const one = service(o);
  const p = FULL();
  p.examMappings = [p.examMappings[0]];
  const r = await one.svc.saveDraft('a-1', 'v-1', p);
  assert(r.success, `removal save failed: ${JSON.stringify(r)}`);
  const w = mapWrites(one.mem.calls);
  assert(w.length === 1 && w[0].table === 'current_affairs_exam_mappings' && w[0].op === 'delete', `writes: ${JSON.stringify(w.map((q) => [q.table, q.op]))}`);
  assert(JSON.stringify(w[0].filters) === JSON.stringify([['eq', 'article_id', 'a-1'], ['in', 'exam_id', ['e2']]]), `delete filter: ${JSON.stringify(w[0].filters)}`);
  const ex = one.mem.T.current_affairs_exam_mappings;
  assert(ex.length === 1 && ex[0].exam_id === 'e1' && ex[0].display_priority === 10, `exam rows after: ${JSON.stringify(ex)}`);
  assert(one.mem.T.current_affairs_taxonomy_mappings.length === 1 && one.mem.T.current_affairs_learning_mappings.length === 1 && one.mem.T.current_affairs_question_mappings.length === 1, 'another list lost rows');
  const two = service(o);
  const r2 = await two.svc.saveDraft('a-1', 'v-1', FULL());
  assert(r2.success && mapWrites(two.mem.calls).length === 0, `an unchanged full list wrote mappings: ${JSON.stringify(mapWrites(two.mem.calls).map((q) => [q.table, q.op]))}`);
  return 'one delete, exam e2 only; e1 keeps display priority 10; an unchanged full list writes nothing';
}

async function ruleP04(o = {}) {
  const { svc, mem } = service(o);
  const r = await svc.saveDraft('a-1', 'v-1', { ...FULL(), taxonomyMappings: [] });
  assert(!r.success && /VALIDATION_FAILED/.test(r.error) && (r.errors || []).some((e) => /taxonomyMappings/.test(e)), `an empty taxonomy list was not refused by gate 1: ${JSON.stringify(r)}`);
  assert(anyWrites(mem.calls).length === 0, `writes after a refused save: ${JSON.stringify(anyWrites(mem.calls).map((q) => [q.table, q.op]))}`);
  return 'refused by the real gate 1; nothing written';
}

async function ruleP05(o = {}) {
  const { svc, mem, gateCalls } = service({ ...o, gate: { passed: false, errors: ['GATE_5 duplicate'], gates: {}, checksumSha256: '' } });
  const r = await svc.saveDraft('a-1', 'v-1', FULL());
  assert(!r.success && /VALIDATION_FAILED/.test(r.error), `a gate failure saved: ${JSON.stringify(r)}`);
  assert(gateCalls.length === 1 && gateCalls[0][2] === 'a-1', `runAllGates calls: ${gateCalls.length}`);
  assert(anyWrites(mem.calls).length === 0, 'a gate failure wrote');
  assert(/runAllGates\(effective, undefined, articleId\)/.test(SRC.service) || o.serviceSrc, 'the save no longer runs the five gates through runAllGates');
  return 'runAllGates once per save (article excluded); a failed gate writes nothing';
}

async function ruleP06(o = {}) {
  for (const status of ['APPROVED', 'COMPILED', 'ARCHIVED']) {
    const { svc, mem, gateCalls } = service({ ...o, seed: SEED({ version: { status } }) });
    const r = await svc.saveDraft('a-1', 'v-1', TEXT());
    assert(!r.success && /NOT_EDITABLE/.test(r.error || ''), `${status} version was saved: ${JSON.stringify(r)}`);
    assert(gateCalls.length === 0 && anyWrites(mem.calls).length === 0, `${status}: gates or writes ran`);
  }
  const pub = service({ ...o, seed: SEED({ version: { status: 'PUBLISHED' } }) });
  const rp = await pub.svc.saveDraft('a-1', 'v-1', TEXT());
  assert(!rp.success && /IMMUTABLE_VERSION/.test(rp.error) && anyWrites(pub.mem.calls).length === 0, 'a published version was edited');
  const rev = service({ ...o, seed: SEED({ version: { status: 'IN_REVIEW' } }) });
  assert((await rev.svc.saveDraft('a-1', 'v-1', TEXT())).success, 'an in-review version could not be saved');
  return 'APPROVED / COMPILED / ARCHIVED refused, PUBLISHED immutable, DRAFT / IN_REVIEW saved';
}

async function ruleP07(o = {}) {
  const seed = SEED({ article: { published_version_id: 'v-0' } });
  const keep = service({ ...o, seed });
  const r1 = await keep.svc.saveDraft('a-1', 'v-1', TEXT());
  assert(r1.success && mapWrites(keep.mem.calls).length === 0, `a revision save of a published story: ${JSON.stringify(r1)}`);
  const same = service({ ...o, seed });
  assert((await same.svc.saveDraft('a-1', 'v-1', FULL())).success, 'an unchanged full list was refused for a published story');
  const chg = service({ ...o, seed });
  const p = FULL();
  p.examMappings = [p.examMappings[0]];
  const r2 = await chg.svc.saveDraft('a-1', 'v-1', p);
  assert(!r2.success && /MAPPINGS_LOCKED_PUBLISHED/.test(r2.error || ''), `a mapping change on a published story was not refused: ${JSON.stringify(r2)}`);
  assert(anyWrites(chg.mem.calls).length === 0, `writes before the refusal: ${JSON.stringify(anyWrites(chg.mem.calls).map((q) => [q.table, q.op]))}`);
  return 'published story: keep allowed, a change refused before any write';
}

async function ruleP08(o = {}) {
  const readFail = (q) => q.op === 'select' && q.table === 'current_affairs_exam_mappings';
  const a = service({ ...o, failOn: readFail });
  const ra = await a.svc.saveDraft('a-1', 'v-1', TEXT());
  assert(!ra.success && /MAPPINGS_READ_FAILED/.test(ra.error || ''), `a failed read saved: ${JSON.stringify(ra)}`);
  assert(anyWrites(a.mem.calls).length === 0 && a.gateCalls.length === 0, 'a failed read (taxonomy left out) wrote or ran the gates');
  const b = service({ ...o, failOn: readFail });
  const rb = await b.svc.saveDraft('a-1', 'v-1', FULL());
  assert(!rb.success && /MAPPINGS_READ_FAILED/.test(rb.error || '') && anyWrites(b.mem.calls).length === 0, `a failed read (full lists) wrote: ${JSON.stringify(rb)}`);
  const c = service({ ...o, failOn: (q) => q.op === 'delete' && q.table === 'current_affairs_exam_mappings' });
  const p = FULL();
  p.examMappings = [p.examMappings[0]];
  p.questionMappings = [...p.questionMappings, { questionId: 'q9' }];
  const rc = await c.svc.saveDraft('a-1', 'v-1', p);
  assert(!rc.success && /MAPPINGS_WRITE_FAILED: exam remove/.test(rc.error || ''), `a failed remove was not reported: ${JSON.stringify(rc)}`);
  assert(!c.mem.calls.some((q) => q.op === 'insert' && q.table === 'current_affairs_question_mappings'), 'the save went on after a failed write');
  assert(!/injected failure/.test(rc.error || ''), 'the error carries database text');
  return 'read failure: nothing written; write failure: stops, names the list, no DB text';
}

function ruleP09(drawerSrc = SRC.drawer, rulesSrc = SRC.reviewRules) {
  const save = drawerSrc.slice(drawerSrc.indexOf('const handleSave = async () => {'), drawerSrc.indexOf('return (\n    <div'));
  assert(save.length > 200, 'handleSave not found');
  const literal = save.slice(save.indexOf('const payload: CurrentAffairsSavePayload = {'), save.indexOf('    try {'));
  assert(literal.length > 50, 'the edit payload is not a CurrentAffairsSavePayload');
  for (const k of ['taxonomyMappings', 'examMappings', 'learningMappings', 'questionMappings']) assert(!literal.includes(k), `the edit payload sends ${k}`);
  assert(/versionId: activeVersionId,\n\s+\.\.\.payload,/.test(save), 'the PUT body is not the payload');
  assert(/JSON\.stringify\(\{ \.\.\.payload, taxonomyMappings: \[\], examMappings: \[\] \} satisfies CurrentAffairsImportPayload\)/.test(save), 'the create body changed (D4: unchanged, gate 1 refuses)');
  for (const k of ['taxonomyMappings: detail.taxonomyMappings.map', 'examMappings: detail.examMappings.map', 'learningMappings: detail.learningMappings.map', 'questionMappings: detail.questionMappings.map']) assert(rulesSrc.includes(k), `the review save no longer sends ${k.split(':')[0]}`);
  return 'edit save sends no mapping list; create unchanged; review save sends all four';
}

/** the pre-fix mapping step (delete all four lists, insert from the payload, nothing checked) — the old behaviour */
const OLD_STEP = `    for (const [t, list, row] of [
      ['current_affairs_taxonomy_mappings', payload.taxonomyMappings, (m) => ({ taxonomy_node_id: m.taxonomyNodeId, is_primary: Boolean(m.isPrimary), relevance_score: m.relevanceScore || 1.0 })],
      ['current_affairs_exam_mappings', payload.examMappings, (m) => ({ exam_id: m.examId, relevance_weight: m.relevanceWeight || 'MEDIUM', is_high_yield: Boolean(m.isHighYield), display_priority: m.displayPriority || 100 })],
      ['current_affairs_learning_mappings', payload.learningMappings, (m) => ({ learning_document_id: m.learningDocumentId, display_order: m.displayOrder || 1 })],
      ['current_affairs_question_mappings', payload.questionMappings, (m) => ({ question_id: m.questionId, display_order: m.displayOrder || 1 })],
    ]) {
      await supabase.from(t).delete().eq('article_id', articleId);
      if (list && list.length > 0) await supabase.from(t).insert(list.map((m) => ({ article_id: articleId, ...row(m) })));
    }

`;
function oldBehaviour(src) {
  const a = src.indexOf('    // 6. CA-PREPUBLISH (D1): apply the mapping plan');
  const b = src.indexOf("    await this.recordAuditLog(auth.userId, 'SAVE_DRAFT', articleId, {");
  assert(a > 0 && b > a, 'mapping step not found');
  return src.slice(0, a) + OLD_STEP + src.slice(b);
}

// ======================================================================================= B) CA2-SUITE-QUARANTINE (+7)
const SUITES = [
  'test_ca1_forensic_suite',
  'test_ca2_forensic_suite',
  'test_ca3_forensic_suite',
  'test_ca5_forensic_suite',
  'test_ca6_forensic_suite',
  'test_ca72_feed_adapter',
  'test_ca73_real_github_feed_staging',
];
const GUARD_START = '// CA-PREPUBLISH LOCAL-ONLY GUARD (owner D5, 2026-12-31).';
const GUARD_END = '// END CA-PREPUBLISH LOCAL-ONLY GUARD';
/** sha256 of the guard block (LF, start marker line through end marker line) — owner D5 text */
const GUARD_SHA256 = 'eb6d75e5d1bbfed66a12beaff0e1db299c48049c141648e959ad0bdb921cbfe4';
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

function guardOf(src) {
  const s = src.replace(/\r\n/g, '\n');
  const body = s.startsWith('#!') ? s.slice(s.indexOf('\n') + 1) : s;
  if (!body.startsWith(GUARD_START)) return { ok: false, why: 'the guard is not the first statement' };
  const end = body.indexOf(GUARD_END);
  if (end < 0) return { ok: false, why: 'no end marker' };
  const block = body.slice(0, end + GUARD_END.length);
  return { ok: true, block, rest: body.slice(end + GUARD_END.length) };
}

function ruleS01(srcs) {
  const bad = [];
  for (const n of SUITES) {
    const g = guardOf(srcs[n]);
    if (!g.ok) { bad.push(`${n}: ${g.why}`); continue; }
    if (sha(g.block) !== GUARD_SHA256) bad.push(`${n}: guard text differs (sha256 ${sha(g.block).slice(0, 16)})`);
    const reqs = [...g.block.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);
    if (reqs.some((r) => !['fs', 'path'].includes(r))) bad.push(`${n}: the guard loads ${reqs.join(', ')}`);
    if (!/process\.exit\(1\)/.test(g.block) || !/console\.error\(`REFUSED: /.test(g.block)) bad.push(`${n}: no REFUSED + exit 1`);
  }
  assert(bad.length === 0, bad.join('; '));
  return `7 suites, one guard (sha256 ${GUARD_SHA256.slice(0, 12)}…), first statement, fs / path only`;
}

/** the preload: blocks every module load except fs / path, and fetch; records what was attempted */
const TRAP = `const Module = require('module'); const fs = require('fs');
const LOG = process.env.CAPRE_TRAP_LOG; const allow = new Set(['fs', 'path', 'node:fs', 'node:path']);
const orig = Module._load;
Module._load = function (req, parent, isMain) {
  if (isMain || allow.has(req)) return orig.apply(this, arguments);
  fs.appendFileSync(LOG, 'LOAD ' + req + '\\n'); process.stderr.write('TRAP: blocked load of ' + req + '\\n'); process.exit(3);
};
globalThis.fetch = () => { fs.appendFileSync(LOG, 'FETCH\\n'); process.stderr.write('TRAP: blocked fetch\\n'); process.exit(3); };
`;
const PROD_DB = 'postgres://aws-0-ap-south-1.pooler.supabase.com:6543/postgres';
const PROD_API = 'https://abcdefghijklmnopqrst.supabase.co';
const LOCAL_DB = 'postgres://postgres:postgres@127.0.0.1:54322/postgres';
const CASES = [
  { id: 'a', what: 'no env, no .env.local', env: {} },
  { id: 'b', what: 'production-like env', env: { POSTGRES_URL_NON_POOLING: PROD_DB, NEXT_PUBLIC_SUPABASE_URL: PROD_API } },
  { id: 'c', what: 'local env, production-like ../.env.local', env: { POSTGRES_URL_NON_POOLING: LOCAL_DB, NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321' }, envFile: `# fake\nDATABASE_URL="${PROD_DB}"\n` },
  { id: 'd', what: 'broken URL', env: { DATABASE_URL: 'not a url', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321' } },
  { id: 'e', what: 'no API URL', env: { DATABASE_URL: LOCAL_DB } },
  { id: 'f', what: 'no database URL', env: { NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321' } },
];
const LOCAL_CASES = [
  { id: 'L1', what: 'local env (127.0.0.1 / localhost)', env: { POSTGRES_URL_NON_POOLING: LOCAL_DB, NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321' } },
  { id: 'L2', what: 'local env ([::1]) + local ../.env.local', env: { DATABASE_URL: 'postgres://u:p@[::1]:5432/postgres', NEXT_PUBLIC_SUPABASE_URL: 'http://[::1]:54321' }, envFile: 'SUPABASE_DB_URL=postgres://u:p@localhost:5432/postgres\n' },
];

/** runs one suite source as a copy in a fresh temp folder (its own ../.env.local) under the trap */
function runCopy(name, src, c) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-prepublish-'));
  try {
    fs.mkdirSync(path.join(dir, 'scripts'));
    fs.writeFileSync(path.join(dir, 'scripts', `${name}.cjs`), src);
    fs.writeFileSync(path.join(dir, 'trap.cjs'), TRAP);
    if (c.envFile) fs.writeFileSync(path.join(dir, '.env.local'), c.envFile);
    const log = path.join(dir, 'trap.log');
    fs.writeFileSync(log, '');
    const env = { PATH: process.env.PATH || '', CAPRE_TRAP_LOG: log, ...c.env };
    if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
    const r = spawnSync(process.execPath, ['-r', path.join(dir, 'trap.cjs'), path.join(dir, 'scripts', `${name}.cjs`)], { cwd: dir, env, encoding: 'utf8', timeout: 20000 });
    return { status: r.status, stderr: r.stderr || '', stdout: r.stdout || '', trap: fs.readFileSync(log, 'utf8') };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function ruleS02(srcs, names = SUITES, cases = CASES) {
  const bad = [];
  let runs = 0;
  for (const n of names) {
    for (const c of cases) {
      const r = runCopy(n, srcs[n], c);
      runs++;
      const refused = /^REFUSED: /m.test(r.stderr);
      if (r.status !== 1 || !refused || r.trap) bad.push(`${n} (${c.id} ${c.what}): exit ${r.status}, REFUSED ${refused}, attempted [${r.trap.trim().replace(/\n/g, ', ')}]`);
      if (/abcdefghijklmnopqrst|pooler\.supabase|127\.0\.0\.1:54322|localhost:54321/.test(r.stderr + r.stdout)) bad.push(`${n} (${c.id}): the refusal prints a URL`);
    }
  }
  assert(bad.length === 0, bad.slice(0, 6).join('; '));
  return `${runs} runs refused (exit 1 + REFUSED), 0 module loads, 0 fetch`;
}

function ruleS03(srcs, names = SUITES) {
  const bad = [];
  let runs = 0;
  for (const n of names) {
    for (const c of LOCAL_CASES) {
      const r = runCopy(n, srcs[n], c);
      runs++;
      if (/^REFUSED: /m.test(r.stderr) || r.status !== 3 || !/^(LOAD|FETCH)/.test(r.trap)) bad.push(`${n} (${c.id}): exit ${r.status}, stderr ${r.stderr.split('\n')[0].slice(0, 120)}`);
    }
  }
  assert(bad.length === 0, bad.slice(0, 6).join('; '));
  return `${runs} local runs passed the guard and were stopped at their first module load`;
}

function ruleS04(extra = '') {
  const files = [
    ...fs.readdirSync(path.join(ROOT, '.github/workflows')).map((f) => `.github/workflows/${f}`),
    ...fs.readdirSync(path.join(ROOT, 'scripts/ci')).filter((f) => /\.(c?js|json)$/.test(f)).map((f) => `scripts/ci/${f}`),
    'package.json',
  ];
  const text = files.map((f) => read(f)).join('\n') + extra;
  const hits = SUITES.filter((n) => text.includes(n));
  assert(hits.length === 0, `run by a workflow / runner / package script: ${hits.join(', ')}`);
  return `${files.length} workflow / runner / package files, none runs the 7 suites`;
}

// ============================================================================================================= run
(async () => {
  await test('P-01 planner: a list left out keeps; only gone rows removed; a value left out keeps the stored one', async () => {
    const note = ruleP01();
    await fires(() => ruleP01(swap(SRC.planner, '  if (wanted === undefined) return null;', '  if (wanted === undefined) wanted = [];')), 'left out = wipe');
    await fires(() => ruleP01(swap(SRC.planner, '  const remove = [...storedByKey.keys()].filter((k) => !byKey.has(k));', '  const remove = [...storedByKey.keys()];')), 'remove every stored row');
    await fires(() => ruleP01(swap(SRC.planner, "        ...(w.displayPriority !== undefined ? { display_priority: w.displayPriority || 100 } : {}),", '        display_priority: w.displayPriority || 100,')), 'display priority reset');
    return note;
  });
  await test('P-02 a Studio save (no mapping lists) keeps all four mapping tables; gates check the stored taxonomy', async () => {
    const note = await ruleP02();
    await fires(() => ruleP02({ serviceSrc: oldBehaviour(SRC.service) }), 'OLD BEHAVIOUR (delete all, insert from the payload)');
    await fires(() => ruleP02({ plannerSrc: swap(SRC.planner, '  if (wanted === undefined) return null;', '  if (wanted === undefined) wanted = [];') }), 'left out = empty list');
    await fires(() => ruleP02({ serviceSrc: swap(SRC.service, 'runAllGates(effective, undefined, articleId)', 'runAllGates(payload, undefined, articleId)') }), 'gates see the payload, not the stored taxonomy');
    return note;
  });
  await test('P-03 an explicit removal removes only that one row; an unchanged full list writes nothing', async () => {
    const note = await ruleP03();
    await fires(() => ruleP03({ serviceSrc: oldBehaviour(SRC.service) }), 'OLD BEHAVIOUR');
    await fires(() => ruleP03({ plannerSrc: swap(SRC.planner, '  const remove = [...storedByKey.keys()].filter((k) => !byKey.has(k));', '  const remove = [...storedByKey.keys()];') }), 'remove all, re-add');
    return note;
  });
  await test('P-04 an empty taxonomy list is refused by the real gate 1; nothing written', async () => {
    const note = await ruleP04();
    await fires(() => ruleP04({ serviceSrc: swap(SRC.service, "    const effective: CurrentAffairsImportPayload = { ...payload, taxonomyMappings: payload.taxonomyMappings ?? [] };\n    if (payload.taxonomyMappings === undefined) {", "    const effective: CurrentAffairsImportPayload = { ...payload, taxonomyMappings: payload.taxonomyMappings ?? [] };\n    if (!payload.taxonomyMappings || payload.taxonomyMappings.length === 0) {") }), 'an empty list treated as left out');
    return note;
  });
  await test('P-05 every save runs the five gates once (runAllGates, article excluded); a failed gate writes nothing', async () => {
    const note = await ruleP05();
    await fires(() => ruleP05({ serviceSrc: swap(SRC.service, '    if (!gateReport.passed) {\n      return {\n        success: false,\n        error: \'VALIDATION_FAILED', '    if (false) {\n      return {\n        success: false,\n        error: \'VALIDATION_FAILED') }), 'gate result ignored');
    return note;
  });
  await test('P-06 D2: only DRAFT / IN_REVIEW versions are saved; PUBLISHED stays immutable', async () => {
    const note = await ruleP06();
    await fires(() => ruleP06({ serviceSrc: swap(SRC.service, '    if (!isEditableVersionStatus(version.status)) {', '    if (false) {') }), 'any non-published status editable (old rule)');
    return note;
  });
  await test('P-07 D3: a published story keeps its mappings; a mapping change is refused before any write', async () => {
    const note = await ruleP07();
    await fires(() => ruleP07({ serviceSrc: swap(SRC.service, '    if (mappingPlan.changed && storedRead.publishedVersionId) {', '    if (false) {') }), 'no lock while published');
    return note;
  });
  await test('P-08 fail-closed: a failed mapping read writes nothing; a failed mapping write stops the save', async () => {
    const note = await ruleP08();
    await fires(() => ruleP08({ serviceSrc: swap(SRC.service, "    if (lists.some((r) => r.error || !Array.isArray(r.data))) return { ok: false };", "    if (false) return { ok: false };") }), 'read errors treated as no rows');
    await fires(() => ruleP08({ serviceSrc: swap(SRC.service, "        if (error) return fail('remove');", '') }), 'remove error ignored');
    await fires(() => ruleP03({ serviceSrc: swap(SRC.service, "supabase.from('current_affairs_exam_mappings').delete().eq('article_id', articleId).in('exam_id', keys)", "supabase.from('current_affairs_exam_mappings').delete().eq('article_id', articleId)") }), 'remove without the key filter (wipes the list)');
    return note;
  });
  await test('P-09 the Studio drawer leaves the four lists out of an edit save; the review save still sends them all', async () => {
    const note = ruleP09();
    await fires(() => ruleP09(swap(SRC.drawer, "        .filter((s) => s.url && s.title),\n    };", "        .filter((s) => s.url && s.title),\n      taxonomyMappings: [],\n      examMappings: [],\n    };")), 'OLD BEHAVIOUR: empty lists in the edit save');
    await fires(() => ruleP09(undefined, swap(SRC.reviewRules, 'questionMappings: detail.questionMappings.map', 'questionMappingsX: detail.questionMappings.map')), 'review save drops a list');
    return note;
  });

  const SUITE_SRC = Object.fromEntries(SUITES.map((n) => [n, read(`scripts/${n}.cjs`)]));
  const strip = (s) => { const g = guardOf(s); return g.ok ? g.rest.replace(/^\n/, '') : s; };
  await test('S-01 the 7 legacy CA suites start with the same local-only guard, before any require but fs / path', async () => {
    const note = ruleS01(SUITE_SRC);
    await fires(() => ruleS01({ ...SUITE_SRC, test_ca3_forensic_suite: strip(SUITE_SRC.test_ca3_forensic_suite) }), 'guard removed');
    await fires(() => ruleS01({ ...SUITE_SRC, test_ca2_forensic_suite: "require('./db/safe-net.cjs');\n" + SUITE_SRC.test_ca2_forensic_suite }), 'a require before the guard');
    await fires(() => ruleS01({ ...SUITE_SRC, test_ca73_real_github_feed_staging: swap(SUITE_SRC.test_ca73_real_github_feed_staging, "'127.0.0.1', 'localhost', '::1', '[::1]'", "'127.0.0.1', 'localhost', '::1', '[::1]', 'supabase.co'") }), 'guard text changed');
    return note;
  });
  await test('S-02 each refuses (exit 1 + REFUSED, no module load, no fetch) unless every URL is local', async () => {
    const note = ruleS02(SUITE_SRC);
    const one = ['test_ca2_forensic_suite'];
    await fires(() => ruleS02({ test_ca2_forensic_suite: strip(SUITE_SRC.test_ca2_forensic_suite) }, one, [CASES[1]]), 'UNGUARDED copy');
    await fires(() => ruleS02({ test_ca2_forensic_suite: swap(SUITE_SRC.test_ca2_forensic_suite, "    if (fs.existsSync(p)) file = fs.readFileSync(p, 'utf8');", '') }, one, [CASES[2]]), 'guard ignores ../.env.local');
    await fires(() => ruleS02({ test_ca2_forensic_suite: swap(SUITE_SRC.test_ca2_forensic_suite, "      if (!LOCAL.has(host)) refuse('a URL is not local');", '') }, one, [CASES[1]]), 'guard allows any host');
    await fires(() => ruleS02({ test_ca2_forensic_suite: swap(SUITE_SRC.test_ca2_forensic_suite, "  if (!seen.NEXT_PUBLIC_SUPABASE_URL) refuse('NEXT_PUBLIC_SUPABASE_URL is not set');", '') }, one, [CASES[4]]), 'API URL not required');
    return note;
  });
  await test('S-03 each passes the guard with a local env and stops at its first module load (nothing connects)', async () => {
    const note = ruleS03(SUITE_SRC);
    await fires(() => ruleS03({ test_ca5_forensic_suite: swap(SUITE_SRC.test_ca5_forensic_suite, "  const LOCAL = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);", '  const LOCAL = new Set([]);') }, ['test_ca5_forensic_suite']), 'guard refuses everything');
    return note;
  });
  await test('S-04 no workflow, CI runner or package script runs any of the 7 suites', async () => {
    const note = ruleS04();
    await fires(() => ruleS04('\n          q LEGACY node scripts/test_ca3_forensic_suite.cjs || fail=1\n'), 'a workflow line runs a suite');
    return note;
  });

  console.log('CA-PREPUBLISH · Studio save keeps mappings + legacy CA suites local-only — offline gate');
  for (const r of results) console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.note ? (r.ok ? ` — ${r.note}` : `\n        ${r.note}`) : ''}`);
  const passed = results.filter((r) => r.ok).length;
  console.log(`\nCA-PREPUBLISH: ${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})();
