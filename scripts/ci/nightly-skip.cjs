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
 * CI-COST-1 fix 4 (owner, 2026-12-25) — a SECOND, narrower reason to skip, only when the rule above says "run":
 *   - the exact SHA of this nightly passed a FULL live dispatch that STARTED within the last 24 h: run conclusion success,
 *     every live job green (classify), run in THIS nightly's own mode: the dispatch's live-queue step-name marker
 *     "(admin_mfa=true|false)" must equal NIGHTLY_ADMIN_MFA, which the nightly computes with the same expression as the
 *     live jobs' ADMIN_MFA_REQUIRED (owner 2026-12-25: the skip rule follows the mode the nightly runs; a missing / other
 *     mode never counts; a check-claims-only dispatch never counts)
 *   - AND the last nightly that RAN its live jobs was green and started ≤ 46 h ago, so the next nightly that really runs
 *     is ≤ 72 h after it (46 h + 24 h + up to 2 h of GitHub schedule delay)
 *   - any doubt (API error, missing marker / start time, no reference nightly) → run
 * CI-COST-1 fix 3: the job live-build (the run's one production build) counts as a live job: a nightly whose build failed
 * is red, never "skipped".
 * Output (public repository): run ids, short SHAs and the decision only. Writes skip=true|false to $GITHUB_OUTPUT.
 * Gates: scripts/test_ops_lean1_ci.cjs (OPS-LEAN-1-CI), scripts/ci/test_ci_cost1.cjs (CI-COST-1).
 */
const fs = require('fs');

const LIVE_JOB = /^(live-build|live-journeys|live-serial|live-gates \([a-z]+, \d+\))$/;
/** CI-COST-1 fix 4 */
const DISPATCH_MAX_AGE_H = 24; // the dispatch started at most this long ago
const LAST_RAN_MAX_AGE_H = 46; // 72 h floor − 24 h until the next nightly − 2 h schedule delay
const MODE_MARKER = /\(admin_mfa=(true|false)\)/; // in the live-queue job's nightly-skip step name
const H = 3600 * 1000;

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
function decide({ event, sha, nightlies, dispatches, now, mode }) {
  const a = decideNightly({ event, sha, nightlies });
  if (a.skip || event !== 'schedule' || !/^[0-9a-f]{40}$/.test(String(sha || ''))) return a;
  const b = decideDispatch({ sha, nightlies, dispatches, now, mode });
  return b.skip ? b : { ...a, reason: `${a.reason}; ${b.reason}` };
}

/** Pure: did this dispatch run in the nightly's own mode (mode 'true' | 'false')? Only an explicit equal marker counts. */
function nightlyMode(jobs, mode) {
  if (mode !== 'true' && mode !== 'false') return false;
  const q = (jobs || []).find((j) => j && j.name === 'live-queue');
  const st = q && Array.isArray(q.steps) ? q.steps.map((x) => (x && x.name) || '').find((n) => MODE_MARKER.test(n)) : null;
  return st ? st.match(MODE_MARKER)[1] === mode : false;
}

/**
 * Pure: CI-COST-1 fix 4. dispatches = completed workflow_dispatch runs on this SHA, newest first, each
 * { id, head_sha, conclusion, run_started_at, jobs }; nightlies as for decideNightly (each with run_started_at).
 */
function decideDispatch({ sha, nightlies, dispatches, now, mode }) {
  if (mode !== 'true' && mode !== 'false') return { skip: false, reason: 'the nightly\'s own admin_mfa mode is unknown — run' };
  const t = Date.parse(now);
  if (!Number.isFinite(t)) return { skip: false, reason: 'no clock — run' };
  const ref = (nightlies || []).find((r) => classify(r.jobs) !== 'skipped');
  if (!ref) return { skip: false, reason: 'no nightly that ran its live jobs — run' };
  if (classify(ref.jobs) !== 'green') return { skip: false, reason: `last nightly that ran (run ${ref.id}) was not green — run` };
  const refAge = (t - Date.parse(ref.run_started_at)) / H;
  if (!Number.isFinite(refAge) || refAge < 0 || refAge > LAST_RAN_MAX_AGE_H) return { skip: false, reason: `last nightly that ran (run ${ref.id}) started ${Number.isFinite(refAge) ? refAge.toFixed(1) : '?'} h ago (> ${LAST_RAN_MAX_AGE_H} h: the 72 h floor) — run` };
  for (const d of dispatches || []) {
    if (!d || d.head_sha !== sha || d.conclusion !== 'success') continue;
    const age = (t - Date.parse(d.run_started_at)) / H;
    if (!Number.isFinite(age) || age < 0 || age > DISPATCH_MAX_AGE_H) continue;
    if (classify(d.jobs) !== 'green' || !nightlyMode(d.jobs, mode)) continue;
    return { skip: true, reason: `main ${sha.slice(0, 7)} passed full live dispatch run ${d.id} ${age.toFixed(1)} h ago (≤ ${DISPATCH_MAX_AGE_H} h, admin_mfa=${mode} = this nightly); last nightly that ran: run ${ref.id}, ${refAge.toFixed(1)} h ago (≤ ${LAST_RAN_MAX_AGE_H} h)`, ref: d };
  }
  return { skip: false, reason: `no full live dispatch of ${sha.slice(0, 7)} in this nightly's mode (admin_mfa=${mode}) within ${DISPATCH_MAX_AGE_H} h — run` };
}

/** Pure: OPS-LEAN-1 B1 (unchanged) — the same SHA as the last nightly that ran and was fully green. */
function decideNightly({ event, sha, nightlies }) {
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
async function run({ token, repo, runId, sha, event, workflowFile = 'ci-gates.yml', fetchImpl = fetch, log = console.log, out = null, now = new Date().toISOString(), mode = null } = {}) {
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
        nightlies.push({ id: r.id, head_sha: r.head_sha, run_started_at: r.run_started_at, jobs: j.jobs || [] });
        if (classify(nightlies[nightlies.length - 1].jobs) !== 'skipped') break; // the first nightly that ran decides
      }
      const dispatches = [];
      if (!decideNightly({ event, sha, nightlies }).skip && /^[0-9a-f]{40}$/.test(String(sha || ''))) {
        // CI-COST-1 fix 4: full live dispatches of exactly this SHA (newest first); jobs read only for recent green runs
        const dp = await api(`/actions/workflows/${workflowFile}/runs?event=workflow_dispatch&head_sha=${sha}&status=completed&per_page=20`, { token, repo, fetchImpl });
        for (const r of dp.workflow_runs || []) {
          if (r.head_sha !== sha || r.conclusion !== 'success') continue;
          const age = (Date.parse(now) - Date.parse(r.run_started_at)) / H;
          if (!(age >= 0 && age <= DISPATCH_MAX_AGE_H)) continue;
          const j = await api(`/actions/runs/${r.id}/jobs?per_page=100`, { token, repo, fetchImpl });
          dispatches.push({ id: r.id, head_sha: r.head_sha, conclusion: r.conclusion, run_started_at: r.run_started_at, jobs: j.jobs || [] });
        }
      }
      d = decide({ event, sha, nightlies, dispatches, now, mode });
    } catch (e) {
      d = { skip: false, reason: `API error (${String(e && e.message).replace(/[^\x20-\x7e]/g, '').slice(0, 40)}) — run (never skip blind)` };
    }
  }
  log(`${d.skip ? 'NIGHTLY-SKIP' : 'NIGHTLY-RUN'} ${d.reason}`);
  if (out) fs.appendFileSync(out, `skip=${d.skip ? 'true' : 'false'}\n`);
  return d;
}

module.exports = { classify, decide, decideNightly, decideDispatch, nightlyMode, run, LIVE_JOB, DISPATCH_MAX_AGE_H, LAST_RAN_MAX_AGE_H };

if (require.main === module) {
  run({ token: process.env.GITHUB_TOKEN, repo: process.env.GITHUB_REPOSITORY, runId: process.env.GITHUB_RUN_ID, sha: process.env.GITHUB_SHA, event: process.env.GITHUB_EVENT_NAME, out: process.env.GITHUB_OUTPUT || null, mode: process.env.NIGHTLY_ADMIN_MFA })
    .then(() => process.exit(0))
    .catch(() => {
      // fail safe: an unexpected error never skips the suite
      console.log('NIGHTLY-RUN unexpected error — run (never skip blind)');
      if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'skip=false\n');
      process.exit(0);
    });
}
