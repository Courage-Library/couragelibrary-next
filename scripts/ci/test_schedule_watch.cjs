#!/usr/bin/env node
/**
 * SCHEDULE-WATCH — offline gate for scripts/ci/schedule-watch.cjs, its windows file scripts/ci/schedule-watch.json and
 * .github/workflows/schedule-watch.yml. No network: every GitHub call goes to an in-memory fake API.
 *   SW-1  the config is valid and pins the owner's windows (nightly 8 h late, account-erase 8 h, reconcile 2 h, emails
 *         3 h, ca-sync 6 h behind CA_SYNC_ENABLED); each watched workflow that exists has exactly that cron, and each
 *         switch is the variable its workflow's job if: reads
 *   SW-2  config negative controls (duplicate id, unknown kind / key / cron shape, window under two slots, daily without
 *         lateHours, future without a switch)
 *   SW-3  daily: on time / late but still inside the window / missed / exact boundary / the previous slot's run does not
 *         count for the next slot
 *   SW-4  gap: on time / gap / never ran / boundary; conclusion does not matter (a skipped run proves the schedule);
 *         a workflow younger than its window with no run is "new" (no alert), older is "never"
 *   SW-5  switch off → "off" and NO API call; only exactly 'true' switches on; future file absent + switch on → alert
 *   SW-6  workflow disabled by GitHub (disabled_inactivity / disabled_manually) → alert; schedule-watch.yml right after
 *         its push (no scheduled run yet) → no issue
 *   SW-7  issue flow: open (label, assignee, exit 1) · new problem → comment + body (exit 1) · same problems → nothing
 *         (exit 0) · fewer → body only (exit 0) · all on time → comment + close · nothing open + on time → no write ·
 *         a human's issue with the same title is ignored · refused assignee / label → still opened
 *   SW-8  issue text: config values, ISO times, fixed words and the marker only; no token / env text; bad run url refused
 *   SW-9  API client: one retry on 5xx and network errors, 404 only where allowed, errors carry the status only, no
 *         Authorization header in --read-only; the CLI exits 1 without a token or with a broken config (fail closed)
 *   SW-10 the workflow: triggers schedule (the config's own cron) + ci-gates completion on main + dispatch only;
 *         permissions {} at the top, job actions: read + issues: write only; GITHUB_TOKEN, no secrets; every switch
 *         passed as SW_<NAME> from vars; pinned actions; no credentials kept; short timeout; never --read-only
 *   SW-11 workflow negative controls: each broken variant is caught
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const SRC_PATH = path.join(ROOT, 'scripts/ci/schedule-watch.cjs');
const CFG_PATH = path.join(ROOT, 'scripts/ci/schedule-watch.json');
const WF_PATH = path.join(ROOT, '.github/workflows/schedule-watch.yml');
const WF_DIR = path.join(ROOT, '.github/workflows');
const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const W = require(SRC_PATH);
const CFG = JSON.parse(read(CFG_PATH));
const WF = read(WF_PATH);

let passed = 0;
let failed = 0;
const results = [];
function assert(c, m) { if (!c) throw new Error(m); }
async function test(name, fn) {
  try { const info = await fn(); passed++; results.push(`  PASS  ${name}${info ? ' — ' + info : ''}`); } catch (e) { failed++; results.push(`  FAIL  ${name} — ${e.message}`); }
}
const clone = (o) => JSON.parse(JSON.stringify(o));
const H = 3600 * 1000;
const T = (s) => Date.parse(s);
const REPO = 'Example-Org/example-repo';
const RUN_ID = '45283048906';

// ------------------------------------------------------------------ fake GitHub API
/**
 * wf: { 'file.yml': { state, runs: [created_at...] } } (absent = 404) · issues: open issues · fail: { pathPrefix: [status...] }
 * Records every call; post/patch on issues mutate the fake state.
 */
function fakeApi({ wf = {}, issues = [], refuse = {} } = {}) {
  const calls = [];
  let next = 100;
  const state = { issues: clone(issues), comments: [] };
  const err = (status) => { const e = new Error(`HTTP ${status}`); e.status = status; return e; };
  const gh = {
    async get(p, { allow404 = false } = {}) {
      calls.push(['GET', p]);
      let m;
      if ((m = /^\/repos\/[^/]+\/[^/]+\/actions\/workflows\/([^/?]+)\/runs\?event=schedule&per_page=20$/.exec(p))) {
        const w = wf[m[1]];
        if (!w) throw err(404);
        return { workflow_runs: (w.runs || []).map((c, i) => ({ id: i + 1, event: 'schedule', created_at: c, conclusion: i % 2 ? 'skipped' : 'success' })) };
      }
      if ((m = /^\/repos\/[^/]+\/[^/]+\/actions\/workflows\/([^/?]+)$/.exec(p))) {
        const w = wf[m[1]];
        if (!w) { if (allow404) return null; throw err(404); }
        return { path: `.github/workflows/${m[1]}`, state: w.state || 'active', created_at: w.created || '2026-11-01T05:30:00.000+05:30' }; // the real shape: an offset, not Z
      }
      if (/^\/repos\/[^/]+\/[^/]+\/issues\?state=open/.test(p)) return state.issues.filter((i) => i.state === 'open');
      throw err(404);
    },
    async post(p, body) {
      calls.push(['POST', p, body]);
      let m;
      if (/\/labels$/.test(p)) { if (refuse.labelCreate) throw err(422); return {}; }
      if (/\/issues$/.test(p)) {
        if (refuse.assignee && body.assignees) throw err(422);
        if (refuse.label && body.labels) throw err(422);
        const i = { number: next++, title: body.title, body: body.body, state: 'open', user: { type: 'Bot' }, assignees: (body.assignees || []).map((l) => ({ login: l })), labels: body.labels || [] };
        state.issues.push(i);
        return i;
      }
      if ((m = /\/issues\/(\d+)\/comments$/.exec(p))) { state.comments.push({ issue: +m[1], body: body.body }); return {}; }
      throw err(404);
    },
    async patch(p, body) {
      calls.push(['PATCH', p, body]);
      const m = /\/issues\/(\d+)$/.exec(p);
      const i = state.issues.find((x) => x.number === +m[1]);
      Object.assign(i, body);
      return i;
    },
  };
  return { gh, calls, state, writes: () => calls.filter((c) => c[0] !== 'GET') };
}

// a world where every watched schedule is on time at NOW (the switches of SW_ON are on)
const NOW = T('2026-12-30T12:00:00Z');
const SW_ON = { PAYMENTS_RECONCILE_ENABLED: 'true', PAYMENTS_EMAILS_ENABLED: 'true', CA_SYNC_ENABLED: 'true' };
const onTime = () => ({
  'ci-gates.yml': { runs: ['2026-12-30T03:10:00Z', '2026-12-29T02:00:00Z'] },
  'account-erase.yml': { runs: ['2026-12-30T03:40:00Z'] },
  'payments-reconcile.yml': { runs: ['2026-12-30T11:20:00Z', '2026-12-30T07:00:00Z'] },
  'payments-emails.yml': { runs: ['2026-12-30T10:07:00Z'] },
  'ca-sync.yml': { runs: ['2026-12-30T09:00:00Z'] },
  'schedule-watch.yml': { runs: ['2026-12-30T11:41:00Z'] },
});
const entry = (id) => CFG.watch.find((e) => e.id === id);
const go = (api, extra = {}) => W.run({ cfg: CFG, repo: REPO, runId: RUN_ID, now: NOW, switches: SW_ON, assignee: 'owner-user', gh: api.gh, ...extra });

// ------------------------------------------------------------------ workflow checks (shared by SW-10 / SW-11)
function onBlock(yml) { return (yml.split('\non:\n')[1] || '').split(/\n(?=[a-z])/)[0]; }
function workflowProblems(yml, cfg) {
  const P = [];
  const code = yml.replace(/^\s*#[^\n]*$/gm, '').replace(/ +#[^\n]*$/gm, '');
  const self = cfg.watch.find((e) => e.workflow === 'schedule-watch.yml');
  const on = onBlock(code);
  const want = `  schedule:\n    - cron: "${self ? self.cron : '?'}"\n  workflow_run:\n    workflows: [ci-gates]\n    types: [completed]\n    branches: [main]\n  workflow_dispatch:\n`;
  if (on !== want.replace(/\n$/, '') && on !== want) P.push(`triggers are not exactly: schedule (config cron) + ci-gates completion on main + dispatch (got: ${on.trim().replace(/\n\s*/g, ' ')})`);
  if (!/\npermissions: \{\}\n/.test(code)) P.push('top-level permissions are not {}');
  const perms = [...code.matchAll(/\n( +)permissions:\n((?:\1  [a-z-]+: [a-z]+\n)+)/g)].map((m) => m[2].trim().split('\n').map((s) => s.trim()).sort().join(','));
  if (perms.length !== 1 || perms[0] !== 'actions: read,issues: write') P.push(`job permissions are not exactly actions: read + issues: write (${perms.join(' | ') || 'none'})`);
  if (/\bsecrets\./.test(code)) P.push('a secret is referenced');
  if (!/\n {10}GH_TOKEN: \$\{\{ github\.token \}\}\n/.test(code)) P.push('GH_TOKEN is not github.token');
  const sw = [...code.matchAll(/\n {10}SW_([A-Z0-9_]+): \$\{\{ vars\.([A-Z0-9_]+) \}\}/g)].map((m) => [m[1], m[2]]);
  const need = [...new Set(cfg.watch.filter((e) => e.switch).map((e) => e.switch))].sort();
  const have = sw.filter(([a, b]) => a === b).map(([a]) => a).sort();
  if (have.join(',') !== need.join(',') || sw.length !== need.length) P.push(`switch env is not exactly SW_<NAME> from vars for ${need.join(', ')} (got ${sw.map((x) => x.join('=')).join(', ') || 'none'})`);
  for (const u of code.match(/uses: \S+/g) || []) if (!/@[0-9a-f]{40}$/.test(u)) P.push(`${u} is not pinned by commit SHA`);
  if (!/persist-credentials: false/.test(code)) P.push('checkout keeps credentials');
  const to = /\n {4}timeout-minutes: (\d+)\n/.exec(code);
  if (!to || +to[1] > 5) P.push('timeout-minutes missing or over 5');
  if (/cancel-in-progress: true/.test(code)) P.push('cancel-in-progress: true');
  const runs = [...code.matchAll(/\n {8}run: ([^\n]+)/g)].map((m) => m[1].trim());
  if (runs.length !== 1 || runs[0] !== 'node scripts/ci/schedule-watch.cjs') P.push(`the one run step is not exactly "node scripts/ci/schedule-watch.cjs" (${runs.join(' | ')})`);
  if (!/\n {4}if: github\.event_name != 'workflow_run' \|\| github\.event\.workflow_run\.head_repository\.full_name == github\.repository\n/.test(code)) P.push('the workflow_run guard (this repository only) is missing');
  if (/pull_request|issue_comment|repository_dispatch/.test(code)) P.push('a pull_request / comment / repository_dispatch trigger');
  return P;
}

/** the watched workflows that exist: their cron and their switch variable must match the config */
function pinProblems(cfg, files) {
  const P = [];
  for (const e of cfg.watch) {
    const src = files[e.workflow];
    if (!src) { if (!e.future) P.push(`${e.id}: ${e.workflow} does not exist and the entry is not future`); continue; }
    const code = src.replace(/^\s*#[^\n]*$/gm, '');
    const crons = [...onBlock(code).matchAll(/- cron: ["']([^"']+)["']/g)].map((m) => m[1]);
    if (crons.length !== 1 || crons[0] !== e.cron) P.push(`${e.id}: ${e.workflow} schedules [${crons.join(', ')}], config says ${e.cron}`);
    if (e.switch && !new RegExp(`\\n {4}if: vars\\.${e.switch} == 'true'`).test(code)) P.push(`${e.id}: ${e.workflow}'s job if: does not read vars.${e.switch}`);
  }
  return P;
}
const allFiles = () => Object.fromEntries(fs.readdirSync(WF_DIR).filter((f) => /\.ya?ml$/.test(f)).map((f) => [f, read(path.join(WF_DIR, f))]));

// ======================================================================== run
(async () => {
  await test('SW-1 config valid; owner windows pinned; crons + switches match the workflows that exist', () => {
    const P = W.configProblems(CFG);
    assert(P.length === 0, P.join(' | '));
    const want = { 'ci-gates-nightly': ['ci-gates.yml', 'daily', 8, undefined], 'account-erase': ['account-erase.yml', 'daily', 8, undefined], 'payments-reconcile': ['payments-reconcile.yml', 'gap', 2, 'PAYMENTS_RECONCILE_ENABLED'], 'payments-emails': ['payments-emails.yml', 'gap', 3, 'PAYMENTS_EMAILS_ENABLED'], 'ca-sync': ['ca-sync.yml', 'gap', 6, 'CA_SYNC_ENABLED'] };
    for (const [id, [wf, kind, h, sw]] of Object.entries(want)) {
      const e = entry(id);
      assert(e && e.workflow === wf && e.kind === kind && (kind === 'daily' ? e.lateHours : e.gapHours) === h && e.switch === sw, `${id}: not ${wf} ${kind} ${h} h${sw ? ' behind ' + sw : ''}`);
    }
    assert(entry('ca-sync').future === true, 'ca-sync is not marked future');
    const pp = pinProblems(CFG, allFiles());
    assert(pp.length === 0, pp.join(' | '));
    assert(W.loadConfig(CFG_PATH).watch.length === CFG.watch.length, 'loadConfig');
    return `${CFG.watch.length} entries · ${CFG.watch.filter((e) => fs.existsSync(path.join(WF_DIR, e.workflow))).length} workflows exist and match`;
  });

  await test('SW-2 config negative controls are refused', () => {
    const cases = [
      ['duplicate id', (c) => c.watch.push(clone(c.watch[0]))],
      ['unknown kind', (c) => { c.watch[0].kind = 'weekly'; }],
      ['unknown key', (c) => { c.watch[0].lateHourz = 8; }],
      ['cron shape unknown', (c) => { c.watch[2].cron = '0 9 * * 1'; }],
      ['gap under two slots', (c) => { c.watch[2].gapHours = 0.25; }],
      ['daily lateHours 0', (c) => { c.watch[0].lateHours = 0; }],
      ['daily lateHours 24', (c) => { c.watch[0].lateHours = 24; }],
      ['daily with an hourly cron', (c) => { c.watch[0].cron = '0 * * * *'; }],
      ['future without a switch', (c) => { delete c.watch[4].switch; }],
      ['bad workflow name', (c) => { c.watch[0].workflow = '../x.yml'; }],
      ['bad switch name', (c) => { c.watch[2].switch = 'lower'; }],
      ['empty list', (c) => { c.watch = []; }],
    ];
    const miss = cases.filter(([, mut]) => { const c = clone(CFG); mut(c); return W.configProblems(c).length === 0; }).map(([n]) => n);
    assert(miss.length === 0, `not refused: ${miss.join(', ')}`);
    // pin controls: a cron drift and a switch the workflow does not read
    const files = allFiles();
    const drift = clone(CFG); drift.watch[0].cron = '0 22 * * *';
    assert(pinProblems(drift, files).length > 0, 'cron drift vs ci-gates.yml not caught');
    const sw = clone(CFG); sw.watch[2].switch = 'PAYMENTS_OTHER_ENABLED';
    assert(pinProblems(sw, files).length > 0, 'switch not read by the workflow not caught');
    const gone = clone(CFG); delete gone.watch[4].future;
    if (!files['ca-sync.yml']) assert(pinProblems(gone, files).length > 0, 'a missing non-future workflow not caught');
    return `${cases.length} config + 3 pin controls`;
  });

  await test('SW-3 daily: on time · inside the window · missed · boundary · previous slot does not count', () => {
    const e = entry('ci-gates-nightly');
    const ev = (runs, now) => W.evaluate(e, { state: 'active', runs }, T(now));
    assert(ev(['2026-12-30T03:10:00Z'], '2026-12-30T12:00:00Z').status === 'ok', 'on time (6 h 10 min late, window 8 h)');
    // 04:00Z: the 29 Dec 21:00 slot is only 7 h old → the 28 Dec slot is the one checked (its run 29 Dec 03:19)
    const inside = ev(['2026-12-29T03:19:42Z'], '2026-12-30T04:00:00Z');
    assert(inside.status === 'ok' && inside.slot === '2026-12-28T21:00:00Z', `inside the window: ${JSON.stringify(inside)}`);
    const missed = ev(['2026-12-29T03:19:42Z'], '2026-12-30T05:00:00Z');
    assert(missed.status === 'missed' && missed.slot === '2026-12-29T21:00:00Z' && missed.key === 'ci-gates-nightly:missed:2026-12-29', `missed at slot + 8 h: ${JSON.stringify(missed)}`);
    assert(ev(['2026-12-29T03:19:42Z'], '2026-12-30T04:59:59Z').status === 'ok', 'one second before slot + 8 h is still inside');
    assert(ev(['2026-12-29T20:59:00Z'], '2026-12-30T06:00:00Z').status === 'missed', 'a run before the slot counted for it');
    assert(ev(['2026-12-30T20:00:00Z'], '2026-12-30T06:00:00Z').status === 'never', 'a future-dated run counted');
    assert(ev(['2026-12-30T20:00:00Z', '2026-12-29T03:00:00Z'], '2026-12-30T06:00:00Z').status === 'missed', 'a future-dated run next to an old one counted');
    assert(ev([], '2026-12-30T06:00:00Z').status === 'never', 'no run at all is "never"');
    const er = W.evaluate(entry('account-erase'), { state: 'active', runs: ['2026-12-29T03:53:04Z'] }, T('2026-12-30T05:29:00Z'));
    assert(er.status === 'ok' && er.slot === '2026-12-28T21:30:00Z', 'account-erase 21:30 slot');
    return '7 daily cases + account-erase slot';
  });

  await test('SW-4 gap: on time · gap · never · boundary', () => {
    const e = entry('payments-reconcile');
    const ev = (runs, now) => W.evaluate(e, { switchValue: 'true', state: 'active', runs }, T(now));
    assert(ev(['2026-12-30T10:30:00Z'], '2026-12-30T12:00:00Z').status === 'ok', 'on time');
    assert(ev(['2026-12-30T10:00:00Z'], '2026-12-30T12:00:00Z').status === 'ok', 'exactly 2 h is still inside');
    const g = ev(['2026-12-30T09:59:00Z', '2026-12-30T08:00:00Z'], '2026-12-30T12:00:00Z');
    assert(g.status === 'gap' && g.last === '2026-12-30T09:59:00Z' && g.key === 'payments-reconcile:gap', `gap: ${JSON.stringify(g)}`);
    assert(ev([], '2026-12-30T12:00:00Z').status === 'never', 'never');
    assert(ev(['not-a-date', '2026-12-30T11:00:00Z'], '2026-12-30T12:00:00Z').last === '2026-12-30T11:00:00Z', 'a malformed time is ignored');
    const em = W.evaluate(entry('payments-emails'), { switchValue: 'true', state: 'active', runs: ['2026-12-30T08:59:00Z'] }, NOW);
    assert(em.status === 'gap', 'emails 3 h 1 min → gap');
    // grace: no run yet, workflow younger than its window → new; older → never (gap: gapHours; daily: 24 h + lateHours)
    const g1 = (created, id = 'payments-reconcile') => W.evaluate(entry(id), { switchValue: 'true', state: 'active', runs: [], createdAt: created }, NOW).status;
    assert(g1('2026-12-30T10:30:00Z') === 'new', 'gap: 1.5 h old, no run → not new');
    assert(g1('2026-12-30T09:59:00Z') === 'never', 'gap: 2 h 1 min old, no run → not never');
    assert(g1('2026-12-29T04:01:00Z', 'ci-gates-nightly') === 'new', 'daily: 31 h 59 min old → not new');
    assert(g1('2026-12-29T03:59:00Z', 'ci-gates-nightly') === 'never', 'daily: 32 h 1 min old → not never');
    assert(g1('2026-12-30T16:00:00.000+05:30') === 'new', 'an offset created_at (the real API shape, = 10:30Z) was not parsed');
    assert(g1('2026-12-30T15:29:00.000+05:30') === 'never', 'offset created_at 2 h 1 min old → not never');
    assert(g1('garbage') === 'never' && g1(undefined) === 'never', 'a missing / malformed created_at gave grace');
    return '6 gap cases + 7 grace cases (Z and offset)';
  });

  await test('SW-5 switch off → "off" and no API call; only exactly "true"; future absent + on → alert', async () => {
    for (const v of ['', 'false', 'TRUE', 'True', 'yes', '1']) {
      const api = fakeApi({ wf: onTime() });
      const r = await go(api, { switches: { ...SW_ON, PAYMENTS_RECONCILE_ENABLED: v } });
      const rec = r.results.find((x) => x.id === 'payments-reconcile');
      assert(rec.status === 'off', `"${v}" switched it on`);
      assert(!api.calls.some((c) => c[1].includes('payments-reconcile.yml')), `"${v}": the API was called for a switched-off entry`);
    }
    // future workflow not there yet: switch off → off; switch on → no-workflow (alert)
    const wf = onTime(); delete wf['ca-sync.yml'];
    const off = await go(fakeApi({ wf }), { switches: { ...SW_ON, CA_SYNC_ENABLED: '' } });
    assert(off.results.find((x) => x.id === 'ca-sync').status === 'off' && off.keys.length === 0, 'future + off alerted');
    const on = await go(fakeApi({ wf }));
    assert(on.keys.includes('ca-sync:no-workflow') && on.exitCode === 1, 'future + switch on + file absent did not alert');
    // env reading: SW_<NAME>, trimmed
    const s = W.switchesFromEnv(CFG, { SW_CA_SYNC_ENABLED: ' true ', SW_PAYMENTS_EMAILS_ENABLED: 'false', CA_SYNC_ENABLED: 'true', SW_PAYMENTS_RECONCILE_ENABLED: undefined });
    assert(s.CA_SYNC_ENABLED === 'true' && s.PAYMENTS_EMAILS_ENABLED === 'false' && s.PAYMENTS_RECONCILE_ENABLED === '', `switchesFromEnv: ${JSON.stringify(s)}`);
    return '6 off values · future off / on · env';
  });

  await test('SW-6 a workflow GitHub disabled alerts (disabled_inactivity / disabled_manually); a fresh watcher does not', async () => {
    for (const st of ['disabled_inactivity', 'disabled_manually']) {
      const wf = onTime(); wf['ci-gates.yml'].state = st;
      const r = await go(fakeApi({ wf }));
      const x = r.results.find((y) => y.id === 'ci-gates-nightly');
      assert(x.status === 'disabled' && x.state === st && r.keys.includes('ci-gates-nightly:disabled'), `${st}: ${JSON.stringify(x)}`);
    }
    const wf = onTime(); wf['ci-gates.yml'].state = 'weird state!';
    const r = await go(fakeApi({ wf }));
    assert(r.results.find((y) => y.id === 'ci-gates-nightly').state === 'unknown', 'an odd state word was passed through');
    // the watcher right after its own push: schedule-watch.yml exists, no scheduled run yet → no issue
    const fresh = onTime(); fresh['schedule-watch.yml'] = { runs: [], created: '2026-12-30T16:30:00.000+05:30' };
    const api = fakeApi({ wf: fresh });
    const r2 = await go(api);
    assert(r2.results.find((y) => y.id === 'schedule-watch').status === 'new' && r2.action === 'none' && api.writes().length === 0, 'a fresh schedule-watch.yml opened an issue');
    return 'both states + odd word + fresh self';
  });

  await test('SW-7 issue flow: open · comment on new · nothing on same · refresh on fewer · close · ignore humans · refusals', async () => {
    // all on time, nothing open → no write, exit 0
    let api = fakeApi({ wf: onTime() });
    let r = await go(api);
    assert(r.action === 'none' && r.exitCode === 0 && api.writes().length === 0, `on time: ${r.action}`);
    // a miss, nothing open → open: label + assignee, exit 1
    const late = onTime(); late['payments-reconcile.yml'].runs = ['2026-12-30T09:00:00Z'];
    api = fakeApi({ wf: late });
    r = await go(api);
    const created = api.state.issues[0];
    assert(r.action === 'open' && r.exitCode === 1 && created && created.title === CFG.issueTitle && created.labels[0] === W.LABEL && created.assignees[0].login === 'owner-user', `open: ${JSON.stringify(r)}`);
    assert(/<!-- schedule-watch keys: payments-reconcile:gap -->/.test(created.body), 'marker missing');
    // same problem next hour → no write, exit 0
    const open1 = clone(api.state.issues);
    api = fakeApi({ wf: late, issues: open1 });
    r = await go(api);
    assert(r.action === 'none' && r.exitCode === 0 && api.writes().length === 0, `same problem: ${r.action} / ${api.writes().length} writes`);
    // a NEW problem → comment + body, exit 1
    const worse = clone(late); worse['ci-gates.yml'].runs = ['2026-12-28T03:00:00Z'];
    api = fakeApi({ wf: worse, issues: open1 });
    r = await go(api);
    assert(r.action === 'comment' && r.exitCode === 1 && api.state.comments.length === 1 && /ci-gates-nightly:missed:2026-12-29/.test(api.state.issues[0].body), `new problem: ${r.action}`);
    // one resolved, one left → body only, exit 0
    const open2 = clone(api.state.issues);
    const better = clone(worse); better['payments-reconcile.yml'].runs = ['2026-12-30T11:30:00Z'];
    api = fakeApi({ wf: better, issues: open2 });
    r = await go(api);
    assert(r.action === 'refresh' && r.exitCode === 0 && api.state.comments.length === 0 && api.writes().length === 1, `fewer: ${r.action}`);
    // all on time again → comment + close
    api = fakeApi({ wf: onTime(), issues: open2 });
    r = await go(api);
    assert(r.action === 'close' && r.exitCode === 0 && api.state.issues[0].state === 'closed' && api.state.comments.length === 1, `close: ${r.action}`);
    // a human's issue with the same title is not ours → a bot issue is opened
    api = fakeApi({ wf: late, issues: [{ number: 7, title: CFG.issueTitle, body: '', state: 'open', user: { type: 'User' } }] });
    r = await go(api);
    assert(r.action === 'open' && r.issue !== 7, 'a human issue was taken as ours');
    // refused assignee / label / label creation → still opened
    for (const refuse of [{ assignee: true }, { assignee: true, label: true }, { labelCreate: true }]) {
      api = fakeApi({ wf: late, refuse });
      r = await go(api);
      assert(r.action === 'open' && r.exitCode === 1 && api.state.issues.length === 1, `refusal ${JSON.stringify(refuse)} stopped the issue`);
    }
    // empty / invalid assignee → opened unassigned, and it says so
    api = fakeApi({ wf: late });
    r = await go(api, { assignee: 'not a user!' });
    assert(r.action === 'open' && api.state.issues[0].assignees.length === 0 && /Unassigned/.test(api.state.issues[0].body), 'invalid assignee');
    // read-only: no issue call at all
    api = fakeApi({ wf: late });
    r = await go(api, { readOnly: true });
    assert(r.action === 'read-only' && r.exitCode === 1 && !api.calls.some((c) => c[1].includes('/issues')), 'read-only touched issues');
    return '11 paths';
  });

  await test('SW-8 issue text: config values, ISO times, fixed words, marker; no env / token text; bad run url refused', async () => {
    process.env.SW_FAKE_LEAK = 'ghs_' + 'A'.repeat(36);
    const late = onTime(); late['payments-emails.yml'].runs = ['2026-12-30T07:07:00Z']; late['ci-gates.yml'].state = 'disabled_inactivity';
    const api = fakeApi({ wf: late });
    await go(api);
    const body = api.state.issues[0].body;
    assert(!body.includes(process.env.SW_FAKE_LEAK) && !/ghs_|Bearer|token/i.test(body), 'token-like text in the body');
    const allowed = /^(Scheduled workflow check: \*\*\d+ late or missing\*\*|- Check run: https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/actions\/runs\/\d+|- Checked at: \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ|\| Schedule \| Problem \| Last scheduled run \(UTC\) \| Window \||\|---\|---\|---\|---\||\| \[[a-z0-9-]+\]\(https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/actions\/workflows\/[a-z0-9-]+\.ya?ml\) \| [a-z0-9 ()_:TZ.-]+ \| (none|\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ) \| [A-Za-z0-9 `*/+().h-]+ \||Windows: scripts\/ci\/schedule-watch\.json\. A scheduled run counts whatever its conclusion \(a skipped job still proves the schedule fired\)\.|<!-- schedule-watch keys: [a-z0-9:. -]+ -->|)$/;
    const bad = body.split('\n').filter((l) => !allowed.test(l));
    assert(bad.length === 0, `unexpected line(s): ${bad.join(' ⏎ ')}`);
    assert(/payments-emails/.test(body) && /disabled_inactivity/.test(body), 'rows missing');
    let threw = false;
    try { W.buildBody({ cfg: CFG, results: [], runUrl: 'https://evil.example/x', repo: REPO, serverUrl: 'https://github.com', now: NOW }); } catch { threw = true; }
    assert(threw, 'a foreign run url was accepted');
    delete process.env.SW_FAKE_LEAK;
    return `${body.split('\n').length} lines, all of the allowed shapes`;
  });

  await test('SW-9 client: retry once on 5xx / network, 404 only where allowed, status-only errors, no auth in read-only; CLI fails closed', async () => {
    const mk = (answers) => {
      const seen = [];
      const f = async (url, opts) => {
        seen.push({ url, opts });
        const a = answers.shift();
        if (a === 'net') throw new Error('socket hang up secret-ish detail');
        return { status: a, ok: a >= 200 && a < 300, json: async () => ({ ok: true }) };
      };
      return { f, seen };
    };
    let m = mk([502, 200]);
    let c = W.githubClient('tok-123', 'https://api.example', m.f, 0);
    assert((await c.get('/x')).ok && m.seen.length === 2, '5xx not retried once');
    m = mk(['net', 200]);
    c = W.githubClient('tok-123', 'https://api.example', m.f, 0);
    assert((await c.get('/x')).ok && m.seen.length === 2, 'network error not retried');
    m = mk([503, 503]);
    c = W.githubClient('tok-123', 'https://api.example', m.f, 0);
    let e1 = null; try { await c.get('/x'); } catch (e) { e1 = e; }
    assert(e1 && e1.status === 503 && m.seen.length === 2 && !/tok-123/.test(e1.message), 'two 5xx did not fail with the status only');
    m = mk([404]);
    c = W.githubClient('tok-123', 'https://api.example', m.f, 0);
    assert((await c.get('/x', { allow404: true })) === null, 'allowed 404 not null');
    m = mk([404]);
    c = W.githubClient('tok-123', 'https://api.example', m.f, 0);
    let e2 = null; try { await c.get('/x'); } catch (e) { e2 = e; }
    assert(e2 && e2.status === 404, 'a 404 where not allowed passed');
    m = mk([403]);
    c = W.githubClient('tok-123', 'https://api.example', m.f, 0);
    let e3 = null; try { await c.post('/x', {}); } catch (e) { e3 = e; }
    assert(e3 && e3.status === 403 && m.seen.length === 1, '403 retried or passed');
    m = mk([200]);
    c = W.githubClient('', 'https://api.example', m.f, 0);
    await c.get('/x');
    assert(!('Authorization' in m.seen[0].opts.headers), 'read-only client sends Authorization');
    // an API error during a run propagates (the CLI turns it into exit 1)
    const api = fakeApi({ wf: onTime() });
    api.gh.get = async () => { const e = new Error('HTTP 500'); e.status = 500; throw e; };
    let e4 = null; try { await go(api); } catch (e) { e4 = e; }
    assert(e4, 'an API error did not stop the run');
    // CLI: no token → exit 1 before any network; broken config next to the script → exit 1
    const env = { ...process.env, GH_TOKEN: '', GITHUB_REPOSITORY: REPO };
    const r1 = spawnSync(process.execPath, [SRC_PATH], { env, encoding: 'utf8', timeout: 20000 });
    assert(r1.status === 1 && /GH_TOKEN missing/.test(r1.stderr), `no token: exit ${r1.status}`);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-'));
    try {
      fs.copyFileSync(SRC_PATH, path.join(dir, 'schedule-watch.cjs'));
      const broken = clone(CFG); broken.watch[2].gapHours = 0.1;
      fs.writeFileSync(path.join(dir, 'schedule-watch.json'), JSON.stringify(broken));
      const r2 = spawnSync(process.execPath, [path.join(dir, 'schedule-watch.cjs')], { env: { ...env, GH_TOKEN: 'x' }, encoding: 'utf8', timeout: 20000 });
      assert(r2.status === 1 && /schedule-watch\.json/.test(r2.stderr), `broken config: exit ${r2.status}`);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    const src = read(SRC_PATH);
    assert(/process\.exit\(r\.exitCode\)/.test(src) && /catch\(\(e\) => \{[\s\S]{0,200}process\.exit\(1\)/.test(src), 'CLI exit wiring');
    return '7 client cases · run error · 2 CLI exits';
  });

  await test('SW-10 the workflow: triggers, permissions, token, switches, pins, timeout, one run step', () => {
    const P = workflowProblems(WF, CFG);
    assert(P.length === 0, P.join(' | '));
    return 'schedule + ci-gates completion + dispatch · actions: read + issues: write · 3 switches';
  });

  await test('SW-11 workflow negative controls are caught', () => {
    const mut = (a, b) => { assert(WF.includes(a), `control anchor missing: ${a}`); return WF.replace(a, b); };
    const cases = [
      ['pull_request trigger', mut('  workflow_dispatch:\n', '  workflow_dispatch:\n  pull_request:\n')],
      ['cron drift from the config', mut('- cron: "41 * * * *"', '- cron: "0 * * * *"')],
      ['no workflow_run trigger', mut('  workflow_run:\n    workflows: [ci-gates]\n    types: [completed]\n    branches: [main]\n', '')],
      ['workflow_run on another workflow', mut('workflows: [ci-gates]', 'workflows: [ci-gates, cloudflare-deploy]')],
      ['top-level permissions widened', mut('\npermissions: {}\n', '\npermissions:\n  contents: read\n')],
      ['job contents: write', mut('      issues: write\n', '      issues: write\n      contents: write\n')],
      ['job actions: write', mut('      actions: read\n', '      actions: write\n')],
      ['a secret', mut('GH_TOKEN: ${{ github.token }}', 'GH_TOKEN: ${{ secrets.ADMIN_PAT }}')],
      ['switch env missing', mut('          SW_CA_SYNC_ENABLED: ${{ vars.CA_SYNC_ENABLED }}\n', '')],
      ['switch env from another var', mut('SW_CA_SYNC_ENABLED: ${{ vars.CA_SYNC_ENABLED }}', 'SW_CA_SYNC_ENABLED: ${{ vars.OTHER }}')],
      ['unpinned action', mut('actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1', 'actions/checkout@v4')],
      ['credentials kept', mut('persist-credentials: false', 'persist-credentials: true')],
      ['timeout 30', mut('timeout-minutes: 3', 'timeout-minutes: 30')],
      ['cancel-in-progress', mut('cancel-in-progress: false', 'cancel-in-progress: true')],
      ['read-only run (would never alert)', mut('run: node scripts/ci/schedule-watch.cjs', 'run: node scripts/ci/schedule-watch.cjs --read-only')],
      ['repository guard removed', mut("if: github.event_name != 'workflow_run' || github.event.workflow_run.head_repository.full_name == github.repository", 'if: always()')],
    ];
    const miss = cases.filter(([, y]) => workflowProblems(y, CFG).length === 0).map(([n]) => n);
    assert(miss.length === 0, `not caught: ${miss.join(', ')}`);
    const c2 = clone(CFG); c2.watch.push({ id: 'new-sync', workflow: 'new-sync.yml', kind: 'gap', cron: '0 */3 * * *', gapHours: 6, switch: 'NEW_SYNC_ENABLED', future: true });
    assert(workflowProblems(WF, c2).length > 0, 'a config switch the workflow does not pass was not caught');
    return `${cases.length + 1} controls`;
  });

  console.log('SCHEDULE-WATCH — offline gate');
  for (const r of results) console.log(r);
  console.log(`SCHEDULE-WATCH: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
