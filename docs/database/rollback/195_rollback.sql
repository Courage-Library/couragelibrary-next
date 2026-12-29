-- =====================================================================================================================
-- Rollback for 20261230000195_ca_sync_run_log.sql (CA-8.1). Only on an owner / architect instruction.
-- Drops ca_sync_items and ca_sync_runs. DATA: the run log only (counts and codes; no content). The DRAFT articles that
-- runs created stay in current_affairs_* (they are content; a reviewer archives any that should go).
-- Roll the CA-8.1 code back FIRST (or set both CA_SYNC_ENABLED switches to anything but "true"): with a switch on, the
-- route would answer ABORTED (CONFIG) on every run while the tables are missing. With both off nothing reads them.
-- ROLLBACK-CHAIN: run first: none
-- =====================================================================================================================
DROP TABLE IF EXISTS public.ca_sync_items;
DROP TABLE IF EXISTS public.ca_sync_runs;
