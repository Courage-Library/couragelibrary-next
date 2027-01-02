# Courage Library — standing rules for every session

Next.js 15 + Supabase. These rules come from the owner and apply in every session, whatever the task asks. The details
live in the runbooks: `docs/ops/RELEASE_RUNBOOK.md` (push, CI, deploy) and `docs/database/MIGRATION_RUNBOOK.md`
(backup, migrations, live sessions, SAFE-NET). Open work is in `docs/ops/BACKLOG.md`.

## Git, CI and release

- **LOCAL-FIRST.** Work on a local branch and commit locally. No push, no CI dispatch and no production change until the
  owner says the word **"release"**. Approval for one release does not carry over to the next.
  **Exception — PREPUSH (owner, 2026-12-31, WORKER-SIZE-PREPUSH):** a lane may push its own `prepush/<lane>` branch
  without "release" (`node scripts/ci/prepush.cjs --lane <lane>`). Pushing **main** always needs "release".
- **Before any push:** stage every new file, then run exactly the CI offline list:
  `node scripts/ci/run-offline-local.cjs`. Push only on `OFFLINE-LOCAL: N/N passed`.
- **Before pushing main with code changes:** a green `prepush` run of exactly that commit
  (`node scripts/ci/prepush.cjs --lane <lane>`: it runs the worker build and WORKER-SIZE / WORKER-SIZE-RATCHET as the
  deploy measures them and — PREPUSH-SERVER-CHECKS, owner 2027-01-02 — the server-checks job exactly as push CI runs it
  (4 GB heap, all four modes, ROUTE-JS-BUDGET), then deletes the branch). A red run means stop and report; never push main over a red one.
- **Changed database function → its live gates run locally first.** Find them with
  `grep -l "fn_name" scripts/live/*.cjs scripts/*.cjs scripts/db/*.cjs` and run each one (`--pre` if the migration is not applied yet).
- Live runs queue automatically (live-queue job); never cancel a queued or running live run; leave the database alone during a live run.
- **Time-cap flake:** a gate that hits its time cap (exit 124) with **0 FAIL lines** gets one automatic retry. A FAIL
  line, or a second timeout of the same gate, means stop and report.
- **SPEED-RULES-1: live dispatch only when it matters.** A full `live: true` dispatch runs only when a release touches
  the database or migrations, auth, payments, security or RLS. A UI-, text- or CSS-only release needs the offline list,
  a green push run and a green `cloudflare-deploy` run (its staged (0 %) smoke before promotion and its post-promotion
  smoke), with no dispatch.
- **OPS-LEAN-1: one live dispatch per release.** When it is red, rerun ONLY its failed jobs
  (`gh run rerun <id> --failed`) — never a new full dispatch. The nightly live run is skipped when main's SHA equals the
  last nightly that ran and was green (logged with that run id); a skipped nightly never counts as green for another SHA.
- **SPEED-RULES-1: flaky gates.** A non-security gate that fails intermittently (it passes locally or on a rerun) does
  not block a release. Record it in `docs/ops/BACKLOG.md` with the run ids and fix it separately. Security,
  data-integrity, payment and auth gates always block.
- **SPEED-RULES-1: parallel work in worktrees.** Each chat works in its own folder, a `git worktree` (e.g.
  `git worktree add ../cl-<topic> -b <branch>`). Never run two chats in one folder.
- **HEAVY-LOCK (owner, 2026-12-28; HEAVY-LOCK-RACE 2027-01-01; LOCAL-BUILD-HEAP 2027-01-02):** every heavy job (full
  offline list, next build, fixture / screenshot / E2E build) runs through the shared lock script — never a hand-made
  lock file: `node scripts/ci/heavy-lock.cjs --lane <LANE> --kind offline|build -- <command>` (`--status` shows the
  slots). Max 2 slots on the machine, at most ONE build, a build needs ≥ 1.5 GB free; it waits (checks every minute),
  creates its lock with an exclusive create and re-counts, backing off if two lanes collided; the lock goes when the job
  ends. **Local server checks = exclusive:** `node scripts/ci/server-checks-local.cjs --lane=<LANE>` takes a
  `kind=exclusive` lock itself (run it directly, not inside another slot): it starts only when no other lock is held
  and every other job waits while it runs (while it waits it leaves a `<LANE>.pending-exclusive` marker, and new jobs
  wait behind it); its build gets a 3 GB heap only when ≥ 3 GB is free at start. An
  out-of-memory build is a failed run, never a pass (out of memory with the machine exclusive = the RAM limit: stop and report). Never kill another lane's process. Text: `E:\cl-tools\notes\HEAVY-LOCK.md`.
- **LOCAL-SERVER-CHECKS-POLICY (owner, 2027-01-02):** Local server checks are optional for every lane. The proof
  before main moves is the `prepush-server-checks` job green on the exact commit (same job as push CI: 4 GB heap, all
  four modes, ROUTE-JS-BUDGET); push CI's `server-checks` on main is the second check. A failure in either = STOP
  (after the push: main red and frozen, no rerun without the owner's OK). UI lanes still build locally for screenshots
  (fixture build; 3 GB heap only if free, exclusive lock).
- **Release train (#141 v2, owner 2027-01-01, RELEASE-TRAIN-2):** CODE-ONLY lanes release together in a train; DB /
  migration, auth / security / RLS, payment and CI / deploy lanes (incl. `scripts/ci/**`, packages, Next / OpenNext /
  wrangler config) still release alone. A lane finishes with a `READY-TRAIN` line in its backlog entry (branch, code
  commit, `AFFECTED: N/N` from `node scripts/ci/affected-gates.cjs`, screenshots outside the repo, named gate OKs,
  dispatch need) and passes `node scripts/ci/train.cjs --check <branch>`. The pusher builds the train with
  `node scripts/ci/train.cjs --lanes <a>,<b>,…` (owner's order): the FULL offline list + prepush (incl. its server-checks job) run once (train.cjs still runs the local server checks too: TRAIN-SC-OPTIONAL);
  a conflict or a red check drops a lane (max 2 drops); **a security / auth / payment / data-integrity gate FAIL stops
  the train: report and ask (#175).** Then **one** push of main and at most **one** live dispatch per train, on the
  owner's "release". `affected-gates` is a local speed aid only (fails closed; push CI always runs the full lists); its
  gate map stays outside the repo (`E:\cl-tools\notes\train`). HEAVY-LOCK and one pusher unchanged. Details:
  `docs/ops/RELEASE_RUNBOOK.md` "Release train (#141 v2)".
- **During a CI live run, leave the database alone:** no smoke, dry-run, backup or apply until the run has finished.
- **CI-DB-WAIT (owner, 2026-12-10): check CI before ANY database action.** Before every backup, dry run, live gate
  (including `--pre`), migration or fixture script, run `gh run list --workflow ci-gates.yml --status in_progress` (and
  `--status queued`). If a ci-gates run (push, dispatch or nightly) is running or queued, wait until it has finished,
  then check again. Why: a pre-166 backup was taken at 09:17:51 UTC inside nightly 48511463277's live window; that
  nightly failed F9-PRICING and FLAGS-LIVE FL-1 (42P01) at 09:21–09:24.
- **Live DB gates never run in parallel** (owner, 2026-12-08): live gates, including `--pre`, run one at a time; only
  offline work and builds may run in parallel.
- **GIT-SAFETY:** never `git stash`, `git reset --hard`, `git checkout -- <path>` or `git clean` on a dirty tree. Commit
  work in progress to a local branch instead.

## Database

- **Before any DB write:**
  1. Take a backup: `node scripts/db/backup.cjs pre-<change> --resilient` (the owner is on a mobile hotspot, so always
     use the resilient mode). It must verify 100%. **OPS-LEAN-1: a backup only before a DB write** — never before a smoke,
     a diagnosis or a read-only session (Supabase egress).
  2. Run **one** TLS check against GitHub, Cloudflare and Supabase. It must show the public roots (no
     `SELF_SIGNED_CERT_IN_CHAIN`). If interception appears, stop before the write and report.
- Migrations follow backup → dry-run → apply via `scripts/db/apply-migration.cjs` → verify → ledger. Never edit an
  applied migration.
- **DEPLOY-BEFORE-ACTIVATE:** never activate a template version, feature flag or config value before production runs the
  code that reads it (code on main → production deploy verified → then activate).
- **Never connect to the legacy Supabase project** (`couragelibrary`). The tools target only the project in
  `NEXT_PUBLIC_SUPABASE_URL`.

## Code patterns

- **Icons on server pages (ROUTE-HEADROOM-1, owner 2 Jan 2027, under decision 202):** a server component imports its
  Lucide icons from `@/components/icons/server-lucide` (same names and props), not from `lucide-react`. lucide-react's
  Icon is "use client", so one server import ships it (~0.5 KB gzip) to the browser. Missing icon: copy its `__iconNode`
  from the installed lucide-react into that file. Gate UI-ICONS-1 IC-10 renders every icon against the installed package.
  Client components, and shared pieces they also import (`ui/badge`, `ui/progress`), keep `lucide-react`: in a browser
  bundle server-lucide costs more (gate ROUTE-HEADROOM-1 RH-7). Also keep class mergers (`cn`, `pillClasses`) out of client islands on tight
  routes: resolve the classes on the server and pass the strings (gate ROUTE-HEADROOM-1).

## Content

- **No content import, bulk edit or content delete without the owner explicitly asking for it. Build the system only.**

## Secrets, output and personal data

- **Never print secrets:** no keys, tokens, passwords, connection strings, hosts or project refs.
- **Mask all script output (SAFE-NET):** every script that connects requires `scripts/db/safe-net.cjs` first; ad-hoc
  scripts do the same or pipe their output through `mask()`.
- **No production sign-in.** Check production anonymously only; the owner checks the signed-in and staff views.
- **Screenshots or files that contain personal data never go into the repo.**
