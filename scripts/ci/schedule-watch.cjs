#!/usr/bin/env node
/**
 * SCHEDULE-WATCH (owner brief 2026-12-30; backlog SCHEDULE-WATCH): tell the owner when a scheduled workflow misses its
 * window. Background: on 28 Dec 2026 GitHub lost ~37 payments-reconcile runs and 7 payments-emails runs, and the daily
 * jobs started ~6 h late, with no error anywhere.
 *
 * The windows live in ONE file, scripts/ci/schedule-watch.json:
 *   kind daily  the run for the latest due slot of `cron` (slot + lateHours <= now) must have been CREATED in
 *               [slot, slot + 24 h)                                       → else "missed"
 *   kind gap    some scheduled run created within the last gapHours      → else "gap"
 *   any kind    no scheduled run ever and the workflow is older than its window (gapHours, or 24 h + lateHours)
 *               → "never" (younger → "new", fine); the workflow is not active (e.g. GitHub disabled it after 60
 *               days without repository activity) → "disabled"; the file is gone → "no-workflow"
 *   switch      watched only while that repository variable is exactly 'true' (env SW_<NAME>); otherwise "off"
 *   future      the file may not exist yet: while the switch is off nothing is fetched
 * Only scheduled runs count (event=schedule), whatever their conclusion: a run whose job skipped because its switch is
 * off still proves the schedule fired.
 *
 * Alert path (the same one the owner already gets for a red nightly, scripts/ci/nightly-alert.cjs):
 *   problems + no open issue      → open ONE issue "Scheduled workflow missed its window" (assigned to
 *                                   NIGHTLY_ALERT_ASSIGNEE), exit 1 → GitHub e-mails the run failure
 *   problems + open issue + a NEW → comment + refresh the body, exit 1
 *   problems + open issue, none new → refresh the body only, exit 0 (no hourly e-mail for the same problem)
 *   no problems + open issue      → comment "all on time" and close it, exit 0
 *   any API error                 → exit 1 (a watcher that cannot look must not look green)
 * The repository is PUBLIC: the issue text is built only from the config (validated), API timestamps (ISO-checked) and
 * workflow states (word-checked). Nothing from logs or the environment. Token: the job's GITHUB_TOKEN, permissions
 * actions: read + issues: write on the job only. No secret.
 *
 *   node scripts/ci/schedule-watch.cjs              (in schedule-watch.yml)
 *   node scripts/ci/schedule-watch.cjs --read-only  (anywhere: no token, no issue; prints the table; exit 1 on problems)
 * Offline gate: scripts/ci/test_schedule_watch.cjs (SCHEDULE-WATCH in the offline list).
 */
'use strict';
const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, 'schedule-watch.json');
const LABEL = 'schedule-late';
const H = 3600 * 1000;
const PROBLEM = new Set(['missed', 'gap', 'never', 'disabled', 'no-workflow']);
// GitHub gives run times in UTC (Z) but a workflow's created_at with an offset (+05:30): both are parsed, output is always Z
const ISO_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/;
const ID_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;
const FILE_RE = /^[a-z0-9][a-z0-9-]{1,40}\.ya?ml$/;
const SWITCH_RE = /^[A-Z][A-Z0-9_]{2,60}$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const ASSIGNEE_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const MARK_RE = /<!-- schedule-watch keys: ([a-z0-9:. -]*) -->/;

// ------------------------------------------------------------------ config
/** minutes between slots of the cron shapes the watched workflows use; null = a shape this watcher does not know */
function cronIntervalMinutes(cron) {
  const s = String(cron || '');
  let m;
  if ((m = /^\*\/(\d{1,2}) \* \* \* \*$/.exec(s)) && +m[1] >= 1 && +m[1] <= 59) return +m[1];
  if ((m = /^(\d{1,2}) \* \* \* \*$/.exec(s)) && +m[1] <= 59) return 60;
  if ((m = /^(\d{1,2}) \*\/(\d{1,2}) \* \* \*$/.exec(s)) && +m[1] <= 59 && +m[2] >= 1 && +m[2] <= 23) return 60 * +m[2];
  if ((m = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(s)) && +m[1] <= 59 && +m[2] <= 23) return 1440;
  return null;
}

/** every rule the config must meet; returns a list of problems (empty = valid) */
function configProblems(cfg) {
  const P = [];
  if (!cfg || typeof cfg !== 'object') return ['config is not an object'];
  if (typeof cfg.issueTitle !== 'string' || !/^[A-Za-z][A-Za-z ]{5,80}$/.test(cfg.issueTitle)) P.push('issueTitle missing or not plain words');
  if (!Array.isArray(cfg.watch) || cfg.watch.length === 0) return [...P, 'watch list empty'];
  const ids = new Set();
  for (const e of cfg.watch) {
    const tag = e && e.id ? e.id : '?';
    if (!e || !ID_RE.test(e.id || '')) { P.push(`${tag}: bad id`); continue; }
    if (ids.has(e.id)) P.push(`${tag}: duplicate id`);
    ids.add(e.id);
    if (!FILE_RE.test(e.workflow || '')) P.push(`${tag}: bad workflow file name`);
    const iv = cronIntervalMinutes(e.cron);
    if (iv === null) P.push(`${tag}: cron "${e.cron}" is not a known shape`);
    if (e.kind === 'daily') {
      if (iv !== 1440) P.push(`${tag}: daily needs a once-a-day cron (M H * * *)`);
      if (!(Number.isFinite(e.lateHours) && e.lateHours >= 1 && e.lateHours <= 23)) P.push(`${tag}: lateHours must be 1..23`);
      if ('gapHours' in e) P.push(`${tag}: daily has no gapHours`);
    } else if (e.kind === 'gap') {
      if (!(Number.isFinite(e.gapHours) && e.gapHours > 0 && e.gapHours <= 48)) P.push(`${tag}: gapHours must be in (0, 48]`);
      else if (iv !== null && e.gapHours * 60 < 2 * iv) P.push(`${tag}: gapHours ${e.gapHours} is under two slots of its cron (${iv} min) — it would alert on every normal wait`);
      if ('lateHours' in e) P.push(`${tag}: gap has no lateHours`);
    } else P.push(`${tag}: kind must be daily or gap`);
    if ('switch' in e && !SWITCH_RE.test(e.switch || '')) P.push(`${tag}: bad switch name`);
    if ('future' in e && (e.future !== true || !e.switch)) P.push(`${tag}: future must be true and needs a switch (a future workflow is watched only once switched on)`);
    const known = new Set(['id', 'workflow', 'kind', 'cron', 'lateHours', 'gapHours', 'switch', 'future']);
    for (const k of Object.keys(e)) if (!known.has(k)) P.push(`${tag}: unknown key ${k}`);
  }
  return P;
}

function loadConfig(p = CONFIG_PATH) {
  const cfg = JSON.parse(fs.readFileSync(p, 'utf8'));
  const P = configProblems(cfg);
  if (P.length) throw new Error(`schedule-watch.json: ${P.join('; ')}`);
  return cfg;
}

// ------------------------------------------------------------------ evaluation (pure)
/** the latest slot of a daily cron whose window has ended: slot + lateHours <= now */
function latestDueSlot(cron, lateHours, now) {
  const m = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(cron);
  const d = new Date(now);
  let slot = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), +m[2], +m[1]);
  while (slot + lateHours * H > now) slot -= 24 * H;
  return slot;
}

const iso = (t) => new Date(t).toISOString().replace(/\.000Z$/, 'Z');

/**
 * one entry → { id, status, last, key? }
 *   input: { switchValue, state (null = 404), runs: [created_at ISO, ...], createdAt (the workflow's) }, now (ms)
 */
function evaluate(e, { switchValue, state, runs, createdAt }, now) {
  const base = { id: e.id, workflow: e.workflow };
  if (e.switch && switchValue !== 'true') return { ...base, status: 'off', last: null };
  if (state === null) return { ...base, status: 'no-workflow', last: null, key: `${e.id}:no-workflow` };
  const times = (runs || []).filter((r) => ISO_RE.test(String(r))).map((r) => Date.parse(r)).filter((t) => t <= now + 5 * 60 * 1000).sort((a, b) => b - a);
  const last = times.length ? iso(times[0]) : null;
  if (state !== 'active') return { ...base, status: 'disabled', state: /^[a-z_]{1,40}$/.test(String(state)) ? state : 'unknown', last, key: `${e.id}:disabled` };
  if (!times.length) {
    // a workflow younger than its window has not had its chance yet (e.g. schedule-watch.yml right after its push)
    const born = ISO_RE.test(String(createdAt)) ? Date.parse(createdAt) : NaN;
    const graceH = e.kind === 'daily' ? 24 + e.lateHours : e.gapHours;
    if (Number.isFinite(born) && now - born < graceH * H) return { ...base, status: 'new', last };
    return { ...base, status: 'never', last, key: `${e.id}:never` };
  }
  if (e.kind === 'daily') {
    const slot = latestDueSlot(e.cron, e.lateHours, now);
    const hit = times.some((t) => t >= slot && t < slot + 24 * H);
    return hit ? { ...base, status: 'ok', last, slot: iso(slot) } : { ...base, status: 'missed', last, slot: iso(slot), key: `${e.id}:missed:${iso(slot).slice(0, 10)}` };
  }
  return times[0] >= now - e.gapHours * H ? { ...base, status: 'ok', last } : { ...base, status: 'gap', last, key: `${e.id}:gap` };
}

const windowText = (e) => (e.kind === 'daily' ? `slot \`${e.cron}\` UTC + ${e.lateHours} h` : `a run every ${e.gapHours} h (\`${e.cron}\`)`);
const PROBLEM_TEXT = {
  missed: (r) => `no run for the ${r.slot} slot`,
  gap: () => 'no run inside the window',
  never: () => 'no scheduled run ever',
  disabled: (r) => `workflow not active (${r.state})`,
  'no-workflow': () => 'workflow file not found',
};

/** the issue / comment text — config values, ISO times and fixed words only */
function buildBody({ cfg, results, runUrl, repo, serverUrl, now }) {
  if (!REPO_RE.test(repo)) throw new Error('bad repo');
  if (!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/actions\/runs\/\d+$/.test(runUrl)) throw new Error('bad run url');
  const byId = Object.fromEntries(cfg.watch.map((e) => [e.id, e]));
  const bad = results.filter((r) => PROBLEM.has(r.status));
  const rows = bad.map((r) => {
    const e = byId[r.id];
    return `| [${e.id}](${serverUrl}/${repo}/actions/workflows/${e.workflow}) | ${PROBLEM_TEXT[r.status](r)} | ${r.last || 'none'} | ${windowText(e)} |`;
  });
  const keys = bad.map((r) => r.key).sort();
  return [
    `Scheduled workflow check: **${bad.length} late or missing**`,
    '',
    `- Check run: ${runUrl}`,
    `- Checked at: ${iso(now)}`,
    '',
    '| Schedule | Problem | Last scheduled run (UTC) | Window |',
    '|---|---|---|---|',
    ...rows,
    '',
    'Windows: scripts/ci/schedule-watch.json. A scheduled run counts whatever its conclusion (a skipped job still proves the schedule fired).',
    `<!-- schedule-watch keys: ${keys.join(' ')} -->`,
  ].join('\n');
}

/** which issue action follows from the problem keys now and the keys recorded on the open issue */
function plan(keys, openIssue) {
  if (keys.length === 0) return openIssue ? 'close' : 'none';
  if (!openIssue) return 'open';
  const m = MARK_RE.exec(openIssue.body || '');
  const prev = new Set(m ? m[1].split(' ').filter(Boolean) : []);
  if (keys.some((k) => !prev.has(k))) return 'comment';
  return keys.length === prev.size ? 'none' : 'refresh';
}

// ------------------------------------------------------------------ the run (I/O injected)
async function collect(e, { gh, repo, switches }) {
  const switchValue = e.switch ? String(switches[e.switch] || '') : undefined;
  if (e.switch && switchValue !== 'true') return { switchValue, state: undefined, runs: [], createdAt: null };
  const wf = await gh.get(`/repos/${repo}/actions/workflows/${e.workflow}`, { allow404: true });
  if (wf === null) return { switchValue, state: null, runs: [], createdAt: null };
  const list = await gh.get(`/repos/${repo}/actions/workflows/${e.workflow}/runs?event=schedule&per_page=20`);
  const runs = ((list && list.workflow_runs) || []).filter((r) => r && r.event === 'schedule').map((r) => r.created_at);
  return { switchValue, state: wf.state, runs, createdAt: wf.created_at };
}

/**
 * The whole flow. gh = { get(path, {allow404}), post, patch }. readOnly = no issue calls at all.
 * Returns { results, keys, action, issue, exitCode } (no body text: the log prints one line per entry).
 */
async function run({ cfg, repo, runId, now, switches = {}, assignee = '', gh, serverUrl = 'https://github.com', readOnly = false }) {
  if (!REPO_RE.test(String(repo))) throw new Error('bad repo');
  const results = [];
  for (const e of cfg.watch) results.push(evaluate(e, await collect(e, { gh, repo, switches }), now));
  const keys = results.filter((r) => PROBLEM.has(r.status)).map((r) => r.key).sort();
  if (readOnly) return { results, keys, action: 'read-only', issue: null, exitCode: keys.length ? 1 : 0 };

  const runUrl = `${serverUrl}/${repo}/actions/runs/${runId}`;
  const issues = await gh.get(`/repos/${repo}/issues?state=open&per_page=100&sort=created&direction=desc`);
  const open = (issues || []).find((i) => i && !i.pull_request && i.title === cfg.issueTitle && (!i.user || i.user.type === 'Bot')) || null;
  const action = plan(keys, open);
  const body = () => buildBody({ cfg, results, runUrl, repo, serverUrl, now });

  if (action === 'none') return { results, keys, action, issue: open ? open.number : null, exitCode: 0 };
  if (action === 'close') {
    await gh.post(`/repos/${repo}/issues/${open.number}/comments`, { body: `All watched schedules are on time again: ${runUrl}. Closing.` });
    await gh.patch(`/repos/${repo}/issues/${open.number}`, { state: 'closed', state_reason: 'completed' });
    return { results, keys, action, issue: open.number, exitCode: 0 };
  }
  if (action === 'refresh' || action === 'comment') {
    const text = body();
    if (action === 'comment') await gh.post(`/repos/${repo}/issues/${open.number}/comments`, { body: text });
    await gh.patch(`/repos/${repo}/issues/${open.number}`, { body: text });
    return { results, keys, action, issue: open.number, exitCode: action === 'comment' ? 1 : 0 };
  }
  // open: the label and the assignee are best effort — the issue itself must never fail on them
  try { await gh.post(`/repos/${repo}/labels`, { name: LABEL, color: 'd93f0b', description: 'SCHEDULE-WATCH: a scheduled workflow missed its window' }); } catch { /* exists */ }
  const who = ASSIGNEE_RE.test(String(assignee).trim()) ? String(assignee).trim() : '';
  const text = body();
  const attempts = [
    who ? { title: cfg.issueTitle, labels: [LABEL], assignees: [who], body: text } : null,
    { title: cfg.issueTitle, labels: [LABEL], body: text + (who ? '' : '\n\nUnassigned: the repository variable NIGHTLY_ALERT_ASSIGNEE is empty or not a user name.') },
    { title: cfg.issueTitle, body: text },
  ].filter(Boolean);
  let created = null;
  let lastErr = null;
  for (const a of attempts) {
    try { created = await gh.post(`/repos/${repo}/issues`, a); break; } catch (err) { lastErr = err; if (!(err && err.status === 422)) throw err; }
  }
  if (!created) throw lastErr || new Error('issue not created');
  return { results, keys, action, issue: created.number, exitCode: 1 };
}

/** the real GitHub REST client; one retry on 5xx / network; errors carry the HTTP status only */
function githubClient(token, apiUrl = 'https://api.github.com', fetchImpl = fetch, waitMs = 3000) {
  const req = async (method, p, body, { allow404 = false } = {}) => {
    for (let attempt = 1; ; attempt++) {
      let r;
      try {
        const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'ci-schedule-watch' };
        if (token) headers.Authorization = `Bearer ${token}`;
        r = await fetchImpl(apiUrl + p, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: 'follow' });
      } catch {
        if (attempt < 2) { await new Promise((res) => setTimeout(res, waitMs)); continue; }
        const e = new Error(`GitHub API ${method} network error`); e.status = 0; throw e;
      }
      if (r.status === 404 && allow404) return null;
      if (r.status >= 500 && attempt < 2) { await new Promise((res) => setTimeout(res, waitMs)); continue; }
      if (!r.ok) { const e = new Error(`GitHub API ${method} HTTP ${r.status}`); e.status = r.status; throw e; }
      return r.status === 204 ? null : r.json();
    }
  };
  return { get: (p, o) => req('GET', p, null, o), post: (p, b) => req('POST', p, b), patch: (p, b) => req('PATCH', p, b) };
}

/** the switches the config names, read from SW_<NAME> */
function switchesFromEnv(cfg, env) {
  const out = {};
  for (const e of cfg.watch) if (e.switch) out[e.switch] = String(env[`SW_${e.switch}`] || '').trim();
  return out;
}

function line(r) {
  const extra = r.status === 'disabled' ? ` (${r.state})` : r.slot ? ` slot ${r.slot}` : '';
  return `SCHEDULE-WATCH ${r.id}: ${r.status}${extra} · last ${r.last || 'none'}`;
}

module.exports = { cronIntervalMinutes, configProblems, loadConfig, latestDueSlot, evaluate, buildBody, plan, collect, run, githubClient, switchesFromEnv, line, LABEL, CONFIG_PATH };

if (require.main === module) {
  (async () => {
    const readOnly = process.argv.includes('--read-only');
    const cfg = loadConfig();
    let repo = process.env.GITHUB_REPOSITORY || '';
    if (!repo && readOnly) {
      // local read-only run: owner/name from this checkout's origin remote
      const url = require('child_process').spawnSync('git', ['config', '--get', 'remote.origin.url'], { encoding: 'utf8' }).stdout || '';
      repo = (/github\.com[/:]([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\s*$/.exec(url) || [])[1] || '';
    }
    const token = readOnly ? '' : process.env.GH_TOKEN;
    if (!readOnly && !token) throw new Error('GH_TOKEN missing');
    const r = await run({
      cfg,
      repo,
      runId: process.env.GITHUB_RUN_ID,
      now: Date.now(),
      switches: switchesFromEnv(cfg, process.env),
      assignee: process.env.NIGHTLY_ALERT_ASSIGNEE || '',
      gh: githubClient(token, process.env.GITHUB_API_URL || 'https://api.github.com'),
      serverUrl: process.env.GITHUB_SERVER_URL || 'https://github.com',
      readOnly,
    });
    for (const x of r.results) console.log(line(x));
    console.log(`SCHEDULE-WATCH: ${r.keys.length} problem(s) → ${r.action}${r.issue ? ` issue #${r.issue}` : ''} · exit ${r.exitCode}`);
    process.exit(r.exitCode);
  })().catch((e) => {
    console.error(`SCHEDULE-WATCH ERROR: ${String(e && e.message).replace(/[^\x20-\x7e]/g, '').slice(0, 160)}`);
    process.exit(1);
  });
}
