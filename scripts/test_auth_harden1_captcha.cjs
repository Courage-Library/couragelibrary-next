#!/usr/bin/env node
/**
 * AUTH-HARDEN-1-CAPTCHA (owner decisions 1–5, 2026-12-21) — offline gate (TS transpile + stubs; no network, no secrets).
 *   C-01 widget: execution "execute" (first touch), appearance "interaction-only", Cloudflare's refresh defaults kept;
 *        a timeout / expiry is NOT a failure; the error code is passed on; the box state is reported
 *   C-02 the security slot (widget + tick line + card) sits ABOVE the submit button on sign-in, sign-up, forgot
 *   C-03 every form starts the check on its first touch (onFocus={gate.start})
 *   C-04 the gate (behaviour, fake React + timers): waits for the tick while Cloudflare's box is up (no timer, no card),
 *        "Try again" never resets a box that is up, the token submits the held form, a real error brings the card,
 *        flag off → nothing held — with negative controls
 *   C-05 the card: "Try again", the way around ("Continue with Google instead" / "Sign in with Google instead"), the
 *        Turnstile error code; the forms offer Google only when Google is on
 *   C-06 Google path: no Turnstile token (no checkCaptchaToken, no captchaToken option, the button sends `undefined`);
 *        the ID token + nonce checks stay; the 4-argument signature stays (ageConfirmed 4th)
 *   C-07 messages: leaked password ("pwned") and re-authentication get their own fixed texts and slots; the actions pass
 *        them through
 *   C-08 deploy guard: cloudflare-deploy.yml refuses a Cloudflare TEST site key (run in bash) — negative control included
 *   C-09 robots: nothing that runs against production starts a browser; CI never uses the production Turnstile key
 *   C-10 the live probe is harmless (public key, sign-in only, reserved .test address) and wired into the CI live job
 * Run: node scripts/test_auth_harden1_captcha.cjs
 */
require('./db/safe-net.cjs'); // SAFE-NET (prints only fixed texts; required for consistency)
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { spawnSync } = require('child_process');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    const info = fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 900)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

const P = {
  login: 'app/(auth)/auth/login/login-form.tsx',
  signup: 'app/(auth)/auth/signup/signup-form.tsx',
  forgot: 'app/(auth)/auth/forgot-password/forgot-password-form.tsx',
  forgotPage: 'app/(auth)/auth/forgot-password/page.tsx',
  ui: 'components/auth/auth-ui.tsx',
  sec: 'components/auth/security-check.tsx', // AUTH-HARDEN-1: the card / slot / tick line, own module (ROUTE-JS-BUDGET)
  tw: 'components/auth/turnstile-widget.tsx',
  gate: 'components/auth/use-captcha-gate.ts',
  gb: 'components/auth/google-signin-button.tsx',
  ga: 'app/(site)/auth/google-actions.ts',
  actions: 'app/(site)/auth/actions.ts',
  msgs: 'lib/auth/messages.ts',
  errs: 'components/auth/auth-errors.ts',
  deploy: '.github/workflows/cloudflare-deploy.yml',
  ci: '.github/workflows/ci-gates.yml',
  caps: 'scripts/ci/live-gate-caps.json',
  probe: 'scripts/live/test_captcha_negative.cjs',
};

let PARAMS = new URLSearchParams();
const BASE_STUBS = {
  'next/link': { __esModule: true, default: ({ href, children, prefetch: _p, ...p }) => React.createElement('a', { href: String(href), ...p }, children) },
  'next/script': { __esModule: true, default: (p) => React.createElement('script', { src: p.src }) },
  'next/navigation': { useSearchParams: () => PARAMS, usePathname: () => '/auth/login', useRouter: () => ({}) },
  '@/app/(site)/auth/actions': { __esModule: true, loginAction: async () => null, signupAction: async () => null, forgotPasswordAction: async () => null, updatePasswordAction: async () => null },
  '@/app/(site)/auth/google-actions': { __esModule: true, signInWithGoogleAction: async () => null },
};
function loadTs(rel, stubs = BASE_STUBS, src = null) {
  const file = path.join(ROOT, rel);
  const js = ts.transpileModule(src ?? read(rel), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m.require = (id) => {
    if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
    let t = null;
    if (id.startsWith('@/')) t = id.slice(2);
    else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
    if (t !== null) {
      const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
      if (!cand) throw new Error(`unresolved ${id}`);
      return loadTs(cand, stubs);
    }
    return require(id);
  };
  m._compile(js, file);
  return m.exports;
}
const h = React.createElement;
const GOOGLE = { clientId: 'x.apps.googleusercontent.com', nonceHash: 'a'.repeat(64) };
const CAPTCHA = { siteKey: '1x00000000000000000000AA' };
const textOf = (html) => html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();

// ---------- C-01 widget ----------
test('C-01 widget: first-touch execution, interaction-only, timeout/expiry are not failures, error code + box state reported', () => {
  const w = read(P.tw);
  const optsRaw = w.slice(w.indexOf('ts.render(slot.current, {'), w.indexOf('    });', w.indexOf('ts.render(slot.current, {')));
  const opts = optsRaw.replace(/\/\/[^\n]*/g, ''); // the comments may name Cloudflare's defaults
  assert(/appearance: "interaction-only"/.test(opts), 'appearance is not interaction-only');
  assert(/execution: "execute"/.test(opts), 'the check is not started on demand (execution "execute")');
  assert(!/refresh-(expired|timeout)/.test(opts), "Cloudflare's refresh defaults (auto) are overridden");
  assert(/"timeout-callback": \(\) => update\("", "pending"\)/.test(opts) && /"expired-callback": \(\) => update\("", "pending"\)/.test(opts), 'a timeout / expiry is treated as a failure');
  assert(/"error-callback": \(code\) =>/.test(opts) && /cb\.current\.onError\?\.\(/.test(opts) && /update\("", "error"\)/.test(opts), 'the error code is not passed on');
  assert(/"before-interactive-callback": \(\) => showBox\(true\)/.test(opts) && /"after-interactive-callback": \(\) => showBox\(false\)/.test(opts), 'the box state is not reported');
  assert(/ts\.execute\(widgetId\.current\)/.test(w) && /if \(wanted\.current\) execute\(\);/.test(w), 'start() does not run the check (or a reset forgets a started check)');
  assert(!/ts\.render\([\s\S]*?\);\s*\n\s*ts\.execute/.test(w.replace(/if \(wanted\.current\) execute\(\);/, '')), 'the check runs on render (page load)');
  return 'execute-on-touch, interaction-only, auto refresh';
});

// ---------- C-02 / C-03 order + first touch (rendered) ----------
test('C-02 the security slot sits ABOVE the submit button (sign-in, sign-up, forgot) — rendered', () => {
  const forms = {
    login: renderToStaticMarkup(h(loadTs(P.login).LoginForm, { google: GOOGLE, captcha: CAPTCHA, signupOpen: true })),
    signup: renderToStaticMarkup(h(loadTs(P.signup).SignupForm, { google: GOOGLE, captcha: CAPTCHA })),
    forgot: renderToStaticMarkup(h(loadTs(P.forgot).ForgotPasswordForm, { captcha: CAPTCHA, googleOn: true })),
  };
  for (const [k, html] of Object.entries(forms)) {
    const slot = html.indexOf('data-security-slot');
    const widget = html.indexOf('data-turnstile=');
    const submit = html.indexOf('data-auth-submit');
    assert(slot > 0 && widget > slot && submit > widget, `${k}: the widget is not in the slot above the submit button`);
    assert(html.indexOf('data-cloudflare-line') > submit, `${k}: "Protected by Cloudflare" moved above the button`);
  }
  // flag off: no slot, no widget (no empty gap above the button)
  const off = renderToStaticMarkup(h(loadTs(P.login).LoginForm, { google: null, captcha: null, signupOpen: true }));
  assert(!/data-security-slot|data-turnstile=/.test(off), 'flag off still renders a security slot / widget');
  return 'login, signup, forgot';
});

test('C-03 every form starts the check on its first touch (onFocus={gate.start})', () => {
  for (const k of ['login', 'signup', 'forgot']) {
    const s = read(P[k]);
    const formTag = s.slice(s.indexOf('<form '), s.indexOf('data-auth-form=', s.indexOf('<form ')));
    assert(/onFocus=\{gate\.start\}/.test(formTag), `${k}: no first-touch start`);
    assert(/onInteractive=\{gate\.onInteractive\}/.test(s) && /onError=\{gate\.onError\}/.test(s) && /controlsRef=\{gate\.controlsRef\}/.test(s), `${k}: the widget is not wired to the gate`);
    assert(/const showSecurityCard = !interactive && \(/.test(s), `${k}: the card can sit on top of Cloudflare's box`);
    assert(/phase === "waiting" && !interactive && <SecurityWaiting \/>/.test(s), `${k}: "Finishing security check…" shows while the box waits for a tick`);
  }
  return '3 forms';
});

// ---------- C-04 gate behaviour ----------
function gateWorld(src = null, enabled = true) {
  const cells = [];
  const fakeReact = {
    useRef: (v) => ({ current: v }),
    useState: (v) => {
      const cell = { v };
      cells.push(cell);
      return [v, (x) => (cell.v = typeof x === 'function' ? x(cell.v) : x)];
    },
    useCallback: (fn) => fn,
    useEffect: () => {},
  };
  const timers = [];
  const realSet = global.setTimeout;
  const realClear = global.clearTimeout;
  global.setTimeout = (fn, ms) => (timers.push({ fn, ms, cleared: false }), timers.length);
  global.clearTimeout = (id) => id && timers[id - 1] && (timers[id - 1].cleared = true);
  global.HTMLInputElement = global.HTMLInputElement || class {};
  let g;
  try {
    g = loadTs(P.gate, { react: fakeReact }, src).useCaptchaGate(enabled);
  } finally {
    global.setTimeout = realSet;
    global.clearTimeout = realClear;
  }
  const calls = { start: 0, reset: 0, submits: 0 };
  g.controlsRef.current = { start: () => calls.start++, reset: () => calls.reset++ };
  const field = Object.assign(new global.HTMLInputElement(), { value: '' });
  const form = { elements: { namedItem: () => field }, requestSubmit: () => calls.submits++ };
  const submit = () => {
    const ev = { prevented: false, preventDefault() { this.prevented = true; }, currentTarget: form };
    global.setTimeout = (fn, ms) => (timers.push({ fn, ms, cleared: false }), timers.length);
    global.clearTimeout = (id) => id && timers[id - 1] && (timers[id - 1].cleared = true);
    try {
      return { go: g.guard(ev), prevented: ev.prevented };
    } finally {
      global.setTimeout = realSet;
      global.clearTimeout = realClear;
    }
  };
  const wrap = (fn) => (...a) => {
    global.setTimeout = (f, ms) => (timers.push({ fn: f, ms, cleared: false }), timers.length);
    global.clearTimeout = (id) => id && timers[id - 1] && (timers[id - 1].cleared = true);
    try {
      return fn(...a);
    } finally {
      global.setTimeout = realSet;
      global.clearTimeout = realClear;
    }
  };
  const fire = () => timers.filter((t) => !t.cleared).forEach((t) => ((t.cleared = true), wrap(t.fn)()));
  return {
    g: { ...g, onInteractive: wrap(g.onInteractive), onToken: wrap(g.onToken), onStatus: wrap(g.onStatus), retry: wrap(g.retry), start: wrap(g.start) },
    calls, field, submit, fire,
    phase: () => cells[0].v,
    interactive: () => cells[1].v,
  };
}
function gateScenarios(src = null) {
  const out = [];
  // G-1 submit without a token: held, check started, "waiting", timer armed
  let w = gateWorld(src);
  let r = w.submit();
  out.push(['G-1 held + started', r.go === false && r.prevented && w.calls.start === 1 && w.phase() === 'waiting']);
  // G-2 the box appears while waiting: the timer may fire — no card; the tick (token) submits the held form
  w.g.onInteractive(true);
  w.fire();
  out.push(['G-2 box up: no card after the wait', w.phase() === 'waiting' && w.interactive() === true]);
  // G-2b the box is already up when the visitor submits: no timer at all, no card
  {
    const v = gateWorld(src);
    v.g.onInteractive(true);
    v.submit();
    v.fire();
    out.push(['G-2b box up before the submit: no card', v.phase() === 'waiting']);
  }
  w.g.retry();
  out.push(['G-4 "Try again" never resets a box that is up', w.calls.reset === 0]);
  w.g.onInteractive(false);
  w.g.onToken('tok');
  out.push(['G-3 the token submits the held form', w.calls.submits === 1 && w.field.value === 'tok' && w.phase() === 'idle']);
  // G-5 a real error while waiting → the card; "Try again" → a fresh check
  w = gateWorld(src);
  w.submit();
  w.g.onStatus('error');
  out.push(['G-5 an error brings the card', w.phase() === 'failed']);
  w.g.retry();
  out.push(['G-5 "Try again" runs a fresh check', w.calls.reset === 1 && w.phase() === 'idle']);
  // G-6 no box, no token: after the wait → the card
  w = gateWorld(src);
  w.submit();
  w.fire();
  out.push(['G-6 no token in time → the card', w.phase() === 'failed']);
  // G-7 the box appears while the card is shown → the card goes away
  w.g.onInteractive(true);
  out.push(['G-7 the box replaces the card', w.phase() === 'idle']);
  // G-8 a token already there → the submit goes through
  w = gateWorld(src);
  w.g.onToken('tok');
  r = w.submit();
  out.push(['G-8 token present → submit goes on', r.go === true && !r.prevented]);
  // G-9 first touch starts the check; flag off → nothing held, nothing started
  w.g.start();
  out.push(['G-9 first touch starts the check', w.calls.start === 1]);
  w = gateWorld(src, false);
  r = w.submit();
  w.g.start();
  out.push(['G-9 flag off → nothing held or started', r.go === true && w.calls.start === 0]);
  return out;
}
test('C-04 the gate waits for the tick, never resets a box that is up, submits on the token — behaviour', () => {
  const bad = gateScenarios().filter(([, ok]) => !ok).map(([n]) => n);
  assert(bad.length === 0, `failed: ${bad.join(' | ')}`);
  return `${gateScenarios().length} scenarios`;
});
test('C-04 negative controls: the old behaviour is caught', () => {
  const src = read(P.gate);
  const muts = [
    // the pre-AUTH-HARDEN-1 gate: it knew nothing of Cloudflare's box (timer always armed, never cleared, never checked)
    ['the gate ignores the box', src.replace('if (!waitingForm.current || interactiveNow.current) return;', 'if (!waitingForm.current) return;').replace('      if (!interactiveNow.current) armTimer();', '      armTimer();').replace('        clearTimer();\n        setPhase((p) =>', '        setPhase((p) =>'), 'G-2'],
    ['Retry resets a box that is up', src.replace('    if (interactiveNow.current) return;\n    stopWaiting();', '    stopWaiting();'), 'G-4'],
    ['a submit does not start the check', src.replace('      controlsRef.current?.start();\n      stopWaiting();', '      stopWaiting();'), 'G-1'],
  ];
  for (const [name, mutated, want] of muts) {
    assert(mutated !== src, `mutation "${name}" did not apply`);
    const bad = gateScenarios(mutated).filter(([, ok]) => !ok).map(([n]) => n);
    assert(bad.some((n) => n.startsWith(want)), `mutation "${name}" was not caught (${want})`);
  }
  return `${muts.length} mutations caught`;
});

// ---------- C-05 the card ----------
test('C-05 the card: "Try again", the way around, the Turnstile error code', () => {
  // ROUTE-JS-BUDGET: the security pieces live in their own client module, so pages without Turnstile (update-password,
  // confirm-age, the admin MFA panel) never load them through the shared auth-ui.tsx
  assert(!/Security(CheckCard|Slot|TickHint|Waiting)|CloudflareLine|focusGoogleButton/.test(read(P.ui)), 'a security piece is back in the shared auth-ui.tsx');
  // owner 2026-12-21 (caps): lazy-loading the card was measured and rejected — next/dynamic's runtime (+0.8 KiB) costs more
  // than the card saves (−0.24 KiB): login 119.9 → 120.4 KiB. Keep the card a plain import.
  assert(!/next\/dynamic/.test(read(P.sec)), 'next/dynamic in the security pieces (measured: it makes the three forms bigger)');
  const ui = loadTs(P.sec);
  const withAll = renderToStaticMarkup(h(ui.SecurityCheckCard, { onRetry() {}, errorCode: '600010', fallback: { label: 'Continue with Google instead', onClick() {} } }));
  const t = textOf(withAll);
  assert(/Try again/.test(t) && /Continue with Google instead/.test(t) && /Error code 600010/.test(t), `card text: ${t}`);
  assert(/We couldn't finish the security check on this device\./.test(t), 'the card text changed');
  assert(!/usually finishes by itself/.test(t), 'the old "finishes by itself" text is back');
  const link = renderToStaticMarkup(h(ui.SecurityCheckCard, { onRetry() {}, fallback: { label: 'Sign in with Google instead', href: '/auth/login' } }));
  assert(/<a href="\/auth\/login"[^>]*data-security-fallback/.test(link) && !/Error code/.test(textOf(link)), 'the link fallback / no-code case is wrong');
  const bare = renderToStaticMarkup(h(ui.SecurityCheckCard, { onRetry() {} }));
  assert(!/data-security-fallback/.test(bare), 'a fallback shows without one');
  assert(/fallback=\{google \? \{ label: "Continue with Google instead", onClick: focusGoogleButton \} : undefined\}/.test(read(P.login)), 'login: Google is offered without the Google flag');
  // sign-up: the same flag, plus the consent box (C-11)
  assert(/fallback=\{google \? \{ label: "Continue with Google instead", onClick: googleFallbackAction\(/.test(read(P.signup)), 'signup: Google is offered without the Google flag');
  assert(/fallback=\{googleOn \? \{ label: "Sign in with Google instead", href: "\/auth\/login" \} : undefined\}/.test(read(P.forgot)), 'forgot: the sign-in link ignores the Google flag');
  assert(/googleOn=\{isGoogleSignInEnabled\(\)\}/.test(read(P.forgotPage)), 'forgot page: the Google flag is not passed');
  assert(/data-google-group=""/.test(read(P.gb)) && /tabIndex=\{-1\}/.test(read(P.gb)), 'the Google button cannot be focused by the card');
  // a rendered failed state on each form carries the card above the button
  const lf = renderToStaticMarkup(h(loadTs(P.login).LoginForm, { google: GOOGLE, captcha: CAPTCHA, signupOpen: true, preview: { security: 'failed', errorCode: '600010' } }));
  assert(lf.indexOf('data-security-check') > 0 && lf.indexOf('data-security-check') < lf.indexOf('data-auth-submit') && /Error code 600010/.test(textOf(lf)), 'login: the card is not above the button / has no code');
  const lt = renderToStaticMarkup(h(loadTs(P.login).LoginForm, { google: GOOGLE, captcha: CAPTCHA, signupOpen: true, preview: { security: 'failed', interactive: true } }));
  assert(!/data-security-check/.test(lt) && /Tick the box below to continue\./.test(textOf(lt)), 'login: the card shows on top of the box, or the tick line is missing');
  return 'card + 3 forms';
});

// ---------- C-11 sign-up fallback obeys the consent box (owner, 2026-12-23) ----------
// "Continue with Google instead" on Create account must enforce the Terms / eligibility tick EXACTLY like "Sign up with
// Google": the same isTicked / onBlocked the Google button gets; unticked → the consent error + focus on the box and
// Google is NOT brought up; ticked → the Google button.
function consentWiringProblems(signupSrc) {
  const p = [];
  const google = /consent=\{\{ ticked, isTicked, onBlocked: blockConsent \}\}/.test(signupSrc);
  const fb = /fallback=\{google \? \{ label: "Continue with Google instead", onClick: googleFallbackAction\(\{ isTicked, onBlocked: blockConsent \}\) \} : undefined\}/.test(signupSrc);
  if (!google) p.push('the Google button lost its consent wiring');
  if (!fb) p.push('the fallback does not get the same isTicked / onBlocked as the Google button');
  return p;
}
function consentBehaviourProblems(secSrc) {
  const p = [];
  const calls = { focus: 0, blocked: 0 };
  const el = { scrollIntoView() {}, focus() { calls.focus++; } };
  const savedDoc = global.document;
  global.document = { querySelector: (s) => (s === '[data-google-group]' ? el : null) };
  try {
    const { googleFallbackAction } = loadTs(P.sec, BASE_STUBS, secSrc);
    let ticked = false;
    const act = googleFallbackAction({ isTicked: () => ticked, onBlocked: () => calls.blocked++ });
    act();
    if (calls.blocked !== 1 || calls.focus !== 0) p.push(`unticked: blocked ${calls.blocked}, Google focused ${calls.focus}`);
    ticked = true;
    act();
    if (calls.blocked !== 1 || calls.focus !== 1) p.push(`ticked: blocked ${calls.blocked}, Google focused ${calls.focus}`);
    googleFallbackAction()();
    if (calls.focus !== 2) p.push('sign-in (no consent): Google not focused');
  } finally {
    global.document = savedDoc;
  }
  return p;
}
test('C-11 sign-up: "Continue with Google instead" enforces the Terms / eligibility tick like "Sign up with Google"', () => {
  const wiring = consentWiringProblems(read(P.signup));
  assert(wiring.length === 0, wiring.join('; '));
  const beh = consentBehaviourProblems(read(P.sec));
  assert(beh.length === 0, beh.join('; '));
  // negative controls: each broken variant must be caught
  const sec = read(P.sec), su = read(P.signup);
  const muts = [
    ['the helper skips the tick check', () => consentBehaviourProblems(sec.replace('    if (consent && !consent.isTicked()) {\n      consent.onBlocked();\n      return;\n    }\n', '')), sec.includes('    if (consent && !consent.isTicked()) {\n      consent.onBlocked();\n      return;\n    }\n')],
    ['the helper blocks but still brings up Google', () => consentBehaviourProblems(sec.replace('      consent.onBlocked();\n      return;', '      consent.onBlocked();')), sec.includes('      consent.onBlocked();\n      return;')],
    ['sign-up calls focusGoogleButton directly', () => consentWiringProblems(su.replace('onClick: googleFallbackAction({ isTicked, onBlocked: blockConsent })', 'onClick: focusGoogleButton')), su.includes('onClick: googleFallbackAction({ isTicked, onBlocked: blockConsent })')],
    ['sign-up passes a different check', () => consentWiringProblems(su.replace('googleFallbackAction({ isTicked, onBlocked: blockConsent })', 'googleFallbackAction({ isTicked: () => true, onBlocked: blockConsent })')), true],
  ];
  for (const [name, run, applied] of muts) {
    assert(applied, `mutation "${name}" did not apply`);
    assert(run().length > 0, `mutation "${name}" was not caught`);
  }
  return `same consent as the Google button; unticked → consent error, no Google; ${muts.length}/${muts.length} negative controls caught`;
});

// ---------- C-06 Google path ----------
test('C-06 Google path: no Turnstile token; ID token + nonce stay; 4-argument signature kept', () => {
  const ga = read(P.ga).replace(/\/\*[\s\S]*?\*\//g, '');
  assert(!/checkCaptchaToken|captchaToken\s*:|captcha\.token/.test(ga), 'google-actions still checks / forwards a captcha token');
  assert(/export async function signInWithGoogleAction\(credential: unknown, next: unknown, _ignoredCaptchaToken\?: unknown, ageConfirmed\?: unknown\)/.test(ga), 'the signature changed (ageConfirmed must stay 4th)');
  assert(/if \(!isWellFormedIdToken\(credential\)\) return fail\("google-failed"\);/.test(ga) && /const nonce = await consumeNonce\(\);\s*if \(!nonce\) return fail\("google-nonce"\);/.test(ga) && /signInWithIdToken\(\{\s*provider: "google",\s*token: credential,\s*nonce,\s*\}\)/.test(ga), 'the ID token / nonce checks changed');
  const gb = read(P.gb);
  assert(/signInWithGoogleAction\(credential, next, undefined, ageConfirmed\)/.test(gb) && !/getCaptchaToken/.test(gb), 'the Google button still sends a token');
  for (const k of ['login', 'signup']) assert(!/getCaptchaToken|gate\.getToken/.test(read(P[k])), `${k}: still hands a token to Google`);
  return 'no token on the Google path';
});

// ---------- C-07 messages ----------
test('C-07 leaked password + re-authentication: own texts, slots, pass-through', () => {
  const m = loadTs(P.msgs);
  const e = loadTs(P.errs);
  const cases = [
    [{ code: 'weak_password', reasons: ['pwned'], message: 'Password is known to be weak and easy to guess, please choose a different one.' }, 'leaked-password'],
    [{ code: 'weak_password', reasons: ['length'] }, 'weak-password'],
    [{ code: 'weak_password', reasons: ['characters', 'pwned'] }, 'leaked-password'],
    [{ code: 'weak_password' }, 'weak-password'],
    [{ code: 'reauthentication_needed', status: 400 }, 'reauth-needed'],
    [{ code: 'captcha_failed', reasons: ['pwned'] }, 'captcha-failed'],
  ];
  for (const [err, want] of cases) assert(m.mapAuthError(err) === want, `${JSON.stringify(err)} → ${m.mapAuthError(err)} (want ${want})`);
  assert(/data leak/.test(m.AUTH_ERRORS['leaked-password']) && /Forgot password\?/.test(m.AUTH_ERRORS['reauth-needed']), 'the texts changed');
  assert(e.errorSlot('leaked-password') === 'password' && e.errorSlot('reauth-needed') === 'form', 'slots');
  const a = read(P.actions);
  const signup = a.slice(a.indexOf('export async function signupAction'), a.indexOf('export async function logoutAction'));
  const upd = a.slice(a.indexOf('export async function updatePasswordAction'));
  assert(/code === "leaked-password"/.test(signup), 'sign-up drops the leaked-password code');
  assert(/code === "leaked-password"/.test(upd) && /code === "reauth-needed"/.test(upd), 'update-password drops the new codes');
  return `${cases.length} mappings`;
});

// ---------- C-08 deploy guard ----------
test('C-08 deploy refuses a Cloudflare TEST site key (bash) — with a negative control', () => {
  const y = read(P.deploy);
  const i = y.indexOf('case "$NEXT_PUBLIC_TURNSTILE_SITE_KEY" in');
  assert(i > 0, 'no test-key guard in cloudflare-deploy.yml');
  assert(i < y.indexOf('uses: actions/checkout'), 'the guard runs after the checkout / build');
  const block = y.slice(i, y.indexOf('esac', i) + 4).split('\n').map((l) => l.trim()).join('\n');
  const run = (key) => spawnSync('bash', ['-c', `${block}\necho OK`], { env: { ...process.env, NEXT_PUBLIC_TURNSTILE_SITE_KEY: key }, encoding: 'utf8' });
  for (const k of ['1x00000000000000000000AA', '2x00000000000000000000AB', '3x00000000000000000000FF', '1x00000000000000000000BB']) {
    const r = run(k);
    assert(r.status === 1 && /TEST key/.test(r.stdout), `test key ${k} was not refused (exit ${r.status})`);
  }
  const real = run('0x4AAAAAAAfixtureFakeKey12');
  assert(real.status === 0 && /OK/.test(real.stdout), `a production-shaped key was refused (exit ${real.status}) ${real.stderr || ''}`);
  return '4 test keys refused, a real-shaped key passes';
});

// ---------- C-09 robots ----------
test('C-09 production robots never start a browser; CI never uses the production Turnstile key', () => {
  const deploy = read(P.deploy);
  const ci = read(P.ci);
  const prodScripts = new Set();
  for (const l of deploy.split('\n')) if (/\$PROD_BASE_URL|https:\/\/couragelibrary\.in/.test(l)) for (const m of l.matchAll(/node (scripts\/[\w./-]+\.cjs)/g)) prodScripts.add(m[1]);
  for (const l of ci.split('\n')) if (/node scripts\/[\w./-]+\.cjs[^\n]*https:\/\/couragelibrary\.in/.test(l)) for (const m of l.matchAll(/node (scripts\/[\w./-]+\.cjs)/g)) prodScripts.add(m[1]);
  assert(prodScripts.size >= 2, `found only ${prodScripts.size} production robot script(s) — the parser broke`);
  const browser = [...prodScripts].filter((s) => /require\(['"](playwright|puppeteer)|chromium\.launch/.test(read(s)));
  assert(browser.length === 0, `production robots that start a browser (they would run Turnstile on couragelibrary.in): ${browser.join(', ')}`);
  assert(!/secrets\.NEXT_PUBLIC_TURNSTILE_SITE_KEY/.test(ci), 'ci-gates.yml uses the production Turnstile site key');
  for (const m of ci.matchAll(/NEXT_PUBLIC_TURNSTILE_SITE_KEY=("?)([^\s"]+)\1/g)) assert(m[2] === '$CI_TURNSTILE_TEST_SITE_KEY', `CI sets the Turnstile key to ${m[2]}`);
  assert(/CI_TURNSTILE_TEST_SITE_KEY: 1x00000000000000000000AA/.test(ci), 'the CI test key changed');
  return `${prodScripts.size} production robot scripts, all fetch-only`;
});

// ---------- C-10 the live probe ----------
test('C-10 the live probe is harmless and wired into the CI live job', () => {
  const p = read(P.probe).replace(/\/\*[\s\S]*?\*\//g, '');
  assert(/\/auth\/v1\/token\?grant_type=password/.test(p), 'the probe does not use the password sign-in endpoint');
  assert(!/\/auth\/v1\/(signup|recover|otp|magiclink|admin)|SERVICE_ROLE|service_role/.test(p), 'the probe touches sign-up / reset / admin or the service role');
  assert(/const PROBE_EMAIL = 'captcha-probe@courage-library\.test';/.test(p), 'the probe address is not the reserved .test address');
  assert(/require\('\.\.\/db\/safe-net\.cjs'\)/.test(read(P.probe)), 'the probe does not load SAFE-NET');
  const ci = read(P.ci);
  assert(/"\$Q CAPTCHA-NEGATIVE-LIVE -- node scripts\/live\/test_captcha_negative\.cjs"/.test(ci), 'the probe is not in a CI live job');
  assert(/q CAPTCHA-NEGATIVE-SELFTEST node scripts\/live\/test_captcha_negative\.cjs --self-test \|\| fail=1/.test(ci), 'the probe self-test is not in the offline list');
  const caps = JSON.parse(read(P.caps));
  assert(caps.gates['CAPTCHA-NEGATIVE-LIVE'] && caps.gates['CAPTCHA-NEGATIVE-LIVE'].cap >= 120, 'no time cap for CAPTCHA-NEGATIVE-LIVE');
  return 'sign-in only, public key, .test address';
});

console.log(`AUTH-HARDEN-1-CAPTCHA: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
