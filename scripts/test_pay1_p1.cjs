#!/usr/bin/env node
/**
 * PAY1-P1 (offline; no network, no DB) — migration 182 + the pricing page (owner decisions O1–O11, Q1–Q8, changes A–C,
 * 20–21 Dec 2026; mockup #127). Every rule has a negative control: a broken copy of the source must FAIL it.
 *   M-1 migration: preflight (151 + 176 applied, refuses a re-run, refuses while a PRO order is open); a $proof$ block
 *   M-2 owner change B (at most 3; 2 used): NEW SECURITY DEFINER = fn_pro_quote + fn_exam_pass_follow_cycle, + the 2
 *       replaced ones (fn_create_pro_order, fn_fulfil_pro_order); fn_founding_status and the helpers (fn_pro_quote_for,
 *       fn_pro_sellable_cycles, fn_pro_exam_pass_end) are INVOKER; every function SET search_path = ''
 *   M-3 owner change A: fn_pro_quote has NO user argument and calls fn_pro_quote_for(auth.uid(), …); fn_pro_quote_for
 *       (the explicit-user variant) and the two helpers: REVOKE from PUBLIC / anon / authenticated, GRANT service_role
 *       only, and so is fn_founding_status (the page reads it on the server); fn_pro_quote: authenticated only; NO
 *       EXECUTE for anon anywhere in 182 (owner 21 Dec); the trigger function: no EXECUTE at all; founding_seats: RLS on,
 *       no policy, no client grant
 *   M-4 one price source + race safety: the order locks founding_offer FOR UPDATE BEFORE it quotes, charges the quote's
 *       amount (never v_plan.price_paise) and refuses an unsellable quote; the fulfil takes the seat under the same lock;
 *       owner 21 Dec: the confirmed amount is required, a different fresh quote → PRICE_CHANGED before any write, a
 *       replayed order is returned only for the same confirmed amount
 *   M-5 catalogue (O10 / mockup): PRO_MONTHLY 19900 / 14900 SUBSCRIPTION, PRO_EXAM_PASS 59900 / 44900 EXAM_DATE cap 6,
 *       PRO_YEARLY 99900 / 79900; the 4 old plans set inactive; Monthly refused (PLAN_NOT_ON_SALE)
 *   M-6 change C: ONE sellable check — fn_pro_sellable_cycles is the only place that decides an exam is sellable, and the
 *       quote reads it; the Exam Pass end rule (exam + 7 days, 23:59:59 IST, cap) and the trigger never shortens
 *   R-1 rollback: ROLLBACK-CHAIN line; refuses once v2 orders / seats / Exam Passes exist; restores the 149 4-argument
 *       order function; drops every 182 object
 *   S-1 SECDEF allow-list: fn_pro_quote (A, authenticated) + the trigger + the 6-argument order entry, each
 *       pending_migration 182; fn_founding_status NOT listed; nothing of 182 in public_ok; the rule line; the 4-argument
 *       entry kept until the apply
 *   A-1 app, change A: the confirm-step quote runs on the student's own session client (createServerSupabaseClient →
 *       fn_pro_quote) and never sends a user id; fn_pro_quote_for is called only by the server read model with the
 *       server session's user id; the browser bundle never imports the service-role module; the order sends the
 *       confirmed amount, the flow checks it a second time before any gateway order, and PRICE_CHANGED re-quotes for a
 *       fresh confirm (owner 21 Dec)
 *   A-2 app: the plan codes are the v2 three; an exam cycle id is a UUID or nothing; a confirmed amount is a positive
 *       whole number of paise (run for real, transpiled)
 *   P-1 page (mockup + Q1 / Q2 / Q5 / Q6 / Q7): Monthly shown with a disabled "AutoPay opens soon"; the Exam Pass label
 *       "Best for one exam"; no coupon field; the FAQ carries the Refund policy's "no more than 1 full mock test on Pro";
 *       the Free numbers come from ONE config; the confirm step shows plan, amount, price reason, start, end and a
 *       refund-terms link before the Pay button, and, after PRICE_CHANGED, the old and the new price
 *   G-1 re-pinned gates: F9-PRICING / PAY1-B4-LIVE / PAY1-B6-LIVE re-activate the retired plan only inside their
 *       rolled-back transaction with bound parameters; F9 FO-1 is the v2 founding rule
 * Run: node scripts/test_pay1_p1.cjs
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
/** code without comments (block, line, JSX) — a rule about what the code DOES never matches its own documentation */
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

let passed = 0;
let failed = 0;
const results = [];
function check(name, problems) {
  if (problems.length === 0) { passed++; results.push(`  PASS  ${name}`); }
  else { failed++; results.push(`  FAIL  ${name}\n        ${problems.join('\n        ').slice(0, 2500)}`); }
}

const MIG_FILE = 'supabase/migrations/20261221000182_pay1_p1_catalogue_v2.sql';
const SRC = {
  mig: read(MIG_FILE),
  rb: read('docs/database/rollback/182_rollback.sql'),
  allow: read('scripts/secdef/allowlist.json'),
  actions: read('app/(site)/pricing/actions.ts'),
  flows: read('lib/payments/pro-flows.ts'),
  server: read('lib/payments/pro-server.ts'),
  page: read('app/(site)/pricing/page.tsx'),
  client: read('app/(site)/pricing/pricing-client.tsx'),
  config: read('config/pro-plans.ts'),
  core: read('lib/payments/razorpay-core.ts'),
  legal: read('content/legal/legal-pages.ts'),
  f9: read('scripts/live/test_f9_pricing.cjs'),
  b4: read('scripts/live/test_pay1_b4.cjs'),
  b6: read('scripts/live/test_pay1_b6.cjs'),
};

/** CREATE FUNCTION blocks: name → { head (up to AS $$), body } */
function functions(sql) {
  const out = {};
  const rx = /CREATE (?:OR REPLACE )?FUNCTION public\.(\w+)\(([^)]*)\)/g;
  let m;
  while ((m = rx.exec(sql))) {
    const as = sql.indexOf('AS $$', m.index);
    const end = sql.indexOf('$$;', as + 5);
    out[m[1]] = { args: m[2], head: sql.slice(m.index, as), body: sql.slice(as, end + 3) };
  }
  return out;
}
const NEW_DEFINER = ['fn_exam_pass_follow_cycle', 'fn_pro_quote'];
const REPLACED_DEFINER = ['fn_create_pro_order', 'fn_fulfil_pro_order'];
const INVOKER = ['fn_founding_status', 'fn_pro_exam_pass_end', 'fn_pro_quote_for', 'fn_pro_sellable_cycles'];

// ------------------------------------------------------------------ rules (pure: sources in, problems out)
const RULES = {
  'M-1 preflight (151 + 176 applied, no re-run, no open PRO order) + a $proof$ block': (s) => {
    const p = [];
    if (!/filename = '20261119000151_pay1_b6_refunds\.sql' AND status = 'APPLIED'/.test(s.mig) || !/filename = '20261218000176_cycle_dates_tentative\.sql' AND status = 'APPLIED'/.test(s.mig)) p.push('preflight does not require 151 + 176');
    if (!/to_regclass\('public\.founding_seats'\) IS NOT NULL THEN\s+RAISE EXCEPTION/.test(s.mig)) p.push('a re-run is not refused');
    if (!/o\.status IN \('CREATED', 'PENDING'\)\) THEN\s+RAISE EXCEPTION 'PAY1_P1_PREFLIGHT: an open PRO order/.test(s.mig)) p.push('an open PRO order does not stop the retirement');
    if (!/DO \$proof\$/.test(s.mig)) p.push('no $proof$ block');
    if (/^\s*(BEGIN|COMMIT)\s*;/im.test(s.mig)) p.push('the migration has its own BEGIN / COMMIT');
    return p;
  },
  'M-2 change B: 2 NEW SECURITY DEFINER functions (fn_pro_quote, the trigger) + the 2 replaced; founding status + helpers INVOKER; search_path "" everywhere': (s) => {
    const p = [];
    const f = functions(s.mig);
    const definer = Object.keys(f).filter((n) => /SECURITY DEFINER/.test(f[n].head)).sort();
    const want = [...NEW_DEFINER, ...REPLACED_DEFINER].sort();
    if (JSON.stringify(definer) !== JSON.stringify(want)) p.push(`DEFINER functions ${definer.join(', ')} ≠ ${want.join(', ')}`);
    for (const n of INVOKER) if (!f[n]) p.push(`${n} missing`); else if (/SECURITY DEFINER/.test(f[n].head)) p.push(`${n} is DEFINER`);
    for (const [n, b] of Object.entries(f)) if (!/SET search_path = ''/.test(b.head)) p.push(`${n}: search_path not ''`);
    return p;
  },
  'M-3 change A + owner 21 Dec: fn_pro_quote has no user argument (auth.uid() only), authenticated only; explicit-user, founding status + helpers service_role only; no anon EXECUTE at all; trigger no EXECUTE; founding_seats closed': (s) => {
    const p = [];
    const f = functions(s.mig);
    if (!f.fn_pro_quote) return ['fn_pro_quote missing'];
    if (/p_user_id|uuid,|\buuid\b.*\buuid\b/.test(f.fn_pro_quote.args.replace('p_exam_cycle_id uuid', ''))) p.push(`fn_pro_quote takes a user: (${f.fn_pro_quote.args})`);
    if (!/public\.fn_pro_quote_for\(auth\.uid\(\), p_plan_code, p_exam_cycle_id, p_gateway_mode\)/.test(f.fn_pro_quote.body)) p.push('fn_pro_quote does not quote auth.uid()');
    for (const [sig, n] of [['fn_pro_quote_for(uuid, text, uuid, text)', 'fn_pro_quote_for'], ['fn_pro_sellable_cycles(boolean)', 'fn_pro_sellable_cycles'], ['fn_pro_exam_pass_end(date)', 'fn_pro_exam_pass_end'],
      ['fn_create_pro_order(uuid, text, text, text, uuid, integer)', 'fn_create_pro_order'], ['fn_fulfil_pro_order(text, text, integer, text, text, text)', 'fn_fulfil_pro_order'],
      ['fn_founding_status()', 'fn_founding_status']]) {
      const esc = sig.replace(/[().]/g, '\\$&');
      if (!new RegExp(`REVOKE ALL ON FUNCTION public\\.${esc} FROM PUBLIC, anon, authenticated;`).test(s.mig)) p.push(`${n}: no REVOKE from PUBLIC / anon / authenticated`);
      const grants = [...s.mig.matchAll(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${esc} TO ([^;]+);`, 'g'))].map((m) => m[1].trim());
      if (grants.length !== 1 || grants[0] !== 'service_role') p.push(`${n}: EXECUTE granted to ${grants.join(' | ') || 'nobody'} (service_role only)`);
    }
    const qg = [...s.mig.matchAll(/GRANT EXECUTE ON FUNCTION public\.fn_pro_quote\(text, uuid, text\) TO ([^;]+);/g)].map((m) => m[1].trim());
    if (qg.length !== 1 || qg[0] !== 'authenticated, service_role') p.push(`fn_pro_quote: EXECUTE granted to ${qg.join(' | ') || 'nobody'} (authenticated, service_role)`);
    if (!/IF auth\.uid\(\) IS NULL THEN\s+RETURN jsonb_build_object\('success', false, 'sellable', false, 'code', 'SIGN_IN_REQUIRED'\)/.test(f.fn_pro_quote.body)) p.push('fn_pro_quote does not refuse a call without a user');
    const anon = [...s.mig.matchAll(/GRANT [^;]*\bTO\b[^;]*\b(anon|PUBLIC)\b[^;]*;/g)].map((m) => m[0].slice(0, 90));
    if (anon.length) p.push(`a grant to anon / PUBLIC: ${anon.join(' | ')}`);
    if (!/REVOKE ALL ON FUNCTION public\.fn_exam_pass_follow_cycle\(\) FROM PUBLIC, anon, authenticated, service_role;/.test(s.mig) || /GRANT EXECUTE ON FUNCTION public\.fn_exam_pass_follow_cycle/.test(s.mig)) p.push('the trigger function is callable');
    if (!/ALTER TABLE public\.founding_seats ENABLE ROW LEVEL SECURITY;/.test(s.mig) || /CREATE POLICY[^;]*founding_seats/.test(s.mig)) p.push('founding_seats: RLS off or a policy');
    if (!/REVOKE ALL ON TABLE public\.founding_seats FROM PUBLIC, anon, authenticated;/.test(s.mig) || /GRANT [^;]*ON TABLE public\.founding_seats TO [^;]*(anon|authenticated)/.test(s.mig)) p.push('founding_seats readable by a client');
    return p;
  },
  'M-4 one price source + race safety: lock founding_offer BEFORE the quote; charge the quote; refuse unsellable; seat under the same lock': (s) => {
    const p = [];
    const f = functions(s.mig);
    const o = f.fn_create_pro_order ? f.fn_create_pro_order.body : '';
    const lock = o.indexOf('FROM public.founding_offer f WHERE f.id FOR UPDATE');
    const quote = o.indexOf('v_q := public.fn_pro_quote_for(p_user_id, p_plan_code, p_exam_cycle_id, p_gateway_mode)');
    if (lock < 0 || quote < 0 || lock > quote) p.push('the order does not take the founding lock before quoting');
    if (!/IF COALESCE\(\(v_q ->> 'sellable'\)::boolean, false\) IS NOT TRUE THEN\s+RETURN/.test(o)) p.push('an unsellable quote is not refused');
    const ins = o.slice(o.indexOf('INSERT INTO public.payment_orders'), o.indexOf('RETURNING id INTO v_order_id'));
    if (!/VALUES \(p_user_id, 'PRO_PLAN', v_plan\.id, v_plan\.plan_code, v_plan\.version, \(v_q ->> 'amount_paise'\)::integer/.test(ins)) p.push('the order does not charge the quote amount');
    if (/v_plan\.price_paise \/ 100\.0|VALUES \([^)]*v_plan\.price_paise, v_plan\.is_founding/.test(ins)) p.push('the order charges the plan list price directly');
    const fu = f.fn_fulfil_pro_order ? f.fn_fulfil_pro_order.body : '';
    const seatLock = fu.indexOf('PERFORM 1 FROM public.founding_offer f WHERE f.id FOR UPDATE;');
    const seatIns = fu.indexOf('INSERT INTO public.founding_seats');
    if (seatLock < 0 || seatIns < 0 || seatLock > seatIns) p.push('the fulfil does not take the seat under the founding lock');
    if (!/'FOUNDING_OVER_LIMIT'/.test(fu)) p.push('a late over-limit payment is not audited');
    // owner 21 Dec: never charge anything but the confirmed amount
    if (!/p_expected_amount_paise integer DEFAULT NULL\)/.test(s.mig) || !/OR p_expected_amount_paise IS NULL OR p_expected_amount_paise <= 0 THEN\s+RETURN jsonb_build_object\('success', false, 'code', 'INVALID_INPUT'\)/.test(o)) p.push('the confirmed amount is not required');
    const pc = o.indexOf("IF (v_q ->> 'amount_paise')::integer IS DISTINCT FROM p_expected_amount_paise THEN");
    const pcRet = o.indexOf("'code', 'PRICE_CHANGED'", pc);
    if (pc < 0 || pcRet < 0 || pcRet > o.indexOf('INSERT INTO public.payment_orders') || pc < quote) p.push('no PRICE_CHANGED refusal between the fresh quote and the insert');
    if (!/AND v_existing\.amount_paise = p_expected_amount_paise THEN/.test(o)) p.push('a replayed order is returned for another confirmed amount');
    return p;
  },
  'M-5 catalogue: Monthly 199 / 149 (SUBSCRIPTION, not sold), Exam Pass 599 / 449 (EXAM_DATE, cap 6), Yearly 999 / 799; the 4 old plans retired': (s) => {
    const p = [];
    if (!/\('PRO_MONTHLY', 1, 1, 19900, 14900, 'SUBSCRIPTION', 'MONTHS'/.test(s.mig)) p.push('PRO_MONTHLY seed');
    if (!/\('PRO_EXAM_PASS', 1, 6, 59900, 44900, 'ONE_TIME', 'EXAM_DATE', 'Exam Pass', 'Best for one exam'/.test(s.mig)) p.push('PRO_EXAM_PASS seed (Q2 label)');
    if (!/\('PRO_YEARLY', 1, 12, 99900, 79900, 'ONE_TIME', 'MONTHS'/.test(s.mig)) p.push('PRO_YEARLY seed');
    if (!/UPDATE public\.pro_plan_versions SET active = false WHERE plan_code IN \('PRO_3M', 'PRO_6M', 'PRO_12M', 'PRO_12M_FOUNDING'\) AND active;/.test(s.mig)) p.push('the old plans are not retired');
    if (!/IF v_plan\.billing = 'SUBSCRIPTION' THEN\s+v_code := 'PLAN_NOT_ON_SALE';/.test(s.mig)) p.push('Monthly is not refused');
    return p;
  },
  'M-6 change C: ONE sellable check read by the quote; the Exam Pass end rule; the trigger never shortens': (s) => {
    const p = [];
    const f = functions(s.mig);
    const sc = f.fn_pro_sellable_cycles ? f.fn_pro_sellable_cycles.body : '';
    if (!/e\.is_active/.test(sc) || !/c\.status IN \('upcoming', 'active'\)/.test(sc) || !/e\.slug NOT LIKE 'qa-%'/.test(sc)) p.push('the sellable check is incomplete');
    const qf = f.fn_pro_quote_for ? f.fn_pro_quote_for.body : '';
    if (!/FROM public\.fn_pro_sellable_cycles\(p_gateway_mode = 'test'\) s WHERE s\.exam_cycle_id = p_exam_cycle_id/.test(qf)) p.push('the quote does not read the one sellable check');
    if (/FROM public\.exam_cycles/.test(qf)) p.push('the quote decides sellability on its own (exam_cycles read directly)');
    if (!/\(\(p_exam_end \+ 8\)::timestamp AT TIME ZONE 'Asia\/Kolkata'\) - interval '1 second'/.test(f.fn_pro_exam_pass_end ? f.fn_pro_exam_pass_end.body : '')) p.push('the end is not exam + 7 days 23:59:59 IST');
    const tr = f.fn_exam_pass_follow_cycle ? f.fn_exam_pass_follow_cycle.body : '';
    if (!/IF v_target IS NOT NULL AND v_target > v_ent\.expires_at THEN/.test(tr) || !/LEAST\(v_ent\.end_cap,/.test(tr)) p.push('the trigger may shorten or pass the cap');
    if (tr.indexOf('pg_advisory_xact_lock') < 0 || tr.indexOf('pg_advisory_xact_lock') > tr.indexOf('FOR UPDATE')) p.push('the trigger locks the row before the per-user lock (deadlock order)');
    return p;
  },
  'R-1 rollback: chain line; refuses with v2 data; restores the 149 order function; drops every 182 object': (s) => {
    const p = [];
    if (!/^-- ROLLBACK-CHAIN: run first: /m.test(s.rb)) p.push('no ROLLBACK-CHAIN line');
    if (!/RAISE EXCEPTION 'ROLLBACK_182: refuses/.test(s.rb)) p.push('no refusal with v2 data');
    if (!/CREATE FUNCTION public\.fn_create_pro_order\(p_user_id uuid, p_plan_code text, p_idempotency_key text, p_gateway_mode text DEFAULT 'live'\)/.test(s.rb)) p.push('the 149 order function is not restored');
    for (const x of ['DROP TRIGGER trg_exam_cycles_exam_pass_follow', 'DROP FUNCTION public.fn_pro_quote(text, uuid, text)', 'DROP FUNCTION public.fn_founding_status()', 'DROP FUNCTION public.fn_exam_pass_follow_cycle()',
      'DROP FUNCTION public.fn_pro_quote_for(uuid, text, uuid, text)', 'DROP FUNCTION public.fn_pro_sellable_cycles(boolean)', 'DROP FUNCTION public.fn_pro_exam_pass_end(date)',
      'DROP FUNCTION public.fn_create_pro_order(uuid, text, text, text, uuid, integer)', 'DROP TABLE public.founding_seats']) if (!s.rb.includes(x)) p.push(`missing: ${x}`);
    return p;
  },
  'S-1 SECDEF allow-list: fn_pro_quote (authenticated) + trigger + the 6-argument order entry, pending 182 until the apply (then no marker, the 4-argument entry removed + the apply rule line); founding status not listed; nothing in public_ok': (s) => {
    const p = [];
    let j;
    try { j = JSON.parse(s.allow); } catch { return ['allow-list is not JSON']; }
    // §16.7: after 182 is APPLIED the apply rule line is present — the markers and the 4-argument entry are gone
    const applied = j.rules.some((r) => /^PAY-1 P1 apply \(migration 182\): max total and B-service lowered by exactly 1 for the 4-argument fn_create_pro_order /.test(r));
    const want = {
      'fn_pro_quote(p_plan_code text, p_exam_cycle_id uuid, p_gateway_mode text)': { class: 'A', client: ['authenticated'] },
      'fn_exam_pass_follow_cycle()': { class: 'B-trigger', client: [] },
      'fn_create_pro_order(p_user_id uuid, p_plan_code text, p_idempotency_key text, p_gateway_mode text, p_exam_cycle_id uuid, p_expected_amount_paise integer)': { class: 'B-service', client: [] },
    };
    for (const [sig, w] of Object.entries(want)) {
      const e = j.functions[sig];
      if (!e) { p.push(`${sig} not listed`); continue; }
      if (e.class !== w.class || JSON.stringify(e.client) !== JSON.stringify(w.client) || e.search_path !== '""' || (applied ? 'pending_migration' in e : e.pending_migration !== '182')) p.push(`${sig}: ${JSON.stringify(e).slice(0, 160)}`);
    }
    const pend = Object.entries(j.functions).filter(([, e]) => e.pending_migration === '182').map(([k]) => k);
    if (pend.length !== (applied ? 0 : 3)) p.push(`pending 182 entries: ${pend.length} (exactly ${applied ? 0 : 3})`);
    if (Object.keys(j.functions).some((k) => k.startsWith('fn_founding_status('))) p.push('fn_founding_status is listed (it is INVOKER, service_role only)');
    const pub = j.public_ok.filter((x) => /fn_pro_quote|fn_founding_status|fn_create_pro_order|fn_exam_pass/.test(x));
    if (pub.length) p.push(`182 functions in public_ok: ${pub.join(', ')}`);
    const four = !!j.functions['fn_create_pro_order(p_user_id uuid, p_plan_code text, p_idempotency_key text, p_gateway_mode text)'];
    if (!applied && !four) p.push('the 4-argument entry was removed before the apply');
    if (applied && four) p.push('the 4-argument entry is still listed after the apply');
    if (!j.rules.some((r) => r.startsWith('PAY-1 P1 (migration 182'))) p.push('no PAY-1 P1 rule line');
    return p;
  },
  'A-1 change A in the app: the confirm quote = the student\'s own session → fn_pro_quote (no user id); fn_pro_quote_for only server-side with the session id; no service-role import in the browser bundle': (s) => {
    const p = [];
    const qa = s.actions.slice(s.actions.indexOf('export async function quoteProPlanAction'));
    if (!/const supabase = await createServerSupabaseClient\(\);/.test(qa) || !/supabase\.rpc\("fn_pro_quote", \{ p_plan_code: planCode, p_exam_cycle_id: examCycleId \?\? undefined, p_gateway_mode: quoteMode\(\) \}\)/.test(qa)) p.push('the confirm quote does not run on the session client');
    if (/fn_pro_quote_for|p_user_id|createAdminServerSupabaseClient/.test(s.actions)) p.push('the actions file names fn_pro_quote_for / p_user_id / the admin client');
    const calls = [...s.server.matchAll(/rpc\("fn_pro_quote_for", \{ p_user_id: ([^,]+),/g)].map((m) => m[1]);
    if (calls.length !== 1 || calls[0] !== 'userId as string') p.push(`fn_pro_quote_for calls in pro-server: ${calls.join(' | ') || 'none'}`);
    if (!/const userId = session\.state === "user" \? session\.user\.id : null;\s+const \{ plans, account, founding, cycles \} = await getProPricing\(userId\);/.test(s.page)) p.push('the page does not pass the server session user id');
    if (/from "@\/lib\/payments\/pro-server"|createAdminServerSupabaseClient|fn_pro_quote_for/.test(code(s.client))) p.push('the client component imports the service-role module');
    // owner 21 Dec: the confirmed amount travels client → action → flow → SQL; the flow checks it again; PRICE_CHANGED re-confirms
    if (!/createProOrderAction\(quote\.planCode, keys\.current\[k\], quote\.examCycleId, quote\.amountPaise\)/.test(s.client)) p.push('the pay button does not send the confirmed amount');
    if (!/const k = `\$\{quote\.planCode\}:\$\{quote\.examCycleId \?\? ""\}:\$\{quote\.amountPaise\}`;/.test(s.client)) p.push('the idempotency key does not cover the confirmed amount');
    if (!/if \(order\.code === "PRICE_CHANGED"\) await confirm\(quote\.planCode, quote\.examCycleId, quote\.amountPaise\);/.test(s.client)) p.push('PRICE_CHANGED does not re-quote for a fresh confirm');
    if (!/examCycleId: string \| null, expectedAmountPaise: number\): Promise<CreateProOrderResult>/.test(s.actions) || !/planCode, idempotencyKey, examCycleId, expectedAmountPaise \}, deps\)/.test(s.actions)) p.push('the order action does not pass the confirmed amount');
    if (!/!isConfirmedAmount\(input\.expectedAmountPaise\)\)/.test(s.flows) || !/p_expected_amount_paise: expected/.test(s.flows)) p.push('the flow does not require / send the confirmed amount');
    const second = s.flows.indexOf('if (amountPaise !== expected) {');
    if (second < 0 || second > s.flows.indexOf('deps.api.createOrder(')) p.push('no second confirmed-amount check before the gateway order');
    return p;
  },
  'P-1 page: Monthly "AutoPay opens soon" (disabled), "Best for one exam", no coupon field, the refund condition in the FAQ, Free numbers from one config, the confirm step before Pay': (s) => {
    const p = [];
    if (!/MONTHLY_NOT_OPEN_LABEL = "AutoPay opens soon"/.test(s.config) || !/if \(plan\.billing === "SUBSCRIPTION"\) \{\s+return \(\s+<Button variant="secondary" size="lg" fullWidth disabled/.test(s.client)) p.push('Monthly is not a disabled "AutoPay opens soon" (Q1)');
    if (!/pill: "Best for one exam"/.test(s.config) || /Most chosen/.test(s.config + s.client)) p.push('the Exam Pass label is not "Best for one exam" (Q2)');
    if (!/SHOW_COUPON_FIELD = false/.test(s.config) || /coupon/i.test(code(s.client))) p.push('a coupon field is on the page (Q7)');
    const refund = 'no more than 1 full mock test on Pro';
    if (!s.legal.includes(refund) || !s.config.includes(refund)) p.push('the FAQ does not carry the Refund policy condition (Q5)');
    if (!/free: `\$\{FREE_LIMITS\.seriesMocks\} mock`/.test(s.config) || !/`Topic tests, \$\{FREE_LIMITS\.topicTestsPerDay\} a day`/.test(s.config) || /3 a day|Latest 20/.test(s.client)) p.push('Free numbers are not from FREE_LIMITS (Q6)');
    const conf = s.client.slice(s.client.indexOf('step.kind === "confirm"'));
    const order = ['<Row label="Plan">', '<Row label="Amount">', '<Row label="Price">{PRICE_REASON_TEXT[q.priceReason]}', '<Row label="Starts">', '<Row label="Ends">', 'href={legal.refund}', 'Pay {rupees(q.amountPaise)}'];
    let at = 0;
    for (const x of order) { const i = conf.indexOf(x, at); if (i < 0) { p.push(`confirm step: "${x}" missing or out of order`); break; } at = i; }
    if (!/The price changed from \{rupees\(step\.changedFrom\)\} to \{rupees\(q\.amountPaise\)\} since you checked it\. You have not been charged\./.test(conf)
      || conf.indexOf('data-pro-price-changed') > conf.indexOf('data-pro-pay')) p.push('after PRICE_CHANGED the confirm step does not show the old and the new price before Pay');
    return p;
  },
  'G-1 re-pinned gates: the retired plan only inside the rolled-back transaction, bound parameters; F9 FO-1 = the v2 founding rule': (s) => {
    const p = [];
    const fix = 'update public.pro_plan_versions set active = true where plan_code = any($1::text[]) and version = $2 and not active';
    for (const [n, src, uses] of [['F9', s.f9, 3], ['B4', s.b4, 1], ['B6', s.b6, 1]]) {
      if (!src.includes(fix)) p.push(`${n}: no bound RETIRED_FIXTURE`);
      const k = (src.match(/await q\(RETIRED_FIXTURE, \[\[/g) || []).length;
      if (k !== uses) p.push(`${n}: RETIRED_FIXTURE used ${k}× (want ${uses})`);
    }
    if (!/b\.success && b\.price_reason === 'LIST'/.test(s.f9) || /FOUNDING_CLOSED/.test(s.f9)) p.push('F9 FO-1 is not the v2 rule (a new buyer at the limit pays LIST)');
    return p;
  },
};

// ------------------------------------------------------------------ A-2: run the pure helpers for real
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
  module._compile(out.outputText, filename);
};
const CORE = require(path.join(ROOT, 'lib/payments/razorpay-core.ts'));
{
  const p = [];
  if (JSON.stringify(CORE.PRO_PLAN_CODES) !== JSON.stringify(['PRO_MONTHLY', 'PRO_EXAM_PASS', 'PRO_YEARLY'])) p.push(`plan codes ${JSON.stringify(CORE.PRO_PLAN_CODES)}`);
  if (CORE.isProPlanCode('PRO_3M') || CORE.isProPlanCode('PRO_12M_FOUNDING')) p.push('a retired code is accepted');
  for (const good of [null, undefined, '3f2a7c1e-9b4d-4e8f-a1c2-0d9e8f7a6b5c']) if (!CORE.isOptionalCycleId(good)) p.push(`refused ${good}`);
  for (const bad of ['', 'x', '3f2a7c1e-9b4d-4e8f-a1c2-0d9e8f7a6b5', "'; drop table x; --", 42, {}]) if (CORE.isOptionalCycleId(bad)) p.push(`accepted ${JSON.stringify(bad)}`);
  for (const good of [1, 44900, 99900, 10000000]) if (!CORE.isConfirmedAmount(good)) p.push(`amount refused ${good}`);
  for (const bad of [0, -1, 449.5, '44900', null, undefined, NaN, Infinity, 10000001]) if (CORE.isConfirmedAmount(bad)) p.push(`amount accepted ${String(bad)}`);
  check('A-2 plan codes = the v2 three (retired refused); an exam cycle id is a UUID or nothing; a confirmed amount is a positive whole number of paise (run for real)', p);
}

for (const [name, rule] of Object.entries(RULES)) check(name, rule(SRC));

// ------------------------------------------------------------------ negative controls: each broken copy must FAIL its rule
const mut = (key, from, to) => {
  if (!SRC[key].includes(from)) throw new Error(`NC setup: "${from.slice(0, 60)}" not in ${key}`);
  return { ...SRC, [key]: SRC[key].replace(from, () => to) }; // a function: "$$" in SQL stays "$$"
};
const NC = [
  ['M-1', 'a re-run allowed', () => mut('mig', "IF to_regclass('public.founding_seats') IS NOT NULL THEN", 'IF false THEN')],
  ['M-2', 'a 4th new DEFINER (fn_pro_quote_for)', () => mut('mig', 'RETURNS jsonb\nLANGUAGE plpgsql\nSTABLE\nSET search_path', 'RETURNS jsonb\nLANGUAGE plpgsql\nSTABLE\nSECURITY DEFINER\nSET search_path')],
  ['M-2', 'search_path dropped on the quote', () => mut('mig', "STABLE\nSECURITY DEFINER\nSET search_path = ''\nAS $$\nBEGIN\n    IF auth.uid() IS NULL", "STABLE\nSECURITY DEFINER\nAS $$\nBEGIN\n    IF auth.uid() IS NULL")],
  ['M-2', 'the founding status DEFINER again', () => mut('mig', 'CREATE FUNCTION public.fn_founding_status()\nRETURNS jsonb\nLANGUAGE sql\nSTABLE\n', 'CREATE FUNCTION public.fn_founding_status()\nRETURNS jsonb\nLANGUAGE sql\nSTABLE\nSECURITY DEFINER\n')],
  ['M-3', 'fn_pro_quote takes a user id', () => mut('mig', 'CREATE FUNCTION public.fn_pro_quote(p_plan_code text,', 'CREATE FUNCTION public.fn_pro_quote(p_user_id uuid, p_plan_code text,')],
  ['M-3', 'fn_pro_quote quotes the argument, not auth.uid()', () => mut('mig', 'RETURN public.fn_pro_quote_for(auth.uid(), p_plan_code', 'RETURN public.fn_pro_quote_for(p_exam_cycle_id, p_plan_code')],
  ['M-3', 'fn_pro_quote_for granted to authenticated', () => mut('mig', 'GRANT EXECUTE ON FUNCTION public.fn_pro_quote_for(uuid, text, uuid, text) TO service_role;', 'GRANT EXECUTE ON FUNCTION public.fn_pro_quote_for(uuid, text, uuid, text) TO authenticated;')],
  ['M-3', 'anon EXECUTE on the quote again', () => mut('mig', 'GRANT EXECUTE ON FUNCTION public.fn_pro_quote(text, uuid, text) TO authenticated, service_role;', 'GRANT EXECUTE ON FUNCTION public.fn_pro_quote(text, uuid, text) TO anon, authenticated, service_role;')],
  ['M-3', 'the founding status for clients', () => mut('mig', 'GRANT EXECUTE ON FUNCTION public.fn_founding_status() TO service_role;', 'GRANT EXECUTE ON FUNCTION public.fn_founding_status() TO anon, authenticated, service_role;')],
  ['M-3', 'the quote without the sign-in refusal', () => mut('mig', "    IF auth.uid() IS NULL THEN\n        RETURN jsonb_build_object('success', false, 'sellable', false, 'code', 'SIGN_IN_REQUIRED');\n    END IF;\n", '')],
  ['M-3', 'a policy on founding_seats', () => mut('mig', 'ALTER TABLE public.founding_seats ENABLE ROW LEVEL SECURITY;', 'ALTER TABLE public.founding_seats ENABLE ROW LEVEL SECURITY;\nCREATE POLICY p ON public.founding_seats FOR SELECT TO authenticated USING (true);')],
  ['M-4', 'the founding lock dropped from the order', () => mut('mig', '        PERFORM 1 FROM public.founding_offer f WHERE f.id FOR UPDATE;\n    END IF;\n    v_q :=', '        NULL;\n    END IF;\n    v_q :=')],
  ['M-4', 'the order charges the list price', () => mut('mig', "v_plan.version, (v_q ->> 'amount_paise')::integer, (v_q ->> 'price_reason') = 'FOUNDING',", "v_plan.version, v_plan.price_paise, (v_q ->> 'price_reason') = 'FOUNDING',")],
  ['M-4', 'no PRICE_CHANGED refusal', () => mut('mig', "IF (v_q ->> 'amount_paise')::integer IS DISTINCT FROM p_expected_amount_paise THEN", "IF false THEN")],
  ['M-4', 'the confirmed amount optional', () => mut('mig', 'OR p_expected_amount_paise IS NULL OR p_expected_amount_paise <= 0 THEN', 'OR p_expected_amount_paise <= 0 THEN')],
  ['M-4', 'a replay ignores the confirmed amount', () => mut('mig', '           AND v_existing.amount_paise = p_expected_amount_paise THEN', '           THEN')],
  ['M-5', 'Monthly sellable', () => mut('mig', "v_code := 'PLAN_NOT_ON_SALE';                        -- AutoPay is P3", 'NULL;')],
  ['M-6', 'the quote reads exam_cycles itself', () => mut('mig', 'FROM public.fn_pro_sellable_cycles(p_gateway_mode = \'test\') s WHERE s.exam_cycle_id = p_exam_cycle_id;', 'FROM public.exam_cycles s WHERE s.id = p_exam_cycle_id;')],
  ['M-6', 'the trigger may shorten', () => mut('mig', 'IF v_target IS NOT NULL AND v_target > v_ent.expires_at THEN', 'IF v_target IS NOT NULL THEN')],
  ['R-1', 'the rollback keeps the seats table', () => mut('rb', 'DROP TABLE public.founding_seats;', '')],
  ['S-1', 'after the apply: a pending marker left on fn_pro_quote', () => mut('allow', '"fn_pro_quote(p_plan_code text, p_exam_cycle_id uuid, p_gateway_mode text)": {\n', '"fn_pro_quote(p_plan_code text, p_exam_cycle_id uuid, p_gateway_mode text)": {\n   "pending_migration": "182",\n')],
  ['S-1', 'after the apply: the 4-argument entry still listed', () => mut('allow', '"fn_exam_pass_follow_cycle()": {', '"fn_create_pro_order(p_user_id uuid, p_plan_code text, p_idempotency_key text, p_gateway_mode text)": { "class": "B-service", "client": [], "search_path": "\\"\\"" },\n  "fn_exam_pass_follow_cycle()": {')],
  ['A-1', 'the confirm quote on the admin client with a user id', () => mut('actions', 'supabase.rpc("fn_pro_quote", {', 'supabase.rpc("fn_pro_quote_for", { p_user_id: session.user.id,')],
  ['A-1', 'the client imports pro-server', () => mut('client', 'import { createProOrderAction, quoteProPlanAction } from "./actions";', 'import { createProOrderAction, quoteProPlanAction } from "./actions";\nimport { getProPricing } from "@/lib/payments/pro-server";')],
  ['A-1', 'the pay button without the confirmed amount', () => mut('client', 'createProOrderAction(quote.planCode, keys.current[k], quote.examCycleId, quote.amountPaise)', 'createProOrderAction(quote.planCode, keys.current[k], quote.examCycleId, 0)')],
  ['A-1', 'no second check in the flow', () => mut('flows', 'if (amountPaise !== expected) {', 'if (false) {')],
  ['A-1', 'PRICE_CHANGED only an error, no re-confirm', () => mut('client', 'if (order.code === "PRICE_CHANGED") await confirm(quote.planCode, quote.examCycleId, quote.amountPaise);', 'if (false) {}')],
  ['P-1', 'no old / new price after PRICE_CHANGED', () => mut('client', 'The price changed from {rupees(step.changedFrom)} to {rupees(q.amountPaise)} since you checked it.', 'The price changed.')],
  ['P-1', 'Monthly sold', () => mut('config', 'MONTHLY_NOT_OPEN_LABEL = "AutoPay opens soon"', 'MONTHLY_NOT_OPEN_LABEL = "Choose Monthly"')],
  ['P-1', '"Most chosen" back', () => mut('config', 'pill: "Best for one exam"', 'pill: "Most chosen"')],
  ['P-1', 'the refund condition dropped from the FAQ', () => mut('config', 'if you have attempted no more than 1 full mock test on Pro, ', '')],
  ['P-1', 'the price reason missing from the confirm step', () => mut('client', '<Row label="Price">{PRICE_REASON_TEXT[q.priceReason]}</Row>', '')],
  ['G-1', 'F9 back to the old founding rule', () => mut('f9', "b.success && b.price_reason === 'LIST'", "b.code === 'FOUNDING_CLOSED'")],
];
const ncFail = [];
for (const [rule, what, make] of NC) {
  const key = Object.keys(RULES).find((k) => k.startsWith(rule + ' '));
  let probs;
  try { probs = RULES[key](make()); } catch (e) { ncFail.push(`${rule} ${what}: setup failed (${e.message})`); continue; }
  if (probs.length === 0) ncFail.push(`${rule} ${what}: the broken copy PASSED`);
}
check(`NC ${NC.length} negative controls: each broken copy fails its rule`, ncFail);

console.log(results.join('\n'));
console.log(`PAY1-P1: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
