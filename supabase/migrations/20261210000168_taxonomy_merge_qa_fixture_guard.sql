-- =====================================================================================================================
-- 168 TAXONOMY-MERGE-QA-FIXTURE-GUARD (owner decision 2026-12-10). 167 added canonical_taxonomy_nodes.is_qa_fixture
-- (guarded; true only for 166's permanent bank topic qa-fixture-run-permanent-bank) and hides a QA fixture topic and its
-- questions from students. fn_taxonomy_merge_nodes (165, SECURITY INVOKER, called as service_role by the admin taxonomy
-- page) re-points every reference of the source to the target. A merge INTO a QA fixture would move real questions onto
-- the hidden node (hiding them from students); a merge OUT OF one would move fixture questions onto a real node.
--   1. fn_taxonomy_merge_nodes = the 165 definition (md5 pinned below) + ONE anchored insertion as the very first
--      statements of the body, before the actor / reason checks, the fail-closed FK loop, the row locks and every write:
--        source side  the source, a node ABOVE it (a subtopic / concept inside a QA fixture topic) or a node in its
--                     SUBTREE (the children move to the target) is_qa_fixture → RAISE
--        target side  the target or a node ABOVE it is_qa_fixture → RAISE
--      'TAXONOMY_MERGE_QA_FIXTURE: merge refused: …' (ERRCODE P0001); nothing is locked or written. The target's own
--      subtree is not checked: the target keeps its children, and a merge into the SUBJECT that holds a QA fixture topic
--      moves nothing onto the fixture.
--   2. fn_taxonomy_move_node is NOT changed (owner decision covers merges only; a move re-parents a node and re-points no
--      question). Follow-up TAXONOMY-MOVE-QA-FIXTURE in docs/ops/BACKLOG.md.
-- Unchanged: the signature, SECURITY INVOKER, SET search_path TO 'public', 'pg_temp', the EXECUTE grants (service_role
-- only; CREATE OR REPLACE keeps the ACL) and everything after the insertion (byte-exact; TAXONOMY-MERGE-QA-FIXTURE-GUARD
-- T-2 removes the insertion and must get the 165 text back). The app maps a P0001 to a generic error (no change needed).
-- SECURITY DEFINER: none added or changed (scripts/secdef/allowlist.json untouched). Types: no signature change.
-- md5 of the merge (computed offline from the migration text, as 165 did; pg_get_functiondef / prosrc):
--   before (165) f448b047cb58b0073324109115cb3a93 / ba71c2b5a26960ea5ed876f5956e85d8
--   after  (168) a04d167e945a44ac40686d92dfeef2b9 / 8b3364a1ec48915918b8542925b8d97c
-- Rollback: docs/database/rollback/168_rollback.sql (the 165 definition byte-exactly). Rolling back 167 (it drops the
-- column) leaves this merge failing at run time (42703 is_qa_fixture) — roll back 168 first. No BEGIN / COMMIT (the
-- runner owns the transaction). Gates: TAXONOMY-MERGE-QA-FIXTURE-GUARD (offline),
-- TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE (scripts/live/test_taxonomy_merge_qa_fixture_guard_live.cjs, --pre before the
-- apply); TAXONOMY-MERGE-FK-CLASSIFIED-LIVE TMF-1 and SINGLE-SOURCE-LIVE S-1b accept the 168 definition (PINNED-GATES-1).
-- =====================================================================================================================

DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261210000167_security_hardening.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'MERGE_QA_FIXTURE_168_PREFLIGHT: 167 is not applied';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'canonical_taxonomy_nodes' AND column_name = 'is_qa_fixture') THEN
        RAISE EXCEPTION 'MERGE_QA_FIXTURE_168_PREFLIGHT: canonical_taxonomy_nodes.is_qa_fixture (167) is missing';
    END IF;
    IF position('TAXONOMY_MERGE_QA_FIXTURE:' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)'::regprocedure)) > 0 THEN
        RAISE EXCEPTION 'MERGE_QA_FIXTURE_168_PREFLIGHT: 168 is already applied';
    END IF;
    IF md5(pg_get_functiondef('public.fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)'::regprocedure)) <> 'f448b047cb58b0073324109115cb3a93'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)'::regprocedure)) <> 'ba71c2b5a26960ea5ed876f5956e85d8' THEN
        RAISE EXCEPTION 'MERGE_QA_FIXTURE_168_PREFLIGHT: fn_taxonomy_merge_nodes is not the definition 168 was written against (165)';
    END IF;
    IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)'::regprocedure) THEN
        RAISE EXCEPTION 'MERGE_QA_FIXTURE_168_PREFLIGHT: fn_taxonomy_merge_nodes is not SECURITY INVOKER';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ the merge: QA fixture refusal first, then the 165 body
CREATE OR REPLACE FUNCTION public.fn_taxonomy_merge_nodes(p_source_id uuid, p_target_id uuid, p_actor_id uuid, p_actor_email text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_src      public.canonical_taxonomy_nodes%ROWTYPE;
    v_tgt      public.canonical_taxonomy_nodes%ROWTYPE;
    v_ref      record;
    v_n        bigint;
    v_counts   jsonb := '{}'::jsonb;
    v_children integer;
    v_moved_aliases integer;
    v_dropped_aliases integer;
    v_added    jsonb := '[]'::jsonb;
    v_value    text;
    v_lang     text;
    v_target_names text[];
    v_drafts   jsonb := '[]'::jsonb;
    v_ver      record;
    v_src_outline public.taxonomy_node_outlines%ROWTYPE;
    v_tgt_outline public.taxonomy_node_outlines%ROWTYPE;
    v_outline  text;
    -- TAXONOMY-MERGE-FK-CLASSIFIED (165): EVERY public column with a foreign key to canonical_taxonomy_nodes is listed
    -- here, UPDATE (re-pointed to the target in step 5) or SKIP (left as it is; the reason on its line). A column in
    -- neither list blocks the merge before anything is locked or written (fail closed). Key: <table>.<first FK column>.
    v_fk_update CONSTANT text[] := ARRAY[
        'batch_curriculum_assignments.topic_id',
        'current_affairs_taxonomy_mappings.taxonomy_node_id',
        'daily_study_recommendations.topic_id',
        'descriptive_questions.subject_id',
        'descriptive_questions.topic_id',
        'discussion_threads.topic_id',
        'exam_node_notes.node_id',
        'exam_syllabus_canonical_mappings.canonical_node_id', -- DRAFT versions only (step 5); PUBLISHED: re-pointed DRAFT copies (step 0)
        'flashcard_decks.subject_id',
        'flashcard_decks.topic_id',
        'learning_activity_events.topic_id',
        'learning_documents.node_id',
        'learning_units.subtopic_id',
        'learning_units.topic_id',
        'mock_sections.subject_id',
        'pattern_sections.subject_id',
        'question_import_batches.target_topic_id',
        'questions.canonical_topic_id',
        'questions.subtopic_id',
        'quiz_battle_rooms.topic_id',
        'search_indexes.subject_id',
        'search_indexes.topic_id',
        'spaced_repetition_schedules.topic_id',
        'study_plan_items.topic_id',
        'syllabus_intake_items.decision_node_id',
        'syllabus_intake_items.matched_node_id',
        'syllabus_intake_sessions.subject_node_id',
        'syllabus_map_items.decision_node_id',
        'syllabus_map_items.matched_node_id',
        'syllabus_map_items.parent_node_id',
        'syllabus_map_sessions.subject_node_id',
        'topic_relationships.from_topic_id',
        'topic_relationships.to_topic_id',
        'user_lesson_progress.node_id',
        'user_mastery_history.canonical_topic_id',
        'user_mistake_drills.topic_id',
        'user_mistake_vault.subject_id',
        'user_mistake_vault.topic_id',
        'user_topic_mastery.canonical_topic_id'
    ];
    v_fk_skip CONSTANT text[] := ARRAY[
        'canonical_taxonomy_nodes.parent_id',                 -- the tree itself: the children move under the target in step 2
        'canonical_taxonomy_nodes.root_subject_id',           -- the tree itself: derived by the tree triggers (a merge stays within one subject)
        'canonical_taxonomy_nodes.legacy_subject_id',         -- the tree itself: the legacy identity link of a node (history)
        'canonical_taxonomy_nodes.legacy_topic_id',           -- the tree itself: the legacy identity link of a node (history)
        'canonical_taxonomy_nodes.legacy_subtopic_id',        -- the tree itself: the legacy identity link of a node (history)
        'topics.subject_id',                                  -- the legacy projection: kept in step with the tree by its own triggers
        'subtopics.topic_id',                                 -- the legacy projection: kept in step with the tree by its own triggers
        'taxonomy_node_aliases.node_id',                      -- steps 3 and 4: dropped, moved or added above
        'taxonomy_node_outlines.node_id',                     -- SINGLE-SOURCE (153): the master outline block above (audited)
        'question_subtopic_suggestions.subtopic_id',          -- 164: no UPDATE for service_role (fn_question_subtopic_apply is the only writer); a pending suggestion keeps the merged, inactive source and is refused at approval
        'question_subtopic_suggestions.applied_subtopic_id'   -- 164: review history (the subtopic a reviewer applied), never rewritten
    ];
BEGIN
    -- TAXONOMY-MERGE-QA-FIXTURE-GUARD (168, owner decision 2026-12-10): no merge into or out of a QA fixture. Checked
    -- FIRST, before any other check, lock or write (nothing is written; P0001). Source side: the source, a node above it
    -- (a subtopic / concept of a QA fixture topic) or a node in its subtree (its children move to the target). Target
    -- side: the target or a node above it.
    IF EXISTS (WITH RECURSIVE up AS (
                   SELECT n.id, n.parent_id FROM public.canonical_taxonomy_nodes n WHERE n.id = p_source_id
                   UNION
                   SELECT a.id, a.parent_id FROM public.canonical_taxonomy_nodes a JOIN up ON a.id = up.parent_id)
               SELECT 1 FROM public.canonical_taxonomy_nodes f
                WHERE f.is_qa_fixture
                  AND (f.id IN (SELECT up.id FROM up) OR f.id = ANY (public.fn_taxonomy_subtree_ids(p_source_id)))) THEN
        RAISE EXCEPTION 'TAXONOMY_MERGE_QA_FIXTURE: merge refused: the source node is, lies inside or contains a QA fixture topic; merges into or out of a QA fixture are not allowed'
            USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (WITH RECURSIVE up AS (
                   SELECT n.id, n.parent_id FROM public.canonical_taxonomy_nodes n WHERE n.id = p_target_id
                   UNION
                   SELECT a.id, a.parent_id FROM public.canonical_taxonomy_nodes a JOIN up ON a.id = up.parent_id)
               SELECT 1 FROM public.canonical_taxonomy_nodes f
                WHERE f.is_qa_fixture
                  AND f.id IN (SELECT up.id FROM up)) THEN
        RAISE EXCEPTION 'TAXONOMY_MERGE_QA_FIXTURE: merge refused: the target node is or lies inside a QA fixture topic; merges into or out of a QA fixture are not allowed'
            USING ERRCODE = 'P0001';
    END IF;
    IF p_actor_email IS NULL OR btrim(p_actor_email) = '' THEN RAISE EXCEPTION 'TAXONOMY_RULE: an actor is required'; END IF;
    IF p_reason IS NULL OR char_length(btrim(p_reason)) < 5 THEN
        RAISE EXCEPTION 'TAXONOMY_RULE: a merge needs a reason (at least 5 characters)';
    END IF;
    IF p_source_id IS NULL OR p_target_id IS NULL OR p_source_id = p_target_id THEN
        RAISE EXCEPTION 'TAXONOMY_RULE: choose two different nodes';
    END IF;
    -- TAXONOMY-MERGE-FK-CLASSIFIED (165): fail closed BEFORE anything is locked or written: every foreign key into the
    -- tree (public schema; the frozen archive in schema retired keeps pointing at the deactivated source) is classified
    FOR v_ref IN
        SELECT cl.relname::text || '.' || a.attname::text AS fk_key
          FROM pg_constraint c
          JOIN pg_class cl ON cl.oid = c.conrelid
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
         WHERE c.contype = 'f' AND c.confrelid = 'public.canonical_taxonomy_nodes'::regclass
           AND cl.relnamespace = 'public'::regnamespace
         ORDER BY 1
    LOOP
        IF NOT (v_ref.fk_key = ANY (v_fk_update) OR v_ref.fk_key = ANY (v_fk_skip)) THEN
            RAISE EXCEPTION 'TAXONOMY_RULE: merge blocked: % references taxonomy nodes but is not classified UPDATE/SKIP in fn_taxonomy_merge_nodes', v_ref.fk_key;
        END IF;
    END LOOP;
    PERFORM 1 FROM public.canonical_taxonomy_nodes WHERE id IN (p_source_id, p_target_id) ORDER BY id FOR UPDATE;
    SELECT * INTO v_src FROM public.canonical_taxonomy_nodes WHERE id = p_source_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'TAXONOMY_RULE: source node % does not exist', p_source_id; END IF;
    SELECT * INTO v_tgt FROM public.canonical_taxonomy_nodes WHERE id = p_target_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'TAXONOMY_RULE: target node % does not exist', p_target_id; END IF;
    IF v_src.node_type <> v_tgt.node_type THEN
        RAISE EXCEPTION 'TAXONOMY_RULE: only nodes of the same level can merge (% → %)', v_src.node_type, v_tgt.node_type;
    END IF;
    IF NOT v_src.is_active OR NOT v_tgt.is_active THEN
        RAISE EXCEPTION 'TAXONOMY_RULE: both nodes must be active';
    END IF;
    IF v_src.node_type <> 'SUBJECT' AND v_src.root_subject_id IS DISTINCT FROM v_tgt.root_subject_id THEN
        RAISE EXCEPTION 'TAXONOMY_RULE: merge within one subject only (move the node first)';
    END IF;
    IF p_target_id = ANY (public.fn_taxonomy_subtree_ids(p_source_id)) THEN
        RAISE EXCEPTION 'TAXONOMY_RULE: the target lies inside the source';
    END IF;
    SELECT string_agg(c.slug, ', ' ORDER BY c.slug) INTO v_value
      FROM public.canonical_taxonomy_nodes c
     WHERE c.parent_id = p_source_id
       AND EXISTS (SELECT 1 FROM public.canonical_taxonomy_nodes t WHERE t.parent_id = p_target_id AND t.slug = c.slug);
    IF v_value IS NOT NULL THEN
        RAISE EXCEPTION 'TAXONOMY_RULE: both nodes have children with the slug(s) %; merge those children first', v_value;
    END IF;
    -- CA-2: the children move under the target, so a SUBTOPIC / CONCEPT below the source that a syllabus maps would
    -- change its topic roll-up silently
    SELECT count(*) INTO v_n FROM public.exam_syllabus_canonical_mappings
     WHERE canonical_node_id = ANY (public.fn_taxonomy_subtree_ids(p_source_id)) AND canonical_node_id <> p_source_id
       AND canonical_node_type <> 'TOPIC';
    IF v_n > 0 THEN
        RAISE EXCEPTION 'TAXONOMY_RULE: merge blocked: % syllabus mappings point below the source at subtopic / concept level; re-map them first', v_n;
    END IF;

    -- SINGLE-SOURCE (153, owner 2026-12-03): the ONE master outline (taxonomy_node_outlines) of the two nodes, handled
    -- BEFORE the source is retired (fn_taxonomy_outline_set needs an active node) and never by the generic re-point in
    -- step 5. Two different outlines → refused (P0001); only the source has one → moved to the target (audited
    -- TAXONOMY_OUTLINE_SET, the row's own source kept); the same lines on both → the target keeps them. In both cases the
    -- source's row is then cleared (audited TAXONOMY_OUTLINE_CLEAR).
    SELECT * INTO v_src_outline FROM public.taxonomy_node_outlines WHERE node_id = p_source_id FOR UPDATE;
    SELECT * INTO v_tgt_outline FROM public.taxonomy_node_outlines WHERE node_id = p_target_id FOR UPDATE;
    IF v_src_outline.node_id IS NOT NULL THEN
        IF v_tgt_outline.node_id IS NOT NULL AND v_tgt_outline.items IS DISTINCT FROM v_src_outline.items THEN
            RAISE EXCEPTION 'TAXONOMY_RULE: merge blocked: "%" (%) and "%" (%) have different master outlines. Make them the same first: set the outline you want on both nodes in the master tree, or clear the outline of "%" (the source), then retry the merge.',
                v_src.name, v_src.hierarchy_path, v_tgt.name, v_tgt.hierarchy_path, v_src.name
                USING ERRCODE = 'P0001';
        END IF;
        IF v_tgt_outline.node_id IS NULL THEN
            PERFORM public.fn_taxonomy_outline_set(p_target_id, v_src_outline.items, v_src_outline.source, p_actor_id, p_actor_email);
            v_outline := 'MOVED';
        ELSE
            v_outline := 'SAME_KEPT';
        END IF;
        PERFORM public.fn_taxonomy_outline_set(p_source_id, NULL, v_src_outline.source, p_actor_id, p_actor_email);
    END IF;

    -- 0. syllabi (CA-2): every PUBLISHED version that maps the source gets a re-pointed DRAFT copy (the owner checks and
    --    publishes it); DRAFT rows are re-pointed in step 5; ARCHIVED rows keep their history.
    FOR v_ver IN
        SELECT DISTINCT v.id, v.version_number, v.exam_id FROM public.exam_syllabus_canonical_mappings mp
          JOIN public.exam_syllabus_nodes n ON n.id = mp.syllabus_node_id
          JOIN public.exam_syllabus_versions v ON v.id = n.syllabus_version_id
         WHERE mp.canonical_node_id = p_source_id AND v.status = 'PUBLISHED'
         ORDER BY v.exam_id, v.version_number
    LOOP
        v_drafts := v_drafts || jsonb_build_array(jsonb_build_object(
            'from_version_id', v_ver.id, 'draft_version_id', public.fn_syllabus__repointed_draft(v_ver.id, p_source_id, p_target_id, p_actor_id)));
    END LOOP;

    -- 1. retire the source (frees its name in the scope)
    UPDATE public.canonical_taxonomy_nodes
       SET is_active = false,
           metadata = coalesce(metadata, '{}'::jsonb)
                      || jsonb_build_object('merged_into', p_target_id, 'merged_at', now())
     WHERE id = p_source_id;

    -- 2. children move under the target (each row re-checked by the tree triggers)
    UPDATE public.canonical_taxonomy_nodes SET parent_id = p_target_id WHERE parent_id = p_source_id;
    GET DIAGNOSTICS v_children = ROW_COUNT;

    -- 3. aliases: drop the ones the target already has (or that equal its names), move the rest
    v_target_names := ARRAY[public.fn_taxonomy_normalize(v_tgt.name), public.fn_taxonomy_normalize(v_tgt.name_hi)];
    DELETE FROM public.taxonomy_node_aliases a
     WHERE a.node_id = p_source_id
       AND (a.normalized_alias = ANY (v_target_names)
            OR EXISTS (SELECT 1 FROM public.taxonomy_node_aliases b
                        WHERE b.node_id = p_target_id AND b.normalized_alias = a.normalized_alias));
    GET DIAGNOSTICS v_dropped_aliases = ROW_COUNT;
    UPDATE public.taxonomy_node_aliases SET node_id = p_target_id WHERE node_id = p_source_id;
    GET DIAGNOSTICS v_moved_aliases = ROW_COUNT;

    -- 4. the source names become aliases of the target
    FOREACH v_lang IN ARRAY ARRAY['en', 'hi'] LOOP
        v_value := CASE v_lang WHEN 'en' THEN v_src.name ELSE v_src.name_hi END;
        CONTINUE WHEN v_value IS NULL;
        CONTINUE WHEN public.fn_taxonomy_normalize(v_value) = ANY (v_target_names);
        CONTINUE WHEN EXISTS (SELECT 1 FROM public.taxonomy_node_aliases
                               WHERE node_id = p_target_id AND normalized_alias = public.fn_taxonomy_normalize(v_value));
        INSERT INTO public.taxonomy_node_aliases (node_id, alias, normalized_alias, language, source, created_by)
        VALUES (p_target_id, v_value, '-', v_lang, 'OWNER', p_actor_id);
        v_added := v_added || jsonb_build_array(jsonb_build_object('alias', v_value, 'language', v_lang));
    END LOOP;

    -- 5. every other app reference (catalogue-driven; each column classified in v_fk_update / v_fk_skip: the tree's own
    --    columns, the projection, aliases, outlines and the 164 subtopic suggestions are SKIP). The frozen archive (schema
    --    retired, no service_role access) keeps pointing at the source, which is deactivated and never deleted, so its
    --    foreign keys stay valid. Syllabus mappings: DRAFT versions only.
    FOR v_ref IN
        SELECT c.conrelid::regclass AS tbl, a.attname AS col, cl.relname::text || '.' || a.attname::text AS fk_key
          FROM pg_constraint c
          JOIN pg_class cl ON cl.oid = c.conrelid
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
         WHERE c.contype = 'f' AND c.confrelid = 'public.canonical_taxonomy_nodes'::regclass
           AND cl.relnamespace = 'public'::regnamespace
         ORDER BY 1, 2
    LOOP
        CONTINUE WHEN v_ref.fk_key = ANY (v_fk_skip);
        IF NOT (v_ref.fk_key = ANY (v_fk_update)) THEN
            RAISE EXCEPTION 'TAXONOMY_RULE: merge blocked: % references taxonomy nodes but is not classified UPDATE/SKIP in fn_taxonomy_merge_nodes', v_ref.fk_key;
        END IF;
        BEGIN
            IF v_ref.tbl = 'public.exam_syllabus_canonical_mappings'::regclass THEN
                UPDATE public.exam_syllabus_canonical_mappings mp SET canonical_node_id = p_target_id
                  FROM public.exam_syllabus_nodes n JOIN public.exam_syllabus_versions v ON v.id = n.syllabus_version_id
                 WHERE mp.syllabus_node_id = n.id AND v.status = 'DRAFT' AND mp.canonical_node_id = p_source_id;
            ELSE
                EXECUTE format('UPDATE %s SET %I = $1 WHERE %I = $2', v_ref.tbl, v_ref.col, v_ref.col) USING p_target_id, p_source_id;
            END IF;
            GET DIAGNOSTICS v_n = ROW_COUNT;
        EXCEPTION WHEN unique_violation THEN
            RAISE EXCEPTION 'TAXONOMY_RULE: merge blocked: %.% holds rows for both nodes (unique key)', v_ref.tbl, v_ref.col;
        END;
        IF v_n > 0 THEN
            v_counts := v_counts || jsonb_build_object(v_ref.tbl::text || '.' || v_ref.col, v_n);
        END IF;
    END LOOP;

    PERFORM public.fn_taxonomy_audit(p_actor_id, p_actor_email, 'TAXONOMY_NODE_MERGE', p_source_id,
        jsonb_build_object('source_id', p_source_id, 'name', v_src.name, 'name_hi', v_src.name_hi,
                           'parent_id', v_src.parent_id, 'path', v_src.hierarchy_path, 'node_type', v_src.node_type),
        jsonb_build_object('target_id', p_target_id, 'target_path', v_tgt.hierarchy_path, 'children_moved', v_children,
                           'aliases_moved', v_moved_aliases, 'aliases_dropped', v_dropped_aliases,
                           'aliases_added', v_added, 'repointed', v_counts, 'syllabus_drafts', v_drafts,
                           'outline', v_outline),
        p_reason);
    RETURN jsonb_build_object('source_id', p_source_id, 'target_id', p_target_id, 'children_moved', v_children,
                              'aliases_moved', v_moved_aliases, 'aliases_added', v_added, 'repointed', v_counts,
                              'syllabus_drafts', v_drafts, 'outline', v_outline);
END
$function$;

DO $proof$
DECLARE
    v_sig  CONSTANT regprocedure := 'public.fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)'::regprocedure;
BEGIN
    -- the 168 definition exactly (both md5s computed offline from this file)
    IF md5(pg_get_functiondef(v_sig)) <> 'a04d167e945a44ac40686d92dfeef2b9'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = v_sig)) <> '8b3364a1ec48915918b8542925b8d97c' THEN
        RAISE EXCEPTION 'MERGE_QA_FIXTURE_168_PROOF: fn_taxonomy_merge_nodes is not the 168 definition';
    END IF;
    -- the class, search_path and grants are unchanged: INVOKER, 'public, pg_temp', service_role only
    IF (SELECT prosecdef FROM pg_proc WHERE oid = v_sig)
       OR (SELECT proconfig FROM pg_proc WHERE oid = v_sig) IS DISTINCT FROM ARRAY['search_path=public, pg_temp']
       OR has_function_privilege('anon', v_sig, 'EXECUTE')
       OR has_function_privilege('authenticated', v_sig, 'EXECUTE')
       OR EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                   WHERE p.oid = v_sig AND a.grantee = 0 AND a.privilege_type = 'EXECUTE')
       OR NOT has_function_privilege('service_role', v_sig, 'EXECUTE') THEN
        RAISE EXCEPTION 'MERGE_QA_FIXTURE_168_PROOF: fn_taxonomy_merge_nodes changed class / search_path / grants';
    END IF;
END
$proof$;
