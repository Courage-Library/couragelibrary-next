#!/usr/bin/env node
/**
 * CI-COST-1 gate (owner, 2026-12-25) — fewer billed Actions minutes, no gate removed, no cancel-in-progress (LIVE-QUEUE-1).
 * Offline: reads the workflows and scripts; no network.
 *   F1 cloudflare-deploy.yml starts on the COMPLETED ci-gates run (workflow_run) instead of polling ~16 min:
 *      F1-1 trigger: completion of ci-gates on main + manual dispatch (sha); no push trigger
 *      F1-2 the CI gate is byte-for-byte the same step (pre-promotion.cjs --wait-checks for exactly PAYLOAD_SHA, the same
 *           four required checks) — it now answers at once instead of polling
 *      F1-3 the sha is the CI run's head_sha in both jobs; github.sha (main's tip in a workflow_run) appears nowhere
 *      F1-4 job `order` runs only for a dispatch or a SUCCESSFUL PUSH run of main in this repository; no secret, no
 *           environment, contents read only; `deploy` needs it and runs only on deploy == true
 *      F1-5 one queue for deploying runs only (others in a per-run group); never cancel-in-progress
 *      F1-6 deploy-order decisions: skip ONLY when production serves a strict descendant (compare: ahead ≥ 1, behind 0);
 *           dispatch / same / older / unknown / any error → deploy; logs short shas only
 *   F3 one production build per live run:
 *      F3-1 the live jobs' env blocks are identical; live-build's env is a subset with the SAME expressions; every value it
 *           leaves out is never read by app code (static names; the only dynamic readers take fixed names)
 *      F3-2 live-build: behind the queue + nightly skip, ci-live, the same steps before the build (minus the CA step, whose
 *           only output PROD_CA_PATH app code never reads), the SAME build step, then a cache save (exact path, key = run +
 *           sha); no artifact of .next (public repository)
 *      F3-3 live-journeys / live-gates / live-gates-tail: restore with that exact key (no restore-keys) right before the
 *           SAME build step, which runs only on a miss; journeys + live-gates need live-build; the nightly alert and the
 *           nightly-skip classifier count live-build (a failed build is red)
 *   F4 nightly skip after a full live dispatch:
 *      F4-1 decisions (24 h dispatch age, 46 h last-ran age, green reference, exact SHA, success, all live jobs green,
 *           admin_mfa=false marker); doubt → run; OPS-LEAN-1's same-SHA rule unchanged
 *      F4-2 the 72 h floor holds in a 30-night simulation with up to 2 h schedule delay
 *      F4-3 wiring: the live-queue step name carries the admin_mfa marker; run() end-to-end with a mocked API; API error → run
 *   N  negative controls: every broken variant above is caught
 * Run: node scripts/ci/test_ci_cost1.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const WF = read('.github/workflows/ci-gates.yml');
const CF = read('.github/workflows/cloudflare-deploy.yml');
const DO_SRC = read('scripts/ci/deploy-order.cjs');
const NS_SRC = read('scripts/ci/nightly-skip.cjs');
const CACHE_PIN = '55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0 (node24)';
const KEY = 'live-next-${{ github.run_id }}-${{ github.sha }}';
const LIVE_IF = "if: (github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && inputs.live)) && needs.live-queue.outputs.skip != 'true'";
const CI_CHECKS_STEP = `      - name: Wait for CI of exactly this commit (scope, offline, server-checks, worker-probe — all success; ≤ 25 min)
        env:
          GITHUB_TOKEN: \${{ github.token }}
        run: node scripts/ci/run-quiet.cjs --id CI-CHECKS --timeout 1560 -- node scripts/ci/pre-promotion.cjs --wait-checks --sha "$PAYLOAD_SHA" --timeout 1500
`;
const BUILD_STEP = `      - name: Production build (summary only)
        # CI-FLAKE-1: full stacks; on a failure the crashed route, node / next / cpus / memory (min free while building)
        # and a sanitized copy of the log for the failure-only artifact below
        env:
          NODE_OPTIONS: --stack-trace-limit=100 --max-old-space-size=4096
        run: node scripts/ci/run-quiet.cjs --id BUILD --timeout 1200 --crash-message --build-diag --keep-log "$RUNNER_TEMP/build-diag" -- npm run build
`;
const APP_DIRS = ['app', 'lib', 'components', 'services', 'config', 'actions', 'hooks', 'types'];
const APP_FILES = ['middleware.ts', 'next.config.ts', 'open-next.config.ts', 'worker.ts', 'instrumentation.ts', 'instrumentation-client.ts'];
const DYNAMIC_READERS = ['config/features.ts', 'config/live-cert-key.ts']; // process.env[<fixed name table>]

let failed = 0;
let passed = 0;
let controls = 0;
const results = [];
const assert = (c, m) => { if (!c) throw new Error(m); };
function test(name, fn) {
  try { const d = fn(); passed++; results.push(`  PASS  ${name}${d ? ` — ${d}` : ''}`); } catch (e) { failed++; results.push(`  FAIL  ${name}\n        ${String(e.message).split('\n').join('\n        ')}`); }
}
const mut = (s, a, b) => { if (!s.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 90)}`); return s.split(a).join(b); };
const load = (src) => {
  const m = { exports: {} };
  new Function('module', 'exports', 'require', src.replace(/^#![^\n]*\n/, '').replace(/if \(require\.main === module\)[\s\S]*$/, ''))(m, m.exports, require);
  return m.exports;
};
const jobBlock = (w, id) => {
  const i = w.indexOf(`\n  ${id}:\n`);
  if (i < 0) return '';
  const r = w.slice(i + 1);
  const m = r.slice(1).search(/\n {2}(?:[a-z][a-z0-9-]*:\n|# -{10})/);
  return m < 0 ? r : r.slice(0, m + 1);
};
const noComments = (s) => s.replace(/^\s*#[^\n]*\n/gm, '');
const envOf = (blk) => {
  const m = noComments(blk).match(/\n {4}env:\n((?: {6}[A-Z0-9_]+: [^\n]*\n)+)/);
  const o = {};
  if (m) for (const l of m[1].split('\n').filter(Boolean)) { const k = l.trim().split(': ')[0]; o[k] = l.trim().slice(k.length + 2); }
  return o;
};
const preBuild = (blk) => {
  const s = blk.slice(blk.indexOf('\n    steps:\n'));
  const i = s.search(/\n {6}(?:# CI-COST-1 fix 3|- name: Restore this run's production build|- name: Production build \(summary only\))/);
  return noComments(s.slice(0, i < 0 ? s.length : i));
};
const listFiles = (dir) => {
  const out = [];
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return out;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) out.push(...listFiles(rel)); } else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(e.name)) out.push(rel.split(path.sep).join('/'));
  }
  return out;
};
const APP_SRC = (() => {
  const o = {};
  for (const f of [...APP_DIRS.flatMap(listFiles), ...APP_FILES.filter((f) => fs.existsSync(path.join(ROOT, f)))]) o[f] = read(f);
  return o;
})();

// ======================================================================== F1
const requiredOk = (src) => (src.match(/^const REQUIRED = \[[^\]]*\];$/gm) || []).join() === "const REQUIRED = ['scope', 'offline', 'server-checks', 'worker-probe'];" && require(path.join(ROOT, 'scripts/ci/pre-promotion.cjs')).REQUIRED.join() === 'scope,offline,server-checks,worker-probe';
function checkDeployWorkflow(cf) {
  const code = noComments(cf);
  const on = cf.slice(cf.indexOf('\non:\n'), cf.indexOf('\npermissions:'));
  assert(/^\non:\n {2}workflow_run:\n {4}workflows: \[ci-gates\]\n {4}types: \[completed\]\n {4}branches: \[main\]\n {2}workflow_dispatch:\n/.test(on) && !/\n {2}push:/.test(on), 'F1-1 trigger is not ci-gates completion on main + dispatch (or a push trigger is back)');
  assert(cf.includes(CI_CHECKS_STEP), 'F1-2 the CI-CHECKS step is not byte-for-byte the pinned step (pre-promotion --wait-checks for exactly PAYLOAD_SHA)');
  assert(requiredOk(read('scripts/ci/pre-promotion.cjs')), 'F1-2 pre-promotion.cjs REQUIRED is no longer exactly scope / offline / server-checks / worker-probe');
  const dep = jobBlock(cf, 'deploy');
  const ord = jobBlock(cf, 'order');
  assert(dep && ord, 'F1-4 jobs deploy / order missing');
  const P = '      PAYLOAD_SHA: ${{ inputs.sha || github.event.workflow_run.head_sha }}\n';
  assert(dep.includes(P) && ord.includes(P), 'F1-3 PAYLOAD_SHA is not inputs.sha || github.event.workflow_run.head_sha in both jobs');
  assert(!/github\.sha\b/.test(code), 'F1-3 github.sha is used (in a workflow_run it is main\'s tip, not the CI commit)');
  assert(noComments(ord).includes("\n    if: github.event_name == 'workflow_dispatch' || (github.event.workflow_run.event == 'push' && github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.head_branch == 'main' && github.event.workflow_run.head_repository.full_name == github.repository)\n"), 'F1-4 order runs for more than a dispatch or a successful push run of main in this repository');
  assert(!/environment:|secrets\./.test(noComments(ord)), 'F1-4 the order job has an environment or a secret');
  assert(/\n {4}permissions:\n {6}contents: read\n {4}outputs:/.test(ord), 'F1-4 order permissions are not exactly contents: read');
  assert(noComments(dep).includes("\n    needs: [order]\n    if: needs.order.outputs.deploy == 'true' && (github.event_name == 'workflow_dispatch' || (github.event.workflow_run.event == 'push' && github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.head_branch == 'main' && github.event.workflow_run.head_repository.full_name == github.repository))\n"), 'F1-4 deploy does not need order, ignores its decision, or lacks its own push / success / main / this-repository check');
  assert(/id: order\n[\s\S]*run: node scripts\/ci\/deploy-order\.cjs\n/.test(ord) && /deploy: \$\{\{ steps\.order\.outputs\.deploy \}\}/.test(ord), 'F1-4 order does not run deploy-order.cjs / expose deploy');
  assert(cf.includes("\nconcurrency:\n  group: ${{ (github.event_name == 'workflow_dispatch' || (github.event.workflow_run.event == 'push' && github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.head_branch == 'main' && github.event.workflow_run.head_repository.full_name == github.repository)) && 'cloudflare-deploy' || format('cloudflare-deploy-ignored-{0}', github.run_id) }}\n  cancel-in-progress: false\n"), 'F1-5 concurrency: deploying runs must share one queue, others a per-run group, never cancel');
  assert(!/cancel-in-progress: true/.test(code) && !/continue-on-error/.test(code), 'F1-5 cancel-in-progress true / continue-on-error');
  return 'workflow_run(ci-gates, main) + dispatch · CI-CHECKS step byte-identical · head_sha in both jobs · order gated + read-only · one deploy queue';
}

// ---- F1-7 (owner, 2026-12-25): the real `if:` / concurrency expressions, evaluated against simulated events
/** A tiny evaluator for the GitHub expressions used here: paths, '…' strings, == != && || ! ( ) and format(). */
function evalExpr(expr, ctx) {
  const toks = expr.match(/'[^']*'|==|!=|&&|\|\||[!()]|,|[A-Za-z_][\w.-]*\(|[A-Za-z_][\w.-]*|\S/g) || [];
  const js = toks.map((t) => {
    if (t.startsWith("'")) return JSON.stringify(t.slice(1, -1));
    if (t === '==') return '===';
    if (t === '!=') return '!==';
    if (['&&', '||', '!', '(', ')', ','].includes(t)) return t;
    if (t === 'format(') return 'F(';
    if (/^(true|false)$/.test(t)) return t;
    if (/^[A-Za-z_][\w.-]*$/.test(t)) return `L(${JSON.stringify(t)})`;
    throw new Error(`unsupported token ${t}`);
  }).join(' ');
  const L = (p) => p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), ctx);
  const F = (f, ...a) => String(f).replace(/\{(\d+)\}/g, (_, i) => String(a[+i]));
  return new Function('L', 'F', `return (${js});`)(L, F);
}
const REPO = 'Courage-Library/couragelibrary-next';
const wr = (o = {}) => ({ github: { event_name: 'workflow_run', repository: REPO, run_id: 77, event: { workflow_run: { event: 'push', conclusion: 'success', head_branch: 'main', head_repository: { full_name: REPO }, ...o } } }, needs: { order: { outputs: { deploy: 'true' } } } });
const EVENT_CASES = [
  // [label, context, order runs, deploy runs, joins the deploy queue]
  ['successful push run of main, this repository', wr(), true, true, true],
  ['fork pull request run (head repo = fork, branch "main")', wr({ event: 'pull_request', head_repository: { full_name: 'someone/couragelibrary-next' } }), false, false, false],
  ['pull_request run from a branch of this repository', wr({ event: 'pull_request', head_branch: 'feature' }), false, false, false],
  ['pull_request run whose head branch is called main', wr({ event: 'pull_request' }), false, false, false],
  ['pull_request_target run', wr({ event: 'pull_request_target' }), false, false, false],
  ['push run of another branch', wr({ head_branch: 'mig/x' }), false, false, false],
  ['push run from a fork repository named main', wr({ head_repository: { full_name: 'someone/couragelibrary-next' } }), false, false, false],
  ['failed push run of main', wr({ conclusion: 'failure' }), false, false, false],
  ['cancelled push run of main', wr({ conclusion: 'cancelled' }), false, false, false],
  ['nightly (schedule) completion', wr({ event: 'schedule' }), false, false, false],
  ['live dispatch completion', wr({ event: 'workflow_dispatch' }), false, false, false],
  ['manual dispatch of the deploy itself', { github: { event_name: 'workflow_dispatch', repository: REPO, run_id: 78, event: {} }, needs: { order: { outputs: { deploy: 'true' } } } }, true, true, true],
  ['successful push run, but order said superseded', { ...wr(), needs: { order: { outputs: { deploy: 'false' } } } }, true, false, true],
];
function eventProblems(cf) {
  const P = [];
  const ifOf = (blk) => ((noComments(blk).match(/\n {4}if: ([^\n]*)\n/) || [])[1] || 'false');
  const ord = ifOf(jobBlock(cf, 'order'));
  const dep = ifOf(jobBlock(cf, 'deploy'));
  const grp = (cf.match(/\nconcurrency:\n {2}group: \$\{\{ ([^\n]*) \}\}\n/) || [])[1] || "'x'";
  for (const [label, ctx, wantOrder, wantDeploy, wantQueue] of EVENT_CASES) {
    const o = !!evalExpr(ord, ctx);
    const d = o && !!evalExpr(dep, ctx); // a skipped `order` skips `deploy` (needs)
    const q = evalExpr(grp, ctx) === 'cloudflare-deploy';
    if (o !== wantOrder) P.push(`${label}: order ${o ? 'runs' : 'skips'}`);
    if (d !== wantDeploy) P.push(`${label}: deploy ${d ? 'runs' : 'skips'}`);
    // a non-deploying run that joins the queue could replace a pending deploy: the queue uses the same full condition
    if (q !== wantQueue) P.push(`${label}: joins the deploy queue (could replace a pending deploy)`);
    if (!q && wantDeploy) P.push(`${label}: a deploying run outside the deploy queue`);
  }
  return P;
}
/** F1-8: nothing a pull request can trigger; secrets only in push / schedule / dispatch / workflow_run workflows; the cache
 * is written only by ci-gates (push / schedule / dispatch on main — a fork PR's caches live in refs/pull/N/merge). */
function triggerProblems(files) {
  const P = [];
  const OK = new Set(['push', 'schedule', 'workflow_dispatch', 'workflow_run']);
  for (const [f, src] of Object.entries(files)) {
    const on = src.slice(src.indexOf('\non:\n') + 5).split(/\n(?=[a-z])/)[0];
    const trig = [...on.matchAll(/^ {2}([a-z_]+):/gm)].map((m) => m[1]);
    const bad = trig.filter((t) => !OK.has(t));
    if (bad.length) P.push(`${f}: trigger(s) ${bad.join(', ')} (a pull request could reach its secrets / cache)`);
    if (/actions\/cache(?:\/save)?@/.test(noComments(src)) && f !== 'ci-gates.yml') P.push(`${f}: writes the Actions cache`);
  }
  const wfr = (files['cloudflare-deploy.yml'].match(/\n {4}workflows: \[([^\]]*)\]\n/) || [])[1];
  if (wfr !== 'ci-gates') P.push(`cloudflare-deploy follows workflow(s) ${wfr} (only ci-gates)`);
  return P;
}
const WORKFLOWS = Object.fromEntries(fs.readdirSync(path.join(ROOT, '.github/workflows')).filter((f) => /\.ya?ml$/.test(f)).map((f) => [f, read(`.github/workflows/${f}`)]));
function onMainProblems(cf) {
  const dep = jobBlock(cf, 'deploy');
  const onMain = dep.indexOf('if git merge-base --is-ancestor "$PAYLOAD_SHA" origin/main; then echo "PASS  ON-MAIN');
  const fetchAll = dep.indexOf('          fetch-depth: 0\n');
  const checks = dep.indexOf('--id CI-CHECKS');
  const co = dep.indexOf('checkout --detach "$PAYLOAD_SHA"');
  const P = [];
  if (fetchAll < 0 || onMain < 0 || !(fetchAll < onMain && onMain < checks && checks < co)) P.push('the on-origin/main proof (full fetch → merge-base --is-ancestor origin/main) is not before CI-CHECKS and the checkout of the sha');
  if (/ON-MAIN[^\n]*\n[^\n]*if:/.test(dep)) P.push('the on-main step is conditional');
  return P;
}

const S = (c) => c.repeat(40);
const ORDER_CASES = [
  ['dispatch always deploys (even an older sha)', { event: 'workflow_dispatch', payload: S('a'), served: 'bbbbbbb', compare: { status: 'ahead', ahead_by: 3, behind_by: 0 } }, true],
  ['production serves a newer descendant → skip', { event: 'workflow_run', payload: S('a'), served: 'bbbbbbb', compare: { status: 'ahead', ahead_by: 2, behind_by: 0 } }, false],
  ['production serves this commit → deploy (as before)', { event: 'workflow_run', payload: S('a'), served: 'aaaaaaa', compare: null }, true],
  ['production is older (behind) → deploy', { event: 'workflow_run', payload: S('a'), served: 'bbbbbbb', compare: { status: 'behind', ahead_by: 0, behind_by: 4 } }, true],
  ['diverged → deploy', { event: 'workflow_run', payload: S('a'), served: 'bbbbbbb', compare: { status: 'diverged', ahead_by: 1, behind_by: 1 } }, true],
  ['"ahead" but behind_by 1 → deploy', { event: 'workflow_run', payload: S('a'), served: 'bbbbbbb', compare: { status: 'ahead', ahead_by: 1, behind_by: 1 } }, true],
  ['"ahead" by 0 → deploy', { event: 'workflow_run', payload: S('a'), served: 'bbbbbbb', compare: { status: 'ahead', ahead_by: 0, behind_by: 0 } }, true],
  ['served version unknown → deploy', { event: 'workflow_run', payload: S('a'), served: null, compare: null }, true],
  ['compare unavailable → deploy', { event: 'workflow_run', payload: S('a'), served: 'bbbbbbb', compare: null }, true],
  ['bad payload → deploy (the deploy job refuses it)', { event: 'workflow_run', payload: 'main', served: 'bbbbbbb', compare: { status: 'ahead', ahead_by: 2, behind_by: 0 } }, true],
];
const orderProblems = (m) => ORDER_CASES.filter(([, i, want]) => m.decide(i).deploy !== want).map(([l]) => l);
async function checkOrderRun(m) {
  const P = [];
  const mk = (map) => async (u) => { for (const [k, v] of Object.entries(map)) if (u.includes(k)) return v === 'ERR' ? { ok: false, status: 500, json: async () => ({}) } : { ok: true, status: 200, json: async () => v }; return { ok: false, status: 404, json: async () => ({}) }; };
  const run = async (map, event = 'workflow_run') => { const logs = []; const outF = path.join(require('os').tmpdir(), `do-${process.pid}-${Math.random()}.txt`); const d = await m.run({ event, payload: S('a'), token: 't', repo: 'o/r', fetchImpl: mk(map), log: (l) => logs.push(l), out: outF }); const o = fs.readFileSync(outF, 'utf8'); fs.unlinkSync(outF); return { d, logs, o }; };
  let r = await run({ '/api/health': { version: 'bbbbbbb' }, '/compare/': { status: 'ahead', ahead_by: 2, behind_by: 0 } });
  if (r.d.deploy !== false || r.o !== 'deploy=false\n') P.push('superseded commit not skipped end-to-end');
  if (r.logs.some((l) => /[0-9a-f]{40}/.test(l))) P.push('a full sha was logged');
  r = await run({ '/api/health': 'ERR' });
  if (r.d.deploy !== true || r.o !== 'deploy=true\n') P.push('health error did not deploy');
  r = await run({ '/api/health': { version: 'bbbbbbb' }, '/compare/': 'ERR' });
  if (r.d.deploy !== true) P.push('compare error did not deploy');
  r = await run({ '/api/health': { version: 'dev' } });
  if (r.d.deploy !== true) P.push('a non-sha version did not deploy');
  if (/process\.exit\(1\)/.test(DO_SRC.slice(DO_SRC.indexOf('if (require.main === module)')))) P.push('deploy-order can fail its job');
  return P;
}

// ======================================================================== F3
const LIVE3 = ['live-journeys', 'live-gates', 'live-gates-tail'];
function appReads(name, src = APP_SRC) {
  const re = new RegExp(`\\b${name}\\b`);
  return Object.keys(src).filter((f) => re.test(src[f]));
}
function checkBuildOnce(w, src = APP_SRC) {
  const P = [];
  const lb = jobBlock(w, 'live-build');
  if (!lb) return ['F3-2 job live-build missing'];
  const envs = LIVE3.map((j) => envOf(jobBlock(w, j)));
  if (!envs.every((e) => JSON.stringify(e) === JSON.stringify(envs[0]))) P.push('F3-1 the live jobs\' env blocks differ (the build would not be the same)');
  const be = envOf(lb);
  for (const [k, v] of Object.entries(be)) if (envs[0][k] !== v) P.push(`F3-1 live-build ${k} is not the live jobs' expression`);
  for (const k of Object.keys(envs[0]).filter((k) => !(k in be))) { const r = appReads(k, src); if (r.length) P.push(`F3-1 ${k} is left out of live-build but app code reads it (${r.slice(0, 3).join(', ')})`); }
  // dynamic readers: only the two known fixed-name tables
  const dyn = Object.keys(src).filter((f) => /process\.env\[|\.\.\.process\.env|Object\.(?:keys|entries)\(process\.env\)/.test(src[f]));
  const extra = dyn.filter((f) => !DYNAMIC_READERS.includes(f));
  if (extra.length) P.push(`F3-1 new dynamic process.env reader(s): ${extra.join(', ')} — the subset rule can no longer be proven`);
  // pre-build steps: the live jobs' own (identical), live-build = the same minus the CA step
  const pres = LIVE3.map((j) => preBuild(jobBlock(w, j)));
  if (!pres.every((p) => p === pres[0])) P.push('F3-2 the live jobs\' steps before the build differ');
  const CA = /\n {6}- name: CA certificate for verified TLS \(from secret, mode 0600, runner temp\)\n[\s\S]*?(?=\n {6}- )/;
  const caStep = (pres[0].match(CA) || [''])[0];
  if (!caStep || (caStep.match(/GITHUB_ENV/g) || []).length !== 1 || !/echo "PROD_CA_PATH=/.test(caStep)) P.push('F3-2 the CA step writes more than PROD_CA_PATH');
  if (appReads('PROD_CA_PATH', src).length) P.push('F3-2 app code reads PROD_CA_PATH (live-build would need the CA step)');
  if (preBuild(lb) !== pres[0].replace(CA, '')) P.push('F3-2 live-build\'s steps before the build are not the live jobs\' (minus the CA step)');
  const lbc = noComments(lb);
  if (!lbc.includes(`\n    needs: [live-queue]\n    ${LIVE_IF}\n`)) P.push('F3-2 live-build is not behind the live queue + nightly skip');
  if (!/\n {4}environment: ci-live\n/.test(lbc)) P.push('F3-2 live-build not in ci-live');
  if (!lb.includes(BUILD_STEP)) P.push('F3-2 live-build does not run the SAME build step (unconditional)');
  const save = `      - name: Save the build for this run's live jobs (CI-COST-1; .next without its cache; key = run + sha)\n        uses: actions/cache/save@${CACHE_PIN}\n        with:\n          path: |\n            .next\n            !.next/cache\n          key: ${KEY}\n`;
  if (!lb.includes(save) || lb.indexOf(save) < lb.indexOf(BUILD_STEP)) P.push('F3-2 live-build does not save .next (exact path + run/sha key) after the build');
  if (/continue-on-error/.test(lbc)) P.push('F3-2 continue-on-error in live-build');
  if (/upload-artifact[\s\S]{0,200}path: [^\n]*\.next/.test(noComments(w))) P.push('F3-2 .next uploaded as an artifact (public repository)');
  for (const j of LIVE3) {
    const b = jobBlock(w, j);
    const want = `      - name: Restore this run's production build (CI-COST-1; exact key, no fallback key)\n        id: live-next\n        uses: actions/cache/restore@${CACHE_PIN}\n        with:\n          path: |\n            .next\n            !.next/cache\n          key: ${KEY}\n      - name: Production build (summary only)\n        if: steps.live-next.outputs.cache-hit != 'true'\n${BUILD_STEP.split('\n').slice(1).join('\n')}`;
    if (!noComments(b).includes(noComments(want))) P.push(`F3-3 ${j}: no exact-key restore right before the SAME build step (build only on a miss)`);
    if (/restore-keys/.test(b)) P.push(`F3-3 ${j}: restore-keys (another run's build could be used)`);
  }
  for (const j of ['live-journeys', 'live-gates']) if (!noComments(jobBlock(w, j)).includes(`\n    needs: [live-queue, live-build]\n    ${LIVE_IF}\n`)) P.push(`F3-3 ${j} does not need [live-queue, live-build]`);
  if (!/\n {4}needs: \[[^\]]*\blive-build\b[^\]]*\]\n/.test(noComments(jobBlock(w, 'nightly-alert')))) P.push('F3-3 the nightly alert does not wait for live-build');
  if (!load(NS_SRC).LIVE_JOB.test('live-build')) P.push('F3-3 nightly-skip does not count live-build as a live job');
  if ((noComments(w).match(/actions\/cache\/(?:save|restore)@/g) || []).length !== 4 || (w.match(/actions\/cache\/(?:save|restore)@[0-9a-f]{40}/g) || []).some((x) => !x.endsWith(CACHE_PIN.split(' ')[0]))) P.push('F3-2 cache actions: not exactly 1 save + 3 restores pinned to v6.1.0');
  return P;
}

// ======================================================================== F4
const T = (h) => new Date(Date.parse('2026-12-25T21:00:00Z') + h * 3600e3).toISOString();
const NOW = T(0);
const SHA = S('a');
const OTHER = S('b');
const liveJobs = (o = {}) => [
  { name: 'live-queue', conclusion: 'success', steps: [{ name: `Nightly skip when … (admin_mfa=${o.mfa || 'false'})` }].filter(() => !o.noMarker) },
  { name: 'live-build', conclusion: o.build || 'success' },
  { name: 'live-journeys', conclusion: o.journeys || 'success' },
  { name: 'live-serial', conclusion: 'success' },
  ...['db, 45', 'dbfree, 20', 'security, 27', 'pages, 20', 'dbtail, 45'].map((x) => ({ name: `live-gates (${x})`, conclusion: o.shard || 'success' })),
];
const SKIPPED = [{ name: 'live-queue', conclusion: 'success' }, { name: 'live-build', conclusion: 'skipped' }, { name: 'live-journeys', conclusion: 'skipped' }, { name: 'live-serial', conclusion: 'skipped' }, { name: 'live-gates', conclusion: 'skipped' }];
const night = (id, h, o = {}) => ({ id, head_sha: o.sha || OTHER, run_started_at: T(h), jobs: o.skipped ? SKIPPED : liveJobs(o) });
const disp = (id, h, o = {}) => ({ id, head_sha: o.sha || SHA, conclusion: o.conclusion || 'success', run_started_at: T(h), jobs: o.jobs || liveJobs(o) });
const NS_CASES = [
  ['green full dispatch 3 h ago, last nightly ran 24 h ago → skip', { nightlies: [night(1, -24)], dispatches: [disp(9, -3)] }, true],
  ['dispatch 25 h ago → run', { nightlies: [night(1, -24)], dispatches: [disp(9, -25)] }, false],
  ['dispatch on another SHA → run', { nightlies: [night(1, -24)], dispatches: [disp(9, -3, { sha: OTHER })] }, false],
  ['dispatch run failed → run', { nightlies: [night(1, -24)], dispatches: [disp(9, -3, { conclusion: 'failure' })] }, false],
  ['a dispatch shard red (run "success" anyway) → run', { nightlies: [night(1, -24)], dispatches: [disp(9, -3, { shard: 'failure' })] }, false],
  ['a dispatch whose build failed → run', { nightlies: [night(1, -24)], dispatches: [disp(9, -3, { build: 'failure' })] }, false],
  ['check-claims dispatch (live jobs skipped) → run', { nightlies: [night(1, -24)], dispatches: [disp(9, -3, { jobs: SKIPPED })] }, false],
  ['admin_mfa=true dispatch, nightly runs admin_mfa=false → run', { nightlies: [night(1, -24)], dispatches: [disp(9, -3, { mfa: 'true' })] }, false],
  ['nightly runs admin_mfa=true: admin_mfa=true dispatch → skip', { mode: 'true', nightlies: [night(1, -24)], dispatches: [disp(9, -3, { mfa: 'true' })] }, true],
  ['nightly runs admin_mfa=true: admin_mfa=false dispatch → run', { mode: 'true', nightlies: [night(1, -24)], dispatches: [disp(9, -3)] }, false],
  ['nightly mode unknown (NIGHTLY_ADMIN_MFA unset) → run', { mode: undefined, nightlies: [night(1, -24)], dispatches: [disp(9, -3)] }, false],
  ['nightly mode garbage → run', { mode: 'yes', nightlies: [night(1, -24)], dispatches: [disp(9, -3)] }, false],
  ['no mode marker → run', { nightlies: [night(1, -24)], dispatches: [disp(9, -3, { noMarker: true })] }, false],
  ['dispatch in the future → run', { nightlies: [night(1, -24)], dispatches: [disp(9, 1)] }, false],
  ['last nightly that ran 47 h ago (72 h floor) → run', { nightlies: [night(1, -47)], dispatches: [disp(9, -3)] }, false],
  ['last nightly that ran 45 h ago → skip', { nightlies: [night(2, -24, { skipped: true }), night(1, -45)], dispatches: [disp(9, -3)] }, true],
  ['last nightly that ran was red → run', { nightlies: [night(1, -24, { shard: 'failure' })], dispatches: [disp(9, -3)] }, false],
  ['only skipped nightlies (no reference) → run', { nightlies: [night(2, -24, { skipped: true })], dispatches: [disp(9, -3)] }, false],
  ['no dispatch → run', { nightlies: [night(1, -24)], dispatches: [] }, false],
  ['a dispatch event never skips', { event: 'workflow_dispatch', nightlies: [night(1, -24)], dispatches: [disp(9, -3)] }, false],
  ['OPS-LEAN-1 unchanged: same SHA as the last green nightly → skip without any dispatch', { nightlies: [night(1, -60, { sha: SHA })], dispatches: [] }, true],
];
const nsProblems = (m) => NS_CASES.filter(([, i, want]) => m.decide({ event: 'schedule', sha: SHA, now: NOW, mode: 'false', ...i }).skip !== want).map(([l]) => l);
/** 30 nights, a new main SHA every day with a green full dispatch ~2 h before the nightly; schedule delay 0..2 h. */
function floorSimulation(m) {
  const history = []; // newest first
  let lastRan = null;
  let maxGap = 0;
  let skips = 0;
  let x = 7;
  for (let d = 1; d <= 30; d++) {
    x = (x * 48271) % 2147483647;
    const delayH = ((x % 1000) / 1000) * 2;
    const nowH = d * 24 + delayH;
    const sha = String(d % 10).repeat(40).replace(/[^0-9a-f]/g, 'a');
    const nightlies = history.slice();
    const dec = m.decide({ event: 'schedule', sha, mode: 'false', now: T(nowH), nightlies, dispatches: [disp(100 + d, nowH - 2 - 0, { sha })].map((r) => ({ ...r, run_started_at: T(nowH - 2) })) });
    if (dec.skip) { skips++; history.unshift({ id: d, head_sha: sha, run_started_at: T(nowH), jobs: SKIPPED }); } else {
      if (lastRan !== null) maxGap = Math.max(maxGap, nowH - lastRan);
      lastRan = nowH;
      history.unshift({ id: d, head_sha: sha, run_started_at: T(nowH), jobs: liveJobs() });
    }
  }
  return { maxGap, skips };
}

async function checkNsRun(m) {
  const P = [];
  const pages = {
    '/actions/workflows/ci-gates.yml/runs?event=schedule&status=completed&per_page=30': { workflow_runs: [{ id: 50, head_sha: SHA, run_started_at: NOW }, { id: 7, head_sha: OTHER, run_started_at: T(-24) }] },
    '/actions/runs/7/jobs?per_page=100': { jobs: liveJobs() },
    [`/actions/workflows/ci-gates.yml/runs?event=workflow_dispatch&head_sha=${SHA}&status=completed&per_page=20`]: { workflow_runs: [{ id: 9, head_sha: SHA, conclusion: 'success', run_started_at: T(-3) }] },
    '/actions/runs/9/jobs?per_page=100': { jobs: liveJobs() },
  };
  const f = (fail) => async (u) => { const k = u.replace('https://api.github.com/repos/o/r', ''); if (fail && k.includes('workflow_dispatch')) return { ok: false, status: 502, json: async () => ({}) }; return { ok: !!pages[k], status: pages[k] ? 200 : 404, json: async () => pages[k] }; };
  const logs = [];
  const r1 = await m.run({ token: 't', repo: 'o/r', runId: 50, sha: SHA, event: 'schedule', fetchImpl: f(false), log: (l) => logs.push(l), now: NOW, mode: 'false' });
  if (r1.skip !== true || !/^NIGHTLY-SKIP main aaaaaaa passed full live dispatch run 9 3\.0 h ago .*last nightly that ran: run 7, 24\.0 h ago/.test(logs[0] || '')) P.push(`dispatch skip not taken / not logged with run ids: ${logs[0]}`);
  if (logs.some((l) => /[0-9a-f]{40}/.test(l))) P.push('a full SHA was logged');
  const r2 = await m.run({ token: 't', repo: 'o/r', runId: 50, sha: SHA, event: 'schedule', fetchImpl: f(true), log: () => {}, now: NOW, mode: 'false' });
  const r3 = await m.run({ token: 't', repo: 'o/r', runId: 50, sha: SHA, event: 'schedule', fetchImpl: f(false), log: () => {}, now: NOW, mode: 'true' });
  if (r3.skip !== false) P.push('an admin_mfa=true nightly skipped on an admin_mfa=false dispatch');
  if (r2.skip !== false) P.push('an API error on the dispatch list skipped the suite');
  return P;
}
function checkNsWiring(w) {
  const q = jobBlock(w, 'live-queue');
  const want = "      - name: Nightly skip when main is unchanged since the last green nightly or passed a full live dispatch ≤ 24 h (logged; dispatches never skip) (admin_mfa=${{ (github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && inputs.admin_mfa)) && 'true' || 'false' }})\n        id: nightly-skip\n";
  const P = [];
  if (!q.includes(want)) P.push('the live-queue nightly-skip step name lost its admin_mfa marker (or the expression changed)');
  // the nightly's own mode = the live jobs' ADMIN_MFA_REQUIRED expression (owner 2026-12-25: same mode the nightly runs)
  const mfaExpr = (jobBlock(w, 'live-gates').match(/\n {6}ADMIN_MFA_REQUIRED: (\$\{\{[^\n]*\}\})\n/) || [])[1];
  if (!mfaExpr || !q.includes(`          NIGHTLY_ADMIN_MFA: ${mfaExpr}\n        run: node scripts/ci/nightly-skip.cjs`)) P.push('NIGHTLY_ADMIN_MFA is not the live jobs\' ADMIN_MFA_REQUIRED expression');
  if (!q.includes(`(admin_mfa=${mfaExpr})`)) P.push('the step-name marker is not the live jobs\' ADMIN_MFA_REQUIRED expression');
  if (!/mode: process\.env\.NIGHTLY_ADMIN_MFA \}\)/.test(NS_SRC)) P.push('nightly-skip.cjs does not read NIGHTLY_ADMIN_MFA');
  const m = load(NS_SRC);
  if (m.DISPATCH_MAX_AGE_H !== 24 || m.LAST_RAN_MAX_AGE_H !== 46) P.push(`ages changed: dispatch ${m.DISPATCH_MAX_AGE_H} h, last ran ${m.LAST_RAN_MAX_AGE_H} h (owner: 24 h / 72 h floor)`);
  for (const wf of [w, CF]) if (/cancel-in-progress: true/.test(noComments(wf))) P.push('cancel-in-progress: true (LIVE-QUEUE-1)');
  return P;
}

// ======================================================================== run
(async () => {
  test('F1 cloudflare-deploy.yml: ci-gates completion, the same CI gate, head_sha, order job, one queue', () => checkDeployWorkflow(CF));
  test('F1-7 event matrix on the real if: / queue expressions: only a successful push run of main in this repo (or a dispatch) deploys', () => {
    const p = eventProblems(CF);
    assert(p.length === 0, p.join(' | '));
    return `${EVENT_CASES.length} events (fork PR, pull_request, other branch, fork named main, failed, cancelled, nightly, dispatch, superseded)`;
  });
  test('F1-8 no pull_request / pull_request_target trigger anywhere; cache written only by ci-gates; the deploy follows only ci-gates', () => {
    const p = triggerProblems(WORKFLOWS);
    assert(p.length === 0, p.join(' | '));
    return `${Object.keys(WORKFLOWS).length} workflows: push / schedule / workflow_dispatch / workflow_run only`;
  });
  test('F1-9 the CI gate proves the sha is on origin/main (full fetch → merge-base --is-ancestor) before CI-CHECKS and the checkout', () => {
    const p = onMainProblems(CF);
    assert(p.length === 0, p.join(' | '));
    return 'ON-MAIN → CI-CHECKS → checkout';
  });
  test('F1-6 deploy-order decisions: skip only a strict descendant serving; doubt → deploy', () => {
    const p = orderProblems(load(DO_SRC));
    assert(p.length === 0, p.join(' | '));
    return `${ORDER_CASES.length} decisions`;
  });
  const runP = await checkOrderRun(load(DO_SRC));
  test('F1-6 deploy-order end-to-end (mocked health / compare): skip written as deploy=false; errors deploy; short shas only', () => { assert(runP.length === 0, runP.join(' | ')); return '4 runs'; });
  test('F3 one production build per live run: same env (subset proven), same steps, same build, exact-key cache, build on a miss', () => {
    const p = checkBuildOnce(WF);
    assert(p.length === 0, p.join('\n'));
    const lb = Object.keys(envOf(jobBlock(WF, 'live-build'))).length;
    const all = Object.keys(envOf(jobBlock(WF, 'live-gates'))).length;
    return `live-build env ${lb} of ${all} values (the other ${all - lb} unread by ${Object.keys(APP_SRC).length} app files) · 1 save + 3 exact restores`;
  });
  test('F4-1 nightly skip after a full live dispatch: 24 h / 46 h / green / exact SHA / the nightly\'s own admin_mfa mode; doubt → run', () => {
    const p = nsProblems(load(NS_SRC));
    assert(p.length === 0, p.join(' | '));
    return `${NS_CASES.length} decisions`;
  });
  test('F4-2 the nightly still runs at least every 72 h (30 nights, new SHA + green dispatch daily, 0–2 h schedule delay)', () => {
    const { maxGap, skips } = floorSimulation(load(NS_SRC));
    assert(skips > 0, 'the rule never skips');
    assert(maxGap <= 72, `max gap ${maxGap.toFixed(1)} h > 72 h`);
    return `${skips} of 30 nights skipped · max gap between real nightlies ${maxGap.toFixed(1)} h`;
  });
  const nsRunP = await checkNsRun(load(NS_SRC));
  test('F4-3 wiring + run(): marker in the live-queue step name; end-to-end skip logged with run ids; API error → run; no cancel-in-progress', () => {
    const p = [...checkNsWiring(WF), ...nsRunP];
    assert(p.length === 0, p.join(' | '));
    return 'marker + NIGHTLY_ADMIN_MFA = the live jobs\' ADMIN_MFA_REQUIRED · ages 24 / 46 h · mocked API skip + error + mode mismatch';
  });

  const caught = [];
  const missed = [];
  const control = (label, broken) => { controls++; let bad; try { bad = broken(); } catch (e) { bad = true; } if (bad === true || (Array.isArray(bad) && bad.length) || (typeof bad === 'string' && bad)) caught.push(label); else missed.push(label); };
  const cfBad = (c) => () => { checkDeployWorkflow(c); return false; };
  const PAY = 'PAYLOAD_SHA: ${{ inputs.sha || github.event.workflow_run.head_sha }}';
  control('a push trigger back', cfBad(mut(CF, '  workflow_dispatch:\n', '  push:\n    branches: [main]\n  workflow_dispatch:\n')));
  control('deploy on any branch', cfBad(mut(CF, '    types: [completed]\n    branches: [main]\n', '    types: [completed]\n')));
  control('the CI gate polls a different sha', cfBad(mut(CF, '--wait-checks --sha "$PAYLOAD_SHA"', '--wait-checks --sha "${{ github.event.workflow_run.head_sha }}"')));
  control('the CI gate shortened', cfBad(mut(CF, '--timeout 1500\n', '--timeout 5\n')));
  control('pre-promotion REQUIRED shrunk', () => !requiredOk(mut(read('scripts/ci/pre-promotion.cjs'), "const REQUIRED = ['scope', 'offline', 'server-checks', 'worker-probe'];", "const REQUIRED = ['scope', 'offline'];")));
  control('deploy the main tip (github.sha)', cfBad(mut(CF, PAY, 'PAYLOAD_SHA: ${{ inputs.sha || github.sha }}')));
  control('order for a failed CI run', cfBad(mut(CF, " && github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.head_branch", ' && github.event.workflow_run.head_branch')));
  control('order for a nightly / dispatch completion', cfBad(mut(CF, "(github.event.workflow_run.event == 'push' && github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.head_branch", "(github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.head_branch")));
  control('order for a fork', cfBad(mut(CF, " && github.event.workflow_run.head_repository.full_name == github.repository)", ')')));
  control('order with a secret', cfBad(mut(CF, '          GITHUB_TOKEN: ${{ github.token }}\n        run: node scripts/ci/deploy-order.cjs', '          GITHUB_TOKEN: ${{ github.token }}\n          X: ${{ secrets.CLOUDFLARE_API_TOKEN }}\n        run: node scripts/ci/deploy-order.cjs')));
  control('order with write access', cfBad(mut(CF, '    permissions:\n      contents: read\n    outputs:', '    permissions:\n      contents: write\n    outputs:')));
  control('deploy ignores the order decision', cfBad(mut(CF, "    if: needs.order.outputs.deploy == 'true' && (", "    if: (")));
  control('one queue for every completion', cfBad(mut(CF, "  group: ${{ (github.event_name == 'workflow_dispatch' || (github.event.workflow_run.event == 'push' && github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.head_branch == 'main' && github.event.workflow_run.head_repository.full_name == github.repository)) && 'cloudflare-deploy' || format('cloudflare-deploy-ignored-{0}', github.run_id) }}\n", '  group: cloudflare-deploy\n')));
  control('cancel-in-progress true', cfBad(mut(CF, 'cancel-in-progress: false', 'cancel-in-progress: true')));
  const DEP_IF = "    if: needs.order.outputs.deploy == 'true' && (github.event_name == 'workflow_dispatch' || (github.event.workflow_run.event == 'push' && github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.head_branch == 'main' && github.event.workflow_run.head_repository.full_name == github.repository))\n";
  const evBad = (c) => () => eventProblems(c);
  // owner's four: fork PR run, pull_request event, other branch, failed run — each broken in BOTH order and deploy
  const both = (a, b) => CF.split(a).join(b);
  control('fork PR run deploys (head repository check dropped)', evBad(both(' && github.event.workflow_run.head_repository.full_name == github.repository)', ')')));
  control('pull_request run deploys (event check dropped)', evBad(both("(github.event.workflow_run.event == 'push' && ", '(')));
  control('pull_request run deploys (event != pull_request instead of == push)', evBad(both("github.event.workflow_run.event == 'push'", "github.event.workflow_run.event != 'pull_request'")));
  control('other-branch run deploys (head_branch check dropped)', evBad(both(" && github.event.workflow_run.head_branch == 'main'", '')));
  control('failed run deploys (conclusion check dropped)', evBad(both(" && github.event.workflow_run.conclusion == 'success'", '')));
  control('failed run deploys (conclusion != cancelled)', evBad(both("github.event.workflow_run.conclusion == 'success'", "github.event.workflow_run.conclusion != 'cancelled'")));
  control('deploy job trusts order alone (its own origin check dropped)', () => { const c = mut(CF, DEP_IF, "    if: needs.order.outputs.deploy == 'true'\n"); try { checkDeployWorkflow(c); } catch (e) { return true; } return false; });
  control('a pull_request trigger on ci-gates', () => triggerProblems({ ...WORKFLOWS, 'ci-gates.yml': mut(WORKFLOWS['ci-gates.yml'], '\non:\n', '\non:\n  pull_request:\n') }));
  control('a pull_request_target workflow', () => triggerProblems({ ...WORKFLOWS, 'x.yml': 'name: x\non:\n  pull_request_target:\njobs:\n' }));
  control('the deploy follows another workflow', () => triggerProblems({ ...WORKFLOWS, 'cloudflare-deploy.yml': mut(CF, '    workflows: [ci-gates]\n', '    workflows: [ci-gates, pr-checks]\n') }));
  control('the deploy writes the Actions cache', () => triggerProblems({ ...WORKFLOWS, 'cloudflare-deploy.yml': CF + '\n      - uses: actions/cache/save@x\n' }));
  control('ON-MAIN proof removed', () => onMainProblems(CF.replace(/\n {6}- name: The commit is on main[^\n]*\n(?: {8}[^\n]*\n)+/, '\n')));
  control('ON-MAIN proof after the checkout', () => { const m = CF.match(/\n {6}- name: The commit is on main[^\n]*\n(?: {8}[^\n]*\n)+/)[0]; const c = CF.replace(m, '\n').replace('        run: git -c advice.detachedHead=false checkout --detach "$PAYLOAD_SHA"\n', '        run: git -c advice.detachedHead=false checkout --detach "$PAYLOAD_SHA"' + m); return onMainProblems(c); });
  control('ON-MAIN against the payload itself (not origin/main)', () => onMainProblems(mut(CF, 'merge-base --is-ancestor "$PAYLOAD_SHA" origin/main', 'merge-base --is-ancestor "$PAYLOAD_SHA" "$PAYLOAD_SHA"')));
  const doBad = (a, b) => () => orderProblems(load(mut(DO_SRC, a, b)));
  control('order skips on an unknown served version', doBad("if (!served) return { deploy: true,", "if (!served) return { deploy: false,"));
  control('order skips when the compare is missing', doBad("if (!compare || typeof compare.status !== 'string') return { deploy: true,", "if (!compare || typeof compare.status !== 'string') return { deploy: false,"));
  control('order ignores behind_by', doBad('&& behind === 0)', ')'));
  control('order skips "behind" too', doBad("if (compare.status === 'ahead' && Number.isInteger(ahead) && ahead >= 1 && behind === 0)", "if (compare.status === 'ahead' || compare.status === 'behind')"));
  control('order skips a dispatch', doBad("if (event === 'workflow_dispatch') return { deploy: true,", "if (event === 'workflow_dispatch') return { deploy: false,"));
  control('order fails on errors', () => { const src = mut(DO_SRC, "      console.log('DEPLOY-ORDER deploy — unexpected error (never skip on doubt)');", "      process.exit(1);"); return /process\.exit\(1\)/.test(src.slice(src.indexOf('if (require.main === module)'))); });
  const lgEnvLine = '      E2E_KEEP_USER: \'1\'\n    steps:\n';
  control('env drift: a value only in one live job', () => checkBuildOnce(WF.replace(/(\n {2}live-gates:\n[\s\S]*?)\n {6}E2E_KEEP_USER: '1'\n {4}steps:\n/, "$1\n      E2E_KEEP_USER: '1'\n      FEATURE_COURSES: 'true'\n    steps:\n")));
  control('live-build value differs', () => checkBuildOnce(mut(WF, "      POSTGRES_URL_NON_POOLING: ${{ secrets.POSTGRES_URL_NON_POOLING }}\n      ADMIN_MFA_REQUIRED: ${{ (github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && inputs.admin_mfa)) && 'true' || 'false' }}\n    steps:", "      POSTGRES_URL_NON_POOLING: ${{ secrets.POSTGRES_URL_NON_POOLING }}\n      ADMIN_MFA_REQUIRED: 'true'\n    steps:")));
  control('a left-out value read by app code', () => checkBuildOnce(WF, { ...APP_SRC, 'lib/x.ts': 'export const p = process.env.QA_ADMIN_PASSWORD;' }));
  control('a new dynamic env reader', () => checkBuildOnce(WF, { ...APP_SRC, 'lib/y.ts': 'export const v = (n: string) => process.env[n];' }));
  control('app reads PROD_CA_PATH', () => checkBuildOnce(WF, { ...APP_SRC, 'lib/z.ts': 'export const c = process.env.PROD_CA_PATH;' }));
  control('restore keys (another run\'s build)', () => checkBuildOnce(WF.replace(`          key: ${KEY}\n      - name: Production build (summary only)\n        if:`, `          key: ${KEY}\n          restore-keys: live-next-\n      - name: Production build (summary only)\n        if:`)));
  control('key without the run id', () => checkBuildOnce(WF.split(KEY).join('live-next-${{ github.sha }}')));
  control('a shard never builds on a miss', () => checkBuildOnce(WF.replace("        if: steps.live-next.outputs.cache-hit != 'true'\n", "        if: false\n")));
  control('live-build built differently', () => checkBuildOnce(WF.replace(/(\n {2}live-build:\n[\s\S]*?)--id BUILD --timeout 1200 /, '$1--id BUILD --timeout 1200 --profile ')));
  control('live-build not behind the queue', () => checkBuildOnce(WF.replace('  live-build:\n    needs: [live-queue]\n', '  live-build:\n    needs: [scope]\n')));
  control('journeys do not wait for the build', () => checkBuildOnce(mut(WF, '  live-journeys:\n', '  live-journeys:\n').replace(/(\n {2}live-journeys:\n[\s\S]*?)needs: \[live-queue, live-build\]/, '$1needs: [live-queue]')));
  control('nightly alert blind to the build', () => checkBuildOnce(mut(WF, 'server-checks, live-queue, live-build, live-journeys', 'server-checks, live-queue, live-journeys')));
  control('.next as an artifact', () => checkBuildOnce(mut(WF, '          path: ${{ runner.temp }}/build-diag/\n          if-no-files-found: ignore\n          retention-days: 7\n      - name: Save the build', '          path: .next\n          if-no-files-found: ignore\n          retention-days: 7\n      - name: Save the build')));
  control('nightly-skip blind to live-build', () => { const m = load(mut(NS_SRC, 'const LIVE_JOB = /^(live-build|live-journeys', 'const LIVE_JOB = /^(live-journeys')); return !m.LIVE_JOB.test('live-build') || nsProblems(m).length > 0; });
  const nsBad = (a, b) => () => nsProblems(load(mut(NS_SRC, a, b)));
  control('dispatch age 48 h', nsBad('const DISPATCH_MAX_AGE_H = 24;', 'const DISPATCH_MAX_AGE_H = 48;'));
  control('last-ran age 70 h (floor broken)', () => { const m = load(mut(NS_SRC, 'const LAST_RAN_MAX_AGE_H = 46;', 'const LAST_RAN_MAX_AGE_H = 70;')); return nsProblems(m).length > 0 || floorSimulation(m).maxGap > 72; });
  control('another SHA\'s dispatch counts', nsBad('if (!d || d.head_sha !== sha || d.conclusion', 'if (!d || d.conclusion'));
  control('a failed dispatch counts', nsBad(" || d.conclusion !== 'success') continue;", ') continue;'));
  control('admin_mfa mode ignored', nsBad(" || !nightlyMode(d.jobs, mode)) continue;", ') continue;'));
  control('mode hard-coded to false again', nsBad("return st ? st.match(MODE_MARKER)[1] === mode : false;", "return st ? st.match(MODE_MARKER)[1] === 'false' : false;"));
  control('unknown nightly mode treated as false', nsBad("  if (mode !== 'true' && mode !== 'false') return { skip: false, reason: 'the nightly\\'s own admin_mfa mode is unknown — run' };\n", "  if (mode !== 'true') mode = 'false';\n"));
  control('NIGHTLY_ADMIN_MFA hard-coded', () => checkNsWiring(mut(WF, "          NIGHTLY_ADMIN_MFA: ${{ (github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && inputs.admin_mfa)) && 'true' || 'false' }}\n", "          NIGHTLY_ADMIN_MFA: 'false'\n")));
  control('red live jobs ignored', nsBad("    if (classify(d.jobs) !== 'green' || !nightlyMode(d.jobs, mode)) continue;", '    if (!nightlyMode(d.jobs, mode)) continue;'));
  control('a red last nightly ignored', nsBad("  if (classify(ref.jobs) !== 'green') return { skip: false, reason: `last nightly that ran (run ${ref.id}) was not green — run` };\n", ''));
  control('the marker dropped from the step name', () => checkNsWiring(mut(WF, " (admin_mfa=${{ (github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && inputs.admin_mfa)) && 'true' || 'false' }})\n        id: nightly-skip", '\n        id: nightly-skip')));
  control('cancel-in-progress true in ci-gates', () => checkNsWiring(mut(WF, '  cancel-in-progress: false\n\nenv:', '  cancel-in-progress: true\n\nenv:')));
  test('N negative controls: each broken variant is caught', () => { assert(missed.length === 0, `not caught: ${missed.join(' | ')}`); return `${caught.length}/${controls} broken variants caught`; });

  console.log('CI-COST-1 (offline)');
  for (const r of results) console.log(r);
  console.log(`\nCI-COST-1: ${passed}/${passed + failed} passed · ${caught.length} negative controls`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log(`  FAIL  CI-COST-1 crashed: ${e && e.message}`); console.log('\nCI-COST-1: 0/1 passed'); process.exit(1); });
