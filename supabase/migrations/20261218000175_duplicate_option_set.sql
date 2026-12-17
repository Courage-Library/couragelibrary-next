-- =====================================================================================================================
-- 175 IMPORTER-FIXPACK: when two questions are the same question (owner rule, 17 Dec 2026).
--   The stored checksum (fn_question_stem_checksum of wording + figures) is UNCHANGED and no row is rehashed or written.
--   Three function BODIES change in ONE place each, the duplicate check (same signature, security, search_path and grants:
--   CREATE OR REPLACE; every other line is the 174 body, byte for byte — gate IMPORTER-FIXPACK FIX-175 compares them):
--      fn_import_question_drafts     a same-checksum version is a duplicate only with the same option set + the same right answer;
--      fn_update_question_draft      the same option set + another right answer = QF_CONFLICTING_ANSWER; other options = another
--      fn_create_question_revision   question ("Find the odd one out." with other options imports)
--   An option = fn_question_stem_checksum(its text) + ':' + its picture's hash; the right answer = the right OPTION, not its letter.
--   The TypeScript Gate 5 decides with the same rule first (lib/questions/duplicate-rule.ts); this is the in-transaction re-check.
--   Untouched: fn_question_stem_checksum, fn_qf_find_exact_duplicates, fn_qf_assert_item_shape (Gate 1 rules incl. the 40-character
--   explanation), fn_publish_question_version, fn_qf_version_is_servable, the version freeze check (md5 pre- and post-checked).
-- NO row is written. Order: backup -> TLS check -> CI-DB-WAIT -> dry-run -> owner "apply" -> apply -> live gates -> push the code
--   (DEPLOY-BEFORE-ACTIVATE: the code on main keeps working on 175 — it only refuses less; the new code needs 175 for odd-one-out
--   pairs, which the old database would refuse at save).
-- Rollback: docs/database/rollback/175_rollback.sql (the 174 bodies). No BEGIN / COMMIT (the runner owns the transaction).
-- Gates: IMPORTER-FIXPACK (offline) + scripts/db/test-importer-fixpack-local.cjs (local PostgreSQL) + the QF1 live gates.
-- =====================================================================================================================

DO $pre$
DECLARE
    r record;
BEGIN
    FOR r IN SELECT * FROM (VALUES
            ('public.fn_import_question_drafts(jsonb,uuid)', '2b4c91c3c30dce6962c7257ac93243ce'),
            ('public.fn_update_question_draft(uuid,uuid,jsonb)', '25a75cdf2c89379aa7c5b7c7219eee90'),
            ('public.fn_create_question_revision(uuid,uuid,jsonb)', '761398d95516dfebe63f6832853d10f7'),
            ('public.fn_qf_enforce_question_version_integrity()', 'd0ed49f682fd6ee8d91502be28f3ae45'),
            ('public.fn_question_stem_checksum(text)', '6ea0f51e152340118defe6c5e75d4c91'),
            ('public.fn_qf_assert_item_shape(jsonb,text)', '55aacf1b9ad33531fa55d3396caceaa6')
        ) AS f(sig, def_md5) LOOP
        IF to_regprocedure(r.sig) IS NULL OR md5(pg_get_functiondef(r.sig::regprocedure)) <> r.def_md5 THEN
            RAISE EXCEPTION 'IMPORTER_FIXPACK_175_PREFLIGHT: % is not the definition 175 was written against', r.sig;
        END IF;
    END LOOP;
END
$pre$;

-- ------------------------------------------------------------------ 1. the one import path (174 + the option-set duplicate rule)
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
    v_options TEXT[];         -- 175
    v_answer TEXT;            -- 175
    v_dup_same_answer BOOLEAN; -- 175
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
        -- 175 IMPORTER-FIXPACK (owner rule 2026-12-17): the same checksum is a duplicate only with the same OPTION SET (each option =
        -- the checksum of its text + its picture's hash, any order) and the same RIGHT ANSWER (the right option, not its letter). The
        -- same question and options with another right answer is refused as a conflicting answer. The checksum is unchanged.
        v_options := (SELECT array_agg(i.id ORDER BY i.id COLLATE "C") FROM (SELECT public.fn_question_stem_checksum(COALESCE(o->>'text', '')) || ':' || COALESCE(substring(o->>'option_image_url' from '([0-9a-f]{64})\.webp$'), '') AS id FROM jsonb_array_elements(v_item->'options') o) i);
        v_answer := (SELECT public.fn_question_stem_checksum(COALESCE(o->>'text', '')) || ':' || COALESCE(substring(o->>'option_image_url' from '([0-9a-f]{64})\.webp$'), '') FROM jsonb_array_elements(v_item->'options') o WHERE o->>'key' = v_item->>'correct_key' LIMIT 1);
        SELECT qv.id, COALESCE(de.title, 'no exam yet'),
               (SELECT public.fn_question_stem_checksum(COALESCE(so.option_text, '')) || ':' || COALESCE(substring(so.option_image_url from '([0-9a-f]{64})\.webp$'), '')
                  FROM public.question_options so
                  JOIN public.question_answers sa ON sa.question_version_id = so.question_version_id AND sa.correct_option_key = so.option_key
                 WHERE so.question_version_id = qv.id LIMIT 1) IS NOT DISTINCT FROM v_answer
        INTO v_dup, v_dup_exam, v_dup_same_answer
        FROM public.question_versions qv
        JOIN public.questions q ON q.id = qv.question_id
        LEFT JOIN public.exams de ON de.id = q.exam_id
        WHERE q.canonical_topic_id = v_topic_id
          AND qv.content_checksum = v_checksum
          AND qv.lifecycle_status <> 'REJECTED'
          AND (SELECT array_agg(public.fn_question_stem_checksum(COALESCE(so.option_text, '')) || ':' || COALESCE(substring(so.option_image_url from '([0-9a-f]{64})\.webp$'), '') ORDER BY public.fn_question_stem_checksum(COALESCE(so.option_text, '')) || ':' || COALESCE(substring(so.option_image_url from '([0-9a-f]{64})\.webp$'), '') COLLATE "C") FROM public.question_options so WHERE so.question_version_id = qv.id) IS NOT DISTINCT FROM v_options
        ORDER BY 3 DESC
        LIMIT 1;

        IF v_dup IS NOT NULL AND v_dup_same_answer THEN
            RAISE EXCEPTION 'QF_DUPLICATE: % duplicates existing question version % (already in exam: %)', v_label, left(v_dup::text, 8), v_dup_exam;
        ELSIF v_dup IS NOT NULL THEN
            RAISE EXCEPTION 'QF_CONFLICTING_ANSWER: % has the same question and options as existing question version % but another right answer (already in exam: %)', v_label, left(v_dup::text, 8), v_dup_exam;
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

-- ------------------------------------------------------------------ 2. edit a draft (174 + the option-set duplicate rule)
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
    v_options TEXT[];         -- 175
    v_answer TEXT;            -- 175
    v_dup_same_answer BOOLEAN; -- 175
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

    -- 175 IMPORTER-FIXPACK (owner rule 2026-12-17): the same checksum is a duplicate only with the same OPTION SET (each option =
    -- the checksum of its text + its picture's hash, any order) and the same RIGHT ANSWER (the right option, not its letter). The
    -- same question and options with another right answer is refused as a conflicting answer. The checksum is unchanged.
    v_options := (SELECT array_agg(i.id ORDER BY i.id COLLATE "C") FROM (SELECT public.fn_question_stem_checksum(COALESCE(o->>'text', '')) || ':' || COALESCE(substring(o->>'option_image_url' from '([0-9a-f]{64})\.webp$'), '') AS id FROM jsonb_array_elements(p_payload->'options') o) i);
    v_answer := (SELECT public.fn_question_stem_checksum(COALESCE(o->>'text', '')) || ':' || COALESCE(substring(o->>'option_image_url' from '([0-9a-f]{64})\.webp$'), '') FROM jsonb_array_elements(p_payload->'options') o WHERE o->>'key' = p_payload->>'correct_key' LIMIT 1);
    SELECT qv.id,
           (SELECT public.fn_question_stem_checksum(COALESCE(so.option_text, '')) || ':' || COALESCE(substring(so.option_image_url from '([0-9a-f]{64})\.webp$'), '')
              FROM public.question_options so
              JOIN public.question_answers sa ON sa.question_version_id = so.question_version_id AND sa.correct_option_key = so.option_key
             WHERE so.question_version_id = qv.id LIMIT 1) IS NOT DISTINCT FROM v_answer
    INTO v_dup, v_dup_same_answer
    FROM public.question_versions qv
    JOIN public.questions q ON q.id = qv.question_id
    WHERE q.canonical_topic_id = v_topic_id
      AND qv.content_checksum = v_checksum
      AND qv.lifecycle_status <> 'REJECTED'
      AND qv.question_id <> v_version.question_id
      AND (SELECT array_agg(public.fn_question_stem_checksum(COALESCE(so.option_text, '')) || ':' || COALESCE(substring(so.option_image_url from '([0-9a-f]{64})\.webp$'), '') ORDER BY public.fn_question_stem_checksum(COALESCE(so.option_text, '')) || ':' || COALESCE(substring(so.option_image_url from '([0-9a-f]{64})\.webp$'), '') COLLATE "C") FROM public.question_options so WHERE so.question_version_id = qv.id) IS NOT DISTINCT FROM v_options
    ORDER BY 2 DESC
    LIMIT 1;
    IF v_dup IS NOT NULL AND v_dup_same_answer THEN
        RAISE EXCEPTION 'QF_DUPLICATE: edited stem duplicates existing question version %', left(v_dup::text, 8);
    ELSIF v_dup IS NOT NULL THEN
        RAISE EXCEPTION 'QF_CONFLICTING_ANSWER: edited question has the same question and options as existing question version % but another right answer', left(v_dup::text, 8);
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

-- ------------------------------------------------------------------ 3. a new draft revision (174 + the option-set duplicate rule)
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
    v_options TEXT[];         -- 175
    v_answer TEXT;            -- 175
    v_dup_same_answer BOOLEAN; -- 175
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
    -- 175 IMPORTER-FIXPACK (owner rule 2026-12-17): the same checksum is a duplicate only with the same OPTION SET (each option =
    -- the checksum of its text + its picture's hash, any order) and the same RIGHT ANSWER (the right option, not its letter). The
    -- same question and options with another right answer is refused as a conflicting answer. The checksum is unchanged.
    v_options := (SELECT array_agg(i.id ORDER BY i.id COLLATE "C") FROM (SELECT public.fn_question_stem_checksum(COALESCE(o->>'text', '')) || ':' || COALESCE(substring(o->>'option_image_url' from '([0-9a-f]{64})\.webp$'), '') AS id FROM jsonb_array_elements(p_payload->'options') o) i);
    v_answer := (SELECT public.fn_question_stem_checksum(COALESCE(o->>'text', '')) || ':' || COALESCE(substring(o->>'option_image_url' from '([0-9a-f]{64})\.webp$'), '') FROM jsonb_array_elements(p_payload->'options') o WHERE o->>'key' = p_payload->>'correct_key' LIMIT 1);
    SELECT qv.id,
           (SELECT public.fn_question_stem_checksum(COALESCE(so.option_text, '')) || ':' || COALESCE(substring(so.option_image_url from '([0-9a-f]{64})\.webp$'), '')
              FROM public.question_options so
              JOIN public.question_answers sa ON sa.question_version_id = so.question_version_id AND sa.correct_option_key = so.option_key
             WHERE so.question_version_id = qv.id LIMIT 1) IS NOT DISTINCT FROM v_answer
    INTO v_dup, v_dup_same_answer
    FROM public.question_versions qv
    JOIN public.questions q ON q.id = qv.question_id
    WHERE q.canonical_topic_id = v_topic_id
      AND qv.content_checksum = v_checksum
      AND qv.lifecycle_status <> 'REJECTED'
      AND qv.question_id <> p_question_id
      AND (SELECT array_agg(public.fn_question_stem_checksum(COALESCE(so.option_text, '')) || ':' || COALESCE(substring(so.option_image_url from '([0-9a-f]{64})\.webp$'), '') ORDER BY public.fn_question_stem_checksum(COALESCE(so.option_text, '')) || ':' || COALESCE(substring(so.option_image_url from '([0-9a-f]{64})\.webp$'), '') COLLATE "C") FROM public.question_options so WHERE so.question_version_id = qv.id) IS NOT DISTINCT FROM v_options
    ORDER BY 2 DESC
    LIMIT 1;
    IF v_dup IS NOT NULL AND v_dup_same_answer THEN
        RAISE EXCEPTION 'QF_DUPLICATE: revised stem duplicates existing question version %', left(v_dup::text, 8);
    ELSIF v_dup IS NOT NULL THEN
        RAISE EXCEPTION 'QF_CONFLICTING_ANSWER: revised question has the same question and options as existing question version % but another right answer', left(v_dup::text, 8);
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

DO $proof$
DECLARE
    f text;
BEGIN
    -- the checksum, the item shape check (Gate 1 in SQL) and the freeze check are exactly what they were
    IF md5(pg_get_functiondef('public.fn_qf_enforce_question_version_integrity()'::regprocedure)) <> 'd0ed49f682fd6ee8d91502be28f3ae45'
       OR md5(pg_get_functiondef('public.fn_question_stem_checksum(text)'::regprocedure)) <> '6ea0f51e152340118defe6c5e75d4c91'
       OR md5(pg_get_functiondef('public.fn_qf_assert_item_shape(jsonb,text)'::regprocedure)) <> '55aacf1b9ad33531fa55d3396caceaa6' THEN
        RAISE EXCEPTION 'IMPORTER_FIXPACK_175_PROOF: a function outside the three changed';
    END IF;
    -- security settings and grants are what they were
    FOREACH f IN ARRAY ARRAY['public.fn_import_question_drafts(jsonb,uuid)', 'public.fn_update_question_draft(uuid,uuid,jsonb)', 'public.fn_create_question_revision(uuid,uuid,jsonb)'] LOOP
        IF NOT (SELECT prosecdef AND proconfig @> ARRAY['search_path=public, pg_temp'] FROM pg_proc WHERE oid = f::regprocedure)
           OR has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
           OR NOT has_function_privilege('service_role', f, 'EXECUTE') THEN
            RAISE EXCEPTION 'IMPORTER_FIXPACK_175_PROOF: % lost its security settings', f;
        END IF;
    END LOOP;
END
$proof$;
