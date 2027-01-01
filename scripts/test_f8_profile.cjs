#!/usr/bin/env node
/**
 * F8 (#80) — profile + username. Offline gate (TS transpile + mocks + static; the DB behaviour was proven in a
 * rolled-back smoke before commit):
 *   PF-01 username rules: format, reserved names, profanity incl. look-alike characters, 30-day change window
 *   PF-02 the blocklist after 096 + 134 + 177 (replayed) equals EXACTLY the lists of lib/profile/username.ts
 *   PF-03 migration 096: username unique + format CHECK; a public profile needs a username AND the 18+ confirmation
 *         (CHECK — no minor public profile, no date of birth stored); client writes narrowed to column grants (the new
 *         columns only via the RPCs); RPCs SECDEF '' with auth.uid(), authenticated only, allow-listed; rollback
 *   PF-04 actions: flag off → nothing; local rules answer instantly; fixed codes only
 *   PF-05 public profile: only username + month joined; only when public AND 18+ confirmed; flag off → 404;
 *         settings page 404 when off; "Profile" menu link only with the flag; public toggle needs the 18+ tick
 * Run: node scripts/test_f8_profile.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const sqlCode = (s) => s.replace(/--.*$/gm, '');
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const info = await fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 1200)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

const ts = require('typescript');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
const transpile = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } });
  module._compile(out.outputText, filename);
};
require.extensions['.ts'] = transpile;
const rpcCalls = [];
let reply = null;
let filters = [];
let row = null;
const MOCKS = {
  'server-only': {},
  'next/cache': { revalidatePath: () => undefined },
  '@/lib/auth/session-state': { getSessionState: async () => ({ state: 'user', user: { id: 'u1' } }) },
  '@/lib/supabase/server': {
    createServerSupabaseClient: async () => ({ rpc: async (fn, args) => (rpcCalls.push([fn, args]), reply) }),
    createAdminServerSupabaseClient: () => {
      const q = { select: (c) => (filters.push(['select', c]), q), eq: (k, v) => (filters.push(['eq', k, v]), q), not: (k, o, v) => (filters.push(['not', k, o, v]), q), maybeSingle: async () => ({ data: row }) };
      return { from: () => q };
    },
  },
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(MOCKS, request)) return MOCKS[request];
  return origLoad.call(this, request, parent, isMain);
};
const MIG = 'supabase/migrations/20261025000096_f8_profile_username.sql';

(async () => {
  const U = require(path.join(ROOT, 'lib/profile/username.ts'));

  await test('PF-01 username rules', () => {
    const cases = { ab: 'INVALID_FORMAT', '9lives': 'INVALID_FORMAT', a__b: 'INVALID_FORMAT', abc_: 'INVALID_FORMAT', 'with-dash': 'INVALID_FORMAT', [`a${'b'.repeat(20)}`]: 'INVALID_FORMAT', admin: 'NOT_ALLOWED', Support: 'NOT_ALLOWED', 'sh1t_happens': 'NOT_ALLOWED', x_b1tch_x: 'NOT_ALLOWED', ram_kumar: 'OK', Priya_2026: 'OK', abc: 'OK' };
    for (const [u, want] of Object.entries(cases)) assert(U.checkUsername(u) === want, `${u}: ${U.checkUsername(u)} ≠ ${want}`);
    assert(U.foldForProfanity('B1tCh_3') === 'bitche', U.foldForProfanity('B1tCh_3'));
    const now = new Date('2026-10-25T00:00:00Z');
    assert(U.nextChangeAllowedAt(null, now) === null, 'first choice free');
    assert(U.nextChangeAllowedAt('2026-10-10T00:00:00Z', now).toISOString() === '2026-11-09T00:00:00.000Z', 'within 30 days → next date');
    assert(U.nextChangeAllowedAt('2026-09-20T00:00:00Z', now) === null, 'after 30 days → free');
    return `${Object.keys(cases).length} cases`;
  });

  await test('PF-02 migration seeds exactly the TS lists', () => {
    // USERNAME-1 (134) adds reserved terms; ONBOARD-1 (177) moves / adds kinds: the TS lists equal the replayed result
    const { blocklistAfter177 } = require(path.join(ROOT, 'scripts/onboard1-username-cases.cjs'));
    const list = blocklistAfter177(read);
    const kind = (k) => [...list].filter(([, v]) => v === k).map(([t]) => t).sort();
    const same = (k, ts) => assert(JSON.stringify(kind(k)) === JSON.stringify([...ts].sort()), `${k} lists differ: sql ${kind(k).length} / ts ${ts.length}`);
    same('RESERVED', U.RESERVED_USERNAMES);
    same('IMPERSONATION', U.IMPERSONATION_TERMS);
    same('PROFANITY', U.PROFANITY_TERMS);
    same('PROFANITY_EXACT', U.PROFANITY_EXACT_TERMS);
    same('ALLOW', U.ALLOWED_WORDS);
    assert(/translate\(v, '013457', 'oieast'\)/.test(read('supabase/migrations/20261219000177_onboard_1.sql')), 'SQL folding = TS folding (0→o 1→i 3→e 4→a 5→s 7→t)');
    return `${list.size} terms`;
  });

  await test('PF-03 migration 096: constraints, 18+ rule, column grants, RPCs, rollback', () => {
    const m = sqlCode(read(MIG));
    assert(!/^\s*(BEGIN|COMMIT)\s*;/im.test(m), 'no top-level BEGIN / COMMIT');
    assert(/CHECK \(\s*NOT profile_public OR \(username IS NOT NULL AND adult_confirmed_at IS NOT NULL\)\)/.test(m), 'public needs username + 18+ (CHECK)');
    assert(!/birth|dob\b|date_of_birth/i.test(m), 'no date of birth stored');
    assert(/CREATE UNIQUE INDEX IF NOT EXISTS uq_user_profiles_username/.test(m) && /username ~ '\^\[a-z\]\[a-z0-9_\]\{2,19\}\$'/.test(m), 'unique + format');
    assert(/REVOKE INSERT, UPDATE ON public\.user_profiles FROM anon, authenticated;/.test(m) && /GRANT INSERT \(id, full_name, phone, avatar_url, language_preference\) ON public\.user_profiles TO authenticated;/.test(m) && /GRANT UPDATE \(full_name, phone, avatar_url, language_preference, updated_at\) ON public\.user_profiles TO authenticated;/.test(m), 'client writes narrowed to column grants');
    for (const [fn, sig] of [['fn_set_username', '(text)'], ['fn_set_profile_visibility', '(boolean, boolean)']]) {
      const body = m.slice(m.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}`), m.indexOf(`REVOKE ALL ON FUNCTION public.${fn}`));
      assert(/SECURITY DEFINER\s+SET search_path = ''/.test(body) && /v_uid\s+uuid := auth\.uid\(\);/.test(body) && !/p_user_id/.test(body), `${fn}: SECDEF '' + auth.uid()`);
      assert(m.includes(`REVOKE ALL ON FUNCTION public.${fn}${sig} FROM PUBLIC, anon;`) && m.includes(`GRANT EXECUTE ON FUNCTION public.${fn}${sig} TO authenticated;`), `${fn}: authenticated only`);
    }
    assert(/interval '30 days'/.test(m) && /'TOO_SOON'/.test(m) && /'TAKEN'/.test(m) && /'NEED_ADULT_CONFIRMATION'/.test(m), '30-day window, taken, 18+');
    assert(/REVOKE ALL ON public\.username_blocklist FROM PUBLIC, anon, authenticated;/.test(m), 'blocklist not client-readable');
    const allow = JSON.parse(read('scripts/secdef/allowlist.json')).functions;
    assert(allow['fn_set_username(p_username text)']?.class === 'A' && allow['fn_set_profile_visibility(p_public boolean, p_confirm_adult boolean)']?.class === 'A', 'allow-list');
    const rb = read('docs/database/rollback/096_rollback.sql');
    assert(/DROP COLUMN IF EXISTS username,/.test(rb) && /DROP TABLE IF EXISTS public\.username_blocklist;/.test(rb), 'rollback');
  });

  await test('PF-04 actions: flag off → nothing; instant local rules; fixed codes', async () => {
    const A = require(path.join(ROOT, 'app/(site)/settings/profile/actions.ts'));
    delete process.env.PROFILES_ENABLED;
    assert((await A.setUsernameAction({ username: 'ram_kumar' })) === 'FAILED' && rpcCalls.length === 0, 'flag off');
    process.env.PROFILES_ENABLED = 'true';
    assert((await A.setUsernameAction({ username: 'admin' })) === 'NOT_ALLOWED' && rpcCalls.length === 0, 'local rule answers without the RPC');
    reply = { data: { success: true, code: 'SET' }, error: null };
    assert((await A.setUsernameAction({ username: 'ram_kumar' })) === 'SET' && rpcCalls.at(-1)[0] === 'fn_set_username', 'SET');
    reply = { data: { success: false, code: 'weird SQL text' }, error: null };
    assert((await A.setUsernameAction({ username: 'ram_kumar' })) === 'FAILED', 'unknown → FAILED');
    reply = { data: { success: false, code: 'NEED_ADULT_CONFIRMATION' }, error: null };
    assert((await A.setProfileVisibilityAction({ public: true, confirmAdult: false })) === 'NEED_ADULT_CONFIRMATION', 'visibility code');
    assert(JSON.stringify(rpcCalls.at(-1)) === JSON.stringify(['fn_set_profile_visibility', { p_public: true, p_confirm_adult: false }]), 'visibility args');
    delete process.env.PROFILES_ENABLED;
  });

  await test('PF-05 public profile minimal + 18+ only; flag-gated pages and menu link', async () => {
    const S = require(path.join(ROOT, 'lib/profile/server.ts'));
    row = { username: 'ram_kumar', created_at: '2026-09-01T00:00:00Z' };
    filters = [];
    const p = await S.loadPublicProfile('Ram_Kumar');
    assert(JSON.stringify(p) === JSON.stringify({ username: 'ram_kumar', memberSince: '2026-09-01T00:00:00Z' }), JSON.stringify(p));
    assert(JSON.stringify(filters) === JSON.stringify([['select', 'username, created_at'], ['eq', 'username', 'ram_kumar'], ['eq', 'profile_public', true], ['not', 'adult_confirmed_at', 'is', null]]), `only public + 18+, only 2 columns: ${JSON.stringify(filters)}`);
    assert((await S.loadPublicProfile('bad name!')) === null, 'invalid → null');
    // ONBOARD-FIX-1 (owner-approved 25 Dec 2026, path only, rule kept): /settings/profile is served by the one Settings page
    for (const f of ['app/(site)/u/[username]/page.tsx', 'app/(site)/settings/[[...section]]/page.tsx', 'app/(site)/@modal/(.)settings/page.tsx', 'app/(site)/@modal/(.)settings/[section]/page.tsx']) assert(/if \(!isProfilesEnabled\(\)\) notFound\(\);/.test(code(read(f))), `${f}: flag off → 404`);
    // NAV-1 Stage B (re-pointed, rule kept; ONBOARD-1 Phase C v3, owner 24 Dec 2026: → the Profile page /profile): the Profile link is in THE student avatar menu / sheet, only with the flag
    // UI-1 TODAY avatar drawer (owner 1 Jan 2027, rule kept): the link is the drawer's name row, not a separate item
    const links = code(read('components/nav/student-shell.tsx'));
    assert(/\{account\.profile \? \(\s*<Link className="cl-ss__who cl-ss__who--link" href="\/profile" data-account-item="who">/.test(links) && !/key: "profile"/.test(code(read('lib/nav/student-nav.ts'))) && /profile: isProfilesEnabled\(\),/.test(read('components/shell/app-shell.tsx')) && /profile: account\.profile/.test(read('components/shell/app-shell.tsx')), 'menu link only with the flag');
    // ONBOARD-1 Phase C v3 (owner 24 Dec 2026; re-pointed, rule kept): the switches live in Settings › Privacy
    const form = code(read('components/settings/privacy-switches.tsx'));
    assert(/I confirm I am 18 or older/.test(read('content/settings.ts')) && /\{C\.adultConfirm\}/.test(form) && /const needsAdult = !confirmed && !adult;/.test(form) && /disabled=\{pending \|\| \(!pub && \(needsAdult \|\| !props\.username\)\)\}/.test(form), 'public toggle needs a username and the 18+ tick');
  });

  await test('PF-06 architect rulings: leaderboard opt-in column via RPC only, 18+ only; no client-writable privileged column', async () => {
    const m = sqlCode(read(MIG));
    assert(/ADD COLUMN IF NOT EXISTS leaderboard_opt_in boolean NOT NULL DEFAULT false/.test(m) && /CHECK \(NOT leaderboard_opt_in OR adult_confirmed_at IS NOT NULL\)/.test(m), 'column default false + 18+ CHECK');
    const upd = (m.match(/GRANT UPDATE \(([^)]+)\) ON public\.user_profiles TO authenticated;/) || [])[1] || '';
    for (const col of ['is_active', 'id', 'created_at', 'leaderboard_opt_in', 'adult_confirmed_at', 'username', 'username_changed_at', 'profile_public']) assert(!upd.split(/,\s*/).includes(col), `client UPDATE grant includes ${col}`);
    const fn = m.slice(m.indexOf('CREATE OR REPLACE FUNCTION public.fn_set_leaderboard_opt_in'), m.indexOf('REVOKE ALL ON FUNCTION public.fn_set_leaderboard_opt_in'));
    assert(/SECURITY DEFINER\s+SET search_path = ''/.test(fn) && /v_uid\s+uuid := auth\.uid\(\);/.test(fn) && /IF p_opt_in AND v_adult IS NULL THEN\s+RETURN jsonb_build_object\('success', false, 'code', 'NEED_ADULT_CONFIRMATION'\)/.test(fn), "SECDEF '' + auth.uid(); under-18 rejected");
    assert(/GRANT EXECUTE ON FUNCTION public\.fn_set_leaderboard_opt_in\(boolean\) TO authenticated;/.test(m) && JSON.parse(read('scripts/secdef/allowlist.json')).functions['fn_set_leaderboard_opt_in(p_opt_in boolean)']?.class === 'A', 'authenticated only, allow-listed');
    const svc = code(read('services/assessment.service.ts'));
    const opt = svc.slice(svc.indexOf('private static async leaderboardOptIns('), svc.indexOf('static async getTestLeaderboard('));
    assert(/\.eq\("leaderboard_opt_in", true\)/.test(opt) && /\.not\("adult_confirmed_at", "is", null\)/.test(opt) && !/user_metadata/.test(opt) && !/user_metadata/.test(svc.slice(svc.indexOf("private static async accountFlags("), svc.indexOf("private static async leaderboardOptIns("))), "leaderboard reads the column (18+ only), never user_metadata");
    const A = require(path.join(ROOT, 'app/(site)/settings/profile/actions.ts'));
    process.env.PROFILES_ENABLED = 'true';
    rpcCalls.length = 0;
    reply = { data: { success: false, code: 'NEED_ADULT_CONFIRMATION' }, error: null };
    assert((await A.setLeaderboardOptInAction({ optIn: true, confirmAdult: false, keepPublic: false })) === 'NEED_ADULT_CONFIRMATION' && JSON.stringify(rpcCalls) === JSON.stringify([['fn_set_leaderboard_opt_in', { p_opt_in: true }]]), 'opt-in via the RPC only');
    rpcCalls.length = 0;
    reply = { data: { success: true, code: 'OPTED_IN' }, error: null };
    assert((await A.setLeaderboardOptInAction({ optIn: true, confirmAdult: true, keepPublic: false })) === 'OPTED_IN' && JSON.stringify(rpcCalls.map((x) => x[0])) === JSON.stringify(['fn_set_profile_visibility', 'fn_set_leaderboard_opt_in']) && rpcCalls[0][1].p_public === false, '18+ confirmation recorded without making the profile public');
    delete process.env.PROFILES_ENABLED;
  });

  console.log(`\nF8 profile: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
