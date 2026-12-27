-- =====================================================================================================================
-- ROLLBACK 192 PASSAGE-GROUPS P2a. One transaction (the runner). No later migration depends on 192; MOCK-RULES 2a (193)
-- replaces other functions only — if 193 is applied, roll it back first by its own rule.
-- ROLLBACK-CHAIN: run first: none
-- Refuses while any mock holds a question of a passage set, or a pattern's setting is not the default 2 (values would be lost).
-- Restores fn_mock_build / fn_mock_eligible_counts / fn_qf_guard_mock_question_version (163) and fn_mock_build_state (161)
-- byte-exactly, THEN drops the three 192 functions and the column.
-- =====================================================================================================================

DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'exam_patterns'
                      AND column_name = 'max_passage_sets_per_section') THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_192_ROLLBACK: 192 is not applied';
    END IF;
    IF md5(pg_get_functiondef('public.fn_mock_build(uuid,jsonb)'::regprocedure)) <> '55d0afd0b645033f85643f974b9dcc6c'
       OR md5(pg_get_functiondef('public.fn_mock_build_state(uuid)'::regprocedure)) <> '3f9eb691125baad06c3cafcc3a1be920'
       OR md5(pg_get_functiondef('public.fn_qf_guard_mock_question_version()'::regprocedure)) <> '111d06625e357a5767f7098cbb3e17cb'
       OR md5(pg_get_functiondef('public.fn_mock_eligible_counts(uuid,uuid[])'::regprocedure)) <> '0d105524517d0dbb67b84ebd48aef44c' THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_192_ROLLBACK: a mock function is not the 192 definition (a later migration replaced it — roll that back first)';
    END IF;
    IF EXISTS (SELECT 1 FROM public.mock_questions mq JOIN public.question_versions v ON v.id = mq.question_version_id
                WHERE v.passage_version_id IS NOT NULL) THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_192_ROLLBACK: a mock holds a question of a passage set (the 163 code cannot show its passage)';
    END IF;
    IF EXISTS (SELECT 1 FROM public.exam_patterns WHERE max_passage_sets_per_section <> 2) THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_192_ROLLBACK: a pattern''s max_passage_sets_per_section is not 2 (it would be lost)';
    END IF;
END
$pre$;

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
    SELECT m.id, m.medium, t.pattern_id INTO v_mock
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
        -- MOCK-MEDIUM (163): eligible = in the mock's medium (a LANGUAGE section: any) and not in another mock of the exam + medium
        SELECT c.eligible INTO v_have FROM public.fn_mock_eligible_counts(p_mock_test_id, ARRAY[v_ps.subject_id]) c;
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
               -- MOCK-MEDIUM (163): the mock's medium (a LANGUAGE section: any language) and never a question of another mock (Q7)
               AND public.fn_mock_medium_fits(v_mock.medium, v_ps.subject_id, v.language)
               AND NOT public.fn_mock_question_used_elsewhere(p_mock_test_id, v_exam, v_mock.medium, q.id)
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
$function$;

CREATE OR REPLACE FUNCTION public.fn_mock_build_state(p_mock_test_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
    WITH secs AS (
        SELECT ms.id, ms.section_order, ms.section_name, ms.num_questions, ms.choice_group,
               (SELECT count(*)::int FROM public.mock_questions mq WHERE mq.mock_section_id = ms.id) AS built
          FROM public.mock_sections ms WHERE ms.mock_test_id = p_mock_test_id
    )
    SELECT jsonb_build_object(
        'built', EXISTS (SELECT 1 FROM public.mock_questions WHERE mock_test_id = p_mock_test_id)
                 OR EXISTS (SELECT 1 FROM secs),
        -- SECTION-CHOICE-GROUP (161): every normal section exact; every group >= 1 complete member; no member partly built
        'complete', EXISTS (SELECT 1 FROM secs)
                    AND NOT EXISTS (SELECT 1 FROM secs WHERE num_questions < 1)
                    AND NOT EXISTS (SELECT 1 FROM secs WHERE choice_group IS NULL AND built <> num_questions)
                    AND NOT EXISTS (SELECT 1 FROM secs WHERE choice_group IS NOT NULL AND built <> 0 AND built <> num_questions)
                    AND NOT EXISTS (SELECT 1 FROM secs WHERE choice_group IS NOT NULL GROUP BY choice_group HAVING NOT bool_or(built = num_questions)),
        'questions', COALESCE((SELECT sum(built) FROM secs), 0),
        'sections', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', section_name, 'required', num_questions, 'built', built, 'group', choice_group) ORDER BY section_order) FROM secs), '[]'::jsonb));
$function$;

CREATE OR REPLACE FUNCTION public.fn_qf_guard_mock_question_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_mock_exam uuid;
    v_medium text;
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
    -- MOCK-MEDIUM (163): a mock with a medium holds only versions of that language, except in a section whose root
    -- subject is a LANGUAGE subject (the English / Hindi paper is drawn regardless of the medium)
    SELECT m.medium INTO v_medium FROM public.mock_tests m WHERE m.id = NEW.mock_test_id;
    IF v_medium IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.mock_sections ms JOIN public.canonical_taxonomy_nodes r ON r.id = ms.subject_id
                        WHERE ms.id = NEW.mock_section_id AND r.subject_type = 'LANGUAGE')
       AND EXISTS (SELECT 1 FROM public.question_versions v WHERE v.id = NEW.question_version_id AND v.language IS DISTINCT FROM v_medium) THEN
        RAISE EXCEPTION 'MOCK_MEDIUM_MISMATCH: question version % is not in the mock''s medium (%)', NEW.question_version_id, v_medium USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_mock_eligible_counts(p_mock_test_id uuid, p_subject_ids uuid[])
 RETURNS TABLE(subject_id uuid, in_medium integer, eligible integer)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
    WITH mk AS (
        SELECT m.id, m.medium, cy.exam_id
          FROM public.mock_tests m
          JOIN public.mock_templates t ON t.id = m.template_id
          JOIN public.exam_patterns p ON p.id = t.pattern_id
          JOIN public.exam_cycles cy ON cy.id = p.exam_cycle_id
         WHERE m.id = p_mock_test_id
    ),
    pool AS (
        SELECT s.sid, q.id AS qid, NOT public.fn_mock_question_used_elsewhere(mk.id, mk.exam_id, mk.medium, q.id) AS unused
          FROM unnest(p_subject_ids) AS s(sid)
          CROSS JOIN mk
          JOIN public.questions q ON q.exam_id = mk.exam_id AND q.status = 'published'
          JOIN public.canonical_taxonomy_nodes t ON t.id = q.canonical_topic_id AND t.root_subject_id = s.sid
          JOIN public.question_versions v ON v.question_id = q.id AND v.is_current AND v.lifecycle_status = 'PUBLISHED'
         WHERE public.fn_qf_version_is_servable(v.id)
           AND public.fn_mock_medium_fits(mk.medium, s.sid, v.language)
    )
    SELECT s.sid,
           (SELECT count(DISTINCT pool.qid)::int FROM pool WHERE pool.sid = s.sid),
           (SELECT count(DISTINCT pool.qid)::int FROM pool WHERE pool.sid = s.sid AND pool.unused)
      FROM unnest(p_subject_ids) AS s(sid);
$function$;

DROP FUNCTION public.fn_mock_sets_whole(uuid);
DROP FUNCTION public.fn_mock_section_pick(uuid,uuid,text,uuid,integer,integer);
DROP FUNCTION public.fn_qf_passage_member_servable(uuid);
ALTER TABLE public.exam_patterns DROP COLUMN max_passage_sets_per_section;

DO $proof$
BEGIN
    IF md5(pg_get_functiondef('public.fn_mock_build(uuid,jsonb)'::regprocedure)) <> 'cad81f13896ab82263ec2e5c5f369424'
       OR md5(pg_get_functiondef('public.fn_mock_build_state(uuid)'::regprocedure)) <> '5a178ad353176976b08d97e9ee1ecdc2'
       OR md5(pg_get_functiondef('public.fn_qf_guard_mock_question_version()'::regprocedure)) <> '4de721a3d397dfc8f67bd915eefe6922'
       OR md5(pg_get_functiondef('public.fn_mock_eligible_counts(uuid,uuid[])'::regprocedure)) <> '0ffa1190b7e5191be71a30b62873f90f' THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_192_ROLLBACK_PROOF: a mock function is not restored byte-exactly';
    END IF;
    IF to_regprocedure('public.fn_mock_section_pick(uuid,uuid,text,uuid,integer,integer)') IS NOT NULL
       OR to_regprocedure('public.fn_mock_sets_whole(uuid)') IS NOT NULL
       OR to_regprocedure('public.fn_qf_passage_member_servable(uuid)') IS NOT NULL THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_192_ROLLBACK_PROOF: a 192 function is left';
    END IF;
END
$proof$;
