#!/usr/bin/env node
/**
 * AUTH-SIGNED-IN-REDIRECT (owner bug 24 Dec 2026: a signed-in student saw the sign-in form INSIDE the student shell) —
 * offline gate (the REAL middleware and page guard on a fake session; no network, no secrets).
 *   R-1 THE landing rule (lib/auth/signed-out-only.ts): the safe `next` (THE safe-next rule, sanitizeRedirectPath) or
 *       /dashboard; hostile, encoded or protocol-relative values never leave the site; never back onto a
 *       signed-out-only page (no loop)
 *   R-2 the middleware: signed in + GET / HEAD of sign-in, sign-up or forgot → a real 307 (noindex) to the landing;
 *       signed out or session unreadable → the form; a POST (the sign-in action) passes; /auth/update-password and
 *       /auth/confirm keep working signed in
 *   R-3 the page guard (second layer) on all three pages, first thing the page does
 *   R-4 the shell: the four auth pages are never wrapped in the student shell
 *   R-5 after a successful sign-in (password AND Google): the action returns the safe target, the browser leaves with a
 *       FULL page load (window.location.replace), a same-site path only
 *   every rule has negative controls (a mutated copy must FAIL)
 * Run: node scripts/test_auth_signed_in_redirect.cjs
 */
require('./db/safe-net.cjs'); // SAFE-NET (prints only fixed texts; required for consistency)
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const ORIGIN = 'http://localhost:3100';
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

// ---------- harness (as PAGE-AUTH: TS transpile, mocks, per-run mutations) ----------
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return originalResolve.call(this, request.startsWith('@/') ? path.resolve(ROOT, request.slice(2)) : request, ...rest);
};
const mutations = new Map();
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

class Redirect extends Error {
  constructor(url) {
    super(`REDIRECT ${url}`);
    this.url = url;
  }
}
const NONE = { data: { user: null }, error: { name: 'AuthSessionMissingError', status: 400 } };
const DOWN = { data: { user: null }, error: { name: 'AuthRetryableFetchError', message: 'fetch failed', status: 0 } };
const USER = { data: { user: { id: 'aaaaaaaa-0000-4000-8000-00000000000c', email: 'student@courage-library.test', app_metadata: {}, user_metadata: {} } }, error: null };
const state = { auth: NONE };
const sessionClient = () => ({ auth: { getUser: async () => state.auth }, rpc: async () => ({ data: null, error: null }) });
const MOCKS = {
  'server-only': {},
  '@supabase/ssr': { createServerClient: () => ({ auth: { getUser: async () => state.auth } }) },
  'next/navigation': { redirect: (u) => { throw new Redirect(u); }, notFound: () => { throw new Error('NOT_FOUND'); } },
  'next/headers': { cookies: async () => ({ getAll: () => [], get: () => undefined, set: () => undefined }), headers: async () => new Map() },
  '@/lib/supabase/server': { createServerSupabaseClient: async () => sessionClient() },
  '@/config/env': { getAppEnv: () => ({ supabaseUrl: 'https://example.invalid', supabaseAnonKey: 'anon' }) },
};
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (Object.prototype.hasOwnProperty.call(MOCKS, request)) return MOCKS[request];
  return originalLoad.call(this, request, ...rest);
};
function fresh(file) {
  const drop = () => {
    for (const k of Object.keys(require.cache)) if (k.startsWith(ROOT + path.sep) && !k.includes(`${path.sep}node_modules${path.sep}`)) delete require.cache[k];
  };
  drop();
  try {
    return require(path.join(ROOT, file));
  } finally {
    drop();
  }
}
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
async function fires(label, fn) {
  let caught = null;
  try {
    await fn();
  } catch (e) {
    caught = String(e.message || e);
  }
  if (caught && /SETUP/.test(caught)) throw new Error(`${label}: ${caught}`);
  assert(caught, `negative control NOT caught: ${label}`);
}
async function firesWith(label, file, mutate, fn) {
  mutations.set(file, mutate);
  try {
    await fires(label, fn);
  } finally {
    mutations.clear();
  }
}
const mut = (a, b) => (src) => {
  const n = src.split(a).length - 1;
  if (n !== 1) throw new Error(`SETUP: ${n}× "${a.slice(0, 60)}"`);
  return src.replace(a, () => b);
};

const F = {
  rule: 'lib/auth/signed-out-only.ts',
  guard: 'lib/auth/signed-out-only-server.ts',
  mw: 'lib/supabase/middleware.ts',
  shell: 'components/shell/app-shell.tsx',
  // AUTH-FRAME-1 (owner OK 26 Dec 2026, R-4 via route groups): THE auth frame of the route group app/(auth)
  authLayout: 'app/(auth)/layout.tsx',
  frame: 'components/shell/auth-frame.tsx',
  footer: 'lib/site/footer-links.ts',
  actions: 'app/(site)/auth/actions.ts',
  google: 'app/(site)/auth/google-actions.ts',
  loginForm: 'app/(auth)/auth/login/login-form.tsx',
  gButton: 'components/auth/google-signin-button.tsx',
  leave: 'lib/auth/full-redirect.ts',
};
const PAGES = { '/auth/login': 'app/(auth)/auth/login/page.tsx', '/auth/signup': 'app/(auth)/auth/signup/page.tsx', '/auth/forgot-password': 'app/(auth)/auth/forgot-password/page.tsx' };

// ---------- R-1 ----------
const LANDING = [
  [undefined, '/dashboard'],
  ['', '/dashboard'],
  ['/mistakes', '/mistakes'],
  ['/practice/session?exam=ssc-cgl', '/practice/session?exam=ssc-cgl'],
  ['https://evil.example', '/dashboard'],
  ['//evil.example', '/dashboard'],
  ['/\\evil.example', '/dashboard'],
  ['%2F%2Fevil.example', '/dashboard'],
  ['/%2F%2Fevil.example', '/dashboard'],
  ['javascript:alert(1)', '/dashboard'],
  ['/auth/login', '/dashboard'],
  ['/auth/signup?next=/x', '/dashboard'],
  ['/auth/forgot-password/', '/dashboard'],
  [['/a', '/b'], '/dashboard'],
  ['/' + 'a'.repeat(600), '/dashboard'],
];
function landingProblems() {
  const { signedInLanding } = fresh(F.rule);
  const bad = [];
  for (const [inp, want] of LANDING) {
    const got = signedInLanding(inp);
    if (got !== want) bad.push(`${JSON.stringify(inp).slice(0, 40)} → ${got} (want ${want})`);
  }
  assert(!bad.length, bad.join(' | '));
}
test('R-1 the landing: safe next or /dashboard; never off-site; never back onto a signed-out-only page', async () => {
  landingProblems();
  await firesWith('the raw next (open redirect)', F.rule, mut('const target = sanitizeRedirectPath(next, "/dashboard");', 'const target = typeof next === "string" && next ? next : "/dashboard";'), landingProblems);
  await firesWith('no loop guard', F.rule, mut('return isSignedOutOnlyPage(target) ? "/dashboard" : target;', 'return target;'), landingProblems);
  return `${LANDING.length} cases · 2/2 negative controls caught`;
});

// ---------- R-2 ----------
const { NextRequest } = require(path.join(ROOT, 'node_modules/next/server'));
async function mw(p, { auth = NONE, method = 'GET' } = {}) {
  state.auth = auth;
  const res = await fresh(F.mw).updateSession(new NextRequest(ORIGIN + p, { method }));
  const loc = res.headers.get('location');
  return { status: res.status, loc: loc && loc.replace(ORIGIN, ''), origin: loc && new URL(loc).origin, robots: res.headers.get('x-robots-tag') };
}
async function middlewareProblems() {
  const bad = [];
  const expect307 = async (p, want, method = 'GET') => {
    const r = await mw(p, { auth: USER, method });
    if (r.status !== 307 || r.loc !== want || r.origin !== ORIGIN || r.robots !== 'noindex') bad.push(`signed in ${method} ${p} → ${r.status} ${r.loc} (${r.origin}) robots=${r.robots}; want 307 ${want}`);
  };
  const expectPass = async (p, auth, method = 'GET') => {
    const r = await mw(p, { auth, method });
    if (r.status === 307 || r.loc) bad.push(`${auth === USER ? 'signed in' : auth === DOWN ? 'session unreadable' : 'signed out'} ${method} ${p} → ${r.status} ${r.loc}; want the page`);
  };
  for (const page of Object.keys(PAGES)) {
    await expect307(page, '/dashboard');
    await expect307(`${page}?next=${encodeURIComponent('/mistakes')}`, '/mistakes');
    await expect307(`${page}?next=${encodeURIComponent('https://evil.example/x')}`, '/dashboard');
    await expect307(`${page}?next=${encodeURIComponent('//evil.example')}`, '/dashboard');
    await expect307(`${page}?next=${encodeURIComponent('/auth/login')}`, '/dashboard');
    await expect307(page, '/dashboard', 'HEAD');
    await expectPass(page, NONE);
    await expectPass(page, DOWN);
    await expectPass(page, USER, 'POST'); // the sign-in action itself
  }
  await expectPass('/auth/update-password', USER); // a recovery session is signed in
  await expectPass('/auth/confirm?token_hash=x&type=recovery', USER);
  assert(!bad.length, bad.join('\n'));
}
test('R-2 the middleware: signed in → a real 307 to the safe landing; signed out / unreadable / POST / reset pages pass', async () => {
  await middlewareProblems();
  await firesWith('the rule removed', F.mw, mut('if (session.state === "user" && pageRequest && isSignedOutOnlyPage(pathname)) {', 'if (false) {'), middlewareProblems);
  await firesWith('a POST (the sign-in action) redirected too', F.mw, mut('if (session.state === "user" && pageRequest && isSignedOutOnlyPage(pathname)) {', 'if (session.state === "user" && isSignedOutOnlyPage(pathname)) {'), middlewareProblems);
  await firesWith('the raw next (open redirect)', F.mw, mut('const landing = new URL(signedInLanding(request.nextUrl.searchParams.get("next")), target);', 'const landing = new URL(request.nextUrl.searchParams.get("next") || "/dashboard", target);'), middlewareProblems);
  await firesWith('update-password listed as signed-out-only', F.rule, mut('"/auth/forgot-password"];', '"/auth/forgot-password", "/auth/update-password"];'), middlewareProblems);
  return `${Object.keys(PAGES).length} pages × 9 cases + 2 reset routes · 4/4 negative controls caught`;
});

// ---------- R-3 ----------
async function guardProblems() {
  const bad = [];
  const run = async (auth, next) => {
    state.auth = auth;
    try {
      await fresh(F.guard).redirectIfSignedIn(next);
      return null;
    } catch (e) {
      if (e instanceof Redirect || /^REDIRECT /.test(e.message)) return e.url;
      throw e;
    }
  };
  if ((await run(USER, '/mistakes')) !== '/mistakes') bad.push('signed in + next=/mistakes did not go to /mistakes');
  if ((await run(USER, 'https://evil.example')) !== '/dashboard') bad.push('signed in + an off-site next did not fall back to /dashboard');
  if ((await run(NONE, '/mistakes')) !== null) bad.push('signed out was redirected');
  if ((await run(DOWN, '/mistakes')) !== null) bad.push('an unreadable session was redirected');
  for (const [route, file] of Object.entries(PAGES)) {
    const s = read(file);
    const body = (/export default async function \w+\(props: \{ searchParams: [^\n]*\) \{\n([\s\S]*?)\n\}/.exec(s) || [])[1] || '';
    const first = body.split('\n').find((l) => l.trim() && !l.trim().startsWith('//')) || '';
    if (first.trim() !== 'await redirectIfSignedIn((await props?.searchParams)?.next);') bad.push(`${route}: the guard is not the first thing the page does`);
  }
  assert(!bad.length, bad.join('\n'));
}
test('R-3 the page guard (second layer): signed in → the safe landing; signed out → the form; first line of all three pages', async () => {
  await guardProblems();
  await firesWith('the guard ignores the session', F.guard, mut('if (session.state === "user") redirect(signedInLanding(next));', 'if (session.state === "none") redirect(signedInLanding(next));'), guardProblems);
  const orig = read(PAGES['/auth/signup']);
  await fires('sign-up page without the guard', async () => {
    const file = path.join(ROOT, PAGES['/auth/signup']);
    const s = orig.replace('  await redirectIfSignedIn((await props?.searchParams)?.next);\n', '');
    const body = (/export default async function \w+\(props: \{ searchParams: [^\n]*\) \{\n([\s\S]*?)\n\}/.exec(s) || [])[1] || '';
    const first = body.split('\n').find((l) => l.trim() && !l.trim().startsWith('//')) || '';
    assert(first.trim() === 'await redirectIfSignedIn((await props?.searchParams)?.next);', `${file}: guard missing`);
  });
  return '4 sessions + 3 pages · 2/2 negative controls caught';
});

// ---------- R-4 ----------
// AUTH-FRAME-1 (owner OK 26 Dec 2026): the four auth pages are THE route group app/(auth) — its layout is THE auth frame,
// which never mounts the student shell; the frame is chosen by the route group, so a soft navigation or a server-action
// redirect can never carry the wrong one (rule kept, moved from the AppShell branch to the route group)
const AUTH_ROUTES = [...Object.keys(PAGES), '/auth/update-password'];
const authGroups = () => AUTH_ROUTES.map((r) => fs.readdirSync(path.join(ROOT, 'app')).filter((g) => fs.existsSync(path.join(ROOT, 'app', g, r.slice(1), 'page.tsx'))));
const SHELLS = /<StudentShell\b|<AppShell\b|<PublicShell\b|<StudentFooter\b|<PublicFooter\b/;
function shellProblems(src, footerSrc, frameSrc = read(F.frame), layoutSrc = read(F.authLayout), groups = authGroups()) {
  const why = [];
  const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  groups.forEach((g, k) => { if (g.join(',') !== '(auth)') why.push(`${AUTH_ROUTES[k]} must live only in app/(auth) (in ${g.join('+') || 'none'})`); });
  if (!/return <AuthFrame>\{children\}<\/AuthFrame>;/.test(strip(layoutSrc)) || SHELLS.test(strip(layoutSrc))) why.push('the app/(auth) layout must be THE auth frame only');
  if (SHELLS.test(strip(frameSrc)) || !/export (?:async )?function AuthFrame\b/.test(frameSrc)) why.push('the student shell is not skipped on the auth pages (THE auth frame mounts a shell)');
  if (/isAuthFooterPage\(|authPage/.test(strip(src))) why.push('the session shell must not decide the auth frame by the request path');
  if ((src.match(/<StudentShell\b/g) || []).length !== 1) why.push('a second StudentShell mount');
  const pages = (/AUTH_FOOTER_PAGES: readonly string\[\] = \[([^\]]*)\]/.exec(footerSrc) || [])[1] || '';
  for (const p of [...Object.keys(PAGES), '/auth/update-password']) if (!pages.includes(`"${p}"`)) why.push(`${p} is not an auth page for the shell`);
  return why;
}
test('R-4 the four auth pages are never wrapped in the student shell', async () => {
  const why = shellProblems(read(F.shell), read(F.footer));
  assert(!why.length, why.join('\n'));
  await fires('the shell back on auth pages', () => { const w = shellProblems(read(F.shell), read(F.footer), read(F.frame).replace('<AuthFooter />', '<StudentShell />')); assert(!w.length, w.join()); });
  await fires('an auth page back in the session group', () => { const w = shellProblems(read(F.shell), read(F.footer), undefined, undefined, [['(auth)'], ['(auth)', '(site)'], ['(auth)'], ['(auth)']]); assert(!w.length, w.join()); });
  await fires('the auth layout wraps the session shell', () => { const w = shellProblems(read(F.shell), read(F.footer), undefined, read(F.authLayout).replace('return <AuthFrame>{children}</AuthFrame>;', 'return <AppShell><AuthFrame>{children}</AuthFrame></AppShell>;')); assert(!w.length, w.join()); });
  await fires('the frame chosen by the request path again', () => { const w = shellProblems(read(F.shell).replace('if (account && !pathname.startsWith("/admin")) {', 'const authPage = isAuthFooterPage(pathname);\n  if (account && !pathname.startsWith("/admin") && !authPage) {'), read(F.footer)); assert(!w.length, w.join()); });
  await fires('sign-in dropped from the auth pages', () => { const w = shellProblems(read(F.shell), read(F.footer).replace('"/auth/login", ', '')); assert(!w.length, w.join()); });
  return '5/5 negative controls caught';
});

// ---------- R-5 ----------
function fullRedirectProblems(srcOf) {
  const why = [];
  for (const f of [F.actions, F.google]) {
    const s = srcOf(f);
    if (!s.includes('return { code: "signed-in", to: await postLoginTarget(supabase, target) };')) why.push(`${f}: success does not return the safe target`);
    if (/redirect\(await postLoginTarget\(/.test(s)) why.push(`${f}: a server redirect on success (soft navigation)`);
  }
  if (!/const target = typeof next === "string" && next !== "" \? sanitizeRedirectPath\(next\) : "\/dashboard";/.test(srcOf(F.actions))) why.push('loginAction: the target is not through the safe-next rule');
  if (!/sanitizeRedirectPath\(next, "\/dashboard"\)/.test(srcOf(F.google))) why.push('Google: the target is not through the safe-next rule');
  if (!/if \(state\?\.code === "signed-in"\) return leaveForSignedIn\(state\.to\);/.test(srcOf(F.loginForm))) why.push('sign-in form: no full page load on success');
  if (!/if \(r\.code === "signed-in"\) return leaveForSignedIn\(r\.to\);/.test(srcOf(F.gButton))) why.push('Google button: no full page load on success');
  // behaviour: same-site paths only
  const src = srcOf(F.leave);
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const m = { exports: {} };
  const went = [];
  const window = { location: { replace: (u) => went.push(u) } };
  new Function('module', 'exports', 'window', js)(m, m.exports, window);
  for (const [to, want] of [['/mistakes', '/mistakes'], ['/onboarding?x=1', '/onboarding?x=1'], ['//evil.example', '/dashboard'], ['/\\evil.example', '/dashboard'], ['https://evil.example', '/dashboard'], [undefined, '/dashboard'], ['', '/dashboard']]) {
    went.length = 0;
    m.exports.leaveForSignedIn(to);
    if (went[0] !== want) why.push(`leaveForSignedIn(${JSON.stringify(to)}) → ${went[0]} (want ${want})`);
  }
  return why;
}
test('R-5 after sign-in (password + Google): the safe target comes back, the browser leaves with a FULL page load', async () => {
  const why = fullRedirectProblems(read);
  assert(!why.length, why.join('\n'));
  const neg = (f, a, b) => () => { const w = fullRedirectProblems((x) => (x === f ? mut(a, b)(read(x)) : read(x))); assert(!w.length, w.join()); };
  await fires('loginAction back to a server redirect', neg(F.actions, 'return { code: "signed-in", to: await postLoginTarget(supabase, target) };', 'redirect(await postLoginTarget(supabase, target));'));
  await fires('the Google button ignores success', neg(F.gButton, '          if (r.code === "signed-in") return leaveForSignedIn(r.to);\n', ''));
  await fires('protocol-relative accepted in the browser', neg(F.leave, 'export const SAME_SITE_PATH = /^\\/(?![/\\\\])/;', 'export const SAME_SITE_PATH = /^\\//;'));
  return '7 targets · 3/3 negative controls caught';
});

(async () => {
  let passed = 0;
  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      const info = await fn();
      passed++;
      console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
    } catch (e) {
      failed++;
      console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 1200)}`);
    }
  }
  console.log(`AUTH-SIGNED-IN-REDIRECT: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
