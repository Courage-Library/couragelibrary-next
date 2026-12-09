-- 163 rollback (MOCK-MEDIUM) — drops the medium lock trigger and its function; restores fn_mock_build (the 161
-- definition) and fn_qf_guard_mock_question_version (the 160 definition) byte-exactly (pg_get_functiondef text; md5
-- 1649f2e2e050eede8e5559dec709fb09 / 4d385a081f96cfd8f20143a67ed43ea2 = 163's preflight pins); then drops the counter
-- fn_mock_eligible_counts, the two rules (fn_mock_medium_fits, fn_mock_question_used_elsewhere), the full-series test
-- (fn_mock_in_full_series) and mock_tests.medium. fn_public_exam_mocks is restored to its 145 definition (DROP + CREATE:
-- the result columns change back; the 145 body byte-exactly, md5(prosrc) = 163's preflight pin; the 145 grants) BEFORE the
-- column is dropped.
-- REFUSED (nothing changes) while a mock has a medium: the 161 builder / 160 guard would serve every language in it.
-- Clear those mocks' medium (only possible before they are built) or delete / unpublish them first (owner decision).
-- Note: after the rollback a new medium-NULL mock may again draw questions another mock of its exam already holds (Q7 off).
-- Run through scripts/db/apply-migration.cjs (no BEGIN / COMMIT here).
-- ROLLBACK-CHAIN: run first: none

DO $pre$
BEGIN
    IF EXISTS (SELECT 1 FROM public.mock_tests WHERE medium IS NOT NULL) THEN
        RAISE EXCEPTION 'MOCK_MEDIUM_163_ROLLBACK: a mock has a medium — the 161 builder / 160 guard would serve every language in it';
    END IF;
END
$pre$;

DROP TRIGGER IF EXISTS trg_mock_tests_medium_lock ON public.mock_tests;
DROP FUNCTION IF EXISTS public.fn_mock_tests_medium_lock();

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
    v_rows jsonb := '[]'::jsonb;
    v_groups text[];
    v_grp text;
    v_counted text[] := '{}';
    v_unequal text;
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

    -- check every section first (nothing is written before every check passed)
    FOR v_item IN SELECT x FROM jsonb_array_elements(p_plan) x LOOP
        SELECT ps.id, ps.subject_id, ps.section_name, ps.choice_group, ps.marks_per_question, ps.negative_mark INTO v_ps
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
        v_rows := v_rows || jsonb_build_object('id', v_ps.id, 'section', v_ps.section_name, 'group', v_ps.choice_group, 'required', v_req,
                                               'eligible', v_have, 'marks', v_ps.marks_per_question, 'negative', v_ps.negative_mark);
    END LOOP;

    -- SECTION-CHOICE-GROUP (161): a group counts only when the plan holds >= 2 of its members (one member = a normal section)
    v_groups := ARRAY(SELECT r ->> 'group' FROM jsonb_array_elements(v_rows) r WHERE r ->> 'group' IS NOT NULL GROUP BY r ->> 'group' HAVING count(*) >= 2);
    -- the members of a group are alternatives: equal questions, marks and negative mark, else the build is refused
    SELECT string_agg(g, ', ') INTO v_unequal FROM (
        SELECT r ->> 'group' AS g FROM jsonb_array_elements(v_rows) r WHERE r ->> 'group' = ANY (v_groups)
         GROUP BY r ->> 'group'
        HAVING count(DISTINCT ((r ->> 'required')::int, (r ->> 'marks')::numeric, (r ->> 'negative')::numeric)) > 1) u;
    IF v_unequal IS NOT NULL THEN
        RAISE EXCEPTION 'MOCK_GROUP_UNEQUAL: the alternatives of group(s) % differ in questions, marks or negative mark', v_unequal USING ERRCODE = 'P0001';
    END IF;
    -- short: a normal section without enough eligible questions, or a group where NO member has enough (then every member is named)
    SELECT COALESCE(jsonb_agg(jsonb_build_object('section', r ->> 'section', 'required', (r ->> 'required')::int, 'eligible', (r ->> 'eligible')::int) ORDER BY o), '[]'::jsonb)
      INTO v_short
      FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS e(r, o)
     WHERE CASE WHEN r ->> 'group' = ANY (v_groups)
                THEN NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_rows) m WHERE m ->> 'group' = r ->> 'group' AND (m ->> 'eligible')::int >= (m ->> 'required')::int)
                ELSE (r ->> 'eligible')::int < (r ->> 'required')::int END;
    IF jsonb_array_length(v_short) > 0 THEN
        RAISE EXCEPTION 'MOCK_SHORT: %', v_short::text USING ERRCODE = 'P0001';
    END IF;

    FOR v_item IN SELECT x FROM jsonb_array_elements(p_plan) x LOOP
        v_idx := v_idx + 1;
        SELECT ps.id, ps.subject_id, ps.section_name, ps.choice_group, ps.marks_per_question, ps.negative_mark INTO v_ps
          FROM public.pattern_sections ps WHERE ps.id = (v_item ->> 'pattern_section_id')::uuid;
        v_req := (v_item ->> 'required')::int;
        v_grp := CASE WHEN v_ps.choice_group = ANY (v_groups) THEN v_ps.choice_group END;
        INSERT INTO public.mock_sections (mock_test_id, subject_id, section_name, section_order, num_questions, choice_group, marks_per_question, negative_mark)
        VALUES (p_mock_test_id, v_ps.subject_id, v_ps.section_name, v_idx, v_req, v_grp, v_ps.marks_per_question, v_ps.negative_mark)
        RETURNING id INTO v_sec;
        -- an alternative without enough eligible questions stays listed and EMPTY ("not available yet"; it cannot be chosen)
        CONTINUE WHEN v_grp IS NOT NULL AND (SELECT (r ->> 'eligible')::int < v_req FROM jsonb_array_elements(v_rows) r WHERE (r ->> 'id')::uuid = v_ps.id);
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
        -- totals: every normal section + ONE member per group (the members are equal)
        IF v_grp IS NULL OR NOT (v_grp = ANY (v_counted)) THEN
            v_tq := v_tq + v_req;
            v_tm := v_tm + v_req * v_ps.marks_per_question;
            IF v_grp IS NOT NULL THEN
                v_counted := v_counted || v_grp;
            END IF;
        END IF;
    END LOOP;

    -- totals come from the built sections, never from typed values
    UPDATE public.mock_tests SET total_questions = v_tq, total_marks = v_tm, updated_at = now() WHERE id = p_mock_test_id;
    RETURN jsonb_build_object('state', 'BUILT') || public.fn_mock_build_state(p_mock_test_id);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.fn_qf_guard_mock_question_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_mock_exam uuid;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.question_versions
        WHERE id = NEW.question_version_id
          AND lifecycle_status = 'PUBLISHED'
          AND is_current = true
    ) THEN
        RAISE EXCEPTION 'QF_UNPUBLISHED_VERSION_IN_TEST: question version % is not the current PUBLISHED version', NEW.question_version_id;
    END IF;
    -- QB-KEY-1 (087): mock assembly (generator, admin builder, dynamic mocks, daily quiz) serves only valid-key versions.
    IF NOT public.fn_qf_version_is_servable(NEW.question_version_id) THEN
        RAISE EXCEPTION 'QF_INVALID_KEY_IN_TEST: question version % has no valid answer key', NEW.question_version_id;
    END IF;
    -- QB-KEY-1 (087): a retired (archived) question is never added to a new mock either (decision #53).
    IF NOT EXISTS (SELECT 1 FROM public.question_versions v JOIN public.questions q ON q.id = v.question_id WHERE v.id = NEW.question_version_id AND q.status = 'published') THEN
        RAISE EXCEPTION 'QF_ARCHIVED_QUESTION_IN_TEST: the question of version % is not published', NEW.question_version_id;
    END IF;
    -- MOCK-SAFETY-1 (160): the question belongs to the mock's exam (its pattern's exam, else its template's); the
    -- platform current-affairs quiz is cross-exam by design and exempt
    SELECT COALESCE(cy.exam_id, t.exam_id) INTO v_mock_exam
      FROM public.mock_tests m
      JOIN public.mock_templates t ON t.id = m.template_id
      LEFT JOIN public.exam_patterns p ON p.id = t.pattern_id
      LEFT JOIN public.exam_cycles cy ON cy.id = p.exam_cycle_id
     WHERE m.id = NEW.mock_test_id AND t.slug <> 'ca-daily-quiz-template';
    IF v_mock_exam IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.question_versions v JOIN public.questions q ON q.id = v.question_id
         WHERE v.id = NEW.question_version_id AND q.exam_id = v_mock_exam
    ) THEN
        RAISE EXCEPTION 'QF_EXAM_MISMATCH_IN_TEST: the question of version % belongs to another exam than the mock', NEW.question_version_id;
    END IF;
    RETURN NEW;
END;
$function$
;

DROP FUNCTION public.fn_public_exam_mocks(uuid);
CREATE FUNCTION public.fn_public_exam_mocks(p_exam_id uuid)
RETURNS TABLE (id uuid, title text, duration_minutes integer, total_questions integer, total_marks numeric, is_free boolean, test_type text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT m.id, m.title::text, m.duration_minutes::integer, m.total_questions::integer, m.total_marks::numeric, m.is_free, t.test_type::text
      FROM public.mock_tests m
      JOIN public.mock_templates t ON t.id = m.template_id
     WHERE t.exam_id = p_exam_id
       AND t.is_active = true
       AND m.status = 'published'
       AND m.is_dynamic = false
       AND m.slug NOT LIKE 'qa-fixture-run-%'
     ORDER BY m.title ASC
     LIMIT 60;
$$;
REVOKE ALL ON FUNCTION public.fn_public_exam_mocks(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_public_exam_mocks(uuid) TO anon, authenticated, service_role;

DROP FUNCTION IF EXISTS public.fn_mock_eligible_counts(uuid, uuid[]);
DROP FUNCTION IF EXISTS public.fn_mock_question_used_elsewhere(uuid, uuid, text, uuid);
DROP FUNCTION IF EXISTS public.fn_mock_in_full_series(uuid);
DROP FUNCTION IF EXISTS public.fn_mock_medium_fits(text, uuid, text);
ALTER TABLE public.mock_tests DROP COLUMN medium;

DO $proof$
BEGIN
    IF md5(pg_get_functiondef('public.fn_mock_build(uuid,jsonb)'::regprocedure)) <> '1649f2e2e050eede8e5559dec709fb09'
       OR md5(pg_get_functiondef('public.fn_qf_guard_mock_question_version()'::regprocedure)) <> '4d385a081f96cfd8f20143a67ed43ea2'
       OR to_regprocedure('public.fn_mock_eligible_counts(uuid,uuid[])') IS NOT NULL
       OR to_regprocedure('public.fn_mock_medium_fits(text,uuid,text)') IS NOT NULL
       OR to_regprocedure('public.fn_mock_question_used_elsewhere(uuid,uuid,text,uuid)') IS NOT NULL
       OR to_regprocedure('public.fn_mock_tests_medium_lock()') IS NOT NULL
       OR to_regprocedure('public.fn_mock_in_full_series(uuid)') IS NOT NULL
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_public_exam_mocks(uuid)'::regprocedure)) <> '6783cd15a16172ef0a516716ae1076d7'
       OR pg_get_function_result('public.fn_public_exam_mocks(uuid)'::regprocedure) <> 'TABLE(id uuid, title text, duration_minutes integer, total_questions integer, total_marks numeric, is_free boolean, test_type text)'
       OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_public_exam_mocks(uuid)'::regprocedure)
       OR NOT has_function_privilege('anon', 'public.fn_public_exam_mocks(uuid)', 'EXECUTE')
       OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'mock_tests' AND column_name = 'medium') THEN
        RAISE EXCEPTION 'MOCK_MEDIUM_163_ROLLBACK_PROOF: the 161 / 160 definitions are not restored byte-exactly / a 163 object remains';
    END IF;
END
$proof$;
