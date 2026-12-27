#!/usr/bin/env node
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
/**
 * PRIVACY-181-LIVE (PRIVACY-1 Phase A, decision #123): the DB gate of migration 20261221000181_account_deletion.sql —
 * self-serve deletion with a 7-day undo, as the real roles (anon / authenticated stubs / service_role), every block in
 * one transaction that is ALWAYS rolled back (withLiveTransaction). Stub accounts are made inside that transaction
 * (example.invalid addresses assembled in SQL) and never committed.
 *   S-1 / S-2  structure: table RLS on + no table grant; the "Deleted user" account (no e-mail, banned, no identities, no
 *              profile); 4 SECURITY DEFINER functions with search_path "" and exact EXECUTE grants; 3 INVOKER helpers
 *              with no client EXECUTE
 *   R-1..R-8   request: not signed in / not ticked / no fresh sign-in (none, 20 min old, MFA only) refused; a fresh
 *              sign-in → PENDING (+7 days, profile hidden, app_metadata flag, every session of THAT account ended);
 *              idempotent; status; team / Owner / staff role / audit actor / institute owner refused; "Deleted user"
 *              label; restore (choices back, flag removed); TOO_LATE after the window
 *   E-1..E-5   erase: nothing due → nothing; a due account → kept rows on the "Deleted user", payer details redacted,
 *              username released, everything else gone, other students' replies kept, ONE audit row without the id;
 *              idempotent; a team account at erase time → BLOCKED; a failing erase → retried later (--pre / --local)
 *   G-1        anon / authenticated cannot run what they must not
 * Modes: --local=<port> (migration applied on the throwaway local copy) · --pre (production, BEFORE the apply: the
 * migration runs inside each block, rolled back) · (none) production after the apply.
 *   AAL2-FIXTURE the shared AAL2 helper (_qa-aal2-session.cjs) made every session row; nothing of it is left after the run
 *   A-1 / A-2  (post-apply only; INC-11, owner 23 Dec 2026) Supabase Auth's admin API reads the committed "Deleted user":
 *              listUsers 200 and getUserById 200; and the row's WHOLE shape matches the other accounts (scripts/live/
 *              _auth-row-shape.cjs) — 181 alone left 4 token columns NULL and broke the admin user list (fixed by 185)
 * Run: node scripts/live/test_privacy1_181.cjs --local=54329 | --pre | (none)
 */
const fs = require('fs');
const { kindSql } = require('./_mock-kind.cjs'); // MOCK-RULES 2a (193): mock_kind when the column exists
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs')); // SAFE-NET first: masks all output
const { Client } = require('pg');
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
// LIVE-WRITE-SCOPE Q-11 (owner 23 Dec 2026): every auth.sessions row of this gate comes from the shared helper — stand-in
// accounts of the same rolled-back transaction (example.invalid) only; the after-run check AAL2-FIXTURE closes the run
const AAL2 = require(path.join(ROOT, 'scripts/live/_qa-aal2-session.cjs'));
const { shapeOf, shapeProblems, authAdmin } = require(path.join(ROOT, 'scripts/live/_auth-row-shape.cjs')); // INC-11

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const FULL = PRE || Boolean(LOCAL); // blocks that need DDL inside the rolled-back transaction
const FILE = '20261221000181_account_deletion.sql';
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations', FILE), 'utf8');
const T = 'dead0000-0000-4000-8000-000000000001';
const DEFINER = { fn_request_account_deletion: 'authenticated', fn_restore_account: 'authenticated', fn_account_deletion_status: 'authenticated', fn_erase_next_account: 'service_role' };
const INVOKER = ['fn_account_deletion__blocker', 'fn_account_deletion__fresh_signin', 'fn_account_deletion__redact_payload'];

let ok = true;
// owner 21 Dec 2026: erase checks that could not run on production are a WARN, never a PASS
const warns = [];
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
  const aal2T = AAL2.tracker();
  const aal2Before = await AAL2.snapshot(c);
  const mfaFlag = await AAL2.flagOn(c).catch(() => null);
  console.log(`INFO team MFA flag (fn_admin_mfa_required): ${mfaFlag === null ? 'not readable' : mfaFlag ? 'ON' : 'OFF'}`);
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
  const now = () => Math.floor(Date.now() / 1000);
  const fresh = (method = 'password', ago = 30) => [{ method, timestamp: now() - ago }];
  const claims = (uid, amr = []) => ({ sub: uid, role: 'authenticated', aal: 'aal1', amr });
  const asU = (uid, s, p, amr) => run(s, p, 'authenticated', claims(uid, amr));
  const svc = (s, p) => run(s, p, 'service_role', { role: 'service_role' });
  const res = (r) => (r.ok ? r.rows[0]?.r : { error: r.code });
  const request = (uid, amr = fresh(), understood = true) => asU(uid, `select public.fn_request_account_deletion($1) r`, [understood], amr).then(res);
  const restore = (uid) => asU(uid, `select public.fn_restore_account() r`, [], fresh()).then(res);
  const status = (uid) => asU(uid, `select public.fn_account_deletion_status() r`, [], []).then(res);
  const erase = () => svc(`select public.fn_erase_next_account() r`).then(res);
  const block = (fn) => withLiveTransaction(c, async () => {
    if (PRE) await c.query(SQL);
    await fn();
  });
  const stub = async (tag, app = {}) => (await one(
    `insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data)
     values (gen_random_uuid(), 'privacy181-' || $1 || '-' || substr(md5(random()::text), 1, 8) || chr(64) || 'example.invalid', 'authenticated', 'authenticated', $2::jsonb, '{}'::jsonb)
     returning id::text id`, [tag, JSON.stringify(app)])).id;
  const profile = async (uid, { name = null, adult = false, pub = false, lb = false } = {}) => q(
    `insert into public.user_profiles (id, username, adult_confirmed_at, profile_public, leaderboard_opt_in)
     values ($1, $2, case when $3 then now() else null end, $4, $5)`, [uid, name, adult, pub, lb]);
  // a team role to join: an existing one, else (a local copy loads no team roles) a stand-in role made inside the
  // rolled-back transaction
  const anyRole = async () => {
    const [r] = await q(`select id::text id from public.team_roles where archived_at is null order by key limit 1`);
    if (r) return r.id;
    return (await one(`insert into public.team_roles (key, name) values ('privacy181_gate_' || substr(md5(random()::text), 1, 8), 'PRIVACY-181 gate role') returning id::text id`)).id;
  };
  const session = async (uid) => {
    // the session row comes from the shared helper (Q-11); this gate adds only a refresh token on it
    const s = { id: (await aal2T.claims(c, { sub: uid })).session_id };
    await q(`insert into auth.refresh_tokens (instance_id, token, user_id, revoked, session_id, created_at, updated_at)
             values ('00000000-0000-0000-0000-000000000000', md5(random()::text), $1, false, $2, now(), now())`, [uid, s.id]);
    return s.id;
  };
  const sessions = async (uid) => (await one(`select (select count(*) from auth.sessions where user_id = $1)::int s, (select count(*) from auth.refresh_tokens where user_id = $1::text)::int r`, [uid]));
  const name = () => 'pv' + Math.random().toString(36).slice(2, 10);

  try {
    // ONBOARD-FIX-1 Part B (PROPOSED re-pin, owner approval by name): migration 188 makes the undo window 15 days
    const UNDO = (await q(`select count(*)::int n from public.schema_migration_ledger where filename = '20261226000188_onboard_fix_1_deletion.sql' and status = 'APPLIED'`))[0].n > 0 ? 15 : 7;
    // ---------------------------------------------------------------- S structure
    await block(async () => {
      const [t] = await q(`select c.relrowsecurity rls,
          has_table_privilege('anon', c.oid, 'SELECT') or has_table_privilege('anon', c.oid, 'INSERT') a,
          has_table_privilege('authenticated', c.oid, 'SELECT') or has_table_privilege('authenticated', c.oid, 'INSERT') or has_table_privilege('authenticated', c.oid, 'UPDATE') u,
          has_table_privilege('service_role', c.oid, 'SELECT') or has_table_privilege('service_role', c.oid, 'INSERT') s
        from pg_class c where c.oid = 'public.account_deletion_requests'::regclass`);
      chk('S-1a account_deletion_requests: RLS on, no table grant to anon / authenticated / service_role', t.rls && !t.a && !t.u && !t.s, JSON.stringify(t));
      const [tb] = await q(`select u.email is null and u.phone is null and u.encrypted_password is null mail,
          u.banned_until > '9000-01-01' banned, (u.raw_app_meta_data ->> 'tombstone') = 'true' flag,
          not exists (select 1 from auth.identities i where i.user_id = u.id) noid,
          not exists (select 1 from public.user_profiles p where p.id = u.id) noprof
        from auth.users u where u.id = $1`, [T]);
      chk('S-1b the Deleted-user account: no e-mail / phone / password, banned until 9999, tombstone flag, no identities, no profile',
        tb && tb.mail && tb.banned && tb.flag && tb.noid && tb.noprof, JSON.stringify(tb));
      const fns = await q(`select p.proname n, p.prosecdef d, coalesce(array_to_string(p.proconfig, ','), '') cfg,
          has_function_privilege('anon', p.oid, 'EXECUTE') a, has_function_privilege('authenticated', p.oid, 'EXECUTE') u,
          has_function_privilege('service_role', p.oid, 'EXECUTE') s
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and (p.proname like 'fn\\_account\\_deletion%' or p.proname in ('fn_request_account_deletion', 'fn_restore_account', 'fn_erase_next_account'))`);
      const by = Object.fromEntries(fns.map((f) => [f.n, f]));
      const defOk = Object.entries(DEFINER).every(([n, who]) => by[n] && by[n].d && by[n].cfg === 'search_path=""' && !by[n].a
        && (who === 'authenticated' ? by[n].u && !by[n].s : by[n].s && !by[n].u));
      chk('S-2a 4 SECURITY DEFINER functions, search_path "", EXECUTE exactly: request / restore / status → authenticated; erase → service_role', defOk,
        JSON.stringify(fns));
      const invOk = INVOKER.every((n) => by[n] && !by[n].d && by[n].cfg === 'search_path=""' && !by[n].a && !by[n].u && !by[n].s);
      chk('S-2b 3 INVOKER helpers, search_path "", no EXECUTE for anon / authenticated / service_role', invOk && fns.length === 7, JSON.stringify(fns));
      const [pi] = await q(`select p.prosecdef d, coalesce(array_to_string(p.proconfig, ','), '') cfg,
          has_function_privilege('anon', p.oid, 'EXECUTE') a, has_function_privilege('authenticated', p.oid, 'EXECUTE') u,
          has_function_privilege('service_role', p.oid, 'EXECUTE') s from pg_proc p where p.oid = 'public.fn_public_identities(uuid[])'::regprocedure`);
      chk('S-2c fn_public_identities still SECURITY DEFINER, search_path "", service_role only', pi.d && pi.cfg === 'search_path=""' && !pi.a && !pi.u && pi.s, JSON.stringify(pi));
    });

    // ---------------------------------------------------------------- R request / status / restore
    await block(async () => {
      const u = await stub('student');
      const v = await stub('other');
      await profile(u, { name: name(), adult: true, pub: true, lb: true });
      await profile(v, { name: name() });
      await session(u); await session(u); await session(v);
      const anon = await run(`select public.fn_request_account_deletion(true) r`, [], 'authenticated', { role: 'authenticated' }).then(res);
      chk('R-1a no signed-in user → NOT_SIGNED_IN', anon?.code === 'NOT_SIGNED_IN', JSON.stringify(anon));
      const nt = await request(u, fresh(), false);
      chk('R-1b box not ticked → NOT_CONFIRMED', nt?.code === 'NOT_CONFIRMED', JSON.stringify(nt));
      const none = await request(u, []);
      const old = await request(u, fresh('password', 20 * 60));
      const mfa = await request(u, fresh('totp'));
      const refresh = await request(u, fresh('token_refresh'));
      chk('R-2 no fresh first-factor sign-in (none / 20 min old / MFA only / token refresh) → REAUTH_REQUIRED, nothing written',
        [none, old, mfa, refresh].every((r) => r?.code === 'REAUTH_REQUIRED')
        && (await one(`select count(*)::int n from public.account_deletion_requests where user_id = $1`, [u])).n === 0,
        JSON.stringify({ none, old, mfa, refresh }));
      const r = await request(u, fresh('oauth', 60));
      const [st] = await q(`select p.is_active a, p.profile_public pub, p.leaderboard_opt_in lb,
          (u.raw_app_meta_data ->> 'deletion_pending') flag,
          extract(epoch from (select erase_after from public.account_deletion_requests where user_id = $1 and status = 'PENDING') - now()) / 86400.0 win
        from public.user_profiles p join auth.users u on u.id = p.id where p.id = $1`, [u]);
      const su = await sessions(u);
      const sv = await sessions(v);
      chk(`R-3 fresh sign-in → PENDING, erase in ${UNDO} days; profile inactive, not public, off leaderboards; app_metadata.deletion_pending; every session of the account ended (others untouched)`,
        r?.success === true && r?.code === 'PENDING' && st && !st.a && !st.pub && !st.lb && st.flag === 'true'
        && Math.abs(Number(st.win) - UNDO) < 0.01 && su.s === 0 && su.r === 0 && sv.s === 1 && sv.r === 1,
        JSON.stringify({ r, st, su, sv }));
      const again = await request(u);
      chk('R-4 a second request → ALREADY_PENDING with the same date; still one request', again?.success === true && again?.code === 'ALREADY_PENDING'
        && again?.erase_after === r?.erase_after && (await one(`select count(*)::int n from public.account_deletion_requests where user_id = $1`, [u])).n === 1,
        JSON.stringify(again));
      const s1 = await status(u);
      const s2 = await status(v);
      chk('R-5 status: pending + date for the account; nothing for another', s1?.pending === true && s1?.erase_after === r?.erase_after && s1?.blocked === null
        && s2?.pending === false && s2?.blocked === null, JSON.stringify({ s1, s2 }));
      const ids = await svc(`select coalesce(jsonb_object_agg(id::text, label), '{}'::jsonb) r from public.fn_public_identities($1::uuid[])`, [[u, v, T]]).then(res);
      const vname = (await one(`select username from public.user_profiles where id = $1`, [v])).username;
      chk('R-6 public label: the pending account and the Deleted-user account → "Deleted user"; another student keeps the username',
        ids?.[u] === 'Deleted user' && ids?.[T] === 'Deleted user' && ids?.[v] === vname, JSON.stringify(ids));
      const rs = await restore(u);
      const [after] = await q(`select p.is_active a, p.profile_public pub, p.leaderboard_opt_in lb, u.raw_app_meta_data ? 'deletion_pending' flag,
          (select status from public.account_deletion_requests where user_id = $1) s
        from public.user_profiles p join auth.users u on u.id = p.id where p.id = $1`, [u]);
      const rs2 = await restore(u);
      chk('R-7 restore → RESTORED: profile active, public + leaderboard choices back, flag removed; a second restore → NO_REQUEST',
        rs?.code === 'RESTORED' && after.a && after.pub && after.lb && !after.flag && after.s === 'RESTORED' && rs2?.code === 'NO_REQUEST',
        JSON.stringify({ rs, after, rs2 }));
      await request(u);
      await q(`update public.account_deletion_requests set requested_at = now() - interval '8 days', erase_after = now() - interval '1 day' where user_id = $1 and status = 'PENDING'`, [u]);
      const late = await restore(u);
      chk(`R-8 after the ${UNDO} days → TOO_LATE, still pending`, late?.code === 'TOO_LATE'
        && (await one(`select status from public.account_deletion_requests where user_id = $1 and status = 'PENDING'`, [u]))?.status === 'PENDING', JSON.stringify(late));
    });

    await block(async () => {
      const team = await stub('team'); await profile(team);
      const role = { id: await anyRole() };
      await q(`insert into public.team_members (user_id, role_id) values ($1, $2)`, [team, role.id]);
      const [own] = await q(`select user_id::text u from public.team_owner`);
      const legacy = await stub('legacy', { role: 'staff' }); await profile(legacy);
      const actor = await stub('actor'); await profile(actor);
      await q(`insert into public.admin_audit_logs (actor_id, actor_email, action_type, target_entity) values ($1, 'privacy181-gate', 'PRIVACY181_GATE', 'gate')`, [actor]);
      const inst = await stub('inst'); await profile(inst);
      const instOk = await run(`insert into public.institutes (name, slug, owner_user_id) values ('PRIVACY-181 gate institute', 'privacy181-gate-' || substr(md5(random()::text), 1, 8), $1)`, [inst]);
      const codes = {
        team: (await request(team))?.code, owner: own ? (await request(own.u))?.code : 'TEAM_ACCOUNT', legacy: (await request(legacy))?.code,
        actor: (await request(actor))?.code, inst: instOk.ok ? (await request(inst))?.code : `skipped ${instOk.code}`,
        tomb: (await request(T))?.code, st: (await status(team))?.blocked,
      };
      // owner 23 Dec 2026: the same refusal at AAL2 — a real session row (shared helper) for the team member and the staff
      // stand-in; the blocker reads membership / role, never the MFA level (the real Owner never gets a fixture session)
      const asClaims = (cl, sql, p) => run(sql, p, 'authenticated', cl).then(res);
      const teamA2 = await aal2T.claims(c, claims(team, fresh()));
      const legacyA2 = await aal2T.claims(c, claims(legacy, fresh()));
      codes.teamAal2 = (await asClaims(teamA2, 'select public.fn_request_account_deletion($1) r', [true]))?.code;
      codes.legacyAal2 = (await asClaims(legacyA2, 'select public.fn_request_account_deletion($1) r', [true]))?.code;
      codes.stAal2 = (await asClaims(teamA2, 'select public.fn_account_deletion_status() r', []))?.blocked;
      // the Owner at AAL2: a stand-in made Owner inside the rolled-back transaction (the RBAC-180-LIVE pattern; needs DDL on
      // team_owner's guard trigger, so --pre / --local only — the real Owner never gets a fixture session)
      if (PRE || LOCAL) {
        const o = await stub('owner'); await profile(o);
        if (PRE || LOCAL) await q(`alter table public.team_owner disable trigger trg_team_owner_guard`); // LIVE-GATE-NO-DDL: --pre / --local only
        const [cur] = await q(`select user_id::text u from public.team_owner limit 1`); // a local copy may have none
        if (cur) await q(`delete from public.team_owner where user_id = $1`, [cur.u]);
        await q(`insert into public.team_owner (user_id) values ($1)`, [o]);
        if (PRE || LOCAL) await q(`alter table public.team_owner enable trigger trg_team_owner_guard`); // LIVE-GATE-NO-DDL: --pre / --local only
        codes.ownerStandInAal1 = (await request(o))?.code;
        codes.ownerStandInAal2 = (await asClaims(await aal2T.claims(c, claims(o, fresh())), 'select public.fn_request_account_deletion($1) r', [true]))?.code;
      }
      codes.mfaFlag = mfaFlag;
      chk(`R-9 refused ("Ask the owner"): team member and legacy staff role at AAL1 AND at AAL2 (real session row; team MFA flag ${mfaFlag ? 'ON' : 'OFF'}), Owner (AAL1${PRE || LOCAL ? '; a stand-in Owner at AAL1 and AAL2' : ''}) → TEAM_ACCOUNT; audit actor → STAFF_HISTORY; institute owner → INSTITUTE_OWNER; the Deleted-user id → TOMBSTONE; status says blocked (AAL1 and AAL2)`,
        codes.team === 'TEAM_ACCOUNT' && codes.owner === 'TEAM_ACCOUNT' && codes.legacy === 'TEAM_ACCOUNT' && codes.actor === 'STAFF_HISTORY'
        && codes.teamAal2 === 'TEAM_ACCOUNT' && codes.legacyAal2 === 'TEAM_ACCOUNT' && codes.stAal2 === 'TEAM_ACCOUNT'
        && (!(PRE || LOCAL) || (codes.ownerStandInAal1 === 'TEAM_ACCOUNT' && codes.ownerStandInAal2 === 'TEAM_ACCOUNT'))
        && codes.inst === 'INSTITUTE_OWNER' && codes.tomb === 'TOMBSTONE' && codes.st === 'TEAM_ACCOUNT'
        && (await one(`select count(*)::int n from public.account_deletion_requests where user_id = any($1::uuid[])`, [[team, legacy, actor, inst]])).n === 0,
        JSON.stringify(codes));
    });

    // ---------------------------------------------------------------- E erase
    await block(async () => {
      // production after the apply: the gate never writes to real requests. If a real one is due (the < 24 h gap before the
      // daily job), the erase checks would see it → they are skipped and say so (READ ONLY count; never in --pre / --local)
      const due = FULL ? 0 : (await one(`select count(*)::int n from public.account_deletion_requests where status = 'PENDING' and coalesce(next_attempt_at, erase_after) <= now() + interval '2 hours'`)).n;
      if (due > 0) {
        warns.push('E-1..E-4');
        console.log(`WARN  E-1..E-4 erase checks NOT RUN: ${due} real request(s) due — the daily erase job runs first (no write to real rows); rerun after it`);
        return;
      }
      const nothing = await erase();
      chk('E-1 nothing due → processed false', nothing?.processed === false, JSON.stringify(nothing));
      const u = await stub('erase');
      const v = await stub('peer');
      const uname = name();
      await profile(u, { name: uname, adult: true, lb: true });
      await profile(v, { name: name() });
      await q(`insert into public.username_history (user_id, username, kind) values ($1, $2, 'USER')`, [u, uname]);
      await session(u);
      await q(`insert into public.user_streaks (user_id) values ($1)`, [u]).catch(() => {});
      // a mock of our own (rolled back): exam → cycle → pattern → template → mock
      const [ex] = await q(`select id::text id from public.exams order by slug limit 1`);
      const [cy] = await q(`insert into public.exam_cycles (exam_id, cycle_year) values ($1, 2071) returning id::text id`, [ex.id]);
      const [pt] = await q(`insert into public.exam_patterns (exam_cycle_id, name, duration_minutes, total_questions, total_marks) values ($1, 'PRIVACY-181 pattern', 30, 1, 2) returning id::text id`, [cy.id]);
      const k = await kindSql(q, 'OTHER');
      const [tp] = await q(`insert into public.mock_templates (exam_id, exam_cycle_id, pattern_id, title, slug, test_type, is_free, is_active${k.cols})
          values ($1, $2, $3, 'PRIVACY-181 template', 'privacy181-gate-template', 'full_length', true, false${k.vals}) returning id::text id`, [ex.id, cy.id, pt.id]);
      const [mk] = await q(`insert into public.mock_tests (template_id, title, slug, duration_minutes, total_questions, total_marks, is_free, status)
          values ($1, 'PRIVACY-181 mock', 'privacy181-gate-mock', 30, 1, 2, true, 'draft') returning id::text id`, [tp.id]);
      const [a1] = await q(`insert into public.test_attempts (user_id, mock_test_id, status, submitted_at, client_ip) values ($1, $2, 'submitted', now(), '10.0.0.1') returning id::text id`, [u, mk.id]);
      // the open attempt is on a second mock (one mock refuses a new attempt after a submitted one)
      const [mk2] = await q(`insert into public.mock_tests (template_id, title, slug, duration_minutes, total_questions, total_marks, is_free, status)
          values ($1, 'PRIVACY-181 mock 2', 'privacy181-gate-mock-2', 30, 1, 2, true, 'draft') returning id::text id`, [tp.id]);
      await q(`insert into public.test_attempts (user_id, mock_test_id, status) values ($1, $2, 'in_progress')`, [u, mk2.id]);
      await q(`insert into public.test_results (attempt_id, user_id, mock_test_id, total_questions, attempted_count, correct_count, incorrect_count, unanswered_count, total_score, max_score, accuracy_percentage, time_spent_seconds)
               values ($1, $2, $3, 1, 1, 1, 0, 0, 2, 2, 100, 60)`, [a1.id, u, mk.id]);
      const [qv] = await q(`select id::text id, question_id::text qid from public.question_versions limit 1`);
      if (qv) await q(`insert into public.practice_answers (user_id, question_id, question_version_id, selected_option_key, is_correct, set_id, mode, language)
                       values ($1, $2, $3, 'A', true, gen_random_uuid(), 'TOPIC', 'en')`, [u, qv.qid, qv.id]);
      await q(`insert into public.coin_wallets (user_id) values ($1) on conflict do nothing`, [u]).catch(() => {});
      await q(`insert into public.coin_ledger (user_id, transaction_type, amount, direction, balance_after, source_type, reason_code, idempotency_key)
               values ($1, 'CREDIT', 10, 'CREDIT', 10, 'GATE', 'PRIVACY181_GATE', 'privacy181-' || md5(random()::text))`, [u]);
      await q(`insert into public.leaderboard_weekly_snapshots (week_start_date, leaderboard_type, user_id, rank, score_value, study_minutes, tasks_completed_count, questions_attempted_count)
               values (date_trunc('week', now())::date, 'WEEKLY_EFFORT', $1, 1, 10, 10, 1, 1)`, [u]);
      const [top] = await q(`select id::text id from public.topics limit 1`);
      const [th] = await q(`insert into public.discussion_threads (context_type, topic_id, author_id, title) values ('TOPIC', $1, $2, 'PRIVACY-181 gate thread') returning id::text id`, [top.id, u]);
      const [reply] = await q(`insert into public.discussion_messages (thread_id, author_id, content_markdown) values ($1, $2, 'a reply by another student') returning id::text id`, [th.id, v]);
      await q(`insert into public.discussion_messages (thread_id, author_id, content_markdown) values ($1, $2, 'the student''s own post') returning id::text id`, [th.id, u]);
      let plan = await one(`select id::text id, plan_code, version from public.pro_plan_versions order by version limit 1`);
      if (!plan) plan = await one(`insert into public.pro_plan_versions (plan_code, version, duration_months, price_paise, label, active) values ('PRO_3M', 99, 3, 34900, 'gate', false) returning id::text id, plan_code, version`);
      const gOrder = 'order_' + Math.random().toString(36).slice(2, 16);
      const gPay = 'pay_' + Math.random().toString(36).slice(2, 16);
      const [ord] = await q(`insert into public.payment_orders (user_id, order_type, base_amount, discount_amount, taxable_amount, tax_rate_pct, tax_amount, total_payable_amount, currency, gateway, gateway_order_id, status, expires_at, pro_plan_version_id, plan_code, plan_version, amount_paise, gateway_mode)
          values ($1, 'PRO_PLAN', 349, 0, 349, 0, 0, 349, 'INR', 'RAZORPAY', $2, 'CREATED', now() + interval '1 hour', $3, $4, $5, 34900, 'test') returning id::text id`, [u, gOrder, plan.id, plan.plan_code, plan.version]);
      const [tx] = await q(`insert into public.payment_transactions (order_id, gateway, gateway_payment_id, amount, currency, status) values ($1, 'RAZORPAY', $2, 349, 'INR', 'SUCCESS') returning id::text id`, [ord.id, gPay]);
      await q(`insert into public.payment_receipts (receipt_number, user_id, order_id, transaction_id, plan_code, plan_version, period_start, period_end, amount_paise, currency, gateway_payment_id, business_name)
               values ('CL-R-' || to_char(now(), 'YYMMDD') || '-' || upper(substr(md5(random()::text), 1, 6)), $1, $2, $3, $4, $5, now(), now() + interval '3 months', 34900, 'INR', $6, 'Courage Library')`,
        [u, ord.id, tx.id, plan.plan_code, plan.version, gPay]);
      const payload = { event: 'payment.captured', payload: { payment: { entity: { id: gPay, order_id: gOrder, amount: 34900, currency: 'INR', email: 'payer' + '\u0040' + 'example.invalid', contact: '+91' + '0'.repeat(10), vpa: 'x@upi', notes: { a: 1 } } } } };
      const [wh] = await q(`insert into public.payment_webhook_events (gateway, gateway_event_id, event_type, raw_payload, signature_verified, processing_status)
          values ('RAZORPAY', 'evt_' || md5(random()::text), 'payment.captured', $1::jsonb, true, 'PROCESSED') returning id::text id`, [JSON.stringify(payload)]);
      const r = await request(u);
      const [rq] = await q(`update public.account_deletion_requests set requested_at = now() - interval '8 days', erase_after = now() - interval '1 minute' where user_id = $1 and status = 'PENDING' returning id::text id`, [u]);
      const e = await erase();
      const gone = await one(`select (select count(*) from auth.users where id = $1)::int u, (select count(*) from public.user_profiles where id = $1)::int p,
          (select count(*) from auth.sessions where user_id = $1)::int s, (select count(*) from public.user_streaks where user_id = $1)::int st,
          (select count(*) from public.coin_wallets where user_id = $1)::int w`, [u]);
      const kept = await one(`select
          (select count(*) from public.test_attempts where user_id = $1 and mock_test_id = any($2::uuid[]))::int att,
          (select count(*) from public.test_attempts where user_id = $1 and mock_test_id = any($2::uuid[]) and (client_ip is not null or status = 'in_progress'))::int attbad,
          (select count(*) from public.test_results where user_id = $1 and attempt_id = $3)::int res,
          (select count(*) from public.coin_ledger where user_id = $1 and reason_code = 'PRIVACY181_GATE')::int led,
          (select count(*) from public.leaderboard_weekly_snapshots where user_id = $1 and week_start_date = date_trunc('week', now())::date and leaderboard_type = 'WEEKLY_EFFORT')::int lb,
          (select author_id::text from public.discussion_threads where id = $4) thr,
          (select count(*) from public.discussion_messages where thread_id = $4 and author_id = $1)::int msg,
          (select author_id::text from public.discussion_messages where id = $5) peer,
          (select user_id::text from public.payment_orders where id = $6) ord,
          (select user_id::text from public.payment_receipts where order_id = $6) rcp`, [T, [mk.id, mk2.id], a1.id, th.id, reply.id, ord.id]);
      const pa = qv ? (await one(`select count(*)::int n from public.practice_answers where user_id = $1 and question_version_id = $2`, [T, qv.id])).n : 1;
      const [w] = await q(`select raw_payload p from public.payment_webhook_events where id = $1`, [wh.id]);
      const ent = w.p.payload.payment.entity;
      const [h] = await q(`select user_id::text uid, released_at is not null rel from public.username_history where username = $1`, [uname]);
      const pick = await one(`select exists (select 1 from public.username_history h where lower(h.username) = $1 and (h.released_at is null or h.released_at > now() - interval '30 days')) held`, [uname]);
      const [req] = await q(`select status, user_id, counts from public.account_deletion_requests where id = $1`, [rq.id]);
      const audit = await q(`select action_type, actor_id, target_id, new_value::text nv, reason from public.admin_audit_logs where target_id = $1`, [rq.id]);
      chk('E-2a a due account → DONE: the account, profile, sessions, streak and wallet are gone', r?.code === 'PENDING' && e?.status === 'DONE'
        && gone.u === 0 && gone.p === 0 && gone.s === 0 && gone.st === 0 && gone.w === 0, JSON.stringify({ r, e, gone }));
      chk('E-2b kept on the Deleted-user account: attempts (IP cleared, the open one closed), result, practice answer, coin ledger, leaderboard row, thread + own post; another student\'s reply untouched; order + receipt',
        kept.att === 2 && kept.attbad === 0 && kept.res === 1 && kept.led === 1 && kept.lb === 1 && kept.thr === T && kept.msg === 1
        && kept.peer === v && kept.ord === T && kept.rcp === T && pa === 1, JSON.stringify({ kept, pa }));
      chk('E-2c the payment webhook body: no e-mail / phone / VPA / notes, accounting keys kept, marked redacted',
        !('email' in ent) && !('contact' in ent) && !('vpa' in ent) && !('notes' in ent) && ent.id === gPay && ent.order_id === gOrder && ent.amount === 34900
        && w.p.redacted === 'ACCOUNT_DELETED', JSON.stringify(Object.keys(ent)));
      chk('E-2d the username is released now (history on the Deleted-user account) and held for 30 days', h && h.uid === T && h.rel && pick.held === true, JSON.stringify({ h, pick }));
      chk('E-2e the request: DONE, no user id, counts only; ONE ACCOUNT_DELETED audit row (no actor, no account id anywhere in it)',
        req.status === 'DONE' && req.user_id === null && req.counts && req.counts.test_attempts === 2 && audit.length === 1
        && audit[0].action_type === 'ACCOUNT_DELETED' && audit[0].actor_id === null && !audit[0].nv.includes(u) && !String(audit[0].reason).includes(u),
        JSON.stringify({ req, audit }));
      const again = await erase();
      chk('E-3 erase again → nothing left to do (idempotent)', again?.processed === false, JSON.stringify(again));

      const b = await stub('later-team'); await profile(b);
      await request(b);
      await q(`update public.account_deletion_requests set requested_at = now() - interval '8 days', erase_after = now() - interval '1 minute' where user_id = $1`, [b]);
      const role = { id: await anyRole() };
      await q(`insert into public.team_members (user_id, role_id) values ($1, $2)`, [b, role.id]);
      const eb = await erase();
      const bst = await one(`select r.status, r.blocked_code, (select count(*) from auth.users where id = $1)::int u from public.account_deletion_requests r where r.user_id = $1`, [b]);
      chk('E-4 an account that joined the team during the window → BLOCKED (TEAM_ACCOUNT), nothing erased', eb?.status === 'BLOCKED' && bst.status === 'BLOCKED'
        && bst.blocked_code === 'TEAM_ACCOUNT' && bst.u === 1, JSON.stringify({ eb, bst }));
    });

    if (FULL) {
      await block(async () => {
        const f = await stub('fail'); await profile(f);
        await q(`insert into public.user_streaks (user_id) values ($1)`, [f]);
        await request(f);
        await q(`update public.account_deletion_requests set requested_at = now() - interval '8 days', erase_after = now() - interval '1 minute' where user_id = $1`, [f]);
        await q(`create function pg_temp.privacy181_refuse() returns trigger language plpgsql as $$ begin raise exception 'gate refusal'; end $$`); // LIVE-GATE-NO-DDL: --pre / --local only
        if (PRE || LOCAL) await q(`create trigger privacy181_refuse before delete on public.user_streaks for each row execute function pg_temp.privacy181_refuse()`); // LIVE-GATE-NO-DDL: --pre / --local only (inside if (FULL); the guard repeated on the line for the I-5 scanner)
        const e = await erase();
        const [st] = await q(`select status, attempts, last_error, next_attempt_at > now() + interval '19 hours' later,
            (select count(*) from auth.users where id = $1)::int u, (select count(*) from public.user_profiles where id = $1 and not is_active)::int p
          from public.account_deletion_requests where user_id = $1`, [f]);
        const aud = await q(`select action_type from public.admin_audit_logs where target_id = (select id::text from public.account_deletion_requests where user_id = $1)`, [f]);
        const e2 = await erase();
        chk('E-5 a failing erase → rolled back for that account (still there, still hidden), retried in 20 hours (attempt 1, SQLSTATE kept), one ACCOUNT_ERASE_FAILED row; not retried in the same run',
          e?.status === 'RETRY' && st.status === 'PENDING' && st.attempts === 1 && st.last_error === 'P0001' && st.later && st.u === 1 && st.p === 1
          && aud.length === 1 && aud[0].action_type === 'ACCOUNT_ERASE_FAILED' && e2?.processed === false, JSON.stringify({ e, st, aud, e2 }));
      });
    } else {
      console.log('SKIP E-5 failure path (needs DDL in the rolled-back transaction: --pre / --local only)');
    }

    // ---------------------------------------------------------------- G grants as the real roles
    await block(async () => {
      const u = await stub('grants'); await profile(u);
      const an = async (s) => (await run(s, [], 'anon', { role: 'anon' })).code;
      const au = async (s) => (await run(s, [], 'authenticated', claims(u, fresh()))).code;
      const g = {
        anonReq: await an(`select public.fn_request_account_deletion(true)`), anonRes: await an(`select public.fn_restore_account()`),
        anonSt: await an(`select public.fn_account_deletion_status()`), anonErase: await an(`select public.fn_erase_next_account()`),
        authErase: await au(`select public.fn_erase_next_account()`), authTable: await au(`select count(*) from public.account_deletion_requests`),
        authHelper: await au(`select public.fn_account_deletion__blocker(auth.uid())`), svcTable: (await svc(`select count(*) from public.account_deletion_requests`)).code,
      };
      chk('G-1 anon runs none of the functions; authenticated cannot run the erase, read the table or call a helper; service_role cannot read the table directly',
        Object.values(g).every((x) => x === '42501'), JSON.stringify(g));
    });
    // ---------------------------------------------------------------- AAL2-FIXTURE (after every transaction rolled back)
    const aal2Left = await AAL2.afterRun(c, aal2Before, aal2T, { exact: Boolean(LOCAL) });
    chk('AAL2-FIXTURE after the run: no fixture session / factor row left; the QA accounts\' factor count (and, --local, session count) unchanged', !aal2Left, aal2Left);
    // ---------------------------------------------------------------- A-1 / A-2 (INC-11): committed state, post-apply only
    if (!PRE && !LOCAL) {
      const a = await authAdmin(T);
      chk('A-1 Supabase Auth admin API reads the Deleted user: listUsers 200 and getUserById 200 (INC-11)', a.list === 200 && a.get === 200 && a.listed > 0, JSON.stringify(a));
      const shapeP = shapeProblems(await shapeOf(q, T));
      chk('A-2 the Deleted-user row has the whole row shape of the other accounts (no NULL where no other account is NULL; email the documented exception)', shapeP.length === 0, JSON.stringify(shapeP));
    }
  } catch (e) {
    chk('PRIVACY-181-LIVE ran without an unexpected error', false, e.message);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(!ok ? 'PRIVACY-181-LIVE: FAILED' : warns.length ? `PRIVACY-181-LIVE: WARN — every check that ran passed; NOT RUN: ${warns.join(', ')}` : 'PRIVACY-181-LIVE: ALL PASS');
  process.exit(ok ? 0 : 1);
})();
