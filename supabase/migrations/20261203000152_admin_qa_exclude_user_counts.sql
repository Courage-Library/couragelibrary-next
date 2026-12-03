-- =====================================================================================================================
-- 152 ADMIN-QA-EXCLUDE (owner, 2026-12-03): admin user counts exclude the QA test accounts.
--   fn_admin_user_counts() — SECURITY DEFINER (it reads auth.users), SET search_path = public, pg_temp, STABLE, counts
--   only (no ids, no e-mails): auth_total / auth_qa / auth_real and profiles_total / profiles_qa / profiles_real.
--   QA = the QA domain, the SAME rule as QF-3 (isQaIdentity / QA_EMAIL_LIKE in lib/qa/fixtures.ts; SQL form
--   lower(email) LIKE '%@courage-library.test'). A profile is QA when its auth user is QA; a profile without an auth
--   user counts as real (never hidden).
--   Grants: REVOKE ALL from PUBLIC / anon / authenticated; EXECUTE to service_role only (the admin users directory,
--   lib/admin/users-directory.ts, server-only, after requireAdminPage).
-- SECURITY DEFINER count +1 (class B-service, no client grant): scripts/secdef/allowlist.json raises max total and
-- B-service by exactly 1 with its rule line (owner decision (a), 2026-12-03).
-- Rollback: docs/database/rollback/152_rollback.sql. Gates: ADMIN-QA-EXCLUDE (offline) + ADMIN-QA-EXCLUDE-LIVE.
-- =====================================================================================================================

DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261119000151_pay1_b6_refunds.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'ADMIN_QA_EXCLUDE_PREFLIGHT: 151 is not applied';
    END IF;
END
$pre$;

CREATE FUNCTION public.fn_admin_user_counts()
RETURNS TABLE (
    auth_total     integer,
    auth_qa        integer,
    auth_real      integer,
    profiles_total integer,
    profiles_qa    integer,
    profiles_real  integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    WITH a AS (
        SELECT count(*)::integer AS total,
               (count(*) FILTER (WHERE lower(u.email) LIKE '%@courage-library.test'))::integer AS qa
        FROM auth.users u
    ),
    p AS (
        SELECT count(*)::integer AS total,
               (count(*) FILTER (WHERE lower(u.email) LIKE '%@courage-library.test'))::integer AS qa
        FROM public.user_profiles pr
        LEFT JOIN auth.users u ON u.id = pr.id
    )
    SELECT a.total, a.qa, a.total - a.qa, p.total, p.qa, p.total - p.qa
    FROM a, p;
$$;

REVOKE ALL ON FUNCTION public.fn_admin_user_counts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_admin_user_counts() TO service_role;

COMMENT ON FUNCTION public.fn_admin_user_counts() IS
    'ADMIN-QA-EXCLUDE (152): admin user counts with the QA domain excluded (same rule as QF-3). Counts only; service_role only.';
