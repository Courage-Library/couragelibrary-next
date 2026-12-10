#!/usr/bin/env node
/**
 * OPS-LEAN-1 B1 (owner, 2026-12-08 — Supabase egress): the NIGHTLY live suite is skipped when main has not changed since
 * the last nightly that really ran AND was green. Strict rules:
 *   - only the nightly schedule can skip; a manual dispatch (a release's live run) always runs
 *   - the reference is the most recent nightly that RAN its live jobs (an earlier skipped nightly is passed over, never
 *     used as the reference); it must be fully green: live-journeys, live-serial and every live-gates shard (≥ 5; CI-LEAN-2: + dbtail) =
 *     success, none skipped. A red / cancelled / partial last nightly → run
 *   - skip only when that nightly's head SHA equals this run's SHA (a skipped nightly never stands for another SHA)
 *   - any doubt (API error, no reference within the last 30 nightlies, missing data) → RUN (fail safe: never skip blind)
 * Output (public repository): run ids, short SHAs and the decision only. Writes skip=true|false to $GITHUB_OUTPUT.
 * Gate: scripts/test_ops_lean1_ci.cjs (OPS-LEAN-1-CI).
 */
const fs = require('fs');

const LIVE_JOB = /^(live-journeys|live-serial|live-gates \([a-z]+, \d+\))$/;

/** Pure: did this run execute its live jobs, and were they all green? */
function classify(jobs) {
  const live = (jobs || []).filter((j) => j && LIVE_JOB.test(j.name || ''));
  if (live.length === 0 || live.every((j) => j.conclusion === 'skipped')) return 'skipped';
  const shards = live.filter((j) => /^live-gates /.test(j.name));
  const need = ['live-journeys', 'live-serial'];
  const green = need.every((n) => live.some((j) => j.name === n && j.conclusion === 'success'))
    && shards.length >= 5 && shards.every((j) => j.conclusion === 'success')
    && live.every((j) => j.conclusion === 'success');
  return green ? 'green' : 'red';
}

/**
 * Pure: the decision. `nightlies` = completed schedule runs, newest first, each { id, head_sha, jobs }.
 * Returns { skip, reason, ref } — skip only for event schedule + a green reference on exactly this SHA.
 */
function decide({ event, sha, nightlies }) {
  if (event !== 'schedule') return { skip: false, reason: `event ${event || 'none'} — only the nightly can skip` };
  if (!/^[0-9a-f]{40}$/.test(String(sha || ''))) return { skip: false, reason: 'no valid SHA for this run — run' };
  for (const r of nightlies || []) {
    const c = classify(r.jobs);
    if (c === 'skipped') continue; // a skipped nightly is never a reference
    if (c !== 'green') return { skip: false, reason: `last nightly that ran (run ${r.id}, ${String(r.head_sha).slice(0, 7)}) was not green — run`, ref: r };
    if (r.head_sha === sha) return { skip: true, reason: `main ${sha.slice(0, 7)} = last green nightly (run ${r.id}, ${r.head_sha.slice(0, 7)})`, ref: r };
    return { skip: false, reason: `main ${sha.slice(0, 7)} ≠ last green nightly (run ${r.id}, ${String(r.head_sha).slice(0, 7)}) — run`, ref: r };
  }
  return { skip: false, reason: 'no nightly that ran its live jobs found — run' };
}

async function api(p, { token, repo, fetchImpl }) {
  const res = await fetchImpl(`https://api.github.com/repos/${repo}${p}`, { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' } });
  if (!res.ok) throw new Error(`api ${res.status}`);
  return res.json();
}

/** Reads the last 30 completed nightlies (newest first) with their jobs; everything injectable for the gate. */
async function run({ token, repo, runId, sha, event, workflowFile = 'ci-gates.yml', fetchImpl = fetch, log = console.log, out = null } = {}) {
  let d;
  if (event !== 'schedule') d = decide({ event, sha, nightlies: [] });
  else {
    try {
      if (!token || !repo) throw new Error('missing token / repo');
      const page = await api(`/actions/workflows/${workflowFile}/runs?event=schedule&status=completed&per_page=30`, { token, repo, fetchImpl });
      const runs = (page.workflow_runs || []).filter((r) => String(r.id) !== String(runId));
      const nightlies = [];
      for (const r of runs) {
        const j = await api(`/actions/runs/${r.id}/jobs?per_page=100`, { token, repo, fetchImpl });
        nightlies.push({ id: r.id, head_sha: r.head_sha, jobs: j.jobs || [] });
        if (classify(nightlies[nightlies.length - 1].jobs) !== 'skipped') break; // the first nightly that ran decides
      }
      d = decide({ event, sha, nightlies });
    } catch (e) {
      d = { skip: false, reason: `API error (${String(e && e.message).replace(/[^\x20-\x7e]/g, '').slice(0, 40)}) — run (never skip blind)` };
    }
  }
  log(`${d.skip ? 'NIGHTLY-SKIP' : 'NIGHTLY-RUN'} ${d.reason}`);
  if (out) fs.appendFileSync(out, `skip=${d.skip ? 'true' : 'false'}\n`);
  return d;
}

module.exports = { classify, decide, run, LIVE_JOB };

if (require.main === module) {
  run({ token: process.env.GITHUB_TOKEN, repo: process.env.GITHUB_REPOSITORY, runId: process.env.GITHUB_RUN_ID, sha: process.env.GITHUB_SHA, event: process.env.GITHUB_EVENT_NAME, out: process.env.GITHUB_OUTPUT || null })
    .then(() => process.exit(0))
    .catch(() => {
      // fail safe: an unexpected error never skips the suite
      console.log('NIGHTLY-RUN unexpected error — run (never skip blind)');
      if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'skip=false\n');
      process.exit(0);
    });
}
