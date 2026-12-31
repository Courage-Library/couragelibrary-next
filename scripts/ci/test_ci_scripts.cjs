/**
 * CI-1 Stage 2 — tests for the CI support code (offline; fake values only).
 *   C-1 readEnv(): no .env.local + CI=true → reads process.env only; writes no file
 *   C-2 readEnv(): no .env.local + CI unset → throws ENV_MISSING (unchanged local behaviour)
 *   C-3 readEnv(): .env.local present → file values, process.env still wins (unchanged)
 *   C-4 log-scan self-test (planted fake secret / ref / host / IPv4 / IPv6 / JWT / pg URL / auth header / DB host → FAIL;
 *       clean log passes; empty dir FAILs)
 *   C-5 mask-derived self-test (count only outside GitHub Actions; ::add-mask:: lines only on Actions)
 *   C-6 with-server binds the server to 127.0.0.1 (static)
 * Run: node scripts/ci/test_ci_scripts.cjs
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
let passed = 0;
let failed = 0;
const test = (name, fn) => { try { const info = fn(); passed++; console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`); } catch (e) { failed++; console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 800)}`); } };
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };

/** a throw-away project root holding a copy of _db-env.cjs, optionally with a fake .env.local */
function sandbox(withEnvFile) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-env-'));
  fs.mkdirSync(path.join(dir, 'scripts', 'db'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'scripts/db/_db-env.cjs'), path.join(dir, 'scripts/db/_db-env.cjs'));
  if (withEnvFile) fs.writeFileSync(path.join(dir, '.env.local'), 'FAKE_A=from-file\nFAKE_B=file-b\n');
  return dir;
}
const probe = (dir, env) => spawnSync(process.execPath, ['-e', `try { const e = require(${JSON.stringify(path.join(dir, 'scripts/db/_db-env.cjs'))}).readEnv(); console.log(JSON.stringify({ a: e('FAKE_A') || null, b: e('FAKE_B') || null })); } catch (err) { console.log('THROW ' + err.message.split(':')[0]); }`],
  { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env }, encoding: 'utf8' }).stdout.trim();

console.log('CI-1 Stage 2 — CI support code');

test('C-1 readEnv: no .env.local + CI=true → process.env only; no file written', () => {
  const dir = sandbox(false);
  const out = probe(dir, { CI: 'true', FAKE_A: 'from-env' });
  const files = fs.readdirSync(dir);
  fs.rmSync(dir, { recursive: true, force: true });
  assert(out === JSON.stringify({ a: 'from-env', b: null }), `got ${out}`);
  assert(!files.includes('.env.local') && files.length === 1, `files written: ${files.join(', ')}`);
  return 'env value read; nothing written';
});

test('C-2 readEnv: no .env.local + CI unset → throws ENV_MISSING', () => {
  const dir = sandbox(false);
  const out = probe(dir, { FAKE_A: 'from-env' });
  const out2 = probe(dir, { CI: '1', FAKE_A: 'from-env' }); // only the exact value 'true' enables the fallback
  fs.rmSync(dir, { recursive: true, force: true });
  assert(out === 'THROW ENV_MISSING' && out2 === 'THROW ENV_MISSING', `got ${out} / ${out2}`);
  return 'throws (CI unset and CI=1)';
});

test('C-3 readEnv: .env.local present → file values; process.env wins (unchanged)', () => {
  const dir = sandbox(true);
  const out = probe(dir, { CI: 'true', FAKE_B: 'env-b' });
  fs.rmSync(dir, { recursive: true, force: true });
  assert(out === JSON.stringify({ a: 'from-file', b: 'env-b' }), `got ${out}`);
  return 'file + env precedence';
});

test('C-4 log-scan self-test (planted patterns FAIL, clean passes, empty FAILs)', () => {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'log-scan.cjs'), '--self-test'], { encoding: 'utf8' });
  const lines = r.stdout.split('\n').filter((l) => /self-test:/.test(l));
  assert(r.status === 0 && lines.length >= 11 && lines.every((l) => l.startsWith('PASS')), r.stdout.slice(-600));
  return `${lines.length} self-test checks`;
});

test('C-5 mask-derived self-test', () => {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'mask-derived.cjs'), '--self-test'], { encoding: 'utf8' });
  const lines = r.stdout.split('\n').filter((l) => /self-test:/.test(l));
  assert(r.status === 0 && lines.length >= 8 && lines.every((l) => l.startsWith('PASS')), r.stdout.slice(-600));
  return `${lines.length} self-test checks`;
});

test('C-6 with-server binds next start to 127.0.0.1', () => {
  const s = fs.readFileSync(path.join(ROOT, 'scripts/live/with-server.cjs'), 'utf8');
  assert(/'start', '-p', String\(PORT\), '-H', '127\.0\.0\.1'/.test(s), 'next start is not bound to 127.0.0.1');
  return 'bound';
});

// ---- PUBLIC-HARDEN-1: public-repo log hardening
const fakeGate = (body) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rq-')); const f = path.join(d, 'gate.cjs'); fs.writeFileSync(f, body); return { d, f }; };
const quiet = (id, file, env = {}) => spawnSync(process.execPath, [path.join(__dirname, 'run-quiet.cjs'), '--id', id, '--', process.execPath, file],
  { encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, RUNNER_TEMP: os.tmpdir(), ...env } });

test('C-7 run-quiet prints ONE summary line (ID, status, counts, failing IDs) and no detail text', () => {
  const { d, f } = fakeGate("console.log('  PASS  K-1 secret-detail-alpha ok');\nconsole.log('  FAIL  P-9 exposes fn_detail_beta to anon');\nconsole.log('  WARN  VACUOUS x');\nconsole.log('\\nSuite: 1/2 passed');\nprocess.exit(1);\n");
  const r = quiet('FAKE-GATE', f);
  fs.rmSync(d, { recursive: true, force: true });
  const out = r.stdout.trim();
  assert(r.status === 1, `exit ${r.status}`);
  assert(out.split('\n').length === 1 && /^FAKE-GATE FAIL exit 1 — passed 1\/2 · fail-lines 1 · warns 1 · failing \[P-9\]$/.test(out), `summary: ${out}`);
  assert(!/detail-alpha|fn_detail_beta|exposes/.test(out), 'detail text leaked');
  return out;
});

test('C-8 run-quiet: a planted secret in the gate output → FAIL, output withheld', () => {
  const { d, f } = fakeGate("console.log('  PASS  X ok ' + process.env.SUPABASE_SERVICE_ROLE_KEY);\n");
  const r = quiet('LEAKY-GATE', f, { SUPABASE_SERVICE_ROLE_KEY: 'fake-planted-service-role-0123456789' });
  fs.rmSync(d, { recursive: true, force: true });
  assert(r.status === 1 && /^LEAKY-GATE FAIL — log scan: 1 finding\(s\) \[secret\] — output withheld$/.test(r.stdout.trim()), `got ${r.status}: ${r.stdout.trim()}`);
  assert(!r.stdout.includes('fake-planted'), 'secret printed');
  return 'withheld';
});

test('C-18 CI-PORT-1: with-server waits for the port of a just-stopped server, BOUNDED, then still refuses', () => {
  const s = fs.readFileSync(path.join(ROOT, 'scripts/live/with-server.cjs'), 'utf8');
  assert(/const PORT_WAIT_MS = (\d+);/.test(s) && Number(s.match(/const PORT_WAIT_MS = (\d+);/)[1]) <= 30000, 'bounded wait (≤ 30 s)');
  assert(/while \(!\(await portFree\(PORT\)\) && Date\.now\(\) - portWaitStart < PORT_WAIT_MS\) await sleep\(500\);/.test(s), 'polls within the bound');
  assert(/if \(!\(await portFree\(PORT\)\)\) \{ console\.error\(`\[with-server\] port \$\{PORT\} is in use — stop the other server first \(refusing to start\)`\); process\.exit\(2\); \}/.test(s), 'the refusal stands after the wait');
});

test('C-9 with-server never prints the server log tail when CI_QUIET=1', () => {
  const s = fs.readFileSync(path.join(ROOT, 'scripts/live/with-server.cjs'), 'utf8');
  assert(/if \(process\.env\.CI_QUIET === '1'\) return '\(server log withheld in CI/.test(s), 'CI_QUIET guard missing in tail()');
  return 'guarded';
});

test('C-10 workflow is public-safe: no artifact upload except the failure-only sanitized build log (CI-FLAKE-1), no tee, CI_QUIET=1, every gate via run-quiet, actions pinned, push main (code only) + dispatch, never pull_request', () => {
  const w = fs.readFileSync(path.join(ROOT, '.github/workflows/ci-gates.yml'), 'utf8');
  // CI-FLAKE-1 amendment (architect ruling 2026-10-28): the ONLY artifact allowed is the sanitized build log, on failure
  // only, from $RUNNER_TEMP/build-diag (run-quiet --keep-log: scanned lines + env lines redacted), pinned, ≤ 7 days
  // CI-LIVE-GATES-1 amendment (owner 2026-11-13): + ONE more of the same kind — the sanitized UX2A-LIVE log, failure only,
  // pages shard only, from $RUNNER_TEMP/gate-logs, written only by run-quiet --keep-log on that one gate
  const uploads = [...w.matchAll(/- name: ([^\n]*)\n((?: {8}[^\n]*\n)+)/g)].filter((m) => /upload-artifact/.test(m[2]));
  // CI-LEAN-2: + the build log of live-gates-tail (the db object group's second shard) — the same failure-only kind
  // CI-COST-1 fix 3 (owner, 2026-12-25): + the job live-build's failure-only build log (5 build logs)
  assert(uploads.length === 6, `artifact uploads: ${uploads.length} (expected the 5 failure-only build logs + the failure-only UX2A-LIVE gate log)`);
  const sameKind = (body, ifLine, dir) => new RegExp(`^ {8}if: ${ifLine}$`, 'm').test(body) && /^ {8}uses: actions\/upload-artifact@[0-9a-f]{40} /m.test(body)
    && new RegExp(`^ {10}path: \\$\\{\\{ runner\\.temp \\}\\}/${dir}/$`, 'm').test(body) && /^ {10}retention-days: [1-7]$/m.test(body) && !/\n {10}path: [^\n]*\n {12}/.test(body);
  const build = uploads.filter(([, , body]) => sameKind(body, 'failure\\(\\)', 'build-diag'));
  // CI-DIAG-L13-K14 (owner 2026-11-13): the gate-log upload covers the pages AND security shards (QBKEY1 joins UX2A-LIVE)
  // Q5-DIAG (owner 2026-12-11): dbfree joins (CONTENT-PURGE-169-LIVE's sanitized Q-5 detail, failure only)
  const gate = uploads.filter(([, , body]) => sameKind(body, "failure\\(\\) && \\(matrix\\.shard == 'pages' \\|\\| matrix\\.shard == 'security' \\|\\| matrix\\.shard == 'dbfree'\\)", 'gate-logs'));
  assert(build.length === 5 && gate.length === 1, `an artifact upload that is not a failure-only sanitized log (build-diag ×5, gate-logs ×1): build ${build.length}, gate ${gate.length}\n${uploads.map((u) => u[2]).join('\n')}`);
  assert((w.match(/--keep-log "\$RUNNER_TEMP\/build-diag"/g) || []).length === 5, 'the build-diag folder is written only by run-quiet --keep-log (the sanitizer)');
  const gateKeeps = [...w.matchAll(/"\$Q ([A-Z0-9-]+) --keep-log \$RUNNER_TEMP\/gate-logs -- /g)].map((m) => m[1]);
  assert(JSON.stringify(gateKeeps) === '["CONTENT-PURGE-169-LIVE","QBKEY1","UX2A-LIVE"]' && (w.match(/gate-logs/g) || []).length === 5, `the gate-logs folder is written only by run-quiet --keep-log on CONTENT-PURGE-169-LIVE, QBKEY1 and UX2A-LIVE (got ${JSON.stringify(gateKeeps)})`);
  assert(!/\btee\b/.test(w), 'tee present');
  assert(/CI_QUIET: '1'/.test(w), 'CI_QUIET not set');
  const gateLines = w.split('\n').filter((l) => /node scripts\/(test_|smoke\/|e2e\/|diag\/net-probe|ci\/db-sessions)/.test(l) && !/^\s*#/.test(l));
  const unwrapped = gateLines.filter((l) => !/run-quiet\.cjs --id|\$Q [A-Z0-9-]+ --|\bq [A-Z0-9-]+ /.test(l));
  assert(gateLines.length >= 40 && unwrapped.length === 0, `gate lines ${gateLines.length}; unwrapped: ${unwrapped.map((l) => l.trim().slice(0, 60)).join(' | ')}`);
  const uses = w.match(/uses: \S+/g) || [];
  assert(uses.length >= 6 && uses.every((u) => /@[0-9a-f]{40}$/.test(u)), 'unpinned action');
  // CI-1 finalised (#65): dispatch kept + push to main for code changes (docs-only skipped); never pull_request
  const code = w.replace(/#.*$/gm, '');
  assert(/^on:\n {2}workflow_dispatch:/m.test(code) && !/pull_request/.test(code), 'dispatch missing or pull_request present');
  const push = (code.match(/^ {2}push:\n((?: {4}.*\n)+)/m) || [])[1] || '';
  // DEPLOY-GATE-1 (owner 2026-11-23): EVERY push to main runs (no paths filter) so the checks Vercel waits for always
  // report; the docs-only fast path is the `scope` job (scripts/ci/change-scope.cjs, same docs rule as the old filter)
  assert(/branches: \[main\]/.test(push) && !/paths(-ignore)?:/.test(push), 'push must be main-only with no paths filter (DEPLOY-GATE-1)');
  assert(/\n {2}scope:\n[\s\S]*?run: node scripts\/ci\/change-scope\.cjs/.test(code), 'the scope job (docs-only fast path) is missing');
  // CI-LEAN-1 (decision #73): live = nightly schedule + manual dispatch only (never on push); the pre-promotion smoke is in .github/workflows/cloudflare-deploy.yml
  // CHECK-CLAIMS-DISPATCH (owner 2026-12-22): a check_claims_only dispatch skips live-queue (and with it every live job)
  assert(/if: github\.event_name == 'schedule' \|\| \(github\.event_name == 'workflow_dispatch' && inputs\.live && !inputs\.check_claims_only\)/.test(code), 'live must run on schedule / dispatch only');
  // the check-claims job: dispatch-only (check_claims_only), ci-live, ONE gate (--check-claims), no build / server / other gate
  const cc = (code.match(/\n {2}check-claims:\n((?: {4}.*\n|\s*\n)+)/) || [])[1] || '';
  const ccRuns = cc.match(/node scripts\/[^\s"]+\.cjs[^\n]*/g) || [];
  assert(/^ {4}if: github\.event_name == 'workflow_dispatch' && inputs\.check_claims_only$/m.test(cc) && / {4}environment: ci-live\n/.test(cc), 'check-claims must be dispatch-only (check_claims_only) in ci-live');
  assert(ccRuns.filter((r) => /--id /.test(r) && !/DB-SESSIONS-POST/.test(r)).length === 1 && /--id MFA-CHECK-CLAIMS --timeout \d+ -- node scripts\/live\/test_mfa_session_bound\.cjs --check-claims$/.test(ccRuns.find((r) => /MFA-CHECK-CLAIMS/.test(r)) || '') && !/npm run build|with-server|admin_mfa/.test(cc), `check-claims must run ONLY test_mfa_session_bound.cjs --check-claims: ${ccRuns.join(' | ')}`);
  // CHECK-CLAIMS-LAZY (owner 2026-12-22; dispatch 51098542505 crashed at load): the gate the job runs reads the 184
  // migration / rollback SQL ONLY in loadMigrationSql(), called ONLY from dbBlocks() — so --check-claims runs without 184
  const lazyProblems = (g) => {
    const p = [];
    const fnStart = g.indexOf('function loadMigrationSql() {');
    const fnBody = fnStart < 0 ? '' : g.slice(fnStart, g.indexOf('\n}', fnStart));
    const outside = g.replace(fnBody, '');
    if (fnStart < 0) p.push('no loadMigrationSql()');
    if (/readFileSync\([^)]*(supabase\/migrations|184_rollback)/.test(outside)) p.push('a 184 SQL file is read outside loadMigrationSql()');
    const calls = [...g.matchAll(/loadMigrationSql\(\);/g)].map((m) => g.lastIndexOf('async function ', m.index));
    if (calls.length !== 1 || !g.startsWith('async function dbBlocks()', calls[0])) p.push('loadMigrationSql() must be called once, from dbBlocks()');
    return p;
  };
  const gateSrc = fs.readFileSync(path.join(ROOT, 'scripts/live/test_mfa_session_bound.cjs'), 'utf8').replace(/\r\n/g, '\n');
  assert(lazyProblems(gateSrc).length === 0, `check-claims gate: ${lazyProblems(gateSrc).join('; ')}`);
  const topLevel = gateSrc.replace('let SQL = null;', "const SQL0 = fs.readFileSync(path.join(ROOT, 'supabase/migrations', FILE), 'utf8');\nlet SQL = null;");
  const calledInCheckClaims = gateSrc.replace('async function checkClaims() {\n', 'async function checkClaims() {\n  loadMigrationSql();\n');
  assert(lazyProblems(topLevel).length > 0 && lazyProblems(calledInCheckClaims).length > 0, 'lazy-load check is blind (top-level read / load in checkClaims not caught)');
  assert(/\n {2}scope:\n {4}#[^\n]*\n {4}#[^\n]*\n {4}if: \$\{\{ !\(github\.event_name == 'workflow_dispatch' && inputs\.check_claims_only\) \}\}/.test(w) || /\n {2}scope:\n(?: {4}#.*\n)* {4}if: \$\{\{ !\(github\.event_name == 'workflow_dispatch' && inputs\.check_claims_only\) \}\}/.test(w), 'a check_claims_only dispatch must skip scope (offline / server-checks / worker-probe)');
  // DEPLOY-GATE-1 (design (i)): no push-run deploy-smoke job in ci-gates. RELEASE-1: the production deploy + its smokes are
  // .github/workflows/cloudflare-deploy.yml (Vercel's deploy-smoke.yml / post-promotion-smoke.yml retired)
  assert(!/\n {2}(deploy|prod)-smoke:\n/.test(code) && !/prod_smoke/.test(code), 'ci-gates must not have a deploy-smoke / prod-smoke job (the deploy is cloudflare-deploy.yml)');
  assert(fs.existsSync(path.join(ROOT, '.github/workflows/cloudflare-deploy.yml')) && !fs.existsSync(path.join(ROOT, '.github/workflows/deploy-smoke.yml')), 'cloudflare-deploy.yml (the production deploy) missing, or the retired Vercel deploy-smoke.yml back');
  assert(/^ {2}schedule:\n {4}- cron: '0 21 \* \* \*'/m.test(code), 'nightly schedule (~02:30 IST) missing');
  assert(/cancel-in-progress: false/.test(code), 'concurrency must not cancel in progress');
  // L8-DIAG (owner, 2026-12-02): LANDING1-PAGES may add files to the failure-only gate-logs artifact ONLY via l8Diag —
  // under gate-logs/landing1-l8, only for a failing L-8 view (cls ≥ 0.1), a screenshot + the shift JSON of a public page
  const lp = fs.readFileSync(path.join(ROOT, 'scripts/live/test_landing1_pages.cjs'), 'utf8').replace(/\r\n/g, '\n');
  const l8Ok = (s) => /const L8_DIR = process\.env\.RUNNER_TEMP \? path\.join\(process\.env\.RUNNER_TEMP, 'gate-logs', 'landing1-l8'\) : null;/.test(s)
    && /if \(cls >= 0\.1\) await l8Diag\(\{ page: p, url, vw, cls, shifts \}\);/.test(s)
    && (s.match(/fs\.writeFileSync\(|\.screenshot\(\{ path:/g) || []).every((_, i, all) => all.length >= 1)
    && [...s.matchAll(/(fs\.writeFileSync|\.screenshot)\(\{? ?path\.join\((\w+)|fs\.writeFileSync\(path\.join\((\w+)/g)].every((m) => (m[2] || m[3]) === 'L8_DIR' || (m[2] || m[3]) === 'SHOT_DIR')
    && !/cookies\(|process\.env\.(?!RUNNER_TEMP)[A-Z_]*KEY/.test(s.slice(s.indexOf('async function l8Diag'), s.indexOf('async function l8Diag') + 1200));
  assert(l8Ok(lp), 'LANDING1-PAGES L8-DIAG: files only under gate-logs/landing1-l8 and only for a failing view');
  assert(!l8Ok(lp.replace('if (cls >= 0.1) await l8Diag(', 'await l8Diag(')), 'negative control: L8-DIAG on every view not caught');
  return `${gateLines.length} gate lines wrapped; ${uses.length} actions pinned; L8-DIAG failure-only`;
});

test('C-11 with-server precheck: foreign next server / lighthouse / port-targeting processes detected; ours ignored (SECDEF-S2-2)', () => {
  const { classifyCommand } = require(path.join(ROOT, 'scripts/live/_foreign.cjs'));
  const R = 'E:\\Courage Library';
  const cases = [
    ['node C:/npm/node_modules/npm/bin/npx-cli.js next start -p 3100', 'next server'],
    ['"node" "D:\\Other\\node_modules\\.bin\\..\\next\\dist\\bin\\next" start -p 3100', 'next server'],
    ['node C:/tmp/scratchpad/lh/cls.mjs http://localhost:3100', 'lighthouse / audit script'],
    ['node D:/x/node_modules/lighthouse/cli/index.js http://localhost:3000', 'lighthouse / audit script'],
    ['node E:\\Courage Library\\node_modules\\next\\dist\\bin\\next start -p 3300 -H 127.0.0.1', null],
    ['node scripts/test_auth1.cjs --live', null],
    ['node D:/other/serve.js http://localhost:3300/x', 'process targeting :3300'],
    ['node D:/other/serve.js --port=33001', null],
  ];
  const bad = cases.filter(([c, want]) => classifyCommand(c, R, 3300) !== want).map(([c, want]) => `${want} ← ${c.slice(0, 50)}`);
  assert(bad.length === 0, bad.join(' | '));
  // WITH-SERVER-PORT (owner, 2026-12-02): ONLY a process aimed at the runner's own port blocks; another worktree / project
  // on another port never does (the case that blocked LANDING-2: another session's `next start -p 3109`)
  const { blocksPort } = require(path.join(ROOT, 'scripts/live/_foreign.cjs'));
  const portCases = [
    ['node E:/cl-admin-mfa-ux-1/node_modules/next/dist/bin/next start -p 3109 -H 127.0.0.1', 3300, false],
    ['node C:/npm/node_modules/npm/bin/npx-cli.js next start -p 3300', 3300, true],
    ['node D:/x/node_modules/next/dist/bin/next start', 3000, true],
    ['node D:/x/node_modules/next/dist/bin/next start', 3300, false],
    ['node D:/other/serve.js http://localhost:3300/x', 3300, true],
    ['node D:/x/node_modules/lighthouse/cli/index.js http://localhost:3000', 3300, false],
    ['node D:/x/node_modules/lighthouse/cli/index.js http://127.0.0.1:3300', 3300, true],
    ['node E:\\Courage Library\\node_modules\\next\\dist\\bin\\next start -p 3300 -H 127.0.0.1', 3300, false],
  ];
  const wrong = portCases.filter(([c, p, want]) => blocksPort(c, R, p) !== want).map(([c, p, want]) => `${want} @${p} ← ${c.slice(0, 50)}`);
  assert(wrong.length === 0, `blocksPort: ${wrong.join(' | ')}`);
  const src = fs.readFileSync(path.join(ROOT, 'scripts/live/with-server.cjs'), 'utf8');
  const wired = (s) => /const foreign = foreignServerProcesses\(ROOT, PORT\);/.test(s) && /const blocking = foreign\.filter\(\(p\) => p\.blocks\);/.test(s) && /if \(blocking\.length\) \{[\s\S]*?refusing to start[\s\S]*?process\.exit\(2\);/.test(s) && !/if \(foreign\.length\) \{[\s\S]*?process\.exit\(2\)/.test(s);
  assert(wired(src), 'the runner must refuse ONLY on processes aimed at its own port (others are a note)');
  // negative controls: refusing on ANY foreign process again, or a blocksPort that never blocks, is caught
  assert(!wired(src.replace('if (blocking.length) {', 'if (foreign.length) {')), 'negative control: refusing on any foreign process not caught');
  const fsrc = fs.readFileSync(path.join(ROOT, 'scripts/live/_foreign.cjs'), 'utf8');
  const broken = fsrc.replace('if (!kind) return false;', 'return false;');
  const m = { exports: {} };
  new Function('module', 'exports', 'require', broken)(m, m.exports, require);
  assert(portCases.some(([c, p, want]) => m.exports.blocksPort(c, R, p) !== want), 'negative control: a blocksPort that never blocks not caught');
  return `${cases.length} kinds + ${portCases.length} port cases; runner refuses only for its own port; 2 negative controls`;
});

test('C-12 run-quiet: a crash with 0 summary lines yields ONE safe diag token (names only, log-scanned); self-test', () => {
  const st = spawnSync(process.execPath, [path.join(ROOT, 'scripts/ci/run-quiet.cjs'), '--self-test'], { encoding: 'utf8' });
  assert(st.status === 0, `self-test: ${st.stdout.trim()}`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rq-crash-'));
  const crash = path.join(tmp, 'crash.cjs');
  const SECRET = 'planted-value-must-not-print-0123456789';
  fs.writeFileSync(crash, `console.error('value ${SECRET}'); throw new Error('ENV_MISSING: NEXT_PUBLIC_SUPABASE_URL / POSTGRES_URL_NON_POOLING');\n`);
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/ci/run-quiet.cjs'), '--id', 'C12-CRASH', '--', process.execPath, crash], { encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: tmp } });
  const line = (r.stdout || '').trim();
  assert(r.status === 1 && /C12-CRASH FAIL exit 1 .* · diag MISSING_ENV:NEXT_PUBLIC_SUPABASE_URL,POSTGRES_URL_NON_POOLING$/.test(line), `summary: ${line}`);
  assert(!line.includes(SECRET) && line.split('\n').length === 1, 'detail text leaked into the summary');
  fs.rmSync(tmp, { recursive: true, force: true });
  return line.replace(/^C12-CRASH /, '');
});

test('C-13 anonymous smoke needs ONLY public values (ci-public least privilege): no DB / CA / service-role read', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts/smoke/anonymous-smoke.cjs'), 'utf8');
  const bad = ['refFromEnv', 'dbTarget', 'POSTGRES_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'PROD_CA', 'SUPABASE_ACCESS_TOKEN'].filter((k) => src.includes(k));
  assert(bad.length === 0, `anonymous smoke references: ${bad.join(', ')}`);
  assert(/refFromPublicUrl\(env\)/.test(src) && /assertProjectRef\(/.test(src), 'ref lock (public URL + sha256) missing');
  return 'public URL ref lock only';
});

test('C-14 run-quiet passes a wrapped gate\'s "--self-test" to the gate (it must not run run-quiet\'s own self-test)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rq-flag-'));
  const gate = path.join(tmp, 'gate.cjs');
  fs.writeFileSync(gate, "console.log(process.argv.includes('--self-test') ? 'PASS  gate ran its own self-test' : 'FAIL  flag lost');\n");
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/ci/run-quiet.cjs'), '--id', 'C14', '--', process.execPath, gate, '--self-test'], { encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: tmp } });
  fs.rmSync(tmp, { recursive: true, force: true });
  const line = (r.stdout || '').trim();
  assert(r.status === 0 && /^C14 PASS exit 0 — passed 1 line\(s\) · fail-lines 0/.test(line), `got: ${line}`);
  return 'gate executed with its flag';
});

test('C-15 every job has timeout-minutes (CI-FIX-1 + OFFLINE-JOB-HEADROOM: offline 20 · server-checks 20 · live-journeys 45 · scope 5; CI-SPEED-1 + CI-DB-SHARD-BUDGET + CI-LEAN-2: live-gates per shard db 45 · dbfree 20 · security 27 · pages 20; live-gates-tail dbtail 45)', () => {
  const w = fs.readFileSync(path.join(ROOT, '.github/workflows/ci-gates.yml'), 'utf8');
  const jobsAt = w.indexOf('\njobs:\n');
  assert(jobsAt > 0, 'no jobs block');
  const blocks = w.slice(jobsAt).split(/\n(?= {2}[a-z][\w-]*:\n)/).slice(1);
  // CI-SPEED-1 (architect 2026-10-29): the interim 60 is gone — live-gates runs as 3 shards, each with a limit of ~1.5 x
  // its measured job time (dispatch 40919071379: the db shard's gates sum to ~25 min, security ~12, pages ~7, + ~2 build)
  // CI-DB-SHARD-BUDGET (owner 2026-11-15): db ≈ 35.4 min of 52, dbfree ≈ 6.5 min of 10 (run 43703568734; each ≤ 70%)
  // CI-LEAN-2 (owner 2026-12-10): the db shard (52, at its cap) is cut in two SEQUENTIAL shards, db + dbtail, each
  // ≈ 31 min of job (28.4 / 29.0 min pinned gate time) → 45 each (≥ 15 % headroom; never above the old 52)
  // Q5-TIMEOUT (owner 2026-12-12): dbfree 10 → 15 (CONTENT-PURGE-169-LIVE joined; ≈ 10.1 min of job → 67 %)
  // RBAC-FIX (dispatch 50631466351): dbfree 15 → 20 (RBAC-178-LIVE ~150 s in CI; PAY1-B3-LIVE / CONTENT-PURGE-169-LIVE were cut off)
  // OFFLINE-JOB-HEADROOM (owner 2026-12-27): offline 15 → 20 (10–14 min of job; nightly 52030159159 cut off at 15.1)
  const want = { offline: 20, 'server-checks': 20, 'live-journeys': 45, 'live-gates': 'db 45 · dbfree 20 · security 27 · pages 20', 'live-gates-tail': 'dbtail 45', scope: 5 };
  const got = {};
  for (const b of blocks) {
    const name = b.match(/^ {2}([a-z][\w-]*):/)[1];
    const t = b.match(/^ {4}timeout-minutes: (\d+)$/m);
    if (!t && /^ {4}timeout-minutes: \$\{\{ matrix\.timeout \}\}$/m.test(b)) {
      const inc = [...b.matchAll(/- shard: ([a-z]+)\n\s+timeout: (\d+)/g)].map((m) => `${m[1]} ${m[2]}`);
      got[name] = inc.length ? inc.join(' · ') : null;
    } else got[name] = t ? Number(t[1]) : null;
  }
  const names = Object.keys(got);
  assert(names.length >= 4, `jobs found: ${names.join(', ')}`); // GATE-HYGIENE-1
  const missing = names.filter((n) => got[n] === null);
  assert(missing.length === 0, `jobs without timeout-minutes: ${missing.join(', ')}`);
  const wrong = Object.entries(want).filter(([n, v]) => got[n] !== v).map(([n, v]) => `${n}: ${got[n]} (want ${v})`);
  assert(wrong.length === 0, wrong.join('; '));
  return names.map((n) => `${n} ${got[n]}`).join(' · ');
});

test('C-17 CI-LIVE-SPLIT-1: the nightly live gates run in 2 parallel jobs (+ OPS-LEAN-1 live-serial after them) and NOTHING is skipped', () => {
  const w = fs.readFileSync(path.join(ROOT, '.github/workflows/ci-gates.yml'), 'utf8').replace(/\r\n/g, '\n');
  const job = (n) => {
    const i = w.indexOf(`\n  ${n}:\n`);
    assert(i > 0, `job ${n} missing`);
    const rest = w.slice(i + 1);
    const next = rest.slice(1).search(/\n {2}(?:[a-z][\w-]*:\n|# -{10})/);
    return next > 0 ? rest.slice(0, next + 1) : rest;
  };
  assert(!/\n {2}live:\n/.test(w), 'the single live job still exists');
  const A = job('live-journeys');
  // CI-LEAN-2: the db object group's second shard runs in live-gates-tail (after live-gates) — counted with live-gates
  const B = job('live-gates') + job('live-gates-tail');
  // OPS-LEAN-1 (owner 2026-12-08): FEEDBACK-1-LIVE runs alone in live-serial, after both parallel jobs
  const S = job('live-serial');
  // CI-LIVE-GATES-1: a gate line may carry run-quiet's --keep-log <dir> between its ID and "--"
  const ids = (b) => [...b.matchAll(/"\$Q ([A-Z0-9-]+)(?: --keep-log \S+)? -- /g)].map((m) => m[1]);
  // E2E-FIXTURE-MOCK (owner E2, 2026-12-10): + E2E-FIXTURE-INVISIBLE (live-journeys, right after the probe)
  // the canonical nightly list (38 gates as before the split, + CA1-TAXONOMY-LIVE, CA2-INTAKE-LIVE, CA3-LESSONS-LIVE, CA4-LESSONS-LIVE, LESSON-PROMPT-2-LIVE, CA5-COURSES-LIVE, LESSON-PERF, CA6-SEO-LIVE, CA7-LIVE, LAUNCH-MODE-1-LIVE, SYLIMPORT1-SCOPE-CONTROLS) — each in exactly one job; the QA-session probe in both
  // MFA-FACTOR-REMOVED-SESSION (184, owner 2026-12-21): + MFA-SIGNOUT-LIVE (dbfree) and MFA-SESSION-BOUND-LIVE (live-serial)
  // AUTH-HARDEN-1-CAPTCHA (owner, 2026-12-21): + CAPTCHA-NEGATIVE-LIVE (live-journeys, after E2E-FIXTURE-INVISIBLE; public key, sign-in only)
  // INC-11 (owner 23 Dec 2026): + PRIVACY-185-LIVE (dbfree, after PRIVACY-181-LIVE; read-only after the apply)
  // OTP-ATTEMPT-LIMIT 186 (owner 25 Dec 2026): + OTP-ATTEMPT-186-LIVE (dbfree, after PRIVACY-185-LIVE; random keys, everything rolled back)
  // SIGNED-IN-DEVICES 189 (owner 26 Dec 2026): + SIGNED-IN-DEVICES-LIVE (dbfree, after OTP-ATTEMPT-186-LIVE; stub accounts, rolled back) and
  //   SIGNED-IN-DEVICES-AUTH-LIVE (right after it; ONE throwaway student, removed in a finally — NO-SHARED-SIGNOUT N-1b / N-9)
  // ONBOARD-1 Phase C 183 (applied 24 Dec 2026): + ONBOARD-1-C-LIVE (dbfree, after ONBOARD-1-LIVE; stub accounts, everything rolled back)
  // MOCK-RULES 2a 193 (owner go 27 Dec 2026): + MOCK-RULES2A-LIVE (dbtail, after SEC-HARDEN-167-LIVE — it uses the QA exam; own cycle 2055, stub accounts,
  //   everything rolled back; both switch states inside the transaction, production stays OFF)
  // CA-8.1 195 (owner OK 30 Dec 2026, #175): + CA75-LIVE (dbtail, right after MOCK-RULES2A-LIVE; one rolled-back transaction, QA rows removed)
  // CA-8.4 196 (owner named OK 31 Dec 2026, C-17): + CA84-LIVE (dbtail, right after CA75-LIVE; one rolled-back transaction)
  // TOPIC-MASTERY-1 197 (owner 31 Dec 2026): + TOPIC-MASTERY-197-LIVE (db, before EXAM-CATEGORIES-LIVE; one rolled-back transaction, stub students)
  // PRIVACY-1 181 (applied 23 Dec 2026): + PRIVACY-181-LIVE (dbfree, after RBAC-180-LIVE; everything rolled back, team tokens via the AAL2 helper)
  // CI-HYGIENE-1 (owner 27 Dec 2026): + ONBOARD-FIX-1-B-LIVE (security, right before PAY1-REVOKE-LIVE; B-1..B-8, stub accounts rolled back; B-9 rollback DDL local only)
  const CANON = ['QA-SESSION-PROBE', 'E2E-FIXTURE-INVISIBLE', 'CAPTCHA-NEGATIVE-LIVE', 'SECDEF-RATCHET', 'RLS', 'QF1-DB', 'QBKEY1', 'SECDEF-S2-1', 'TYPES1-CLOSE', 'GAP2-4A', 'READERS', 'SYLIMPORT1', 'SYLIMPORT1-SCOPE-CONTROLS', 'CLEANUP-1', 'JOURNEY', 'LINEAGE', 'DRILL1', 'STUDENT-DRILL', 'CLEANUP-2', 'FIXTURE', 'SMOKE-STUDENT-MISTAKE-1', 'SMOKE-STUDENT-MISTAKE-2', 'SMOKE-STUDENT-MISTAKE-3', 'VAULT-HEALTH', 'F9-PRICING', 'ADMIN-D1-D2', 'CA1-TAXONOMY-LIVE', 'CA2-INTAKE-LIVE', 'CA3-LESSONS-LIVE', 'CA4-LESSONS-LIVE', 'LESSON-PROMPT-2-LIVE', 'CA5-COURSES-LIVE', 'LESSON-PERF', 'CA6-SEO-LIVE', 'CA7-LIVE', 'LAUNCH-MODE-1-LIVE', 'CATEGORY-ROUTE-LIVE', 'SMOKE-ADMIN-PAGES', 'SMOKE-STUDENT-PAGES', 'SMOKE-STAFF-CONTENT', 'SMOKE-ADMIN-HOME', 'FLAGS-LIVE', 'UX2A-LIVE', 'LANDING1-PAGES', 'UX2B-LIVE', 'AUTH1-2B1-LIVE', 'CA-ROUTES', 'SEC1B-LIVE', 'SEC1C-LIVE', 'SEC1D-LIVE', 'ADMIN-SEC-1-LIVE', 'ADMIN-DATA-1-LIVE', 'ANON-SMOKE-LOCAL', 'INTAKE-ASSIST-1-LIVE', 'PUBLISH-IMPACT-LIVE', 'PUBLISH-CONFIRM-LIVE', 'EXAM-LOGO-1-LIVE', 'LOGO-UX1-E2E', 'EXAM-NOTE-PROMPT-1-LIVE', 'EXAM-CATEGORIES-LIVE', 'TOPIC-MASTERY-197-LIVE', 'SITE-MEDIA-LIVE', 'SITE-GALLERY-LIVE', 'SITE-MEDIA-NO-EMAIL-LIVE', 'USERNAME-1-LIVE', 'ONBOARD-1-LIVE', 'ONBOARD-1-C-LIVE', 'RBAC-178-LIVE', 'RBAC-180-LIVE', 'PRIVACY-181-LIVE', 'PRIVACY-185-LIVE', 'OTP-ATTEMPT-186-LIVE', 'SIGNED-IN-DEVICES-LIVE', 'SIGNED-IN-DEVICES-AUTH-LIVE', 'RBAC-RB-PAGE-LIVE', 'RBAC-SWITCH-LIVE', 'COURSE-UX-1-LIVE', 'SYLLABUS-MAP-B1-LIVE', 'SYLLABUS-MAP-B2-LIVE', 'SYLLABUS-MAP-B3-READER-LIVE', 'SINGLE-SOURCE-LIVE', 'EXAM-INTAKE-E1-LIVE', 'EXAM-INTAKE-E2-LIVE', 'TEST-CONTENT-155-LIVE', 'ADMIN-QA-EXCLUDE-LIVE', 'PATTERN-INTAKE-P1-LIVE', 'MOCK-SAFETY-LIVE', 'SECTION-CHOICE-GROUP-LIVE', 'SYLLABUS-ALIAS-GUARD-LIVE', 'MOCK-MEDIUM-LIVE', 'QUESTION-SUBTOPIC-MAP-LIVE', 'PASSAGE-GROUPS-P1-LIVE', 'PASSAGE-GROUPS-P2A-LIVE', 'PASSAGE-GROUPS-P2B-LIVE', 'TAXONOMY-MERGE-FK-CLASSIFIED-LIVE', 'SEC-HARDEN-167-LIVE', 'MOCK-RULES2A-LIVE', 'CA75-LIVE', 'CA84-LIVE', 'TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE', 'PAY1-B1-LIVE', 'PAY1-B2A-LIVE', 'PAY1-B2B-LIVE', 'PAY1-PUBLIC-READS-LIVE', 'SERVICE-ROLE-RPC-GRANTS-LIVE', 'PAY1-REVOKE-LIVE', 'ONBOARD-FIX-1-B-LIVE', 'PAY1-B3-LIVE', 'CONTENT-PURGE-169-LIVE', 'LESSON-PERF-B3-LIVE', 'PAY1-B4-LIVE', 'PAY1-B5-LIVE', 'PAY1-B6-LIVE', 'PAY1-P1-LIVE', 'FEEDBACK-1-LIVE', 'MFA-SIGNOUT-LIVE', 'MFA-SESSION-BOUND-LIVE'];
  const a = ids(A), b = ids(B);
  const serial = [...S.matchAll(/\$Q ([A-Z0-9-]+) -- /g)].map((m) => m[1]);
  // RBAC-FIX (dispatch 50631466351): + RBAC-SWITCH-LIVE, the 973-cell matrix, alone after the shards (runner round trips)
  // MFA-FACTOR-REMOVED-SESSION (migration 184, owner 2026-12-21): + MFA-SESSION-BOUND-LIVE (the rule case by case, alone)
  assert(JSON.stringify(serial) === '["FEEDBACK-1-LIVE","RBAC-SWITCH-LIVE","MFA-SESSION-BOUND-LIVE"]', `live-serial runs exactly FEEDBACK-1-LIVE, RBAC-SWITCH-LIVE, MFA-SESSION-BOUND-LIVE (got ${serial})`);
  const all = [...a, ...b, ...serial].filter((x) => x !== 'QA-SESSION-PROBE');
  assert(a[0] === 'QA-SESSION-PROBE' && b[0] === 'QA-SESSION-PROBE' && ids(job('live-gates-tail'))[0] === 'QA-SESSION-PROBE', 'each job starts with the QA-session probe');
  assert(new Set(all).size === all.length, `a gate runs twice: ${all.filter((x, i) => all.indexOf(x) !== i)}`);
  const missing = CANON.filter((x) => x !== 'QA-SESSION-PROBE' && !all.includes(x));
  const extra = all.filter((x) => !CANON.includes(x));
  assert(missing.length === 0 && extra.length === 0, `missing ${missing} · unknown ${extra}`);
  // student-data writers only in live-journeys (the final cleanup / fixture too); the same rules in both jobs
  // QF1-DB too: its BASE-1 before/after counts cover student tables, so it must never overlap the journeys (run 40465685537)
  for (const x of ['E2E-FIXTURE-INVISIBLE', 'CLEANUP-1', 'JOURNEY', 'LINEAGE', 'DRILL1', 'STUDENT-DRILL', 'CLEANUP-2', 'FIXTURE', 'QF1-DB']) assert(a.includes(x), `${x} must run in live-journeys`);
  // E2E-FIXTURE-MOCK: FIXTURE-FINAL is retired (the kept fixture would sit on the run's deleted fixture mock); the fixture
  // mock's sweep / create / delete steps only in live-journeys (their order + always(): gate E2E-FIXTURE-MOCK)
  assert(/CLEANUP-FINAL/.test(A) && !/FIXTURE-FINAL/.test(A) && !/CLEANUP-FINAL|FIXTURE-FINAL/.test(B), 'final cleanup only in live-journeys; FIXTURE-FINAL retired');
  assert(['E2E-FIXTURE-SWEEP', 'E2E-FIXTURE-CREATE', 'E2E-FIXTURE-DELETE'].every((x) => A.includes(`--id ${x} `) && !B.includes(x)), 'the fixture-mock sweep / create / delete steps run in live-journeys only');
  for (const [n, j] of [['live-journeys', A], ['live-gates', B]]) {
    // LIVE-QUEUE-1 (re-pointed, rule kept): both live jobs also wait for the live-queue job (first in, first out)
    // OPS-LEAN-1 B1: + the nightly skip (needs.live-queue.outputs.skip — set only for an unchanged green nightly SHA)
    // CI-SPEED-1 A (owner 2026-12-13): behind the live queue only — offline runs in parallel (LIVE-QUEUE-1 LQ-3 keeps it in every run)
    // CI-COST-1 fix 3: + live-build (the run's one production build) — still behind the live queue
    assert(/needs: \[live-queue(?:, live-build)?\]/.test(j) && /if: \(github\.event_name == 'schedule' \|\| \(github\.event_name == 'workflow_dispatch' && inputs\.live\)\) && needs\.live-queue\.outputs\.skip != 'true'\n/.test(j), `${n}: same trigger (nightly / dispatch live=true) behind the live queue`);
    assert(/environment: ci-live/.test(j) && /E2E_KEEP_USER: '1'/.test(j) && /QA_SESSION_CACHE_DIR: \$\{\{ runner\.temp \}\}\/qa-session/.test(j), `${n}: same secrets environment + QA session rules`);
    assert(/DB-SESSIONS-PRE/.test(j) && /DB-SESSIONS-POST/.test(j) && /log-scan\.cjs/.test(j), `${n}: orphan-session checks + log scan`);
    assert(!/needs: live/.test(j), `${n}: the jobs run in parallel`);
  }
  return `live-journeys ${a.length} · live-gates + live-gates-tail ${b.length} · live-serial ${serial.length} (= ${CANON.length} + the probe)`;
});

test('C-16 no QA password sign-in in any script (decision #74: CAPTCHA-safe QA sessions); only the negative login-page tests submit the form, with fixed dummy passwords', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'node_modules' ? [] : walk(path.join(d, e.name))) : /\.c?js$/.test(e.name) ? [path.join(d, e.name)] : []));
  const files = walk(path.join(ROOT, 'scripts'));
  assert(files.length >= 100, `scripts scanned ${files.length}`); // GATE-HYGIENE-1
  const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');
  // AUTH-HARDEN-1-CAPTCHA: + the offline gate that pins the negative captcha probe (it names the grant in its checks)
  const SELF = new Set(['scripts/ci/test_ci_scripts.cjs', 'scripts/live/qa-session.cjs', 'scripts/test_qa_session.cjs', 'scripts/test_auth_harden1_captcha.cjs']);
  // negative login-page tests (CAPTCHA on): they may type a FIXED dummy password into the form — never a real one
  // AUTH-UX-1: the auth page checks type a FIXED dummy into the password field of the LOCAL fixture (dev/auth-fixture,
  // EXAM_UX_FIXTURE builds only) to test the eye toggle / the consent and security gates — they never submit to Supabase
  // (each such step asserts 0 POST requests); the literal-only rule below still applies
  const DUMMY_FILL_ALLOWED = new Set(['scripts/test_auth1.cjs', 'scripts/test_sec1d_redirects.cjs', 'scripts/live/test_auth_ux1_pages.cjs']);
  // AUTH-HARDEN-1-CAPTCHA (owner, 2026-12-21): the NEGATIVE captcha probe sends the password grant on purpose — to prove
  // Supabase REFUSES it without a valid captcha token. Allowed only while it stays harmless: the reserved .test address,
  // a fresh random password, the public key only, no QA password / service role / sign-up / reset anywhere in it.
  const NEGATIVE_GRANT_ALLOWED = new Set(['scripts/live/test_captcha_negative.cjs']);
  const harmlessProbe = (src) =>
    /const PROBE_EMAIL = 'captcha-probe@courage-library\.test';/.test(src) && /password: crypto\.randomBytes\(18\)\.toString\('base64url'\) \+ 'a1'/.test(src) &&
    !/QA_[A-Z_]*PASSWORD|SERVICE_ROLE|\/auth\/v1\/(signup|recover|otp|magiclink|admin)|\.signInWithPassword\(/.test(src);
  // AUTH-FRAME-1 (owner OK 26 Dec 2026): the frame fixture types a fixed dummy password into the FAKE Supabase only
  // (scripts/fixtures, 127.0.0.1, throwaway key, made-up .test student). Allowed only while it stays harmless: a fixed
  // literal, the reserved .test address, no QA password / service role / real Supabase URL or project anywhere in it.
  const FIXTURE_FILL_ALLOWED = new Set(['scripts/fixtures/screenshots/targets-frame.cjs']);
  const harmlessFixture = (src) =>
    /const EMAIL = '[a-z.]+@example\.test';/.test(src) &&
    !/QA_[A-Z_]*(?:PASSWORD|EMAIL)|SERVICE_ROLE|SUPABASE_URL|supabase\.co|couragelibrary\.in|\.signInWithPassword\(|process\.env\.[A-Z_]*PASS/.test(src);
  const bad = [];
  let fills = 0;
  for (const f of files) {
    const r = rel(f);
    if (SELF.has(r)) continue;
    const src = fs.readFileSync(f, 'utf8');
    if (/\.signInWithPassword\(/.test(src)) bad.push(`${r}: signInWithPassword() call`);
    if (/grant_type=password/.test(src) && !(NEGATIVE_GRANT_ALLOWED.has(r) && harmlessProbe(src))) bad.push(`${r}: password grant`);
    for (const m of src.matchAll(/\.fill\(\s*(['"`])((?:(?!\1).)*password(?:(?!\1).)*)\1\s*,\s*([^)]*)\)/gi)) {
      const arg = m[3].trim();
      fills++;
      if (FIXTURE_FILL_ALLOWED.has(r)) { if (!harmlessFixture(src) || !/^'[^'$]*'$/.test(arg)) bad.push(`${r}: the fixture exception no longer holds (fixed literal into the fake only)`); continue; }
      if (!DUMMY_FILL_ALLOWED.has(r)) bad.push(`${r}: types into a password field`);
      else if (!/^'[^'$]*'$/.test(arg)) bad.push(`${r}: password field filled with a non-literal value`);
    }
  }
  assert(bad.length === 0, bad.join('; '));
  // AUTH-HARDEN-1-CAPTCHA (owner, 2026-12-21) negative controls: the exception holds for the real probe only — a copy that
  // reads a QA password, the service role, or calls sign-up / reset, or uses a real address, must FAIL C-16
  const probeSrc = fs.readFileSync(path.join(ROOT, 'scripts/live/test_captcha_negative.cjs'), 'utf8');
  assert(harmlessProbe(probeSrc), 'the real probe no longer meets the exception conditions');
  const variants = [
    ['a QA password reference', probeSrc + '\nconst leaked = process.env.QA_STUDENT_PASSWORD;\n'],
    ['the service role', probeSrc + '\nconst k = process.env.SUPABASE_SERVICE_ROLE_KEY;\n'],
    ['a sign-up call', probeSrc + '\nconst u = base + "/auth/v1/signup";\n'],
    ['a real address', probeSrc.replace("captcha-probe@courage-library.test", "student@example.com")],
    ['a fixed password', probeSrc.replace("crypto.randomBytes(18).toString('base64url') + 'a1'", "'Secret123'")],
  ];
  const missed = variants.filter(([, v]) => v === probeSrc || harmlessProbe(v)).map(([n]) => n);
  assert(missed.length === 0, `C-16 exception negative controls not caught: ${missed}`);
  // AUTH-FRAME-1 fixture exception negative controls: a copy that reads a QA password, the service role, the real
  // Supabase URL or uses a real address must FAIL C-16
  const fxSrc = fs.readFileSync(path.join(ROOT, 'scripts/fixtures/screenshots/targets-frame.cjs'), 'utf8');
  assert(harmlessFixture(fxSrc), 'the frame fixture no longer meets the exception conditions');
  const fxVariants = [
    ['fixture: a QA password reference', fxSrc + '\nconst leaked = process.env.QA_STUDENT_PASSWORD;\n'],
    ['fixture: the service role', fxSrc + '\nconst k = process.env.SUPABASE_SERVICE_ROLE_KEY;\n'],
    ['fixture: the real Supabase URL', fxSrc + '\nconst u = process.env.NEXT_PUBLIC_SUPABASE_URL;\n'],
    ['fixture: a real address', fxSrc.replace(/const EMAIL = '[a-z.]+@example\.test';/, "const EMAIL = 'student@example.com';")],
  ];
  const fxMissed = fxVariants.filter(([, v]) => v === fxSrc || harmlessFixture(v)).map(([n]) => n);
  assert(fxMissed.length === 0, `C-16 fixture exception negative controls not caught: ${fxMissed}`);
  return `${files.length} scripts; ${fills} dummy password fill(s), all in negative login-page tests; probe exception ${variants.length}/${variants.length} + fixture exception ${fxVariants.length}/${fxVariants.length} negative controls caught`;
});

// CI-SPEED-1 (architect 2026-10-29): shard isolation, per-suite caps, fail-fast pages — each with a negative control
const SHARED_GROUP = /\b(?:insert\s+into|update|delete\s+from)\s+(?:public\.)?(exam_syllabus_versions|exam_syllabus_nodes|exam_syllabus_canonical_mappings|canonical_taxonomy_nodes|taxonomy_node_aliases|learning_documents|document_versions|learning_units|prompt_templates|exam_course_launches|exam_node_notes|syllabus_intake_sessions|syllabus_intake_items|user_lesson_progress)\b|\bpublic\.(fn_syllabus_(?:create_draft|publish|import_draft|seed_legacy_gd_draft|upsert_node|set_unit_mappings|intake_import|intake_create|intake_bulk|intake_decide)|fn_taxonomy_(?:merge_nodes|move_node|add_alias|remove_alias|normalize)|fn_lesson_(?:create_node_document|save_draft|publish)|fn_prompt_template_(?:save_draft|activate)|fn_exam_course_launch_set|fn_exam_note_(?:save_draft|publish))\s*\(|\b(fn_syllabus_(?:create_draft|publish|upsert_node|set_unit_mappings))'/i;
// a writer of the shared object group outside the db shard needs a recorded reason (row-disjoint, no shared lock key)
const SHARD_EXCEPTIONS = {
  'CA3-LESSONS-LIVE': 'writes only the committed QA lesson document (qa-number-system-concept-lesson); no other live gate writes it',
};
const shardsOf = (w) => {
  const i = w.indexOf('\n  live-gates:\n');
  const blk = w.slice(i); // live-gates is the last job (DEPLOY-GATE-1 removed the smoke job after it)
  const out = {};
  for (const m of blk.matchAll(/- name: [^\n]*\n {8}if: matrix\.shard == '([a-z]+)'\n([\s\S]*?)(?=\n {6}- name:|$)/g))
    out[m[1]] = [...m[2].matchAll(/"\$Q ([A-Z0-9-]+)(?: --keep-log \S+)? -- node ([^\s"]+)/g)].map((x) => ({ id: x[1], file: x[2] }));
  return out;
};
const isolationProblems = (w) => {
  const sh = shardsOf(w);
  const bad = [];
  if (JSON.stringify(Object.keys(sh).sort()) !== JSON.stringify(['db', 'dbfree', 'dbtail', 'pages', 'security'])) bad.push(`shards ${Object.keys(sh)}`);
  for (const [name, gates] of Object.entries(sh)) {
    // CI-LEAN-2: db and dbtail are the db object group's two SEQUENTIAL shards (dbtail's job needs live-gates; gate
    // CI-LEAN-2-DB-SHARDS proves they never overlap) — both may hold the group's writers
    if (name === 'db' || name === 'dbtail') continue;
    for (const g of gates) {
      if (g.id === 'QA-SESSION-PROBE') continue;
      const src = fs.readFileSync(path.join(ROOT, g.file), 'utf8');
      if (SHARED_GROUP.test(src) && !SHARD_EXCEPTIONS[g.id]) bad.push(`${g.id} (${name}) writes the shared syllabus / taxonomy / lesson / course group — it belongs in the db shard`);
      // CI-DB-SHARD-BUDGET (owner 2026-11-15): the dbfree DB gates must not touch the shared QA exam row either (the db
      // shard's writers lock it inside their transactions)
      if (name === 'dbfree' && /qa-syllabus-test/.test(src)) bad.push(`${g.id} (dbfree) touches the shared QA exam row (qa-syllabus-test) — it belongs in the db shard`);
    }
  }
  return { bad, sh };
};
test('C-19 CI-SPEED-1: shard isolation (every shared-group writer in the db shard), per-suite caps for every live gate, fail-fast smokes; negative controls', () => {
  const w = fs.readFileSync(path.join(ROOT, '.github/workflows/ci-gates.yml'), 'utf8').replace(/\r\n/g, '\n');
  // (a) isolation by serialization: the static write / lock-taking RPC scan over each non-db shard's gate scripts
  const { bad, sh } = isolationProblems(w);
  assert(bad.length === 0, bad.join('; '));
  assert(sh.db.length >= 10 && sh.db.some((g) => g.id === 'SYLIMPORT1'), 'the db shard holds the syllabus writers');
  // negative control: SYLIMPORT1 moved into the security shard must be caught
  const moved = w.replace('"$Q SYLIMPORT1 -- node scripts/test_syl_import1.cjs" \\\n', '').replace('"$Q QBKEY1 --keep-log $RUNNER_TEMP/gate-logs -- node scripts/test_qb_key1.cjs"', '"$Q QBKEY1 --keep-log $RUNNER_TEMP/gate-logs -- node scripts/test_qb_key1.cjs" \\\n            "$Q SYLIMPORT1 -- node scripts/test_syl_import1.cjs"');
  assert(moved !== w && isolationProblems(moved).bad.some((x) => /SYLIMPORT1 \(security\)/.test(x)), 'negative control: a syllabus writer outside the db shard was NOT caught');
  // negative control (CI-DB-SHARD-BUDGET): EXAM-CATEGORIES-LIVE (it renames the QA exam inside its tx) moved into dbfree
  // CI-LEAN-2: EXAM-CATEGORIES-LIVE is now the db shard's LAST line — the anchor takes the continuation before it
  const EC = ' \\\n            "$Q EXAM-CATEGORIES-LIVE -- node scripts/live/test_exam_categories.cjs"\n';
  // anchored on the dbfree shard's LAST gate line (no trailing backslash)
  const LAST = '"$Q CONTENT-PURGE-169-LIVE --keep-log $RUNNER_TEMP/gate-logs -- node scripts/live/test_content_purge_169_live.cjs --post http://localhost:3100"\n';
  const movedQa = w.replace(EC, '\n').replace(LAST, '"$Q CONTENT-PURGE-169-LIVE --keep-log $RUNNER_TEMP/gate-logs -- node scripts/live/test_content_purge_169_live.cjs --post http://localhost:3100" \\\n            "$Q EXAM-CATEGORIES-LIVE -- node scripts/live/test_exam_categories.cjs"\n');
  assert(movedQa !== w && w.includes(EC) && w.includes(LAST) && isolationProblems(movedQa).bad.some((x) => /EXAM-CATEGORIES-LIVE \(dbfree\)/.test(x)), 'negative control: a QA-exam-row gate moved into dbfree was NOT caught');
  // (b) per-suite caps: both live jobs run every gate through --caps, and every gate id has a cap (120..900 s)
  const caps = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/ci/live-gate-caps.json'), 'utf8')).gates;
  const live = w.slice(w.indexOf('\n  live-journeys:\n')); // live-journeys + live-gates run to the end of the file
  const qDefs = live.match(/Q='[^']*'/g) || [];
  // OPS-LEAN-1: + 1 for live-serial
  // CI-LEAN-2: + 1 for live-gates-tail
  assert(qDefs.length === 7 && qDefs.every((q) => q === "Q='node scripts/ci/run-quiet.cjs --caps scripts/ci/live-gate-caps.json --id'"), `Q definitions: ${qDefs.join(' | ')}`);
  const ids = [...new Set([...live.matchAll(/"?\$Q ([A-Z0-9-]+)(?: --keep-log \S+)? -- /g)].map((m) => m[1]))];
  const noCap = ids.filter((id) => !caps[id] || !(caps[id].cap >= 120 && caps[id].cap <= 900));
  assert(ids.length >= 45 && noCap.length === 0, `gates without a valid cap: ${noCap.join(', ')} (${ids.length} gates)`);
  // negative control: run-quiet refuses a gate without a cap (fail closed, before running anything)
  const r = require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'scripts/ci/run-quiet.cjs'), '--caps', path.join(ROOT, 'scripts/ci/live-gate-caps.json'), '--id', 'NO-SUCH-GATE', '--', process.execPath, '-e', '0'], { encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: require('os').tmpdir() } });
  assert(r.status === 2 && /no per-suite cap/.test(r.stdout), `negative control: an uncapped gate ran (exit ${r.status})`);
  // (c) fail-fast pages: the signed-in smoke has ONE 30 s page budget and stops at the first failing check; the
  // negative-control hooks are never used by CI; the page gates carry no wait above 30 s
  const smoke = fs.readFileSync(path.join(ROOT, 'scripts/smoke/signed-in-smoke.cjs'), 'utf8');
  assert(/const PAGE_MS = 30000;/.test(smoke) && /throw new FailFast\(name\)/.test(smoke) && !/timeout:\s*(?:[4-9]\d{4}|\d{6,})/.test(smoke), 'signed-in smoke: 30 s page budget + fail-fast');
  assert(!/SMOKE_NEGATIVE_CONTROL|signed-in-smoke\.cjs [a-z-]+ \$B --all/.test(w), 'CI must never set the smoke negative control or --all');
  const PAGE_GATES = ['scripts/smoke/signed-in-smoke.cjs', 'scripts/test_sec1c_admin_pages.cjs', 'scripts/test_sec1d_redirects.cjs', 'scripts/test_ux2a_landing.cjs', 'scripts/test_ux2b_public.cjs', 'scripts/test_brand2.cjs'];
  const long = PAGE_GATES.filter((f) => /(?:timeout:\s*|AbortSignal\.timeout\(|setDefault(?:Navigation)?Timeout\()(?:3[0-9]{4}[1-9]|3[1-9]\d{3}|[4-9]\d{4}|\d{6,})/.test(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/30000/g, '')));
  assert(long.length === 0, `page waits above 30 s in ${long.join(', ')}`);
  return `db ${sh.db.length} · dbtail ${sh.dbtail.length} · dbfree ${sh.dbfree.length} · security ${sh.security.length} · pages ${sh.pages.length} gates; ${ids.length} capped gates; isolation + uncapped-gate negative controls caught`;
});

test('C-20 gate lists are well-formed: every with-server line is ONE quoted gate (no literal \\n, no bare word, none orphaned); negative controls', () => {
  // run 44168099476: a literal "\n" in the dbfree list made the shell pass a bare `n` to with-server, which ran it as a
  // "gate" (the runner's node version manager) and failed the shard. Every argument line after `with-server.cjs … -- \`
  // must be exactly `"<gate>" \` (the last one `"<gate>"`, optionally `|| true`), and every `"$Q <ID>` gate line must sit
  // inside such a list (a missing `\` ends the list early and orphans the gates after it).
  const lint = (text) => {
    const ls = text.replace(/\r\n/g, '\n').split('\n');
    const bad = [];
    let lists = 0;
    let inside = 0;
    for (let i = 0; i < ls.length; i++) {
      // with-server directly, or through $WS (server-checks: WS='node scripts/live/with-server.cjs …')
      if (!/(?:node scripts\/live\/with-server\.cjs\b|\$WS\b).* -- \\$/.test(ls[i])) continue;
      lists++;
      for (let j = i + 1; j < ls.length; j++) {
        if (!/^\s+"[^"]*"(?: \\| \|\| (?:true|fail=1))?$/.test(ls[j]) || /\\n/.test(ls[j])) { bad.push(`line ${j + 1}: ${ls[j].trim().slice(0, 80)}`); break; }
        if (/^\s+"\$Q /.test(ls[j])) inside++;
        if (!/ \\$/.test(ls[j])) break;
      }
    }
    const all = ls.filter((l) => /^\s+"\$Q [A-Z0-9-]+ /.test(l)).length;
    if (all !== inside) bad.push(`${all - inside} "$Q" gate line(s) outside any with-server list`);
    return { bad, lists, inside };
  };
  const w = fs.readFileSync(path.join(ROOT, '.github/workflows/ci-gates.yml'), 'utf8').replace(/\r\n/g, '\n');
  const real = lint(w);
  assert(real.lists >= 5, `expected the with-server gate lists, found ${real.lists}`);
  assert(real.bad.length === 0, `malformed gate list: ${real.bad.join(' | ')}`);
  const anchor = '"$Q PAY1-B2B-LIVE -- node scripts/live/test_pay1_b2b.cjs" \\\n';
  assert(w.split(anchor).length === 2, 'negative-control anchor (PAY1-B2B-LIVE line) not found once');
  const variants = {
    'literal \\n (run 44168099476)': w.replace(anchor, '"$Q PAY1-B2B-LIVE -- node scripts/live/test_pay1_b2b.cjs" \\n            '),
    'bare word': w.replace(anchor, anchor + '            n \\\n'),
    'missing continuation': w.replace(anchor, '"$Q PAY1-B2B-LIVE -- node scripts/live/test_pay1_b2b.cjs"\n'),
  };
  const missed = Object.entries(variants).filter(([, v]) => lint(v).bad.length === 0).map(([k]) => k);
  assert(missed.length === 0, `negative controls not caught: ${missed.join(', ')}`);
  return `${real.lists} gate lists, ${real.inside} gates well-formed; 3 negative controls caught`;
});

console.log(`\nCI support: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
