#!/usr/bin/env node
/**
 * ROUTE-BUDGET-STABLE-KEY (owner, 2026-12-21) — the ci-gates.yml `server-checks` job, run locally (owner rule
 * 2026-11-24, docs/ops/RELEASE_RUNBOOK.md "Before every push" item 5). Same env as the job (its job-level env block is read
 * from the workflow, so it cannot drift), the same fixed CI-only server-action key (scripts/ci/ci-server-action-key.cjs),
 * the same checks in the same order, the same Supabase blackhole. No .env.local, no DB, no network.
 *
 *   node scripts/ci/server-checks-local.cjs                          build + every check (≈ the CI job)
 *   node scripts/ci/server-checks-local.cjs --no-build --build-log=<file>   reuse ./.next (STABLE-KEY-BUILD still proves its key)
 *   --port=<n>   server port (default 3300; another lane may hold it)   --temp=<dir>   logs (default: OS temp)
 *   --lane=<LANE>  the HEAVY-LOCK lane name (default: HEAVY_LOCK_LANE, else SC-<folder>)   --wait-min=<n> (default 240)
 *   --plan [--free-gb=<n>]   print the lock + build NODE_OPTIONS it would use, and exit (self-test)
 * LOCAL-BUILD-HEAP (owner named OK, 2 Jan 2027): it takes a HEAVY-LOCK kind=exclusive lock first (no other heavy job on
 * the machine while it runs; waits for every other lock to go), and gives the build --max-old-space-size=3072 ONLY when
 * >= 3 GB is free at start (after the lock), else Node's default heap as before. CI workflows and the deploy build are
 * not affected: this file runs only on a laptop.
 * One line per check, then `SERVER-CHECKS-LOCAL: N/N passed`; exit 1 on any failure.
 * The key-gate (K-6) checks that every --id of the CI job appears here.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { KEY_NAME, CI_KEY } = require('./ci-server-action-key.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').split('=').slice(1).join('=');
const NO_BUILD = process.argv.includes('--no-build');
const PORT = Number(arg('port') || 3300);
const TEMP = path.resolve(arg('temp') || fs.mkdtempSync(path.join(os.tmpdir(), 'server-checks-local-')));

// the job-level env of the server-checks job, as CI sets it (fake public values only)
const wf = fs.readFileSync(path.join(ROOT, '.github/workflows/ci-gates.yml'), 'utf8');
const job = (wf.split(/\n {2}server-checks:\n/)[1] || '').split(/\n {2}[\w-]+:\n/)[0];
const jobEnv = Object.fromEntries(((/\n {4}env:\n((?: {6}.*\n| *#.*\n)+)/.exec('\n' + job) || [])[1] || '')
  .split('\n').map((l) => /^ {6}([A-Z_][A-Z0-9_]*):\s*(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].trim()]));
if (!jobEnv.NEXT_PUBLIC_SUPABASE_URL || !/\.invalid$/.test(jobEnv.NEXT_PUBLIC_SUPABASE_URL)) {
  console.log('SERVER-CHECKS-LOCAL: FAIL could not read the server-checks job env (want the .invalid Supabase URL)');
  process.exit(1);
}
const ENV = {
  ...process.env,
  CI: 'true', // as GitHub sets it: no .env.local is read (scripts/db/_db-env.cjs)
  CI_QUIET: '1',
  NEXT_TELEMETRY_DISABLED: '1',
  ...jobEnv,
  [KEY_NAME]: CI_KEY,
  RUNNER_TEMP: TEMP,
};
for (const k of ['SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_DB_URL', 'DATABASE_URL', 'NODE_OPTIONS']) delete ENV[k];
fs.mkdirSync(path.join(TEMP, 'server'), { recursive: true });
fs.mkdirSync(path.join(TEMP, 'ci-quiet'), { recursive: true });

// LOCAL-BUILD-HEAP: the exclusive lock, then the heap decision (see the header)
const HEAP_FREE_BYTES = 3 * 2 ** 30;
const buildNodeOptions = (freeBytes) => (freeBytes >= HEAP_FREE_BYTES ? '--stack-trace-limit=100 --max-old-space-size=3072' : '--stack-trace-limit=100');
const HELD = process.env.HEAVY_LOCK_HELD || '';
const LANE = (arg('lane') || process.env.HEAVY_LOCK_LANE || `SC-${path.basename(ROOT)}`).replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 60);
if (HELD && HELD !== 'exclusive') {
  console.log(`SERVER-CHECKS-LOCAL: FAIL started under a HEAVY-LOCK "${HELD}" slot — it takes an EXCLUSIVE lock itself: run it directly`);
  process.exit(1);
}
if (process.argv.includes('--plan')) {
  const free = arg('free-gb') ? Number(arg('free-gb')) * 2 ** 30 : os.freemem();
  console.log(`lock: ${HELD ? 'exclusive, already held' : `exclusive as ${LANE}`}\nbuild NODE_OPTIONS: ${buildNodeOptions(free)}`);
  process.exit(0);
}
if (!HELD) {
  try {
    require('./heavy-lock.cjs').take(LANE, 'exclusive', { waitMin: Number(arg('wait-min')) || 240, what: 'server-checks-local' });
  } catch (e) {
    console.log(`SERVER-CHECKS-LOCAL: FAIL ${e.message}`);
    process.exit(1);
  }
  console.log(`HEAVY-LOCK taken: ${LANE} (exclusive) — released when the checks end`);
}
const FREE_AT_START = os.freemem();
const BUILD_NODE_OPTIONS = buildNodeOptions(FREE_AT_START);

const results = [];
function run(id, argv, extraEnv = {}) {
  const t = Date.now();
  // every command is `node …` (run-quiet resolves npm itself): no shell, so the quoted gate strings stay one argument each
  const r = spawnSync(argv[0] === 'node' ? process.execPath : argv[0], argv.slice(1), { cwd: ROOT, env: { ...ENV, ...extraEnv }, stdio: 'inherit' });
  const ok = r.status === 0;
  results.push({ id, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id} (${Math.round((Date.now() - t) / 1000)} s)`);
  return ok;
}
const Q = (id, ...cmd) => ['node', 'scripts/ci/run-quiet.cjs', '--id', id, ...cmd];
const gate = (id, cmd) => `node scripts/ci/run-quiet.cjs --id ${id} -- ${cmd}`;
const WS = (log) => ['node', 'scripts/live/with-server.cjs', `--port=${PORT}`, '--health-path=auth/login', '--gate-timeout=300', `--log=${path.join(TEMP, 'server', log)}`, '--'];
const BLACKHOLE = { NODE_OPTIONS: '--require ./scripts/live/supabase-blackhole.cjs' };

console.log(`server-checks (local) — logs in ${TEMP}`);
if (!NO_BUILD) {
  console.log(`SC-BUILD heap: ${/max-old-space/.test(BUILD_NODE_OPTIONS) ? '3072 MB' : 'Node default'} (free ${(FREE_AT_START / 2 ** 30).toFixed(2)} GB at start; 3 GB heap needs >= 3 GB)`);
  if (!run('SC-BUILD', Q('SC-BUILD', '--timeout', '900', '--crash-message', '--build-diag', '--keep-log', path.join(TEMP, 'build-diag'), '--', 'npm', 'run', 'build'), { NODE_OPTIONS: BUILD_NODE_OPTIONS })) {
    console.log('SERVER-CHECKS-LOCAL: FAIL the build failed — nothing else runs');
    process.exit(1);
  }
}
const BUILD_LOG = NO_BUILD ? path.resolve(arg('build-log') || '') : path.join(TEMP, 'ci-quiet', 'SC-BUILD.log');
if (!fs.existsSync(BUILD_LOG)) {
  console.log('SERVER-CHECKS-LOCAL: FAIL no build log (with --no-build pass --build-log=<the next build output>) — BRAND2 P-07 reads it');
  process.exit(1);
}
run('SHARP-TRACE', Q('SHARP-TRACE', '--timeout', '300', '--', 'node', 'scripts/ci/sharp-trace-check.cjs'));
run('STABLE-KEY-BUILD', Q('STABLE-KEY-BUILD', '--timeout', '60', '--', 'node', 'scripts/ci/ci-server-action-key.cjs', '--assert-ci-build=.next'));
run('ROUTE-JS-BUDGET', Q('ROUTE-JS-BUDGET', '--timeout', '120', '--', 'node', 'scripts/ci/route-js-budget.cjs'));
run('FAKE-SUPABASE-FENCE-BUILD', Q('FAKE-SUPABASE-FENCE-BUILD', '--timeout', '300', '--', 'node', 'scripts/test_fake_supabase_fence.cjs', '--build'));
// 1) flags OFF (Supabase refused)
run('MODE-1 flags off', [...WS('off.log'),
  gate('AUTH1-2B2-PROBE-OFF', 'node scripts/test_auth1_2b2.cjs --probe'),
  gate('AUTH1-2B1-PROBE-OFF', 'node scripts/test_auth1_2b1.cjs --probe'),
  gate('PAGE-AUTH-PROBE', 'node scripts/test_page_auth.cjs --probe'),
  gate('BRAND2-PROBE', 'node scripts/test_brand2.cjs --probe'),
  gate('OG-IMAGE-1-PROBE', 'node scripts/test_og_image1.cjs --probe')], { ...BLACKHOLE, BUILD_LOG, AUTH1_BLACKHOLE: 'refuse' });
// 2) flags ON with the CI test keys (Supabase refused)
run('MODE-2 flags on', [...WS('on.log'),
  gate('AUTH1-2B2-PROBE-ON', 'node scripts/test_auth1_2b2.cjs --probe'),
  gate('AUTH1-2B1-PROBE-ON', 'node scripts/test_auth1_2b1.cjs --probe')], {
  ...BLACKHOLE, AUTH1_BLACKHOLE: 'refuse', AUTH_CAPTCHA_ENABLED: 'true', NEXT_PUBLIC_TURNSTILE_SITE_KEY: ENV.CI_TURNSTILE_TEST_SITE_KEY,
  AUTH_GOOGLE_ENABLED: 'true', NEXT_PUBLIC_GOOGLE_CLIENT_ID: ENV.CI_GOOGLE_TEST_CLIENT_ID,
});
// 3) + 4) AUTH-1 resilience: Supabase refused, then hanging
run('MODE-3 refuse', [...WS('res-refuse.log'), gate('AUTH1-RESILIENCE-REFUSE', 'node scripts/test_auth1.cjs --resilience=refuse')], { ...BLACKHOLE, AUTH1_BLACKHOLE: 'refuse' });
run('MODE-4 hang', [...WS('res-hang.log'), gate('AUTH1-RESILIENCE-HANG', 'node scripts/test_auth1.cjs --resilience=hang')], { ...BLACKHOLE, AUTH1_BLACKHOLE: 'hang' });
run('LOG-SCAN', ['node', 'scripts/ci/log-scan.cjs', path.join(TEMP, 'ci-quiet')]);

const ok = results.filter((r) => r.ok).length;
console.log(`\nSERVER-CHECKS-LOCAL: ${ok}/${results.length} passed${ok === results.length ? '' : ' — failed: ' + results.filter((r) => !r.ok).map((r) => r.id).join(', ')}`);
process.exit(ok === results.length ? 0 : 1);
