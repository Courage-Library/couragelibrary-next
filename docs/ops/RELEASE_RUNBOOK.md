# Release runbook (every push to main)

The per-release checklists (`RELEASE_HOME_1.md`, …) add their own steps; these rules apply to every push.

## Before every push — OFFLINE-LOCAL-1 (owner process fix, 2026-11-03)

**HEAVY-LOCK (owner, 2026-12-28; HEAVY-LOCK-RACE, 2027-01-01):** run every heavy job below (the offline list, a
build, the server checks, fixture / screenshot / E2E builds) through `node scripts/ci/heavy-lock.cjs --lane <LANE>
--kind offline|build -- <command>`, never with a hand-made lock file. It takes one of the 2 machine slots (a build also
needs no other build and ≥ 1.5 GB free), creates its lock with an exclusive create and re-counts the folder; when two
lanes collided it deletes its own lock and retries after a random backoff (at 14:56:14Z on 1 Jan two hand-made BUILD
locks were taken at once: 3 heavy jobs, 2 builds). `--status` shows the slots. **Local server checks
(LOCAL-BUILD-HEAP, owner named OK 2027-01-02):** `server-checks-local.cjs` takes a `kind=exclusive` lock itself (the
whole machine: it waits until no other lock is held, and every other acquirer waits while it is held) — run it
directly, not inside another slot (it refuses). While it waits it writes `<LANE>.pending-exclusive`; new offline /
build acquirers wait while that marker exists, so it is not starved (EXCLUSIVE-STARVATION, owner named OK 2027-01-02;
stale rule as for locks). Its build gets `--max-old-space-size=3072` only when ≥ 3 GB is free
at start, else Node's default as before; CI workflows and the deploy build are unchanged. Out of memory with the
machine exclusive is the laptop's RAM limit: stop and report. Gate: RELEASE-TRAIN-2 HL-1–HL-9.

1. Stage every new file first (several gates scan tracked files only).
2. Run exactly the CI offline list, parsed from the workflow:

   ```bash
   node scripts/ci/run-offline-local.cjs
   ```

   It runs every gate of the "Offline gates" step of `.github/workflows/ci-gates.yml` (TSC and LINT included).
   It does not skip anything by name and keeps no hand-written list. A gate line it cannot parse fails the run.
   Push only on `OFFLINE-LOCAL: N/N passed`.
3. **Replaced functions (owner rule, 2026-11-03):** when a migration replaces or changes a database function, run
   locally, before pushing, every live gate that calls that function. They run with real roles and roll back. To find
   them, search for the function name:

   ```bash
   grep -l "fn_name" scripts/live/*.cjs scripts/*.cjs scripts/db/*.cjs
   ```

   Run each gate it lists. If the migration is not applied yet, use `--pre`.
   **Why:** COURSE-UX-1 migration 136 replaced `fn_lesson_progress_save`. `CA5-COURSES-LIVE` still expected the old
   rule, and only the CI dispatch (41628887562) caught it.
   **Earlier migrations too (owner rule, 2026-11-14):** after applying migration N, also run every live DB gate that
   touches objects of EARLIER migrations that N references or depends on, not just N's own gate. A gate that rolls back
   its own migration is always included (`docs/database/MIGRATION_RUNBOOK.md` §4, EARLIER-GATES and ROLLBACK-CHAIN).
   **Why:** 139 added a CHECK on 138's `fn_outline_lines_valid`; SYLLABUS-MAP-B1-LIVE's rollback check then failed in
   CI dispatch 43579487271.
4. **Page smokes (owner rule, 2026-11-14):** whenever a page's UI text or structure changes, run the admin and student
   page smokes locally against a production build before pushing (`npm run build`, then
   `node scripts/live/with-server.cjs --port=3100 -- "node scripts/smoke/signed-in-smoke.cjs admin-pages http://localhost:3100" "node scripts/smoke/signed-in-smoke.cjs student-pages http://localhost:3100"`).
   **Why:** PAY-1 B1 renamed the `/admin/payments` heading; SMOKE-ADMIN-PAGES still expected the old one, and only CI
   dispatch 43621861577 caught it.
5. **Server checks (LOCAL-SERVER-CHECKS-POLICY, owner 2027-01-02; replaces the local-first rule of 2026-11-24):**
   Local server checks are optional for every lane. The proof before main moves is the `prepush-server-checks` job
   green on the exact commit (item 5c; same job as push CI: 4 GB heap, all four modes, ROUTE-JS-BUDGET); push CI's
   `server-checks` on main (`cloudflare-deploy.yml` waits for it) is the second check. A failure in either = STOP
   (after the push: main red and frozen, no rerun without the owner's OK). UI lanes still build locally for screenshots
   (fixture build; 3 GB heap only if free, exclusive lock). A lane that does run them locally uses the steps below.
   **One command (ROUTE-BUDGET-STABLE-KEY, 2026-12-21):** `node scripts/ci/server-checks-local.cjs` — the job's own env
   (read from the workflow), the fixed CI-only server-action key, the build and every check in CI order
   (`--no-build --build-log=<file>` reuses a build; `--port=<n>` if 3300 is busy). The manual steps below stay valid.
   On a fresh `npm run build` (output saved as `BUILD_LOG`), with `NODE_OPTIONS="--require ./scripts/live/supabase-blackhole.cjs"`
   and `WS='node scripts/live/with-server.cjs --port=3300 --health-path=auth/login --gate-timeout=300'`:
   1. flags OFF, Supabase refused: `BUILD_LOG=<log> AUTH1_BLACKHOLE=refuse $WS --` AUTH1-2B2-PROBE-OFF,
      AUTH1-2B1-PROBE-OFF, BRAND2-PROBE (each `node scripts/test_… --probe`)
   2. flags ON with the CI test keys (`AUTH_CAPTCHA_ENABLED=true`, Turnstile test key, `AUTH_GOOGLE_ENABLED=true`, the CI
      test client id), Supabase refused: AUTH1-2B2-PROBE-ON, AUTH1-2B1-PROBE-ON
   3. `AUTH1_BLACKHOLE=refuse`: AUTH1-RESILIENCE-REFUSE (`node scripts/test_auth1.cjs --resilience=refuse`)
   4. `AUTH1_BLACKHOLE=hang`: AUTH1-RESILIENCE-HANG (`--resilience=hang`)
   Copy the exact commands from the workflow's server-checks step; report any local-only difference (e.g. a BRAND2 P-07
   route budget that differs from CI) instead of ignoring it.
   **Never call a failure "local-only" without proof (owner rule, 2026-12-07):** before you call a local gate failure
   local-only, look up the same gate in the last CI run of main (`gh run list --workflow ci-gates.yml --branch main`,
   then that run's log). It is local-only only if CI passed it **on the same code**: compare the numbers (e.g. the P-07
   kB value), not just PASS/FAIL. If the branch changes what the gate measures, treat the failure as real until the
   push run says otherwise. **Why:** RELEASE-1 — BRAND2 P-07 (learn routes 111 kB > 110) was reported as a local Windows
   difference; the push run 47798569893 failed on it in CI too and the deploy could not start (PERF-LEARN-TRIM).
   **Why:** AUTH-UX-1 push run 45261736991 failed server-checks (AUTH1-2B1 P-02, BRAND2 P-04 / P-05 still pinned the
   old auth markup); the offline list cannot see these probes. The deploy gate held production, but a release was lost.
5b. **Live page gates locally (owner rule, 2026-12-02):** Before asking to push a page/markup change, also run the live
   page gates that can run locally (LANDING1-PAGES, axe/contrast probes, NAV/FOOTER pages) against a real-data local
   build — except FOOTER-1 pages, which needs an `EXAM_UX_FIXTURE=1` build (its fixtures; its G-0 preflight stops otherwise).
   **Why:** LANDING-2 (a39ec33) re-pointed only the offline halves of its gates; the live dispatch 46818694697 then failed
   UX2A-LIVE (L-10 still pinned v1 markup; L-13 a real axe contrast failure on the footer signature) and LANDING1-PAGES
   (the language switch moved into the globe menu) — production already ran the page.
5c. **PREPUSH — worker size before main moves (owner, 2026-12-31, WORKER-SIZE-PREPUSH):** for every release with code
   changes, after the offline list and BEFORE pushing main, run
   `node scripts/ci/prepush.cjs --lane <lane>` on the exact commit to be pushed. It pushes `prepush/<lane>`, waits
   for `.github/workflows/prepush.yml` (only copies of ci-gates' `scope` + `worker-probe` + `server-checks`: the
   OpenNext build, WORKER-SIZE and WORKER-SIZE-RATCHET exactly as push CI and the deploy measure them, and — PREPUSH-SERVER-
   CHECKS, owner 2027-01-02 — the server checks as push CI runs them (needs only scope, so beside the worker probe; no
   failure-log artifact); no secrets, no DB, no deploy, ~8 min), prints the size lines and deletes the branch after a green run. A red run keeps the branch: stop and report.
   A `WARN  WORKER-SIZE-RATCHET` line (a bucket within 32 KiB of its limit) is info only — name it in the report.
   **Pushing a `prepush/<lane>` branch needs no "release" (owner rule, 2026-12-31); pushing main always does.**
   **Why:** the ratchet ran only after the push; MOCK-RULES 2a (33f0fa0f, deploy 52349614098) and RESIL-ACCESS (635120df,
   deploy 52953166815) reached main and then failed to deploy, 1 and 3 KiB over. The probe read 2–5 KiB low until it
   built with a fake Supabase URL of production's length (the deploy proves the length: PROBE-URL-LENGTH).
6. ~~Check that no CI dispatch is queued, because a push cancels a pending dispatch.~~ **Retired by LIVE-QUEUE-1
   (2026-12-02):** push runs have their own concurrency group per commit and can no longer cancel a waiting dispatch or
   nightly (see "Live runs queue" below).

**Why:** the COURSE-UX-1 push CI (41625360184) failed `LIVE-LOCK-SWEEP`, an offline gate. The earlier local run had
skipped it because its name contains "LIVE".

## Ship

- `git checkout main && git merge --ff-only <branch> && git push origin main`. Then wait for the push run and the `cloudflare-deploy` run to be green: it promotes only after CI is green (DEPLOY-GATE-1, below).
- **When a live dispatch is needed (SPEED-RULES-1, owner rule 2026-11-14):**
  - The release touches the database or migrations, auth, payments, security or RLS → run **one** `workflow_dispatch`
    with `live: true` on `main`, after the push run. Retry it once only for a network drop.
  - **OPS-LEAN-1 (owner, 2026-12-08 — Supabase egress): one live dispatch per release.** When it is red, rerun ONLY its
    failed jobs: `gh run rerun <run-id> --failed --repo Courage-Library/couragelibrary-next` — never a new full dispatch
    (a full live run re-reads the whole QA data set on 5 runners). The time-cap and SPEED-RULES-1 flake rules still
    decide what a red job means.
  - **Release train:** code-only lanes now release in a train with one push and at most one live dispatch — see
    "Release train (#141 v2)" below. (The first, hand-run train — ADMIN-BUTTONS-1 → ADMIN-SEC-1 → ADMIN-DATA-1, one
    batch dispatch after the last deploy — is history.)
  - **CI-COST-1: the nightly also skips after a full live dispatch of the same commit.** `nightly-skip.cjs` skips when
    exactly main's SHA passed a full live dispatch (run success, every live job green, run in **the nightly's own mode** —
    `NIGHTLY_ADMIN_MFA`, the live jobs' `ADMIN_MFA_REQUIRED` expression, today `false` for a schedule — compared with the
    marker at the end of the dispatch's live-queue step name) that started ≤ 24 h ago, **and** the last nightly that ran was green
    and started ≤ 46 h ago, so a real nightly still runs at least every 72 h. Logged as `NIGHTLY-SKIP … passed full live
    dispatch run <id> …`; any doubt runs the suite.
  - **CI-COST-1: one production build per live run.** The job `live-build` builds once and saves `.next` (no
    `.next/cache`) in the Actions cache under this run + sha; live-journeys / live-gates / live-gates-tail restore it with
    that exact key and build themselves only on a miss. Its env holds only the values the build can read (gate CI-COST-1
    F3 proves app code reads none of the others). Never an artifact (public repository).
  - **OPS-LEAN-1: the nightly skips an unchanged main.** `scripts/ci/nightly-skip.cjs` (in the `live-queue` job) skips
    the nightly live jobs when main's SHA equals the most recent nightly that RAN its live jobs and was fully green
    (live-journeys, live-serial, every live-gates shard). It logs `NIGHTLY-SKIP … (run <id>, <sha>)`. A skipped nightly
    is never a reference itself, a dispatch never skips, and any doubt (API error, no reference) runs the suite. The
    nightly alert treats a skipped run as neither green nor red.
  - **OPS-LEAN-1: FEEDBACK-1-LIVE runs alone** in the `live-serial` job, after live-gates and live-journeys (its FB-7
    DROP needs an exclusive lock on `auth.users`, which the parallel shards' QA-user writers hold). Never put it back
    into a parallel shard (gate OPS-LEAN-1-CI).
  - **OPS-LEAN-1: backups only before a DB write** (never before a smoke or a diagnosis).
  - A UI-, text- or CSS-only release → no dispatch. The offline list, a green push run and a green `cloudflare-deploy`
    run (staged 0 % smoke + post-promotion smoke) are enough.
  - If in doubt (a change reaches a server action, an API route, a database read or a guard), treat it as touching
    the database or security and run the dispatch.
  - **PINNED-GATES-1 (owner, 2026-12-06): before any migration's live dispatch**, search the live gates for pinned
    migration lists and pinned function definitions, and update them **in the same release**:
    `grep -ln "<NNN>_\|0001<NN>\|OWN = \[\|LATER = \[" scripts/live/*.cjs scripts/*.cjs scripts/db/*.cjs` (lists of allowed / later
    migrations) and, for every function the migration re-creates, `grep -ln "<fn_name>" scripts/live/*.cjs scripts/*.cjs scripts/db/*.cjs`
    then look for `md5(pg_get_functiondef` / `MD5_` pins. Measure the new md5 on LOCAL-PG after the migration (check
    first that LOCAL-PG's pre-migration md5 equals production's). Why: dispatch 47619119969 failed EXAM-INTAKE-E2-LIVE
    L-0a because its migration allowlist did not know 158; 159 would have tripped two read-model md5 pins next.
     **Also gates that recount a function's output themselves** (owner, 2026-12-06): when the migration changes what a
     function returns (a filter, a count rule), search for gates that compute the same figure independently and compare
     it with the function's output: `grep -ln "<fn_name>" scripts/live/*.cjs scripts/*.cjs scripts/db/*.cjs`, then in those files
     `grep -n "count(\*).*FROM public.questions\|canonical_taxonomy_nodes t WHERE\|published_questions\|totals\."`
     (counts on questions / topics compared with read-model output). Update their independent rule in the same release;
     each comparison must compare a count > 0 (a fixture inside the gate's rolled-back transaction, or a real figure) and
     carry a negative control showing the old rule FAILS. Why: dispatch 47630500382 failed GAP2-4A G-10 and READERS
     R-05 / R-06 after 159: both recounted every exam's published questions, while the 159 read model counts the exam's own.
- **Live runs queue — LIVE-QUEUE-1 (owner, 2026-12-02).** A dispatch can be started at ANY time; there is no time
  window any more (the old "not between 20:30 and 21:45 UTC" rule around the 21:00 UTC nightly is retired).
  - Every live run (nightly schedule or dispatch) starts with the `live-queue` job (`scripts/ci/live-queue.cjs`): it
    waits while an OLDER live run of ci-gates is not finished, first in first out, so live runs never overlap. After
    170 min, or when the Actions API keeps failing, it fails instead of starting (never overlapping); the live jobs are
    then skipped and a nightly counts as red.
  - No run shares a concurrency group (a push run's group is per commit, a live run's per run), so nothing can replace
    and cancel a waiting run — the reason GitHub's "one pending run per group" rule used to cancel nightlies and
    dispatches. Gate: `scripts/test_ci_live_queue.cjs` (LIVE-QUEUE-1, offline list).
  - Still true: during a live run, leave the database alone (no smoke, dry-run, backup or apply) — a dispatch started
    while another live run runs simply waits its turn.
- **Live DB gates never run in parallel** (owner, 2026-12-08): live gates, including `--pre`, run one at a time; only
  offline work and builds may run in parallel. This applies to local runs as well (one chat, one live gate at a time;
  never two worktrees running live gates together).
- **Flaky gates (SPEED-RULES-1, owner rule 2026-11-14):**
  - A **non-security** gate that fails intermittently, and passes locally or on a rerun, does **not** block the release.
    Record it in `docs/ops/BACKLOG.md` with the gate, the failing check and the run ids, and fix it in a separate phase.
  - **Security, data-integrity, payment and auth gates always block**, flaky or not.
  - **Why:** FLAGS-LIVE failed FL-2 in scheduled run 43538726425 and FL-1 in dispatch 43585885477, and passed every
    local run. The owner ruled that it does not block the B2 release (backlog FLAGS-LIVE-FLAKE-1).
- **Time-cap flake (owner rule, 2026-11-03):** a gate that hits its time cap (exit 124) with **0 FAIL lines** counts as
  a flake, and gets one automatic retry without asking. A FAIL line, or a second timeout of the same gate, means stop and
  report.
  **Why:** UX2A-LIVE passed in dispatch 41637626173. On the same commit in dispatch 41646895811 it then ran past its
  240 s cap with 17 passed lines and 0 FAIL lines.
- A real failure means stop. Report it and do not patch main.
- **Parallel work (SPEED-RULES-1):** each chat works in its own `git worktree` folder
  (`git worktree add ../cl-<topic> -b <branch>`). Never two chats in one folder: a branch switch or an edit in one
  changes the other's files. Only one of them ships at a time; the other rebases onto the new main and re-runs the
  offline list before its own push.

## Release train (#141 v2) — RELEASE-TRAIN-2 (owner, 2027-01-01, decisions D1–D8)

Owner goal: fewer full runs. Code-only lanes ride one train: **one** full local check of the whole train, **one** push of
main, **one** push CI + deploy and **at most one** live dispatch. Scripts: `scripts/ci/train.cjs`,
`scripts/ci/affected-gates.cjs` (+ `gate-trace-hook.cjs`, `heavy-lock.cjs`); offline gate RELEASE-TRAIN-2.
Unchanged: HEAVY-LOCK, one pusher, the owner's "release" for every push of main (one "release" = one train), CI-DB-WAIT,
live gates never in parallel, a red live run or red nightly freezes pushes until the owner lifts it, push CI always runs
the FULL lists.

**Who rides (D1).** A lane whose changes are code only: pages, components, `lib/`, `services/`, text, CSS, docs and
offline gate scripts, including server actions, API routes and DB reads **without** a migration. **Who releases alone:**
anything under `supabase/`, `scripts/db/`, `.github/`, `scripts/ci/` (so also route caps and worker-size pins),
`ops/`, package files, `next.config.*`, `open-next.config.*`, `wrangler.jsonc`, `middleware.ts`, auth paths (`lib/auth/`,
`lib/access/`, `lib/supabase/`, `app/(auth)/`, `app/(site)/auth/`, `app/(site)/(admin-auth)/`, `app/(site)/verify/`,
`app/api/auth/`, team access), payment and coin paths (`lib/payments/`, `lib/coins/`, `app/api/{payments,billing,webhooks,coins,store}/`,
the billing / wallet / store / pricing pages, the billing, refunds and premium services), privacy / security paths. The
only exception: the lane's **own new gate line(s)** in the Offline gates step of `ci-gates.yml` plus the same id(s)
appended to `offline_added` in `scripts/ci/ci-speed1-gate-pin.json` — pure additions with the owner's named OK.
`train.cjs` enforces this list (fail closed); if in doubt, the lane releases alone.

### Lane side — READY

1. Build on the lane branch as always (Step 0, owner OKs, gate changes with exact before/after and a named OK).
2. **Affected gates (local speed aid only):** `node scripts/ci/affected-gates.cjs --lane <LANE>` (Node 20, HEAVY-LOCK
   kind=offline) runs only the offline gates that read the lane's changed files and prints
   `AFFECTED: N/N passed on main <sha> (map <sha>; …)`. `--list` shows the choice with a reason per gate. It fails
   closed: TSC, LINT, new gates and gates whose trace failed or is flagged always run; a change to package files,
   TS / lint / Next / Tailwind / PostCSS / OpenNext / wrangler config, `.github/**` or `scripts/ci/**` runs the whole
   list; with no usable gate map (none on main's line, or > 20 commits / > 7 days behind — D7) it runs the whole list.
   It never replaces the train's or CI's full lists.
3. **Gate map (D7):** `node scripts/ci/affected-gates.cjs --build-map` in a **clean checkout of main** (e.g. the train
   worktree right after a release) runs every offline gate once with the trace hook and writes
   `E:\cl-tools\notes\train\gate-map\<sha>.json` (never in the repo). Rebuild it after each train release.
4. Screenshots stay outside the repo (personal data rule); the READY line names their folder.
5. Commit the code. Then ONE last commit that changes only `docs/ops/BACKLOG.md`: the lane's entry with exactly one line
   `- **READY-TRAIN** lane=<ID> branch=<branch> commit=<code sha> affected=<N>/<N> main=<sha> map=<sha|none> shots=<folder|none> dispatch=<none|live|live-mfa> oks=<named gate OKs, or none>`
   (`dispatch`: what SPEED-RULES-1 asks for this lane alone — `none` for UI / text / CSS; `live-mfa` = admin_mfa=true).
6. `node scripts/ci/train.cjs --check <branch>` → `TRAIN-CHECK PASS`. Report READY to the owner; do not rebase onto
   other lanes, do not push.

### Train side — the pusher

1. The owner names the lanes and their order (D6). With the shared Node 20 on PATH:
   `node scripts/ci/train.cjs --lanes <branch-a>,<branch-b>,… [--dir C:\cl-train]`
2. **Admission:** every lane passes the READY / D1 checks above (refused lanes are listed, the rest go on).
3. **Build:** `train/<date>` from `origin/main` in the train's own worktree (default `C:\cl-train`; `npm ci` when
   package-lock changed). Each lane's commits are cherry-picked (merge-base..tip); **lane branches never move.** Conflicts
   are resolved only where both sides purely ADD lines in `docs/ops/BACKLOG.md` or in the Offline gates list, or both
   only append to `offline_added` (D2); any other conflict drops that lane and the train goes on with the next. After
   each lane the train proves the lane's diff is unchanged.
4. **Checks, once on the whole train:** delete `.next` → the FULL offline list (`run-offline-local.cjs`) → prepush
   (`prepush.cjs --lane train-<date>`: the worker build, WORKER-SIZE / RATCHET and the server checks in CI, no
   "release" needed) — its `prepush-server-checks` job is the server-checks proof (item 5; TRAIN-SC-OPTIONAL, owner
   2027-01-02: the train runs no local server-checks build). The offline list takes a HEAVY-LOCK offline slot.
5. **Red:** a time-cap failure (exit 124 / timeout, 0 FAIL lines) gets one rerun of that gate. **A FAIL of a security,
   auth, payment or data-integrity gate (incl. the server-check auth modes and LOG-SCAN of the prepush-server-checks
   job, and a red prepush-server-checks job that names no failed check) stops the train: exit 3, report and ask the
   owner (#175) — no drop, no retry.** Any other red drops ONE lane (D3): the only lane whose
   affected gates include the red gates, else the only lane whose changed files the red output names, else the
   last-added lane; the train is rebuilt from main and checked again. After 2 drops it stops: report. The report names
   the lane and the gates; the dropped lane fixes on its own branch and waits for the next train.
6. **Green:** `TRAIN GREEN train/<date> <sha>` with the lanes in and out, `OFFLINE-LOCAL N/N`,
   `PREPUSH-SERVER-CHECKS N/N passed (job <id> success)`, the prepush run and the dispatch need (D4). A report is kept in
   `E:\cl-tools\notes\train\runs\`.

### Release — on the owner's "release" (one per train)

1. Check the last nightly and live run: red = freeze until the owner lifts it. A running live run is no reason to wait
   (pushes queue, LIVE-QUEUE-1). `origin/main` must still be the train's base; **if main moved, rebuild the train —
   never merge a stale one.**
2. In the main checkout on a clean `main` = `origin/main`: `git merge --ff-only train/<date>` → `git push origin main`
   (one pusher). Wait for the push run and `cloudflare-deploy` (staged 0 % smoke, promotion, post-promotion smoke);
   check production anonymously.
3. **Dispatch (D4):** none when every lane said `dispatch=none`; otherwise **ONE** live dispatch on main after the
   deploy (`live=true`, `admin_mfa=true` if any lane said `live-mfa`). Red → `gh run rerun <id> --failed` only
   (OPS-LEAN-1); the time-cap and flake rules decide; a red live run freezes pushes.
4. Afterwards: each lane's backlog entry gets its RELEASED note (rides the next push), the train branch is deleted once
   main contains it, and the gate map is rebuilt on the new main.

## The production gate — DEPLOY-GATE-1 (owner, 2026-11-23; Cloudflare since RELEASE-1, 2026-12-07)

Production (couragelibrary.in + www, Cloudflare Workers `courage-library`) changes only after CI is green for that exact
commit. The deploy is `.github/workflows/cloudflare-deploy.yml`, for every push to main (environment `cf-deploy`, main
only). Vercel's deploy-smoke / post-promotion workflows are retired. Gates: `scripts/test_deploy_gate1.cjs`,
`scripts/ci/test_ci_cost1.cjs`.

1. **Push to main.** `ci-gates` runs `scope`, `offline`, `server-checks` (every push, no paths filter; a docs-only push
   skips the heavy steps and still reports green within about a minute). **CI-COST-1 (owner, 2026-12-25):**
   `cloudflare-deploy` starts when that push run has **completed successfully** (`workflow_run`; deploy job, `order` and
   queue all require event push + success + head_branch main + head repository = this repository), not at the push, so it
   no longer bills ~16 minutes of waiting. A red / cancelled push run starts no deploy (before, the deploy failed at its CI
   gate: same effect). The deploy sha is the CI run's commit (`workflow_run.head_sha`). Its first job, `order`
   (`scripts/ci/deploy-order.cjs`, no secret), skips a commit production has already moved past (a newer descendant is
   serving, e.g. a docs-only push whose CI finished first); same / older / unknown → deploy. A manual dispatch always
   deploys. After a **rerun** of a failed push run turns green, its deploy starts by itself. The CI gate still proves the
   sha is on origin/main (ON-MAIN) before CI-CHECKS. No workflow may have a `pull_request` / `pull_request_target`
   trigger (CI-COST-1 F1-8).
2. **cloudflare-deploy, in order — any failure before step 5 leaves production untouched:**
   1. the sha is 40-hex; the five public build values are present in `cf-deploy` (names only);
   2. the sha is on main; `scope`, `offline` and `server-checks` of exactly that sha all succeeded (waits ≤ 25 min);
   3. checkout of that sha → `npm ci` → no `.env*` file → route client-reference manifests factored (STABILITY-1 S1,
      pinned to adapter 1.20.20) → `opennextjs-cloudflare build` at the short path `$HOME/w` (S2) → every manifest
      proved identical → **WORKER-SPLIT** (WORKER-STARTUP, 2026-12-17: the OpenNext page handler becomes its own module,
      parsed on the first request that needs it, so startup parses ~0.5 MiB instead of 20 MiB; blocking: the registry
      pinned by flag, the main script ≤ 1 MiB, the middleware first) → **WORKER-SIZE** (blocking: the script must stay under the fixed cap in
      `scripts/ci/worker-size-budget.json`; over it → FAIL, production untouched; raising the cap = owner only) →
      startup timing (info) → `populateCache remote`. A 10021 at the upload = report; one rerun only with owner approval;
   4. **upload a new version** (prints Cloudflare's own `STARTUP-CF startup_time_ms`, limit 1000 ms; `wrangler versions upload`, NOT serving traffic) with `APP_ENV=production` (VERCEL-REMOVE-1; was `VERCEL_ENV`), the sha and
      the two runtime public values (`NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`) as `--var`;
      remember the version serving 100 % now (the rollback target);
   5. **stage** the new version at **0 %** next to it (`versions deploy <serving>@100% <new>@0%`: no visitor traffic) →
      wait until couragelibrary.in answers with the sha **through the version override header**
      (`Cloudflare-Workers-Version-Overrides: courage-library="<new id>"`) → **anonymous smoke of the staged version**
      through that header, incl. `/api/health` = the sha;
   6. **promote** the new version to 100 %;
   7. wait until couragelibrary.in serves the sha → **anonymous post-promotion smoke** of couragelibrary.in;
   8. a failure in 5–7 → **automatic rollback** to the remembered version at 100 % (`wrangler rollback`); the run stays red.
   **Why staging, not a preview URL (owner, 2026-12-07):** Cloudflare does not generate version (preview) URLs for a
   Worker that implements a Durable Object (ours: `DOQueueHandler`, the OpenNext revalidation queue). Version overrides
   reach a version in the current deployment "even those set to serve 0% of traffic" (Cloudflare docs, version overrides).
   Durable Objects keep the version their percentages assign (the 0 % version gets no DO traffic) until the promotion.
   **SMOKE-GOOGLE-CONFIG-1 (owner, 2026-12-15):** `/api/health/image` (LOGO-P0) is BLOCKING in the smokes of 5 and 7
   again: a 503 on the staged version stops the promotion, a 503 after it rolls back. The CF-IMAGES-HEALTH advisory flag
   and the warning-only `image-health.cjs` steps are removed (the smoke refuses the old flag). GOOGLE-CONFIG counts the
   Google config in the JOINED RSC stream (what the browser parses; Next.js splits it across `self.__next_f` chunks) and,
   when it fails, prints one `DIAG GOOGLE-CONFIG …` line in the CI log: phase, status, served version, cache token,
   joined + raw counts, segments — never a value. Raw 0/0 with joined 1/0 would mean a chunk cut; a joined null or a
   non-200 is a real failure: stop and report.
   Deploys queue (one at a time, never cancelled); a newer push waiting replaces an older waiting one (it contains it).
3. **Redeploy a commit by hand:** Actions → cloudflare-deploy → Run workflow → the 40-hex sha (must be on main). Same
   gates.

### Rollback by hand

`npx wrangler deployments list` (the version ids) → `npx wrangler rollback <version-id> --message "<why>"`, or the
dashboard: Workers & Pages › courage-library › Deployments › the last good version › Rollback. Seconds, no rebuild.
The next push to main deploys normally again (no re-enable step). Fix forward on a branch.

### Emergency fallback

The "Back soon" worker: `npx wrangler deploy -c ops/fallback/wrangler.jsonc` (docs/ops/CF_MIGRATE_1.md). Owner only.

## After deploy

Check production **anonymously only**: never sign in to prod. The owner checks the signed-in and staff views.
The post-promotion smoke must be green for the commit (Actions → cloudflare-deploy). Read the run's warnings too: a
CF-IMAGES-HEALTH warning is reported to the owner, not a reason to roll back.

## Worker secrets and vars still to set (2026-12-08)

Secrets go on the Worker with `npx wrangler secret put <NAME>` (owner, never printed, never in `wrangler.jsonc`).

| Name | Kind | Needed before | Read by |
|---|---|---|---|
| `CURRENT_AFFAIRS_INGESTION_KEY` | secret | the next current-affairs sync | `app/api/admin/current-affairs/import/route.ts:14` — the machine Bearer token; falls back to `INGESTION_SERVICE_SECRET` when unset. With neither set, every machine import is refused (401) |
| `LIVE_CERTIFICATE_SIGNING_KEY_V1` | secret | `FEATURE_LIVE_TESTS=true` | `config/live-cert-key.ts` (read by `config/features.ts` and `services/live-test-certificate.service.ts`). **Guarded (LIVE-CERT-KEY-GUARD, 2026-12-08):** missing, shorter than 32 chars or equal to the retired repo constant → `FEATURE_LIVE_TESTS=true` reads as off (one masked `console.error`), and signing throws `LIVE_CERT_KEY_*` — no fallback key or version. The DB-side signer is still open (BACKLOG LIVE-CERT-SIGNING-KEY) |
| `ZEPTOMAIL_API_URL` | plain var (in `wrangler.jsonc`) | — (set: `https://cpaas.zoho.in/v1.1/email`) | `lib/email/zeptomail.ts` — only `https://<Zoho API host>/v1.1/email` on the allow-list is accepted; any other value sends nothing (`FAILED BAD_ENDPOINT_<reason>`). Gate ZEPTOMAIL-ENDPOINT. `EMAIL_APP_ENABLED` stays off |
