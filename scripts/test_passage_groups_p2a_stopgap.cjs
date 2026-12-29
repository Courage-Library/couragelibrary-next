#!/usr/bin/env node
/**
 * PASSAGE-GROUPS-P2A-STOPGAP (owner 29 Dec 2026, until P2b) — offline gate.
 *
 * Since P2a a mock can hold a reading / cloze set. A wrong answer to a set question then reaches the Mistake Vault and,
 * through it, Memory Lock. Until P2b widens the answer check, neither Memory Lock nor the mistake drill can serve a set
 * question, so the stopgap:
 *   ST-1  passageSetQuestionIds (lib/questions/passage-set-ids.server.ts) returns exactly the given questions that belong
 *         to a set: ids only (select "question_id"), question_versions with a passage, in chunks of 200; no input → no
 *         read; a failed read → an empty set, never a throw (the screens behave as before)
 *   ST-2  it reads no text, no passage table, no version id (ids only)
 *   ST-3  Memory Lock (loadMemoryLock): a set question is never due — out of the queue, the due count, the session and
 *         the 7-day forecast; its progress stays in the meter (like a time-sensitive one)
 *   ST-4  the vault card shows no "Drill" for a set question; "Review solution" stays (the passage is readable there);
 *         a normal question keeps "Drill"; a time-sensitive one still has none
 *   ST-5  the detail page's drill launch is hidden for a set question (drillable={!mistake.passageSet}); shown otherwise
 *   ST-6  wiring: the vault list and detail read the flag from passageSetQuestionIds; the Memory Lock session reads its
 *         queue from loadMemoryLock (so the session follows ST-3)
 *   ST-N  negative controls: each stopgap removed or broken in an in-memory copy FAILS its check
 *
 * Offline: no network, no database (the service-role client is an in-memory fake). Run: node scripts/test_passage_groups_p2a_stopgap.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const assert = (c, m) => { if (!c) throw new Error(m); };

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

// ---------------------------------------------------------------------------------------------- in-memory fakes
/** the service-role fake: question_versions rows { question_id, passage_version_id }; records every call */
const FAKE = { rows: [], fail: false, calls: [] };
const adminClient = () => ({
  from(table) {
    const call = { table, select: null, in: null, not: null };
    FAKE.calls.push(call);
    const b = {
      select(cols) { call.select = cols; return b; },
      in(col, vals) { call.in = [col, vals]; return b; },
      not(col, op, val) { call.not = [col, op, val]; return b; },
      then(res, rej) {
        if (FAKE.fail) return Promise.resolve({ data: null, error: { code: 'XX000' } }).then(res, rej);
        const ids = new Set(call.in ? call.in[1] : []);
        const data = FAKE.rows.filter((r) => ids.has(r.question_id) && (!call.not || r[call.not[0]] != null)).map((r) => ({ question_id: r.question_id }));
        return Promise.resolve({ data, error: null }).then(res, rej);
      },
    };
    return b;
  },
  rpc: async () => ({ data: [], error: null }),
});
const STUBS = {
  'server-only': { exports: {} },
  '@/lib/supabase/server': { exports: { createAdminServerSupabaseClient: adminClient } },
  '@/lib/taxonomy/hidden-node-names.server': { exports: { nodesByIds: async () => new Map() } },
  '@/components/mistakes/mistake-bookmark-button': { exports: { MistakeBookmarkButton: () => null } },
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
  if (request.startsWith('@/')) return originalResolveFilename.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return originalResolveFilename.call(this, request, parent, isMain, options);
};
const transpileSource = (src, filename) => ts.transpileModule(src, {
  fileName: filename,
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const transpile = (module, filename) => module._compile(transpileSource(fs.readFileSync(filename, 'utf8'), filename), filename);
require.extensions['.ts'] = transpile;
require.extensions['.tsx'] = transpile;
globalThis.fetch = async () => { throw new Error('network disabled offline'); };
/** loads a module from (possibly mutated) source text, with its real dependencies */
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
  helper: 'lib/questions/passage-set-ids.server.ts',
  ml: 'lib/memory-lock/server.ts',
  card: 'components/mistakes/mistake-card.tsx',
  section: 'components/mistakes/mistake-learning-section.tsx',
  page: 'app/(site)/mistakes/[id]/page.tsx',
  svc: 'services/mistake.service.ts',
  session: 'app/(site)/memory-lock/session/page.tsx',
};
const SRC = Object.fromEntries(Object.entries(REL).map(([k, rel]) => [k, read(rel)]));

const A = '11111111-1111-4111-8111-000000000001'; // a single question
const B = '11111111-1111-4111-8111-000000000002'; // a set question
const C = '11111111-1111-4111-8111-000000000003'; // a time-sensitive question

// ---------------------------------------------------------------------------------------------- the checks
/** ST-1 / ST-2 on a helper source */
async function checkHelper(src) {
  const { passageSetQuestionIds } = fromSource(REL.helper, src);
  FAKE.calls = []; FAKE.fail = false;
  FAKE.rows = [{ question_id: A, passage_version_id: null }, { question_id: B, passage_version_id: 'pv-1' }];
  const got = await passageSetQuestionIds([A, B, C, B, '']);
  assert(got instanceof Set && got.size === 1 && got.has(B), `set ids: want exactly the set question, got ${JSON.stringify([...(got || [])])}`);
  const c0 = FAKE.calls[0];
  assert(FAKE.calls.length === 1 && c0.table === 'question_versions' && c0.in && c0.in[0] === 'question_id', `read: ${JSON.stringify(FAKE.calls)}`);
  assert(c0.not && c0.not[0] === 'passage_version_id' && c0.not[1] === 'is' && c0.not[2] === null, 'only versions that carry a passage');
  FAKE.calls = [];
  await passageSetQuestionIds([]);
  assert(FAKE.calls.length === 0, 'no input must mean no read');
  const many = Array.from({ length: 450 }, (_, i) => `q${i}`);
  FAKE.calls = [];
  await passageSetQuestionIds(many);
  assert(FAKE.calls.length === 3 && FAKE.calls.every((x) => x.in[1].length <= 200), `chunks of 200: ${FAKE.calls.map((x) => x.in[1].length)}`);
  FAKE.fail = true;
  const warn = console.warn; console.warn = () => {};
  let failed;
  try { failed = await passageSetQuestionIds([A, B]); } catch (e) { failed = e; } finally { console.warn = warn; FAKE.fail = false; }
  assert(failed instanceof Set && failed.size === 0, `a failed read must give an empty set, never a throw (got ${failed && failed.message ? failed.message : JSON.stringify(failed)})`);
}
function checkIdsOnly(src) {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
  const sels = [...code.matchAll(/\.select\(\s*["'`]([^"'`]*)["'`]/g)].map((m) => m[1]);
  assert(sels.length === 1 && sels[0] === 'question_id', `ids only: select(${JSON.stringify(sels)})`);
  assert(!/passage_versions|\.from\(["']passages["']\)|question_text|passage_text/.test(code), 'it reads text or a passage table');
}

/** ST-3 on a Memory Lock source: A (single), B (set), C (time-sensitive), all due yesterday */
async function checkMemoryLock(src) {
  const { loadMemoryLock } = fromSource(REL.ml, src);
  FAKE.fail = false;
  FAKE.rows = [{ question_id: B, passage_version_id: 'pv-1' }, { question_id: A, passage_version_id: null }];
  const due = '2026-12-20T00:00:00+05:30';
  const vault = [
    { question_id: A, topic_id: 't1', ml_state: 'learning', ml_due_at: due, ml_lapses: 1, questions: { time_sensitive: false } },
    { question_id: B, topic_id: 't1', ml_state: 'learning', ml_due_at: due, ml_lapses: 2, questions: { time_sensitive: false } },
    { question_id: C, topic_id: 't1', ml_state: 'learning', ml_due_at: due, ml_lapses: 3, questions: { time_sensitive: true } },
  ];
  const rls = {
    from(table) {
      const b = {
        select() { return b; }, eq() { return b; }, in() { return b; }, limit() { return b; },
        maybeSingle: async () => ({ data: null, error: null }),
        then(res, rej) {
          const data = table === 'user_mistake_vault' ? vault : table === 'canonical_taxonomy_nodes' ? [{ id: 't1', name: 'Reading comprehension' }] : [];
          return Promise.resolve({ data, error: null }).then(res, rej);
        },
      };
      return b;
    },
  };
  const ml = await loadMemoryLock(rls, 'user-1', new Date('2026-12-29T06:00:00Z'));
  const ids = ml.groups.flatMap((g) => g.items.map((i) => i.questionId));
  assert(ids.length === 1 && ids[0] === A, `due queue: want only the single question, got ${JSON.stringify(ids)}`);
  assert(ml.dueTotal === 1, `due count: want 1, got ${ml.dueTotal}`);
  const forecast = ml.upcoming.reduce((s, d) => s + d.count, 0);
  assert(forecast <= 1, `7-day forecast counts the set question (${forecast})`);
  assert(ml.meter.total === 3, `meter: the set question's progress stays (want 3 items, got ${ml.meter.total})`);
}

/** ST-4 on a card source */
function checkCard(src) {
  const { MistakeCard } = fromSource(REL.card, src);
  const base = { vaultId: 'v-1', questionId: A, questionText: 'The word "steady" most nearly means:', topicName: 'Vocabulary in context', subjectName: 'English', totalMistakesCount: 1, consecutiveCorrect: 0, lifecycleStatus: 'UNRESOLVED', lastMistakeAt: null };
  const render = (extra) => renderToStaticMarkup(h(MistakeCard, { mistake: { ...base, ...extra } }));
  const drill = (html) => /href="\/mistakes\/drill\?vaultId=v-1"/.test(html);
  const review = (html) => /href="\/mistakes\/v-1"/.test(html);
  const set = render({ passageSet: true, passage: { kind: 'reading', title: null, text: 'Through the summer the village waited for rain.' } });
  assert(!drill(set), 'a set question shows "Drill"');
  assert(review(set), 'a set question lost "Review solution" (its passage is read there)');
  assert(drill(render({})), 'a normal question lost "Drill"');
  assert(!drill(render({ timeSensitive: true })), 'a time-sensitive question shows "Drill"');
}

/** ST-5 on a learning-section source + the detail page source */
function checkSection(src, pageSrc) {
  const { MistakeLearningSection } = fromSource(REL.section, src);
  const launch = (props) => /Launch Remediation Drill/.test(renderToStaticMarkup(h(MistakeLearningSection, { vaultId: 'v-1', topicId: null, topicName: null, learningContent: null, ...props })));
  assert(launch({}), 'the drill launch is gone for a normal question');
  assert(launch({ drillable: true }), 'drillable=true hides the drill launch');
  assert(!launch({ drillable: false }), 'drillable=false still shows the drill launch');
  assert(/<MistakeLearningSection[\s\S]*?drillable=\{!mistake\.passageSet\}[\s\S]*?\/>/.test(pageSrc), 'the detail page does not pass drillable={!mistake.passageSet}');
}

/** ST-6 wiring */
function checkWiring(svc, session) {
  assert(/import \{ passageSetQuestionIds \} from "@\/lib\/questions\/passage-set-ids\.server";/.test(svc), 'mistake.service does not import the helper');
  assert(/const setRead = passageSetQuestionIds\(\(rawRows \?\? \[\]\)\.map\(\(r\) => r\.question_id\)\);/.test(svc) && /passageSet: setQuestions\.has\(r\.question_id\),/.test(svc), 'the vault list does not set passageSet from the helper');
  assert(/passageSet: \(await passageSetQuestionIds\(\[v\.question_id\]\)\)\.has\(v\.question_id\),/.test(svc), 'the vault detail does not set passageSet from the helper');
  assert(/const ml = await loadMemoryLock\(supabase, session\.user\.id\);/.test(session) && /ml\.groups\.flatMap/.test(session), 'the Memory Lock session does not take its queue from loadMemoryLock');
}

// ---------------------------------------------------------------------------------------------- run
let passed = 0, failed = 0;
const lines = [];
async function test(name, fn) {
  try { await fn(); passed++; lines.push(`  PASS  ${name}`); } catch (e) { failed++; lines.push(`  FAIL  ${name}\n        ${e && e.message ? e.message : e}`); }
}
/** a mutation must make `fn` throw */
async function caught(fn) { try { await fn(); return false; } catch { return true; } }
const swap = (src, a, b) => { assert(src.split(a).length === 2, `control anchor not found once: ${a.slice(0, 60)}`); return src.replace(a, b); };

(async () => {
  await test('ST-1 passageSetQuestionIds: exactly the set questions, ids only, chunks of 200, no input → no read, a failed read → empty set', () => checkHelper(SRC.helper));
  await test('ST-2 the helper reads ids only (no text, no passage table)', () => checkIdsOnly(SRC.helper));
  await test('ST-3 Memory Lock: a set question is never due (queue, count, session, forecast); its progress stays in the meter', () => checkMemoryLock(SRC.ml));
  await test('ST-4 vault card: no "Drill" for a set question, "Review solution" kept; normal keeps "Drill"; time-sensitive none', () => checkCard(SRC.card));
  await test('ST-5 detail page: the drill launch hidden for a set question (drillable={!mistake.passageSet})', () => checkSection(SRC.section, SRC.page));
  await test('ST-6 wiring: vault list + detail read the flag from the helper; the Memory Lock session uses loadMemoryLock', () => checkWiring(SRC.svc, SRC.session));

  const controls = [
    ['Memory Lock no longer filters set questions', () => checkMemoryLock(swap(SRC.ml, 'const items = all.filter((r) => !setIds.has(r.question_id));', 'const items = all;'))],
    ['the card shows "Drill" for a set question', () => checkCard(swap(SRC.card, '{!mistake.passageSet && (', '{(true) && ('))],
    ['the card also hides "Review solution"', () => checkCard(swap(SRC.card, 'href={`/mistakes/${mistake.vaultId}`}', 'href={mistake.passageSet ? undefined : `/mistakes/${mistake.vaultId}`}'))],
    ['the learning section ignores drillable', () => checkSection(swap(SRC.section, '{drillable && (', '{(true) && ('), SRC.page)],
    ['the detail page does not pass drillable', () => checkSection(SRC.section, swap(SRC.page, '\n          drillable={!mistake.passageSet}', ''))],
    ['the helper reads every version (no passage filter)', () => checkHelper(swap(SRC.helper, '.not("passage_version_id", "is", null)', ''))],
    ['the helper throws on a failed read', () => checkHelper(swap(SRC.helper, 'console.warn(`[passage-set-ids] read failed: ${error.code || "unknown"}`);\n      continue;', 'throw new Error("read failed");'))],
    ['the helper reads text', () => checkIdsOnly(swap(SRC.helper, '.select("question_id")', '.select("question_id, question_text")'))],
    ['the vault detail drops the flag', () => checkWiring(swap(SRC.svc, '      passageSet: (await passageSetQuestionIds([v.question_id])).has(v.question_id),\n', ''), SRC.session)],
  ];
  const missed = [];
  for (const [name, fn] of controls) if (!(await caught(fn))) missed.push(name);
  await test(`ST-N negative controls: each broken stopgap FAILS — ${controls.length - missed.length}/${controls.length} caught`, async () => {
    assert(missed.length === 0, `not caught: ${missed.join('; ')}`);
  });

  console.log('PASSAGE-GROUPS-P2A-STOPGAP — owner 29 Dec 2026 (until P2b)');
  for (const l of lines) console.log(l);
  console.log(`\nPASSAGE-GROUPS-P2A-STOPGAP: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('SUITE ERROR', String(e && e.message ? e.message : e).split('\n')[0].slice(0, 300)); process.exit(1); });
