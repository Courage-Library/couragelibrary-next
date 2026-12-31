#!/usr/bin/env node
/**
 * EMAIL-OTP (owner 24 Dec 2026, docs/ops/EMAIL_OTP_STEP0.md) — offline gate: the REAL code module, server actions and
 * code screen on a fake Supabase (no network, no secrets, reserved example addresses only).
 *   E-1 lib/auth/otp.ts: 6 digits, 10 minutes, resend at 60 s; only six digits pass; paste keeps digits; the e-mail is
 *       masked; Supabase's "expired or invalid" becomes "wrong" before the 10 minutes and "expired" after; the owner's
 *       texts (style B) word for word
 *   E-2 verifyCodeAction: the shape is checked BEFORE Supabase; sign-up verifies with type "email" + ensureProfile +
 *       the onboarding target; reset verifies with type "recovery" → /auth/update-password; the answer and the server
 *       log never carry the code or the e-mail
 *   E-3 resendCodeAction: sign-up → resend({ type: "signup" }), reset → resetPasswordForEmail, both with the Turnstile
 *       token; the security check is required before Supabase; "account exists / not found" and infrastructure errors
 *       answer like a success (anti-enumeration); only "too many" and a failed check are told apart.
 *       AUTH-RESIL (owner named OK 31 Dec 2026, D5): split — Supabase not reached (network / timeout / status 0 / 502 /
 *       503) → "send-failed" ("We couldn't send the email right now. Try again in a few minutes."), the same for both
 *       kinds, and the count does not start again; a 500 / 504 still answers like a success
 *   E-4 the screen (server-rendered): six boxes, numeric keyboard, one-time-code autofill on the first, paste, the
 *       masked e-mail and the 10 minutes, resend disabled for 60 s (enabled when expired), Change it, Gmail / Outlook,
 *       spam tip, "Already have an account? Sign in · Forgot password"; an error → every box red + the text
 *   E-5 the forms: sign-up and reset show the code screen on their success answer, remember the address in memory only,
 *       load the screen lazily (no static import: ROUTE-JS-BUDGET) and preload it on the first touch
 *   E-6 no code or e-mail in a URL: the links carry no query with the address; the actions never redirect with one
 *   E-7 the code e-mails (docs/auth/email-templates/*-code.html, generated): subject "{{ .Token }} is your Courage Library
 *       code", the code in the preview line and a large box, the 10 minutes, NO link to /auth/confirm and no {{ .TokenHash }}
 *       (a mail scanner opening it would use the code up), the shared allow-list, the paste file in sync
 *   every rule has negative controls (a mutated copy must FAIL)
 * Run: node scripts/test_email_otp.cjs
 */
require('./db/safe-net.cjs'); // SAFE-NET (prints only fixed texts)
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
const EMAIL = 'student@example.com';
const TOKEN = '482913';

// ---------- harness (as AUTH-SIGNED-IN-REDIRECT: TS transpile, mocks, per-run mutations) ----------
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
  module._compile(
    ts.transpileModule(src, { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText,
    filename,
  );
};
require.extensions['.ts'] = transpile;
require.extensions['.tsx'] = transpile;
require.extensions['.css'] = () => undefined;

const calls = { verify: [], resend: [], reset: [], ensure: [], logs: [], counted: [] };
const sb = { verify: { data: { session: { access_token: 'x' }, user: { id: 'u1' } }, error: null }, resend: { data: {}, error: null }, reset: { data: {}, error: null } };
const client = () => ({
  auth: {
    verifyOtp: async (a) => (calls.verify.push(a), sb.verify),
    resend: async (a) => (calls.resend.push(a), sb.resend),
    resetPasswordForEmail: async (email, opts) => (calls.reset.push({ email, opts }), sb.reset),
  },
});
const MOCKS = {
  'server-only': {},
  '@/lib/supabase/server': { createServerSupabaseClient: async () => client() },
  '@/config/env': { getAppEnv: () => ({ siteUrl: 'http://localhost:3100' }) },
  '@/services/user-profile.service': { UserProfileService: { ensureProfile: async (u) => void calls.ensure.push(u.id) } },
  // OTP-ATTEMPT-LIMIT: the counter is its own gate (scripts/test_otp_attempt_limit.cjs); here it always allows
  // AUTH-RESIL: the per-e-mail cap always allows here too (its own checks: OTP-ATTEMPT-LIMIT L-8); isSendOutage is the
  // REAL classifier (loaded from the file, past this mock), and resetAfterSend records that the count started again
  '@/lib/auth/otp-attempts': {
    counterSecret: () => 'x'.repeat(40),
    codeKey: () => 'k',
    codeAttempt: async () => 'ok',
    ipAllowed: async () => true,
    emailAllowed: async () => true,
    isSendOutage: (e) => require(path.join(ROOT, 'lib/auth/otp-attempts.ts')).isSendOutage(e),
    resetAfterSend: async () => void calls.counted.push(1),
  },
  '@/lib/onboarding/server': { postLoginTarget: async (_s, fallback) => (fallback === '/dashboard' ? '/onboarding/start' : fallback) },
  'next/navigation': {
    redirect: (u) => {
      throw new Error(`REDIRECT ${u}`);
    },
    useRouter: () => ({ replace() {}, push() {} }),
    useSearchParams: () => new URLSearchParams(),
  },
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
const reset = () => {
  for (const k of Object.keys(calls)) calls[k] = [];
  sb.verify = { data: { session: { access_token: 'x' }, user: { id: 'u1' } }, error: null };
  sb.resend = { data: {}, error: null };
  sb.reset = { data: {}, error: null };
};
const fd = (o) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) if (v !== undefined) f.set(k, v);
  return f;
};
async function quiet(fn) {
  const orig = console.error;
  console.error = (...a) => calls.logs.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
  try {
    return await fn();
  } finally {
    console.error = orig;
  }
}
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
let controls = 0;
async function fires(label, fn) {
  let caught = null;
  try {
    await quiet(fn);
  } catch (e) {
    caught = String(e.message || e);
  }
  if (caught && /SETUP/.test(caught)) throw new Error(`${label}: ${caught}`);
  assert(caught, `negative control NOT caught: ${label}`);
  controls++;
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

// ---------- E-1 ----------
const OTP = 'lib/auth/otp.ts';
function checkOtpModule() {
  const o = fresh(OTP);
  assert(o.OTP_LENGTH === 6 && o.OTP_TTL_SECONDS === 600 && o.OTP_RESEND_SECONDS === 60, 'E-1 limits 6 / 600 s / 60 s');
  for (const ok of ['012345', '999999']) assert(o.isOtpShape(ok), `E-1 shape accepts ${ok}`);
  for (const bad of ['12345', '1234567', '12a456', ' 123456', '123456 ', '１２３４５６', 123456, null, undefined]) assert(!o.isOtpShape(bad), `E-1 shape refuses ${JSON.stringify(bad)}`);
  assert(o.otpDigits('123 456-789') === '123456' && o.otpDigits('ab') === '', 'E-1 paste keeps six digits');
  const t = (d, i, raw) => JSON.stringify(o.applyTyping(d, i, raw));
  assert(t('', 0, '4') === '{"digits":"4","focus":1}' && t('48', 2, '2') === '{"digits":"482","focus":3}', 'E-1 typing moves on');
  assert(t('48', 4, '2') === '{"digits":"482","focus":3}', 'E-1 a box past the first empty one never leaves a gap');
  assert(t('', 0, '482 913') === '{"digits":"482913","focus":5}' && t('48', 0, '1234567') === '{"digits":"123456","focus":5}', 'E-1 paste / autofill fills all six');
  assert(t('48291', 2, '') === '{"digits":"4891","focus":2}', 'E-1 deleting a filled box removes its digit');
  assert(t('482913', 5, '7') === '{"digits":"482917","focus":5}', 'E-1 the last box is replaced');
  assert(JSON.stringify(o.applyBackspace('482', 3)) === '{"digits":"48","focus":2}' && o.applyBackspace('482', 1) === null && o.applyBackspace('', 0) === null, 'E-1 Backspace in an empty box goes back');
  const m = o.maskEmail(EMAIL);
  assert(m === 'st•••••@example.com' && !m.includes('student'), `E-1 mask: ${m}`);
  assert(o.maskEmail('a@x.test') === 'a•@x.test' && o.maskEmail('nope') === 'your e-mail', 'E-1 mask short / broken');
  const T0 = 1_000_000_000_000;
  const gone = { status: 403, code: 'otp_expired', message: 'Token has expired or is invalid' };
  assert(o.mapVerifyError(gone, T0, T0 + 60_000) === 'wrong', 'E-1 inside 10 min = wrong');
  assert(o.mapVerifyError(gone, T0, T0 + 601_000) === 'expired', 'E-1 after 10 min = expired');
  assert(o.mapVerifyError(gone, null, T0) === 'wrong', 'E-1 unknown send time = wrong');
  assert(o.mapVerifyError({ status: 429, code: 'over_request_rate_limit' }, T0, T0) === 'rate-limited', 'E-1 429');
  assert(o.mapVerifyError({ status: 500, code: 'unexpected_failure' }, T0, T0) === 'generic', 'E-1 other = generic');
  const E = o.OTP_TEXT.errors;
  assert(E.wrong === "That code isn't right. Check the e-mail and try again.", 'E-1 owner text: wrong');
  assert(E.expired === 'This code has expired.' && o.OTP_TEXT.resend === 'Send a new code', 'E-1 owner text: expired + Send a new code');
  assert(o.OTP_TEXT.changeEmail === 'Wrong e-mail? Change it' && o.OTP_TEXT.expiry === 'The code works for 10 minutes.', 'E-1 texts');
  assert(!/per hour|5 /.test(JSON.stringify(o.OTP_TEXT)), 'E-1 no "5 per hour" claim (owner decision 2)');
  assert(o.OTP_TEXT.resendIn(60) === 'Send a new code in 1:00' && o.OTP_TEXT.resendIn(7) === 'Send a new code in 0:07', 'E-1 count-down');
}
test('E-1 code module: limits, shape, paste, mask, wrong vs expired, owner texts', async () => {
  checkOtpModule();
  await firesWith('E-1 five digits pass', OTP, mut('`^\\\\d{${OTP_LENGTH}}$`', '`^\\\\d{5,6}$`'), checkOtpModule);
  await firesWith('E-1 expired never told apart', OTP, mut('? "expired" : "wrong"', '? "wrong" : "wrong"'), checkOtpModule);
  await firesWith('E-1 mask shows the address', OTP, mut('return `${local.slice(0, keep)}', 'return `${local}${local.slice(0, keep)}'), checkOtpModule);
  await firesWith('E-1 wrong text changed', OTP, mut("That code isn't right.", 'Invalid code.'), checkOtpModule);
  await firesWith('E-1 resend 30 s', OTP, mut('OTP_RESEND_SECONDS = 60', 'OTP_RESEND_SECONDS = 30'), checkOtpModule);
  await firesWith('E-1 delete does nothing', OTP, mut('if (!typed) return { digits: digits.slice(0, index) + digits.slice(index + 1)', 'if (!typed) return { digits: digits'), checkOtpModule);
  await firesWith('E-1 gaps allowed', OTP, mut('const at = Math.min(index, digits.length);\n  const next', 'const at = index;\n  const next'), checkOtpModule);
  await firesWith('E-1 TTL one hour', OTP, mut('OTP_TTL_SECONDS = 600', 'OTP_TTL_SECONDS = 3600'), checkOtpModule);
});

// ---------- E-2 ----------
const ACT = 'app/(site)/auth/otp-actions.ts';
const noSecrets = (what, v) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  assert(!s.includes(TOKEN) && !s.includes(EMAIL) && !s.includes('student'), `${what} carries the code or the e-mail`);
};
async function checkVerify() {
  const a = fresh(ACT);
  const now = Date.now();
  reset();
  let r = await a.verifyCodeAction(null, fd({ email: EMAIL, token: '12345', kind: 'signup', sentAt: String(now) }));
  assert(r.code === 'wrong' && calls.verify.length === 0, 'E-2 bad shape answered before Supabase');
  r = await a.verifyCodeAction(null, fd({ email: EMAIL, token: TOKEN, kind: 'magiclink' }));
  assert(r.code === 'generic' && calls.verify.length === 0, 'E-2 unknown kind refused before Supabase');
  r = await a.verifyCodeAction(null, fd({ email: 'nope', token: TOKEN, kind: 'signup' }));
  assert(r.code === 'generic' && calls.verify.length === 0, 'E-2 bad e-mail refused before Supabase');

  reset();
  r = await a.verifyCodeAction(null, fd({ email: EMAIL, token: TOKEN, kind: 'signup', sentAt: String(now) }));
  const v = calls.verify[0] || {};
  assert(v.email === EMAIL && v.token === TOKEN && v.type === 'email' && !('token_hash' in v), 'E-2 sign-up verifies email + token with type "email"');
  assert(calls.ensure.length === 1 && r.code === 'signed-in' && r.to === '/onboarding/start', 'E-2 sign-up: ensureProfile + the onboarding target');
  noSecrets('E-2 sign-up answer', r);

  // AUTH-FRAME-1 (owner OK 26 Dec 2026, owner bug prod 2c15077): a verified RECOVERY code always lands on
  // /auth/update-password by a SERVER redirect from the action — never /dashboard, never an answer the screen acts on
  reset();
  let landed = null;
  try {
    r = await a.verifyCodeAction(null, fd({ email: EMAIL, token: TOKEN, kind: 'recovery', sentAt: String(now) }));
  } catch (e) {
    landed = (/^REDIRECT (.*)$/.exec(String(e.message)) || [])[1] ?? null;
    if (landed === null) throw e;
  }
  assert(calls.verify[0]?.type === 'recovery' && calls.ensure.length === 0, 'E-2 reset verifies type "recovery", no profile');
  assert(landed === '/auth/update-password', `E-2 a verified reset code must land on /auth/update-password by a server redirect (got ${landed ?? JSON.stringify(r)})`);
  // the password form needs that session: no session → sign in with the "link expired" notice; the form is never shown
  const UP = 'app/(auth)/auth/update-password/page.tsx';
  const up = (mutations.get(UP) || ((x) => x))(read(UP));
  const body = up.slice(up.indexOf('export default async function UpdatePasswordPage'));
  const gate = body.indexOf('if (session.state === "none") redirect("/auth/login?m=link-expired");');
  assert(/const session = await getAccess\(\);/.test(body) && gate > 0 && gate < body.indexOf('<UpdatePasswordForm'), 'E-2 /auth/update-password must require the session (else /auth/login?m=link-expired) before the form');

  reset();
  sb.verify = { data: { session: null, user: null }, error: { status: 403, code: 'otp_expired', message: 'Token has expired or is invalid' } };
  r = await a.verifyCodeAction(null, fd({ email: EMAIL, token: TOKEN, kind: 'signup', sentAt: String(now - 30_000) }));
  assert(r.code === 'wrong' && r.error === "That code isn't right. Check the e-mail and try again.", 'E-2 wrong code text');
  r = await a.verifyCodeAction(null, fd({ email: EMAIL, token: TOKEN, kind: 'signup', sentAt: String(now - 11 * 60_000) }));
  assert(r.code === 'expired' && r.error === 'This code has expired.', 'E-2 expired code text');
  noSecrets('E-2 error answer', r);

  reset();
  sb.verify = { data: { session: null, user: null }, error: { status: 500, code: 'unexpected_failure', name: 'AuthApiError', message: `boom ${EMAIL} ${TOKEN}` } };
  r = await a.verifyCodeAction(null, fd({ email: EMAIL, token: TOKEN, kind: 'recovery', sentAt: String(now) }));
  assert(r.code === 'generic' && calls.logs.length === 1, 'E-2 an unexpected error is logged once');
  noSecrets('E-2 server log', calls.logs.join('\n'));
  noSecrets('E-2 generic answer', r);
}
test('E-2 verify: shape first, sign-up type email + profile + target, reset → update-password, nothing leaks', async () => {
  await quiet(checkVerify);
  await firesWith('E-2 shape check removed', ACT, mut('if (!isOtpShape(token)) return fail("wrong");', ''), checkVerify);
  await firesWith('E-2 sign-up type "signup"', ACT, mut('type: kind === "signup" ? "email" : "recovery"', 'type: kind === "signup" ? "signup" : "recovery"'), checkVerify);
  await firesWith('E-2 reset gets a profile', ACT, mut('if (kind === "recovery") redirect("/auth/update-password");\n  await UserProfileService.ensureProfile(data.user);', 'await UserProfileService.ensureProfile(data.user);\n  if (kind === "recovery") redirect("/auth/update-password");'), checkVerify);
  // AUTH-FRAME-1 negative controls: recovery → dashboard must FAIL (server redirect, answer, or falling through to sign-up)
  await firesWith('E-2 reset redirected to the dashboard', ACT, mut('redirect("/auth/update-password");', 'redirect("/dashboard");'), checkVerify);
  await firesWith('E-2 reset answered with the dashboard (no server redirect)', ACT, mut('redirect("/auth/update-password");', 'return { code: "signed-in", to: "/dashboard" };'), checkVerify);
  await firesWith('E-2 reset answered, the screen leaves (old behaviour)', ACT, mut('redirect("/auth/update-password");', 'return { code: "signed-in", to: "/auth/update-password" };'), checkVerify);
  await firesWith('E-2 reset falls through to the sign-up target', ACT, mut('  if (kind === "recovery") redirect("/auth/update-password");\n', ''), checkVerify);
  await firesWith('E-2 password form without the session', 'app/(auth)/auth/update-password/page.tsx', mut('  if (session.state === "none") redirect("/auth/login?m=link-expired");\n', ''), checkVerify);
  await firesWith('E-2 Supabase text in the log', ACT, mut('name: e.name ?? null });', 'name: e.name ?? null, message: (e as { message?: string }).message });'), checkVerify);
  await firesWith('E-2 e-mail echoed', ACT, mut('return { code: "signed-in", to: await postLoginTarget(supabase, "/dashboard") };', 'return { code: "signed-in", to: await postLoginTarget(supabase, "/dashboard"), error: String(email) };'), checkVerify);
});

// ---------- E-3 ----------
async function checkResend() {
  const a = fresh(ACT);
  process.env.AUTH_CAPTCHA_ENABLED = 'true';
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = '1x00000000000000000000AA';
  try {
    reset();
    let r = await a.resendCodeAction(null, fd({ email: EMAIL, kind: 'signup' }));
    assert(r.code === 'captcha-failed' && calls.resend.length + calls.reset.length === 0, 'E-3 the security check is required before Supabase');
    reset();
    r = await a.resendCodeAction(null, fd({ email: EMAIL, kind: 'signup', captchaToken: 'tok' }));
    const s = calls.resend[0] || {};
    assert(s.type === 'signup' && s.email === EMAIL && s.options?.captchaToken === 'tok' && calls.reset.length === 0, 'E-3 sign-up → resend type signup + token');
    assert(r.code === 'resent' && typeof r.sentAt === 'number', 'E-3 resent with a send time');
    noSecrets('E-3 answer', r);
    reset();
    r = await a.resendCodeAction(null, fd({ email: EMAIL, kind: 'recovery', captchaToken: 'tok' }));
    assert(calls.reset[0]?.email === EMAIL && calls.reset[0]?.opts?.captchaToken === 'tok' && calls.resend.length === 0, 'E-3 reset → resetPasswordForEmail + token');
    assert(r.code === 'resent', 'E-3 reset resent');
    const same = [];
    for (const err of [
      { status: 422, code: 'user_already_exists', message: 'User already registered' },
      { status: 404, code: 'user_not_found', message: 'User not found' },
      { status: 500, code: 'unexpected_failure', message: `smtp ${EMAIL}` },
      // AUTH-RESIL (D5): a 504 (a slow mail send can cause one) also stays success-shaped
      { status: 504, name: 'AuthRetryableFetchError', message: 'Gateway Timeout' },
    ]) {
      reset();
      sb.resend = { data: {}, error: err };
      sb.reset = { data: {}, error: err };
      const x = await a.resendCodeAction(null, fd({ email: EMAIL, kind: 'signup', captchaToken: 'tok' }));
      const y = await a.resendCodeAction(null, fd({ email: EMAIL, kind: 'recovery', captchaToken: 'tok' }));
      same.push(x.code, y.code);
      noSecrets('E-3 log', calls.logs.join('\n'));
    }
    assert(same.every((c) => c === 'resent'), `E-3 exists / not found / infrastructure answer like a success: ${same}`);
    // AUTH-RESIL (D5): Supabase not reached → one "couldn't send" answer for both kinds, the count never starts again
    const SEND_FAILED = "We couldn't send the email right now. Try again in a few minutes.";
    for (const err of [
      { status: 0, name: 'AuthRetryableFetchError', message: 'fetch failed' },
      { status: 502, name: 'AuthRetryableFetchError', message: 'Bad Gateway' },
      { status: 503, name: 'AuthRetryableFetchError', message: 'Service Unavailable' },
      { name: 'AuthRetryableFetchError', message: 'request timed out' },
      { name: 'TypeError', message: `fetch failed ${EMAIL}`, cause: { message: 'getaddrinfo ENOTFOUND' } },
    ]) {
      reset();
      sb.resend = { data: {}, error: err };
      sb.reset = { data: {}, error: err };
      const x = await a.resendCodeAction(null, fd({ email: EMAIL, kind: 'signup', captchaToken: 'tok' }));
      const y = await a.resendCodeAction(null, fd({ email: 'nobody@example.test', kind: 'recovery', captchaToken: 'tok' }));
      assert(x.code === 'send-failed' && y.code === 'send-failed' && x.error === SEND_FAILED && JSON.stringify(x) === JSON.stringify(y), `E-3 not reached (${err.status ?? err.name}): send-failed, the same for every address and kind (${JSON.stringify([x, y])})`);
      assert(calls.counted.length === 0 && x.sentAt === undefined, 'E-3 not reached: no new code, so the count does not start again');
      noSecrets('E-3 log (not reached)', calls.logs.join('\n'));
    }
    reset();
    sb.resend = { data: {}, error: { status: 429, code: 'over_email_send_rate_limit', message: 'email rate limit exceeded' } };
    r = await a.resendCodeAction(null, fd({ email: EMAIL, kind: 'signup', captchaToken: 'tok' }));
    assert(r.code === 'rate-limited' && r.error === 'Too many attempts. Please wait a few minutes and try again.', 'E-3 too many');
    reset();
    sb.reset = { data: {}, error: { status: 400, code: 'captcha_failed', message: 'captcha protection: request disallowed' } };
    r = await a.resendCodeAction(null, fd({ email: EMAIL, kind: 'recovery', captchaToken: 'tok' }));
    assert(r.code === 'captcha-failed', 'E-3 a refused check is told apart');
  } finally {
    delete process.env.AUTH_CAPTCHA_ENABLED;
    delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  }
}
test('E-3 resend: captcha first, signup resend / reset again, the same answer for every address', async () => {
  await quiet(checkResend);
  await firesWith('E-3 no captcha check', ACT, mut('if (!captcha.ok) return fail("captcha-failed");', ''), checkResend);
  await firesWith('E-3 "account exists" told apart', ACT, mut('if (error && !isAccountExistenceError(error)) {', 'if (error) {\n    if (isAccountExistenceError(error)) return fail("generic");'), checkResend);
  await firesWith('E-3 infrastructure error told apart', ACT, mut('    logOtpError("resend-code", error);\n', '    logOtpError("resend-code", error);\n    return fail("generic");\n'), checkResend);
  await firesWith('E-3 token not passed', ACT, mut('const captchaOpt = captcha.token ? { captchaToken: captcha.token } : {};', 'const captchaOpt = {};'), checkResend);
  await firesWith('E-3 reset via resend', ACT, mut('kind === "signup"\n      ? await', 'kind !== "never"\n      ? await'), checkResend);
  // AUTH-RESIL (D5)
  await firesWith('E-3 not reached answered like a success', ACT, mut('  if (error && isSendOutage(error)) {', '  if (error && isSendOutage(error) && Date.now() < 0) {'), checkResend);
  await firesWith('E-3 a 500 told apart as send-failed', ACT, mut('  if (error && isSendOutage(error)) {', '  if (error && (isSendOutage(error) || (error as { status?: number }).status === 500)) {'), checkResend);
  await firesWith('E-3 a 504 told apart as send-failed', ACT, mut('  if (error && isSendOutage(error)) {', '  if (error && (isSendOutage(error) || (error as { status?: number }).status === 504)) {'), checkResend);
  await firesWith('E-3 count starts after a failed send', ACT, mut('    logOtpError("resend-code-unreachable", error);\n    return', '    logOtpError("resend-code-unreachable", error);\n    await resetAfterSend(kind, email as string);\n    return'), checkResend);
});

// ---------- E-4 ----------
const SCREEN = 'components/auth/code-screen.tsx';
function render(props) {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { CodeScreen } = fresh(SCREEN);
  return renderToStaticMarkup(React.createElement(CodeScreen, { kind: 'signup', email: EMAIL, onChangeEmail() {}, now: () => 1_000_000, ...props }));
}
const resendLocked = (html) => /\sdisabled=""/.test((html.match(/<button[^>]*data-otp-resend-button=""[^>]*>/) || [''])[0]);
function checkScreen() {
  const html = render({});
  const boxes = html.match(/<input[^>]*data-otp-box="\d"[^>]*>/g) || [];
  assert(boxes.length === 6, `E-4 six boxes (${boxes.length})`);
  assert(boxes.every((b) => /inputMode="numeric"|inputmode="numeric"/.test(b) && /pattern="\[0-9\]\*"/.test(b)), 'E-4 numeric keyboard on every box');
  assert(/autoComplete="one-time-code"|autocomplete="one-time-code"/.test(boxes[0]) && boxes.slice(1).every((b) => !/one-time-code/.test(b)), 'E-4 one-time-code autofill on the first box only');
  assert(boxes.every((b) => /aria-label="Digit \d of 6"/.test(b)), 'E-4 every box is labelled');
  const text = html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'");
  assert(text.includes('Enter the code') && text.includes('We sent a 6-digit code to st•••••@example.com.') && text.includes('The code works for 10 minutes.'), 'E-4 title, masked e-mail, 10 minutes');
  assert(!text.includes(EMAIL), 'E-4 the full address is not shown');
  assert(resendLocked(html) && text.includes('Send a new code in 1:00'), 'E-4 resend waits 60 s');
  assert(text.includes('Wrong e-mail? Change it') && text.includes("Can't find it? Check your spam or promotions folder."), 'E-4 change it + spam tip');
  assert(/href="https:\/\/mail\.google\.com\/[^"?]*"/.test(html) && /href="https:\/\/outlook\.live\.com\/[^"?]*"/.test(html), 'E-4 Gmail / Outlook links without a query');
  assert(/Already have an account\?.*href="\/auth\/login".*Sign in.*href="\/auth\/forgot-password".*Forgot password/s.test(html), 'E-4 Sign in · Forgot password always there');
  assert(!/aria-invalid="/.test(html), 'E-4 no error at rest');

  const wrong = render({ preview: { digits: TOKEN, error: 'wrong', secondsLeft: 17 } });
  const wb = wrong.match(/<input[^>]*data-otp-box="\d"[^>]*>/g) || [];
  assert(wb.length === 6 && wb.every((b) => /aria-invalid="true"/.test(b) && / border-cl-red /.test(b) && /aria-invalid:focus:border-cl-red/.test(b)), 'E-4 wrong: every box red, also while focused');
  assert(wrong.includes("That code isn&#x27;t right. Check the e-mail and try again.") && /role="alert"/.test(wrong), 'E-4 wrong: the text as an alert');
  const expired = render({ preview: { digits: TOKEN, error: 'expired', secondsLeft: 30 } });
  assert(expired.includes('This code has expired.') && !resendLocked(expired) && />Send a new code</.test(expired), 'E-4 expired: Send a new code at once');
  const hidden = html.match(/<input type="hidden"[^>]*>/g) || [];
  assert(hidden.some((h) => /name="kind" value="signup"/.test(h)) && hidden.some((h) => /name="token"/.test(h)), 'E-4 the form posts kind + token (no URL)');

  const src = mutations.has(SCREEN) ? mutations.get(SCREEN)(read(SCREEN)) : read(SCREEN);
  assert(/onPaste=\{\(e\) => onPaste\(i, e\)\}/.test(src) && /clipboardData\.getData\("text"\)/.test(src), 'E-4 paste handled');
  assert(/if \(digits\.length !== OTP_LENGTH \|\| submitted\.current === digits\) return;\n\s+submitted\.current = digits;\n\s+formRef\.current\?\.requestSubmit\(\);\n\s+\}, \[digits\]\);/.test(src), 'E-4 six digits check at once, after render, once per value');
  assert(/applyTyping\(live\.current,/.test(src) && /applyBackspace\(live\.current,/.test(src), 'E-4 keystrokes read the live code (no stale state on fast typing / autofill)');
  assert(/const submitted = useRef\(preview\?\.digits \?\? ""\);/.test(src), 'E-4 a fixture never submits');
  assert(/!edited && verifyState\?\.error/.test(src) && /setEdited\(true\);\n\s+put\(next\);/.test(src) && /setEdited\(false\);/.test(src), 'E-4 the error clears when the code changes, returns with the next answer');
  assert(/i > live\.current\.length \? boxes\.current\[live\.current\.length\]\?\.focus\(\)/.test(src), 'E-4 a click past the first empty box lands on it');
}
test('E-4 the screen: six numeric boxes, autofill, paste, masked e-mail, resend timer, links, style-B errors', async () => {
  checkScreen();
  await firesWith('E-4 no numeric keyboard', SCREEN, mut('inputMode="numeric"', 'inputMode="text"'), checkScreen);
  await firesWith('E-4 no autofill', SCREEN, mut('autoComplete={i === 0 ? "one-time-code" : "off"}', 'autoComplete="off"'), checkScreen);
  await firesWith('E-4 full e-mail shown', SCREEN, mut('OTP_TEXT.sent(maskEmail(email))', 'OTP_TEXT.sent(email)'), checkScreen);
  await firesWith('E-4 resend never waits', SCREEN, mut('disabled={(secondsLeft > 0 && !expired) || resending}', 'disabled={resending}'), checkScreen);
  await firesWith('E-4 expired keeps resend locked', SCREEN, mut('disabled={(secondsLeft > 0 && !expired) || resending}', 'disabled={secondsLeft > 0 || resending}'), checkScreen);
  await firesWith('E-4 no Sign in / Forgot password', SCREEN, mut('<Link href="/auth/forgot-password"', '<Link href="/auth/login"'), checkScreen);
  await firesWith('E-4 error not red', SCREEN, mut('${message ? FIELD_ERROR_CLASS : BOX_OK}', '${BOX_OK}'), checkScreen);
  await firesWith('E-4 blue while focused', SCREEN, mut(' aria-invalid:focus:border-cl-red aria-invalid:focus:ring-cl-red-tint"', '"'), checkScreen);
  await firesWith('E-4 error stays while typing', SCREEN, mut('!edited && verifyState?.error', 'verifyState?.error'), checkScreen);
  await firesWith('E-4 stale state on fast typing', SCREEN, mut('applyTyping(live.current, index, raw)', 'applyTyping(digits, index, raw)'), checkScreen);
  await firesWith('E-4 no paste', SCREEN, mut('onPaste={(e) => onPaste(i, e)}', ''), checkScreen);
});

// ---------- E-5 ----------
const FORMS = { signup: 'app/(auth)/auth/signup/signup-form.tsx', recovery: 'app/(auth)/auth/forgot-password/forgot-password-form.tsx' };
const LAZY = 'components/auth/code-screen-lazy.ts';
function checkForms(srcs = {}) {
  for (const [kind, file] of Object.entries(FORMS)) {
    const src = srcs[file] ?? read(file);
    assert(!/from "@\/components\/auth\/code-screen"/.test(src.replace(/import type [^;]+;/g, '')), `E-5 ${kind}: no static import of the code screen`);
    assert(/const codeWanted = state\?\.code === "check-email" && state !== dismissed;/.test(src), `E-5 ${kind}: the success answer opens the code screen`);
    assert(new RegExp(`<Suspense>\\s*<LazyCodeScreen kind="${kind}" email=\\{sentTo\\.current\\}`).test(src), `E-5 ${kind}: kind ${kind} with the remembered address, lazily`);
    assert(/onChangeEmail=\{\(\) => setDismissed\(state\)\}/.test(src) && /defaultValue=\{sentTo\.current\}/.test(src), `E-5 ${kind}: Change it goes back with the address filled in`);
    assert(/onSubmitCapture=\{\(\) => \(sentTo\.current = emailRef\.current!\.value\)\}/.test(src), `E-5 ${kind}: the raw address (what the action sends) is taken on submit`);
    assert(/onFocusCapture=\{loadCodeScreen\}/.test(src) && /onFocus=\{gate\.start\}/.test(src), `E-5 ${kind}: preloaded on the first touch (the security check still starts there)`);
    assert(!/router\.(push|replace)|location\.(href|assign)|searchParams\.set\(/.test(src), `E-5 ${kind}: no navigation with the address`);
  }
  const lazy = srcs[LAZY] ?? read(LAZY);
  assert(/export const loadCodeScreen = \(\) => import\("@\/components\/auth\/code-screen"\);/.test(lazy) && /lazy\(loadCodeScreen\)/.test(lazy) && !/^import (?!type)[^;]*code-screen"/m.test(lazy) && !/from "next\/dynamic"/.test(lazy), 'E-5 React lazy over one import(), no static import, no next/dynamic');
}
test('E-5 the forms: code screen on success, address in memory, lazy chunk preloaded on first touch', async () => {
  checkForms();
  const neg = (label, file, a, b) => fires(label, () => checkForms({ [file]: mut(a, b)(read(file)) }));
  await neg('E-5 static import', FORMS.signup, 'import { LazyCodeScreen, loadCodeScreen } from "@/components/auth/code-screen-lazy";', 'import { LazyCodeScreen, loadCodeScreen } from "@/components/auth/code-screen-lazy";\nimport { CodeScreen } from "@/components/auth/code-screen";');
  await neg('E-5 reset form keeps the link text', FORMS.recovery, 'const codeWanted = state?.code === "check-email" && state !== dismissed;', 'const codeWanted = false;');
  await neg('E-5 reset uses the sign-up kind', FORMS.recovery, '<LazyCodeScreen kind="recovery"', '<LazyCodeScreen kind="signup"');
  await neg('E-5 no preload', FORMS.signup, ' onFocusCapture={loadCodeScreen}', '');
  await neg('E-5 address in the URL', FORMS.recovery, 'onSubmitCapture={() => (sentTo.current = emailRef.current!.value)}', 'onSubmitCapture={() => (window.location.href = `?email=${emailRef.current!.value}`)}');
  await neg('E-5 next/dynamic', LAZY, 'import { lazy } from "react";', 'import { lazy } from "react";\nimport dynamic from "next/dynamic";');
  await neg('E-5 lazy module imports the screen', LAZY, 'import { lazy } from "react";', 'import { lazy } from "react";\nimport { CodeScreen } from "@/components/auth/code-screen";');
});

// ---------- E-6 ----------
function checkNoUrls(srcs = {}) {
  const act = srcs[ACT] ?? read(ACT);
  // AUTH-FRAME-1 (owner OK 26 Dec 2026): the ONE redirect is the fixed reset landing (a literal path, no query)
  const redirects = act.match(/redirect\([^)]*\)/g) || [];
  assert(redirects.every((x) => x === 'redirect("/auth/update-password")') && redirects.length <= 1, `E-6 the actions redirect only to the fixed reset landing (no address or code in a URL): ${redirects.join(', ')}`);
  assert(!/searchParams\.set\("(email|token|code)"/.test(act), 'E-6 no address or code in a link');
  const logs = act.match(/console\.\w+\([^;]*;/g) || [];
  const fixed = (l) => /^console\.error\("\[auth\] otp-counter key missing", \{ where: "(verify|resend)" \}\);$/.test(l); // OTP-ATTEMPT-LIMIT: fixed text only
  const free = logs.filter((l) => !fixed(l));
  assert(free.length === 1 && /code: e\.code \?\? null, status: e\.status \?\? null, name: e\.name \?\? null/.test(free[0]) && logs.length === 3, 'E-6 one log line: code / status / name only (+ the two fixed "key missing" lines)');
  const otp = srcs[OTP] ?? read(OTP);
  assert(!/\?.*(email|token)=/.test(otp.match(/MAIL_LINKS = [^;]+;/)[0]), 'E-6 the inbox links carry no query');
}
test('E-6 no code or e-mail in URLs or logs', async () => {
  checkNoUrls();
  await fires('E-6 redirect with the address', () => checkNoUrls({ [ACT]: mut('return { code: "resent", sentAt: Date.now() };', 'redirect(`/auth/signup?email=${email}`);') (read(ACT)) }));
  await fires('E-6 the reset landing carries the address', () => checkNoUrls({ [ACT]: mut('redirect("/auth/update-password");', 'redirect(`/auth/update-password?email=${email}`);')(read(ACT)) }));
  await fires('E-6 second log line', () => checkNoUrls({ [ACT]: mut('const kindOf =', 'console.log("otp", 1);\nconst kindOf =')(read(ACT)) }));
  await fires('E-6 Gmail search for the address', () => checkNoUrls({ [OTP]: mut('https://mail.google.com/mail/u/0/#inbox', 'https://mail.google.com/mail/u/0/?email=x#inbox')(read(OTP)) }));
});

// ---------- E-7 ----------
const CODE_TPL = ['confirm-signup-code', 'reset-password-code'];
function checkCodeTemplates(srcs = {}) {
  const AL = require(path.join(ROOT, 'scripts/lib/email-allowlist.cjs'));
  const paste = srcs.paste ?? read('docs/email-assets/SUPABASE_TEMPLATES.md');
  for (const n of CODE_TPL) {
    const h = srcs[n] ?? read(`docs/auth/email-templates/${n}.html`);
    assert(h.includes('<title>{{ .Token }} is your Courage Library code</title>'), `E-7 ${n}: subject`);
    assert(paste.includes('**Subject:** `{{ .Token }} is your Courage Library code`'), 'E-7 paste file: subject');
    assert(/<div style="display:none;[^"]*">Your code is \{\{ \.Token \}\}\. It works for 10 minutes\.<\/div>/.test(h), `E-7 ${n}: the code in the preview line`);
    assert(/data-otp-code="">\{\{ \.Token \}\}<\/td>/.test(h) && /font-size:32px/.test(h), `E-7 ${n}: the code box`);
    assert(/The code works for 10 minutes\./.test(h), `E-7 ${n}: 10 minutes`);
    assert(!/TokenHash|\/auth\/confirm|ConfirmationURL/.test(h), `E-7 ${n}: a link that would use the code up`);
    const al = AL.checkTemplate(h, null, { confirmLinks: 0 });
    assert(al.length === 0, `E-7 ${n}: ${al.join('; ')}`);
    assert(paste.includes(h.replace(/<!--[\s\S]*?-->\n/, '')), `E-7 ${n}: SUPABASE_TEMPLATES.md out of sync (re-run scripts/email/build-auth-templates.cjs)`);
  }
  assert(/reset-password-code[\s\S]*choose a new password/.test(CODE_TPL.map((n) => n + (srcs[n] ?? read(`docs/auth/email-templates/${n}.html`))).join('')), 'E-7 reset wording');
}
test('E-7 the code e-mails: code in subject, preview and box, 10 minutes, no link, allow-list, paste file in sync', async () => {
  checkCodeTemplates();
  const base = read('docs/auth/email-templates/confirm-signup-code.html');
  await fires('E-7 a confirm link', () => checkCodeTemplates({ 'confirm-signup-code': base.replace('</body>', '<a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next=/dashboard">Verify</a></body>') }));
  await fires('E-7 no code in the box', () => checkCodeTemplates({ 'confirm-signup-code': base.replace('data-otp-code="">{{ .Token }}', 'data-otp-code="">Check the app') }));
  await fires('E-7 another link', () => checkCodeTemplates({ 'confirm-signup-code': base.replace('href="https://cnts.couragelibrary.in/"', 'href="https://example.com/"') }));
  await fires('E-7 paste out of sync', () => checkCodeTemplates({ paste: read('docs/email-assets/SUPABASE_TEMPLATES.md').replace('Enter this code on the sign-up page', 'Enter the code') }));
  await fires('E-7 one-hour text', () => checkCodeTemplates({ 'confirm-signup-code': base.replace('The code works for 10 minutes.', 'The code works for 1 hour.') }));
});

(async () => {
  let failed = 0;
  for (const [name, fn] of tests) {
    reset();
    try {
      await fn();
      console.log(`  PASS  ${name}`);
    } catch (e) {
      failed++;
      console.log(`  FAIL  ${name}: ${String(e.message || e).slice(0, 300)}`);
    }
  }
  console.log(`EMAIL-OTP: ${tests.length - failed}/${tests.length} passed · negative controls caught ${controls}`);
  process.exit(failed ? 1 : 0);
})();
