#!/usr/bin/env node
/**
 * ADMIN-QA-EXCLUDE (migration 152, owner 2026-12-03) — DB gate AS THE REAL ROLES; every block runs in a transaction that
 * is ALWAYS rolled back (withLiveTransaction). Prints counts / booleans only (SAFE-NET masks the rest).
 *   --local=<port>  a throwaway LOCAL PostgreSQL (docs/database/LOCAL_PG_TEST.md); refuses any host but 127.0.0.1
 *   (default)       the project database — ONLY with the owner present
 *   --pre           152 is not applied yet: the block first runs the migration
 *   AQ-1 catalogue: fn_admin_user_counts() exists, SECURITY DEFINER, STABLE, search_path "public, pg_temp", returns
 *        exactly the six count columns; EXECUTE for service_role only (anon / authenticated / PUBLIC: none)
 *   AQ-2 anon and authenticated (a signed-in student's claims) CANNOT execute it: 42501, no row
 *   AQ-3 counts are right and never vacuous: the gate adds its OWN accounts (+ profiles) in the rolled-back transaction —
 *        one QA (mixed case, @Courage-Library.TEST), one real, one look-alike (@courage-library.test.example.invalid, real)
 *        — and as service_role the counts move by exactly qa +1 / real +2 (auth and profiles); the function equals an
 *        independent recount by the QF-3 rule; real = total − qa; on the project database the 4 permanent QA identities
 *        are counted as QA (auth_qa ≥ 4)
 *   AQ-4 rollback 152 (in the transaction): the function is gone
 * Run: node scripts/live/test_admin_qa_exclude.cjs --local=54329 [--pre]   |   node scripts/live/test_admin_qa_exclude.cjs [--pre]
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261203000152_admin_qa_exclude_user_counts.sql'), 'utf8');
const ROLLBACK = fs.readFileSync(path.join(ROOT, 'docs/database/rollback/152_rollback.sql'), 'utf8');
const COLS = ['auth_total', 'auth_qa', 'auth_real', 'profiles_total', 'profiles_qa', 'profiles_real'];

let ok = true;
let n = 0;
const chk = (name, cond, info) => {
  n++;
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' — ' + String(info ?? '').slice(0, 600)}`);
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
  let sp = 0;
  const as = async (role, claims, s, p) => {
    const name = `s${++sp}`;
    await c.query(`SAVEPOINT ${name}`);
    try {
      await c.query(`SET LOCAL ROLE ${role}`);
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
      const r = await c.query(s, p);
      await c.query('RESET ROLE');
      await c.query(`RELEASE SAVEPOINT ${name}`);
      return { code: null, rows: r.rows };
    } catch (e) {
      await c.query(`ROLLBACK TO SAVEPOINT ${name}`);
      await c.query('RESET ROLE');
      return { code: e.code || 'ERR', rows: [] };
    }
  };
  const counts = async () => {
    const r = await as('service_role', { role: 'service_role' }, 'select * from public.fn_admin_user_counts()');
    return r.code ? { err: r.code } : r.rows[0];
  };
  try {
    await withLiveTransaction(c, async () => {
      if (PRE) await c.query(SQL);

      // ---------- AQ-1 catalogue
      const cat = await one(`select p.prosecdef d, p.provolatile v, p.proconfig cfg,
            pg_get_function_result(p.oid) res,
            has_function_privilege('anon', p.oid, 'EXECUTE') anon_x,
            has_function_privilege('authenticated', p.oid, 'EXECUTE') auth_x,
            has_function_privilege('service_role', p.oid, 'EXECUTE') svc_x,
            exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') public_x,
            (select array_agg(distinct r.rolname::text order by r.rolname::text) from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
               join pg_roles r on r.oid = a.grantee where a.privilege_type = 'EXECUTE' and a.grantee <> p.proowner) grantees
          from pg_proc p where p.oid = to_regprocedure('public.fn_admin_user_counts()')`);
      const wantRes = `TABLE(${COLS.map((col) => `${col} integer`).join(', ')})`;
      chk('AQ-1 catalogue: SECURITY DEFINER, STABLE, search_path "public, pg_temp", the six count columns; EXECUTE = service_role only',
        !!cat && cat.d === true && cat.v === 's' && (cat.cfg || []).includes('search_path=public, pg_temp') && cat.res === wantRes
          && !cat.anon_x && !cat.auth_x && !cat.public_x && cat.svc_x && JSON.stringify(cat.grantees) === JSON.stringify(['service_role']),
        JSON.stringify(cat && { d: cat.d, v: cat.v, cfg: cat.cfg, res: cat.res, anon: cat.anon_x, auth: cat.auth_x, pub: cat.public_x, svc: cat.svc_x, grantees: cat.grantees }));

      // ---------- AQ-2 clients cannot execute it
      const sid = (await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), 'aqe-student-' || substr(md5(random()::text), 1, 8) || '@example.invalid', 'authenticated', 'authenticated') returning id::text id`)).id;
      const anon = await as('anon', { role: 'anon' }, 'select * from public.fn_admin_user_counts()');
      const student = await as('authenticated', { sub: sid, role: 'authenticated' }, 'select * from public.fn_admin_user_counts()');
      chk('AQ-2 anon and a signed-in student cannot execute fn_admin_user_counts (42501, no row)',
        anon.code === '42501' && student.code === '42501' && anon.rows.length === 0 && student.rows.length === 0, JSON.stringify({ anon: anon.code, student: student.code }));

      // ---------- AQ-3 counts: own accounts, exact deltas, independent recount
      const before = await counts();
      const tag = (await one(`select substr(md5(random()::text), 1, 8) t`)).t;
      const emails = [`AQE-QA-${tag}@Courage-Library.TEST`, `aqe-real-${tag}@example.invalid`, `aqe-look-${tag}@courage-library.test.example.invalid`];
      for (const e of emails) {
        const id = (await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), $1, 'authenticated', 'authenticated') returning id::text id`, [e])).id;
        await q(`insert into public.user_profiles (id) values ($1) on conflict (id) do nothing`, [id]);
      }
      const after = await counts();
      const recount = await one(`select
            (select count(*) from auth.users)::int auth_total,
            (select count(*) from auth.users where lower(email) like '%@courage-library.test')::int auth_qa,
            (select count(*) from public.user_profiles)::int profiles_total,
            (select count(*) from public.user_profiles p join auth.users u on u.id = p.id where lower(u.email) like '%@courage-library.test')::int profiles_qa`);
      const d = (k) => (after && before && !after.err && !before.err ? after[k] - before[k] : null);
      const consistent = (r) => r && !r.err && r.auth_real === r.auth_total - r.auth_qa && r.profiles_real === r.profiles_total - r.profiles_qa;
      chk('AQ-3 own accounts (QA mixed case, real, look-alike): auth / profiles qa +1, real +2; = an independent recount by the QF-3 rule; real = total − qa'
          + (LOCAL ? '' : '; the 4 permanent QA identities counted as QA'),
        d('auth_qa') === 1 && d('auth_real') === 2 && d('profiles_qa') === 1 && d('profiles_real') === 2 && consistent(before) && consistent(after)
          && after.auth_total === recount.auth_total && after.auth_qa === recount.auth_qa && after.profiles_total === recount.profiles_total && after.profiles_qa === recount.profiles_qa
          && (LOCAL || before.auth_qa >= 4),
        JSON.stringify({ deltas: COLS.map((k) => `${k} ${d(k)}`), beforeQaAtLeast4: before && before.auth_qa >= 4, errors: [before && before.err, after && after.err] }));

      // ---------- AQ-4 rollback 152 drops it
      await c.query(ROLLBACK);
      const gone = await one(`select to_regprocedure('public.fn_admin_user_counts()') is null g`);
      chk('AQ-4 rollback 152 (in the transaction): fn_admin_user_counts is gone', gone.g === true, JSON.stringify(gone));
    });
  } catch (e) {
    chk('ADMIN-QA-EXCLUDE-LIVE ran', false, e.code || e.message);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`\nADMIN-QA-EXCLUDE-LIVE: ${ok ? `${n}/${n} passed` : 'FAILURES'}${PRE ? ' (--pre)' : ''}${LOCAL ? ' (local)' : ''}`);
  process.exit(ok ? 0 : 1);
})();
