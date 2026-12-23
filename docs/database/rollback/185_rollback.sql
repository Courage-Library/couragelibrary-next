-- =====================================================================================================================
-- 185 ROLLBACK — INC-11 fix-forward. Puts the four token columns of the shared "Deleted user" row back to NULL, i.e. the
-- exact state 181 left. WARNING: that state makes Supabase Auth's admin user list (listUsers) and getUserById for this
-- row return 500 again (INC-11). Only ever run it together with 181's rollback (which deletes the row) — never alone.
-- Run with scripts/db/local-pg.cjs rollback (local) or the runbook's rollback path (one transaction).
-- ROLLBACK-CHAIN: run first: none
-- =====================================================================================================================
UPDATE auth.users
   SET confirmation_token = NULL, recovery_token = NULL, email_change_token_new = NULL, email_change = NULL
 WHERE id = 'dead0000-0000-4000-8000-000000000001';
