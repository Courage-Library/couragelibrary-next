#!/usr/bin/env node
/**
 * ROUTE-BUDGET-STABLE-KEY (owner, 2026-12-21) — ONE fixed, PUBLIC, CI-ONLY server-action key for the builds that MEASURE
 * (ci-gates.yml `server-checks`, its prepush.yml copy — PREPUSH-SERVER-CHECKS, owner 2027-01-02 — and the local copy,
 * scripts/ci/server-checks-local.cjs). Never a production value.
 *
 * Why: Next 15.5 salts every server-action id with the build's encryption key (sha1(key + absolute source path + ":" +
 * export)); with NEXT_SERVER_ACTIONS_ENCRYPTION_KEY unset each build draws a random key, so the gzip size of a route's
 * first-load JS moved by ± ~100 B per build with no code change and ROUTE-JS-BUDGET could fail at random. With one fixed
 * key at one fixed path (the runner checkout) the CI build is byte-stable. A build in ANOTHER folder still differs by a
 * few tens of bytes (webpack module / chunk ids and the action ids also hash the absolute path; 21 Dec: max 29 B).
 *
 * The key below is a throwaway TEST value: it decodes to the text "CI-ONLY-NOT-A-SECRET-TEST-KEY-01". It only exists in
 * builds that are never deployed. The production build (cloudflare-deploy.yml) draws its own random key; this gate and
 * the deploy guard (--assert-not-ci-build) prove it never gets this one.
 *
 *   node scripts/ci/ci-server-action-key.cjs                              offline gate (K-1..K-7, negative controls)
 *   node scripts/ci/ci-server-action-key.cjs --assert-ci-build=<.next>    server-checks: the measured build used this key
 *   node scripts/ci/ci-server-action-key.cjs --assert-not-ci-build=<.next> deploy: the production build did NOT
 * The two --assert modes print PASS / FAIL only — never a key.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const KEY_NAME = 'NEXT_SERVER_ACTIONS_ENCRYPTION_KEY';
/** base64("CI-ONLY-NOT-A-SECRET-TEST-KEY-01") — public test value, CI measuring builds only */
const CI_KEY = 'Q0ktT05MWS1OT1QtQS1TRUNSRVQtVEVTVC1LRVktMDE=';
const CI_KEY_TEXT = 'CI-ONLY-NOT-A-SECRET-TEST-KEY-01';
const MEASURING_JOB = 'server-checks';
const SELF = 'scripts/ci/ci-server-action-key.cjs';
const LOCAL = 'scripts/ci/server-checks-local.cjs';
const CI_WF = '.github/workflows/ci-gates.yml';
const DEPLOY_WF = '.github/workflows/cloudflare-deploy.yml';
/** PREPUSH-SERVER-CHECKS (owner 2027-01-02): prepush/<lane> runs a copy of the server-checks job (never deployed) */
const PREPUSH_WF = '.github/workflows/prepush.yml';
/** tracked files that may hold the key VALUE */
const VALUE_ALLOWED = new Set([SELF, CI_WF, PREPUSH_WF]);
/** the key NAME may appear only in CI scripts, docs and the CI workflow — never in app code, config, wrangler or deploy */
const nameAllowed = (f) => f === CI_WF || f === PREPUSH_WF || /^scripts\/ci\/[\w.-]+\.(cjs|json)$/.test(f) || /^docs\/.+\.md$/.test(f);

// ------------------------------------------------------------------ workflow checks (pure: text in, failures out)
function splitJobs(yml) {
  const lines = yml.split(/\r?\n/);
  const j = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  const head = (j < 0 ? lines : lines.slice(0, j)).join('\n');
  const jobs = {};
  let cur = null;
  for (const l of j < 0 ? [] : lines.slice(j + 1)) {
    const m = /^ {2}([\w-]+):\s*$/.exec(l);
    if (m) { cur = m[1]; jobs[cur] = ''; continue; }
    if (cur) jobs[cur] += l + '\n';
  }
  return { head, jobs };
}
const mentions = (t) => t.includes(KEY_NAME) || t.includes(CI_KEY) || t.includes(CI_KEY_TEXT);

/** ci-gates.yml: the key is set ONCE, in the job-level env of server-checks, to exactly CI_KEY; nowhere else */
function checkCiWorkflow(yml, CI_WF = '.github/workflows/ci-gates.yml') {
  const bad = [];
  const { head, jobs } = splitJobs(yml);
  if (!jobs[MEASURING_JOB]) return [`${CI_WF}: no ${MEASURING_JOB} job`];
  if (mentions(head)) bad.push(`${CI_WF}: the key is in the workflow-level part (every job would get it)`);
  for (const [name, text] of Object.entries(jobs)) {
    if (name === MEASURING_JOB) continue;
    if (mentions(text)) bad.push(`${CI_WF}: job ${name} mentions the CI key (only ${MEASURING_JOB} may)`);
  }
  const sc = jobs[MEASURING_JOB];
  const envBlock = (/\n {4}env:\n((?: {6}.*\n| *#.*\n)+)/.exec('\n' + sc) || [])[1] || '';
  const set = envBlock.split('\n').filter((l) => new RegExp(`^ {6}${KEY_NAME}:`).test(l));
  if (set.length !== 1) bad.push(`${CI_WF}: ${MEASURING_JOB} job env sets ${KEY_NAME} ${set.length} times (want exactly 1, job-level)`);
  else if (set[0].split(':').slice(1).join(':').trim().replace(/^['"]|['"]$/g, '') !== CI_KEY) bad.push(`${CI_WF}: ${MEASURING_JOB} sets another value than the CI test key`);
  const total = sc.split(KEY_NAME).length - 1;
  if (total !== 1) bad.push(`${CI_WF}: ${MEASURING_JOB} mentions ${KEY_NAME} ${total} times (a step-level override would change the key)`);
  if (!/--assert-ci-build=\.next\b/.test(sc)) bad.push(`${CI_WF}: ${MEASURING_JOB} does not prove the build used the CI key (--assert-ci-build)`);
  const iA = sc.indexOf('--assert-ci-build');
  const iB = sc.indexOf('--id ROUTE-JS-BUDGET');
  if (iB < 0 || iA > iB) bad.push(`${CI_WF}: the CI-key proof must run before ROUTE-JS-BUDGET`);
  return bad;
}

/** cloudflare-deploy.yml (and any other non-CI workflow): never the key; the deploy proves its build has its own */
function checkDeployWorkflow(yml, file = DEPLOY_WF) {
  const bad = [];
  if (mentions(yml)) bad.push(`${file}: mentions the CI test key or ${KEY_NAME} (the production build keeps its own random key)`);
  if (file === DEPLOY_WF) {
    const build = yml.indexOf('npx opennextjs-cloudflare build');
    const guard = yml.search(/ci-server-action-key\.cjs --assert-not-ci-build="\$HOME\/w\/\.next"/);
    const upload = yml.indexOf('populateCache remote');
    if (guard < 0) bad.push(`${file}: no guard step (ci-server-action-key.cjs --assert-not-ci-build="$HOME/w/.next")`);
    else if (!(build >= 0 && guard > build && (upload < 0 || guard < upload))) bad.push(`${file}: the guard must run after the build and before anything is uploaded`);
  }
  return bad;
}

// ------------------------------------------------------------------ build checks (the manifest Next writes at build time)
function buildKey(nextDir) {
  const f = path.join(nextDir, 'server', 'server-reference-manifest.json');
  if (!fs.existsSync(f)) return { err: `no build at ${nextDir} (server/server-reference-manifest.json missing)` };
  try {
    const k = JSON.parse(fs.readFileSync(f, 'utf8')).encryptionKey;
    return typeof k === 'string' && k ? { key: k } : { err: 'the build manifest holds no encryption key' };
  } catch (e) { return { err: `unreadable build manifest (${e.message.split('\n')[0]})` }; }
}
const isCiKey = (k) => k === CI_KEY || Buffer.from(String(k), 'base64').toString('latin1').includes('CI-ONLY');
function assertBuild(nextDir, wantCi) {
  const { key, err } = buildKey(nextDir);
  if (err) return `FAIL  ${err}`;
  if (wantCi) return isCiKey(key) ? 'PASS  the measured build used the fixed CI-only test key' : 'FAIL  the measured build used another key (route sizes would move per build)';
  if (isCiKey(key)) return 'FAIL  the production build carries the CI-only test key — it must draw its own';
  const raw = Buffer.from(key, 'base64');
  if (![16, 24, 32].includes(raw.length)) return 'FAIL  the production build key is not a 128/192/256-bit AES key';
  return `PASS  the production build has its own ${raw.length * 8}-bit server-action key (not the CI test key; value never printed)`;
}

for (const [flag, wantCi] of [['--assert-ci-build=', true], ['--assert-not-ci-build=', false]]) {
  const a = process.argv.find((x) => x.startsWith(flag));
  if (!a) continue;
  const line = assertBuild(path.resolve(a.slice(flag.length)), wantCi);
  console.log(line);
  process.exit(line.startsWith('PASS') ? 0 : 1);
}

module.exports = { KEY_NAME, CI_KEY, checkCiWorkflow, checkDeployWorkflow, assertBuild };
if (require.main !== module) return;

// ------------------------------------------------------------------ offline gate
let passed = 0;
let failed = 0;
const test = (name, fn) => { try { const info = fn(); passed++; console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`); } catch (e) { failed++; console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 800)}`); } };
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const ci = read(CI_WF);
const deploy = read(DEPLOY_WF);
const prepush = read(PREPUSH_WF);

console.log('ROUTE-BUDGET-STABLE-KEY — one fixed CI-only server-action key for the measuring builds; production keeps its own');

test('K-1 the CI key is a public, self-describing 256-bit test value', () => {
  const raw = Buffer.from(CI_KEY, 'base64');
  assert(raw.length === 32, `decodes to ${raw.length} bytes, want 32 (AES-256)`);
  assert(raw.toString('latin1') === CI_KEY_TEXT, 'does not decode to the CI-ONLY text');
  return `decodes to "${CI_KEY_TEXT}"`;
});

test(`K-2 ${CI_WF}: set once, job-level, in ${MEASURING_JOB} only; the build is proven to use it before ROUTE-JS-BUDGET`, () => {
  const bad = checkCiWorkflow(ci);
  assert(!bad.length, bad.join('; '));
  return `${Object.keys(splitJobs(ci).jobs).length - 1} other jobs carry no key`;
});

test(`K-2b ${PREPUSH_WF} (PREPUSH-SERVER-CHECKS): the same rule — set once, job-level, in ${MEASURING_JOB} only; proven before ROUTE-JS-BUDGET`, () => {
  const bad = checkCiWorkflow(prepush, PREPUSH_WF);
  assert(!bad.length, bad.join('; '));
  return `${Object.keys(splitJobs(prepush).jobs).length - 1} other jobs carry no key`;
});

test(`K-3 ${DEPLOY_WF} never uses the CI key and blocks a build that carries it (after the build, before any upload)`, () => {
  const bad = checkDeployWorkflow(deploy);
  assert(!bad.length, bad.join('; '));
});

test('K-4 no other workflow mentions the key', () => {
  const dir = path.join(ROOT, '.github', 'workflows');
  const others = fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f) && !['ci-gates.yml', 'cloudflare-deploy.yml', 'prepush.yml'].includes(f));
  const bad = others.flatMap((f) => checkDeployWorkflow(fs.readFileSync(path.join(dir, f), 'utf8'), `.github/workflows/${f}`));
  assert(!bad.length, bad.join('; '));
  return `${others.length} workflows`;
});

test('K-5 tracked files: the value only here + ci-gates.yml + prepush.yml; the name never in app code, config, wrangler or .env files', () => {
  const grep = (s) => {
    const r = spawnSync('git', ['grep', '-l', '-F', '-e', s], { cwd: ROOT, encoding: 'utf8' });
    if (r.status !== 0 && r.status !== 1) throw new Error(`git grep failed (${r.status})`);
    return r.stdout.split('\n').filter(Boolean);
  };
  const valueBad = [...new Set([...grep(CI_KEY), ...grep(CI_KEY_TEXT)])].filter((f) => !VALUE_ALLOWED.has(f));
  const nameBad = grep(KEY_NAME).filter((f) => !nameAllowed(f));
  assert(!valueBad.length, `the CI key value is in: ${valueBad.join(', ')}`);
  assert(!nameBad.length, `${KEY_NAME} is named outside CI scripts / docs / ci-gates.yml: ${nameBad.join(', ')}`);
  for (const f of ['wrangler.jsonc', 'next.config.ts', '.env.production', 'app/layout.tsx', DEPLOY_WF]) assert(!nameAllowed(f), `allow-list would accept ${f}`);
});

test(`K-6 the local server-checks (${LOCAL}) builds with this key and runs the same checks as the CI job`, () => {
  const src = read(LOCAL);
  assert(/require\(['"]\.\/ci-server-action-key\.cjs['"]\)/.test(src) && /\[KEY_NAME\]:\s*CI_KEY/.test(src), 'the local script must take the key from this module');
  // `run-quiet.cjs --id X` steps and the `"$Q X -- …"` gates inside the four server runs
  const ids = [...splitJobs(ci).jobs[MEASURING_JOB].matchAll(/(?:--id |"\$Q )([A-Z0-9][A-Z0-9-]*)/g)].map((m) => m[1]);
  const missing = [...new Set(ids)].filter((id) => !src.includes(`'${id}'`));
  assert(ids.length >= 10, `only ${ids.length} ids parsed from the ${MEASURING_JOB} job`);
  assert(!missing.length, `checks in CI but not in the local script: ${missing.join(', ')}`);
  const doctored = src.split("'BRAND2-PROBE'").join("'X'");
  assert(ids.filter((id) => !doctored.includes(`'${id}'`)).length === 1, 'negative control: a check dropped from the local script is not caught');
  return `${new Set(ids).size} check ids in step; 1 negative control caught`;
});

test('K-7 negative controls: every doctored copy is caught', () => {
  const envLine = `      ${KEY_NAME}: ${CI_KEY}\n`;
  const scEnv = '    env:\n';
  const { jobs } = splitJobs(ci);
  const cases = {
    'deploy sets the CI key': checkDeployWorkflow(deploy.replace(/\n {4}env:\n/, `\n    env:\n      ${KEY_NAME}: ${CI_KEY}\n`)),
    'deploy names the key (any value)': checkDeployWorkflow(deploy + `\n# ${KEY_NAME}\n`),
    'deploy guard removed': checkDeployWorkflow(deploy.replace(/ci-server-action-key\.cjs --assert-not-ci-build=/g, 'true #')),
    'key at workflow level': checkCiWorkflow(ci.replace(/\nenv:\n/, `\nenv:\n  ${KEY_NAME}: ${CI_KEY}\n`)),
    'key also in worker-probe': checkCiWorkflow(ci.replace(/\n {2}worker-probe:\n((?:.*\n)*?) {4}env:\n/, (m) => m + envLine)),
    'key missing in server-checks': checkCiWorkflow(ci.split(envLine).join('')),
    'other value in server-checks': checkCiWorkflow(ci.replace(envLine, `      ${KEY_NAME}: ${Buffer.alloc(32, 7).toString('base64')}\n`)),
    'step-level override in server-checks': checkCiWorkflow(ci.replace("NODE_OPTIONS: --stack-trace-limit=100 --max-old-space-size=4096\n", `NODE_OPTIONS: --stack-trace-limit=100 --max-old-space-size=4096\n          ${KEY_NAME}: x\n`)),
    'proof step removed': checkCiWorkflow(ci.replace(/--assert-ci-build=\.next/g, '--noop')),
    'prepush: key also in worker-probe': checkCiWorkflow(prepush.replace(/\n {2}worker-probe:\n((?:.*\n)*?) {4}env:\n/, (m) => m + envLine), PREPUSH_WF),
    'prepush: key missing in server-checks': checkCiWorkflow(prepush.split(envLine).join(''), PREPUSH_WF),
    'prepush: proof step removed': checkCiWorkflow(prepush.replace(/--assert-ci-build=\.next/g, '--noop'), PREPUSH_WF),
  };
  assert(jobs['worker-probe'] && ci.includes(envLine) && ci.includes(scEnv), 'negative-control anchors not found');
  const missed = Object.entries(cases).filter(([, bad]) => !bad.length).map(([k]) => k);
  assert(!missed.length, `not caught: ${missed.join(', ')}`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rbsk-'));
  const mk = (key) => {
    const d = fs.mkdtempSync(path.join(tmp, 'b-'));
    fs.mkdirSync(path.join(d, 'server'));
    fs.writeFileSync(path.join(d, 'server', 'server-reference-manifest.json'), JSON.stringify({ node: {}, edge: {}, ...(key === undefined ? {} : { encryptionKey: key }) }));
    return d;
  };
  const rnd = require('crypto').randomBytes(32).toString('base64');
  const want = [
    ['prod build with the CI key', assertBuild(mk(CI_KEY), false), 'FAIL'],
    ['prod build with its own random key', assertBuild(mk(rnd), false), 'PASS'],
    ['prod build, no manifest', assertBuild(path.join(tmp, 'none'), false), 'FAIL'],
    ['prod build, manifest without a key', assertBuild(mk(undefined), false), 'FAIL'],
    ['prod build, 5-byte key', assertBuild(mk('AAAAAAA='), false), 'FAIL'],
    ['measuring build with the CI key', assertBuild(mk(CI_KEY), true), 'PASS'],
    ['measuring build with a random key', assertBuild(mk(rnd), true), 'FAIL'],
  ];
  fs.rmSync(tmp, { recursive: true, force: true });
  const wrong = want.filter(([, line, w]) => !line.startsWith(w)).map(([k, line]) => `${k}: ${line}`);
  assert(!wrong.length, wrong.join('; '));
  assert(want.every(([, line]) => !line.includes(CI_KEY) && !line.includes(rnd)), 'an assert line printed a key');
  return `${Object.keys(cases).length} workflow + ${want.length} build controls`;
});

console.log(`\nROUTE-BUDGET-STABLE-KEY: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
