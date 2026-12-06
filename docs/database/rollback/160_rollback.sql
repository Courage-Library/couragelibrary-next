-- 160 rollback (MOCK-SAFETY-1) — drops the publish guard trigger and the four mock functions, and restores the PRE-160
-- fn_qf_guard_mock_question_version byte-exactly (pg_get_functiondef dump taken 2026-12-06, md5
-- 5bcfd1173e29c212a729564c57f3efa5 = the 087 body, no exam check). No data changes: mocks built and published under 160
-- stay as they are (their sections and questions are ordinary rows).
-- Run through scripts/db/apply-migration.cjs (no BEGIN / COMMIT here).
-- ROLLBACK-CHAIN: run first: none

DROP TRIGGER IF EXISTS trg_mock_tests_publish_guard ON public.mock_tests;
DROP FUNCTION IF EXISTS public.fn_mock_tests_publish_guard();
DROP FUNCTION IF EXISTS public.fn_mock_publish(uuid, jsonb, uuid, text);
DROP FUNCTION IF EXISTS public.fn_mock_build(uuid, jsonb);
DROP FUNCTION IF EXISTS public.fn_mock_build_state(uuid);
DROP FUNCTION IF EXISTS public.fn_mock_section_counts(uuid, uuid[]);

CREATE OR REPLACE FUNCTION public.fn_qf_guard_mock_question_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.question_versions
        WHERE id = NEW.question_version_id
          AND lifecycle_status = 'PUBLISHED'
          AND is_current = true
    ) THEN
        RAISE EXCEPTION 'QF_UNPUBLISHED_VERSION_IN_TEST: question version % is not the current PUBLISHED version', NEW.question_version_id;
    END IF;
    -- QB-KEY-1 (087): mock assembly (generator, admin builder, dynamic mocks, daily quiz) serves only valid-key versions.
    IF NOT public.fn_qf_version_is_servable(NEW.question_version_id) THEN
        RAISE EXCEPTION 'QF_INVALID_KEY_IN_TEST: question version % has no valid answer key', NEW.question_version_id;
    END IF;
    -- QB-KEY-1 (087): a retired (archived) question is never added to a new mock either (decision #53).
    IF NOT EXISTS (SELECT 1 FROM public.question_versions v JOIN public.questions q ON q.id = v.question_id WHERE v.id = NEW.question_version_id AND q.status = 'published') THEN
        RAISE EXCEPTION 'QF_ARCHIVED_QUESTION_IN_TEST: the question of version % is not published', NEW.question_version_id;
    END IF;
    RETURN NEW;
END;
$function$
;

DO $proof$
BEGIN
    IF md5(pg_get_functiondef('public.fn_qf_guard_mock_question_version()'::regprocedure)) <> '5bcfd1173e29c212a729564c57f3efa5'
       OR to_regprocedure('public.fn_mock_build(uuid,jsonb)') IS NOT NULL THEN
        RAISE EXCEPTION 'MOCK_SAFETY_160_ROLLBACK_PROOF: the 087 guard is not restored byte-exactly / a 160 function remains';
    END IF;
END
$proof$;
