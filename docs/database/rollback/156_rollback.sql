-- =====================================================================================================================
-- Rollback for 155 FEEDBACK-1 (supabase/migrations/20261204000155_visitor_feedback.sql).
-- ROLLBACK-CHAIN: run first: none
-- Refuses while visitor_feedback holds rows: those are real visitor answers — export them first (or delete them on
-- purpose), then run this. Otherwise drops the table (its indexes, constraints and grants go with it). Nothing else
-- was created by 155.
-- Run inside ONE transaction (no BEGIN / COMMIT here); the ledger row is handled per MIGRATION_RUNBOOK.md.
-- =====================================================================================================================

DO $rb$
DECLARE
    v_rows boolean := false;
BEGIN
    IF to_regclass('public.visitor_feedback') IS NOT NULL THEN
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.visitor_feedback)' INTO v_rows;
    END IF;
    IF v_rows THEN
        RAISE EXCEPTION 'ROLLBACK_155: visitor_feedback has rows; export or delete them first';
    END IF;
END
$rb$;

DROP TABLE IF EXISTS public.visitor_feedback;
