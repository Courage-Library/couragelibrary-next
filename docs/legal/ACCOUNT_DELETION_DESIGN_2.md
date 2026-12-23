# ACCOUNT-DELETION-DESIGN-2: self-serve account deletion (PRIVACY-1 Phase A)

**Status:** migration 181 APPLIED to production on 23 Dec 2026 (17:06Z; backup `pre-181-2026-12-23T17-02-53-resilient`). Migration 185 (INC-11 fix-forward, 23 Dec 2026 20:30Z) gives the "Deleted user" row the auth.users shape Supabase expects. Released to production 3c89a336. Both switches are OFF. Apply record: `docs/ops/BACKLOG.md` (PRIVACY-1 Phase A).
**Date:** 2026-12-21.
**Replaces:** ACCOUNT_DELETION_DESIGN_1.md (2026-11-12, design only).
**Owner decisions (20 Dec 2026):**
1. Community posts stay, shown as "Deleted user".
2. Practice answers stay, kept anonymously on the "Deleted user" account.
3. Restoring needs an explicit "Restore my account" tap.
4. Deleting needs a fresh sign-in, Google or password. There are no e-mail codes, because ZeptoMail has no credits.
5. The consent banner belongs to Phase B.
6. Invoice retention and the grievance officer wait for the CA and the lawyer (Phase C).

**Mockup:** #127, approved 21 Dec 2026.

## 1. The flow (mockup #127)

| # | Screen | Path | What happens |
|---|---|---|---|
| 1 | Settings › Profile, Privacy group | `/settings/profile` | "Download my data · Coming soon", then the red text link "Delete my account" (a link, not a button). While the flag is off, this stays as LEGAL-PAGES-1's e-mail request. |
| 2 | "Delete your account?" | `/settings/account/delete` | The "What happens" list: deleted, coins lost, Pro ends (only while Pro is active), payment records kept by law, posts shown as "Deleted user". One tick leads to "Continue to delete" or "Keep my account". This is a plain GET form, and nothing is written. |
| 3 | "Confirm it's you" | `/settings/account/delete/confirm?understood=1` | A fresh sign-in, then the request. Google is offered only for an account with a Google sign-in; the password box only for an account with a password. |
| 4 | Pending | `/account/deleted?until=…` | Shown signed out. Amber box with the date, a big countdown (days left) and "Back to home". |
| 5 | Restore | `/account/restore` | Any sign-in within the 7 days lands here first (middleware). "Restore my account" (primary) or "Keep deleting and sign out". |

Team members, the Owner, ex-staff with an audit trail, and institute owners see **"Ask the owner"** on screens 2 and 3. The database refuses them too.

## 2. Database: migration 181 (`20261221000181_account_deletion.sql`, rollback `181_rollback.sql`)

- **The "Deleted user" account** has a fixed id, `dead0000-0000-4000-8000-000000000001`, in `auth.users`.
  - It has no e-mail, password, identities or profile, and is banned until 9999-12-31.
  - Rows that must outlive an account are re-pointed to it:
    - payment orders, receipts and invoices
    - coupon redemptions
    - Pro refund approvals
    - test attempts and results
    - practice answers
    - the coin ledger
    - weekly leaderboard snapshots
    - community threads and messages
    - username history
  - `fn_public_identities` shows it, and every inactive profile, as "Deleted user".
- **`account_deletion_requests`**: one row per request. It has RLS with no policies and no client grants. At most one PENDING row per user.
- **Functions** (all SECURITY DEFINER, `search_path ''`):

  | Function | Who may call it | What it does |
  |---|---|---|
  | `fn_request_account_deletion(p_understood)` | authenticated | 1. Checks the blockers, then the **fresh sign-in**. That means the JWT `amr` has a first-factor method no more than 10 minutes old. MFA, token refresh and recovery do not count. 2. Writes PENDING with `erase_after = now() + 7 days`. 3. Hides the profile. It stays inactive, not public, and off the leaderboard, and the earlier choices are saved. 4. Sets `app_metadata.deletion_pending`. 5. Deletes **every** session and refresh token, which signs the account out on all devices. |
  | `fn_restore_account()` | authenticated | Own request only. Works until `erase_after` (after that: TOO_LATE). Restores the saved choices, but only where the username and 18+ rules still allow them. |
  | `fn_account_deletion_status()` | authenticated | Own state only. |
  | `fn_erase_next_account()` | service_role | Works on one due request per call, in its own transaction. |

  `fn_erase_next_account()` step by step:
  1. Redacts the Razorpay webhook bodies of the user's orders and payments. The accounting keys stay; the payer e-mail, phone, VPA and notes go.
  2. Re-points the kept rows to the tombstone.
  3. Deletes colliding practice answers and leaderboard rows. Those are unique per user, so the tombstone can hold only one.
  4. Deletes the `auth.users` row. Everything else cascades or is set to null.
  5. Writes an `ACCOUNT_DELETED` audit row. It holds counts only.

  Failure handling:
  - A failure rolls the step back, records the SQLSTATE and retries after 20 hours. The request becomes FAILED after 3 tries, with an audit row.
  - A blocker found at erase time makes the request BLOCKED, with an audit row.
- **Not touched:** `admin_audit_logs` is immutable, so accounts that appear as audit actors are blocked (STAFF_HISTORY) instead.

## 3. App

- **Flag `ACCOUNT_DELETION_ENABLED`** (exactly `"true"`; `"false"` in `wrangler.jsonc`). It covers screens 1–3.
  - Screens 4–5, the middleware restore gate and the erase job do **not** depend on it, so an account that is already pending is never stuck.
- **Middleware** (`lib/supabase/middleware.ts`):
  - A signed-in account with `app_metadata.deletion_pending === true` is redirected to `/account/restore` (noindex).
  - This applies to GET pages only. Auth, API, legal and pending pages are exempt.
  - It runs before the 18+ gate, and a pending account skips the 18+ gate, so there is no loop.
  - Signing in alone never restores anything.
- **Google nonce**: `middleware.ts` also mints the single-use nonce on GET `/settings/account/delete/confirm`.
- **Confirm actions** (`app/(site)/settings/account/delete/confirm/actions.ts`):
  - **Password:** checked against the session's own e-mail.
  - **Google:** the ID token's subject must be one of this account's Google identities before the nonce is spent or the token exchanged. That means a different Google account is refused without signing in or creating anything. Then the same user id is checked again.
  - After either check: the request (the database checks the sign-in time itself), then a local sign-out, then screen 4.
- **Database calls**: `services/account-deletion.service.ts`. It is quarantined as `TYPES-1:C-PRIVACY-181` until 181 is applied and the types are regenerated.
- **Erase job**:
  - `POST /api/cron/account-erase` uses the bearer `CRON_SECRET` and handles up to 25 accounts per run. It answers with counts only, or `skipped: NOT_INSTALLED` before 181.
  - `.github/workflows/account-erase.yml` runs daily at 03:00 IST. It runs only once the repository variable `ACCOUNT_ERASE_ENABLED=true` is set, and the URL is pinned to production.
- **Other changes:**
  - Pro reminder and receipt e-mails are suppressed for a pending account.
  - The admin users and students lists leave out the "Deleted user" account.

## 4. Gates

- **PRIVACY-181-LIVE** (`scripts/live/test_privacy1_181.cjs`): the database half. It runs with `--local=<port>` or `--pre`, always inside a rolled-back transaction.
  - S: schema and grants
  - R: request, restore and refusals
  - E: erase, redaction and the failure / retry path
  - G: anon and authenticated refused
- **PRIVACY-1-A** (`scripts/test_privacy1_a.cjs`, CI offline list): the app half, with 20 negative controls.
- **Re-pointed pins** (the rule is kept and the change is named in each):
  - AUTH-1 2b-1 T-14 and 2b-2 T-14: the nonce is now also minted for the confirm screen.
  - SIGNIN-REDESIGN-1 S-5: fingerprints of `middleware.ts`, `lib/supabase/middleware.ts` and `lib/auth/signed-in-routes.ts`.
  - PAGE-AUTH: the new routes are classified, and the flag is turned on in the test.
  - TYPES-1 T-08: the service is a quarantined module.
  - SECDEF allow-list: 4 functions marked `pending_migration`, with the max raised to 153.
  - Gates that check the max against the documented raises now add the 181 rule line (+4 total, +3 client / A, +1 B-service):
    ADMIN-QA-EXCLUDE, ONBOARD-1, RBAC-179, CA5-COURSES, MOCK-SAFETY, MOCK-MEDIUM, SECTION-CHOICE-GROUP,
    QUESTION-SUBTOPIC-MAP, SEC-HARDEN-167.
  - SERVICE-ROLE-RPC-GRANTS: the 4 calls are pinned as `quarantined`.
  - CI-SPEED-1-B: PRIVACY-1-A is added to the gate-list pin.
  - SEO-1: `/account/:path*` is added to the noindex list.

## 5. Release order (DEPLOY-BEFORE-ACTIVATE)

1. Wait for the DB slot (after RBAC) and the owner's **"go DB"**.
2. Backup, TLS check, then PRIVACY-181-LIVE `--pre` on production.
3. Dry-run, then apply 181, then verify, then the ledger.
4. `npm run db:types`: remove the quarantine and the `pending_migration` markers, and add PRIVACY-181-LIVE to the CI live job.
5. "release": push, one live dispatch (auth and data), deploy, then verify production.
6. Then switch on `ACCOUNT_DELETION_ENABLED` and `ACCOUNT_ERASE_ENABLED`, after a probe run of the workflow.

## 6. Owner decisions (21 Dec 2026)

- **One shared "Deleted user" account: KEPT** (stronger erasure). Rows that would collide are deleted:
  - practice answers to the same question version
  - leaderboard rows of the same week and type

  Answer statistics (#105) are covered separately: backlog **ANSWER-STATS-BEFORE-ERASE** (aggregate the counts before the
  rows are re-pointed).
- **Payment wording (interim):** "Payment records and invoices are kept as the law requires." The final wording follows
  the CA's answer (Phase C). Invoices are kept exactly as issued.
- **Admin user-count cards** leave out the "Deleted user" account too: `fn_admin_user_counts` is unchanged; the directory
  takes one off `authReal` once the account exists (`countsWithoutTombstone`).
- **PRIVACY-181-LIVE on production:** if a real request is due (the < 24 h gap before the daily job), the erase checks do
  not run and the gate prints **WARN** (summary "WARN — … NOT RUN"), never PASS. The gate never writes to real requests.
- **The erase route refuses calls without the secret:** PRIVACY-1-A PA-10 loads the real route with stubbed database
  modules — 9 refusal cases answer 401 with no database call, GET does not exist, the right secret reaches the job, and 3
  broken routes are caught.
- **Security-gate changes approved exactly as listed in §4:**
  - the Google nonce on the confirm screen
  - the 3 sign-in fingerprints
  - the signed-in page list
  - SECDEF 149 → 153 (+4) and the 9 limit checks

  Any other security-gate failure means stop and ask.
- **Ex-staff accounts** that appear in the audit trail cannot delete themselves ("Ask the owner"), because the audit log
  cannot be changed.
- **DB slot order:** RBAC R-M → RBAC-RB (180) → PRIVACY-1 (181). Rebase on 180 once it is applied; then "go DB" and
  "release" from the owner.
