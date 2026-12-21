#!/usr/bin/env node
/**
 * OPS-LEAN-1-CI (owner, 2026-12-08) — offline gate for the CI / release half of OPS-LEAN-1. No network, no DB.
 *   L-1 A1  run-quiet prints ONLY the 5-char SQLSTATE of a failed gate's FAIL lines (never message text / data)
 *   L-2 A2  FEEDBACK-1-LIVE is in NO parallel live job: it runs alone in live-serial, after live-gates + live-journeys,
 *           no build / server; lock_timeout 3 s unchanged; the gate file's assertions unchanged (pinned blob hash)
 *   L-3 B1  the nightly skip: only a nightly, only on the SHA of the last nightly that RAN and was fully green; a skipped
 *           nightly is never a reference; any doubt runs; wiring in ci-gates.yml; the nightly alert never reads a
 *           skipped run as green
 *   L-4 B3  the admin smoke runs exactly once (SMOKE-ADMIN-PAGES; caps renamed)
 *   L-5 C1  the deploy checks the Google client id shape with the worker's own rule, before build / upload, PASS / FAIL only
 *   L-6 C2  both deploy smokes require a non-null Google config on /auth/login (presence only); the local CI smoke does not
 *   L-7 B2/C3 the release rules are in CLAUDE.md + RELEASE_RUNBOOK; AUTH_READINESS_1's Google section is marked stale
 * Every check carries negative controls (a mutated input that must FAIL). Run: node scripts/test_ops_lean1_ci.cjs
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const W = read('.github/workflows/ci-gates.yml');
const D = read('.github/workflows/cloudflare-deploy.yml');

let n = 0;
let failed = 0;
let controls = 0;
const check = (id, name, fn) => {
  n++;
  try {
    const info = fn();
    console.log(`PASS ${id} ${name}${info ? ` — ${info}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${id} ${name} — ${String(e && e.message).slice(0, 400)}`);
  }
};
const assert = (c, m) => { if (!c) throw new Error(m); };
/** a negative control: the mutated input must produce at least one problem */
const control = (label, problems) => { controls++; assert(problems.length > 0, `negative control NOT caught: ${label}`); };
const mut = (s, a, b) => { assert(s.includes(a), `mutation anchor missing: ${a.slice(0, 60)}`); return s.replace(a, b); };

/** a top-level job block of a workflow (to the next job / section rule) */
function job(w, name) {
  const i = w.indexOf(`\n  ${name}:\n`);
  if (i < 0) return null;
  const rest = w.slice(i + 1);
  const next = rest.slice(1).search(/\n {2}(?:[a-z][\w-]*:\n|# -{10})/);
  return next > 0 ? rest.slice(0, next + 1) : rest;
}

// ---------------------------------------------------------------- L-1
function sqlstateProblems() {
  const p = [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'opslean1-'));
  const gate = path.join(tmp, 'fake-gate.cjs');
  const run = (exit) => {
    fs.writeFileSync(gate, `console.log('PASS FB-1 catalogue');\nconsole.log('FAIL FEEDBACK-1-LIVE ran — 55P03');\nconsole.log('FAIL FB-9 rows — relation "secret_table_x" does not exist for role someone');\nprocess.exit(${exit});\n`);
    return spawnSync(process.execPath, [path.join(ROOT, 'scripts/ci/run-quiet.cjs'), '--id', 'FAKE-GATE', '--', process.execPath, gate], { encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: tmp } }).stdout;
  };
  const red = run(1);
  if (!/· sqlstate \[FEEDBACK-1-LIVE=55P03\]/.test(red)) p.push(`a failed gate's SQLSTATE is not printed: ${red.trim()}`);
  if (/secret_table_x|relation|someone/.test(red)) p.push('message text reached the summary');
  const green = run(0);
  if (/sqlstate/.test(green)) p.push('a passing gate printed a sqlstate');
  fs.rmSync(tmp, { recursive: true, force: true });
  const st = spawnSync(process.execPath, [path.join(ROOT, 'scripts/ci/run-quiet.cjs'), '--self-test'], { encoding: 'utf8' });
  if (st.status !== 0) p.push(`run-quiet self-test: ${st.stdout.trim().split('\n').pop()}`);
  return p;
}
check('L-1', 'run-quiet: a failed gate shows only "<check>=<SQLSTATE>" (5 chars), never message text; a passing gate none', () => {
  const p = sqlstateProblems();
  assert(p.length === 0, p.join('; '));
  return '55P03 shown, message text withheld, passing gate silent';
});
check('L-1b', 'run-quiet negative controls: free text / PASS lines / passing gates never yield a SQLSTATE', () => {
  const { sqlstatePairs } = require(path.join(ROOT, 'scripts/ci/run-quiet.cjs'));
  const leaks = [
    sqlstatePairs('FAIL X — lock timeout on users 55P03 after 3 s', 1),
    sqlstatePairs('PASS X — "55P03"', 1),
    sqlstatePairs('FAIL X — "55P03"', 0),
    sqlstatePairs('FAIL X — relation "users" does not exist', 1),
  ].filter((r) => r.length);
  controls += 4;
  assert(leaks.length === 0, `leaked: ${JSON.stringify(leaks)}`);
  assert(/sqlstatePairs\(text, exit, secretValues\(process\.env\)\)/.test(read('scripts/ci/run-quiet.cjs')), 'run-quiet main does not compute the sqlstate pairs');
  return '4 controls';
});

// ---------------------------------------------------------------- L-2
const FEEDBACK_BLOB = '10e3b7c6d7d685e35d8adced558fe59dfb0594da'; // git blob of scripts/live/test_feedback1.cjs (was 1ed8f7f4… at 621c7ad; LIVE-WRITE-SCOPE 2026-12-09: FB-7 refuses only on the project database, its drop path FB-7L local-only)
const gitBlob = (buf) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
function serialProblems(w, safety, feedbackBuf) {
  const p = [];
  for (const j of ['live-journeys', 'live-gates', 'live-gates-tail']) {
    const b = job(w, j);
    if (!b) p.push(`${j} missing`);
    else if (/FEEDBACK-1-LIVE/.test(b)) p.push(`FEEDBACK-1-LIVE is in the parallel job ${j}`);
  }
  const s = job(w, 'live-serial');
  if (!s) return [...p, 'live-serial job missing'];
  const gates = [...s.matchAll(/\$Q ([A-Z0-9-]+) -- node (\S+)/g)].map((m) => `${m[1]} ${m[2]}`);
  // RBAC-FIX (dispatch 50631466351): + RBAC-SWITCH-LIVE (the 973-cell matrix; runner round trips ~6x a local run)
  // MFA-FACTOR-REMOVED-SESSION (184, owner 2026-12-21): + MFA-SESSION-BOUND-LIVE (the rule case by case, alone)
  if (JSON.stringify(gates) !== '["FEEDBACK-1-LIVE scripts/live/test_feedback1.cjs","RBAC-SWITCH-LIVE scripts/live/test_rbac_switch.cjs","MFA-SESSION-BOUND-LIVE scripts/live/test_mfa_session_bound.cjs"]') p.push(`live-serial gates: ${JSON.stringify(gates)}`);
  // CI-LEAN-2: + live-gates-tail (the db object group's second shard)
  if (!/\n {4}needs: \[live-queue, live-journeys, live-gates, live-gates-tail\]\n/.test(s)) p.push('live-serial must need live-queue, live-journeys, live-gates AND live-gates-tail (it runs after every live job)');
  if (!/if: \$\{\{ !cancelled\(\) && needs\.live-queue\.result == 'success' && needs\.live-queue\.outputs\.skip != 'true' && \(github\.event_name == 'schedule' \|\| \(github\.event_name == 'workflow_dispatch' && inputs\.live\)\) \}\}\n/.test(s)) p.push('live-serial trigger changed');
  if (/with-server|npm run build|opennext|QA_[A-Z]+_PASSWORD|SUPABASE_SERVICE_ROLE_KEY/.test(s)) p.push('live-serial must be DB-only: no server, no build, no QA passwords / service key');
  if (!/DB-SESSIONS-PRE/.test(s) || !/DB-SESSIONS-POST/.test(s) || !/log-scan\.cjs/.test(s) || !/environment: ci-live/.test(s)) p.push('live-serial: orphan-session checks + log scan + ci-live environment');
  const alert = job(w, 'nightly-alert') || '';
  if (!/needs: \[[^\]]*\blive-serial\b[^\]]*\]/.test(alert)) p.push('nightly-alert does not read live-serial');
  if (!/\nconst LOCK_TIMEOUT = '3s';\n/.test(safety)) p.push('lock_timeout is not 3 s');
  if (gitBlob(feedbackBuf) !== FEEDBACK_BLOB) p.push('scripts/live/test_feedback1.cjs changed (its assertions must stay as they are)');
  return p;
}
check('L-2', 'FEEDBACK-1-LIVE runs ALONE in live-serial after live-gates + live-journeys (no build / server); lock_timeout 3 s; assertions unchanged', () => {
  const safety = read('scripts/db/live-safety.cjs');
  const fb = fs.readFileSync(path.join(ROOT, 'scripts/live/test_feedback1.cjs'));
  const p = serialProblems(W, safety, fb);
  assert(p.length === 0, p.join('; '));
  const SEC = '            "$Q PAY1-REVOKE-LIVE -- node scripts/live/test_pay1_revoke.cjs --quiet"\n';
  control('back in the security shard', serialProblems(mut(W, SEC, '            "$Q PAY1-REVOKE-LIVE -- node scripts/live/test_pay1_revoke.cjs --quiet" \\\n            "$Q FEEDBACK-1-LIVE -- node scripts/live/test_feedback1.cjs"\n'), safety, fb));
  control('in live-journeys', serialProblems(mut(W, '            "$Q VAULT-HEALTH -- node scripts/live/test_vault_health.cjs" \\\n', '            "$Q VAULT-HEALTH -- node scripts/live/test_vault_health.cjs" \\\n            "$Q FEEDBACK-1-LIVE -- node scripts/live/test_feedback1.cjs" \\\n'), safety, fb));
  control('live-serial no longer waits for live-gates', serialProblems(mut(W, 'needs: [live-queue, live-journeys, live-gates, live-gates-tail]', 'needs: [live-queue, live-journeys, live-gates-tail]'), safety, fb));
  control('live-serial no longer waits for live-gates-tail', serialProblems(mut(W, 'needs: [live-queue, live-journeys, live-gates, live-gates-tail]', 'needs: [live-queue, live-journeys, live-gates]'), safety, fb));
  control('live-serial with a server', serialProblems(mut(W, "          $Q FEEDBACK-1-LIVE -- node scripts/live/test_feedback1.cjs\n", "          node scripts/live/with-server.cjs --port=3100 -- \"$Q FEEDBACK-1-LIVE -- node scripts/live/test_feedback1.cjs\"\n"), safety, fb));
  control('lock_timeout raised', serialProblems(W, mut(safety, "const LOCK_TIMEOUT = '3s';", "const LOCK_TIMEOUT = '10s';"), fb));
  control('a FEEDBACK assertion changed', serialProblems(W, safety, Buffer.from(fb.toString('utf8').replace("refused === 'P0001'", "refused !== null"))));
  control('nightly alert blind to live-serial', serialProblems(mut(W, ', live-gates-tail, live-serial]', ', live-gates-tail]'), safety, fb));
  // CI-SPEED-1 A: dbtail's if: now starts the same way — anchor on live-serial's own needs line
  control('live-serial runs after a cancel', serialProblems(mut(W, 'needs: [live-queue, live-journeys, live-gates, live-gates-tail]\n    if: ${{ !cancelled() && needs.live-queue', 'needs: [live-queue, live-journeys, live-gates, live-gates-tail]\n    if: ${{ always() && needs.live-queue'), safety, fb));
  return '9 negative controls caught';
});

// ---------------------------------------------------------------- L-3
const NS_SRC = read('scripts/ci/nightly-skip.cjs');
const loadNs = (src) => { const m = { exports: {} }; new Function('module', 'exports', 'require', src.replace(/^#![^\n]*\n/, '').replace(/if \(require\.main === module\)[\s\S]*$/, ''))(m, m.exports, require); return m.exports; };
const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const jobs = (over = {}) => [
  { name: 'live-queue', conclusion: 'success' },
  { name: 'live-journeys', conclusion: over.journeys || 'success' },
  ...(over.noSerial ? [] : [{ name: 'live-serial', conclusion: over.serial || 'success' }]),
  ...['db, 45', 'dbfree, 15', 'security, 27', 'pages, 20', 'dbtail, 45'].slice(0, over.shards || 5).map((x) => ({ name: `live-gates (${x})`, conclusion: over.shard || 'success' })),
];
const SKIPPED = [{ name: 'live-queue', conclusion: 'success' }, { name: 'live-journeys', conclusion: 'skipped' }, { name: 'live-serial', conclusion: 'skipped' }, { name: 'live-gates', conclusion: 'skipped' }];
const SKIP_CASES = [
  ['nightly, same SHA as the last green nightly', { event: 'schedule', sha: SHA, nightlies: [{ id: 1, head_sha: SHA, jobs: jobs() }] }, true],
  ['dispatch never skips', { event: 'workflow_dispatch', sha: SHA, nightlies: [{ id: 1, head_sha: SHA, jobs: jobs() }] }, false],
  ['nightly, main moved', { event: 'schedule', sha: SHA, nightlies: [{ id: 1, head_sha: OTHER, jobs: jobs() }] }, false],
  ['last nightly that ran was red on the same SHA', { event: 'schedule', sha: SHA, nightlies: [{ id: 2, head_sha: SHA, jobs: jobs({ shard: 'failure' }) }, { id: 1, head_sha: SHA, jobs: jobs() }] }, false],
  ['a skipped nightly on this SHA is never the reference (the last that ran is on another SHA)', { event: 'schedule', sha: SHA, nightlies: [{ id: 3, head_sha: SHA, jobs: SKIPPED }, { id: 2, head_sha: OTHER, jobs: jobs() }] }, false],
  ['skipped nightlies are passed over to the last green run on this SHA', { event: 'schedule', sha: SHA, nightlies: [{ id: 3, head_sha: SHA, jobs: SKIPPED }, { id: 2, head_sha: SHA, jobs: jobs() }] }, true],
  ['a run without live-serial (before OPS-LEAN-1) is not green', { event: 'schedule', sha: SHA, nightlies: [{ id: 1, head_sha: SHA, jobs: jobs({ noSerial: true }) }] }, false],
  ['only 3 shards is not green', { event: 'schedule', sha: SHA, nightlies: [{ id: 1, head_sha: SHA, jobs: jobs({ shards: 3 }) }] }, false],
  // CI-LEAN-2: the db object group's second shard (job live-gates-tail, shown as "live-gates (dbtail, 45)") must be green too
  ['4 shards (no dbtail) is not green', { event: 'schedule', sha: SHA, nightlies: [{ id: 1, head_sha: SHA, jobs: jobs({ shards: 4 }) }] }, false],
  ['a cancelled journey job is not green', { event: 'schedule', sha: SHA, nightlies: [{ id: 1, head_sha: SHA, jobs: jobs({ journeys: 'cancelled' }) }] }, false],
  ['no reference at all', { event: 'schedule', sha: SHA, nightlies: [] }, false],
  ['an invalid SHA', { event: 'schedule', sha: 'main', nightlies: [{ id: 1, head_sha: 'main', jobs: jobs() }] }, false],
];
const skipProblems = (ns) => SKIP_CASES.filter(([, input, want]) => ns.decide(input).skip !== want).map(([label]) => label);
check('L-3', 'nightly skip: only a nightly, only on the SHA of the last nightly that RAN fully green; skipped runs never a reference; doubt → run', () => {
  const ns = loadNs(NS_SRC);
  const p = skipProblems(ns);
  assert(p.length === 0, `wrong decisions: ${p.join(' | ')}`);
  control('skipped nightlies taken as the reference', skipProblems(loadNs(mut(NS_SRC, "    if (c === 'skipped') continue; // a skipped nightly is never a reference\n", "    if (c === 'skipped') c = 'green';\n").replace('const c = classify(r.jobs);', 'let c = classify(r.jobs);'))));
  control('a dispatch may skip', skipProblems(loadNs(mut(NS_SRC, "  if (event !== 'schedule') return { skip: false", "  if (false) return { skip: false"))));
  control('a red last nightly ignored', skipProblems(loadNs(mut(NS_SRC, "    if (c !== 'green') return { skip: false,", "    if (false) return { skip: false,"))));
  control('live-serial not required', skipProblems(loadNs(mut(NS_SRC, "const need = ['live-journeys', 'live-serial'];", "const need = ['live-journeys'];"))));
  return `${SKIP_CASES.length} decisions; 4 negative controls caught`;
});
// L-3b (async, run at the end): an API error runs the suite; the decision is logged with run id + SHA; wiring; the
// nightly alert never calls a skipped nightly green
async function asyncChecks() {
  const ns = loadNs(NS_SRC);
  const logs = [];
  const fetchFail = async () => ({ ok: false, status: 502, json: async () => ({}) });
  const r1 = await ns.run({ token: 't', repo: 'o/r', runId: 9, sha: SHA, event: 'schedule', fetchImpl: fetchFail, log: (l) => logs.push(l) });
  const pages = { '/actions/workflows/ci-gates.yml/runs?event=schedule&status=completed&per_page=30': { workflow_runs: [{ id: 9, head_sha: SHA }, { id: 7, head_sha: SHA }] }, '/actions/runs/7/jobs?per_page=100': { jobs: jobs() } };
  const fetchOk = async (u) => { const k = u.replace('https://api.github.com/repos/o/r', ''); return { ok: !!pages[k], status: pages[k] ? 200 : 404, json: async () => pages[k] }; };
  const r2 = await ns.run({ token: 't', repo: 'o/r', runId: 9, sha: SHA, event: 'schedule', fetchImpl: fetchOk, log: (l) => logs.push(l) });
  const p = [];
  if (r1.skip !== false) p.push('an API error skipped the suite');
  if (r2.skip !== true || !/^NIGHTLY-SKIP main aaaaaaa = last green nightly \(run 7, aaaaaaa\)$/.test(logs[1] || '')) p.push(`skip not logged with run id + SHA: ${logs[1]}`);
  if (!/^NIGHTLY-RUN /.test(logs[0] || '')) p.push('the API error was not logged as a run');
  const q = job(W, 'live-queue') || '';
  if (!/outputs:\n {6}skip: \$\{\{ steps\.nightly-skip\.outputs\.skip \}\}\n/.test(q) || !/id: nightly-skip\n[\s\S]*?run: node scripts\/ci\/nightly-skip\.cjs\n/.test(q)) p.push('live-queue does not run nightly-skip / expose its output');
  for (const j of ['live-journeys', 'live-gates', 'live-gates-tail', 'live-serial']) if (!/needs\.live-queue\.outputs\.skip != 'true'/.test(job(W, j) || '')) p.push(`${j} ignores the skip`);
  const { verdict } = require(path.join(ROOT, 'scripts/ci/nightly-alert.cjs'));
  const skippedNeeds = { scope: { result: 'success' }, offline: { result: 'success' }, 'server-checks': { result: 'success' }, 'live-queue': { result: 'success' }, 'live-journeys': { result: 'skipped' }, 'live-gates': { result: 'skipped' }, 'live-serial': { result: 'skipped' } };
  if (verdict(skippedNeeds) === 'green') p.push('the nightly alert calls a skipped nightly green');
  if (/process\.exit\(1\)/.test(NS_SRC.slice(NS_SRC.indexOf('if (require.main === module)')))) p.push('nightly-skip can fail its job (must always fall back to run)');
  return p;
}

// ---------------------------------------------------------------- L-4
function smokeOnceProblems(w, caps) {
  const p = [];
  const lines = [...w.matchAll(/"\$Q ([A-Z0-9-]+) -- node scripts\/smoke\/signed-in-smoke\.cjs admin-pages \$B"/g)].map((m) => m[1]);
  if (JSON.stringify(lines) !== '["SMOKE-ADMIN-PAGES"]') p.push(`admin smoke lines: ${JSON.stringify(lines)}`);
  const ids = Object.keys(caps.gates).filter((k) => /^SMOKE-ADMIN-PAGES/.test(k));
  if (JSON.stringify(ids) !== '["SMOKE-ADMIN-PAGES"]') p.push(`caps: ${ids}`);
  return p;
}
check('L-4', 'the admin smoke runs exactly once (SMOKE-ADMIN-PAGES), same script and mode; caps renamed', () => {
  const caps = JSON.parse(read('scripts/ci/live-gate-caps.json'));
  const p = smokeOnceProblems(W, caps);
  assert(p.length === 0, p.join('; '));
  const L = '            "$Q SMOKE-ADMIN-PAGES -- node scripts/smoke/signed-in-smoke.cjs admin-pages $B" \\\n';
  control('3x again', smokeOnceProblems(mut(W, L, L.replace('PAGES --', 'PAGES-1 --') + L.replace('PAGES --', 'PAGES-2 --') + L.replace('PAGES --', 'PAGES-3 --')), caps));
  control('stale caps', smokeOnceProblems(W, { gates: { ...caps.gates, 'SMOKE-ADMIN-PAGES-2': { cap: 240 } } }));
  return '2 negative controls caught';
});

// ---------------------------------------------------------------- L-5
function googleCheckProblems(d, script) {
  const p = [];
  const at = (rx) => { const m = d.match(rx); return m ? m.index : -1; };
  const step = at(/\n {6}- name: Google client id has the web client id shape[^\n]*\n {8}run: node scripts\/ci\/google-client-id-check\.cjs\n/);
  const mask = at(/run: node scripts\/ci\/mask-derived\.cjs\n/);
  const build = at(/- name: Build \(OpenNext for Cloudflare\)/);
  const upload = at(/npx wrangler versions upload/);
  if (step < 0) p.push('deploy step missing or changed');
  else if (!(mask < step && step < build && build < upload)) p.push('the check must run after install / masking and BEFORE build and upload');
  const body = step >= 0 ? d.slice(step, d.indexOf('\n      - ', step + 10)) : '';
  if (/\$\{?NEXT_PUBLIC_GOOGLE_CLIENT_ID|echo|printf/.test(body)) p.push('the step must not echo the value');
  if (!/lib\/auth\/google-flag\.ts/.test(script) || !/transpileModule/.test(script) || !/isGoogleSignInEnabled\(env\)/.test(script)) p.push('the check must run the worker rule (lib/auth/google-flag.ts), not a copy');
  if (/\[A-Za-z0-9\.-\]|endsWith\(/.test(script)) p.push('the check carries its own copy of the shape rule');
  if (/console\.log\([^)]*(clientId|NEXT_PUBLIC_GOOGLE_CLIENT_ID\b(?! does))/.test(script)) p.push('the check may print the value');
  return p;
}
check('L-5', 'deploy: Google client id shape checked with the worker rule (google-flag.ts), before build / upload, PASS / FAIL only; flag on + bad shape fails', () => {
  const script = read('scripts/ci/google-client-id-check.cjs');
  const p = googleCheckProblems(D, script);
  assert(p.length === 0, p.join('; '));
  const st = spawnSync(process.execPath, [path.join(ROOT, 'scripts/ci/google-client-id-check.cjs'), '--self-test'], { encoding: 'utf8' });
  assert(st.status === 0, `self-test: ${st.stdout.trim()}`);
  // end to end: the real script, the real wrangler.jsonc flag — a bad id exits 1 and its value never appears
  const BAD = '"quoted-secret-like.apps.googleusercontent.com"';
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/ci/google-client-id-check.cjs')], { encoding: 'utf8', env: { ...process.env, NEXT_PUBLIC_GOOGLE_CLIENT_ID: BAD } });
  assert(r.status === 1 && /^FAIL  GOOGLE-CLIENT-ID/m.test(r.stdout) && !r.stdout.includes('quoted-secret-like'), `bad id: exit ${r.status}`);
  const ok = spawnSync(process.execPath, [path.join(ROOT, 'scripts/ci/google-client-id-check.cjs')], { encoding: 'utf8', env: { ...process.env, NEXT_PUBLIC_GOOGLE_CLIENT_ID: 'ci-test-client.apps.googleusercontent.com' } });
  assert(ok.status === 0 && !ok.stdout.includes('ci-test-client'), `good id: exit ${ok.status}`);
  const STEP = '      - name: Google client id has the web client id shape when Google sign-in is on (PASS / FAIL only)\n        run: node scripts/ci/google-client-id-check.cjs\n';
  control('check moved after the upload', googleCheckProblems(mut(D, STEP, '').replace('      - name: Remember the version serving production now', STEP + '      - name: Remember the version serving production now'), script));
  control('step echoes the value', googleCheckProblems(mut(D, 'run: node scripts/ci/google-client-id-check.cjs\n', 'run: echo "$NEXT_PUBLIC_GOOGLE_CLIENT_ID" && node scripts/ci/google-client-id-check.cjs\n'), script));
  control('a copied shape rule', googleCheckProblems(D, script + "\nconst copy = (id) => /^[A-Za-z0-9.-]+$/.test(id) && id.endsWith('.apps.googleusercontent.com');\n"));
  control('the worker rule not used', googleCheckProblems(D, script.replace(/lib\/auth\/google-flag\.ts/g, 'lib/auth/other.ts')));
  return 'bad id → exit 1 (value withheld), good id → exit 0; 4 negative controls caught';
});

// ---------------------------------------------------------------- L-6
function smokeGoogleProblems(d, w, smoke) {
  const p = [];
  const smokes = [...d.replace(/#[^\n]*/g, '').matchAll(/anonymous-smoke\.cjs [^\n]*/g)].map((m) => m[0]);
  if (smokes.length !== 2 || !smokes.every((s) => /--expect-google$/.test(s))) p.push(`both deploy smokes must pass --expect-google: ${smokes.length}`);
  if (/anonymous-smoke\.cjs[^\n]*--expect-google/.test(w)) p.push('the local CI smoke must not expect Google (its server runs with the flag off)');
  if (!/\nconst EXPECT_GOOGLE = process\.argv\.includes\('--expect-google'\);\n/.test(smoke) || !/if \(EXPECT_GOOGLE\) \{\n\s+const r = await get\('\/auth\/login'\);/.test(smoke)) p.push('anonymous-smoke does not check /auth/login under --expect-google');
  if (!/googleConfigPresent\(await r\.text\(\)\)/.test(smoke) || /clientId|nonceHash/.test(smoke.slice(smoke.indexOf('if (EXPECT_GOOGLE) {'), smoke.indexOf('if (EXPECT_GOOGLE) {') + 600))) p.push('the smoke must check presence only (never read the id / hash)');
  return p;
}
check('L-6', 'both deploy smokes require a non-null Google config on /auth/login (presence only); the local CI smoke does not', () => {
  const smoke = read('scripts/smoke/anonymous-smoke.cjs');
  const p = smokeGoogleProblems(D, W, smoke);
  assert(p.length === 0, p.join('; '));
  const g = require(path.join(ROOT, 'scripts/smoke/_google-config.cjs'));
  const st = g.selfTest();
  assert(st.ok, 'google-config self-test');
  controls += 4; // the self-test's null / mixed / word-only / empty cases are negative controls
  control('post-promotion smoke without the flag', smokeGoogleProblems(mut(D, '"$PAYLOAD_SHA" --expect-google\n', '"$PAYLOAD_SHA"\n'), W, smoke)); // SMOKE-GOOGLE-CONFIG-1: no advisory flag any more
  control('local smoke expects Google', smokeGoogleProblems(D, mut(W, 'anonymous-smoke.cjs $B"', 'anonymous-smoke.cjs $B --expect-google"'), smoke));
  control('smoke reads the client id', smokeGoogleProblems(D, W, mut(smoke, 'googleConfigPresent(await r.text())', 'googleConfigPresent(await r.text()); const clientId = 1')));
  return `${st.n} presence cases; 7 negative controls caught`;
});

// ---------------------------------------------------------------- L-7
function docProblems(claude, runbook, readiness) {
  const p = [];
  if (!/\*\*OPS-LEAN-1: one live dispatch per release\.\*\* When it is red, rerun ONLY its failed jobs\n {2}\(`gh run rerun <id> --failed`\) — never a new full dispatch\./.test(claude)) p.push('CLAUDE.md: one dispatch per release / rerun --failed');
  if (!/\*\*OPS-LEAN-1: a backup only before a DB write\*\*/.test(claude)) p.push('CLAUDE.md: backups only before a DB write');
  if (!/gh run rerun <run-id> --failed/.test(runbook) || !/OPS-LEAN-1: FEEDBACK-1-LIVE runs alone/.test(runbook) || !/OPS-LEAN-1: the nightly skips an unchanged main/.test(runbook)) p.push('RELEASE_RUNBOOK: OPS-LEAN-1 rules');
  if (!/^# AUTH-READINESS-1[^\n]*\n\n> \*\*STALE — Google sections \(OPS-LEAN-1, 2026-12-08\)\.\*\*/.test(readiness)) p.push('AUTH_READINESS_1: Google section not marked stale');
  return p;
}
check('L-7', 'release rules in CLAUDE.md + RELEASE_RUNBOOK (one dispatch, rerun --failed, nightly skip, backups); AUTH_READINESS_1 Google marked stale', () => {
  const c = read('CLAUDE.md');
  const r = read('docs/ops/RELEASE_RUNBOOK.md');
  const a = read('docs/ops/AUTH_READINESS_1.md');
  const p = docProblems(c, r, a);
  assert(p.length === 0, p.join('; '));
  control('CLAUDE.md rule removed', docProblems(c.replace('**OPS-LEAN-1: one live dispatch per release.**', ''), r, a));
  control('stale note removed', docProblems(c, r, a.replace('> **STALE — Google sections', '> **Google sections')));
  return '2 negative controls caught';
});

(async () => {
  // L-3b (async)
  try {
    const p = await asyncChecks();
    if (p.length) { failed++; console.log(`FAIL L-3b-run ${p.join('; ')}`); }
    else console.log('PASS L-3b-run nightly skip: API error → run; skip logged with run id + SHA; wiring; skipped ≠ green for the alert');
    n++;
  } catch (e) {
    n++;
    failed++;
    console.log(`FAIL L-3b-run threw — ${String(e && e.message).slice(0, 200)}`);
  }
  console.log(`\nOPS-LEAN-1-CI: ${n - failed}/${n} passed · ${controls} negative controls`);
  process.exit(failed ? 1 : 0);
})();
