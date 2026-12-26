# ONBOARD-FIX-1 Part B — report (migrations 187 + 188)

Status: **BUILT 26 Dec 2026, local only** — branch `feat/onboard-fix-1-b` in `E:/cl-onboard-1` (from main `bcae3693`).
Not applied, not pushed. **Owner 26 Dec 2026: all 7 security re-pins APPROVED by name; the fn_save_onboarding one-line
widening in 187 approved.** Waits for: (1) "go DB" from the owner (only when no other lane is in a DB step; CI-COST-1's
Z-1 dispatch first), (2) the push after AUTH-UI-SPLIT, with "release". Deletion switches stay OFF.

Decisions: owner, 25 Dec 2026 (Part B brief) and 26 Dec 2026 (wording approved with the phone change; decisions 1–5;
survey month only). Approved wording: `docs/legal/ONBOARD_FIX_1_PART_B_LEGAL_DRAFT.md`. The lawyer review of the
Privacy Policy (#123) stays open; v2 is an interim update.

## What changed

### Migration 187 — profile data (`20261226000187_onboard_fix_1_profile.sql`, rollback `187_rollback.sql`)

- **Phone:** `user_profiles_phone_check`: NULL or `+91` + 10 digits starting 6–9. The column already existed; no new
  column, no new grant. Own row only (RLS as before). Shown as "Not verified". Not in the public profile, the
  leaderboards or any view (gate B-3 searches every function body, view and policy).
- **Study time:** `daily_minutes` 10–600 in 5-minute steps (was 15/30/60/90/120). `fn_save_study_plan` = 183's body with
  only the minutes rule changed.
- **Post-graduate:** the qualification CHECK gains `postgraduate`. `fn_save_onboarding` = 177's body with ONE line
  changed (the qualification list). This function was not named in the brief; without it the onboarding wizard would
  refuse Post-graduate while Settings accepts it. Same signature, grants re-stated (authenticated only).

### Migration 188 — deletion (`20261226000188_onboard_fix_1_deletion.sql`, rollback `188_rollback.sql`)

- **15 days:** `fn_request_account_deletion` sets `erase_after = now() + 15 days` (was 7). Fresh sign-in (≤ 10 min) and
  the explicit "Restore my account" tap are unchanged.
- **Survey:** table `account_deletion_survey` (`id`, `answered_month` = the 1st of the month, `reason`, `used_for`,
  `stay`, `come_back`). Fixed codes only (CHECKs), no user id, no free text, RLS on with no policies, no grants to any
  client role. Written ONLY inside a new deletion request (new optional argument `p_survey jsonb`): unknown codes are
  dropped; a row is written only with at least one valid answer; never for ALREADY_PENDING or a refusal.
- **Retention 12 months:** the daily erase job first deletes answers 12 months old or more.
- Signature change: `fn_request_account_deletion(boolean)` → `(boolean, jsonb)` in the same migration (as 177 did), so
  the SECDEF max stays the same.

### App (behind switches; nothing new is visible on production until the owner turns it on)

- **Phone popup** (Settings › Account): the approved text EN, plus HI for a Hindi student; `+91` prefix; Indian mobiles
  only; "Not verified" tag; Remove. Shown ONLY when `LEGAL_V2_DATE` is set; until then the row stays "soon" and the
  number is never read. `savePhoneAction` checks the switch first; a missing field is refused (never a silent clear).
- **Study time:** the 4 presets + "Your own time" stepper (−/+ 5 minutes, 10 min–10 h).
- **Post-graduate** in the onboarding wizard and Settings.
- **15 days** in every deletion screen (`UNDO_DAYS = 15`); the refund "7 days" is a different rule and stays.
- **Survey:** with deletion ON, "Delete my account" opens the 4-question popup first (all optional, Skip). The answers
  wait in this tab's `sessionStorage` and go to the database only with the confirmed request. Switch OFF: the old
  e-mail request flow, nothing stored.
- **Legal v2:** `docs/legal/LEGAL_PAGES_v2.md` (the approved changes only) → `content/legal/legal-pages-v2.ts`. The
  pages show v2 only when `LEGAL_V2_DATE` holds a real date (it becomes the "effective from" date). Blocks marked
  for deletion ON / OFF follow `ACCOUNT_DELETION_ENABLED`. v1 is byte-identical.

## Switch plan (DEPLOY-BEFORE-ACTIVATE)

**Notice e-mail SENT 26 Dec 2026 (owner); effective 2 January 2027.** Turn-on needs ALL of: Part B code on main and
the production deploy verified; 187 applied (the phone check); the date reached. Then `LEGAL_V2_DATE` = `2027-01-02`,
not before 2 Jan (the value is not compared with today). Setting it in `wrangler.jsonc` is a code change + release, and
ONBOARD-FIX-1-B OB-11 (pins `""`) moves with it, with the owner's OK. If Part B is not live by 2 Jan, v1 simply stays
until it is; the date set is then the day it goes on (never earlier than 2 Jan).

1. Code on main → production deploy verified. `LEGAL_V2_DATE` stays `""`, deletion OFF.
2. The owner sends the student notice e-mail (draft in the legal draft file, EN + HI).
3. 7 days after the owner confirms it was sent: `LEGAL_V2_DATE` = that date → v2 legal text + phone popup go live
   together.
4. Deletion switches: separate owner decision (unchanged).

## Gates

| Gate | Result | Notes |
|---|---|---|
| ONBOARD-FIX-1-B (new, offline) | 12/12, self-test 33/33 | in the CI offline list + CI-SPEED-1 pin |
| ONBOARD-FIX-1-B-LIVE (new) | local Postgres: `--pre` ALL PASS; after apply ALL PASS | joins the CI live job in the post-apply commit (as 183) |
| ONBOARD-FIX-1 | 12/12, self-test 32/32 | OF-07 / OF-08 follow the survey popup and the stepper |
| ONBOARD-1-C | 12/12, self-test 44/44 | OC-05 PROPOSED (security); OC-09 pins the one approved Hindi line |
| PRIVACY-1-A | 11/11, PA-09 34/34 | PA-03 / PA-04 / PA-07 PROPOSED (security) |
| ONBOARD-1-C-LIVE, PRIVACY-181-LIVE | local: pass before AND after the apply | PROPOSED: ledger-aware minutes / window |
| SECDEF allow-list pins | pass | 188 signature pending; max unchanged |

### Security re-pins — APPROVED by name, owner 26 Dec 2026 (commits `a97468ab` + `e0913832`, written as PROPOSED)

1. **ONBOARD-1-C OC-05**: a 6th action `savePhoneAction`; the legal switch + session check first; `phone` written only
   there, keys exactly `phone` + `updated_at`, the value from `normalisePhone` or an explicit null.
2. **PRIVACY-1-A PA-03**: the survey reaches `finish()` only through `parseSurveyField` on both paths.
3. **PRIVACY-1-A PA-04**: the exact call `{ p_understood: true, p_survey: survey }` or `{ p_understood: true }`.
4. **PRIVACY-1-A PA-07**: the undo window is checked against 188 (15 days); 181 keeps its 7.
5. **SECDEF allow-list**: `fn_request_account_deletion(p_understood boolean, p_survey jsonb)` pending 188; max unchanged.
6. **ONBOARD-1-C-LIVE C-3 / C-5, PRIVACY-181-LIVE R-3 / R-8**: the expected values follow the ledger (187 / 188
   applied or not).
7. **FORM-VALIDATION-STYLE V-8**: the server pin of `settings/account/delete/confirm/actions.ts` moves to the Part B
   version (`cf4298c2…` → `da0ac3c7…`); validation unchanged; PA-03 / PA-04 pin the change.

### Other gate updates (not security; made to fit the approved change)

- BRAND2 C-10 and F11-SUPPORT SP-02: `content/legal/legal-pages-v2.ts` is skipped like v1 (approved legal text,
  generated verbatim; its "no guarantee" line is a disclaimer).
- LIVE-ISOLATION-1: PRIVACY-181-LIVE evidence line 283 → 285 (two lines added above it).
- MFA team-token audit: ONBOARD-FIX-1-B-LIVE = "not team" (35 not team).
- NO-PERSONAL-DATA: the fake test numbers are built at run time; no phone-shaped literal in the repo.
- `lib/supabase/middleware.ts` is byte-identical to main (an auth file pinned by SIGNIN-REDESIGN-1); its comment
  still says "within the 7 days" — comment only, the code reads the database's date. Backlog MIDDLEWARE-COMMENT-15
  (owner: a later lane).

## Notes for the owner

- **New copy line** — APPROVED 26 Dec: survey note "Saved only with your deletion request, without your name, e-mail or Courage ID."
- **"Account set to be deleted" screen** — CHANGED (owner 26 Dec): "Sign in and tap Restore my account before then." plus
  the Hindi line under it (the screen is shown signed out, so both). PRIVACY-1-A copy pin follows.
- **Residual (survey)** — ACCEPTED by the owner 26 Dec: the survey row is written in the same transaction as the request. A database superuser could
  link them by transaction id while the request is pending. The app and every client role cannot (no id, month only, no
  grant). Accepted unless the owner wants a delayed write.
- **Older own-row reads:** `services/user-profile.service.ts` reads the whole own profile row (incl. the phone) after
  sign-in to make sure it exists; the result is thrown away at every call site. Pinned by OB-03; not changed (auth path).
- **Local run note:** ONBOARD-1-LIVE L-2 / L-3 and PRIVACY-181-LIVE S-1b / E-2* fail on the local Postgres copy before
  AND after the migrations (no blocklist / tombstone / personal rows locally). Re-check with `--pre` on the live
  project at "go DB".

## At "go DB" (in order)

CI-DB-WAIT (a real wait loop before EVERY script that can reach the database, read-only included) → backup `pre-187-188 --resilient` (100%) → one TLS check → live gates `--pre`, one at a time: ONBOARD-FIX-1-B-LIVE,
ONBOARD-1-LIVE, ONBOARD-1-C-LIVE, PRIVACY-181-LIVE, PRIVACY-185-LIVE, SECDEF-RATCHET, exam-intake-e2, GATE-SEARCH-WIDE set
→ dry-run → apply 187, verify, apply 188, verify → ledger → `gen-types --check` → remove the pending marker + old
allow-list entry → gates again (applied). (Planned: wire ONBOARD-FIX-1-B-LIVE into the CI live job — NOT done, see "Applied".)

## Applied — 26 Dec 2026 (owner "go DB"; release the same day, before AUTH-UI-SPLIT)

- Backups: `pre-187-188-2026-12-26T03-52-53-resilient` (pre-gates) and `pre-187-188-apply-2026-12-26T04-16-35-resilient`
  (the apply's), both manifest verified 100%, own orphans 0. TLS: 4/4 public roots. CI-DB-WAIT before every script.
- Pre-apply on production: 13 of 14 green; SECDEF-RATCHET SR-5 red (the pending entry of a REPLACED function was taken
  off max: 159 > 158). Owner: proceed with stop conditions (backlog SECDEF-PENDING-REPLACE). EXAM-INTAKE-E2-LIVE L-0a
  lists 187 + 188 (PINNED-GATES-1).
- Dry runs OK (485 / 614 ms). **187 APPLIED 04:20Z, 188 APPLIED 04:21Z** (ledger rows APPLIED, same transaction).
- Verify 187: phone CHECK, Post-graduate, minutes 10–600 / 5; both functions DEFINER, `search_path ""`, authenticated
  only; no saved phone breaks the rule; anon cannot read phone.
- Verify 188 (owner stop conditions, all met, no rollback): SECDEF-RATCHET 8/8 at 159 / 76 / A 76; the old
  `(boolean)` signature gone, one overload; the new `(boolean, jsonb)` DEFINER, `search_path ""`, authenticated only;
  erase job service_role only; survey table RLS on, no policies, no grants, empty.
- Allow-list: old entry + pending marker removed, max unchanged; SECDEF-RATCHET 8/8. PRIVACY-1-A PA-09: the pre-apply
  control became two post-apply controls (35/35).
- Post-apply round on production (one at a time): SECDEF-RATCHET, USERNAME-1-LIVE, ONBOARD-FIX-1-B-LIVE, ONBOARD-1-LIVE,
  ONBOARD-1-C-LIVE, PRIVACY-181-LIVE, PRIVACY-185-LIVE, EXAM-INTAKE-E2-LIVE, RBAC-SWITCH-LIVE, SINGLE-SOURCE-LIVE,
  PAY1-B1 / B3 / REVOKE all green; RLS P-6d red (its marker phone +910… broke 187's CHECK, 23514) → owner approved by
  name the marker `'+91' + '6' + '0'.repeat(8) + '6'` → RLS 13/13. 14/14.
- Types regenerated (db:types): identical to the hand edits plus `ComputedFields: never` on account_deletion_survey.
- **ONBOARD-FIX-1-B-LIVE stays a LOCAL gate (not in the CI live job).** Its B-9 rollback check runs 187/188's rollback
  DDL (ALTER TABLE user_profiles, DROP FUNCTION) inside a rolled-back block on every run — fine one-at-a-time locally,
  but in a parallel CI shard it takes an exclusive lock on user_profiles and breaks I-5 LIVE-GATE-NO-DDL. CI keeps the
  offline gate ONBOARD-FIX-1-B; the applied behaviour is covered in CI by ONBOARD-1-C-LIVE (minutes), PRIVACY-181-LIVE
  (15 days), RLS P-6d (phone privacy) and SECDEF-RATCHET.
- Switches: deletion switches OFF; LEGAL_V2_DATE empty (2027-01-02, set on or after that day with an OB-11 re-pin).
