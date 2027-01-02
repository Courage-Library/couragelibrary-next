#!/usr/bin/env node
/**
 * WORKER-SIZE-PREPUSH C (owner, 2026-12-31) — the worker size check BEFORE main moves.
 *
 * Pushes the lane's committed HEAD to prepush/<lane> (owner rule 2026-12-31: no "release" needed for a prepush branch;
 * pushing main still always needs "release"), waits for that commit's run of .github/workflows/prepush.yml (scope +
 * worker-probe only: no secrets, no DB, no deploy), prints its WORKER-SIZE / WORKER-SIZE-RATCHET lines (numbers only) and,
 * after a GREEN run, deletes the branch. A red run keeps the branch (fix, commit, run again: it is replaced).
 * It never pushes anything but refs/heads/prepush/<lane>.
 *
 *   node scripts/ci/prepush.cjs --lane <lane> [--timeout-min 40]
 *   node scripts/ci/prepush.cjs --lane <lane> --delete        delete the branch only
 *   node scripts/ci/prepush.cjs --self-test
 * Exit 0 = green run (branch deleted); 1 = red / timeout / refused.
 */
'use strict';
const { spawnSync } = require('child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const WORKFLOW = 'prepush.yml';
const LANE_RX = /^[a-z0-9][a-z0-9-]{1,40}$/;

/** the branch for a lane, or '' when the lane name is refused — pure */
function branchFor(lane) {
  const l = String(lane || '').trim().toLowerCase();
  if (!LANE_RX.test(l) || l === 'main') return '';
  return `prepush/${l}`;
}

/** the push refspec — only ever refs/heads/prepush/<lane>; throws otherwise — pure */
function refspec(branch) {
  if (!/^prepush\/[a-z0-9][a-z0-9-]{1,40}$/.test(branch)) throw new Error(`refused: ${branch} is not a prepush/<lane> branch`);
  return `HEAD:refs/heads/${branch}`;
}

/** state of this sha's run from `gh run list` rows: 'none' | 'running' | 'success' | 'failure' (+ id) — pure */
function pickRun(rows, sha) {
  const mine = (rows || []).filter((r) => r && r.headSha === sha).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const r = mine[0];
  if (!r) return { state: 'none' };
  if (r.status !== 'completed') return { state: 'running', id: r.databaseId };
  return { state: r.conclusion === 'success' ? 'success' : 'failure', id: r.databaseId, conclusion: r.conclusion };
}

/** the size lines of a run log (numbers only) — pure */
function sizeLines(log) {
  return String(log || '').split('\n').map((l) => l.replace(/^.*?\d{4}-\d\d-\d\dT[\d:.]+Z /, '')).filter((l) => /^(PASS|FAIL|WARN|INFO) {2}WORKER-SIZE(-RATCHET)? /.test(l));
}

const sh = (cmd, args) => spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : ''; };
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** TRAIN-SC-OPTIONAL (2027-01-02): the prepush-server-checks job's check results from a run log — "PASS  SC <ID>" /
 *  "FAIL  SC <ID>" (the run-quiet summary "<ID> PASS|FAIL exit …" and log-scan's "log-scan: OK|FAIL — …" summary; ids
 *  only, no detail) — pure */
function checkLines(log) {
  const out = [];
  for (const raw of String(log || '').split('\n')) {
    if (!raw.startsWith('prepush-server-checks\t')) continue;
    const l = raw.replace(/^.*?\d{4}-\d\d-\d\dT[\d:.]+Z /, '');
    let m = /^([A-Z0-9][A-Z0-9-]*) (PASS|FAIL) exit /.exec(l);
    if (m) { out.push(`${m[2]}  SC ${m[1]}`); continue; }
    m = /^log-scan: (OK|FAIL) — /.exec(l);
    if (m) out.push(`${m[1] === 'OK' ? 'PASS' : 'FAIL'}  SC LOG-SCAN`);
  }
  return out;
}

/** the run's jobs as "JOB <check name> <job id> <conclusion>" (the proof a lane reports) — pure */
function jobLines(jobs) {
  return (Array.isArray(jobs) ? jobs : []).map((j) => `JOB ${String(j.name || '').replace(/\s+/g, '-')} ${j.databaseId} ${j.conclusion || j.status || 'unknown'}`);
}

function del(branch) {
  const r = sh('git', ['push', 'origin', '--delete', branch]);
  console.log(r.status === 0 ? `PREPUSH deleted ${branch}` : `PREPUSH could not delete ${branch} (delete it by hand: git push origin --delete ${branch})`);
  return r.status === 0;
}

function main() {
  const branch = branchFor(arg('--lane'));
  if (!branch) { console.log('PREPUSH refused: --lane must be 2–41 of a-z 0-9 - (and not main)'); return 1; }
  if (process.argv.includes('--delete')) return del(branch) ? 0 : 1;
  const dirty = sh('git', ['status', '--porcelain']).stdout.trim();
  if (dirty) { console.log('PREPUSH refused: the tree is not clean — commit the lane first (never stash)'); return 1; }
  const sha = sh('git', ['rev-parse', 'HEAD']).stdout.trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) { console.log('PREPUSH refused: no HEAD commit'); return 1; }
  const push = sh('git', ['push', '--force', 'origin', refspec(branch)]);
  if (push.status !== 0) { console.log(`PREPUSH push of ${branch} failed`); return 1; }
  console.log(`PREPUSH pushed ${sha.slice(0, 8)} to ${branch} — waiting for ${WORKFLOW}`);
  const deadline = Date.now() + Math.min(Math.max(Number(arg('--timeout-min')) || 40, 5), 90) * 60000;
  let last = { state: 'none' };
  while (Date.now() < deadline) {
    const r = sh('gh', ['run', 'list', '--workflow', WORKFLOW, '--branch', branch, '--limit', '10', '--json', 'databaseId,headSha,status,conclusion,createdAt']);
    if (r.status === 0) { try { last = pickRun(JSON.parse(r.stdout || '[]'), sha); } catch { /* retry */ } }
    if (last.state === 'success' || last.state === 'failure') break;
    sleep(30000);
  }
  if (last.state !== 'success' && last.state !== 'failure') { console.log(`PREPUSH FAIL timeout — the run is ${last.state}${last.id ? ` (run ${last.id})` : ''}; ${branch} kept`); return 1; }
  const log = sh('gh', ['run', 'view', String(last.id), '--log']);
  for (const l of sizeLines(log.stdout)) console.log(`  ${l}`);
  for (const l of checkLines(log.stdout)) console.log(`  ${l}`);
  const jobs = sh('gh', ['run', 'view', String(last.id), '--json', 'jobs']);
  let jl = [];
  try { jl = jobLines(JSON.parse(jobs.stdout || '{}').jobs); } catch { /* reported below */ }
  for (const l of jl.length ? jl : ['JOB list unavailable']) console.log(`  ${l}`);
  if (last.state !== 'success') { console.log(`PREPUSH FAIL run ${last.id} ${last.conclusion} — ${branch} kept; fix, commit, run again`); return 1; }
  console.log(`PREPUSH PASS run ${last.id} — the worker sizes of ${sha.slice(0, 8)} are within the pins`);
  return del(branch) ? 0 : 1;
}

function selfTest() {
  const S = 'a'.repeat(40);
  const row = (o) => ({ databaseId: 1, headSha: S, status: 'completed', conclusion: 'success', createdAt: '2026-12-31T10:00:00Z', ...o });
  let threw = 0;
  for (const b of ['main', 'prepush/../main', 'prepush/', 'feature/x', 'prepush/a b']) { try { refspec(b); } catch { threw++; } }
  const cases = [
    ['lane → prepush/<lane> (lower case)', branchFor('Worker-Size-Prepush') === 'prepush/worker-size-prepush'],
    ['lane "main" refused', branchFor('main') === ''],
    ['lane with a slash / dots / spaces refused', ['a/b', '../main', 'a b', 'x', ''].every((l) => branchFor(l) === '')],
    ['refspec only ever refs/heads/prepush/<lane>', refspec('prepush/ci-x') === 'HEAD:refs/heads/prepush/ci-x' && threw === 5],
    ['no run yet → none', pickRun([], S).state === 'none'],
    ['another sha ignored', pickRun([row({ headSha: 'b'.repeat(40) })], S).state === 'none'],
    ['running → running', pickRun([row({ status: 'in_progress', conclusion: null })], S).state === 'running'],
    ['success → success', pickRun([row({})], S).state === 'success'],
    ['cancelled / skipped → failure, never a pass', ['cancelled', 'skipped', 'failure', null].every((c) => pickRun([row({ conclusion: c })], S).state === 'failure')],
    ['newest run of the sha wins', pickRun([row({ conclusion: 'failure', createdAt: '2026-12-31T09:00:00Z' }), row({ databaseId: 2 })], S).id === 2],
    ['size lines only (numbers), from a gh log', (() => { const l = sizeLines('worker-probe\tManifests\t2026-12-31T10:53:18.2234302Z PASS  WORKER-SIZE script 18906 KiB ≤ cap 22528 KiB\nx\ty\t2026-12-31T10:53:18Z WARN  WORKER-SIZE-RATCHET route-entries 8577 KiB is within 32 KiB\nx\ty\t2026-12-31T10:53:18Z secret stuff'); return l.length === 2 && /^PASS {2}WORKER-SIZE /.test(l[0]) && /^WARN /.test(l[1]); })()],
    ['server-check lines: ids + PASS/FAIL only, prepush-server-checks job only', (() => { const L = 'prepush-server-checks\tProduction build\t2027-01-02T12:05:01.1Z SC-BUILD PASS exit 0 — passed 0 line(s)\nprepush-server-checks\tServer checks\t2027-01-02T12:08:01Z AUTH1-RESILIENCE-HANG FAIL exit 1 — fail-lines 2\nprepush-server-checks\tLog scan\t2027-01-02T12:08:09Z log-scan: FAIL a.log:3 [jwt]\nprepush-server-checks\tLog scan\t2027-01-02T12:08:09Z log-scan: FAIL — 14 file(s), 1 finding(s)\nprepush-worker-probe\tx\t2027-01-02T12:08:01Z OTHER-GATE FAIL exit 1 — y'; const l = checkLines(L); return l.join('|') === 'PASS  SC SC-BUILD|FAIL  SC AUTH1-RESILIENCE-HANG|FAIL  SC LOG-SCAN'; })()],
    ['job lines: name, id, conclusion', jobLines([{ name: 'prepush-server-checks', databaseId: 7, conclusion: 'failure' }, { name: 'prepush-scope', databaseId: 6, status: 'in_progress', conclusion: null }]).join('|') === 'JOB prepush-server-checks 7 failure|JOB prepush-scope 6 in_progress' && jobLines(undefined).length === 0],
  ];
  let ok = true;
  for (const [name, pass] of cases) if (!pass) { ok = false; console.log(`prepush self-test FAIL: ${name}`); }
  console.log(`prepush self-test: ${ok ? 'OK' : 'FAIL'} — ${cases.length} cases`);
  return ok;
}

module.exports = { branchFor, refspec, pickRun, sizeLines, selfTest, WORKFLOW, checkLines, jobLines };

if (require.main === module) {
  if (process.argv.includes('--self-test')) process.exit(selfTest() ? 0 : 1);
  process.exit(main());
}
