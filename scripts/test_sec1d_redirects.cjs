/**
 * COURAGE LIBRARY — SEC-1D REDIRECT SANITIZING + PII PAGE ROLE FLIPS
 *
 * Part 1  sanitizer unit tests (lib/auth/safe-redirect.ts): ≥25 hostile inputs fall back safely; valid
 *         paths (incl. query on non-admin paths) are preserved, fragments stripped; admin variant.
 * Part 2  one implementation: require-admin's sanitizeAdminNext and middleware both use the shared one.
 * Part 3  execution: app/(site)/auth/callback GET and loginAction run with mocks — hostile `next` never leaves
 *         the origin; no string concatenation of origin + next.
 * Part 4  role flips: gamification / billing / live-tests results pages + their actions admin-only.
 * Part 5  (--live [baseUrl]) login honours `next` (qa-student); callback stays on origin; qa-staff gets
 *         not-found (no data) on /admin/gamification and /admin/billing; qa-admin → 200.
 *
 * Run: node scripts/test_sec1d_redirects.cjs [--live [http://localhost:3100 | https://…]]
 */

const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const LIVE = argv.includes('--live');
const LIVE_BASE = (LIVE && /^https?:\/\//.test(argv[argv.indexOf('--live') + 1] || '')) ? argv[argv.indexOf('--live') + 1].replace(/\/$/, '') : 'http://localhost:3100';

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

// ---------- mocks (offline parts) ----------
class RedirectSignal extends Error { constructor(url) { super('NEXT_REDIRECT ' + url); this.url = url; } }
const authMock = { exchangeOk: true, signInOk: true };
const MOCKS = {
  'server-only': {},
  'next/navigation': { redirect: (u) => { throw new RedirectSignal(u); }, notFound: () => { throw new Error('NEXT_NOT_FOUND'); } },
  '@/lib/supabase/server': {
    createServerSupabaseClient: async () => ({
      auth: {
        exchangeCodeForSession: async () => (authMock.exchangeOk ? { data: { user: { id: 'u1' } }, error: null } : { data: {}, error: { message: 'bad code' } }),
        getUser: async () => ({ data: { user: null }, error: null }),
        signInWithPassword: async () => (authMock.signInOk ? { data: { user: { id: 'u1' } }, error: null } : { data: {}, error: { message: 'Invalid login credentials' } }),
      },
    }),
  },
  '@/services/user-profile.service': { UserProfileService: { ensureProfile: async () => undefined } },
};
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(MOCKS, request)) return MOCKS[request];
  return originalLoad.call(this, request, parent, isMain);
};

// ---------- harness ----------
let passed = 0;
let failed = 0;
const lines = [];
async function test(name, fn) {
  try { const info = await fn(); passed++; lines.push(`  PASS  ${name}${info ? ' — ' + info : ''}`); } catch (e) { failed++; lines.push(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 2500)}`); }
}
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const show = (v) => JSON.stringify(String(v).slice(0, 60));

const HOSTILE = [
  '//evil.com', '///evil.com', '/\\evil.com', '\\\\evil.com', '\\/evil.com', '@evil.com', '/@evil.com', '/login@evil.com',
  'https://evil.com', 'http:evil.com', 'javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<script>x</script>',
  '%2F%2Fevil.com', '/%2F%2Fevil.com', '/%2fevil.com', '/%252F%252Fevil.com', '/%5Cevil.com', '/%5cevil.com', '%5C%5Cevil.com',
  '\t//evil.com', '/\t/evil.com', '\n/evil', '/\r\nLocation: https://evil.com', '/%0d%0aSet-Cookie:x=1', '/%00evil', '/\u0000evil',
  '/..//evil.com', '/../evil', '/a/../../evil', '/%2e%2e/evil', '/./evil', '/' + 'a'.repeat(600),
  '／／evil.com', '/／evil.com', '/%E2%80%AEevil', '/ evil', ' /mistakes', 'evil.com', '', '/%', '/%zz',
];
const VALID = [
  ['/', '/'], ['/mistakes', '/mistakes'], ['/dashboard', '/dashboard'], ['/auth/update-password', '/auth/update-password'],
  ['/mock-tests/ssc-cgl-tier-1-full-mock', '/mock-tests/ssc-cgl-tier-1-full-mock'], ['/mock-tests?tab=daily&page=2', '/mock-tests?tab=daily&page=2'],
  ['/dashboard#section', '/dashboard'], ['/articles/some-slug?ref=home#top', '/articles/some-slug?ref=home'], ['/admin/lessons/legacy', '/admin/lessons/legacy'],
];

(async () => {
  const sr = require(path.join(ROOT, 'lib/auth/safe-redirect.ts'));

  // ===================== Part 1: sanitizer =====================
  await test(`U-01 ${HOSTILE.length} hostile inputs → fallback "/"`, async () => {
    assert(HOSTILE.length >= 25, 'need ≥25 hostile inputs');
    const bad = HOSTILE.filter((h) => sr.sanitizeRedirectPath(h) !== '/').map((h) => `${show(h)} → ${show(sr.sanitizeRedirectPath(h))}`);
    assert(bad.length === 0, bad.join('\n        '));
    return `${HOSTILE.length}/${HOSTILE.length}`;
  });
  await test('U-02 non-string / null / undefined / objects → fallback; custom fallback honoured', async () => {
    for (const v of [null, undefined, 42, {}, ['/x'], true]) assert(sr.sanitizeRedirectPath(v) === '/', `value ${String(v)}`);
    assert(sr.sanitizeRedirectPath('//evil.com', '/dashboard') === '/dashboard');
    assert(sr.sanitizeRedirectPath('//evil.com', '') === '');
  });
  await test(`U-03 ${VALID.length} valid paths preserved (query kept on non-admin paths, fragment stripped)`, async () => {
    const bad = VALID.filter(([i, o]) => sr.sanitizeRedirectPath(i) !== o).map(([i, o]) => `${show(i)} → ${show(sr.sanitizeRedirectPath(i))} (expected ${o})`);
    assert(bad.length === 0, bad.join('\n        '));
  });
  await test('U-04 length limit: 512 accepted, 513 rejected', async () => {
    const ok = '/' + 'a'.repeat(511);
    assert(sr.sanitizeRedirectPath(ok) === ok && sr.sanitizeRedirectPath(ok + 'a') === '/');
  });
  await test('U-05 sanitizeAdminPath: /admin paths only, no query; hostile → /admin', async () => {
    const cases = [['/admin', '/admin'], ['/admin/lessons/legacy', '/admin/lessons/legacy'], ['/admin/live-tests', '/admin/live-tests'], ['/admin?x=1', '/admin'], ['/admin/lessons/legacy?tab=x', '/admin/lessons/legacy'],
      ['/notadmin', '/admin'], ['/adminx', '/admin'], ['/dashboard', '/admin'], ...HOSTILE.map((h) => [h, '/admin'])];
    const bad = cases.filter(([i, o]) => sr.sanitizeAdminPath(i) !== o).map(([i, o]) => `${show(i)} → ${show(sr.sanitizeAdminPath(i))} (expected ${o})`);
    assert(bad.length === 0, bad.join('\n        '));
    return `${cases.length} cases`;
  });
  await test('U-06 safeRedirectUrl: always same origin (hostile and valid)', async () => {
    const origin = 'https://app.example';
    for (const h of HOSTILE) { const u = sr.safeRedirectUrl(h, origin); assert(u.origin === origin && u.pathname === '/', `${show(h)} → ${u.href}`); }
    assert(sr.safeRedirectUrl('/mistakes?x=1', origin).href === 'https://app.example/mistakes?x=1');
  });

  // ===================== Part 2: one implementation =====================
  await test('O-01 sanitizeAdminNext delegates to the shared sanitizer; middleware imports it; no duplicate regex', async () => {
    const ra = read('lib/auth/require-admin.ts');
    const mw = read('lib/supabase/middleware.ts');
    assert(/import \{ sanitizeAdminPath \} from "@\/lib\/auth\/safe-redirect"/.test(ra) && /return sanitizeAdminPath\(path\);/.test(ra), 'require-admin does not delegate');
    assert(/import \{ sanitizeAdminPath \} from "@\/lib\/auth\/safe-redirect"/.test(mw) && !/function sanitizeAdminNext/.test(mw), 'middleware keeps its own copy');
    assert(!/\^\\\/admin\(/.test(ra) && !/\^\\\/admin\(/.test(mw), 'admin path regex duplicated outside safe-redirect');
    assert(!/^\s*import\s+["']server-only["']/m.test(read('lib/auth/safe-redirect.ts')), 'safe-redirect must not be server-only');
  });

  // ===================== Part 3: execution =====================
  await test('C-01 callback: hostile next → redirect stays on the request origin (success path)', async () => {
    const { GET } = require(path.join(ROOT, 'app/(site)/auth/callback/route.ts'));
    authMock.exchangeOk = true;
    const origin = 'https://app.example';
    const bad = [];
    for (const h of HOSTILE) {
      const res = await GET(new Request(`${origin}/auth/callback?code=c&next=${encodeURIComponent(h)}`));
      const loc = new URL(res.headers.get('location'));
      if (loc.origin !== origin || loc.pathname !== '/') bad.push(`${show(h)} → ${loc.href}`);
    }
    assert(bad.length === 0, bad.join('\n        '));
    return `${HOSTILE.length} hostile`;
  });
  await test('C-02 callback: valid next kept, missing next → /dashboard, bad code → same-origin login error', async () => {
    const { GET } = require(path.join(ROOT, 'app/(site)/auth/callback/route.ts'));
    const origin = 'https://app.example';
    authMock.exchangeOk = true;
    const a = new URL((await GET(new Request(`${origin}/auth/callback?code=c&next=%2Fauth%2Fupdate-password`))).headers.get('location'));
    const b = new URL((await GET(new Request(`${origin}/auth/callback?code=c`))).headers.get('location'));
    authMock.exchangeOk = false;
    const c = new URL((await GET(new Request(`${origin}/auth/callback?code=c&next=%2F%2Fevil.com`))).headers.get('location'));
    authMock.exchangeOk = true;
    assert(a.href === `${origin}/auth/update-password`, a.href);
    assert(b.href === `${origin}/dashboard`, b.href);
    assert(c.origin === origin && c.pathname === '/auth/login', c.href);
  });
  await test('C-03 callback source: no origin + next string concatenation', async () => {
    const s = read('app/(site)/auth/callback/route.ts');
    assert(!/\$\{origin\}\$\{/.test(s) && !/origin\s*\+\s*next/.test(s), 'string concatenation found');
    assert(/safeRedirectUrl\(/.test(s));
  });
  await test('C-04 loginAction: hostile next → "/", valid → kept, empty → /dashboard, failed sign-in → no redirect', async () => {
    const { loginAction } = require(path.join(ROOT, 'app/(site)/auth/actions.ts'));
    const run = async (next) => {
      const fd = new FormData(); fd.set('email', 'a@b.test'); fd.set('password', 'x'); if (next !== undefined) fd.set('next', next);
      // AUTH-SIGNED-IN-REDIRECT (owner 24 Dec 2026): a success RETURNS the safe target (full page load in the browser)
      try { const result = await loginAction(null, fd); if (result && result.code === 'signed-in') return { redirect: result.to }; return { result }; } catch (e) { if (e instanceof RedirectSignal) return { redirect: e.url }; throw e; }
    };
    authMock.signInOk = true;
    const bad = [];
    for (const h of HOSTILE.filter((x) => x !== '')) { const r = await run(h); if (r.redirect !== '/') bad.push(`${show(h)} → ${JSON.stringify(r)}`); }
    const v = await run('/mistakes'); if (v.redirect !== '/mistakes') bad.push(`/mistakes → ${JSON.stringify(v)}`);
    const q = await run('/mock-tests?tab=daily'); if (q.redirect !== '/mock-tests?tab=daily') bad.push(`query → ${JSON.stringify(q)}`);
    const e = await run(''); if (e.redirect !== '/dashboard') bad.push(`empty → ${JSON.stringify(e)}`);
    const n = await run(undefined); if (n.redirect !== '/dashboard') bad.push(`absent → ${JSON.stringify(n)}`);
    authMock.signInOk = false;
    const f = await run('//evil.com'); if (f.redirect || !f.result || !f.result.error) bad.push(`failed sign-in → ${JSON.stringify(f)}`);
    authMock.signInOk = true;
    assert(bad.length === 0, bad.join('\n        '));
  });
  await test('C-05 login page passes `next` to the action via a hidden field (sanitized server-side)', async () => {
    // AUTH-1 2b-1 split the login page: server page.tsx + client login-form.tsx (markup unchanged)
    const s = read('app/(auth)/auth/login/page.tsx') + read('app/(auth)/auth/login/login-form.tsx');
    assert(/searchParams\.get\("next"\)/.test(s) && /<input type="hidden" name="next" value=\{next\} \/>/.test(s));
    assert(/sanitizeRedirectPath\(next\)/.test(read('app/(site)/auth/actions.ts')));
  });

  // ===================== Part 4: role flips (static) =====================
  // RBAC-FIX R-A: "admin-only" = every key the guard names is one the Staff preset lacks (lib/auth/permissions.ts)
  const STAFF_KEYS = require('./lib/rbac-access-fixture.cjs').readPresets(ROOT).presets.staff.permissions;
  const keysOf = (call) => [...String(call).matchAll(/"([a-z_]+\.[a-z_]+)"/g)].map((m) => m[1]);
  const adminOnlyCall = (call) => /permission:/.test(call) && keysOf(call).length > 0 && keysOf(call).every((k) => !STAFF_KEYS.includes(k));
  await test('R-01 pages admin-only: gamification, billing, live-tests/[id]/results', async () => {
    for (const p of ['app/(site)/admin/gamification/page.tsx', 'app/(site)/admin/payments/page.tsx', 'app/(site)/admin/live-tests/[id]/results/page.tsx']) {
      const call = (read(p).match(/requireAdminPage\(([^)]*)\)/) || [])[1] || '';
      assert(call && adminOnlyCall(call), `${p}: ${call}`);
    }
    assert(!adminOnlyCall('{ permission: "questions.view", path: "/x" }'), 'negative control: a staff key passed as admin-only');
  });
  await test('R-02 actions admin-only: updateRewardPolicyAction; legacy createSubscriptionPlanAction retired (PAY-1 B1); reports admin-only since F2 #79', async () => {
    const g = read('app/(site)/admin/gamification/actions.ts');
    const ga = (g.match(/export async function updateRewardPolicyAction[\s\S]{0,400}?guardAdminAction\((\{[^)]*\})\);/) || [])[1];
    assert(ga && adminOnlyCall(ga), `gamification action: ${ga}`);
    const a = read('app/(site)/admin/actions.ts');
    assert(!/export async function createSubscriptionPlanAction/.test(a), 'the legacy billing action must stay retired (PAY-1 B1)');
    // F2 (#79) supersedes the SEC-1D "reports stays staff" ruling: question reports are admin-only read
    // ADMIN-IA-1: the old /admin/reports + /admin/question-reports addresses redirect to the one admin-only page
    const { ADMIN_REDIRECTS } = { ADMIN_REDIRECTS: [...read('lib/admin/nav-redirects.ts').matchAll(/from: "([^"]+)", to: "([^"]+)"/g)].map((m) => ({ from: m[1], to: m[2] })) };
    assert(['/admin/reports', '/admin/question-reports'].every((f) => ADMIN_REDIRECTS.some((r) => r.from === f && r.to === '/admin/support/question-reports'))
      && adminOnlyCall((read('app/(site)/admin/support/question-reports/page.tsx').match(/requireAdminPage\((\{[^)]*path: "\/admin\/support\/question-reports" \})\)/) || [])[1] || ''), 'reports must be admin-only');
  });

  // ===================== Part 5: live =====================
  if (LIVE) {
    const { chromium } = require(path.join(ROOT, 'node_modules/playwright'));
    const browser = await chromium.launch({ channel: 'chrome', headless: true });
    const baseOrigin = new URL(LIVE_BASE).origin;
    // CI-FIX-1 (#74): Supabase CAPTCHA (Turnstile) is ON, so the login FORM cannot sign in from a test (and tests never
    // solve or bypass the captcha). Signed-in checks use a CAPTCHA-safe QA session (scripts/live/qa-session.cjs); the
    // `next` sanitising itself is covered offline (R-tests above with the mocked sign-in).
    const { qaBrowserLogin, qaSession, qaCookies, qaUserClient, aalOf, totpSecretFor } = require(path.join(ROOT, 'scripts/live/qa-session.cjs'));
    const loginTo = async (email) => {
      const ctx = await browser.newContext();
      try {
        await qaBrowserLogin(ctx, email, LIVE_BASE);
        return { ctx, page: await ctx.newPage() };
      } catch (e) {
        await ctx.close();
        throw new Error(`QA session failed (${email.split('@')[0]}: ${e.code || e.name})`);
      }
    };
    /** NEGATIVE login-page test: submit the real form (a fixed dummy password — never a real one) without a captcha
     *  token → the fixed captcha code is shown, the page stays on same-origin /auth/login, `next` is never followed */
    const formUnderCaptcha = async (next) => {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      try {
        await page.goto(`${LIVE_BASE}/auth/login?next=${encodeURIComponent(next)}`, { waitUntil: 'networkidle', timeout: 30000 });
        await page.fill('input[name="email"]', 'qa-student@courage-library.test');
        await page.fill('input[name="password"]', 'not-the-password-1');
        // SEC1D fix (owner, 2026-11-24): every main-frame navigation after the submit is recorded → "never redirected"
        const navs = [];
        page.on('framenavigated', (f) => { if (f === page.mainFrame()) navs.push(new URL(f.url())); });
        await page.click('button[type="submit"]');
        const err = page.locator('[data-auth-error]').first();
        await err.waitFor({ state: 'visible', timeout: 30000 });
        // AUTH-UX-1: a server captcha code renders the security card, which carries the code itself
        const card = page.locator('[data-security-check]').first();
        const cardVisible = await card.isVisible();
        const cardCode = cardVisible ? await card.getAttribute('data-auth-error') : null;
        return { code: await err.getAttribute('data-auth-error'), cardVisible, cardCode, url: new URL(page.url()), navs };
      } finally {
        await ctx.close();
      }
    };
    await test(`L-01 login form under CAPTCHA, ?next=/mistakes → security card with the fixed captcha code, stays on /auth/login, never redirected (${LIVE_BASE})`, async () => {
      const r = await formUnderCaptcha('/mistakes');
      assert(['captcha-failed', 'captcha-required'].includes(r.code), `code ${r.code}`);
      assert(r.cardVisible && r.cardCode === r.code, `security card ${r.cardVisible ? `code ${r.cardCode}` : 'not shown'}`);
      assert(r.url.origin === baseOrigin && r.url.pathname === '/auth/login', `${r.url.origin === baseOrigin ? 'same origin' : 'OTHER ORIGIN'} ${r.url.pathname}`);
      const away = r.navs.filter((u) => u.origin !== baseOrigin || u.pathname !== '/auth/login');
      assert(away.length === 0, `redirected: ${away.map((u) => (u.origin === baseOrigin ? u.pathname : 'OTHER ORIGIN')).join(', ')}`);
      return `${r.code} on the security card`;
    });
    await test('L-02 login form under CAPTCHA, ?next=//evil.com → security card with the fixed captcha code, same origin, never redirected', async () => {
      const r = await formUnderCaptcha('//evil.com');
      assert(['captcha-failed', 'captcha-required'].includes(r.code), `code ${r.code}`);
      assert(r.cardVisible && r.cardCode === r.code, `security card ${r.cardVisible ? `code ${r.cardCode}` : 'not shown'}`);
      assert(r.url.origin === baseOrigin && r.url.pathname === '/auth/login', `${r.url.origin === baseOrigin ? 'same origin' : 'OTHER ORIGIN'} ${r.url.pathname}`);
      const away = r.navs.filter((u) => u.origin !== baseOrigin || u.pathname !== '/auth/login');
      assert(away.length === 0, `redirected: ${away.map((u) => (u.origin === baseOrigin ? u.pathname : 'OTHER ORIGIN')).join(', ')}`);
      return `${r.code} on the security card`;
    });
    await test('L-03 /auth/callback?next=//evil.com (no valid code) → redirect stays on origin', async () => {
      for (let i = 1; i <= 3; i++) {
        try {
          const r = await fetch(`${LIVE_BASE}/auth/callback?code=invalid-sec1d&next=${encodeURIComponent('//evil.com')}`, { redirect: 'manual' });
          const loc = new URL(r.headers.get('location'), LIVE_BASE);
          assert([302, 303, 307, 308].includes(r.status) && loc.origin === baseOrigin, `HTTP ${r.status} → ${loc.origin === baseOrigin ? loc.pathname : 'OTHER ORIGIN'}`);
          return `HTTP ${r.status} → ${loc.pathname}`;
        } catch (e) { if (i === 3 || /assert|OTHER ORIGIN|HTTP/.test(e.message)) throw e; }
      }
    });
    const pageCheck = async (ctx, p) => {
      for (let i = 1; i <= 3; i++) {
        try {
          const r = await ctx.request.get(LIVE_BASE + p, { maxRedirects: 0, timeout: 30000 });
          return { status: r.status(), location: r.headers()['location'] || '', body: await r.text() };
        } catch { /* retry */ }
      }
      return { status: 0, body: '' };
    };
    const DATA = /\\?"(userName|userId|policyCode|baseCoins|priceInr|price_inr|durationDays|orders|plans|reasonCode|balanceAfter)\\?"\s*:/g;
    await test('L-04 qa-staff /admin/gamification, /admin/billing → not-found UI, no data', async () => {
      const s = await loginTo('qa-staff@courage-library.test');
      const bad = [];
      for (const p of ['/admin/gamification', '/admin/payments']) {
        const r = await pageCheck(s.ctx, p);
        const nf = r.status === 404 || (r.status === 200 && /NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/.test(r.body) && /<meta name="robots" content="noindex"/.test(r.body) && /Page Not Found/.test(r.body));
        const data = (r.body.match(DATA) || []).length;
        if (!nf || data) bad.push(`${p}: HTTP ${r.status}, not-found ${nf}, data keys ${data}`);
      }
      await s.ctx.close();
      assert(bad.length === 0, bad.join('\n        '));
    });
    // RBAC-FIX R-A (dispatch 50631466351): /admin/payments needs payments.view, an owner-only key the Admin preset lacks
    // → the QA admin gets the not-found UI (no data), like staff in L-04; gamification (rewards.manage, Admin preset) stays 200
    const notFoundUi = (r) => r.status === 404 || (r.status === 200 && /NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/.test(r.body) && /<meta name="robots" content="noindex"/.test(r.body) && /Page Not Found/.test(r.body));
    const l05Verdict = (res) => {
      const bad = [];
      const g = res['/admin/gamification'];
      const p = res['/admin/payments'];
      if (!g || g.status !== 200 || notFoundUi(g)) bad.push(`/admin/gamification: HTTP ${g && g.status} (expected 200, renders)`);
      if (!p || !notFoundUi(p) || (p.body.match(DATA) || []).length) bad.push(`/admin/payments: HTTP ${p && p.status} (expected the owner-only not-found UI, no data)`);
      return bad;
    };
    await test('L-05 qa-admin /admin/gamification → 200; /admin/payments (owner-only payments.view) → not-found UI, no data; negative controls', async () => {
      // negative controls: the old expectation (payments 200 with data) and a not-found gamification must both FAIL
      const nf = { status: 404, body: '' };
      const ok = { status: 200, body: '<h1>Payment orders</h1>"orders":[]' };
      assert(l05Verdict({ '/admin/gamification': ok, '/admin/payments': ok }).length > 0, 'negative control: payments 200 for the QA admin passed');
      assert(l05Verdict({ '/admin/gamification': nf, '/admin/payments': nf }).length > 0, 'negative control: gamification not-found passed');
      const s = await loginTo('qa-admin@courage-library.test');
      const res = {};
      for (const p of ['/admin/gamification', '/admin/payments']) {
        let r = await pageCheck(s.ctx, p);
        for (let i = 1; i < 3 && r.location && /\/auth\/login/.test(r.location); i++) r = await pageCheck(s.ctx, p); // middleware fails closed on network errors
        res[p] = r;
      }
      await s.ctx.close();
      const bad = l05Verdict(res);
      assert(bad.length === 0, bad.join('\n        '));
      return Object.entries(res).map(([p, r]) => `${p}: ${r.status}`).join(', ') + '; 2 negative controls FAIL';
    });
    // R-M L-06 (owner 2026-12-21): the real MFA check. MFA required (the QA admin's own fn_my_access, or the server env
    // forcing it) → an AAL1 session of the QA admin is sent to /admin/mfa and an AAL2 session gets in. Not required → the
    // AAL1 session gets in (before the team flag flip). The AAL1 session must really be AAL1, or the check proves nothing.
    const MFA_PATH = /^\/admin\/mfa(\?|$)/;
    const pathOf = (loc) => { try { return new URL(loc, LIVE_BASE).pathname + new URL(loc, LIVE_BASE).search; } catch { return ''; } };
    const getsIn = (r) => r && r.status === 200 && !notFoundUi(r);
    const l06Verdict = (x) => {
      const bad = [];
      if (x.aal1Aal !== 'aal1') bad.push(`AAL1 session is ${x.aal1Aal} (must be aal1)`);
      const r1 = x.aal1Res;
      if (x.required) {
        if (!(r1 && r1.status >= 300 && r1.status < 400 && MFA_PATH.test(pathOf(r1.location)))) bad.push(`MFA required: AAL1 /admin → HTTP ${r1 && r1.status} ${pathOf(r1 && r1.location) || ''} (expected a redirect to /admin/mfa)`);
        if (!x.secret) bad.push('MFA required but no TOTP secret configured for the QA admin (cannot reach AAL2)');
      } else if (!getsIn(r1)) bad.push(`MFA not required: AAL1 /admin → HTTP ${r1 && r1.status} (expected 200)`);
      if (x.secret) {
        if (x.aal2Aal !== 'aal2') bad.push(`AAL2 session is ${x.aal2Aal} (must be aal2)`);
        if (!getsIn(x.aal2Res)) bad.push(`AAL2 /admin → HTTP ${x.aal2Res && x.aal2Res.status} ${pathOf(x.aal2Res && x.aal2Res.location) || ''} (expected 200)`);
      }
      return bad;
    };
    await test('L-06 MFA for real: required → QA admin AAL1 /admin → /admin/mfa, AAL2 → in; not required → AAL1 in; 4 negative controls', async () => {
      const in200 = { status: 200, body: '<h1>Admin</h1>' };
      const toMfa = { status: 307, location: '/admin/mfa?next=%2Fadmin', body: '' };
      const good = { required: true, secret: true, aal1Aal: 'aal1', aal1Res: toMfa, aal2Aal: 'aal2', aal2Res: in200 };
      assert(l06Verdict(good).length === 0, 'control: the good case must pass: ' + l06Verdict(good).join('; '));
      assert(l06Verdict({ ...good, aal1Res: in200 }).length > 0, 'negative control: AAL1 let in while MFA required passed');
      assert(l06Verdict({ ...good, aal2Res: toMfa }).length > 0, 'negative control: AAL2 sent to /admin/mfa passed');
      assert(l06Verdict({ ...good, aal1Aal: 'aal2' }).length > 0, 'negative control: an AAL2 session used as the AAL1 probe passed');
      assert(l06Verdict({ ...good, required: false, aal1Res: toMfa }).length > 0, 'negative control: MFA not required but AAL1 redirected passed');
      const email = 'qa-admin@courage-library.test';
      const s1 = await qaSession(email, { aal1: true });
      const c1 = await qaUserClient(email, { session: s1 });
      const acc = await c1.rpc('fn_my_access');
      if (acc.error || !acc.data) throw new Error(`fn_my_access as the QA admin failed (${acc.error && acc.error.code})`);
      const required = acc.data.mfa_required === true || process.env.ADMIN_MFA_REQUIRED === 'true';
      const secret = Boolean(totpSecretFor(email));
      const fetchAdmin = async (session) => {
        const ctx = await browser.newContext();
        try {
          await ctx.addCookies(await qaCookies(email, LIVE_BASE, { session }));
          let r = await pageCheck(ctx, '/admin');
          for (let i = 1; i < 3 && r.location && /\/auth\/login/.test(r.location); i++) r = await pageCheck(ctx, '/admin'); // middleware fails closed on network errors
          return r;
        } finally { await ctx.close(); }
      };
      const x = { required, secret, aal1Aal: aalOf(s1.access_token), aal1Res: await fetchAdmin(s1) };
      if (secret) { const s2 = await qaSession(email); x.aal2Aal = aalOf(s2.access_token); x.aal2Res = await fetchAdmin(s2); }
      const bad = l06Verdict(x);
      assert(bad.length === 0, bad.join('\n        '));
      return `MFA required ${required}; AAL1 /admin → ${x.aal1Res.status} ${pathOf(x.aal1Res.location).split('?')[0] || ''}${secret ? `; AAL2 /admin → ${x.aal2Res.status}` : '; no TOTP secret (AAL2 part skipped)'}; 4 negative controls FAIL`;
    });
    await browser.close();
  }

  console.log(lines.join('\n'));
  console.log(`\nSEC-1D redirects + roles suite: ${passed}/${passed + failed} passed${LIVE ? ` (live: ${LIVE_BASE})` : ''}`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.log('SEC-1D SUITE ERROR', String(e && e.stack ? e.stack : e).slice(0, 1500)); process.exit(1); });
