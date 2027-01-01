#!/usr/bin/env node
'use strict';
/**
 * AUTH-RESIL (owner 31 Dec 2026, RESILIENCE-AUDIT R23 + R24, decisions D5 + D6) — offline gate.
 * The REAL app/(site)/auth/actions.ts (password reset request + sign-up), app/(site)/auth/otp-actions.ts (code check + resend)
 * and lib/auth/otp-attempts.ts, with Supabase, next/headers and the Workers rate-limit bindings mocked.
 *   A-1 isSendOutage: true only when Supabase was not reached (network / timeout / status 0 / 502 / 503); false for a
 *       500 (the mail-server failure Supabase gives only for an address with an account), a 504 and every other answer
 *   A-2 reset request: not reached → "We couldn't send the email right now. Try again in a few minutes.", byte-identical
 *       for a known and an unknown address, and the code's try count does not start again; a 500 / 504 / "not found" /
 *       success all give the same "check your e-mail" answer (no account enumeration)
 *   A-3 code resend: the same split for sign-up and reset codes
 *   A-4 D6 limits on one shared address (hostel / college NAT, mobile CGNAT): 25 students resending once and checking
 *       twice in one minute all get through (the old 5 / 20 per IP refused most of them); one address is held to 3
 *       resends and 10 checks a minute while the next student on the same IP still gets through
 *   A-5 no refund: a code check that fails because Supabase was not reached still used its try (claim only)
 *   A-6 the text: the owner's words exactly, a form-level line on the forms, shown as sent on the code screen
 *   A-7 nothing raw: no address, IP or key in a limiter key, a counter key or a log line
 *   A-8 sign-up (AUTH-SIGNUP-ENUM, owner D1–D3, 1 Jan 2027): not reached → the same "couldn't send" for a new and an
 *       existing address, no count reset; a mail outage (500) / 504 / e-mail send limit for a NEW address gives exactly
 *       the answer an existing address gets (Supabase sends it nothing), and the count starts for both; only the per-IP
 *       request limit and the checks made before the address (weak password, captcha, sign-up closed) still say so
 * Every check has negative controls (a broken copy must fail it). Fake values only; nothing connects.
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const LIB = 'lib/auth/otp-attempts.ts';
const ACT = 'app/(site)/auth/otp-actions.ts';
const FORMS = 'app/(site)/auth/actions.ts';
const MSG = 'lib/auth/messages.ts';
const ERRS = 'components/auth/auth-errors.ts';
const SCREEN = 'components/auth/code-screen.tsx';
const WR = 'wrangler.jsonc';
const SEND_FAILED = "We couldn't send the email right now. Try again in a few minutes.";

const assert = (c, m) => {
  if (!c) throw new Error(m);
};

// ---------- harness ----------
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

const SECRET = 'fake-otp-counter-key-0123456789abcdef0123456789'; // fake: never a real key
const KNOWN = 'known.student@example.com';
const UNKNOWN = 'nobody.here@example.com';
const IP = '203.0.113.77'; // TEST-NET-3
const st = {};
const resetState = () => {
  st.calls = { verify: [], resend: [], reset: [], signup: [], rpc: [], limit: [], logs: [] };
  st.sbVerify = { data: null, error: { code: 'otp_expired', status: 403, message: 'Token has expired or is invalid' } };
  st.sbResend = () => ({ data: {}, error: null });
  st.sbReset = () => ({ data: {}, error: null });
  st.sbSignup = () => ({ data: { user: { id: 'n', identities: [{}] }, session: null }, error: null });
  st.ip = IP;
  st.env = {};
  st.limits = null; // null → every limiter allows; else { BINDING: limit } counted per key (one 60 s window)
  st.counts = new Map();
  process.env.OTP_COUNTER_HMAC_KEY = SECRET;
  delete process.env.AUTH_CAPTCHA_ENABLED;
  delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
};
const userClient = () => ({
  auth: {
    verifyOtp: async (a) => (st.calls.verify.push(a), st.sbVerify),
    resend: async (a) => (st.calls.resend.push(a), st.sbResend(a.email)),
    resetPasswordForEmail: async (email, opts) => (st.calls.reset.push({ email, opts }), st.sbReset(email)),
    signUp: async (a) => (st.calls.signup.push(a), st.sbSignup(a.email)),
  },
});
class RedirectSignal extends Error {}
const MOCKS = {
  'server-only': {},
  'next/cache': { revalidatePath: () => undefined, revalidateTag: () => undefined, unstable_cache: (fn) => fn },
  'next/headers': { headers: async () => ({ get: (n) => (n === 'cf-connecting-ip' ? st.ip : null) }), cookies: async () => ({ getAll: () => [], get: () => undefined, set: () => undefined }) },
  'next/navigation': {
    redirect: (u) => {
      throw new RedirectSignal(String(u));
    },
  },
  '@opennextjs/cloudflare': { getCloudflareContext: () => ({ env: st.env }) },
  '@/lib/supabase/server': {
    createServerSupabaseClient: async () => userClient(),
    createAdminServerSupabaseClient: () => ({
      rpc: async (name, args) => {
        st.calls.rpc.push({ name, ...args });
        if (name !== 'fn_otp_attempt' || !/^[0-9a-f]{64}$/.test(args.p_key)) return { data: null, error: { code: '22023' } };
        return { data: 'ok', error: null };
      },
    }),
  },
  '@/config/env': { getAppEnv: () => ({ siteUrl: 'http://localhost:3100' }) },
  '@/services/user-profile.service': { UserProfileService: { ensureProfile: async () => {} } },
  '@/lib/onboarding/server': { postLoginTarget: async (_s, fallback) => fallback },
  '@/lib/auth/signup-availability': { getSignupAvailability: async () => 'open' },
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
const binding = (name) => ({
  limit: async (o) => {
    st.calls.limit.push({ name, key: o.key });
    if (!st.limits) return { success: true };
    const k = `${name}|${o.key}`;
    const n = (st.counts.get(k) || 0) + 1;
    st.counts.set(k, n);
    return { success: n <= st.limits[name] };
  },
});
const BINDINGS = ['OTP_VERIFY_LIMITER', 'OTP_SEND_LIMITER', 'OTP_VERIFY_EMAIL_LIMITER', 'OTP_SEND_EMAIL_LIMITER'];
const asWorker = () => {
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Cloudflare-Workers' }, configurable: true, writable: true });
  st.env = Object.fromEntries(BINDINGS.map((b) => [b, binding(b)]));
};
const notWorker = () => {
  Object.defineProperty(globalThis, 'navigator', { value: undefined, configurable: true, writable: true });
  delete globalThis.navigator;
};
/** the limits Cloudflare enforces: wrangler.jsonc "ratelimits" (OTP-ATTEMPT-LIMIT L-11 keeps OTP_LIMITERS equal) */
const wranglerLimits = (src = read(WR)) => {
  const m = (src.match(/"ratelimits": \[([\s\S]*?)\]/) || [])[1] || '';
  return Object.fromEntries([...m.matchAll(/\{ "name": "(\w+)", "namespace_id": "\d+", "simple": \{ "limit": (\d+), "period": 60 \} \}/g)].map((x) => [x[1], +x[2]]));
};
const fd = (o) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) if (v !== undefined) f.set(k, v);
  return f;
};
const vForm = (email, over = {}) => fd({ email, token: '482913', kind: 'signup', sentAt: String(Date.now()), ...over });
const rForm = (email, over = {}) => fd({ email, kind: 'signup', ...over });
async function quiet(fn) {
  const orig = console.error;
  const origLog = console.log;
  console.error = (...a) => st.calls.logs.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
  console.log = console.error;
  try {
    return await fn();
  } finally {
    console.error = orig;
    console.log = origLog;
  }
}
const mut = (a, b) => (s) => {
  if (s.split(a).length !== 2) throw new Error(`SETUP: mutation anchor not found once: ${a.slice(0, 60)}`);
  return s.replace(a, b);
};
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
let controls = 0;
async function fires(label, file, mutation, check) {
  mutations.clear();
  if (file) mutations.set(file, mutation);
  let caught = null;
  try {
    resetState();
    notWorker();
    await quiet(check);
  } catch (e) {
    caught = String(e.message || e);
  } finally {
    mutations.clear();
    notWorker();
  }
  if (caught === null || caught.startsWith('SETUP')) throw new Error(`negative control NOT caught: ${label}${caught ? ` (${caught})` : ''}`);
  controls++;
}
const run = async (fn) => {
  resetState();
  notWorker();
  return quiet(fn);
};
const forgot = async (email) => {
  try {
    return await fresh(FORMS).forgotPasswordAction(null, fd({ email }));
  } catch (e) {
    if (e instanceof RedirectSignal) return { redirect: e.message };
    throw e;
  }
};
const signup = async (email, password = 'abcdefg1') => {
  try {
    return await fresh(FORMS).signupAction(null, fd({ fullName: 'A Student', email, password }));
  } catch (e) {
    if (e instanceof RedirectSignal) return { redirect: e.message };
    throw e;
  }
};
const resets = () => st.calls.rpc.filter((r) => r.p_action === 'reset').length;

// errors as supabase-js reports them
const NOT_REACHED = [
  { status: 0, name: 'AuthRetryableFetchError', message: 'fetch failed' },
  { status: 502, name: 'AuthRetryableFetchError', message: 'Bad Gateway' },
  { status: 503, name: 'AuthRetryableFetchError', message: 'Service Unavailable' },
  { name: 'AuthRetryableFetchError', message: 'request failed' },
  { name: 'AbortError', message: 'This operation was aborted' },
  { name: 'TimeoutError', message: 'The operation timed out' },
  { name: 'TypeError', message: 'fetch failed', cause: { message: 'getaddrinfo ENOTFOUND db.example.test' } },
  { name: 'Error', message: 'connect ECONNREFUSED 127.0.0.1:443' },
];
const READ_THE_ADDRESS = [
  { status: 500, code: 'unexpected_failure', name: 'AuthApiError', message: 'Error sending recovery email' },
  { status: 500, code: 'unexpected_failure', name: 'AuthApiError', message: 'smtp: dial tcp: i/o timeout' },
  { status: 504, name: 'AuthRetryableFetchError', message: 'Gateway Timeout' },
  { status: 404, code: 'user_not_found', name: 'AuthApiError', message: 'User not found' },
  { status: 422, code: 'user_already_exists', name: 'AuthApiError', message: 'User already registered' },
];

// ---------- A-1 the classifier ----------
async function checkClassifier() {
  const { isSendOutage } = fresh(LIB);
  for (const e of NOT_REACHED) assert(isSendOutage(e) === true, `A-1 not reached → outage: ${JSON.stringify(e)}`);
  for (const e of READ_THE_ADDRESS) assert(isSendOutage(e) === false, `A-1 Supabase read the address → never an outage: ${JSON.stringify(e)}`);
  for (const e of [null, undefined, '', 'fetch failed', 0, {}, { status: 400, message: 'network' }, { status: 429, code: 'over_email_send_rate_limit' }, { status: 403, message: 'timeout' }, { status: 501 }, { status: 505 }])
    assert(isSendOutage(e) === false, `A-1 not an outage: ${JSON.stringify(e)}`);
}
test('A-1 isSendOutage: only "Supabase was not reached"', async () => {
  await run(checkClassifier);
  await fires('A-1 a 500 counted as an outage', LIB, mut('e.status === 0 || e.status === 502 || e.status === 503', 'e.status === 0 || e.status >= 500'), checkClassifier);
  await fires('A-1 a 504 counted as an outage', LIB, mut('e.status === 0 || e.status === 502 || e.status === 503', 'e.status === 0 || e.status === 502 || e.status === 503 || e.status === 504'), checkClassifier);
  await fires('A-1 a 503 missed', LIB, mut('e.status === 0 || e.status === 502 || e.status === 503', 'e.status === 0 || e.status === 502'), checkClassifier);
  await fires('A-1 network text ignored', LIB, mut('  if (typeof e.message === "string" && SEND_NETWORK.test(e.message)) return true;\n', ''), checkClassifier);
  await fires('A-1 message read even with a status', LIB, mut('  if (typeof e.status === "number") return e.status === 0 || e.status === 502 || e.status === 503;\n', '  if (typeof e.status === "number" && (e.status === 0 || e.status === 502 || e.status === 503)) return true;\n'), checkClassifier);
});

// ---------- A-2 the reset request ----------
async function checkForgot() {
  for (const err of NOT_REACHED) {
    st.calls.rpc = [];
    st.sbReset = () => ({ data: null, error: err });
    const a = await forgot(KNOWN);
    const b = await forgot(UNKNOWN);
    assert(a.code === 'send-failed' && a.error === SEND_FAILED && !a.success, `A-2 not reached → send-failed with the owner's words (${JSON.stringify(a)})`);
    assert(JSON.stringify(a) === JSON.stringify(b), `A-2 not reached: byte-identical for a known and an unknown address (${JSON.stringify([a, b])})`);
    assert(resets() === 0, 'A-2 not reached: no code went out, so the try count does not start again');
  }
  const answers = [];
  // a known address whose mail fails (500 / 504) vs an unknown one that Supabase answers 200 without sending
  for (const err of READ_THE_ADDRESS) {
    st.calls.rpc = [];
    st.sbReset = (email) => ({ data: email === KNOWN ? null : {}, error: email === KNOWN ? err : null });
    const a = await forgot(KNOWN);
    const b = await forgot(UNKNOWN);
    answers.push(JSON.stringify(a), JSON.stringify(b));
    assert(resets() === 2, 'A-2 a "check your e-mail" answer starts the count for both addresses (as before)');
  }
  st.sbReset = () => ({ data: {}, error: null });
  answers.push(JSON.stringify(await forgot(KNOWN)));
  assert(new Set(answers).size === 1 && answers[0].includes('"code":"check-email"'), `A-2 500 / 504 / not found / exists / success: one identical answer (${[...new Set(answers)].join(' | ')})`);
  st.sbReset = () => ({ data: null, error: { status: 429, code: 'over_email_send_rate_limit', message: 'email rate limit exceeded' } });
  assert((await forgot(KNOWN)).code === 'rate-limited', 'A-2 too many still told apart (decided before the address)');
}
test('A-2 reset request: "couldn\'t send" only when not reached, the same for every address', async () => {
  await run(checkForgot);
  await fires('A-2 outage answered like a success', FORMS, mut('  if (error && isSendOutage(error)) {', '  if (error && isSendOutage(error) && Date.now() < 0) {'), checkForgot);
  await fires('A-2 a 500 says couldn\'t send', FORMS, mut('  if (error && isSendOutage(error)) {', '  if (error && (isSendOutage(error) || (error as { status?: number }).status === 500)) {'), checkForgot);
  await fires('A-2 the answer depends on the address', FORMS, mut('    logAuthError("password-reset-unreachable", error);\n    return fail("send-failed");', '    logAuthError("password-reset-unreachable", error);\n    return fail((email as string).startsWith("known") ? "send-failed" : "generic");'), checkForgot);
  await fires('A-2 the count starts after a failed send', FORMS, mut('    logAuthError("password-reset-unreachable", error);\n    return fail("send-failed");', '    logAuthError("password-reset-unreachable", error);\n    await resetAfterSend("recovery", email as string);\n    return fail("send-failed");'), checkForgot);
});

// ---------- A-3 the code resend ----------
async function checkResend() {
  const a = fresh(ACT);
  for (const err of NOT_REACHED) {
    st.calls.rpc = [];
    st.sbResend = () => ({ data: null, error: err });
    st.sbReset = () => ({ data: null, error: err });
    const x = await a.resendCodeAction(null, rForm(KNOWN));
    const y = await a.resendCodeAction(null, rForm(UNKNOWN, { kind: 'recovery' }));
    assert(x.code === 'send-failed' && x.error === SEND_FAILED && x.sentAt === undefined, `A-3 not reached → send-failed (${JSON.stringify(x)})`);
    assert(JSON.stringify(x) === JSON.stringify(y), 'A-3 not reached: identical for every address and both kinds');
    assert(resets() === 0, 'A-3 not reached: the count does not start again');
  }
  for (const err of READ_THE_ADDRESS) {
    st.calls.rpc = [];
    st.sbResend = (email) => ({ data: null, error: email === KNOWN ? err : null });
    st.sbReset = (email) => ({ data: null, error: email === KNOWN ? err : null });
    for (const kind of ['signup', 'recovery']) {
      const x = await a.resendCodeAction(null, rForm(KNOWN, { kind }));
      const y = await a.resendCodeAction(null, rForm(UNKNOWN, { kind }));
      assert(x.code === 'resent' && y.code === 'resent' && !x.error && !y.error, `A-3 ${err.status} ${kind}: resent for both addresses (${JSON.stringify([x, y])})`);
    }
    assert(resets() === 4, 'A-3 a "resent" answer starts the count (as before)');
  }
}
test('A-3 code resend: the same split for sign-up and reset codes', async () => {
  await run(checkResend);
  await fires('A-3 outage answered like a success', ACT, mut('  if (error && isSendOutage(error)) {', '  if (error && isSendOutage(error) && Date.now() < 0) {'), checkResend);
  await fires('A-3 a 504 says couldn\'t send', ACT, mut('  if (error && isSendOutage(error)) {', '  if (error && (isSendOutage(error) || (error as { status?: number }).status === 504)) {'), checkResend);
  await fires('A-3 count starts after a failed send', ACT, mut('    logOtpError("resend-code-unreachable", error);\n    return', '    logOtpError("resend-code-unreachable", error);\n    await resetAfterSend(kind, email as string);\n    return'), checkResend);
  await fires('A-3 generic instead of the owner text', ACT, mut('return { error: AUTH_ERRORS["send-failed"], code: "send-failed" };', 'return fail("generic");'), checkResend);
});

// ---------- A-4 D6 limits on one shared IP ----------
async function classroom(limits, students = 25) {
  st.limits = limits;
  st.counts = new Map();
  st.calls.verify = [];
  st.calls.resend = [];
  const a = fresh(ACT);
  const refused = [];
  for (let i = 0; i < students; i++) {
    const email = `student${i}@college.example.test`;
    const r = await a.resendCodeAction(null, rForm(email));
    const v1 = await a.verifyCodeAction(null, vForm(email));
    const v2 = await a.verifyCodeAction(null, vForm(email));
    if (r.code !== 'resent' || v1.code !== 'wrong' || v2.code !== 'wrong') refused.push(i);
  }
  return refused;
}
async function checkLimits(srcs = {}) {
  const L = wranglerLimits(srcs[WR]);
  assert(L.OTP_SEND_EMAIL_LIMITER === 3 && L.OTP_VERIFY_EMAIL_LIMITER === 10 && L.OTP_SEND_LIMITER === 30 && L.OTP_VERIFY_LIMITER === 100, `A-4 the owner's limits in wrangler.jsonc (${JSON.stringify(L)})`);
  asWorker();
  const refused = await classroom(L);
  assert(refused.length === 0, `A-4 25 students on one IP, one resend + two checks each in a minute: nobody refused (refused: ${refused.length})`);
  const old = await classroom({ ...L, OTP_SEND_LIMITER: 5, OTP_VERIFY_LIMITER: 20 });
  assert(old.length >= 15, `A-4 the old per-IP-only limits (5 / 20) refused most of that class (${old.length})`);
  // one address: 3 resends, then refused; 10 checks, then refused — the next student on the same IP still gets through
  st.limits = L;
  st.counts = new Map();
  const a = fresh(ACT);
  const sends = [];
  for (let i = 0; i < 4; i++) sends.push((await a.resendCodeAction(null, rForm(KNOWN, { kind: i % 2 ? 'recovery' : 'signup' }))).code);
  assert(sends.join() === 'resent,resent,resent,rate-limited', `A-4 one address: 3 resends a minute (both kinds count together), then "too many attempts" (${sends})`);
  const checks = [];
  for (let i = 0; i < 11; i++) checks.push((await a.verifyCodeAction(null, vForm(KNOWN, { kind: i % 2 ? 'recovery' : 'signup' }))).code);
  assert(checks.slice(0, 10).every((c) => c === 'wrong') && checks[10] === 'too-many-tries', `A-4 one address: 10 checks a minute, then "too many tries" (${checks})`);
  assert((await a.resendCodeAction(null, rForm('next.student@college.example.test'))).code === 'resent', 'A-4 the next student on the same IP still gets a code');
  assert((await a.verifyCodeAction(null, vForm('next.student@college.example.test'))).code === 'wrong', 'A-4 … and may check it');
  // the IP cap still holds: 31 different addresses from one IP → the 31st resend is refused
  st.counts = new Map();
  let last = null;
  for (let i = 0; i < 31; i++) last = (await a.resendCodeAction(null, rForm(`bulk${i}@example.test`))).code;
  assert(last === 'rate-limited', 'A-4 the looser per-IP cap still holds (31st resend from one IP refused)');
}
test('A-4 D6: strict per e-mail, looser per IP — a shared IP no longer locks out a class', async () => {
  await run(checkLimits);
  await fires('A-4 IP send limit back to 5', null, null, () => checkLimits({ [WR]: mut('"namespace_id": "1862", "simple": { "limit": 30, "period": 60 }', '"namespace_id": "1862", "simple": { "limit": 5, "period": 60 }')(read(WR)) }));
  await fires('A-4 e-mail send limit 30', null, null, () => checkLimits({ [WR]: mut('"namespace_id": "1864", "simple": { "limit": 3, "period": 60 }', '"namespace_id": "1864", "simple": { "limit": 30, "period": 60 }')(read(WR)) }));
  await fires('A-4 e-mail resend cap removed', ACT, mut('  if (!(await emailAllowed("sendEmail", secret, email as string))) return fail("rate-limited");\n', ''), () => checkLimits());
  await fires('A-4 e-mail check cap removed', ACT, mut('  if (!(await emailAllowed("verifyEmail", secret, email as string))) return fail("too-many-tries");\n', ''), () => checkLimits());
  await fires('A-4 IP send cap removed', ACT, mut('  if (!(await ipAllowed("send", secret))) return fail("rate-limited");\n', ''), () => checkLimits());
  await fires('A-4 e-mail key per kind', ACT, mut('emailAllowed("sendEmail", secret, email as string)', 'emailAllowed("sendEmail", secret, `${kind}:${email}`)'), () => checkLimits());
});

// ---------- A-5 no refund ----------
async function checkNoRefund() {
  const a = fresh(ACT);
  for (const err of [NOT_REACHED[0], NOT_REACHED[1], { status: 500, code: 'unexpected_failure', message: 'boom' }]) {
    st.calls.rpc = [];
    st.sbVerify = { data: { session: null, user: null }, error: err };
    const r = await a.verifyCodeAction(null, vForm(KNOWN));
    assert(r.code === 'generic', `A-5 a check Supabase could not answer: generic (${r.code})`);
    assert(st.calls.rpc.length === 1 && st.calls.rpc[0].p_action === 'claim', `A-5 the try was claimed and not given back (${st.calls.rpc.map((x) => x.p_action)})`);
  }
}
test('A-5 no refund of a used code try (owner D5)', async () => {
  await run(checkNoRefund);
  await fires('A-5 refund on a failed check', ACT, mut('    if (code === "generic") logOtpError("verify-code", error);\n', '    if (code === "generic") logOtpError("verify-code", error);\n    if (code === "generic") await codeAttempt("reset", key);\n'), checkNoRefund);
});

// ---------- A-6 the text ----------
function checkText(srcs = {}) {
  const msg = srcs[MSG] ?? read(MSG);
  assert(msg.includes(`  "send-failed": "${SEND_FAILED}",\n`), 'A-6 AUTH_ERRORS["send-failed"] is the owner\'s text, word for word');
  assert((msg.match(/couldn't send/gi) || []).length === 1, 'A-6 one "couldn\'t send" text only');
  const { errorSlot } = fresh(ERRS);
  assert(errorSlot('send-failed') === 'form', 'A-6 a form-level line on the forms (never under the e-mail field)');
  const screen = srcs[SCREEN] ?? read(SCREEN);
  assert(/const resendError = resendState\?\.error && resendState\.code !== "resent" \? resendState\.error : null;/.test(screen), 'A-6 the code screen shows the resend answer\'s text as sent');
  const act = srcs[ACT] ?? read(ACT);
  assert(/code\?: OtpErrorCode \| "send-failed" \| "signed-in" \| "resent";/.test(act), 'A-6 OtpState carries "send-failed"');
}
test('A-6 the owner\'s text, on the forms and the code screen', async () => {
  checkText();
  await fires('A-6 text changed', null, null, async () => checkText({ [MSG]: mut(SEND_FAILED, "We couldn't send the email. Please try again.")(read(MSG)) }));
  await fires('A-6 under the e-mail field', ERRS, mut('    case "invalid-email":\n', '    case "invalid-email":\n    case "send-failed":\n'), async () => checkText());
});

// ---------- A-7 nothing raw ----------
async function checkRaw() {
  asWorker();
  const a = fresh(ACT);
  st.sbResend = () => ({ data: null, error: NOT_REACHED[0] });
  await a.resendCodeAction(null, rForm(KNOWN));
  await a.verifyCodeAction(null, vForm(KNOWN));
  st.sbReset = () => ({ data: null, error: { status: 0, name: 'AuthRetryableFetchError', message: `fetch failed for ${KNOWN}` } });
  await forgot(KNOWN);
  delete st.env.OTP_VERIFY_EMAIL_LIMITER; // a missing e-mail binding: the refusal is logged too
  await a.verifyCodeAction(null, vForm(KNOWN));
  st.env = {}; // and a missing IP binding
  await a.verifyCodeAction(null, vForm(KNOWN));
  const keys = [...st.calls.limit.map((x) => x.key), ...st.calls.rpc.map((x) => x.p_key)];
  assert(keys.length >= 4 && keys.every((k) => /^[0-9a-f]{64}$/.test(k)), 'A-7 every limiter / counter key is a 64-hex HMAC');
  const lib = fresh(LIB);
  const ek = lib.emailKey(SECRET, KNOWN);
  assert(st.calls.limit.some((x) => x.name === 'OTP_SEND_EMAIL_LIMITER' && x.key === ek) && ek !== lib.codeKey(SECRET, 'signup', KNOWN) && ek !== lib.ipKey(SECRET, IP), 'A-7 the e-mail limiter key is its own HMAC (not the code key, not the IP key)');
  const all = JSON.stringify([st.calls.limit, st.calls.rpc, st.calls.logs]);
  assert(!/known\.student|example\.com|203\.0\.113|fake-otp-counter|482913/.test(all), 'A-7 no address, IP, key or code in a limiter call, a counter call or a log line');
  assert(st.calls.logs.some((l) => l.includes('password-reset-unreachable')) && st.calls.logs.some((l) => l.includes('resend-code-unreachable')), 'A-7 the not-reached sends are logged (code / status / name only)');
}
test('A-7 nothing raw in keys or logs', async () => {
  await run(checkRaw);
  await fires('A-7 raw address to the limiter', LIB, mut('key: emailKey(secret, email)', 'key: email'), checkRaw);
  await fires('A-7 address in the log', LIB, mut('    console.error("[auth] otp-email-limit binding missing", { which });', '    console.error("[auth] otp-email-limit binding missing", { which, email });'), checkRaw);
  await fires('A-7 e-mail key = code key', LIB, mut('hmac(secret, "otp-email", address(email))', 'hmac(secret, "otp-code\\u0000signup", address(email))'), checkRaw);
});

// ---------- A-8 sign-up (AUTH-SIGNUP-ENUM) ----------
// What Supabase answers an address that already has a confirmed account: the obfuscated user, no mail, no error
const EXISTING = () => ({ data: { user: { id: 'obfuscated', identities: [] }, session: null }, error: null });
// errors Supabase gives only when it would send a mail, i.e. for a NEW (or unconfirmed) address
const SIGNUP_AFTER_READ = [
  { status: 500, code: 'unexpected_failure', name: 'AuthApiError', message: 'Error sending confirmation email' },
  { status: 500, code: 'unexpected_failure', name: 'AuthApiError', message: 'smtp: dial tcp: i/o timeout' },
  { status: 504, name: 'AuthRetryableFetchError', message: 'Gateway Timeout' },
  { status: 429, code: 'over_email_send_rate_limit', name: 'AuthApiError', message: 'For security purposes, you can only request this after 52 seconds.' },
  { status: 429, code: 'over_email_send_rate_limit', name: 'AuthApiError', message: 'email rate limit exceeded' },
  { status: 429, name: 'AuthApiError', message: 'Too many requests' },
  { status: 422, code: 'user_already_exists', name: 'AuthApiError', message: 'User already registered' },
];
async function checkSignup() {
  for (const err of NOT_REACHED) {
    st.calls.rpc = [];
    st.sbSignup = () => ({ data: { user: null, session: null }, error: err });
    const a = await signup(KNOWN);
    const b = await signup(UNKNOWN);
    assert(a.code === 'send-failed' && a.error === SEND_FAILED && !a.success, `A-8 not reached → send-failed with the owner's words (${JSON.stringify(a)})`);
    assert(JSON.stringify(a) === JSON.stringify(b), `A-8 not reached: byte-identical for every address (${JSON.stringify([a, b])})`);
    assert(resets() === 0, 'A-8 not reached: no code went out, so the try count does not start again');
  }
  const answers = [];
  for (const err of SIGNUP_AFTER_READ) {
    st.calls.rpc = [];
    st.sbSignup = (email) => (email === KNOWN ? EXISTING() : { data: { user: null, session: null }, error: err });
    const a = await signup(KNOWN);
    const b = await signup(UNKNOWN);
    answers.push(JSON.stringify(a), JSON.stringify(b));
    assert(JSON.stringify(a) === JSON.stringify(b), `A-8 ${err.status} ${err.code || ''}: the new address gets the existing address's answer (${JSON.stringify([a, b])})`);
    assert(resets() === 2, `A-8 ${err.status} ${err.code || ''}: a "check your e-mail" answer starts the count for both addresses (owner D3)`);
  }
  st.sbSignup = () => ({ data: { user: { id: 'n', identities: [{}] }, session: null }, error: null });
  answers.push(JSON.stringify(await signup(UNKNOWN)));
  assert(new Set(answers).size === 1 && answers[0].includes('"code":"check-email"'), `A-8 500 / 504 / e-mail limit / exists / success: one identical answer (${[...new Set(answers)].join(' | ')})`);
  // decided before Supabase looks up the address: still told, and the same for every address
  for (const [err, want] of [
    [{ status: 429, code: 'over_request_rate_limit', name: 'AuthApiError', message: 'Request rate limit reached' }, 'rate-limited'],
    [{ status: 422, code: 'weak_password', name: 'AuthWeakPasswordError', message: 'Password is known to be weak and easy to guess', reasons: ['pwned'] }, 'leaked-password'],
    [{ status: 400, code: 'captcha_failed', name: 'AuthApiError', message: 'captcha protection: request disallowed' }, 'captcha-failed'],
    [{ status: 422, code: 'signup_disabled', name: 'AuthApiError', message: 'Signups not allowed for this instance' }, 'signup-closed'],
  ]) {
    st.calls.rpc = [];
    st.sbSignup = () => ({ data: { user: null, session: null }, error: err });
    const a = await signup(KNOWN);
    const b = await signup(UNKNOWN);
    assert(a.code === want && JSON.stringify(a) === JSON.stringify(b), `A-8 ${err.code}: "${want}" for every address (${JSON.stringify([a, b])})`);
    assert(resets() === 0, `A-8 ${err.code}: a refusal never starts the count`);
  }
  assert(st.calls.signup.length > 0 && st.calls.logs.some((l) => l.includes('sign-up-unreachable')) && st.calls.logs.some((l) => l.includes('[auth] sign-up failed')), 'A-8 both sign-up failure kinds are logged');
  assert(!/known\.student|nobody\.here|example\.com|abcdefg1/.test(JSON.stringify([st.calls.logs, st.calls.rpc])), 'A-8 no address or password in a log line or a counter call');
}
test('A-8 sign-up: the same answer for a new and an existing address in every failure case', async () => {
  await run(checkSignup);
  await fires('A-8 outage answered like a success', FORMS, mut('    if (isSendOutage(error)) {', '    if (isSendOutage(error) && Date.now() < 0) {'), checkSignup);
  await fires('A-8 a 500 says couldn\'t send', FORMS, mut('    if (isSendOutage(error)) {', '    if (isSendOutage(error) || error.status === 500) {'), checkSignup);
  await fires('A-8 the old generic answer on a 500', FORMS, mut('      logAuthError("sign-up", error);\n', '      logAuthError("sign-up", error);\n      return fail("generic");\n'), checkSignup);
  await fires('A-8 the e-mail send limit told apart', FORMS, mut('(code === "rate-limited" && error.code === "over_request_rate_limit")', 'code === "rate-limited"'), checkSignup);
  await fires('A-8 the per-IP limit no longer told', FORMS, mut('error.code === "over_request_rate_limit"', 'error.code === "over_request_rate_limit_x"'), checkSignup);
  await fires('A-8 the count starts after a failed send', FORMS, mut('      logAuthError("sign-up-unreachable", error);\n      return fail("send-failed");', '      logAuthError("sign-up-unreachable", error);\n      await resetAfterSend("signup", email);\n      return fail("send-failed");'), checkSignup);
  await fires('A-8 no count on a masked failure', FORMS, mut('  await resetAfterSend("signup", email);\n  return { success', '  if (!error) await resetAfterSend("signup", email);\n  return { success'), checkSignup);
  await fires('A-8 the answer depends on the address', FORMS, mut('      return fail("send-failed");\n    }\n    // "already registered"', '      return fail(email.startsWith("known") ? "send-failed" : "generic");\n    }\n    // "already registered"'), checkSignup);
});

// ---------- run ----------
(async () => {
  let passed = 0;
  for (const [name, fn] of tests) {
    try {
      await fn();
      passed++;
      console.log(`  PASS  ${name}`);
    } catch (e) {
      console.log(`  FAIL  ${name}: ${String(e.message || e).slice(0, 400)}`);
    }
  }
  console.log(`AUTH-RESIL: ${passed}/${tests.length} passed · negative controls caught ${controls}`);
  process.exit(passed === tests.length ? 0 : 1);
})();
