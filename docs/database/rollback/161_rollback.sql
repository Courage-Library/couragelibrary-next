-- 161 rollback (SECTION-CHOICE-GROUP) — drops the two attempt triggers, the pattern guard (INSERT / UPDATE / DELETE:
-- the group edit lock and the grouped-section delete lock), the setter and their functions; restores fn_mock_build /
-- fn_mock_build_state (the 160 definitions) and fn_attempt_answer_writable (the 146 definition) byte-exactly (pg_get_functiondef text; md5 217f171367bb1ac7df7c7953071f7789 / e85453365c7fe4081395917163f45304 /
-- e421a820cddd35c019c952a77ace35b5 = 161's preflight pins); then drops test_attempts.chosen_section_ids and
-- mock_sections.choice_group.
-- REFUSED (nothing changes) while a grouped mock section or an attempt with a choice exists: the 160 runtime would serve
-- and score every alternative of such a mock. Unpublish / delete those mocks first (owner decision).
-- Run through scripts/db/apply-migration.cjs (no BEGIN / COMMIT here).
-- ROLLBACK-CHAIN: run first: none

DO $pre$
BEGIN
    IF EXISTS (SELECT 1 FROM public.mock_sections WHERE choice_group IS NOT NULL)
       OR EXISTS (SELECT 1 FROM public.test_attempts WHERE chosen_section_ids IS NOT NULL) THEN
        RAISE EXCEPTION 'SECTION_CHOICE_GROUP_161_ROLLBACK: a grouped mock section / an attempt with a choice exists — the 160 runtime would serve every alternative';
    END IF;
END
$pre$;

DROP TRIGGER IF EXISTS trg_test_attempts_choice_check ON public.test_attempts;
DROP TRIGGER IF EXISTS trg_test_attempts_choice_lock ON public.test_attempts;
DROP TRIGGER IF EXISTS trg_pattern_sections_choice_group_guard ON public.pattern_sections;
DROP FUNCTION IF EXISTS public.fn_test_attempts_choice_check();
DROP FUNCTION IF EXISTS public.fn_test_attempts_choice_lock();
DROP FUNCTION IF EXISTS public.fn_pattern_sections_choice_group_guard();
DROP FUNCTION IF EXISTS public.fn_pattern_section_set_choice_group(uuid, text, uuid, text);

CREATE OR REPLACE FUNCTION public.fn_mock_build_state(p_mock_test_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
    WITH secs AS (
        SELECT ms.section_order, ms.section_name, ms.num_questions,
               (SELECT count(*)::int FROM public.mock_questions mq WHERE mq.mock_section_id = ms.id) AS built
          FROM public.mock_sections ms WHERE ms.mock_test_id = p_mock_test_id
    )
    SELECT jsonb_build_object(
        'built', EXISTS (SELECT 1 FROM public.mock_questions WHERE mock_test_id = p_mock_test_id)
                 OR EXISTS (SELECT 1 FROM secs),
        'complete', EXISTS (SELECT 1 FROM secs) AND NOT EXISTS (SELECT 1 FROM secs WHERE built <> num_questions OR num_questions < 1),
        'questions', COALESCE((SELECT sum(built) FROM secs), 0),
        'sections', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', section_name, 'required', num_questions, 'built', built) ORDER BY section_order) FROM secs), '[]'::jsonb));
$function$
;

CREATE OR REPLACE FUNCTION public.fn_mock_build(p_mock_test_id uuid, p_plan jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_mock record;
    v_exam uuid;
    v_item jsonb;
    v_ps record;
    v_req int;
    v_have int;
    v_short jsonb := '[]'::jsonb;
    v_idx int := 0;
    v_q int := 0;
    v_sec uuid;
    v_n int;
    v_tq int := 0;
    v_tm numeric := 0;
    v_state jsonb;
BEGIN
    -- the lock: two first publishes / builds of one mock run one after the other; the second sees it built
    SELECT m.id, t.pattern_id INTO v_mock
      FROM public.mock_tests m JOIN public.mock_templates t ON t.id = m.template_id
     WHERE m.id = p_mock_test_id
       FOR UPDATE OF m;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'MOCK_BUILD: mock test % not found', p_mock_test_id USING ERRCODE = 'P0002';
    END IF;

    v_state := public.fn_mock_build_state(p_mock_test_id);
    IF (v_state ->> 'built')::boolean THEN
        IF NOT (v_state ->> 'complete')::boolean THEN
            RAISE EXCEPTION 'MOCK_BUILD_PARTIAL: mock % has sections or questions but is not complete: %', p_mock_test_id, v_state -> 'sections' USING ERRCODE = 'P0001';
        END IF;
        RETURN jsonb_build_object('state', 'ALREADY_BUILT') || v_state;  -- never rebuilt, never touched
    END IF;

    SELECT cy.exam_id INTO v_exam
      FROM public.exam_patterns p JOIN public.exam_cycles cy ON cy.id = p.exam_cycle_id
     WHERE p.id = v_mock.pattern_id;
    IF v_exam IS NULL THEN
        RAISE EXCEPTION 'MOCK_BUILD: the mock''s pattern has no exam' USING ERRCODE = 'P0001';
    END IF;
    IF p_plan IS NULL OR jsonb_typeof(p_plan) <> 'array' OR jsonb_array_length(p_plan) = 0 THEN
        RAISE EXCEPTION 'MOCK_BUILD: the plan lists no section' USING ERRCODE = '22023';
    END IF;
    IF (SELECT count(DISTINCT x ->> 'pattern_section_id') FROM jsonb_array_elements(p_plan) x) <> jsonb_array_length(p_plan) THEN
        RAISE EXCEPTION 'MOCK_BUILD: a section is listed twice' USING ERRCODE = '22023';
    END IF;

    -- check every section first: one short section → nothing is written
    FOR v_item IN SELECT x FROM jsonb_array_elements(p_plan) x LOOP
        SELECT ps.id, ps.subject_id, ps.section_name INTO v_ps
          FROM public.pattern_sections ps
         WHERE ps.id = (v_item ->> 'pattern_section_id')::uuid AND ps.pattern_id = v_mock.pattern_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'MOCK_BUILD: section % is not a section of the mock''s pattern', v_item ->> 'pattern_section_id' USING ERRCODE = '22023';
        END IF;
        v_req := (v_item ->> 'required')::int;
        IF v_req IS NULL OR v_req < 1 OR v_req > 500 THEN
            RAISE EXCEPTION 'MOCK_BUILD: section "%" needs a question count between 1 and 500', v_ps.section_name USING ERRCODE = '22023';
        END IF;
        SELECT c.eligible INTO v_have FROM public.fn_mock_section_counts(v_exam, ARRAY[v_ps.subject_id]) c;
        IF v_have < v_req THEN
            v_short := v_short || jsonb_build_object('section', v_ps.section_name, 'required', v_req, 'eligible', v_have);
        END IF;
    END LOOP;
    IF jsonb_array_length(v_short) > 0 THEN
        RAISE EXCEPTION 'MOCK_SHORT: %', v_short::text USING ERRCODE = 'P0001';
    END IF;

    FOR v_item IN SELECT x FROM jsonb_array_elements(p_plan) x LOOP
        v_idx := v_idx + 1;
        SELECT ps.id, ps.subject_id, ps.section_name, ps.marks_per_question, ps.negative_mark INTO v_ps
          FROM public.pattern_sections ps WHERE ps.id = (v_item ->> 'pattern_section_id')::uuid;
        v_req := (v_item ->> 'required')::int;
        INSERT INTO public.mock_sections (mock_test_id, subject_id, section_name, section_order, num_questions, marks_per_question, negative_mark)
        VALUES (p_mock_test_id, v_ps.subject_id, v_ps.section_name, v_idx, v_req, v_ps.marks_per_question, v_ps.negative_mark)
        RETURNING id INTO v_sec;
        -- the same pick as before (oldest eligible question first: created_at, id); the negative mark as set (0 stays 0)
        INSERT INTO public.mock_questions (mock_test_id, mock_section_id, question_version_id, question_order, marks, negative_mark)
        SELECT p_mock_test_id, v_sec, e.vid, v_q + e.rn, v_ps.marks_per_question, v_ps.negative_mark
          FROM (
            SELECT v.id AS vid, row_number() OVER (ORDER BY q.created_at, q.id)::int AS rn
              FROM public.questions q
              JOIN public.canonical_taxonomy_nodes t ON t.id = q.canonical_topic_id
              JOIN public.question_versions v ON v.question_id = q.id AND v.is_current AND v.lifecycle_status = 'PUBLISHED'
             WHERE q.exam_id = v_exam AND t.root_subject_id = v_ps.subject_id AND q.status = 'published'
               AND public.fn_qf_version_is_servable(v.id)
          ) e
         WHERE e.rn <= v_req;
        GET DIAGNOSTICS v_n = ROW_COUNT;
        IF v_n <> v_req THEN
            RAISE EXCEPTION 'MOCK_SHORT: [{"section": "%", "required": %, "eligible": %}]', v_ps.section_name, v_req, v_n USING ERRCODE = 'P0001';
        END IF;
        v_q := v_q + v_n;
        v_tq := v_tq + v_req;
        v_tm := v_tm + v_req * v_ps.marks_per_question;
    END LOOP;

    -- totals come from the built sections, never from typed values
    UPDATE public.mock_tests SET total_questions = v_tq, total_marks = v_tm, updated_at = now() WHERE id = p_mock_test_id;
    RETURN jsonb_build_object('state', 'BUILT') || public.fn_mock_build_state(p_mock_test_id);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.fn_attempt_answer_writable(p_attempt_id uuid, p_mock_question_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    SELECT EXISTS (
        SELECT 1
          FROM public.test_attempts ta
          JOIN public.mock_tests mt ON mt.id = ta.mock_test_id
          JOIN public.mock_questions mq ON mq.mock_test_id = ta.mock_test_id AND mq.id = p_mock_question_id
         WHERE ta.id = p_attempt_id
           AND ta.user_id = auth.uid()
           AND ta.status = 'in_progress'
           AND now() <= ta.started_at + make_interval(mins => mt.duration_minutes) + interval '30 seconds'
    );
$function$
;

ALTER TABLE public.test_attempts DROP COLUMN chosen_section_ids;
ALTER TABLE public.mock_sections DROP COLUMN choice_group;

DO $proof$
BEGIN
    IF md5(pg_get_functiondef('public.fn_mock_build(uuid,jsonb)'::regprocedure)) <> '217f171367bb1ac7df7c7953071f7789'
       OR md5(pg_get_functiondef('public.fn_mock_build_state(uuid)'::regprocedure)) <> 'e85453365c7fe4081395917163f45304'
       OR md5(pg_get_functiondef('public.fn_attempt_answer_writable(uuid,uuid)'::regprocedure)) <> 'e421a820cddd35c019c952a77ace35b5'
       OR to_regprocedure('public.fn_pattern_section_set_choice_group(uuid,text,uuid,text)') IS NOT NULL
       OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND ((table_name = 'mock_sections' AND column_name = 'choice_group') OR (table_name = 'test_attempts' AND column_name = 'chosen_section_ids'))) THEN
        RAISE EXCEPTION 'SECTION_CHOICE_GROUP_161_ROLLBACK_PROOF: the 160 / 146 definitions are not restored byte-exactly / a 161 object remains';
    END IF;
END
$proof$;
