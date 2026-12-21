-- Rollback for 20261221000181_account_deletion.sql (PRIVACY-1 Phase A). Only on an owner / architect instruction.
-- Roll back the app release FIRST (its pages and the erase route call these functions), or set ACCOUNT_DELETION_ENABLED off.
-- Restores fn_public_identities exactly as 134 / 177 left it, gives every PENDING account back (profile active, its
-- public / leaderboard choices as they were, the app_metadata flag removed), then drops the 181 functions and table.
-- The "Deleted user" account is removed only while nothing points to it: once an account has been erased, the kept
-- rows (payments, attempts, posts …) reference it and this rollback STOPS (ROLLBACK_181: …) — after a first erase the
-- way back is a forward fix, never a rollback (those rows belong to no one else).
-- KEPT on purpose: the ACCOUNT_* rows in admin_audit_logs (append-only by design — AUDIT_LOG_IMMUTABLE).
-- ROLLBACK-CHAIN: run first: none
DO $rb$
BEGIN
    IF EXISTS (SELECT 1 FROM public.account_deletion_requests WHERE status = 'DONE') THEN
        RAISE EXCEPTION 'ROLLBACK_181: accounts were already erased — their kept rows point to the Deleted-user account; use a forward fix';
    END IF;
END
$rb$;

UPDATE public.user_profiles p
   SET is_active = true,
       profile_public = COALESCE(r.prev_profile_public, false) AND p.username IS NOT NULL AND p.adult_confirmed_at IS NOT NULL,
       leaderboard_opt_in = COALESCE(r.prev_leaderboard_opt_in, false) AND p.adult_confirmed_at IS NOT NULL,
       updated_at = now()
  FROM public.account_deletion_requests r
 WHERE r.status = 'PENDING' AND r.user_id = p.id;
UPDATE auth.users SET raw_app_meta_data = raw_app_meta_data - 'deletion_pending' WHERE raw_app_meta_data ? 'deletion_pending';

CREATE OR REPLACE FUNCTION public.fn_public_identities(p_ids uuid[])
RETURNS TABLE(id uuid, label text, is_team boolean)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
    IF p_ids IS NULL OR cardinality(p_ids) = 0 THEN
        RETURN;
    END IF;
    IF cardinality(p_ids) > 100 THEN
        RAISE EXCEPTION 'PUBLIC_IDENTITIES: at most 100 ids per call' USING ERRCODE = '22023';
    END IF;
    RETURN QUERY
    SELECT p.id,
           CASE WHEN t.team THEN 'Courage Library Team' ELSE coalesce(p.username, 'Member') END,
           t.team
      FROM public.user_profiles p
      LEFT JOIN auth.users u ON u.id = p.id
      CROSS JOIN LATERAL (SELECT coalesce(u.raw_app_meta_data ->> 'role', '') IN ('admin', 'staff') AS team) t
     WHERE p.id = ANY (p_ids);
END
$function$;

DROP FUNCTION IF EXISTS public.fn_erase_next_account();
DROP FUNCTION IF EXISTS public.fn_account_deletion_status();
DROP FUNCTION IF EXISTS public.fn_restore_account();
DROP FUNCTION IF EXISTS public.fn_request_account_deletion(boolean);
DROP FUNCTION IF EXISTS public.fn_account_deletion__redact_payload(jsonb);
DROP FUNCTION IF EXISTS public.fn_account_deletion__fresh_signin();
DROP FUNCTION IF EXISTS public.fn_account_deletion__blocker(uuid);
DROP TABLE IF EXISTS public.account_deletion_requests;

-- the Deleted-user account: refused by the foreign keys (RESTRICT) if anything still points to it
DELETE FROM auth.users WHERE id = 'dead0000-0000-4000-8000-000000000001'::uuid;
