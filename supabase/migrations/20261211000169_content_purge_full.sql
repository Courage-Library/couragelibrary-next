-- =====================================================================================================================
-- 169 CONTENT-PURGE-FULL (owner decision #104 D1-D4 + #104 ADDENDUM, 2026-12-11). Replaces the rejected
-- QUESTION-PURGE-UNUSED (879/100) draft, which is NOT used.
--   Deletes every REAL question (CGL included) with its versions, options, answers, authoring, sources and subtopic
--   suggestions; every real mock (D2) with its sections and mock questions; every attempt on them with answers,
--   proctor events, results and section results (D1); the Mistake Vault with its occurrences (D1); and (ADDENDUM 1)
--   user_question_bookmarks, practice_answers and question_errata_reports. ADDENDUM 4: the real mock_templates are
--   set INACTIVE (UPDATE only, no delete). ONE CONTENT_PURGE admin_audit_logs row: before / after counts only.
--   QA fixtures are KEPT and guarded: a question on an is_qa_fixture / QA_FIXTURE-source topic or a qa-* exam, a
--   qa-fixture-run-* mock / template (or one on a qa-* exam), and everything hanging off them. None exist at the
--   pin (2026-12-11, read-only); the preflight pins that at 0.
--   KEPT untouched (ADDENDUM 3): coin_ledger, gamification_events, streak_activity_logs (dangling MOCK_TEST source
--   ids accepted), user_profiles, learning_documents, the taxonomy, topics, exams, Current Affairs, audit history.
-- Steps (ONE transaction, owned by scripts/db/apply-migration.cjs: no BEGIN / COMMIT here):
--   1. preflight: 168 applied; 169 never ran (no CONTENT_PURGE row "169 …"); live counts = the pins below
--      (purged / zero tables, templates, QA counts EXACT; protected tables >= their pin — REVIEW CHANGE 2; ANY
--      difference → RAISE, nothing deleted); every FK INTO a purged table FROM a table 169 does not purge (live
--      catalog, any schema, whatever its ON DELETE rule) has NO row referencing a purged row (REVIEW FIX 1 — a count
--      cannot see a SET NULL / CASCADE), its rows + NULLs recorded; the 4 delete guards present + enabled; RLS / policy fingerprint and
--      the guard functions' md5 recorded for the proof
--   2. deletes bottom-up in FK-safe order; ONLY the 4 question delete guards are disabled BY NAME around the question
--      deletes (ADDENDUM 2 — never DISABLE TRIGGER ALL / USER: that would switch off FK enforcement) and enabled again
--      in the same transaction
--   3. templates inactive; the audit row
--   4. postflight (else RAISE → the whole transaction rolls back): purged tables 0 (real rows), templates all
--      inactive, the 4 guards enabled ('O'), their functions unchanged, RLS / policies unchanged, QA fixture counts
--      unchanged, every protected table EXACTLY its preflight count (admin_audit_logs = preflight + 1), every
--      referencing column outside the purge has EXACTLY its preflight rows and NULLs (nothing nulled / cascaded)
-- Rollback: docs/database/rollback/169_rollback.md — SQL cannot restore deleted rows; the restore is the pre-169
--   resilient backup. 169_rollback.sql REFUSES.
-- Gates: CONTENT-PURGE-169 (offline, scripts/test_content_purge_169.cjs); CONTENT-PURGE-169-LIVE
--   (scripts/live/test_content_purge_169_live.cjs --pre before the apply, --post after).
-- No function, table, column, policy or grant created / changed / dropped. No DDL except the 4 named
--   DISABLE / ENABLE TRIGGER statements.
-- =====================================================================================================================

DO $purge$
DECLARE
    -- the pins: live read-only counts 2026-12-11 (owner-reviewed at the apply). EXACT for the purged / zero tables,
    -- the templates and the QA counts; a protected table must be >= its pin (it may grow before the apply) and then
    -- EXACTLY its preflight count afterwards. Any other difference → RAISE, nothing deleted.
    c_pins CONSTANT jsonb := '{
        "questions": 979, "question_versions": 979, "question_options": 3912, "question_answers": 978,
        "question_version_authoring": 979, "question_sources": 866, "question_subtopic_suggestions": 236,
        "mock_tests": 8, "mock_sections": 14, "mock_questions": 350,
        "test_attempts": 42, "attempt_answers": 456, "attempt_proctor_events": 11, "test_results": 20, "section_results": 43,
        "user_mistake_vault": 96, "user_mistake_occurrences": 175,
        "user_question_bookmarks": 2, "practice_answers": 10, "question_errata_reports": 6,
        "mock_templates": 8, "mock_templates_active": 8,
        "qa_questions": 0, "qa_mocks": 0, "qa_templates": 0, "qa_attempts": 0,
        "current_affairs_articles": 0, "current_affairs_question_mappings": 0, "exam_question_mappings": 0,
        "discussion_threads": 0, "spaced_repetition_schedules": 0, "quiz_battle_round_answers": 0, "quiz_battle_rooms": 0,
        "custom_practice_sessions": 0, "study_plan_items": 0, "batch_curriculum_assignments": 0,
        "user_diagnostic_results": 0, "user_mistake_drills": 0,
        "user_profiles": 34, "learning_documents": 20, "canonical_taxonomy_nodes": 365, "topics": 87, "exams": 20,
        "exam_cycles": 19, "exam_patterns": 2, "coin_ledger": 10, "gamification_events": 9, "streak_activity_logs": 12,
        "user_streaks": 6, "search_indexes": 1
    }'::jsonb;
    c_audit_min CONSTANT bigint := 3490;   -- admin_audit_logs at the pin; the live count must be >= this
    -- tables 169 empties of real rows (bottom-up delete order is in step 2)
    c_purged CONSTANT text[] := ARRAY['questions', 'question_versions', 'question_options', 'question_answers',
        'question_version_authoring', 'question_sources', 'question_subtopic_suggestions', 'mock_tests', 'mock_sections',
        'mock_questions', 'test_attempts', 'attempt_answers', 'attempt_proctor_events', 'test_results', 'section_results',
        'user_mistake_vault', 'user_mistake_occurrences', 'user_question_bookmarks', 'practice_answers', 'question_errata_reports'];
    -- tables that must stay at 0 (a row there would be touched by a cascade / SET NULL)
    c_zero CONSTANT text[] := ARRAY['current_affairs_articles', 'current_affairs_question_mappings', 'exam_question_mappings',
        'discussion_threads', 'spaced_repetition_schedules', 'quiz_battle_round_answers', 'quiz_battle_rooms',
        'custom_practice_sessions', 'study_plan_items', 'batch_curriculum_assignments', 'user_diagnostic_results', 'user_mistake_drills'];
    -- protected: live >= the pin in the preflight; EXACTLY the preflight count afterwards
    c_protected CONSTANT text[] := ARRAY['user_profiles', 'learning_documents', 'canonical_taxonomy_nodes', 'topics', 'exams',
        'exam_cycles', 'exam_patterns', 'coin_ledger', 'gamification_events', 'streak_activity_logs', 'user_streaks', 'search_indexes'];
    -- the 4 question delete guards (063 QF immutability), disabled / enabled BY NAME only
    c_guards CONSTANT text[][] := ARRAY[
        ARRAY['question_options', 'trg_qf_question_options_integrity'],
        ARRAY['question_answers', 'trg_qf_question_answers_integrity'],
        ARRAY['question_version_authoring', 'trg_qf_question_version_authoring_integrity'],
        ARRAY['question_versions', 'trg_qf_question_version_integrity']];
    c_rls_tables CONSTANT text[] := ARRAY['questions', 'question_versions', 'question_options', 'question_answers',
        'question_version_authoring', 'question_sources', 'question_subtopic_suggestions', 'mock_tests', 'mock_sections',
        'mock_questions', 'mock_templates', 'test_attempts', 'attempt_answers', 'attempt_proctor_events', 'test_results',
        'section_results', 'user_mistake_vault', 'user_mistake_occurrences', 'user_question_bookmarks', 'practice_answers',
        'question_errata_reports'];

    v_t          text;
    v_n          bigint;
    v_live       jsonb := '{}'::jsonb;
    v_before     jsonb := '{}'::jsonb;
    v_after      jsonb := '{}'::jsonb;
    v_prot_pre   jsonb := '{}'::jsonb;
    v_prot_post  jsonb := '{}'::jsonb;
    v_audit_pre  bigint;
    v_rls_pre    text;
    v_rls_post   text;
    v_trg_pre    text;
    v_trg_post   text;
    v_check      jsonb := '{}'::jsonb;
    v_guard_md5  text;
    v_guard_post text;
    v_q          uuid[];   -- real questions
    v_v          uuid[];   -- their versions
    v_m          uuid[];   -- real mocks
    v_a          uuid[];   -- attempts on real mocks
    v_r          uuid[];   -- results of those attempts / mocks
    v_mv         uuid[];   -- Mistake Vault rows of real questions
    v_tpl        uuid[];   -- real templates
    v_qa_pre     jsonb;
    v_qa_post    jsonb;
    v_deleted    jsonb := '{}'::jsonb;
    v_g          text[];
    v_fk         record;
    v_ids        uuid[];
    v_ref        bigint;
    v_nulls      bigint;
    v_rows       bigint;
    v_ref_pre    jsonb := '{}'::jsonb;   -- schema.table.column → [rows, NULLs] of every FK column into a purged table
    v_ref_post   jsonb := '{}'::jsonb;
BEGIN
    -- ================================================================================================ 1. preflight
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261210000168_taxonomy_merge_qa_fixture_guard.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'CONTENT_PURGE_169_PREFLIGHT: 168 is not applied';
    END IF;
    IF EXISTS (SELECT 1 FROM public.admin_audit_logs WHERE action_type = 'CONTENT_PURGE' AND reason LIKE '169 %') THEN
        RAISE EXCEPTION 'CONTENT_PURGE_169_PREFLIGHT: 169 already ran (a CONTENT_PURGE audit row exists) — nothing deleted';
    END IF;

    -- the real / QA split (QA fixtures are never selected)
    SELECT coalesce(array_agg(q.id ORDER BY q.id), '{}') INTO v_q
      FROM public.questions q
      LEFT JOIN public.exams e ON e.id = q.exam_id
      LEFT JOIN public.canonical_taxonomy_nodes n ON n.id = q.canonical_topic_id
     WHERE NOT (coalesce(n.is_qa_fixture, false) OR coalesce(n.metadata->>'source', '') LIKE 'QA_FIXTURE%' OR coalesce(e.slug, '') LIKE 'qa-%');
    SELECT coalesce(array_agg(t.id ORDER BY t.id), '{}') INTO v_tpl
      FROM public.mock_templates t JOIN public.exams e ON e.id = t.exam_id
     WHERE t.slug NOT LIKE 'qa-fixture-run-%' AND e.slug NOT LIKE 'qa-%';
    SELECT coalesce(array_agg(m.id ORDER BY m.id), '{}') INTO v_m
      FROM public.mock_tests m LEFT JOIN public.mock_templates t ON t.id = m.template_id LEFT JOIN public.exams e ON e.id = t.exam_id
     WHERE m.slug NOT LIKE 'qa-fixture-run-%' AND coalesce(t.slug, '') NOT LIKE 'qa-fixture-run-%' AND coalesce(e.slug, '') NOT LIKE 'qa-%';
    SELECT coalesce(array_agg(v.id ORDER BY v.id), '{}') INTO v_v FROM public.question_versions v WHERE v.question_id = ANY (v_q);
    SELECT coalesce(array_agg(a.id ORDER BY a.id), '{}') INTO v_a FROM public.test_attempts a WHERE a.mock_test_id = ANY (v_m);
    SELECT coalesce(array_agg(r.id ORDER BY r.id), '{}') INTO v_r FROM public.test_results r WHERE r.attempt_id = ANY (v_a) OR r.mock_test_id = ANY (v_m);
    SELECT coalesce(array_agg(x.id ORDER BY x.id), '{}') INTO v_mv FROM public.user_mistake_vault x WHERE x.question_id = ANY (v_q);
    PERFORM 1 FROM public.questions WHERE id = ANY (v_q) FOR UPDATE;
    PERFORM 1 FROM public.mock_tests WHERE id = ANY (v_m) FOR UPDATE;
    PERFORM 1 FROM public.mock_templates WHERE id = ANY (v_tpl) FOR UPDATE;

    -- QA fixtures, counted the same way before and after
    SELECT jsonb_build_object(
        'qa_questions', (SELECT count(*) FROM public.questions WHERE NOT (id = ANY (v_q))),
        'qa_mocks', (SELECT count(*) FROM public.mock_tests WHERE NOT (id = ANY (v_m))),
        'qa_templates', (SELECT count(*) FROM public.mock_templates WHERE NOT (id = ANY (v_tpl))),
        'qa_attempts', (SELECT count(*) FROM public.test_attempts WHERE NOT (id = ANY (v_a)))) INTO v_qa_pre;

    -- live counts → compared with the pins
    FOREACH v_t IN ARRAY c_purged || c_zero || c_protected LOOP
        EXECUTE format('SELECT count(*) FROM public.%I', v_t) INTO v_n;
        v_live := v_live || jsonb_build_object(v_t, v_n);
    END LOOP;
    v_live := v_live || jsonb_build_object('mock_templates', (SELECT count(*) FROM public.mock_templates),
                                           'mock_templates_active', (SELECT count(*) FROM public.mock_templates WHERE is_active)) || v_qa_pre;
    IF (v_live - c_protected) <> (c_pins - c_protected) THEN
        RAISE EXCEPTION 'CONTENT_PURGE_169_PREFLIGHT: the live counts differ from the pins — nothing deleted. live %', v_live - c_protected;
    END IF;
    FOREACH v_t IN ARRAY c_protected LOOP
        IF (v_live ->> v_t)::bigint < (c_pins ->> v_t)::bigint THEN
            RAISE EXCEPTION 'CONTENT_PURGE_169_PREFLIGHT: protected % has % row(s) < the pinned % — nothing deleted', v_t, v_live ->> v_t, c_pins ->> v_t;
        END IF;
    END LOOP;
    SELECT count(*) INTO v_audit_pre FROM public.admin_audit_logs;
    IF v_audit_pre < c_audit_min THEN
        RAISE EXCEPTION 'CONTENT_PURGE_169_PREFLIGHT: admin_audit_logs % < the pinned % — nothing deleted', v_audit_pre, c_audit_min;
    END IF;
    -- a real row must not hang off a QA fixture (or the other way round): the split must be clean
    IF EXISTS (SELECT 1 FROM public.mock_questions mq WHERE (mq.mock_test_id = ANY (v_m)) <> (mq.question_version_id = ANY (v_v)))
       OR EXISTS (SELECT 1 FROM public.attempt_answers aa WHERE (aa.attempt_id = ANY (v_a)) <> (aa.question_version_id = ANY (v_v))) THEN
        RAISE EXCEPTION 'CONTENT_PURGE_169_PREFLIGHT: a real mock / attempt uses a QA fixture question or the reverse — nothing deleted';
    END IF;

    -- REVIEW FIX 1: references INTO the purged tables from tables 169 does not purge (live catalog, any schema). Known
    -- SET NULL ones: current_affairs_articles.daily_quiz_mock_id, custom_practice_sessions.test_attempt_id,
    -- quiz_battle_round_answers.selected_option_id; live_test_reward_settlements / live_test_certificates /
    -- live_test_achievement_awards.attempt_id (048-050: SUPERSEDED_NOT_APPLIED, tables absent — covered here if they
    -- ever exist). Parents with an id list: only references to purged ids count; other parents: ANY reference counts.
    FOR v_fk IN
        SELECT cn.nspname AS ns, cl.relname AS child, pl.relname AS parent, con.conname, cardinality(con.conkey) AS ncols,
               (SELECT a.attname FROM pg_catalog.pg_attribute a WHERE a.attrelid = con.conrelid AND a.attnum = con.conkey[1]) AS col
          FROM pg_catalog.pg_constraint con
          JOIN pg_catalog.pg_class cl ON cl.oid = con.conrelid JOIN pg_catalog.pg_namespace cn ON cn.oid = cl.relnamespace
          JOIN pg_catalog.pg_class pl ON pl.oid = con.confrelid
         WHERE con.contype = 'f' AND pl.relnamespace = 'public'::regnamespace AND pl.relname = ANY (c_purged)
           AND NOT (cn.nspname = 'public' AND cl.relname = ANY (c_purged))
         ORDER BY 1, 2, 4
    LOOP
        IF v_fk.ncols <> 1 THEN
            RAISE EXCEPTION 'CONTENT_PURGE_169_PREFLIGHT: multi-column FK %.% (%) into % is not reviewed — nothing deleted', v_fk.ns, v_fk.child, v_fk.conname, v_fk.parent;
        END IF;
        v_ids := CASE v_fk.parent WHEN 'questions' THEN v_q WHEN 'question_versions' THEN v_v WHEN 'mock_tests' THEN v_m
                                  WHEN 'test_attempts' THEN v_a WHEN 'test_results' THEN v_r WHEN 'user_mistake_vault' THEN v_mv END;
        IF v_ids IS NULL THEN
            EXECUTE format('SELECT count(*) FILTER (WHERE %I IS NOT NULL), count(*) FILTER (WHERE %I IS NULL), count(*) FROM %I.%I',
                           v_fk.col, v_fk.col, v_fk.ns, v_fk.child) INTO v_ref, v_nulls, v_rows;
        ELSE
            EXECUTE format('SELECT count(*) FILTER (WHERE %I::text = ANY ($1)), count(*) FILTER (WHERE %I IS NULL), count(*) FROM %I.%I',
                           v_fk.col, v_fk.col, v_fk.ns, v_fk.child) INTO v_ref, v_nulls, v_rows USING v_ids::text[];
        END IF;
        IF v_ref > 0 THEN
            RAISE EXCEPTION 'CONTENT_PURGE_169_PREFLIGHT: %.%.% (FK % → %) has % row(s) referencing purged rows — nothing deleted',
                v_fk.ns, v_fk.child, v_fk.col, v_fk.conname, v_fk.parent, v_ref;
        END IF;
        v_ref_pre := v_ref_pre || jsonb_build_object(v_fk.ns || '.' || v_fk.child || '.' || v_fk.col, jsonb_build_array(v_rows, v_nulls));
    END LOOP;

    SELECT v_live INTO v_before;
    FOREACH v_t IN ARRAY c_protected LOOP
        v_prot_pre := v_prot_pre || jsonb_build_object(v_t, v_live -> v_t);
    END LOOP;

    -- the 4 guards: present and enabled; their functions fingerprinted
    IF (SELECT count(*) FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
         WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal AND t.tgenabled = 'O'
           AND (c.relname, t.tgname) IN (('question_options', 'trg_qf_question_options_integrity'),
                                         ('question_answers', 'trg_qf_question_answers_integrity'),
                                         ('question_version_authoring', 'trg_qf_question_version_authoring_integrity'),
                                         ('question_versions', 'trg_qf_question_version_integrity'))) <> 4 THEN
        RAISE EXCEPTION 'CONTENT_PURGE_169_PREFLIGHT: the 4 question delete guards are not all present and enabled — nothing deleted';
    END IF;
    SELECT string_agg(p.proname || ':' || md5(p.prosrc), ',' ORDER BY p.proname) INTO v_guard_md5
      FROM pg_catalog.pg_proc p
     WHERE p.oid IN ('public.fn_qf_enforce_question_child_integrity()'::regprocedure,
                     'public.fn_qf_enforce_authoring_integrity()'::regprocedure,
                     'public.fn_qf_enforce_question_version_integrity()'::regprocedure);

    -- every trigger's enabled state on the touched tables (FK-internal ones included): unchanged afterwards
    SELECT string_agg(c.relname || '.' || t.tgname || '=' || t.tgenabled::text, ',' ORDER BY c.relname, t.tgname) INTO v_trg_pre
      FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
     WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY (c_rls_tables);
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY (c_rls_tables) AND NOT c.relrowsecurity)
       OR (SELECT count(*) FROM pg_catalog.pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY (c_rls_tables)) <> cardinality(c_rls_tables) THEN
        RAISE EXCEPTION 'CONTENT_PURGE_169_PREFLIGHT: a touched table is missing or has RLS off — nothing deleted';
    END IF;

    -- RLS / policy fingerprint of every touched table
    SELECT string_agg(c.relname || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity || ':' ||
             coalesce((SELECT string_agg(md5(pol.polname || pol.polcmd::text || coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') ||
                        coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') || pol.polroles::text), ',' ORDER BY pol.polname)
                       FROM pg_catalog.pg_policy pol WHERE pol.polrelid = c.oid), ''), '|' ORDER BY c.relname) INTO v_rls_pre
      FROM pg_catalog.pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY (c_rls_tables);

    -- ================================================================================================ 2. deletes (bottom-up)
    -- Mistake Vault (D1)
    WITH d AS (DELETE FROM public.user_mistake_occurrences o
                WHERE o.vault_id = ANY (v_mv) OR o.question_id = ANY (v_q) OR o.question_version_id = ANY (v_v) RETURNING 1)
    SELECT v_deleted || jsonb_build_object('user_mistake_occurrences', count(*)) INTO v_deleted FROM d;
    WITH d AS (DELETE FROM public.user_mistake_vault x WHERE x.id = ANY (v_mv) RETURNING 1)
    SELECT v_deleted || jsonb_build_object('user_mistake_vault', count(*)) INTO v_deleted FROM d;
    -- ADDENDUM 1
    WITH d AS (DELETE FROM public.user_question_bookmarks b WHERE b.question_id = ANY (v_q) OR b.question_version_id = ANY (v_v) RETURNING 1)
    SELECT v_deleted || jsonb_build_object('user_question_bookmarks', count(*)) INTO v_deleted FROM d;
    WITH d AS (DELETE FROM public.practice_answers p WHERE p.question_id = ANY (v_q) OR p.question_version_id = ANY (v_v) RETURNING 1)
    SELECT v_deleted || jsonb_build_object('practice_answers', count(*)) INTO v_deleted FROM d;
    WITH d AS (DELETE FROM public.question_errata_reports er WHERE er.question_id = ANY (v_q) OR er.question_version_id = ANY (v_v) RETURNING 1)
    SELECT v_deleted || jsonb_build_object('question_errata_reports', count(*)) INTO v_deleted FROM d;
    -- results + attempts (D1)
    WITH d AS (DELETE FROM public.section_results s WHERE s.test_result_id = ANY (v_r) RETURNING 1)
    SELECT v_deleted || jsonb_build_object('section_results', count(*)) INTO v_deleted FROM d;
    WITH d AS (DELETE FROM public.test_results r WHERE r.id = ANY (v_r) RETURNING 1)
    SELECT v_deleted || jsonb_build_object('test_results', count(*)) INTO v_deleted FROM d;
    WITH d AS (DELETE FROM public.attempt_proctor_events p WHERE p.attempt_id = ANY (v_a) RETURNING 1)
    SELECT v_deleted || jsonb_build_object('attempt_proctor_events', count(*)) INTO v_deleted FROM d;
    WITH d AS (DELETE FROM public.attempt_answers aa WHERE aa.attempt_id = ANY (v_a) RETURNING 1)
    SELECT v_deleted || jsonb_build_object('attempt_answers', count(*)) INTO v_deleted FROM d;
    WITH d AS (DELETE FROM public.test_attempts a WHERE a.id = ANY (v_a) RETURNING 1)
    SELECT v_deleted || jsonb_build_object('test_attempts', count(*)) INTO v_deleted FROM d;
    -- mocks (D2)
    WITH d AS (DELETE FROM public.mock_questions mq WHERE mq.mock_test_id = ANY (v_m) RETURNING 1)
    SELECT v_deleted || jsonb_build_object('mock_questions', count(*)) INTO v_deleted FROM d;
    WITH d AS (DELETE FROM public.mock_sections s WHERE s.mock_test_id = ANY (v_m) RETURNING 1)
    SELECT v_deleted || jsonb_build_object('mock_sections', count(*)) INTO v_deleted FROM d;
    WITH d AS (DELETE FROM public.mock_tests m WHERE m.id = ANY (v_m) RETURNING 1)
    SELECT v_deleted || jsonb_build_object('mock_tests', count(*)) INTO v_deleted FROM d;

    -- questions: ONLY the 4 named delete guards off (ADDENDUM 2), on again right after
    ALTER TABLE public.question_options DISABLE TRIGGER trg_qf_question_options_integrity;
    ALTER TABLE public.question_answers DISABLE TRIGGER trg_qf_question_answers_integrity;
    ALTER TABLE public.question_version_authoring DISABLE TRIGGER trg_qf_question_version_authoring_integrity;
    ALTER TABLE public.question_versions DISABLE TRIGGER trg_qf_question_version_integrity;

    WITH d AS (DELETE FROM public.question_options o WHERE o.question_version_id = ANY (v_v) RETURNING 1)
    SELECT v_deleted || jsonb_build_object('question_options', count(*)) INTO v_deleted FROM d;
    WITH d AS (DELETE FROM public.question_answers x WHERE x.question_version_id = ANY (v_v) RETURNING 1)
    SELECT v_deleted || jsonb_build_object('question_answers', count(*)) INTO v_deleted FROM d;
    WITH d AS (DELETE FROM public.question_version_authoring w WHERE w.version_id = ANY (v_v) RETURNING 1)
    SELECT v_deleted || jsonb_build_object('question_version_authoring', count(*)) INTO v_deleted FROM d;
    WITH d AS (DELETE FROM public.question_sources s WHERE s.question_id = ANY (v_q) RETURNING 1)
    SELECT v_deleted || jsonb_build_object('question_sources', count(*)) INTO v_deleted FROM d;
    WITH d AS (DELETE FROM public.question_subtopic_suggestions s WHERE s.question_id = ANY (v_q) RETURNING 1)
    SELECT v_deleted || jsonb_build_object('question_subtopic_suggestions', count(*)) INTO v_deleted FROM d;
    WITH d AS (DELETE FROM public.question_versions v WHERE v.id = ANY (v_v) RETURNING 1)
    SELECT v_deleted || jsonb_build_object('question_versions', count(*)) INTO v_deleted FROM d;
    WITH d AS (DELETE FROM public.questions q WHERE q.id = ANY (v_q) RETURNING 1)
    SELECT v_deleted || jsonb_build_object('questions', count(*)) INTO v_deleted FROM d;

    ALTER TABLE public.question_options ENABLE TRIGGER trg_qf_question_options_integrity;
    ALTER TABLE public.question_answers ENABLE TRIGGER trg_qf_question_answers_integrity;
    ALTER TABLE public.question_version_authoring ENABLE TRIGGER trg_qf_question_version_authoring_integrity;
    ALTER TABLE public.question_versions ENABLE TRIGGER trg_qf_question_version_integrity;

    -- ================================================================================================ 3. templates + audit
    UPDATE public.mock_templates SET is_active = false, updated_at = now() WHERE id = ANY (v_tpl) AND is_active;

    FOREACH v_t IN ARRAY c_purged || c_zero || c_protected LOOP
        EXECUTE format('SELECT count(*) FROM public.%I', v_t) INTO v_n;
        v_after := v_after || jsonb_build_object(v_t, v_n);
    END LOOP;
    SELECT jsonb_build_object(
        'qa_questions', (SELECT count(*) FROM public.questions WHERE NOT (id = ANY (v_q))),
        'qa_mocks', (SELECT count(*) FROM public.mock_tests WHERE NOT (id = ANY (v_m))),
        'qa_templates', (SELECT count(*) FROM public.mock_templates WHERE NOT (id = ANY (v_tpl))),
        'qa_attempts', (SELECT count(*) FROM public.test_attempts WHERE NOT (id = ANY (v_a)))) INTO v_qa_post;
    v_after := v_after || jsonb_build_object('mock_templates', (SELECT count(*) FROM public.mock_templates),
                                             'mock_templates_active', (SELECT count(*) FROM public.mock_templates WHERE is_active)) || v_qa_post;

    INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value, reason)
    VALUES (NULL, 'migration-169', 'CONTENT_PURGE', 'content', NULL,
            jsonb_build_object('counts', v_before, 'admin_audit_logs', v_audit_pre),
            jsonb_build_object('counts', v_after, 'deleted', v_deleted),
            '169 CONTENT-PURGE-FULL (owner decision #104 D1-D4 + #104 ADDENDUM 2026-12-11): all real questions, mocks, attempts, results, Mistake Vault, bookmarks, practice answers, errata deleted; real templates inactive');

    -- ================================================================================================ 4. postflight
    -- counted AGAIN here (after the audit insert): the proof never trusts the counts written to the audit row
    FOREACH v_t IN ARRAY c_purged || c_zero || c_protected LOOP
        EXECUTE format('SELECT count(*) FROM public.%I', v_t) INTO v_n;
        v_check := v_check || jsonb_build_object(v_t, v_n);
    END LOOP;
    IF v_check <> (SELECT jsonb_object_agg(k, v_after -> k) FROM unnest(c_purged || c_zero || c_protected) k) THEN
        RAISE EXCEPTION 'CONTENT_PURGE_169_PROOF: the counts changed after the audit row was written';
    END IF;
    FOREACH v_t IN ARRAY c_purged LOOP
        IF (v_check ->> v_t)::bigint <> 0 THEN
            RAISE EXCEPTION 'CONTENT_PURGE_169_PROOF: % still has % row(s)', v_t, v_check ->> v_t;
        END IF;
    END LOOP;
    IF v_deleted <> (SELECT jsonb_object_agg(k, c_pins -> k) FROM unnest(c_purged) k) THEN
        RAISE EXCEPTION 'CONTENT_PURGE_169_PROOF: deleted % ≠ the pinned counts', v_deleted;
    END IF;
    FOREACH v_t IN ARRAY c_zero LOOP
        IF (v_check ->> v_t)::bigint <> 0 THEN
            RAISE EXCEPTION 'CONTENT_PURGE_169_PROOF: % now has % row(s) (pinned 0)', v_t, v_check ->> v_t;
        END IF;
    END LOOP;
    IF (v_after ->> 'mock_templates')::bigint <> (c_pins ->> 'mock_templates')::bigint
       OR EXISTS (SELECT 1 FROM public.mock_templates WHERE id = ANY (v_tpl) AND is_active) THEN
        RAISE EXCEPTION 'CONTENT_PURGE_169_PROOF: templates % (pinned %), an active real template remains', v_after ->> 'mock_templates', c_pins ->> 'mock_templates';
    END IF;
    IF v_qa_post <> v_qa_pre THEN
        RAISE EXCEPTION 'CONTENT_PURGE_169_PROOF: QA fixture counts changed % → %', v_qa_pre, v_qa_post;
    END IF;
    FOREACH v_t IN ARRAY c_protected LOOP
        v_prot_post := v_prot_post || jsonb_build_object(v_t, v_check -> v_t);
    END LOOP;
    IF v_prot_post <> v_prot_pre THEN
        RAISE EXCEPTION 'CONTENT_PURGE_169_PROOF: a protected table changed % → %', v_prot_pre, v_prot_post;
    END IF;
    -- REVIEW FIX 1: every referencing column outside the purge: same rows, same NULLs (nothing nulled, nothing cascaded)
    FOR v_fk IN
        SELECT cn.nspname AS ns, cl.relname AS child, pl.relname AS parent, con.conname, cardinality(con.conkey) AS ncols,
               (SELECT a.attname FROM pg_catalog.pg_attribute a WHERE a.attrelid = con.conrelid AND a.attnum = con.conkey[1]) AS col
          FROM pg_catalog.pg_constraint con
          JOIN pg_catalog.pg_class cl ON cl.oid = con.conrelid JOIN pg_catalog.pg_namespace cn ON cn.oid = cl.relnamespace
          JOIN pg_catalog.pg_class pl ON pl.oid = con.confrelid
         WHERE con.contype = 'f' AND pl.relnamespace = 'public'::regnamespace AND pl.relname = ANY (c_purged)
           AND NOT (cn.nspname = 'public' AND cl.relname = ANY (c_purged))
         ORDER BY 1, 2, 4
    LOOP
        EXECUTE format('SELECT count(*) FILTER (WHERE %I IS NULL), count(*) FROM %I.%I', v_fk.col, v_fk.ns, v_fk.child) INTO v_nulls, v_rows;
        v_ref_post := v_ref_post || jsonb_build_object(v_fk.ns || '.' || v_fk.child || '.' || v_fk.col, jsonb_build_array(v_rows, v_nulls));
    END LOOP;
    IF v_ref_post <> v_ref_pre THEN
        RAISE EXCEPTION 'CONTENT_PURGE_169_PROOF: a referencing column outside the purge was nulled / cascaded % → %', v_ref_pre, v_ref_post;
    END IF;
    IF (SELECT count(*) FROM public.admin_audit_logs) <> v_audit_pre + 1
       OR (SELECT count(*) FROM public.admin_audit_logs WHERE action_type = 'CONTENT_PURGE' AND reason LIKE '169 %') <> 1 THEN
        RAISE EXCEPTION 'CONTENT_PURGE_169_PROOF: admin_audit_logs is not exactly preflight + the one CONTENT_PURGE row';
    END IF;
    FOREACH v_g SLICE 1 IN ARRAY c_guards LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
                        WHERE c.relnamespace = 'public'::regnamespace AND c.relname = v_g[1] AND t.tgname = v_g[2] AND t.tgenabled = 'O') THEN
            RAISE EXCEPTION 'CONTENT_PURGE_169_PROOF: delete guard %.% is not enabled again', v_g[1], v_g[2];
        END IF;
    END LOOP;
    SELECT string_agg(c.relname || '.' || t.tgname || '=' || t.tgenabled::text, ',' ORDER BY c.relname, t.tgname) INTO v_trg_post
      FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
     WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY (c_rls_tables);
    IF v_trg_post IS DISTINCT FROM v_trg_pre THEN
        RAISE EXCEPTION 'CONTENT_PURGE_169_PROOF: a trigger''s enabled state on a touched table changed';
    END IF;
    SELECT string_agg(p.proname || ':' || md5(p.prosrc), ',' ORDER BY p.proname) INTO v_guard_post
      FROM pg_catalog.pg_proc p
     WHERE p.oid IN ('public.fn_qf_enforce_question_child_integrity()'::regprocedure,
                     'public.fn_qf_enforce_authoring_integrity()'::regprocedure,
                     'public.fn_qf_enforce_question_version_integrity()'::regprocedure);
    IF v_guard_post IS DISTINCT FROM v_guard_md5 THEN
        RAISE EXCEPTION 'CONTENT_PURGE_169_PROOF: a delete-guard function changed';
    END IF;
    SELECT string_agg(c.relname || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity || ':' ||
             coalesce((SELECT string_agg(md5(pol.polname || pol.polcmd::text || coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') ||
                        coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') || pol.polroles::text), ',' ORDER BY pol.polname)
                       FROM pg_catalog.pg_policy pol WHERE pol.polrelid = c.oid), ''), '|' ORDER BY c.relname) INTO v_rls_post
      FROM pg_catalog.pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY (c_rls_tables);
    IF v_rls_post IS DISTINCT FROM v_rls_pre
       OR EXISTS (SELECT 1 FROM pg_catalog.pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY (c_rls_tables) AND NOT c.relrowsecurity) THEN
        RAISE EXCEPTION 'CONTENT_PURGE_169_PROOF: RLS / policies on a touched table changed or are off';
    END IF;
END
$purge$;
