#!/usr/bin/env node
/**
 * ONBOARD-1 Phase A (#119 / #120 as amended 19 Dec 2026; mockup #127) — offline gate (no network, no DB; Supabase is
 * mocked). Replaces ONBOARDING-F0 (the 4-step F0 wizard is gone; its rules live on here for the 2-step setup).
 *   OB-01 answers: medium en / hi REQUIRED ('hinglish' refused, D1); ≤ 3 distinct slug-shaped picks from the listed exams;
 *         qualification 10th / 12th / graduate and the 36 state codes (D8); "Decide later" = no picks (Q4)
 *   OB-02 the exam step: a 4th pick is refused; "Make main" / drag reorder; search + category, Live first; what is
 *         pre-selected (saved picks, else the top 3 live goals)
 *   OB-03 save action: flag off / signed out / invalid → no RPC; exact RPC args; only shown-and-removed goals are sent
 *         for removal (F0-a non-destructive); fixed codes only, database text never returned; removed ids → titles
 *   OB-04 redirect (D2, no skip): every sign-in lands on /onboarding until completed — no device cookie; completed /
 *         unknown → no redirect; setup / admin / auth / 18+ pages never redirected
 *   OB-05 Start screen (D7): Daily Mock → 10-question topic test (highest weightage, ≥ 10 questions) → lesson → exam
 *         page; honest notes; a coming-soon main exam; IST weekday / 5 am; greeting by plain first name only
 *   OB-06 migration 177 (static): the save RPC hardened (SECDEF '', auth.uid(), en / hi, ≤ 3, slug shape, goals only for
 *         live exams with a cycle, non-destructive, authenticated only); the old signature DROPped; the 5 username
 *         service functions INVOKER '' service_role only; username_reports RLS + no client grant; the new profile columns
 *         not client-updatable; rollback restores 091 / 134 verbatim and states its chain
 *   OB-07 username rules TS = SQL: every shared case; the replayed blocklist = the TS lists; folding; the 10 animals in
 *         the SQL picker = TS; every animal passes; every "<animal>_NNNN" is OK or NOT_ALLOWED (never malformed)
 *   OB-08 SECDEF allow-list (new signature class A, authenticated; 1-for-1 replacement: no marker, max unchanged) + types/database.ts
 *   OB-09 copy: plain English UI (#82) — the one Devanagari string is the medium option "हिंदी"; no skip, no Hinglish
 *         choice, no urgency / shame (R11); the honest notes (eligibility, mocks coming soon) are present
 *   OB-10 trigger wiring: e-mail + Google sign-in, confirm (signup / email) and the OAuth callback use postLoginTarget
 *   OB-11 design (static): v3 tokens, 48 px targets, 12 px buttons / 16 px cards, no animation, Veer = one component,
 *         no role / metadata reads, one primary action per screen
 *   OB-12 dashboard: "Pick your exam" while there is no main exam (not dismissible); the next-step guide reads the new state
 * --self-test: NEGATIVE CONTROLS (a Hinglish answer accepted, a 4th pick allowed, the cookie back, a SECDEF reporter, the
 *   phone grid without its column template, a
 *   TS list that drops a word, an animated card, a skip button) must each fail.
 * Run: node scripts/test_onboard1.cjs [--self-test]
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
let passed = 0;
let failed = 0;
const results = [];
async function test(name, fn) {
  try {
    const info = await fn();
    passed++;
    results.push({ name, ok: true });
    if (!SELF) console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    results.push({ name, ok: false, msg: String(e && e.message ? e.message : e) });
    if (!SELF) console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 1200)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
const SELF = process.argv.includes('--self-test');

// ---------- harness: TS transpile + @/ alias + mocks ----------
const ts = require('typescript');
const OVERRIDES = new Map(); // abs path → source (negative controls)
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
const transpile = (m, filename) => {
  const src = OVERRIDES.has(filename) ? OVERRIDES.get(filename) : fs.readFileSync(filename, 'utf8');
  m._compile(ts.transpileModule(src, { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText, filename);
};
require.extensions['.ts'] = transpile;
require.extensions['.tsx'] = transpile;

const spy = { rpc: [], logs: [], cookies: [] };
let rpcImpl = async () => ({ data: { success: true, code: 'SAVED', removed: [], main_exam_slug: null }, error: null });
let sessionUser = { id: 'u-ob1' };
const EXAM_A = '11111111-1111-4111-8111-111111111111';
const EXAM_B = '22222222-2222-4222-8222-222222222222';
const CAT_SSC = 'c1111111-1111-4111-8111-111111111111';
const CAT_RLY = 'c2222222-2222-4222-8222-222222222222';
const TABLES = {
  exams: [
    { id: EXAM_A, title: 'SSC CGL', slug: 'ssc-cgl', category_id: CAT_SSC },
    { id: EXAM_B, title: 'SSC GD Constable', slug: 'ssc-gd', category_id: CAT_SSC },
  ],
  exam_categories: [
    { id: CAT_SSC, slug: 'ssc', name: 'SSC', display_order: 1, is_active: true, is_internal: false },
    { id: CAT_RLY, slug: 'railways', name: 'Railways', display_order: 2, is_active: true, is_internal: false },
    { id: 'c3', slug: 'internal', name: 'Internal', display_order: 9, is_active: true, is_internal: true },
  ],
};
const fakeClient = () => ({
  auth: { getUser: async () => (sessionUser ? { data: { user: sessionUser }, error: null } : { data: { user: null }, error: { name: 'AuthSessionMissingError', status: 400 } }) },
  rpc: async (fn, args) => {
    spy.rpc.push({ fn, args });
    return rpcImpl(fn, args);
  },
  from: (table) => ({
    select: () => {
      const res = { data: TABLES[table] ?? [], error: null };
      const q = { eq: () => q, order: () => q, maybeSingle: async () => ({ data: null, error: null }), then: (ok) => ok(res) };
      return q;
    },
  }),
});
const MOCKS = {
  'server-only': {},
  'next/headers': { cookies: async () => ({ get: () => undefined, set: (...a) => spy.cookies.push(a), getAll: () => [] }) },
  'next/navigation': { redirect: (u) => { throw new Error('NEXT_REDIRECT ' + u); }, useRouter: () => ({}) },
  '@/lib/supabase/server': { createServerSupabaseClient: async () => fakeClient(), createAdminServerSupabaseClient: () => fakeClient() },
  '@/lib/auth/age-confirm': { syncAgeConfirmationOnSignIn: async () => {} },
  '@/services/learning/course.service': { ExamCourseService: { getCourse: async () => null } },
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(MOCKS, request)) return MOCKS[request];
  return origLoad.call(this, request, parent, isMain);
};
console.error = (...a) => spy.logs.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
const flag = (on) => (on ? (process.env.ONBOARDING_ENABLED = 'true') : delete process.env.ONBOARDING_ENABLED);
const fresh = (rel) => {
  for (const k of Object.keys(require.cache)) if (k.startsWith(ROOT) && !k.includes('node_modules')) delete require.cache[k];
  return require(path.join(ROOT, rel));
};

const MIG = 'supabase/migrations/20261219000177_onboard_1.sql';
const RB = 'docs/database/rollback/177_rollback.sql';
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const UI_FILES = ['app/(site)/onboarding/onboarding-wizard.tsx', 'components/onboarding/start-view.tsx', 'components/onboarding/pick-exam-card.tsx', 'components/onboarding/veer.tsx'];
const CODE_FILES = ['lib/onboarding/schema.ts', 'lib/onboarding/server.ts', 'lib/onboarding/start.ts', 'lib/onboarding/flag.ts', 'app/(site)/onboarding/actions.ts', 'app/(site)/onboarding/page.tsx', 'app/(site)/onboarding/start/page.tsx', ...UI_FILES];

async function suite(src) {
  const S = fresh('lib/onboarding/schema.ts');
  const ST = fresh('lib/onboarding/start.ts');
  const U = fresh('lib/profile/username.ts');
  const { CASES, ANIMALS, blocklistAfter177 } = require(path.join(ROOT, 'scripts/onboard1-username-cases.cjs'));

  await test('OB-01 answers: en / hi required, ≤ 3 distinct listed picks, qualification + state enums, "Decide later" valid', () => {
    const LISTED = ['ssc-cgl', 'ssc-gd', 'ssc-chsl', 'ssc-mts'];
    const v = (x) => S.validateAnswers(x, { allowedSlugs: LISTED });
    assert(!v({}).ok && v({}).field === 'language', 'the medium is required (D2: no skip)');
    assert(!v({ language: 'hinglish' }).ok, 'Hinglish is no longer a choice (D1)');
    assert(v({ language: 'en' }).ok && v({ language: 'hi', examSlugs: [] }).ok, '"Decide later" (no picks) must be valid (Q4)');
    const dup = v({ language: 'en', examSlugs: ['ssc-cgl', 'ssc-chsl', 'ssc-cgl'] });
    assert(dup.ok && JSON.stringify(dup.value.examSlugs) === '["ssc-cgl","ssc-chsl"]', 'duplicates collapse, order kept (first = main)');
    const bad = [
      { language: 'en', examSlugs: ['ssc-cgl', 'ssc-gd', 'ssc-chsl', 'ssc-mts'] },
      { language: 'en', examSlugs: ['not-listed'] },
      { language: 'en', examSlugs: ['Bad Slug'] },
      { language: 'en', examSlugs: 'ssc-cgl' },
      { language: 'en', qualification: 'phd' },
      { language: 'en', homeState: 'XX' },
      { language: 'en', homeState: 'up' },
    ];
    for (const b of bad) assert(!v(b).ok, `must be refused: ${JSON.stringify(b)}`);
    assert(S.STATES.length === 36 && new Set(S.STATE_CODES).size === 36, '36 states / UTs');
    const sqlStates = (read(MIG).match(/home_state IN \(([\s\S]*?)\)\)/) || [])[1] || '';
    const codes = [...sqlStates.matchAll(/'([A-Z]{2})'/g)].map((m) => m[1]).sort();
    assert(JSON.stringify(codes) === JSON.stringify([...S.STATE_CODES].sort()), 'TS states = the CHECK in 177');
    assert(S.languageOrDefault('hinglish') === 'en' && S.languageOrDefault('hi') === 'hi', 'a saved Hinglish value is read as English');
    return `${bad.length} refusals`;
  });

  await test('OB-02 exam step: 4th pick refused, make-main / drag, search + category (Live first), pre-selection', () => {
    let p = [];
    for (const s of ['a', 'b', 'c']) p = S.togglePick(p, s).picks;
    const fourth = S.togglePick(p, 'd');
    assert(fourth.full && fourth.picks.length === 3, 'a 4th pick is refused with a notice');
    assert(JSON.stringify(S.togglePick(p, 'b').picks) === '["a","c"]', 'a tap removes');
    assert(JSON.stringify(S.makeMain(p, 'c')) === '["c","a","b"]', 'Make main moves to the top');
    assert(JSON.stringify(S.movePick(p, 2, 0)) === '["c","a","b"]' && JSON.stringify(S.movePick(p, 0, 9)) === '["b","c","a"]', 'drag reorder (clamped)');
    const ex = [
      { slug: 'ssc-chsl', title: 'SSC CHSL', id: null, status: 'SOON', categorySlug: 'ssc', categoryName: 'SSC' },
      { slug: 'ssc-gd', title: 'SSC GD Constable', id: '2', status: 'LIVE', categorySlug: 'ssc', categoryName: 'SSC' },
      { slug: 'rrb-ntpc', title: 'RRB NTPC', id: null, status: 'SOON', categorySlug: 'railways', categoryName: 'Railways' },
      { slug: 'ssc-cgl', title: 'SSC CGL', id: '1', status: 'LIVE', categorySlug: 'ssc', categoryName: 'SSC' },
    ];
    assert(S.filterExams(ex, '', 'popular').map((e) => e.slug).join() === 'ssc-cgl,ssc-gd,rrb-ntpc,ssc-chsl', 'Live first, then coming soon, A–Z');
    assert(S.filterExams(ex, 'gd', 'popular').map((e) => e.slug).join() === 'ssc-gd', 'search');
    assert(S.filterExams(ex, '', 'railways').map((e) => e.slug).join() === 'rrb-ntpc', 'category chip');
    assert(S.examTile('SSC CGL') === 'SSC' && S.examTile('RRB NTPC') === 'RRB', 'text tile');
    assert(JSON.stringify(S.initialPicks({ examSlugs: ['ssc-chsl'], goalSlugs: ['ssc-cgl'] }, ['ssc-chsl', 'ssc-cgl'])) === '["ssc-chsl"]', 'saved picks win');
    assert(JSON.stringify(S.initialPicks({ examSlugs: [], goalSlugs: ['x', 'ssc-gd', 'ssc-cgl', 'a', 'b'] }, ['ssc-gd', 'ssc-cgl', 'a', 'b'])) === '["ssc-gd","ssc-cgl","a"]', 'older accounts: top 3 listed goals');
    assert(S.mainExamSlug({ examSlugs: [], goalSlugs: ['ssc-cgl'] }) === 'ssc-cgl' && S.mainExamSlug({ examSlugs: [], goalSlugs: [] }) === null, 'main exam');
  });

  await test('OB-03 save action: gated, exact RPC args, non-destructive removals, fixed codes only', async () => {
    const ACT = fresh('app/(site)/onboarding/actions.ts');
    spy.rpc.length = 0;
    flag(false);
    assert((await ACT.saveOnboardingAction({ language: 'en' })).code === 'disabled' && spy.rpc.length === 0, 'flag off → no RPC');
    flag(true);
    sessionUser = null;
    assert((await ACT.saveOnboardingAction({ language: 'en' })).code === 'auth' && spy.rpc.length === 0, 'signed out → no RPC');
    sessionUser = { id: 'u-ob1' };
    assert((await ACT.saveOnboardingAction({ language: 'hinglish' })).code === 'invalid', 'invalid → fixed code');
    assert((await ACT.saveOnboardingAction({ language: 'en', examSlugs: ['not-listed'] })).code === 'invalid', 'an unlisted exam is refused');
    assert(!spy.rpc.some((r) => r.fn === 'fn_save_onboarding'), 'no save RPC on invalid input');
    // the user had goals ssc-gd + ssc-cgl (shown pre-selected), keeps ssc-cgl, adds a coming-soon exam
    rpcImpl = async (fn) => (fn === 'fn_get_my_onboarding'
      ? { data: { completed_at: null, exam_slugs: [], goal_exam_slugs: ['ssc-gd', 'ssc-cgl'], exam_ids: [EXAM_B, EXAM_A], language: 'hinglish' }, error: null }
      : { data: { success: true, code: 'SAVED', removed: [EXAM_B], main_exam_slug: 'ssc-chsl' }, error: null });
    spy.rpc.length = 0;
    const ok = await ACT.saveOnboardingAction({ language: 'hi', examSlugs: ['ssc-chsl', 'ssc-cgl'], qualification: '12th', homeState: 'UP' });
    const call = spy.rpc.find((r) => r.fn === 'fn_save_onboarding');
    assert(call && JSON.stringify(call.args) === JSON.stringify({ p_language: 'hi', p_exam_slugs: ['ssc-chsl', 'ssc-cgl'], p_remove_exam_ids: [EXAM_B], p_qualification: '12th', p_home_state: 'UP' }), `exact args: ${JSON.stringify(call && call.args)}`);
    assert(ok.ok && JSON.stringify(ok.removed) === '["SSC GD Constable"]' && ok.mainExamSlug === 'ssc-chsl', 'removed ids → titles; main slug');
    // a goal that was NOT shown (4th goal) is never sent for removal
    rpcImpl = async (fn) => (fn === 'fn_get_my_onboarding'
      ? { data: { completed_at: null, exam_slugs: ['ssc-cgl'], goal_exam_slugs: ['ssc-gd', 'ssc-cgl'], exam_ids: [EXAM_B, EXAM_A] }, error: null }
      : { data: { success: true, code: 'SAVED', removed: [] }, error: null });
    spy.rpc.length = 0;
    await ACT.saveOnboardingAction({ language: 'en', examSlugs: [] });
    const later = spy.rpc.find((r) => r.fn === 'fn_save_onboarding');
    assert(JSON.stringify(later.args) === JSON.stringify({ p_language: 'en', p_exam_slugs: [], p_remove_exam_ids: [EXAM_A] }), `"Decide later": the shown pick (ssc-cgl) is removed explicitly; the goal that was not shown (ssc-gd) is untouched — ${JSON.stringify(later.args)}`);
    rpcImpl = async (fn) => (fn === 'fn_get_my_onboarding' ? { data: {}, error: null } : { data: null, error: { code: 'XX000', message: 'secret db detail' } });
    const err = await ACT.saveOnboardingAction({ language: 'en' });
    assert(!err.ok && err.code === 'failed' && !JSON.stringify(err).includes('secret'), 'database text never returned');
    rpcImpl = async (fn) => (fn === 'fn_get_my_onboarding' ? { data: {}, error: null } : { data: { success: false, code: 'INVALID_INPUT', field: 'language' }, error: null });
    const inv = await ACT.saveOnboardingAction({ language: 'en' });
    assert(!inv.ok && inv.code === 'invalid' && inv.field === 'language', 'INVALID_INPUT → fixed code');
    assert(!/export async function skip/.test(read('app/(site)/onboarding/actions.ts')), 'no skip action (D2)');
    flag(false);
  });

  await test('OB-04 redirect from the server state on every sign-in (no cookie); exempt pages', async () => {
    const d = (status, target, enabled = true) => S.onboardingRedirectDecision({ enabled, status, target });
    assert(d({ completed: false }, '/dashboard') === '/onboarding', 'not completed → setup');
    assert(d({ completed: false }, '/learn/x') === '/onboarding', 'again on the next sign-in (no "once per device")');
    assert(d({ completed: true }, '/dashboard') === '/dashboard' && d(null, '/dashboard') === '/dashboard' && d({ completed: false }, '/dashboard', false) === '/dashboard', 'completed / unknown / flag off → target');
    for (const t of ['/onboarding', '/onboarding/start', '/onboarding?next=%2Fx', '/admin', '/admin/exams', '/auth/update-password', '/confirm-age?next=%2F']) assert(d({ completed: false }, t) === t, `exempt: ${t}`);
    assert(d({ completed: false }, '/administrator') === '/onboarding' && d({ completed: false }, '/authors') === '/onboarding', 'prefix match is per segment');
    flag(true);
    const SRV = fresh('lib/onboarding/server.ts');
    spy.cookies.length = 0;
    rpcImpl = async () => ({ data: { completed_at: null }, error: null });
    assert((await SRV.postLoginTarget(fakeClient(), '/dashboard')) === '/onboarding', 'postLoginTarget → /onboarding');
    assert((await SRV.postLoginTarget(fakeClient(), '/dashboard')) === '/onboarding' && spy.cookies.length === 0, 'every time, and no cookie is set');
    rpcImpl = async () => ({ data: null, error: { code: 'PGRST202' } });
    assert((await SRV.postLoginTarget(fakeClient(), '/dashboard')) === '/dashboard', 'RPC failing → fail open');
    flag(false);
    assert(!/cookies|cl_onb_prompted/.test(read('lib/onboarding/server.ts')), 'the prompted-cookie is gone');
  });

  await test('OB-05 Start screen: Daily Mock → topic test → lesson → exam page; honest notes; coming soon; greeting', () => {
    const exam = { slug: 'ssc-cgl', title: 'SSC CGL', status: 'LIVE', categorySlug: 'ssc' };
    const topic = { id: 't1', name: 'Synonyms', tier: 'HIGH_YIELD', count: 10, order: 3 };
    const lesson = { name: 'Synonyms basics', href: '/learn/x?course=ssc-cgl', minutes: 6 };
    const base = { exam, language: 'en', daily: { state: 'none' }, hasAnyMock: false, topic, lesson };
    const t = ST.resolveStart(base);
    assert(t.hero.kind === 'topic' && t.hero.href === '/practice/session?topic=t1&exam=ssc-cgl&n=10' && t.hero.meta === 'English · Synonyms · about 8 minutes' && t.hero.eyebrow === 'Start here · SSC CGL', `topic hero: ${JSON.stringify(t.hero)}`);
    assert(t.note === 'Full SSC CGL mocks are coming soon. A topic test shows where you stand right now.', `honest note: ${t.note}`);
    assert(t.rows.map((r) => r.label).join('|') === 'Read a short lesson first|See the SSC CGL exam page', 'rows as in the mockup');
    const daily = ST.resolveStart({ ...base, daily: { state: 'open', testId: 'm1', questions: 25, minutes: 15 }, hasAnyMock: true });
    assert(daily.hero.kind === 'daily' && daily.hero.href === '/mock-tests/m1' && daily.note === null && daily.rows.length === 2, 'Daily Mock first');
    assert(ST.resolveStart({ ...base, topic: null }).hero.kind === 'lesson', 'no topic test → lesson');
    const nothing = ST.resolveStart({ ...base, topic: null, lesson: null });
    assert(nothing.hero.kind === 'exam' && nothing.hero.href === '/exams/ssc-cgl' && nothing.note === null, 'nothing → exam page (no "coming soon" claim about what we offer instead)');
    assert(ST.resolveStart({ ...base, hasAnyMock: true, daily: { state: 'closed' } }).note === "Today's Daily Mock opens at 5 am.", 'closed before 5 am');
    assert(ST.resolveStart({ ...base, hasAnyMock: true }).note === 'There is no SSC CGL Daily Mock today.', 'mocks exist, none today');
    const soon = ST.resolveStart({ ...base, exam: { ...exam, slug: 'ssc-chsl', title: 'SSC CHSL', status: 'SOON' } });
    assert(soon.hero.kind === 'soon' && soon.hero.href === '/exams/ssc' && /coming soon/.test(soon.hero.title), 'coming-soon main exam → honest card, opens its category');
    assert(ST.resolveStart({ ...base, language: 'hi' }).hero.meta.startsWith('Hindi · '), 'medium shown');
    // topic choice: highest tier with ≥ 10, ties by course order
    const pick = ST.pickTopicTest([{ id: 'a', name: 'A', tier: 'CORE', count: 10, order: 1 }, { id: 'b', name: 'B', tier: 'HIGH_YIELD', count: 9, order: 2 }, { id: 'c', name: 'C', tier: 'HIGH_YIELD', count: 10, order: 5 }, { id: 'd', name: 'D', tier: 'HIGH_YIELD', count: 10, order: 4 }]);
    assert(pick && pick.id === 'd', `topic pick: ${pick && pick.id}`);
    assert(ST.pickTopicTest([{ id: 'a', name: 'A', tier: null, count: 9, order: 1 }]) === null, '< 10 questions → no topic test');
    // daily: IST weekday + 5 am; a template of another weekday never counts
    const tpl = [{ slug: 'ssc-cgl-daily-monday', tests: [{ id: 'm1', status: 'published', isDynamic: false, questions: 25, minutes: 15 }] }];
    const monIST = (h) => new Date(Date.UTC(2026, 11, 21, h, 0) - 330 * 60000); // Monday 21 Dec 2026, h:00 IST
    assert(ST.todaysDailyMock(tpl, monIST(9)).state === 'open' && ST.todaysDailyMock(tpl, monIST(4)).state === 'closed', 'open from 5 am IST');
    assert(ST.todaysDailyMock(tpl, monIST(9 + 24)).state === 'none', 'Tuesday → none');
    assert(ST.todaysDailyMock([{ slug: 'ssc-cgl-daily-monday', tests: [{ id: 'm', status: 'draft', isDynamic: false }] }], monIST(9)).state === 'none', 'unpublished → none');
    assert(ST.greetingName('Jan Kumar') === 'Jan' && ST.greetingName('rahul.k93') === null && ST.greetingName('') === null && ST.greetingName(null) === null && ST.greetingName('अनिल शर्मा') === 'अनिल', 'plain first name only');
    return 'D7 order';
  });

  await test('OB-06 migration 177 (static): save RPC hardened, old signature dropped, service functions closed, rollback verbatim', () => {
    const m = src[MIG] ?? read(MIG);
    const save = (m.match(/CREATE FUNCTION public\.fn_save_onboarding\([\s\S]*?\$function\$;/) || [''])[0];
    const must = [
      [/DROP FUNCTION public\.fn_save_onboarding\(text, text, uuid\[\], date, text, integer, uuid\[\]\);/, m, 'old signature dropped'],
      [/SECURITY DEFINER\s+SET search_path TO ''/, save, 'SECDEF + search_path'],
      [/v_user_id uuid := auth\.uid\(\);/, save, 'caller = auth.uid()'],
      [/IF p_language IS NULL OR p_language NOT IN \('en', 'hi'\) THEN/, save, 'en / hi required'],
      [/cardinality\(v_slugs\) > 3/, save, '≤ 3 picks'],
      [/x\.s !~ '\^\[a-z0-9\]\+\(-\[a-z0-9\]\+\)\*\$' OR char_length\(x\.s\) > 60/, save, 'slug shape'],
      [/e\.is_active AND EXISTS \(SELECT 1 FROM public\.exam_cycles c WHERE c\.exam_id = e\.id\)/, save, 'goals only for live exams with a cycle'],
      [/WHERE user_id = v_user_id AND is_active AND exam_id = ANY \(v_remove\)/, save, 'only explicit removals'],
      [/cardinality\(v_remove\) > 10 OR v_remove && v_live/, save, 'removal list bounded, never also picked'],
      [/REVOKE ALL ON FUNCTION public\.fn_save_onboarding\(text, text\[\], uuid\[\], text, text\) FROM PUBLIC, anon, service_role;/, m, 'EXECUTE revoked'],
      [/GRANT EXECUTE ON FUNCTION public\.fn_save_onboarding\(text, text\[\], uuid\[\], text, text\) TO authenticated;/, m, 'EXECUTE authenticated'],
      [/ALTER TABLE public\.username_reports ENABLE ROW LEVEL SECURITY;\s+REVOKE ALL ON public\.username_reports FROM PUBLIC, anon, authenticated;/, m, 'reports private'],
      [/'goal_exam_slugs'/, m, 'the read RPC returns the goal slugs'],
    ];
    const miss = must.filter(([re, s]) => !re.test(s)).map(([, , n]) => n);
    assert(!/INSERT INTO public\.exam_cycles/.test(m), 'no cycle is ever created');
    for (const fn of ['fn_username_rule_check', 'fn_username_auto_pick', 'fn_username_report', 'fn_username_report_close', 'fn_admin_force_rename']) {
      const body = (m.match(new RegExp(`CREATE FUNCTION public\\.${fn}\\([\\s\\S]*?\\n\\$\\$;`)) || [''])[0];
      if (!body || /SECURITY DEFINER/.test(body) || !/SECURITY INVOKER/.test(body) || !/SET search_path = ''/.test(body)) miss.push(`${fn}: INVOKER + search_path ''`);
      if (!new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon, authenticated;\\s+GRANT EXECUTE ON FUNCTION public\\.${fn}\\([^)]*\\) TO service_role;`).test(m)) miss.push(`${fn}: service_role only`);
    }
    if (/GRANT [^;]*(UPDATE|INSERT)[^;]*\b(username_must_change|qualification|home_state|exam_slugs)\b[^;]*TO (authenticated|anon)/.test(m)) miss.push('a new column is client-writable');
    assert(miss.length === 0, `missing: ${miss.join(', ')}`);
    const rb = read(RB).replace(/\r\n/g, '\n');
    const verb = (file, start, end) => {
      const s = read(file);
      const i = s.indexOf(start);
      return s.slice(i, s.indexOf(end, i) + end.length);
    };
    assert(rb.includes(verb('supabase/migrations/20261025000091_f0_onboarding.sql', 'CREATE FUNCTION public.fn_save_onboarding(', '$function$;')), 'rollback restores the 091 save RPC verbatim');
    assert(rb.includes(verb('supabase/migrations/20261102000134_username_1.sql', 'CREATE OR REPLACE FUNCTION public.fn_set_username(p_username text)', '\n$$;')), 'rollback restores the 134 fn_set_username verbatim');
    assert(rb.includes(verb('supabase/migrations/20261102000134_username_1.sql', 'CREATE OR REPLACE FUNCTION public.fn_user_profiles_auto_username()', '\n$$;')), 'rollback restores the 134 trigger function verbatim');
    assert(/ROLLBACK-CHAIN: run first: none/.test(rb) && /DROP TABLE IF EXISTS public\.username_reports/.test(rb), 'rollback chain + table drop');
    return `${must.length + 10} checks`;
  });

  await test('OB-07 username rules TS = SQL: shared cases, replayed lists, folding, animals', () => {
    const bad = CASES.filter(([n, want]) => U.checkUsername(n) !== want).map(([n, want]) => `${n}: ${U.checkUsername(n)} ≠ ${want}`);
    assert(bad.length === 0, bad.join(' | '));
    const list = blocklistAfter177(read);
    const kind = (k) => [...list].filter(([, v]) => v === k).map(([t]) => t).sort().join();
    for (const [k, tsList] of [['RESERVED', U.RESERVED_USERNAMES], ['IMPERSONATION', U.IMPERSONATION_TERMS], ['PROFANITY', U.PROFANITY_TERMS], ['PROFANITY_EXACT', U.PROFANITY_EXACT_TERMS], ['ALLOW', U.ALLOWED_WORDS]]) {
      assert(kind(k) === [...tsList].sort().join(), `${k}: SQL ≠ TS`);
    }
    const m = src[MIG] ?? read(MIG);
    const sqlAnimals = (m.match(/v_animals constant text\[\] := ARRAY\[([^\]]*)\]/) || [])[1] || '';
    assert([...sqlAnimals.matchAll(/'([a-z]+)'/g)].map((x) => x[1]).join() === U.AUTO_ANIMALS.join() && U.AUTO_ANIMALS.join() === ANIMALS.join(), 'the 10 animals: SQL picker = TS = cases');
    assert(!U.AUTO_ANIMALS.includes('tiger'), 'never tiger (D3)');
    assert(/EXIT WHEN public\.fn_username_rule_check\(v_name\) = 'OK'/.test(m), 'the picker re-rolls a name the rules refuse');
    let notOk = 0;
    for (const a of ANIMALS) {
      assert(U.checkUsername(a) === 'OK', `${a} blocked`);
      for (let i = 0; i < 10000; i++) {
        const r = U.checkUsername(`${a}_${String(i).padStart(4, '0')}`);
        if (r === 'INVALID_FORMAT') throw new Error(`${a}_${i} malformed`);
        if (r !== 'OK') notOk++;
      }
    }
    assert(notOk < 5000, `too many automatic names refused: ${notOk}`);
    return `${CASES.length} cases, ${list.size} terms, ${notOk} of 100,000 animal names re-rolled`;
  });

  await test('OB-08 SECDEF allow-list + types: new signature class A authenticated; typed RPC args', () => {
    const al = JSON.parse(read('scripts/secdef/allowlist.json'));
    const NEW = 'fn_save_onboarding(p_language text, p_exam_slugs text[], p_remove_exam_ids uuid[], p_qualification text, p_home_state text)';
    const OLD = 'fn_save_onboarding(p_action text, p_language text, p_exam_ids uuid[], p_exam_date date, p_attempt text, p_daily_minutes integer, p_remove_exam_ids uuid[])';
    const e = al.functions[NEW];
    assert(e && e.class === 'A' && JSON.stringify(e.client) === '["authenticated"]' && e.search_path === '""', 'new entry: A, authenticated, ""');
    // 177 replaces the F0 signature 1 for 1 (DROP + CREATE): no pending marker (it would lower the pre-apply max below the
    // live count), and max stays at its 176 state (137 / client_executable_callable 62 / A 62) with or without the F0 entry
    assert(!e.pending_migration && (!al.functions[OLD] || !al.functions[OLD].pending_migration), 'no pending_migration marker on either signature');
    const r178 = al.rules.some((r) => /^RBAC-FIX 178 \(owner decisions 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md\): max total \/ client_executable_callable \/ A raised by exactly 6 for fn_is_owner, /.test(r)) ? 1 : 0; // the LATER reviewed raise RBAC-FIX 178 (+7 / +6 / +6)
    const r179 = al.rules.some((r) => /^RBAC-FIX 179 \(owner GO 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md §4b\/§7\/§9\): max total raised by exactly 5 /.test(r)) ? 1 : 0; // the LATER reviewed raise RBAC-FIX 179 (+5 / net +1 / net +1)
    const r180 = al.rules.some((r) => /^RBAC-RB 180 \(owner GO 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md §13\): max total \/ client_executable_callable \/ A raised by exactly 2 for fn_team_overview and fn_team_find_account /.test(r)) ? 1 : 0; // the LATER reviewed raise RBAC-RB 180 (+2 / +2 / +2)
    const r181 = al.rules.some((r) => /^PRIVACY-1 181 \(owner decision #123, mockup #127 approved 21 Dec 2026, docs\/legal\/ACCOUNT_DELETION_DESIGN_2\.md\): max total \/ client_executable_callable \/ A raised by exactly 3 /.test(r)) ? 1 : 0; // the LATER reviewed raise PRIVACY-1 181 (+4 total / +3 client / +3 A)
    const p1 = al.rules.some((r) => /^PAY-1 P1 \(migration 182, owner change B 21 Dec 2026 pre-approved at most 3 new functions; owner 21 Dec: nothing for anon\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_pro_quote /.test(r)) ? 1 : 0; // the LATER reviewed raise PAY-1 P1 182 (+3 / +1 / +1)
    const p1a = al.rules.some((r) => /^PAY-1 P1 apply \(migration 182\): max total and B-service lowered by exactly 1 for the 4-argument fn_create_pro_order /.test(r)) ? 1 : 0; // PAY-1 P1 apply: −1 total
    const r183 = al.rules.some((r) => /^ONBOARD-1 Phase C \(migration 183, owner approval 2026-12-21\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_save_study_plan /.test(r)) ? 1 : 0; // ONBOARD-1 Phase C 183: +1 total / client / A
    const r186 = al.rules.some((r) => /^OTP-ATTEMPT-LIMIT \(migration 186, owner 2026-12-25\): max total raised by exactly 1 and B-service by 1 for fn_otp_attempt /.test(r)) ? 1 : 0; // OTP-ATTEMPT-LIMIT 186: +1 total / B-service
    const r189 = al.rules.some((r) => /^SIGNED-IN-DEVICES \(migration 189, owner 2026-12-26\): max total \/ client_executable_callable \/ A raised by exactly 2 for fn_my_sessions and fn_sign_out_session /.test(r)) ? 2 : 0; // SIGNED-IN-DEVICES 189: +2 total / client / A
    const r193 = al.rules.some((r) => /^MOCK-RULES 2a \(migration 193, owner go 2026-12-27\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_set_free_limits_enabled /.test(r)) ? 1 : 0; // MOCK-RULES 2a 193: +1 total / client / A (fn_set_free_limits_enabled)
    const r197 = al.rules.some((r) => /^TOPIC-MASTERY-1 \(migration 197, owner 2026-12-31\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_topic_status /.test(r)) ? 1 : 0; // TOPIC-MASTERY-1 197: +1 total / client / A (fn_topic_status)
    assert(al.max.total === 137 + 7 * r178 + 5 * r179 + 2 * r180 + 4 * r181 + 3 * p1 - p1a + r183 + r186 + r189 + r193 + r197 && al.max.client_executable_callable === 62 + 6 * r178 + r179 + 2 * r180 + 3 * r181 + p1 + r183 + r189 + r193 + r197 && al.max.A === 62 + 6 * r178 + r179 + 2 * r180 + 3 * r181 + p1 + r183 + r189 + r193 + r197, `max unchanged by 177: ${al.max.total} / ${al.max.client_executable_callable} / ${al.max.A}`);
    assert(al.rules.some((r) => /^ONBOARD-1 \(migration 177, owner GO Phase A 2026-12-19\): max UNCHANGED/.test(r)), 'the ONBOARD-1 rule line');
    for (const fn of ['fn_username_rule_check', 'fn_username_auto_pick', 'fn_username_report', 'fn_admin_force_rename']) assert(!Object.keys(al.functions).some((k) => k.startsWith(fn + '(')), `${fn} is INVOKER — not listed`);
    const t = read('types/database.ts');
    assert(/fn_save_onboarding: \{\s+Args: \{\s+p_exam_slugs\?: string\[\]\s+p_home_state\?: string\s+p_language: string\s+p_qualification\?: string\s+p_remove_exam_ids\?: string\[\]\s+\}/.test(t), 'typed save args');
    assert(/username_must_change: boolean/.test(t) && /home_state: string \| null/.test(t) && /exam_slugs: string\[\] \| null/.test(t) && /username_reports: \{/.test(t), 'typed columns / table');
  });

  await test('OB-09 copy: plain English (#82) except "हिंदी"; no skip / Hinglish choice; no urgency / shame; honest notes', () => {
    const copy = src['content/onboarding.ts'] ?? read('content/onboarding.ts');
    const deva = copy.match(/[\u0900-\u097F]+/g) || [];
    assert(deva.join() === 'हिंदी', `Devanagari in the UI copy: ${deva.join(' ')}`);
    assert(!/Skip|skip/.test(copy) && !/Hinglish/.test(copy), 'no skip, no Hinglish choice (D1, D2)');
    assert(!/hurry|last chance|only today|limited time|don.t miss|falling behind|lazy|failure/i.test(copy), 'urgency / shame wording (R11)');
    for (const s of ['Matching exams to your eligibility is coming soon. For now, here are the exams open on Courage Library.', 'Menus stay in English.', 'Shown on rankings instead of your real name. You can change it once for free in Settings.', 'Pick up to 3. The first one is your main exam.', 'Choose your main exam to get daily mocks and a plan made for it.']) {
      assert(copy.includes(s), `approved copy missing: ${s}`);
    }
    const ui = UI_FILES.map((f) => src[f] ?? read(f)).join('\n');
    assert(!/Skip for now|skipOnboardingAction/.test(ui), 'no skip in the UI');
  });

  await test('OB-10 trigger wiring: e-mail + Google sign-in, confirm and the OAuth callback use postLoginTarget', () => {
    // AUTH-SIGNED-IN-REDIRECT (owner 24 Dec 2026): sign-in RETURNS postLoginTarget (the form leaves with a full page load)
    assert(/return \{ code: "signed-in", to: await postLoginTarget\(supabase, target\) \};/.test(read('app/(site)/auth/actions.ts')), 'email login');
    assert(/return \{ code: "signed-in", to: await postLoginTarget\(supabase, target\) \};/.test(read('app/(site)/auth/google-actions.ts')), 'Google sign-in');
    const c = read('app/(site)/auth/confirm/route.ts');
    assert(/if \(type === "signup" \|\| type === "email"\) \{\s+const path = await postLoginTarget\(supabase, `\$\{target\.pathname\}\$\{target\.search\}`\);/.test(c), 'confirm route');
    const cb = read('app/(site)/auth/callback/route.ts');
    assert(/const path = await postLoginTarget\(supabase, `\$\{target\.pathname\}\$\{target\.search\}`\);\s+return NextResponse\.redirect\(new URL\(path, origin\)\);/.test(cb) && !/syncAgeConfirmationOnSignIn/.test(cb), 'OAuth callback (age sync now inside postLoginTarget)');
    assert(/syncAgeConfirmationOnSignIn\(supabase\)/.test(read('lib/onboarding/server.ts')), 'postLoginTarget keeps the AGE-18 sync');
  });

  await test('OB-11 design: v3 tokens, 48 px, 12 / 16 px radii, no animation, Veer one component, no role reads, one primary', () => {
    const w = src['app/(site)/onboarding/onboarding-wizard.tsx'] ?? read('app/(site)/onboarding/onboarding-wizard.tsx');
    const ui = noComments(UI_FILES.map((f) => src[f] ?? read(f)).join('\n'));
    assert(!/animate-|transition|duration-|motion|keyframes/.test(ui), 'no animation in Phase A');
    assert(/bg-cl-blue\b/.test(w) && /text-cl-blue-text/.test(w) && !/#475bff|#3a4beb/i.test(ui), 'v3 tokens, no raw hex');
    // phone (390 px, fixture capture 19 Dec): without a column template the implicit grid column grew to the chip row's width
    assert(/className="grid grid-cols-\[minmax\(0,1fr\)\] gap-7 lg:grid-cols-/.test(w), 'exam screen grid: minmax(0,1fr) column on phones (the chip row scrolls inside the card)');
    assert(/const btnPrimary = "[^"]*min-h-12[^"]*rounded-xl/.test(w) && /rounded-2xl/.test(w), '12 px buttons, 16 px cards, 48 px');
    // every <button> / <Link> opening tag (JSX-aware: a ">" inside {…} does not end it) carries a ≥ 40 px target class
    // (48 px for the main controls; the 40 px ones are the compact in-row actions) or a 48 px shared class
    const tags = [];
    for (const m of ui.matchAll(/<(button|Link)\b/g)) {
      let depth = 0;
      let i = m.index;
      for (; i < ui.length; i++) {
        const ch = ui[i];
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
        else if (ch === '>' && depth === 0) break;
      }
      tags.push(ui.slice(m.index, i + 1));
    }
    assert(/const btnLink = "[^"]*min-h-12/.test(w), 'link buttons 48 px');
    const buttons = tags.filter((b) => !/min-h-1[02]|size-1[02]|btnPrimary|btnLink/.test(b));
    assert(tags.length >= 12, `only ${tags.length} buttons / links found`);
    assert(buttons.length === 0, `small targets: ${buttons.map((b) => b.slice(0, 80)).join(' | ')}`);
    const roles = CODE_FILES.filter((f) => /app_metadata|user_metadata|\.role\b/.test(src[f] ?? read(f)));
    assert(roles.length === 0, `role / metadata reads in ${roles.join(', ')}`);
    assert(/data-veer="placeholder"/.test(read('components/onboarding/veer.tsx')) && /<Veer /.test(read('components/onboarding/start-view.tsx')) && !/<svg/.test(read('components/onboarding/start-view.tsx')), 'Veer lives in one component');
    for (const scr of ['screen === "notSure"', 'screen === "medium"']) {
      const block = w.slice(w.indexOf(`{${scr} && (`), w.indexOf('</section>', w.indexOf(`{${scr} && (`)));
      assert((block.match(/className=\{cn\(btnPrimary/g) || []).length === 1, `one primary on ${scr}`);
    }
    assert((w.match(/className=\{cn\(btnPrimary/g) || []).length === 3, 'one primary per screen (exam: shared actions block)');
  });

  await test('OB-12 dashboard: "Pick your exam" while there is no main exam (not dismissible); next-step reads the new state', () => {
    const d = read('app/(site)/dashboard/page.tsx');
    assert(/const showPickExam = onboarding !== null && onboarding\.status !== null && \(!onboarding\.status\.completed \|\| mainExamSlug\(onboarding\) === null\);/.test(d) && /\{showPickExam && <PickExamCard \/>\}/.test(d), 'card condition');
    const card = noComments(src['components/onboarding/pick-exam-card.tsx'] ?? read('components/onboarding/pick-exam-card.tsx'));
    assert(!/localStorage|dismiss|"use client"/.test(card) && /href="\/onboarding"/.test(card) && /href="\/exams"/.test(card), 'not dismissible; Choose exam + Explore exams');
    assert(!fs.existsSync(path.join(ROOT, 'components/onboarding/onboarding-card.tsx')), 'the old dismissible card is gone');
  });
}

(async () => {
  if (!SELF) {
    console.log('ONBOARD-1 Phase A (#119 / #120, mockup #127)');
    await suite({});
    console.log(`\nONBOARD-1 offline: ${passed}/${passed + failed} passed`);
    process.exit(failed ? 1 : 0);
  }
  // negative controls: each must make its test FAIL
  const W = 'app/(site)/onboarding/onboarding-wizard.tsx';
  const abs = (rel) => path.join(ROOT, rel);
  const controls = [
    ['Hinglish accepted', () => OVERRIDES.set(abs('lib/onboarding/schema.ts'), read('lib/onboarding/schema.ts').replace('export const LANGUAGES = ["en", "hi"] as const;', 'export const LANGUAGES = ["en", "hi", "hinglish"] as const;')), {}, /^OB-01/],
    ['a 4th pick allowed', () => OVERRIDES.set(abs('lib/onboarding/schema.ts'), read('lib/onboarding/schema.ts').replace('export const MAX_EXAMS = 3;', 'export const MAX_EXAMS = 4;')), {}, /^OB-02/],
    ['the prompted cookie back', () => OVERRIDES.set(abs('lib/onboarding/schema.ts'), read('lib/onboarding/schema.ts').replace('if (!enabled || !status || status.completed) return target;', 'if (!enabled || !status || status.completed || target.length > 0) return target;')), {}, /^OB-04/],
    ['a SECDEF reporter', () => {}, { [MIG]: read(MIG).replace(/(CREATE FUNCTION public\.fn_username_report\([^)]*\)\s+RETURNS jsonb\s+LANGUAGE plpgsql\s+(?:VOLATILE\s+)?)SECURITY INVOKER/, '$1SECURITY DEFINER') }, /^OB-06/],
    ['a TS list that drops a word', () => OVERRIDES.set(abs('lib/profile/username.ts'), read('lib/profile/username.ts').replace('"veer",', '')), {}, /^OB-07/],
    ['an animated card', () => {}, { 'components/onboarding/pick-exam-card.tsx': read('components/onboarding/pick-exam-card.tsx').replace('rounded-2xl border-[1.5px]', 'animate-pulse rounded-2xl border-[1.5px]') }, /^OB-11/],
    ['the phone grid without its column template', () => {}, { [W]: read(W).replace('grid grid-cols-[minmax(0,1fr)] gap-7', 'grid gap-7') }, /^OB-11/],
    ['a skip button', () => {}, { [W]: read(W).replace('{C.notSure.decideLater}', '{C.notSure.decideLater} Skip for now') }, /^OB-09/],
    ['a dismissible pick card', () => {}, { 'components/onboarding/pick-exam-card.tsx': '"use client";\n' + read('components/onboarding/pick-exam-card.tsx') }, /^OB-12/],
  ];
  let miss = 0;
  for (const [name, setup, src, want] of controls) {
    OVERRIDES.clear();
    setup();
    results.length = 0;
    await suite(src);
    const caught = results.some((r) => !r.ok && want.test(r.name));
    if (!caught) miss++;
    console.log(`${caught ? 'OK  ' : 'MISS'} negative control: ${name}`);
  }
  OVERRIDES.clear();
  console.log(miss ? 'ONBOARD-1 self-test: FAILED' : `ONBOARD-1 self-test: all ${controls.length} negative controls caught`);
  process.exit(miss ? 1 : 0);
})();
