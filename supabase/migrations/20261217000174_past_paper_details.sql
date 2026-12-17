-- =====================================================================================================================
-- 174 IMPORTER-POLISH-B: exam date + shift of a past paper, and the time-sensitive flag.
--   1. question_sources.exam_date date (nullable). question_sources.shift: text -> smallint, CHECK 1-6. The table is EMPTY in
--      production (read 2026-12-17); the preflight refuses if any stored shift is not a number 1-6, so no value is ever lost.
--   2. questions.time_sensitive boolean NOT NULL DEFAULT false.
--   3. Five function BODIES (same signature, security, search_path and grants: CREATE OR REPLACE):
--      fn_import_question_drafts     stores exam date, shift (1-6) and the flag
--      fn_update_question_draft      a NEVER-published question: its past paper follows the edited draft at once
--      fn_create_question_revision   checks the past paper; a published question keeps the one students see
--      fn_publish_question_version   a revision of a published question brings its past paper when it is published
--      fn_qf_version_is_servable     a time-sensitive question is never served (mocks, practice, drills, Memory Lock, battles)
--   fn_qf_enforce_question_version_integrity (the version freeze check) is NOT touched: pre- and post-check on its md5.
--   Old behaviour when the new fields are empty: no date, no shift, flag false; authoring data without "sourceType" leaves
--   question_sources alone; the FIRST publish of a question never writes question_sources.
-- NO row is written. Order: backup -> TLS check -> CI-DB-WAIT -> dry-run -> owner go -> apply -> live gates -> push the code
--   (DEPLOY-BEFORE-ACTIVATE: the old code works on 174 unchanged; the new code READS the new columns, so 174 comes first).
-- Rollback: docs/database/rollback/174_rollback.sql. No BEGIN / COMMIT (the runner owns the transaction).
-- Gates: IMPORTER-POLISH-B (offline) + scripts/db/test-importer-polish-b-local.cjs (local PostgreSQL) + the QF1 / QB-KEY-1 live gates.
-- =====================================================================================================================

DO $pre$
DECLARE
    r record;
BEGIN
    FOR r IN SELECT * FROM (VALUES
            ('public.fn_import_question_drafts(jsonb,uuid)', '024ab5614f35a08ebd5ae5398aa698d1'),
            ('public.fn_update_question_draft(uuid,uuid,jsonb)', 'f81b217bac6a3095f9bfcb5ed124b30f'),
            ('public.fn_create_question_revision(uuid,uuid,jsonb)', 'a247584dd120f1b9b35bf1a255ec391f'),
            ('public.fn_publish_question_version(uuid,uuid)', 'c0db00948be7a10efeaffba5fcba22cc'),
            ('public.fn_qf_version_is_servable(uuid)', 'd63950f221c75b24fe727e51c6e40be4'),
            ('public.fn_qf_enforce_question_version_integrity()', 'd0ed49f682fd6ee8d91502be28f3ae45')
        ) AS f(sig, def_md5) LOOP
        IF to_regprocedure(r.sig) IS NULL OR md5(pg_get_functiondef(r.sig::regprocedure)) <> r.def_md5 THEN
            RAISE EXCEPTION 'IMPORTER_POLISH_B_174_PREFLIGHT: % is not the definition 174 was written against', r.sig;
        END IF;
    END LOOP;
    IF (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'
          AND (table_name, column_name) IN (('question_sources', 'exam_date'), ('questions', 'time_sensitive'))) <> 0
       OR (SELECT data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'question_sources' AND column_name = 'shift') IS DISTINCT FROM 'text' THEN
        RAISE EXCEPTION 'IMPORTER_POLISH_B_174_PREFLIGHT: the columns are not in the state 174 was written against';
    END IF;
    IF EXISTS (SELECT 1 FROM public.question_sources WHERE shift IS NOT NULL AND shift !~ '^[1-6]$') THEN
        RAISE EXCEPTION 'IMPORTER_POLISH_B_174_PREFLIGHT: a stored shift is not a number from 1 to 6; nothing was changed';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1. the past paper: exam date, shift 1-6
ALTER TABLE public.question_sources ADD COLUMN exam_date date;
ALTER TABLE public.question_sources ALTER COLUMN shift TYPE smallint USING shift::smallint;
ALTER TABLE public.question_sources ADD CONSTRAINT question_sources_shift_1_6 CHECK (shift BETWEEN 1 AND 6);
COMMENT ON COLUMN public.question_sources.exam_date IS 'IMPORTER-POLISH-B: the day the past paper was held (null = unknown)';
COMMENT ON COLUMN public.question_sources.shift IS 'IMPORTER-POLISH-B: the shift of the day, 1-6 (null = unknown)';

-- ------------------------------------------------------------------ 2. the time-sensitive flag
ALTER TABLE public.questions ADD COLUMN time_sensitive boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.questions.time_sensitive IS 'IMPORTER-POLISH-B: the answer can go out of date; never selected for mocks, practice or Daily 10Q';

-- ------------------------------------------------------------------ 3. the one import path (173 + exam date, shift, flag)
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
    v_paper_shift SMALLINT;   -- 174
    v_paper_date DATE;        -- 174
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
        -- 173: an external AI never supplies an image (bulk import and the editor only)
        IF v_origin = 'AI_EXTERNAL' AND (COALESCE(v_item->>'question_image_url', '') <> ''
           OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_item->'options') o WHERE COALESCE(o->>'option_image_url', '') <> '')) THEN
            RAISE EXCEPTION 'QF_IMAGE_ORIGIN: % images are not accepted from an external AI', v_label;
        END IF;

        -- Race-safe exact-duplicate check: serialize on (topic, checksum).
        v_checksum := public.fn_question_stem_checksum((v_item->>'stem') || COALESCE(E'\n' || NULLIF(concat_ws(' ',
            'qimg' || substring(v_item->>'question_image_url' from '([0-9a-f]{64})\.webp$'),
            (SELECT string_agg('oimg' || i.sha, ' ' ORDER BY i.sha COLLATE "C")
               FROM (SELECT substring(o->>'option_image_url' from '([0-9a-f]{64})\.webp$') AS sha FROM jsonb_array_elements(v_item->'options') o) i
              WHERE i.sha IS NOT NULL)), ''), ''));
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

        -- 174: the time-sensitive flag (absent = false)
        IF COALESCE(jsonb_typeof(v_item->'time_sensitive'), 'null') NOT IN ('null', 'boolean') THEN
            RAISE EXCEPTION 'QF_ITEM_INVALID: % time_sensitive must be true or false', v_label;
        END IF;

        INSERT INTO public.questions (canonical_topic_id, subtopic_id, status, exam_id, time_sensitive)
        VALUES (v_topic_id, v_subtopic_id, 'draft', v_exam_id, COALESCE((v_item->>'time_sensitive')::boolean, false))
        RETURNING id INTO v_question_id;

        INSERT INTO public.question_versions (
            question_id, version_number, question_text, difficulty, language, options_type,
            is_current, lifecycle_status, content_checksum, question_image_url
        ) VALUES (
            v_question_id, 1, v_item->>'stem', COALESCE(v_item->>'difficulty', 'medium'),
            COALESCE(v_item->>'language', 'en'),
            CASE WHEN NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_item->'options') o WHERE COALESCE(o->>'option_image_url', '') = '') THEN 'image' ELSE 'text' END,
            false, 'DRAFT', v_checksum, NULLIF(v_item->>'question_image_url', '')
        ) RETURNING id INTO v_version_id;

        INSERT INTO public.question_version_authoring (
            version_id, origin, contract_version, context_hash, authoring_metadata, import_batch_id, created_by
        ) VALUES (
            v_version_id, v_origin, p_batch->>'contract_version', p_batch->>'context_hash',
            COALESCE(v_item->'authoring_metadata', '{}'::jsonb), v_batch_id, p_actor
        );

        INSERT INTO public.question_options (question_version_id, option_key, option_text, order_index, option_image_url)
        SELECT v_version_id, o->>'key', COALESCE(o->>'text', ''), ascii(o->>'key') - 64, NULLIF(o->>'option_image_url', '')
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
            -- 174: the shift is a number 1-6, the exam date a real day of the paper's year (or the next)
            v_paper_shift := NULL;
            v_paper_date := NULL;
            IF COALESCE(btrim(v_pyq->>'shift'), '') <> '' THEN
                v_paper_shift := substring(lower(btrim(v_pyq->>'shift')) from '^(?:shift[ -]?)?([1-6])$')::smallint;
                IF v_paper_shift IS NULL THEN
                    RAISE EXCEPTION 'QF_PYQ_INVALID: % has a shift that is not a number from 1 to 6', v_label;
                END IF;
            END IF;
            IF COALESCE(v_pyq->>'exam_date', '') <> '' THEN
                IF v_pyq->>'exam_date' !~ '^\d{4}-\d{2}-\d{2}$' THEN
                    RAISE EXCEPTION 'QF_PYQ_INVALID: % has an exam date that is not YYYY-MM-DD', v_label;
                END IF;
                v_paper_date := (v_pyq->>'exam_date')::date;
                IF v_paper_date > (now() AT TIME ZONE 'Asia/Kolkata')::date
                   OR EXTRACT(YEAR FROM v_paper_date)::int NOT BETWEEN v_pyq_year AND v_pyq_year + 1 THEN
                    RAISE EXCEPTION 'QF_PYQ_INVALID: % has an exam date in the future or outside the paper''s year', v_label;
                END IF;
            END IF;
            INSERT INTO public.question_sources (question_id, source_type, exam_name, year, shift, tier_stage, exam_date)
            VALUES (v_question_id, 'PYQ', v_pyq_exam_title, v_pyq_year,
                    v_paper_shift, NULLIF(v_pyq->>'tier', ''), v_paper_date);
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

-- ------------------------------------------------------------------ 4. edit a draft (173 + the past paper of a never-published question)
CREATE OR REPLACE FUNCTION public.fn_update_question_draft(
    p_version_id UUID,
    p_actor UUID,
    p_payload JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_version RECORD;
    v_topic_id UUID;
    v_checksum TEXT;
    v_dup UUID;
    v_opt JSONB;
    v_meta JSONB;             -- 174: the past paper in the authoring data
    v_paper_title TEXT;
    v_paper_year INTEGER;
    v_paper_shift SMALLINT;
    v_paper_date DATE;
    v_source_id UUID;
BEGIN
    IF p_actor IS NULL THEN
        RAISE EXCEPTION 'QF_ACTOR_REQUIRED: an authenticated admin actor is required';
    END IF;

    SELECT * INTO v_version FROM public.question_versions WHERE id = p_version_id FOR UPDATE;
    IF v_version IS NULL THEN
        RAISE EXCEPTION 'QF_VERSION_NOT_FOUND';
    END IF;
    IF v_version.lifecycle_status NOT IN ('DRAFT', 'CHANGES_REQUESTED') THEN
        RAISE EXCEPTION 'QF_ILLEGAL_TRANSITION: only DRAFT or CHANGES_REQUESTED versions can be edited (current: %)', v_version.lifecycle_status;
    END IF;

    PERFORM public.fn_qf_assert_item_shape(p_payload, 'edited version');

    -- 174: the past paper of the authoring data (checked before anything is written)
    v_meta := p_payload->'authoring_metadata';
    IF v_meta->>'sourceType' = 'PYQ' THEN
        SELECT title INTO v_paper_title FROM public.exams WHERE slug = lower(btrim(v_meta->'pyq'->>'examSlug'));
        v_paper_year := NULLIF(v_meta->'pyq'->>'year', '')::int;
        IF v_paper_title IS NULL OR v_paper_year IS NULL OR v_paper_year < 1950 OR v_paper_year > EXTRACT(YEAR FROM now())::int THEN
            RAISE EXCEPTION 'QF_PYQ_INVALID: % has an unknown exam or implausible year', 'edited version';
        END IF;
        IF COALESCE(btrim((v_meta->'pyq')->>'shift'), '') <> '' THEN
            v_paper_shift := substring(lower(btrim((v_meta->'pyq')->>'shift')) from '^(?:shift[ -]?)?([1-6])$')::smallint;
            IF v_paper_shift IS NULL THEN
                RAISE EXCEPTION 'QF_PYQ_INVALID: % has a shift that is not a number from 1 to 6', 'edited version';
            END IF;
        END IF;
        IF COALESCE(v_meta->'pyq'->>'examDate', '') <> '' THEN
            IF v_meta->'pyq'->>'examDate' !~ '^\d{4}-\d{2}-\d{2}$' THEN
                RAISE EXCEPTION 'QF_PYQ_INVALID: % has an exam date that is not YYYY-MM-DD', 'edited version';
            END IF;
            v_paper_date := (v_meta->'pyq'->>'examDate')::date;
            IF v_paper_date > (now() AT TIME ZONE 'Asia/Kolkata')::date
               OR EXTRACT(YEAR FROM v_paper_date)::int NOT BETWEEN v_paper_year AND v_paper_year + 1 THEN
                RAISE EXCEPTION 'QF_PYQ_INVALID: % has an exam date in the future or outside the paper''s year', 'edited version';
            END IF;
        END IF;
    END IF;

    SELECT canonical_topic_id INTO v_topic_id FROM public.questions WHERE id = v_version.question_id;
    v_checksum := public.fn_question_stem_checksum((p_payload->>'stem') || COALESCE(E'\n' || NULLIF(concat_ws(' ',
        'qimg' || substring(p_payload->>'question_image_url' from '([0-9a-f]{64})\.webp$'),
        (SELECT string_agg('oimg' || i.sha, ' ' ORDER BY i.sha COLLATE "C")
           FROM (SELECT substring(o->>'option_image_url' from '([0-9a-f]{64})\.webp$') AS sha FROM jsonb_array_elements(p_payload->'options') o) i
          WHERE i.sha IS NOT NULL)), ''), ''));
    PERFORM pg_advisory_xact_lock(hashtextextended(v_topic_id::text || ':' || v_checksum, 0));

    SELECT qv.id INTO v_dup
    FROM public.question_versions qv
    JOIN public.questions q ON q.id = qv.question_id
    WHERE q.canonical_topic_id = v_topic_id
      AND qv.content_checksum = v_checksum
      AND qv.lifecycle_status <> 'REJECTED'
      AND qv.question_id <> v_version.question_id
    LIMIT 1;
    IF v_dup IS NOT NULL THEN
        RAISE EXCEPTION 'QF_DUPLICATE: edited stem duplicates existing question version %', left(v_dup::text, 8);
    END IF;

    PERFORM set_config('app.qf_lifecycle_write', 'on', true);

    UPDATE public.question_versions
    SET question_text = p_payload->>'stem',
        question_image_url = NULLIF(p_payload->>'question_image_url', ''),
        options_type = CASE WHEN NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_payload->'options') o WHERE COALESCE(o->>'option_image_url', '') = '') THEN 'image' ELSE 'text' END,
        difficulty = COALESCE(p_payload->>'difficulty', difficulty),
        language = COALESCE(p_payload->>'language', language),
        content_checksum = v_checksum,
        lifecycle_status = 'DRAFT',
        is_current = false
    WHERE id = p_version_id;

    UPDATE public.question_version_authoring
    SET authoring_metadata = COALESCE(p_payload->'authoring_metadata', authoring_metadata),
        updated_at = now()
    WHERE version_id = p_version_id;

    FOR v_opt IN SELECT * FROM jsonb_array_elements(p_payload->'options') LOOP
        UPDATE public.question_options
        SET option_text = COALESCE(v_opt->>'text', ''),
            option_image_url = NULLIF(v_opt->>'option_image_url', '')
        WHERE question_version_id = p_version_id AND option_key = v_opt->>'key';
    END LOOP;

    UPDATE public.question_answers
    SET correct_option_key = p_payload->>'correct_key',
        explanation_md = p_payload->>'explanation_md',
        updated_at = now()
    WHERE question_version_id = p_version_id;

    -- 174: a question that was never published: its past paper (question_sources) follows the draft at once. A published
    -- question keeps the one students see until this version is published (fn_publish_question_version).
    IF v_meta ? 'sourceType' AND NOT EXISTS (SELECT 1 FROM public.question_versions pv WHERE pv.question_id = v_version.question_id AND (pv.published_at IS NOT NULL OR pv.lifecycle_status IN ('PUBLISHED', 'SUPERSEDED'))) THEN
        IF v_meta->>'sourceType' = 'PYQ' THEN
            SELECT id INTO v_source_id FROM public.question_sources
             WHERE question_id = v_version.question_id AND source_type = 'PYQ' ORDER BY created_at, id LIMIT 1;
            IF v_source_id IS NULL THEN
                INSERT INTO public.question_sources (question_id, source_type, exam_name, year, shift, tier_stage, exam_date)
                VALUES (v_version.question_id, 'PYQ', v_paper_title, v_paper_year, v_paper_shift, NULLIF(v_meta->'pyq'->>'tier', ''), v_paper_date);
            ELSE
                UPDATE public.question_sources
                   SET exam_name = v_paper_title, year = v_paper_year, shift = v_paper_shift,
                       tier_stage = NULLIF(v_meta->'pyq'->>'tier', ''), exam_date = v_paper_date
                 WHERE id = v_source_id;
            END IF;
        ELSE
            DELETE FROM public.question_sources WHERE question_id = v_version.question_id AND source_type = 'PYQ';
        END IF;
    END IF;

    PERFORM set_config('app.qf_lifecycle_write', 'off', true);

    RETURN jsonb_build_object('success', true, 'version_id', p_version_id, 'lifecycle_status', 'DRAFT');
END;
$$;

-- ------------------------------------------------------------------ 5. a new draft revision (173 + the past-paper check)
CREATE OR REPLACE FUNCTION public.fn_create_question_revision(
    p_question_id UUID,
    p_actor UUID,
    p_payload JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_topic_id UUID;
    v_next_version INTEGER;
    v_checksum TEXT;
    v_dup UUID;
    v_version_id UUID;
    v_meta JSONB;             -- 174: the past paper in the authoring data
    v_paper_title TEXT;
    v_paper_year INTEGER;
    v_paper_shift SMALLINT;
    v_paper_date DATE;
    v_source_id UUID;
BEGIN
    IF p_actor IS NULL THEN
        RAISE EXCEPTION 'QF_ACTOR_REQUIRED: an authenticated admin actor is required';
    END IF;

    SELECT canonical_topic_id INTO v_topic_id FROM public.questions WHERE id = p_question_id FOR UPDATE;
    IF v_topic_id IS NULL THEN
        RAISE EXCEPTION 'QF_QUESTION_NOT_FOUND';
    END IF;

    -- One open revision at a time keeps the review queue unambiguous.
    IF EXISTS (
        SELECT 1 FROM public.question_versions
        WHERE question_id = p_question_id
          AND lifecycle_status IN ('DRAFT', 'IN_REVIEW', 'CHANGES_REQUESTED', 'APPROVED')
    ) THEN
        RAISE EXCEPTION 'QF_REVISION_EXISTS: this question already has an open draft/review version; edit that instead';
    END IF;

    PERFORM public.fn_qf_assert_item_shape(p_payload, 'revision');

    -- 174: the past paper of the authoring data (checked before anything is written)
    v_meta := p_payload->'authoring_metadata';
    IF v_meta->>'sourceType' = 'PYQ' THEN
        SELECT title INTO v_paper_title FROM public.exams WHERE slug = lower(btrim(v_meta->'pyq'->>'examSlug'));
        v_paper_year := NULLIF(v_meta->'pyq'->>'year', '')::int;
        IF v_paper_title IS NULL OR v_paper_year IS NULL OR v_paper_year < 1950 OR v_paper_year > EXTRACT(YEAR FROM now())::int THEN
            RAISE EXCEPTION 'QF_PYQ_INVALID: % has an unknown exam or implausible year', 'revision';
        END IF;
        IF COALESCE(btrim((v_meta->'pyq')->>'shift'), '') <> '' THEN
            v_paper_shift := substring(lower(btrim((v_meta->'pyq')->>'shift')) from '^(?:shift[ -]?)?([1-6])$')::smallint;
            IF v_paper_shift IS NULL THEN
                RAISE EXCEPTION 'QF_PYQ_INVALID: % has a shift that is not a number from 1 to 6', 'revision';
            END IF;
        END IF;
        IF COALESCE(v_meta->'pyq'->>'examDate', '') <> '' THEN
            IF v_meta->'pyq'->>'examDate' !~ '^\d{4}-\d{2}-\d{2}$' THEN
                RAISE EXCEPTION 'QF_PYQ_INVALID: % has an exam date that is not YYYY-MM-DD', 'revision';
            END IF;
            v_paper_date := (v_meta->'pyq'->>'examDate')::date;
            IF v_paper_date > (now() AT TIME ZONE 'Asia/Kolkata')::date
               OR EXTRACT(YEAR FROM v_paper_date)::int NOT BETWEEN v_paper_year AND v_paper_year + 1 THEN
                RAISE EXCEPTION 'QF_PYQ_INVALID: % has an exam date in the future or outside the paper''s year', 'revision';
            END IF;
        END IF;
    END IF;

    v_checksum := public.fn_question_stem_checksum((p_payload->>'stem') || COALESCE(E'\n' || NULLIF(concat_ws(' ',
        'qimg' || substring(p_payload->>'question_image_url' from '([0-9a-f]{64})\.webp$'),
        (SELECT string_agg('oimg' || i.sha, ' ' ORDER BY i.sha COLLATE "C")
           FROM (SELECT substring(o->>'option_image_url' from '([0-9a-f]{64})\.webp$') AS sha FROM jsonb_array_elements(p_payload->'options') o) i
          WHERE i.sha IS NOT NULL)), ''), ''));
    PERFORM pg_advisory_xact_lock(hashtextextended(v_topic_id::text || ':' || v_checksum, 0));
    SELECT qv.id INTO v_dup
    FROM public.question_versions qv
    JOIN public.questions q ON q.id = qv.question_id
    WHERE q.canonical_topic_id = v_topic_id
      AND qv.content_checksum = v_checksum
      AND qv.lifecycle_status <> 'REJECTED'
      AND qv.question_id <> p_question_id
    LIMIT 1;
    IF v_dup IS NOT NULL THEN
        RAISE EXCEPTION 'QF_DUPLICATE: revised stem duplicates existing question version %', left(v_dup::text, 8);
    END IF;

    SELECT COALESCE(max(version_number), 0) + 1 INTO v_next_version
    FROM public.question_versions WHERE question_id = p_question_id;

    INSERT INTO public.question_versions (
        question_id, version_number, question_text, difficulty, language, options_type,
        is_current, lifecycle_status, content_checksum, question_image_url
    ) VALUES (
        p_question_id, v_next_version, p_payload->>'stem', COALESCE(p_payload->>'difficulty', 'medium'),
        COALESCE(p_payload->>'language', 'en'),
        CASE WHEN NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_payload->'options') o WHERE COALESCE(o->>'option_image_url', '') = '') THEN 'image' ELSE 'text' END,
        false, 'DRAFT', v_checksum, NULLIF(p_payload->>'question_image_url', '')
    ) RETURNING id INTO v_version_id;

    INSERT INTO public.question_version_authoring (version_id, origin, authoring_metadata, created_by)
    VALUES (v_version_id, 'MANUAL', COALESCE(p_payload->'authoring_metadata', '{}'::jsonb), p_actor);

    INSERT INTO public.question_options (question_version_id, option_key, option_text, order_index, option_image_url)
    SELECT v_version_id, o->>'key', COALESCE(o->>'text', ''), ascii(o->>'key') - 64, NULLIF(o->>'option_image_url', '')
    FROM jsonb_array_elements(p_payload->'options') o;

    INSERT INTO public.question_answers (question_version_id, correct_option_key, explanation_md)
    VALUES (v_version_id, p_payload->>'correct_key', p_payload->>'explanation_md');

    -- 174: never published: the past paper follows at once. Published: it waits in the authoring data until this revision is
    -- published; a rejected revision changes nothing students see.
    IF v_meta ? 'sourceType' AND NOT EXISTS (SELECT 1 FROM public.question_versions pv WHERE pv.question_id = p_question_id AND (pv.published_at IS NOT NULL OR pv.lifecycle_status IN ('PUBLISHED', 'SUPERSEDED'))) THEN
        IF v_meta->>'sourceType' = 'PYQ' THEN
            SELECT id INTO v_source_id FROM public.question_sources
             WHERE question_id = p_question_id AND source_type = 'PYQ' ORDER BY created_at, id LIMIT 1;
            IF v_source_id IS NULL THEN
                INSERT INTO public.question_sources (question_id, source_type, exam_name, year, shift, tier_stage, exam_date)
                VALUES (p_question_id, 'PYQ', v_paper_title, v_paper_year, v_paper_shift, NULLIF(v_meta->'pyq'->>'tier', ''), v_paper_date);
            ELSE
                UPDATE public.question_sources
                   SET exam_name = v_paper_title, year = v_paper_year, shift = v_paper_shift,
                       tier_stage = NULLIF(v_meta->'pyq'->>'tier', ''), exam_date = v_paper_date
                 WHERE id = v_source_id;
            END IF;
        ELSE
            DELETE FROM public.question_sources WHERE question_id = p_question_id AND source_type = 'PYQ';
        END IF;
    END IF;

    RETURN jsonb_build_object('success', true, 'question_id', p_question_id, 'version_id', v_version_id, 'version_number', v_next_version);
END;
$$;

-- ------------------------------------------------------------------ 6. publish (164 + the past paper of a revision)
CREATE OR REPLACE FUNCTION public.fn_publish_question_version(p_version_id uuid, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_version RECORD;
    v_previous UUID;
    v_meta JSONB;             -- 174: the past paper in the authoring data
    v_paper_title TEXT;
    v_paper_year INTEGER;
    v_paper_shift SMALLINT;
    v_paper_date DATE;
    v_source_id UUID;
BEGIN
    IF p_actor IS NULL THEN
        RAISE EXCEPTION 'QF_ACTOR_REQUIRED: an authenticated admin actor is required';
    END IF;

    SELECT * INTO v_version FROM public.question_versions WHERE id = p_version_id FOR UPDATE;
    IF v_version IS NULL THEN
        RAISE EXCEPTION 'QF_VERSION_NOT_FOUND';
    END IF;
    IF v_version.lifecycle_status <> 'APPROVED' THEN
        RAISE EXCEPTION 'QF_ILLEGAL_TRANSITION: only APPROVED versions can be published (current: %)', v_version.lifecycle_status;
    END IF;
    -- QB-KEY-1 (087): immediate, clear error; the deferred constraint trigger trg_qf_version_publishable is the authority.
    PERFORM public.fn_qf_assert_version_publishable(p_version_id);

    -- Lock the question and all its versions (deterministic order).
    PERFORM 1 FROM public.questions WHERE id = v_version.question_id FOR UPDATE;
    PERFORM 1 FROM public.question_versions WHERE question_id = v_version.question_id ORDER BY id FOR UPDATE;

    -- QUESTION-SUBTOPIC-MAP (164, S-2 / S-3): an exam with require_subtopic_on_publish publishes a question only with its
    -- subtopic (questions.subtopic_id is not frozen: set it on Questions > Subtopics, then publish again)
    IF EXISTS (SELECT 1 FROM public.questions q JOIN public.exams e ON e.id = q.exam_id
                WHERE q.id = v_version.question_id AND e.require_subtopic_on_publish AND q.subtopic_id IS NULL) THEN
        RAISE EXCEPTION 'QF_SUBTOPIC_REQUIRED: this exam needs a subtopic on every question before it is published (set it on Questions > Subtopics)';
    END IF;

    -- 174: a revision of a question that was published before brings its own past paper (exam, year, tier, shift, date): what
    -- students see changes now, together with the version. The FIRST publish changes nothing here (the draft kept it current).
    IF NOT (NOT EXISTS (SELECT 1 FROM public.question_versions pv WHERE pv.question_id = v_version.question_id AND (pv.published_at IS NOT NULL OR pv.lifecycle_status IN ('PUBLISHED', 'SUPERSEDED')))) THEN
        SELECT a.authoring_metadata INTO v_meta FROM public.question_version_authoring a WHERE a.version_id = p_version_id;
    END IF;
    IF v_meta->>'sourceType' = 'PYQ' THEN
        SELECT title INTO v_paper_title FROM public.exams WHERE slug = lower(btrim(v_meta->'pyq'->>'examSlug'));
        v_paper_year := NULLIF(v_meta->'pyq'->>'year', '')::int;
        IF v_paper_title IS NULL OR v_paper_year IS NULL OR v_paper_year < 1950 OR v_paper_year > EXTRACT(YEAR FROM now())::int THEN
            RAISE EXCEPTION 'QF_PYQ_INVALID: % has an unknown exam or implausible year', 'published version';
        END IF;
        IF COALESCE(btrim((v_meta->'pyq')->>'shift'), '') <> '' THEN
            v_paper_shift := substring(lower(btrim((v_meta->'pyq')->>'shift')) from '^(?:shift[ -]?)?([1-6])$')::smallint;
            IF v_paper_shift IS NULL THEN
                RAISE EXCEPTION 'QF_PYQ_INVALID: % has a shift that is not a number from 1 to 6', 'published version';
            END IF;
        END IF;
        IF COALESCE(v_meta->'pyq'->>'examDate', '') <> '' THEN
            IF v_meta->'pyq'->>'examDate' !~ '^\d{4}-\d{2}-\d{2}$' THEN
                RAISE EXCEPTION 'QF_PYQ_INVALID: % has an exam date that is not YYYY-MM-DD', 'published version';
            END IF;
            v_paper_date := (v_meta->'pyq'->>'examDate')::date;
            IF v_paper_date > (now() AT TIME ZONE 'Asia/Kolkata')::date
               OR EXTRACT(YEAR FROM v_paper_date)::int NOT BETWEEN v_paper_year AND v_paper_year + 1 THEN
                RAISE EXCEPTION 'QF_PYQ_INVALID: % has an exam date in the future or outside the paper''s year', 'published version';
            END IF;
        END IF;
    END IF;
    IF v_meta ? 'sourceType' THEN
        IF v_meta->>'sourceType' = 'PYQ' THEN
            SELECT id INTO v_source_id FROM public.question_sources
             WHERE question_id = v_version.question_id AND source_type = 'PYQ' ORDER BY created_at, id LIMIT 1;
            IF v_source_id IS NULL THEN
                INSERT INTO public.question_sources (question_id, source_type, exam_name, year, shift, tier_stage, exam_date)
                VALUES (v_version.question_id, 'PYQ', v_paper_title, v_paper_year, v_paper_shift, NULLIF(v_meta->'pyq'->>'tier', ''), v_paper_date);
            ELSE
                UPDATE public.question_sources
                   SET exam_name = v_paper_title, year = v_paper_year, shift = v_paper_shift,
                       tier_stage = NULLIF(v_meta->'pyq'->>'tier', ''), exam_date = v_paper_date
                 WHERE id = v_source_id;
            END IF;
        ELSE
            DELETE FROM public.question_sources WHERE question_id = v_version.question_id AND source_type = 'PYQ';
        END IF;
    END IF;

    PERFORM set_config('app.qf_lifecycle_write', 'on', true);

    UPDATE public.question_versions
    SET is_current = false,
        lifecycle_status = CASE WHEN lifecycle_status = 'PUBLISHED' THEN 'SUPERSEDED' ELSE lifecycle_status END
    WHERE question_id = v_version.question_id
      AND id <> p_version_id
      AND is_current = true
    RETURNING id INTO v_previous;

    UPDATE public.question_versions
    SET lifecycle_status = 'PUBLISHED',
        published_at = now(),
        is_current = true
    WHERE id = p_version_id;

    UPDATE public.questions
    SET status = 'published',
        updated_at = now()
    WHERE id = v_version.question_id;

    PERFORM set_config('app.qf_lifecycle_write', 'off', true);

    RETURN jsonb_build_object(
        'success', true,
        'version_id', p_version_id,
        'question_id', v_version.question_id,
        'superseded_version_id', v_previous
    );
END;
$function$;

-- ------------------------------------------------------------------ 7. the servable check (087 + never a time-sensitive question)
CREATE OR REPLACE FUNCTION public.fn_qf_version_is_servable(p_version_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT public.fn_qf_version_key_problem(p_version_id) IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.question_versions v
                       JOIN public.questions q ON q.id = v.question_id
                      WHERE v.id = p_version_id AND q.time_sensitive);
$function$;

DO $proof$
DECLARE
    f text;
BEGIN
    IF (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND (
            (table_name = 'question_sources' AND column_name = 'exam_date' AND data_type = 'date' AND is_nullable = 'YES')
         OR (table_name = 'question_sources' AND column_name = 'shift' AND data_type = 'smallint' AND is_nullable = 'YES')
         OR (table_name = 'questions' AND column_name = 'time_sensitive' AND data_type = 'boolean' AND is_nullable = 'NO' AND column_default = 'false'))) <> 3
       OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.question_sources'::regclass AND conname = 'question_sources_shift_1_6' AND convalidated) THEN
        RAISE EXCEPTION 'IMPORTER_POLISH_B_174_PROOF: a column or the shift check is not as intended';
    END IF;
    IF EXISTS (SELECT 1 FROM public.questions WHERE time_sensitive) THEN
        RAISE EXCEPTION 'IMPORTER_POLISH_B_174_PROOF: a question became time-sensitive';
    END IF;
    -- the freeze check is exactly what it was
    IF md5(pg_get_functiondef('public.fn_qf_enforce_question_version_integrity()'::regprocedure)) <> 'd0ed49f682fd6ee8d91502be28f3ae45' THEN
        RAISE EXCEPTION 'IMPORTER_POLISH_B_174_PROOF: the version freeze check changed';
    END IF;
    -- security settings and grants are what they were
    FOREACH f IN ARRAY ARRAY['public.fn_import_question_drafts(jsonb,uuid)', 'public.fn_update_question_draft(uuid,uuid,jsonb)', 'public.fn_create_question_revision(uuid,uuid,jsonb)', 'public.fn_publish_question_version(uuid,uuid)'] LOOP
        IF NOT (SELECT prosecdef AND proconfig @> ARRAY['search_path=public, pg_temp'] FROM pg_proc WHERE oid = f::regprocedure)
           OR has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
           OR NOT has_function_privilege('service_role', f, 'EXECUTE') THEN
            RAISE EXCEPTION 'IMPORTER_POLISH_B_174_PROOF: % lost its security settings', f;
        END IF;
    END LOOP;
    IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_qf_version_is_servable(uuid)'::regprocedure)
       OR has_function_privilege('anon', 'public.fn_qf_version_is_servable(uuid)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.fn_qf_version_is_servable(uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'IMPORTER_POLISH_B_174_PROOF: the servable check lost its security settings';
    END IF;
END
$proof$;
