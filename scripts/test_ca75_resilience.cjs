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
 * CA-8.1 (owner brief 30 Dec 2026, migration 195 — the scheduled fetch):
 *   R-07 feed reader: host allow-list (https, exact host, two paths, no query / port / userinfo / redirect), IST date
 *        files, 404 / 5xx / 429 / 403 / 3xx / network / timeout / malformed / oversize / 101 items, keys + checksums
 *   R-08 scheduled run (runScheduledSync, fake feed + fake run log + the real runner and gates): batch 5, duplicate
 *        re-run 0 rows, partial batch (only item 3 retried next run), commit-then-timeout recovered once, auth / config
 *        / taxonomy ABORTED, feed failures, lock held SKIPPED with 0 reads, stale take-over, dry run 0 rows, alerts
 *        (ABORTED, 3 FAILED, no success 26 h), wall budget, run log down, rejects keyed, no leak of a planted secret
 *   R-09 cron route: 401 before anything, BOTH switches exact "true" else skipped with 0 reads, strict body, POST only
 *   R-10 static pins: no approve / compile / publish in the 5 new files, the store writes ca_sync_* only, route order,
 *        workflow (permissions {}, concurrency, every 3 h, variable gate, production URL only, one secret, no action),
 *        migration 195 (RLS, server-only grants, indexes, no SECURITY DEFINER, rollback), L-0a lists 195
 *   R-11 run-log health (OK / WARN / ALERT), checkHealth carries it, the Supabase store (23505, filters, chunks)
 *   R-12 answers and item rows hold counts / codes only (planted secret-like string as the control)
 *   R-13 negative controls for R-07 … R-12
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
        lt(c, v) {
          rec.filters.push(['lt', c, v]);
          return b;
        },
        gte(c, v) {
          rec.filters.push(['gte', c, v]);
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
    ['switch "true" with the route built (CA-8.1)', { CA_SYNC_ENABLED: 'true' }, okReader, 'HEALTHY', 'CONNECTED', 'NOT_USED', true, []],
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
    if (h.scheduledSync.built !== true) bad.push(`${label}: built must be true since CA-8.1`);
    if (dbs === 'CONNECTED' && (!h.authorlessDrafts || h.authorlessDrafts.count !== 3)) bad.push(`${label}: drafts ${JSON.stringify(h.authorlessDrafts)}`);
    if (dbs !== 'CONNECTED' && h.authorlessDrafts !== null) bad.push(`${label}: drafts must be null when not read`);
    const json = JSON.stringify(h);
    for (const v of Object.values(SECRETS).concat(['fixture-legacy-0123456789', 'fixture-host', 'supabase'])) if (json.includes(v)) bad.push(`${label}: the answer contains "${v.slice(0, 12)}…"`);
    const keys = Object.keys(h).sort().join(',');
    if (keys !== 'authorlessDrafts,database,ingestionGateway,runLog,scheduledSync,status,timestamp,validationEngine,warnings') bad.push(`${label}: keys ${keys}`);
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
  if (!/env\[CA_SYNC_SWITCH_ENV\] === 'true'/.test(sw) || !/CA_SCHEDULED_SYNC_BUILT = true as const/.test(sw)) bad.push('kill switch: exact "true" only / not built');

  const gateAdapter = srcs.validation.slice(srcs.validation.indexOf('export function createGateDbAdapter'));
  if (/catch\s*\{[\s\S]{0,80}return \{ rows: \[\] \}/.test(gateAdapter)) bad.push('the gate adapter swallows read errors');
  if (!/const activeDb = db \|\| createGateDbAdapter\(\)/.test(srcs.validation)) bad.push('runAllGates does not use the strict gate adapter');
  assert(bad.length === 0, bad.join('\n        '));
  return 'sync path · importDraft · clean-up · route · card · switch · gate adapter';
}

// ================================================================== CA-8.1 (owner brief 30 Dec 2026): scheduled fetch
// R-07 feed reader · R-08 scheduled run · R-09 route + switches · R-10 static pins (new files, workflow, migration 195)
// R-11 run-log health + Supabase store · R-12 answers and rows hold counts / codes only · R-13 negative controls

const NOW81 = Date.parse('2026-12-30T06:00:00.000Z'); // 11:30 IST, 30 Dec
const PLANTED = 'sk_live_PLANTED_SECRET_0123456789';

/** fake fetch: routes[url] = { status, body, headers, throwName, hang, chunks } | function(callNo) → same */
function makeFetch(routes) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    let r = routes[url];
    if (typeof r === 'function') r = r(calls.filter((c) => c.url === url).length);
    if (!r) r = { status: 404, body: '' };
    if (r.throwName) throw Object.assign(new Error('net'), { name: r.throwName });
    if (r.hang) {
      return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    }
    const headers = r.headers || {};
    const res = { status: r.status, headers: { get: (n) => (Object.prototype.hasOwnProperty.call(headers, n.toLowerCase()) ? String(headers[n.toLowerCase()]) : null) } };
    if (r.chunks) {
      let i = 0;
      res.body = { getReader: () => ({ read: async () => (i < r.chunks.length ? { done: false, value: r.chunks[i++] } : { done: true }), cancel: async () => {} }) };
    } else res.text = async () => r.body;
    return res;
  };
  fn.calls = calls;
  return fn;
}

/** in-memory run log with the 195 semantics (one RUNNING row; item key unique for the final outcomes) */
function makeLogStore(clock, { failStart = false } = {}) {
  const runs = [];
  const items = [];
  let n = 0;
  const calls = [];
  const FINAL = ['DRAFT_CREATED', 'REJECTED', 'DUPLICATE'];
  const iso = () => new Date(clock()).toISOString();
  const s = {
    runs,
    items,
    calls,
    async markStale(cutoff) {
      calls.push('markStale');
      if (failStart) throw Object.assign(new Error('x'), { dbCode: '42P01' });
      let k = 0;
      for (const r of runs) if (r.status === 'RUNNING' && r.started_at < cutoff) Object.assign(r, { status: 'STALE', ended_at: iso(), error_code: 'STALE_TAKEN_OVER' }), k++;
      return k;
    },
    async startRun(trigger, dryRun) {
      calls.push('startRun');
      if (runs.some((r) => r.status === 'RUNNING')) return { ok: false, lockHeld: true };
      const id = `run-${++n}`;
      runs.unshift({ id, started_at: iso(), ended_at: null, trigger, status: 'RUNNING', dry_run: dryRun, error_code: null, ...countsZero() });
      return { ok: true, runId: id };
    },
    async logSkipped(trigger, dryRun, code) {
      calls.push('logSkipped');
      runs.unshift({ id: `run-${++n}`, started_at: iso(), ended_at: iso(), trigger, status: 'SKIPPED', dry_run: dryRun, error_code: code, ...countsZero() });
    },
    async decidedKeys(feed, keys) {
      calls.push('decidedKeys');
      const set = new Set();
      for (const it of items) if (it.feed === feed && keys.includes(it.external_key) && FINAL.includes(it.outcome)) set.add(`${it.external_key}|${it.payload_checksum}`);
      return set;
    },
    async writeItem(runId, row) {
      calls.push('writeItem');
      if (FINAL.includes(row.outcome) && items.some((x) => FINAL.includes(x.outcome) && x.feed === row.feed && x.external_key === row.external_key && x.payload_checksum === row.payload_checksum)) return { duplicateKey: true };
      items.push({ run_id: runId, ...row });
      return { duplicateKey: false };
    },
    async finishRun(runId, status, counts, code) {
      calls.push('finishRun');
      const r = runs.find((x) => x.id === runId && x.status === 'RUNNING');
      if (!r) throw new Error('not running');
      Object.assign(r, counts, { status, ended_at: iso(), error_code: code });
    },
    async purgeBefore(cutoff) {
      calls.push('purgeBefore');
      const keep = runs.filter((r) => !(r.started_at < cutoff && r.status !== 'RUNNING'));
      const gone = runs.length - keep.length;
      runs.splice(0, runs.length, ...keep);
      return gone;
    },
    async recentRuns(since, limit) {
      return runs.filter((r) => r.started_at >= since).slice(0, limit);
    },
    async lastSuccessAt() {
      const r = runs.find((x) => !x.dry_run && (x.status === 'COMPLETED' || x.status === 'PARTIAL'));
      return r ? r.started_at : null;
    },
    async oldestRunAt() {
      return runs.length ? runs[runs.length - 1].started_at : null;
    },
  };
  return s;
}
function countsZero() {
  return { inspected: 0, drafted: 0, recovered: 0, duplicates: 0, rejected: 0, failed: 0, retries: 0, rejected_adapter: 0, rejected_gate1: 0, rejected_gate2: 0, rejected_gate3: 0, rejected_gate4: 0, gate_read_failures: 0, feed_files_read: 0 };
}

/** one scheduled-run world: feed routes, run log, gate DB, fake importer */
function world81(M, { latest, today, yesterday, plan, clockStep = 0, storeOpts, maps, V, gfc } = {}) {
  let t = NOW81;
  const clock = () => (t += clockStep);
  const F = M.feed;
  const urls = F.feedFileUrls(NOW81);
  const routes = {};
  const put = (u, v) => {
    if (v === undefined) return;
    routes[u] = typeof v === 'function' || (v && typeof v === 'object' && !Array.isArray(v)) ? v : { status: 200, body: JSON.stringify(v) };
  };
  put(urls[0].url, latest);
  put(urls[1].url, today);
  put(urls[2].url, yesterday);
  const fetchImpl = makeFetch(routes);
  const log = makeLogStore(() => t, storeOpts);
  const gateStore = makeStore();
  const imp = makeImporter(gateStore, V, gfc, plan);
  let mapsCalls = 0;
  const sleeps = [];
  const deps = {
    store: log,
    fetchImpl,
    resolveMaps: async () => {
      mapsCalls++;
      if (maps instanceof Error) throw maps;
      return maps || { taxonomyNodeId: TAX, examIdMap: { 'ssc-cgl': EXAM } };
    },
    now: clock,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    random: () => 0.5,
    db: gateStore.db,
    importDraft: imp.importDraft,
  };
  return {
    deps,
    log,
    imp,
    fetchImpl,
    urls,
    sleeps,
    gateStore,
    get mapsCalls() {
      return mapsCalls;
    },
    run: (input = { trigger: 'schedule', dryRun: false }) => M.sched.runScheduledSync(input, deps),
    advance(ms) {
      t += ms;
    },
  };
}

const items81 = (from, to, over = {}) => Array.from({ length: to - from + 1 }, (_, i) => feedItem(from + i, over));
const ANSWER_KEYS = 'alert,alertReasons,counts,dryRun,errorCode,level,ok,status,trigger';

/** R-12: an answer / row set holds counts and codes only (no headline, link, host, id, or the planted string) */
function checkNoLeak(label, answer, rows, items) {
  const bad = [];
  const blob = JSON.stringify({ answer, rows });
  const needles = [PLANTED, 'pages.dev', 'http', 'thehindu', 'ca75-fixture-', 'fixture headline'];
  for (const it of items || []) needles.push(it.title.slice(0, 30), it.link);
  for (const nd of needles) if (nd && blob.includes(nd)) bad.push(`${label}: leaks "${String(nd).slice(0, 24)}"`);
  if (answer && Object.keys(answer).sort().join(',') !== ANSWER_KEYS) bad.push(`${label}: answer keys ${Object.keys(answer).sort().join(',')}`);
  if (answer && answer.counts) for (const [k, v] of Object.entries(answer.counts)) if (!Number.isInteger(v) || v < 0) bad.push(`${label}: count ${k}=${v}`);
  if (answer && answer.errorCode !== null && !/^[A-Z0-9_]{1,64}$/.test(answer.errorCode)) bad.push(`${label}: code ${answer.errorCode}`);
  const ITEM_KEYS = 'article_id,attempts,error_code,external_key,feed,gate,outcome,payload_checksum,recovered,run_id';
  for (const r of rows || []) if (Object.keys(r).sort().join(',') !== ITEM_KEYS) bad.push(`${label}: item row keys ${Object.keys(r).sort().join(',')}`);
  if (bad.length) throw new Error(bad.join('\n        '));
}

async function checkFeed(F) {
  const bad = [];
  const H = F.CA_FEED_HOST;
  if (H !== 'courage-library-news-feed.pages.dev') bad.push(`host ${H}`);
  if (F.CA_FEED_MAX_BYTES !== 262144 || F.CA_FEED_MAX_ITEMS !== 100) bad.push('limits');
  const ok = [`https://${H}/latest.json`, `https://${H}/date/30122026.json`, `https://${H}/date/01012027.json`];
  const no = [
    `http://${H}/latest.json`,
    `https://${H}.evil.test/latest.json`,
    `https://evil.test/${H}/latest.json`,
    `https://x.${H}/latest.json`,
    `https://${H}:8443/latest.json`,
    `https://u:p@${H}/latest.json`,
    `https://${H}/latest.json?x=1`,
    `https://${H}/latest.json#a`,
    `https://${H}/category/national.json`,
    `https://${H}/latest.json/`,
    `https://${H}/date/32122026.json`,
    `https://${H}/date/3012202.json`,
    `https://${H}/../latest.json`,
    `https://${H.toUpperCase()}/latest.json`,
    `https://${H}/%6catest.json`,
  ];
  for (const u of ok) if (!F.isAllowedFeedUrl(u)) bad.push(`refused ${u}`);
  for (const u of no) if (F.isAllowedFeedUrl(u)) bad.push(`allowed ${u}`);
  // IST dates: 18:29Z is still 29 Dec in India; 18:31Z is 30 Dec
  const a = F.istDateKeys(Date.parse('2026-12-29T18:29:00Z'));
  const b = F.istDateKeys(Date.parse('2026-12-29T18:31:00Z'));
  if (a.today !== '29122026' || a.yesterday !== '28122026' || b.today !== '30122026' || b.yesterday !== '29122026') bad.push(`IST ${JSON.stringify([a, b])}`);
  const files = F.feedFileUrls(NOW81).map((x) => `${x.kind}:${x.url.replace(`https://${H}`, '')}`);
  if (files.join(' ') !== 'latest:/latest.json date:/date/30122026.json date:/date/29122026.json') bad.push(`files ${files}`);

  const L = `https://${H}/latest.json`;
  const D = `https://${H}/date/30122026.json`;
  const code = async (kind, url, route, timeout) => {
    const f = makeFetch({ [url]: route });
    try {
      const r = await F.fetchFeedFile(kind, url, f, timeout);
      return { r, f };
    } catch (e) {
      return { err: e.errorCode || `THREW:${e.name}`, status: e.status, f };
    }
  };
  const two = [feedItem(1), feedItem(2)];
  let x = await code('latest', L, { status: 200, body: JSON.stringify(two) });
  if (!x.r || x.r.length !== 2) bad.push(`200: ${JSON.stringify(x.err)}`);
  if (x.f.calls[0].init.redirect !== 'manual' || x.f.calls[0].init.method !== 'GET') bad.push('fetch must be GET with redirect: manual');
  const expect = [
    ['latest 404', 'latest', L, { status: 404, body: '' }, 'FEED_NOT_FOUND'],
    ['latest 500', 'latest', L, { status: 500, body: '' }, 'FEED_UNAVAILABLE'],
    ['latest 429', 'latest', L, { status: 429, body: '' }, 'FEED_UNAVAILABLE'],
    ['latest 403', 'latest', L, { status: 403, body: '' }, 'FEED_HTTP_ERROR'],
    ['latest 301', 'latest', L, { status: 301, body: '', headers: { location: 'https://evil.test/' } }, 'FEED_REDIRECT'],
    ['date 302', 'date', D, { status: 302, body: '' }, 'FEED_REDIRECT'],
    ['network', 'latest', L, { throwName: 'TypeError' }, 'FEED_UNAVAILABLE'],
    ['timeout', 'latest', L, { hang: true }, 'FEED_TIMEOUT'],
    ['malformed', 'latest', L, { status: 200, body: '{"items": [' }, 'FEED_MALFORMED'],
    ['object', 'latest', L, { status: 200, body: '{"items": []}' }, 'FEED_MALFORMED'],
    ['bad item', 'latest', L, { status: 200, body: JSON.stringify([{ ...feedItem(1), title: 7 }]) }, 'FEED_MALFORMED'],
    ['no id', 'latest', L, { status: 200, body: JSON.stringify([{ ...feedItem(1), id: '' }]) }, 'FEED_MALFORMED'],
    ['101 items', 'latest', L, { status: 200, body: JSON.stringify(items81(1, 101)) }, 'FEED_TOO_MANY_ITEMS'],
    ['oversize (content-length)', 'latest', L, { status: 200, body: '[]', headers: { 'content-length': '262145' } }, 'FEED_OVERSIZE'],
    ['oversize (bytes read)', 'latest', L, { status: 200, chunks: [new Uint8Array(200 * 1024), new Uint8Array(57 * 1024)] }, 'FEED_OVERSIZE'],
    ['oversize (text)', 'latest', L, { status: 200, body: '[' + ' '.repeat(262144) + ']' }, 'FEED_OVERSIZE'],
  ];
  for (const [label, kind, url, route, want] of expect) {
    const y = await code(kind, url, route, 50);
    if (y.err !== want) bad.push(`${label}: ${y.err || 'no error'} (want ${want})`);
    if (y.err && JSON.stringify({ e: y.err, s: y.status }).includes(H)) bad.push(`${label}: error carries the host`);
  }
  x = await code('date', D, { status: 404, body: '' });
  if (x.r !== null || x.err) bad.push(`date 404 must be "no file yet" (null): ${x.err}`);
  x = await code('latest', `https://${H}/latest.json?x=1`, { status: 200, body: '[]' });
  if (x.err !== 'FEED_URL_REFUSED' || x.f.calls.length !== 0) bad.push('a refused URL must not be fetched');
  x = await code('latest', L, { status: 200, chunks: [new TextEncoder().encode(JSON.stringify(two))] });
  if (!x.r || x.r.length !== 2) bad.push('streamed body under the cap');
  if (!F.feedErrorAborts(new F.FeedError('FEED_NOT_FOUND')) || F.feedErrorAborts(new F.FeedError('FEED_MALFORMED')) || !F.feedErrorRetryable(new F.FeedError('FEED_TIMEOUT')) || F.feedErrorRetryable(new F.FeedError('FEED_OVERSIZE'))) bad.push('abort / retry classes');

  // keys and checksums: sha256 hex, stable across key order, change with content, never the text
  const it = feedItem(9);
  const reordered = Object.fromEntries(Object.entries(it).reverse());
  if (F.payloadChecksumOf(it) !== F.payloadChecksumOf(reordered)) bad.push('checksum depends on key order');
  if (F.payloadChecksumOf(it) === F.payloadChecksumOf({ ...it, summary: [...it.summary, 'x'] })) bad.push('checksum ignores content');
  if (!/^[0-9a-f]{64}$/.test(F.externalKeyOf(it)) || !/^[0-9a-f]{64}$/.test(F.payloadChecksumOf(it))) bad.push('key / checksum shape');
  if (F.externalKeyOf(it) !== require('crypto').createHash('sha256').update(it.id).digest('hex')) bad.push('external key is not sha256(id)');
  assert(bad.length === 0, bad.join('\n        '));
  return `${ok.length} allowed / ${no.length} refused URLs · IST dates · ${expect.length + 4} fetch cases · keys`;
}

// CA-8.1 D-CAT (owner 30 Dec 2026): the scheduled feed's FIXED category allow-list; unknown categories stay rejected
const DCAT_OWNER = {
  'state-affairs': 'STATE_SPECIFIC', 'defense-security': 'DEFENCE', judiciary: 'NATIONAL', polity: 'NATIONAL', education: 'NATIONAL',
  health: 'NATIONAL', technology: 'SCIENCE_TECH', science: 'SCIENCE_TECH', finance: 'ECONOMY', economy: 'ECONOMY',
  'government-schemes': 'GOVT_SCHEMES', international: 'INTERNATIONAL', environment: 'ENVIRONMENT', national: 'NATIONAL',
  sports: 'SPORTS', world: 'INTERNATIONAL', // owner correction 30 Dec 2026
  'science-technology': 'SCIENCE_TECH', 'art-culture': 'NATIONAL', agriculture: 'ECONOMY', politiy: 'NATIONAL', banking: 'ECONOMY', // owner #175 after the 30-day survey
};
const DCAT_UNKNOWN = ['general', 'cricket', 'global', 'business', 'science-tech', 'art & culture', 'defence', 'politics', 'awards', 'national-news', 'STATE_SPECIFIC', 'horoscope', 'state affairs', 'toString', '__proto__', 'constructor', 'hasOwnProperty'];
async function checkCategoryAllow(M, V, gfc, A, s) {
  const bad = [];
  const list = A.CA_FEED_CATEGORY_ALLOWLIST;
  const sorted = (o) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]));
  if (!list || sorted(list) !== sorted(DCAT_OWNER)) bad.push(`allow-list is not exactly the owner's 21 aliases: ${list && sorted(list)}`);
  if (list && !Object.isFrozen(list)) bad.push('allow-list not frozen');
  const Ad = A.CurrentAffairsFeedAdapter;
  for (const [k, cat] of Object.entries(DCAT_OWNER)) {
    for (const raw of [k, ` ${k.toUpperCase()} `]) {
      const r = Ad.mapCategory(raw, list);
      if (r.category !== cat) bad.push(`${JSON.stringify(raw)} → ${r.category || r.error} (want ${cat})`);
    }
  }
  for (const u of DCAT_UNKNOWN) {
    const r = Ad.mapCategory(u, list);
    if (r.category || !/^CATEGORY_NOT_ALLOWED/.test(r.error || '')) bad.push(`unknown ${JSON.stringify(u)} accepted (${r.category})`);
  }
  // the manual import keeps its own map (no allow-list passed)
  if (Ad.mapCategory('global').category !== 'INTERNATIONAL' || Ad.mapCategory('state-affairs').category) bad.push('the manual path changed');
  const ok = Ad.transform(feedItem(1, { primaryCategory: 'state-affairs' }), { categoryAllowList: list, defaultTaxonomyNodeId: '00000000-0000-4000-8000-000000000001' });
  if (!ok.success || ok.payload.category !== 'STATE_SPECIFIC') bad.push(`transform state-affairs: ${ok.success} ${ok.payload && ok.payload.category} ${ok.errors}`);
  const no = Ad.transform(feedItem(1, { primaryCategory: 'business' }), { categoryAllowList: list, defaultTaxonomyNodeId: '00000000-0000-4000-8000-000000000001' });
  if (no.success || !no.errors.some((e) => /^CATEGORY_NOT_ALLOWED/.test(e))) bad.push('transform business accepted under the allow-list');
  // end to end: the scheduled run drafts the listed categories and rejects (ADAPTER) a category only CATEGORY_MAP knows
  const w = world81(M, { V, gfc, latest: [feedItem(1, { primaryCategory: 'state-affairs' }), feedItem(2, { primaryCategory: 'sports' }), feedItem(3, { primaryCategory: 'politiy' }), feedItem(4, { primaryCategory: 'general' }), feedItem(5, { primaryCategory: 'business' })] });
  const a = await w.run();
  const gates = w.log.items.map((i) => `${i.outcome}:${i.gate}`).join(',');
  if (a.status !== 'COMPLETED' || a.counts.drafted !== 3 || a.counts.rejected !== 2 || a.counts.rejected_adapter !== 2 || (gates.match(/REJECTED:ADAPTER/g) || []).length !== 2) bad.push(`run: ${a.status} ${JSON.stringify(a.counts)} ${gates}`);
  if (!/categoryAllowList: CA_FEED_CATEGORY_ALLOWLIST,/.test(s.sched)) bad.push('the scheduled sync does not pass the allow-list');
  if (!/categoryAllowList: options\.categoryAllowList,/.test(s.prod)) bad.push('syncBatch does not hand the allow-list to the adapter');
  assert(bad.length === 0, bad.join('\n        '));
  return `21 aliases (+ case / spaces) · ${DCAT_UNKNOWN.length} unknown rejected · manual path unchanged · run 3 drafted / 2 ADAPTER`;
}

async function checkScheduled(M, V, gfc) {
  const bad = [];
  const W = (o) => world81(M, { V, gfc, ...o });
  const keysOf = (w) => w.log.items.map((i) => i.outcome).join(',');

  // a. first run: 5 of 7 drafted; second: the other 2; third and fourth: nothing new (0 rows, 0 writes)
  let w = W({ latest: items81(1, 7) });
  let a = await w.run();
  if (a.status !== 'COMPLETED' || a.counts.drafted !== 5 || a.counts.inspected !== 5 || w.imp.writes !== 5 || w.log.items.length !== 5 || a.alert) bad.push(`a1: ${a.status} ${JSON.stringify(a.counts)} writes ${w.imp.writes}`);
  checkNoLeak('a1', a, w.log.items, items81(1, 7));
  a = await w.run();
  if (a.counts.drafted !== 2 || w.imp.writes !== 7 || w.log.items.length !== 7) bad.push(`a2: ${JSON.stringify(a.counts)} writes ${w.imp.writes}`);
  const before = w.log.items.length;
  a = await w.run();
  const a4 = await w.run();
  if (a.status !== 'COMPLETED' || a.counts.inspected !== 0 || a4.counts.inspected !== 0 || w.imp.writes !== 7 || w.log.items.length !== before || w.imp.calls !== 7) bad.push(`duplicate re-run must write 0 rows: ${a.counts.inspected} / ${w.log.items.length - before} rows / ${w.imp.writes} writes`);
  if (w.log.runs.filter((r) => r.status === 'RUNNING').length !== 0) bad.push('a RUNNING row is left behind');

  // b. partial batch: item 3 fails transiently on every attempt → PARTIAL, 4 drafts + 1 FAILED; the next run retries only item 3
  let failing = true;
  w = W({ latest: items81(1, 5), plan: (n, p) => (failing && /number 3 /.test(p.headline) ? { throw: Object.assign(new Error('x'), { code: '08006' }) } : null) });
  a = await w.run();
  if (a.status !== 'PARTIAL' || a.errorCode !== 'ITEMS_FAILED' || a.counts.drafted !== 4 || a.counts.failed !== 1 || a.counts.retries !== 2 || keysOf(w) !== 'DRAFT_CREATED,DRAFT_CREATED,FAILED,DRAFT_CREATED,DRAFT_CREATED') bad.push(`b1: ${a.status}/${a.errorCode} ${JSON.stringify(a.counts)} ${keysOf(w)}`);
  if (JSON.stringify(w.sleeps) !== '[2000,6000]') bad.push(`b1 sleeps ${JSON.stringify(w.sleeps)}`);
  const failedRow = w.log.items.find((i) => i.outcome === 'FAILED');
  if (!failedRow || failedRow.attempts !== 3 || failedRow.error_code !== 'IMPORT_THREW' || failedRow.article_id !== null) bad.push(`b1 failed row ${JSON.stringify(failedRow)}`);
  failing = false;
  const calls1 = w.imp.calls;
  a = await w.run();
  if (a.status !== 'COMPLETED' || a.counts.inspected !== 1 || a.counts.drafted !== 1 || w.imp.calls !== calls1 + 1 || w.imp.writes !== 5) bad.push(`b2: next run must retry only item 3: ${JSON.stringify(a.counts)} calls ${w.imp.calls - calls1}`);

  // c. commit, then timeout: recovered, written once
  w = W({ latest: items81(1, 1), plan: (n) => (n === 1 ? { commitThenThrow: Object.assign(new Error('t'), { name: 'AbortError' }) } : null) });
  a = await w.run();
  const rec = w.log.items[0];
  if (a.status !== 'COMPLETED' || a.counts.drafted !== 1 || a.counts.recovered !== 1 || w.imp.writes !== 1 || !rec || rec.outcome !== 'DRAFT_CREATED' || rec.recovered !== true || !rec.article_id) bad.push(`c: ${JSON.stringify(a.counts)} writes ${w.imp.writes} ${JSON.stringify(rec)}`);

  // d. auth / config → ABORTED at once, 0 writes, alert
  w = W({ latest: items81(1, 3), plan: () => ({ fail: { errorCode: 'UNAUTHENTICATED', error: 'x' } }) });
  a = await w.run();
  if (a.status !== 'ABORTED' || a.errorCode !== 'AUTHENTICATION' || w.imp.writes !== 0 || w.imp.calls !== 1 || !a.alert || !a.alertReasons.includes('LAST_RUN_ABORTED')) bad.push(`d1: ${a.status}/${a.errorCode} calls ${w.imp.calls} alert ${a.alert}`);
  w = W({ latest: items81(1, 3), maps: Object.assign(new Error('m'), { errorCode: 'TAXONOMY_UNRESOLVED' }) });
  a = await w.run();
  if (a.status !== 'ABORTED' || a.errorCode !== 'TAXONOMY_UNRESOLVED' || w.fetchImpl.calls.length !== 0 || w.imp.calls !== 0 || !a.alert) bad.push(`d2 taxonomy: ${a.status}/${a.errorCode} fetches ${w.fetchImpl.calls.length}`);

  // e. feed failures
  const feedCases = [
    ['404', { status: 404, body: '' }, 'ABORTED', 'FEED_NOT_FOUND', 1, true],
    ['redirect', { status: 301, body: '' }, 'ABORTED', 'FEED_REDIRECT', 1, true],
    ['500', { status: 500, body: '' }, 'FAILED', 'FEED_UNAVAILABLE', 3, false],
    ['timeout', { hang: true }, 'FAILED', 'FEED_TIMEOUT', 3, false],
    ['malformed', { status: 200, body: 'not json' }, 'FAILED', 'FEED_MALFORMED', 1, false],
    ['oversize', { status: 200, body: '[]', headers: { 'content-length': '999999' } }, 'FAILED', 'FEED_OVERSIZE', 1, false],
  ];
  for (const [label, route, st, codeWant, latestCalls, alertWant] of feedCases) {
    w = W({ latest: route });
    // the 10 s fetch timeout itself is proved in R-07 (the reader's AbortController); here the fetch rejects AbortError
    if (label === 'timeout') w.deps.fetchImpl = makeFetch({ [w.urls[0].url]: { throwName: 'AbortError' } });
    a = await w.run();
    const lc = w.deps.fetchImpl.calls.filter((c) => c.url === w.urls[0].url).length;
    if (a.status !== st || a.errorCode !== codeWant || lc !== latestCalls || w.imp.calls !== 0 || a.alert !== alertWant) bad.push(`e ${label}: ${a.status}/${a.errorCode} latest fetches ${lc} alert ${a.alert} (want ${st}/${codeWant}/${latestCalls}/${alertWant})`);
    if (st !== 'ABORTED' && w.deps.fetchImpl.calls.length !== latestCalls + 2) bad.push(`e ${label}: the date files must still be tried`);
  }
  // latest down, today's date file up → PARTIAL with drafts
  w = W({ latest: { status: 503, body: '' }, today: items81(1, 2) });
  a = await w.run();
  if (a.status !== 'PARTIAL' || a.errorCode !== 'FEED_UNAVAILABLE' || a.counts.drafted !== 2 || a.counts.feed_files_read !== 1) bad.push(`e latest-down: ${a.status}/${a.errorCode} ${JSON.stringify(a.counts)}`);
  // today's file not there yet (404) is normal; same item in latest and a date file is read once
  w = W({ latest: items81(1, 2), today: { status: 404, body: '' }, yesterday: items81(2, 3) });
  a = await w.run();
  if (a.status !== 'COMPLETED' || a.counts.inspected !== 3 || a.counts.feed_files_read !== 2) bad.push(`e merge: ${a.status} ${JSON.stringify(a.counts)}`);

  // f. lock held → SKIPPED, nothing read; a stale RUNNING row is taken over
  w = W({ latest: items81(1, 2) });
  await w.log.startRun('schedule', false);
  w.advance(60 * 1000);
  a = await w.run();
  if (a.status !== 'SKIPPED' || a.errorCode !== 'LOCK_HELD' || w.fetchImpl.calls.length !== 0 || w.mapsCalls !== 0 || w.imp.calls !== 0 || !w.log.runs.some((r) => r.status === 'SKIPPED' && r.error_code === 'LOCK_HELD')) bad.push(`f lock: ${a.status}/${a.errorCode} fetches ${w.fetchImpl.calls.length}`);
  w.advance(11 * 60 * 1000);
  a = await w.run();
  if (a.status !== 'COMPLETED' || !w.log.runs.some((r) => r.status === 'STALE') || a.counts.drafted !== 2) bad.push(`f stale: ${a.status} ${w.log.runs.map((r) => r.status)}`);

  // g. dry run: gates only — no draft, no item row (not even for a reject); the run row says dry_run
  w = W({ latest: [...items81(1, 3), feedItem(4, { primaryCategory: 'horoscope' })] });
  a = await w.run({ trigger: 'manual', dryRun: true });
  if (a.status !== 'COMPLETED' || a.counts.drafted !== 3 || a.counts.rejected !== 1 || w.imp.calls !== 0 || w.gateStore.versions.length !== 0 || w.log.items.length !== 0 || !w.log.runs[0].dry_run || w.log.runs[0].trigger !== 'manual') bad.push(`g dry run: ${a.status} imports ${w.imp.calls} rows ${w.log.items.length}`);

  // h. alerts: 3 FAILED in a row; no success in 26 h once the log is older than 26 h
  w = W({ latest: { status: 500, body: '' } });
  const h1 = await w.run();
  w.advance(3 * 3600 * 1000);
  const h2 = await w.run();
  w.advance(3 * 3600 * 1000);
  const h3 = await w.run();
  if (h1.alert || h2.alert || !h3.alert || !h3.alertReasons.includes('FAILED_3_IN_A_ROW')) bad.push(`h 3 failed: ${h1.alert}/${h2.alert}/${h3.alert} ${h3.alertReasons}`);
  w = W({ latest: [] });
  w.log.runs.push({ id: 'old', started_at: new Date(NOW81 - 30 * 3600 * 1000).toISOString(), ended_at: new Date(NOW81 - 30 * 3600 * 1000).toISOString(), trigger: 'schedule', status: 'FAILED', dry_run: false, error_code: 'FEED_UNAVAILABLE', ...countsZero() });
  a = await w.run({ trigger: 'manual', dryRun: true });
  if (!a.alert || !a.alertReasons.includes('NO_SUCCESS_26H')) bad.push(`h no success 26 h: ${a.alertReasons}`);
  a = await w.run();
  if (a.alert || a.status !== 'COMPLETED') bad.push(`h a real COMPLETED run clears it: ${a.alertReasons}`);

  // i. wall budget: the clock passes the deadline after 2 items → PARTIAL, the rest not logged (a later run)
  w = W({ latest: items81(1, 5), clockStep: 0 });
  const origImport = w.deps.importDraft;
  w.deps.importDraft = async (...args) => {
    const r = await origImport(...args);
    w.advance(20 * 1000);
    return r;
  };
  a = await w.run();
  if (a.status !== 'PARTIAL' || a.errorCode !== 'WALL_BUDGET' || a.counts.drafted !== 3 || w.log.items.length !== 3) bad.push(`i wall: ${a.status}/${a.errorCode} ${JSON.stringify(a.counts)} rows ${w.log.items.length}`);

  // j. run log unavailable → ABORTED, nothing read
  w = W({ latest: items81(1, 2), storeOpts: { failStart: true } });
  a = await w.run();
  if (a.status !== 'ABORTED' || a.errorCode !== 'RUN_LOG_UNAVAILABLE' || !a.alert || w.fetchImpl.calls.length !== 0 || w.imp.calls !== 0) bad.push(`j: ${a.status}/${a.errorCode}`);

  // k. rejects: an unknown category (ADAPTER) and a gate reject are decided once and keyed; a changed item gets one new look
  w = W({ latest: [feedItem(1, { primaryCategory: 'horoscope' }), feedItem(2, { link: 'ftp://not-https.example/x' })] });
  a = await w.run();
  const gates = w.log.items.map((i) => `${i.outcome}:${i.gate}`).join(',');
  if (a.status !== 'COMPLETED' || a.counts.rejected !== 2 || a.counts.rejected_adapter < 1 || !/REJECTED:ADAPTER/.test(gates) || a.alert) bad.push(`k: ${a.status} ${JSON.stringify(a.counts)} ${gates}`);
  a = await w.run();
  if (a.counts.inspected !== 0) bad.push('k: a rejected item was picked again');
  w = W({ latest: items81(1, 1) });
  await w.run();
  w.deps.fetchImpl = makeFetch({ [w.urls[0].url]: { status: 200, body: JSON.stringify([feedItem(1, { summary: [...feedItem(1).summary, 'Fixture point four: a late correction to the item.'] })]) } });
  a = await w.run();
  if (a.counts.inspected !== 1 || a.counts.duplicates !== 1 || w.imp.writes !== 1 || w.log.items[1].outcome !== 'DUPLICATE' || w.log.items[1].gate !== 'GATE_5') bad.push(`k changed item: ${JSON.stringify(a.counts)} writes ${w.imp.writes}`);

  // l. a planted secret-like string in the feed never reaches the answer or a row
  w = W({ latest: [feedItem(1, { title: `CA75 fixture headline ${PLANTED} about a national scheme`, link: `https://www.thehindu.com/${PLANTED}/a.ece` }), feedItem(2)] });
  a = await w.run();
  checkNoLeak('l', a, w.log.items, [feedItem(2)]);

  assert(bad.length === 0, bad.join('\n        '));
  return 'first run 5/7 · re-run 0 rows · partial + retry only item 3 · recovered once · ABORTED auth / taxonomy · 404 / redirect / 500 / timeout / malformed / oversize · lock / stale · dry run 0 rows · alerts · wall budget · log down · rejects keyed · no leak';
}

async function checkRoute(loadRoute) {
  const bad = [];
  const { NextRequest } = require('next/server');
  const SECRET = 'fixture-cron-secret-0123456789';
  const calls = { run: 0, store: 0, maps: 0, last: null };
  const R = loadRoute(calls);
  const origLog = console.log;
  if (typeof R.POST !== 'function' || R.GET || R.PUT || R.DELETE || R.PATCH) bad.push('POST only');
  const req = (headers, body) => new NextRequest('https://couragelibrary.in/api/cron/ca-sync', { method: 'POST', headers, body });
  const saved = { CRON_SECRET: process.env.CRON_SECRET, CA_SYNC_ENABLED: process.env.CA_SYNC_ENABLED };
  const set = (env) => {
    for (const k of Object.keys(saved)) delete process.env[k];
    Object.assign(process.env, env);
  };
  const good = JSON.stringify({ trigger: 'schedule', dryRun: false });
  const auth = { authorization: `Bearer ${SECRET}` };
  try {
    const cases = [
      ['no auth', { CRON_SECRET: SECRET, CA_SYNC_ENABLED: 'true' }, { 'x-ca-sync-switch': 'true' }, good, 401, null],
      ['wrong secret', { CRON_SECRET: SECRET, CA_SYNC_ENABLED: 'true' }, { authorization: 'Bearer nope', 'x-ca-sync-switch': 'true' }, good, 401, null],
      ['short secret', { CRON_SECRET: 'short', CA_SYNC_ENABLED: 'true' }, { authorization: 'Bearer short', 'x-ca-sync-switch': 'true' }, good, 401, null],
      ['worker switch off', { CRON_SECRET: SECRET }, { ...auth, 'x-ca-sync-switch': 'true' }, good, 200, 'SWITCH_OFF'],
      ['worker switch TRUE', { CRON_SECRET: SECRET, CA_SYNC_ENABLED: 'TRUE' }, { ...auth, 'x-ca-sync-switch': 'true' }, good, 200, 'SWITCH_OFF'],
      ['repo switch missing', { CRON_SECRET: SECRET, CA_SYNC_ENABLED: 'true' }, { ...auth }, good, 200, 'SWITCH_OFF'],
      ['repo switch "TRUE"', { CRON_SECRET: SECRET, CA_SYNC_ENABLED: 'true' }, { ...auth, 'x-ca-sync-switch': 'TRUE' }, good, 200, 'SWITCH_OFF'],
      ['repo switch "1"', { CRON_SECRET: SECRET, CA_SYNC_ENABLED: 'true' }, { ...auth, 'x-ca-sync-switch': '1' }, good, 200, 'SWITCH_OFF'],
      ['both off, bad body', { CRON_SECRET: SECRET }, { ...auth }, 'garbage', 200, 'SWITCH_OFF'],
      ['bad body', { CRON_SECRET: SECRET, CA_SYNC_ENABLED: 'true' }, { ...auth, 'x-ca-sync-switch': 'true' }, '{"trigger":"qa","dryRun":false}', 400, null],
      ['extra key', { CRON_SECRET: SECRET, CA_SYNC_ENABLED: 'true' }, { ...auth, 'x-ca-sync-switch': 'true' }, '{"trigger":"manual","dryRun":true,"x":1}', 400, null],
      ['dryRun not boolean', { CRON_SECRET: SECRET, CA_SYNC_ENABLED: 'true' }, { ...auth, 'x-ca-sync-switch': 'true' }, '{"trigger":"manual","dryRun":"true"}', 400, null],
    ];
    for (const [label, env, headers, body, st, skipped] of cases) {
      set(env);
      console.log = () => {};
      const res = await R.POST(req(headers, body)).finally(() => (console.log = origLog));
      const j = await res.json().catch(() => ({}));
      if (res.status !== st || (skipped && j.skipped !== skipped) || (!skipped && j.skipped)) bad.push(`${label}: ${res.status} ${JSON.stringify(j)}`);
      if (calls.run || calls.store || calls.maps) bad.push(`${label}: something was read (run ${calls.run}, store ${calls.store}, maps ${calls.maps})`);
    }
    set({ CRON_SECRET: SECRET, CA_SYNC_ENABLED: 'true' });
    console.log = () => {};
    const res = await R.POST(req({ ...auth, 'x-ca-sync-switch': 'true' }, JSON.stringify({ trigger: 'manual', dryRun: true }))).finally(() => (console.log = origLog));
    const j = await res.json();
    if (res.status !== 200 || calls.run !== 1 || JSON.stringify(calls.last) !== '{"trigger":"manual","dryRun":true}' || j.status !== 'COMPLETED' || res.headers.get('cache-control') !== 'no-store') bad.push(`both on: ${res.status} runs ${calls.run} ${JSON.stringify(calls.last)}`);
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  assert(bad.length === 0, bad.join('\n        '));
  return '401 before anything · both switches exact "true" else skipped with 0 reads · strict body · POST only';
}

function checkStatic81(s) {
  const bad = [];
  const strip = (x) => x.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const FORBIDDEN = ['admin-current-affairs', 'current-affairs-compiler', 'daily-quiz', '/publish', '/approve', '/compile', 'current-affairs.service', 'AdminCurrentAffairs'];
  for (const [name, src] of [['scheduled', s.sched], ['feed', s.feed], ['log', s.log], ['logsvc', s.logsvc], ['cron', s.cron]]) {
    const c = strip(src);
    for (const f of FORBIDDEN) if (c.includes(f)) bad.push(`${name} references ${f}`);
    for (const st of ["'PUBLISHED'", '"PUBLISHED"', "'APPROVED'", '"APPROVED"', "'COMPILED'", "'IN_REVIEW'"]) if (c.includes(st)) bad.push(`${name} names ${st}`);
    if (/^let\s/m.test(c)) bad.push(`${name}: module memory`);
  }
  const sched = strip(s.sched);
  if (/\.from\(|\.rpc\(|INSERT |UPDATE |DELETE /.test(sched)) bad.push('scheduled sync writes outside the store / runner');
  if (!/CurrentAffairsProductionSyncService\.syncBatch\(/.test(sched)) bad.push('scheduled sync does not use the 7.5a runner');
  if (!/report && !dryRun/.test(sched)) bad.push('item rows are not limited to real runs');
  if (!/export const CA_SYNC_BATCH_MAX = 5;/.test(sched) || !/maxArticles: CA_SYNC_BATCH_MAX,/.test(sched) || !/\.slice\(0, CA_SYNC_BATCH_MAX\)/.test(sched)) bad.push('batch max 5 (owner D4)');
  const logsvc = strip(s.logsvc);
  const tables = [...logsvc.matchAll(/\.from\("([a-z_]+)"\)/g)].map((m) => m[1]);
  const okTables = new Set(['ca_sync_runs', 'ca_sync_items', 'canonical_taxonomy_nodes', 'exams']);
  if (tables.some((t) => !okTables.has(t))) bad.push(`run log store touches ${tables.filter((t) => !okTables.has(t))}`);
  for (const m of logsvc.matchAll(/\.from\("([a-z_]+)"\)\s*\.(insert|update|delete|upsert)\(/g)) if (!/^ca_sync_/.test(m[1])) bad.push(`run log store writes ${m[1]}`);
  if (/\.rpc\(|\.upsert\(/.test(logsvc)) bad.push('run log store: rpc / upsert');
  if (/process\.env/.test(strip(s.feed))) bad.push('feed reader reads env');
  if (!/redirect: 'manual'/.test(s.feed)) bad.push('feed reader follows redirects');

  const cron = strip(s.cron);
  const iAuth = cron.indexOf('if (!authorized(req))');
  const iSwitch = cron.indexOf('if (!caSyncBothSwitchesOn(process.env, req.headers.get(CA_SYNC_REPO_SWITCH_HEADER)))');
  const iInput = cron.indexOf('const input = await readInput(req);');
  const iRun = cron.indexOf('await runScheduledSync(input,');
  if (!(iAuth > 0 && iAuth < iSwitch && iSwitch < iInput && iInput < iRun)) bad.push(`route order auth → switches → input → run: ${[iAuth, iSwitch, iInput, iRun]}`);
  if (/export (async )?function (GET|PUT|PATCH|DELETE)/.test(cron)) bad.push('route: a method other than POST');
  if (!/timingSafeEqual\(digest\(req\.headers\.get\("authorization"\) \?\? ""\), digest\(`Bearer \$\{secret\}`\)\)/.test(cron) || !/secret\.length < 16/.test(cron)) bad.push('route: constant-time CRON_SECRET check');
  if (!/return env\[CA_SYNC_SWITCH_ENV\] === 'true' && repoSwitchHeader === 'true';/.test(s.switch)) bad.push('both switches: exact "true"');

  const wf = s.wf;
  const need = [
    ['permissions: {}', /\npermissions: \{\}\n/],
    ['concurrency', /\nconcurrency:\n {2}group: ca-sync\n {2}cancel-in-progress: false\n/],
    ['every 3 h', /\n {4}- cron: "23 \*\/3 \* \* \*"\n/],
    ['variable gate', /\n {4}if: vars\.CA_SYNC_ENABLED == 'true' \|\| \(github\.event_name == 'workflow_dispatch' && inputs\.probe && vars\.CA_SYNC_ENABLED != 'true'\)\n/],
    ['URL pin', /if \[ "\$\{CA_SYNC_URL\}" != "https:\/\/couragelibrary\.in\/api\/cron\/ca-sync" \]; then echo "CA_SYNC_URL must be https:\/\/couragelibrary\.in\/api\/cron\/ca-sync"; exit 1; fi/],
    ['URL value', /\n {10}CA_SYNC_URL: https:\/\/couragelibrary\.in\/api\/cron\/ca-sync\n/],
    ['repo switch header', /-H "X-CA-Sync-Switch: \$\{REPO_SWITCH\}"/],
    ['repo switch value', /\n {10}REPO_SWITCH: \$\{\{ vars\.CA_SYNC_ENABLED \}\}\n/],
    ['https only, no redirect', /--proto '=https' --max-redirs 0/],
    ['probe wants SWITCH_OFF', /if\(b\.skipped!=="SWITCH_OFF"\)/],
    ['alert fails the run', /if\(b\.alert!==false\)\{console\.log\("ALERT: "/],
    ['200 required', /test "\$\{code\}" = "200"/],
  ];
  for (const [label, rx] of need) if (!rx.test(wf)) bad.push(`workflow: ${label}`);
  const secrets = [...wf.matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1]);
  if (secrets.join(',') !== 'CRON_SECRET') bad.push(`workflow secrets: ${secrets}`);
  if (/\buses:|pull_request|repository_dispatch|\n {2}push:/.test(wf)) bad.push('workflow: an action / PR / push trigger');
  if (/https:\/\/(?!couragelibrary\.in\/api\/cron\/ca-sync)/.test(wf.replace(/^#.*$/gm, ''))) bad.push('workflow: another URL');

  const sql = s.mig;
  const code = sql.replace(/--.*$/gm, '');
  const needSql = [
    ['RLS runs', /ALTER TABLE public\.ca_sync_runs ENABLE ROW LEVEL SECURITY;/],
    ['RLS items', /ALTER TABLE public\.ca_sync_items ENABLE ROW LEVEL SECURITY;/],
    ['revoke runs', /REVOKE ALL ON TABLE public\.ca_sync_runs FROM PUBLIC, anon, authenticated, service_role;/],
    ['revoke items', /REVOKE ALL ON TABLE public\.ca_sync_items FROM PUBLIC, anon, authenticated, service_role;/],
    ['grant runs', /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.ca_sync_runs TO service_role;/],
    ['grant items', /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.ca_sync_items TO service_role;/],
    ['single RUNNING', /CREATE UNIQUE INDEX ca_sync_runs_one_running ON public\.ca_sync_runs \(\(true\)\) WHERE status = 'RUNNING';/],
    ['item key', /CREATE UNIQUE INDEX ca_sync_items_key ON public\.ca_sync_items \(feed, external_key, payload_checksum\)\s+WHERE outcome IN \('DRAFT_CREATED', 'REJECTED', 'DUPLICATE'\);/],
    ['preflight', /DO \$pre\$[\s\S]*CA_SYNC_195_PREFLIGHT[\s\S]*\$pre\$;/],
    ['post proof', /DO \$post\$[\s\S]*a SECURITY DEFINER function names the run-log tables[\s\S]*\$post\$;/],
  ];
  for (const [label, rx] of needSql) if (!rx.test(code)) bad.push(`195: ${label}`);
  if (/SECURITY DEFINER/.test(code.replace(/RAISE EXCEPTION '[^']*'/g, '')) || /CREATE (OR REPLACE )?FUNCTION/.test(code)) bad.push('195: a function / SECURITY DEFINER');
  if (/GRANT [^;]* TO (anon|authenticated|PUBLIC)/i.test(code) || /CREATE POLICY/i.test(code)) bad.push('195: a client grant or a policy');
  if (/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im.test(code)) bad.push('195: transaction control');
  if (/headline|summary|link|title/i.test(code.replace(/COMMENT ON TABLE[^;]*;/g, ''))) bad.push('195: a text column');
  if (!/DROP TABLE IF EXISTS public\.ca_sync_items;\nDROP TABLE IF EXISTS public\.ca_sync_runs;/.test(s.rollback)) bad.push('195 rollback');
  if (!/\/000195_ca_sync_run_log\\\.sql\$\/(?:\];|,) \/\/ 195 → CA75-LIVE/.test(s.l0a)) bad.push('195 not in EXAM-INTAKE-E2-LIVE L-0a');
  assert(bad.length === 0, bad.join('\n        '));
  return 'no publish path in 5 new files · store writes ca_sync_* only · route order · workflow 12 pins · 195 RLS / grants / indexes / no DEFINER · rollback · L-0a';
}

async function checkRunLogHealth(L, Svc, createSupabaseSyncLog, resolveSyncMaps) {
  const bad = [];
  const T = (h) => new Date(NOW81 - h * 3600 * 1000).toISOString();
  const run = (h, status, dry = false, extra = {}) => ({ started_at: T(h), ended_at: status === 'RUNNING' ? null : T(h), trigger: 'schedule', status, dry_run: dry, error_code: null, ...countsZero(), ...extra });
  const H = (runs, o = {}) => L.computeRunLogHealth({ nowMs: NOW81, switchOn: o.switchOn !== false, runs7d: runs, lastSuccessAt: o.last !== undefined ? o.last : (runs.find((r) => L.isSuccess(r)) || {}).started_at || null, oldestRunAt: o.oldest !== undefined ? o.oldest : runs.length ? runs[runs.length - 1].started_at : null });
  const cases = [
    ['ok', H([run(1, 'COMPLETED'), run(4, 'COMPLETED')]), 'OK', []],
    ['partial', H([run(1, 'PARTIAL')]), 'WARN', ['LAST_RUN_PARTIAL']],
    ['failed once', H([run(1, 'FAILED'), run(4, 'COMPLETED')]), 'WARN', ['LAST_RUN_FAILED']],
    ['aborted', H([run(1, 'ABORTED'), run(4, 'COMPLETED')]), 'ALERT', ['LAST_RUN_ABORTED']],
    ['3 failed', H([run(1, 'FAILED'), run(4, 'FAILED'), run(7, 'FAILED'), run(10, 'COMPLETED')]), 'ALERT', ['FAILED_3_IN_A_ROW']],
    ['3 failed with a dry run between', H([run(1, 'FAILED'), run(2, 'COMPLETED', true), run(4, 'FAILED'), run(7, 'FAILED')]), 'ALERT', ['FAILED_3_IN_A_ROW']],
    ['no success 26 h', H([run(1, 'FAILED'), run(30, 'COMPLETED')], { last: T(30) }), 'ALERT', ['NO_SUCCESS_26H', 'LAST_RUN_FAILED']],
    ['young log, no success yet', H([run(1, 'FAILED')], { last: null }), 'WARN', ['LAST_RUN_FAILED']],
    ['switch off: no 26 h alert', H([run(40, 'COMPLETED')], { switchOn: false }), 'OK', []],
    ['stale RUNNING', H([run(0.5, 'RUNNING'), run(3, 'COMPLETED')]), 'WARN', ['STALE_RUN']],
    ['fresh RUNNING', H([run(0.05, 'RUNNING'), run(3, 'COMPLETED')]), 'OK', []],
    ['switch on, no run yet', H([], { last: null, oldest: null }), 'WARN', ['NO_RUN_YET']],
    ['skipped ignored', H([run(0.1, 'SKIPPED'), run(1, 'COMPLETED')]), 'OK', []],
  ];
  for (const [label, h, level, reasons] of cases) {
    if (h.level !== level || JSON.stringify(h.reasons) !== JSON.stringify(reasons)) bad.push(`${label}: ${h.level} ${JSON.stringify(h.reasons)} (want ${level} ${JSON.stringify(reasons)})`);
  }
  const sums = H([run(1, 'COMPLETED', false, { rejected_adapter: 2, rejected_gate4: 1, duplicates: 3 }), run(2, 'COMPLETED', true, { rejected_adapter: 9 }), run(5, 'PARTIAL', false, { rejected_gate1: 1, failed: 1 })]);
  if (JSON.stringify(sums.rejects7d) !== '{"adapter":2,"gate1":1,"gate2":0,"gate3":0,"gate4":1,"duplicates":3,"failed":1}' || sums.runsLast24h !== 3) bad.push(`rejects7d ${JSON.stringify(sums.rejects7d)} runs ${sums.runsLast24h}`);
  if (L.alertReasons({ level: 'WARN', reasons: ['LAST_RUN_FAILED'] }).length !== 0 || L.alertReasons({ level: 'ALERT', reasons: ['LAST_RUN_ABORTED', 'STALE_RUN'] }).join() !== 'LAST_RUN_ABORTED') bad.push('alertReasons');
  if (L.safeCode('GATE_VALIDATION_FAILED: headline x') !== 'GATE_VALIDATION_FAILED' || L.safeCode('some text') !== null || L.safeCode(PLANTED) !== null) bad.push('safeCode');

  // checkHealth carries the run log; a read failure is a warning and null, never a made-up OK
  const okReader = { authorlessDrafts: async () => ({ count: 1, lastCreatedAt: null }), runLog: async (nowMs, sw) => H([run(1, 'COMPLETED')], { switchOn: sw }) };
  let h = await Svc.checkHealth(okReader, { CA_SYNC_ENABLED: 'true' });
  if (!h.runLog || h.runLog.level !== 'OK' || h.warnings.length !== 0 || h.status !== 'HEALTHY') bad.push(`health run log: ${JSON.stringify(h.runLog && h.runLog.level)} ${h.warnings}`);
  h = await Svc.checkHealth({ ...okReader, runLog: async () => { throw new Error('42P01'); } }, {});
  if (h.runLog !== null || !h.warnings.includes('RUN_LOG_READ_FAILED')) bad.push(`health run log unreadable: ${JSON.stringify(h.runLog)} ${h.warnings}`);

  // the Supabase store: exact tables / filters; 23505 = lock / re-decided item; errors throw with the code only
  let sb = fakeSupabase((rec) => {
    if (rec.op === 'insert' && rec.table === 'ca_sync_runs' && rec.payload.status === 'RUNNING') return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "ca_sync_runs_one_running"' } };
    if (rec.op === 'insert' && rec.table === 'ca_sync_items') return { data: null, error: { code: '23505' } };
    return { data: [], error: null };
  });
  const st = createSupabaseSyncLog(sb);
  const s1 = await st.startRun('schedule', false);
  const s2 = await st.writeItem('r', { feed: 'news-feed-pages', external_key: 'a'.repeat(64), payload_checksum: 'b'.repeat(64), outcome: 'DRAFT_CREATED', recovered: false, gate: null, error_code: null, attempts: 1, article_id: null });
  if (s1.ok !== false || s1.lockHeld !== true || s2.duplicateKey !== true) bad.push(`store 23505: ${JSON.stringify([s1, s2])}`);
  sb = fakeSupabase((rec) => (rec.op === 'update' ? { data: [{ id: 'x' }], error: null } : rec.table === 'ca_sync_items' ? { data: [{ external_key: 'k', payload_checksum: 'c' }], error: null } : { data: [], error: null }));
  const st2 = createSupabaseSyncLog(sb);
  await st2.markStale('2026-12-30T05:50:00.000Z');
  const mk = sb.calls[0];
  if (mk.table !== 'ca_sync_runs' || mk.op !== 'update' || mk.payload.status !== 'STALE' || !filt(mk, 'eq', 'status') || filt(mk, 'eq', 'status')[2] !== 'RUNNING' || !filt(mk, 'lt', 'started_at')) bad.push('markStale filters');
  const keys = Array.from({ length: 120 }, (_, i) => String(i).padStart(64, '0'));
  const got = await st2.decidedKeys('news-feed-pages', keys);
  const kc = sb.calls.filter((c) => c.table === 'ca_sync_items');
  if (kc.length !== 3 || kc.some((c) => filt(c, 'in', 'external_key')[2].length > 50 || JSON.stringify(filt(c, 'in', 'outcome')[2]) !== '["DRAFT_CREATED","REJECTED","DUPLICATE"]' || filt(c, 'eq', 'feed')[2] !== 'news-feed-pages') || !got.has('k|c')) bad.push(`decidedKeys chunks ${kc.length}`);
  await st2.finishRun('id1', 'COMPLETED', countsZero(), null);
  const fin = sb.calls[sb.calls.length - 1];
  if (!filt(fin, 'eq', 'id') || filt(fin, 'eq', 'status')[2] !== 'RUNNING') bad.push('finishRun must end only the RUNNING row');
  sb = fakeSupabase(() => ({ data: null, error: { code: '42501', message: `permission denied ${PLANTED}` } }));
  let msg = '';
  try {
    await createSupabaseSyncLog(sb).recentRuns(T(168), 10);
  } catch (e) {
    msg = `${e.message} ${e.dbCode}`;
  }
  if (!/^CA_SYNC_LOG_RECENT_FAILED 42501$/.test(msg)) bad.push(`store error text: ${msg.slice(0, 60)}`);
  const cols = (await (async () => { const s3 = fakeSupabase(() => ({ data: [], error: null })); await createSupabaseSyncLog(s3).recentRuns(T(168), 10); return s3.calls[0].cols; })());
  if (/\bid\b|external|article|run_id/.test(cols)) bad.push(`recentRuns reads ${cols}`);

  // the maps: exactly one "current-affairs" topic, else TAXONOMY_UNRESOLVED
  for (const [n, want] of [[0, 'TAXONOMY_UNRESOLVED'], [2, 'TAXONOMY_UNRESOLVED'], [1, 'OK']]) {
    const s4 = fakeSupabase((rec) => (rec.table === 'canonical_taxonomy_nodes' ? { data: Array.from({ length: n }, (_, i) => ({ id: uuid(70 + i) })), error: null } : { data: [{ id: EXAM, slug: 'ssc-cgl' }], error: null }));
    let r = 'OK';
    try {
      const m = await resolveSyncMaps(['ssc-cgl'], s4);
      if (m.taxonomyNodeId !== uuid(70) || m.examIdMap['ssc-cgl'] !== EXAM) r = 'WRONG';
    } catch (e) {
      r = e.errorCode || 'THREW';
    }
    const tq = s4.calls[0];
    if (r !== want || !filt(tq, 'eq', 'slug') || filt(tq, 'eq', 'slug')[2] !== 'current-affairs') bad.push(`maps with ${n} topics: ${r}`);
  }
  assert(bad.length === 0, bad.join('\n        '));
  return `${cases.length} health cases · rejects 7 d · checkHealth run log · store 23505 / filters / chunks / errors · maps`;
}

function loadRoute81(calls, { src, switchSrc } = {}) {
  const stubs = {
    '@/services/current-affairs-scheduled-sync.service': {
      runScheduledSync: async (input) => {
        calls.run++;
        calls.last = input;
        return { ok: true, trigger: input.trigger, dryRun: input.dryRun, status: 'COMPLETED', errorCode: null, counts: countsZero(), level: 'OK', alert: false, alertReasons: [] };
      },
    },
    '@/services/current-affairs-sync-log.service': {
      createSupabaseSyncLog: () => {
        calls.store++;
        return {};
      },
      resolveSyncMaps: async () => {
        calls.maps++;
        return {};
      },
    },
    '@/services/current-affairs-feed-adapter.service': { CA_FEED_EXAM_SLUGS: [] },
  };
  if (switchSrc) stubs['@/lib/current-affairs/sync-switch'] = loadTs('lib/current-affairs/sync-switch.ts', { src: switchSrc });
  return loadTs('app/api/cron/ca-sync/route.ts', { src, stubs });
}

// ================================================================== main
(async () => {
  console.log('CA75-RESILIENCE — CA-7.5a retry, honest health, partial-insert clean-up, DRAFT-only pins; CA-8.1 scheduled fetch (offline)\n');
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

  // ---------------------------------------------------------------- CA-8.1
  const M81 = { feed: loadTs('lib/current-affairs/feed-source.ts'), sched: loadTs('services/current-affairs-scheduled-sync.service.ts') };
  const L81 = loadTs('lib/current-affairs/sync-log.ts');
  const LS81 = loadTs('services/current-affairs-sync-log.service.ts');
  const s81 = {
    sched: read('services/current-affairs-scheduled-sync.service.ts'),
    feed: read('lib/current-affairs/feed-source.ts'),
    log: read('lib/current-affairs/sync-log.ts'),
    logsvc: read('services/current-affairs-sync-log.service.ts'),
    cron: read('app/api/cron/ca-sync/route.ts'),
    switch: read('lib/current-affairs/sync-switch.ts'),
    wf: read('.github/workflows/ca-sync.yml'),
    mig: read('supabase/migrations/20261230000195_ca_sync_run_log.sql'),
    rollback: read('docs/database/rollback/195_rollback.sql'),
    l0a: read('scripts/live/test_exam_intake_e2.cjs'),
    adapter: read('services/current-affairs-feed-adapter.service.ts'),
    prod: read('services/current-affairs-production-sync.service.ts'),
  };
  const A81 = loadTs('services/current-affairs-feed-adapter.service.ts');
  await test('R-07 feed reader: allow-list, IST date files, limits, typed failures, keys', () => checkFeed(M81.feed));
  await test('R-08 scheduled run: batch 5, re-run 0 rows, partial, recovery, aborts, feed failures, lock, dry run, alerts', () => withEnv(FAKE_ENV, () => checkScheduled(M81, V, gfc)));
  await test('R-09 cron route: secret first, both switches exact, skipped with 0 reads, strict body', () => checkRoute((calls) => loadRoute81(calls)));
  await test('R-10 static pins: new files, workflow, migration 195, rollback, L-0a', () => checkStatic81(s81));
  await test('R-11 run-log health, checkHealth, Supabase store, maps', () => checkRunLogHealth(L81, Svc, LS81.createSupabaseSyncLog, LS81.resolveSyncMaps));
  await test('R-12 counts and codes only: answers and item rows (planted secret)', () => withEnv(FAKE_ENV, async () => {
    const w = world81(M81, { V, gfc, latest: [feedItem(1, { title: `CA75 fixture headline ${PLANTED} about a national scheme` }), feedItem(2)] });
    const a = await w.run();
    checkNoLeak('R-12', a, w.log.items, [feedItem(1), feedItem(2)]);
    const route = read('app/api/cron/ca-sync/route.ts');
    if (!/console\.log\(\s*`\[cron ca-sync\] trigger=\$\{a\.trigger\} dry_run=\$\{a\.dryRun\} status=\$\{a\.status\} code=\$\{a\.errorCode \?\? "-"\} level=\$\{a\.level\} alert=\$\{a\.alert\} \$\{Object\.entries\(a\.counts\)/.test(route)) throw new Error('route log line is not counts and codes only');
    if ((route.match(/console\./g) || []).length !== 1) throw new Error('route logs more than one line');
    return `answer keys ${ANSWER_KEYS} · item rows hashes / codes only · one log line`;
  }));
  await test('R-14 D-CAT: the feed category allow-list is exactly the owner\'s; unknown categories stay rejected', () => withEnv(FAKE_ENV, () => checkCategoryAllow(M81, V, gfc, A81, s81)));
  await test('R-13 negative controls (CA-8.1): each mutation fails its check', () => withEnv(FAKE_ENV, async () => {
    const FS = s81.feed;
    const mF = (from, to) => loadTs('lib/current-affairs/feed-source.ts', { src: mut(FS, from, to) });
    await mustFail('allow-list widened', () => checkFeed(mF('const PATH_RX = /^\\/(latest\\.json|date', 'const PATH_RX = /^\\/(latest\\.json|category\\/[a-z]+\\.json|date')));
    await mustFail('redirects followed', () => checkFeed(mF("redirect: 'manual', signal", "redirect: 'follow' as 'manual', signal")));
    await mustFail('512 KiB cap', () => checkFeed(mF('CA_FEED_MAX_BYTES = 256 * 1024', 'CA_FEED_MAX_BYTES = 512 * 1024')));
    await mustFail('date 404 is an error', () => checkFeed(mF("      if (kind === 'date') return null;\n", '')));
    await mustFail('malformed item accepted', () => checkFeed(mF('  if (!j.every(isFeedItem)) throw new FeedError(\'FEED_MALFORMED\');', '')));
    const SS = s81.sched;
    const mS81 = (from, to) => ({ ...M81, sched: loadTs('services/current-affairs-scheduled-sync.service.ts', { src: mut(SS, from, to) }) });
    await mustFail('decided items picked again', () => checkScheduled(mS81('feed.items.filter((it) => !decided.has(`${externalKeyOf(it)}|${payloadChecksumOf(it)}`))', 'feed.items.filter(() => true)'), V, gfc));
    await mustFail('dry run writes item rows', () => checkScheduled(mS81('if (report && !dryRun) {', 'if (report) {'), V, gfc));
    await mustFail('lock ignored', () => checkScheduled(mS81('    if (!started.ok) {', '    if (!started.ok && false) {'), V, gfc));
    await mustFail('feed 404 not aborting', () => checkScheduled(mS81('if (feedErrorAborts(fe)) return', 'if (false) return'), V, gfc));
    await mustFail('batch 7', () => checkStatic81({ ...s81, sched: mut(s81.sched, 'export const CA_SYNC_BATCH_MAX = 5;', 'export const CA_SYNC_BATCH_MAX = 7;') }));
    await mustFail('dry run rows (static)', () => checkStatic81({ ...s81, sched: mut(s81.sched, 'if (report && !dryRun) {', 'if (report) {') }));
    await mustFail('alert dropped', () => checkScheduled(mS81('    alert: reasons.length > 0,', '    alert: false,'), V, gfc));
    await mustFail('route: switch check removed', () => checkRoute((calls) => loadRoute81(calls, { src: mut(s81.cron, 'if (!caSyncBothSwitchesOn(process.env, req.headers.get(CA_SYNC_REPO_SWITCH_HEADER))) {', 'if (false) {') })));
    await mustFail('route: repo switch ignored', () => checkRoute((calls) => loadRoute81(calls, { switchSrc: mut(s81.switch, " && repoSwitchHeader === 'true';", ';') })));
    await mustFail('route: input read before the switch', () => checkStatic81({ ...s81, cron: mut(s81.cron, '  const input = await readInput(req);\n', '').replace('export async function POST(req: NextRequest) {\n', 'export async function POST(req: NextRequest) {\n  const input = await readInput(req);\n') }));
    await mustFail('workflow: permissions removed', () => checkStatic81({ ...s81, wf: mut(s81.wf, '\npermissions: {}\n', '\n') }));
    await mustFail('workflow: URL from a variable', () => checkStatic81({ ...s81, wf: mut(s81.wf, '          CA_SYNC_URL: https://couragelibrary.in/api/cron/ca-sync\n', '          CA_SYNC_URL: ${{ vars.CA_SYNC_URL }}\n') }));
    await mustFail('workflow: second secret', () => checkStatic81({ ...s81, wf: mut(s81.wf, '          REPO_SWITCH:', '          SB: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}\n          REPO_SWITCH:') }));
    await mustFail('195: anon grant', () => checkStatic81({ ...s81, mig: mut(s81.mig, 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ca_sync_items TO service_role;', 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ca_sync_items TO service_role;\nGRANT SELECT ON TABLE public.ca_sync_runs TO anon;') }));
    await mustFail('195: SECURITY DEFINER function', () => checkStatic81({ ...s81, mig: s81.mig + '\nCREATE FUNCTION public.fn_ca_sync_lock() RETURNS void LANGUAGE sql SECURITY DEFINER AS $f$ SELECT 1 $f$;\n' }));
    await mustFail('195: item key without the checksum', () => checkStatic81({ ...s81, mig: mut(s81.mig, '(feed, external_key, payload_checksum)\n', '(feed, external_key)\n') }));
    await mustFail('static: store writes an article', () => checkStatic81({ ...s81, logsvc: s81.logsvc + '\nexport async function x(db: Db) { await db.from("current_affairs_articles").update({ status: "DRAFT" }); }\n' }));
    await mustFail('static: scheduled sync imports the admin service', () => checkStatic81({ ...s81, sched: s81.sched.replace("import type { DbQueryInterface }", "import { AdminCurrentAffairsService } from '@/services/admin-current-affairs.service';\nimport type { DbQueryInterface }") }));
    const LSRC = s81.log;
    const mL = (from, to) => loadTs('lib/current-affairs/sync-log.ts', { src: mut(LSRC, from, to) });
    await mustFail('health: ABORTED not an alert', () => checkRunLogHealth(mL("  if (last && last.status === 'ABORTED') {", '  if (false) {'), Svc, LS81.createSupabaseSyncLog, LS81.resolveSyncMaps));
    await mustFail('health: 26 h alert on a young log', () => checkRunLogHealth(mL('Number.isFinite(oldestMs) && nowMs - oldestMs > CA_SYNC_NO_SUCCESS_ALERT_MS && ', ''), Svc, LS81.createSupabaseSyncLog, LS81.resolveSyncMaps));
    const LSS = s81.logsvc;
    const mLS = (from, to) => loadTs('services/current-affairs-sync-log.service.ts', { src: mut(LSS, from, to) });
    await mustFail('store: 23505 not the lock', () => { const m = mLS('        if (r.error.code === "23505") return { ok: false, lockHeld: true } as const;\n', ''); return checkRunLogHealth(L81, Svc, m.createSupabaseSyncLog, m.resolveSyncMaps); });
    await mustFail('maps: first of two topics taken', () => { const m = mLS('  if (rows.length !== 1 || typeof rows[0].id !== "string") {', '  if (rows.length === 0 || typeof rows[0].id !== "string") {'); return checkRunLogHealth(L81, Svc, m.createSupabaseSyncLog, m.resolveSyncMaps); });
    await mustFail('leak: planted string in the answer', () => checkNoLeak('nc', { ok: true, trigger: 'schedule', dryRun: false, status: 'COMPLETED', errorCode: PLANTED, counts: countsZero(), level: 'OK', alert: false, alertReasons: [] }, [], []));
    await mustFail('leak: a title column in an item row', () => checkNoLeak('nc', null, [{ run_id: 'r', feed: 'f', external_key: 'k', payload_checksum: 'c', outcome: 'REJECTED', recovered: false, gate: 'ADAPTER', error_code: null, attempts: 1, article_id: null, title: 'x' }], []));
    const mA = (from, to) => loadTs('services/current-affairs-feed-adapter.service.ts', { src: mut(s81.adapter, from, to) });
    await mustFail('D-CAT: general added to the allow-list', () => checkCategoryAllow(M81, V, gfc, mA("  banking: 'ECONOMY',\n});", "  banking: 'ECONOMY',\n  general: 'NATIONAL',\n});"), s81));
    await mustFail('D-CAT: unknown falls back to CATEGORY_MAP', () => checkCategoryAllow(M81, V, gfc, mA("      return hit ? { category: hit } : { error: 'CATEGORY_NOT_ALLOWED: the feed category is not on the allow-list.' };", "      if (hit) return { category: hit };"), s81));
    await mustFail('D-CAT: the scheduled sync drops the allow-list', () => checkCategoryAllow(mS81('            categoryAllowList: CA_FEED_CATEGORY_ALLOWLIST,\n', ''), V, gfc, A81, { ...s81, sched: mut(s81.sched, '            categoryAllowList: CA_FEED_CATEGORY_ALLOWLIST,\n', '') }));
    return '33 mutations, each caught';
  }));

  console.log(`\nCA75-RESILIENCE: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.log(`CA75-RESILIENCE crashed: ${String((e && e.stack) || e).slice(0, 2000)}`);
  process.exit(1);
});
