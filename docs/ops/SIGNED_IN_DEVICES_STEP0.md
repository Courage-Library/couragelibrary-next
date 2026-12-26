# SIGNED-IN-DEVICES — Step 0 (read-only), 26 Dec 2026

**Status: APPLIED 26 Dec 2026 13:27Z** (owner "go DB + release" as one window, §11). Release (push, deploy, one dispatch with admin_mfa=true) in progress.

Goal (mockup v4, Settings › Account › Signed-in devices): the student sees their own sessions (device / browser,
approximate last active, "This device"), can sign out one device, and can sign out every other device.

How this report was made: the repo at `origin/main` bcae3693, the installed `@supabase/auth-js` 2.109.0, and the
incident / MFA history (INC-11, 181, 184, 185, MFA-LIST-400, NO-SHARED-SIGNOUT). **No database connection, no Supabase
API call, no write.** Facts about Supabase Auth (GoTrue) internals that the repo does not prove are marked
**[verify]**. Build step 1 proves them with a read-only preflight (column names and constraint types only, no values).

## 0. Today

- `components/settings/panes/account-pane.tsx` (ONBOARD-FIX-1 Part A) shows three device rows. "This device"
  (`deviceLabel(user-agent)` from `lib/settings/nav.ts`, e.g. "Chrome on Windows · active now"). "See every device ·
  soon". "Sign out of all devices", a confirm popup that runs `logoutAction`.
- `logoutAction` (`app/(site)/auth/actions.ts:148`) is `signOut({ scope: "global" })`. **The nav's "Sign out" uses the
  same action, so today every sign-out ends every device.** See Q3.
- Nothing reads `auth.sessions` for students. Team code reads it in `fn_team__mfa_ok()` (184): row exists, same user,
  still aal2. Account deletion (181) deletes the user's `auth.refresh_tokens` and `auth.sessions` rows with raw SQL.

## 1. What `auth.sessions` / `auth.refresh_tokens` hold, and what is safe to show

`auth.sessions` has one row per sign-in, on every device, by any method (password, Google, e-mail code / link). The repo
proves `id`, `user_id`, `aal` (184 preflight) and `created_at`, `updated_at`, `not_after`, `user_agent` (the QA AAL2
helper inserts them). The other columns are from GoTrue's schema **[verify]**.

| Column | Holds | Show to the student? |
|---|---|---|
| `id` uuid | session id. The same value is the `session_id` claim in that session's access token | **Never shown.** Used only as the opaque handle for "Sign out" on the student's own rows. It grants nothing without that session's refresh token |
| `user_id` | owner | filter only (`= auth.uid()`) |
| `created_at` | sign-in time | **yes**: "Signed in 12 Dec" (date only) |
| `refreshed_at` (timestamp **without** time zone, UTC) / `updated_at` | last token refresh, about once per token lifetime while the app is in use **[verify]** | **yes, as a range**: "Active now" (current) / "Today" / "Yesterday" / "3 days ago" / "Over a month ago". Accurate to about one token lifetime (default 1 h) |
| `user_agent` text | the browser's raw User-Agent at sign-in. **Set by the client, so it can contain any text** | **only as a label**: the server maps it with the existing allow-list `deviceLabel()` to "Chrome on Windows". Unknown → "This browser" / "Unknown browser". The raw string never reaches the page |
| `ip` inet | the address GoTrue saw. Through the Worker this is often Cloudflare's, not the student's (OTP-ATTEMPT-LIMIT §1) | **never**: not selected by the function at all. No location either (it would need IP lookup) |
| `aal`, `factor_id` | MFA level / factor (team only) | not shown to students (Q5 for team) |
| `not_after` | hard expiry (time-box) | filter only: rows with `not_after <= now()` are dead and are hidden. **The QA AAL2 helper's fixture rows have `not_after = now()`, so they never appear** |
| `tag`, `oauth_client_id`, `scopes`, `refresh_token_hmac_key`, `refresh_token_counter` | internal / secret material **[verify names]** | **never selected** |

`auth.refresh_tokens` holds `token` (**a secret**), `session_id`, `revoked`, `parent` and timestamps. **The feature does
not read it.** `refreshed_at` on the session is enough for "last active", so no code touches the token column.

Volume: project settings are single-session OFF, time-box 0 and inactivity timeout 0 (read on 24 Dec, MFA-LIST-400). So
a session that never signs out stays valid forever, and a student who signs in often can collect dozens of rows. The
list needs a cap (Q4).

## 2. Safest design (recommended)

### 2a. "Sign out all other devices": Supabase's own API, no SQL

`supabase.auth.signOut({ scope: "others" })` (auth-js 2.109: `POST /logout?scope=others` with the student's own token).
GoTrue deletes every other session row of that user itself. It runs as a server action with the student's server
client, like `logoutAction`, and needs no migration. This fully meets the INC-11 lesson ("prefer Supabase's own path").

### 2b. Listing and "sign out this one device": two SECURITY DEFINER functions (migration 189)

The API cannot do these. auth-js 2.109's admin API has `signOut(jwt, scope)` (needs **that** session's access token,
which we never hold), `listUsers`, `getUserById`, factors, passkeys and OAuth clients. There is **no list-sessions and
no delete-session-by-id endpoint**, for users or admins. So listing and single-device revoke need SQL over
`auth.sessions`, which only a SECURITY DEFINER function owned by the migration owner can read (181 / 184 precedent).

```
public.fn_my_sessions()
  RETURNS TABLE (session_id uuid, signed_in_at timestamptz, last_active_at timestamptz,
                 user_agent text, is_current boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  -- WHERE s.user_id = auth.uid() AND (s.not_after IS NULL OR s.not_after > now())
  -- last_active_at = COALESCE(s.refreshed_at AT TIME ZONE 'UTC', s.updated_at, s.created_at)
  -- is_current     = s.id = <well-formed auth.jwt()->>'session_id'>  (the 184 uuid check, else false)
  -- user_agent cut to 512 chars; ORDER BY last_active_at DESC LIMIT 50; auth.uid() NULL → no rows
  -- never selects ip, tag, factor_id, refresh-token columns

public.fn_sign_out_session(p_session_id uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
  -- auth.uid() NULL                       → {success:false, code:'NOT_SIGNED_IN'}
  -- p_session_id = current session_id     → {success:false, code:'CURRENT_SESSION'}   (use Sign out instead)
  -- DELETE FROM auth.refresh_tokens WHERE session_id = p AND user_id = auth.uid()::text;
  -- DELETE FROM auth.sessions       WHERE id = p AND user_id = auth.uid();
  -- 0 rows (unknown id OR another user's id) → {success:false, code:'NOT_FOUND'}  — one answer for both: no oracle
  -- 1 row                                   → {success:true,  code:'SIGNED_OUT'}
```

- **Grants:** `REVOKE ALL … FROM PUBLIC, anon`. `GRANT EXECUTE … TO authenticated` only. **No service_role grant**: the
  server calls them with the student's own client, so `auth.uid()` is the student. Postflight (184 style): prosecdef,
  `search_path ''`, anon / PUBLIC cannot EXECUTE, the body contains `auth.uid()` on every statement.
- **Fully qualified names** everywhere (`pg_catalog.now()`, `auth.sessions`), as in 181 / 184.
- **Preflight** refuses the migration unless the owner can SELECT / DELETE `auth.sessions` and `auth.refresh_tokens`, the
  needed columns exist, **and** the foreign keys from `refresh_tokens.session_id` and `mfa_amr_claims.session_id` to
  `sessions.id` are `ON DELETE CASCADE` **[verify]**. Then a deleted session can leave no orphan row behind.
- **Why the student sees raw `user_agent` through the RPC at all:** the function returns it to our server, which turns it
  into the label. A student calling the RPC directly sees only their own browsers' strings. That is their own data, so it
  is acceptable. The alternative, parsing in SQL, is brittle; Q6 offers it anyway.
- **App:** `lib/settings/sessions.ts`: the server loader (rpc → `{ id, label, signedIn, lastActive, current }`, label via
  `deviceLabel`) and two server actions (uuid check first, map codes to fixed texts, `revalidatePath('/settings')`).
  The pane replaces "See every device · soon" with the list (a popup or an inline card, per mockup v4).

### 2c. What a revoked device sees

- Its next page request: the middleware's `getUser()` calls `/auth/v1/user`. GoTrue finds no session row and answers
  `session_not_found` **[verify]**, which `classifyAuthResult` treats as `none`, so the device goes to the sign-in page.
  Its refresh token is gone, so it cannot refresh.
- **Gap (same as today's global sign-out):** the access token it already holds stays signature-valid until it expires
  (project JWT expiry, default 3600 s, not read). Until then, direct PostgREST calls with that token still pass student
  RLS, which checks only the signature. **Team access ends at once**: since 184, `fn_team__mfa_ok()` needs the session
  row. Closing the student gap would mean a session-row check in every RLS policy, which is out of scope. The copy should
  not promise "instantly" (Q7).

## 3. INC-11 lessons applied

INC-11 came from an **INSERT** that gave an `auth.users` row a shape Supabase never writes. This design:

- **Writes nothing new into `auth.*`.** No INSERT, no UPDATE. "Sign out others" is Supabase's own endpoint.
- **Single-device revoke is a DELETE of exactly what GoTrue itself deletes** on `/logout?scope=local`: the session row,
  with its refresh tokens and MFA amr claims removed with it **[verify cascade, §2b preflight]**. It is the per-row form
  of what 181 already does in production for a whole account. A missing row is a state GoTrue produces itself every
  time someone signs out, so it cannot leave a row Supabase cannot read.
- **The INC-11 rule is kept:** the gate calls the Auth API after the apply (§5 D-8): `listUsers` = 200, and the
  revoked session's `getUser` = `session_not_found` while the kept session's = 200.
- Rollback `docs/database/rollback/189_rollback.sql`: `DROP FUNCTION` of both. No data to restore. A deleted session
  cannot be brought back, and that is the intended effect.

## 4. Team MFA and the QA gates

**Team MFA (184, flag ON):**
- Revoking a team member's other session ends team access on that device at once (its row is gone, so
  `fn_team__mfa_ok()` is false). This is intended.
- Supabase's TOTP verify deletes every session of that user below aal2 (MFA-LIST-400 root cause). A team member's list
  therefore shrinks after each verify. Nothing to build, only expected behaviour for the gate and the docs.
- An AAL1 (password-only) session of a team member could end their AAL2 sessions. That is a nuisance, not an escalation,
  and `logoutAction` (global) already lets any session do it today (Q5).
- `fn_team__mfa_ok` and the 184 functions are **not touched**. Neither is MFA_TEAM_TOKEN_AUDIT's helper. The new gate is
  **"not team"** there unless D-7 needs a team token, in which case it is **converted** through `_qa-aal2-session.cjs`.

**QA gates (NO-SHARED-SIGNOUT, `scripts/test_no_shared_signout.cjs`):**
- **N-1 forbids `signOut({ scope: 'others' })`** in `scripts/live|e2e|ci`. That is correct: on a permanent QA identity
  it would kill every parallel job's session (the MFA-LIST-400 failure class). The live proof of "sign out others"
  therefore runs **only on a throwaway student** (`_throwaway-student.cjs`). The gate needs a narrow extension:
  - **N-1b:** `scope: 'others'` is allowed only on a client signed in from `createThrowawayStudent()`, inside its
    try / finally.
  - **N-9 (new):** `rpc('fn_sign_out_session'…)` / `fn_sign_out_session(` in scripts only (i) inside a rolled-back SQL
    transaction on fixture session rows the gate inserted, or (ii) on a throwaway student's client. Never on a QA
    identity.
  - **N-3's click regex** gains the new buttons (`[data-device-signout]`, `[data-signout-others]`).
  - Negative controls for each: a broken copy is caught (the N-8 pattern).
- `test_nav1_student.cjs` S-9 (manual, global sign-out as qa-student) stays a known hazard. It is unchanged here.

## 5. Gates and negative controls

**New live gate `SIGNED-IN-DEVICES-LIVE`** (`scripts/live/test_signed_in_devices_189.cjs`, shard db, `--pre` before the
apply, run alone per [[live-gates-never-parallel]]). SQL parts run inside BEGIN … ROLLBACK with stand-in accounts on
`example.invalid` and fixture `auth.sessions` rows made by the transaction (the 181 / PRIVACY gate pattern). The after-run
check: no fixture id or marker is left.

| ID | Check | Negative control |
|---|---|---|
| D-1 | list = exactly the caller's live rows; result columns pinned (`session_id, signed_in_at, last_active_at, user_agent, is_current`): **no `ip`** | user B's rows never appear for A; an expired row (`not_after` past) is hidden |
| D-2 | `is_current` true only for the token's `session_id` | malformed / missing `session_id` claim → all false (fail closed) |
| D-3 | revoke own other session → that row, its refresh tokens and its amr claims are gone; the caller's other rows are untouched | — |
| D-4 | **user B's session id → `NOT_FOUND`**, B's row byte-identical | the same answer as a random uuid (no existence oracle) |
| D-5 | current session id → `CURRENT_SESSION`, row untouched | — |
| D-6 | no `auth.uid()` (token without `sub`) → `NOT_SIGNED_IN` / no rows; NULL id → `NOT_FOUND` | — |
| D-7 | anon → 42501 on both; PUBLIC has no EXECUTE; prosecdef + `search_path ''` | team: revoking a team member's other aal2 row → `fn_team__mfa_ok()` false for that token (flag ON, via the helper) |
| D-8 | **after apply, Auth API (INC-11 rule)**: one throwaway student signed in twice (A, B). rpc list from A shows 2 rows, one current. Revoke B → B's `getUser` = `session_not_found`, B's refresh fails, A's `getUser` = 200. Sign in C, then A's `signOut({scope:'others'})` → C dead, A alive. `listUsers` = 200. Throwaway removed in `finally` | B revoked by a **second** throwaway → `NOT_FOUND`, B still alive |
| D-9 | `--pre`: a copy of the function without `user_id = auth.uid()`, created inside the rolled-back transaction, **fails D-1 and D-4** (proves the gate can see the hole) | — |

**Offline, the same change:**
- **SECDEF-RATCHET:** +2 entries in `scripts/secdef/allowlist.json` (owner's #54 review). The SECDEF totals pinned in
  PUBLISH-CONFIRM-LIVE A-1 and EXAM-LOGO-1-LIVE A-1 go up by 2 ([[secdef-allowlist-new-functions]]).
- **SERVICE-ROLE-RPC-GRANTS** (`scripts/secdef/service-role-rpcs.json`): both RPCs listed as user-client, authenticated only.
- **TYPES-1:** types regenerated after 189.
- **NO-SHARED-SIGNOUT:** N-1b, N-9 and the N-3 regex extension, each with its negative control.
- **Unit tests:** `deviceLabel` on hostile UA strings (HTML, 10 KB, empty → a fixed label, never echoed). The
  last-active buckets, with the UTC `refreshed_at` conversion. The pane: the current row has no "Sign out" button.
- Server-checks (4 modes) locally ([[server-checks-before-push]]).
- **Release class:** auth + DB → one full `live: true` dispatch (SPEED-RULES-1). Backup → TLS → `--pre` → dry run →
  apply 189 → verify → ledger, owner's "go DB". DEPLOY-BEFORE-ACTIVATE: the code tolerates a missing RPC (the list
  shows the "soon" row) until 189 is applied. Or apply 189 first, which is harmless because no caller exists yet.

**Size:** no new npm dependency: `deviceLabel` is reused, not `ua-parser-js` (~20 KB). Estimate +3–6 KiB of worker for
one client component and two server actions, against a cap of 22,528 KiB (last measured ~17.7 MiB). No table, no index
(GoTrue indexes `sessions.user_id` **[verify]**). One indexed read per Settings › Account view.

## 6. Recommendation

Build it as above: **API for "sign out others", two narrow SECURITY DEFINER functions in 189 for the list and the
single-device revoke.** Own rows only, the current session refused, no IP, labels only, `authenticated` only. One lane,
one live dispatch. Order: migration + gate `--pre` + offline pins → owner "go DB" → apply → app code → server-checks →
"release". It does not depend on 187 / 188 (separate tables and functions). 189 is free to apply before or after them.

## 7. Not in scope

Location or IP display. New-device e-mail alerts. Renaming devices. Revoking team members' sessions from the admin
studio. A session check in RLS (§2c gap). The S-9 hazard.

## 8. Open questions for the owner

1. **Approve the design in §2** (API for "others", SQL functions for list and one-device revoke)?
2. **Rows in the Devices card:** keep "Sign out of all devices" (global, includes this one) **and** add "Sign out of
   all other devices"? Or replace it with "others" only? Recommended: list + one "Sign out of all other devices" button,
   and keep the global one.
3. **The nav "Sign out" is global today.** With a device list, switch it to `scope: "local"` (this device only) and
   leave "everywhere" to Settings? Recommended: yes. It is a separate, small change and also lowers QA risk. Note:
   the password-change sign-out stays global.
4. **List length:** show the 10 most recently active, then "N older sessions" folded? Or hide sessions idle > 90 days?
   They are still valid, so recommended: fold them, never hide.
5. **Team accounts:** may an AAL1 session end an AAL2 session (as global sign-out already allows)? Should team rows
   show "Verified with authenticator"? Recommended: allow; no tag in v1.
6. **Raw user-agent via the RPC** (own data, to our server only) is acceptable? Or parse to a label inside SQL?
   Recommended: the server label.
7. **Copy for a revoked device:** "Signed out. That device will need to sign in again." (no "instantly", §2c)?
8. **NO-SHARED-SIGNOUT extension** (N-1b, N-9) approved as a security-gate change in this lane?

## 9. To verify at build step 1 (read-only, before any write)

Column names of `auth.sessions` (refreshed_at, ip, tag, …). The `ON DELETE CASCADE` of `refresh_tokens.session_id` and
`mfa_amr_claims.session_id`. The index on `sessions.user_id`. All from the catalogue, names and types only. GoTrue's
`session_not_found` on `/user` after a row delete is proven live by D-8.

## 10. Build (26 Dec 2026, owner answers to §8)

Answers: (1) design approved, [verify] read-only first; (2) per-device Sign out (not on This device) + "Sign out all
other devices" (scope others) + the existing "Sign out of all devices"; (3) nav Sign out = this device only; (4) 5, then
"Show N more"; (5) team members need AAL2 to end other sessions, students unaffected; (6) the raw user agent stays on the
server; (7) the device and Settings texts; (8) "NO-SHARED-SIGNOUT N-1b + N-9 approved by name (throwaway students /
rolled-back test sessions only); any other diff = stop."

### 10a. Read-only verify (production catalogue, after CI-DB-WAIT; names, types and counts only)

- `auth.sessions`: id, user_id, created_at, updated_at, factor_id, aal, not_after, refreshed_at (timestamp **without** time
  zone), user_agent, ip, tag, oauth_client_id, refresh_token_hmac_key, refresh_token_counter, scopes. No trigger.
- **Cascade confirmed:** `refresh_tokens_session_id_fkey` and `mfa_amr_claims_session_id_fkey` are both ON DELETE CASCADE.
  Deleting a session row removes its refresh tokens and amr claims: no explicit token delete is needed (the function
  does exactly what Supabase's own sign-out does). 0 orphan refresh tokens today.
- `updated_at` moves with every refresh (it equals the newest refresh token's time on all sessions); `refreshed_at` is
  mostly NULL. Last active = GREATEST(updated_at, refreshed_at as UTC, created_at).
- Auth config (read-only): **JWT lifetime 3600 s**, no session time-box, no inactivity timeout, refresh-token rotation on.
  So "within about an hour" is right: a revoked device keeps a valid access token until it expires, at most 1 hour.
- Today: 1,319 sessions over 24 accounts (max 729 for one account, p50 1); 11 without a user agent.

### 10b. What was built

- **189** `fn_my_sessions()` + `fn_sign_out_session(uuid)`: SECURITY DEFINER, search_path "", authenticated only
  (PUBLIC / anon / service_role revoked), auth.uid() rows only, never ip / tag / factor / token columns. Preflight checks
  the columns, the two cascades and the privileges; postflight checks SECURITY DEFINER + search_path (NULL-safe), grants,
  the exact own-row DELETE (exactly one) and that the list writes nothing. Rollback drops both; chain = none (probed).
- App: Devices card (list, 5 + "Show N more", per-device Sign out, "Sign out all other devices" and "Sign out of all
  devices" behind confirms); `logoutAction` = scope local; `signOutEverywhereAction` = global; the middleware adds
  `?m=device-signed-out` when the browser sent an auth cookie but the session is gone.
- Gates: SIGNED-IN-DEVICES (offline, 31 controls); SIGNED-IN-DEVICES-LIVE (SQL, rolled back; `--pre` / `--local` add
  the broken-copy control D-9); SIGNED-IN-DEVICES-AUTH-LIVE (one throwaway student: revoke, refresh refused, scope
  others). NO-SHARED-SIGNOUT N-1b + N-9 with 9 new controls. SECDEF allow-list +2 class A (pending 189) and its mirrors.

### 10c. Local proof (copy of the pre-186 backup + 186, 127.0.0.1)

Gate `--local --pre` 20/20; 189 applied → gate ALL PASS → rollback clean → existing data unchanged. Six broken
copies of 189 refused by its postflight: anon grant, ip read, delete without the user filter, no search_path, a second
DELETE, service_role grant.

### 10d. Limits to know

- A direct call to Supabase's own `/logout?scope=others|global` with a team member's AAL1 token cannot be AAL-gated by
  us; only our buttons and `fn_sign_out_session` are. Global sign-out already allowed that before this lane.
- The student's own token can call `fn_my_sessions` directly and see their own browser strings (their own data).
- The admin menu's Sign out also becomes this-device-only (same `logoutAction`).
- The notice shows when the device next opens a signed-in page; a public page shows the visitor as signed out.

### 10e. Owner approval of the build (26 Dec 2026)

"Accepted." Approved by name:
- the AAL1 text "Verify with your authenticator app first, then try again.";
- the QA-guard Q-11 reviewed exceptions (this gate's own test auth.sessions rows and the fake-AAL2 refusal case) and the
  MFA token-audit registration;
- the SIGNIN-REDESIGN-1 S-5 and FORM-VALIDATION-STYLE fingerprint re-pins, for the approved auth files only;
- the SESSION-RACE-1 new-notice expectation;
- NO-SHARED-SIGNOUT N-1b + N-9, with a single throwaway in the `--auth` part.

Any other security-gate diff = stop. Limits (§10d) accepted. POSTFLIGHT-NULL-PASS noted.

Order: 189 is applied only after Part B 187 / 188 is applied and verified, on the owner's "go DB" (one DB lane at a
time). The push comes after AUTH-UI-SPLIT and Part B, with the full offline list after the rebase.

## 11. Applied — 26 Dec 2026 (owner "go DB + release", one window)

Prerequisites (owner): Part B 187 / 188 applied and verified (main 744149ec), AUTH-UI-SPLIT (487d9c4b) and
IMPORTER-MESSAGES (0b52e495) live, CI green.

- Rebased on main 0b52e495 (9 files with conflicts, all resolved keeping both sides; no fingerprint re-pin needed after the merge).
  `.next` deleted. OFFLINE-LOCAL 266/266 on Node 20.19.4; server checks 14/14 (build, SHARP-TRACE, STABLE-KEY,
  ROUTE-JS-BUDGET, FAKE-SUPABASE-FENCE --build, off / on / refuse / hang), log scan 0 findings.
- CI-DB-WAIT (a real wait loop) before every script that reached the database. DB tools read the main checkout's
  `.env.local` through an in-memory redirect; nothing copied into the worktree.
- Backup `pre-189-2026-12-26T13-09-06-resilient`: 203 tables, 26,900 rows, manifest verified 100 %, own orphans 0.
  TLS: 4/4 public roots (GitHub, Vercel, Cloudflare, Supabase).
- Pre-apply on production, one at a time: SIGNED-IN-DEVICES-LIVE `--pre` 20/20 (incl. D-9 control); the GATE-SEARCH-WIDE set
  (every live gate scanning all functions / policies): SECDEF-RATCHET 8/8, RLS 13/13, EXAM-LOGO-1-LIVE, PUBLISH-CONFIRM-LIVE,
  PAY1-B6-LIVE, RBAC-SWITCH-LIVE, SINGLE-SOURCE-LIVE, PAY1-B1-LIVE, SERVICE-ROLE-RPC-GRANTS-LIVE 4/4, SEC-HARDEN-167-LIVE 33/33,
  PAY1-REVOKE-LIVE: all green. EXAM-INTAKE-E2-LIVE L-0a (migration files on disk): 189 added to its list (PINNED-GATES-1), 18/18.
- Dry run OK (473 ms). **189 APPLIED 13:27Z**, ledger row APPLIED (938 ms, backup checked by the runner).
- Verify (read-only catalogue): public SECURITY DEFINER 159 → 161 (exactly +2); both functions one overload, DEFINER,
  `search_path=""`, EXECUTE authenticated only (anon, service_role, PUBLIC: none); the delete is
  `WHERE s.id = p_session_id AND s.user_id = v_uid`. SIGNED-IN-DEVICES-LIVE (applied) 19/19 + D-9 skipped: current
  session refused (D-5), another user's id = NOT_FOUND (D-4), team AAL1 refused (D-7), cascade (D-3). Auth API after the
  apply (no sign-in): health 200, settings 200, admin list OK. GATE-SEARCH-WIDE set again after the apply: all green.
- Allow-list pending markers removed (2 lines, max unchanged 161 / 78 / A 78); SECDEF-RATCHET 8/8 with no NOTE.
  `db:types:check` OK: types/database.ts already matches the live schema (the hand edits are what the generator writes).
- The signed-in Auth part (SIGNED-IN-DEVICES-AUTH-LIVE, throwaway student) runs in the release dispatch only (lanes never sign in live).
