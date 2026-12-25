-- =====================================================================================================================
-- Rollback for 20261226000187_onboard_fix_1_profile.sql (ONBOARD-FIX-1 Part B, profile data). Only on an owner /
-- architect instruction. Deploy the code without the phone field, own study time and Post-graduate FIRST (the app would
-- otherwise send values the old CHECKs refuse).
-- Restores 183's daily_minutes CHECK and fn_save_study_plan rule, 177's qualification CHECK, and drops the phone CHECK.
-- DATA: phone numbers stay (only their format check goes). Rows the old CHECKs refuse are moved to the nearest allowed
-- value first, as 183's rollback did: a study time outside 15 / 30 / 60 / 90 / 120 → the nearest of 30 / 60 / 90 / 120
-- (ties go up); 'postgraduate' → 'graduate'. No other row changes. The backup taken before the apply keeps the originals.
-- ROLLBACK-CHAIN: run first: none
-- =====================================================================================================================
ALTER TABLE public.user_profiles DROP CONSTRAINT IF EXISTS user_profiles_phone_check;

UPDATE public.user_profiles SET qualification = 'graduate' WHERE qualification = 'postgraduate';
ALTER TABLE public.user_profiles DROP CONSTRAINT user_profiles_qualification_check;
ALTER TABLE public.user_profiles
    ADD CONSTRAINT user_profiles_qualification_check
    CHECK (qualification IS NULL OR qualification IN ('10th', '12th', 'graduate'));

UPDATE public.user_onboarding
   SET daily_minutes = CASE WHEN daily_minutes < 45 THEN 30 WHEN daily_minutes < 75 THEN 60 WHEN daily_minutes < 105 THEN 90 ELSE 120 END
 WHERE daily_minutes IS NOT NULL AND daily_minutes NOT IN (15, 30, 60, 90, 120);
ALTER TABLE public.user_onboarding DROP CONSTRAINT user_onboarding_daily_minutes_check;
ALTER TABLE public.user_onboarding
    ADD CONSTRAINT user_onboarding_daily_minutes_check CHECK (daily_minutes IN (15, 30, 60, 90, 120));

-- 183's rule: 30 / 60 / 90 / 120 only (the body is otherwise unchanged)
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
