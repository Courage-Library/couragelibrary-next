#!/usr/bin/env node
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
/**
 * ONBOARD-FIX-1 Part B (migrations 187 + 188) — AS THE REAL ROLES, every write inside a rolled-back transaction
 * (withLiveTransaction → safeBegin). Stub accounts (@example.invalid, created inside the transaction) — nothing is
 * persisted, no real account is touched, no real request is read.
 *   --pre           187 + 188 are NOT applied: each block first runs both migrations inside its own transaction
 *   (none)          after apply: refuses unless both are APPLIED
 *   --local=<port>  a throwaway LOCAL PostgreSQL (docs/database/LOCAL_PG_TEST.md); 127.0.0.1 only
 *   B-1 187 shape: phone / qualification / daily_minutes CHECKs; fn_save_study_plan one overload, DEFINER,
 *       search_path "", authenticated only; the columns authenticated may UPDATE on user_profiles are unchanged
 *   B-2 phone: own +91 number saved and cleared; +92…, a 5-start, too short / long, no +91, spaces → 23514; another
 *       student's row untouched (RLS, 0 rows); anon has no SELECT on phone; ANOTHER student cannot read it (0 rows)
 *   B-3 PHONE-NO-READERS (GATE-SEARCH-WIDE): no function body (any schema except auth / storage / extensions /
 *       pg_catalog / information_schema), view, materialized view or policy mentions the phone column
 *   B-4 study time: fn_save_study_plan 5 / 605 / 12 / 0 → daily_minutes refused, nothing written; 10 / 45 / 600 saved;
 *       the table refuses 605 / 12 / 7 (23514) and takes 45; NULL keeps the saved value
 *   B-5 qualification: 'postgraduate' saved (own-row update AND the onboarding setup's fn_save_onboarding); 'phd' → 23514 /
 *       INVALID_INPUT; fn_save_onboarding keeps its signature, DEFINER, search_path "", authenticated only
 *   B-6 188 shape: the one-argument request function is gone; (boolean, jsonb) DEFINER, search_path "", authenticated
 *       only; erase service_role only; account_deletion_survey: RLS on, no policies, NO privilege for anon /
 *       authenticated / service_role (each SELECT / INSERT → 42501), no user / time / free-text column
 *   B-7 request: no fresh sign-in → REAUTH_REQUIRED, no survey row; a fresh sign-in → PENDING, erase in 15 days; the
 *       survey row keeps only valid codes (bad value / unknown key / number dropped), answered_month = 1st of this month
 *       (India), no row references the account; ALREADY_PENDING writes no second row; all-invalid / NULL survey → no
 *       row; restore still needs the explicit call (fn_restore_account → RESTORED)
 *   B-8 retention: fn_erase_next_account deletes answers of the same month one year ago and keeps the month after
 *   B-9 (--pre / --local ONLY: rollback DDL; LIVE-GATE-NO-DDL, CI-HYGIENE-1 item 6) rollbacks (188 then 187) run cleanly: the one-argument request is back (7 days), the survey table is gone, the
 *       old CHECKs are back, fn_save_onboarding refuses 'postgraduate' again; then everything is rolled back
 * CI-HYGIENE-1 (owner, 2026-12-27): B-1..B-8 run in the CI live job (shard dbfree, after apply: no DDL, stub accounts in
 * rolled-back blocks); B-9 runs the two rollback files (DROP / ALTER on user_profiles) and therefore only with --pre or
 * --local — locally, never in CI and never in a plain post-apply run on production (it prints SKIP B-9 there).
 * Run: node scripts/live/test_onboard_fix1_b.cjs --local=54335 --pre | --pre | (none)
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const FILES = ['20261226000187_onboard_fix_1_profile.sql', '20261226000188_onboard_fix_1_deletion.sql'];
const SQL = FILES.map((f) => fs.readFileSync(path.join(ROOT, 'supabase/migrations', f), 'utf8'));
const RB = ['188', '187'].map((n) => fs.readFileSync(path.join(ROOT, `docs/database/rollback/${n}_rollback.sql`), 'utf8'));
/** F8 (096) + 183 — 187 adds no grant */
const WRITABLE = ['avatar_choice', 'avatar_url', 'full_name', 'home_state', 'language_preference', 'phone', 'qualification', 'updated_at'];

let ok = true;
const chk = (n, cond, info) => {
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${n}${cond ? '' : ' — ' + String(info ?? '').slice(0, 900)}`);
};

function client() {
  if (!LOCAL) return pgClient();
  if (!/^\d{4,5}$/.test(LOCAL)) throw new Error('--local=<port>');
  const c = new Client({ host: '127.0.0.1', port: Number(LOCAL), user: 'postgres', database: 'postgres' });
  c.on('error', () => {});
  return c;
}

(async () => {
  const c = client();
  await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  const one = async (s, p) => (await q(s, p))[0];
  const run = async (s, p, role = null, claims = null) => {
    await c.query('SAVEPOINT t');
    try {
      if (role) await c.query(`SET LOCAL ROLE ${role}`);
      if (claims) await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
      const res = await c.query(s, p);
      if (role) await c.query('RESET ROLE');
      await c.query('RELEASE SAVEPOINT t');
      return { ok: true, rows: res.rows, n: res.rowCount };
    } catch (e) {
      await c.query('ROLLBACK TO SAVEPOINT t');
      return { ok: false, code: e.code || 'ERR', msg: String(e.message || 'ERR') };
    }
  };
  const now = () => Math.floor(Date.now() / 1000);
  const fresh = (ago = 30) => [{ method: 'password', timestamp: now() - ago }];
  const claims = (uid, amr = []) => ({ sub: uid, role: 'authenticated', aal: 'aal1', amr, app_metadata: {} });
  const asU = (uid, s, p, amr = []) => run(s, p, 'authenticated', claims(uid, amr));
  const svc = (s, p) => run(s, p, 'service_role', { role: 'service_role' });
  const anon = (s, p) => run(s, p, 'anon', { role: 'anon' });
  const res = (r) => (r.ok ? r.rows[0]?.r : { error: r.code });
  const block = (fn) => withLiveTransaction(c, async () => {
    if (PRE) for (const s of SQL) await c.query(s);
    await fn();
  });
  const stub = async (tag) => {
    const id = (await one(`insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data)
      values (gen_random_uuid(), 'ofix1b-' || $1 || '-' || substr(md5(random()::text), 1, 8) || chr(64) || 'example.invalid', 'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb)
      returning id::text id`, [tag])).id;
    await q(`insert into public.user_profiles (id) values ($1) on conflict (id) do nothing`, [id]);
    return id;
  };
  const survey = () => one(`select count(*)::int n from public.account_deletion_survey`);

  try {
    const led = await q(`select filename from public.schema_migration_ledger where filename = any($1) and status = 'APPLIED'`, [FILES]);
    if (PRE && led.length > 0) throw new Error(`--pre refused: ${led.map((x) => x.filename).join(', ')} already APPLIED`);
    if (!PRE && led.length !== FILES.length) throw new Error('187 + 188 are not both applied (use --pre for the pre-apply smoke)');

    // ---------------- B-1 187 shape
    await block(async () => {
      const cons = await q(`select conname n, pg_get_constraintdef(oid) d from pg_constraint
        where conname in ('user_profiles_phone_check', 'user_profiles_qualification_check', 'user_onboarding_daily_minutes_check') order by 1`);
      const d = Object.fromEntries(cons.map((x) => [x.n, x.d]));
      chk('B-1 CHECKs: phone +91[6-9]…, qualification incl. postgraduate, minutes 10–600 step 5',
        /\\\+91\[6-9\]\[0-9\]\{9\}/.test(d.user_profiles_phone_check || '') && /postgraduate/.test(d.user_profiles_qualification_check || '')
        && /10/.test(d.user_onboarding_daily_minutes_check || '') && /600/.test(d.user_onboarding_daily_minutes_check || '') && /% 5/.test(d.user_onboarding_daily_minutes_check || ''), JSON.stringify(d));
      const fns = await q(`select p.prosecdef d, p.proconfig cfg, pg_get_function_identity_arguments(p.oid) a,
          has_function_privilege('anon', p.oid, 'EXECUTE') an, has_function_privilege('authenticated', p.oid, 'EXECUTE') au,
          has_function_privilege('service_role', p.oid, 'EXECUTE') sv
        from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'fn_save_study_plan'`);
      chk('B-1 fn_save_study_plan: one overload, DEFINER, search_path "", authenticated only',
        fns.length === 1 && fns[0].d && JSON.stringify(fns[0].cfg) === '["search_path=\\"\\""]' && fns[0].a === 'p_daily_minutes integer, p_own_exam_dates jsonb' && fns[0].au && !fns[0].an && !fns[0].sv, JSON.stringify(fns));
      const cols = await q(`select a.attname n from pg_attribute a where a.attrelid = 'public.user_profiles'::regclass and a.attnum > 0 and not a.attisdropped
          and has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE') order by a.attname`);
      chk('B-1 user_profiles: the columns authenticated may UPDATE are unchanged', JSON.stringify(cols.map((x) => x.n)) === JSON.stringify(WRITABLE), JSON.stringify(cols));
    });

    // ---------------- B-2 phone
    // fake numbers built at run time (NO-PERSONAL-DATA: no phone-shaped literal in the repo)
    const N = (s) => s.split('_').join('');
    await block(async () => {
      const me = await stub('b2a');
      const other = await stub('b2b');
      await q(`update public.user_profiles set phone = $2 where id = $1`, [other, N('+91_98111_22233')]);
      const set = (v) => asU(me, `update public.user_profiles set phone = $2 where id = $1`, [me, v]);
      const good = await set(N('+91_98765_43210'));
      const saved = (await one(`select phone from public.user_profiles where id = $1`, [me])).phone;
      const bads = [];
      for (const v of [N('+92_98765_43210'), N('+91_58765_43210'), N('+91_98765_4321'), N('+91_98765_43210_1'), N('98765_43210'), N('+91 98765_43210'), N('+91-98765_43210'), '']) bads.push([v.length, await set(v)]);
      const cleared = await set(null);
      chk('B-2 own +91 number saved and cleared; +92 / 5-start / short / long / no +91 / space / dash / empty → 23514',
        good.ok && good.n === 1 && saved === N('+91_98765_43210') && bads.every(([, r]) => !r.ok && r.code === '23514') && cleared.ok, JSON.stringify({ good, bads }));
      const touch = await asU(me, `update public.user_profiles set phone = $2 where id = $1`, [other, N('+91_90000_00000')]);
      const read = await asU(me, `select phone from public.user_profiles where id = $1`, [other]);
      const after = (await one(`select phone from public.user_profiles where id = $1`, [other])).phone;
      chk('B-2 another student\'s phone: not changed (0 rows) and not readable (0 rows)', touch.ok && touch.n === 0 && read.ok && read.rows.length === 0 && after === N('+91_98111_22233'), JSON.stringify({ touch, read: read.rows?.length }));
      const an = await one(`select has_column_privilege('anon', 'public.user_profiles', 'phone', 'SELECT') s`);
      chk('B-2 anon has no SELECT on user_profiles.phone', !an.s, JSON.stringify(an));
    });

    // ---------------- B-3 PHONE-NO-READERS (all function bodies, views, policies)
    await block(async () => {
      const skip = `('auth', 'storage', 'extensions', 'pg_catalog', 'information_schema', 'graphql', 'graphql_public', 'realtime', 'vault', 'pgsodium', 'net', 'supabase_functions', 'cron', 'pgbouncer')`;
      const fnHits = await q(`select n.nspname || '.' || p.proname f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname not in ${skip} and p.prokind in ('f', 'p')
          and regexp_replace(p.prosrc, '--[^\\n]*', '', 'g') ~* '\\mphone\\M(?!-like)'`);
      const viewHits = await q(`select schemaname || '.' || viewname v from pg_views where schemaname not in ${skip} and definition ~* '\\mphone\\M'
        union all select schemaname || '.' || matviewname from pg_matviews where schemaname not in ${skip} and definition ~* '\\mphone\\M'`);
      const polHits = await q(`select polname p from pg_policy where coalesce(pg_get_expr(polqual, polrelid), '') ~* '\\mphone\\M' or coalesce(pg_get_expr(polwithcheck, polrelid), '') ~* '\\mphone\\M'`);
      chk('B-3 PHONE-NO-READERS: no function body, view or policy reads the phone column', !fnHits.length && !viewHits.length && !polHits.length, JSON.stringify({ fnHits, viewHits, polHits }));
    });

    // ---------------- B-4 study time
    await block(async () => {
      const me = await stub('b4');
      const save = (m) => asU(me, `select public.fn_save_study_plan($1, '{}'::jsonb) r`, [m]).then(res);
      const mins = () => one(`select daily_minutes m from public.user_onboarding where user_id = $1`, [me]).then((r) => r?.m ?? null);
      const refused = [];
      for (const m of [5, 605, 12, 0]) refused.push([m, await save(m), await mins()]);
      chk('B-4 fn_save_study_plan 5 / 605 / 12 / 0 → daily_minutes refused, nothing written',
        refused.every(([, r, m]) => r?.code === 'INVALID_INPUT' && r?.field === 'daily_minutes' && m === null), JSON.stringify(refused));
      const savedOk = [];
      for (const m of [10, 45, 600]) savedOk.push([m, await save(m), await mins()]);
      const keep = await save(null);
      chk('B-4 10 / 45 / 600 saved; NULL keeps 600', savedOk.every(([m, r, s]) => r?.code === 'SAVED' && s === m) && keep?.code === 'SAVED' && (await mins()) === 600, JSON.stringify({ savedOk, keep }));
      const w = (m) => run(`update public.user_onboarding set daily_minutes = $2 where user_id = $1`, [me, m]);
      const bad = [await w(605), await w(12), await w(7)];
      const good = await w(45);
      chk('B-4 the table refuses 605 / 12 / 7 (23514) and takes 45', bad.every((r) => !r.ok && r.code === '23514') && good.ok && good.n === 1, JSON.stringify({ bad, good }));
    });

    // ---------------- B-5 qualification
    await block(async () => {
      const me = await stub('b5');
      const pg = await asU(me, `update public.user_profiles set qualification = 'postgraduate' where id = $1`, [me]);
      const bad = await asU(me, `update public.user_profiles set qualification = 'phd' where id = $1`, [me]);
      chk('B-5 postgraduate saved; phd → 23514', pg.ok && pg.n === 1 && !bad.ok && bad.code === '23514', JSON.stringify({ pg, bad }));
      const ob = (q) => asU(me, `select public.fn_save_onboarding('en', null, null, $1, null) r`, [q]).then(res);
      await q(`update public.user_profiles set qualification = null where id = $1`, [me]);
      const obOk = await ob('postgraduate');
      const saved = (await one(`select qualification q from public.user_profiles where id = $1`, [me])).q;
      const obBad = await ob('phd');
      const fn = await one(`select p.prosecdef d, p.proconfig cfg, has_function_privilege('anon', p.oid, 'EXECUTE') an,
          has_function_privilege('authenticated', p.oid, 'EXECUTE') au, has_function_privilege('service_role', p.oid, 'EXECUTE') sv
        from pg_proc p where p.oid = to_regprocedure('public.fn_save_onboarding(text, text[], uuid[], text, text)')`);
      chk('B-5 the onboarding setup (fn_save_onboarding): postgraduate SAVED, phd → INVALID_INPUT qualification; DEFINER, search_path "", authenticated only',
        obOk?.code === 'SAVED' && saved === 'postgraduate' && obBad?.code === 'INVALID_INPUT' && obBad?.field === 'qualification'
        && fn && fn.d && JSON.stringify(fn.cfg) === '["search_path=\\"\\""]' && fn.au && !fn.an && !fn.sv, JSON.stringify({ obOk, obBad, fn }));
    });

    // ---------------- B-6 188 shape
    await block(async () => {
      const fns = await q(`select p.proname n, pg_get_function_identity_arguments(p.oid) a, p.prosecdef d, p.proconfig cfg,
          has_function_privilege('anon', p.oid, 'EXECUTE') an, has_function_privilege('authenticated', p.oid, 'EXECUTE') au,
          has_function_privilege('service_role', p.oid, 'EXECUTE') sv
        from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('fn_request_account_deletion', 'fn_erase_next_account') order by 1`);
      const reqs = fns.filter((f) => f.n === 'fn_request_account_deletion');
      const er = fns.find((f) => f.n === 'fn_erase_next_account');
      const cfgOk = (f) => f && f.d && JSON.stringify(f.cfg) === '["search_path=\\"\\""]';
      chk('B-6 request: ONE overload (p_understood boolean, p_survey jsonb), DEFINER, search_path "", authenticated only; erase: service_role only',
        reqs.length === 1 && reqs[0].a === 'p_understood boolean, p_survey jsonb' && cfgOk(reqs[0]) && reqs[0].au && !reqs[0].an && !reqs[0].sv
        && cfgOk(er) && er.sv && !er.au && !er.an, JSON.stringify(fns));
      const t = await one(`select c.relrowsecurity rls, (select count(*)::int from pg_policy where polrelid = c.oid) pol from pg_class c where c.oid = 'public.account_deletion_survey'::regclass`);
      const me = await stub('b6');
      const tries = [await asU(me, `select count(*) from public.account_deletion_survey`), await anon(`select count(*) from public.account_deletion_survey`),
        await svc(`select count(*) from public.account_deletion_survey`),
        await asU(me, `insert into public.account_deletion_survey (answered_month, reason) values (date_trunc('month', now())::date, 'other')`),
        await svc(`insert into public.account_deletion_survey (answered_month, reason) values (date_trunc('month', now())::date, 'other')`)];
      const cols = (await q(`select column_name c, data_type t from information_schema.columns where table_schema = 'public' and table_name = 'account_deletion_survey' order by ordinal_position`));
      chk('B-6 account_deletion_survey: RLS on, no policies; authenticated / anon / service_role SELECT and INSERT → 42501',
        t.rls && t.pol === 0 && tries.every((r) => !r.ok && r.code === '42501'), JSON.stringify({ t, tries }));
      chk('B-6 survey columns: id, answered_month (date), reason, used_for, stay, come_back — no user, time or free text',
        JSON.stringify(cols.map((x) => `${x.c}:${x.t}`)) === JSON.stringify(['id:uuid', 'answered_month:date', 'reason:text', 'used_for:text', 'stay:text', 'come_back:text']), JSON.stringify(cols));
    });

    // ---------------- B-7 request + survey
    await block(async () => {
      const u = await stub('b7a');
      const v = await stub('b7b');
      const w = await stub('b7c');
      const req = (uid, s, amr = fresh()) => asU(uid, `select public.fn_request_account_deletion(true, $1::jsonb) r`, [s === undefined ? null : JSON.stringify(s)], amr).then(res);
      const n0 = (await survey()).n;
      const stale = await req(u, { reason: 'privacy' }, [{ method: 'password', timestamp: now() - 1200 }]);
      const n1 = (await survey()).n;
      chk('B-7 no fresh sign-in → REAUTH_REQUIRED, no survey row', stale?.code === 'REAUTH_REQUIRED' && n1 === n0, JSON.stringify({ stale, n0, n1 }));
      const r = await req(u, { reason: 'privacy', used_for: 'weeks', stay: 'bogus', come_back: 5, extra: 'free text here' });
      const win = await one(`select extract(epoch from erase_after - now()) / 86400.0 d from public.account_deletion_requests where user_id = $1 and status = 'PENDING'`, [u]);
      const rows = await q(`select answered_month::text m, reason, used_for, stay, come_back from public.account_deletion_survey order by answered_month desc`);
      const month = (await one(`select date_trunc('month', now() at time zone 'Asia/Kolkata')::date::text m`)).m;
      const mine = rows.filter((x) => x.m === month && x.reason === 'privacy' && x.used_for === 'weeks' && x.stay === null && x.come_back === null);
      chk('B-7 fresh sign-in → PENDING, erase in 15 days; one survey row with only the valid codes, this month (India)',
        r?.code === 'PENDING' && Math.abs(Number(win?.d) - 15) < 0.01 && (await survey()).n === n0 + 1 && mine.length === 1, JSON.stringify({ r, win, rows: rows.length }));
      const again = await req(u, { reason: 'other' });
      chk('B-7 ALREADY_PENDING writes no second row', again?.code === 'ALREADY_PENDING' && (await survey()).n === n0 + 1, JSON.stringify(again));
      const bad = await req(v, { reason: 'nope', used_for: ['weeks'], stay: null, unknown: 'x' });
      const none = await req(w);
      chk('B-7 an all-invalid survey and a NULL survey → PENDING, no row', bad?.code === 'PENDING' && none?.code === 'PENDING' && (await survey()).n === n0 + 1, JSON.stringify({ bad, none }));
      const back = await asU(u, `select public.fn_restore_account() r`, [], fresh()).then(res);
      chk('B-7 restore still needs the explicit call → RESTORED', back?.code === 'RESTORED', JSON.stringify(back));
    });

    // ---------------- B-8 retention (12 months, by month)
    await block(async () => {
      const m = (k) => `(date_trunc('month', now() at time zone 'Asia/Kolkata') - interval '${k} months')::date`;
      await q(`insert into public.account_deletion_survey (answered_month, reason) values (${m(12)}, 'other'), (${m(11)}, 'other'), (${m(13)}, 'bugs')`);
      const before = await q(`select answered_month::text a from public.account_deletion_survey where answered_month <= ${m(11)} order by 1`);
      const e = await svc(`select public.fn_erase_next_account() r`);
      const after = await q(`select answered_month::text a from public.account_deletion_survey where answered_month <= ${m(11)} order by 1`);
      const kept = (await one(`select ${m(11)}::text k`)).k;
      chk('B-8 the erase job deletes the answers of 12+ months ago and keeps last 11 months', e.ok && before.length >= 3 && after.every((x) => x.a >= kept) && after.some((x) => x.a === kept), JSON.stringify({ e: e.ok ? 'ok' : e, before, after }));
    });

    // ---------------- B-9 rollbacks (DDL: --pre / --local only — LIVE-GATE-NO-DDL)
    if (!(PRE || LOCAL)) console.log('SKIP B-9 rollbacks 188 → 187 — rollback DDL runs only with --pre / --local (never in CI)');
    if (PRE || LOCAL) await block(async () => {
      for (const s of RB) await c.query(s);
      const fns = await q(`select pg_get_function_identity_arguments(p.oid) a from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'fn_request_account_deletion'`);
      const t = await one(`select to_regclass('public.account_deletion_survey') t`);
      const cons = await q(`select conname n, pg_get_constraintdef(oid) d from pg_constraint where conname in ('user_profiles_phone_check', 'user_profiles_qualification_check', 'user_onboarding_daily_minutes_check') order by 1`);
      const d = Object.fromEntries(cons.map((x) => [x.n, x.d]));
      const src = (await one(`select p.prosrc s from pg_proc p where p.oid = to_regprocedure('public.fn_request_account_deletion(boolean)')`))?.s || '';
      const obSrc = (await one(`select p.prosrc s from pg_proc p where p.oid = to_regprocedure('public.fn_save_onboarding(text, text[], uuid[], text, text)')`))?.s || '';
      chk('B-9 rollbacks 188 → 187: one-argument request back (7 days), survey table gone, phone CHECK gone, old qualification / minutes CHECKs + fn_save_onboarding list back',
        fns.length === 1 && fns[0].a === 'p_understood boolean' && /interval '7 days'/.test(src) && t.t === null && !d.user_profiles_phone_check
        && !/postgraduate/.test(d.user_profiles_qualification_check || '') && obSrc.includes("'graduate')") && !/postgraduate/.test(obSrc) && /120/.test(d.user_onboarding_daily_minutes_check || '') && !/600/.test(d.user_onboarding_daily_minutes_check || ''), JSON.stringify({ fns, t, d }));
    });
  } catch (e) {
    ok = false;
    console.log(`FAIL ONBOARD-FIX-1-B-LIVE aborted — ${String(e.message || e).slice(0, 600)}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`ONBOARD-FIX-1-B-LIVE: ${ok ? 'ALL PASS' : 'FAILED'}${PRE ? ' (--pre: 187 + 188 applied inside each rolled-back block)' : ''}${LOCAL ? ` (local :${LOCAL})` : ''}`);
  process.exit(ok ? 0 : 1);
})();
