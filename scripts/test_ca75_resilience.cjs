#!/usr/bin/env node
/**
 * CA75-RESILIENCE — offline gate for CA-7.5a (owner-approved spec, 28 Dec 2026). No network, no DB: the real modules
 * run against in-memory fakes. Replaces the live-writing CA-7.4 / 7.5 / 7.6 suites (moved to scripts/archive/ca7/).
 *
 *   R-01 retry classifier (lib/current-affairs/sync-retry.ts): every typed class → retry / no retry / abort; no message
 *        matching; backoff 2 s / 6 s ±20 %, 3 attempts, ≤ 10 s of waiting per run; Retry-After
 *   R-02 runner (syncBatch with the test-only seam; the REAL feed adapter and the REAL five gates):
 *        partial batch · duplicate re-run (0 new rows) · commit-then-timeout recovered without a second write ·
 *        auth / config → ABORTED at once, later items SKIPPED, 0 writes · gate reject 0 retries · gate DB read failure =
 *        FAILED (never a pass, never "duplicate") · dry run 0 writes · 429 · sleep budget · batch cap 5
 *   R-03 health (checkHealth + the route's reader): NOT_USED key is healthy (owner D6); switch only on "true"; a failed
 *        read is UNREACHABLE (never CONNECTED); no reader = NOT_CHECKED; no secret, host or key in the answer
 *   R-04 partial-insert clean-up (lib/current-affairs/import-cleanup.ts + importDraft): removes ONLY the article row
 *        created by the same failed call, only while DRAFT, untouched, unreviewed, unaudited; refuses on any doubt; no
 *        other row is ever addressed; importDraft checks every insert and cleans up through it alone
 *   R-05 static pins: the sync path cannot approve / compile / publish (imports, writes, status literals); importDraft
 *        runs the gates before its first write and writes DRAFT only; the test hook is gone; no module memory; the
 *        status route is permission-gated, no-store, counts only; the card has no button and only GETs
 *   R-06 negative controls: mutated copies of the modules must each FAIL the check they target
 *
 * Run: node scripts/test_ca75_resilience.cjs
 */
'use strict';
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
    const info = await fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 1200)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
function mut(src, from, to) {
  assert(src.includes(from), `mutation does not apply: ${from.slice(0, 90)}`);
  return src.split(from).join(to);
}
/** a check must FAIL on a mutated copy (negative control) */
async function mustFail(label, fn) {
  let threw = false;
  try {
    await fn();
  } catch {
    threw = true;
  }
  assert(threw, `negative control did not fail: ${label}`);
}

// ------------------------------------------------------------------ TS loader (alias @/, stubs, mutated sources)
let currentSupabase = null; // the fake client createAdminServerSupabaseClient returns
const BASE_STUBS = {
  '@/lib/supabase/server': { createAdminServerSupabaseClient: () => currentSupabase, createServerSupabaseClient: () => currentSupabase },
  'server-only': {},
};
function resolveTs(request, parentDir) {
  let p = request.startsWith('@/') ? path.join(ROOT, request.slice(2)) : path.resolve(parentDir, request);
  for (const cand of [p, `${p}.ts`, `${p}.tsx`, path.join(p, 'index.ts')]) if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
  return null;
}
const cache = new Map();
function loadTs(rel, { src, stubs = {} } = {}) {
  const filename = path.join(ROOT, rel);
  const key = src === undefined && Object.keys(stubs).length === 0 ? filename : null;
  if (key && cache.has(key)) return cache.get(key).exports;
  const code = src === undefined ? read(rel) : src;
  const out = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX }, fileName: filename }).outputText;
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  if (key) cache.set(key, m);
  m.require = (id) => {
    if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
    if (Object.prototype.hasOwnProperty.call(BASE_STUBS, id)) return BASE_STUBS[id];
    if (id.startsWith('@/') || id.startsWith('.')) {
      const file = resolveTs(id, path.dirname(filename));
      if (file && /\.tsx?$/.test(file)) return loadTs(path.relative(ROOT, file).replace(/\\/g, '/'));
    }
    return require(require.resolve(id, { paths: [path.dirname(filename), ROOT] }));
  };
  m._compile(out, filename);
  return m.exports;
}

// ------------------------------------------------------------------ fake Supabase query builder (records every call)
function fakeSupabase(handler) {
  const calls = [];
  const client = {
    calls,
    from(table) {
      const rec = { table, op: 'select', cols: null, opts: null, filters: [], payload: null, returning: null, single: false };
      const b = {
        select(cols, opts) {
          if (rec.op === 'select') {
            rec.cols = cols;
            rec.opts = opts || null;
          } else rec.returning = cols;
          return b;
        },
        insert(rows) {
          rec.op = 'insert';
          rec.payload = rows;
          return b;
        },
        update(v) {
          rec.op = 'update';
          rec.payload = v;
          return b;
        },
        upsert(v) {
          rec.op = 'upsert';
          rec.payload = v;
          return b;
        },
        delete() {
          rec.op = 'delete';
          return b;
        },
        eq(c, v) {
          rec.filters.push(['eq', c, v]);
          return b;
        },
        neq(c, v) {
          rec.filters.push(['neq', c, v]);
          return b;
        },
        is(c, v) {
          rec.filters.push(['is', c, v]);
          return b;
        },
        in(c, v) {
          rec.filters.push(['in', c, v]);
          return b;
        },
        order(c, o) {
          rec.filters.push(['order', c, o]);
          return b;
        },
        limit(n) {
          rec.filters.push(['limit', n]);
          return b;
        },
        single() {
          rec.single = true;
          return b;
        },
        then(res, rej) {
          calls.push(rec);
          return Promise.resolve()
            .then(() => handler(rec))
            .then((r) => r || { data: [], error: null })
            .then(res, rej);
        },
      };
      return b;
    },
    rpc() {
      throw new Error('rpc is never expected here');
    },
  };
  return client;
}
const filt = (rec, op, col) => rec.filters.find((f) => f[0] === op && f[1] === col);

// ------------------------------------------------------------------ fixtures
const TAX = '00000000-0000-4000-8000-0000000000a1';
const EXAM = '00000000-0000-4000-8000-0000000000b1';
const AUTHOR = '00000000-0000-4000-8000-0000000000c1';
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function feedItem(n, over = {}) {
  return {
    id: `ca75-fixture-${n}`,
    title: `CA75 fixture headline number ${n} about a national scheme review`,
    summary: [
      `Fixture point one for article ${n}: the ministry reviewed the scheme progress across states.`,
      `Fixture point two for article ${n}: the review covered funding, coverage and timelines.`,
      `Exam Relevance: fixture fact ${n} on scheme governance and centre-state coordination.`,
    ],
    link: `https://www.thehindu.com/news/national/ca75-fixture-${n}/article${n}.ece`,
    primaryCategory: 'national',
    secondaryCategories: ['polity'],
    importance: 7,
    examTags: ['SSC CGL'],
    source: 'The Hindu',
    feedName: 'Fixture feed',
    date: '2026-12-20T06:00:00.000Z',
    ...over,
  };
}
const ADAPTER_OPTS = { taxonomyNodeMap: { NATIONAL: TAX }, examIdMap: { 'ssc-cgl': EXAM } };

/** the in-memory "database" the gates read (DbQueryInterface) and the fake importer writes */
function makeStore() {
  const versions = []; // { id, article_id, checksum, headline, newsDate, category }
  let failReads = false;
  const db = {
    async query(sql, params) {
      if (failReads && /current_affairs/.test(sql)) throw Object.assign(new Error('read failed'), { code: '08006' });
      if (/canonical_taxonomy_nodes WHERE id = \$1/.test(sql)) return { rows: params[0] === TAX ? [{ id: TAX, name: 'Polity', slug: 'polity' }] : [] };
      if (/exams WHERE id = \$1/.test(sql)) return { rows: params[0] === EXAM ? [{ id: EXAM, slug: 'ssc-cgl', title: 'SSC CGL' }] : [] };
      if (/current_affairs_article_versions WHERE checksum_sha256 = \$1/.test(sql)) {
        const v = versions.find((x) => x.checksum === params[0]);
        return { rows: v ? [{ id: v.id, article_id: v.article_id, version_number: 1, status: 'DRAFT' }] : [] };
      }
      if (/FROM public\.current_affairs_articles a/.test(sql)) {
        const v = versions.find((x) => x.newsDate === params[0] && x.category === params[1] && x.headline.toLowerCase() === String(params[2]).toLowerCase());
        return { rows: v ? [{ id: v.article_id, slug: 's', headline: v.headline }] : [] };
      }
      throw new Error(`fake db: unexpected query ${sql.slice(0, 60)}`);
    },
  };
  return {
    db,
    versions,
    setFailReads(v) {
      failReads = v;
    },
  };
}

/**
 * A fake importDraft for the seam: the REAL five gates on the store, then an in-memory DRAFT write. `plan(n, payload)`
 * may answer { fail: {...} } (a DraftCreationResult failure), { throw: err }, or { commitThenThrow: err }.
 */
function makeImporter(store, Validation, gateFailureCode, plan = () => null) {
  let calls = 0;
  let writes = 0;
  const importDraft = async (payload, author, db) => {
    calls++;
    const step = plan(calls, payload) || {};
    if (step.throw) throw step.throw;
    const gateReport = await Validation.runAllGates(payload, db);
    if (!gateReport.passed) {
      return { success: false, articleId: '', versionId: '', versionNumber: 0, slug: '', status: 'DRAFT', checksumSha256: gateReport.checksumSha256, gateReport, error: 'GATE_VALIDATION_FAILED', errorCode: gateFailureCode(gateReport) };
    }
    if (step.fail) return { success: false, articleId: '', versionId: '', versionNumber: 0, slug: '', status: 'DRAFT', checksumSha256: gateReport.checksumSha256, gateReport, ...step.fail };
    writes++;
    const n = store.versions.length + 1;
    store.versions.push({ id: uuid(9000 + n), article_id: uuid(8000 + n), checksum: gateReport.checksumSha256, headline: payload.headline, newsDate: payload.newsDate, category: payload.category });
    if (step.commitThenThrow) throw step.commitThenThrow;
    return { success: true, articleId: uuid(8000 + n), versionId: uuid(9000 + n), versionNumber: 1, slug: 's', status: 'DRAFT', checksumSha256: gateReport.checksumSha256, gateReport };
  };
  return {
    importDraft,
    get calls() {
      return calls;
    },
    get writes() {
      return writes;
    },
  };
}

const ENV_KEYS = ['POSTGRES_URL_NON_POOLING', 'DATABASE_URL', 'POSTGRES_URL', 'SUPABASE_DB_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'CURRENT_AFFAIRS_INGESTION_KEY', 'INGESTION_SERVICE_SECRET', 'CA_SYNC_ENABLED'];
async function withEnv(env, fn) {
  const saved = {};
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  Object.assign(process.env, env);
  try {
    return await fn();
  } finally {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}
// fake, test-only values (no real host / key)
const FAKE_ENV = { NEXT_PUBLIC_SUPABASE_URL: 'https://fixture-ref.supabase.co' };

// ================================================================== checks (each takes the modules, so mutations can reuse them)
function checkClassifier(R) {
  const c = (x) => R.classifySyncError(x);
  const expect = [
    [{ dbCode: '08006' }, 'TRANSIENT', true, false],
    [{ dbCode: '40001' }, 'TRANSIENT', true, false],
    [{ dbCode: '40P01' }, 'TRANSIENT', true, false],
    [{ dbCode: '57014' }, 'TRANSIENT', true, false],
    [{ dbCode: '23505' }, 'DUPLICATE', false, false],
    [{ dbCode: '23503' }, 'PERMANENT_VALIDATION', false, false],
    [{ dbCode: '42501' }, 'AUTHORIZATION', false, true],
    [{ dbCode: 'PGRST301' }, 'AUTHENTICATION', false, true],
    [{ dbCode: '42P01' }, 'CONFIGURATION', false, true],
    [{ httpStatus: 401 }, 'AUTHENTICATION', false, true],
    [{ httpStatus: 403 }, 'AUTHORIZATION', false, true],
    [{ httpStatus: 404 }, 'CONFIGURATION', false, true],
    [{ httpStatus: 408 }, 'TRANSIENT', true, false],
    [{ httpStatus: 429 }, 'RATE_LIMITED', true, false],
    [{ httpStatus: 500 }, 'TRANSIENT', true, false],
    [{ httpStatus: 503 }, 'TRANSIENT', true, false],
    [{ httpStatus: 400 }, 'PERMANENT_VALIDATION', false, false],
    [{ httpStatus: 422 }, 'PERMANENT_VALIDATION', false, false],
    [{ code: 'GATE_VALIDATION_FAILED' }, 'PERMANENT_VALIDATION', false, false],
    [{ code: 'GATE_READ_FAILED' }, 'TRANSIENT', true, false],
    [{ code: 'DUPLICATE' }, 'DUPLICATE', false, false],
    [{ code: 'FEED_MALFORMED' }, 'FEED_MALFORMED', false, false],
    [{ code: 'CONFIG_MISSING' }, 'CONFIGURATION', false, true],
    [{ netCode: 'ECONNRESET' }, 'TRANSIENT', true, false],
    [{ netCode: 'UND_ERR_CONNECT_TIMEOUT' }, 'TRANSIENT', true, false],
    [{ name: 'AbortError' }, 'TRANSIENT', true, false],
    [{ name: 'TimeoutError' }, 'TRANSIENT', true, false],
    [{}, 'UNKNOWN', false, false],
    [{ name: 'Error' }, 'UNKNOWN', false, false],
  ];
  const bad = [];
  for (const [input, cls, retry, abort] of expect) {
    const v = c(input);
    if (v.cls !== cls || v.retry !== retry || v.abortRun !== abort) bad.push(`${JSON.stringify(input)} → ${JSON.stringify(v)} (want ${cls}/${retry}/${abort})`);
  }
  // typed fields only: an error whose MESSAGE says "timeout" / "duplicate" / "AUTH" decides nothing
  const msgOnly = R.errorInputOf(new Error('AUTH timeout duplicate 503 ECONNRESET'));
  if (c(msgOnly).cls !== 'UNKNOWN') bad.push(`message text classified: ${JSON.stringify(c(msgOnly))}`);
  if (c(R.errorInputOf(Object.assign(new Error('x'), { code: '23505' }))).cls !== 'DUPLICATE') bad.push('pg error code not read');
  if (c(R.errorInputOf(Object.assign(new Error('x'), { status: 429 }))).cls !== 'RATE_LIMITED') bad.push('status not read');
  if (c(R.errorInputOf(Object.assign(new Error('x'), { name: 'TypeError', cause: { code: 'ECONNRESET' } }))).cls !== 'TRANSIENT') bad.push('cause network code not read');
  if (c(R.errorInputOf(Object.assign(new Error('x'), { errorCode: 'GATE_READ_FAILED' }))).cls !== 'TRANSIENT') bad.push('errorCode not read');
  assert(bad.length === 0, bad.join('\n        '));
  return `${expect.length} cases + 5 typed-field reads`;
}
function checkBackoff(R) {
  const bad = [];
  if (R.SYNC_RETRY.maxAttempts !== 3) bad.push('maxAttempts != 3');
  if (R.SYNC_RETRY.maxTotalSleepMs !== 10000) bad.push('budget != 10 s');
  const lo = () => 0;
  const hi = () => 0.999999;
  const mid = () => 0.5;
  if (R.backoffDelayMs(1, mid) !== 2000 || R.backoffDelayMs(2, mid) !== 6000) bad.push(`mid delays ${R.backoffDelayMs(1, mid)}/${R.backoffDelayMs(2, mid)}`);
  if (R.backoffDelayMs(1, lo) !== 1600 || R.backoffDelayMs(2, lo) !== 4800) bad.push('low jitter');
  if (R.backoffDelayMs(1, hi) > 2400 || R.backoffDelayMs(2, hi) > 7200) bad.push('high jitter');
  if (R.backoffDelayMs(3, mid) !== null || R.backoffDelayMs(0, mid) !== null || R.backoffDelayMs(1.5, mid) !== null) bad.push('attempt cap / bad input');
  const b = new R.SleepBudget();
  const got = [b.take(2400), b.take(8000), b.take(500), b.take(7100), b.take(1)];
  if (got.join() !== '2400,0,500,7100,0' || b.spentMs !== 10000) bad.push(`budget ${JSON.stringify(got)} spent ${b.spentMs}`);
  if (R.retryAfterMs('3') !== 3000 || R.retryAfterMs('11') !== Infinity || R.retryAfterMs(null) !== null || R.retryAfterMs('soon') !== null) bad.push('Retry-After seconds');
  const now = Date.parse('2026-12-28T00:00:00Z');
  if (R.retryAfterMs('Mon, 28 Dec 2026 00:00:05 GMT', now) !== 5000) bad.push('Retry-After date');
  assert(bad.length === 0, bad.join('; '));
  return '2 s / 6 s ±20 %, 3 attempts, 10 s budget, Retry-After';
}

async function checkRunner(Svc, Validation, gateFailureCode) {
  const bad = [];
  const sleeps = [];
  const seamsBase = { sleep: async (ms) => sleeps.push(ms), random: () => 0.5 };
  const items = [1, 2, 3, 4, 5].map((n) => feedItem(n));
  await withEnv(FAKE_ENV, async () => {
    // partial batch: item 3 fails transiently on every attempt
    const store = makeStore();
    const imp = makeImporter(store, Validation, gateFailureCode, (n, p) => (p.headline.includes('number 3') ? { fail: { errorCode: 'PERSISTENCE_FAILED', dbCode: '08006', cleanup: 'REMOVED' } } : null));
    sleeps.length = 0;
    const r1 = await Svc.syncBatch(items, { dryRun: false, ...ADAPTER_OPTS }, store.db, { ...seamsBase, importDraft: imp.importDraft });
    const o1 = r1.results.map((x) => x.outcome).join(',');
    if (r1.status !== 'PARTIAL_FAILURE') bad.push(`partial: status ${r1.status} (${o1})`);
    if (o1 !== 'DRAFT_CREATED,DRAFT_CREATED,FAILED,DRAFT_CREATED,DRAFT_CREATED') bad.push(`partial: outcomes ${o1}`);
    if (store.versions.length !== 4) bad.push(`partial: ${store.versions.length} rows`);
    if (r1.metrics.retryCount !== 2 || JSON.stringify(sleeps) !== '[2000,6000]') bad.push(`partial: retries ${r1.metrics.retryCount} sleeps ${JSON.stringify(sleeps)}`);
    if (r1.results[2].errorCategory !== 'TRANSIENT' || r1.results[2].retryAttempts !== 2) bad.push(`partial: item 3 ${r1.results[2].errorCategory}/${r1.results[2].retryAttempts}`);
    // re-run: only item 3 is written; the 4 others are duplicates (0 duplicate rows)
    const imp2 = makeImporter(store, Validation, gateFailureCode);
    const r2 = await Svc.syncBatch(items, { dryRun: false, ...ADAPTER_OPTS }, store.db, { ...seamsBase, importDraft: imp2.importDraft });
    const o2 = r2.results.map((x) => x.outcome).join(',');
    if (o2 !== 'DUPLICATE_SKIPPED,DUPLICATE_SKIPPED,DRAFT_CREATED,DUPLICATE_SKIPPED,DUPLICATE_SKIPPED' || store.versions.length !== 5 || imp2.writes !== 1) bad.push(`rerun: ${o2} rows ${store.versions.length} writes ${imp2.writes}`);
    if (r2.status !== 'COMPLETED' || r2.metrics.retryCount !== 0) bad.push(`rerun: ${r2.status} retries ${r2.metrics.retryCount}`);
    const r3 = await Svc.syncBatch(items, { dryRun: false, ...ADAPTER_OPTS }, store.db, { ...seamsBase, importDraft: makeImporter(store, Validation, gateFailureCode).importDraft });
    if (r3.duplicateCount !== 5 || store.versions.length !== 5) bad.push(`third run: dup ${r3.duplicateCount} rows ${store.versions.length}`);
    const checks = new Set(store.versions.map((v) => v.checksum));
    if (checks.size !== store.versions.length) bad.push('duplicate checksum rows');

    // commit, then a timeout: recovered by checksum, no second write
    const s2 = makeStore();
    const t = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    const imp3 = makeImporter(s2, Validation, gateFailureCode, (n) => (n === 1 ? { commitThenThrow: t } : null));
    const r4 = await Svc.syncBatch([feedItem(11)], { dryRun: false, ...ADAPTER_OPTS }, s2.db, { ...seamsBase, importDraft: imp3.importDraft });
    if (s2.versions.length !== 1 || imp3.calls !== 1) bad.push(`ambiguous: ${s2.versions.length} rows, ${imp3.calls} importer calls (a second write?)`);
    const x4 = r4.results[0];
    if (x4.outcome !== 'DRAFT_CREATED' || x4.isRecovered !== true || r4.metrics.recoveredCount !== 1) bad.push(`ambiguous: not recovered (${x4.outcome}, recovered=${x4.isRecovered})`);
    // a row that existed BEFORE the run is a duplicate even after a transient failure — never "recovered"
    const imp3c = makeImporter(s2, Validation, gateFailureCode, (n) => (n === 1 ? { throw: Object.assign(new Error('reset'), { code: 'ECONNRESET' }) } : null));
    const r4c = await Svc.syncBatch([feedItem(11)], { dryRun: false, ...ADAPTER_OPTS }, s2.db, { ...seamsBase, importDraft: imp3c.importDraft });
    if (r4c.results[0].outcome !== 'DUPLICATE_SKIPPED' || r4c.metrics.recoveredCount !== 0 || s2.versions.length !== 1) bad.push(`pre-existing: ${r4c.results[0].outcome} recovered ${r4c.metrics.recoveredCount}`);

    // auth: abort at once, no retry, later items skipped, 0 writes
    const s3 = makeStore();
    const imp4 = makeImporter(s3, Validation, gateFailureCode, () => ({ throw: Object.assign(new Error('no'), { status: 401 }) }));
    const r5 = await Svc.syncBatch(items, { dryRun: false, ...ADAPTER_OPTS }, s3.db, { ...seamsBase, importDraft: imp4.importDraft });
    const o5 = r5.results.map((x) => x.outcome).join(',');
    if (r5.status !== 'ABORTED' || r5.abortCode !== 'AUTHENTICATION' || o5 !== 'FAILED,SKIPPED,SKIPPED,SKIPPED,SKIPPED' || imp4.calls !== 1 || s3.versions.length !== 0) bad.push(`auth: ${r5.status}/${r5.abortCode} ${o5} calls ${imp4.calls}`);
    const imp4b = makeImporter(s3, Validation, gateFailureCode, () => ({ fail: { errorCode: 'PERSISTENCE_FAILED', dbCode: '42501' } }));
    const r5b = await Svc.syncBatch(items, { dryRun: false, ...ADAPTER_OPTS }, s3.db, { ...seamsBase, importDraft: imp4b.importDraft });
    if (r5b.status !== 'ABORTED' || r5b.abortCode !== 'AUTHORIZATION' || imp4b.calls !== 1) bad.push(`authz: ${r5b.status}/${r5b.abortCode} calls ${imp4b.calls}`);

    // gate reject: 0 retries, the importer called once per item
    const s4 = makeStore();
    const imp5 = makeImporter(s4, Validation, gateFailureCode);
    const r6 = await Svc.syncBatch([feedItem(21, { link: 'http://www.thehindu.com/news/plain-http/article21.ece' })], { dryRun: false, ...ADAPTER_OPTS }, s4.db, { ...seamsBase, importDraft: imp5.importDraft });
    const x6 = r6.results[0];
    if (!['VALIDATION_REJECTED'].includes(x6.outcome) || x6.retryAttempts !== 0 || r6.metrics.retryCount !== 0 || s4.versions.length !== 0) bad.push(`reject: ${x6.outcome} retries ${x6.retryAttempts} (${(x6.error || '').slice(0, 80)})`);

    // gate DB read failure: FAILED (transient, retried), never DUPLICATE / REJECTED / DRAFT
    const s5 = makeStore();
    s5.setFailReads(true);
    sleeps.length = 0;
    const r7 = await Svc.syncBatch([feedItem(31)], { dryRun: false, ...ADAPTER_OPTS }, s5.db, { ...seamsBase, importDraft: makeImporter(s5, Validation, gateFailureCode).importDraft });
    const x7 = r7.results[0];
    if (x7.outcome !== 'FAILED' || x7.errorCategory !== 'TRANSIENT' || r7.metrics.gateReadFailures !== 1 || r7.metrics.retryCount !== 2) bad.push(`gate read: ${x7.outcome}/${x7.errorCategory} gateRead ${r7.metrics.gateReadFailures} retries ${r7.metrics.retryCount}`);
    const r7d = await Svc.syncBatch([feedItem(32)], { dryRun: true, ...ADAPTER_OPTS }, s5.db, { ...seamsBase });
    if (r7d.results[0].outcome !== 'FAILED' || r7d.results[0].error !== 'GATE_READ_FAILED') bad.push(`gate read (dry run): ${r7d.results[0].outcome}/${r7d.results[0].error}`);

    // dry run: the gates only, no importer call, no write
    const s6 = makeStore();
    const imp6 = makeImporter(s6, Validation, gateFailureCode);
    const r8 = await Svc.syncBatch(items, { ...ADAPTER_OPTS }, s6.db, { ...seamsBase, importDraft: imp6.importDraft });
    if (!r8.dryRun || imp6.calls !== 0 || s6.versions.length !== 0 || r8.results.some((x) => x.outcome !== 'DRY_RUN_PASSED')) bad.push(`dry run: dryRun=${r8.dryRun} calls ${imp6.calls} outcomes ${r8.results.map((x) => x.outcome)}`);

    // 429 then success
    const s7 = makeStore();
    const imp7 = makeImporter(s7, Validation, gateFailureCode, (n) => (n === 1 ? { throw: Object.assign(new Error('slow down'), { status: 429 }) } : null));
    const r9 = await Svc.syncBatch([feedItem(41)], { dryRun: false, ...ADAPTER_OPTS }, s7.db, { ...seamsBase, importDraft: imp7.importDraft });
    if (r9.results[0].outcome !== 'DRAFT_CREATED' || r9.metrics.rateLimits !== 1 || r9.metrics.retryCount !== 1) bad.push(`429: ${r9.results[0].outcome} rateLimits ${r9.metrics.rateLimits}`);

    // sleep budget: two transient items; the run never waits more than 10 s in total
    const s8 = makeStore();
    sleeps.length = 0;
    const imp8 = makeImporter(s8, Validation, gateFailureCode, () => ({ fail: { errorCode: 'PERSISTENCE_FAILED', dbCode: '08006' } }));
    const r10 = await Svc.syncBatch([feedItem(51), feedItem(52)], { dryRun: false, ...ADAPTER_OPTS }, s8.db, { ...seamsBase, importDraft: imp8.importDraft });
    const slept = sleeps.reduce((a, b) => a + b, 0);
    if (slept > 10000 || r10.metrics.sleptMs !== slept || JSON.stringify(sleeps) !== '[2000,6000,2000]') bad.push(`budget: sleeps ${JSON.stringify(sleeps)} total ${slept} metric ${r10.metrics.sleptMs}`);

    // batch cap 5 (historical 25)
    const eight = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => feedItem(60 + n));
    const r11 = await Svc.syncBatch(eight, { maxArticles: 50, ...ADAPTER_OPTS }, makeStore().db, seamsBase);
    if (r11.inspectedCount !== 5 || r11.results.length !== 5) bad.push(`cap: ${r11.inspectedCount}`);
  });

  // configuration: no DB target → ABORTED before any importer call
  await withEnv({}, async () => {
    const s9 = makeStore();
    const imp9 = makeImporter(s9, Validation, gateFailureCode);
    const r12 = await Svc.syncBatch([feedItem(71), feedItem(72)], { dryRun: false, ...ADAPTER_OPTS }, s9.db, { ...seamsBase, importDraft: imp9.importDraft });
    if (r12.status !== 'ABORTED' || r12.abortCode !== 'CONFIGURATION' || imp9.calls !== 0 || r12.results.some((x) => x.outcome !== 'SKIPPED')) bad.push(`config: ${r12.status}/${r12.abortCode} calls ${imp9.calls}`);
  });
  assert(bad.length === 0, bad.join('\n        '));
  return 'partial · re-run · recovery · auth/authz/config abort · reject · gate read · dry run · 429 · budget · cap';
}

async function checkHealth(Svc) {
  const bad = [];
  const okReader = { authorlessDrafts: async () => ({ count: 3, lastCreatedAt: '2026-12-27T10:00:00.000Z' }) };
  const downReader = { authorlessDrafts: async () => { throw new Error('down'); } };
  const badReader = { authorlessDrafts: async () => ({ count: -1, lastCreatedAt: null }) };
  const SECRETS = { CURRENT_AFFAIRS_INGESTION_KEY: 'fixture-ingest-key-0123456789', DATABASE_URL: 'postgresql://u:pw@db.fixture-host.test:5432/postgres' };
  const cases = [
    ['no key, switch off', {}, okReader, 'HEALTHY', 'CONNECTED', 'NOT_USED', false, []],
    ['key set', { CURRENT_AFFAIRS_INGESTION_KEY: SECRETS.CURRENT_AFFAIRS_INGESTION_KEY }, okReader, 'HEALTHY', 'CONNECTED', 'AVAILABLE', false, []],
    ['legacy key name set', { INGESTION_SERVICE_SECRET: 'fixture-legacy-0123456789' }, okReader, 'HEALTHY', 'CONNECTED', 'AVAILABLE', false, []],
    ['switch "true" before the route exists', { CA_SYNC_ENABLED: 'true' }, okReader, 'DEGRADED', 'CONNECTED', 'NOT_USED', true, ['SWITCH_ON_BEFORE_ROUTE']],
    ['switch "TRUE" is off', { CA_SYNC_ENABLED: 'TRUE' }, okReader, 'HEALTHY', 'CONNECTED', 'NOT_USED', false, []],
    ['switch "1" is off', { CA_SYNC_ENABLED: '1' }, okReader, 'HEALTHY', 'CONNECTED', 'NOT_USED', false, []],
    ['switch " true" is off', { CA_SYNC_ENABLED: ' true' }, okReader, 'HEALTHY', 'CONNECTED', 'NOT_USED', false, []],
    ['read fails', {}, downReader, 'UNHEALTHY', 'UNREACHABLE', 'NOT_USED', false, ['DRAFT_READ_FAILED']],
    ['bad count', {}, badReader, 'UNHEALTHY', 'UNREACHABLE', 'NOT_USED', false, ['DRAFT_READ_FAILED']],
    ['no reader', {}, undefined, 'DEGRADED', 'NOT_CHECKED', 'NOT_USED', false, ['DB_NOT_CHECKED']],
  ];
  for (const [label, env, reader, status, dbs, gw, sw, warns] of cases) {
    const h = await Svc.checkHealth(reader, { ...SECRETS, CURRENT_AFFAIRS_INGESTION_KEY: undefined, ...env });
    const got = `${h.status}/${h.database}/${h.ingestionGateway}/${h.scheduledSync.switchOn}/${JSON.stringify(h.warnings)}`;
    const want = `${status}/${dbs}/${gw}/${sw}/${JSON.stringify(warns)}`;
    if (got !== want) bad.push(`${label}: ${got} (want ${want})`);
    if (h.scheduledSync.built !== false) bad.push(`${label}: built must be false in 7.5a`);
    if (dbs === 'CONNECTED' && (!h.authorlessDrafts || h.authorlessDrafts.count !== 3)) bad.push(`${label}: drafts ${JSON.stringify(h.authorlessDrafts)}`);
    if (dbs !== 'CONNECTED' && h.authorlessDrafts !== null) bad.push(`${label}: drafts must be null when not read`);
    const json = JSON.stringify(h);
    for (const v of Object.values(SECRETS).concat(['fixture-legacy-0123456789', 'fixture-host', 'supabase'])) if (json.includes(v)) bad.push(`${label}: the answer contains "${v.slice(0, 12)}…"`);
    const keys = Object.keys(h).sort().join(',');
    if (keys !== 'authorlessDrafts,database,ingestionGateway,scheduledSync,status,timestamp,validationEngine,warnings') bad.push(`${label}: keys ${keys}`);
  }
  assert(bad.length === 0, bad.join('\n        '));
  return `${cases.length} cases; answer has no key, host or URL`;
}

async function checkReader(createSyncHealthReader) {
  const bad = [];
  let sb = fakeSupabase((rec) => {
    if (rec.opts && rec.opts.head) return { data: null, error: null, count: 2 };
    return { data: [{ created_at: '2026-12-27T10:00:00.000Z' }], error: null };
  });
  currentSupabase = sb;
  const r = await createSyncHealthReader().authorlessDrafts();
  if (r.count !== 2 || r.lastCreatedAt !== '2026-12-27T10:00:00.000Z') bad.push(`reader: ${JSON.stringify(r)}`);
  for (const rec of sb.calls) {
    if (rec.table !== 'current_affairs_articles' || rec.op !== 'select') bad.push(`reader touched ${rec.op} ${rec.table}`);
    if (!filt(rec, 'eq', 'status') || filt(rec, 'eq', 'status')[2] !== 'DRAFT' || !filt(rec, 'is', 'created_by') || filt(rec, 'is', 'created_by')[2] !== null) bad.push('reader filters');
    if (/headline|slug|\bid\b.*,|created_by/.test(String(rec.cols)) && !(rec.opts && rec.opts.head)) bad.push(`reader reads ${rec.cols}`);
  }
  sb = fakeSupabase((rec) => (rec.opts && rec.opts.head ? { data: null, error: { code: '08006' }, count: null } : { data: [], error: null }));
  currentSupabase = sb;
  let threw = false;
  try {
    await createSyncHealthReader().authorlessDrafts();
  } catch {
    threw = true;
  }
  if (!threw) bad.push('reader must throw on a read error (never a 0)');
  sb = fakeSupabase((rec) => (rec.opts && rec.opts.head ? { data: null, error: null, count: null } : { data: [], error: null }));
  currentSupabase = sb;
  threw = false;
  try {
    await createSyncHealthReader().authorlessDrafts();
  } catch {
    threw = true;
  }
  if (!threw) bad.push('reader must throw when the count is missing');
  assert(bad.length === 0, bad.join('; '));
  return 'head count + newest created_at, DRAFT and no author; throws on error';
}

// ---------------------------------------------------------------- clean-up
const ART = uuid(501);
function cleanupDb(state) {
  return fakeSupabase((rec) => {
    if (state.readError && rec.table === state.readError && rec.op === 'select') return { data: null, error: { code: '08006' } };
    if (rec.table === 'current_affairs_articles' && rec.op === 'select') return { data: state.article ? [state.article] : [], error: null };
    if (rec.table === 'current_affairs_article_versions' && rec.op === 'select') return { data: state.versions, error: null };
    if (rec.table === 'admin_audit_logs' && rec.op === 'select') return { data: state.audit, error: null };
    if (rec.op === 'delete') return state.deleteAnswer || { data: [{ id: ART }], error: null };
    return { data: null, error: { code: 'XX000' } };
  });
}
const goodState = (over = {}) => ({
  article: { id: ART, status: 'DRAFT', published_version_id: null, published_at: null, created_by: null },
  versions: [{ id: uuid(601), status: 'DRAFT', version_number: 1, reviewed_by: null, published_at: null }],
  audit: [],
  ...over,
});
function assertOnlyOwnRow(sb, author) {
  const bad = [];
  for (const rec of sb.calls) {
    if (rec.op === 'insert' || rec.op === 'update' || rec.op === 'upsert') bad.push(`${rec.op} on ${rec.table}`);
    if (rec.op === 'delete') {
      if (rec.table !== 'current_affairs_articles') bad.push(`delete on ${rec.table}`);
      const id = filt(rec, 'eq', 'id');
      if (!id || id[2] !== ART) bad.push(`delete without id = the created row (${JSON.stringify(rec.filters)})`);
      const st = filt(rec, 'eq', 'status');
      if (!st || st[2] !== 'DRAFT') bad.push('delete without status = DRAFT');
      const pv = filt(rec, 'is', 'published_version_id');
      if (!pv || pv[2] !== null) bad.push('delete without published_version_id IS NULL');
      const pa = filt(rec, 'is', 'published_at');
      if (!pa || pa[2] !== null) bad.push('delete without published_at IS NULL');
      const cb = author === null ? filt(rec, 'is', 'created_by') : filt(rec, 'eq', 'created_by');
      if (!cb || cb[2] !== author) bad.push('delete without the author filter');
      if (rec.filters.some((f) => f[0] === 'in' || f[0] === 'neq' || (f[0] === 'eq' && !['id', 'status', 'created_by'].includes(f[1])))) bad.push(`delete with extra / wide filter ${JSON.stringify(rec.filters)}`);
    }
  }
  return bad;
}
async function checkCleanup(cleanupFailedImport) {
  const bad = [];
  const run = async (label, state, want, author = null, articleId = ART) => {
    const sb = cleanupDb(state);
    const got = await cleanupFailedImport(sb, { articleId, authorUserId: author });
    if (got !== want) bad.push(`${label}: ${got} (want ${want})`);
    const deletes = sb.calls.filter((c) => c.op === 'delete').length;
    if (want !== 'REMOVED' && !['delete answers 0 rows', 'delete answers another id', 'delete errors'].includes(label) && deletes !== 0) bad.push(`${label}: ${deletes} delete call(s) on a refusal`);
    if (deletes > 1) bad.push(`${label}: ${deletes} delete calls`);
    bad.push(...assertOnlyOwnRow(sb, author).map((x) => `${label}: ${x}`));
    return sb;
  };
  await run('untouched draft (no author)', goodState(), 'REMOVED');
  await run('untouched draft (author)', goodState({ article: { ...goodState().article, created_by: AUTHOR } }), 'REMOVED', AUTHOR);
  await run('no version yet', goodState({ versions: [] }), 'REMOVED');
  await run('article IN_REVIEW', goodState({ article: { ...goodState().article, status: 'IN_REVIEW' } }), 'REFUSED');
  await run('article PUBLISHED', goodState({ article: { ...goodState().article, status: 'PUBLISHED' } }), 'REFUSED');
  await run('publication pointer set', goodState({ article: { ...goodState().article, published_version_id: uuid(601) } }), 'REFUSED');
  await run('published_at set', goodState({ article: { ...goodState().article, published_at: '2026-12-01T00:00:00Z' } }), 'REFUSED');
  await run('another author', goodState({ article: { ...goodState().article, created_by: AUTHOR } }), 'REFUSED', null);
  await run('author vs none', goodState(), 'REFUSED', AUTHOR);
  await run('article gone', goodState({ article: null }), 'REFUSED');
  await run('two versions', goodState({ versions: [goodState().versions[0], { ...goodState().versions[0], id: uuid(602), version_number: 2 }] }), 'REFUSED');
  await run('version IN_REVIEW', goodState({ versions: [{ ...goodState().versions[0], status: 'IN_REVIEW' }] }), 'REFUSED');
  await run('version reviewed', goodState({ versions: [{ ...goodState().versions[0], reviewed_by: AUTHOR }] }), 'REFUSED');
  await run('version 2 only', goodState({ versions: [{ ...goodState().versions[0], version_number: 2 }] }), 'REFUSED');
  await run('version published_at', goodState({ versions: [{ ...goodState().versions[0], published_at: '2026-12-01T00:00:00Z' }] }), 'REFUSED');
  await run('audit row (review activity)', goodState({ audit: [{ id: uuid(701) }] }), 'REFUSED');
  await run('article read error', goodState({ readError: 'current_affairs_articles' }), 'FAILED');
  await run('version read error', goodState({ readError: 'current_affairs_article_versions' }), 'FAILED');
  await run('audit read error', goodState({ readError: 'admin_audit_logs' }), 'FAILED');
  await run('delete answers 0 rows', goodState({ deleteAnswer: { data: [], error: null } }), 'REFUSED');
  await run('delete answers another id', goodState({ deleteAnswer: { data: [{ id: uuid(999) }], error: null } }), 'FAILED');
  await run('delete errors', goodState({ deleteAnswer: { data: null, error: { code: '42501' } } }), 'FAILED');
  for (const badId of ['', 'not-a-uuid', `${ART}' or 1=1`, null, undefined, 42]) {
    const sb = cleanupDb(goodState());
    const got = await cleanupFailedImport(sb, { articleId: badId, authorUserId: null });
    if (got !== 'REFUSED' || sb.calls.length !== 0) bad.push(`bad id ${JSON.stringify(badId)}: ${got}, ${sb.calls.length} call(s)`);
  }
  const sbA = cleanupDb(goodState());
  if ((await cleanupFailedImport(sbA, { articleId: ART, authorUserId: 'not-a-uuid' })) !== 'REFUSED' || sbA.calls.length !== 0) bad.push('bad author accepted');
  assert(bad.length === 0, bad.join('\n        '));
  return '22 states + 7 bad inputs; only the created row, only while untouched';
}

/** importDraft (no db → the Supabase path) with a fake client: every insert checked, clean-up through the helper only. */
async function checkImportDraft(Import) {
  const bad = [];
  const store = makeStore();
  const payload = loadTs('services/current-affairs-feed-adapter.service.ts').CurrentAffairsFeedAdapter.transform(feedItem(81), ADAPTER_OPTS).payload;
  const scenario = async (label, failTable, wantCleanup, wantDeletes) => {
    const sb = fakeSupabase(async (rec) => {
      // the gate reads (createGateDbAdapter → the same fake client)
      if (rec.op === 'select' && rec.table === 'canonical_taxonomy_nodes') return { data: (await store.db.query('canonical_taxonomy_nodes WHERE id = $1', [filt(rec, 'eq', 'id')[2]])).rows, error: null };
      if (rec.op === 'select' && rec.table === 'exams') return { data: (await store.db.query('exams WHERE id = $1', [filt(rec, 'eq', 'id')[2]])).rows, error: null };
      if (rec.op === 'select' && rec.table === 'current_affairs_article_versions' && filt(rec, 'eq', 'checksum_sha256')) return { data: [], error: null };
      if (rec.op === 'select' && rec.table === 'current_affairs_articles' && filt(rec, 'eq', 'news_date')) return { data: [], error: null };
      if (rec.op === 'select' && rec.table === 'current_affairs_articles' && filt(rec, 'eq', 'slug')) return { data: [], error: null };
      // the writes
      if (rec.op === 'insert') {
        if (rec.table === failTable) return { data: null, error: { code: '23503', message: 'raw db text that must not leak' } };
        if (rec.table === 'current_affairs_articles') return { data: { id: ART, slug: 'fixture-slug', status: 'DRAFT' }, error: null };
        if (rec.table === 'current_affairs_article_versions') return { data: { id: uuid(601), version_number: 1, status: 'DRAFT' }, error: null };
        return { data: null, error: null };
      }
      // the clean-up reads + delete
      if (rec.op === 'select' && rec.table === 'current_affairs_articles' && filt(rec, 'eq', 'id')) return { data: [goodState().article], error: null };
      if (rec.op === 'select' && rec.table === 'current_affairs_article_versions' && filt(rec, 'eq', 'article_id')) return { data: failTable === 'current_affairs_article_versions' ? [] : goodState().versions, error: null };
      if (rec.op === 'select' && rec.table === 'admin_audit_logs') return { data: [], error: null };
      if (rec.op === 'delete') return { data: [{ id: ART }], error: null };
      return { data: null, error: { code: 'XX000' } };
    });
    currentSupabase = sb;
    const res = await Import.CurrentAffairsImportService.importDraft(payload, null);
    const deletes = sb.calls.filter((c) => c.op === 'delete');
    if (failTable) {
      if (res.success || res.errorCode !== 'PERSISTENCE_FAILED' || res.cleanup !== wantCleanup) bad.push(`${label}: success=${res.success} code=${res.errorCode} cleanup=${res.cleanup}`);
      if (String(res.error).includes('raw db text')) bad.push(`${label}: DB text leaked into the error`);
      if (res.dbCode !== '23503') bad.push(`${label}: dbCode ${res.dbCode}`);
    } else if (!res.success || deletes.length) bad.push(`${label}: success=${res.success} deletes=${deletes.length}`);
    if (deletes.length !== wantDeletes) bad.push(`${label}: ${deletes.length} delete(s), want ${wantDeletes}`);
    bad.push(...assertOnlyOwnRow({ calls: deletes }, null).map((x) => `${label}: ${x}`));
    const statuses = sb.calls.filter((c) => c.op === 'insert').flatMap((c) => (Array.isArray(c.payload) ? c.payload : [c.payload])).map((p) => p && p.status).filter(Boolean);
    if (statuses.some((s) => s !== 'DRAFT')) bad.push(`${label}: wrote status ${statuses}`);
    const firstInsert = sb.calls.findIndex((c) => c.op === 'insert');
    const lastGateRead = sb.calls.map((c, i) => (c.table === 'canonical_taxonomy_nodes' ? i : -1)).filter((i) => i >= 0).pop();
    if (firstInsert >= 0 && !(lastGateRead >= 0 && lastGateRead < firstInsert)) bad.push(`${label}: a write before the gates`);
  };
  await scenario('all inserts succeed', null, undefined, 0);
  await scenario('article insert fails', 'current_affairs_articles', 'NOT_NEEDED', 0);
  await scenario('version insert fails', 'current_affairs_article_versions', 'REMOVED', 1);
  await scenario('sources insert fails', 'current_affairs_sources', 'REMOVED', 1);
  await scenario('taxonomy insert fails', 'current_affairs_taxonomy_mappings', 'REMOVED', 1);
  await scenario('exam mapping insert fails', 'current_affairs_exam_mappings', 'REMOVED', 1);
  assert(bad.length === 0, bad.join('\n        '));
  return '6 write paths: gates first, DRAFT only, clean-up only of the created row, no DB text';
}

/** gate 5 through the strict gate adapter: a read error is a FAIL with readFailures (never a pass) */
async function checkGateAdapter(Validation, gateFailureCode) {
  const payload = loadTs('services/current-affairs-feed-adapter.service.ts').CurrentAffairsFeedAdapter.transform(feedItem(91), ADAPTER_OPTS).payload;
  currentSupabase = fakeSupabase((rec) => {
    if (rec.table === 'canonical_taxonomy_nodes') return { data: [{ id: TAX }], error: null };
    if (rec.table === 'exams') return { data: [{ id: EXAM }], error: null };
    if (rec.table === 'current_affairs_article_versions' || rec.table === 'current_affairs_articles') return { data: null, error: { code: '08006' } };
    return { data: [], error: null };
  });
  const rep = await Validation.runAllGates(payload);
  const g5 = rep.gates['GATE_5_ANTI_DUPLICATE'];
  assert(!rep.passed && g5 && !g5.passed && g5.details && g5.details.readFailures === 1, `gate 5 on a read error: passed=${rep.passed} g5=${g5 && g5.passed} reads=${g5 && g5.details && g5.details.readFailures}`);
  assert(gateFailureCode(rep) === 'GATE_READ_FAILED', `code ${gateFailureCode(rep)}`);
  currentSupabase = fakeSupabase((rec) => {
    if (rec.table === 'canonical_taxonomy_nodes') return { data: null, error: { code: '08006' } };
    if (rec.table === 'exams') return { data: [{ id: EXAM }], error: null };
    return { data: [], error: null };
  });
  const rep4 = await Validation.runAllGates(payload);
  assert(!rep4.passed && rep4.gates['GATE_4_TAXONOMY'].details.readFailures >= 1 && gateFailureCode(rep4) === 'GATE_READ_FAILED', 'gate 4 read error not typed');
  currentSupabase = fakeSupabase((rec) => {
    if (rec.table === 'canonical_taxonomy_nodes') return { data: [{ id: TAX }], error: null };
    if (rec.table === 'exams') return { data: [{ id: EXAM }], error: null };
    return { data: [], error: null };
  });
  const ok = await Validation.runAllGates(payload);
  assert(ok.passed, `a clean payload must pass all five gates: ${ok.errors.join('; ')}`);
  return 'gate 5 / gate 4 read error → FAIL + GATE_READ_FAILED; a clean payload passes';
}

function checkStatic(srcs) {
  const bad = [];
  const sync = srcs.sync;
  const code = sync.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const forbidden of ['admin-current-affairs', 'current-affairs-compiler', 'daily-quiz', '/publish', '/approve', '/compile']) if (code.includes(forbidden)) bad.push(`sync service references ${forbidden}`);
  for (const w of ['.insert(', '.update(', '.upsert(', '.delete(', '.rpc(', 'INSERT ', 'UPDATE ', 'DELETE ']) if (code.includes(w)) bad.push(`sync service writes directly (${w.trim()})`);
  for (const s of ["'PUBLISHED'", "'APPROVED'", "'COMPILED'", "'IN_REVIEW'"]) if (code.includes(s)) bad.push(`sync service names ${s}`);
  if (/simulateAmbiguousTimeout/.test(code) || /simulateAmbiguousTimeout/.test(srcs.types)) bad.push('the test hook simulateAmbiguousTimeout is still in the code / types');
  if (/^let\s/m.test(code) || /lastRecordedRunReport|globalRuns/.test(code)) bad.push('module memory in the sync service');
  if (!/importDraft = seams\.importDraft \|\| \(\(p, a, d\) => CurrentAffairsImportService\.importDraft\(p, a, d\)\)/.test(code)) bad.push('real runs do not default to CurrentAffairsImportService.importDraft');
  if (!/runAllGates\(payload, db\)/.test(code)) bad.push('dry run does not run the five gates');
  if (!/import \{[^}]*classifySyncError[^}]*\} from '@\/lib\/current-affairs\/sync-retry'/.test(code)) bad.push('the sync service does not use the retry module');
  if (/\.includes\('(AUTH|401|403|duplicate|DUPLICATE|UNAUTHORIZED|FORBIDDEN)'\)/.test(code)) bad.push('error classification by message text');
  if (/publishedCount|candidateVisibleCount/.test(code + srcs.types)) bad.push('hard-coded published / candidate-visible counts are back');

  const imp = srcs.import.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const gatesAt = imp.indexOf('runAllGates(payload, db)');
  const firstWrite = Math.min(...['.insert(', 'INSERT INTO'].map((w) => imp.indexOf(w)).filter((i) => i >= 0));
  if (!(gatesAt > 0 && gatesAt < firstWrite)) bad.push('importDraft writes before the five gates');
  const statuses = [...imp.matchAll(/status:\s*'([A-Z_]+)'/g)].map((m) => m[1]);
  if (statuses.some((s) => s !== 'DRAFT')) bad.push(`importDraft writes status ${[...new Set(statuses)]}`);
  if (/'PUBLISHED'|'APPROVED'|'COMPILED'|published_version_id|published_at/.test(imp)) bad.push('importDraft names a publication field / status');
  if ((imp.match(/\.delete\(/g) || []).length !== 0) bad.push('importDraft deletes directly (only cleanupFailedImport may)');
  if (!/cleanupFailedImport\(supabase, \{ articleId: createdArticleId, authorUserId: authorUserId \?\? null \}\)/.test(imp)) bad.push('importDraft does not clean up through cleanupFailedImport with the created id');
  for (const t of ['current_affairs_sources', 'current_affairs_taxonomy_mappings', 'current_affairs_exam_mappings', 'current_affairs_question_mappings', 'current_affairs_learning_mappings']) {
    if (!new RegExp(`const \\{ error \\} = await supabase\\.from\\('${t}'\\)\\.insert\\(`).test(imp)) bad.push(`importDraft ignores the ${t} insert error`);
  }

  const cl = srcs.cleanup.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  if ((cl.match(/\.delete\(\)/g) || []).length !== 1) bad.push('clean-up must have exactly one delete');
  if (/\.(insert|update|upsert|rpc)\(/.test(cl)) bad.push('clean-up writes something else');
  if ([...cl.matchAll(/\.from\('([a-z_]+)'\)\s*\.delete/g)].some((m) => m[1] !== 'current_affairs_articles')) bad.push('clean-up deletes from another table');

  const route = srcs.route;
  if (!/guardAdminRoute\(\{ permission: "current_affairs\.edit" \}\)/.test(route)) bad.push('sync-status route: permission guard');
  if (!/"Cache-Control": "no-store"/.test(route)) bad.push('sync-status route: no-store');
  if (!/checkHealth\(createSyncHealthReader\(\)\)/.test(route)) bad.push('sync-status route: real reader');
  if (/export async function (POST|PUT|PATCH|DELETE)/.test(route)) bad.push('sync-status route: a write method');

  const card = srcs.card;
  if (/<button|onClick=/.test(card)) bad.push('the sync card has a button');
  const fetches = [...card.matchAll(/fetch\(([^)]*)\)/g)].map((m) => m[1]);
  if (fetches.length !== 1 || !/^'\/api\/admin\/current-affairs\/sync-status', \{ cache: 'no-store' \}$/.test(fetches[0])) bad.push(`the sync card fetches ${JSON.stringify(fetches)}`);
  if (/method:\s*'(POST|PUT|PATCH|DELETE)'/.test(card)) bad.push('the sync card writes');

  const sw = srcs.switch;
  if (!/env\[CA_SYNC_SWITCH_ENV\] === 'true'/.test(sw) || !/CA_SCHEDULED_SYNC_BUILT = false as const/.test(sw)) bad.push('kill switch: exact "true" only / not built');

  const gateAdapter = srcs.validation.slice(srcs.validation.indexOf('export function createGateDbAdapter'));
  if (/catch\s*\{[\s\S]{0,80}return \{ rows: \[\] \}/.test(gateAdapter)) bad.push('the gate adapter swallows read errors');
  if (!/const activeDb = db \|\| createGateDbAdapter\(\)/.test(srcs.validation)) bad.push('runAllGates does not use the strict gate adapter');
  assert(bad.length === 0, bad.join('\n        '));
  return 'sync path · importDraft · clean-up · route · card · switch · gate adapter';
}

// ================================================================== main
(async () => {
  console.log('CA75-RESILIENCE — CA-7.5a retry, honest health, partial-insert clean-up, DRAFT-only pins (offline)\n');
  const R = loadTs('lib/current-affairs/sync-retry.ts');
  const Validation = loadTs('services/current-affairs-validation.service.ts');
  const Import = loadTs('services/current-affairs-import.service.ts');
  const Svc = loadTs('services/current-affairs-production-sync.service.ts').CurrentAffairsProductionSyncService;
  const { cleanupFailedImport } = loadTs('lib/current-affairs/import-cleanup.ts');
  const { createSyncHealthReader } = loadTs('services/current-affairs-sync-health-reader.ts');
  const V = Validation.CurrentAffairsValidationService;
  const gfc = Import.gateFailureCode;
  const srcs = {
    sync: read('services/current-affairs-production-sync.service.ts'),
    import: read('services/current-affairs-import.service.ts'),
    cleanup: read('lib/current-affairs/import-cleanup.ts'),
    route: read('app/api/admin/current-affairs/sync-status/route.ts'),
    card: read('components/admin/current-affairs/current-affairs-sync-status-card.tsx'),
    switch: read('lib/current-affairs/sync-switch.ts'),
    types: read('types/current-affairs.ts'),
    validation: read('services/current-affairs-validation.service.ts'),
  };

  await test('R-01 retry classifier: typed classes only (no message matching)', () => checkClassifier(R));
  await test('R-01b backoff, attempt cap, sleep budget, Retry-After', () => checkBackoff(R));
  await test('R-02 runner: real adapter + five gates, fakes for the write', () => checkRunner(Svc, V, gfc));
  await test('R-03 health: honest DB state, NOT_USED key, exact switch, no secrets', () => checkHealth(Svc));
  await test('R-03b the route reader: two reads, counts only, throws on error', () => checkReader(createSyncHealthReader));
  await test('R-04 clean-up: only the created row, only while untouched', () => checkCleanup(cleanupFailedImport));
  await test('R-04b importDraft: every insert checked, clean-up through the helper only', () => checkImportDraft(Import));
  await test('R-04c strict gate adapter: a read error never passes a gate', () => checkGateAdapter(V, gfc));
  await test('R-05 static pins: DRAFT-only sync path, no publish / compile / approve, no hook, no memory', () => checkStatic(srcs));

  await test('R-05b archive (owner D5): the live-writing CA-7.4 / 7.5 / 7.6 suites are moved, guarded, not deleted', () => {
    const bad = [];
    for (const n of ['test_ca74_controlled_production_sync', 'test_ca75_operational_resilience', 'test_ca76_historical_migration']) {
      if (fs.existsSync(path.join(ROOT, 'scripts', `${n}.cjs`))) bad.push(`scripts/${n}.cjs still in scripts/`);
      const p = path.join(ROOT, 'scripts/archive/ca7', `${n}.cjs`);
      if (!fs.existsSync(p)) bad.push(`${n} missing from scripts/archive/ca7 (never delete)`);
      else if (!/^\/\/ ARCHIVED[\s\S]{0,500}process\.exit\(1\);/.test(read(`scripts/archive/ca7/${n}.cjs`))) bad.push(`${n} has no refusal guard at the top`);
    }
    if (!fs.existsSync(path.join(ROOT, 'scripts/archive/ca7/README.md'))) bad.push('archive README missing');
    const wf = read('.github/workflows/ci-gates.yml');
    if (/test_ca74_controlled|test_ca75_operational|test_ca76_historical/.test(wf)) bad.push('an archived suite is referenced by the workflow');
    if (!/q CA75-RESILIENCE node scripts\/test_ca75_resilience\.cjs \|\| fail=1/.test(wf)) bad.push('CA75-RESILIENCE is not in the offline list');
    assert(bad.length === 0, bad.join('; '));
    return '3 suites archived with guards; gate in the offline list';
  });

  await test('R-06 negative controls: each mutation fails its check', async () => {
    const RSRC = read('lib/current-affairs/sync-retry.ts');
    const mR = (from, to) => loadTs('lib/current-affairs/sync-retry.ts', { src: mut(RSRC, from, to) });
    await mustFail('23505 retried', () => checkClassifier(mR("if (db === '23505') return verdict('DUPLICATE');", "if (db === '23505') return verdict('TRANSIENT');")));
    await mustFail('401 does not abort', () => checkClassifier(mR("if (s === 401) return verdict('AUTHENTICATION');", "if (s === 401) return verdict('TRANSIENT');")));
    await mustFail('gate reject retried', () => checkClassifier(mR("GATE_VALIDATION_FAILED: 'PERMANENT_VALIDATION',", "GATE_VALIDATION_FAILED: 'TRANSIENT',")));
    await mustFail('message text read', () => checkClassifier(mR('name: str(o.name),', "name: typeof o.message === 'string' && /timeout/i.test(o.message) ? 'TimeoutError' : str(o.name),")));
    await mustFail('4 attempts', () => checkBackoff(mR('maxAttempts: 3,', 'maxAttempts: 4,')));
    await mustFail('budget 20 s', () => checkBackoff(mR('maxTotalSleepMs: 10_000,', 'maxTotalSleepMs: 20_000,')));

    const SSRC = srcs.sync;
    const mS = (from, to) => loadTs('services/current-affairs-production-sync.service.ts', { src: mut(SSRC, from, to) }).CurrentAffairsProductionSyncService;
    await mustFail('no recovery check (second write)', () => checkRunner(mS('        if (checksum && canRecover && mayHaveWritten) {', '        if (false) {'), V, gfc));
    await mustFail('pre-existing row reported as recovered', () => checkRunner(mS('      const canRecover = !before.isCommitted && !before.readFailed;', '      const canRecover = true;'), V, gfc));
    await mustFail('auth not aborting', () => checkRunner(mS("      if (cls.abortRun) abort(cls.cls, `${cls.cls} on \"${payload.headline}\"`);", ''), V, gfc));
    await mustFail('no sleep budget', () => checkRunner(mS('const allowed = wait === null ? 0 : budget.take(wait);', 'const allowed = wait === null ? 0 : wait;'), V, gfc));
    await mustFail('dry run writes', () => checkRunner(mS('      if (dryRun) {\n        let gateReport;', '      if (dryRun && false) {\n        let gateReport;'), V, gfc));
    await mustFail('health says CONNECTED without a reader', () => checkHealth(mS("    let database: ProductionSyncHealthStatus['database'] = 'NOT_CHECKED';", "    let database: ProductionSyncHealthStatus['database'] = 'CONNECTED';")));
    await mustFail('NOT_USED key reported as a warning', () => checkHealth(mS("    if (switchOn && !CA_SCHEDULED_SYNC_BUILT) warnings.push('SWITCH_ON_BEFORE_ROUTE');", "    if (switchOn && !CA_SCHEDULED_SYNC_BUILT) warnings.push('SWITCH_ON_BEFORE_ROUTE');\n    if (!hasIngestionKey) warnings.push('KEY_MISSING');")));
    await mustFail('static: sync service imports the admin service', () => checkStatic({ ...srcs, sync: srcs.sync.replace("import crypto from 'crypto';", "import crypto from 'crypto';\nimport { AdminCurrentAffairsService } from '@/services/admin-current-affairs.service';") }));
    await mustFail('static: sync service writes', () => checkStatic({ ...srcs, sync: srcs.sync.replace('    return finish();\n  }', "    await (db as any).query('UPDATE public.current_affairs_articles SET status = 1');\n    return finish();\n  }") }));
    await mustFail('static: hook back in the types', () => checkStatic({ ...srcs, types: srcs.types.replace('  isHistoricalMigration?: boolean;\n  maxBatchCap?: number;', '  isHistoricalMigration?: boolean;\n  maxBatchCap?: number;\n  simulateAmbiguousTimeout?: boolean;') }));
    await mustFail('static: module memory', () => checkStatic({ ...srcs, sync: srcs.sync.replace('const realSleep', 'let lastRecordedRunReport = null;\nconst realSleep') }));

    const CSRC = srcs.cleanup;
    const mC = (from, to) => loadTs('lib/current-affairs/import-cleanup.ts', { src: mut(CSRC, from, to) }).cleanupFailedImport;
    await mustFail('clean-up delete without status', () => checkCleanup(mC("      .eq('id', articleId)\n      .eq('status', 'DRAFT')", "      .eq('id', articleId)")));
    await mustFail('clean-up without the audit check', () => checkCleanup(mC("    if ((audit.data || []).length > 0) return 'REFUSED';", '')));
    await mustFail('clean-up without the author filter', () => checkCleanup(mC("    del = author === null ? del.is('created_by', null) : del.eq('created_by', author);", '')));
    await mustFail('clean-up ignores a reviewed version', () => checkCleanup(mC(' || v.reviewed_by != null', '')));
    await mustFail('clean-up deletes by slug', () => checkCleanup(mC("      .delete()\n      .eq('id', articleId)", "      .delete()\n      .eq('slug', articleId)")));
    await mustFail('static: unguarded delete back in importDraft', () => checkStatic({ ...srcs, import: srcs.import.replace("        if (verErr || !verData) stop('version', verErr);", "        if (verErr || !verData) { await supabase.from('current_affairs_articles').delete().eq('id', articleId); stop('version', verErr); }") }));
    const ISRC = srcs.import;
    const mI = (from, to) => loadTs('services/current-affairs-import.service.ts', { src: mut(ISRC, from, to) });
    await mustFail('importDraft ignores a sources insert error', () => checkImportDraft(mI("          const { error } = await supabase.from('current_affairs_sources').insert(sInserts);\n          if (error) stop('sources', error);", "          await supabase.from('current_affairs_sources').insert(sInserts);")));

    const VSRC = srcs.validation;
    const mV = (from, to) => {
      const mod = loadTs('services/current-affairs-validation.service.ts', { src: mut(VSRC, from, to) });
      return mod.CurrentAffairsValidationService;
    };
    await mustFail('gate adapter swallows errors', () => checkGateAdapter(mV('        if (r.error) throw fail(r.error.code);', '        if (r.error) return { rows: [] };'), gfc));
    await mustFail('gate 5 read failure not typed', () => checkGateAdapter(mV('      readFailures++;\n      const msg = e instanceof Error ? e.message : String(e);\n      errors.push(`Error checking duplicate hashes: ${msg}`);', '      const msg = e instanceof Error ? e.message : String(e);\n      errors.push(`Error checking duplicate hashes: ${msg}`);'), gfc));
    return '27 mutations, each caught';
  });

  console.log(`\nCA75-RESILIENCE: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.log(`CA75-RESILIENCE crashed: ${String((e && e.stack) || e).slice(0, 2000)}`);
  process.exit(1);
});
