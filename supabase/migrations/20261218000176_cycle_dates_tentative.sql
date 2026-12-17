-- =====================================================================================================================
-- 176 CYCLE-AI-PREFILL (owner, 2026-12-18: "build tentative, minimal"). Rollback: docs/database/rollback/176_rollback.sql.
-- Release: backup (--resilient, verified) + TLS → CI-DB-WAIT → dry-run → apply (scripts/db/apply-migration.cjs) → verify →
-- ledger → ADMIN-DATA-1-LIVE + CYCLE-AI-PREFILL-LIVE locally, one at a time. No BEGIN / COMMIT (the runner owns the
-- transaction). Idempotent: a second run is a no-op (IF NOT EXISTS / CREATE OR REPLACE).
--
--   exam_cycles.dates_tentative boolean NOT NULL DEFAULT false — "the dates of this cycle are tentative" (one flag per
--   cycle). Existing rows get false and nothing else changes. The student exam page shows a small "Tentative dates" label
--   on the cycle when it is true. RLS unchanged: "Public read exam_cycles" and the table SELECT grants cover the column
--   (public exam information, no personal data). Writes stay service_role (the admin + staff server actions).
--
--   fn_exam_cycle_save: the ONLY change is the new key — in v_keys, in the INSERT (absent → false) and in the partial
--   UPDATE (written only when sent). Everything else is migration 172's body byte for byte (gate CYCLE-AI-PREFILL M-2
--   diffs the two). INVOKER, EXECUTE service_role only (SECURITY DEFINER count unchanged).
-- =====================================================================================================================

DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261218000175_duplicate_option_set.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'CYCLE_TENTATIVE_PREFLIGHT: 175 is not applied';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_exam_cycle_save') THEN
        RAISE EXCEPTION 'CYCLE_TENTATIVE_PREFLIGHT: fn_exam_cycle_save (172) is missing';
    END IF;
END
$pre$;

ALTER TABLE public.exam_cycles ADD COLUMN IF NOT EXISTS dates_tentative boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.fn_exam_cycle_save(p_id uuid, p_exam_id uuid, p_values jsonb, p_actor_id uuid, p_actor_email text)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_keys constant text[] := ARRAY['cycle_year', 'status', 'notification_date', 'application_start_date', 'application_end_date',
                                    'exam_window_start', 'exam_window_end', 'admit_card_date', 'result_date', 'official_notice_url', 'total_vacancies',
                                    'dates_tentative'];
    v_bad  text;
    v_old  public.exam_cycles%ROWTYPE;
    v_row  public.exam_cycles%ROWTYPE;
    v_from jsonb;
    v_to   jsonb;
BEGIN
    IF p_actor_email IS NULL OR btrim(p_actor_email) = '' THEN RAISE EXCEPTION 'EXAM_CYCLE: an actor is required' USING ERRCODE = '22023'; END IF;
    IF p_values IS NULL OR jsonb_typeof(p_values) <> 'object' THEN RAISE EXCEPTION 'EXAM_CYCLE: values must be an object' USING ERRCODE = '22023'; END IF;
    SELECT k INTO v_bad FROM jsonb_object_keys(p_values) k WHERE k <> ALL (v_keys) LIMIT 1;
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'EXAM_CYCLE: unknown field %', v_bad USING ERRCODE = '22023'; END IF;

    IF p_id IS NULL THEN
        IF p_exam_id IS NULL OR NOT (p_values ? 'cycle_year') THEN RAISE EXCEPTION 'EXAM_CYCLE: exam and year are required' USING ERRCODE = '22023'; END IF;
        INSERT INTO public.exam_cycles (exam_id, cycle_year, status, notification_date, application_start_date, application_end_date,
                                        exam_window_start, exam_window_end, admit_card_date, result_date, official_notice_url, total_vacancies,
                                        dates_tentative)
        VALUES (p_exam_id, (p_values->>'cycle_year')::integer, coalesce(p_values->>'status', 'upcoming'),
                (p_values->>'notification_date')::date, (p_values->>'application_start_date')::date, (p_values->>'application_end_date')::date,
                (p_values->>'exam_window_start')::date, (p_values->>'exam_window_end')::date, (p_values->>'admit_card_date')::date,
                (p_values->>'result_date')::date, p_values->>'official_notice_url', (p_values->>'total_vacancies')::integer,
                coalesce((p_values->>'dates_tentative')::boolean, false))
        RETURNING * INTO v_row;
        v_from := NULL;
        SELECT jsonb_object_agg(key, value) INTO v_to FROM jsonb_each(to_jsonb(v_row)) WHERE key = ANY (v_keys) AND value <> 'null'::jsonb;
        INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value)
        VALUES (p_actor_id, p_actor_email, 'EXAM_CYCLE_CREATE', 'exam_cycle', v_row.id, NULL,
                coalesce(v_to, '{}'::jsonb) || jsonb_build_object('exam_id', v_row.exam_id));
        RETURN jsonb_build_object('id', v_row.id, 'changed', true);
    END IF;

    SELECT * INTO v_old FROM public.exam_cycles WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EXAM_CYCLE: cycle not found' USING ERRCODE = 'P0002'; END IF;
    UPDATE public.exam_cycles SET
        cycle_year             = CASE WHEN p_values ? 'cycle_year' THEN (p_values->>'cycle_year')::integer ELSE cycle_year END,
        status                 = CASE WHEN p_values ? 'status' THEN p_values->>'status' ELSE status END,
        notification_date      = CASE WHEN p_values ? 'notification_date' THEN (p_values->>'notification_date')::date ELSE notification_date END,
        application_start_date = CASE WHEN p_values ? 'application_start_date' THEN (p_values->>'application_start_date')::date ELSE application_start_date END,
        application_end_date   = CASE WHEN p_values ? 'application_end_date' THEN (p_values->>'application_end_date')::date ELSE application_end_date END,
        exam_window_start      = CASE WHEN p_values ? 'exam_window_start' THEN (p_values->>'exam_window_start')::date ELSE exam_window_start END,
        exam_window_end        = CASE WHEN p_values ? 'exam_window_end' THEN (p_values->>'exam_window_end')::date ELSE exam_window_end END,
        admit_card_date        = CASE WHEN p_values ? 'admit_card_date' THEN (p_values->>'admit_card_date')::date ELSE admit_card_date END,
        result_date            = CASE WHEN p_values ? 'result_date' THEN (p_values->>'result_date')::date ELSE result_date END,
        official_notice_url    = CASE WHEN p_values ? 'official_notice_url' THEN p_values->>'official_notice_url' ELSE official_notice_url END,
        total_vacancies        = CASE WHEN p_values ? 'total_vacancies' THEN (p_values->>'total_vacancies')::integer ELSE total_vacancies END,
        dates_tentative        = CASE WHEN p_values ? 'dates_tentative' THEN (p_values->>'dates_tentative')::boolean ELSE dates_tentative END
     WHERE id = p_id
     RETURNING * INTO v_row;
    -- only the columns that really changed
    SELECT jsonb_object_agg(n.key, o.value), jsonb_object_agg(n.key, n.value) INTO v_from, v_to
      FROM jsonb_each(to_jsonb(v_row)) n JOIN jsonb_each(to_jsonb(v_old)) o ON o.key = n.key
     WHERE n.key = ANY (v_keys) AND n.value IS DISTINCT FROM o.value;
    IF v_to IS NULL THEN RETURN jsonb_build_object('id', p_id, 'changed', false); END IF;
    UPDATE public.exam_cycles SET updated_at = now() WHERE id = p_id;
    INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value)
    VALUES (p_actor_id, p_actor_email, 'EXAM_CYCLE_UPDATE', 'exam_cycle', p_id, v_from, v_to);
    RETURN jsonb_build_object('id', p_id, 'changed', true);
END
$fn$;
REVOKE ALL ON FUNCTION public.fn_exam_cycle_save(uuid, uuid, jsonb, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_exam_cycle_save(uuid, uuid, jsonb, uuid, text) TO service_role;
COMMENT ON COLUMN public.exam_cycles.dates_tentative IS 'CYCLE-AI-PREFILL (176): the dates of this cycle are tentative (official calendar / expected); the student exam page shows "Tentative dates".';

-- ------------------------------------------------------------------------------------------------- proof
DO $proof$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'exam_cycles'
                      AND column_name = 'dates_tentative' AND data_type = 'boolean' AND is_nullable = 'NO' AND column_default = 'false')
       OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_exam_cycle_save' AND NOT prosecdef)
       OR position('dates_tentative' IN pg_get_functiondef('public.fn_exam_cycle_save(uuid, uuid, jsonb, uuid, text)'::regprocedure)) = 0
       OR has_function_privilege('anon', 'public.fn_exam_cycle_save(uuid, uuid, jsonb, uuid, text)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_exam_cycle_save(uuid, uuid, jsonb, uuid, text)', 'EXECUTE') THEN
        RAISE EXCEPTION 'CYCLE_TENTATIVE_PROOF: column / function do not behave';
    END IF;
END
$proof$;
