-- =====================================================================================================================
-- 165 MERGE-SKIP-SUBTOPIC-SUGGESTIONS + TAXONOMY-MERGE-FK-CLASSIFIED (owner forward fix, 2026-12-09).
-- Incident TAXONOMY-MERGE-164: 164 added question_subtopic_suggestions (subtopic_id, applied_subtopic_id → the tree) with
-- service_role SELECT + INSERT only (QSM-3: the audited fn_question_subtopic_apply is the only writer). The merge
-- (fn_taxonomy_merge_nodes, 153, SECURITY INVOKER, called as service_role) re-pointed EVERY foreign key into the tree that
-- was not in a NOT IN list, so since 164 every merge fails: "permission denied for table question_subtopic_suggestions"
-- (42501). Broken live gates: CA1-TAXONOMY F-1 / F-2 / F-4, CA2-INTAKE C-2, SINGLE-SOURCE S-5a / c / d,
-- SYLLABUS-ALIAS-GUARD AG-7.
--   1. fn_taxonomy_merge_nodes = the 153 definition (md5 pinned below) with the implicit NOT IN list replaced by an
--      EXPLICIT classification: every public column with a foreign key to canonical_taxonomy_nodes is listed in the
--      function as UPDATE (re-pointed to the target, as before) or SKIP (left as it is, with the reason on its line).
--      The 5 tables of the old NOT IN list are SKIP; exam_syllabus_canonical_mappings keeps its DRAFT-only update; the two
--      164 columns (question_subtopic_suggestions.subtopic_id / applied_subtopic_id) are SKIP. Every other column behaves
--      exactly as before (UPDATE, the same order, the same unique-key refusal, the same audit / result keys).
--   2. FAIL CLOSED: before anything is locked or written, a column in neither list → TAXONOMY_RULE: merge blocked:
--      <table>.<column> references taxonomy nodes but is not classified UPDATE/SKIP in fn_taxonomy_merge_nodes. The next
--      table with a foreign key into the tree blocks merges loudly (with a gate) instead of breaking them with a 42501.
--   3. A pending suggestion that still points at a merged source: the source is now INACTIVE, and the 164 apply refuses
--      it at approval — fn_question_subtopic_fits requires an ACTIVE SUBTOPIC of the question's topic, so approve →
--      SUBTOPIC_NOT_IN_TOPIC (23514), nothing written (QSM-2 / QSM-7). The reviewer chooses "change" or "skip".
-- Unchanged: the signature, SECURITY INVOKER, SET search_path TO 'public', 'pg_temp', the EXECUTE grants (service_role
-- only; CREATE OR REPLACE keeps the ACL) and the service_role no-UPDATE rule on question_subtopic_suggestions.
-- SECURITY DEFINER: none added or changed (the SECDEF allow-list is untouched). Types: no signature change.
-- md5(pg_get_functiondef) of the merge: before f22cc0cb3c06f711e91553edd2316a1e (153; = SINGLE-SOURCE-LIVE's POST pin),
-- after f448b047cb58b0073324109115cb3a93 (computed offline from this file the same way; pinned in the gates).
-- Rollback: docs/database/rollback/165_rollback.sql (the 153 definition byte-exactly). No BEGIN / COMMIT (the runner owns
-- the transaction). Gates: TAXONOMY-MERGE-FK-CLASSIFIED (offline), TAXONOMY-MERGE-FK-CLASSIFIED-LIVE,
-- QUESTION-SUBTOPIC-MAP-LIVE QSM-7 / NC-7.
-- =====================================================================================================================

DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261209000164_question_subtopic_map.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'MERGE_FK_165_PREFLIGHT: 164 is not applied';
    END IF;
    IF to_regclass('public.question_subtopic_suggestions') IS NULL THEN
        RAISE EXCEPTION 'MERGE_FK_165_PREFLIGHT: question_subtopic_suggestions (164) is missing';
    END IF;
    IF position('is not classified UPDATE/SKIP in fn_taxonomy_merge_nodes' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)'::regprocedure)) > 0 THEN
        RAISE EXCEPTION 'MERGE_FK_165_PREFLIGHT: 165 is already applied';
    END IF;
    IF md5(pg_get_functiondef('public.fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)'::regprocedure)) <> 'f22cc0cb3c06f711e91553edd2316a1e'
       OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)'::regprocedure)) <> '342d99c6cb1b20501062011a5947d91a' THEN
        RAISE EXCEPTION 'MERGE_FK_165_PREFLIGHT: fn_taxonomy_merge_nodes is not the definition 165 was written against (153)';
    END IF;
    IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)'::regprocedure) THEN
        RAISE EXCEPTION 'MERGE_FK_165_PREFLIGHT: fn_taxonomy_merge_nodes is not SECURITY INVOKER';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ the merge: explicit FK classification, fail closed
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
    v_src  text;
    v_left text;
BEGIN
    SELECT prosrc INTO v_src FROM pg_proc WHERE oid = v_sig;
    -- the class, search_path and grants are unchanged: INVOKER, 'public, pg_temp', service_role only
    IF (SELECT prosecdef FROM pg_proc WHERE oid = v_sig)
       OR (SELECT proconfig FROM pg_proc WHERE oid = v_sig) IS DISTINCT FROM ARRAY['search_path=public, pg_temp']
       OR has_function_privilege('anon', v_sig, 'EXECUTE')
       OR has_function_privilege('authenticated', v_sig, 'EXECUTE')
       OR EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                   WHERE p.oid = v_sig AND a.grantee = 0 AND a.privilege_type = 'EXECUTE')
       OR NOT has_function_privilege('service_role', v_sig, 'EXECUTE') THEN
        RAISE EXCEPTION 'MERGE_FK_165_PROOF: fn_taxonomy_merge_nodes changed class / search_path / grants';
    END IF;
    -- the fail-closed refusal and the explicit lists are in, the implicit NOT IN list is gone
    IF position('is not classified UPDATE/SKIP in fn_taxonomy_merge_nodes' IN v_src) = 0
       OR position('v_fk_update CONSTANT text[] := ARRAY[' IN v_src) = 0
       OR position('v_fk_skip CONSTANT text[] := ARRAY[' IN v_src) = 0
       OR position('c.conrelid NOT IN (' IN v_src) > 0 THEN
        RAISE EXCEPTION 'MERGE_FK_165_PROOF: the classification / the fail-closed refusal is missing';
    END IF;
    -- every foreign key into the tree on this database is classified (named in the function as a literal)
    SELECT string_agg(k, ', ' ORDER BY k) INTO v_left
      FROM (SELECT cl.relname::text || '.' || a.attname::text AS k
              FROM pg_constraint c
              JOIN pg_class cl ON cl.oid = c.conrelid
              JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
             WHERE c.contype = 'f' AND c.confrelid = 'public.canonical_taxonomy_nodes'::regclass
               AND cl.relnamespace = 'public'::regnamespace) f
     WHERE position(quote_literal(k) IN v_src) = 0;
    IF v_left IS NOT NULL THEN
        RAISE EXCEPTION 'MERGE_FK_165_PROOF: not classified in fn_taxonomy_merge_nodes: %', v_left;
    END IF;
    -- the 164 rule stays: service_role reads and inserts suggestions, never updates them
    IF has_table_privilege('service_role', 'public.question_subtopic_suggestions', 'UPDATE, DELETE, TRUNCATE')
       OR NOT has_table_privilege('service_role', 'public.question_subtopic_suggestions', 'SELECT')
       OR NOT has_table_privilege('service_role', 'public.question_subtopic_suggestions', 'INSERT') THEN
        RAISE EXCEPTION 'MERGE_FK_165_PROOF: the question_subtopic_suggestions grants changed';
    END IF;
END
$proof$;
