-- 158 rollback (EXAM-QUESTION-LINK-1, migration 1) — restores the PRE-158 fn_import_question_drafts byte-exactly
-- (pg_get_functiondef dump taken 2026-12-06, md5 a8289e8f1c7bc85c3f67fd3a9280c7c2) and drops questions.exam_id with its
-- index, FK and immutability trigger. REFUSES while a question created AFTER the 158 apply exists: its exam would be
-- lost and cannot be re-derived (the backfill rules cover only the 795 questions that existed before). The backfill's
-- own assignments are re-derivable (scripts/db/backfill-question-exam.cjs). Questions themselves stay.
-- Run through scripts/db/apply-migration.cjs (no BEGIN / COMMIT here).
-- ROLLBACK-CHAIN: run first: 159_rollback.sql

DO $guard$
BEGIN
    IF (SELECT is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'questions' AND column_name = 'exam_id') = 'NO' THEN
        RAISE EXCEPTION '158_ROLLBACK: 159 is still applied — run 159_rollback.sql first';
    END IF;
    IF EXISTS (SELECT 1 FROM public.questions q
                WHERE q.created_at > (SELECT max(applied_at) FROM public.schema_migration_ledger
                                       WHERE filename = '20261206000158_exam_question_link_1.sql' AND status = 'APPLIED')) THEN
        RAISE EXCEPTION '158_ROLLBACK: questions were created after 158 — refuse (their exam cannot be re-derived)';
    END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.fn_import_question_drafts(p_batch jsonb, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_origin TEXT := p_batch->>'origin';
    v_topic_id UUID := NULLIF(p_batch->>'target_topic_id', '')::uuid;
    v_subtopic_id UUID := NULLIF(p_batch->>'target_subtopic_id', '')::uuid;
    v_exam_id UUID := NULLIF(p_batch->>'target_exam_id', '')::uuid;
    v_items JSONB := p_batch->'items';
    v_count INTEGER;
    v_batch_id UUID;
    v_item JSONB;
    v_idx INTEGER;
    v_label TEXT;
    v_checksum TEXT;
    v_dup UUID;
    v_question_id UUID;
    v_version_id UUID;
    v_pyq JSONB;
    v_pyq_exam_title TEXT;
    v_pyq_year INTEGER;
    v_results JSONB := '[]'::jsonb;
BEGIN
    IF p_actor IS NULL THEN
        RAISE EXCEPTION 'QF_ACTOR_REQUIRED: an authenticated admin actor is required';
    END IF;
    IF v_origin IS NULL OR v_origin NOT IN ('AI_EXTERNAL', 'CSV_IMPORT', 'MANUAL') THEN
        RAISE EXCEPTION 'QF_INVALID_ORIGIN: %', COALESCE(v_origin, 'null');
    END IF;
    IF v_items IS NULL OR jsonb_typeof(v_items) <> 'array' THEN
        RAISE EXCEPTION 'QF_BATCH_INVALID: items must be an array';
    END IF;
    v_count := jsonb_array_length(v_items);
    IF v_count < 1 OR v_count > 25 THEN
        RAISE EXCEPTION 'QF_BATCH_SIZE: % items (allowed 1-25)', v_count;
    END IF;

    -- Taxonomy is re-checked inside the transaction; this function never creates taxonomy.
    IF v_topic_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.topics WHERE id = v_topic_id AND is_active = true) THEN
        RAISE EXCEPTION 'QF_TOPIC_NOT_FOUND: target topic does not exist or is inactive';
    END IF;
    IF v_subtopic_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.subtopics WHERE id = v_subtopic_id AND topic_id = v_topic_id AND is_active = true
    ) THEN
        RAISE EXCEPTION 'QF_SUBTOPIC_INVALID: subtopic does not belong to the target topic or is inactive';
    END IF;
    IF v_exam_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.exams WHERE id = v_exam_id AND is_active = true) THEN
        RAISE EXCEPTION 'QF_EXAM_INVALID: target exam does not exist or is inactive';
    END IF;

    INSERT INTO public.question_import_batches (
        origin, contract_version, context_hash, target_topic_id, target_exam_id,
        submitted_count, accepted_count, rejected_count, gate_report, created_by
    ) VALUES (
        v_origin, p_batch->>'contract_version', p_batch->>'context_hash', v_topic_id, v_exam_id,
        GREATEST(COALESCE((p_batch->>'submitted_count')::int, v_count), v_count), v_count,
        GREATEST(COALESCE((p_batch->>'rejected_count')::int, 0), 0),
        COALESCE(p_batch->'gate_report', '{}'::jsonb), p_actor
    ) RETURNING id INTO v_batch_id;

    FOR v_idx IN 0 .. v_count - 1 LOOP
        v_item := v_items -> v_idx;
        v_label := format('item %s (%s)', v_idx + 1, COALESCE(v_item->>'client_ref', '?'));
        PERFORM public.fn_qf_assert_item_shape(v_item, v_label);

        -- Race-safe exact-duplicate check: serialize on (topic, checksum).
        v_checksum := public.fn_question_stem_checksum(v_item->>'stem');
        PERFORM pg_advisory_xact_lock(hashtextextended(v_topic_id::text || ':' || v_checksum, 0));

        SELECT qv.id INTO v_dup
        FROM public.question_versions qv
        JOIN public.questions q ON q.id = qv.question_id
        WHERE q.canonical_topic_id = v_topic_id
          AND qv.content_checksum = v_checksum
          AND qv.lifecycle_status <> 'REJECTED'
        LIMIT 1;

        IF v_dup IS NOT NULL THEN
            RAISE EXCEPTION 'QF_DUPLICATE: % duplicates existing question version %', v_label, left(v_dup::text, 8);
        END IF;

        INSERT INTO public.questions (canonical_topic_id, subtopic_id, status)
        VALUES (v_topic_id, v_subtopic_id, 'draft')
        RETURNING id INTO v_question_id;

        INSERT INTO public.question_versions (
            question_id, version_number, question_text, difficulty, language, options_type,
            is_current, lifecycle_status, content_checksum
        ) VALUES (
            v_question_id, 1, v_item->>'stem', COALESCE(v_item->>'difficulty', 'medium'),
            COALESCE(v_item->>'language', 'en'), 'text',
            false, 'DRAFT', v_checksum
        ) RETURNING id INTO v_version_id;

        INSERT INTO public.question_version_authoring (
            version_id, origin, contract_version, context_hash, authoring_metadata, import_batch_id, created_by
        ) VALUES (
            v_version_id, v_origin, p_batch->>'contract_version', p_batch->>'context_hash',
            COALESCE(v_item->'authoring_metadata', '{}'::jsonb), v_batch_id, p_actor
        );

        INSERT INTO public.question_options (question_version_id, option_key, option_text, order_index)
        SELECT v_version_id, o->>'key', o->>'text', ascii(o->>'key') - 64
        FROM jsonb_array_elements(v_item->'options') o;

        INSERT INTO public.question_answers (question_version_id, correct_option_key, explanation_md)
        VALUES (v_version_id, v_item->>'correct_key', v_item->>'explanation_md');

        IF v_exam_id IS NOT NULL THEN
            INSERT INTO public.exam_question_mappings (exam_id, question_id)
            VALUES (v_exam_id, v_question_id)
            ON CONFLICT (exam_id, question_id) DO NOTHING;
        END IF;

        -- Only genuine PYQs become question_sources rows (ADAPTED provenance stays in authoring_metadata).
        v_pyq := v_item->'pyq';
        IF v_item->>'source_type' = 'PYQ' THEN
            IF v_pyq IS NULL OR jsonb_typeof(v_pyq) <> 'object' THEN
                RAISE EXCEPTION 'QF_PYQ_INVALID: % is PYQ but has no provenance', v_label;
            END IF;
            SELECT title INTO v_pyq_exam_title FROM public.exams WHERE id = NULLIF(v_pyq->>'exam_id', '')::uuid;
            v_pyq_year := NULLIF(v_pyq->>'year', '')::int;
            IF v_pyq_exam_title IS NULL OR v_pyq_year IS NULL
               OR v_pyq_year < 1950 OR v_pyq_year > EXTRACT(YEAR FROM now())::int THEN
                RAISE EXCEPTION 'QF_PYQ_INVALID: % has an unknown exam or implausible year', v_label;
            END IF;
            INSERT INTO public.question_sources (question_id, source_type, exam_name, year, shift, tier_stage)
            VALUES (v_question_id, 'PYQ', v_pyq_exam_title, v_pyq_year,
                    NULLIF(v_pyq->>'shift', ''), NULLIF(v_pyq->>'tier', ''));
        END IF;

        v_results := v_results || jsonb_build_array(jsonb_build_object(
            'client_ref', v_item->>'client_ref',
            'question_id', v_question_id,
            'version_id', v_version_id
        ));
    END LOOP;

    RETURN jsonb_build_object('success', true, 'batch_id', v_batch_id, 'items', v_results);
END;
$function$;

DROP TRIGGER trg_questions_exam_id_immutable ON public.questions;
DROP FUNCTION public.fn_questions_exam_id_immutable();
DROP INDEX public.idx_questions_exam_id;
ALTER TABLE public.questions DROP COLUMN exam_id;

DO $proof$
BEGIN
    IF md5(pg_get_functiondef('public.fn_import_question_drafts(jsonb,uuid)'::regprocedure)) <> 'a8289e8f1c7bc85c3f67fd3a9280c7c2'
       OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'questions' AND column_name = 'exam_id')
       OR to_regprocedure('public.fn_questions_exam_id_immutable()') IS NOT NULL THEN
        RAISE EXCEPTION '158_ROLLBACK_PROOF: the pre-158 state is not restored';
    END IF;
END
$proof$;
