-- =====================================================================================================================
-- 155 TEST-CONTENT-PUBLIC-COUNT (owner GO 2026-12-04, options (a) + (b); Current Affairs: "exclude everywhere"):
--   1. fn_exam_syllabus_read_model — ONE lesson set for every count (per node AND totals): lessons on the explicitly
--      mapped nodes (+ their CONCEPT children, 154), never test content (learning_documents.is_test_content), never a
--      Current Affairs lesson (a live feed, not a course lesson). totals.servable_documents = the UNIQUE lessons of that
--      set (before: every servable lesson of a mapped topic — the SSC CGL exam page showed 18 with a test lesson on an
--      unmapped topic; the course showed 16). The exam page lesson number now equals the course's "lessons ready".
--   2. fn_exam_course_outline — a test-content lesson is never part of a public course (Current Affairs stays: the
--      course page drops it itself and shows the live-feed row).
-- fn_servable_node_lessons is unchanged (test content stays SERVED — noindex, CA-7; the perf gate reads one).
-- Body changes only: CREATE OR REPLACE keeps owner, security mode (read model DEFINER, outline INVOKER) and grants.
-- Rollback: docs/database/rollback/155_rollback.sql (the exact 154 definitions). Gate: TEST-CONTENT-155-LIVE.
-- =====================================================================================================================

DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261204000154_exam_intake_e1.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'TEST_CONTENT_155_PREFLIGHT: 154 is not applied';
    END IF;
    IF md5(pg_get_functiondef('public.fn_exam_course_outline(uuid,uuid,text)'::regprocedure)) <> 'dcbc19221086f4a467236df3d4e1937a' THEN
        RAISE EXCEPTION 'TEST_CONTENT_155_PREFLIGHT: public.fn_exam_course_outline(uuid,uuid,text) is not the 154 definition 155 was written against (already applied?)';
    END IF;
    IF md5(pg_get_functiondef('public.fn_exam_syllabus_read_model(uuid,uuid)'::regprocedure)) <> '171744f4444a87004331d4fbf9c80c71' THEN
        RAISE EXCEPTION 'TEST_CONTENT_155_PREFLIGHT: public.fn_exam_syllabus_read_model(uuid,uuid) is not the 154 definition 155 was written against (already applied?)';
    END IF;
    IF NOT has_column_privilege('anon', 'public.learning_documents', 'is_test_content', 'SELECT') THEN
        RAISE EXCEPTION 'TEST_CONTENT_155_PREFLIGHT: anon cannot read learning_documents.is_test_content (the invoker course outline needs it)';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 2. course outline: never a test-content lesson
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
    -- EXAM-INTAKE-1 (154, rule 5): exam_order = (paper, section, unit) display order, used only with a mapping position
    units AS (SELECT n.id, n.weightage_tier, n.expected_questions_min, n.expected_questions_max,
                     ARRAY[coalesce(pp.display_order, 0), coalesce(sp.display_order, 0), coalesce(n.display_order, 0)] AS exam_order
                FROM public.exam_syllabus_nodes n JOIN vs ON vs.id = n.syllabus_version_id
                LEFT JOIN public.exam_syllabus_nodes sp ON sp.id = n.parent_node_id
                LEFT JOIN public.exam_syllabus_nodes pp ON pp.id = sp.parent_node_id),
    mapped AS (SELECT DISTINCT mp.canonical_node_id AS node_id, mp.syllabus_node_id,
                      CASE WHEN mp.position IS NOT NULL THEN u.exam_order || mp.position END AS exam_key
                 FROM public.exam_syllabus_canonical_mappings mp JOIN units u ON u.id = mp.syllabus_node_id
                WHERE mp.canonical_node_id IS NOT NULL),
    -- EXAM-INTAKE-1 (154, owner rule 2): ONLY the explicitly mapped nodes and their active CONCEPT children; a TOPIC
    -- mapping no longer pulls in its subtopics (before 154: every active descendant, depth < 3)
    covered AS (
        SELECT m.node_id AS id, m.syllabus_node_id, m.exam_key FROM mapped m
        UNION
        SELECT c.id, m.syllabus_node_id, m.exam_key
          FROM public.canonical_taxonomy_nodes c JOIN mapped m ON c.parent_id = m.node_id
         WHERE c.is_active AND c.node_type = 'CONCEPT'),
    lessons AS (SELECT s.*, (SELECT array_agg(DISTINCT cv.syllabus_node_id) FROM covered cv WHERE cv.id = s.node_id) AS via,
                       (SELECT min(cv.exam_key) FROM covered cv WHERE cv.id = s.node_id) AS exam_key
                  FROM public.fn_servable_node_lessons() s
                 WHERE s.node_id IN (SELECT id FROM covered)
                   -- TEST-CONTENT-PUBLIC-COUNT (155): a test-content lesson (QA fixture) is never part of a public course
                   AND NOT EXISTS (SELECT 1 FROM public.learning_documents d WHERE d.id = s.document_id AND d.is_test_content)),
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
                 ORDER BY l.exam_key NULLS LAST, l.chapter_position) AS lessons,
               count(*)::int AS n, min(l.exam_key) AS exam_key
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
                   ORDER BY c.exam_key NULLS LAST, c.subject_order, c.subject_name, c.topic_order, c.name, c.topic_id)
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

-- ------------------------------------------------------------------ 1. read model: one lesson set for every count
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
  v_docs int;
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
  -- counted under its master chapter (its TOPIC).
  -- TEST-CONTENT-PUBLIC-COUNT (155, owner 2026-12-04): ONE lesson set for EVERY count (per node AND totals) — node lessons
  -- on the explicitly mapped nodes (+ their CONCEPT children, 154) and legacy unit documents; NEVER test content
  -- (learning_documents.is_test_content) and NEVER a Current Affairs lesson (master path <subject>.current-affairs…: a
  -- live feed, not a course lesson — the course's own rule, lib/learning/course-structure.ts isCurrentAffairsPath)
  xl AS (SELECT d.id AS document_id, u.topic_id FROM public.learning_documents d
           JOIN public.learning_units u ON u.id = d.learning_unit_id
           JOIN public.document_versions dv ON dv.id = d.current_published_version_id
           LEFT JOIN public.canonical_taxonomy_nodes tn ON tn.id = u.topic_id
          WHERE d.status = 'PUBLISHED' AND dv.is_published AND dv.review_status = 'PUBLISHED' AND u.is_active
            AND NOT d.is_test_content AND split_part(coalesce(tn.hierarchy_path, ''), '.', 2) <> 'current-affairs'
         UNION ALL
         SELECT s.document_id, s.topic_id FROM public.fn_servable_node_lessons() s
           JOIN public.learning_documents d ON d.id = s.document_id
           JOIN public.canonical_taxonomy_nodes sn ON sn.id = s.node_id
          WHERE NOT d.is_test_content AND split_part(sn.hierarchy_path, '.', 2) <> 'current-affairs'
            -- EXAM-INTAKE-1 (154, owner rule 2): only lessons on the explicitly mapped nodes (+ their CONCEPT children)
            AND s.node_id IN (SELECT m.node_id FROM m
                              UNION
                              SELECT c.id FROM public.canonical_taxonomy_nodes c JOIN m ON c.parent_id = m.node_id
                               WHERE c.is_active AND c.node_type = 'CONCEPT')),
  td AS (SELECT xl.topic_id, count(*)::int AS c FROM xl WHERE xl.topic_id IN (SELECT topic_id FROM t) GROUP BY 1),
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
         ORDER BY n.node_depth, n.display_order, n.raw_title), '[]'::jsonb),
         -- 155: the exam's lesson number = the UNIQUE lessons of the same set (= the course's "lessons ready")
         (SELECT count(DISTINCT xl.document_id)::int FROM xl WHERE xl.topic_id IN (SELECT topic_id FROM t))
    INTO v_nodes, v_docs
    FROM n LEFT JOIN sub s ON s.anc = n.id LEFT JOIN topics_json tj ON tj.syllabus_node_id = n.id;

  SELECT jsonb_build_object(
           'nodes', (SELECT count(*) FROM public.exam_syllabus_nodes WHERE syllabus_version_id = v.id),
           'topics', count(*),
           'published_questions', COALESCE(sum((SELECT count(*) FROM public.questions q WHERE q.canonical_topic_id = x.topic_id AND q.status = 'published')), 0),
           -- 155: the same set as the per-node counts (before: every servable lesson of a mapped topic, test content
           -- and unmapped nodes included)
           'servable_documents', COALESCE(v_docs, 0))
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
