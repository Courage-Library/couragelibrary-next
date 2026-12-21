-- =====================================================================================================================
-- 184 ROLLBACK — MFA-FACTOR-REMOVED-SESSION. Restores the exact 178 body of public.fn_team__mfa_ok() (the token's aal
-- claim alone). CREATE OR REPLACE keeps the owner and ACL (no client EXECUTE). No data to restore.
-- Run with scripts/db/local-pg.cjs rollback (local) or the runbook's rollback path (one transaction).
-- ROLLBACK-CHAIN: run first: none
-- =====================================================================================================================
CREATE OR REPLACE FUNCTION public.fn_team__mfa_ok()
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT NOT public.fn_admin_mfa_required() OR COALESCE(auth.jwt() ->> 'aal', '') = 'aal2';
$$;
COMMENT ON FUNCTION public.fn_team__mfa_ok() IS NULL;
