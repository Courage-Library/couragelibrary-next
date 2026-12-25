# CI-COST-1 — fewer billed Actions minutes, no gate removed (owner, 2026-12-25)

Source: REPO-PRIVATE-CHECK (25 Dec 2026). The last 30 days billed 23,383 Actions minutes (dispatch 61 %, nightly 16 %,
deploy 11 %, push 11 %). The owner approved fixes 1, 3 and 4. Fix 2 (crons → Cloudflare Cron Triggers) is backlog
CRON-TO-CF and ships with the payments go-live lane. Rules for all three: no gate removed, no `cancel-in-progress`
(LIVE-QUEUE-1), and negative controls for each. Gate: **CI-COST-1** (`scripts/ci/test_ci_cost1.cjs`, offline list,
43 negative controls).

## Fix 1 — the deploy starts after CI instead of waiting for it

| | Before | After |
|---|---|---|
| Trigger | `push` to main, then the job polls the CI check runs of the commit (`pre-promotion.cjs --wait-checks`, ≤ 25 min) | `workflow_run`: ci-gates `completed` on main. Job `order` runs only for a **successful push** run of main in this repository, or a dispatch |
| CI gate | step "Wait for CI of exactly this commit …" | **the same step, byte for byte** (same script, same four required checks, same sha). It answers at once now |
| Sha | `inputs.sha \|\| github.sha` | `inputs.sha \|\| github.event.workflow_run.head_sha`. In a workflow_run, `github.sha` is main's tip, so it is banned from the file |
| Queue | one group `cloudflare-deploy`, never cancelled | the same group, but only for runs that may deploy. A nightly / dispatch / failed-CI completion gets a per-run group, so it can never replace a pending deploy |

**Only a push run of main deploys (owner, 2026-12-25).** The deploy job, the `order` job and the deploy queue all use the
same condition, so the deploy job does not rely on `order` alone:

```
github.event_name == 'workflow_dispatch' || (
  github.event.workflow_run.event == 'push' &&
  github.event.workflow_run.conclusion == 'success' &&
  github.event.workflow_run.head_branch == 'main' &&
  github.event.workflow_run.head_repository.full_name == github.repository)
```

The deploy job adds `needs.order.outputs.deploy == 'true' &&` in front. Then the sha must prove it is on origin/main
(step "The commit is on main": full fetch, then `git merge-base --is-ancestor $PAYLOAD_SHA origin/main`, else FAIL) before
CI-CHECKS and before it is checked out. CI-COST-1 F1-7 runs the real expressions against 13 simulated events: a fork PR run,
a pull_request run from a branch or named main, pull_request_target, a push of another branch, a fork named main, failed,
cancelled, nightly, dispatch completion, a manual dispatch, and a superseded commit. Each event has a negative control for
dropping its part of the condition.

**Pull requests and forks:** no workflow has a `pull_request` or `pull_request_target` trigger. F1-8 pins this for every
file. Triggers are push / schedule / workflow_dispatch / workflow_run only. So no job a pull request can start exists, and
no secret is reachable from one. Fork runs would get no secrets and a read-only token anyway. The environments
`cf-deploy` and `ci-public` allow branch main only, and `ci-live` allows main and `mig/*`. The default token is read-only,
and forks are allowed but there are none. **Cache:** only ci-gates writes it (push / schedule / dispatch). A pull-request
run's caches would be scoped to `refs/pull/N/merge`, and a `workflow_run` run cannot create or overwrite caches in main's
scope (GitHub docs, dependency caching). Entries are immutable, and the key carries this run's id, so no other run's build
can be restored.

**Push order is kept:** workflow_run queues in CI-*finish* order. A docs-only push finishes CI in about a minute, so it could
overtake an earlier code push. Job `order` (`scripts/ci/deploy-order.cjs`) reads `/api/health` anonymously and asks
GitHub's compare API. It skips **only** when production already serves a strict descendant (ahead ≥ 1, behind 0). The
same commit, an older one, unknown, or any error all deploy, as the push trigger did. A dispatch always deploys.

**Difference to know:** a push run that is rerun and turns green now starts its deploy by itself. Before, the deploy had
already failed at its CI gate and needed a manual dispatch.

Measured before: the CI-CHECKS wait averaged **17.5 min** a deploy (median 18.1 min, last 40 deploys). The deploy job
averaged 24.5 billed minutes. Expected after: about −16.5 billed minutes a deploy (the wait, less ~1 min for `order`).

## Fix 3 — one production build per live run

Every live job (live-journeys, the 4 live-gates shards, live-gates-tail) ran its own `npm run build`: 6 builds a run,
81–146 s each (dispatch 51709974632: 692 s in total). Their job env blocks, the steps before the build and the build
command were identical. The gate keeps it so.

- New job **`live-build`** (behind the live queue + nightly skip, `ci-live`): the same steps and the same build step, then
  `actions/cache/save` of `.next` without `.next/cache`, under the key `live-next-<run_id>-<sha>`.
- live-journeys / live-gates / live-gates-tail: `actions/cache/restore` with that **exact** key (no restore-keys), right
  before the unchanged build step. That step now runs only on a miss, so a cache outage builds exactly as before.
- **Env:** `live-build` carries only the 6 values the build can read (3 `NEXT_PUBLIC_*`, service role, DB URL,
  `ADMIN_MFA_REQUIRED`), each with the same expression as the live jobs. The other 9 (QA passwords, QA TOTP secrets,
  `E2E_*`) are read by no app file. CI-COST-1 F3 scans all app code and allows only the two known dynamic readers
  (fixed name tables). So the TOTP secrets stay only in the jobs that sign in (AUTH-HARDEN-1 H-12). The CA-certificate
  step is left out: it only writes `PROD_CA_PATH`, which no app file reads.
- The Actions cache, never an artifact: the repository is public, and anyone signed in could download an artifact.
- live-build counts as a live job: the nightly alert waits for it, and nightly-skip treats a failed build as red.

Expected: about −6 billed minutes a live run (to be measured on the proof dispatch). Wall-clock: shards start after the
one build (≈ +1–2 min) instead of building in parallel.

## Fix 4 — the nightly also skips after a full live dispatch of the same commit

OPS-LEAN-1 (skip when main equals the last green nightly) is unchanged. New, only when that rule says "run":

- exactly this SHA passed a **full** live dispatch that **started ≤ 24 h ago**: run conclusion success, every live job
  green (live-build, journeys, serial, ≥ 5 shards), and run in **the mode this nightly runs**. The nightly computes its
  own mode (`NIGHTLY_ADMIN_MFA`) with the same expression as the live jobs' `ADMIN_MFA_REQUIRED`. A dispatch counts only
  when the marker at the end of its live-queue "Nightly skip …" step name is equal; the API shows no inputs, so the marker
  carries the mode. Today a schedule gets no inputs, so **the nightly runs `admin_mfa=false`**, while production runs
  `ADMIN_MFA_REQUIRED=true` (wrangler.jsonc). So today only an `admin_mfa=false` dispatch can skip a nightly. If the
  nightly is moved to `true`, the skip rule follows by itself. Unknown mode, no marker, or a check-claims dispatch never
  counts;
- **and** the last nightly that ran its live jobs was green and started ≤ 46 h ago. So the next real nightly is ≤ 72 h
  after it: 46 h + 24 h + up to 2 h of GitHub schedule delay. CI-COST-1 F4-2 simulates 30 nights with a new SHA and a
  green dispatch every day: the largest gap between real nightlies is 49.2 h;
- any doubt (API error, no marker, no reference) → run.

Replay of the last 30 days: 3 of 31 nightlies would have been skipped (408 billed minutes). Main usually moves after a
release dispatch, so the saving is modest by design.

## Proof after "release"

1. The offline list (`OFFLINE-LOCAL: N/N`) and the four server-checks modes, locally.
2. Push. The **push run** must be green, and the **deploy must start from its completion** (event `workflow_run`):
   `order` logs `DEPLOY-ORDER deploy — production serves <old> … behind — deploy`, and CI-CHECKS passes at once.
3. **One** live dispatch (`live=true, admin_mfa=true`, owner 2026-12-25: the mode production runs). It cannot make the next nightly skip while the nightly runs `false`. `live-build` saves the build, and every live job's restore hits
   (`cache-hit`), so their BUILD step is skipped. The live gates pass with the pinned counts
   (`scripts/ci/compare-gate-counts.cjs`). The live-queue step name shows `(admin_mfa=true)`.
4. Report billed minutes per run against the numbers above.
