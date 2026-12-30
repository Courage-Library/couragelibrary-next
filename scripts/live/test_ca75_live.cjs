#!/usr/bin/env node
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
/**
 * CA75-LIVE (CA-8.1, owner brief 30 Dec 2026; migration 195 — the run log of the scheduled Current Affairs fetch).
 * EVERYTHING runs in ONE transaction that is ALWAYS rolled back (safeBegin … ROLLBACK): no row of this gate ever stays.
 * The QA run's own rows are also removed by the gate before the rollback, and the counts are compared.
 *
 * Modes
 *   --pre        the project database BEFORE 195: the migration is applied inside the transaction first (rolled back)
 *   (default)    the project database AFTER 195 (CI live job); refuses when 195 is not applied
 *   --local=<p>  the throwaway local PostgreSQL on 127.0.0.1:<p> (scripts/db/local-pg.cjs), 195 applied inside the tx
 *
 * Checks
 *   L-0  195 applies inside the transaction (--pre / --local) · 195 is APPLIED in the ledger (default)
 *   L-1  RLS on both tables, no policy, no privilege for PUBLIC / anon / authenticated, service_role exactly
 *        SELECT / INSERT / UPDATE / DELETE; the SECURITY DEFINER count is unchanged by 195
 *   L-2  anon and a signed-in user (role authenticated + claims) cannot read or write either table (42501)
 *   L-3  a second RUNNING row is refused (23505, ca_sync_runs_one_running); a stale RUNNING row is marked STALE and a new
 *        run starts; the shape checks (status, counts, end time) refuse bad rows (23514)
 *   L-4  a duplicate item key is refused for DRAFT_CREATED / REJECTED / DUPLICATE (23505, ca_sync_items_key); FAILED
 *        rows may repeat; an article id on a REJECTED row is refused (23514)
 *   L-5  a DRY RUN of the real scheduled sync (runScheduledSync → syncBatch → the five gates, on this connection as
 *        service_role) with a QA fixture feed writes no content row and no item row — only its one run row
 *   L-6  a REAL QA run (trigger qa) creates DRAFTs only (status DRAFT, no author), invisible to anon and to a signed-in
 *        user, left out by the sitemap's own query + caSitemapEntries; a re-run decides 0 new items
 *   L-7  the gate removes its QA rows (articles + children, run log rows) and the counts of the 7 CA tables and the 2
 *        run-log tables equal the baseline taken at the start
 *   INFO the number of canonical nodes with slug "current-affairs" (the scheduled sync needs exactly 1 to run; the QA
 *        run uses it when there is exactly 1, else the permanent QA topic)
 *   NC-1 … NC-3 (--pre / --local only, each in a savepoint, undone): without the single-RUNNING index L-3 FAILS; with an
 *        anon SELECT grant L-2 FAILS; without the item key L-4 FAILS
 *
 * The feed is a FAKE (no network); the Supabase REST client is stubbed to throw (nothing leaves this connection).
 * Run: node scripts/live/test_ca75_live.cjs --pre | (no flag, after apply) | --local=<port>
 * Output: counts, codes and PASS / FAIL lines only (no row text, ids, host or key).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');
const { Client } = require('pg');

const ROOT = path.resolve(__dirname, '..', '..');
const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const APPLY_IN_TX = PRE || !!LOCAL;
const NAME = PRE ? 'CA75-LIVE --pre' : LOCAL ? 'CA75-LIVE --local' : 'CA75-LIVE';
const FILE = '20261230000195_ca_sync_run_log.sql';
const SQL195 = fs.readFileSync(path.join(ROOT, 'supabase/migrations', FILE), 'utf8');
const RUN = crypto.randomBytes(4).toString('hex');
const CA_TABLES = [
  'current_affairs_articles',
  'current_affairs_article_versions',
  'current_affairs_sources',
  'current_affairs_taxonomy_mappings',
  'current_affairs_exam_mappings',
  'current_affairs_question_mappings',
  'current_affairs_learning_mappings',
];
const LOG_TABLES = ['ca_sync_runs', 'ca_sync_items'];

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 600)}`}`);
  return ok;
};

// ---------------------------------------------------------------- the REAL modules, transpiled; REST stubbed to throw
const stub = (rel, exports) => {
  const f = rel.startsWith('/') || /^[A-Z]:/i.test(rel) ? rel : path.join(ROOT, rel);
  const m = new Module(f);
  m.loaded = true;
  m.exports = exports;
  require.cache[f] = m;
  return f;
};
const REST_REFUSED = () => {
  throw new Error('CA75-LIVE: the Supabase REST client must not be used (everything runs on the gate connection)');
};
const STUBS = { 'server-only': stub(path.join(ROOT, '__ca75_server_only__.js'), {}) };
stub('lib/supabase/server.ts', { createAdminServerSupabaseClient: REST_REFUSED, createServerSupabaseClient: REST_REFUSED, createPublicServerSupabaseClient: REST_REFUSED });
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (STUBS[request]) return STUBS[request];
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
require.extensions['.ts'] = require.extensions['.tsx'] = (module, filename) =>
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, filename);

// the runner refuses to start without a database target; a fixture value (never used: REST is stubbed to throw)
if (!process.env.NEXT_PUBLIC_SUPABASE_URL && !process.env.DATABASE_URL && !process.env.POSTGRES_URL_NON_POOLING) process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://ca75-live-fixture.supabase.co';

const { runScheduledSync } = require(path.join(ROOT, 'services/current-affairs-scheduled-sync.service.ts'));
const F = require(path.join(ROOT, 'lib/current-affairs/feed-source.ts'));
const { caSitemapEntries } = require(path.join(ROOT, 'lib/seo/ca-sitemap.ts'));
const { CA_FEED_EXAM_SLUGS } = require(path.join(ROOT, 'services/current-affairs-feed-adapter.service.ts'));

(async () => {
  const c = LOCAL
    ? new Client({ host: '127.0.0.1', port: Number(LOCAL), user: 'postgres', database: 'postgres' })
    : require(path.join(ROOT, 'scripts/db/safe-net.cjs')).pgClient();
  c.on('error', () => {});
  await c.connect();
  const { safeBegin } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
  const q = async (s, p) => (await c.query(s, p)).rows;
  const one = async (s, p) => (await q(s, p))[0];
  let sp = 0;
  /** fn inside a savepoint; undo → always rolled back. Returns { ok, v, code } (never the DB text) */
  const inSp = async (fn, { undo = false } = {}) => {
    const n = `ca75_${++sp}`;
    await c.query(`SAVEPOINT ${n}`);
    try {
      const v = await fn();
      await c.query(undo ? `ROLLBACK TO SAVEPOINT ${n}` : `RELEASE SAVEPOINT ${n}`);
      return { ok: true, v };
    } catch (e) {
      await c.query(`ROLLBACK TO SAVEPOINT ${n}`);
      return { ok: false, code: e.code || 'ERR', constraint: e.constraint || null };
    }
  };
  /** SQL as a client role (anon, or authenticated with claims); undone with its savepoint */
  const asRole = (role, sql, params) =>
    inSp(async () => {
      await c.query(`SET LOCAL ROLE ${role}`);
      if (role === 'authenticated') await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: crypto.randomUUID(), role: 'authenticated', aal: 'aal1' })]);
      return (await c.query(sql, params)).rows;
    }, { undo: true });
  const counts = async () => {
    const out = {};
    for (const t of [...CA_TABLES, ...LOG_TABLES]) out[t] = (await one(`select count(*)::int n from public.${t}`)).n;
    return out;
  };
  const secdefCount = async () => (await one(`select count(*)::int n from pg_proc where pronamespace = 'public'::regnamespace and prosecdef`)).n;

  await safeBegin(c);
  try {
    // ---------------------------------------------------------------- L-0
    const exists = async () => (await one(`select to_regclass('public.ca_sync_runs') is not null and to_regclass('public.ca_sync_items') is not null ok`)).ok;
    let secdefBefore = null;
    if (APPLY_IN_TX) {
      if (await exists()) {
        console.log(`BLOCKED: 195 is already applied here; run ${LOCAL ? 'the default mode against a copy without 195' : 'CA75-LIVE without --pre'}`);
        process.exitCode = 2;
        return;
      }
      secdefBefore = await secdefCount();
      const r = await inSp(() => c.query(SQL195));
      if (!check('L-0 195 applies inside the transaction (preflight + proof block)', r.ok, `${r.code}`)) throw Object.assign(new Error('stop'), { stop: true });
    } else {
      const led = await one(`select count(*)::int n from public.schema_migration_ledger where filename = $1 and status = 'APPLIED'`, [FILE]);
      if (!(await exists()) || led.n !== 1) {
        console.log('BLOCKED: 195 is not applied (tables or ledger row missing); run --pre before the apply');
        process.exitCode = 2;
        return;
      }
      check('L-0 195 is applied (both tables + one APPLIED ledger row)', true);
    }
    const base = await counts();
    console.log(`INFO  baseline counts ${JSON.stringify(base)}`);

    // ---------------------------------------------------------------- checks (functions, reused by the negative controls)
    const L1 = async () => {
      const bad = [];
      for (const t of LOG_TABLES) {
        const r = await one(`select c.relrowsecurity rls, (select count(*)::int from pg_policy p where p.polrelid = c.oid) pol from pg_class c where c.oid = ('public.' || $1)::regclass`, [t]);
        if (!r.rls) bad.push(`${t}: RLS off`);
        if (r.pol !== 0) bad.push(`${t}: ${r.pol} policies`);
        const g = await q(`select grantee, string_agg(privilege_type, ',' order by privilege_type) p from information_schema.role_table_grants where table_schema = 'public' and table_name = $1 and grantee in ('PUBLIC','anon','authenticated','service_role') group by grantee`, [t]);
        const by = Object.fromEntries(g.map((x) => [x.grantee, x.p]));
        if (by.PUBLIC || by.anon || by.authenticated) bad.push(`${t}: client grant ${JSON.stringify(by)}`);
        if (by.service_role !== 'DELETE,INSERT,SELECT,UPDATE') bad.push(`${t}: service_role ${by.service_role}`);
      }
      if (secdefBefore !== null && (await secdefCount()) !== secdefBefore) bad.push('SECURITY DEFINER count changed');
      return bad;
    };
    const L2 = async () => {
      const bad = [];
      for (const role of ['anon', 'authenticated']) {
        for (const t of LOG_TABLES) {
          const r = await asRole(role, `select count(*)::int n from public.${t}`);
          if (r.ok || r.code !== '42501') bad.push(`${role} read ${t}: ${r.ok ? 'allowed' : r.code}`);
        }
        const w = await asRole(role, `insert into public.ca_sync_runs (trigger, status, dry_run) values ('manual', 'SKIPPED', true)`);
        if (w.ok || w.code !== '42501') bad.push(`${role} insert: ${w.ok ? 'allowed' : w.code}`);
        const d = await asRole(role, `delete from public.ca_sync_items where run_id = $1`, [crypto.randomUUID()]);
        if (d.ok || d.code !== '42501') bad.push(`${role} delete: ${d.ok ? 'allowed' : d.code}`);
      }
      return bad;
    };
    const L3 = async () => {
      const bad = [];
      const r = await inSp(async () => {
        await c.query(`SET LOCAL ROLE service_role`);
        const old = (await c.query(`insert into public.ca_sync_runs (trigger, status, dry_run, started_at) values ('qa', 'RUNNING', true, clock_timestamp() - interval '11 minutes') returning id`)).rows[0].id;
        const second = await inSp(() => c.query(`insert into public.ca_sync_runs (trigger, status, dry_run) values ('qa', 'RUNNING', true)`));
        if (second.ok || second.code !== '23505' || second.constraint !== 'ca_sync_runs_one_running') bad.push(`second RUNNING: ${second.ok ? 'allowed' : `${second.code} ${second.constraint}`}`);
        // the runner's take-over (markStale) on this gate's own row
        const st = await c.query(`update public.ca_sync_runs set status = 'STALE', ended_at = clock_timestamp(), error_code = 'STALE_TAKEN_OVER' where id = $1 and status = 'RUNNING' and started_at < clock_timestamp() - interval '10 minutes'`, [old]);
        if (st.rowCount !== 1) bad.push(`stale take-over marked ${st.rowCount}`);
        const third = await inSp(() => c.query(`insert into public.ca_sync_runs (trigger, status, dry_run) values ('qa', 'RUNNING', true)`));
        if (!third.ok) bad.push(`a new run after the stale take-over: ${third.code}`);
        for (const [label, sql] of [
          ['unknown status', `insert into public.ca_sync_runs (trigger, status, dry_run, ended_at) values ('qa', 'DONE', true, now())`],
          ['ended RUNNING', `insert into public.ca_sync_runs (trigger, status, dry_run, ended_at) values ('qa', 'COMPLETED', true, null)`],
          ['negative count', `insert into public.ca_sync_runs (trigger, status, dry_run, ended_at, drafted) values ('qa', 'COMPLETED', true, now(), -1)`],
          ['free-text code', `insert into public.ca_sync_runs (trigger, status, dry_run, ended_at, error_code) values ('qa', 'FAILED', true, now(), 'feed down at host x')`],
          ['probe trigger', `insert into public.ca_sync_runs (trigger, status, dry_run, ended_at) values ('probe', 'SKIPPED', true, now())`],
        ]) {
          const x = await inSp(() => c.query(sql));
          if (x.ok || x.code !== '23514') bad.push(`${label}: ${x.ok ? 'allowed' : x.code}`);
        }
      }, { undo: true });
      if (!r.ok) bad.push(`L-3 setup: ${r.code}`);
      return bad;
    };
    const L4 = async () => {
      const bad = [];
      const k = crypto.createHash('sha256').update(`ca75-live-${RUN}`).digest('hex');
      const ck = crypto.createHash('sha256').update(`ca75-live-c-${RUN}`).digest('hex');
      const r = await inSp(async () => {
        await c.query(`SET LOCAL ROLE service_role`);
        const run = await one(`insert into public.ca_sync_runs (trigger, status, dry_run, ended_at) values ('qa', 'COMPLETED', false, clock_timestamp()) returning id`);
        const ins = (outcome, extra = '') => inSp(() => c.query(`insert into public.ca_sync_items (run_id, feed, external_key, payload_checksum, outcome, attempts${extra ? ', article_id' : ''}) values ($1, 'qa-ca75-live', $2, $3, $4, 1${extra ? ', $5' : ''})`, extra ? [run.id, k, ck, outcome, extra] : [run.id, k, ck, outcome]));
        const f1 = await ins('FAILED');
        const f2 = await ins('FAILED');
        if (!f1.ok || !f2.ok) bad.push('FAILED rows must repeat');
        const d1 = await ins('DRAFT_CREATED');
        if (!d1.ok) bad.push(`first DRAFT_CREATED: ${d1.code}`);
        for (const o of ['DRAFT_CREATED', 'REJECTED', 'DUPLICATE']) {
          const d = await ins(o);
          if (d.ok || d.code !== '23505' || d.constraint !== 'ca_sync_items_key') bad.push(`second ${o} with the same key: ${d.ok ? 'allowed' : `${d.code} ${d.constraint}`}`);
        }
        const other = await inSp(() => c.query(`insert into public.ca_sync_items (run_id, feed, external_key, payload_checksum, outcome, attempts) values ($1, 'qa-ca75-live', $2, $3, 'REJECTED', 1)`, [run.id, k, crypto.createHash('sha256').update(`other-${RUN}`).digest('hex')]));
        if (!other.ok) bad.push('a changed checksum must be a new key');
        const art = await ins('REJECTED', crypto.randomUUID());
        if (art.ok || art.code !== '23514') bad.push(`article id on a REJECTED row: ${art.ok ? 'allowed' : art.code}`);
        const shape = await inSp(() => c.query(`insert into public.ca_sync_items (run_id, feed, external_key, payload_checksum, outcome, attempts) values ($1, 'qa-ca75-live', 'not-a-hash', $2, 'FAILED', 1)`, [run.id, ck]));
        if (shape.ok || shape.code !== '23514') bad.push(`a text external key: ${shape.ok ? 'allowed' : shape.code}`);
      }, { undo: true });
      if (!r.ok) bad.push(`L-4 setup: ${r.code}`);
      return bad;
    };

    let bad = await L1();
    check('L-1 RLS on, no policy, no client privilege, service_role exactly SELECT/INSERT/UPDATE/DELETE, SECDEF unchanged', bad.length === 0, bad.join('; '));
    bad = await L2();
    check('L-2 anon and a signed-in user cannot read or write ca_sync_runs / ca_sync_items (42501)', bad.length === 0, bad.join('; '));
    bad = await L3();
    check('L-3 a second RUNNING is refused (23505 one_running); stale → STALE, then a new run; bad shapes refused (23514)', bad.length === 0, bad.join('; '));
    bad = await L4();
    check('L-4 a duplicate item key is refused (23505 ca_sync_items_key); FAILED may repeat; shapes refused (23514)', bad.length === 0, bad.join('; '));

    // ---------------------------------------------------------------- the QA world: SQL store + pg gate DB as service_role
    const topics = await q(`select id from public.canonical_taxonomy_nodes where slug = 'current-affairs' limit 2`);
    console.log(`INFO  canonical nodes with slug "current-affairs": ${topics.length === 2 ? '2 or more' : topics.length} (the scheduled sync needs exactly 1)`);
    const qaTopic = topics.length === 1 ? topics[0].id : (await one(`select id from public.canonical_taxonomy_nodes where slug = 'qa-fixture-run-permanent-bank'`) || {}).id;
    const exams = await q(`select id, slug from public.exams where slug = any($1)`, [[...CA_FEED_EXAM_SLUGS]]);
    const examIdMap = Object.fromEntries(exams.map((e) => [e.slug, e.id]));

    let clockMs = Date.now();
    const now = () => (clockMs += 1000);
    const iso = (ms) => new Date(ms).toISOString();
    const myRuns = []; // the run rows THIS gate wrote (L-6 / L-7 use only these)
    const sqlStore = {
      async markStale(cutoff) {
        return (await c.query(`update public.ca_sync_runs set status = 'STALE', ended_at = $2, error_code = 'STALE_TAKEN_OVER' where status = 'RUNNING' and started_at < $1`, [cutoff, iso(now())])).rowCount;
      },
      async startRun(trigger, dryRun) {
        const r = await inSp(() => c.query(`insert into public.ca_sync_runs (trigger, status, dry_run, started_at) values ($1, 'RUNNING', $2, $3) returning id`, [trigger, dryRun, iso(now())]));
        if (!r.ok) {
          if (r.code === '23505') return { ok: false, lockHeld: true };
          throw Object.assign(new Error('start'), { dbCode: r.code });
        }
        myRuns.push(r.v.rows[0].id);
        return { ok: true, runId: r.v.rows[0].id };
      },
      async logSkipped(trigger, dryRun, code) {
        const t = iso(now());
        const r = await c.query(`insert into public.ca_sync_runs (trigger, status, dry_run, started_at, ended_at, error_code) values ($1, 'SKIPPED', $2, $3, $3, $4) returning id`, [trigger, dryRun, t, code]);
        myRuns.push(r.rows[0].id);
      },
      async decidedKeys(feed, keys) {
        const rows = await q(`select external_key, payload_checksum from public.ca_sync_items where feed = $1 and external_key = any($2) and outcome in ('DRAFT_CREATED','REJECTED','DUPLICATE')`, [feed, keys]);
        return new Set(rows.map((r) => `${r.external_key}|${r.payload_checksum}`));
      },
      async writeItem(runId, it) {
        const r = await inSp(() => c.query(`insert into public.ca_sync_items (run_id, feed, external_key, payload_checksum, outcome, recovered, gate, error_code, attempts, article_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [runId, it.feed, it.external_key, it.payload_checksum, it.outcome, it.recovered, it.gate, it.error_code, it.attempts, it.article_id]));
        if (!r.ok) {
          if (r.code === '23505') return { duplicateKey: true };
          throw Object.assign(new Error('item'), { dbCode: r.code });
        }
        return { duplicateKey: false };
      },
      async finishRun(runId, status, cts, code) {
        const cols = Object.keys(cts);
        const r = await c.query(`update public.ca_sync_runs set status = $2, ended_at = $3, error_code = $4, ${cols.map((k, i) => `${k} = $${i + 5}`).join(', ')} where id = $1 and status = 'RUNNING'`, [runId, status, iso(now()), code, ...cols.map((k) => cts[k])]);
        if (r.rowCount !== 1) throw new Error('finish');
      },
      async purgeBefore() {
        return 0; // never deletes here: the gate only ever removes its own QA rows (L-7)
      },
      async recentRuns(since, limit) {
        return q(`select started_at::text, ended_at::text, trigger, status, dry_run, error_code, inspected, drafted, recovered, duplicates, rejected, failed, retries, rejected_adapter, rejected_gate1, rejected_gate2, rejected_gate3, rejected_gate4, gate_read_failures, feed_files_read from public.ca_sync_runs where started_at >= $1 order by started_at desc limit $2`, [since, limit]).then((rows) => rows.map((r) => ({ ...r, started_at: iso(Date.parse(r.started_at)), ended_at: r.ended_at ? iso(Date.parse(r.ended_at)) : null })));
      },
      async lastSuccessAt() {
        const r = await one(`select started_at from public.ca_sync_runs where not dry_run and status in ('COMPLETED','PARTIAL') order by started_at desc limit 1`);
        return r ? iso(new Date(r.started_at).getTime()) : null;
      },
      async oldestRunAt() {
        const r = await one(`select started_at from public.ca_sync_runs order by started_at asc limit 1`);
        return r ? iso(new Date(r.started_at).getTime()) : null;
      },
    };
    /** importDraft's own BEGIN / COMMIT / ROLLBACK become a savepoint inside the gate transaction (never a real commit) */
    const gateDb = {
      async query(sql, params) {
        const s = String(sql).trim().toUpperCase();
        if (/^BEGIN$/.test(s)) return c.query('SAVEPOINT ca75_import');
        if (/^COMMIT$/.test(s)) return c.query('RELEASE SAVEPOINT ca75_import');
        if (/^ROLLBACK$/.test(s)) return c.query('ROLLBACK TO SAVEPOINT ca75_import');
        if (/^(BEGIN|COMMIT|ROLLBACK|END|START|SAVEPOINT|RELEASE)\b/.test(s)) throw new Error('CA75-LIVE: unexpected transaction control');
        return c.query(sql, params);
      },
    };
    const newsDate = new Date(Date.now()).toISOString();
    const qaItem = (n) => ({
      id: `qa-ca75-live-${RUN}-${n}`,
      title: `QA CA75 LIVE ${RUN} fixture item ${n} on a national scheme review`,
      summary: [
        `QA fixture point one for item ${n}: the ministry reviewed the scheme progress across states.`,
        `QA fixture point two for item ${n}: the review covered funding, coverage and timelines.`,
        `Exam Relevance: QA fixture fact ${n} on scheme governance and centre-state coordination.`,
      ],
      link: `https://www.thehindu.com/news/national/qa-ca75-live-${RUN}-${n}/article${n}.ece`,
      primaryCategory: 'national',
      secondaryCategories: ['polity'],
      importance: 7,
      examTags: ['SSC CGL'],
      source: 'The Hindu',
      feedName: 'QA fixture feed',
      date: newsDate,
    });
    const feedItems = [qaItem(1), qaItem(2)];
    const urls = F.feedFileUrls(clockMs);
    const fakeFetch = async (url) => {
      const body = url === urls[0].url ? JSON.stringify(feedItems) : '';
      return { status: url === urls[0].url ? 200 : 404, headers: { get: () => null }, text: async () => body };
    };
    const deps = {
      store: sqlStore,
      fetchImpl: fakeFetch,
      resolveMaps: async () => {
        if (!qaTopic) throw Object.assign(new Error('no topic'), { errorCode: 'TAXONOMY_UNRESOLVED' });
        return { taxonomyNodeId: qaTopic, examIdMap };
      },
      now,
      sleep: async () => {},
      random: () => 0.5,
      db: gateDb,
    };
    const asService = async (fn) => {
      await c.query('SET LOCAL ROLE service_role');
      try {
        return await fn();
      } finally {
        await c.query('RESET ROLE');
      }
    };

    // ---------------------------------------------------------------- L-5 dry run
    const before5 = await counts();
    const dry = await asService(() => runScheduledSync({ trigger: 'manual', dryRun: true }, deps));
    const after5 = await counts();
    const contentSame = CA_TABLES.every((t) => after5[t] === before5[t]);
    check(
      'L-5 dry run (real runner + five gates, as service_role): 2 would draft, yet no content row, no item row, one run row',
      dry.status === 'COMPLETED' && dry.counts.inspected === 2 && dry.counts.drafted === 2 /* 7.5a: a dry run counts the items that WOULD be drafted */ && dry.counts.rejected === 0 && dry.counts.failed === 0 && contentSame && after5.ca_sync_items === before5.ca_sync_items && after5.ca_sync_runs === before5.ca_sync_runs + 1,
      `${dry.status}/${dry.errorCode} ${JSON.stringify(dry.counts)} content ${contentSame} items +${after5.ca_sync_items - before5.ca_sync_items} runs +${after5.ca_sync_runs - before5.ca_sync_runs}`,
    );

    // ---------------------------------------------------------------- L-6 real QA run
    const real = await asService(() => runScheduledSync({ trigger: 'qa', dryRun: false }, deps));
    const qaItems = await q(`select outcome, article_id from public.ca_sync_items where run_id = any($1)`, [myRuns]);
    const ids = qaItems.map((i) => i.article_id).filter(Boolean);
    const arts = ids.length ? await q(`select status, created_by is null no_author, published_version_id is null no_pointer, published_at is null not_published from public.current_affairs_articles where id = any($1)`, [ids]) : [];
    check(
      'L-6a real QA run: 2 DRAFTs created through importDraft (DRAFT, no author, no publication fields), 2 item rows',
      real.status === 'COMPLETED' && real.counts.drafted === 2 && qaItems.length === 2 && qaItems.every((i) => i.outcome === 'DRAFT_CREATED') && arts.length === 2 && arts.every((a) => a.status === 'DRAFT' && a.no_author && a.no_pointer && a.not_published),
      `${real.status}/${real.errorCode} ${JSON.stringify(real.counts)} items ${qaItems.length} articles ${arts.length}`,
    );
    const anonA = await asRole('anon', `select count(*)::int n from public.current_affairs_articles where id = any($1)`, [ids]);
    const anonV = await asRole('anon', `select count(*)::int n from public.current_affairs_article_versions where article_id = any($1)`, [ids]);
    const authA = await asRole('authenticated', `select count(*)::int n from public.current_affairs_articles where id = any($1)`, [ids]);
    check(
      'L-6b the QA DRAFTs are invisible to anon and to a signed-in user (articles + versions)',
      anonA.ok && anonA.v[0].n === 0 && anonV.ok && anonV.v[0].n === 0 && authA.ok && authA.v[0].n === 0,
      JSON.stringify({ anonA: anonA.ok ? anonA.v[0].n : anonA.code, anonV: anonV.ok ? anonV.v[0].n : anonV.code, authA: authA.ok ? authA.v[0].n : authA.code }),
    );
    const slugs = ids.length ? (await q(`select slug from public.current_affairs_articles where id = any($1)`, [ids])).map((r) => r.slug) : [];
    // the sitemap's own query (app/sitemap.ts, SITEMAP-CA-1) run as anon, then caSitemapEntries
    const sm = await asRole(
      'anon',
      `select a.slug, a.status, a.published_version_id, a.news_date::text, a.published_at, a.updated_at,
              case when v.id is null then null else json_build_object('status', v.status, 'published_at', v.published_at) end published_version
         from public.current_affairs_articles a left join public.current_affairs_article_versions v on v.id = a.published_version_id
        where a.status = 'PUBLISHED' and a.published_version_id is not null`,
    );
    const entries = sm.ok ? caSitemapEntries('https://couragelibrary.in', sm.v).entries : null;
    const listed = entries ? entries.filter((e) => slugs.some((s) => e.url.endsWith(`/current-affairs/${encodeURIComponent(s)}`))).length : -1;
    check('L-6c the sitemap query (anon) + caSitemapEntries list none of the QA DRAFTs', slugs.length === 2 && listed === 0, `slugs ${slugs.length} listed ${listed} ${sm.ok ? '' : sm.code}`);
    const again = await asService(() => runScheduledSync({ trigger: 'qa', dryRun: false }, deps));
    const itemsAfter = (await one(`select count(*)::int n from public.ca_sync_items`)).n;
    check(`L-6d a re-run decides 0 new items (the item key) and writes 0 articles (${myRuns.length} run rows by this gate)`, again.status === 'COMPLETED' && again.counts.inspected === 0 && itemsAfter === base.ca_sync_items + 2, `${again.status} ${JSON.stringify(again.counts)} items ${itemsAfter - base.ca_sync_items}`);

    // ---------------------------------------------------------------- L-7 the gate removes its QA rows; counts = baseline
    const clean = await inSp(async () => {
      if (ids.length) {
        // only the QA DRAFTs this gate created (DRAFT, no author, ids from its own QA item rows); versions, sources and
        // mappings go with them (ON DELETE CASCADE, migration 061)
        const d = await c.query(`delete from public.current_affairs_articles where id = any($1) and status = 'DRAFT' and created_by is null`, [ids]);
        if (d.rowCount !== ids.length) throw new Error('not all QA drafts removed');
      }
      // its own run rows only (item rows go with them: ON DELETE CASCADE, migration 195)
      const d2 = await c.query(`delete from public.ca_sync_runs where id = any($1)`, [myRuns]);
      if (d2.rowCount !== myRuns.length) throw new Error('not all QA run rows removed');
    });
    const end = await counts();
    const same = Object.keys(base).every((k) => end[k] === base[k]);
    console.log(`INFO  counts after the QA clean-up ${JSON.stringify(end)}`);
    check('L-7 the QA rows are removed and every count equals the baseline (7 CA tables + 2 run-log tables)', clean.ok && same, clean.ok ? JSON.stringify(Object.fromEntries(Object.keys(base).filter((k) => end[k] !== base[k]).map((k) => [k, end[k] - base[k]]))) : clean.code);

    // ---------------------------------------------------------------- negative controls (DDL: --pre / --local only)
    if (APPLY_IN_TX) {
      const nc = async (label, ddl, fn) => {
        const r = await inSp(async () => {
          await c.query(ddl);
          return (await fn()).length > 0;
        }, { undo: true });
        check(`${label} (negative control: the check must FAIL)`, r.ok && r.v === true, r.ok ? 'the check passed' : r.code);
      };
      // LIVE-ISOLATION-1 I-5: each DDL line carries its own --pre / --local guard (never runs in the default CI mode)
      if (PRE || LOCAL) await nc('NC-1 without the single-RUNNING index, L-3', 'DROP INDEX public.ca_sync_runs_one_running', L3);
      if (PRE || LOCAL) await nc('NC-2 with an anon SELECT grant, L-2', 'GRANT SELECT ON public.ca_sync_runs TO anon; CREATE POLICY ca75_nc ON public.ca_sync_runs FOR SELECT TO anon USING (true)', L2);
      if (PRE || LOCAL) await nc('NC-3 without the item key, L-4', 'DROP INDEX public.ca_sync_items_key', L4);
    }
  } catch (e) {
    if (!e.stop) check('CA75-LIVE crashed', false, `${e.code || ''} ${String(e.message).slice(0, 200)}`);
  } finally {
    await c.query('ROLLBACK').catch(() => undefined);
    await c.end().catch(() => undefined);
  }
  console.log(`\n${NAME}: ${passed}/${passed + failed} passed`);
  if (!process.exitCode) process.exitCode = failed ? 1 : 0;
})().catch((e) => {
  console.log(`CA75-LIVE crashed: ${String(e && e.message).slice(0, 300)}`);
  process.exit(1);
});
