-- Rollback for 193 MOCK-RULES 2a (supabase/migrations/20261227000193_mock_rules_2a.sql) — restores the attempt trigger and
-- the drill function exactly as the live database had them before 193 (bodies copied from the pre-190 schema dump), and
-- drops the 193 columns, the topic_test_starts table and the five new functions.
-- ROLLBACK-CHAIN: run first: none
-- (no later migration depends on 193 today; a later one that reads mock_kind is rolled back first)
-- DATA: is_practice, mock_kind / daily_weekday, free_limits_enabled and every topic_test_starts row are dropped. Refused while
--   free_limits_enabled is ON (turn it off first, as the owner, so the audit log shows the change). Deploy the code from
--   before 193 FIRST: the 193 code reads mock_kind and is_practice.
-- Run through scripts/db/apply-migration.cjs (no BEGIN / COMMIT here).

DO $pre$
BEGIN
    IF to_regclass('public.topic_test_starts') IS NULL THEN
        RAISE EXCEPTION 'MOCK_RULES_2A_193_ROLLBACK: 193 is not applied';
    END IF;
    IF EXISTS (SELECT 1 FROM public.access_settings WHERE free_limits_enabled) THEN
        RAISE EXCEPTION 'MOCK_RULES_2A_193_ROLLBACK: Free limits are ON; the owner turns them off first';
    END IF;
END
$pre$;

DROP TRIGGER trg_test_attempts_practice_lock ON public.test_attempts;
DROP FUNCTION public.fn_test_attempts_practice_lock();
DROP FUNCTION public.fn_set_free_limits_enabled(boolean);
DROP FUNCTION public.fn_start_topic_test(uuid, uuid);
DROP FUNCTION public.fn_mock_attempt_decisions(uuid, uuid[]);

-- the attempt trigger as before 193
CREATE OR REPLACE FUNCTION public.trg_enforce_mock_attempt_lifecycle() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_is_daily_recurring BOOLEAN := false;
    v_attempt_date DATE;
    v_submitted_count INTEGER := 0;
    v_active_count INTEGER := 0;
BEGIN
    IF NEW.mock_test_id IS NULL THEN
        RETURN NEW;
    END IF;

    v_attempt_date := (COALESCE(NEW.started_at, now()) AT TIME ZONE 'Asia/Kolkata')::date;

    SELECT EXISTS (
        SELECT 1
        FROM public.mock_tests mt
        JOIN public.mock_templates tpl ON tpl.id = mt.template_id
        WHERE mt.id = NEW.mock_test_id
          AND (
              tpl.test_type IN ('daily', 'daily_sectional', 'sectional')
              OR tpl.slug LIKE '%-daily-%' OR tpl.slug LIKE '%-daily'
              OR mt.slug LIKE '%-daily-%' OR mt.slug LIKE '%-daily'
          )
    ) INTO v_is_daily_recurring;

    IF v_is_daily_recurring THEN
        PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text || ':' || NEW.mock_test_id::text || ':' || v_attempt_date::text, 0));

        SELECT count(*) INTO v_submitted_count
        FROM public.test_attempts
        WHERE user_id = NEW.user_id
          AND mock_test_id = NEW.mock_test_id
          AND (started_at AT TIME ZONE 'Asia/Kolkata')::date = v_attempt_date
          AND (submitted_at IS NOT NULL OR status IN ('submitted', 'auto_submitted'));
        IF v_submitted_count > 0 THEN
            RAISE EXCEPTION 'MOCK_OCCURRENCE_ALREADY_SUBMITTED: an attempt for this scheduled occurrence (%, IST) was already submitted', v_attempt_date
                USING ERRCODE = '23505';
        END IF;

        IF NEW.status = 'in_progress' AND NEW.submitted_at IS NULL THEN
            SELECT count(*) INTO v_active_count
            FROM public.test_attempts
            WHERE user_id = NEW.user_id
              AND mock_test_id = NEW.mock_test_id
              AND (started_at AT TIME ZONE 'Asia/Kolkata')::date = v_attempt_date
              AND status = 'in_progress' AND submitted_at IS NULL;
            IF v_active_count > 0 THEN
                RAISE EXCEPTION 'ACTIVE_ATTEMPT_EXISTS: an in-progress attempt already exists for this occurrence (%, IST)', v_attempt_date
                    USING ERRCODE = '23505';
            END IF;
        END IF;
    ELSE
        PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text || ':' || NEW.mock_test_id::text, 0));

        SELECT count(*) INTO v_submitted_count
        FROM public.test_attempts
        WHERE user_id = NEW.user_id
          AND mock_test_id = NEW.mock_test_id
          AND (submitted_at IS NOT NULL OR status IN ('submitted', 'auto_submitted'));
        IF v_submitted_count > 0 THEN
            RAISE EXCEPTION 'MOCK_ALREADY_SUBMITTED: this mock test was already submitted'
                USING ERRCODE = '23505';
        END IF;

        IF NEW.status = 'in_progress' AND NEW.submitted_at IS NULL THEN
            SELECT count(*) INTO v_active_count
            FROM public.test_attempts
            WHERE user_id = NEW.user_id
              AND mock_test_id = NEW.mock_test_id
              AND status = 'in_progress' AND submitted_at IS NULL;
            IF v_active_count > 0 THEN
                RAISE EXCEPTION 'ACTIVE_ATTEMPT_EXISTS: an in-progress attempt already exists for this mock test'
                    USING ERRCODE = '23505';
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;


-- the drill function as before 193 (147 body)
CREATE OR REPLACE FUNCTION public.fn_generate_mistake_drill(p_vault_ids uuid[], p_topic_id uuid DEFAULT NULL::uuid, p_cognitive_type_id text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_ids uuid[];
    v_questions jsonb;
    v_total integer;
    v_drill_id uuid;
BEGIN
    IF v_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'AUTH_REQUIRED', 'error', 'Authentication required to generate a drill.');
    END IF;
    -- PAY-1 B3 (147, owner decision 9): drills are the MISTAKE_DRILLS feature of the central check (viewing stays FREE)
    IF NOT public.fn_access_allowed('FEATURE', 'MISTAKE_DRILLS') THEN
        RETURN jsonb_build_object('success', false, 'code', 'PRO_REQUIRED', 'error', 'Mistake drills are part of Pro.');
    END IF;

    -- distinct ids, first-seen order, at most 20
    SELECT array_agg(d.id ORDER BY d.first_ord) INTO v_ids
    FROM (SELECT u.id, min(u.ord) AS first_ord
            FROM unnest(coalesce(p_vault_ids, '{}'::uuid[])) WITH ORDINALITY AS u(id, ord)
           WHERE u.id IS NOT NULL
           GROUP BY u.id) d;
    IF v_ids IS NULL OR cardinality(v_ids) = 0 THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOTHING_TO_DRILL', 'error', 'No eligible mistakes to drill.');
    END IF;
    IF cardinality(v_ids) > 20 THEN
        v_ids := v_ids[1:20];
    END IF;

    -- ownership: every requested vault row must belong to the caller
    IF EXISTS (SELECT 1 FROM unnest(v_ids) AS i(id)
                WHERE NOT EXISTS (SELECT 1 FROM public.user_mistake_vault v WHERE v.id = i.id AND v.user_id = v_user_id)) THEN
        RETURN jsonb_build_object('success', false, 'code', 'FORBIDDEN', 'error', 'A requested mistake does not belong to you.');
    END IF;

    -- pre-submit projection: no correct key, no explanation (PublicDrillQuestion shape)
    SELECT jsonb_agg(s.item ORDER BY s.ord) INTO v_questions
    FROM (
        SELECT u.ord,
               jsonb_build_object(
                   'vault_id', v.id,
                   'question_id', v.question_id,
                   'question_version_id', qv.id,
                   'question_text', coalesce(qv.question_text, ''),
                   'primary_cognitive_type_id', v.primary_cognitive_type_id,
                   'consecutive_correct', v.consecutive_correct_in_remediation,
                   'options', coalesce((
                       SELECT jsonb_agg(jsonb_build_object(
                                  'id', o.id, 'option_key', o.option_key, 'content_text', o.option_text,
                                  'option_text', o.option_text, 'option_order', coalesce(o.order_index, 0))
                              ORDER BY o.order_index NULLS LAST, o.option_key)
                         FROM public.question_options o WHERE o.question_version_id = qv.id), '[]'::jsonb),
                   'context', jsonb_build_object(
                       'cognitive_type_name', coalesce(ct.name, v.primary_cognitive_type_id),
                       'total_mistakes_count', v.total_mistakes_count,
                       'consecutive_correct', v.consecutive_correct_in_remediation,
                       'last_mistake_at', v.last_mistake_at,
                       'user_custom_notes', v.user_custom_notes)
               ) AS item
          FROM unnest(v_ids) WITH ORDINALITY AS u(id, ord)
          JOIN public.user_mistake_vault v ON v.id = u.id AND v.user_id = v_user_id
          JOIN public.questions q ON q.id = v.question_id AND q.status = 'published'
          JOIN public.question_versions qv ON qv.question_id = q.id AND qv.is_current AND qv.lifecycle_status = 'PUBLISHED'
          LEFT JOIN public.mistake_cognitive_types ct ON ct.id = v.primary_cognitive_type_id
         WHERE public.fn_qf_version_is_servable(qv.id) -- QB-KEY-1 (087): shared valid-key predicate
    ) s;

    v_total := coalesce(jsonb_array_length(v_questions), 0);
    IF v_total < 1 THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOTHING_TO_DRILL', 'error', 'None of the selected mistakes has a gradable published question.');
    END IF;

    INSERT INTO public.user_mistake_drills (user_id, topic_id, cognitive_type_id, total_questions, questions_data, status)
    VALUES (v_user_id, p_topic_id, p_cognitive_type_id, v_total, v_questions, 'IN_PROGRESS')
    RETURNING id INTO v_drill_id;

    RETURN jsonb_build_object('success', true, 'drill_id', v_drill_id, 'total_questions', v_total, 'questions', v_questions);
END;
$$;


DROP FUNCTION public.fn_mock_attempt_decision(uuid, uuid, timestamptz);
DROP FUNCTION public.fn_free_limited(uuid);
DROP TABLE public.topic_test_starts;
ALTER TABLE public.test_attempts DROP COLUMN is_practice;
ALTER TABLE public.mock_templates ALTER COLUMN mock_kind DROP DEFAULT; -- 193's temporary DEFAULT 'OTHER' (owner option 1)
ALTER TABLE public.mock_templates DROP CONSTRAINT chk_mock_templates_daily_weekday;
ALTER TABLE public.mock_templates DROP CONSTRAINT chk_mock_templates_mock_kind;
ALTER TABLE public.mock_templates DROP COLUMN daily_weekday;
ALTER TABLE public.mock_templates DROP COLUMN mock_kind;
ALTER TABLE public.access_settings DROP COLUMN free_limits_enabled;
