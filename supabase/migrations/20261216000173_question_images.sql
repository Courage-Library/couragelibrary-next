-- =====================================================================================================================
-- 173 BULK-IMPORT-IMAGES: questions with figures.
--   Function BODIES only. No table, column, index, trigger, grant or new function; the four functions keep their signature,
--   SECURITY DEFINER, search_path and grants (CREATE OR REPLACE). The columns exist since the first schema:
--   question_versions.question_image_url / options_type ('text' | 'image'), question_options.option_image_url.
--   1. fn_qf_assert_item_shape      an image is accepted only as OUR stored file (pattern below); an option needs a text OR an
--                                   image; anything else is refused (QF_IMAGE_INVALID / QF_ITEM_INVALID).
--   2. fn_import_question_drafts    stores the figure, the option images and options_type; refuses images from AI_EXTERNAL.
--   3. fn_update_question_draft     stores them on an edited draft (the payload is complete: a missing image is removed).
--   4. fn_create_question_revision  stores them on a new draft revision.
--   options_type: 'image' when all four options have an image, else 'text' (a mixed question is 'text' + option images).
--   Duplicates (owner, option B): wording + figure fingerprint. The checksum of a TEXT-ONLY question is unchanged; with images
--   it is the stem + the figure's content hash + the sorted option-image hashes, through the same fn_question_stem_checksum.
-- NO data is written. Existing rows keep their values and checksums.
-- Order: backup -> TLS check -> CI-DB-WAIT -> dry-run -> apply -> live gates -> push the code (DEPLOY-BEFORE-ACTIVATE: the old
--   code never sends an image field, so applying first is safe; the new code before 173 would be refused with images, never wrong).
-- Rollback: docs/database/rollback/173_rollback.sql. No BEGIN / COMMIT (the runner owns the transaction).
-- Gates: BULK-IMPORT-IMAGES (offline) + the live QF1 DB suite (scripts/test_qf1_db.cjs) + the _qa-course gates.
-- =====================================================================================================================

DO $pre$
DECLARE
    r record;
BEGIN
    FOR r IN SELECT * FROM (VALUES
            ('public.fn_qf_assert_item_shape(jsonb,text)', '3256772a0cb95fbc05ce5ddd2d7500d6'),
            ('public.fn_import_question_drafts(jsonb,uuid)', 'b56259538856e9f9250c8869a2416685'),
            ('public.fn_update_question_draft(uuid,uuid,jsonb)', '30931da02324409ffc4a168205fcfb9b'),
            ('public.fn_create_question_revision(uuid,uuid,jsonb)', 'bbb1a252c7a191a58af5a48096a0df15')
        ) AS f(sig, def_md5) LOOP
        IF to_regprocedure(r.sig) IS NULL OR md5(pg_get_functiondef(r.sig::regprocedure)) <> r.def_md5 THEN
            RAISE EXCEPTION 'QUESTION_IMAGES_173_PREFLIGHT: % is not the definition 173 was written against', r.sig;
        END IF;
    END LOOP;
    IF (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'
          AND (table_name, column_name) IN (('question_versions', 'question_image_url'), ('question_versions', 'options_type'), ('question_options', 'option_image_url'))) <> 3 THEN
        RAISE EXCEPTION 'QUESTION_IMAGES_173_PREFLIGHT: an image column is missing';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1. the shape check
CREATE OR REPLACE FUNCTION public.fn_qf_assert_item_shape(p_item JSONB, p_label TEXT)
RETURNS VOID
LANGUAGE plpgsql
IMMUTABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_keys TEXT[];
BEGIN
    IF p_item IS NULL OR jsonb_typeof(p_item) <> 'object' THEN
        RAISE EXCEPTION 'QF_ITEM_INVALID: % is not an object', p_label;
    END IF;
    IF COALESCE(btrim(p_item->>'stem'), '') = '' THEN
        RAISE EXCEPTION 'QF_ITEM_INVALID: % has an empty stem', p_label;
    END IF;
    IF char_length(p_item->>'stem') > 2000 THEN
        RAISE EXCEPTION 'QF_ITEM_INVALID: % stem exceeds 2000 characters', p_label;
    END IF;
    IF jsonb_typeof(p_item->'options') IS DISTINCT FROM 'array' OR jsonb_array_length(p_item->'options') <> 4 THEN
        RAISE EXCEPTION 'QF_ITEM_INVALID: % must have exactly 4 options', p_label;
    END IF;
    SELECT array_agg(o->>'key' ORDER BY o->>'key') INTO v_keys
    FROM jsonb_array_elements(p_item->'options') o;
    IF v_keys IS DISTINCT FROM ARRAY['A','B','C','D'] THEN
        RAISE EXCEPTION 'QF_ITEM_INVALID: % option keys must be exactly A, B, C, D', p_label;
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_item->'options') o
                WHERE COALESCE(btrim(o->>'text'), '') = '' AND COALESCE(o->>'option_image_url', '') = '') THEN
        RAISE EXCEPTION 'QF_ITEM_INVALID: % has an empty option text', p_label;
    END IF;
    IF NOT (COALESCE(p_item->>'correct_key', '') = ANY (v_keys)) THEN
        RAISE EXCEPTION 'QF_ITEM_INVALID: % correct_key is not one of the options', p_label;
    END IF;
    IF char_length(COALESCE(p_item->>'explanation_md', '')) < 40 THEN
        RAISE EXCEPTION 'QF_ITEM_INVALID: % explanation must be at least 40 characters', p_label;
    END IF;
    -- 173: an image is one of OUR stored files only (https, a Supabase storage host, bucket question-images, a content-hash
    -- WebP name; nothing before or after it). The app checks the exact host and that the file exists before this point.
    IF p_item ?| ARRAY['image_url', 'imageUrl']
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_item->'options') o WHERE o ?| ARRAY['image_url', 'imageUrl']) THEN
        RAISE EXCEPTION 'QF_ITEM_INVALID: % has an unknown image field', p_label;
    END IF;
    IF COALESCE(jsonb_typeof(p_item->'question_image_url'), 'null') <> 'null'
       AND (jsonb_typeof(p_item->'question_image_url') <> 'string' OR p_item->>'question_image_url' !~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/question-images/questions/[0-9a-f]{64}\.webp$') THEN
        RAISE EXCEPTION 'QF_IMAGE_INVALID: % question image is not one of our stored images', p_label;
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_item->'options') o
                WHERE COALESCE(jsonb_typeof(o->'option_image_url'), 'null') <> 'null'
                  AND (jsonb_typeof(o->'option_image_url') <> 'string' OR o->>'option_image_url' !~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/question-images/questions/[0-9a-f]{64}\.webp$')) THEN
        RAISE EXCEPTION 'QF_IMAGE_INVALID: % has an option image that is not one of our stored images', p_label;
    END IF;
END;
$$;

-- ------------------------------------------------------------------ 2. the one import path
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

        INSERT INTO public.questions (canonical_topic_id, subtopic_id, status, exam_id)
        VALUES (v_topic_id, v_subtopic_id, 'draft', v_exam_id)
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

-- ------------------------------------------------------------------ 3. edit a draft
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

    PERFORM set_config('app.qf_lifecycle_write', 'off', true);

    RETURN jsonb_build_object('success', true, 'version_id', p_version_id, 'lifecycle_status', 'DRAFT');
END;
$$;

-- ------------------------------------------------------------------ 4. a new draft revision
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

    RETURN jsonb_build_object('success', true, 'question_id', p_question_id, 'version_id', v_version_id, 'version_number', v_next_version);
END;
$$;

DO $proof$
DECLARE
    v_url text := 'https://projectref.supabase.co/storage/v1/object/public/question-images/questions/' || repeat('a', 64) || '.webp';
    v_base jsonb := jsonb_build_object('stem', 'Which figure comes next?', 'correct_key', 'A', 'explanation_md', repeat('x', 40),
        'options', jsonb_build_array(jsonb_build_object('key', 'A', 'text', '1'), jsonb_build_object('key', 'B', 'text', '2'),
                                     jsonb_build_object('key', 'C', 'text', '3'), jsonb_build_object('key', 'D', 'text', '4')));
    v_bad text;
    v_refused boolean;
    f text;
BEGIN
    -- accepted: text only; a figure; an option that is only an image
    PERFORM public.fn_qf_assert_item_shape(v_base, 'proof');
    PERFORM public.fn_qf_assert_item_shape(v_base || jsonb_build_object('question_image_url', v_url), 'proof');
    PERFORM public.fn_qf_assert_item_shape(jsonb_set(v_base, '{options,0}', jsonb_build_object('key', 'A', 'text', '', 'option_image_url', v_url)), 'proof');
    -- refused, as the question figure and as an option image
    FOREACH v_bad IN ARRAY ARRAY[
        replace(v_url, 'https:', 'http:'), 'https://example.com/q.webp', replace(v_url, '.supabase.co/', '.supabase.co.example.com/'),
        replace(v_url, 'https://', 'https://user@'), replace(v_url, '.supabase.co/', '.supabase.co:8443/'), v_url || '?x=1', v_url || '#x', v_url || E'\n',
        replace(v_url, '/questions/', '/questions/../questions/'), replace(v_url, 'question-images', 'store-rewards'),
        replace(v_url, '.webp', '.svg'), replace(v_url, '.webp', '.webp.svg'), upper(v_url), 'javascript:alert(1)',
        'data:image/webp;base64,AAAA', '![x](' || v_url || ')', 'questions/' || repeat('a', 64) || '.webp', replace(v_url, repeat('a', 64), repeat('a', 63)), ''] LOOP
        FOR i IN 1 .. 2 LOOP
            v_refused := false;
            BEGIN
                PERFORM public.fn_qf_assert_item_shape(CASE i
                    WHEN 1 THEN v_base || jsonb_build_object('question_image_url', v_bad)
                    ELSE jsonb_set(v_base, '{options,0}', jsonb_build_object('key', 'A', 'text', '1', 'option_image_url', v_bad)) END, 'proof');
            EXCEPTION WHEN raise_exception THEN
                v_refused := true;
            END;
            IF NOT v_refused THEN
                RAISE EXCEPTION 'QUESTION_IMAGES_173_PROOF: an address outside our bucket was accepted';
            END IF;
        END LOOP;
    END LOOP;
    -- the security settings and grants are what they were
    FOREACH f IN ARRAY ARRAY['public.fn_qf_assert_item_shape(jsonb,text)', 'public.fn_import_question_drafts(jsonb,uuid)', 'public.fn_update_question_draft(uuid,uuid,jsonb)', 'public.fn_create_question_revision(uuid,uuid,jsonb)'] LOOP
        IF NOT (SELECT prosecdef AND proconfig @> ARRAY['search_path=public, pg_temp'] FROM pg_proc WHERE oid = f::regprocedure)
           OR has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
           OR NOT has_function_privilege('service_role', f, 'EXECUTE') THEN
            RAISE EXCEPTION 'QUESTION_IMAGES_173_PROOF: % lost its security settings', f;
        END IF;
    END LOOP;
END
$proof$;
