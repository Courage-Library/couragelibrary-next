-- Rollback for 20261219000177_onboard_1.sql (ONBOARD-1 Phase A). Only on an owner / architect instruction.
-- Restores the 134 username rules (fn_set_username, the aspirant_ trigger, 90-day hold), the 091 onboarding RPCs and
-- the 096 / 134 blocklist kinds; removes the reports, the rule / pick functions and the new columns.
-- KEPT on purpose: the automatic animal usernames already given (valid under the 134 format; they hold no personal data
-- and clearing them would erase names in use) and the history rows — a FORCED row becomes AUTO (the forced name was an
-- automatic one); its reason / actor columns go. The qualification, home state and exam picks saved by the new
-- onboarding are DROPPED with their columns (the backup taken before the apply keeps them).
-- ROLLBACK-CHAIN: run first: none
DROP FUNCTION IF EXISTS public.fn_admin_force_rename(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.fn_username_report_close(bigint, uuid, text);
DROP FUNCTION IF EXISTS public.fn_username_report(uuid, text, text, text);
DROP TABLE IF EXISTS public.username_reports;

-- 091 onboarding RPCs
DROP FUNCTION IF EXISTS public.fn_save_onboarding(text, text[], uuid[], text, text);
CREATE FUNCTION public.fn_save_onboarding(
    p_action        text,
    p_language      text    DEFAULT NULL,
    p_exam_ids      uuid[]  DEFAULT NULL,
    p_exam_date     date    DEFAULT NULL,
    p_attempt       text    DEFAULT NULL,
    p_daily_minutes integer DEFAULT NULL,
    p_remove_exam_ids uuid[] DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_today   date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
    v_ids     uuid[];
    v_exam    uuid;
    v_cycle   uuid;
    v_rank    integer := 0;
    v_remove  uuid[] := '{}'::uuid[];
    v_removed uuid[] := '{}'::uuid[];
BEGIN
    IF v_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'AUTH_REQUIRED');
    END IF;
    IF p_action IS NULL OR p_action NOT IN ('complete', 'skip') THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'action');
    END IF;

    IF p_action = 'skip' THEN
        INSERT INTO public.user_onboarding (user_id, skipped_at, updated_at)
        VALUES (v_user_id, now(), now())
        ON CONFLICT (user_id) DO UPDATE SET skipped_at = now(), updated_at = now();
        RETURN jsonb_build_object('success', true, 'code', 'SKIPPED');
    END IF;

    -- ---- validation (every step may be skipped: NULL = no answer)
    IF p_language IS NOT NULL AND p_language NOT IN ('en', 'hi', 'hinglish') THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'language');
    END IF;
    IF p_attempt IS NOT NULL AND p_attempt NOT IN ('first', 'second', 'third_plus') THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'attempt');
    END IF;
    IF p_daily_minutes IS NOT NULL AND p_daily_minutes NOT IN (15, 30, 60, 90) THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'daily_minutes');
    END IF;
    IF p_exam_date IS NOT NULL AND (p_exam_date < v_today OR p_exam_date > v_today + 1830) THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'exam_date');
    END IF;

    IF p_exam_ids IS NOT NULL THEN
        -- distinct, first-seen order, NULLs dropped
        SELECT coalesce(array_agg(d.id ORDER BY d.first_ord), '{}'::uuid[]) INTO v_ids
        FROM (SELECT u.id, min(u.ord) AS first_ord
                FROM unnest(p_exam_ids) WITH ORDINALITY AS u(id, ord)
               WHERE u.id IS NOT NULL
               GROUP BY u.id) d;
        IF cardinality(v_ids) > 3 THEN
            RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'exam_ids');
        END IF;
        -- every exam must be active AND have a cycle (no cycle is ever created here)
        IF EXISTS (
            SELECT 1 FROM unnest(v_ids) AS x(id)
             WHERE NOT EXISTS (SELECT 1 FROM public.exams e WHERE e.id = x.id AND e.is_active)
                OR NOT EXISTS (SELECT 1 FROM public.exam_cycles c WHERE c.exam_id = x.id)
        ) THEN
            RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'exam_ids');
        END IF;
    END IF;

    -- explicit unticks only (F0-a): distinct, at most 10, never also selected
    IF p_remove_exam_ids IS NOT NULL THEN
        SELECT coalesce(array_agg(DISTINCT r.id), '{}'::uuid[]) INTO v_remove
          FROM unnest(p_remove_exam_ids) AS r(id) WHERE r.id IS NOT NULL;
        IF cardinality(v_remove) > 10 OR (v_ids IS NOT NULL AND v_remove && v_ids) THEN
            RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'remove_exam_ids');
        END IF;
    END IF;

    -- ---- writes (own rows only)
    IF p_language IS NOT NULL THEN
        UPDATE public.user_profiles SET language_preference = p_language, updated_at = now() WHERE id = v_user_id;
    END IF;

    -- NON-DESTRUCTIVE: only the caller's own ACTIVE goals the user explicitly unticked are deactivated; nothing else
    IF cardinality(v_remove) > 0 THEN
        WITH d AS (
            UPDATE public.user_exam_goals SET is_active = false, updated_at = now()
             WHERE user_id = v_user_id AND is_active AND exam_id = ANY (v_remove)
         RETURNING exam_id
        )
        SELECT coalesce(array_agg(DISTINCT d.exam_id), '{}'::uuid[]) INTO v_removed FROM d;
    END IF;

    -- selected exams: upsert / activate (idempotent: the same input gives the same rows)
    IF v_ids IS NOT NULL AND cardinality(v_ids) > 0 THEN
        FOREACH v_exam IN ARRAY v_ids LOOP
            v_rank := v_rank + 1;
            SELECT c.id INTO v_cycle FROM public.exam_cycles c
             WHERE c.exam_id = v_exam
             ORDER BY (c.status = 'active') DESC, c.cycle_year DESC, c.created_at DESC
             LIMIT 1;
            INSERT INTO public.user_exam_goals (user_id, exam_id, exam_cycle_id, priority_rank, daily_study_minutes, is_active)
            VALUES (v_user_id, v_exam, v_cycle, v_rank, coalesce(p_daily_minutes, 120), true)
            ON CONFLICT (user_id, exam_id, exam_cycle_id) DO UPDATE
               SET is_active = true, priority_rank = EXCLUDED.priority_rank,
                   daily_study_minutes = coalesce(p_daily_minutes, public.user_exam_goals.daily_study_minutes),
                   updated_at = now();
        END LOOP;
    END IF;

    INSERT INTO public.user_onboarding (user_id, exam_date, attempt_band, daily_minutes, completed_at, updated_at)
    VALUES (v_user_id, p_exam_date, p_attempt, p_daily_minutes, now(), now())
    ON CONFLICT (user_id) DO UPDATE
       SET exam_date = EXCLUDED.exam_date, attempt_band = EXCLUDED.attempt_band, daily_minutes = EXCLUDED.daily_minutes,
           completed_at = now(), updated_at = now();

    RETURN jsonb_build_object('success', true, 'code', 'SAVED', 'removed', to_jsonb(v_removed));
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_save_onboarding(text, text, uuid[], date, text, integer, uuid[]) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_save_onboarding(text, text, uuid[], date, text, integer, uuid[]) TO authenticated;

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
        'language', p.language_preference,
        'exam_ids', (SELECT coalesce(jsonb_agg(g.exam_id ORDER BY g.priority_rank), '[]'::jsonb)
                       FROM public.user_exam_goals g
                      WHERE g.user_id = auth.uid() AND g.is_active)
    )
    FROM (SELECT auth.uid() AS uid) u
    LEFT JOIN public.user_onboarding o ON o.user_id = u.uid
    LEFT JOIN public.user_profiles p ON p.id = u.uid
    WHERE u.uid IS NOT NULL;
$function$;
REVOKE ALL ON FUNCTION public.fn_get_my_onboarding() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_my_onboarding() TO authenticated;

-- 134 automatic usernames + fn_set_username
CREATE OR REPLACE FUNCTION public.fn_user_profiles_auto_username()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_try int := 0;
    v_name text;
BEGIN
    IF NEW.username IS NOT NULL THEN
        RETURN NEW;
    END IF;
    -- the app's ensureProfile runs INSERT … ON CONFLICT (id) DO NOTHING on every sign-in: a BEFORE INSERT trigger fires
    -- for that attempt too — when the profile already exists nothing is generated and NO history row is written
    IF EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.id = NEW.id) THEN
        RETURN NEW;
    END IF;
    LOOP
        v_try := v_try + 1;
        -- 6 digits (7 after 20 collisions): never phone-like (8+ digits)
        v_name := 'aspirant_' || lpad((floor(random() * CASE WHEN v_try > 20 THEN 10000000 ELSE 1000000 END))::int::text, CASE WHEN v_try > 20 THEN 7 ELSE 6 END, '0');
        EXIT WHEN NOT EXISTS (SELECT 1 FROM public.user_profiles p WHERE lower(p.username) = v_name)
              AND NOT EXISTS (SELECT 1 FROM public.username_history h WHERE lower(h.username) = v_name
                                 AND (h.released_at IS NULL OR h.released_at > pg_catalog.now() - interval '90 days'));
        IF v_try > 60 THEN
            RAISE EXCEPTION 'USERNAME: no free automatic username' USING ERRCODE = 'P0001';
        END IF;
    END LOOP;
    NEW.username := v_name;
    NEW.username_changed_at := NULL; -- an automatic name never counts against the 30-day rule
    INSERT INTO public.username_history (user_id, username, kind) VALUES (NEW.id, v_name, 'AUTO');
    RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.fn_user_profiles_auto_username() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_set_username(p_username text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid    uuid := auth.uid();
    v_name   text := lower(btrim(coalesce(p_username, '')));
    v_folded text;
    v_plain  text;
    v_prof   record;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_SIGNED_IN');
    END IF;
    IF v_name !~ '^[a-z][a-z0-9_.]{2,19}$' OR v_name ~ '[_.][_.]' OR v_name ~ '[_.]$' THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_FORMAT');
    END IF;
    v_folded := regexp_replace(translate(v_name, '013457@$', 'oieastas'), '[^a-z]', '', 'g');
    v_plain := regexp_replace(v_name, '[_.]', '', 'g');
    IF EXISTS (SELECT 1 FROM public.username_blocklist b
                WHERE (b.kind = 'RESERVED' AND (b.term = v_name OR b.term = replace(v_name, '.', '_') OR replace(b.term, '_', '') = v_plain))
                   OR (b.kind = 'PROFANITY' AND position(b.term in v_folded) > 0))
       OR length(regexp_replace(v_name, '[^0-9]', '', 'g')) >= 8                                         -- phone-like
       OR v_name ~ '(gmail|yahoo|outlook|hotmail|rediffmail|icloud|protonmail)'                          -- e-mail-like
       OR v_name ~ '[.](com|in|net|org|co|edu|gov|io)$' THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_ALLOWED');
    END IF;

    SELECT p.username, p.username_changed_at INTO v_prof FROM public.user_profiles p WHERE p.id = v_uid FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'code', 'FAILED');
    END IF;
    IF v_prof.username = v_name THEN
        RETURN jsonb_build_object('success', true, 'code', 'UNCHANGED');
    END IF;
    IF v_prof.username_changed_at IS NOT NULL AND v_prof.username_changed_at > pg_catalog.now() - interval '30 days' THEN
        RETURN jsonb_build_object('success', false, 'code', 'TOO_SOON', 'next_change_at', v_prof.username_changed_at + interval '30 days');
    END IF;
    -- the 90-day hold: a name another user released less than 90 days ago is not available (same answer as taken)
    IF EXISTS (SELECT 1 FROM public.username_history h WHERE lower(h.username) = v_name AND h.user_id <> v_uid
                  AND (h.released_at IS NULL OR h.released_at > pg_catalog.now() - interval '90 days')) THEN
        RETURN jsonb_build_object('success', false, 'code', 'TAKEN');
    END IF;
    BEGIN
        UPDATE public.user_profiles SET username = v_name, username_changed_at = pg_catalog.now(), updated_at = pg_catalog.now() WHERE id = v_uid;
    EXCEPTION WHEN unique_violation THEN
        RETURN jsonb_build_object('success', false, 'code', 'TAKEN');
    END;
    UPDATE public.username_history SET released_at = pg_catalog.now() WHERE user_id = v_uid AND released_at IS NULL;
    INSERT INTO public.username_history (user_id, username, kind) VALUES (v_uid, v_name, 'USER');
    RETURN jsonb_build_object('success', true, 'code', 'SET', 'username', v_name);
END
$$;
REVOKE ALL ON FUNCTION public.fn_set_username(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_set_username(text) TO authenticated;

DROP FUNCTION IF EXISTS public.fn_username_auto_pick();
DROP FUNCTION IF EXISTS public.fn_username_rule_check(text);

-- history
UPDATE public.username_history SET kind = 'AUTO' WHERE kind = 'FORCED';
ALTER TABLE public.username_history DROP CONSTRAINT IF EXISTS username_history_forced_logged;
ALTER TABLE public.username_history DROP COLUMN IF EXISTS reason, DROP COLUMN IF EXISTS actor_id;
ALTER TABLE public.username_history DROP CONSTRAINT IF EXISTS username_history_kind_check;
ALTER TABLE public.username_history ADD CONSTRAINT username_history_kind_check CHECK (kind IN ('AUTO', 'USER'));

-- blocklist: back to the 096 / 134 kinds and terms
DELETE FROM public.username_blocklist WHERE kind IN ('ALLOW');
DELETE FROM public.username_blocklist WHERE kind = 'IMPERSONATION'
   AND term IN ('airforce', 'army', 'bsf', 'cisf', 'crpf', 'govt', 'itbp', 'navy', 'nta', 'railway', 'rbi', 'sarkari', 'sbi', 'veer');
UPDATE public.username_blocklist SET kind = 'RESERVED' WHERE kind = 'IMPERSONATION';
DELETE FROM public.username_blocklist WHERE kind = 'PROFANITY_EXACT' AND term NOT IN ('porn', 'randi', 'shit');
UPDATE public.username_blocklist SET kind = 'PROFANITY' WHERE kind = 'PROFANITY_EXACT';
DELETE FROM public.username_blocklist WHERE kind = 'PROFANITY' AND term IN (
    'benchod', 'bhadva', 'bhadwa', 'bhenchod', 'bhosadi', 'bhosda', 'boobs', 'bullshit', 'chootiya', 'chutia', 'faggot',
    'gaandu', 'haramjada', 'haramkhor', 'haramzada', 'jhaant', 'jhatu', 'lauda', 'lavda', 'lawda', 'maderchod', 'nigga',
    'nigger', 'penis', 'pornhub', 'porno', 'rapist', 'retard', 'sexy', 'shithead', 'vagina', 'xxx');
ALTER TABLE public.username_blocklist DROP CONSTRAINT IF EXISTS username_blocklist_kind_check;
ALTER TABLE public.username_blocklist ADD CONSTRAINT username_blocklist_kind_check CHECK (kind IN ('RESERVED', 'PROFANITY'));

-- columns
ALTER TABLE public.user_onboarding DROP COLUMN IF EXISTS exam_slugs;
ALTER TABLE public.user_profiles DROP COLUMN IF EXISTS username_must_change, DROP COLUMN IF EXISTS qualification, DROP COLUMN IF EXISTS home_state;

-- the 134 format (allows "."; every 177 name stays valid)
ALTER TABLE public.user_profiles DROP CONSTRAINT chk_user_profiles_username_format;
ALTER TABLE public.user_profiles ADD CONSTRAINT chk_user_profiles_username_format CHECK (
    username IS NULL OR (username ~ '^[a-z][a-z0-9_.]{2,19}$' AND username !~ '[_.][_.]' AND username !~ '[_.]$'));
