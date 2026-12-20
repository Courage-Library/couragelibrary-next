#!/usr/bin/env node
/**
 * RBAC-RA — RBAC-FIX app release R-A (owner decisions 20 Dec 2026, docs/auth/RBAC_FIX_DESIGN.md §2 / §5). OFFLINE.
 *
 *   RA-1 every admin guard call names its permission: a key of lib/auth/permissions.ts, a list of keys, or a conditional
 *        between literal keys (requireTeamPage only on the team pages); `allowStaff`, `resolveRole` and `AdminRole` are gone
 *   RA-2 the same people can do the same things as on main 95209fcf (scripts/fixtures/rbac_ra_baseline.json: who could
 *        use each of the 406 guard calls then) for the Staff and the Admin preset — EXCEPT the intended changes of §2:
 *        owner-only keys (both presets lose them), institutes / adaptive reads / intelligence reads leave Staff, and two
 *        named calls (the dormant course create, the unused content-studio service)
 *   RA-3 the team pages (any team member, MFA page allowed at AAL1) are exactly the admin layout and /admin/mfa
 *   RA-4 no role is read from app_metadata or user_metadata anywhere in the app (fixtures excepted)
 *   RA-5 the sidebar: every nav entry's permission = the permission of the page it opens; ROUTE_PERMISSIONS lists every
 *        admin page with its page's permission (the layout's 404 table)
 *   RA-6 lib/auth/access.ts parseAccess fails closed: wrong uid, malformed answer, MFA due (database flag OR the env
 *        forcing it), not a team member → no permission; unknown keys are dropped
 *   RA-7 the presets: 63 keys / 11 owner-only; Staff = the 30 keys of 178 + tickets.reply; the two branding keys are
 *        Admin-only; no preset holds an owner-only key
 *   RA-8 negative controls: each broken variant FAILS its check
 * Run: node scripts/test_rbac_ra.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const rd = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const BASELINE = JSON.parse(rd('scripts/fixtures/rbac_ra_baseline.json')).calls;

// ------------------------------------------------------------------ permissions (parsed from the TS source)
function parsePermissions(src) {
  const keys = [...src.matchAll(/^\s*p\("([a-z_.]+)", "([a-z_]+)", "[^"]+"(, true)?\),?$/gm)].map((m) => ({ key: m[1], ownerOnly: Boolean(m[3]) }));
  const preset = (name) => {
    const m = new RegExp(`\\b${name}: \\{[^{}]*?permissions: (\\[[\\s\\S]*?\\]|ASSIGNABLE)`).exec(src);
    if (!m) return null;
    if (m[1] === 'ASSIGNABLE') return keys.filter((k) => !k.ownerOnly).map((k) => k.key);
    return [...m[1].matchAll(/"([a-z_.]+)"/g)].map((x) => x[1]);
  };
  return { keys, staff: preset('staff'), admin: preset('admin'), presets: ['admin', 'staff', 'faculty', 'support', 'moderator'].map((n) => [n, preset(n)]) };
}

// ------------------------------------------------------------------ guard calls (same detection as the R-A codemod)
const GUARD_RE = /(?<![.\w]|async\s|function\s)\b(guardAdminAction|requireAdminPage|guardAdminRoute|requireAdmin|requireTeamPage)\s*\(/g;
const ENCLOSING = /(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*(\w+)|(?:export\s+)?const\s+(\w+)\s*=\s*(?:async|\()|^\s+(?:(?:public|private|protected|static|async)\s+)+(\w+)\s*(?:<[^>]*>)?\(/;
function guardCalls(src) {
  const lines = src.split('\n');
  const out = [];
  let m;
  GUARD_RE.lastIndex = 0;
  while ((m = GUARD_RE.exec(src))) {
    const line = src.slice(0, m.index).split('\n').length;
    if (/^\s*(\/\/|\*)/.test(lines[line - 1])) continue;
    let i = m.index + m[0].length;
    let d = 1;
    while (d && i < src.length) { if (src[i] === '(') d++; else if (src[i] === ')') d--; i++; }
    let fn = '?';
    for (let k = line - 1; k >= 0; k--) { const mm = ENCLOSING.exec(lines[k]); if (mm) { fn = mm[1] || mm[2] || mm[3]; break; } }
    out.push({ kind: m[1], fn, line, args: src.slice(m.index + m[0].length, i - 1) });
  }
  return out;
}
/** The keys a call's `permission` names: literal / list / conditional of literals; null when not literal. */
function permissionKeys(args) {
  const m = /\bpermission\s*:\s*([\s\S]*)$/.exec(args.replace(/^\s*\{|\}\s*$/g, ''));
  if (!m) return null;
  let expr = m[1];
  // cut at the next top-level property
  let depth = 0, q = null, end = expr.length;
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i];
    if (q) { if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; continue; }
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === ',' && depth === 0) { end = i; break; }
  }
  expr = expr.slice(0, end).trim();
  const lits = [...expr.matchAll(/"([a-z_]+\.[a-z_]+)"/g)].map((x) => x[1]);
  const stripped = expr.replace(/"[a-z_]+\.[a-z_]+"/g, '"K"');
  const literalShape = /^("K"|\[\s*"K"(\s*,\s*"K")*\s*\]|[\w?.!]+(\s*[!=]==?\s*"[\w]+")?\s*\?\s*("K"|\[[^\]]*\])\s*:\s*("K"|\[[^\]]*\]))$/;
  if (!literalShape.test(stripped)) return { expr, keys: lits, literal: false, conditional: false };
  return { expr, keys: lits, literal: true, conditional: /\?/.test(stripped) };
}

// the taxonomy service wraps the guard: its callers name the permission (TREE_READ = the tree reads, else taxonomy.manage)
const TAXONOMY = 'services/taxonomy/taxonomy.service.ts';

// ------------------------------------------------------------------ the intended changes (design §2, owner 20 Dec 2026)
const LEAVES_STAFF = new Set(['institutes.manage', 'adaptive.view', 'analytics.view']);
const NAMED_CHANGES = new Map([
  ['app/(site)/admin/actions.ts|createCourseAction', 'dormant behind FEATURE_COURSES (zero calls): courses.launch'],
  ['services/admin-content-studio.service.ts|requireAdminAuth', 'no caller left in the app: lessons.edit'],
]);

function check(files, perms) {
  const problems = {};
  const add = (id, msg) => (problems[id] = problems[id] || []).push(msg);
  const KEY = new Set(perms.keys.map((k) => k.key));
  const OWNER = new Set(perms.keys.filter((k) => k.ownerOnly).map((k) => k.key));
  const STAFF = new Set(perms.staff || []);
  const ADMIN = new Set(perms.admin || []);

  // RA-1 / RA-2 / RA-3
  const byFile = {};
  for (const b of BASELINE) (byFile[b.f] = byFile[b.f] || []).push(b);
  const teamPages = [];
  for (const [f, base] of Object.entries(byFile)) {
    const src = files[f];
    if (src == null) { add('RA-2', `${f}: file missing`); continue; }
    const calls = guardCalls(src);
    const seen = {};
    for (const b of base) {
      const k = `${b.f}|${b.fn}`;
      const list = calls.filter((c) => c.fn === b.fn);
      const c = list[(seen[k] = (seen[k] ?? -1) + 1)];
      if (!c) { add('RA-2', `${k}: guard call gone`); continue; }
      if (c.kind === 'requireTeamPage') { teamPages.push(f); if (b.before !== 'staff') add('RA-3', `${k}: a team page that was admin-only`); continue; }
      if (f === TAXONOMY) continue; // RA-2b below
      const p = permissionKeys(c.args);
      if (!p) { add('RA-1', `${k}: no permission`); continue; }
      if (!p.literal) { add('RA-1', `${k}: permission is not literal (${p.expr.slice(0, 60)})`); continue; }
      const bad = p.keys.filter((x) => !KEY.has(x));
      if (bad.length || !p.keys.length) { add('RA-1', `${k}: unknown key ${bad.join(', ') || '(none)'}`); continue; }
      if (b.before === 'dynamic') {
        if (!p.conditional) add('RA-2', `${k}: was conditional (staff except a commit / admin-only mode), now one answer`);
        continue;
      }
      const staffNow = p.keys.some((x) => STAFF.has(x));
      const adminNow = p.keys.some((x) => ADMIN.has(x));
      const ownerOnly = p.keys.every((x) => OWNER.has(x));
      if (ownerOnly) continue; // intended: owner-only keys leave every role (design §2 "Owner-only")
      if (!adminNow) add('RA-2', `${k}: the Admin preset lost it (${p.keys.join('|')})`);
      if (b.before === 'staff' && !staffNow && !p.keys.some((x) => LEAVES_STAFF.has(x)) && !NAMED_CHANGES.has(k)) add('RA-2', `${k}: Staff lost it (${p.keys.join('|')}) — not an intended change`);
      if (b.before === 'admin' && staffNow) add('RA-2', `${k}: Staff GAINED it (${p.keys.join('|')}) — never intended`);
    }
  }
  // RA-2b the taxonomy wrapper and its callers
  {
    const src = files[TAXONOMY] || '';
    if (!/private static async requireAdmin\(permission: PermissionRequirement\)[\s\S]{0,120}guardAdminAction\(\{ permission \}\)/.test(src)) add('RA-2', 'taxonomy: the wrapper does not pass its permission to the guard');
    const reads = (src.match(/this\.requireAdmin\(TREE_READ\)/g) || []).length;
    const writes = (src.match(/this\.requireAdmin\('taxonomy\.manage'\)/g) || []).length;
    const other = (src.match(/this\.requireAdmin\(/g) || []).length - reads - writes;
    if (reads !== 4 || writes !== 14 || other) add('RA-2', `taxonomy: ${reads} tree reads (4), ${writes} writes (14), ${other} other (0)`);
    const tree = /const TREE_READ: readonly PermissionKey\[\] = \[([^\]]*)\]/.exec(src);
    if (!tree || ![...tree[1].matchAll(/'([a-z_.]+)'/g)].some((x) => STAFF.has(x[1]))) add('RA-2', 'taxonomy: TREE_READ holds no Staff key');
  }
  // RA-1: no allowStaff / resolveRole / AdminRole anywhere in app code; the guard options are required
  for (const [f, src] of Object.entries(files)) {
    if (!/^(app|lib|components|services|actions)\//.test(f) || /fixture/.test(f)) continue;
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    if (/\ballowStaff\b/.test(code)) add('RA-1', `${f}: allowStaff`);
    if (/\bresolveRole\b|\bAdminRole\b/.test(code)) add('RA-1', `${f}: resolveRole / AdminRole`);
  }
  const guard = files['lib/auth/require-admin.ts'] || '';
  for (const fn of ['requireAdmin', 'requireAdminPage', 'guardAdminAction']) {
    if (!new RegExp(`export async function ${fn}\\(opts: Require\\w*Options\\)`).test(guard)) add('RA-1', `${fn}: options not required`);
  }
  if (!/opts: RequireAdminOptions\n\): Promise/.test(guard)) add('RA-1', 'guardAdminRoute: options not required');
  // RA-3 the team pages
  const team = [...new Set(teamPages)].sort().join(' ');
  if (team !== 'app/(site)/(admin-auth)/admin/mfa/page.tsx app/(site)/admin/layout.tsx') add('RA-3', `team pages: ${team || '(none)'}`);
  if (!/allowAal1: true/.test(files['app/(site)/(admin-auth)/admin/mfa/page.tsx'] || '')) add('RA-3', 'the MFA page does not allow AAL1');

  // RA-4 no role from app_metadata / user_metadata
  for (const [f, src] of Object.entries(files)) {
    if (!/^(app|lib|components|services|actions|middleware)/.test(f) || /fixture/.test(f)) continue;
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\/\/[^\n"'`]*$/gm, '');
    if (/(app_metadata|user_metadata|raw_app_meta_data|raw_user_meta_data)\b[^;\n]{0,80}\brole\b/.test(code)) add('RA-4', `${f}: reads a role from metadata`);
    if (/\bfn_jwt_is_(admin|staff|admin_or_staff)\b/.test(code)) add('RA-4', `${f}: asks fn_jwt_is_* (use fn_has_permission)`);
  }

  // RA-5 nav ↔ pages
  const nav = files['lib/admin/nav.ts'] || '';
  const pageKey = (href) => {
    const f = `app/(site)/admin${href.replace(/^\/admin/, '')}/page.tsx`;
    const src = files[f];
    if (src == null) return undefined;
    const c = guardCalls(src).find((x) => x.kind === 'requireAdminPage' || x.kind === 'requireTeamPage');
    if (!c) return undefined;
    if (c.kind === 'requireTeamPage') return 'TEAM';
    const p = permissionKeys(c.args);
    return p && p.keys.length === 1 ? p.keys[0] : undefined;
  };
  let entries = 0;
  for (const m of nav.matchAll(/href: "(\/admin[^"?#]*)[^"]*",[^\n]*?permission: "([a-z_.]+)"/g)) {
    entries++;
    const want = pageKey(m[1]);
    if (want === 'TEAM' || (m[1] === '/admin/mfa')) { if (m[2] !== 'team.dashboard') add('RA-5', `nav ${m[1]}: ${m[2]} (team page → team.dashboard)`); continue; }
    if (want === undefined) { add('RA-5', `nav ${m[1]}: no page guard found`); continue; }
    if (want !== m[2]) add('RA-5', `nav ${m[1]}: ${m[2]} but its page needs ${want}`);
  }
  if (entries < 40) add('RA-5', `only ${entries} nav entries with a permission`);
  if (/access: "(staff|admin)"/.test(nav)) add('RA-5', 'nav: an access: "staff" / "admin" entry is left');
  const rp = /export const ROUTE_PERMISSIONS[^=]*= \[([\s\S]*?)\n\];/.exec(nav);
  if (!rp) add('RA-5', 'ROUTE_PERMISSIONS missing');
  else {
    const listed = new Map([...rp[1].matchAll(/\["(\/admin[^"]*)", "([a-z_.]+)"\]/g)].map((x) => [x[1], x[2]]));
    const pages = Object.keys(files).filter((f) => /^app\/\(site\)\/admin\/.+\/page\.tsx$/.test(f));
    for (const f of pages) {
      const route = '/admin/' + f.slice('app/(site)/admin/'.length, -'/page.tsx'.length);
      const want = pageKey(route);
      if (want === undefined) continue; // redirect-only pages without a guard are checked by SEC1C
      if (listed.get(route) !== want) add('RA-5', `ROUTE_PERMISSIONS ${route}: ${listed.get(route) ?? '(missing)'} but the page needs ${want}`);
    }
    for (const r of listed.keys()) if (!pages.includes(`app/(site)/admin${r.slice('/admin'.length)}/page.tsx`)) add('RA-5', `ROUTE_PERMISSIONS ${r}: no such page`);
  }
  const layout = files['app/(site)/admin/layout.tsx'] || '';
  if (!/const need = routePermission\(/.test(layout) || !/if \(need && !ctx\.can\(need\)\) notFound\(\);/.test(layout)) add('RA-5', 'layout: no route-permission 404');
  if (!/visibleNav\(ctx\.can, flags\)/.test(layout)) add('RA-5', 'layout: the sidebar is not filtered by the guard\'s permissions');

  // RA-7 presets
  if (perms.keys.length !== 63 || OWNER.size !== 11) add('RA-7', `${perms.keys.length} keys / ${OWNER.size} owner-only (63 / 11)`);
  if (!perms.staff || perms.staff.length !== 31 || !STAFF.has('tickets.reply')) add('RA-7', `Staff: ${perms.staff ? perms.staff.length : '?'} keys (31 with tickets.reply)`);
  for (const k of ['exams.branding', 'system.branding']) if (!ADMIN.has(k) || STAFF.has(k)) add('RA-7', `${k}: Admin only`);
  for (const [n, list] of perms.presets) {
    if (!list) { add('RA-7', `preset ${n} missing`); continue; }
    for (const k of list) { if (!KEY.has(k)) add('RA-7', `preset ${n}: unknown ${k}`); if (OWNER.has(k)) add('RA-7', `preset ${n}: owner-only ${k}`); }
  }
  return problems;
}

// ------------------------------------------------------------------ RA-6 parseAccess (the real module, transpiled)
function loadAccess(src, permsSrc) {
  const tr = (code, file) => ts.transpileModule(code, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const permFile = path.join(ROOT, 'lib/auth/permissions.ts');
  const pm = new Module(permFile, module);
  pm._compile(tr(permsSrc, permFile), permFile);
  const file = path.join(ROOT, 'lib/auth/access.ts');
  const m = new Module(file, module);
  m.filename = file;
  m.require = (id) => ({
    'server-only': {}, react: { cache: (f) => f }, 'next/headers': { cookies: async () => ({ getAll: () => [] }) },
    '@/lib/supabase/server': {}, '@/lib/auth/session-state': {}, '@/lib/auth/permissions': pm.exports, '@/lib/auth/mfa': { isAdminMfaRequired: () => false },
  }[id] ?? require(id));
  m._compile(tr(src, file), file);
  return m.exports;
}
function accessProblems(src, permsSrc) {
  const p = [];
  let A;
  try { A = loadAccess(src, permsSrc); } catch (e) { return [`access.ts does not load: ${String(e.message).slice(0, 120)}`]; }
  const U = '00000000-0000-4000-8000-0000000000aa';
  const ok = { uid: U, is_owner: false, is_team: true, roles: [{ key: 'staff', name: 'Staff' }], permissions: ['questions.view', 'no.such_key'], mfa_required: false, aal: 'aal1', mfa_ok: true };
  const perms = (raw, env = false) => [...A.parseAccess(raw, U, env).permissions].sort().join(',');
  if (perms(ok) !== 'questions.view') p.push(`member: ${perms(ok) || '(none)'} (questions.view; unknown key dropped)`);
  const cases = [
    ['another uid', { ...ok, uid: '00000000-0000-4000-8000-0000000000bb' }],
    ['no uid', { ...ok, uid: null }],
    ['MFA due (database)', { ...ok, mfa_required: true, mfa_ok: false }],
    ['not a team member', { ...ok, is_team: false }],
    ['a string', 'admin'],
    ['an array', [ok]],
    ['null', null],
    ['permissions not an array', { ...ok, permissions: 'questions.view' }],
    ['is_team not boolean', { ...ok, is_team: 'true' }],
  ];
  for (const [label, raw] of cases) if (perms(raw)) p.push(`${label}: got ${perms(raw)}`);
  if (perms(ok, true)) p.push('env forces MFA at AAL1: got permissions');
  if (perms({ ...ok, aal: 'aal2' }, true) !== 'questions.view') p.push('env forces MFA at AAL2: lost permissions');
  const a = A.parseAccess({ ...ok, mfa_required: true, mfa_ok: false }, U, false);
  if (a.mfaOk !== false || a.isTeam !== true) p.push('MFA due: must say team + mfaOk false (→ the MFA page)');
  return p;
}

// ------------------------------------------------------------------ run
const ALL = {};
const walk = (d) => {
  for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
    const p = `${d}/${e.name}`;
    if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); } else if (/\.(ts|tsx)$/.test(e.name)) ALL[p] = rd(p);
  }
};
['app', 'lib', 'components', 'services', 'actions'].forEach(walk);
if (fs.existsSync(path.join(ROOT, 'middleware.ts'))) ALL['middleware.ts'] = rd('middleware.ts');

let pass = 0, fail = 0;
const out = (ok, id, label, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${id} ${label}${detail ? ` — ${detail}` : ''}`); ok ? pass++ : fail++; };
const PERM_SRC = ALL['lib/auth/permissions.ts'];
const real = check(ALL, parsePermissions(PERM_SRC));
const LABELS = {
  'RA-1': 'every guard names a known permission; no allowStaff / resolveRole / AdminRole',
  'RA-2': 'Staff and Admin keep exactly what they had on main, except the intended changes',
  'RA-3': 'team pages = the admin layout + the MFA page (AAL1 allowed there only)',
  'RA-4': 'no role from app_metadata / user_metadata; no fn_jwt_is_* question',
  'RA-5': 'sidebar + 404 table = the pages\' own permissions',
  'RA-7': 'presets: 63 keys / 11 owner-only; Staff 31 (+ tickets.reply); branding Admin-only; no owner-only key in a preset',
};
for (const id of Object.keys(LABELS)) out(!(real[id] || []).length, id, LABELS[id], (real[id] || []).slice(0, 4).join('; '));
const ap = accessProblems(ALL['lib/auth/access.ts'], PERM_SRC);
out(!ap.length, 'RA-6', 'parseAccess fails closed (uid, shape, MFA db/env, non-member; unknown keys dropped)', ap.slice(0, 4).join('; '));

// RA-8 negative controls
const sub = (f, a, b) => { const s = ALL[f]; if (!s || !s.includes(a)) throw new Error(`NC anchor missing in ${f}: ${a.slice(0, 50)}`); return { ...ALL, [f]: s.replace(a, b) }; };
const A_ = 'app/(site)/admin/';
const NC = [
  ['a staff mock action moved to an admin-only key (system.view)', 'RA-2', () => sub(A_ + 'actions.ts', '  formData: FormData\n): Promise<AdminActionResult> {\n  const authCheck = await guardAdminAction({ permission: "mocks.edit" });\n', '  formData: FormData\n): Promise<AdminActionResult> {\n  const authCheck = await guardAdminAction({ permission: "system.view" });\n')],
  ['an admin-only action opened to Staff (publishSyllabusVersionAction → syllabus.edit)', 'RA-2', () => sub(A_ + 'syllabus/actions.ts', '"syllabus.publish"', '"syllabus.edit"')],
  ['an unknown key', 'RA-1', () => sub(A_ + 'prompts/actions.ts', '"prompts.manage"', '"prompts.everything"')],
  ['allowStaff back', 'RA-1', () => sub(A_ + 'prompts/actions.ts', '"prompts.manage"', '"prompts.manage", allowStaff: true')],
  ['a page made a team page', 'RA-3', () => sub(A_ + 'feedback/page.tsx', 'requireAdminPage({ permission: "feedback.view",', 'requireTeamPage({')],
  ['a role read from app_metadata', 'RA-4', () => ({ ...ALL, 'lib/admin/x-nc.ts': 'export const r = (u: any) => u.app_metadata?.role === "admin";\n' })],
  ['fn_jwt_is_admin_or_staff asked again', 'RA-4', () => sub('lib/auth/require-faculty.ts', 'supabase.rpc("fn_has_permission", { p_key: "descriptive.evaluate" })', 'supabase.rpc("fn_jwt_is_admin_or_staff")')],
  ['a nav entry with another key than its page', 'RA-5', () => sub('lib/admin/nav.ts', 'href: "/admin/feedback", icon: "feedback", permission: "feedback.view"', 'href: "/admin/feedback", icon: "feedback", permission: "team.dashboard"')],
  ['a page missing from ROUTE_PERMISSIONS', 'RA-5', () => sub('lib/admin/nav.ts', '  ["/admin/master-tree", "taxonomy.manage"],\n', '')],
  ['the layout 404 removed', 'RA-5', () => sub(A_ + 'layout.tsx', 'if (need && !ctx.can(need)) notFound();', '')],
  ['an owner-only key in the Staff preset', 'RA-7', () => sub('lib/auth/permissions.ts', '"tickets.view", "tickets.reply",', '"tickets.view", "tickets.reply", "pro.grant",')],
  ['taxonomy writes opened to the tree readers', 'RA-2', () => ({ ...ALL, [TAXONOMY]: ALL[TAXONOMY].replace("this.requireAdmin('taxonomy.manage')", 'this.requireAdmin(TREE_READ)') })],
];
let caught = 0;
const missed = [];
for (const [label, id, make] of NC) {
  let files;
  try { files = make(); } catch (e) { missed.push(`${label}: ${e.message}`); continue; }
  const r = check(files, parsePermissions(files['lib/auth/permissions.ts']));
  const others = Object.keys(r).filter((k) => k !== id && !(id === 'RA-3' && k === 'RA-5') && (r[k] || []).length && !(real[k] || []).length);
  if ((r[id] || []).length && !others.length) caught++;
  else missed.push(`${label}: ${id} ${(r[id] || []).length ? 'caught but also ' + others.join(',') : 'NOT caught'}`);
}
const accNC = [
  ['parseAccess trusts another uid', (s) => s.replace('if (typeof r.uid !== "string" || r.uid !== uid) return NO_ACCESS;', 'if (typeof r.uid !== "string") return NO_ACCESS;')],
  ['parseAccess ignores the env MFA force', (s) => s.replace('const mfaRequired = r.mfa_required || envForcesMfa;', 'const mfaRequired = r.mfa_required;')],
  ['parseAccess keeps permissions of a non-member', (s) => s.replace('if (mfaOk && isTeam) for', 'if (mfaOk) for').replace('const isTeam = r.is_team || r.is_owner;', 'const isTeam = true;')],
];
for (const [label, mut] of accNC) {
  const m = mut(ALL['lib/auth/access.ts']);
  if (m === ALL['lib/auth/access.ts']) { missed.push(`${label}: anchor missing`); continue; }
  accessProblems(m, PERM_SRC).length ? caught++ : missed.push(`${label}: NOT caught`);
}
out(!missed.length, 'RA-8', 'negative controls: each broken variant FAILS', `${caught}/${NC.length + accNC.length} caught${missed.length ? '; ' + missed.slice(0, 3).join('; ') : ''}`);

console.log(`RBAC-RA: ${fail ? `${fail} FAILED` : 'ALL PASS'} (${pass}/${pass + fail})`);
process.exit(fail ? 1 : 0);
