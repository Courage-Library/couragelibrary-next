/**
 * AUTH-FRAME-1 screenshot + DOM targets (owner 26 Dec 2026, AUTH-UI-SPLIT item 0): every way from an auth page into the
 * app, and the exam console's entry and exit, walked on the REAL pages against the fake Supabase (data/auth-frame.cjs,
 * 127.0.0.1 only, throwaway key, made-up student). Each target ends on the page the student lands on; its visible frame
 * (shell header / visitor header / footers by kind / avatar / exam frame) is written to
 *   <tmp>/cl-auth-frame1-dom-<label>.json
 * which `node scripts/test_auth_frame1.cjs --dom <file>` checks (one shell header, one footer, one avatar; one exam frame
 * in the test; the shell back on result / dashboard). The "before" file (the old layout) is the negative control.
 *
 * Browser-side stand-ins only (never the app, never the fake): Google's sign-in script is replaced by a button that hands
 * the page a made-up ID token; the exam's submit API answers "submitted" so the console's own router.push to the result
 * runs (nothing is scored; the exam code is untouched).
 * Run: node scripts/fixtures/screenshots/run-screens.cjs --label before|after --build --data auth-frame --targets targets-frame.cjs --port 3391 --fake-port 54411 --out <dir outside the repo>
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { IDS } = require('../fake-supabase/data/auth-frame.cjs');

const LABEL = (() => {
  const i = process.argv.indexOf('--label');
  return i > 0 ? process.argv[i + 1] : 'run';
})();
const DOM_FILE = path.join(os.tmpdir(), `cl-auth-frame1-dom-${LABEL}.json`);
if (fs.existsSync(DOM_FILE)) fs.unlinkSync(DOM_FILE);
const STAGE_DIR = path.join(os.tmpdir(), `cl-auth-frame1-stages-${LABEL}`);

const ENV = {
  AGE_GATE_ENABLED: 'true',
  ONBOARDING_ENABLED: 'true',
  PRACTICE_ENABLED: 'true',
  PROFILES_ENABLED: 'true',
  MEMORY_LOCK_ENABLED: 'true',
  SUPPORT_TICKETS_ENABLED: 'true',
  PAYMENTS_ENABLED: 'false',
  PRO_ENABLED: 'false',
  AUTH_GOOGLE_ENABLED: 'true',
  NEXT_PUBLIC_GOOGLE_CLIENT_ID: 'fixture-000000.apps.googleusercontent.com',
  // the e-mail code counter key: a throwaway value made for this run (never a real key)
  OTP_COUNTER_HMAC_KEY: crypto.randomBytes(32).toString('hex'),
};

const EMAIL = 'aarav.student@example.test';
// passwords are fixed literals typed into the fake (CI-SUPPORT C-16 fixture exception: 127.0.0.1 only, never a QA password)
const wait = (page, ms = 500) => page.waitForTimeout(ms);
const visible = (page, sel) => page.locator(sel).locator('visible=true').first();

async function frame(page, name, vp) {
  const n = await page.evaluate(() => {
    const vis = (sel) => [...document.querySelectorAll(sel)].filter((x) => x.getClientRects().length && getComputedStyle(x).visibility !== 'hidden').length;
    return {
      url: location.pathname + location.search,
      studentTop: vis('header[data-student-top]'),
      visitorHeader: vis('header[data-visitor-header]'),
      shellHeader: vis('header[data-student-top], header[data-visitor-header]'),
      header: vis('header'), // all <header> elements (the auth heading is one: page content, not the frame)
      footer: vis('footer'),
      footerAuth: vis('footer[data-footer="auth"]'),
      footerStudent: vis('footer[data-footer="student"]'),
      footerPublic: vis('footer[data-footer="public"]'),
      main: vis('main'),
      avatar: vis('[data-account-toggle]'),
      examFrame: document.querySelectorAll('main[data-exam-focus]').length,
      examConsole: vis('[data-submit-test], [data-submit-test-sheet]'),
    };
  });
  const all = fs.existsSync(DOM_FILE) ? JSON.parse(fs.readFileSync(DOM_FILE, 'utf8')) : {};
  all[`${name}-${vp}`] = n;
  fs.writeFileSync(DOM_FILE, JSON.stringify(all, null, 1));
}

const leftAuth = (page) => page.waitForURL((u) => !u.pathname.startsWith('/auth/'), { timeout: 30000 });
async function settle(page) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await wait(page, 900);
}
async function typeCode(page) {
  await page.locator('[data-otp-box="0"]').waitFor({ timeout: 30000 });
  await page.locator('[data-otp-box="0"]').click();
  await page.keyboard.type('123456', { delay: 40 });
  await page.locator('[data-auth-submit]').click();
}
async function resetToUpdatePassword(page) {
  await page.fill('#forgot-email', EMAIL);
  await page.locator('[data-auth-submit]').click();
  await typeCode(page);
  await page.waitForURL((u) => u.pathname === '/auth/update-password', { timeout: 30000 });
  await settle(page);
}
/** a soft (client) navigation through Next's own router — only where the old frame hides every link to click */
const softGo = (page, href) => page.evaluate((h) => window.next.router.push(h), href);

const GSI_STUB = `window.google={accounts:{id:{initialize:function(o){window.__gsi=o},renderButton:function(el){var b=document.createElement('button');b.type='button';b.textContent='Continue with Google (fixture)';b.setAttribute('data-fake-gsi','');b.onclick=function(){window.__gsi.callback({credential:'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJmaXh0dXJlIn0.Zml4dHVyZQ'})};el.appendChild(b)},prompt:function(){},cancel:function(){},disableAutoSelect:function(){}}}};`;

/** target: start on `p` (signed in or out), run the flow, record the landing frame */
const t = (name, p, flow, opts = {}) => ({
  name,
  path: p,
  signedIn: !!opts.signedIn,
  setup: opts.setup,
  steps: async (page, vp) => {
    await wait(page, 600);
    try {
    await flow(page, vp, async (stage) => {
      await settle(page);
      await frame(page, `${name}~${stage}`, vp);
      // a stage on the way (the console, the result, Set new password) gets its own shot next to the landing one
      fs.mkdirSync(STAGE_DIR, { recursive: true });
      await page.screenshot({ path: path.join(STAGE_DIR, `${name}~${stage}-${vp}.png`), fullPage: true });
    });
    } catch (e) {
      // the run goes on: the failed flow is recorded (the gate reports it) with the page it stopped on
      const all = fs.existsSync(DOM_FILE) ? JSON.parse(fs.readFileSync(DOM_FILE, 'utf8')) : {};
      all[`${name}-${vp}~error`] = { url: new URL(page.url()).pathname, error: String((e && e.message) || e).split('\n')[0].slice(0, 200), text: (await page.locator('main').innerText().catch(() => '')).slice(0, 400) };
      fs.writeFileSync(DOM_FILE, JSON.stringify(all, null, 1));
    }
    await settle(page);
    await frame(page, name, vp);
  },
});

const ONLY = process.env.FRAME_ONLY ? process.env.FRAME_ONLY.split(',') : null; // debugging: run some targets only
module.exports = {
  env: ENV,
  ids: IDS,
  get pages() { return PAGES.filter((p) => !ONLY || ONLY.includes(p.name)); },
};
const PAGES = [
    // ---------------------------------------------------------------- auth success paths
    t('signin-password', '/auth/login', async (page) => {
      await page.fill('#login-email', EMAIL);
      await page.fill('input[name="password"]', 'Fixture-Only-Pass-2026');
      await page.locator('[data-auth-submit]').click();
      await leftAuth(page);
    }),
    t('signin-google', '/auth/login', async (page) => {
      await page.locator('[data-fake-gsi]').click({ timeout: 30000 });
      await leftAuth(page);
    }, { setup: (ctx) => ctx.route('https://accounts.google.com/gsi/client**', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: GSI_STUB })) }),
    t('signup-code', '/auth/signup', async (page) => {
      await page.fill('#signup-name', 'Aarav Sharma');
      await page.fill('#signup-email', EMAIL);
      await page.fill('input[name="password"]', 'Fixture-Only-Pass-2026');
      for (const box of await page.locator('main input[type="checkbox"]').all()) if (await box.isVisible()) await box.check();
      await page.locator('[data-auth-submit]').click();
      await typeCode(page);
      await leftAuth(page);
    }),
    // reset by code: the recovery session lands on Set new password (the auth frame, by design) …
    t('reset-code', '/auth/forgot-password', async (page) => {
      await resetToUpdatePassword(page);
    }),
    // … the new password signs every session out and goes to Sign in (signed out: the visitor frame) …
    t('reset-update', '/auth/forgot-password', async (page, vp, mark) => {
      await resetToUpdatePassword(page);
      await mark('update-password');
      await page.fill('#reset-password', 'Fixture-Only-Pass-2026x');
      await page.fill('#reset-confirm', 'Fixture-Only-Pass-2026x');
      await page.locator('[data-auth-submit]').click();
      await page.waitForURL((u) => u.pathname === '/auth/login', { timeout: 30000 });
    }),
    // … still signed in there, "Back to sign in" (a client link) → the signed-in redirect to the dashboard
    t('reset-back-link', '/auth/forgot-password', async (page, vp, mark) => {
      await resetToUpdatePassword(page);
      await mark('update-password');
      // the sign-in page sends this signed-in visitor on with a 307 that `next start` addresses to localhost: carry the
      // session the code just made to localhost (fixture detail, as signedin-direct-login)
      const ctx = page.context();
      await ctx.addCookies((await ctx.cookies()).filter((c) => c.domain === '127.0.0.1').map((c) => ({ name: c.name, value: c.value, domain: 'localhost', path: '/', httpOnly: false, sameSite: 'Lax' })));
      await page.getByRole('link', { name: 'Back to sign in' }).click();
      await leftAuth(page);
    }, { setup: async (ctx) => ctx.route(/^http:\/\/localhost:\d+\//, (r) => r.continue()) }),
    // … or the auth footer's Help (a client link) → an app page
    t('reset-footer-help', '/auth/forgot-password', async (page) => {
      await resetToUpdatePassword(page);
      await page.locator('footer[data-footer="auth"] a[href="/help"]').click();
      await page.waitForURL((u) => u.pathname === '/help', { timeout: 30000 });
    }),
    // signed in, a direct load of an auth page → the middleware's 307 (a full load: the control)
    // (`next start` builds the 307's address on localhost, not 127.0.0.1: the run lets localhost through and gives it the same
    // fake session cookie — a fixture detail; production redirects on its own host)
    t('signedin-direct-login', '/auth/login', async (page) => {
      await page.waitForURL((u) => !u.pathname.startsWith('/auth/'), { timeout: 30000 });
    }, {
      signedIn: true,
      setup: async (ctx, { fake }) => {
        await ctx.route(/^http:\/\/localhost:\d+\//, (r) => r.continue());
        await ctx.addCookies(fake.cookies().map((c) => ({ ...c, domain: 'localhost', path: '/', httpOnly: false, sameSite: 'Lax' })));
      },
    }),
    // signed out: an app page → Sign in by client navigation (the auth footer, not the public one)
    t('visitor-to-login', '/help', async (page, vp) => {
      // desktop: Sign in in the header; phone: the header's menu, then Sign in
      if (vp === 'phone') { await visible(page, '[data-drawer-toggle]').click(); await wait(page, 500); await visible(page, '[data-menu-item="signin"]').click(); }
      else await visible(page, 'header[data-visitor-header] a.cl-vh__signin').click();
      await page.waitForURL((u) => u.pathname === '/auth/login', { timeout: 30000 });
    }),
    // ---------------------------------------------------------------- exam console entry and exit
    // dashboard → Mock tests (sidebar / bottom bar) → the mock → "Continue test" (router.push) → the console
    t('exam-entry', '/dashboard', async (page, vp, mark) => {
      await visible(page, 'a[href="/mock-tests"]').click();
      await page.waitForURL((u) => u.pathname === '/mock-tests', { timeout: 30000 });
      await settle(page);
      const card = page.locator(`a[href="/mock-tests/${IDS.MOCK}"]`).locator('visible=true').first();
      if (await card.count()) await card.click();
      else await softGo(page, `/mock-tests/${IDS.MOCK}`);
      await page.waitForURL((u) => u.pathname === `/mock-tests/${IDS.MOCK}`, { timeout: 30000 });
      await settle(page);
      await mark('instructions');
      await visible(page, 'button:has-text("Continue Test")').click();
      await page.waitForURL((u) => u.pathname.endsWith('/take'), { timeout: 30000 });
    }, { signedIn: true }),
    // the console (direct load) → Submit test → the console's own router.push → the result → the dashboard
    t('exam-exit', `/mock-tests/${IDS.MOCK}/take`, async (page, vp, mark) => {
      // the console's own start screen (full screen + begin), as a student would
      const begin = page.locator('button:has-text("Begin Test")').locator('visible=true').first();
      if (await begin.count()) { await begin.click(); await wait(page, 1500); }
      await mark('take');
      // desktop: Submit test in the top bar; phone: the palette sheet's Submit test
      if (vp === 'phone') { await visible(page, '[data-palette-open]').click(); await wait(page, 600); await visible(page, '[data-submit-test-sheet]').click(); }
      else await visible(page, '[data-submit-test]').click();
      await visible(page, '[data-submit-confirm]').click();
      await page.waitForURL((u) => u.pathname.endsWith('/result'), { timeout: 30000 });
      await settle(page);
      await mark('result');
      await softGo(page, '/dashboard');
      await page.waitForURL((u) => u.pathname === '/dashboard', { timeout: 30000 });
    }, {
      signedIn: true,
      setup: (ctx) => ctx.route('**/api/assessment/submit-attempt', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, resultId: IDS.ATTEMPT }) })),
    }),
];
