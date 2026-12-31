-- =====================================================================================================================
-- Rollback for 20261231000197_topic_mastery_status.sql (TOPIC-MASTERY-1 TM-1a). Only on an owner / architect instruction.
-- Removes fn_topic_status. DATA: none (197 creates no table, writes no row). The TOPIC_MASTERY_RULES row in
-- premium_system_configs (if the admin has written one) is left as it is: nothing else reads it.
-- The app tolerates the missing function only once TM-1b's reader treats an error as "no status" (the chip and rail steps
-- 2–5 then render nothing, as before). Before TM-1b nothing calls it.
-- ROLLBACK-CHAIN: run first: none
-- =====================================================================================================================
DROP FUNCTION IF EXISTS public.fn_topic_status(uuid[]);
