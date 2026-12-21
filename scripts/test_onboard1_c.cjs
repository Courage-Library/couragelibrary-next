#!/usr/bin/env node
/**
 * ONBOARD-1 Phase C (decisions 119 / 120 / 131; mockup approved 21 Dec 2026; owner security approval 21 Dec 2026) — offline
 * gate (no network, no DB). The live twin is ONBOARD-1-C-LIVE (scripts/live/test_onboard1_c.cjs).
 *   OC-01 migration 183 (static): EXACTLY the approved security changes — ONE new SECURITY DEFINER (fn_save_study_plan,
 *         search_path '', auth.uid(), authenticated only: PUBLIC / anon / service_role revoked) and ONE column grant
 *         (UPDATE qualification, home_state, avatar_choice TO authenticated); no other GRANT, no table grant, no policy
 *         change; the rules (30 / 60 / 90 / 120, ≤ 3 keys, picks only, real date, today .. today + 3 years India time);
 *         no tiger; the proof block; rollback drops / revokes / restores 177's read model and states its chain
 *   OC-02 SECDEF allow-list: the entry (A, authenticated, "", pending_migration 183) + the rule line; max raised by exactly 1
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
  ...Object.fromEntries(PAGES.map((p) => [`page:${p}`, read(`app/(site)/settings/${p}/page.tsx`)])),
};
const settingsUi = () => fs.readdirSync(path.join(ROOT, 'components/settings')).map((f) => [`components/settings/${f}`, read(`components/settings/${f}`)]);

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
function oc02(allow = SRC.allow) {
  const p = [];
  let a;
  try { a = JSON.parse(allow); } catch { return ['allow-list does not parse']; }
  const e = a.functions[SIG];
  if (!e || e.class !== 'A' || JSON.stringify(e.client) !== '["authenticated"]' || e.search_path !== '""') p.push(`entry ${JSON.stringify(e)}`);
  if (e && e.pending_migration !== '20261221000183_onboard_1_c.sql') p.push('pending_migration marker missing / wrong (remove it after the apply, with this check)');
  if (!a.rules.some((r) => RULE.test(r))) p.push('the 183 rule line');
  const base = JSON.parse(execGit(['show', 'origin/main:scripts/secdef/allowlist.json']) || allow).max;
  if (a.max.total !== base.total + 1 || a.max.client_executable_callable !== base.client_executable_callable + 1 || a.max.A !== base.A + 1 || a.max['B-service'] !== base['B-service'] || a.max.anon_or_public !== base.anon_or_public)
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
  const g = NAV.settingsGroups({ picks: ['ssc-cgl', 'ssc-gd'], exams: [{ slug: 'ssc-cgl', title: 'SSC CGL' }, { slug: 'ssc-gd', title: 'SSC GD' }], language: 'hi', dailyMinutes: 60, qualification: 'graduate', homeState: 'UP', avatarChoice: null, username: 'eagle_4821' });
  eq('rows', g.flatMap((x) => x.rows.map((r) => `${r.key}=${r.value}`)), ['exams=SSC CGL +1', 'language=हिंदी', 'studyPlan=60 min a day', 'about=Graduate · UP', 'avatar=Eagle', 'username=@eagle_4821']);
  return p;
}
function oc05(src = SRC.actions) {
  const p = [];
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  if (!/^"use server";/.test(src)) p.push('not a server action module');
  if (/createAdminServerSupabaseClient|service_role|SERVICE_ROLE/.test(code)) p.push('the service role in the settings actions');
  if (/app_metadata|user_metadata|\.role\b/.test(code)) p.push('a role / metadata read');
  const fns = [...code.matchAll(/export async function (\w+)\(([^)]*)\)[^{]*\{([\s\S]*?)\n\}/g)];
  if (fns.length !== 4) p.push(`expected 4 actions, found ${fns.length}`);
  for (const [, name, args, body] of fns) {
    if (!/^\s*if \(!isOnboardingEnabled\(\)\) return \{ code: "DISABLED" \};\s*const supabase = await createServerSupabaseClient\(\);\s*const s = await sessionUser\(supabase\);\s*if \(!s\.ok\) return \{ code: s\.code \};/.test(body)) p.push(`${name}: flag + session check are not first`);
    if (/userId|user_id|p_user/.test(args)) p.push(`${name}: takes a user id from the input`);
    if (/input\??\.\w*(?:user|id)\b/i.test(body)) p.push(`${name}: reads an id from the input`);
  }
  for (const [, cols] of code.matchAll(/\.from\("user_profiles"\)\s*\.update\(\{([^}]*)\}/g)) {
    const keys = [...cols.matchAll(/(\w+):/g)].map((m) => m[1]).filter((k) => k !== 'count');
    if (keys.some((k) => !['qualification', 'home_state', 'avatar_choice', 'updated_at'].includes(k))) p.push(`profile update names ${keys.join(', ')}`);
  }
  if ((code.match(/\.from\("user_profiles"\)/g) || []).length !== (code.match(/\.eq\("id", s\.userId\)/g) || []).length) p.push('a profile update not limited to the session user');
  if (/\.from\("user_onboarding"\)/.test(code)) p.push('a direct user_onboarding write (must go through fn_save_study_plan)');
  if (/error\.message|\.message\b/.test(code)) p.push('database text could reach the browser');
  return p;
}
function oc06(routes = SRC.routes, pages = PAGES.map((x) => SRC[`page:${x}`]), guard = SRC.guard) {
  const p = [];
  for (const [i, x] of PAGES.entries()) {
    const flag = x === 'username' ? 'isProfilesEnabled' : 'isOnboardingEnabled';
    if (!new RegExp(`\\{ route: "/settings/${x}", enabled: \\(\\) => ${flag}\\(\\) \\}`).test(routes)) p.push(`/settings/${x} not in SIGNED_IN_ROUTES with ${flag}`);
    if (!new RegExp(`await settingsPage\\("/settings/${x}"${x === 'username' ? ', "profiles"' : ''}\\)`).test(pages[i])) p.push(`/settings/${x}: no guard`);
    if (!/robots: \{ index: false, follow: false \}/.test(pages[i])) p.push(`/settings/${x}: indexable`);
  }
  if (!/notFound\(\)/.test(guard) || !/session\.state === "none"\) redirect\(`\/auth\/login\?next=\$\{encodeURIComponent\(path\)\}`\)/.test(guard)) p.push('guard: 404 / sign-in redirect');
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
  if (!/if \(process\.env\.VERCEL_ENV === "production" \|\| process\.env\.EXAM_UX_FIXTURE !== "1"\) notFound\(\);/.test(src)) p.push('fixture guard');
  if (/createServerSupabaseClient|createAdminServerSupabaseClient|getSessionState|loadSettings|from "@\/app\/\(site\)\/settings\/actions"/.test(src)) p.push('the fixture reads a session / database');
  if (fs.existsSync(path.join(ROOT, 'app/(onboarding-fixture)/dev/settings-fixture/page.tsx'))) p.push('a non-fixture page next to the fixture');
  return p;
}
function oc09(copy = SRC.copy, ui = settingsUi()) {
  const p = [];
  const all = [copy, ...ui.map(([, s]) => s)].map(noComments).join('\n');
  const dev = [...all.matchAll(/[\u0900-\u097F]+/g)].map((m) => m[0]);
  if (JSON.stringify([...new Set(dev)]) !== JSON.stringify(['हिंदी'])) p.push(`Devanagari other than the medium value: ${[...new Set(dev)].join(' ')}`);
  if (/\bcoins?\b|\+\s?50\b/i.test(all)) p.push('coins / +50 shown before coins are live');
  for (const k of ['exams', 'username', 'studyPlan', 'about', 'avatar']) if (!new RegExp(`${k}: \\{\\n    title: "[^"]+",\\n    sub(?:Free)?: "`).test(copy)) p.push(`${k}: no one-line why`);
  if (/hurry|last chance|don't miss|only \d+ left/i.test(all)) p.push('urgency copy');
  return p;
}
function oc10(ci = SRC.ci, pin = SRC.pin) {
  const p = [];
  if (!/q ONBOARD-1-C node scripts\/test_onboard1_c\.cjs \|\| fail=1/.test(ci) || !/q ONBOARD-1-C-SELFTEST node scripts\/test_onboard1_c\.cjs --self-test \|\| fail=1/.test(ci)) p.push('not in the CI offline list');
  if (!/"ONBOARD-1-C"/.test(pin) || !/"ONBOARD-1-C-SELFTEST"/.test(pin)) p.push('not in the CI-SPEED-1 pin');
  return p;
}

const CHECKS = [
  ['OC-01 migration 183: exactly the approved DEFINER + column grant; rules; proof; rollback', () => oc01()],
  ['OC-02 SECDEF allow-list: fn_save_study_plan (A, authenticated, "", pending 183) + rule; max +1', () => oc02()],
  ['OC-03 study-plan rules = the SQL (minutes, picks, 30 Feb, 3-year edge, official wins)', () => oc03()],
  ['OC-04 avatar: 10 animals, no tiger, default = username animal, initials from the username only; settings rows', () => oc04()],
  ['OC-05 actions: session first, session user only, no service role, approved columns only, fixed codes', () => oc05()],
  ['OC-06 pages: guard + 404 + sign-in; the 5 routes in SIGNED_IN_ROUTES with their flags', () => oc06()],
  ['OC-07 art: generated module, one component, Cub only, no colour literal elsewhere, no design HTML in git', () => oc07()],
  ['OC-08 fixture: build-only, 404 on production, no session / database read', () => oc08()],
  ['OC-09 copy: English menus (Devanagari = "हिंदी" only), no coins, one line why', () => oc09()],
  ['OC-10 wiring: CI offline list + CI-SPEED-1 pin', () => oc10()],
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
  ['N-10 an action taking a user id → OC-05', () => oc05(brk(SRC.actions, 'export async function saveAvatarAction(input: { choice: unknown })', 'export async function saveAvatarAction(input: { choice: unknown }, userId?: string)'))],
  ['N-11 an action using the service role → OC-05', () => oc05(brk(SRC.actions, 'import { createServerSupabaseClient } from "@/lib/supabase/server";', 'import { createServerSupabaseClient, createAdminServerSupabaseClient } from "@/lib/supabase/server";'))],
  ['N-12 a profile update writing username → OC-05', () => oc05(brk(SRC.actions, '.update({ avatar_choice: input.choice,', '.update({ avatar_choice: input.choice, username: "x",'))],
  ['N-13 a profile update without the own-row filter → OC-05', () => oc05(brk(SRC.actions, '{ count: "exact" })\n    .eq("id", s.userId);\n  if (error || count !== 1) {\n    console.error("[settings] avatar', '{ count: "exact" });\n  if (error || count !== 1) {\n    console.error("[settings] avatar'))],
  ['N-14 a route dropped from SIGNED_IN_ROUTES → OC-06', () => oc06(brk(SRC.routes, '  { route: "/settings/avatar", enabled: () => isOnboardingEnabled() },\n', ''))],
  ['N-15 a page without the guard → OC-06', () => oc06(SRC.routes, PAGES.map((x, i) => (i === 2 ? brk(SRC[`page:${x}`], 'await settingsPage("/settings/study-plan")', 'await Promise.resolve(null as never)') : SRC[`page:${x}`])))],
  ['N-16 a colour literal in the avatar component → OC-07', () => oc07(SRC.art, SRC.comp.replace('className="fill-cl-blue-tint"', 'fill="#EEF0FF"'))],
  ['N-17 tiger art → OC-07', () => oc07(SRC.art.replace('  butterfly: {', '  tiger: {\n  },\n  butterfly: {'))],
  ['N-18 the fixture without its production guard → OC-08', () => oc08(brk(SRC.fixture, 'if (process.env.VERCEL_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();', ''))],
  ['N-19 coins in the copy → OC-09', () => oc09(SRC.copy.replace('saved: "Saved."', 'saved: "Saved. +50 coins"'))],
  ['N-20 not in the CI list → OC-10', () => oc10(SRC.ci.replace('q ONBOARD-1-C node', 'q ONBOARD-1-X node'))],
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
