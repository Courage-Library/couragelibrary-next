-- =====================================================================================================================
-- 166 QA-FIXTURE-TOPIC (owner decision E1, 2026-12-10; LIVE-REAL-ROW-WRITES before CONTENT-PURGE-1).
-- The owner deletes every question and mock (CONTENT-PURGE-1). Live gates and journeys therefore build their OWN
-- questions. A fixture question needs a topic, and the QA exam (qa-syllabus-test, migration 081; category internal) takes
-- questions only on a topic marked metadata.source = QA_FIXTURE (158). Creating such a topic inside a gate is a taxonomy
-- write that holds the advisory lock `taxonomy-scope:<parent>` for the whole gate transaction, so it is unsafe in the
-- shards that run in parallel (dbfree / security / journeys; CI-SUPPORT C-19).
-- This migration adds ONE permanent fixture topic, like 081's permanent QA exam:
--   * node_type TOPIC under the SUBJECT `quantitative-aptitude` (the same parent as the per-run fixtures of
--     scripts/live/_qa-run-fixture.cjs). NO new subject: a subject is projected into public.subjects, which anon and
--     students list;
--   * is_internal = true (CA-7, 122: usable for question mapping, never a lesson / course / public page / sitemap node);
--   * slug qa-fixture-run-permanent-bank: the `qa-fixture-run-` prefix is what every admin listing of the tree already
--     excludes (lib/qa/fixtures.ts QA_RUN_SLUG_LIKE, gate QA-FIXTURE-EXCLUSION);
--   * metadata { source: QA_FIXTURE, permanent: true }. The per-run sweeper and deleteRunTopics delete only
--     source = QA_FIXTURE_RUN rows, so they never touch this node.
-- No questions, lessons or syllabus rows are added: gates import their questions under this topic inside their own
-- rolled-back transactions; journeys commit theirs and delete them in their cleanup.
-- No function, grant, RLS or SECURITY DEFINER change. Types: unchanged (data only).
-- Idempotent refusal: a second apply finds the slug and stops.
-- =====================================================================================================================
DO $qa_fixture_topic$
DECLARE
    v_parent uuid;
    v_id uuid;
BEGIN
    IF EXISTS (SELECT 1 FROM public.canonical_taxonomy_nodes WHERE slug = 'qa-fixture-run-permanent-bank') THEN
        RAISE EXCEPTION 'QA_FIXTURE_TOPIC_166: the permanent QA fixture topic already exists';
    END IF;
    SELECT id INTO v_parent FROM public.canonical_taxonomy_nodes
     WHERE hierarchy_path = 'quantitative-aptitude' AND node_type = 'SUBJECT' AND is_active;
    IF v_parent IS NULL THEN
        RAISE EXCEPTION 'QA_FIXTURE_TOPIC_166: the subject quantitative-aptitude is missing or inactive';
    END IF;
    INSERT INTO public.canonical_taxonomy_nodes (parent_id, node_type, name, slug, is_internal, metadata)
    VALUES (v_parent, 'TOPIC', 'QA Fixture Question Bank (live gates)', 'qa-fixture-run-permanent-bank', true,
            '{"source":"QA_FIXTURE","permanent":true,"migration":"166"}'::jsonb)
    RETURNING id INTO v_id;
END
$qa_fixture_topic$;

-- proof: exactly one permanent fixture node, internal, QA_FIXTURE, projected as an active topic (what
-- fn_import_question_drafts checks: QF_TOPIC_NOT_FOUND otherwise), with no lesson, question, syllabus mapping or child
DO $proof$
DECLARE
    v_n int;
    v_id uuid;
BEGIN
    SELECT count(*), min(id::text)::uuid INTO v_n, v_id FROM public.canonical_taxonomy_nodes
     WHERE slug = 'qa-fixture-run-permanent-bank' AND node_type = 'TOPIC' AND is_internal AND is_active
       AND metadata->>'source' = 'QA_FIXTURE';
    IF v_n <> 1 THEN RAISE EXCEPTION 'QA_FIXTURE_TOPIC_166_PROOF: expected 1 permanent fixture topic, found %', v_n; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.topics WHERE id = v_id AND is_active) THEN
        RAISE EXCEPTION 'QA_FIXTURE_TOPIC_166_PROOF: the fixture topic is not projected as an active topic';
    END IF;
    IF EXISTS (SELECT 1 FROM public.canonical_taxonomy_nodes WHERE parent_id = v_id)
       OR EXISTS (SELECT 1 FROM public.questions WHERE canonical_topic_id = v_id)
       OR EXISTS (SELECT 1 FROM public.exam_syllabus_canonical_mappings WHERE canonical_node_id = v_id) THEN
        RAISE EXCEPTION 'QA_FIXTURE_TOPIC_166_PROOF: the fixture topic must start with no child, question or mapping';
    END IF;
END
$proof$;
