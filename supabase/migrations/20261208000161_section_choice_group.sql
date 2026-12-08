-- =====================================================================================================================
-- 161 SECTION-CHOICE-GROUP (owner, Step 0 accepted 2026-12-06): "choose one" sections in a mock (SSC GD: English OR
-- Hindi). pattern_sections.choice_group (157) is honoured by the mock runtime.
--   1. mock_sections.choice_group (same CHECK as 157). fn_mock_build copies it from pattern_sections (authoritative) —
--      only for a group the plan holds >= 2 members of (one member alone is a normal section). Members of a group must
--      have equal questions / marks / negative mark, else MOCK_GROUP_UNEQUAL (nothing written). A member without enough
--      eligible questions is listed EMPTY ("not available yet"); MOCK_SHORT only when a normal section is short or NO
--      member of a group can be built. Totals = the normal sections + ONE member per group (SSC GD → 80 / 160).
--   2. fn_mock_build_state: complete = every normal section exact + >= 1 complete member per group + no partially built
--      member; each section reports its id and group. trg_mock_tests_publish_guard is unchanged (it reads "complete").
--   3. test_attempts.chosen_section_ids — set ONCE, at insert, by the server: a mock with groups needs exactly one
--      complete member per group (no foreign / non-group / unbuilt section, no duplicate); a mock without groups → NULL
--      (CHOICE_REQUIRED / CHOICE_INVALID). Any later change → CHOICE_LOCKED (every role, service_role included).
--   4. fn_attempt_answer_writable (146 body + one condition): an answer is writable only for a question of a normal
--      section or of the CHOSEN member. RLS policies unchanged.
--   5. pattern_sections: a choice group is not set / changed on a pattern that has a PUBLISHED mock, and a GROUPED
--      section of such a pattern is not deleted (CHOICE_GROUP_LOCKED; a normal section stays deletable as before);
--      fn_pattern_section_set_choice_group = the admin's audited edit (PATTERN_SECTION_CHOICE_GROUP).
--   Live tests and adaptive tests do not support groups yet: the app refuses them (CHOICE_GROUP_UNSUPPORTED,
--   lib/mocks/choice-guard.ts refuseChoiceGroups); no database function builds a live / adaptive paper from a pattern, and an
--   attempt insert on a grouped mock without a choice is refused here (CHOICE_REQUIRED).
-- SECURITY DEFINER: none added. fn_mock_build_state, fn_mock_build and fn_attempt_answer_writable are replaced IN PLACE
-- (same signature, class, search_path and grants). The 3 new functions are INVOKER (search_path ''); the setter is
-- service_role only, the two attempt triggers and the pattern guard have no EXECUTE grant.
-- MOCK-MEDIUM (the paper's language) stays independent: nothing here filters by a question's language.
-- Rollback: docs/database/rollback/161_rollback.sql. No BEGIN / COMMIT (the runner owns the transaction).
-- Gates: SECTION-CHOICE-GROUP (offline), SECTION-CHOICE-GROUP-LIVE.
-- =====================================================================================================================

DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261206000160_mock_safety_1.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'SECTION_CHOICE_GROUP_161_PREFLIGHT: 160 is not applied';
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'mock_sections' AND column_name = 'choice_group')
       OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'test_attempts' AND column_name = 'chosen_section_ids') THEN
        RAISE EXCEPTION 'SECTION_CHOICE_GROUP_161_PREFLIGHT: 161 is already applied';
    END IF;
    IF md5(pg_get_functiondef('public.fn_mock_build(uuid,jsonb)'::regprocedure)) <> '217f171367bb1ac7df7c7953071f7789'
       OR md5(pg_get_functiondef('public.fn_mock_build_state(uuid)'::regprocedure)) <> 'e85453365c7fe4081395917163f45304'
       OR md5(pg_get_functiondef('public.fn_attempt_answer_writable(uuid,uuid)'::regprocedure)) <> 'e421a820cddd35c019c952a77ace35b5' THEN
        RAISE EXCEPTION 'SECTION_CHOICE_GROUP_161_PREFLIGHT: fn_mock_build / fn_mock_build_state / fn_attempt_answer_writable is not the definition 161 was written against';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1. the columns
ALTER TABLE public.mock_sections
    ADD COLUMN choice_group text CONSTRAINT chk_mock_sections_choice_group CHECK (choice_group IS NULL OR choice_group ~ '^[a-z][a-z0-9_]{0,39}$');
COMMENT ON COLUMN public.mock_sections.choice_group IS 'SECTION-CHOICE-GROUP (161): copied by fn_mock_build from pattern_sections.choice_group when the mock holds >= 2 members of the group; the student takes ONE member (test_attempts.chosen_section_ids). NULL = a normal section.';

ALTER TABLE public.test_attempts
    ADD COLUMN chosen_section_ids uuid[];
COMMENT ON COLUMN public.test_attempts.chosen_section_ids IS 'SECTION-CHOICE-GROUP (161): the mock_sections the student chose, one per choice group, set once at insert by the server (trg_test_attempts_choice_check); never changed (CHOICE_LOCKED). NULL on a mock without groups.';

-- ------------------------------------------------------------------ 2. build state (group-aware)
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

-- ------------------------------------------------------------------ 3. the only builder (group-aware; all-or-nothing, locked)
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
$function$;

-- ------------------------------------------------------------------ 4. the choice: set once at insert, never changed
CREATE FUNCTION public.fn_test_attempts_choice_check()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
    v_n int;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.mock_sections ms WHERE ms.mock_test_id = NEW.mock_test_id AND ms.choice_group IS NOT NULL) THEN
        IF NEW.chosen_section_ids IS NOT NULL THEN
            RAISE EXCEPTION 'CHOICE_INVALID: this mock has no choice of sections' USING ERRCODE = 'P0001';
        END IF;
        RETURN NEW;
    END IF;
    v_n := COALESCE(cardinality(NEW.chosen_section_ids), 0);
    IF v_n = 0 THEN
        RAISE EXCEPTION 'CHOICE_REQUIRED: choose one section of each group before the start' USING ERRCODE = 'P0001';
    END IF;
    IF array_position(NEW.chosen_section_ids, NULL) IS NOT NULL
       OR (SELECT count(DISTINCT c) FROM unnest(NEW.chosen_section_ids) c) <> v_n THEN
        RAISE EXCEPTION 'CHOICE_INVALID: a section is chosen twice or is empty' USING ERRCODE = 'P0001';
    END IF;
    -- every chosen section: of THIS mock, a member of a group, fully built (an empty alternative cannot be chosen)
    IF EXISTS (SELECT 1 FROM unnest(NEW.chosen_section_ids) c(id)
                WHERE NOT EXISTS (SELECT 1 FROM public.mock_sections ms
                                   WHERE ms.id = c.id AND ms.mock_test_id = NEW.mock_test_id AND ms.choice_group IS NOT NULL AND ms.num_questions >= 1
                                     AND (SELECT count(*) FROM public.mock_questions mq WHERE mq.mock_section_id = ms.id) = ms.num_questions)) THEN
        RAISE EXCEPTION 'CHOICE_INVALID: a chosen section is not an available alternative of this mock' USING ERRCODE = 'P0001';
    END IF;
    -- exactly one member of every group
    IF EXISTS (SELECT 1 FROM (SELECT DISTINCT ms.choice_group AS g FROM public.mock_sections ms WHERE ms.mock_test_id = NEW.mock_test_id AND ms.choice_group IS NOT NULL) grp
                WHERE (SELECT count(*) FROM unnest(NEW.chosen_section_ids) c(id) JOIN public.mock_sections ms ON ms.id = c.id WHERE ms.choice_group = grp.g) <> 1) THEN
        RAISE EXCEPTION 'CHOICE_INVALID: choose exactly one section of each group' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
END;
$function$;

CREATE FUNCTION public.fn_test_attempts_choice_lock()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
    IF NEW.chosen_section_ids IS DISTINCT FROM OLD.chosen_section_ids THEN
        RAISE EXCEPTION 'CHOICE_LOCKED: the chosen sections of an attempt are set once, at its start' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_test_attempts_choice_check
    BEFORE INSERT ON public.test_attempts
    FOR EACH ROW EXECUTE FUNCTION public.fn_test_attempts_choice_check();
CREATE TRIGGER trg_test_attempts_choice_lock
    BEFORE UPDATE ON public.test_attempts
    FOR EACH ROW EXECUTE FUNCTION public.fn_test_attempts_choice_lock();

-- ------------------------------------------------------------------ 5. answers only in the taken sections
CREATE OR REPLACE FUNCTION public.fn_attempt_answer_writable(p_attempt_id uuid, p_mock_question_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM public.test_attempts ta
          JOIN public.mock_tests mt ON mt.id = ta.mock_test_id
          JOIN public.mock_questions mq ON mq.mock_test_id = ta.mock_test_id AND mq.id = p_mock_question_id
          LEFT JOIN public.mock_sections ms ON ms.id = mq.mock_section_id
         WHERE ta.id = p_attempt_id
           AND ta.user_id = auth.uid()
           AND ta.status = 'in_progress'
           AND now() <= ta.started_at + make_interval(mins => mt.duration_minutes) + interval '30 seconds'
           AND (ms.choice_group IS NULL OR ms.id = ANY (ta.chosen_section_ids))
    );
$$;

-- ------------------------------------------------------------------ 6. pattern groups: locked once a mock is published; audited edit
CREATE FUNCTION public.fn_pattern_sections_choice_group_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
    -- a GROUPED section of a pattern with a published mock is not deleted (its group would change under the mock)
    IF TG_OP = 'DELETE' THEN
        IF OLD.choice_group IS NOT NULL
           AND EXISTS (SELECT 1 FROM public.mock_templates t JOIN public.mock_tests m ON m.template_id = t.id
                        WHERE t.pattern_id = OLD.pattern_id AND m.status = 'published') THEN
            RAISE EXCEPTION 'CHOICE_GROUP_LOCKED: this pattern has a published mock; a section of a choice group cannot be deleted' USING ERRCODE = 'P0001';
        END IF;
        RETURN OLD;
    END IF;
    IF (TG_OP = 'INSERT' AND NEW.choice_group IS NOT NULL)
       OR (TG_OP = 'UPDATE' AND NEW.choice_group IS DISTINCT FROM OLD.choice_group) THEN
        IF EXISTS (SELECT 1 FROM public.mock_templates t JOIN public.mock_tests m ON m.template_id = t.id
                    WHERE t.pattern_id IN (NEW.pattern_id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.pattern_id END) AND m.status = 'published') THEN
            RAISE EXCEPTION 'CHOICE_GROUP_LOCKED: this pattern has a published mock; its choice groups cannot change' USING ERRCODE = 'P0001';
        END IF;
    END IF;
    RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_pattern_sections_choice_group_guard
    BEFORE INSERT OR UPDATE OR DELETE ON public.pattern_sections
    FOR EACH ROW EXECUTE FUNCTION public.fn_pattern_sections_choice_group_guard();

-- the admin's edit (Mock Tests › Sections): one row, the group set or cleared, an audit row in the same transaction
CREATE FUNCTION public.fn_pattern_section_set_choice_group(p_section_id uuid, p_choice_group text, p_actor_id uuid, p_actor_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
    v_old text;
    v_new text := NULLIF(btrim(COALESCE(p_choice_group, '')), '');
    v_pattern uuid;
BEGIN
    IF p_actor_email IS NULL OR btrim(p_actor_email) = '' THEN
        RAISE EXCEPTION 'CHOICE_GROUP: an actor is required' USING ERRCODE = '22023';
    END IF;
    IF v_new IS NOT NULL AND v_new !~ '^[a-z][a-z0-9_]{0,39}$' THEN
        RAISE EXCEPTION 'CHOICE_GROUP: a group key is lower-case letters, digits or _ (starting with a letter, at most 40)' USING ERRCODE = '22023';
    END IF;
    SELECT ps.choice_group, ps.pattern_id INTO v_old, v_pattern FROM public.pattern_sections ps WHERE ps.id = p_section_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'CHOICE_GROUP: section % not found', p_section_id USING ERRCODE = 'P0002';
    END IF;
    IF v_old IS NOT DISTINCT FROM v_new THEN
        RETURN jsonb_build_object('changed', false, 'choice_group', v_new);
    END IF;
    UPDATE public.pattern_sections SET choice_group = v_new, updated_at = now() WHERE id = p_section_id;  -- CHOICE_GROUP_LOCKED here
    INSERT INTO public.admin_audit_logs (action_type, actor_id, actor_email, target_entity, target_id, old_value, new_value)
    VALUES ('PATTERN_SECTION_CHOICE_GROUP', p_actor_id, p_actor_email, 'pattern_sections', p_section_id::text,
            jsonb_build_object('choice_group', v_old, 'pattern_id', v_pattern), jsonb_build_object('choice_group', v_new, 'pattern_id', v_pattern));
    RETURN jsonb_build_object('changed', true, 'choice_group', v_new);
END;
$function$;

-- ------------------------------------------------------------------ grants: the setter service_role only; triggers no EXECUTE
REVOKE ALL ON FUNCTION public.fn_pattern_section_set_choice_group(uuid, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pattern_section_set_choice_group(uuid, text, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.fn_test_attempts_choice_check() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_test_attempts_choice_lock() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_pattern_sections_choice_group_guard() FROM PUBLIC, anon, authenticated;

DO $proof$
DECLARE
    f text;
BEGIN
    -- the 3 new functions are INVOKER; the setter is service_role only
    FOREACH f IN ARRAY ARRAY['public.fn_test_attempts_choice_check()', 'public.fn_test_attempts_choice_lock()', 'public.fn_pattern_sections_choice_group_guard()', 'public.fn_pattern_section_set_choice_group(uuid,text,uuid,text)'] LOOP
        IF (SELECT prosecdef FROM pg_proc WHERE oid = f::regprocedure)
           OR has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
            RAISE EXCEPTION 'SECTION_CHOICE_GROUP_161_PROOF: % — INVOKER / no client grant not as specified', f;
        END IF;
    END LOOP;
    IF NOT has_function_privilege('service_role', 'public.fn_pattern_section_set_choice_group(uuid,text,uuid,text)', 'EXECUTE') THEN
        RAISE EXCEPTION 'SECTION_CHOICE_GROUP_161_PROOF: the setter is not executable by service_role';
    END IF;
    -- the 3 replaced functions keep their class and grants
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_mock_build(uuid,jsonb)'::regprocedure)
       OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_mock_build_state(uuid)'::regprocedure)
       OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_attempt_answer_writable(uuid,uuid)'::regprocedure)
       OR has_function_privilege('authenticated', 'public.fn_mock_build(uuid,jsonb)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_mock_build_state(uuid)', 'EXECUTE')
       OR NOT has_function_privilege('authenticated', 'public.fn_attempt_answer_writable(uuid,uuid)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.fn_attempt_answer_writable(uuid,uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'SECTION_CHOICE_GROUP_161_PROOF: a replaced function changed class or grants';
    END IF;
    IF (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('trg_test_attempts_choice_check', 'trg_test_attempts_choice_lock', 'trg_pattern_sections_choice_group_guard')) <> 3
       OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgname = 'trg_pattern_sections_choice_group_guard' AND (tgtype::int & 8) <> 0)
       OR position('chosen_section_ids' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_attempt_answer_writable(uuid,uuid)'::regprocedure)) = 0 THEN
        RAISE EXCEPTION 'SECTION_CHOICE_GROUP_161_PROOF: a trigger / the writable condition is not in place';
    END IF;
    -- nothing existing changes: no mock section is grouped, no attempt has a choice, every published static mock is still complete
    IF EXISTS (SELECT 1 FROM public.mock_sections WHERE choice_group IS NOT NULL)
       OR EXISTS (SELECT 1 FROM public.test_attempts WHERE chosen_section_ids IS NOT NULL)
       OR EXISTS (SELECT 1 FROM public.mock_tests m WHERE m.status = 'published' AND NOT m.is_dynamic AND NOT (public.fn_mock_build_state(m.id) ->> 'complete')::boolean) THEN
        RAISE EXCEPTION 'SECTION_CHOICE_GROUP_161_PROOF: an existing mock / attempt changed';
    END IF;
END
$proof$;
