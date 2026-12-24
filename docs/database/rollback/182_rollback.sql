-- =====================================================================================================================
-- Rollback for 182 PAY-1 P1 catalogue v2 (supabase/migrations/20261221000182_pay1_p1_catalogue_v2.sql).
-- ROLLBACK-CHAIN: run first: none
-- Roll the P1 APP back first (it calls fn_pro_quote / fn_founding_status and passes p_exam_cycle_id to the order).
-- REFUSES once any v2 money exists: an order of a v2 plan, a founding seat or an Exam Pass entitlement (that history
-- would be lost) — then this is a fix-forward, never a rollback. Restores the exact 149 fn_create_pro_order (4 arguments)
-- and fn_fulfil_pro_order (149 body, same signature), re-activates the 4 old plans and drops everything 182 added.
-- Remove the 3 new SECDEF allow-list entries, the PAY-1 P1 rule line and the 5-argument fn_create_pro_order entry name
-- (back to 4 arguments) in the same change. Run inside ONE transaction (no BEGIN / COMMIT here).
-- =====================================================================================================================

DO $pre$
BEGIN
    IF EXISTS (SELECT 1 FROM public.payment_orders o WHERE o.plan_code IN ('PRO_MONTHLY', 'PRO_EXAM_PASS', 'PRO_YEARLY'))
       OR EXISTS (SELECT 1 FROM public.founding_seats)
       OR EXISTS (SELECT 1 FROM public.user_entitlements e WHERE e.exam_cycle_id IS NOT NULL OR e.end_rule IS NOT NULL) THEN
        RAISE EXCEPTION 'ROLLBACK_182: refuses — v2 orders / founding seats / Exam Pass entitlements exist (fix forward instead)';
    END IF;
END
$pre$;

-- 1. the trigger and the new functions
DROP TRIGGER trg_exam_cycles_exam_pass_follow ON public.exam_cycles;
DROP FUNCTION public.fn_exam_pass_follow_cycle();
DROP FUNCTION public.fn_founding_status();
DROP FUNCTION public.fn_pro_quote(text, uuid, text);
DROP FUNCTION public.fn_create_pro_order(uuid, text, text, text, uuid, integer);
DROP FUNCTION public.fn_pro_quote_for(uuid, text, uuid, text);
DROP FUNCTION public.fn_pro_sellable_cycles(boolean);
DROP FUNCTION public.fn_pro_exam_pass_end(date);

-- 2. the 149 order + fulfil functions, exactly
CREATE FUNCTION public.fn_create_pro_order(p_user_id uuid, p_plan_code text, p_idempotency_key text, p_gateway_mode text DEFAULT 'live')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_plan     public.pro_plan_versions;
    v_key      text;
    v_existing public.payment_orders;
    v_recent   integer;
    v_sold     integer;
    v_limit    integer;
    v_order_id uuid;
BEGIN
    IF p_user_id IS NULL OR p_plan_code IS NULL OR p_idempotency_key IS NULL OR length(p_idempotency_key) NOT BETWEEN 8 AND 80
       OR p_gateway_mode IS NULL OR p_gateway_mode NOT IN ('test', 'live') THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT');
    END IF;
    -- PAY-1 B4 (G7): test-mode orders write into the shared database — QA identities only
    IF p_gateway_mode = 'test' AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user_id AND pg_catalog.lower(u.email) LIKE '%@courage-library.test') THEN
        RETURN jsonb_build_object('success', false, 'code', 'TEST_MODE_QA_ONLY');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.id = p_user_id AND p.adult_confirmed_at IS NOT NULL) THEN
        RETURN jsonb_build_object('success', false, 'code', 'AGE_REQUIRED');
    END IF;
    IF EXISTS (SELECT 1 FROM public.user_entitlements e WHERE e.user_id = p_user_id AND e.entitlement_type IN ('PRO_SUBSCRIPTION', 'PROMOTIONAL_PASS')
                 AND e.is_active AND e.revoked_at IS NULL AND e.expires_at IS NULL) THEN
        RETURN jsonb_build_object('success', false, 'code', 'ALREADY_UNLIMITED');
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pro_order:' || p_user_id::text, 0));
    v_key := p_user_id::text || ':' || p_idempotency_key;
    SELECT * INTO v_existing FROM public.payment_orders o WHERE o.idempotency_key = v_key;
    IF FOUND THEN
        IF v_existing.status IN ('CREATED', 'PENDING') AND v_existing.expires_at > pg_catalog.now() AND v_existing.gateway_mode = p_gateway_mode THEN
            RETURN jsonb_build_object('success', true, 'existing', true, 'order_id', v_existing.id, 'gateway_order_id', v_existing.gateway_order_id,
                                      'amount_paise', v_existing.amount_paise, 'currency', v_existing.currency, 'plan_code', v_existing.plan_code);
        END IF;
        RETURN jsonb_build_object('success', false, 'code', 'IDEMPOTENCY_KEY_USED');
    END IF;

    SELECT count(*) INTO v_recent FROM public.payment_orders o WHERE o.user_id = p_user_id AND o.created_at > pg_catalog.now() - interval '10 minutes';
    IF v_recent >= 5 THEN
        RETURN jsonb_build_object('success', false, 'code', 'RATE_LIMITED');
    END IF;

    SELECT * INTO v_plan FROM public.pro_plan_versions v WHERE v.plan_code = p_plan_code AND v.active;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'code', 'PLAN_NOT_FOUND');
    END IF;
    IF v_plan.is_founding THEN
        SELECT f.sold INTO v_sold FROM public.founding_offer f WHERE f.id;
        SELECT s.founding_limit INTO v_limit FROM public.app_settings s WHERE s.id;
        IF COALESCE(v_sold, 0) >= COALESCE(v_limit, 0)
           AND NOT EXISTS (SELECT 1 FROM public.user_entitlements e WHERE e.user_id = p_user_id AND e.founding) THEN
            RETURN jsonb_build_object('success', false, 'code', 'FOUNDING_CLOSED');
        END IF;
    END IF;

    INSERT INTO public.payment_orders (user_id, order_type, pro_plan_version_id, plan_code, plan_version, amount_paise, founding,
                                       base_amount, discount_amount, taxable_amount, tax_rate_pct, tax_amount, total_payable_amount,
                                       currency, gateway, status, idempotency_key, expires_at, gateway_mode)
    VALUES (p_user_id, 'PRO_PLAN', v_plan.id, v_plan.plan_code, v_plan.version, v_plan.price_paise, v_plan.is_founding,
            v_plan.price_paise / 100.0, 0, v_plan.price_paise / 100.0, 0, 0, v_plan.price_paise / 100.0,
            v_plan.currency, 'RAZORPAY', 'CREATED', v_key, pg_catalog.now() + interval '30 minutes', p_gateway_mode)
    RETURNING id INTO v_order_id;

    RETURN jsonb_build_object('success', true, 'existing', false, 'order_id', v_order_id, 'amount_paise', v_plan.price_paise,
                              'currency', v_plan.currency, 'plan_code', v_plan.plan_code, 'plan_version', v_plan.version,
                              'duration_months', v_plan.duration_months, 'founding', v_plan.is_founding, 'gateway_mode', p_gateway_mode);
END
$$;

CREATE OR REPLACE FUNCTION public.fn_fulfil_pro_order(p_gateway_order_id text, p_payment_id text, p_amount_paise integer, p_currency text, p_source text, p_gateway_mode text DEFAULT 'live')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_order    public.payment_orders;
    v_plan     public.pro_plan_versions;
    v_end      timestamptz;
    v_start    timestamptz;
    v_new_end  timestamptz;
    v_txn_id   uuid;
    v_ent_id   uuid;
    v_receipt  text;
    v_try      integer;
    v_n        integer;
BEGIN
    -- fail CLOSED on anything missing (106 lesson: a NULL must never pass a check)
    IF p_gateway_order_id IS NULL OR btrim(p_gateway_order_id) = '' OR p_payment_id IS NULL OR btrim(p_payment_id) = ''
       OR p_amount_paise IS NULL OR p_currency IS NULL OR p_source IS NULL OR p_source NOT IN ('CLIENT_VERIFY', 'WEBHOOK', 'RECONCILE')
       OR p_gateway_mode IS NULL OR p_gateway_mode NOT IN ('test', 'live') THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT');
    END IF;

    SELECT * INTO v_order FROM public.payment_orders o WHERE o.gateway_order_id = p_gateway_order_id FOR UPDATE;
    IF NOT FOUND OR v_order.order_type IS DISTINCT FROM 'PRO_PLAN' THEN
        RETURN jsonb_build_object('success', false, 'code', 'ORDER_NOT_FOUND');
    END IF;
    -- PAY-1 B4: a key of one mode never fulfils an order of the other
    IF v_order.gateway_mode IS DISTINCT FROM p_gateway_mode THEN
        RETURN jsonb_build_object('success', false, 'code', 'MODE_MISMATCH');
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pro_entitlement:' || v_order.user_id::text, 0));

    -- the same payment id on ANOTHER order is never reused (106 rule)
    IF EXISTS (SELECT 1 FROM public.payment_transactions t WHERE t.gateway_payment_id = p_payment_id AND t.order_id <> v_order.id) THEN
        RETURN jsonb_build_object('success', false, 'code', 'PAYMENT_ID_REUSED');
    END IF;
    IF v_order.status = 'PAID' THEN
        IF EXISTS (SELECT 1 FROM public.payment_transactions t WHERE t.order_id = v_order.id AND t.gateway_payment_id = p_payment_id) THEN
            RETURN jsonb_build_object('success', true, 'already_fulfilled', true, 'order_id', v_order.id);
        END IF;
        -- PAY-1 B4 (R4): a second captured payment on a paid order — never a second Pro; one audit row per payment for a
        -- dashboard refund
        INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, new_value, reason)
        SELECT NULL, 'system:payments', 'PRO_DOUBLE_CHARGE', 'payment_orders', v_order.id::text,
               jsonb_build_object('payment_id', p_payment_id, 'amount_paise', p_amount_paise, 'currency', p_currency, 'source', p_source,
                                  'gateway_mode', v_order.gateway_mode, 'user_id', v_order.user_id),
               'a second captured payment on a paid order: refund it in the Razorpay dashboard'
         WHERE NOT EXISTS (SELECT 1 FROM public.admin_audit_logs a WHERE a.action_type = 'PRO_DOUBLE_CHARGE' AND a.target_id = v_order.id::text
                             AND a.new_value ->> 'payment_id' = p_payment_id);
        RETURN jsonb_build_object('success', false, 'code', 'ORDER_ALREADY_PAID');
    END IF;
    IF v_order.status NOT IN ('CREATED', 'PENDING', 'FAILED') THEN
        -- PAY-1 B4 (R4): money taken for an order that can no longer be fulfilled — refund it in the dashboard
        INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, new_value, reason)
        SELECT NULL, 'system:payments', 'PRO_PAYMENT_TO_REFUND', 'payment_orders', v_order.id::text,
               jsonb_build_object('payment_id', p_payment_id, 'amount_paise', p_amount_paise, 'currency', p_currency, 'source', p_source,
                                  'gateway_mode', v_order.gateway_mode, 'user_id', v_order.user_id, 'order_status', v_order.status),
               'a captured payment on an order that cannot be fulfilled: refund it in the Razorpay dashboard'
         WHERE NOT EXISTS (SELECT 1 FROM public.admin_audit_logs a WHERE a.action_type = 'PRO_PAYMENT_TO_REFUND' AND a.target_id = v_order.id::text
                             AND a.new_value ->> 'payment_id' = p_payment_id);
        RETURN jsonb_build_object('success', false, 'code', 'ORDER_NOT_PAYABLE', 'status', v_order.status);
    END IF;
    IF p_amount_paise IS DISTINCT FROM v_order.amount_paise OR p_currency IS DISTINCT FROM v_order.currency THEN
        RETURN jsonb_build_object('success', false, 'code', 'AMOUNT_MISMATCH');
    END IF;

    SELECT * INTO v_plan FROM public.pro_plan_versions v WHERE v.id = v_order.pro_plan_version_id;
    SELECT max(e.expires_at) INTO v_end FROM public.user_entitlements e
     WHERE e.user_id = v_order.user_id AND e.entitlement_type IN ('PRO_SUBSCRIPTION', 'PROMOTIONAL_PASS')
       AND e.is_active AND e.revoked_at IS NULL AND e.expires_at > pg_catalog.now();
    v_start := GREATEST(pg_catalog.now(), COALESCE(v_end, pg_catalog.now()));
    v_new_end := v_start + pg_catalog.make_interval(months => v_plan.duration_months);

    INSERT INTO public.payment_transactions (order_id, gateway, gateway_payment_id, amount, currency, status, captured_at, gateway_response_json)
    VALUES (v_order.id, 'RAZORPAY', p_payment_id, p_amount_paise / 100.0, p_currency, 'SUCCESS', pg_catalog.now(),
            jsonb_build_object('source', p_source, 'amount_paise', p_amount_paise))
    RETURNING id INTO v_txn_id;

    INSERT INTO public.user_entitlements (user_id, entitlement_type, starts_at, expires_at, is_active, source, order_id, founding, pro_plan_version_id)
    VALUES (v_order.user_id, 'PRO_SUBSCRIPTION', v_start, v_new_end, true, 'PAYMENT', v_order.id, v_order.founding, v_plan.id)
    RETURNING id INTO v_ent_id;

    UPDATE public.payment_orders o SET status = 'PAID', updated_at = pg_catalog.now() WHERE o.id = v_order.id;
    IF v_order.founding THEN
        UPDATE public.founding_offer f SET sold = f.sold + 1 WHERE f.id;
    END IF;

    -- PAY-1 B4 (G10): a receipt-number collision no longer aborts the fulfil — up to 5 numbers (attempt 0 = the old one)
    v_n := 0;
    FOR v_try IN 0..4 LOOP
        v_receipt := 'CL-R-' || pg_catalog.to_char(pg_catalog.now() AT TIME ZONE 'Asia/Kolkata', 'YYMMDD') || '-'
                     || pg_catalog.upper(pg_catalog.substr(pg_catalog.md5(v_order.id::text || p_payment_id || CASE WHEN v_try = 0 THEN '' ELSE ':' || v_try::text END), 1, 6));
        INSERT INTO public.payment_receipts (receipt_number, user_id, order_id, transaction_id, plan_code, plan_version, period_start, period_end,
                                             amount_paise, currency, gateway_payment_id, business_name)
        VALUES (v_receipt, v_order.user_id, v_order.id, v_txn_id, v_order.plan_code, v_order.plan_version, v_start, v_new_end,
                p_amount_paise, p_currency, p_payment_id, 'Courage Library')
        ON CONFLICT (receipt_number) DO NOTHING;
        GET DIAGNOSTICS v_n = ROW_COUNT;
        EXIT WHEN v_n = 1;
    END LOOP;
    IF v_n <> 1 THEN
        RAISE EXCEPTION 'PRO_RECEIPT_NUMBER_EXHAUSTED' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, new_value, reason)
    VALUES (NULL, 'system:payments', 'PRO_ORDER_FULFILLED', 'payment_orders', v_order.id::text,
            jsonb_build_object('plan_code', v_order.plan_code, 'plan_version', v_order.plan_version, 'amount_paise', p_amount_paise,
                               'starts_at', v_start, 'expires_at', v_new_end, 'source', p_source, 'founding', v_order.founding,
                               'gateway_mode', v_order.gateway_mode), NULL);

    RETURN jsonb_build_object('success', true, 'already_fulfilled', false, 'order_id', v_order.id, 'user_id', v_order.user_id,
                              'entitlement_id', v_ent_id, 'receipt_number', v_receipt, 'starts_at', v_start, 'expires_at', v_new_end,
                              'founding', v_order.founding);
END
$$;
REVOKE ALL ON FUNCTION public.fn_create_pro_order(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_create_pro_order(uuid, text, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.fn_fulfil_pro_order(text, text, integer, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_fulfil_pro_order(text, text, integer, text, text, text) TO service_role;

-- 3. tables and columns
DROP TABLE public.founding_seats;
DROP INDEX public.idx_ue_exam_cycle;
ALTER TABLE public.user_entitlements DROP CONSTRAINT chk_ue_exam_pass_shape;
ALTER TABLE public.user_entitlements DROP COLUMN end_cap, DROP COLUMN end_rule, DROP COLUMN exam_cycle_id;
DROP INDEX public.idx_po_founding_open;
ALTER TABLE public.payment_orders DROP CONSTRAINT chk_po_exam_pass_cycle;
ALTER TABLE public.payment_orders DROP COLUMN price_reason, DROP COLUMN list_price_paise, DROP COLUMN exam_cycle_id;

-- 4. the catalogue (founding_offer.sold is untouched: the pre-check proves no seat was taken under 182)
DELETE FROM public.pro_plan_versions WHERE plan_code IN ('PRO_MONTHLY', 'PRO_EXAM_PASS', 'PRO_YEARLY');
UPDATE public.pro_plan_versions v SET active = true
 WHERE v.plan_code IN ('PRO_3M', 'PRO_6M', 'PRO_12M', 'PRO_12M_FOUNDING')
   AND v.version = (SELECT max(w.version) FROM public.pro_plan_versions w WHERE w.plan_code = v.plan_code);
ALTER TABLE public.pro_plan_versions DROP CONSTRAINT chk_ppv_v2_shape;
ALTER TABLE public.pro_plan_versions DROP CONSTRAINT chk_ppv_founding_below_list;
ALTER TABLE public.pro_plan_versions DROP COLUMN founding_price_paise, DROP COLUMN end_rule, DROP COLUMN billing;
ALTER TABLE public.pro_plan_versions DROP CONSTRAINT pro_plan_versions_duration_months_check;
ALTER TABLE public.pro_plan_versions ADD CONSTRAINT pro_plan_versions_duration_months_check CHECK (duration_months IN (3, 6, 12));
ALTER TABLE public.pro_plan_versions DROP CONSTRAINT pro_plan_versions_plan_code_check;
ALTER TABLE public.pro_plan_versions ADD CONSTRAINT pro_plan_versions_plan_code_check CHECK (plan_code IN ('PRO_3M', 'PRO_6M', 'PRO_12M', 'PRO_12M_FOUNDING'));
