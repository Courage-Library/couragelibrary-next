-- =====================================================================================================================
-- 181 PRIVACY-1 Phase A — self-serve account deletion with a 7-day undo (owner decision #123; mockup #127 approved
--   21 Dec 2026; design docs/legal/ACCOUNT_DELETION_DESIGN_2.md). Owner decisions 20 Dec: community posts stay as
--   "Deleted user"; practice answers kept anonymously; an explicit "Restore my account" tap; a fresh sign-in before the
--   request; team accounts see "Ask the owner".
--
--   1. The "Deleted user" account (fixed id dead0000-0000-4000-8000-000000000001 = lib/privacy/account-deletion.ts
--      TOMBSTONE_USER_ID): an auth.users row with no e-mail, no phone, no password, no identities and no profile,
--      banned until 9999. Rows that must outlive an account (payments by law, anonymous statistics, community posts)
--      are moved to it; nothing links them back to the person.
--   2. Table account_deletion_requests (RLS on, NO table grant to anon / authenticated / service_role — read and
--      written only through the functions below). One PENDING request per account. A DONE row keeps times and counts
--      only (user_id is set to NULL when the account goes).
--   3. Functions (SECURITY DEFINER, search_path '', identity = auth.uid() only — never a caller-supplied user id):
--        fn_request_account_deletion(p_understood)  the caller, after a FRESH sign-in (session amr ≤ 10 min): request
--                                                   → profile inactive + hidden, app_metadata.deletion_pending, every
--                                                   session of the account ended                         (authenticated)
--        fn_restore_account()                       the caller's PENDING request, before erase_after → restored (authenticated)
--        fn_account_deletion_status()               {pending, erase_after, blocked} for the caller (STABLE) (authenticated)
--        fn_erase_next_account()                    ONE due request per call, in the caller's transaction: move the
--                                                   kept rows to the "Deleted user", redact payment webhooks, release
--                                                   the username, delete the auth account (everything else cascades),
--                                                   one ACCOUNT_DELETED audit row with counts only        (service_role)
--      INVOKER helpers (no EXECUTE for any client role): fn_account_deletion__blocker, fn_account_deletion__fresh_signin,
--      fn_account_deletion__redact_payload.
--   4. fn_public_identities is replaced IN PLACE (same signature, class, search_path and grants): an inactive profile
--      and the "Deleted user" account are labelled "Deleted user".
-- SECURITY DEFINER: +4 (allow-list entries with pending_migration). Rollback: docs/database/rollback/181_rollback.sql.
-- No BEGIN / COMMIT (the runner owns the transaction). Apply ONLY per docs/database/MIGRATION_RUNBOOK.md after the
-- LOCAL_PG_TEST cycle and the owner's "go DB".
-- =====================================================================================================================
DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261220000179_team_access_switch.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'PRIVACY_181_PREFLIGHT: 179 is not applied';
    END IF;
    IF to_regclass('public.account_deletion_requests') IS NOT NULL
       OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
                  WHERE n.nspname = 'public' AND (p.proname LIKE 'fn\_account\_deletion%' OR p.proname IN ('fn_request_account_deletion', 'fn_restore_account', 'fn_erase_next_account'))) THEN
        RAISE EXCEPTION 'PRIVACY_181_PREFLIGHT: 181 objects already exist';
    END IF;
    IF EXISTS (SELECT 1 FROM auth.users WHERE id = 'dead0000-0000-4000-8000-000000000001'::uuid) THEN
        RAISE EXCEPTION 'PRIVACY_181_PREFLIGHT: the Deleted-user id is already taken';
    END IF;
    IF to_regprocedure('public.fn_public_identities(uuid[])') IS NULL OR to_regclass('public.team_owner') IS NULL
       OR to_regclass('public.team_members') IS NULL OR to_regclass('public.username_history') IS NULL THEN
        RAISE EXCEPTION 'PRIVACY_181_PREFLIGHT: fn_public_identities / team tables / username_history missing';
    END IF;
    -- the functions run as the migration owner: it must be able to end sessions and delete / update accounts
    IF NOT (has_table_privilege(current_user, 'auth.users', 'INSERT') AND has_table_privilege(current_user, 'auth.users', 'UPDATE')
            AND has_table_privilege(current_user, 'auth.users', 'DELETE') AND has_table_privilege(current_user, 'auth.sessions', 'DELETE')
            AND has_table_privilege(current_user, 'auth.refresh_tokens', 'DELETE')) THEN
        RAISE EXCEPTION 'PRIVACY_181_PREFLIGHT: the migration owner lacks INSERT / UPDATE / DELETE on auth.users or DELETE on auth.sessions / refresh_tokens';
    END IF;
    -- user_profiles.is_active now means "not being deleted": no profile may be inactive for another reason
    IF EXISTS (SELECT 1 FROM public.user_profiles WHERE NOT is_active) THEN
        RAISE EXCEPTION 'PRIVACY_181_PREFLIGHT: an inactive profile exists (is_active gains a meaning in 181)';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1. the "Deleted user" account
INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data,
                        is_sso_user, is_anonymous, banned_until, created_at, updated_at)
VALUES ('00000000-0000-0000-0000-000000000000', 'dead0000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
        NULL, NULL, jsonb_build_object('provider', 'none', 'providers', '[]'::jsonb, 'tombstone', true), '{}'::jsonb,
        false, false, '9999-12-31 00:00:00+00', pg_catalog.now(), pg_catalog.now());

-- ------------------------------------------------------------------ 2. table
CREATE TABLE public.account_deletion_requests (
    id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id                 uuid REFERENCES auth.users (id) ON DELETE SET NULL,
    status                  text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'RESTORED', 'DONE', 'BLOCKED', 'FAILED')),
    requested_at            timestamptz NOT NULL DEFAULT pg_catalog.now(),
    erase_after             timestamptz NOT NULL,
    restored_at             timestamptz,
    processed_at            timestamptz,
    prev_profile_public     boolean,
    prev_leaderboard_opt_in boolean,
    attempts                integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
    next_attempt_at         timestamptz,
    last_error              text CHECK (last_error IS NULL OR last_error ~ '^[0-9A-Z]{5}$'),
    blocked_code            text CHECK (blocked_code IS NULL OR blocked_code IN ('TEAM_ACCOUNT', 'STAFF_HISTORY', 'INSTITUTE_OWNER', 'TOMBSTONE')),
    counts                  jsonb,
    CONSTRAINT account_deletion_requests_pending_has_user CHECK (status <> 'PENDING' OR user_id IS NOT NULL),
    CONSTRAINT account_deletion_requests_window CHECK (erase_after > requested_at)
);
CREATE UNIQUE INDEX uq_account_deletion_requests_pending ON public.account_deletion_requests (user_id) WHERE status = 'PENDING';
CREATE INDEX idx_account_deletion_requests_due ON public.account_deletion_requests (erase_after) WHERE status = 'PENDING';
ALTER TABLE public.account_deletion_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.account_deletion_requests FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE public.account_deletion_requests IS
    'PRIVACY-1 181: self-serve deletion requests (7-day undo). No client grants; only the fn_*account* functions read / write it.';

-- ------------------------------------------------------------------ 3. INVOKER helpers (no client EXECUTE)
-- Why an account may not delete itself here (the screen then says "Ask the owner"). NULL = it may.
--   TEAM_ACCOUNT     the Owner, a team member, or a legacy app_metadata staff role
--   STAFF_HISTORY    named as the actor / author of staff records that are append-only or guarded (the cascade would
--                    have to rewrite them: admin_audit_logs is immutable by design)
--   INSTITUTE_OWNER  owns an institute (ON DELETE RESTRICT; the owner handles it)
CREATE FUNCTION public.fn_account_deletion__blocker(p_uid uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
BEGIN
    IF p_uid IS NULL THEN
        RETURN NULL;
    END IF;
    IF p_uid = 'dead0000-0000-4000-8000-000000000001'::uuid THEN
        RETURN 'TOMBSTONE';
    END IF;
    IF EXISTS (SELECT 1 FROM public.team_owner o WHERE o.user_id = p_uid)
       OR EXISTS (SELECT 1 FROM public.team_members m WHERE m.user_id = p_uid)
       OR EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_uid AND COALESCE(u.raw_app_meta_data ->> 'role', '') IN ('admin', 'staff', 'faculty')) THEN
        RETURN 'TEAM_ACCOUNT';
    END IF;
    IF EXISTS (SELECT 1 FROM public.admin_audit_logs a WHERE a.actor_id = p_uid)
       OR EXISTS (SELECT 1 FROM public.document_versions d WHERE d.approved_by_user_id = p_uid)
       OR EXISTS (SELECT 1 FROM public.exam_doc_versions d WHERE d.approved_by_user_id = p_uid)
       OR EXISTS (SELECT 1 FROM public.question_version_authoring a WHERE a.created_by = p_uid OR a.reviewed_by = p_uid)
       OR EXISTS (SELECT 1 FROM public.exam_syllabus_versions v WHERE v.created_by = p_uid OR v.published_by = p_uid)
       OR EXISTS (SELECT 1 FROM public.exam_syllabus_canonical_mappings m WHERE m.reviewed_by = p_uid)
       OR EXISTS (SELECT 1 FROM public.current_affairs_article_versions v WHERE v.created_by = p_uid OR v.reviewed_by = p_uid) THEN
        RETURN 'STAFF_HISTORY';
    END IF;
    IF EXISTS (SELECT 1 FROM public.institutes i WHERE i.owner_user_id = p_uid) THEN
        RETURN 'INSTITUTE_OWNER';
    END IF;
    RETURN NULL;
END
$$;

-- The caller's session was started by a first-factor sign-in at most 10 minutes ago (GoTrue's amr claim: one entry per
-- authentication method of THIS session, with its unix time; refreshing a token never changes it). MFA steps, token
-- refreshes, recovery and invite links do not count.
CREATE FUNCTION public.fn_account_deletion__fresh_signin()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(auth.jwt() -> 'amr') = 'array' THEN auth.jwt() -> 'amr' ELSE '[]'::jsonb END) e
         WHERE e ->> 'method' IN ('password', 'oauth', 'id_token', 'otp', 'magiclink', 'email/signup', 'sso/saml', 'web3')
           AND (e ->> 'timestamp') ~ '^[0-9]{9,11}$'
           AND (e ->> 'timestamp')::bigint >= extract(epoch FROM pg_catalog.now() - interval '10 minutes')::bigint
           AND (e ->> 'timestamp')::bigint <= extract(epoch FROM pg_catalog.now() + interval '1 minute')::bigint
    )
$$;

-- A Razorpay webhook body with every payer detail removed: the payment / order / refund entities keep only the
-- accounting keys below (no e-mail, phone, VPA, card, bank, wallet, notes or address).
CREATE FUNCTION public.fn_account_deletion__redact_payload(p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_keep constant text[] := ARRAY['id', 'entity', 'amount', 'amount_paid', 'amount_due', 'amount_refunded', 'currency', 'status',
                                    'order_id', 'payment_id', 'invoice_id', 'receipt', 'method', 'captured', 'refund_status', 'fee',
                                    'tax', 'error_code', 'error_reason', 'attempts', 'created_at', 'speed_processed', 'speed_requested'];
    v_out  jsonb := p;
    v_ent  text;
BEGIN
    IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
        RETURN p;
    END IF;
    FOREACH v_ent IN ARRAY ARRAY['payment', 'order', 'refund'] LOOP
        IF jsonb_typeof(p #> ARRAY['payload', v_ent, 'entity']) = 'object' THEN
            v_out := jsonb_set(v_out, ARRAY['payload', v_ent, 'entity'],
                               COALESCE((SELECT jsonb_object_agg(k.key, k.value)
                                           FROM jsonb_each(p #> ARRAY['payload', v_ent, 'entity']) k
                                          WHERE k.key = ANY (v_keep)), '{}'::jsonb));
        END IF;
    END LOOP;
    RETURN v_out || jsonb_build_object('redacted', 'ACCOUNT_DELETED');
END
$$;

REVOKE ALL ON FUNCTION public.fn_account_deletion__blocker(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_account_deletion__fresh_signin() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_account_deletion__redact_payload(jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- ------------------------------------------------------------------ 4. client functions
CREATE FUNCTION public.fn_request_account_deletion(p_understood boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid     uuid := auth.uid();
    v_block   text;
    v_req     record;
    v_prof    record;
    v_id      uuid;
    v_until   timestamptz;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_SIGNED_IN');
    END IF;
    IF p_understood IS NOT TRUE THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_CONFIRMED');
    END IF;
    v_block := public.fn_account_deletion__blocker(v_uid);
    IF v_block IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'code', v_block);
    END IF;
    SELECT r.id, r.erase_after INTO v_req FROM public.account_deletion_requests r WHERE r.user_id = v_uid AND r.status = 'PENDING';
    IF FOUND THEN
        RETURN jsonb_build_object('success', true, 'code', 'ALREADY_PENDING', 'erase_after', v_req.erase_after);
    END IF;
    IF NOT public.fn_account_deletion__fresh_signin() THEN
        RETURN jsonb_build_object('success', false, 'code', 'REAUTH_REQUIRED');
    END IF;

    SELECT p.profile_public, p.leaderboard_opt_in INTO v_prof FROM public.user_profiles p WHERE p.id = v_uid FOR UPDATE;
    v_until := pg_catalog.now() + interval '7 days';
    BEGIN
        INSERT INTO public.account_deletion_requests (user_id, status, erase_after, prev_profile_public, prev_leaderboard_opt_in)
        VALUES (v_uid, 'PENDING', v_until, v_prof.profile_public, v_prof.leaderboard_opt_in)
        RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
        -- a parallel request won: answer like the idempotent path
        SELECT r.erase_after INTO v_until FROM public.account_deletion_requests r WHERE r.user_id = v_uid AND r.status = 'PENDING';
        RETURN jsonb_build_object('success', true, 'code', 'ALREADY_PENDING', 'erase_after', v_until);
    END;
    -- hidden at once: not public, not on any leaderboard, labelled "Deleted user" (fn_public_identities)
    UPDATE public.user_profiles
       SET is_active = false, profile_public = false, leaderboard_opt_in = false, updated_at = pg_catalog.now()
     WHERE id = v_uid;
    -- the server-written flag the middleware reads (users cannot write app_metadata); then every session ends
    UPDATE auth.users
       SET raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('deletion_pending', true),
           updated_at = pg_catalog.now()
     WHERE id = v_uid;
    DELETE FROM auth.refresh_tokens WHERE user_id = v_uid::text;
    DELETE FROM auth.sessions WHERE user_id = v_uid;
    RETURN jsonb_build_object('success', true, 'code', 'PENDING', 'erase_after', v_until);
END
$$;

CREATE FUNCTION public.fn_restore_account()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_req record;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_SIGNED_IN');
    END IF;
    SELECT r.* INTO v_req FROM public.account_deletion_requests r WHERE r.user_id = v_uid AND r.status = 'PENDING' FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'code', 'NO_REQUEST');
    END IF;
    IF pg_catalog.now() >= v_req.erase_after THEN
        RETURN jsonb_build_object('success', false, 'code', 'TOO_LATE', 'erase_after', v_req.erase_after);
    END IF;
    UPDATE public.account_deletion_requests SET status = 'RESTORED', restored_at = pg_catalog.now() WHERE id = v_req.id;
    UPDATE public.user_profiles p
       SET is_active = true,
           profile_public = COALESCE(v_req.prev_profile_public, false) AND p.username IS NOT NULL AND p.adult_confirmed_at IS NOT NULL,
           leaderboard_opt_in = COALESCE(v_req.prev_leaderboard_opt_in, false) AND p.adult_confirmed_at IS NOT NULL,
           updated_at = pg_catalog.now()
     WHERE p.id = v_uid;
    UPDATE auth.users SET raw_app_meta_data = raw_app_meta_data - 'deletion_pending', updated_at = pg_catalog.now() WHERE id = v_uid;
    RETURN jsonb_build_object('success', true, 'code', 'RESTORED');
END
$$;

CREATE FUNCTION public.fn_account_deletion_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid   uuid := auth.uid();
    v_until timestamptz;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('signed_in', false, 'pending', false, 'erase_after', NULL, 'blocked', NULL);
    END IF;
    SELECT r.erase_after INTO v_until FROM public.account_deletion_requests r WHERE r.user_id = v_uid AND r.status = 'PENDING';
    RETURN jsonb_build_object('signed_in', true, 'pending', v_until IS NOT NULL, 'erase_after', v_until,
                              'blocked', public.fn_account_deletion__blocker(v_uid));
END
$$;

-- ------------------------------------------------------------------ 5. the erase job (service_role; one request per call)
CREATE FUNCTION public.fn_erase_next_account()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_t      constant uuid := 'dead0000-0000-4000-8000-000000000001';
    v_req    record;
    v_uid    uuid;
    v_block  text;
    v_n      integer;
    v_counts jsonb := '{}'::jsonb;
    v_err    text;
    v_orders text[];
    v_pays   text[];
BEGIN
    SELECT r.* INTO v_req
      FROM public.account_deletion_requests r
     WHERE r.status = 'PENDING' AND COALESCE(r.next_attempt_at, r.erase_after) <= pg_catalog.now()
     ORDER BY r.erase_after, r.id
     LIMIT 1
       FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('processed', false);
    END IF;
    v_uid := v_req.user_id;

    -- an account that became a team account (or similar) during the window is not erased: the owner handles it
    v_block := public.fn_account_deletion__blocker(v_uid);
    IF v_block IS NOT NULL THEN
        UPDATE public.account_deletion_requests SET status = 'BLOCKED', blocked_code = v_block, processed_at = pg_catalog.now() WHERE id = v_req.id;
        INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value, reason)
        VALUES (NULL, 'system:account-erase', 'ACCOUNT_ERASE_BLOCKED', 'account_deletion_request', v_req.id::text, NULL,
                jsonb_build_object('blocked_code', v_block), 'PRIVACY-1 #123: the account cannot delete itself; ask the owner');
        RETURN jsonb_build_object('processed', true, 'request_id', v_req.id, 'status', 'BLOCKED', 'code', v_block);
    END IF;

    BEGIN
        -- payment webhook bodies of this account's orders / payments lose every payer detail (kept for accounting only)
        SELECT COALESCE(array_agg(o.gateway_order_id) FILTER (WHERE o.gateway_order_id IS NOT NULL), '{}') INTO v_orders
          FROM public.payment_orders o WHERE o.user_id = v_uid;
        SELECT COALESCE(array_agg(t.gateway_payment_id) FILTER (WHERE t.gateway_payment_id IS NOT NULL), '{}') INTO v_pays
          FROM public.payment_transactions t JOIN public.payment_orders o ON o.id = t.order_id WHERE o.user_id = v_uid;
        UPDATE public.payment_webhook_events w
           SET raw_payload = public.fn_account_deletion__redact_payload(w.raw_payload)
         WHERE NOT (w.raw_payload ? 'redacted')
           AND (w.raw_payload #>> '{payload,payment,entity,order_id}' = ANY (v_orders)
                OR w.raw_payload #>> '{payload,order,entity,id}' = ANY (v_orders)
                OR w.raw_payload #>> '{payload,payment,entity,id}' = ANY (v_pays)
                OR w.raw_payload #>> '{payload,refund,entity,payment_id}' = ANY (v_pays));
        GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('payment_webhook_events_redacted', v_n);

        -- kept by law, without the person: payments, receipts, invoices (as issued), coupons, refund approvals
        UPDATE public.payment_orders SET user_id = v_t WHERE user_id = v_uid;
        GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('payment_orders', v_n);
        UPDATE public.payment_receipts SET user_id = v_t WHERE user_id = v_uid;
        GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('payment_receipts', v_n);
        UPDATE public.billing_invoices SET user_id = v_t WHERE user_id = v_uid;
        GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('billing_invoices', v_n);
        UPDATE public.coupon_redemptions SET user_id = v_t WHERE user_id = v_uid;
        GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('coupon_redemptions', v_n);
        UPDATE public.pro_refund_approvals SET user_id = v_t WHERE user_id = v_uid;
        GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('pro_refund_approvals', v_n);

        -- anonymous statistics: unfinished attempts are closed first (the one-open-attempt-a-day index), IPs cleared
        UPDATE public.test_attempts SET status = 'abandoned', updated_at = pg_catalog.now()
         WHERE user_id = v_uid AND status = 'in_progress' AND submitted_at IS NULL;
        UPDATE public.test_attempts SET user_id = v_t, client_ip = NULL WHERE user_id = v_uid;
        GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('test_attempts', v_n);
        UPDATE public.test_results SET user_id = v_t WHERE user_id = v_uid;
        GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('test_results', v_n);
        -- practice answers (owner decision 20 Dec): kept anonymously; a row the "Deleted user" already holds for the same
        -- set and question (practically never: set ids are random per student) is dropped instead
        DELETE FROM public.practice_answers p
         WHERE p.user_id = v_uid
           AND EXISTS (SELECT 1 FROM public.practice_answers t WHERE t.user_id = v_t AND t.set_id = p.set_id AND t.question_version_id = p.question_version_id);
        UPDATE public.practice_answers SET user_id = v_t WHERE user_id = v_uid;
        GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('practice_answers', v_n);
        -- the coin ledger stays balanced; the wallet goes with the account (coins are lost, #106)
        UPDATE public.coin_ledger SET user_id = v_t WHERE user_id = v_uid;
        GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('coin_ledger', v_n);
        -- leaderboard history shown as "Deleted user"; one row per board and week for the "Deleted user" (a second
        -- deleted student on the same board and week loses that row)
        DELETE FROM public.leaderboard_weekly_snapshots s
         WHERE s.user_id = v_uid
           AND EXISTS (SELECT 1 FROM public.leaderboard_weekly_snapshots t
                        WHERE t.user_id = v_t AND t.week_start_date = s.week_start_date AND t.leaderboard_type = s.leaderboard_type
                          AND t.exam_id IS NOT DISTINCT FROM s.exam_id);
        UPDATE public.leaderboard_weekly_snapshots SET user_id = v_t WHERE user_id = v_uid;
        GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('leaderboard_weekly_snapshots', v_n);
        -- community posts stay as "Deleted user" (owner decision 20 Dec): other students' replies are kept
        UPDATE public.discussion_threads SET author_id = v_t WHERE author_id = v_uid;
        GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('discussion_threads', v_n);
        UPDATE public.discussion_messages SET author_id = v_t WHERE author_id = v_uid;
        GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('discussion_messages', v_n);
        -- the username is released now; the 30-day hold (#120) then runs from today
        UPDATE public.username_history SET released_at = pg_catalog.now() WHERE user_id = v_uid AND released_at IS NULL;
        UPDATE public.username_history SET user_id = v_t WHERE user_id = v_uid;
        GET DIAGNOSTICS v_n = ROW_COUNT; v_counts := v_counts || jsonb_build_object('username_history', v_n);

        -- the request is closed BEFORE the account goes (its user_id is then set to NULL by the foreign key)
        UPDATE public.account_deletion_requests
           SET status = 'DONE', processed_at = pg_catalog.now(), attempts = attempts + 1, last_error = NULL, counts = v_counts
         WHERE id = v_req.id;
        -- everything else (profile, progress, mistakes, notes, wallet, tickets, notifications, entitlements, sessions,
        -- identities, …) goes with the account (ON DELETE CASCADE)
        DELETE FROM auth.users WHERE id = v_uid;
        GET DIAGNOSTICS v_n = ROW_COUNT;
        IF v_n <> 1 THEN
            RAISE EXCEPTION 'ACCOUNT_ERASE: the account row was not deleted' USING ERRCODE = 'P0001';
        END IF;
        INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value, reason)
        VALUES (NULL, 'system:account-erase', 'ACCOUNT_DELETED', 'account_deletion_request', v_req.id::text, NULL, v_counts,
                'PRIVACY-1 #123: deleted after the 7-day undo window');
    EXCEPTION WHEN OTHERS THEN
        v_err := SQLSTATE;
        UPDATE public.account_deletion_requests
           SET attempts = LEAST(attempts + 1, 10), last_error = v_err, next_attempt_at = pg_catalog.now() + interval '20 hours',
               status = CASE WHEN attempts + 1 >= 3 THEN 'FAILED' ELSE 'PENDING' END
         WHERE id = v_req.id;
        INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value, reason)
        VALUES (NULL, 'system:account-erase', 'ACCOUNT_ERASE_FAILED', 'account_deletion_request', v_req.id::text, NULL,
                jsonb_build_object('sqlstate', v_err, 'attempt', v_req.attempts + 1), 'PRIVACY-1 #123: retried after 20 hours, 3 attempts');
        RETURN jsonb_build_object('processed', true, 'request_id', v_req.id, 'status', CASE WHEN v_req.attempts + 1 >= 3 THEN 'FAILED' ELSE 'RETRY' END, 'code', v_err);
    END;
    RETURN jsonb_build_object('processed', true, 'request_id', v_req.id, 'status', 'DONE', 'counts', v_counts);
END
$$;

REVOKE ALL ON FUNCTION public.fn_request_account_deletion(boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_restore_account() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_account_deletion_status() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_erase_next_account() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_request_account_deletion(boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_restore_account() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_account_deletion_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_erase_next_account() TO service_role;

-- ------------------------------------------------------------------ 6. "Deleted user" label (replaced in place)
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
           CASE WHEN NOT p.is_active THEN 'Deleted user'
                WHEN t.team THEN 'Courage Library Team'
                ELSE coalesce(p.username, 'Member') END,
           t.team AND p.is_active
      FROM public.user_profiles p
      LEFT JOIN auth.users u ON u.id = p.id
      CROSS JOIN LATERAL (SELECT coalesce(u.raw_app_meta_data ->> 'role', '') IN ('admin', 'staff') AS team) t
     WHERE p.id = ANY (p_ids)
    UNION ALL
    SELECT 'dead0000-0000-4000-8000-000000000001'::uuid, 'Deleted user'::text, false
     WHERE 'dead0000-0000-4000-8000-000000000001'::uuid = ANY (p_ids);
END
$function$;
