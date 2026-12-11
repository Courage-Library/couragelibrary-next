-- =====================================================================================================================
-- Rollback for 169 CONTENT-PURGE-FULL (supabase/migrations/20261211000169_content_purge_full.sql).
-- ROLLBACK-CHAIN: run first: none
-- 169 DELETES rows (all real questions, mocks, attempts, results, Mistake Vault, bookmarks, practice answers, errata)
-- and sets the real mock_templates inactive. SQL cannot bring deleted rows back: this file REFUSES.
-- The restore is the pre-169 resilient backup — exact steps in docs/database/rollback/169_rollback.md.
-- Run through scripts/db/apply-migration.cjs (no BEGIN / COMMIT here).
-- =====================================================================================================================

DO $refuse$
BEGIN
    RAISE EXCEPTION 'ROLLBACK_169_REFUSED: 169 deleted rows; restore from the pre-169 resilient backup (docs/database/rollback/169_rollback.md)';
END
$refuse$;
