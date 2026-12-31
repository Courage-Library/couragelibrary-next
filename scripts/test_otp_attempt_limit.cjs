#!/usr/bin/env node
'use strict';
/**
 * OTP-ATTEMPT-LIMIT (owner 25 Dec 2026, migration 186, docs/ops/OTP_ATTEMPT_LIMIT_STEP0.md) — offline gate.
 * The REAL lib/auth/otp-attempts.ts and app/(site)/auth/otp-actions.ts against an in-memory model of fn_otp_attempt
 * (the DB side is OTP-ATTEMPT-186-LIVE), with Supabase, next/headers and the Workers bindings mocked.
 *   L-1 fail closed: no / short OTP_COUNTER_HMAC_KEY → verify and resend refuse (generic) before Supabase and the counter
 *   L-2 5 tries per code, then "Too many tries. Send a new code." and Supabase is no longer asked
 *   L-3 a new code (resend) starts the count again; sign-up and reset codes count apart
 *   L-4 the count starts again whenever the answer is "resent" (also for an existing account), never on a refusal
 *   L-5 a correct code clears its count
 *   L-6 the counter cannot answer → verify refuses (generic), Supabase not asked
 *   L-7 keys: 64-hex HMACs only; the address is trimmed + lower-cased; kind and key change the HMAC; the IP limiter
 *       gets an HMAC, never the address
 *   L-8 per-IP caps (Worker only): over the cap → verify "too many tries", resend "too many attempts"; a missing
 *       binding refuses; a limiter outage lets it pass; outside the Worker no binding is asked.
 *       AUTH-RESIL (owner named OK 31 Dec 2026, D6): + the per-e-mail caps (OTP_VERIFY_EMAIL_LIMITER on checks,
 *       OTP_SEND_EMAIL_LIMITER on resends) with the same answers and rules; their key is the e-mail HMAC (trimmed, lower
 *       case, the same for both kinds), never the address
 *   L-9 the sign-up and reset forms start the count after their success-shaped answer, never before a refusal; verify
 *       claims before Supabase; resend starts the count after Supabase
 *   L-10 nothing raw: no address, IP, key or code in any log line (runtime + the source's console calls)
 *   L-11 config: wrangler.jsonc limiters = OTP_LIMITERS (AUTH-RESIL, owner named OK 31 Dec 2026: four — per IP check
 *       100 / send 30, per e-mail check 10 / send 3, per 60 s); deploy blocks on WORKER-SECRET-CHECK before the build; the
 *       check prints PASS / FAIL with the required names only
 *   L-12 migration 186 pins: 5 tries, bounded purge (20), 15 minutes, DEFINER + search_path "", service_role only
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
const OTP = 'lib/auth/otp.ts';
const WR = 'wrangler.jsonc';
const WF = '.github/workflows/cloudflare-deploy.yml';
const SC = 'scripts/ci/worker-secret-check.cjs';
const MIG = 'supabase/migrations/20261225000186_otp_attempt_limit.sql';
const ROLLBACK = 'docs/database/rollback/186_rollback.sql';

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
  module._compile(ts.transpileModule(src, { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
};
require.extensions['.ts'] = transpile;

const SECRET = 'fake-otp-counter-key-0123456789abcdef0123456789'; // fake: never a real key
const EMAIL = 'student@example.com';
const IP = '203.0.113.77'; // TEST-NET-3
const st = {};
const resetState = () => {
  st.calls = { verify: [], resend: [], reset: [], rpc: [], limit: [], logs: [] };
  st.rows = new Map();
  st.rpcFail = false;
  st.sbVerify = { data: null, error: { code: 'otp_expired', status: 403, message: 'Token has expired or is invalid' } };
  st.sbResend = { data: {}, error: null };
  st.sbReset = { data: {}, error: null };
  st.env = {};
  st.limitOk = { OTP_VERIFY_LIMITER: true, OTP_SEND_LIMITER: true };
  st.limitThrows = false;
  delete process.env.OTP_COUNTER_HMAC_KEY;
  delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  delete process.env.TURNSTILE_ENABLED;
};
const model = (key, action) => {
  if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) return { data: null, error: { code: '22023' } };
  const now = Date.now();
  if (action === 'reset') {
    st.rows.set(key, { tries: 0, exp: now + 900000 });
    return { data: 'ok', error: null };
  }
  if (action === 'clear') {
    st.rows.delete(key);
    return { data: 'ok', error: null };
  }
  if (action === 'claim') {
    const r = st.rows.get(key);
    const next = !r || r.exp < now ? { tries: 1, exp: now + 900000 } : { tries: Math.min(r.tries + 1, 1000), exp: r.exp };
    st.rows.set(key, next);
    return { data: next.tries <= 5 ? 'ok' : 'blocked', error: null };
  }
  return { data: null, error: { code: '22023' } };
};
const userClient = () => ({
  auth: {
    verifyOtp: async (a) => (st.calls.verify.push(a), st.sbVerify),
    resend: async (a) => (st.calls.resend.push(a), st.sbResend),
    resetPasswordForEmail: async (email, opts) => (st.calls.reset.push({ email, opts }), st.sbReset),
  },
});
const MOCKS = {
  'server-only': {},
  'next/headers': { headers: async () => ({ get: (n) => (n === 'cf-connecting-ip' ? IP : null) }) },
  '@opennextjs/cloudflare': { getCloudflareContext: () => ({ env: st.env }) },
  '@/lib/supabase/server': {
    createServerSupabaseClient: async () => userClient(),
    createAdminServerSupabaseClient: () => ({
      rpc: async (name, args) => {
        st.calls.rpc.push({ name, ...args });
        if (st.rpcFail) return { data: null, error: { code: 'PGRST301' } };
        return name === 'fn_otp_attempt' ? model(args.p_key, args.p_action) : { data: null, error: { code: '42883' } };
      },
    }),
  },
  '@/config/env': { getAppEnv: () => ({ siteUrl: 'http://localhost:3100' }) },
  '@/services/user-profile.service': { UserProfileService: { ensureProfile: async () => {} } },
  '@/lib/onboarding/server': { postLoginTarget: async (_s, fallback) => fallback },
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
    if (st.limitThrows) throw new Error('limiter down');
    return { success: st.limitOk[name] };
  },
});
const asWorker = () => {
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Cloudflare-Workers' }, configurable: true, writable: true });
  st.env = { OTP_VERIFY_LIMITER: binding('OTP_VERIFY_LIMITER'), OTP_SEND_LIMITER: binding('OTP_SEND_LIMITER') };
};
const notWorker = () => {
  Object.defineProperty(globalThis, 'navigator', { value: undefined, configurable: true, writable: true });
  delete globalThis.navigator;
};
const fd = (o) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) if (v !== undefined) f.set(k, v);
  return f;
};
const vForm = (over = {}) => fd({ email: EMAIL, token: '482913', kind: 'signup', sentAt: String(Date.now()), ...over });
const rForm = (over = {}) => fd({ email: EMAIL, kind: 'signup', ...over });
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
const actions = () => fresh(ACT);
const lib = () => fresh(LIB);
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

// ---------- L-1 fail closed ----------
async function checkFailClosed() {
  const a = actions();
  for (const secret of [undefined, 'short-key-31-characters-long-xx']) {
    resetState();
    if (secret) process.env.OTP_COUNTER_HMAC_KEY = secret;
    const v = await a.verifyCodeAction(null, vForm());
    const r = await a.resendCodeAction(null, rForm());
    assert(v.code === 'generic' && r.code === 'generic', `L-1 without a usable key both refuse with the generic error (${v.code} / ${r.code})`);
    assert(st.calls.verify.length === 0 && st.calls.resend.length === 0 && st.calls.reset.length === 0 && st.calls.rpc.length === 0, 'L-1 neither Supabase nor the counter is asked');
    assert(st.calls.logs.filter((l) => /otp-counter key missing/.test(l)).length === 2, 'L-1 one fixed "key missing" line per refusal');
  }
}
test('L-1 fail closed without the counter key', async () => {
  await run(checkFailClosed);
  await fires('L-1 short key accepted', LIB, mut('const MIN_SECRET_LENGTH = 32;', 'const MIN_SECRET_LENGTH = 8;'), checkFailClosed);
  await fires('L-1 fallback key', LIB, mut('? v.trim() : null;', '? v.trim() : "fallback-fallback-fallback-fallback-x";'), checkFailClosed);
  await fires('L-1 verify not closed', ACT, mut('    console.error("[auth] otp-counter key missing", { where: "verify" });\n    return fail("generic");', '    console.error("[auth] otp-counter key missing", { where: "verify" });'), checkFailClosed);
});

// ---------- L-2 five tries ----------
async function checkFive() {
  process.env.OTP_COUNTER_HMAC_KEY = SECRET;
  const a = actions();
  const got = [];
  for (let i = 0; i < 7; i++) got.push((await a.verifyCodeAction(null, vForm())).code);
  assert(JSON.stringify(got) === JSON.stringify(['wrong', 'wrong', 'wrong', 'wrong', 'wrong', 'too-many-tries', 'too-many-tries']), `L-2 5 × wrong, then too many tries (${got})`);
  assert(st.calls.verify.length === 5, `L-2 Supabase asked 5 times, not after the block (${st.calls.verify.length})`);
  const last = await a.verifyCodeAction(null, vForm());
  assert(last.error === 'Too many tries. Send a new code.', `L-2 the owner's text (${last.error})`);
  const otherAddr = await a.verifyCodeAction(null, vForm({ email: 'nobody@example.org' }));
  assert(otherAddr.code === 'wrong', 'L-2 another address has its own count');
}
test('L-2 five tries per code', async () => {
  await run(checkFive);
  await fires('L-2 blocked ignored', ACT, mut('  if (claim === "blocked") return fail("too-many-tries");\n', ''), checkFive);
  await fires('L-2 text changed', OTP, mut('"Too many tries. Send a new code."', '"Too many tries."'), checkFive);
  await fires('L-2 never claims', ACT, mut('const claim = await codeAttempt("claim", key);', 'const claim = "ok" as string;'), checkFive);
});

// ---------- L-3 / L-4 resend starts again ----------
async function checkResend() {
  process.env.OTP_COUNTER_HMAC_KEY = SECRET;
  const a = actions();
  for (let i = 0; i < 6; i++) await a.verifyCodeAction(null, vForm());
  assert((await a.verifyCodeAction(null, vForm({ kind: 'recovery' }))).code === 'wrong', 'L-3 a reset code counts apart from the sign-up code');
  // L-4 a refusal never starts the count again
  st.sbResend = { data: null, error: { code: 'over_email_send_rate_limit', status: 429, message: 'rate limit' } };
  const refused = await a.resendCodeAction(null, rForm());
  assert(refused.code === 'rate-limited', `L-4 Supabase refused the resend (${refused.code})`);
  assert((await a.verifyCodeAction(null, vForm())).code === 'too-many-tries', 'L-4 after a refused resend the code stays blocked');
  // L-3 a new code starts again
  st.sbResend = { data: {}, error: null };
  const ok = await a.resendCodeAction(null, rForm());
  assert(ok.code === 'resent', 'L-3 resent');
  const before = st.calls.verify.length;
  assert((await a.verifyCodeAction(null, vForm())).code === 'wrong' && st.calls.verify.length === before + 1, 'L-3 after a new code Supabase is asked again');
  // L-4 the same for an address with an account (existence answer) as for any other
  for (let i = 0; i < 6; i++) await a.verifyCodeAction(null, vForm());
  st.sbResend = { data: null, error: { code: 'email_exists', status: 422, message: 'User already registered' } };
  assert((await a.resendCodeAction(null, rForm())).code === 'resent', 'L-4 an existing account: the same "resent"');
  assert((await a.verifyCodeAction(null, vForm())).code === 'wrong', 'L-4 … and the count starts again, as for any address');
}
test('L-3 / L-4 a new code starts the count again, a refusal never', async () => {
  await run(checkResend);
  await fires('L-3 resend never resets', ACT, mut('  await resetAfterSend(kind, email as string);\n  return { code: "resent"', '  return { code: "resent"'), checkResend);
  await fires('L-4 reset before the refusal check', ACT, mut('  if (error && !isAccountExistenceError(error)) {\n    const code = mapAuthError(error);', '  await resetAfterSend(kind, email as string);\n  if (error && !isAccountExistenceError(error)) {\n    const code = mapAuthError(error);'), checkResend);
  await fires('L-3 kinds share a count', LIB, mut('hmac(secret, `otp-code\\u0000${kind}`, ', 'hmac(secret, `otp-code`, '), checkResend);
});

// ---------- L-5 / L-6 ----------
async function checkClearAndError() {
  process.env.OTP_COUNTER_HMAC_KEY = SECRET;
  const a = actions();
  for (let i = 0; i < 4; i++) await a.verifyCodeAction(null, vForm());
  st.sbVerify = { data: { session: { access_token: 'x' }, user: { id: 'u1' } }, error: null };
  const ok = await a.verifyCodeAction(null, vForm());
  assert(ok.code === 'signed-in', 'L-5 a correct code signs in');
  assert(st.calls.rpc.at(-1).p_action === 'clear' && st.rows.size === 0, 'L-5 … and clears its count');
  st.rpcFail = true;
  const n = st.calls.verify.length;
  const e = await a.verifyCodeAction(null, vForm());
  assert(e.code === 'generic' && st.calls.verify.length === n, `L-6 the counter cannot answer → generic, Supabase not asked (${e.code})`);
}
test('L-5 / L-6 a correct code clears; a counter failure refuses', async () => {
  await run(checkClearAndError);
  await fires('L-5 no clear', ACT, mut('  await codeAttempt("clear", key);\n', ''), checkClearAndError);
  await fires('L-6 counter error passes', ACT, mut('  if (claim === "error") return fail("generic");\n', ''), checkClearAndError);
  await fires('L-6 error read as ok', LIB, mut('      return "error";\n    }\n    return data', '      return "ok";\n    }\n    return data'), checkClearAndError);
});

// ---------- L-7 keys ----------
async function checkKeys() {
  const m = lib();
  const k = m.codeKey(SECRET, 'signup', EMAIL);
  assert(/^[0-9a-f]{64}$/.test(k), 'L-7 a 64-hex key');
  assert(m.codeKey(SECRET, 'signup', '  Student@Example.COM ') === k, 'L-7 the address is trimmed and lower-cased');
  assert(m.codeKey(SECRET, 'recovery', EMAIL) !== k, 'L-7 the kind changes the key');
  assert(m.codeKey(SECRET + 'x', 'signup', EMAIL) !== k, 'L-7 the secret changes the key');
  const ik = m.ipKey(SECRET, IP);
  assert(/^[0-9a-f]{64}$/.test(ik) && ik !== m.ipKey(SECRET, '203.0.113.78') && ik !== m.ipKey(SECRET + 'x', IP), 'L-7 the IP key is a 64-hex HMAC under the secret');
  process.env.OTP_COUNTER_HMAC_KEY = SECRET;
  asWorker();
  const a = actions();
  await a.verifyCodeAction(null, vForm());
  const sent = JSON.stringify([st.calls.rpc, st.calls.limit]);
  assert(!sent.includes('student') && !sent.includes('example') && !sent.includes('203.0.113') && !sent.includes(SECRET), 'L-7 the counter and the limiter get HMACs only');
  assert(st.calls.limit.length === 1 && st.calls.limit[0].key === ik, 'L-7 the limiter key is the IP HMAC');
}
test('L-7 keys are HMACs, nothing raw', async () => {
  await run(checkKeys);
  await fires('L-7 not lower-cased', LIB, mut('email.trim().toLowerCase()', 'email'), checkKeys);
  await fires('L-7 raw IP to the limiter', LIB, mut('key: ipKey(secret, ip)', 'key: ip'), checkKeys);
  await fires('L-7 hash without the secret', LIB, mut('createHmac("sha256", secret)', 'createHmac("sha256", "")'), checkKeys);
});

// ---------- L-8 per-IP caps ----------
async function checkIpCaps() {
  process.env.OTP_COUNTER_HMAC_KEY = SECRET;
  const a = actions();
  // outside the Worker: no binding asked
  await a.verifyCodeAction(null, vForm());
  assert(st.calls.limit.length === 0, 'L-8 outside the Worker no limiter is asked');
  asWorkerWithEmail();
  st.limitOk.OTP_VERIFY_LIMITER = false;
  const rpcBefore = st.calls.rpc.length;
  const vb = st.calls.verify.length;
  const v = await a.verifyCodeAction(null, vForm());
  assert(v.code === 'too-many-tries' && st.calls.verify.length === vb && st.calls.rpc.length === rpcBefore, `L-8 verify over the IP cap: too many tries, nothing asked (${v.code})`);
  assert(st.calls.limit.at(-1).name === 'OTP_VERIFY_LIMITER', 'L-8 verify uses OTP_VERIFY_LIMITER');
  st.limitOk.OTP_VERIFY_LIMITER = true;
  st.limitOk.OTP_SEND_LIMITER = false;
  const r = await a.resendCodeAction(null, rForm());
  assert(r.code === 'rate-limited' && st.calls.resend.length === 0, `L-8 resend over the IP cap: too many attempts, nothing sent (${r.code})`);
  assert(st.calls.limit.at(-1).name === 'OTP_SEND_LIMITER', 'L-8 resend uses OTP_SEND_LIMITER');
  st.limitOk.OTP_SEND_LIMITER = true;
  st.env = {}; // a Worker without the bindings: refuse
  assert((await a.verifyCodeAction(null, vForm())).code === 'too-many-tries', 'L-8 a missing binding refuses');
  // AUTH-RESIL: the e-mail bindings alone do not stand in for a missing IP binding
  asWorkerWithEmail();
  delete st.env.OTP_VERIFY_LIMITER;
  assert((await a.verifyCodeAction(null, vForm())).code === 'too-many-tries', 'L-8 a missing IP binding refuses even with the e-mail binding');
  asWorkerWithEmail();
  st.limitThrows = true;
  assert((await a.verifyCodeAction(null, vForm())).code === 'wrong', 'L-8 a limiter outage lets the check through (the counter still holds)');
  st.limitThrows = false;
  // AUTH-RESIL (D6): the per-e-mail caps
  asWorkerWithEmail();
  st.limitOk.OTP_VERIFY_EMAIL_LIMITER = false;
  const rpcE = st.calls.rpc.length;
  const vE = st.calls.verify.length;
  const ve = await a.verifyCodeAction(null, vForm());
  assert(ve.code === 'too-many-tries' && st.calls.verify.length === vE && st.calls.rpc.length === rpcE, `L-8 verify over the e-mail cap: too many tries, nothing asked (${ve.code})`);
  const ek = lib().emailKey(SECRET, EMAIL);
  assert(st.calls.limit.at(-1).name === 'OTP_VERIFY_EMAIL_LIMITER' && st.calls.limit.at(-1).key === ek, 'L-8 verify uses OTP_VERIFY_EMAIL_LIMITER with the e-mail HMAC');
  assert(/^[0-9a-f]{64}$/.test(ek) && lib().emailKey(SECRET, '  Student@Example.COM ') === ek && ek !== lib().emailKey(SECRET + 'x', EMAIL) && ek !== lib().ipKey(SECRET, IP), 'L-8 the e-mail key: 64-hex HMAC, trimmed + lower-cased, under the secret');
  await a.verifyCodeAction(null, vForm({ kind: 'recovery' }));
  assert(st.calls.limit.at(-1).key === ek, 'L-8 one e-mail key for sign-up and reset codes');
  asWorkerWithEmail();
  st.limitOk.OTP_SEND_EMAIL_LIMITER = false;
  const re = await a.resendCodeAction(null, rForm());
  assert(re.code === 'rate-limited' && st.calls.resend.length === 0 && st.calls.limit.at(-1).name === 'OTP_SEND_EMAIL_LIMITER' && st.calls.limit.at(-1).key === ek, `L-8 resend over the e-mail cap: too many attempts, nothing sent (${re.code})`);
  asWorker(); // the IP bindings only: the missing e-mail binding refuses
  assert((await a.verifyCodeAction(null, vForm())).code === 'too-many-tries', 'L-8 a missing e-mail binding refuses the check');
  assert((await a.resendCodeAction(null, rForm())).code === 'rate-limited' && st.calls.resend.length === 0, 'L-8 a missing e-mail binding refuses the resend');
  const sentE = JSON.stringify(st.calls.limit);
  assert(!sentE.includes('student') && !sentE.includes('example') && !sentE.includes('203.0.113'), 'L-8 the limiters get HMACs only');
}
/** AUTH-RESIL: a Worker with all four limiters, every one under its cap */
const asWorkerWithEmail = () => {
  asWorker();
  st.env.OTP_VERIFY_EMAIL_LIMITER = binding('OTP_VERIFY_EMAIL_LIMITER');
  st.env.OTP_SEND_EMAIL_LIMITER = binding('OTP_SEND_EMAIL_LIMITER');
  st.limitOk = { OTP_VERIFY_LIMITER: true, OTP_SEND_LIMITER: true, OTP_VERIFY_EMAIL_LIMITER: true, OTP_SEND_EMAIL_LIMITER: true };
};
test('L-8 per-IP and per-e-mail caps', async () => {
  await run(checkIpCaps);
  await fires('L-8 missing binding allowed', LIB, mut('    console.error("[auth] otp-ip-limit binding missing", { which });\n    return false;', '    console.error("[auth] otp-ip-limit binding missing", { which });\n    return true;'), checkIpCaps);
  await fires('L-8 verify cap ignored', ACT, mut('  if (!(await ipAllowed("verify", secret))) return fail("too-many-tries");\n', ''), checkIpCaps);
  await fires('L-8 resend uses the verify limiter', ACT, mut('ipAllowed("send", secret)', 'ipAllowed("verify", secret)'), checkIpCaps);
  // AUTH-RESIL (D6)
  await fires('L-8 e-mail verify cap ignored', ACT, mut('  if (!(await emailAllowed("verifyEmail", secret, email as string))) return fail("too-many-tries");\n', ''), checkIpCaps);
  await fires('L-8 e-mail resend cap ignored', ACT, mut('  if (!(await emailAllowed("sendEmail", secret, email as string))) return fail("rate-limited");\n', ''), checkIpCaps);
  await fires('L-8 resend uses the e-mail verify limiter', ACT, mut('emailAllowed("sendEmail", secret', 'emailAllowed("verifyEmail", secret'), checkIpCaps);
  await fires('L-8 missing e-mail binding allowed', LIB, mut('    console.error("[auth] otp-email-limit binding missing", { which });\n    return false;', '    console.error("[auth] otp-email-limit binding missing", { which });\n    return true;'), checkIpCaps);
  await fires('L-8 raw address to the e-mail limiter', LIB, mut('key: emailKey(secret, email)', 'key: email'), checkIpCaps);
  await fires('L-8 e-mail key per kind', ACT, mut('emailAllowed("verifyEmail", secret, email as string)', 'emailAllowed("verifyEmail", secret, `${kind}:${email}`)'), checkIpCaps);
});

// ---------- L-9 order in the forms and actions ----------
function checkOrder(srcs = {}) {
  const f = srcs[FORMS] ?? read(FORMS);
  assert(f.includes('export async function signupAction') && f.includes('export async function forgotPasswordAction'), 'L-9 the two send actions exist');
  const signUp = f.slice(f.indexOf('export async function signupAction'), f.indexOf('export async function logoutAction'));
  const forgot = f.slice(f.indexOf('export async function forgotPasswordAction'), f.indexOf('export async function updatePasswordAction'));
  assert(/await resetAfterSend\("signup", email\);\n\s+return \{ success: AUTH_NOTICES\["check-email"\]\.text, code: "check-email" \};\n\}\s*$/.test(signUp), 'L-9 sign-up starts the count right before its check-email answer');
  assert(signUp.indexOf('resetAfterSend') > signUp.lastIndexOf('return fail('), 'L-9 … after every refusal');
  assert(/await resetAfterSend\("recovery", email as string\);\n\s+return \{ success: AUTH_NOTICES\["check-email"\]\.text, code: "check-email" \};\n\}\s*$/.test(forgot), 'L-9 reset request starts the count right before its answer');
  assert(forgot.indexOf('resetAfterSend') > forgot.lastIndexOf('return fail('), 'L-9 … after every refusal');
  const a = srcs[ACT] ?? read(ACT);
  const v = a.slice(a.indexOf('export async function verifyCodeAction'), a.indexOf('export async function resendCodeAction'));
  const i = (s) => v.indexOf(s);
  assert(i('isOtpShape(token)') < i('counterSecret()') && i('counterSecret()') < i('ipAllowed("verify"') && i('ipAllowed("verify"') < i('codeAttempt("claim"') && i('codeAttempt("claim"') < i('verifyOtp(') && i('codeAttempt("claim"') > 0, 'L-9 verify: shape → key → IP cap → claim → Supabase');
  const r = a.slice(a.indexOf('export async function resendCodeAction'));
  assert(r.indexOf('counterSecret()') < r.indexOf('checkCaptchaToken') && r.indexOf('ipAllowed("send"') > r.indexOf('checkCaptchaToken') && r.indexOf('ipAllowed("send"') < r.indexOf('supabase.auth.resend') && r.indexOf('resetAfterSend') > r.indexOf('resetPasswordForEmail'), 'L-9 resend: key → check → IP cap → Supabase → count starts again');
}
test('L-9 order in the forms and actions', async () => {
  checkOrder();
  await fires('L-9 sign-up never resets', null, null, async () => checkOrder({ [FORMS]: mut('  await resetAfterSend("signup", email);\n', '')(read(FORMS)) }));
  await fires('L-9 reset request resets before refusing', null, null, async () => checkOrder({ [FORMS]: mut('  if (!isPlausibleEmail(email)) return fail("invalid-email");\n  const captcha = checkCaptchaToken(formData.get(CAPTCHA_FIELD));\n  if (!captcha.ok) return fail(captcha.code);\n\n  const supabase = await createServerSupabaseClient();\n  const { error } = await supabase.auth.resetPasswordForEmail', '  if (!isPlausibleEmail(email)) return fail("invalid-email");\n  await resetAfterSend("recovery", email as string);\n  const captcha = checkCaptchaToken(formData.get(CAPTCHA_FIELD));\n  if (!captcha.ok) return fail(captcha.code);\n\n  const supabase = await createServerSupabaseClient();\n  const { error } = await supabase.auth.resetPasswordForEmail')(read(FORMS)) }));
  await fires('L-9 claim after Supabase', null, null, async () => checkOrder({ [ACT]: mut('  const claim = await codeAttempt("claim", key);\n', '')(read(ACT)).replace('  if (error || !data?.session', '  const claim = await codeAttempt("claim", key);\n  if (error || !data?.session') }));
});

// ---------- L-10 nothing raw in logs ----------
function checkLogSources(srcs = {}) {
  for (const f of [LIB, ACT]) {
    const s = srcs[f] ?? read(f);
    const calls = s.match(/console\.\w+\([^;]*;/g) || [];
    for (const c of calls) {
      const fixed = /^console\.error\("\[auth\] [a-z -]+ (failed|missing)", \{ (action|which|where)(: "[a-z]+")?(, code: [^}]+)? \}\);$/.test(c);
      const known = /^console\.error\(`\[auth\] \$\{where\} failed`, \{ code: e\.code \?\? null, status: e\.status \?\? null, name: e\.name \?\? null \}\);$/.test(c);
      assert(fixed || known, `L-10 ${f}: a log line with free content: ${c.slice(0, 90)}`);
      assert(!/\b(email|ip|key|secret|token)\b/.test(c.slice(c.indexOf('{'))), `L-10 ${f}: a log line names a raw value: ${c.slice(0, 90)}`);
    }
  }
}
async function checkLogsRuntime() {
  process.env.OTP_COUNTER_HMAC_KEY = SECRET;
  asWorker();
  const a = actions();
  for (let i = 0; i < 6; i++) await a.verifyCodeAction(null, vForm());
  st.rpcFail = true;
  await a.verifyCodeAction(null, vForm());
  await a.resendCodeAction(null, rForm());
  st.limitThrows = true;
  await a.verifyCodeAction(null, vForm());
  delete process.env.OTP_COUNTER_HMAC_KEY;
  await a.verifyCodeAction(null, vForm());
  const all = st.calls.logs.join('\n');
  assert(st.calls.logs.length >= 4, 'L-10 the failure paths logged');
  assert(!/student|example\.com|203\.0\.113|482913|fake-otp-counter/.test(all), 'L-10 no address, IP, code or key in a log line');
}
test('L-10 nothing raw in logs', async () => {
  checkLogSources();
  await run(checkLogsRuntime);
  await fires('L-10 the address in a log', null, null, async () => checkLogSources({ [LIB]: mut('console.error("[auth] otp-counter key missing", { where: "send" });', 'console.error("[auth] otp-counter key missing", { where: "send", email });')(read(LIB)) }));
  await fires('L-10 runtime IP in a log', LIB, mut('    console.error("[auth] otp-ip-limit failed", { which });', '    console.error("[auth] otp-ip-limit failed", { which, ip });'), checkLogsRuntime);
});

// ---------- L-11 config ----------
function checkConfig(srcs = {}) {
  const w = srcs[WR] ?? read(WR);
  const m = (w.match(/"ratelimits": \[([\s\S]*?)\]/) || [])[1] || '';
  const items = [...m.matchAll(/\{ "name": "(\w+)", "namespace_id": "(\d+)", "simple": \{ "limit": (\d+), "period": (\d+) \} \}/g)].map((x) => ({ name: x[1], ns: x[2], limit: +x[3], period: +x[4] }));
  // AUTH-RESIL (owner named OK 31 Dec 2026, D6): four limiters — per IP (looser) check 100 / send 30, per e-mail (strict)
  // check 10 / send 3, every one per 60 s, each in its own namespace
  const want = { OTP_VERIFY_LIMITER: [100, 60], OTP_SEND_LIMITER: [30, 60], OTP_VERIFY_EMAIL_LIMITER: [10, 60], OTP_SEND_EMAIL_LIMITER: [3, 60] };
  const src = srcs[LIB] ?? read(LIB);
  const lim = (src.match(/export const OTP_LIMITERS = \{([\s\S]*?)\} as const;/) || [])[1] || '';
  const libItems = [...lim.matchAll(/(\w+): \{ binding: "(\w+)", limit: (\d+), period: (\d+) \}/g)].map((x) => ({ key: x[1], name: x[2], limit: +x[3], period: +x[4] }));
  const wantKeys = { verify: 'OTP_VERIFY_LIMITER', send: 'OTP_SEND_LIMITER', verifyEmail: 'OTP_VERIFY_EMAIL_LIMITER', sendEmail: 'OTP_SEND_EMAIL_LIMITER' };
  assert(libItems.length === 4 && libItems.every((x) => wantKeys[x.key] === x.name && want[x.name][0] === x.limit && want[x.name][1] === x.period), `L-11 OTP_LIMITERS: check 100 / send 30 per IP, check 10 / send 3 per e-mail, per 60 s (owner) (${JSON.stringify(libItems)})`);
  assert(items.length === 4 && items.every((x) => want[x.name] && want[x.name][0] === x.limit && want[x.name][1] === x.period) && new Set(items.map((x) => x.name)).size === 4 && new Set(items.map((x) => x.ns)).size === 4, `L-11 wrangler.jsonc limiters = OTP_LIMITERS (${JSON.stringify(items)})`);
  const wf = srcs[WF] ?? read(WF);
  const step = wf.indexOf('run: node scripts/ci/worker-secret-check.cjs');
  assert(step > 0 && step < wf.indexOf('npx wrangler versions upload') && step < wf.indexOf('- name: Build (OpenNext'), 'L-11 the deploy checks the secret by name before build and upload');
  const block = wf.slice(wf.lastIndexOf('- name:', step), step);
  assert(/CLOUDFLARE_API_TOKEN: \$\{\{ secrets\.CLOUDFLARE_API_TOKEN \}\}/.test(block) && !/continue-on-error/.test(block), 'L-11 … with the token, and it blocks');
}
function checkSecretScript(file = SC) {
  delete require.cache[path.join(ROOT, file)];
  const { REQUIRED, check } = require(path.join(ROOT, file));
  const libSrc = read(LIB);
  assert(REQUIRED.includes('OTP_COUNTER_HMAC_KEY') && libSrc.includes('export const OTP_COUNTER_SECRET_NAME = "OTP_COUNTER_HMAC_KEY";'), 'L-11 the check requires the name the code reads');
  const present = check(JSON.stringify([{ name: 'SUPABASE_SERVICE_ROLE_KEY', type: 'secret_text' }, { name: 'OTP_COUNTER_HMAC_KEY', type: 'secret_text' }]));
  const absent = check(JSON.stringify([{ name: 'SUPABASE_SERVICE_ROLE_KEY', type: 'secret_text' }]));
  const junk = check('not json');
  assert(present.ok && !absent.ok && !junk.ok, 'L-11 PASS when present, FAIL when absent or unreadable');
  assert(![...present.lines, ...absent.lines].some((l) => l.includes('SUPABASE_SERVICE_ROLE_KEY')), 'L-11 no other secret name is printed');
}
test('L-11 config: limiters, deploy secret check', async () => {
  checkConfig();
  checkSecretScript();
  await fires('L-11 limit raised', null, null, async () => checkConfig({ [WR]: mut('"limit": 100, "period": 60', '"limit": 200, "period": 60')(read(WR)) }));
  // AUTH-RESIL (D6)
  await fires('L-11 e-mail send limit raised', null, null, async () => checkConfig({ [WR]: mut('"limit": 3, "period": 60', '"limit": 30, "period": 60')(read(WR)) }));
  await fires('L-11 e-mail limiter dropped from wrangler', null, null, async () => checkConfig({ [WR]: mut(',\n    { "name": "OTP_SEND_EMAIL_LIMITER", "namespace_id": "1864", "simple": { "limit": 3, "period": 60 } }', '')(read(WR)) }));
  await fires('L-11 shared namespace', null, null, async () => checkConfig({ [WR]: mut('"namespace_id": "1864"', '"namespace_id": "1863"')(read(WR)) }));
  await fires('L-11 code limit differs from wrangler', null, null, async () => checkConfig({ [LIB]: mut('verifyEmail: { binding: "OTP_VERIFY_EMAIL_LIMITER", limit: 10, period: 60 }', 'verifyEmail: { binding: "OTP_VERIFY_EMAIL_LIMITER", limit: 20, period: 60 }')(read(LIB)) }));
  await fires('L-11 step after upload', null, null, async () => {
    const wf = read(WF).replace(/      # OTP-ATTEMPT-LIMIT \(owner, 2026-12-25\)[\s\S]*?run: node scripts\/ci\/worker-secret-check\.cjs\n/, '');
    checkConfig({ [WF]: wf.replace('      - name: Remember the version serving production now', '      - name: Worker secrets present by name\n        run: node scripts/ci/worker-secret-check.cjs\n      - name: Remember the version serving production now') });
  });
  await fires('L-11 non-blocking', null, null, async () => checkConfig({ [WF]: mut('        run: node scripts/ci/worker-secret-check.cjs', '        continue-on-error: true\n        run: node scripts/ci/worker-secret-check.cjs')(read(WF)) }));
  const tmp = path.join(ROOT, 'scripts/ci/.worker-secret-check.negative.cjs');
  try {
    fs.writeFileSync(tmp, mut("lines: [`PASS  WORKER-SECRET-CHECK worker secrets present (by name): ${REQUIRED.join(', ')}`]", "lines: [`PASS  WORKER-SECRET-CHECK worker secrets present (by name): ${[...names].join(', ')}`]")(read(SC)));
    await fires('L-11 prints every name', null, null, async () => checkSecretScript('scripts/ci/.worker-secret-check.negative.cjs'));
  } finally {
    fs.rmSync(tmp, { force: true });
  }
});

// ---------- L-12 migration pins ----------
function checkMigration(srcs = {}) {
  const m = srcs[MIG] ?? read(MIG);
  const libSrc = read(LIB);
  assert(/RETURN CASE WHEN v_tries <= 5 THEN 'ok' ELSE 'blocked' END;/.test(m) && libSrc.includes('export const OTP_MAX_TRIES = 5;'), 'L-12 5 tries (= OTP_MAX_TRIES)');
  assert(/ORDER BY o\.expires_at LIMIT 20\);/.test(m), 'L-12 bounded purge: 20 rows per claim');
  assert((m.match(/interval '15 minutes'/g) || []).length === 2, 'L-12 rows live 15 minutes');
  assert(/ SECURITY DEFINER\n SET search_path = ''\n/.test(m), 'L-12 SECURITY DEFINER, search_path ""');
  assert(/REVOKE ALL ON TABLE public\.otp_attempts FROM PUBLIC, anon, authenticated, service_role;/.test(m) && !/CREATE POLICY/i.test(m) && !/GRANT [^;]* ON TABLE public\.otp_attempts/i.test(m), 'L-12 the table: no policy, no privilege for anyone');
  assert(/GRANT EXECUTE ON FUNCTION public\.fn_otp_attempt\(text, text\) TO service_role;/.test(m) && (m.match(/GRANT EXECUTE/g) || []).length === 1, 'L-12 EXECUTE service_role only');
  assert(!/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im.test(m), 'L-12 no transaction control');
  assert(fs.existsSync(path.join(ROOT, ROLLBACK)) && /DROP FUNCTION IF EXISTS public\.fn_otp_attempt\(text, text\);[\s\S]*DROP TABLE IF EXISTS public\.otp_attempts;/.test(read(ROLLBACK)), 'L-12 rollback file drops both');
}
test('L-12 migration 186 pins', async () => {
  checkMigration();
  await fires('L-12 six tries', null, null, async () => checkMigration({ [MIG]: mut('v_tries <= 5', 'v_tries <= 6')(read(MIG)) }));
  await fires('L-12 unbounded purge', null, null, async () => checkMigration({ [MIG]: mut('ORDER BY o.expires_at LIMIT 20);', 'ORDER BY o.expires_at);')(read(MIG)) }));
  await fires('L-12 grant to authenticated', null, null, async () => checkMigration({ [MIG]: mut('TO service_role;\n\nDO $$', 'TO service_role, authenticated;\n\nDO $$')(read(MIG)) }));
  await fires('L-12 a policy', null, null, async () => checkMigration({ [MIG]: mut('ALTER TABLE public.otp_attempts ENABLE ROW LEVEL SECURITY;', 'ALTER TABLE public.otp_attempts ENABLE ROW LEVEL SECURITY;\nCREATE POLICY p ON public.otp_attempts FOR SELECT USING (true);')(read(MIG)) }));
});

(async () => {
  let pass = 0;
  for (const [name, fn] of tests) {
    try {
      await fn();
      pass++;
      console.log(`  PASS  ${name}`);
    } catch (e) {
      console.log(`  FAIL  ${name}: ${String(e.message || e).slice(0, 300)}`);
    }
  }
  console.log(`OTP-ATTEMPT-LIMIT: ${pass}/${tests.length} passed · negative controls caught ${controls}`);
  process.exit(pass === tests.length ? 0 : 1);
})();
