-- =====================================================================================================================
-- 167 SECURITY-HARDENING (owner decisions 2026-12-10, before CONTENT-PURGE-1 + LIVE-REAL-ROW-WRITES; revised to the owner's
-- three answers of 2026-12-10). After the purge, CI journeys COMMIT (~1 h per run) a published QA fixture mock +
-- published QA fixture questions on the internal, INACTIVE QA exam (qa-syllabus-test) under the QA fixture topic of 166.
-- An audit found paths that hand such rows (or any question at all) to real users; this closes them in the database.
-- Every replaced function is the LATEST definition (md5(prosrc) pinned in the preflight) with an anchored insertion;
-- signature, SECURITY DEFINER, search_path and grants are unchanged (CREATE OR REPLACE keeps the ACL).
--   A. QA fixture flag (answer 1): canonical_taxonomy_nodes.is_qa_fixture boolean NOT NULL DEFAULT false, CHECK
--      (NOT is_qa_fixture OR is_internal). ONLY QA FIXTURE topics carry it — NOT every internal node: the internal
--      "<Subject> General Topics" catch-alls (CA-7, 122) stay usable everywhere. Set here for the 166 node only (by slug;
--      refused unless exactly 1 row). Guard trigger trg_guard_taxonomy_qa_fixture_flag (INVOKER, search_path ''):
--      (a) a client session (current_user anon / authenticated — the admin taxonomy pages write the table under RLS)
--          can never set or clear the flag (INSERT with true, or UPDATE changing it) → TAXONOMY_QA_FIXTURE_FLAG; only
--          migrations / the service role (live gates' rolled-back fixtures) can;
--      (b) a flagged row must be QA-fixture-shaped on EVERY write: node_type TOPIC, is_internal, slug LIKE
--          'qa-fixture-run-%', metadata->>'source' LIKE 'QA_FIXTURE%' — so not even the service role can flag a real
--          topic (and hide its questions) without also renaming it into the QA namespace, and a flagged node cannot be
--          renamed out of it.
--      public.topics is a SEPARATE table (phase3a), kept as a trigger projection of canonical_taxonomy_nodes
--      (fn_project_canonical_taxonomy_node, 070; direct writes refused by fn_guard_taxonomy_projection_write). It does
--      NOT get the column: its read policy looks the flag up on the master node (one source of truth, no projection
--      change).
--   0. Helpers, SECURITY INVOKER, search_path '', no client EXECUTE (service_role only; called inside the DEFINER
--      functions / triggers below, which run as their owner):
--        fn_question_student_visible(question)  its exam is ACTIVE (exams.is_active) AND its canonical topic is NOT a
--                                               QA fixture (canonical_taxonomy_nodes.is_qa_fixture = false) — internal
--                                               catch-alls stay visible                                     (answer 1)
--        fn_question_encountered(uid, question) the user has an own practice answer (practice_answers.user_id) OR the
--                                               question is in mock_questions of a mock where the user has a SUBMITTED
--                                               attempt (test_attempts.status IN ('submitted', 'auto_submitted') — the
--                                               test_attempts_status_check values; in_progress / abandoned / invalidated
--                                               do not count): answered OR skipped                           (answer 2)
--        fn_memory_lock_servable_ids(uid, ids[]) the ids of a Memory Lock queue that pass both (the /memory-lock/session
--                                               page serves text only for those; the app calls it with the admin
--                                               client and the session's own user id). Old manual adds of never-
--                                               encountered questions drop out of the session (owner: fine).
--        fn_qa_fixture_question_purgeable(question)  archived AND on the QA exam (exams.slug 'qa-syllabus-test') AND
--                                               its topic is_qa_fixture                                      (answer 3)
--   1. fn_find_or_create_battle_room (3-arg, 147; authenticated): both pools (topic + global) draw only
--      student-visible questions; a room for a QA FIXTURE topic (or a topic id that is no node) is refused before
--      matchmaking ("This battle topic is not available"); an internal catch-all is NOT refused. The 2-arg overload
--      (087) is service_role-only (no client EXECUTE) and unchanged.
--   2. fn_memory_lock_add / fn_memory_lock_answer (147; authenticated): after the PAY-1 B2b block check, a question that
--      is not student-visible → NOT_FOUND; one the caller has not ENCOUNTERED → NOT_ENCOUNTERED. Both refusals return
--      { success: false, code } only — the answer refuses BEFORE the key / explanation is read. The B2b codes
--      (IN_OPEN_ATTEMPT / RESERVED_FOR_MOCK) keep precedence (PAY1-B2B B-D / B-F unchanged).
--   3. fn_check_practice_answer (143; authenticated): after the block check, not student-visible → NOT_FOUND (no key).
--   4. fn_public_hindi_question_count (145; anon): counts student-visible questions only.
--   5. fn_mock_test_published (146; anon, the "Public read published mock_sections" policy's check — its ONLY caller):
--      also requires the mock's template is_active AND the mock slug NOT LIKE 'qa-fixture-run-%' (decision 3). Effect:
--      direct client reads of a fixture / inactive-template mock's sections return no rows (the app reads sections with
--      the service role and is unaffected).
--   6. QA fixture access flag (decision 4): auth.users.raw_app_meta_data.qa_fixture_access = true for the 3 permanent QA
--      identities (docs/testing/QA_IDENTITIES.md; scripts/live/qa-session.cjs QA_IDENTITIES), selected by id from
--      auth.users by e-mail inside this migration, + ONE admin_audit_logs row QA_FIXTURE_ACCESS_GRANT (ids only). Only
--      the service role / migrations can write app_metadata. The app (lib/qa/fixture-mock-access.ts) reads it from
--      supabase.auth.getUser() on the server — never an e-mail domain. No database check reads it (none needs to).
--   7. Public reads (decision 5, re-checked under answer 1): REVOKE SELECT ON public.questions FROM anon (authenticated
--      keeps it: the Mistake Vault, the admin pages and other signed-in session reads still read it). The two read
--      policies that subquery public.questions as the caller — question_sources "Public read question_sources" and
--      exam_question_mappings "QF1 candidate read published exam question mappings" — would raise 42501 for anon after
--      that revoke, so anon loses SELECT on those two tables as well (no app reader; checked). Taxonomy: only QA FIXTURE
--      nodes are hidden — canonical_taxonomy_nodes public policy adds AND is_qa_fixture = false; public.topics "Public
--      read topics" requires its node to be NOT a QA fixture, + "topics: admin/staff read" (active topics, staff only).
--      Hiding ALL internal nodes would break the General Topics catch-alls for students: lib/practice/server.ts
--      examSections (the practice topic picker) and topicContext (the practice session page) read TOPIC nodes with the
--      student's session client; services/battle.service.ts embeds the room topic name the same way.
--   8. QA fixture purge (answer 3): public.fn_qa_fixture_purge_questions(p_question_ids uuid[], p_reason text) RETURNS
--      jsonb, SECURITY DEFINER, search_path '', EXECUTE for service_role only. Refuses (raises; nothing deleted) unless
--      EVERY id passes fn_qa_fixture_question_purgeable and NO row outside the purged set references the questions /
--      their versions through ANY foreign key (catalog-driven: mock_questions, attempt_answers, user_mistake_vault /
--      occurrences, practice_answers, bookmarks, errata, battle answers, … — every FK to questions.id /
--      question_versions.id) nor quiz_battle_rooms.question_ids (an array, no FK). Then deletes options, answers,
--      authoring, sources, versions, questions and writes ONE admin_audit_logs row QA_FIXTURE_PURGE (ids + counts).
--      The delete guards of 063 (fn_qf_enforce_question_version_integrity / _child_integrity / _authoring_integrity —
--      063 is their latest definition) refuse deleting IN_REVIEW / APPROVED / PUBLISHED / SUPERSEDED rows; each gets an
--      anchored exemption: the DELETE passes only when current_setting('app.qa_fixture_purge', true) = 'on' AND the
--      trigger itself re-checks fn_qa_fixture_question_purgeable for the row's question — a forged setting can delete
--      archived QA-fixture rows only. The function sets the setting with set_config(…, true) and clears it again.
-- md5(prosrc) before → after (after: computed offline from this file; pinned in SEC-HARDEN-167 offline + live):
--   fn_find_or_create_battle_room              edc1e0263658f0afa584845bf2f4dfea → 8319c3ad5c67eeb3384510f9f3face35
--   fn_memory_lock_add                         27c0ba7e997de3bd8a7cf3481c7bd990 → bc6cc0be0ac5fc7c4d6e5291c6ae133b
--   fn_memory_lock_answer                      a9a5c6321f29d4459b342c6dd32fc2c2 → 807d21af863c72c567504d3ac14fc202
--   fn_check_practice_answer                   611368d6467b6311dee67b5e400c52af → 830a3dde8747446bd2ba6c2bde4bb8af
--   fn_public_hindi_question_count             f070ec5545570bcab7f71773b6f240c3 → 2df370f98ecf5bab18bd4bfcfbbae23c
--   fn_mock_test_published                     6dd6065a44053dec97dd1615b0270558 → 24d5fc3fc9b15c842402c63bfcd27002
--   fn_qf_enforce_question_version_integrity   f67b64b9b12a1ebef1410e7e0d280369 → 45358349447e1da7f1f7db2d4034ba3f
--   fn_qf_enforce_question_child_integrity     6ffbb2ddc3a782b1cc61dee2bcf5f76f → 39a9a4434009c504236fae639e3df81a
--   fn_qf_enforce_authoring_integrity          c869ac54251ed759296e590c0675e87e → 36f3bf5822026dad81c61f41aee3026e
-- (the 3 trigger pins = 063's text, LF; the version / child pins match QB-KEY-1 K-9b's live pg_get_functiondef hashes)
-- SECURITY DEFINER: ONE added — fn_qa_fixture_purge_questions (B-service, service_role only, search_path ""); the 3
-- trigger functions are replaced IN PLACE (same class B-trigger, same search_path public, pg_temp, no EXECUTE grant).
-- scripts/secdef/allowlist.json: max total + 1, B-service + 1 (entry under "pending" until 167 is applied).
-- Rollback: docs/database/rollback/167_rollback.sql (earlier definitions byte-exactly, grants, policies, flag removal,
-- column / guard / purge function dropped). A purge already done cannot be rolled back (the rows are gone; its audit
-- row stays).
-- No BEGIN / COMMIT (scripts/db/apply-migration.cjs owns the transaction). Gates: SEC-HARDEN-167 (offline),
-- SEC-HARDEN-167-LIVE (scripts/live/test_security_hardening_167_live.cjs, --pre before the apply).
-- =====================================================================================================================
DO $pre$
DECLARE
    v_n int;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261210000166_qa_fixture_topic.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_PREFLIGHT: 166 is not applied';
    END IF;
    IF to_regprocedure('public.fn_question_student_visible(uuid)') IS NOT NULL
       OR to_regprocedure('public.fn_qa_fixture_purge_questions(uuid[],text)') IS NOT NULL
       OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'canonical_taxonomy_nodes' AND column_name = 'is_qa_fixture') THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_PREFLIGHT: 167 is already applied';
    END IF;
    IF md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_find_or_create_battle_room(uuid,boolean,text)'::regprocedure)) <> 'edc1e0263658f0afa584845bf2f4dfea'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_memory_lock_add(uuid)'::regprocedure)) <> '27c0ba7e997de3bd8a7cf3481c7bd990'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_memory_lock_answer(uuid,text,integer,uuid)'::regprocedure)) <> 'a9a5c6321f29d4459b342c6dd32fc2c2'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_check_practice_answer(uuid,text,integer,uuid,text)'::regprocedure)) <> '611368d6467b6311dee67b5e400c52af'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_public_hindi_question_count()'::regprocedure)) <> 'f070ec5545570bcab7f71773b6f240c3'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_mock_test_published(uuid)'::regprocedure)) <> '6dd6065a44053dec97dd1615b0270558' THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_PREFLIGHT: a replaced function is not the definition 167 was written against (147 / 143 / 145 / 146)';
    END IF;
    -- the 3 delete-guard trigger functions: 063 is their latest definition (the rollback restores exactly that text)
    IF md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_qf_enforce_question_version_integrity()'::regprocedure)) <> 'f67b64b9b12a1ebef1410e7e0d280369'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_qf_enforce_question_child_integrity()'::regprocedure)) <> '6ffbb2ddc3a782b1cc61dee2bcf5f76f'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_qf_enforce_authoring_integrity()'::regprocedure)) <> 'c869ac54251ed759296e590c0675e87e' THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_PREFLIGHT: a delete-guard trigger function is not the 063 definition 167 was written against';
    END IF;
    -- answer 1: exactly one QA fixture node to flag (166); answer 3: the QA exam the purge is bound to
    IF (SELECT count(*) FROM public.canonical_taxonomy_nodes WHERE slug = 'qa-fixture-run-permanent-bank' AND node_type = 'TOPIC' AND is_internal AND metadata ->> 'source' = 'QA_FIXTURE') <> 1 THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_PREFLIGHT: the 166 QA fixture topic (qa-fixture-run-permanent-bank) is not exactly one internal QA_FIXTURE topic';
    END IF;
    IF (SELECT count(*) FROM public.exams WHERE slug = 'qa-syllabus-test') <> 1 THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_PREFLIGHT: the QA exam (qa-syllabus-test) is missing';
    END IF;
    -- the rollback restores exactly these grants and policies
    IF NOT has_table_privilege('anon', 'public.questions', 'SELECT')
       OR NOT has_table_privilege('anon', 'public.question_sources', 'SELECT')
       OR NOT has_table_privilege('anon', 'public.exam_question_mappings', 'SELECT') THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_PREFLIGHT: anon SELECT on questions / question_sources / exam_question_mappings is not the state 167 was written against';
    END IF;
    IF (SELECT qual FROM pg_policies WHERE schemaname = 'public' AND tablename = 'canonical_taxonomy_nodes' AND policyname = 'Public candidates can view active canonical taxonomy nodes') IS DISTINCT FROM '(is_active = true)'
       OR (SELECT qual FROM pg_policies WHERE schemaname = 'public' AND tablename = 'topics' AND policyname = 'Public read topics') IS DISTINCT FROM '(is_active = true)'
       OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'topics' AND policyname = 'topics: admin/staff read') THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_PREFLIGHT: the canonical_taxonomy_nodes / topics read policies are not the state 167 was written against';
    END IF;
    SELECT count(*) INTO v_n FROM auth.users WHERE lower(email) = ANY (ARRAY['qa-student@courage-library.test', 'qa-staff@courage-library.test', 'qa-admin@courage-library.test']);
    IF v_n <> 3 THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_PREFLIGHT: expected the 3 permanent QA identities, found %', v_n;
    END IF;
    IF EXISTS (SELECT 1 FROM auth.users WHERE raw_app_meta_data ? 'qa_fixture_access') THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_PREFLIGHT: a user already carries app_metadata.qa_fixture_access (the rollback would not be exact)';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ A. the QA fixture flag (answer 1): column, check, guard, the 166 node
ALTER TABLE public.canonical_taxonomy_nodes ADD COLUMN is_qa_fixture boolean NOT NULL DEFAULT false;
ALTER TABLE public.canonical_taxonomy_nodes
    ADD CONSTRAINT canonical_taxonomy_nodes_qa_fixture_internal_check CHECK (NOT is_qa_fixture OR is_internal);
COMMENT ON COLUMN public.canonical_taxonomy_nodes.is_qa_fixture IS 'SECURITY-HARDENING 167: a QA FIXTURE topic (live gates / CI journeys). Its questions are never student-visible (battles, Memory Lock, practice check, Hindi count) and anon / students never read the node. Always internal (check). Set only by migrations / the service role on a qa-fixture-run- QA_FIXTURE topic (trg_guard_taxonomy_qa_fixture_flag). Internal catch-alls are NOT fixtures.';

CREATE FUNCTION public.fn_guard_taxonomy_qa_fixture_flag()
RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $function$
BEGIN
    -- (a) a client session (the admin taxonomy pages write under RLS as authenticated) never sets or clears the flag
    IF (CASE WHEN TG_OP = 'INSERT' THEN NEW.is_qa_fixture ELSE NEW.is_qa_fixture IS DISTINCT FROM OLD.is_qa_fixture END)
       AND current_user IN ('anon', 'authenticated') THEN
        RAISE EXCEPTION 'TAXONOMY_QA_FIXTURE_FLAG: is_qa_fixture is set only by a migration or the service role';
    END IF;
    -- (b) a flagged node is QA-fixture-shaped on every write (no real topic can be flagged, no fixture renamed out)
    IF NEW.is_qa_fixture AND NOT (NEW.node_type = 'TOPIC' AND NEW.is_internal
                                  AND NEW.slug LIKE 'qa-fixture-run-%'
                                  AND coalesce(NEW.metadata ->> 'source', '') LIKE 'QA\_FIXTURE%') THEN
        RAISE EXCEPTION 'TAXONOMY_QA_FIXTURE_FLAG: only an internal QA_FIXTURE topic with a qa-fixture-run- slug can be a QA fixture';
    END IF;
    RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION public.fn_guard_taxonomy_qa_fixture_flag() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_guard_taxonomy_qa_fixture_flag
    BEFORE INSERT OR UPDATE ON public.canonical_taxonomy_nodes
    FOR EACH ROW EXECUTE FUNCTION public.fn_guard_taxonomy_qa_fixture_flag();

DO $qa_fixture_node$
DECLARE
    v_n int;
BEGIN
    SELECT count(*) INTO v_n FROM public.canonical_taxonomy_nodes WHERE slug = 'qa-fixture-run-permanent-bank';
    IF v_n <> 1 THEN
        RAISE EXCEPTION 'SEC_HARDEN_167: expected exactly 1 node qa-fixture-run-permanent-bank (166), found %', v_n;
    END IF;
    UPDATE public.canonical_taxonomy_nodes
       SET is_qa_fixture = true
     WHERE slug = 'qa-fixture-run-permanent-bank' AND node_type = 'TOPIC' AND is_internal AND metadata ->> 'source' = 'QA_FIXTURE';
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN
        RAISE EXCEPTION 'SEC_HARDEN_167: the 166 node is not an internal QA_FIXTURE topic (% row(s) flagged)', v_n;
    END IF;
END
$qa_fixture_node$;

-- ------------------------------------------------------------------ 0. helpers (INVOKER, service_role only)
CREATE FUNCTION public.fn_question_student_visible(p_question_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM public.questions q
          JOIN public.exams e ON e.id = q.exam_id
          JOIN public.canonical_taxonomy_nodes n ON n.id = q.canonical_topic_id
         WHERE q.id = p_question_id
           AND e.is_active = true
           AND n.is_qa_fixture = false
    );
$$;

CREATE FUNCTION public.fn_question_encountered(p_uid uuid, p_question_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SET search_path = ''
AS $$
    SELECT p_uid IS NOT NULL AND p_question_id IS NOT NULL AND (
        EXISTS (SELECT 1 FROM public.practice_answers pa
                 WHERE pa.user_id = p_uid AND pa.question_id = p_question_id)
        OR EXISTS (SELECT 1 FROM public.test_attempts ta
                     JOIN public.mock_questions mq ON mq.mock_test_id = ta.mock_test_id
                     JOIN public.question_versions qv ON qv.id = mq.question_version_id
                    WHERE ta.user_id = p_uid AND ta.status IN ('submitted', 'auto_submitted')
                      AND qv.question_id = p_question_id)
    );
$$;

CREATE FUNCTION public.fn_memory_lock_servable_ids(p_uid uuid, p_question_ids uuid[])
RETURNS uuid[]
LANGUAGE sql STABLE SET search_path = ''
AS $$
    SELECT coalesce(array_agg(x.id ORDER BY x.ord), '{}'::uuid[])
      FROM unnest(p_question_ids) WITH ORDINALITY AS x(id, ord)
     WHERE cardinality(p_question_ids) <= 2000
       AND public.fn_question_student_visible(x.id)
       AND public.fn_question_encountered(p_uid, x.id);
$$;

CREATE FUNCTION public.fn_qa_fixture_question_purgeable(p_question_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM public.questions q
          JOIN public.exams e ON e.id = q.exam_id
          JOIN public.canonical_taxonomy_nodes n ON n.id = q.canonical_topic_id
         WHERE q.id = p_question_id
           AND q.status = 'archived'
           AND e.slug = 'qa-syllabus-test'
           AND n.is_qa_fixture = true
    );
$$;

REVOKE ALL ON FUNCTION public.fn_question_student_visible(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_question_encountered(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_memory_lock_servable_ids(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_qa_fixture_question_purgeable(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_question_student_visible(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_question_encountered(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_memory_lock_servable_ids(uuid, uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_qa_fixture_question_purgeable(uuid) TO service_role;

-- ------------------------------------------------------------------ 1. battles: student-visible pools, no QA fixture topic room
CREATE OR REPLACE FUNCTION public.fn_find_or_create_battle_room(p_topic_id uuid DEFAULT NULL::uuid, p_is_private boolean DEFAULT false, p_access_tier text DEFAULT 'FREE'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_user_id UUID := auth.uid();
    v_room_id UUID;
    v_room_code TEXT;
    v_q_ids UUID[];
    v_is_pro BOOLEAN := false;
BEGIN
    IF v_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Authentication required');
    END IF;

    -- PAY-1 B3 (147, owner decision 6): FREE arenas only for now; the tier never comes from the client
    IF p_access_tier IS DISTINCT FROM 'FREE' THEN
        RETURN jsonb_build_object('success', false, 'error', 'This battle arena is not available');
    END IF;

    -- SECURITY-HARDENING (167, owner answer 1): never a battle on a QA FIXTURE topic (internal catch-alls stay
    -- battle-able); refused before matchmaking, so an older waiting room on such a topic is never joined either
    IF p_topic_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.canonical_taxonomy_nodes n WHERE n.id = p_topic_id AND n.is_qa_fixture = false) THEN
        RETURN jsonb_build_object('success', false, 'error', 'This battle topic is not available');
    END IF;

    -- Ensure initial user_battle_stats exists
    INSERT INTO public.user_battle_stats (user_id)
    VALUES (v_user_id)
    ON CONFLICT (user_id) DO NOTHING;

    -- If public matchmaking, attempt to find an open waiting room
    IF NOT p_is_private THEN
        SELECT id, room_code INTO v_room_id, v_room_code
        FROM public.quiz_battle_rooms
        WHERE status = 'WAITING'
          AND is_private = false
          AND access_tier = p_access_tier
          AND (p_topic_id IS NULL AND topic_id IS NULL OR topic_id = p_topic_id)
          AND created_by_user_id != v_user_id
        ORDER BY created_at ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED;

        IF FOUND THEN
            -- Join this room
            INSERT INTO public.quiz_battle_participants (room_id, user_id, is_ready)
            VALUES (v_room_id, v_user_id, true)
            ON CONFLICT (room_id, user_id) DO NOTHING;

            -- Transition room to READY and start countdown
            UPDATE public.quiz_battle_rooms
            SET status = 'COUNTDOWN',
                current_round = 1,
                round_started_at = now() + INTERVAL '5 seconds',
                round_ends_at = now() + INTERVAL '5 seconds' + (time_per_question_seconds * INTERVAL '1 second'),
                updated_at = now()
            WHERE id = v_room_id;

            RETURN jsonb_build_object(
                'success', true,
                'room_id', v_room_id,
                'room_code', v_room_code,
                'action', 'JOINED',
                'status', 'COUNTDOWN',
                'countdown_seconds', 5
            );
        END IF;
    END IF;

    -- Strict question pool selection: If topic requested, must have >= 3 questions in topic
    IF p_topic_id IS NOT NULL THEN
        SELECT array_agg(id) INTO v_q_ids
        FROM (
            SELECT id FROM public.questions
            WHERE status = 'published'
          AND EXISTS (SELECT 1 FROM public.question_versions sv WHERE sv.question_id = questions.id AND sv.is_current AND public.fn_qf_version_is_servable(sv.id))
              AND canonical_topic_id = p_topic_id
              AND public.fn_question_student_visible(questions.id) -- SECURITY-HARDENING (167): active exam, not a QA fixture topic
            ORDER BY random()
            LIMIT 5
        ) q_sample;

        IF v_q_ids IS NULL OR array_length(v_q_ids, 1) < 3 THEN
            RETURN jsonb_build_object('success', false, 'error', 'Insufficient active questions available for requested topic');
        END IF;
    ELSE
        -- Global / random battle pool
        SELECT array_agg(id) INTO v_q_ids
        FROM (
            SELECT id FROM public.questions
            WHERE status = 'published'
          AND EXISTS (SELECT 1 FROM public.question_versions sv WHERE sv.question_id = questions.id AND sv.is_current AND public.fn_qf_version_is_servable(sv.id))
          AND public.fn_question_student_visible(questions.id) -- SECURITY-HARDENING (167): active exam, not a QA fixture topic
            ORDER BY random()
            LIMIT 5
        ) q_global;

        IF v_q_ids IS NULL OR array_length(v_q_ids, 1) < 3 THEN
            RETURN jsonb_build_object('success', false, 'error', 'Insufficient active questions available in global pool');
        END IF;
    END IF;

    -- Generate cryptographically safe 6-char room code
    v_room_code := upper(substring(replace(gen_random_uuid()::text, '-', '') from 1 for 6));

    INSERT INTO public.quiz_battle_rooms (
        room_code, battle_type, topic_id, created_by_user_id,
        is_private, access_tier, max_participants, total_rounds, time_per_question_seconds,
        question_ids, status
    ) VALUES (
        v_room_code, '1v1', p_topic_id, v_user_id,
        p_is_private, p_access_tier, 2, array_length(v_q_ids, 1), 15,
        v_q_ids, 'WAITING'
    ) RETURNING id INTO v_room_id;

    INSERT INTO public.quiz_battle_participants (room_id, user_id, is_ready)
    VALUES (v_room_id, v_user_id, true);

    RETURN jsonb_build_object(
        'success', true,
        'room_id', v_room_id,
        'room_code', v_room_code,
        'action', 'CREATED',
        'status', 'WAITING'
    );
END;
$function$;

-- ------------------------------------------------------------------ 2. Memory Lock: student-visible + encountered
CREATE OR REPLACE FUNCTION public.fn_memory_lock_add(p_question_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_block text;   -- PAY-1 B2b
    v_uid   uuid := auth.uid();
    v_topic uuid;
    v_ok    boolean;
    v_rows  integer;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_SIGNED_IN');
    END IF;
    -- PAY-1 B3 (147, owner decision 9): Memory Lock is the MEMORY_LOCK feature of the central check
    IF NOT public.fn_access_allowed('FEATURE', 'MEMORY_LOCK') THEN
        RETURN jsonb_build_object('success', false, 'code', 'PRO_REQUIRED');
    END IF;
    IF p_question_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT');
    END IF;
    SELECT q.canonical_topic_id,
           EXISTS (SELECT 1 FROM public.question_versions v WHERE v.question_id = q.id AND v.is_current AND v.lifecycle_status = 'PUBLISHED' AND public.fn_qf_version_is_servable(v.id))
      INTO v_topic, v_ok
      FROM public.questions q WHERE q.id = p_question_id AND q.status = 'published';
    IF v_ok IS NOT TRUE THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;
    -- PAY-1 B2b (paths D / F, D2 + E1 = b): never the key of a question in the caller's own open attempt, nor of one
    -- reserved for a PRO mock (whatever the paywall switch)
    v_block := public.fn_answer_blocked(v_uid, p_question_id);
    IF v_block IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'code', v_block);
    END IF;
    -- SECURITY-HARDENING (167, owner answers 1 + 2): only a student-visible question (its exam ACTIVE, its topic NOT a
    -- QA fixture) that the caller has ENCOUNTERED (an own practice answer, or in an own SUBMITTED mock attempt —
    -- answered or skipped); otherwise refused with a code, nothing written
    IF NOT public.fn_question_student_visible(p_question_id) THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;
    IF NOT public.fn_question_encountered(v_uid, p_question_id) THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_ENCOUNTERED');
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('memory_lock_add:' || v_uid::text, 0));
    IF EXISTS (SELECT 1 FROM public.user_mistake_vault WHERE user_id = v_uid AND question_id = p_question_id) THEN
        RETURN jsonb_build_object('success', true, 'code', 'ALREADY_ADDED');
    END IF;
    IF (SELECT count(*) FROM public.user_mistake_vault WHERE user_id = v_uid AND ml_source = 'manual' AND created_at > pg_catalog.now() - interval '1 day') >= 100 THEN
        RETURN jsonb_build_object('success', false, 'code', 'RATE_LIMITED');
    END IF;
    INSERT INTO public.user_mistake_vault (user_id, question_id, topic_id, total_mistakes_count, ml_source)
    VALUES (v_uid, p_question_id, v_topic, 0, 'manual')
    ON CONFLICT (user_id, question_id) DO NOTHING;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RETURN jsonb_build_object('success', true, 'code', CASE WHEN v_rows = 1 THEN 'ADDED' ELSE 'ALREADY_ADDED' END);
END
$function$;

CREATE OR REPLACE FUNCTION public.fn_memory_lock_answer(p_question_version_id uuid, p_selected_option_key text, p_time_taken_ms integer, p_session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_block text;   -- PAY-1 B2b
    v_uid      uuid := auth.uid();
    v_today    date := public.fn_ml_ist_today();
    v_qid      uuid;
    v_lang     text;
    v_item     record;
    v_prev     record;
    v_key      text;
    v_expl     text;
    v_correct  boolean;
    v_answer   uuid;
    v_exam     date;
    v_interval integer;
    v_days     integer;
    v_cap      integer;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_SIGNED_IN');
    END IF;
    -- PAY-1 B3 (147, owner decision 9): Memory Lock is the MEMORY_LOCK feature of the central check
    IF NOT public.fn_access_allowed('FEATURE', 'MEMORY_LOCK') THEN
        RETURN jsonb_build_object('success', false, 'code', 'PRO_REQUIRED');
    END IF;
    IF p_question_version_id IS NULL OR p_session_id IS NULL
       OR (p_selected_option_key IS NOT NULL AND p_selected_option_key NOT IN ('A', 'B', 'C', 'D'))
       OR (p_time_taken_ms IS NOT NULL AND (p_time_taken_ms < 0 OR p_time_taken_ms > 3600000)) THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT');
    END IF;

    SELECT v.question_id, v.language INTO v_qid, v_lang
      FROM public.question_versions v
      JOIN public.questions q ON q.id = v.question_id
     WHERE v.id = p_question_version_id AND v.lifecycle_status = 'PUBLISHED' AND v.is_current AND q.status = 'published';
    IF v_qid IS NULL OR NOT public.fn_qf_version_is_servable(p_question_version_id) THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;
    -- PAY-1 B2b (paths D / F, D2 + E1 = b): never the key of a question in the caller's own open attempt, nor of one
    -- reserved for a PRO mock (whatever the paywall switch)
    v_block := public.fn_answer_blocked(v_uid, v_qid);
    IF v_block IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'code', v_block);
    END IF;
    -- SECURITY-HARDENING (167, owner answers 1 + 2): only a student-visible question (its exam ACTIVE, its topic NOT a
    -- QA fixture) that the caller has ENCOUNTERED (an own practice answer, or in an own SUBMITTED mock attempt —
    -- answered or skipped); otherwise refused with a code, BEFORE the key or the explanation is read (no answer data)
    IF NOT public.fn_question_student_visible(v_qid) THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;
    IF NOT public.fn_question_encountered(v_uid, v_qid) THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_ENCOUNTERED');
    END IF;

    -- serialise this user's answers (shared with topic practice: one rate limit, exact idempotency)
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('practice_answers:' || v_uid::text, 0));

    SELECT * INTO v_item FROM public.user_mistake_vault WHERE user_id = v_uid AND question_id = v_qid FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_IN_MEMORY_LOCK');
    END IF;

    SELECT a.correct_option_key, a.explanation_md INTO v_key, v_expl FROM public.question_answers a WHERE a.question_version_id = p_question_version_id;
    IF v_key IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;

    -- idempotent per (session, version): a retried call returns the stored result and the CURRENT schedule, no 2nd step
    SELECT * INTO v_prev FROM public.practice_answers WHERE user_id = v_uid AND set_id = p_session_id AND question_version_id = p_question_version_id;
    IF FOUND THEN
        RETURN jsonb_build_object('success', true, 'code', 'CHECKED', 'idempotent', true, 'is_correct', v_prev.is_correct,
            'correct_option_key', v_key, 'explanation_md', v_expl,
            'due_on', (v_item.ml_due_at AT TIME ZONE 'Asia/Kolkata')::date, 'interval_days', v_item.ml_interval_days, 'state', v_item.ml_state);
    END IF;
    IF (SELECT count(*) FROM public.practice_answers WHERE user_id = v_uid AND answered_at > pg_catalog.now() - interval '1 minute') >= 30
       OR (SELECT count(*) FROM public.practice_answers WHERE user_id = v_uid AND answered_at > pg_catalog.now() - interval '1 day') >= 1500 THEN
        RETURN jsonb_build_object('success', false, 'code', 'RATE_LIMITED');
    END IF;

    v_correct := p_selected_option_key IS NOT NULL AND p_selected_option_key = v_key;
    INSERT INTO public.practice_answers (user_id, question_id, question_version_id, selected_option_key, is_correct, time_taken_ms, set_id, mode, language)
    VALUES (v_uid, v_qid, p_question_version_id, p_selected_option_key, v_correct, p_time_taken_ms, p_session_id, 'MEMORY_LOCK',
            CASE WHEN v_lang IN ('en', 'hi') THEN v_lang ELSE 'en' END)
    RETURNING id INTO v_answer;

    IF v_correct THEN
        IF v_item.ml_last_advance_on IS DISTINCT FROM v_today THEN            -- one step per IST calendar day
            v_interval := public.fn_ml_next_step(v_item.ml_interval_days);
            SELECT o.exam_date INTO v_exam FROM public.user_onboarding o WHERE o.user_id = v_uid;
            IF v_exam IS NOT NULL AND v_exam >= v_today THEN
                v_cap := GREATEST(1, (v_exam - v_today) / 2);
                v_interval := LEAST(v_interval, v_cap);
            END IF;
            v_days := v_item.ml_consecutive_correct_days + 1;
            UPDATE public.user_mistake_vault
               SET ml_interval_days = v_interval,
                   ml_consecutive_correct_days = v_days,
                   ml_state = CASE WHEN v_days >= 2 AND v_interval >= 7 THEN 'locked' WHEN v_days >= 1 THEN 'review' ELSE 'learning' END,
                   ml_last_result = 'correct', ml_last_reviewed_at = pg_catalog.now(), ml_last_advance_on = v_today,
                   ml_due_at = public.fn_ml_day_start(v_today + v_interval), updated_at = pg_catalog.now()
             WHERE id = v_item.id;
        ELSE
            UPDATE public.user_mistake_vault SET ml_last_result = 'correct', ml_last_reviewed_at = pg_catalog.now(), updated_at = pg_catalog.now() WHERE id = v_item.id;
        END IF;
    ELSE
        -- the canonical mistake writer; the vault trigger applies the wrong step (interval 1, lapses + 1)
        PERFORM public.fn_record_mistake_occurrence(v_uid, v_qid, 'MEMORY_LOCK', v_answer, NULL,
            CASE WHEN p_time_taken_ms IS NULL THEN NULL ELSE p_time_taken_ms / 1000 END, 'UNCLASSIFIED', 50, p_question_version_id, NULL);
    END IF;

    SELECT * INTO v_item FROM public.user_mistake_vault WHERE id = v_item.id;
    RETURN jsonb_build_object('success', true, 'code', 'CHECKED', 'idempotent', false, 'is_correct', v_correct,
        'correct_option_key', v_key, 'explanation_md', v_expl,
        'due_on', (v_item.ml_due_at AT TIME ZONE 'Asia/Kolkata')::date, 'interval_days', v_item.ml_interval_days, 'state', v_item.ml_state);
END
$function$;

-- ------------------------------------------------------------------ 3. practice answer: student-visible
CREATE OR REPLACE FUNCTION public.fn_check_practice_answer(p_question_version_id uuid, p_selected_option_key text, p_time_taken_ms integer, p_set_id uuid, p_mode text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_block text;   -- PAY-1 B2b
    v_uid      uuid := auth.uid();
    v_qid      uuid;
    v_lang     text;
    v_key      text;
    v_expl     text;
    v_prev     public.practice_answers%ROWTYPE;
    v_id       uuid;
    v_correct  boolean;
    v_mistake  jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_SIGNED_IN');
    END IF;
    IF p_question_version_id IS NULL OR p_set_id IS NULL OR p_mode IS NULL OR p_mode NOT IN ('TOPIC', 'DIAGNOSTIC')
       OR (p_selected_option_key IS NOT NULL AND p_selected_option_key NOT IN ('A', 'B', 'C', 'D'))
       OR (p_time_taken_ms IS NOT NULL AND (p_time_taken_ms < 0 OR p_time_taken_ms > 3600000)) THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT');
    END IF;

    SELECT v.question_id, v.language INTO v_qid, v_lang
      FROM public.question_versions v
      JOIN public.questions q ON q.id = v.question_id
     WHERE v.id = p_question_version_id
       AND v.lifecycle_status = 'PUBLISHED'
       AND v.is_current
       AND q.status = 'published';
    IF v_qid IS NULL OR NOT public.fn_qf_version_is_servable(p_question_version_id) THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;
    -- PAY-1 B2b (paths D / F, D2 + E1 = b): never the key of a question in the caller's own open attempt, nor of one
    -- reserved for a PRO mock (whatever the paywall switch)
    v_block := public.fn_answer_blocked(v_uid, v_qid);
    IF v_block IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'code', v_block);
    END IF;
    -- SECURITY-HARDENING (167, owner answer 1): only a student-visible question (its exam ACTIVE, its topic NOT a QA
    -- fixture); refused BEFORE the key or the explanation is read (no answer data)
    IF NOT public.fn_question_student_visible(v_qid) THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;

    -- serialise this user's answers (rate-limit counts and the per-set idempotency check stay exact)
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('practice_answers:' || v_uid::text, 0));

    SELECT * INTO v_prev FROM public.practice_answers
     WHERE user_id = v_uid AND set_id = p_set_id AND question_version_id = p_question_version_id;
    IF NOT FOUND THEN
        IF (SELECT count(*) FROM public.practice_answers WHERE user_id = v_uid AND answered_at > now() - interval '1 minute') >= 30
           OR (SELECT count(*) FROM public.practice_answers WHERE user_id = v_uid AND answered_at > now() - interval '1 day') >= 1500 THEN
            RETURN jsonb_build_object('success', false, 'code', 'RATE_LIMITED');
        END IF;
    END IF;

    SELECT a.correct_option_key, a.explanation_md INTO v_key, v_expl
      FROM public.question_answers a WHERE a.question_version_id = p_question_version_id;
    IF v_key IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;

    IF v_prev.id IS NOT NULL THEN
        -- repeat within the same set: the stored result, no second row (no re-answer farming)
        RETURN jsonb_build_object('success', true, 'code', 'ALREADY_ANSWERED', 'practice_answer_id', v_prev.id,
            'question_id', v_prev.question_id, 'is_correct', v_prev.is_correct, 'selected_option_key', v_prev.selected_option_key,
            'correct_option_key', v_key, 'explanation_md', v_expl);
    END IF;

    v_correct := p_selected_option_key IS NOT NULL AND p_selected_option_key = v_key;
    INSERT INTO public.practice_answers (user_id, question_id, question_version_id, selected_option_key, is_correct, time_taken_ms, set_id, mode, language)
    VALUES (v_uid, v_qid, p_question_version_id, p_selected_option_key, v_correct, p_time_taken_ms, p_set_id, p_mode, v_lang)
    RETURNING id INTO v_id;

    -- a wrong (or skipped) answer goes to the canonical Mistake Vault through its canonical writer, in this same
    -- transaction (vault upsert + occurrence with lineage: source_reference_id = this practice answer)
    IF NOT v_correct THEN
        v_mistake := public.fn_record_mistake_occurrence(
            v_uid, v_qid,
            CASE p_mode WHEN 'DIAGNOSTIC' THEN 'DIAGNOSTIC_ASSESSMENT' ELSE 'CUSTOM_PRACTICE' END,
            v_id,
            (SELECT o.id FROM public.question_options o WHERE o.question_version_id = p_question_version_id AND o.option_key = p_selected_option_key),
            CASE WHEN p_time_taken_ms IS NULL THEN NULL ELSE (p_time_taken_ms / 1000) END,
            'UNCLASSIFIED', 50, p_question_version_id, NULL);
    END IF;

    RETURN jsonb_build_object('success', true, 'code', 'CHECKED', 'practice_answer_id', v_id, 'question_id', v_qid,
        'is_correct', v_correct, 'selected_option_key', p_selected_option_key, 'correct_option_key', v_key, 'explanation_md', v_expl,
        'saved_to_mistakes', coalesce((v_mistake ->> 'success')::boolean, false));
END;
$function$;

-- ------------------------------------------------------------------ 4. landing Hindi count: student-visible
CREATE OR REPLACE FUNCTION public.fn_public_hindi_question_count()
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT count(*)::integer
      FROM public.question_versions qv
      JOIN public.questions q ON q.id = qv.question_id
     WHERE qv.language = 'hi'
       AND qv.lifecycle_status = 'PUBLISHED'
       AND qv.is_current = true
       AND q.status = 'published'
       AND public.fn_question_student_visible(q.id); -- SECURITY-HARDENING (167): active exam, not a QA fixture topic
$$;

-- ------------------------------------------------------------------ 5. mock_sections policy check: active template, not a QA fixture slug
CREATE OR REPLACE FUNCTION public.fn_mock_test_published(p_mock_test_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT EXISTS (SELECT 1 FROM public.mock_tests mt
                     JOIN public.mock_templates t ON t.id = mt.template_id
                    WHERE mt.id = p_mock_test_id AND mt.status = 'published'
                      AND t.is_active = true
                      AND mt.slug NOT LIKE 'qa-fixture-run-%');
$$;

-- ------------------------------------------------------------------ 6. QA fixture access flag (server-side, service role only)
DO $qa_flag$
DECLARE
    v_ids uuid[];
BEGIN
    SELECT array_agg(id ORDER BY id) INTO v_ids FROM auth.users WHERE lower(email) = ANY (ARRAY['qa-student@courage-library.test', 'qa-staff@courage-library.test', 'qa-admin@courage-library.test']);
    UPDATE auth.users
       SET raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('qa_fixture_access', true)
     WHERE id = ANY (v_ids);
    INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value, reason)
    VALUES (NULL, 'migration-167', 'QA_FIXTURE_ACCESS_GRANT', 'auth.users', NULL, NULL,
            jsonb_build_object('flag', 'app_metadata.qa_fixture_access', 'value', true, 'user_ids', to_jsonb(v_ids), 'count', cardinality(v_ids)),
            'SECURITY-HARDENING 167 (owner decision 4): the permanent QA identities may open QA fixture mocks; set by migration only');
END
$qa_flag$;

-- ------------------------------------------------------------------ 7. public reads (taxonomy: QA fixture nodes only — General Topics stay readable)
REVOKE SELECT ON public.questions FROM anon;
REVOKE SELECT ON public.question_sources FROM anon;
REVOKE SELECT ON public.exam_question_mappings FROM anon;

DROP POLICY "Public candidates can view active canonical taxonomy nodes" ON public.canonical_taxonomy_nodes;
CREATE POLICY "Public candidates can view active canonical taxonomy nodes" ON public.canonical_taxonomy_nodes
    FOR SELECT
    USING (is_active = true AND is_qa_fixture = false);

DROP POLICY "Public read topics" ON public.topics;
CREATE POLICY "Public read topics" ON public.topics
    FOR SELECT
    USING (is_active = true AND EXISTS (SELECT 1 FROM public.canonical_taxonomy_nodes n WHERE n.id = topics.id AND n.is_qa_fixture = false));
CREATE POLICY "topics: admin/staff read" ON public.topics
    FOR SELECT TO authenticated
    USING (is_active = true AND public.fn_jwt_is_admin_or_staff());

-- ------------------------------------------------------------------ 8. QA fixture purge (answer 3): delete-guard exemptions + the purge function
-- the 063 definitions, each with ONE anchored insertion in its DELETE branch (same header: DEFINER, public, pg_temp)
CREATE OR REPLACE FUNCTION public.fn_qf_enforce_question_version_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_qf_write BOOLEAN := COALESCE(current_setting('app.qf_lifecycle_write', true), '') = 'on';
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.lifecycle_status <> 'DRAFT' AND NOT v_qf_write THEN
            RAISE EXCEPTION 'QF_LIFECYCLE_VIOLATION: new question versions must start as DRAFT';
        END IF;
        RETURN NEW;
    END IF;

    IF TG_OP = 'DELETE' THEN
        IF OLD.lifecycle_status IN ('IN_REVIEW', 'APPROVED', 'PUBLISHED', 'SUPERSEDED') THEN
            -- SECURITY-HARDENING (167, owner answer 3): the QA-fixture purge exemption — only inside
            -- fn_qa_fixture_purge_questions (app.qa_fixture_purge = 'on') AND only for a row whose question is itself
            -- purgeable (archived, QA exam, QA fixture topic): a forged setting deletes no other row
            IF COALESCE(current_setting('app.qa_fixture_purge', true), '') = 'on'
               AND public.fn_qa_fixture_question_purgeable(OLD.question_id) THEN
                RETURN OLD;
            END IF;
            RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: % version % cannot be deleted', OLD.lifecycle_status, OLD.id;
        END IF;
        RETURN OLD;
    END IF;

    -- UPDATE
    IF NEW.lifecycle_status IS DISTINCT FROM OLD.lifecycle_status AND NOT v_qf_write THEN
        RAISE EXCEPTION 'QF_LIFECYCLE_VIOLATION: lifecycle_status may only change through Question Factory functions';
    END IF;

    IF OLD.lifecycle_status NOT IN ('DRAFT', 'CHANGES_REQUESTED') THEN
        IF NEW.question_id IS DISTINCT FROM OLD.question_id
           OR NEW.version_number IS DISTINCT FROM OLD.version_number
           OR NEW.question_text IS DISTINCT FROM OLD.question_text
           OR NEW.difficulty IS DISTINCT FROM OLD.difficulty
           OR NEW.language IS DISTINCT FROM OLD.language
           OR NEW.options_type IS DISTINCT FROM OLD.options_type
           OR NEW.question_image_url IS DISTINCT FROM OLD.question_image_url
           OR NEW.content_checksum IS DISTINCT FROM OLD.content_checksum THEN
            RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: content of % version % is frozen', OLD.lifecycle_status, OLD.id;
        END IF;
    END IF;

    IF OLD.lifecycle_status IN ('PUBLISHED', 'SUPERSEDED') THEN
        IF NEW.published_at IS DISTINCT FROM OLD.published_at THEN
            RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: % version % is frozen', OLD.lifecycle_status, OLD.id;
        END IF;
        IF NEW.is_current IS DISTINCT FROM OLD.is_current AND NOT v_qf_write THEN
            RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: is_current of % version % changes only via fn_publish_question_version', OLD.lifecycle_status, OLD.id;
        END IF;
        IF NEW.lifecycle_status IS DISTINCT FROM OLD.lifecycle_status
           AND NOT (OLD.lifecycle_status = 'PUBLISHED' AND NEW.lifecycle_status = 'SUPERSEDED') THEN
            RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: % -> % is not allowed', OLD.lifecycle_status, NEW.lifecycle_status;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_qf_enforce_question_child_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_old_state TEXT;
    v_new_state TEXT;
BEGIN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        SELECT lifecycle_status INTO v_old_state FROM public.question_versions WHERE id = OLD.question_version_id;
    END IF;
    IF TG_OP IN ('UPDATE', 'INSERT') THEN
        SELECT lifecycle_status INTO v_new_state FROM public.question_versions WHERE id = NEW.question_version_id;
    END IF;

    IF TG_OP = 'DELETE' THEN
        IF v_old_state IN ('IN_REVIEW', 'APPROVED', 'PUBLISHED', 'SUPERSEDED') THEN
            -- SECURITY-HARDENING (167, owner answer 3): the QA-fixture purge exemption — only inside
            -- fn_qa_fixture_purge_questions (app.qa_fixture_purge = 'on') AND only for a row whose question is itself
            -- purgeable (archived, QA exam, QA fixture topic): a forged setting deletes no other row
            IF COALESCE(current_setting('app.qa_fixture_purge', true), '') = 'on'
               AND public.fn_qa_fixture_question_purgeable((SELECT v.question_id FROM public.question_versions v WHERE v.id = OLD.question_version_id)) THEN
                RETURN OLD;
            END IF;
            RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: % rows of a % version cannot be deleted', TG_TABLE_NAME, v_old_state;
        END IF;
        RETURN OLD;
    END IF;

    IF (v_old_state IS NOT NULL AND v_old_state NOT IN ('DRAFT', 'CHANGES_REQUESTED'))
       OR (v_new_state IS NOT NULL AND v_new_state NOT IN ('DRAFT', 'CHANGES_REQUESTED')) THEN
        RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: % rows of a % version are frozen', TG_TABLE_NAME, COALESCE(v_new_state, v_old_state);
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_qf_enforce_authoring_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_state TEXT;
    v_qf_write BOOLEAN := COALESCE(current_setting('app.qf_lifecycle_write', true), '') = 'on';
    v_fk_nulling_only BOOLEAN;
BEGIN
    SELECT lifecycle_status INTO v_state FROM public.question_versions WHERE id = OLD.version_id;

    IF TG_OP = 'DELETE' THEN
        IF v_state IN ('IN_REVIEW', 'APPROVED', 'PUBLISHED', 'SUPERSEDED') THEN
            -- SECURITY-HARDENING (167, owner answer 3): the QA-fixture purge exemption — only inside
            -- fn_qa_fixture_purge_questions (app.qa_fixture_purge = 'on') AND only for a row whose question is itself
            -- purgeable (archived, QA exam, QA fixture topic): a forged setting deletes no other row
            IF COALESCE(current_setting('app.qa_fixture_purge', true), '') = 'on'
               AND public.fn_qa_fixture_question_purgeable((SELECT v.question_id FROM public.question_versions v WHERE v.id = OLD.version_id)) THEN
                RETURN OLD;
            END IF;
            RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: authoring record of a % version cannot be deleted', v_state;
        END IF;
        RETURN OLD;
    END IF;

    v_fk_nulling_only :=
        NEW.version_id = OLD.version_id
        AND NEW.origin IS NOT DISTINCT FROM OLD.origin
        AND NEW.contract_version IS NOT DISTINCT FROM OLD.contract_version
        AND NEW.context_hash IS NOT DISTINCT FROM OLD.context_hash
        AND NEW.authoring_metadata IS NOT DISTINCT FROM OLD.authoring_metadata
        AND NEW.reviewed_at IS NOT DISTINCT FROM OLD.reviewed_at
        AND NEW.review_notes IS NOT DISTINCT FROM OLD.review_notes
        AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at
        AND (NEW.created_by IS NOT DISTINCT FROM OLD.created_by OR NEW.created_by IS NULL)
        AND (NEW.reviewed_by IS NOT DISTINCT FROM OLD.reviewed_by OR NEW.reviewed_by IS NULL)
        AND (NEW.import_batch_id IS NOT DISTINCT FROM OLD.import_batch_id OR NEW.import_batch_id IS NULL);
    IF v_fk_nulling_only THEN
        RETURN NEW;
    END IF;

    IF v_state IN ('PUBLISHED', 'SUPERSEDED') THEN
        RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: authoring/review record of % version % is frozen', v_state, OLD.version_id;
    END IF;
    IF NOT v_qf_write AND (
        NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
        OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
        OR NEW.review_notes IS DISTINCT FROM OLD.review_notes
    ) THEN
        RAISE EXCEPTION 'QF_LIFECYCLE_VIOLATION: review fields change only through Question Factory functions';
    END IF;
    IF NEW.version_id IS DISTINCT FROM OLD.version_id
       OR NEW.origin IS DISTINCT FROM OLD.origin
       OR NEW.contract_version IS DISTINCT FROM OLD.contract_version
       OR NEW.context_hash IS DISTINCT FROM OLD.context_hash
       OR NEW.import_batch_id IS DISTINCT FROM OLD.import_batch_id
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: provenance of version % is immutable', OLD.version_id;
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.fn_qa_fixture_purge_questions(p_question_ids uuid[], p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_ids       uuid[];
    v_vids      uuid[];
    v_bad       integer;
    v_ref       record;
    v_hit       boolean;
    v_options   integer;
    v_answers   integer;
    v_authoring integer;
    v_sources   integer;
    v_versions  integer;
    v_questions integer;
BEGIN
    IF p_question_ids IS NULL OR cardinality(p_question_ids) = 0 OR cardinality(p_question_ids) > 500
       OR array_position(p_question_ids, NULL) IS NOT NULL THEN
        RAISE EXCEPTION 'QA_FIXTURE_PURGE_REFUSED: 1 to 500 question ids, none NULL';
    END IF;
    IF p_reason IS NULL OR length(btrim(p_reason)) < 3 OR length(p_reason) > 500 THEN
        RAISE EXCEPTION 'QA_FIXTURE_PURGE_REFUSED: a reason (3 to 500 characters) is required';
    END IF;
    SELECT array_agg(DISTINCT u.x ORDER BY u.x) INTO v_ids FROM unnest(p_question_ids) AS u(x);

    -- lock the questions, then EVERY id must be an archived question of the QA exam on a QA fixture topic
    PERFORM 1 FROM public.questions q WHERE q.id = ANY (v_ids) ORDER BY q.id FOR UPDATE;
    SELECT count(*) INTO v_bad FROM unnest(v_ids) AS u(x) WHERE NOT public.fn_qa_fixture_question_purgeable(u.x);
    IF v_bad > 0 THEN
        RAISE EXCEPTION 'QA_FIXTURE_PURGE_REFUSED: % of % question(s) are not archived QA fixture questions (QA exam qa-syllabus-test, QA fixture topic)', v_bad, cardinality(v_ids);
    END IF;
    SELECT coalesce(array_agg(v.id ORDER BY v.id), '{}'::uuid[]) INTO v_vids FROM public.question_versions v WHERE v.question_id = ANY (v_ids);

    -- nothing outside the purged set may reference them: EVERY foreign key to questions.id / question_versions.id
    -- (catalog-driven, so a table added later is covered too), except the 5 owned child keys deleted below
    FOR v_ref IN
        SELECT c.conrelid::regclass::text AS tbl, a.attname::text AS col, (c.confrelid = 'public.questions'::regclass) AS to_question
          FROM pg_catalog.pg_constraint c
          JOIN pg_catalog.pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
          JOIN pg_catalog.pg_attribute ra ON ra.attrelid = c.confrelid AND ra.attnum = c.confkey[array_position(c.conkey, a.attnum)]
         WHERE c.contype = 'f'
           AND c.confrelid IN ('public.questions'::regclass, 'public.question_versions'::regclass)
           AND ra.attname = 'id'
         ORDER BY 1, 2
    LOOP
        CONTINUE WHEN (v_ref.tbl || '.' || v_ref.col) IN ('public.question_options.question_version_id', 'public.question_answers.question_version_id',
                                                         'public.question_version_authoring.version_id', 'public.question_sources.question_id',
                                                         'public.question_versions.question_id');
        EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE %I = ANY ($1))', v_ref.tbl, v_ref.col)
           INTO v_hit USING CASE WHEN v_ref.to_question THEN v_ids ELSE v_vids END;
        IF v_hit THEN
            RAISE EXCEPTION 'QA_FIXTURE_PURGE_REFUSED: %.% still references a question to purge (delete that row first)', v_ref.tbl, v_ref.col;
        END IF;
    END LOOP;
    -- quiz_battle_rooms.question_ids is an array (no foreign key)
    IF EXISTS (SELECT 1 FROM public.quiz_battle_rooms r WHERE r.question_ids && v_ids) THEN
        RAISE EXCEPTION 'QA_FIXTURE_PURGE_REFUSED: a battle room still lists a question to purge';
    END IF;

    -- the delete guards (063 + 167) let these deletes through only while this is 'on' AND for purgeable questions
    PERFORM pg_catalog.set_config('app.qa_fixture_purge', 'on', true);
    DELETE FROM public.question_options o WHERE o.question_version_id = ANY (v_vids);
    GET DIAGNOSTICS v_options = ROW_COUNT;
    DELETE FROM public.question_answers a WHERE a.question_version_id = ANY (v_vids);
    GET DIAGNOSTICS v_answers = ROW_COUNT;
    DELETE FROM public.question_version_authoring w WHERE w.version_id = ANY (v_vids);
    GET DIAGNOSTICS v_authoring = ROW_COUNT;
    DELETE FROM public.question_sources s WHERE s.question_id = ANY (v_ids);
    GET DIAGNOSTICS v_sources = ROW_COUNT;
    DELETE FROM public.question_versions v WHERE v.id = ANY (v_vids);
    GET DIAGNOSTICS v_versions = ROW_COUNT;
    DELETE FROM public.questions q WHERE q.id = ANY (v_ids) AND q.status = 'archived';
    GET DIAGNOSTICS v_questions = ROW_COUNT;
    PERFORM pg_catalog.set_config('app.qa_fixture_purge', 'off', true);
    IF v_questions <> cardinality(v_ids) THEN
        RAISE EXCEPTION 'QA_FIXTURE_PURGE_REFUSED: % of % question(s) deleted', v_questions, cardinality(v_ids);
    END IF;

    INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value, reason)
    VALUES (NULL, 'fn_qa_fixture_purge_questions', 'QA_FIXTURE_PURGE', 'questions', NULL,
            jsonb_build_object('question_ids', to_jsonb(v_ids), 'version_ids', to_jsonb(v_vids)),
            jsonb_build_object('questions', v_questions, 'versions', v_versions, 'options', v_options, 'answers', v_answers,
                               'authoring', v_authoring, 'sources', v_sources),
            p_reason);
    RETURN jsonb_build_object('success', true, 'purged', v_questions, 'versions', v_versions, 'options', v_options,
                              'answers', v_answers, 'authoring', v_authoring, 'sources', v_sources);
END
$function$;
REVOKE ALL ON FUNCTION public.fn_qa_fixture_purge_questions(uuid[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_qa_fixture_purge_questions(uuid[], text) TO service_role;
COMMENT ON FUNCTION public.fn_qa_fixture_purge_questions(uuid[], text) IS 'SECURITY-HARDENING 167 (owner answer 3): deletes ARCHIVED QA fixture questions (QA exam qa-syllabus-test, is_qa_fixture topic) that nothing references; one QA_FIXTURE_PURGE audit row. service_role only.';

DO $proof$
DECLARE
    f text;
BEGIN
    -- A. the flag: column, check, guard trigger; exactly the 166 node flagged
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'canonical_taxonomy_nodes'
                    AND column_name = 'is_qa_fixture' AND data_type = 'boolean' AND is_nullable = 'NO' AND column_default = 'false')
       OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.canonical_taxonomy_nodes'::regclass AND conname = 'canonical_taxonomy_nodes_qa_fixture_internal_check' AND contype = 'c')
       OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.canonical_taxonomy_nodes'::regclass AND tgname = 'trg_guard_taxonomy_qa_fixture_flag' AND tgenabled = 'O')
       OR (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_guard_taxonomy_qa_fixture_flag()'::regprocedure)
       OR (SELECT count(*) FROM public.canonical_taxonomy_nodes WHERE is_qa_fixture) <> 1
       OR NOT EXISTS (SELECT 1 FROM public.canonical_taxonomy_nodes WHERE is_qa_fixture AND slug = 'qa-fixture-run-permanent-bank') THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_PROOF: the QA fixture flag (column / check / guard / the 166 node) is not as specified';
    END IF;
    -- 0. the helpers: INVOKER, search_path '', service_role only
    FOREACH f IN ARRAY ARRAY['public.fn_question_student_visible(uuid)', 'public.fn_question_encountered(uuid,uuid)', 'public.fn_memory_lock_servable_ids(uuid,uuid[])', 'public.fn_qa_fixture_question_purgeable(uuid)'] LOOP
        IF (SELECT prosecdef FROM pg_proc WHERE oid = f::regprocedure)
           OR (SELECT proconfig FROM pg_proc WHERE oid = f::regprocedure) IS DISTINCT FROM ARRAY['search_path=""']
           OR has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
           OR NOT has_function_privilege('service_role', f, 'EXECUTE') THEN
            RAISE EXCEPTION 'SEC_HARDEN_167_PROOF: % — INVOKER / search_path / service_role-only not as specified', f;
        END IF;
    END LOOP;
    -- 1–5. the replaced functions: still DEFINER, same search_path, same client grants, never PUBLIC; the new predicate in place
    FOREACH f IN ARRAY ARRAY['public.fn_find_or_create_battle_room(uuid,boolean,text)', 'public.fn_memory_lock_add(uuid)', 'public.fn_memory_lock_answer(uuid,text,integer,uuid)', 'public.fn_check_practice_answer(uuid,text,integer,uuid,text)', 'public.fn_public_hindi_question_count()', 'public.fn_mock_test_published(uuid)'] LOOP
        IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = f::regprocedure)
           OR NOT has_function_privilege('authenticated', f, 'EXECUTE')
           OR has_function_privilege('anon', f, 'EXECUTE') IS DISTINCT FROM (f IN ('public.fn_public_hindi_question_count()', 'public.fn_mock_test_published(uuid)'))
           OR EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a WHERE p.oid = f::regprocedure AND a.grantee = 0) THEN
            RAISE EXCEPTION 'SEC_HARDEN_167_PROOF: % changed class or grants', f;
        END IF;
    END LOOP;
    IF (SELECT proconfig FROM pg_proc WHERE oid = 'public.fn_find_or_create_battle_room(uuid,boolean,text)'::regprocedure) IS DISTINCT FROM ARRAY['search_path=public, pg_temp']
       OR (SELECT proconfig FROM pg_proc WHERE oid = 'public.fn_memory_lock_add(uuid)'::regprocedure) IS DISTINCT FROM ARRAY['search_path=""']
       OR (SELECT proconfig FROM pg_proc WHERE oid = 'public.fn_mock_test_published(uuid)'::regprocedure) IS DISTINCT FROM ARRAY['search_path=""'] THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_PROOF: a search_path changed';
    END IF;
    IF md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_find_or_create_battle_room(uuid,boolean,text)'::regprocedure)) <> '8319c3ad5c67eeb3384510f9f3face35'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_memory_lock_add(uuid)'::regprocedure)) <> 'bc6cc0be0ac5fc7c4d6e5291c6ae133b'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_memory_lock_answer(uuid,text,integer,uuid)'::regprocedure)) <> '807d21af863c72c567504d3ac14fc202'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_check_practice_answer(uuid,text,integer,uuid,text)'::regprocedure)) <> '830a3dde8747446bd2ba6c2bde4bb8af'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_public_hindi_question_count()'::regprocedure)) <> '2df370f98ecf5bab18bd4bfcfbbae23c'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_mock_test_published(uuid)'::regprocedure)) <> '24d5fc3fc9b15c842402c63bfcd27002' THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_PROOF: a replaced function is not the 167 definition';
    END IF;
    -- 6. the flag on exactly the 3 QA identities, one audit row in this transaction
    IF (SELECT count(*) FROM auth.users WHERE raw_app_meta_data -> 'qa_fixture_access' = 'true'::jsonb) <> 3
       OR EXISTS (SELECT 1 FROM auth.users WHERE raw_app_meta_data ? 'qa_fixture_access' AND NOT (lower(email) = ANY (ARRAY['qa-student@courage-library.test', 'qa-staff@courage-library.test', 'qa-admin@courage-library.test'])))
       OR (SELECT count(*) FROM public.admin_audit_logs WHERE action_type = 'QA_FIXTURE_ACCESS_GRANT' AND created_at = now()) <> 1 THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_PROOF: the QA fixture access flag is not on exactly the 3 QA identities (with one audit row)';
    END IF;
    -- 7. anon: no SELECT (table or column) on the three tables; authenticated keeps questions; the policies hide QA fixture nodes
    IF has_any_column_privilege('anon', 'public.questions', 'SELECT')
       OR has_any_column_privilege('anon', 'public.question_sources', 'SELECT')
       OR has_any_column_privilege('anon', 'public.exam_question_mappings', 'SELECT')
       OR NOT has_table_privilege('authenticated', 'public.questions', 'SELECT') THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_PROOF: the anon revoke is not as specified';
    END IF;
    IF (SELECT qual FROM pg_policies WHERE schemaname = 'public' AND tablename = 'canonical_taxonomy_nodes' AND policyname = 'Public candidates can view active canonical taxonomy nodes') IS DISTINCT FROM '((is_active = true) AND (is_qa_fixture = false))'
       OR position('is_qa_fixture = false' IN (SELECT qual FROM pg_policies WHERE schemaname = 'public' AND tablename = 'topics' AND policyname = 'Public read topics')) = 0
       OR (SELECT roles::text FROM pg_policies WHERE schemaname = 'public' AND tablename = 'topics' AND policyname = 'topics: admin/staff read') IS DISTINCT FROM '{authenticated}' THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_PROOF: the taxonomy read policies are not as specified';
    END IF;
    -- the permanent QA fixture bank topic (166) is a QA fixture: none of its questions is student-visible
    IF EXISTS (SELECT 1 FROM public.questions q JOIN public.canonical_taxonomy_nodes n ON n.id = q.canonical_topic_id
                WHERE n.slug = 'qa-fixture-run-permanent-bank' AND public.fn_question_student_visible(q.id)) THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_PROOF: a QA fixture bank question is student-visible';
    END IF;
    -- 8. the purge function: DEFINER, search_path '', service_role only; the 3 trigger functions keep class, search_path and
    --    (no) client grants, md5(prosrc) = the 167 definitions
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_qa_fixture_purge_questions(uuid[],text)'::regprocedure)
       OR (SELECT proconfig FROM pg_proc WHERE oid = 'public.fn_qa_fixture_purge_questions(uuid[],text)'::regprocedure) IS DISTINCT FROM ARRAY['search_path=""']
       OR has_function_privilege('anon', 'public.fn_qa_fixture_purge_questions(uuid[],text)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_qa_fixture_purge_questions(uuid[],text)', 'EXECUTE')
       OR EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a WHERE p.oid = 'public.fn_qa_fixture_purge_questions(uuid[],text)'::regprocedure AND a.grantee = 0)
       OR NOT has_function_privilege('service_role', 'public.fn_qa_fixture_purge_questions(uuid[],text)', 'EXECUTE') THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_PROOF: fn_qa_fixture_purge_questions is not DEFINER / search_path "" / service_role only';
    END IF;
    FOREACH f IN ARRAY ARRAY['public.fn_qf_enforce_question_version_integrity()', 'public.fn_qf_enforce_question_child_integrity()', 'public.fn_qf_enforce_authoring_integrity()'] LOOP
        IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = f::regprocedure)
           OR (SELECT proconfig FROM pg_proc WHERE oid = f::regprocedure) IS DISTINCT FROM ARRAY['search_path=public, pg_temp']
           OR has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
            RAISE EXCEPTION 'SEC_HARDEN_167_PROOF: % changed class, search_path or grants', f;
        END IF;
    END LOOP;
    IF md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_qf_enforce_question_version_integrity()'::regprocedure)) <> '45358349447e1da7f1f7db2d4034ba3f'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_qf_enforce_question_child_integrity()'::regprocedure)) <> '39a9a4434009c504236fae639e3df81a'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_qf_enforce_authoring_integrity()'::regprocedure)) <> '36f3bf5822026dad81c61f41aee3026e' THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_PROOF: a delete-guard trigger function is not the 167 definition';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_qf_question_version_integrity' AND tgenabled = 'O')
       OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_qf_question_options_integrity' AND tgenabled = 'O')
       OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_qf_question_answers_integrity' AND tgenabled = 'O')
       OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_qf_question_version_authoring_integrity' AND tgenabled = 'O') THEN
        RAISE EXCEPTION 'SEC_HARDEN_167_PROOF: a delete-guard trigger is missing or disabled';
    END IF;
END
$proof$;
