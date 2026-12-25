-- =====================================================================================================================
-- 188 ONBOARD-FIX-1 Part B — deletion (owner 25 + 26 Dec 2026; docs/ops/ONBOARD_FIX_1_STEP0.md §3 + §5; legal wording
-- docs/legal/ONBOARD_FIX_1_PART_B_LEGAL_DRAFT.md, approved 26 Dec, published only after the student notice + 7 days).
--   1. Cool-off 7 → 15 days: fn_request_account_deletion sets erase_after = now() + 15 days. Every other step of 181 is
--      unchanged: blockers, the FRESH sign-in check (amr ≤ 10 minutes), hide at once, deletion_pending flag, all sessions
--      end; a sign-in alone never restores (fn_restore_account, the explicit "Restore my account", unchanged).
--   2. Exit survey: table account_deletion_survey — 4 fixed-code columns (NULL = skipped), answered_month (the 1st of the
--      month, never a time), NO user id, NO free text. Written ONLY inside fn_request_account_deletion (new optional
--      p_survey jsonb; unknown keys / values are dropped, never stored), once per real new request. RLS on, no policies,
--      no privileges for anyone (PUBLIC, anon, authenticated, service_role): there is no client read or write path.
--   3. Retention 12 months: fn_erase_next_account (the daily erase job, service_role) first deletes the answers of the
--      same calendar month one year earlier. Its body is otherwise 181's, unchanged.
--   fn_request_account_deletion(boolean) is replaced by fn_request_account_deletion(boolean, jsonb) (same grants:
--   EXECUTE for authenticated only). SECDEF count unchanged (one signature out, one in; allow-list key updated).
--   The deletion switch (ACCOUNT_DELETION_ENABLED) stays OFF; nothing here turns it on.
-- ROLLBACK: docs/database/rollback/188_rollback.sql
-- No BEGIN / COMMIT (the runner owns the transaction). Apply ONLY per docs/database/MIGRATION_RUNBOOK.md after the
-- owner's "go DB".
-- =====================================================================================================================
DO $pre$
BEGIN
    IF to_regprocedure('public.fn_request_account_deletion(boolean)') IS NULL THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_188_PRE: fn_request_account_deletion(boolean) not found (181)';
    END IF;
    IF to_regprocedure('public.fn_erase_next_account()') IS NULL THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_188_PRE: fn_erase_next_account() not found (181)';
    END IF;
    IF to_regclass('public.account_deletion_survey') IS NOT NULL THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_188_PRE: account_deletion_survey already exists';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 2. the survey table
CREATE TABLE public.account_deletion_survey (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    answered_month date NOT NULL CHECK (answered_month = date_trunc('month', answered_month)::date),
    reason         text CHECK (reason IS NULL OR reason IN ('finished_exam', 'elsewhere', 'few_questions', 'bugs', 'privacy', 'other')),
    used_for       text CHECK (used_for IS NULL OR used_for IN ('lt_week', 'weeks', 'months', 'gt_6_months')),
    stay           text CHECK (stay IS NULL OR stay IN ('more_mocks', 'more_questions', 'hindi', 'explanations', 'nothing')),
    come_back      text CHECK (come_back IS NULL OR come_back IN ('yes', 'maybe', 'no')),
    CONSTRAINT account_deletion_survey_not_empty CHECK (num_nonnulls(reason, used_for, stay, come_back) > 0)
);
CREATE INDEX idx_account_deletion_survey_month ON public.account_deletion_survey (answered_month);
ALTER TABLE public.account_deletion_survey ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.account_deletion_survey FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE public.account_deletion_survey IS
    'ONBOARD-FIX-1 188: optional exit-survey answers. Fixed codes only, month only, no user id, no free text. Written only by fn_request_account_deletion; deleted after 12 months by fn_erase_next_account. No client grants.';
COMMENT ON TABLE public.account_deletion_requests IS
    'PRIVACY-1 181 / ONBOARD-FIX-1 188: self-serve deletion requests (15-day undo). No client grants; only the fn_*account* functions read / write it.';

-- ------------------------------------------------------------------ 1 + 2. the request (181's body; marked changes only)
DROP FUNCTION public.fn_request_account_deletion(boolean);
CREATE FUNCTION public.fn_request_account_deletion(p_understood boolean, p_survey jsonb DEFAULT NULL)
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
    v_s       text[];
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
    v_until := pg_catalog.now() + interval '15 days';
    BEGIN
        INSERT INTO public.account_deletion_requests (user_id, status, erase_after, prev_profile_public, prev_leaderboard_opt_in)
        VALUES (v_uid, 'PENDING', v_until, v_prof.profile_public, v_prof.leaderboard_opt_in)
        RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
        -- a parallel request won: answer like the idempotent path
        SELECT r.erase_after INTO v_until FROM public.account_deletion_requests r WHERE r.user_id = v_uid AND r.status = 'PENDING';
        RETURN jsonb_build_object('success', true, 'code', 'ALREADY_PENDING', 'erase_after', v_until);
    END;
    -- ONBOARD-FIX-1 188: the optional exit survey — one row per real new request (never on ALREADY_PENDING). Only the
    -- fixed codes are kept (any other value is dropped, never stored), no user id, and the MONTH only (India time), so
    -- the row carries no time that could match this request. All four skipped → no row.
    IF p_survey IS NOT NULL AND jsonb_typeof(p_survey) = 'object' THEN
        v_s := ARRAY[
            CASE WHEN p_survey ->> 'reason'    IN ('finished_exam', 'elsewhere', 'few_questions', 'bugs', 'privacy', 'other') THEN p_survey ->> 'reason' END,
            CASE WHEN p_survey ->> 'used_for'  IN ('lt_week', 'weeks', 'months', 'gt_6_months') THEN p_survey ->> 'used_for' END,
            CASE WHEN p_survey ->> 'stay'      IN ('more_mocks', 'more_questions', 'hindi', 'explanations', 'nothing') THEN p_survey ->> 'stay' END,
            CASE WHEN p_survey ->> 'come_back' IN ('yes', 'maybe', 'no') THEN p_survey ->> 'come_back' END];
        IF num_nonnulls(v_s[1], v_s[2], v_s[3], v_s[4]) > 0 THEN
            INSERT INTO public.account_deletion_survey (answered_month, reason, used_for, stay, come_back)
            VALUES (date_trunc('month', pg_catalog.now() AT TIME ZONE 'Asia/Kolkata')::date, v_s[1], v_s[2], v_s[3], v_s[4]);
        END IF;
    END IF;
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

-- ------------------------------------------------------------------ 3. the erase job (181's body + the purge first)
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
    -- ONBOARD-FIX-1 188: exit-survey answers live at most 12 months — a month's answers are deleted at the start of the
    -- same calendar month one year later (India time)
    DELETE FROM public.account_deletion_survey
     WHERE answered_month <= (date_trunc('month', pg_catalog.now() AT TIME ZONE 'Asia/Kolkata') - interval '12 months')::date;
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

REVOKE ALL ON FUNCTION public.fn_request_account_deletion(boolean, jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_request_account_deletion(boolean, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.fn_erase_next_account() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_erase_next_account() TO service_role;

-- ------------------------------------------------------------------ check (any failure rolls the migration back)
DO $post$
DECLARE
    v_req   oid := to_regprocedure('public.fn_request_account_deletion(boolean, jsonb)');
    v_erase oid := to_regprocedure('public.fn_erase_next_account()');
    v_role  text;
BEGIN
    IF to_regprocedure('public.fn_request_account_deletion(boolean)') IS NOT NULL THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_188_POST: the old one-argument request function is still there';
    END IF;
    IF NOT (SELECT bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=""']) FROM pg_proc p WHERE p.oid IN (v_req, v_erase)) THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_188_POST: SECURITY DEFINER / search_path lost';
    END IF;
    IF NOT has_function_privilege('authenticated', v_req, 'EXECUTE') OR has_function_privilege('anon', v_req, 'EXECUTE')
       OR has_function_privilege('service_role', v_req, 'EXECUTE') THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_188_POST: request function grants';
    END IF;
    IF NOT has_function_privilege('service_role', v_erase, 'EXECUTE') OR has_function_privilege('authenticated', v_erase, 'EXECUTE')
       OR has_function_privilege('anon', v_erase, 'EXECUTE') THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_188_POST: erase function grants';
    END IF;
    IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = 'public.account_deletion_survey'::regclass)
       OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.account_deletion_survey'::regclass) THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_188_POST: survey table RLS / policies';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
        IF has_table_privilege(v_role, 'public.account_deletion_survey', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') THEN
            RAISE EXCEPTION 'ONBOARD_FIX_1_188_POST: % has a privilege on account_deletion_survey', v_role;
        END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'account_deletion_survey'
                  AND (column_name ~ 'user|uid|email|name|text|note|comment' OR data_type IN ('timestamp with time zone', 'timestamp without time zone'))) THEN
        RAISE EXCEPTION 'ONBOARD_FIX_1_188_POST: survey table has a user / free-text / time column';
    END IF;
END
$post$;
