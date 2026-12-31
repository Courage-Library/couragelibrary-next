# MFA team-token audit (MFA-FACTOR-REMOVED-SESSION, owner 2026-12-21)

Every script that sets `request.jwt.claims` (60 audited: 59 on main + the 184 gate; 59 left after EDITOR-LIVE-E07; 60 with RBAC-180-LIVE; 61 with PRIVACY-181-LIVE; 62 with PAY1-P1-LIVE). With the MFA flag on, a team
member's SQL token is refused unless it claims AAL2; after migration 184 it also needs a live AAL2 `auth.sessions` row
and a verified factor. A script that acts as a team member must therefore use the shared helper
`scripts/live/_qa-aal2-session.cjs` (a real session row inside the gate's rolled-back transaction).

Status values:

- **converted**: acts as a QA team member through the helper; keeps a negative control (the same token claiming AAL1
  is refused while the flag is on, and behaves as AAL2 while it is off) and the after-run check `AAL2-FIXTURE`.
- **service-only refusal**: a team token is used only to prove that a service-role-only table or function refuses it.
  The refusal is a privilege check (42501 from a revoked grant), so the MFA level cannot change it.
- **not team**: no team token. Either the claims are a student, anon, the service role or a made-up id, or a QA staff
  or admin id is used only as data or as "another user" on a path with no team branch (proven: it passed with the flag
  off and with the flag on).
- **open**: acts as team and is not converted. It needs its own fix (see the note).

Pinned by `scripts/test_qa_exam_guard.cjs` Q-13: every script that sets `request.jwt.claims` has exactly one row here,
a **converted** row uses the helper, and no other row does.

Evidence for the 6 gates converted in the second round: the post-flip dispatch 50847259007 (flag on) failed them. On the
local 178 + 179 + 184 copy (flag on), each converted gate passes, and a copy without the helper call reproduces exactly
the CI failure set (RLS P-3 / P-5 / P-8; GAP2-4A G-02 … G-11, G-13; READERS R-05 / R-06; SYLIMPORT1 I5 – I9, I11, I12;
PUBLISH-CONFIRM-LIVE the crash at the first draft).

| Script | CI gate | Status | Note |
|---|---|---|---|
| `scripts/db/test-passage-groups-p2b-local.cjs` | PASSAGE-GROUPS-P2B-LIVE | not team | synthetic students (AAL1) made inside the rolled-back transaction; the QA admin id only as the publisher of the fixture set (data, service role) |
| `scripts/live/sweep_personal_columns.cjs` | — (manual) | not team | anon and a student |
| `scripts/live/test_admin_d1_d2.cjs` | ADMIN-D1-D2 | not team | student (AAL1) and anon refusals; QA admin / staff ids only as data through the service role |
| `scripts/live/test_admin_data_1.cjs` | ADMIN-DATA-1-LIVE | not team | a forged admin token with an unknown account id, which must be refused (pinned in Q-11 CLAIM_ONLY_AAL2) |
| `scripts/live/test_admin_qa_exclude.cjs` | ADMIN-QA-EXCLUDE-LIVE | not team | service role, anon, a student |
| `scripts/live/test_admin_sec1_knowledge_approve.cjs` | ADMIN-SEC-1-LIVE | service-only refusal | L-2: admin claims → 42501 on the review table and both functions (no grant) |
| `scripts/live/test_ca1_taxonomy.cjs` | CA1-TAXONOMY-LIVE | converted | round 1 |
| `scripts/live/test_ca2_intake.cjs` | CA2-INTAKE-LIVE | converted | round 1 |
| `scripts/live/test_ca3_lessons.cjs` | CA3-LESSONS-LIVE | converted | round 1 (an AAL2 admin is still refused by the service-only functions) |
| `scripts/live/test_ca4_lessons.cjs` | CA4-LESSONS-LIVE | converted | round 1 |
| `scripts/live/test_ca5_courses.cjs` | CA5-COURSES-LIVE | converted | round 1 (service-only refusals, now with a real AAL2 admin) |
| `scripts/live/test_ca7.cjs` | CA7-LIVE | converted | round 1 (service-only refusals, now with a real AAL2 admin) |
| `scripts/live/test_ca75_live.cjs` | CA75-LIVE | not team | 195: a random AAL1 user (no QA team id) and anon → 42501 on ca_sync_runs / ca_sync_items (no grant, no policy); the rest runs as the service role in a rolled-back transaction |
| `scripts/live/test_course_ux1.cjs` | COURSE-UX-1-LIVE | not team | E-3: QA staff as another user reads none of a student's evidence (no team read path) |
| `scripts/live/test_exam_categories.cjs` | EXAM-CATEGORIES-LIVE | converted | round 1 |
| `scripts/live/test_exam_intake_e1.cjs` | EXAM-INTAKE-E1-LIVE | converted | round 1 |
| `scripts/live/test_exam_logo1.cjs` | EXAM-LOGO-1-LIVE | converted | round 1 |
| `scripts/live/test_exam_note_prompt1.cjs` | EXAM-NOTE-PROMPT-1-LIVE | converted | round 1 |
| `scripts/live/test_f9_pricing.cjs` | F9-PRICING | not team | student (AAL1); RC-1: QA staff as another user reads no receipt; QA ids as data through the service role |
| `scripts/live/test_feedback1.cjs` | FEEDBACK-1-LIVE | not team | service role, anon, a student |
| `scripts/live/test_flags_live.cjs` | FLAGS-LIVE | not team | the qa-flags student only. Its post-flip FL-2 failure was a random-name flake (hex names: six digits read as a phone number, leet folding can spell a blocked word), fixed by FL-2-NAME |
| `scripts/live/test_intake_assist1.cjs` | INTAKE-ASSIST-1-LIVE | service-only refusal | A-2: admin claims → 42501 on the bulk / undo / import functions and the batches table |
| `scripts/live/test_launch_mode1.cjs` | LAUNCH-MODE-1-LIVE | not team | service role, anon, a student |
| `scripts/live/test_lesson_prompt_2.cjs` | LESSON-PROMPT-2-LIVE | not team | service role only |
| `scripts/live/test_mfa_session_bound.cjs` | MFA-SESSION-BOUND-LIVE, MFA-SIGNOUT-LIVE | converted | the 184 gate; its own deny cases are pinned in Q-11 |
| `scripts/live/test_mock_medium_live.cjs` | MOCK-MEDIUM-LIVE | not team | a student and anon; the QA admin id only as the fixture publisher (data) |
| `scripts/live/test_mock_rules_2a_live.cjs` | MOCK-RULES2A-LIVE | converted | 193: the Free limits switch — a student, anon and the QA staff refused (NOT_OWNER, no audit row); the Owner path (--pre / --local only) through the helper at AAL2, with an AAL1 control (NOT_OWNER) |
| `scripts/live/test_onboard1.cjs` | ONBOARD-1-LIVE | not team | service role, anon, students |
| `scripts/live/test_onboard1_c.cjs` | ONBOARD-1-C-LIVE | not team | service role, students, and a token with no user (fn_save_study_plan refuses it) |
| `scripts/live/test_onboard_fix1_b.cjs` | ONBOARD-FIX-1-B-LIVE | not team | service role, anon and stub students (own phone / study time / qualification, the deletion request + survey with a fresh first-factor amr) |
| `scripts/live/test_pattern_intake_p1.cjs` | PATTERN-INTAKE-P1-LIVE | not team | an authenticated token with no account (refusal) |
| `scripts/live/test_pay1_b2a.cjs` | PAY1-B2A-LIVE | service-only refusal | a student and the QA staff → 42501 on the service-only payment functions |
| `scripts/live/test_pay1_b2b.cjs` | PAY1-B2B-LIVE | not team | the QA admin id only as the fixture publisher (data) |
| `scripts/live/test_pay1_b3.cjs` | PAY1-B3-LIVE | not team | a student |
| `scripts/live/test_pay1_b4.cjs` | PAY1-B4-LIVE | not team | a student (AAL1) |
| `scripts/live/test_pay1_b5.cjs` | PAY1-B5-LIVE | not team | a student (AAL1) |
| `scripts/live/test_pay1_b6.cjs` | PAY1-B6-LIVE | not team | a student (AAL1); the QA admin id only as data |
| `scripts/live/test_pay1_p1.cjs` | PAY1-P1-LIVE | not team | anon and fresh students (AAL1) made inside the rolled-back transaction; A-4: anon and a student → 42501 on the service-only payment functions; no QA team id |
| `scripts/live/test_pay1_revoke.cjs` | PAY1-REVOKE-LIVE | converted | round 1 |
| `scripts/live/test_privacy1_181.cjs` | PRIVACY-181-LIVE | converted | session rows only; team tokens are refusal checks (PRIVACY-1 migration 181, owner 23 Dec 2026): every auth.sessions row comes from the helper (stand-in accounts of the rolled-back transaction, example.invalid); R-9 refuses a team member and a legacy staff role at AAL1 and at AAL2 (and, --pre / --local, a stand-in Owner at both), because the blocker reads membership / role, never the MFA level; AAL2-FIXTURE after the run |
| `scripts/live/test_publish_confirm.cjs` | PUBLISH-CONFIRM-LIVE | converted | round 2: admin and staff through the helper; F-2 = the admin token at AAL1 (refused, flag on); F-1 staff now refused for its role |
| `scripts/live/test_publish_impact.cjs` | PUBLISH-IMPACT-LIVE | not team | the QA admin id only as the fixture publisher (data) |
| `scripts/live/test_question_subtopic_map_live.cjs` | QUESTION-SUBTOPIC-MAP-LIVE | not team | a made-up account (refusal); the QA admin id as a data parameter of service-role calls |
| `scripts/live/test_rbac_178.cjs` | RBAC-178-LIVE | converted | round 1 |
| `scripts/live/test_rbac_180.cjs` | RBAC-180-LIVE | converted | RBAC-RB (migration 180): every aal2 token through the helper, stub accounts only; the Owner is a stub made Owner inside the rolled-back transaction (--pre / --local), never the real one; R-2 the stub Owner at AAL1 is refused (flag on) |
| `scripts/live/test_rbac_switch.cjs` | RBAC-SWITCH-LIVE | converted | round 1 |
| `scripts/live/test_section_choice_group_live.cjs` | SECTION-CHOICE-GROUP-LIVE | not team | a student; the QA admin id as a data parameter of service-role calls |
| `scripts/live/test_security_hardening_167_live.cjs` | SEC-HARDEN-167-LIVE | converted | round 1 |
| `scripts/live/test_signed_in_devices_189.cjs` | SIGNED-IN-DEVICES-LIVE | converted | SIGNED-IN-DEVICES (migration 189, owner 26 Dec 2026): stub accounts of the rolled-back transaction only; the team member at AAL2 through the helper, with `aal1Of` and a claim-only aal2 token as deny cases (both refused AAL2_REQUIRED; the claim-only one pinned in Q-11); its own session / refresh-token / amr rows pinned in Q-11; AAL2-FIXTURE after the run. `--auth` (CI): one throwaway student only |
| `scripts/live/test_single_source.cjs` | SINGLE-SOURCE-LIVE | converted | round 1 |
| `scripts/live/test_site_gallery.cjs` | SITE-GALLERY-LIVE | converted | round 1 |
| `scripts/live/test_site_media.cjs` | SITE-MEDIA-LIVE | converted | round 1 |
| `scripts/live/test_site_media_no_email.cjs` | SITE-MEDIA-NO-EMAIL-LIVE | not team | a student |
| `scripts/live/test_taxonomy_merge_fk_live.cjs` | TAXONOMY-MERGE-FK-CLASSIFIED-LIVE | not team | service role and anon |
| `scripts/live/test_taxonomy_merge_qa_fixture_guard_live.cjs` | TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE | not team | service role and anon |
| `scripts/live/test_test_content_155.cjs` | TEST-CONTENT-155-LIVE | not team | anon and the service role |
| `scripts/live/test_topic_mastery_197.cjs` | TOPIC-MASTERY-197-LIVE | not team | TOPIC-MASTERY-1 (migration 197, owner 31 Dec 2026): stub students (AAL1) of the rolled-back transaction call fn_topic_status; anon and the service role refused (42501); the QA admin id only as the publisher of the fixture questions / lessons (data, owner role / service role) |
| `scripts/live/test_username1.cjs` | USERNAME-1-LIVE | not team | a student; QA staff / admin ids as data |
| `scripts/test_ci_speed1_b.cjs` | CI-SPEED-1-B (offline) | not team | a code string in an offline fixture; no database |
| `scripts/test_drill1.cjs` | DRILL1 | not team | SQL: a made-up student; the QA staff uses a real AAL2 PostgREST session (qa-session.cjs) |
| `scripts/test_gap2_2b_retirement.cjs` | — (manual) | not team | a student; the admin is an in-process mock object |
| `scripts/test_gap2_4a_syllabus.cjs` | GAP2-4A | converted | round 2: every transaction's staff / admin through the helper; G-02 adds the staff token at AAL1 (all 8 RPCs refused, flag on) and the admin publish at AAL1 |
| `scripts/test_gap2_4b_readers.cjs` | READERS | converted | round 2: R-05's staff / admin through the helper; the staff token at AAL1 is refused (flag on) |
| `scripts/test_qb_key1.cjs` | QBKEY1 | not team | a student and the service role |
| `scripts/test_qf1_db.cjs` | QF1-DB | service-only refusal | the QA admin as authenticated → 42501 on the practice generator (no grant since 090); the rest runs as the service role |
| `scripts/test_sec_hotfix4_rls.cjs` | RLS | converted | round 2: P-3 / P-5 / P-8 through the helper, each with an AAL1 control; runs locally when the copy holds stand-in QA accounts |
| `scripts/test_secdef_s2_1.cjs` | SECDEF-S2-1 | not team | the QA staff as a non-participant: BATTLE_FINALIZE_FORBIDDEN (no team path) |
| `scripts/test_secdef_s2_2.cjs` | — (manual) | not team | a student, anon and the service role |
| `scripts/test_syl_import1.cjs` | SYLIMPORT1 | converted | round 2: SQL staff / admin through the helper inside rolledBack() only (its two committed cleanup transactions are pinned in Q-11 COMMIT_EXCEPTIONS); I11 adds the admin publish at AAL1 |

Closed (owner 2026-12-21, EDITOR-LIVE-E07): `scripts/test_gap2_4b_editor.cjs` was the one open row — its manual `--live`
mode archived leftover QA drafts as the QA admin with an AAL1 token in a committed transaction. The mode is dropped; the
script is offline only and sets no claims any more (CI coverage unchanged: EDITOR offline, GAP2-4A, RLS P-8).

Totals: 27 converted, 4 service-only refusal, 38 not team, 0 open.
