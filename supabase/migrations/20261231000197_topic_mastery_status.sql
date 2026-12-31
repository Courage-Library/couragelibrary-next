-- =====================================================================================================================
-- 197 TOPIC-MASTERY-1 TM-1a (owner 31 Dec 2026: Step 0 approved, D1–D7 as recommended; docs/ops/TOPIC_MASTERY_1_STEP0.md):
-- per-topic status (decision #112) and the topic-rail steps for the SIGNED-IN student, computed when a page asks.
--
--   public.fn_topic_status(p_topic_ids uuid[]) → jsonb
--     {success, code, rules_source, rules, topics:[{topic_id, status, answered, correct, accuracy, trend,
--      last_answered_at, steps:{learned, practiced, mocked, revised, mastered}}]}
--     NOT_SIGNED_IN (no auth.uid()) · TOO_MANY_TOPICS (more than 200 ids) · OK. Ids that are not an active TOPIC node
--     are left out (no error, no oracle beyond what the public taxonomy shows). NULL / empty list → OK with no topics.
--   status ∈ not-started · not-enough-data · weak · improving · strong · mastered (the UI-0 StatusChip keys).
--
--   Sources (all the caller's own rows, every read filtered by auth.uid()):
--     practice_answers (TOPIC / DIAGNOSTIC / MEMORY_LOCK; a skip — no option — is not an answer) and the answers of the
--     caller's SUBMITTED mock attempts (test_attempts.status submitted / auto_submitted / completed / evaluated, the app's own list; is_correct set at submit; an
--     unanswered or unscored question is not an answer); user_mistake_vault (drill streak, Memory Lock due dates);
--     user_lesson_progress. Content reads: canonical_taxonomy_nodes, questions, question_versions, learning_documents,
--     mock_questions / mock_tests (D5 coverage), question_errata_reports (D7). Never an answer key or another user.
--   Rules (D3) accuracy = over the LATEST answer per distinct question in the window; trend = the last trend_block raw
--     answers' accuracy minus the trend_block before them. D7: answers on a question version with an accepted wrong-key
--     report (issue INCORRECT_ANSWER, status VERIFIED / RESOLVED) are left out everywhere.
--     not-started     no answer ever and no lesson of the topic started
--     not-enough-data fewer than min_answers distinct questions in the window (D4: none in the window → this; the rail
--                     steps are milestones and stay)
--     mastered        accuracy ≥ mastered_from over ≥ mastered_min_answers AND learned / practiced / mocked / revised not
--                     "not yet" (a step that is not drawn — null — does not block) AND no Memory Lock item of the topic overdue
--     strong          accuracy ≥ strong_from
--     improving       accuracy ≥ weak_below with trend ≥ 0, or trend ≥ improving_delta
--     weak            otherwise
--   Steps: learned = every published NODE_LESSON of the topic and its active subtopics COMPLETED (null: none published);
--     practiced = ≥ practice_min distinct questions in TOPIC practice; mocked = ≥ mock_min distinct questions in submitted
--     mocks, else false when a published non-dynamic mock holds a question of the topic, else null (D5); revised = a correct
--     answer (or a correct drill answer, vault streak) ≥ revise_gap_days after the first answer in the topic; mastered =
--     status mastered.
--   Rules come from premium_system_configs TOPIC_MASTERY_RULES (domain GLOBAL, enabled; D6) only when EVERY key is an
--     integer in its range and the cross rules hold; otherwise the defaults below (rules_source "default"). Nothing here
--     writes that row (DEPLOY-BEFORE-ACTIVATE: written only after production runs the code that reads it).
--
--   SECURITY DEFINER (answers on a question unpublished later must still count; RLS on questions would hide them),
--   search_path '', STABLE, read only; EXECUTE for authenticated ONLY (PUBLIC, anon, service_role revoked). SECDEF +1
--   (class A, client entrypoint). No table, no data change, no grant on any table. Indexes: every access path already has
--   one (asserted below; owner: "if missing, include them" — none is missing on main 79cfbfd6).
--   Cost: nothing on the submit / result paths (D1); one bounded read per call.
-- ROLLBACK: docs/database/rollback/197_rollback.sql. Gate: scripts/live/test_topic_mastery_197.cjs.
-- No BEGIN / COMMIT (the runner owns the transaction). Apply ONLY per docs/database/MIGRATION_RUNBOOK.md after the owner's
-- "go DB", and only after CA-8.4's DB window (196) is closed.
-- =====================================================================================================================
DO $pre$
DECLARE
    v_missing text;
BEGIN
    SELECT string_agg(x.t || '.' || x.c, ', ') INTO v_missing
      FROM (VALUES ('practice_answers', 'user_id'), ('practice_answers', 'question_id'), ('practice_answers', 'question_version_id'),
                   ('practice_answers', 'is_correct'), ('practice_answers', 'answered_at'), ('practice_answers', 'mode'),
                   ('practice_answers', 'selected_option_key'),
                   ('test_attempts', 'user_id'), ('test_attempts', 'status'), ('test_attempts', 'submitted_at'),
                   ('attempt_answers', 'attempt_id'), ('attempt_answers', 'question_version_id'), ('attempt_answers', 'is_correct'),
                   ('attempt_answers', 'selected_option_key'), ('attempt_answers', 'updated_at'),
                   ('questions', 'canonical_topic_id'), ('questions', 'time_sensitive'), ('question_versions', 'question_id'),
                   ('user_mistake_vault', 'topic_id'), ('user_mistake_vault', 'ml_due_at'), ('user_mistake_vault', 'last_practiced_at'),
                   ('user_mistake_vault', 'consecutive_correct_in_remediation'),
                   ('user_lesson_progress', 'document_id'), ('user_lesson_progress', 'status'),
                   ('learning_documents', 'node_id'), ('learning_documents', 'document_type'), ('learning_documents', 'status'),
                   ('learning_documents', 'current_published_version_id'),
                   ('canonical_taxonomy_nodes', 'parent_id'), ('canonical_taxonomy_nodes', 'node_type'), ('canonical_taxonomy_nodes', 'is_active'),
                   ('mock_questions', 'question_version_id'), ('mock_questions', 'mock_test_id'), ('mock_tests', 'status'), ('mock_tests', 'is_dynamic'),
                   ('question_errata_reports', 'question_id'), ('question_errata_reports', 'question_version_id'),
                   ('question_errata_reports', 'issue_type'), ('question_errata_reports', 'status'),
                   ('premium_system_configs', 'config_key'), ('premium_system_configs', 'config_domain'),
                   ('premium_system_configs', 'config_value'), ('premium_system_configs', 'is_enabled')) AS x(t, c)
     WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns ic
                        WHERE ic.table_schema = 'public' AND ic.table_name = x.t AND ic.column_name = x.c);
    IF v_missing IS NOT NULL THEN
        RAISE EXCEPTION 'TM_197_PREFLIGHT: missing column(s): %', v_missing;
    END IF;
    -- every access path of the function has an index (the owner's index check; none is missing on main 79cfbfd6)
    SELECT string_agg(x.i, ', ') INTO v_missing
      FROM (VALUES ('practice_answers', 'idx_practice_answers_user_question'), ('practice_answers', 'idx_practice_answers_user_time'),
                   ('test_attempts', 'idx_test_attempts_user'), ('attempt_answers', 'idx_attempt_answers_attempt'),
                   ('user_mistake_vault', 'idx_umv_user_topic'), ('questions', 'idx_questions_topic'),
                   ('question_versions', 'idx_question_versions_qid'), ('mock_questions', 'idx_mock_questions_qversion'),
                   ('question_errata_reports', 'idx_qer_question')) AS x(t, i)
     WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_indexes pi WHERE pi.schemaname = 'public' AND pi.tablename = x.t AND pi.indexname = x.i);
    IF v_missing IS NOT NULL THEN
        RAISE EXCEPTION 'TM_197_PREFLIGHT: missing index(es): % (add them to this migration before applying)', v_missing;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
                WHERE n.nspname = 'public' AND p.proname = 'fn_topic_status') THEN
        RAISE EXCEPTION 'TM_197_PREFLIGHT: fn_topic_status already exists (197 applied?)';
    END IF;
END
$pre$;

CREATE FUNCTION public.fn_topic_status(p_topic_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_uid     uuid := auth.uid();
    v_ids     uuid[];
    v_cfg     jsonb;
    v_src     text := 'default';
    v_ok      boolean;
    v_today   timestamptz := (pg_catalog.date_trunc('day', pg_catalog.now() AT TIME ZONE 'Asia/Kolkata')) AT TIME ZONE 'Asia/Kolkata';
    v_topics  jsonb;
    -- the defaults (owner D6, docs/ops/TOPIC_MASTERY_1_STEP0.md §3 / §4)
    r_window       integer := 90;
    r_min          integer := 10;
    r_block        integer := 5;
    r_weak         integer := 55;
    r_strong       integer := 75;
    r_mastered     integer := 85;
    r_mastered_min integer := 20;
    r_delta        integer := 10;
    r_practice     integer := 10;
    r_mock         integer := 3;
    r_gap          integer := 3;
BEGIN
    IF v_uid IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('success', false, 'code', 'NOT_SIGNED_IN');
    END IF;
    IF pg_catalog.cardinality(COALESCE(p_topic_ids, '{}'::uuid[])) > 200 THEN
        RETURN pg_catalog.jsonb_build_object('success', false, 'code', 'TOO_MANY_TOPICS');
    END IF;
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT x), '{}'::uuid[]) INTO v_ids
      FROM pg_catalog.unnest(COALESCE(p_topic_ids, '{}'::uuid[])) AS x WHERE x IS NOT NULL;

    -- admin rules: used only when EVERY key is a whole number in its range (else the whole row is ignored)
    SELECT c.config_value INTO v_cfg FROM public.premium_system_configs c
     WHERE c.config_key = 'TOPIC_MASTERY_RULES' AND c.config_domain = 'GLOBAL' AND c.is_enabled;
    IF v_cfg IS NOT NULL AND pg_catalog.jsonb_typeof(v_cfg) = 'object' THEN
        SELECT pg_catalog.bool_and(CASE WHEN pg_catalog.jsonb_typeof(v_cfg -> d.k) = 'number' AND (v_cfg ->> d.k) ~ '^[0-9]{1,4}$'
                                        THEN (v_cfg ->> d.k)::integer BETWEEN d.lo AND d.hi ELSE false END)
          INTO v_ok
          FROM (VALUES ('window_days', 7, 365), ('min_answers', 2, 200), ('trend_block', 1, 50), ('weak_below', 1, 99),
                       ('strong_from', 1, 100), ('mastered_from', 1, 100), ('mastered_min_answers', 1, 1000),
                       ('improving_delta', 1, 100), ('practice_min', 1, 200), ('mock_min', 1, 200), ('revise_gap_days', 1, 90)) AS d(k, lo, hi);
        IF v_ok THEN
            IF (v_cfg ->> 'weak_below')::integer < (v_cfg ->> 'strong_from')::integer
               AND (v_cfg ->> 'strong_from')::integer <= (v_cfg ->> 'mastered_from')::integer
               AND (v_cfg ->> 'min_answers')::integer >= 2 * (v_cfg ->> 'trend_block')::integer
               AND (v_cfg ->> 'mastered_min_answers')::integer >= (v_cfg ->> 'min_answers')::integer THEN
                r_window := (v_cfg ->> 'window_days')::integer;
                r_min := (v_cfg ->> 'min_answers')::integer;
                r_block := (v_cfg ->> 'trend_block')::integer;
                r_weak := (v_cfg ->> 'weak_below')::integer;
                r_strong := (v_cfg ->> 'strong_from')::integer;
                r_mastered := (v_cfg ->> 'mastered_from')::integer;
                r_mastered_min := (v_cfg ->> 'mastered_min_answers')::integer;
                r_delta := (v_cfg ->> 'improving_delta')::integer;
                r_practice := (v_cfg ->> 'practice_min')::integer;
                r_mock := (v_cfg ->> 'mock_min')::integer;
                r_gap := (v_cfg ->> 'revise_gap_days')::integer;
                v_src := 'setting';
            END IF;
        END IF;
    END IF;

    WITH t AS MATERIALIZED (
        SELECT n.id FROM public.canonical_taxonomy_nodes n
         WHERE n.id = ANY (v_ids) AND n.node_type = 'TOPIC' AND n.is_active
    ),
    -- PLAN-STABLE (the local copy, 31 Dec 2026): when a table's statistics read as empty (rows only ever rolled back, then
    -- autovacuum: relpages > 0, reltuples 0) the planner sees 1 row everywhere and chose quadratic join orders — from every
    -- question of the topics into attempt_answers (190 s), into question_versions (0.4 s), a per-topic EXISTS re-run for
    -- every pair of topics (1.2 s). So: the caller's own rows are read FIRST (user indexes); question → topic and version →
    -- question are per-row primary-key lookups (scalar subqueries, which the planner cannot reorder); every per-topic
    -- piece is MATERIALIZED (computed once, never re-run per row). The cost then grows with the caller's own rows only.
    my_p AS MATERIALIZED (
        SELECT pa.question_id, pa.question_version_id AS version_id, pa.is_correct, pa.answered_at AS at, pa.mode,
               (SELECT q.canonical_topic_id FROM public.questions q WHERE q.id = pa.question_id) AS topic_id
          FROM public.practice_answers pa
         WHERE pa.user_id = v_uid AND pa.selected_option_key IS NOT NULL
    ),
    my_m AS MATERIALIZED (
        SELECT aa.question_version_id AS version_id, aa.is_correct, COALESCE(ta.submitted_at, aa.updated_at) AS at,
               (SELECT qv.question_id FROM public.question_versions qv WHERE qv.id = aa.question_version_id) AS question_id
          FROM public.test_attempts ta
          JOIN public.attempt_answers aa ON aa.attempt_id = ta.id
         WHERE ta.user_id = v_uid AND ta.status IN ('submitted', 'auto_submitted', 'completed', 'evaluated')
           AND aa.selected_option_key IS NOT NULL AND aa.is_correct IS NOT NULL
    ),
    a AS MATERIALIZED (
        -- every scored answer of the caller on these topics; D7: accepted wrong-key reports left out
        SELECT x.topic_id, x.question_id, x.is_correct, x.at, x.src, x.mode
          FROM (
            SELECT p.topic_id, p.question_id, p.version_id, p.is_correct, p.at, 'P'::text AS src, p.mode
              FROM my_p p
            UNION ALL
            SELECT (SELECT q.canonical_topic_id FROM public.questions q WHERE q.id = m.question_id), m.question_id,
                   m.version_id, m.is_correct, m.at, 'M'::text, NULL::text
              FROM my_m m
          ) x
         WHERE x.topic_id IN (SELECT t.id FROM t)
           AND NOT EXISTS (SELECT 1 FROM public.question_errata_reports e
                            WHERE e.question_id = x.question_id AND e.question_version_id = x.version_id
                              AND e.issue_type = 'INCORRECT_ANSWER' AND e.status IN ('VERIFIED', 'RESOLVED'))
    ),
    w AS MATERIALIZED (
        SELECT a.* FROM a WHERE a.at >= pg_catalog.now() - pg_catalog.make_interval(days => r_window)
    ),
    latest AS (
        -- D3: the latest answer per question counts once
        SELECT DISTINCT ON (w.topic_id, w.question_id) w.topic_id, w.is_correct
          FROM w ORDER BY w.topic_id, w.question_id, w.at DESC
    ),
    acc AS MATERIALIZED (
        SELECT l.topic_id, pg_catalog.count(*)::integer AS n, (pg_catalog.count(*) FILTER (WHERE l.is_correct))::integer AS c
          FROM latest l GROUP BY l.topic_id
    ),
    rk AS (
        SELECT w.topic_id, w.is_correct,
               pg_catalog.row_number() OVER (PARTITION BY w.topic_id ORDER BY w.at DESC, w.question_id) AS rn
          FROM w
    ),
    tr AS MATERIALIZED (
        SELECT rk.topic_id,
               CASE WHEN pg_catalog.count(*) FILTER (WHERE rk.rn > r_block) = r_block
                    THEN pg_catalog.round(100.0 * (pg_catalog.count(*) FILTER (WHERE rk.rn <= r_block AND rk.is_correct)) / r_block
                                        - 100.0 * (pg_catalog.count(*) FILTER (WHERE rk.rn > r_block AND rk.is_correct)) / r_block, 1) END AS trend
          FROM rk WHERE rk.rn <= 2 * r_block GROUP BY rk.topic_id
    ),
    ever AS MATERIALIZED (
        SELECT a.topic_id, pg_catalog.min(a.at) AS first_at, pg_catalog.max(a.at) AS last_at,
               (pg_catalog.count(DISTINCT a.question_id) FILTER (WHERE a.src = 'P' AND a.mode = 'TOPIC'))::integer AS practised_n,
               (pg_catalog.count(DISTINCT a.question_id) FILTER (WHERE a.src = 'M'))::integer AS mocked_n
          FROM a GROUP BY a.topic_id
    ),
    rev AS MATERIALIZED (
        SELECT e.topic_id,
               (EXISTS (SELECT 1 FROM a a2 WHERE a2.topic_id = e.topic_id AND a2.is_correct
                                             AND a2.at >= e.first_at + pg_catalog.make_interval(days => r_gap))
                OR EXISTS (SELECT 1 FROM public.user_mistake_vault v
                            WHERE v.user_id = v_uid AND v.topic_id = e.topic_id AND v.consecutive_correct_in_remediation > 0
                              AND v.last_practiced_at >= e.first_at + pg_catalog.make_interval(days => r_gap))) AS revised
          FROM ever e
    ),
    od AS MATERIALIZED (
        -- Memory Lock items overdue: due day before today (India time); a time-sensitive question is never due
        SELECT v.topic_id, pg_catalog.count(*)::integer AS n
          FROM public.user_mistake_vault v
         WHERE v.user_id = v_uid AND v.topic_id IN (SELECT t.id FROM t) AND v.ml_due_at < v_today
           AND NOT COALESCE((SELECT q.time_sensitive FROM public.questions q WHERE q.id = v.question_id), false)
         GROUP BY v.topic_id
    ),
    nodes AS MATERIALIZED (
        SELECT t.id AS topic_id, t.id AS node_id FROM t
        UNION ALL
        SELECT s.parent_id, s.id FROM public.canonical_taxonomy_nodes s
         WHERE s.parent_id IN (SELECT t.id FROM t) AND s.node_type = 'SUBTOPIC' AND s.is_active
    ),
    docs AS MATERIALIZED (
        SELECT nd.topic_id, d.id AS doc_id, (d.status = 'PUBLISHED' AND d.current_published_version_id IS NOT NULL) AS published
          FROM nodes nd
          JOIN public.learning_documents d ON d.node_id = nd.node_id AND d.document_type = 'NODE_LESSON'
    ),
    les AS MATERIALIZED (
        SELECT d.topic_id,
               (pg_catalog.count(*) FILTER (WHERE d.published))::integer AS pub_n,
               (pg_catalog.count(*) FILTER (WHERE d.published AND EXISTS (
                    SELECT 1 FROM public.user_lesson_progress p
                     WHERE p.user_id = v_uid AND p.document_id = d.doc_id AND p.status = 'COMPLETED')))::integer AS done_n,
               pg_catalog.bool_or(EXISTS (
                    SELECT 1 FROM public.user_lesson_progress p2
                     WHERE p2.user_id = v_uid AND p2.document_id = d.doc_id AND p2.status IN ('READING', 'COMPLETED'))) AS started
          FROM docs d GROUP BY d.topic_id
    ),
    cov AS MATERIALIZED (
        -- D5: a published, non-dynamic mock holds a question of the topic. Per topic, each step a parameterized one-table
        -- lookup (questions by topic → versions by question → mock questions by version → the mock by key), stopping at
        -- the first hit (LIMIT 1 keeps the planner from turning the chain into joins)
        SELECT t.id AS topic_id,
               (SELECT true FROM public.questions q
                 WHERE q.canonical_topic_id = t.id
                   AND (SELECT true FROM public.question_versions qv
                         WHERE qv.question_id = q.id
                           AND (SELECT true FROM public.mock_questions mq
                                 WHERE mq.question_version_id = qv.id
                                   AND (SELECT mt.status = 'published' AND NOT mt.is_dynamic
                                          FROM public.mock_tests mt WHERE mt.id = mq.mock_test_id)
                                 LIMIT 1)
                         LIMIT 1)
                 LIMIT 1) AS covered
          FROM t
    ),
    s AS (
        SELECT t.id, COALESCE(acc.n, 0) AS n, COALESCE(acc.c, 0) AS c,
               CASE WHEN COALESCE(acc.n, 0) > 0 THEN 100.0 * acc.c / acc.n END AS pct,
               tr.trend, ever.first_at, ever.last_at,
               COALESCE(ever.practised_n, 0) >= r_practice AS practiced,
               CASE WHEN COALESCE(ever.mocked_n, 0) >= r_mock THEN true WHEN cov.covered THEN false END AS mocked,
               COALESCE(rev.revised, false) AS revised,
               COALESCE(od.n, 0) AS overdue,
               CASE WHEN COALESCE(les.pub_n, 0) = 0 THEN NULL ELSE les.done_n = les.pub_n END AS learned,
               COALESCE(les.started, false) AS started
          FROM t
          LEFT JOIN acc ON acc.topic_id = t.id
          LEFT JOIN tr ON tr.topic_id = t.id
          LEFT JOIN ever ON ever.topic_id = t.id
          LEFT JOIN rev ON rev.topic_id = t.id
          LEFT JOIN od ON od.topic_id = t.id
          LEFT JOIN les ON les.topic_id = t.id
          LEFT JOIN cov ON cov.topic_id = t.id
    ),
    st AS (
        SELECT s.*,
               CASE
                   WHEN s.first_at IS NULL AND NOT s.started THEN 'not-started'
                   WHEN s.n < r_min THEN 'not-enough-data'
                   WHEN s.pct >= r_mastered AND s.n >= r_mastered_min AND s.learned IS NOT FALSE AND s.practiced
                        AND s.mocked IS NOT FALSE AND s.revised AND s.overdue = 0 THEN 'mastered'
                   WHEN s.pct >= r_strong THEN 'strong'
                   WHEN (s.pct >= r_weak AND s.trend >= 0) OR s.trend >= r_delta THEN 'improving'
                   ELSE 'weak'
               END AS status
          FROM s
    )
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'topic_id', st.id,
               'status', st.status,
               'answered', st.n,
               'correct', st.c,
               'accuracy', CASE WHEN st.pct IS NOT NULL THEN pg_catalog.round(st.pct)::integer END,
               'trend', CASE WHEN st.n >= r_min THEN st.trend END,
               'last_answered_at', st.last_at,
               'steps', pg_catalog.jsonb_build_object(
                   'learned', st.learned,
                   'practiced', st.practiced,
                   'mocked', st.mocked,
                   'revised', st.revised,
                   'mastered', st.status = 'mastered')
           ) ORDER BY st.id), '[]'::jsonb)
      INTO v_topics
      FROM st;

    RETURN pg_catalog.jsonb_build_object(
        'success', true,
        'code', 'OK',
        'rules_source', v_src,
        'rules', pg_catalog.jsonb_build_object(
            'window_days', r_window, 'min_answers', r_min, 'trend_block', r_block, 'weak_below', r_weak,
            'strong_from', r_strong, 'mastered_from', r_mastered, 'mastered_min_answers', r_mastered_min,
            'improving_delta', r_delta, 'practice_min', r_practice, 'mock_min', r_mock, 'revise_gap_days', r_gap),
        'topics', v_topics);
END
$function$;
COMMENT ON FUNCTION public.fn_topic_status(uuid[]) IS
    'TOPIC-MASTERY-1 (197): the caller''s per-topic status (decision #112) and rail steps for at most 200 topic ids; read only; auth.uid() only; rules from premium_system_configs TOPIC_MASTERY_RULES or the defaults. authenticated only.';
REVOKE ALL ON FUNCTION public.fn_topic_status(uuid[]) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_topic_status(uuid[]) TO authenticated;

DO $post$
DECLARE
    v_sig text := 'public.fn_topic_status(uuid[])';
    v_def text;
    v_need text;
BEGIN
    -- COALESCE: a function without proconfig gives NULL here, which must fail (not pass) the check
    IF NOT COALESCE((SELECT p.prosecdef AND p.provolatile = 's' AND p.proconfig IS NOT DISTINCT FROM ARRAY['search_path=""']
                       FROM pg_catalog.pg_proc p WHERE p.oid = v_sig::regprocedure), false) THEN
        RAISE EXCEPTION '197: % is not STABLE SECURITY DEFINER with search_path ""', v_sig;
    END IF;
    IF (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.proname = 'fn_topic_status') <> 1 THEN
        RAISE EXCEPTION '197: fn_topic_status must have exactly one overload';
    END IF;
    IF has_function_privilege('anon', v_sig, 'EXECUTE') OR has_function_privilege('service_role', v_sig, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', v_sig, 'EXECUTE') THEN
        RAISE EXCEPTION '197: % EXECUTE is not authenticated only', v_sig;
    END IF;
    v_def := pg_catalog.pg_get_functiondef(v_sig::regprocedure);
    IF v_def ~* '\m(INSERT|UPDATE|DELETE|TRUNCATE|MERGE)\M' THEN
        RAISE EXCEPTION '197: fn_topic_status writes';
    END IF;
    IF v_def ~* '\m(question_answers|question_options|auth\.users|user_profiles)\M' THEN
        RAISE EXCEPTION '197: fn_topic_status reads an answer key or account table';
    END IF;
    -- every personal-data read is filtered by the caller
    FOREACH v_need IN ARRAY ARRAY['pa.user_id = v_uid', 'ta.user_id = v_uid', 'v.user_id = v_uid', 'p.user_id = v_uid', 'p2.user_id = v_uid'] LOOP
        IF pg_catalog.strpos(v_def, v_need) = 0 THEN
            RAISE EXCEPTION '197: fn_topic_status lost the caller filter "%"', v_need;
        END IF;
    END LOOP;
    IF (SELECT pg_catalog.count(*) FROM pg_catalog.regexp_matches(v_def, 'public\.(practice_answers|test_attempts|user_mistake_vault|user_lesson_progress)\M', 'g'))
       <> (SELECT pg_catalog.count(*) FROM pg_catalog.regexp_matches(v_def, '\m(pa|ta|v|p|p2)\.user_id = v_uid\M', 'g')) THEN
        RAISE EXCEPTION '197: every read of a personal table must carry exactly one caller filter';
    END IF;
END
$post$;
