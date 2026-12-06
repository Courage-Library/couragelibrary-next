-- =====================================================================================================================
-- 160 MOCK-SAFETY-1 + SECTION-CARDS (owner, 2026-12-06): a mock is built ONCE, at publish, all-or-nothing, and only
-- when every required section has enough ELIGIBLE questions; a student start never builds.
--   1. fn_mock_section_counts(exam, subjects[]) — per root subject: questions in the bank (every status) and ELIGIBLE
--      questions (published, current PUBLISHED version with a valid key — fn_qf_version_is_servable —, the exam's own).
--      The one counting rule: the admin section cards, the "mock is buildable" check and the builder use it.
--   2. fn_mock_build_state(mock) — built / complete (every section holds exactly its num_questions) per section.
--   3. fn_mock_build(mock, plan) — the ONLY builder: row lock on the mock (no double build), the plan's sections must
--      belong to the mock's pattern, every section re-counted; one short section → MOCK_SHORT and nothing is written;
--      sections + questions inserted (oldest eligible first, as before), negative mark taken as is (0 stays 0); the
--      mock's totals (questions, marks) set from the built sections. An already-built mock is never touched.
--   4. fn_mock_publish(mock, plan, actor) — build (if needed) + status published + an audit row, one transaction.
--   5. trg_mock_tests_publish_guard — a static mock becomes published only when its build is complete (every path:
--      admin toggle, daily mocks, bulk import, current-affairs quiz).
--   6. fn_qf_guard_mock_question_version (087 body + one check) — a mock question belongs to the mock's exam
--      (QF_EXAM_MISMATCH_IN_TEST). The platform current-affairs quiz (template ca-daily-quiz-template) is cross-exam by
--      design and is exempt.
-- Grants: the new functions → service_role only. Rollback: docs/database/rollback/160_rollback.sql.
-- No BEGIN / COMMIT (the runner owns the transaction). Gates: MOCK-SAFETY (offline), MOCK-SAFETY-LIVE, MOCK-SAFETY-LOCAL.
-- =====================================================================================================================

DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261206000159_exam_question_link_2.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'MOCK_SAFETY_160_PREFLIGHT: 159 is not applied';
    END IF;
    IF to_regprocedure('public.fn_mock_build(uuid,jsonb)') IS NOT NULL THEN
        RAISE EXCEPTION 'MOCK_SAFETY_160_PREFLIGHT: 160 is already applied';
    END IF;
    IF md5(pg_get_functiondef('public.fn_qf_guard_mock_question_version()'::regprocedure)) <> '5bcfd1173e29c212a729564c57f3efa5' THEN
        RAISE EXCEPTION 'MOCK_SAFETY_160_PREFLIGHT: fn_qf_guard_mock_question_version is not the 087 definition 160 was written against';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1. the one counting rule
CREATE FUNCTION public.fn_mock_section_counts(p_exam_id uuid, p_subject_ids uuid[])
 RETURNS TABLE(subject_id uuid, in_bank integer, eligible integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
    SELECT s.sid,
           (SELECT count(*)::int FROM public.questions q
              JOIN public.canonical_taxonomy_nodes t ON t.id = q.canonical_topic_id
             WHERE q.exam_id = p_exam_id AND t.root_subject_id = s.sid),
           (SELECT count(DISTINCT q.id)::int FROM public.questions q
              JOIN public.canonical_taxonomy_nodes t ON t.id = q.canonical_topic_id
              JOIN public.question_versions v ON v.question_id = q.id AND v.is_current AND v.lifecycle_status = 'PUBLISHED'
             WHERE q.exam_id = p_exam_id AND t.root_subject_id = s.sid AND q.status = 'published'
               AND public.fn_qf_version_is_servable(v.id))
      FROM unnest(p_subject_ids) AS s(sid);
$function$;

-- ------------------------------------------------------------------ 2. build state
CREATE FUNCTION public.fn_mock_build_state(p_mock_test_id uuid)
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
$function$;

-- ------------------------------------------------------------------ 3. the only builder (all-or-nothing, locked)
-- p_plan: [{ "pattern_section_id": uuid, "required": int }, …] in section order (the targeting rule — full mock,
-- daily sectional, mixed — stays in services/mock-readiness.service.ts planMockSections; this function re-checks it).
CREATE FUNCTION public.fn_mock_build(p_mock_test_id uuid, p_plan jsonb)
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
$function$;

-- ------------------------------------------------------------------ 4. publish = build + status + audit, one transaction
CREATE FUNCTION public.fn_mock_publish(p_mock_test_id uuid, p_plan jsonb, p_actor_id uuid, p_actor_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_build jsonb;
    v_old text;
BEGIN
    v_build := public.fn_mock_build(p_mock_test_id, p_plan);   -- MOCK_SHORT / MOCK_BUILD_PARTIAL → nothing changes
    SELECT status INTO v_old FROM public.mock_tests WHERE id = p_mock_test_id;
    IF v_old IS DISTINCT FROM 'published' THEN  -- an already-published mock: nothing changes, nothing audited
        UPDATE public.mock_tests SET status = 'published', published_at = COALESCE(published_at, now()), updated_at = now()
         WHERE id = p_mock_test_id;
        INSERT INTO public.admin_audit_logs (action_type, actor_id, actor_email, target_entity, target_id, old_value, new_value)
        VALUES ('MOCK_PUBLISH', p_actor_id, COALESCE(NULLIF(p_actor_email, ''), 'system'), 'mock_tests', p_mock_test_id::text,
                jsonb_build_object('status', v_old), jsonb_build_object('status', 'published', 'build', v_build ->> 'state', 'questions', v_build -> 'questions'));
    END IF;
    RETURN v_build;
END;
$function$;

-- ------------------------------------------------------------------ 5. a static mock is published only when complete
CREATE FUNCTION public.fn_mock_tests_publish_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    IF NEW.status = 'published' AND NOT COALESCE(NEW.is_dynamic, false)
       AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'published') THEN
        IF TG_OP = 'INSERT' OR NOT (public.fn_mock_build_state(NEW.id) ->> 'complete')::boolean THEN
            RAISE EXCEPTION 'MOCK_NOT_BUILT: a mock is published only when every section holds its questions (publish it from the admin)' USING ERRCODE = 'P0001';
        END IF;
    END IF;
    RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_mock_tests_publish_guard
    BEFORE INSERT OR UPDATE OF status ON public.mock_tests
    FOR EACH ROW EXECUTE FUNCTION public.fn_mock_tests_publish_guard();

-- ------------------------------------------------------------------ 6. backstop: a mock question is of the mock's exam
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
$function$;

-- ------------------------------------------------------------------ grants: service_role only
REVOKE ALL ON FUNCTION public.fn_mock_section_counts(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_mock_build_state(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_mock_build(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_mock_publish(uuid, jsonb, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_mock_tests_publish_guard() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_mock_section_counts(uuid, uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_mock_build_state(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_mock_build(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_mock_publish(uuid, jsonb, uuid, text) TO service_role;

DO $proof$
DECLARE
    f text;
BEGIN
    FOREACH f IN ARRAY ARRAY['public.fn_mock_section_counts(uuid,uuid[])', 'public.fn_mock_build_state(uuid)', 'public.fn_mock_build(uuid,jsonb)', 'public.fn_mock_publish(uuid,jsonb,uuid,text)'] LOOP
        IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = f::regprocedure)
           OR has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
           OR NOT has_function_privilege('service_role', f, 'EXECUTE') THEN
            RAISE EXCEPTION 'MOCK_SAFETY_160_PROOF: % — SECURITY DEFINER / grants not as specified', f;
        END IF;
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_mock_tests_publish_guard' AND tgrelid = 'public.mock_tests'::regclass)
       OR position('QF_EXAM_MISMATCH_IN_TEST' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_qf_guard_mock_question_version()'::regprocedure)) = 0
       OR position('QF_INVALID_KEY_IN_TEST' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_qf_guard_mock_question_version()'::regprocedure)) = 0 THEN
        RAISE EXCEPTION 'MOCK_SAFETY_160_PROOF: the publish guard / the exam backstop is not in place';
    END IF;
    -- every mock published today is complete (the guard would refuse none of them on a re-save)
    IF EXISTS (SELECT 1 FROM public.mock_tests m WHERE m.status = 'published' AND NOT m.is_dynamic AND NOT (public.fn_mock_build_state(m.id) ->> 'complete')::boolean) THEN
        RAISE EXCEPTION 'MOCK_SAFETY_160_PROOF: a published static mock is not complete';
    END IF;
END
$proof$;
