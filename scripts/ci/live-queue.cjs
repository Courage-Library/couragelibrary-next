#!/usr/bin/env node
/**
 * LIVE-QUEUE-1 (owner, 2026-12-02): live runs of ci-gates (nightly schedule + manual dispatch) QUEUE first-in-first-out —
 * they never overlap and never cancel each other.
 * Why not a shared `concurrency` group: GitHub keeps at most ONE pending run per group and a newer run REPLACES (cancels)
 * an older pending one, so a dispatch could cancel a waiting nightly (and a push could cancel a waiting dispatch). So each
 * live run has its own group (nothing is ever replaced) and this job — the first job the live jobs depend on — waits
 * while an OLDER live run of this workflow is not finished, polling the Actions API read-only (GITHUB_TOKEN, actions:
 * read). Push runs are ignored (they touch no database). It never proceeds blind: after the cap, or after repeated API
 * errors, it FAILS (the live jobs are skipped and the nightly alert reports it) — overlapping is never the fallback.
 * Output (public repository): run ids / numbers / events / statuses only.
 * Gate: scripts/test_ci_live_queue.cjs.
 */
const LIVE_EVENTS = new Set(['schedule', 'workflow_dispatch']);
const POLL_MS = 60 * 1000;
const CAP_MS = 170 * 60 * 1000;
const MAX_API_ERRORS = 5;

/** Pure: the older live runs that are not finished (this run waits for them). */
function blockersFor(runs, me) {
  return (runs || []).filter((r) => r && r.id !== me.id && LIVE_EVENTS.has(r.event) && r.status !== 'completed' && Number(r.run_number) < Number(me.run_number));
}

async function api(path, { token, repo, fetchImpl }) {
  const res = await fetchImpl(`https://api.github.com/repos/${repo}${path}`, { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' } });
  if (!res.ok) throw new Error(`api ${res.status}`);
  return res.json();
}

/** The wait loop; everything injectable for the gate (fetch, clock, sleep, log). Resolves 0 = go, 1 = fail. */
async function waitForTurn({ token, repo, runId, workflowFile = 'ci-gates.yml', fetchImpl = fetch, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log, pollMs = POLL_MS, capMs = CAP_MS } = {}) {
  if (!token || !repo || !runId) {
    log('LIVE-QUEUE FAIL missing GITHUB_TOKEN / GITHUB_REPOSITORY / GITHUB_RUN_ID');
    return 1;
  }
  const ctx = { token, repo, fetchImpl };
  const start = now();
  let errors = 0;
  let me = null;
  for (;;) {
    try {
      if (!me) me = await api(`/actions/runs/${runId}`, ctx);
      const page = await api(`/actions/workflows/${workflowFile}/runs?per_page=100`, ctx);
      errors = 0;
      const blockers = blockersFor(page.workflow_runs, me);
      if (blockers.length === 0) {
        log(`LIVE-QUEUE GO run #${me.run_number} (${me.event}) after ${Math.round((now() - start) / 1000)} s`);
        return 0;
      }
      log(`LIVE-QUEUE WAIT run #${me.run_number} (${me.event}) behind ${blockers.map((b) => `#${b.run_number} ${b.event} ${b.status}`).join(', ')}`);
    } catch (e) {
      errors++;
      log(`LIVE-QUEUE API-ERROR ${errors}/${MAX_API_ERRORS} (${String(e && e.message).slice(0, 40)})`);
      if (errors >= MAX_API_ERRORS) {
        log('LIVE-QUEUE FAIL the Actions API keeps failing — not starting blind (no overlap)');
        return 1;
      }
    }
    if (now() - start + pollMs > capMs) {
      log(`LIVE-QUEUE FAIL an older live run is still running after ${Math.round(capMs / 60000)} min — not starting (no overlap)`);
      return 1;
    }
    await sleep(pollMs);
  }
}

module.exports = { blockersFor, waitForTurn, LIVE_EVENTS, POLL_MS, CAP_MS, MAX_API_ERRORS };

if (require.main === module) {
  waitForTurn({ token: process.env.GITHUB_TOKEN, repo: process.env.GITHUB_REPOSITORY, runId: process.env.GITHUB_RUN_ID }).then((code) => process.exit(code));
}
