-- =====================================================================================================================
-- DRAFT rollback for ADMIN-DATA-1 (NNN_draft_admin_data_1.sql). Becomes docs/database/rollback/NNN_rollback.sql at release.
-- ROLLBACK-CHAIN: run first: every migration applied after NNN (none at draft time).
-- Drops fn_category_delete and the four exam_cycles columns with their CHECKs. Idempotent (IF EXISTS).
-- DATA WARNING: values typed into admit card / result / official notice / number of posts are LOST. Take a backup first
-- (node scripts/db/backup.cjs pre-rollback-NNN --resilient). A category deleted through fn_category_delete is NOT restored
-- by this rollback: its full row is in admin_audit_logs (EXAM_CATEGORY_DELETE old_value) for a manual re-insert.
-- Run through scripts/db/apply-migration.cjs (no BEGIN / COMMIT here).
-- =====================================================================================================================

DROP FUNCTION IF EXISTS public.fn_exam_cycle_save(uuid, uuid, jsonb, uuid, text);
DROP FUNCTION IF EXISTS public.fn_category_delete(uuid, text, uuid, text);

ALTER TABLE public.exam_cycles DROP CONSTRAINT IF EXISTS exam_cycles_notice_url_https;
ALTER TABLE public.exam_cycles DROP CONSTRAINT IF EXISTS exam_cycles_admit_card_before_exam;
ALTER TABLE public.exam_cycles DROP CONSTRAINT IF EXISTS exam_cycles_result_after_exam;
ALTER TABLE public.exam_cycles DROP CONSTRAINT IF EXISTS exam_cycles_total_vacancies_nonneg;
ALTER TABLE public.exam_cycles DROP COLUMN IF EXISTS total_vacancies;
ALTER TABLE public.exam_cycles DROP COLUMN IF EXISTS official_notice_url;
ALTER TABLE public.exam_cycles DROP COLUMN IF EXISTS result_date;
ALTER TABLE public.exam_cycles DROP COLUMN IF EXISTS admit_card_date;

DO $proof$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname IN ('fn_category_delete', 'fn_exam_cycle_save'))
       OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'exam_cycles'
                     AND column_name IN ('admit_card_date', 'result_date', 'official_notice_url', 'total_vacancies')) THEN
        RAISE EXCEPTION 'ADMIN_DATA_1_ROLLBACK_PROOF: something is left';
    END IF;
END
$proof$;
