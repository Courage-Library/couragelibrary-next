#!/usr/bin/env node
/**
 * RBAC-RB — Settings › Team & roles (/admin/team; owner brief 20 Dec 2026, mockup #127). OFFLINE.
 *   RB-1 OWNER ONLY, page: the page's first statement is requireAdminPage({ permission: "roles.manage", path:
 *        "/admin/team" }); roles.manage is an owner-only key (lib/auth/permissions.ts); the sidebar tab and the layout's
 *        ROUTE_PERMISSIONS name the same key (staff / admins / students get the 404 before the page runs)
 *   RB-2 OWNER ONLY, actions: every exported action's first two statements are the roles.manage guard and its early return
 *   RB-3 no new privileged path: the team files call only the five Owner-only functions (180's two reads, 178's three
 *        writers) with the user's own session — no service role, no direct team_* table access, no audit insert; the only
 *        table read is admin_audit_logs (TEAM_* rows, actor_email never selected); the quarantine tag only in the service
 *   RB-4 the refusals before each write: adding takes NO account id from the browser (the typed address is looked up
 *        again and must be OK); a change / remove targets a current non-Owner member (memberTarget); a role given to a
 *        member is not archived (canAssignRole); a role save is validated (validateRoleInput); presets are never archived
 *   RB-5 the model (lib/admin/team-access.ts, transpiled and run): parse fails closed, unknown keys dropped, an address in
 *        the mask field never survives, owner-only / unknown permissions refused, archived roles not assignable, the
 *        Owner never a target, activity sentences never hold an address, role keys valid
 *   RB-6 no e-mail in output: the page, the view and the action results never read or return an address (userEmail,
 *        a raw email field, the typed address in a server message)
 *   RB-7 negative controls: each broken variant FAILS its check
 * Run: node scripts/test_rbac_rb.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const F = {
  page: 'app/(site)/admin/team/page.tsx',
  actions: 'app/(site)/admin/team/actions.ts',
  view: 'app/(site)/admin/team/team-view.tsx',
  service: 'services/team-access.service.ts',
  model: 'lib/admin/team-access.ts',
  nav: 'lib/admin/nav.ts',
  perms: 'lib/auth/permissions.ts',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, fs.readFileSync(path.join(ROOT, f), 'utf8')]));
let pass = 0;
let fail = 0;
const out = (ok, id, label, info) => {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id} ${label}${info ? ' — ' + info : ''}`);
};
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`])\/\/.*$/gm, '$1');
const ALLOWED_RPC = ['fn_team_overview', 'fn_team_find_account', 'fn_team_member_set', 'fn_team_role_save', 'fn_team_role_archive'];
const ACTIONS = ['findTeamAccountAction', 'addTeamMemberAction', 'setTeamMemberRoleAction', 'removeTeamMemberAction', 'saveTeamRoleAction', 'archiveTeamRoleAction'];

// ------------------------------------------------------------------ RB-1
function rb1(S) {
  const p = [];
  const body = /export default async function \w+\([^)]*\)[^{]*\{\s*([^\n]+)/.exec(strip(S.page));
  if (!body || !/^const \w+ = await requireAdminPage\(\{ permission: "roles\.manage", path: "\/admin\/team" \}\);$/.test(body[1].trim())) p.push(`page's first statement: ${body ? body[1].trim().slice(0, 90) : '(none)'}`);
  if (/requireTeamPage|allowAal1/.test(S.page)) p.push('page uses a team-wide guard');
  if (!/p\("roles\.manage", "[a-z_]+", "[^"]+", true\)/.test(S.perms)) p.push('roles.manage is not owner-only in permissions.ts');
  // RBAC-RB follow-up (owner 23 Dec 2026): a direct item of the Settings group (was a Settings tab)
  if (!/\{ label: "Team & roles", href: "\/admin\/team", icon: "team", permission: "roles\.manage" \}/.test(S.nav)) p.push('sidebar item missing / wrong key');
  if (!/\["\/admin\/team", "roles\.manage"\]/.test(S.nav)) p.push('ROUTE_PERMISSIONS: /admin/team → roles.manage missing');
  if (/\["\/admin\/team\/[^"]*"/.test(S.nav)) p.push('an unexpected /admin/team/* route entry');
  return p;
}

// ------------------------------------------------------------------ RB-2
function rb2(S) {
  const p = [];
  const src = strip(S.actions);
  if (!/^"use server";/.test(S.actions.trimStart())) p.push('actions.ts is not "use server"');
  const exported = [...src.matchAll(/export async function (\w+)\(/g)].map((m) => m[1]);
  if (JSON.stringify([...exported].sort()) !== JSON.stringify([...ACTIONS].sort())) p.push(`exported actions: ${exported.join(', ')}`);
  if (/export (const|let|function) /.test(src.replace(/export async function \w+\(/g, ''))) p.push('another export (only the six actions + types)');
  for (const name of exported) {
    const m = new RegExp(`export async function ${name}\\([^)]*\\)[^\\n]*\\{\\n\\s*([^\\n]+)\\n\\s*([^\\n]+)`).exec(src);
    const ok = m && m[1].trim() === 'const __auth = await guardAdminAction({ permission: "roles.manage" });' && m[2].trim() === 'if (!__auth.ok) return __auth;';
    if (!ok) p.push(`${name}: first statements are not the roles.manage guard`);
  }
  return p;
}

// ------------------------------------------------------------------ RB-3
function rb3(S) {
  const p = [];
  const all = ['page', 'actions', 'view', 'service', 'model'].map((k) => [k, strip(S[k])]);
  for (const [k, s] of all) {
    for (const m of s.matchAll(/\.rpc\(\s*"([a-z_0-9]+)"/g)) if (!ALLOWED_RPC.includes(m[1])) p.push(`${k}: rpc ${m[1]}`);
    if (/\.rpc\(\s*[^"\s]/.test(s)) p.push(`${k}: rpc with a computed name`);
    if (/createAdminServerSupabaseClient|createServiceRoleClient|SERVICE_ROLE|service_role|supabase-js"|createClient\(/i.test(s)) p.push(`${k}: a service-role / raw client`);
    for (const m of s.matchAll(/\.from\(\s*"([a-z_]+)"/g)) if (!(k === 'service' && m[1] === 'admin_audit_logs')) p.push(`${k}: table ${m[1]}`);
    if (/\.from\([^)]*\)[\s\S]{0,300}?\.(insert|upsert|update|delete)\(/.test(s)) p.push(`${k}: a direct table write`);
    if (k !== 'service' && /quarantinedClient|TYPES-1:C-RBAC-RB-180/.test(s)) p.push(`${k}: uses the quarantine`);
    if (k !== 'service' && /createServerSupabaseClient|@\/lib\/supabase\//.test(s)) p.push(`${k}: builds its own database client`);
  }
  const svc = strip(S.service);
  if (!/^import "server-only";/.test(S.service)) p.push('service is not server-only');
  const used = [...svc.matchAll(/\.rpc\(\s*"([a-z_0-9]+)"/g)].map((m) => m[1]).sort();
  if (JSON.stringify(used) !== JSON.stringify([...ALLOWED_RPC].sort())) p.push(`service rpcs: ${used.join(', ')}`);
  const sel = /\.from\("admin_audit_logs"\)\s*\.select\("([^"]+)"\)\s*\.like\("action_type", "TEAM_%"\)/.exec(svc);
  if (!sel) p.push('audit read is not admin_audit_logs → select → TEAM_% only');
  else if (/actor_email|\*/.test(sel[1])) p.push(`audit read selects ${sel[1]}`);
  // 180 applied 23 Dec 2026 (types regenerated): only fn_team_role_save stays untyped (NULL id on create); the two 180 reads are
  // typed calls on the same session client
  if ((svc.match(/quarantinedClient\(sb, TAG\)/g) || []).length !== 1) p.push('quarantine: not exactly the one untyped call (fn_team_role_save)');
  if (!/quarantinedClient\(sb, TAG\)\.rpc\("fn_team_role_save"/.test(svc)) p.push('fn_team_role_save is not the quarantined call');
  if (/quarantinedClient\(sb, TAG\)\.rpc\("fn_team_(member_set|role_archive|overview|find_account)"/.test(svc)) p.push('a typed call goes through the quarantine');
  for (const fn of ['fn_team_overview', 'fn_team_find_account']) if (!new RegExp(`const sb = await createServerSupabaseClient\\(\\);\\s*const \\{ data, error \\} = await sb\\.rpc\\("${fn}"`).test(svc)) p.push(`${fn} is not a typed call on the session client`);
  return p;
}

// ------------------------------------------------------------------ RB-4
function fnBody(src, name) {
  const i = src.indexOf(`export async function ${name}(`);
  if (i < 0) return '';
  const j = src.indexOf('\nexport async function ', i + 10);
  return src.slice(i, j < 0 ? undefined : j);
}
function rb4(S) {
  const p = [];
  const a = strip(S.actions);
  const add = fnBody(a, 'addTeamMemberAction');
  if (!/addTeamMemberAction\(payload: \{ email: string; roleId: string \}\)/.test(add)) p.push('add: payload is not { email, roleId }');
  if (/payload\??\.(userId|user_id|id)\b/.test(add)) p.push('add: reads an account id from the browser');
  if (!/findTeamAccount\(email\)/.test(add) || !/if \(found\.reason !== "OK" \|\| !found\.userId\) return/.test(add)) p.push('add: the address is not looked up again / not required OK');
  if (!/setMemberRoles\(found\.userId, \[role\.id\]\)/.test(add)) p.push('add: does not write the looked-up account with one role');
  for (const n of ['addTeamMemberAction', 'setTeamMemberRoleAction']) {
    const b = fnBody(a, n);
    if (!/const role = canAssignRole\(ov, payload\?\.roleId\);\s*if \(!role\) return refused\("INVALID_ROLE"\);/.test(b)) p.push(`${n}: archived role not refused first`);
  }
  for (const n of ['setTeamMemberRoleAction', 'removeTeamMemberAction']) {
    const b = fnBody(a, n);
    if (!/const t = memberTarget\(ov, payload\?\.userId\);\s*if \(!t\.ok\) return refused\(t\.code\);/.test(b) || !/setMemberRoles\(t\.person\.userId,/.test(b)) p.push(`${n}: the target is not a checked non-Owner member`);
  }
  if (!/setMemberRoles\(t\.person\.userId, \[\]\)/.test(fnBody(a, 'removeTeamMemberAction'))) p.push('remove: does not set an empty role list');
  const save = fnBody(a, 'saveTeamRoleAction');
  if (!/const v = validateRoleInput\(ov, [^)]*\);\s*if \(!v\.ok\) return refused\(v\.code\);/.test(save) || !/permissions: v\.permissions/.test(save)) p.push('save: input not validated / raw permissions sent');
  if (!/if \(existing\?\.archived\) return refused\("ARCHIVED"\);/.test(save)) p.push('save: an archived role is edited');
  if (!/if \(role\.builtin\) return refused\("PRESET_ARCHIVE"\);/.test(fnBody(a, 'archiveTeamRoleAction'))) p.push('archive: a preset can be archived');
  for (const n of ACTIONS) if (n !== 'findTeamAccountAction' && !/revalidatePath\(PATH\)/.test(fnBody(a, n))) p.push(`${n}: no revalidatePath`);
  return p;
}

// ------------------------------------------------------------------ RB-5 the model, run
function loadModel(src) {
  const file = path.join(ROOT, F.model);
  const m = new Module(file, module);
  m.filename = file;
  m._compile(ts.transpileModule(src, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, file);
  return m.exports;
}
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BUL = '\u2022\u2022\u2022\u2022';
function fixture() {
  return {
    ok: true,
    catalog: [
      { key: 'questions.view', area: 'questions', label: 'See questions', owner_only: false },
      { key: 'questions.edit', area: 'questions', label: 'Edit questions', owner_only: false },
      { key: 'roles.manage', area: 'money', label: 'Manage team', owner_only: true },
    ],
    roles: [
      { id: U(11), key: 'staff', name: 'Staff', description: null, builtin: true, archived: false, permissions: ['questions.view'], member_count: 1 },
      { id: U(12), key: 'old_role_ab12', name: 'Old role', description: 'x', builtin: false, archived: true, permissions: ['questions.edit'], member_count: 1 },
    ],
    people: [
      { user_id: U(1), is_owner: true, name: 'Owner', email_masked: `ow${BUL}@example.test`, email_verified: true, test_account: false, mfa_on: true, last_sign_in_at: null, member_since: null, role_ids: [] },
      { user_id: U(2), is_owner: false, name: null, email_masked: `ra${BUL}@example.test`, email_verified: true, test_account: false, mfa_on: false, last_sign_in_at: '2026-12-20T05:00:00Z', member_since: '2026-12-01T00:00:00Z', role_ids: [U(11)], email: 'raw.person@example.test' },
      { user_id: U(3), is_owner: false, name: 'Archived only', email_masked: 'leak.address@example.test', email_verified: true, test_account: false, mfa_on: true, last_sign_in_at: null, member_since: null, role_ids: [U(12)] },
    ],
  };
}
function rb5(src) {
  const p = [];
  let M;
  try { M = loadModel(src); } catch (e) { return [`model does not load: ${String(e.message).slice(0, 120)}`]; }
  const ov = M.parseTeamOverview(fixture());
  if (!ov) return ['the fixture overview does not parse'];
  // fail closed
  const bad = [
    ['ok false', { ...fixture(), ok: false }],
    ['no people', { ...fixture(), people: undefined }],
    ['two owners', { ...fixture(), people: fixture().people.map((x) => ({ ...x, is_owner: true })) }],
    ['no owner', { ...fixture(), people: fixture().people.map((x) => ({ ...x, is_owner: false })) }],
    ['bad uuid', { ...fixture(), people: [{ ...fixture().people[0], user_id: '1 OR 1=1' }] }],
    ['bad role key', { ...fixture(), roles: [{ ...fixture().roles[0], key: 'Owner!' }] }],
    ['not an object', 'ok'],
  ];
  for (const [label, raw] of bad) if (M.parseTeamOverview(raw) !== null) p.push(`parse accepts: ${label}`);
  // no address survives the parse (unknown keys dropped, a raw address in the mask field becomes bullets)
  const json = JSON.stringify(ov);
  if (/raw\.person|leak\.address|"email"/.test(json)) p.push('an address / raw email key survives the parse');
  if (ov.people[2].emailMasked !== BUL) p.push(`raw address in email_masked → ${ov.people[2].emailMasked}`);
  if (ov.people[1].emailMasked !== `ra${BUL}@example.test`) p.push('a valid mask is not kept');
  // roles
  if (M.canAssignRole(ov, U(12)) !== null) p.push('an archived role is assignable');
  if (!M.canAssignRole(ov, U(11))) p.push('an active role is not assignable');
  if (M.canAssignRole(ov, 'x') !== null || M.canAssignRole(ov, U(99)) !== null) p.push('an unknown role is assignable');
  const t0 = M.memberTarget(ov, U(1));
  if (t0.ok || t0.code !== 'IS_OWNER') p.push('the Owner is a target');
  if (!M.memberTarget(ov, U(2)).ok || M.memberTarget(ov, U(77)).ok) p.push('memberTarget: member / stranger wrong');
  const v = (perms, name = 'Support') => M.validateRoleInput(ov, { name, description: '', permissions: perms });
  if (v(['roles.manage']).code !== 'OWNER_ONLY_PERMISSION') p.push('an owner-only permission is accepted');
  if (v(['questions.view', 'roles.manage']).code !== 'OWNER_ONLY_PERMISSION') p.push('an owner-only permission inside a list is accepted');
  if (v(['no.such_key']).code !== 'UNKNOWN_PERMISSION') p.push('an unknown permission is accepted');
  if (v(['questions.view'], 'Owner').code !== 'INVALID_INPUT' || v(['questions.view'], 'x').code !== 'INVALID_INPUT') p.push('the name "Owner" / a 1-letter name is accepted');
  const good = v(['questions.edit', 'questions.view', 'questions.view']);
  if (!good.ok || good.permissions.join(',') !== 'questions.edit,questions.view') p.push('a valid role is refused / not de-duplicated');
  // counts and names
  if (M.memberPermissionCount(ov, ov.people[2]) !== 0) p.push('an archived role still counts permissions');
  if (M.roleNames(ov, ov.people[0]) !== 'Owner') p.push('the Owner row is not tagged Owner');
  if (M.roleNames(ov, ov.people[2]) !== 'Old role (archived)') p.push(`an archived role is not marked: ${M.roleNames(ov, ov.people[2])}`);
  // keys
  for (const [n, tail] of [['Content team', 'a1b2c3'], ['owner', 'x'], ['123', 'ff'], ['!!!', '9z'], ['Owner', '']]) {
    const k = M.newRoleKey(n, tail);
    if (!/^[a-z][a-z0-9_]{1,39}$/.test(k) || k === 'owner') p.push(`newRoleKey(${n}) → ${k}`);
  }
  // find answers
  if (M.parseFindAnswer({ ok: true, reason: 'OK', user_id: null }) !== null) p.push('find OK without an id is accepted');
  if (M.parseFindAnswer({ ok: true, reason: 'TEST_ACCOUNT', user_id: U(5) }) !== null) p.push('a refused find with an id is accepted');
  if (M.parseFindAnswer({ ok: true, reason: 'SOMETHING', user_id: null }) !== null) p.push('an unknown reason is accepted');
  if (M.normaliseEmailInput('%@example.test') !== null || M.normaliseEmailInput('a*@x.test') !== null || M.normaliseEmailInput('two@a.test,b@c.test') === 'two@a.test,b@c.test') p.push('a wildcard / list address is accepted');
  // activity
  const row = (o) => ({ id: U(50), actorId: U(1), targetId: U(2), oldValue: null, newValue: null, at: '2026-12-20T05:00:00Z', ...o });
  const acts = [
    row({ action: 'TEAM_MEMBER_SET', oldValue: { roles: [] }, newValue: { roles: ['staff'] } }),
    row({ action: 'TEAM_MEMBER_SET', oldValue: { roles: ['staff'] }, newValue: { roles: [] } }),
    row({ action: 'TEAM_ROLE_CREATE', actorId: null, newValue: { name: 'Mail me at boss@corp.example.com', permissions: ['questions.view'] } }),
    row({ action: 'TEAM_ROLE_UPDATE', actorId: U(2), oldValue: { name: 'A', permissions: [] }, newValue: { name: 'B', permissions: ['questions.view'] } }),
    row({ action: 'TEAM_MEMBER_SET', targetId: U(3), actor_email: 'x@y.test', oldValue: { roles: ['staff'] }, newValue: { roles: ['old_role_ab12'] } }),
  ].map((r) => M.describeTeamActivity(r, ov, U(1)));
  const text = JSON.stringify(acts);
  if (/[^\s@\u2022]@[a-z]/i.test(text.replace(new RegExp(`[a-z]{2}${BUL}@example\\.test`, 'g'), ''))) p.push(`an address in an activity sentence: ${text.slice(0, 160)}`);
  if (!acts[0].what.includes(`ra${BUL}@example.test`)) p.push(`a member without a name loses the masked address: ${acts[0].what}`);
  if (acts[0].who !== 'You' || acts[2].who !== 'System') p.push('actor: the Owner is not "You" / null is not "System"');
  if (!/^Added .+ as Staff$/.test(acts[0].what) || !/^Removed .+ from the team/.test(acts[1].what)) p.push(`member sentences: ${acts[0].what} | ${acts[1].what}`);
  return p;
}

// ------------------------------------------------------------------ RB-6
function rb6(S) {
  const p = [];
  for (const k of ['page', 'view', 'actions', 'service']) {
    const s = strip(S[k]).replace(/payload\?\.email\b/g, "PAYLOAD_TYPED");
    if (/userEmail|actor_email|\.email\b(?!Masked|Verified)|user_email|auth\.users/.test(s)) p.push(`${k}: reads an address field`);
  }
  if (/\$\{email|\+ email\b/.test(strip(S.actions))) p.push('actions: the typed address in a server message');
  if (/email:/.test(strip(S.page))) p.push('page: passes an address to the view');
  if (!/emailMasked/.test(S.view) || /\bp\.email\b|person\.email\b(?!Masked|Verified)/.test(S.view)) p.push('view: shows something other than the masked address');
  if (!/They must set up an authenticator before opening any admin page\./.test(S.view)) p.push('the MFA note is missing');
  return p;
}

const CHECKS = [
  ['RB-1', 'OWNER ONLY page: roles.manage guard first, owner-only key, sidebar + ROUTE_PERMISSIONS', rb1],
  ['RB-2', 'OWNER ONLY actions: every action starts with the roles.manage guard', rb2],
  ['RB-3', 'no new privileged path: only the five Owner-only functions with the user session; audit read without actor_email', rb3],
  ['RB-4', 'refusals before each write: no account id from the browser, non-Owner target, no archived role, validated role, presets not archived', rb4],
  ['RB-5', 'the model: fail-closed parse, no address survives, owner-only / unknown refused, activity sentences without an address', (S) => rb5(S.model)],
  ['RB-6', 'no e-mail in output (page, view, action results); the MFA note is shown', rb6],
];
for (const [id, label, fn] of CHECKS) {
  const p = fn(SRC);
  out(p.length === 0, id, label, p.length ? p.slice(0, 4).join('; ') : '');
}

// ------------------------------------------------------------------ RB-7 negative controls
const NC = [
  ['page guard on a team-wide key', 'page', (s) => s.replace('permission: "roles.manage", path: "/admin/team"', 'permission: "system.view", path: "/admin/team"'), rb1],
  ['ROUTE_PERMISSIONS entry removed', 'nav', (s) => s.replace('  ["/admin/team", "roles.manage"],\n', ''), rb1],
  ['sidebar item on another key', 'nav', (s) => s.replace('href: "/admin/team", icon: "team", permission: "roles.manage"', 'href: "/admin/team", icon: "team", permission: "audit.view"'), rb1],
  ['an action without the guard', 'actions', (s) => s.replace(/(export async function removeTeamMemberAction\([^)]*\)[^{]*\{\n)  const __auth = await guardAdminAction\(\{ permission: "roles\.manage" \}\);\n  if \(!__auth\.ok\) return __auth;\n/, '$1'), rb2],
  ['an action guarded by another key', 'actions', (s) => s.replace('const __auth = await guardAdminAction({ permission: "roles.manage" });', 'const __auth = await guardAdminAction({ permission: "audit.view" });'), rb2],
  ['an extra unguarded export', 'actions', (s) => s + '\nexport async function sneakyAction() { return 1; }\n', rb2],
  ['service-role client in the service', 'service', (s) => s.replace('const sb = await createServerSupabaseClient();', 'const sb = createAdminServerSupabaseClient();'), rb3],
  ['another rpc', 'service', (s) => s.replace('rpc("fn_team_role_archive"', 'rpc("fn_team_owner_set"'), rb3],
  ['direct team_members write', 'actions', (s) => s.replace('revalidatePath(PATH);', 'await x.from("team_members").insert({});\n  revalidatePath(PATH);'), rb3],
  ['audit read with actor_email', 'service', (s) => s.replace('.select("id, action_type, actor_id,', '.select("id, action_type, actor_id, actor_email,'), rb3],
  ['audit read not TEAM_ only', 'service', (s) => s.replace('.like("action_type", "TEAM_%")', '.like("action_type", "%")'), rb3],
  ['a 180 read back in the quarantine', 'service', (s) => s.replace('await sb.rpc("fn_team_overview")', 'await quarantinedClient(sb, TAG).rpc("fn_team_overview")'), rb3],
  ['role_save typed (quarantine dropped)', 'service', (s) => s.replace('quarantinedClient(sb, TAG).rpc("fn_team_role_save"', 'sb.rpc("fn_team_role_save"'), rb3],
  ['quarantine used in the actions', 'actions', (s) => s.replace('"use server";', '"use server";\nimport { quarantinedClient } from "@/lib/supabase/quarantine";'), rb3],
  ['add takes a user id', 'actions', (s) => s.replace('setMemberRoles(found.userId, [role.id])', 'setMemberRoles((payload as unknown as { userId: string }).userId ?? found.userId, [role.id])').replace('addTeamMemberAction(payload: { email: string; roleId: string })', 'addTeamMemberAction(payload: { email: string; roleId: string; userId?: string })'), rb4],
  ['add does not require OK', 'actions', (s) => s.replace('if (found.reason !== "OK" || !found.userId) return', 'if (!found.userId) return'), rb4],
  ['remove does not check the target', 'actions', (s) => s.replace(/(removeTeamMemberAction[\s\S]*?)const t = memberTarget\(ov, payload\?\.userId\);\n  if \(!t\.ok\) return refused\(t\.code\);/, '$1const t = { person: { userId: payload.userId } };'), rb4],
  ['archived role assignable in change', 'actions', (s) => s.replace(/(setTeamMemberRoleAction[\s\S]*?)const role = canAssignRole\(ov, payload\?\.roleId\);\n  if \(!role\) return refused\("INVALID_ROLE"\);/, '$1const role = ov.roles.find((r) => r.id === payload.roleId)!;'), rb4],
  ['save sends the raw permissions', 'actions', (s) => s.replace('permissions: v.permissions', 'permissions: payload.permissions'), rb4],
  ['presets archivable', 'actions', (s) => s.replace('if (role.builtin) return refused("PRESET_ARCHIVE");', ''), rb4],
  ['model: owner-only accepted', 'model', (s) => s.replace('if (perms.some((k) => byKey.get(k as string)?.ownerOnly)) return { ok: false, code: "OWNER_ONLY_PERMISSION" };', ''), (S) => rb5(S.model)],
  ['model: archived assignable', 'model', (s) => s.replace('return r && !r.archived ? r : null;', 'return r ?? null;'), (S) => rb5(S.model)],
  ['model: Owner a target', 'model', (s) => s.replace('if (p.isOwner) return { ok: false, code: "IS_OWNER" };', ''), (S) => rb5(S.model)],
  ['model: raw mask kept', 'model', (s) => s.replace('emailMasked: typeof p.email_masked === "string" && MASKED_EMAIL.test(p.email_masked) ? p.email_masked : BULLETS,', 'emailMasked: String(p.email_masked),'), (S) => rb5(S.model)],
  ['model: unknown keys kept', 'model', (s) => s.replace('    people.push({\n      userId: p.user_id,', '    people.push({\n      ...(p as object),\n      userId: p.user_id,'), (S) => rb5(S.model)],
  ['model: two Owners accepted', 'model', (s) => s.replace('if (people.filter((p) => p.isOwner).length !== 1) return null;', ''), (S) => rb5(S.model)],
  ['model: address in a sentence', 'model', (s) => s.replace('return { who: noAddress(who), what: noAddress(what) };', 'return { who, what };'), (S) => rb5(S.model)],
  ['model: wildcard address accepted', 'model', (s) => s.replace('/^[^@\\s%*]+@[^@\\s%*]+\\.[^@\\s%*]+$/.test(e)', '/@/.test(e)'), (S) => rb5(S.model)],
  ['page passes the viewer address', 'page', (s) => s.replace('initialTab={initialTab}', 'initialTab={initialTab}\n          viewerEmail={ctx.userEmail}'), rb6],
  ['action echoes the typed address', 'actions', (s) => s.replace('message: `Added to the team as ${role.name}.', 'message: `Added ${email} to the team as ${role.name}.'), rb6],
  ['view shows a raw address', 'view', (s) => s.replace('{p.isOwner ? "Owner account" : p.emailMasked}', '{p.isOwner ? "Owner account" : (p as { email?: string }).email ?? p.emailMasked}').replace('p.emailMasked}', 'p.email}'), rb6],
];
let caught = 0;
const missed = [];
for (const [label, k, mut, check] of NC) {
  const m = mut(SRC[k]);
  if (m === SRC[k]) { missed.push(`${label}: anchor missing`); continue; }
  check({ ...SRC, [k]: m }).length ? caught++ : missed.push(`${label}: NOT caught`);
}
out(missed.length === 0, 'RB-7', 'negative controls: each broken variant FAILS its check', `${caught}/${NC.length} caught${missed.length ? '; ' + missed.slice(0, 4).join('; ') : ''}`);

console.log(`RBAC-RB: ${fail ? `${fail} FAILED` : 'ALL PASS'} (${pass}/${pass + fail})`);
process.exit(fail ? 1 : 0);
