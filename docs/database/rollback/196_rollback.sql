-- =====================================================================================================================
-- Rollback for 20261231000196_ca_question_freshness.sql (CA-8.4). Only on an owner / architect instruction.
-- Restores the 190 body of fn_qf_version_is_servable byte-exactly (md5 7626d8dc49bb32f095e6f89826a42042, proved), then
-- drops questions.stale_after. DATA: the freshness dates of Current Affairs questions are lost; those questions stay
-- time-sensitive and are therefore served nowhere again (the pre-196 rule).
-- Roll the CA-8.4 code back FIRST: it reads questions.stale_after.
-- ROLLBACK-CHAIN: run first: none
-- =====================================================================================================================
CREATE OR REPLACE FUNCTION public.fn_qf_version_is_servable(p_version_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT public.fn_qf_version_key_problem(p_version_id) IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.question_versions v
                       JOIN public.questions q ON q.id = v.question_id
                      WHERE v.id = p_version_id AND (q.time_sensitive OR v.passage_version_id IS NOT NULL));
$function$;

DO $proof$
BEGIN
    IF md5(pg_get_functiondef('public.fn_qf_version_is_servable(uuid)'::regprocedure)) <> '7626d8dc49bb32f095e6f89826a42042' THEN
        RAISE EXCEPTION 'CA_FRESH_196_ROLLBACK: the 190 body was not restored byte-exactly';
    END IF;
END
$proof$;

ALTER TABLE public.questions DROP COLUMN IF EXISTS stale_after;
COMMENT ON COLUMN public.questions.time_sensitive IS 'IMPORTER-POLISH-B: the answer can go out of date; never selected for mocks, practice or Daily 10Q';
