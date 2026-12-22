#!/usr/bin/env node
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
/**
 * MFA-SESSION-BOUND-LIVE — migration 184 (MFA-FACTOR-REMOVED-SESSION, owner APPROVED 2026-12-21 "Session row + factor").
 * The team MFA rule public.fn_team__mfa_ok(): flag off, OR (token aal2 AND the token's auth.sessions row still aal2 for
 * the same user AND a verified TOTP factor). Every DB write runs inside a rolled-back transaction (withLiveTransaction →
 * safeBegin); stub accounts are @example.invalid and roll back with their block. Output: PASS / FAIL lines with
 * booleans and counts only — never a token, id, e-mail or name.
 *   --pre             184 NOT applied: each block first runs the migration inside its own rolled-back transaction
 *   (none)            after apply: refuses unless 184 is APPLIED
 *   --local=<port>    a throwaway LOCAL PostgreSQL (docs/database/LOCAL_PG_TEST.md); 127.0.0.1 only
 *   --check-claims    PRE-APPLY CONDITION (owner): READ ONLY. Fresh qa-admin / qa-staff sessions (password + TOTP via
 *                     qa-session.cjs, never cached, signed out afterwards): each access token carries a well-formed
 *                     session_id and aal2; its auth.sessions row exists for the same user at aal2; the account has a
 *                     verified TOTP factor; the migration owner can read auth.sessions / auth.mfa_factors (C-3) and
 *                     insert them for the gates' rolled-back AAL2 fixtures (C-4). Any miss → FAIL = STOP before the apply.
 *   --signout-check   AFTER APPLY, MFA flag ON (owner live check): a fresh qa-admin AAL2 session → fn_my_access mfa_ok
 *                     true (control); that session signed out (scope local) → the SAME old token → mfa_ok false and no
 *                     permission at once; a second fresh session still works (no collateral).
 *   M-1  object: fn_team__mfa_ok stays SECURITY INVOKER, search_path '', no EXECUTE for anon / authenticated /
 *        service_role; it reads auth.sessions + auth.mfa_factors + session_id; no new SECURITY DEFINER function
 *   M-2  flag on, the good case: aal2 + own aal2 session row + verified TOTP → permission, my_access mfa_ok, is_team
 *   M-3  flag on, each condition missing ALONE → no permission, mfa_ok false (12 cases: Supabase's own factor-delete
 *        effect, factor deleted only, session downgraded only, signed out, session_id missing / empty / malformed x4,
 *        another user's session, aal1 claim with a good row, unverified factor only, a non-TOTP verified factor);
 *        never an error (a malformed session_id cannot break the check)
 *   M-4  flag off: aal1, no session, no factor → allowed (unchanged)
 *   M-5  the 179 entry points agree: fn_is_team / fn_has_permission / fn_my_access on the good and a bad case
 *   M-6  the migration refuses to run twice (MFA_184_PREFLIGHT)
 *   H-1 .. H-4 the gates' shared AAL2 fixture helper (scripts/live/_qa-aal2-session.cjs, owner 2026-12-21): its session
 *        for the QA admin → allowed, the claim alone → denied (H-1); the real Owner → refused, nothing written (H-2);
 *        autocommit → refused, nothing written (H-3); after the rollback no fixture row left, QA counts unchanged (H-4)
 *   M-7  rollback (--pre / --local): the 178 body is back (the claim alone passes again), then 184 applies again
 * Run: node scripts/live/test_mfa_session_bound.cjs --local=54329 --pre | --local=54329 | --pre | (none)
 *      | --check-claims | --signout-check
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction, safeBegin } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
const AAL2 = require(path.join(ROOT, 'scripts/live/_qa-aal2-session.cjs')); // the gates' shared AAL2 fixture helper (H-1 .. H-4)

const PRE = process.argv.includes('--pre');
const CHECK_CLAIMS = process.argv.includes('--check-claims');
const SIGNOUT = process.argv.includes('--signout-check');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const FULL = PRE || Boolean(LOCAL);
const FILE = '20261221000184_mfa_session_bound.sql';
// CHECK-CLAIMS-LAZY (owner 2026-12-22): the migration + rollback SQL are read only by dbBlocks() (--pre / --local / after
// apply). --check-claims and --signout-check need neither file, so they also run where 184 is not in the tree (main's
// check_claims_only dispatch: run 51098542505 crashed here at load).
let SQL = null;
let RB_SQL = null;
function loadMigrationSql() {
  SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations', FILE), 'utf8');
  RB_SQL = fs.readFileSync(path.join(ROOT, 'docs/database/rollback/184_rollback.sql'), 'utf8');
}
const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QA = ['qa-admin@courage-library.test', 'qa-staff@courage-library.test'];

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

/** the payload of an access token (its holder may read it; never printed) */
const payloadOf = (t) => {
  try {
    return JSON.parse(Buffer.from(String(t).split('.')[1], 'base64url').toString('utf8'));
  } catch {
    return {};
  }
};

async function applied(c) {
  const r = await c.query(`select status from public.schema_migration_ledger where filename = $1`, [FILE]).catch(() => ({ rows: [] }));
  return r.rows[0]?.status === 'APPLIED';
}

// ---------------------------------------------------------------- --check-claims (pre-apply, read only)
async function checkClaims() {
  if (LOCAL || PRE) throw new Error('--check-claims runs alone against the project database');
  const { qaSession, projectConfig } = require(path.join(ROOT, 'scripts/live/qa-session.cjs'));
  const { createClient } = require('@supabase/supabase-js');
  const cfg = projectConfig();
  const c = client();
  await c.connect();
  try {
    for (const who of QA) {
      const label = who.startsWith('qa-admin') ? 'qa-admin' : 'qa-staff';
      const s = await qaSession(who, { noCache: true }); // a FRESH session: never the CI cache
      const p = payloadOf(s.access_token);
      const sid = typeof p.session_id === 'string' && UUID_RX.test(p.session_id);
      await safeBegin(c, { readOnly: true });
      try {
        const [r] = (await c.query(
          `select exists (select 1 from auth.sessions s where s.id = $1::uuid and s.user_id = $2::uuid and s.aal::text = 'aal2') row_aal2,
                  exists (select 1 from auth.mfa_factors f where f.user_id = $2::uuid and f.status::text = 'verified' and f.factor_type::text = 'totp') factor`,
          [sid ? p.session_id : '00000000-0000-0000-0000-000000000000', UUID_RX.test(String(p.sub)) ? p.sub : '00000000-0000-0000-0000-000000000000'])).rows;
        chk(`C-1 ${label}: the access token carries a well-formed session_id and aal2`, sid && p.aal === 'aal2', JSON.stringify({ session_id: sid, aal2: p.aal === 'aal2' }));
        chk(`C-2 ${label}: its auth.sessions row exists for the same user at aal2; a verified TOTP factor exists`, r.row_aal2 && r.factor, JSON.stringify(r));
      } finally {
        await c.query('ROLLBACK').catch(() => {});
      }
      // tidy: end THIS fresh session (scope local — the CI cache and every other session stay)
      try {
        const u = createClient(cfg.url, cfg.anon, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
        if (!(await u.auth.setSession({ access_token: s.access_token, refresh_token: s.refresh_token })).error) await u.auth.signOut({ scope: 'local' });
      } catch {
        /* a leftover session ends with its refresh token's lifetime */
      }
    }
    await safeBegin(c, { readOnly: true });
    try {
      const [g] = (await c.query(`select has_table_privilege(current_user, 'auth.sessions', 'SELECT') s, has_table_privilege(current_user, 'auth.mfa_factors', 'SELECT') f,
          has_table_privilege(current_user, 'auth.sessions', 'INSERT') si, has_table_privilege(current_user, 'auth.mfa_factors', 'INSERT') fi`)).rows;
      chk('C-3 the migration owner can read auth.sessions and auth.mfa_factors (184 preflight)', g.s && g.f, JSON.stringify({ s: g.s, f: g.f }));
      // the live gates that act as an AAL2 team member build a real session row (+ a factor) inside their rolled-back block
      chk('C-4 the gate role can insert auth.sessions / auth.mfa_factors rows (rolled-back AAL2 fixtures of the live gates)', g.si && g.fi, JSON.stringify({ si: g.si, fi: g.fi }));
    } finally {
      await c.query('ROLLBACK').catch(() => {});
    }
  } finally {
    await c.end().catch(() => {});
  }
}

// ---------------------------------------------------------------- --signout-check (after apply, flag on)
async function signoutCheck() {
  if (LOCAL || PRE) throw new Error('--signout-check runs alone against the project database after the apply');
  const { projectConfig, qaSession } = require(path.join(ROOT, 'scripts/live/qa-session.cjs'));
  const { createClient } = require('@supabase/supabase-js');
  const cfg = projectConfig();
  const NO = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const access = async (token) => {
    const u = createClient(cfg.url, cfg.anon, { ...NO, global: { headers: { Authorization: `Bearer ${token}` } } });
    const { data, error } = await u.rpc('fn_my_access');
    return error ? { err: error.code || 'ERR' } : { mfa_ok: data?.mfa_ok === true, perms: Array.isArray(data?.permissions) ? data.permissions.length : -1, required: data?.mfa_required === true };
  };
  const who = QA[0];
  const s1 = await qaSession(who, { noCache: true });
  const before = await access(s1.access_token);
  chk('S-0 the MFA flag is on (this check proves nothing while it is off)', before.required === true, JSON.stringify(before));
  chk('S-1 control: a fresh qa-admin AAL2 session → mfa_ok true, permissions', before.mfa_ok === true && before.perms > 0, JSON.stringify(before));
  const u = createClient(cfg.url, cfg.anon, NO);
  const set = await u.auth.setSession({ access_token: s1.access_token, refresh_token: s1.refresh_token });
  const out = set.error ? set.error : (await u.auth.signOut({ scope: 'local' })).error;
  chk('S-2 that session signed out (scope local)', !out, out && (out.code || out.status));
  const after = await access(s1.access_token); // the SAME, still unexpired, old token
  chk('S-3 the old token after sign-out → mfa_ok false and no permission at once', after.mfa_ok === false && after.perms === 0, JSON.stringify(after));
  const s2 = await qaSession(who, { noCache: true });
  const other = await access(s2.access_token);
  chk('S-4 a second fresh session still works (no collateral)', other.mfa_ok === true && other.perms > 0, JSON.stringify(other));
  const u2 = createClient(cfg.url, cfg.anon, NO);
  if (!(await u2.auth.setSession({ access_token: s2.access_token, refresh_token: s2.refresh_token })).error) await u2.auth.signOut({ scope: 'local' }).catch(() => {});
}

// ---------------------------------------------------------------- the DB blocks (local / --pre / after apply)
async function dbBlocks() {
  loadMigrationSql();
  const c = client();
  await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  const one = async (s, p) => (await q(s, p))[0];
  const run = async (s, p, role = null, claims = null) => {
    await c.query('SAVEPOINT t');
    try {
      if (role) await c.query(`SET LOCAL ROLE ${role}`);
      if (claims) await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
      const rows = (await c.query(s, p)).rows;
      if (role) await c.query('RESET ROLE');
      await c.query(`select set_config('request.jwt.claims', '', true)`);
      await c.query('RELEASE SAVEPOINT t');
      return { ok: true, rows };
    } catch (e) {
      await c.query('ROLLBACK TO SAVEPOINT t');
      return { ok: false, code: e.code || 'ERR', msg: String(e.message || 'ERR') };
    }
  };
  const refused = async (s, p) => { const r = await run(s, p); return r.ok ? '' : r.msg; };
  const block = (fn) => withLiveTransaction(c, async () => {
    if (PRE) await c.query(SQL);
    await fn();
  });
  const stub = async (tag) => (await one(
    `insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data)
     values (gen_random_uuid(), 'mfa184-' || $1 || '-' || substr(md5(random()::text), 1, 8) || '@example.invalid', 'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb)
     returning id::text id`, [tag])).id;
  const roleId = async (key) => (await one(`select id::text id from public.team_roles where key = $1`, [key])).id;
  const addMember = async (uid, key) => q(`insert into public.team_members (user_id, role_id) values ($1, $2)`, [uid, await roleId(key)]);
  const setFlag = (on) => q(`insert into public.security_settings (id, admin_mfa_required) values (true, $1)
                             on conflict (id) do update set admin_mfa_required = excluded.admin_mfa_required`, [on]);
  const session = async (uid, aal = 'aal2') => (await one(
    `insert into auth.sessions (id, user_id, created_at, updated_at, aal) values (gen_random_uuid(), $1, now(), now(), $2::auth.aal_level) returning id::text id`, [uid, aal])).id;
  const factor = async (uid, status = 'verified', type = 'totp') => (await one(
    `insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
     values (gen_random_uuid(), $1, 'mfa184 fixture ' || substr(md5(random()::text), 1, 6), $3::auth.factor_type, $2::auth.factor_status, now(), now()) returning id::text id`, [uid, status, type])).id;
  /** the access read of a session as the app would see it (the 3 entry points) */
  const probe = async (uid, claimsExtra) => {
    const cl = { sub: uid, role: 'authenticated', app_metadata: {}, user_metadata: {}, ...claimsExtra };
    const r = await run(`select public.fn_has_permission('tickets.view') h, public.fn_is_team() t, public.fn_my_access() a`, [], 'authenticated', cl);
    return r.ok ? { h: r.rows[0].h, t: r.rows[0].t, mfa: r.rows[0].a.mfa_ok, n: r.rows[0].a.permissions.length } : { err: r.code };
  };
  const denied = (x) => x && !x.err && x.h === false && x.t === false && x.mfa === false && x.n === 0;
  const allowed = (x) => x && !x.err && x.h === true && x.t === true && x.mfa === true && x.n > 0;

  try {
    if (!LOCAL && !PRE && !(await applied(c))) throw new Error(`${FILE} is not APPLIED — run with --pre (or --local) before the apply`);

    // ---------------- M-1 the object
    await block(async () => {
      const [f] = await q(`select p.prosecdef d, p.proconfig cfg, pg_get_functiondef(p.oid) def,
          has_function_privilege('anon', p.oid, 'EXECUTE') a, has_function_privilege('authenticated', p.oid, 'EXECUTE') u, has_function_privilege('service_role', p.oid, 'EXECUTE') s
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'fn_team__mfa_ok' and p.pronargs = 0`);
      const body = f ? f.def : '';
      chk('M-1 fn_team__mfa_ok: SECURITY INVOKER, search_path \'\', no EXECUTE for anon / authenticated / service_role; reads auth.sessions + auth.mfa_factors + session_id',
        f && !f.d && JSON.stringify(f.cfg) === JSON.stringify(['search_path=""']) && !f.a && !f.u && !f.s && /auth\.sessions/.test(body) && /auth\.mfa_factors/.test(body) && /session_id/.test(body),
        JSON.stringify(f ? { secdef: f.d, cfg: f.cfg, anon: f.a, auth: f.u, svc: f.s } : 'missing'));
    });

    // ---------------- M-2 .. M-5 the rule, case by case (flag on)
    await block(async () => {
      await setFlag(true);
      const mk = async (tag) => {
        const uid = await stub(tag);
        await addMember(uid, 'support');
        return uid;
      };
      const good = await mk('good');
      const gs = await session(good);
      await factor(good);
      const G = await probe(good, { aal: 'aal2', session_id: gs });
      chk('M-2 aal2 + own aal2 session row + verified TOTP → permission, is_team, my_access mfa_ok', allowed(G), JSON.stringify(G));

      const cases = {};
      // Supabase's own effect of deleting the factor (DowngradeSessionsToAAL1): factor row gone, session aal1, factor_id NULL
      { const u = await mk('sb-delete'); const s = await session(u); const f = await factor(u);
        await q(`update auth.sessions set factor_id = $2::uuid where id = $1::uuid`, [s, f]).catch(() => {});
        await q(`delete from auth.mfa_factors where id = $1::uuid`, [f]);
        await q(`update auth.sessions set aal = 'aal1', factor_id = null where id = $1::uuid`, [s]);
        cases['factor deleted the Supabase way (row gone, session aal1)'] = await probe(u, { aal: 'aal2', session_id: s }); }
      { const u = await mk('factor-only'); const s = await session(u); const f = await factor(u);
        await q(`delete from auth.mfa_factors where id = $1::uuid`, [f]);
        cases['factor deleted, session row still aal2'] = await probe(u, { aal: 'aal2', session_id: s }); }
      { const u = await mk('row-only'); const s = await session(u); await factor(u);
        await q(`update auth.sessions set aal = 'aal1' where id = $1::uuid`, [s]);
        cases['session row downgraded, a factor still exists (the 2-factor case)'] = await probe(u, { aal: 'aal2', session_id: s }); }
      { const u = await mk('signed-out'); const s = await session(u); await factor(u);
        await q(`delete from auth.sessions where id = $1::uuid`, [s]);
        cases['signed out (session row deleted)'] = await probe(u, { aal: 'aal2', session_id: s }); }
      { const u = await mk('no-sid'); await session(u); await factor(u);
        cases['session_id missing'] = await probe(u, { aal: 'aal2' });
        cases['session_id empty'] = await probe(u, { aal: 'aal2', session_id: '' });
        cases['session_id not a uuid'] = await probe(u, { aal: 'aal2', session_id: 'nope' });
        cases['session_id uuid without dashes'] = await probe(u, { aal: 'aal2', session_id: '0123456789abcdef0123456789abcdef' });
        cases['session_id injection text'] = await probe(u, { aal: 'aal2', session_id: "x'; select true; --" });
        cases['session_id a number'] = await probe(u, { aal: 'aal2', session_id: 42 }); }
      { const a = await mk('owner-a'); await factor(a); const b = await mk('other-b'); const sb = await session(b); await factor(b);
        cases["another user's aal2 session"] = await probe(a, { aal: 'aal2', session_id: sb }); }
      { const u = await mk('aal1-claim'); const s = await session(u); await factor(u);
        cases['aal1 claim with a good aal2 row'] = await probe(u, { aal: 'aal1', session_id: s }); }
      { const u = await mk('unverified'); const s = await session(u); await factor(u, 'unverified');
        cases['only an unverified TOTP factor'] = await probe(u, { aal: 'aal2', session_id: s }); }
      const types = (await q(`select e.enumlabel l from pg_enum e join pg_type t on t.oid = e.enumtypid join pg_namespace n on n.oid = t.typnamespace where n.nspname = 'auth' and t.typname = 'factor_type'`)).map((r) => r.l);
      const other = types.find((t) => t !== 'totp');
      if (other) { const u = await mk('non-totp'); const s = await session(u); await factor(u, 'verified', other);
        cases[`only a verified ${other} factor (not TOTP)`] = await probe(u, { aal: 'aal2', session_id: s }); }
      const bad = Object.entries(cases).filter(([, v]) => !denied(v));
      chk(`M-3 each condition missing alone → denied everywhere, never an error (${Object.keys(cases).length} cases)`, bad.length === 0 && Object.keys(cases).length >= 12,
        bad.map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(' | ') || `only ${Object.keys(cases).length} cases`);
      // negative control of the check itself: the good case must not pass the denied() test
      chk('M-3 control: the good case is not counted as denied (the check can fail)', !denied(G) && allowed(G));

      await setFlag(false);
      const lone = await stub('flag-off');
      await addMember(lone, 'support');
      const off = await probe(lone, { aal: 'aal1' });
      chk('M-4 flag off: aal1, no session, no factor → allowed (unchanged)', allowed(off), JSON.stringify(off));
      await setFlag(true);
      const G2 = await probe(good, { aal: 'aal2', session_id: gs });
      chk('M-5 the 3 entry points agree (fn_has_permission, fn_is_team, fn_my_access) on the good case after the flag round trip', allowed(G2), JSON.stringify(G2));
    });

    // ---------------- M-6 refuses a second run; M-7 rollback round trip
    await block(async () => {
      const again = await refused(SQL);
      chk('M-6 the migration refuses to run twice (MFA_184_PREFLIGHT, nothing changed)', /MFA_184_PREFLIGHT/.test(again), again.slice(0, 200));
      if (FULL) {
        await setFlag(true);
        const u = await stub('rb');
        await addMember(u, 'support');
        const before = await probe(u, { aal: 'aal2' }); // claim only: denied under 184
        const rb = await run(RB_SQL);
        const after = await probe(u, { aal: 'aal2' }); // claim only: allowed under 178
        const re = await run(SQL);
        const again2 = await probe(u, { aal: 'aal2' });
        chk('M-7 rollback restores the 178 rule (claim alone passes), then 184 applies again (claim alone denied)',
          denied(before) && rb.ok && allowed(after) && re.ok && denied(again2), JSON.stringify({ before, rb: rb.ok || rb.msg, after, re: re.ok || re.msg, again2 }));
      }
    });

    // ---------------- H-1 .. H-4 the shared AAL2 fixture helper (LIVE-WRITE-SCOPE Q-11 pins it offline)
    const aal2T = AAL2.tracker();
    const aal2Before = await AAL2.snapshot(c);
    const qa = (await one(`select id::text id from auth.users where email = 'qa-admin' || chr(64) || 'courage-library.test'`) || {}).id;
    if (!qa) throw new Error('QA admin account missing');
    let h3 = '';
    try { await aal2T.claims(c, { sub: qa }); } catch (e) { h3 = e.message; }
    chk('H-3 the helper refuses outside a transaction (autocommit): nothing written', /QA_AAL2_REFUSED/.test(h3) && aal2T.sessions.length === 0 && aal2T.factors.length === 0, h3.slice(0, 200));
    await block(async () => {
      await setFlag(true);
      const A = await aal2T.claims(c, { sub: qa, role: 'authenticated' });
      const withRow = await probe(qa, { aal: A.aal, session_id: A.session_id });
      const claimOnly = await probe(qa, { aal: 'aal2' });
      chk('H-1 the helper\'s session for the QA admin → allowed (the 3 entry points); the same account\'s aal2 claim alone → denied', allowed(withRow) && denied(claimOnly), JSON.stringify({ withRow, claimOnly }));
      const own = (await one(`select user_id::text u from public.team_owner`)).u;
      const count = async () => (await one(`select (select count(*)::int from auth.sessions where user_id = $1) s, (select count(*)::int from auth.mfa_factors where user_id = $1) f`, [own]));
      const b = await count();
      let h2 = '';
      try { await aal2T.claims(c, { sub: own }); } catch (e) { h2 = e.message; }
      const a = await count();
      chk('H-2 the helper refuses the real Owner (not a QA identity, not a fixture of this transaction): nothing written', /QA_AAL2_REFUSED/.test(h2) && a.s === b.s && a.f === b.f, h2.slice(0, 200));
    });
    const aal2Left = await AAL2.afterRun(c, aal2Before, aal2T, { exact: Boolean(LOCAL) });
    chk('H-4 after the rollback: no fixture session / factor row left; the QA accounts\' factor count (and, --local, session count) unchanged', !aal2Left, aal2Left);
  } catch (e) {
    ok = false;
    console.log(`FAIL MFA-SESSION-BOUND-LIVE aborted — ${String(e.message || e).slice(0, 600)}`);
  } finally {
    await c.end().catch(() => {});
  }
}

(async () => {
  try {
    if (CHECK_CLAIMS) await checkClaims();
    else if (SIGNOUT) await signoutCheck();
    else await dbBlocks();
  } catch (e) {
    ok = false;
    console.log(`FAIL MFA-SESSION-BOUND-LIVE aborted — ${String((e && (e.code || e.message)) || e).slice(0, 300)}`);
  }
  const mode = CHECK_CLAIMS ? ' (--check-claims, read only)' : SIGNOUT ? ' (--signout-check)' : `${PRE ? ' (--pre: 184 applied inside each rolled-back block)' : ''}${LOCAL ? ` (local :${LOCAL})` : ''}`;
  console.log(`MFA-SESSION-BOUND-LIVE: ${ok ? 'ALL PASS' : 'FAILED'}${mode}`);
  process.exit(ok ? 0 : 1);
})();
