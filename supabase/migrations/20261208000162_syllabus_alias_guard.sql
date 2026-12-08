-- =====================================================================================================================
-- 162 SYLLABUS-ALIAS-GUARD (2026-12-08): an alias never repeats a topic / subtopic name, in any scope.
-- Why: master intakes saved aliases on TOPIC nodes equal to their own SUBTOPIC names (e.g. "Ancient Indian History" on
-- general-awareness.history while general-awareness.history.ancient-indian-history exists). The exam-map matcher
-- (lib/syllabus/map-matcher.ts, pool = every active TOPIC + SUBTOPIC) then finds the name twice (exact + alias) and the
-- match is ambiguous (SYLLABUS-MAP-B2-LIVE M-6a). 115's rules only compared siblings.
--   0. preflight: 122 (is_internal) and 139 (fn_syllabus_map_import) applied; 162 not yet applied.
--   1. fn_taxonomy_alias_name_conflict(normalized, exclude_node) — the ONE rule: the first active, non-internal TOPIC or
--      SUBTOPIC node (≠ exclude_node) whose normalized name or Hindi name equals the value; NULL = free.
--   2. pre-check (the alias_precheck DO block): existing data must already be clean (0 aliases equal to such a name of another
--      node) — RAISES otherwise, so 162 applies only after the data fix.
--   3. fn_guard_taxonomy_node_alias (115 body + one clause): such an alias → TAXONOMY_RULE … ALIAS_NAME_COLLISION,
--      SQLSTATE 23514.
--   4. fn_guard_master_tree (115 body + one block): an active, non-internal TOPIC / SUBTOPIC whose name / Hindi name
--      equals an alias of ANOTHER node is refused on create, rename, reactivation, leaving is_internal or a level change
--      (move keeps the name; merge retires the source before its names become the target's aliases) →
--      TAXONOMY_RULE … NAME_ALIAS_COLLISION, SQLSTATE 23514. Both guards take one global advisory lock
--      ('taxonomy-alias-names') before any scope lock.
--   5. fn_syllabus_map_import (139 body + the skip): a master-intake alias that repeats such a name is SKIPPED (not an
--      error) and counted in the result as aliases_skipped; everything else byte-identical.
-- No SECURITY DEFINER (count unchanged): every function INVOKER, search_path pinned; the helper → service_role only.
-- Rollback: docs/database/rollback/162_rollback.sql (restores the 115 / 139 definitions byte-exactly, drops the helper).
-- No BEGIN / COMMIT (the runner owns the transaction). Gates: SYLLABUS-ALIAS-GUARD (offline), SYLLABUS-ALIAS-GUARD-LIVE.
-- =====================================================================================================================

DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261028000122_ca7_launch_notes_internal.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'SYLLABUS_ALIAS_GUARD_162_PREFLIGHT: 122 is not applied';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261115000139_syllabus_map_b2.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'SYLLABUS_ALIAS_GUARD_162_PREFLIGHT: 139 is not applied';
    END IF;
    IF to_regprocedure('public.fn_taxonomy_alias_name_conflict(text,uuid)') IS NOT NULL THEN
        RAISE EXCEPTION 'SYLLABUS_ALIAS_GUARD_162_PREFLIGHT: 162 is already applied';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1. the one rule
CREATE FUNCTION public.fn_taxonomy_alias_name_conflict(p_normalized text, p_exclude_node uuid)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $fn$
    SELECT format('%s "%s" (%s)', lower(n.node_type), n.name, n.hierarchy_path)
      FROM public.canonical_taxonomy_nodes n
     WHERE n.is_active AND NOT n.is_internal AND n.node_type IN ('TOPIC', 'SUBTOPIC')
       AND n.id IS DISTINCT FROM p_exclude_node
       AND (public.fn_taxonomy_normalize(n.name) = p_normalized
            OR (n.name_hi IS NOT NULL AND public.fn_taxonomy_normalize(n.name_hi) = p_normalized))
     ORDER BY n.hierarchy_path, n.id
     LIMIT 1;
$fn$;

REVOKE ALL ON FUNCTION public.fn_taxonomy_alias_name_conflict(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_taxonomy_alias_name_conflict(text, uuid) TO service_role;

-- ------------------------------------------------------------------ 2. existing data must be clean (raise = nothing applied)
DO $alias_precheck$
DECLARE
    v_n       integer;
    v_example text;
BEGIN
    SELECT count(*), min(format('"%s" on %s', a.alias, n.hierarchy_path))
      INTO v_n, v_example
      FROM public.taxonomy_node_aliases a JOIN public.canonical_taxonomy_nodes n ON n.id = a.node_id
     WHERE public.fn_taxonomy_alias_name_conflict(a.normalized_alias, a.node_id) IS NOT NULL;
    IF v_n > 0 THEN
        RAISE EXCEPTION 'SYLLABUS_ALIAS_GUARD_PRECHECK: % alias(es) equal an active topic / subtopic name of another node (e.g. %); remove them first', v_n, v_example;
    END IF;
END
$alias_precheck$;

-- ------------------------------------------------------------------ 3. alias guard (115 + the global name rule)
CREATE OR REPLACE FUNCTION public.fn_guard_taxonomy_node_alias()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_node     public.canonical_taxonomy_nodes%ROWTYPE;
    v_conflict text;
BEGIN
    NEW.alias := btrim(NEW.alias);
    NEW.normalized_alias := public.fn_taxonomy_normalize(NEW.alias);
    IF NEW.normalized_alias = '' THEN
        RAISE EXCEPTION 'TAXONOMY_RULE: an alias needs letters or digits';
    END IF;
    SELECT * INTO v_node FROM public.canonical_taxonomy_nodes WHERE id = NEW.node_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'TAXONOMY_RULE: node % does not exist', NEW.node_id;
    END IF;
    IF public.fn_taxonomy_normalize(v_node.name) = NEW.normalized_alias
       OR (v_node.name_hi IS NOT NULL AND public.fn_taxonomy_normalize(v_node.name_hi) = NEW.normalized_alias) THEN
        RAISE EXCEPTION 'TAXONOMY_RULE: alias "%" equals the node''s own name', NEW.alias;
    END IF;
    -- SYLLABUS-ALIAS-GUARD (162): an alias never repeats the name (or Hindi name) of ANY active, non-internal topic or
    -- subtopic, in any scope (a topic's alias equal to its own subtopic's name made the exam-map matcher ambiguous).
    -- The global lock is taken before any scope lock (same order in fn_guard_master_tree).
    PERFORM pg_advisory_xact_lock(hashtextextended('taxonomy-alias-names', 0));
    v_conflict := public.fn_taxonomy_alias_name_conflict(NEW.normalized_alias, v_node.id);
    IF v_conflict IS NOT NULL THEN
        RAISE EXCEPTION 'TAXONOMY_RULE: alias "%" equals the name of % (ALIAS_NAME_COLLISION: an alias may not repeat a topic or subtopic name)', NEW.alias, v_conflict
            USING ERRCODE = '23514';
    END IF;
    PERFORM public.fn_taxonomy_lock_scope(v_node.parent_id);
    v_conflict := public.fn_taxonomy_scope_conflict(v_node.parent_id, NEW.normalized_alias, v_node.id);
    IF v_conflict IS NOT NULL THEN
        RAISE EXCEPTION 'TAXONOMY_RULE: alias "%" equals %', NEW.alias, v_conflict;
    END IF;
    RETURN NEW;
END
$fn$;

-- ------------------------------------------------------------------ 4. master tree guard (115 + the reverse rule)
CREATE OR REPLACE FUNCTION public.fn_guard_master_tree()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_parent_type   text;
    v_root_type     text;
    v_conflict      text;
    v_value         text;
    v_alias         record;
    v_parent_change boolean := TG_OP = 'INSERT' OR NEW.parent_id IS DISTINCT FROM OLD.parent_id;
    v_name_check    boolean;
    v_alias_check   boolean;
BEGIN
    IF NEW.node_depth > 4 THEN
        RAISE EXCEPTION 'TAXONOMY_RULE: the master tree has at most 4 levels (subject > topic > subtopic > concept)';
    END IF;

    IF v_parent_change THEN
        IF NEW.node_type IN ('DOMAIN', 'METHOD') THEN
            RAISE EXCEPTION 'TAXONOMY_RULE: % nodes are not used in the master tree', NEW.node_type;
        END IF;
        IF NEW.parent_id IS NOT NULL THEN
            SELECT node_type INTO v_parent_type FROM public.canonical_taxonomy_nodes WHERE id = NEW.parent_id;
            IF (NEW.node_type = 'TOPIC' AND v_parent_type <> 'SUBJECT')
               OR (NEW.node_type = 'CONCEPT' AND v_parent_type <> 'SUBTOPIC') THEN
                RAISE EXCEPTION 'TAXONOMY_RULE: a % node cannot be placed under a % node', NEW.node_type, v_parent_type;
            END IF;
        END IF;
    END IF;

    -- state_code lives only inside a STATE_SPECIFIC subject
    IF NEW.state_code IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.state_code IS DISTINCT FROM OLD.state_code
                                      OR NEW.root_subject_id IS DISTINCT FROM OLD.root_subject_id
                                      OR NEW.subject_type IS DISTINCT FROM OLD.subject_type) THEN
        IF NEW.node_type = 'SUBJECT' THEN
            v_root_type := NEW.subject_type;
        ELSE
            SELECT subject_type INTO v_root_type FROM public.canonical_taxonomy_nodes WHERE id = NEW.root_subject_id;
        END IF;
        IF v_root_type IS DISTINCT FROM 'STATE_SPECIFIC' THEN
            RAISE EXCEPTION 'TAXONOMY_RULE: a state code is allowed only inside a STATE_SPECIFIC subject';
        END IF;
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.node_type = 'SUBJECT' AND OLD.subject_type = 'STATE_SPECIFIC'
       AND NEW.subject_type IS DISTINCT FROM 'STATE_SPECIFIC'
       AND EXISTS (SELECT 1 FROM public.canonical_taxonomy_nodes
                    WHERE root_subject_id = NEW.id AND id <> NEW.id AND state_code IS NOT NULL) THEN
        RAISE EXCEPTION 'TAXONOMY_RULE: nodes of this subject carry state codes; clear them before changing the subject type';
    END IF;

    -- names / aliases unique (normalized) among active siblings
    v_name_check := NEW.is_active AND (v_parent_change
                    OR NEW.name IS DISTINCT FROM OLD.name OR NEW.name_hi IS DISTINCT FROM OLD.name_hi
                    OR (NEW.is_active AND NOT OLD.is_active));

    -- SYLLABUS-ALIAS-GUARD (162): an active, non-internal topic / subtopic name (or Hindi name) never equals an alias of
    -- ANOTHER node, in any scope — on create, rename, reactivation, leaving the internal flag or a level change
    v_alias_check := NEW.is_active AND NOT NEW.is_internal AND NEW.node_type IN ('TOPIC', 'SUBTOPIC')
                     AND (TG_OP = 'INSERT' OR NEW.name IS DISTINCT FROM OLD.name OR NEW.name_hi IS DISTINCT FROM OLD.name_hi
                          OR NOT OLD.is_active OR OLD.is_internal OR NEW.node_type IS DISTINCT FROM OLD.node_type);
    IF v_alias_check OR v_name_check THEN
        -- the global alias / name lock first, then a scope lock (same order in fn_guard_taxonomy_node_alias)
        PERFORM pg_advisory_xact_lock(hashtextextended('taxonomy-alias-names', 0));
    END IF;
    IF v_alias_check THEN
        FOREACH v_value IN ARRAY ARRAY[NEW.name, NEW.name_hi] LOOP
            CONTINUE WHEN v_value IS NULL;
            v_conflict := NULL;
            SELECT format('an alias ("%s") of %s "%s" (%s)', a.alias, lower(n.node_type), n.name, n.hierarchy_path) INTO v_conflict
              FROM public.taxonomy_node_aliases a JOIN public.canonical_taxonomy_nodes n ON n.id = a.node_id
             WHERE a.node_id <> NEW.id AND a.normalized_alias = public.fn_taxonomy_normalize(v_value)
             ORDER BY a.id LIMIT 1;
            IF v_conflict IS NOT NULL THEN
                RAISE EXCEPTION 'TAXONOMY_RULE: "%" equals % (NAME_ALIAS_COLLISION: a topic or subtopic name may not repeat an alias)', v_value, v_conflict
                    USING ERRCODE = '23514';
            END IF;
        END LOOP;
    END IF;

    IF v_name_check THEN
        PERFORM public.fn_taxonomy_lock_scope(NEW.parent_id);
        FOREACH v_value IN ARRAY ARRAY[NEW.name, NEW.name_hi] LOOP
            CONTINUE WHEN v_value IS NULL;
            v_conflict := public.fn_taxonomy_scope_conflict(NEW.parent_id, public.fn_taxonomy_normalize(v_value), NEW.id);
            IF v_conflict IS NOT NULL THEN
                RAISE EXCEPTION 'TAXONOMY_RULE: "%" equals %', v_value, v_conflict;
            END IF;
        END LOOP;
        IF TG_OP = 'UPDATE' AND (v_parent_change OR NOT OLD.is_active) THEN
            FOR v_alias IN SELECT alias, normalized_alias FROM public.taxonomy_node_aliases WHERE node_id = NEW.id LOOP
                v_conflict := public.fn_taxonomy_scope_conflict(NEW.parent_id, v_alias.normalized_alias, NEW.id);
                IF v_conflict IS NOT NULL THEN
                    RAISE EXCEPTION 'TAXONOMY_RULE: alias "%" equals %', v_alias.alias, v_conflict;
                END IF;
            END LOOP;
        END IF;
    END IF;

    RETURN NEW;
END
$fn$;

-- ------------------------------------------------------------------ 5. master-intake publish (139 + skip / aliases_skipped)
CREATE OR REPLACE FUNCTION public.fn_syllabus_map_import(p_session_id uuid, p_version_tag text, p_actor_id uuid, p_actor_email text)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
    s           public.syllabus_map_sessions%ROWTYPE;
    v_open      integer;
    v_tag       text := NULLIF(btrim(coalesce(p_version_tag, '')), '');
    it          record;
    v_alias     text;
    v_res       jsonb;
    v_set       integer := 0;
    v_same      integer := 0;
    v_kept      integer := 0;
    v_aliases   integer := 0;
    v_skipped   integer := 0;
    v_hi        integer := 0;
    v_ver       public.exam_syllabus_versions;
    pp          record;
    ss          record;
    tp          record;
    v_pid       uuid;
    v_sid       uuid;
    v_uid       uuid;
    v_targets   uuid[];
    v_papers    integer := 0;
    v_sections  integer := 0;
    v_units     integer := 0;
    v_maps      integer := 0;
    v_stages    integer := 0;
    v_groups    jsonb := '{}'::jsonb;
    v_rank      constant text[] := ARRAY['HIGH_YIELD', 'CORE', 'MODERATE', 'LOW', 'OPTIONAL'];
BEGIN
    IF p_actor_email IS NULL OR btrim(p_actor_email) = '' THEN RAISE EXCEPTION 'SYLLABUS_MAP: an actor is required' USING ERRCODE = '22023'; END IF;
    SELECT * INTO s FROM public.syllabus_map_sessions WHERE id = p_session_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'SYLLABUS_MAP: file not found' USING ERRCODE = 'P0002'; END IF;
    IF s.status <> 'REVIEW' THEN RAISE EXCEPTION 'SYLLABUS_MAP: the file is %', s.status USING ERRCODE = 'P0001'; END IF;
    SELECT count(*) INTO v_open FROM public.syllabus_map_items WHERE session_id = p_session_id AND decision IS NULL;
    IF v_open > 0 THEN RAISE EXCEPTION 'SYLLABUS_MAP: % item(s) are not decided yet', v_open USING ERRCODE = 'P0001'; END IF;
    SELECT count(*) INTO v_open FROM public.syllabus_map_items WHERE session_id = p_session_id AND outline_conflict AND outline_action IS NULL AND decision <> 'IGNORE';
    IF v_open > 0 THEN RAISE EXCEPTION 'SYLLABUS_MAP: % outline conflict(s) need REPLACE or KEEP', v_open USING ERRCODE = 'P0001'; END IF;

    IF s.contract = 'MASTER_INTAKE' THEN
        FOR it IN SELECT i.*, n.name AS node_name, n.name_hi AS node_name_hi FROM public.syllabus_map_items i
                    JOIN public.canonical_taxonomy_nodes n ON n.id = i.decision_node_id
                   WHERE i.session_id = p_session_id AND i.decision IN ('LINK', 'APPROVE_NEW') ORDER BY i.position LOOP
            IF it.outline IS NOT NULL THEN
                IF it.outline_conflict AND it.outline_action = 'KEEP' THEN
                    v_kept := v_kept + 1;
                ELSE
                    v_res := public.fn_taxonomy_outline_set(it.decision_node_id, it.outline, 'MASTER_INTAKE', p_actor_id, p_actor_email);
                    IF (v_res ->> 'changed')::boolean THEN v_set := v_set + 1; ELSE v_same := v_same + 1; END IF;
                END IF;
            END IF;
            FOREACH v_alias IN ARRAY it.aliases LOOP
                CONTINUE WHEN public.fn_taxonomy_normalize(v_alias) = public.fn_taxonomy_normalize(it.node_name);
                CONTINUE WHEN EXISTS (SELECT 1 FROM public.taxonomy_node_aliases a WHERE a.node_id = it.decision_node_id AND a.normalized_alias = public.fn_taxonomy_normalize(v_alias));
                -- SYLLABUS-ALIAS-GUARD (162): an alias that repeats an active topic / subtopic name is skipped (counted), not added
                IF public.fn_taxonomy_alias_name_conflict(public.fn_taxonomy_normalize(v_alias), it.decision_node_id) IS NOT NULL THEN
                    v_skipped := v_skipped + 1;
                    CONTINUE;
                END IF;
                PERFORM public.fn_taxonomy_add_alias(it.decision_node_id, v_alias, 'en', 'INTAKE', p_actor_id, p_actor_email);
                v_aliases := v_aliases + 1;
            END LOOP;
            -- a Hindi name only where the node has none (a different existing one is never overwritten)
            IF it.raw_name_hi IS NOT NULL AND it.node_name_hi IS NULL AND it.kind <> 'NEW' THEN
                UPDATE public.canonical_taxonomy_nodes SET name_hi = it.raw_name_hi WHERE id = it.decision_node_id;
                PERFORM public.fn_taxonomy_audit(p_actor_id, p_actor_email, 'TAXONOMY_NODE_UPDATE', it.decision_node_id,
                    jsonb_build_object('name_hi', NULL), jsonb_build_object('name_hi', it.raw_name_hi), 'syllabus map: master intake');
                v_hi := v_hi + 1;
            END IF;
        END LOOP;
        v_res := jsonb_build_object('outlines_set', v_set, 'outlines_unchanged', v_same, 'outlines_kept', v_kept, 'aliases_added', v_aliases, 'aliases_skipped', v_skipped, 'hindi_names_added', v_hi);
    ELSE
        IF v_tag IS NOT NULL AND (v_tag !~ '^[a-z0-9]+([-.][a-z0-9]+)*$' OR char_length(v_tag) > 80) THEN
            RAISE EXCEPTION 'SYLLABUS_MAP: the version tag must be lower-case letters, digits, "-" or "."' USING ERRCODE = '22023';
        END IF;
        PERFORM pg_advisory_xact_lock(hashtextextended('exam_syllabus:' || s.exam_id::text, 0));
        IF EXISTS (SELECT 1 FROM public.exam_syllabus_versions WHERE exam_id = s.exam_id AND exam_cycle_id IS NOT DISTINCT FROM s.exam_cycle_id
                     AND tier IS NOT DISTINCT FROM s.tier AND status = 'DRAFT') THEN
            RAISE EXCEPTION 'SYLLABUS_MAP: a DRAFT is already open for this exam / cycle / tier; publish or delete it first' USING ERRCODE = 'P0001';
        END IF;
        -- choice groups by id (owner Q3); also kept on each PAPER node
        SELECT coalesce(jsonb_object_agg(g.v ->> 'id', jsonb_build_object('label', g.v ->> 'label', 'pick', (g.v ->> 'pick')::integer)), '{}'::jsonb)
          INTO v_groups
          FROM jsonb_array_elements(s.payload -> 'papers') p(v), jsonb_array_elements(coalesce(p.v -> 'choice_groups', '[]'::jsonb)) g(v);
        v_ver := public.fn_syllabus__create_version(s.exam_id, s.exam_cycle_id, v_tag, 'IMPORT', NULL, s.payload_sha256,
            jsonb_build_object('syllabus_map', jsonb_strip_nulls(jsonb_build_object('session_id', s.id, 'contract', 'EXAM_MAP', 'contract_version', 1,
                                  'based_on', s.payload ->> 'based_on', 'source_url', s.payload ->> 'source_url', 'as_of', s.payload ->> 'as_of',
                                  'payload_sha256', s.payload_sha256)),
                               'choice_groups', v_groups));
        UPDATE public.exam_syllabus_versions SET tier = s.tier, created_by = p_actor_id WHERE id = v_ver.id;

        FOR pp IN SELECT p.v, (p.ord - 1)::integer AS pi FROM jsonb_array_elements(s.payload -> 'papers') WITH ORDINALITY p(v, ord) ORDER BY p.ord LOOP
            v_pid := public.fn_syllabus__insert_node(v_ver.id, NULL, 'PAPER', pp.v ->> 'name', NULL, pp.pi + 1, NULL, NULL,
                                                     (pp.v ->> 'questions')::integer, (pp.v ->> 'questions')::integer, true);
            -- time and negative marking live in the node metadata, as the v3 import keeps them
            UPDATE public.exam_syllabus_nodes
               SET metadata = jsonb_strip_nulls(jsonb_build_object('marks', (pp.v ->> 'marks')::numeric, 'name_hi', pp.v ->> 'name_hi',
                                  'duration_minutes', (pp.v ->> 'duration_minutes')::integer, 'negative_marking', pp.v -> 'negative_marking',
                                  'choice_groups', pp.v -> 'choice_groups', 'syllabus_map_session_id', s.id))
             WHERE id = v_pid;
            v_papers := v_papers + 1;
            FOR ss IN SELECT x.v, (x.ord - 1)::integer AS si FROM jsonb_array_elements(pp.v -> 'sections') WITH ORDINALITY x(v, ord) ORDER BY x.ord LOOP
                v_sid := public.fn_syllabus__insert_node(v_ver.id, v_pid, 'SECTION', ss.v ->> 'name', NULL, ss.si + 1, NULL, NULL,
                                                         (ss.v ->> 'questions')::integer, (ss.v ->> 'questions')::integer, true);
                UPDATE public.exam_syllabus_nodes SET choice_group = NULLIF(ss.v ->> 'choice_group', ''),
                       metadata = jsonb_strip_nulls(jsonb_build_object('marks', (ss.v ->> 'marks')::numeric, 'name_hi', ss.v ->> 'name_hi',
                                      'duration_minutes', (ss.v ->> 'duration_minutes')::integer))
                 WHERE id = v_sid;
                v_sections := v_sections + 1;
                -- one UNIT per master TOPIC (owner Q1), in the order the topics first appear in the section
                FOR tp IN
                    WITH e AS (
                        SELECT i.*, n.node_type, n.name, CASE WHEN n.node_type = 'TOPIC' THEN n.id ELSE n.parent_id END AS topic_id
                          FROM public.syllabus_map_items i JOIN public.canonical_taxonomy_nodes n ON n.id = i.decision_node_id
                         WHERE i.session_id = p_session_id AND i.section_key = format('p%s.s%s', pp.pi, ss.si) AND i.decision IN ('LINK', 'APPROVE_NEW'))
                    SELECT e.topic_id, t.name AS topic_name, min(e.position) AS first_pos,
                           array_agg(e.decision_node_id ORDER BY e.position) FILTER (WHERE e.node_type = 'SUBTOPIC') AS subs,
                           (array_agg(e.weightage_tier ORDER BY array_position(v_rank, e.weightage_tier)) FILTER (WHERE e.node_type = 'TOPIC' AND e.weightage_tier IS NOT NULL))[1] AS topic_tier,
                           (array_agg(e.weightage_tier ORDER BY array_position(v_rank, e.weightage_tier)) FILTER (WHERE e.weightage_tier IS NOT NULL))[1] AS best_tier,
                           max(e.avg_questions) FILTER (WHERE e.node_type = 'TOPIC') AS topic_avg,
                           CASE WHEN bool_and(e.avg_questions IS NOT NULL) FILTER (WHERE e.node_type = 'SUBTOPIC') THEN sum(e.avg_questions) FILTER (WHERE e.node_type = 'SUBTOPIC') END AS subs_avg,
                           (array_agg(e.origin ORDER BY e.position) FILTER (WHERE e.origin IS NOT NULL))[1] AS origin,
                           bool_or(e.match_status = 'ALIAS') AS by_alias,
                           bool_and(e.match_status IN ('EXACT_REF', 'EXACT')) AS all_exact,
                           jsonb_agg(jsonb_strip_nulls(jsonb_build_object('node_id', e.decision_node_id, 'item_key', e.item_key, 'weightage_tier', e.weightage_tier,
                                                                         'avg_questions', e.avg_questions, 'origin', e.origin)) ORDER BY e.position) AS entries
                      FROM e JOIN public.canonical_taxonomy_nodes t ON t.id = e.topic_id
                     GROUP BY e.topic_id, t.name ORDER BY min(e.position)
                LOOP
                    v_uid := public.fn_syllabus__insert_node(v_ver.id, v_sid, 'UNIT', tp.topic_name, NULL, NULL, NULL, coalesce(tp.topic_tier, tp.best_tier), NULL, NULL, true);
                    UPDATE public.exam_syllabus_nodes
                       SET metadata = jsonb_strip_nulls(jsonb_build_object('avg_questions', coalesce(tp.topic_avg, tp.subs_avg), 'origin', tp.origin,
                                         'entries', tp.entries, 'syllabus_map_session_id', s.id))
                     WHERE id = v_uid;
                    -- the deepest referenced level: the subtopics named for this topic, else the topic itself
                    v_targets := CASE WHEN tp.subs IS NULL OR cardinality(tp.subs) > 20 THEN ARRAY[tp.topic_id] ELSE tp.subs END;
                    INSERT INTO public.exam_syllabus_canonical_mappings
                        (syllabus_node_id, canonical_node_id, match_status, match_confidence, match_method, reviewed_by, reviewed_at)
                    SELECT v_uid, t, CASE WHEN tp.by_alias THEN 'ALIAS_MATCH' WHEN tp.all_exact THEN 'EXACT_MATCH' ELSE 'MANUALLY_MAPPED' END,
                           1.00, 'SYLLABUS_MAP', p_actor_id, now()
                      FROM unnest(v_targets) t;
                    v_maps := v_maps + cardinality(v_targets);
                    v_units := v_units + 1;
                END LOOP;
                IF NOT EXISTS (SELECT 1 FROM public.exam_syllabus_nodes WHERE parent_node_id = v_sid) THEN
                    RAISE EXCEPTION 'SYLLABUS_MAP: the section "%" has no mapped master topic left (all ignored); the pattern would not add up', ss.v ->> 'name' USING ERRCODE = 'P0001';
                END IF;
            END LOOP;
        END LOOP;
        -- the selection process as a DRAFT set (138; candidates see it only once published)
        IF jsonb_typeof(s.payload -> 'selection_process') = 'array' AND jsonb_array_length(s.payload -> 'selection_process') > 0 THEN
            v_res := public.fn_selection_stages_save_draft(s.exam_id, s.exam_cycle_id, s.payload -> 'selection_process',
                                                           s.payload ->> 'source_url', NULLIF(s.payload ->> 'as_of', '')::date, p_actor_id, p_actor_email);
            v_stages := (v_res ->> 'stages')::integer;
        END IF;
        v_res := jsonb_build_object('version_id', v_ver.id, 'version_number', v_ver.version_number, 'papers', v_papers, 'sections', v_sections,
                                    'units', v_units, 'mappings', v_maps, 'selection_stages', v_stages);
    END IF;

    UPDATE public.syllabus_map_sessions SET status = 'IMPORTED', imported_version_id = (v_res ->> 'version_id')::uuid, result = v_res, updated_at = now()
     WHERE id = p_session_id;
    PERFORM public.fn_syllabus_map__audit(p_actor_id, p_actor_email, 'SYLLABUS_MAP_IMPORT', 'syllabus_map_session', p_session_id,
        v_res || jsonb_build_object('contract', s.contract, 'payload_sha256', s.payload_sha256));
    RETURN v_res;
END
$fn$;
