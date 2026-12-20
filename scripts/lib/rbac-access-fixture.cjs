'use strict';
/**
 * RBAC-FIX R-A — offline gates' stand-in for the database's access read (migration 178: public.fn_my_access /
 * fn_has_permission). Access comes from the team tables, never from app_metadata / user_metadata, so a test user is a
 * team member only through `team` (user id → "owner" or a preset key). The preset permissions are read from
 * lib/auth/permissions.ts (the same lists migration 178/179 seeds), so the gates follow the presets.
 */
const fs = require('fs');
const path = require('path');

function readPresets(root) {
  const src = fs.readFileSync(path.join(root, 'lib/auth/permissions.ts'), 'utf8');
  const keys = [...src.matchAll(/^\s*p\("([a-z_.]+)", "([a-z_]+)", "[^"]+"(, true)?\),?$/gm)].map((m) => ({ key: m[1], ownerOnly: Boolean(m[3]) }));
  const all = keys.map((k) => k.key);
  const assignable = keys.filter((k) => !k.ownerOnly).map((k) => k.key);
  const presets = {};
  for (const name of ['admin', 'staff', 'faculty', 'support', 'moderator']) {
    const m = new RegExp(`\\b${name}: \\{[^{}]*?name: "([^"]+)"[^{}]*?permissions: (\\[[\\s\\S]*?\\]|ASSIGNABLE)`).exec(src);
    if (!m) throw new Error(`rbac-access-fixture: preset ${name} not found in lib/auth/permissions.ts`);
    presets[name] = { name: m[1], permissions: m[2] === 'ASSIGNABLE' ? assignable : [...m[2].matchAll(/"([a-z_.]+)"/g)].map((x) => x[1]) };
  }
  return { all, ownerOnly: keys.filter((k) => k.ownerOnly).map((k) => k.key), presets };
}

/**
 * The fn_my_access() answer for `user` (null when anonymous). `team`: { [userId]: "owner" | presetKey }.
 * opts.mfa: { required, aal } (default: not required, aal1).
 */
function myAccess(root, user, team, opts = {}) {
  if (!user) return null;
  const { all, presets } = readPresets(root);
  const who = team[user.id];
  const required = Boolean(opts.mfa && opts.mfa.required);
  const aal = (opts.mfa && opts.mfa.aal) || 'aal1';
  const isOwner = who === 'owner';
  const preset = !isOwner && who ? presets[who] : null;
  const isTeam = isOwner || Boolean(preset);
  const mfaOk = !isTeam || !required || aal === 'aal2';
  const perms = !mfaOk ? [] : isOwner ? all : preset ? preset.permissions : [];
  return { uid: user.id, is_owner: isOwner, is_team: isTeam, roles: preset ? [{ key: who, name: preset.name }] : [], permissions: perms, mfa_required: required, aal, mfa_ok: mfaOk };
}

module.exports = { readPresets, myAccess };
