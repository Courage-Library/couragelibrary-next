#!/usr/bin/env node
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
/**
 * RBAC-180-LIVE — migration 180 (RBAC-RB, the Owner-only reads behind Settings › Team & roles) AS THE REAL ROLES. Every
 * block runs inside a rolled-back transaction (withLiveTransaction → safeBegin); stub accounts are @example.invalid (or
 * a QA test domain where the check needs one) and go with their block. Output: PASS / FAIL lines with booleans and counts
 * only — never an id, e-mail or name.
 * 184 (team MFA rule, flag on): every aal2 token is backed by a real session row of that account in THIS transaction —
 * the shared helper scripts/live/_qa-aal2-session.cjs (fixture accounts of this transaction only; the after-run check at
 * the end). The real Owner is never impersonated: the Owner blocks make a stub the Owner inside the rolled-back
 * transaction (--pre / --local only, as RBAC-178-LIVE R-6); after apply on the project database they are skipped.
 *   --pre           180 is NOT applied: each block first runs the migration inside its own rolled-back transaction
 *   (none)          after apply: refuses unless 180 is APPLIED; R-1, the non-Owner refusals of R-2, R-7's Admin read, R-8
 *   --local=<port>  a throwaway LOCAL PostgreSQL (docs/database/LOCAL_PG_TEST.md); 127.0.0.1 only; every block
 *   --project-mode  LOCAL ONLY, after apply: the (none) branch on the local copy (no stub Owner)
 *   R-1 objects: 2 SECURITY DEFINER functions, search_path '', EXECUTE authenticated only (not anon / service_role /
 *       PUBLIC), one signature each
 *   R-2 refused callers (negative controls, both functions): anon and service_role → 42501; a student, a user_metadata
 *       admin, an app_metadata admin claim without a team row, a Staff preset member, an Admin preset member and the
 *       Owner at aal1 with the MFA flag on → FORBIDDEN, nothing else in the answer (the Owner rows: --pre / --local)
 *   R-3 the Owner's overview = the tables: catalog (keys + owner-only), every role (permissions, member count, archived,
 *       preset), the Owner first then every member (role ids), including a member whose only role is archived
 *   R-4 no e-mail: every email_masked is 2 chars + •••• + @domain (or ••••); no team account's full address anywhere in
 *       the answer; a stub member's mask is exact
 *   R-5 find_account reasons: OK (also with upper case + spaces) → id; ALREADY_MEMBER (also a QA account that is a
 *       member) → id; IS_OWNER, TEST_ACCOUNT, EMAIL_NOT_VERIFIED, BLOCKED → no id; deleted / unknown / one character
 *       short / an `_` in place of a character → NOT_FOUND; a bare local part, `%` or `*` → INVALID_INPUT; keys only
 *       ok / reason / user_id (and never an address)
 *   R-6 the page's write path as the Owner: find → add (Staff) → change (Admin preset) → remove, each one
 *       TEAM_MEMBER_SET audit row by the Owner; the Owner as a target → IS_OWNER; an archived role → INVALID_ROLE; an
 *       owner-only permission in a role → OWNER_ONLY_PERMISSION; create → archive a role, each audited
 *   R-7 the Activity read: the Owner reads the TEAM_* audit rows (179 rules); an Admin preset member reads none
 *   R-8 the migration refuses to run twice (RBAC_180_PREFLIGHT); --pre / --local: the rollback file removes both
 *       functions and the migration applies again
 *   (R-3 .. R-6 and R-7's Owner read: --pre / --local only — they need a stub Owner)
 *   AAL2-FIXTURE after the run: no fixture session / factor row left; the QA accounts' factor count unchanged
 * Run: node scripts/live/test_rbac_180.cjs --local=54329 --pre | --local=54329 [--project-mode] | --pre | (none)
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
const AAL2 = require(path.join(ROOT, 'scripts/live/_qa-aal2-session.cjs'));

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
// --project-mode (LOCAL ONLY): run the after-apply branch the project database / CI runs (no stub Owner) on the local copy
const PROJECT_MODE = process.argv.includes('--project-mode');
if (PROJECT_MODE && (!LOCAL || PRE)) { console.log('FAIL --project-mode is LOCAL ONLY and after apply (--local=<port>, no --pre)'); process.exit(1); }
const FULL = PRE || (Boolean(LOCAL) && !PROJECT_MODE);
const FILE = '20261220000180_team_overview_read.sql';
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations', FILE), 'utf8');
const RB_SQL = fs.readFileSync(path.join(ROOT, 'docs/database/rollback/180_rollback.sql'), 'utf8');
const FNS = ['fn_team_overview', 'fn_team_find_account'];
const FIXTURE_DOMAIN = 'example.invalid'; // a reserved fixture domain the AAL2 helper accepts
const MASK = /^[^@\u2022]{1,2}\u2022{4}@[^@\s]+$|^\u2022{4}$/;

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
  const val = (r) => (r.ok ? r.rows[0]?.r : { err: r.code });
  const overview = (uid, o) => asU(uid, `select public.fn_team_overview() r`, [], o).then(val);
  const find = (uid, email, o) => asU(uid, `select public.fn_team_find_account($1) r`, [email], o).then(val);
  const block = (fn) => withLiveTransaction(c, async () => {
    if (PRE) await c.query(SQL);
    aal2Sid = new Map(); // 184: fixture sessions belong to this transaction only
    await fn();
  });
  const tag = () => Math.random().toString(36).slice(2, 10);
  /** a stub account inside the rolled-back block; returns { id, email } (the address stays in this process, never printed) */
  const stub = async (label, { domain = FIXTURE_DOMAIN, verified = true, app = {}, umd = {}, banned = false, deleted = false } = {}) => {
    const email = `rbac180-${label}-${tag()}@${domain}`;
    const r = await one(`insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data, email_confirmed_at, banned_until, deleted_at)
        values (gen_random_uuid(), $1, 'authenticated', 'authenticated', $2::jsonb, $3::jsonb, case when $4 then now() end,
                case when $5 then now() + interval '1 day' end, case when $6 then now() end) returning id::text id`,
    [email, JSON.stringify(app), JSON.stringify(umd), verified, banned, deleted]);
    return { id: r.id, email };
  };
  const roleId = async (key) => (await one(`select id::text id from public.team_roles where key = $1`, [key])).id;
  const addMember = async (uid, key) => q(`insert into public.team_members (user_id, role_id) values ($1, $2)`, [uid, await roleId(key)]);
  const setFlag = (on) => q(`insert into public.security_settings (id, admin_mfa_required) values (true, $1)
                             on conflict (id) do update set admin_mfa_required = excluded.admin_mfa_required`, [on]);
  /** --pre / --local only (DDL on team_owner): a stub becomes the Owner inside the rolled-back transaction; returns its id */
  const ownerId = async () => {
    if (!FULL) throw new Error('a stub Owner needs --pre or --local');
    const o = await stub('owner', { app: { role: 'admin' } });
    if (PRE || LOCAL) await q(`alter table public.team_owner disable trigger trg_team_owner_guard`); // LIVE-GATE-NO-DDL: --pre / --local only
    const [cur] = await q(`select user_id::text u from public.team_owner limit 1`); // a local copy has none
    if (cur) await q(`delete from public.team_owner where user_id = $1`, [cur.u]);
    await q(`insert into public.team_owner (user_id) values ($1)`, [o.id]);
    if (PRE || LOCAL) await q(`alter table public.team_owner enable trigger trg_team_owner_guard`); // LIVE-GATE-NO-DDL: --pre / --local only
    return o.id;
  };

  try {
    const aal2Before = await AAL2.snapshot(c);
    const [led] = await q(`select count(*)::int n from public.schema_migration_ledger where filename = $1 and status = 'APPLIED'`, [FILE]);
    if (PRE && led.n > 0) throw new Error(`--pre refused: ${FILE} is already APPLIED`);
    if (!PRE && led.n === 0) throw new Error(`${FILE} is not applied (use --pre for the pre-apply check)`);
    const [own] = await q(`select count(*)::int n from public.team_owner`);
    if (!LOCAL && own.n !== 1) throw new Error('no Owner row on the project database');

    // ---------------- R-1 objects and grants
    await block(async () => {
      const f = await q(`select p.proname n, p.prosecdef d, p.proconfig cfg, pg_get_function_identity_arguments(p.oid) a,
          has_function_privilege('anon', p.oid, 'EXECUTE') an, has_function_privilege('authenticated', p.oid, 'EXECUTE') au,
          has_function_privilege('service_role', p.oid, 'EXECUTE') sv,
          exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0 and x.privilege_type = 'EXECUTE') pub
        from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = any($1)`, [FNS]);
      const bad = f.filter((x) => !x.d || !(Array.isArray(x.cfg) && x.cfg.includes('search_path=""')) || x.an || !x.au || x.sv || x.pub).map((x) => x.n);
      const args = f.map((x) => `${x.n}(${x.a})`).sort().join(', ');
      chk('R-1 2 SECURITY DEFINER functions, search_path \'\', EXECUTE authenticated only, one signature each',
        f.length === 2 && bad.length === 0 && args === 'fn_team_find_account(p_email text), fn_team_overview()', JSON.stringify({ n: f.length, bad, args }));
    });

    // ---------------- R-2 refused callers (negative controls)
    await block(async () => {
      const target = await stub('r2-target');
      const results = {};
      const anonOv = await run(`select public.fn_team_overview() r`, [], 'anon', { role: 'anon' });
      const anonFi = await run(`select public.fn_team_find_account($1) r`, [target.email], 'anon', { role: 'anon' });
      results['anon'] = !anonOv.ok && anonOv.code === '42501' && !anonFi.ok && anonFi.code === '42501';
      const svOv = await run(`select public.fn_team_overview() r`, [], 'service_role', { role: 'service_role' });
      const svFi = await run(`select public.fn_team_find_account($1) r`, [target.email], 'service_role', { role: 'service_role' });
      results['service_role'] = !svOv.ok && svOv.code === '42501' && !svFi.ok && svFi.code === '42501';
      const forbidden = (r) => r && r.ok === false && r.code === 'FORBIDDEN' && Object.keys(r).length === 2;
      const both = async (uid, o) => forbidden(await overview(uid, o)) && forbidden(await find(uid, target.email, o));
      const student = await stub('r2-student');
      results['student'] = await both(student.id);
      const umd = await stub('r2-umd', { umd: { role: 'admin' } });
      results['user_metadata admin'] = await both(umd.id, { umd: { role: 'owner' } });
      const app = await stub('r2-app', { app: { role: 'admin' } });
      results['app_metadata admin'] = await both(app.id, { app: { role: 'admin' } });
      const staff = await stub('r2-staff');
      await addMember(staff.id, 'staff');
      results['Staff preset'] = await both(staff.id);
      const admin = await stub('r2-admin');
      await addMember(admin.id, 'admin');
      results['Admin preset'] = await both(admin.id);
      if (FULL) {
        const o = await ownerId();
        await setFlag(true);
        results['Owner at aal1'] = await both(o, { aal: 'aal1' });
        results['Owner at aal2 (control: allowed)'] = (await overview(o)).ok === true;
      }
      const miss = Object.entries(results).filter(([, v]) => !v).map(([k]) => k);
      chk(`R-2 refused: anon + service_role → 42501; student, user_metadata admin, app_metadata admin claim, Staff preset, Admin preset${FULL ? ', Owner at aal1' : ''} → FORBIDDEN (${Object.keys(results).length - (FULL ? 1 : 0)} callers${FULL ? ' + 1 control' : ''})`,
        miss.length === 0, miss.join(', '));
    });

    // ---------------- R-3 the overview = the tables; R-4 no e-mail (a stub Owner: --pre / --local only)
    if (FULL) await block(async () => {
      const m1 = await stub('r3-member');
      await addMember(m1.id, 'staff');
      await addMember(m1.id, 'moderator');
      const arch = await stub('r3-archived');
      const [ar] = await q(`insert into public.team_roles (key, name) values ('rbac180_' || $1, 'RBAC 180 probe ' || $1) returning id::text id`, [tag()]);
      await q(`insert into public.team_members (user_id, role_id) values ($1, $2)`, [arch.id, ar.id]);
      await q(`update public.team_roles set archived_at = now() where id = $1`, [ar.id]);
      const o = await ownerId();
      const r = await overview(o);
      const cat = await q(`select key, owner_only from public.permission_catalog where retired_at is null order by key`);
      const roles = await q(`select r.id::text id, r.key, r.builtin, r.archived_at is not null archived,
          coalesce((select array_agg(rp.permission_key order by rp.permission_key) from public.team_role_permissions rp where rp.role_id = r.id), '{}') perms,
          (select count(*)::int from public.team_members m where m.role_id = r.id) members from public.team_roles r order by r.key`);
      const members = await q(`select user_id::text u, array_agg(role_id::text order by role_id) roles from public.team_members group by user_id`);
      const gotCat = (r.catalog || []).map((x) => [x.key, x.owner_only]).sort();
      const catOk = JSON.stringify(gotCat) === JSON.stringify(cat.map((x) => [x.key, x.owner_only]));
      const gotRoles = Object.fromEntries((r.roles || []).map((x) => [x.id, x]));
      const roleBad = roles.filter((x) => { const g = gotRoles[x.id]; return !g || g.key !== x.key || g.builtin !== x.builtin || g.archived !== x.archived || JSON.stringify(g.permissions) !== JSON.stringify(x.perms) || g.member_count !== x.members; }).length;
      const people = r.people || [];
      const byId = Object.fromEntries(people.map((x) => [x.user_id, x]));
      const memBad = members.filter((x) => !byId[x.u] || byId[x.u].is_owner || JSON.stringify([...byId[x.u].role_ids].sort()) !== JSON.stringify([...x.roles].sort())).length;
      chk('R-3 the Owner\'s overview = the tables: catalog, every role (permissions, member count, archived, preset), the Owner first, every member with role ids (an archived-role-only member included)',
        r.ok === true && catOk && roleBad === 0 && (r.roles || []).length === roles.length && people[0]?.user_id === o && people[0]?.is_owner === true
          && people.length === Math.min(500, members.length + 1) && memBad === 0 && byId[arch.id]?.role_ids?.length === 1 && gotRoles[ar.id]?.archived === true,
        JSON.stringify({ ok: r.ok, catOk, roleBad, roles: [(r.roles || []).length, roles.length], people: [people.length, members.length + 1], memBad }));

      const emails = await q(`select lower(email) e from auth.users where id = any($1::uuid[]) and email is not null`, [people.map((x) => x.user_id)]);
      const text = JSON.stringify(r).toLowerCase();
      const leaked = emails.filter((x) => text.includes(x.e)).length;
      const badMask = people.filter((x) => typeof x.email_masked !== 'string' || !MASK.test(x.email_masked)).length;
      const keys = [...new Set(people.flatMap((x) => Object.keys(x)))].sort().join(',');
      chk('R-4 no e-mail: every address masked (2 chars + •••• + @domain), no team account\'s address anywhere in the answer, the stub\'s mask exact, no other address key',
        leaked === 0 && badMask === 0 && byId[m1.id]?.email_masked === `rb\u2022\u2022\u2022\u2022@${FIXTURE_DOMAIN}`
          && keys === 'email_masked,email_verified,is_owner,last_sign_in_at,member_since,mfa_on,name,role_ids,test_account,user_id',
        JSON.stringify({ leaked, badMask, keys }));
    });

    // ---------------- R-5 find_account reasons (a stub Owner: --pre / --local only)
    if (FULL) await block(async () => {
      const o = await ownerId();
      const okA = await stub('r5-ok');
      const unv = await stub('r5-unverified', { verified: false });
      const qa = await stub('r5-qa', { domain: 'courage-library.test' });
      const qaM = await stub('r5-qamember', { domain: 'example.test' });
      await addMember(qaM.id, 'staff');
      const mem = await stub('r5-member');
      await addMember(mem.id, 'support');
      const ban = await stub('r5-banned', { banned: true });
      const del = await stub('r5-deleted', { deleted: true });
      const [oe] = await q(`select email e from auth.users where id = $1`, [o]);
      const [local] = okA.email.split('@');
      const cases = [
        ['OK', okA.email, 'OK', okA.id],
        ['OK upper case + spaces', `  ${okA.email.toUpperCase()} `, 'OK', okA.id],
        ['ALREADY_MEMBER', mem.email, 'ALREADY_MEMBER', mem.id],
        ['ALREADY_MEMBER QA account', qaM.email, 'ALREADY_MEMBER', qaM.id],
        ['IS_OWNER', oe.e, 'IS_OWNER', null],
        ['TEST_ACCOUNT', qa.email, 'TEST_ACCOUNT', null],
        ['EMAIL_NOT_VERIFIED', unv.email, 'EMAIL_NOT_VERIFIED', null],
        ['BLOCKED', ban.email, 'BLOCKED', null],
        ['deleted → NOT_FOUND', del.email, 'NOT_FOUND', null],
        ['unknown → NOT_FOUND', `rbac180-none-${tag()}@${FIXTURE_DOMAIN}`, 'NOT_FOUND', null],
        ['one character short → NOT_FOUND', `${local.slice(0, -1)}@${FIXTURE_DOMAIN}`, 'NOT_FOUND', null],
        ['_ wildcard → NOT_FOUND', `${local.slice(0, -1)}_@${FIXTURE_DOMAIN}`, 'NOT_FOUND', null],
        ['bare local part → INVALID_INPUT', local, 'INVALID', null],
        ['% → INVALID_INPUT', '%@example.org', 'INVALID', null],
        ['* → INVALID_INPUT', `${local.slice(0, 4)}*@${FIXTURE_DOMAIN}`, 'INVALID', null],
      ];
      const bad = [];
      for (const [name, email, want, id] of cases) {
        const r = await find(o, email);
        const keys = Object.keys(r || {}).sort().join(',');
        const good = want === 'INVALID'
          ? r.ok === false && r.code === 'INVALID_INPUT' && keys === 'code,ok'
          : r.ok === true && r.reason === want && (r.user_id ?? null) === id && keys === 'ok,reason,user_id' && !JSON.stringify(r).includes('@');
        if (!good) bad.push(`${name}: ${JSON.stringify({ ok: r.ok, reason: r.reason || r.code, id: r.user_id ? (r.user_id === id ? 'match' : 'other') : null, keys })}`);
      }
      chk(`R-5 find_account: ${cases.length} cases (exact match only; id only for OK / ALREADY_MEMBER; keys ok / reason / user_id)`, bad.length === 0, bad.join(' | '));
    });

    // ---------------- R-6 the page's write path as the Owner; R-7 the Activity read (a stub Owner: --pre / --local only)
    if (FULL) await block(async () => {
      const o = await ownerId();
      const acct = await stub('r6-new');
      const before = await one(`select count(*)::int n from public.admin_audit_logs where action_type like 'TEAM_%'`);
      const steps = {};
      const f = await find(o, acct.email);
      steps.find = f.reason === 'OK' && f.user_id === acct.id;
      const set = (ids) => asU(o, `select public.fn_team_member_set($1::uuid, $2::uuid[]) r`, [f.user_id, ids]).then(val);
      steps.add = (await set([await roleId('staff')])).code === 'SAVED';
      const ov1 = await overview(o);
      steps.addShown = JSON.stringify(ov1.people.find((x) => x.user_id === acct.id)?.role_ids) === JSON.stringify([await roleId('staff')]);
      steps.change = (await set([await roleId('admin')])).code === 'SAVED';
      steps.remove = (await set([])).code === 'SAVED';
      steps.removedGone = !(await overview(o)).people.some((x) => x.user_id === acct.id);
      const au = await q(`select actor_id::text a, target_id t from public.admin_audit_logs where action_type = 'TEAM_MEMBER_SET' and target_id = $1 order by created_at`, [acct.id]);
      steps.audit3 = au.length === 3 && au.every((x) => x.a === o);
      steps.ownerTarget = (await asU(o, `select public.fn_team_member_set($1::uuid, $2::uuid[]) r`, [o, [await roleId('staff')]]).then(val)).code === 'IS_OWNER';
      const save = (id, key, name, perms) => asU(o, `select public.fn_team_role_save($1::uuid, $2, $3, null, $4::text[]) r`, [id, key, name, perms]).then(val);
      const k = `rbac180_${tag()}`;
      const created = await save(null, k, `RBAC 180 ${k}`, ['questions.view']);
      steps.create = created.code === 'CREATED';
      steps.ownerOnly = (await save(created.role_id, null, `RBAC 180 ${k}`, ['questions.view', 'roles.manage'])).code === 'OWNER_ONLY_PERMISSION';
      steps.archive = (await asU(o, `select public.fn_team_role_archive($1::uuid, true) r`, [created.role_id]).then(val)).code === 'ARCHIVED';
      steps.archivedRefused = (await set([created.role_id])).code === 'INVALID_ROLE';
      const after = await one(`select count(*)::int n from public.admin_audit_logs where action_type like 'TEAM_%'`);
      steps.auditCount = after.n - before.n === 5; // 3 member changes + create + archive
      const miss = Object.entries(steps).filter(([, v]) => !v).map(([x]) => x);
      chk('R-6 the page\'s write path as the Owner: find → add → change → remove (one audit row each), Owner target IS_OWNER, owner-only permission refused, create + archive audited, archived role refused',
        miss.length === 0, miss.join(', '));

      const ownerRows = await asU(o, `select count(*)::int n from public.admin_audit_logs where action_type like 'TEAM_%' and target_id = $1`, [acct.id]);
      const adm = await stub('r7-admin');
      await addMember(adm.id, 'admin');
      const adminRows = await asU(adm.id, `select count(*)::int n from public.admin_audit_logs where action_type like 'TEAM_%'`);
      chk('R-7 Activity: the Owner reads the TEAM_* audit rows; an Admin preset member reads none',
        ownerRows.ok && ownerRows.rows[0].n === 3 && adminRows.ok && adminRows.rows[0].n === 0, JSON.stringify({ owner: ownerRows.ok ? ownerRows.rows[0].n : ownerRows.code, admin: adminRows.ok ? adminRows.rows[0].n : adminRows.code }));
    });

    // ---------------- R-7 after apply on the project database: an Admin preset member reads no TEAM_* audit row
    if (!FULL) await block(async () => {
      const adm = await stub('r7-admin');
      await addMember(adm.id, 'admin');
      const adminRows = await asU(adm.id, `select count(*)::int n from public.admin_audit_logs where action_type like 'TEAM_%'`);
      chk('R-7 Activity: an Admin preset member reads no TEAM_* audit row (the Owner read: --pre / --local)',
        adminRows.ok && adminRows.rows[0].n === 0, JSON.stringify({ admin: adminRows.ok ? adminRows.rows[0].n : adminRows.code }));
    });

    // ---------------- R-8 refuses a second run; the rollback file
    await block(async () => {
      const again = await run(SQL);
      chk('R-8 the migration refuses to run twice (RBAC_180_PREFLIGHT)', !again.ok && /RBAC_180_PREFLIGHT/.test(again.msg), again.ok ? 'ran' : again.msg.slice(0, 200));
      if (FULL) {
        const rb = await run(RB_SQL);
        const left = await one(`select count(*)::int n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = any($1)`, [FNS]);
        const again2 = await run(SQL);
        chk('R-8 the rollback file removes both functions; the migration applies again', rb.ok && left.n === 0 && again2.ok, JSON.stringify({ rb: rb.ok || rb.msg, left: left.n, re: again2.ok || again2.msg }));
      }
    });
    const aal2Left = await AAL2.afterRun(c, aal2Before, aal2T, { exact: Boolean(LOCAL) });
    chk('AAL2-FIXTURE after the run: no fixture session / factor row left; the QA accounts\' factor count (and, --local, session count) unchanged', !aal2Left, aal2Left);
  } catch (e) {
    ok = false;
    console.log(`FAIL RBAC-180-LIVE aborted — ${String(e.message || e).slice(0, 600)}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`RBAC-180-LIVE: ${ok ? 'ALL PASS' : 'FAILED'}${PRE ? ' (--pre: 180 applied inside each rolled-back block)' : ''}${LOCAL ? ` (local :${LOCAL})` : ''}`);
  process.exit(ok ? 0 : 1);
})();
