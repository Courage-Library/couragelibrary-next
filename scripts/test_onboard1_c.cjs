#!/usr/bin/env node
/**
 * ONBOARD-1 Phase C (decisions 119 / 120 / 131; mockup approved 21 Dec 2026; owner security approval 21 Dec 2026) — offline
 * gate (no network, no DB). The live twin is ONBOARD-1-C-LIVE (scripts/live/test_onboard1_c.cjs).
 *   OC-01 migration 183 (static): EXACTLY the approved security changes — ONE new SECURITY DEFINER (fn_save_study_plan,
 *         search_path '', auth.uid(), authenticated only: PUBLIC / anon / service_role revoked) and ONE column grant
 *         (UPDATE qualification, home_state, avatar_choice TO authenticated); no other GRANT, no table grant, no policy
 *         change; the rules (30 / 60 / 90 / 120, ≤ 3 keys, picks only, real date, today .. today + 3 years India time);
 *         no tiger; the proof block; rollback drops / revokes / restores 177's read model and states its chain
 *   OC-02 SECDEF allow-list: the entry (A, authenticated, ""; no pending_migration — 183 applied 24 Dec 2026) + the rule line; max raised by exactly 1
 *   OC-03 study-plan rules (TS mirror of the SQL): minutes, picks, 30 Feb, the 3-year edge (29 Feb → 28 Feb), the official
 *         date wins (tentative said), a past window = not announced, date text
 *   OC-04 avatar: 10 animals = the username animals, no tiger; default = the username's animal, else initials FROM THE
 *         USERNAME (never the real name); "initials" choice
 *   OC-05 server actions: every action checks flag + session first; the account is the session user (no user id from the
 *         input); RPCs through the session client (never the service role); profile updates name only the approved
 *         columns, on .eq("id", <session user>); fixed codes only
 *   OC-06 pages: the 5 sub-pages use the guard (flag → 404, signed out → sign-in with next); the 5 routes are in
 *         SIGNED_IN_ROUTES with their flags
 *   OC-07 the animal art: the generated module (10 Cub drawings, grey Cub ring, no tiger), ONE component draws it, no colour
 *         literal outside the module, no stage label (levels do not exist); the design HTML is NOT in the repo
 *   OC-08 fixture: build-only (.fixture.tsx), 404 on production, no session / database read
 *   OC-09 copy: plain English menus (decision 82) — Devanagari only in the medium value "हिंदी"; no coins / "+50"; "Coming soon"
 *         honesty; one line why on every screen
 *   OC-10 wiring: in the CI offline list (+ self-test) and the CI-SPEED-1 pin
 * v3 (owner 24 Dec 2026, artifact 24zCnfm7N8xaFBXXBNmu1h — Settings and Profile are SEPARATE pages):
 *   OC-04 (+) the category list (7 rows: Account … Help + Profile ↗), the row values (exams "X (main), Y", state NAME, avatar),
 *         the "Pick your username" banner only for an old aspirant_ name, the masked e-mail never shows the whole address
 *   OC-05 (+) 5 actions: saveLanguageAction writes language_preference ONLY ('en' | 'hi'); no other action may write it
 *   OC-06 (+) the 8 v3 routes (/settings, its 6 categories, /profile) in SIGNED_IN_ROUTES on the profiles flag, each page
 *         behind settingsCategoryPage (404 / sign-in) and noindex; the old /settings/profile guards itself, then redirects
 *   OC-11 v3 frame: own page outside the dashboard shell (AppShell renders no <main> for /settings + /profile; the settings
 *         chrome draws the top bar with Back to Home + avatar, ONE <main>, the footer); avatar menu Profile → /profile,
 *         Settings → /settings, no "Study preferences"; Sign out of all devices = THE existing logoutAction behind a confirm;
 *         the password row = today's reset e-mail; Privacy reuses PRIVACY-1's block; no "8 years" in Settings; Profile
 *         stats from own rows only (an empty state, never an invented number); no username error before the student edits
 *   OC-12 generators (owner bug, 24 Dec): no generator can produce a name failing our rules — TS autoUsernameCandidate
 *         returns only checkUsername = OK (every 4-digit failing name driven through it, all 10 animals); SQL
 *         fn_username_auto_pick EXITs only when fn_username_rule_check = 'OK'; no other generator in the code
 * ONBOARD-FIX-1 (owner 25 Dec 2026, mockup v4; re-pointed, every security rule kept — the new UI rules are in
 * scripts/test_onboard_fix1.cjs): the 13 Settings files became ONE page (app/(site)/settings/[[...section]]) + the popup
 * (app/(site)/@modal/(.)settings); OC-06 checks the same routes and guard on them (the old sub-pages = sections of the one
 * page); OC-11 checks the same rules in their new places (no own frame: the app shell; sign out all = THE logoutAction behind
 * a confirm popup; the password row = the reset e-mail; PRIVACY-1's block in the Danger zone; the streak from own rows).
 * --self-test: NEGATIVE CONTROLS — each mutation below must make its check fail.
 * Run: node scripts/test_onboard1_c.cjs [--self-test]
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const SELF = process.argv.includes('--self-test');

// ---------- harness: TS transpile + @/ alias ----------
const ts = require('typescript');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
const transpile = (m, filename) => m._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText, filename);
require.extensions['.ts'] = transpile;
require.extensions['.tsx'] = transpile;
const SP = require(path.join(ROOT, 'lib/settings/study-plan.ts'));
const AV = require(path.join(ROOT, 'lib/settings/avatar.ts'));
const NAV = require(path.join(ROOT, 'lib/settings/nav.ts'));
const USER = require(path.join(ROOT, 'lib/profile/username.ts'));

const MIG_FILE = 'supabase/migrations/20261221000183_onboard_1_c.sql';
const SIG = 'fn_save_study_plan(p_daily_minutes integer, p_own_exam_dates jsonb)';
const RULE = /^ONBOARD-1 Phase C \(migration 183, owner approval 2026-12-21\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_save_study_plan /;
const PAGES = ['exams', 'username', 'study-plan', 'about', 'avatar'];
// v3: Settings home, its 6 categories (and the separate Profile page) — all on the F8 profiles flag
const V3_ROUTES = ['/settings', ...['account', 'preparation', 'privacy', 'billing', 'notifications', 'help'].map((c) => `/settings/${c}`), '/profile'];
// ONBOARD-FIX-1: every /settings URL = ONE page; a click from another page = the popup (2 intercepting pages)
const SETTINGS_FILES = {
  page: 'app/(site)/settings/[[...section]]/page.tsx',
  popup: 'app/(site)/@modal/(.)settings/page.tsx',
  popupSection: 'app/(site)/@modal/(.)settings/[section]/page.tsx',
};
const SECTIONS = require(path.join(ROOT, 'lib/settings/sections.ts'));
const ACTIONS = 'app/(site)/settings/actions.ts';
const ART = 'lib/avatars/courage-animal-data.ts';
const COMP = 'components/avatar/courage-avatar.tsx';
const FIXTURE = 'app/(onboarding-fixture)/dev/settings-fixture/page.fixture.tsx';
const HEX = /(?<![\w&/])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![\w-])/g;

const SRC = {
  mig: read(MIG_FILE),
  rb: read('docs/database/rollback/183_rollback.sql'),
  m177: read('supabase/migrations/20261219000177_onboard_1.sql'),
  allow: read('scripts/secdef/allowlist.json'),
  actions: read(ACTIONS),
  routes: read('lib/auth/signed-in-routes.ts'),
  guard: read('lib/settings/page.ts'),
  server: read('lib/settings/server.ts'),
  art: read(ART),
  comp: read(COMP),
  fixture: read(FIXTURE),
  copy: read('content/settings.ts'),
  ci: read('.github/workflows/ci-gates.yml'),
  pin: read('scripts/ci/ci-speed1-gate-pin.json'),
  ...Object.fromEntries(Object.entries(SETTINGS_FILES).map(([k, file]) => [`settings:${k}`, read(file)])),
  settingsRoute: read('components/settings/settings-route.tsx'),
  profilePage: read('app/(site)/profile/page.tsx'),
  shell: read('components/shell/app-shell.tsx'),
  studentNav: read('lib/nav/student-nav.ts'),
  accountPane: read('components/settings/panes/account-pane.tsx'),
  // SIGNED-IN-DEVICES (owner 26 Dec 2026): the Signed-in devices card moved out of the account pane
  devicesCard: read('components/settings/devices-card.tsx'),
  dangerZone: read('components/settings/danger-zone.tsx'),
  profileView: read('components/settings/profile-view.tsx'),
  usernameForm: read('components/settings/username-form.tsx'),
  username: read('lib/profile/username.ts'),
};
const settingsUi = () => {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      if (e.isDirectory()) walk(`${d}/${e.name}`);
      else out.push([`${d}/${e.name}`, read(`${d}/${e.name}`)]);
    }
  })('components/settings');
  return out;
};

// ---------------------------------------------------------------- checks (pure over sources → problem list)
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
const sqlCode = (s) => s.replace(/--[^\n]*/g, '');
function oc01(mig = SRC.mig, rb = SRC.rb) {
  const p = [];
  const c = sqlCode(mig);
  if ((c.match(/SECURITY DEFINER/g) || []).length !== 1) p.push('not exactly ONE SECURITY DEFINER');
  const grants = [...c.matchAll(/\bGRANT\b[^;]*;/g)].map((m) => m[0].replace(/\s+/g, ' ').trim());
  const want = ['GRANT UPDATE (qualification, home_state, avatar_choice) ON public.user_profiles TO authenticated;', 'GRANT EXECUTE ON FUNCTION public.fn_save_study_plan(integer, jsonb) TO authenticated;'];
  if (JSON.stringify(grants) !== JSON.stringify(want)) p.push(`grants ≠ the approved two: ${JSON.stringify(grants)}`);
  if (!/REVOKE ALL ON FUNCTION public\.fn_save_study_plan\(integer, jsonb\) FROM PUBLIC, anon, service_role;/.test(c)) p.push('fn_save_study_plan not revoked from PUBLIC / anon / service_role');
  if (/\bCREATE POLICY\b|\bDROP POLICY\b|\bALTER POLICY\b|DISABLE ROW LEVEL SECURITY|\bCREATE TABLE\b/i.test(c)) p.push('a policy / RLS / table change');
  const fn = (c.match(/CREATE FUNCTION public\.fn_save_study_plan[\s\S]*?\$function\$;/) || [''])[0];
  if (!/SET search_path TO ''/.test(fn) || !/v_user_id uuid := auth\.uid\(\)/.test(fn) || !/'AUTH_REQUIRED'/.test(fn)) p.push('fn_save_study_plan: search_path / auth.uid() / AUTH_REQUIRED');
  if (/p_user|user_id\s*uuid\s*(,|\))/.test((fn.match(/\(([\s\S]*?)\)\s*RETURNS/) || ['', ''])[1])) p.push('a caller-supplied user id');
  if (!/NOT IN \(30, 60, 90, 120\)/.test(fn)) p.push('minutes rule');
  if (!/jsonb_object_keys\(p_own_exam_dates\)\)\s*>\s*3/.test(fn)) p.push('≤ 3 keys rule');
  if (!/NOT \(v_key = ANY \(v_picks\)\)/.test(fn) || !/FROM public\.user_onboarding o WHERE o\.user_id = v_user_id/.test(fn)) p.push('picks-only rule');
  if (!/to_char\(v_date, 'YYYY-MM-DD'\) <> \(v_val #>> '\{\}'\)/.test(fn)) p.push('real-date rule (30 Feb)');
  if (!/v_date < v_today OR v_date > \(v_today \+ interval '3 years'\)::date/.test(fn) || !/AT TIME ZONE 'Asia\/Kolkata'/.test(fn)) p.push('today .. today + 3 years (India) rule');
  if (!/WHERE user_id|VALUES \(v_user_id/.test(fn) || /UPDATE public\.user_onboarding/.test(fn)) p.push('writes not limited to the own row via the upsert');
  if (/tiger/.test(c.replace(/'lion'[\s\S]*?'initials'/, ''))) p.push('tiger allowed');
  if (!/avatar_choice IN\s*\(\s*'lion', 'eagle', 'elephant', 'owl', 'peacock', 'horse', 'rhino', 'dolphin', 'fox', 'butterfly', 'initials'\)/.test(c)) p.push('avatar CHECK ≠ the 10 animals + initials');
  if (!/CHECK \(daily_minutes IN \(15, 30, 60, 90, 120\)\)/.test(c)) p.push('daily_minutes CHECK');
  if (!/DO \$proof\$/.test(c) || !/ONBOARD_1_C_PROOF/.test(c)) p.push('no proof block');
  if (/^\s*(BEGIN|COMMIT)\s*;/im.test(c)) p.push('BEGIN / COMMIT in the migration');
  const rc = sqlCode(rb);
  if (!/^-- ROLLBACK-CHAIN: run first: none$/m.test(rb)) p.push('rollback: no ROLLBACK-CHAIN line');
  if (!/DROP FUNCTION IF EXISTS public\.fn_save_study_plan\(integer, jsonb\);/.test(rc) || !/REVOKE UPDATE \(qualification, home_state, avatar_choice\) ON public\.user_profiles FROM authenticated;/.test(rc)) p.push('rollback: drop / revoke');
  const read177 = (SRC.m177.match(/CREATE OR REPLACE FUNCTION public\.fn_get_my_onboarding\(\)[\s\S]*?\$function\$;/) || [''])[0];
  if (!read177 || !rb.includes(read177)) p.push("rollback: 177's read model not restored verbatim");
  return p;
}
/** the allow-list max of main ae17aaf1 (PAY-1 P1 applied), the base 183 raises by exactly 1 — a later raise updates this pin (PINNED-GATES-1) */
const MAX_BEFORE_183 = { total: 157, client_executable_callable: 75, anon_or_public: 11, A: 75, C: 0, 'B-trigger': 19, 'B-service': 50, 'B-internal': 1 };
function oc02(allow = SRC.allow) {
  const p = [];
  let a;
  try { a = JSON.parse(allow); } catch { return ['allow-list does not parse']; }
  const e = a.functions[SIG];
  if (!e || e.class !== 'A' || JSON.stringify(e.client) !== '["authenticated"]' || e.search_path !== '""') p.push(`entry ${JSON.stringify(e)}`);
  if (e && e.pending_migration) p.push('pending_migration marker still present (183 APPLIED 24 Dec 2026 16:34:06Z)');
  if (!a.rules.some((r) => RULE.test(r))) p.push('the 183 rule line');
  const base = MAX_BEFORE_183; // fixed: origin/main includes 183 once this lane lands (a moving ref made the push run fail)
  const r186 = a.rules.some((r) => /^OTP-ATTEMPT-LIMIT \(migration 186, owner 2026-12-25\): max total raised by exactly 1 and B-service by 1 for fn_otp_attempt /.test(r)) ? 1 : 0; // OTP-ATTEMPT-LIMIT 186 (owner 25 Dec 2026): +1 total / B-service later
  const r189 = a.rules.some((r) => /^SIGNED-IN-DEVICES \(migration 189, owner 2026-12-26\): max total \/ client_executable_callable \/ A raised by exactly 2 for fn_my_sessions and fn_sign_out_session /.test(r)) ? 2 : 0; // SIGNED-IN-DEVICES 189: +2 total / client / A
  const r193 = a.rules.some((r) => /^MOCK-RULES 2a \(migration 193, owner go 2026-12-27\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_set_free_limits_enabled /.test(r)) ? 1 : 0; // MOCK-RULES 2a 193: +1 total / client / A (fn_set_free_limits_enabled)
  const r197 = a.rules.some((r) => /^TOPIC-MASTERY-1 \(migration 197, owner 2026-12-31\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_topic_status /.test(r)) ? 1 : 0; // TOPIC-MASTERY-1 197: +1 total / client / A (fn_topic_status)
  if (a.max.total !== base.total + 1 + r186 + r189 + r193 + r197 || a.max.client_executable_callable !== base.client_executable_callable + 1 + r189 + r193 + r197 || a.max.A !== base.A + 1 + r189 + r193 + r197 || a.max['B-service'] !== base['B-service'] + r186 || a.max.anon_or_public !== base.anon_or_public)
    p.push(`max ${JSON.stringify(a.max)} ≠ main ${JSON.stringify(base)} + 1 total / client / A`);
  return p;
}
function execGit(args) {
  try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; }
}
function oc03() {
  const p = [];
  const today = '2026-12-21';
  const eq = (n, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) p.push(`${n}: ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`); };
  eq('minutes', [15, 30, 45, 60, 90, 120, 121, '60'].map(SP.isStudyMinutes), [false, true, false, true, true, true, false, false]);
  eq('label', SP.minutesLabel(120), '2 hours');
  const picks = ['ssc-cgl', 'ssc-gd'];
  eq('ok', SP.checkOwnDates({ 'ssc-gd': '2027-03-05' }, picks, today), { ok: true, value: { 'ssc-gd': '2027-03-05' } });
  eq('empty', SP.checkOwnDates({}, picks, today), { ok: true, value: {} });
  eq('not picked', SP.checkOwnDates({ 'rrb-ntpc': '2027-03-05' }, picks, today).reason, 'NOT_PICKED');
  eq('4 keys', SP.checkOwnDates({ a: today, b: today, c: today, d: today }, picks, today).reason, 'TOO_MANY');
  eq('30 Feb', SP.checkOwnDates({ 'ssc-gd': '2027-02-30' }, picks, today).reason, 'NOT_A_DATE');
  eq('slashes', SP.checkOwnDates({ 'ssc-gd': '2027/03/05' }, picks, today).reason, 'NOT_A_DATE');
  eq('yesterday', SP.checkOwnDates({ 'ssc-gd': '2026-12-20' }, picks, today).reason, 'OUT_OF_RANGE');
  eq('today ok', SP.checkOwnDates({ 'ssc-gd': today }, picks, today).ok, true);
  eq('edge ok', SP.checkOwnDates({ 'ssc-gd': '2029-12-21' }, picks, today).ok, true);
  eq('edge + 1', SP.checkOwnDates({ 'ssc-gd': '2029-12-22' }, picks, today).reason, 'OUT_OF_RANGE');
  eq('array', SP.checkOwnDates([], picks, today).ok, false);
  eq('leap', SP.maxOwnDate('2028-02-29'), '2031-02-28');
  const cyc = (o) => ({ examId: 'e', status: 'upcoming', cycleYear: 2026, createdAt: '2026-01-01', windowStart: null, windowEnd: null, tentative: false, ...o });
  eq('pick active first', SP.pickCycle([cyc({ cycleYear: 2027 }), cyc({ status: 'active', cycleYear: 2026, windowStart: '2027-06-12' })]).status, 'active');
  eq('official', SP.officialDate(cyc({ windowStart: '2027-06-12', windowEnd: '2027-06-28', tentative: true }), today), { start: '2027-06-12', end: '2027-06-28', tentative: true });
  eq('past window', SP.officialDate(cyc({ windowStart: '2026-06-12', windowEnd: '2026-06-28' }), today), null);
  eq('no date', SP.officialDate(cyc({}), today), null);
  eq('official wins', SP.examDateView({ start: '2027-06-12', end: '2027-06-28', tentative: true }, '2027-01-01', today), { kind: 'official', text: '12–28 Jun 2027', tentative: true });
  eq('own', SP.examDateView(null, '2027-03-05', today), { kind: 'own', text: '5 Mar 2027', value: '2027-03-05' });
  eq('stale own', SP.examDateView(null, '2026-03-05', today), { kind: 'none' });
  eq('window across months', SP.formatExamDate('2027-06-28', '2027-07-03'), '28 Jun – 3 Jul 2027');
  return p;
}
function oc04() {
  const p = [];
  const eq = (n, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) p.push(`${n}: ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`); };
  eq('animals', [...AV.AVATAR_ANIMALS], [...USER.AUTO_ANIMALS]);
  if (AV.AVATAR_CHOICES.includes('tiger') || AV.isAvatarChoice('tiger')) p.push('tiger is a choice');
  eq('default from username', AV.resolveAvatar(null, 'eagle_4821'), { kind: 'animal', animal: 'eagle' });
  eq('aspirant → initials', AV.resolveAvatar(null, 'aspirant_123456'), { kind: 'initials', text: 'A' });
  eq('chosen', AV.resolveAvatar('owl', 'eagle_4821'), { kind: 'animal', animal: 'owl' });
  eq('initials', AV.resolveAvatar('initials', 'prakash_cgl'), { kind: 'initials', text: 'PC' });
  eq('bad choice', AV.resolveAvatar('tiger', 'fox_1234'), { kind: 'animal', animal: 'fox' });
  eq('no name', AV.usernameInitials(null), '?');
  if (AV.resolveAvatar.length !== 2 || /full_?name|fullName/.test(read('lib/settings/avatar.ts').replace(/\/\*[\s\S]*?\*\//g, ''))) p.push('avatar reads more than choice + username');
  // v3: the category list and the row values
  // ONBOARD-FIX-1 (mockup v4): 6 categories with icons; Profile left the list (it is in the avatar menu)
  eq('categories', NAV.settingsCategories().map((c) => `${c.key}:${c.href}:${c.icon}${c.soon ? ':soon' : ''}`), ['account:/settings/account:user', 'preparation:/settings/preparation:graduation-cap', 'privacy:/settings/privacy:shield', 'billing:/settings/billing:credit-card', 'notifications:/settings/notifications:bell:soon', 'help:/settings/help:circle-help']);
  eq('exams value', NAV.examsValue(['ssc-cgl', 'ssc-gd'], [{ slug: 'ssc-gd', title: 'SSC GD' }, { slug: 'ssc-cgl', title: 'SSC CGL' }]), 'SSC CGL (main), SSC GD');
  eq('about value (state name)', NAV.aboutValue('graduate', 'UP'), 'Graduate · Uttar Pradesh');
  eq('avatar value', NAV.avatarValue(null, 'eagle_4821'), 'Eagle');
  eq('banner', ['aspirant_092899', 'aspirant_1234567', null, 'eagle_4821', 'prakash_cgl'].map(NAV.needsUsernamePick), [true, true, true, false, false]);
  for (const e of ['jan8kumar@example.com', 'ab@example.com', 'x@example.com']) {
    const m = NAV.maskEmail(e);
    if (m === e || !m.includes('••••') || m.split('@')[0].replace('••••', '').length > 4) p.push(`masked e-mail shows too much: ${m}`);
  }
  eq('sign-in methods', NAV.signInMethods([{ provider: 'google' }]), { google: true, email: false });
  return p;
}
function oc05(src = SRC.actions) {
  const p = [];
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  if (!/^"use server";/.test(src)) p.push('not a server action module');
  if (/createAdminServerSupabaseClient|service_role|SERVICE_ROLE/.test(code)) p.push('the service role in the settings actions');
  if (/app_metadata|user_metadata|\.role\b/.test(code)) p.push('a role / metadata read');
  const fns = [...code.matchAll(/export async function (\w+)\(([^)]*)\)[^{]*\{([\s\S]*?)\n\}/g)];
  // ONBOARD-FIX-1 Part B (migration 187; PROPOSED re-pin, owner approval by name): + savePhoneAction = 6 actions
  if (fns.length !== 6) p.push(`expected 6 actions, found ${fns.length}`);
  for (const [, name, , body] of fns) {
    for (const [, cols] of body.matchAll(/\.from\("user_profiles"\)\s*\.update\(\{([^}]*)\}/g)) {
      const keys = [...cols.matchAll(/(\w+):/g)].map((m) => m[1]).filter((k) => k !== 'count');
      const lang = name === 'saveLanguageAction';
      if (lang ? JSON.stringify(keys) !== '["language_preference"]' : keys.includes('language_preference')) p.push(`${name}: writes ${keys.join(', ')}`);
    }
  }
  const langFn = fns.find(([, n]) => n === 'saveLanguageAction');
  if (!langFn || !/if \(input\?\.language !== "en" && input\?\.language !== "hi"\) return \{ code: "INVALID", field: "language" \};/.test(langFn[3])) p.push('saveLanguageAction: only "en" | "hi"');
  for (const [, name, args, body] of fns) {
    // Part B: the phone action is gated by the v2 legal switch (LEGAL_V2_DATE) instead of ONBOARDING_ENABLED, same session rule
    const flag = name === 'savePhoneAction' ? 'isLegalV2Live' : 'isOnboardingEnabled';
    if (!new RegExp(`^\\s*if \\(!${flag}\\(\\)\\) return \\{ code: "DISABLED" \\};\\s*const supabase = await createServerSupabaseClient\\(\\);\\s*const s = await sessionUser\\(supabase\\);\\s*if \\(!s\\.ok\\) return \\{ code: s\\.code \\};`).test(body)) p.push(`${name}: flag + session check are not first`);
    if (/userId|user_id|p_user/.test(args)) p.push(`${name}: takes a user id from the input`);
    if (/input\??\.\w*(?:user|id)\b/i.test(body)) p.push(`${name}: reads an id from the input`);
  }
  for (const [, cols] of code.matchAll(/\.from\("user_profiles"\)\s*\.update\(\{([^}]*)\}/g)) {
    const keys = [...cols.matchAll(/(\w+):/g)].map((m) => m[1]).filter((k) => k !== 'count');
    if (keys.some((k) => !['qualification', 'home_state', 'avatar_choice', 'full_name', 'updated_at', 'language_preference', 'phone'].includes(k))) p.push(`profile update names ${keys.join(', ')}`);
  }
  // ONBOARD-FIX-1: the display name (full_name: own row) only through Edit profile, cleaned on the server
  for (const [, name, , body] of fns) {
    if (/full_name/.test(body) && name !== 'saveProfileAction') p.push(`${name}: writes full_name`);
    if (name === 'saveProfileAction' && !/const name = cleanDisplayName\(input\?\.displayName\);\s*if \(!name\) return \{ code: "INVALID", field: "full_name" \};/.test(body)) p.push('saveProfileAction: the display name is not cleaned / checked on the server');
  }
  // Part B (migration 187): the phone only through savePhoneAction — exactly phone + updated_at, the value from
  // normalisePhone ("+91" + 10 digits) or an explicit null; a missing field is refused (never a silent clear)
  for (const [, name, , body] of fns) {
    const writes = [...body.matchAll(/\.update\(\{([^}]*)\}/g)].map((m) => [...m[1].matchAll(/(\w+):/g)].map((x) => x[1]).filter((k) => k !== 'count'));
    if (name !== 'savePhoneAction' && (/\bphone\b/.test(body) || writes.some((k) => k.includes('phone')))) p.push(`${name}: touches the phone`);
    if (name === 'savePhoneAction') {
      if (JSON.stringify(writes) !== '[["phone","updated_at"]]' || !/\.update\(\{ phone: value, updated_at:/.test(body)) p.push('savePhoneAction: writes more than phone + updated_at');
      if (!/if \(raw === undefined\) return \{ code: "INVALID", field: "phone" \};\s*const value = raw === null \? null : normalisePhone\(raw\);\s*if \(raw !== null && value === null\) return \{ code: "INVALID", field: "phone" \};/.test(body)) p.push('savePhoneAction: the number is not checked on the server (normalisePhone) / a missing field clears it');
    }
  }
  if ((code.match(/\.from\("user_profiles"\)/g) || []).length !== (code.match(/\.eq\("id", s\.userId\)/g) || []).length) p.push('a profile update not limited to the session user');
  if (/\.from\("user_onboarding"\)/.test(code)) p.push('a direct user_onboarding write (must go through fn_save_study_plan)');
  if (/error\.message|\.message\b/.test(code)) p.push('database text could reach the browser');
  return p;
}
function oc06(routes = SRC.routes, S = SRC) {
  const p = [];
  // the signed-in URL list is UNCHANGED (owner decision (1), 25 Dec 2026): the 5 old sub-pages with their flags, the 8 v3 URLs
  for (const x of PAGES) {
    const flag = x === 'username' ? 'isProfilesEnabled' : 'isOnboardingEnabled';
    if (!new RegExp(`\\{ route: "/settings/${x}", enabled: \\(\\) => ${flag}\\(\\) \\}`).test(routes)) p.push(`/settings/${x} not in SIGNED_IN_ROUTES with ${flag}`);
  }
  for (const route of V3_ROUTES) if (!new RegExp(`\\{ route: "${route}", enabled: \\(\\) => isProfilesEnabled\\(\\) \\}`).test(routes)) p.push(`${route} not in SIGNED_IN_ROUTES with isProfilesEnabled`);
  // ONBOARD-FIX-1: each URL is served by the one Settings page (an old sub-page = its category + popup; avatar → Profile)
  const want = { exams: 'window:preparation:addExam', username: 'window:account:courageId', 'study-plan': 'window:preparation:studyTime', about: 'window:privacy:personal', avatar: 'redirect:/profile?edit=1', profile: 'window:privacy:' };
  const got = (seg) => { const r = SECTIONS.parseSection(seg); return r.kind === 'window' ? `window:${r.category ?? ''}:${r.popup ?? ''}` : r.kind === 'redirect' ? `redirect:${r.to}` : r.kind; };
  for (const [x, w] of Object.entries(want)) if (got([x]) !== w) p.push(`/settings/${x} → ${got([x])}, want ${w}`);
  for (const c of ['account', 'preparation', 'privacy', 'billing', 'notifications', 'help']) if (got([c]) !== `window:${c}:`) p.push(`/settings/${c} → ${got([c])}`);
  if (got([]) !== 'window::' || got(['nope']) !== 'notFound' || got(['account', 'x']) !== 'notFound') p.push('unknown sections must be "not found"');
  for (const k of ['page', 'popup', 'popupSection']) {
    const src = S[`settings:${k}`];
    if (!/if \(!isProfilesEnabled\(\)\) notFound\(\);/.test(src) || !/return await renderSettings\(/.test(src)) p.push(`${SETTINGS_FILES[k]}: flag → 404 + the awaited guard`);
    if (/createAdminServerSupabaseClient|\.rpc\(/.test(src)) p.push(`${SETTINGS_FILES[k]}: service role / rpc`);
  }
  if (!/robots: \{ index: false, follow: false \}/.test(S['settings:page']) || !/robots: \{ index: false, follow: false \}/.test(S.profilePage)) p.push('a Settings / Profile page is indexable');
  const route = noComments(S.settingsRoute);
  if (!/if \(s\.kind === "notFound"\) notFound\(\);/.test(route) || !/await requireSettingsSession\(path\);\s*redirect\(s\.to\);/.test(route) || !/const data = await settingsWindowPage\(path\);/.test(route)) p.push('renderSettings: unknown → 404; the redirect only after the session guard; the window only after settingsWindowPage');
  if (!/await settingsCategoryPage\("\/profile"\)/.test(S.profilePage)) p.push('/profile: no guard');
  const guard = S.guard;
  if (!/async function sessionUser\(path: string\) \{\s*if \(!isProfilesEnabled\(\)\) notFound\(\);/.test(guard)) p.push('guard: not behind the profiles flag');
  for (const fn of ['requireSettingsSession', 'settingsCategoryPage', 'settingsWindowPage']) if (!new RegExp(`export async function ${fn}\\(path: string\\)[^\\n]*\\{\\n\\s*(?:await sessionUser\\(path\\)|const \\{ supabase, user \\} = await sessionUser\\(path\\))`).test(guard)) p.push(`${fn}: the session guard is not first`);
  if (!/session\.state === "none"\) redirect\(`\/auth\/login\?next=\$\{encodeURIComponent\(path\)\}`\)/.test(guard)) p.push('guard: 404 / sign-in redirect');
  if (/createAdminServerSupabaseClient/.test(guard + SRC.server)) p.push('the service role in the settings reads');
  return p;
}
function oc07(art = SRC.art, comp = SRC.comp) {
  const p = [];
  const keys = [...art.matchAll(/^  (\w+): \{$/gm)].map((m) => m[1]);
  if (JSON.stringify(keys) !== JSON.stringify([...USER.AUTO_ANIMALS])) p.push(`art animals ${keys.join(',')}`);
  if (/tiger/i.test(art)) p.push('tiger art');
  if (!/export const CUB_RING = "#A9AEBB";/.test(art) || !/^ \* GENERATED by scripts\/gen-courage-animals\.cjs/m.test(art)) p.push('not the generated module / Cub ring');
  if ((comp.match(HEX) || []).length) p.push('a colour literal in the component');
  if (/Young|Grown|Legend|crown/i.test(noComments(comp))) p.push('a stage beyond Cub drawn');
  const users = [...settingsUi(), ['app', ''], ...fs.readdirSync(path.join(ROOT, 'components')).flatMap((d) => (fs.statSync(path.join(ROOT, 'components', d)).isDirectory() ? fs.readdirSync(path.join(ROOT, 'components', d)).filter((f) => /\.tsx?$/.test(f)).map((f) => [`components/${d}/${f}`, read(`components/${d}/${f}`)]) : []))];
  for (const [f, s] of users) if (f !== COMP && /courage-animal-data/.test(s)) p.push(`${f} draws the art itself (only ${COMP} may)`);
  const tracked = execGit(['ls-files']) || '';
  if (/(^|\n)design-input\/|courage-animal-avatars[^\n]*\.html/.test(tracked)) p.push('the design HTML is in the repo');
  return p;
}
function oc08(src = SRC.fixture) {
  const p = [];
  if (!/if \(process\.env\.APP_ENV === "production" \|\| process\.env\.EXAM_UX_FIXTURE !== "1"\) notFound\(\);/.test(src)) p.push('fixture guard');
  if (/createServerSupabaseClient|createAdminServerSupabaseClient|getSessionState|loadSettings|from "@\/app\/\(site\)\/settings\/actions"/.test(src)) p.push('the fixture reads a session / database');
  if (fs.existsSync(path.join(ROOT, 'app/(onboarding-fixture)/dev/settings-fixture/page.tsx'))) p.push('a non-fixture page next to the fixture');
  return p;
}
/** ONBOARD-FIX-1 Part B (owner 26 Dec 2026): the phone purpose in Hindi, verbatim — the ONE Devanagari line besides "हिंदी" */
const PHONE_PURPOSE_HI = "वैकल्पिक। आपके खाते या आपके सहायता अनुरोध के बारे में आपसे संपर्क करने के लिए, और — केवल तभी जब आप इन्हें चालू करें — रिमाइंडर (ई-मेल या WhatsApp) के लिए। अन्य छात्रों को कभी नहीं दिखता। मार्केटिंग के लिए उपयोग नहीं होता। Settings में इसे कभी भी बदलें या हटाएँ।";
function oc09(copy = SRC.copy, ui = settingsUi()) {
  const p = [];
  const hiLine = `    purposeHi: ${JSON.stringify(PHONE_PURPOSE_HI)},\n`;
  if (copy.split(hiLine).length !== 2) p.push('the Hindi phone purpose is not the approved text (exactly once)');
  const all = [copy.split(hiLine).join(''), ...ui.map(([, s]) => s)].map(noComments).join('\n');
  const dev = [...all.matchAll(/[\u0900-\u097F]+/g)].map((m) => m[0]);
  if (JSON.stringify([...new Set(dev)]) !== JSON.stringify(['हिंदी'])) p.push(`Devanagari other than the medium value: ${[...new Set(dev)].join(' ')}`);
  if (/\bcoins?\b|\+\s?50\b/i.test(all)) p.push('coins / +50 shown before coins are live');
  // ONBOARD-FIX-1: every edit popup opens with its one line why
  for (const k of ['courageIdPopup', 'studyTime', 'examDates', 'languagePopup', 'personalPopup', 'editProfile']) if (!new RegExp(`${k}: \\{\\n    title: "[^"]+",\\n    sub: "`).test(copy)) p.push(`${k}: no one-line why`);
  if (/hurry|last chance|don't miss|only \d+ left/i.test(all)) p.push('urgency copy');
  return p;
}
function oc10(ci = SRC.ci, pin = SRC.pin) {
  const p = [];
  if (!/q ONBOARD-1-C node scripts\/test_onboard1_c\.cjs \|\| fail=1/.test(ci) || !/q ONBOARD-1-C-SELFTEST node scripts\/test_onboard1_c\.cjs --self-test \|\| fail=1/.test(ci)) p.push('not in the CI offline list');
  if (!/"ONBOARD-1-C"/.test(pin) || !/"ONBOARD-1-C-SELFTEST"/.test(pin)) p.push('not in the CI-SPEED-1 pin');
  return p;
}

function oc11(S = SRC) {
  const p = [];
  // ONBOARD-FIX-1: no own frame any more — Settings and Profile render inside THE app shell (one header, one footer)
  if (/isSettingsFocus|SettingsChrome|SettingsTopBar/.test(noComments(S.shell) + noComments(S.studentNav))) p.push('AppShell: a separate Settings frame is back (two headers / footers depending on how you arrive)');
  const nav = noComments(S.studentNav);
  // UI-1 TODAY avatar drawer (owner 1 Jan 2027): Profile is the drawer's name row (student-shell.tsx, only with the flag), not a menu item
  const profileRow = /\{account\.profile \? \(\s*<Link className="cl-ss__who cl-ss__who--link" href="\/profile" data-account-item="who">/.test(noComments(read('components/nav/student-shell.tsx')));
  if (/studyPreferences|Study preferences/.test(nav) || !profileRow || !/key: "settings", href: "\/settings"/.test(nav)) p.push('avatar menu: Profile → /profile (the name row), Settings → /settings, no Study preferences');
  const acc = noComments(S.accountPane);
  // SIGNED-IN-DEVICES (owner decision 3, 26 Dec 2026): the nav Sign out became this-device-only (logoutAction, scope local);
  // Sign out of all devices = signOutEverywhereAction (THE former global sign-out), in the Devices card, behind a confirm popup
  const dc = noComments(S.devicesCard);
  const so = (dc.match(/<Popup name="sign-out-all"[\s\S]*?<\/Popup>/) || [''])[0];
  if (!/<DevicesCard devices=\{data\.devices\} thisDevice=\{data\.device\} \/>/.test(acc) || /<form /.test(acc) || !/import \{ signOutEverywhereAction \} from "@\/app\/\(site\)\/auth\/actions";/.test(dc) || !/<form action=\{signOutEverywhereAction\}/.test(so) || (dc.match(/<form /g) || []).length !== 1 || !/open=\{popup === "all"\}/.test(so)) p.push('Sign out of all devices: signOutEverywhereAction (global), in the Devices card, behind a confirm popup');
  if (!/href="\/auth\/forgot-password"/.test(acc)) p.push('password row: the reset e-mail (today)');
  if (!/isAccountDeletionEnabled\(\) \? \(\s*<PrivacySettingsSection \/>/.test(S.dangerZone)) p.push('Danger zone: PRIVACY-1 block not reused');
  const all = [S.copy, ...settingsUi().map(([, x]) => x), ...Object.keys(SETTINGS_FILES).map((k) => S[`settings:${k}`])].join('\n');
  if (/8 years|eight years/i.test(all)) p.push('"8 years" in Settings');
  if (!/loadStreak\(supabase, user\.id\)/.test(S.profilePage) || /Math\.random|\bstreak=\{\d+\}|\b(?:mocks|streak|lessons): \d+/.test(noComments(S.profileView) + noComments(S.profilePage))) p.push('Profile: the streak from own rows (never an invented number)');
  const uf = noComments(S.usernameForm);
  if (!/const hint = local !== "OK" \? \(settled \? USERNAME_COPY\.results\[local\] : null\)/.test(uf) || !/useState\(false\);/.test(uf)) p.push('username form: a rule error before the student edits / while typing');
  return p;
}
function oc12(src = S12.username, sql = S12.sql, mod = null) {
  const p = [];
  const U = mod ?? USER;
  // TS: every failing 4-digit name (all 10 animals) as the random start → the generator still returns a passing name
  let driven = 0;
  for (const [ai, animal] of U.AUTO_ANIMALS.entries()) {
    for (let n = 0; n < 10000; n++) {
      const name = `${animal}_${String(n).padStart(4, '0')}`;
      if (U.checkUsername(name) === 'OK') continue;
      const seq = [(ai + 0.5) / U.AUTO_ANIMALS.length, (n + 0.5) / 10000];
      let i = 0;
      const out = U.autoUsernameCandidate(() => seq[i++ % 2], 4);
      driven++;
      if (U.checkUsername(out) !== 'OK' || !out.startsWith(`${animal}_`)) { p.push(`TS generator returned ${out} (start ${name})`); break; }
    }
  }
  if (driven < 50) p.push(`only ${driven} failing names driven (the rules changed? re-check the gate)`);
  for (let k = 0; k < 2000; k++) { const out = U.autoUsernameCandidate(Math.random, k % 2 ? 5 : 4); if (U.checkUsername(out) !== 'OK') { p.push(`TS generator returned ${out}`); break; } }
  if (!/if \(checkUsername\(name\) === "OK"\) return name;/.test(noComments(src))) p.push('TS generator: return only after checkUsername OK');
  // SQL: the last definition of fn_username_auto_pick EXITs only on the rule check
  const body = (sql.match(/CREATE (?:OR REPLACE )?FUNCTION public\.fn_username_auto_pick\(\)[\s\S]*?\$\$;/g) || []).pop() || '';
  if (!/EXIT WHEN public\.fn_username_rule_check\(v_name\) = 'OK'\s*AND/.test(body) || (body.match(/\bEXIT\b|\bRETURN\b/g) || []).length !== 2) p.push('SQL generator: EXIT only on fn_username_rule_check = OK');
  return p;
}
const S12 = {
  username: SRC.username,
  sql: fs.readdirSync(path.join(ROOT, 'supabase/migrations')).filter((x) => x.endsWith('.sql')).sort().map((x) => read(`supabase/migrations/${x}`)).filter((x) => /FUNCTION public\.fn_username_auto_pick\(\)/.test(x)).join('\n'),
};

const CHECKS = [
  ['OC-01 migration 183: exactly the approved DEFINER + column grant; rules; proof; rollback', () => oc01()],
  ['OC-02 SECDEF allow-list: fn_save_study_plan (A, authenticated, "", no pending marker: 183 applied) + rule; max +1', () => oc02()],
  ['OC-03 study-plan rules = the SQL (minutes, picks, 30 Feb, 3-year edge, official wins)', () => oc03()],
  ['OC-04 avatar: 10 animals, no tiger, default = username animal, initials from the username only; settings rows', () => oc04()],
  ['OC-05 actions: session first, session user only, no service role, approved columns only, fixed codes', () => oc05()],
  ['OC-06 pages: the signed-in list unchanged; one Settings page + popup, guard + 404 + sign-in; every old URL served', () => oc06()],
  ['OC-07 art: generated module, one component, Cub only, no colour literal elsewhere, no design HTML in git', () => oc07()],
  ['OC-08 fixture: build-only, 404 on production, no session / database read', () => oc08()],
  ['OC-09 copy: English menus (Devanagari = "हिंदी" + the approved Hindi phone line only), no coins, one line why', () => oc09()],
  ['OC-10 wiring: CI offline list + CI-SPEED-1 pin', () => oc10()],
  ['OC-11 v4: inside the app shell, avatar menu, sign out all = signOutEverywhereAction + confirm popup, reset e-mail, PRIVACY-1 block, no "8 years", real streak, no early username error', () => oc11()],
  ['OC-12 generators: TS + SQL never produce a name that fails the rules', () => oc12()],
];

const brk = (s, a, b) => {
  if (!s.includes(a)) throw new Error(`negative control anchor missing: ${a.slice(0, 60)}`);
  return s.replace(a, b);
};
const NCS = [
  ['N-1 a grant on username → OC-01', () => oc01(brk(SRC.mig, 'GRANT UPDATE (qualification, home_state, avatar_choice)', 'GRANT UPDATE (qualification, home_state, avatar_choice, username)'))],
  ['N-2 a second SECURITY DEFINER → OC-01', () => oc01(SRC.mig + '\nCREATE FUNCTION public.x() RETURNS int LANGUAGE sql SECURITY DEFINER AS $$ select 1 $$;')],
  ['N-3 the picks-only rule removed → OC-01', () => oc01(brk(SRC.mig, 'IF NOT (v_key = ANY (v_picks)) THEN', 'IF false THEN'))],
  ['N-4 a 5-year range → OC-01', () => oc01(brk(SRC.mig, "(v_today + interval '3 years')::date THEN", "(v_today + interval '5 years')::date THEN"))],
  ['N-5 tiger allowed → OC-01', () => oc01(brk(SRC.mig, "'butterfly', 'initials'))", "'butterfly', 'tiger', 'initials'))"))],
  ['N-6 EXECUTE left to service_role → OC-01', () => oc01(brk(SRC.mig, 'FROM PUBLIC, anon, service_role;', 'FROM PUBLIC, anon;'))],
  ['N-7 rollback without the revoke → OC-01', () => oc01(SRC.mig, brk(SRC.rb, 'REVOKE UPDATE (qualification, home_state, avatar_choice) ON public.user_profiles FROM authenticated;', ''))],
  ['N-8 max raised by 2 → OC-02', () => oc02(brk(SRC.allow, `"total": ${JSON.parse(SRC.allow).max.total}`, `"total": ${JSON.parse(SRC.allow).max.total + 1}`))],
  ['N-9 the entry open to anon → OC-02', () => oc02(SRC.allow.replace(/("fn_save_study_plan\(p_daily_minutes integer, p_own_exam_dates jsonb\)": \{\s*"class": "A",\s*"client": \[\s*"authenticated")/, '$1, "anon"'))],
  ['N-10 an action taking a user id → OC-05', () => oc05(brk(SRC.actions, 'export async function saveProfileAction(input: { choice: unknown; displayName: unknown })', 'export async function saveProfileAction(input: { choice: unknown; displayName: unknown }, userId?: string)'))],
  ['N-11 an action using the service role → OC-05', () => oc05(brk(SRC.actions, 'import { createServerSupabaseClient } from "@/lib/supabase/server";', 'import { createServerSupabaseClient, createAdminServerSupabaseClient } from "@/lib/supabase/server";'))],
  ['N-12 a profile update writing username → OC-05', () => oc05(brk(SRC.actions, '.update({ avatar_choice: input.choice,', '.update({ avatar_choice: input.choice, username: "x",'))],
  ['N-13 a profile update without the own-row filter → OC-05', () => oc05(brk(SRC.actions, '{ count: "exact" })\n    .eq("id", s.userId);\n  if (error || count !== 1) {\n    console.error("[settings] profile', '{ count: "exact" });\n  if (error || count !== 1) {\n    console.error("[settings] profile'))],
  ['N-14 a route dropped from SIGNED_IN_ROUTES → OC-06', () => oc06(brk(SRC.routes, '  { route: "/settings/avatar", enabled: () => isOnboardingEnabled() },\n', ''))],
  ['N-15 the popup page without the flag → OC-06', () => oc06(SRC.routes, { ...SRC, 'settings:popupSection': brk(SRC['settings:popupSection'], 'if (!isProfilesEnabled()) notFound();', '') })],
  ['N-16 a colour literal in the avatar component → OC-07', () => oc07(SRC.art, SRC.comp.replace('className="fill-cl-blue-tint"', 'fill="#EEF0FF"'))],
  ['N-17 tiger art → OC-07', () => oc07(SRC.art.replace('  butterfly: {', '  tiger: {\n  },\n  butterfly: {'))],
  ['N-18 the fixture without its production guard → OC-08', () => oc08(brk(SRC.fixture, 'if (process.env.APP_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();', ''))],
  ['N-19 coins in the copy → OC-09', () => oc09(SRC.copy.replace('saved: "Saved."', 'saved: "Saved. +50 coins"'))],
  ['N-43 the Hindi phone line reworded → OC-09', () => oc09(brk(SRC.copy, 'मार्केटिंग के लिए उपयोग नहीं होता।', 'मार्केटिंग के लिए उपयोग हो सकता है।'))],
  ['N-44 another Hindi line in Settings → OC-09', () => oc09(brk(SRC.copy, 'saved: "Saved."', 'saved: "सहेजा गया"'))],
  ['N-20 not in the CI list → OC-10', () => oc10(SRC.ci.replace('q ONBOARD-1-C node', 'q ONBOARD-1-X node'))],
  ['N-21 the language action writes username too → OC-05', () => oc05(brk(SRC.actions, '.update({ language_preference: input.language }', '.update({ language_preference: input.language, username: "x" }'))],
  ['N-22 another action writes language_preference → OC-05', () => oc05(brk(SRC.actions, '.update({ avatar_choice: input.choice,', '.update({ avatar_choice: input.choice, language_preference: "hi",'))],
  ['N-23 a v3 route dropped from SIGNED_IN_ROUTES → OC-06', () => oc06(brk(SRC.routes, '  { route: "/profile", enabled: () => isProfilesEnabled() },\n', ''))],
  ['N-24 the window drawn before the session guard → OC-06', () => oc06(SRC.routes, { ...SRC, settingsRoute: brk(SRC.settingsRoute, 'const data = await settingsWindowPage(path);', 'const data = {} as never;') })],
  ['N-25 /settings/avatar redirects without the session check → OC-06', () => oc06(SRC.routes, { ...SRC, settingsRoute: brk(SRC.settingsRoute, '    await requireSettingsSession(path);', '') })],
  ['N-26 a separate Settings frame back in the app shell → OC-11', () => oc11({ ...SRC, shell: SRC.shell + '\nif (account && isSettingsFocus(pathname)) {}' })],
  ['N-27 "Study preferences" back in the avatar menu → OC-11', () => oc11({ ...SRC, studentNav: brk(SRC.studentNav, 'key: "settings", href: "/settings"', 'key: "studyPreferences", href: "/onboarding"') })],
  ['N-28 sign out of all devices without the confirm popup → OC-11', () => oc11({ ...SRC, devicesCard: brk(SRC.devicesCard, 'open={popup === "all"}', 'open') })],
  ['N-29 "8 years" back in the delete note → OC-11', () => oc11({ ...SRC, copy: SRC.copy + '\nconst x = "kept for 8 years";' })],
  ['N-30 a rule error shown before the student edits → OC-11', () => oc11({ ...SRC, usernameForm: brk(SRC.usernameForm, '(settled ? USERNAME_COPY.results[local] : null)', 'USERNAME_COPY.results[local]') })],
  ['N-31 the TS generator returns without the rule check → OC-12', () => oc12(brk(SRC.username, 'if (checkUsername(name) === "OK") return name;', 'return name;'), S12.sql, { ...USER, autoUsernameCandidate: (r = Math.random, d = 4) => { const a = USER.AUTO_ANIMALS[Math.min(9, Math.floor(r() * 10))]; return `${a}_${String(Math.floor(r() * 10 ** d)).padStart(d, '0')}`; } })],
  ['N-32 the SQL generator exits without the rule check → OC-12', () => oc12(SRC.username, brk(S12.sql, "EXIT WHEN public.fn_username_rule_check(v_name) = 'OK'\n              AND", 'EXIT WHEN'))],
  ['N-34 another action writes full_name → OC-05', () => oc05(brk(SRC.actions, '.update({ qualification: q as Qualification | null,', '.update({ full_name: "x", qualification: q as Qualification | null,'))],
  ['N-35 the display name saved uncleaned → OC-05', () => oc05(brk(SRC.actions, 'const name = cleanDisplayName(input?.displayName);', 'const name = String(input?.displayName);'))],
  ['N-38 the phone action without the legal switch → OC-05', () => oc05(brk(SRC.actions, '  if (!isLegalV2Live()) return { code: "DISABLED" };\n', ''))],
  ['N-39 another action writes the phone → OC-05', () => oc05(brk(SRC.actions, '.update({ qualification: q as Qualification | null,', '.update({ phone: "x", qualification: q as Qualification | null,'))],
  ['N-40 the raw phone saved → OC-05', () => oc05(brk(SRC.actions, 'const value = raw === null ? null : normalisePhone(raw);', 'const value = raw === null ? null : String(raw);'))],
  ['N-41 a missing phone field clears the number → OC-05', () => oc05(brk(SRC.actions, '  if (raw === undefined) return { code: "INVALID", field: "phone" };\n', ''))],
  ['N-42 the phone action writes the username too → OC-05', () => oc05(brk(SRC.actions, '.update({ phone: value, updated_at:', '.update({ phone: value, username: "x", updated_at:'))],
  ['N-36 an unknown section served → OC-06', () => { const keep = SECTIONS.parseSection; SECTIONS.parseSection = (seg) => (seg && seg[0] === 'nope' ? { kind: 'window', category: 'account', popup: null } : keep(seg)); try { return oc06(); } finally { SECTIONS.parseSection = keep; } }],
  ['N-37 the Danger zone without the PRIVACY-1 block → OC-11', () => oc11({ ...SRC, dangerZone: brk(SRC.dangerZone, '<PrivacySettingsSection />', '<span />') })],
  ['N-33 the pending_migration marker left after the apply → OC-02', () => oc02(brk(SRC.allow, '"search_path": "\\"\\"",\n   "reason": "client entrypoint (ONBOARD-1 Phase C', '"search_path": "\\"\\"",\n   "pending_migration": "20261221000183_onboard_1_c.sql",\n   "reason": "client entrypoint (ONBOARD-1 Phase C'))],
];

let failed = 0;
if (!SELF) {
  for (const [name, fn] of CHECKS) {
    let p;
    try { p = fn(); } catch (e) { p = [`threw: ${String(e.message || e)}`]; }
    if (p.length) failed++;
    console.log(`  ${p.length ? 'FAIL' : 'PASS'}  ${name}${p.length ? '\n        ' + p.join('; ').slice(0, 1500) : ''}`);
  }
  console.log(`\nONBOARD-1-C: ${CHECKS.length - failed}/${CHECKS.length} passed`);
} else {
  for (const [name, fn] of NCS) {
    let p;
    try { p = fn(); } catch (e) { p = [`threw: ${String(e.message || e)}`]; }
    const fires = p.length > 0 && !p.every((x) => /negative control anchor missing/.test(x));
    if (!fires) failed++;
    console.log(`  ${fires ? 'PASS' : 'FAIL'}  ${name}${fires ? '' : ' — the check did NOT fail: ' + p.join('; ')}`);
  }
  console.log(`\nONBOARD-1-C-SELFTEST: ${NCS.length - failed}/${NCS.length} negative controls fire`);
}
process.exit(failed ? 1 : 0);
