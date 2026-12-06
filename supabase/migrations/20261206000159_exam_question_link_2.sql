-- =====================================================================================================================
-- 159 EXAM-QUESTION-LINK-1 Step 1, migration 2 of 2 (owner decision #91): ONLY after the backfill is verified.
--   1. questions.exam_id NOT NULL — refuses while any question has no exam (run the backfill first).
--   2. fn_exam_syllabus_read_model — the LIVE body (md5 2b942c489f0ec5ae94e5fad94d4a2da8 = 155) with the two question
--      counts (per node and totals) limited to the exam's OWN questions (q.exam_id = p_exam_id). Before: every published
--      question on a mapped topic, whatever exam it was written for. SECURITY DEFINER, search_path and grants unchanged.
-- Order: 158 → backfill (verified) → 159 → push the code that reads exam_id.
-- Rollback: docs/database/rollback/159_rollback.sql. No BEGIN / COMMIT (the runner owns the transaction).
-- Gates: EXAM-QUESTION-LINK (offline) + the read-model live gates (scripts/live/test_test_content_155.cjs and the
--        other fn_exam_syllabus_read_model gates).
-- =====================================================================================================================

DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261206000158_exam_question_link_1.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'EXAM_QUESTION_LINK_159_PREFLIGHT: 158 is not applied';
    END IF;
    IF EXISTS (SELECT 1 FROM public.questions WHERE exam_id IS NULL) THEN
        RAISE EXCEPTION 'EXAM_QUESTION_LINK_159_PREFLIGHT: % question(s) have no exam — run and verify the backfill first', (SELECT count(*) FROM public.questions WHERE exam_id IS NULL);
    END IF;
    IF (SELECT is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'questions' AND column_name = 'exam_id') = 'NO' THEN
        RAISE EXCEPTION 'EXAM_QUESTION_LINK_159_PREFLIGHT: 159 is already applied';
    END IF;
    IF md5(pg_get_functiondef('public.fn_exam_syllabus_read_model(uuid,uuid)'::regprocedure)) <> '2b942c489f0ec5ae94e5fad94d4a2da8' THEN
        RAISE EXCEPTION 'EXAM_QUESTION_LINK_159_PREFLIGHT: fn_exam_syllabus_read_model is not the definition 159 was written against';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1. every question has its exam
ALTER TABLE public.questions ALTER COLUMN exam_id SET NOT NULL;

-- ------------------------------------------------------------------ 2. exam pages count the exam's own questions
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
          WHERE q.status = 'published' AND q.exam_id = p_exam_id  -- 159 EXAM-QUESTION-LINK-1: this exam's questions only
            AND q.canonical_topic_id IN (SELECT topic_id FROM t) GROUP BY 1),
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
           'published_questions', COALESCE(sum((SELECT count(*) FROM public.questions q WHERE q.canonical_topic_id = x.topic_id AND q.status = 'published' AND q.exam_id = p_exam_id)), 0),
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

DO $proof$
DECLARE
    src text := (SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_exam_syllabus_read_model(uuid,uuid)'::regprocedure);
BEGIN
    IF (SELECT is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'questions' AND column_name = 'exam_id') <> 'NO'
       OR (length(src) - length(replace(src, 'q.exam_id = p_exam_id', ''))) / length('q.exam_id = p_exam_id') <> 2
       OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_exam_syllabus_read_model(uuid,uuid)'::regprocedure) THEN
        RAISE EXCEPTION 'EXAM_QUESTION_LINK_159_PROOF: NOT NULL / the exam-scoped counts are not in place';
    END IF;
END
$proof$;
