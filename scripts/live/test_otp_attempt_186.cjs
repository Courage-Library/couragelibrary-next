#!/usr/bin/env node
'use strict';
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
/**
 * OTP-ATTEMPT-186-LIVE — migration 186 (OTP-ATTEMPT-LIMIT, owner 25 Dec 2026): the e-mail code try counter.
 *   G-1 locked down: otp_attempts RLS on, no policy, no privilege for PUBLIC / anon / authenticated / service_role;
 *       fn_otp_attempt one overload, SECURITY DEFINER, search_path "", EXECUTE service_role only (anon / authenticated
 *       42501; service_role cannot read the table directly)
 *   G-2 claim: 5 × ok, then blocked (6th, 7th); one key does not touch another
 *   G-3 reset (a code was sent): tries back to 0, the next claim is ok
 *   G-4 clear (correct code): the row is gone
 *   G-5 an expired row starts again at 1
 *   G-6 the purge inside claim is bounded and oldest-first: of the gate's own 25 rows (expired 10 years ago, older than any
 *       real row) exactly the 20 oldest go; the claiming key's own expired row is restarted, never purged
 *   G-7 shapes: key not 64 lower-hex / NULL → 22023; unknown action → 22023; nothing written
 *   G-8 (after the apply) the ledger row is APPLIED with the file's checksum
 * Every block runs inside its own transaction and is ROLLED BACK (withLiveTransaction): the gate writes nothing.
 * Keys are random 64-hex values (no e-mail, no IP); no row data is printed.
 *   --pre           186 is NOT applied: each block first runs the migration inside its own rolled-back transaction
 *   --local=<port>  a throwaway LOCAL PostgreSQL (docs/database/LOCAL_PG_TEST.md); 127.0.0.1 only
 * Run: node scripts/live/test_otp_attempt_186.cjs --local=54329 [--pre]   |   node scripts/live/test_otp_attempt_186.cjs [--pre]
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const FILE = '20261225000186_otp_attempt_limit.sql';
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations', FILE), 'utf8');
const SIG = 'public.fn_otp_attempt(text, text)';

let ok = true;
const chk = (n, cond, info) => {
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${n}${cond ? '' : ' — ' + String(info ?? '').slice(0, 600)}`);
};
const key = () => crypto.randomBytes(32).toString('hex');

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
  const run = async (s, p, role = null) => {
    await c.query('SAVEPOINT t');
    try {
      if (role) await c.query(`SET LOCAL ROLE ${role}`);
      const res = await c.query(s, p);
      if (role) await c.query('RESET ROLE');
      await c.query('RELEASE SAVEPOINT t');
      return { ok: true, rows: res.rows };
    } catch (e) {
      await c.query('ROLLBACK TO SAVEPOINT t');
      return { ok: false, code: e.code || 'ERR' };
    }
  };
  const call = async (k, action, role = 'service_role') => {
    const r = await run(`select public.fn_otp_attempt($1, $2) r`, [k, action], role);
    return r.ok ? r.rows[0].r : `ERR ${r.code}`;
  };
  const tries = async (k) => (await one(`select tries from public.otp_attempts where key_hash = decode($1, 'hex')`, [k]))?.tries ?? null;
  const block = (fn) => withLiveTransaction(c, async () => {
    if (PRE) await c.query(SQL);
    await fn();
  });

  try {
    const [led] = await q(`select count(*)::int n from public.schema_migration_ledger where filename = $1 and status = 'APPLIED'`, [FILE]);
    if (PRE && led.n > 0) throw new Error(`--pre refused: ${FILE} is already APPLIED`);
    if (!PRE && led.n === 0) throw new Error(`${FILE} is not applied (use --pre for the pre-apply smoke)`);

    // ---------------- G-1 locked down
    await block(async () => {
      const t = await one(`select c.relrowsecurity rls, (select count(*)::int from pg_policy p where p.polrelid = c.oid) pol,
          (select count(*)::int from information_schema.role_table_grants g where g.table_schema = 'public' and g.table_name = 'otp_attempts'
             and g.grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')) grants
        from pg_class c where c.oid = 'public.otp_attempts'::regclass`);
      chk('G-1 otp_attempts: RLS on, no policy, no privilege for PUBLIC / anon / authenticated / service_role', t.rls && t.pol === 0 && t.grants === 0, JSON.stringify(t));
      const fns = await q(`select p.prosecdef d, p.proconfig cfg, pg_get_function_identity_arguments(p.oid) a,
          has_function_privilege('anon', p.oid, 'EXECUTE') anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth,
          has_function_privilege('service_role', p.oid, 'EXECUTE') svc,
          (select count(*)::int from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0 and x.privilege_type = 'EXECUTE') pub
        from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'fn_otp_attempt'`);
      chk('G-1 fn_otp_attempt: one overload (p_key text, p_action text), DEFINER, search_path "", EXECUTE service_role only (not PUBLIC)',
        fns.length === 1 && fns[0].d && JSON.stringify(fns[0].cfg) === '["search_path=\\"\\""]' && fns[0].a === 'p_key text, p_action text'
          && fns[0].svc && !fns[0].anon && !fns[0].auth && fns[0].pub === 0, JSON.stringify(fns));
      const k = key();
      const a = await call(k, 'claim', 'anon');
      const u = await call(k, 'claim', 'authenticated');
      chk('G-1 anon and authenticated cannot execute (42501)', a === 'ERR 42501' && u === 'ERR 42501', JSON.stringify({ a, u }));
      const s = await run(`select count(*) from public.otp_attempts`, [], 'service_role');
      const w = await run(`insert into public.otp_attempts (key_hash, tries, expires_at) values (decode($1, 'hex'), 0, now())`, [k], 'service_role');
      chk('G-1 service_role cannot read or write the table directly (42501): only through the function', !s.ok && s.code === '42501' && !w.ok && w.code === '42501', JSON.stringify({ s, w }));
    });

    // ---------------- G-2 claim: 5 ok, then blocked
    await block(async () => {
      const k = key();
      const other = key();
      const got = [];
      for (let i = 0; i < 7; i++) got.push(await call(k, 'claim'));
      chk('G-2 claims 1–5 ok, 6 and 7 blocked', JSON.stringify(got) === JSON.stringify(['ok', 'ok', 'ok', 'ok', 'ok', 'blocked', 'blocked']), JSON.stringify(got));
      chk('G-2 the count is 7 (every try counted, capped at 1000)', (await tries(k)) === 7, String(await tries(k)));
      chk('G-2 another key has its own count (first claim ok, count 1)', (await call(other, 'claim')) === 'ok' && (await tries(other)) === 1);
    });

    // ---------------- G-3 reset
    await block(async () => {
      const k = key();
      for (let i = 0; i < 6; i++) await call(k, 'claim');
      const r = await call(k, 'reset');
      const t0 = await tries(k);
      const exp = await one(`select expires_at > now() + interval '14 minutes' and expires_at <= now() + interval '15 minutes' f from public.otp_attempts where key_hash = decode($1, 'hex')`, [k]);
      const next = await call(k, 'claim');
      chk('G-3 reset after a block: ok, count 0, lives 15 minutes; the next claim is ok', r === 'ok' && t0 === 0 && exp.f && next === 'ok', JSON.stringify({ r, t0, exp, next }));
      const fresh = key();
      chk('G-3 reset of an unknown key creates it at 0', (await call(fresh, 'reset')) === 'ok' && (await tries(fresh)) === 0);
    });

    // ---------------- G-4 clear
    await block(async () => {
      const k = key();
      await call(k, 'claim');
      await call(k, 'claim');
      const r = await call(k, 'clear');
      chk('G-4 clear: ok, the row is gone', r === 'ok' && (await tries(k)) === null);
      chk('G-4 clear of an unknown key: ok, nothing written', (await call(key(), 'clear')) === 'ok');
    });

    // ---------------- G-5 expired row restarts
    await block(async () => {
      const k = key();
      for (let i = 0; i < 6; i++) await call(k, 'claim');
      await q(`update public.otp_attempts set expires_at = now() - interval '1 minute' where key_hash = decode($1, 'hex')`, [k]);
      const r = await call(k, 'claim');
      const fresh = await one(`select tries, expires_at > now() + interval '14 minutes' f from public.otp_attempts where key_hash = decode($1, 'hex')`, [k]);
      chk('G-5 an expired, blocked row: the next claim is ok and counts 1 again with a new 15-minute life', r === 'ok' && fresh.tries === 1 && fresh.f, JSON.stringify({ r, fresh }));
    });

    // ---------------- G-6 bounded purge (only the gate's own rows are written; real rows are newer, so never among the 20)
    await block(async () => {
      const mine = Array.from({ length: 25 }, key);
      await q(`insert into public.otp_attempts (key_hash, tries, expires_at)
               select decode(t.k, 'hex'), 1, now() - interval '10 years' - (t.o || ' seconds')::interval
                 from unnest($1::text[]) with ordinality as t(k, o)`, [mine]);
      const r = await call(key(), 'claim');
      const left = await q(`select encode(key_hash, 'hex') k from public.otp_attempts where encode(key_hash, 'hex') = any($1::text[])`, [mine]);
      chk('G-6 one claim deletes exactly 20 expired rows of others (25 planted → 5 left)', r === 'ok' && left.length === 5, String(left.length));
      const newest = new Set(mine.slice(0, 5));
      chk('G-6 the oldest expired rows go first (the 5 left are the newest planted)', left.every((x) => newest.has(x.k)), JSON.stringify(left.map((x) => mine.indexOf(x.k))));
      const k2 = key();
      await q(`insert into public.otp_attempts (key_hash, tries, expires_at) values (decode($1, 'hex'), 9, now() - interval '20 years')`, [k2]);
      const r2 = await call(k2, 'claim');
      chk('G-6 the claiming key\'s own expired row is restarted (count 1), not deleted', r2 === 'ok' && (await tries(k2)) === 1);
    });

    // ---------------- G-7 shapes
    await block(async () => {
      const before = (await one(`select count(*)::int n from public.otp_attempts`)).n;
      const bad = [key().slice(1), key().toUpperCase(), key() + '0', 'zz' + key().slice(2), null];
      const got = [];
      for (const b of bad) got.push(await call(b, 'claim'));
      const act = await call(key(), 'drop');
      const nullAct = await call(key(), null);
      const after = (await one(`select count(*)::int n from public.otp_attempts`)).n;
      chk('G-7 bad keys (63 / upper / 65 / non-hex / NULL) and unknown or NULL actions → 22023, nothing written',
        got.every((g) => g === 'ERR 22023') && act === 'ERR 22023' && nullAct === 'ERR 22023' && after === before, JSON.stringify({ got, act, nullAct, before, after }));
    });

    // ---------------- G-8 ledger (after the apply)
    if (!PRE) {
      const sum = crypto.createHash('sha256').update(SQL.replace(/\r\n/g, '\n')).digest('hex');
      const r = await one(`select status, checksum_sha256 from public.schema_migration_ledger where filename = $1`, [FILE]);
      chk('G-8 ledger: APPLIED with the file\'s checksum', r && r.status === 'APPLIED' && r.checksum_sha256 === sum, r ? r.status : 'no row');
    }
  } catch (e) {
    ok = false;
    console.log(`FAIL setup — ${String((e && e.message) || e).slice(0, 300)}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`OTP-ATTEMPT-186-LIVE: ${ok ? 'ALL PASS' : 'FAILED'}${PRE ? ' (--pre: 186 applied inside each rolled-back block)' : ''}${LOCAL ? ` (local :${LOCAL})` : ''}`);
  process.exit(ok ? 0 : 1);
})();
