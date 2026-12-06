-- =====================================================================================================================
-- 158 EXAM-QUESTION-LINK-1 Step 1, migration 1 of 2 (owner decision #91, 2026-12-06): QUESTIONS ARE EXAM-SPECIFIC.
--   Learning content stays shared through the master tree; every question belongs to exactly ONE exam and keeps its
--   master topic link (Learn more, Mistake Vault and topic analytics stay by topic).
--   1. questions.exam_id uuid (NULLABLE until the backfill is verified; migration 159 makes it NOT NULL), FK exams
--      ON DELETE RESTRICT, indexed. Once set it never changes (trg_questions_exam_id_immutable): editing a question never
--      moves it to another exam; NULL → an exam is allowed (the backfill).
--   2. fn_import_question_drafts — the LIVE body (md5 a8289e8f1c7bc85c3f67fd3a9280c7c2 = 063) with three changes only:
--      the exam is REQUIRED (QF_EXAM_REQUIRED); active AND draft exams are allowed; an internal exam is refused except
--      for a QA fixture topic (QF_EXAM_INTERNAL); the question row carries exam_id; exam_question_mappings is no longer
--      written (the table stays, empty). SECURITY DEFINER, search_path and grants unchanged (CREATE OR REPLACE).
--   NO data is written: no backfill here (scripts/db/backfill-question-exam.cjs, separately, with the owner's go).
-- Order: apply 158 → backfill (verified: 795 questions, 113 CGL / 682 GD) → 159 → push the code that reads exam_id.
-- No admin question import between the 158 apply and that code release (the old code sends no exam → refused).
-- Rollback: docs/database/rollback/158_rollback.sql. No BEGIN / COMMIT (the runner owns the transaction).
-- Gates: EXAM-QUESTION-LINK (offline) + live QF1 DB suite (scripts/test_qf1_db.cjs) + the _qa-course gates.
-- =====================================================================================================================

DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261205000157_pattern_intake_p1.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'EXAM_QUESTION_LINK_158_PREFLIGHT: 157 is not applied';
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'questions' AND column_name = 'exam_id') THEN
        RAISE EXCEPTION 'EXAM_QUESTION_LINK_158_PREFLIGHT: 158 is already applied';
    END IF;
    IF md5(pg_get_functiondef('public.fn_import_question_drafts(jsonb,uuid)'::regprocedure)) <> 'a8289e8f1c7bc85c3f67fd3a9280c7c2' THEN
        RAISE EXCEPTION 'EXAM_QUESTION_LINK_158_PREFLIGHT: fn_import_question_drafts is not the definition 158 was written against';
    END IF;
    IF EXISTS (SELECT 1 FROM public.exam_question_mappings) THEN
        RAISE EXCEPTION 'EXAM_QUESTION_LINK_158_PREFLIGHT: exam_question_mappings has rows (expected 0) — stop and report';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1. the question's exam
ALTER TABLE public.questions
    ADD COLUMN exam_id uuid CONSTRAINT questions_exam_id_fkey REFERENCES public.exams(id) ON DELETE RESTRICT;
CREATE INDEX idx_questions_exam_id ON public.questions (exam_id);
COMMENT ON COLUMN public.questions.exam_id IS 'EXAM-QUESTION-LINK-1 (158): the ONE exam this question belongs to (decision #91). Never changes once set. NOT NULL from 159 (after the backfill).';

CREATE FUNCTION public.fn_questions_exam_id_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $fn$
BEGIN
    IF OLD.exam_id IS NOT NULL AND NEW.exam_id IS DISTINCT FROM OLD.exam_id THEN
        RAISE EXCEPTION 'QUESTION_EXAM_IMMUTABLE: a question never moves to another exam' USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
END
$fn$;
COMMENT ON FUNCTION public.fn_questions_exam_id_immutable() IS 'EXAM-QUESTION-LINK-1 (158): questions.exam_id is set once (NULL → exam) and never changed.';
REVOKE ALL ON FUNCTION public.fn_questions_exam_id_immutable() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_questions_exam_id_immutable BEFORE UPDATE OF exam_id ON public.questions
    FOR EACH ROW EXECUTE FUNCTION public.fn_questions_exam_id_immutable();

-- ------------------------------------------------------------------ 2. the one import path requires the exam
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
    v_dup_exam text;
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
    -- EXAM-QUESTION-LINK-1 (158, owner decision #91): every question belongs to exactly ONE exam. The exam is REQUIRED;
    -- active AND draft exams are allowed (a bank is built before go-live); an INTERNAL exam (exam_categories.is_internal)
    -- is refused, except for a QA fixture topic (metadata.source = QA_FIXTURE, the live gates' own rolled-back rows).
    IF v_exam_id IS NULL THEN
        RAISE EXCEPTION 'QF_EXAM_REQUIRED: every question needs its exam (target_exam_id)';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.exams WHERE id = v_exam_id) THEN
        RAISE EXCEPTION 'QF_EXAM_INVALID: target exam does not exist';
    END IF;
    IF EXISTS (SELECT 1 FROM public.exams e JOIN public.exam_categories ec ON ec.id = e.category_id WHERE e.id = v_exam_id AND ec.is_internal)
       AND NOT EXISTS (SELECT 1 FROM public.canonical_taxonomy_nodes n WHERE n.id = v_topic_id AND n.metadata->>'source' = 'QA_FIXTURE') THEN
        RAISE EXCEPTION 'QF_EXAM_INTERNAL: an internal exam takes QA fixture questions only';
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

        -- 158: the duplicate check stays GLOBAL (every exam, owner decision); the message names the exam that already
        -- has the question ("no exam yet" for a row the backfill has not reached).
        SELECT qv.id, COALESCE(de.title, 'no exam yet') INTO v_dup, v_dup_exam
        FROM public.question_versions qv
        JOIN public.questions q ON q.id = qv.question_id
        LEFT JOIN public.exams de ON de.id = q.exam_id
        WHERE q.canonical_topic_id = v_topic_id
          AND qv.content_checksum = v_checksum
          AND qv.lifecycle_status <> 'REJECTED'
        LIMIT 1;

        IF v_dup IS NOT NULL THEN
            RAISE EXCEPTION 'QF_DUPLICATE: % duplicates existing question version % (already in exam: %)', v_label, left(v_dup::text, 8), v_dup_exam;
        END IF;

        INSERT INTO public.questions (canonical_topic_id, subtopic_id, status, exam_id)
        VALUES (v_topic_id, v_subtopic_id, 'draft', v_exam_id)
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

        -- 158: the exam lives on questions.exam_id; exam_question_mappings is no longer written (left in place, empty).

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

DO $proof$
DECLARE
    src text := (SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_import_question_drafts(jsonb,uuid)'::regprocedure);
BEGIN
    IF position('QF_EXAM_REQUIRED' IN src) = 0 OR position('QF_EXAM_INTERNAL' IN src) = 0
       OR position('INSERT INTO public.exam_question_mappings' IN src) > 0
       OR position('target exam does not exist or is inactive' IN src) > 0
       OR position('already in exam: %' IN src) = 0
       OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_import_question_drafts(jsonb,uuid)'::regprocedure)
       OR has_function_privilege('anon', 'public.fn_import_question_drafts(jsonb,uuid)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_import_question_drafts(jsonb,uuid)', 'EXECUTE')
       OR (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_questions_exam_id_immutable()'::regprocedure)
       OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_questions_exam_id_immutable' AND tgrelid = 'public.questions'::regclass)
       OR NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'idx_questions_exam_id')
       OR EXISTS (SELECT 1 FROM public.questions WHERE exam_id IS NOT NULL) THEN
        RAISE EXCEPTION 'EXAM_QUESTION_LINK_158_PROOF: the column / trigger / import function do not behave';
    END IF;
END
$proof$;
