-- =====================================================================================================================
-- 187 ONBOARD-FIX-1 Part B — profile data (owner 25 + 26 Dec 2026; docs/ops/ONBOARD_FIX_1_STEP0.md §5; legal wording
-- docs/legal/ONBOARD_FIX_1_PART_B_LEGAL_DRAFT.md).
--   1. Phone: user_profiles.phone (existing column, text) gets a CHECK: NULL or an Indian mobile '+91' + 10 digits
--      starting 6–9. Own row only (the existing own-row RLS policies and column grants, unchanged); never read by any
--      function, view, policy or public profile (gate ONBOARD-FIX-1-B-LIVE B-2 searches every function body and view).
--      Not verified: there is no verification column until a WhatsApp / reminders lane adds one with its own opt-in.
--   2. Study time: user_onboarding.daily_minutes 10–600 in 5-minute steps (was 15 / 30 / 60 / 90 / 120; every saved
--      value stays valid). fn_save_study_plan (same signature, grants, SECURITY DEFINER, search_path '') accepts the same
--      range; nothing else in its body changes.
--   3. Qualification: 'postgraduate' is allowed next to '10th', '12th', 'graduate' — in the CHECK and in
--      fn_save_onboarding (177's body verbatim, same signature / grants / SECURITY DEFINER / search_path ''; ONLY its
--      qualification list changes), so the onboarding setup and Settings offer the same four answers.
--   No new function, table, grant or policy. SECDEF count unchanged. No row is changed.
-- ROLLBACK: docs/database/rollback/187_rollback.sql
-- No BEGIN / COMMIT (the runner owns the transaction). Apply ONLY per docs/database/MIGRATION_RUNBOOK.md after the
-- owner's "go DB".
-- =====================================================================================================================
DO $pre$
DECLARE
    v_bad integer;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conrelid = 'public.user_profiles'::regclass AND conname = 'user_profiles_qualification_check') THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_187_PRE: user_profiles_qualification_check not found';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conrelid = 'public.user_onboarding'::regclass AND conname = 'user_onboarding_daily_minutes_check') THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_187_PRE: user_onboarding_daily_minutes_check not found';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_constraint
                WHERE conrelid = 'public.user_profiles'::regclass AND conname = 'user_profiles_phone_check') THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_187_PRE: user_profiles_phone_check already exists';
    END IF;
    IF to_regprocedure('public.fn_save_onboarding(text, text[], uuid[], text, text)') IS NULL THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_187_PRE: fn_save_onboarding(text, text[], uuid[], text, text) not found (177)';
    END IF;
    IF to_regprocedure('public.fn_save_study_plan(integer, jsonb)') IS NULL THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_187_PRE: fn_save_study_plan(integer, jsonb) not found (183)';
    END IF;
    -- the app saves the phone through the student's own-row update: the column grant must already be there
    IF NOT has_column_privilege('authenticated', 'public.user_profiles', 'phone', 'UPDATE') THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_187_PRE: authenticated has no UPDATE on user_profiles.phone';
    END IF;
    -- no saved phone may break the new CHECK (counts only; no value is printed)
    SELECT count(*) INTO v_bad FROM public.user_profiles WHERE phone IS NOT NULL AND phone !~ '^\+91[6-9][0-9]{9}$';
    IF v_bad > 0 THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_187_PRE: % saved phone value(s) do not match +91XXXXXXXXXX', v_bad;
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1. phone
ALTER TABLE public.user_profiles
    ADD CONSTRAINT user_profiles_phone_check CHECK (phone IS NULL OR phone ~ '^\+91[6-9][0-9]{9}$');

-- ------------------------------------------------------------------ 3. qualification
ALTER TABLE public.user_profiles DROP CONSTRAINT user_profiles_qualification_check;
ALTER TABLE public.user_profiles
    ADD CONSTRAINT user_profiles_qualification_check
    CHECK (qualification IS NULL OR qualification IN ('10th', '12th', 'graduate', 'postgraduate'));

-- ------------------------------------------------------------------ 2. study time
ALTER TABLE public.user_onboarding DROP CONSTRAINT user_onboarding_daily_minutes_check;
ALTER TABLE public.user_onboarding
    ADD CONSTRAINT user_onboarding_daily_minutes_check
    CHECK (daily_minutes IS NULL OR (daily_minutes BETWEEN 10 AND 600 AND daily_minutes % 5 = 0));

-- 183's function; ONLY the minutes rule changes (30 / 60 / 90 / 120 → 10–600 in 5-minute steps)
CREATE OR REPLACE FUNCTION public.fn_save_study_plan(
    p_daily_minutes  integer DEFAULT NULL,
    p_own_exam_dates jsonb   DEFAULT '{}'::jsonb
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_today   date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
    v_picks   text[];
    v_key     text;
    v_val     jsonb;
    v_date    date;
    v_clean   jsonb := '{}'::jsonb;
BEGIN
    IF v_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'AUTH_REQUIRED');
    END IF;
    IF p_daily_minutes IS NOT NULL AND (p_daily_minutes < 10 OR p_daily_minutes > 600 OR p_daily_minutes % 5 <> 0) THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'daily_minutes');
    END IF;
    IF p_own_exam_dates IS NULL OR jsonb_typeof(p_own_exam_dates) <> 'object'
       OR (SELECT count(*) FROM jsonb_object_keys(p_own_exam_dates)) > 3 THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'own_exam_dates');
    END IF;

    SELECT o.exam_slugs INTO v_picks FROM public.user_onboarding o WHERE o.user_id = v_user_id;
    v_picks := coalesce(v_picks, '{}'::text[]);

    FOR v_key, v_val IN SELECT e.key, e.value FROM jsonb_each(p_own_exam_dates) AS e LOOP
        IF NOT (v_key = ANY (v_picks)) THEN
            RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'own_exam_dates', 'reason', 'NOT_PICKED');
        END IF;
        IF jsonb_typeof(v_val) <> 'string' OR (v_val #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
            RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'own_exam_dates', 'reason', 'NOT_A_DATE');
        END IF;
        BEGIN
            v_date := to_date(v_val #>> '{}', 'YYYY-MM-DD');
        EXCEPTION WHEN others THEN
            RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'own_exam_dates', 'reason', 'NOT_A_DATE');
        END;
        -- to_date is lenient (2027-02-30 → 2 Mar): only a date that prints back unchanged is a real date
        IF to_char(v_date, 'YYYY-MM-DD') <> (v_val #>> '{}') THEN
            RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'own_exam_dates', 'reason', 'NOT_A_DATE');
        END IF;
        IF v_date < v_today OR v_date > (v_today + interval '3 years')::date THEN
            RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'own_exam_dates', 'reason', 'OUT_OF_RANGE');
        END IF;
        v_clean := v_clean || jsonb_build_object(v_key, to_char(v_date, 'YYYY-MM-DD'));
    END LOOP;

    INSERT INTO public.user_onboarding (user_id, daily_minutes, own_exam_dates, updated_at)
    VALUES (v_user_id, p_daily_minutes, v_clean, now())
    ON CONFLICT (user_id) DO UPDATE
       SET daily_minutes = coalesce(EXCLUDED.daily_minutes, public.user_onboarding.daily_minutes),
           own_exam_dates = EXCLUDED.own_exam_dates,
           updated_at = now();

    RETURN jsonb_build_object('success', true, 'code', 'SAVED');
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_save_study_plan(integer, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_save_study_plan(integer, jsonb) TO authenticated;

-- 177's function; ONLY the qualification list changes ('postgraduate' added)
CREATE OR REPLACE FUNCTION public.fn_save_onboarding(
    p_language        text,
    p_exam_slugs      text[] DEFAULT NULL,
    p_remove_exam_ids uuid[] DEFAULT NULL,
    p_qualification   text   DEFAULT NULL,
    p_home_state      text   DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_slugs   text[] := '{}'::text[];
    v_slug    text;
    v_exam    uuid;
    v_cycle   uuid;
    v_rank    integer := 0;
    v_live    uuid[] := '{}'::uuid[];
    v_remove  uuid[] := '{}'::uuid[];
    v_removed uuid[] := '{}'::uuid[];
BEGIN
    IF v_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'AUTH_REQUIRED');
    END IF;
    -- D1: English or Hindi, required (Hinglish is no longer offered)
    IF p_language IS NULL OR p_language NOT IN ('en', 'hi') THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'language');
    END IF;
    IF p_qualification IS NOT NULL AND p_qualification NOT IN ('10th', '12th', 'graduate', 'postgraduate') THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'qualification');
    END IF;
    IF p_home_state IS NOT NULL AND p_home_state NOT IN (
        'AN', 'AP', 'AR', 'AS', 'BR', 'CG', 'CH', 'DH', 'DL', 'GA', 'GJ', 'HP', 'HR', 'JH', 'JK', 'KA', 'KL', 'LA', 'LD',
        'MH', 'ML', 'MN', 'MP', 'MZ', 'NL', 'OD', 'PB', 'PY', 'RJ', 'SK', 'TN', 'TR', 'TS', 'UK', 'UP', 'WB') THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'home_state');
    END IF;

    -- the picks: distinct, first-seen order, NULLs dropped, ≤ 3, slug-shaped (live or coming soon; [1] = main)
    IF p_exam_slugs IS NOT NULL THEN
        SELECT coalesce(array_agg(d.s ORDER BY d.first_ord), '{}'::text[]) INTO v_slugs
          FROM (SELECT u.s, min(u.ord) AS first_ord
                  FROM unnest(p_exam_slugs) WITH ORDINALITY AS u(s, ord)
                 WHERE u.s IS NOT NULL
                 GROUP BY u.s) d;
        IF cardinality(v_slugs) > 3
           OR EXISTS (SELECT 1 FROM unnest(v_slugs) AS x(s) WHERE x.s !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR char_length(x.s) > 60) THEN
            RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'exam_slugs');
        END IF;
    END IF;
    -- the live picks (an active exam WITH a cycle — no cycle is ever created here)
    SELECT coalesce(array_agg(e.id), '{}'::uuid[]) INTO v_live
      FROM public.exams e
     WHERE e.slug = ANY (v_slugs) AND e.is_active AND EXISTS (SELECT 1 FROM public.exam_cycles c WHERE c.exam_id = e.id);

    -- explicit unticks only (F0-a): distinct, at most 10, never also picked
    IF p_remove_exam_ids IS NOT NULL THEN
        SELECT coalesce(array_agg(DISTINCT r.id), '{}'::uuid[]) INTO v_remove
          FROM unnest(p_remove_exam_ids) AS r(id) WHERE r.id IS NOT NULL;
        IF cardinality(v_remove) > 10 OR v_remove && v_live THEN
            RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'remove_exam_ids');
        END IF;
    END IF;

    -- ---- writes (own rows only)
    UPDATE public.user_profiles
       SET language_preference = p_language,
           qualification = coalesce(p_qualification, qualification),
           home_state = coalesce(p_home_state, home_state),
           updated_at = now()
     WHERE id = v_user_id;

    -- NON-DESTRUCTIVE: only the caller's own ACTIVE goals the user explicitly unticked are deactivated; nothing else
    IF cardinality(v_remove) > 0 THEN
        WITH d AS (
            UPDATE public.user_exam_goals SET is_active = false, updated_at = now()
             WHERE user_id = v_user_id AND is_active AND exam_id = ANY (v_remove)
         RETURNING exam_id
        )
        SELECT coalesce(array_agg(DISTINCT d.exam_id), '{}'::uuid[]) INTO v_removed FROM d;
    END IF;

    -- live picks: upsert / activate in pick order (idempotent: the same input gives the same rows)
    FOREACH v_slug IN ARRAY v_slugs LOOP
        v_rank := v_rank + 1;
        SELECT e.id INTO v_exam FROM public.exams e WHERE e.slug = v_slug AND e.id = ANY (v_live);
        CONTINUE WHEN v_exam IS NULL;
        SELECT c.id INTO v_cycle FROM public.exam_cycles c
         WHERE c.exam_id = v_exam
         ORDER BY (c.status = 'active') DESC, c.cycle_year DESC, c.created_at DESC
         LIMIT 1;
        INSERT INTO public.user_exam_goals (user_id, exam_id, exam_cycle_id, priority_rank, daily_study_minutes, is_active)
        VALUES (v_user_id, v_exam, v_cycle, v_rank, 120, true)
        ON CONFLICT (user_id, exam_id, exam_cycle_id) DO UPDATE
           SET is_active = true, priority_rank = EXCLUDED.priority_rank, updated_at = now();
    END LOOP;

    INSERT INTO public.user_onboarding (user_id, exam_slugs, completed_at, updated_at)
    VALUES (v_user_id, v_slugs, now(), now())
    ON CONFLICT (user_id) DO UPDATE
       SET exam_slugs = EXCLUDED.exam_slugs, completed_at = now(), updated_at = now();

    RETURN jsonb_build_object('success', true, 'code', 'SAVED', 'removed', to_jsonb(v_removed),
                              'main_exam_slug', CASE WHEN cardinality(v_slugs) > 0 THEN v_slugs[1] END);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_save_onboarding(text, text[], uuid[], text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_save_onboarding(text, text[], uuid[], text, text) TO authenticated;

-- ------------------------------------------------------------------ check (any failure rolls the migration back)
DO $post$
DECLARE
    v_fn oid := to_regprocedure('public.fn_save_study_plan(integer, jsonb)');
    v_ob oid := to_regprocedure('public.fn_save_onboarding(text, text[], uuid[], text, text)');
BEGIN
    IF NOT (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""'] FROM pg_proc p WHERE p.oid = v_ob) THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_187_POST: fn_save_onboarding lost SECURITY DEFINER or search_path';
    END IF;
    IF NOT has_function_privilege('authenticated', v_ob, 'EXECUTE')
       OR has_function_privilege('anon', v_ob, 'EXECUTE')
       OR has_function_privilege('service_role', v_ob, 'EXECUTE') THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_187_POST: fn_save_onboarding grants changed';
    END IF;
    IF NOT (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""'] FROM pg_proc p WHERE p.oid = v_fn) THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_187_POST: fn_save_study_plan lost SECURITY DEFINER or search_path';
    END IF;
    IF NOT has_function_privilege('authenticated', v_fn, 'EXECUTE')
       OR has_function_privilege('anon', v_fn, 'EXECUTE') THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_187_POST: fn_save_study_plan grants changed';
    END IF;
    IF has_column_privilege('anon', 'public.user_profiles', 'phone', 'SELECT') THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_187_POST: anon can read user_profiles.phone';
    END IF;
END
$post$;
