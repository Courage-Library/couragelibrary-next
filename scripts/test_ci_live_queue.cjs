#!/usr/bin/env node
/**
 * LIVE-QUEUE-1 (owner, 2026-12-02) — offline gate: live runs of ci-gates (nightly + dispatch) queue first-in-first-out,
 * never overlap, never cancel each other; pushes can no longer cancel a waiting live run.
 *   LQ-1 concurrency: no group is shared by two runs — a push run's group is per commit, a live run's per run id;
 *        cancel-in-progress false; no job-level concurrency on the live jobs (a pending replacement would be back)
 *   LQ-2 the live-queue job: same trigger as the live jobs; permissions contents: read + actions: read only; runs
 *        scripts/ci/live-queue.cjs with github.token; its timeout is above the script's cap
 *   LQ-3 wiring: live-journeys and live-gates need [live-queue] (CI-SPEED-1 A: not offline — offline still runs on every
 *       dispatch / nightly and the nightly alert waits for it); the nightly alert waits for live-queue too (a
 *        queue timeout makes the nightly red)
 *   LQ-4 the decision: only OLDER live runs (schedule / dispatch) that are not completed block; pushes, completed runs,
 *        newer runs and this run never do
 *   LQ-5 the wait loop (fake API + fake clock): waits, then goes when the older run completes; FAILS (never goes) after
 *        the cap; FAILS after repeated API errors; FAILS without the run context
 *   LQ-6 negative controls: each broken variant is caught
 * Run: node scripts/test_ci_live_queue.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
let passed = 0;
let failed = 0;
const results = [];
async function test(name, fn) {
  try {
    const info = await fn();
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

const WF = read('.github/workflows/ci-gates.yml');
const QSRC = read('scripts/ci/live-queue.cjs');
// CHECK-CLAIMS-DISPATCH (owner 2026-12-22): a check_claims_only dispatch skips live-queue (and with it every live job)
const LIVE_IF = "if: github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && inputs.live && !inputs.check_claims_only)";
const LIVE_IF_SKIP = "if: (github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && inputs.live)) && needs.live-queue.outputs.skip != 'true'";
const stripComments = (s) => s.split('\n').map((l) => l.replace(/(^|\s)#.*$/, '')).join('\n');
function jobBlock(wf, name) {
  const i = wf.indexOf(`\n  ${name}:\n`);
  if (i < 0) return null;
  const rest = wf.slice(i + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][a-z0-9-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}
function loadQueue(src = QSRC) {
  const m = { exports: {} };
  new Function('module', 'exports', 'require', 'process', src.replace(/^#!.*\n/, ''))(m, m.exports, require, { ...process, env: {} });
  return m.exports;
}

function checkConcurrency(wf = WF) {
  const c = stripComments(wf);
  const top = c.match(/\nconcurrency:\n {2}group: (.+)\n {2}cancel-in-progress: (\w+)\n/);
  assert(top, 'no workflow-level concurrency block');
  assert(top[1].trim() === "${{ github.event_name == 'push' && format('ci-gates-push-{0}', github.sha) || format('ci-gates-live-{0}', github.run_id) }}", `the group is shared by runs: ${top[1].trim()}`);
  assert(top[2] === 'false', 'cancel-in-progress must be false');
  for (const j of ['live-queue', 'live-journeys', 'live-gates']) assert(!/\n {4}concurrency:/.test(stripComments(jobBlock(wf, j) || '')), `${j}: a job-level concurrency group (a newer pending job would replace a waiting one)`);
  return 'push = per commit · live = per run · cancel-in-progress false · no job-level group';
}

function checkQueueJob(wf = WF, qsrc = QSRC) {
  const j = jobBlock(wf, 'live-queue');
  assert(j, 'no live-queue job');
  const c = stripComments(j);
  assert(c.includes(LIVE_IF), 'live-queue: not the live jobs\' trigger');
  assert(/\n {4}permissions:\n {6}contents: read\n {6}actions: read\n {4}steps:/.test(c), 'live-queue: permissions must be exactly contents: read + actions: read');
  assert(/GITHUB_TOKEN: \$\{\{ github\.token \}\}/.test(c) && /run: node scripts\/ci\/live-queue\.cjs\n/.test(c), 'live-queue: does not run the queue script with github.token');
  const timeout = Number((c.match(/timeout-minutes: (\d+)/) || [])[1]);
  const capMin = loadQueue(qsrc).CAP_MS / 60000;
  assert(timeout >= capMin + 5, `live-queue timeout ${timeout} min must exceed the script cap ${capMin} min (+5)`);
  return `trigger = live · contents + actions read only · timeout ${timeout} > cap ${capMin} min`;
}

function checkWiring(wf = WF) {
  // CI-COST-1 fix 3 (owner, 2026-12-25): live-build (the run's one production build) is behind the queue + the nightly skip;
  // live-journeys / live-gates wait for the queue AND that build
  const lb = stripComments(jobBlock(wf, 'live-build') || '');
  assert(/\n {4}needs: \[live-queue\]\n/.test(lb) && lb.includes(LIVE_IF_SKIP), 'live-build: must need [live-queue] with the live trigger');
  for (const n of ['live-journeys', 'live-gates']) {
    const c = stripComments(jobBlock(wf, n) || '');
    // OPS-LEAN-1 B1: the live trigger, + the nightly skip (scripts/ci/nightly-skip.cjs via the live-queue job's output)
    // CI-SPEED-1 A (owner 2026-12-13): the live jobs no longer wait for offline
    assert(/\n {4}needs: \[live-queue, live-build\]\n/.test(c) && c.includes(LIVE_IF_SKIP), `${n}: must need [live-queue, live-build] with the live trigger`);
  }
  // OPS-LEAN-1 A2: live-serial (FEEDBACK-1-LIVE alone) waits for the queue and both parallel live jobs
  const s = stripComments(jobBlock(wf, 'live-serial') || '');
  assert(/\n {4}needs: \[live-queue, live-journeys, live-gates, live-gates-tail\]\n/.test(s) && /needs\.live-queue\.result == 'success'/.test(s), 'live-serial: must wait for live-queue (success) and every live job');
  // CI-LEAN-2: live-gates-tail (the db object group's second shard) also waits for the queue (success) + the nightly skip
  const t = stripComments(jobBlock(wf, 'live-gates-tail') || '');
  // CI-SPEED-1: + live-journeys (commit 0), − offline (A)
  assert(/\n {4}needs: \[live-queue, live-gates, live-journeys\]\n/.test(t) && /needs\.live-queue\.result == 'success' && needs\.live-queue\.outputs\.skip != 'true'/.test(t), 'live-gates-tail: must need [live-queue, live-gates, live-journeys], queue success + nightly skip');
  // CI-SPEED-1 A: offline still runs in every live run (no event filter) and the nightly alert waits for it
  const o = stripComments(jobBlock(wf, 'offline') || '');
  assert(o && !/\n {4}if:/.test(o), 'offline must run on every event (no job-level if:)');
  const a = stripComments(jobBlock(wf, 'nightly-alert') || '');
  assert(/\n {4}needs: \[[^\]]*\blive-queue\b[^\]]*\]\n/.test(a), 'nightly-alert must wait for live-queue (a queue timeout is a red nightly)');
  assert(/\n {4}needs: \[[^\]]*\boffline\b[^\]]*\]\n/.test(a), 'nightly-alert must wait for offline (a red offline is a red nightly)');
  return 'live jobs behind the queue · nightly alert waits for it';
}

const RUN = (id, n, event, status) => ({ id, run_number: n, event, status });
function checkDecision(src = QSRC) {
  const Q = loadQueue(src);
  const me = RUN(10, 50, 'workflow_dispatch', 'in_progress');
  const cases = [
    ['an older nightly in progress', [RUN(9, 49, 'schedule', 'in_progress')], 1],
    ['an older dispatch queued', [RUN(8, 48, 'workflow_dispatch', 'queued')], 1],
    ['an older dispatch waiting', [RUN(8, 48, 'workflow_dispatch', 'waiting')], 1],
    ['an older push in progress', [RUN(7, 47, 'push', 'in_progress')], 0],
    ['an older nightly completed', [RUN(9, 49, 'schedule', 'completed')], 0],
    ['a newer nightly queued', [RUN(11, 51, 'schedule', 'queued')], 0],
    ['this run itself', [me], 0],
    ['nothing', [], 0],
  ];
  const bad = cases.filter(([, runs, want]) => Q.blockersFor(runs, me).length !== want).map(([n]) => n);
  assert(bad.length === 0, `wrong decision: ${bad.join(', ')}`);
  return `${cases.length} cases`;
}

async function simulate(src, { pages, errorsFirst = 0, me = RUN(10, 50, 'schedule', 'in_progress'), env = { token: 't', repo: 'o/r', runId: '10' } }) {
  const Q = loadQueue(src);
  let clock = 0;
  let call = 0;
  let listCalls = 0;
  const log = [];
  const fetchImpl = async (url) => {
    call++;
    if (call <= errorsFirst) return { ok: false, status: 502, json: async () => ({}) };
    if (/\/actions\/runs\/10$/.test(url)) return { ok: true, json: async () => me };
    const page = pages[Math.min(listCalls++, pages.length - 1)];
    return { ok: true, json: async () => ({ workflow_runs: page }) };
  };
  const code = await Q.waitForTurn({ ...env, fetchImpl, now: () => clock, sleep: async (ms) => { clock += ms; }, log: (l) => log.push(l), pollMs: 60000, capMs: 10 * 60000 });
  return { code, log, minutes: clock / 60000 };
}
async function checkLoop(src = QSRC) {
  const older = RUN(9, 49, 'workflow_dispatch', 'in_progress');
  const done = { ...older, status: 'completed' };
  const a = await simulate(src, { pages: [[older], [older], [done]] });
  assert(a.code === 0 && a.log.filter((l) => /LIVE-QUEUE WAIT/.test(l)).length === 2 && /LIVE-QUEUE GO/.test(a.log[a.log.length - 1]), `wait then go: ${JSON.stringify(a)}`);
  const b = await simulate(src, { pages: [[older]] });
  assert(b.code === 1 && !b.log.some((l) => /LIVE-QUEUE GO/.test(l)) && /FAIL an older live run is still running/.test(b.log[b.log.length - 1]) && b.minutes <= 10, `cap: ${JSON.stringify(b.log.slice(-1))} after ${b.minutes} min`);
  const c = await simulate(src, { pages: [[]], errorsFirst: 99 });
  assert(c.code === 1 && /API keeps failing/.test(c.log[c.log.length - 1]) && !c.log.some((l) => /GO/.test(l)), 'repeated API errors must fail, never go blind');
  const d = await simulate(src, { pages: [[]], errorsFirst: 2 });
  assert(d.code === 0, 'a transient API error must be retried');
  const e = await simulate(src, { pages: [[]], env: { token: '', repo: 'o/r', runId: '10' } });
  assert(e.code === 1 && /missing/.test(e.log[0]), 'no run context must fail');
  return 'wait → go · cap → FAIL · API errors → FAIL · transient error retried · no context → FAIL';
}

(async () => {
  await test('LQ-1 no concurrency group is shared by two runs (push per commit, live per run); cancel-in-progress false', () => checkConcurrency());
  await test('LQ-2 the live-queue job: live trigger, read-only (contents + actions), runs the queue script, timeout above the cap', () => checkQueueJob());
  await test('LQ-3 the live jobs and the nightly alert wait for live-queue', () => checkWiring());
  await test('LQ-4 only OLDER unfinished live runs block (pushes / completed / newer / itself never)', () => checkDecision());
  await test('LQ-5 the wait loop: wait then go; cap → fail; API errors → fail; never starts blind', () => checkLoop());
  await test('LQ-6 negative controls: each broken variant is caught', async () => {
    const ANCHOR = 'mutation anchor missing';
    const mw = (a, b) => { if (!WF.includes(a)) throw new Error(`${ANCHOR}: ${a.slice(0, 50)}`); return WF.replace(a, b); };
    const mq = (a, b) => { if (!QSRC.includes(a)) throw new Error(`${ANCHOR}: ${a.slice(0, 50)}`); return QSRC.replace(a, b); };
    const cases = [
      ['the old shared group', () => checkConcurrency(mw("  group: ${{ github.event_name == 'push' && format('ci-gates-push-{0}', github.sha) || format('ci-gates-live-{0}', github.run_id) }}", '  group: couragelibrary-next-db'))],
      ['one group for pushes and live runs', () => checkConcurrency(mw("format('ci-gates-push-{0}', github.sha)", "'ci-gates-live'"))],
      ['cancel-in-progress true', () => checkConcurrency(mw('  cancel-in-progress: false\n\nenv:', '  cancel-in-progress: true\n\nenv:'))],
      ['the queue job with write access', () => checkQueueJob(mw('      contents: read\n      actions: read\n    steps:', '      contents: read\n      actions: write\n    steps:'))],
      ['the queue job on every push', () => checkQueueJob(mw('    ' + LIVE_IF + '\n', '    if: always()\n'))],
      ['a queue timeout below the cap', () => checkQueueJob(mw('    timeout-minutes: 180\n', '    timeout-minutes: 60\n'))], // OPS-LEAN-1: outputs now sit between the timeout and permissions
      ['live-gates not behind the queue', () => checkWiring(mw("    needs: [live-queue, live-build]\n    # CI-LEAN-1 (decision #73): nightly schedule or a manual dispatch with live=true — never on push\n    if: (github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && inputs.live)) && needs.live-queue.outputs.skip != 'true'\n    runs-on: ubuntu-24.04\n    strategy:", "    needs: offline\n    # CI-LEAN-1 (decision #73): nightly schedule or a manual dispatch with live=true — never on push\n    if: (github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && inputs.live)) && needs.live-queue.outputs.skip != 'true'\n    runs-on: ubuntu-24.04\n    strategy:"))],
      ['offline skipped in live runs', () => checkWiring(mw('  offline:\n    needs: scope\n', "  offline:\n    needs: scope\n    if: github.event_name == 'push'\n"))],
      ['the nightly alert not waiting for offline', () => checkWiring(mw('needs: [scope, offline, server-checks, live-queue, live-build, live-journeys, live-gates, live-gates-tail, live-serial]', 'needs: [scope, server-checks, live-queue, live-build, live-journeys, live-gates, live-gates-tail, live-serial]'))],
      ['the nightly alert not waiting for the queue', () => checkWiring(mw('needs: [scope, offline, server-checks, live-queue, live-build, live-journeys, live-gates, live-gates-tail, live-serial]', 'needs: [scope, offline, server-checks, live-build, live-journeys, live-gates, live-gates-tail, live-serial]'))],
      ['newer runs block too (no FIFO)', () => checkDecision(mq(' && Number(r.run_number) < Number(me.run_number)', ''))],
      ['pushes block too', () => checkDecision(mq('LIVE_EVENTS.has(r.event) && ', ''))],
      ['going blind after API errors', () => checkLoop(mq("        log('LIVE-QUEUE FAIL the Actions API keeps failing — not starting blind (no overlap)');\n        return 1;", "        log('LIVE-QUEUE GO anyway');\n        return 0;"))],
      ['going after the cap', () => checkLoop(mq("      log(`LIVE-QUEUE FAIL an older live run is still running after ${Math.round(capMs / 60000)} min — not starting (no overlap)`);\n      return 1;", '      return 0;'))],
    ];
    const missed = [];
    for (const [name, fn] of cases) {
      try {
        await fn();
        missed.push(name);
      } catch (e) {
        if (String(e.message).startsWith(ANCHOR)) missed.push(`${name} (${e.message})`);
      }
    }
    assert(missed.length === 0, `not caught: ${missed.join(' | ')}`);
    return `${cases.length} mutations caught`;
  });
  console.log('LIVE-QUEUE-1 (offline)');
  console.log(results.join('\n'));
  console.log(`\nLIVE-QUEUE-1: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
