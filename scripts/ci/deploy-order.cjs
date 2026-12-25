#!/usr/bin/env node
/**
 * CI-COST-1 fix 1 (owner, 2026-12-25) — DEPLOY-ORDER: keeps production moving forward only.
 *
 * cloudflare-deploy.yml no longer starts on the push and polls (~16 billed minutes a deploy) for CI of the commit; it
 * starts when the ci-gates PUSH run of that commit has completed successfully (workflow_run). The CI gate itself is
 * unchanged (pre-promotion.cjs --wait-checks for exactly that sha, which now answers at once). One thing the push trigger
 * gave for free is lost with workflow_run: deploys queued in PUSH order. Now they queue in CI-FINISH order, so an earlier
 * commit whose CI finishes later (a docs-only push finishes in ~1 min) could be deployed after a newer one and move
 * production back. This job decides, before the deploy job, whether the commit may still be deployed:
 *
 *   workflow_dispatch                              → deploy (a manual redeploy / rollback of a sha on main is deliberate)
 *   production already serves a strict DESCENDANT  → SKIP (superseded: the newer commit holds every change of this one)
 *   anything else (same sha, older, unknown, API / network error) → deploy (exactly what the push trigger did)
 *
 * It never deploys a different commit and never skips on doubt: a skip needs GitHub's compare API to say, for this exact
 * pair, "the served commit is ahead of the payload by ≥ 1 commit and behind it by 0".
 * Output (public repository): short shas, the compare status and the decision only. Writes deploy=true|false to
 * $GITHUB_OUTPUT. Gate: scripts/ci/test_ci_cost1.cjs (CI-COST-1).
 */
const fs = require('fs');

const SHA40 = /^[0-9a-f]{40}$/;
const SHORT = /^[0-9a-f]{7,40}$/;

/** Pure: the version string /api/health reports (deployedVersion(): 7 lowercase hex, or dev / unknown). */
function servedFrom(body) {
  const v = body && typeof body === 'object' ? body.version : null;
  return typeof v === 'string' && SHORT.test(v) ? v : null;
}

/**
 * Pure: the decision. compare = GitHub's compare of base=payload … head=served ({ status, ahead_by, behind_by }) or null.
 */
function decide({ event, payload, served, compare }) {
  if (event === 'workflow_dispatch') return { deploy: true, reason: 'manual dispatch — always deploys the given sha' };
  if (event !== 'workflow_run') return { deploy: true, reason: `event ${event || 'none'} — not a CI-completion run; the deploy job decides` };
  if (!SHA40.test(String(payload || ''))) return { deploy: true, reason: 'payload is not a 40-hex sha — the deploy job refuses it' };
  if (!served) return { deploy: true, reason: 'served version unknown — deploy (never skip on doubt)' };
  if (payload.startsWith(served)) return { deploy: true, reason: `production serves ${served} = payload — deploy (as the push trigger did)` };
  if (!compare || typeof compare.status !== 'string') return { deploy: true, reason: `no compare answer for ${payload.slice(0, 7)}…${served} — deploy (never skip on doubt)` };
  const ahead = Number(compare.ahead_by);
  const behind = Number(compare.behind_by);
  if (compare.status === 'ahead' && Number.isInteger(ahead) && ahead >= 1 && behind === 0) {
    return { deploy: false, reason: `SUPERSEDED production serves ${served}, ${ahead} commit(s) newer than ${payload.slice(0, 7)} and containing it — skip` };
  }
  return { deploy: true, reason: `production ${served} vs payload ${payload.slice(0, 7)}: ${compare.status} — deploy` };
}

async function getJson(url, { headers = {}, fetchImpl, timeoutMs = 15000 }) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { headers, signal: ac.signal, redirect: 'manual' });
    if (!res.ok) throw new Error(`http ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

/** Everything injectable for the gate. */
async function run({ event, payload, base = 'https://couragelibrary.in', token, repo, fetchImpl = fetch, log = console.log, out = null } = {}) {
  let served = null;
  let compare = null;
  if (event === 'workflow_run' && SHA40.test(String(payload || ''))) {
    try {
      served = servedFrom(await getJson(`${base}/api/health`, { fetchImpl, headers: { 'cache-control': 'no-cache' } }));
    } catch (e) {
      log(`DEPLOY-ORDER served version not read (${String(e && e.message).replace(/[^\x20-\x7e]/g, '').slice(0, 40)})`);
    }
    if (served && !payload.startsWith(served) && token && repo) {
      try {
        const c = await getJson(`https://api.github.com/repos/${repo}/compare/${payload}...${served}`, {
          fetchImpl,
          headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
        });
        compare = { status: c.status, ahead_by: c.ahead_by, behind_by: c.behind_by };
      } catch (e) {
        log(`DEPLOY-ORDER compare not read (${String(e && e.message).replace(/[^\x20-\x7e]/g, '').slice(0, 40)})`);
      }
    }
  }
  const d = decide({ event, payload, served, compare });
  log(`${d.deploy ? 'DEPLOY-ORDER deploy' : 'DEPLOY-ORDER skip'} — ${d.reason}`);
  if (out) fs.appendFileSync(out, `deploy=${d.deploy ? 'true' : 'false'}\n`);
  return d;
}

module.exports = { decide, servedFrom, run };

if (require.main === module) {
  run({
    event: process.env.GITHUB_EVENT_NAME,
    payload: process.env.PAYLOAD_SHA,
    base: process.env.PROD_BASE_URL || 'https://couragelibrary.in',
    token: process.env.GITHUB_TOKEN,
    repo: process.env.GITHUB_REPOSITORY,
    out: process.env.GITHUB_OUTPUT || null,
  })
    .then(() => process.exit(0))
    .catch(() => {
      // fail open toward the old behaviour: an unexpected error deploys (the deploy job's own gates still run)
      console.log('DEPLOY-ORDER deploy — unexpected error (never skip on doubt)');
      if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'deploy=true\n');
      process.exit(0);
    });
}
