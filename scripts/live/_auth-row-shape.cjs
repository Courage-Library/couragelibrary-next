/**
 * INC-11 (owner 23 Dec 2026) — shared checks for the "Deleted user" row of migration 181 (fixed by 185):
 *   shapeOf(q, id)          the row's WHOLE shape against every other account: for every column of auth.users, its state
 *                           on this row (NULL / EMPTY / SET) and how many other accounts are NULL / EMPTY / SET. Names and
 *                           counts only — never a value.
 *   shapeProblems(shape)    a column NULL on this row while NO other account is NULL there (Supabase Auth reads those as
 *                           plain strings and fails the whole admin user list), except the documented ALLOWED_NULL (email:
 *                           the account has no e-mail by design; Supabase reads email as optional)
 *   authAdmin(id)           the real consumer: Supabase Auth's admin API — listUsers (first page) and getUserById(id) as
 *                           HTTP statuses. Committed rows only (Auth never sees an open transaction): post-apply mode only.
 * Used by PRIVACY-181-LIVE (post-apply) and PRIVACY-185-LIVE. Output: names, states, counts and statuses only.
 */
'use strict';
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const path = require('path');

const ALLOWED_NULL = Object.freeze({ email: 'the Deleted user has no e-mail by design (Supabase reads email as optional, like a phone-only account)' });

async function shapeOf(q, id) {
  const cols = await q(`select column_name, data_type from information_schema.columns where table_schema = 'auth' and table_name = 'users' order by ordinal_position`);
  if (!cols.length) throw new Error('auth.users has no columns visible to this session');
  const out = [];
  for (const { column_name: name, data_type: type } of cols) {
    const k = `"${name.replace(/"/g, '""')}"`;
    const text = type === 'character varying' || type === 'text';
    const st = text ? `case when ${k} is null then 'NULL' when ${k}::text = '' then 'EMPTY' else 'SET' end` : `case when ${k} is null then 'NULL' else 'SET' end`;
    const [r] = await q(`select (select ${st} from auth.users where id = $1) tomb,
        count(*) filter (where id <> $1 and ${st} = 'NULL')::int n, count(*) filter (where id <> $1 and ${st} = 'EMPTY')::int e,
        count(*) filter (where id <> $1 and ${st} = 'SET')::int s from auth.users`, [id]);
    out.push({ name, text, tomb: r.tomb, others: { NULL: r.n, EMPTY: r.e, SET: r.s } });
  }
  return out;
}

/** pure: the problems of a shape (see the header); `others === 0` → nothing to compare with → one problem */
function shapeProblems(shape) {
  const p = [];
  if (!shape.length || shape[0].tomb == null) return ['the Deleted-user row is missing'];
  const others = shape[0].others.NULL + shape[0].others.EMPTY + shape[0].others.SET;
  if (others === 0) return ['no other account to compare the row with'];
  for (const c of shape) {
    if (c.tomb === 'NULL' && c.others.NULL === 0 && !ALLOWED_NULL[c.name]) p.push(`${c.name} NULL here, never NULL on the ${others} other accounts (${c.others.EMPTY} '' / ${c.others.SET} set)`);
  }
  return p;
}

async function authAdmin(id, deps = {}) {
  const ROOT = path.resolve(__dirname, '..', '..');
  const { readEnv } = deps.readEnv ? deps : require(path.join(ROOT, 'scripts/db/_db-env.cjs'));
  const env = readEnv();
  const url = env('NEXT_PUBLIC_SUPABASE_URL');
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) throw new Error('ENV_MISSING: NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
  const { createClient } = deps.supabase || require('@supabase/supabase-js');
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const status = (r) => (r.error ? r.error.status || 'error' : 200);
  const list = await admin.auth.admin.listUsers({ page: 1, perPage: 50 });
  const one = await admin.auth.admin.getUserById(id);
  return { list: status(list), get: status(one), listed: list.error ? null : list.data.users.length };
}

module.exports = { ALLOWED_NULL, shapeOf, shapeProblems, authAdmin };
