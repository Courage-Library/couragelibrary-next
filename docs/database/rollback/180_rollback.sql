-- Rollback for 20261220000180_team_overview_read.sql (RBAC-RB, the Team & roles page reads). Only on an owner / architect
-- instruction. 180 is additive: it adds two Owner-only read functions and nothing else. Roll back the RBAC-RB app release
-- FIRST (the page calls these functions; without them it shows its load error, it never falls back to another read).
-- Nothing is written by 180, so nothing is lost. Rolling back 179 / 178 too: run this file before theirs (its functions
-- call fn_is_owner, which 178's rollback drops; not a hard prerequisite — PL/pgSQL bodies are not dependency-tracked).
-- ROLLBACK-CHAIN: run first: none
DROP FUNCTION IF EXISTS public.fn_team_find_account(text);
DROP FUNCTION IF EXISTS public.fn_team_overview();
