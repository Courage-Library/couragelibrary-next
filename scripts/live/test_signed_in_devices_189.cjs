#!/usr/bin/env node
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
/**
 * SIGNED-IN-DEVICES-LIVE (owner 26 Dec 2026, migration 189; docs/ops/SIGNED_IN_DEVICES_STEP0.md §5).
 *
 * SQL part (default) — AS THE REAL ROLES, every write inside a rolled-back transaction (withLiveTransaction → safeBegin).
 * Stub accounts on example.invalid and their session / refresh-token / amr rows are made INSIDE the transaction (the
 * rule's deny cases need hand-made rows: a live row next to an expired one, another user's row, an aal1 row of a team
 * member — reviewed exception in scripts/test_qa_exam_guard.cjs Q-11). The AAL2 team session comes from the shared
 * helper (_qa-aal2-session.cjs). Nothing is persisted, no real account or session is touched.
 *   --pre           189 is NOT applied: each block first runs the migration inside its own transaction
 *   (none)          after apply: refuses unless 189 is APPLIED
 *   --local=<port>  a throwaway LOCAL PostgreSQL (docs/database/LOCAL_PG_TEST.md); 127.0.0.1 only
 *   D-1 both functions: ONE overload, SECURITY DEFINER, search_path "", EXECUTE authenticated only (anon and service_role
 *       → 42501 when they call)
 *   D-2 fn_my_sessions as A: exactly A's LIVE rows (B's row and A's expired row never), the current first, then by last
 *       activity (GREATEST(updated_at, refreshed_at as UTC, created_at)); keys exactly id / is_current / last_active_at /
 *       signed_in_at / user_agent (no ip, tag, factor, refresh-token column); user agent cut to 512; at most 50 rows with
 *       the true total; no / malformed session_id → no row is current (fail closed); no sub → NOT_SIGNED_IN
 *   D-3 fn_sign_out_session(own other row) → SIGNED_OUT: that row, ITS refresh tokens and ITS amr claims are gone (the
 *       cascade), every other row (A's current, B's) byte-identical
 *   D-4 another user's session id → NOT_FOUND, B's row byte-identical; a random id → the SAME answer (no oracle)
 *   D-5 the current session → CURRENT_SESSION, row untouched
 *   D-6 no sub → NOT_SIGNED_IN; no / malformed session_id → SESSION_UNKNOWN; NULL id → NOT_FOUND
 *   D-7 owner decision 5: a TEAM member (active role) at AAL1 → AAL2_REQUIRED and can_end_others false (also the helper's
 *       AAL2 session claimed as aal1, and an aal2 token whose own row is aal1); at AAL2 (helper) → SIGNED_OUT and
 *       can_end_others true; a student at AAL1 → SIGNED_OUT and can_end_others true; AAL2-FIXTURE after the run
 *   D-9 (--pre / --local only) negative control: a copy of fn_sign_out_session without the user filter, made inside the
 *       rolled-back transaction, is CAUGHT by D-4's check
 *
 * Auth part (--auth, after apply; CI live job only — lanes never sign in live): INC-11's rule (call the Auth API after the
 * apply). One THROWAWAY student (scripts/live/_throwaway-student.cjs; never a QA identity), signed in twice by magic link:
 *   D-8 its rpc list shows 2 sessions, 1 current; revoking the other → that token's getUser = session missing and its
 *       refresh fails, the current one still 200; a third sign-in, then signOut({ scope: 'others' }) from the first → the
 *       third is dead, the first alive; auth.admin.listUsers = 200. ONE throwaway (removed in finally; NO-SHARED-SIGNOUT N-4
 *       does not see a nested one); another account's id is D-4. Nothing printed but PASS / FAIL and fixed codes.
 * Run: node scripts/live/test_signed_in_devices_189.cjs --local=54329 [--pre] | [--pre] | --auth
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');

const PRE = process.argv.includes('--pre');
const AUTH = process.argv.includes('--auth');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const FILE = '20261226000189_signed_in_devices.sql';
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations', FILE), 'utf8');
const KEYS = ['id', 'is_current', 'last_active_at', 'signed_in_at', 'user_agent'];
const UA_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const UA_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

let ok = true;
const chk = (n, cond, info) => {
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${n}${cond ? '' : ' — ' + String(info ?? '').slice(0, 900)}`);
};

// ===================================================================================================== SQL part
async function sqlPart() {
  const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
  const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
  const AAL2 = require(path.join(ROOT, 'scripts/live/_qa-aal2-session.cjs'));
  let c;
  if (LOCAL) {
    if (!/^\d{4,5}$/.test(LOCAL)) throw new Error('--local=<port>');
    c = new Client({ host: '127.0.0.1', port: Number(LOCAL), user: 'postgres', database: 'postgres' });
    c.on('error', () => {});
  } else c = pgClient();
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
      return { ok: true, rows: res.rows };
    } catch (e) {
      await c.query('ROLLBACK TO SAVEPOINT t');
      return { ok: false, code: e.code || 'ERR', msg: String(e.message || 'ERR') };
    }
  };
  const tok = (uid, sid) => ({ sub: uid, role: 'authenticated', aal: 'aal1', ...(sid === undefined ? {} : { session_id: sid }) });
  const list = async (claims) => {
    const r = await run(`select public.fn_my_sessions() r`, [], 'authenticated', claims);
    return r.ok ? r.rows[0].r : { code: `ERR ${r.code}` };
  };
  const out = async (claims, id) => {
    const r = await run(`select public.fn_sign_out_session($1::uuid) r`, [id], 'authenticated', claims);
    return r.ok ? r.rows[0].r : { code: `ERR ${r.code}` };
  };
  const aal2T = AAL2.tracker();
  const block = (fn) => withLiveTransaction(c, async () => {
    if (PRE) await c.query(SQL); // LIVE-GATE-NO-DDL: --pre only (the migration under test, rolled back)
    await fn();
  });
  const tag = () => crypto.randomBytes(4).toString('hex');
  const stub = async (label) => (await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), $1, 'authenticated', 'authenticated') returning id::text id`,
    [`sid189-${label}-${tag()}@example.invalid`])).id;
  /** a hand-made session row of a stub account (this transaction only); returns its id */
  const session = async (uid, { aal = 'aal1', ua = UA_WIN, created = '2 days', updated = '1 hour', refreshed = null, notAfter = null } = {}) =>
    (await one(`insert into auth.sessions (id, user_id, created_at, updated_at, refreshed_at, aal, user_agent, not_after)
        values (gen_random_uuid(), $1::uuid, now() - $2::interval, now() - $3::interval,
                case when $4::interval is null then null else (now() at time zone 'UTC') - $4::interval end, $5::auth.aal_level, $6,
                case when $7::interval is null then null else now() - $7::interval end) returning id::text id`,
    [uid, created, updated, refreshed, aal, ua, notAfter])).id;
  const rowHash = (id) => one(`select md5(s::text) h from auth.sessions s where s.id = $1::uuid`, [id]).then((r) => (r ? r.h : null));
  /** D-4's check, reused by D-9 against a broken copy: true when B's row survives A's attempt untouched */
  const foreignRefused = async (a, aSid, bSid) => {
    const before = await rowHash(bSid);
    const r = await out(tok(a, aSid), bSid);
    const after = await rowHash(bSid);
    return { ok: r && r.code === 'NOT_FOUND' && r.success === false && before !== null && after === before, r, before, after };
  };

  try {
    const [led] = await q(`select count(*)::int n from public.schema_migration_ledger where filename = $1 and status = 'APPLIED'`, [FILE]);
    if (PRE && led.n > 0) throw new Error(`--pre refused: ${FILE} is already APPLIED`);
    if (!PRE && led.n === 0) throw new Error(`${FILE} is not applied (use --pre for the pre-apply smoke)`);
    const aal2Before = await AAL2.snapshot(c);

    // ---------------- D-1 grants
    await block(async () => {
      const fns = await q(`select p.proname n, p.prosecdef d, p.proconfig cfg, pg_get_function_identity_arguments(p.oid) a,
          has_function_privilege('anon', p.oid, 'EXECUTE') anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth,
          has_function_privilege('service_role', p.oid, 'EXECUTE') svc
        from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('fn_my_sessions', 'fn_sign_out_session') order by 1`);
      const want = [['fn_my_sessions', ''], ['fn_sign_out_session', 'p_session_id uuid']];
      chk('D-1 one overload each, SECURITY DEFINER, search_path "", EXECUTE authenticated only',
        fns.length === 2 && fns.every((f, i) => f.n === want[i][0] && f.a === want[i][1] && f.d && JSON.stringify(f.cfg) === '["search_path=\\"\\""]' && f.auth && !f.anon && !f.svc), JSON.stringify(fns));
      const calls = [];
      for (const [role, claims] of [['anon', { role: 'anon' }], ['service_role', { role: 'service_role' }]]) {
        calls.push(await run(`select public.fn_my_sessions() r`, [], role, claims));
        calls.push(await run(`select public.fn_sign_out_session(gen_random_uuid()) r`, [], role, claims));
      }
      chk('D-1 anon and service_role calling either function → 42501', calls.every((x) => !x.ok && x.code === '42501'), JSON.stringify(calls.map((x) => x.code || 'OK')));
    });

    // ---------------- D-2 the list
    await block(async () => {
      const a = await stub('a');
      const b = await stub('b');
      const a1 = await session(a, { ua: UA_WIN, created: '2 days', updated: '1 hour' });
      const a2 = await session(a, { ua: UA_IOS, created: '10 days', updated: '3 days' });
      const a3 = await session(a, { notAfter: '1 minute' }); // expired: never listed
      const a4 = await session(a, { ua: 'x'.repeat(600), created: '20 days', updated: '20 days', refreshed: '2 hours' }); // refreshed_at newer than updated_at
      const b1 = await session(b);
      const r = await list(tok(a, a1));
      const ids = (r.sessions || []).map((s) => s.id);
      chk('D-2 exactly A\'s live rows: current first, then by last activity (refreshed_at counts, as UTC); B\'s row and the expired row never',
        r.success === true && r.total === 3 && JSON.stringify(ids) === JSON.stringify([a1, a4, a2]) && !ids.includes(b1) && !ids.includes(a3), JSON.stringify({ r: { ...r, sessions: ids } }));
      const s0 = (r.sessions || [])[0] || {};
      const s4 = (r.sessions || [])[1] || {};
      const exp = await one(`select (now() - interval '2 hours')::timestamptz t`);
      const near = (x, y) => Math.abs(Date.parse(x) - Date.parse(y)) < 5000;
      chk('D-2 keys exactly id / is_current / last_active_at / signed_in_at / user_agent (no ip, tag, factor, token column); one current; UA cut to 512',
        (r.sessions || []).every((s) => JSON.stringify(Object.keys(s).sort()) === JSON.stringify(KEYS)) && s0.is_current === true && (r.sessions || []).filter((s) => s.is_current).length === 1
          && s0.user_agent === UA_WIN && String(s4.user_agent).length === 512 && near(s4.last_active_at, exp.t.toISOString()), JSON.stringify({ s0, s4len: String(s4.user_agent || '').length, s4la: s4.last_active_at }));
      chk('D-2 can_end_others true for a student at AAL1', r.can_end_others === true, JSON.stringify(r.can_end_others));
      const noSid = await list(tok(a, undefined));
      const badSid = await list(tok(a, 'not-a-uuid'));
      chk('D-2 no / malformed session_id → the same rows, none current (fail closed)',
        [noSid, badSid].every((x) => x.success === true && x.total === 3 && (x.sessions || []).every((s) => s.is_current === false)), JSON.stringify([noSid.total, badSid.total]));
      const anon = await list({ role: 'authenticated' });
      chk('D-2 no sub → NOT_SIGNED_IN', anon.success === false && anon.code === 'NOT_SIGNED_IN', JSON.stringify(anon));
      await q(`insert into auth.sessions (id, user_id, created_at, updated_at, aal, user_agent)
               select gen_random_uuid(), $1::uuid, now() - interval '30 days', now() - (g || ' minutes')::interval, 'aal1', 'bulk' from generate_series(1, 55) g`, [a]);
      const big = await list(tok(a, a1));
      chk('D-2 at most 50 rows, the true total (58), the current still first', big.success === true && big.total === 58 && big.sessions.length === 50 && big.sessions[0].id === a1, JSON.stringify({ total: big.total, n: (big.sessions || []).length }));
    });

    // ---------------- D-3 … D-6 sign out one device
    await block(async () => {
      const a = await stub('a');
      const b = await stub('b');
      const a1 = await session(a);
      const a2 = await session(a, { ua: UA_IOS });
      const a4 = await session(a);
      const b1 = await session(b);
      for (const sid of [a2, a2, a1]) await q(`insert into auth.refresh_tokens (token, user_id, session_id, revoked, created_at, updated_at) values ($1, $2, $3::uuid, false, now(), now())`, [crypto.randomBytes(16).toString('hex'), a, sid]);
      await q(`insert into auth.mfa_amr_claims (id, session_id, created_at, updated_at, authentication_method) values (gen_random_uuid(), $1::uuid, now(), now(), 'password')`, [a2]);
      const keep = { a1: await rowHash(a1), a4: await rowHash(a4), b1: await rowHash(b1) };

      const f = await foreignRefused(a, a1, b1);
      const rnd = await out(tok(a, a1), crypto.randomUUID());
      chk('D-4 another user\'s session id → NOT_FOUND, B\'s row byte-identical; a random id → the SAME answer', f.ok && JSON.stringify(rnd) === JSON.stringify(f.r), JSON.stringify({ f, rnd }));
      const cur = await out(tok(a, a1), a1);
      chk('D-5 the current session → CURRENT_SESSION, row untouched', cur.code === 'CURRENT_SESSION' && cur.success === false && (await rowHash(a1)) === keep.a1, JSON.stringify(cur));
      const d6 = [await out({ role: 'authenticated' }, a2), await out(tok(a, undefined), a2), await out(tok(a, 'nope'), a2), await out(tok(a, a1), null)];
      chk('D-6 no sub → NOT_SIGNED_IN; no / malformed session_id → SESSION_UNKNOWN; NULL id → NOT_FOUND',
        JSON.stringify(d6.map((x) => x.code)) === JSON.stringify(['NOT_SIGNED_IN', 'SESSION_UNKNOWN', 'SESSION_UNKNOWN', 'NOT_FOUND']) && (await rowHash(a2)) !== null, JSON.stringify(d6));

      const done = await out(tok(a, a1), a2);
      const left = await one(`select (select count(*)::int from auth.sessions where id = $1::uuid) s, (select count(*)::int from auth.refresh_tokens where session_id = $1::uuid) rt,
          (select count(*)::int from auth.mfa_amr_claims where session_id = $1::uuid) amr, (select count(*)::int from auth.refresh_tokens where session_id = $2::uuid) rt_cur`, [a2, a1]);
      chk('D-3 own other session → SIGNED_OUT: the row, its 2 refresh tokens and its amr claim are gone (cascade)', done.success === true && done.code === 'SIGNED_OUT' && left.s === 0 && left.rt === 0 && left.amr === 0, JSON.stringify({ done, left }));
      chk('D-3 every other row byte-identical (A\'s current + its refresh token, A\'s third, B\'s)',
        (await rowHash(a1)) === keep.a1 && (await rowHash(a4)) === keep.a4 && (await rowHash(b1)) === keep.b1 && left.rt_cur === 1, JSON.stringify(keep));
      const again = await out(tok(a, a1), a2);
      chk('D-3 the same id again → NOT_FOUND', again.code === 'NOT_FOUND', JSON.stringify(again));
    });

    // ---------------- D-7 team members need AAL2 (owner decision 5)
    await block(async () => {
      const t = await stub('team');
      const s = await stub('student');
      const role = (await one(`insert into public.team_roles (key, name) values ($1, $2) returning id::text id`, [`sid189_${tag()}`, `Sid189 ${tag()}`])).id;
      await q(`insert into public.team_members (user_id, role_id) values ($1, $2)`, [t, role]);
      const t1 = await session(t); // aal1, the team member's current session
      const t2 = await session(t, { ua: UA_IOS });
      const t2h = await rowHash(t2);
      // the second token is a claim-only aal2 on purpose (its own row is aal1): it must be refused (Q-11 CLAIM_ONLY_AAL2, n = 1)
      const refused = [await out(tok(t, t1), t2), await out({ ...tok(t, t1), aal: 'aal2' }, t2)];
      const l1 = await list(tok(t, t1));
      chk('D-7 team member at AAL1 (and an aal2 token whose own row is aal1) → AAL2_REQUIRED, row untouched; can_end_others false',
        refused.every((x) => x.code === 'AAL2_REQUIRED' && x.success === false) && (await rowHash(t2)) === t2h && l1.can_end_others === false, JSON.stringify({ refused, can: l1.can_end_others }));
      const t2Claims = await aal2T.claims(c, { sub: t, role: 'authenticated' });
      const asAal1 = await out(AAL2.aal1Of(t2Claims), t2);
      chk('D-7 the helper\'s AAL2 session claimed as aal1 → AAL2_REQUIRED', asAal1.code === 'AAL2_REQUIRED' && (await rowHash(t2)) === t2h, JSON.stringify(asAal1));
      const l2 = await list(t2Claims);
      const ok2 = await out(t2Claims, t2);
      chk('D-7 team member at AAL2 (helper session) → can_end_others true, SIGNED_OUT', l2.can_end_others === true && ok2.code === 'SIGNED_OUT' && (await rowHash(t2)) === null, JSON.stringify({ can: l2.can_end_others, ok2 }));
      const s1 = await session(s);
      const s2 = await session(s);
      const st = await out(tok(s, s1), s2);
      chk('D-7 a student at AAL1 is not affected → SIGNED_OUT', st.code === 'SIGNED_OUT', JSON.stringify(st));
    });

    // ---------------- D-9 negative control (--pre / --local only: DDL inside the rolled-back transaction)
    if (PRE || LOCAL) {
      await block(async () => {
        // the function's text, cut out of the migration file (a text operation; it runs below, --pre / --local only)
        const broken = (SQL.match(/CREATE FUNCTION public\.fn_sign_out_session[\s\S]*?(?=COMMENT ON FUNCTION public\.fn_sign_out_session)/) || [''])[0]
          .replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION').replace('WHERE s.id = p_session_id AND s.user_id = v_uid', 'WHERE s.id = p_session_id');
        await c.query(broken); // LIVE-GATE-NO-DDL: --pre / --local only (a broken copy, rolled back)
        const a = await stub('a');
        const b = await stub('b');
        const a1 = await session(a);
        const b1 = await session(b);
        const f = await foreignRefused(a, a1, b1);
        chk('D-9 negative control: a copy without the user filter is CAUGHT by D-4 (B\'s row deleted)', !f.ok && f.after === null, JSON.stringify(f));
      });
    } else console.log('SKIP D-9 (negative control runs with --pre / --local only)');

    const aal2Left = await AAL2.afterRun(c, aal2Before, aal2T, { exact: Boolean(LOCAL) });
    chk('AAL2-FIXTURE every helper session row is gone after the run', aal2Left === null, aal2Left);
  } finally {
    await c.end();
  }
}

// ===================================================================================================== Auth part
async function authPart() {
  if (PRE || LOCAL) throw new Error('--auth runs after the apply against the project only');
  const { createThrowawayStudent, removeThrowaway } = require('./_throwaway-student.cjs');
  // project config read directly (the same project-ref lock as the QA helper's): this gate never uses a QA identity or a QA
  // session, only one throwaway student — so the shared job sessions are never in reach of its sign-outs
  const projectConfig = () => {
    const { readEnv } = require('../db/_db-env.cjs');
    const { refFromPublicUrl, assertProjectRef } = require('../db/gen-types.cjs');
    const env = readEnv();
    assertProjectRef(refFromPublicUrl(env)); // couragelibrary-next only
    const url = env('NEXT_PUBLIC_SUPABASE_URL');
    const anon = env('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY') || env('NEXT_PUBLIC_SUPABASE_ANON_KEY');
    const service = env('SUPABASE_SERVICE_ROLE_KEY');
    if (!url || !anon || !service) throw new Error('ENV_MISSING');
    return { url, anon, service };
  };
  const { createClient } = require('@supabase/supabase-js');
  const cfg = projectConfig();
  const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const admin = createClient(cfg.url, cfg.service, NO_SESSION);
  const anon = createClient(cfg.url, cfg.anon, NO_SESSION);
  const as = (s) => createClient(cfg.url, cfg.anon, { ...NO_SESSION, global: { headers: { Authorization: `Bearer ${s.access_token}` } } });
  const sidOf = (s) => JSON.parse(Buffer.from(String(s.access_token).split('.')[1], 'base64url').toString('utf8')).session_id;
  /** one more sign-in of the SAME throwaway (magic link minted server-side: no e-mail sent) */
  const signInAgain = async (t) => {
    const link = await admin.auth.admin.generateLink({ type: 'magiclink', email: t.email });
    const hash = link.data && link.data.properties && link.data.properties.hashed_token;
    if (link.error || !hash) throw new Error(`SIGN_IN_AGAIN_LINK ${link.error ? link.error.status : ''}`);
    const r = await anon.auth.verifyOtp({ type: 'email', token_hash: hash });
    if (r.error || !r.data || !r.data.session) throw new Error(`SIGN_IN_AGAIN_VERIFY ${r.error ? r.error.status : ''}`);
    return { access_token: r.data.session.access_token, refresh_token: r.data.session.refresh_token };
  };
  const alive = async (s) => {
    const r = await anon.auth.getUser(s.access_token);
    return !r.error && Boolean(r.data && r.data.user);
  };
  const missing = async (s) => {
    const r = await anon.auth.getUser(s.access_token);
    return Boolean(r.error) && r.error.name === 'AuthSessionMissingError';
  };
  const refreshFails = async (s) => {
    const c2 = createClient(cfg.url, cfg.anon, NO_SESSION);
    const r = await c2.auth.refreshSession({ refresh_token: s.refresh_token });
    return Boolean(r.error) && !(r.data && r.data.session);
  };

  const t = await createThrowawayStudent();
  try {
    const A = t.session;
    const B = await signInAgain(t);
    const l = await as(A).rpc('fn_my_sessions');
    const rows = (l.data && l.data.sessions) || [];
    chk('D-8 the throwaway\'s rpc list: 2 sessions, the current one = A', !l.error && l.data.total === 2 && rows.length === 2 && rows[0].id === sidOf(A) && rows[0].is_current === true && rows[1].id === sidOf(B), l.error ? l.error.code : JSON.stringify({ total: l.data.total }));
    const r = await as(A).rpc('fn_sign_out_session', { p_session_id: sidOf(B) });
    chk('D-8 revoke B → SIGNED_OUT; B\'s getUser = session missing, B\'s refresh fails; A still signed in',
      !r.error && r.data.code === 'SIGNED_OUT' && (await missing(B)) && (await refreshFails(B)) && (await alive(A)), r.error ? r.error.code : JSON.stringify(r.data));
    const C = await signInAgain(t);
    const cA = createClient(cfg.url, cfg.anon, NO_SESSION);
    const set = await cA.auth.setSession({ access_token: A.access_token, refresh_token: A.refresh_token });
    const so = set.error ? set : await cA.auth.signOut({ scope: 'others' });
    chk('D-8 signOut({ scope: \'others\' }) from A → C signed out, A still signed in', !so.error && (await missing(C)) && (await alive(A)), so.error ? so.error.status : '');
    // another account's session id → NOT_FOUND is D-4 (SQL, real auth rows, rolled back): one throwaway only, so N-4 sees it
    const lu = await admin.auth.admin.listUsers({ page: 1, perPage: 1 });
    chk('D-8 INC-11 rule: auth.admin.listUsers answers 200 after the sign-outs', !lu.error, lu.error ? lu.error.status : '');
  } finally {
    await removeThrowaway(t);
  }
}

(AUTH ? authPart() : sqlPart())
  .then(() => {
    console.log(ok ? 'SIGNED-IN-DEVICES-LIVE: ALL PASS' : 'SIGNED-IN-DEVICES-LIVE: FAIL');
    process.exit(ok ? 0 : 1);
  })
  .catch((e) => {
    console.log(`FAIL SIGNED-IN-DEVICES-LIVE crashed — ${String(e && e.message ? e.message : e).slice(0, 400)}`);
    process.exit(1);
  });
