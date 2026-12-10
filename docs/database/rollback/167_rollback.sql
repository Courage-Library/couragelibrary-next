-- =====================================================================================================================
-- Rollback for 167 SECURITY-HARDENING (supabase/migrations/20261210000167_security_hardening.sql).
-- ROLLBACK-CHAIN: run first: none
-- Restores, byte-exactly from the earlier migration text (md5(prosrc) = 167's preflight pins):
--   fn_find_or_create_battle_room (3-arg) / fn_memory_lock_add / fn_memory_lock_answer  ← 147
--   fn_check_practice_answer ← 143 · fn_public_hindi_question_count ← 145 · fn_mock_test_published ← 146
--   fn_qf_enforce_question_version_integrity / _question_child_integrity / _authoring_integrity ← 063 (the QA-fixture
--   purge exemption removed: every delete of an IN_REVIEW / APPROVED / PUBLISHED / SUPERSEDED row is refused again)
-- CREATE OR REPLACE keeps each ACL, class and search_path. Then drops the purge function and the four 167 helpers
-- (nothing references them any more), re-grants anon SELECT on questions / question_sources / exam_question_mappings,
-- restores the two read policies ("(is_active = true)") and drops "topics: admin/staff read" (they referenced the
-- column), drops the flag guard trigger + function, the check and the column canonical_taxonomy_nodes.is_qa_fixture,
-- and REMOVES app_metadata.qa_fixture_access from every user that carries it (only the 3 QA identities did; 167's
-- preflight refused any other) + ONE audit row QA_FIXTURE_ACCESS_REVOKE. A QA fixture purge already done is NOT undone
-- (its rows are gone; its QA_FIXTURE_PURGE audit rows stay). WARNING: with the 167 app code deployed,
-- /memory-lock/session calls fn_memory_lock_servable_ids — after this rollback it fails closed (an empty session) until
-- the app is rolled back too; QA journeys lose fixture-mock access (the app refuses fixture mocks without the flag) and
-- their delete falls back to archiving (scripts/e2e/_e2e-fixture-mock.cjs: no purge function → archive only).
-- Run through scripts/db/apply-migration.cjs (no BEGIN / COMMIT here).
-- =====================================================================================================================

CREATE OR REPLACE FUNCTION public.fn_find_or_create_battle_room(p_topic_id uuid DEFAULT NULL::uuid, p_is_private boolean DEFAULT false, p_access_tier text DEFAULT 'FREE'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_user_id UUID := auth.uid();
    v_room_id UUID;
    v_room_code TEXT;
    v_q_ids UUID[];
    v_is_pro BOOLEAN := false;
BEGIN
    IF v_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Authentication required');
    END IF;

    -- PAY-1 B3 (147, owner decision 6): FREE arenas only for now; the tier never comes from the client
    IF p_access_tier IS DISTINCT FROM 'FREE' THEN
        RETURN jsonb_build_object('success', false, 'error', 'This battle arena is not available');
    END IF;

    -- Ensure initial user_battle_stats exists
    INSERT INTO public.user_battle_stats (user_id)
    VALUES (v_user_id)
    ON CONFLICT (user_id) DO NOTHING;

    -- If public matchmaking, attempt to find an open waiting room
    IF NOT p_is_private THEN
        SELECT id, room_code INTO v_room_id, v_room_code
        FROM public.quiz_battle_rooms
        WHERE status = 'WAITING'
          AND is_private = false
          AND access_tier = p_access_tier
          AND (p_topic_id IS NULL AND topic_id IS NULL OR topic_id = p_topic_id)
          AND created_by_user_id != v_user_id
        ORDER BY created_at ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED;

        IF FOUND THEN
            -- Join this room
            INSERT INTO public.quiz_battle_participants (room_id, user_id, is_ready)
            VALUES (v_room_id, v_user_id, true)
            ON CONFLICT (room_id, user_id) DO NOTHING;

            -- Transition room to READY and start countdown
            UPDATE public.quiz_battle_rooms
            SET status = 'COUNTDOWN',
                current_round = 1,
                round_started_at = now() + INTERVAL '5 seconds',
                round_ends_at = now() + INTERVAL '5 seconds' + (time_per_question_seconds * INTERVAL '1 second'),
                updated_at = now()
            WHERE id = v_room_id;

            RETURN jsonb_build_object(
                'success', true,
                'room_id', v_room_id,
                'room_code', v_room_code,
                'action', 'JOINED',
                'status', 'COUNTDOWN',
                'countdown_seconds', 5
            );
        END IF;
    END IF;

    -- Strict question pool selection: If topic requested, must have >= 3 questions in topic
    IF p_topic_id IS NOT NULL THEN
        SELECT array_agg(id) INTO v_q_ids
        FROM (
            SELECT id FROM public.questions
            WHERE status = 'published'
          AND EXISTS (SELECT 1 FROM public.question_versions sv WHERE sv.question_id = questions.id AND sv.is_current AND public.fn_qf_version_is_servable(sv.id))
              AND canonical_topic_id = p_topic_id
            ORDER BY random()
            LIMIT 5
        ) q_sample;

        IF v_q_ids IS NULL OR array_length(v_q_ids, 1) < 3 THEN
            RETURN jsonb_build_object('success', false, 'error', 'Insufficient active questions available for requested topic');
        END IF;
    ELSE
        -- Global / random battle pool
        SELECT array_agg(id) INTO v_q_ids
        FROM (
            SELECT id FROM public.questions
            WHERE status = 'published'
          AND EXISTS (SELECT 1 FROM public.question_versions sv WHERE sv.question_id = questions.id AND sv.is_current AND public.fn_qf_version_is_servable(sv.id))
            ORDER BY random()
            LIMIT 5
        ) q_global;

        IF v_q_ids IS NULL OR array_length(v_q_ids, 1) < 3 THEN
            RETURN jsonb_build_object('success', false, 'error', 'Insufficient active questions available in global pool');
        END IF;
    END IF;

    -- Generate cryptographically safe 6-char room code
    v_room_code := upper(substring(replace(gen_random_uuid()::text, '-', '') from 1 for 6));

    INSERT INTO public.quiz_battle_rooms (
        room_code, battle_type, topic_id, created_by_user_id,
        is_private, access_tier, max_participants, total_rounds, time_per_question_seconds,
        question_ids, status
    ) VALUES (
        v_room_code, '1v1', p_topic_id, v_user_id,
        p_is_private, p_access_tier, 2, array_length(v_q_ids, 1), 15,
        v_q_ids, 'WAITING'
    ) RETURNING id INTO v_room_id;

    INSERT INTO public.quiz_battle_participants (room_id, user_id, is_ready)
    VALUES (v_room_id, v_user_id, true);

    RETURN jsonb_build_object(
        'success', true,
        'room_id', v_room_id,
        'room_code', v_room_code,
        'action', 'CREATED',
        'status', 'WAITING'
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_memory_lock_add(p_question_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_block text;   -- PAY-1 B2b
    v_uid   uuid := auth.uid();
    v_topic uuid;
    v_ok    boolean;
    v_rows  integer;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_SIGNED_IN');
    END IF;
    -- PAY-1 B3 (147, owner decision 9): Memory Lock is the MEMORY_LOCK feature of the central check
    IF NOT public.fn_access_allowed('FEATURE', 'MEMORY_LOCK') THEN
        RETURN jsonb_build_object('success', false, 'code', 'PRO_REQUIRED');
    END IF;
    IF p_question_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT');
    END IF;
    SELECT q.canonical_topic_id,
           EXISTS (SELECT 1 FROM public.question_versions v WHERE v.question_id = q.id AND v.is_current AND v.lifecycle_status = 'PUBLISHED' AND public.fn_qf_version_is_servable(v.id))
      INTO v_topic, v_ok
      FROM public.questions q WHERE q.id = p_question_id AND q.status = 'published';
    IF v_ok IS NOT TRUE THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;
    -- PAY-1 B2b (paths D / F, D2 + E1 = b): never the key of a question in the caller's own open attempt, nor of one
    -- reserved for a PRO mock (whatever the paywall switch)
    v_block := public.fn_answer_blocked(v_uid, p_question_id);
    IF v_block IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'code', v_block);
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('memory_lock_add:' || v_uid::text, 0));
    IF EXISTS (SELECT 1 FROM public.user_mistake_vault WHERE user_id = v_uid AND question_id = p_question_id) THEN
        RETURN jsonb_build_object('success', true, 'code', 'ALREADY_ADDED');
    END IF;
    IF (SELECT count(*) FROM public.user_mistake_vault WHERE user_id = v_uid AND ml_source = 'manual' AND created_at > pg_catalog.now() - interval '1 day') >= 100 THEN
        RETURN jsonb_build_object('success', false, 'code', 'RATE_LIMITED');
    END IF;
    INSERT INTO public.user_mistake_vault (user_id, question_id, topic_id, total_mistakes_count, ml_source)
    VALUES (v_uid, p_question_id, v_topic, 0, 'manual')
    ON CONFLICT (user_id, question_id) DO NOTHING;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RETURN jsonb_build_object('success', true, 'code', CASE WHEN v_rows = 1 THEN 'ADDED' ELSE 'ALREADY_ADDED' END);
END
$function$;

CREATE OR REPLACE FUNCTION public.fn_memory_lock_answer(p_question_version_id uuid, p_selected_option_key text, p_time_taken_ms integer, p_session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_block text;   -- PAY-1 B2b
    v_uid      uuid := auth.uid();
    v_today    date := public.fn_ml_ist_today();
    v_qid      uuid;
    v_lang     text;
    v_item     record;
    v_prev     record;
    v_key      text;
    v_expl     text;
    v_correct  boolean;
    v_answer   uuid;
    v_exam     date;
    v_interval integer;
    v_days     integer;
    v_cap      integer;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_SIGNED_IN');
    END IF;
    -- PAY-1 B3 (147, owner decision 9): Memory Lock is the MEMORY_LOCK feature of the central check
    IF NOT public.fn_access_allowed('FEATURE', 'MEMORY_LOCK') THEN
        RETURN jsonb_build_object('success', false, 'code', 'PRO_REQUIRED');
    END IF;
    IF p_question_version_id IS NULL OR p_session_id IS NULL
       OR (p_selected_option_key IS NOT NULL AND p_selected_option_key NOT IN ('A', 'B', 'C', 'D'))
       OR (p_time_taken_ms IS NOT NULL AND (p_time_taken_ms < 0 OR p_time_taken_ms > 3600000)) THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT');
    END IF;

    SELECT v.question_id, v.language INTO v_qid, v_lang
      FROM public.question_versions v
      JOIN public.questions q ON q.id = v.question_id
     WHERE v.id = p_question_version_id AND v.lifecycle_status = 'PUBLISHED' AND v.is_current AND q.status = 'published';
    IF v_qid IS NULL OR NOT public.fn_qf_version_is_servable(p_question_version_id) THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;
    -- PAY-1 B2b (paths D / F, D2 + E1 = b): never the key of a question in the caller's own open attempt, nor of one
    -- reserved for a PRO mock (whatever the paywall switch)
    v_block := public.fn_answer_blocked(v_uid, v_qid);
    IF v_block IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'code', v_block);
    END IF;

    -- serialise this user's answers (shared with topic practice: one rate limit, exact idempotency)
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('practice_answers:' || v_uid::text, 0));

    SELECT * INTO v_item FROM public.user_mistake_vault WHERE user_id = v_uid AND question_id = v_qid FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_IN_MEMORY_LOCK');
    END IF;

    SELECT a.correct_option_key, a.explanation_md INTO v_key, v_expl FROM public.question_answers a WHERE a.question_version_id = p_question_version_id;
    IF v_key IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;

    -- idempotent per (session, version): a retried call returns the stored result and the CURRENT schedule, no 2nd step
    SELECT * INTO v_prev FROM public.practice_answers WHERE user_id = v_uid AND set_id = p_session_id AND question_version_id = p_question_version_id;
    IF FOUND THEN
        RETURN jsonb_build_object('success', true, 'code', 'CHECKED', 'idempotent', true, 'is_correct', v_prev.is_correct,
            'correct_option_key', v_key, 'explanation_md', v_expl,
            'due_on', (v_item.ml_due_at AT TIME ZONE 'Asia/Kolkata')::date, 'interval_days', v_item.ml_interval_days, 'state', v_item.ml_state);
    END IF;
    IF (SELECT count(*) FROM public.practice_answers WHERE user_id = v_uid AND answered_at > pg_catalog.now() - interval '1 minute') >= 30
       OR (SELECT count(*) FROM public.practice_answers WHERE user_id = v_uid AND answered_at > pg_catalog.now() - interval '1 day') >= 1500 THEN
        RETURN jsonb_build_object('success', false, 'code', 'RATE_LIMITED');
    END IF;

    v_correct := p_selected_option_key IS NOT NULL AND p_selected_option_key = v_key;
    INSERT INTO public.practice_answers (user_id, question_id, question_version_id, selected_option_key, is_correct, time_taken_ms, set_id, mode, language)
    VALUES (v_uid, v_qid, p_question_version_id, p_selected_option_key, v_correct, p_time_taken_ms, p_session_id, 'MEMORY_LOCK',
            CASE WHEN v_lang IN ('en', 'hi') THEN v_lang ELSE 'en' END)
    RETURNING id INTO v_answer;

    IF v_correct THEN
        IF v_item.ml_last_advance_on IS DISTINCT FROM v_today THEN            -- one step per IST calendar day
            v_interval := public.fn_ml_next_step(v_item.ml_interval_days);
            SELECT o.exam_date INTO v_exam FROM public.user_onboarding o WHERE o.user_id = v_uid;
            IF v_exam IS NOT NULL AND v_exam >= v_today THEN
                v_cap := GREATEST(1, (v_exam - v_today) / 2);
                v_interval := LEAST(v_interval, v_cap);
            END IF;
            v_days := v_item.ml_consecutive_correct_days + 1;
            UPDATE public.user_mistake_vault
               SET ml_interval_days = v_interval,
                   ml_consecutive_correct_days = v_days,
                   ml_state = CASE WHEN v_days >= 2 AND v_interval >= 7 THEN 'locked' WHEN v_days >= 1 THEN 'review' ELSE 'learning' END,
                   ml_last_result = 'correct', ml_last_reviewed_at = pg_catalog.now(), ml_last_advance_on = v_today,
                   ml_due_at = public.fn_ml_day_start(v_today + v_interval), updated_at = pg_catalog.now()
             WHERE id = v_item.id;
        ELSE
            UPDATE public.user_mistake_vault SET ml_last_result = 'correct', ml_last_reviewed_at = pg_catalog.now(), updated_at = pg_catalog.now() WHERE id = v_item.id;
        END IF;
    ELSE
        -- the canonical mistake writer; the vault trigger applies the wrong step (interval 1, lapses + 1)
        PERFORM public.fn_record_mistake_occurrence(v_uid, v_qid, 'MEMORY_LOCK', v_answer, NULL,
            CASE WHEN p_time_taken_ms IS NULL THEN NULL ELSE p_time_taken_ms / 1000 END, 'UNCLASSIFIED', 50, p_question_version_id, NULL);
    END IF;

    SELECT * INTO v_item FROM public.user_mistake_vault WHERE id = v_item.id;
    RETURN jsonb_build_object('success', true, 'code', 'CHECKED', 'idempotent', false, 'is_correct', v_correct,
        'correct_option_key', v_key, 'explanation_md', v_expl,
        'due_on', (v_item.ml_due_at AT TIME ZONE 'Asia/Kolkata')::date, 'interval_days', v_item.ml_interval_days, 'state', v_item.ml_state);
END
$function$;

CREATE OR REPLACE FUNCTION public.fn_check_practice_answer(p_question_version_id uuid, p_selected_option_key text, p_time_taken_ms integer, p_set_id uuid, p_mode text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_block text;   -- PAY-1 B2b
    v_uid      uuid := auth.uid();
    v_qid      uuid;
    v_lang     text;
    v_key      text;
    v_expl     text;
    v_prev     public.practice_answers%ROWTYPE;
    v_id       uuid;
    v_correct  boolean;
    v_mistake  jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_SIGNED_IN');
    END IF;
    IF p_question_version_id IS NULL OR p_set_id IS NULL OR p_mode IS NULL OR p_mode NOT IN ('TOPIC', 'DIAGNOSTIC')
       OR (p_selected_option_key IS NOT NULL AND p_selected_option_key NOT IN ('A', 'B', 'C', 'D'))
       OR (p_time_taken_ms IS NOT NULL AND (p_time_taken_ms < 0 OR p_time_taken_ms > 3600000)) THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT');
    END IF;

    SELECT v.question_id, v.language INTO v_qid, v_lang
      FROM public.question_versions v
      JOIN public.questions q ON q.id = v.question_id
     WHERE v.id = p_question_version_id
       AND v.lifecycle_status = 'PUBLISHED'
       AND v.is_current
       AND q.status = 'published';
    IF v_qid IS NULL OR NOT public.fn_qf_version_is_servable(p_question_version_id) THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;
    -- PAY-1 B2b (paths D / F, D2 + E1 = b): never the key of a question in the caller's own open attempt, nor of one
    -- reserved for a PRO mock (whatever the paywall switch)
    v_block := public.fn_answer_blocked(v_uid, v_qid);
    IF v_block IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'code', v_block);
    END IF;

    -- serialise this user's answers (rate-limit counts and the per-set idempotency check stay exact)
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('practice_answers:' || v_uid::text, 0));

    SELECT * INTO v_prev FROM public.practice_answers
     WHERE user_id = v_uid AND set_id = p_set_id AND question_version_id = p_question_version_id;
    IF NOT FOUND THEN
        IF (SELECT count(*) FROM public.practice_answers WHERE user_id = v_uid AND answered_at > now() - interval '1 minute') >= 30
           OR (SELECT count(*) FROM public.practice_answers WHERE user_id = v_uid AND answered_at > now() - interval '1 day') >= 1500 THEN
            RETURN jsonb_build_object('success', false, 'code', 'RATE_LIMITED');
        END IF;
    END IF;

    SELECT a.correct_option_key, a.explanation_md INTO v_key, v_expl
      FROM public.question_answers a WHERE a.question_version_id = p_question_version_id;
    IF v_key IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;

    IF v_prev.id IS NOT NULL THEN
        -- repeat within the same set: the stored result, no second row (no re-answer farming)
        RETURN jsonb_build_object('success', true, 'code', 'ALREADY_ANSWERED', 'practice_answer_id', v_prev.id,
            'question_id', v_prev.question_id, 'is_correct', v_prev.is_correct, 'selected_option_key', v_prev.selected_option_key,
            'correct_option_key', v_key, 'explanation_md', v_expl);
    END IF;

    v_correct := p_selected_option_key IS NOT NULL AND p_selected_option_key = v_key;
    INSERT INTO public.practice_answers (user_id, question_id, question_version_id, selected_option_key, is_correct, time_taken_ms, set_id, mode, language)
    VALUES (v_uid, v_qid, p_question_version_id, p_selected_option_key, v_correct, p_time_taken_ms, p_set_id, p_mode, v_lang)
    RETURNING id INTO v_id;

    -- a wrong (or skipped) answer goes to the canonical Mistake Vault through its canonical writer, in this same
    -- transaction (vault upsert + occurrence with lineage: source_reference_id = this practice answer)
    IF NOT v_correct THEN
        v_mistake := public.fn_record_mistake_occurrence(
            v_uid, v_qid,
            CASE p_mode WHEN 'DIAGNOSTIC' THEN 'DIAGNOSTIC_ASSESSMENT' ELSE 'CUSTOM_PRACTICE' END,
            v_id,
            (SELECT o.id FROM public.question_options o WHERE o.question_version_id = p_question_version_id AND o.option_key = p_selected_option_key),
            CASE WHEN p_time_taken_ms IS NULL THEN NULL ELSE (p_time_taken_ms / 1000) END,
            'UNCLASSIFIED', 50, p_question_version_id, NULL);
    END IF;

    RETURN jsonb_build_object('success', true, 'code', 'CHECKED', 'practice_answer_id', v_id, 'question_id', v_qid,
        'is_correct', v_correct, 'selected_option_key', p_selected_option_key, 'correct_option_key', v_key, 'explanation_md', v_expl,
        'saved_to_mistakes', coalesce((v_mistake ->> 'success')::boolean, false));
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_public_hindi_question_count()
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT count(*)::integer
      FROM public.question_versions qv
      JOIN public.questions q ON q.id = qv.question_id
     WHERE qv.language = 'hi'
       AND qv.lifecycle_status = 'PUBLISHED'
       AND qv.is_current = true
       AND q.status = 'published';
$$;

CREATE OR REPLACE FUNCTION public.fn_mock_test_published(p_mock_test_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT EXISTS (SELECT 1 FROM public.mock_tests mt WHERE mt.id = p_mock_test_id AND mt.status = 'published');
$$;

CREATE OR REPLACE FUNCTION public.fn_qf_enforce_question_version_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_qf_write BOOLEAN := COALESCE(current_setting('app.qf_lifecycle_write', true), '') = 'on';
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.lifecycle_status <> 'DRAFT' AND NOT v_qf_write THEN
            RAISE EXCEPTION 'QF_LIFECYCLE_VIOLATION: new question versions must start as DRAFT';
        END IF;
        RETURN NEW;
    END IF;

    IF TG_OP = 'DELETE' THEN
        IF OLD.lifecycle_status IN ('IN_REVIEW', 'APPROVED', 'PUBLISHED', 'SUPERSEDED') THEN
            RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: % version % cannot be deleted', OLD.lifecycle_status, OLD.id;
        END IF;
        RETURN OLD;
    END IF;

    -- UPDATE
    IF NEW.lifecycle_status IS DISTINCT FROM OLD.lifecycle_status AND NOT v_qf_write THEN
        RAISE EXCEPTION 'QF_LIFECYCLE_VIOLATION: lifecycle_status may only change through Question Factory functions';
    END IF;

    IF OLD.lifecycle_status NOT IN ('DRAFT', 'CHANGES_REQUESTED') THEN
        IF NEW.question_id IS DISTINCT FROM OLD.question_id
           OR NEW.version_number IS DISTINCT FROM OLD.version_number
           OR NEW.question_text IS DISTINCT FROM OLD.question_text
           OR NEW.difficulty IS DISTINCT FROM OLD.difficulty
           OR NEW.language IS DISTINCT FROM OLD.language
           OR NEW.options_type IS DISTINCT FROM OLD.options_type
           OR NEW.question_image_url IS DISTINCT FROM OLD.question_image_url
           OR NEW.content_checksum IS DISTINCT FROM OLD.content_checksum THEN
            RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: content of % version % is frozen', OLD.lifecycle_status, OLD.id;
        END IF;
    END IF;

    IF OLD.lifecycle_status IN ('PUBLISHED', 'SUPERSEDED') THEN
        IF NEW.published_at IS DISTINCT FROM OLD.published_at THEN
            RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: % version % is frozen', OLD.lifecycle_status, OLD.id;
        END IF;
        IF NEW.is_current IS DISTINCT FROM OLD.is_current AND NOT v_qf_write THEN
            RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: is_current of % version % changes only via fn_publish_question_version', OLD.lifecycle_status, OLD.id;
        END IF;
        IF NEW.lifecycle_status IS DISTINCT FROM OLD.lifecycle_status
           AND NOT (OLD.lifecycle_status = 'PUBLISHED' AND NEW.lifecycle_status = 'SUPERSEDED') THEN
            RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: % -> % is not allowed', OLD.lifecycle_status, NEW.lifecycle_status;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_qf_enforce_question_child_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_old_state TEXT;
    v_new_state TEXT;
BEGIN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        SELECT lifecycle_status INTO v_old_state FROM public.question_versions WHERE id = OLD.question_version_id;
    END IF;
    IF TG_OP IN ('UPDATE', 'INSERT') THEN
        SELECT lifecycle_status INTO v_new_state FROM public.question_versions WHERE id = NEW.question_version_id;
    END IF;

    IF TG_OP = 'DELETE' THEN
        IF v_old_state IN ('IN_REVIEW', 'APPROVED', 'PUBLISHED', 'SUPERSEDED') THEN
            RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: % rows of a % version cannot be deleted', TG_TABLE_NAME, v_old_state;
        END IF;
        RETURN OLD;
    END IF;

    IF (v_old_state IS NOT NULL AND v_old_state NOT IN ('DRAFT', 'CHANGES_REQUESTED'))
       OR (v_new_state IS NOT NULL AND v_new_state NOT IN ('DRAFT', 'CHANGES_REQUESTED')) THEN
        RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: % rows of a % version are frozen', TG_TABLE_NAME, COALESCE(v_new_state, v_old_state);
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_qf_enforce_authoring_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_state TEXT;
    v_qf_write BOOLEAN := COALESCE(current_setting('app.qf_lifecycle_write', true), '') = 'on';
    v_fk_nulling_only BOOLEAN;
BEGIN
    SELECT lifecycle_status INTO v_state FROM public.question_versions WHERE id = OLD.version_id;

    IF TG_OP = 'DELETE' THEN
        IF v_state IN ('IN_REVIEW', 'APPROVED', 'PUBLISHED', 'SUPERSEDED') THEN
            RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: authoring record of a % version cannot be deleted', v_state;
        END IF;
        RETURN OLD;
    END IF;

    v_fk_nulling_only :=
        NEW.version_id = OLD.version_id
        AND NEW.origin IS NOT DISTINCT FROM OLD.origin
        AND NEW.contract_version IS NOT DISTINCT FROM OLD.contract_version
        AND NEW.context_hash IS NOT DISTINCT FROM OLD.context_hash
        AND NEW.authoring_metadata IS NOT DISTINCT FROM OLD.authoring_metadata
        AND NEW.reviewed_at IS NOT DISTINCT FROM OLD.reviewed_at
        AND NEW.review_notes IS NOT DISTINCT FROM OLD.review_notes
        AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at
        AND (NEW.created_by IS NOT DISTINCT FROM OLD.created_by OR NEW.created_by IS NULL)
        AND (NEW.reviewed_by IS NOT DISTINCT FROM OLD.reviewed_by OR NEW.reviewed_by IS NULL)
        AND (NEW.import_batch_id IS NOT DISTINCT FROM OLD.import_batch_id OR NEW.import_batch_id IS NULL);
    IF v_fk_nulling_only THEN
        RETURN NEW;
    END IF;

    IF v_state IN ('PUBLISHED', 'SUPERSEDED') THEN
        RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: authoring/review record of % version % is frozen', v_state, OLD.version_id;
    END IF;
    IF NOT v_qf_write AND (
        NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
        OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
        OR NEW.review_notes IS DISTINCT FROM OLD.review_notes
    ) THEN
        RAISE EXCEPTION 'QF_LIFECYCLE_VIOLATION: review fields change only through Question Factory functions';
    END IF;
    IF NEW.version_id IS DISTINCT FROM OLD.version_id
       OR NEW.origin IS DISTINCT FROM OLD.origin
       OR NEW.contract_version IS DISTINCT FROM OLD.contract_version
       OR NEW.context_hash IS DISTINCT FROM OLD.context_hash
       OR NEW.import_batch_id IS DISTINCT FROM OLD.import_batch_id
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: provenance of version % is immutable', OLD.version_id;
    END IF;
    RETURN NEW;
END;
$$;

DROP FUNCTION public.fn_qa_fixture_purge_questions(uuid[], text);
DROP FUNCTION public.fn_memory_lock_servable_ids(uuid, uuid[]);
DROP FUNCTION public.fn_question_encountered(uuid, uuid);
DROP FUNCTION public.fn_question_student_visible(uuid);
DROP FUNCTION public.fn_qa_fixture_question_purgeable(uuid);

GRANT SELECT ON public.questions TO anon;
GRANT SELECT ON public.question_sources TO anon;
GRANT SELECT ON public.exam_question_mappings TO anon;

DROP POLICY "topics: admin/staff read" ON public.topics;
DROP POLICY "Public read topics" ON public.topics;
CREATE POLICY "Public read topics" ON public.topics
    FOR SELECT USING (is_active = true);
DROP POLICY "Public candidates can view active canonical taxonomy nodes" ON public.canonical_taxonomy_nodes;
CREATE POLICY "Public candidates can view active canonical taxonomy nodes"
    ON public.canonical_taxonomy_nodes
    FOR SELECT
    USING (is_active = true);

DROP TRIGGER trg_guard_taxonomy_qa_fixture_flag ON public.canonical_taxonomy_nodes;
DROP FUNCTION public.fn_guard_taxonomy_qa_fixture_flag();
ALTER TABLE public.canonical_taxonomy_nodes DROP CONSTRAINT canonical_taxonomy_nodes_qa_fixture_internal_check;
ALTER TABLE public.canonical_taxonomy_nodes DROP COLUMN is_qa_fixture;

DO $qa_flag_off$
DECLARE
    v_ids uuid[];
BEGIN
    SELECT array_agg(id ORDER BY id) INTO v_ids FROM auth.users WHERE raw_app_meta_data ? 'qa_fixture_access';
    UPDATE auth.users SET raw_app_meta_data = raw_app_meta_data - 'qa_fixture_access' WHERE id = ANY (v_ids);
    INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value, reason)
    VALUES (NULL, 'rollback-167', 'QA_FIXTURE_ACCESS_REVOKE', 'auth.users', NULL,
            jsonb_build_object('flag', 'app_metadata.qa_fixture_access', 'user_ids', to_jsonb(coalesce(v_ids, '{}'::uuid[]))), NULL,
            'Rollback of 167 SECURITY-HARDENING: the QA fixture access flag removed');
END
$qa_flag_off$;

DO $proof$
BEGIN
    IF md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_find_or_create_battle_room(uuid,boolean,text)'::regprocedure)) <> 'edc1e0263658f0afa584845bf2f4dfea'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_memory_lock_add(uuid)'::regprocedure)) <> '27c0ba7e997de3bd8a7cf3481c7bd990'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_memory_lock_answer(uuid,text,integer,uuid)'::regprocedure)) <> 'a9a5c6321f29d4459b342c6dd32fc2c2'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_check_practice_answer(uuid,text,integer,uuid,text)'::regprocedure)) <> '611368d6467b6311dee67b5e400c52af'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_public_hindi_question_count()'::regprocedure)) <> 'f070ec5545570bcab7f71773b6f240c3'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_mock_test_published(uuid)'::regprocedure)) <> '6dd6065a44053dec97dd1615b0270558' THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_ROLLBACK_PROOF: a function is not its earlier definition';
    END IF;
    IF md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_qf_enforce_question_version_integrity()'::regprocedure)) <> 'f67b64b9b12a1ebef1410e7e0d280369'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_qf_enforce_question_child_integrity()'::regprocedure)) <> '6ffbb2ddc3a782b1cc61dee2bcf5f76f'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_qf_enforce_authoring_integrity()'::regprocedure)) <> 'c869ac54251ed759296e590c0675e87e' THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_ROLLBACK_PROOF: a delete-guard trigger function is not its 063 definition';
    END IF;
    IF to_regprocedure('public.fn_question_student_visible(uuid)') IS NOT NULL
       OR to_regprocedure('public.fn_qa_fixture_purge_questions(uuid[],text)') IS NOT NULL
       OR to_regprocedure('public.fn_qa_fixture_question_purgeable(uuid)') IS NOT NULL
       OR to_regprocedure('public.fn_guard_taxonomy_qa_fixture_flag()') IS NOT NULL
       OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'canonical_taxonomy_nodes' AND column_name = 'is_qa_fixture')
       OR NOT has_table_privilege('anon', 'public.questions', 'SELECT')
       OR NOT has_table_privilege('anon', 'public.question_sources', 'SELECT')
       OR NOT has_table_privilege('anon', 'public.exam_question_mappings', 'SELECT')
       OR (SELECT qual FROM pg_policies WHERE schemaname = 'public' AND tablename = 'canonical_taxonomy_nodes' AND policyname = 'Public candidates can view active canonical taxonomy nodes') IS DISTINCT FROM '(is_active = true)'
       OR (SELECT qual FROM pg_policies WHERE schemaname = 'public' AND tablename = 'topics' AND policyname = 'Public read topics') IS DISTINCT FROM '(is_active = true)'
       OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'topics' AND policyname = 'topics: admin/staff read')
       OR EXISTS (SELECT 1 FROM auth.users WHERE raw_app_meta_data ? 'qa_fixture_access') THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_ROLLBACK_PROOF: helpers / purge function / column / grants / policies / flag not restored';
    END IF;
END
$proof$;
