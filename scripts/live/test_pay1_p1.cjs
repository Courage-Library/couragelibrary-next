#!/usr/bin/env node
/**
 * PAY1-P1-LIVE (migration 182: plan catalogue v2 + founding seats + Exam Pass; owner decisions O1–O11, Q1–Q8, A–C,
 * 20–21 Dec 2026) — AS THE REAL ROLES, every write inside a rolled-back transaction (withLiveTransaction → safeBegin:
 * LIVE-LOCK-SAFETY). Stub accounts (@example.invalid; QA-domain stubs for test mode), synthetic gateway ids
 * (order_P1… / pay_P1…), fixture cycles on the QA exam only (QA-EXAM-GUARD). No network, no Razorpay.
 *   --pre          182 is NOT applied: each chunk first runs the migration inside its own transaction (then rolls back)
 *   --local=<port> a throwaway local copy (docs/database/LOCAL_PG_TEST.md)
 *   (none)         after apply: refuses unless 182 is APPLIED
 * Chunks:
 *   A shape + grants: 3 active v2 plans, the 4 old ones inactive; founding_seats RLS on, no policy, no client read;
 *     2 new DEFINER functions (fn_pro_quote, the trigger); fn_pro_quote has NO user argument; anon / authenticated:
 *     "permission denied for function" on fn_pro_quote_for (owner change A: a student cannot quote another user), the
 *     order, the helpers, fn_founding_status; anon also on fn_pro_quote (owner 21 Dec: nothing for anon); a signed-in
 *     student CAN call fn_pro_quote; the server (service role) reads fn_founding_status
 *   B the student's own quote (auth.uid()) differs from another user's; test mode for a non-QA student → refused;
 *     Monthly → PLAN_NOT_ON_SALE (quote + order); retired PRO_3M → PLAN_NOT_FOUND
 *   C founding race: an open founding order holds the founding lock (a second session's NOWAIT → 55P03) and reserves
 *     the last seat (the next buyer: LIST, status closed); an expired CREATED or a PENDING > 2 h frees it, a PENDING
 *     < 2 h keeps it; a late payment after the seat was released is honoured (over_limit + FOUNDING_OVER_LIMIT);
 *     sold = live seats; test-mode seats never count
 *   D one seat per person: a renewal keeps the founding price and takes no second seat; the price lapses 30 days after
 *     the founding Pro ends (29 days → still founding), or when it is revoked; a lapsed holder pays LIST, no new seat
 *   E Yearly lock: after a price rise the earlier Yearly price is kept (≤ 30 days after its end), not after 31 days;
 *     a new buyer pays the new list; the cheapest of founding / locked / list wins
 *   F Exam Pass: exam required; QA exam only in test mode; ended / completed cycle not sellable; end = exam + 7 days
 *     23:59:59 IST; far date / no date → purchase + 6 months; active Pro past the end → ALREADY_COVERED, before it →
 *     starts at that end; fulfil stores end_rule / end_cap / cycle; the trigger extends later (+ moves a later stacked
 *     period, one audit row), never shortens, stops at the cap; paid with nothing left to grant → NOTHING_TO_GRANT,
 *     order CANCELLED, one refund audit row
 *   G owner 21 Dec, the confirmed price: the founding price a student was shown is gone when they pay (another buyer
 *     reserved the last seat) → PRICE_CHANGED with the new price, NO order written; a fresh confirm at the new price →
 *     the order at exactly that price; a confirmed amount above or below the quote → PRICE_CHANGED; none / 0 →
 *     INVALID_INPUT; a replay returns the same order only for the same confirmed amount
 *   Z nothing persisted (seats, plan versions, settings, the QA exam's cycles)
 * Run: node scripts/live/test_pay1_p1.cjs [--pre] [--local=<port>]
 */
require('../db/safe-net.cjs'); // SAFE-NET
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { dbTarget } = require(path.join(ROOT, 'scripts/db/_db-env.cjs'));
const { withLiveTransaction, safeBegin } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
const { assertQaExam, QA_EXAM } = require(path.join(ROOT, 'scripts/live/_qa-exam-guard.cjs'));

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
if (LOCAL && !/^\d{4,5}$/.test(LOCAL)) throw new Error('--local=<port>');
const PG = () => (LOCAL ? { host: '127.0.0.1', port: Number(LOCAL), user: 'postgres', database: 'postgres' } : dbTarget().pg);
const FILE = '20261221000182_pay1_p1_catalogue_v2.sql';
const MIGRATION_SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations', FILE), 'utf8');

let ok = true;
let pending = [];
const chk = (n, cond, info) => { pending.push({ cond, line: `${cond ? 'PASS' : 'FAIL'} ${n}${cond ? '' : ' — ' + String(info ?? '').slice(0, 900)}` }); };
const flush = () => { for (const r of pending) { if (!r.cond) ok = false; console.log(r.line); } pending = []; };
const isConnectionError = (e) => !!e && (['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EPIPE', 'ECONNREFUSED'].includes(e.code) || /Connection terminated|connection error|not queryable/i.test(String(e.message)));
const rnd = () => Math.random().toString(36).slice(2, 12).padEnd(10, '0');

(async () => {
  let c = new Client(PG()); c.on('error', () => {}); await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  const one = async (s, p) => (await q(s, p))[0];
  try {
    const [led] = await q(`select count(*)::int n from public.schema_migration_ledger where filename = $1 and status = 'APPLIED'`, [FILE]);
    if (PRE && led.n > 0) throw new Error(`--pre refused: ${FILE} is already APPLIED`);
    if (!PRE && led.n === 0) throw new Error(`${FILE} is not applied (use --pre for the pre-apply smoke)`);
    const [qaExam] = await q(`select id from public.exams where slug = $1`, [QA_EXAM]);
    if (!qaExam) throw new Error(`the QA exam ${QA_EXAM} is missing`);
    await assertQaExam(q, qaExam.id); // QA-EXAM-GUARD: fixture cycles only on the QA exam
    const snapshot = async () => one(`select
        (select count(*)::int from public.founding_seats) seats,
        (select md5(coalesce(string_agg(v::text, ',' order by v.id), '')) from public.pro_plan_versions v) plans,
        (select md5(s::text) from public.app_settings s where s.id) settings,
        (select count(*)::int from public.exam_cycles where exam_id = $1) qa_cycles`, [qaExam.id]);
    const before = PRE ? null : await snapshot();

    const lit = (o) => `'${JSON.stringify(o).replace(/'/g, "''")}'`;
    const as = async (role, cl, sql, p) => {
      await c.query(`savepoint s; set local role ${role}; select set_config('request.jwt.claims', ${lit(cl)}, true)`);
      try { const r = (await c.query(sql, p)).rows; await c.query('reset role; release savepoint s'); return { ok: true, rows: r }; }
      catch (e) { await c.query('rollback to savepoint s'); return { ok: false, code: e.code, msg: String(e.message).slice(0, 200) }; }
    };
    const ANON = { role: 'anon' };
    const user = (id) => ({ sub: id, role: 'authenticated', aal: 'aal1', app_metadata: {} });
    const svc = async (call, args = []) => { const r = await as('service_role', { role: 'service_role' }, `select public.${call} r`, args); return r.ok ? r.rows[0].r : { error: r.code, msg: r.msg }; };

    /** a stub account + an 18+ profile, rolled back with the chunk; qa → the QA domain (test mode) */
    const stub = async (tag, qa = false) => {
      const email = `p1-${tag}-${rnd()}@${qa ? 'courage-library.test' : 'example.invalid'}`;
      const { id } = await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), $1, 'authenticated', 'authenticated') returning id::text id`, [email]);
      await q(`insert into public.user_profiles (id, adult_confirmed_at) values ($1, now()) on conflict (id) do update set adult_confirmed_at = now()`, [id]);
      return id;
    };
    const quote = (uid, plan, cycle = null, mode = 'live') => svc(`fn_pro_quote_for($1, $2, $3, $4)`, [uid, plan, cycle, mode]);
    /** an order at the price the student was just shown (the confirm step), with a synthetic gateway id attached */
    const order = async (uid, plan, mode = 'live', cycle = null) => {
      const seen = await quote(uid, plan, cycle, mode);
      const o = await svc(`fn_create_pro_order($1, $2, $3, $4, $5, $6)`, [uid, plan, `k-p1-${rnd()}`, mode, cycle, (seen && seen.amount_paise) || 1]);
      if (!o || !o.success) return { o, gw: null };
      const gw = `order_P1${rnd()}`;
      const a = await svc(`fn_attach_gateway_order($1, $2, $3)`, [o.order_id, uid, gw]);
      return { o, gw, attached: a && a.success === true };
    };
    const pay = (gw, amount, mode = 'live') => svc(`fn_fulfil_pro_order($1, $2, $3, 'INR', 'RECONCILE', $4)`, [gw, `pay_P1${rnd()}`, amount, mode]);
    /** the founding limit so that exactly `left` live seats are open (live seats + open reservations + left) */
    const setFoundingLeft = async (left) => q(`update public.app_settings set founding_limit = (select count(*) from public.founding_seats where gateway_mode = 'live')
        + (select count(distinct o.user_id) from public.payment_orders o where o.order_type = 'PRO_PLAN' and o.founding and o.gateway_mode = 'live'
             and ((o.status = 'CREATED' and o.expires_at > now()) or (o.status = 'PENDING' and o.created_at > now() - interval '2 hours'))
             and not exists (select 1 from public.founding_seats s where s.user_id = o.user_id and s.gateway_mode = 'live')) + $2 where id = $1`, [true, left]);
    const yearly = () => one(`select id, price_paise p, founding_price_paise f from public.pro_plan_versions where plan_code = 'PRO_YEARLY' and active`);
    const pass = () => one(`select id, price_paise p, founding_price_paise f from public.pro_plan_versions where plan_code = 'PRO_EXAM_PASS' and active`);
    /** a fixture cycle on this chunk's ACTIVE copy of the QA exam (status upcoming unless given) */
    let year = 2090;
    let probeExam = null;
    const cycle = async (examEndSql, status = 'upcoming') => {
      await assertQaExam(q, qaExam.id);
      if (!probeExam) throw new Error('no probe exam in this chunk');
      const { id } = await one(`insert into public.exam_cycles (exam_id, cycle_year, status, exam_window_end) values ($1, $2, $3, ${examEndSql}) returning id::text id`, [probeExam, ++year, status]);
      return id;
    };
    // LIVE-ISOLATION-1 (I-4): the shared QA exam row is never written (this gate runs in live-journeys, next to the db
    // shard). Each chunk inserts an ACTIVE copy of it (every unique text column suffixed; SEC-HARDEN-167-LIVE precedent)
    // inside its rolled-back transaction: the slug keeps the qa- prefix, so the sellable check treats it as a QA exam
    const examCols = (await q(`select quote_ident(attname) c from pg_attribute where attrelid = 'public.exams'::regclass and attnum > 0
        and not attisdropped and attgenerated = '' order by attnum`)).map((r) => r.c).join(', ');
    const examUniqText = (await q(`select distinct a.attname c from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
        where i.indrelid = 'public.exams'::regclass and i.indisunique and a.attname <> 'id' and format_type(a.atttypid, a.atttypmod) in ('text', 'character varying')`)).map((r) => r.c);
    const insertProbeExam = async () => {
      const src = (await one(`select to_jsonb(e) j from public.exams e where e.id = $1`, [qaExam.id])).j;
      const tag = rnd().slice(0, 6);
      const copy = { ...src, id: require('crypto').randomUUID(), is_active: true };
      for (const col of new Set(['slug', 'title', ...examUniqText])) if (typeof copy[col] === 'string') copy[col] = `${copy[col]}-p1-${tag}`;
      return (await one(`insert into public.exams (${examCols}) select ${examCols} from jsonb_populate_record(null::public.exams, $1::jsonb) returning id::text id`, [JSON.stringify(copy)])).id;
    };
    const chunk = async (fn) => {
      for (let attempt = 1; ; attempt++) {
        pending = [];
        try {
          if (attempt > 1) { await c.end().catch(() => {}); c = new Client(PG()); c.on('error', () => {}); await c.connect(); }
          else await c.query('discard all');
          await withLiveTransaction(c, async () => {
            if (PRE) await c.query(MIGRATION_SQL);
            await assertQaExam(q, qaExam.id);
            probeExam = await insertProbeExam();
            await fn();
          });
          flush();
          return;
        } catch (e) {
          if (attempt === 1 && isConnectionError(e)) { console.log(`RETRY chunk after a dropped connection (${e.code || 'terminated'})`); continue; }
          throw e;
        }
      }
    };

    // ---------------- A: shape + grants (owner changes A + B)
    await chunk(async () => {
      const plans = await q(`select plan_code, active from public.pro_plan_versions order by plan_code, version`);
      const active = plans.filter((p) => p.active).map((p) => p.plan_code).sort().join(',');
      const oldActive = plans.filter((p) => p.active && ['PRO_3M', 'PRO_6M', 'PRO_12M', 'PRO_12M_FOUNDING'].includes(p.plan_code)).length;
      const [s] = await q(`select
          (select relrowsecurity from pg_class where oid = 'public.founding_seats'::regclass) rls,
          (select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'founding_seats') policies,
          (select string_agg(p.proname, ',' order by p.proname) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
             and p.proname in ('fn_pro_quote', 'fn_founding_status', 'fn_exam_pass_follow_cycle', 'fn_pro_quote_for', 'fn_pro_sellable_cycles', 'fn_pro_exam_pass_end')) new_definer,
          pg_get_function_identity_arguments('public.fn_pro_quote(text, uuid, text)'::regprocedure) quote_args,
          to_regprocedure('public.fn_create_pro_order(uuid, text, text, text)') is null old_order_gone,
          (select coalesce(bool_and(coalesce(p.proconfig, array[]::text[]) = array['search_path=""']::text[]), false) from pg_proc p where p.pronamespace = 'public'::regnamespace
             and p.proname in ('fn_pro_quote', 'fn_founding_status', 'fn_exam_pass_follow_cycle', 'fn_pro_quote_for', 'fn_pro_sellable_cycles', 'fn_pro_exam_pass_end', 'fn_create_pro_order', 'fn_fulfil_pro_order')) sp_empty`);
      chk("A-1 catalogue: exactly PRO_EXAM_PASS, PRO_MONTHLY, PRO_YEARLY active; the 4 old plans inactive (O10)",
        active === 'PRO_EXAM_PASS,PRO_MONTHLY,PRO_YEARLY' && oldActive === 0, JSON.stringify({ active, oldActive }));
      chk('A-2 founding_seats: RLS on, no policy; 2 new DEFINER functions (fn_exam_pass_follow_cycle, fn_pro_quote — owner change B: at most 3); search_path "" on all 8; the 4-argument order signature is gone',
        s.rls === true && s.policies === 0 && s.new_definer === 'fn_exam_pass_follow_cycle,fn_pro_quote' && s.sp_empty === true && s.old_order_gone === true, JSON.stringify(s));
      chk('A-3 fn_pro_quote takes NO user argument (owner change A: auth.uid() only)', s.quote_args === 'p_plan_code text, p_exam_cycle_id uuid, p_gateway_mode text', s.quote_args);
      const other = await stub('a-other');
      const me = await stub('a-me');
      const denied = [];
      for (const [role, cl] of [['anon', ANON], ['authenticated', user(me)]]) {
        for (const sql of [
          `select public.fn_pro_quote_for('${other}', 'PRO_YEARLY', null, 'live')`, // owner change A: the negative test
          `select public.fn_create_pro_order('${me}', 'PRO_YEARLY', 'k-p1-probe-0001', 'live', null, 79900)`,
          `select * from public.fn_pro_sellable_cycles(true)`,
          `select public.fn_pro_exam_pass_end(current_date)`,
          `select public.fn_founding_status()`, // owner 21 Dec: the page reads it on the server
          `select * from public.founding_seats`,
          ...(role === 'anon' ? [`select public.fn_pro_quote('PRO_YEARLY')`] : []), // owner 21 Dec: nothing for anon
        ]) {
          const r = await as(role, cl, sql);
          // the refusal must be the GRANT itself (an INVOKER function also fails on its tables: not proof enough)
          const want = /from public\.founding_seats/.test(sql) ? 'permission denied for table founding_seats' : 'permission denied for function';
          if (r.ok || r.code !== '42501' || !r.msg.includes(want)) denied.push(`${role}: ${sql.slice(0, 60)} → ${r.ok ? 'ALLOWED' : `${r.code} ${r.msg.slice(0, 80)}`}`);
        }
      }
      const [cat] = await q(`select coalesce(string_agg(x.l, ', ' order by x.l), '') leaks from (select r.rolname || ':' || f.sig l
          from (values ('anon'), ('authenticated'), ('public')) r(rolname)
          cross join (values ('public.fn_pro_quote_for(uuid, text, uuid, text)'), ('public.fn_create_pro_order(uuid, text, text, text, uuid, integer)'), ('public.fn_fulfil_pro_order(text, text, integer, text, text, text)'),
                             ('public.fn_pro_sellable_cycles(boolean)'), ('public.fn_pro_exam_pass_end(date)'), ('public.fn_exam_pass_follow_cycle()'), ('public.fn_founding_status()')) f(sig)
          where (r.rolname = 'public' and exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid = f.sig::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE'))
             or (r.rolname <> 'public' and has_function_privilege(r.rolname, f.sig, 'EXECUTE'))
          union all select 'anon / PUBLIC:fn_pro_quote' where has_function_privilege('anon', 'public.fn_pro_quote(text, uuid, text)', 'EXECUTE')) x`);
      chk('A-4 anon + a signed-in student: "permission denied for function" on fn_pro_quote_for for ANOTHER user (change A), the order, the sellable list, the end helper, the founding status, and for anon fn_pro_quote; "for table" on founding_seats; the catalog: no EXECUTE for anon / authenticated / PUBLIC on the 7 service-only functions, none for anon on fn_pro_quote',
        denied.length === 0 && cat.leaks === '', [...denied, cat.leaks].filter(Boolean).join(' | '));
      const aq = await as('authenticated', user(me), `select public.fn_pro_quote('PRO_YEARLY') q`);
      const fst = await svc(`fn_founding_status()`);
      chk('A-5 a signed-in student calls fn_pro_quote (their own price); the server (service role) reads fn_founding_status (counts only: limit, taken, open)',
        aq.ok && aq.rows[0].q.success === true && aq.rows[0].q.amount_paise > 0 && Object.keys(fst).sort().join(',') === 'limit,open,taken', JSON.stringify({ aq, fst }));
    });

    // ---------------- B: the student's own quote; refusals
    await chunk(async () => {
      await setFoundingLeft(5);
      const y = await yearly();
      const holder = await stub('b-holder');
      const { o, gw } = await order(holder, 'PRO_YEARLY');
      const f = await pay(gw, o.amount_paise);
      const stranger = await stub('b-stranger');
      await setFoundingLeft(0); // founding closed for anyone without a seat
      const mine = await as('authenticated', user(holder), `select public.fn_pro_quote('PRO_YEARLY') r`);
      const theirs = await as('authenticated', user(stranger), `select public.fn_pro_quote('PRO_YEARLY') r`);
      chk('B-1 fn_pro_quote prices the CALLER only: the seat holder gets the founding price, another student (same call) the list price',
        f.success && mine.ok && mine.rows[0].r.price_reason === 'FOUNDING' && mine.rows[0].r.amount_paise === y.f
          && theirs.ok && theirs.rows[0].r.price_reason === 'LIST' && theirs.rows[0].r.amount_paise === y.p, JSON.stringify({ f, mine, theirs }));
      const tm = await as('authenticated', user(stranger), `select public.fn_pro_quote('PRO_YEARLY', null, 'test') r`);
      chk('B-2 a non-QA student asking for test-mode prices → TEST_MODE_QA_ONLY', tm.ok && tm.rows[0].r.code === 'TEST_MODE_QA_ONLY', JSON.stringify(tm));
      const mq = await quote(stranger, 'PRO_MONTHLY');
      const mo = await svc(`fn_create_pro_order($1, 'PRO_MONTHLY', 'k-p1-monthly-01', 'live', null, 14900)`, [stranger]);
      const old = await svc(`fn_create_pro_order($1, 'PRO_3M', 'k-p1-retired-01', 'live', null, 29900)`, [stranger]);
      chk('B-3 Monthly is shown (quote: 19900 / founding 14900) but not sold (PLAN_NOT_ON_SALE, Q1); retired PRO_3M → PLAN_NOT_FOUND (O10)',
        mq.success && mq.sellable === false && mq.code === 'PLAN_NOT_ON_SALE' && mq.list_price_paise === 19900 && mq.founding_price_paise === 14900
          && mo.code === 'PLAN_NOT_ON_SALE' && old.code === 'PLAN_NOT_FOUND', JSON.stringify({ mq, mo, old }));
    });

    // ---------------- C: founding race, reservations, late payment, test seats
    await chunk(async () => {
      const y = await yearly();
      await setFoundingLeft(1);
      const b = new Client(PG()); b.on('error', () => {}); await b.connect();
      const nowait = async () => {
        await safeBegin(b);
        try { await b.query(`select 1 from public.founding_offer where id = $1 for update nowait`, [true]); return 'free'; }
        catch (e) { return e.code; }
        finally { await b.query('rollback').catch(() => {}); }
      };
      let lockBefore, lockAfter;
      try {
        lockBefore = await nowait();
        const u1 = await stub('c-u1');
        var A = await order(u1, 'PRO_YEARLY');
        lockAfter = await nowait();
        var U1 = u1;
      } finally { await b.end().catch(() => {}); }
      chk('C-1 race-safe: an order that could take a NEW seat holds the founding lock until it commits (a 2nd session: free before, NOWAIT 55P03 after)',
        lockBefore === 'free' && lockAfter === '55P03' && A.o.success && A.o.price_reason === 'FOUNDING' && A.o.amount_paise === y.f, JSON.stringify({ lockBefore, lockAfter, o: A.o }));
      const u2 = await stub('c-u2');
      const o2 = await svc(`fn_create_pro_order($1, 'PRO_YEARLY', 'k-p1-c-u2-0001', 'live', null, $2)`, [u2, y.p]);
      const st = await svc(`fn_founding_status()`);
      chk('C-2 the open order RESERVES the last seat: the next buyer pays LIST; the bar says closed', o2.success && o2.price_reason === 'LIST' && o2.amount_paise === y.p && st.open === false, JSON.stringify({ o2, st }));
      const u3 = await stub('c-u3');
      // the attached order is PENDING; as an unpaid CREATED order past its 30 minutes it reserves nothing
      await q(`update public.payment_orders set status = 'CREATED', expires_at = now() - interval '1 minute' where id = $1`, [A.o.order_id]);
      const q3a = await quote(u3, 'PRO_YEARLY');
      await q(`update public.payment_orders set status = 'PENDING', expires_at = now() + interval '20 minutes', created_at = now() - interval '1 hour' where id = $1`, [A.o.order_id]);
      const q3b = await quote(u3, 'PRO_YEARLY');
      await q(`update public.payment_orders set created_at = now() - interval '3 hours' where id = $1`, [A.o.order_id]);
      const q3c = await quote(u3, 'PRO_YEARLY');
      chk('C-3 an expired CREATED order frees the seat; a PENDING one keeps it for 2 h (the reconcile give-up), then frees it',
        q3a.price_reason === 'FOUNDING' && q3b.price_reason === 'LIST' && q3c.price_reason === 'FOUNDING', JSON.stringify({ q3a: q3a.price_reason, q3b: q3b.price_reason, q3c: q3c.price_reason }));
      // meanwhile the last seat went to others (limit = live seats taken): U1's late payment (PENDING > 2 h) still lands
      await q(`update public.app_settings set founding_limit = (select count(*) from public.founding_seats where gateway_mode = 'live') where id = $1`, [true]);
      const late = await pay(A.gw, y.f);
      const [seat] = await q(`select over_limit, plan_code from public.founding_seats where user_id = $1`, [U1]);
      const [audit] = await q(`select count(*)::int n from public.admin_audit_logs where action_type = 'FOUNDING_OVER_LIMIT' and target_id = $1`, [A.o.order_id]);
      const [sold] = await q(`select f.sold, (select count(*)::int from public.founding_seats where gateway_mode = 'live') seats from public.founding_offer f`);
      chk('C-4 a late payment after the reservation was released is HONOURED: Pro granted at the founding price, seat over_limit + ONE FOUNDING_OVER_LIMIT audit row; sold = live seats',
        late.success && late.founding === true && seat && seat.over_limit === true && audit.n === 1 && sold.sold === sold.seats, JSON.stringify({ late, seat, audit, sold }));
      const st2 = await svc(`fn_founding_status()`);
      await setFoundingLeft(3);
      const tq = await stub('c-test', true);
      const T = await order(tq, 'PRO_YEARLY', 'test');
      const tf = await pay(T.gw, T.o.amount_paise, 'test');
      const st3 = await svc(`fn_founding_status()`);
      const [sold2] = await q(`select sold from public.founding_offer`);
      const [tseat] = await q(`select gateway_mode from public.founding_seats where user_id = $1`, [tq]);
      chk('C-5 a test-mode founding seat is stored as test and never counts: the bar\'s taken and sold are unchanged',
        T.o.success && T.o.price_reason === 'FOUNDING' && tf.success && tseat && tseat.gateway_mode === 'test' && st3.taken === st2.taken && sold2.sold === sold.sold, JSON.stringify({ T: T.o, tf, st2, st3, sold, sold2, tseat }));
    });

    // ---------------- D: one seat per person + the 30-day lapse
    await chunk(async () => {
      const y = await yearly();
      await setFoundingLeft(5);
      const u = await stub('d-u');
      const A = await order(u, 'PRO_YEARLY');
      const fa = await pay(A.gw, A.o.amount_paise);
      const B = await order(u, 'PRO_YEARLY');
      const fb = await pay(B.gw, B.o.amount_paise);
      const [seats] = await q(`select count(*)::int n from public.founding_seats where user_id = $1`, [u]);
      chk('D-1 a founding renewal keeps the founding price and takes NO second seat (one per person, O4)',
        A.o.price_reason === 'FOUNDING' && fa.success && B.o.price_reason === 'FOUNDING' && B.o.amount_paise === y.f && fb.success && seats.n === 1, JSON.stringify({ a: A.o, fa, b: B.o, fb, seats }));
      await setFoundingLeft(0); // nobody new can get the price: only the seat keeps it
      await q(`update public.user_entitlements set starts_at = now() - interval '800 days', expires_at = now() - interval '29 days' where user_id = $1`, [u]);
      const q29 = await quote(u, 'PRO_YEARLY');
      await q(`update public.user_entitlements set expires_at = now() - interval '31 days' where user_id = $1`, [u]);
      const q31 = await quote(u, 'PRO_YEARLY');
      const C = await order(u, 'PRO_YEARLY');
      const fc = await pay(C.gw, C.o.amount_paise);
      const [seats2] = await q(`select count(*)::int n from public.founding_seats where user_id = $1`, [u]);
      chk('D-2 the founding price lapses 30 days after the founding Pro ends (29 d: FOUNDING, 31 d: LIST); a lapsed holder pays LIST and takes no new seat',
        q29.price_reason === 'FOUNDING' && q31.price_reason === 'LIST' && C.o.price_reason === 'LIST' && C.o.amount_paise === y.p && fc.success && fc.founding === false && seats2.n === 1,
        JSON.stringify({ q29: q29.price_reason, q31: q31.price_reason, c: C.o, fc, seats2 }));
      const v = await stub('d-v');
      await setFoundingLeft(5);
      const V = await order(v, 'PRO_YEARLY');
      const fv = await pay(V.gw, V.o.amount_paise);
      await setFoundingLeft(0);
      await q(`update public.user_entitlements set is_active = false, revoked_at = now() where user_id = $1`, [v]);
      const qv = await quote(v, 'PRO_YEARLY');
      chk('D-3 a revoked (refunded) founding Pro loses the founding price; the seat stays counted (Q4)', fv.success && qv.price_reason === 'LIST'
        && (await one(`select count(*)::int n from public.founding_seats where user_id = $1`, [v])).n === 1, JSON.stringify({ fv, qv: qv.price_reason }));
    });

    // ---------------- E: Yearly lock (O3)
    await chunk(async () => {
      const y = await yearly();
      await setFoundingLeft(0);
      const u = await stub('e-u');
      const A = await order(u, 'PRO_YEARLY');
      const fa = await pay(A.gw, A.o.amount_paise);
      // a price rise: Yearly v2 at list + 100 (rolled back)
      await q(`update public.pro_plan_versions set active = false where id = $1`, [y.id]);
      await q(`insert into public.pro_plan_versions (plan_code, version, duration_months, price_paise, founding_price_paise, billing, end_rule, label, display_order)
               select 'PRO_YEARLY', max(version) + 1, 12, $1, $2, 'ONE_TIME', 'MONTHS', 'Pro Yearly', 3 from public.pro_plan_versions where plan_code = 'PRO_YEARLY'`, [y.p + 10000, y.f]);
      const kept = await quote(u, 'PRO_YEARLY');
      const fresh = await quote(await stub('e-new'), 'PRO_YEARLY');
      await q(`update public.user_entitlements set expires_at = now() - interval '29 days', starts_at = now() - interval '400 days' where user_id = $1`, [u]);
      const k29 = await quote(u, 'PRO_YEARLY');
      await q(`update public.user_entitlements set expires_at = now() - interval '31 days' where user_id = $1`, [u]);
      const k31 = await quote(u, 'PRO_YEARLY');
      chk('E-1 after a price rise the earlier Yearly price is KEPT (LOCKED, also 29 days after its end); after 31 days and for a new buyer: the new list price',
        A.o.price_reason === 'LIST' && fa.success && kept.price_reason === 'LOCKED' && kept.amount_paise === y.p && fresh.price_reason === 'LIST' && fresh.amount_paise === y.p + 10000
          && k29.price_reason === 'LOCKED' && k31.price_reason === 'LIST' && k31.amount_paise === y.p + 10000, JSON.stringify({ a: A.o, kept, fresh: fresh.amount_paise, k29: k29.price_reason, k31: k31.price_reason }));
      await q(`update public.user_entitlements set expires_at = now() - interval '29 days' where user_id = $1`, [u]);
      await setFoundingLeft(5);
      const cheapest = await quote(u, 'PRO_YEARLY');
      chk('E-2 the cheapest wins: an open founding price (lower) beats the locked price', cheapest.price_reason === 'FOUNDING' && cheapest.amount_paise === y.f, JSON.stringify(cheapest));
    });

    // ---------------- F: Exam Pass (O2 / Q3) + the date trigger
    await chunk(async () => {
      const p = await pass();
      await q(`update public.app_settings set founding_limit = $2 where id = $1`, [true, 0]); // no founding price here: live and test pools closed
      const today = `((now() at time zone 'Asia/Kolkata')::date)`;
      const c30 = await cycle(`${today} + 30`);
      const c300 = await cycle(`${today} + 300`);
      const cNull = await cycle('null');
      const cPast = await cycle(`${today} - 1`);
      const cDone = await cycle(`${today} + 30`, 'completed');
      const [{ e30, cap }] = await q(`select public.fn_pro_exam_pass_end(${today} + 30) e30, now() + interval '6 months' cap`);
      const t = await stub('f-t', true);
      const noExam = await quote(t, 'PRO_EXAM_PASS', null, 'test');
      const q30 = await quote(t, 'PRO_EXAM_PASS', c30, 'test');
      const q300 = await quote(t, 'PRO_EXAM_PASS', c300, 'test');
      const qNull = await quote(t, 'PRO_EXAM_PASS', cNull, 'test');
      const qPast = await quote(t, 'PRO_EXAM_PASS', cPast, 'test');
      const qDone = await quote(t, 'PRO_EXAM_PASS', cDone, 'test');
      const qLive = await quote(await stub('f-live'), 'PRO_EXAM_PASS', c30, 'live');
      const [{ ist }] = await q(`select to_char($1::timestamptz at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS') ist`, [q30.ends_at]);
      const [{ want }] = await q(`select to_char(((now() at time zone 'Asia/Kolkata')::date + 37), 'YYYY-MM-DD') || ' 23:59:59' want`);
      chk('F-1 sellable cycles: exam required; ended / completed cycles and (in live mode) the QA exam are refused',
        noExam.code === 'EXAM_REQUIRED' && qPast.code === 'EXAM_NOT_SELLABLE' && qDone.code === 'EXAM_NOT_SELLABLE' && qLive.code === 'EXAM_NOT_SELLABLE' && q30.sellable === true,
        JSON.stringify({ noExam: noExam.code, qPast: qPast.code, qDone: qDone.code, qLive: qLive.code, q30: q30.code }));
      chk('F-2 the pass ends at exam + 7 days, 23:59:59 IST; a far date and no date end at purchase + 6 months (O2)',
        new Date(q30.ends_at).getTime() === new Date(e30).getTime() && ist === want && new Date(q300.ends_at).getTime() === new Date(cap).getTime() && new Date(qNull.ends_at).getTime() === new Date(cap).getTime(),
        JSON.stringify({ q30: q30.ends_at, e30, ist, want, q300: q300.ends_at, qNull: qNull.ends_at, cap }));
      const covered = await stub('f-covered', true);
      await q(`insert into public.user_entitlements (user_id, entitlement_type, starts_at, expires_at, is_active, source) values ($1, 'PROMOTIONAL_PASS', now(), now() + interval '60 days', true, 'PROMO')`, [covered]);
      const qc = await quote(covered, 'PRO_EXAM_PASS', c30, 'test');
      const before10 = await stub('f-before', true);
      await q(`insert into public.user_entitlements (user_id, entitlement_type, starts_at, expires_at, is_active, source) values ($1, 'PROMOTIONAL_PASS', now(), now() + interval '10 days', true, 'PROMO')`, [before10]);
      const qb = await quote(before10, 'PRO_EXAM_PASS', c30, 'test');
      const [{ in10 }] = await q(`select now() + interval '10 days' in10`);
      chk('F-3 Q3: an active Pro past the pass end → ALREADY_COVERED; one ending before it → the pass starts at that end, same end',
        qc.code === 'ALREADY_COVERED' && qb.sellable === true && new Date(qb.starts_at).getTime() === new Date(in10).getTime() && qb.ends_at === q30.ends_at, JSON.stringify({ qc: qc.code, qb }));
      // buy the pass, then a Yearly stacked after it
      const P = await order(t, 'PRO_EXAM_PASS', 'test', c30);
      const fp = await pay(P.gw, P.o.amount_paise, 'test');
      const [ent] = await q(`select id, expires_at, end_rule, end_cap, exam_cycle_id::text cyc from public.user_entitlements where order_id = $1`, [P.o.order_id]);
      const Y = await order(t, 'PRO_YEARLY', 'test');
      const fy = await pay(Y.gw, Y.o.amount_paise, 'test');
      const [yEnt0] = await q(`select id, starts_at, expires_at from public.user_entitlements where order_id = $1`, [Y.o.order_id]);
      chk('F-4 the fulfil stores the Exam Pass (end_rule EXAM_DATE, end_cap = purchase + 6 months, the cycle, the quoted end); a Yearly stacks after it',
        P.o.success && P.o.amount_paise === p.p && fp.success && ent.end_rule === 'EXAM_DATE' && ent.cyc === c30 && new Date(ent.end_cap).getTime() === new Date(cap).getTime()
          && new Date(ent.expires_at).getTime() === new Date(e30).getTime() && fy.success && new Date(yEnt0.starts_at).getTime() === new Date(ent.expires_at).getTime(),
        JSON.stringify({ o: P.o, fp, ent, fy, yEnt0 }));
      // the exam moves 20 days later → +20 days, the stacked Yearly moves too, one audit row
      await assertQaExam(q, qaExam.id);
      await q(`update public.exam_cycles set exam_window_end = exam_window_end + 20 where id = $1`, [c30]);
      const [e1] = await q(`select expires_at from public.user_entitlements where id = $1`, [ent.id]);
      const [y1] = await q(`select starts_at, expires_at from public.user_entitlements where id = $1`, [yEnt0.id]);
      const [a1] = await q(`select count(*)::int n, max((new_value->>'moved_periods')::int) moved from public.admin_audit_logs where action_type = 'PRO_EXAM_PASS_EXTENDED' and target_id = $1`, [ent.id]);
      const d20 = 20 * 86400e3;
      chk('F-5 the exam moves LATER → the pass extends by the same days, the stacked Yearly moves with it, one PRO_EXAM_PASS_EXTENDED row',
        new Date(e1.expires_at) - new Date(ent.expires_at) === d20 && new Date(y1.starts_at) - new Date(yEnt0.starts_at) === d20 && new Date(y1.expires_at) - new Date(yEnt0.expires_at) === d20 && a1.n === 1 && a1.moved === 1,
        JSON.stringify({ ent, e1, yEnt0, y1, a1 }));
      await q(`update public.exam_cycles set exam_window_end = exam_window_end - 10 where id = $1`, [c30]);
      const [e2] = await q(`select expires_at from public.user_entitlements where id = $1`, [ent.id]);
      await q(`update public.exam_cycles set exam_window_end = exam_window_end + 400 where id = $1`, [c30]);
      const [e3] = await q(`select expires_at from public.user_entitlements where id = $1`, [ent.id]);
      chk('F-6 an EARLIER date never shortens the pass; a date past the cap extends only to the cap (purchase + 6 months)',
        new Date(e2.expires_at).getTime() === new Date(e1.expires_at).getTime() && new Date(e3.expires_at).getTime() === new Date(ent.end_cap).getTime(), JSON.stringify({ e1, e2, e3, cap: ent.end_cap }));
      // paid, but Pro now already reaches the pass end → nothing to grant, a refund row
      const n = await stub('f-nothing', true);
      const N = await order(n, 'PRO_EXAM_PASS', 'test', c300);
      await q(`insert into public.user_entitlements (user_id, entitlement_type, starts_at, expires_at, is_active, source) values ($1, 'PROMOTIONAL_PASS', now(), now() + interval '300 days', true, 'PROMO')`, [n]);
      const fn1 = await pay(N.gw, N.o.amount_paise, 'test');
      const fn2 = await pay(N.gw, N.o.amount_paise, 'test');
      const [st] = await q(`select status from public.payment_orders where id = $1`, [N.o.order_id]);
      const [rf] = await q(`select count(*)::int n from public.admin_audit_logs where action_type = 'PRO_PAYMENT_TO_REFUND' and target_id = $1`, [N.o.order_id]);
      const [ne] = await q(`select count(*)::int n from public.user_entitlements where order_id = $1`, [N.o.order_id]);
      chk('F-7 an Exam Pass paid when nothing is left to grant → NOTHING_TO_GRANT, order CANCELLED, no entitlement, a refund audit row per payment',
        N.o.success && fn1.code === 'NOTHING_TO_GRANT' && fn2.code === 'ORDER_NOT_PAYABLE' && st.status === 'CANCELLED' && ne.n === 0 && rf.n === 2, JSON.stringify({ fn1, fn2, st, rf, ne }));
    });

    // ---------------- G: owner 21 Dec — charge only the confirmed amount (PRICE_CHANGED)
    await chunk(async () => {
      const y = await yearly();
      const orders = async (uid) => (await one(`select count(*)::int n from public.payment_orders where user_id = $1`, [uid])).n;
      await setFoundingLeft(1);
      const u = await stub('g-u');
      const seen = await quote(u, 'PRO_YEARLY'); // the confirm step: the last founding seat is still free
      const other = await order(await stub('g-other'), 'PRO_YEARLY'); // meanwhile another buyer reserves it
      const r1 = await svc(`fn_create_pro_order($1, 'PRO_YEARLY', 'k-p1-g-u-00001', 'live', null, $2)`, [u, seen.amount_paise]);
      const n1 = await orders(u);
      chk('G-1 the founding price the student confirmed is gone when they pay → PRICE_CHANGED with the new (list) price and the confirmed one; NO order written',
        seen.price_reason === 'FOUNDING' && seen.amount_paise === y.f && other.o.success && other.o.price_reason === 'FOUNDING'
          && r1.success === false && r1.code === 'PRICE_CHANGED' && r1.amount_paise === y.p && r1.confirmed_amount_paise === y.f && r1.price_reason === 'LIST' && n1 === 0,
        JSON.stringify({ seen, other: other.o, r1, n1 }));
      const r2 = await svc(`fn_create_pro_order($1, 'PRO_YEARLY', 'k-p1-g-u-00002', 'live', null, $2)`, [u, r1.amount_paise]);
      chk('G-2 a fresh confirm at the new price → the order at exactly that price (LIST)', r2.success && r2.amount_paise === y.p && r2.price_reason === 'LIST' && (await orders(u)) === 1, JSON.stringify(r2));
      const v = await stub('g-v');
      const vq = await quote(v, 'PRO_YEARLY');
      const lower = await svc(`fn_create_pro_order($1, 'PRO_YEARLY', 'k-p1-g-v-00001', 'live', null, $2)`, [v, vq.amount_paise - 100]);
      const higher = await svc(`fn_create_pro_order($1, 'PRO_YEARLY', 'k-p1-g-v-00002', 'live', null, $2)`, [v, vq.amount_paise + 100]);
      const none = await svc(`fn_create_pro_order($1, 'PRO_YEARLY', 'k-p1-g-v-00003', 'live', null)`, [v]);
      const zero = await svc(`fn_create_pro_order($1, 'PRO_YEARLY', 'k-p1-g-v-00004', 'live', null, 0)`, [v]);
      chk('G-3 never another amount than confirmed: below or above the quote → PRICE_CHANGED; no confirmed amount / 0 → INVALID_INPUT; no order written',
        lower.code === 'PRICE_CHANGED' && higher.code === 'PRICE_CHANGED' && none.code === 'INVALID_INPUT' && zero.code === 'INVALID_INPUT' && (await orders(v)) === 0,
        JSON.stringify({ lower, higher, none, zero }));
      const a = await svc(`fn_create_pro_order($1, 'PRO_YEARLY', 'k-p1-g-v-replay', 'live', null, $2)`, [v, vq.amount_paise]);
      const same = await svc(`fn_create_pro_order($1, 'PRO_YEARLY', 'k-p1-g-v-replay', 'live', null, $2)`, [v, vq.amount_paise]);
      const other2 = await svc(`fn_create_pro_order($1, 'PRO_YEARLY', 'k-p1-g-v-replay', 'live', null, $2)`, [v, vq.amount_paise - 100]);
      const [amt] = await q(`select amount_paise from public.payment_orders where id = $1`, [a.order_id]);
      chk('G-4 a replay (double click) returns the same order only for the same confirmed amount; another amount on that key → IDEMPOTENCY_KEY_USED, the order unchanged',
        a.success && same.success && same.existing === true && same.order_id === a.order_id && other2.code === 'IDEMPOTENCY_KEY_USED' && amt.amount_paise === vq.amount_paise && (await orders(v)) === 1,
        JSON.stringify({ a, same, other2, amt }));
    });

    if (!PRE) {
      const after = await snapshot();
      chk('Z-1 nothing persisted (founding seats, plan versions, settings, the QA exam\'s cycles)', JSON.stringify(after) === JSON.stringify(before), JSON.stringify({ before, after }));
      flush();
    }
  } catch (e) {
    flush();
    ok = false;
    console.log(`FAIL PAY1-P1-LIVE crashed: ${String(e && e.message ? e.message : e).slice(0, 400)}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(ok ? 'PAY1-P1-LIVE: ALL PASS' : 'PAY1-P1-LIVE: FAIL');
  process.exit(ok ? 0 : 1);
})();
