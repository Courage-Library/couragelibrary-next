#!/usr/bin/env node
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
/**
 * PRIVACY-185-LIVE (INC-11, owner GO 23 Dec 2026) — the gate of migration 20261223000185_deleted_user_auth_row.sql: the
 * shared "Deleted user" row of 181 has the same WHOLE row shape as every real account, so Supabase Auth can read it.
 *   L-0  ledger: 181 APPLIED; --pre: 185 not applied yet · post: 185 APPLIED
 *   N-1  (--pre / --local) the check bites: BEFORE 185 the row fails the shape check on exactly the 4 token columns
 *   S-1  after 185: no column of auth.users is NULL on the row while no other account is NULL there (whole row; `email`
 *        is the one documented exception — the account has no e-mail); the 4 token columns are '' and email stays NULL
 *   S-2  (--pre / --local) only that row changed: every other account's row is byte-identical before / after
 *   A-1  (post only) Supabase Auth's admin API: listUsers 200 and getUserById(Deleted user) 200 (the INC-11 symptom)
 *   P-1  pure negative controls of the shape rule (NULL token → problem; email NULL → none; no other account → problem)
 * Every write is inside ONE rolled-back transaction (withLiveTransaction). Output: names, states, counts, statuses only.
 * Run: node scripts/live/test_privacy1_185.cjs --pre | --local=<port> | (none = production after the apply)
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { Client } = require('pg');
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
const { shapeOf, shapeProblems, authAdmin } = require(path.join(ROOT, 'scripts/live/_auth-row-shape.cjs'));

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const FILE = '20261223000185_deleted_user_auth_row.sql';
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations', FILE), 'utf8');
const T = 'dead0000-0000-4000-8000-000000000001';
const TOKENS = ['confirmation_token', 'recovery_token', 'email_change_token_new', 'email_change'];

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
  // P-1: the rule itself (no database)
  const col = (name, tomb, n, e, s) => ({ name, tomb, others: { NULL: n, EMPTY: e, SET: s } });
  const pBad = shapeProblems([col('id', 'SET', 0, 0, 3), col('recovery_token', 'NULL', 0, 3, 0)]);
  const pMail = shapeProblems([col('id', 'SET', 0, 0, 3), col('email', 'NULL', 0, 0, 3)]);
  const pAlone = shapeProblems([col('id', 'SET', 0, 0, 0)]);
  const pFine = shapeProblems([col('id', 'SET', 0, 0, 3), col('encrypted_password', 'NULL', 1, 0, 2)]);
  chk('P-1 shape rule: a NULL token never NULL elsewhere → problem; email NULL → allowed; NULL that others share → fine; no other account → problem',
    pBad.length === 1 && /recovery_token/.test(pBad[0]) && pMail.length === 0 && pFine.length === 0 && pAlone.length === 1, JSON.stringify({ pBad, pMail, pAlone, pFine }));

  const c = client();
  await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  try {
    const led = async (f) => (await q(`select count(*)::int n from public.schema_migration_ledger where filename = $1 and status = 'APPLIED'`, [f]))[0].n;
    if (!LOCAL) {
      const a181 = await led('20261221000181_account_deletion.sql');
      const a185 = await led(FILE);
      chk(`L-0 ledger: 181 APPLIED; 185 ${PRE ? 'not applied yet (--pre)' : 'APPLIED'}`, a181 === 1 && (PRE ? a185 === 0 : a185 === 1), JSON.stringify({ a181, a185 }));
      if (!ok) throw new Error('ledger state does not fit this mode');
    }
    const others = async () => (await q(`select md5(coalesce(string_agg(to_jsonb(u)::text, '|' order by id), '')) h, count(*)::int n from auth.users u where id <> $1`, [T]))[0];
    if (PRE || LOCAL) {
      await withLiveTransaction(c, async () => {
        const before = shapeProblems(await shapeOf(q, T));
        const named = TOKENS.every((t) => before.some((p) => p.startsWith(`${t} `))) && before.length === TOKENS.length;
        chk(`N-1 the check bites: before 185 the row fails on exactly the ${TOKENS.length} token columns`, named, JSON.stringify(before));
        const o1 = await others();
        await c.query(SQL);
        const shape = await shapeOf(q, T);
        const after = shapeProblems(shape);
        const st = Object.fromEntries(shape.map((x) => [x.name, x.tomb]));
        chk('S-1 after 185: the whole row has the shape of the other accounts (email the one documented exception); the 4 token columns \'\', email still NULL',
          after.length === 0 && TOKENS.every((t) => st[t] === 'EMPTY') && st.email === 'NULL', JSON.stringify({ after, tokens: TOKENS.map((t) => st[t]), email: st.email }));
        const o2 = await others();
        chk(`S-2 only the Deleted-user row changed: the other ${o1.n} accounts are identical before / after`, o1.h === o2.h && o1.n === o2.n && o1.n > 0, JSON.stringify({ n1: o1.n, n2: o2.n, same: o1.h === o2.h }));
      });
    } else {
      const shape = await shapeOf(q, T);
      const after = shapeProblems(shape);
      const st = Object.fromEntries(shape.map((x) => [x.name, x.tomb]));
      chk('S-1 the whole row has the shape of the other accounts (email the one documented exception); the 4 token columns \'\', email NULL',
        after.length === 0 && TOKENS.every((t) => st[t] === 'EMPTY') && st.email === 'NULL', JSON.stringify({ after, tokens: TOKENS.map((t) => st[t]), email: st.email }));
      const a = await authAdmin(T);
      chk('A-1 Supabase Auth admin API: listUsers 200 and getUserById(Deleted user) 200', a.list === 200 && a.get === 200 && a.listed > 0, JSON.stringify(a));
    }
  } catch (e) {
    chk('PRIVACY-185-LIVE ran without an unexpected error', false, e.message);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(ok ? `PRIVACY-185-LIVE${PRE ? ' (--pre, rolled back)' : LOCAL ? ' (--local, rolled back)' : ''}: ALL PASS` : 'PRIVACY-185-LIVE: FAILED');
  process.exit(ok ? 0 : 1);
})();
