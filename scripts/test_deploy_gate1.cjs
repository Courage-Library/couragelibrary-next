#!/usr/bin/env node
/**
 * DEPLOY-GATE-1 gate (owner, 2026-11-23; design (i)) — production changes only after CI is green. RELEASE-1 (owner,
 * 2026-12-07): production is Cloudflare Workers; the deploy is .github/workflows/cloudflare-deploy.yml on every push to
 * main; Vercel's deploy-smoke / post-promotion workflows are retired. Offline: reads the workflows and the CI scripts;
 * runs no network request.
 *   G-1 every push to main runs ci-gates (no `paths` filter), so the checks the deploy waits for always report
 *   G-2 docs-only fast path: a `scope` job (scripts/ci/change-scope.cjs, fails safe to "code"); offline / server-checks
 *       keep their names, skip only their heavy steps on docs-only pushes, and still report
 *   G-3 cloudflare-deploy.yml: CI-COST-1 (owner, 2026-12-25) — starts when the ci-gates run of a main commit COMPLETED
 *       (workflow_run; only a successful PUSH run of this repository reaches the deploy) + manual dispatch (a sha) only ·
 *       two jobs: `order` (scripts/ci/deploy-order.cjs, no secret) then `deploy` (needs order, environment cf-deploy) ·
 *       least privilege (contents / actions / checks read; workflow permissions {}) · no continue-on-error · the sha via
 *       env only (inputs.sha || github.event.workflow_run.head_sha — the CI run's commit, never github.sha) · queued, never
 *       cancelled, non-deploying completions in a throwaway group · order: validate sha → public values present →
 *       checkout → on main → CI checks of that sha all success → checkout that sha → install → no .env → build → fill
 *       the cache → upload a version (NOT serving) → smoke its preview URL with --expect-sha → remember the serving
 *       version → promote → wait for the sha on couragelibrary.in → post-promotion smoke → (rollback) → log scan
 *   G-4 the sha and public-value checks, run with GitHub's bash flags: a bad sha / a missing public value fails the job
 *       before anything else; a value is never printed
 *   G-5 runtime values at upload: APP_ENV production + the sha + NEXT_PUBLIC_GOOGLE_CLIENT_ID +
 *       NEXT_PUBLIC_TURNSTILE_SITE_KEY as worker --var; wrangler output into files only; the preview URL masked; the
 *       Vercel bypass secret used by no workflow; the anonymous smoke never with --bypass here
 *   G-19 VERCEL-REMOVE-1 (owner, 2026-12-21): app code (app, components, config, lib, services, actions, middleware.ts,
 *       worker.ts) reads APP_ENV, never VERCEL_ENV (unset on Cloudflare: a guard on it would silently never fire)
 *   G-20 VERCEL-REMOVE-1 fail closed (owner, 2026-12-21, security): with APP_ENV MISSING in a production build nothing
 *       opens — every page.fixture.tsx (≥ 21) starts with the guard and it 404s for APP_ENV unset / "" / "Production"
 *       (only EXAM_UX_FIXTURE=1 with APP_ENV unset opens it, the local fixture build); the fixture server actions refuse
 *       the same way; next.config pageExtensions has no fixture route unless EXAM_UX_FIXTURE=1; neither the production
 *       deploy nor wrangler.jsonc sets EXAM_UX_FIXTURE; checkoutState refuses an approved live Razorpay key unless
 *       APP_ENV is exactly "production"; the deploy smokes (staged + post-promotion) assert ≥ 1 fixture page is a 404
 *   G-6 Vercel retired: no deploy-smoke.yml / post-promotion-smoke.yml, no repository_dispatch vercel.* trigger, no
 *       Vercel status action, ci-gates has no deploy-smoke / prod-smoke job and never waits for production
 *   G-7 pre-promotion / change-scope / log-scan self-tests pass
 *   G-8 negative controls: each broken variant is caught
 *   G-9 only cloudflare-deploy.yml can change production: no other workflow uses environment cf-deploy, the Cloudflare
 *       token, or wrangler deploy / versions upload / versions deploy / rollback; nothing posts a commit status / check run
 *   G-10 rollback: the serving version is remembered BEFORE the promotion; the rollback step runs only after a failure
 *       once the promotion succeeded, targets exactly that version and keeps the job red
 *   G-13 RELEASE-1 staging (owner, 2026-12-07; no preview URL for a Worker with a Durable Object): the new version is
 *       staged at 0% next to the serving one; wait / smoke / image check reach it on couragelibrary.in through
 *       `Cloudflare-Workers-Version-Overrides` (fail closed: malformed id, override without --expect-sha); never to Supabase
 *   G-15 RELEASE-1 per-request proof (owner, 2026-12-07): x-cl-version = the deploy sha on every response (worker.ts,
 *       static assets via _headers); STAGED-WAIT 4 consecutive matches; the staged smoke checks every request + sha at
 *       start and end
 *   G-17 CI-LEAN-2 POST-PROMOTION-WAIT (owner, 2026-12-10; run 48332239020 failed DEPLOY-GATE-1 2 s after the promotion
 *       on ONE matching answer → auto-rollback): after the promotion and directly BEFORE the post-promotion SHA check, a
 *       wait equivalent to STAGED-WAIT — 4 consecutive /api/health answers (body version AND x-cl-version = the payload
 *       sha), 15 s apart, a mismatch resets — with a BOUNDED deadline (60..900 s, run-quiet cap above it, never
 *       conditional); a bad / unbounded timeout fails at once; never visible → the step fails → the rollback runs
 *   G-14 RELEASE-1 (owner, 2026-12-07): a failed upload prints the last ≤ 40 lines of wrangler output through
 *       scripts/ci/wrangler-tail.cjs (secrets + SAFE-NET mask() + Cloudflare masking), in the failure branch only
 *   G-12 SMOKE-GOOGLE-CONFIG-1 (owner, 2026-12-15; replaces CF-IMAGES-HEALTH's advisory mode of 2026-12-07):
 *       /api/health/image (LOGO-P0) is BLOCKING in both deploy smokes — no workflow passes --image-health-advisory,
 *       the smoke refuses it (exit 1), no warning-only image-health step / script exists; endpoint unchanged
 *   G-11 EXPO HOTFIX (owner, 2026-12-07): wrangler.jsonc sets limits.cpu_ms ≥ 30000 (Workers Paid). Without it a deploy
 *       falls back to the default limit — production answered 503 "Worker exceeded CPU time limit" at 50–117 ms
 *   G-21 WORKER-SIZE-PREPUSH A2 + A3 (owner, 2026-12-31): the deploy proves (PASS / FAIL only, never a value or a length)
 *       that every public value (NEXT_PUBLIC_*) of the push-CI worker probe is an obvious-fake literal of production's
 *       length — Next inlines them into the route entries, so only then are the probe's WORKER-SIZE / WORKER-SIZE-RATCHET
 *       numbers the deploy's (±1 KiB build noise); after the install, before the build
 *   G-22 WORKER-SIZE-PREPUSH C (owner, 2026-12-31): prepush/<lane> branches (.github/workflows/prepush.yml) run ONLY
 *       copies of ci-gates' scope + worker-probe + server-checks (PREPUSH-SERVER-CHECKS, owner 2027-01-02: needs only
 *       scope, no failure-log artifact), under prepush-* check names, with no secrets, environment, live / DB /
 *       dispatch / deploy step; concurrency per branch; no workflow (the deploy included) follows them; ci-gates stays on
 *       main; scripts/ci/prepush.cjs pushes only refs/heads/prepush/<lane> and deletes the branch after a green run
 * Run: node scripts/test_deploy_gate1.cjs
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
let passed = 0;
let failed = 0;
const results = [];
function test(name, fn) {
  try {
    const info = fn();
    passed++;
    results.push(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    results.push(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 900)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

const WF = '.github/workflows/ci-gates.yml';
const CF = '.github/workflows/cloudflare-deploy.yml';
const SRC = { wf: read(WF), cf: read(CF), wr: read('wrangler.jsonc') };
const job = (wf, id) => {
  const i = wf.indexOf(`\n  ${id}:\n`);
  if (i < 0) return '';
  const rest = wf.slice(i + 1);
  const next = rest.slice(1).search(/\n  [a-z][a-z0-9-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
};
const step = (blk, nameStart) => {
  const i = blk.indexOf(`- name: ${nameStart}`);
  if (i < 0) return '';
  const rest = blk.slice(i);
  const next = rest.slice(1).search(/\n {6}- (name|uses):/);
  return next < 0 ? rest : rest.slice(0, next + 1);
};

function checkTrigger(wf) {
  const on = wf.slice(wf.indexOf('\non:\n'), wf.indexOf('\npermissions:'));
  const push = on.slice(on.indexOf('\n  push:\n'), on.indexOf('\n  schedule:'));
  assert(/\n {4}branches: \[main\]/.test(push), 'push to main missing');
  assert(!/paths(-ignore)?:/.test(push), 'push still has a paths filter (docs-only commits would never report their checks)');
  return 'every push to main';
}

function checkScope(wf) {
  const scope = job(wf, 'scope');
  assert(/outputs:\n {6}code: \$\{\{ steps\.scope\.outputs\.code \}\}/.test(scope) && /run: node scripts\/ci\/change-scope\.cjs/.test(scope), 'no scope job running change-scope');
  const off = job(wf, 'offline');
  const sc = job(wf, 'server-checks');
  assert(/\n {4}needs: scope\n/.test(off) && /\n {4}needs: \[scope, offline\]\n/.test(sc), 'offline / server-checks do not depend on scope');
  const gated = (blk, names) => names.every((n) => /if: needs\.scope\.outputs\.code == 'true'/.test(step(blk, n)));
  assert(gated(off, ['Install (lockfile only)', 'Offline gates (summary lines only)']) && /if: always\(\) && needs\.scope\.outputs\.code == 'true'/.test(step(off, 'Log scan of the captured outputs')), 'offline heavy steps not gated on scope');
  assert(gated(sc, ['Install (lockfile only)', 'Production build (summary only)', 'LOGO-P0 sharp', 'Server checks (4 bounded server runs']) && /if: always\(\) && needs\.scope\.outputs\.code == 'true'/.test(step(sc, 'Log scan of the captured outputs (always)')), 'server-checks heavy steps not gated on scope');
  assert(/\n {4}if:/.test(off.split('\n    steps:')[0]) === false && /\n {4}if:/.test(sc.split('\n    steps:')[0]) === false, 'offline / server-checks have a job-level if (a skipped job may not count as a passed check)');
  // WORKER-SIZE-TRIM: the worker probe reports on every push too (the deploy waits for it)
  const wp = job(wf, 'worker-probe');
  assert(/\n {4}needs: scope\n/.test(wp) && /\n {4}if:/.test(wp.split('\n    steps:')[0]) === false, 'worker-probe does not depend on scope only, or has a job-level if');
  assert(gated(wp, ['Install (lockfile only)', 'Build the worker as the deploy does', 'Manifests (S1 + A), split, size and ratchet', 'WORKER-PROBE — signed-out pages']), 'worker-probe heavy steps not gated on scope');
  const wpb = step(wp, 'Manifests (S1 + A), split, size and ratchet');
  assert(['opennext-route-manifests.cjs --verify', 'worker-split.cjs --verify', 'worker-size-budget.cjs', 'worker-size-ratchet.cjs'].every((c) => new RegExp(`node scripts/ci/${c.replace(/[.]/g, '\\.')} \\|\\| fail=1`).test(wpb)) && /exit \$fail/.test(wpb), 'worker-probe does not block on the S1 + A verify, split verify, WORKER-SIZE and the ratchet');
  assert(/run: cd "\$HOME\/w" && timeout \d+ node scripts\/ci\/worker-probe\.cjs$/m.test(step(wp, 'WORKER-PROBE — signed-out pages')), 'the WORKER-PROBE step does not run the probe in the short-path build');
  assert(/NEXT_PUBLIC_SUPABASE_URL: https:\/\/cl0000000000\.ciblackhole\.invalid/.test(wp) && !/secrets\./.test(wp) && !/environment:/.test(wp), 'worker-probe is not on the blackhole / uses secrets or an environment');
  return 'scope job · offline + server-checks + worker-probe report on docs-only pushes';
}

const stepList = (wfText) => {
  const body = wfText.slice(wfText.indexOf('\n    steps:\n') + '\n    steps:\n'.length);
  return body.split(/\n(?= {6}- (?:name|uses):)/).map((s) => s.replace(/^ *#[^\n]*(\n|$)/gm, '')).filter((s) => s.trim());
};
const idx = (steps, re) => steps.findIndex((s) => re.test(s));
/** CI-COST-1: the `deploy` job's own block (jobs: deploy first, then order) — step checks never read the order job */
const deployJob = (cf) => {
  const i = cf.indexOf('\n  deploy:\n');
  if (i < 0) return '';
  const rest = cf.slice(i + 1);
  const m = rest.slice(1).search(/\n {2}[a-z][a-z0-9-]*:\n/);
  return m < 0 ? rest : rest.slice(0, m + 1);
};
const runScript = (s) => {
  const m = s.split(/\n {8}run: \|\n/)[1];
  if (m) return m.split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n');
  return ((s.match(/\n {8}run: ([^\n]*)/) || [])[1] || '').trim();
};

/** G-3: the pipeline's trigger, shape and order */
function checkPipeline(cf, wf) {
  const on = cf.slice(cf.indexOf('\non:\n'), cf.indexOf('\npermissions:'));
  assert(/^\non:\n {2}workflow_run:\n {4}workflows: \[ci-gates\]\n {4}types: \[completed\]\n {4}branches: \[main\]\n {2}workflow_dispatch:\n {4}inputs:\n {6}sha:\n/.test(on) && !/paths|tags|pull_request|repository_dispatch|schedule|\n {2}push:/.test(on), `trigger is not ci-gates completion on main (workflow_run) + manual dispatch (sha) only: ${on.trim().replace(/\n/g, ' ')}`);
  assert(/\npermissions: \{\}\n/.test(cf), 'workflow-level permissions are not {}');
  // CI-COST-1: deploying runs share ONE queue; a non-deploying completion (nightly / dispatch / failed CI) gets a per-run group
  assert(cf.includes("\nconcurrency:\n  group: ${{ (github.event_name == 'workflow_dispatch' || (github.event.workflow_run.event == 'push' && github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.head_branch == 'main' && github.event.workflow_run.head_repository.full_name == github.repository)) && 'cloudflare-deploy' || format('cloudflare-deploy-ignored-{0}', github.run_id) }}\n  cancel-in-progress: false\n"), 'deploys may run in parallel or cancel each other (one queue cloudflare-deploy for deploying runs only, cancel-in-progress false)');
  const jobsAll = cf.slice(cf.indexOf('\njobs:\n'));
  const ids = [...jobsAll.matchAll(/\n {2}([a-z][a-z0-9-]*):\n/g)].map((m) => m[1]);
  assert(ids.length === 2 && ids[0] === 'deploy' && ids[1] === 'order', `jobs: ${ids.join(', ')} (deploy, then order)`);
  const jobsBlock = deployJob(cf);
  // CI-COST-1 (owner, 2026-12-25): the deploy job repeats the full origin check itself (not only in `order`)
  assert(jobsBlock.includes("\n    needs: [order]\n    if: needs.order.outputs.deploy == 'true' && (github.event_name == 'workflow_dispatch' || (github.event.workflow_run.event == 'push' && github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.head_branch == 'main' && github.event.workflow_run.head_repository.full_name == github.repository))\n"), 'the deploy job does not wait for the order decision AND repeat the push / success / main / this-repository check');
  assert(/\n {4}environment: cf-deploy\n/.test(jobsBlock), 'the job does not use the environment cf-deploy (main-only secrets)');
  assert(/\n {4}permissions:\n {6}contents: read\n {6}actions: read\n {6}checks: read\n {4}env:/.test(jobsBlock), 'job permissions are not exactly contents / actions / checks read');
  const code = cf.replace(/^\s*#[^\n]*$/gm, '');
  assert(!/continue-on-error/.test(code), 'continue-on-error: a failed gate would not stop the deploy');
  assert(/\n {6}PAYLOAD_SHA: \$\{\{ inputs\.sha \|\| github\.event\.workflow_run\.head_sha \}\}\n/.test(jobsBlock), 'PAYLOAD_SHA is not inputs.sha || github.event.workflow_run.head_sha (via env)');
  const noEnvDef = code.replace(/\n {6}PAYLOAD_SHA: [^\n]*/g, '').replace(/\ngroup: [^\n]*|\n {2}group: [^\n]*/, '');
  assert(!/\$\{\{ *(inputs\.|github\.event|github\.sha|github\.head_ref)/.test(noEnvDef), 'the sha / an event value is interpolated outside its env definition (read it through env)');
  const steps = stepList(jobsBlock);
  const at = {
    validate: idx(steps, /- name: Validate the input \(40-hex sha\)\n {8}run: printf '%s' "\$PAYLOAD_SHA" \| grep -Eq '\^\[0-9a-f\]\{40\}\$' \|\| \{ echo "FAIL[^\n]*"; exit 1; \}/),
    pub: idx(steps, /- name: The public build values are all present/),
    checkout: idx(steps, /uses: actions\/checkout@[0-9a-f]{40}[^\n]*\n {8}id: checkout\n[\s\S]*persist-credentials: false[\s\S]*fetch-depth: 0/),
    main: idx(steps, /git merge-base --is-ancestor "\$PAYLOAD_SHA" origin\/main; then echo "PASS[^\n]*; else echo "FAIL[^\n]*; exit 1; fi/),
    checks: idx(steps, /GITHUB_TOKEN: \$\{\{ github\.token \}\}\n\s+run: node scripts\/ci\/run-quiet\.cjs --id CI-CHECKS --timeout \d+ -- node scripts\/ci\/pre-promotion\.cjs --wait-checks --sha "\$PAYLOAD_SHA" --timeout 1500/),
    sha: idx(steps, /run: git -c advice\.detachedHead=false checkout --detach "\$PAYLOAD_SHA"/),
    install: idx(steps, /run: timeout \d+ npm ci /),
    noenv: idx(steps, /- name: No \.env file in the tree/),
    build: idx(steps, /npx opennextjs-cloudflare build/),
    assetHeader: idx(steps, /\n {8}run: node scripts\/ci\/asset-version-header\.cjs "\$PAYLOAD_SHA"$/m),
    cache: idx(steps, /npx opennextjs-cloudflare populateCache remote/),
    upload: idx(steps, /id: upload\n[\s\S]*npx wrangler versions upload /),
    prev: idx(steps, /id: previous\n[\s\S]*npx wrangler deployments status --json/),
    stage: idx(steps, /id: stage\n[\s\S]*\n {8}run: npx wrangler versions deploy "\$PREV_ID@100%" "\$VERSION_ID@0%" --yes /),
    stagedWait: idx(steps, /--id STAGED-WAIT [^\n]*wait-for-deploy\.cjs "\$PROD_BASE_URL" "\$\{PAYLOAD_SHA::7\}" \d+ --version-override "\$VERSION_ID"$/m),
    smoke: idx(steps, /--id CF-DEPLOY-SMOKE [^\n]*anonymous-smoke\.cjs "\$PROD_BASE_URL" --expect-sha "\$PAYLOAD_SHA" --version-override "\$VERSION_ID" --expect-google$/m), // OPS-LEAN-1 C2; SMOKE-GOOGLE-CONFIG-1: LOGO-P0 blocking
    promote: idx(steps, /id: promote\n[\s\S]*npx wrangler versions deploy "\$VERSION_ID@100%"/),
    wait: idx(steps, /--id POST-PROMOTION-WAIT [^\n]*wait-for-deploy\.cjs "\$PROD_BASE_URL" "\$\{PAYLOAD_SHA::7\}" \d+$/m),
    post: idx(steps, /--id POST-PROMOTION-SMOKE -- node scripts\/smoke\/anonymous-smoke\.cjs "\$PROD_BASE_URL" --expect-sha "\$PAYLOAD_SHA" --expect-google$/m), // OPS-LEAN-1 C2; SMOKE-GOOGLE-CONFIG-1: LOGO-P0 blocking
    rollback: idx(steps, /npx wrangler rollback "\$PREV_ID"/),
    // the log scan runs after EVERY checked-out run (pass or fail) and never before the checkout (RELEASE-1 log-scan fix)
    scan: idx(steps, /- name: Log scan of the captured outputs\n {8}if: always\(\) && steps\.checkout\.outcome == 'success'\n {8}run: node scripts\/ci\/log-scan\.cjs/),
  };
  const order = ['validate', 'pub', 'checkout', 'main', 'checks', 'sha', 'install', 'noenv', 'build', 'assetHeader', 'cache', 'upload', 'prev', 'stage', 'stagedWait', 'smoke', 'promote', 'wait', 'post', 'rollback', 'scan'];
  const missing = order.filter((k) => at[k] < 0);
  assert(missing.length === 0, `steps missing / changed: ${missing.join(', ')}`);
  const broken = order.slice(1).filter((k, i) => at[k] <= at[order[i]]);
  assert(broken.length === 0, `order broken at ${broken.join(', ')} (${order.map((k) => `${k}:${at[k]}`).join(' ')})`);
  assert(at.validate === 0 && at.pub === 1, 'the sha / public-value checks are not the first two steps');
  // no step before the promotion-and-after part is conditional (a skipped gate would let the deploy through)
  const conds = steps.slice(0, at.rollback).filter((s) => /\n {8}if:/.test(s));
  assert(conds.length === 0, `a gate step can be skipped: ${conds.map((s) => (s.match(/- name: ([^\n]*)/) || [])[1]).join(' | ')}`);
  // RELEASE-1 (owner, 2026-12-07): no preview URL for a Worker with a Durable Object — the new version is staged at 0%
  // and the wait / smoke (LOGO-P0 included) reach exactly THAT version on couragelibrary.in through the override header
  const UP = /\n {10}VERSION_ID: \$\{\{ steps\.upload\.outputs\.id \}\}\n/;
  for (const k of ['stage', 'stagedWait', 'smoke']) assert(UP.test(steps[at[k]]), `${k}: VERSION_ID is not the uploaded version (steps.upload.outputs.id)`);
  assert(/\n {10}PREV_ID: \$\{\{ steps\.previous\.outputs\.id \}\}\n/.test(steps[at.stage]), 'the stage does not keep the remembered version at 100%');
  const sm = steps[at.smoke];
  assert(!/--bypass|workers\.dev|DEPLOY_URL/.test(sm), 'the staged smoke does not run anonymously against couragelibrary.in');
  assert(/VERSION_ID: \$\{\{ steps\.upload\.outputs\.id \}\}/.test(steps[at.promote]), 'the promotion does not promote the uploaded (and smoked) version');
  assert(!/wait-for-deploy\.cjs|prod_smoke|repository_dispatch/.test(wf.replace(/#[^\n]*/g, '')) && !job(wf, 'deploy-smoke') && !job(wf, 'prod-smoke'), 'ci-gates waits for production / has a smoke job / a dispatch trigger');
  return 'ci-gates completion on main + dispatch · order → deploy, cf-deploy, least privilege · validate → CI → build → cache → upload → remember → stage 0% → wait (override) → smoke (override) → promote → wait → smoke';
}

/** G-4: the first two steps' own scripts, with GitHub's bash flags */
function checkInputSteps(cf) {
  const steps = stepList(deployJob(cf));
  const sha = runScript(steps[0] || '');
  const pub = runScript(steps[1] || '');
  assert(sha && pub, 'the sha / public-value scripts were not found');
  const NAMES = ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'NEXT_PUBLIC_GOOGLE_CLIENT_ID', 'NEXT_PUBLIC_TURNSTILE_SITE_KEY'];
  const bash = (body, env) => spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', body], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8', timeout: 20000 });
  const out = [];
  const good = 'a'.repeat(40);
  for (const [name, v, want] of [['40-hex', good, 0], ['short', 'abc1234', 1], ['upper', 'A'.repeat(40), 1], ['empty', '', 1], ['injection', `${good}; rm -rf /`, 1], ['41 chars', 'a'.repeat(41), 1]]) {
    const r = bash(sha, { PAYLOAD_SHA: v });
    assert((r.status === 0) === (want === 0), `sha "${name}": exit ${r.status}, want ${want ? 'failure' : 'success'}`);
    out.push(`${name}→${r.status === 0 ? 'ok' : 'refused'}`);
  }
  const vals = Object.fromEntries(NAMES.map((n, i) => [n, `secret-value-${i}-0123456789`]));
  const all = bash(pub, vals);
  assert(all.status === 0 && /PASS/.test(all.stdout), `all five present: exit ${all.status}`);
  for (const n of NAMES) {
    const r = bash(pub, { ...vals, [n]: '' });
    assert(r.status !== 0 && r.stdout.includes(n), `${n} missing: exit ${r.status} (must fail and name it)`);
    assert(!Object.values(vals).some((v) => (r.stdout + r.stderr + all.stdout + all.stderr).includes(v)), `a value was printed (${n})`);
  }
  out.push('each of 5 public values missing → refused, named, no value printed');
  return out.join(' · ');
}

/** G-5: runtime values at upload; outputs into files; masked URL; no Vercel bypass */
function checkRuntimeValues(cf, files) {
  const steps = stepList(deployJob(cf));
  const up = steps[idx(steps, /id: upload\n/)] || '';
  // VERCEL-REMOVE-1 (owner, 2026-12-21): the production marker is APP_ENV; the retired VERCEL_ENV is never set at upload
  assert(!/VERCEL_ENV/.test(up), 'the upload still sets VERCEL_ENV (the app reads APP_ENV)');
  for (const v of ['"VERCEL_GIT_COMMIT_SHA:$PAYLOAD_SHA"', '"APP_ENV:production"', '"NEXT_PUBLIC_GOOGLE_CLIENT_ID:$NEXT_PUBLIC_GOOGLE_CLIENT_ID"', '"NEXT_PUBLIC_TURNSTILE_SITE_KEY:$NEXT_PUBLIC_TURNSTILE_SITE_KEY"']) {
    assert(up.includes(`--var ${v}`), `the upload does not pass --var ${v}`);
  }
  assert(/\n {12}> "\$RUNNER_TEMP\/upload\.log" 2>&1/.test(up), 'the upload output is not captured to a file');
  assert(/printf '%s' "\$id" \| grep -Eq '\^\[0-9a-f\]\{8\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{12\}\$' \|\| \{ echo "FAIL[^\n]*"; exit 1; \}/.test(up), 'the uploaded version id is not validated (uuid) before use');
  const code = cf.replace(/^\s*#[^\n]*$/gm, '');
  for (const cmd of ['populateCache remote', 'versions deploy', 'deployments status --json', 'wrangler rollback']) {
    const lines = code.split('\n').filter((l) => l.includes(cmd));
    assert(lines.length > 0 && lines.every((line) => /> "\$RUNNER_TEMP\/[a-z]+\.(log|json)"/.test(line)), `${cmd}: output not captured into a file`);
  }
  assert(!/workers\.dev|add-mask::\$url|outputs\.url/.test(code), 'a preview URL is back (none exists for a Worker with a Durable Object)');
  assert(!/echo[^\n]*\$\{?NEXT_PUBLIC_|echo[^\n]*\$\{?CLOUDFLARE_/.test(code), 'a public value / Cloudflare secret is echoed');
  for (const [f, text] of Object.entries(files)) assert(!/VERCEL_AUTOMATION_BYPASS_SECRET|x-vercel-protection-bypass/i.test(text.replace(/^\s*#[^\n]*$/gm, '')), `${f} still uses the Vercel bypass`);
  return 'APP_ENV + sha + Google client id + Turnstile site key as --var · version id validated · every wrangler output into a file · no preview URL · no bypass';
}

/** G-6: Vercel retired */
function checkVercelRetired(files, wf) {
  const names = Object.keys(files);
  assert(!names.includes('deploy-smoke.yml') && !names.includes('post-promotion-smoke.yml'), `retired Vercel workflows still present: ${names.filter((n) => /deploy-smoke|post-promotion/.test(n)).join(', ')}`);
  const bad = Object.entries(files).filter(([, t]) => /repository_dispatch:[\s\S]{0,80}vercel\.|vercel\/repository-dispatch|types: \[vercel\./.test(t.replace(/^\s*#[^\n]*$/gm, ''))).map(([f]) => f);
  assert(bad.length === 0, `Vercel dispatch / status action in: ${bad.join(', ')}`);
  assert(!job(wf, 'deploy-smoke') && !job(wf, 'prod-smoke'), 'ci-gates has a deploy-smoke / prod-smoke job');
  return `${names.length} workflows · no Vercel deploy-smoke / post-promotion / dispatch / status action`;
}

function checkSelfTests() {
  const out = [];
  for (const rel of ['scripts/ci/pre-promotion.cjs', 'scripts/ci/change-scope.cjs', 'scripts/ci/log-scan.cjs']) {
    const r = spawnSync(process.execPath, [path.join(ROOT, rel), '--self-test'], { encoding: 'utf8', timeout: 30000 });
    assert(r.status === 0, `${rel} --self-test failed`);
    out.push(path.basename(rel, '.cjs'));
  }
  assert(!fs.existsSync(path.join(ROOT, 'scripts/ci/resolve-deployment.cjs')), 'the old resolve-deployment.cjs (GitHub Deployments lookup — deadlocks) is still there');
  return out.join(' · ');
}

/** G-9: only cloudflare-deploy.yml can change production; nothing posts statuses */
const WF_DIR = path.join(ROOT, '.github/workflows');
const allWorkflows = () => Object.fromEntries(fs.readdirSync(WF_DIR).filter((f) => /\.ya?ml$/.test(f)).map((f) => [f, read(`.github/workflows/${f}`)]));
function checkOnlyDeployer(files) {
  assert(files['cloudflare-deploy.yml'], 'cloudflare-deploy.yml missing');
  const bad = [];
  for (const [f, raw] of Object.entries(files)) {
    const text = raw.replace(/^\s*#[^\n]*$/gm, '');
    if (f !== 'cloudflare-deploy.yml') {
      if (/environment: *['"]?cf-deploy/.test(text)) bad.push(`${f}: environment cf-deploy`);
      if (/CLOUDFLARE_API_TOKEN/.test(text)) bad.push(`${f}: the Cloudflare token`);
      if (/wrangler[^\n]*\b(deploy|versions (upload|deploy)|rollback|secret put)\b|opennextjs-cloudflare (deploy|upload|populateCache)/.test(text)) bad.push(`${f}: a wrangler / OpenNext production command`);
    }
    if (/statuses: *write|checks: *write|\/statuses\b|createCommitStatus|check-runs[^\n]*(-X|--method) *POST/i.test(text)) bad.push(`${f}: writes a commit status / check run`);
  }
  assert(bad.length === 0, bad.join('; '));
  const ciDir = path.join(ROOT, 'scripts/ci');
  const writers = fs.readdirSync(ciDir).filter((f) => /\.c?js$/.test(f)).filter((f) => /createCommitStatus|\/statuses\/|method: *['"]POST['"][^\n]*check-runs|\/check-runs['"`][^\n]*POST/.test(fs.readFileSync(path.join(ciDir, f), 'utf8')));
  assert(writers.length === 0, `scripts/ci posts statuses / check runs: ${writers.join(', ')}`);
  return `${Object.keys(files).length} workflows · cf-deploy, the token and wrangler production commands only in cloudflare-deploy.yml · no status writers`;
}

/** G-10: rollback */
function checkRollback(cf) {
  const steps = stepList(deployJob(cf));
  const iPrev = idx(steps, /id: previous\n/);
  const iStage = idx(steps, /id: stage\n/);
  const iPromote = idx(steps, /id: promote\n/);
  const iRb = idx(steps, /npx wrangler rollback /);
  assert(iPrev >= 0 && iStage > iPrev && iPromote > iStage && iRb > iPromote, `the serving version is not remembered before the stage / promotion, or no rollback after it (${iPrev},${iStage},${iPromote},${iRb})`);
  const prev = steps[iPrev];
  assert(/\.find\(\(x\)=>x\.percentage===100\)/.test(prev) && /grep -Eq '\^\[0-9a-f-\]\{36\}\$' \|\| \{ echo "FAIL[^\n]*; exit 1; \}/.test(prev) && /echo "id=\$prev" >> "\$GITHUB_OUTPUT"/.test(prev), 'the remembered version is not the single 100% version (validated)');
  const rb = steps[iRb];
  assert(/\n {8}if: failure\(\) && steps\.stage\.outcome == 'success'\n/.test(rb), "the rollback does not run exactly on failure() once the version was staged (stage success)");
  assert(/PREV_ID: \$\{\{ steps\.previous\.outputs\.id \}\}/.test(rb) && /npx wrangler rollback "\$PREV_ID" --yes/.test(rb), 'the rollback does not target the remembered version');
  assert(/\n {10}exit 1\n?$/.test(rb.replace(/\n+$/, '\n')) || /\n {10}exit 1$/.test(rb.replace(/\n+$/, '')), 'the rollback step does not keep the job red (exit 1)');
  return 'remembered (single 100% version) before stage + promote · rollback on any failure once staged · to that version · job stays red';
}

/** G-11: the CPU limit in wrangler.jsonc (JSONC: // comments stripped outside strings, then JSON.parse) */
function stripJsonc(t) {
  let out = '';
  let inS = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (inS) {
      out += c;
      if (c === '\\') out += t[++i] ?? '';
      else if (c === '"') inS = false;
    } else if (c === '"') {
      inS = true;
      out += c;
    } else if (c === '/' && t[i + 1] === '/') {
      while (i < t.length && t[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && t[i + 1] === '*') {
      i = t.indexOf('*/', i + 2) + 1;
      if (i === 0) break;
    } else out += c;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}
function checkCpuLimit(wr) {
  let cfg;
  try {
    cfg = JSON.parse(stripJsonc(wr));
  } catch (e) {
    throw new Error(`wrangler.jsonc does not parse: ${e.message}`);
  }
  const ms = cfg.limits && cfg.limits.cpu_ms;
  assert(cfg.name === 'courage-library', `wrangler.jsonc is not the production worker (${cfg.name})`);
  assert(typeof ms === 'number' && Number.isInteger(ms) && ms >= 30000, `limits.cpu_ms is ${JSON.stringify(ms)} — must be a number ≥ 30000 (Workers Paid)`);
  return `limits.cpu_ms ${ms}`;
}

/**
 * G-12 SMOKE-GOOGLE-CONFIG-1 (owner, 2026-12-15): the image check BLOCKS on every deploy again (staged: no promotion;
 * after the promotion: rollback). Inverts CF-IMAGES-HEALTH's advisory mode (2026-12-07): no workflow passes
 * --image-health-advisory, the smoke REFUSES that flag (FAIL + exit 1, before any request), LOGO-P0 runs
 * unconditionally, no warning-only image-health step or scripts/smoke/image-health.cjs comes back, and the endpoint is
 * unchanged (200 { ok: true } / 503 { ok: false }).
 */
function checkImageHealth(cf, flows, smoke, route, scriptExists, runSmoke) {
  const flagged = Object.entries(flows).flatMap(([f, t]) => [...t.replace(/#[^\n]*/g, '').matchAll(/--image-health-advisory/g)].map(() => f));
  assert(flagged.length === 0, `--image-health-advisory is back in a workflow (${flagged.join(', ')}) — the image check must block`);
  const advisory = Object.entries(flows).filter(([, t]) => /image-health\.cjs|- name: Image health of/.test(t.replace(/#[^\n]*/g, ''))).map(([f]) => f);
  assert(advisory.length === 0, `a separate (warning-only) image-health step is back in ${advisory.join(', ')}`);
  assert(!scriptExists, 'scripts/smoke/image-health.cjs is back (the warning-only image check was removed)');
  const steps = stepList(deployJob(cf));
  const smokes = steps.filter((s) => /anonymous-smoke\.cjs/.test(s));
  assert(smokes.length === 2 && smokes.every((s) => !/continue-on-error|\n {8}if:/.test(s)), `both deploy smokes must be plain blocking steps (found ${smokes.length})`);
  assert(/\nif \(process\.argv\.includes\('--image-health-advisory'\)\) \{\n {2}console\.log\('FAIL {2}IMAGE-HEALTH-ADVISORY [^\n]*\n {2}process\.exit\(1\);\n\}\n/.test(smoke), 'anonymous-smoke no longer refuses --image-health-advisory (FAIL + exit 1)');
  assert(!/IMAGE_HEALTH_ADVISORY/.test(smoke), 'anonymous-smoke still has an advisory switch');
  assert(/\n {2}\{\n {4}const img = await get\('\/api\/health\/image'\);\n[^\n]*\n {4}check\('LOGO-P0 GET \/api\/health\/image → 200 \{ ok: true \}[^\n]*img\.status === 200 && imgBody && imgBody\.ok === true && Object\.keys\(imgBody\)\.join\(\) === 'ok'/.test(smoke), 'the smoke does not run the blocking LOGO-P0 check unconditionally');
  assert(/status: ok \? 200 : 503/.test(route) && /cachedImagePipelineWorks\(\)/.test(route) && /NextResponse\.json\(\{ ok \}/.test(route), 'the /api/health/image endpoint changed (it must stay 200 { ok: true } / 503 { ok: false })');
  if (runSmoke) {
    // the real smoke, offline: the old flag ends it at once (exit 1, FAIL line) — before any request is made
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/smoke/anonymous-smoke.cjs'), 'http://127.0.0.1:9', '--image-health-advisory'], { encoding: 'utf8', timeout: 30000 });
    assert(r.status === 1 && /^FAIL {2}IMAGE-HEALTH-ADVISORY /m.test(r.stdout) && !/127\.0\.0\.1/.test(r.stdout + r.stderr), `the smoke with --image-health-advisory: exit ${r.status} (must FAIL + exit 1, URL never printed)`);
  }
  return 'LOGO-P0 blocking in both deploy smokes · flag absent from every workflow and refused by the smoke (exit 1, run offline) · no advisory step / script · endpoint unchanged';
}

/**
 * G-13 RELEASE-1 version override (owner, 2026-12-07): anonymous-smoke and wait-for-deploy send
 * `Cloudflare-Workers-Version-Overrides: courage-library="<id>"` on every request to the site (never to Supabase); the
 * smoke refuses a malformed id and an override without --expect-sha (the sha check proves the override took effect).
 */
function checkVersionOverride(smoke, wait) {
  assert(/\.\.\.\(VERSION_OVERRIDE \? \{ 'Cloudflare-Workers-Version-Overrides': `courage-library="\$\{VERSION_OVERRIDE\}"` \} : \{\}\),/.test(smoke), 'the smoke does not build the override header');
  const viaBase = [...smoke.matchAll(/fetch\(BASE \+ p, \{[^}]*headers: BYPASS_HEADERS/g)].length;
  assert(viaBase === 1 && /checkLegalPages\(BASE, \{ headers: BYPASS_HEADERS[ ,}]/.test(smoke), 'a request to the site goes out without the override header');
  assert(!/sbUrl[^\n]*BYPASS_HEADERS|anonKey[^\n]*BYPASS_HEADERS/.test(smoke), 'the override / bypass header is sent to Supabase');
  assert(/if \(VERSION_OVERRIDE !== null && EXPECT_SHA === null\) \{\n {2}console\.log\('FAIL [^\n]*\n {2}process\.exit\(1\);/.test(smoke), 'the smoke accepts an override without --expect-sha');
  assert(/if \(VERSION_OVERRIDE !== null && !\/\^\[0-9a-f\]\{8\}-[^\n]*\.test\(VERSION_OVERRIDE\)\) \{\n {2}console\.log\('FAIL [^\n]*\n {2}process\.exit\(1\);/.test(smoke), 'the smoke accepts a malformed version id');
  assert(/const headers = OVERRIDE \? \{ 'Cloudflare-Workers-Version-Overrides': `courage-library="\$\{OVERRIDE\}"` \} : \{\};/.test(wait) && /fetch\(`\$\{base\}\/api\/health`, \{ cache: 'no-store', headers \}\)/.test(wait), 'wait-for-deploy does not send the override header');
  // run both scripts offline: argument errors fail closed before any request
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-ovr-'));
  try {
    const w = path.join(tmp, 'wait.cjs');
    fs.writeFileSync(w, wait);
    // CI-LEAN-2: a VALID timeout (60) so only the malformed id can make it fail (the timeout is checked on its own, G-17)
    const bad = spawnSync(process.execPath, [w, 'http://127.0.0.1:9', 'abcdef1', '60', '--version-override', 'not-a-uuid'], { encoding: 'utf8', timeout: 8000 });
    assert(bad.status === 1 && /FAIL {2}--version-override/.test(bad.stdout), `wait-for-deploy with a malformed version id: exit ${bad.status}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return 'override header on every site request (smoke + wait), never to Supabase · malformed id / no --expect-sha refused';
}

/**
 * G-14 RELEASE-1 (owner, 2026-12-07): a failed upload prints the last ≤ 40 lines of wrangler's output through
 * scripts/ci/wrangler-tail.cjs (log-scan secrets + SAFE-NET mask() + Cloudflare masking) — ONLY in the step's failure
 * branch. Run against a planted fake API token, account id, workers.dev host and URL: none may survive, the error text
 * must. `src` is the wrangler-tail source (loaded in-process under its real path, so mutations can be tested).
 */
function loadTail(src) {
  const Module = require('module');
  const filename = path.join(ROOT, 'scripts/ci/wrangler-tail.cjs');
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(src, filename);
  return m.exports;
}
function checkWranglerTail(cf, src) {
  const code = cf.replace(/^\s*#[^\n]*$/gm, '');
  const uses = code.split('\n').filter((l) => /wrangler-tail\.cjs/.test(l));
  assert(uses.length === 1 && /> "\$RUNNER_TEMP\/upload\.log" 2>&1 \|\| \{ echo "FAIL  version upload"; node scripts\/ci\/wrangler-tail\.cjs "\$RUNNER_TEMP\/upload\.log" 40; exit 1; \}$/.test(uses[0]), `the masked wrangler tail is not exactly in the upload failure branch (${uses.length} use(s))`);
  assert(!/(?:^|[\s;{|&(])(cat|tail|head|less|more)\s[^\n]*\$RUNNER_TEMP\/(upload|stage|promote|rollback|status|cache)\.(log|json|err)/m.test(code), 'a raw wrangler output file is printed');
  const T = loadTail(src);
  assert(T.MAX_LINES === 40, `MAX_LINES is ${T.MAX_LINES} (40)`);
  const env = { CLOUDFLARE_ACCOUNT_ID: 'fedcba9876543210fedcba9876543210', CLOUDFLARE_API_TOKEN: 'PLANTEDfakeTOKEN_0123456789abcdefghijKLMN' };
  const log = [
    ...Array.from({ length: 60 }, (_, i) => `noise ${i}`),
    `X [ERROR] A request to the Cloudflare API (/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/workers/scripts/courage-library/versions) failed.`,
    '  Authentication error [code: 10000]',
    `  Authorization: Bearer ${env.CLOUDFLARE_API_TOKEN}`,
    '  https://planted-sub.workers.dev/check and planted-sub.workers.dev',
    '  account 0a1b2c3d4e5f60718293a4b5c6d7e8f9 token QQQQrrrrSSSSttttUUUUvvvv9876',
  ].join('\n');
  const out = T.tail(log, env, 40);
  const text = out.join('\n');
  assert(out.length === 40, `${out.length} lines (≤ 40)`);
  const leaks = [env.CLOUDFLARE_ACCOUNT_ID, env.CLOUDFLARE_API_TOKEN, 'planted-sub', 'workers.dev', '0a1b2c3d4e5f60718293a4b5c6d7e8f9', 'QQQQrrrrSSSSttttUUUUvvvv9876', 'https://'].filter((v) => text.includes(v));
  assert(leaks.length === 0, `planted values not masked: ${leaks.length} (${leaks.map((v) => v.slice(0, 4) + '…').join(', ')})`);
  assert(/Authentication error \[code: 10000\]/.test(text) && /A request to the Cloudflare API/.test(text), 'the error text itself was lost');
  // each layer does its own job (not only "something masked it"): the known account id → [secret]; an unknown 32-hex
  // id → [id]; an unknown token → [token]; a URL → [url]; a workers.dev host → [host]
  assert(text.includes('/accounts/[secret]/'), 'the account id (CLOUDFLARE_ACCOUNT_ID) is not masked as a secret');
  assert(text.includes('account [id] token [token]'), 'an unknown 32-hex id / token-like string is not masked by its own rule');
  assert(text.includes('[url] and [host]'), 'a URL / a workers.dev host is not masked by its own rule');
  // SAFE-NET: a JWT and a Supabase host are masked by mask()
  const sn = T.tail('jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJlLXZhbHVl host abcdefghijkl.supabase.co', {}, 40).join('\n');
  assert(!/eyJhbGci|supabase\.co/.test(sn) && sn.includes('[jwt]'), 'SAFE-NET mask() is not applied');
  // the real script, end to end: exit 0, masked
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-wt-'));
  try {
    const f = path.join(tmp, 'upload.log');
    fs.writeFileSync(f, log);
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/ci/wrangler-tail.cjs'), f, '40'], { encoding: 'utf8', timeout: 20000, env: { PATH: process.env.PATH, ...env } });
    assert(r.status === 0 && !r.stdout.includes(env.CLOUDFLARE_API_TOKEN) && !r.stdout.includes(env.CLOUDFLARE_ACCOUNT_ID) && /Authentication error/.test(r.stdout), `wrangler-tail run: exit ${r.status}, masked ${!r.stdout.includes(env.CLOUDFLARE_API_TOKEN)}`);
    {
      // the CLI path of `src` (also a mutated one) must end with exit 0
      assert(/\n {2}for \(const l of tail\(text, process\.env, n\)\) console\.log\(`  \| \$\{l\}`\);\n {2}process\.exit\(0\);/.test(src), 'the tail does not exit 0');
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return 'only in the upload failure branch · ≤ 40 lines · planted token / account id / workers.dev host / URL masked · error text kept · SAFE-NET applied · exit 0';
}
const WT_REAL = read('scripts/ci/wrangler-tail.cjs');
const WT = WT_REAL;

/**
 * G-15 RELEASE-1 per-request proof (owner, 2026-12-07): every response of the Worker carries x-cl-version = the deploy
 * sha (worker.ts → lib/deploy/version-header.ts; static assets via the deploy-time _headers rule); STAGED-WAIT needs 4
 * consecutive matches 15 s apart (body + header); the staged smoke asserts the header on EVERY request (legal pages
 * included) and the sha at start AND end. `x` = { worker, vh, asset, smoke, legal, wait } sources (mutable for controls).
 */
function loadTs(rel, src) {
  const ts = require(path.join(ROOT, 'node_modules/typescript'));
  const Module = require('module');
  const filename = path.join(ROOT, rel);
  const out = ts.transpileModule(src, { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  const origRes = Module._resolveFilename;
  Module._resolveFilename = function (req, parent, ...rest) {
    if (req === './version') return path.join(ROOT, 'lib/deploy/version.ts');
    return origRes.call(this, req, parent, ...rest);
  };
  const origTs = require.extensions['.ts'];
  require.extensions['.ts'] = (mod, fn) => mod._compile(ts.transpileModule(fs.readFileSync(fn, 'utf8'), { fileName: fn, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, fn);
  try {
    m._compile(out, filename);
  } finally {
    Module._resolveFilename = origRes;
    if (origTs) require.extensions['.ts'] = origTs;
    else delete require.extensions['.ts'];
  }
  return m.exports;
}
function checkVersionProof(cf, x) {
  // the Worker: every fetch response wrapped; the helper sets the header from the deploy sha
  assert(/import \{ withVersionHeader \} from "\.\/lib\/deploy\/version-header";/.test(x.worker) && /\n {2}async fetch\(request: Request, env: Env, ctx: Ctx\): Promise<Response> \{\n {4}return withVersionHeader\(await handler\.fetch\(request, env, ctx\), env\.VERCEL_GIT_COMMIT_SHA\);\n {2}\},/.test(x.worker) && !/fetch: handler\.fetch/.test(x.worker), 'worker.ts does not wrap EVERY fetch response with withVersionHeader(…, env.VERCEL_GIT_COMMIT_SHA)');
  assert(/scheduled\(event[^\n]*\n[\s\S]*handler\.fetch\(req, env, ctx\)/.test(x.worker) && /export \{ DOQueueHandler \} from "\.\/\.open-next\/worker\.js";/.test(x.worker), 'worker.ts lost the cron handler / the DOQueueHandler export');
  const VH = loadTs('lib/deploy/version-header.ts', x.vh);
  const sha = 'abcdef0123456789abcdef0123456789abcdef01';
  const r1 = VH.withVersionHeader(new Response('ok', { status: 302, headers: { location: '/auth/login', 'x-robots-tag': 'noindex' } }), sha);
  assert(VH.VERSION_HEADER === 'x-cl-version' && r1.headers.get('x-cl-version') === 'abcdef0' && r1.status === 302 && r1.headers.get('location') === '/auth/login' && r1.headers.get('x-robots-tag') === 'noindex', `withVersionHeader: ${r1.status} ${r1.headers.get('x-cl-version')}`);
  // static assets: the deploy-time _headers rule, after the build and before the upload (order: G-3)
  assert(/\n {8}run: node scripts\/ci\/asset-version-header\.cjs "\$PAYLOAD_SHA"$/m.test(cf), 'the static assets are not marked with the deploy sha');
  const A = loadTail.call(null, x.asset); // plain CJS loader (same as wrangler-tail)
  assert(A.selfTest() === true && A.rule(sha) === '# RELEASE-1 x-cl-version\n/*\n  x-cl-version: abcdef0\n', 'asset-version-header: wrong _headers rule / self-test fails');
  // STAGED-WAIT: 4 consecutive matches, body + header, 15 s apart, a mismatch resets (CI-LEAN-2: with or without the override)
  assert(/\nconst REQUIRED = 4;/.test(x.wait) && /const match = last === want && hv === want;/.test(x.wait) && /streak = match \? streak \+ 1 : 0;/.test(x.wait) && /if \(streak >= REQUIRED\)/.test(x.wait) && /await sleep\(15000\);/.test(x.wait), 'STAGED-WAIT does not require 4 consecutive matching responses (body + x-cl-version), 15 s apart');
  // the staged smoke: header on EVERY request (get + legal pages), sha at start and end, ≥ 20 responses checked
  assert(/const get = async \(p\) => \{ for \(let i = 1; i <= 3; i\+\+\) \{ try \{ return assertVersion\(p, await fetch\(BASE \+ p, /.test(x.smoke), 'the smoke\'s get() does not check x-cl-version on every response');
  assert(/checkLegalPages\(BASE, \{ headers: BYPASS_HEADERS, onResponse: \(u, r\) => assertVersion\(new URL\(u\)\.pathname, r\) \}\)/.test(x.smoke) && /if \(onResponse\) onResponse\(url, r\);/.test(x.legal), 'the legal-page requests skip the x-cl-version check');
  assert(/const assertVersion = \(p, r\) => \{\n {2}if \(!VERSION_OVERRIDE \|\| !r\) return r;\n {2}versionSeen\.checked\+\+;\n {2}const v = String\(r\.headers\.get\('x-cl-version'\) \|\| ''\)\.toLowerCase\(\);\n {2}if \(v !== EXPECT_SHA/.test(x.smoke), 'assertVersion does not compare x-cl-version with the expected sha (a missing header must fail)');
  assert(/check\('DEPLOY-GATE-1 the staged version still serves this commit at the end \(\/api\/health version\)', String\(b2\.version \|\| ''\)\.toLowerCase\(\) === EXPECT_SHA/.test(x.smoke), 'no sha check at the END of the staged smoke');
  assert(/check\('DEPLOY-GATE-1 every response came from the staged version \(x-cl-version on every request\)', versionSeen\.checked >= 20 && versionSeen\.bad\.length === 0/.test(x.smoke), 'the per-request result is not a check (≥ 20 responses, 0 other / missing)');
  assert(/check\('DEPLOY-GATE-1 the deployment serves exactly this commit \(\/api\/health version\)'/.test(x.smoke), 'no sha check at the START of the smoke');
  return 'worker.ts wraps every response (x-cl-version = deploy sha) · static assets via _headers · wait: 4 consecutive (body + header) · smoke: header on every request incl. legal pages, sha at start + end';
}
/**
 * G-17 CI-LEAN-2 POST-PROMOTION-WAIT: a STAGED-WAIT-equivalent, bounded wait between the promotion and the post-promotion
 * SHA check (see the header). `cf` = cloudflare-deploy.yml, `wait` = scripts/smoke/wait-for-deploy.cjs (both mutable).
 */
function checkPostPromotionWait(cf, wait) {
  const jobsBlock = deployJob(cf);
  const steps = stepList(jobsBlock);
  const promote = idx(steps, /id: promote\n/);
  const waitAt = idx(steps, /--id POST-PROMOTION-WAIT /);
  const post = idx(steps, /--id POST-PROMOTION-SMOKE -- node scripts\/smoke\/anonymous-smoke\.cjs "\$PROD_BASE_URL" --expect-sha "\$PAYLOAD_SHA"/);
  assert(promote > 0 && post > promote, 'no promotion / post-promotion SHA check');
  assert(waitAt > 0, 'no POST-PROMOTION-WAIT step');
  assert(promote < waitAt && waitAt === post - 1, `the wait must sit between the promotion and the SHA check, directly before it (promote ${promote}, wait ${waitAt}, check ${post})`);
  const w = steps[waitAt];
  assert(!/\n {8}(if|continue-on-error|timeout-minutes):/.test(w), 'the wait is conditional / tolerated (continue-on-error)');
  const m = w.match(/\n {8}run: node scripts\/ci\/run-quiet\.cjs --id POST-PROMOTION-WAIT --timeout (\d+) -- node scripts\/smoke\/wait-for-deploy\.cjs "\$PROD_BASE_URL" "\$\{PAYLOAD_SHA::7\}" (\d+)$/m);
  assert(m, 'the wait is not run-quiet --timeout N -- wait-for-deploy.cjs "$PROD_BASE_URL" "${PAYLOAD_SHA::7}" T (the payload sha, a deadline)');
  const [capS, waitS] = [Number(m[1]), Number(m[2])];
  assert(waitS >= 60 && waitS <= 900 && capS > waitS && capS <= waitS + 120, `unbounded / unsound deadline: wait ${waitS} s, run-quiet cap ${capS} s (want 60..900 s, cap just above it)`);
  // the script: the same stable rule as STAGED-WAIT, without the override too; a bounded loop
  assert(/\nconst REQUIRED = 4;/.test(wait) && /const match = last === want && hv === want;/.test(wait) && /streak = match \? streak \+ 1 : 0;/.test(wait) && /if \(streak >= REQUIRED\)/.test(wait) && /await sleep\(15000\);/.test(wait),
    'the wait is not STAGED-WAIT-equivalent (4 consecutive matches, body + x-cl-version, 15 s apart, a mismatch resets)');
  assert(/\n {2}while \(Date\.now\(\) < deadline\) \{/.test(wait) && /\nconst deadline = Date\.now\(\) \+ TIMEOUT_S \* 1000;/.test(wait) && /console\.log\(`timeout: wanted \$\{want\}, last seen \$\{last\}`\);\n {2}process\.exit\(1\);/.test(wait),
    'the wait loop is not bounded by its deadline (or a timeout does not fail)');
  // run it offline: an unbounded / malformed timeout fails at once, before any request (port 9 = discard, never reached)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-ppw-'));
  try {
    const f = path.join(tmp, 'wait.cjs');
    fs.writeFileSync(f, wait);
    for (const t of ['0', '59', '901', '100000', 'Infinity', 'abc', '1.5']) {
      const r = spawnSync(process.execPath, [f, 'http://127.0.0.1:9', 'abcdef1', t], { encoding: 'utf8', timeout: 10000 });
      assert(r.status === 1 && /FAIL {2}timeoutSeconds must be an integer 60\.\.900/.test(r.stdout), `timeout "${t}" accepted (exit ${r.status}) — the wait could be unbounded`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return `promote → wait (4 stable matches, body + header, ≤ ${waitS} s, cap ${capS} s) → SHA check · 7 bad timeouts refused`;
}

/**
 * G-16 CF-STARTUP-CPU (owner, 2026-12-08): wrangler.jsonc minifies the worker; the deploy profiles startup on the runner
 * after the build and BEFORE the upload, warn-only (the script always exits 0, numbers only, never wrangler's output),
 * with no credentials and no `if:` (it runs on every deploy).
 */
function checkStartupBudget(cf, src, wr) {
  const code = wr.replace(/^\s*\/\/[^\n]*$/gm, '');
  assert(/"minify":\s*true\s*,/.test(code), 'wrangler.jsonc does not minify the worker ("minify": true)');
  const steps = cf.split(/\n(?= {6}- )/);
  const at = (re) => steps.findIndex((s) => re.test(s));
  const sb = at(/- name: Startup budget \(CF-STARTUP-CPU — a warning, never blocks\)\n {8}run: node scripts\/ci\/startup-budget\.cjs --budget-ms 500$/);
  const marked = at(/run: node scripts\/ci\/asset-version-header\.cjs/);
  const upload = at(/id: upload\n/);
  assert(sb > 0, 'no startup-budget step (exactly: node scripts/ci/startup-budget.cjs --budget-ms 500)');
  assert(marked >= 0 && upload > 0 && marked < sb && sb < upload, 'the startup budget does not run between the build and the upload');
  assert(!/\n {8}(if|continue-on-error|env):/.test(steps[sb]), 'the startup-budget step is conditional, tolerated by continue-on-error, or given an env (no credentials)');
  assert((cf.match(/startup-budget\.cjs/g) || []).length === 1, 'startup-budget.cjs is used more than once');
  const m = loadTail(src);
  const quiet = console.log;
  let ok;
  const seen = [];
  console.log = (...a) => seen.push(a.join(' '));
  try {
    ok = m.selfTest();
  } finally {
    console.log = quiet;
  }
  assert(ok === true, `startup-budget self-test failed: ${seen.filter((l) => /FAIL/.test(l)).join(' | ').slice(0, 300)}`);
  return '"minify": true · runner profile after the build, before the upload · warn-only, numbers only, no credentials';
}
const SB = { src: read('scripts/ci/startup-budget.cjs') };

/**
 * G-18 STABILITY-1 (owner, 2026-12-14): the worker stays small enough to start under Cloudflare's limit (10021).
 * S1 the route client-reference manifests are factored (adapter patch applied after the install, before the build) and
 * proved identical after the build; S2 the build runs at a short path ($HOME/w) and .open-next comes back; WORKER-SIZE is
 * BLOCKING: a dry-run size check against the fixed cap after the build, before the cache fill and the upload — no if:,
 * no env (no credentials), no continue-on-error. Both scripts' self-tests pass, and a planted module ~2 MiB over the cap
 * makes the real run() exit 1.
 */
function loadAs(rel, src) {
  const Module = require('module');
  const filename = path.join(ROOT, rel);
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(src, filename);
  return m.exports;
}
function checkWorkerSize(cf, wsbSrc, ormSrc) {
  const steps = cf.split(/\n(?= {6}- )/);
  const at = (re) => steps.findIndex((s) => re.test(s));
  const install = at(/run: timeout \d+ npm ci /);
  const apply = at(/\n {8}run: node scripts\/ci\/opennext-route-manifests\.cjs --apply$/m);
  const build = at(/npx opennextjs-cloudflare build/);
  const verify = at(/\n {8}run: node scripts\/ci\/opennext-route-manifests\.cjs --verify$/m);
  const size = at(/- name: Worker size within the cap \(STABILITY-1 WORKER-SIZE — blocks\)\n {8}run: node scripts\/ci\/worker-size-budget\.cjs$/m);
  const ratchet = at(/- name: Worker size per bucket within its pin \(WORKER-SIZE-RATCHET — blocks\)\n {8}run: node scripts\/ci\/worker-size-ratchet\.cjs$/m);
  const cache = at(/npx opennextjs-cloudflare populateCache remote/);
  const upload = at(/id: upload\n/);
  assert(apply > 0 && verify > 0 && size > 0, `missing step(s): ${[['S1 apply', apply], ['S1 verify', verify], ['WORKER-SIZE', size]].filter(([, i]) => i < 0).map(([n]) => n).join(', ')}`);
  assert(install < apply && apply < build && build < verify && verify < size && size < ratchet && ratchet < cache && cache < upload, `order: install ${install} < apply ${apply} < build ${build} < verify ${verify} < size ${size} < ratchet ${ratchet} < cache ${cache} < upload ${upload}`);
  for (const i of [apply, verify, size, ratchet]) assert(!/\n {8}(if|continue-on-error|env):/.test(steps[i]), `a STABILITY-1 step is conditional, tolerated or given an env: ${(steps[i].match(/- name: ([^\n]*)/) || [])[1]}`);
  const code = cf.replace(/^\s*#[^\n]*$/gm, '');
  assert((code.match(/worker-size-budget\.cjs/g) || []).length === 1 && (code.match(/worker-size-ratchet\.cjs/g) || []).length === 1 && (code.match(/opennext-route-manifests\.cjs/g) || []).length === 2, 'a STABILITY-1 / WORKER-SIZE-TRIM script is used more or less than expected');
  const b = steps[build];
  assert(/\n {10}B="\$HOME\/w"\n/.test(b) && /git archive HEAD \| tar -x -C "\$B"/.test(b) && /\( cd "\$B" && timeout \d+ npx opennextjs-cloudflare build \)/.test(b) && /rm -rf \.open-next && cp -a "\$B\/\.open-next" \.open-next/.test(b) && !/rm -rf "\$B"\s*(\n|$)/.test(b.split('built at a short path')[0].split('B="$HOME/w"').pop().split('\n').slice(2).join('\n')) && !/mv "\$B\/\.open-next"/.test(b), 'the build does not run at the short path $HOME/w (S2), .open-next is not copied back, or $HOME/w is deleted/moved (its absolute imports must resolve)');
  const quiet = console.log;
  const seen = [];
  console.log = (...a) => seen.push(a.join(' '));
  let okW;
  let okO;
  let planted;
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'g18-'));
  try {
    const W = loadAs('scripts/ci/worker-size-budget.cjs', wsbSrc);
    const O = loadAs('scripts/ci/opennext-route-manifests.cjs', ormSrc);
    okW = W.selfTest();
    okO = O.selfTest();
    // the real run(): a module the size of the cap + ~2 MiB must fail the step
    const cap = JSON.parse(read('scripts/ci/worker-size-budget.json')).capKiB;
    fs.writeFileSync(path.join(tmp, 'worker.js'), Buffer.alloc((cap + 2048) * 1024));
    planted = W.run ? W.run(['node', 'x', '--dir', tmp]) : 'no run()';
  } finally {
    console.log = quiet;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  assert(okW === true && okO === true, `self-test failed: ${seen.filter((l) => /FAIL/.test(l)).join(' | ').slice(0, 300)}`);
  assert(planted === 1, `a worker ~2 MiB over the cap did not fail WORKER-SIZE (run() returned ${planted})`);
  return 'S1 apply → short-path build (S2) → S1 verify → WORKER-SIZE (blocking) → cache → upload · self-tests OK · planted +2 MiB fails';
}
const WS = { wsb: read('scripts/ci/worker-size-budget.cjs'), orm: read('scripts/ci/opennext-route-manifests.cjs') };

/**
 * G-21 WORKER-SIZE-PREPUSH A2 + A3 (owner, 2026-12-31): the deploy proves that the push-CI worker probe builds with fake
 * public values (NEXT_PUBLIC_*) of production's length (Next inlines them into the route entries, so only then are the
 * probe's sizes the deploy's, ±1 KiB build noise). The step runs after the sha checkout and the install, before the S1
 * apply and the build; no if:, no continue-on-error, no env of its own (no credentials). The script prints PASS / FAIL
 * only (variable names) — never a value, its length or a difference — fails on a different length, a missing value, a
 * public name the probe misses or adds, and a probe value that is not an obvious-fake literal; its self-test passes. The
 * committed worker-probe job carries an obvious-fake literal for every public name the deploy job sets.
 */
function checkProbeUrlLength(cf, src, wf) {
  const steps = stepList(deployJob(cf));
  const at = (re) => steps.findIndex((s) => re.test(s));
  const sha = at(/run: git -c advice\.detachedHead=false checkout --detach "\$PAYLOAD_SHA"/);
  const install = at(/run: timeout \d+ npm ci /);
  const len = at(/- name: Worker-probe public values have production's lengths \(WORKER-SIZE-PREPUSH PROBE-URL-LENGTH — blocks\)\n {8}run: node scripts\/ci\/probe-url-length\.cjs$/m);
  const apply = at(/\n {8}run: node scripts\/ci\/opennext-route-manifests\.cjs --apply$/m);
  const build = at(/npx opennextjs-cloudflare build/);
  assert(len > 0, 'no PROBE-URL-LENGTH step in the deploy job');
  assert(sha >= 0 && install >= 0 && sha < len && install < len && len < apply && len < build, `order: sha ${sha} / install ${install} < probe-url-length ${len} < S1 apply ${apply} < build ${build}`);
  assert(!/\n {8}(if|continue-on-error|env):/.test(steps[len]), 'the PROBE-URL-LENGTH step is conditional, tolerated or given an env');
  const code = cf.replace(/^\s*#[^\n]*$/gm, '');
  assert((code.match(/probe-url-length\.cjs/g) || []).length === 1, 'probe-url-length.cjs is used more than once');
  // static: verdict() interpolates only the gate id, a variable NAME and the joined name messages; run() prints only the verdict line
  const vBody = (src.split('function verdict(')[1] || '').split('\nfunction ')[0];
  const holes = vBody.match(/\$\{[^}]*\}/g) || [];
  const allowed = ['${ID}', '${n}', "${bad.join('; ')}"];
  assert(vBody && holes.every((h) => allowed.includes(h)), `verdict() interpolates more than the gate id and variable names: ${holes.filter((h) => !allowed.includes(h)).join(' ')}`);
  const rBody = (src.split('function run(')[1] || '').split('\nfunction ')[0];
  assert(rBody && (rBody.match(/console\.log\(/g) || []).length === 1 && /console\.log\(v\.line\);/.test(rBody), 'run() prints something other than the verdict line');
  // dynamic: load the script; self-test; run() with production values of the probe's lengths passes, one of another length fails
  const quiet = console.log;
  const seen = [];
  console.log = (...a) => seen.push(a.join(' '));
  let P;
  let ok;
  let runSame;
  let runDiff;
  const keep = {};
  try {
    P = loadAs('scripts/ci/probe-url-length.cjs', src);
    ok = P.selfTest();
    const pe = P.probeEnv(read(WF));
    const names = Object.keys(P.deployEnv(read(CF)));
    for (const n of names) { keep[n] = process.env[n]; process.env[n] = (pe[n] || '').replace(/./g, 'q'); }
    process.env.NEXT_PUBLIC_SITE_URL = pe.NEXT_PUBLIC_SITE_URL || '';
    runSame = P.run();
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY += 'q'; // never the probe value's length
    runDiff = P.run();
  } finally {
    console.log = quiet;
    for (const [n, v] of Object.entries(keep)) if (v === undefined) delete process.env[n]; else process.env[n] = v;
  }
  assert(ok === true, `self-test failed: ${seen.filter((l) => /FAIL/.test(l)).join(' | ').slice(0, 300)}`);
  assert(runSame === 0, `run() with production values of the committed probe's lengths did not PASS (returned ${runSame}): ${seen.filter((l) => /^FAIL/.test(l)).join(' | ').slice(0, 300)}`);
  assert(runDiff === 1 && seen.some((l) => /^FAIL {2}PROBE-URL-LENGTH /.test(l)), `run() with a publishable key of another length did not FAIL (returned ${runDiff})`);
  // the given workflows: every public deploy name has an obvious-fake literal in the worker probe
  const pp = P.probeEnv(wf);
  const dd = P.deployEnv(cf);
  const eq = Object.fromEntries(Object.keys(dd).map((k) => [k, pp[k] || '']));
  const wv = P.verdict(pp, dd, eq);
  assert(Object.keys(dd).length >= 6 && wv.code === 0, `the worker-probe job vs the deploy job: ${wv.line.slice(0, 300)}`);
  // verdicts: lengths, missing value, names, fakes; lines carry no value and no digit
  const U = 'https://cl0000000000.ciblackhole.invalid';
  const prodU = 'https://abcdefghijklmnopqrst.supabase.co';
  const D = { NEXT_PUBLIC_SUPABASE_URL: '${{ secrets.U }}', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '${{ secrets.K }}', NEXT_PUBLIC_SITE_URL: 'https://couragelibrary.in' };
  const Pv = { NEXT_PUBLIC_SUPABASE_URL: U, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'ci-fake-key-0000', NEXT_PUBLIC_SITE_URL: 'https://couragelibrary.in' };
  const L = { NEXT_PUBLIC_SUPABASE_URL: prodU, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_realrealreal1' };
  const v = [
    P.verdict(Pv, D, L),
    P.verdict(Pv, D, { ...L, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_realrealreal12' }),
    P.verdict(Pv, D, { NEXT_PUBLIC_SUPABASE_URL: prodU }),
    P.verdict({ ...Pv, NEXT_PUBLIC_SUPABASE_URL: 'https://ciblackhole.invalid' }, D, L),
    P.verdict({ ...Pv, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_realrealreal1' }, D, L),
    P.verdict({ NEXT_PUBLIC_SUPABASE_URL: U, NEXT_PUBLIC_SITE_URL: 'https://couragelibrary.in' }, D, L),
    P.verdict({ ...Pv, NEXT_PUBLIC_EXTRA: 'ci-fake' }, D, L),
  ];
  assert(v.map((x) => x.code).join('') === '0111111' && /is missing/.test(v[2].line), `verdicts: ${v.map((x) => x.code).join('')} (want 0111111; missing value says "is missing": ${/is missing/.test(v[2].line)})`);
  assert(v.every((x) => !/\d/.test(x.line.replace('PROBE-URL-LENGTH', '')) && ![prodU, U, 'sb_realrealreal1', 'ci-fake-key-0000'].some((s) => x.line.includes(s))), 'a verdict line carries a value or a number');
  return `after checkout + install, before S1 apply / build · no if / env · PASS / FAIL only (names, no value, no length) · ${Object.keys(dd).length} public names, each an obvious-fake literal in the probe · length, missing, name and fake checks fail`;
}
const PUL = { src: read('scripts/ci/probe-url-length.cjs') };

/**
 * G-22 WORKER-SIZE-PREPUSH C (owner, 2026-12-31): prepush/<lane> branches run the worker size check before main moves.
 * .github/workflows/prepush.yml: trigger = push to prepush/** only (no main, dispatch, schedule, workflow_run, PR);
 * exactly three jobs, `scope`, `worker-probe` and `server-checks`, line-for-line copies of ci-gates.yml's (comments, the
 * check name, scope's check_claims_only `if:` and — PREPUSH-SERVER-CHECKS, owner 2027-01-02 — server-checks' `needs:`
 * (scope only: prepush has no offline job) and its failure-only build-log artifact step aside) with the same workflow env;
 * check names prepush-scope / prepush-worker-probe / prepush-server-checks —
 * never a name the deploy waits for (pre-promotion REQUIRED); no secrets.*, no environment, permissions contents: read;
 * no live / DB / dispatch / artifact / deploy command; concurrency group per branch (github.ref_name in it), never
 * shared with ci-gates or the deploy. cloudflare-deploy.yml follows only ci-gates (workflow_run, main) and no workflow
 * follows prepush; ci-gates' push trigger stays main only. scripts/ci/prepush.cjs only ever pushes
 * refs/heads/prepush/<lane>, deletes the branch after a green run, and its self-test passes.
 */
const stripC = (t) => String(t || '').replace(/^\s*#[^\n]*\n/gm, '').replace(/ +#[^\n]*/g, '');
function checkPrepush(pp, wf, cf, flows, helper) {
  assert(pp, 'no .github/workflows/prepush.yml');
  const code = stripC(pp);
  const on = code.slice(code.indexOf('\non:\n'), code.indexOf('\npermissions:'));
  assert(on === "\non:\n  push:\n    branches: ['prepush/**']\n", `prepush trigger is not exactly push to prepush/**: ${JSON.stringify(on).slice(0, 160)}`);
  assert(/\npermissions:\n {2}contents: read\n/.test(code) && !/\n {4}permissions:/.test(code), 'prepush permissions are not exactly contents: read (workflow level, no job override)');
  const jobsAll = code.slice(code.indexOf('\njobs:\n'));
  const ids = [...jobsAll.matchAll(/\n {2}([a-z][a-z0-9-]*):\n/g)].map((m) => m[1]);
  assert(ids.join(',') === 'scope,worker-probe,server-checks', `prepush jobs: ${ids.join(', ')} (want exactly scope, worker-probe, server-checks)`);
  const PP = require('./ci/pre-promotion.cjs');
  const nameOf = (blk) => ((blk.match(/^ {2}[a-z-]+:\n {4}name: ([^\n]+)\n/) || [])[1] || '').trim();
  const ps = job(code, 'scope');
  const pw = job(code, 'worker-probe');
  const psc = job(code, 'server-checks');
  assert(nameOf(ps) === 'prepush-scope' && nameOf(pw) === 'prepush-worker-probe' && nameOf(psc) === 'prepush-server-checks', `check names: ${nameOf(ps) || '(job id)'} / ${nameOf(pw) || '(job id)'} / ${nameOf(psc) || '(job id)'} (want prepush-scope / prepush-worker-probe / prepush-server-checks)`);
  assert(![nameOf(ps), nameOf(pw), nameOf(psc)].some((n) => PP.REQUIRED.includes(n)), 'a prepush check carries a name the deploy waits for');
  const norm = (blk) => stripC(blk).replace(/\n {4}name: [^\n]*/, '').replace(/\n+$/, '\n');
  const cs = norm(job(wf, 'scope')).replace(/\n {4}if: [^\n]*/, '');
  assert(norm(ps) === cs, 'prepush scope is not a copy of ci-gates scope');
  assert(norm(pw) === norm(job(wf, 'worker-probe')), 'prepush worker-probe is not a line-for-line copy of ci-gates worker-probe (the numbers would not be the deploy\'s)');
  // PREPUSH-SERVER-CHECKS (owner 2027-01-02): the same server checks as push CI; only needs (no offline job here) and the
  // failure-only build-log artifact (prepush uploads nothing) differ
  const ciSc = norm(job(wf, 'server-checks')).replace(/\n {4}needs: \[scope, offline\]\n/, '\n    needs: scope\n').replace(/ {6}- name: CI-FLAKE-1 [^\n]*\n(?: {8}[^\n]*\n)+/, '');
  assert(/\n {4}needs: scope\n/.test(psc) && norm(psc) === ciSc, 'prepush server-checks is not a line-for-line copy of ci-gates server-checks (needs: scope and no failure-log artifact aside)');
  const envOf = (t) => (stripC(t).match(/\nenv:\n(?: {2}[^\n]*\n)+/) || [''])[0];
  assert(envOf(pp) && envOf(pp) === envOf(wf), 'prepush workflow env differs from ci-gates');
  assert(!/secrets\./.test(code) && !/\n {4}environment:/.test(code), 'prepush references secrets.* or an environment');
  // PREPUSH-SERVER-CHECKS: server-checks starts the LOCAL build with two scripts/live helpers that touch no database
  // (with-server.cjs runs `next start` on localhost; supabase-blackhole.cjs refuses / hangs Supabase inside it) — only those two
  const banned = [/scripts\/live\/(?!(?:with-server|supabase-blackhole)\.cjs\b)/, /scripts\/db\//, /apply-migration/, /live-queue/, /SERVICE_ROLE|SUPABASE_DB_URL|DATABASE_URL/, /gh workflow run|workflow_dispatch|repository_dispatch|workflow_call/, /upload-artifact/, /wrangler (deploy|versions|rollback|secret)|populateCache/, /\n {2}live-[a-z-]*:\n|check-claims/];
  const hit = banned.filter((re) => re.test(code));
  assert(!hit.length, `prepush runs a live / DB / dispatch / artifact / deploy step: ${hit.map(String).join(' ')}`);
  assert(/\nconcurrency:\n {2}group: prepush-\$\{\{ github\.ref_name \}\}\n/.test(code), 'prepush concurrency group is not per branch (prepush-${{ github.ref_name }})');
  const cfOn = cf.slice(cf.indexOf('\non:\n'), cf.indexOf('\npermissions:'));
  assert(/\n {4}workflows: \[ci-gates\]\n {4}types: \[completed\]\n {4}branches: \[main\]\n/.test(cfOn) && !/prepush/.test(cfOn), 'cloudflare-deploy.yml does not follow ci-gates on main only');
  const followers = Object.entries(flows).filter(([f, t]) => f !== 'prepush.yml' && /workflow_run:[\s\S]*?workflows: \[[^\]]*prepush/.test(stripC(t))).map(([f]) => f);
  assert(!followers.length, `a workflow follows prepush runs: ${followers.join(', ')}`);
  const wfOn = stripC(wf).slice(stripC(wf).indexOf('\non:\n'), stripC(wf).indexOf('\npermissions:'));
  assert(!/prepush/.test(wfOn) && /\n {2}push:\n {4}branches: \[main\]\n/.test(wfOn), 'ci-gates push trigger is not main only (its check names would land on prepush commits)');
  // the helper: only refs/heads/prepush/<lane>, deletes after green, self-test
  const quiet = console.log;
  const seen = [];
  console.log = (...a) => seen.push(a.join(' '));
  let H;
  let ok;
  try { H = loadAs('scripts/ci/prepush.cjs', helper); ok = H.selfTest(); } finally { console.log = quiet; }
  assert(ok === true, `prepush.cjs self-test failed: ${seen.filter((l) => /FAIL/.test(l)).join(' | ').slice(0, 300)}`);
  assert(H.WORKFLOW === 'prepush.yml', 'prepush.cjs waits for another workflow');
  const pushes = [...helper.matchAll(/sh\('git', \[('push'[^\]]*)\]\)/g)].map((m) => m[1]);
  assert(pushes.length === 2 && pushes.includes("'push', '--force', 'origin', refspec(branch)") && pushes.includes("'push', 'origin', '--delete', branch"), `prepush.cjs git pushes: ${pushes.join(' | ')} (want only the refspec push + the branch delete)`);
  let refused = 0;
  for (const b of ['main', 'refs/heads/main', 'prepush/../main', 'HEAD']) { try { H.refspec(b); } catch { refused++; } }
  assert(refused === 4 && H.branchFor('main') === '', 'prepush.cjs can push main');
  const mainBody = (helper.split('function main(')[1] || '').split('\nfunction ')[0];
  assert(/if \(last\.state !== 'success'\) \{[^\n]*kept[^\n]*return 1; \}\n[^\n]*PREPUSH PASS[^\n]*\n {2}return del\(branch\)/.test(mainBody), 'prepush.cjs does not delete the branch after (and only after) a green run');
  return 'push prepush/** only · scope + worker-probe + server-checks = ci-gates copies · prepush-* check names · no secrets / env / live / DB / dispatch · group per branch · deploy follows ci-gates on main only · helper pushes prepush/<lane> only, deletes after green';
}
const PRE = { pp: fs.existsSync(path.join(ROOT, '.github/workflows/prepush.yml')) ? read('.github/workflows/prepush.yml') : '', helper: read('scripts/ci/prepush.cjs') };
const VP = { worker: read('worker.ts'), vh: read('lib/deploy/version-header.ts'), asset: read('scripts/ci/asset-version-header.cjs'), smoke: read('scripts/smoke/anonymous-smoke.cjs'), legal: read('scripts/smoke/_legal-links.cjs'), wait: read('scripts/smoke/wait-for-deploy.cjs') };
const vp = (o) => () => checkVersionProof(o.cf ?? SRC.cf, { ...VP, ...o });

test('G-1 every push to main runs ci-gates (no paths filter)', () => checkTrigger(SRC.wf));
test('G-2 docs-only fast path: scope job; offline + server-checks always report', () => checkScope(SRC.wf));
test('G-3 cloudflare-deploy.yml: ci-gates completion on main (CI-COST-1), order → deploy, cf-deploy, least privilege, validate → CI → build → upload → stage 0% → smoke (override) → promote → smoke', () => checkPipeline(SRC.cf, SRC.wf));
test('G-4 sha + public-value checks (bash): bad sha / a missing value fail first; no value printed', () => checkInputSteps(SRC.cf));
test('G-5 runtime values at upload (--var), version id validated, outputs into files, no preview URL, no Vercel bypass', () => checkRuntimeValues(SRC.cf, allWorkflows()));
test('G-6 Vercel deploy-smoke / post-promotion retired', () => checkVercelRetired(allWorkflows(), SRC.wf));
test('G-7 pre-promotion / change-scope / log-scan self-tests', () => checkSelfTests());
test('G-9 only cloudflare-deploy.yml can change production; nothing posts a status', () => checkOnlyDeployer(allWorkflows()));
test('G-10 rollback to the remembered version after any failure once the version is staged', () => checkRollback(SRC.cf));
test('G-11 wrangler.jsonc: limits.cpu_ms ≥ 30000 (Workers Paid; EXPO HOTFIX)', () => checkCpuLimit(SRC.wr));
const OV = { smoke: read('scripts/smoke/anonymous-smoke.cjs'), wait: read('scripts/smoke/wait-for-deploy.cjs') };
test('G-13 version override: smoke + wait reach the 0% version through the header; fail closed', () => checkVersionOverride(OV.smoke, OV.wait));
test('G-14 a failed upload prints ≤ 40 lines of wrangler output, masked (failure branch only)', () => checkWranglerTail(SRC.cf, WT));
test('G-15 per-request proof: x-cl-version on every response; stable STAGED-WAIT; smoke checks every request + sha at start and end', vp({}));
const IH = { smoke: read('scripts/smoke/anonymous-smoke.cjs'), route: read('app/api/health/image/route.ts'), scriptExists: fs.existsSync(path.join(ROOT, 'scripts/smoke/image-health.cjs')) };
const ih = (o = {}) => () => checkImageHealth(o.cf ?? SRC.cf, o.flows ?? allWorkflows(), o.smoke ?? IH.smoke, o.route ?? IH.route, o.scriptExists ?? IH.scriptExists, o.run ?? false);
test('G-12 SMOKE-GOOGLE-CONFIG-1: the image check blocks in both deploy smokes; advisory flag refused, advisory steps gone; endpoint unchanged', ih({ run: true }));
test('G-16 CF-STARTUP-CPU: minified worker; startup budget before the upload, warn-only, numbers only', () => checkStartupBudget(SRC.cf, SB.src, SRC.wr));
const PPW = { wait: read('scripts/smoke/wait-for-deploy.cjs') };
test('G-17 CI-LEAN-2: a STAGED-WAIT-equivalent, bounded POST-PROMOTION-WAIT right before the post-promotion SHA check', () => checkPostPromotionWait(SRC.cf, PPW.wait));

const APP_DIRS = ['app', 'components', 'config', 'lib', 'services', 'actions'];
const appSources = () => {
  const out = { 'middleware.ts': read('middleware.ts'), 'worker.ts': read('worker.ts') };
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(r);
      else if (/\.(tsx?|jsx?|mjs|cjs)$/.test(e.name)) out[r] = read(r);
    }
  };
  for (const d of APP_DIRS) if (fs.existsSync(path.join(ROOT, d))) walk(d);
  return out;
};
/** G-19: the app reads APP_ENV only; VERCEL_ENV is gone from app code (comments included) */
function checkAppEnv(src) {
  const bad = Object.entries(src).filter(([, t]) => /\bVERCEL_ENV\b/.test(t)).map(([f]) => f);
  assert(bad.length === 0, `VERCEL_ENV still in app code: ${bad.join(', ')}`);
  const pay = src['config/payments.ts'] || '';
  assert(/if \(mode === "live" && env\.APP_ENV !== "production"\) return \{ open: false, reason: "LIVE_KEY_OUTSIDE_PRODUCTION" \};/.test(pay), 'config/payments.ts: the live-key guard does not read APP_ENV');
  return `${Object.keys(src).length} app files: no VERCEL_ENV; live-key guard on APP_ENV`;
}
const AE = appSources();

/** G-20 helpers: evaluate a guard condition with a given process.env (no other globals) */
const evalCond = (cond, env) => new Function('process', `"use strict"; return (${cond});`)({ env: { ...env } });
const ENV_UNSET = [{}, { APP_ENV: '' }, { APP_ENV: 'Production' }, { APP_ENV: 'preview' }, { EXAM_UX_FIXTURE: '0' }, { APP_ENV: 'production', EXAM_UX_FIXTURE: '1' }, { APP_ENV: 'production' }];
const loadTsModule = (rel, src) => {
  const ts = require('typescript');
  const Module = require('module');
  const filename = path.join(ROOT, rel);
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(ts.transpileModule(src, { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, filename);
  return m.exports;
};
const fixtureSources = () => {
  const out = {};
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(r);
      else if (/^(page|actions)\.fixture\.tsx?$/.test(e.name)) out[r] = read(r);
    }
  };
  walk('app');
  return out;
};
const FS0 = { fixtures: fixtureSources(), next: read('next.config.ts'), payments: read('config/payments.ts'), smoke: read('scripts/smoke/anonymous-smoke.cjs') };
/** G-20: with APP_ENV missing (a production build without the --var) nothing opens */
function checkFailClosed(cf, wr, x) {
  const pages = Object.keys(x.fixtures).filter((f) => f.endsWith('/page.fixture.tsx'));
  assert(pages.length >= 21, `only ${pages.length} fixture pages found (expected ≥ 21)`);
  for (const f of pages) {
    const m = x.fixtures[f].replace(/\r\n/g, '\n').match(/\nexport default (?:async )?function \w*\([^\n]*\) \{\n {2}if \(([^\n]+)\) notFound\(\);\n/);
    assert(m, `${f}: the default export does not start with "if (…) notFound();"`);
    for (const env of ENV_UNSET) assert(evalCond(m[1], env) === true, `${f}: opens with ${JSON.stringify(env)} (must 404)`);
    assert(evalCond(m[1], { EXAM_UX_FIXTURE: '1' }) === false, `${f}: never opens, even in a local fixture build`);
  }
  for (const f of Object.keys(x.fixtures).filter((k) => /\/actions\.fixture\.ts$/.test(k))) {
    const m = x.fixtures[f].match(/\nconst off = \(\) => ([^\n;]+);\n/);
    assert(m, `${f}: no off() guard`);
    for (const env of ENV_UNSET) assert(evalCond(m[1], env) === true, `${f}: a fixture action runs with ${JSON.stringify(env)}`);
  }
  const pe = x.next.match(/\n {2}pageExtensions: (\[[^\n]*\]),\n/);
  assert(pe, 'next.config.ts: pageExtensions not found');
  for (const env of ENV_UNSET.filter((e) => e.EXAM_UX_FIXTURE !== '1')) {
    const ext = evalCond(pe[1], env);
    assert(Array.isArray(ext) && !ext.some((e) => /fixture/.test(e)), `next.config.ts: a fixture route is built with ${JSON.stringify(env)}`);
  }
  assert(!/EXAM_UX_FIXTURE/.test(cf), 'the production deploy mentions EXAM_UX_FIXTURE (a fixture build could ship)');
  const vars = (wr.match(/\n {2}"vars": \{[\s\S]*?\n {2}\}/) || [''])[0];
  assert(!/EXAM_UX_FIXTURE|APP_ENV/.test(vars), 'wrangler.jsonc vars set EXAM_UX_FIXTURE / APP_ENV (only the production deploy sets APP_ENV)');
  const C = loadTsModule('config/payments.ts', x.payments);
  const base = { PAYMENTS_ENABLED: 'true', PRO_ENABLED: 'true', RAZORPAY_KEY_ID: 'rzp_live_ABCdef123456', RAZORPAY_KEY_SECRET: 's', RAZORPAY_WEBHOOK_SECRET: 'w', RAZORPAY_LIVE_APPROVED: 'true' };
  for (const env of [{}, { APP_ENV: '' }, { APP_ENV: 'Production' }, { APP_ENV: 'preview' }, { APP_ENV: 'production ' }]) {
    const st = C.checkoutState({ ...base, ...env }, true);
    assert(st.open === false && st.reason === 'LIVE_KEY_OUTSIDE_PRODUCTION', `an approved live key opens checkout with ${JSON.stringify(env)}: ${JSON.stringify(st)}`);
  }
  assert(C.checkoutState({ ...base, APP_ENV: 'production' }, true).open === true, 'sanity: production + approved live key must open');
  const fx404 = [...x.smoke.matchAll(/check\('anon \/dev\/[a-z-]+-fixture → 404[^']*', [a-z]+\.status === 404 && /g)];
  assert(fx404.length >= 1, 'the anonymous smoke no longer asserts a fixture page 404');
  for (const id of ['CF-DEPLOY-SMOKE', 'POST-PROMOTION-SMOKE']) assert(new RegExp(`--id ${id}[^\\n]*node scripts/smoke/anonymous-smoke\\.cjs "\\$PROD_BASE_URL"`).test(cf), `${id} does not run the anonymous smoke on production`);
  return `${pages.length} fixture pages + actions 404 with APP_ENV unset; no fixture route without EXAM_UX_FIXTURE=1; live key refused ×5; smoke ${fx404.length} fixture 404s`;
}
test('G-20 VERCEL-REMOVE-1: fail closed with APP_ENV missing (fixtures 404, live key refused, prod smoke 404)', () => checkFailClosed(SRC.cf, SRC.wr, FS0));
test('G-19 VERCEL-REMOVE-1: app code reads APP_ENV, never VERCEL_ENV', () => checkAppEnv(AE));

test('G-18 STABILITY-1: route manifests factored + verified, short-path build, WORKER-SIZE blocks before the cache / upload', () => checkWorkerSize(SRC.cf, WS.wsb, WS.orm));
test('G-22 WORKER-SIZE-PREPUSH: prepush/** runs only scope + worker-probe + server-checks (copies), no secrets / live / DB / dispatch, never deploys', () => checkPrepush(PRE.pp, SRC.wf, SRC.cf, allWorkflows(), PRE.helper));
test('G-21 WORKER-SIZE-PREPUSH: the deploy proves every worker-probe public value has the production value\'s length (PASS / FAIL only)', () => checkProbeUrlLength(SRC.cf, PUL.src, SRC.wf));
test('G-8 negative controls: each broken variant is caught', () => {
  const mut = (s, a, b) => {
    if (!s.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 80)}`);
    return s.split(a).join(b);
  };
  const W = SRC.wf;
  const C = SRC.cf;
  const F = allWorkflows();
  const cp = (c) => () => checkPipeline(c, W);
  const muts = [
    ['paths filter back', () => checkTrigger(mut(W, '  push:\n    branches: [main]\n', "  push:\n    branches: [main]\n    paths:\n      - '!docs/**'\n"))],
    ['offline skipped as a job on docs-only', () => checkScope(mut(W, '  offline:\n    needs: scope\n', "  offline:\n    needs: scope\n    if: needs.scope.outputs.code == 'true'\n"))],
    ['server build not gated', () => checkScope(mut(W, "      - name: Production build (summary only)\n        if: needs.scope.outputs.code == 'true'\n", '      - name: Production build (summary only)\n'))],
    // G-3
    ['deploy on any branch', cp(mut(C, '    types: [completed]\n    branches: [main]\n', '    types: [completed]\n'))],
    ['a push trigger back next to workflow_run', cp(mut(C, '  workflow_dispatch:\n', '  push:\n    branches: [main]\n  workflow_dispatch:\n'))],
    ['completion of another workflow', cp(mut(C, '    workflows: [ci-gates]\n', '    workflows: [ci-gates, cloudflare-deploy]\n'))],
    ['one shared queue for every completion (a nightly would replace a pending deploy)', cp(mut(C, "  group: ${{ (github.event_name == 'workflow_dispatch' || (github.event.workflow_run.event == 'push' && github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.head_branch == 'main' && github.event.workflow_run.head_repository.full_name == github.repository)) && 'cloudflare-deploy' || format('cloudflare-deploy-ignored-{0}', github.run_id) }}\n", '  group: cloudflare-deploy\n'))],
    ['deploy without the order decision', cp(mut(C, "    needs: [order]\n    if: needs.order.outputs.deploy == 'true' && (", "    needs: [order]\n    if: (")) ],
    ['deploy job without its own origin check', cp(C.replace(/(\n {4}if: needs\.order\.outputs\.deploy == 'true') && \([^\n]*\n/, "$1\n"))],
    ['deploy the main tip instead of the CI commit', cp(mut(C, 'PAYLOAD_SHA: ${{ inputs.sha || github.event.workflow_run.head_sha }}', 'PAYLOAD_SHA: ${{ inputs.sha || github.sha }}'))],
    ['an extra pull_request trigger', cp(mut(C, '  workflow_dispatch:\n', '  pull_request:\n  workflow_dispatch:\n'))],
    ['cancel-in-progress true', cp(mut(C, 'cancel-in-progress: false', 'cancel-in-progress: true'))],
    ['no environment cf-deploy', cp(mut(C, '    environment: cf-deploy\n', ''))],
    ['permissions widened', cp(mut(C, '      contents: read\n      actions: read\n', '      contents: write\n      actions: read\n'))],
    ['a third job', cp(C + '  other:\n    runs-on: ubuntu-24.04\n')],
    ['continue-on-error on the staged smoke', cp(mut(C, '      - name: Anonymous smoke of the staged version, before promotion (summary only)\n', '      - name: Anonymous smoke of the staged version, before promotion (summary only)\n        continue-on-error: true\n'))],
    ['sha interpolated into a script', cp(mut(C, 'run: git -c advice.detachedHead=false checkout --detach "$PAYLOAD_SHA"', 'run: git -c advice.detachedHead=false checkout --detach "${{ github.sha }}"'))],
    ['sha only from inputs (a CI completion would deploy nothing)', cp(mut(C, 'PAYLOAD_SHA: ${{ inputs.sha || github.event.workflow_run.head_sha }}', 'PAYLOAD_SHA: ${{ inputs.sha }}'))],
    ['no on-main check', cp(mut(C, 'git merge-base --is-ancestor "$PAYLOAD_SHA" origin/main', 'true'))],
    ['no CI-checks wait', cp(mut(C, '--wait-checks --sha "$PAYLOAD_SHA" --timeout 1500', '--self-test'))],
    ['promotion before the staged smoke', cp(C.replace(/( {6}- name: Anonymous smoke of the staged version[\s\S]*?)( {6}- name: Promote the version to 100%[\s\S]*?)( {6}- name: Wait until couragelibrary)/, '$2$1$3'))],
    ['staged smoke without --expect-sha', cp(mut(C, '"$PROD_BASE_URL" --expect-sha "$PAYLOAD_SHA" --version-override', '"$PROD_BASE_URL" --version-override'))],
    ['staged smoke can be skipped', cp(mut(C, '      - name: Anonymous smoke of the staged version, before promotion (summary only)\n', "      - name: Anonymous smoke of the staged version, before promotion (summary only)\n        if: github.event_name == 'workflow_dispatch'\n"))],
    ['promote another version than the smoked one', cp(mut(C, '          VERSION_ID: ${{ steps.upload.outputs.id }}\n        run: npx wrangler versions deploy "$VERSION_ID@100%"', '          VERSION_ID: ${{ steps.previous.outputs.id }}\n        run: npx wrangler versions deploy "$VERSION_ID@100%"'))],
    // RELEASE-1 staging (owner 2026-12-07)
    ['staged smoke WITHOUT the override header (would smoke the serving version)', cp(mut(C, ' --expect-sha "$PAYLOAD_SHA" --version-override "$VERSION_ID" --expect-google', ' --expect-sha "$PAYLOAD_SHA" --expect-google'))],
    ['staged smoke overrides to another version', cp(mut(C, '          VERSION_ID: ${{ steps.upload.outputs.id }}\n        run: node scripts/ci/run-quiet.cjs --id CF-DEPLOY-SMOKE', '          VERSION_ID: ${{ steps.previous.outputs.id }}\n        run: node scripts/ci/run-quiet.cjs --id CF-DEPLOY-SMOKE'))],
    ['no 0% stage (promote straight away)', cp(C.replace(/ {6}- name: Stage the new version at 0%[\s\S]*?(?= {6}- name: Wait until the staged)/, ''))],
    ['staged with visitor traffic (10%)', cp(mut(C, '"$VERSION_ID@0%"', '"$VERSION_ID@10%"'))],
    ['stage drops the serving version', cp(mut(C, 'npx wrangler versions deploy "$PREV_ID@100%" "$VERSION_ID@0%"', 'npx wrangler versions deploy "$VERSION_ID@0%"'))],
    ['no wait for the staged version', cp(C.replace(/ {6}- name: Wait until the staged version[\s\S]*?(?= {6}- name: Anonymous smoke of the staged)/, ''))],
    ['staged wait without the override', cp(mut(C, '"${PAYLOAD_SHA::7}" 600 --version-override "$VERSION_ID"', '"${PAYLOAD_SHA::7}" 600'))],
    ['the staged smoke on a workers.dev URL', cp(mut(C, 'anonymous-smoke.cjs "$PROD_BASE_URL" --expect-sha "$PAYLOAD_SHA" --version-override', 'anonymous-smoke.cjs "$PROD_BASE_URL" --expect-sha "$PAYLOAD_SHA" --base https://x-courage-library.y.workers.dev --version-override'))],
    ['no post-promotion smoke', cp(mut(C, '--id POST-PROMOTION-SMOKE -- node scripts/smoke/anonymous-smoke.cjs "$PROD_BASE_URL" --expect-sha "$PAYLOAD_SHA"', '--id POST-PROMOTION-SMOKE -- true'))],
    ['wrangler deploy straight to production (no preview)', cp(mut(C, 'npx wrangler versions upload --tag', 'npx wrangler deploy --tag'))],
    ['ci-gates waits for production again', () => checkPipeline(C, W + '\n        run: node scripts/smoke/wait-for-deploy.cjs x\n')],
    // G-4
    ['sha check accepts a short sha', () => checkInputSteps(mut(C, "grep -Eq '^[0-9a-f]{40}$'", "grep -Eq '^[0-9a-f]{7,40}$'"))],
    ['sha check never fails', () => checkInputSteps(mut(C, "grep -Eq '^[0-9a-f]{40}$' || { echo \"FAIL  not a 40-hex sha\"; exit 1; }", "grep -Eq '^[0-9a-f]{40}$' || echo \"FAIL  not a 40-hex sha\""))],
    ['a public value not checked', () => checkInputSteps(mut(C, ' NEXT_PUBLIC_TURNSTILE_SITE_KEY; do', '; do'))],
    ['the public-value check prints the value', () => checkInputSteps(mut(C, '[ -n "${!n}" ] || miss="$miss $n"', 'echo "$n=${!n}"; [ -n "${!n}" ] || miss="$miss $n"'))],
    // G-5
    ['Turnstile site key not passed at runtime', () => checkRuntimeValues(mut(C, ' --var "NEXT_PUBLIC_TURNSTILE_SITE_KEY:$NEXT_PUBLIC_TURNSTILE_SITE_KEY"', ''), F)],
    ['Google client id not passed at runtime', () => checkRuntimeValues(mut(C, '--var "NEXT_PUBLIC_GOOGLE_CLIENT_ID:$NEXT_PUBLIC_GOOGLE_CLIENT_ID" ', ''), F)],
    ['APP_ENV production not set', () => checkRuntimeValues(mut(C, ' --var "APP_ENV:production"', ''), F)],
    ['VERCEL_ENV set at upload again', () => checkRuntimeValues(mut(C, ' --var "APP_ENV:production"', ' --var "APP_ENV:production" --var "VERCEL_ENV:production"'), F)],
    // G-19
    ['a fixture page reads VERCEL_ENV again', () => checkAppEnv({ ...AE, 'app/x/page.fixture.tsx': 'if (process.env.VERCEL_ENV === "production") notFound();' })],
    ['payments guard on VERCEL_ENV', () => checkAppEnv({ ...AE, 'config/payments.ts': mut(AE['config/payments.ts'], 'env.APP_ENV !== "production"', 'env.VERCEL_ENV !== "production"') })],
    // G-20 negative controls: "APP_ENV unset" must never open anything
    ['APP_ENV unset: fixture guard only on production', () => checkFailClosed(C, SRC.wr, { ...FS0, fixtures: { ...FS0.fixtures, 'app/(fixture)/dev/exam-fixture/page.fixture.tsx': mut(FS0.fixtures['app/(fixture)/dev/exam-fixture/page.fixture.tsx'], 'process.env.APP_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1"', 'process.env.APP_ENV === "production"') } })],
    ['APP_ENV unset: fixture guard requires APP_ENV to be set', () => checkFailClosed(C, SRC.wr, { ...FS0, fixtures: { ...FS0.fixtures, 'app/(fixture)/dev/exam-fixture/page.fixture.tsx': mut(FS0.fixtures['app/(fixture)/dev/exam-fixture/page.fixture.tsx'], 'process.env.APP_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1"', '!!process.env.APP_ENV && (process.env.APP_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1")') } })],
    ['APP_ENV unset: fixture guard moved below other work', () => checkFailClosed(C, SRC.wr, { ...FS0, fixtures: { ...FS0.fixtures, 'app/(fixture)/dev/exam-fixture/page.fixture.tsx': FS0.fixtures['app/(fixture)/dev/exam-fixture/page.fixture.tsx'].replace(/(\nexport default [^\n]*\{\n)/, '$1  void 0;\n') } })],
    ['APP_ENV unset: a fixture action runs', () => checkFailClosed(C, SRC.wr, { ...FS0, fixtures: { ...FS0.fixtures, 'app/(image-upload-fixture)/dev/image-upload-fixture/actions.fixture.ts': mut(FS0.fixtures['app/(image-upload-fixture)/dev/image-upload-fixture/actions.fixture.ts'], 'const off = () => process.env.APP_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1";', 'const off = () => process.env.APP_ENV === "production";') } })],
    ['APP_ENV unset: fixture routes built', () => checkFailClosed(C, SRC.wr, { ...FS0, next: mut(FS0.next, 'process.env.EXAM_UX_FIXTURE === "1" ?', 'process.env.APP_ENV !== "production" ?') })],
    ['APP_ENV unset: live key opens', () => checkFailClosed(C, SRC.wr, { ...FS0, payments: mut(FS0.payments, 'env.APP_ENV !== "production"', 'env.APP_ENV !== undefined && env.APP_ENV !== "production"') })],
    ['APP_ENV case-insensitive: live key opens on "Production"', () => checkFailClosed(C, SRC.wr, { ...FS0, payments: mut(FS0.payments, 'env.APP_ENV !== "production"', 'String(env.APP_ENV).toLowerCase() !== "production"') })],
    ['the deploy builds with EXAM_UX_FIXTURE', () => checkFailClosed(C + '\n      EXAM_UX_FIXTURE: "1"\n', SRC.wr, FS0)],
    ['wrangler vars set APP_ENV (every version would be production)', () => checkFailClosed(C, mut(SRC.wr, '  "vars": {\n', '  "vars": {\n    "APP_ENV": "production",\n'), FS0)],
    ['the smoke drops its fixture 404 checks', () => checkFailClosed(C, SRC.wr, { ...FS0, smoke: FS0.smoke.replace(/check\('anon \/dev\/[a-z-]+-fixture → 404/g, "check('anon fixture skipped") })],
    ['post-promotion smoke no longer on production', () => checkFailClosed(mut(C, '--id POST-PROMOTION-SMOKE -- node scripts/smoke/anonymous-smoke.cjs "$PROD_BASE_URL"', '--id POST-PROMOTION-SMOKE -- true "$PROD_BASE_URL"'), SRC.wr, FS0)],
    ['payments guard removed', () => checkAppEnv({ ...AE, 'config/payments.ts': mut(AE['config/payments.ts'], '  if (mode === "live" && env.APP_ENV !== "production") return { open: false, reason: "LIVE_KEY_OUTSIDE_PRODUCTION" };\n', '') })],
    ['upload output printed to the log', () => checkRuntimeValues(mut(C, '            > "$RUNNER_TEMP/upload.log" 2>&1 || { echo "FAIL  version upload"; node scripts/ci/wrangler-tail.cjs "$RUNNER_TEMP/upload.log" 40; exit 1; }', '            || { echo "FAIL  version upload"; exit 1; }'), F)],
    // G-14 (owner 2026-12-07): the masked wrangler tail, on failure only
    ['wrangler tail printed on success too', () => checkWranglerTail(mut(C, '          id=$(grep -oE', '          node scripts/ci/wrangler-tail.cjs "$RUNNER_TEMP/upload.log" 40\n          id=$(grep -oE'), WT)],
    ['the raw upload log printed on failure', () => checkWranglerTail(mut(C, 'node scripts/ci/wrangler-tail.cjs "$RUNNER_TEMP/upload.log" 40; exit 1;', 'tail -40 "$RUNNER_TEMP/upload.log"; exit 1;'), WT)],
    ['no wrangler output on an upload failure', () => checkWranglerTail(mut(C, ' node scripts/ci/wrangler-tail.cjs "$RUNNER_TEMP/upload.log" 40;', ''), WT)],
    ['more than 40 lines', () => checkWranglerTail(mut(C, '"$RUNNER_TEMP/upload.log" 40;', '"$RUNNER_TEMP/upload.log" 400;'), mut(WT, 'const MAX_LINES = 40;', 'const MAX_LINES = 400;'))],
    ['the account id not masked', () => checkWranglerTail(C, mut(mut(WT, "'CLOUDFLARE_ACCOUNT_ID', ", ''), "s = s.replace(/\\b[0-9a-f]{32}\\b/gi, '[id]');", ''))],
    ['the API token not masked', () => checkWranglerTail(C, mut(mut(WT, "'CLOUDFLARE_API_TOKEN', ", ''), "s = s.replace(/[A-Za-z0-9_-]{24,}/g, '[token]');", ''))],
    ['workers.dev host / URLs not masked', () => checkWranglerTail(C, mut(mut(WT, "s = s.replace(/\\bhttps?:\\/\\/\\S+/gi, '[url]');", ''), 'workers\\.dev|', ''))],
    ['SAFE-NET mask() not applied', () => checkWranglerTail(C, mut(WT, '  s = mask(s);\n', ''))],
    ['the tail exits non-zero (would hide the FAIL line order / exit code)', () => checkWranglerTail(C, mut(WT, "  for (const l of tail(text, process.env, n)) console.log(`  | ${l}`);\n  process.exit(0);", "  for (const l of tail(text, process.env, n)) console.log(`  | ${l}`);\n  process.exit(3);"))],
    ['upload version id not validated', () => checkRuntimeValues(mut(C, "          printf '%s' \"$id\" | grep -Eq '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' || { echo \"FAIL  no version id in the upload output\"; exit 1; }\n", ''), F)],
    ['a preview URL back', () => checkRuntimeValues(mut(C, '          echo "id=$id" >> "$GITHUB_OUTPUT"\n', '          echo "id=$id" >> "$GITHUB_OUTPUT"; echo "url=https://x-courage-library.y.workers.dev" >> "$GITHUB_OUTPUT"\n'), F)],
    ['stage output printed', () => checkRuntimeValues(mut(C, ' > "$RUNNER_TEMP/stage.log" 2>&1', ''), F)],
    ['promotion output printed', () => checkRuntimeValues(mut(C, ' > "$RUNNER_TEMP/promote.log" 2>&1', ''), F)],
    ['a value echoed', () => checkRuntimeValues(C + '      - run: echo "$NEXT_PUBLIC_GOOGLE_CLIENT_ID"\n', F)],
    ['the Vercel bypass back in a workflow', () => checkRuntimeValues(C, { ...F, 'ci-gates.yml': W + '\n      VERCEL_AUTOMATION_BYPASS_SECRET: ${{ secrets.VERCEL_AUTOMATION_BYPASS_SECRET }}\n' })],
    // G-6
    ['deploy-smoke.yml back', () => checkVercelRetired({ ...F, 'deploy-smoke.yml': 'on:\n  repository_dispatch:\n    types: [vercel.deployment.ready]\n' }, W)],
    ['a Vercel dispatch trigger elsewhere', () => checkVercelRetired({ ...F, 'extra.yml': 'on:\n  repository_dispatch:\n    types: [vercel.deployment.promoted]\n' }, W)],
    ['a deploy-smoke job back in ci-gates', () => checkVercelRetired(F, W + '\n  deploy-smoke:\n    runs-on: ubuntu-24.04\n')],
    // G-9
    ['ci-gates uses cf-deploy', () => checkOnlyDeployer({ ...F, 'ci-gates.yml': W + '\n    environment: cf-deploy\n' })],
    ['another workflow runs wrangler deploy', () => checkOnlyDeployer({ ...F, 'extra.yml': 'jobs:\n  x:\n    steps:\n      - run: npx wrangler deploy\n' })],
    ['another workflow has the Cloudflare token', () => checkOnlyDeployer({ ...F, 'extra.yml': 'env:\n  CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}\n' })],
    ['a workflow posts a commit status', () => checkOnlyDeployer({ ...F, 'extra.yml': 'jobs:\n  x:\n    steps:\n      - run: gh api repos/x/y/statuses/$SHA -f state=success\n' })],
    ['statuses: write in the deploy', () => checkOnlyDeployer({ ...F, 'cloudflare-deploy.yml': mut(C, '      checks: read\n', '      checks: read\n      statuses: write\n') })],
    // G-3 log-scan fix: the scan must run after every checked-out run, and only then
    ['log scan back to a bare always() (crashes before the checkout)', cp(mut(C, "if: always() && steps.checkout.outcome == 'success'\n        run: node scripts/ci/log-scan.cjs", 'if: always()\n        run: node scripts/ci/log-scan.cjs'))],
    ['log scan only on success (a failed run is never scanned)', cp(mut(C, "if: always() && steps.checkout.outcome == 'success'\n        run: node scripts/ci/log-scan.cjs", "if: success() && steps.checkout.outcome == 'success'\n        run: node scripts/ci/log-scan.cjs"))],
    ['checkout step without its id (the scan condition never holds)', cp(mut(C, ' # v7.0.1 (node24)\n        id: checkout\n', ' # v7.0.1 (node24)\n'))],
    // G-10
    ['no rollback step',() => checkRollback(C.replace(/ {6}- name: Roll production back[\s\S]*?(?= {6}- name: Log scan)/, ''))],
    ['rollback on every failure (also before the stage)', () => checkRollback(mut(C, "if: failure() && steps.stage.outcome == 'success'", 'if: failure()'))],
    ['rollback only after the promotion (a failed staged smoke leaves the 0% version deployed)', () => checkRollback(mut(C, "if: failure() && steps.stage.outcome == 'success'", "if: failure() && steps.promote.outcome == 'success'"))],
    ['version remembered after the stage', () => checkRollback(C.replace(/( {6}- name: Remember the version[\s\S]*?)( {6}- name: Stage the new version[\s\S]*?)( {6}- name: Wait until the staged)/, '$2$1$3'))],
    ['rollback to a fixed / other version', () => checkRollback(mut(C, 'PREV_ID: ${{ steps.previous.outputs.id }}', 'PREV_ID: ${{ steps.upload.outputs.id }}'))],
    ['rollback turns the job green', () => checkRollback(mut(C, '          echo "ROLLED BACK to ${PREV_ID::8} (100%) — ${PAYLOAD_SHA::7} is NOT live"\n          exit 1\n', '          echo "ROLLED BACK to ${PREV_ID::8} (100%) — ${PAYLOAD_SHA::7} is NOT live"\n'))],
    ['previous version remembered after the promotion', () => checkRollback(C.replace(/( {6}- name: Remember the version[\s\S]*?)( {6}- name: Promote the version to 100%[\s\S]*?)( {6}- name: Wait until)/, '$2$1$3'))],
    // G-11
    ['CPU limit missing', () => checkCpuLimit(mut(SRC.wr, '  "limits": { "cpu_ms": 30000 },\n', ''))],
    ['CPU limit below 30000', () => checkCpuLimit(mut(SRC.wr, '"cpu_ms": 30000', '"cpu_ms": 50'))],
    ['CPU limit as a string', () => checkCpuLimit(mut(SRC.wr, '"cpu_ms": 30000', '"cpu_ms": "30000"'))],
    ['CPU limit only in a comment', () => checkCpuLimit(mut(SRC.wr, '  "limits": { "cpu_ms": 30000 },\n', '  // "limits": { "cpu_ms": 30000 },\n'))],
    // G-12 (SMOKE-GOOGLE-CONFIG-1, owner 2026-12-15): the advisory mode must not come back
    ['advisory flag back on the staged smoke', ih({ flows: { ...F, 'cloudflare-deploy.yml': mut(C, '--version-override "$VERSION_ID" --expect-google', '--version-override "$VERSION_ID" --image-health-advisory --expect-google') } })],
    ['advisory flag back on the staged smoke (pipeline view)', cp(mut(C, '--version-override "$VERSION_ID" --expect-google', '--version-override "$VERSION_ID" --image-health-advisory --expect-google'))],
    ['advisory flag back on the post-promotion smoke', ih({ flows: { ...F, 'cloudflare-deploy.yml': mut(C, '"$PROD_BASE_URL" --expect-sha "$PAYLOAD_SHA" --expect-google', '"$PROD_BASE_URL" --expect-sha "$PAYLOAD_SHA" --image-health-advisory --expect-google') } })],
    ['advisory flag back on the post-promotion smoke (pipeline view)', cp(mut(C, '"$PROD_BASE_URL" --expect-sha "$PAYLOAD_SHA" --expect-google', '"$PROD_BASE_URL" --expect-sha "$PAYLOAD_SHA" --image-health-advisory --expect-google'))],
    ['advisory image-health step back (staged)', ih({ flows: { ...F, 'cloudflare-deploy.yml': mut(C, '      - name: Promote the version to 100%\n', '      - name: Image health of the staged version (a warning, never blocks)\n        run: node scripts/smoke/image-health.cjs "$PROD_BASE_URL" staged "$VERSION_ID"\n      - name: Promote the version to 100%\n') } })],
    ['advisory image-health step back (production)', ih({ flows: { ...F, 'cloudflare-deploy.yml': mut(C, '      - name: Roll production back', '      - name: Image health of couragelibrary.in (a warning)\n        run: node scripts/smoke/image-health.cjs "$PROD_BASE_URL" production\n      - name: Roll production back') } })],
    ['image-health.cjs back in the repo', ih({ scriptExists: true })],
    ['the post-promotion smoke made non-blocking', ih({ cf: mut(C, '      - name: Anonymous post-promotion smoke of couragelibrary.in (summary only)\n', '      - name: Anonymous post-promotion smoke of couragelibrary.in (summary only)\n        continue-on-error: true\n') })],
    ['the smoke accepts the advisory flag again', ih({ smoke: mut(IH.smoke, "if (process.argv.includes('--image-health-advisory')) {", "if (false && process.argv.includes('--image-health-advisory')) {") })],
    ['an advisory switch back in the smoke', ih({ smoke: IH.smoke.replace("const EXPECT_GOOGLE =", "const IMAGE_HEALTH_ADVISORY = false;\nconst EXPECT_GOOGLE =") })],
    ['the smoke skips LOGO-P0 conditionally', ih({ smoke: mut(IH.smoke, "  {\n    const img = await get('/api/health/image');", "  if (EXPECT_GOOGLE) {\n    const img = await get('/api/health/image');") })],
    ['the smoke drops LOGO-P0 entirely', ih({ smoke: mut(IH.smoke, "    check('LOGO-P0 GET /api/health/image", "    void ('LOGO-P0 GET /api/health/image") })],
    ['LOGO-P0 accepts { ok: false }', ih({ smoke: mut(IH.smoke, 'imgBody && imgBody.ok === true &&', 'imgBody &&') })],
    ['ANON-SMOKE-LOCAL made advisory', ih({ flows: { ...F, 'ci-gates.yml': mut(W, '-- node scripts/smoke/anonymous-smoke.cjs $B"', '-- node scripts/smoke/anonymous-smoke.cjs $B --image-health-advisory"') } })],
    ['the endpoint weakened (always 200)', ih({ route: mut(IH.route, 'status: ok ? 200 : 503', 'status: 200') })],
    // G-13
    ['the smoke never sends the override header', () => checkVersionOverride(mut(OV.smoke, "  ...(VERSION_OVERRIDE ? { 'Cloudflare-Workers-Version-Overrides': `courage-library=\"${VERSION_OVERRIDE}\"` } : {}),\n", ''), OV.wait)],
    ['the smoke accepts an override without --expect-sha', () => checkVersionOverride(mut(OV.smoke, 'if (VERSION_OVERRIDE !== null && EXPECT_SHA === null) {', 'if (false) {'), OV.wait)],
    ['the smoke accepts any version id', () => checkVersionOverride(mut(OV.smoke, '.test(VERSION_OVERRIDE)) {', '.test(VERSION_OVERRIDE) && false) {'), OV.wait)],
    ['the smoke sends the header to Supabase', () => checkVersionOverride(mut(OV.smoke, "headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` } }).catch(() => null);", "headers: { ...BYPASS_HEADERS, apikey: anonKey, Authorization: `Bearer ${anonKey}` } }).catch(() => null);"), OV.wait)],
    ['wait-for-deploy ignores the override', () => checkVersionOverride(OV.smoke, mut(OV.wait, "{ cache: 'no-store', headers }", "{ cache: 'no-store' }"))],
    ['wait-for-deploy accepts a malformed id', () => checkVersionOverride(OV.smoke, mut(OV.wait, "if (OVERRIDE !== null && !/", "if (false && !/"))],
    // G-16 CF-STARTUP-CPU (owner 2026-12-08)
    ['minify off', () => checkStartupBudget(C, SB.src, mut(SRC.wr, '"minify": true,', '"minify": false,'))],
    ['minify only in a comment', () => checkStartupBudget(C, SB.src, mut(SRC.wr, '  "minify": true,', '  // "minify": true,'))],
    ['no startup-budget step', () => checkStartupBudget(C.replace(/ {6}# CF-STARTUP-CPU \(owner, 2026-12-08\)[\s\S]*?(?= {6}- name: Fill the remote cache)/, ''), SB.src, SRC.wr)],
    ['startup budget after the upload (the upload is already refused)', () => checkStartupBudget(C.replace(/( {6}- name: Startup budget[^\n]*\n[^\n]*\n)([\s\S]*?)( {6}- name: Remember the version)/, '$2$1$3'), SB.src, SRC.wr)],
    ['startup budget with the Cloudflare credentials', () => checkStartupBudget(mut(C, '        run: node scripts/ci/startup-budget.cjs --budget-ms 500', '        env:\n          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}\n        run: node scripts/ci/startup-budget.cjs --budget-ms 500'), SB.src, SRC.wr)],
    ['startup budget blocks the deploy when over budget', () => checkStartupBudget(C, mut(SB.src, '  for (const l of report(r.status, r.out, budgetMs)) console.log(l);\n  return 0;', '  for (const l of report(r.status, r.out, budgetMs)) console.log(l);\n  return parse(r.out).activeMs > budgetMs ? 1 : 0;'), SRC.wr)],
    ['startup budget prints wrangler output', () => checkStartupBudget(C, mut(SB.src, '  for (const l of report(r.status, r.out, budgetMs)) console.log(l);', '  console.log(r.out);\n  for (const l of report(r.status, r.out, budgetMs)) console.log(l);'), SRC.wr)],
    ['a failed startup check passes silently', () => checkStartupBudget(C, mut(SB.src, "  if (status !== 0 || n.activeMs === null) {\n    return [`WARN ", "  if (status !== 0 || n.activeMs === null) {\n    return [];\n    return [`WARN "), SRC.wr)],
    ['no WARN over budget', () => checkStartupBudget(C, mut(SB.src, '  if (n.activeMs > budgetMs) lines.push(', '  if (false) lines.push('), SRC.wr)],
    // G-15 (owner 2026-12-07)
    ['STAGED-WAIT accepts a single match',vp({ wait: mut(VP.wait, 'const REQUIRED = 4;', 'const REQUIRED = 1;') })],
    ['STAGED-WAIT ignores the x-cl-version header', vp({ wait: mut(VP.wait, 'const match = last === want && hv === want;', 'const match = last === want;') })],
    ['STAGED-WAIT does not reset on a mismatch', vp({ wait: mut(VP.wait, 'streak = match ? streak + 1 : 0;', 'streak = match ? streak + 1 : streak;') })],
    ['the smoke skips the per-request header check', vp({ smoke: mut(VP.smoke, 'try { return assertVersion(p, await fetch(BASE + p, { redirect: \'manual\', headers: BYPASS_HEADERS })); }', 'try { return await fetch(BASE + p, { redirect: \'manual\', headers: BYPASS_HEADERS }); }') })],
    ['the smoke accepts a missing header', vp({ smoke: mut(VP.smoke, "  if (!VERSION_OVERRIDE || !r) return r;\n", "  if (!VERSION_OVERRIDE || !r || !r.headers.get('x-cl-version')) return r;\n") })],
    ['legal pages skip the header check', vp({ smoke: mut(VP.smoke, ', onResponse: (u, r) => assertVersion(new URL(u).pathname, r) }', ' }') })],
    ['fetchFull never reports responses', vp({ legal: mut(VP.legal, '      if (onResponse) onResponse(url, r);\n', '') })],
    ['no sha check at the end', vp({ smoke: mut(VP.smoke, "check('DEPLOY-GATE-1 the staged version still serves this commit at the end (/api/health version)'", "void ('DEPLOY-GATE-1 the staged version still serves this commit at the end (/api/health version)'") })],
    ['per-request result never fails', vp({ smoke: mut(VP.smoke, 'versionSeen.checked >= 20 && versionSeen.bad.length === 0', 'versionSeen.checked >= 0') })],
    ['missing header: worker.ts serves handler.fetch unwrapped', vp({ worker: mut(VP.worker, '    return withVersionHeader(await handler.fetch(request, env, ctx), env.VERCEL_GIT_COMMIT_SHA);', '    return handler.fetch(request, env, ctx);') })],
    ['missing header: the helper never sets it', vp({ vh: mut(VP.vh, '  out.headers.set(VERSION_HEADER, deployedVersion(sha));\n', '') })],
    ['static assets not marked', vp({ cf: C.replace(/ {6}- name: Mark the static assets with the deploy sha[^\n]*\n {8}run: [^\n]*\n/, '') })],
    ['assets marked after the upload', cp(C.replace(/( {6}- name: Mark the static assets with the deploy sha[^\n]*\n {8}run: [^\n]*\n)([\s\S]*?)( {6}- name: Remember the version)/, '$2$1$3'))],
    ['a split deployment accepted as the rollback target', () => checkRollback(mut(C, ".find((x)=>x.percentage===100)", '[0]'))],
    // G-17 CI-LEAN-2 POST-PROMOTION-WAIT (owner 2026-12-10)
    ['post-promotion wait removed', () => checkPostPromotionWait(C.replace(/( {6}# CI-LEAN-2 \(run 48332239020\)[\s\S]*?- name: Wait until couragelibrary\.in serves the commit stably[^\n]*\n {8}run: [^\n]*\n)( {6}- name: Anonymous post-promotion smoke[^\n]*\n {8}run: [^\n]*\n)/, '$2'), PPW.wait)],
    ['post-promotion wait placed after the SHA check', () => checkPostPromotionWait(C.replace(/( {6}# CI-LEAN-2 \(run 48332239020\)[\s\S]*?- name: Wait until couragelibrary\.in serves the commit stably[^\n]*\n {8}run: [^\n]*\n)( {6}- name: Anonymous post-promotion smoke[^\n]*\n {8}run: [^\n]*\n)/, '$2$1'), PPW.wait)],
    ['post-promotion wait unbounded (huge deadline, no run-quiet cap)', () => checkPostPromotionWait(mut(C, '--id POST-PROMOTION-WAIT --timeout 660 -- node scripts/smoke/wait-for-deploy.cjs "$PROD_BASE_URL" "${PAYLOAD_SHA::7}" 600', '--id POST-PROMOTION-WAIT -- node scripts/smoke/wait-for-deploy.cjs "$PROD_BASE_URL" "${PAYLOAD_SHA::7}" 100000'), PPW.wait)],
    ['post-promotion wait unbounded (the loop ignores the deadline)', () => checkPostPromotionWait(C, mut(PPW.wait, '  while (Date.now() < deadline) {', '  while (true) {'))],
    ['post-promotion wait unbounded (any timeout accepted)', () => checkPostPromotionWait(C, mut(PPW.wait, "if (!Number.isInteger(TIMEOUT_S) || TIMEOUT_S < 60 || TIMEOUT_S > MAX_WAIT_S) {", 'if (false) {'))],
    ['post-promotion wait accepts a single match (no override → 1)', () => checkPostPromotionWait(C, mut(PPW.wait, 'const REQUIRED = 4;', 'const REQUIRED = OVERRIDE ? 4 : 1;'))],
    ['post-promotion wait ignores x-cl-version (no override)', () => checkPostPromotionWait(C, mut(PPW.wait, 'const match = last === want && hv === want;', 'const match = last === want && (!OVERRIDE || hv === want);'))],
    ['post-promotion wait made skippable', () => checkPostPromotionWait(mut(C, '        run: node scripts/ci/run-quiet.cjs --id POST-PROMOTION-WAIT', "        continue-on-error: true\n        run: node scripts/ci/run-quiet.cjs --id POST-PROMOTION-WAIT"), PPW.wait)],
    // G-18 STABILITY-1 (owner 2026-12-14)
    ['no WORKER-SIZE step', () => checkWorkerSize(C.replace(/ {6}# STABILITY-1 \(owner, 2026-12-14\): WORKER-SIZE[\s\S]*?run: node scripts\/ci\/worker-size-budget\.cjs\n/, ''), WS.wsb, WS.orm)],
    ['WORKER-SIZE after the cache fill', () => checkWorkerSize(C.replace(/( {6}- name: Worker size within the cap[^\n]*\n {8}run: [^\n]*\n)([\s\S]*?- name: Fill the remote cache[\s\S]*?)( {6}- name: Upload a new version)/, '$2$1$3'), WS.wsb, WS.orm)],
    ['WORKER-SIZE tolerated (continue-on-error)', () => checkWorkerSize(mut(C, '        run: node scripts/ci/worker-size-budget.cjs\n', '        continue-on-error: true\n        run: node scripts/ci/worker-size-budget.cjs\n'), WS.wsb, WS.orm)],
    ['WORKER-SIZE with the Cloudflare credentials', () => checkWorkerSize(mut(C, '        run: node scripts/ci/worker-size-budget.cjs\n', '        env:\n          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}\n        run: node scripts/ci/worker-size-budget.cjs\n'), WS.wsb, WS.orm)],
    ['WORKER-SIZE made warn-only (run always exits 0)', () => checkWorkerSize(C, mut(WS.wsb, '  return v.code;\n}', '  return 0;\n}'), WS.orm)],
    ['WORKER-SIZE never fails over the cap', () => checkWorkerSize(C, mut(WS.wsb, '  if (room < 0) return', '  if (false) return'), WS.orm)],
    ['a cap raise without the owner accepted', () => checkWorkerSize(C, mut(WS.wsb, "e.approvedBy !== 'owner'", 'false'), WS.orm)],
    ['S1 patch never applied', () => checkWorkerSize(C.replace(/ {6}- name: Route manifests factored like page manifests \(S1\)[^\n]*\n {8}run: [^\n]*\n/, ''), WS.wsb, WS.orm)],
    ['S1 patch applied after the build', () => checkWorkerSize(C.replace(/( {6}- name: Route manifests factored like page manifests \(S1\)[^\n]*\n {8}run: [^\n]*\n)([\s\S]*?)( {6}- name: Manifests identical after factoring)/, '$2$1$3'), WS.wsb, WS.orm)],
    ['S1 patch accepts any adapter version', () => checkWorkerSize(C, WS.wsb, mut(WS.orm, '  if (version !== ADAPTER_VERSION) return', '  if (false) return'))],
    ['S1 verify removed', () => checkWorkerSize(C.replace(/ {6}- name: Manifests identical after factoring[^\n]*\n {8}run: [^\n]*\n/, ''), WS.wsb, WS.orm)],
    ['S2 build back at the checkout path', () => checkWorkerSize(mut(C, '( cd "$B" && timeout 1200 npx opennextjs-cloudflare build )', '( timeout 1200 npx opennextjs-cloudflare build )'), WS.wsb, WS.orm)],
    ['S2 .open-next not brought back', () => checkWorkerSize(mut(C, 'rm -rf .open-next && cp -a "$B/.open-next" .open-next', 'true'), WS.wsb, WS.orm)],
    ['S2 .open-next moved away (absolute imports break)', () => checkWorkerSize(mut(C, 'cp -a "$B/.open-next" .open-next', 'mv "$B/.open-next" .open-next'), WS.wsb, WS.orm)],
    // WORKER-SIZE-TRIM (owner 2026-12-19): A pin, ratchet, worker-probe
    ['A: any adapter source accepted (SHA-256 pin removed)', () => checkWorkerSize(C, WS.wsb, mut(WS.orm, '  if (h !== pins.pristine) return', '  if (false) return'))],
    ['A: the table built at module init (not lazily)', () => checkWorkerSize(C, WS.wsb, mut(WS.orm, "  if (vm.runInContext('__clS !== undefined', ctx)) return", "  if (false) return"))],
    ['ratchet step removed', () => checkWorkerSize(C.replace(/ {6}- name: Worker size per bucket within its pin[^\n]*\n {8}run: [^\n]*\n/, ''), WS.wsb, WS.orm)],
    ['ratchet tolerated (continue-on-error)', () => checkWorkerSize(mut(C, '        run: node scripts/ci/worker-size-ratchet.cjs\n', '        continue-on-error: true\n        run: node scripts/ci/worker-size-ratchet.cjs\n'), WS.wsb, WS.orm)],
    ['worker-probe: the ratchet does not block', () => checkScope(mut(SRC.wf, 'node scripts/ci/worker-size-ratchet.cjs || fail=1', 'node scripts/ci/worker-size-ratchet.cjs || true'))],
    ['worker-probe: the probe step removed', () => checkScope(SRC.wf.replace(/ {6}- name: WORKER-PROBE — signed-out pages[^\n]*\n {8}if: [^\n]*\n {8}run: [^\n]*\n/, ''))],
    ['worker-probe: a job-level if (a skipped job may count as passed)', () => checkScope(mut(SRC.wf, '  worker-probe:\n    needs: scope\n', "  worker-probe:\n    needs: scope\n    if: github.event_name == 'push'\n"))],
    ['worker-probe: given secrets', () => checkScope(mut(SRC.wf, "      NEXT_PUBLIC_SITE_URL: 'https://couragelibrary.in'\n", "      NEXT_PUBLIC_SITE_URL: 'https://couragelibrary.in'\n      K: ${{ secrets.X }}\n"))],
    ['S2 short-path dir deleted after the build', () => checkWorkerSize(mut(C, 'cp -a "$B/.open-next" .open-next', 'cp -a "$B/.open-next" .open-next && rm -rf "$B"'), WS.wsb, WS.orm)],
    // G-21 WORKER-SIZE-PREPUSH A2 + A3 (owner 2026-12-31)
    ['PROBE-URL-LENGTH step removed', () => checkProbeUrlLength(C.replace(/ {6}- name: Worker-probe public values have production's lengths[^\n]*\n {8}run: [^\n]*\n/, ''), PUL.src, W)],
    ['PROBE-URL-LENGTH after the build', () => checkProbeUrlLength(C.replace(/( {6}- name: Worker-probe public values have production's lengths[^\n]*\n {8}run: [^\n]*\n)([\s\S]*?- name: Build \(OpenNext for Cloudflare\)[\s\S]*?echo "PASS  built at a short path"\n)/, '$2$1'), PUL.src, W)],
    ['PROBE-URL-LENGTH tolerated (continue-on-error)', () => checkProbeUrlLength(mut(C, '        run: node scripts/ci/probe-url-length.cjs\n', '        continue-on-error: true\n        run: node scripts/ci/probe-url-length.cjs\n'), PUL.src, W)],
    ['PROBE-URL-LENGTH prints the production length', () => checkProbeUrlLength(C, mut(PUL.src, 'production value of ${n} differ in length`', 'production value of ${n} differ in length (${prod.length})`'), W)],
    ['PROBE-URL-LENGTH prints the probe value', () => checkProbeUrlLength(C, mut(PUL.src, 'is not an obvious fake`', 'is not an obvious fake (${p})`'), W)],
    ['PROBE-URL-LENGTH passes on a different length', () => checkProbeUrlLength(C, mut(PUL.src, '    if (p.length !== prod.length) bad.push', '    if (false) bad.push'), W)],
    ['PROBE-URL-LENGTH passes with no production value', () => checkProbeUrlLength(C, mut(PUL.src, '    if (!prod) {', '    if (false) {'), W)],
    ['PROBE-URL-LENGTH checks the URL only', () => checkProbeUrlLength(C, mut(PUL.src, '  for (const n of names) {', "  for (const n of names.filter((x) => x === 'NEXT_PUBLIC_SUPABASE_URL')) {"), W)],
    ['PROBE-URL-LENGTH accepts a real-looking probe value', () => checkProbeUrlLength(C, mut(PUL.src, ": !FAKE.test(p)) {", ': false) {'), W)],
    ['PROBE-URL-LENGTH tolerates a name the probe misses', () => checkProbeUrlLength(C, mut(PUL.src, "    if (!p) { bad.push(`the worker-probe job sets no ${n}`); continue; }", '    if (!p) continue;'), W)],
    ['PROBE-URL-LENGTH tolerates an extra probe name', () => checkProbeUrlLength(C, mut(PUL.src, '  for (const n of Object.keys(probe || {})) if', '  for (const n of []) if'), W)],
    ['worker probe drops its publishable key', () => checkProbeUrlLength(C, PUL.src, W.replace(/(\n {2}worker-probe:\n[\s\S]*?)\n {6}NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: [^\n]*/, '$1'))],
    ['worker probe uses a real-looking Google client id', () => checkProbeUrlLength(C, PUL.src, W.replace(/(\n {2}worker-probe:\n[\s\S]*?\n {6}NEXT_PUBLIC_GOOGLE_CLIENT_ID: )([^\n]*)/, (m, a, v) => a + '1'.repeat(v.length - 27) + '.apps.googleusercontent.com'))],
    ['worker probe takes a secret', () => checkProbeUrlLength(C, PUL.src, W.replace(/(\n {2}worker-probe:\n[\s\S]*?\n {6}NEXT_PUBLIC_TURNSTILE_SITE_KEY: )[^\n]*/, '$1${{ secrets.NEXT_PUBLIC_TURNSTILE_SITE_KEY }}'))],
    ['deploy gains a public value the probe lacks', () => checkProbeUrlLength(mut(C, "      NEXT_PUBLIC_SITE_URL: 'https://couragelibrary.in'\n", "      NEXT_PUBLIC_SITE_URL: 'https://couragelibrary.in'\n      NEXT_PUBLIC_NEW_KEY: ${{ secrets.NEXT_PUBLIC_NEW_KEY }}\n"), PUL.src, W)],
    // G-22 WORKER-SIZE-PREPUSH C (owner 2026-12-31)
    ...(() => {
      const P = PRE.pp;
      const F2 = (pp, extra = {}) => ({ ...allWorkflows(), 'prepush.yml': pp, ...extra });
      const pc = (pp, o = {}) => () => checkPrepush(pp, o.wf ?? W, o.cf ?? C, o.flows ?? F2(pp), o.helper ?? PRE.helper);
      return [
        ['prepush: a secret in worker-probe', pc(mut(P, "      NEXT_PUBLIC_SITE_URL: 'https://couragelibrary.in'\n", "      NEXT_PUBLIC_SITE_URL: 'https://couragelibrary.in'\n      X_KEY: ${{ secrets.CLOUDFLARE_API_TOKEN }}\n"))],
        ['prepush: environment cf-deploy', pc(mut(P, '    name: prepush-worker-probe\n', '    name: prepush-worker-probe\n    environment: cf-deploy\n'))],
        ['prepush: trigger also on main', pc(mut(P, "    branches: ['prepush/**']\n", "    branches: [main, 'prepush/**']\n"))],
        ['prepush: a dispatch trigger', pc(mut(P, "on:\n  push:\n", "on:\n  workflow_dispatch:\n  push:\n"))],
        ['prepush: a live job added', pc(P + '\n  live-gates:\n    needs: scope\n    runs-on: ubuntu-24.04\n    steps:\n      - run: node scripts/live/x.cjs\n')],
        ['prepush: a DB script in a step', pc(mut(P, '        run: cd "$HOME/w" && timeout 1200 node scripts/ci/worker-probe.cjs', '        run: node scripts/db/backup.cjs pre-x --resilient'))],
        ['prepush: the ratchet tolerated (drift from ci-gates)', pc(mut(P, 'node scripts/ci/worker-size-ratchet.cjs || fail=1', 'node scripts/ci/worker-size-ratchet.cjs || true'))],
        ['prepush: the probe URL drifts from ci-gates', pc(mut(P, 'NEXT_PUBLIC_SUPABASE_URL: https://cl0000000000.ciblackhole.invalid', 'NEXT_PUBLIC_SUPABASE_URL: https://ciblackhole.invalid'))],
        ['prepush: check name removed (would report as worker-probe)', pc(mut(P, '    name: prepush-worker-probe\n', ''))],
        ['prepush: check name = a deploy-required name', pc(mut(P, '    name: prepush-scope\n', '    name: offline\n'))],
        ['prepush: concurrency group without the branch', pc(mut(P, '  group: prepush-${{ github.ref_name }}\n', '  group: prepush\n'))],
        ['prepush: write permissions', pc(mut(P, '\npermissions:\n  contents: read\n', '\npermissions:\n  contents: write\n'))],
        ['deploy follows prepush runs', pc(P, { cf: mut(C, '    workflows: [ci-gates]\n', '    workflows: [ci-gates, prepush]\n') })],
        ['another workflow follows prepush runs', pc(P, { flows: F2(P, { 'x.yml': 'on:\n  workflow_run:\n    workflows: [prepush]\n    types: [completed]\n' }) })],
        ['ci-gates push also on prepush/**', pc(P, { wf: mut(W, '  push:\n    branches: [main]\n', "  push:\n    branches: [main, 'prepush/**']\n") })],
        ['prepush.cjs can push main', pc(P, { helper: mut(PRE.helper, "  if (!/^prepush\\/[a-z0-9][a-z0-9-]{1,40}$/.test(branch)) throw", '  if (false) throw') })],
        ['prepush.cjs pushes another ref', pc(P, { helper: mut(PRE.helper, "sh('git', ['push', '--force', 'origin', refspec(branch)])", "sh('git', ['push', '--force', 'origin', 'HEAD:refs/heads/main'])") })],
        ['prepush.cjs keeps the branch after green', pc(P, { helper: mut(PRE.helper, '  return del(branch) ? 0 : 1;\n}\n\nfunction selfTest', '  return 0;\n}\n\nfunction selfTest') })],
        ['prepush: server-checks heap lowered (drift from ci-gates)', pc(mut(P, 'NODE_OPTIONS: --stack-trace-limit=100 --max-old-space-size=4096', 'NODE_OPTIONS: --stack-trace-limit=100 --max-old-space-size=3072'))],
        ['prepush: ROUTE-JS-BUDGET dropped from server-checks', pc(mut(P, 'run: node scripts/ci/run-quiet.cjs --id ROUTE-JS-BUDGET --timeout 120 -- node scripts/ci/route-js-budget.cjs', 'run: echo skipped'))],
        ['prepush: a server run dropped from server-checks', pc(mut(P, '          AUTH1_BLACKHOLE=hang $WS --log="$RUNNER_TEMP/server/res-hang.log" -- \\\n            "$Q AUTH1-RESILIENCE-HANG -- node scripts/test_auth1.cjs --resilience=hang" || fail=1\n', ''))],
        ['prepush: server-checks check name = a deploy-required name', pc(mut(P, '    name: prepush-server-checks\n', '    name: server-checks\n'))],
        ['prepush: server-checks check name removed', pc(mut(P, '    name: prepush-server-checks\n', ''))],
        ['prepush: server-checks uploads a build log', pc(mut(P, '      - name: LOGO-P0', '      - uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9\n      - name: LOGO-P0'))],
        ['prepush: a live gate in server-checks', pc(mut(P, 'node scripts/test_auth1.cjs --resilience=hang', 'node scripts/live/test_rls_live.cjs'))],
        ['prepush: server-checks job missing', pc(P.slice(0, P.indexOf('\n  server-checks:\n') + 1))],
        ['prepush.cjs counts a cancelled run as green', pc(P, { helper: mut(PRE.helper, "state: r.conclusion === 'success' ? 'success' : 'failure'", "state: r.conclusion !== 'failure' ? 'success' : 'failure'") })],
      ];
    })(),
    ['PROBE-URL-LENGTH run() logs the env value', () => checkProbeUrlLength(C, mut(PUL.src, '  console.log(v.line);\n  return v.code;', '  console.log(v.line);\n  console.log(process.env.NEXT_PUBLIC_SUPABASE_URL);\n  return v.code;'), W)],
  ];
  const missed = [];
  for (const [name, run] of muts) {
    try {
      run();
      missed.push(name);
    } catch (e) {
      if (/mutation anchor missing/.test(String(e && e.message))) missed.push(`${name} (${e.message})`);
    }
  }
  assert(missed.length === 0, `not caught: ${missed.join('; ')}`);
  return `${muts.length}/${muts.length} broken variants caught`;
});

console.log('DEPLOY-GATE-1 (offline)');
console.log(results.join('\n'));
console.log(`\nDEPLOY-GATE-1: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
