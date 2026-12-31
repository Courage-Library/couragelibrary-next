/**
 * COURAGE LIBRARY — SEC-1C ADMIN PAGE AUTHORIZATION TEST SUITE (layouts are not security boundaries)
 *
 * Part 1  static: every app/(site)/admin/**\/page.tsx (and layout, generateMetadata) calls requireAdminPage as
 *         its first awaited call, before any data fetch; admin-only pages never pass allowStaff; every
 *         page is force-dynamic; no client page.tsx; middleware redirects anonymous /admin page
 *         requests and makes no role decision; no data-fetching server component in components/admin.
 * Part 2  guard unit: requireAdminPage + sanitizeAdminNext (anonymous → login redirect with a safe
 *         `next`; student / user_metadata-only admin / staff-on-admin-page → notFound; allowed roles).
 * Part 3  page execution: EVERY admin page is executed with recording mocks as anonymous, student,
 *         user_metadata.role='admin' and (admin-only pages) staff → denied before ANY service/DB call.
 * Part 4  (--live [baseUrl]) every /admin/* path over HTTP as anonymous, qa-student, qa-staff, qa-admin
 *         (permanent QA identities, sign-in only) + payload scanner (no PII values are printed).
 *
 * Run: node scripts/test_sec1c_admin_pages.cjs [--live [http://localhost:3100 | https://…]]
 */

const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);

// R-M MFA-PIN (owner 2026-12-21, option 1): the mock parts model team sessions with scripts/lib/rbac-access-fixture.cjs
// (default AAL1). A runner with ADMIN_MFA_REQUIRED=true (dispatch admin_mfa=true) would force MFA on for those fake
// sessions and turn every "allowed" check into an MFA refusal, so this process clears the env for the mock parts.
// The MFA path keeps its own explicit checks (U-08b, U-08c), and the runner's value is RESTORED before the live part,
// which uses the real QA sessions (AAL2 when the TOTP secrets are set).
const RUNNER_ADMIN_MFA = process.env.ADMIN_MFA_REQUIRED;
delete process.env.ADMIN_MFA_REQUIRED;
const restoreRunnerMfaEnv = () => { if (RUNNER_ADMIN_MFA === undefined) delete process.env.ADMIN_MFA_REQUIRED; else process.env.ADMIN_MFA_REQUIRED = RUNNER_ADMIN_MFA; };
const withForcedMfaEnv = async (fn) => { process.env.ADMIN_MFA_REQUIRED = 'true'; try { return await fn(); } finally { delete process.env.ADMIN_MFA_REQUIRED; } };
const LIVE = argv.includes('--live');
const LIVE_BASE = (LIVE && argv[argv.indexOf('--live') + 1] && /^https?:\/\//.test(argv[argv.indexOf('--live') + 1]))
  ? argv[argv.indexOf('--live') + 1].replace(/\/$/, '')
  : 'http://localhost:3100';
for (const k of Object.keys(process.env)) if (/^ADMIN_EMAILS$/.test(k)) delete process.env[k];

// ---------- TS transpile + @/ alias ----------
const originalResolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return originalResolveFilename.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return originalResolveFilename.call(this, request, parent, isMain, options);
};
const transpile = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
  });
  module._compile(out.outputText, filename);
};
require.extensions['.ts'] = transpile;
require.extensions['.tsx'] = transpile;
// ADMIN-BUTTONS-1: the admin layout imports its stylesheet; styles play no part in authorization — load CSS as nothing
require.extensions['.css'] = () => undefined;

// ---------- mocks ----------
const USERS = {
  anon: null,
  student: { id: 'aaaaaaaa-0000-4000-8000-00000000000c', email: 'student@courage-library.test', app_metadata: {}, user_metadata: {} },
  userMetaAdmin: { id: 'aaaaaaaa-0000-4000-8000-00000000000c', email: 'student@courage-library.test', app_metadata: {}, user_metadata: { role: 'admin' } },
  staff: { id: 'aaaaaaaa-0000-4000-8000-00000000000b', email: 'staff@courage-library.test', app_metadata: { role: 'staff' }, user_metadata: {} },
  admin: { id: 'aaaaaaaa-0000-4000-8000-00000000000a', email: 'admin@courage-library.test', app_metadata: { role: 'admin' }, user_metadata: {} },
  owner: { id: 'aaaaaaaa-0000-4000-8000-00000000000d', email: 'owner@courage-library.test', app_metadata: {}, user_metadata: {} },
};
// RBAC-FIX R-A: access comes from the team tables (fn_my_access), never app_metadata — the staff / admin users keep an
// app_metadata role on purpose (it grants nothing). Presets from lib/auth/permissions.ts.
const { myAccess, readPresets } = require('./lib/rbac-access-fixture.cjs');
const TEAM = { [USERS.owner.id]: 'owner', [USERS.admin.id]: 'admin', [USERS.staff.id]: 'staff' };
const state = { user: null, getUserThrows: false, calls: [] };
class RedirectSignal extends Error { constructor(url) { super('NEXT_REDIRECT ' + url); this.url = url; } }
class NotFoundSignal extends Error { constructor() { super('NEXT_NOT_FOUND'); } }

const recorder = (label) =>
  new Proxy(function () {}, {
    get: (_t, prop) => {
      if (prop === 'then') return undefined;
      if (prop === '__esModule') return true;
      return recorder(`${label}.${String(prop)}`);
    },
    apply: () => {
      state.calls.push(label);
      return Promise.resolve({ data: null, error: null });
    },
  });
const sessionClient = () => ({
  auth: {
    getUser: async () => {
      if (state.getUserThrows) throw new Error('fetch failed');
      return { data: { user: state.user }, error: null };
    },
  },
  from: (t) => { state.calls.push(`session.from(${t})`); return recorder(`session.${t}`); },
  rpc: (n) => {
    // the session's own access read (like getUser): not a data call
    if (n === 'fn_my_access') return Promise.resolve(state.getUserThrows ? { data: null, error: { message: 'fetch failed' } } : { data: myAccess(ROOT, state.user, TEAM), error: null });
    state.calls.push(`session.rpc(${n})`);
    return Promise.resolve({ data: null, error: null });
  },
  storage: recorder('session.storage'),
});
const MOCKS = {
  'server-only': {},
  'next/navigation': {
    redirect: (url) => { throw new RedirectSignal(url); },
    notFound: () => { throw new NotFoundSignal(); },
    useRouter: () => ({}), usePathname: () => '/', useSearchParams: () => new URLSearchParams(), useParams: () => ({}),
  },
  'next/cache': { revalidatePath: () => undefined, revalidateTag: () => undefined, unstable_cache: (fn) => fn },
  'next/headers': { cookies: async () => ({ getAll: () => [], get: () => undefined, set: () => undefined }), headers: async () => new Map() },
  '@/lib/supabase/server': {
    createServerSupabaseClient: async () => sessionClient(),
    createAdminServerSupabaseClient: () => { state.calls.push('createAdminServerSupabaseClient'); return recorder('serviceRole'); },
    createPublicServerSupabaseClient: () => { state.calls.push('createPublicServerSupabaseClient'); return recorder('public'); },
  },
};
const MOCK_PREFIXES = ['@/services/'];
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(MOCKS, request)) return MOCKS[request];
  if (MOCK_PREFIXES.some((p) => request.startsWith(p))) return recorder(request);
  return originalLoad.call(this, request, parent, isMain);
};
const realFetch = globalThis.fetch;
if (!LIVE) globalThis.fetch = async () => { state.calls.push('fetch'); throw new Error('network disabled'); };

// ---------- harness ----------
let passed = 0;
let failed = 0;
const lines = [];
async function test(name, fn) {
  try {
    const info = await fn();
    passed++;
    lines.push(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    lines.push(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 2500)}`);
  }
}
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
// SEC1C-STRICT (ADMIN-UX-5, live dispatch 49039910776): every mock settles at once, so offline the microtask queue never
// drained before process.exit and a stray rejection was never reported (only --live, with real I/O, crashed on it).
// Parts 1–3 now record every unhandled rejection and let the event loop run after each page; R-01 turns any into a FAIL.
const unhandledP123 = [];
const onUnhandledP123 = (e) => { unhandledP123.push(String(e && e.message ? e.message : e).slice(0, 160)); };
process.on('unhandledRejection', onUnhandledP123);
const drainEventLoop = () => new Promise((r) => setImmediate(() => setTimeout(r, 0)));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const walk = (dir, acc = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc); else acc.push(p);
  }
  return acc;
};
const rel = (p) => path.relative(ROOT, p).replace(/\\/g, '/');

// ADMIN-MFA-LOOP-1: /admin/mfa lives in app/(site)/(admin-auth)/admin (outside the AAL2 admin layout) — still an admin
// page, so every check below covers it too
const ADMIN_TREES = ['app/(site)/admin', 'app/(site)/(admin-auth)/admin'];
const PAGES = ADMIN_TREES.flatMap((t) => walk(path.join(ROOT, t))).filter((f) => /[\\/]page\.tsx$/.test(f)).map(rel).sort();
const segOf = (p) => p.replace(/^app\/(?:\(site\)\/)?(?:\(admin-auth\)\/)?admin\/?/, '').replace(/\/?page\.tsx$/, ''); // PERF-HOME-1: app/(site)/admin
// Decision #16 + SEC-1C: admin-only pages. Every other admin page allows staff.
// SEC-1D: + gamification, billing, live-tests/[id]/results (PII pages).
// F2 (#79): question reports are admin-only (reports → redirect to question-reports)
// ADMIN-IA-1 (2026-10-29): the same admin-only pages at their new addresses (+ lessons/legacy, the read-only legacy
// tab; system/design became admin only, Q-S); reports + the retired pages are gone (their old URLs redirect)
const ADMIN_ONLY = new Set(['access', 'coverage', 'exams/notes', 'payments/premium', 'rewards', 'adaptive', 'master-tree', 'live-tests/intelligence', 'live-tests/[id]/intelligence', 'students', 'gamification', 'payments', 'live-tests/[id]/results', 'support/question-reports', 'students/library-pro', 'system', 'system/design', 'syllabus/intake', 'syllabus/intake/[id]', 'syllabus/map', 'syllabus/map/[id]', 'lessons', 'lessons/[id]', 'lessons/[id]/translate', 'lessons/legacy', 'lessons/new', 'prompts', 'syllabus/exams/[examId]', 'syllabus/exams/[examId]/add', 'syllabus/exams/[examId]/review/[sessionId]']); // CA-2: the intake writes the master tree; CA-3 lessons; CA-4 generator / translation / prompts
// RBAC-FIX R-A (design §2): + institutes (institutes.manage leaves Staff). ADMIN_ONLY now means "the Staff preset cannot
// open it" (S-03 checks each page's permission against the preset). OWNER_PAGES: owner-only keys — no role opens them,
// the Admin preset (the QA admin) included.
ADMIN_ONLY.add('institutes');
ADMIN_ONLY.add('team'); // RBAC-RB: Settings › Team & roles (roles.manage is owner-only: Staff and Admin presets both refused)
const OWNER_PAGES = new Set(['access', 'payments', 'payments/premium', 'students/library-pro', 'team']); // + team: RBAC-RB Settings › Team & roles (roles.manage)
const PRESETS = readPresets(ROOT);
const STAFF_KEYS = new Set(PRESETS.presets.staff.permissions);
const OWNER_KEYS = new Set(PRESETS.ownerOnly);

/** Body of the default-exported function (or a named function) — brace-matched. */
function fnBody(src, header) {
  const i = src.search(header);
  if (i < 0) return null;
  const open = src.indexOf('{', src.indexOf(')', i));
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(open + 1, j);
  }
  return null;
}
/** The first statement that awaits/fetches/calls a service must be `await requireAdminPage(`. */
function firstGuardViolation(body) {
  const stmts = body.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').split(/;\s*\n|\n/).map((s) => s.trim()).filter(Boolean);
  for (const s of stmts) {
    if (/\bawait\s+require(AdminPage|TeamPage)\(/.test(s)) return null;
    if (/\bawait\b|Promise\.all|Service\.|createAdminServerSupabaseClient|createServerSupabaseClient|\.from\(|fetch\(|isFeatureEnabled|redirect\(|notFound\(|return\b/.test(s)) return s.slice(0, 140);
  }
  return 'no requireAdminPage call';
}

(async () => {
  // ===================== Part 1: static =====================
  await test(`S-01 inventory: ${PAGES.length} app/(site)/admin page.tsx files (expected 48: +design-system UX-1a, +syllabus + syllabus/[id] GAP2-4b, −syllabus-reconciliation GAP2-4c, +question-reports F2, +content/topics F6, +support F11, +mfa AUTH-1 2b-3, +pro-library F9-B, +review/focus + settings Courage Studio #84, +syllabus/intake + intake/[id] CA-2, +lessons + lessons/[id] CA-3, +lessons/generate + lessons/[id]/translate + prompts CA-4, +lessons/coverage + lessons/notes CA-7; ADMIN-IA-1 −content −content/topics −descriptive −categories −mock-tests-management −reports +lessons/legacy = 47; HOME-1 +exams/categories = 48; SYLLABUS-MAP-1 B2 +syllabus/map + syllabus/map/[id] = 50)`, async () => {
    /* PAY-1 B2a: +access (Free & Pro); EXAM-INTAKE-1 E2: +syllabus/exams/[examId] + /add + /review/[sessionId] (admin only); FEEDBACK-1: +feedback (staff, read-only /expo visitor feedback); PATTERN-INTAKE-1 P2: +mock-tests/patterns/from-ai (staff, = the New pattern form); QUESTION-SUBTOPIC-MAP (164): +questions/subtopics (staff, = the question bank); ADMIN-UX-3: +exams/bodies (staff, the Conducting bodies tab, read-only for staff); ADMIN-UX-5: +mock-tests/programs (staff, Tests › Test programs — the daily program moved from Exams › Cycles); ADMIN-UX-6: +knowledge +knowledge/write +knowledge/queue +knowledge/[id] (staff, Exams › Knowledge; exams/knowledge stays as the guarded redirect); ADMIN-UX-11: +questions/add +questions/add/generate (staff), questions/import → questions/add/bulk (moved, staff), −questions/drafts (retired → redirects to Review) = 64; ADMIN-UX-12: −mock-tests/sections (retired → redirects to Patterns), +mock-tests/patterns/[id] (staff, guard first) = 64; RBAC-RB: +team (Settings › Team & roles, OWNER only — roles.manage) = 65; CA-8.2: +current-affairs/review (staff, current_affairs.edit, guard first) = 66 */ assert(PAGES.length === 66 && PAGES.includes('app/(site)/admin/current-affairs/review/page.tsx') && PAGES.includes('app/(site)/admin/team/page.tsx') && PAGES.includes('app/(site)/admin/mock-tests/patterns/[id]/page.tsx') && !PAGES.includes('app/(site)/admin/mock-tests/sections/page.tsx') && ['questions/add', 'questions/add/generate', 'questions/add/bulk', 'questions/review'].every((k) => PAGES.includes(`app/(site)/admin/${k}/page.tsx`)) && !PAGES.includes('app/(site)/admin/questions/drafts/page.tsx') && !PAGES.includes('app/(site)/admin/questions/import/page.tsx') && ['knowledge', 'knowledge/write', 'knowledge/queue', 'knowledge/[id]'].every((k) => PAGES.includes(`app/(site)/admin/${k}/page.tsx`)) && PAGES.includes('app/(site)/admin/exams/knowledge/page.tsx') && PAGES.includes('app/(site)/admin/mock-tests/programs/page.tsx') && PAGES.includes('app/(site)/admin/exams/bodies/page.tsx') && PAGES.includes('app/(site)/admin/questions/subtopics/page.tsx') && PAGES.includes('app/(site)/admin/mock-tests/patterns/from-ai/page.tsx') && PAGES.includes('app/(site)/admin/feedback/page.tsx') && PAGES.includes('app/(site)/admin/syllabus/exams/[examId]/review/[sessionId]/page.tsx') && PAGES.includes('app/(site)/admin/exams/categories/page.tsx') && PAGES.includes('app/(site)/admin/syllabus/map/[id]/page.tsx'), `found ${PAGES.length}`);
  });
  await test('S-02 every admin page: requireAdminPage is the FIRST awaited call (before any data/service/gate)', async () => {
    const bad = [];
    for (const p of PAGES) {
      const src = read(p);
      const body = fnBody(src, /export default (async )?function \w*\s*\(/);
      const v = body == null ? 'no default export body' : firstGuardViolation(body);
      if (v) bad.push(`${p}: ${v}`);
      if (/generateMetadata/.test(src)) {
        const mb = fnBody(src, /export (async )?function generateMetadata\s*\(/);
        const mv = mb == null ? 'generateMetadata body not found' : firstGuardViolation(mb);
        if (mv) bad.push(`${p}#generateMetadata: ${mv}`);
      }
    }
    const lb = fnBody(read('app/(site)/admin/layout.tsx'), /export default (async )?function \w*\s*\(/);
    const lv = firstGuardViolation(lb || '');
    if (lv) bad.push(`app/(site)/admin/layout.tsx: ${lv}`);
    assert(bad.length === 0, bad.join('\n        '));
    return `${PAGES.length} pages + layout`;
  });
  await test('S-03 every page names one permission: the Staff preset holds it exactly on the staff pages; owner-only exactly on OWNER_PAGES; team pages = /admin + /admin/mfa', async () => {
    const bad = [];
    for (const p of PAGES) {
      const src = read(p);
      if (/allowStaff/.test(src)) bad.push(`${p}: allowStaff`);
      const team = /await requireTeamPage\(/.test(src);
      const key = ((src.match(/requireAdminPage\(\{\s*permission:\s*"([a-z_.]+)"/) || [])[1]) || null;
      if (team) { if (!['', 'mfa'].includes(segOf(p))) bad.push(`${p}: team page (any team member)`); continue; }
      if (!key) { bad.push(`${p}: no literal permission`); continue; }
      const staff = STAFF_KEYS.has(key);
      if (ADMIN_ONLY.has(segOf(p)) === staff) bad.push(`${p}: ${key} ${staff ? 'opens to Staff' : 'closed to Staff'} (expected ${ADMIN_ONLY.has(segOf(p)) ? 'closed' : 'open'})`);
      if (OWNER_PAGES.has(segOf(p)) !== OWNER_KEYS.has(key)) bad.push(`${p}: ${key} owner-only=${OWNER_KEYS.has(key)}`);
    }
    const seen = new Set(PAGES.map(segOf));
    for (const s of ADMIN_ONLY) if (!seen.has(s)) bad.push(`admin-only page missing: ${s}`);
    assert(bad.length === 0, bad.join('\n        '));
    return `admin-only: ${[...ADMIN_ONLY].join(', ')}`;
  });
  await test('S-04 every admin page is force-dynamic (no static prerender / ISR of admin data)', async () => {
    const bad = PAGES.filter((p) => !/export const dynamic = "force-dynamic"/.test(read(p)));
    assert(bad.length === 0, bad.join(', '));
  });
  await test('S-05 no client page.tsx under app/(site)/admin (client views sit behind a guarded server wrapper)', async () => {
    const bad = PAGES.filter((p) => /^\s*["']use client["']/.test(read(p)));
    assert(bad.length === 0, bad.join(', '));
  });
  await test('S-06 middleware: anonymous /admin page requests → login redirect; no role decision; /api/admin untouched', async () => {
    const m = read('lib/supabase/middleware.ts');
    assert(/pathname === "\/admin" \|\| pathname\.startsWith\("\/admin\/"\)/.test(m), 'admin path check missing');
    assert(/loginUrl\.pathname = "\/auth\/login"/.test(m) && /NextResponse\.redirect\(loginUrl\)/.test(m), 'login redirect missing');
    assert(!/app_metadata|resolveRole|role\s*===/.test(m), 'middleware makes a role decision');
    assert(!/startsWith\("\/api\/admin/.test(m), 'middleware touches /api/admin');
    assert(/matcher/.test(read('middleware.ts')), 'middleware matcher missing');
  });
  await test('S-07 components/admin: no server component fetches data on its own', async () => {
    const adminFiles = walk(path.join(ROOT, 'components/admin')).filter((f) => /\.tsx?$/.test(f));
    assert(adminFiles.length >= 30, `components/admin files scanned ${adminFiles.length} (min 30)`); // GATE-HYGIENE-1
    const bad = adminFiles.filter((f) => {
      const s = fs.readFileSync(f, 'utf8');
      return !/^\s*["']use client["']/.test(s) && /Service\.|createServerSupabaseClient|createAdminServerSupabaseClient|\.from\(/.test(s);
    }).map(rel);
    assert(bad.length === 0, bad.join(', '));
  });

  // ===================== Part 2: guard unit =====================
  const guard = require(path.join(ROOT, 'lib/auth/require-admin.ts'));
  const run = async (user, opts, throwsGetUser = false) => {
    state.user = user;
    state.getUserThrows = throwsGetUser;
    try {
      const r = await guard.requireAdminPage(opts);
      return { allowed: r };
    } catch (e) {
      if (e instanceof RedirectSignal) return { redirect: e.url };
      if (e instanceof NotFoundSignal) return { notFound: true };
      throw e;
    } finally {
      state.getUserThrows = false;
    }
  };
  await test('U-01 anonymous → redirect /auth/login?next=<page path>', async () => {
    const r = await run(USERS.anon, { permission: 'lessons.edit', path: '/admin/lessons/legacy' });
    assert(r.redirect === '/auth/login?next=%2Fadmin%2Flessons%2Flegacy', JSON.stringify(r));
  });
  await test('U-02 session error (getUser throws) → denied: retry page, not allowed, not login (AUTH-1 #60)', async () => {
    const r = await run(USERS.admin, { permission: 'team.dashboard', path: '/admin' }, true);
    assert(r.redirect === '/auth/unavailable?next=%2Fadmin', JSON.stringify(r));
  });
  await test('U-03 bad next values are sanitized to /admin (no open redirect)', async () => {
    const bad = ['https://evil.example/x', '//evil.example', '/notadmin', '/admin/../etc', '/admin//evil.example', '/admin\\evil', '/admin?x=1', '/admin#x', '/adminx', 'admin', undefined, null, 42, '/admin/%2F%2Fevil'];
    for (const b of bad) assert(guard.sanitizeAdminNext(b) === '/admin', `not sanitized: ${String(b)}`);
    for (const ok of ['/admin', '/admin/lessons/legacy', '/admin/live-tests', '/admin/questions/drafts']) assert(guard.sanitizeAdminNext(ok) === ok, `valid path rejected: ${ok}`);
    const r = await run(USERS.anon, { permission: 'team.dashboard', path: '//evil.example' });
    assert(r.redirect === '/auth/login?next=%2Fadmin', JSON.stringify(r));
  });
  await test('U-04 student (no role) → notFound', async () => {
    const r = await run(USERS.student, { permission: 'team.dashboard', path: '/admin' });
    assert(r.notFound, JSON.stringify(r));
  });
  await test('U-05 user_metadata.role=admin only → notFound (user_metadata never trusted)', async () => {
    const r = await run(USERS.userMetaAdmin, { permission: 'team.dashboard', path: '/admin' });
    assert(r.notFound, JSON.stringify(r));
  });
  await test('U-06 staff on a page outside the Staff preset → notFound', async () => {
    const r = await run(USERS.staff, { permission: 'students.view_basic', path: '/admin/students' });
    assert(r.notFound, JSON.stringify(r));
  });
  await test('U-07 staff on a Staff-preset page → allowed', async () => {
    const r = await run(USERS.staff, { permission: 'questions.view', path: '/admin/questions' });
    assert(r.allowed && r.allowed.isOwner === false && r.allowed.userId === USERS.staff.id && r.allowed.can('questions.view'), JSON.stringify(r));
  });
  await test('U-08 Admin preset: admin and staff pages allowed, owner-only pages notFound; Owner: everything', async () => {
    const a = await run(USERS.admin, { permission: 'students.view_basic', path: '/admin/students' });
    const b = await run(USERS.admin, { permission: 'questions.view', path: '/admin/questions' });
    const c = await run(USERS.admin, { permission: 'payments.view', path: '/admin/payments' });
    const d = await run(USERS.owner, { permission: 'payments.view', path: '/admin/payments' });
    assert(a.allowed && b.allowed && c.notFound && d.allowed && d.allowed.isOwner === true, JSON.stringify([a, b, c, d]));
  });
  await test('U-08b MFA due (team member, AAL1) → the MFA page, never notFound or allowed; a student is never sent there', async () => {
    const MFA = { mfa: { required: true, aal: 'aal1' } };
    const orig = MOCKS['@/lib/supabase/server'].createServerSupabaseClient;
    MOCKS['@/lib/supabase/server'].createServerSupabaseClient = async () => ({ ...sessionClient(), rpc: (n) => Promise.resolve({ data: n === 'fn_my_access' ? myAccess(ROOT, state.user, TEAM, MFA) : null, error: null }) });
    try {
      const a = await run(USERS.admin, { permission: 'questions.view', path: '/admin/questions' });
      const s = await run(USERS.student, { permission: 'questions.view', path: '/admin/questions' });
      assert(a.redirect === '/admin/mfa?next=%2Fadmin%2Fquestions' && s.notFound, JSON.stringify([a, s]));
    } finally {
      MOCKS['@/lib/supabase/server'].createServerSupabaseClient = orig;
    }
  });
  await test('U-08c MFA-PIN NEGATIVE CONTROL: env forced on (fixture AAL1) → team members get the MFA page, so every "allowed" check would fail without the pin; mock parts run with the env cleared', async () => {
    const cleared = process.env.ADMIN_MFA_REQUIRED === undefined;
    const [a, st, s] = await withForcedMfaEnv(async () => [
      await run(USERS.admin, { permission: 'questions.view', path: '/admin/questions' }),
      await run(USERS.staff, { permission: 'questions.view', path: '/admin/questions' }),
      await run(USERS.student, { permission: 'questions.view', path: '/admin/questions' }),
    ]);
    const after = process.env.ADMIN_MFA_REQUIRED === undefined;
    assert(cleared && after && a.redirect === '/admin/mfa?next=%2Fadmin%2Fquestions' && !a.allowed && st.redirect === '/admin/mfa?next=%2Fadmin%2Fquestions' && !st.allowed && s.notFound,
      JSON.stringify({ cleared, after, admin: a, staff: st, student: s }));
  });
  await test('U-09 guard takes no user id (signature: options only)', async () => {
    const src = read('lib/auth/require-admin.ts');
    const sig = (src.match(/export async function requireAdminPage\(([^)]*)\)/) || [])[1] || '';
    assert(/^opts: RequireAdminPageOptions$/.test(sig.trim()), sig); // RBAC-FIX: the permission is required
    assert(!/userId|adminUserId/.test((src.match(/export interface RequireAdminPageOptions[\s\S]*?\n\}/) || [''])[0]), 'options accept a user id');
  });

  // ===================== Part 3: page execution, denied before any data call =====================
  const params = { params: Promise.resolve({ id: '00000000-0000-4000-8000-000000000000' }), searchParams: Promise.resolve({}) };
  const execPage = async (p, user) => {
    state.user = user;
    state.calls = [];
    try {
      const mod = require(path.join(ROOT, p));
      await mod.default(params);
      await drainEventLoop();
      return { outcome: 'RENDERED', calls: state.calls.slice() };
    } catch (e) {
      await drainEventLoop();
      if (e instanceof RedirectSignal) return { outcome: 'REDIRECT', url: e.url, calls: state.calls.slice() };
      if (e instanceof NotFoundSignal) return { outcome: 'NOT_FOUND', calls: state.calls.slice() };
      return { outcome: 'ERROR ' + String(e.message).slice(0, 120), calls: state.calls.slice() };
    }
  };
  // Feature flags ON so the quarantine gate cannot be what stops the request.
  process.env.FEATURE_ADAPTIVE = 'true';
  process.env.FEATURE_LIVE_TESTS = 'true';
  process.env.LIVE_CERTIFICATE_SIGNING_KEY_V1 = require('crypto').randomBytes(24).toString('hex'); // LIVE-CERT-KEY-GUARD: a random per-run key so LIVE_TESTS really is on (test-only constants are refused)
  for (const [label, user, expect] of [['anonymous', USERS.anon, 'REDIRECT'], ['student', USERS.student, 'NOT_FOUND'], ['user_metadata admin', USERS.userMetaAdmin, 'NOT_FOUND']]) {
    await test(`P-${label}: every admin page → ${expect} before any service/DB call (flags ON)`, async () => {
      const bad = [];
      for (const p of PAGES) {
        const r = await execPage(p, user);
        if (r.outcome !== expect) bad.push(`${p}: ${r.outcome}`);
        else if (expect === 'REDIRECT' && !/^\/auth\/login\?next=%2Fadmin/.test(r.url)) bad.push(`${p}: redirect ${r.url}`);
        if (r.calls.length) bad.push(`${p}: calls before denial: ${r.calls.slice(0, 4).join(', ')}`);
      }
      assert(bad.length === 0, bad.join('\n        '));
      return `${PAGES.length}/${PAGES.length}`;
    });
  }
  await test('P-staff: pages outside the Staff preset → NOT_FOUND before any call; staff pages pass the guard', async () => {
    const bad = [];
    let staffPassed = 0;
    for (const p of PAGES) {
      const r = await execPage(p, USERS.staff);
      if (ADMIN_ONLY.has(segOf(p))) {
        if (r.outcome !== 'NOT_FOUND' || r.calls.length) bad.push(`${p}: ${r.outcome} calls=${r.calls.length}`);
      } else if (r.outcome === 'NOT_FOUND' || (r.outcome === 'REDIRECT' && /auth\/login/.test(r.url))) {
        bad.push(`${p}: staff denied (${r.outcome})`);
      } else staffPassed++;
    }
    assert(bad.length === 0, bad.join('\n        '));
    return `admin-only ${ADMIN_ONLY.size} denied, staff pages ${staffPassed} passed the guard`;
  });
  for (const [label, user, ownerPagesDenied] of [['admin', USERS.admin, true], ['owner', USERS.owner, false]]) {
    await test(`P-${label}: every page passes the guard${ownerPagesDenied ? ' except the owner-only pages (NOT_FOUND before any call)' : ''}`, async () => {
      const bad = [];
      for (const p of PAGES) {
        const r = await execPage(p, user);
        if (ownerPagesDenied && OWNER_PAGES.has(segOf(p))) { if (r.outcome !== 'NOT_FOUND' || r.calls.length) bad.push(`${p}: ${r.outcome} calls=${r.calls.length}`); continue; }
        if (r.outcome === 'NOT_FOUND' || (r.outcome === 'REDIRECT' && /auth\/login|admin\/mfa/.test(r.url))) bad.push(`${p}: ${r.outcome}`);
      }
      assert(bad.length === 0, bad.join('\n        '));
    });
  }
  await test('P-layout: anonymous → login redirect, student → notFound, staff/admin → rendered', async () => {
    const L = require(path.join(ROOT, 'app/(site)/admin/layout.tsx')).default;
    const out = {};
    for (const [k, u] of Object.entries({ anon: USERS.anon, student: USERS.student, staff: USERS.staff, admin: USERS.admin, owner: USERS.owner })) {
      state.user = u;
      try { await L({ children: null }); out[k] = 'RENDERED'; } catch (e) { out[k] = e instanceof RedirectSignal ? 'REDIRECT' : e instanceof NotFoundSignal ? 'NOT_FOUND' : 'ERROR ' + e.message; }
    }
    assert(out.anon === 'REDIRECT' && out.student === 'NOT_FOUND' && out.staff === 'RENDERED' && out.admin === 'RENDERED' && out.owner === 'RENDERED', JSON.stringify(out));
  });
  await test('R-01 no unhandled promise rejection in Parts 1–3 (event loop drained after every page)', async () => {
    await drainEventLoop();
    await drainEventLoop();
    process.off('unhandledRejection', onUnhandledP123);
    assert(unhandledP123.length === 0, `${unhandledP123.length} unhandled rejection(s): ${unhandledP123.slice(0, 5).join(' | ')}`);
  });
  delete process.env.FEATURE_ADAPTIVE;
  delete process.env.FEATURE_LIVE_TESTS;
  delete process.env.LIVE_CERTIFICATE_SIGNING_KEY_V1;

  // ===================== Part 4: live HTTP (permanent QA identities, sign-in only) =====================
  if (LIVE) {
    restoreRunnerMfaEnv(); // R-M MFA-PIN: the live part runs under the runner's real MFA mode
    globalThis.fetch = realFetch;
    const { chromium } = require(path.join(ROOT, 'node_modules/playwright'));
    const DUMMY = '00000000-0000-4000-8000-000000000000';
    const LIVE_PATHS = PAGES.map((p) => '/admin' + (segOf(p) ? '/' + segOf(p).replace(/\[id\]/g, DUMMY) : ''));
    const segFromPath = (u) => u.replace(/^\/admin\/?/, '').replace(new RegExp(DUMMY, 'g'), '[id]');
    const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
    const scan = (body) => ({
      email: (body.match(EMAIL) || []).length,
      qa: (body.match(/qa-(admin|staff|student)@courage-library\.test/g) || []).length,
      draft: (body.match(/\\?"(DRAFT|IN_REVIEW|PENDING_REVIEW|PENDING|NOT_CREATED|draft|archived|IN_PROGRESS)\\?"/g) || []).length,
      kpi: (body.match(/QUESTION BANK|MOCK TEST PAPERS|totalQuestions|totalUsers|questionsInBank|\\?"count\\?"\s*:/g) || []).length,
      adminLinks: (body.match(/\\?"href\\?"\s*:\s*\\?"\/admin\//g) || []).length,
      uuid: (body.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) || []).filter((u) => u !== DUMMY).length,
      piiKeys: (body.match(/\\?"(email|user_email|full_name|display_name|phone|userName|userId|reporterUserId|candidateEmail)\\?"\s*:/g) || []).length,
      restricted: /Access Restricted/.test(body),
    });
    const browser = await chromium.launch({ channel: 'chrome', headless: true });
    const get = async (request, url) => {
      for (let i = 1; i <= 3; i++) {
        try {
          const r = await request.get(LIVE_BASE + url, { maxRedirects: 0, timeout: 30000 });
          return { status: r.status(), location: r.headers()['location'] || '', body: await r.text() };
        } catch (e) { if (i === 3) return { status: 0, location: '', body: '', err: String(e.message).slice(0, 100) }; }
      }
    };
    // CI-FIX-1 (#74): CAPTCHA-safe QA session cookies (no login form; scripts/live/qa-session.cjs). pwKey is unused.
    const { qaBrowserLogin } = require(path.join(ROOT, 'scripts/live/qa-session.cjs'));
    const signIn = async (email) => {
      const ctx = await browser.newContext();
      try {
        await qaBrowserLogin(ctx, email, LIVE_BASE);
        return ctx;
      } catch (e) {
        await ctx.close();
        throw new Error(`QA session failed (${email.split('@')[0]}: ${e.code || e.name})`);
      }
    };
    const anonCtx = await browser.newContext();
    await test(`L-01 anonymous: every /admin path → 30x to /auth/login, no admin markers / RSC data (${LIVE_BASE})`, async () => {
      const bad = [];
      for (const u of LIVE_PATHS) {
        const r = await get(anonCtx.request, u);
        const loc = r.location ? new URL(r.location, LIVE_BASE) : null;
        const m = scan(r.body);
        if (![302, 303, 307, 308].includes(r.status) || !loc || loc.pathname !== '/auth/login') bad.push(`${u}: HTTP ${r.status} → ${loc ? loc.pathname : '-'}${r.err ? ' ' + r.err : ''}`);
        else if (!/^\/admin/.test(loc.searchParams.get('next') || '')) bad.push(`${u}: next=${loc.searchParams.get('next')}`);
        if (m.email || m.draft || m.kpi || m.adminLinks || m.uuid || m.piiKeys || m.restricted || /self\.__next_f/.test(r.body)) bad.push(`${u}: payload ${JSON.stringify(m)}`);
      }
      assert(bad.length === 0, bad.join('\n        '));
      return `${LIVE_PATHS.length}/${LIVE_PATHS.length}`;
    });
    await test('L-02 anonymous /api/admin route → 401 uniform JSON (unchanged)', async () => {
      const r = await get(anonCtx.request, '/api/admin/current-affairs/stats');
      const j = JSON.parse(r.body || '{}');
      assert(r.status === 401 && j.ok === false && j.success === false && j.error === 'UNAUTHORIZED' && j.message === 'Sign in required.', `HTTP ${r.status}`);
    });
    await anonCtx.close();

    // Per role: (data) denied responses carry no admin data beyond the same user's own site 404 and show the
    // not-found UI; (status) denied → HTTP 404, allowed → 200 (or an in-admin redirect).
    const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
    const roleRun = async (email, pwKey, expectFor) => {
      const ctx = await signIn(email);
      // PERF-HOME-1: an unmatched URL renders the cookie-free root 404 (it must stay static for the cached pages); the
      // baseline is the same user's 404 INSIDE the session shell (app/(site)), like a denied admin page: an unknown exam
      const base404 = await get(ctx.request, '/exams/zz-sec1c-baseline-404');
      assert(base404.status === 404 || /NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/.test(base404.body), `baseline is not a 404 (HTTP ${base404.status})`);
      const b = scan(base404.body);
      const ownUuids = new Set(base404.body.match(UUID_RE) || []);
      // Emails other than the signed-in user's own (the admin layout shows the user's own email).
      const foreignEmails = (body) => (body.match(EMAIL) || []).filter((e) => e.toLowerCase() !== email.toLowerCase()).length;
      const b404Foreign = foreignEmails(base404.body);
      const data = [];
      const status = [];
      const counts = { allowed: 0, denied: 0 };
      for (const u of LIVE_PATHS) {
        const exp = expectFor(segFromPath(u));
        let r = await get(ctx.request, u);
        // Middleware fails closed (→ login) when its session lookup cannot reach Supabase; retry ≤ 3 total.
        for (let i = 1; i < 3 && exp === 'allowed' && r.location && new URL(r.location, LIVE_BASE).pathname === '/auth/login'; i++) r = await get(ctx.request, u);
        if (r.status === 0) { status.push(`${u}: no response ${r.err || ''}`); data.push(`${u}: no response`); continue; }
        if (exp === 'allowed') {
          const ok = r.status === 200 || ([302, 303, 307, 308].includes(r.status) && /^\/admin/.test(new URL(r.location, LIVE_BASE).pathname));
          if (ok) counts.allowed++; else status.push(`${u}: HTTP ${r.status}${r.location ? ' → ' + new URL(r.location, LIVE_BASE).pathname : ''} (expected allowed)`);
          continue;
        }
        counts.denied++;
        // Architect ruling A (SEC-1C §10a): with the root app/loading.tsx streaming boundary, a denied
        // signed-in user gets HTTP 200 carrying the not-found digest + UI + noindex (or a plain 404).
        const notFoundShape = r.status === 404 || (r.status === 200 && /NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/.test(r.body)
          && /<meta name="robots" content="noindex"/.test(r.body) && /Page Not Found/.test(r.body));
        if (!notFoundShape) status.push(`${u}: HTTP ${r.status} without not-found digest/UI/noindex (expected not-found)`);
        const m = scan(r.body);
        for (const k of ['draft', 'kpi', 'adminLinks', 'piiKeys']) if (m[k] > b[k]) data.push(`${u}: ${k} ${m[k]} > own 404 ${b[k]}`);
        const fe = foreignEmails(r.body);
        if (fe > b404Foreign) data.push(`${u}: ${fe} email(s) other than the user's own (own 404: ${b404Foreign})`);
        const foreign = [...new Set(r.body.match(UUID_RE) || [])].filter((x) => !ownUuids.has(x) && x !== DUMMY).length;
        if (foreign) data.push(`${u}: ${foreign} uuid(s) not in the user's own 404`);
        if (!/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/.test(r.body) && r.status !== 404) data.push(`${u}: not-found UI not rendered`);
        if (m.restricted) data.push(`${u}: admin layout rendered`);
      }
      await ctx.close();
      return { data, status, counts };
    };
    const runs = {};
    const role = async (key, email, pw, fn) => { if (!runs[key]) runs[key] = await roleRun(email, pw, fn); return runs[key]; };
    const STUDENT = () => role('student', 'qa-student@courage-library.test', 'QA_STUDENT_PASSWORD', () => 'denied');
    const STAFF = () => role('staff', 'qa-staff@courage-library.test', 'QA_STAFF_PASSWORD', (s) => (ADMIN_ONLY.has(s) ? 'denied' : 'allowed'));
    const ADMIN = () => role('admin', 'qa-admin@courage-library.test', 'QA_ADMIN_PASSWORD', (s) => (OWNER_PAGES.has(s) ? 'denied' : 'allowed'));
    await test('L-03a qa-student: every /admin path denied with NO admin data (≤ own site 404, not-found UI)', async () => {
      const r = await STUDENT(); assert(r.data.length === 0, r.data.join('\n        ')); return `denied ${r.counts.denied}`;
    });
    await test('L-03b qa-student: every /admin path → not-found response (404, or 200 + not-found digest/UI + noindex; ruling A)', async () => {
      const r = await STUDENT();
      assert(r.status.length === 0 && r.data.length === 0, [...r.status, ...r.data].slice(0, 6).join('\n        ') + (r.status.length > 6 ? `\n        … ${r.status.length} total` : ''));
      return `${r.counts.denied} not-found`;
    });
    await test('L-04a qa-staff: admin-only pages denied with NO admin data; staff pages allowed', async () => {
      const r = await STAFF();
      const notAllowed = r.status.filter((s) => /expected allowed|no response/.test(s));
      assert(r.data.length === 0 && notAllowed.length === 0, [...r.data, ...notAllowed].join('\n        '));
      return `allowed ${r.counts.allowed}, denied ${r.counts.denied}`;
    });
    await test('L-04b qa-staff: admin-only pages → not-found response (404, or 200 + not-found digest/UI + noindex; ruling A)', async () => {
      const r = await STAFF();
      const nf = r.status.filter((s) => /expected not-found/.test(s));
      assert(nf.length === 0 && r.data.length === 0, [...nf, ...r.data].join('\n        '));
      return `${r.counts.denied} not-found`;
    });
    await test('L-05 qa-admin (Admin preset): every /admin path allowed except the owner-only pages (not-found, no admin data)', async () => {
      const r = await ADMIN(); assert(r.status.length === 0 && r.data.length === 0, [...r.status, ...r.data].join('\n        ')); return `allowed ${r.counts.allowed}, denied ${r.counts.denied}`;
    });
    await browser.close();
  }

  console.log(lines.join('\n'));
  console.log(`\nSEC-1C admin page authorization suite: ${passed}/${passed + failed} passed${LIVE ? ` (live: ${LIVE_BASE})` : ''}`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  console.log('SEC-1C SUITE ERROR', String(e && e.stack ? e.stack : e).slice(0, 1500));
  process.exit(1);
});
