-- =====================================================================================================================
-- Rollback for 171 KNOWLEDGE-APPROVE-FROM-STATE (supabase/migrations/20261213000171_knowledge_approve_from_state.sql).
-- ROLLBACK-CHAIN: run first: none
-- Removes exactly what the migration added; nothing else existed before it. Saved review checks are lost (they are
-- only an approval aid; approvals already made and their EXAM_KNOWLEDGE_APPROVE audit rows stay). The app code that
-- calls these functions must be reverted first. Run through scripts/db/apply-migration.cjs (no BEGIN / COMMIT here).
-- =====================================================================================================================
DROP FUNCTION IF EXISTS public.fn_exam_doc_approve(uuid, uuid, uuid, text);
DROP FUNCTION IF EXISTS public.fn_exam_doc_review_check_set(uuid, uuid, text[], boolean, boolean);
DROP TABLE IF EXISTS public.exam_doc_review_checks;
