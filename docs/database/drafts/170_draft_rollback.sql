-- =====================================================================================================================
-- Rollback for 170 QA-FIXTURE-NULL-TIER (DRAFT; becomes docs/database/rollback/170_rollback.sql at release).
-- ROLLBACK-CHAIN: run first: none
-- Restores fn_test_attempt_access_tier to the 151 body byte-exactly (QA-NULL-TIER-170 R-1 compares it with 151). No data
-- change. WARNING: after this rollback PAY1-B6-LIVE B-4 cannot build its tier-less attempt without DDL — it FAILS
-- (never falls back to ALTER TABLE). Run through scripts/db/apply-migration.cjs (no BEGIN / COMMIT here).
-- =====================================================================================================================

CREATE OR REPLACE FUNCTION public.fn_test_attempt_access_tier()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.access_tier := CASE WHEN NEW.mock_test_id IS NULL THEN NULL ELSE public.fn_access_tier('MOCK_TEST', NEW.mock_test_id::text) END;
    ELSE
        NEW.access_tier := OLD.access_tier; -- recorded once, never rewritten
    END IF;
    RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.fn_test_attempt_access_tier() FROM PUBLIC, anon, authenticated;
