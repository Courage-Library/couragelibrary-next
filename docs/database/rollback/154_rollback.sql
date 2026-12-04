-- =====================================================================================================================
-- Rollback for 154 EXAM-INTAKE-1 E1 (supabase/migrations/20261204000154_exam_intake_e1.sql).
-- ROLLBACK-CHAIN: run first: none
-- Refuses while data 154 made exists (contract-4 subject pastes, EXAM_INTAKE master outlines, mapping positions): those
-- are real decisions — handle them first (the message says which). Otherwise drops the new functions, the guard trigger
-- and the new columns, restores the two CHECK constraints and the three functions to their exact pre-154 definitions
-- (md5 e66f97ba… / 4ed74a4d… / 1de3c8cc…). Exam-intake DRAFT versions opened by
-- fn_syllabus_exam_draft_open stay (ordinary DRAFT versions; archive or delete them in the editor).
-- Run inside ONE transaction (no BEGIN / COMMIT here); the ledger row is handled per MIGRATION_RUNBOOK.md.
-- =====================================================================================================================

DO $rb$
DECLARE
    v_pos boolean := false;
BEGIN
    IF EXISTS (SELECT 1 FROM public.syllabus_intake_sessions WHERE contract_version = 4) THEN
        RAISE EXCEPTION 'ROLLBACK_154: subject pastes (contract 4) exist; discard / delete them first';
    END IF;
    IF EXISTS (SELECT 1 FROM public.taxonomy_node_outlines WHERE source = 'EXAM_INTAKE') THEN
        RAISE EXCEPTION 'ROLLBACK_154: master outlines with source EXAM_INTAKE exist; re-source or clear them first';
    END IF;
    -- dynamic: this rollback also runs (as a chain prerequisite of 138) on a database where 154 is not applied
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'exam_syllabus_canonical_mappings' AND column_name = 'position') THEN
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.exam_syllabus_canonical_mappings WHERE position IS NOT NULL)' INTO v_pos;
    END IF;
    IF v_pos THEN
        RAISE EXCEPTION 'ROLLBACK_154: mappings with a position exist (an exam-intake import); remove that draft first';
    END IF;
END
$rb$;

DROP TRIGGER IF EXISTS trg_guard_exam_intake_items ON public.syllabus_intake_items;
DROP FUNCTION IF EXISTS public.fn_guard_exam_intake_items();
DROP TRIGGER IF EXISTS trg_guard_exam_intake_sessions ON public.syllabus_intake_sessions;
DROP FUNCTION IF EXISTS public.fn_guard_exam_intake_sessions();
DROP FUNCTION IF EXISTS public.fn_syllabus_exam_intake_import(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.fn_syllabus_exam_intake_summary(uuid);
DROP FUNCTION IF EXISTS public.fn_syllabus_exam_intake_set_outline_action(uuid, text, uuid, text);
DROP FUNCTION IF EXISTS public.fn_syllabus_exam_intake_create(uuid, uuid, uuid, jsonb, jsonb, uuid, text);
DROP FUNCTION IF EXISTS public.fn_syllabus_exam_draft_open(uuid, uuid, text, jsonb, uuid, text);
DROP FUNCTION IF EXISTS public.fn_taxonomy_node_used_by(uuid);

ALTER TABLE public.syllabus_intake_items DROP CONSTRAINT IF EXISTS chk_intake_item_outline_level;
ALTER TABLE public.syllabus_intake_items DROP CONSTRAINT IF EXISTS chk_intake_item_outline_action;
ALTER TABLE public.syllabus_intake_items DROP COLUMN IF EXISTS outline_action, DROP COLUMN IF EXISTS outline;
ALTER TABLE public.syllabus_intake_sessions DROP CONSTRAINT chk_intake_session_contract;
ALTER TABLE public.syllabus_intake_sessions ADD CONSTRAINT chk_intake_session_contract CHECK (
    (contract_version = 2 AND source_url IS NOT NULL AND as_of_date IS NOT NULL)
    OR (contract_version = 3 AND based_on IS NOT NULL));
DROP INDEX IF EXISTS public.idx_intake_sessions_target;
ALTER TABLE public.syllabus_intake_sessions DROP COLUMN IF EXISTS target_paper_node_id, DROP COLUMN IF EXISTS target_version_id,
    DROP COLUMN IF EXISTS subject_node_id;
ALTER TABLE public.exam_syllabus_canonical_mappings DROP COLUMN IF EXISTS position;
ALTER TABLE public.taxonomy_node_outlines DROP CONSTRAINT taxonomy_node_outlines_source_check;
ALTER TABLE public.taxonomy_node_outlines ADD CONSTRAINT taxonomy_node_outlines_source_check
    CHECK (source IN ('MASTER_INTAKE', 'MIGRATED_FROM_EXAM', 'OWNER'));

CREATE OR REPLACE FUNCTION public.fn_exam_course_outline(p_exam_id uuid, p_exam_cycle_id uuid DEFAULT NULL::uuid, p_language text DEFAULT 'en'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE
    v_cycle   uuid;
    v_found   boolean;
    v_out     jsonb;
BEGIN
    IF p_language IS NULL OR p_language NOT IN ('en', 'hi') THEN
        RAISE EXCEPTION 'COURSE: language must be en or hi' USING ERRCODE = '22023';
    END IF;
    -- the cycle: the requested one when it has a published syllabus, else the exam-wide one, else the latest published
    SELECT exam_cycle_id, true INTO v_cycle, v_found
      FROM public.exam_syllabus_versions
     WHERE exam_id = p_exam_id AND status = 'PUBLISHED' AND is_active
     ORDER BY (exam_cycle_id IS NOT DISTINCT FROM p_exam_cycle_id) DESC, (exam_cycle_id IS NULL) DESC, published_at DESC
     LIMIT 1;
    IF NOT coalesce(v_found, false) THEN
        RETURN jsonb_build_object('state', 'NO_SYLLABUS', 'exam_id', p_exam_id, 'exam_cycle_id', NULL, 'language', p_language,
                                  'chapters', '[]'::jsonb, 'totals', NULL);
    END IF;

    WITH RECURSIVE
    vs AS (SELECT id, tier FROM public.exam_syllabus_versions
            WHERE exam_id = p_exam_id AND status = 'PUBLISHED' AND is_active AND exam_cycle_id IS NOT DISTINCT FROM v_cycle),
    units AS (SELECT n.id, n.weightage_tier, n.expected_questions_min, n.expected_questions_max
                FROM public.exam_syllabus_nodes n JOIN vs ON vs.id = n.syllabus_version_id),
    mapped AS (SELECT DISTINCT mp.canonical_node_id AS node_id, mp.syllabus_node_id
                 FROM public.exam_syllabus_canonical_mappings mp JOIN units u ON u.id = mp.syllabus_node_id
                WHERE mp.canonical_node_id IS NOT NULL),
    -- the mapped nodes and every active descendant (an L2 mapping covers its L3 / L4)
    covered AS (
        SELECT m.node_id AS id, m.syllabus_node_id, 0 AS depth FROM mapped m
        UNION
        SELECT c.id, cv.syllabus_node_id, cv.depth + 1
          FROM public.canonical_taxonomy_nodes c JOIN covered cv ON c.parent_id = cv.id
         WHERE c.is_active AND cv.depth < 3),
    lessons AS (SELECT s.*, (SELECT array_agg(DISTINCT cv.syllabus_node_id) FROM covered cv WHERE cv.id = s.node_id) AS via
                  FROM public.fn_servable_node_lessons() s
                 WHERE s.node_id IN (SELECT id FROM covered)),
    chapter_weight AS (
        SELECT l.topic_id,
               (array_agg(u.weightage_tier ORDER BY array_position(ARRAY['HIGH_YIELD', 'CORE', 'MODERATE', 'LOW', 'OPTIONAL'], u.weightage_tier)) FILTER (WHERE u.weightage_tier IS NOT NULL))[1] AS weightage_tier,
               max(u.expected_questions_max) AS expected_questions_max
          FROM (SELECT DISTINCT topic_id, unnest(via) AS unit_id FROM lessons) l
          JOIN units u ON u.id = l.unit_id
         GROUP BY l.topic_id),
    chapters AS (
        SELECT t.id AS topic_id, t.name, t.slug, t.display_order AS topic_order, s.id AS subject_id, s.name AS subject_name,
               coalesce(s.display_order, 0) AS subject_order,
               jsonb_agg(jsonb_build_object(
                   'document_id', l.document_id, 'slug', l.canonical_slug, 'node_id', l.node_id, 'node_type', l.node_type,
                   'name', nd.name, 'position', l.chapter_position, 'hi_available', l.hi_current,
                   'available_in_language', (p_language = 'en' OR l.hi_current))
                 ORDER BY l.chapter_position) AS lessons,
               count(*)::int AS n
          FROM lessons l
          JOIN public.canonical_taxonomy_nodes t ON t.id = l.topic_id
          JOIN public.canonical_taxonomy_nodes nd ON nd.id = l.node_id
          LEFT JOIN public.canonical_taxonomy_nodes s ON s.id = t.root_subject_id
         GROUP BY t.id, t.name, t.slug, t.display_order, s.id, s.name, s.display_order)
    SELECT jsonb_build_object(
             'state', 'AVAILABLE', 'exam_id', p_exam_id, 'exam_cycle_id', v_cycle, 'language', p_language,
             'versions', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'tier', tier) ORDER BY tier NULLS FIRST), '[]'::jsonb) FROM vs),
             'chapters', coalesce((SELECT jsonb_agg(jsonb_build_object(
                     'topic_id', c.topic_id, 'name', c.name, 'slug', c.slug, 'subject_id', c.subject_id, 'subject_name', c.subject_name,
                     'weightage_tier', w.weightage_tier, 'expected_questions_max', w.expected_questions_max, 'lessons', c.lessons)
                   ORDER BY c.subject_order, c.subject_name, c.topic_order, c.name, c.topic_id)
                 FROM chapters c LEFT JOIN chapter_weight w ON w.topic_id = c.topic_id), '[]'::jsonb),
             'totals', jsonb_build_object(
                 'mapped_nodes', (SELECT count(DISTINCT node_id) FROM mapped),
                 'covered_nodes', (SELECT count(DISTINCT id) FROM covered),
                 'chapters', (SELECT count(*) FROM chapters),
                 'lessons', (SELECT count(*) FROM lessons),
                 'lessons_in_language', (SELECT count(*) FROM lessons WHERE p_language = 'en' OR hi_current)))
      INTO v_out;
    RETURN v_out;
END
$function$;

CREATE OR REPLACE FUNCTION public.fn_exam_syllabus_read_model(p_exam_id uuid, p_exam_cycle_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v public.exam_syllabus_versions;
  v_nodes jsonb;
  v_totals jsonb;
BEGIN
  -- the cycle's own published version, else the exam-wide one (no cycle), else the latest published version;
  -- CA-2: with several tiers, the all-tiers version (tier NULL) first, then the lowest tier
  SELECT * INTO v FROM public.exam_syllabus_versions
   WHERE exam_id = p_exam_id AND status = 'PUBLISHED' AND is_active
   ORDER BY (exam_cycle_id IS NOT DISTINCT FROM p_exam_cycle_id) DESC, (exam_cycle_id IS NULL) DESC, (tier IS NULL) DESC, tier, published_at DESC
   LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'NO_SYLLABUS', 'exam_id', p_exam_id, 'version', NULL, 'nodes', '[]'::jsonb, 'totals', NULL);
  END IF;

  WITH RECURSIVE
  n AS (SELECT * FROM public.exam_syllabus_nodes WHERE syllabus_version_id = v.id),
  m AS (SELECT mp.syllabus_node_id, mp.topic_id, mp.canonical_node_id AS node_id, mp.canonical_node_type AS node_type, mp.mapping_weight
          FROM public.exam_syllabus_canonical_mappings mp JOIN n ON n.id = mp.syllabus_node_id
         WHERE mp.canonical_node_id IS NOT NULL),
  t AS (SELECT DISTINCT topic_id FROM m),
  -- derived from live rows only (no defaults, no estimates)
  tq AS (SELECT q.canonical_topic_id AS topic_id, count(*)::int AS c FROM public.questions q
          WHERE q.status = 'published' AND q.canonical_topic_id IN (SELECT topic_id FROM t) GROUP BY 1),
  -- servable = LearningResolverService.isServableDocumentRow: document PUBLISHED, its current published version
  -- is_published and review_status PUBLISHED, unit active; CA-5: + node lessons (fn_servable_node_lessons), each
  -- counted under its master chapter (its TOPIC)
  td AS (SELECT x.topic_id, count(*)::int AS c FROM (
           SELECT u.topic_id FROM public.learning_documents d
             JOIN public.learning_units u ON u.id = d.learning_unit_id
             JOIN public.document_versions dv ON dv.id = d.current_published_version_id
            WHERE d.status = 'PUBLISHED' AND dv.is_published AND dv.review_status = 'PUBLISHED' AND u.is_active
           UNION ALL
           SELECT s.topic_id FROM public.fn_servable_node_lessons() s) x
          WHERE x.topic_id IN (SELECT topic_id FROM t) GROUP BY 1),
  closure(anc, des) AS (
    SELECT id, id FROM n
    UNION ALL
    SELECT c.anc, n.id FROM closure c JOIN n ON n.parent_node_id = c.des),
  sub AS (
    SELECT x.anc, count(*)::int AS topics, COALESCE(sum(tq.c), 0)::int AS published_questions,
           COALESCE(sum(td.c), 0)::int AS servable_documents,
           count(*) FILTER (WHERE tq.c > 0)::int AS topics_with_questions,
           count(*) FILTER (WHERE td.c > 0)::int AS topics_with_documents
      FROM (SELECT DISTINCT c.anc, m.topic_id FROM closure c JOIN m ON m.syllabus_node_id = c.des) x
      LEFT JOIN tq ON tq.topic_id = x.topic_id
      LEFT JOIN td ON td.topic_id = x.topic_id
     GROUP BY x.anc),
  topics_json AS (
    SELECT m.syllabus_node_id,
           jsonb_agg(jsonb_build_object('topic_id', c.id, 'name', c.name, 'slug', c.slug, 'subject_id', c.root_subject_id,
                                        'node_id', m.node_id, 'node_type', m.node_type, 'node_name', nd.name,
                                        'weight', m.mapping_weight, 'published_questions', COALESCE(tq.c, 0),
                                        'servable_documents', COALESCE(td.c, 0)) ORDER BY c.name, nd.name) AS topics
      FROM m JOIN public.canonical_taxonomy_nodes c ON c.id = m.topic_id
      JOIN public.canonical_taxonomy_nodes nd ON nd.id = m.node_id
      LEFT JOIN tq ON tq.topic_id = m.topic_id
      LEFT JOIN td ON td.topic_id = m.topic_id
     GROUP BY m.syllabus_node_id)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', n.id, 'parent_id', n.parent_node_id, 'kind', n.node_kind, 'title', n.raw_title, 'slug', n.raw_slug,
           'description', n.description, 'order', n.display_order, 'depth', n.node_depth,
           'weightage_tier', n.weightage_tier, 'expected_questions_min', n.expected_questions_min,
           'expected_questions_max', n.expected_questions_max, 'is_mandatory', n.is_mandatory,
           'topics', COALESCE(tj.topics, '[]'::jsonb),
           'counts', jsonb_build_object(
             'topics', COALESCE(s.topics, 0), 'published_questions', COALESCE(s.published_questions, 0),
             'servable_documents', COALESCE(s.servable_documents, 0),
             'topics_with_questions', COALESCE(s.topics_with_questions, 0),
             'topics_with_documents', COALESCE(s.topics_with_documents, 0)))
         ORDER BY n.node_depth, n.display_order, n.raw_title), '[]'::jsonb)
    INTO v_nodes
    FROM n LEFT JOIN sub s ON s.anc = n.id LEFT JOIN topics_json tj ON tj.syllabus_node_id = n.id;

  SELECT jsonb_build_object(
           'nodes', (SELECT count(*) FROM public.exam_syllabus_nodes WHERE syllabus_version_id = v.id),
           'topics', count(*),
           'published_questions', COALESCE(sum((SELECT count(*) FROM public.questions q WHERE q.canonical_topic_id = x.topic_id AND q.status = 'published')), 0),
           'servable_documents', COALESCE(sum((SELECT count(*) FROM public.learning_documents d
                                                 JOIN public.learning_units u ON u.id = d.learning_unit_id
                                                 JOIN public.document_versions dv ON dv.id = d.current_published_version_id
                                                WHERE u.topic_id = x.topic_id AND d.status = 'PUBLISHED' AND dv.is_published
                                                  AND dv.review_status = 'PUBLISHED' AND u.is_active)
                                              + (SELECT count(*) FROM public.fn_servable_node_lessons() s WHERE s.topic_id = x.topic_id)), 0))
    INTO v_totals
    FROM (SELECT DISTINCT mp.topic_id
            FROM public.exam_syllabus_canonical_mappings mp
            JOIN public.exam_syllabus_nodes x ON x.id = mp.syllabus_node_id
           WHERE x.syllabus_version_id = v.id AND mp.canonical_node_id IS NOT NULL) x;

  RETURN jsonb_build_object(
    'state', 'AVAILABLE', 'exam_id', p_exam_id,
    'version', jsonb_build_object('id', v.id, 'version_number', v.version_number, 'version_tag', v.version_tag,
                                  'exam_cycle_id', v.exam_cycle_id, 'tier', v.tier, 'published_at', v.published_at),
    'nodes', v_nodes, 'totals', v_totals);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_taxonomy_outline_set(p_node_id uuid, p_items text[], p_source text, p_actor_id uuid, p_actor_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
    v_node public.canonical_taxonomy_nodes%ROWTYPE;
    v_old  public.taxonomy_node_outlines%ROWTYPE;
BEGIN
    IF p_actor_email IS NULL OR btrim(p_actor_email) = '' THEN RAISE EXCEPTION 'TAXONOMY_OUTLINE: an actor is required' USING ERRCODE = '22023'; END IF;
    IF p_source IS NULL OR p_source NOT IN ('MASTER_INTAKE', 'MIGRATED_FROM_EXAM', 'OWNER') THEN
        RAISE EXCEPTION 'TAXONOMY_OUTLINE: unknown source %', p_source USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_node FROM public.canonical_taxonomy_nodes WHERE id = p_node_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'TAXONOMY_OUTLINE: node not found' USING ERRCODE = 'P0002'; END IF;
    IF v_node.node_type NOT IN ('TOPIC', 'SUBTOPIC') THEN RAISE EXCEPTION 'TAXONOMY_OUTLINE: only a topic or a subtopic has an outline' USING ERRCODE = '22023'; END IF;
    IF NOT v_node.is_active OR v_node.is_internal THEN RAISE EXCEPTION 'TAXONOMY_OUTLINE: the node is inactive or internal' USING ERRCODE = '22023'; END IF;

    SELECT * INTO v_old FROM public.taxonomy_node_outlines WHERE node_id = p_node_id FOR UPDATE;

    -- NULL / empty = remove the outline
    IF p_items IS NULL OR cardinality(p_items) = 0 THEN
        IF v_old.node_id IS NULL THEN RETURN jsonb_build_object('node_id', p_node_id, 'changed', false, 'lines', 0); END IF;
        DELETE FROM public.taxonomy_node_outlines WHERE node_id = p_node_id;
        INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value)
        VALUES (p_actor_id, p_actor_email, 'TAXONOMY_OUTLINE_CLEAR', 'canonical_taxonomy_node', p_node_id,
                jsonb_build_object('items', to_jsonb(v_old.items), 'source', v_old.source), NULL);
        RETURN jsonb_build_object('node_id', p_node_id, 'changed', true, 'lines', 0);
    END IF;

    IF NOT public.fn_outline_lines_valid(p_items) THEN
        RAISE EXCEPTION 'TAXONOMY_OUTLINE: 1–30 lines, each 1–200 characters, trimmed, on one line, no duplicate line' USING ERRCODE = '22023';
    END IF;
    -- idempotent: the same lines again change nothing and write no audit row
    IF v_old.node_id IS NOT NULL AND v_old.items = p_items THEN
        RETURN jsonb_build_object('node_id', p_node_id, 'changed', false, 'lines', cardinality(p_items));
    END IF;

    INSERT INTO public.taxonomy_node_outlines (node_id, node_type, items, source, updated_at, updated_by, updated_by_email)
    VALUES (p_node_id, v_node.node_type, p_items, p_source, now(), p_actor_id, p_actor_email)
    ON CONFLICT (node_id) DO UPDATE SET items = EXCLUDED.items, source = EXCLUDED.source, updated_at = now(),
                                        updated_by = EXCLUDED.updated_by, updated_by_email = EXCLUDED.updated_by_email;
    INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value)
    VALUES (p_actor_id, p_actor_email, 'TAXONOMY_OUTLINE_SET', 'canonical_taxonomy_node', p_node_id,
            CASE WHEN v_old.node_id IS NULL THEN NULL ELSE jsonb_build_object('items', to_jsonb(v_old.items), 'source', v_old.source) END,
            jsonb_build_object('items', to_jsonb(p_items), 'source', p_source));
    RETURN jsonb_build_object('node_id', p_node_id, 'changed', true, 'lines', cardinality(p_items));
END
$function$;
