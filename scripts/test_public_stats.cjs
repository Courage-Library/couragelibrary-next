#!/usr/bin/env node
/**
 * PUBLIC-STATS (LANDING-2, owner exception D2 + D3, 2026-11-25) — offline gate for lib/landing/public-stats.server.ts,
 * the ONLY landing-path user of the service role.
 *   S-1 `import "server-only"` first; no client ("use client") file imports it; it is the only file on the landing /
 *       header / footer path (app/(landing), components/landing-*, components/nav, components/footer, lib/landing,
 *       lib/nav, content/landing-page) that uses the service-role client
 *   S-2 explicit columns only: every .select() / .rpc() is one of the allow-listed literals (no "*", no extra column)
 *   S-3 tables: only questions, question_versions (+ options / answers embeds), canonical_taxonomy_nodes,
 *       mock_questions (+ mock_tests embed); RPCs fn_reserved_question_ids, fn_servable_node_lessons; never a user /
 *       profile / attempt / practice-answer / session table
 *   S-4 the REAL module (transpiled; fake admin client that honours the module's filters): the count = published +
 *       current PUBLISHED version − PRO-reserved − QA-fixture topics; a full read page → null; a read error → null
 *   S-5 samples: of a curated list only the valid ones come back, in config order — PRO-reserved, in a live mock,
 *       image, invalid key, no explanation, topic without a lesson, draft, fixture topic are all dropped; a question in
 *       an ARCHIVED / dynamic / per-user mock stays; a read error → [] (section hidden)
 *   S-6 negative controls: each broken variant is caught
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const MOD = 'lib/landing/public-stats.server.ts';
const SRC = read(MOD);
let passed = 0;
let failed = 0;
const results = [];
async function test(name, fn) {
  try { const info = await fn(); passed++; results.push(`  PASS  ${name}${info ? ' — ' + info : ''}`); } catch (e) { failed++; results.push(`  FAIL  ${name}\n        ${String(e && e.message).slice(0, 700)}`); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

// ---------------------------------------------------------------- S-1
function walk(dir) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'node_modules' ? [] : walk(path.join(dir, e.name))) : /\.(ts|tsx)$/.test(e.name) ? [path.join(dir, e.name).replace(/\\/g, '/')] : []));
}
const LANDING_PATH = ['app/(landing)', 'components/landing-v1', 'components/landing-v2', 'components/nav', 'components/footer', 'lib/landing', 'lib/nav', 'content/landing-page'];
function checkIsolation(src = SRC, files = null) {
  assert(/^import "server-only";\n/.test(src), 'the module must start with import "server-only"');
  const all = files || Object.fromEntries(['app', 'components', 'lib', 'content'].flatMap(walk).map((f) => [f, read(f)]));
  const bad = [];
  for (const [f, s] of Object.entries(all)) {
    const code = strip(s);
    if (/^\s*["']use client["']/.test(s) && /public-stats\.server/.test(code)) bad.push(`${f}: a client file imports the module`);
    if (f !== MOD && LANDING_PATH.some((p) => f.startsWith(p + '/')) && /createAdminServerSupabaseClient|service_role|SERVICE_ROLE/.test(code)) bad.push(`${f}: service role on the landing path`);
  }
  assert(bad.length === 0, bad.join(' | '));
  return `server-only; no client import; the only service-role user on ${LANDING_PATH.length} landing-path folders`;
}

// ---------------------------------------------------------------- S-2 / S-3
const ALLOWED_SELECTS = new Set([
  'id',
  // PASSAGE-GROUPS P2b (owner OK by name, #175): the count reads the passage status columns only (no text, no user data)
  'id, canonical_topic_id, question_versions!inner(id, passage_version_id, passage_versions(is_current, lifecycle_status, passages(status)))',
  'id, question_id, language, question_text, question_image_url, question_options(option_key, option_text, option_image_url, order_index), question_answers(correct_option_key, explanation_md), questions!inner(status, canonical_topic_id)',
  'id, question_id',
  'question_version_id, mock_tests!inner(status, is_dynamic, created_for_user_id)',
  'id, name, slug, hierarchy_path, parent_id, is_active, is_internal',
]);
// TEST-CONTENT-155: + learning_documents (select "id" only: which servable lessons are test content)
const ALLOWED_TABLES = new Set(['questions', 'question_versions', 'canonical_taxonomy_nodes', 'mock_questions', 'learning_documents']);
const ALLOWED_RPCS = new Set(['fn_reserved_question_ids', 'fn_servable_node_lessons']);
const FORBIDDEN = /user_|profiles|attempt|practice_answers|sessions|auth\.|wallet|payment|order/i;
function checkColumns(src = SRC) {
  const code = strip(src);
  const bad = [];
  const selects = [...code.matchAll(/\.select\(\s*("[^"]*"|`[^`]*`|'[^']*'|[^)]*)/g)].map((m) => m[1].trim());
  assert(selects.length >= 6, `only ${selects.length} selects found (vacuous)`);
  for (const s of selects) {
    if (!/^["'`]/.test(s)) { bad.push(`select(${s.slice(0, 30)}): not a literal`); continue; }
    const lit = s.slice(1, -1);
    if (/\*/.test(lit)) bad.push(`select("${lit.slice(0, 40)}"): "*"`);
    else if (!ALLOWED_SELECTS.has(lit)) bad.push(`select("${lit.slice(0, 60)}"): not an allowed column list`);
  }
  for (const m of code.matchAll(/\.from\(\s*["']([^"']+)["']/g)) if (!ALLOWED_TABLES.has(m[1])) bad.push(`from("${m[1]}"): not an allowed table`);
  for (const m of code.matchAll(/\.rpc\(\s*["']([^"']+)["']/g)) if (!ALLOWED_RPCS.has(m[1])) bad.push(`rpc("${m[1]}"): not an allowed function`);
  for (const m of code.matchAll(/\.(?:from|rpc)\(\s*["']([^"']+)["']/g)) if (FORBIDDEN.test(m[1])) bad.push(`${m[1]}: user / attempt / payment data`);
  assert(bad.length === 0, bad.join(' | '));
  return `${selects.length} selects, all allow-listed; tables ${[...ALLOWED_TABLES].length} + RPCs ${[...ALLOWED_RPCS].length} only`;
}

// ---------------------------------------------------------------- S-4 / S-5 behaviour (the real module, fake client)
const QA = 'qa-fixture-run-';
function world() {
  // topics
  const topics = [
    { id: 't-num', name: 'Number System', slug: 'number-system', hierarchy_path: 'quantitative-aptitude.number-system', parent_id: null, is_active: true, is_internal: false },
    { id: 't-nolesson', name: 'Syllogism', slug: 'syllogism', hierarchy_path: 'general-intelligence-and-reasoning.syllogism', parent_id: null, is_active: true, is_internal: false },
    { id: 't-fix', name: 'QA', slug: QA + 'x-1', hierarchy_path: 'qa.fixture', parent_id: null, is_active: true, is_internal: false },
    // TEST-CONTENT-155: its only servable lesson is test content → no "topic has a lesson", so no sample
    { id: 't-test', name: 'Test Topic', slug: 'test-topic', hierarchy_path: 'quantitative-aptitude.test-topic', parent_id: null, is_active: true, is_internal: false },
  ];
  const q = (id, topic, status = 'published') => ({ id, canonical_topic_id: topic, status });
  const questions = [q('q-good', 't-num'), q('q-good2', 't-num'), q('q-res', 't-num'), q('q-mock', 't-num'), q('q-arch', 't-num'), q('q-img', 't-num'), q('q-key', 't-num'), q('q-noexp', 't-num'), q('q-nolesson', 't-nolesson'), q('q-fix', 't-fix'), q('q-draft', 't-num', 'draft'), q('q-testlesson', 't-test')];
  // IMPORTER-POLISH-B: a published, valid question with the time-sensitive mark — never counted, never a sample
  questions.push({ ...q('q-time', 't-num'), time_sensitive: true });
  // PASSAGE-GROUPS P1: a published, valid question of a passage set — never counted, never a sample (sets are served in P2)
  questions.push(q('q-set', 't-num'));
  // PASSAGE-GROUPS P2b: a question of a published set is counted; one of a draft set is not
  questions.push(q('q-set-pub', 't-num'), q('q-set-draft', 't-num'));
  const opts = (vid, extra = {}) => ['A', 'B', 'C', 'D'].map((k, i) => ({ option_key: k, option_text: `opt ${k}`, option_image_url: null, order_index: i, ...(extra[k] || {}) }));
  const v = (qid, over = {}) => ({ id: 'v-' + qid, question_id: qid, language: 'en', question_text: `Question ${qid}?`, question_image_url: null, is_current: true, lifecycle_status: 'PUBLISHED',
    question_options: opts('v-' + qid), question_answers: [{ correct_option_key: 'C', explanation_md: 'Because the long explanation says so, clearly.' }], ...over });
  const versions = [v('q-good'), v('q-good2'), v('q-res'), v('q-mock'), v('q-arch'), v('q-img', { question_image_url: 'https://x/img.png' }), v('q-key', { question_answers: [{ correct_option_key: 'E', explanation_md: 'Because the long explanation says so, clearly.' }] }),
    v('q-noexp', { question_answers: [{ correct_option_key: 'B', explanation_md: 'short' }] }), v('q-nolesson'), v('q-fix'), v('q-draft'), v('q-testlesson'), v('q-time'), v('q-set', { passage_version_id: 'pv-1' }), v('q-set-pub', { passage_version_id: 'pv-pub' }), v('q-set-draft', { passage_version_id: 'pv-draft' })];
  // PASSAGE-GROUPS P2b: the passage of a set (pv-1 has no passage row: never counted)
  const passageVersions = { 'pv-pub': { is_current: true, lifecycle_status: 'PUBLISHED', passages: { status: 'published' } }, 'pv-draft': { is_current: true, lifecycle_status: 'DRAFT', passages: { status: 'draft' } } };
  const mockUse = [
    { question_version_id: 'v-q-mock', mock_tests: { status: 'published', is_dynamic: false, created_for_user_id: null } },
    { question_version_id: 'v-q-arch', mock_tests: { status: 'archived', is_dynamic: false, created_for_user_id: null } },
    { question_version_id: 'v-q-good2', mock_tests: { status: 'published', is_dynamic: true, created_for_user_id: 'u1' } },
  ];
  const servable = [{ node_id: 't-num', document_id: 'd-num' }, { node_id: 't-fix', document_id: 'd-fix' }, { node_id: 't-test', document_id: 'd-test' }];
  const docs = [{ id: 'd-num', is_test_content: false }, { id: 'd-fix', is_test_content: false }, { id: 'd-test', is_test_content: true }];
  return { topics, questions, versions, mockUse, reserved: ['q-res'], servable, docs, passageVersions };
}
/** a chainable fake that applies the module's own filters to the world rows */
function fakeAdmin(w, fail = null) {
  const qOf = (qid) => w.questions.find((x) => x.id === qid);
  const builder = (table) => {
    const f = { eq: [], in: [], like: [], is: [] };
    let limit = Infinity;
    let range = null; // COVERAGE-MAPPINGS-PAGING: .range(from, to) serves only that slice (like PostgREST)
    const b = {
      select: () => b,
      eq: (k, val) => (f.eq.push([k, val]), b),
      in: (k, vals) => (f.in.push([k, vals]), b),
      like: (k, pat) => (f.like.push([k, pat]), b),
      is: (k, val) => (f.is.push([k, val]), b),
      limit: (n) => ((limit = n), b),
      order: () => b,
      range: (from, to) => ((range = [from, to]), b),
      then: (res, rej) => Promise.resolve(run()).then(res, rej),
    };
    const run = () => {
      if (fail === table) return { data: null, error: { message: 'timeout' } };
      let rows;
      if (table === 'canonical_taxonomy_nodes') rows = w.topics.map((t) => ({ ...t }));
      else if (table === 'questions') rows = w.questions.map((x) => ({ time_sensitive: false, ...x, question_versions: w.versions.filter((v) => v.question_id === x.id && v.is_current && v.lifecycle_status === 'PUBLISHED').map((v) => ({ id: v.id, is_current: v.is_current, lifecycle_status: v.lifecycle_status, passage_version_id: v.passage_version_id ?? null, passage_versions: (w.passageVersions || {})[v.passage_version_id] ?? null })) }));
      else if (table === 'question_versions') rows = w.versions.map((v) => ({ ...v, questions: { status: qOf(v.question_id).status, canonical_topic_id: qOf(v.question_id).canonical_topic_id, time_sensitive: qOf(v.question_id).time_sensitive ?? false } }));
      else if (table === 'mock_questions') rows = w.mockUse.map((u) => ({ ...u }));
      else if (table === 'learning_documents') rows = w.docs.map((d) => ({ ...d }));
      else rows = [];
      const get = (r, k) => k.split('.').reduce((o, p) => (o == null ? o : Array.isArray(o) ? o.map((x) => x[p]) : o[p]), r);
      for (const [k, val] of f.eq) rows = rows.filter((r) => { const g = get(r, k); return Array.isArray(g) ? g.includes(val) : g === val; });
      // PASSAGE-GROUPS P1: .is() on the inner embed keeps only matching versions (a question with none left drops out)
      for (const [k, val] of f.is) {
        if (table === 'questions' && k.startsWith('question_versions.')) rows = rows.map((r) => ({ ...r, question_versions: r.question_versions.filter((x) => (x[k.slice(18)] ?? null) === val) }));
        else rows = rows.filter((r) => (get(r, k) ?? null) === val);
      }
      if (table === 'questions') rows = rows.filter((r) => r.question_versions.length > 0);
      for (const [k, vals] of f.in) rows = rows.filter((r) => vals.includes(get(r, k)));
      for (const [k, pat] of f.like) rows = rows.filter((r) => String(get(r, k)).startsWith(pat.replace(/%$/, '')));
      return { data: range ? rows.slice(range[0], range[1] + 1) : rows.slice(0, limit), error: null };
    };
    return b;
  };
  return {
    from: (t) => builder(t),
    rpc: (fn) => Promise.resolve(fail === fn ? { data: null, error: { message: 'boom' } } : fn === 'fn_reserved_question_ids' ? { data: w.reserved, error: null } : fn === 'fn_servable_node_lessons' ? { data: w.servable, error: null } : { data: null, error: { message: 'unknown rpc' } }),
  };
}
function loadModule(src, admin, ids) {
  const filename = path.join(ROOT, MOD);
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const stubs = {
    'server-only': {},
    'next/cache': { unstable_cache: (fn) => () => fn() }, // pass-through: the gate tests the reads, not Next's cache
    '@/lib/supabase/server': { createAdminServerSupabaseClient: () => admin },
    '@/lib/supabase/page-all': loadTs('lib/supabase/page-all.ts'), // COVERAGE-MAPPINGS-PAGING: the count pages
    '@/lib/data/read-error': loadTs('lib/data/read-error.ts'),
    '@/lib/questions/answer-key': loadTs('lib/questions/answer-key.ts'),
    '@/lib/qa/fixtures': loadTs('lib/qa/fixtures.ts'),
    '@/lib/learn/paths': loadTs('lib/learn/paths.ts'),
    '@/content/landing-page/sample-questions': { LANDING_SAMPLE_QUESTION_IDS: ids },
  };
  m.require = (id) => { if (!(id in stubs)) throw new Error(`unexpected import ${id}`); return stubs[id]; };
  m._compile(out, filename);
  return m.exports;
}
function loadTs(rel) {
  const filename = path.join(ROOT, rel);
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(ts.transpileModule(read(rel), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, filename);
  return m.exports;
}
async function checkCount(src = SRC) {
  const w = world();
  const M = loadModule(src, fakeAdmin(w), []);
  const n = await M.loadServableQuestionCount();
  // published + current PUBLISHED: 11 (q-draft out) − reserved q-res − fixture q-fix = 9, + q-set-pub (P2b: a published
  // set's question) = 10. The count never uses lessons: q-testlesson (a topic whose only lesson is test content) IS counted
  // (TEST-CONTENT-155: the landing 104 is unaffected)
  assert(n === 10, `servable count ${n} (want 10: published, current PUBLISHED, not time-sensitive, a set question only on a published passage, minus PRO-reserved and QA-fixture; lessons not used)`);
  // PASSAGE-GROUPS P2b (owner condition C): the draft set is NOT counted — the same world with that set published counts it
  const pub = world();
  pub.passageVersions['pv-draft'] = { is_current: true, lifecycle_status: 'PUBLISHED', passages: { status: 'published' } };
  const nPub = await loadModule(src, fakeAdmin(pub), []).loadServableQuestionCount();
  assert(nPub === n + 1, `the draft set is counted (draft world ${n}, the same set published ${nPub}: want ${n} and ${n + 1})`);
  const bound = world();
  for (let i = 0; i < 5000; i++) { bound.questions.push({ id: 'bulk' + i, canonical_topic_id: 't-num', status: 'published' }); bound.versions.push({ id: 'vb' + i, question_id: 'bulk' + i, is_current: true, lifecycle_status: 'PUBLISHED' }); }
  assert((await loadModule(src, fakeAdmin(bound), []).loadServableQuestionCount()) === null, 'a full read page must give null (never a possibly cut number)');
  for (const fail of ['questions', 'fn_reserved_question_ids', 'canonical_taxonomy_nodes']) assert((await loadModule(src, fakeAdmin(world(), fail), []).loadServableQuestionCount()) === null, `a failed ${fail} read must give null`);
  return 'count 10 = published current − reserved − fixture + a published set\'s question (the draft set not counted; lessons not used); full page → null; read errors → null';
}
async function checkSamples(src = SRC) {
  const ids = ['q-res', 'q-good', 'q-mock', 'q-arch', 'q-img', 'q-key', 'q-noexp', 'q-nolesson', 'q-fix', 'q-draft', 'q-testlesson', 'q-time', 'q-set', 'q-good2'];
  const out = await loadModule(src, fakeAdmin(world()), ids).loadSampleQuestions();
  const got = out.map((x) => x.id).join(',');
  assert(got === 'q-good,q-arch,q-good2', `samples ${got} (want q-good,q-arch,q-good2 — reserved, live mock, image, key, explanation, lesson, fixture, draft, test-content-only lesson dropped)`);
  const s = out[0];
  assert(s.correct === 'C' && s.options.length === 4 && s.topic.learnHref === '/learn/quantitative-aptitude/number-system' && s.subject === 'quantitative-aptitude' && s.explanation.length >= 20, `sample shape ${JSON.stringify(s).slice(0, 160)}`);
  assert(Object.keys(s).sort().join() === 'correct,explanation,id,options,subject,text,topic', `the sample carries other fields: ${Object.keys(s)}`);
  for (const fail of ['question_versions', 'mock_questions', 'fn_servable_node_lessons', 'learning_documents']) assert((await loadModule(src, fakeAdmin(world(), fail), ids).loadSampleQuestions()).length === 0, `a failed ${fail} read must give [] (section hidden)`);
  assert((await loadModule(src, fakeAdmin(world()), []).loadSampleQuestions()).length === 0, 'no curated ids → []');
  return '13 curated → 3 valid in order (test-content-only lesson dropped) (archived / dynamic mock allowed); exact fields; read errors → []';
}

(async () => {
  await test('S-1 server-only; no client import; the only service-role user on the landing path', () => checkIsolation());
  await test('S-2/S-3 explicit allow-listed columns; allowed tables + RPCs only; no user / attempt data', () => checkColumns());
  await test('S-4 the real module: servable count (published, current, not reserved, not fixture); bound + errors → null', () => checkCount());
  await test('S-5 curated samples: only valid ids, never PRO-reserved or in a live mock; read errors → []', () => checkSamples());
  await test('S-6 negative controls: each broken variant is caught', async () => {
    const mut = (s, a, b) => { assert(s.includes(a), `anchor missing: ${a.slice(0, 60)}`); return s.replace(a, b); };
    const files = Object.fromEntries(['app', 'components', 'lib', 'content'].flatMap(walk).map((f) => [f, read(f)]));
    const cases = [
      ['an extra column', () => checkColumns(mut(SRC, '"id, question_id"', '"id, question_id, created_by"'))],
      ['select("*")', () => checkColumns(mut(SRC, 'select("id").like(', 'select("*").like('))],
      ['a user table', () => checkColumns(mut(SRC, 'admin.from("mock_questions")', 'admin.from("user_mistake_vault")'))],
      ['server-only dropped', () => checkIsolation(mut(SRC, 'import "server-only";\n', ''))],
      ['a client file imports it', () => checkIsolation(SRC, { ...files, 'components/landing-v1/try-question.tsx': '"use client";\nimport { loadSampleQuestions } from "@/lib/landing/public-stats.server";' })],
      ['service role elsewhere on the landing path', () => checkIsolation(SRC, { ...files, 'lib/landing/other.ts': 'import { createAdminServerSupabaseClient } from "@/lib/supabase/server";' })],
      ['reserved not excluded from the count', () => checkCount(mut(SRC, '.filter((q) => !reserved.has(q.id) && ', '.filter((q) => '))],
      ['fixtures not excluded from the count', () => checkCount(mut(SRC, ' && !(q.canonical_topic_id && fixtures.has(q.canonical_topic_id))', ''))],
      ['a time-sensitive question counted', () => checkCount(mut(SRC, '        .eq("time_sensitive", false) // IMPORTER-POLISH-B\n', ''))],
      ['a time-sensitive sample shown', () => checkSamples(mut(SRC, '.eq("questions.time_sensitive", false)', ''))],
      // PASSAGE-GROUPS P2b (owner OK by name, #175)
      ['a set question on an unpublished passage counted', () => checkCount(mut(SRC, '&& onPublishedPassage(q.question_versions)).length;', ').length;'))],
      ['a passage-set sample shown', () => checkSamples(mut(SRC, '\n        .is("passage_version_id", null), // PASSAGE-GROUPS P1 / P2b: the landing samples stay set-free (no passage on the landing)', ','))],
      ['no read bound on the count', () => checkCount(mut(SRC, '  if ((rows ?? []).length >= QUESTION_LIMIT) throw new Error("public stats: question count above the read bound");\n', ''))],
      ['a PRO-reserved sample shown', () => checkSamples(mut(SRC, 'if (!v || reserved.has(id) || inMock.has(id)) continue;', 'if (!v || inMock.has(id)) continue;'))],
      ['a sample used in a live mock shown', () => checkSamples(mut(SRC, 'if (!v || reserved.has(id) || inMock.has(id)) continue;', 'if (!v || reserved.has(id)) continue;'))],
      ['archived mocks also block (too strict → wrong list)', () => checkSamples(mut(SRC, 'm.status !== "archived" && ', ''))],
      ['no lesson check', () => checkSamples(mut(SRC, ' || !lessonNodes.has(topic.id)', ''))],
      ['test-content lessons count as "has a lesson"', () => checkSamples(mut(SRC, 'servableRows.filter((r) => !testDocs.has(r.document_id)).map(', 'servableRows.map('))],
      ['test-content table not allow-listed elsewhere', () => checkColumns(mut(SRC, 'admin.from("learning_documents").select("id")', 'admin.from("learning_documents").select("id, body")'))],
      ['no key validation', () => checkSamples(mut(SRC, 'const correct = validAnswerKey(v.question_answers, options);', 'const correct = (Array.isArray(v.question_answers) ? v.question_answers[0] : v.question_answers)?.correct_option_key ?? null;'))],
      ['a read error shown as an empty count', () => checkCount(mut(SRC, '  return cachedCount().catch(() => null);', '  return cachedCount().catch(() => 0);'))],
    ];
    const missed = [];
    for (const [name, fn] of cases) {
      let caught = false;
      try { await fn(); } catch (e) { if (/anchor missing/.test(String(e.message))) { missed.push(`${name}: ${e.message}`); continue; } caught = true; }
      if (!caught) missed.push(name);
    }
    assert(missed.length === 0, `not caught: ${missed.join(' | ')}`);
    return `${cases.length}/${cases.length} broken variants caught`;
  });
  console.log('PUBLIC-STATS (LANDING-2 service-role exception)');
  for (const r of results) console.log(r);
  console.log(`\nPUBLIC-STATS: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
