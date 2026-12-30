# SCHEDULE-WATCH — Step 0 + build (owner brief 30 Dec 2026; backlog SCHEDULE-WATCH)

Goal: tell the owner when a scheduled workflow misses its window. Owner windows: ci-gates nightly late > 8 h,
account-erase late > 8 h, payments-reconcile no run in 2 h, payments-emails no run in 3 h, future ca-sync no run in 6 h
(only while its switch is on). Built offline in worktree `C:/cl-schedule-watch`, branch `ci/schedule-watch` on main
9781bc75. **Nothing pushed. Workflow changes wait for the owner's named OK (§4).**

## 1. Step 0 — how scheduling and alerting work today

| Workflow | Schedule (UTC) | Switch (repository variable) | State 30 Dec |
|---|---|---|---|
| `ci-gates.yml` (live nightly) | `0 21 * * *` | none (NIGHTLY-SKIP inside) | runs |
| `account-erase.yml` | `30 21 * * *` | `ACCOUNT_ERASE_ENABLED` | off: every scheduled run "skipped" |
| `payments-reconcile.yml` | `*/15 * * * *` | `PAYMENTS_RECONCILE_ENABLED` | off: every scheduled run "skipped" |
| `payments-emails.yml` | `7 * * * *` | `PAYMENTS_EMAILS_ENABLED` | off: every scheduled run "skipped" |
| `ca-sync.yml` (CA-8.1, former CA-7.5b) | every 3 h at :23 (`23 */3 * * *`) | `CA_SYNC_ENABLED` | built by CA-8.1; off until the owner turns both switches on |
| Worker Cron Trigger (Cloudflare, not GitHub) | `30 20 * * *` finalize-attempts | none | logs only |

A switched-off job still creates a scheduled **run**: GitHub fires the schedule, and the job's `if:` skips it. So "did the
schedule fire" can be measured today, switches off, for free.

**Alert paths that exist:**
- `nightly-alert` job (NIGHTLY-ALERT-1): one issue "Nightly live run red". It runs **inside** the nightly, so a nightly
  that never starts never alerts.
- GitHub's failure e-mail: only for a run that exists and fails. It goes to the user who last changed the workflow's
  cron (schedule) or who triggered the run.
- **Nothing alerts on a run that never happens.** That is the 28 Dec gap.

**Measured (GitHub API, read-only, scheduled runs only):**

| Workflow | Slots a day | Runs a day (last 14 d) | Gap between runs p50 / p90 / max | Lateness of the daily run |
|---|---|---|---|---|
| payments-reconcile | 96 | 4.1 | 5.5 h / 7.6 h / 9.8 h | — |
| payments-emails | 24 | 3.9 | 6.2 h / 8.0 h / 10.9 h | — |
| account-erase | 1 | 1 | — | 3.5–6.4 h (6 runs since 24 Dec) |
| ci-gates nightly | 1 | 1 | — | last 14 d 2.7–6.4 h; 1–16 Dec often 8–24 h |

**Replay:** the built watcher was run over the real history, with checks every hour and every switch on.

| Entry | 30 days: hours in alert / alert events | 14 days |
|---|---|---|
| ci-gates nightly (8 h) | 76 h / **12** (all 1–16 Dec) | 4 h / 1 |
| account-erase (8 h) | 0 real (one event is the day before the workflow existed) | 0 |
| payments-reconcile (2 h) | 543 of 720 h / **88** | 219 of 336 h / 57 |
| payments-emails (3 h) | 470 of 720 h / **81** | 174 of 336 h / 52 |

**What this means for the design:**
1. **GitHub's scheduler is what fails, so a watcher that only uses that scheduler fails with it.** An hourly GitHub cron
   gets about 4 runs a day here (payments-emails proves it). So the watcher **also** runs on every completed ci-gates
   run on main (push, nightly, dispatch), which does not depend on the scheduler. On 28 Dec, during the reconcile gap
   (14:52Z–00:06Z), main was pushed at about 17:45Z, 20:00Z and 20:22Z. Each push would have run the watcher.
2. **2 h / 3 h windows for payments cannot be met by GitHub schedules on this repository.** It would alert about 4
   times a day each. So the two payments entries are watched only while their own switch is on (decision D1). Once
   switched on, those alerts are real: that is the case for CRON-TO-CF (crons → Cloudflare Cron Triggers), which
   the backlog already ties to payments go-live.
3. **Still blind** if neither a schedule nor a push happens. Only a host outside GitHub closes that gap (D4).
4. **Cost** (CI-COST-1): one job, ≤ 1 billed minute (sparse checkout of `scripts/ci`, no npm). Roughly 4 scheduled runs
   a day as measured, plus one per ci-gates run on main (≈ 5–8 a day). That is about 300 billed minutes a month, ~1.3 %
   of the 23,383 measured in CI-COST-1. The upper bound, if GitHub ran every hourly slot, is 720 + the pushes.

## 2. Build

| File | What |
|---|---|
| `scripts/ci/schedule-watch.json` | **the one file with every window** (ids, workflow, kind, cron, hours, switch, future) |
| `scripts/ci/schedule-watch.cjs` | the watcher: config check, pure evaluation, GitHub client, issue flow; `--read-only` for a local look |
| `.github/workflows/schedule-watch.yml` | the host: hourly `41 * * * *` + ci-gates completion on main + manual dispatch |
| `scripts/ci/test_schedule_watch.cjs` | offline gate **SCHEDULE-WATCH** (SW-1..SW-11), in the ci-gates offline list |

**Rules:**
- `daily`: the run for the latest slot whose window has ended (slot + lateHours ≤ now) must have been created in
  [slot, slot + 24 h). Otherwise the status is **missed**, keyed by the slot date, so each missed day is a new alert.
- `gap`: some scheduled run was created within gapHours. Otherwise **gap**.
- Both kinds:
  - **never** if the workflow has no scheduled run and is older than its window. A workflow that is newer than its
    window counts as **new**, which is fine.
  - **disabled** if GitHub has disabled the workflow. GitHub does this to schedules after 60 days without repository
    activity, which matters when the owner pauses work.
  - **no-workflow** if the file has gone.
  - **off** while the entry's switch is not exactly `true`. No API call is made then.
- A run counts whatever its conclusion: a skipped job still proves the schedule fired.

**Alert flow** (the same channel as the red nightly):

| Now | Open issue | Action | Run |
|---|---|---|---|
| problems | none | open "Scheduled workflow missed its window", label `schedule-late`, assigned to `vars.NIGHTLY_ALERT_ASSIGNEE` | **fails** → GitHub e-mail |
| problems, one is new | yes | comment + refresh the body | **fails** → e-mail |
| same problems | yes | nothing | green (no hourly e-mail for one problem) |
| fewer problems | yes | refresh the body | green |
| none | yes | comment "on time again", close | green |
| API error | — | — | **fails** (a watcher that cannot look is not green) |

**Public repository:** the issue text is config values, ISO times, the workflow state word and fixed sentences only.
Nothing from logs or the environment. SW-8 checks every line against the allowed shapes.

**Local read-only proof (29 Dec ~23:20Z = 30 Dec IST; repeated after the grace fix, same result):**
- `node scripts/ci/schedule-watch.cjs --read-only`: nightly ok (28 Dec slot, run 29 Dec 03:19:42Z), account-erase ok
  (03:53:04Z), payments ×2 and ca-sync off, schedule-watch no-workflow (not pushed yet).
- With every switch forced on: payments-emails **gap** (last run 18:43:54Z), which matches the replay.

**Gate SCHEDULE-WATCH** (11 tests, no network; fake API data):
- on time, late but inside the window, missed, exact boundary, never, new
- switch off (6 values that are not `true`), future file absent with its switch off and on
- disabled_inactivity / disabled_manually
- the issue paths: open, comment, nothing, refresh, close, a human's issue with the same title, refused assignee or
  label
- the text shapes; client retry, 404 and status-only errors
- the CLI exits 1 without a token or with a broken config
- 12 config, 3 pin and 17 workflow negative controls

## 3. Owner decisions

- **D1 (recommended: yes):** payments-reconcile and payments-emails are watched only while `PAYMENTS_RECONCILE_ENABLED`
  / `PAYMENTS_EMAILS_ENABLED` is `true`. The brief gated only ca-sync. Without the switch they would alert ~4 times a day
  each now, while their jobs do nothing. To watch them always, delete the two `"switch"` keys in `schedule-watch.json`.
- **D2:** nightly window 8 h (the owner's number). Over the last 14 days it would have alerted once. Over 1–16 Dec it
  would have alerted 12 times, when the nightly started 8–24 h late.
- **D3 (recommended: yes):** the run fails (e-mail) only when the issue opens or gets a new problem, not every hour.
- **D4 (later, with CRON-TO-CF):** a watcher outside GitHub, a Cloudflare Cron Trigger in the Worker using the same
  `schedule-watch.cjs` logic. It needs a fine-grained GitHub token (actions: read, issues: write, this repository only)
  as a Worker secret, which the owner would create. Not built.
- **D5:** the ci-gates completion trigger is added beyond the brief's hourly schedule (reason: §1 point 1).

## 4. Workflow changes that need the owner's named OK (exactly these two)

1. **New** `.github/workflows/schedule-watch.yml`:
   - `on:` `schedule` `41 * * * *` · `workflow_run` `workflows: [ci-gates]`, `types: [completed]`, `branches: [main]` ·
     `workflow_dispatch`
   - `permissions: {}` at the top; job `watch` only: `actions: read`, `issues: write`
   - `concurrency: schedule-watch`, `cancel-in-progress: false`; `timeout-minutes: 3`; `ubuntu-24.04`
   - guard `if: github.event_name != 'workflow_run' || github.event.workflow_run.head_repository.full_name == github.repository`
   - steps:
     - `actions/checkout@3d3c42e5…` (v7.0.1, `persist-credentials: false`, `sparse-checkout: scripts/ci`)
     - `actions/setup-node@949feb24…` (v7.1.0, node 20.19.4)
     - `node scripts/ci/schedule-watch.cjs` with env `GH_TOKEN: ${{ github.token }}`,
       `NIGHTLY_ALERT_ASSIGNEE: ${{ vars.NIGHTLY_ALERT_ASSIGNEE }}`, and `SW_PAYMENTS_RECONCILE_ENABLED`,
       `SW_PAYMENTS_EMAILS_ENABLED`, `SW_CA_SYNC_ENABLED` from the same-named `vars`
   - no secret; no new variable
2. `.github/workflows/ci-gates.yml`: **+1 line** in the offline list, after NIGHTLY-ALERT:
   `q SCHEDULE-WATCH node scripts/ci/test_schedule_watch.cjs || fail=1`

No other workflow changes. Reconcile, emails, account-erase, deploy and the live jobs are untouched.

**Pin, not a workflow (named for the OK as well):** `scripts/ci/ci-speed1-gate-pin.json` `offline_added` +
`"SCHEDULE-WATCH"`. CI-SPEED-1-B B-8 fails on any offline gate that is not in the pin, and did so in the first local run
(281/282). It is the same one-name addition earlier lanes made, e.g. PASSAGE-GROUPS-P2B. No live count changes.

**SPEED-RULES-1:** CI-only change, no database or auth. So: offline list + green push run + green deploy, no live
dispatch. **Proof after the push:**
- one manual run of schedule-watch: expect every entry ok/off/new, and no issue
- then the first ci-gates-triggered run and the first scheduled run show up in its run list
