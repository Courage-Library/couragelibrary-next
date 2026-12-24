#!/usr/bin/env node
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
/**
 * RBAC-SWITCH-LIVE — migration 179 (RBAC-FIX: the database asks the team tables, not the app_metadata role). Every
 * statement runs inside a rolled-back transaction (withLiveTransaction → safeBegin); stub accounts are @example.invalid
 * and are rolled back with their block. Output: PASS / FAIL lines with booleans and counts only — never an id or e-mail.
 *   --pre           179 is NOT applied: each block first runs the migration inside its own rolled-back transaction
 *   (none)          after apply: refuses unless 179 is APPLIED. DDL blocks (GRANT for G1, the rollback file) run only
 *                   with --pre or --local
 *   --local=<port>  a throwaway LOCAL PostgreSQL at 179 (docs/database/LOCAL_PG_TEST.md); 127.0.0.1 only
 *   W-1 objects: fn_is_team + 4 *_self helpers SECURITY DEFINER, search_path '', EXECUTE authenticated + service_role
 *       only; the 4 two-argument helpers: no EXECUTE for anon / authenticated / PUBLIC (service_role keeps it); the
 *       fn_jwt_is_* shims call fn_is_team / fn_is_owner; no policy / function on the old checks (functions: code only —
 *       SQL comments ignored, strings kept; owner 23 Dec 2026, scripts/live/_sql-code-only.cjs, its 8 controls run
 *       first); catalog 63 / 11;
 *       Admin preset + exams.branding, system.branding; Staff preset + tickets.reply
 *   W-2 structure: each of the 92 policies and 15 functions, with its permission checks put back, IS its definition
 *       before 179 (docs/database/rollback/179_rollback.sql) — nothing else changed
 *   W-3 decision matrix: for every policy check and function check, old (the app_metadata rule of 102/111) vs new
 *       (fn_has_permission) for the Owner, the Admin preset, the Staff preset, the real QA staff account (its own
 *       team rows), a student with user_metadata role admin, an app_metadata admin WITHOUT a team row, anonymous —
 *       only the intended changes of design §2 / §4b may differ (listed in INTENDED below)
 *   W-4 Staff preset can still use every table it could (--pre / --local): row counts as the Staff preset before and
 *       after 179 are equal on every table except the intended ones
 *   W-5 negative controls: user_metadata role admin / owner / staff and every role name → nothing; app_metadata admin
 *       without a team row → nothing; a removed membership → refused on the next statement; MFA flag on → AAL1 refused
 *       (Owner included), AAL2 allowed; TEAM_* audit rows need roles.manage; the two-argument helpers → 42501 for a
 *       client; G1 (--pre / --local): a student / the Staff preset cannot insert an institute, the Admin preset can
 *   W-6 the migration refuses to run twice; (--pre / --local) the rollback file restores every definition and the
 *       migration applies again
 * Run: node scripts/live/test_rbac_switch.cjs --local=54329 | --pre | (none)
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const ROOT = path.resolve(__dirname, '..', '..');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
const W1 = require(path.join(ROOT, 'scripts/live/_sql-code-only.cjs')); // W-1: code only, SQL comments ignored (owner 23 Dec 2026)
// MFA-FACTOR-REMOVED-SESSION (184, owner 2026-12-21): an AAL2 team token needs a real session row (+ a verified factor);
// the shared helper makes one per account per transaction (QA identities / this transaction's stubs only), rolled back
const AAL2 = require(path.join(ROOT, 'scripts/live/_qa-aal2-session.cjs'));
const { readPresets } = require(path.join(ROOT, 'scripts/lib/rbac-access-fixture.cjs'));

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const FULL = PRE || Boolean(LOCAL);
const FILE = '20261220000179_team_access_switch.sql';
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations', FILE), 'utf8');
const RB_SQL = fs.readFileSync(path.join(ROOT, 'docs/database/rollback/179_rollback.sql'), 'utf8');
const P = readPresets(ROOT);

// the intended changes (design §2 / §4b, owner 20 Dec 2026): persona → items whose decision may change
const STAFF_LOSES = [
  /^policy canonical_taxonomy_nodes\..* (INSERT|UPDATE|DELETE)$/, // taxonomy writes (the page was admin-only; RLS let staff write)
  /^policy (institutes|institute_batches|batch_memberships|batch_curriculum_assignments)\./, // institutes.manage leaves Staff
  /^function fn_(create_batch_assignment|enroll_batch_student|get_batch_assignment_progress)$/,
  /^policy admin_audit_logs\./, // audit.view (Admin preset)
  /^policy premium_system_configs\./, // pricing.manage (owner-only)
];
const ADMIN_LOSES = [/^policy premium_system_configs\./]; // owner-only: the QA admin loses the direct read too
// W-4 counts real rows: the Admin preset no longer reads TEAM_* audit rows (roles.manage, owner) — W-5 checks the rule itself
const ADMIN_LOSES_ROWS = [...ADMIN_LOSES, /^policy admin_audit_logs\./];
const INTENDED = {
  owner: [],
  admin: ADMIN_LOSES,
  staff: STAFF_LOSES,
  qaStaff: STAFF_LOSES,
  student: [],
  metaAdmin: [/./], // an app_metadata admin without a team row loses EVERYTHING (the point of RBAC-FIX)
  anon: [],
};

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

// ------------------------------------------------------------------ the definitions before 179 (from the rollback file)
function oldDefinitions() {
  const pol = new Map();
  for (const m of RB_SQL.matchAll(/^ALTER POLICY "([^"]+)" ON public\."([^"]+)"\n([\s\S]*?);\n\n/gm)) {
    const body = m[3];
    const w = body.indexOf('\n    WITH CHECK (');
    const using = body.startsWith('    USING (') ? (w >= 0 ? body.slice(11, w) : body.slice(11)).replace(/\)$/, '') : null;
    const check = w >= 0 ? body.slice(w + 17).replace(/\)$/, '') : body.startsWith('    WITH CHECK (') ? body.slice(16).replace(/\)$/, '') : null;
    pol.set(`${m[2]}.${m[1]}`, { qual: using, with_check: check });
  }
  const g1 = /CREATE POLICY "p_institutes_manage_owner" ON public\."institutes" AS PERMISSIVE FOR ALL TO [^\n]+\n    USING \(([\s\S]*?)\)\n    WITH CHECK \(([\s\S]*?)\);\n/.exec(RB_SQL);
  const fns = new Map();
  for (const m of RB_SQL.matchAll(/^(CREATE OR REPLACE FUNCTION public\.(\w+)\([\s\S]*?\n\$function\$);\n/gm)) fns.set(m[2], m[1]);
  return { pol, g1: g1 ? { qual: g1[1], with_check: g1[2] } : null, fns };
}
const OLD_TOKEN = /(?:public\.)?fn_jwt_is_admin_or_staff\(\)|(?:public\.)?fn_jwt_is_admin\(\)/g;
// pg_policies shows the DEPARSED expression: "( SELECT fn_has_permission('k'::text) AS fn_has_permission)", no "public."
const PERM_D = "\\( SELECT fn_has_permission\\('[a-z_.]+'::text\\) AS fn_has_permission\\)";
const DEPARSED_TOKEN = new RegExp(`\\(${PERM_D} AND \\(\\(action_type !~~ 'TEAM\\\\_%'::text\\) OR ${PERM_D}\\)\\)|\\((?:${PERM_D}(?: OR )?){2,}\\)|${PERM_D}`, 'g');
const backDeparsed = (s) => s
  .replace(DEPARSED_TOKEN, 'TOKEN')
  .replace(/(?<![.\w])fn_batch_faculty_access_self\(([a-z_.]+)\)/g, 'fn_has_batch_faculty_access($1, auth.uid())')
  .replace(/(?<![.\w])fn_can_evaluate_submission_self\(([a-z_.]+)\)/g, 'fn_can_evaluate_submission($1, auth.uid())')
  .replace(/(?<![.\w])fn_batch_member_self\(([a-z_.]+)\)/g, 'fn_is_batch_member($1, auth.uid())')
  .replace(/(?<![.\w])fn_institute_member_self\(([a-z_.]+), (ARRAY\[[^\]]*\])\)/g, 'fn_is_institute_member($1, auth.uid(), $2)')
  .replace(/(?<![.\w])fn_institute_member_self\(([a-z_.]+)\)/g, 'fn_is_institute_member($1, auth.uid())');
const NEW_POLICY_TOKEN = /\(\(SELECT public\.fn_has_permission\('audit\.view'\)\) AND \(\(action_type !~~ 'TEAM\\_%'::text\) OR \(SELECT public\.fn_has_permission\('roles\.manage'\)\)\)\)|\((?:\(SELECT public\.fn_has_permission\('[a-z_.]+'\)\)(?: OR )?)+\)|\(SELECT public\.fn_has_permission\('[a-z_.]+'\)\)/g;
const backPolicy = (s) => s
  .replace(NEW_POLICY_TOKEN, 'TOKEN')
  .replace(/public\.fn_batch_faculty_access_self\(([a-z_.]+)\)/g, 'fn_has_batch_faculty_access($1, auth.uid())')
  .replace(/public\.fn_can_evaluate_submission_self\(([a-z_.]+)\)/g, 'fn_can_evaluate_submission($1, auth.uid())')
  .replace(/public\.fn_batch_member_self\(([a-z_.]+)\)/g, 'fn_is_batch_member($1, auth.uid())')
  .replace(/public\.fn_institute_member_self\(([a-z_.]+), (ARRAY\[[^\]]*\])\)/g, 'fn_is_institute_member($1, auth.uid(), $2)')
  .replace(/public\.fn_institute_member_self\(([a-z_.]+)\)/g, 'fn_is_institute_member($1, auth.uid())');
const backFunction = (s) => s
  .replace(/public\.fn_has_permission\('[a-z_.]+'\)/g, 'TOKEN')
  .replace("'SYLLABUS_FORBIDDEN: syllabus.publish required'", "'SYLLABUS_FORBIDDEN: admin role required'")
  .replace("'SYLLABUS_FORBIDDEN: syllabus.edit required'", "'SYLLABUS_FORBIDDEN: admin or staff role required'")
  .replace('a team member with student_progress.view, or the service role', 'an admin/staff (app_metadata), or the service role');
const tokOld = (s) => s.replace(OLD_TOKEN, 'TOKEN').replace("(TOKEN OR COALESCE(auth.jwt()->'app_metadata'->>'role', '') = 'faculty')", 'TOKEN');

(async () => {
  const c = client();
  await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  const one = async (s, p) => (await q(s, p))[0];
  // CI-SPEED (dispatch 50631466351): the runners are ~6x slower per round trip than a local run, so the per-cell setup and
  // teardown go as ONE simple-protocol message each (was up to 6 round trips per cell; the same statements, in the same order)
  const lit = (v) => "'" + String(v).replace(/'/g, "''") + "'";
  const ROLES = new Set(['anon', 'authenticated', 'service_role']);
  const run = async (s, p, role = null, claims = null) => {
    if (role && !ROLES.has(role)) throw new Error('run: unexpected role');
    try {
      await c.query(`SAVEPOINT t${role ? `; SET LOCAL ROLE ${role}` : ''}${claims ? `; select set_config('request.jwt.claims', ${lit(JSON.stringify(claims))}, true)` : ''}`);
      const rows = (await c.query(s, p)).rows;
      await c.query(`${role ? 'RESET ROLE; ' : ''}select set_config('request.jwt.claims', '', true); RELEASE SAVEPOINT t`);
      return { ok: true, rows };
    } catch (e) {
      await c.query('ROLLBACK TO SAVEPOINT t');
      return { ok: false, code: e.code || 'ERR', msg: String(e.message || 'ERR') };
    }
  };
  const claimsOf = (p) => (p.anon ? { role: 'anon' } : { sub: p.uid, role: 'authenticated', aal: p.aal || 'aal2', app_metadata: p.app || {}, user_metadata: p.umd || {} });
  // 184: an aal2 persona token is backed by a real session row in THIS transaction (shared helper). The real Owner and
  // the local stand-in of the QA staff are never fixtures (noSession): their aal2 token is a claim only (refused, flag on)
  const aal2T = AAL2.tracker();
  let aal2Sid = new Map(); // account → its fixture session, for the current transaction only
  const claimsFor = async (p) => {
    const cl = claimsOf(p);
    if (p.anon || p.noSession || cl.aal !== 'aal2') return cl;
    if (!aal2Sid.has(p.uid)) aal2Sid.set(p.uid, (await aal2T.claims(c, { sub: p.uid })).session_id);
    return { ...cl, session_id: aal2Sid.get(p.uid) };
  };
  const as = async (p, s, args) => run(s, args, p.anon ? 'anon' : 'authenticated', await claimsFor(p));
  const block = (fn) => withLiveTransaction(c, async () => {
    if (PRE) await c.query(SQL);
    aal2Sid = new Map(); // 184: fixture sessions belong to this transaction only
    await fn();
  });
  const stub = async (tag, app = {}, umd = {}) => (await one(
    `insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data)
     values (gen_random_uuid(), 'rbac179-' || $1 || '-' || substr(md5(random()::text), 1, 8) || '@example.invalid', 'authenticated', 'authenticated', $2::jsonb, $3::jsonb)
     returning id::text id`, [tag, JSON.stringify(app), JSON.stringify(umd)])).id;
  const roleId = async (key) => (await one(`select id::text id from public.team_roles where key = $1`, [key])).id;
  const addMember = async (uid, key) => q(`insert into public.team_members (user_id, role_id) values ($1, $2)`, [uid, await roleId(key)]);
  const setFlag = (on) => q(`insert into public.security_settings (id, admin_mfa_required) values (true, $1)
                             on conflict (id) do update set admin_mfa_required = excluded.admin_mfa_required`, [on]);
  /** the personas (inside the current transaction): stubs rolled back with it; the Owner and the QA staff are real rows */
  const personas = async () => {
    const owner = (await one(`select user_id::text u from public.team_owner`)).u;
    const ownerApp = (await one(`select raw_app_meta_data a from auth.users where id = $1`, [owner])).a || {};
    const admin = await stub('admin', { role: 'admin' });
    await addMember(admin, 'admin');
    const staff = await stub('staff', { role: 'staff' });
    await addMember(staff, 'staff');
    // the real QA staff account (--local: the 178 seed's stand-in for it)
    const qa = await one(`select u.id::text id, u.raw_app_meta_data a from auth.users u where lower(u.email) = $1 || chr(64) || 'courage-library.test'`, [LOCAL ? 'rbac178-qa-staff' : 'qa-staff']);
    const student = await stub('student', {}, { role: 'admin' });
    const metaAdmin = await stub('metaadmin', { role: 'admin' });
    const out = {
      owner: { uid: owner, app: ownerApp, noSession: true }, // the real Owner: never a fixture session (QA-AAL2 rail)
      admin: { uid: admin, app: { role: 'admin' } },
      staff: { uid: staff, app: { role: 'staff' } },
      student: { uid: student, umd: { role: 'admin' } },
      metaAdmin: { uid: metaAdmin, app: { role: 'admin' } },
      anon: { anon: true },
    };
    if (qa) out.qaStaff = { uid: qa.id, app: qa.a || {}, noSession: Boolean(LOCAL) }; // --local: the 178 seed stand-in, not a QA identity
    return out;
  };

  try {
    const [led] = await q(`select count(*)::int n from public.schema_migration_ledger where filename = $1 and status = 'APPLIED'`, [FILE]);
    if (PRE && led.n > 0) throw new Error(`--pre refused: ${FILE} is already APPLIED`);
    if (!PRE && led.n === 0) throw new Error(`${FILE} is not applied (use --pre for the pre-apply check)`);
    const OLD = oldDefinitions();
    const AT184 = (await q(`select count(*)::int n from public.schema_migration_ledger where filename like '%000184_mfa_session_bound.sql' and status = 'APPLIED'`))[0].n > 0;
    const aal2Before = await AAL2.snapshot(c);
    chk('W-0 the rollback file holds 91 old policies (89 + 2 helper-only) + the G1 policy + 17 old functions', OLD.pol.size === 91 && OLD.g1 && OLD.fns.size === 17, `${OLD.pol.size} / ${Boolean(OLD.g1)} / ${OLD.fns.size}`);

    // ---------------- W-1 objects
    await block(async () => {
      const NEW = ['fn_is_team', 'fn_batch_faculty_access_self', 'fn_can_evaluate_submission_self', 'fn_batch_member_self', 'fn_institute_member_self'];
      const TWO = ['fn_has_batch_faculty_access', 'fn_can_evaluate_submission', 'fn_is_batch_member', 'fn_is_institute_member'];
      const f = await q(`select p.proname n, p.prosecdef d, p.proconfig cfg, pg_get_function_identity_arguments(p.oid) args,
          has_function_privilege('anon', p.oid, 'EXECUTE') a, has_function_privilege('authenticated', p.oid, 'EXECUTE') u,
          has_function_privilege('service_role', p.oid, 'EXECUTE') s,
          exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0 and x.privilege_type = 'EXECUTE') pub
        from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = any($1)`, [[...NEW, ...TWO]]);
      const bad = [];
      for (const n of NEW) {
        const x = f.filter((y) => y.n === n);
        if (x.length !== 1 || !x[0].d || !(x[0].cfg || []).includes('search_path=""') || x[0].a || x[0].pub || !x[0].u || !x[0].s) bad.push(n);
      }
      chk('W-1 fn_is_team + 4 *_self helpers: one signature, SECURITY DEFINER, search_path \'\', authenticated + service_role only', bad.length === 0, bad.join(', '));
      const two = TWO.map((n) => f.filter((y) => y.n === n)).filter((x) => x.length !== 1 || x[0].a || x[0].u || x[0].pub || !x[0].s);
      chk('W-1 the 4 two-argument helpers: no EXECUTE for anon / authenticated / PUBLIC; service_role keeps it (G6)', two.length === 0, two.length);
      const shim = await q(`select p.proname n, pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname in ('fn_jwt_is_admin', 'fn_jwt_is_admin_or_staff')`);
      const sh = Object.fromEntries(shim.map((x) => [x.n, x.d]));
      chk('W-1 shims: fn_jwt_is_admin_or_staff → fn_is_team(), fn_jwt_is_admin → fn_is_owner(); no app_metadata', /SELECT public\.fn_is_team\(\);/.test(sh.fn_jwt_is_admin_or_staff || '') && /SELECT public\.fn_is_owner\(\);/.test(sh.fn_jwt_is_admin || '') && !/app_metadata/.test(Object.values(sh).join('')));
      const left = await one(`select
          (select count(*)::int from pg_policies where schemaname = 'public' and coalesce(qual, '') || coalesce(with_check, '') ~ '(fn_jwt_is_|app_metadata)') pol,
          (select count(*)::int from pg_policies where schemaname = 'public' and coalesce(qual, '') || coalesce(with_check, '') ~ 'fn_(has_batch_faculty_access|is_batch_member|is_institute_member|can_evaluate_submission)\\(') two`);
      // functions: the text search runs on code only — SQL comments removed, strings kept (owner 23 Dec 2026)
      const ctl = W1.selfTest();
      chk(`W-1 code-only search controls: ${ctl.fail} uses in code / strings / after comments found, a word only inside comments not (${ctl.total} cases)`, ctl.wrong.length === 0, ctl.wrong.join('; '));
      const cand = await q(`select p.proname n, pg_get_functiondef(p.oid) d, p.prosrc src from pg_proc p join pg_namespace s on s.oid = p.pronamespace
          where s.nspname not in ('pg_catalog', 'information_schema') and p.prokind = 'f'
            and p.proname not in ('fn_jwt_is_admin', 'fn_jwt_is_admin_or_staff') and pg_get_functiondef(p.oid) ~ '(fn_jwt_is_|app_metadata)'`);
      left.fn = cand.filter((x) => W1.oldRoleUse(x.d, x.src)).length;
      left.commentOnly = cand.length - left.fn;
      chk('W-1 no policy or function asks the app_metadata role / fn_jwt_is_* (functions: in code, SQL comments ignored); no policy calls a two-argument helper', left.pol === 0 && left.fn === 0 && left.two === 0, JSON.stringify(left));
      const cat = await one(`select count(*)::int n, count(*) filter (where owner_only)::int o from public.permission_catalog`);
      const pr = Object.fromEntries((await q(`select r.key, array_agg(rp.permission_key order by rp.permission_key) p from public.team_roles r join public.team_role_permissions rp on rp.role_id = r.id where r.builtin group by r.key`)).map((x) => [x.key, x.p]));
      chk('W-1 catalog 63 / 11 = lib/auth/permissions.ts; Admin preset + exams.branding, system.branding; Staff preset + tickets.reply',
        cat.n === 63 && cat.o === 11 && P.all.length === 63 && ['exams.branding', 'system.branding'].every((k) => (pr.admin || []).includes(k)) && (pr.staff || []).includes('tickets.reply'),
        JSON.stringify({ cat, code: P.all.length }));
      if (FULL) {
        const want = (k) => [...P.presets[k].permissions].sort().join(',');
        const diff = ['admin', 'staff', 'faculty', 'support', 'moderator'].filter((k) => (pr[k] || []).join(',') !== want(k));
        chk('W-1 (--pre / --local) the 5 presets = lib/auth/permissions.ts PRESETS exactly', diff.length === 0, diff.join(', '));
      }
    });

    // ---------------- W-2 structure + W-3 decision matrix
    await block(async () => {
      const pol = await q(`select tablename t, policyname n, cmd, qual, with_check from pg_policies where schemaname = 'public'`);
      const byKey = new Map(pol.map((p) => [`${p.t}.${p.n}`, p]));
      const sBad = [];
      const items = []; // { label, expr }  — every new permission expression, with its policy / function
      for (const [k, o] of OLD.pol) {
        const p = byKey.get(k);
        if (!p) { sBad.push(`${k}: missing`); continue; }
        for (const f of ['qual', 'with_check']) {
          if ((o[f] == null) !== (p[f] == null)) { sBad.push(`${k} ${f}: presence`); continue; }
          if (o[f] == null) continue;
          if (backDeparsed(p[f]) !== tokOld(o[f])) sBad.push(`${k} ${f}`);
          for (const m of p[f].match(DEPARSED_TOKEN) || []) items.push({ label: `policy ${k} ${p.cmd}`, expr: m, old: /fn_jwt_is_admin\(\)/.test(o[f]) ? 'ADMIN' : 'AS' });
        }
      }
      // G1: the three institutes policies replace the ALL policy; UPDATE / DELETE keep its expression
      for (const n of ['p_institutes_update_owner', 'p_institutes_delete_owner']) {
        const p = byKey.get(`institutes.${n}`);
        if (!p || backDeparsed(p.qual) !== tokOld(OLD.g1.qual)) sBad.push(`institutes.${n}`);
        else items.push({ label: `policy institutes.${n} ${p.cmd}`, expr: p.qual.match(DEPARSED_TOKEN)[0], old: 'AS' });
      }
      const ins = byKey.get('institutes.p_institutes_insert_manage');
      if (!ins || ins.cmd !== 'INSERT' || !/fn_has_permission\('institutes\.manage'(::text)?\)/.test(ins.with_check || '') || /owner_user_id/.test(ins.with_check || '')) sBad.push('institutes.p_institutes_insert_manage');
      if (byKey.has('institutes.p_institutes_manage_owner')) sBad.push('institutes.p_institutes_manage_owner still there');
      const fnNow = Object.fromEntries((await q(`select p.proname n, pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = any($1)`, [[...OLD.fns.keys()]])).map((x) => [x.n, x.d]));
      for (const [n, o] of OLD.fns) {
        if (n.startsWith('fn_jwt_is_')) continue;
        const d = fnNow[n];
        if (!d) { sBad.push(`function ${n}: missing`); continue; }
        if (backFunction(d).trimEnd() !== tokOld(o).trimEnd()) sBad.push(`function ${n}`);
        for (const m of d.match(/public\.fn_has_permission\('[a-z_.]+'\)/g) || []) items.push({ label: `function ${n}`, expr: m, old: n === 'fn_syllabus__assert_role' && /syllabus\.publish/.test(m) ? 'ADMIN' : 'AS' });
      }
      chk(`W-2 structure: the 91 policies + G1 + 15 functions are their pre-179 definitions with only the permission checks swapped (${items.length} checks)`, sBad.length === 0, sBad.slice(0, 8).join('; '));

      // W-3: old = the 102/111 rule on the token's claims; new = the expression itself. Evaluated without a row
      // (audit logs: a non-TEAM row), MFA flag off (the live state; W-5 covers the flag).
      await setFlag(false);
      const P2 = await personas();
      chk('W-3 the real QA staff account is a Staff-preset member (and only that) — the matrix runs for it too', Boolean(P2.qaStaff) && (await one(
        `select coalesce(array_agg(r.key order by r.key), '{}') k from public.team_members m join public.team_roles r on r.id = m.role_id where m.user_id = $1`, [P2.qaStaff ? P2.qaStaff.uid : null])).k.join(',') === 'staff',
        P2.qaStaff ? 'membership differs' : 'no QA staff account');
      const OLD_RULE = {
        AS: `(COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '') IN ('admin', 'staff'))`,
        ADMIN: `(COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin')`,
      };
      const diffs = [];
      const unintended = [];
      let cells = 0;
      const distinct = new Map();
      for (const it of items) distinct.set(`${it.old}|${it.expr}`, it);
      const val = new Map();
      for (const [name, p] of Object.entries(P2)) {
        for (const [key, it] of distinct) {
          const expr = it.expr.startsWith('public.') ? it.expr : it.expr;
          const r = await as(p, `select (${OLD_RULE[it.old]}) o, (${expr}) n from (select 'X'::text action_type) s`);
          val.set(`${name}|${key}`, r.ok ? r.rows[0] : { err: r.code });
        }
      }
      for (const it of items) {
        for (const name of Object.keys(P2)) {
          cells++;
          const v = val.get(`${name}|${it.old}|${it.expr}`);
          if (v.err) { unintended.push(`${name} ${it.label}: ${v.err}`); continue; }
          if (v.o === v.n) continue;
          diffs.push(`${name} ${it.label}`);
          if (v.n && !v.o) unintended.push(`${name} GAINS ${it.label}`); // nobody may gain anything
          else if (!INTENDED[name].some((re) => re.test(it.label))) unintended.push(`${name} loses ${it.label}`);
        }
      }
      const by = (n) => diffs.filter((d) => d.startsWith(n + ' ')).length;
      chk(`W-3 decision matrix (${cells} cells, ${Object.keys(P2).length} personas): only the intended changes differ; nobody gains anything`, unintended.length === 0,
        unintended.slice(0, 12).join('; '));
      chk('W-3 the intended changes happen: Staff loses taxonomy writes, institutes, audit and premium reads; the Admin preset loses the premium read; an app_metadata admin without a team row loses everything',
        by('staff') > 0 && by('admin') > 0 && by('metaAdmin') === items.length && by('owner') === 0 && by('student') === 0 && by('anon') === 0,
        JSON.stringify({ staff: by('staff'), admin: by('admin'), meta: by('metaAdmin'), owner: by('owner'), student: by('student'), anon: by('anon'), items: items.length }));
      if (P2.qaStaff) chk('W-3 the real QA staff account decides exactly like the Staff preset', by('qaStaff') === by('staff'), `${by('qaStaff')} vs ${by('staff')}`);
    });

    // ---------------- W-4 (--pre / --local) the Staff preset can still read every table it could
    if (FULL) {
      await withLiveTransaction(c, async () => {
        aal2Sid = new Map();
        if (LOCAL && !PRE) await c.query(RB_SQL); // LIVE-GATE-NO-DDL: --local only (back to 178 inside the rolled-back transaction)
        const P2 = await personas();
        const tables = [...new Set([...OLD.pol.keys()].map((k) => k.split('.')[0]))].sort();
        const count = async (p) => Object.fromEntries(await Promise.all(tables.map(async (t) => {
          const r = await as(p, `select count(*)::int n from public."${t}"`);
          return [t, r.ok ? r.rows[0].n : `ERR ${r.code}`];
        })).then((x) => x));
        const before = { staff: {}, admin: {} };
        for (const t of tables) { before.staff[t] = (await as(P2.staff, `select count(*)::int n from public."${t}"`)); before.admin[t] = (await as(P2.admin, `select count(*)::int n from public."${t}"`)); }
        if (PRE || LOCAL) await c.query(SQL); // LIVE-GATE-NO-DDL: --pre / --local only — 179 inside the rolled-back transaction
        const bad = [];
        let same = 0;
        for (const t of tables) {
          for (const who of ['staff', 'admin']) {
            const a = before[who][t];
            const b = await as(P2[who], `select count(*)::int n from public."${t}"`);
            const av = a.ok ? a.rows[0].n : `ERR ${a.code}`;
            const bv = b.ok ? b.rows[0].n : `ERR ${b.code}`;
            const intended = (who === 'staff' ? STAFF_LOSES : ADMIN_LOSES_ROWS).some((re) => re.test(`policy ${t}.x SELECT`));
            if (av === bv) same++;
            else if (!intended) bad.push(`${who} ${t}: ${av} → ${bv}`);
          }
        }
        void count;
        chk(`W-4 (--pre / --local) row counts as the Staff and Admin presets before vs after 179: equal on every table except the intended ones (${same} equal)`, bad.length === 0, bad.join('; '));
      });
    }

    // ---------------- W-5 negative controls
    await block(async () => {
      await setFlag(false);
      const P2 = await personas();
      const forged = [];
      for (const r of ['admin', 'owner', 'staff', 'faculty', 'support', 'moderator']) {
        const u = await stub('forged', {}, { role: r });
        const a = await as({ uid: u, umd: { role: r } }, `select public.fn_my_access() r, public.fn_is_team() t, public.fn_has_permission('questions.view') h`);
        const x = a.ok ? a.rows[0] : null;
        if (!x || x.t || x.h || x.r.is_team || x.r.permissions.length) forged.push(r);
      }
      chk('W-5 user_metadata role admin / owner / staff / faculty / support / moderator → not team, no permission', forged.length === 0, forged.join(', '));
      const meta = await as(P2.metaAdmin, `select public.fn_is_team() t, public.fn_jwt_is_admin_or_staff() s, public.fn_jwt_is_admin() a, public.fn_has_permission('questions.view') h`);
      chk('W-5 an app_metadata admin without a team row → fn_is_team / both shims / fn_has_permission false', meta.ok && !meta.rows[0].t && !meta.rows[0].s && !meta.rows[0].a && !meta.rows[0].h, JSON.stringify(meta.rows || meta.code));
      const sQ = `select (select public.fn_has_permission('questions.view')) h, public.fn_jwt_is_admin_or_staff() s`;
      const b1 = await as(P2.staff, sQ);
      await q(`delete from public.team_members where user_id = $1`, [P2.staff.uid]);
      const b2 = await as(P2.staff, sQ);
      chk('W-5 a removed membership is refused on the next statement (permission and shim)', b1.ok && b1.rows[0].h && b1.rows[0].s && b2.ok && !b2.rows[0].h && !b2.rows[0].s);
      await setFlag(true);
      const aal1 = await Promise.all(['owner', 'admin'].map((n) => as({ ...P2[n], aal: 'aal1' }, `select public.fn_is_team() t, public.fn_has_permission('questions.view') h, public.fn_batch_faculty_access_self(gen_random_uuid()) f`)));
      const aal2 = await as(P2.admin, `select public.fn_is_team() t, public.fn_has_permission('questions.view') h`); // aal2 (default) + a real session row
      const ownerClaim = await as(P2.owner, `select public.fn_is_team() t, public.fn_has_permission('questions.view') h`); // aal2 claim, no session row
      chk(`W-5 MFA flag on: AAL1 → refused (Owner included); AAL2 with a live session row → allowed; the Owner's AAL2 claim without a session row → ${AT184 ? 'refused (184)' : 'allowed (before 184)'}`,
        aal1.every((r) => r.ok && !r.rows[0].t && !r.rows[0].h) && aal2.ok && aal2.rows[0].t && aal2.rows[0].h && ownerClaim.ok && ownerClaim.rows[0].t === !AT184 && ownerClaim.rows[0].h === !AT184,
        JSON.stringify({ aal1: aal1.map((r) => r.rows), aal2: aal2.rows, ownerClaim: ownerClaim.rows }));
      await setFlag(false);
      const audit = await as(P2.admin, `select (select public.fn_has_permission('audit.view')) a, ((select public.fn_has_permission('audit.view')) and (('TEAM_ROLE_CREATE' !~~ 'TEAM\\_%') or (select public.fn_has_permission('roles.manage')))) t`);
      const auditOwner = await as(P2.owner, `select ((select public.fn_has_permission('audit.view')) and (('TEAM_ROLE_CREATE' !~~ 'TEAM\\_%') or (select public.fn_has_permission('roles.manage')))) t`);
      chk('W-5 audit log: the Admin preset reads ordinary rows but not TEAM_* rows; the Owner reads both', audit.ok && audit.rows[0].a && !audit.rows[0].t && auditOwner.ok && auditOwner.rows[0].t);
      const two = await as(P2.student, `select public.fn_has_batch_faculty_access(gen_random_uuid(), gen_random_uuid()) r`);
      const two2 = await as(P2.admin, `select public.fn_can_evaluate_submission(gen_random_uuid(), $1::uuid) r`, [P2.student.uid]);
      const self = await as(P2.student, `select public.fn_batch_faculty_access_self(gen_random_uuid()) a, public.fn_can_evaluate_submission_self(gen_random_uuid()) b, public.fn_batch_member_self(gen_random_uuid()) c, public.fn_institute_member_self(gen_random_uuid()) d`);
      chk('W-5 G6: a client calling a two-argument helper → 42501; the *_self helpers answer for the caller only', !two.ok && two.code === '42501' && !two2.ok && two2.code === '42501' && self.ok && Object.values(self.rows[0]).every((v) => v === false),
        JSON.stringify({ two: two.code, two2: two2.code, self: self.ok }));
      if (FULL) {
        if (PRE || LOCAL) await q(`grant insert on public.institutes to authenticated`); // LIVE-GATE-NO-DDL: FULL only — makes the latent G1 path reachable inside the rolled-back transaction
        const ins = async (p) => as(p, `insert into public.institutes (name, slug, owner_user_id) values ('rbac179-g1', 'rbac179-g1-' || substr(md5(random()::text), 1, 8), $1::uuid) returning 1`, [p.uid]);
        const [s, st, ad] = [await ins(P2.student), await ins(P2.staff.uid ? { ...P2.staff } : P2.staff), await ins(P2.admin)];
        chk('W-5 G1 (--pre / --local, with an insert grant inside the transaction): student / Staff preset → refused by RLS; Admin preset → allowed',
          !s.ok && s.code === '42501' && !st.ok && st.code === '42501' && ad.ok, JSON.stringify({ s: s.code || 'ok', st: st.code || 'ok', ad: ad.ok || ad.msg }));
      }
    });

    // ---------------- W-6 a second run refuses; the rollback file restores every definition
    await block(async () => {
      await c.query('SAVEPOINT again');
      let again = '';
      try { await c.query(SQL); } catch (e) { again = String(e.message); } // LIVE-GATE-NO-DDL: refused by the preflight before any DDL (savepoint, rolled back)
      await c.query('ROLLBACK TO SAVEPOINT again');
      chk('W-6 the migration refuses to run twice (RBAC_179_PREFLIGHT)', /RBAC_179_PREFLIGHT/.test(again), again.slice(0, 160));
      if (FULL) {
        if (PRE || LOCAL) await c.query(RB_SQL); // LIVE-GATE-NO-DDL: --pre / --local only
        const back = await one(`select
            (select count(*)::int from pg_policies where schemaname = 'public' and coalesce(qual, '') || coalesce(with_check, '') ~ 'fn_jwt_is_') pol,
            (select count(*)::int from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname in ('fn_is_team', 'fn_batch_faculty_access_self', 'fn_can_evaluate_submission_self', 'fn_batch_member_self', 'fn_institute_member_self')) fn,
            (select count(*)::int from public.permission_catalog) cat,
            has_function_privilege('authenticated', 'public.fn_has_batch_faculty_access(uuid, uuid)', 'EXECUTE') g6`);
        const pol = await q(`select tablename t, policyname n, qual, with_check from pg_policies where schemaname = 'public'`);
        const exact = [...OLD.pol].filter(([k, o]) => { const p = pol.find((x) => `${x.t}.${x.n}` === k); return !p || p.qual !== o.qual || p.with_check !== o.with_check; });
        chk('W-6 (--pre / --local) the rollback file: 90 policies on the old checks again (exact text), new functions gone, catalog 61, two-argument helpers executable again',
          back.pol === 90 && back.fn === 0 && back.cat === 61 && back.g6 && exact.length === 0, JSON.stringify({ ...back, exact: exact.length }));
        if (PRE || LOCAL) await c.query(SQL); // LIVE-GATE-NO-DDL: --pre / --local only
        chk('W-6 (--pre / --local) after the rollback the migration applies again', true);
      }
    });
    const aal2Left = await AAL2.afterRun(c, aal2Before, aal2T, { exact: Boolean(LOCAL) });
    chk('AAL2-FIXTURE after the run: no fixture session / factor row left; the QA accounts\' factor count (and, --local, session count) unchanged', !aal2Left, aal2Left);
  } catch (e) {
    ok = false;
    console.log(`FAIL RBAC-SWITCH-LIVE aborted — ${String(e.message || e).slice(0, 600)}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`RBAC-SWITCH-LIVE: ${ok ? 'ALL PASS' : 'FAILED'}${PRE ? ' (--pre: 179 applied inside each rolled-back block)' : ''}${LOCAL ? ` (local :${LOCAL})` : ''}`);
  process.exit(ok ? 0 : 1);
})();
