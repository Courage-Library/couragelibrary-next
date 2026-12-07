#!/usr/bin/env node
/**
 * DEPLOY-GATE-1 gate (owner, 2026-11-23; design (i)) — production changes only after CI is green. RELEASE-1 (owner,
 * 2026-12-07): production is Cloudflare Workers; the deploy is .github/workflows/cloudflare-deploy.yml on every push to
 * main; Vercel's deploy-smoke / post-promotion workflows are retired. Offline: reads the workflows and the CI scripts;
 * runs no network request.
 *   G-1 every push to main runs ci-gates (no `paths` filter), so the checks the deploy waits for always report
 *   G-2 docs-only fast path: a `scope` job (scripts/ci/change-scope.cjs, fails safe to "code"); offline / server-checks
 *       keep their names, skip only their heavy steps on docs-only pushes, and still report
 *   G-3 cloudflare-deploy.yml: push to main + manual dispatch (a sha) only · one job `deploy`, environment cf-deploy ·
 *       least privilege (contents / actions / checks read; workflow permissions {}) · no continue-on-error · the sha via
 *       env only (inputs.sha || github.sha) · queued, never cancelled · order: validate sha → public values present →
 *       checkout → on main → CI checks of that sha all success → checkout that sha → install → no .env → build → fill
 *       the cache → upload a version (NOT serving) → smoke its preview URL with --expect-sha → remember the serving
 *       version → promote → wait for the sha on couragelibrary.in → post-promotion smoke → (rollback) → log scan
 *   G-4 the sha and public-value checks, run with GitHub's bash flags: a bad sha / a missing public value fails the job
 *       before anything else; a value is never printed
 *   G-5 runtime values at upload: VERCEL_ENV production + the sha + NEXT_PUBLIC_GOOGLE_CLIENT_ID +
 *       NEXT_PUBLIC_TURNSTILE_SITE_KEY as worker --var; wrangler output into files only; the preview URL masked; the
 *       Vercel bypass secret used by no workflow; the anonymous smoke never with --bypass here
 *   G-6 Vercel retired: no deploy-smoke.yml / post-promotion-smoke.yml, no repository_dispatch vercel.* trigger, no
 *       Vercel status action, ci-gates has no deploy-smoke / prod-smoke job and never waits for production
 *   G-7 pre-promotion / change-scope / log-scan self-tests pass
 *   G-8 negative controls: each broken variant is caught
 *   G-9 only cloudflare-deploy.yml can change production: no other workflow uses environment cf-deploy, the Cloudflare
 *       token, or wrangler deploy / versions upload / versions deploy / rollback; nothing posts a commit status / check run
 *   G-10 rollback: the serving version is remembered BEFORE the promotion; the rollback step runs only after a failure
 *       once the promotion succeeded, targets exactly that version and keeps the job red
 *   G-11 EXPO HOTFIX (owner, 2026-12-07): wrangler.jsonc sets limits.cpu_ms ≥ 30000 (Workers Paid). Without it a deploy
 *       falls back to the default limit — production answered 503 "Worker exceeded CPU time limit" at 50–117 ms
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
  return 'scope job · offline + server-checks report on docs-only pushes';
}

const stepList = (wfText) => {
  const body = wfText.slice(wfText.indexOf('\n    steps:\n') + '\n    steps:\n'.length);
  return body.split(/\n(?= {6}- (?:name|uses):)/).map((s) => s.replace(/^ *#[^\n]*(\n|$)/gm, '')).filter((s) => s.trim());
};
const idx = (steps, re) => steps.findIndex((s) => re.test(s));
const runScript = (s) => {
  const m = s.split(/\n {8}run: \|\n/)[1];
  if (m) return m.split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n');
  return ((s.match(/\n {8}run: ([^\n]*)/) || [])[1] || '').trim();
};

/** G-3: the pipeline's trigger, shape and order */
function checkPipeline(cf, wf) {
  const on = cf.slice(cf.indexOf('\non:\n'), cf.indexOf('\npermissions:'));
  assert(/^\non:\n {2}push:\n {4}branches: \[main\]\n {2}workflow_dispatch:\n {4}inputs:\n {6}sha:\n/.test(on) && !/paths|tags|pull_request|repository_dispatch|schedule|workflow_run/.test(on), `trigger is not push-to-main + manual dispatch (sha) only: ${on.trim().replace(/\n/g, ' ')}`);
  assert(/\npermissions: \{\}\n/.test(cf), 'workflow-level permissions are not {}');
  assert(/\nconcurrency:\n {2}group: cloudflare-deploy\n {2}cancel-in-progress: false\n/.test(cf), 'deploys may run in parallel or cancel each other (concurrency cloudflare-deploy, cancel-in-progress false)');
  const jobsBlock = cf.slice(cf.indexOf('\njobs:\n'));
  const ids = [...jobsBlock.matchAll(/\n {2}([a-z][a-z0-9-]*):\n/g)].map((m) => m[1]);
  assert(ids.length === 1 && ids[0] === 'deploy', `jobs: ${ids.join(', ')} (one job: deploy)`);
  assert(/\n {4}environment: cf-deploy\n/.test(jobsBlock), 'the job does not use the environment cf-deploy (main-only secrets)');
  assert(/\n {4}permissions:\n {6}contents: read\n {6}actions: read\n {6}checks: read\n {4}env:/.test(jobsBlock), 'job permissions are not exactly contents / actions / checks read');
  const code = cf.replace(/^\s*#[^\n]*$/gm, '');
  assert(!/continue-on-error/.test(code), 'continue-on-error: a failed gate would not stop the deploy');
  assert(/\n {6}PAYLOAD_SHA: \$\{\{ inputs\.sha \|\| github\.sha \}\}\n/.test(cf), 'PAYLOAD_SHA is not inputs.sha || github.sha (via env)');
  const noEnvDef = code.replace(/\n {6}PAYLOAD_SHA: [^\n]*/, '');
  assert(!/\$\{\{ *(inputs\.|github\.event|github\.sha|github\.head_ref)/.test(noEnvDef), 'the sha / an event value is interpolated outside its env definition (read it through env)');
  const steps = stepList(jobsBlock);
  const at = {
    validate: idx(steps, /- name: Validate the input \(40-hex sha\)\n {8}run: printf '%s' "\$PAYLOAD_SHA" \| grep -Eq '\^\[0-9a-f\]\{40\}\$' \|\| \{ echo "FAIL[^\n]*"; exit 1; \}/),
    pub: idx(steps, /- name: The public build values are all present/),
    checkout: idx(steps, /uses: actions\/checkout@[0-9a-f]{40}[\s\S]*persist-credentials: false[\s\S]*fetch-depth: 0/),
    main: idx(steps, /git merge-base --is-ancestor "\$PAYLOAD_SHA" origin\/main; then echo "PASS[^\n]*; else echo "FAIL[^\n]*; exit 1; fi/),
    checks: idx(steps, /GITHUB_TOKEN: \$\{\{ github\.token \}\}\n\s+run: node scripts\/ci\/run-quiet\.cjs --id CI-CHECKS --timeout \d+ -- node scripts\/ci\/pre-promotion\.cjs --wait-checks --sha "\$PAYLOAD_SHA" --timeout 1500/),
    sha: idx(steps, /run: git -c advice\.detachedHead=false checkout --detach "\$PAYLOAD_SHA"/),
    install: idx(steps, /run: timeout \d+ npm ci /),
    noenv: idx(steps, /- name: No \.env file in the tree/),
    build: idx(steps, /npx opennextjs-cloudflare build/),
    cache: idx(steps, /npx opennextjs-cloudflare populateCache remote/),
    upload: idx(steps, /id: upload\n[\s\S]*npx wrangler versions upload /),
    smoke: idx(steps, /--id CF-DEPLOY-SMOKE [^\n]*anonymous-smoke\.cjs "\$DEPLOY_URL" --expect-sha "\$PAYLOAD_SHA"$/m),
    prev: idx(steps, /id: previous\n[\s\S]*npx wrangler deployments status --json/),
    promote: idx(steps, /id: promote\n[\s\S]*npx wrangler versions deploy "\$VERSION_ID@100%"/),
    wait: idx(steps, /wait-for-deploy\.cjs "\$PROD_BASE_URL" "\$\{PAYLOAD_SHA::7\}"/),
    post: idx(steps, /--id POST-PROMOTION-SMOKE -- node scripts\/smoke\/anonymous-smoke\.cjs "\$PROD_BASE_URL" --expect-sha "\$PAYLOAD_SHA"/),
    rollback: idx(steps, /npx wrangler rollback "\$PREV_ID"/),
    scan: idx(steps, /- name: Log scan of the captured outputs\n {8}if: always\(\)\n {8}run: node scripts\/ci\/log-scan\.cjs/),
  };
  const order = ['validate', 'pub', 'checkout', 'main', 'checks', 'sha', 'install', 'noenv', 'build', 'cache', 'upload', 'smoke', 'prev', 'promote', 'wait', 'post', 'rollback', 'scan'];
  const missing = order.filter((k) => at[k] < 0);
  assert(missing.length === 0, `steps missing / changed: ${missing.join(', ')}`);
  const broken = order.slice(1).filter((k, i) => at[k] <= at[order[i]]);
  assert(broken.length === 0, `order broken at ${broken.join(', ')} (${order.map((k) => `${k}:${at[k]}`).join(' ')})`);
  assert(at.validate === 0 && at.pub === 1, 'the sha / public-value checks are not the first two steps');
  // no step before the promotion-and-after part is conditional (a skipped gate would let the deploy through)
  const conds = steps.slice(0, at.rollback).filter((s) => /\n {8}if:/.test(s));
  assert(conds.length === 0, `a gate step can be skipped: ${conds.map((s) => (s.match(/- name: ([^\n]*)/) || [])[1]).join(' | ')}`);
  const sm = steps[at.smoke];
  assert(/DEPLOY_URL: \$\{\{ steps\.upload\.outputs\.url \}\}/.test(sm) && !/--bypass/.test(sm), 'the preview smoke does not use the uploaded version\'s URL (anonymously)');
  assert(/VERSION_ID: \$\{\{ steps\.upload\.outputs\.id \}\}/.test(steps[at.promote]), 'the promotion does not promote the uploaded (and smoked) version');
  assert(!/wait-for-deploy\.cjs|prod_smoke|repository_dispatch/.test(wf.replace(/#[^\n]*/g, '')) && !job(wf, 'deploy-smoke') && !job(wf, 'prod-smoke'), 'ci-gates waits for production / has a smoke job / a dispatch trigger');
  return 'push to main + dispatch · one job, cf-deploy, least privilege · validate → CI → build → cache → upload → preview smoke → remember → promote → wait → smoke';
}

/** G-4: the first two steps' own scripts, with GitHub's bash flags */
function checkInputSteps(cf) {
  const steps = stepList(cf.slice(cf.indexOf('\njobs:\n')));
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
  const steps = stepList(cf.slice(cf.indexOf('\njobs:\n')));
  const up = steps[idx(steps, /id: upload\n/)] || '';
  for (const v of ['"VERCEL_GIT_COMMIT_SHA:$PAYLOAD_SHA"', '"VERCEL_ENV:production"', '"NEXT_PUBLIC_GOOGLE_CLIENT_ID:$NEXT_PUBLIC_GOOGLE_CLIENT_ID"', '"NEXT_PUBLIC_TURNSTILE_SITE_KEY:$NEXT_PUBLIC_TURNSTILE_SITE_KEY"']) {
    assert(up.includes(`--var ${v}`), `the upload does not pass --var ${v}`);
  }
  assert(/\n {12}> "\$RUNNER_TEMP\/upload\.log" 2>&1/.test(up) && /echo "::add-mask::\$url"/.test(up), 'the upload output is not captured to a file / the preview URL is not masked');
  const code = cf.replace(/^\s*#[^\n]*$/gm, '');
  for (const cmd of ['populateCache remote', 'versions deploy', 'deployments status --json', 'wrangler rollback']) {
    const line = code.split('\n').find((l) => l.includes(cmd)) || '';
    assert(/> "\$RUNNER_TEMP\/[a-z]+\.(log|json)"/.test(line), `${cmd}: output not captured into a file`);
  }
  assert(!/echo[^\n]*\$\{?NEXT_PUBLIC_|echo[^\n]*\$\{?CLOUDFLARE_/.test(code), 'a public value / Cloudflare secret is echoed');
  for (const [f, text] of Object.entries(files)) assert(!/VERCEL_AUTOMATION_BYPASS_SECRET|x-vercel-protection-bypass/i.test(text.replace(/^\s*#[^\n]*$/gm, '')), `${f} still uses the Vercel bypass`);
  return 'VERCEL_ENV + sha + Google client id + Turnstile site key as --var · outputs into files · preview URL masked · no bypass';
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
  const steps = stepList(cf.slice(cf.indexOf('\njobs:\n')));
  const iPrev = idx(steps, /id: previous\n/);
  const iPromote = idx(steps, /id: promote\n/);
  const iRb = idx(steps, /npx wrangler rollback /);
  assert(iPrev >= 0 && iPromote > iPrev && iRb > iPromote, `the serving version is not remembered before the promotion / no rollback after it (${iPrev},${iPromote},${iRb})`);
  const prev = steps[iPrev];
  assert(/\.find\(\(x\)=>x\.percentage===100\)/.test(prev) && /grep -Eq '\^\[0-9a-f-\]\{36\}\$' \|\| \{ echo "FAIL[^\n]*; exit 1; \}/.test(prev) && /echo "id=\$prev" >> "\$GITHUB_OUTPUT"/.test(prev), 'the remembered version is not the single 100% version (validated)');
  const rb = steps[iRb];
  assert(/\n {8}if: failure\(\) && steps\.promote\.outcome == 'success'\n/.test(rb), "the rollback does not run exactly on failure() after a successful promotion");
  assert(/PREV_ID: \$\{\{ steps\.previous\.outputs\.id \}\}/.test(rb) && /npx wrangler rollback "\$PREV_ID" --yes/.test(rb), 'the rollback does not target the remembered version');
  assert(/\n {10}exit 1\n?$/.test(rb.replace(/\n+$/, '\n')) || /\n {10}exit 1$/.test(rb.replace(/\n+$/, '')), 'the rollback step does not keep the job red (exit 1)');
  return 'remembered (single 100% version) before promote · rollback only after a failed post-promotion step · to that version · job stays red';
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

test('G-1 every push to main runs ci-gates (no paths filter)', () => checkTrigger(SRC.wf));
test('G-2 docs-only fast path: scope job; offline + server-checks always report', () => checkScope(SRC.wf));
test('G-3 cloudflare-deploy.yml: push to main, cf-deploy, least privilege, validate → CI → build → upload → smoke → promote → smoke', () => checkPipeline(SRC.cf, SRC.wf));
test('G-4 sha + public-value checks (bash): bad sha / a missing value fail first; no value printed', () => checkInputSteps(SRC.cf));
test('G-5 runtime values at upload (--var), outputs into files, preview URL masked, no Vercel bypass', () => checkRuntimeValues(SRC.cf, allWorkflows()));
test('G-6 Vercel deploy-smoke / post-promotion retired', () => checkVercelRetired(allWorkflows(), SRC.wf));
test('G-7 pre-promotion / change-scope / log-scan self-tests', () => checkSelfTests());
test('G-9 only cloudflare-deploy.yml can change production; nothing posts a status', () => checkOnlyDeployer(allWorkflows()));
test('G-10 rollback to the remembered version after a failed post-promotion step', () => checkRollback(SRC.cf));
test('G-11 wrangler.jsonc: limits.cpu_ms ≥ 30000 (Workers Paid; EXPO HOTFIX)', () => checkCpuLimit(SRC.wr));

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
    ['deploy on any branch', cp(mut(C, '  push:\n    branches: [main]\n', '  push:\n'))],
    ['an extra pull_request trigger', cp(mut(C, '  workflow_dispatch:\n', '  pull_request:\n  workflow_dispatch:\n'))],
    ['cancel-in-progress true', cp(mut(C, 'cancel-in-progress: false', 'cancel-in-progress: true'))],
    ['no environment cf-deploy', cp(mut(C, '    environment: cf-deploy\n', ''))],
    ['permissions widened', cp(mut(C, '      contents: read\n      actions: read\n', '      contents: write\n      actions: read\n'))],
    ['a second job', cp(C + '  other:\n    runs-on: ubuntu-24.04\n')],
    ['continue-on-error on the preview smoke', cp(mut(C, '      - name: Anonymous smoke of the new version, before promotion (summary only)\n', '      - name: Anonymous smoke of the new version, before promotion (summary only)\n        continue-on-error: true\n'))],
    ['sha interpolated into a script', cp(mut(C, 'run: git -c advice.detachedHead=false checkout --detach "$PAYLOAD_SHA"', 'run: git -c advice.detachedHead=false checkout --detach "${{ github.sha }}"'))],
    ['sha only from inputs (push would deploy nothing)', cp(mut(C, 'PAYLOAD_SHA: ${{ inputs.sha || github.sha }}', 'PAYLOAD_SHA: ${{ inputs.sha }}'))],
    ['no on-main check', cp(mut(C, 'git merge-base --is-ancestor "$PAYLOAD_SHA" origin/main', 'true'))],
    ['no CI-checks wait', cp(mut(C, '--wait-checks --sha "$PAYLOAD_SHA" --timeout 1500', '--self-test'))],
    ['promotion before the preview smoke', cp(C.replace(/( {6}- name: Anonymous smoke of the new version[\s\S]*?)( {6}- name: Remember the version[\s\S]*?)( {6}- name: Promote the version to 100%[\s\S]*?)( {6}- name: Wait until)/, '$3$1$2$4'))],
    ['preview smoke without --expect-sha', cp(mut(C, 'anonymous-smoke.cjs "$DEPLOY_URL" --expect-sha "$PAYLOAD_SHA"', 'anonymous-smoke.cjs "$DEPLOY_URL"'))],
    ['preview smoke can be skipped', cp(mut(C, '      - name: Anonymous smoke of the new version, before promotion (summary only)\n', "      - name: Anonymous smoke of the new version, before promotion (summary only)\n        if: github.event_name == 'workflow_dispatch'\n"))],
    ['promote another version than the smoked one', cp(mut(C, 'VERSION_ID: ${{ steps.upload.outputs.id }}', 'VERSION_ID: ${{ steps.previous.outputs.id }}'))],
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
    ['VERCEL_ENV production not set', () => checkRuntimeValues(mut(C, ' --var "VERCEL_ENV:production"', ''), F)],
    ['upload output printed to the log', () => checkRuntimeValues(mut(C, '            > "$RUNNER_TEMP/upload.log" 2>&1 || { echo "FAIL  version upload"; exit 1; }', '            || { echo "FAIL  version upload"; exit 1; }'), F)],
    ['preview URL not masked', () => checkRuntimeValues(mut(C, '          echo "::add-mask::$url"\n', ''), F)],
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
    // G-10
    ['no rollback step', () => checkRollback(C.replace(/ {6}- name: Roll production back[\s\S]*?(?= {6}- name: Log scan)/, ''))],
    ['rollback on every failure (also before the promotion)', () => checkRollback(mut(C, "if: failure() && steps.promote.outcome == 'success'", 'if: failure()'))],
    ['rollback to a fixed / other version', () => checkRollback(mut(C, 'PREV_ID: ${{ steps.previous.outputs.id }}', 'PREV_ID: ${{ steps.upload.outputs.id }}'))],
    ['rollback turns the job green', () => checkRollback(mut(C, '          echo "ROLLED BACK to ${PREV_ID::8} — ${PAYLOAD_SHA::7} is NOT live"\n          exit 1\n', '          echo "ROLLED BACK to ${PREV_ID::8} — ${PAYLOAD_SHA::7} is NOT live"\n'))],
    ['previous version remembered after the promotion', () => checkRollback(C.replace(/( {6}- name: Remember the version[\s\S]*?)( {6}- name: Promote the version to 100%[\s\S]*?)( {6}- name: Wait until)/, '$2$1$3'))],
    // G-11
    ['CPU limit missing', () => checkCpuLimit(mut(SRC.wr, '  "limits": { "cpu_ms": 30000 },\n', ''))],
    ['CPU limit below 30000', () => checkCpuLimit(mut(SRC.wr, '"cpu_ms": 30000', '"cpu_ms": 50'))],
    ['CPU limit as a string', () => checkCpuLimit(mut(SRC.wr, '"cpu_ms": 30000', '"cpu_ms": "30000"'))],
    ['CPU limit only in a comment', () => checkCpuLimit(mut(SRC.wr, '  "limits": { "cpu_ms": 30000 },\n', '  // "limits": { "cpu_ms": 30000 },\n'))],
    ['a split deployment accepted as the rollback target', () => checkRollback(mut(C, ".find((x)=>x.percentage===100)", '[0]'))],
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
