-- =====================================================================================================================
-- Rollback for 20261221000183_onboard_1_c.sql (ONBOARD-1 Phase C). Only on an owner / architect instruction.
-- Removes fn_save_study_plan, the three student column grants, avatar_choice and own_exam_dates, and restores the 091
-- daily_minutes CHECK and 177's fn_get_my_onboarding. DATA: own exam dates and avatar choices are DROPPED with their
-- columns (the backup taken before the apply keeps them); a saved 120-minute study time is set back to 90 first, so
-- the old CHECK can be restored (the nearest allowed value; no other row changes). Qualification / home state saved
-- by students stay (177 owns those columns).
-- ROLLBACK-CHAIN: run first: none
-- =====================================================================================================================
DROP FUNCTION IF EXISTS public.fn_save_study_plan(integer, jsonb);

REVOKE UPDATE (qualification, home_state, avatar_choice) ON public.user_profiles FROM authenticated;
ALTER TABLE public.user_profiles DROP COLUMN IF EXISTS avatar_choice;

ALTER TABLE public.user_onboarding DROP COLUMN IF EXISTS own_exam_dates;
UPDATE public.user_onboarding SET daily_minutes = 90 WHERE daily_minutes = 120;
ALTER TABLE public.user_onboarding DROP CONSTRAINT user_onboarding_daily_minutes_check;
ALTER TABLE public.user_onboarding
    ADD CONSTRAINT user_onboarding_daily_minutes_check CHECK (daily_minutes IN (15, 30, 60, 90));

-- 177's read model, unchanged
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
        'language', p.language_preference,
        'qualification', p.qualification,
        'home_state', p.home_state,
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
