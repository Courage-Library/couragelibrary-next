-- =====================================================================================================================
-- Rollback for 152 ADMIN-QA-EXCLUDE (supabase/migrations/20261203000152_admin_qa_exclude_user_counts.sql).
-- ROLLBACK-CHAIN: run first: none
-- Roll the APP back first (lib/admin/users-directory.ts calls fn_admin_user_counts). Drops the one function 152 creates;
-- no data. In the same change: remove its scripts/secdef/allowlist.json entry and lower max total / B-service by 1
-- (and drop the ADMIN-QA-EXCLUDE rule line).
-- Run inside ONE transaction (no BEGIN / COMMIT here).
-- =====================================================================================================================

DROP FUNCTION public.fn_admin_user_counts();
