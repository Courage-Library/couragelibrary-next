-- =====================================================================================================================
-- 183 ONBOARD-1 Phase C — profile settings (decisions #119 / #120 / #131; mockup approved 21 Dec 2026; owner answers and
-- security changes approved 21 Dec 2026, exactly as listed below).
--   1. Study time (#119): user_onboarding.daily_minutes may also be 120 (the CHECK becomes 15 / 30 / 60 / 90 / 120).
--      Screens offer 30 / 60 / 90 / 120; an old 15 stays until the student changes it. No row is changed.
--   2. Own exam dates: user_onboarding.own_exam_dates jsonb {exam slug: 'YYYY-MM-DD'}, at most 3 keys, default {}.
--      Used ONLY when the exam's cycle has no date; the official date (tentative included) always wins when read — the
--      own date is never overwritten or deleted by this migration or by a cycle change.
--   3. fn_save_study_plan(p_daily_minutes, p_own_exam_dates) — SECURITY DEFINER (+1, owner-approved), authenticated
--      only, identity = auth.uid() only, own row only. Refuses: minutes outside 30 / 60 / 90 / 120 (NULL = unchanged),
--      a non-object, > 3 keys, a key that is not one of the caller's picked exams (user_onboarding.exam_slugs), a value
--      that is not a real date, a date before today or after today + 3 years (today = India time).
--   4. Courage animal (#131): user_profiles.avatar_choice — one of the 10 student animals or 'initials'; NULL = default
--      (the animal in the username, else initials). The tiger stays Veer's and is never allowed.
--   5. Grants (owner-approved): column UPDATE on user_profiles (qualification, home_state, avatar_choice) for
--      authenticated; the existing own-row RLS policy ("Users can update own profile") still limits it to the own row;
--      the 177 CHECKs still limit the values. This makes "Clear these answers" possible.
--   6. fn_get_my_onboarding (INVOKER, unchanged grants) also returns own_exam_dates and avatar_choice.
-- SECURITY DEFINER: +1 (allow-list entry with pending_migration). Rollback: docs/database/rollback/183_rollback.sql.
-- No BEGIN / COMMIT (the runner owns the transaction). Apply ONLY per docs/database/MIGRATION_RUNBOOK.md after the
-- LOCAL_PG_TEST cycle and the owner's "go DB".
-- =====================================================================================================================
DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'user_onboarding' AND column_name = 'exam_slugs') THEN
        RAISE EXCEPTION 'ONBOARD_1_C_PRE: 177 is not applied (user_onboarding.exam_slugs missing)';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conrelid = 'public.user_onboarding'::regclass AND conname = 'user_onboarding_daily_minutes_check') THEN
        RAISE EXCEPTION 'ONBOARD_1_C_PRE: user_onboarding_daily_minutes_check not found';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1 + 2. study time and own exam dates
ALTER TABLE public.user_onboarding DROP CONSTRAINT user_onboarding_daily_minutes_check;
ALTER TABLE public.user_onboarding
    ADD CONSTRAINT user_onboarding_daily_minutes_check CHECK (daily_minutes IN (15, 30, 60, 90, 120));
ALTER TABLE public.user_onboarding
    ADD COLUMN own_exam_dates jsonb NOT NULL DEFAULT '{}'::jsonb
        CONSTRAINT user_onboarding_own_exam_dates_check
        CHECK (jsonb_typeof(own_exam_dates) = 'object'
               AND jsonb_array_length(jsonb_path_query_array(own_exam_dates, '$.keyvalue()')) <= 3);

-- ------------------------------------------------------------------ 4. Courage animal
ALTER TABLE public.user_profiles
    ADD COLUMN avatar_choice text
        CONSTRAINT user_profiles_avatar_choice_check
        CHECK (avatar_choice IS NULL OR avatar_choice IN
               ('lion', 'eagle', 'elephant', 'owl', 'peacock', 'horse', 'rhino', 'dolphin', 'fox', 'butterfly', 'initials'));

-- ------------------------------------------------------------------ 5. the three student-editable profile columns
GRANT UPDATE (qualification, home_state, avatar_choice) ON public.user_profiles TO authenticated;

-- ------------------------------------------------------------------ 3. the study plan save
CREATE FUNCTION public.fn_save_study_plan(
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
    IF p_daily_minutes IS NOT NULL AND p_daily_minutes NOT IN (30, 60, 90, 120) THEN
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

-- ------------------------------------------------------------------ 6. the read model
CREATE OR REPLACE FUNCTION public.fn_get_my_onboarding()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SECURITY INVOKER
 SET search_path TO ''
AS $function$
    SELECT jsonb_build_object(
        'completed_at', o.completed_at,
        'skipped_at', o.skipped_at,
        'exam_date', o.exam_date,
        'attempt_band', o.attempt_band,
        'daily_minutes', o.daily_minutes,
        'exam_slugs', coalesce(to_jsonb(o.exam_slugs), '[]'::jsonb),
        'own_exam_dates', coalesce(o.own_exam_dates, '{}'::jsonb),
        'language', p.language_preference,
        'qualification', p.qualification,
        'home_state', p.home_state,
        'avatar_choice', p.avatar_choice,
        'username', p.username,
        'exam_ids', (SELECT coalesce(jsonb_agg(g.exam_id ORDER BY g.priority_rank), '[]'::jsonb)
                       FROM public.user_exam_goals g
                      WHERE g.user_id = auth.uid() AND g.is_active),
        'goal_exam_slugs', (SELECT coalesce(jsonb_agg(e.slug ORDER BY g.priority_rank), '[]'::jsonb)
                       FROM public.user_exam_goals g
                       JOIN public.exams e ON e.id = g.exam_id
                      WHERE g.user_id = auth.uid() AND g.is_active)
    )
    FROM (SELECT auth.uid() AS uid) u
    LEFT JOIN public.user_onboarding o ON o.user_id = u.uid
    LEFT JOIN public.user_profiles p ON p.id = u.uid
    WHERE u.uid IS NOT NULL;
$function$;

-- ------------------------------------------------------------------ proof
DO $proof$
BEGIN
    IF NOT has_column_privilege('authenticated', 'public.user_profiles', 'qualification', 'UPDATE')
       OR NOT has_column_privilege('authenticated', 'public.user_profiles', 'home_state', 'UPDATE')
       OR NOT has_column_privilege('authenticated', 'public.user_profiles', 'avatar_choice', 'UPDATE') THEN
        RAISE EXCEPTION 'ONBOARD_1_C_PROOF: an approved column is not student-writable';
    END IF;
    IF has_column_privilege('anon', 'public.user_profiles', 'qualification', 'UPDATE')
       OR has_column_privilege('anon', 'public.user_profiles', 'avatar_choice', 'UPDATE')
       OR has_column_privilege('authenticated', 'public.user_profiles', 'username', 'UPDATE')
       OR has_column_privilege('authenticated', 'public.user_profiles', 'username_must_change', 'UPDATE')
       OR has_column_privilege('authenticated', 'public.user_profiles', 'profile_public', 'UPDATE')
       OR has_column_privilege('authenticated', 'public.user_profiles', 'adult_confirmed_at', 'UPDATE') THEN
        RAISE EXCEPTION 'ONBOARD_1_C_PROOF: a column outside the approved three is client-writable';
    END IF;
    IF has_table_privilege('authenticated', 'public.user_onboarding', 'UPDATE')
       OR has_table_privilege('authenticated', 'public.user_onboarding', 'INSERT')
       OR has_column_privilege('authenticated', 'public.user_onboarding', 'own_exam_dates', 'UPDATE') THEN
        RAISE EXCEPTION 'ONBOARD_1_C_PROOF: user_onboarding is client-writable';
    END IF;
    IF has_function_privilege('anon', 'public.fn_save_study_plan(integer, jsonb)', 'EXECUTE')
       OR has_function_privilege('service_role', 'public.fn_save_study_plan(integer, jsonb)', 'EXECUTE')
       OR NOT has_function_privilege('authenticated', 'public.fn_save_study_plan(integer, jsonb)', 'EXECUTE') THEN
        RAISE EXCEPTION 'ONBOARD_1_C_PROOF: fn_save_study_plan has the wrong EXECUTE grants';
    END IF;
    -- no caller: refused before any read or write
    IF public.fn_save_study_plan(60, '{}'::jsonb) ->> 'code' <> 'AUTH_REQUIRED' THEN
        RAISE EXCEPTION 'ONBOARD_1_C_PROOF: fn_save_study_plan answers without a signed-in caller';
    END IF;
END
$proof$;
