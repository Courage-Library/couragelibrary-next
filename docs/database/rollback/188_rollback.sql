-- =====================================================================================================================
-- Rollback for 20261226000188_onboard_fix_1_deletion.sql (ONBOARD-FIX-1 Part B, deletion). Only on an owner / architect
-- instruction. Deploy the code that calls fn_request_account_deletion(p_understood) only (no p_survey) FIRST.
-- Restores 181's fn_request_account_deletion(boolean) (7 days) and fn_erase_next_account (no purge), and drops the
-- survey table. DATA: the exit-survey answers are DROPPED (the backup taken before the apply keeps them). Pending
-- requests keep their erase_after (a 15-day window already given is honoured; restore and erase read erase_after).
-- ROLLBACK-CHAIN: run first: none
-- =====================================================================================================================
DROP FUNCTION IF EXISTS public.fn_request_account_deletion(boolean, jsonb);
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

CREATE OR REPLACE FUNCTION public.fn_erase_next_account()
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
GRANT EXECUTE ON FUNCTION public.fn_request_account_deletion(boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.fn_erase_next_account() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_erase_next_account() TO service_role;

DROP TABLE IF EXISTS public.account_deletion_survey;
COMMENT ON TABLE public.account_deletion_requests IS
    'PRIVACY-1 181: self-serve deletion requests (7-day undo). No client grants; only the fn_*account* functions read / write it.';
