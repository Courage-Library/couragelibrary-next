#!/usr/bin/env node
/**
 * ADMIN-UX-13 · Students (#149) · Reports & support (#150) · Feedback (#151) — offline gate. No network, no DB.
 * Each rule runs on the real source AND on a broken copy (negative control: the rule must fire).
 *   U-01 test accounts: ONE rule (lib/admin/test-accounts.ts) — @courage-library.test, @example.test and
 *        @couragelibrary.internal are test accounts; a real gmail / example.com account is NEVER a test account
 *   U-02 counts + list from the same rows: the counts leave every test account out, the list hides them unless "Show
 *        test accounts" is on, a capped scan shows "Not available" (null), never an undercount; no second rule anywhere
 *   U-03 Students: no Auth ID column, no SYNCED / sync tiles, no role change, the detail read is admin-only + read-only
 *   U-04 Library Pro: give and end-early each run ONLY from the in-page confirm; the SAME grant / revoke actions
 *   U-05 one inbox layout: tickets, question reports and community flags all render InboxLayout (chip counts, the waiting
 *        line, "Nothing waiting"); the old moderation title / badge / 6 counter boxes are gone; ticket tabs Open (OPEN +
 *        IN_PROGRESS) · Answered (RESOLVED) · Closed (CLOSED)
 *   U-06 Dismiss needs a reason: the route answers 400 to REJECTED with an empty / short reason (the service is never
 *        called); every other status is unchanged; the page's Dismiss confirm requires the same minimum
 *   U-07 privacy, decided on the server: student e-mails and Students links only for an admin; question reports
 *        admin-only (staff see tickets + flags); the CSV only for an admin
 *   U-08 Feedback: read-only, "Feedback", only sources that exist (⊆ migration 156's CHECK), no amber / stars, filters
 *        Show (comment / rating 1–2) and View (Expo), the expo-day chip only in the Expo view; the CSV has no hash / id
 *   U-09 rules NOT changed (byte pins): QA identity, test-payment guard, migrations 149 / 152 / 167, grant / revoke
 *        actions, the ticket action, community moderation, resolveCommunityFlagAction, updateQuestionReportStatus, nav.ts
 *   U-10 the screenshot fixture exists only in fixture builds (404 otherwise and on production), invented rows only, no
 *        server read; U-10b runs it: 404 in 3 environments, every screen rendered with the DB clients trapped, 0 actions
 *   U-11 isProEntitlement (exported, the ONE app-side Pro rule) = fn_has_pro (migration 114) clause by clause
 *   U-12 no second copy of the Pro rule in app / lib / components / services (Library Pro uses isProEntitlement)
 * Run: node scripts/test_admin_ux13.cjs
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
/** code without comments (the rules look at what runs, not at the notes) */
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const note = await fn();
    passed++;
    console.log(`  PASS  ${name}${note ? ` — ${note}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${e && e.message ? e.message : e}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m);
};
const fires = async (rule, label) => {
  let threw = false;
  try {
    await rule();
  } catch (e) {
    if (e && e.setup) throw e;
    threw = true;
  }
  assert(threw, `negative control did not fire: ${label}`);
};
const swap = (src, a, b) => {
  if (!src.includes(a)) throw Object.assign(new Error(`negative control setup: "${a.slice(0, 60)}" not in the source`), { setup: true });
  return src.replace(a, b);
};

function loader(stubs = {}, overrides = {}) {
  const cache = new Map();
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const file = path.join(ROOT, rel);
    const src = overrides[rel] ?? read(rel);
    const js = ts.transpileModule(src, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    const m = new Module(file, module);
    cache.set(rel, m);
    m.filename = file;
    m.paths = Module._nodeModulePaths(path.dirname(file));
    m.require = (id) => {
      if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
      let t = null;
      if (id.startsWith('@/')) t = id.slice(2);
      else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
      if (t !== null) {
        const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => exists(c));
        if (!cand) throw new Error(`unresolved ${id}`);
        return load(cand);
      }
      return require(id);
    };
    m._compile(js, file);
    return m.exports;
  };
  return load;
}

const TEST_ACC = 'lib/admin/test-accounts.ts';
const CORE = 'lib/admin/students-core.ts';
const DIRECTORY = 'lib/admin/students-directory.ts';
const MANAGER = 'components/admin/admin-users-manager.tsx';
const BROWSER = 'components/admin/students/students-browser.tsx';
const PANEL = 'components/admin/students/student-panel.tsx';
const STUDENT_ACTIONS = 'app/(site)/admin/students/actions.ts';
const STUDENTS_PAGE = 'app/(site)/admin/students/page.tsx';
const LIB_PRO = 'app/(site)/admin/students/library-pro/library-pro-panel.tsx';
const CONFIRM = 'components/admin/inbox/inline-confirm.tsx';
const LAYOUT = 'components/admin/inbox/inbox-layout.tsx';
const INBOX = 'lib/admin/support-inbox.ts';
const INBOX_SERVER = 'lib/admin/support-inbox.server.ts';
const TICKETS = 'components/admin/support-queue.tsx';
const REPORTS = 'components/admin/admin-question-reports-manager.tsx';
const FLAGS = 'components/admin/admin-community-manager.tsx';
const SUPPORT_PAGE = 'app/(site)/admin/support/page.tsx';
const REPORTS_PAGE = 'app/(site)/admin/support/question-reports/page.tsx';
const FLAGS_PAGE = 'app/(site)/admin/support/flags/page.tsx';
const ROUTE = 'app/api/admin/reports/update-status/route.ts';
const FB_PAGE = 'app/(site)/admin/feedback/page.tsx';
const FB_DASH = 'components/admin/feedback/feedback-dashboard.tsx';
const FB_LIST = 'components/admin/feedback/feedback-list.tsx';
const FB_BAR = 'components/admin/feedback-filter-bar.tsx';
const FB_VIEW = 'lib/expo/feedback-view.ts';
const FB_FILTER = 'lib/expo/feedback-filter.ts';
const FX_DIR = 'app/(admin-ux13-fixture)/dev/admin-ux13-fixture';
// RBAC-FIX R-A: "admin-only" now means a permission key the Staff preset lacks (presets from lib/auth/permissions.ts)
const STAFF = require('./lib/rbac-access-fixture.cjs').readPresets(ROOT).presets.staff.permissions;

const NOW = Date.parse('2026-12-14T10:00:00+05:30');
// Synthetic addresses on REAL (non-test) domains, built at run time so the repo holds no literal mailbox
// (NO-PERSONAL-DATA, owner-approved 14 Dec 2026): nobody owns them; they only prove a real domain is never a test account.
const at = (local, domain) => `${local}@${domain}`;
const GMAIL = 'gmail.com';
const user = (n, email, extra = {}) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  email,
  created_at: new Date(NOW - 3600e3).toISOString(), // Mon 14 Dec 09:00 IST: this week
  last_sign_in_at: new Date(NOW - 3600e3).toISOString(),
  app_metadata: {},
  user_metadata: { full_name: `Person ${n}` },
  ...extra,
});

(async () => {
  console.log('ADMIN-UX-13 — Students, Library Pro, Reports & support, Feedback');

  // ── U-01 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  await test('U-01 one test-account rule: 3 domains are test accounts, a real account never is', async () => {
    const rule = (src) => {
      const { isTestAccount, TEST_ACCOUNT_DOMAINS } = loader({}, { [TEST_ACC]: src })(TEST_ACC);
      assert(JSON.stringify([...TEST_ACCOUNT_DOMAINS].sort()) === JSON.stringify(['@courage-library.test', '@couragelibrary.internal', '@example.test']), 'exactly the 3 domains');
      for (const e of ['qa-student@courage-library.test', 'Demo@Example.TEST', ' ops@couragelibrary.internal ']) assert(isTestAccount(e) === true, `test account not caught: ${e}`);
      // negative controls on the data: real accounts are never hidden
      for (const e of [at('not-a-test-account-1', GMAIL), 'someone@example.com', at('x', 'courage-library.test.in'), at('x', 'example.testing'), at('x', 'couragelibrary.in'), '@example.test', '', null, undefined])
        assert(isTestAccount(e) === false, `a real / invalid account counted as test: ${String(e)}`);
    };
    const src = read(TEST_ACC);
    rule(src);
    await fires(() => rule(swap(src, '"@example.test", ', '')), 'a domain dropped');
    await fires(() => rule(swap(src, 'return TEST_ACCOUNT_DOMAINS.some((d) => e.endsWith(d) && e.length > d.length);', 'return true;')), 'every account hidden (gmail too)');
    await fires(() => rule(swap(src, 'e.endsWith(d)', 'e.includes(d)')), 'substring instead of the domain end');
    return '3 domains, 9 real / invalid controls';
  });

  // ── U-02 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  await test('U-02 counts and list from the same rows; tests left out; capped → "Not available"', async () => {
    const rule = (coreSrc) => {
      const L = loader({}, { [CORE]: coreSrc });
      const C = L(CORE);
      const users = [
        user(1, at('not-a-test-account-1', GMAIL)),
        user(2, 'real.two@example.com', { last_sign_in_at: null }),
        user(3, 'qa@courage-library.test'),
        user(4, 'demo@example.test'),
        user(5, 'ops@couragelibrary.internal'),
        // RBAC-FIX R-A: user 6 is a team account through the team tables (the teamRolesOf map) — an app_metadata role
        // labels and grants nothing: user 1 carries app_metadata admin and must still count as a student
        user(6, at('not-a-test-account-2', GMAIL), { app_metadata: { role: 'staff' } }),
      ];
      users[0].app_metadata = { role: 'admin' };
      const team = new Map([[users[5].id, { isOwner: false, roleKeys: ['staff'] }]]);
      const pro = new Set([users[0].id, users[2].id]);
      const rows = users.map((u) => C.toStudentRow(u, { id: u.id, full_name: u.user_metadata.full_name, username: null }, pro, team));
      assert(rows[5].role === 'staff' && rows[0].role === 'student', 'the role label comes from the team map, never app_metadata');
      const v = C.buildStudentDirectory(rows, C.parseStudentQuery({}), NOW, false);
      assert(v.counts && v.counts.students === 2 && v.counts.onPro === 1 && v.counts.joinedThisWeek === 2 && v.counts.activeLast7Days === 1, `counts ${JSON.stringify(v.counts)}`);
      assert(v.rows.length === 3 && v.testHidden === 3 && !v.rows.some((r) => r.isTest), 'list hides the 3 test accounts');
      assert(v.rows.some((r) => r.email === at('not-a-test-account-1', GMAIL)), 'the real gmail account is shown');
      const all = C.buildStudentDirectory(rows, C.parseStudentQuery({ test: '1' }), NOW, false);
      assert(all.rows.length === 6 && all.testHidden === 0, '"Show test accounts" shows them');
      assert(JSON.stringify(all.counts) === JSON.stringify(v.counts), 'the checkbox never changes the counts');
      assert(C.buildStudentDirectory(rows, C.parseStudentQuery({}), NOW, true).counts === null, 'capped → null');
      const code_ = code(coreSrc);
      assert(/import \{ isTestAccount \} from "\.\/test-accounts";/.test(coreSrc) && /isTest: isTestAccount\(email\),/.test(code_), 'the row uses the one rule');
    };
    const src = read(CORE);
    rule(src);
    await fires(() => rule(swap(src, 'const real = rows.filter((r) => !r.isTest);', 'const real = rows;')), 'counts include test accounts');
    await fires(() => rule(swap(src, '(query.test || !r.isTest) &&', '')), 'list shows test accounts');
    await fires(() => rule(swap(src, 'counts: capped ? null : studentCounts(all, nowMs),', 'counts: studentCounts(all, nowMs),')), 'undercount when capped');
    // no second test-domain rule anywhere in the new code
    const others = [CORE, DIRECTORY, MANAGER, BROWSER, PANEL, STUDENT_ACTIONS, STUDENTS_PAGE, LIB_PRO, SUPPORT_PAGE, INBOX_SERVER];
    const second = (files) => files.filter((f) => /courage-library\.test|example\.test|couragelibrary\.internal|isQaIdentity|fn_admin_user_counts/.test(code(files === others ? read(f) : f)));
    assert(second(others).length === 0, `a second rule in ${second(others).join(', ')}`);
    await fires(() => assert(second([read(CORE) + '\nconst x = (e) => e.endsWith("@example.test");']).length === 0, 'second'), 'a second domain list');
    // one bounded scan feeds both: the page reads the directory once
    const page = code(read(STUDENTS_PAGE));
    // RBAC-FIX R-A: the admin guard names students.view_basic (a key the Staff preset lacks)
    assert(/await requireAdminPage\(\{ permission: "students\.view_basic", path: "\/admin\/students" \}\)/.test(page) && !STAFF.includes('students.view_basic') && (page.match(/loadStudentDirectory\(/g) || []).length === 1, 'one directory read after the admin guard');
    const dir = code(read(DIRECTORY));
    assert(/^import "server-only";/m.test(read(DIRECTORY)) && /for \(let p = 1; p <= MAX_SCAN_PAGES; p\+\+\)/.test(dir) && !/\.(insert|update|delete|upsert)\(/.test(dir), 'bounded, server-only, read-only scan');
    // RBAC-FIX R-A: team accounts come from the team tables; a failed team read fails the list (never shown as students)
    assert(/const team = await teamRolesOf\(scan\.users\.map\(\(u\) => u\.id\)\);/.test(dir) && /if \(team === null\) return null;/.test(dir) && /toStudentRow\(u, byId\.get\(u\.id\), pro, team\)/.test(dir), 'team accounts from teamRolesOf; a failed read → null');
    return 'counts 2/1/2/1, 3 hidden, capped → null; 4 controls';
  });

  // ── U-03 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  await test('U-03 Students: no Auth ID, no SYNCED, no role change; detail admin-only + read-only', async () => {
    const rule = (ui, act) => {
      for (const [f, s] of Object.entries(ui)) {
        const c = code(s);
        assert(!/Auth ID|SYNCED|Synced|Sync users|auth_id|syncUsers|setUserRole|updateUserRole|changeRole/i.test(c), `${f}: Auth ID / sync / role change`);
      }
      const a = code(act);
      // RBAC-FIX R-A: admin-only = both actions name students.view_basic, a key the Staff preset lacks
      assert(/^"use server";/.test(act.trim()) && (a.match(/await guardAdminAction\(\{ permission: "students\.view_basic" \}\);/g) || []).length === 2 && (a.match(/guardAdminAction\(/g) || []).length === 2 && !STAFF.includes('students.view_basic'), 'both student actions admin-only');
      assert(!/\.(insert|update|delete|upsert|rpc)\(|updateUserById|deleteUser/.test(a), 'student actions are read-only');
    };
    const ui = { [MANAGER]: read(MANAGER), [BROWSER]: read(BROWSER), [PANEL]: read(PANEL) };
    const act = read(STUDENT_ACTIONS);
    rule(ui, act);
    await fires(() => rule({ ...ui, [BROWSER]: ui[BROWSER] + '\nconst h = <th>Auth ID</th>;' }, act), 'Auth ID column');
    await fires(() => rule({ ...ui, [MANAGER]: ui[MANAGER] + '\nconst s = "SYNCED";' }, act), 'SYNCED');
    await fires(() => rule(ui, swap(act, 'await guardAdminAction({ permission: "students.view_basic" });', 'await guardAdminAction({ permission: "tickets.view" });')), 'staff reads a student');
    await fires(() => rule(ui, act + '\nexport async function x(sb) { await sb.from("user_profiles").update({ role: "admin" }); }'), 'a write');
    const m = code(ui[MANAGER]);
    assert(/<StudioPageHeader title="Students"/.test(ui[MANAGER]) && ['Students', 'Joined this week', 'Active in last 7 days', 'On Pro'].every((l) => m.includes(`"${l}"`)), 'H1 + 4 counts');
    return 'manager, browser, panel, 2 actions';
  });

  // ── U-04 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  await test('U-04 Library Pro: give and end-early run only from the in-page confirm (same actions)', async () => {
    const rule = (s, conf) => {
      const c = code(s);
      assert((c.match(/grantLibraryProAction\(/g) || []).length === 1 && (c.match(/revokeLibraryProAction\(/g) || []).length === 1, 'each action called once');
      const give = c.slice(c.lastIndexOf('<InlineConfirm', c.indexOf('grantLibraryProAction({')), c.indexOf('</InlineConfirm>', c.indexOf('grantLibraryProAction({')));
      assert(give.includes('grantLibraryProAction({ userId: member.id, validUntil: until })') && /trigger=\{until \? `Give Pro until \$\{dayLong\(until\)\}…` : "Give Pro…"\}/.test(give), 'give is inside the "Give Pro until <date>…" confirm');
      assert((c.match(/endEarly\(/g) || []).length === 1 && /const endEarly = async \(g: LibraryGrantView\) => \{/.test(c) && /onConfirm=\{\(\) => endEarly\(g\)\}/.test(c) && /trigger="End early…"/.test(c), 'end early only from its confirm');
      assert(/import \{ grantLibraryProAction, revokeLibraryProAction \} from "@\/app\/\(site\)\/admin\/pro-library\/actions";/.test(s), 'the same actions');
      const k = code(conf);
      assert(/const short = reason \? text\.trim\(\)\.length < reason\.min : false;/.test(k) && /disabled=\{busy \|\| short\}/.test(k), 'confirm disabled while the reason is short');
      assert((k.match(/onConfirm\(/g) || []).length === 1, 'onConfirm runs from the one Confirm button');
    };
    const s = read(LIB_PRO);
    const conf = read(CONFIRM);
    rule(s, conf);
    await fires(() => rule(s + '\nconst b = <button onClick={() => grantLibraryProAction({ userId: "x", validUntil: "y" })}>Give</button>;', conf), 'a direct give button');
    await fires(() => rule(swap(s, 'onConfirm={() => endEarly(g)}', 'onConfirm={async () => null} onClick={() => endEarly(g)}'), conf), 'end early without the confirm');
    await fires(() => rule(s, swap(conf, 'disabled={busy || short}', 'disabled={busy}')), 'reason not required');
    return 'give + end early behind InlineConfirm';
  });

  // ── U-05 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  await test('U-05 one inbox layout for tickets, reports and flags (counts, waiting line, "Nothing waiting")', async () => {
    const rule = (m, layout, inbox) => {
      for (const [f, kind] of [[TICKETS, 'tickets'], [REPORTS, 'reports'], [FLAGS, 'flags']]) {
        const c = code(m[f]);
        assert(c.includes('import { InboxLayout } from "@/components/admin/inbox/inbox-layout";') && c.includes(`<InboxLayout\n      kind="${kind}"`), `${f}: InboxLayout kind ${kind}`);
        assert(!/<h1|Community Discussion Moderation|Moderation Items Listed|StudioPageHeader|ShieldAlert/.test(c), `${f}: own title / old moderation header`);
      }
      const l = code(layout);
      assert(/chipCounts\(kind, items\.map\(statusOf\)\)/.test(l) && /<WaitingLine kind=\{kind\} waiting=\{waiting\} \/>/.test(l) && l.includes('"Nothing waiting"'), 'layout: chip counts, waiting line, empty state');
      assert((layout.match(/<StudioPageHeader title="Reports & support"/g) || []).length === 1 && !/<h1\b/.test(layout), 'one H1 (ADMIN-CONSISTENCY-1: the shared header)');
      const I = loader({}, { [INBOX]: inbox })(INBOX);
      const t = Object.fromEntries(I.CHIPS.tickets.map((c) => [c.label, [...c.statuses].join('+')]));
      assert(JSON.stringify(t) === JSON.stringify({ Open: 'OPEN+IN_PROGRESS', Answered: 'RESOLVED', Closed: 'CLOSED' }), `ticket tabs ${JSON.stringify(t)}`);
      const counts = I.chipCounts('tickets', ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED', 'OPEN']);
      assert(counts.open === 3 && counts.answered === 1 && counts.closed === 1, `chip counts ${JSON.stringify(counts)}`);
      assert(!/Waiting for student/.test(inbox), 'no "Waiting for student"');
      assert(JSON.stringify([...I.WAITING_STATUSES.flags]) === '["PENDING"]' && JSON.stringify([...I.WAITING_STATUSES.reports]) === '["OPEN","UNDER_REVIEW"]', 'waiting statuses');
    };
    const m = { [TICKETS]: read(TICKETS), [REPORTS]: read(REPORTS), [FLAGS]: read(FLAGS) };
    const layout = read(LAYOUT);
    const inbox = read(INBOX);
    rule(m, layout, inbox);
    await fires(() => rule({ ...m, [FLAGS]: m[FLAGS] + '\nconst t = <h2>Community Discussion Moderation</h2>;' }, layout, inbox), 'old moderation title');
    await fires(() => rule({ ...m, [REPORTS]: swap(m[REPORTS], 'kind="reports"', 'kind="flags"') }, layout, inbox), 'wrong / no layout');
    await fires(() => rule(m, swap(layout, '<WaitingLine kind={kind} waiting={waiting} />', ''), inbox), 'no waiting counts');
    await fires(() => rule(m, layout, swap(inbox, '["OPEN", "IN_PROGRESS"]', '["OPEN"]')), 'In progress outside Open');
    // the decisions stay the existing actions
    assert((code(m[TICKETS]).match(/updateTicketAction\(/g) || []).length >= 1 && !/supabase|\.from\(/.test(code(m[TICKETS])), 'tickets: updateTicketAction only');
    assert(/const r = await resolveCommunityFlagAction\(flagId, status\);/.test(m[FLAGS]) && /role="status"/.test(m[FLAGS]), 'flags: resolveCommunityFlagAction');
    assert(/fetch\("\/api\/admin\/reports\/update-status"/.test(m[REPORTS]), 'reports: the same route');
    return '3 managers, 4 controls';
  });

  // ── U-06 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  await test('U-06 Dismiss needs a reason: route 400 on empty / short, other statuses unchanged, page requires it', async () => {
    const run = async (routeSrc, body) => {
      const calls = [];
      const stubs = {
        'next/server': { NextResponse: { json: (b, init) => ({ body: b, status: (init && init.status) || 200 }) } },
        '@/lib/auth/require-admin': { guardAdminRoute: async () => ({ ok: true }) },
        '@/services/admin.service': { AdminService: { updateQuestionReportStatus: async (...a) => (calls.push(a), true) } },
      };
      const { POST } = loader(stubs, { [ROUTE]: routeSrc })(ROUTE);
      const res = await POST({ json: async () => body });
      return { status: res.status, calls };
    };
    const rule = async (routeSrc) => {
      for (const notes of [undefined, '', '   ', 'abc', '  ab  ', 42]) {
        const r = await run(routeSrc, { reportId: 'r1', status: 'REJECTED', resolutionNotes: notes });
        assert(r.status === 400 && r.calls.length === 0, `REJECTED with ${JSON.stringify(notes)} → ${r.status}, ${r.calls.length} calls`);
      }
      const ok = await run(routeSrc, { reportId: 'r1', status: 'REJECTED', resolutionNotes: 'Not an error in the question.' });
      assert(ok.status === 200 && ok.calls.length === 1, 'REJECTED with a reason saves');
      for (const status of ['VERIFIED', 'RESOLVED', 'UNDER_REVIEW', 'OPEN']) {
        const r = await run(routeSrc, { reportId: 'r1', status });
        assert(r.status === 200 && r.calls.length === 1, `${status} without a note is unchanged`);
      }
      const r = await run(routeSrc, { status: 'REJECTED', resolutionNotes: 'long enough' });
      assert(r.status === 400 && r.calls.length === 0, 'missing fields still 400');
      const g = code(routeSrc);
      assert(g.indexOf('await guardAdminRoute()') < g.indexOf('await req.json()'), 'guard first');
    };
    const src = read(ROUTE);
    await rule(src);
    await fires(() => rule(swap(src, 'if (status === "REJECTED" && !validDismissReason(resolutionNotes)) {', 'if (false) {')), 'no reason check');
    await fires(() => rule(swap(src, 'if (status === "REJECTED" && !validDismissReason(resolutionNotes)) {', 'if (!validDismissReason(resolutionNotes)) {')), 'other statuses changed');
    const I = loader()(INBOX);
    assert(I.DISMISS_REASON_MIN === 5 && I.validDismissReason('Duplicate') && !I.validDismissReason('dup ') && !I.validDismissReason(null), 'validDismissReason');
    const p = code(read(REPORTS));
    assert(/reason=\{\{ label: "Why is it dismissed\?", min: DISMISS_REASON_MIN \}\}/.test(p) && /onConfirm=\{\(reason\) => send\("REJECTED", reason\)\}/.test(p), 'page: the Dismiss confirm requires the reason');
    assert((p.match(/"REJECTED"/g) || []).length >= 1 && !/send\("REJECTED", (note|"")\)/.test(p), 'REJECTED only with the reason');
    return 'REJECTED: 6 refused, 1 saved; 4 other statuses unchanged; 2 controls';
  });

  // ── U-07 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  await test('U-07 privacy decided on the server: e-mails / Students links / reports / CSV admin-only', async () => {
    const rule = (sp, rp, fp, srv, fb, list) => {
      const s = code(sp);
      // RBAC-FIX R-A: staff + admin = a key the Staff preset holds; admin-only = a key it lacks (decided by ctx.can on the server)
      const staffKey = (k) => STAFF.includes(k);
      assert(staffKey('tickets.view') && staffKey('moderation.act') && staffKey('feedback.view') && !staffKey('students.view_basic') && !staffKey('question_reports.manage'), 'preset split: tickets / flags / feedback staff, e-mails / reports admin-only');
      assert(/const ctx = await requireAdminPage\(\{ permission: "tickets\.view", path: "\/admin\/support" \}\);/.test(s) && /const isAdmin = ctx\.can\("students\.view_basic"\);/.test(s) && /const canReports = ctx\.can\("question_reports\.manage"\);/.test(s) && /loadWaitingCounts\(canReports\)/.test(s), 'support: staff + admin, e-mails / report counts from the guard');
      assert(/if \(isAdmin && ids\.length\) \{/.test(s) && /student: t\.user_id \? \{ id: isAdmin \? t\.user_id : null, name: names\.get\(t\.user_id\) \?\? "A student", email: isAdmin \? \(emails\.get\(t\.user_id\) \?\? null\) : null \} : null,/.test(s), 'support: e-mail + Students link only for an admin');
      assert(/await requireAdminPage\(\{ permission: "question_reports\.manage", path: "\/admin\/support\/question-reports" \}\);/.test(code(rp)) && !/allowStaff/.test(code(rp)), 'question reports admin-only');
      assert(/requireAdminPage\(\{ permission: "moderation\.act", path: "\/admin\/support\/flags" \}\)/.test(code(fp)) && /loadWaitingCounts\(ctx\.can\("question_reports\.manage"\)\)/.test(code(fp)), 'flags: staff + admin; reports count admin-only');
      assert(/isAdmin \? count\("question_errata_reports"/.test(code(srv)) && /^import "server-only";/m.test(srv), 'waiting counts: reports only for an admin');
      assert(/canDownload=\{ctx\.can\("students\.view_basic"\)\}/.test(code(fb)) && /\{canDownload && rows\.length > 0 && \(/.test(code(list)), 'CSV admin-only');
    };
    const a = [read(SUPPORT_PAGE), read(REPORTS_PAGE), read(FLAGS_PAGE), read(INBOX_SERVER), read(FB_PAGE), read(FB_LIST)];
    rule(...a);
    await fires(() => rule(swap(a[0], 'email: isAdmin ? (emails.get(t.user_id) ?? null) : null', 'email: emails.get(t.user_id) ?? null'), ...a.slice(1)), 'e-mail to staff');
    await fires(() => rule(a[0], swap(a[1], 'requireAdminPage({ permission: "question_reports.manage", path: "/admin/support/question-reports" })', 'requireAdminPage({ permission: "tickets.view", path: "/admin/support/question-reports" })'), ...a.slice(2)), 'reports to staff');
    await fires(() => rule(...a.slice(0, 4), swap(a[4], 'canDownload={ctx.can("students.view_basic")}', 'canDownload={true}'), a[5]), 'CSV to staff');
    await fires(() => rule(...a.slice(0, 4), swap(a[4], 'canDownload={ctx.can("students.view_basic")}', 'canDownload={ctx.can("feedback.view")}'), a[5]), 'CSV on a staff key');
    await fires(() => rule(swap(a[0], 'const isAdmin = ctx.can("students.view_basic");', 'const isAdmin = ctx.can("tickets.view");'), ...a.slice(1)), 'e-mails on a staff key');
    await fires(() => rule(...a.slice(0, 3), swap(a[3], 'isAdmin ? count("question_errata_reports"', 'true ? count("question_errata_reports"'), ...a.slice(4)), 'reports count to staff');
    return '6 controls';
  });

  // ── U-08 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  await test('U-08 Feedback: read-only, existing sources only, no amber, Show / View filters, safe CSV', async () => {
    const files = [FB_PAGE, FB_DASH, FB_LIST, FB_BAR, FB_VIEW];
    const rule = (src) => {
      for (const f of files) {
        const c = code(src[f]);
        assert(!/"use server"|\.(insert|update|delete|upsert|rpc)\(|method="post"|action=\{/i.test(c), `${f}: a write`);
        assert(!/amber|yellow|★|☆|StarIcon|\bStar\b/.test(c), `${f}: amber / stars`);
        assert(!/device_hash|ip_hash|user_id|\.ref\b(?!\))/.test(c.replace(/sourceOf\(r\.ref\)|ref: string \| null|r\.ref\)/g, '')), `${f}: a hash / id`);
      }
      assert(/<StudioPageHeader title="Feedback"/.test(src[FB_DASH]) && !/Expo feedback/.test(code(src[FB_DASH]) + code(src[FB_PAGE])), 'heading "Feedback"');
      const mig = read('supabase/migrations/20261204000156_visitor_feedback.sql').match(/source\s+text\s+NOT NULL CHECK \(source IN \(([^)]*)\)\)/);
      const allowed = mig[1].split(',').map((x) => x.trim().replace(/'/g, ''));
      const V = loader({}, { [FB_VIEW]: src[FB_VIEW] })(FB_VIEW);
      assert(V.FEEDBACK_ORIGINS.every((o) => allowed.includes(o.dbSource)) && V.FEEDBACK_ORIGINS.length === allowed.length, `sources ${V.FEEDBACK_ORIGINS.map((o) => o.dbSource)} vs ${allowed}`);
      assert(V.EXPO_FEEDBACK_SOURCE === read('lib/expo/feedback.ts').match(/export const EXPO_FEEDBACK_SOURCE = "([^"]+)";/)[1], 'one source value');
      const F = loader()(FB_FILTER);
      assert(Object.values(F.FEEDBACK_VIEWS).every((s) => allowed.includes(s)), 'views ⊆ the CHECK');
      const rows = [
        { created_at: '2026-12-07T05:00:00Z', source: 'ainexus-2026', ref: 'ainexus', rating: 5, comment: 'Great', visitor_role: 'STUDENT', liked: null, would_use: 'YES' },
        { created_at: '2026-12-07T06:00:00Z', source: 'ainexus-2026', ref: 'booth', rating: 2, comment: '  ', visitor_role: 'JUDGE', liked: null, would_use: 'NO' },
        { created_at: '2026-12-07T07:00:00Z', source: 'ainexus-2026', ref: null, rating: 1, comment: '=cmd()', visitor_role: 'FACULTY', liked: null, would_use: 'NO' },
      ];
      const f = (sp) => F.applyFeedbackFilter(rows, F.parseFeedbackFilter(sp)).length;
      assert(f({}) === 3 && f({ show: 'comment' }) === 2 && f({ show: 'low' }) === 2 && f({ view: 'expo' }) === 3, 'show / view');
      assert(F.parseFeedbackFilter({ show: 'x' }).ignored && F.parseFeedbackFilter({ view: 'other' }).ignored, 'unknown values ignored');
      assert(F.feedbackHref({ show: 'low', view: 'expo' }) === '/admin/feedback?view=expo&show=low', 'href');
      assert(!V.whenChips(NOW, false).some((c) => c.from === '2026-12-07' && c.to === '2026-12-07') && V.whenChips(NOW, true).some((c) => c.label === 'Mon 7 Dec (expo day)'), 'expo-day chip only for the Expo');
      const csv = V.feedbackCsv(rows, { role: (x) => x, liked: (x) => x || '', wouldUse: (x) => x });
      assert(csv.split(/\r?\n/)[0] === 'Date (IST),Source,Came from,Role,Rating,Impressed most by,Would use,Comment' && csv.includes(`"'=cmd()"`) && !/ainexus-2026|hash/.test(csv), 'CSV columns, formula-safe, labels only');
    };
    const src = Object.fromEntries(files.map((f) => [f, read(f)]));
    rule(src);
    await fires(() => rule({ ...src, [FB_DASH]: src[FB_DASH] + '\nconst s = <span className="text-amber-500">★</span>;' }), 'amber stars');
    await fires(() => rule({ ...src, [FB_VIEW]: swap(src[FB_VIEW], '[{ key: "expo", label: "Expo · AI NEXUS 2026", dbSource: EXPO_FEEDBACK_SOURCE }]', '[{ key: "expo", label: "Expo · AI NEXUS 2026", dbSource: EXPO_FEEDBACK_SOURCE }, { key: "app", label: "In the app", dbSource: "app" }]') }), 'an invented source');
    await fires(() => rule({ ...src, [FB_LIST]: src[FB_LIST] + '\nexport async function del(sb) { await sb.from("visitor_feedback").delete(); }' }), 'a write');
    await fires(() => rule({ ...src, [FB_DASH]: swap(src[FB_DASH], '<StudioPageHeader title="Feedback"', '<StudioPageHeader title="Expo feedback"') }), 'old heading');
    // FEEDBACK-FILTER: one GET form, links otherwise
    const bar = code(src[FB_BAR]);
    assert((bar.match(/<form /g) || []).length === 1 && /<form method="get"/.test(bar), 'one GET form');
    return '1 source (= the CHECK), 4 controls';
  });

  // ── U-09 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  await test('U-09 rules not changed (byte pins): QA identity, payments, migrations, grant / ticket / flag / report actions, nav', async () => {
    const PINS = {
      'lib/qa/fixtures.ts': 'dc5a0b0ed017beb8',
      'lib/payments/pro-flows.ts': '8b2732d6a721c6c5', // PAY-1 P1 (owner, 21 Dec 2026): re-pinned — the Exam Pass cycle and the confirmed amount (PRICE_CHANGED); the QA test-mode guard unchanged
      'supabase/migrations/20261118000149_pay1_b4_payment_robustness.sql': 'da824c5c0785cb71',
      'supabase/migrations/20261203000152_admin_qa_exclude_user_counts.sql': '25ffd9918635fd5a',
      'supabase/migrations/20261210000167_security_hardening.sql': '3f642f740b60d6aa',
      'app/(site)/admin/pro-library/actions.ts': '30ee6c76bce725d0', // RBAC-FIX R-A: re-pinned (guard names its permission: pro.grant, owner-only)
      'app/(site)/help/tickets/actions.ts': 'b6c02aa0e396abc6', // RBAC-FIX R-A: re-pinned (guard names its permission: tickets.reply)
      'lib/community/moderation.ts': '133603a7abbb81b0',
      // nav.ts is not this lane's (sidebar labels belong to ADMIN-UX-16): the pin is main's file at this lane's base. Re-pinned
      // 226edd31… → dee25e37… on the rebase onto 6dc285b0 (ADMIN-UX-11 changed the Questions tabs; this lane's diff has no
      // nav.ts change). The lane that owns nav.ts re-pins it in its own change.
      // ADMIN-UX-12 (owner D3): dee25e37… → c6cc82a8… — the Mock tests tabs become "Mock tests" · "Patterns" (Sections tab
      // removed); no other nav.ts line changed.
      // ADMIN-UX-16: c6cc82a8… → 9bbe65ca… (the lane that owns nav.ts: sidebar labels, icons, badges, Settings tabs; same meaning:
      // this lane still does not change nav.ts, and any other edit to it still fails here).
      // ADMIN-UX-9: 9bbe65ca… → d0f412d5… (owner-approved: the Lessons item's Legacy tab removed; ADMIN_ONLY_ROUTES unchanged;
      // same meaning: ADMIN-UX-13 still does not change nav.ts), on its rebase onto ff00b3b3.
      // BULK-IMPORTER-2: d0f412d5… → 71c1f6f0… (owner #6: the Add questions tab gets a path-only sub-page, Bulk importer —
      // NavTab.pages; ADMIN_ONLY_ROUTES and every other line unchanged; NAV-IA-1 N-8 proves the paths). Same meaning here.
      // ADMIN-UX-17: 71c1f6f0… → 23e77bf4… (decision 160: the Exams tab gets a path-only sub-page, Exam — NavTab.pages; every
      // other line unchanged; NAV-IA-1 N-8 proves the path). Same meaning here.
      // RBAC-FIX R-A: 23e77bf4… → 24a5b215… re-pinned (guard names its permission: access → permission keys, ADMIN_ONLY_ROUTES
      // → ROUTE_PERMISSIONS, visibleNav(can, …); labels / hrefs / tabs unchanged; gate RBAC-RA checks keys vs page files)
      // RBAC-RB: 24a5b215… → 14d6f8fe… (owner brief 20 Dec 2026: the Settings item gets the owner-only tab Team & roles
      // (/admin/team, roles.manage) + its ROUTE_PERMISSIONS line; every other line unchanged). Same meaning here.
      // RBAC-RB follow-up: 14d6f8fe… → e3bbd77920e86759… (owner 23 Dec 2026: Settings becomes a labelled group of direct items — no tab
      // row; 5 new icon keys; the two PAYMENTS pages ride as Free & Pro tabs; keys / hrefs / ROUTE_PERMISSIONS unchanged;
      // gates ADMIN-UX-16 U16-01..05 + NAV-IA-1 N-6). Same meaning here.
      // CA-8.2: e3bbd779… → 9425aa04… (owner named OK 31 Dec 2026: Current affairs gets the tabs Studio + Review, both
      // current_affairs.edit, + the ROUTE_PERMISSIONS line for /admin/current-affairs/review; every other line unchanged).
      'lib/admin/nav.ts': '9425aa0455ce6f51',
    };
    const slice = (s, start, end) => {
      const i = s.indexOf(start);
      assert(i >= 0, `anchor ${start}`);
      return s.slice(i, s.indexOf(end, i) + end.length);
    };
    const rule = (get) => {
      for (const [f, h] of Object.entries(PINS)) assert(sha(get(f)) === h, `${f} changed`);
      assert(sha(slice(get('app/(site)/admin/actions.ts'), 'export async function resolveCommunityFlagAction(', '\n}\n')) === '5efe169f14a59d59', 'resolveCommunityFlagAction changed'); // RBAC-FIX R-A: re-pinned (guard names its permission: moderation.act)
      assert(sha(slice(get('services/admin.service.ts'), '  static async updateQuestionReportStatus(', '\n  }\n')) === 'ac65931cf560b4db', 'updateQuestionReportStatus changed');
    };
    rule(read);
    await fires(() => rule((f) => (f === 'lib/qa/fixtures.ts' ? read(f) + ' ' : read(f))), 'isQaIdentity edited');
    await fires(() => rule((f) => (f === 'app/(site)/admin/actions.ts' ? read(f).replace('export async function resolveCommunityFlagAction(', 'export async function resolveCommunityFlagAction( ') : read(f))), 'flag action edited');
    const migs = fs.readdirSync(path.join(ROOT, 'supabase/migrations'));
    assert(!migs.some((m) => /admin_ux_?13|test_account/i.test(m)), 'no migration');
    return `${Object.keys(PINS).length + 2} pins, no migration`;
  });

  // ── U-10 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  await test('U-10 the screenshot fixture: fixture builds only, 404 on production, invented rows, no reads', async () => {
    const rule = (p, scr, has) => {
      assert(/if \(process\.env\.APP_ENV === "production" \|\| process\.env\.EXAM_UX_FIXTURE !== "1"\) notFound\(\);/.test(p), 'the production / flag 404');
      for (const s of [p, scr]) {
        assert(!/supabase|@\/services\/|server-only|fetch\(|\.server"/i.test(code(s)), 'no server read');
        const mails = code(s).match(/[\w.+-]+@[\w.-]+\.[a-z]+/gi) || [];
        assert(mails.every((m) => /@(example\.com|courage-library\.test|example\.test|couragelibrary\.internal)$/i.test(m)), `a real-looking e-mail: ${mails.filter((m) => !/@(example\.com|courage-library\.test|example\.test|couragelibrary\.internal)$/i.test(m))}`);
      }
      assert(has('app/(admin-ux13-fixture)/layout.fixture.tsx') && !has('app/(admin-ux13-fixture)/layout.tsx') && !has(`${FX_DIR}/page.tsx`), 'fixture-only extensions');
      assert(/EXAM_UX_FIXTURE === "1" \? \["fixture\.tsx"\]/.test(read('next.config.ts')), 'pageExtensions gate');
    };
    const p = read(`${FX_DIR}/page.fixture.tsx`);
    const scr = read(`${FX_DIR}/screens.fixture.tsx`);
    rule(p, scr, exists);
    await fires(() => rule(swap(p, 'process.env.APP_ENV === "production" || ', ''), scr, exists), 'no production 404');
    await fires(() => rule(p, scr + '\nimport { loadStudentRows } from "@/lib/admin/students-directory.server";', exists), 'a server read');
    await fires(() => rule(p, scr + `\nconst e = "${at('someone', GMAIL)}";`, exists), 'a real e-mail');
    await fires(() => rule(p, scr, (rel) => rel.endsWith('layout.tsx') || exists(rel)), 'a plain layout.tsx');
    return 'fixture-only';
  });

  // ── U-10b ────────────────────────────────────────────────────────────────────────────────────────────────────────
  await test('U-10b the fixture, executed: 404 on production / outside fixture builds; its screens make no DB read', async () => {
    const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
    const files = walk('app/(admin-ux13-fixture)');
    assert(files.length >= 4 && files.every((f) => /\.fixture\.tsx?$/.test(f)), `fixture files: ${files.join(', ')}`);
    // the real pages never pass a fixture loader; the defaults are the guarded actions
    assert(!/\b(load|search)=/.test(read(STUDENTS_PAGE) + read('app/(site)/admin/students/library-pro/page.tsx')), 'a real page passes a fixture loader');
    assert(/load = getStudentDetailAction as DetailLoader/.test(read(BROWSER)) && /search = searchMembersAction as MemberSearch,/.test(read(LIB_PRO)), 'the default loaders are not the guarded actions');
    const NOTFOUND = new Error('NEXT_NOT_FOUND');
    const calls = [];
    const action = (name) => async (...a) => (calls.push(name), { ok: false, success: false, error: 'stub' });
    const dbTrap = new Proxy({}, { get: () => { throw new Error('a DB client was loaded by the fixture'); } });
    const stubs = {
      'next/navigation': { notFound: () => { throw NOTFOUND; }, useRouter: () => ({ replace() {}, push() {}, refresh() {} }), usePathname: () => '/dev/admin-ux13-fixture', useSearchParams: () => new URLSearchParams() },
      '@/app/(site)/admin/students/actions': { getStudentDetailAction: action('getStudentDetailAction'), searchMembersAction: action('searchMembersAction') },
      '@/app/(site)/admin/pro-library/actions': { grantLibraryProAction: action('grant'), revokeLibraryProAction: action('revoke') },
      '@/app/(site)/help/tickets/actions': { updateTicketAction: action('updateTicketAction') },
      '@/app/(site)/admin/actions': { resolveCommunityFlagAction: action('resolveCommunityFlagAction') },
      '@/lib/supabase/server': dbTrap, '@/lib/supabase/client': dbTrap, '@supabase/supabase-js': dbTrap, '@supabase/ssr': dbTrap, 'server-only': dbTrap,
    };
    const run = async (pageSrc, env, sp) => {
      const saved = { v: process.env.APP_ENV, f: process.env.EXAM_UX_FIXTURE };
      Object.assign(process.env, env);
      for (const k of Object.keys(env)) if (env[k] === undefined) delete process.env[k];
      try {
        const Page = loader(stubs, { [`${FX_DIR}/page.fixture.tsx`]: pageSrc })(`${FX_DIR}/page.fixture.tsx`).default;
        return await Page({ searchParams: Promise.resolve(sp) });
      } finally {
        if (saved.v === undefined) delete process.env.APP_ENV; else process.env.APP_ENV = saved.v;
        if (saved.f === undefined) delete process.env.EXAM_UX_FIXTURE; else process.env.EXAM_UX_FIXTURE = saved.f;
      }
    };
    const rule = async (pageSrc) => {
      for (const env of [{ APP_ENV: 'production', EXAM_UX_FIXTURE: '1' }, { APP_ENV: undefined, EXAM_UX_FIXTURE: undefined }, { APP_ENV: 'preview', EXAM_UX_FIXTURE: '0' }]) {
        let thrown = null;
        try {
          await run(pageSrc, env, {});
        } catch (e) {
          thrown = e;
        }
        assert(thrown === NOTFOUND, `not a 404 with ${JSON.stringify(env)}`);
      }
      const { renderToStaticMarkup } = require('react-dom/server');
      for (const screen of ['students', 'library-pro', 'tickets', 'reports', 'flags', 'inbox-empty', 'feedback', 'feedback-expo']) {
        const el = await run(pageSrc, { APP_ENV: undefined, EXAM_UX_FIXTURE: '1' }, { screen, open: '1' });
        const html = renderToStaticMarkup(el);
        assert(html.length > 500, `${screen}: nothing rendered`);
      }
      assert(calls.length === 0, `the fixture called real actions while rendering: ${calls.join(', ')}`);
    };
    const p = read(`${FX_DIR}/page.fixture.tsx`);
    await rule(p);
    await fires(() => rule(swap(p, 'process.env.APP_ENV === "production" || ', '')), 'no production 404');
    await fires(() => rule(swap(p, 'import { notFound } from "next/navigation";', 'import { notFound } from "next/navigation";\nimport { createAdminServerSupabaseClient } from "@/lib/supabase/server";\nconst _db = createAdminServerSupabaseClient;')), 'a DB client in the fixture');
    return `${files.length} fixture files; 3 environments → 404; 8 screens rendered, 0 actions, 0 DB clients`;
  });

  // ── U-11 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  await test('U-11 isProEntitlement = fn_has_pro clause by clause (the ONE app-side Pro rule, exported)', async () => {
    const MIG = 'supabase/migrations/20261026000114_f9_pricing_functions.sql';
    const defs = fs.readdirSync(path.join(ROOT, 'supabase/migrations')).filter((f) => f.endsWith('.sql') && /CREATE OR REPLACE FUNCTION public\.fn_has_pro\(/.test(read(`supabase/migrations/${f}`)));
    assert(defs.length === 1 && defs[0] === path.basename(MIG), `fn_has_pro defined in ${defs.join(', ')} — re-check U-11 against the new definition`);
    const sql = read(MIG).match(/CREATE OR REPLACE FUNCTION public\.fn_has_pro\([\s\S]*?\$\$;/)[0];
    const CLAUSES = ["e.entitlement_type IN ('PRO_SUBSCRIPTION', 'PROMOTIONAL_PASS')", 'AND e.is_active AND e.revoked_at IS NULL', 'AND e.starts_at <= pg_catalog.now()', 'AND (e.expires_at IS NULL OR e.expires_at > pg_catalog.now()));'];
    for (const c of CLAUSES) assert(sql.includes(c), `fn_has_pro clause changed: ${c}`);
    const T = (o = {}) => ({ user_id: 'u', entitlement_type: 'PRO_SUBSCRIPTION', is_active: true, revoked_at: null, starts_at: new Date(NOW - 1000).toISOString(), expires_at: new Date(NOW + 1000).toISOString(), ...o });
    const iso = (ms) => new Date(ms).toISOString();
    // [entitlement, fn_has_pro's answer] — one row per SQL clause, both sides of each boundary
    const CASES = [
      [T(), true],
      [T({ entitlement_type: 'PROMOTIONAL_PASS' }), true],
      [T({ entitlement_type: 'FREE' }), false],
      [T({ entitlement_type: 'COURSE' }), false],
      [T({ is_active: false }), false],
      [T({ revoked_at: iso(NOW - 5) }), false],
      [T({ starts_at: iso(NOW) }), true],
      [T({ starts_at: iso(NOW + 1) }), false],
      [T({ expires_at: null }), true],
      [T({ expires_at: iso(NOW) }), false],
      [T({ expires_at: iso(NOW + 1) }), true],
      [T({ expires_at: iso(NOW - 1) }), false],
    ];
    const rule = (coreSrc) => {
      assert(/export function isProEntitlement\(e: EntitlementLike, nowMs: number\): boolean \{/.test(coreSrc), 'isProEntitlement is not exported');
      const { isProEntitlement } = loader({}, { [CORE]: coreSrc })(CORE);
      CASES.forEach(([e, want], i) => assert(isProEntitlement(e, NOW) === want, `case ${i + 1} ${JSON.stringify(e)} → ${!want}, fn_has_pro says ${want}`));
    };
    const src = read(CORE);
    rule(src);
    await fires(() => rule(swap(src, '    !e.revoked_at &&\n', '')), 'revoked ignored');
    await fires(() => rule(swap(src, 'Date.parse(e.starts_at) <= nowMs', 'Date.parse(e.starts_at) < nowMs')), 'start boundary');
    await fires(() => rule(swap(src, 'Date.parse(e.expires_at) > nowMs', 'Date.parse(e.expires_at) >= nowMs')), 'end boundary');
    await fires(() => rule(swap(src, ' || e.entitlement_type === "PROMOTIONAL_PASS"', '')), 'promotional pass dropped');
    assert(sha(sql) === '82ffcf9f4c33e7cb', `fn_has_pro body changed (sha ${sha(sql)})`);
    return `${CASES.length} cases = fn_has_pro; 4 controls`;
  });

  // ── U-12 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  await test('U-12 no second copy of the Pro rule in the app (Library Pro uses isProEntitlement too)', async () => {
    const walk = (d) => (fs.existsSync(path.join(ROOT, d)) ? fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : /\.(ts|tsx)$/.test(e.name) ? [`${d}/${e.name}`] : [])) : []);
    const SHAPE = /\bis_active\b[^\n;]*&&[^\n;]*\brevoked_at\b|\brevoked_at\b[^\n;]*&&[^\n;]*\bis_active\b|entitlement_type === "PROMOTIONAL_PASS"/;
    const rule = (files) => {
      const hits = files.filter(([f, s]) => f !== CORE && SHAPE.test(code(s))).map(([f]) => f);
      assert(hits.length === 0, `a second Pro rule: ${hits.join(', ')}`);
      const lp = files.find(([f]) => f === 'app/(site)/admin/students/library-pro/page.tsx')[1];
      assert(/active: isProEntitlement\(g, now\),/.test(lp), 'Library Pro grants: Active is not isProEntitlement');
    };
    const files = ['app', 'lib', 'components', 'services'].flatMap(walk).map((f) => [f, read(f)]);
    rule(files);
    const LP = 'app/(site)/admin/students/library-pro/page.tsx';
    await fires(() => rule(files.map(([f, s]) => [f, f === LP ? swap(s, 'active: isProEntitlement(g, now),', 'active: g.is_active && !g.revoked_at && (!g.expires_at || new Date(g.expires_at).getTime() > now),') : s])), 'the old Library Pro copy');
    return `${files.length} files`;
  });

  console.log(`\nADMIN-UX-13: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
