#!/usr/bin/env node
/**
 * UI1-TODAY gate (UI-1 TODAY, owner D1–D9 + the avatar drawer scope, 1 Jan 2027) — offline, no network, no DB.
 * Renders the REAL Today page (app/(site)/dashboard/page.tsx) and the REAL student shell with react-dom/server; the
 * session, the plan read and the streak read are stubbed per case.
 *   T-1  hidden unless there is data: no coins, level, week strip, mascot, batches, recent activity, hero or quick-action
 *        tiles; no "free" wording and no amber on Today; one h1 "Today"
 *   T-2  one primary action: exactly one Space Blue Start (the first open item) while any item is open, none when all done
 *   T-3  honest parts: a failed plan read → a SectionError for the plan only (the rest renders); no exam → "No plan yet"
 *        (not when the Pick-your-exam card shows); a new student → "No weak topics yet" with WHEN; "Change" only with 2+
 *        exams; the streak chip only for a live streak of 1+
 *   T-4  the big number: days to the exam (official / own basis), else an honest dash + the Settings link
 *   T-5  liveStreak: counts only when the last qualifying day is today (on) or yesterday (off); anything else → 0
 *   T-6  pickWeakTopics: top 3 by open mistakes, visible names and servable topics only
 *   T-7  the Full mock item is gated on >= 1 published mock (lib/exams/availability.ts, fails closed, failure not cached)
 *   T-8  drawer facts are honest: drawerFactsView gives a string only for a real, positive fact (0 / null / unknown /
 *        paywall not known off → hidden)
 *   T-9  drawer facts are lazy: the shell renders every fact spot hidden and reads nothing; the enhancer loads the facts
 *        module only with import() when the drawer opens; only the facts route imports the server loader
 *   T-10 the facts route: force-dynamic, "private, no-store" on every answer, 401 without a session, 503 on a session error
 *   T-11 the lazy filler: a failed fetch keeps every spot hidden; facts fill and show their spots; a missing fact hides
 *   T-12 the drawer layout: the name row is the Profile link (chevron, no Profile row), groups Study (Current Affairs,
 *        Mistake Vault) and Account (Settings, Help & support), the plan line, Sign out last; the current row under
 *        aria-current; rows 50 px, Lucide 20 px, Sign out red
 *   T-13 styles: Today's styles in its CSS module (cl tokens only, no raw colour, no amber, no Tailwind classes in
 *        today-view.tsx); Lucide icons only
 *   T-14 wiring: CI offline list (+ --self-test not needed: T-15 runs in the gate)
 *   T-15 negative controls: each broken variant must fail its check
 * Run: node scripts/test_ui1_today.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { ROOT, read, loadTs, render, h, assert, mut, walk } = require('./lib/ui0-harness.cjs');

const PAGE_REL = 'app/(site)/dashboard/page.tsx';
const VIEW_REL = 'components/today/today-view.tsx';
const CSSM_REL = 'components/today/today.module.css';
const STREAK_REL = 'lib/streak/live.ts';
const PLAN_REL = 'lib/study-plan/plan.ts';
const SERVER_REL = 'lib/study-plan/server.ts';
const AVAIL_REL = 'lib/exams/availability.ts';
const FACTS_REL = 'lib/drawer/facts.ts';
const FACTS_SERVER_REL = 'lib/drawer/facts.server.ts';
const ROUTE_REL = 'app/api/student/drawer-facts/route.ts';
const FILL_REL = 'components/nav/drawer-facts.ts';
const SS_REL = 'components/nav/student-shell.tsx';
const SN_REL = 'lib/nav/student-nav.ts';
const EN_REL = 'components/nav/student-nav-enhancer.tsx';
const NAVCSS_REL = 'app/nav-student.css';
const SRC = Object.fromEntries(
  Object.entries({ page: PAGE_REL, view: VIEW_REL, cssm: CSSM_REL, streak: STREAK_REL, plan: PLAN_REL, server: SERVER_REL, avail: AVAIL_REL, facts: FACTS_REL, route: ROUTE_REL, fill: FILL_REL, ss: SS_REL, sn: SN_REL, en: EN_REL, navcss: NAVCSS_REL }).map(([k, rel]) => [k, read(rel)]),
);
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const L = loadTs('content/nav/labels.ts');

// ------------------------------------------------------------------ fixtures
const item = (kind, done, extra = {}) => ({ kind, title: `Title ${kind}`, reason: `Reason ${kind}`, minutes: 10, href: `/go/${kind}`, done, ...extra });
function plan(o = {}) {
  const items = o.items ?? [item('revise', false), item('practice', false), item('lesson', false), item('quiz', false)];
  const doneCount = items.filter((i) => i.done).length;
  return {
    today: '2027-01-01',
    mode: o.mode ?? 'normal',
    note: o.note ?? null,
    summary: 'x',
    items,
    doneCount,
    allDone: items.length > 0 && doneCount === items.length,
    totalMinutes: 40,
    minutesLeft: 40,
    dailyMinutes: 60,
    dailyMinutesSet: o.dailyMinutesSet ?? true,
    daysToExam: 'days' in o ? o.days : 64,
    examTitle: 'SSC CGL',
    examSlug: 'ssc-cgl',
  };
}
const WEAK = [
  { id: 't1', name: 'Percentage', openMistakes: 5, href: '/practice/session?topic=t1&exam=ssc-cgl&n=10', learned: 'done' },
  { id: 't2', name: 'Ratio', openMistakes: 1, href: '/practice/session?topic=t2&exam=ssc-cgl&n=10', learned: null },
];
const planResult = (o = {}) => ({ kind: 'plan', plan: plan(o), examDate: o.examDate ?? { kind: 'official', text: '5 Mar 2027', tentative: true }, weakTopics: o.weak ?? WEAK, examCount: o.examCount ?? 1 });

/** render the real Today page with stubbed reads; o = { plan, streak, pick, view } */
async function renderToday(o = {}, over = {}) {
  const stubs = {
    'next/navigation': { redirect: (to) => { throw new Error(`redirect ${to}`); } },
    '@/lib/auth/session': { getServerSession: async () => ({ state: 'ok', user: { id: 'u1' } }) },
    '@/components/auth/session-unavailable': { SessionUnavailable: () => h('p', null, 'unavailable') },
    '@/lib/supabase/server': { createServerSupabaseClient: async () => ({}) },
    '@/lib/onboarding/flag': { isOnboardingEnabled: () => o.pick !== undefined },
    '@/lib/onboarding/server': { getOnboardingState: async () => (o.pick ? { status: { completed: false }, examSlugs: [] } : { status: { completed: true }, examSlugs: ['ssc-cgl'], mainExamSlug: 'ssc-cgl' }) },
    '@/lib/onboarding/schema': { mainExamSlug: (s) => (s.status.completed ? 'ssc-cgl' : null) },
    '@/components/onboarding/pick-exam-card': { PickExamCard: () => h('div', { 'data-pick-exam': '' }, 'Pick your exam') },
    '@/config/payments': { isProEnabled: () => false },
    '@/lib/payments/pro-server': { getProEndingSoon: async () => null },
    '@/components/payments/pro-ending-banner': { ProEndingBanner: () => null },
    '@/lib/study-plan/server': { loadTodayPlan: async () => o.plan ?? planResult() },
    '@/lib/streak/live': { loadLiveStreak: async () => ('streak' in o ? o.streak : { days: 6, doneToday: true }) },
    '@/components/current-affairs/ca-today-card': { CaTodayCard: () => h('section', { 'data-ca-stub': '' }, 'CA') },
  };
  const P = loadTs(PAGE_REL, over.page, stubs, over.view ? { [VIEW_REL]: over.view } : {});
  const el = await P.default({ searchParams: Promise.resolve({}) });
  return render(el);
}
const count = (html, re) => (html.match(re) || []).length;

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ------------------------------------------------------------------ T-1
const FORBIDDEN = /coin|wallet|level-ring|data-week|Veer|Institutional|batches|Recent Activity|hero-gradient|quick-action|QuickAction|Welcome back/i;
const FORBIDDEN_CASED = /\bLevel \d|Day Streak|XP\b/;
async function checkHidden(over = {}) {
  const html = await renderToday({}, over);
  assert(count(html, /<h1\b/g) === 1 && /<h1[^>]*>Today<\/h1>/.test(html), 'Today: exactly one h1 "Today"');
  const m = html.match(FORBIDDEN);
  const m2 = html.match(FORBIDDEN_CASED);
  assert(!m && !m2, `Today draws "${(m || m2 || [])[0]}" (hidden unless there is data / removed by D7)`);
  const text = html.replace(/<[^>]+>/g, ' ');
  assert(!/\bfree\b/i.test(text), 'Today says "free" (one source of "free": not on Today)');
  assert(!/amber|bg-warning|text-warning/i.test(html), 'amber on Today (D9: SectionError only, no amber)');
  return 'no coins / level / week / mascot / batches / activity / hero / tiles; no "free", no amber';
}
test('T-1 hidden unless data: nothing removed by D7 comes back, no "free", no amber, one h1', () => checkHidden());

// ------------------------------------------------------------------ T-2
const primaries = (html) => count(html, /data-student-button="primary"/g);
async function checkOnePrimary(over = {}) {
  const normal = await renderToday({}, over);
  assert(primaries(normal) === 1, `normal plan: ${primaries(normal)} primary buttons (want 1)`);
  const starts = [...normal.matchAll(/data-start="(primary|secondary)"/g)].map((m) => m[1]);
  assert(starts.join(',') === 'primary,secondary,secondary,secondary', `Start order: ${starts}`);
  const firstDone = await renderToday({ plan: planResult({ items: [item('revise', true), item('practice', false), item('lesson', false)] }) }, over);
  const rows = [...firstDone.matchAll(/data-plan-item="([a-z-]+)" data-done="(true|false)"[\s\S]*?(?=<li|<\/ol>)/g)];
  const prim = rows.filter((r) => /data-start="primary"/.test(r[0])).map((r) => r[1]);
  assert(prim.join() === 'practice' && primaries(firstDone) === 1, `first item done: primary on ${prim.join() || 'none'} (want practice)`);
  const allDone = await renderToday({ plan: planResult({ items: [item('revise', true), item('practice', true)] }) }, over);
  assert(primaries(allDone) === 0 && /data-plan-all-done=""/.test(allDone), `all done: ${primaries(allDone)} primary, all-done note ${/data-plan-all-done/.test(allDone)}`);
  return 'normal 1 · first done → next open · all done 0';
}
test('T-2 one primary action: the first open item\'s Start, none when all done', () => checkOnePrimary());

// ------------------------------------------------------------------ T-3
async function checkHonest(over = {}) {
  const err = await renderToday({ plan: { kind: 'error' } }, over);
  assert(count(err, /data-section-error=""/g) === 1 && /data-today-plan="error"/.test(err), 'plan read error → one SectionError');
  assert(/data-ca-stub=""/.test(err) && !/data-plan-item=/.test(err) && !/data-today-weak/.test(err), 'plan error: CA still renders, no guessed plan / weak topics');
  assert(/href="\/dashboard"/.test(err), 'plan error: Retry');
  const noExam = await renderToday({ plan: { kind: 'no-exam' }, streak: null }, over);
  assert(/No plan yet/.test(noExam) && /data-empty-state=""/.test(noExam), 'no exam → "No plan yet" EmptyState');
  const pick = await renderToday({ plan: { kind: 'no-exam' }, streak: null, pick: true }, over);
  assert(/data-pick-exam=""/.test(pick) && !/No plan yet/.test(pick), 'Pick-your-exam card shown → no second empty state');
  const fresh = await renderToday({ plan: planResult({ mode: 'new', weak: [] }), streak: { days: 0, doneToday: false } }, over);
  assert(/No weak topics yet/.test(fresh) && /after your diagnostic or first mock/.test(fresh), 'new student → "No weak topics yet" + WHEN');
  assert(!/data-today-streak/.test(fresh), 'a 0-day streak draws a chip');
  assert(!/data-today-streak/.test(await renderToday({ streak: null }, over)), 'an unknown streak draws a chip');
  const six = await renderToday({}, over);
  assert(/data-today-streak="6"[^>]*>[\s\S]*?6<span[^>]*>-day streak\. Submit a mock each day to keep your streak\.<\/span>/.test(six), 'live streak 6 → chip (with what counts)');
  assert(!/data-today-change-exam/.test(six), '"Change" with one exam');
  assert(/data-today-change-exam=""/.test(await renderToday({ plan: planResult({ examCount: 2 }) }, over)), 'no "Change" with 2 exams');
  assert(/data-today-weak="2"/.test(six) && /2 open mistakes|5 open mistakes/.test(six) && /1 open mistake</.test(six), 'weak topics rows');
  assert(!/accuracy|%<\/|\d+%/.test(six.replace(/style="[^"]*"/g, '')), 'a percentage / accuracy figure on Today (D5: none)');
  return 'error · no exam · pick card · new student · streak 0 / unknown / 6 · Change 1 / 2 exams';
}
test('T-3 honest parts: SectionError, EmptyStates with WHEN, streak only when live, Change only with 2+ exams', () => checkHonest());

// ------------------------------------------------------------------ T-4
async function checkBig(over = {}) {
  const a = await renderToday({}, over);
  assert(/data-today-big="64"/.test(a) && /64<small>days to exam<\/small>/.test(a) && /Official date \(not final\)/.test(a), 'official tentative date → 64 days + "(not final)"');
  const own = await renderToday({ plan: planResult({ examDate: { kind: 'own', text: 'x', value: '2027-03-05' }, days: 1 }) }, over);
  assert(/1<small>day to exam<\/small>/.test(own) && /Your own date/.test(own), 'own date, 1 day');
  const none = await renderToday({ plan: planResult({ examDate: { kind: 'none' }, days: null }) }, over);
  assert(/data-today-big="none"/.test(none) && /—<small>exam date not announced<\/small>/.test(none) && /href="\/settings\/study-plan"/.test(none), 'no date → dash + Settings link');
  assert(!/\d+<small>days? to exam/.test(none), 'no date but a number drawn');
  return 'official · own · none';
}
test('T-4 the big number: days to exam, else an honest dash', () => checkBig());

// ------------------------------------------------------------------ T-5
function checkStreak(src = SRC.streak) {
  const S = loadTs(STREAK_REL, src, { '@/lib/memory-lock/scheduler': loadTs('lib/memory-lock/scheduler.ts') });
  const t = '2027-01-01';
  const eq = (row, want, why) => {
    const got = S.liveStreak(row, t);
    assert(got.days === want.days && got.doneToday === want.doneToday, `${why}: ${JSON.stringify(got)}`);
  };
  eq({ current_streak: 6, last_qualifying_date: '2027-01-01' }, { days: 6, doneToday: true }, 'today');
  eq({ current_streak: 6, last_qualifying_date: '2026-12-31' }, { days: 6, doneToday: false }, 'yesterday (across the year)');
  eq({ current_streak: 12, last_qualifying_date: '2026-12-30' }, { days: 0, doneToday: false }, 'two days ago = broken');
  eq({ current_streak: 0, last_qualifying_date: '2027-01-01' }, { days: 0, doneToday: false }, 'zero');
  eq({ current_streak: 'x', last_qualifying_date: '2027-01-01' }, { days: 0, doneToday: false }, 'not a number');
  eq({ current_streak: 3, last_qualifying_date: null }, { days: 0, doneToday: false }, 'no date');
  eq(null, { days: 0, doneToday: false }, 'no row');
  const loader = code(src);
  assert(/if \(error\) return null;/.test(loader) && /catch \{\s*return null;/.test(loader), 'a failed read must give null (hidden), never 0 or a guess');
  return '7 rows';
}
test('T-5 liveStreak: today / yesterday only, a failed read → null', () => checkStreak());

// ------------------------------------------------------------------ T-6
function checkWeak(src = SRC.plan) {
  const P = loadTs(PLAN_REL, src);
  const open = new Map([['a', 3], ['b', 9], ['c', 3], ['d', 7], ['hidden', 20], ['nomq', 15], ['zero', 0], ['e', 1]]);
  const names = new Map([['a', 'Alpha'], ['b', 'Beta'], ['c', 'Gamma'], ['d', 'Delta'], ['nomq', 'No questions'], ['zero', 'Zero'], ['e', 'Eps']]);
  const servable = new Map([['a', 5], ['b', 5], ['c', 5], ['d', 5], ['hidden', 5], ['nomq', 0], ['zero', 5], ['e', 5]]);
  const got = P.pickWeakTopics(open, names, servable, 3).map((t) => `${t.id}:${t.openMistakes}`).join(',');
  assert(got === 'b:9,d:7,a:3', `top 3 = ${got} (want b:9,d:7,a:3)`);
  assert(P.pickWeakTopics(open, names, servable).length === 3, 'default max 3');
  assert(P.pickWeakTopics(new Map(), names, servable).length === 0, 'no mistakes → none');
  const srv = code(SRC.server);
  assert(/pickWeakTopics\(candCounts, visibleNames, servable, WEAK_TOPICS_SHOWN\)/.test(srv) && /const WEAK_TOPICS_SHOWN = 3;/.test(srv), 'server: top 3 via pickWeakTopics');
  return got;
}
test('T-6 pickWeakTopics: top 3, visible + servable only', () => checkWeak());

// ------------------------------------------------------------------ T-7
function checkAvailability(src = SRC.avail, server = SRC.server) {
  const srv = code(server);
  assert(/fullMock: patternMinutes\.length && examHasPublishedMock\(availability, exam\.id\) \? \{/.test(srv), 'the Full mock item is not gated on a published mock');
  assert(/loadExamAvailability\(\)/.test(srv), 'the plan does not read availability');
  const A = loadTs(AVAIL_REL, src, { 'server-only': {}, 'next/cache': { unstable_cache: (fn) => fn }, '@/lib/supabase/server': { createPublicServerSupabaseClient: () => ({}) } });
  const off = { ok: false };
  assert(A.examHasPublishedMock(off, 'e1') === false && A.publishedMockCount(off, 'e1') === 0 && A.isExamLive(off, 'ssc-cgl') === false, 'a failed read must answer "no"');
  const on = { ok: true, liveExamIds: ['e1'], liveExamSlugs: ['ssc-cgl'], publishedMocks: { e1: 2, e2: 0 }, currentAffairsLive: true };
  assert(A.examHasPublishedMock(on, 'e1') === true && A.examHasPublishedMock(on, 'e2') === false && A.examHasPublishedMock(on, 'e3') === false, 'published mock counts');
  assert(A.isExamLive(on, 'ssc-cgl') && !A.isExamLive(on, 'ssc-chsl'), 'live exams');
  const c = code(src);
  assert(/tags: \["categories"\], revalidate: 300/.test(c) && /throw new Error\("availability read failed"\)/.test(c), 'cache: tag categories, 5 min, a failure is thrown (not cached)');
  return 'gated; fails closed; failure not cached';
}
test('T-7 the Full mock item needs a published mock (one source: lib/exams/availability.ts)', () => checkAvailability());

// ------------------------------------------------------------------ T-8
function checkFactsView(src = SRC.facts) {
  const F = loadTs(FACTS_REL, src);
  const none = F.drawerFactsView({ examTitle: null, streak: null, memoryLock: null, caPublishedToday: null, paywall: 'unknown' });
  assert(Object.values(none).every((v) => v === null), `all unknown → ${JSON.stringify(none)}`);
  const zero = F.drawerFactsView({ examTitle: '  ', streak: { days: 0, doneToday: false }, memoryLock: { due: 0, locked: 0 }, caPublishedToday: false, paywall: 'on' });
  assert(Object.values(zero).every((v) => v === null), `zeros / false / paywall on → ${JSON.stringify(zero)}`);
  const real = F.drawerFactsView({ examTitle: 'SSC CGL', streak: { days: 6, doneToday: true }, memoryLock: { due: 6, locked: 12 }, caPublishedToday: true, paywall: 'off' });
  assert(JSON.stringify(real) === JSON.stringify({ exam: 'SSC CGL', streak: { text: '6-day streak', on: true }, locked: '12 locked', due: '6 due', caToday: 'Today', plan: 'Free during early access' }), `real facts → ${JSON.stringify(real)}`);
  const odd = F.drawerFactsView({ examTitle: 'X', streak: { days: 2.5, doneToday: false }, memoryLock: { due: -1, locked: NaN }, caPublishedToday: null, paywall: 'unknown' });
  assert(odd.streak === null && odd.due === null && odd.locked === null && odd.caToday === null && odd.plan === null, `odd numbers → ${JSON.stringify(odd)}`);
  assert(Object.values(F.NO_FACTS).every((v) => v === null), 'NO_FACTS has a value');
  return 'unknown / zero / real / odd';
}
test('T-8 drawer facts honest: a string only for a real, positive fact', () => checkFactsView());

// ------------------------------------------------------------------ T-9
function renderShell(pathname, o = {}) {
  const SN = loadTs(SN_REL, o.sn ?? SRC.sn);
  const stubs = { '@/app/(site)/auth/actions': { logoutAction: async () => {} }, './student-nav-enhancer': { StudentNavEnhancer: () => null }, '@/lib/nav/student-nav': SN };
  const SS = loadTs(SS_REL, o.ss ?? SRC.ss, stubs);
  const props = { t: L.NAV_EN, account: { name: 'Asha Verma', isStaff: false, profile: true, settings: true }, flags: { practice: true, payments: false }, paywall: Promise.resolve(false), pathname, footer: h('footer', null, 'f'), children: h('h1', null, 'Page') };
  return render(h(SS.StudentShell, props));
}
function checkLazy(o = {}) {
  const html = renderShell('/dashboard', o);
  const spots = [...html.matchAll(/<[a-z]+ [^>]*data-fact="([a-zA-Z]+)"[^>]*>/g)];
  const keys = [...new Set(spots.map((m) => m[1]))].sort().join(',');
  assert(keys === 'caToday,due,exam,locked,plan,streak', `fact spots = ${keys}`);
  const shown = spots.filter((m) => !/\bhidden=""/.test(m[0])).map((m) => m[1]);
  assert(!shown.length, `fact spots shown before the facts load: ${shown.join(',')}`);
  assert(/<p class="cl-ss__chips" data-fact-chips="" hidden="">/.test(html), 'the chip row is not hidden by default');
  const ss = code(o.ss ?? SRC.ss);
  const en = code(o.en ?? SRC.en);
  assert(!/drawer-facts|lib\/drawer|fetch\(|supabase|loadDrawerFacts|loadLiveStreak/i.test(ss), 'the shell reads or imports the facts');
  assert(!/^import [^;]*drawer-facts/m.test(en) && !/fetch\(/.test(en), 'the enhancer imports the facts statically or fetches');
  const lazy = en.match(/if \(d\.open\) \{[\s\S]*?import\("\.\/drawer-facts"\)\.then\(\(m\) => m\.fillFacts\(panel\), \(\) => \{\}\);[\s\S]*?\}/);
  assert(lazy && (en.match(/import\("\.\/drawer-facts"\)/g) || []).length === 1, 'the facts module must load with import() only when the drawer opens');
  const users = ['app', 'components', 'lib', 'services'].flatMap((d) => walk(d, /\.(ts|tsx)$/)).filter((f) => /drawer\/facts\.server/.test(read(f)));
  assert(users.join() === ROUTE_REL, `the server loader is imported by: ${users.join(', ')} (want the route only)`);
  const fillUsers = ['app', 'components', 'lib'].flatMap((d) => walk(d, /\.(ts|tsx)$/)).filter((f) => f !== FILL_REL && /["']\.\/drawer-facts["']|components\/nav\/drawer-facts["']/.test(code(read(f))));
  assert(fillUsers.join() === EN_REL, `the lazy module is imported by: ${fillUsers.join(', ')}`);
  return `${spots.length} spots hidden; import() on open; loader only in the route`;
}
test('T-9 drawer facts lazy: hidden spots, no read in the shell, import() on open only', () => checkLazy());

// ------------------------------------------------------------------ T-10
function checkRoute(src = SRC.route) {
  const c = code(src);
  assert(/export const dynamic = "force-dynamic";/.test(c), 'route not force-dynamic');
  assert(/const HEADERS = \{ "Cache-Control": "private, no-store" \};/.test(c), 'route cache header');
  const answers = c.match(/NextResponse\.json\([^;]*\)/g) || [];
  assert(answers.length >= 4 && answers.every((a) => /headers: HEADERS/.test(a)), `every answer private, no-store (${answers.length})`);
  assert(/session\.state === "none"\) return NextResponse\.json\(NO_FACTS, \{ status: 401/.test(c) && /session\.state === "error"\) return NextResponse\.json\(NO_FACTS, \{ status: 503/.test(c), 'no session → 401, session error → 503 (no facts)');
  assert(/export async function GET\(/.test(c) && !/export async function (POST|PUT|PATCH|DELETE)/.test(c), 'GET only');
  assert(!/\.insert\(|\.update\(|\.upsert\(|\.delete\(|\.rpc\(/.test(code(read(FACTS_SERVER_REL))), 'the facts loader writes or calls an rpc');
  assert(/createServerSupabaseClient\(\)/.test(c) && !/service|admin/i.test(c.replace(/SessionUnavailable/g, '')), 'the facts use the caller\'s own session (RLS)');
  return `${answers.length} answers, all private`;
}
test('T-10 the facts route: force-dynamic, private no-store, 401 / 503, GET only, own session', () => checkRoute());

// ------------------------------------------------------------------ T-11
class FakeEl {
  constructor(attrs = {}, kids = []) {
    this.attrs = { ...attrs };
    this.kids = kids;
    this.textContent = '';
    this.hidden = 'hidden' in attrs;
  }
  matches(sel) {
    const m = sel.match(/^\[([a-z-]+)(?:="([^"]*)")?\]$/);
    return !!m && m[1] in this.attrs && (m[2] === undefined || this.attrs[m[1]] === m[2]);
  }
  all() {
    return this.kids.flatMap((k) => [k, ...k.all()]);
  }
  querySelectorAll(sel) {
    return this.all().filter((e) => e.matches(sel));
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] ?? null;
  }
  toggleAttribute(n, on) {
    if (on) this.attrs[n] = '';
    else delete this.attrs[n];
  }
}
function panel() {
  const mk = (k, slot) => new FakeEl({ 'data-fact': k, hidden: '' }, slot ? [new FakeEl({ 'data-fact-text': '' })] : []);
  const els = { exam: mk('exam'), streak: mk('streak', true), locked: mk('locked', true), due: mk('due'), caToday: mk('caToday'), plan: mk('plan') };
  const chips = new FakeEl({ 'data-fact-chips': '', hidden: '' }, [els.streak, els.locked]);
  return { root: new FakeEl({}, [els.exam, chips, els.due, els.caToday, els.plan]), els, chips };
}
async function fill(src, answer) {
  global.fetch = async () => answer;
  const M = loadTs(FILL_REL, src);
  const p = panel();
  await M.fillFacts(p.root);
  return p;
}
async function checkFill(src = SRC.fill) {
  const failed = await fill(src, Promise.reject(new Error('offline')));
  assert(Object.values(failed.els).every((e) => e.hidden) && failed.chips.hidden, 'a failed fetch shows a fact');
  const bad = await fill(src, { ok: false, json: async () => ({ exam: 'X' }) });
  assert(Object.values(bad.els).every((e) => e.hidden), 'a non-OK answer shows a fact');
  const facts = { exam: 'SSC CGL', streak: { text: '6-day streak', on: true }, locked: null, due: '6 due', caToday: null, plan: 'Free during early access' };
  const ok = await fill(src, { ok: true, json: async () => facts });
  const e = ok.els;
  assert(!e.exam.hidden && e.exam.textContent === 'SSC CGL', 'exam not filled');
  assert(!e.streak.hidden && e.streak.kids[0].textContent === '6-day streak' && 'data-on' in e.streak.attrs, 'streak not filled into its slot / not on');
  assert(e.locked.hidden && e.caToday.hidden, 'a null fact shown');
  assert(!e.due.hidden && e.due.textContent === '6 due' && !e.plan.hidden, 'due / plan not shown');
  assert(!ok.chips.hidden, 'chip row hidden with a streak');
  // a fact that goes away hides its spot again (the same panel, a later open)
  global.fetch = async () => ({ ok: true, json: async () => ({ ...facts, streak: null, due: null }) });
  const M = loadTs(FILL_REL, src);
  await M.fillFacts(ok.root);
  assert(e.streak.hidden && e.due.hidden && ok.chips.hidden, 'a gone fact stays shown');
  delete global.fetch;
  return 'failed · non-OK · filled · gone';
}
test('T-11 the lazy filler: failure keeps every fact hidden; facts fill their spots; a gone fact hides', () => checkFill());

// ------------------------------------------------------------------ T-12
function checkDrawer(o = {}) {
  const html = renderShell('/dashboard', o);
  const menu = html.slice(html.indexOf('data-account-menu'), html.indexOf('</details>', html.indexOf('data-account-menu')));
  assert(menu.length > 100, 'no account menu');
  const who = (menu.match(/<a [^>]*data-account-item="who"[^>]*>[\s\S]*?<\/a>/) || [''])[0];
  assert(/href="\/profile"/.test(who) && /class="cl-ss__who cl-ss__who--link"/.test(who) && /cl-ss__chev/.test(who), 'the name row is not the Profile link with a chevron');
  assert(!/data-account-item="profile"/.test(menu), 'a separate Profile row');
  const order = [...menu.matchAll(/data-(?:student-key|account-item)="([a-zA-Z]+)"|id="cl-ss-(study|account)"|data-fact="plan"|data-sign-out=""/g)].map((m) => m[1] || m[2] || (/plan/.test(m[0]) ? 'PLAN' : 'OUT')).filter((k, i, a) => k !== a[i - 1]);
  const want = 'who,study,currentAffairs,mistakeVault,account,settings,help,PLAN,OUT';
  assert(order.join(',') === want, `drawer order = ${order.join(',')} (want ${want})`);
  assert(/>Study</.test(menu) && />Account</.test(menu) && />Help &amp; support</.test(menu), 'group titles / "Help & support"');
  assert(/data-student-key="mistakeVault"[\s\S]*?data-fact="due"/.test(menu) && /data-student-key="currentAffairs"[\s\S]*?data-fact="caToday"/.test(menu), 'the due / Today spots are not on their rows');
  const rowIcons = [...menu.matchAll(/class="cl-ss__mi"[^>]*>(<svg[^>]*>)/g)].map((m) => m[1]);
  assert(rowIcons.length >= 4 && rowIcons.every((s) => /width="20" height="20"/.test(s)), `row icons not 20 px: ${rowIcons.length}`);
  const row = (page, attr) => (page.match(new RegExp(`<a [^>]*class="cl-ss__mi"[^>]*${attr}[^>]*>`)) || page.match(new RegExp(`<a [^>]*${attr}[^>]*class="cl-ss__mi"[^>]*>`)) || [''])[0];
  const vault = renderShell('/mistakes', o);
  assert(/aria-current="page"/.test(row(vault, 'data-student-key="mistakeVault"')), 'Mistake Vault row not current on /mistakes');
  assert(!/aria-current="page"/.test(row(vault, 'data-student-key="currentAffairs"')), 'Current Affairs current on /mistakes');
  const settings = renderShell('/settings/exams', o);
  assert(/aria-current="page"/.test(row(settings, 'data-account-item="settings"')), 'Settings row not current on /settings/exams');
  assert(!/aria-current="page"/.test(row(settings, 'data-account-item="help"')) && !/aria-current="page"/.test(row(html, 'data-account-item="settings"')), 'a row current on the wrong page');
  const css = o.css ?? SRC.navcss;
  const rule = (css.match(/\.cl-ss__mi,\n\.cl-ss__out \{[^}]*\}/) || [''])[0];
  assert(/min-height: 50px;/.test(rule), 'drawer rows not 50 px');
  assert(/\.cl-ss__out \{[^}]*color: var\(--color-cl-red-text\)/.test(css), 'Sign out not red');
  assert(/\.cl-ss__mi\[aria-current="page"\] \{[^}]*background: var\(--color-cl-blue-tint\)/.test(css), 'current row not light blue');
  return `${want}; current rows on /mistakes + /settings; 50 px, 20 px icons, red Sign out`;
}
test('T-12 the drawer: name row → Profile, Study + Account groups, plan line, Sign out last, current row, 50 px', () => checkDrawer());

// ------------------------------------------------------------------ T-13
function checkStyles(view = SRC.view, cssm = SRC.cssm) {
  const v = code(view);
  const classes = [...v.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)].map((m) => m[1] ?? m[2]);
  assert(!classes.some((c) => c && !/^\$\{s\.\w+\}(?: \$\{s\.\w+\})*$/.test(c.trim())), `Tailwind / literal classes in today-view.tsx: ${classes.filter(Boolean).join(' | ')}`);
  const icons = [...v.matchAll(/^import \{([^}]*)\} from "([^"]+)";/gm)].filter((m) => /icon|lucide/i.test(m[2]));
  assert(icons.every((m) => ['lucide-react', '@/components/icons/icon', '@/components/icons/solid-twins'].includes(m[2])), 'an icon from outside Lucide / the twins');
  const css = cssm.replace(/\/\*[\s\S]*?\*\//g, '');
  assert(!/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(css), 'a raw colour in today.module.css');
  assert(!/amber|warning/i.test(css), 'amber in today.module.css');
  const vars = [...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]);
  assert(vars.length && vars.every((x) => /^--(color-cl-|cl-|font-|ease-|radius-|space-)/.test(x)), `a non-cl token: ${vars.filter((x) => !/^--(color-cl-|cl-|font-|ease-|radius-|space-)/.test(x)).join(', ')}`);
  assert(/import s from "\.\/today\.module\.css";/.test(view), 'Today styles not in its CSS module');
  return `${classes.length} class uses, ${vars.length} token uses`;
}
test('T-13 styles: CSS module with cl tokens only, Lucide only', () => checkStyles());

// ------------------------------------------------------------------ T-14
test('T-14 wiring: CI offline list', () => {
  const list = read('.github/workflows/ci-gates.yml') + read('scripts/ci/ci-speed1-gate-pin.json');
  assert(/^ {10}q UI1-TODAY node scripts\/test_ui1_today\.cjs \|\| fail=1$/m.test(list) && /"UI1-TODAY"/.test(list), 'not in the CI offline list + CI-SPEED-1 pin');
  return 'listed';
});

// ------------------------------------------------------------------ T-15
async function expectFail(name, fn) {
  try {
    await fn();
  } catch (e) {
    if (/mutation anchor missing/.test(e.message)) return `${name} (${e.message})`;
    return null;
  }
  return name;
}
test('T-15 negative controls: each broken variant is caught', async () => {
  const V = SRC.view;
  const cases = [
    ['every Start primary', () => checkOnePrimary({ view: mut(V, 'primary={i === first}', 'primary={true}') })],
    ['the primary on item 1 even when done', () => checkOnePrimary({ view: mut(V, 'const first = plan.items.findIndex((it) => !it.done);', 'const first = 0;') })],
    ['a coin balance back on Today', () => checkHidden({ view: mut(V, '      {/* D2: only a live streak', '      <span data-coin-ui="">120 coins</span>\n      {/* D2: only a live streak') })],
    ['"free" on Today', () => checkHidden({ view: mut(V, ': "days to exam"}', ': "days to exam · mocks free"}') })],
    ['the streak chip for 0 days', () => checkHonest({ view: mut(V, '{days > 0 && (', '{days >= 0 && (') })],
    ['"Change" with one exam', () => checkHonest({ view: mut(V, '{examCount > 1 && (', '{examCount > 0 && (') })],
    ['the plan error drawn as an empty plan', () => checkHonest({ page: mut(SRC.page, '{todayPlan.kind === "error" && <PlanError />}', '{todayPlan.kind === "error" && null}') })],
    ['a guessed number when the date is unknown', () => checkBig({ view: mut(V, 'if (days === null) {', 'if (days === undefined) {') })],
    ['a broken streak still counted', () => checkStreak(mut(SRC.streak, 'return last === addDays(today, -1) ? { days: Math.floor(n), doneToday: false } : none;', 'return { days: Math.floor(n), doneToday: false };'))],
    ['a failed streak read shown as 0', () => checkStreak(mut(SRC.streak, 'if (error) return null;', 'if (error) return { days: 0, doneToday: false };'))],
    ['weak topics without the servable check', () => checkWeak(mut(SRC.plan, '  max = 3,\n): Array<{ id: string; name: string; openMistakes: number }> {\n  return [...openByTopic.entries()]\n    .filter(([id, n]) => n > 0 && visibleNames.has(id) && (servable.get(id) ?? 0) > 0)', '  max = 3,\n): Array<{ id: string; name: string; openMistakes: number }> {\n  return [...openByTopic.entries()]\n    .filter(([id, n]) => n > 0 && visibleNames.has(id))'))],
    ['a current row that is not the page', () => checkDrawer({ ss: mut(SRC.ss, 'current: !l.document && (here === l.href || here.startsWith(`${l.href}/`))', 'current: !l.document') })],
    ['"Level 3" back on Today', () => checkHidden({ view: mut(V, '      {/* D2: only a live streak', '      <span>Level 3</span>\n      {/* D2: only a live streak') })],
    ['the Full mock item ungated', () => checkAvailability(SRC.avail, mut(SRC.server, 'patternMinutes.length && examHasPublishedMock(availability, exam.id) ?', 'patternMinutes.length ?'))],
    ['a failed availability read answers yes', () => checkAvailability(mut(SRC.avail, 'export function examHasPublishedMock(a: ExamAvailability, examId: string): boolean {', 'export function examHasPublishedMock(a: ExamAvailability, examId: string): boolean {\n  if (!a.ok) return true;'))],
    ['a 0-due fact shown', () => checkFactsView(mut(SRC.facts, 'due: i.memoryLock && positive(i.memoryLock.due)', 'due: i.memoryLock && i.memoryLock.due >= 0'))],
    ['the plan line while the paywall is unknown', () => checkFactsView(mut(SRC.facts, 'plan: i.paywall === "off" ? EARLY_ACCESS_LINE : null', 'plan: i.paywall !== "on" ? EARLY_ACCESS_LINE : null'))],
    ['a fact spot shown before the facts load', () => checkLazy({ ss: mut(SRC.ss, '<span className="cl-ss__meta" data-fact={k} hidden />', '<span className="cl-ss__meta" data-fact={k} />') })],
    ['the facts imported statically by the enhancer', () => checkLazy({ en: mut(SRC.en, 'import { useEffect, useRef } from "react";', 'import { useEffect, useRef } from "react";\nimport { fillFacts } from "./drawer-facts";') })],
    ['the facts loaded on every page (not on open)', () => checkLazy({ en: mut(SRC.en, 'if (d.open) {', 'import("./drawer-facts");\n        if (d.open) {') })],
    ['the route cacheable', () => checkRoute(mut(SRC.route, '"Cache-Control": "private, no-store"', '"Cache-Control": "public, max-age=60"'))],
    ['facts without a session', () => checkRoute(mut(SRC.route, 'session.state === "none") return NextResponse.json(NO_FACTS, { status: 401', 'session.state === "none-x") return NextResponse.json(NO_FACTS, { status: 401'))],
    ['a failed fetch leaves the old text shown', () => checkFill(mut(SRC.fill, '    el.hidden = !text;', '    if (text) el.hidden = false;'))],
    ['the Profile row back in the drawer', () => checkDrawer({ sn: mut(SRC.sn, '  if (a.settings) out.push(', '  if (a.profile) out.push({ key: "profile", href: "/profile", label: t.profile });\n  if (a.settings) out.push(') })],
    ['Sign out before the plan line', () => checkDrawer({ ss: mut(SRC.ss, '<p className="cl-ss__plan" data-fact="plan" hidden />', '') })],
    ['48 px rows', () => checkDrawer({ css: mut(SRC.navcss, 'min-height: 50px;', 'min-height: 48px;') })],
    ['a Tailwind class in today-view', () => checkStyles(mut(V, '<div data-today-big={days}>', '<div className="mt-2" data-today-big={days}>'))],
    ['a raw colour in the module', () => checkStyles(V, SRC.cssm + '\n.x { color: #ff0000; }\n')],
  ];
  const missed = [];
  for (const [name, fn] of cases) {
    const m = await expectFail(name, fn);
    if (m) missed.push(m);
  }
  assert(!missed.length, `not caught: ${missed.join(' | ')}`);
  return `${cases.length} broken variants caught`;
});

(async () => {
  console.log('UI1-TODAY — the Today screen and the avatar drawer: honest parts, one primary action, lazy drawer facts');
  let passed = 0;
  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      const info = await fn();
      passed++;
      console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
    } catch (e) {
      failed++;
      console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 1500)}`);
    }
  }
  console.log(`\nUI1-TODAY: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
