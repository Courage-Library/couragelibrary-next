-- =====================================================================================================================
-- 163 MOCK-MEDIUM (owner, Step 0 design approved 2026-12-09: Q1 A one mock per medium, Q2 A LANGUAGE subjects exempt,
-- Q3 A preselect, Q4 A ranking per mock, Q5 A English Comprehension draws regardless, Q6 A Hindi.csv, Q7 A no reuse).
-- A mock may have a MEDIUM — the language of its paper (English medium / Hindi medium). NULL = no medium (today's
-- behaviour, e.g. SSC CGL: every language is drawn).
--   1. mock_tests.medium text NULL, CHECK (medium IN ('en', 'hi')).
--   2. fn_mock_medium_fits(medium, section subject, version language) — the ONE medium rule: no medium → any language;
--      else the question's current version language = the medium; a section whose ROOT subject is a LANGUAGE subject
--      (English, Hindi) draws regardless of the medium (Q2 / Q5).
--   3. fn_mock_question_used_elsewhere(mock, exam, medium, question) — the ONE no-reuse rule (Q7): a question already in
--      ANOTHER static mock of the same exam and the same medium (NULL medium = its own group) is not drawn again. Dynamic
--      (per-student generated) mocks are not catalogue mocks and do not count.
--      Q7 SCOPE (owner, 2026-12-09): the rule covers the FULL mock series only, BOTH ways — fn_mock_in_full_series(mock):
--      a static mock whose template is full_length and that is not a Daily Mock (the weekly program of
--      AdminService.saveAdminDailyMockDay: template slug <exam>-daily-<day>, mock slug <exam>-daily-<day>-mock, built by
--      this same fn_mock_build through MockReadinessService.publish) nor the platform current-affairs quiz
--      (ca-daily-quiz-template; written directly, never through this builder). (a) a mock outside the full series being
--      built is never restricted (the Daily Mock keeps its pre-163 behaviour: it may reuse questions a full mock holds);
--      (b) a mock outside the full series never makes a question "used" for a full mock.
--   4. fn_mock_eligible_counts(mock, subjects[]) — per subject: eligible in the medium (in_medium) and eligible AND unused
--      (eligible). The builder's short check and the admin readiness use it, so "short" is honest per medium / reuse.
--      fn_mock_section_counts (160: the exam-wide bank / published cards) is unchanged.
--   5. fn_mock_build (161 body + the medium in the row lock's select, the counter above, the two rules in the pick). A
--      section without enough eligible unused questions is SHORT (MOCK_SHORT, nothing written) — a question is NEVER
--      silently reused. Choice groups (161) unchanged. Mocks already built are never rebuilt (ALREADY_BUILT).
--   6. fn_qf_guard_mock_question_version (160 body + one check, inline — a second net independent of the builder):
--      every insert into mock_questions of a mock with a medium refuses a version of another language in a section that
--      is not a LANGUAGE-subject section (MOCK_MEDIUM_MISMATCH).
--   7. trg_mock_tests_medium_lock: the medium cannot change once the mock has any section or question (MEDIUM_LOCKED).
--   8. fn_public_exam_mocks (PAY-1 145, the exam page's public mock list, SECURITY DEFINER, anon + authenticated) returns
--      the mock's medium as its LAST column, so the public exam page reads it through the visitor's session client (no
--      service-role read on a public page). A function's result columns cannot change with CREATE OR REPLACE: DROP +
--      CREATE in this transaction, the 145 body byte-exactly + the one column, the same class, search_path and grants.
-- SECURITY DEFINER: none added. fn_mock_build (B-service) and fn_qf_guard_mock_question_version (B-trigger) are
-- replaced IN PLACE (same signature, class, search_path and grants); fn_public_exam_mocks (A, 145) is re-created with the
-- same signature, class, search_path and grants (one more result column). The 5 new functions are INVOKER (search_path
-- ''); the counter, the two rules and the full-series test → service_role only; the lock trigger function no EXECUTE grant.
-- Behaviour change for medium-NULL exams (e.g. SSC CGL): a NEW full-series mock no longer draws questions already in
-- another full-series mock of the exam (Q7, the NULL group). Daily Mocks and sectional mocks build as before. Existing
-- mocks keep their build exactly (never rebuilt).
-- Rollback: docs/database/rollback/163_rollback.sql. No BEGIN / COMMIT (the runner owns the transaction).
-- Gates: MOCK-MEDIUM (offline), MOCK-MEDIUM-LIVE.
-- =====================================================================================================================

DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261208000161_section_choice_group.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'MOCK_MEDIUM_163_PREFLIGHT: 161 is not applied';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261208000162_syllabus_alias_guard.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'MOCK_MEDIUM_163_PREFLIGHT: 162 is not applied';
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'mock_tests' AND column_name = 'medium') THEN
        RAISE EXCEPTION 'MOCK_MEDIUM_163_PREFLIGHT: 163 is already applied';
    END IF;
    IF md5(pg_get_functiondef('public.fn_mock_build(uuid,jsonb)'::regprocedure)) <> '1649f2e2e050eede8e5559dec709fb09'
       OR md5(pg_get_functiondef('public.fn_qf_guard_mock_question_version()'::regprocedure)) <> '4d385a081f96cfd8f20143a67ed43ea2' THEN
        RAISE EXCEPTION 'MOCK_MEDIUM_163_PREFLIGHT: fn_mock_build / fn_qf_guard_mock_question_version is not the definition 163 was written against (161 / 160)';
    END IF;
    IF md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_public_exam_mocks(uuid)'::regprocedure)) <> '6783cd15a16172ef0a516716ae1076d7'
       OR pg_get_function_result('public.fn_public_exam_mocks(uuid)'::regprocedure) <> 'TABLE(id uuid, title text, duration_minutes integer, total_questions integer, total_marks numeric, is_free boolean, test_type text)' THEN
        RAISE EXCEPTION 'MOCK_MEDIUM_163_PREFLIGHT: fn_public_exam_mocks is not the 145 definition 163 was written against';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1. the column
ALTER TABLE public.mock_tests
    ADD COLUMN medium text CONSTRAINT chk_mock_tests_medium CHECK (medium IN ('en', 'hi'));
COMMENT ON COLUMN public.mock_tests.medium IS 'MOCK-MEDIUM (163): the language of the paper — en (English medium) / hi (Hindi medium); NULL = no medium (every language drawn). A LANGUAGE-subject section draws regardless. Locked once the mock is built (MEDIUM_LOCKED).';

-- ------------------------------------------------------------------ 2. the one medium rule
CREATE FUNCTION public.fn_mock_medium_fits(p_medium text, p_subject_id uuid, p_language text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
    -- no medium (the NULL group) → any language, as before; else the version's language = the medium; a section whose
    -- root subject is a LANGUAGE subject (English, Hindi) draws regardless of the medium
    SELECT p_medium IS NULL
        OR p_language = p_medium
        OR EXISTS (SELECT 1 FROM public.canonical_taxonomy_nodes r WHERE r.id = p_subject_id AND r.subject_type = 'LANGUAGE');
$function$;

-- ------------------------------------------------------------------ 3a. the scope of the no-reuse rule: the FULL mock series
CREATE FUNCTION public.fn_mock_in_full_series(p_mock_test_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
    -- Q7 scope (owner 2026-12-09): a static mock of a full-length template that is not a Daily Mock (weekly program:
    -- template <exam>-daily-<day>, mock <exam>-daily-<day>-mock) and not the platform current-affairs quiz
    SELECT EXISTS (
        SELECT 1
          FROM public.mock_tests m
          JOIN public.mock_templates t ON t.id = m.template_id
         WHERE m.id = p_mock_test_id
           AND m.is_dynamic IS NOT TRUE
           AND t.test_type = 'full_length'
           AND t.slug NOT LIKE '%-daily-%' AND t.slug NOT LIKE '%-daily'
           AND m.slug NOT LIKE '%-daily-%' AND m.slug NOT LIKE '%-daily'
           AND t.slug <> 'ca-daily-quiz-template');
$function$;

-- ------------------------------------------------------------------ 3. the one no-reuse rule (Q7)
CREATE FUNCTION public.fn_mock_question_used_elsewhere(p_mock_test_id uuid, p_exam_id uuid, p_medium text, p_question_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
    -- any version of the question in ANOTHER static mock whose exam (its pattern's, else its template's) and medium
    -- (NULL = its own group) are the same; FULL SERIES ONLY, both ways (fn_mock_in_full_series): a mock outside the full
    -- series is never restricted, and a mock outside it never makes a question "used"
    SELECT public.fn_mock_in_full_series(p_mock_test_id) AND EXISTS (
        SELECT 1
          FROM public.mock_questions mq
          JOIN public.question_versions ov ON ov.id = mq.question_version_id
          JOIN public.mock_tests om ON om.id = mq.mock_test_id
          JOIN public.mock_templates ot ON ot.id = om.template_id
          LEFT JOIN public.exam_patterns op ON op.id = ot.pattern_id
          LEFT JOIN public.exam_cycles oc ON oc.id = op.exam_cycle_id
         WHERE ov.question_id = p_question_id
           AND om.id <> p_mock_test_id
           AND om.is_dynamic IS NOT TRUE
           AND om.medium IS NOT DISTINCT FROM p_medium
           AND COALESCE(oc.exam_id, ot.exam_id) = p_exam_id
           AND public.fn_mock_in_full_series(om.id));
$function$;

-- ------------------------------------------------------------------ 4. the counter of ONE mock (medium + no reuse)
CREATE FUNCTION public.fn_mock_eligible_counts(p_mock_test_id uuid, p_subject_ids uuid[])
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

-- ------------------------------------------------------------------ 5. the only builder (161 + medium + no reuse)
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

-- ------------------------------------------------------------------ 6. backstop: a medium mock holds only its language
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

-- ------------------------------------------------------------------ 7. the medium is locked once the mock is built
CREATE FUNCTION public.fn_mock_tests_medium_lock()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
    IF NEW.medium IS DISTINCT FROM OLD.medium
       AND (EXISTS (SELECT 1 FROM public.mock_sections ms WHERE ms.mock_test_id = OLD.id)
            OR EXISTS (SELECT 1 FROM public.mock_questions mq WHERE mq.mock_test_id = OLD.id)) THEN
        RAISE EXCEPTION 'MEDIUM_LOCKED: the medium of a mock cannot change once its sections or questions are built' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_mock_tests_medium_lock
    BEFORE UPDATE OF medium ON public.mock_tests
    FOR EACH ROW EXECUTE FUNCTION public.fn_mock_tests_medium_lock();

-- ------------------------------------------------------------------ 8. the public exam-page list carries the medium (PAY-1 path)
-- the 145 definition byte-exactly + one LAST result column (m.medium); the result type changes → DROP + CREATE (one transaction)
DROP FUNCTION public.fn_public_exam_mocks(uuid);
CREATE FUNCTION public.fn_public_exam_mocks(p_exam_id uuid)
RETURNS TABLE (id uuid, title text, duration_minutes integer, total_questions integer, total_marks numeric, is_free boolean, test_type text, medium text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT m.id, m.title::text, m.duration_minutes::integer, m.total_questions::integer, m.total_marks::numeric, m.is_free, t.test_type::text, m.medium::text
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

-- ------------------------------------------------------------------ grants: the counter + rules service_role only; trigger no EXECUTE
REVOKE ALL ON FUNCTION public.fn_mock_medium_fits(text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_mock_question_used_elsewhere(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_mock_in_full_series(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_mock_eligible_counts(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_mock_tests_medium_lock() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_mock_medium_fits(text, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_mock_question_used_elsewhere(uuid, uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_mock_in_full_series(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_mock_eligible_counts(uuid, uuid[]) TO service_role;

DO $proof$
DECLARE
    f text;
BEGIN
    -- the 5 new functions are INVOKER, no client grant; the counter, the two rules and the full-series test execute for service_role
    FOREACH f IN ARRAY ARRAY['public.fn_mock_medium_fits(text,uuid,text)', 'public.fn_mock_question_used_elsewhere(uuid,uuid,text,uuid)', 'public.fn_mock_eligible_counts(uuid,uuid[])', 'public.fn_mock_tests_medium_lock()', 'public.fn_mock_in_full_series(uuid)'] LOOP
        IF (SELECT prosecdef FROM pg_proc WHERE oid = f::regprocedure)
           OR has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
            RAISE EXCEPTION 'MOCK_MEDIUM_163_PROOF: % — INVOKER / no client grant not as specified', f;
        END IF;
    END LOOP;
    IF NOT has_function_privilege('service_role', 'public.fn_mock_eligible_counts(uuid,uuid[])', 'EXECUTE')
       OR NOT has_function_privilege('service_role', 'public.fn_mock_medium_fits(text,uuid,text)', 'EXECUTE')
       OR NOT has_function_privilege('service_role', 'public.fn_mock_question_used_elsewhere(uuid,uuid,text,uuid)', 'EXECUTE')
       OR NOT has_function_privilege('service_role', 'public.fn_mock_in_full_series(uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'MOCK_MEDIUM_163_PROOF: the counter / the rules are not executable by service_role';
    END IF;
    -- the 2 replaced functions keep their class and grants
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_mock_build(uuid,jsonb)'::regprocedure)
       OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_qf_guard_mock_question_version()'::regprocedure)
       OR has_function_privilege('authenticated', 'public.fn_mock_build(uuid,jsonb)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.fn_mock_build(uuid,jsonb)', 'EXECUTE')
       OR NOT has_function_privilege('service_role', 'public.fn_mock_build(uuid,jsonb)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_qf_guard_mock_question_version()', 'EXECUTE') THEN
        RAISE EXCEPTION 'MOCK_MEDIUM_163_PROOF: a replaced function changed class or grants';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgname = 'trg_mock_tests_medium_lock' AND tgrelid = 'public.mock_tests'::regclass)
       OR position('MOCK_MEDIUM_MISMATCH' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_qf_guard_mock_question_version()'::regprocedure)) = 0
       OR position('QF_EXAM_MISMATCH_IN_TEST' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_qf_guard_mock_question_version()'::regprocedure)) = 0
       OR position('fn_mock_medium_fits' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_mock_build(uuid,jsonb)'::regprocedure)) = 0
       OR position('fn_mock_question_used_elsewhere' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_mock_build(uuid,jsonb)'::regprocedure)) = 0
       OR position('public.fn_mock_in_full_series(p_mock_test_id) AND EXISTS' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_mock_question_used_elsewhere(uuid,uuid,text,uuid)'::regprocedure)) = 0
       OR position('AND public.fn_mock_in_full_series(om.id)' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_mock_question_used_elsewhere(uuid,uuid,text,uuid)'::regprocedure)) = 0 THEN
        RAISE EXCEPTION 'MOCK_MEDIUM_163_PROOF: the lock trigger / the guard / the builder rules are not in place';
    END IF;
    -- the public exam-page list: still DEFINER, search_path '', anon + authenticated + service_role EXECUTE, not PUBLIC; medium last
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_public_exam_mocks(uuid)'::regprocedure)
       OR (SELECT proconfig FROM pg_proc WHERE oid = 'public.fn_public_exam_mocks(uuid)'::regprocedure) IS DISTINCT FROM ARRAY['search_path=""']
       OR NOT has_function_privilege('anon', 'public.fn_public_exam_mocks(uuid)', 'EXECUTE')
       OR NOT has_function_privilege('authenticated', 'public.fn_public_exam_mocks(uuid)', 'EXECUTE')
       OR NOT has_function_privilege('service_role', 'public.fn_public_exam_mocks(uuid)', 'EXECUTE')
       OR EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a WHERE p.oid = 'public.fn_public_exam_mocks(uuid)'::regprocedure AND a.grantee = 0)
       OR pg_get_function_result('public.fn_public_exam_mocks(uuid)'::regprocedure) <> 'TABLE(id uuid, title text, duration_minutes integer, total_questions integer, total_marks numeric, is_free boolean, test_type text, medium text)' THEN
        RAISE EXCEPTION 'MOCK_MEDIUM_163_PROOF: fn_public_exam_mocks lost its class / grants or does not end with medium';
    END IF;
    -- nothing existing changes: no mock has a medium; every published static mock is still complete
    IF EXISTS (SELECT 1 FROM public.mock_tests WHERE medium IS NOT NULL)
       OR EXISTS (SELECT 1 FROM public.mock_tests m WHERE m.status = 'published' AND NOT m.is_dynamic AND NOT (public.fn_mock_build_state(m.id) ->> 'complete')::boolean) THEN
        RAISE EXCEPTION 'MOCK_MEDIUM_163_PROOF: an existing mock changed';
    END IF;
END
$proof$;
