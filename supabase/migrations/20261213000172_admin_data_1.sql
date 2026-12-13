-- =====================================================================================================================
-- 172 ADMIN-DATA-1 (#138; owner "go" 2026-12-13, release train: after ADMIN-SEC-1's 171). Rollback:
-- docs/database/rollback/172_rollback.sql. Release: backup (--resilient, verified) + TLS → CI-DB-WAIT → dry-run → apply
-- (scripts/db/apply-migration.cjs) → verify → ledger → ADMIN-DATA-1-LIVE + test_exam_categories locally, one at a time.
-- No BEGIN / COMMIT (the runner, scripts/db/apply-migration.cjs, owns the transaction). Idempotent: a second run is a
-- no-op (IF NOT EXISTS / CREATE OR REPLACE / guarded constraint adds).
--
-- Part A  CATEGORY-DELETE: public.fn_category_delete(p_id, p_confirm_slug, p_actor_id, p_actor_email)
--   - INVOKER like fn_category_save / _icon_set / _icon_remove; EXECUTE service_role only (the admin-only server action
--     calls it after guardAdminAction() WITHOUT allowStaff). SECURITY DEFINER count unchanged (no allow-list change).
--   - ONE transaction: lock the category row (FOR UPDATE), refuse internal, refuse a stale / wrong confirm, count every
--     row that references the category through ANY foreign key (found in pg_constraint at call time, so a future table
--     with a category FK is covered without editing this function), refuse if any > 0, delete, write the audit row.
--   - Race: an exam insert / move into this category takes FOR KEY SHARE on the category row, which conflicts with our
--     FOR UPDATE — it waits, and after our delete its FK check fails. exams.category_id stays ON DELETE RESTRICT as the
--     last line.
--   - Returns the old icon_path so the server deletes the icon files only AFTER the row is gone (the logo pattern).
--
-- Part B  Recruitment-cycle fields on public.exam_cycles (all NULL-able; existing 19 rows stay NULL, so every CHECK holds):
--   admit_card_date date, result_date date, official_notice_url text, total_vacancies integer ("Number of posts").
--   total_vacancies: the student cycle snapshot already reads targetCycle.total_vacancies (always null today, the column
--   never existed) — this name lights it up without a second mapping.
--   CHECKs (owner answers 2026-12-13): posts >= 0; result >= exam end; admit card <= exam start; notice link https.
--   Cycle writes stay admin + staff (server actions), now audited EXAM_CYCLE_CREATE / EXAM_CYCLE_UPDATE by the app.
--   DB CHECKs are the backstop; the server action is the first check (https + lib/content/safe-url.ts isSafeUrl).
--   RLS: unchanged. "Public read exam_cycles" (SELECT, status <> 'archived') and the table-level SELECT grants cover the
--   new columns; the data is public exam information (no personal data). Writes stay service_role (server actions).
-- =====================================================================================================================

DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261213000171_knowledge_approve_from_state.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'ADMIN_DATA_1_PREFLIGHT: 171 is not applied';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.exam_categories WHERE slug = 'internal' AND is_internal) THEN
        RAISE EXCEPTION 'ADMIN_DATA_1_PREFLIGHT: the internal category is missing';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------------------------------------- Part A: delete
CREATE OR REPLACE FUNCTION public.fn_category_delete(p_id uuid, p_confirm_slug text, p_actor_id uuid, p_actor_email text)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_old  public.exam_categories%ROWTYPE;
    v_fk   record;
    v_n    bigint;
    v_refs jsonb := '{}'::jsonb;
BEGIN
    IF p_actor_email IS NULL OR btrim(p_actor_email) = '' THEN RAISE EXCEPTION 'EXAM_CATEGORY: an actor is required' USING ERRCODE = '22023'; END IF;
    SELECT * INTO v_old FROM public.exam_categories WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EXAM_CATEGORY: category not found' USING ERRCODE = 'P0002'; END IF;
    IF v_old.is_internal THEN RAISE EXCEPTION 'EXAM_CATEGORY: the internal category cannot be deleted' USING ERRCODE = '42501'; END IF;
    IF p_confirm_slug IS DISTINCT FROM v_old.slug THEN
        RAISE EXCEPTION 'EXAM_CATEGORY: the confirmation does not match this category' USING ERRCODE = '22023';
    END IF;
    -- every single-column FK that points at exam_categories(id), in any schema
    FOR v_fk IN
        SELECT c.conrelid::regclass AS tbl, a.attname AS col
          FROM pg_constraint c
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
         WHERE c.contype = 'f' AND c.confrelid = 'public.exam_categories'::regclass
    LOOP
        EXECUTE format('SELECT count(*) FROM %s WHERE %I = $1', v_fk.tbl, v_fk.col) INTO v_n USING p_id;
        IF v_n > 0 THEN v_refs := v_refs || jsonb_build_object(v_fk.tbl::text || '.' || v_fk.col, v_n); END IF;
    END LOOP;
    IF v_refs <> '{}'::jsonb THEN
        RAISE EXCEPTION 'EXAM_CATEGORY: this category is still used (%); move them first', v_refs::text USING ERRCODE = 'P0001';
    END IF;
    DELETE FROM public.exam_categories WHERE id = p_id;
    INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value)
    VALUES (p_actor_id, p_actor_email, 'EXAM_CATEGORY_DELETE', 'exam_category', p_id,
            jsonb_build_object('slug', v_old.slug, 'name', v_old.name, 'short_desc', v_old.short_desc, 'display_order', v_old.display_order,
                               'is_active', v_old.is_active, 'icon_key', v_old.icon_key, 'icon_path', v_old.icon_path, 'icon_alt', v_old.icon_alt),
            NULL);
    RETURN jsonb_build_object('id', p_id, 'slug', v_old.slug, 'old_icon_path', v_old.icon_path);
END
$fn$;
REVOKE ALL ON FUNCTION public.fn_category_delete(uuid, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_category_delete(uuid, text, uuid, text) TO service_role;
COMMENT ON FUNCTION public.fn_category_delete(uuid, text, uuid, text) IS
    'ADMIN-DATA-1: delete an exam category only when nothing references it (any FK), never the internal one; audited EXAM_CATEGORY_DELETE. service_role only.';

-- ------------------------------------------------------------------------------------------------- Part B: cycle fields
ALTER TABLE public.exam_cycles ADD COLUMN IF NOT EXISTS admit_card_date     date;
ALTER TABLE public.exam_cycles ADD COLUMN IF NOT EXISTS result_date         date;
ALTER TABLE public.exam_cycles ADD COLUMN IF NOT EXISTS official_notice_url text;
ALTER TABLE public.exam_cycles ADD COLUMN IF NOT EXISTS total_vacancies     integer;

DO $cons$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.exam_cycles'::regclass AND conname = 'exam_cycles_total_vacancies_nonneg') THEN
        ALTER TABLE public.exam_cycles ADD CONSTRAINT exam_cycles_total_vacancies_nonneg CHECK (total_vacancies IS NULL OR total_vacancies >= 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.exam_cycles'::regclass AND conname = 'exam_cycles_result_after_exam') THEN
        ALTER TABLE public.exam_cycles ADD CONSTRAINT exam_cycles_result_after_exam
            CHECK (result_date IS NULL OR exam_window_end IS NULL OR result_date >= exam_window_end);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.exam_cycles'::regclass AND conname = 'exam_cycles_admit_card_before_exam') THEN
        ALTER TABLE public.exam_cycles ADD CONSTRAINT exam_cycles_admit_card_before_exam
            CHECK (admit_card_date IS NULL OR exam_window_start IS NULL OR admit_card_date <= exam_window_start);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.exam_cycles'::regclass AND conname = 'exam_cycles_notice_url_https') THEN
        -- https only, a host, no whitespace / control characters, bounded length (the app also runs isSafeUrl)
        ALTER TABLE public.exam_cycles ADD CONSTRAINT exam_cycles_notice_url_https
            CHECK (official_notice_url IS NULL OR (official_notice_url ~ '^https://[^/\s?#\\@]+([/?#][^\s\\]*)?$'
                                                   AND official_notice_url !~ '[[:cntrl:]]'
                                                   AND char_length(official_notice_url) <= 2048));
    END IF;
END
$cons$;
-- Part C  audited cycle save (owner answer 2: cycles stay admin + staff; add the audit row: who, what changed).
--   fn_exam_cycle_save(p_id, p_exam_id, p_values jsonb, actor): ONE transaction = the insert / update + the audit row
--   EXAM_CYCLE_CREATE / EXAM_CYCLE_UPDATE (old_value / new_value = ONLY the changed columns). PARTIAL: on update a column
--   is written only when its key is in p_values (a form that does not send a field never blanks it — every cycle field,
--   old and new). Unknown keys are refused. INVOKER, EXECUTE service_role only (SECURITY DEFINER count unchanged).
CREATE OR REPLACE FUNCTION public.fn_exam_cycle_save(p_id uuid, p_exam_id uuid, p_values jsonb, p_actor_id uuid, p_actor_email text)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_keys constant text[] := ARRAY['cycle_year', 'status', 'notification_date', 'application_start_date', 'application_end_date',
                                    'exam_window_start', 'exam_window_end', 'admit_card_date', 'result_date', 'official_notice_url', 'total_vacancies'];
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
                                        exam_window_start, exam_window_end, admit_card_date, result_date, official_notice_url, total_vacancies)
        VALUES (p_exam_id, (p_values->>'cycle_year')::integer, coalesce(p_values->>'status', 'upcoming'),
                (p_values->>'notification_date')::date, (p_values->>'application_start_date')::date, (p_values->>'application_end_date')::date,
                (p_values->>'exam_window_start')::date, (p_values->>'exam_window_end')::date, (p_values->>'admit_card_date')::date,
                (p_values->>'result_date')::date, p_values->>'official_notice_url', (p_values->>'total_vacancies')::integer)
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
        total_vacancies        = CASE WHEN p_values ? 'total_vacancies' THEN (p_values->>'total_vacancies')::integer ELSE total_vacancies END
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
COMMENT ON FUNCTION public.fn_exam_cycle_save(uuid, uuid, jsonb, uuid, text) IS
    'ADMIN-DATA-1: create / partially update a recruitment cycle + its EXAM_CYCLE_CREATE / _UPDATE audit row (changed columns only), one transaction. service_role only.';

COMMENT ON COLUMN public.exam_cycles.admit_card_date IS 'ADMIN-DATA-1: admit card release date (India day); not after exam_window_start when both are set.';
COMMENT ON COLUMN public.exam_cycles.result_date IS 'ADMIN-DATA-1: result date (India day); not before exam_window_end when both are set.';
COMMENT ON COLUMN public.exam_cycles.official_notice_url IS 'ADMIN-DATA-1: the official notice link; https only (app: https + isSafeUrl).';
COMMENT ON COLUMN public.exam_cycles.total_vacancies IS 'ADMIN-DATA-1: number of posts (vacancies) in this cycle; >= 0. Shown as "Number of posts".';

-- ------------------------------------------------------------------------------------------------- proof
DO $proof$
BEGIN
    IF (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'exam_cycles'
           AND column_name IN ('admit_card_date', 'result_date', 'official_notice_url', 'total_vacancies')) <> 4
       OR (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.exam_cycles'::regclass
              AND conname IN ('exam_cycles_total_vacancies_nonneg', 'exam_cycles_result_after_exam',
                              'exam_cycles_admit_card_before_exam', 'exam_cycles_notice_url_https')) <> 4
       OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_category_delete' AND NOT prosecdef)
       OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_exam_cycle_save' AND NOT prosecdef)
       OR has_function_privilege('anon', 'public.fn_exam_cycle_save(uuid, uuid, jsonb, uuid, text)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_exam_cycle_save(uuid, uuid, jsonb, uuid, text)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.fn_category_delete(uuid, text, uuid, text)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_category_delete(uuid, text, uuid, text)', 'EXECUTE')
       OR EXISTS (SELECT 1 FROM public.exam_cycles WHERE admit_card_date IS NOT NULL OR result_date IS NOT NULL
                     OR official_notice_url IS NOT NULL OR total_vacancies IS NOT NULL) THEN
        RAISE EXCEPTION 'ADMIN_DATA_1_PROOF: columns / constraints / function do not behave';
    END IF;
END
$proof$;
