-- =====================================================================================================================
-- 184 MFA-FACTOR-REMOVED-SESSION (owner APPROVED 2026-12-21: "Session row + factor") — the team MFA rule is bound to the
-- live session and to a factor that still exists.
--
--   Before: fn_team__mfa_ok() (178) trusted the access token's "aal" claim alone. Supabase downgrades the SESSION ROW
--   (auth.sessions.aal → aal1, factor_id → NULL) when a factor is deleted and deletes the row on sign-out, but a token
--   already issued keeps "aal": "aal2" until it expires, so that session kept full team access for up to one token
--   lifetime (seen 21 Dec: a removed factor, "You're already verified").
--   After: when MFA is required (unchanged switch: fn_admin_mfa_required()), ALL of
--     1. the token's "aal" claim is aal2 (as before);
--     2. the token's "session_id" is a well-formed uuid AND that auth.sessions row exists, belongs to auth.uid() and is
--        still aal2 (a deleted factor or a sign-out ends team access at once);
--     3. auth.uid() has a verified TOTP factor in auth.mfa_factors.
--   A missing / malformed session_id → deny (fails closed). Flag off → allowed, exactly as before.
--
--   ONE function replaced (CREATE OR REPLACE keeps its owner and ACL: still no EXECUTE for any client role). It stays
--   SECURITY INVOKER and is only ever called from the 178 / 179 SECURITY DEFINER checks (fn_is_owner, fn_is_team,
--   fn_has_permission, fn_my_access and the owner-only writers), which run as the migration owner — the reads of
--   auth.sessions / auth.mfa_factors happen there. No new SECURITY DEFINER function, no grant, no table, no data change.
--   Independent of the unapplied 180–183 (none of them redefines this function): the owner's slot applies 184 right after
--   the RBAC R-M flip, before 180.
--   BREAK-GLASS (team locked out): docs/auth/ADMIN_MFA.md "Break-glass" — set-admin-mfa-flag.cjs turns the DB flag off.
-- Rollback: docs/database/rollback/184_rollback.sql (the exact 178 body). Gate: scripts/live/test_mfa_session_bound.cjs.
-- No BEGIN / COMMIT (the runner owns the transaction). Apply ONLY per docs/database/MIGRATION_RUNBOOK.md after the
-- LOCAL_PG_TEST cycle, the pre-apply session_id check (gate --check-claims) and the owner's "go DB".
-- =====================================================================================================================
DO $pre$
DECLARE
    v_def text;
BEGIN
    SELECT pg_get_functiondef(p.oid) INTO v_def
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'fn_team__mfa_ok' AND p.pronargs = 0;
    IF v_def IS NULL THEN
        RAISE EXCEPTION 'MFA_184_PREFLIGHT: public.fn_team__mfa_ok() missing (178 not applied)';
    END IF;
    IF v_def LIKE '%session_id%' THEN
        RAISE EXCEPTION 'MFA_184_PREFLIGHT: fn_team__mfa_ok() is already session-bound (184 applied)';
    END IF;
    IF v_def NOT LIKE '%auth.jwt() ->> ''aal''%' THEN
        RAISE EXCEPTION 'MFA_184_PREFLIGHT: fn_team__mfa_ok() is not the 178 body — stop and compare';
    END IF;
    IF NOT (has_table_privilege(current_user, 'auth.sessions', 'SELECT') AND has_table_privilege(current_user, 'auth.mfa_factors', 'SELECT')) THEN
        RAISE EXCEPTION 'MFA_184_PREFLIGHT: the migration owner cannot read auth.sessions / auth.mfa_factors';
    END IF;
    IF (SELECT count(*) FROM information_schema.columns
         WHERE table_schema = 'auth' AND table_name = 'sessions' AND column_name IN ('id', 'user_id', 'aal')) <> 3 THEN
        RAISE EXCEPTION 'MFA_184_PREFLIGHT: auth.sessions has no id / user_id / aal';
    END IF;
END
$pre$;

CREATE OR REPLACE FUNCTION public.fn_team__mfa_ok()
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT NOT public.fn_admin_mfa_required()
        OR (COALESCE(auth.jwt() ->> 'aal', '') = 'aal2'
            AND EXISTS (SELECT 1 FROM auth.sessions s
                         WHERE s.id = (CASE WHEN COALESCE(auth.jwt() ->> 'session_id', '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                                            THEN (auth.jwt() ->> 'session_id')::uuid END)
                           AND s.user_id = auth.uid()
                           AND s.aal::text = 'aal2')
            AND EXISTS (SELECT 1 FROM auth.mfa_factors f
                         WHERE f.user_id = auth.uid() AND f.status::text = 'verified' AND f.factor_type::text = 'totp'));
$$;
COMMENT ON FUNCTION public.fn_team__mfa_ok() IS
    '184: the team MFA rule — flag off, or (token aal2 AND its auth.sessions row still aal2 for the same user AND a verified TOTP factor). Missing / malformed session_id → false.';

DO $post$
DECLARE
    v_def text;
BEGIN
    SELECT pg_get_functiondef(p.oid) INTO v_def
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'fn_team__mfa_ok' AND p.pronargs = 0 AND NOT p.prosecdef;
    IF v_def IS NULL OR v_def NOT LIKE '%auth.sessions%' OR v_def NOT LIKE '%auth.mfa_factors%' OR v_def NOT LIKE '%SET search_path TO ''''%' THEN
        RAISE EXCEPTION 'MFA_184_POSTFLIGHT: fn_team__mfa_ok() not replaced as an INVOKER function with search_path ''''';
    END IF;
    IF has_function_privilege('anon', 'public.fn_team__mfa_ok()', 'EXECUTE') OR has_function_privilege('authenticated', 'public.fn_team__mfa_ok()', 'EXECUTE') THEN
        RAISE EXCEPTION 'MFA_184_POSTFLIGHT: a client role can EXECUTE fn_team__mfa_ok()';
    END IF;
END
$post$;
