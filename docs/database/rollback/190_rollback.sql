-- Rollback for 190 PASSAGE-GROUPS P1 (supabase/migrations/20261226000190_passage_groups_p1.sql) — removes the two passage
-- tables, the link columns, the three guards and the six set functions, and restores fn_qf_version_is_servable exactly as 174
-- left it (body copied from migration 174; the proof below compares its md5 with the preflight's).
-- ROLLBACK-CHAIN: run first: none
-- (192 P2, when it exists, is rolled back before this one)
-- DATA: refused while ANY passage row exists — a set imported after 190 would lose its passage. Delete those sets first (owner
--   decision; the content purge of 169 does not know passages), then roll back. Deploy the code from before 190 FIRST: the 190
--   code reads question_versions.passage_version_id.
-- Run through scripts/db/apply-migration.cjs (no BEGIN / COMMIT here).

DO $pre$
BEGIN
    IF to_regclass('public.passages') IS NULL THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_190_ROLLBACK: 190 is not applied';
    END IF;
    IF EXISTS (SELECT 1 FROM public.passages) OR EXISTS (SELECT 1 FROM public.passage_versions)
       OR EXISTS (SELECT 1 FROM public.question_versions WHERE passage_version_id IS NOT NULL) THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_190_ROLLBACK: passage sets exist; delete them first (their questions would lose their passage)';
    END IF;
END
$pre$;

DROP FUNCTION public.fn_save_passage_set(uuid, uuid, jsonb);
DROP FUNCTION public.fn_publish_passage_set(uuid, uuid);
DROP FUNCTION public.fn_transition_passage_set(uuid, text, uuid, text, jsonb);
DROP FUNCTION public.fn_import_passage_set(jsonb, uuid);
DROP FUNCTION public.fn_qf_passage_set_whole(uuid);
DROP FUNCTION public.fn_qf_passage_item_duplicate(uuid, text, jsonb, uuid);
DROP FUNCTION public.fn_qf_passage_question_checksum(text, text);

DROP TRIGGER trg_qf_passage_link_guard ON public.question_versions;
DROP FUNCTION public.fn_qf_passage_link_guard();
DROP INDEX public.uq_question_versions_passage_position;
ALTER TABLE public.question_versions
    DROP CONSTRAINT ck_question_versions_passage_pair,
    DROP COLUMN passage_position,
    DROP COLUMN passage_version_id;

DROP TABLE public.passage_versions;
DROP TABLE public.passages;
DROP FUNCTION public.fn_passage_versions_integrity();
DROP FUNCTION public.fn_passages_integrity();

CREATE OR REPLACE FUNCTION public.fn_qf_version_is_servable(p_version_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT public.fn_qf_version_key_problem(p_version_id) IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.question_versions v
                       JOIN public.questions q ON q.id = v.question_id
                      WHERE v.id = p_version_id AND q.time_sensitive);
$function$;

DO $proof$
BEGIN
    IF md5(pg_get_functiondef('public.fn_qf_version_is_servable(uuid)'::regprocedure)) <> 'fd44ee47aa0981d9b678ab9cbc03babf' THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_190_ROLLBACK: fn_qf_version_is_servable is not the 174 definition again';
    END IF;
    IF to_regclass('public.passages') IS NOT NULL OR to_regclass('public.passage_versions') IS NOT NULL
       OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'question_versions'
                  AND column_name IN ('passage_version_id', 'passage_position'))
       OR EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE '%passage%') THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_190_ROLLBACK: a 190 object is left';
    END IF;
END
$proof$;
