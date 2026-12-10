-- =====================================================================================================================
-- Rollback for 166 QA-FIXTURE-TOPIC (supabase/migrations/20261210000166_qa_fixture_topic.sql).
-- ROLLBACK-CHAIN: run first: none
-- Deletes the one permanent QA fixture topic. Refuses while anything still points at it (a committed journey question
-- that was not cleaned up, a child node, a syllabus mapping): clean those first (scripts/e2e cleanup / sweeper).
-- After this rollback the converted live gates and journeys cannot build fixture questions (they fail loudly with
-- "QA fixture topic missing"), so roll it back only together with the gate changes of the same release.
-- Run through scripts/db/apply-migration.cjs (no BEGIN / COMMIT here).
-- =====================================================================================================================
DO $rb166$
DECLARE
    v_id uuid;
BEGIN
    SELECT id INTO v_id FROM public.canonical_taxonomy_nodes
     WHERE slug = 'qa-fixture-run-permanent-bank' AND metadata->>'source' = 'QA_FIXTURE' AND is_internal;
    IF v_id IS NULL THEN RAISE EXCEPTION 'ROLLBACK_166: the permanent QA fixture topic is not there'; END IF;
    IF EXISTS (SELECT 1 FROM public.canonical_taxonomy_nodes WHERE parent_id = v_id)
       OR EXISTS (SELECT 1 FROM public.questions WHERE canonical_topic_id = v_id)
       OR EXISTS (SELECT 1 FROM public.exam_syllabus_canonical_mappings WHERE canonical_node_id = v_id) THEN
        RAISE EXCEPTION 'ROLLBACK_166: refused — the fixture topic still has a child, a question or a mapping';
    END IF;
    DELETE FROM public.canonical_taxonomy_nodes WHERE id = v_id;
END
$rb166$;
