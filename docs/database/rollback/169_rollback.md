# Rollback for 169 CONTENT-PURGE-FULL

Migration: `supabase/migrations/20261211000169_content_purge_full.sql`. Owner decision #104 D1–D4 and the #104 ADDENDUM of 2026-12-11.

**There is no SQL undo.** 169 deletes rows and SQL cannot bring them back. `169_rollback.sql` refuses on purpose.

The only restore is the **pre-169 resilient backup**:

- **Name:** `pre-169-content-purge-<timestamp>-resilient`, taken with `node scripts/db/backup.cjs pre-169-content-purge --resilient`.
- **Verification:** it must verify 100 % before the apply, or the apply does not happen.
- **Storage:** outside the repo, in the backup folder. It is never committed.

## What 169 changed (all in one transaction)

| Change | Tables |
|---|---|
| Deleted: questions and their children | `questions`, `question_versions`, `question_options`, `question_answers`, `question_version_authoring`, `question_sources`, `question_subtopic_suggestions` |
| Deleted: mocks (D2) | `mock_tests`, `mock_sections`, `mock_questions` |
| Deleted: attempts and results (D1) | `test_attempts`, `attempt_answers`, `attempt_proctor_events`, `test_results`, `section_results` |
| Deleted: Mistake Vault (D1) | `user_mistake_vault`, `user_mistake_occurrences` |
| Deleted: ADDENDUM 1 | `user_question_bookmarks`, `practice_answers`, `question_errata_reports` |
| Updated, not deleted (ADDENDUM 4) | `mock_templates`: the 8 real templates set `is_active = false` and `updated_at = now()` |
| Inserted | `admin_audit_logs`: ONE row with `action_type = 'CONTENT_PURGE'` and reason `169 …`. `old_value.counts` holds the before counts and `new_value.deleted` the per-table deleted counts. |

`schema_migration_ledger` records 169 as APPLIED.

No function, policy, grant, column or table changed. The 4 question delete guards were disabled by name and enabled again inside the same transaction; the postflight proved them `'O'`.

## Restore steps (owner present, per docs/database/MIGRATION_RUNBOOK.md "Restore")

1. **Wait for idle CI and check TLS.**
   - CI-DB-WAIT: no `ci-gates.yml` run may be in progress or queued.
   - Run one TLS check against GitHub, Vercel and Supabase; it must show public roots.
2. **Back up the current state first.** Run `node scripts/db/backup.cjs pre-169-restore --resilient`; it must verify 100 %.
3. **Prove the restore locally before touching the project database.**
   - Bring up the local copy: `node scripts/db/local-pg.cjs up --dir=<dir> --backup=<pre-169 backup dir>` (docs/database/LOCAL_PG_TEST.md).
   - Apply 169 there with a variant whose pins equal that copy's counts. It must be a scratch file, never in the repo.
   - Run the load in step 4 against `--local`.
   - Compare: `node scripts/db/local-pg.cjs counts --compare=<before.json>` must show every table of the list above back at its pre-169 count and hash.
4. **Load the deleted rows in ONE transaction** from the backup's `public.<table>.ndjson` files. Use the runbook's `jsonb_populate_recordset` pattern with the non-generated columns only.
   - **Parent tables come before children:**
     1. `questions`
     2. `question_versions`
     3. `question_options`
     4. `question_answers`
     5. `question_version_authoring`
     6. `question_sources`
     7. `question_subtopic_suggestions`
     8. `mock_tests`
     9. `mock_sections`
     10. `mock_questions`
     11. `test_attempts`
     12. `attempt_answers`
     13. `attempt_proctor_events`
     14. `test_results`
     15. `section_results`
     16. `user_mistake_vault`
     17. `user_mistake_occurrences`
     18. `user_question_bookmarks`
     19. `practice_answers`
     20. `question_errata_reports`
   - **Re-inserting frozen and published rows fires the INSERT guards.** Inside that transaction, disable ONLY these triggers BY NAME, and enable them again before COMMIT. Never use `DISABLE TRIGGER ALL` or `USER`, because that would switch off FK enforcement.

     | Table | Triggers |
     |---|---|
     | `questions` | `trg_qf_question_publication_guard` |
     | `question_versions` | `trg_qf_question_version_integrity`, `trg_qf_version_publishable` |
     | `question_options` | `trg_qf_question_options_integrity` |
     | `question_answers` | `trg_qf_question_answers_integrity` |
     | `question_subtopic_suggestions` | `trg_question_subtopic_suggestions_guard` |
     | `mock_tests` | `trg_mock_tests_publish_guard`, `trg_mock_tests_default_access` (`access_rules` for the mocks are still in place and were never deleted) |
     | `mock_questions` | `trg_qf_mock_question_version_guard` |
     | `test_attempts` | `trg_test_attempts_access_tier`, `trg_test_attempts_choice_check`, `trg_test_attempts_lifecycle_check` |
     | `attempt_answers` | `trg_sanitize_attempt_answer` |
     | `user_mistake_vault` | `trg_umv_ml_schedule` |
     | `user_question_bookmarks` | `trg_validate_bookmark_folder_ownership` |

     Check the list against the live catalog before the restore. A trigger added after 169 must be added to it.
   - **Then:**
     - set `is_active = true` on the 8 templates whose ids are in the backup's `public.mock_templates.ndjson` with `is_active = true`;
     - insert one `admin_audit_logs` row `CONTENT_RESTORE` (counts only) whose reason names the backup.
   - **Verify before COMMIT:** every table's `count(*)` must equal `manifest.json` and the 169 audit row's `old_value.counts`, and every disabled trigger must be enabled again (`tgenabled = 'O'`). Otherwise ROLLBACK.
5. **After COMMIT:**
   - leave 169's ledger row as it is (the audit trail of what ran) and add a note naming the restore backup;
   - run the gates: `scripts/live/test_content_purge_169_live.cjs --pre` must PASS again (the pins hold), plus the mock, Mistake Vault and question gates of the db shard;
   - if any mock was edited after the backup, the restore brings back the backup's version.

## Not restored (by design)

Rows that never changed: `coin_ledger`, `gamification_events`, `streak_activity_logs`, profiles, learning documents, Current Affairs, taxonomy and the audit history. They were protected by the postflight and still hold their dangling `MOCK_TEST` source ids, which point at the mocks again after a restore.
