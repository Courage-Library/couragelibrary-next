# TOPIC-MASTERY-1b — Step 0 (read-only)

Date 1 Jan 2027. Worktree `C:/cl-topic-mastery-1b`, branch `feat/topic-mastery-1b` from origin/main `cd6a0000` (UI-0b,
which includes TM-1a `08e796b7`). Nothing written anywhere but this file. No database access in this step.

## 1. Short answer

- **(1) Helper:** `lib/mastery/topic-status.ts`, server-only. It calls `fn_topic_status` (197, live) through the student's own
  session client, at most 200 ids per call, cached per request (React `cache`, keyed by the sorted id list). It fails
  closed: if the student is signed out, the call errors, the shape is wrong, or an id is dropped, that id is `"unknown"`
  with no steps. StatusChip and TopicRail already render nothing for that, so the student never sees a made-up status.
- **(2) Admin editor:** a "Topic mastery rules" panel on `/admin/system` for the existing `premium_system_configs` row
  `TOPIC_MASTERY_RULES`. It uses the same 11 keys, ranges and cross-checks as the SQL, so what the editor accepts the
  function also uses, and the editor refuses anything the function would ignore. Every change writes an
  `admin_audit_logs` row. No migration is needed: the service role can already write both tables. The lane writes no
  row. After production runs the editor, a row is written only if the owner saves one.
- **(3) Switch-on:** both places are in lanes that are mid-build or about to build.
  - UI-1 (Today's weak topics): built and committed in `C:/cl-ui-1`, waiting for your named OK on its gate diff.
  - UI-4 (Learn topic rows): approved, but its build has not started. Its base is still `d3422511`, without UI-0b.
  - On main today, nothing renders StatusChip or TopicRail on Learn or Today; both arrive with those lanes.
  - So, per the brief, TM-1b exposes the helper only and hands those lanes a short contract (§4). Decision D1.

## 2. What exists

| Piece | Where | State |
|---|---|---|
| `fn_topic_status(uuid[]) → jsonb` | migration 197 | live since 10:09Z. Returns `{success, code, rules_source, rules, topics[]}`; per topic `status` (the StatusChip keys `not-started … mastered`), `answered`, `correct`, `accuracy`, `trend`, `last_answered_at`, `steps {learned, practiced, mocked, revised, mastered}` (true / false / null). Codes NOT_SIGNED_IN, TOO_MANY_TOPICS (>200), OK. authenticated only. |
| StatusChip | `components/student/status-chip.tsx` | same 6 keys; any other value renders nothing |
| TopicRail | `components/student/topic-rail.tsx` | draws only the steps that are true / false; unknown steps are not drawn |
| Today weak topics | UI-1 `components/today/today-view.tsx` + `lib/study-plan/server.ts` (not on main) | top 3 by open mistakes; rail shows learned only, from its own 2 reads (`learnedSteps`, comment: "TM-1b replaces this with fn_topic_status") |
| Learn topic rows | UI-4 plan (not built) | owner D2/D3/D4: no chip, no status filters, no "Learn these first" until TM-1b; rail learned-only |
| Server session client | `lib/supabase/server.ts` `createServerSupabaseClient()` | already one per request (React cache); `auth.uid()` = the student |
| Settings page | `app/(site)/admin/system/page.tsx` | `system.view`; Studio settings are shown **read-only** ("this page never writes"); only the brand/photo panels write (`system.branding`, audited through RPCs) |
| Config table | `premium_system_configs` (037) | `config_key` unique, `is_enabled`, `config_value jsonb`, `updated_by`, `updated_at`; service role full access; team read owner-only (179) |
| Audit | `admin_audit_logs` (037) | append-only (mutation trigger); app-side inserts already used (`admin/actions.ts`, `exams/logo-actions.ts`, `help/tickets/actions.ts`) |

## 3. Build plan (after OK)

1. **`lib/mastery/topic-status.ts`** (`import "server-only"`):
   - `getTopicMastery(topicIds: string[]): Promise<Map<string, TopicMastery>>`, where
     `TopicMastery = { status: TopicStatus | "unknown"; steps: RailState | null; answered: number | null; accuracy: number | null }`.
   - Ids are checked as uuids, de-duplicated and sorted, then sent in chunks of at most 200.
   - Per-request cache: `cache()` on a key string, so two components that ask for the same topics make one call.
   - Fails closed: on NOT_SIGNED_IN, an error, an exception, a bad shape, an unknown status value, or an id missing from
     the answer, that id is `"unknown"` with null steps.
   - Logging: the error code only, never the user id.
   - It uses only the session client, never the service-role client, so a student can only ever see their own rows (RLS
     via `auth.uid()` inside the function).
2. **`lib/mastery/rules.ts`** (pure): the 11 keys, defaults, ranges and 4 cross-rules exactly as in 197's SQL, plus
   `parseRules` and `validateRules`. The gate parses the ranges out of the migration text, so the two cannot drift apart.
3. **Editor** on `/admin/system`:
   - A server panel shows each value, whether it comes from the row or the default, the last change (who by masked
     role, not address; when), and the rules.
   - A small client form has 11 whole-number fields with inline range messages and Save. "Use defaults" turns the row
     off (`is_enabled false`); it does not delete it.
   - A server action does the guard (D4), validation, optimistic check on `updated_at`, audit (D5), upsert by
     `config_key`, then `revalidatePath`.
   - Styles: existing classes or a route-level CSS Module only (root CSS headroom is about 148 B).
4. **Gate TOPIC-MASTERY-1B** (offline, class security), with negative controls. It checks:
   - the helper's fail-closed cases: each error → unknown, never a status;
   - that the helper is session-client only and server-only;
   - that the rules mirror the SQL (ranges parsed from 197);
   - the editor: guard key, validation, audit before write, no delete, refusal on conflict;
   - that StatusChip and TopicRail render nothing for `"unknown"`.
5. Local fixture shots (fake Supabase) of the editor at 1440 / 360, then the offline list, server checks, prepush, push on
   "release", and ONE live dispatch (the editor writes a value that a SECURITY DEFINER function reads).

## 4. Contract for UI-1 / UI-4 (if D1 = a)

- UI-1 Today: replace `learnedSteps` with `getTopicMastery(weakIds)`.
  - Row: `<StatusChip status={m.status} />` and `<TopicRail steps={m.steps ?? { learned }} />` (D3 fallback).
  - The fn's `learned` is stricter. It counts the active subtopics' lessons too, and only lessons with a current
    published version. So a rail that showed "learned" on a topic with unread subtopic lessons will show "not yet".
- UI-4 Learn: one call per screen with the visible topic ids (one subject, well under 200). Chip + rail on the rows.
  Its D3/D4 extras (filters, "Learn these first") remain its own decisions.
- Neither lane calls the function directly. Both go through the helper, so the fail-closed rule lives in one place.

## 5. Owner decisions needed

- **D1 Switch-on.** (a, rec) TM-1b ships the helper + editor only. UI-1 switches Today on as a small follow-up after its
  release, and UI-4 switches Learn on in its build, once TM-1b is on main. (b) TM-1b waits until UI-1 and UI-4 are on
  main and does both switch-ons itself as TM-1c.
- **D2 Helper output.** (a, rec) status + steps + answered + accuracy (the numbers the fn already returns; UI-4's mockup
  has "82% in practice"). (b) status + steps only.
- **D3 Rail when the status is "unknown".** (a, rec) The lane's own learned-only rail stays as the fallback: it is real
  data and what production shows today. (b) Draw nothing.
- **D4 Who may edit.** A new permission key needs a migration, so it reuses one: (a, rec) `adaptive.configure` ("Change
  adaptive engine settings", admin-assignable); (b) `pricing.manage` (owner-only, "premium configuration").
- **D5 Audit without a migration** (no atomic RPC).
  - (a, rec) Audit first. Insert the audit row `TOPIC_MASTERY_RULES_UPDATE` with the old and new value, and refuse the
    change if that insert fails. Then write. If the write fails or hits a conflict, add a second row
    `TOPIC_MASTERY_RULES_UPDATE_FAILED`. This way no change is ever unaudited.
  - (b) Write first, then audit (the existing `admin/actions.ts` pattern; an audit failure is only reported).
- **D6 Activation.** (a, rec) The lane writes no row. The defaults stay in force until the owner saves in the editor on
  production (I never sign in there). (b) You want a row with the defaults written after the release: that is an
  owner-side save in the editor.
- **Note for UI-1 (not this lane):** once chips are real, a topic under "Weak topics" (ranked by open mistakes) can read
  "Strong". Whether Today should skip Strong / Mastered rows there is UI-1's call.

## 6. Gate changes expected (exact diff, then STOP for named OK)

- SERVICE-ROLE-RPC-GRANTS: one pinned call, `session  lib/mastery/topic-status.ts  fn_topic_status` (UI-1 edits the same
  file, one line apart: a trivial merge).
- RBAC-RA: the new action's permission key (D4).
- CI wiring for the new gate (ci-gates.yml, CI-SPEED-1 pin, CANON, gate classes).
- Possibly the `/admin/system` route budget (measured; if over, STOP, no raise).
- TOPIC-MASTERY-197-LIVE and the SECDEF pins are unchanged (no new function).

## 7. Not done / risks

- No database read in this step; the build measures nothing live (the fn's cost is TM-1a's measurement).
- The editor's "last change" line reads `admin_audit_logs` with the service role after the guard, and never shows an
  address.
- If UI-4 starts its build before TM-1b is on main, it keeps its approved no-chip plan. The switch-on then becomes a
  follow-up there, as in UI-1.

## 8. Owner decisions (1 Jan 2027)

D1–D6 approved as recommended:
- D1: TM-1b ships only the helper and the editor; UI-1 and UI-4 do the switch-on.
- D2: the helper returns status, steps, answered and accuracy.
- D3: when the status is unknown, the lane's learned-only rail is the fallback.
- D4: the editor uses `adaptive.configure`.
- D5 (a) confirmed: the audit row is written first, a "failed" row is added if the save fails, and no change is ever unaudited.
- D6 (a) confirmed: the lane writes no settings row, and the defaults apply until the owner saves in the editor on production.

Other conditions:
- Gate changes are shown as exact diffs, then STOP for a named OK.
- If /admin/system is over its budget, STOP; no raise.
- The helper fails closed ("unknown", never a fake status).
- Prepush; push on "release"; ONE live dispatch.

## 9. Release record (1 Jan 2027) — CLOSED

- Owner named OK for exactly the 4 gate lines; "release" was valid after CI-HYGIENE-2 and AUTH-SIGNUP-ENUM had pushed with green dispatches (main 5243aefc, dispatch 53173227422).
- Rebased onto 5243aefc as e6dcd0fd. The CI-SPEED-1 offline_added list conflicted with CI-HYGIENE-2's three gates; resolved by keeping all four, with no other change.
- On e6dcd0fd: OFFLINE-LOCAL 297/297, SERVER-CHECKS-LOCAL 10/10, prepush 53186006655 PASS (WORKER-SIZE 19,019 KiB of 22,528; ratchet 11 buckets OK).
- main + production e6dcd0fd: push run 53186896536 green, cloudflare-deploy 53189505567 green. Anonymous check: /api/health 200 version e6dcd0f; home, /auth/login and /api/health/image 200; /admin/system 307 signed out.
- ONE live dispatch 53190661972 (admin_mfa=true) GREEN on attempt 1, 0 FAIL lines: TOPIC-MASTERY-1B 9/9, SERVICE-ROLE-RPC-GRANTS 2/2, TOPIC-MASTERY-197-LIVE 28 lines.
- No TOPIC_MASTERY_RULES row was written (D6): the defaults stay in force until the owner saves in the editor on production (/admin/system → Topic mastery rules).
- Switch-on is left to the UI lanes (D1): UI-1 (Today) and UI-4 (Learn) call getTopicMastery() from lib/mastery/topic-status.ts; when the status is unknown they keep their learned-only rail (D3).
