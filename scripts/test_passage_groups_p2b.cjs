#!/usr/bin/env node
/**
 * PASSAGE-GROUPS-P2B (owner 29 Dec 2026; Step 0 docs/ops/PASSAGE_GROUPS_P2B_STEP0.md §10; mockup "P2b · Practice") —
 * offline gate. Students practise reading / cloze sets and revise one set question in Memory Lock and the mistake drill.
 *
 *   PB-1  pickUnits: a set goes in whole and in passage order, counts as its n questions, is never cut (skipped when it does
 *         not fit, so never in a session too small for it); never-seen units first
 *   PB-2  the pool (Q4): a topic offers a whole set when ANY of its questions is in the topic (members of other topics come
 *         along); a set with an unpublished passage, a reserved or a missing member is not offered; counts = singles + n
 *   PB-3  the diagnostic is set-free (topicCandidates: single questions only)
 *   PB-4  the payload: opaque groups ("p1"), each passage text once, no passage / passage-version id, no language toggle on a
 *         set question, each set question on the picked set's version; a set no longer whole is dropped entirely (never
 *         cut); a set question on an unpublished passage is never shown (Memory Lock path)
 *   PB-5  loadPracticePassages (Memory Lock): the passage by the question's own group, only on a published passage
 *   PB-6  the runner: practice → passage column (≥1280) + passage first below that ("Go to question ↓") + set strip;
 *         Memory Lock → "Show the passage" folded, no strip / column; a single question → none of these
 *   PB-7  wiring: topic practice = topicUnits + pickUnits + loadPracticeContent(…, setVersions); diagnostic = topicCandidates
 *         + pickDiagnostic; Memory Lock session = loadPracticeQuestions + loadPracticePassages; both pass `passages`
 *   PB-8  drill: withDrillPassages adds the passage of each question's OWN version after the whitelist; a stored payload never
 *         brings one; generate + resume both add it; the drill runner folds it
 *   PB-9  the stopgap is gone: no passage-set-ids helper, no `passageSet`; Memory Lock serves a set question (due, counted);
 *         the vault card shows "Drill" for it; the detail page launches the drill
 *   PB-10 landing: the count takes set questions only on a published passage; the samples stay set-free
 *   PB-11 migration 194: each of the 4 bodies = its rollback (167 / 193) body with exactly ONE condition widened; no other
 *         DDL, no GRANT / REVOKE, no new SECURITY DEFINER; preflight + proof present
 *   PB-N  negative controls: each broken copy FAILS its check
 *
 * Offline: no network, no database (the clients are in-memory fakes). Run: node scripts/test_passage_groups_p2b.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const assert = (c, m) => { if (!c) throw new Error(m); };

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

// ---------------------------------------------------------------------------------------------- the in-memory world
const EXAM = 'ex1';
const W = { questions: [], versions: [], passageVersions: {}, reserved: new Set(), answers: [], fail: {} };
const opt4 = (id) => ['A', 'B', 'C', 'D'].map((k, i) => ({ option_key: k, option_text: `${id} option ${k}`, option_image_url: null, order_index: i }));
function addQ(id, topic, { time_sensitive = false, versions = [{}] } = {}) {
  W.questions.push({ id, canonical_topic_id: topic, status: 'published', exam_id: EXAM, time_sensitive });
  versions.forEach((v, i) => W.versions.push({
    id: v.id ?? `${id}-v${i + 1}`, question_id: id, language: v.language ?? 'en', question_text: `${id} stem`, question_image_url: null, options_type: 'TEXT',
    passage_version_id: v.pv ?? null, passage_position: v.pos ?? null, is_current: v.is_current ?? true, lifecycle_status: v.lifecycle ?? 'PUBLISHED',
    question_options: v.options ?? opt4(id),
  }));
}
function addSet(pv, members, { count = members.length, published = true, current = true, kind = 'reading', language = 'en' } = {}) {
  W.passageVersions[pv] = { title: `Title of set ${pv.slice(2)}`, passage_text: `Passage text for the ${pv.slice(2)} set. `.repeat(8).trim(), question_count: count, is_current: current, lifecycle_status: current ? 'PUBLISHED' : 'SUPERSEDED', language, passages: { kind, status: published ? 'published' : 'draft' } };
  members.forEach(([id, topic], i) => addQ(id, topic, { versions: [{ pv, pos: i + 1 }] }));
}
function buildWorld() {
  W.questions = []; W.versions = []; W.passageVersions = {}; W.reserved = new Set(); W.answers = []; W.fail = {};
  for (let i = 1; i <= 6; i++) addQ(`s${i}`, 'T', i === 1 ? { versions: [{}, { language: 'hi' }] } : {});
  addQ('s7', 'T', { time_sensitive: true });
  addSet('pvA', [['a1', 'T'], ['a2', 'U'], ['a3', 'U']]); // offered in T (a1) — members of U come along
  addSet('pvB', [['b1', 'U'], ['b2', 'U']]); // no question in T
  addSet('pvC', [['c1', 'T'], ['c2', 'T']], { published: false }); // passage not published
  addSet('pvD', [['d1', 'T'], ['d2', 'T'], ['d3', 'T']]); // d2 reserved for a PRO mock
  W.reserved.add('d2');
  addSet('pvE', [['e1', 'T'], ['e2', 'T']], { count: 3 }); // a member missing (2 of 3)
  addSet('pvF', [['f1', 'T'], ['f2', 'T'], ['f3', 'T'], ['f4', 'T'], ['f5', 'T'], ['f6', 'T']]); // a set of 6
  // a Hindi version of a1 in a Hindi passage version (a translated set): never shown for the picked English set
  W.passageVersions.pvA2 = { ...W.passageVersions.pvA, passage_text: 'Hindi passage text. '.repeat(8).trim(), language: 'hi' };
  W.versions.push({ ...W.versions.find((v) => v.question_id === 'a1'), id: 'a1-hi', language: 'hi', passage_version_id: 'pvA2' });
}
const qOf = (id) => W.questions.find((q) => q.id === id);
const CALLS = [];
function filterRows(rows, filters) {
  for (const f of filters) {
    const dot = f.col.indexOf('.');
    const match = (obj, col) => {
      const v = obj == null ? undefined : obj[col];
      if (f.op === 'eq') return v === f.val;
      if (f.op === 'in') return f.val.includes(v);
      if (f.op === 'is') return (v ?? null) === f.val;
      if (f.op === 'not') return v != null;
      return true;
    };
    if (dot > 0) {
      const a = f.col.slice(0, dot), b = f.col.slice(dot + 1);
      rows = rows.map((r) => (Array.isArray(r[a]) ? { ...r, [a]: r[a].filter((x) => match(x, b)) } : r)).filter((r) => (Array.isArray(r[a]) ? r[a].length > 0 : match(r[a], b)));
    } else rows = rows.filter((r) => match(r, f.col));
  }
  return rows;
}
const adminClient = () => ({
  from(table) {
    const call = { table, select: null, filters: [], range: null };
    CALLS.push(call);
    const b = {
      select(cols) { call.select = cols; return b; },
      eq(col, val) { call.filters.push({ op: 'eq', col, val }); return b; },
      in(col, val) { call.filters.push({ op: 'in', col, val }); return b; },
      is(col, val) { call.filters.push({ op: 'is', col, val }); return b; },
      not(col, op, val) { call.filters.push({ op: 'not', col, val }); return b; },
      order() { return b; },
      range(a, z) { call.range = [a, z]; return b; },
      then(res, rej) {
        if (W.fail[table]) return Promise.resolve({ data: null, error: { code: 'XX000' } }).then(res, rej);
        let rows = [];
        if (table === 'questions') rows = W.questions.map((q) => ({ ...q, question_versions: W.versions.filter((v) => v.question_id === q.id).map((v) => ({ id: v.id, passage_version_id: v.passage_version_id, is_current: v.is_current, lifecycle_status: v.lifecycle_status })) }));
        if (table === 'question_versions') rows = W.versions.map((v) => ({ ...v, questions: { ...qOf(v.question_id), question_sources: [] }, passage_versions: v.passage_version_id ? W.passageVersions[v.passage_version_id] ?? null : null }));
        rows = filterRows(rows, call.filters);
        if (call.range) rows = rows.slice(call.range[0], call.range[1] + 1);
        return Promise.resolve({ data: JSON.parse(JSON.stringify(rows)), error: null }).then(res, rej);
      },
    };
    return b;
  },
  rpc: async (name) => (name === 'fn_reserved_question_ids' ? { data: [...W.reserved], error: null } : { data: [], error: null }),
});
/** the caller's session client: practice_answers (own rows) only */
const sessionClient = {
  from(table) {
    const b = {
      select() { return b; }, eq() { return b; }, in() { return b; }, order() { return b; }, limit() { return b; },
      then(res, rej) { return Promise.resolve({ data: table === 'practice_answers' ? W.answers : [], error: null }).then(res, rej); },
    };
    return b;
  },
};

// ---------------------------------------------------------------------------------------------- module loading
const STUBS = {
  'server-only': { exports: {} },
  '@/lib/supabase/server': { exports: { createAdminServerSupabaseClient: adminClient, createServerSupabaseClient: async () => sessionClient } },
  '@/lib/ops/write-failure': { exports: { reportWriteFailure: () => {} } },
  '@/services/mistake.service': { exports: { MistakeService: { getBatchLearningContentForTopics: async () => ({}) } } },
  '@/lib/taxonomy/hidden-node-names.server': { exports: { nodesByIds: async () => new Map() } },
  '@/components/mistakes/mistake-bookmark-button': { exports: { MistakeBookmarkButton: () => null } },
  '@/app/(site)/practice/actions': { exports: { checkPracticeAnswerAction: async () => ({ ok: false, code: 'FAILED' }) } },
  '@/app/(site)/memory-lock/actions': { exports: { checkMemoryLockAnswerAction: async () => ({ ok: false, code: 'FAILED' }) } },
  '@/components/memory-lock/add-to-memory-lock-button': { exports: { AddToMemoryLockButton: () => null } },
};
for (const [id, def] of Object.entries(STUBS)) {
  const key = `\0stub:${id}`;
  const m = new Module(key);
  m.filename = key;
  m.loaded = true;
  m.exports = def.exports;
  require.cache[key] = m;
}
const originalResolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (STUBS[request]) return `\0stub:${request}`;
  if (request === './report-question-button') return `\0stub:report`;
  if (request.startsWith('@/')) return originalResolveFilename.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return originalResolveFilename.call(this, request, parent, isMain, options);
};
{
  const m = new Module('\0stub:report');
  m.filename = '\0stub:report';
  m.loaded = true;
  m.exports = { ReportQuestionButton: () => null };
  require.cache['\0stub:report'] = m;
}
const transpileSource = (src, filename) => ts.transpileModule(src, {
  fileName: filename,
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const transpile = (module, filename) => module._compile(transpileSource(fs.readFileSync(filename, 'utf8'), filename), filename);
require.extensions['.ts'] = transpile;
require.extensions['.tsx'] = transpile;
// UI-3: the runner is on the shared answer player (CSS Modules) → class name = its key
require.extensions['.css'] = (module) => {
  module.exports = new Proxy({}, { get: (_, k) => (k === '__esModule' ? false : typeof k === 'string' ? k : undefined) });
};
globalThis.fetch = async () => { throw new Error('network disabled offline'); };
const fromSource = (rel, src) => {
  const filename = path.join(ROOT, rel);
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(transpileSource(src, filename), filename);
  return m.exports;
};
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const h = React.createElement;

const REL = {
  engine: 'lib/practice/engine.ts',
  server: 'lib/practice/server.ts',
  runner: 'components/practice/practice-runner.tsx',
  session: 'app/(focus)/practice/session/page.tsx',
  mlSession: 'app/(focus)/memory-lock/session/page.tsx',
  ml: 'lib/memory-lock/server.ts',
  payload: 'services/mistakes/drill-payload.ts',
  svc: 'services/mistake.service.ts',
  drillRunner: 'components/mistakes/mistake-drill-runner.tsx',
  card: 'components/mistakes/mistake-card.tsx',
  section: 'components/mistakes/mistake-learning-section.tsx',
  detail: 'app/(site)/mistakes/[id]/page.tsx',
  stats: 'lib/landing/public-stats.server.ts',
  mig: 'supabase/migrations/20261229000194_passage_groups_p2b.sql',
  roll: 'docs/database/rollback/194_rollback.sql',
};
const SRC = Object.fromEntries(Object.entries(REL).map(([k, rel]) => [k, read(rel)]));
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`])\/\/[^\n]*/g, '$1');
let seed = 1;
const rng = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

// ---------------------------------------------------------------------------------------------- the checks
function checkPick(src) {
  const { pickUnits } = fromSource(REL.engine, src);
  const singles = Array.from({ length: 8 }, (_, i) => ({ questionIds: [`x${i}`], lastAnsweredAt: null }));
  const set3 = { questionIds: ['p1', 'p2', 'p3'], lastAnsweredAt: null };
  for (let run = 0; run < 25; run++) {
    seed = run + 1;
    const got = pickUnits([...singles, set3], 10, rng);
    assert(got.length <= 10 && new Set(got).size === got.length, `n=10: ${got.length} questions / duplicates`);
    const i = got.indexOf('p1');
    if (i >= 0) assert(got.slice(i, i + 3).join() === 'p1,p2,p3', `the set is cut or out of order: ${got.join()}`);
    else assert(!got.includes('p2') && !got.includes('p3'), `a set question without its set: ${got.join()}`);
    assert(got.length === 10, `the room is not filled (${got.length} of 10)`);
  }
  seed = 7;
  const six = { questionIds: ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'], lastAnsweredAt: null };
  const small = pickUnits([six, ...singles.slice(0, 3)], 5, rng);
  assert(!small.some((id) => id.startsWith('q')) && small.length === 3, `a set of 6 entered a session of 5 (or singles lost): ${small.join()}`);
  const exact = pickUnits([set3], 3, rng);
  assert(exact.join() === 'p1,p2,p3', `a set that fits exactly is not served whole: ${exact.join()}`);
  const seenSet = { questionIds: ['r1', 'r2'], lastAnsweredAt: '2026-12-28T10:00:00Z' };
  seed = 3;
  const order = pickUnits([seenSet, ...singles.slice(0, 2)], 4, rng);
  assert(order.slice(0, 2).every((id) => id.startsWith('x')) && order.slice(2).join() === 'r1,r2', `never-seen units first: ${order.join()}`);
}

async function checkPool(src) {
  buildWorld();
  const S = fromSource(REL.server, src);
  const { units, setVersions } = await S.topicUnits(sessionClient, 'user-1', 'T', EXAM, 'en');
  const sets = units.filter((u) => u.questionIds.length > 1).map((u) => u.questionIds.join());
  const singles = units.filter((u) => u.questionIds.length === 1).map((u) => u.questionIds[0]).sort();
  assert(JSON.stringify(sets.sort()) === JSON.stringify(['a1,a2,a3', 'f1,f2,f3,f4,f5,f6']), `sets offered in T: ${JSON.stringify(sets)} (want A — any member in T, U members along — and F; never B, C, D, E)`);
  assert(singles.join() === 's1,s2,s3,s4,s5,s6', `singles: ${singles.join()} (never s7 time-sensitive, never a set member alone)`);
  assert(setVersions.get('a2') === 'pvA' && !setVersions.has('s1'), 'setVersions: each set question → its passage version (server only)');
  const counts = await S.servableTopicCounts(sessionClient, ['T', 'U'], EXAM);
  assert(counts.get('T') === 15 && counts.get('U') === 5, `counts: T ${counts.get('T')} (want 6 + 3 + 6), U ${counts.get('U')} (want A 3 + B 2)`);
  W.fail.question_versions = true;
  const failed = await S.topicUnits(sessionClient, 'user-1', 'T', EXAM, 'en');
  assert(failed.units.every((u) => u.questionIds.length === 1), 'a failed set read must serve no set (fail closed)');
  W.fail = {};
}

async function checkDiagnostic(src) {
  buildWorld();
  const S = fromSource(REL.server, src);
  const cands = await S.topicCandidates(sessionClient, 'user-1', ['T', 'U'], EXAM);
  const ids = [...cands.values()].flat().map((c) => c.questionId);
  assert(ids.length > 0 && ids.every((id) => id.startsWith('s')), `the diagnostic pool holds a set question: ${ids.join()}`);
}

async function checkPayload(src) {
  buildWorld();
  const S = fromSource(REL.server, src);
  const { setVersions } = await S.topicUnits(sessionClient, 'user-1', 'T', EXAM, 'hi');
  const r = await S.loadPracticeContent(sessionClient, ['a1', 'a2', 'a3', 's1'], 'hi', setVersions);
  assert(r.questions.map((q) => q.questionId).join() === 'a1,a2,a3,s1', `order / members: ${r.questions.map((q) => q.questionId).join()}`);
  assert(r.questions.slice(0, 3).every((q, i) => q.passage && q.passage.group === 'p1' && q.passage.position === i + 1 && q.passage.count === 3), `refs: ${JSON.stringify(r.questions.map((q) => q.passage))}`);
  assert(r.questions[0].versionId === 'a1-v1' && r.questions[0].alternates.length === 0, `a set question: the picked set's version, no language toggle (${r.questions[0].versionId}, ${r.questions[0].alternates.length})`);
  assert(r.questions[3].passage == null && r.questions[3].alternates.length === 1, 's1: a single keeps its toggle and has no passage');
  assert(Object.keys(r.passages).join() === 'p1' && /Passage text for the A set/.test(r.passages.p1.text), `passages: ${JSON.stringify(Object.keys(r.passages))}`);
  const json = JSON.stringify(r);
  assert(!/pvA|passage_version|passageVersionId|"pv/.test(json), 'a passage / passage-version id reached the client payload (P3-05)');
  assert(json.split(JSON.stringify(r.passages.p1.text).slice(1, -1)).length === 2, 'the passage text is sent more than once');
  // never cut: a member that cannot be shown drops the whole set
  W.versions.find((v) => v.question_id === 'a2').question_options = opt4('a2').slice(0, 3);
  const cut = await S.loadPracticeContent(sessionClient, ['a1', 'a2', 'a3', 's1'], 'en', setVersions);
  assert(cut.questions.map((q) => q.questionId).join() === 's1' && Object.keys(cut.passages).length === 0, `a set no longer whole must be dropped entirely: ${cut.questions.map((q) => q.questionId).join()}`);
  // Memory Lock path (no setVersions): a set question on an unpublished passage is never shown
  buildWorld();
  const ml = await S.loadPracticeContent(sessionClient, ['c1', 'a2'], 'en');
  assert(ml.questions.map((q) => q.questionId).join() === 'a2' && ml.questions[0].passage && ml.questions[0].passage.count === 1, `Memory Lock: ${ml.questions.map((q) => q.questionId).join()}`);
  const both = await S.loadPracticeContent(sessionClient, ['a1'], 'en'); // a1 exists in English and Hindi (two passages)
  assert(both.questions.length === 1 && both.questions[0].alternates.length === 0, `a set question offers a language toggle (${both.questions[0] && both.questions[0].alternates.length})`);
}

async function checkPassages(src) {
  buildWorld();
  const S = fromSource(REL.server, src);
  const qs = await S.loadPracticeQuestions(sessionClient, ['a2', 's2'], 'en');
  const p = await S.loadPracticePassages(qs);
  assert(Object.keys(p).join() === 'p1' && /Passage text for the A set/.test(p.p1.text) && p.p1.kind === 'reading', `Memory Lock passages: ${JSON.stringify(Object.keys(p))}`);
  W.passageVersions.pvA.passages.status = 'draft';
  const none = await S.loadPracticePassages(qs);
  assert(Object.keys(none).length === 0, 'a passage that is no longer published must not be shown');
}

function checkRunner(src) {
  const { PracticeRunner } = fromSource(REL.runner, src);
  const q = (id, passage) => ({ questionId: id, versionId: `${id}-v`, language: 'en', text: `${id} stem`, imageUrl: null, options: ['A', 'B', 'C', 'D'].map((k) => ({ key: k, text: k, imageUrl: null })), topicId: null, pyqTag: null, alternates: [], passage });
  const set = [q('a1', { group: 'p1', position: 1, count: 3 }), q('a2', { group: 'p1', position: 2, count: 3 }), q('a3', { group: 'p1', position: 3, count: 3 }), q('s1', null)];
  const passages = { p1: { kind: 'reading', title: null, text: 'Through the summer the village waited for rain.' } };
  const base = { setId: 's', mode: 'TOPIC', title: 'T', topicNames: {}, articles: {}, againHref: '/a', nextTopicHref: null, chooseHref: '/c' };
  const practice = renderToStaticMarkup(h(PracticeRunner, { ...base, questions: set, passages }));
  assert(/data-set-strip=""/.test(practice) && /Set · Q1 of 3/.test(practice), 'practice: no set strip / pill');
  assert((practice.match(/data-set-step=/g) || []).length === 3, 'the strip has one step per set question');
  assert(/data-passage-column=""/.test(practice) && /xl:block/.test(practice) && /data-passage-block="column"/.test(practice), 'practice: no passage column from 1280 px');
  assert(/data-passage-block="inline"/.test(practice) && /Go to question ↓/.test(practice), 'practice: the passage is not first below 1280 px');
  assert(!/data-passage-fold/.test(practice), 'practice: the passage must not be folded');
  const ml = renderToStaticMarkup(h(PracticeRunner, { ...base, questions: [q('a2', { group: 'p1', position: 1, count: 1 })], passages, memoryLock: { sessionId: 'm', endHref: '/memory-lock' } }));
  assert(/data-passage-fold=""/.test(ml) && /Show the passage/.test(ml), 'Memory Lock: no folded passage');
  assert(!/data-set-strip|data-passage-column|data-passage-block/.test(ml), 'Memory Lock: a strip / column / open passage is shown');
  const single = renderToStaticMarkup(h(PracticeRunner, { ...base, questions: [q('s1', null)], passages: {} }));
  assert(!/data-set-strip|data-passage-|Show the passage/.test(single), 'a single question shows passage UI');
}

function checkWiring(session, mlSession) {
  const s = code(session);
  const topicBranch = s.slice(s.indexOf('const n = parseSetSize(p.n);'), s.indexOf('} else {\n    notFound();'));
  assert(/const pool = await topicUnits\(supabase, userId, topic\.id, exam \? exam\.id : "PUBLIC_EXAMS", language\);/.test(topicBranch) && /questionIds = pickUnits\(pool\.units, n\);/.test(topicBranch) && /setVersions = pool\.setVersions;/.test(topicBranch), 'topic practice: not topicUnits + pickUnits');
  const diag = s.slice(s.indexOf('if (p.mode === "diagnostic" && exam) {'), s.indexOf('} else if (p.topic'));
  assert(/topicCandidates\(/.test(diag) && /pickDiagnostic\(/.test(diag) && !/pickUnits|topicUnits|setVersions/.test(diag), 'the diagnostic must take single questions only');
  assert(/const \{ questions, passages \} = await loadPracticeContent\(supabase, questionIds, language, setVersions\);/.test(s) && /passages=\{passages\}/.test(s), 'the session does not pass the set versions / passages');
  // ROUTE-JS-BUDGET (owner 29 Dec): the width is inline (no xl max-width class in the root stylesheet; Tailwind scans comments too) — the same switch at 1280 px
  assert(/style=\{hasSet \? PRACTICE_SET_CONTAINER_STYLE : undefined\}/.test(s), 'the session does not widen for the passage column');
  const lay = read('lib/practice/set-layout.ts');
  assert(lay.includes('maxWidth: "max(48rem, min(72rem, calc((100vw - 1279.98px) * 100000)))"'), 'the set width is not 48rem below 1280 px / 72rem from 1280 px');
  const width = (vw) => Math.max(768, Math.min(1152, (vw - 1279.98) * 100000));
  assert([[390, 768], [1024, 768], [1279, 768], [1280, 1152], [1366, 1152], [1920, 1152]].every(([vw, want]) => width(vw) === want), 'the inline width does not switch exactly at 1280 px');
  const m = code(mlSession);
  assert(/const questions = await loadPracticeQuestions\(supabase, ids, language\);/.test(m) && /const passages = await loadPracticePassages\(questions\);/.test(m) && /passages=\{passages\}/.test(m), 'the Memory Lock session does not pass the passages');
}

function checkDrill(payloadSrc, svc, runner) {
  const P = fromSource(REL.payload, payloadSrc);
  const planted = P.toPublicDrillQuestion({ vault_id: 'v', question_id: 'q', question_version_id: 'qv1', question_text: 't', options: [], passage: { kind: 'reading', title: null, text: 'planted' }, correct_option_key: 'A' });
  assert(!('passage' in planted) && !('correct_option_key' in planted), 'a stored payload brought a passage / key through the whitelist');
  const passages = new Map([['qv1', { kind: 'cloze', title: 'T', text: 'The passage.', extra: 'x' }]]);
  const out = P.withDrillPassages([planted, { ...planted, question_version_id: 'qv2' }], passages);
  assert(out[0].passage && out[0].passage.text === 'The passage.' && out[0].passage.kind === 'cloze' && !('extra' in out[0].passage), `the passage of the question's own version: ${JSON.stringify(out[0].passage)}`);
  assert(!out[1].passage, 'a question without a set got a passage');
  const s = code(svc);
  assert((s.match(/withDrillPassages\(withDrillImages\(stored, images\), passages\)/g) || []).length === 2 && (s.match(/loadPassagesOfVersions\(/g) || []).length >= 3, 'generate + resume do not both add the passage');
  assert(/\{currentQ\.passage && <PassageFold key=\{currentQ\.question_id\} passage=\{currentQ\.passage\} \/>\}/.test(runner), 'the drill runner does not fold the passage');
}

async function checkStopgapGone(mlSrc, card, section, detail, svc) {
  assert(!exists('lib/questions/passage-set-ids.server.ts'), 'the stopgap helper is still there');
  for (const [n, s] of [['card', card], ['section', section], ['detail', detail], ['service', svc], ['memory lock', mlSrc]]) assert(!/passageSet\b|passageSetQuestionIds|drillable/.test(s), `${n}: the stopgap is still wired`);
  const { loadMemoryLock } = fromSource(REL.ml, mlSrc);
  const due = '2026-12-20T00:00:00+05:30';
  const vault = [
    { question_id: 'single', topic_id: 't1', ml_state: 'learning', ml_due_at: due, ml_lapses: 1, questions: { time_sensitive: false } },
    { question_id: 'set-q', topic_id: 't1', ml_state: 'learning', ml_due_at: due, ml_lapses: 2, questions: { time_sensitive: false } },
  ];
  const rls = { from(table) { const b = { select() { return b; }, eq() { return b; }, in() { return b; }, limit() { return b; }, maybeSingle: async () => ({ data: null, error: null }), then(res, rej) { return Promise.resolve({ data: table === 'user_mistake_vault' ? vault : table === 'canonical_taxonomy_nodes' ? [{ id: 't1', name: 'Reading' }] : [], error: null }).then(res, rej); } }; return b; } };
  const ml = await loadMemoryLock(rls, 'user-1', new Date('2026-12-29T06:00:00Z'));
  const ids = ml.groups.flatMap((g) => g.items.map((i) => i.questionId)).sort();
  assert(ids.join() === 'set-q,single' && ml.dueTotal === 2, `Memory Lock must serve the set question again: ${ids.join()} / ${ml.dueTotal}`);
  const { MistakeCard } = fromSource(REL.card, card);
  const html = renderToStaticMarkup(h(MistakeCard, { mistake: { vaultId: 'v-1', questionId: 'q', questionText: 'Why?', topicName: 'Reading', subjectName: 'English', totalMistakesCount: 1, consecutiveCorrect: 0, lifecycleStatus: 'UNRESOLVED', lastMistakeAt: null, passage: { kind: 'reading', title: null, text: 'A passage.' } } }));
  assert(/href="\/mistakes\/drill\?vaultId=v-1"/.test(html) && /data-passage-fold/.test(html), 'the vault card: a set question must show "Drill" (and its folded passage)');
}

function checkLanding(stats) {
  const s = code(stats);
  assert(/question_versions!inner\(id, passage_version_id, passage_versions\(is_current, lifecycle_status, passages\(status\)\)\)/.test(s) && /&& onPublishedPassage\(q\.question_versions\)\)\.length;/.test(s), 'the count does not check the set question\'s passage');
  const fn = s.slice(s.indexOf('function onPublishedPassage'), s.indexOf('const hasImage'));
  assert(/if \(!v\.passage_version_id\) return true;/.test(fn) && /pv\.is_current && pv\.lifecycle_status === "PUBLISHED" && pa\?\.status === "published"/.test(fn), 'onPublishedPassage: not the 192 rule');
  assert(/\.is\("passage_version_id", null\),/.test(s), 'the landing samples are no longer set-free');
}

function checkMigration(mig, roll) {
  const bodies = (sql) => [...sql.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\([\s\S]*?\n\$function\$\n;?/g)].map((m) => ({ name: m[1], text: m[0] }));
  const M = bodies(mig), R = bodies(roll);
  const names = ['fn_check_practice_answer', 'fn_memory_lock_add', 'fn_memory_lock_answer', 'fn_generate_mistake_drill'];
  assert(JSON.stringify(M.map((b) => b.name)) === JSON.stringify(names) && JSON.stringify(R.map((b) => b.name)) === JSON.stringify(names), `bodies: ${M.map((b) => b.name)} / ${R.map((b) => b.name)}`);
  for (const n of names) {
    const a = M.find((b) => b.name === n).text.split('\n'), b = R.find((x) => x.name === n).text.split('\n');
    assert(a.length === b.length, `${n}: line count differs`);
    const diff = a.map((l, i) => [l, b[i]]).filter(([x, y]) => x !== y);
    assert(diff.length === 1, `${n}: ${diff.length} lines differ (want exactly 1)`);
    const [now, was] = diff[0];
    const arg = (was.match(/public\.fn_qf_version_is_servable\(([^)]+)\)/) || [])[1];
    assert(arg && now === was.replace(`public.fn_qf_version_is_servable(${arg})`, `(public.fn_qf_version_is_servable(${arg}) OR public.fn_qf_passage_member_servable(${arg}))`), `${n}: the change is not exactly "servable OR a published set's member"`);
  }
  const c = mig.replace(/--[^\n]*/g, '');
  assert(!/\b(GRANT|REVOKE|ALTER|DROP|INSERT|UPDATE|DELETE)\b/i.test(c.replace(/\$function\$[\s\S]*?\$function\$/g, '').replace(/DO \$(pre|proof)\$[\s\S]*?\$\1\$;/g, '')), 'the migration does more than replace the 4 bodies');
  assert((c.match(/^ SECURITY DEFINER$/gm) || []).length === 4 && !/CREATE FUNCTION/.test(c), 'a new or extra SECURITY DEFINER function');
  assert(/DO \$pre\$[\s\S]*PASSAGE_GROUPS_194_PREFLIGHT[\s\S]*\$pre\$;/.test(mig) && /DO \$proof\$[\s\S]*PASSAGE_GROUPS_194_PROOF[\s\S]*\$proof\$;/.test(mig), 'preflight / proof missing');
}

// ---------------------------------------------------------------------------------------------- run
let passed = 0, failed = 0;
const lines = [];
async function test(name, fn) {
  try { const d = await fn(); passed++; lines.push(`  PASS  ${name}${d ? ` — ${d}` : ''}`); } catch (e) { failed++; lines.push(`  FAIL  ${name}\n        ${e && e.message ? e.message : e}`); }
}
async function caught(fn) { try { await fn(); return false; } catch { return true; } }
const swap = (src, a, b) => { assert(src.split(a).length === 2, `control anchor not found once: ${a.slice(0, 70)}`); return src.replace(a, b); };

(async () => {
  await test('PB-1 pickUnits: a set whole, in order, counted as n, never cut (never in a session too small); never-seen first', () => checkPick(SRC.engine));
  await test('PB-2 pool (Q4): a set offered when any question is in the topic; unpublished / reserved / incomplete sets never; counts = singles + n; a failed read serves no set', () => checkPool(SRC.server));
  await test('PB-3 the diagnostic is set-free', () => checkDiagnostic(SRC.server));
  await test('PB-4 payload: opaque group, text once, no ids, no toggle on a set question, the picked version; a broken set dropped whole; unpublished passage never shown', () => checkPayload(SRC.server));
  await test('PB-5 loadPracticePassages: by the question\'s own group, only on a published passage', () => checkPassages(SRC.server));
  await test('PB-6 runner: practice → column ≥1280 + passage first + set strip; Memory Lock → folded; single → none', () => checkRunner(SRC.runner));
  await test('PB-7 wiring: topic = topicUnits + pickUnits + set versions; diagnostic = singles; Memory Lock passes passages', () => checkWiring(SRC.session, SRC.mlSession));
  await test('PB-8 drill: passage of the own version after the whitelist (never from a stored payload); generate + resume; folded in the runner', () => checkDrill(SRC.payload, SRC.svc, SRC.drillRunner));
  await test('PB-9 the stopgap is gone: Memory Lock serves a set question; the card shows "Drill"; no helper / flag left', () => checkStopgapGone(SRC.ml, SRC.card, SRC.section, SRC.detail, SRC.svc));
  await test('PB-10 landing: set questions counted only on a published passage; samples set-free', () => checkLanding(SRC.stats));
  await test('PB-11 migration 194: exactly one condition widened per body; nothing else; no new SECURITY DEFINER', () => checkMigration(SRC.mig, SRC.roll));

  const controls = [
    ['a set cut to fill the room', () => checkPick(swap(SRC.engine, '    if (out.length + ids.length > Math.max(0, n)) continue; // never cut: skip a unit that does not fit\n', ''))],
    ['a question served twice', () => checkPick(swap(SRC.engine, '    if (ids.some((id) => taken.has(id))) continue; // a question is never served twice in one set\n', '').replace("const usable = units.filter((u) => u.questionIds.length > 0);", "const usable = [...units, ...units].filter((u) => u.questionIds.length > 0);"))],
    ['a set offered only when ALL its questions are in the topic', () => checkPool(swap(SRC.server, 'const sets = pool.sets.filter((s) => s.topicIds.has(topicId));', 'const sets = pool.sets.filter((s) => s.topicIds.size === 1 && s.topicIds.has(topicId));'))],
    ['an unpublished passage offered', () => checkPool(swap(SRC.server, '    if (!pv || !pv.is_current || pv.lifecycle_status !== "PUBLISHED" || one(pv.passages)?.status !== "published") continue;\n', '    if (!pv) continue;\n'))],
    ['a reserved member does not drop its set', () => checkPool(swap(SRC.server, ' && !reserved.has(m.question_id);', ';'))],
    ['an incomplete set offered', () => checkPool(swap(SRC.server, 'if (ok.length !== pv.question_count || positions.size !== ok.length || questionIds.size !== ok.length) continue;', 'if (positions.size !== ok.length) continue;'))],
    ['a set member served as a single', () => checkPool(swap(SRC.server, '    if (keys.length > 0) {\n      keys.forEach((k) => setKeys.add(k));\n      continue;\n    }', '    keys.forEach((k) => setKeys.add(k));'))],
    ['a set counted once instead of n', () => checkPool(swap(SRC.server, 'counts.set(t, (counts.get(t) ?? 0) + s.questionIds.length)', 'counts.set(t, (counts.get(t) ?? 0) + 1)'))],
    ['a failed set read throws (the practice page fails instead of serving singles)', () => checkPool(swap(SRC.server, '      reportWriteFailure({ fn: "PracticeSetPool", table: "question_versions", op: "select", code: (error as { code?: string }).code ?? "READ_FAILED" });\n      return null;', '      throw new Error("set read failed");'))],
    ['sets in the diagnostic', () => checkDiagnostic(swap(SRC.server, '  const by = (await practicePool(supabase, topicIds, scope)).singles;', '  const pool = await practicePool(supabase, topicIds, scope);\n  const by = new Map(pool.singles);\n  for (const s of pool.sets) for (const t of s.topicIds) by.set(t, [...(by.get(t) ?? []), ...s.questionIds]);'))],
    ['a set question keeps its language toggle', () => checkPayload(swap(SRC.server, 'return { primary, alternates: primary.passageVersionId ? [] : alternates };', 'return { primary, alternates };'))],
    ['the set version pin ignored', () => checkPayload(swap(SRC.server, 'const versions = pin ? all.filter((v) => v.passageVersionId === pin) : all;', 'const versions = all;'))],
    ['a broken set served cut', () => checkPayload(swap(SRC.server, '    chosen = chosen.filter((c) => !c.primary.passageVersionId || present.get(c.primary.passageVersionId) === c.primary.questionCount);\n', ''))],
    ['an unpublished passage shown', () => checkPayload(swap(SRC.server, '      if (primary.passageVersionId && !primary.passageServable) return null; // a set question only on its published passage\n', ''))],
    ['the passage version id in the payload', () => checkPayload(swap(SRC.server, 'passage: refs[i] })),', 'passage: refs[i], pv: c.primary.passageVersionId })),'))],
    ['Memory Lock shows a passage that is no longer published', () => checkPassages(swap(SRC.server, 'if (!group || out[group] || !pv || !pv.is_current || pv.lifecycle_status !== "PUBLISHED" || one(pv.passages)?.status !== "published") continue;', 'if (!group || out[group] || !pv) continue;'))],
    ['practice folds the passage (no column)', () => checkRunner(swap(SRC.runner, 'const setView = Boolean(passage && q.passage && !props.memoryLock);', 'const setView = false;'))],
    ['Memory Lock shows the passage open', () => checkRunner(swap(SRC.runner, '{props.memoryLock && passage && <PassageFold passage={passage} />}', '{props.memoryLock && passage && <PassageBlock passage={passage} range="1" variant="inline" />}'))],
    ['the diagnostic takes sets', () => checkWiring(swap(SRC.session, 'questionIds = pickDiagnostic(', 'void pickUnits; questionIds = pickDiagnostic('), SRC.mlSession)],
    ['topic practice back to pickSet', () => checkWiring(swap(SRC.session, 'questionIds = pickUnits(pool.units, n);', 'questionIds = pickSet([], n);'), SRC.mlSession)],
    ['the drill passage taken from the stored payload', () => checkDrill(swap(SRC.payload, '  if (q.corrected === true) out.corrected = true;\n', '  if (q.corrected === true) out.corrected = true;\n  if (q.passage) (out as Record<string, unknown>).passage = q.passage;\n'), SRC.svc, SRC.drillRunner)],
    ['resume without the passage', () => checkDrill(SRC.payload, swap(SRC.svc, '    const questions = withDrillPassages(withDrillImages(stored, images), passages); // PASSAGE-GROUPS P2b: folded passage\n    for (const q of questions)', '    const questions = withDrillImages(stored, images);\n    for (const q of questions)'), SRC.drillRunner)],
    ['the stopgap back in Memory Lock', () => checkStopgapGone(swap(SRC.ml, '  const items = rows ?? [];', '  const items = (rows ?? []).filter((r) => r.question_id !== "set-q"); // passageSet'), SRC.card, SRC.section, SRC.detail, SRC.svc)],
    ['the count ignores the passage', () => checkLanding(swap(SRC.stats, ' && onPublishedPassage(q.question_versions)).length;', ').length;'))],
    ['the samples take sets', () => checkLanding(swap(SRC.stats, '        .is("passage_version_id", null), // PASSAGE-GROUPS P1 / P2b: the landing samples stay set-free (no passage on the landing)', '        .eq("language", "en"),'))],
    ['the migration widens to any published question', () => checkMigration(swap(SRC.mig, 'OR public.fn_qf_passage_member_servable(p_question_version_id)) THEN\n        RETURN jsonb_build_object(\'success\', false, \'code\', \'NOT_FOUND\');\n    END IF;\n    -- PAY-1 B2b (paths D / F, D2 + E1 = b): never the key of a question in the caller\'s own open attempt, nor of one\n    -- reserved for a PRO mock (whatever the paywall switch)\n    v_block := public.fn_answer_blocked(v_uid, v_qid);\n    IF v_block IS NOT NULL THEN\n        RETURN jsonb_build_object(\'success\', false, \'code\', v_block);\n    END IF;\n    -- SECURITY-HARDENING (167, owner answer 1)', 'OR true) THEN\n        RETURN jsonb_build_object(\'success\', false, \'code\', \'NOT_FOUND\');\n    END IF;\n    -- PAY-1 B2b (paths D / F, D2 + E1 = b): never the key of a question in the caller\'s own open attempt, nor of one\n    -- reserved for a PRO mock (whatever the paywall switch)\n    v_block := public.fn_answer_blocked(v_uid, v_qid);\n    IF v_block IS NOT NULL THEN\n        RETURN jsonb_build_object(\'success\', false, \'code\', v_block);\n    END IF;\n    -- SECURITY-HARDENING (167, owner answer 1)'), SRC.roll)],
    ['the migration adds a grant', () => checkMigration(SRC.mig + '\nGRANT EXECUTE ON FUNCTION public.fn_memory_lock_add(uuid) TO anon;\n', SRC.roll)],
  ];
  const missed = [];
  for (const [name, fn] of controls) if (!(await caught(fn))) missed.push(name);
  await test(`PB-N negative controls: each broken copy FAILS — ${controls.length - missed.length}/${controls.length} caught`, async () => {
    assert(missed.length === 0, `not caught: ${missed.join('; ')}`);
  });

  console.log('PASSAGE-GROUPS-P2B — owner 29 Dec 2026 (mockup "P2b · Practice")');
  for (const l of lines) console.log(l);
  console.log(`\nPASSAGE-GROUPS-P2B: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('SUITE ERROR', String(e && e.message ? e.message : e).split('\n')[0].slice(0, 300)); process.exit(1); });
