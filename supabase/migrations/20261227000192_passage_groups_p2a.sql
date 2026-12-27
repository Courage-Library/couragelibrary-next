-- =====================================================================================================================
-- 192 PASSAGE-GROUPS P2a (owner 27 Dec 2026; Step 0 docs/ops/PASSAGE_GROUPS_P2_STEP0.md, owner answers §9).
--   A passage set (190) may now go into a MOCK, whole: oldest first, only when it fits the section whole, never split
--   across sections, always in passage order, at most N sets per section (the pattern's setting, default 2, 0 = none).
--   NEW   exam_patterns.max_passage_sets_per_section  smallint NOT NULL DEFAULT 2, 0–10 (read-only in the admin in P2a)
--         fn_qf_passage_member_servable(version)  a question of a set is mock-servable when its key is valid, it is the
--                             current PUBLISHED version of a published, not time-sensitive question, and its passage version is
--                             the current PUBLISHED one of a published passage
--         fn_mock_section_pick(mock, exam, medium, subject, required, max sets)  THE pick of one section (the builder's check
--                             AND its insert): singles exactly as 163 + whole sets, merged oldest first
--         fn_mock_sets_whole(mock)  every set in the mock is complete, in one section, consecutive, in passage order
--   CHANGED (same signature, same SECURITY class, same grants):
--         fn_mock_build            uses fn_mock_section_pick for the check and the insert (without a set: the 163 pick)
--         fn_mock_build_state      'complete' also needs fn_mock_sets_whole → the publish guard refuses a broken set
--         fn_qf_guard_mock_question_version  accepts a set member (fn_qf_passage_member_servable)
--         fn_mock_eligible_counts  also counts the questions of sets that could go in whole (an upper bound for readiness)
--   UNCHANGED: fn_qf_version_is_servable (190: a question of a set is still NOT servable — practice answers, Memory Lock,
--         the drill and battles keep refusing it until P2b), fn_mock_publish, fn_mock_section_counts, every existing row.
--         Live tests refuse a mock with a set in the runner (like choice groups), not here.
--   Security: no new SECURITY DEFINER (the three new functions are INVOKER, search_path '', service_role only); the four
--         replaced bodies keep their class (build, build_state, guard: DEFINER as before; eligible_counts: INVOKER).
-- Order: CI-DB-WAIT → backup (--resilient, 100%) → TLS → --pre gates incl. GATE-SEARCH-WIDE → dry-run → owner "go DB" →
--   apply → verify → ledger → then the P2a code (it reads the new column) on the owner's "release".
-- Rollback: docs/database/rollback/192_rollback.sql (refuses while any mock holds a set question or a pattern's setting is not
--   2; restores the 161 / 163 bodies byte-exactly).
-- No BEGIN / COMMIT (the runner owns the transaction).
-- Gates: PASSAGE-GROUPS-P2A (offline), scripts/db/test-passage-groups-p2a-local.cjs (local PostgreSQL), PASSAGE-GROUPS-P2A-LIVE.
-- =====================================================================================================================

DO $pre$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'exam_patterns'
                  AND column_name = 'max_passage_sets_per_section')
       OR to_regprocedure('public.fn_qf_passage_member_servable(uuid)') IS NOT NULL
       OR to_regprocedure('public.fn_mock_section_pick(uuid,uuid,text,uuid,integer,integer)') IS NOT NULL
       OR to_regprocedure('public.fn_mock_sets_whole(uuid)') IS NOT NULL THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_192_PREFLIGHT: 192 is already (partly) applied';
    END IF;
    IF to_regclass('public.passages') IS NULL OR to_regclass('public.passage_versions') IS NULL
       OR md5(pg_get_functiondef('public.fn_qf_version_is_servable(uuid)'::regprocedure)) <> '7626d8dc49bb32f095e6f89826a42042' THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_192_PREFLIGHT: 190 is not applied (passage tables / the 190 servable body)';
    END IF;
    -- the four bodies 192 replaces are the 161 / 163 definitions (md5 of pg_get_functiondef)
    IF md5(pg_get_functiondef('public.fn_mock_build(uuid,jsonb)'::regprocedure)) <> 'cad81f13896ab82263ec2e5c5f369424'
       OR md5(pg_get_functiondef('public.fn_mock_build_state(uuid)'::regprocedure)) <> '5a178ad353176976b08d97e9ee1ecdc2'
       OR md5(pg_get_functiondef('public.fn_qf_guard_mock_question_version()'::regprocedure)) <> '4de721a3d397dfc8f67bd915eefe6922'
       OR md5(pg_get_functiondef('public.fn_mock_eligible_counts(uuid,uuid[])'::regprocedure)) <> '0ffa1190b7e5191be71a30b62873f90f' THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_192_PREFLIGHT: a mock function is not the 161 / 163 definition';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1. the pattern's setting (read-only in P2a)
ALTER TABLE public.exam_patterns
    ADD COLUMN max_passage_sets_per_section SMALLINT NOT NULL DEFAULT 2
    CONSTRAINT exam_patterns_max_passage_sets_check CHECK (max_passage_sets_per_section BETWEEN 0 AND 10);
COMMENT ON COLUMN public.exam_patterns.max_passage_sets_per_section IS
    'PASSAGE-GROUPS P2a (192): the most passage sets (RC / cloze) the mock builder puts in one section of this pattern; 0 = none.';

-- ------------------------------------------------------------------ 2. a set member may go into a mock (servable unchanged)
CREATE FUNCTION public.fn_qf_passage_member_servable(p_version_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT public.fn_qf_version_key_problem(p_version_id) IS NULL
     AND EXISTS (SELECT 1
                   FROM public.question_versions v
                   JOIN public.questions q ON q.id = v.question_id
                   JOIN public.passage_versions pv ON pv.id = v.passage_version_id
                   JOIN public.passages pa ON pa.id = pv.passage_id
                  WHERE v.id = p_version_id
                    AND v.is_current AND v.lifecycle_status = 'PUBLISHED'
                    AND q.status = 'published' AND NOT q.time_sensitive
                    AND pv.is_current AND pv.lifecycle_status = 'PUBLISHED'
                    AND pa.status = 'published');
$function$;

-- ------------------------------------------------------------------ 3. THE pick of one section (check + insert)
CREATE FUNCTION public.fn_mock_section_pick(p_mock_test_id uuid, p_exam_id uuid, p_medium text, p_subject_id uuid, p_required integer, p_max_sets integer)
 RETURNS TABLE(question_version_id uuid, pos integer)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE
    u record;
    m record;
    v_left int := COALESCE(p_required, 0);
    v_max int := GREATEST(COALESCE(p_max_sets, 0), 0);
    v_sets int := 0;
    v_pos int := 0;
BEGIN
    IF v_left < 1 THEN
        RETURN;
    END IF;
    FOR u IN
        WITH singles AS (
            -- exactly the 163 single-question rule (servable = never a question of a set)
            SELECT q.created_at AS ts, q.id AS uid, v.id AS vid, NULL::uuid AS pvid, 1 AS n
              FROM public.questions q
              JOIN public.canonical_taxonomy_nodes t ON t.id = q.canonical_topic_id
              JOIN public.question_versions v ON v.question_id = q.id AND v.is_current AND v.lifecycle_status = 'PUBLISHED'
             WHERE q.exam_id = p_exam_id AND t.root_subject_id = p_subject_id AND q.status = 'published'
               AND public.fn_qf_version_is_servable(v.id)
               AND public.fn_mock_medium_fits(p_medium, p_subject_id, v.language)
               AND NOT public.fn_mock_question_used_elsewhere(p_mock_test_id, p_exam_id, p_medium, q.id)
               AND NOT EXISTS (SELECT 1 FROM public.mock_questions mq WHERE mq.mock_test_id = p_mock_test_id AND mq.question_version_id = v.id)
        ),
        sets AS (
            -- a published set whose EVERY question fits this section (subject, set-member servable, medium, unused)
            SELECT pa.created_at AS ts, pa.id AS uid, NULL::uuid AS vid, pv.id AS pvid, pv.question_count::int AS n
              FROM public.passages pa
              JOIN public.passage_versions pv ON pv.passage_id = pa.id AND pv.is_current AND pv.lifecycle_status = 'PUBLISHED'
             WHERE v_max > 0 AND pa.exam_id = p_exam_id AND pa.status = 'published'
               AND pv.question_count = (
                   SELECT count(*)
                     FROM public.question_versions v
                     JOIN public.questions q ON q.id = v.question_id
                     JOIN public.canonical_taxonomy_nodes t ON t.id = q.canonical_topic_id
                    WHERE v.passage_version_id = pv.id
                      AND q.exam_id = p_exam_id AND t.root_subject_id = p_subject_id
                      AND public.fn_qf_passage_member_servable(v.id)
                      AND public.fn_mock_medium_fits(p_medium, p_subject_id, v.language)
                      AND NOT public.fn_mock_question_used_elsewhere(p_mock_test_id, p_exam_id, p_medium, q.id)
                      AND NOT EXISTS (SELECT 1 FROM public.mock_questions mq WHERE mq.mock_test_id = p_mock_test_id AND mq.question_version_id = v.id))
        )
        SELECT s.* FROM singles s
        UNION ALL
        SELECT x.* FROM sets x
        ORDER BY ts, uid
    LOOP
        EXIT WHEN v_left = 0;
        IF u.pvid IS NULL THEN
            v_pos := v_pos + 1;
            v_left := v_left - 1;
            question_version_id := u.vid;
            pos := v_pos;
            RETURN NEXT;
        ELSIF v_sets < v_max AND u.n <= v_left THEN
            -- the whole set, in passage order; a set that does not fit (or one over the maximum) is skipped, never cut
            v_sets := v_sets + 1;
            FOR m IN SELECT v.id FROM public.question_versions v WHERE v.passage_version_id = u.pvid ORDER BY v.passage_position LOOP
                v_pos := v_pos + 1;
                question_version_id := m.id;
                pos := v_pos;
                RETURN NEXT;
            END LOOP;
            v_left := v_left - u.n;
        END IF;
    END LOOP;
END;
$function$;

-- ------------------------------------------------------------------ 4. every set in a mock is whole
CREATE FUNCTION public.fn_mock_sets_whole(p_mock_test_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT NOT EXISTS (
      SELECT 1
        FROM public.mock_questions mq
        JOIN public.question_versions v ON v.id = mq.question_version_id
        JOIN public.passage_versions pv ON pv.id = v.passage_version_id
       WHERE mq.mock_test_id = p_mock_test_id
       GROUP BY pv.id, pv.question_count
      HAVING count(*) <> pv.question_count                                    -- every question of the set
          OR count(DISTINCT mq.mock_section_id) <> 1                          -- in ONE section
          OR count(DISTINCT mq.question_order - v.passage_position) <> 1);    -- consecutive, in passage order
$function$;

-- ------------------------------------------------------------------ 5. the builder (163 + the section pick)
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
    v_max_sets int;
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
    -- PASSAGE-GROUPS P2a (192): the most passage sets one section may take (the pattern's setting; 0 = no sets)
    SELECT p.max_passage_sets_per_section INTO v_max_sets FROM public.exam_patterns p WHERE p.id = v_mock.pattern_id;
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
        -- PASSAGE-GROUPS P2a (192): eligible = what the section's own pick can place (singles + whole sets, oldest first, a
        -- set only when it fits whole and the section is under its maximum) — the same pick the insert below uses
        SELECT count(*)::int INTO v_have FROM public.fn_mock_section_pick(p_mock_test_id, v_exam, v_mock.medium, v_ps.subject_id, v_req, v_max_sets);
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
        -- PASSAGE-GROUPS P2a (192): the section's pick — oldest unit first (a single by its question's created_at, a set by
        -- its passage's created_at); a set goes in whole, in passage order, only when it fits and the section is under the
        -- pattern's maximum; never split across sections. Without a set this is the 163 pick (same rule, same order).
        -- The negative mark as set (0 stays 0).
        INSERT INTO public.mock_questions (mock_test_id, mock_section_id, question_version_id, question_order, marks, negative_mark)
        SELECT p_mock_test_id, v_sec, k.question_version_id, v_q + k.pos, v_ps.marks_per_question, v_ps.negative_mark
          FROM public.fn_mock_section_pick(p_mock_test_id, v_exam, v_mock.medium, v_ps.subject_id, v_req, v_max_sets) k;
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

-- ------------------------------------------------------------------ 6. the build state: complete needs whole sets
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
                    AND NOT EXISTS (SELECT 1 FROM secs WHERE choice_group IS NOT NULL GROUP BY choice_group HAVING NOT bool_or(built = num_questions))
                    -- PASSAGE-GROUPS P2a (192): every passage set in the mock is whole, in one section, in passage order
                    AND public.fn_mock_sets_whole(p_mock_test_id),
        'questions', COALESCE((SELECT sum(built) FROM secs), 0),
        'sections', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', section_name, 'required', num_questions, 'built', built, 'group', choice_group) ORDER BY section_order) FROM secs), '[]'::jsonb));
$function$;

-- ------------------------------------------------------------------ 7. the mock guard: a set member may enter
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
    -- PASSAGE-GROUPS P2a (192): a question of a passage set may enter a mock when its set is published and current
    -- (fn_qf_passage_member_servable); the mock is published only when every set is whole (fn_mock_build_state)
    IF NOT (public.fn_qf_version_is_servable(NEW.question_version_id) OR public.fn_qf_passage_member_servable(NEW.question_version_id)) THEN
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

-- ------------------------------------------------------------------ 8. readiness counts: + the questions of whole sets
CREATE OR REPLACE FUNCTION public.fn_mock_eligible_counts(p_mock_test_id uuid, p_subject_ids uuid[])
 RETURNS TABLE(subject_id uuid, in_medium integer, eligible integer)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
    WITH mk AS (
        SELECT m.id, m.medium, cy.exam_id, p.max_passage_sets_per_section AS max_sets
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
        UNION ALL
        -- PASSAGE-GROUPS P2a (192): the questions of every published set that could go into the section whole (all its
        -- questions in the subject, servable as a set member, in the medium); none when the pattern allows no set.
        -- An upper bound: the builder's pick (fn_mock_section_pick) also needs the set to fit and the maximum not reached.
        SELECT s.sid, q.id AS qid, NOT public.fn_mock_question_used_elsewhere(mk.id, mk.exam_id, mk.medium, q.id) AS unused
          FROM unnest(p_subject_ids) AS s(sid)
          CROSS JOIN mk
          JOIN public.passages pa ON pa.exam_id = mk.exam_id AND pa.status = 'published'
          JOIN public.passage_versions pv ON pv.passage_id = pa.id AND pv.is_current AND pv.lifecycle_status = 'PUBLISHED'
          JOIN public.question_versions v ON v.passage_version_id = pv.id
          JOIN public.questions q ON q.id = v.question_id
         WHERE mk.max_sets > 0
           AND pv.question_count = (SELECT count(*) FROM public.question_versions v2
                                      JOIN public.questions q2 ON q2.id = v2.question_id
                                      JOIN public.canonical_taxonomy_nodes t2 ON t2.id = q2.canonical_topic_id
                                     WHERE v2.passage_version_id = pv.id AND q2.exam_id = mk.exam_id AND t2.root_subject_id = s.sid
                                       AND public.fn_qf_passage_member_servable(v2.id)
                                       AND public.fn_mock_medium_fits(mk.medium, s.sid, v2.language))
    )
    SELECT s.sid,
           (SELECT count(DISTINCT pool.qid)::int FROM pool WHERE pool.sid = s.sid),
           (SELECT count(DISTINCT pool.qid)::int FROM pool WHERE pool.sid = s.sid AND pool.unused)
      FROM unnest(p_subject_ids) AS s(sid);
$function$;

-- ------------------------------------------------------------------ 9. grants: service_role only (no anon, no authenticated)
DO $grants$
DECLARE
    f TEXT;
BEGIN
    FOREACH f IN ARRAY ARRAY['public.fn_qf_passage_member_servable(uuid)', 'public.fn_mock_section_pick(uuid,uuid,text,uuid,integer,integer)', 'public.fn_mock_sets_whole(uuid)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    END LOOP;
END
$grants$;

DO $proof$
DECLARE
    f TEXT;
BEGIN
    -- the three new functions: INVOKER, service_role only
    FOREACH f IN ARRAY ARRAY['public.fn_qf_passage_member_servable(uuid)', 'public.fn_mock_section_pick(uuid,uuid,text,uuid,integer,integer)', 'public.fn_mock_sets_whole(uuid)'] LOOP
        IF (SELECT prosecdef FROM pg_proc WHERE oid = f::regprocedure)
           OR has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
           OR NOT has_function_privilege('service_role', f, 'EXECUTE') THEN
            RAISE EXCEPTION 'PASSAGE_GROUPS_192_PROOF: % — not INVOKER / service_role only', f;
        END IF;
    END LOOP;
    -- the four replaced bodies keep their class
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_mock_build(uuid,jsonb)'::regprocedure)
       OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_mock_build_state(uuid)'::regprocedure)
       OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_qf_guard_mock_question_version()'::regprocedure)
       OR (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_mock_eligible_counts(uuid,uuid[])'::regprocedure) THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_192_PROOF: a replaced mock function changed its SECURITY class';
    END IF;
    IF has_function_privilege('anon', 'public.fn_mock_build(uuid,jsonb)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_mock_build(uuid,jsonb)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.fn_mock_eligible_counts(uuid,uuid[])', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_mock_eligible_counts(uuid,uuid[])', 'EXECUTE') THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_192_PROOF: a replaced mock function is callable by anon / authenticated';
    END IF;
    -- servable is untouched (a question of a set stays non-servable outside mocks until P2b)
    IF md5(pg_get_functiondef('public.fn_qf_version_is_servable(uuid)'::regprocedure)) <> '7626d8dc49bb32f095e6f89826a42042' THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_192_PROOF: fn_qf_version_is_servable changed';
    END IF;
    -- every mock published today is still complete (no existing mock holds a set question)
    IF EXISTS (SELECT 1 FROM public.mock_tests m WHERE m.status = 'published' AND NOT m.is_dynamic AND NOT (public.fn_mock_build_state(m.id) ->> 'complete')::boolean) THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_192_PROOF: a published mock is no longer complete';
    END IF;
    IF EXISTS (SELECT 1 FROM public.exam_patterns WHERE max_passage_sets_per_section <> 2) THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_192_PROOF: a pattern does not have the default setting 2';
    END IF;
END
$proof$;
