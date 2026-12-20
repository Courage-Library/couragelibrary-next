#!/usr/bin/env node
/**
 * ADMIN-UX-15 (owner design #152; Step 0 answers 2026-12-14) — offline gate ADMIN-UX-15 (no network, no DB).
 * The admin home is a read-only Dashboard (replaces Today).
 *   U-01..U-09  the pure logic (lib/admin/dashboard-core.ts): period whitelist, IST days / month, students (QA + admin /
 *               staff excluded), distinct active students, change tones, Pro rebuilt in time, ₹ net of refunds this IST
 *               month, readiness (capped per section, choice groups, live first), "All clear"
 *   R-01..R-03  a REAL server render of the screen (react-dom/server): admin sees KPIs / ₹ / chart / recent / site; staff
 *               sees Needs you + Content readiness only (no KPI, money, chart, recent, site, period chips or Coverage
 *               link in the HTML); every unreadable value says "Not available"; all 0 → "All clear"
 *   S-01..S-10  static: the admin block is read only for an admin (server side); QA = the shared definition; removed
 *               Today items absent; no amber / red; read-only; caching (keys, partial never cached, needs-you live = the
 *               sidebar badge); hard caps → "Not available"; hand-drawn SVG (no chart library); fixture safety;
 *               registered in the CI offline list
 *   N-01..N-10  negative controls: each broken variant makes its check FAIL
 * Run: node scripts/test_admin_ux15.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
let passed = 0;
let failed = 0;
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
function test(name, fn) {
  try {
    const note = fn();
    passed++;
    console.log(`PASS  ${name}${note ? ` — ${note}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}: ${e.message}`);
  }
}
const fails = (fn) => {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
};

// ── loader: TS / TSX through typescript, "@/…" → repo root, no server modules ───────────────────────────────────────
const compile = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  module._compile(out.outputText, filename);
};
require.extensions['.ts'] = compile;
require.extensions['.tsx'] = compile;
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  if (request.startsWith('@/')) {
    const base = path.join(ROOT, request.slice(2));
    for (const ext of ['.ts', '.tsx', '/index.ts', '/index.tsx']) if (fs.existsSync(base + ext)) return base + ext;
  }
  return origResolve.call(this, request, parent, ...rest);
};
const React = require('react');
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'next/link') return { __esModule: true, default: ({ href, children, ...p }) => React.createElement('a', { href, ...p }, children) };
  if (request === 'lucide-react') return { Check: (p) => React.createElement('svg', { ...p, 'data-icon': 'check' }) };
  if (request === 'server-only' || /lib[\\/]supabase[\\/]server/.test(request)) throw new Error(`a server module was loaded by the gate: ${request}`);
  return origLoad.call(this, request, parent, isMain);
};
const { renderToStaticMarkup } = require('react-dom/server');
const C = require(path.join(ROOT, 'lib/admin/dashboard-core.ts'));
const V = require(path.join(ROOT, 'app/(site)/admin/_dashboard/dashboard-view.tsx'));

const PAGE = 'app/(site)/admin/page.tsx';
const VIEW = 'app/(site)/admin/_dashboard/dashboard-view.tsx';
const DASH = 'lib/admin/dashboard.ts';
const CORE = 'lib/admin/dashboard-core.ts';
const FIX = 'app/(dashboard-fixture)/dev/dashboard-fixture/page.fixture.tsx';

// ── U: pure logic ─────────────────────────────────────────────────────────────────────────────────────────────────
test('U-01 period chips: only 7 / 30 / 90 (anything else → 30)', () => {
  const p = C.parsePeriod;
  assert(p('7') === 7 && p('30') === 30 && p('90') === 90 && p(['90', '7']) === 90, 'the three chips');
  assert(p(undefined) === 30 && p('1000') === 30 && p('7; drop') === 30 && p('') === 30 && p('-7') === 30, 'others → 30');
});

const NOW = new Date('2026-12-14T20:00:00.000Z'); // = 15 Dec, 01:30 IST
test('U-02 IST: today, the period (oldest → today), the previous period, the IST month', () => {
  assert(C.istDay(NOW) === '2026-12-15', `IST day ${C.istDay(NOW)}`);
  const b = C.periodBounds(NOW, 7);
  assert(b.start.toISOString() === '2026-12-08T18:30:00.000Z' && b.prevStart.toISOString() === '2026-12-01T18:30:00.000Z', `bounds ${b.start.toISOString()} ${b.prevStart.toISOString()}`);
  assert(b.dayKeys.length === 7 && b.dayKeys[0] === '2026-12-09' && b.dayKeys[6] === '2026-12-15', `days ${b.dayKeys}`);
  assert(C.istMonthStart(NOW).toISOString() === '2026-11-30T18:30:00.000Z', 'IST month start');
  assert(C.istMonthStart(new Date('2026-11-30T18:29:00.000Z')).toISOString() === '2026-10-31T18:30:00.000Z', 'one minute before IST midnight is still the old month');
  assert(C.periodBounds(NOW, 90).dayKeys.length === 90 && new Set(C.periodBounds(NOW, 90).dayKeys).size === 90, '90 distinct days');
});

const B7 = C.periodBounds(NOW, 7);
const ACC = [
  { id: 'old', createdAt: '2026-01-01T00:00:00Z', test: false, team: false },
  { id: 'prev', createdAt: '2026-12-03T10:00:00Z', test: false, team: false },
  { id: 'new1', createdAt: '2026-12-09T00:00:00Z', test: false, team: false },
  { id: 'new2', createdAt: '2026-12-14T19:00:00Z', test: false, team: false }, // 15 Dec 00:30 IST
  { id: 'qa', createdAt: '2026-12-10T00:00:00Z', test: true, team: false },
  { id: 'staff', createdAt: '2026-12-10T00:00:00Z', test: false, team: true },
];
test('U-03 students: test accounts (ADMIN-UX-13 isTestAccount, 3 domains) and admin / staff never count; total, at start, new, per day', () => {
  const s = C.summarizeStudents(ACC, B7);
  assert(s.realTotal === 4 && s.atStart === 2 && s.newInPeriod === 2 && s.newPrevPeriod === 1, JSON.stringify({ ...s, excluded: [...s.excluded] }));
  assert(s.excluded.has('qa') && s.excluded.has('staff') && s.excluded.size === 2, 'excluded set');
  assert(JSON.stringify(s.signupsPerDay) === '[1,0,0,0,0,0,1]', `per day ${s.signupsPerDay}`);
});

test('U-04 active students: distinct per period / previous period / day; excluded accounts dropped', () => {
  const ex = new Set(['qa']);
  const rows = [
    { userId: 'a', at: '2026-12-09T05:00:00Z' }, { userId: 'a', at: '2026-12-09T06:00:00Z' }, { userId: 'a', at: '2026-12-14T05:00:00Z' },
    { userId: 'b', at: '2026-12-14T05:00:00Z' }, { userId: 'c', at: '2026-12-03T05:00:00Z' }, { userId: 'qa', at: '2026-12-14T05:00:00Z' },
    { userId: 'd', at: '2026-11-01T05:00:00Z' },
  ];
  const a = C.summarizeActivity(rows, ex, B7);
  assert(a.active === 2 && a.activePrev === 1, `active ${a.active} prev ${a.activePrev}`);
  assert(JSON.stringify(a.activePerDay) === '[1,0,0,0,0,2,0]', `per day ${a.activePerDay}`);
  const m = C.countInPeriods(rows, ex, B7);
  assert(m.cur === 4 && m.prev === 1, `mocks ${JSON.stringify(m)}`);
});

test('U-05 change: up / flat / down; text; unknown → null', () => {
  assert(C.change(5, 3).tone === 'up' && C.change(3, 3).tone === 'flat' && C.change(2, 3).tone === 'down' && C.change(null, 3) === null, 'tones');
  assert(C.changeText(C.change(15, 3), 30) === '+12 vs previous 30 days' && C.changeText(C.change(3, 3), 7) === 'Same as previous 7 days' && C.changeText(C.change(1, 4), 90) === '−3 vs previous 90 days', 'text');
  assert(/rose by 2/.test(C.chartFinding([1, 2], [0, 1], C.change(5, 3), 7)) && /No student activity/.test(C.chartFinding([0, 0], [0, 0], C.change(0, 0), 7)), 'finding');
});

test('U-06 Pro members by ADMIN-UX-13 isProEntitlement: now = UX-13 count; earlier instants before a later revocation; undated inactive never', () => {
  const ex = new Set(['qa']);
  const E = (user_id, o) => ({ user_id, entitlement_type: 'PRO_SUBSCRIPTION', is_active: true, starts_at: '2026-01-01T00:00:00Z', expires_at: null, revoked_at: null, ...o });
  const rows = [
    E('a'),
    E('a', { entitlement_type: 'PROMOTIONAL_PASS' }), // same user twice → 1
    E('b', { is_active: false, revoked_at: '2026-12-10T00:00:00Z' }), // revoked inside the period: counts at the start only
    E('c', { is_active: false }), // no date → never
    E('d', { starts_at: '2026-12-12T00:00:00Z' }), // started inside the period
    E('e', { expires_at: '2026-12-11T00:00:00Z' }), // expired inside the period
    E('f', { entitlement_type: 'COURSE' }), // not Pro
    E('qa'),
  ];
  const nowMs = NOW.getTime();
  assert(C.proMembersAt(rows, ex, NOW, nowMs) === 2, `now ${C.proMembersAt(rows, ex, NOW, nowMs)}`);
  assert(C.proMembersAt(rows, ex, B7.start, nowMs) === 3, `at start ${C.proMembersAt(rows, ex, B7.start, nowMs)}`);
  // now is EXACTLY UX-13's rule (no second definition): the same rows through students-core give the same users
  const SC = require(path.join(ROOT, 'lib/admin/students-core.ts'));
  const ux13 = new Set(rows.filter((e) => !ex.has(e.user_id) && SC.isProEntitlement(e, nowMs)).map((e) => e.user_id)).size;
  assert(ux13 === 2, `UX-13 count ${ux13} differs from the Dashboard's`);
  const core = code(read('lib/admin/dashboard-core.ts'));
  assert(/import \{ isProEntitlement, type EntitlementLike \} from "\.\/students-core";/.test(core) && !/is_active && !e\.revoked_at|PRO_SUBSCRIPTION" \|\|/.test(core), 'core imports isProEntitlement (no copy of the rule)');
});

test('U-07 ₹ this IST month, net of refunds; previous month and QA excluded', () => {
  const ex = new Set(['qa']);
  const rows = [
    { userId: 'a', amount: 299, refundAmount: null, capturedAt: '2026-12-02T10:00:00Z' },
    { userId: 'b', amount: 299.5, refundAmount: 100.25, capturedAt: '2026-11-30T18:31:00Z' }, // 1 Dec 00:01 IST
    { userId: 'c', amount: 499, refundAmount: 499, capturedAt: '2026-12-05T10:00:00Z' }, // fully refunded → 0
    { userId: 'd', amount: 999, refundAmount: null, capturedAt: '2026-11-30T18:00:00Z' }, // 30 Nov IST
    { userId: 'qa', amount: 299, refundAmount: null, capturedAt: '2026-12-03T10:00:00Z' },
    { userId: 'e', amount: 299, refundAmount: null, capturedAt: null },
  ];
  const v = C.netPaidThisMonth(rows, ex, NOW);
  assert(v === 498.25, `net ${v}`);
  assert(C.formatRupees(12643) === '₹12,643', C.formatRupees(12643));
});

test('U-08 readiness = ADMIN-UX-12 patternReadiness: capped per section, every choice-group member counts, live first then closest to launch', () => {
  const S = (subjectId, required, choiceGroup = null) => ({ subjectId, name: subjectId, required, choiceGroup });
  const q = C.readinessQuestions([S('q', 25), S('r', 25), S('e', 25, 'lang'), S('h', 25, 'lang')], new Map([['q', 80], ['r', 10], ['h', 25], ['e', 3]]));
  assert(q.published === 63 && q.needed === 100 && q.ready === false, `capped ${JSON.stringify(q)}`);
  // a choice group with one language filled is NOT ready (the publish check needs both) — same answer as the Patterns page
  const one = C.readinessQuestions([S('e', 25, 'lang'), S('h', 25, 'lang')], new Map([['e', 25], ['h', 0]]));
  const PR = require(path.join(ROOT, 'lib/admin/pattern-readiness.ts'));
  const ux12 = PR.patternReadiness([{ questionCount: 25, questionsPublished: 25, questionsInBank: 0, choiceGroup: 'lang' }, { questionCount: 25, questionsPublished: 0, questionsInBank: 0, choiceGroup: 'lang' }]);
  assert(one.ready === false && one.ready === ux12.ready && one.published === ux12.filled && one.needed === ux12.needed, `differs from UX-12: ${JSON.stringify(one)} vs ${JSON.stringify(ux12)}`);
  assert(/import \{ patternReadiness \} from "\.\/pattern-readiness";/.test(code(read('lib/admin/dashboard-core.ts'))), 'core imports patternReadiness (no copy of the rule)');
  const ok = C.readinessQuestions([S('q', 25)], new Map([['q', 25]]));
  assert(ok.ready && ok.published === 25, 'exactly enough = ready');
  const rows = C.buildReadiness([
    { examId: '1', title: 'Draft A', live: false, sections: [S('q', 10)], eligible: new Map([['q', 9]]), lessons: 0, guides: 30 },
    { examId: '2', title: 'Draft B', live: false, sections: [S('q', 10)], eligible: new Map([['q', 2]]), lessons: 0, guides: 0 },
    { examId: '3', title: 'Live Z', live: true, sections: null, eligible: new Map(), lessons: 4, guides: 3 },
    { examId: '4', title: 'Draft none', live: false, sections: [], eligible: new Map(), lessons: 0, guides: 0 },
  ]);
  assert(JSON.stringify(rows.map((r) => r.examId)) === '["3","1","2","4"]', `order ${rows.map((r) => r.examId)}`);
  assert(rows[0].questions === null && rows[3].questions === null && rows[1].guides === 24, 'no pattern → null; guides capped at 24');
});

test('U-09 "All clear" only when every item was read and is 0', () => {
  const I = (count) => ({ key: 'review', label: 'x', count, href: '/admin' });
  assert(C.allClear([I(0), I(0)]) && !C.allClear([I(0), I(1)]) && !C.allClear([I(0), I(null)]) && !C.allClear([]), 'rule');
});

// ── R: real render ────────────────────────────────────────────────────────────────────────────────────────────────
const b30 = C.periodBounds(NOW, 30);
const ADMIN = {
  readAt: NOW.toISOString(),
  students: { value: 1284, newInPeriod: 86, change: C.change(1284, 1198) },
  active: { value: 118, change: C.change(118, 97) },
  mocks: { value: 342, change: C.change(342, 342) },
  pro: { value: 57, change: C.change(57, 59) },
  paidThisMonth: 12643,
  chart: { dayKeys: b30.dayKeys, active: b30.dayKeys.map((_, i) => i % 7), signups: b30.dayKeys.map((_, i) => i % 3), finding: 'Active students rose by 21 compared with the previous 30 days, with 29 new sign-ups' },
  recent: [{ sentence: 'Question approved — Asha', at: NOW.toISOString() }],
  feedback: { average: 4.4, count: 23 },
  version: 'abc1234',
};
const NEEDS = [
  { key: 'tickets', label: 'Support tickets open', count: 3, href: '/admin/support?status=OPEN' },
  { key: 'review', label: 'Questions waiting for review', count: 14, href: '/admin/questions/review' },
];
const READY = [{ examId: 'x', title: 'SSC CGL', live: true, questions: { published: 137, needed: 160, ready: false }, lessons: 3, guides: 5 }];
// RBAC-FIX R-A: the page passes view = { stats: analytics.view, money: payments.view, coverage: system.view } (no role). The
// views below come from the presets in lib/auth/permissions.ts: the Owner holds every key; the Admin preset lacks the
// owner-only payments.view (no ₹); the Staff preset holds none of the three.
const { readPresets } = require('./lib/rbac-access-fixture.cjs');
const PRESETS = readPresets(ROOT).presets;
const viewOf = (perms) => ({ stats: perms.includes('analytics.view'), money: perms.includes('payments.view'), coverage: perms.includes('system.view') });
const OWNER_VIEW = viewOf(readPresets(ROOT).all);
const ADMIN_VIEW = viewOf(PRESETS.admin.permissions);
const STAFF_VIEW = viewOf(PRESETS.staff.permissions);
assert(OWNER_VIEW.stats && OWNER_VIEW.money && OWNER_VIEW.coverage && ADMIN_VIEW.stats && !ADMIN_VIEW.money && ADMIN_VIEW.coverage && !STAFF_VIEW.stats && !STAFF_VIEW.money && !STAFF_VIEW.coverage, `preset views changed: ${JSON.stringify({ OWNER_VIEW, ADMIN_VIEW, STAFF_VIEW })}`);
const render = (props) => renderToStaticMarkup(React.createElement(V.DashboardView, { view: OWNER_VIEW, period: 30, todayLabel: 'Monday, 14 Dec', needs: NEEDS, readiness: READY, admin: ADMIN, ...props }));
const STAFF_FORBIDDEN = [/data-dashboard-kpis/, /data-dashboard-kpi=/, /data-dashboard-money/, /₹/, /paid this month/i, /data-dashboard-chart/, /data-dashboard-recent/, /data-dashboard-site/, /data-dashboard-period/, /Pro members/, /Active students/, /Mocks taken/, /12,643/, /1,284/, /abc1234/, /href="\/admin\/coverage"/];
const staffLeaks = (html) => STAFF_FORBIDDEN.filter((re) => re.test(html)).map(String);

test('R-01 admin: KPIs (with change), ₹ this month, chart (finding heading, legend, table), readiness, needs you, recent, site', () => {
  const h = render({});
  for (const re of [/data-dashboard-role="admin"/, /data-dashboard-kpi="students"/, /data-dashboard-kpi="active"/, /data-dashboard-kpi="mocks"/, /data-dashboard-kpi="pro"/, /₹12,643<\/span> paid this month/, /\+86 new in 30 days/, /data-change="up"/, /data-change="flat"/, /data-change="down"/, /Active students rose by 21/, /New sign-ups \(bars\)/, /Show as a table/, /data-readiness-q="short"/, /23 short/, /Coverage &amp; launch/, /data-need="review"/, /Question approved — Asha/, /abc1234/, /4\.4 \/ 5 · 23 responses/, /aria-current="page"[^>]*>Last 30 days|>Last 30 days</])
    assert(re.test(h), `admin render misses ${re}`);
  assert(/text-cl-coral-text[^"]*" data-change="up"/.test(h) && /text-slate-600[^"]*" data-change="(flat|down)"/.test(h), 'positive change coral, flat / negative slate');
  // the signed-in smoke (SMOKE-ADMIN-PAGES, live jobs) expects exactly this h1 at /admin — the two can never drift apart
  const smokeAdmin = (src) => /'\/admin': \['"Dashboard" heading \(ADMIN-UX-15\)', H\(\/\^Dashboard\$\/\)\],/.test(src) && !/Good \(morning/.test(src);
  assert(/<h1[^>]*>Dashboard<\/h1>/.test(h) && smokeAdmin(read('scripts/smoke/signed-in-smoke.cjs')), 'the signed-in smoke does not expect the Dashboard h1');
  assert(!smokeAdmin(read('scripts/smoke/signed-in-smoke.cjs').replace('H(/^Dashboard$/)', 'H(/^Today$/)')), 'negative control: a stale smoke heading not caught');
  // RBAC-FIX R-A: the Admin preset (no payments.view, owner-only) sees the KPIs and the chart but never the ₹ line —
  // even if a ₹ value reached the view (the page also nulls it)
  const a = render({ view: ADMIN_VIEW });
  assert(/data-dashboard-kpi="pro"/.test(a) && /data-dashboard-chart/.test(a) && /href="\/admin\/coverage"/.test(a), 'admin preset: KPIs, chart, Coverage link');
  assert(!/data-dashboard-money|₹|paid this month/i.test(a), 'admin preset render shows the ₹ line');
  return `${h.length} chars`;
});

test('R-02 staff (admin block never read → null): Needs you + Content readiness only — no KPI / money / chart / recent / site / chips / Coverage link', () => {
  const h = render({ view: STAFF_VIEW, admin: null });
  assert(/data-dashboard-role="staff"/.test(h) && /data-dashboard-needs/.test(h) && /data-dashboard-readiness/.test(h), 'staff sees needs + readiness');
  const leaks = staffLeaks(h);
  assert(leaks.length === 0, `staff HTML contains ${leaks.join(', ')}`);
  // even a page bug that passed an admin block to a staff role would not render it (isAdmin needs both)
  assert(staffLeaks(render({ view: STAFF_VIEW })).length === 0, 'the staff view + an admin block still renders admin values');
});

test('R-03 honest values: unreadable → "Not available"; all 0 → "All clear"; no pattern; an unreadable need is never clear', () => {
  const h = render({ admin: { ...ADMIN, students: null, active: null, mocks: null, pro: null, paidThisMonth: null, chart: null, recent: null, feedback: null }, readiness: null, needs: [{ key: 'review', label: 'Questions waiting for review', count: null, href: '/x' }] });
  const na = (h.match(/Not available/g) || []).length;
  assert(na >= 8, `"Not available" ${na}×`);
  assert(/Paid this month: not available/.test(h), 'money not available');
  assert(!/₹/.test(h), `a rupee value: ${(h.match(/.{40}₹.{40}/) || [])[0]}`);
  assert(!/data-needs-clear/.test(h), 'clear with an unreadable item');
  const clear = render({ needs: [{ key: 'review', label: 'r', count: 0, href: '/x' }, { key: 'flags', label: 'f', count: 0, href: '/y' }] });
  assert(/data-needs-clear=""/.test(clear) && /All clear/.test(clear) && !/data-need="/.test(clear), 'all 0 → All clear');
  const none = render({ readiness: [{ ...READY[0], questions: null }] });
  assert(/data-readiness-q="none"[^>]*>No pattern yet/.test(none), 'no pattern yet');
  const ready = render({ readiness: [{ ...READY[0], questions: { published: 160, needed: 160, ready: true } }] });
  assert(/data-readiness-q="ready"/.test(ready) && /text-success-700/.test(ready) && /data-icon="check"/.test(ready), 'ready = green ✓');
});

// ── S: static ─────────────────────────────────────────────────────────────────────────────────────────────────────
const adminOnlyServerSide = (page) => {
  const p = code(page);
  const body = p.slice(p.indexOf('export default async function AdminDashboardPage('));
  // RBAC-FIX R-A: any team member opens the Dashboard (team.dashboard); "admin block" = analytics.view, ₹ = payments.view
  // (owner-only), the Coverage link = system.view — none of them in the Staff preset
  assert(body.indexOf('await requireAdminPage({ permission: "team.dashboard", path: "/admin" })') > 0 && body.indexOf('await requireAdminPage') === body.indexOf('await '), 'guard first');
  assert(/const view = \{ stats: ctx\.can\("analytics\.view"\), money: ctx\.can\("payments\.view"\), coverage: ctx\.can\("system\.view"\) \};/.test(body) && /view\.stats \? getAdminBlock\(period\) : Promise\.resolve\(null\)/.test(body) && (body.match(/getAdminBlock\(/g) || []).length === 1, 'the admin block is read only for an admin');
  // RBAC-FIX: recent activity only with audit.view (the shared cached block is nulled per viewer, before props)
  assert(/const auditView = ctx\.can\("audit\.view"\);/.test(body) && /admin=\{view\.stats && adminBlock \? \{ \.\.\.adminBlock, paidThisMonth: view\.money \? adminBlock\.paidThisMonth : null, recent: auditView \? adminBlock\.recent : null, version: liveVersion\(\) \} : null\}/.test(body), 'staff get admin={null}; ₹ only with payments.view; recent only with audit.view');
  const staff = PRESETS.staff.permissions;
  assert(!['analytics.view', 'payments.view', 'system.view'].some((k) => staff.includes(k)) && !PRESETS.admin.permissions.includes('payments.view'), 'a Dashboard key in the Staff preset / payments.view in the Admin preset');
  return true;
};
test('S-01 server side: guard first; the admin block (KPIs, ₹, chart, recent, site) is read only for an admin', () => adminOnlyServerSide(read(PAGE)) && undefined);

const qaShared = (dash) => {
  const d = code(dash);
  assert(/import \{ isTestAccount, TEST_ACCOUNT_DOMAINS \} from "\.\/test-accounts";/.test(d) && !/isQaIdentity|QA_EMAIL_LIKE/.test(d), 'test accounts = ADMIN-UX-13 isTestAccount (lib/admin/test-accounts), not the narrower QA rule');
  // RBAC-FIX R-A: team = the team tables (teamRolesOf), never app_metadata; a failed team read → the tile "Not available"
  assert(/test: isTestAccount\(u\.email\), team: team\.has\(u\.id\)/.test(d) && /const team = await teamRolesOf\(users\.map\(\(u\) => u\.id\)\);\s*if \(!team\) \{[^}]*return null;/.test(d) && !/resolveRole|app_metadata/.test(d), 'accounts classified test / team');
  assert(/const excluded = students\?\.excluded \?\? null;/.test(d) && (d.match(/summarizeActivity\(events, excluded, b\)/g) || []).length === 1 && /proMembersAt\(entitlements, excluded, now, now\.getTime\(\)\)/.test(d) && /netPaidThisMonth\(list, excluded, now\)/.test(d) && /countInPeriods\(/.test(d), 'every student number uses the exclusion set');
  assert(/if \(excluded && attempts\)/.test(d) && /if \(excluded && entitlements\)/.test(d) && /if \(excluded && payments\)/.test(d), 'no exclusion set (accounts unreadable) → those tiles "Not available"');
  assert(/for \(const d of TEST_ACCOUNT_DOMAINS\) q = q\.not\("actor_email", "like", `%\$\{d\}`\);/.test(d), 'recent activity drops every test-account domain');
  return true;
};
test('S-02 test accounts excluded everywhere via ADMIN-UX-13 (isTestAccount / TEST_ACCOUNT_DOMAINS); admin / staff accounts too', () => qaShared(read(DASH)) && undefined);

const REMOVED = [/Today&apos;s mission|Today's mission/, /Your review queue is empty/, /review streak|Start your streak/, /Import questions/, /data-today-/, /mission-gradient/, /aria-label="Also"/, /Content health/, /FocusShortcut/, /Start focus session/, /Sparkline|OverdueBar|QueueCard/];
const removedAbsent = (srcs) => {
  const hits = REMOVED.filter((re) => srcs.some((s) => re.test(s))).map(String);
  assert(hits.length === 0, `removed Today items still present: ${hits.join(', ')}`);
  return true;
};
test('S-03 removed: mission card, empty-queue text, streak ring, Import questions, big zero cards, Also line, Content health', () => {
  removedAbsent([read(PAGE), read(VIEW), render({}), render({ view: STAFF_VIEW, admin: null })]);
  assert(!/getTodayV2|interface TodayV2|async function contentHealth/.test(read('lib/admin/today.ts')), 'the Today v2 read model is gone');
});

const COLOR_BAD = /\b(?:text|bg|border|ring|fill|stroke|from|to|via)-(?:amber|yellow|red|rose|danger)-\d|var\(--color-(?:amber|yellow|red|rose|danger)|#(?:f59e0b|fbbf24|eab308|ef4444|dc2626)\b/i;
const noAmberRed = (srcs) => {
  const hits = srcs.filter((s) => COLOR_BAD.test(s));
  assert(hits.length === 0, 'amber / red colour on the Dashboard');
  return true;
};
test('S-04 no amber, no red: short = orange (warning), ready = green, negative change = slate', () => {
  noAmberRed([read(VIEW), read(PAGE), render({}), render({ view: STAFF_VIEW, admin: null })]);
  const v = read(VIEW);
  assert(/q\.ready \? "text-success-700" : "text-warning-700"/.test(v) && /up \? "text-cl-coral-text" : "text-slate-600"/.test(v), 'orange / green / coral / slate');
  assert(/--color-amber-\*: initial;/.test(read('app/globals.css')) && /--color-warning-500: #f97316;/.test(read('app/globals.css')), 'the theme has no amber; warning is orange');
});

test('S-05 read-only: no server action, form, write or mutation on the Dashboard', () => {
  for (const f of [PAGE, VIEW, DASH, CORE]) {
    const s = code(read(f));
    assert(!/"use server"|<form|\baction=|\.(insert|update|upsert|delete)\(|\.rpc\("fn_(?!mock_section_counts|servable_node_lessons)/.test(s), `${f} writes or calls a non-read function`);
  }
});

const cacheRules = (dash, nav = read('lib/admin/nav.ts')) => {
  const d = code(dash);
  assert(/unstable_cache\(run, key, \{ revalidate: CACHE_SECONDS, tags: \[DASHBOARD_CACHE_TAG\] \}\)/.test(d) && /const CACHE_SECONDS = 300;/.test(d), 'unstable_cache, 5 min');
  // RBAC-FIX R-A: readiness rows are the same for every viewer (only the Coverage link differs, decided in the view from
  // system.view), so one team-wide key; getReadiness takes no viewer input that could split or leak the cache
  assert(/export async function getReadiness\(\): Promise<ReadinessRow\[\] \| null> \{/.test(d) && /cachedComplete\(\["admin-dashboard", "readiness", "team", "v1"\]/.test(d) && (d.match(/"admin-dashboard", "readiness"/g) || []).length === 1, 'readiness key: role group');
  assert(/cachedComplete\(\["admin-dashboard", "admin", String\(period\), "v1"\]/.test(d) && (d.match(/"admin-dashboard", "admin"/g) || []).length === 1, 'admin block: its own key with the period, only one');
  assert(/if \(!r\.complete\) throw new DashboardPartial\(r\.value\);/.test(d) && /\.every\(\(v\) => v !== null\)/.test(d), 'a result with an unreadable tile is never cached');
  const needs = d.slice(d.indexOf('export async function getNeedsYou('), d.indexOf('async function examsWithoutLogo('));
  assert(needs.length > 200 && !/cachedComplete|unstable_cache/.test(needs) && /getFocusQueueCount\(\),/.test(needs), 'needs you: live, and "waiting review" IS the sidebar badge count');
  // tickets / reports / flags: ADMIN-UX-13's loadWaitingCounts (#150) — the numbers of Reports & support, never a second count
  assert(/import \{ loadWaitingCounts \} from "\.\/support-inbox\.server";/.test(d) && /loadWaitingCounts\(isAdmin\)\.catch\(/.test(needs) && !/from\("(support_tickets|question_errata_reports|discussion_moderation_flags)"\)/.test(d), 'tickets / reports / flags are not UX-13 loadWaitingCounts');
  // RBAC-FIX R-A: each row by the key of the page it opens (reports = question_reports.manage, like its page guard)
  assert(/const isAdmin = can\("question_reports\.manage"\);/.test(needs) && /if \(input\.flags\.SUPPORT && can\("tickets\.view"\)\) items\.push\(\{ key: "tickets"[^}]*count: waiting\.tickets/.test(needs) && /if \(isAdmin\) items\.push\(\{ key: "reports"[^}]*count: waiting\.reports/.test(needs) && /if \(can\("moderation\.act"\)\) items\.push\(\{ key: "flags"[^}]*count: waiting\.flags/.test(needs), 'rows decided by role / support switch, counts from UX-13');
  // ... and it opens the same screen as the sidebar's Questions › Review entry (ADMIN-UX-11 moved it once already)
  const reviewHref = (code(nav).match(/\{ label: "Review", href: "([^"]+)"/) || [])[1];
  assert(reviewHref && needs.includes(`key: "review", label: "Questions waiting for review", count: review, href: "${reviewHref}" }`), `the review item does not open the sidebar's Review (${reviewHref})`);
  return true;
};
test('S-06 caching: readiness per role group, admin block per period (admin key only), partial results never cached; Needs you live = sidebar', () => cacheRules(read(DASH)) && undefined);

test('S-07 hard caps → "Not available", never an undercount (listUsers, activity / payment / Pro reads, feedback)', () => {
  const d = code(read(DASH));
  assert(/const USERS_MAX_PAGES = 20;/.test(d) && /if \(users\.length < USERS_PER_PAGE\) return out;\s*\}\s*logRead\("auth\.users", "TRUNCATED"\);\s*return null;/.test(d), 'listUsers: full last page at the cap → null');
  assert(/if \(r\.error \|\| r\.truncated\) \{[\s\S]{0,160}return null;/.test(d) && /const ROWS_MAX = 20_000;/.test(d), 'paged reads: error or cut → null');
  assert(/feedback && feedback\.length < FEEDBACK_ADMIN_LIMIT \?/.test(d), 'feedback at the read bound → not available');
  for (const t of ['test_attempts', 'practice_answers', 'custom_practice_sessions', 'user_lesson_progress', 'user_entitlements', 'payment_transactions']) assert(new RegExp(`rows<[\\s\\S]{0,400}?>\\("${t}",`).test(d), `${t} read through the capped pager`);
});

test('S-08 chart: hand-drawn SVG (no chart library), one axis, legend + direct label + table view', () => {
  const v = read(VIEW);
  assert(!/from "(recharts|chart\.js|react-chartjs-2|d3[^"]*|@visx\/[^"]*|@nivo\/[^"]*|victory)"/.test(v), 'a chart library is imported');
  const pkg = JSON.parse(read('package.json'));
  const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  assert(!deps.some((x) => /^(recharts|chart\.js|react-chartjs-2|d3|@visx\/|@nivo\/|victory)/.test(x)), 'a chart library dependency');
  assert(/<svg viewBox=\{`0 0 \$\{W\} 100`\}/.test(v) && /<polyline points=\{points\}/.test(v) && /aria-label="Legend"/.test(v) && /active today/.test(v) && /<caption className="sr-only">/.test(v), 'svg + legend + direct label + table');
});

test('S-09 screenshot fixture: only in an EXAM_UX_FIXTURE=1 build, 404 in production, no server read', () => {
  const f = code(read(FIX));
  assert(/if \(process\.env\.VERCEL_ENV === "production" \|\| process\.env\.EXAM_UX_FIXTURE !== "1"\) notFound\(\);/.test(f), 'fixture guard');
  assert(!/createAdminServerSupabaseClient|from "@\/lib\/admin\/dashboard"|getAdminBlock|getNeedsYou|getReadiness/.test(f.replace('import type { DashboardAdmin } from "@/lib/admin/dashboard";', '')), 'the fixture reads data');
  assert(/"fixture\.tsx"/.test(read('next.config.ts')) && fs.existsSync(path.join(ROOT, 'app/(dashboard-fixture)/layout.fixture.tsx')), 'fixture extension only');
});

test('S-10 registered in the CI offline list; PAY1-B3 allow-list has the new reader', () => {
  assert(/q ADMIN-UX-15 node scripts\/test_admin_ux15\.cjs \|\| fail=1/.test(read('.github/workflows/ci-gates.yml')), 'ADMIN-UX-15 not in the offline gates');
  assert(/'lib\/admin\/dashboard\.ts': 'ADMIN-UX-15/.test(read('scripts/test_pay1_b3.cjs')), 'PAY1-B3 allow-list');
});

// ── N: negative controls ──────────────────────────────────────────────────────────────────────────────────────────
test('N-01 negative control: the admin block read for every role → S-01 FAILS', () => {
  const p = read(PAGE);
  const sw = (a, b) => {
    assert(p.includes(a), `negative control setup: ${a}`);
    return p.replace(a, b);
  };
  assert(fails(() => adminOnlyServerSide(sw('view.stats ? getAdminBlock(period) : Promise.resolve(null)', 'getAdminBlock(period)'))), 'unconditional read passed');
  assert(fails(() => adminOnlyServerSide(sw('admin={view.stats && adminBlock ?', 'admin={adminBlock ?'))), 'admin block passed to staff');
  assert(fails(() => adminOnlyServerSide(sw('paidThisMonth: view.money ? adminBlock.paidThisMonth : null, ', ''))), '₹ passed without payments.view');
  assert(fails(() => adminOnlyServerSide(sw('recent: auditView ? adminBlock.recent : null, ', ''))), 'recent activity passed without audit.view');
  assert(fails(() => adminOnlyServerSide(sw('stats: ctx.can("analytics.view")', 'stats: ctx.can("team.dashboard")'))), 'stats on a key every team member holds');
});
test('N-02 negative control: a staff render with admin values → R-02 leak check FAILS', () => {
  const leaky = renderToStaticMarkup(React.createElement('div', null, React.createElement('p', { 'data-dashboard-money': '' }, '₹12,643 paid this month')));
  assert(staffLeaks(leaky).length >= 2, 'a leak was not caught');
});
test('N-03 negative control: QA not excluded → U-03 / S-02 FAIL', () => {
  const s = C.summarizeStudents(ACC.map((a) => ({ ...a, test: false })), B7);
  assert(s.realTotal !== 4, 'QA counted but the total did not change');
  assert(fails(() => qaShared(read(DASH).replace('test: isTestAccount(u.email)', 'test: false'))), 'test classification removed but S-02 passed');
  assert(fails(() => qaShared(read(DASH).replace('test: isTestAccount(u.email)', 'test: isQaIdentity(u.email)'))), 'the narrower QA rule instead of isTestAccount not caught');
  // RBAC-FIX R-A: team accounts from the team tables — no team classification / an app_metadata role instead → S-02 FAILS
  assert(fails(() => qaShared(read(DASH).replace('team: team.has(u.id)', 'team: false'))), 'team classification removed but S-02 passed');
  assert(fails(() => qaShared(read(DASH).replace('team: team.has(u.id)', 'team: Boolean(u.app_metadata?.role)'))), 'an app_metadata role as team not caught');
});
test('N-04 negative control: a removed Today item comes back → S-03 FAILS', () => {
  assert(fails(() => removedAbsent(['<a href="/admin/questions/import">Import questions</a>'])) && fails(() => removedAbsent(['<section data-today-card="x">'])), 'not caught');
});
test('N-05 negative control: amber / red classes → S-04 FAILS', () => {
  for (const bad of ['text-amber-600', 'bg-red-500', 'text-danger-700', 'var(--color-amber-400)', 'fill="#ef4444"']) assert(fails(() => noAmberRed([bad])), `${bad} not caught`);
});
test('N-06 negative control: one unreadable item → never "All clear"', () => {
  const h = render({ needs: [{ key: 'review', label: 'r', count: 0, href: '/x' }, { key: 'flags', label: 'f', count: null, href: '/y' }] });
  assert(!/data-needs-clear/.test(h) && /data-need="flags"/.test(h), 'an unreadable need counted as clear');
});
test('N-07 negative control: needs you cached / partial results cached → S-06 FAILS', () => {
  const d = read(DASH);
  assert(fails(() => cacheRules(d.replace('if (!r.complete) throw new DashboardPartial(r.value);', ''))), 'partial caching not caught');
  assert(fails(() => cacheRules(d.replace('    getFocusQueueCount(),\n', '    count("q", sb.from("question_versions").select("id", head)),\n'))), 'a second "waiting review" definition not caught');
  assert(fails(() => cacheRules(d.replace('count: waiting.flags,', 'count: await count("f", () => sb.from("discussion_moderation_flags").select("id", head)),'))), 'a second flag count not caught');
  assert(fails(() => cacheRules(d.replace('if (isAdmin) items.push({ key: "reports"', 'if (waiting.reports !== null) items.push({ key: "reports"'))), 'reports row decided by the count (a failed read would hide it) not caught');
  assert(fails(() => cacheRules(d.replace('href: "/admin/questions/review" }', 'href: "/admin/questions/drafts?tab=review&status=IN_REVIEW" }'))), 'a review link that is not the sidebar Review not caught');
});
test('N-08 negative control: ₹ without refunds / Pro without the revocation rule → U-06 / U-07 values change', () => {
  const rows = [{ userId: 'b', amount: 299.5, refundAmount: 100.25, capturedAt: '2026-12-02T10:00:00Z' }];
  assert(C.netPaidThisMonth(rows, new Set(), NOW) !== 299.5, 'refund ignored');
  const e = [{ user_id: 'c', entitlement_type: 'PRO_SUBSCRIPTION', is_active: false, starts_at: '2026-01-01T00:00:00Z', expires_at: null, revoked_at: null }];
  assert(C.proMembersAt(e, new Set(), NOW, NOW.getTime()) === 0, 'an undated inactive grant counted');
  assert(C.proMembersAt([{ ...e[0], is_active: true, revoked_at: '2026-12-01T00:00:00Z' }], new Set(), NOW, NOW.getTime()) === 0, 'a revoked grant counted now');
});
test('N-09 negative control: an uncapped readiness sum would hide a short section', () => {
  const S = (subjectId, required) => ({ subjectId, name: subjectId, required, choiceGroup: null });
  const sec = [S('q', 25), S('r', 25)];
  const elig = new Map([['q', 60], ['r', 0]]);
  const uncapped = [...elig.values()].reduce((a, n) => a + n, 0);
  assert(uncapped >= 50 && C.readinessQuestions(sec, elig).ready === false, 'capping does not show the gap');
});
test('N-10 negative control: a chart library import → S-08 FAILS', () => {
  assert(/from "(recharts|chart\.js|react-chartjs-2|d3[^"]*|@visx\/[^"]*|@nivo\/[^"]*|victory)"/.test('import { LineChart } from "recharts";'), 'not caught');
});

console.log(`\nADMIN-UX-15: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
