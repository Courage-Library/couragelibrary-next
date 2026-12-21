#!/usr/bin/env node
/**
 * RBAC-FIX R-M — the team MFA switch: public.security_settings.admin_mfa_required (docs/auth/RBAC_FIX_DESIGN.md §6).
 * The app reads it through fn_my_access(); the env ADMIN_MFA_REQUIRED can only force MFA on, never off.
 *
 *   node scripts/db/set-admin-mfa-flag.cjs --on  --reason "<why, ≥ 10 chars>"            DRY RUN (rolled back)
 *   node scripts/db/set-admin-mfa-flag.cjs --on  --reason "<why>" --apply                  commits
 *   node scripts/db/set-admin-mfa-flag.cjs --off --reason "<why>" --apply                  the rollback
 *
 * One transaction: lock the settings row → lock-out guard → UPDATE (only if it changes) → ONE admin_audit_logs row
 * (SECURITY_MFA_FLAG, old / new value, reason) → post-check through fn_admin_mfa_required() → COMMIT only with --apply,
 * otherwise ROLLBACK (the default is a dry run that proves the same statements).
 * Lock-out guard: --on is REFUSED unless exactly one Owner exists and that Owner has a VERIFIED TOTP factor. Team members
 * without an authenticator are counted (they are sent to /admin/mfa to enrol once the flag is on; not a lock-out).
 * Output: booleans and counts only (SAFE-NET) — no ids, e-mails, hosts or keys; errors go through mask().
 * Operator preconditions (CLAUDE.md): CI idle (CI-DB-WAIT); backup verified 100 %; one TLS check; the owner's "go DB".
 * Run only through the env wrapper (never copy .env.local into a worktree).
 *   --local=<port>  a throwaway LOCAL PostgreSQL (docs/database/LOCAL_PG_TEST.md); 127.0.0.1 only — the local test
 */
'use strict';
const { pgClient, mask } = require('./safe-net.cjs');
const { safeBegin } = require('./live-safety.cjs');

const has = (k) => process.argv.includes(k);
const arg = (k) => {
  const i = process.argv.indexOf(k);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : null;
};
const ON = has('--on');
const OFF = has('--off');
const APPLY = has('--apply');
const REASON = arg('--reason');
const LOCAL = (process.argv.find((x) => x.startsWith('--local=')) || '').slice('--local='.length);
if (LOCAL && !/^\d{4,5}$/.test(LOCAL)) {
  console.log('usage: --local=<port>');
  process.exit(2);
}
if (ON === OFF) {
  console.log('usage: set-admin-mfa-flag.cjs --on|--off --reason "<why>" [--apply]');
  process.exit(2);
}
if (!REASON || REASON.trim().length < 10) {
  console.log('REFUSED: --reason "<why>" (at least 10 characters) is required — it is written to the audit row');
  process.exit(2);
}
const WANT = ON;
const VERIFIED_TOTP = `exists (select 1 from auth.mfa_factors f where f.user_id = %s and f.status::text = 'verified' and f.factor_type::text = 'totp')`;

(async () => {
  const c = LOCAL ? new (require('pg').Client)({ host: '127.0.0.1', port: Number(LOCAL), user: 'postgres', database: 'postgres' }) : pgClient();
  await c.connect();
  let done = false;
  try {
    await safeBegin(c);
    const row = (await c.query('select admin_mfa_required v from public.security_settings where id for update')).rows;
    if (row.length !== 1) throw new Error('SETTINGS_ROW: expected exactly one security_settings row');
    const before = row[0].v === true;
    const g = (await c.query(`select
        (select count(*)::int from public.team_owner) owners,
        (select count(*)::int from public.team_owner o where ${VERIFIED_TOTP.replace('%s', 'o.user_id')}) owner_totp,
        (select count(distinct m.user_id)::int from public.team_members m) members,
        (select count(distinct m.user_id)::int from public.team_members m where not ${VERIFIED_TOTP.replace('%s', 'm.user_id')}) members_without_totp`)).rows[0];
    console.log(`${LOCAL ? `[LOCAL 127.0.0.1:${LOCAL}] ` : ''}flag now: ${before ? 'ON' : 'OFF'} · wanted: ${WANT ? 'ON' : 'OFF'} · mode: ${APPLY ? 'APPLY' : 'DRY RUN (rolled back)'}`);
    console.log(`Owner rows: ${g.owners} · Owner has a verified authenticator: ${g.owner_totp === 1 ? 'yes' : 'NO'} · team members: ${g.members} · without an authenticator: ${g.members_without_totp}`);
    // lock-out guard: never switch MFA on unless the one Owner can pass it
    if (WANT && (g.owners !== 1 || g.owner_totp !== 1)) throw new Error('LOCKOUT_GUARD: refused — the Owner has no verified authenticator (enrol at /admin/mfa first)');
    if (before === WANT) {
      console.log(`no change: the flag is already ${WANT ? 'ON' : 'OFF'} (no audit row written)`);
      return;
    }
    const u = await c.query('update public.security_settings set admin_mfa_required = $1, updated_at = now() where id and admin_mfa_required is distinct from $1', [WANT]);
    if (u.rowCount !== 1) throw new Error(`UPDATE: expected 1 row, got ${u.rowCount}`);
    const a = await c.query(
      `insert into public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value, reason)
       values (null, 'rbac-rm-flag-tool', 'SECURITY_MFA_FLAG', 'security_settings', null,
               jsonb_build_object('admin_mfa_required', $1::boolean), jsonb_build_object('admin_mfa_required', $2::boolean), $3)`,
      [before, WANT, REASON.trim()],
    );
    if (a.rowCount !== 1) throw new Error('AUDIT: expected 1 audit row');
    const after = (await c.query('select public.fn_admin_mfa_required() v')).rows[0].v === true;
    if (after !== WANT) throw new Error('POSTCHECK: fn_admin_mfa_required() does not return the wanted value');
    if (APPLY) {
      await c.query('COMMIT');
      done = true;
      console.log(`APPLIED: flag ${before ? 'ON' : 'OFF'} → ${after ? 'ON' : 'OFF'}; 1 audit row (SECURITY_MFA_FLAG)`);
    } else {
      console.log(`DRY RUN OK: flag ${before ? 'ON' : 'OFF'} → ${after ? 'ON' : 'OFF'} inside the transaction; 1 audit row; ROLLED BACK (nothing changed)`);
    }
  } finally {
    if (!done) await c.query('ROLLBACK').catch(() => undefined);
    await c.end();
  }
})().catch((e) => {
  console.log('FAILED', mask(String((e && e.message) || e)).slice(0, 300));
  process.exit(1);
});
