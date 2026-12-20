/**
 * COURAGE LIBRARY — PERMANENT QA IDENTITIES (SEC-1B)
 *
 * Idempotently ensures the permanent QA identities exist on couragelibrary-next:
 *   qa-admin@courage-library.test    app_metadata.role = 'admin'
 *   qa-staff@courage-library.test    app_metadata.role = 'staff'
 *   qa-student@courage-library.test  (no role)
 *   qa-flags@courage-library.test    (no role) — FLAGS-LIVE only (FLAGS-LIVE-FLAKE-1: its own user_profiles row, never
 *                                    shared with the live-journeys payment gates)
 * Roles are set server-side with the service role (app_metadata is not user-writable).
 * RBAC-FIX 179 (design docs/auth/RBAC_FIX_DESIGN.md §7): the app and the database read the TEAM tables, not app_metadata.
 * The script also makes sure qa-admin holds the Admin preset and qa-staff the Staff preset (team_members, INSERT-ONLY:
 * an existing membership is never changed or removed; the Owner is never touched), through the database connection
 * (the service role has no access to the team tables), with one TEAM_QA_MEMBER_SET audit row (counts only) when it adds
 * a row. The QA student / flags identities must hold no team role (reported, never changed).
 * Passwords are generated once and appended to .env.local (QA_ADMIN_PASSWORD, QA_STAFF_PASSWORD,
 * QA_STUDENT_PASSWORD) only if those keys are absent. Nothing secret is ever printed.
 * Never creates throwaway users. See docs/testing/QA_IDENTITIES.md.
 *
 * Usage: node scripts/qa/ensure-qa-identities.cjs [--only=<qa e-mail>]
 *   --only: create / repair exactly that one identity and touch no other user (a new identity is added this way)
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { readEnv, dbTarget, ROOT } = require('../db/_db-env.cjs');

const IDENTITIES = [
  { email: 'qa-admin@courage-library.test', role: 'admin', envKey: 'QA_ADMIN_PASSWORD' },
  { email: 'qa-staff@courage-library.test', role: 'staff', envKey: 'QA_STAFF_PASSWORD' },
  { email: 'qa-student@courage-library.test', role: null, envKey: 'QA_STUDENT_PASSWORD' },
  { email: 'qa-flags@courage-library.test', role: null, envKey: 'QA_FLAGS_PASSWORD', label: 'flags' },
];
const ONLY = (process.argv.find((a) => a.startsWith('--only=')) || '').slice('--only='.length).trim().toLowerCase();
if (ONLY && !IDENTITIES.some((i) => i.email === ONLY)) {
  console.log('ERR --only must name one of the permanent QA identities');
  process.exit(1);
}

(async () => {
  dbTarget(); // ref guard + TLS CA present
  const env = readEnv();
  if (typeof globalThis.WebSocket === 'undefined') globalThis.WebSocket = class DummyWebSocket {};
  const { createClient } = require('@supabase/supabase-js');
  const svc = createClient(env('NEXT_PUBLIC_SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });

  let all = [];
  for (let page = 1; page < 20; page++) {
    const { data, error } = await svc.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`listUsers failed (${error.status || 'unknown'})`);
    all = all.concat(data.users);
    if (data.users.length < 200) break;
  }

  const envFile = path.join(ROOT, '.env.local');
  const additions = [];
  const team = []; // { email, userId, role } — the team presets to ensure after the accounts exist
  for (const id of IDENTITIES) {
    if (ONLY && id.email !== ONLY) continue;
    let password = env(id.envKey);
    const existing = all.find((u) => (u.email || '').toLowerCase() === id.email);
    if (!password) {
      password = crypto.randomBytes(24).toString('base64url') + 'aA1!';
      additions.push(`${id.envKey}=${password}`);
    }
    const appMetadata = id.role ? { role: id.role } : {};
    const label = `QA ${id.label || id.role || 'student'}`;
    let userId = existing ? existing.id : null;
    if (!existing) {
      const { data, error } = await svc.auth.admin.createUser({ email: id.email, password, email_confirm: true, app_metadata: appMetadata, user_metadata: { full_name: label } });
      if (error) throw new Error(`createUser ${id.email} failed (${error.status || 'unknown'})`);
      userId = data && data.user ? data.user.id : null;
      console.log(`created ${id.email} role=${id.role || 'none'}`);
    } else {
      const update = { app_metadata: appMetadata };
      if (additions.some((a) => a.startsWith(id.envKey + '='))) update.password = password;
      const { error } = await svc.auth.admin.updateUserById(existing.id, update);
      if (error) throw new Error(`updateUser ${id.email} failed (${error.status || 'unknown'})`);
      console.log(`exists  ${id.email} role=${id.role || 'none'} (role re-asserted)`);
    }
    // the profile row the app creates on a first sign-in (UserProfileService.ensureProfile): INSERT-ONLY, the same three
    // columns — a QA label, never real personal data; an existing profile is never overwritten (FLAGS-LIVE-FLAKE-1)
    if (!userId) throw new Error(`no user id for ${id.email}`);
    const { error: profileError } = await svc.from('user_profiles').upsert({ id: userId, full_name: label, language_preference: 'en' }, { onConflict: 'id', ignoreDuplicates: true });
    if (profileError) throw new Error(`profile ${id.email} failed (${profileError.code || 'unknown'})`);
    console.log(`profile ${id.email} ensured (insert-only)`);
    team.push({ email: id.email, userId, role: id.role });
  }
  if (team.length) await ensureTeam(team);
  if (additions.length) {
    const cur = fs.readFileSync(envFile, 'utf8');
    fs.writeFileSync(envFile, cur + (cur.endsWith('\n') ? '' : '\n') + '# Permanent QA identities (SEC-1B) — never commit\n' + additions.join('\n') + '\n');
    console.log(`stored ${additions.length} QA password(s) in .env.local`);
  }
})().catch((e) => {
  console.log('ERR', e.message);
  process.exit(1);
});

/** RBAC-FIX 179 §7: qa-admin → Admin preset, qa-staff → Staff preset (insert-only, one transaction, audit row on change) */
async function ensureTeam(list) {
  const { pgClient } = require('../db/safe-net.cjs');
  const c = pgClient();
  await c.connect();
  try {
    await require('../db/live-safety.cjs').safeBegin(c); // LIVE-LOCK-SWEEP: BEGIN + the lock / statement / idle timeouts
    if ((await c.query(`select to_regclass('public.team_members') t`)).rows[0].t === null) throw new Error('the team tables (migration 178) are missing');
    let added = 0;
    for (const t of list) {
      const owner = (await c.query('select count(*)::int n from public.team_owner where user_id = $1', [t.userId])).rows[0].n;
      if (owner) throw new Error(`${t.email} is the Owner — refusing to touch it`);
      const held = (await c.query('select r.key from public.team_members m join public.team_roles r on r.id = m.role_id where m.user_id = $1 order by r.key', [t.userId])).rows.map((r) => r.key);
      if (!t.role) {
        console.log(held.length ? `WARN    ${t.email} holds a team role (${held.join(', ')}) — a QA student must hold none; fix it on the Team page` : `team    ${t.email} holds no team role (as it should)`);
        continue;
      }
      if (held.includes(t.role)) { console.log(`team    ${t.email} holds the ${t.role} preset (kept)`); continue; }
      if (held.length) { console.log(`WARN    ${t.email} holds ${held.join(', ')}, not the ${t.role} preset — left as it is (insert-only)`); continue; }
      const r = await c.query(`insert into public.team_members (user_id, role_id)
          select $1, id from public.team_roles where key = $2 and builtin and archived_at is null returning 1`, [t.userId, t.role]);
      if (r.rowCount !== 1) throw new Error(`the ${t.role} preset is missing or archived`);
      added += 1;
      console.log(`team    ${t.email} → the ${t.role} preset (added)`);
    }
    if (added) {
      await c.query(`insert into public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value, reason)
          values (null, 'qa-identities', 'TEAM_QA_MEMBER_SET', 'team', null, null, jsonb_build_object('added', $1::int), 'RBAC-FIX 179 §7: QA identities given their team preset (counts only)')`, [added]);
    }
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await c.end().catch(() => {});
  }
}
