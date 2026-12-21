#!/usr/bin/env node
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
/**
 * RBAC-178-LIVE — migration 178 (RBAC-FIX R-A part 1, the team access model) AS THE REAL ROLES. Every write runs inside
 * a rolled-back transaction (withLiveTransaction → safeBegin); stub accounts are @example.invalid and are rolled back
 * with their block. Output is PASS / FAIL lines with booleans and counts only — never an id, e-mail or name.
 *   --pre           178 is NOT applied: each block first runs the migration inside its own rolled-back transaction
 *   (none)          after apply: refuses unless 178 is APPLIED. Blocks that would lock a table the app reads (DDL,
 *                   TRUNCATE, the rollback file) run only with --pre or --local
 *   --local=<port>  a throwaway LOCAL PostgreSQL (docs/database/LOCAL_PG_TEST.md); 127.0.0.1 only
 *   --seed          LOCAL ONLY, before --pre / apply: a fresh local restore has no accounts, so 178's preflight (exactly
 *                   one admin outside the QA test domains, with a verified authenticator) would refuse. Commits 5
 *                   fixture accounts to the LOCAL database: an Owner candidate (admin, verified TOTP factor), a QA
 *                   admin, a QA staff, a faculty account and a student whose user_metadata says role admin.
 *   R-1  objects: 5 tables with RLS on and NO privilege for anon / authenticated / service_role (a select → 42501);
 *        7 SECURITY DEFINER functions (6 authenticated, fn_team_roles_of service_role only), 8 INVOKER helpers with no
 *        client EXECUTE; every one search_path ''
 *   R-2  permission_catalog = lib/auth/permissions.ts PERMISSIONS (key, area, label, owner-only), 61 / 11
 *   R-3  the 5 built-in roles = PRESETS (--pre / --local; the Owner may edit them after apply: then keys + built-in only)
 *   R-4  backfill: one Owner — an admin outside the QA test domains with a verified authenticator; every app_metadata
 *        admin / staff / faculty is the Owner or a member (--pre / --local: exactly the matching preset, nothing else)
 *   R-5  negative controls: user_metadata role admin / owner (account AND token), app_metadata admin without a team row,
 *        a token claiming app_metadata admin, anon, no sub → nothing (no permission, not owner, not team, writers
 *        FORBIDDEN); an Admin-preset member gets no owner-only permission and cannot use the writers
 *   R-6  Owner flows (--pre / --local; a stub is made Owner inside the transaction): create / duplicate / owner-only /
 *        unknown / invalid; assign → the permission works on the next statement; edit → a removed permission is gone on
 *        the next statement; archive → gone, cannot be assigned; restore → back; the Owner cannot be a member; every
 *        change one audit row by the Owner
 *   R-7  revocation as postgres (all modes): a member loses a permission on the next statement when the row goes
 *   R-8  MFA: flag on → aal1 member / Owner get nothing (my_access permissions empty, writers FORBIDDEN), aal2 → yes;
 *        flag off → aal1 yes
 *   R-9  trigger guards: owner-only / retired permission into a role, the Owner as a member, an archived role, team_owner
 *        UPDATE / DELETE (+ TRUNCATE with --pre / --local), catalog delete / owner-only → false / key change, role delete
 *        / key change → refused
 *   R-10 fn_team_roles_of: service_role gets team accounts only; authenticated 42501; 1001 ids → 22023
 *   R-11 the migration refuses to run twice (RBAC_178_PREFLIGHT)
 *   R-12 the rollback file removes every 178 object (--pre / --local, inside the rolled-back transaction)
 * Run: node scripts/live/test_rbac_178.cjs --local=54329 --seed | --local=54329 --pre | --local=54329 | --pre | (none)
 */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction, safeBegin } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
// MFA-FACTOR-REMOVED-SESSION (184, owner 2026-12-21): an AAL2 team token needs a real session row (+ a verified factor);
// the shared helper makes one per account per transaction (QA identities / this transaction's stubs only), rolled back
const AAL2 = require(path.join(ROOT, 'scripts/live/_qa-aal2-session.cjs'));
const { assertLocalThrowaway } = require(path.join(ROOT, 'scripts/live/_local-throwaway.cjs'));

const PRE = process.argv.includes('--pre');
const SEED = process.argv.includes('--seed');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const FULL = PRE || Boolean(LOCAL); // blocks that take table locks or depend on the untouched backfill
const FILE = '20261220000178_team_access_model.sql';
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations', FILE), 'utf8');
const RB_SQL = fs.readFileSync(path.join(ROOT, 'docs/database/rollback/178_rollback.sql'), 'utf8');
// RBAC-FIX 179 (team access switch) builds on 178: once it is applied the catalog holds its 2 keys, fn_has_permission is
// also executable by anon (policies TO public), and the rollback chain is 179's rollback first, then 178's
const RB179_SQL = fs.readFileSync(path.join(ROOT, 'docs/database/rollback/179_rollback.sql'), 'utf8');
const KEYS_179 = ['exams.branding', 'system.branding'];
let AT179 = false;
const QA_DOMAINS_RX = '@(courage-library\\.test|example\\.test|couragelibrary\\.internal)$';

function loadPermissions() {
  const out = ts.transpileModule(fs.readFileSync(path.join(ROOT, 'lib/auth/permissions.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', out)(require, mod, mod.exports);
  return mod.exports;
}
const { PERMISSIONS, PRESETS } = loadPermissions();

const TABLES = ['permission_catalog', 'team_roles', 'team_role_permissions', 'team_members', 'team_owner'];
const DEFINER = { fn_is_owner: 'authenticated', fn_has_permission: 'authenticated', fn_my_access: 'authenticated', fn_team_role_save: 'authenticated',
  fn_team_role_archive: 'authenticated', fn_team_member_set: 'authenticated', fn_team_roles_of: 'service_role' };
const INVOKER = ['fn_team__guard_catalog', 'fn_team__guard_role_permission', 'fn_team__guard_role', 'fn_team__guard_member', 'fn_team__guard_owner',
  'fn_team__mfa_ok', 'fn_team__audit', 'fn_team__role_snapshot'];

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

/** --seed: LOCAL ONLY. Fixture accounts committed to the throwaway local database so 178's preflight can pass. */
async function seed(c) {
  if (!LOCAL) throw new Error('--seed is LOCAL ONLY (--local=<port>)');
  const [n] = (await c.query(`select count(*)::int n from auth.users`)).rows;
  const [fx] = (await c.query(`select count(*)::int n from auth.users where email like 'rbac178-%'`)).rows;
  if (n.n > 0 && n.n === fx.n) { console.log(`RBAC-178 seed: already seeded (${fx.n} fixture accounts, local only)`); return; }
  if (n.n > 0) throw new Error('--seed refused: the local database already holds accounts that are not 178 fixtures');
  await safeBegin(c); // the shared helper (LIVE-LOCK-SAFETY); this transaction COMMITs — LOCAL ONLY
  try {
    // fixture addresses are assembled in SQL from a tag and a reserved test domain (no address literal in the source)
    const add = async (tag, domain, app, umd) => (await c.query(
      `insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data) values (gen_random_uuid(), 'rbac178-' || $1 || chr(64) || $4, 'authenticated', 'authenticated', $2::jsonb, $3::jsonb) returning id`,
      [tag, JSON.stringify(app), JSON.stringify(umd), domain])).rows[0].id;
    const owner = await add('owner', 'example.invalid', { role: 'admin' }, {});
    await add('qa-admin', 'courage-library.test', { role: 'admin' }, {});
    await add('qa-staff', 'courage-library.test', { role: 'staff' }, {});
    await add('faculty', 'example.invalid', { role: 'faculty' }, {});
    await add('student', 'example.invalid', {}, { role: 'admin' });
    await c.query(`insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
                   values (gen_random_uuid(), $1, 'fixture', 'totp', 'verified', now(), now())`, [owner]);
    await c.query('COMMIT');
    console.log('RBAC-178 seed: 5 fixture accounts + 1 verified TOTP factor committed (LOCAL ONLY)');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  }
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
  /** as postgres, expecting an error: returns the error message ('' when the statement succeeded) */
  const refused = async (s, p) => { const r = await run(s, p); return r.ok ? '' : r.msg; };
  const claims = (uid, { aal = 'aal2', app = {}, umd = {} } = {}) => ({ sub: uid, role: 'authenticated', aal, app_metadata: app, user_metadata: umd });
  // 184: an aal2 token (the default) is backed by a real session row of that account in THIS transaction (shared helper)
  const aal2T = AAL2.tracker();
  let aal2Sid = new Map(); // account → its fixture session, for the current transaction only (reset by block())
  const claimsFor = async (uid, o) => {
    const cl = claims(uid, o);
    if (cl.aal !== 'aal2') return cl;
    if (!aal2Sid.has(uid)) aal2Sid.set(uid, (await aal2T.claims(c, { sub: uid })).session_id);
    return { ...cl, session_id: aal2Sid.get(uid) };
  };
  const asU = async (uid, s, p, o) => run(s, p, 'authenticated', await claimsFor(uid, o));
  const svc = (s, p) => run(s, p, 'service_role', { role: 'service_role' });
  const val = (r) => (r.ok ? r.rows[0]?.r : `ERR ${r.code}`);
  const code = (r) => (r.ok ? r.rows[0]?.r?.code : `ERR ${r.code}`);
  const has = (uid, key, o) => asU(uid, `select public.fn_has_permission($1) r`, [key], o).then(val);
  const block = (fn) => withLiveTransaction(c, async () => {
    if (PRE) await c.query(SQL);
    aal2Sid = new Map(); // 184: fixture sessions belong to this transaction only
    await fn();
  });
  const stub = async (tag, app = {}, umd = {}) => (await one(
    `insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data)
     values (gen_random_uuid(), 'rbac178-' || $1 || '-' || substr(md5(random()::text), 1, 8) || '@example.invalid', 'authenticated', 'authenticated', $2::jsonb, $3::jsonb)
     returning id::text id`, [tag, JSON.stringify(app), JSON.stringify(umd)])).id;
  const roleId = async (key) => (await one(`select id::text id from public.team_roles where key = $1`, [key])).id;
  const addMember = async (uid, key) => q(`insert into public.team_members (user_id, role_id) values ($1, $2)`, [uid, await roleId(key)]);
  const setFlag = (on) => q(`insert into public.security_settings (id, admin_mfa_required) values (true, $1)
                             on conflict (id) do update set admin_mfa_required = excluded.admin_mfa_required`, [on]);
  /** --pre / --local only (DDL on team_owner): make a stub the Owner inside the rolled-back transaction */
  const makeOwner = async (uid) => {
    if (!FULL) throw new Error('makeOwner needs --pre or --local');
    if (PRE || LOCAL) await q(`alter table public.team_owner disable trigger trg_team_owner_guard`); // LIVE-GATE-NO-DDL: --pre / --local only
    const [cur] = await q(`select user_id::text u from public.team_owner`);
    await q(`delete from public.team_owner where user_id = $1`, [cur.u]);
    await q(`insert into public.team_owner (user_id) values ($1)`, [uid]);
    if (PRE || LOCAL) await q(`alter table public.team_owner enable trigger trg_team_owner_guard`); // LIVE-GATE-NO-DDL: --pre / --local only
  };

  try {
    if (SEED) { await seed(c); return; }
    const aal2Before = await AAL2.snapshot(c);
    const [led] = await q(`select count(*)::int n from public.schema_migration_ledger where filename = $1 and status = 'APPLIED'`, [FILE]);
    if (PRE && led.n > 0) throw new Error(`--pre refused: ${FILE} is already APPLIED`);
    if (!PRE && led.n === 0) throw new Error(`${FILE} is not applied (use --pre for the pre-apply check)`);
    AT179 = !PRE && (await q(`select count(*)::int n from public.schema_migration_ledger where filename like '%000179_team_access_switch.sql' and status = 'APPLIED'`))[0].n > 0;

    // ---------------- R-1 objects, grants, search_path
    await block(async () => {
      const t = await q(`select c.relname n, c.relrowsecurity rls,
          has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE') a, has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE') u,
          has_table_privilege('service_role', c.oid, 'SELECT,INSERT,UPDATE,DELETE') s
        from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relname = any($1)`, [TABLES]);
      chk('R-1 5 tables: RLS on, no privilege for anon / authenticated / service_role', t.length === 5 && t.every((x) => x.rls && !x.a && !x.u && !x.s), JSON.stringify(t));
      const sid = await stub('r1');
      const bad = [];
      for (const tb of TABLES) {
        for (const [who, r] of [['anon', await run(`select count(*) from public.${tb}`, [], 'anon', { role: 'anon' })],
          ['authenticated', await asU(sid, `select count(*) from public.${tb}`)], ['service_role', await svc(`select count(*) from public.${tb}`)]]) {
          if (r.ok || r.code !== '42501') bad.push(`${tb}/${who}: ${r.ok ? 'readable' : r.code}`);
        }
      }
      chk('R-1 every client role reading a team table → 42501', bad.length === 0, bad.join(', '));
      const f = await q(`select p.proname n, p.prosecdef d, p.proconfig cfg,
          has_function_privilege('anon', p.oid, 'EXECUTE') a, has_function_privilege('authenticated', p.oid, 'EXECUTE') u,
          has_function_privilege('service_role', p.oid, 'EXECUTE') s,
          exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0 and x.privilege_type = 'EXECUTE') pub
        from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = any($1)`, [[...Object.keys(DEFINER), ...INVOKER]]);
      const by = Object.fromEntries(f.map((x) => [x.n, x]));
      const sp = (x) => Array.isArray(x.cfg) && x.cfg.includes('search_path=""');
      const defBad = Object.entries(DEFINER).filter(([n, who]) => {
        const x = by[n];
        return !x || !x.d || !sp(x) || (x.a && !(AT179 && n === 'fn_has_permission')) || x.pub || (who === 'authenticated' ? !x.u : x.u || !x.s);
      }).map(([n]) => n);
      chk('R-1 7 SECURITY DEFINER functions, search_path \'\', 6 authenticated + fn_team_roles_of service_role only, none anon / PUBLIC',
        f.filter((x) => DEFINER[x.n]).length === 7 && defBad.length === 0, defBad.join(', '));
      const invBad = INVOKER.filter((n) => { const x = by[n]; return !x || x.d || !sp(x) || x.a || x.u || x.s || x.pub; });
      chk('R-1 8 INVOKER helpers / triggers: search_path \'\', no EXECUTE for anon / authenticated / service_role / PUBLIC', invBad.length === 0, invBad.join(', '));
      const dup = await one(`select count(*)::int n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = any($1)`, [[...Object.keys(DEFINER), ...INVOKER]]);
      chk('R-1 one signature each (no overloads)', dup.n === 15, dup.n);
    });

    // ---------------- R-2 catalog = code, R-3 presets = code, R-4 backfill
    await block(async () => {
      const cat = await q(`select key, area, label, owner_only, retired_at is not null retired from public.permission_catalog order by key`);
      const want = [...PERMISSIONS].filter((x) => AT179 || !KEYS_179.includes(x.key)).map((x) => ({ key: x.key, area: x.area, label: x.label, owner_only: x.ownerOnly, retired: false })).sort((a, b) => (a.key < b.key ? -1 : 1));
      const diff = want.filter((w, i) => JSON.stringify(w) !== JSON.stringify(cat[i]));
      chk(`R-2 permission_catalog = lib/auth/permissions.ts (${want.length} keys, ${want.filter((w) => w.owner_only).length} owner-only)`,
        cat.length === want.length && diff.length === 0 && want.length === (AT179 ? 63 : 61) && cat.filter((x) => x.owner_only).length === 11, diff.slice(0, 5).map((d) => d.key).join(', '));

      const roles = await q(`select r.key, r.name, r.builtin, r.archived_at is not null archived,
          coalesce((select array_agg(rp.permission_key order by rp.permission_key) from public.team_role_permissions rp where rp.role_id = r.id), '{}') perms
        from public.team_roles r where r.builtin order by r.key`);
      const keys = roles.map((r) => r.key).join(',');
      chk('R-3 five built-in roles (admin, faculty, moderator, staff, support)', keys === 'admin,faculty,moderator,staff,support', keys);
      if (FULL) {
        const pd = Object.entries(PRESETS).filter(([k, v]) => {
          const r = roles.find((x) => x.key === k);
          // before 179 the presets lack 179's additions (exams.branding / system.branding for admin, tickets.reply for staff)
          const want = [...v.permissions].filter((p) => AT179 || !(KEYS_179.includes(p) || (k === 'staff' && p === 'tickets.reply'))).sort();
          return !r || r.name !== v.name || r.archived || JSON.stringify(r.perms) !== JSON.stringify(want);
        }).map(([k]) => k);
        chk('R-3 every preset = PRESETS (name + permissions; admin = every assignable key)', pd.length === 0 && roles.find((r) => r.key === 'admin').perms.length === (AT179 ? 52 : 50), pd.join(', '));
      }

      const o = await one(`select count(*)::int n,
          bool_and(u.raw_app_meta_data ->> 'role' = 'admin') admin,
          bool_and(lower(coalesce(u.email, '')) !~ $1) not_qa,
          bool_and(exists (select 1 from auth.mfa_factors f where f.user_id = u.id and f.status::text = 'verified' and f.factor_type::text = 'totp')) totp
        from public.team_owner t join auth.users u on u.id = t.user_id`, [QA_DOMAINS_RX]);
      chk('R-4 exactly one Owner: an app_metadata admin outside the QA test domains with a verified authenticator', o.n === 1 && o.admin && o.not_qa && o.totp, JSON.stringify(o));
      const m = await one(`select
          count(*) filter (where not exists (select 1 from public.team_owner t where t.user_id = u.id)
                             and not exists (select 1 from public.team_members tm where tm.user_id = u.id))::int uncovered,
          count(*) filter (where exists (select 1 from public.team_members tm join public.team_roles r on r.id = tm.role_id
                                          where tm.user_id = u.id and r.key = u.raw_app_meta_data ->> 'role'))::int matched,
          count(*)::int holders
        from auth.users u where u.raw_app_meta_data ->> 'role' in ('admin', 'staff', 'faculty')`);
      chk('R-4 every app_metadata admin / staff / faculty is the Owner or a team member', m.uncovered === 0 && m.holders >= 1, JSON.stringify(m));
      if (FULL) {
        const x = await one(`select (select count(*)::int from public.team_members) members,
            (select count(*)::int from (select user_id from public.team_members group by user_id having count(*) > 1) d) multi,
            (select count(*)::int from public.team_members tm join auth.users u on u.id = tm.user_id join public.team_roles r on r.id = tm.role_id
              where r.key is distinct from u.raw_app_meta_data ->> 'role') mismatched`);
        chk('R-4 backfill exact: members = role holders less the Owner, one preset each, the preset of their app_metadata role',
          x.members === m.holders - 1 && x.multi === 0 && x.mismatched === 0 && m.matched === m.holders - 1, JSON.stringify({ ...x, holders: m.holders }));
        // the log is append-only: a rollback keeps the row, so a re-apply adds one more — the NEWEST must match today
        const au = await one(`select (select count(*)::int from public.admin_audit_logs where action_type = 'TEAM_BACKFILL') n,
            (actor_id is null and actor_email = 'migration-178') a,
            ((new_value ->> 'admin')::int + (new_value ->> 'staff')::int + (new_value ->> 'faculty')::int = $1 and (new_value ->> 'owner')::int = 1) c
          from public.admin_audit_logs where action_type = 'TEAM_BACKFILL' order by created_at desc, id desc limit 1`, [m.holders - 1]);
        chk('R-4 TEAM_BACKFILL audit row by the migration (the newest; one per apply), counts matching', au && au.n >= 1 && au.a && au.c, JSON.stringify(au));
      }
    });

    // ---------------- R-5 negative controls
    await block(async () => {
      await setFlag(true);
      const um = await stub('r5-um', {}, { role: 'admin' });
      const uo = await stub('r5-uo', {}, { role: 'owner' });
      const am = await stub('r5-am', { role: 'admin' }, {});
      const st = await stub('r5-st', { role: 'staff' }, {});
      const probe = async (uid, o) => ({
        q: await has(uid, 'questions.view', o), pay: await has(uid, 'payments.view', o), dash: await has(uid, 'team.dashboard', o),
        own: val(await asU(uid, `select public.fn_is_owner() r`, [], o)),
        acc: val(await asU(uid, `select public.fn_my_access() r`, [], o)),
        save: code(await asU(uid, `select public.fn_team_role_save(null, 'rbac178_x', 'RBAC178 X', null, array['tickets.view']) r`, [], o)),
        set: code(await asU(uid, `select public.fn_team_member_set($1::uuid, '{}'::uuid[]) r`, [uid], o)),
      });
      const nothing = (p) => p.q === false && p.pay === false && p.dash === false && p.own === false && p.acc && p.acc.is_team === false && p.acc.is_owner === false
        && Array.isArray(p.acc.permissions) && p.acc.permissions.length === 0 && p.save === 'FORBIDDEN' && p.set === 'FORBIDDEN';
      const cases = [
        ['user_metadata role admin (account + token)', um, { umd: { role: 'admin' } }],
        ['user_metadata role owner (account + token)', uo, { umd: { role: 'owner' } }],
        ['app_metadata admin, no team row', am, { app: { role: 'admin' } }],
        ['app_metadata staff, no team row', st, { app: { role: 'staff' } }],
        ['a token claiming app_metadata admin + user_metadata owner', um, { app: { role: 'admin' }, umd: { role: 'owner' } }],
      ];
      for (const [n, uid, o] of cases) {
        const p = await probe(uid, o);
        chk(`R-5 ${n} → nothing (no permission, not owner, not team, writers FORBIDDEN)`, nothing(p), JSON.stringify({ ...p, acc: p.acc && { is_team: p.acc.is_team, n: (p.acc.permissions || []).length } }));
      }
      const an = await run(`select public.fn_has_permission('questions.view') r`, [], 'anon', { role: 'anon' });
      const an2 = await run(`select public.fn_my_access() r`, [], 'anon', { role: 'anon' });
      // 179: anon may evaluate fn_has_permission (4 policies apply TO public) — it answers false; fn_my_access stays 42501
      chk(AT179 ? 'R-5 anon: fn_has_permission → false (179), fn_my_access → 42501' : 'R-5 anon cannot execute the checks (42501)',
        (AT179 ? an.ok && an.rows[0].r === false : !an.ok && an.code === '42501') && !an2.ok && an2.code === '42501', JSON.stringify({ an, an2 }));
      const nos = await run(`select public.fn_has_permission('questions.view') r, public.fn_is_owner() o`, [], 'authenticated', { role: 'authenticated', aal: 'aal2' });
      chk('R-5 authenticated without a sub → false', nos.ok && nos.rows[0].r === false && nos.rows[0].o === false, JSON.stringify(nos));

      const ad = await stub('r5-admin', { role: 'admin' }, {});
      await addMember(ad, 'admin');
      const owners = await q(`select key from public.permission_catalog where owner_only order by key`);
      const got = [];
      for (const { key } of owners) if (await has(ad, key)) got.push(key);
      const qv = await has(ad, 'questions.view');
      const acc = val(await asU(ad, `select public.fn_my_access() r`));
      const adminN = (await one(`select count(*)::int n from public.team_role_permissions where role_id = $1`, [await roleId('admin')])).n;
      const w = [code(await asU(ad, `select public.fn_team_role_save(null, 'rbac178_y', 'RBAC178 Y', null, array['tickets.view']) r`)),
        code(await asU(ad, `select public.fn_team_role_archive($1::uuid, true) r`, [await roleId('support')])),
        code(await asU(ad, `select public.fn_team_member_set($1::uuid, '{}'::uuid[]) r`, [ad]))];
      chk('R-5 Admin-preset member: assignable permissions yes, NONE of the 11 owner-only, writers FORBIDDEN',
        qv === true && got.length === 0 && owners.length === 11 && acc.is_team === true && acc.is_owner === false && acc.permissions.length === adminN && w.every((x) => x === 'FORBIDDEN'),
        JSON.stringify({ qv, got, n: acc.permissions && acc.permissions.length, w }));
      const unk = await has(ad, 'nope.nope');
      const nul = await has(ad, null);
      chk('R-5 an unknown or null key → false', unk === false && nul === false, JSON.stringify({ unk, nul }));
    });

    // ---------------- R-6 Owner flows (a stub Owner; --pre / --local only)
    if (FULL) {
      await block(async () => {
        await setFlag(true);
        const o = await stub('r6-owner', { role: 'admin' }, {});
        const m = await stub('r6-member', {}, {});
        await makeOwner(o);
        const as = (s, p) => asU(o, s, p);
        const save = (id, key, name, desc, perms) => as(`select public.fn_team_role_save($1::uuid, $2, $3, $4, $5::text[]) r`, [id, key, name, desc, perms]);
        const own = val(await as(`select public.fn_is_owner() r`));
        const acc = val(await as(`select public.fn_my_access() r`));
        const pay = await has(o, 'payments.view');
        chk(`R-6 the Owner: fn_is_owner, every catalog permission (${AT179 ? 63 : 61}, owner-only included)`, own === true && pay === true && acc.is_owner === true && acc.permissions.length === (AT179 ? 63 : 61), JSON.stringify({ own, pay, n: acc.permissions && acc.permissions.length }));
        const c1 = val(await save(null, 'rbac178_gate', 'RBAC178 Gate Role', null, ['tickets.view', 'feedback.view']));
        const rid = c1 && c1.role_id;
        const bad = {
          dupName: code(await save(null, 'rbac178_other', 'rbac178 gate role', null, [])),
          dupKey: code(await save(null, 'rbac178_gate', 'Another Name', null, [])),
          ownerOnly: code(await save(null, 'rbac178_p', 'RBAC178 Pay', null, ['payments.view'])),
          ownerOnlyEdit: code(await save(rid, null, 'RBAC178 Gate Role', null, ['tickets.view', 'pro.grant'])),
          unknown: code(await save(null, 'rbac178_u', 'RBAC178 Unknown', null, ['nope.nope'])),
          shortName: code(await save(null, 'rbac178_s', 'x', null, [])),
          ownerKey: code(await save(null, 'owner', 'Owner Two', null, [])),
          nullPerm: code(await save(null, 'rbac178_n', 'RBAC178 Null', null, [null])),
          keyChange: code(await save(rid, 'rbac178_renamed', 'RBAC178 Gate Role', null, [])),
          missing: code(await save('00000000-0000-4000-8000-000000000000', null, 'RBAC178 Missing', null, [])),
        };
        chk('R-6 create → CREATED; duplicate name / key, owner-only, unknown, invalid, key change, missing → refused codes',
          c1 && c1.code === 'CREATED' && bad.dupName === 'DUPLICATE' && bad.dupKey === 'DUPLICATE' && bad.ownerOnly === 'OWNER_ONLY_PERMISSION' && bad.ownerOnlyEdit === 'OWNER_ONLY_PERMISSION'
          && bad.unknown === 'UNKNOWN_PERMISSION' && bad.shortName === 'INVALID_INPUT' && bad.ownerKey === 'INVALID_INPUT' && bad.nullPerm === 'INVALID_INPUT'
          && bad.keyChange === 'INVALID_INPUT' && bad.missing === 'NOT_FOUND', JSON.stringify({ c1: c1 && c1.code, ...bad }));
        const before = await has(m, 'tickets.view');
        const s1 = code(await as(`select public.fn_team_member_set($1::uuid, array[$2::uuid]) r`, [m, rid]));
        const after = [await has(m, 'tickets.view'), await has(m, 'feedback.view')];
        const s1b = code(await as(`select public.fn_team_member_set($1::uuid, array[$2::uuid]) r`, [m, rid]));
        chk('R-6 assign → SAVED, the permissions work on the next statement; the same again → UNCHANGED', before === false && s1 === 'SAVED' && after.every((x) => x === true) && s1b === 'UNCHANGED', JSON.stringify({ before, s1, after, s1b }));
        const e1 = code(await save(rid, null, 'RBAC178 Gate Role', 'edited', ['tickets.view']));
        const e1b = code(await save(rid, null, 'RBAC178 Gate Role', 'edited', ['tickets.view']));
        const afterEdit = [await has(m, 'tickets.view'), await has(m, 'feedback.view')];
        chk('R-6 edit → SAVED (UNCHANGED when nothing changes); a removed permission is gone on the next statement', e1 === 'SAVED' && e1b === 'UNCHANGED' && afterEdit[0] === true && afterEdit[1] === false, JSON.stringify({ e1, e1b, afterEdit }));
        const a1 = code(await as(`select public.fn_team_role_archive($1::uuid, true) r`, [rid]));
        const archived = [await has(m, 'tickets.view'), val(await asU(m, `select public.fn_my_access() r`))];
        const reassign = code(await as(`select public.fn_team_member_set($1::uuid, array[$2::uuid]) r`, [await stub('r6-other'), rid]));
        const editArchived = code(await save(rid, null, 'RBAC178 Gate Role', null, ['tickets.view']));
        const a2 = code(await as(`select public.fn_team_role_archive($1::uuid, false) r`, [rid]));
        const restored = await has(m, 'tickets.view');
        chk('R-6 archive → ARCHIVED, the member loses it on the next statement, cannot be assigned or edited; restore → RESTORED, back',
          a1 === 'ARCHIVED' && archived[0] === false && archived[1].is_team === false && reassign === 'INVALID_ROLE' && editArchived === 'ARCHIVED' && a2 === 'RESTORED' && restored === true,
          JSON.stringify({ a1, archived: [archived[0], archived[1] && archived[1].is_team], reassign, editArchived, a2, restored }));
        const isOwner = code(await as(`select public.fn_team_member_set($1::uuid, array[$2::uuid]) r`, [o, rid]));
        const nf = code(await as(`select public.fn_team_member_set('00000000-0000-4000-8000-000000000000'::uuid, '{}'::uuid[]) r`));
        const s0 = code(await as(`select public.fn_team_member_set($1::uuid, '{}'::uuid[]) r`, [m]));
        const gone = await has(m, 'tickets.view');
        chk('R-6 the Owner as a member → IS_OWNER; unknown account → NOT_FOUND; remove all roles → SAVED, nothing left', isOwner === 'IS_OWNER' && nf === 'NOT_FOUND' && s0 === 'SAVED' && gone === false, JSON.stringify({ isOwner, nf, s0, gone }));
        const au = await q(`select action_type t, count(*)::int n, bool_and(actor_email <> 'unknown') e from public.admin_audit_logs where actor_id = $1 group by 1 order by 1`, [o]);
        const auMap = Object.fromEntries(au.map((x) => [x.t, x.n]));
        chk('R-6 every change one audit row by the Owner (create 1, update 1, archive 1, restore 1, member set 2), none for refusals',
          JSON.stringify(auMap) === JSON.stringify({ TEAM_MEMBER_SET: 2, TEAM_ROLE_ARCHIVE: 1, TEAM_ROLE_CREATE: 1, TEAM_ROLE_RESTORE: 1, TEAM_ROLE_UPDATE: 1 }) && au.every((x) => x.e), JSON.stringify(auMap));
        const by = await one(`select bool_and(granted_by = $1) g from public.team_role_permissions where role_id = $2`, [o, rid]);
        chk('R-6 granted_by records the Owner', by.g === true, JSON.stringify(by));
      });
    }

    // ---------------- R-7 revocation by row (all modes) + R-8 MFA
    await block(async () => {
      const m = await stub('r7-member', {}, {});
      await addMember(m, 'staff');
      await setFlag(false);
      const yes = await has(m, 'questions.view');
      await q(`delete from public.team_role_permissions where role_id = $1 and permission_key = 'questions.view'`, [await roleId('staff')]);
      const noPerm = await has(m, 'questions.view');
      await q(`delete from public.team_members where user_id = $1`, [m]);
      const noRole = await has(m, 'team.dashboard');
      chk('R-7 revocation: a permission taken from the role, then the membership removed → gone on the next statement', yes === true && noPerm === false && noRole === false, JSON.stringify({ yes, noPerm, noRole }));

      const s = await stub('r8-member', {}, {});
      await addMember(s, 'support');
      const r = {};
      await setFlag(true);
      r.onA1 = await has(s, 'tickets.view', { aal: 'aal1' });
      r.onA1acc = val(await asU(s, `select public.fn_my_access() r`, [], { aal: 'aal1' }));
      r.onA2 = await has(s, 'tickets.view'); // aal2 (the default): a real session row (184)
      r.noAal = await has(s, 'tickets.view', { aal: null });
      await setFlag(false);
      r.offA1 = await has(s, 'tickets.view', { aal: 'aal1' });
      chk('R-8 MFA flag on: aal1 / no aal → nothing (my_access permissions empty, mfa_ok false), aal2 → yes; flag off: aal1 → yes',
        r.onA1 === false && r.onA1acc.permissions.length === 0 && r.onA1acc.mfa_ok === false && r.onA1acc.mfa_required === true && r.onA1acc.is_team === true
        && r.onA2 === true && r.noAal === false && r.offA1 === true, JSON.stringify({ ...r, onA1acc: { n: r.onA1acc.permissions.length, mfa_ok: r.onA1acc.mfa_ok } }));
      if (FULL) {
        const o = await stub('r8-owner', { role: 'admin' }, {});
        await makeOwner(o);
        await setFlag(true);
        const a1 = { own: val(await asU(o, `select public.fn_is_owner() r`, [], { aal: 'aal1' })), pay: await has(o, 'payments.view', { aal: 'aal1' }),
          save: code(await asU(o, `select public.fn_team_role_save(null, 'rbac178_m', 'RBAC178 MFA', null, '{}') r`, [], { aal: 'aal1' })) };
        const a2 = val(await asU(o, `select public.fn_is_owner() r`)); // aal2 (the default): a real session row (184)
        await setFlag(false);
        const off = val(await asU(o, `select public.fn_is_owner() r`, [], { aal: 'aal1' }));
        chk('R-8 Owner with the flag on: aal1 → not owner, no permission, writers FORBIDDEN; aal2 → owner; flag off: aal1 → owner',
          a1.own === false && a1.pay === false && a1.save === 'FORBIDDEN' && a2 === true && off === true, JSON.stringify({ a1, a2, off }));
      }
    });

    // ---------------- R-9 trigger guards (as postgres)
    await block(async () => {
      const staff = await roleId('staff');
      const support = await roleId('support');
      const [own] = await q(`select user_id::text u from public.team_owner`);
      const tmp = (await one(`insert into public.team_roles (key, name) values ('rbac178_arch', 'RBAC178 Archived') returning id::text id`)).id;
      await q(`update public.team_roles set archived_at = now() where id = $1`, [tmp]);
      const x = await stub('r9', {}, {});
      const RK = 'zz_rbac_test.retired';
      await q(`insert into public.permission_catalog (key, area, label) values ($1, 'system', 'RBAC178 retired test')`, [RK]);
      await q(`update public.permission_catalog set retired_at = now() where key = $1`, [RK]);
      const g = {
        ownerOnly: await refused(`insert into public.team_role_permissions (role_id, permission_key) values ($1, 'payments.view')`, [staff]),
        ownerOnlyUpd: await refused(`update public.team_role_permissions set permission_key = 'pro.grant' where role_id = $1 and permission_key = $2`, [staff, 'tickets.view']),
        retired: await refused(`insert into public.team_role_permissions (role_id, permission_key) values ($1, $2)`, [staff, RK]),
        ownerMember: await refused(`insert into public.team_members (user_id, role_id) values ($1, $2)`, [own.u, support]),
        archivedRole: await refused(`insert into public.team_members (user_id, role_id) values ($1, $2)`, [x, tmp]),
        ownerUpd: await refused(`update public.team_owner set set_at = now() where user_id = $1`, [own.u]),
        ownerDel: await refused(`delete from public.team_owner where user_id = $1`, [own.u]),
        ownerIns: await refused(`insert into public.team_owner (singleton, user_id) values (true, $1)`, [x]),
        catDel: await refused(`delete from public.permission_catalog where key = $1`, [RK]),
        catOwnerOnly: await refused(`update public.permission_catalog set owner_only = false where key = $1`, ['payments.view']),
        catKey: await refused(`update public.permission_catalog set key = 'zz_rbac_test.renamed' where key = $1`, [RK]),
        roleDel: await refused(`delete from public.team_roles where id = $1`, [tmp]),
        roleKey: await refused(`update public.team_roles set key = 'rbac178_new' where id = $1`, [staff]),
        builtin: await refused(`update public.team_roles set builtin = false where id = $1`, [staff]),
        ownerRoleKey: await refused(`insert into public.team_roles (key, name) values ('owner', 'Owner Role')`),
      };
      if (LOCAL) {
        await assertLocalThrowaway(q, 'R-9 TRUNCATE probe'); // LIVE-WRITE-SCOPE: a table-wide statement runs only on a throwaway local copy
        if (LOCAL) g.ownerTrunc = await refused('truncate public.team_owner'); // LOCAL ONLY, refused by the trigger, inside the rolled-back transaction
      }
      const want = { ownerOnly: 'TEAM_OWNER_ONLY_PERMISSION', ownerOnlyUpd: 'TEAM_OWNER_ONLY_PERMISSION', retired: 'TEAM_OWNER_ONLY_PERMISSION', ownerMember: 'TEAM_OWNER_NOT_MEMBER',
        archivedRole: 'TEAM_ROLE_ARCHIVED', ownerUpd: 'TEAM_OWNER_FIXED', ownerDel: 'TEAM_OWNER_FIXED', ownerIns: 'team_owner_pkey', catDel: 'TEAM_CATALOG_IMMUTABLE',
        catOwnerOnly: 'TEAM_CATALOG_IMMUTABLE', catKey: 'TEAM_CATALOG_IMMUTABLE', roleDel: 'TEAM_ROLE_IMMUTABLE', roleKey: 'TEAM_ROLE_IMMUTABLE', builtin: 'TEAM_ROLE_IMMUTABLE',
        ownerRoleKey: 'team_roles_key_check', ...(LOCAL ? { ownerTrunc: 'TEAM_OWNER_FIXED' } : {}) };
      const miss = Object.entries(want).filter(([k, w]) => !String(g[k]).includes(w)).map(([k]) => `${k}: ${g[k] ? g[k].slice(0, 80) : 'ALLOWED'}`);
      chk(`R-9 trigger / constraint guards refuse all ${Object.keys(want).length} forbidden changes`, miss.length === 0, miss.join(' | '));
      const trg = await q(`select t.tgname n, t.tgtype ty, t.tgenabled e from pg_trigger t where not t.tgisinternal and t.tgrelid = any(array['public.permission_catalog', 'public.team_roles', 'public.team_role_permissions', 'public.team_members', 'public.team_owner']::regclass[])`);
      const tby = Object.fromEntries(trg.map((x) => [x.n, x]));
      const tru = tby.trg_team_owner_no_truncate;
      chk('R-9 all 6 guard triggers present and enabled; team_owner has a BEFORE TRUNCATE guard (every mode)', trg.length === 6 && trg.every((x) => x.e === 'O') && tru && (tru.ty & 32) === 32 && (tru.ty & 2) === 2,
        JSON.stringify(trg.map((x) => [x.n, x.ty, x.e])));
    });

    // ---------------- R-10 the service-role read
    await block(async () => {
      const a = await stub('r10-a', {}, {});
      const b = await stub('r10-b', {}, {});
      await addMember(a, 'staff');
      await addMember(a, 'moderator');
      const [own] = await q(`select user_id::text u from public.team_owner`);
      const r = await svc(`select user_id::text u, is_owner, role_keys from public.fn_team_roles_of($1::uuid[])`, [[a, b, own.u, a]]);
      const rows = r.ok ? r.rows : [];
      const ra = rows.find((x) => x.u === a);
      const ro = rows.find((x) => x.u === own.u);
      chk('R-10 service_role: team accounts only (member roles sorted, the Owner flagged), a non-team account absent, duplicates once',
        r.ok && rows.length === 2 && ra && !ra.is_owner && JSON.stringify(ra.role_keys) === '["moderator","staff"]' && ro && ro.is_owner === true && !rows.some((x) => x.u === b),
        JSON.stringify(r.ok ? rows.map((x) => ({ owner: x.is_owner, roles: x.role_keys })) : r));
      const au = await asU(a, `select * from public.fn_team_roles_of(array[$1::uuid])`, [a]);
      const big = await svc(`select * from public.fn_team_roles_of(array(select gen_random_uuid() from generate_series(1, 1001)))`);
      const empty = await svc(`select count(*)::int n from public.fn_team_roles_of('{}'::uuid[])`);
      chk('R-10 authenticated → 42501; 1001 ids → 22023; none → no rows', !au.ok && au.code === '42501' && !big.ok && big.code === '22023' && empty.ok && empty.rows[0].n === 0, JSON.stringify({ au: au.code, big: big.code, empty: empty.ok && empty.rows[0].n }));
    });

    // ---------------- R-11 refuses a second run; R-12 the rollback file
    await block(async () => {
      const again = await refused(SQL);
      chk('R-11 the migration refuses to run twice (RBAC_178_PREFLIGHT, nothing changed)', /RBAC_178_PREFLIGHT/.test(again), again.slice(0, 200));
      if (FULL) {
        const auBefore = await one(`select count(*)::int n from public.admin_audit_logs where action_type like 'TEAM_%'`);
        const rb = await run(AT179 ? RB179_SQL + '\n' + RB_SQL : RB_SQL); // the chain: 179's rollback first
        const left = await one(`select
            (select count(*)::int from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relname = any($1)) t,
            (select count(*)::int from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = any($2)) f`, [TABLES, [...Object.keys(DEFINER), ...INVOKER]]);
        const auAfter = await one(`select count(*)::int n from public.admin_audit_logs where action_type like 'TEAM_%'`);
        chk('R-12 the rollback file removes every 178 table and function; the audit rows stay (append-only)', rb.ok && left.t === 0 && left.f === 0 && auAfter.n === auBefore.n && auBefore.n >= 1,
          JSON.stringify({ rb: rb.ok || rb.msg, ...left, au: [auBefore.n, auAfter.n] }));
        const again2 = await run(SQL);
        chk('R-12 after the rollback the migration applies again', again2.ok, again2.msg);
      }
    });
    const aal2Left = await AAL2.afterRun(c, aal2Before, aal2T, { exact: Boolean(LOCAL) });
    chk('AAL2-FIXTURE after the run: no fixture session / factor row left; the QA accounts\' factor count (and, --local, session count) unchanged', !aal2Left, aal2Left);
  } catch (e) {
    ok = false;
    console.log(`FAIL RBAC-178-LIVE aborted — ${String(e.message || e).slice(0, 600)}`);
  } finally {
    await c.end().catch(() => {});
  }
  if (SEED) process.exit(ok ? 0 : 1);
  console.log(`RBAC-178-LIVE: ${ok ? 'ALL PASS' : 'FAILED'}${PRE ? ' (--pre: 178 applied inside each rolled-back block)' : ''}${LOCAL ? ` (local :${LOCAL})` : ''}`);
  process.exit(ok ? 0 : 1);
})();
