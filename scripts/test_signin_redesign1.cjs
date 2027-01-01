#!/usr/bin/env node
/**
 * SIGNIN-REDESIGN-1 Part 1 gate (look only; owner-approved reference signin-design-v3.html) — offline, no network, no
 * DB. The REAL components are rendered (server actions stubbed; nothing reaches Supabase).
 *   S-1 the rotating panel: a carousel region with exactly 4 cards in order (promise · mistake · marks · loop); card 1
 *       keeps the AUTH-UX-1 promise (tagline + 3 true features); cards 2 and 3 are labelled "Example"; card 4 is a ring
 *       of 6 numbered steps placed clockwise from 12 o'clock, arrows clockwise, step 6 filled, centre "Repeat / weak
 *       topics first"; 4 dots (named buttons), one card exposed at a time; the phone strip has the same 4 cards;
 *       6 s rotation; the custom /admin/mfa panel gets no carousel
 *   S-2 motion: rotation only when not reduced-motion, not paused, not hovered, not focused (every case); the server
 *       render is still (no travelling dot, no Pause button until the client knows); the dot needs !reduced && !paused;
 *       hover / focus / Pause are wired; every transition sits inside @media (prefers-reduced-motion: no-preference)
 *   S-3 Google first: on sign-in and on create account the Google button comes before the email form (create account:
 *       the consent box stays first — AUTH-UX-1 A-2)
 *   S-4 the small footer only on the four auth pages: © year Courage Library · Privacy · Terms · Help; the shell picks
 *       it only for those paths (query ignored) and every other visitor page keeps THE public footer
 *   S-5 no auth logic file changed: server actions, routes, Supabase clients, middleware, Turnstile / captcha, the
 *       Google nonce flow, redirects, messages and the four forms / pages match their pinned fingerprints (a new or
 *       missing lib/auth file fails too). Part 2 (OTP) re-records the pins in the same change (--print).
 *   S-6 WCAG AA (LL-7 style): every text colour of the panel, strip, insets, ring and footer ≥ 4.5:1 against what it
 *       actually sits on (each band gradient stop; color-mix insets blended over it); non-text dots / borders ≥ 3:1;
 *       colours are cl-* tokens or color-mix(…, transparent) only
 *   S-7 English only, no emoji in the new components
 *   S-8 negative controls: each broken variant is caught
 * Run: node scripts/test_signin_redesign1.cjs            (--print → the current auth-logic fingerprints)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
let passed = 0;
let failed = 0;
const results = [];
function test(name, fn) {
  try {
    const info = fn();
    passed++;
    results.push(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    results.push(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 900)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

const STUBS = {
  'next/link': { __esModule: true, default: ({ href, children, prefetch: _p, ...p }) => React.createElement('a', { href: String(href), ...p }, children) },
  'next/script': { __esModule: true, default: (p) => React.createElement('script', { src: p.src }) },
  'next/navigation': { useSearchParams: () => new URLSearchParams(), usePathname: () => '/auth/login', useRouter: () => ({}) },
  '@/app/(site)/auth/actions': { __esModule: true, loginAction: async () => null, signupAction: async () => null, forgotPasswordAction: async () => null, updatePasswordAction: async () => null, logoutAction: async () => null },
  '@/app/(site)/auth/google-actions': { __esModule: true, signInWithGoogleAction: async () => null },
};
function loadTs(rel, overrides = {}) {
  const file = path.join(ROOT, rel);
  const js = ts.transpileModule(overrides[rel] ?? read(rel), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m.require = (id) => {
    if (Object.prototype.hasOwnProperty.call(STUBS, id)) return STUBS[id];
    let t = null;
    if (id.startsWith('@/')) t = id.slice(2);
    else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
    if (t !== null) {
      const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
      if (!cand) throw new Error(`unresolved ${id}`);
      return loadTs(cand, overrides);
    }
    return require(id);
  };
  m._compile(js, file);
  return m.exports;
}
const h = React.createElement;
const textOf = (html) => html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
/** source without comments (so a rule cannot be "met" by a comment) */
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`])\/\/.*$/gm, '$1');

const F = {
  shell: 'components/auth/auth-shell.tsx',
  car: 'components/auth/auth-carousel.tsx',
  foot: 'components/footer/auth-footer.tsx',
  app: 'components/shell/app-shell.tsx',
  frame: 'components/shell/auth-frame.tsx', // AUTH-FRAME-1: THE auth frame of app/(auth) draws the small footer
  links: 'lib/site/footer-links.ts',
  css: 'app/globals.css',
  login: 'app/(auth)/auth/login/login-form.tsx',
  signup: 'app/(auth)/auth/signup/signup-form.tsx',
};
const AUTH_PAGES = ['/auth/login', '/auth/signup', '/auth/forgot-password', '/auth/update-password'];
const KEYS = ['promise', 'mistake', 'marks', 'loop'];

/* ------------------------------------------------------------------ S-1 */
function slicesBy(html, attr) {
  const re = new RegExp(`<div\\b[^>]*${attr}="([a-z]+)"`, 'g');
  const at = [...html.matchAll(re)].map((m) => ({ key: m[1], i: m.index, tag: m[0] }));
  return at.map((a, k) => ({ ...a, html: html.slice(a.i, k + 1 < at.length ? at[k + 1].i : html.length) }));
}
function checkCards(o = {}) {
  const S = loadTs(F.shell, o);
  const html = renderToStaticMarkup(h(S.AuthShell, { earlyAccess: true }, h('p', null, 'form')));
  assert(/<section\b[^>]*aria-roledescription="carousel"[^>]*aria-label="What you get"/.test(html), 'no carousel region (section, aria-roledescription="carousel", aria-label)');
  const cards = slicesBy(html, 'data-auth-card');
  assert(cards.map((c) => c.key).join(',') === KEYS.join(','), `cards: ${cards.map((c) => c.key).join(',')} (want ${KEYS.join(',')})`);
  cards.forEach((c, i) => {
    assert(/role="group"/.test(c.tag) && /aria-roledescription="slide"/.test(c.tag) && c.tag.includes(`aria-label="${i + 1} of 4"`), `card ${i + 1}: not a named slide`);
    const hidden = /aria-hidden="true"/.test(c.tag) && /\binert=""/.test(c.tag);
    assert(i === 0 ? !/aria-hidden/.test(c.tag) : hidden, `card ${i + 1}: exactly one card exposed (the others aria-hidden + inert)`);
  });
  const t = cards.map((c) => textOf(c.html));
  assert(t[0].includes('Learn smarter. Prepare independently.') && ['Timed mock tests with full analysis', 'Practice by topic', 'Mistake Vault for smart revision'].every((f) => t[0].includes(f)) && (cards[0].html.match(/data-auth-feature=/g) || []).length === 3, 'card 1: the promise + 3 points');
  assert(t[1].includes('A wrong answer becomes a lesson.') && /\bExample\b/.test(t[1]), 'card 2: "a wrong answer becomes a lesson", labelled Example');
  assert(t[2].includes('where marks were lost') && /\bExample\b/.test(t[2]), 'card 3: "where marks were lost", labelled Example');
  assert(!/\bExample\b/.test(t[0]) && !/\bExample\b/.test(t[3]), 'Example label on the wrong card');
  // card 4: the ring
  const ring = cards[3].html;
  assert(/<svg\b[^>]*role="img"[^>]*aria-label="Learning loop: 1 Learn, 2 Practice, 3 Mock, 4 Weak topics, 5 Fix, 6 Improve, then back to Learn"/.test(ring), 'ring: role=img with the 6 steps in order');
  const C = loadTs(F.car, o);
  const nodes = C.LOOP_NODES;
  assert(nodes.length === 6 && nodes.map((n) => n.n).join('') === '123456', 'ring: 6 numbered steps');
  const ang = nodes.map((n) => ((Math.atan2(n.y - 165, n.x - 200) * 180) / Math.PI + 450) % 360); // 0 = 12 o'clock, clockwise on screen
  assert(Math.abs(ang[0]) < 1 && ang.every((a, i) => i === 0 || a > ang[i - 1]), `ring: steps not clockwise from 12 o'clock (${ang.map((a) => a.toFixed(0)).join(',')})`);
  for (let i = 0; i < 6; i++) {
    const next = nodes[(i + 1) % 6];
    const cur = nodes[i];
    const mid = ((Math.atan2(cur.ay - 165, cur.ax - 200) * 180) / Math.PI + 450) % 360;
    const want = (ang[i] + 30) % 360;
    assert(Math.abs(mid - want) < 1, `ring: arrow ${i + 1} not between step ${i + 1} and ${next.n}`);
    // the head points along +x rotated by `rot`; clockwise on screen at a point = its angle from 12 o'clock (`mid`)
    const d = (((cur.rot - mid) % 360) + 360) % 360;
    assert(d < 1 || d > 359, `ring: arrow ${i + 1} does not point clockwise (rot ${cur.rot}, tangent ${mid.toFixed(0)})`);
  }
  const steps = [...ring.matchAll(/<g\b[^>]*class="([^"]*)"[^>]*data-loop-step="(\d)"[\s\S]*?<\/g>/g)];
  assert(steps.length === 6 && steps.map((m) => m[2]).join('') === '123456', 'ring: 6 step groups in order');
  assert(steps.every((m) => (m[2] === '6') === /cl-ring__node--last/.test(m[1])), 'ring: only step 6 is filled');
  assert(/>Repeat<\/text>/.test(ring) && />weak topics first<\/text>/.test(ring), 'ring: centre "Repeat / weak topics first"');
  // dots + strip
  const dots = [...html.matchAll(/<button\b[^>]*data-auth-dot="(\d)"[^>]*>/g)];
  assert(dots.length === 4 && dots.every((d, i) => d[0].includes(`aria-label="Show card ${i + 1} of 4"`) && /type="button"/.test(d[0])), 'dots: 4 named buttons');
  assert(dots.filter((d) => /aria-current="true"/.test(d[0])).length === 1 && /aria-current="true"/.test(dots[0][0]), 'dots: exactly the current card marked');
  assert(/role="group" aria-label="Choose a card"/.test(html), 'dots: not a named group');
  const strip = slicesBy(html, 'data-auth-strip');
  assert(strip.map((c) => c.key).join(',') === KEYS.join(',') && strip.every((s) => textOf(s.html).length > 20), 'phone strip: 4 cards in the same order');
  assert(C.AUTH_ROTATE_MS === 6000, `rotation ${C.AUTH_ROTATE_MS} ms (want 6000)`);
  // the custom /admin/mfa panel: content replaced, no carousel, no phone strip
  const custom = renderToStaticMarkup(h(S.AuthShell, { earlyAccess: true, panel: h('b', null, 'X'), panelLabel: 'Why' }, 'f'));
  assert(!/data-auth-carousel|cl-auth__panel--carousel/.test(custom), 'the /admin/mfa panel got the carousel');
  assert(/<aside\b[^>]*class="cl-auth__panel cl-auth__panel--carousel"/.test(html), 'the default panel is not the carousel panel (phone strip class)');
  return '4 cards in order · Example on 2 and 3 · ring 6 steps clockwise, step 6 filled · 4 named dots · phone strip · 6 s';
}

/* ------------------------------------------------------------------ S-2 */
function checkMotion(o = {}) {
  const C = loadTs(F.car, o);
  const f = C.shouldAutoRotate;
  let cases = 0;
  for (const reduced of [false, true]) for (const paused of [false, true]) for (const hovered of [false, true]) for (const focused of [false, true]) {
    cases++;
    const want = !reduced && !paused && !hovered && !focused;
    assert(f({ reduced, paused, hovered, focused }) === want, `shouldAutoRotate(${JSON.stringify({ reduced, paused, hovered, focused })}) !== ${want}`);
  }
  assert(C.REDUCED_MOTION_QUERY === '(prefers-reduced-motion: reduce)', 'the reduced-motion query');
  const html = renderToStaticMarkup(h(loadTs(F.shell, o).AuthShell, { earlyAccess: false }, 'f'));
  assert(!/animateMotion|data-loop-dot/.test(html), 'the server render moves (travelling dot before the client knows the preference)');
  assert(!/data-auth-pause/.test(html) && /data-rotating="off"/.test(html), 'the server render rotates / shows Pause before the client knows the preference');
  assert(/<animateMotion\b/.test(renderToStaticMarkup(h(C.LoopRing, { moving: true }))) && !/<animateMotion\b/.test(renderToStaticMarkup(h(C.LoopRing, { moving: false }))), 'LoopRing moving flag');
  const s = code(o[F.car] ?? read(F.car));
  assert(/useState\(true\);?\s*\n\s*\n?\s*useEffect\(\(\) => \{\s*const mq = window\.matchMedia\(REDUCED_MOTION_QUERY\);/.test(s) || /const \[reduced, setReduced\] = useState\(true\)/.test(s), 'reduced motion is not assumed until the client knows');
  assert(/const \[reduced, setReduced\] = useState\(true\)/.test(s) && /window\.matchMedia\(REDUCED_MOTION_QUERY\)/.test(s) && /addEventListener\("change", sync\)/.test(s), 'the preference is not read / followed');
  assert(/const rotating = shouldAutoRotate\(\{ reduced, paused, hovered, focused \}\);/.test(s) && /if \(!rotating\) return;\s*const t = setInterval\(/.test(s) && /AUTH_ROTATE_MS\)/.test(s), 'the interval is not gated by shouldAutoRotate');
  assert((s.match(/setInterval\(/g) || []).length === 1 && !/setTimeout\(/.test(s) && !/requestAnimationFrame/.test(s), 'a second timer could move the cards');
  assert(/onMouseEnter=\{\(\) => setHovered\(true\)\}/.test(s) && /onMouseLeave=\{\(\) => setHovered\(false\)\}/.test(s) && /onFocus=\{\(\) => setFocused\(true\)\}/.test(s) && /onBlur=\{onBlur\}/.test(s), 'hover / focus do not pause');
  assert(/onClick=\{\(\) => setPaused\(\(p\) => !p\)\}/.test(s) && /\{paused \? "Play" : "Pause"\}/.test(s), 'no Pause / Play button');
  assert(/<LoopCard key="l" moving=\{!reduced && !paused\} \/>/.test(s), 'the travelling dot ignores reduced motion / Pause');
  assert(/aria-live=\{rotating \? "off" : "polite"\}/.test(s), 'announcements while rotating (aria-live)');
  // CSS: transitions / animations only inside the no-preference block
  const css = o[F.css] ?? read(F.css);
  const start = css.indexOf('/* SIGNIN-REDESIGN-1 Part 1');
  const end = css.indexOf('/* SIGNIN-REDESIGN-1: THE small auth footer');
  assert(start > 0 && end > start, 'the SIGNIN-REDESIGN-1 style block is missing');
  const block = css.slice(start, end);
  const np = block.indexOf('@media (prefers-reduced-motion: no-preference) {');
  assert(np > 0, 'no prefers-reduced-motion: no-preference block');
  const outside = block.slice(0, np);
  assert(!/\b(transition|animation)\s*:/.test(outside), 'a transition / animation outside the no-preference block (moves for reduced-motion users)');
  return `${cases} rotation cases · still server render · dot needs motion + not paused · hover / focus / Pause · CSS motion only with no-preference`;
}

/* ------------------------------------------------------------------ S-3 */
const GOOGLE = { clientId: 'x.apps.googleusercontent.com', nonceHash: 'a'.repeat(64) };
const CAPTCHA = { siteKey: '1x00000000000000000000AA' };
function checkGoogleFirst(o = {}) {
  const login = renderToStaticMarkup(h(loadTs(F.login, o).LoginForm, { google: GOOGLE, captcha: CAPTCHA, signupOpen: true }));
  const signup = renderToStaticMarkup(h(loadTs(F.signup, o).SignupForm, { google: GOOGLE, captcha: CAPTCHA }));
  for (const [n, html, surface] of [['sign-in', login, 'login'], ['create account', signup, 'signup']]) {
    const g = html.indexOf(`data-google-signin="${surface}"`);
    const form = html.indexOf(`data-auth-form="${surface}"`);
    const email = html.search(/<input\b[^>]*type="email"/);
    assert(g > 0 && form > g && email > g, `${n}: Google is not first (google ${g}, form ${form}, email ${email})`);
  }
  const c = signup.indexOf('data-consent=""');
  assert(c > 0 && c < signup.indexOf('data-google-signin="signup"'), 'create account: the consent box is no longer first');
  return 'sign-in + create account: Google above the email form (consent box still first on create account)';
}

/* ------------------------------------------------------------------ S-4 */
function checkFooter(o = {}) {
  const L = loadTs(F.links, o);
  const yes = [...AUTH_PAGES, '/auth/login?next=/dashboard', '/auth/signup/', '/auth/forgot-password?m=x'];
  const no = ['/', '/hi', '/exams', '/privacy', '/help', '/auth', '/auth/callback', '/auth/confirm', '/auth/unavailable', '/auth/loginx', '/confirm-age', '/admin/mfa', '/dashboard'];
  const badYes = yes.filter((p) => !L.isAuthFooterPage(p));
  const badNo = no.filter((p) => L.isAuthFooterPage(p));
  assert(!badYes.length && !badNo.length, `auth-footer pages wrong: missing ${badYes.join(', ') || '-'} · extra ${badNo.join(', ') || '-'}`);
  const foot = renderToStaticMarkup(h(loadTs(F.foot, o).AuthFooter, { year: 2026 }));
  const ft = textOf(foot);
  assert(/^<footer\b[^>]*data-footer="auth"/.test(foot) && ft === '© 2026 Courage Library Privacy Terms Help', `the small footer text: "${ft}"`);
  for (const [l, href] of [['Privacy', '/privacy'], ['Terms', '/terms'], ['Help', '/help']]) assert(new RegExp(`<a\\b[^>]*href="${href}"[^>]*>${l}</a>`).test(foot), `footer link ${l} → ${href}`);
  assert(/<nav\b[^>]*aria-label="[^"]+"/.test(foot), 'footer links not in a named nav');
  const app = code(o[F.app] ?? read(F.app));
  // AUTH-FRAME-1 (re-pointed, rule kept): the four auth pages are app/(auth), whose frame draws THE small footer; every other
  // per-request visitor page (app/(site)) gets THE public footer
  const frame = code(o[F.frame] ?? read(F.frame));
  assert(/const visitorFooter = pathname\.startsWith\("\/admin"\) \? null : \(\s*<PublicFooter/.test(app) && !/<AuthFooter/.test(app) && (frame.match(/<AuthFooter \/>/g) || []).length === 1, 'the small footer must be THE auth frame\'s (app/(auth)) and the session shell must give visitors THE public footer');
  assert((frame.match(/<AuthFooter\b/g) || []).length === 1, 'the small footer rendered more than once in THE auth frame');
  const users = ['app', 'components', 'lib'].flatMap(walk).filter((f) => /\.(ts|tsx)$/.test(f) && f !== F.foot && /\bAuthFooter\b/.test(read(f)));
  assert(users.join(',') === F.frame, `the small footer is used outside THE auth frame: ${users.join(', ')}`);
  return `4 pages (+ query) · ${no.length} other paths keep THE public footer · © · Privacy · Terms · Help`;
}
const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));

/* ------------------------------------------------------------------ S-5 */
const AUTH_LOGIC_FIXED = [
  'middleware.ts',
  'app/(site)/auth/actions.ts',
  'app/(site)/auth/google-actions.ts',
  'app/(site)/auth/callback/route.ts',
  'app/(site)/auth/confirm/route.ts',
  'app/(auth)/auth/login/page.tsx',
  'app/(auth)/auth/login/login-form.tsx',
  'app/(auth)/auth/signup/page.tsx',
  'app/(auth)/auth/signup/signup-form.tsx',
  'app/(auth)/auth/forgot-password/page.tsx',
  'app/(auth)/auth/forgot-password/forgot-password-form.tsx',
  'app/(auth)/auth/update-password/page.tsx',
  'app/(auth)/auth/update-password/update-password-form.tsx',
  'components/auth/google-signin-button.tsx',
  'components/auth/turnstile-widget.tsx',
  'components/auth/use-captcha-gate.ts',
  'components/auth/consent-checkbox.tsx',
  'components/auth/password-field.tsx',
  'components/auth/auth-errors.ts',
  // EMAIL-OTP (owner 24 Dec 2026): the code screen, its lazy loader and its server actions
  'app/(site)/auth/otp-actions.ts',
  'components/auth/code-screen.tsx',
  'components/auth/code-screen-lazy.ts',
  // OTP-ATTEMPT-LIMIT (owner 25 Dec 2026, migration 186): the code try counter + per-IP caps
  'lib/auth/otp-attempts.ts',
];
const authLogicFiles = () => [...AUTH_LOGIC_FIXED, ...walk('lib/auth').filter((f) => /\.ts$/.test(f)).sort(), ...walk('lib/supabase').filter((f) => /\.ts$/.test(f)).sort()];
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
/** recorded 2026-12-10 from origin/main d8d07a06 (SIGNIN-REDESIGN-1 Part 1 changes none of them); lib/supabase/middleware.ts,
 *  lib/auth/require-faculty.ts and lib/auth/signed-in-routes.ts: owner-approved change PAGE-AUTH-REDIRECTS, 2026-12-17;
 *  the auth forms, Turnstile widget / gate, Google action + button, actions, auth-errors, messages and the forgot page:
 *  owner-approved change AUTH-HARDEN-1-CAPTCHA, 2026-12-21 (decisions 1-5; rules in scripts/test_auth_harden1_captcha.cjs);
 *  owner-approved change FORM-VALIDATION-STYLE, 2026-12-24 (sign-in / sign-up / forgot / reset forms noValidate + our messages,
 *  the consent text; rules in scripts/test_form_validation_style.cjs — server actions and messages untouched);
 *  owner-approved change AUTH-SIGNED-IN-REDIRECT, 2026-12-24 (owner bug: the sign-in form inside the student shell — a signed-in
 *  visit to sign-in / sign-up / forgot is sent to the safe next, sign-in returns its safe target and the page leaves with a full
 *  load; rules in scripts/test_auth_signed_in_redirect.cjs);
 *  owner-approved change EMAIL-OTP, 2026-12-24 (the 6-digit e-mail code: sign-up and reset show "Enter the code" on the same
 *  page; new otp-actions.ts, code-screen.tsx, code-screen-lazy.ts, lib/auth/otp.ts; rules in scripts/test_email_otp.cjs —
 *  actions.ts, messages.ts and /auth/confirm untouched);
 *  owner-approved change OTP-ATTEMPT-LIMIT, 2026-12-25 (5 tries per e-mail code, per-IP caps, fail closed; new
 *  otp-attempts.ts; otp-actions.ts claims / clears, actions.ts sign-up + reset request start the count; otp.ts the
 *  "Too many tries" text; rules in scripts/test_otp_attempt_limit.cjs);
 *  owner-approved change SIGNED-IN-DEVICES, 2026-12-26 (decision 3: the nav Sign out ends this device only — logoutAction
 *  scope local, the former global sign-out is signOutEverywhereAction; decision 7: "device-signed-out" notice; the middleware
 *  adds it when an auth cookie was sent but the session is gone; new device-signed-out.ts; rules in
 *  scripts/test_signed_in_devices.cjs) */
const AUTH_LOGIC_PINS = {
  // AUTH-HARDEN-1-CAPTCHA (owner 21 Dec) + PRIVACY-1 Phase A (owner-approved mockup #127, 2026-12-21: the Google nonce is
  // minted for the delete confirm screen too); merged content re-pinned on the rebase onto 9471e06f (23 Dec 2026)
  "middleware.ts": "53f5df27781ddee9",
  "app/(site)/auth/actions.ts": "8e9e5e1286e731ce", // SIGNED-IN-DEVICES (owner 26 Dec 2026): logoutAction local + signOutEverywhereAction (global); AUTH-RESIL (owner named OK 31 Dec 2026, D5): reset request "send-failed" only when Supabase was not reached (was 209de86256b63819); AUTH-SIGNUP-ENUM (owner named OK 1 Jan 2027, D1–D3): sign-up answers identically for new and existing addresses in every failure case (was de3573b27be1554d)
  "app/(site)/auth/google-actions.ts": "f7e8c9e35928b012",
  // ONBOARD-1 (2026-12-19): the callback sends a sign-in through postLoginTarget (AGE-18 sync + setup redirect, D2)
  "app/(site)/auth/callback/route.ts": "e2ccf4378f20c965",
  "app/(site)/auth/confirm/route.ts": "e46b485981e3f542",
  "app/(auth)/auth/login/page.tsx": "86b93c2322982141",
  // DESIGN-V2-1 P2 (owner 20 Dec 2026: status colours D5 + form errors option B) re-pinned the sign-in / sign-up / forgot /
  // reset forms, the Google button, consent box, password field and auth-errors.ts: errors render through the shared
  // components/forms/form-error.tsx (no alert box; red field border + one line under it, or one line above the button),
  // the credentials error sits under the password field (errorSlot → "password", focus moves there), errorFix turns the
  // fix words already in the message into a link, coral → the locked red. Server actions, sessions, captcha, Google
  // nonce, redirects and every message text unchanged (lib/auth/messages.ts and app/(site)/auth/actions.ts not re-pinned).
  "app/(auth)/auth/login/login-form.tsx": "5b831c5aa67125b4",
  "app/(auth)/auth/signup/page.tsx": "48196dd6c5762a40", // AUTH-FRAME-1 / AUTH-UI-SPLIT (owner OK by name 26 Dec 2026): imports auth-ui-base only
  "app/(auth)/auth/signup/signup-form.tsx": "b0dfc461cb42f9e9", // EMAIL-OTP (owner 24 Dec 2026): the code screen after sign-up; AUTH-FRAME-1 (owner OK 26 Dec 2026): import path of AuthPreview only (app/(auth))
  "app/(auth)/auth/forgot-password/page.tsx": "8673d0ff07b05f7a",
  "app/(auth)/auth/forgot-password/forgot-password-form.tsx": "183a4b4a609f9080", // EMAIL-OTP: the code screen after the reset request; AUTH-FRAME-1: import path only
  "app/(auth)/auth/update-password/page.tsx": "19500bc1d32a060d", // AUTH-FRAME-1 / AUTH-UI-SPLIT (owner OK by name 26 Dec 2026): needs a session, else /auth/login?m=link-expired
  "app/(auth)/auth/update-password/update-password-form.tsx": "5fa0757db2aa4e12", // AUTH-FRAME-1 / AUTH-UI-SPLIT (owner OK by name 26 Dec 2026): import paths only (app/(auth), auth-ui-base)
  "components/auth/google-signin-button.tsx": "9fc3a6c33847f58d", // RESIL-ACCESS R21 (owner OK by name 31 Dec 2026): 7612ee21… → 9fc3a6c3… — onError on the same Google script + the "couldn&apos;t load on this network" line; nonce flow, script host and sign-in unchanged
  "components/auth/turnstile-widget.tsx": "8a15081d631fa4c7", // RESIL-ACCESS R21 (owner OK by name 31 Dec 2026): 1339d870… → 8a15081d… — a failed script load is reported at once; Try again re-requests the SAME Turnstile URL; token / server check unchanged
  "components/auth/use-captcha-gate.ts": "87e0a8e39c6908aa",
  "components/auth/consent-checkbox.tsx": "3774f0fbe602e69c",
  "components/auth/password-field.tsx": "13e343a3794d5452", // AUTH-FRAME-1 / AUTH-UI-SPLIT (owner OK by name 26 Dec 2026): imports auth-ui-base only
  "components/auth/auth-errors.ts": "e007b2f15a711190",
  "lib/auth/age-confirm.ts": "7bc5491dd369d170",
  "lib/auth/age-gate.ts": "647648520102c7a5",
  "lib/auth/captcha.ts": "e06845837a5424ce",
  "lib/auth/google-config.ts": "9ca7d18c3a1ad026",
  "lib/auth/google-flag.ts": "4ee5453b88b8b28a",
  "lib/auth/google-new-user.ts": "bf7a19f91843e0f9",
  "lib/auth/google-nonce-core.ts": "3826049f916e3596",
  "lib/auth/google-nonce.ts": "724d480eb17755e1",
  // RBAC-FIX R-A (owner GO 2026-12-20): comment only (where roles come from)
  "lib/auth/google-signin.ts": "3587331ccb15e90e",
  "lib/auth/messages.ts": "22a483236a746b4f", // SIGNED-IN-DEVICES: + "device-signed-out" (owner text); AUTH-RESIL (owner named OK 31 Dec 2026): + "send-failed" (owner text) (was bb34233a73f554a8)
  // EMAIL-OTP (owner 24 Dec 2026): new — the code module, the screen's actions, the screen and its lazy loader
  "lib/auth/otp.ts": "d90f5936e5de4173", // OTP-ATTEMPT-LIMIT: + "Too many tries. Send a new code."
  "app/(site)/auth/otp-actions.ts": "b786399d920b7d40", // AUTH-RESIL (owner named OK 31 Dec 2026, D5 + D6): per-e-mail caps, resend "send-failed" only when not reached (was 50e11495b7873e8f); OTP-ATTEMPT-LIMIT: claim / clear, per-IP caps, fail closed; AUTH-FRAME-1 / AUTH-UI-SPLIT (owner OK by name 26 Dec 2026): a verified recovery code redirects server-side to /auth/update-password
  "lib/auth/otp-attempts.ts": "866ebcf95e9f57cd", // OTP-ATTEMPT-LIMIT (owner 25 Dec 2026): new — the counter and the caps; AUTH-RESIL (owner named OK 31 Dec 2026, D5 + D6): per-e-mail limiters, IP caps 100 / 30, isSendOutage (was 05e6c799c3523095)
  "lib/auth/device-signed-out.ts": "de6d89ec4eec5500", // SIGNED-IN-DEVICES (owner 26 Dec 2026): new — session ended elsewhere → the notice
  "components/auth/code-screen.tsx": "b5f41dbdc758a8e0", // AUTH-FRAME-1 / AUTH-UI-SPLIT (owner OK by name 26 Dec 2026): imports auth-ui-base only
  "components/auth/code-screen-lazy.ts": "86177862e3b477c5",
  // MFA-PAGE-FIX (owner APPROVED 2026-12-21 with the screenshots): + firstMfaScreen (the first
  // /admin/mfa screen from the account's factors) and the "removed" copy; − the unused statusFailed copy. Display only —
  // the MFA rule (lib/auth/mfa.ts, pinned below) is unchanged
  "lib/auth/mfa-ui.ts": "d6e49995de42f6ad",
  "lib/auth/mfa.ts": "7762c44cea0772a1",
  // AUTH-SIGNED-IN-REDIRECT (owner 24 Dec 2026): THE signed-out-only pages + landing, the page guard, the full-load helper
  "lib/auth/signed-out-only.ts": "8f0b6d6847a7bcd4",
  "lib/auth/signed-out-only-server.ts": "7fd5736407e9623b",
  "lib/auth/full-redirect.ts": "c8b0cb715cc5b149",
  // RBAC-FIX 178 (owner decisions 2026-12-20): the fixed permission list — pure data, no sign-in logic; R-A: + exams.branding,
  // system.branding, Staff + tickets.reply (owner GO 2026-12-20)
  "lib/auth/permissions.ts": "5f53ea0dd52f3afb",
  // RBAC-FIX R-A (owner GO 2026-12-20): the session's team access, read once per request (fn_my_access); no sign-in logic
  "lib/auth/access.ts": "b063f13b377cfbf8",
  "lib/auth/refused-google-delete.ts": "2b7a418640e139a9",
  // RBAC-FIX R-A: every guard names its permission (team tables, not app_metadata); faculty → the *_self helpers
  "lib/auth/require-admin.ts": "f5307486a6a66c80",
  "lib/auth/require-faculty.ts": "f0c356736be4eb5f",
  "lib/auth/safe-redirect.ts": "3d8d128b94e4ef43",
  "lib/auth/session-state.ts": "b3e6619f5c1cd2fe",
  "lib/auth/session.ts": "3b166705a01d30d2",
  // PRIVACY-1 Phase A: + /settings/account/delete(/confirm) (flag) and /account/restore
  // ONBOARD-1 Phase C (owner-approved 2026-12-21): the 5 /settings/* sub-pages added to the signed-in list; v3
  // (owner-approved 24 Dec 2026): + /settings, its 6 category pages and /profile (8 routes, profiles flag)
  // DAILY-STUDY-PLAN Phase 1 (owner-approved 28 Dec 2026, #175): + { route: "/plan" } (one line)
  "lib/auth/signed-in-routes.ts": "8daa8ec38e0f2612",
  "lib/auth/signup-availability.ts": "ba7561660382e2e3",
  // RBAC-FIX R-A: team role labels for admin lists (service-role fn_team_roles_of); no sign-in logic
  "lib/auth/team-roles.server.ts": "9d130e6064d4b6fb",
  "lib/supabase/auth-fetch.ts": "4c4799d5054143b0",
  "lib/supabase/client.ts": "4649ef151d4b5623",
  // PRIVACY-1 Phase A: a pending-deletion account opens /account/restore first (before the 18+ gate)
  "lib/supabase/middleware.ts": "b6823aa0cfcda1cf", // SIGNED-IN-DEVICES: ?m=device-signed-out on the sign-in redirect
  "lib/supabase/page-all.ts": "48c79ca28494caa2",
  "lib/supabase/quarantine.ts": "9c59e028eac048fa",
  "lib/supabase/rpc.ts": "9576a800cea9c841",
  "lib/supabase/server.ts": "58556cedd46f3e8f",
  "lib/supabase/types.ts": "296b12b7a5ef9fc2"
};
function checkAuthLogic(o = {}, extra = []) {
  const files = [...authLogicFiles(), ...extra];
  const now = Object.fromEntries(files.map((f) => [f, sha(o[f] ?? read(f))]));
  const changed = Object.keys(AUTH_LOGIC_PINS).filter((f) => now[f] !== AUTH_LOGIC_PINS[f]);
  const added = files.filter((f) => !(f in AUTH_LOGIC_PINS));
  assert(!changed.length && !added.length, `auth logic changed: ${changed.join(', ') || '-'} · new: ${added.join(', ') || '-'}`);
  return `${files.length} auth logic files unchanged (actions, routes, Supabase, middleware, captcha, Google nonce, redirects, messages, forms)`;
}

/* ------------------------------------------------------------------ S-6 */
function tokenHex(css, name) {
  const m = new RegExp(`--color-cl-${name}:\\s*(#[0-9a-fA-F]{6})\\b`).exec(css);
  assert(m, `token --color-cl-${name} has no #rrggbb value`);
  return [1, 3, 5].map((i) => parseInt(m[1].slice(i, i + 2), 16));
}
function paint(value, base, css) {
  const v = /^var\(--color-cl-([a-z0-9-]+)\)$/.exec(value);
  if (v) return tokenHex(css, v[1]);
  const m = /^color-mix\(in srgb, var\(--color-cl-([a-z0-9-]+)\) (\d+)%, transparent\)$/.exec(value);
  assert(m, `unsupported colour value (tokens / color-mix with transparent only): ${value}`);
  const a = Number(m[2]) / 100;
  return tokenHex(css, m[1]).map((c, i) => Math.round(c * a + base[i] * (1 - a)));
}
function contrast(fg, bg) {
  const lum = (c) => {
    const [r, g, b] = c.map((x) => {
      x /= 255;
      return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}
/** the declaration of `prop` in the (first) rule whose selector list is exactly `sel` inside the given block */
function decl(block, sel, prop) {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`(?:^|\\n|\\})\\s*${esc}\\s*\\{([^}]*)\\}`).exec(block);
  assert(m, `rule ${sel} missing`);
  const d = new RegExp(`(?:^|;|\\n)\\s*${prop}\\s*:\\s*([^;]+);`).exec(m[1]);
  assert(d, `${sel} has no ${prop}`);
  return d[1].trim();
}
function checkContrast(o = {}) {
  const css = o[F.css] ?? read(F.css);
  const start = css.indexOf('/* SIGNIN-REDESIGN-1 Part 1');
  const block = css.slice(start, css.indexOf('\n}\n', css.indexOf('.cl-af a:hover')) + 3);
  assert(start > 0, 'style block missing');
  // every colour in the block: a token or color-mix(…, transparent)
  for (const m of block.matchAll(/(?:^|[;{\s])(color|background|background-color|fill|stroke|border(?:-top)?|outline)\s*:\s*([^;]+);/g)) {
    const v = m[2].trim();
    if (/^var\(--cl-band\)$/.test(v) || /^none$/.test(v)) continue;
    const vals = v.match(/var\(--color-cl-[a-z0-9-]+\)|#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|\b(?:white|black)\b/g) || [];
    assert(vals.every((x) => x.startsWith('var(--color-cl-')), `a colour literal in ${m[1]}: ${v}`);
  }
  const band = /--cl-band:\s*linear-gradient\(([^;]+)\);/.exec(css);
  assert(band, '--cl-band missing');
  const stops = [...band[1].matchAll(/#([0-9a-fA-F]{6})/g)].map((m) => [1, 3, 5].map((i) => parseInt(m[0].slice(i, i + 2), 16)));
  assert(stops.length >= 2, 'band stops');
  assert(decl(block, '.cl-auth__panel--carousel', 'background') === 'var(--cl-band)', 'the carousel panel is not on the band');
  const white = paint(decl(block, '.cl-auth__panel--carousel', 'color'), [0, 0, 0], css);
  const pairs = [];
  const insetOf = (sel) => (b) => paint(decl(block, sel, 'background'), b, css);
  const solid = (sel) => () => paint(decl(block, sel, 'background'), [0, 0, 0], css);
  const fillOf = (sel) => paint(decl(block, sel, 'fill'), [0, 0, 0], css);
  for (const b of stops) {
    const tag = `#${b.map((x) => x.toString(16).padStart(2, '0')).join('')}`;
    pairs.push([`panel / strip text on band ${tag}`, white, b, 4.5]);
    pairs.push([`inset text on .cl-car__mini over ${tag}`, white, insetOf('.cl-car__mini')(b), 4.5]);
    pairs.push([`option text on .cl-car__opt over the inset over ${tag}`, white, insetOf('.cl-car__opt')(insetOf('.cl-car__mini')(b)), 4.5]);
    pairs.push([`ring labels on band ${tag}`, fillOf('.cl-ring__label'), b, 4.5]);
    pairs.push([`ring centre on band ${tag}`, fillOf('.cl-ring__sub'), b, 4.5]);
    pairs.push([`Pause text on band ${tag}`, paint(decl(block, '.cl-car__pause', 'color'), b, css), b, 4.5]);
    pairs.push([`dot border (non-text) on band ${tag}`, paint(decl(block, '.cl-car__dot > span', 'border').replace(/^2px solid /, ''), b, css), b, 3]);
    pairs.push([`focus outline (non-text) on band ${tag}`, paint(decl(block, '.cl-car__dot:focus-visible,\n.cl-car__pause:focus-visible', 'outline').replace(/^2px solid /, ''), b, css), b, 3]);
    pairs.push([`ring node border (non-text) on band ${tag}`, paint(decl(block, '.cl-ring__node circle', 'stroke'), b, css), b, 3]);
  }
  pairs.push(['wrong option', paint(decl(block, '.cl-car__opt--wrong', 'color'), [0, 0, 0], css), solid('.cl-car__opt--wrong')(), 4.5]);
  pairs.push(['Example tag', paint(decl(block, '.cl-car__tag', 'color'), [0, 0, 0], css), solid('.cl-car__tag')(), 4.5]);
  pairs.push(['chip', paint(decl(block, '.cl-car__chip', 'color'), [0, 0, 0], css), solid('.cl-car__chip')(), 4.5]);
  pairs.push(['ring step number', fillOf('.cl-ring__num'), fillOf('.cl-ring__node circle'), 4.5]);
  pairs.push(['ring step 6 number', fillOf('.cl-ring__node--last .cl-ring__num'), fillOf('.cl-ring__node--last circle'), 4.5]);
  const fbg = paint(decl(block, '.cl-af', 'background'), [0, 0, 0], css);
  pairs.push(['footer text', paint(decl(block, '.cl-af', 'color'), fbg, css), fbg, 4.5]);
  pairs.push(['footer links', paint(decl(block, '.cl-af a', 'color'), fbg, css), fbg, 4.5]);
  pairs.push(['footer links (hover)', paint(decl(block, '.cl-af a:hover', 'color'), fbg, css), fbg, 4.5]);
  const bad = pairs.map(([n, fg, bg, min]) => [n, contrast(fg, bg), min]).filter(([, r, min]) => r < min);
  assert(!bad.length, `below WCAG AA: ${bad.map(([n, r, min]) => `${n} ${r.toFixed(2)}:1 < ${min}`).join(' | ')}`);
  const worst = Math.min(...pairs.filter((p) => p[3] === 4.5).map(([, fg, bg]) => contrast(fg, bg)));
  return `${pairs.length} pairs over ${stops.length} band stops · worst text ${worst.toFixed(2)}:1`;
}

/* ------------------------------------------------------------------ S-7 */
function checkEnglish(o = {}) {
  const html = renderToStaticMarkup(h(loadTs(F.shell, o).AuthShell, { earlyAccess: true }, 'f')) + renderToStaticMarkup(h(loadTs(F.foot, o).AuthFooter, { year: 2026 }));
  const t = textOf(html) + ' ' + [...html.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]).join(' ');
  const odd = [...new Set([...t].filter((ch) => !/[\x20-\x7E©·%]/.test(ch)))];
  assert(!odd.length, `non-English / emoji characters on the auth panel or footer: ${odd.map((c) => `U+${c.codePointAt(0).toString(16).toUpperCase()}`).join(' ')}`);
  for (const f of [F.car, F.foot]) assert(!/(?!©)\p{Extended_Pictographic}|[ऀ-ॿ]/u.test(o[f] ?? read(f)), `${f}: an emoji / Devanagari character in the source`);
  return 'ASCII + © · % only; no emoji, no Hindi';
}

if (process.argv.includes('--print')) {
  console.log(JSON.stringify(Object.fromEntries(authLogicFiles().map((f) => [f, sha(read(f))])), null, 2));
  process.exit(0);
}

test('S-1 four cards: promise · mistake (Example) · marks (Example) · ring loop; dots; phone strip; 6 s', () => checkCards());
test('S-2 motion: rotation only without reduced motion / pause / hover / focus; still server render', () => checkMotion());
test('S-3 Google first on sign-in and create account', () => checkGoogleFirst());
test('S-4 the small footer only on the four auth pages', () => checkFooter());
test('S-5 no auth logic file changed (pinned fingerprints)', () => checkAuthLogic());
test('S-6 WCAG AA contrast of every new text / control colour (LL-7 style)', () => checkContrast());
test('S-7 English only, no emoji', () => checkEnglish());

test('S-8 negative controls: each broken variant is caught', () => {
  const mut = (s, a, b) => {
    if (!s.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 80)}`);
    return s.split(a).join(b);
  };
  const S = Object.fromEntries(Object.entries(F).map(([k, v]) => [k, read(v)]));
  const muts = [
    ['a card missing', () => checkCards({ [F.car]: mut(S.car, '<MarksCard key="k" />, ', '') })],
    ['cards out of order', () => checkCards({ [F.car]: mut(S.car, 'export const AUTH_CARD_KEYS = ["promise", "mistake", "marks", "loop"] as const;', 'export const AUTH_CARD_KEYS = ["promise", "marks", "mistake", "loop"] as const;') })],
    ['no Example label', () => checkCards({ [F.car]: mut(S.car, '<span className="cl-car__tag">Example</span>', '<span className="cl-car__tag">Demo</span>') })],
    ['the ring counter-clockwise', () => checkCards({ [F.car]: mut(S.car, 'const a = ((-90 + i * 60) * Math.PI) / 180;', 'const a = ((-90 - i * 60) * Math.PI) / 180;') })],
    ['the arrows pointing anticlockwise', () => checkCards({ [F.car]: mut(S.car, 'rot: -60 + i * 60 + 90,', 'rot: -60 + i * 60 - 90,') })],
    ['step 5 filled', () => checkCards({ [F.car]: mut(S.car, 'p.n === LOOP_STEPS.length ?', 'p.n === 5 ?') })],
    ['every card exposed', () => checkCards({ [F.car]: mut(S.car, 'aria-hidden={i !== cur || undefined}\n            inert={i !== cur || undefined}', '') })],
    ['8 s rotation', () => checkCards({ [F.car]: mut(S.car, 'export const AUTH_ROTATE_MS = 6000;', 'export const AUTH_ROTATE_MS = 8000;') })],
    ['the carousel on /admin/mfa', () => checkCards({ [F.shell]: mut(S.shell, '{panel ? (\n          <div className="cl-auth__panel-in">{panel}</div>', '{false ? (\n          <div className="cl-auth__panel-in">{panel}</div>') })],
    ['rotation with reduced motion', () => checkMotion({ [F.car]: mut(S.car, 'return !s.reduced && !s.paused', 'return !s.paused') })],
    ['no pause on hover', () => checkMotion({ [F.car]: mut(S.car, '!s.hovered && ', '') })],
    ['motion assumed before the client knows', () => checkMotion({ [F.car]: mut(S.car, 'const [reduced, setReduced] = useState(true);', 'const [reduced, setReduced] = useState(false);') })],
    ['the dot ignores Pause', () => checkMotion({ [F.car]: mut(S.car, '<LoopCard key="l" moving={!reduced && !paused} />', '<LoopCard key="l" moving={!reduced} />') })],
    ['a transition for reduced-motion users', () => checkMotion({ [F.css]: mut(S.css, '.cl-car__lt {\n  font-size: 18px;', '.cl-car__lt {\n  transition: opacity 0.6s;\n  font-size: 18px;') })],
    ['Google after the email form (sign-in)', () => checkGoogleFirst({ [F.login]: S.login.replace(/(\n\s*\{google && \([\s\S]*?\n\s*\)\})/, '').replace('</form>', `</form>${(S.login.match(/\n\s*\{google && \([\s\S]*?\n\s*\)\}/) || [''])[0]}`) })],
    ['the small footer on every page', () => checkFooter({ [F.links]: mut(S.links, 'return AUTH_FOOTER_PAGES.includes(p);', 'return true;') })],
    ['the public footer on auth pages', () => checkFooter({ [F.frame]: mut(read(F.frame), '<AuthFooter />', '<PublicFooter />') })],
    ['the footer without Help', () => checkFooter({ [F.foot]: mut(S.foot, '  { label: "Help", href: FOOTER_ROUTES.help },\n', '') })],
    ['a server action changed', () => checkAuthLogic({ 'app/(site)/auth/actions.ts': read('app/(site)/auth/actions.ts') + '\n// x\n' })],
    ['the Google nonce changed', () => checkAuthLogic({ 'lib/auth/google-nonce.ts': read('lib/auth/google-nonce.ts').replace(/;/, '; ') })],
    ['a redirect changed', () => checkAuthLogic({ 'lib/auth/safe-redirect.ts': read('lib/auth/safe-redirect.ts') + ' ' })],
    ['a new auth logic file', () => checkAuthLogic({ 'lib/auth/otp.ts': 'export {}' }, ['lib/auth/otp.ts'])],
    ['white 85 % text on the band', () => checkContrast({ [F.css]: mut(S.css, '.cl-auth__panel--carousel {\n  display: block;\n  background: var(--cl-band);\n  color: var(--color-cl-white);', '.cl-auth__panel--carousel {\n  display: block;\n  background: var(--cl-band);\n  color: color-mix(in srgb, var(--color-cl-white) 85%, transparent);') })],
    ['a light white inset', () => checkContrast({ [F.css]: mut(S.css, '  padding: 16px;\n  background: color-mix(in srgb, var(--color-cl-blue-deep) 45%, transparent);', '  padding: 16px;\n  background: color-mix(in srgb, var(--color-cl-white) 15%, transparent);') })],
    ['a colour literal', () => checkContrast({ [F.css]: mut(S.css, '.cl-car__chip {\n  border-radius: 999px;\n  padding: 3px 10px;\n  background: var(--color-cl-white);', '.cl-car__chip {\n  border-radius: 999px;\n  padding: 3px 10px;\n  background: #ffffff;') })],
    ['silver footer text', () => checkContrast({ [F.css]: mut(S.css, '  background: var(--color-cl-white);\n  color: var(--color-cl-slate);\n  font-size: 13px;', '  background: var(--color-cl-white);\n  color: var(--color-cl-silver);\n  font-size: 13px;') })],
    ['an emoji in a card', () => checkEnglish({ [F.car]: mut(S.car, '<span>No change</span>', '<span>No change ❌</span>') })],
    ['Hindi in the strip', () => checkEnglish({ [F.car]: mut(S.car, '"Every mistake links to the right topic."', '"हर गलती सही टॉपिक से जुड़ी है।"') })],
  ];
  const missed = [];
  for (const [name, run] of muts) {
    try {
      run();
      missed.push(name);
    } catch (e) {
      if (/mutation anchor missing/.test(String(e && e.message))) missed.push(`${name} (${e.message})`);
    }
  }
  assert(missed.length === 0, `not caught: ${missed.join('; ')}`);
  return `${muts.length}/${muts.length} broken variants caught`;
});

console.log('SIGNIN-REDESIGN-1 (offline)');
console.log(results.join('\n'));
console.log(`\nSIGNIN-REDESIGN-1: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
