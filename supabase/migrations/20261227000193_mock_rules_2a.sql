-- =====================================================================================================================
-- 193 MOCK-RULES 2a (owner "go", 27 Dec 2026; Step 0 docs/ops/MOCK_RULES_2_STEP0.md §10 with the owner's two changes §9,
--   approved mockup #127). Free limits behind an owner-only switch, and Pro re-attempts as unranked practice.
--   NEW   access_settings.free_limits_enabled   FREE_LIMITS_ENABLED, default OFF. OFF = every student is treated as Pro
--                             (no limit, practice re-attempts for all). Never read together with paywall_enabled.
--         mock_templates.mock_kind              DAILY | CA10 | SERIES | SECTIONAL | PYQ | OTHER — a REAL field. Backfilled
--                             BY EXPLICIT TEMPLATE ID below; the migration stops if any template is left without a kind.
--                             No rule reads a slug or a title. A TEMPORARY DEFAULT 'OTHER' is set only AFTER that check
--                             (owner option 1, 28 Dec: main's writers that do not name the kind keep working between the
--                             apply and the deploy). Every writer in this change names the kind (K-03 / K-04);
--                             MOCK-KIND-DEFAULT-DROP drops the default in a later migration.
--         mock_templates.daily_weekday          ISO weekday 1–7 (Mon–Sun); set if and only if mock_kind = DAILY
--         test_attempts.is_practice             set ONCE by the attempt trigger (decision PRACTICE), never changed after
--                             (trg_test_attempts_practice_lock). Practice is never ranked and earns no coins / streak.
--         topic_test_starts                     one row per Topic Test start (IST date); Free-limited = 3 per IST day
--         fn_free_limited(user)                 switch ON and no Pro                                   INVOKER, service_role
--         fn_mock_attempt_decision(user, mock, at)  THE attempt rule (§10.3)                            INVOKER, service_role
--         fn_mock_attempt_decisions(user, mocks[])  the same for a list of mocks (read-only, for pages) INVOKER, service_role
--         fn_start_topic_test(user, topic)      records a Topic Test start, or TOPIC_LIMIT              INVOKER, service_role
--         fn_set_free_limits_enabled(boolean)   the switch: the OWNER's own session only (fn_is_owner(): the Owner + the
--                             MFA rule), one admin_audit_logs row per change; a refused call writes nothing.
--                             THE ONE NEW SECURITY DEFINER (needed: it runs with the owner's session and writes
--                             access_settings + admin_audit_logs, which authenticated cannot write). SECDEF allow-list +1.
--   CHANGED (new bodies) trg_enforce_mock_attempt_lifecycle  reads mock_kind / daily_weekday (the 065 slug + test_type
--                             test is gone), asks fn_mock_attempt_decision, raises its refusal code, sets is_practice.
--                             Keeps the advisory locks and the one-in-progress rule.
--         fn_generate_mistake_drill   Free-limited: only the latest 20 mistakes may be drilled (FREE_WINDOW).
--   UNCHANGED: fn_access_allowed / the paywall, fn_check_practice_answer, the builder (fn_mock_build, fn_mock_in_full_series:
--         PASSAGE-GROUPS P2 / 2d own them), every existing attempt (is_practice false), every existing access policy row.
--   Refusal codes (message prefix "<CODE>:"): REFUSED_ONE_ATTEMPT, REFUSED_ARCHIVE_PRO, REFUSED_SERIES_PRO,
--         REFUSED_REATTEMPT_PRO, REFUSED_SECTIONAL_LIMIT, REFUSED_PYQ_LIMIT (ERRCODE 42501 for the Pro/limit refusals,
--         23505 for one-attempt), CA10 keeps MOCK_OCCURRENCE_ALREADY_SUBMITTED, ACTIVE_ATTEMPT_EXISTS stays.
--   Daily window: the IST weekday = daily_weekday and 05:00–24:00 IST, for everyone (R2). The trigger decides at now()
--         (never the row's started_at, which the inserter sets).
-- Order: PASSAGE-GROUPS P2 (192) is the DB lane before this one unless the owner swaps them → backup (--resilient) → TLS
--   check → CI-DB-WAIT → backfill list re-checked from the pre-apply backup (§10.2) → --pre gates incl. GATE-SEARCH-WIDE →
--   dry-run → owner "go DB" → apply → verify → ledger → THEN push the code (the code reads the new columns).
--   The switch stays OFF in production (DEPLOY-BEFORE-ACTIVATE; the owner flips it at PAYMENTS-GO-LIVE).
-- Rollback: docs/database/rollback/193_rollback.sql (restores the 065 trigger body and the 147 drill body).
-- No BEGIN / COMMIT (the runner owns the transaction).
-- Gates: MOCK-RULES2A (offline), scripts/db/test-mock-rules-2a-local.cjs (local PostgreSQL), MOCK-RULES2A-LIVE.
-- =====================================================================================================================

DO $pre$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
                 AND ((table_name = 'mock_templates' AND column_name IN ('mock_kind', 'daily_weekday'))
                   OR (table_name = 'test_attempts' AND column_name = 'is_practice')
                   OR (table_name = 'access_settings' AND column_name = 'free_limits_enabled')))
       OR to_regclass('public.topic_test_starts') IS NOT NULL THEN
        RAISE EXCEPTION 'MOCK_RULES_2A_193: already applied (a 193 column or table exists)';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ the switch (default OFF)
ALTER TABLE public.access_settings ADD COLUMN free_limits_enabled boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.access_settings.free_limits_enabled IS
    '193 FREE_LIMITS_ENABLED: OFF = every student treated as Pro. Changed only by fn_set_free_limits_enabled (Owner + MFA, audited).';

-- ------------------------------------------------------------------ the mock kind: a real field, explicit backfill
ALTER TABLE public.mock_templates ADD COLUMN mock_kind text;
ALTER TABLE public.mock_templates ADD COLUMN daily_weekday smallint;

-- The owner-checked list (docs/ops/MOCK_RULES_2_STEP0.md §10.10): every template, by id. Nothing here reads a slug.
UPDATE public.mock_templates SET mock_kind = 'DAILY', daily_weekday = 1 WHERE id = '9729284b-7626-4edb-bad3-685ad911e19f';
UPDATE public.mock_templates SET mock_kind = 'DAILY', daily_weekday = 2 WHERE id = 'd73a28ca-f3e8-48d7-8c11-5fc94e9c42f1';
UPDATE public.mock_templates SET mock_kind = 'DAILY', daily_weekday = 3 WHERE id = '873fda83-c9d5-43c9-bce6-33446064e0b0';
UPDATE public.mock_templates SET mock_kind = 'DAILY', daily_weekday = 4 WHERE id = 'c72cb65f-8cee-4862-8c78-f253ba2949b9';
UPDATE public.mock_templates SET mock_kind = 'DAILY', daily_weekday = 5 WHERE id = '9b00fb48-9bf1-45e4-99bb-0b771eb56fc3';
UPDATE public.mock_templates SET mock_kind = 'DAILY', daily_weekday = 6 WHERE id = 'c013c49e-bcd9-4153-ad2e-9378b2dbb8ac';
UPDATE public.mock_templates SET mock_kind = 'DAILY', daily_weekday = 7 WHERE id = '1b1e66d7-edbf-43c9-8422-e56f2a00d4a2';
UPDATE public.mock_templates SET mock_kind = 'SERIES' WHERE id = '577ad1ec-3760-4840-b2d3-943704764e23';

DO $backfill$
DECLARE
    v_left integer;
BEGIN
    SELECT count(*) INTO v_left FROM public.mock_templates WHERE mock_kind IS NULL;
    IF v_left > 0 THEN
        RAISE EXCEPTION 'MOCK_RULES_2A_193: % template(s) have no mock_kind — add them to the owner-checked list by id, then apply again', v_left;
    END IF;
END
$backfill$;

ALTER TABLE public.mock_templates ALTER COLUMN mock_kind SET NOT NULL;
-- TEMPORARY (owner option 1, 28 Dec 2026): set after the backfill check, so no existing template gets it silently.
-- Dropped by MOCK-KIND-DEFAULT-DROP once every writer on production names the kind.
ALTER TABLE public.mock_templates ALTER COLUMN mock_kind SET DEFAULT 'OTHER';
ALTER TABLE public.mock_templates ADD CONSTRAINT chk_mock_templates_mock_kind
    CHECK (mock_kind IN ('DAILY', 'CA10', 'SERIES', 'SECTIONAL', 'PYQ', 'OTHER'));
ALTER TABLE public.mock_templates ADD CONSTRAINT chk_mock_templates_daily_weekday
    CHECK ((mock_kind = 'DAILY') = (daily_weekday IS NOT NULL) AND (daily_weekday IS NULL OR daily_weekday BETWEEN 1 AND 7));
COMMENT ON COLUMN public.mock_templates.mock_kind IS '193: the attempt rules read only this (never the slug / title / test_type). Every writer sets it; the DEFAULT ''OTHER'' is temporary (MOCK-KIND-DEFAULT-DROP).';
COMMENT ON COLUMN public.mock_templates.daily_weekday IS '193: ISO weekday 1–7 (Mon–Sun) of a DAILY template; NULL for every other kind.';

-- ------------------------------------------------------------------ practice attempts: set once by the trigger, immutable
ALTER TABLE public.test_attempts ADD COLUMN is_practice boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.test_attempts.is_practice IS '193: true = an unranked practice attempt (no rank, no coins, no streak). Set only by trg_enforce_mock_attempt_lifecycle at the insert; never changed.';

CREATE FUNCTION public.fn_test_attempts_practice_lock()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
    IF NEW.is_practice IS DISTINCT FROM OLD.is_practice THEN
        RAISE EXCEPTION 'PRACTICE_LOCKED: is_practice is set once at the start of an attempt and never changed'
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.fn_test_attempts_practice_lock() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_test_attempts_practice_lock BEFORE UPDATE ON public.test_attempts
    FOR EACH ROW EXECUTE FUNCTION public.fn_test_attempts_practice_lock();

-- ------------------------------------------------------------------ Topic Test starts (3 per IST day when Free-limited)
CREATE TABLE public.topic_test_starts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    topic_id uuid NOT NULL,
    ist_date date NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_topic_test_starts_user_day ON public.topic_test_starts (user_id, ist_date);
ALTER TABLE public.topic_test_starts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.topic_test_starts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.topic_test_starts TO service_role;
COMMENT ON TABLE public.topic_test_starts IS '193: one row per Topic Test start (the exam diagnostic is not one). RLS on, no policy: service_role only, written through fn_start_topic_test. topic_id has no foreign key (a taxonomy merge never touches this table).';

-- ------------------------------------------------------------------ the rule
CREATE FUNCTION public.fn_free_limited(p_user uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
    SELECT coalesce((SELECT s.free_limits_enabled FROM public.access_settings s WHERE s.id), false)
           AND NOT public.fn_has_pro(p_user);
$$;
REVOKE ALL ON FUNCTION public.fn_free_limited(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_free_limited(uuid) TO service_role;

CREATE FUNCTION public.fn_mock_attempt_decision(p_user uuid, p_mock uuid, p_at timestamptz DEFAULT now())
RETURNS text
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
    v_kind text;
    v_weekday smallint;
    v_template uuid;
    v_exam uuid;
    v_medium text;
    v_ist timestamp := (p_at AT TIME ZONE 'Asia/Kolkata');
    v_today date := (p_at AT TIME ZONE 'Asia/Kolkata')::date;
    v_limited boolean;
    v_submitted boolean;
    v_first uuid;
BEGIN
    SELECT t.mock_kind, t.daily_weekday, t.id, t.exam_id, m.medium
      INTO v_kind, v_weekday, v_template, v_exam, v_medium
      FROM public.mock_tests m JOIN public.mock_templates t ON t.id = m.template_id
     WHERE m.id = p_mock;
    IF v_kind IS NULL THEN
        RETURN 'RANKED';                          -- a mock without a template: no 2a rule (the other checks still run)
    END IF;
    v_limited := public.fn_free_limited(p_user);

    IF v_kind = 'CA10' THEN
        RETURN 'RANKED';                          -- exempt (R7): the trigger keeps today's per-day rule
    END IF;

    IF v_kind = 'DAILY' THEN
        IF extract(isodow FROM v_ist)::smallint = v_weekday AND v_ist::time >= time '05:00' THEN
            IF EXISTS (SELECT 1 FROM public.test_attempts a
                        WHERE a.user_id = p_user AND a.mock_test_id = p_mock AND NOT a.is_practice
                          AND (a.started_at AT TIME ZONE 'Asia/Kolkata')::date = v_today
                          AND (a.submitted_at IS NOT NULL OR a.status IN ('submitted', 'auto_submitted'))) THEN
                RETURN 'REFUSED_ONE_ATTEMPT';
            END IF;
            RETURN 'RANKED';
        END IF;
        RETURN CASE WHEN v_limited THEN 'REFUSED_ARCHIVE_PRO' ELSE 'PRACTICE' END;
    END IF;

    -- SERIES / SECTIONAL / PYQ / OTHER: the first submitted attempt is the ranked one
    SELECT EXISTS (SELECT 1 FROM public.test_attempts a
                    WHERE a.user_id = p_user AND a.mock_test_id = p_mock
                      AND (a.submitted_at IS NOT NULL OR a.status IN ('submitted', 'auto_submitted')))
      INTO v_submitted;
    IF v_submitted THEN
        RETURN CASE WHEN v_limited THEN 'REFUSED_REATTEMPT_PRO' ELSE 'PRACTICE' END;
    END IF;
    IF NOT v_limited THEN
        RETURN 'RANKED';
    END IF;

    IF v_kind = 'SERIES' THEN
        SELECT m.id INTO v_first
          FROM public.mock_tests m
         WHERE m.template_id = v_template AND m.status = 'published' AND m.medium IS NOT DISTINCT FROM v_medium
         ORDER BY m.published_at NULLS LAST, m.created_at, m.id
         LIMIT 1;
        IF v_first IS DISTINCT FROM p_mock THEN
            RETURN 'REFUSED_SERIES_PRO';
        END IF;
    ELSIF v_kind = 'SECTIONAL' THEN
        IF EXISTS (SELECT 1
                     FROM public.test_attempts a
                     JOIN public.mock_tests m2 ON m2.id = a.mock_test_id AND m2.id <> p_mock
                     JOIN public.mock_templates t2 ON t2.id = m2.template_id AND t2.mock_kind = 'SECTIONAL' AND t2.exam_id = v_exam
                    WHERE a.user_id = p_user
                      AND EXISTS (SELECT 1 FROM public.mock_sections s2
                                    JOIN public.mock_sections s1 ON s1.subject_id = s2.subject_id AND s1.mock_test_id = p_mock
                                   WHERE s2.mock_test_id = m2.id)) THEN
            RETURN 'REFUSED_SECTIONAL_LIMIT';
        END IF;
    ELSIF v_kind = 'PYQ' THEN
        IF EXISTS (SELECT 1
                     FROM public.test_attempts a
                     JOIN public.mock_tests m2 ON m2.id = a.mock_test_id AND m2.id <> p_mock
                     JOIN public.mock_templates t2 ON t2.id = m2.template_id AND t2.mock_kind = 'PYQ' AND t2.exam_id = v_exam
                    WHERE a.user_id = p_user) THEN
            RETURN 'REFUSED_PYQ_LIMIT';
        END IF;
    END IF;
    RETURN 'RANKED';
END
$$;
REVOKE ALL ON FUNCTION public.fn_mock_attempt_decision(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_mock_attempt_decision(uuid, uuid, timestamptz) TO service_role;

CREATE FUNCTION public.fn_mock_attempt_decisions(p_user uuid, p_mocks uuid[])
RETURNS TABLE (mock_id uuid, decision text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
    SELECT u.id, public.fn_mock_attempt_decision(p_user, u.id)
      FROM (SELECT DISTINCT x AS id FROM unnest(coalesce(p_mocks, '{}'::uuid[])) AS x WHERE x IS NOT NULL LIMIT 200) u;
$$;
REVOKE ALL ON FUNCTION public.fn_mock_attempt_decisions(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_mock_attempt_decisions(uuid, uuid[]) TO service_role;

-- A Topic Test start. The same topic started again within 2 minutes is the same start (a reload never costs a test).
CREATE FUNCTION public.fn_start_topic_test(p_user uuid, p_topic uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
    v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
    v_used integer;
    v_limited boolean;
BEGIN
    IF p_user IS NULL OR p_topic IS NULL THEN
        RAISE EXCEPTION 'TOPIC_TEST_BAD_INPUT: user and topic are required' USING ERRCODE = '22023';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('topic_test:' || p_user::text || ':' || v_today::text, 0));
    v_limited := public.fn_free_limited(p_user);
    SELECT count(*) INTO v_used FROM public.topic_test_starts WHERE user_id = p_user AND ist_date = v_today;
    IF EXISTS (SELECT 1 FROM public.topic_test_starts
                WHERE user_id = p_user AND topic_id = p_topic AND created_at > now() - interval '2 minutes') THEN
        RETURN jsonb_build_object('decision', 'OK', 'used', v_used, 'limit', CASE WHEN v_limited THEN 3 END, 'repeat', true);
    END IF;
    IF v_limited AND v_used >= 3 THEN
        RETURN jsonb_build_object('decision', 'TOPIC_LIMIT', 'used', v_used, 'limit', 3);
    END IF;
    INSERT INTO public.topic_test_starts (user_id, topic_id, ist_date) VALUES (p_user, p_topic, v_today);
    RETURN jsonb_build_object('decision', 'OK', 'used', v_used + 1, 'limit', CASE WHEN v_limited THEN 3 END);
END
$$;
REVOKE ALL ON FUNCTION public.fn_start_topic_test(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_start_topic_test(uuid, uuid) TO service_role;

-- ------------------------------------------------------------------ the switch: the Owner's own session, audited
CREATE FUNCTION public.fn_set_free_limits_enabled(p_enabled boolean)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    v_actor uuid := auth.uid();
    v_old boolean;
BEGIN
    IF p_enabled IS NULL THEN
        RAISE EXCEPTION 'FREE_LIMITS_BAD_INPUT: true or false' USING ERRCODE = '22023';
    END IF;
    IF NOT public.fn_is_owner() THEN
        RAISE EXCEPTION 'NOT_OWNER: only the Owner can change Free limits' USING ERRCODE = '42501';
    END IF;
    SELECT s.free_limits_enabled INTO v_old FROM public.access_settings s WHERE s.id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'FREE_LIMITS_NO_SETTINGS: access_settings has no row' USING ERRCODE = 'P0002';
    END IF;
    IF v_old = p_enabled THEN
        RETURN jsonb_build_object('ok', true, 'enabled', p_enabled, 'changed', false);
    END IF;
    UPDATE public.access_settings SET free_limits_enabled = p_enabled, updated_at = now(), updated_by = v_actor WHERE id;
    INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value, reason)
    VALUES (v_actor, coalesce((SELECT u.email FROM auth.users u WHERE u.id = v_actor), ''), 'FREE_LIMITS_SET', 'access_settings',
            'free_limits_enabled', jsonb_build_object('free_limits_enabled', v_old), jsonb_build_object('free_limits_enabled', p_enabled),
            'Owner switch (MOCK-RULES 2a)');
    RETURN jsonb_build_object('ok', true, 'enabled', p_enabled, 'changed', true);
END
$$;
REVOKE ALL ON FUNCTION public.fn_set_free_limits_enabled(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_set_free_limits_enabled(boolean) TO authenticated;

-- ------------------------------------------------------------------ the attempt trigger (replaces the 065 body)
CREATE OR REPLACE FUNCTION public.trg_enforce_mock_attempt_lifecycle()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
    v_kind text;
    v_decision text;
    v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
    NEW.is_practice := false;                 -- only this trigger sets it, from the decision below
    IF NEW.mock_test_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT tpl.mock_kind INTO v_kind
      FROM public.mock_tests mt JOIN public.mock_templates tpl ON tpl.id = mt.template_id
     WHERE mt.id = NEW.mock_test_id;

    IF v_kind = 'CA10' THEN
        -- today's per-day rule, unchanged (R7): one submitted attempt per IST day, one in progress
        PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text || ':' || NEW.mock_test_id::text || ':' || v_today::text, 0));
        IF EXISTS (SELECT 1 FROM public.test_attempts
                    WHERE user_id = NEW.user_id AND mock_test_id = NEW.mock_test_id
                      AND (started_at AT TIME ZONE 'Asia/Kolkata')::date = v_today
                      AND (submitted_at IS NOT NULL OR status IN ('submitted', 'auto_submitted'))) THEN
            RAISE EXCEPTION 'MOCK_OCCURRENCE_ALREADY_SUBMITTED: an attempt for this scheduled occurrence (%, IST) was already submitted', v_today
                USING ERRCODE = '23505';
        END IF;
    ELSE
        PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text || ':' || NEW.mock_test_id::text, 0));
        v_decision := public.fn_mock_attempt_decision(NEW.user_id, NEW.mock_test_id, now());
        IF v_decision = 'REFUSED_ONE_ATTEMPT' THEN
            RAISE EXCEPTION 'REFUSED_ONE_ATTEMPT: today''s Daily Mock was already submitted (%, IST)', v_today USING ERRCODE = '23505';
        ELSIF v_decision LIKE 'REFUSED_%' THEN
            RAISE EXCEPTION '%: this attempt needs Pro or is over the Free limit', v_decision USING ERRCODE = '42501';
        END IF;
        NEW.is_practice := (v_decision = 'PRACTICE');
    END IF;

    -- one in-progress attempt per student and mock (practice included); per IST day for DAILY / CA10, as before
    IF NEW.status = 'in_progress' AND NEW.submitted_at IS NULL THEN
        IF EXISTS (SELECT 1 FROM public.test_attempts
                    WHERE user_id = NEW.user_id AND mock_test_id = NEW.mock_test_id
                      AND status = 'in_progress' AND submitted_at IS NULL
                      AND (v_kind IS DISTINCT FROM 'DAILY' AND v_kind IS DISTINCT FROM 'CA10'
                           OR (started_at AT TIME ZONE 'Asia/Kolkata')::date = v_today)) THEN
            RAISE EXCEPTION 'ACTIVE_ATTEMPT_EXISTS: an in-progress attempt already exists for this mock test'
                USING ERRCODE = '23505';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_enforce_mock_attempt_lifecycle() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------ drills: Free-limited = the latest 20 mistakes (R9)
CREATE OR REPLACE FUNCTION public.fn_generate_mistake_drill(p_vault_ids uuid[], p_topic_id uuid DEFAULT NULL::uuid, p_cognitive_type_id text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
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

    -- 193 MOCK-RULES 2a (R9): Free-limited students drill only their latest 20 mistakes
    IF public.fn_free_limited(v_user_id) AND EXISTS (
        SELECT 1 FROM unnest(v_ids) AS i(id)
         WHERE i.id NOT IN (SELECT w.id FROM public.user_mistake_vault w
                             WHERE w.user_id = v_user_id AND w.total_mistakes_count >= 1
                             ORDER BY w.last_mistake_at DESC NULLS LAST, w.id
                             LIMIT 20)) THEN
        RETURN jsonb_build_object('success', false, 'code', 'FREE_WINDOW', 'error', 'Free drills use your latest 20 mistakes.');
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
-- (CREATE OR REPLACE keeps the 085 grants: EXECUTE authenticated only; PUBLIC, anon and service_role revoked)
