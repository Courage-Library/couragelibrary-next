#!/usr/bin/env node
/**
 * RBAC-178 (migration 178, RBAC-FIX R-A part 1 — the team access model) — OFFLINE, no database. Reads the migration,
 * its rollback, lib/auth/permissions.ts, the SECDEF allow-list and the live gate, and proves the static contract:
 *   (RBAC-FIX 179 adds exams.branding + system.branding to the catalog and tickets.reply to the Staff preset; the code
 *   holds 178's set plus those — O-1..O-3 compare 178's SQL with the code less 179's additions; RBAC-179 checks the rest)
 *   O-1 lib/auth/permissions.ts: 61 (+2 from 179) unique keys in the SQL key format, 11 owner-only (exactly the owner's list);
 *       presets hold only known, assignable keys; admin = every assignable key
 *   O-2 the migration's catalog INSERT = PERMISSIONS (key, area, label, owner-only), same order
 *   O-3 the migration's preset arrays = PRESETS (admin selected from the catalog: every non-owner-only key)
 *   O-4 functions: every one search_path ''; SECURITY DEFINER exactly the 7 reviewed; EXECUTE granted to authenticated
 *       for 6, to service_role for fn_team_roles_of, never to anon / PUBLIC; every function and table REVOKEd first
 *   O-5 additive only: no CREATE OR REPLACE, no DROP, no ALTER of an existing table, no policy, no BEGIN / COMMIT, no
 *       write to auth.*; app_metadata is read, never changed
 *   O-6 the rollback drops every 178 function (exact signature) and table, one ROLLBACK-CHAIN line, audit rows kept
 *   O-7 the SECDEF allow-list: the 7 entries (class, client, search_path ""); 178 is applied, so no pending_migration marker
 *   O-8 the live gate RBAC-178-LIVE: safe-net first, rolled-back transactions, --seed local only, checks R-1..R-12
 * Every check has a negative control (a broken copy must fail).   Run: node scripts/test_rbac_178.cjs
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const FILE = '20261220000178_team_access_model.sql';
const KEYS_179 = ['exams.branding', 'system.branding']; // catalog keys added by 179 (Admin preset)
const STAFF_179 = ['tickets.reply']; // Staff preset key added by 179
const SRC = Object.freeze({
  mig: read(`supabase/migrations/${FILE}`),
  rb: read('docs/database/rollback/178_rollback.sql'),
  perms: read('lib/auth/permissions.ts'),
  allow: read('scripts/secdef/allowlist.json'),
  live: read('scripts/live/test_rbac_178.cjs'),
});

const OWNER_ONLY = ['current_affairs.delete', 'exams.archive', 'exams.delete', 'exams.publish', 'mocks.delete', 'payments.refund', 'payments.view',
  'pricing.manage', 'pro.grant', 'questions.delete', 'roles.manage'];
const DEFINER = {
  'fn_is_owner()': 'authenticated',
  'fn_has_permission(p_key text)': 'authenticated',
  'fn_my_access()': 'authenticated',
  'fn_team_role_save(p_role_id uuid, p_key text, p_name text, p_description text, p_permissions text[])': 'authenticated',
  'fn_team_role_archive(p_role_id uuid, p_archived boolean)': 'authenticated',
  'fn_team_member_set(p_user_id uuid, p_role_ids uuid[])': 'authenticated',
  'fn_team_roles_of(p_user_ids uuid[])': 'service_role',
};
const TABLES = ['permission_catalog', 'team_roles', 'team_role_permissions', 'team_members', 'team_owner'];

/** lib/auth/permissions.ts → { PERMISSIONS, PRESETS } without TypeScript: the file is pure data (p(...) calls) */
function loadPerms(src) {
  const perms = [];
  const re = /\bp\(\s*"([^"]+)",\s*"([^"]+)",\s*"((?:[^"\\]|\\.)*)"(?:,\s*(true|false))?\s*\)/g;
  let m;
  while ((m = re.exec(src))) perms.push({ key: m[1], area: m[2], label: m[3].replace(/\\"/g, '"'), ownerOnly: m[4] === 'true' });
  const presets = {};
  const body = src.slice(src.indexOf('export const PRESETS'));
  for (const k of ['staff', 'faculty', 'support', 'moderator']) {
    const s = body.slice(body.indexOf(`${k}: {`));
    const arr = s.slice(s.indexOf('permissions: [') + 14, s.indexOf(']', s.indexOf('permissions: [')));
    presets[k] = [...arr.matchAll(/"([^"]+)"/g)].map((x) => x[1]);
  }
  presets.admin = /admin:\s*\{\s*name:\s*"Admin",\s*permissions:\s*ASSIGNABLE\s*\}/.test(body) && /const ASSIGNABLE[^=]*=\s*[^;]*PERMISSIONS\.filter\(\(x\) => !x\.ownerOnly\)/.test(src) ? 'ASSIGNABLE' : null;
  return { perms, presets };
}

function o1(s) {
  const { perms, presets } = loadPerms(s.perms);
  const bad = [];
  const keys = perms.map((x) => x.key);
  if (keys.length !== 63 || new Set(keys).size !== 63 || !KEYS_179.every((k) => keys.includes(k))) bad.push(`keys ${keys.length} / unique ${new Set(keys).size} (want 61 + 179's 2)`);
  const fmt = keys.filter((k) => !/^[a-z][a-z_]*\.[a-z][a-z_]*$/.test(k));
  if (fmt.length) bad.push(`key format: ${fmt.join(', ')}`);
  const oo = perms.filter((x) => x.ownerOnly).map((x) => x.key).sort();
  if (JSON.stringify(oo) !== JSON.stringify(OWNER_ONLY)) bad.push(`owner-only ${oo.join(',')} ≠ the owner's 11`);
  for (const [k, list] of Object.entries(presets)) {
    if (k === 'admin') { if (list !== 'ASSIGNABLE') bad.push('admin preset is not every assignable key'); continue; }
    const unknown = list.filter((x) => !keys.includes(x));
    const owner = list.filter((x) => OWNER_ONLY.includes(x));
    if (unknown.length || owner.length || new Set(list).size !== list.length) bad.push(`${k}: unknown ${unknown} owner-only ${owner} dup ${list.length - new Set(list).size}`);
  }
  const sizes = Object.entries(presets).filter(([k]) => k !== 'admin').map(([k, v]) => `${k}=${v.length}`).join(',');
  if (sizes !== 'staff=31,faculty=2,support=6,moderator=3' || !STAFF_179.every((k) => presets.staff.includes(k))) bad.push(`preset sizes ${sizes}`);
  return { ok: bad.length === 0, detail: bad.join('; ') };
}

function o2(s) {
  const perms = loadPerms(s.perms).perms.filter((p) => !KEYS_179.includes(p.key)); // 178's part of the catalog
  const ins = s.mig.slice(s.mig.indexOf('INSERT INTO public.permission_catalog (key, area, label, owner_only) VALUES'));
  const block = ins.slice(0, ins.indexOf(');\n') + 2);
  const rows = [...block.matchAll(/\('([^']+)', '([^']+)', '((?:[^']|'')*)', (true|false)\)/g)].map((m) => ({ key: m[1], area: m[2], label: m[3].replace(/''/g, "'"), ownerOnly: m[4] === 'true' }));
  const diff = perms.filter((p, i) => JSON.stringify(p) !== JSON.stringify(rows[i])).map((p) => p.key);
  return { ok: rows.length === perms.length && perms.length === 61 && diff.length === 0, detail: `sql ${rows.length} / ts ${perms.length}; differ: ${diff.slice(0, 5).join(', ')}` };
}

function o3(s) {
  const { presets } = loadPerms(s.perms);
  const bad = [];
  if (!/\('admin', 'Admin', ARRAY\(SELECT c\.key FROM public\.permission_catalog c WHERE NOT c\.owner_only ORDER BY c\.key\)\)/.test(s.mig)) bad.push('admin preset is not "every non-owner-only catalog key"');
  for (const [k, name] of [['staff', 'Staff'], ['faculty', 'Faculty'], ['support', 'Support'], ['moderator', 'Moderator']]) {
    const m = s.mig.match(new RegExp(`\\('${k}', '${name}', ARRAY\\[([^\\]]*)\\]::text\\[\\]\\)`));
    const got = m ? [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]) : null;
    if (!got || JSON.stringify(got) !== JSON.stringify(presets[k].filter((x) => k !== 'staff' || !STAFF_179.includes(x)))) bad.push(`${k}: sql ≠ PRESETS`);
  }
  if (!/'admin=50,faculty=2,moderator=3,staff=30,support=6'/.test(s.mig)) bad.push('post-check of preset sizes missing');
  return { ok: bad.length === 0, detail: bad.join('; ') };
}

/** every CREATE FUNCTION: name(args) → header (up to AS $) */
function functions(sql) {
  const out = {};
  for (const m of sql.matchAll(/CREATE (OR REPLACE )?FUNCTION public\.(\w+)\(([^)]*)\)([\s\S]*?)AS \$\$/g)) out[`${m[2]}(${m[3]})`] = { replace: Boolean(m[1]), head: m[4] };
  return out;
}

function o4(s) {
  const bad = [];
  const fns = functions(s.mig);
  const names = Object.keys(fns);
  if (names.length !== 15) bad.push(`${names.length} functions (want 15)`);
  for (const [sig, f] of Object.entries(fns)) {
    if (!/SET search_path = ''/.test(f.head)) bad.push(`${sig}: search_path not ''`);
    const def = /SECURITY DEFINER/.test(f.head);
    if (def !== Boolean(DEFINER[sig])) bad.push(`${sig}: SECURITY DEFINER ${def}, reviewed ${Boolean(DEFINER[sig])}`);
  }
  const missing = Object.keys(DEFINER).filter((k) => !fns[k]);
  if (missing.length) bad.push(`not created: ${missing.join(', ')}`);
  const flat = s.mig.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n').replace(/\s+/g, ' '); // code only, no comments
  const sigTypes = (sig) => sig.replace(/\(([^)]*)\)/, (_, a) => `(${a.split(',').map((x) => x.trim().split(' ').slice(1).join(' ')).filter(Boolean).join(', ')})`);
  const grantAuth = (flat.match(/GRANT EXECUTE ON FUNCTION ([^;]*?) TO authenticated;/) || [])[1] || '';
  const grantSvc = (flat.match(/GRANT EXECUTE ON FUNCTION ([^;]*?) TO service_role;/) || [])[1] || '';
  for (const [sig, who] of Object.entries(DEFINER)) {
    const t = `public.${sigTypes(sig)}`;
    if (who === 'authenticated' && !grantAuth.includes(t)) bad.push(`${t} not granted to authenticated`);
    if (who === 'service_role' && (!grantSvc.includes(t) || grantAuth.includes(t))) bad.push(`${t} not service_role only`);
  }
  if ((flat.match(/GRANT /g) || []).length !== 2) bad.push('a GRANT other than the two reviewed ones');
  if (/\bTO (anon|PUBLIC)\b/i.test(flat)) bad.push('a grant to anon / PUBLIC');
  const revoked = (flat.match(/REVOKE ALL ON FUNCTION ([^;]*?) FROM PUBLIC, anon, authenticated, service_role;/g) || []).join(' ');
  const notRevoked = names.filter((sig) => !revoked.includes(`public.${sigTypes(sig)}`));
  if (notRevoked.length) bad.push(`not revoked from every client role: ${notRevoked.join(', ')}`);
  if (!flat.includes(`REVOKE ALL ON ${TABLES.map((t) => `public.${t}`).join(', ')} FROM PUBLIC, anon, authenticated, service_role;`)) bad.push('the 5 tables are not REVOKEd from every client role');
  if (TABLES.some((t) => !flat.includes(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;`))) bad.push('RLS not enabled on every table');
  return { ok: bad.length === 0, detail: bad.join('; ') };
}

function o5(s) {
  const bad = [];
  const code = s.mig.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');
  if (/CREATE OR REPLACE/i.test(code)) bad.push('CREATE OR REPLACE');
  if (/\bDROP\b/i.test(code)) bad.push('DROP');
  if (/CREATE POLICY|ALTER POLICY/i.test(code)) bad.push('a policy');
  if (/^\s*(BEGIN|COMMIT)\s*;/im.test(code)) bad.push('BEGIN / COMMIT (the runner owns the transaction)');
  const altered = [...code.matchAll(/ALTER TABLE (?:ONLY )?public\.(\w+)/g)].map((m) => m[1]).filter((t) => !TABLES.includes(t));
  if (altered.length) bad.push(`ALTER of an existing table: ${altered.join(', ')}`);
  if (/(INSERT INTO|UPDATE|DELETE FROM)\s+auth\./i.test(code)) bad.push('a write to auth.*');
  if (/raw_app_meta_data\s*=|raw_user_meta_data|user_metadata/i.test(code)) bad.push('app_metadata changed or user_metadata used');
  const created = [...code.matchAll(/CREATE TABLE public\.(\w+)/g)].map((m) => m[1]);
  if (JSON.stringify(created) !== JSON.stringify(TABLES)) bad.push(`tables ${created.join(',')}`);
  if (!/RBAC_178_PREFLIGHT: 177 is not applied/.test(code) || !/RBAC_178_PREFLIGHT: the Owner candidate has no verified authenticator/.test(code)) bad.push('preflight incomplete');
  if ((code.match(/@\(courage-library\\\.test\|example\\\.test\|couragelibrary\\\.internal\)\$/g) || []).length !== 3) bad.push('the Owner rule does not use the 3 QA test domains of lib/admin/test-accounts.ts (3 places)');
  const dom = (read('lib/admin/test-accounts.ts').match(/TEST_ACCOUNT_DOMAINS = \[([^\]]*)\]/) || [])[1] || '';
  if (dom.replace(/\s/g, '') !== '"@courage-library.test","@example.test","@couragelibrary.internal"') bad.push('lib/admin/test-accounts.ts domains changed: update 178\'s rule');
  return { ok: bad.length === 0, detail: bad.join('; ') };
}

function o6(s) {
  const bad = [];
  const sigTypes = (sig) => sig.replace(/\(([^)]*)\)/, (_, a) => `(${a.split(',').map((x) => x.trim().split(' ').slice(1).join(' ')).filter(Boolean).join(', ')})`);
  for (const sig of Object.keys(functions(s.mig))) if (!s.rb.includes(`DROP FUNCTION IF EXISTS public.${sigTypes(sig)};`)) bad.push(`not dropped: ${sig}`);
  for (const t of TABLES) if (!s.rb.includes(`DROP TABLE IF EXISTS public.${t};`)) bad.push(`table not dropped: ${t}`);
  if ((s.rb.match(/^-- ROLLBACK-CHAIN:/gm) || []).length !== 1) bad.push('ROLLBACK-CHAIN line');
  if (/admin_audit_logs/.test(s.rb.split('\n').filter((l) => !l.startsWith('--')).join('\n'))) bad.push('the rollback touches the audit log');
  if (/CASCADE/i.test(s.rb)) bad.push('CASCADE in the rollback');
  return { ok: bad.length === 0, detail: bad.join('; ') };
}

function o7(s) {
  let a;
  try { a = JSON.parse(s.allow); } catch { return { ok: false, detail: 'allow-list does not parse' }; }
  const bad = [];
  for (const [sig, who] of Object.entries(DEFINER)) {
    const e = a.functions[sig];
    const cls = who === 'authenticated' ? 'A' : 'B-service';
    // 179 adds anon to fn_has_permission (policies TO public evaluate it; always false for anon) — RBAC-179 checks that
    const client = sig === 'fn_has_permission(p_key text)' ? '["anon","authenticated"]' : who === 'authenticated' ? '["authenticated"]' : '[]';
    if (!e || e.class !== cls || JSON.stringify(e.client) !== client || e.search_path !== '""' || e.pending_migration !== undefined || !/^RBAC-FIX 178/.test(e.reason || '')) bad.push(sig);
  }
  if (!a.rules.some((r) => /^RBAC-FIX 178 \(owner decisions 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md\): max total \/ client_executable_callable \/ A raised by exactly 6 for fn_is_owner, .*max total raised by exactly 1 and B-service by 1 for fn_team_roles_of/.test(r))) bad.push('rule line');
  if (Object.keys(a.functions).some((k) => /^fn_team__/.test(k))) bad.push('an INVOKER helper is listed');
  return { ok: bad.length === 0, detail: bad.join('; ') };
}

function o8(s) {
  const bad = [];
  if (!/^#!\/usr\/bin\/env node\nrequire\('\.\.\/db\/safe-net\.cjs'\);/.test(s.live)) bad.push('safe-net is not required first');
  if (!/withLiveTransaction\(c, async \(\) => \{\n\s*if \(PRE\) await c\.query\(SQL\);/.test(s.live)) bad.push('blocks are not rolled-back transactions running the migration under --pre');
  if (!/if \(!LOCAL\) throw new Error\('--seed is LOCAL ONLY/.test(s.live)) bad.push('--seed is not refused without --local');
  if (!/host: '127\.0\.0\.1'/.test(s.live)) bad.push('--local is not 127.0.0.1');
  if (!/if \(!FULL\) throw new Error\('makeOwner needs --pre or --local'\)/.test(s.live)) bad.push('the Owner swap (DDL) is not limited to --pre / --local');
  for (let i = 1; i <= 12; i += 1) if (!s.live.includes(`'R-${i} `) && !s.live.includes(`\`R-${i} `)) bad.push(`R-${i} missing`);
  if (/console\.log\([^)]*\b(email|user_id|uid)\b/.test(s.live)) bad.push('an id or e-mail may be printed');
  return { ok: bad.length === 0, detail: bad.join('; ') };
}

let fails = 0;
const t = (name, fn, src, controls) => {
  let r;
  try { r = fn(src); } catch (e) { r = { ok: false, detail: String(e.message || e) }; }
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${name}${r.ok ? '' : ' — ' + r.detail}`);
  if (!r.ok) fails += 1;
  for (const [n, mut] of controls) {
    const bent = { ...src, ...mut(src) };
    if (Object.keys(bent).every((k) => bent[k] === src[k])) { console.log(`FAIL  NC ${n}: the mutation changed nothing`); fails += 1; continue; }
    let x;
    try { x = fn(bent); } catch { x = { ok: false }; }
    console.log(`${x.ok ? 'FAIL' : 'PASS'}  NC ${n} → ${x.ok ? 'NOT CAUGHT' : 'FAILS'}`);
    if (x.ok) fails += 1;
  }
};
const sub = (k, a, b) => (s) => ({ [k]: s[k].replace(a, b) });

t('O-1 permissions.ts: 61 + 179\'s 2 keys, the 11 owner-only, presets valid', o1, SRC, [
  ['payments.view made assignable', sub('perms', 'p("payments.view", "money", "See payments and every money figure", true)', 'p("payments.view", "money", "See payments and every money figure")')],
  ['an owner-only key in the Staff preset', sub('perms', '"tickets.view",', '"tickets.view", "pro.grant",')],
]);
t('O-2 the catalog INSERT = PERMISSIONS', o2, SRC, [
  ['a label changed in SQL', sub('mig', "'Approve refunds', true", "'Approve refund', true")],
  ['owner-only dropped in SQL', sub('mig', "('roles.manage', 'money', 'Manage team roles and members', true)", "('roles.manage', 'money', 'Manage team roles and members', false)")],
]);
t('O-3 the presets in SQL = PRESETS', o3, SRC, [
  ['a key added to the SQL Support preset', sub('mig', "'question_reports.manage']::text[]", "'question_reports.manage', 'students.view_basic']::text[]")],
  ['admin includes owner-only keys', sub('mig', 'WHERE NOT c.owner_only ORDER BY c.key', 'ORDER BY c.key')],
]);
t('O-4 functions: search_path, the 7 SECURITY DEFINER, grants', o4, SRC, [
  ['a helper made SECURITY DEFINER', sub('mig', "RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$\n    SELECT NOT public.fn_admin_mfa_required()", "RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$\n    SELECT NOT public.fn_admin_mfa_required()")],
  ['fn_team_roles_of granted to authenticated', sub('mig', 'public.fn_team_member_set(uuid, uuid[])\n    TO authenticated;', 'public.fn_team_member_set(uuid, uuid[]), public.fn_team_roles_of(uuid[])\n    TO authenticated;')],
  ['a grant to anon', sub('mig', 'GRANT EXECUTE ON FUNCTION public.fn_team_roles_of(uuid[]) TO service_role;', 'GRANT EXECUTE ON FUNCTION public.fn_team_roles_of(uuid[]) TO service_role;\nGRANT EXECUTE ON FUNCTION public.fn_my_access() TO anon;')],
  ['search_path dropped', sub('mig', "RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$", 'RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER AS $$')],
  ['service_role keeps table access', sub('mig', 'public.team_owner\n    FROM PUBLIC, anon, authenticated, service_role;', 'public.team_owner\n    FROM PUBLIC, anon, authenticated;')],
]);
t('O-5 additive only, preflight, the Owner rule', o5, SRC, [
  ['an existing helper replaced', sub('mig', '-- ------------------------------------------------------------------ 8. seed', 'CREATE OR REPLACE FUNCTION public.fn_jwt_is_admin() RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;\n-- ------------------------------------------------------------------ 8. seed')],
  ['app_metadata rewritten', sub('mig', '-- ------------------------------------------------------------------ 8. seed', "UPDATE auth.users SET raw_app_meta_data = '{}';\n-- ------------------------------------------------------------------ 8. seed")],
  ['one QA domain only', sub('mig', "WHERE u.raw_app_meta_data ->> 'role' = 'admin' AND lower(COALESCE(u.email, '')) !~ '@(courage-library\\.test|example\\.test|couragelibrary\\.internal)$';", "WHERE u.raw_app_meta_data ->> 'role' = 'admin' AND lower(COALESCE(u.email, '')) NOT LIKE '%@courage-library.test';")],
]);
t('O-6 the rollback drops every 178 object', o6, SRC, [
  ['a function not dropped', sub('rb', 'DROP FUNCTION IF EXISTS public.fn_has_permission(text);\n', '')],
  ['a table not dropped', sub('rb', 'DROP TABLE IF EXISTS public.team_owner;\n', '')],
]);
t('O-7 the SECDEF allow-list entries (178 applied: no pending marker)', o7, SRC, [
  ['a pending marker left behind', sub('allow', '"fn_team_roles_of(p_user_ids uuid[])": {', '"fn_team_roles_of(p_user_ids uuid[])": {\n   "pending_migration": "20261220000178_team_access_model.sql",')],
  ['an entry removed', sub('allow', '"fn_team_roles_of(p_user_ids uuid[])"', '"fn_team_roles_of_x(p_user_ids uuid[])"')],
  ['the rule line removed', sub('allow', '"RBAC-FIX 178 (owner decisions', '"RBAC-FIX 179 (owner decisions')],
]);
t('O-8 the live gate RBAC-178-LIVE', o8, SRC, [
  ['--seed allowed on production', sub('live', "if (!LOCAL) throw new Error('--seed is LOCAL ONLY", "if (false) throw new Error('--seed is LOCAL ONLY")],
  ['R-9 removed', (x) => ({ live: x.live.split('R-9 ').join('R9 ') })],
]);
console.log(`RBAC-178: ${fails === 0 ? 'ALL PASS' : `${fails} FAILURE(S)`}`);
process.exit(fails === 0 ? 0 : 1);
