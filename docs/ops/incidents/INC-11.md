# INC-11: migration 181's "Deleted user" row broke Supabase Auth's admin user list (2026-12-23)

- **Severity:** production, staff-facing. Students, sign-in and the public site were not affected. No data was lost or
  changed by the fault.
- **Status:** resolved 2026-12-23 20:30 UTC (migration 185). Window: 17:06 → 20:30 UTC, about 3 h 24 min.

## What happened

| Time (UTC) | Event |
|---|---|
| 17:06 | Migration 181 (PRIVACY-1 Phase A) applied. It inserts the shared "Deleted user" account (`dead0000-0000-4000-8000-000000000001`) into `auth.users`. **Window starts.** |
| 17:06–19:22 | Production checks pass: 181's gate (SQL), public reads, username, SECDEF, types, the anonymous smokes of the 3c89a336 deploy. None of them calls Supabase Auth's admin API. |
| 19:22 | The release's live dispatch 51417945407 starts (3c89a336, `admin_mfa=true`). |
| ~19:25 | Every signed-in gate fails at its first step (`QS-NETWORK`): the QA session helper finds the QA account through `auth.admin.listUsers`, which now returns 500. |
| after the run | Read-only diagnosis: `listUsers` → 500 and `getUserById(Deleted user)` → 500. A column-by-column comparison (names and NULL / empty / set only, no values) shows four text columns NULL on that row and on no other account. |
| 20:27 | Owner GO for 185. CI idle → backup `pre-185-2026-12-23T20-27-41-resilient` (verified 100%, no session left open) → TLS 3/3 → PRIVACY-185-LIVE `--pre` ALL PASS (the check fails on exactly the 4 columns before 185; after it the whole row matches; the other 42 accounts byte-identical) → dry run OK. |
| 20:30 | Migration 185 APPLIED + ledger. `listUsers` → 200 (43 users), `getUserById(Deleted user)` → 200. PRIVACY-185-LIVE ALL PASS (A-1), PRIVACY-181-LIVE ALL PASS 27 (A-1 / A-2). **Window ends.** |

## Impact

Supabase Auth reads the whole page of users for `listUsers`; one unreadable row fails the call. While the window was open:

- **Admin pages that list accounts:** the dashboard's student counts, the Students and Users directories and admin search
  (`lib/admin/dashboard.ts`, `students-directory.ts`, `users-directory.ts`, `app/(site)/admin/search`) could not load
  the account list (their own "not available" / error paths).
- **CI:** every QA session of the live dispatch (and the nightly, had it run) failed.
- **Not affected:** students. Sign-in, the session refresh and every student page read only the student's own row.

**Not measured:** how many staff page views were affected (no request log was read).

## Cause

1. **181 inserted the row by hand** with only the columns it needed. Supabase writes `''` (never NULL) into
   `confirmation_token`, `recovery_token`, `email_change_token_new` and `email_change` for every account it creates, and
   reads them as plain strings. NULL there makes it fail the row — and with it the whole list.
2. **No gate exercised the consumer.** PRIVACY-181-LIVE checked the row through SQL (no e-mail, banned, no identities,
   no profile), and the local restore test has no Supabase Auth server. The anonymous smokes never list users.

## Fix

- **Migration 185** (`20261223000185_deleted_user_auth_row.sql`): those four columns `''` on that row only, then a check
  inside the migration that no text column of the row is NULL where no other account is (`email` stays NULL by design:
  the account has no e-mail, which Supabase reads as optional). Rollback: `docs/database/rollback/185_rollback.sql`.
- The full column comparison found no other NULL-vs-`''` difference.

## Prevention

- **PRIVACY-185-LIVE** (new, CI live job): the row's WHOLE shape against every other account (not a list of named
  columns), a proof that the check fails on the 181 state, and after the apply `listUsers` + `getUserById` = 200.
- **PRIVACY-181-LIVE** gains post-apply A-1 (`listUsers` + `getUserById` = 200) and A-2 (whole row shape), so the same
  fault cannot pass its gate again.
- Shared rule: `scripts/live/_auth-row-shape.cjs`. **Rule for future migrations:** a row written into an `auth.*` table
  by SQL must have the shape Supabase writes, and its gate must call the Auth admin API after the apply.
