-- =====================================================================================================================
-- 178 RBAC-FIX R-A part 1 — the team access model (owner decisions 20 Dec 2026; docs/auth/RBAC_FIX_DESIGN.md)
--   ADDITIVE ONLY: nothing in the app or in any existing policy / function reads these objects yet (179 and the R-A app
--   release switch over). Behaviour is unchanged for every account after this migration.
--
--   1. Tables (RLS on, NO table grant to anon / authenticated / service_role — read and written only through the
--      functions below, which run as the owner):
--        permission_catalog     the fixed permission list; identical to lib/auth/permissions.ts (gate RBAC-178)
--        team_roles             named bundles; 5 built-in presets (Admin, Staff, Faculty, Support, Moderator)
--        team_role_permissions  role → permission; a trigger refuses owner-only and retired permissions
--        team_members           user → role(s); the Owner can never be a member row
--        team_owner             exactly one row; no function writes it; UPDATE / DELETE / TRUNCATE are refused
--   2. Functions (SECURITY DEFINER, search_path '', identity = auth.uid() only — never a caller-supplied user id):
--        fn_is_owner()                 caller is the Owner AND the MFA rule holds                     (authenticated)
--        fn_has_permission(key)        Owner (every catalog key) or a live role of the caller holds key;
--                                      AND AAL2 when security_settings.admin_mfa_required             (authenticated)
--        fn_my_access()                {uid, is_owner, is_team, roles, permissions, mfa_*} — one call per request
--                                      (permissions empty unless the MFA rule holds; is_team is NOT an authorization)
--        fn_team_role_save / fn_team_role_archive / fn_team_member_set
--                                      Owner only (MFA included); every change → one admin_audit_logs row  (authenticated)
--        fn_team_roles_of(uuid[])      role keys of ≤ 1000 accounts (ranking exclusion, "Team" label)  (service_role)
--      INVOKER helpers (no EXECUTE for any client role): fn_team__mfa_ok, fn_team__audit and the guard triggers.
--   3. Backfill: Owner = the ONE admin outside the three QA test domains (= lib/admin/test-accounts.ts), who must hold a verified authenticator; every other
--      app_metadata role admin / staff / faculty → the Admin / Staff / Faculty preset. app_metadata is NOT changed
--      (the current code keeps reading it until the R-A app release). One TEAM_BACKFILL audit row with counts only.
-- SECURITY DEFINER: +7 (allow-list entries with pending_migration). Rollback: docs/database/rollback/178_rollback.sql.
-- No BEGIN / COMMIT (the runner owns the transaction). Apply ONLY per docs/database/MIGRATION_RUNBOOK.md after the
-- LOCAL_PG_TEST cycle and the owner's "go DB".
-- =====================================================================================================================
DO $pre$
DECLARE
    v_n integer;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261219000177_onboard_1.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'RBAC_178_PREFLIGHT: 177 is not applied';
    END IF;
    IF to_regclass('public.permission_catalog') IS NOT NULL OR to_regclass('public.team_roles') IS NOT NULL
       OR to_regclass('public.team_role_permissions') IS NOT NULL OR to_regclass('public.team_members') IS NOT NULL
       OR to_regclass('public.team_owner') IS NOT NULL
       OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
                  WHERE n.nspname = 'public' AND (p.proname LIKE 'fn_team%' OR p.proname IN ('fn_is_owner', 'fn_has_permission', 'fn_my_access'))) THEN
        RAISE EXCEPTION 'RBAC_178_PREFLIGHT: 178 objects already exist';
    END IF;
    IF to_regprocedure('public.fn_admin_mfa_required()') IS NULL OR to_regclass('public.admin_audit_logs') IS NULL THEN
        RAISE EXCEPTION 'RBAC_178_PREFLIGHT: fn_admin_mfa_required / admin_audit_logs missing';
    END IF;
    IF EXISTS (SELECT 1 FROM auth.users WHERE COALESCE(raw_app_meta_data ->> 'role', '') NOT IN ('', 'admin', 'staff', 'faculty')) THEN
        RAISE EXCEPTION 'RBAC_178_PREFLIGHT: an app_metadata role other than admin / staff / faculty exists';
    END IF;
    SELECT count(*) INTO v_n FROM auth.users
     WHERE raw_app_meta_data ->> 'role' = 'admin' AND lower(COALESCE(email, '')) !~ '@(courage-library\.test|example\.test|couragelibrary\.internal)$';
    IF v_n <> 1 THEN
        RAISE EXCEPTION 'RBAC_178_PREFLIGHT: expected exactly one admin outside the QA test domains (the Owner), found %', v_n;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM auth.users u
                    WHERE u.raw_app_meta_data ->> 'role' = 'admin' AND lower(COALESCE(u.email, '')) !~ '@(courage-library\.test|example\.test|couragelibrary\.internal)$'
                      AND EXISTS (SELECT 1 FROM auth.mfa_factors f
                                   WHERE f.user_id = u.id AND f.status::text = 'verified' AND f.factor_type::text = 'totp')) THEN
        RAISE EXCEPTION 'RBAC_178_PREFLIGHT: the Owner candidate has no verified authenticator';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1. tables
CREATE TABLE public.permission_catalog (
    key        text PRIMARY KEY CHECK (key ~ '^[a-z][a-z_]*\.[a-z][a-z_]*$'),
    area       text NOT NULL CHECK (area ~ '^[a-z][a-z_]*$'),
    label      text NOT NULL CHECK (length(label) BETWEEN 3 AND 120),
    owner_only boolean NOT NULL DEFAULT false,
    retired_at timestamptz
);

CREATE TABLE public.team_roles (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    key         text NOT NULL UNIQUE CHECK (key ~ '^[a-z][a-z0-9_]{1,39}$' AND key <> 'owner'),
    name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 60 AND name = btrim(name)),
    description text CHECK (description IS NULL OR length(description) <= 300),
    builtin     boolean NOT NULL DEFAULT false,
    created_by  uuid REFERENCES auth.users (id) ON DELETE SET NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    archived_at timestamptz
);
CREATE UNIQUE INDEX uq_team_roles_name_ci ON public.team_roles (lower(name));

CREATE TABLE public.team_role_permissions (
    role_id        uuid NOT NULL REFERENCES public.team_roles (id) ON DELETE RESTRICT,
    permission_key text NOT NULL REFERENCES public.permission_catalog (key) ON UPDATE RESTRICT ON DELETE RESTRICT,
    granted_by     uuid REFERENCES auth.users (id) ON DELETE SET NULL,
    granted_at     timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (role_id, permission_key)
);
CREATE INDEX idx_team_role_permissions_key ON public.team_role_permissions (permission_key);

CREATE TABLE public.team_members (
    user_id     uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    role_id     uuid NOT NULL REFERENCES public.team_roles (id) ON DELETE RESTRICT,
    assigned_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
    assigned_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, role_id)
);
CREATE INDEX idx_team_members_role ON public.team_members (role_id);

CREATE TABLE public.team_owner (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    user_id   uuid NOT NULL UNIQUE REFERENCES auth.users (id) ON DELETE RESTRICT,
    set_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.permission_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_owner ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.permission_catalog, public.team_roles, public.team_role_permissions, public.team_members, public.team_owner
    FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON TABLE public.permission_catalog IS 'RBAC-FIX 178: the fixed permission list (= lib/auth/permissions.ts). Changed only by a reviewed migration; owner_only never goes back to false; rows are retired, never deleted.';
COMMENT ON TABLE public.team_owner IS 'RBAC-FIX 178: exactly one Owner. No function writes this table; UPDATE / DELETE / TRUNCATE are refused. A change of Owner is a reviewed migration.';

-- ------------------------------------------------------------------ 2. guard triggers (INVOKER; no client EXECUTE)
CREATE FUNCTION public.fn_team__guard_catalog()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'TEAM_CATALOG_IMMUTABLE: permissions are retired, never deleted' USING ERRCODE = '42501';
    END IF;
    IF NEW.key <> OLD.key THEN
        RAISE EXCEPTION 'TEAM_CATALOG_IMMUTABLE: a permission key never changes' USING ERRCODE = '42501';
    END IF;
    IF OLD.owner_only AND NOT NEW.owner_only THEN
        RAISE EXCEPTION 'TEAM_CATALOG_IMMUTABLE: an owner-only permission stays owner-only' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER trg_permission_catalog_guard BEFORE UPDATE OR DELETE ON public.permission_catalog
    FOR EACH ROW EXECUTE FUNCTION public.fn_team__guard_catalog();

CREATE FUNCTION public.fn_team__guard_role_permission()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.permission_catalog c WHERE c.key = NEW.permission_key AND (c.owner_only OR c.retired_at IS NOT NULL)) THEN
        RAISE EXCEPTION 'TEAM_OWNER_ONLY_PERMISSION: % cannot be put in a role', NEW.permission_key USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER trg_team_role_permissions_guard BEFORE INSERT OR UPDATE ON public.team_role_permissions
    FOR EACH ROW EXECUTE FUNCTION public.fn_team__guard_role_permission();

CREATE FUNCTION public.fn_team__guard_role()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'TEAM_ROLE_IMMUTABLE: roles are archived, never deleted' USING ERRCODE = '42501';
    END IF;
    IF NEW.key <> OLD.key OR NEW.builtin <> OLD.builtin THEN
        RAISE EXCEPTION 'TEAM_ROLE_IMMUTABLE: a role key / built-in flag never changes' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER trg_team_roles_guard BEFORE UPDATE OR DELETE ON public.team_roles
    FOR EACH ROW EXECUTE FUNCTION public.fn_team__guard_role();

CREATE FUNCTION public.fn_team__guard_member()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.team_owner o WHERE o.user_id = NEW.user_id) THEN
        RAISE EXCEPTION 'TEAM_OWNER_NOT_MEMBER: the Owner holds every permission and is never a member row' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT 1 FROM public.team_roles r WHERE r.id = NEW.role_id AND r.archived_at IS NOT NULL) THEN
        RAISE EXCEPTION 'TEAM_ROLE_ARCHIVED: an archived role cannot be assigned' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER trg_team_members_guard BEFORE INSERT OR UPDATE ON public.team_members
    FOR EACH ROW EXECUTE FUNCTION public.fn_team__guard_member();

CREATE FUNCTION public.fn_team__guard_owner()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF EXISTS (SELECT 1 FROM public.team_members m WHERE m.user_id = NEW.user_id) THEN
            RAISE EXCEPTION 'TEAM_OWNER_NOT_MEMBER: the Owner cannot also be a member row' USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'TEAM_OWNER_FIXED: the Owner is changed only by a reviewed migration (% refused)', TG_OP USING ERRCODE = '42501';
END
$$;
CREATE TRIGGER trg_team_owner_guard BEFORE INSERT OR UPDATE OR DELETE ON public.team_owner
    FOR EACH ROW EXECUTE FUNCTION public.fn_team__guard_owner();
CREATE TRIGGER trg_team_owner_no_truncate BEFORE TRUNCATE ON public.team_owner
    FOR EACH STATEMENT EXECUTE FUNCTION public.fn_team__guard_owner();

-- ------------------------------------------------------------------ 3. internal helpers (INVOKER; no client EXECUTE)
-- The MFA rule for every team check: AAL2 when the DB flag is on (one switch; the env flag can only force the app on).
CREATE FUNCTION public.fn_team__mfa_ok()
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT NOT public.fn_admin_mfa_required() OR COALESCE(auth.jwt() ->> 'aal', '') = 'aal2';
$$;

CREATE FUNCTION public.fn_team__audit(p_action text, p_entity text, p_target text, p_old jsonb, p_new jsonb)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
    INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value)
    SELECT auth.uid(), COALESCE((SELECT u.email FROM auth.users u WHERE u.id = auth.uid()), 'unknown'), p_action, p_entity, p_target, p_old, p_new;
$$;

CREATE FUNCTION public.fn_team__role_snapshot(p_role_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT jsonb_build_object('key', r.key, 'name', r.name, 'description', r.description, 'archived', r.archived_at IS NOT NULL,
               'permissions', COALESCE((SELECT jsonb_agg(rp.permission_key ORDER BY rp.permission_key) FROM public.team_role_permissions rp WHERE rp.role_id = r.id), '[]'::jsonb))
      FROM public.team_roles r WHERE r.id = p_role_id;
$$;

-- ------------------------------------------------------------------ 4. the checks (SECURITY DEFINER, authenticated)
CREATE FUNCTION public.fn_is_owner()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT auth.uid() IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.team_owner o WHERE o.user_id = auth.uid())
       AND public.fn_team__mfa_ok();
$$;

CREATE FUNCTION public.fn_has_permission(p_key text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT auth.uid() IS NOT NULL AND p_key IS NOT NULL AND public.fn_team__mfa_ok() AND (
           (EXISTS (SELECT 1 FROM public.team_owner o WHERE o.user_id = auth.uid())
            AND EXISTS (SELECT 1 FROM public.permission_catalog c WHERE c.key = p_key AND c.retired_at IS NULL))
        OR EXISTS (SELECT 1
                     FROM public.team_members m
                     JOIN public.team_roles r ON r.id = m.role_id AND r.archived_at IS NULL
                     JOIN public.team_role_permissions rp ON rp.role_id = r.id AND rp.permission_key = p_key
                     JOIN public.permission_catalog c ON c.key = rp.permission_key AND c.retired_at IS NULL AND NOT c.owner_only
                    WHERE m.user_id = auth.uid()));
$$;

CREATE FUNCTION public.fn_my_access()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_uid    uuid := auth.uid();
    v_owner  boolean;
    v_mfa_ok boolean := public.fn_team__mfa_ok();
    v_roles  jsonb;
    v_perms  jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('uid', NULL, 'is_owner', false, 'is_team', false, 'roles', '[]'::jsonb, 'permissions', '[]'::jsonb,
                                  'mfa_required', public.fn_admin_mfa_required(), 'aal', NULL, 'mfa_ok', false);
    END IF;
    v_owner := EXISTS (SELECT 1 FROM public.team_owner o WHERE o.user_id = v_uid);
    SELECT COALESCE(jsonb_agg(jsonb_build_object('key', r.key, 'name', r.name) ORDER BY r.name), '[]'::jsonb) INTO v_roles
      FROM public.team_members m JOIN public.team_roles r ON r.id = m.role_id AND r.archived_at IS NULL
     WHERE m.user_id = v_uid;
    IF NOT v_mfa_ok THEN
        v_perms := '[]'::jsonb;
    ELSIF v_owner THEN
        SELECT COALESCE(jsonb_agg(c.key ORDER BY c.key), '[]'::jsonb) INTO v_perms FROM public.permission_catalog c WHERE c.retired_at IS NULL;
    ELSE
        SELECT COALESCE(jsonb_agg(DISTINCT rp.permission_key), '[]'::jsonb) INTO v_perms
          FROM public.team_members m
          JOIN public.team_roles r ON r.id = m.role_id AND r.archived_at IS NULL
          JOIN public.team_role_permissions rp ON rp.role_id = r.id
          JOIN public.permission_catalog c ON c.key = rp.permission_key AND c.retired_at IS NULL AND NOT c.owner_only
         WHERE m.user_id = v_uid;
    END IF;
    RETURN jsonb_build_object('uid', v_uid, 'is_owner', v_owner, 'is_team', v_owner OR jsonb_array_length(v_roles) > 0,
                              'roles', v_roles, 'permissions', v_perms,
                              'mfa_required', public.fn_admin_mfa_required(), 'aal', auth.jwt() ->> 'aal', 'mfa_ok', v_mfa_ok);
END
$$;

-- ------------------------------------------------------------------ 5. Owner-only writers (SECURITY DEFINER, authenticated)
CREATE FUNCTION public.fn_team_role_save(p_role_id uuid, p_key text, p_name text, p_description text, p_permissions text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_uid   uuid := auth.uid();
    v_name  text := btrim(COALESCE(p_name, ''));
    v_desc  text := NULLIF(btrim(COALESCE(p_description, '')), '');
    v_perms text[];
    v_role  public.team_roles%ROWTYPE;
    v_old   jsonb;
BEGIN
    IF NOT public.fn_is_owner() THEN
        RETURN jsonb_build_object('ok', false, 'code', 'FORBIDDEN');
    END IF;
    v_perms := ARRAY(SELECT DISTINCT k FROM unnest(COALESCE(p_permissions, '{}'::text[])) k ORDER BY k);
    IF length(v_name) NOT BETWEEN 2 AND 60 OR (v_desc IS NOT NULL AND length(v_desc) > 300)
       OR cardinality(v_perms) > 200 OR array_position(v_perms, NULL) IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'code', 'INVALID_INPUT');
    END IF;
    IF EXISTS (SELECT 1 FROM unnest(v_perms) k WHERE NOT EXISTS (SELECT 1 FROM public.permission_catalog c WHERE c.key = k AND c.retired_at IS NULL)) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'UNKNOWN_PERMISSION');
    END IF;
    IF EXISTS (SELECT 1 FROM public.permission_catalog c WHERE c.key = ANY (v_perms) AND c.owner_only) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'OWNER_ONLY_PERMISSION');
    END IF;

    IF p_role_id IS NULL THEN
        IF p_key IS NULL OR p_key !~ '^[a-z][a-z0-9_]{1,39}$' OR p_key = 'owner' THEN
            RETURN jsonb_build_object('ok', false, 'code', 'INVALID_INPUT');
        END IF;
        IF EXISTS (SELECT 1 FROM public.team_roles r WHERE r.key = p_key OR lower(r.name) = lower(v_name)) THEN
            RETURN jsonb_build_object('ok', false, 'code', 'DUPLICATE');
        END IF;
        INSERT INTO public.team_roles (key, name, description, builtin, created_by)
        VALUES (p_key, v_name, v_desc, false, v_uid) RETURNING * INTO v_role;
        INSERT INTO public.team_role_permissions (role_id, permission_key, granted_by)
        SELECT v_role.id, k, v_uid FROM unnest(v_perms) k;
        PERFORM public.fn_team__audit('TEAM_ROLE_CREATE', 'team_role', v_role.id::text, NULL, public.fn_team__role_snapshot(v_role.id));
        RETURN jsonb_build_object('ok', true, 'code', 'CREATED', 'role_id', v_role.id);
    END IF;

    SELECT * INTO v_role FROM public.team_roles r WHERE r.id = p_role_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
    END IF;
    IF v_role.archived_at IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'code', 'ARCHIVED');
    END IF;
    IF p_key IS NOT NULL AND p_key <> v_role.key THEN
        RETURN jsonb_build_object('ok', false, 'code', 'INVALID_INPUT');
    END IF;
    IF EXISTS (SELECT 1 FROM public.team_roles r WHERE lower(r.name) = lower(v_name) AND r.id <> v_role.id) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'DUPLICATE');
    END IF;
    v_old := public.fn_team__role_snapshot(v_role.id);
    UPDATE public.team_roles SET name = v_name, description = v_desc, updated_at = now() WHERE id = v_role.id;
    DELETE FROM public.team_role_permissions rp WHERE rp.role_id = v_role.id AND NOT (rp.permission_key = ANY (v_perms));
    INSERT INTO public.team_role_permissions (role_id, permission_key, granted_by)
    SELECT v_role.id, k, v_uid FROM unnest(v_perms) k
    ON CONFLICT (role_id, permission_key) DO NOTHING;
    IF v_old IS DISTINCT FROM public.fn_team__role_snapshot(v_role.id) THEN
        PERFORM public.fn_team__audit('TEAM_ROLE_UPDATE', 'team_role', v_role.id::text, v_old, public.fn_team__role_snapshot(v_role.id));
        RETURN jsonb_build_object('ok', true, 'code', 'SAVED', 'role_id', v_role.id);
    END IF;
    RETURN jsonb_build_object('ok', true, 'code', 'UNCHANGED', 'role_id', v_role.id);
EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'code', 'DUPLICATE');
END
$$;

CREATE FUNCTION public.fn_team_role_archive(p_role_id uuid, p_archived boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_role public.team_roles%ROWTYPE;
    v_old  jsonb;
BEGIN
    IF NOT public.fn_is_owner() THEN
        RETURN jsonb_build_object('ok', false, 'code', 'FORBIDDEN');
    END IF;
    IF p_role_id IS NULL OR p_archived IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'code', 'INVALID_INPUT');
    END IF;
    SELECT * INTO v_role FROM public.team_roles r WHERE r.id = p_role_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
    END IF;
    IF (v_role.archived_at IS NOT NULL) = p_archived THEN
        RETURN jsonb_build_object('ok', true, 'code', 'UNCHANGED', 'role_id', v_role.id);
    END IF;
    v_old := public.fn_team__role_snapshot(v_role.id);
    UPDATE public.team_roles SET archived_at = CASE WHEN p_archived THEN now() END, updated_at = now() WHERE id = v_role.id;
    PERFORM public.fn_team__audit(CASE WHEN p_archived THEN 'TEAM_ROLE_ARCHIVE' ELSE 'TEAM_ROLE_RESTORE' END, 'team_role', v_role.id::text,
                                  v_old, public.fn_team__role_snapshot(v_role.id));
    RETURN jsonb_build_object('ok', true, 'code', CASE WHEN p_archived THEN 'ARCHIVED' ELSE 'RESTORED' END, 'role_id', v_role.id);
END
$$;

CREATE FUNCTION public.fn_team_member_set(p_user_id uuid, p_role_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_uid   uuid := auth.uid();
    v_ids   uuid[];
    v_old   jsonb;
    v_new   jsonb;
BEGIN
    IF NOT public.fn_is_owner() THEN
        RETURN jsonb_build_object('ok', false, 'code', 'FORBIDDEN');
    END IF;
    v_ids := ARRAY(SELECT DISTINCT r FROM unnest(COALESCE(p_role_ids, '{}'::uuid[])) r);
    IF p_user_id IS NULL OR cardinality(v_ids) > 10 OR array_position(v_ids, NULL) IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'code', 'INVALID_INPUT');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user_id) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
    END IF;
    IF EXISTS (SELECT 1 FROM public.team_owner o WHERE o.user_id = p_user_id) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'IS_OWNER');
    END IF;
    IF cardinality(v_ids) <> (SELECT count(*) FROM public.team_roles r WHERE r.id = ANY (v_ids) AND r.archived_at IS NULL) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'INVALID_ROLE');
    END IF;
    PERFORM 1 FROM public.team_members m WHERE m.user_id = p_user_id FOR UPDATE;
    SELECT COALESCE(jsonb_agg(r.key ORDER BY r.key), '[]'::jsonb) INTO v_old
      FROM public.team_members m JOIN public.team_roles r ON r.id = m.role_id WHERE m.user_id = p_user_id;
    DELETE FROM public.team_members m WHERE m.user_id = p_user_id AND NOT (m.role_id = ANY (v_ids));
    INSERT INTO public.team_members (user_id, role_id, assigned_by)
    SELECT p_user_id, r, v_uid FROM unnest(v_ids) r
    ON CONFLICT (user_id, role_id) DO NOTHING;
    SELECT COALESCE(jsonb_agg(r.key ORDER BY r.key), '[]'::jsonb) INTO v_new
      FROM public.team_members m JOIN public.team_roles r ON r.id = m.role_id WHERE m.user_id = p_user_id;
    IF v_old = v_new THEN
        RETURN jsonb_build_object('ok', true, 'code', 'UNCHANGED');
    END IF;
    PERFORM public.fn_team__audit('TEAM_MEMBER_SET', 'team_member', p_user_id::text,
                                  jsonb_build_object('roles', v_old), jsonb_build_object('roles', v_new));
    RETURN jsonb_build_object('ok', true, 'code', 'SAVED');
END
$$;

-- ------------------------------------------------------------------ 6. service-role read (ranking exclusion, "Team" label)
CREATE FUNCTION public.fn_team_roles_of(p_user_ids uuid[])
RETURNS TABLE (user_id uuid, is_owner boolean, role_keys text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF p_user_ids IS NULL OR cardinality(p_user_ids) = 0 THEN
        RETURN;
    END IF;
    IF cardinality(p_user_ids) > 1000 THEN
        RAISE EXCEPTION 'TEAM_ROLES_OF: at most 1000 ids per call' USING ERRCODE = '22023';
    END IF;
    RETURN QUERY
    SELECT ids.id,
           EXISTS (SELECT 1 FROM public.team_owner o WHERE o.user_id = ids.id),
           COALESCE((SELECT array_agg(r.key ORDER BY r.key) FROM public.team_members m
                       JOIN public.team_roles r ON r.id = m.role_id AND r.archived_at IS NULL
                      WHERE m.user_id = ids.id), '{}'::text[])
      FROM (SELECT DISTINCT unnest(p_user_ids) AS id) ids
     WHERE EXISTS (SELECT 1 FROM public.team_owner o WHERE o.user_id = ids.id)
        OR EXISTS (SELECT 1 FROM public.team_members m JOIN public.team_roles r ON r.id = m.role_id AND r.archived_at IS NULL WHERE m.user_id = ids.id);
END
$$;

-- ------------------------------------------------------------------ 7. grants (every function: nothing for PUBLIC / anon)
REVOKE ALL ON FUNCTION public.fn_team__guard_catalog(), public.fn_team__guard_role_permission(), public.fn_team__guard_role(),
    public.fn_team__guard_member(), public.fn_team__guard_owner(), public.fn_team__mfa_ok(),
    public.fn_team__audit(text, text, text, jsonb, jsonb), public.fn_team__role_snapshot(uuid)
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_is_owner(), public.fn_has_permission(text), public.fn_my_access(),
    public.fn_team_role_save(uuid, text, text, text, text[]), public.fn_team_role_archive(uuid, boolean),
    public.fn_team_member_set(uuid, uuid[]), public.fn_team_roles_of(uuid[])
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_is_owner(), public.fn_has_permission(text), public.fn_my_access(),
    public.fn_team_role_save(uuid, text, text, text, text[]), public.fn_team_role_archive(uuid, boolean),
    public.fn_team_member_set(uuid, uuid[])
    TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_team_roles_of(uuid[]) TO service_role;

-- ------------------------------------------------------------------ 8. seed: catalog (= lib/auth/permissions.ts) and presets
INSERT INTO public.permission_catalog (key, area, label, owner_only) VALUES
    ('team.dashboard', 'team', 'Open the admin studio overview and search', false),
    ('questions.view', 'questions', 'See questions, the taxonomy tree and coverage', false),
    ('questions.add', 'questions', 'Add questions (single, AI prompt, bulk upload)', false),
    ('questions.import_bulk', 'questions', 'Run a bulk question import', false),
    ('questions.edit', 'questions', 'Edit question drafts, status, hierarchy and subtopics', false),
    ('questions.review', 'questions', 'Review questions: approve, reject, request changes', false),
    ('questions.publish', 'questions', 'Publish a question version', false),
    ('questions.bulk_publish', 'questions', 'Approve or publish questions in bulk', false),
    ('questions.delete', 'questions', 'Delete a question', true),
    ('mocks.edit', 'mocks', 'Edit patterns, sections, schedules, mock tests and daily programs', false),
    ('mocks.publish', 'mocks', 'Publish or unpublish a mock test', false),
    ('mocks.delete', 'mocks', 'Delete a pattern or section', true),
    ('live_tests.manage', 'live_tests', 'Create and run live tests', false),
    ('live_tests.results', 'live_tests', 'Publish live-test results, rewards and certificates', false),
    ('analytics.view', 'live_tests', 'See live-test intelligence and results analytics', false),
    ('exams.edit', 'exams', 'Edit exams, cycles, posts, bodies and categories', false),
    ('exams.publish', 'exams', 'Publish an exam', true),
    ('exams.archive', 'exams', 'Archive an exam', true),
    ('exams.delete', 'exams', 'Delete an exam', true),
    ('knowledge.edit', 'knowledge', 'Write exam knowledge drafts', false),
    ('knowledge.review', 'knowledge', 'Review exam knowledge', false),
    ('knowledge.publish', 'knowledge', 'Compile and publish exam knowledge', false),
    ('syllabus.edit', 'syllabus', 'Edit syllabus drafts', false),
    ('syllabus.publish', 'syllabus', 'Publish or archive a syllabus version', false),
    ('syllabus.intake', 'syllabus', 'Run syllabus intake, exam syllabus and map sessions', false),
    ('taxonomy.manage', 'syllabus', 'Change the master tree', false),
    ('lessons.edit', 'lessons', 'Write lessons, translations and exam notes', false),
    ('lessons.publish', 'lessons', 'Publish lessons and exam notes', false),
    ('courses.launch', 'lessons', 'Launch a course', false),
    ('lessons.preview', 'lessons', 'Preview a course before it is live', false),
    ('current_affairs.edit', 'current_affairs', 'Write current-affairs articles and quizzes', false),
    ('current_affairs.publish', 'current_affairs', 'Review and publish current affairs', false),
    ('current_affairs.import', 'current_affairs', 'Import current-affairs articles', false),
    ('current_affairs.delete', 'current_affairs', 'Delete a current-affairs article', true),
    ('adaptive.view', 'adaptive', 'See the adaptive engine''s health and intelligence', false),
    ('adaptive.calibrate', 'adaptive', 'Recalibrate items and flag question versions', false),
    ('adaptive.configure', 'adaptive', 'Change adaptive engine settings and algorithms', false),
    ('prompts.manage', 'engagement', 'Edit and activate AI prompts', false),
    ('achievements.manage', 'engagement', 'Manage achievements', false),
    ('rewards.manage', 'engagement', 'Manage rewards and the reward policy', false),
    ('students.view_basic', 'people', 'See the student list and a student''s basic details', false),
    ('tickets.view', 'people', 'See support tickets', false),
    ('tickets.reply', 'people', 'Reply to and close support tickets', false),
    ('feedback.view', 'people', 'See feedback', false),
    ('question_reports.manage', 'people', 'Handle question reports', false),
    ('moderation.act', 'community', 'Moderate community posts and flags', false),
    ('community.verify_answers', 'community', 'Mark community answers as verified', false),
    ('institutes.manage', 'community', 'Create and manage institutes and batches', false),
    ('descriptive.manage', 'community', 'Manage descriptive questions and rubrics', false),
    ('descriptive.evaluate', 'community', 'Evaluate descriptive answers', false),
    ('student_progress.view', 'community', 'See students'' learning records (mistakes, decks, battles)', false),
    ('flashcards.manage', 'community', 'Manage flashcard decks', false),
    ('battles.manage', 'community', 'Manage quiz battles', false),
    ('search.manage', 'community', 'Manage search indexes and logs', false),
    ('system.view', 'system', 'See system status, design and coverage pages', false),
    ('audit.view', 'system', 'Read the admin activity log', false),
    ('roles.manage', 'money', 'Manage team roles and members', true),
    ('payments.view', 'money', 'See payments and every money figure', true),
    ('payments.refund', 'money', 'Approve refunds', true),
    ('pro.grant', 'money', 'Grant or revoke Pro and passes', true),
    ('pricing.manage', 'money', 'Set access policy, paywall and premium configuration', true);

WITH presets (key, name, perms) AS (
    VALUES
        ('admin', 'Admin', ARRAY(SELECT c.key FROM public.permission_catalog c WHERE NOT c.owner_only ORDER BY c.key)),
        ('staff', 'Staff', ARRAY['team.dashboard', 'questions.view', 'questions.add', 'questions.edit', 'questions.review', 'questions.publish', 'mocks.edit', 'mocks.publish', 'live_tests.manage', 'live_tests.results', 'exams.edit', 'knowledge.edit', 'knowledge.review', 'knowledge.publish', 'syllabus.edit', 'lessons.preview', 'current_affairs.edit', 'current_affairs.publish', 'adaptive.calibrate', 'achievements.manage', 'tickets.view', 'feedback.view', 'moderation.act', 'community.verify_answers', 'descriptive.manage', 'descriptive.evaluate', 'student_progress.view', 'flashcards.manage', 'battles.manage', 'search.manage']::text[]),
        ('faculty', 'Faculty', ARRAY['descriptive.evaluate', 'community.verify_answers']::text[]),
        ('support', 'Support', ARRAY['team.dashboard', 'students.view_basic', 'tickets.view', 'tickets.reply', 'feedback.view', 'question_reports.manage']::text[]),
        ('moderator', 'Moderator', ARRAY['team.dashboard', 'moderation.act', 'community.verify_answers']::text[])
), roles AS (
    INSERT INTO public.team_roles (key, name, builtin) SELECT p.key, p.name, true FROM presets p RETURNING id, key
)
INSERT INTO public.team_role_permissions (role_id, permission_key)
SELECT r.id, k FROM roles r JOIN presets p ON p.key = r.key CROSS JOIN LATERAL unnest(p.perms) k;

-- ------------------------------------------------------------------ 9. backfill (app_metadata is read, never changed)
INSERT INTO public.team_owner (user_id)
SELECT u.id FROM auth.users u
 WHERE u.raw_app_meta_data ->> 'role' = 'admin' AND lower(COALESCE(u.email, '')) !~ '@(courage-library\.test|example\.test|couragelibrary\.internal)$';

INSERT INTO public.team_members (user_id, role_id)
SELECT u.id, r.id
  FROM auth.users u
  JOIN public.team_roles r ON r.builtin AND r.key = u.raw_app_meta_data ->> 'role'
 WHERE u.raw_app_meta_data ->> 'role' IN ('admin', 'staff', 'faculty')
   AND NOT EXISTS (SELECT 1 FROM public.team_owner o WHERE o.user_id = u.id);

DO $post$
DECLARE
    v_admin   integer := (SELECT count(*) FROM auth.users WHERE raw_app_meta_data ->> 'role' = 'admin');
    v_staff   integer := (SELECT count(*) FROM auth.users WHERE raw_app_meta_data ->> 'role' = 'staff');
    v_faculty integer := (SELECT count(*) FROM auth.users WHERE raw_app_meta_data ->> 'role' = 'faculty');
    v_m_admin   integer;
    v_m_staff   integer;
    v_m_faculty integer;
BEGIN
    SELECT count(*) FILTER (WHERE r.key = 'admin'), count(*) FILTER (WHERE r.key = 'staff'), count(*) FILTER (WHERE r.key = 'faculty')
      INTO v_m_admin, v_m_staff, v_m_faculty
      FROM public.team_members m JOIN public.team_roles r ON r.id = m.role_id;
    IF (SELECT count(*) FROM public.team_owner) <> 1 THEN
        RAISE EXCEPTION 'RBAC_178_POSTCHECK: owner rows <> 1';
    END IF;
    IF v_m_admin <> v_admin - 1 OR v_m_staff <> v_staff OR v_m_faculty <> v_faculty
       OR (SELECT count(*) FROM public.team_members) <> v_admin - 1 + v_staff + v_faculty THEN
        RAISE EXCEPTION 'RBAC_178_POSTCHECK: members (admin %, staff %, faculty %) do not match app_metadata (admin % less the Owner, staff %, faculty %)',
            v_m_admin, v_m_staff, v_m_faculty, v_admin, v_staff, v_faculty;
    END IF;
    IF (SELECT count(*) FROM public.permission_catalog) <> 61 OR (SELECT count(*) FROM public.permission_catalog WHERE owner_only) <> 11 THEN
        RAISE EXCEPTION 'RBAC_178_POSTCHECK: catalog is not 61 keys / 11 owner-only';
    END IF;
    IF (SELECT string_agg(r.key || '=' || (SELECT count(*) FROM public.team_role_permissions rp WHERE rp.role_id = r.id), ',' ORDER BY r.key) FROM public.team_roles r)
       <> 'admin=50,faculty=2,moderator=3,staff=30,support=6' THEN
        RAISE EXCEPTION 'RBAC_178_POSTCHECK: preset sizes differ from lib/auth/permissions.ts';
    END IF;
    INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value, reason)
    VALUES (NULL, 'migration-178', 'TEAM_BACKFILL', 'team', NULL, NULL,
            jsonb_build_object('owner', 1, 'admin', v_m_admin, 'staff', v_m_staff, 'faculty', v_m_faculty, 'permissions', 61, 'owner_only', 11),
            'RBAC-FIX 178: team model created from app_metadata roles (counts only)');
END
$post$;
