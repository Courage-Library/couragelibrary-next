-- =====================================================================================================================
-- 189 SIGNED-IN-DEVICES (owner 26 Dec 2026, docs/ops/SIGNED_IN_DEVICES_STEP0.md §8 answers): Settings › Account ›
-- Signed-in devices lists the student's OWN sessions and signs out ONE other device.
--
--   Supabase Auth has no API to list a user's sessions or to end one session by id (auth-js 2.109: the admin API only
--   signs out by that session's own token), so these two need SQL over auth.sessions. "Sign out all other devices" is
--   NOT here: it is Supabase's own POST /logout?scope=others (the app's server action).
--
--   public.fn_my_sessions() → jsonb {success, total, can_end_others, sessions:[{id, signed_in_at, last_active_at,
--     user_agent, is_current}]}: the caller's live sessions (not_after unset or in the future), the current one first,
--     then most recently active, at most 50. last_active_at = GREATEST(updated_at, refreshed_at as UTC, created_at):
--     the read-only check of 26 Dec 2026 found updated_at moving with every refresh (equal to the newest refresh token
--     of all 1,319 sessions) and refreshed_at NULL on all but 2. NEVER selected: ip, tag, factor_id, oauth_client_id,
--     scopes, refresh-token columns. user_agent (cut to 512) goes to the app's server only, which turns it into a label.
--   public.fn_sign_out_session(p_session_id uuid) → jsonb {success, code}: deletes ONE session row of the caller.
--     NOT_SIGNED_IN (no auth.uid()) · NOT_FOUND (NULL, unknown OR another user's id — one answer, no existence oracle)
--     · SESSION_UNKNOWN (the caller's token has no well-formed session_id: fail closed) · CURRENT_SESSION (this device:
--     use Sign out) · AAL2_REQUIRED (owner decision 5: a TEAM member — Owner or a member of an active role — must be at
--     AAL2: token aal2 AND its own session row still aal2, as 184 binds it; checked before the lookup, so it reveals
--     nothing; students are not affected) · SIGNED_OUT.
--     The DELETE is exactly what Supabase itself does on sign-out: the session row goes, and with it its refresh
--     tokens and MFA amr claims (both foreign keys ON DELETE CASCADE, proven read-only on 26 Dec 2026 and asserted by
--     the preflight below). Nothing is inserted or updated in auth.* (INC-11: no hand-written auth row shape).
--   can_end_others uses the same team / AAL2 rule, so the app refuses "Sign out all other devices" for a team member
--   below AAL2 before it calls Supabase.
--
--   Both: SECURITY DEFINER (owner of the migration: the only role that can read auth.sessions), search_path '', every
--   statement filtered by auth.uid(); EXECUTE for authenticated ONLY (PUBLIC, anon, service_role revoked). SECDEF +2
--   (class A, client entrypoints). No table, no index (auth.sessions_user_id_idx exists), no data change, no grant on
--   any table. The check at the end refuses (rolls the migration back) if any of that is not so.
-- ROLLBACK: docs/database/rollback/189_rollback.sql. Gate: scripts/live/test_signed_in_devices_189.cjs.
-- No BEGIN / COMMIT (the runner owns the transaction). Apply ONLY per docs/database/MIGRATION_RUNBOOK.md after the owner's
-- "go DB".
-- =====================================================================================================================
DO $pre$
BEGIN
    IF (SELECT count(*) FROM information_schema.columns
         WHERE table_schema = 'auth' AND table_name = 'sessions'
           AND column_name IN ('id', 'user_id', 'created_at', 'updated_at', 'refreshed_at', 'not_after', 'user_agent', 'aal')) <> 8 THEN
        RAISE EXCEPTION 'SID_189_PREFLIGHT: auth.sessions lacks one of id / user_id / created_at / updated_at / refreshed_at / not_after / user_agent / aal';
    END IF;
    IF (SELECT data_type FROM information_schema.columns
         WHERE table_schema = 'auth' AND table_name = 'sessions' AND column_name = 'refreshed_at') <> 'timestamp without time zone' THEN
        RAISE EXCEPTION 'SID_189_PREFLIGHT: auth.sessions.refreshed_at is no longer timestamp without time zone (the UTC conversion below assumes it)';
    END IF;
    IF (SELECT count(*) FROM pg_catalog.pg_constraint c
         WHERE c.contype = 'f' AND c.confrelid = 'auth.sessions'::regclass AND c.confdeltype = 'c'
           AND c.conrelid IN ('auth.refresh_tokens'::regclass, 'auth.mfa_amr_claims'::regclass)) <> 2 THEN
        RAISE EXCEPTION 'SID_189_PREFLIGHT: refresh_tokens / mfa_amr_claims no longer cascade on a session delete';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c
                WHERE c.contype = 'f' AND c.confrelid = 'auth.sessions'::regclass AND c.confdeltype <> 'c') THEN
        RAISE EXCEPTION 'SID_189_PREFLIGHT: a foreign key to auth.sessions does not cascade (a session delete would fail or orphan rows)';
    END IF;
    IF NOT (has_table_privilege(current_user, 'auth.sessions', 'SELECT') AND has_table_privilege(current_user, 'auth.sessions', 'DELETE')) THEN
        RAISE EXCEPTION 'SID_189_PREFLIGHT: the migration owner cannot SELECT / DELETE auth.sessions';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
                WHERE n.nspname = 'public' AND p.proname IN ('fn_my_sessions', 'fn_sign_out_session')) THEN
        RAISE EXCEPTION 'SID_189_PREFLIGHT: fn_my_sessions / fn_sign_out_session already exist (189 applied?)';
    END IF;
END
$pre$;

CREATE FUNCTION public.fn_my_sessions()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_uid   uuid := auth.uid();
    v_sid   uuid := CASE WHEN COALESCE(auth.jwt() ->> 'session_id', '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                         THEN (auth.jwt() ->> 'session_id')::uuid END;
    v_team  boolean;
    v_aal2  boolean;
    v_total integer;
    v_rows  jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('success', false, 'code', 'NOT_SIGNED_IN');
    END IF;
    v_team := EXISTS (SELECT 1 FROM public.team_owner o WHERE o.user_id = v_uid)
           OR EXISTS (SELECT 1 FROM public.team_members m JOIN public.team_roles r ON r.id = m.role_id AND r.archived_at IS NULL
                       WHERE m.user_id = v_uid);
    v_aal2 := COALESCE(auth.jwt() ->> 'aal', '') = 'aal2'
          AND EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = v_sid AND s.user_id = v_uid AND s.aal::text = 'aal2');
    SELECT pg_catalog.count(*)::integer INTO v_total
      FROM auth.sessions s
     WHERE s.user_id = v_uid AND (s.not_after IS NULL OR s.not_after > pg_catalog.now());
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'id', x.id,
               'signed_in_at', x.created_at,
               'last_active_at', x.last_active_at,
               'user_agent', x.user_agent,
               'is_current', x.is_current) ORDER BY x.is_current DESC, x.last_active_at DESC, x.id), '[]'::jsonb)
      INTO v_rows
      FROM (SELECT s.id,
                   COALESCE(s.created_at, s.updated_at) AS created_at,
                   GREATEST(s.updated_at, s.refreshed_at AT TIME ZONE 'UTC', s.created_at) AS last_active_at,
                   pg_catalog.left(s.user_agent, 512) AS user_agent,
                   (v_sid IS NOT NULL AND s.id = v_sid) AS is_current
              FROM auth.sessions s
             WHERE s.user_id = v_uid AND (s.not_after IS NULL OR s.not_after > pg_catalog.now())
             ORDER BY (v_sid IS NOT NULL AND s.id = v_sid) DESC, GREATEST(s.updated_at, s.refreshed_at AT TIME ZONE 'UTC', s.created_at) DESC, s.id
             LIMIT 50) x;
    RETURN pg_catalog.jsonb_build_object('success', true, 'total', v_total, 'can_end_others', (NOT v_team) OR v_aal2, 'sessions', v_rows);
END
$function$;
COMMENT ON FUNCTION public.fn_my_sessions() IS
    'SIGNED-IN-DEVICES (189): the caller''s own live sessions (current first, then most recently active, max 50) + total + can_end_others (team members need an AAL2-bound session). Never returns ip, tag, factor or refresh-token columns. authenticated only.';
REVOKE ALL ON FUNCTION public.fn_my_sessions() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_my_sessions() TO authenticated;

CREATE FUNCTION public.fn_sign_out_session(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_uid  uuid := auth.uid();
    v_sid  uuid := CASE WHEN COALESCE(auth.jwt() ->> 'session_id', '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                        THEN (auth.jwt() ->> 'session_id')::uuid END;
    v_team boolean;
    v_n    integer;
BEGIN
    IF v_uid IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('success', false, 'code', 'NOT_SIGNED_IN');
    END IF;
    IF v_sid IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('success', false, 'code', 'SESSION_UNKNOWN');
    END IF;
    IF p_session_id IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;
    IF p_session_id = v_sid THEN
        RETURN pg_catalog.jsonb_build_object('success', false, 'code', 'CURRENT_SESSION');
    END IF;
    v_team := EXISTS (SELECT 1 FROM public.team_owner o WHERE o.user_id = v_uid)
           OR EXISTS (SELECT 1 FROM public.team_members m JOIN public.team_roles r ON r.id = m.role_id AND r.archived_at IS NULL
                       WHERE m.user_id = v_uid);
    IF v_team AND NOT (COALESCE(auth.jwt() ->> 'aal', '') = 'aal2'
                       AND EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = v_sid AND s.user_id = v_uid AND s.aal::text = 'aal2')) THEN
        RETURN pg_catalog.jsonb_build_object('success', false, 'code', 'AAL2_REQUIRED');
    END IF;
    -- what Supabase itself does on sign-out: the row goes; its refresh tokens and amr claims follow by cascade
    DELETE FROM auth.sessions s WHERE s.id = p_session_id AND s.user_id = v_uid;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n = 0 THEN
        RETURN pg_catalog.jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;
    RETURN pg_catalog.jsonb_build_object('success', true, 'code', 'SIGNED_OUT');
END
$function$;
COMMENT ON FUNCTION public.fn_sign_out_session(uuid) IS
    'SIGNED-IN-DEVICES (189): deletes ONE of the caller''s own sessions (never the current one; team members need an AAL2-bound session). Another user''s or an unknown id → NOT_FOUND. authenticated only.';
REVOKE ALL ON FUNCTION public.fn_sign_out_session(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_sign_out_session(uuid) TO authenticated;

DO $post$
DECLARE
    v_sig text;
    v_def text;
BEGIN
    FOREACH v_sig IN ARRAY ARRAY['public.fn_my_sessions()', 'public.fn_sign_out_session(uuid)'] LOOP
        -- COALESCE: a function without proconfig gives NULL here, which must fail (not pass) the check
        IF NOT COALESCE((SELECT p.prosecdef AND p.proconfig IS NOT DISTINCT FROM ARRAY['search_path=""']
                           FROM pg_catalog.pg_proc p WHERE p.oid = v_sig::regprocedure), false) THEN
            RAISE EXCEPTION '189: % is not SECURITY DEFINER with search_path ""', v_sig;
        END IF;
        IF has_function_privilege('anon', v_sig, 'EXECUTE') OR has_function_privilege('service_role', v_sig, 'EXECUTE')
           OR NOT has_function_privilege('authenticated', v_sig, 'EXECUTE') THEN
            RAISE EXCEPTION '189: % EXECUTE is not authenticated only', v_sig;
        END IF;
        v_def := pg_catalog.pg_get_functiondef(v_sig::regprocedure);
        IF v_def ~* '\m(ip|tag|factor_id|oauth_client_id|scopes|refresh_token_hmac_key|refresh_token_counter)\M' OR v_def ~* 'refresh_tokens' THEN
            RAISE EXCEPTION '189: % reads a column it must never read', v_sig;
        END IF;
    END LOOP;
    -- exactly ONE delete, and it is filtered by the caller (the AAL2 check also mentions s.user_id, so match the statement)
    v_def := pg_catalog.pg_get_functiondef('public.fn_sign_out_session(uuid)'::regprocedure);
    IF pg_catalog.strpos(v_def, 'DELETE FROM auth.sessions s WHERE s.id = p_session_id AND s.user_id = v_uid;') = 0
       OR (SELECT pg_catalog.count(*) FROM pg_catalog.regexp_matches(v_def, '\mDELETE\M', 'gi')) <> 1 THEN
        RAISE EXCEPTION '189: fn_sign_out_session does not delete exactly one own row (the delete must be filtered by auth.uid())';
    END IF;
    IF pg_catalog.pg_get_functiondef('public.fn_my_sessions()'::regprocedure) ~* '\m(DELETE|UPDATE|INSERT)\M' THEN
        RAISE EXCEPTION '189: fn_my_sessions writes';
    END IF;
END
$post$;
