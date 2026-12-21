#!/usr/bin/env node
/**
 * RBAC-RM (offline) — RBAC-FIX R-M, the team MFA switch tool scripts/db/set-admin-mfa-flag.cjs (owner, 2026-12-21).
 *   M-1 SAFE-NET first; output through mask(); no id / e-mail printed
 *   M-2 default is a DRY RUN: COMMIT only under --apply, every other path ROLLBACK
 *   M-3 lock-out guard: --on refused unless exactly one Owner with a VERIFIED TOTP factor — checked BEFORE the UPDATE
 *   M-4 one transaction: row lock → UPDATE (only when it changes) → ONE admin_audit_logs row → post-check → commit
 *   M-5 --reason (≥ 10 chars) required and written to the audit row; --on / --off exactly one
 *   M-6 CI still hands the QA TOTP secrets to the live jobs (qa-session.cjs raises QA sessions to AAL2 with them)
 * Each check has negative controls (a mutated copy must FAIL).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const SRC = { tool: read('scripts/db/set-admin-mfa-flag.cjs'), ci: read('.github/workflows/ci-gates.yml'), qa: read('scripts/live/qa-session.cjs') };

const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
function m1(s) {
  const t = code(s.tool);
  const bad = [];
  const first = t.indexOf('require(');
  if (first < 0 || !/^require\('\.\/safe-net\.cjs'\)/.test(t.slice(first))) bad.push('safe-net is not the first require');
  if (!/console\.log\('FAILED', mask\(/.test(t)) bad.push('errors are not masked');
  if (/console\.log\([^)]*(user_id|\.email|actor_id|\bid\b)/.test(t)) bad.push('an id / e-mail may be printed');
  return bad;
}
function m2(s) {
  const t = code(s.tool);
  const bad = [];
  const commits = t.match(/query\('COMMIT'\)/g) || [];
  if (commits.length !== 1) bad.push(`expected exactly one COMMIT, found ${commits.length}`);
  if (!/if \(APPLY\) \{\s*await c\.query\('COMMIT'\);\s*done = true;/.test(t)) bad.push('COMMIT is not guarded by --apply');
  if (!/finally \{\s*if \(!done\) await c\.query\('ROLLBACK'\)/.test(t)) bad.push('no ROLLBACK on every other path');
  if (!/const APPLY = has\('--apply'\);/.test(t)) bad.push('--apply flag missing');
  return bad;
}
function m3(s) {
  const t = code(s.tool);
  const bad = [];
  const guard = t.search(/if \(WANT && \(g\.owners !== 1 \|\| g\.owner_totp !== 1\)\) throw new Error\('LOCKOUT_GUARD/);
  const upd = t.indexOf('update public.security_settings');
  if (guard < 0) bad.push('lock-out guard missing');
  else if (upd < 0 || guard > upd) bad.push('lock-out guard is not before the UPDATE');
  if (!/f\.status::text = 'verified' and f\.factor_type::text = 'totp'/.test(t)) bad.push('the guard does not require a VERIFIED TOTP factor');
  if (!/from public\.team_owner o where \$\{VERIFIED_TOTP/.test(t)) bad.push('the guard does not read the Owner from team_owner');
  return bad;
}
function m4(s) {
  const t = code(s.tool);
  const bad = [];
  const order = ['await safeBegin(c)', 'for update', 'update public.security_settings', 'insert into public.admin_audit_logs', 'fn_admin_mfa_required()', "query('COMMIT')"].map((x) => t.indexOf(x));
  if (order.some((i) => i < 0)) bad.push('a step is missing');
  else if (order.some((i, k) => k > 0 && i < order[k - 1])) bad.push('steps out of order');
  if ((t.match(/insert into public\.admin_audit_logs/g) || []).length !== 1) bad.push('not exactly one audit insert');
  if (!/'SECURITY_MFA_FLAG'/.test(t)) bad.push('audit action type differs');
  if (!/is distinct from \$1/.test(t) || !/u\.rowCount !== 1/.test(t)) bad.push('UPDATE not limited to a real change / row count not checked');
  if (!/if \(before === WANT\) \{[\s\S]{0,160}return;/.test(t)) bad.push('a no-op run writes an audit row');
  return bad;
}
function m5(s) {
  const t = code(s.tool);
  const bad = [];
  if (!/if \(!REASON \|\| REASON\.trim\(\)\.length < 10\)/.test(t)) bad.push('--reason not required');
  if (!/\[before, WANT, REASON\.trim\(\)\]/.test(t)) bad.push('the reason is not written to the audit row');
  if (!/if \(ON === OFF\)/.test(t)) bad.push('--on / --off not exclusive');
  return bad;
}
function m6(s) {
  const bad = [];
  if ((s.ci.match(/QA_ADMIN_TOTP_SECRET: \$\{\{ secrets\.QA_ADMIN_TOTP_SECRET \}\}/g) || []).length < 3) bad.push('ci-gates.yml no longer hands QA_ADMIN_TOTP_SECRET to the live jobs');
  if ((s.ci.match(/QA_STAFF_TOTP_SECRET: \$\{\{ secrets\.QA_STAFF_TOTP_SECRET \}\}/g) || []).length < 3) bad.push('ci-gates.yml no longer hands QA_STAFF_TOTP_SECRET to the live jobs');
  if (!/'qa-admin@courage-library\.test': 'QA_ADMIN_TOTP_SECRET'/.test(s.qa) || !/'qa-staff@courage-library\.test': 'QA_STAFF_TOTP_SECRET'/.test(s.qa)) bad.push('qa-session.cjs no longer maps the TOTP secrets');
  return bad;
}

let fails = 0;
const sub = (k, a, b) => (s) => ({ ...s, [k]: s[k].replace(a, b) });
const t = (name, fn, controls) => {
  const bad = fn(SRC);
  const ok = bad.length === 0;
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ' — ' + bad.join('; ')}`);
  for (const [cn, mut] of controls) {
    const m = mut(SRC);
    const changed = JSON.stringify(m) !== JSON.stringify(SRC);
    const caught = changed && fn(m).length > 0;
    if (!caught) fails++;
    console.log(`${caught ? 'PASS' : 'FAIL'}  NC ${cn}${caught ? ' → FAILS' : changed ? ': NOT caught' : ': the mutation changed nothing'}`);
  }
};
t('M-1 SAFE-NET first; errors masked; no id / e-mail printed', m1, [
  ['safe-net not first', sub('tool', "const { pgClient, mask } = require('./safe-net.cjs');\nconst { safeBegin } = require('./live-safety.cjs');", "const { safeBegin } = require('./live-safety.cjs');\nconst { pgClient, mask } = require('./safe-net.cjs');")],
  ['an unmasked error', sub('tool', "console.log('FAILED', mask(", "console.log('FAILED', (")],
]);
t('M-2 dry run by default; COMMIT only with --apply', m2, [
  ['an unconditional COMMIT', sub('tool', 'if (APPLY) {\n      await c.query(\'COMMIT\');', "if (true) {\n      await c.query('COMMIT');")],
  ['no rollback on failure', sub('tool', "if (!done) await c.query('ROLLBACK')", 'if (false) await c.query(\'ROLLBACK\')')],
]);
t('M-3 lock-out guard: --on needs the one Owner with a verified TOTP, checked before the UPDATE', m3, [
  ['guard removed', sub('tool', "if (WANT && (g.owners !== 1 || g.owner_totp !== 1)) throw new Error('LOCKOUT_GUARD", "if (false) throw new Error('LOCKOUT_GUARD")],
  ['unverified factor accepted', sub('tool', "f.status::text = 'verified' and ", '')],
]);
t('M-4 one transaction: lock → UPDATE → one audit row → post-check → commit', m4, [
  ['audit insert removed', sub('tool', 'insert into public.admin_audit_logs', 'select 1 /* public.admin_logs */')],
  ['UPDATE writes even without a change', sub('tool', ' and admin_mfa_required is distinct from $1', '')],
]);
t('M-5 --reason required and audited; --on / --off exclusive', m5, [
  ['reason optional', sub('tool', 'if (!REASON || REASON.trim().length < 10)', 'if (false)')],
  ['both flags allowed', sub('tool', 'if (ON === OFF)', 'if (false)')],
]);
t('M-6 CI hands the QA TOTP secrets to the live jobs; qa-session maps them', m6, [
  ['a secret dropped from CI', (s) => ({ ...s, ci: s.ci.replace(/      QA_STAFF_TOTP_SECRET: \$\{\{ secrets\.QA_STAFF_TOTP_SECRET \}\}\n/g, '') })],
]);
console.log(`RBAC-RM: ${fails === 0 ? 'ALL PASS' : `${fails} FAILURE(S)`}`);
process.exit(fails ? 1 : 0);
