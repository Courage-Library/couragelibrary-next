# RBAC-FIX — revised design: owner-controlled roles built from fixed permissions

Status: **ACCEPTED with changes** (owner, 20 Dec 2026): ★1–★3 as proposed; ★4 (§4b: taxonomy writes, `premium_system_configs` and
`admin_audit_logs` reads) on condition — the proof is §11, the Staff-preset live check is a 179 gate. The Owner is the
owner's real admin account, not the QA admin. Migration 178 is **drafted** (§10), not applied: production backup, dry
run and apply wait for the owner's "go DB".
Step 0 verdict (unchanged): **not exploitable** — `user_metadata` decides nothing. This design replaces the fixed
`admin` / `staff` roles in `app_metadata` with a permission model the owner controls.

## 0. Live facts (Step 1 read-only check, 19 Dec 2026 ~21:00 UTC, one READ ONLY transaction, counts only)

| Fact | Value |
|---|---|
| Accounts by `app_metadata.role` | admin 2 (1 on the QA test domain), staff 1 (QA test domain), none 32 |
| Accounts with any `user_metadata.role` | **0** (no self-promotion attempt on record) |
| Verified TOTP | admins 1 of 2, staff 0 of 1 |
| DB MFA flag `security_settings.admin_mfa_required` | **false** |
| Policies calling `fn_jwt_is_admin_or_staff` / `fn_jwt_is_admin` | **88 / 2** (of 247; Step 0's "43" counted only migration 102) |
| Policies reading role metadata inline / reading `user_metadata` | 0 / 0 |
| Functions calling the helpers / reading `app_metadata` inline / reading `user_metadata` | 15 / 2 / 0 |
| The 2 inline readers | `fn_verify_faculty_answer`, `fn_record_mistake_occurrence` — **neither has client EXECUTE** (dormant / service-role only) |
| Client grants on `institutes`, `institute_batches`, `batch_memberships`, `batch_curriculum_assignments`, `user_descriptive_submissions`, `submission_evaluations` | none (G1 stays latent until a grant is added) |
| Two-argument faculty helpers (`fn_has_batch_faculty_access`, `fn_can_evaluate_submission`, `fn_is_batch_member`, `fn_is_institute_member`) | client EXECUTE for `authenticated` (G6 confirmed) |
| Institutes / batches / memberships | 0 / 0 / 0 — so no batch faculty exists; `app_metadata.role = faculty`: 0 |
| Existing role tables / access-token hook | none / none |
| SECURITY DEFINER functions in `public` | 137 |
| Ledger | 113 applied, last `20261219000177_onboard_1.sql` |

## 1. The model

| Piece | Rule |
|---|---|
| **Permission** | A fixed key in code (`lib/auth/permissions.ts`) **and** in the database (`permission_catalog`, seeded by migration). An offline gate fails if the two lists differ. Only a reviewed code change + migration adds a permission. |
| **Role** | A named bundle of permissions. Created, edited, archived **only by the Owner**. Built-in presets: Admin, Staff, Faculty, Support, Moderator (editable like any role). |
| **Owner** | Built in, **exactly one**, not a role row anyone can assign. Has every permission, including the owner-only ones. No function, page or role can add, remove or demote the Owner; changing the Owner is a reviewed migration only. |
| **Owner-only permissions** | Exist in the catalog with `owner_only = true`; a trigger refuses them in any role. They are never assignable. |
| **Member** | A user with one or more roles. Effective permissions = union of the roles' permissions (archived roles grant nothing). A user with no role is a student. |
| **Check** | Server: `requirePermission(key)` / `requirePermissionPage(key)` / `hasPermission(key)`. Database: `fn_has_permission(key)` in RLS policies and SECURITY DEFINER functions. Both read the tables **on every request** → a revoke works on the next request (G3). |
| **MFA** | Every team member (Owner and all roles, Faculty included) needs an AAL2 session when MFA is on. The check is inside `fn_has_permission` / `fn_my_access`, so the app and the database cannot disagree (G2). |
| **Audit** | Every role, permission, assignment and archive change writes one append-only `admin_audit_logs` row: who, what, before → after. |
| **Sidebar** | Shows only the pages whose permission the member holds (R-A, code only; no new screen). |

`app_metadata.role` and `user_metadata` decide nothing after R-A. `app_metadata.role` stays populated until R-A3 so
the previous release can be rolled back to.

## 2. Permission list (accepted 20 Dec 2026 — 61 keys, 11 owner-only; the code copy is `lib/auth/permissions.ts`)

Built from all 63 admin pages and the 268 exported admin actions / API handlers on main 481301d4 (the MFA page stays
open to every team member).
"Today" = who can use it today: **A** admin only, **S** admin + staff. Preset columns: **Adm** Admin, **Stf** Staff,
**Fac** Faculty, **Sup** Support, **Mod** Moderator. The Owner has everything.

### Team basics
| Key | Covers today | Today | Adm | Stf | Fac | Sup | Mod |
|---|---|---|---|---|---|---|---|
| `team.dashboard` | `/admin` overview, admin search, sidebar | S | ✔ | ✔ | | ✔ | ✔ |

### Questions
| Key | Covers today | Today | Adm | Stf | Fac | Sup | Mod |
|---|---|---|---|---|---|---|---|
| `questions.view` | `/questions`, taxonomy tree, version detail, coverage, focus item | S | ✔ | ✔ | | | |
| `questions.add` | `/questions/add`, `/add/generate`, `/add/bulk`; create question, AI prompt, QF import, bulk image upload, bulk vocab / recent imports | S | ✔ | ✔ | | | |
| `questions.import_bulk` | execute bulk import, import bulk questions | A | ✔ | | | | |
| `questions.edit` | edit draft, submit for review, status, hierarchy, time-sensitive, `/questions/subtopics` + its 4 actions | S | ✔ | ✔ | | | |
| `questions.review` | `/questions/review`, review queue, approve / reject / request changes | S | ✔ | ✔ | | | |
| `questions.publish` | publish one version, publish toggle | S | ✔ | ✔ | | | |
| `questions.bulk_publish` | approve-all-seen, bulk publish | A | ✔ | | | | |

### Mock tests and live tests
| Key | Covers today | Today | Adm | Stf | Fac | Sup | Mod |
|---|---|---|---|---|---|---|---|
| `mocks.edit` | `/mock-tests`, patterns, pattern detail, from-AI, programs; patterns / sections / schedules / mocks / daily programs create, update, toggle | S | ✔ | ✔ | | | |
| `mocks.publish` | mock publish toggle | S | ✔ | ✔ | | | |
| `live_tests.manage` | `/live-tests`; create, status, schedule, evaluate, recalculate | S | ✔ | ✔ | | | |
| `live_tests.results` | publish results, void attempt, rewards, certificates, achievement awards | S | ✔ | ✔ | | | |
| `analytics.view` | `/live-tests/[id]/intelligence`, `/live-tests/[id]/results`, `/live-tests/intelligence` (+ 4 intelligence reads that are S today without a page) | A ★ | ✔ | | | | |

### Exams, knowledge, syllabus, taxonomy
| Key | Covers today | Today | Adm | Stf | Fac | Sup | Mod |
|---|---|---|---|---|---|---|---|
| `exams.edit` | `/exams`, `/exams/[id]`, bodies, categories, cycles, onboarding, AI onboarding; draft, identity, cycles, posts, readiness, AI prompts / import | S | ✔ | ✔ | | | |
| `knowledge.edit` | `/exams/knowledge`, `/knowledge`, write, detail; drafts, import, prompt, revision, discard, submit | S | ✔ | ✔ | | | |
| `knowledge.review` | `/knowledge/queue`; review status / checks, approve, request changes, verify source / claim | S | ✔ | ✔ | | | |
| `knowledge.publish` | compile, publish exam knowledge | S | ✔ | ✔ | | | |
| `syllabus.edit` | `/syllabus`, `/syllabus/[id]`; draft, nodes, mappings, validate, import | S | ✔ | ✔ | | | |
| `syllabus.publish` | publish / archive a syllabus version | A | ✔ | | | | |
| `syllabus.intake` | `/syllabus/intake*`, `/syllabus/exams/*`, `/syllabus/map*` and their 22 actions | A | ✔ | | | | |
| `taxonomy.manage` | `/master-tree`, 13 taxonomy actions | A | ✔ | | | | |

### Lessons and courses
| Key | Covers today | Today | Adm | Stf | Fac | Sup | Mod |
|---|---|---|---|---|---|---|---|
| `lessons.edit` | `/lessons`, new, detail, translate, legacy, `/exams/notes`; lesson / translation / exam-note drafts, AI lesson, note prompt | A | ✔ | | | | |
| `lessons.publish` | publish lesson, publish exam note | A | ✔ | | | | |
| `courses.launch` | course launch switch | A | ✔ | | | | |
| `lessons.preview` | preview a course that is not live (`course.service.ts:124`; **now with MFA**, G4) | S | ✔ | ✔ | | | |

### Current affairs
| Key | Covers today | Today | Adm | Stf | Fac | Sup | Mod |
|---|---|---|---|---|---|---|---|
| `current_affairs.edit` | `/current-affairs`; article list / create / read / update, revision, submit, lookup, validate, stats, sync status, quiz eligibility / generate | S | ✔ | ✔ | | | |
| `current_affairs.publish` | approve, request changes, compile, publish, archive, quiz publish | S | ✔ | ✔ | | | |
| `current_affairs.import` | import route | A | ✔ | | | | |

### Adaptive engine, AI prompts, engagement
| Key | Covers today | Today | Adm | Stf | Fac | Sup | Mod |
|---|---|---|---|---|---|---|---|
| `adaptive.view` | `/adaptive` (A) and 19 health / intelligence / config reads (S) | A/S ★ | ✔ | | | | |
| `adaptive.calibrate` | recalibrate item / batch, flag / unflag / deprecate / restore a question version | S | ✔ | ✔ | | | |
| `adaptive.configure` | global status, emergency switch, safety limits, algorithm versions, estimator / CAT / stopping / personalisation config | A | ✔ | | | | |
| `prompts.manage` | `/prompts`, save / activate prompt | A | ✔ | | | | |
| `achievements.manage` | `/achievements` | S | ✔ | ✔ | | | |
| `rewards.manage` | `/rewards`, `/gamification`, rewards CRUD, redemption status, reward policy | A | ✔ | | | | |

### People, support, community
| Key | Covers today | Today | Adm | Stf | Fac | Sup | Mod |
|---|---|---|---|---|---|---|---|
| `students.view_basic` | `/students`, student detail, member search | A | ✔ | | | ✔ | |
| `tickets.view` | `/support` ticket inbox | S | ✔ | ✔ | | ✔ | |
| `tickets.reply` | reply / close tickets (#116 — no action exists yet) | – | ✔ | | | ✔ | |
| `feedback.view` | `/feedback` | S | ✔ | ✔ | | ✔ | |
| `question_reports.manage` | `/support/question-reports`, report status route | A | ✔ | | | ✔ | |
| `moderation.act` | `/support/flags`, resolve flag, `fn_moderate_flagged_content`, staff policies on `discussion_*` (#121) | S | ✔ | ✔ | | | ✔ |
| `community.verify_answers` | `fn_verify_faculty_answer` (today admin, staff, or `app_metadata.role = faculty`) | S+fac | ✔ | ✔ | ✔ | | ✔ |
| `institutes.manage` | `/institutes`, create institute, staff policies on institutes / batches / memberships / assignments; **the only way to create an institute** (G1) | S ★ | ✔ | | | | |
| `descriptive.manage` | staff policies on descriptive questions and rubrics | S | ✔ | ✔ | | | |
| `descriptive.evaluate` | evaluate any submission (global). Batch faculty stays scoped through `batch_memberships` | S | ✔ | ✔ | ✔ | | |
| `student_progress.view` | staff policies on mistake vault / occurrences / drills, deck progress, flashcard reviews, battle stats | S | ✔ | ✔ | | | |
| `flashcards.manage` | staff policies on decks and cards | S | ✔ | ✔ | | | |
| `battles.manage` | staff policies on battle rooms / participants / answers | S | ✔ | ✔ | | | |
| `search.manage` | staff policies on search indexes, popular terms, query logs | S | ✔ | ✔ | | | |
| `system.view` | `/system`, `/system/design`, `/coverage` | A | ✔ | | | | |
| `audit.view` | read `admin_audit_logs` (S today through RLS); team-change rows stay owner-only | S ★ | ✔ | | | | |

### Owner-only (never assignable)
| Key | Covers today | Today | Note |
|---|---|---|---|
| `roles.manage` | the R-B "Team & roles" page, all role / member writes, the team activity log | – | |
| `payments.view` | `/payments`, `/payments/premium`, every money figure (overview tiles included) | A | money figures |
| `payments.refund` | refund approval | A | |
| `pro.grant` | `/students/library-pro`, grant / revoke Library Pro, promotional pass, revoke entitlement, custom limits | A | Pro grants |
| `pricing.manage` ★ | `/access` (access policy, paywall), premium config, exam / test-type availability, generator policy, test-series status, curated status | A | proposed owner-only: it sets what is paid |
| `exams.publish` | publish exam | A | |
| `exams.archive` ★ | archive exam | A | proposed owner-only with publish |
| `exams.delete` | deletion eligibility, delete exam draft | A | |
| `questions.delete` | delete question | **S** | change: staff and the QA admin lose it |
| `mocks.delete` ★ | delete pattern, delete section | **S** | proposed: counts as "delete content" |
| `current_affairs.delete` | delete article | **S** | change |

Drafts stay with their editors: discarding a draft, deleting a syllabus node in a draft or an exam post is **edit**, not
delete. ★ = accepted by the owner (20 Dec 2026).

**Intended changes in R-A** (everything else is the same for every account): the deletes marked **S** above become
owner-only; `institutes.manage` leaves Staff; staff loses 4 intelligence reads and 19 adaptive reads that have no
page they can open; course preview needs MFA; the QA admin account (Admin preset) loses every owner-only action.
If the ★ lines in §4b are accepted, staff also loses direct RLS writes to the taxonomy tables and direct reads of
`premium_system_configs` and `admin_audit_logs`.

## 3. Tables (migration 178, all RLS on, **no** client table grants)

| Table | Columns | Guards |
|---|---|---|
| `permission_catalog` | `key` PK, `area`, `label`, `owner_only`, `retired_at` | seeded; read via functions only |
| `team_roles` | `id`, `key` unique, `name` unique, `description`, `builtin`, `created_by`, `created_at`, `updated_at`, `archived_at` | builtin presets can be edited, not deleted; archived = grants nothing |
| `team_role_permissions` | `role_id` → team_roles, `permission_key` → catalog, PK(both) | trigger: refuses `owner_only` keys and retired keys |
| `team_members` | `user_id` → auth.users (CASCADE), `role_id`, `assigned_by`, `assigned_at`, PK(both) | the Owner cannot be a member row (has everything already) |
| `team_owner` | `singleton` PK = true, `user_id` unique NOT NULL (RESTRICT), `set_at` | exactly one row; no function writes it; a change is a reviewed migration |
| `admin_audit_logs` (exists, append-only) | new action codes `TEAM_ROLE_*`, `TEAM_MEMBER_*` | the existing mutation-prevention trigger |

## 4. Functions (all `SECURITY DEFINER`, `search_path ''`, identity = `auth.uid()` only — G6)

| Function | EXECUTE | Returns / does |
|---|---|---|
| `fn_is_owner()` | authenticated | caller is the Owner **and** MFA satisfied |
| `fn_has_permission(key)` | authenticated | Owner, or a non-archived role of the caller holds `key`; **and** AAL2 when the MFA flag is on |
| `fn_my_access()` | authenticated | `{uid, is_owner, is_team, roles[], permissions[], mfa_required, aal, mfa_ok}` — ONE call per request for the server guard + sidebar; `permissions` is empty unless the MFA rule holds; `is_team` (shell link, "Team" label) is never an authorization |
| `fn_team_role_save(id, key, name, description, permissions[])`, `fn_team_role_archive(id, archived)`, `fn_team_member_set(user, roles[])` | authenticated | refuse unless `fn_is_owner()` (MFA included); one audit row per real change (`TEAM_ROLE_CREATE / _UPDATE / _ARCHIVE / _RESTORE`, `TEAM_MEMBER_SET`); codes `FORBIDDEN`, `INVALID_INPUT`, `DUPLICATE`, `UNKNOWN_PERMISSION`, `OWNER_ONLY_PERMISSION`, `NOT_FOUND`, `ARCHIVED`, `INVALID_ROLE`, `IS_OWNER` |
| `fn_team_roles_of(user_ids[])` | service_role | role keys of at most 1000 accounts — ranking exclusion, the "Team" label, the users directory |
| `fn_has_batch_faculty_access(batch)` / `fn_can_evaluate_submission(sub)` / `fn_is_batch_member(batch, roles)` / `fn_is_institute_member(inst, roles)` | authenticated | **one-argument versions on `auth.uid()`** (G6) + AAL2 for faculty roles; the two-argument versions lose client EXECUTE |

In policies the call is written `(SELECT public.fn_has_permission('key'))` so Postgres evaluates it once per statement.

### 4b. Where the 90 live policies and 15 functions go (migration 179)

Today every one of them says "admin or staff" (two say "admin"). Each table family gets the permission below;
the generator refuses to finish if a policy or function is left unmapped.

| Tables (live policies) | Permission |
|---|---|
| `canonical_taxonomy_nodes`, `taxonomy_node_aliases` (5) | `taxonomy.manage` for writes; reads `questions.view` (★ staff writes taxonomy rows through RLS today although the page is admin-only) |
| `topics` (1, read) | `questions.view` |
| `exam_posts` (4) | `exams.edit` |
| `exam_knowledge_documents`, `exam_doc_versions`, `exam_sources`, `exam_claims`, `exam_claim_sources` (20) | `knowledge.edit` (writes), `knowledge.review` / `knowledge.publish` stay enforced by the RPCs |
| `exam_syllabus_versions`, `exam_syllabus_nodes`, `exam_syllabus_canonical_mappings` (12), `syllabus_intake_sessions`, `syllabus_intake_items` (2, read) | `syllabus.edit` |
| `prompt_templates` (1, admin) | `prompts.manage` |
| `user_onboarding` (1, admin, read) | `students.view_basic` |
| `premium_system_configs` (1, read) | `pricing.manage` ★ (owner-only → staff and the QA admin lose a direct read; the app reads it with the service role) |
| `admin_audit_logs` (1, read) | new `audit.view` (Admin preset); rows with `TEAM_*` codes need `roles.manage` (owner) |
| `institutes`, `institute_batches`, `batch_memberships`, `batch_curriculum_assignments` (8) | `institutes.manage` (+ scoped faculty via the one-argument helpers) |
| `descriptive_questions`, `evaluation_rubrics` (2) | `descriptive.manage` |
| `user_descriptive_submissions`, `submission_evaluations` (2) | `descriptive.evaluate` |
| `discussion_threads`, `discussion_messages`, `discussion_votes`, `discussion_moderation_flags` (7) | `moderation.act` |
| `flashcard_decks`, `flashcards` (4) | `flashcards.manage` |
| `quiz_battle_rooms`, `quiz_battle_participants`, `quiz_battle_round_answers` (6) | `battles.manage` |
| `user_mistake_vault`, `user_mistake_occurrences`, `user_mistake_drills`, `user_deck_progress`, `user_flashcard_reviews`, `user_battle_stats`, `mistake_cognitive_types` (11) | `student_progress.view` |
| `search_indexes`, `search_query_logs`, `popular_search_terms` (3) | `search.manage` |

| Functions | Permission |
|---|---|
| `fn_syllabus__assert_role(admin_only)` | `syllabus.publish` when admin-only, else `syllabus.edit` |
| `fn_moderate_flagged_content`, `fn_edit_discussion_message`, `fn_mark_accepted_answer` | `moderation.act` |
| `fn_verify_faculty_answer` | `community.verify_answers` (the inline `app_metadata` check goes) |
| `fn_can_evaluate_submission`, `fn_evaluate_descriptive_submission` | `descriptive.evaluate` or scoped batch faculty |
| `fn_create_batch_assignment`, `fn_enroll_batch_student`, `fn_get_batch_assignment_progress` | `institutes.manage` or scoped batch faculty |
| `fn_record_mistake_occurrence`, `fn_recompute_mistake_profile`, `fn_revoke_mistakes_by_errata` | `student_progress.view` (service-role callers keep their path; the inline check goes) |
| `fn_submit_flashcard_review` | `flashcards.manage` |
| `fn_reconcile_search_indexes` | `search.manage` |

## 5. Server code (one rule — G4)

- `lib/auth/access.ts`: `getAccess()` (React `cache`, `fn_my_access()` in parallel with `getUser()`, uids must match,
  any error = no access), `requirePermission`, `requirePermissionPage` (anonymous → login, no permission → 404,
  AAL1 member → `/admin/mfa`), `hasPermission`.
- Every `requireAdmin*` / `guardAdmin*` call names its permission from §2; `resolveRole` and `allowStaff` are removed.
- `course.service.ts:124`, `app-shell.tsx:76`, `displayRole`, ranking `accountFlags`, `fn_public_identities` all go
  through the same functions. Static gate: no `app_metadata` role read anywhere.
- Sidebar entries carry their permission; the shell hides what the member cannot open.

## 6. MFA and CI

- **One switch:** DB `security_settings.admin_mfa_required`. The app reads it through `fn_my_access()`. The env
  `ADMIN_MFA_REQUIRED=true` can only force MFA on, never off.
- **CI constraint:** CI's QA admin / staff sign in without MFA because `QA_ADMIN_TOTP_SECRET` / `QA_STAFF_TOTP_SECRET`
  are missing from `ci-live` (only the three passwords exist). CI already supports them: `scripts/live/qa-session.cjs`
  raises a session to AAL2 with a runtime TOTP code when the secret is present.
- **Order before the flag goes on (R-M, its own release):**
  1. Owner signs in as qa-admin and qa-staff, enrols an authenticator at `/admin/mfa`, and adds the two base32 keys
     to GitHub `ci-live` as `QA_ADMIN_TOTP_SECRET` / `QA_STAFF_TOTP_SECRET` (Claude never sees them).
  2. One `admin_mfa=true` dispatch with the DB flag still off → must be green (Q-03 AAL2 for both).
  3. Flip the DB flag (code that reads it is already live — DEPLOY-BEFORE-ACTIVATE), then one more dispatch.
  4. Rollback: flag off (one audited row).
- **The flip tool (R-M, 2026-12-21):** `scripts/db/set-admin-mfa-flag.cjs --on|--off --reason "<why>" [--apply]`, run
  through the env wrapper only; a DRY RUN (rolled back) unless `--apply`. One transaction:
  ```sql
  SELECT admin_mfa_required FROM public.security_settings WHERE id FOR UPDATE;          -- exactly one row, or refuse
  -- lock-out guard (--on only): exactly one team_owner row AND that user has a VERIFIED TOTP factor, or refuse
  UPDATE public.security_settings SET admin_mfa_required = true, updated_at = now()
   WHERE id AND admin_mfa_required IS DISTINCT FROM true;                               -- 1 row, or a no-op run
  INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value, reason)
  VALUES (NULL, 'rbac-rm-flag-tool', 'SECURITY_MFA_FLAG', 'security_settings', NULL,
          '{"admin_mfa_required": false}', '{"admin_mfa_required": true}', '<reason>');
  SELECT public.fn_admin_mfa_required();                                                -- must return true
  COMMIT;                                                                               -- only with --apply
  ```
  Rollback: the same tool with `--off` (no guard; one more audit row). Output: booleans / counts only. Local test
  (fake data, 127.0.0.1): dry run unchanged; apply ON + 1 audit row; repeat = no-op, no row; --off back; Owner factor
  unverified → LOCKOUT_GUARD refused, nothing written. Offline gate RBAC-RM (6 checks, 11 negative controls).
- Database-level gates simulate claims inside rolled-back transactions and set `aal` explicitly, so they test both
  sides of the flag without real sessions.

## 7. Migration split and releases

| Step | What | Behaviour change | Gate |
|---|---|---|---|
| **178 team_access_model** | tables, catalog seed, presets, functions, triggers, audit codes; backfill (§8) | none — nothing reads it yet | RBAC-178 (offline) + RBAC-178-LIVE |
| **App release R-A** | `lib/auth/access.ts`, every guard by permission, sidebar, G4 call sites, QA identity script writes `team_members` too | the intended changes in §2 | offline list + SEC1B/1C/1D, PAGE-AUTH |
| **179 team_access_switch** (applied right before the R-A push, §12) | generated rewrite (102 pattern, from the live definitions) of the 90 policies + 15 functions (§4b) + public identities from `fn_jwt_is_*` to `fn_has_permission('…')`; institutes INSERT by `institutes.manage` only (G1); one-argument faculty helpers (G6); `fn_jwt_is_*` become shims on `fn_is_team()` | DB matches the app | RBAC-SWITCH-LIVE equivalence matrix + negative controls; **one live dispatch** |
| **R-M** | MFA flag on (§6) | MFA enforced in the DB too | 2 dispatches |
| **180 cleanup (R-A3)** | drop the `fn_jwt_*` shims once nothing references them; stop writing `app_metadata.role` | none | ratchet |
| **R-B** | "Team & roles" page (roles, permission ticks, members, activity log) — **after the owner's mockup (#127)**; ticket reply (#116) and moderation workflow (#121) use the permissions above | UI | |

Rollback chain: 179 rollback first (restores the 102/111 bodies), then the app revert, then 178 rollback (drop).
`app_metadata.role` stays valid the whole time, so the old code keeps working after any rollback.

## 8. Backfill (in 178, counts only in any output)

- Owner = the single admin account outside the three QA test domains of `lib/admin/test-accounts.ts`, holding a verified
  authenticator. The migration **aborts** unless exactly one such admin exists and it has a verified TOTP factor.
- Every other admin → Admin preset; every staff → Staff preset; every `app_metadata.role = faculty` → Faculty preset.
- Assertions: owner 1; members per preset equal the live counts read in Step 1; no student gains a row.

## 9. Gates (negative controls first)

- A student with `user_metadata.role = admin`, `= owner`, and every role name → `fn_has_permission` false for every
  key, `fn_my_access` empty, admin RPCs 42501, staff tables 0 rows / writes refused.
- `app_metadata.role = admin` with no team row → nothing.
- Remove a member's role inside the transaction → the same session is refused on the next statement.
- A role that lists an owner-only key → insert refused; a Staff/Admin member calling every owner-only action → refused.
- Nobody (Admin preset included) can call `fn_team_*` writers; nobody can write the tables directly; nothing can
  change `team_owner`.
- AAL1 member with the flag on → refused (Owner included); AAL2 → allowed.
- A student inserting an institute → refused (G1). Two-argument faculty helpers → no client EXECUTE (G6).
- Equivalence matrix: for each policy and function, old vs new decision for Admin preset, Staff preset, student,
  anonymous; only §2's intended changes may differ.
- Code: permission list = catalog; every admin page / action / route names a permission; no `app_metadata.role` read.
- Updated: SEC1B/1C/1D, PAGE-AUTH, ADMIN-MFA, SECDEF-RATCHET (+ allow-list), SERVICE-ROLE-RPC-GRANTS, and the 14
  gates that act as qa-admin on owner-only actions (pay, pricing, Pro, exam publish) move to rolled-back owner
  simulation or flip to "denied".

## 10. Migration 178 as drafted (20 Dec 2026, branch `sec/rbac-fix`, NOT applied)

Files: `supabase/migrations/20261220000178_team_access_model.sql`, `docs/database/rollback/178_rollback.sql`,
`lib/auth/permissions.ts` (the code list), gates `scripts/test_rbac_178.cjs` (offline, in the CI offline list) and
`scripts/live/test_rbac_178.cjs` (RBAC-178-LIVE; joins the CI live job in the apply change, like ONBOARD-1-LIVE).

- **Additive only.** No existing policy, function or table changes; `app_metadata` is read, never written. The
  current code keeps deciding everything until the R-A release and 179.
- **Preflight** (`RBAC_178_PREFLIGHT`): 177 applied; no 178 object exists; only `admin` / `staff` / `faculty` in
  `app_metadata.role`; exactly one admin outside the QA test domains, with a verified TOTP factor.
- **Tables:** RLS on, **no** privilege for anon, authenticated or service_role — only the functions read or write.
- **Guards** (triggers): no owner-only or retired permission in a role; the Owner never a member; no member for an
  archived role; `team_owner` UPDATE / DELETE / TRUNCATE refused (a new Owner = a reviewed migration); catalog rows
  never deleted, key fixed, owner-only never back to false; roles archived, never deleted, key and built-in flag fixed.
- **Functions:** 7 SECURITY DEFINER (6 for authenticated, `fn_team_roles_of` for service_role) and 8 INVOKER helpers
  with no client EXECUTE; all `search_path ''`; identity is `auth.uid()` only.
- **Post-check** inside the migration: one Owner; members equal the app_metadata holders less the Owner, each with the
  preset of their role; 61 keys / 11 owner-only; preset sizes admin 50, staff 30, faculty 2, support 6, moderator 3.
  Then one `TEAM_BACKFILL` audit row (counts only, actor `migration-178`).
- **SECDEF allow-list:** +7 entries marked `pending_migration` (max total 137 → 144, client / A 62 → 68, B-service
  44 → 45); the ratchet and the two live total pins subtract pending entries until the apply. The 11 offline gates that
  pin the totals were updated with the 178 raise (and their negative-control anchors).
- **Rollback:** drops the 15 functions and 5 tables; the `TEAM_*` audit rows stay (append-only).

**Local restore test** (heavy — after the owner says WORKER-SIZE-TRIM's dispatch is done; LOCAL_PG_TEST.md):
`local-pg up` → `test_rbac_178.cjs --local=54329 --seed` (5 fixture accounts + a verified TOTP factor, local only — the
restore has no accounts) → `--local=54329 --pre` → `local-pg apply` → `--local=54329` → `local-pg rollback` →
`local-pg counts` → `local-pg down`.

**Local restore test — PASSED 20 Dec 2026** (backup `pre-177-apply-2026-12-19T10-41-53-resilient`; restore tables = the
default list + `username_blocklist`, which 177's own proof needs; 177 applied first):
- seed: 5 fixture accounts + 1 verified TOTP factor (local only);
- `--pre`: RBAC-178-LIVE ALL PASS (39 checks);
- apply → APPLIED; gate ALL PASS (39); re-run refused; counts: existing data unchanged;
- rollback → `--strict` compare: existing data unchanged, nothing of 178 left; apply again → APPLIED; gate ALL PASS;
- negative controls (broken copies, scratch only): owner-only guard removed → only R-9 fails; MFA rule always true →
  only R-8; `user_metadata.role = admin` trusted → only R-5; archived roles still grant → only R-6;
- final apply + gate ALL PASS, then `down` (data folder removed).

Two gate fixes came out of it: a token with no `aal` is sent as `null` (a JavaScript default had turned it into
aal2), and the TEAM_BACKFILL check reads the newest row (the log is append-only, so a rollback + re-apply leaves two).

**Production** (after "go DB" only): CI-DB-WAIT → backup `pre-178` `--resilient` (100%) → one TLS check →
`test_rbac_178.cjs --pre` → dry run → apply → `test_rbac_178.cjs` → ledger → remove the `pending_migration` markers
and add RBAC-178-LIVE to the CI live job in the same local commit → push only on "release".

## 11. ★4 proof — no staff page or action reads the four tables through the user's session

Scope: `canonical_taxonomy_nodes`, `taxonomy_node_aliases`, `premium_system_configs`, `admin_audit_logs`.

- **Code (main 481301d4):** 94 `.from()` call sites in 49 files. The only ones on the signed-in user's client are
  **taxonomy reads** (`app/(site)/admin/syllabus/[id]/page.tsx`, `learning-resolver.service.ts` ×5). Taxonomy reads stay
  open to `questions.view` (Staff has it), so they are unaffected. No session-client write to a taxonomy table exists.
- Every `premium_system_configs` and `admin_audit_logs` access uses the service-role client (`taxonomy.service.ts`,
  `admin/actions.ts`, the adaptive, current-affairs, question-factory, lesson-authoring, pattern- and syllabus-intake
  services, coverage, the lookup route, `admin-content-studio.service.ts`); `sitemap.ts` uses the anon client and reads
  none of the four.
- **Database** (read-only catalog check, one READ ONLY transaction after CI was idle, 20 Dec 2026):
  - **Grants:** `authenticated` holds SELECT only on all four tables — no INSERT / UPDATE / DELETE. The three staff
    taxonomy write policies (insert / update / delete on `canonical_taxonomy_nodes`) are therefore inert today:
    removing them changes nothing for any session.
  - **Policies:** `premium_system_configs` and `admin_audit_logs` have one staff SELECT policy each; taxonomy has the
    staff policies above plus the public "active nodes" read (unchanged by 179).
  - **Views:** none over the four tables.
  - **Caller-run functions** reachable by authenticated: 7 INVOKER functions. Five are trigger functions
    (`fn_cascade_canonical_descendants`, `fn_derive_canonical_taxonomy_fields`, `fn_enforce_canonical_taxonomy_rules`,
    `fn_guard_canonical_taxonomy_cycles`, `fn_guard_taxonomy_projection_write`) — they fire only on table writes, which a
    session cannot make. Two are student read helpers (`fn_exam_course_outline`, `fn_servable_node_lessons`) that read
    active taxonomy through the public policy. None touches `premium_system_configs` or `admin_audit_logs`.
  - **Verdict:** taking the taxonomy writes and the two reads from Staff affects only a hand-made API call with a staff
    token; no staff page or action uses that path. ★4's code + database condition is met; the Staff-preset live check
    stays a 179 gate.
- **Live check (179 gate, CI only — lanes never sign in live):** the Staff preset opens every admin page it can open
  today and every staff action still answers; it runs in the 179 dispatch next to the equivalence matrix (§9).


## 12. R-A + migration 179 as built (20 Dec 2026, branch `sec/rbac-ra-179`; 179 APPLIED 2026-12-20 12:15:05Z)

**Owner GO (20 Dec 2026):** R-A (every page and action checked by permission; the sidebar shows only allowed pages) +
179 (DB rules switched to `fn_has_permission`; Staff-preset live check). Production DB waits for "go DB"; the push waits
for "release" (one live dispatch).

**R-A (app).** `lib/auth/access.ts` reads the session and `fn_my_access()` once per request (React cache) and fails closed
(any doubt → no access); MFA comes with that answer (`security_settings.admin_mfa_required`, AAL from the JWT;
`ADMIN_MFA_REQUIRED=true` can only force it on). Every `requireAdminPage` / `guardAdminAction` / `guardAdminRoute` names
its permission (`lib/admin/nav.ts` ROUTE_PERMISSIONS for pages); the sidebar, header search and dashboard blocks show only
what the viewer may open. `app_metadata.role` / `user_metadata` decide nothing. Equivalence: RBAC-RA (Staff and Admin
presets = today's staff/admin on every page and action, except the intended changes below), SEC-1B, SEC-1C.

**179 (DB).** Generated from the live definitions by `scripts/db/gen-179-team-switch.cjs`: 89 ALTER POLICY + 2 helper-only,
G1 (the institutes ALL policy split into owner update/delete + `institutes.manage` insert), 15 functions replaced, 2 shims
(`fn_jwt_is_admin_or_staff` → `fn_is_team()`, `fn_jwt_is_admin` → `fn_is_owner()`), 5 new SECURITY DEFINER functions
(`fn_is_team`, `fn_batch_member_self`, `fn_institute_member_self`, `fn_batch_faculty_access_self` and
`fn_can_evaluate_submission_self` — the last two need MFA), G6 (EXECUTE revoked from clients on the 4 two-argument
helpers; the app calls the `_self` forms), catalog + `exams.branding`, `system.branding` (Admin preset), Staff +
`tickets.reply`. Allow-list max 144 → 149 (A +1, B-service +4, client +1, anon_or_public +1). Rollback
`docs/database/rollback/179_rollback.sql` restores every policy and function exactly; ROLLBACK-CHAIN (proven by the
probe on a local copy): 178 and 102 now need 179's rollback first.

**Decisions taken while building (for the owner's review):**
1. Two new keys, `exams.branding` (exam logos) and `system.branding` (site branding), both in the Admin preset; Staff
   gains `tickets.reply` (staff answered tickets before — same behaviour, now its own key).
2. The QA admin is an Admin-preset member, not the Owner: it loses the owner-only pages (payments, premium, library
   Pro, access/pricing) and actions (publish / archive / delete exam, delete questions / mocks / current affairs). The
   5 signed-in live gates that rendered those pages now assert a 404 (owner pages keep offline coverage; the owner
   checks the signed-in view).
3. `fn_has_permission(text)` is executable by `anon` (4 policies apply TO public; anon reads discussion threads) — it
   always answers false for anon; `fn_my_access` stays refused to anon.
4. Faculty `_self` helpers require MFA like every team check; the shims are narrowed (team / Owner, not JWT claims).
5. Dashboard: recent activity needs `audit.view` and never shows `TEAM_*` rows (team changes live only in the Owner's
   Activity tab); the exam page shows publish / archive / delete / logo / coverage controls per permission (the Admin
   preset keeps Change logo).
6. `createCourse` → `courses.launch`; feedback download and drill-down → `students.view_basic`; 21 adaptive-engine
   reads → their read keys.
7. `scripts/qa/ensure-qa-identities.cjs` makes qa-admin / qa-staff members of the Admin / Staff presets (insert only,
   never the Owner, one audit row when it adds one).

**Local restore test (20 Dec 2026, port 54329):** seed → 178 → 179 → RBAC-SWITCH-LIVE ALL PASS (7 personas, 973 matrix
cells; only the intended changes; Staff and Admin preset row counts equal before / after) → RBAC-178-LIVE ALL PASS →
rollback 179 → `gen-179 --check` (files = live definitions) → RBAC-SWITCH-LIVE `--pre` ALL PASS → re-apply → ALL PASS.

**Ship order (one release):** prepare the post-apply commit (pins at 179) → offline N/N → CI-DB-WAIT → backup → TLS →
RBAC-SWITCH-LIVE `--pre` → dry run → apply 179 → RBAC-SWITCH-LIVE + RBAC-178-LIVE → push R-A → deploy → smoke → one live
dispatch. Between the apply and the deploy (minutes) the running app's faculty calls to the two-argument helpers are
refused (fail closed); staff and admin pages keep working because the backfill made them team members in 178.

## 13. R-B — Settings › Team & roles + migration 180 (20 Dec 2026, branch `feat/rbac-rb`; 180 NOT applied)

**Owner brief (20 Dec 2026, mockup #127).** An Owner-only page at `/admin/team` (Settings tab "Team & roles",
permission `roles.manage`, owner-only): Members (counts: members, MFA on, roles; table: name + masked e-mail, role tag,
MFA, last active; the Owner row tagged Owner and never editable; side panel: change role / remove, each confirmed),
Add member (an EXISTING account by exact e-mail — no invite e-mail; refused: the Owner, QA / test accounts, unverified
e-mail, blocked accounts, existing members), Roles (presets + custom roles with permission and member counts; editor:
the catalogue by area as a checklist, owner-only rows grey and locked; presets editable except the Owner; new role;
archive, never delete), Activity (TEAM_* rows of `admin_audit_logs` in plain sentences, Owner only). A change works on
the member's next request (`fn_my_access` is read per request).

**Step 0 (read-only).** 178's three Owner-only writers cover every write: `fn_team_member_set` (add / change / remove =
an empty role list; refuses the Owner and archived roles), `fn_team_role_save` (create / edit; refuses owner-only and
unknown keys), `fn_team_role_archive` (archive / restore). Each writes one `admin_audit_logs` row. There was **no read
path**: the team tables have no client grants (not even service_role) and `fn_team_roles_of` is service-role only and
returns keys, not people. Hence migration 180 (owner "Draft it", 20 Dec 2026).

**Migration 180 `20261220000180_team_overview_read.sql`** — two SECURITY DEFINER functions, `search_path ''`, EXECUTE to
`authenticated` only (revoked from PUBLIC / anon / service_role), first statement `IF NOT public.fn_is_owner()` → `{ok:
false, code: 'FORBIDDEN'}` (anon, students, staff, admins and the Owner without MFA are refused):
- `fn_team_overview()` → catalog, roles (+ permissions, member counts), people (the Owner first, then members; LIMIT
  500): user id, name, **masked** e-mail (first two characters, four bullets, the domain — the address never leaves the
  database), verified, test account, MFA on (a verified TOTP factor), last sign-in, member since, role ids.
- `fn_team_find_account(p_email)` → **exact** match only (lower/trim, one address, no `%` / `*` / spaces; LIKE is never
  used), returns `{reason, user_id}` only: OK / ALREADY_MEMBER (with id) or IS_OWNER / TEST_ACCOUNT / EMAIL_NOT_VERIFIED /
  BLOCKED / NOT_FOUND (no id).
Allow-list 149 → 151 (A +2, client_executable_callable +2), every pinning gate updated in the same change. Rollback
`docs/database/rollback/180_rollback.sql` (no hard chain; run it before 179's / 178's). Gates: RBAC-180 (offline, 7
checks + 31 negative controls), RBAC-180-LIVE (R-1..R-8: grants; 8 refused callers — anon, service_role, a student, a
user_metadata "admin", an app_metadata "admin", the Staff preset, the Admin preset, the Owner at aal1 — + the Owner
control; overview = tables; no address, exact mask; 15 find cases; the Owner write path with one audit row per change;
TEAM_* rows readable by the Owner only; re-run refused). **Local restore test (20 Dec 2026, port 54329):** restore →
179 → seed → `--pre` ALL PASS → apply → ALL PASS → re-run refused → data unchanged → rollback (strict compare unchanged)
→ re-apply → ALL PASS; 5 broken variants (owner check removed, search_path public, raw e-mail key, LIKE lookup, test
account branch removed) each fail only their check.

**The page (no new privileged path).** `app/(site)/admin/team/` — page guard `requireAdminPage({ permission:
"roles.manage" })` (+ the layout's ROUTE_PERMISSIONS 404); six actions, each guarded first by `roles.manage`; reads and
writes only through `services/team-access.service.ts` with the Owner's own session (the two 180 reads, the three 178
writers, `admin_audit_logs` TEAM_* without `actor_email`). The app refuses before each write (the database refuses
again): adding takes **no account id from the browser** (the typed address is looked up again and must be OK — this is
where test accounts are refused; `fn_team_member_set` itself does not check them), change / remove target a current
non-Owner member, an archived role is never assigned, owner-only / unknown permissions are never sent, **presets can be
edited but not archived** (the QA admin / QA staff are Admin / Staff preset members that CI relies on). One role per
member in the UI (the model allows several; the table shows them joined). `lib/admin/team-access.ts` parses the answers
fail-closed and keeps only known fields; the activity sentences never contain an address.
TYPES-1:C-RBAC-RB-180 quarantines the 180 reads (until applied + `db:types`) and `fn_team_role_save` (create passes
`p_role_id` NULL, which the generated Args mark non-null). Gates: RBAC-RB (offline, 6 checks + 29 negative controls),
RBAC-RB-PAGE-LIVE (pages shard, CI only: the QA admin and QA staff get 404 on /admin/team; the QA student and anonymous
never see it). The Owner checks the signed-in view.

**Release order.** After R-M is finished (one DB lane at a time): prepare the post-apply commit (markers removed,
`APPLIED_180 = true`, types regenerated, quarantine narrowed, RBAC-180-LIVE in the CI live job / caps / pin / CANON) →
offline N/N → CI-DB-WAIT → backup → TLS → RBAC-180-LIVE `--pre` → dry run → apply 180 → gates → push on "release"
(back-to-back) → deploy → smoke → **owner OK** → one live dispatch. The old-checks cleanup migration moves to 181.
