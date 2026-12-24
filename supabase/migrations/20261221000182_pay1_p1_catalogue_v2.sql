-- =====================================================================================================================
-- 182 PAY-1 P1 — plan catalogue v2 + race-safe founding seats + Exam Pass (owner decisions O1–O11 / Q1–Q8 / A–C,
-- 20–21 Dec 2026; PRO_PRICING.md #117; pricing-page mockup #127 approved 21 Dec). Design: docs/payments/PAY_1_DESIGN.md §16.
-- Rollback: docs/database/rollback/182_rollback.sql. No BEGIN / COMMIT (the runner owns the transaction).
-- Number: the next free one at apply time (180 = RBAC-RB, 181 = PRIVACY-1 Phase A go first; re-number if needed).
--
--   1. pro_plan_versions: billing (ONE_TIME | SUBSCRIPTION), end_rule (MONTHS | EXAM_DATE), founding_price_paise.
--      New v1 plans: PRO_MONTHLY ₹199 / founding ₹149 (SUBSCRIPTION — not sold until P3, AutoPay) · PRO_EXAM_PASS ₹599 /
--      ₹449 (ends by the exam date, max 6 months) · PRO_YEARLY ₹999 / ₹799. PRO_3M / 6M / 12M / 12M_FOUNDING retired
--      (active = false; rows kept for history; 0 orders exist) — O10.
--   2. founding_seats: ONE seat per person (per key mode) across the 3 founding plans (O4); a seat is taken at fulfil.
--      Race-safe: every order that could take a seat locks the founding_offer row first, then counts taken seats + the
--      still-open founding orders of OTHER users (CREATED before its 30-min expiry, PENDING < 2 h = the reconcile give-up).
--      A payment that lands after its reservation was released is still honoured (over_limit = true + an audit row).
--      Test-mode seats never count toward the 1,000. A lapsed or refunded seat stays counted (Q4 / D6 b).
--   3. One price source: fn_pro_quote_for(user, plan, exam cycle, mode) — INVOKER, service_role only; the student path
--      fn_pro_quote(plan, exam cycle, mode) — DEFINER, auth.uid() ONLY (owner change A), signed-in students only (the
--      confirm step; owner 21 Dec: no anon access). Price order: founding (open
--      seat, or a seat holder whose founding Pro ended ≤ 30 days ago — O4), Yearly lock (the list price of a Yearly
--      bought before, renewed ≤ 30 days after its end — O3), else the list price. The order charges exactly the quote,
--      and only when it equals the amount the student confirmed (p_expected_amount_paise); any difference (e.g. the last
--      founding seat went meanwhile) → PRICE_CHANGED with the new price, nothing written (owner 21 Dec).
--   4. Exam Pass (O2 / Q3): the exam cycle is picked at checkout through ONE sellable check, fn_pro_sellable_cycles
--      (P7 adds the "full series ready" rule there — owner change C). Starts when the current Pro ends (stacking);
--      ends at min(purchase + 6 months, exam_window_end + 7 days 23:59:59 IST); no date → 6 months; refused when the
--      current Pro already reaches that end (ALREADY_COVERED).
--   5. fn_exam_pass_follow_cycle (trigger on exam_cycles.exam_window_end): a later date extends every active Exam Pass
--      of that cycle up to its cap and moves later stacked periods by the same time; an earlier date never shortens.
--   6. fn_create_pro_order v3 (+ p_exam_cycle_id, + p_expected_amount_paise), fn_fulfil_pro_order v3 (same signature):
--      quote, confirmed price, seat, Exam Pass end.
--   7. fn_founding_status(): live taken count + limit + open — INVOKER, service_role only (the page reads it on the
--      server; owner 21 Dec: no anon access).
-- SECURITY DEFINER: 2 new (owner change B pre-approved at most 3): fn_pro_quote (A, authenticated only) and
-- fn_exam_pass_follow_cycle (B-trigger, no EXECUTE). fn_create_pro_order is re-created with two more arguments (same
-- class B-service); fn_fulfil_pro_order is replaced in place. fn_founding_status and the helpers fn_pro_quote_for,
-- fn_pro_sellable_cycles and fn_pro_exam_pass_end are SECURITY INVOKER, service_role only. Nothing here is callable by anon.
-- =====================================================================================================================

DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261119000151_pay1_b6_refunds.sql' AND status = 'APPLIED')
       OR NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261218000176_cycle_dates_tentative.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'PAY1_P1_PREFLIGHT: 151 and 176 must be applied';
    END IF;
    IF to_regclass('public.founding_seats') IS NOT NULL THEN
        RAISE EXCEPTION 'PAY1_P1_PREFLIGHT: 182 is already applied (founding_seats exists)';
    END IF;
    -- retiring the old plans is safe only while no order of them is still open (0 PRO orders exist on 2026-12-20)
    IF EXISTS (SELECT 1 FROM public.payment_orders o WHERE o.order_type = 'PRO_PLAN' AND o.status IN ('CREATED', 'PENDING')) THEN
        RAISE EXCEPTION 'PAY1_P1_PREFLIGHT: an open PRO order exists; settle it first';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1. plan catalogue v2
ALTER TABLE public.pro_plan_versions DROP CONSTRAINT IF EXISTS pro_plan_versions_plan_code_check;
ALTER TABLE public.pro_plan_versions ADD CONSTRAINT pro_plan_versions_plan_code_check
    CHECK (plan_code IN ('PRO_3M', 'PRO_6M', 'PRO_12M', 'PRO_12M_FOUNDING', 'PRO_MONTHLY', 'PRO_EXAM_PASS', 'PRO_YEARLY'));
ALTER TABLE public.pro_plan_versions DROP CONSTRAINT IF EXISTS pro_plan_versions_duration_months_check;
ALTER TABLE public.pro_plan_versions ADD CONSTRAINT pro_plan_versions_duration_months_check CHECK (duration_months BETWEEN 1 AND 12);
ALTER TABLE public.pro_plan_versions
    ADD COLUMN billing text NOT NULL DEFAULT 'ONE_TIME' CHECK (billing IN ('ONE_TIME', 'SUBSCRIPTION')),
    ADD COLUMN end_rule text NOT NULL DEFAULT 'MONTHS' CHECK (end_rule IN ('MONTHS', 'EXAM_DATE')),
    ADD COLUMN founding_price_paise integer CHECK (founding_price_paise IS NULL OR founding_price_paise > 0);
ALTER TABLE public.pro_plan_versions ADD CONSTRAINT chk_ppv_founding_below_list CHECK (founding_price_paise IS NULL OR founding_price_paise < price_paise);
ALTER TABLE public.pro_plan_versions ADD CONSTRAINT chk_ppv_v2_shape CHECK (
       plan_code NOT IN ('PRO_MONTHLY', 'PRO_EXAM_PASS', 'PRO_YEARLY')
    OR (plan_code = 'PRO_MONTHLY'   AND billing = 'SUBSCRIPTION' AND end_rule = 'MONTHS'    AND duration_months = 1  AND NOT is_founding)
    OR (plan_code = 'PRO_EXAM_PASS' AND billing = 'ONE_TIME'     AND end_rule = 'EXAM_DATE' AND duration_months = 6  AND NOT is_founding)
    OR (plan_code = 'PRO_YEARLY'    AND billing = 'ONE_TIME'     AND end_rule = 'MONTHS'    AND duration_months = 12 AND NOT is_founding));
COMMENT ON COLUMN public.pro_plan_versions.founding_price_paise IS 'PAY-1 P1: the founding price of this plan (first 1,000 people, one seat each); NULL = no founding price.';
COMMENT ON COLUMN public.pro_plan_versions.end_rule IS 'PAY-1 P1: MONTHS = start + duration_months; EXAM_DATE = the Exam Pass rule (duration_months is its cap).';

UPDATE public.pro_plan_versions SET active = false WHERE plan_code IN ('PRO_3M', 'PRO_6M', 'PRO_12M', 'PRO_12M_FOUNDING') AND active;
INSERT INTO public.pro_plan_versions (plan_code, version, duration_months, price_paise, founding_price_paise, billing, end_rule, label, badge, is_founding, display_order)
VALUES ('PRO_MONTHLY', 1, 1, 19900, 14900, 'SUBSCRIPTION', 'MONTHS', 'Pro Monthly', NULL, false, 1),
       ('PRO_EXAM_PASS', 1, 6, 59900, 44900, 'ONE_TIME', 'EXAM_DATE', 'Exam Pass', 'Best for one exam', false, 2),
       ('PRO_YEARLY', 1, 12, 99900, 79900, 'ONE_TIME', 'MONTHS', 'Pro Yearly', NULL, false, 3);

-- ------------------------------------------------------------------ 2. orders + entitlements: price reason, exam cycle
ALTER TABLE public.payment_orders
    ADD COLUMN exam_cycle_id uuid REFERENCES public.exam_cycles(id) ON DELETE RESTRICT,
    ADD COLUMN list_price_paise integer CHECK (list_price_paise IS NULL OR list_price_paise > 0),
    ADD COLUMN price_reason text CHECK (price_reason IS NULL OR price_reason IN ('LIST', 'FOUNDING', 'LOCKED'));
ALTER TABLE public.payment_orders ADD CONSTRAINT chk_po_exam_pass_cycle CHECK (plan_code IS DISTINCT FROM 'PRO_EXAM_PASS' OR exam_cycle_id IS NOT NULL);
COMMENT ON COLUMN public.payment_orders.price_reason IS 'PAY-1 P1: why amount_paise is what it is (fn_pro_quote_for): LIST, FOUNDING (founding seat) or LOCKED (Yearly renewal within 30 days).';
-- the founding reservation count (open founding orders of the last 2 hours)
CREATE INDEX idx_po_founding_open ON public.payment_orders (gateway_mode, created_at) WHERE order_type = 'PRO_PLAN' AND founding AND status IN ('CREATED', 'PENDING');

ALTER TABLE public.user_entitlements
    ADD COLUMN exam_cycle_id uuid REFERENCES public.exam_cycles(id) ON DELETE RESTRICT,
    ADD COLUMN end_rule text CHECK (end_rule IS NULL OR end_rule IN ('MONTHS', 'EXAM_DATE')),
    ADD COLUMN end_cap timestamptz;
ALTER TABLE public.user_entitlements ADD CONSTRAINT chk_ue_exam_pass_shape CHECK (end_rule IS DISTINCT FROM 'EXAM_DATE' OR (exam_cycle_id IS NOT NULL AND end_cap IS NOT NULL));
CREATE INDEX idx_ue_exam_cycle ON public.user_entitlements (exam_cycle_id) WHERE exam_cycle_id IS NOT NULL;

-- ------------------------------------------------------------------ 3. founding seats
CREATE TABLE public.founding_seats (
    user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
    gateway_mode  text NOT NULL CHECK (gateway_mode IN ('test', 'live')),
    order_id      uuid NOT NULL UNIQUE REFERENCES public.payment_orders(id) ON DELETE RESTRICT,
    plan_code     text NOT NULL,
    over_limit    boolean NOT NULL DEFAULT false,
    taken_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, gateway_mode)
);
COMMENT ON TABLE public.founding_seats IS 'PAY-1 P1 (O4): one founding seat per person and key mode, taken when the first founding-price order is paid; never released (Q4 / D6 b). Service role only.';
ALTER TABLE public.founding_seats ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.founding_seats FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.founding_seats TO service_role;

-- ------------------------------------------------------------------ 4. helpers (INVOKER, service_role only)
-- The Exam Pass end for an exam date: 23:59:59 IST on exam_window_end + 7 days.
CREATE FUNCTION public.fn_pro_exam_pass_end(p_exam_end date)
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT CASE WHEN p_exam_end IS NULL THEN NULL
                ELSE ((p_exam_end + 8)::timestamp AT TIME ZONE 'Asia/Kolkata') - interval '1 second' END;
$$;

-- THE sellable-exam check (owner change C): P1 = an active exam with a cycle that has not ended; P7 adds "full series
-- ready". QA exams (slug qa-…) only when p_include_qa (= test mode, which is QA identities only).
CREATE FUNCTION public.fn_pro_sellable_cycles(p_include_qa boolean DEFAULT false)
RETURNS TABLE (exam_id uuid, exam_slug text, exam_title text, exam_cycle_id uuid, cycle_year integer, exam_window_end date, dates_tentative boolean)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT e.id, e.slug, e.title, c.id, c.cycle_year, c.exam_window_end, c.dates_tentative
      FROM public.exams e
      JOIN public.exam_cycles c ON c.exam_id = e.id
     WHERE e.is_active
       AND c.status IN ('upcoming', 'active')
       AND (c.exam_window_end IS NULL OR c.exam_window_end >= (pg_catalog.now() AT TIME ZONE 'Asia/Kolkata')::date)
       AND (COALESCE(p_include_qa, false) OR e.slug NOT LIKE 'qa-%')
     ORDER BY e.title, c.cycle_year;
$$;

-- THE price (one source for the page and the order). p_user_id NULL = a visitor.
CREATE FUNCTION public.fn_pro_quote_for(p_user_id uuid, p_plan_code text, p_exam_cycle_id uuid DEFAULT NULL, p_gateway_mode text DEFAULT 'live')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    v_plan      public.pro_plan_versions;
    v_amount    integer;
    v_reason    text := 'LIST';
    v_seat      boolean := false;
    v_found_ok  boolean := false;
    v_taken     integer;
    v_open      integer;
    v_limit     integer;
    v_locked    integer;
    v_cycle_id  uuid;
    v_exam      text;
    v_exam_end  date;
    v_tent      boolean;
    v_cur_end   timestamptz;
    v_start     timestamptz;
    v_end       timestamptz;
    v_cap       timestamptz;
    v_code      text;
BEGIN
    IF p_plan_code IS NULL OR p_gateway_mode IS NULL OR p_gateway_mode NOT IN ('test', 'live') THEN
        RETURN jsonb_build_object('success', false, 'sellable', false, 'code', 'INVALID_INPUT');
    END IF;
    SELECT * INTO v_plan FROM public.pro_plan_versions v WHERE v.plan_code = p_plan_code AND v.active;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'sellable', false, 'code', 'PLAN_NOT_FOUND');
    END IF;
    v_amount := v_plan.price_paise;

    -- founding (O4): a seat holder keeps it while their founding Pro ended ≤ 30 days ago; anyone else while seats are open
    IF v_plan.founding_price_paise IS NOT NULL THEN
        IF p_user_id IS NOT NULL THEN
            v_seat := EXISTS (SELECT 1 FROM public.founding_seats s WHERE s.user_id = p_user_id AND s.gateway_mode = p_gateway_mode);
        END IF;
        IF v_seat THEN
            v_found_ok := EXISTS (
                SELECT 1 FROM public.user_entitlements e JOIN public.payment_orders o ON o.id = e.order_id
                 WHERE e.user_id = p_user_id AND e.founding AND e.source = 'PAYMENT' AND e.is_active AND e.revoked_at IS NULL
                   AND o.gateway_mode = p_gateway_mode
                   AND (e.expires_at IS NULL OR e.expires_at > pg_catalog.now() - interval '30 days'));
        ELSE
            SELECT count(*) INTO v_taken FROM public.founding_seats s WHERE s.gateway_mode = p_gateway_mode;
            SELECT count(DISTINCT o.user_id) INTO v_open FROM public.payment_orders o
             WHERE o.order_type = 'PRO_PLAN' AND o.founding AND o.gateway_mode = p_gateway_mode
               AND o.user_id IS DISTINCT FROM p_user_id
               AND ((o.status = 'CREATED' AND o.expires_at > pg_catalog.now())
                 OR (o.status = 'PENDING' AND o.created_at > pg_catalog.now() - interval '2 hours'))
               AND NOT EXISTS (SELECT 1 FROM public.founding_seats s WHERE s.user_id = o.user_id AND s.gateway_mode = p_gateway_mode);
            SELECT s.founding_limit INTO v_limit FROM public.app_settings s WHERE s.id;
            v_found_ok := COALESCE(v_taken, 0) + COALESCE(v_open, 0) < COALESCE(v_limit, 0);
        END IF;
        IF v_found_ok AND v_plan.founding_price_paise < v_amount THEN
            v_amount := v_plan.founding_price_paise;
            v_reason := 'FOUNDING';
        END IF;
    END IF;

    -- Yearly lock (O3): the list price of an earlier Yearly whose period ended ≤ 30 days ago (or is still running)
    IF p_plan_code = 'PRO_YEARLY' AND p_user_id IS NOT NULL THEN
        SELECT o.list_price_paise INTO v_locked
          FROM public.user_entitlements e JOIN public.payment_orders o ON o.id = e.order_id
         WHERE e.user_id = p_user_id AND e.source = 'PAYMENT' AND e.is_active AND e.revoked_at IS NULL
           AND o.plan_code = 'PRO_YEARLY' AND o.gateway_mode = p_gateway_mode AND o.list_price_paise IS NOT NULL
           AND e.expires_at > pg_catalog.now() - interval '30 days'
         ORDER BY e.expires_at DESC LIMIT 1;
        IF v_locked IS NOT NULL AND v_locked < v_amount THEN
            v_amount := v_locked;
            v_reason := 'LOCKED';
        END IF;
    END IF;

    -- what is not sellable (the prices are still returned for display)
    IF v_plan.billing = 'SUBSCRIPTION' THEN
        v_code := 'PLAN_NOT_ON_SALE';                        -- AutoPay is P3
    ELSIF p_user_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.user_entitlements e WHERE e.user_id = p_user_id AND e.entitlement_type IN ('PRO_SUBSCRIPTION', 'PROMOTIONAL_PASS')
               AND e.is_active AND e.revoked_at IS NULL AND e.expires_at IS NULL) THEN
        v_code := 'ALREADY_UNLIMITED';
    END IF;

    -- the period (the fulfil uses the same rule at payment time)
    IF p_user_id IS NOT NULL THEN
        SELECT max(e.expires_at) INTO v_cur_end FROM public.user_entitlements e
         WHERE e.user_id = p_user_id AND e.entitlement_type IN ('PRO_SUBSCRIPTION', 'PROMOTIONAL_PASS')
           AND e.is_active AND e.revoked_at IS NULL AND e.expires_at > pg_catalog.now();
    END IF;
    v_start := GREATEST(pg_catalog.now(), COALESCE(v_cur_end, pg_catalog.now()));
    IF v_plan.end_rule = 'EXAM_DATE' THEN
        v_cap := pg_catalog.now() + pg_catalog.make_interval(months => v_plan.duration_months);
        IF p_exam_cycle_id IS NULL THEN
            v_code := COALESCE(v_code, 'EXAM_REQUIRED');
        ELSE
            -- QA exams only in test mode (test mode is QA identities only: fn_create_pro_order / fn_pro_quote)
            SELECT s.exam_cycle_id, s.exam_title, s.exam_window_end, s.dates_tentative INTO v_cycle_id, v_exam, v_exam_end, v_tent
              FROM public.fn_pro_sellable_cycles(p_gateway_mode = 'test') s WHERE s.exam_cycle_id = p_exam_cycle_id;
            IF v_cycle_id IS NULL THEN
                v_code := COALESCE(v_code, 'EXAM_NOT_SELLABLE');
            ELSE
                v_end := CASE WHEN v_exam_end IS NULL THEN v_cap ELSE LEAST(v_cap, public.fn_pro_exam_pass_end(v_exam_end)) END;
                IF v_end <= v_start THEN
                    v_code := COALESCE(v_code, 'ALREADY_COVERED');
                END IF;
            END IF;
        END IF;
    ELSE
        v_end := v_start + pg_catalog.make_interval(months => v_plan.duration_months);
    END IF;

    RETURN jsonb_build_object(
        'success', true, 'sellable', v_code IS NULL, 'code', v_code,
        'plan_code', v_plan.plan_code, 'plan_version', v_plan.version, 'version_id', v_plan.id,
        'billing', v_plan.billing, 'end_rule', v_plan.end_rule, 'duration_months', v_plan.duration_months,
        'amount_paise', v_amount, 'list_price_paise', v_plan.price_paise, 'founding_price_paise', v_plan.founding_price_paise,
        'price_reason', v_reason, 'founding', v_reason = 'FOUNDING', 'currency', v_plan.currency,
        'starts_at', v_start, 'ends_at', v_end, 'end_cap', v_cap,
        'exam_cycle_id', v_cycle_id, 'exam_title', v_exam, 'exam_window_end', v_exam_end, 'dates_tentative', v_tent,
        'gateway_mode', p_gateway_mode);
END
$$;

REVOKE ALL ON FUNCTION public.fn_pro_exam_pass_end(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pro_exam_pass_end(date) TO service_role;
REVOKE ALL ON FUNCTION public.fn_pro_sellable_cycles(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pro_sellable_cycles(boolean) TO service_role;
REVOKE ALL ON FUNCTION public.fn_pro_quote_for(uuid, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pro_quote_for(uuid, text, uuid, text) TO service_role;

-- ------------------------------------------------------------------ 5. the student's confirm-step quote (owner change A)
-- auth.uid() ONLY: there is no user argument, so nobody can quote for another person. Signed-in students only (owner
-- 21 Dec): visitors see prices through the page's server read (service role), never through this function.
CREATE FUNCTION public.fn_pro_quote(p_plan_code text, p_exam_cycle_id uuid DEFAULT NULL, p_gateway_mode text DEFAULT 'live')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN jsonb_build_object('success', false, 'sellable', false, 'code', 'SIGN_IN_REQUIRED');
    END IF;
    IF p_gateway_mode = 'test' AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND pg_catalog.lower(u.email) LIKE '%@courage-library.test') THEN
        RETURN jsonb_build_object('success', false, 'sellable', false, 'code', 'TEST_MODE_QA_ONLY');
    END IF;
    RETURN public.fn_pro_quote_for(auth.uid(), p_plan_code, p_exam_cycle_id, p_gateway_mode);
END
$$;
REVOKE ALL ON FUNCTION public.fn_pro_quote(text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pro_quote(text, uuid, text) TO authenticated, service_role;

-- the founding bar (live counts only; "X of 1,000 taken") — read by the page on the server (service role); INVOKER
CREATE FUNCTION public.fn_founding_status()
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT jsonb_build_object(
        'limit', COALESCE((SELECT s.founding_limit FROM public.app_settings s WHERE s.id), 0),
        'taken', (SELECT count(*)::integer FROM public.founding_seats f WHERE f.gateway_mode = 'live'),
        'open', (SELECT count(*) FROM public.founding_seats f WHERE f.gateway_mode = 'live')
              + (SELECT count(DISTINCT o.user_id) FROM public.payment_orders o
                  WHERE o.order_type = 'PRO_PLAN' AND o.founding AND o.gateway_mode = 'live'
                    AND ((o.status = 'CREATED' AND o.expires_at > pg_catalog.now())
                      OR (o.status = 'PENDING' AND o.created_at > pg_catalog.now() - interval '2 hours'))
                    AND NOT EXISTS (SELECT 1 FROM public.founding_seats f WHERE f.user_id = o.user_id AND f.gateway_mode = 'live'))
              < COALESCE((SELECT s.founding_limit FROM public.app_settings s WHERE s.id), 0));
$$;
REVOKE ALL ON FUNCTION public.fn_founding_status() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_founding_status() TO service_role;

-- ------------------------------------------------------------------ 6. order creation v3
DROP FUNCTION public.fn_create_pro_order(uuid, text, text, text);
CREATE FUNCTION public.fn_create_pro_order(p_user_id uuid, p_plan_code text, p_idempotency_key text, p_gateway_mode text DEFAULT 'live', p_exam_cycle_id uuid DEFAULT NULL,
                                           p_expected_amount_paise integer DEFAULT NULL)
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
    v_q        jsonb;
    v_order_id uuid;
BEGIN
    IF p_user_id IS NULL OR p_plan_code IS NULL OR p_idempotency_key IS NULL OR length(p_idempotency_key) NOT BETWEEN 8 AND 80
       OR p_gateway_mode IS NULL OR p_gateway_mode NOT IN ('test', 'live')
       -- owner 21 Dec: the amount the student confirmed is required; the order never charges anything else
       OR p_expected_amount_paise IS NULL OR p_expected_amount_paise <= 0 THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT');
    END IF;
    -- PAY-1 B4 (G7): test-mode orders write into the shared database — QA identities only
    IF p_gateway_mode = 'test' AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user_id AND pg_catalog.lower(u.email) LIKE '%@courage-library.test') THEN
        RETURN jsonb_build_object('success', false, 'code', 'TEST_MODE_QA_ONLY');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.id = p_user_id AND p.adult_confirmed_at IS NOT NULL) THEN
        RETURN jsonb_build_object('success', false, 'code', 'AGE_REQUIRED');
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pro_order:' || p_user_id::text, 0));
    v_key := p_user_id::text || ':' || p_idempotency_key;
    SELECT * INTO v_existing FROM public.payment_orders o WHERE o.idempotency_key = v_key;
    IF FOUND THEN
        IF v_existing.status IN ('CREATED', 'PENDING') AND v_existing.expires_at > pg_catalog.now() AND v_existing.gateway_mode = p_gateway_mode
           AND v_existing.plan_code = p_plan_code AND v_existing.exam_cycle_id IS NOT DISTINCT FROM (CASE WHEN v_existing.plan_code = 'PRO_EXAM_PASS' THEN p_exam_cycle_id END)
           AND v_existing.amount_paise = p_expected_amount_paise THEN   -- a replay charges only what was confirmed
            RETURN jsonb_build_object('success', true, 'existing', true, 'order_id', v_existing.id, 'gateway_order_id', v_existing.gateway_order_id,
                                      'amount_paise', v_existing.amount_paise, 'currency', v_existing.currency, 'plan_code', v_existing.plan_code,
                                      'price_reason', v_existing.price_reason);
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
    -- race-safe founding: an order that could take a NEW seat waits for every other such order / seat (one lock row);
    -- the quote below then runs with a fresh snapshot and sees their reservations
    IF v_plan.founding_price_paise IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.founding_seats s WHERE s.user_id = p_user_id AND s.gateway_mode = p_gateway_mode) THEN
        PERFORM 1 FROM public.founding_offer f WHERE f.id FOR UPDATE;
    END IF;
    v_q := public.fn_pro_quote_for(p_user_id, p_plan_code, p_exam_cycle_id, p_gateway_mode);
    IF COALESCE((v_q ->> 'sellable')::boolean, false) IS NOT TRUE THEN
        RETURN jsonb_build_object('success', false, 'code', COALESCE(v_q ->> 'code', 'NOT_SELLABLE'));
    END IF;
    -- owner 21 Dec: charge ONLY the confirmed amount. Any difference (founding sold out meanwhile, a price change, a
    -- lapsed lock) → nothing written; the page shows the new price for a fresh confirm.
    IF (v_q ->> 'amount_paise')::integer IS DISTINCT FROM p_expected_amount_paise THEN
        RETURN jsonb_build_object('success', false, 'code', 'PRICE_CHANGED', 'confirmed_amount_paise', p_expected_amount_paise,
                                  'amount_paise', (v_q ->> 'amount_paise')::integer, 'list_price_paise', (v_q ->> 'list_price_paise')::integer,
                                  'price_reason', v_q ->> 'price_reason');
    END IF;

    INSERT INTO public.payment_orders (user_id, order_type, pro_plan_version_id, plan_code, plan_version, amount_paise, founding,
                                       list_price_paise, price_reason, exam_cycle_id,
                                       base_amount, discount_amount, taxable_amount, tax_rate_pct, tax_amount, total_payable_amount,
                                       currency, gateway, status, idempotency_key, expires_at, gateway_mode)
    VALUES (p_user_id, 'PRO_PLAN', v_plan.id, v_plan.plan_code, v_plan.version, (v_q ->> 'amount_paise')::integer, (v_q ->> 'price_reason') = 'FOUNDING',
            v_plan.price_paise, v_q ->> 'price_reason', CASE WHEN v_plan.end_rule = 'EXAM_DATE' THEN p_exam_cycle_id END,
            (v_q ->> 'amount_paise')::integer / 100.0, 0, (v_q ->> 'amount_paise')::integer / 100.0, 0, 0, (v_q ->> 'amount_paise')::integer / 100.0,
            v_plan.currency, 'RAZORPAY', 'CREATED', v_key, pg_catalog.now() + interval '30 minutes', p_gateway_mode)
    RETURNING id INTO v_order_id;

    RETURN jsonb_build_object('success', true, 'existing', false, 'order_id', v_order_id, 'amount_paise', (v_q ->> 'amount_paise')::integer,
                              'list_price_paise', v_plan.price_paise, 'price_reason', v_q ->> 'price_reason',
                              'currency', v_plan.currency, 'plan_code', v_plan.plan_code, 'plan_version', v_plan.version,
                              'duration_months', v_plan.duration_months, 'founding', (v_q ->> 'price_reason') = 'FOUNDING',
                              'starts_at', v_q -> 'starts_at', 'ends_at', v_q -> 'ends_at', 'gateway_mode', p_gateway_mode);
END
$$;
REVOKE ALL ON FUNCTION public.fn_create_pro_order(uuid, text, text, text, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_create_pro_order(uuid, text, text, text, uuid, integer) TO service_role;

-- ------------------------------------------------------------------ 7. the ONE fulfil path v3 (same signature)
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
    v_cap      timestamptz;
    v_exam_end date;
    v_txn_id   uuid;
    v_ent_id   uuid;
    v_receipt  text;
    v_try      integer;
    v_n        integer;
    v_taken    integer;
    v_limit    integer;
    v_over     boolean := false;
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
    IF v_order.gateway_mode IS DISTINCT FROM p_gateway_mode THEN
        RETURN jsonb_build_object('success', false, 'code', 'MODE_MISMATCH');
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pro_entitlement:' || v_order.user_id::text, 0));

    IF EXISTS (SELECT 1 FROM public.payment_transactions t WHERE t.gateway_payment_id = p_payment_id AND t.order_id <> v_order.id) THEN
        RETURN jsonb_build_object('success', false, 'code', 'PAYMENT_ID_REUSED');
    END IF;
    IF v_order.status = 'PAID' THEN
        IF EXISTS (SELECT 1 FROM public.payment_transactions t WHERE t.order_id = v_order.id AND t.gateway_payment_id = p_payment_id) THEN
            RETURN jsonb_build_object('success', true, 'already_fulfilled', true, 'order_id', v_order.id);
        END IF;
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
    IF v_plan.end_rule = 'EXAM_DATE' THEN
        -- O2 / Q3: min(purchase + cap, exam end + 7 days); no date → the cap
        v_cap := pg_catalog.now() + pg_catalog.make_interval(months => v_plan.duration_months);
        SELECT c.exam_window_end INTO v_exam_end FROM public.exam_cycles c WHERE c.id = v_order.exam_cycle_id;
        v_new_end := CASE WHEN v_exam_end IS NULL THEN v_cap ELSE LEAST(v_cap, public.fn_pro_exam_pass_end(v_exam_end)) END;
        IF v_new_end <= v_start THEN
            -- paid, but the current Pro already reaches the pass end (bought elsewhere since the order, or the exam moved
            -- earlier): nothing to grant — the order closes and the payment is listed for a dashboard refund (as B4)
            UPDATE public.payment_orders o SET status = 'CANCELLED', updated_at = pg_catalog.now() WHERE o.id = v_order.id;
            INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, new_value, reason)
            VALUES (NULL, 'system:payments', 'PRO_PAYMENT_TO_REFUND', 'payment_orders', v_order.id::text,
                    jsonb_build_object('payment_id', p_payment_id, 'amount_paise', p_amount_paise, 'currency', p_currency, 'source', p_source,
                                       'gateway_mode', v_order.gateway_mode, 'user_id', v_order.user_id, 'order_status', 'CANCELLED',
                                       'why', 'EXAM_PASS_NOTHING_TO_GRANT'),
                    'an Exam Pass with nothing left to grant: refund it in the Razorpay dashboard');
            RETURN jsonb_build_object('success', false, 'code', 'NOTHING_TO_GRANT');
        END IF;
    ELSE
        v_new_end := v_start + pg_catalog.make_interval(months => v_plan.duration_months);
    END IF;

    INSERT INTO public.payment_transactions (order_id, gateway, gateway_payment_id, amount, currency, status, captured_at, gateway_response_json)
    VALUES (v_order.id, 'RAZORPAY', p_payment_id, p_amount_paise / 100.0, p_currency, 'SUCCESS', pg_catalog.now(),
            jsonb_build_object('source', p_source, 'amount_paise', p_amount_paise))
    RETURNING id INTO v_txn_id;

    INSERT INTO public.user_entitlements (user_id, entitlement_type, starts_at, expires_at, is_active, source, order_id, founding, pro_plan_version_id,
                                          exam_cycle_id, end_rule, end_cap)
    VALUES (v_order.user_id, 'PRO_SUBSCRIPTION', v_start, v_new_end, true, 'PAYMENT', v_order.id, v_order.founding, v_plan.id,
            CASE WHEN v_plan.end_rule = 'EXAM_DATE' THEN v_order.exam_cycle_id END, v_plan.end_rule, v_cap)
    RETURNING id INTO v_ent_id;

    UPDATE public.payment_orders o SET status = 'PAID', updated_at = pg_catalog.now() WHERE o.id = v_order.id;

    -- founding seat (O4): one per person and mode, taken under the same lock as the order counter
    IF v_order.founding THEN
        PERFORM 1 FROM public.founding_offer f WHERE f.id FOR UPDATE;
        IF NOT EXISTS (SELECT 1 FROM public.founding_seats s WHERE s.user_id = v_order.user_id AND s.gateway_mode = v_order.gateway_mode) THEN
            SELECT count(*) INTO v_taken FROM public.founding_seats s WHERE s.gateway_mode = v_order.gateway_mode;
            SELECT s.founding_limit INTO v_limit FROM public.app_settings s WHERE s.id;
            v_over := COALESCE(v_taken, 0) >= COALESCE(v_limit, 0);
            INSERT INTO public.founding_seats (user_id, gateway_mode, order_id, plan_code, over_limit)
            VALUES (v_order.user_id, v_order.gateway_mode, v_order.id, v_order.plan_code, v_over);
            IF v_over THEN
                -- a payment that landed after its reservation was released: the price paid is honoured
                INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, new_value, reason)
                VALUES (NULL, 'system:payments', 'FOUNDING_OVER_LIMIT', 'payment_orders', v_order.id::text,
                        jsonb_build_object('taken_before', v_taken, 'limit', v_limit, 'gateway_mode', v_order.gateway_mode), NULL);
            END IF;
            IF v_order.gateway_mode = 'live' THEN
                UPDATE public.founding_offer f SET sold = (SELECT count(*) FROM public.founding_seats s WHERE s.gateway_mode = 'live') WHERE f.id;
            END IF;
        END IF;
    END IF;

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
                               'price_reason', v_order.price_reason, 'starts_at', v_start, 'expires_at', v_new_end, 'source', p_source,
                               'founding', v_order.founding, 'founding_over_limit', v_over, 'exam_cycle_id', v_order.exam_cycle_id,
                               'gateway_mode', v_order.gateway_mode), NULL);

    RETURN jsonb_build_object('success', true, 'already_fulfilled', false, 'order_id', v_order.id, 'user_id', v_order.user_id,
                              'entitlement_id', v_ent_id, 'receipt_number', v_receipt, 'starts_at', v_start, 'expires_at', v_new_end,
                              'founding', v_order.founding, 'plan_code', v_order.plan_code);
END
$$;
REVOKE ALL ON FUNCTION public.fn_fulfil_pro_order(text, text, integer, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_fulfil_pro_order(text, text, integer, text, text, text) TO service_role;

-- ------------------------------------------------------------------ 8. Exam Pass follows its exam date (O2)
CREATE FUNCTION public.fn_exam_pass_follow_cycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_row    record;
    v_ent    public.user_entitlements;
    v_target timestamptz;
    v_shift  interval;
    v_moved  integer;
BEGIN
    IF NEW.exam_window_end IS NOT DISTINCT FROM OLD.exam_window_end THEN
        RETURN NEW;
    END IF;
    FOR v_row IN
        SELECT e.id, e.user_id FROM public.user_entitlements e
         WHERE e.exam_cycle_id = NEW.id AND e.end_rule = 'EXAM_DATE' AND e.is_active AND e.revoked_at IS NULL
           AND e.expires_at > pg_catalog.now()
         ORDER BY e.user_id, e.id
    LOOP
        -- the per-user lock FIRST, then the row (the order the fulfil and refund paths use: no deadlock)
        PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pro_entitlement:' || v_row.user_id::text, 0));
        SELECT * INTO v_ent FROM public.user_entitlements e
         WHERE e.id = v_row.id AND e.is_active AND e.revoked_at IS NULL AND e.expires_at > pg_catalog.now() FOR UPDATE;
        CONTINUE WHEN NOT FOUND;
        -- a later date (or a removed date = "no date" → the cap) extends up to the cap; an earlier date never shortens
        v_target := CASE WHEN NEW.exam_window_end IS NULL THEN v_ent.end_cap
                         ELSE LEAST(v_ent.end_cap, public.fn_pro_exam_pass_end(NEW.exam_window_end)) END;
        IF v_target IS NOT NULL AND v_target > v_ent.expires_at THEN
            v_shift := v_target - v_ent.expires_at;
            -- every LATER stacked period of this user moves later by the same time (no overlap, no lost days)
            UPDATE public.user_entitlements e
               SET starts_at = e.starts_at + v_shift, expires_at = e.expires_at + v_shift, updated_at = pg_catalog.now()
             WHERE e.user_id = v_ent.user_id AND e.id <> v_ent.id AND e.is_active AND e.revoked_at IS NULL
               AND e.expires_at IS NOT NULL AND e.entitlement_type IN ('PRO_SUBSCRIPTION', 'PROMOTIONAL_PASS')
               AND e.starts_at >= v_ent.expires_at - interval '1 second';
            GET DIAGNOSTICS v_moved = ROW_COUNT;
            UPDATE public.user_entitlements e SET expires_at = v_target, updated_at = pg_catalog.now() WHERE e.id = v_ent.id;
            INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, new_value, reason)
            VALUES (NULL, 'system:payments', 'PRO_EXAM_PASS_EXTENDED', 'user_entitlements', v_ent.id::text,
                    jsonb_build_object('user_id', v_ent.user_id, 'exam_cycle_id', NEW.id, 'old_end', v_ent.expires_at, 'new_end', v_target,
                                       'old_exam_end', OLD.exam_window_end, 'new_exam_end', NEW.exam_window_end, 'moved_periods', v_moved), NULL);
        END IF;
    END LOOP;
    RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.fn_exam_pass_follow_cycle() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_exam_cycles_exam_pass_follow
    AFTER UPDATE OF exam_window_end ON public.exam_cycles
    FOR EACH ROW EXECUTE FUNCTION public.fn_exam_pass_follow_cycle();

-- ------------------------------------------------------------------ proof
DO $proof$
BEGIN
    IF to_regprocedure('public.fn_create_pro_order(uuid, text, text, text)') IS NOT NULL THEN
        RAISE EXCEPTION 'PAY1_P1_PROOF: the old order signature is still there';
    END IF;
    IF (SELECT count(*) FROM public.pro_plan_versions WHERE active) <> 3
       OR EXISTS (SELECT 1 FROM public.pro_plan_versions WHERE active AND plan_code NOT IN ('PRO_MONTHLY', 'PRO_EXAM_PASS', 'PRO_YEARLY')) THEN
        RAISE EXCEPTION 'PAY1_P1_PROOF: the active catalogue is not exactly the 3 v2 plans';
    END IF;
    -- DEFINER / INVOKER classes as designed (owner change B: at most 3 new DEFINER functions; 2 are)
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_pro_quote(text, uuid, text)'::regprocedure)
       OR (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_founding_status()'::regprocedure)
       OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_exam_pass_follow_cycle()'::regprocedure)
       OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_create_pro_order(uuid, text, text, text, uuid, integer)'::regprocedure)
       OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_fulfil_pro_order(text, text, integer, text, text, text)'::regprocedure)
       OR (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_pro_quote_for(uuid, text, uuid, text)'::regprocedure)
       OR (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_pro_sellable_cycles(boolean)'::regprocedure)
       OR (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_pro_exam_pass_end(date)'::regprocedure) THEN
        RAISE EXCEPTION 'PAY1_P1_PROOF: DEFINER / INVOKER classes are not as designed';
    END IF;
    -- owner change A: the user-taking quote and the order / fulfil functions are never reachable by a client role
    IF has_function_privilege('authenticated', 'public.fn_pro_quote_for(uuid, text, uuid, text)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.fn_pro_quote_for(uuid, text, uuid, text)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_create_pro_order(uuid, text, text, text, uuid, integer)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.fn_create_pro_order(uuid, text, text, text, uuid, integer)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_pro_sellable_cycles(boolean)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_pro_exam_pass_end(date)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_exam_pass_follow_cycle()', 'EXECUTE')
       OR has_table_privilege('authenticated', 'public.founding_seats', 'SELECT')
       OR has_table_privilege('anon', 'public.founding_seats', 'SELECT') THEN
        RAISE EXCEPTION 'PAY1_P1_PROOF: a client role can reach a service-only payment object';
    END IF;
    -- owner 21 Dec: nothing for anon; the founding status is server-only; the quote is for signed-in students
    IF has_function_privilege('anon', 'public.fn_pro_quote(text, uuid, text)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.fn_founding_status()', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_founding_status()', 'EXECUTE')
       OR NOT has_function_privilege('authenticated', 'public.fn_pro_quote(text, uuid, text)', 'EXECUTE') THEN
        RAISE EXCEPTION 'PAY1_P1_PROOF: the quote must be authenticated-only and the founding status server-only';
    END IF;
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.founding_seats'::regclass)
       OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'founding_seats') THEN
        RAISE EXCEPTION 'PAY1_P1_PROOF: founding_seats must have RLS on and no policy';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_exam_cycles_exam_pass_follow' AND tgrelid = 'public.exam_cycles'::regclass) THEN
        RAISE EXCEPTION 'PAY1_P1_PROOF: the Exam Pass trigger is missing';
    END IF;
END
$proof$;
