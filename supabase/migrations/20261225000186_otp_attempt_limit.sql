-- =====================================================================================================================
-- 186 OTP-ATTEMPT-LIMIT (owner 25 Dec 2026, docs/ops/OTP_ATTEMPT_LIMIT_STEP0.md): at most 5 tries per e-mail code.
--
--   The code screen verifies on the server, so Supabase counts every student against the Worker's address and has no
--   per-code limit of its own. The app now counts tries itself, per code kind and address:
--     - key_hash = HMAC-SHA-256(OTP_COUNTER_HMAC_KEY, kind | lower(e-mail)), computed in the Worker. Only these 32 bytes
--       reach the database: no e-mail, no IP, no user id. The key is a dedicated Worker secret the database never sees.
--     - 'reset' when a code is sent (sign-up, reset request, resend): tries 0, the row lives 15 minutes.
--     - 'claim' before every check: tries + 1, atomically (parallel guesses cannot pass 5); answers 'ok' up to 5,
--       'blocked' after. Deletes at most 20 expired rows first (bounded purge). An expired row starts again at 1.
--     - 'clear' after a correct code: the row is deleted.
--   Table: RLS on, NO policies, no privileges for anyone (PUBLIC, anon, authenticated, service_role). The only way in is
--   public.fn_otp_attempt: SECURITY DEFINER, search_path '', EXECUTE for service_role only (owner, 25 Dec 2026).
--   SECDEF +1 (B-service). The check at the end refuses (rolls the migration back) if any of that is not so.
-- ROLLBACK: docs/database/rollback/186_rollback.sql
-- =====================================================================================================================

CREATE TABLE public.otp_attempts (
    key_hash   bytea       PRIMARY KEY CHECK (octet_length(key_hash) = 32),
    tries      integer     NOT NULL DEFAULT 0 CHECK (tries BETWEEN 0 AND 1000),
    expires_at timestamptz NOT NULL
);
CREATE INDEX otp_attempts_expires_at_idx ON public.otp_attempts (expires_at);
COMMENT ON TABLE public.otp_attempts IS 'OTP-ATTEMPT-LIMIT (186): tries per e-mail code; key_hash = HMAC of kind + address (no e-mail, IP or user id stored); rows live 15 minutes; only fn_otp_attempt reads or writes it.';
ALTER TABLE public.otp_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.otp_attempts FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_otp_attempt(p_key text, p_action text)
 RETURNS text
 LANGUAGE plpgsql
 VOLATILE
 SECURITY DEFINER
 SET search_path = ''
AS $function$
DECLARE
    v_key   bytea;
    v_tries integer;
BEGIN
    IF p_key IS NULL OR p_key !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'OTP_KEY_SHAPE' USING ERRCODE = '22023';
    END IF;
    v_key := pg_catalog.decode(p_key, 'hex');

    IF p_action = 'reset' THEN
        INSERT INTO public.otp_attempts AS a (key_hash, tries, expires_at)
        VALUES (v_key, 0, pg_catalog.now() + interval '15 minutes')
        ON CONFLICT (key_hash) DO UPDATE SET tries = 0, expires_at = EXCLUDED.expires_at;
        RETURN 'ok';
    ELSIF p_action = 'clear' THEN
        DELETE FROM public.otp_attempts WHERE key_hash = v_key;
        RETURN 'ok';
    ELSIF p_action = 'claim' THEN
        DELETE FROM public.otp_attempts
         WHERE key_hash IN (SELECT o.key_hash FROM public.otp_attempts o
                             WHERE o.expires_at < pg_catalog.now() AND o.key_hash <> v_key
                             ORDER BY o.expires_at LIMIT 20);
        INSERT INTO public.otp_attempts AS a (key_hash, tries, expires_at)
        VALUES (v_key, 1, pg_catalog.now() + interval '15 minutes')
        ON CONFLICT (key_hash) DO UPDATE
           SET tries      = CASE WHEN a.expires_at < pg_catalog.now() THEN 1 ELSE LEAST(a.tries + 1, 1000) END,
               expires_at = CASE WHEN a.expires_at < pg_catalog.now() THEN EXCLUDED.expires_at ELSE a.expires_at END
        RETURNING a.tries INTO v_tries;
        RETURN CASE WHEN v_tries <= 5 THEN 'ok' ELSE 'blocked' END;
    END IF;
    RAISE EXCEPTION 'OTP_ACTION' USING ERRCODE = '22023';
END
$function$;
COMMENT ON FUNCTION public.fn_otp_attempt(text, text) IS 'OTP-ATTEMPT-LIMIT (186): reset (a code was sent) / claim (one try; ok up to 5, then blocked) / clear (correct code) for one HMAC key; service_role only.';
REVOKE ALL ON FUNCTION public.fn_otp_attempt(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_otp_attempt(text, text) TO service_role;

DO $$
BEGIN
    IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid = 'public.otp_attempts'::regclass) THEN
        RAISE EXCEPTION '186: RLS is off on otp_attempts';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_policy p WHERE p.polrelid = 'public.otp_attempts'::regclass) THEN
        RAISE EXCEPTION '186: otp_attempts has a policy';
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.role_table_grants g
                WHERE g.table_schema = 'public' AND g.table_name = 'otp_attempts'
                  AND g.grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')) THEN
        RAISE EXCEPTION '186: otp_attempts has a privilege for a client role';
    END IF;
    IF has_function_privilege('anon', 'public.fn_otp_attempt(text, text)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_otp_attempt(text, text)', 'EXECUTE')
       OR NOT has_function_privilege('service_role', 'public.fn_otp_attempt(text, text)', 'EXECUTE') THEN
        RAISE EXCEPTION '186: fn_otp_attempt EXECUTE is not service_role only';
    END IF;
    IF NOT (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""']
              FROM pg_catalog.pg_proc p WHERE p.oid = 'public.fn_otp_attempt(text, text)'::regprocedure) THEN
        RAISE EXCEPTION '186: fn_otp_attempt is not SECURITY DEFINER with search_path ""';
    END IF;
END
$$;
