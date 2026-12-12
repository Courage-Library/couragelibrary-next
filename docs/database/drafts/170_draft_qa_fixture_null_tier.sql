-- =====================================================================================================================
-- 170 QA-FIXTURE-NULL-TIER — DRAFT, NOT APPLIED (owner decision 2026-12-13, CI-SPEED-1 option 1).
-- At release: owner "go" → backup + TLS → CI-DB-WAIT → move to supabase/migrations/<ts>_170_qa_fixture_null_tier.sql →
-- dry-run → apply (scripts/db/apply-migration.cjs) → verify → ledger → one live dispatch. Never while another lane releases.
--
-- Why: PAY1-B6-LIVE B-4 needs one attempt WITHOUT a recorded tier (an attempt from before 151). It made one with
-- `ALTER TABLE public.test_attempts DISABLE TRIGGER …` — an ACCESS EXCLUSIVE lock on the production table that blocked
-- every real student's attempt read / write until its transaction rolled back, and failed the gate (lock_timeout 3 s)
-- whenever a parallel gate held any lock on test_attempts (dispatch 48973985966, PAY1-REVOKE-LIVE). This lets B-4 do it
-- with NO DDL and no table lock.
--
--   fn_test_attempt_access_tier (151, SECURITY INVOKER, search_path '') — on INSERT it records NO tier ONLY when BOTH:
--     1. current_setting('app.qa_fixture_null_tier', true) = 'on' (B-4 sets it with SET LOCAL inside its own rolled-back
--        transaction; no app path can set it: every set_config in the schema uses a fixed other name, set_config lives
--        in pg_catalog which PostgREST does not expose — PAY1-B6-LIVE N-3 proves both on the project database), AND
--     2. the mock is a QA fixture: its template is on the QA exam (exams.slug = 'qa-syllabus-test', the rule of
--        fn_qa_fixture_*) AND the template slug carries the QA fixture prefix 'qa-fixture-run-' (scripts/live/_qa-mock.cjs).
--   The QA lookup runs only after the switch test (nested IF): with the switch off — every real insert — the function
--   reads no table beyond what 151 read, so a student's insert needs no new privilege. Anything else: the tier is
--   recorded exactly as in 151. UPDATE: unchanged (the recorded tier is never rewritten).
-- Unchanged: the signature, SECURITY INVOKER, search_path '', the trigger, the grants (CREATE OR REPLACE keeps the ACL;
-- the REVOKE below repeats 151's). SECURITY DEFINER: none added (scripts/secdef/allowlist.json untouched). Types: none.
-- Rollback: docs/database/drafts/170_draft_rollback.sql (the 151 body byte-exactly). No BEGIN / COMMIT (the runner owns
-- the transaction). Gates: QA-NULL-TIER-170 (offline, scripts/test_qa_null_tier_170.cjs); PAY1-B6-LIVE B-4 + N-1..N-3
-- (--pre170 before the apply). Follow-up: BACKLOG TIER-NOT-NULL.
-- =====================================================================================================================

CREATE OR REPLACE FUNCTION public.fn_test_attempt_access_tier()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.mock_test_id IS NOT NULL
           AND pg_catalog.current_setting('app.qa_fixture_null_tier', true) IS NOT DISTINCT FROM 'on' THEN
            IF EXISTS (
                SELECT 1
                  FROM public.mock_tests m
                  JOIN public.mock_templates t ON t.id = m.template_id
                  JOIN public.exams e ON e.id = t.exam_id
                 WHERE m.id = NEW.mock_test_id
                   AND e.slug = 'qa-syllabus-test'
                   AND t.slug LIKE 'qa-fixture-run-%'
            ) THEN
                NEW.access_tier := NULL; -- QA fixture only: an attempt "from before 151" (PAY1-B6-LIVE B-4)
                RETURN NEW;
            END IF;
        END IF;
        NEW.access_tier := CASE WHEN NEW.mock_test_id IS NULL THEN NULL ELSE public.fn_access_tier('MOCK_TEST', NEW.mock_test_id::text) END;
    ELSE
        NEW.access_tier := OLD.access_tier; -- recorded once, never rewritten
    END IF;
    RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.fn_test_attempt_access_tier() FROM PUBLIC, anon, authenticated;
