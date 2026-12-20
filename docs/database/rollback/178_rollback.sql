-- Rollback for 20261220000178_team_access_model.sql (RBAC-FIX R-A part 1). Only on an owner / architect instruction.
-- 178 is additive and nothing reads it until the R-A app release and 179: roll back the app release and 179 FIRST
-- (179's rollback: its policies and functions call fn_has_permission, which this file drops).
-- Removes every 178 function, trigger and table (roles, memberships, Owner row and catalog go with them; the backup taken
-- before the apply keeps them). app_metadata was never changed, so every account keeps its old role.
-- KEPT on purpose: the TEAM_* rows in admin_audit_logs (append-only by design — AUDIT_LOG_IMMUTABLE).
-- ROLLBACK-CHAIN: run first: 179_rollback.sql
DROP FUNCTION IF EXISTS public.fn_team_roles_of(uuid[]);
DROP FUNCTION IF EXISTS public.fn_team_member_set(uuid, uuid[]);
DROP FUNCTION IF EXISTS public.fn_team_role_archive(uuid, boolean);
DROP FUNCTION IF EXISTS public.fn_team_role_save(uuid, text, text, text, text[]);
DROP FUNCTION IF EXISTS public.fn_my_access();
DROP FUNCTION IF EXISTS public.fn_has_permission(text);
DROP FUNCTION IF EXISTS public.fn_is_owner();
DROP FUNCTION IF EXISTS public.fn_team__role_snapshot(uuid);
DROP FUNCTION IF EXISTS public.fn_team__audit(text, text, text, jsonb, jsonb);
DROP FUNCTION IF EXISTS public.fn_team__mfa_ok();

-- the guard triggers refuse DELETE / TRUNCATE by design; dropping the tables removes them with the tables
DROP TABLE IF EXISTS public.team_owner;
DROP TABLE IF EXISTS public.team_members;
DROP TABLE IF EXISTS public.team_role_permissions;
DROP TABLE IF EXISTS public.team_roles;
DROP TABLE IF EXISTS public.permission_catalog;

DROP FUNCTION IF EXISTS public.fn_team__guard_owner();
DROP FUNCTION IF EXISTS public.fn_team__guard_member();
DROP FUNCTION IF EXISTS public.fn_team__guard_role();
DROP FUNCTION IF EXISTS public.fn_team__guard_role_permission();
DROP FUNCTION IF EXISTS public.fn_team__guard_catalog();
