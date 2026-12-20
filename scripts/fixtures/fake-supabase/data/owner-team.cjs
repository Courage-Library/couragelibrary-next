/**
 * Fixture data for the fake Supabase — the OWNER on Settings › Team & roles (RBAC-RB, owner mockup #127). Made-up people
 * only (example.test addresses, invented names; gate FAKE-SUPABASE-FENCE F-5). The catalog and the presets are read from
 * lib/auth/permissions.ts so the screenshots show the real permission list. Answers the reads the page makes:
 * fn_my_access (the Owner at aal2), fn_team_overview / fn_team_find_account (migration 180, masked as the database
 * masks), admin_audit_logs TEAM_* rows. Writes are ignored by the fake server (screenshots never write).
 * Deterministic: fixed ids, dates relative to a fixed "now" (2026-12-20 17:00 IST).
 */
'use strict';
const fs = require('fs');
const path = require('path');

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = (minutesAgo) => new Date(Date.UTC(2026, 11, 20, 11, 30, 0) - minutesAgo * 60000).toISOString();
const DAY = 24 * 60;
const BUL = '\u2022\u2022\u2022\u2022';
const mask = (e) => `${e.split('@')[0].slice(0, 2)}${BUL}@${e.split('@')[1]}`;

function catalogAndPresets() {
  const src = fs.readFileSync(path.resolve(__dirname, '../../../../lib/auth/permissions.ts'), 'utf8');
  const catalog = [...src.matchAll(/^\s*p\("([a-z_.]+)", "([a-z_]+)", "([^"]+)"(, true)?\),?$/gm)].map((m) => ({ key: m[1], area: m[2], label: m[3], owner_only: Boolean(m[4]) }));
  const assignable = catalog.filter((c) => !c.owner_only).map((c) => c.key);
  const preset = (name) => {
    const m = new RegExp(`\\b${name}: \\{[^{}]*?permissions: (\\[[\\s\\S]*?\\]|ASSIGNABLE)`).exec(src);
    if (!m) throw new Error(`preset ${name} not found`);
    return m[1] === 'ASSIGNABLE' ? assignable : [...m[1].matchAll(/"([a-z_.]+)"/g)].map((x) => x[1]);
  };
  return { catalog, preset };
}

module.exports = function ownerTeamFixture() {
  const OWNER = id(1);
  const { catalog, preset } = catalogAndPresets();
  const user = {
    id: OWNER,
    aud: 'authenticated',
    role: 'authenticated',
    email: 'owner.fixture@example.test',
    email_confirmed_at: at(400 * DAY),
    phone: '',
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: { full_name: 'Meera Kapoor' },
    identities: [],
    created_at: at(400 * DAY),
    updated_at: at(10),
  };
  const R = { admin: id(101), staff: id(102), faculty: id(103), support: id(104), moderator: id(105), editor: id(106), interns: id(107) };
  const roles = [
    { id: R.admin, key: 'admin', name: 'Admin', description: 'Everything except the Owner-only permissions', builtin: true, archived: false, permissions: preset('admin') },
    { id: R.staff, key: 'staff', name: 'Staff', description: 'Content work: questions, mocks, lessons, syllabus', builtin: true, archived: false, permissions: preset('staff') },
    { id: R.faculty, key: 'faculty', name: 'Faculty', description: 'Evaluates descriptive answers', builtin: true, archived: false, permissions: preset('faculty') },
    { id: R.support, key: 'support', name: 'Support', description: 'Answers student tickets', builtin: true, archived: false, permissions: preset('support') },
    { id: R.moderator, key: 'moderator', name: 'Moderator', description: 'Keeps the community clean', builtin: true, archived: false, permissions: preset('moderator') },
    { id: R.editor, key: 'question_editor_a1b2c3', name: 'Question editor', description: 'Writes and reviews questions only', builtin: false, archived: false, permissions: ['questions.view', 'questions.edit', 'questions.import'].filter((k) => catalog.some((c) => c.key === k)) },
    { id: R.interns, key: 'summer_interns_d4e5f6', name: 'Summer interns', description: 'Read-only, 2026 batch', builtin: false, archived: true, permissions: ['questions.view'] },
  ];
  const person = (n, name, email, roleKeys, o = {}) => ({
    user_id: id(n),
    is_owner: false,
    name,
    email_masked: mask(email),
    email_verified: true,
    test_account: false,
    mfa_on: true,
    last_sign_in_at: at(o.lastMin ?? 60),
    member_since: at(o.sinceDays ? o.sinceDays * DAY : 90 * DAY),
    role_ids: roleKeys.map((k) => R[k]),
    ...o.extra,
  });
  const people = [
    { user_id: OWNER, is_owner: true, name: 'Meera Kapoor', email_masked: mask(user.email), email_verified: true, test_account: false, mfa_on: true, last_sign_in_at: at(2), member_since: null, role_ids: [] },
    person(2, 'Rohan Verma', 'rohan.verma@example.test', ['admin'], { lastMin: 35, sinceDays: 200 }),
    person(3, 'Priya Nair', 'priya.nair@example.test', ['staff'], { lastMin: 26 * 60, sinceDays: 120 }),
    person(4, 'Arjun Mehta', 'arjun.mehta@example.test', ['staff'], { lastMin: 3 * DAY, sinceDays: 60 }),
    person(5, 'Sana Qureshi', 'sana.qureshi@example.test', ['faculty'], { lastMin: 5 * DAY, sinceDays: 45 }),
    person(6, 'Kabir Singh', 'kabir.singh@example.test', ['support'], { lastMin: 7 * 60, sinceDays: 30 }),
    person(7, 'Neha Iyer', 'neha.iyer@example.test', ['editor'], { lastMin: 9 * DAY, sinceDays: 14, extra: { mfa_on: false } }),
    person(8, null, 'new.joiner@example.test', ['moderator'], { sinceDays: 1, extra: { mfa_on: false, last_sign_in_at: null } }),
    person(9, 'Dev Malhotra', 'dev.malhotra@example.test', ['interns'], { lastMin: 40 * DAY, sinceDays: 150 }),
  ];
  for (const r of roles) r.member_count = people.filter((p) => p.role_ids.includes(r.id)).length;
  const audit = (n, minutesAgo, action, actor, target, oldValue, newValue) => ({
    id: id(500 + n), action_type: action, actor_id: actor, target_id: target, old_value: oldValue, new_value: newValue, created_at: at(minutesAgo), target_entity: 'team', reason: null,
  });
  const perms = (k) => roles.find((r) => r.key === k).permissions;
  const admin_audit_logs = [
    audit(1, 20, 'TEAM_MEMBER_SET', OWNER, id(8), { roles: [] }, { roles: ['moderator'] }),
    audit(2, 3 * 60, 'TEAM_ROLE_UPDATE', OWNER, R.staff, { name: 'Staff', permissions: perms('staff').filter((k) => k !== 'tickets.reply') }, { name: 'Staff', permissions: perms('staff') }),
    audit(3, 26 * 60, 'TEAM_MEMBER_SET', OWNER, id(4), { roles: ['support'] }, { roles: ['staff'] }),
    audit(4, 2 * DAY, 'TEAM_ROLE_ARCHIVE', OWNER, R.interns, { name: 'Summer interns', archived: false }, { name: 'Summer interns', archived: true }),
    audit(5, 6 * DAY, 'TEAM_ROLE_CREATE', OWNER, R.editor, null, { name: 'Question editor', permissions: perms('question_editor_a1b2c3') }),
    audit(6, 6 * DAY + 5, 'TEAM_MEMBER_SET', OWNER, id(7), { roles: [] }, { roles: ['question_editor_a1b2c3'] }),
    audit(7, 12 * DAY, 'TEAM_MEMBER_SET', OWNER, id(10), { roles: ['staff'] }, { roles: [] }),
    audit(8, 20 * DAY, 'TEAM_BACKFILL', null, null, null, { members: 6 }),
  ];
  // fn_team_find_account: the reasons of migration 180, by the exact address typed
  const FIND = {
    'tanvi.rao@example.test': { ok: true, reason: 'OK', user_id: id(20) },
    'rohan.verma@example.test': { ok: true, reason: 'ALREADY_MEMBER', user_id: id(2) },
    'qa.tester@example.test': { ok: true, reason: 'TEST_ACCOUNT', user_id: null },
    'unverified.person@example.test': { ok: true, reason: 'EMAIL_NOT_VERIFIED', user_id: null },
  };
  return {
    user,
    tables: { admin_audit_logs },
    rpc: {
      fn_my_access: { uid: OWNER, is_owner: true, is_team: true, roles: [{ key: 'owner', name: 'Owner' }], permissions: catalog.map((c) => c.key), mfa_required: true, aal: 'aal2', mfa_ok: true },
      fn_team_overview: { ok: true, catalog, roles, people },
      fn_team_find_account: (args) => {
        const e = String((args && args.p_email) || '').trim().toLowerCase();
        return FIND[e] || { ok: true, reason: 'NOT_FOUND', user_id: null };
      },
      fn_public_mock_counts: [],
    },
  };
};
