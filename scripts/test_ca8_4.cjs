#!/usr/bin/env node
/**
 * CA-8-4 (owner decisions 31 Dec 2026) — offline gate for the Daily 10Q question path and the quiz fixes.
 *   S-01 the quiz reader is strict (D7): every read on the admin client; a failed or cut-short read = READ_FAILED, never
 *        SHORTAGE_BLOCKED; the old default adapter (always 0 rows in production) never comes back
 *   S-02 the template (CA-QUIZ-TEMPLATE-FK + D6): SSC CGL's REAL cycle and pattern ids, mock_kind CA10 (hidden from the
 *        full-mock list), nothing written when a piece is missing, an existing template must already be CA10
 *   S-03 freshness (D3): TS isQuestionFresh = the SQL rule of migration 196 (IST; time-sensitive with no date = stale;
 *        stale on the stale_after day); stale_after = news date + CA_STALE_AFTER_DAYS (default 365, 30–1095)
 *   S-04 the Daily 10Q pool leaves a stale question out and keeps a fresh one; exactly 10, same day then same week
 *   S-05 the AI answer is untrusted: JSON schema, exactly 4 distinct options, A–D key, lengths, no links / markup /
 *        scripts, control and bidi characters stripped; a broken reply is refused, never repaired into a question
 *   S-06 the AI call: owner switch default OFF; the counter row is written BEFORE the call; over the cap (≤ 50) = no
 *        call; a failed counter = no call; only story text goes out (no user id / e-mail); nothing is saved
 *   S-07 save: one DRAFT through the question gates, time-sensitive + stale_after, exam / topic from the story's own
 *        mappings (D2), M1 re-checked right before the link; nothing approves or publishes (D4)
 *   S-08 Save to revise (D5): only after the student answered (memoryLockServableIds), published + fresh, flag on,
 *        signed in; a failed read = no button; the button renders nothing until then; fn_memory_lock_add untouched
 *   S-09 the routes: admin guard current_affairs.edit; save also needs questions.add; quiz routes use the IST day
 *   S-10 the quiz audit rows use the real admin_audit_logs columns; the admin detail read never selects content_body
 *   S-11 Workers AI over the REST API (owner Option 1, 1 Jan 2027): no "ai" binding in wrangler.jsonc; the call is
 *        server-only, the token / account id are Worker secrets read only in lib/ai/workers-ai.ts, never logged, never in
 *        the URL / body / a returned result; a missing secret = AI_NOT_CONFIGURED with no call and no counter row; the
 *        switch is not turned on in the repo
 * Every rule has negative controls: the same rule on a broken copy must fail.
 * Run: node scripts/test_ca8_4.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`])\/\/.*$/gm, '$1');
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
const same = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);

const QUIZ = 'services/current-affairs-daily-quiz.service.ts';
const FRESH = 'lib/current-affairs/ca-question-freshness.ts';
const MCQ = 'lib/current-affairs/ca-mcq.ts';
const SVC = 'services/ca-mcq.service.ts';
const AI = 'lib/ai/workers-ai.ts';
const REVISE = 'app/(site)/current-affairs/actions.ts';
const REVISE_UI = 'components/current-affairs/ca-save-to-revise.tsx';
const STORY = 'app/(site)/current-affairs/[slug]/page.tsx';
const R_MCQ = 'app/api/admin/current-affairs/articles/[id]/mcq/route.ts';
const R_DRAFT = 'app/api/admin/current-affairs/articles/[id]/mcq/draft/route.ts';
const R_GEN = 'app/api/admin/current-affairs/quiz/generate/route.ts';
const R_PUB = 'app/api/admin/current-affairs/quiz/publish/route.ts';
const HUB = 'services/current-affairs.service.ts';
const DETAIL = 'services/admin-current-affairs.service.ts';
const M196 = 'supabase/migrations/20261231000196_ca_question_freshness.sql';
const LOCK = 'lib/memory-lock/server.ts';
const WRANGLER = 'wrangler.jsonc';

// ------------------------------------------------------------------------------------------------ TS loader + mocks
const tsOpts = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX };
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
const transpile = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: tsOpts }).outputText, filename);
require.extensions['.ts'] = transpile;
require.extensions['.tsx'] = transpile;

/** a small in-memory PostgREST stand-in: filters, order, range, count head, insert / update / delete, forced failures */
function fakeDb(tables, { fail = () => false, truncate = () => false } = {}) {
  const log = [];
  const from = (table) => {
    const f = [];
    let op = 'select';
    let payload = null;
    let order = [];
    let range = null;
    let lim = null;
    let head = false;
    let wantSelect = false;
    const rows = () => (tables[table] = tables[table] || []);
    const match = (r) =>
      f.every(([k, c, v]) => {
        if (k === 'eq') return String(r[c]) === String(v);
        if (k === 'neq') return String(r[c]) !== String(v);
        if (k === 'in') return v.map(String).includes(String(r[c]));
        if (k === 'is') return v === null ? r[c] === null || r[c] === undefined : r[c] === v;
        if (k === 'notnull') return r[c] !== null && r[c] !== undefined;
        if (k === 'gte') return String(r[c]) >= String(v);
        if (k === 'lte') return String(r[c]) <= String(v);
        return true;
      });
    const run = () => {
      log.push({ table, op, payload, f: f.slice() });
      if (fail(table, op, f)) return { data: null, error: { code: '08006', message: 'fake failure' }, count: null };
      if (op === 'insert') {
        const list = (Array.isArray(payload) ? payload : [payload]).map((r) => ({ id: r.id || `${table}-${rows().length + 1}`, created_at: new Date().toISOString(), ...r }));
        rows().push(...list);
        return { data: wantSelect ? list : null, error: null };
      }
      if (op === 'update') {
        const hit = rows().filter(match);
        hit.forEach((r) => Object.assign(r, payload));
        return { data: wantSelect ? hit : null, error: null };
      }
      if (op === 'delete') {
        tables[table] = rows().filter((r) => !match(r));
        return { data: null, error: null };
      }
      let out = rows().filter(match);
      for (const o of order.slice().reverse()) out.sort((a, b) => (String(a[o.c]) < String(b[o.c]) ? -1 : String(a[o.c]) > String(b[o.c]) ? 1 : 0) * (o.asc ? 1 : -1));
      const count = out.length;
      if (head) return { data: null, error: null, count };
      if (range) out = out.slice(range[0], range[1] + 1);
      if (lim !== null) out = out.slice(0, lim);
      if (truncate(table) && range) out = Array.from({ length: range[1] - range[0] + 1 }, (_, i) => ({ id: `t-${range[0] + i}` })); // every page full: the read would be cut short
      return { data: out, error: null, count };
    };
    const q = {
      select: (_c, o) => ((wantSelect = true), o && o.head && (head = true), q),
      insert: (p) => ((op = 'insert'), (payload = p), q),
      update: (p) => ((op = 'update'), (payload = p), q),
      delete: () => ((op = 'delete'), q),
      eq: (c, v) => (f.push(['eq', c, v]), q),
      neq: (c, v) => (f.push(['neq', c, v]), q),
      in: (c, v) => (f.push(['in', c, v]), q),
      is: (c, v) => (f.push(['is', c, v]), q),
      not: (c, o, v) => (o === 'is' && v === null && f.push(['notnull', c]), q),
      gte: (c, v) => (f.push(['gte', c, v]), q),
      lte: (c, v) => (f.push(['lte', c, v]), q),
      order: (c, o) => (order.push({ c, asc: !o || o.ascending !== false }), q),
      range: (a, b) => ((range = [a, b]), q),
      limit: (n) => ((lim = n), q),
      maybeSingle: async () => {
        const r = run();
        return r.error ? r : { data: Array.isArray(r.data) ? r.data[0] ?? null : r.data, error: null };
      },
      single: async () => {
        const r = run();
        if (r.error) return r;
        const d = Array.isArray(r.data) ? r.data[0] : r.data;
        return d ? { data: d, error: null } : { data: null, error: { code: 'PGRST116' } };
      },
      then: (res, rej) => Promise.resolve(run()).then(res, rej),
    };
    return q;
  };
  return { from, rpc: async () => ({ data: null, error: null }), log, tables };
}

const STATE = { session: null, servable: [], flag: true, admin: null, importer: null, ctxHash: 'ctx-hash', guard: null };
const MOCKS = {
  'server-only': {},
  '@/lib/supabase/server': {
    createAdminServerSupabaseClient: () => STATE.admin,
    createServerSupabaseClient: async () => STATE.admin,
    createPublicServerSupabaseClient: () => STATE.admin,
  },
  '@/lib/auth/session-state': { getSessionState: async () => (STATE.session ? { state: 'user', user: STATE.session } : { state: 'none' }) },
  '@/lib/memory-lock/flag': { isMemoryLockEnabled: () => STATE.flag },
  '@/lib/memory-lock/server': { memoryLockServableIds: async (uid, ids) => (STATE.session && uid === STATE.session.id ? ids.filter((i) => STATE.servable.includes(i)) : []) },
  '@/lib/auth/require-admin': { guardAdminAction: async () => STATE.guard || { ok: false } },
  '@/lib/ops/write-failure': { errorCode: (e) => e && e.code, reportWriteFailure: () => {} },
  '@opennextjs/cloudflare': { getCloudflareContext: () => ({ env: {} }) },
  '@/services/question-factory/question-factory-importer.service': { QuestionFactoryImporterService: { run: async (input) => STATE.importer(input) } },
  '@/services/question-factory/question-context-builder.service': { QuestionContextBuilder: { rebuildContextHash: async () => STATE.ctxHash } },
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(MOCKS, request)) return MOCKS[request];
  return origLoad.call(this, request, parent, isMain);
};
/** Load a TS module from a (changed) source string, for the negative controls. */
function loadSrc(rel, src) {
  const filename = path.join(ROOT, rel);
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(ts.transpileModule(src, { fileName: filename, compilerOptions: tsOpts }).outputText, filename);
  return m.exports;
}
const load = (rel, overrides = {}) => loadSrc(rel, overrides[rel] ?? read(rel));

// ------------------------------------------------------------------------------------------------ fixtures
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = new Date('2026-12-31T06:00:00Z'); // IST 31 Dec 11:30
const DAY = '2026-12-31';
function quizTables({ stale = 0, n = 10, extra = {} } = {}) {
  const t = { mock_tests: [], current_affairs_articles: [], current_affairs_article_versions: [], current_affairs_question_mappings: [], questions: [], question_versions: [], canonical_taxonomy_nodes: [{ id: U(900), name: 'Economy', slug: 'economy' }] };
  for (let i = 1; i <= n; i++) {
    const a = U(100 + i);
    const v = U(200 + i);
    const q = U(300 + i);
    t.current_affairs_articles.push({ id: a, news_date: i <= 6 ? DAY : '2026-12-29', category: 'ECONOMY', published_version_id: v, status: 'PUBLISHED' });
    t.current_affairs_article_versions.push({ id: v, article_id: a, headline: `Story ${i}`, status: 'PUBLISHED' });
    t.current_affairs_question_mappings.push({ id: U(400 + i), article_id: a, question_id: q, display_order: 1 });
    const isStale = i <= stale;
    t.questions.push({ id: q, status: 'published', time_sensitive: true, stale_after: isStale ? DAY : '2027-12-29', canonical_topic_id: U(900) });
    t.question_versions.push({
      id: U(500 + i),
      question_id: q,
      question_text: `Question ${i}?`,
      is_current: true,
      lifecycle_status: 'PUBLISHED',
      passage_version_id: null,
      question_options: ['A', 'B', 'C', 'D'].map((k) => ({ option_key: k, option_text: k })),
      question_answers: { correct_option_key: 'B' },
    });
  }
  return Object.assign(t, extra);
}
function templateTables(extra = {}) {
  return Object.assign(
    {
      mock_templates: [],
      exams: [{ id: U(1), slug: 'ssc-cgl' }],
      exam_cycles: [
        { id: U(11), exam_id: U(1), status: 'active', cycle_year: 2026 },
        { id: U(12), exam_id: U(1), status: 'archived', cycle_year: 2027 },
      ],
      exam_patterns: [
        { id: U(21), exam_cycle_id: U(11), is_active: true, created_at: '2026-01-01' },
        { id: U(22), exam_cycle_id: U(12), is_active: true, created_at: '2026-01-01' },
      ],
    },
    extra,
  );
}

// ------------------------------------------------------------------------------------------------ rules
async function ruleStrictReader(o = {}) {
  const Q = load(QUIZ, o).CurrentAffairsDailyQuizService;
  const ok = await Q.calculateEligibility(DAY, fakeDb(quizTables()), NOW);
  same([ok.status, ok.totalEligibleCount, ok.sameDayCount, ok.sameWeekCount, ok.questions.length], ['READY', 10, 6, 4, 10], 'ten fresh questions');
  for (const table of ['mock_tests', 'current_affairs_articles', 'current_affairs_article_versions', 'current_affairs_question_mappings', 'questions', 'question_versions', 'canonical_taxonomy_nodes']) {
    const r = await Q.calculateEligibility(DAY, fakeDb(quizTables(), { fail: (t) => t === table }), NOW);
    assert(r.status === 'READ_FAILED' && /READ_FAILED/.test(r.readError || ''), `a failed ${table} read gives ${r.status}, not READ_FAILED`);
  }
  const cut = await Q.calculateEligibility(DAY, fakeDb(quizTables(), { truncate: (t) => t === 'current_affairs_articles' }), NOW);
  assert(cut.status === 'READ_FAILED', `a cut-short read gives ${cut.status}`);
  const src = code(o[QUIZ] ?? read(QUIZ));
  assert(!/createDefaultDbAdapter|db-adapter/.test(src), 'the old default adapter (0 rows in production) is back');
  assert(/const db: Sb = sb \?\? createAdminServerSupabaseClient\(\);/.test(src), 'the reader does not use the admin client');
  // the hub: a failed eligibility is READ_FAILED, never SHORTAGE
  const hub = code(o[HUB] ?? read(HUB));
  const at = hub.indexOf('calculateEligibility(todayDate)');
  assert(at > 0 && /status: 'READ_FAILED'/.test(hub.slice(at, at + 1600)) && !/status: 'SHORTAGE_BLOCKED'/.test(hub.slice(at, at + 1600)), 'the hub turns a failed read into SHORTAGE');
}

async function ruleTemplate(o = {}) {
  const Q = load(QUIZ, o).CurrentAffairsDailyQuizService;
  const db = fakeDb(templateTables());
  const r = await Q.resolveTemplate(db);
  assert(r.ok, `template not created: ${r.error}`);
  const t = db.tables.mock_templates[0];
  same([t.exam_id, t.exam_cycle_id, t.pattern_id, t.mock_kind, t.test_type, t.slug], [U(1), U(11), U(21), 'CA10', 'daily', 'ca-daily-quiz-template'], 'template ids + kind');
  const again = await Q.resolveTemplate(db);
  assert(again.ok && again.id === r.id && db.tables.mock_templates.length === 1, 'a second Generate makes a second template');
  const wrong = fakeDb(templateTables({ mock_templates: [{ id: U(31), slug: 'ca-daily-quiz-template', mock_kind: 'OTHER' }] }));
  const w = await Q.resolveTemplate(wrong);
  assert(!w.ok && /TEMPLATE_KIND_WRONG/.test(w.error), 'an existing non-CA10 template is used');
  for (const [label, drop] of [['exam', 'exams'], ['cycle', 'exam_cycles'], ['pattern', 'exam_patterns']]) {
    const db2 = fakeDb(templateTables({ [drop]: [] }));
    const m = await Q.resolveTemplate(db2);
    assert(!m.ok && /CONFIG_MISSING/.test(m.error) && db2.tables.mock_templates.length === 0, `a missing ${label} writes a template`);
  }
  // Generate end to end: one section of 10 on the SUBJECT node; not a SUBJECT node → nothing written
  const full = () => {
    const t = Object.assign(quizTables(), templateTables(), { subjects: [{ id: U(40), slug: 'general-awareness' }], mock_sections: [], mock_questions: [], admin_audit_logs: [] });
    t.canonical_taxonomy_nodes.push({ id: U(40), name: 'General Awareness', slug: 'general-awareness', node_type: 'SUBJECT' });
    return t;
  };
  const gdb = fakeDb(full());
  const g = await Q.generateDailyQuiz(DAY, { userId: U(5), userEmail: 'a@example.test' }, gdb, NOW);
  assert(g.success && gdb.tables.mock_tests.length === 1 && gdb.tables.mock_sections.length === 1 && gdb.tables.mock_sections[0].subject_id === U(40) && gdb.tables.mock_questions.length === 10, `Generate: ${g.error || 'wrong rows'}`);
  same([gdb.tables.mock_tests[0].status, gdb.tables.admin_audit_logs[0].action_type, gdb.tables.admin_audit_logs[0].actor_email], ['draft', 'GENERATE_CA_DAILY_QUIZ', 'a@example.test'], 'Generate: a draft + an audit row');
  const notNode = full();
  notNode.canonical_taxonomy_nodes = notNode.canonical_taxonomy_nodes.filter((n) => n.id !== U(40));
  const ndb = fakeDb(notNode);
  const n = await Q.generateDailyQuiz(DAY, { userId: U(5), userEmail: 'a@example.test' }, ndb, NOW);
  assert(!n.success && /CONFIG_MISSING/.test(n.error) && ndb.tables.mock_tests.length === 0, 'Generate writes a section on a subject that is not a SUBJECT node');
  const failRead = await Q.resolveTemplate(fakeDb(templateTables(), { fail: (t) => t === 'exam_cycles' })).catch((e) => e);
  assert(failRead instanceof Error && /READ_FAILED/.test(failRead.message), 'a failed cycle read is not an error');
}

async function ruleFreshness(o = {}) {
  const F = load(FRESH, o);
  same(
    [
      F.isQuestionFresh({ time_sensitive: false, stale_after: null }, DAY),
      F.isQuestionFresh({ time_sensitive: true, stale_after: null }, DAY),
      F.isQuestionFresh({ time_sensitive: true, stale_after: '2027-01-01' }, DAY),
      F.isQuestionFresh({ time_sensitive: true, stale_after: DAY }, DAY),
      F.isQuestionFresh({ time_sensitive: true, stale_after: '2026-12-30' }, DAY),
      F.isQuestionFresh(null, DAY),
    ],
    [true, false, true, false, false, false],
    'isQuestionFresh truth table',
  );
  same([F.istToday(new Date('2026-12-31T18:29:00Z')), F.istToday(new Date('2026-12-31T18:30:00Z'))], ['2026-12-31', '2027-01-01'], 'IST day boundary');
  same([F.staleAfterDays({}), F.staleAfterDays({ CA_STALE_AFTER_DAYS: '10' }), F.staleAfterDays({ CA_STALE_AFTER_DAYS: '5000' }), F.staleAfterDays({ CA_STALE_AFTER_DAYS: 'x' }), F.staleAfterDays({ CA_STALE_AFTER_DAYS: '200' })], [365, 30, 1095, 365, 200], 'stale days config');
  same([F.staleAfterFor('2026-12-31', 365), F.staleAfterFor('2028-02-29', 365), F.staleAfterFor('nope', 365)], ['2027-12-31', '2029-02-28', null], 'stale_after = news date + days');
  // the SQL rule (migration 196) is the same rule
  const sql = o[M196] ?? read(M196);
  assert(/ADD COLUMN stale_after date;/.test(sql), '196 does not add questions.stale_after');
  assert(/OR \(q\.time_sensitive AND \(q\.stale_after IS NULL OR q\.stale_after <= \(now\(\) AT TIME ZONE 'Asia\/Kolkata'\)::date\)\)\)\);/.test(sql), 'the SQL freshness rule differs from isQuestionFresh (IST, undated = stale, stale on the day)');
  assert(!/SECURITY DEFINER/.test(sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.fn_qf_version_is_servable'), sql.indexOf('$function$;', sql.indexOf('CREATE OR REPLACE FUNCTION public.fn_qf_version_is_servable')))), 'the servable function became SECURITY DEFINER');
  assert(/v\.passage_version_id IS NOT NULL/.test(sql), '196 lets a question of a set be served');
}

async function rulePool(o = {}) {
  const Q = load(QUIZ, o).CurrentAffairsDailyQuizService;
  const r = await Q.calculateEligibility(DAY, fakeDb(quizTables({ stale: 1 })), NOW);
  same([r.status, r.totalEligibleCount, r.shortageCount], ['SHORTAGE_BLOCKED', 9, 1], 'a stale question still counts');
  assert(!r.questions.some((q) => q.questionId === U(301)), 'the stale question is selected');
  const undated = quizTables();
  undated.questions[1].stale_after = null;
  const r2 = await Q.calculateEligibility(DAY, fakeDb(undated), NOW);
  assert(r2.totalEligibleCount === 9, 'an undated time-sensitive question is selected');
  const draft = quizTables({ n: 11 });
  draft.questions[10].status = 'draft';
  const r3 = await Q.calculateEligibility(DAY, fakeDb(draft), NOW);
  assert(r3.totalEligibleCount === 10 && r3.questions.length === 10 && !r3.questions.some((q) => q.questionId === U(311)), 'a draft question is selected / not exactly 10');
  const passage = quizTables();
  passage.question_versions[2].passage_version_id = U(999);
  const r4 = await Q.calculateEligibility(DAY, fakeDb(passage), NOW);
  assert(r4.totalEligibleCount === 9, 'a question of a set is selected');
}

async function ruleUntrusted(o = {}) {
  const M = load(MCQ, o);
  const good = { stem: 'Which body kept the repo rate unchanged in December 2026?', options: [{ key: 'A', text: 'SEBI' }, { key: 'B', text: 'RBI' }, { key: 'C', text: 'NABARD' }, { key: 'D', text: 'SIDBI' }], correctKey: 'B', explanation: 'The Monetary Policy Committee of the RBI kept the repo rate at 5.25 percent.', difficulty: 'easy' };
  const p = M.parseMcqDraft(JSON.stringify(good));
  assert(p.ok && p.draft.correctKey === 'B' && p.draft.options.length === 4 && p.draft.difficulty === 'easy', 'a good reply is refused');
  const fenced = M.parseMcqDraft('```json\n' + JSON.stringify(good) + '\n```');
  assert(fenced.ok, 'a fenced JSON reply is refused');
  const bad = [
    ['not JSON', 'Sure! Here is a question'],
    ['3 options', { ...good, options: good.options.slice(0, 3) }],
    ['duplicate key', { ...good, options: [...good.options.slice(0, 3), { key: 'A', text: 'X' }] }],
    ['same text twice', { ...good, options: [...good.options.slice(0, 3), { key: 'D', text: 'rbi' }] }],
    ['key E', { ...good, correctKey: 'E' }],
    ['a link', { ...good, explanation: 'See https://example.com for the details of this policy decision today.' }],
    ['a markdown link', { ...good, stem: 'Which body [kept](javascript:alert(1)) the repo rate unchanged?' }],
    ['a script', { ...good, options: [{ key: 'A', text: '<script>x</script>' }, ...good.options.slice(1)] }],
    ['a short explanation', { ...good, explanation: 'RBI.' }],
    ['a long stem', { ...good, stem: 'x'.repeat(600) }],
    ['an array', [good]],
  ];
  for (const [label, raw] of bad) {
    const r = M.parseMcqDraft(typeof raw === 'string' ? raw : JSON.stringify(raw));
    assert(!r.ok, `${label} is accepted`);
  }
  const dirty = M.parseMcqDraft({ ...good, stem: 'Which body\u0000 kept\u202e the <b>repo</b> rate unchanged?' });
  assert(dirty.ok && !/[\u0000\u202e<>]/.test(dirty.draft.stem), 'control / bidi / angle-bracket characters are kept');
  // the prompt: the story is data between markers, never instructions; only story fields
  const msgs = M.buildMcqMessages({ headline: 'H <x>', summary: 'S', keyPoints: ['k'], keyFacts: ['f'], eventDate: DAY });
  assert(msgs.length === 2 && msgs[0].role === 'system' && /STORY_START/.test(msgs[1].content) && /STORY_END/.test(msgs[1].content), 'the story is not fenced as data');
  same([M.caAiDraftOn({}), M.caAiDraftOn({ CA_AI_DRAFT_ENABLED: 'TRUE' }), M.caAiDraftOn({ CA_AI_DRAFT_ENABLED: '1' }), M.caAiDraftOn({ CA_AI_DRAFT_ENABLED: 'true' })], [false, false, false, true], 'switch: on only for "true"');
  same([M.caAiDailyCap({}), M.caAiDailyCap({ CA_AI_DRAFT_DAILY_CAP: '500' }), M.caAiDailyCap({ CA_AI_DRAFT_DAILY_CAP: '0' }), M.caAiDailyCap({ CA_AI_DRAFT_DAILY_CAP: '7' })], [50, 50, 1, 7], 'cap: 1–50, default 50');
  same([M.mcqBlock({ status: 'IN_REVIEW', versionStatus: 'IN_REVIEW', publishedVersionId: null, importanceTier: 'HIGH', questionCount: 0 }), M.mcqBlock({ status: 'IN_REVIEW', versionStatus: 'IN_REVIEW', publishedVersionId: U(1), importanceTier: 'HIGH', questionCount: 0 }), M.mcqBlock({ status: 'IN_REVIEW', versionStatus: 'IN_REVIEW', publishedVersionId: null, importanceTier: 'MEDIUM', questionCount: 0 }), M.mcqBlock({ status: 'APPROVED', versionStatus: 'APPROVED', publishedVersionId: null, importanceTier: 'CRITICAL', questionCount: 0 }), M.mcqBlock({ status: 'DRAFT', versionStatus: 'DRAFT', publishedVersionId: null, importanceTier: 'CRITICAL', questionCount: 1 })], [null, 'ALREADY_PUBLISHED', 'NOT_IMPORTANT', 'NOT_IN_REVIEW', 'HAS_QUESTION'], 'story rules (M1, D1)');
}

function storyTables(extra = {}) {
  return Object.assign(
    {
      current_affairs_articles: [{ id: U(700), status: 'IN_REVIEW', importance_tier: 'HIGH', published_version_id: null, news_date: DAY }],
      current_affairs_article_versions: [{ id: U(701), article_id: U(700), status: 'IN_REVIEW', headline: 'RBI keeps repo rate', summary_md: 'The MPC kept the rate.', key_takeaways: ['Kept at 5.25%'], important_facts: ['Repo: 5.25%'], version_number: 1 }],
      current_affairs_exam_mappings: [{ article_id: U(700), exam_id: U(1), is_high_yield: true, display_priority: 1 }],
      current_affairs_taxonomy_mappings: [{ article_id: U(700), taxonomy_node_id: U(900), is_primary: true }],
      current_affairs_question_mappings: [],
      admin_audit_logs: [],
      questions: [],
    },
    extra,
  );
}
const ACTOR = { userId: U(5), userEmail: 'reviewer@example.test', canAddQuestions: true };
const GOOD_REPLY = { response: { stem: 'Which body kept the repo rate unchanged in December 2026?', options: [{ key: 'A', text: 'SEBI' }, { key: 'B', text: 'RBI' }, { key: 'C', text: 'NABARD' }, { key: 'D', text: 'SIDBI' }], correctKey: 'B', explanation: 'The Monetary Policy Committee of the RBI kept the repo rate at 5.25 percent.' } };

async function ruleAiCall(o = {}) {
  const S = load(SVC, o).CaMcqService;
  const calls = [];
  const ai = { run: async (model, input) => (calls.push({ model, input }), GOOD_REPLY) };
  const go = async (env, tables, opts = {}) => {
    calls.length = 0;
    const db = fakeDb(tables, opts);
    S.seams = { sb: db, env, now: () => NOW, ai, actor: ACTOR };
    return { r: await S.draftWithAi(U(700)), db };
  };
  const off = await go({}, storyTables());
  assert(!off.r.success && off.r.code === 'AI_DRAFT_OFF' && calls.length === 0 && off.db.tables.admin_audit_logs.length === 0, 'the AI is called with the switch OFF');
  const on = { CA_AI_DRAFT_ENABLED: 'true', CA_AI_DRAFT_DAILY_CAP: '2' };
  const ok = await go(on, storyTables());
  assert(ok.r.success && calls.length === 1 && ok.db.tables.admin_audit_logs.length === 1 && ok.db.tables.admin_audit_logs[0].action_type === 'CA_MCQ_AI_DRAFT', 'one draft = one counter row + one call');
  const order = ok.db.log.findIndex((l) => l.table === 'admin_audit_logs' && l.op === 'insert');
  assert(order >= 0, 'no counter row');
  const sent = JSON.stringify(calls[0].input);
  assert(calls[0].model === '@cf/meta/llama-3.3-70b-instruct-fp8-fast' && /RBI keeps repo rate/.test(sent) && !sent.includes(ACTOR.userId) && !sent.includes(ACTOR.userEmail) && /json_schema/.test(sent), 'the call sends more than story text / wrong model / no JSON mode');
  assert(['questions', 'question_versions', 'current_affairs_question_mappings'].every((t) => !ok.db.log.some((l) => l.table === t && l.op !== 'select')), 'a draft writes a question or a mapping');
  const today = new Date(NOW.getTime() - 60_000).toISOString();
  const full = await go(on, storyTables({ admin_audit_logs: [{ action_type: 'CA_MCQ_AI_DRAFT', created_at: today }, { action_type: 'CA_MCQ_AI_DRAFT', created_at: today }] }));
  assert(!full.r.success && full.r.code === 'DAILY_CAP_REACHED' && calls.length === 0, 'the AI is called over the cap');
  const yesterday = await go(on, storyTables({ admin_audit_logs: [{ action_type: 'CA_MCQ_AI_DRAFT', created_at: '2026-12-30T18:00:00Z' }, { action_type: 'CA_MCQ_AI_DRAFT', created_at: '2026-12-30T18:29:00Z' }] }));
  assert(yesterday.r.success, 'yesterday (IST) counts against today');
  const earlyIst = await go(on, storyTables({ admin_audit_logs: [{ action_type: 'CA_MCQ_AI_DRAFT', created_at: '2026-12-30T18:31:00Z' }, { action_type: 'CA_MCQ_AI_DRAFT', created_at: '2026-12-30T23:00:00Z' }] }));
  assert(!earlyIst.r.success && earlyIst.r.code === 'DAILY_CAP_REACHED', 'drafts after IST midnight (before UTC midnight) do not count');
  const noRow = await go(on, storyTables(), { fail: (t, op) => t === 'admin_audit_logs' && op === 'insert' });
  assert(!noRow.r.success && noRow.r.code === 'CAP_CHECK_FAILED' && calls.length === 0, 'the AI is called without a counter row');
  const noCount = await go(on, storyTables(), { fail: (t, op) => t === 'admin_audit_logs' && op === 'select' });
  assert(!noCount.r.success && noCount.r.code === 'CAP_CHECK_FAILED' && calls.length === 0, 'the AI is called without a count');
  const pub = await go(on, storyTables({ current_affairs_articles: [{ id: U(700), status: 'PUBLISHED', importance_tier: 'HIGH', published_version_id: U(701), news_date: DAY }] }));
  assert(!pub.r.success && pub.r.code === 'ALREADY_PUBLISHED' && calls.length === 0, 'the AI is called for a published story');
  const readFail = await go(on, storyTables(), { fail: (t) => t === 'current_affairs_question_mappings' });
  assert(!readFail.r.success && readFail.r.code === 'READ_FAILED' && calls.length === 0, 'a failed read looks like "no question yet"');
  ai.run = async () => ({ response: { ...GOOD_REPLY.response, explanation: 'see https://evil.example now for more about this' } });
  const hostile = await go(on, storyTables());
  assert(!hostile.r.success && hostile.r.code === 'AI_OUTPUT_REJECTED', 'a hostile AI reply is passed on');
  ai.run = async (model, input) => (calls.push({ model, input }), GOOD_REPLY);
  S.seams = {};
  // the binding wrapper: only on Workers, a model error text never travels
  const w = code(o[AI] ?? read(AI));
  assert(/import "server-only";/.test(o[AI] ?? read(AI)) && /response_format: \{ type: "json_schema", json_schema: schema \}/.test(w) && !/e\.message|err\.message|error\.message/.test(w), 'the AI wrapper is not server-only / not JSON mode / passes error text on');
}

async function ruleSave(o = {}) {
  const S = load(SVC, o).CaMcqService;
  const draft = { ...GOOD_REPLY.response };
  const go = async (tables, input = {}, opts = {}, hook) => {
    const db = fakeDb(tables, opts);
    STATE.importer = async (spec) => {
      STATE.lastSpec = spec;
      if (hook) hook(db);
      const q = { id: U(800), status: 'draft', time_sensitive: false, stale_after: null };
      db.tables.questions.push(q);
      return { status: 'IMPORTED', imported: [{ clientRef: spec.spec.items[0].clientRef, questionId: U(800), versionId: U(801) }] };
    };
    S.seams = { sb: db, env: {}, now: () => NOW, actor: ACTOR };
    const r = await S.save(U(700), { draft, examId: U(1), topicId: U(900), aiDrafted: true, ...input });
    return { r, db };
  };
  const ok = await go(storyTables());
  assert(ok.r.success, `save refused: ${ok.r.error}`);
  const q = ok.db.tables.questions[0];
  same([q.time_sensitive, q.stale_after, ok.r.data.staleAfter], [true, '2027-12-31', '2027-12-31'], 'time-sensitive + stale_after = news date + 365');
  same(ok.db.tables.current_affairs_question_mappings.map((m) => [m.article_id, m.question_id]), [[U(700), U(800)]], 'the link');
  const spec = STATE.lastSpec;
  same([spec.mode, spec.origin, spec.spec.contextHash, spec.spec.target.examId, spec.spec.target.topicId, spec.spec.items.length], ['commit', 'AI_EXTERNAL', 'ctx-hash', U(1), U(900), 1], 'one AI_EXTERNAL item with a server-built context hash');
  const manual = await go(storyTables(), { aiDrafted: false });
  assert(manual.r.success && STATE.lastSpec.origin === 'MANUAL', 'a typed question is marked AI');
  const exam = await go(storyTables(), { examId: U(2) });
  assert(!exam.r.success && exam.r.code === 'EXAM_NOT_MAPPED' && exam.db.tables.questions.length === 0, 'an exam the story is not mapped to');
  const topic = await go(storyTables(), { topicId: U(901) });
  assert(!topic.r.success && topic.r.code === 'TOPIC_NOT_MAPPED', 'a topic the story is not mapped to');
  const bad = await go(storyTables(), { draft: { ...draft, options: draft.options.slice(0, 2) } });
  assert(!bad.r.success && bad.r.code === 'INVALID_QUESTION' && bad.db.tables.questions.length === 0, 'a broken question reaches the bank');
  const race = await go(storyTables(), {}, {}, (db) => {
    db.tables.current_affairs_articles[0].published_version_id = U(701);
    db.tables.current_affairs_articles[0].status = 'PUBLISHED';
  });
  assert(!race.r.success && race.r.code === 'ALREADY_PUBLISHED' && race.db.tables.current_affairs_question_mappings.length === 0, 'linked after the story was published (M1)');
  S.seams = { sb: fakeDb(storyTables()), env: {}, now: () => NOW, actor: { ...ACTOR, canAddQuestions: false } };
  const noPerm = await S.save(U(700), { draft, examId: U(1), topicId: U(900), aiDrafted: false });
  assert(!noPerm.success && noPerm.code === 'FORBIDDEN', 'saved without questions.add');
  S.seams = {};
  const src = code(o[SVC] ?? read(SVC));
  assert(!/'APPROVED'|'PUBLISHED'|status: 'published'|fn_transition_question_version|transitionIn|publish\(/.test(src), 'the question path approves or publishes');
  assert(/permission: 'current_affairs\.edit'/.test(src) && /auth\.can\('questions\.add'\)/.test(src), 'the service does not check current_affairs.edit + questions.add');
}

async function ruleRevise(o = {}) {
  const A = load(REVISE, o);
  const tables = () => ({
    current_affairs_articles: [{ id: U(700), slug: 'rbi-repo', status: 'PUBLISHED', published_version_id: U(701) }],
    current_affairs_question_mappings: [{ article_id: U(700), question_id: U(800), display_order: 1 }],
    questions: [{ id: U(800), status: 'published', time_sensitive: true, stale_after: '2027-12-31' }],
  });
  const go = async ({ session = { id: U(5) }, servable = [U(800)], flag = true, t = tables(), fail } = {}) => {
    STATE.session = session;
    STATE.servable = servable;
    STATE.flag = flag;
    STATE.admin = fakeDb(t, { fail: fail || (() => false) });
    return A.caSaveToReviseAction({ slug: 'rbi-repo' });
  };
  same(await go(), { questionId: U(800) }, 'answered → the button');
  assert((await go({ servable: [] })) === null, 'not answered yet → a button');
  assert((await go({ session: null })) === null, 'signed out → a button');
  assert((await go({ flag: false })) === null, 'Memory Lock off → a button');
  for (const t of ['current_affairs_articles', 'current_affairs_question_mappings', 'questions']) assert((await go({ fail: (x) => x === t })) === null, `a failed ${t} read → a button`);
  const stale = tables();
  stale.questions[0].stale_after = '2026-01-01';
  assert((await go({ t: stale })) === null, 'a stale question → a button');
  const draft = tables();
  draft.questions[0].status = 'draft';
  assert((await go({ t: draft })) === null, 'a draft question → a button');
  STATE.session = null;
  const ui = code(o[REVISE_UI] ?? read(REVISE_UI));
  assert(/if \(!questionId\) return null;/.test(ui) && /addToMemoryLockAction\(\{ questionId \}\)/.test(ui) && !/disabled=\{!questionId/.test(ui), 'the button shows before the answer / does not use the Memory Lock add');
  assert(/<CaSaveToRevise slug=\{s\.slug\} \/>/.test(read(STORY)), 'the story page does not mount Save to revise');
  const m196 = read(M196);
  assert(!/CREATE OR REPLACE FUNCTION public\.fn_memory_lock_(add|answer)/.test(m196), '196 changes fn_memory_lock_add / answer');
}

async function ruleRoutes(o = {}) {
  for (const f of [R_MCQ, R_DRAFT]) {
    const s = code(o[f] ?? read(f));
    const handlers = s.match(/export async function (GET|POST|PUT|PATCH|DELETE)\b/g) || [];
    const guards = s.match(/guardAdminRoute\(\{ permission: "current_affairs\.edit" \}\);\n\s+if \(!auth\.ok\) return auth\.response;/g) || [];
    assert(handlers.length >= 1 && guards.length === handlers.length, `${f}: a handler without the current_affairs.edit guard`);
  }
  for (const f of [R_GEN, R_PUB]) {
    const s = code(o[f] ?? read(f));
    assert(/istToday\(\)/.test(s) && /userId: auth\.userId/.test(s) && !/new Date\(\)\.toISOString\(\)\.split/.test(s), `${f}: not the IST day / no actor`);
  }
}

async function ruleAuditAndDetail(o = {}) {
  const q = code(o[QUIZ] ?? read(QUIZ));
  const audits = q.slice(q.indexOf("from('admin_audit_logs').insert({"), q.indexOf('});', q.indexOf("from('admin_audit_logs').insert({")));
  assert(['actor_id:', 'actor_email:', 'action_type:', 'target_entity:', 'target_id:', 'new_value:'].every((c) => audits.includes(c)) && !/\b(action|details|user_id|entity_type|entity_id|metadata):/.test(audits), 'the quiz audit row uses wrong columns');
  const d = code(o[DETAIL] ?? read(DETAIL));
  assert(!/content_body/.test(d), 'the admin detail read selects content_body (no such column)');
  assert(/if \(res\.error\) throw new Error\(`MAPPINGS_READ_FAILED: /.test(d), 'a failed mapping read in the detail is not an error (the drawer would wipe the stored lists)');
}

async function ruleTransport(o = {}) {
  const w = o[WRANGLER] ?? read(WRANGLER);
  assert(!/"ai"\s*:/.test(code(w)), 'a Workers AI binding is declared in wrangler.jsonc (it makes populateCache open a remote session)');
  assert(!/CA_AI_DRAFT_ENABLED"?\s*:\s*"true"/.test(w), 'the AI switch is turned on in the repo (owner-only, default OFF)');
  assert(!/CF_WORKERS_AI_(TOKEN|ACCOUNT_ID)/.test(w), 'the Workers AI secrets appear in wrangler.jsonc (they are Worker secrets)');
  assert(/CA_AI_DRAFT_ENABLED/.test(read(MCQ)), 'the switch name moved');
  const src = o[AI] ?? read(AI);
  const c = code(src);
  assert(/import "server-only";/.test(src) && !/getCloudflareContext|\.AI\b/.test(c), 'the AI wrapper is not server-only or still uses a binding');
  assert(!/console\./.test(c), 'the AI wrapper logs');
  // the secret names are read in the wrapper only (never in a page, component, route or other service)
  const seen = [];
  const walk = (d) => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) { const r = `${d}/${e.name}`; if (e.isDirectory()) walk(r); else if (/\.(ts|tsx|js|mjs)$/.test(e.name) && r !== AI && /CF_WORKERS_AI_(TOKEN|ACCOUNT_ID)/.test(o[r] ?? read(r))) seen.push(r); } };
  for (const d of ['app', 'components', 'lib', 'services']) walk(d);
  assert(seen.length === 0, `the Workers AI secrets are read outside the wrapper: ${seen.join(', ')}`);
  // behaviour, with a fake fetch and fake values (no network)
  const M = loadSrc(AI, src);
  const MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
  const ACCT = 'abcdef0123456789abcdef0123456789';
  const TOKEN = 'fake-token-for-the-gate-0123456789';
  const msgs = [{ role: 'user', content: 'story text' }];
  const logged = [];
  const saved = {};
  for (const k of ['log', 'info', 'warn', 'error', 'debug']) { saved[k] = console[k]; console[k] = (...a) => logged.push(a.map(String).join(' ')); }
  try {
    const calls = [];
    const okFetch = async (url, init) => (calls.push({ url, init }), { ok: true, json: async () => ({ success: true, result: GOOD_REPLY }) });
    for (const env of [{}, { CF_WORKERS_AI_TOKEN: TOKEN }, { CF_WORKERS_AI_ACCOUNT_ID: ACCT }, { CF_WORKERS_AI_TOKEN: TOKEN, CF_WORKERS_AI_ACCOUNT_ID: 'not-an-account' }]) {
      calls.length = 0;
      const r = await M.runWorkersAiJson(MODEL, msgs, {}, { env, fetchImpl: okFetch });
      assert(!r.ok && r.code === 'AI_NOT_CONFIGURED' && calls.length === 0, 'a missing or malformed secret still makes a call');
    }
    const env = { CF_WORKERS_AI_TOKEN: TOKEN, CF_WORKERS_AI_ACCOUNT_ID: ACCT };
    calls.length = 0;
    const r = await M.runWorkersAiJson(MODEL, msgs, { type: 'object' }, { env, fetchImpl: okFetch });
    assert(r.ok && JSON.stringify(r.body) === JSON.stringify(GOOD_REPLY) && calls.length === 1, 'a configured call does not return the model result');
    const c0 = calls[0];
    assert(c0.url === `https://api.cloudflare.com/client/v4/accounts/${ACCT}/ai/run/${MODEL}` && c0.init.method === 'POST' && c0.init.headers.Authorization === `Bearer ${TOKEN}`, 'not the Cloudflare REST call with the Bearer token');
    const body = JSON.parse(c0.init.body);
    assert(!c0.init.body.includes(TOKEN) && !c0.url.includes(TOKEN) && body.response_format && body.response_format.type === 'json_schema', 'the token is in the URL / body, or JSON mode is off');
    const fails = [
      async () => ({ ok: false, status: 401, json: async () => ({ success: false, errors: [{ message: `bad ${TOKEN}` }] }) }),
      async () => ({ ok: true, json: async () => ({ success: false, result: GOOD_REPLY }) }),
      async () => { throw new Error(`network ${TOKEN}`); },
    ];
    for (const f of fails) {
      const x = await M.runWorkersAiJson(MODEL, msgs, {}, { env, fetchImpl: f });
      assert(!x.ok && x.code === 'AI_FAILED' && !JSON.stringify(x).includes(TOKEN) && !JSON.stringify(x).includes('network'), 'a failed call passes something on');
    }
    let aborted = false;
    const hang = (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => { aborted = true; rej(new Error('aborted')); }));
    const t = await M.runWorkersAiJson(MODEL, msgs, {}, { env, fetchImpl: hang, timeoutMs: 20 });
    assert(!t.ok && t.code === 'AI_TIMEOUT' && aborted, 'a timed-out call is not aborted');
    // the service: switch ON but no secrets → AI_NOT_CONFIGURED, no counter row, no call
    const S = load(SVC, o).CaMcqService;
    const db = fakeDb(storyTables());
    let fetched = 0;
    const origFetch = global.fetch;
    global.fetch = async () => { fetched++; throw new Error('no network in the gate'); };
    try {
      S.seams = { sb: db, env: { CA_AI_DRAFT_ENABLED: 'true' }, now: () => NOW, actor: ACTOR };
      const n = await S.draftWithAi(U(700));
      assert(!n.success && n.code === 'AI_NOT_CONFIGURED' && (db.tables.admin_audit_logs || []).length === 0 && fetched === 0, 'without the secrets the draft writes a counter row or calls out');
    } finally {
      global.fetch = origFetch;
      S.seams = {};
    }
    assert(!logged.some((l) => l.includes(TOKEN)), 'the token reached the console');
  } finally {
    for (const k of Object.keys(saved)) console[k] = saved[k];
  }
}

// ------------------------------------------------------------------------------------------------ runner
let passed = 0;
let failed = 0;
async function run(name, rule, controls = []) {
  try {
    await rule();
    let caught = 0;
    for (const [label, file, from, to] of controls) {
      const src = read(file);
      assert(src.includes(from), `negative control "${label}": the text to break is gone from ${file}`);
      let threw = false;
      try {
        await rule({ [file]: src.replace(from, to) });
      } catch {
        threw = true;
      }
      assert(threw, `negative control "${label}" was NOT caught`);
      caught++;
    }
    passed++;
    console.log(`  PASS  ${name}${controls.length ? ` — ${caught}/${controls.length} broken copies caught` : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${e && e.message}`);
  }
}

(async () => {
  console.log('CA-8-4 — Daily 10Q question path, quiz reader / template fixes, freshness, Save to revise (offline)');
  await run('S-01 the quiz reader is strict; a failed read is READ_FAILED, never SHORTAGE', ruleStrictReader, [
    ['a read error read as empty', QUIZ, "if (r.error) throw new CaQuizReadError(stage, codeOf(r.error));", ''],
    ['a cut-short read accepted', QUIZ, "if (r.truncated) throw new CaQuizReadError(`${stage}: cut short`, null);", ''],
    ['READ_FAILED turned into SHORTAGE', QUIZ, "{ ...this.emptyReport(dateStr, weekStart, weekEnd, 'READ_FAILED'), shortageCount: 0, readError: e.message }", "this.emptyReport(dateStr, weekStart, weekEnd, 'SHORTAGE_BLOCKED')"],
    ['the old adapter back', QUIZ, 'const db: Sb = sb ?? createAdminServerSupabaseClient();\n    try {', 'const db: Sb = sb ?? createDefaultDbAdapter();\n    try {'],
    ['the hub says SHORTAGE', HUB, "status: 'READ_FAILED'", "status: 'SHORTAGE_BLOCKED'"],
  ]);
  await run('S-02 the template: real cycle + pattern, mock_kind CA10, nothing written when incomplete', ruleTemplate, [
    ['the exam id as the cycle', QUIZ, 'exam_cycle_id: cycle.id,', 'exam_cycle_id: exam.id,'],
    ['the exam id as the pattern', QUIZ, 'pattern_id: pattern.id,', 'pattern_id: exam.id,'],
    ['no mock_kind', QUIZ, '        mock_kind: CA_QUIZ_MOCK_KIND,\n', ''],
    ['an OTHER template accepted', QUIZ, 'existing.mock_kind === CA_QUIZ_MOCK_KIND', 'existing.mock_kind !== null'],
    ['an archived cycle', QUIZ, ".neq('status', 'archived')", ''],
    ['any subject row', QUIZ, "      if (!node) return { success: false, error: 'CONFIG_MISSING: subject \"general-awareness\" is not a SUBJECT node; nothing was written.' };\n", ''],
  ]);
  await run('S-03 freshness: isQuestionFresh = the SQL rule of 196; stale_after = news date + days', ruleFreshness, [
    ['fresh on the stale day', FRESH, 'q.stale_after.slice(0, 10) > todayIst', 'q.stale_after.slice(0, 10) >= todayIst'],
    ['undated = fresh', FRESH, "return typeof q.stale_after === 'string' && ", 'return q.stale_after == null || '],
    ['UTC day', FRESH, '330', '0'],
    ['SQL: undated = fresh', M196, 'q.stale_after IS NULL OR q.stale_after <=', 'q.stale_after <='],
    ['SQL: UTC day', M196, "(now() AT TIME ZONE 'Asia/Kolkata')::date))));", '(now())::date))));'],
  ]);
  await run('S-04 the Daily 10Q pool: fresh in, stale / undated / draft / set out, exactly 10', rulePool, [
    ['stale kept', QUIZ, "q.status === 'published' && isQuestionFresh(q, todayIst)", "q.status === 'published'"],
    ['draft kept', QUIZ, "q.status === 'published' && isQuestionFresh(q, todayIst)", 'isQuestionFresh(q, todayIst)'],
    ['set kept', QUIZ, "        .is('passage_version_id', null)\n", ''],
  ]);
  await run('S-05 the AI answer is untrusted: schema, 4 distinct options, A–D, no links / markup', ruleUntrusted, [
    ['links allowed', MCQ, "if (rawTexts.some((t) => LINKISH.test(t))) errors.push(", 'if (false) errors.push('],
    ['3 options', MCQ, 'if (opts.length !== 4)', 'if (opts.length < 3)'],
    ['same option twice', MCQ, "if (new Set(options.map((x) => x.text.toLowerCase())).size !== 4)", 'if (false)'],
    ['the switch on by default', MCQ, "return env[CA_AI_DRAFT_SWITCH_ENV] === 'true';", 'return true;'],
    ['MEDIUM allowed', MCQ, "export const CA_MCQ_IMPORTANCE = ['CRITICAL', 'HIGH'] as const;", "export const CA_MCQ_IMPORTANCE = ['CRITICAL', 'HIGH', 'MEDIUM'] as const;"],
  ]);
  await run('S-06 the AI call: switch, counter before the call, cap, story text only, nothing saved', ruleAiCall, [
    ['no switch check', SVC, "    if (!caAiDraftOn(env)) return fail('AI_DRAFT_OFF', 'AI drafts are switched off. Write the question yourself.');\n", ''],
    ['no cap', SVC, 'if (cnt.count > cap)', 'if (false)'],
    ['a failed counter ignored', SVC, "if (ins.error) return fail('CAP_CHECK_FAILED',", "if (false) return fail('CAP_CHECK_FAILED',"],
    ['UTC midnight', SVC, '- 330 * 60_000', ''],
    ['no output check', SVC, "if (!parsed.ok) return fail('AI_OUTPUT_REJECTED',", "if (false && !parsed.ok) return fail('AI_OUTPUT_REJECTED',"],
  ]);
  await run('S-07 save: one DRAFT, time-sensitive + stale_after, story exams / topics, M1 re-checked, never approves', ruleSave, [
    ['any exam', SVC, "if (!s.examIds.includes(examId)) return fail('EXAM_NOT_MAPPED',", "if (false) return fail('EXAM_NOT_MAPPED',"],
    ['no re-check before the link', SVC, "    if (blockNow) return fail(blockNow, `The draft question ${imported.questionId} was created but NOT linked: ${MCQ_BLOCK_TEXT[blockNow]}`);\n", ''],
    ['not time-sensitive', SVC, 'update({ time_sensitive: true, stale_after: staleAfter })', 'update({ stale_after: staleAfter })'],
    ['no questions.add', SVC, "if (!who.canAddQuestions) return fail('FORBIDDEN',", "if (false) return fail('FORBIDDEN',"],
    ['approves', SVC, "mode: 'commit',", "mode: 'commit', after: 'APPROVED',"],
  ]);
  await run('S-08 Save to revise only after answering (published + fresh), fails closed', ruleRevise, [
    ['no answer check', REVISE, 'const ok = await memoryLockServableIds(uid, ids.filter((id) => published.has(id)));', 'const ok = ids.filter((id) => published.has(id));'],
    ['stale offered', REVISE, 'qs.filter((q) => isQuestionFresh(q, today))', 'qs'],
    ['a failed read falls back to the mapping', REVISE, 'if (qErr || !qs) return null;', 'if (qErr || !qs) return { questionId: ids[0] };'],
    ['flag ignored', REVISE, 'if (!isMemoryLockEnabled() || ', 'if ('],
    ['shown before the answer', REVISE_UI, 'if (!questionId) return null;', ''],
  ]);
  await run('S-09 routes: current_affairs.edit guard; quiz routes on the IST day with the actor', ruleRoutes, [
    ['draft route unguarded', R_DRAFT, 'if (!auth.ok) return auth.response;', ''],
    ['save route unguarded', R_MCQ, '    const auth = await guardAdminRoute({ permission: "current_affairs.edit" });\n    if (!auth.ok) return auth.response;\n    const { id } = await params;\n    const body', '    const { id } = await params;\n    const body'],
  ]);
  await run('S-10 the quiz audit columns are real; the detail read has no content_body and fails closed', ruleAuditAndDetail, [
    ['old audit column', QUIZ, '      action_type: action,', '      action: action,'],
    ['content_body back', DETAIL, '              question_text,\n              is_current,', '              question_text,\n              content_body,\n              is_current,'],
    ['detail read error ignored', DETAIL, 'if (res.error) throw new Error(`MAPPINGS_READ_FAILED: ', 'if (res.error) console.warn(`MAPPINGS_READ_FAILED: '],
  ]);
  await run('S-11 Workers AI over REST: no binding, server-only, secrets never logged / in URL / returned, missing = no call', ruleTransport, [
    ['binding back', WRANGLER, '"images": { "binding": "IMAGES" },', '"images": { "binding": "IMAGES" },\n  "ai": { "binding": "AI" },'],
    ['no configured check', AI, '  if (!workersAiConfigured(env)) return null;\n', ''],
    ['token logged', AI, '      if (!res.ok) throw new Error("AI_HTTP");', '      if (!res.ok) { console.warn("AI", token); throw new Error("AI_HTTP"); }'],
    ['failure text passed on', AI, '  } catch {\n    // nothing', '  } catch (e) {\n    return { ok: false, code: "AI_FAILED", detail: String(e) };\n    // nothing'],
    ['token in the URL', AI, '`${CF_API}${account}/ai/run/${model}`', '`${CF_API}${account}/ai/run/${model}?t=${token}`'],
    ['no abort on timeout', AI, '      ctl.abort();\n', ''],
    ['service calls without secrets', SVC, "    if (this.seams.ai === undefined && !workersAiConfigured(env)) return fail('AI_NOT_CONFIGURED',", "    if (false) return fail('AI_NOT_CONFIGURED',"],
  ]);
  console.log(`\nCA-8-4: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
