/**
 * PAGE-AUTH-REDIRECTS (owner, 2026-12-17) — every signed-in page sends a signed-out visitor to sign-in ON THE SERVER, and
 * /faculty/* opens only for the people the database lets grade.
 *
 *   Part 1  inventory: every app page is /admin, /faculty, in SIGNED_IN_ROUTES (lib/auth/signed-in-routes.ts) or in PUBLIC
 *           below; nothing unlisted, nothing stale
 *   Part 2  the REAL middleware (updateSession) executed: signed out → 307 to sign-in with the return path + noindex; public
 *           pages, /api, fixture screens and feature-off pages untouched; an unreadable session: /admin as before, /faculty
 *           refused, student pages passed on to their own guard
 *   Part 3  the middleware SKIPPED: every page component executed signed out → refused before any data call
 *   Part 4  /faculty: the database functions decide (grading rule); students → 404; cannot be checked → refused
 *   --probe (BASE_URL, `next start` with Supabase refused): the same over HTTP
 * Every part has negative controls: the rule is run on a broken copy and must fire.
 * Run: node scripts/test_page_auth.cjs [--probe]
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const PROBE = process.argv.includes('--probe');
const Z = '00000000-0000-4000-8000-000000000000';
const ORIGIN = 'http://localhost:3100';
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };

/** Pages a signed-out visitor may open (reviewed list; a new public page is added here on purpose). */
const PUBLIC = [
  '/', '/hi', '/expo', '/category-cache/[slug]', '/exams', '/featured', '/features/memory-lock', '/features/mistake-vault',
  '/about', '/articles', '/articles/[slug]', '/cnts', '/contact', '/help', '/pricing', '/privacy', '/refund-policy', '/shipping-policy', '/terms',
  '/current-affairs', '/current-affairs/[slug]', '/current-affairs/date/[date]', '/current-affairs/month/[month]',
  '/exams/[slug]', '/exams/[slug]/[moduleSlug]', '/exams/[slug]/[moduleSlug]/[...rest]', '/exams/[slug]/course', '/exams/[slug]/course/[subject]',
  '/exams/[slug]/cycle/[cycleYear]', '/exams/[slug]/cycle/[cycleYear]/[moduleSlug]',
  '/learn', // LEARN-CANONICAL L2: the Learn tab — public (a visitor sees every lesson by subject)
  '/learn/[...path]', '/hi/learn/[...path]', '/learn/topics/[topicId]',
  '/courses', '/courses/[slug]', '/courses/[slug]/learn', // the player shows free-preview lessons (feature off today)
  '/mock-tests', '/mock-tests/[id]', '/mock-tests/[id]/leaderboard', '/live-tests', '/live-tests/[slug]',
  '/practice', '/descriptive', '/descriptive/[id]', '/flashcards', '/flashcards/[id]', '/community', '/community/[id]', '/institutes', '/institutes/[slug]',
  '/u/[username]', '/verify/c/[code]',
];
/** The sign-in flow itself (out of scope, unchanged). /account/deleted (PRIVACY-1 Phase A: shown signed OUT after a deletion
 *  request). /confirm-age, /onboarding and /onboarding/start (ONBOARD-1, the Start
 *  screen right after the setup) answer their own 307 (no loading.tsx above them). */
const AUTH_FLOW = ['/auth/forgot-password', '/auth/login', '/auth/signup', '/auth/unavailable', '/auth/update-password', '/confirm-age', '/onboarding', '/onboarding/start', '/account/deleted'];
const ALL_FLAGS = ['FEATURE_LIVE_TESTS', 'FEATURE_PSYCHOMETRICS', 'FEATURE_BATTLES', 'PRACTICE_ENABLED', 'MEMORY_LOCK_ENABLED', 'PROFILES_ENABLED', 'SUPPORT_TICKETS_ENABLED', 'ACCOUNT_DELETION_ENABLED', 'ONBOARDING_ENABLED']; // ONBOARD-1 Phase C: the onboarding-flag settings pages
// LIVE_TESTS also needs a signing key (LIVE-CERT-KEY-GUARD); a random one for this process only
const SIGNING_ENV = 'LIVE_CERTIFICATE_SIGNING_KEY_V1';
const flags = (on) => {
  for (const f of ALL_FLAGS) if (on) process.env[f] = 'true'; else delete process.env[f];
  if (on) process.env[SIGNING_ENV] = require('crypto').randomBytes(32).toString('hex'); else delete process.env[SIGNING_ENV];
};

// ---------- harness ----------
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return originalResolve.call(this, request.startsWith('@/') ? path.resolve(ROOT, request.slice(2)) : request, ...rest);
};
const mutations = new Map(); // repo-relative file → (source) => broken source
const transpile = (module, filename) => {
  const rel = path.relative(ROOT, filename).replace(/\\/g, '/');
  let src = fs.readFileSync(filename, 'utf8').replace(/\r\n/g, '\n');
  if (mutations.has(rel)) {
    const broken = mutations.get(rel)(src);
    if (broken === src) throw new Error(`SETUP: the mutation of ${rel} changed nothing`);
    src = broken;
  }
  module._compile(ts.transpileModule(src, { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText, filename);
};
require.extensions['.ts'] = transpile;
require.extensions['.tsx'] = transpile;
require.extensions['.css'] = () => undefined;

class Redirect extends Error { constructor(url) { super(`REDIRECT ${url}`); this.url = url; } }
class NotFound extends Error { constructor() { super('NOT_FOUND'); } }
const NONE = { data: { user: null }, error: { name: 'AuthSessionMissingError', status: 400 } };
const DOWN = { data: { user: null }, error: { name: 'AuthRetryableFetchError', message: 'fetch failed', status: 0 } };
const USER = { data: { user: { id: 'aaaaaaaa-0000-4000-8000-00000000000c', email: 'student@courage-library.test', app_metadata: {}, user_metadata: {} } }, error: null };
const state = { auth: NONE, calls: [], rpc: {}, tables: {}, request: {} };
const recorder = (label) => new Proxy(function () {}, {
  get: (_t, p) => (p === 'then' ? undefined : p === '__esModule' ? true : recorder(`${label}.${String(p)}`)),
  apply: () => { state.calls.push(label); return Promise.resolve({ data: null, error: null }); },
});
const sessionClient = () => ({
  auth: { getUser: async () => state.auth },
  from: (t) => { state.calls.push(`session.from(${t})`); return recorder(`session.${t}`); },
  // RBAC-FIX 179 (G6): the *_self helpers take no user id — the database uses auth.uid(), i.e. the session's own user
  rpc: async (n, a) => { state.calls.push(`session.rpc(${n})`); const r = state.rpc[n]; const uid = state.auth && state.auth.data && state.auth.data.user ? state.auth.data.user.id : null; return typeof r === 'function' ? r(a, uid) : r ?? { data: null, error: null }; },
});
const serviceClient = () => ({
  from: (t) => {
    state.calls.push(`service.from(${t})`);
    const q = { select: () => q, eq: async (col, val) => { state.calls.push(`service.${t}.eq(${col}=${val})`); const r = state.tables[t]; return (typeof r === 'function' ? r(val) : r) ?? { data: [], error: null }; } };
    return q;
  },
  rpc: async (n) => { state.calls.push(`service.rpc(${n})`); return { data: true, error: null }; },
});
const MOCKS = {
  'server-only': {},
  '@supabase/ssr': { createServerClient: () => ({ auth: { getUser: async () => state.auth } }) },
  'next/navigation': { redirect: (u) => { throw new Redirect(u); }, notFound: () => { throw new NotFound(); }, useRouter: () => ({}), usePathname: () => '/', useSearchParams: () => new URLSearchParams(), useParams: () => ({}) },
  'next/cache': { revalidatePath: () => undefined, revalidateTag: () => undefined, unstable_cache: (fn) => fn },
  'next/headers': {
    cookies: async () => { const c = Object.entries(state.request.cookies ?? {}).map(([name, value]) => ({ name, value })); return { getAll: () => c, get: (n) => c.find((x) => x.name === n), set: () => undefined }; },
    headers: async () => new Map(Object.entries(state.request.headers ?? {})),
  },
  '@/lib/supabase/server': { createServerSupabaseClient: async () => sessionClient(), createAdminServerSupabaseClient: () => serviceClient(), createPublicServerSupabaseClient: () => recorder('public') },
  '@/config/env': { getAppEnv: () => ({ supabaseUrl: 'https://example.invalid', supabaseAnonKey: 'anon' }) },
};
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (Object.prototype.hasOwnProperty.call(MOCKS, request)) return MOCKS[request];
  if (request.startsWith('@/services/')) return recorder(request);
  return originalLoad.call(this, request, ...rest);
};
/** Loads repo modules afresh (so a mutation or a flag applies), then forgets them. */
function fresh(file) {
  const drop = () => { for (const k of Object.keys(require.cache)) if (k.startsWith(ROOT + path.sep) && !k.includes(`${path.sep}node_modules${path.sep}`)) delete require.cache[k]; };
  drop();
  try { return require(path.join(ROOT, file)); } finally { drop(); }
}
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
async function fires(label, fn) {
  let caught = null;
  try { await fn(); } catch (e) { caught = String(e.message || e); }
  if (caught && /SETUP/.test(caught)) throw new Error(`${label}: ${caught}`);
  assert(caught, `negative control NOT caught: ${label}`);
}
async function firesWith(label, file, mutate, fn, also = {}) {
  mutations.set(file, mutate);
  for (const [f, m] of Object.entries(also)) mutations.set(f, m);
  try { await fires(label, fn); } finally { mutations.clear(); }
}

// ---------- inventory ----------
/**
 * ONBOARD-FIX-1 (owner-approved 25 Dec 2026, decision (1)): the signed-in URL list is unchanged; only the route → file map
 * changed. ONE optional catch-all page (app/(site)/settings/[[...section]]/page.tsx) now serves the 13 Settings URLs that
 * had their own files; the delete screens keep theirs (a static page wins, as in Next). Pinned here: any other URL moving
 * onto the catch-all fails P-01. The Settings popup = 2 intercepting pages in the @modal slot (they add no URL; they
 * render the same /settings URLs on a click from another page) — each must refuse a signed-out visitor too (P-08).
 */
const CATCH_ALL = 'app/(site)/settings/[[...section]]/page.tsx';
const CATCH_ALL_URLS = ['/settings', '/settings/about', '/settings/account', '/settings/avatar', '/settings/billing', '/settings/exams', '/settings/help', '/settings/notifications', '/settings/preparation', '/settings/privacy', '/settings/profile', '/settings/study-plan', '/settings/username'];
const INTERCEPTS = { 'app/(site)/@modal/(.)settings/page.tsx': {}, 'app/(site)/@modal/(.)settings/[section]/page.tsx': { section: 'account' } };
function appPages() {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      if (e.isDirectory()) walk(`${d}/${e.name}`);
      else if (e.name === 'page.tsx') out.push({ file: `${d}/page.tsx`, route: `/${d.split('/').slice(1).filter((s) => !/^\(.*\)$/.test(s)).join('/')}` });
    }
  })('app');
  return out;
}
/** an optional catch-all page serves each listed URL under its prefix that has no page of its own */
function expandCatchAll(files, listed) {
  const own = new Set(files.map((p) => p.route));
  const out = [];
  for (const p of files) {
    if (/^@/.test(p.route.split('/')[1] || '')) continue; // a parallel-route slot: no URL of its own (INTERCEPTS)
    const m = p.route.match(/^(.*)\/\[\[\.\.\.([^\]]+)\]\]$/);
    if (!m) { out.push(p); continue; }
    for (const r of listed) {
      if ((r === m[1] || r.startsWith(`${m[1]}/`)) && !own.has(r)) out.push({ file: p.file, route: r, params: { [m[2]]: r.slice(m[1].length).split('/').filter(Boolean) } });
    }
  }
  return out;
}
const ALL_FILES = appPages();
const SLOT_PAGES = ALL_FILES.filter((p) => /^\/@/.test(p.route)).map((p) => p.file).sort();
const PAGES_RAW = ALL_FILES;
const LIST = 'lib/auth/signed-in-routes.ts';
const MW = 'lib/supabase/middleware.ts';
const GUARD = 'lib/auth/require-faculty.ts';
const SIGNED_IN = fresh(LIST).SIGNED_IN_ROUTES;
const PAGES = expandCatchAll(PAGES_RAW, SIGNED_IN.map((r) => r.route));
const isAdmin = (r) => r === '/admin' || r.startsWith('/admin/');
const isFaculty = (r) => r === '/faculty' || r.startsWith('/faculty/');
function inventory(pages, signedIn, pub) {
  const routes = new Set(pages.map((p) => p.route));
  const listed = signedIn.map((r) => r.route);
  const unlisted = [...routes].filter((r) => !isAdmin(r) && !isFaculty(r) && !listed.includes(r) && !pub.includes(r) && !AUTH_FLOW.includes(r));
  assert(!unlisted.length, `page(s) in neither the signed-in list nor the public list: ${unlisted}`);
  const both = listed.filter((r) => pub.includes(r) || AUTH_FLOW.includes(r));
  assert(!both.length, `both signed-in and public: ${both}`);
  const stale = [...listed, ...pub, ...AUTH_FLOW].filter((r) => !routes.has(r));
  assert(!stale.length, `listed, but no such page: ${stale}`);
}
/** /mistakes/[id] → /mistakes/<uuid> */
const sample = (route) => route.replace(/\[\.\.\.[^\]]+\]/g, 'a/b').replace(/\[[^\]]+\]/g, Z);

function checkCatchAll(pages, slotPages) {
  const served = pages.filter((p) => p.file === CATCH_ALL).map((p) => p.route).sort();
  assert(JSON.stringify(served) === JSON.stringify(CATCH_ALL_URLS), `the Settings catch-all serves ${served}, pinned ${CATCH_ALL_URLS}`);
  const other = pages.filter((p) => p.file !== CATCH_ALL && /\[\[\.\.\./.test(p.file)).map((p) => p.file);
  assert(!other.length, `an unreviewed optional catch-all page: ${[...new Set(other)]}`);
  assert(JSON.stringify(slotPages) === JSON.stringify(Object.keys(INTERCEPTS).sort()), `parallel-route pages ${slotPages}, reviewed ${Object.keys(INTERCEPTS)}`);
}
test(`P-01 inventory: all ${PAGES.length} pages are admin, faculty, signed-in or public; 5 negative controls`, async () => {
  assert(PAGES.length >= 150, `only ${PAGES.length} pages found`);
  inventory(PAGES, SIGNED_IN, PUBLIC);
  checkCatchAll(PAGES, SLOT_PAGES);
  await fires('a public URL moved onto the Settings catch-all', () => checkCatchAll(expandCatchAll(PAGES_RAW, [...SIGNED_IN.map((r) => r.route), '/settings/x']), SLOT_PAGES));
  await fires('a new unreviewed popup page', () => checkCatchAll(PAGES, [...SLOT_PAGES, 'app/(site)/@modal/(.)billing/page.tsx'].sort()));
  await fires('a new page nobody classified', () => inventory([...PAGES, { file: 'x', route: '/my-notes' }], SIGNED_IN, PUBLIC));
  await fires('/billing dropped from the list', () => inventory(PAGES, SIGNED_IN.filter((r) => r.route !== '/billing'), PUBLIC));
  await fires('a listed page that does not exist', () => inventory(PAGES, [...SIGNED_IN, { route: '/gone' }], PUBLIC));
  return `${PAGES.filter((p) => isAdmin(p.route)).length} admin · ${PAGES.filter((p) => isFaculty(p.route)).length} faculty · ${SIGNED_IN.length} signed-in · ${PUBLIC.length} public · ${AUTH_FLOW.length} sign-in flow`;
});

// ---------- the middleware ----------
const { NextRequest } = require(path.join(ROOT, 'node_modules/next/server'));
async function mw(p, { auth = NONE, method = 'GET' } = {}) {
  state.auth = auth;
  const res = await fresh(MW).updateSession(new NextRequest(ORIGIN + p, { method }));
  const loc = res.headers.get('location');
  return { status: res.status, loc: loc && loc.replace(ORIGIN, ''), origin: loc && new URL(loc).origin, robots: res.headers.get('x-robots-tag') };
}
const login = (next) => `/auth/login?${new URLSearchParams({ next })}`;
async function checkRedirects() {
  flags(true);
  const bad = [];
  const paths = [...SIGNED_IN.map((r) => sample(r.route)), ...PAGES.filter((p) => isFaculty(p.route)).map((p) => sample(p.route)), '/faculty', '/faculty/anything'];
  for (const p of paths) {
    const r = await mw(p);
    if (r.status !== 307 || r.loc !== login(p) || r.robots !== 'noindex') bad.push(`${p} → ${r.status} ${r.loc} robots=${r.robots}`);
  }
  assert(!bad.length, bad.join(' | '));
  return paths.length;
}
const FIXTURES = ['/dev/coverage-fixture', '/dev/notes-fixture', '/dev/lessons-fixture', '/dev/master-tree-fixture'];
async function checkUntouched() {
  flags(true);
  const bad = [];
  for (const p of [...PUBLIC.map(sample), ...AUTH_FLOW, ...FIXTURES, '/api/health', '/api/mistakes/submit-drill', '/api/descriptive/submit-evaluation', '/sitemap.xml', '/billing-help', '/mistakes-guide', '/no-such-page']) {
    const r = await mw(p);
    if (r.status !== 200 || r.loc) bad.push(`${p} → ${r.status} ${r.loc}`);
  }
  assert(!bad.length, bad.join(' | '));
}

test('P-02 signed out → 307 to sign-in with the return path + noindex, for every signed-in page and all of /faculty', async () => {
  const n = await checkRedirects();
  await firesWith('/notifications no longer matched', LIST, (s) => s.replace('const COMPILED = SIGNED_IN_ROUTES.map(', 'const COMPILED = SIGNED_IN_ROUTES.filter((r) => r.route !== "/notifications").map('), checkRedirects);
  await firesWith('the redirect without noindex', MW, (s) => s.replace('redirectResponse.headers.set("X-Robots-Tag", PRIVATE_NOINDEX_VALUE);', ''), checkRedirects);
  await firesWith('the rule switched off', MW, (s) => s.replace('const area = session.state === "user" ? null : signedInArea(pathname);', 'const area: string | null = null;'), checkRedirects);
  return `${n} paths; 3/3 negative controls`;
});
test('P-03 public pages, the sign-in flow, /api, fixture screens and unknown paths are never redirected', async () => {
  await checkUntouched();
  await firesWith('a public page added to the signed-in list', LIST, (s) => s.replace('{ route: "/community/new" }', '{ route: "/community/new" },\n  { route: "/community/[id]" }'), checkUntouched);
});
test('P-04 a feature that is off stays "not found": no redirect to sign-in', async () => {
  flags(false);
  for (const r of SIGNED_IN.filter((x) => x.enabled)) {
    const g = await mw(sample(r.route));
    assert(g.status === 200 && !g.loc, `${r.route} with its flag off → ${g.status} ${g.loc}`);
  }
  for (const r of SIGNED_IN.filter((x) => !x.enabled)) assert((await mw(sample(r.route))).status === 307, `${r.route} must not depend on a flag`);
  flags(true);
  return `${SIGNED_IN.filter((x) => x.enabled).length} flagged routes`;
});
test('P-05 the return path: the query is kept; hostile or unusable queries are dropped; encoded / trailing-slash forms are caught', async () => {
  const next = async (p) => { const r = await mw(p); assert(r.status === 307 && r.origin === ORIGIN, `${p} → ${r.status} ${r.loc}`); return new URL(ORIGIN + r.loc).searchParams.get('next'); };
  assert((await next(`/mistakes/drill?drillId=${Z}&focus=ALL`)) === `/mistakes/drill?drillId=${Z}&focus=ALL`, 'the query must survive');
  assert((await next('/mistakes?q=https://evil.example')) === '/mistakes', 'a URL in the query → path only');
  assert((await next(`/billing?x=${'a'.repeat(600)}`)) === '/billing', 'too long → path only');
  assert((await next('/billing?next=%2F%2Fevil.example')) === '/billing', 'an encoded // → path only');
  assert((await mw('/%62illing')).status === 307 && (await mw('/billing/')).status === 307, 'encoded / trailing slash must not slip past');
});
test('P-06 signed-in users are never redirected; POST: a student page passes to its action, /faculty does not', async () => {
  for (const p of ['/billing', '/mistakes', '/faculty/evaluations']) { const r = await mw(p, { auth: USER }); assert(r.status === 200 && !r.loc, `${p} signed in → ${r.status} ${r.loc}`); }
  assert((await mw('/mistakes', { method: 'POST' })).status === 200 && (await mw('/mistakes', { method: 'HEAD' })).status === 307, 'student page: GET / HEAD only');
  assert((await mw('/faculty/evaluations', { method: 'POST' })).status === 307, '/faculty: every method');
});
async function checkOutage() {
  const f = await mw('/faculty/evaluations', { auth: DOWN });
  assert(f.status === 307 && f.loc === `/auth/unavailable?${new URLSearchParams({ next: '/faculty/evaluations' })}`, `/faculty in an outage → ${f.status} ${f.loc}`);
  for (const p of ['/admin', '/admin/questions', '/billing', '/mistakes']) { const r = await mw(p, { auth: DOWN }); assert(r.status === 200 && !r.loc, `${p} in an outage → ${r.status} ${r.loc}`); }
}
test('P-07 session cannot be read: /faculty refused; /admin exactly as before; student pages pass to their guard', async () => {
  await checkOutage();
  const a = await mw('/admin/questions');
  assert(a.status === 307 && a.loc === '/auth/login?next=%2Fadmin%2Fquestions', `/admin signed out → ${a.loc}`);
  await firesWith('/faculty falls through in an outage', MW, (s) => s.replace('area === "faculty" ||', '(area === "faculty" && session.state === "none") ||'), checkOutage);
});

// ---------- the middleware skipped ----------
const pageOf = (route) => PAGES.find((p) => p.route === route);
const fileOf = (route) => pageOf(route).file;
async function runPage(file, auth, given) {
  state.auth = auth;
  state.calls = [];
  const route = (PAGES.find((p) => p.file === file) || { route: '' }).route;
  const params = given || Object.fromEntries([...route.matchAll(/\[([^\]]+)\]/g)].map((m) => [m[1], Z]));
  let out;
  try {
    const Page = fresh(file).default;
    const el = await Page({ params: Promise.resolve({ ...params, ...state.request.params }), searchParams: Promise.resolve({ drillId: Z, ...state.request.query }) });
    out = { html: require('react-dom/server').renderToStaticMarkup(el) };
  } catch (e) {
    if (e instanceof Redirect) out = { redirect: e.url };
    else if (e instanceof NotFound) out = { notFound: true };
    else out = { error: e };
  }
  return { ...out, calls: [...state.calls] };
}
/** These two answer with a sign-in prompt (no data) instead of a redirect; with the middleware nobody sees it. */
const PROMPT = new Set(['/memory-lock', '/practice/session']);
async function checkPageRefuses(route) {
  flags(true);
  const r = await runPage(fileOf(route), NONE, pageOf(route).params);
  if (r.error && /SETUP/.test(r.error.message)) throw r.error;
  assert(!r.calls.length, `${route}: read data while signed out: ${r.calls}`);
  assert(!r.error, `${route}: threw ${r.error && r.error.message}`);
  if (PROMPT.has(route)) assert(r.html && /href="\/auth\/login\?next=/.test(r.html), `${route}: no sign-in prompt`);
  else assert(r.redirect && r.redirect.startsWith('/auth/login?next='), `${route}: rendered for a signed-out visitor`);
}
const GUARDED = [...SIGNED_IN.map((r) => r.route), ...PAGES.filter((p) => isFaculty(p.route)).map((p) => p.route)];
test('P-08 MIDDLEWARE SKIPPED: every signed-in page refuses a signed-out visitor itself, before any data call', async () => {
  const bad = [];
  for (const r of GUARDED) await checkPageRefuses(r).catch((e) => bad.push(e.message));
  for (const [file, params] of Object.entries(INTERCEPTS)) await checkInterceptRefuses(file, params).catch((e) => bad.push(e.message));
  assert(!bad.length, bad.join(' | '));
  await firesWith('the Settings popup without the session guard', 'lib/settings/page.ts', (s) => s.replace('if (session.state === "none") redirect(', 'if (false) redirect('), () => checkInterceptRefuses(Object.keys(INTERCEPTS)[1], { section: 'account' }));
  return `${GUARDED.length} pages (${CATCH_ALL_URLS.length} on the Settings catch-all) + ${Object.keys(INTERCEPTS).length} popup pages; 1 negative control`;
});
/** ONBOARD-FIX-1: a popup (intercepting) page, signed out: refused before any data call, like the page it overlays */
async function checkInterceptRefuses(file, params) {
  flags(true);
  const r = await runPage(file, NONE, params);
  assert(!r.calls.length, `${file}: read data while signed out: ${r.calls}`);
  assert(!r.error, `${file}: threw ${r.error && r.error.message}`);
  assert(r.redirect && r.redirect.startsWith('/auth/login?next='), `${file}: rendered for a signed-out visitor`);
}
test('P-09 negative control of P-08: with its guard removed, each of the pages this lane guards is caught', async () => {
  const lane = GUARDED.filter((r) => /PAGE-AUTH-REDIRECTS/.test(read(fileOf(r))));
  assert(lane.length === 16, `expected 16 pages guarded by this lane, found ${lane.length}: ${lane}`);
  for (const r of lane) {
    await firesWith(`${r} without its guard`, fileOf(r), (s) => s
      .replace(/ {2}if \((session|auth)\.state === "none"\) redirect\([^\n]+\n/, '')
      .replace(/ {2}await requireFacultyPage\([^\n]+\n/, '')
      .replace('const user = session.user;', 'const user = { id: "x" };'), () => checkPageRefuses(r));
  }
  return `${lane.length}/${lane.length} caught`;
});
test('P-10 an outage with the middleware skipped: the pages show the retry state or refuse; no data call', async () => {
  for (const r of GUARDED) {
    const g = await runPage(fileOf(r), DOWN, pageOf(r).params);
    assert(!g.error && !g.calls.length, `${r}: ${g.error ? g.error.message : g.calls}`);
    if (isFaculty(r)) assert(g.redirect && g.redirect.startsWith('/auth/unavailable?next='), `${r}: not refused`);
  }
});

// ---------- faculty ----------
const FAC = 'app/(site)/faculty/evaluations/page.tsx';
const FAC_ID = 'app/(site)/faculty/evaluations/[id]/page.tsx';
const yes = { data: true, error: null };
const no = { data: false, error: null };
const broken = { data: null, error: { code: 'PGRST000' } };
const batch = (...ids) => ({ data: ids.map((b) => ({ batch_id: b })), error: null });
async function faculty(file, { rpc = {}, tables = {}, auth = USER } = {}) {
  state.rpc = { fn_has_permission: no, fn_batch_faculty_access_self: no, fn_can_evaluate_submission_self: no, ...rpc };
  state.tables = tables;
  const r = await runPage(file, auth);
  if (r.error && /SETUP/.test(r.error.message)) throw r.error;
  return r;
}
/** RBAC-FIX R-A: the team check is fn_has_permission('descriptive.evaluate'); any other key is answered "no". */
const evaluate = (r) => (a) => (a && a.p_key === 'descriptive.evaluate' ? (typeof r === 'function' ? r(a) : r) : no);
const opened = (r) => r.calls.some((c) => c.includes('DescriptiveService'));
async function checkStudentRefused() {
  const r = await faculty(FAC, { tables: { batch_memberships: batch('b1') } });
  assert(r.notFound && !opened(r), 'a student (a batch member the database refuses) must get a 404 before the queue is read');
}
test('F-01 /faculty/evaluations: a student → 404, also as an ordinary batch member; the queue is never read', async () => {
  const r = await faculty(FAC);
  assert(r.notFound && !opened(r), 'a student must get a 404');
  await checkStudentRefused();
  await firesWith('the refusal removed', GUARD, (s) => s.replace('if (answer === "no") notFound();', ''), checkStudentRefused);
  await firesWith('membership alone opens the page (the database not asked)', GUARD, (s) => s.replace('if (got.includes("yes")) return "yes";', 'if (got.length) return "yes";'), checkStudentRefused);
});
test('F-02 allowed: staff (the database says so) and batch faculty (fn_batch_faculty_access_self for one of their batches)', async () => {
  const s = await faculty(FAC, { rpc: { fn_has_permission: evaluate(yes) } });
  assert(opened(s) && !s.calls.some((c) => c.startsWith('service.')), 'staff: opened without the service role');
  const f = await faculty(FAC, { tables: { batch_memberships: batch('b1', 'b2') }, rpc: { fn_batch_faculty_access_self: (a) => (a.p_batch_id === 'b2' ? yes : no) } });
  assert(opened(f), 'faculty of the second batch must get in');
  const me = USER.data.user.id;
  assert(f.calls.includes(`service.batch_memberships.eq(user_id=${me})`) && f.calls.includes(`service.institute_batches.eq(institutes.owner_user_id=${me})`) && !f.calls.some((c) => c.startsWith('service.rpc')), 'the service role reads only the user’s own batch ids');
  const o = await faculty(FAC, { tables: { institute_batches: { data: [{ id: 'b9' }], error: null } }, rpc: { fn_batch_faculty_access_self: (a) => (a.p_batch_id === 'b9' ? yes : no) } });
  assert(opened(o), 'the owner of the institute must get in');
});
test('F-03 the role cannot be checked → refused (retry page), never opened', async () => {
  const cases = [
    ['the staff check fails', { rpc: { fn_has_permission: evaluate(broken) } }],
    ['the batch list fails', { tables: { batch_memberships: { data: null, error: { code: '42501' } } } }],
    ['the batch check fails', { tables: { batch_memberships: batch('b1') }, rpc: { fn_batch_faculty_access_self: broken } }],
    ['the call throws', { rpc: { fn_has_permission: evaluate(() => { throw new Error('fetch failed'); }) } }],
    ['the session is unreadable', { auth: DOWN }],
  ];
  const check = async () => { for (const [n, o] of cases) { const r = await faculty(FAC, o); assert(r.redirect === '/auth/unavailable?next=%2Ffaculty%2Fevaluations' && !opened(r), `${n}: not refused`); } };
  await check();
  const d = await faculty(FAC_ID, { rpc: { fn_can_evaluate_submission_self: broken } });
  assert(d.redirect && d.redirect.startsWith('/auth/unavailable') && !opened(d), 'one submission: the check fails → refused');
  await firesWith('an error treated as allowed', GUARD, (s) => s.replace('(r.error ? "unknown" :', '(r.error ? "yes" :'), check);
  return `${cases.length + 1} cases`;
});
test('F-04 /faculty/evaluations/[id]: fn_can_evaluate_submission(_self) for THIS submission decides, before anything is read', async () => {
  const seen = [];
  const can = (r) => (a, uid) => { seen.push({ args: a, uid }); return r; };
  const n = await faculty(FAC_ID, { rpc: { fn_can_evaluate_submission_self: can(no) } });
  assert(n.notFound && !opened(n), 'not allowed → 404');
  const y = await faculty(FAC_ID, { rpc: { fn_can_evaluate_submission_self: can(yes) } });
  assert(opened(y), 'allowed → the submission is read');
  // 179 G6: asked for THIS submission, as the session's own user (auth.uid()); the app passes no user id at all
  assert(seen.length === 2 && seen.every((x) => JSON.stringify(Object.keys(x.args)) === '["p_submission_id"]' && x.args.p_submission_id === Z && x.uid === USER.data.user.id), `asked with ${JSON.stringify(seen)}`);
});
/** A broken copy whose anchor is gone is a gate bug (SETUP), never a caught control. */
const swapOrSetup = (src, a, b) => { if (!src.includes(a)) throw new Error(`SETUP: anchor missing: ${a}`); return src.replace(a, b); };
const PERM_MIGRATION = read('supabase/migrations/20261220000178_team_access_model.sql');
/** The latest migration that defines fn_can_evaluate_submission (the grading rule as it stands: 179) and the _self wrappers. */
const gradingMigration = () => {
  const dir = path.join(ROOT, 'supabase/migrations');
  const f = fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort().filter((x) => /FUNCTION public\.fn_can_evaluate_submission\(p_submission_id/.test(fs.readFileSync(path.join(dir, x), 'utf8'))).pop();
  return read(`supabase/migrations/${f}`);
};
function checkDecider(src, migration) {
  const s = strip(src);
  assert(!/app_metadata|user_metadata|resolveRole|FACULTY|MENTOR|INSTITUTE_ADMIN|["']staff["']|["']admin["']/.test(s), 'a role list in the app code');
  assert(!/admin\.rpc\(/.test(s) && (s.match(/supabase\.rpc\("\w+"/g) || []).length === 3, 'the three checks must run in the user’s own session');
  // RBAC-FIX 179 (G6): the page asks the one-argument *_self helpers (identity = auth.uid() only) — never a user id
  assert(!/p_user_id/.test(s), 'the guard passes a user id to the database (179 G6: auth.uid() only)');
  const from = migration.slice(migration.indexOf('FUNCTION public.fn_can_evaluate_submission('));
  const fn = from.slice(0, from.indexOf('$function$;'));
  const selfFn = (name) => { const i = migration.indexOf(`CREATE FUNCTION public.${name}(`); return i < 0 ? '' : migration.slice(i, migration.indexOf('$;', i)); };
  assert(fn.includes('public.fn_has_batch_faculty_access(') && s.includes('"fn_batch_faculty_access_self"') && /SECURITY DEFINER[\s\S]*auth\.uid\(\) IS NOT NULL AND public\.fn_team__mfa_ok\(\) AND public\.fn_has_batch_faculty_access\(p_batch_id, auth\.uid\(\)\)/.test(selfFn('fn_batch_faculty_access_self')), 'fn_has_batch_faculty_access (via its _self wrapper on auth.uid()) must be what the grading rule uses');
  // RBAC-FIX R-A / 179: the team half is fn_has_permission('descriptive.evaluate') (178: the caller's own team rows, MFA
  // included) — the same key the grading rule asks (179 rewrote fn_can_evaluate_submission onto it)
  assert(/supabase\.rpc\("fn_has_permission", \{ p_key: "descriptive\.evaluate" \}\)/.test(s) && !/fn_jwt_is_/.test(s), 'the team check must be fn_has_permission("descriptive.evaluate") in the user’s session');
  assert(/CREATE FUNCTION public\.fn_has_permission\(p_key text\)[\s\S]{0,120}SECURITY DEFINER[\s\S]{0,200}auth\.uid\(\)[\s\S]{0,100}fn_team__mfa_ok\(\)/.test(PERM_MIGRATION), 'fn_has_permission (178): the caller’s own team rows, MFA included');
  assert(fn.includes("public.fn_has_permission('descriptive.evaluate')") && !/fn_jwt_is_/.test(fn), 'the grading rule and the page must ask the same key');
  assert(/NOT public\.fn_can_evaluate_submission\(p_submission_id, v_caller_id\)/.test(migration) && s.includes('"fn_can_evaluate_submission_self"') && /SECURITY DEFINER[\s\S]*auth\.uid\(\) IS NOT NULL AND public\.fn_team__mfa_ok\(\) AND public\.fn_can_evaluate_submission\(p_submission_id, auth\.uid\(\)\)/.test(selfFn('fn_can_evaluate_submission_self')), 'grading itself asks fn_can_evaluate_submission (the page via its _self wrapper)');
}
test('F-05 the decision is the database’s: no role name in app code; the same functions as the grading rule', async () => {
  const src = read(GUARD);
  const mig = gradingMigration();
  checkDecider(src, mig);
  await fires('a role list copied into the guard', () => checkDecider(`${src}\nconst ROLES = ["FACULTY", "MENTOR"];`, mig));
  await fires('the service role decides', () => checkDecider(swapOrSetup(src, 'supabase.rpc("fn_batch_faculty_access_self"', 'admin.rpc("fn_batch_faculty_access_self"'), mig));
  await fires('a user id passed to the database (179 G6)', () => checkDecider(swapOrSetup(src, '{ p_submission_id: submissionId }', '{ p_submission_id: submissionId, p_user_id: userId }'), mig));
  await fires('the guard asks another permission (RBAC-FIX R-A)', () => checkDecider(swapOrSetup(src, 'p_key: "descriptive.evaluate"', 'p_key: "team.dashboard"'), mig));
});
// ---------- whose batches: the verified session only ----------
const FORGED = 'bbbbbbbb-0000-4000-8000-00000000000f'; // a real faculty member; the attacker (USER) is an ordinary student
const ME = USER.data.user.id;
const NAMES = ['user_id', 'userId', 'uid', 'id_user', 'p_user_id', 'owner_user_id', 'sub'];
const forgedRequest = {
  query: Object.fromEntries(NAMES.map((n) => [n, FORGED])),
  params: Object.fromEntries(NAMES.map((n) => [n, FORGED])),
  headers: Object.fromEntries(['x-user-id', 'x-forwarded-user', 'x-supabase-user', ...NAMES].map((n) => [n, FORGED])),
  cookies: Object.fromEntries(NAMES.map((n) => [n, FORGED])),
};
/** The forged request must behave exactly like the honest one: same answer, same reads, the forged id asked for nowhere. */
async function checkForgedId() {
  for (const file of [FAC, FAC_ID]) {
    const asked = [];
    // 179 G6: the database answers for auth.uid() (the verified session's user), whatever the request carries
    const facultyOnly = (a, uid) => { asked.push(uid); return uid === FORGED ? yes : no; };
    const world = {
      rpc: { fn_batch_faculty_access_self: facultyOnly, fn_can_evaluate_submission_self: facultyOnly },
      tables: { batch_memberships: (uid) => batch(uid === FORGED ? 'faculty-batch' : 'my-batch'), institute_batches: (uid) => ({ data: uid === FORGED ? [{ id: 'owned-batch' }] : [], error: null }) },
      // user_metadata is user-editable: an id planted there must not count either
      auth: { data: { user: { ...USER.data.user, user_metadata: { user_id: FORGED, id: FORGED, sub: FORGED } } }, error: null },
    };
    const honest = await faculty(file, world);
    state.request = forgedRequest;
    let forged;
    try { forged = await faculty(file, world); } finally { state.request = {}; }
    assert(honest.notFound && forged.notFound && !opened(forged), `${file}: a forged user id opened the page`);
    assert(JSON.stringify(forged.calls) === JSON.stringify(honest.calls), `${file}: a forged user id changed what is read`);
    assert(!forged.calls.some((c) => c.includes(FORGED)) && asked.length >= 2 && asked.every((u) => u === ME), `${file}: asked for ${[...new Set(asked)]}`);
  }
}
test('F-06 a forged user id in the request (URL, params, headers, cookies, user_metadata) changes nothing', async () => {
  await checkForgedId();
  const CALL = 'await facultyAnswer(session.user.id,';
  const take = (expr) => (s) => s.replace(CALL, `await facultyAnswer(${expr} ?? session.user.id,`);
  await firesWith('the id taken from a header', GUARD, take('(await require("next/headers").headers()).get("x-user-id")'), checkForgedId);
  await firesWith('the id taken from a cookie', GUARD, take('(await require("next/headers").cookies()).get("user_id")?.value'), checkForgedId);
  await firesWith('the id taken from user_metadata', GUARD, take('session.user.user_metadata.user_id'), checkForgedId);
  await firesWith('the id taken from the URL', GUARD, take('opts.userId'), checkForgedId, {
    [FAC]: (s) => s.replace('EvaluationsQueuePage()', 'EvaluationsQueuePage({ searchParams })').replace('path: "/faculty/evaluations" }', 'path: "/faculty/evaluations", userId: (await searchParams).user_id }'),
  });
  return '2 pages; 4/4 negative controls';
});
function checkLookup(guard, session, sessionState) {
  const s = strip(guard);
  for (const [n, src] of [['require-faculty', guard], ['session', session]]) assert(/^import "server-only";/.test(src), `${n} is not server-only`);
  assert(/client\.auth\.getUser\(\)/.test(sessionState) && !/getSession\(|getClaims\(/.test(strip(session) + strip(sessionState) + s), 'the session must come from getUser()');
  assert((s.match(/^export [^\n]*/gm) || []).join() === 'export async function requireFacultyPage(opts: { path: string; submissionId?: string }): Promise<{ userId: string }> {', 'one export only, and it takes no user id');
  assert((s.match(/facultyAnswer\(/g) || []).length === 2 && s.includes('await facultyAnswer(session.user.id, opts.submissionId)') && (s.match(/ownBatchIds\(/g) || []).length === 2 && s.includes('await ownBatchIds(userId)'), 'the user id must be the session’s, all the way to the lookup');
  assert(!/searchParams|formData|headers\(|cookies\(|request/i.test(s), 'the guard reads request input');
  const reads = [...s.matchAll(/admin\s*\.([\s\S]*?)(?:,\n|;)/g)].map((m) => m[1]);
  assert(reads.join(' | ') === 'from("batch_memberships").select("batch_id").eq("user_id", userId) | from("institute_batches").select("id, institutes!inner(owner_user_id)").eq("institutes.owner_user_id", userId)', `the service role must do exactly the two own-batch reads: ${reads.join(' | ')}`);
  assert(!/\.(insert|update|upsert|delete)\(/.test(s), 'a write in the guard');
  assert(s.includes('return [...new Set([...member.data.map((m) => m.batch_id), ...owned.data.map((b) => b.id)])];'), 'the lookup must return ids only');
}
test('F-07 the batch lookup: server-only, getUser(), two reads filtered by the session user, ids only, no write', async () => {
  const [g, s, st] = [GUARD, 'lib/auth/session.ts', 'lib/auth/session-state.ts'].map(read);
  checkLookup(g, s, st);
  const controls = [
    ['server-only removed', g.replace('import "server-only";\n', ''), s, st],
    ['the unverified cookie session', g, s, st.replace('client.auth.getUser()', 'client.auth.getSession()')],
    ['the lookup exported', g.replace('async function facultyAnswer(', 'export async function facultyAnswer('), s, st],
    ['a user id option', g.replace('submissionId?: string })', 'submissionId?: string; userId?: string })'), s, st],
    ['more columns read', g.replace('.select("batch_id")', '.select("*")'), s, st],
    ['the user filter dropped', g.replace('.eq("user_id", userId)', ''), s, st],
    ['a write', g.replace('if (member.error', 'await admin.from("batch_memberships").delete().eq("user_id", userId);\n  if (member.error'), s, st],
  ];
  for (const [n, a, b, c] of controls) {
    if (a === g && b === s && c === st) throw new Error(`SETUP: ${n} changed nothing`);
    await fires(n, () => checkLookup(a, b, c));
  }
  return `${controls.length}/${controls.length} negative controls`;
});
test('W-01 wired: the offline gate, the server probe and the anonymous smoke', () => {
  const wf = read('.github/workflows/ci-gates.yml');
  assert(/^ {10}q PAGE-AUTH node scripts\/test_page_auth\.cjs \|\| fail=1$/m.test(wf), 'PAGE-AUTH is not an offline gate');
  assert(/"\$Q PAGE-AUTH-PROBE -- node scripts\/test_page_auth\.cjs --probe"/.test(wf), 'PAGE-AUTH-PROBE is not in the server checks');
  assert(/PAGE-AUTH signed out/.test(read('scripts/smoke/anonymous-smoke.cjs')), 'the anonymous smoke does not check the redirects');
});

// ---------- over HTTP ----------
async function probe() {
  const BASE = process.env.BASE_URL;
  assert(/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE || ''), '--probe needs BASE_URL on a local host (scripts/live/with-server.cjs)');
  const get = async (p, headers = {}) => { const r = await fetch(BASE + p, { redirect: 'manual', headers }); return { status: r.status, loc: (r.headers.get('location') || '').replace(/^https?:\/\/[^/]+/, ''), robots: r.headers.get('x-robots-tag') || '', html: await r.text() }; };
  const all = async (paths, bad) => { const out = []; for (const p of paths) { const r = await get(p); if (bad(p, r)) out.push(`${p} ${r.status} ${r.loc} ${r.robots}`); } assert(!out.length, out.join(' | ')); };
  const always = SIGNED_IN.filter((r) => !r.enabled).map((r) => sample(r.route)).concat('/faculty/evaluations', `/faculty/evaluations/${Z}`);
  tests.length = 0;
  test('H-01 signed out → 307 to sign-in with the return path (first load and client navigation)', async () => {
    await all(always, (p, r) => r.status !== 307 || r.loc !== login(p) || !/noindex/.test(r.robots));
    const q = await get('/mistakes?status=UNRESOLVED&_rsc=abc12', { RSC: '1' });
    assert(q.status === 307 && q.loc.startsWith(login('/mistakes?status=UNRESOLVED')), `client navigation → ${q.status} ${q.loc}`);
    return `${always.length} pages`;
  });
  test('H-02 public pages still 200; fixture screens still 404', async () => {
    const pub = ['/', '/about', '/pricing', '/privacy', '/terms', '/contact', '/help', '/exams', '/auth/login', '/auth/signup'];
    await all(pub, (_p, r) => r.status !== 200 || r.loc);
    await all(FIXTURES, (_p, r) => r.status !== 404);
    return `${pub.length} public, ${FIXTURES.length} fixtures`;
  });
  test('H-03 outage (a session cookie, Supabase refused): /faculty → retry page; a student page shows the retry state, never sign-in', async () => {
    const { readEnv } = require('./db/_db-env.cjs');
    const ref = new URL(readEnv()('NEXT_PUBLIC_SUPABASE_URL')).hostname.split('.')[0];
    const b64u = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    // a well-formed, never-validated session (the same technique as test_auth1.cjs --resilience; nothing leaves this machine)
    const user = { id: Z, aud: 'authenticated', role: 'authenticated', email: 'page-auth@example.test', app_metadata: { role: 'admin' }, user_metadata: {} };
    const jwt = `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u({ sub: Z, aud: 'authenticated', role: 'authenticated', exp: now + 3600 })}.${b64u('not-a-signature')}`;
    const cookie = `sb-${ref}-auth-token=base64-${b64u({ access_token: jwt, token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: 'not-a-refresh-token', user })}`;
    for (const p of ['/faculty/evaluations', `/faculty/evaluations/${Z}`]) {
      const r = await get(p, { cookie });
      assert(r.status === 307 && r.loc === `/auth/unavailable?${new URLSearchParams({ next: p })}`, `${p} → ${r.status} ${r.loc}`);
    }
    for (const p of ['/billing', '/notifications', '/mistakes', '/mistakes/drill']) {
      const r = await get(p, { cookie });
      assert(r.status === 200 && !r.loc && /<div[^>]* data-session-unavailable/.test(r.html), `${p} → ${r.status} ${r.loc || 'no retry state'}`);
    }
  });
  await run('PAGE-AUTH probe');
}

async function run(title) {
  let failed = 0;
  for (const [name, fn] of tests) {
    try { const info = await fn(); console.log(`  PASS  ${name}${info ? ` — ${info}` : ''}`); } catch (e) { failed++; mutations.clear(); console.log(`  FAIL  ${name}\n        ${String(e.message || e).slice(0, 2500)}`); }
  }
  console.log(`\n${title}: ${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
}
(PROBE ? probe() : run('PAGE-AUTH')).catch((e) => { console.error(`FAIL ${e.message}`); process.exit(1); });
