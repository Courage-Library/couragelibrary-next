-- =====================================================================================================================
-- Rollback for 20261226000187_onboard_fix_1_profile.sql (ONBOARD-FIX-1 Part B, profile data). Only on an owner /
-- architect instruction. Deploy the code without the phone field, own study time and Post-graduate FIRST (the app would
-- otherwise send values the old CHECKs refuse).
-- Restores 183's daily_minutes CHECK and fn_save_study_plan rule, 177's qualification CHECK and fn_save_onboarding
-- qualification list, and drops the phone CHECK.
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

-- 177's fn_save_onboarding (verbatim): '10th' / '12th' / 'graduate' only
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
    IF p_qualification IS NOT NULL AND p_qualification NOT IN ('10th', '12th', 'graduate') THEN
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
