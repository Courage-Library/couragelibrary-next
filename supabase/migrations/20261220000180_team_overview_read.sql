-- =====================================================================================================================
-- 180 RBAC-RB — Owner-only reads for the "Team & roles" page (owner GO 20 Dec 2026; docs/auth/RBAC_FIX_DESIGN.md §13)
--   178 gave the team tables NO client privilege and only Owner-only WRITERS; nothing could list the roles, their
--   permissions or the team. Two read functions close that gap. ADDITIVE ONLY: no table, policy, grant or existing
--   function changes; nothing else reads them.
--
--   fn_team_overview()             the catalog (with owner-only flags), every role (id, key, name, description, preset,
--                                  archived, permissions, member count) and every team account (the Owner + members:
--                                  role ids, name, MASKED e-mail, e-mail verified, authenticator on, last sign-in,
--                                  test account). The full e-mail never leaves the database.            (authenticated)
--   fn_team_find_account(email)    EXACT, case-insensitive match on one e-mail (equality only: no LIKE / ILIKE / regex
--                                  on stored addresses, no partial search). Returns {reason, user_id} only; user_id
--                                  only when the account can be added (OK) or is already a member.    (authenticated)
--   Both: SECURITY DEFINER, search_path '', identity = auth.uid() only, and nothing unless fn_is_owner() (the Owner
--   with the MFA rule) — anon, students, staff and admins get {ok:false, code:'FORBIDDEN'}. EXECUTE for authenticated
--   only (anon / PUBLIC / service_role revoked).
-- SECURITY DEFINER: +2 (allow-list entries with pending_migration). Rollback: docs/database/rollback/180_rollback.sql.
-- No BEGIN / COMMIT (the runner owns the transaction). Apply ONLY per docs/database/MIGRATION_RUNBOOK.md after the
-- LOCAL_PG_TEST cycle, after RBAC R-M has finished, on the owner's "go DB".
-- =====================================================================================================================
DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261220000179_team_access_switch.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'RBAC_180_PREFLIGHT: 179 is not applied';
    END IF;
    IF to_regprocedure('public.fn_team_overview()') IS NOT NULL OR to_regprocedure('public.fn_team_find_account(text)') IS NOT NULL THEN
        RAISE EXCEPTION 'RBAC_180_PREFLIGHT: 180 objects already exist';
    END IF;
    IF to_regprocedure('public.fn_is_owner()') IS NULL OR to_regclass('public.team_owner') IS NULL OR to_regclass('public.user_profiles') IS NULL THEN
        RAISE EXCEPTION 'RBAC_180_PREFLIGHT: fn_is_owner / team_owner / user_profiles missing';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1. the page read (Owner only)
CREATE FUNCTION public.fn_team_overview()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_catalog jsonb;
    v_roles   jsonb;
    v_people  jsonb;
BEGIN
    IF NOT public.fn_is_owner() THEN
        RETURN jsonb_build_object('ok', false, 'code', 'FORBIDDEN');
    END IF;

    SELECT COALESCE(jsonb_agg(jsonb_build_object('key', c.key, 'area', c.area, 'label', c.label, 'owner_only', c.owner_only)
                              ORDER BY c.area, c.key), '[]'::jsonb) INTO v_catalog
      FROM public.permission_catalog c
     WHERE c.retired_at IS NULL;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'id', r.id, 'key', r.key, 'name', r.name, 'description', r.description, 'builtin', r.builtin,
               'archived', r.archived_at IS NOT NULL, 'updated_at', r.updated_at,
               'permissions', COALESCE((SELECT jsonb_agg(rp.permission_key ORDER BY rp.permission_key)
                                          FROM public.team_role_permissions rp WHERE rp.role_id = r.id), '[]'::jsonb),
               'member_count', (SELECT count(*) FROM public.team_members m WHERE m.role_id = r.id))
             ORDER BY r.archived_at IS NOT NULL, r.builtin DESC, lower(r.name)), '[]'::jsonb) INTO v_roles
      FROM public.team_roles r;

    -- the Owner first, then members (most recent sign-in first); at most 500 accounts
    WITH people AS (
        SELECT o.user_id, true AS is_owner FROM public.team_owner o
        UNION
        SELECT m.user_id, false FROM public.team_members m
         WHERE NOT EXISTS (SELECT 1 FROM public.team_owner o WHERE o.user_id = m.user_id)
    ), rows AS (
        SELECT p.user_id, p.is_owner, u.last_sign_in_at,
               lower(btrim(COALESCE(u.email, ''))) AS e,
               u.email_confirmed_at IS NOT NULL AS email_verified,
               NULLIF(left(btrim(COALESCE(up.full_name, '')), 80), '') AS name
          FROM people p
          JOIN auth.users u ON u.id = p.user_id
          LEFT JOIN public.user_profiles up ON up.id = p.user_id
         ORDER BY p.is_owner DESC, u.last_sign_in_at DESC NULLS LAST, p.user_id
         LIMIT 500
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'user_id', x.user_id, 'is_owner', x.is_owner, 'name', x.name,
               -- masked here: the first 2 characters of the local part + •••• + @domain; anything else → ••••
               'email_masked', CASE WHEN x.e ~ '^[^@[:space:]]+@[^@[:space:]]+$'
                                    THEN left(split_part(x.e, '@', 1), 2) || repeat(chr(8226), 4) || '@' || split_part(x.e, '@', 2)
                                    ELSE repeat(chr(8226), 4) END,
               'email_verified', x.email_verified,
               'test_account', x.e ~ '@(courage-library\.test|example\.test|couragelibrary\.internal)$',
               'mfa_on', EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = x.user_id AND f.status::text = 'verified' AND f.factor_type::text = 'totp'),
               'last_sign_in_at', x.last_sign_in_at,
               'member_since', (SELECT min(m.assigned_at) FROM public.team_members m WHERE m.user_id = x.user_id),
               'role_ids', COALESCE((SELECT jsonb_agg(m.role_id ORDER BY m.role_id) FROM public.team_members m WHERE m.user_id = x.user_id), '[]'::jsonb))
             ORDER BY x.is_owner DESC, x.last_sign_in_at DESC NULLS LAST, x.user_id), '[]'::jsonb) INTO v_people
      FROM rows x;

    RETURN jsonb_build_object('ok', true, 'catalog', v_catalog, 'roles', v_roles, 'people', v_people);
END
$$;

-- ------------------------------------------------------------------ 2. Add member: one exact e-mail (Owner only)
CREATE FUNCTION public.fn_team_find_account(p_email text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_email text := lower(btrim(COALESCE(p_email, '')));
    v_n     integer;
    v_u     record;
BEGIN
    IF NOT public.fn_is_owner() THEN
        RETURN jsonb_build_object('ok', false, 'code', 'FORBIDDEN');
    END IF;
    -- the INPUT must be one whole address (no wildcard / partial search: the lookup below is equality only)
    IF length(v_email) NOT BETWEEN 3 AND 254 OR v_email !~ '^[^@[:space:]%*]+@[^@[:space:]%*]+\.[^@[:space:]%*]+$' THEN
        RETURN jsonb_build_object('ok', false, 'code', 'INVALID_INPUT');
    END IF;

    SELECT count(*) INTO v_n FROM auth.users u WHERE lower(u.email) = v_email AND u.deleted_at IS NULL;
    IF v_n <> 1 THEN
        RETURN jsonb_build_object('ok', true, 'reason', 'NOT_FOUND', 'user_id', NULL);
    END IF;
    SELECT u.id, u.email_confirmed_at, u.banned_until INTO v_u
      FROM auth.users u WHERE lower(u.email) = v_email AND u.deleted_at IS NULL;

    IF EXISTS (SELECT 1 FROM public.team_owner o WHERE o.user_id = v_u.id) THEN
        RETURN jsonb_build_object('ok', true, 'reason', 'IS_OWNER', 'user_id', NULL);
    END IF;
    IF EXISTS (SELECT 1 FROM public.team_members m WHERE m.user_id = v_u.id) THEN
        RETURN jsonb_build_object('ok', true, 'reason', 'ALREADY_MEMBER', 'user_id', v_u.id);
    END IF;
    IF v_email ~ '@(courage-library\.test|example\.test|couragelibrary\.internal)$' THEN
        RETURN jsonb_build_object('ok', true, 'reason', 'TEST_ACCOUNT', 'user_id', NULL);
    END IF;
    IF v_u.email_confirmed_at IS NULL THEN
        RETURN jsonb_build_object('ok', true, 'reason', 'EMAIL_NOT_VERIFIED', 'user_id', NULL);
    END IF;
    IF v_u.banned_until IS NOT NULL AND v_u.banned_until > now() THEN
        RETURN jsonb_build_object('ok', true, 'reason', 'BLOCKED', 'user_id', NULL);
    END IF;
    RETURN jsonb_build_object('ok', true, 'reason', 'OK', 'user_id', v_u.id);
END
$$;

-- ------------------------------------------------------------------ 3. grants (nothing for PUBLIC / anon / service_role)
REVOKE ALL ON FUNCTION public.fn_team_overview(), public.fn_team_find_account(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_team_overview(), public.fn_team_find_account(text) TO authenticated;

COMMENT ON FUNCTION public.fn_team_overview() IS 'RBAC-RB 180: the Team & roles page read — Owner only (fn_is_owner, MFA included); e-mails masked in the database.';
COMMENT ON FUNCTION public.fn_team_find_account(text) IS 'RBAC-RB 180: Add member — one exact e-mail (equality only), Owner only; returns reason + user_id (only when addable or already a member).';
