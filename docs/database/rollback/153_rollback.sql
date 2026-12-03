-- =====================================================================================================================
-- Rollback for 153 SINGLE-SOURCE (supabase/migrations/20261203000153_single_source_outlines.sql).
-- ROLLBACK-CHAIN: run first: none
-- Drops the guard trigger + its function and restores the three functions to their exact pre-153 definitions (the live
-- definitions 153 was written against; md5 54f2e4eb… / 09915754… / d3b0e498…). No data change: outlines moved or
-- cleared by a merge after the apply stay where they are (each has its audit row).
-- Run inside ONE transaction (no BEGIN / COMMIT here); the ledger row is handled per MIGRATION_RUNBOOK.md.
-- =====================================================================================================================

DROP TRIGGER IF EXISTS trg_guard_exam_syllabus_nodes_no_outlines ON public.exam_syllabus_nodes;
DROP FUNCTION IF EXISTS public.fn_guard_exam_syllabus_nodes_no_outlines();

CREATE OR REPLACE FUNCTION public.fn_syllabus_create_draft(p_exam_id uuid, p_exam_cycle_id uuid DEFAULT NULL::uuid, p_from_version_id uuid DEFAULT NULL::uuid, p_version_tag text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_from public.exam_syllabus_versions;
  v_new public.exam_syllabus_versions;
  v_map jsonb := '{}'::jsonb;
  r record;
  v_new_id uuid;
  v_nodes integer := 0;
  v_maps integer := 0;
BEGIN
  PERFORM public.fn_syllabus__assert_role(false);
  IF p_from_version_id IS NOT NULL THEN
    SELECT * INTO v_from FROM public.exam_syllabus_versions WHERE id = p_from_version_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'SYLLABUS_VERSION_NOT_FOUND: %', p_from_version_id USING ERRCODE = 'P0002';
    END IF;
    IF v_from.exam_id <> p_exam_id THEN
      RAISE EXCEPTION 'SYLLABUS_SOURCE_OTHER_EXAM: version % belongs to another exam', p_from_version_id USING ERRCODE = 'P0001';
    END IF;
    IF v_from.status <> 'PUBLISHED' THEN
      RAISE EXCEPTION 'SYLLABUS_SOURCE_NOT_PUBLISHED: a new draft can only copy a PUBLISHED version' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  v_new := public.fn_syllabus__create_version(
    p_exam_id, COALESCE(p_exam_cycle_id, v_from.exam_cycle_id), p_version_tag, 'MANUAL', p_from_version_id, NULL,
    CASE WHEN p_from_version_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('copied_from_version_id', p_from_version_id) END);
  IF v_from.tier IS NOT NULL THEN
    UPDATE public.exam_syllabus_versions SET tier = v_from.tier WHERE id = v_new.id;
  END IF;

  IF p_from_version_id IS NOT NULL THEN
    FOR r IN SELECT * FROM public.exam_syllabus_nodes WHERE syllabus_version_id = p_from_version_id
              ORDER BY node_depth, display_order, raw_title LOOP
      v_new_id := public.fn_syllabus__insert_node(
        v_new.id, CASE WHEN r.parent_node_id IS NULL THEN NULL ELSE (v_map ->> r.parent_node_id::text)::uuid END,
        r.node_kind, r.raw_title, r.raw_slug, r.display_order, r.description, r.weightage_tier,
        r.expected_questions_min, r.expected_questions_max, r.is_mandatory);
      UPDATE public.exam_syllabus_nodes SET required_cognitive_depth = r.required_cognitive_depth, metadata = r.metadata WHERE id = v_new_id;
      v_map := v_map || jsonb_build_object(r.id::text, v_new_id);
      v_nodes := v_nodes + 1;
    END LOOP;
    INSERT INTO public.exam_syllabus_canonical_mappings
      (syllabus_node_id, canonical_node_id, match_status, match_confidence, match_method, mapping_weight, reviewed_by, reviewed_at)
    SELECT (v_map ->> mp.syllabus_node_id::text)::uuid, mp.canonical_node_id, mp.match_status, mp.match_confidence,
           mp.match_method, mp.mapping_weight, mp.reviewed_by, mp.reviewed_at
      FROM public.exam_syllabus_canonical_mappings mp
      JOIN public.exam_syllabus_nodes n ON n.id = mp.syllabus_node_id
     WHERE n.syllabus_version_id = p_from_version_id;
    GET DIAGNOSTICS v_maps = ROW_COUNT;
  END IF;

  PERFORM public.fn_syllabus__audit('SYLLABUS_DRAFT_CREATE', 'exam_syllabus_version', v_new.id, NULL,
    jsonb_build_object('exam_id', v_new.exam_id, 'exam_cycle_id', v_new.exam_cycle_id, 'tier', v_from.tier, 'version_number', v_new.version_number,
                       'version_tag', v_new.version_tag, 'from_version_id', p_from_version_id,
                       'nodes_copied', v_nodes, 'mappings_copied', v_maps));
  RETURN jsonb_build_object('success', true, 'version_id', v_new.id, 'version_number', v_new.version_number,
                            'version_tag', v_new.version_tag, 'nodes_copied', v_nodes, 'mappings_copied', v_maps);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_syllabus__repointed_draft(p_version_id uuid, p_source uuid, p_target uuid, p_actor_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_from public.exam_syllabus_versions%ROWTYPE;
    v_new  public.exam_syllabus_versions;
    v_map  jsonb := '{}'::jsonb;
    r      record;
    v_id   uuid;
BEGIN
    SELECT * INTO v_from FROM public.exam_syllabus_versions WHERE id = p_version_id;
    IF EXISTS (SELECT 1 FROM public.exam_syllabus_versions
                WHERE exam_id = v_from.exam_id AND exam_cycle_id IS NOT DISTINCT FROM v_from.exam_cycle_id
                  AND tier IS NOT DISTINCT FROM v_from.tier AND status = 'DRAFT') THEN
        RAISE EXCEPTION 'TAXONOMY_RULE: merge blocked: a DRAFT syllabus is already open for this exam / cycle / tier (version %); publish or delete it first', v_from.version_number;
    END IF;
    v_new := public.fn_syllabus__create_version(v_from.exam_id, v_from.exam_cycle_id, NULL, 'MANUAL', p_version_id, NULL,
        jsonb_build_object('copied_from_version_id', p_version_id, 'taxonomy_merge', jsonb_build_object('source_id', p_source, 'target_id', p_target)));
    UPDATE public.exam_syllabus_versions SET tier = v_from.tier, created_by = p_actor_id WHERE id = v_new.id;
    FOR r IN SELECT * FROM public.exam_syllabus_nodes WHERE syllabus_version_id = p_version_id
              ORDER BY node_depth, display_order, raw_title LOOP
        v_id := public.fn_syllabus__insert_node(
            v_new.id, CASE WHEN r.parent_node_id IS NULL THEN NULL ELSE (v_map ->> r.parent_node_id::text)::uuid END,
            r.node_kind, r.raw_title, r.raw_slug, r.display_order, r.description, r.weightage_tier,
            r.expected_questions_min, r.expected_questions_max, r.is_mandatory);
        UPDATE public.exam_syllabus_nodes SET required_cognitive_depth = r.required_cognitive_depth, metadata = r.metadata WHERE id = v_id;
        v_map := v_map || jsonb_build_object(r.id::text, v_id);
    END LOOP;
    -- a unit that mapped both nodes keeps one row (its weights then need the owner's fix: validation reports it)
    INSERT INTO public.exam_syllabus_canonical_mappings
        (syllabus_node_id, canonical_node_id, match_status, match_confidence, match_method, mapping_weight, reviewed_by, reviewed_at)
    SELECT (v_map ->> mp.syllabus_node_id::text)::uuid,
           CASE WHEN mp.canonical_node_id = p_source THEN p_target ELSE mp.canonical_node_id END,
           mp.match_status, mp.match_confidence, mp.match_method, mp.mapping_weight, mp.reviewed_by, mp.reviewed_at
      FROM public.exam_syllabus_canonical_mappings mp
      JOIN public.exam_syllabus_nodes n ON n.id = mp.syllabus_node_id
     WHERE n.syllabus_version_id = p_version_id
    ON CONFLICT (syllabus_node_id, canonical_node_id) WHERE canonical_node_id IS NOT NULL DO NOTHING;
    RETURN v_new.id;
END
$function$;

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
BEGIN
    IF p_actor_email IS NULL OR btrim(p_actor_email) = '' THEN RAISE EXCEPTION 'TAXONOMY_RULE: an actor is required'; END IF;
    IF p_reason IS NULL OR char_length(btrim(p_reason)) < 5 THEN
        RAISE EXCEPTION 'TAXONOMY_RULE: a merge needs a reason (at least 5 characters)';
    END IF;
    IF p_source_id IS NULL OR p_target_id IS NULL OR p_source_id = p_target_id THEN
        RAISE EXCEPTION 'TAXONOMY_RULE: choose two different nodes';
    END IF;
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

    -- 5. every other app reference (catalogue-driven; the tree's own columns, the projection and aliases are handled
    --    above). The frozen archive (schema retired, no service_role access) keeps pointing at the source, which is
    --    deactivated and never deleted, so its foreign keys stay valid. Syllabus mappings: DRAFT versions only.
    FOR v_ref IN
        SELECT c.conrelid::regclass AS tbl, a.attname AS col
          FROM pg_constraint c
          JOIN pg_class cl ON cl.oid = c.conrelid
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
         WHERE c.contype = 'f' AND c.confrelid = 'public.canonical_taxonomy_nodes'::regclass
           AND cl.relnamespace = 'public'::regnamespace
           AND c.conrelid NOT IN ('public.canonical_taxonomy_nodes'::regclass, 'public.topics'::regclass,
                                  'public.subtopics'::regclass, 'public.taxonomy_node_aliases'::regclass)
         ORDER BY 1, 2
    LOOP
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
                           'aliases_added', v_added, 'repointed', v_counts, 'syllabus_drafts', v_drafts),
        p_reason);
    RETURN jsonb_build_object('source_id', p_source_id, 'target_id', p_target_id, 'children_moved', v_children,
                              'aliases_moved', v_moved_aliases, 'aliases_added', v_added, 'repointed', v_counts,
                              'syllabus_drafts', v_drafts);
END
$function$;
