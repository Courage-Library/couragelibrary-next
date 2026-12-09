#!/usr/bin/env node
/**
 * FEEDBACK-1 (migration 156, architect 2026-12-04) — DB gate AS THE REAL ROLES; every block runs in a transaction that
 * is ALWAYS rolled back (withLiveTransaction), so the service-role test row is cleaned up by the rollback. Prints
 * codes / counts / booleans only (SAFE-NET masks the rest).
 *   --local=<port>  a throwaway LOCAL PostgreSQL (docs/database/LOCAL_PG_TEST.md); refuses any host but 127.0.0.1
 *   (default)       the project database — ONLY with the owner present
 *   --pre           156 is not applied yet: the block first runs the migration (without --pre, an absent table is
 *                   reported as "table absent — run with --pre", one FAIL line)
 *   FB-1 catalogue: public.visitor_feedback with exactly the 12 specified columns (types, NOT NULL), RLS ON, ZERO
 *        policies, the 3 indexes, user_id → auth.users ON DELETE SET NULL, no e-mail / name / raw-IP column
 *   FB-2 grants exactly: service_role INSERT + SELECT; anon / authenticated / PUBLIC: nothing
 *   FB-3 anon and authenticated (a signed-in student's claims): SELECT and INSERT → 42501
 *   FB-4 service_role: INSERT of a valid row works and reads back (rolled back = cleaned up)
 *   FB-5 every CHECK holds (service_role): bad source / ref / role / rating / liked / would_use / comment (empty,
 *        blank, 501 chars) / device_hash / ip_hash → 23514 each; a 500-char comment and liked NULL pass
 *   FB-6 service_role UPDATE and DELETE → 42501 (no grant)
 *   FB-7 rollback 156 (in the transaction): refuses (P0001) while rows exist (the gate's own rows); nothing cleared
 *   FB-7L LOCAL ONLY (LIVE-WRITE-SCOPE, owner 2026-12-09): every row deleted (assertLocalThrowaway first), then the
 *        rollback drops the table. Until 2026-12-09 FB-7 deleted every real feedback row on the project database too
 *        (inside the rolled-back transaction)
 * Run: node scripts/live/test_feedback1.cjs [--pre] | --local=<port> [--pre]
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
const { assertLocalThrowaway } = require(path.join(ROOT, 'scripts/live/_local-throwaway.cjs'));

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261204000156_visitor_feedback.sql'), 'utf8');
const ROLLBACK = fs.readFileSync(path.join(ROOT, 'docs/database/rollback/156_rollback.sql'), 'utf8');

const COLUMNS = {
  id: ['uuid', 'NO'],
  source: ['text', 'NO'],
  ref: ['text', 'YES'],
  visitor_role: ['text', 'NO'],
  rating: ['smallint', 'NO'],
  liked: ['text', 'YES'],
  would_use: ['text', 'NO'],
  comment: ['text', 'YES'],
  user_id: ['uuid', 'YES'],
  device_hash: ['text', 'NO'],
  ip_hash: ['text', 'NO'],
  created_at: ['timestamp with time zone', 'NO'],
};
const INDEXES = ['visitor_feedback_device_created_idx', 'visitor_feedback_ip_created_idx', 'visitor_feedback_pkey', 'visitor_feedback_source_created_idx'];
const H = (c) => c.repeat(64);
const VALID = { source: 'ainexus-2026', ref: 'qa', visitor_role: 'STUDENT', rating: 5, liked: 'DESIGN', would_use: 'YES', comment: 'gate row', device_hash: H('a'), ip_hash: H('b') };
const INSERT = 'insert into public.visitor_feedback (source, ref, visitor_role, rating, liked, would_use, comment, device_hash, ip_hash) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id::text id';
const vals = (r) => [r.source, r.ref, r.visitor_role, r.rating, r.liked, r.would_use, r.comment, r.device_hash, r.ip_hash];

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
      return { code: null, rows: r.rows, count: r.rowCount };
    } catch (e) {
      await c.query(`ROLLBACK TO SAVEPOINT ${name}`);
      await c.query('RESET ROLE');
      return { code: e.code || 'ERR', rows: [] };
    }
  };
  const SVC = { role: 'service_role' };
  try {
    await withLiveTransaction(c, async () => {
      const present = (await one(`select to_regclass('public.visitor_feedback') is not null p`)).p;
      if (PRE && present) throw Object.assign(new Error('--pre but public.visitor_feedback already exists (156 applied?) — run without --pre'), { code: 'PRE_BUT_PRESENT' });
      if (!PRE && !present) {
        chk('FB-0 table present', false, 'table absent (156 not applied) — run with --pre');
        return;
      }
      if (PRE) await c.query(SQL);

      // ---------- FB-1 catalogue
      const cols = await q(`select column_name, data_type, is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'visitor_feedback' order by ordinal_position`);
      const colOk = cols.length === Object.keys(COLUMNS).length && cols.every((r) => COLUMNS[r.column_name] && COLUMNS[r.column_name][0] === r.data_type && COLUMNS[r.column_name][1] === r.is_nullable);
      const t = await one(`select c.relrowsecurity rls, c.relforcerowsecurity force,
            (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = 'visitor_feedback') policies,
            (select array_agg(i.relname::text order by i.relname::text) from pg_index x join pg_class i on i.oid = x.indexrelid where x.indrelid = c.oid) idx,
            (select array_agg(f.confdeltype::text) from pg_constraint f where f.conrelid = c.oid and f.contype = 'f' and f.confrelid = 'auth.users'::regclass) fk
          from pg_class c where c.oid = 'public.visitor_feedback'::regclass`);
      const personal = cols.filter((r) => /mail|name|phone|^ip$|ip_addr|address/i.test(r.column_name)).map((r) => r.column_name);
      chk('FB-1 catalogue: the 12 specified columns, RLS ON, zero policies, 3 indexes + pkey, user_id → auth.users ON DELETE SET NULL, no e-mail / name / raw-IP column',
        colOk && t.rls === true && t.policies === 0 && JSON.stringify(t.idx) === JSON.stringify(INDEXES) && JSON.stringify(t.fk) === JSON.stringify(['n']) && personal.length === 0,
        JSON.stringify({ cols: cols.map((r) => `${r.column_name}:${r.data_type}:${r.is_nullable}`), rls: t.rls, policies: t.policies, idx: t.idx, fk: t.fk, personal }));

      // ---------- FB-2 grants exactly
      const g = await q(`select coalesce(r.rolname, 'PUBLIC') grantee, a.privilege_type priv
          from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a left join pg_roles r on r.oid = a.grantee
          where c.oid = 'public.visitor_feedback'::regclass and a.grantee <> c.relowner order by 1, 2`);
      const got = g.map((r) => `${r.grantee}:${r.priv}`);
      chk('FB-2 grants exactly: service_role INSERT + SELECT; anon / authenticated / PUBLIC none', JSON.stringify(got) === JSON.stringify(['service_role:INSERT', 'service_role:SELECT']), JSON.stringify(got));

      // ---------- FB-3 clients get 42501
      const sid = (await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), 'fb1-student-' || substr(md5(random()::text), 1, 8) || '@example.invalid', 'authenticated', 'authenticated') returning id::text id`)).id;
      const STU = { sub: sid, role: 'authenticated' };
      const r3 = {
        anonSelect: (await as('anon', { role: 'anon' }, 'select count(*) from public.visitor_feedback')).code,
        anonInsert: (await as('anon', { role: 'anon' }, INSERT, vals(VALID))).code,
        authSelect: (await as('authenticated', STU, 'select count(*) from public.visitor_feedback')).code,
        authInsert: (await as('authenticated', STU, INSERT, vals(VALID))).code,
      };
      chk('FB-3 anon and authenticated: SELECT and INSERT → 42501', Object.values(r3).every((x) => x === '42501'), JSON.stringify(r3));

      // ---------- FB-4 service_role insert + read back
      const ins = await as('service_role', SVC, INSERT, vals(VALID));
      const back = ins.code ? null : await as('service_role', SVC, 'select source, ref, visitor_role, rating, user_id from public.visitor_feedback where id = $1', [ins.rows[0].id]);
      chk('FB-4 service_role INSERT of a valid row works and reads back (removed by the rollback)',
        !ins.code && back && !back.code && back.rows.length === 1 && back.rows[0].source === 'ainexus-2026' && back.rows[0].user_id === null,
        JSON.stringify({ ins: ins.code, back: back && back.code }));

      // ---------- FB-5 every CHECK
      const bad = {
        source: { source: 'other' },
        refUpper: { ref: 'QA' },
        refLong: { ref: 'x'.repeat(33) },
        refDot: { ref: 'a.b' },
        role: { visitor_role: 'student' },
        rating0: { rating: 0 },
        rating6: { rating: 6 },
        liked: { liked: 'OTHER' },
        wouldUse: { would_use: 'yes' },
        commentEmpty: { comment: '' },
        commentBlank: { comment: '   ' },
        comment501: { comment: 'x'.repeat(501) },
        deviceHash: { device_hash: 'A'.repeat(64) },
        deviceShort: { device_hash: 'a'.repeat(63) },
        ipHash: { ip_hash: '127.0.0.1' },
      };
      const codes = {};
      for (const [k, over] of Object.entries(bad)) codes[k] = (await as('service_role', SVC, INSERT, vals({ ...VALID, ...over }))).code;
      const good = {
        comment500: (await as('service_role', SVC, INSERT, vals({ ...VALID, comment: 'y'.repeat(500) }))).code,
        nulls: (await as('service_role', SVC, INSERT, vals({ ...VALID, liked: null, comment: null, ref: null }))).code,
      };
      chk('FB-5 every CHECK rejects its bad value (23514); a 500-char comment and NULL liked / comment / ref pass',
        Object.values(codes).every((x) => x === '23514') && good.comment500 === null && good.nulls === null, JSON.stringify({ codes, good }));

      // ---------- FB-6 no UPDATE / DELETE for service_role
      const upd = await as('service_role', SVC, `update public.visitor_feedback set rating = 1`);
      const del = await as('service_role', SVC, `delete from public.visitor_feedback`);
      chk('FB-6 service_role UPDATE and DELETE → 42501 (no grant)', upd.code === '42501' && del.code === '42501', JSON.stringify({ upd: upd.code, del: del.code }));

      // ---------- FB-7 rollback 156 (LIVE-WRITE-SCOPE, owner 2026-12-09: nothing cleared on the project database)
      const rows = await one(`select count(*)::int n, count(*) filter (where source = $1 and device_hash = $2 and ip_hash = $3)::int own from public.visitor_feedback`, [VALID.source, VALID.device_hash, VALID.ip_hash]);
      await c.query('SAVEPOINT rb_rows');
      let refused = null;
      try {
        await c.query(ROLLBACK);
      } catch (e) {
        refused = e.code || 'ERR';
      }
      await c.query('ROLLBACK TO SAVEPOINT rb_rows');
      chk(`FB-7 rollback 156 (in the transaction): refuses (P0001) while rows exist — ${rows.own} of the gate's own rows (inserted in this block) among ${rows.n}; nothing cleared`,
        refused === 'P0001' && rows.own > 0 && rows.n >= rows.own, JSON.stringify({ refused, rows }));
      // FB-7L (LOCAL ONLY): with no row, the table is gone — deleting every row runs only on a throwaway local copy
      if (LOCAL) {
        await assertLocalThrowaway(q, 'FB-7L');
        await c.query('delete from public.visitor_feedback'); // LOCAL ONLY, inside the rolled-back transaction
        await c.query(ROLLBACK);
        const gone = await one(`select to_regclass('public.visitor_feedback') is null g`);
        chk('FB-7L (local) rollback 156 with no row: the table is gone', gone.g === true, JSON.stringify({ gone: gone.g }));
      } else console.log('INFO FB-7L: the drop path of rollback 156 (every row deleted first) runs only on a throwaway local PostgreSQL (--local=<port>; ROLLBACK-154-LOCAL-PROOF)');
    });
  } catch (e) {
    chk('FEEDBACK-1-LIVE ran', false, e.code || e.message);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`\nFEEDBACK-1-LIVE: ${ok ? `${n}/${n} passed` : 'FAILURES'}${PRE ? ' (--pre)' : ''}${LOCAL ? ' (local)' : ''}`);
  process.exit(ok ? 0 : 1);
})();
