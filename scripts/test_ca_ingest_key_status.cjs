#!/usr/bin/env node
/**
 * CA-INGEST-KEY-STATUS — offline gate (no network, no DB; 2026-12-08). The Current Affairs health check
 * (services/current-affairs-production-sync.service.ts checkHealth → GET /api/admin/current-affairs/sync-status) must
 * report the ingestion gateway the way the machine import route (app/api/admin/current-affairs/import/route.ts) decides
 * it: AVAILABLE only when CURRENT_AFFAIRS_INGESTION_KEY or INGESTION_SERVICE_SECRET is set; otherwise KEY_MISSING (the
 * route answers a Bearer call with 401) — a service-role key or a DB URL alone no longer counts.
 *   C-01 behaviour (fake env, db adapter stub): neither key + service-role key + DB URL → KEY_MISSING, overall DEGRADED
 *        (a warning, not HEALTHY); CURRENT_AFFAIRS_INGESTION_KEY → AVAILABLE, HEALTHY; INGESTION_SERVICE_SECRET →
 *        AVAILABLE; blank values count as missing; DB unreachable still → UNHEALTHY
 *   C-02 static: the route's key expression is exactly the two env vars the health check reads; the type union carries
 *        KEY_MISSING; no secret value is put into the health result
 *   C-03 negative controls: mutated copies (service-role key counted again; DB URL counted again; KEY_MISSING → AVAILABLE;
 *        KEY_MISSING left HEALTHY) must each FAIL C-01
 * Run: node scripts/test_ca_ingest_key_status.cjs
 */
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
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 900)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
function mut(src, from, to) {
  assert(src.includes(from), `mutation does not apply: ${from.slice(0, 80)}`);
  return src.split(from).join(to);
}

const REL = 'services/current-affairs-production-sync.service.ts';
const SRC = read(REL);
function load(src = SRC) {
  const filename = path.join(ROOT, REL);
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true }, fileName: filename }).outputText;
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  const realRequire = m.require.bind(m);
  const stubs = {
    '@/types/current-affairs': {},
    '@/services/current-affairs-feed-adapter.service': { CurrentAffairsFeedAdapter: class {} },
    '@/services/current-affairs-validation.service': { CurrentAffairsValidationService: class {} },
    '@/services/current-affairs-import.service': { CurrentAffairsImportService: class {} },
  };
  m.require = (id) => (Object.prototype.hasOwnProperty.call(stubs, id) ? stubs[id] : realRequire(id));
  m._compile(out, filename);
  return m.exports.CurrentAffairsProductionSyncService;
}

const ENV_KEYS = ['CURRENT_AFFAIRS_INGESTION_KEY', 'INGESTION_SERVICE_SECRET', 'SUPABASE_SERVICE_ROLE_KEY', 'POSTGRES_URL_NON_POOLING', 'DATABASE_URL', 'POSTGRES_URL', 'SUPABASE_DB_URL', 'NEXT_PUBLIC_SUPABASE_URL'];
// fake, test-only values (no real host / key)
const FAKE = {
  SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-not-a-key',
  DATABASE_URL: 'postgresql://u:p@db.invalid.test:5432/postgres?sslmode=require',
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.invalid.test',
  INGEST: 'test-ingestion-key-0123456789',
};
async function health(Svc, env, dbOk = true) {
  const saved = {};
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  Object.assign(process.env, env);
  try {
    const db = { query: async () => { if (!dbOk) throw new Error('down'); return { rows: [{ ping: 1 }] }; } };
    return await Svc.checkHealth(db);
  } finally {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}
async function checkBehaviour(Svc) {
  const bad = [];
  const want = async (label, env, gw, status, dbOk = true) => {
    let h;
    try {
      h = await health(Svc, env, dbOk);
    } catch (e) {
      bad.push(`${label}: threw ${String(e && e.message).slice(0, 80)}`);
      return;
    }
    if (h.ingestionGateway !== gw || h.status !== status) bad.push(`${label}: ${h.ingestionGateway} / ${h.status} (want ${gw} / ${status})`);
  };
  const base = { SUPABASE_SERVICE_ROLE_KEY: FAKE.SUPABASE_SERVICE_ROLE_KEY, DATABASE_URL: FAKE.DATABASE_URL, NEXT_PUBLIC_SUPABASE_URL: FAKE.NEXT_PUBLIC_SUPABASE_URL };
  await want('no ingestion key, service-role key + DB URL set', base, 'KEY_MISSING', 'DEGRADED');
  await want('no ingestion key, DB URL only', { DATABASE_URL: FAKE.DATABASE_URL }, 'KEY_MISSING', 'DEGRADED');
  await want('no ingestion key, POSTGRES_URL_NON_POOLING only', { POSTGRES_URL_NON_POOLING: FAKE.DATABASE_URL }, 'KEY_MISSING', 'DEGRADED');
  await want('blank ingestion keys', { ...base, CURRENT_AFFAIRS_INGESTION_KEY: '', INGESTION_SERVICE_SECRET: '' }, 'KEY_MISSING', 'DEGRADED');
  await want('CURRENT_AFFAIRS_INGESTION_KEY set', { ...base, CURRENT_AFFAIRS_INGESTION_KEY: FAKE.INGEST }, 'AVAILABLE', 'HEALTHY');
  await want('INGESTION_SERVICE_SECRET set', { ...base, INGESTION_SERVICE_SECRET: FAKE.INGEST }, 'AVAILABLE', 'HEALTHY');
  await want('key set, DB unreachable', { ...base, CURRENT_AFFAIRS_INGESTION_KEY: FAKE.INGEST }, 'AVAILABLE', 'UNHEALTHY', false);
  await want('no key, DB unreachable', base, 'KEY_MISSING', 'UNHEALTHY', false);
  const h = await health(Svc, { ...base, CURRENT_AFFAIRS_INGESTION_KEY: FAKE.INGEST });
  const blob = JSON.stringify(h);
  for (const v of [FAKE.INGEST, FAKE.SUPABASE_SERVICE_ROLE_KEY, 'db.invalid.test']) if (blob.includes(v)) bad.push('a secret / host value is in the health result');
  return bad;
}

(async () => {
  console.log('CA-INGEST-KEY-STATUS — the ingestion gateway reports KEY_MISSING when the import route would answer 401\n');

  await test('C-01 behaviour: no ingestion key → KEY_MISSING (DEGRADED); either key → AVAILABLE; DB down → UNHEALTHY', async () => {
    const bad = await checkBehaviour(load());
    assert(bad.length === 0, bad.join('\n        '));
    return '8 cases + no values in the result';
  });

  await test('C-02 static: route and health check read the same two keys; the type union has KEY_MISSING', async () => {
    const route = read('app/api/admin/current-affairs/import/route.ts');
    assert(/const configuredKey = process\.env\.CURRENT_AFFAIRS_INGESTION_KEY \|\| process\.env\.INGESTION_SERVICE_SECRET;/.test(route), 'the import route key expression changed — update the health check to match');
    assert(/const hasIngestionKey = !!\(process\.env\.CURRENT_AFFAIRS_INGESTION_KEY \|\| process\.env\.INGESTION_SERVICE_SECRET\);/.test(SRC), 'health check key expression is not exactly the two route keys');
    const types = read('types/current-affairs.ts');
    assert(/ingestionGateway: 'AVAILABLE' \| 'UNAVAILABLE' \| 'KEY_MISSING';/.test(types), 'ProductionSyncHealthStatus.ingestionGateway lacks KEY_MISSING');
  });

  await test('C-03 negative controls: each mutated copy FAILS C-01', async () => {
    const KEYEXPR = 'const hasIngestionKey = !!(process.env.CURRENT_AFFAIRS_INGESTION_KEY || process.env.INGESTION_SERVICE_SECRET);';
    const MUTANTS = [
      ['service-role key counted again', mut(SRC, KEYEXPR, 'const hasIngestionKey = !!(process.env.CURRENT_AFFAIRS_INGESTION_KEY || process.env.INGESTION_SERVICE_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY);')],
      ['DB URL counted again', mut(SRC, KEYEXPR, 'const hasIngestionKey = !!(process.env.CURRENT_AFFAIRS_INGESTION_KEY || process.env.INGESTION_SERVICE_SECRET || process.env.DATABASE_URL || process.env.POSTGRES_URL_NON_POOLING);')],
      ['KEY_MISSING reported as AVAILABLE', mut(SRC, "hasIngestionKey ? 'AVAILABLE' : 'KEY_MISSING'", "'AVAILABLE'")],
      ['KEY_MISSING left HEALTHY', mut(SRC, " || ingestionGateway === 'KEY_MISSING') {", ') {')],
    ];
    const missed = [];
    for (const [label, src] of MUTANTS) if ((await checkBehaviour(load(src))).length === 0) missed.push(label);
    assert(missed.length === 0, `mutants NOT caught: ${missed.join('; ')}`);
    return `${MUTANTS.length}/${MUTANTS.length} mutants caught`;
  });

  console.log(`\nCA-INGEST-KEY-STATUS: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('Suite crashed:', e && e.stack ? e.stack.slice(0, 600) : e);
  process.exit(1);
});
