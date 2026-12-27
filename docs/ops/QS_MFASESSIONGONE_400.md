# QS-MFASESSIONGONE-400 — why QA-SESSION-PROBE failed in the 27 Dec nightly

**Status: OPEN** — cause found from logs and code. Fix built offline on `fix/qs-mfasessiongone-400` (local, not pushed).
**Owner OK by name (27 Dec 2026):** re-pin AUTH-HARDEN-1 H-11c from 3 to 6 rounds, the new H-11d check (retry limit ≥
parallel probe jobs + 1), and QA-SESSION-PROBE's cap 120 → 180 s (own commit). Backlog item QA-ACCOUNT-PER-SHARD added
for the structural fix. Waits for the full offline rerun (N/N) and the owner's push order; the next nightly or dispatch
is the proof.

Lane opened by the owner on 27 Dec 2026. Read-only investigation: no live gate was run, nobody signed in and the
database was not touched.

## In one paragraph

Five CI jobs start at the same moment, and each one begins with QA-SESSION-PROBE: live-gates `db`, `dbfree`,
`security` and `pages`, plus `live-journeys`. In each job the probe signs in the same two QA accounts, qa-admin and
qa-staff, from scratch and raises each one to MFA level (AAL2) with a TOTP code. Supabase deletes every
lower-level (AAL1) session of an account whenever a TOTP code for that account is accepted. So when job B's code is
accepted, job A's half-finished sign-in is deleted. A then gets `Auth_session_missing`, and that is QS-MFASESSIONGONE.
MFA-LIST-400-FIX (main d748d782) taught the probe to start a fresh sign-in when that happens, but only **3 times**.
With 5 jobs competing, an unlucky job can lose up to **4 times**. On 27 Dec the dbfree job lost 3 times in a row and
the gate failed. The security job passed in the same run only because its timing was luckier, not because it was safer.

## Cause

1. **What deletes the session.** When Supabase Auth accepts a TOTP code, it deletes all of that user's sessions below
   AAL2 (verifyTOTPFactor → InvalidateSessionsWithAALLessThan). This was proven in the MFA-LIST-400 lane (24 Dec).
   supabase-js reports the server's `403 session_not_found` as `AuthSessionMissingError`, status 400. That is exactly
   the diag text: `status=400 err=AuthSessionMissingError text=Auth_session_missing`.
2. **Who competes.** `.github/workflows/ci-gates.yml`: the `live-gates` matrix (db, dbfree, security, pages) and
   `live-journeys` all wait only for `live-queue` + `live-build`, so they start together. Each one runs
   `QA-SESSION-PROBE` first. Each job has its own runner and its own session cache (`QA_SESSION_CACHE_DIR` is per
   job), so each job does its own fresh sign-in of qa-admin and qa-staff. `live-gates-tail` (dbtail) waits for
   live-gates + live-journeys, so its probe runs alone.
3. **What one sign-in does** (`scripts/live/qa-session.cjs`). The flow is magic link → AAL1 session → setSession →
   listFactors → TOTP verify → AAL2. Only the moments between "AAL1 session made" and "code accepted" are at risk.
   After that the job holds an AAL2 session, which another job's verify does not delete, and every later gate in that
   job reuses it from the cache.
4. **Why 3 rounds is too few.** A session is deleted only by another job's **accepted** code. Each job gets each
   account's code accepted **at most once** (after that it uses its cache). So with N parallel jobs, a job's sign-in
   can be deleted at most N − 1 times per account. With N = 5 that is 4 deletions, so 5 rounds always succeed. The code
   allowed 3 (`MFA_SESSION_ROUNDS = 3`). Nothing in the shard layout changed since d748d782. The margin was always too
   thin, and 27 Dec was the first time a job used up all 3 rounds.

### Does MFA-LIST-400-FIX still cover this case?

Partly. It fixed the right thing: a deleted session is no longer retried with the same dead tokens, and a fresh one is
minted. It also cut each job down to one fresh sign-in per account (the probe's Q-03 uses the job cache). But it kept
five jobs signing in at the same second and capped the retries below the number of competitors. So yes: two (in fact
five) shards running QA-SESSION-PROBE for the same QA user at the same time is exactly what happened, and the fix
does not cover it deterministically.

## Evidence

### Nightly 52030159159 (schedule, 27 Dec 00:15Z, head f901a337): the five probes overlap

| Job (shard) | Probe start | Probe end | Result |
|---|---|---|---|
| live-gates (security) 160875520694 | 00:19:03.9 | 00:19:18.9 | PASS 4/4, warns 0 |
| live-gates (db) 160875520638 | 00:19:04.7 | 00:19:13.8 | PASS 4/4, warns 0 |
| live-gates (pages) 160875520688 | 00:19:05.9 | 00:19:22.2 | PASS 4/4, **warns 1** (recovered on a later round) |
| live-gates (dbfree) 160875520635 | 00:19:06.4 | 00:19:37.7 | **FAIL 3/4** `[QS-MFASESSIONGONE-400, Q-03]` |
| live-journeys 160875520687 | 00:19:28.8 | 00:19:35.7 | PASS 4/4, warns 0 |
| live-gates (dbtail) 160885076024 (runs alone, later) | 00:46:11 | — | PASS 4/4, warns 0 |

dbfree's three diag lines:

```
QS-MFASESSIONGONE round=1 step=verify      window=0 status=400 err=AuthSessionMissingError text=Auth_session_missing skew=-1
QS-MFASESSIONGONE round=2 step=listfactors window=0 status=400 err=AuthSessionMissingError text=Auth_session_missing skew=-1
QS-MFASESSIONGONE round=3 step=verify      window=1 status=400 err=AuthSessionMissingError text=Auth_session_missing skew=-1
```

- Each round was deleted at a different step, which fits three different competing jobs. Round 1 falls in the window
  where db and security were finishing their sign-ins. Round 2 overlaps pages, which itself needed a second round.
  Round 3 is in the next 30 s window (after 00:19:30), and live-journeys signed in from 00:19:28.8 to 00:19:35.7.
- `skew=-1`: the runner clock is 1 s off the server, so this is not a clock or TOTP problem. No refused-code lines
  appeared.
- In that window no other gate made a fresh sign-in: SEC1D-LIVE (AAL1, no verify) ran at 00:33 and MFA-SIGNOUT-LIVE
  (fresh verify) at 00:28:57. The only competitors were the five probes.
- `admin_mfa=true` (NIGHTLY-MFA-TRUE) is not the cause. The probe raises to AAL2 whenever the TOTP secrets are present,
  in every mode, and the proof dispatch 51709974632 was `admin_mfa=true` too.
- The diag line does not say whether qa-admin or qa-staff failed (the fix adds `who=`).

### History: the collision is routine, not rare

QA-SESSION-PROBE summary lines from every ci-gates run since MFA-LIST-400-FIX landed (11 runs with live jobs: dispatch
51709974632, 51747730815, 51767161381, 51851147090, schedule 51872813145, dispatch 51875687563, 51905282668,
51924219083, 51966411936, 51990382704, schedule 52030159159):

| | Probes | Needed a retry (warns 1) | Failed |
|---|---|---|---|
| The 5 parallel jobs | 55 | 11 | 1 (27 Dec dbfree) |
| dbtail (runs alone) | 11 | 0 | 0 |

- 9 of the 11 runs had at least one parallel probe that needed a retry. The 26 Dec nightly (51872813145) had three
  (db, pages and dbfree).
- The probe that runs alone never needed one. That is the control: same code, same accounts, no competitors, no
  retries.
- The summary line counts WARN lines but does not name them, and diag lines are only echoed for a failing gate. So these
  warns are most likely the session-gone retries (`QS-MFASESSIONRETRY`), but a refused-code retry (`QS-MFARETRY`)
  cannot be ruled out from the logs alone.
- Before the fix: nightly 51697984447 (25 Dec) live-journeys failed with the same signature under its old name
  (`QS-MFASETSESSIONFAILED-400`, `Auth_session_missing` × 6). That was the reason for MFA-LIST-400-FIX.

## The fix (built offline, local commit; needs owner OK by name)

1. **Enough rounds for the number of competitors.** `MFA_SESSION_ROUNDS` 3 → **6** in `scripts/live/qa-session.cjs`.
   That is 5 parallel jobs + 1 spare for a stray fresh verifier. By the bound above, 5 rounds always reach AAL2, so
   QS-MFASESSIONGONE-400 can no longer come from the five probes racing each other. Each new round still waits a random
   2–12 s first, as before.
2. **Name the account in the diag.** The QS-MFASESSIONGONE and QS-MFASESSIONRETRY lines end with
   `who=admin|staff`, a fixed word from the allow-list (anything else prints `who=other`, never the e-mail).
3. **Keep it true when shards are added.** New check **AUTH-HARDEN-1 H-11d** reads `ci-gates.yml`, counts the jobs
   that run QA-SESSION-PROBE in parallel (today 5; dbtail does not count because it waits for live-gates and
   live-journeys), and fails if `MFA_SESSION_ROUNDS < count + 1`. 4 negative controls: rounds back to 3, rounds = 5
   (no spare), a 6th parallel shard with the probe, and dbtail no longer waiting (becomes parallel).

### Gates it touches

| Gate | Kind | Change |
|---|---|---|
| AUTH-HARDEN-1 (`scripts/test_auth_harden1.cjs`), offline list | security | **H-11c re-pinned**: "always gone → exactly 6 rounds" (was 3), WARN `round 2/6`, gone line ends `who=…`; who= checks added (admin, staff, an e-mail → `other`); controls 18 → 22 (5 rounds, 3 rounds, raw who, gone line without who, line not told who, qaSession passes no who). **H-11d new** (4 controls). Result: 16/16. |
| QA-SESSION-UNIT (`scripts/test_qa_session.cjs`), offline list | — | Q-18's negative-control anchor follows the new `qaSession` line (it now also passes `who`). Same assertion, same control (no re-mint → MFA_SESSION_GONE). 18/18. |
| QA-SESSION-PROBE (live, every shard) | security | Behaviour only: up to 6 sign-in rounds instead of 3. **No assertion changes**: Q-01, Q-02 and Q-03 are unchanged. Not run locally (security gate, needs the owner's OK). |
| Every live gate that signs in QA admin / staff through `qaSession` | — | Same retry budget. No other change. |

**Time cap: 120 → 180 s (owner OK 27 Dec 2026, its own commit).** Today 3 lost rounds took 31 s for the whole probe.
With the bound, one account loses at most 4 rounds: ≤ 4 waits × 12 s + 5 short rounds ≈ 70 s. The theoretical extreme
(both accounts each losing 4 times with the longest waits) is about 136 s, above the old 120 s. It would have shown as
exit 124 on a security gate. `scripts/ci/live-gate-caps.json` and the `CAPS_PINNED` pin in CI-LEAN-2-DB-SHARDS
(`scripts/ci/test_ci_lean2_db_shards.cjs`) move together; CI-LEAN-2-DB-SHARDS 8/8, CI-SUPPORT 20/20, E2E-FIXTURE-MOCK 7/7.

**Residual risk (not changed).** Each new round mints a fresh magic link. Supabase keeps one magic-link token per user,
so two jobs minting in the same instant can still replace each other's link. That is the older QA-SESSION-RACE case,
which has its own 3 tries with a random 2–6 s wait. More rounds means a few more mints under contention. It did not
appear in any QA-SESSION-PROBE result of the 13 runs read for this report, and it would show as a different ID
(`QS-VERIFYFAILED-403`), not this one.

### Alternatives considered

- **One QA admin/staff pair per shard**, the structural fix: it removes the race completely, but needs new QA accounts
  with TOTP enrolment and new GitHub secrets, all set up by the owner. Logged as backlog item **QA-ACCOUNT-PER-SHARD**
  (owner, 27 Dec 2026), not in this lane.
- **Staggered probe start per shard** (fixed delays): slower on every run and still not a guarantee. Not chosen.
- **Share one AAL2 session between jobs** (artifact): that puts session tokens in CI artifacts. Rejected.

## Proof after release

The next nightly or full dispatch must show QA-SESSION-PROBE PASS in all 6 places. A `warns 1` is expected and fine
(a recovered round). A FAIL of QA-SESSION-PROBE again means stop and ask. No re-run first: it is a security gate.

## Follow-ups (not in this lane)

- **Latent race, the same mechanism:** SEC1D-LIVE L-06 (security shard) uses a deliberately AAL1 qa-admin session,
  and MFA-SIGNOUT-LIVE (dbfree shard) makes fresh qa-admin TOTP verifies. If the two ever overlap, the verify deletes
  the L-06 session. On 27 Dec they were about 4.5 minutes apart. Recorded in backlog item QA-ACCOUNT-PER-SHARD.
- **run-quiet** shows only the count of WARN lines for a passing gate. Echoing the WARN IDs (like DIAG lines on a
  failure) would show how many rounds a recovery took, which is the real margin.
- The BACKLOG.md entry `QS-MFASESSIONGONE-400` is being added by the PASSAGE-GROUPS lane. This lane updates it after
  rebasing on a main that contains it. This lane added only QA-ACCOUNT-PER-SHARD (top of BACKLOG.md), so a rebase on the
  PASSAGE-GROUPS commit may need a trivial merge at the top of the file.
- The same nightly was also red in dbtail (PASSAGE-GROUPS-P1-LIVE). That belongs to the PASSAGE-GROUPS lane and is
  not covered here.
