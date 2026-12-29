-- =====================================================================================================================
-- 194 PASSAGE-GROUPS P2b (owner 29 Dec 2026; Step 0 docs/ops/PASSAGE_GROUPS_P2B_STEP0.md, owner answers §10; mockup
--   "P2b · Practice" approved 29 Dec). Students may now PRACTISE a reading / cloze set and revise one of its questions in
--   Memory Lock and the mistake drill — with its passage, shown by the app.
--   CHANGED (same signature, same SECURITY class, same search_path, same grants — CREATE OR REPLACE keeps the ACL):
--         fn_check_practice_answer   (167 body)  ┐ each accepts "servable OR a question of a published, current set":
--         fn_memory_lock_add         (167 body)  │   (fn_qf_version_is_servable(x) OR fn_qf_passage_member_servable(x))
--         fn_memory_lock_answer      (167 body)  │   — exactly one condition changes in each body; nothing else
--         fn_generate_mistake_drill  (193 body)  ┘
--   fn_qf_passage_member_servable (192): the key is valid, the version is the current PUBLISHED one of a published, not
--         time-sensitive question, and its passage version is the current PUBLISHED one of a published passage.
--   UNCHANGED: fn_qf_version_is_servable (190: a set question is still NOT servable, so the 192 mock builder, battles,
--         the guard and every other servable reader keep their behaviour), fn_memory_lock_servable_ids, every row.
--   Security: no new SECURITY DEFINER (the four stay DEFINER as before; the SECDEF count is unchanged — proved below).
-- Order: CI-DB-WAIT → backup (--resilient, 100%) → TLS → --pre gates incl. GATE-SEARCH-WIDE → dry-run → owner "go DB" →
--   apply → verify → ledger → then the P2b code (it serves set questions in practice) on the owner's "release".
-- Rollback: docs/database/rollback/194_rollback.sql (restores the 167 / 193 bodies byte-exactly; the P2b code must be
--   rolled back FIRST, or practice would show set questions whose answers are then refused).
-- No BEGIN / COMMIT (the runner owns the transaction).
-- Gates: PASSAGE-GROUPS-P2B (offline), scripts/db/test-passage-groups-p2b-local.cjs (local PostgreSQL), PASSAGE-GROUPS-P2B-LIVE.
-- =====================================================================================================================

DO $pre$
BEGIN
    IF to_regprocedure('public.fn_qf_passage_member_servable(uuid)') IS NULL
       OR md5(pg_get_functiondef('public.fn_qf_version_is_servable(uuid)'::regprocedure)) <> '7626d8dc49bb32f095e6f89826a42042' THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_194_PREFLIGHT: 192 is not applied (fn_qf_passage_member_servable / the 190 servable body)';
    END IF;
    -- the four bodies 194 replaces are the 167 / 193 definitions (md5 of pg_get_functiondef); a second apply is refused here
    IF md5(pg_get_functiondef('public.fn_check_practice_answer(uuid,text,integer,uuid,text)'::regprocedure)) <> 'e20bb7b8a6151cfbce81f121baedab37'
       OR md5(pg_get_functiondef('public.fn_memory_lock_add(uuid)'::regprocedure)) <> '7a0e11a8df2ee2f71f50a462e0d911d4'
       OR md5(pg_get_functiondef('public.fn_memory_lock_answer(uuid,text,integer,uuid)'::regprocedure)) <> '313bf96325c3f51a88e27babb2508a51'
       OR md5(pg_get_functiondef('public.fn_generate_mistake_drill(uuid[],uuid,text)'::regprocedure)) <> '8846c7c5d0c0d9dd2e81250d06ed6700' THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_194_PREFLIGHT: a function is not the 167 / 193 definition (already applied, or replaced since)';
    END IF;
    PERFORM set_config('app.passage_groups_secdef_count', (SELECT count(*)::text FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prosecdef), true);
END
$pre$;

-- ------------------------------------------------------------------ 1. fn_check_practice_answer (167 body; one condition widened)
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
    IF v_qid IS NULL OR NOT (public.fn_qf_version_is_servable(p_question_version_id) OR public.fn_qf_passage_member_servable(p_question_version_id)) THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;
    -- PAY-1 B2b (paths D / F, D2 + E1 = b): never the key of a question in the caller's own open attempt, nor of one
    -- reserved for a PRO mock (whatever the paywall switch)
    v_block := public.fn_answer_blocked(v_uid, v_qid);
    IF v_block IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'code', v_block);
    END IF;
    -- SECURITY-HARDENING (167, owner answer 1): only a student-visible question (its exam ACTIVE, its topic NOT a QA
    -- fixture); refused BEFORE the key or the explanation is read (no answer data)
    IF NOT public.fn_question_student_visible(v_qid) THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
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
$function$
;

-- ------------------------------------------------------------------ 2. fn_memory_lock_add (167 body; one condition widened)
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
           EXISTS (SELECT 1 FROM public.question_versions v WHERE v.question_id = q.id AND v.is_current AND v.lifecycle_status = 'PUBLISHED' AND (public.fn_qf_version_is_servable(v.id) OR public.fn_qf_passage_member_servable(v.id)))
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
    -- SECURITY-HARDENING (167, owner answers 1 + 2): only a student-visible question (its exam ACTIVE, its topic NOT a
    -- QA fixture) that the caller has ENCOUNTERED (an own practice answer, or in an own SUBMITTED mock attempt —
    -- answered or skipped); otherwise refused with a code, nothing written
    IF NOT public.fn_question_student_visible(p_question_id) THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;
    IF NOT public.fn_question_encountered(v_uid, p_question_id) THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_ENCOUNTERED');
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
$function$
;

-- ------------------------------------------------------------------ 3. fn_memory_lock_answer (167 body; one condition widened)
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
    IF v_qid IS NULL OR NOT (public.fn_qf_version_is_servable(p_question_version_id) OR public.fn_qf_passage_member_servable(p_question_version_id)) THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;
    -- PAY-1 B2b (paths D / F, D2 + E1 = b): never the key of a question in the caller's own open attempt, nor of one
    -- reserved for a PRO mock (whatever the paywall switch)
    v_block := public.fn_answer_blocked(v_uid, v_qid);
    IF v_block IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'code', v_block);
    END IF;
    -- SECURITY-HARDENING (167, owner answers 1 + 2): only a student-visible question (its exam ACTIVE, its topic NOT a
    -- QA fixture) that the caller has ENCOUNTERED (an own practice answer, or in an own SUBMITTED mock attempt —
    -- answered or skipped); otherwise refused with a code, BEFORE the key or the explanation is read (no answer data)
    IF NOT public.fn_question_student_visible(v_qid) THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;
    IF NOT public.fn_question_encountered(v_uid, v_qid) THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_ENCOUNTERED');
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
$function$
;

-- ------------------------------------------------------------------ 4. fn_generate_mistake_drill (193 body; one condition widened)
CREATE OR REPLACE FUNCTION public.fn_generate_mistake_drill(p_vault_ids uuid[], p_topic_id uuid DEFAULT NULL::uuid, p_cognitive_type_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
         WHERE (public.fn_qf_version_is_servable(qv.id) OR public.fn_qf_passage_member_servable(qv.id)) -- QB-KEY-1 (087): shared valid-key predicate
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
$function$
;

DO $proof$
DECLARE
    f TEXT;
BEGIN
    FOREACH f IN ARRAY ARRAY['public.fn_check_practice_answer(uuid,text,integer,uuid,text)', 'public.fn_memory_lock_add(uuid)', 'public.fn_memory_lock_answer(uuid,text,integer,uuid)', 'public.fn_generate_mistake_drill(uuid[],uuid,text)'] LOOP
        IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = f::regprocedure)
           OR (SELECT proconfig FROM pg_proc WHERE oid = f::regprocedure) IS DISTINCT FROM ARRAY['search_path=""']
           OR has_function_privilege('anon', f, 'EXECUTE') OR NOT has_function_privilege('authenticated', f, 'EXECUTE') THEN
            RAISE EXCEPTION 'PASSAGE_GROUPS_194_PROOF: % — SECURITY class, search_path or grants changed', f;
        END IF;
    END LOOP;
    -- md5(prosrc) after-pins in the 167 format (SEC-HARDEN-167-LIVE SH-0b reads them from this block)
    IF md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_check_practice_answer(uuid,text,integer,uuid,text)'::regprocedure)) <> '18c9895beb3f2c2c1752fc70758b9c26'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_memory_lock_add(uuid)'::regprocedure)) <> 'e36112f96b3cfe61f1cb86318e25641d'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_memory_lock_answer(uuid,text,integer,uuid)'::regprocedure)) <> 'b51adb7a97fe8708ff64e1bde094c2ac'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_generate_mistake_drill(uuid[],uuid,text)'::regprocedure)) <> '4a849e2a08e82cc711494b2f29386e6e' THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_194_PROOF: a replaced function is not the 194 definition';
    END IF;
    IF md5(pg_get_functiondef('public.fn_qf_version_is_servable(uuid)'::regprocedure)) <> '7626d8dc49bb32f095e6f89826a42042' THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_194_PROOF: fn_qf_version_is_servable changed';
    END IF;
    IF md5(pg_get_functiondef('public.fn_qf_passage_member_servable(uuid)'::regprocedure)) <> '22099a12bfaffd7e8c47805e54d8c1a8' THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_194_PROOF: fn_qf_passage_member_servable is not the 192 definition';
    END IF;
    IF (SELECT count(*)::text FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prosecdef) IS DISTINCT FROM current_setting('app.passage_groups_secdef_count', true) THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_194_PROOF: the SECURITY DEFINER count changed';
    END IF;
END
$proof$;
