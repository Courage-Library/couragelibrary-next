-- 164 rollback (QUESTION-SUBTOPIC-MAP) — restores fn_publish_question_version (the 087 definition) byte-exactly
-- (pg_get_functiondef text; md5 eb892c4e4c69ad9fab0a143d8599b9f6 = 164's preflight pin), then drops the apply function
-- fn_question_subtopic_apply, the suggestions table (with its insert guard trigger), the trigger function, the rule
-- fn_question_subtopic_fits and exams.require_subtopic_on_publish.
-- Kept (data, not schema): every questions.subtopic_id set through the apply function (the FK is unchanged; a subtopic
-- on a question is valid without 164) and the admin_audit_logs rows (QUESTION_SUBTOPIC_SET / QUESTION_SUBTOPIC_SKIP) — the
-- review history of each question stays in the audit log when the suggestions table is dropped.
-- After the rollback SSC GD questions publish again without a subtopic (no flag, no guard).
-- Run through scripts/db/apply-migration.cjs (no BEGIN / COMMIT here).
-- ROLLBACK-CHAIN: run first: none

CREATE OR REPLACE FUNCTION public.fn_publish_question_version(p_version_id uuid, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_version RECORD;
    v_previous UUID;
BEGIN
    IF p_actor IS NULL THEN
        RAISE EXCEPTION 'QF_ACTOR_REQUIRED: an authenticated admin actor is required';
    END IF;

    SELECT * INTO v_version FROM public.question_versions WHERE id = p_version_id FOR UPDATE;
    IF v_version IS NULL THEN
        RAISE EXCEPTION 'QF_VERSION_NOT_FOUND';
    END IF;
    IF v_version.lifecycle_status <> 'APPROVED' THEN
        RAISE EXCEPTION 'QF_ILLEGAL_TRANSITION: only APPROVED versions can be published (current: %)', v_version.lifecycle_status;
    END IF;
    -- QB-KEY-1 (087): immediate, clear error; the deferred constraint trigger trg_qf_version_publishable is the authority.
    PERFORM public.fn_qf_assert_version_publishable(p_version_id);

    -- Lock the question and all its versions (deterministic order).
    PERFORM 1 FROM public.questions WHERE id = v_version.question_id FOR UPDATE;
    PERFORM 1 FROM public.question_versions WHERE question_id = v_version.question_id ORDER BY id FOR UPDATE;

    PERFORM set_config('app.qf_lifecycle_write', 'on', true);

    UPDATE public.question_versions
    SET is_current = false,
        lifecycle_status = CASE WHEN lifecycle_status = 'PUBLISHED' THEN 'SUPERSEDED' ELSE lifecycle_status END
    WHERE question_id = v_version.question_id
      AND id <> p_version_id
      AND is_current = true
    RETURNING id INTO v_previous;

    UPDATE public.question_versions
    SET lifecycle_status = 'PUBLISHED',
        published_at = now(),
        is_current = true
    WHERE id = p_version_id;

    UPDATE public.questions
    SET status = 'published',
        updated_at = now()
    WHERE id = v_version.question_id;

    PERFORM set_config('app.qf_lifecycle_write', 'off', true);

    RETURN jsonb_build_object(
        'success', true,
        'version_id', p_version_id,
        'question_id', v_version.question_id,
        'superseded_version_id', v_previous
    );
END;
$function$;

DROP FUNCTION IF EXISTS public.fn_question_subtopic_apply(jsonb, uuid, text);
DROP TABLE IF EXISTS public.question_subtopic_suggestions;
DROP FUNCTION IF EXISTS public.fn_question_subtopic_suggestions_guard();
DROP FUNCTION IF EXISTS public.fn_question_subtopic_fits(uuid, uuid);
ALTER TABLE public.exams DROP COLUMN IF EXISTS require_subtopic_on_publish;

DO $proof$
BEGIN
    IF md5(pg_get_functiondef('public.fn_publish_question_version(uuid,uuid)'::regprocedure)) <> 'eb892c4e4c69ad9fab0a143d8599b9f6'
       OR to_regclass('public.question_subtopic_suggestions') IS NOT NULL
       OR to_regprocedure('public.fn_question_subtopic_apply(jsonb,uuid,text)') IS NOT NULL
       OR to_regprocedure('public.fn_question_subtopic_fits(uuid,uuid)') IS NOT NULL
       OR to_regprocedure('public.fn_question_subtopic_suggestions_guard()') IS NOT NULL
       OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'exams' AND column_name = 'require_subtopic_on_publish') THEN
        RAISE EXCEPTION 'QUESTION_SUBTOPIC_MAP_164_ROLLBACK_PROOF: the 087 publish function is not restored or a 164 object is left';
    END IF;
END
$proof$;
