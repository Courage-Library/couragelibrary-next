#!/usr/bin/env node
/**
 * AUTH-HARDEN-1 — offline gate (TS transpile + mocks; no network, no secrets).
 * Google ID-token path: a NEW account (no profile row yet) follows the email sign-up's rules, server-side.
 *   H-01 new account + registrations closed (AUTH_SIGNUP_ENABLED=false) → signup-closed; signed out; the just-created
 *        account removed; no profile, no redirect
 *   H-02 new account + 18+ gate on + no 18+ box (missing / false / "on" / "true" / 1) → age-required; same handling
 *   H-03 new account + 18+ gate on + box ticked (exactly true) → let in; profile created; 18+ recorded
 *   H-04 EXISTING account (has a profile) with registrations closed AND the gate on AND no box → let in exactly as
 *        before: no sign-out, no removal, no 18+ prompt here (the middleware gate handles existing users)
 *   H-05 the new-account lookup fails → generic, signed out, no profile (fails closed)
 *   H-06 Supabase settings unreadable ("unknown") → treated as open, like the email sign-up
 *   H-07 removal guards (pure): Google-only identities + created < 2 min + no profile — anything else is kept
 *   H-08 login page: the 18+ box next to Google only while registrations are open AND the gate is on; ?m=age-required
 *        renders the same fixed text as the action
 *   H-09 negative controls: the action with the new-account check removed / the refusal ignored / the profile created
 *        before the check → H-01 / H-02 FAIL (static order check catches each mutation)
 * CI MFA (QA admin / staff, owner decision 2026-11-14: no exemptions):
 *   H-10 TOTP helper = RFC 6238 test vectors (SHA-1); a non-base32 secret throws without echoing it
 *   H-11b MFA-LIST-400 (owner 2026-12-21): a refused code is retried up to 3 attempts in all, each in the next 30 s step + a
 *        random 2–12 s; one safe DIAG QS-MFAREFUSED line per refusal (status + Auth error code only), a WARN on recovery;
 *        MFA-STEP-RETRY (owner 2026-12-23): a failed set-session / list-factors step is retried too (3 attempts in all,
 *        a random 2–12 s between), one safe DIAG line per failed attempt (step, attempt, status, Auth code, Supabase's
 *        text as plain words only), a WARN on recovery, then the step's fixed error; 17 broken copies of qa-session.cjs
 *        are each caught (each control edits exactly one place: no retry, unbounded retry, secret / raw text in the log …)
 *   H-11c MFA-LIST-400-FIX (owner 2026-12-24): a gone session is never retried on the same tokens; a fresh AAL1 session is
 *        minted, at most 6 rounds (QS-MFASESSIONGONE-400, 27 Dec 2026: was 3); DIAG / WARN lines carry who=<admin|staff>
 *   H-11d QS-MFASESSIONGONE-400: MFA_SESSION_ROUNDS ≥ (CI jobs that run QA-SESSION-PROBE in parallel, read from
 *        ci-gates.yml) + 1 — a new parallel shard fails offline until the rounds grow with it
 *   H-11 qa-session elevateToAal2 (mocked Supabase): verified factor + right code → AAL2 tokens; a rejected first code
 *        → one retry with the next step's code; no factor → MFA_NOT_ENROLLED; wrong secret → MFA_CODE_REJECTED; network
 *        → MFA_VERIFY_FAILED; the secret and the codes never appear in any error; the student never has a secret
 *   H-12 secrets: QA_ADMIN_TOTP_SECRET / QA_STAFF_TOTP_SECRET reach ONLY live-journeys, live-gates, live-gates-tail and
 *        check-claims (each environment ci-live), ONLY from GitHub secrets; both are
 *        in log-scan's secret list; nothing in scripts/lib/totp.cjs or qa-session.cjs logs a secret or a code
 *   H-13 CI switch: workflow_dispatch input admin_mfa (default false) → ADMIN_MFA_REQUIRED for the live jobs' server
 * Run: node scripts/test_auth_harden1.cjs
 */
require('./db/safe-net.cjs'); // SAFE-NET
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const info = await fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 1200)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

const GOOD_TOKEN = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJoMSJ9.c2lnbmF0dXJl';
const CLIENT_ID = 'harden1-client.apps.googleusercontent.com';

(async () => {
  // ---------- harness (as scripts/test_auth1_2b1.cjs): TS transpile + @/ alias + mocks ----------
  const ts = require('typescript');
  const origResolve = Module._resolveFilename;
  Module._resolveFilename = function (request, parent, isMain, options) {
    if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
    return origResolve.call(this, request, parent, isMain, options);
  };
  const transpile = (module, filename) => {
    const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } });
    module._compile(out.outputText, filename);
  };
  require.extensions['.ts'] = transpile;
  require.extensions['.tsx'] = transpile;

  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://harden1-test.example.invalid';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test-key';
  process.env.AUTH_GOOGLE_ENABLED = 'true';
  process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID = CLIENT_ID;
  delete process.env.AUTH_CAPTCHA_ENABLED;

  const jar = new Map();
  const spy = { signOut: 0, deleted: [], audits: [], profiles: [], ageRecorded: 0, logs: [] };
  const world = { user: null, hasProfile: false, lookupError: false, settings: { disable_signup: false }, settingsFail: false };
  class RedirectSignal extends Error {
    constructor(url) {
      super(`NEXT_REDIRECT ${url}`);
      this.url = url;
    }
  }
  const React = require('react');
  const MOCKS = {
    'server-only': {},
    'next/cache': { revalidatePath: () => undefined, revalidateTag: () => undefined, unstable_cache: (fn) => fn }, // AUTH-UX-1: auth pages read the paywall switch (display only)
    'next/headers': {
      cookies: async () => ({
        get: (n) => (jar.has(n) ? { name: n, value: jar.get(n) } : undefined),
        getAll: () => [...jar].map(([name, value]) => ({ name, value })),
        set: (n, v) => jar.set(n, v),
        delete: (o) => jar.delete(typeof o === 'string' ? o : o.name),
      }),
      headers: async () => new Map(),
    },
    'next/navigation': {
      redirect: (url) => {
        throw new RedirectSignal(String(url));
      },
      useSearchParams: () => new URLSearchParams(),
      useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
      usePathname: () => '/auth/login',
    },
    'next/script': { __esModule: true, default: (p) => React.createElement('script', { src: p.src }) },
    '@/lib/supabase/server': {
      createServerSupabaseClient: async () => ({
        auth: {
          signInWithIdToken: async () => ({ data: { user: world.user, session: {} }, error: null }),
          getUser: async () => ({ data: { user: world.user }, error: null }),
          signOut: async () => (spy.signOut++, { error: null }),
        },
      }),
      createAdminServerSupabaseClient: () => ({
        from: (t) => ({
          select: () => ({ eq: () => ({ maybeSingle: async () => (world.lookupError ? { data: null, error: { message: 'x' } } : { data: world.hasProfile ? { id: world.user.id } : null, error: null }) }) }),
          // IDENTITY-GUARD-G07: the guarded delete writes one audit row
          insert: async (row) => (spy.audits.push({ t, row }), { error: null }),
        }),
        // IDENTITY-GUARD-G07: the guarded delete re-reads the account by id before deleting it
        auth: { admin: { getUserById: async (id) => ({ data: { user: world.user && world.user.id === id ? world.user : null }, error: null }), deleteUser: async (id) => (spy.deleted.push(id), { error: null }) } },
      }),
    },
    '@/services/user-profile.service': { UserProfileService: { ensureProfile: async (u) => (spy.profiles.push(u), null) } },
    '@/lib/auth/age-confirm': {
      recordAgeConfirmation: async () => (spy.ageRecorded++, true),
      syncAgeConfirmationOnSignIn: async () => undefined,
    },
  };
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(MOCKS, request)) return MOCKS[request];
    return origLoad.call(this, request, parent, isMain);
  };
  // Supabase public settings (getSignupAvailability): mocked fetch, never the network
  global.fetch = async () => {
    if (world.settingsFail) throw new TypeError('fetch failed');
    return { ok: true, json: async () => world.settings };
  };
  const origError = console.error;
  console.error = (...a) => spy.logs.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));

  const core = require(path.join(ROOT, 'lib/auth/google-nonce-core.ts'));
  const signin = require(path.join(ROOT, 'lib/auth/google-signin.ts'));
  const messages = require(path.join(ROOT, 'lib/auth/messages.ts'));
  const actions = require(path.join(ROOT, 'app/(site)/auth/google-actions.ts'));

  const newUser = (over = {}) => ({ id: 'h1-new', email: 'h1@example.test', created_at: new Date(Date.now() - 3000).toISOString(), identities: [{ provider: 'google' }], app_metadata: {}, user_metadata: {}, ...over });
  const reset = (over = {}) => {
    spy.signOut = 0;
    spy.deleted.length = 0;
    spy.audits.length = 0;
    spy.profiles.length = 0;
    spy.ageRecorded = 0;
    spy.logs.length = 0;
    Object.assign(world, { user: newUser(), hasProfile: false, lookupError: false, settings: { disable_signup: false }, settingsFail: false }, over);
  };
  const env = ({ signup, age }) => {
    if (signup === false) process.env.AUTH_SIGNUP_ENABLED = 'false';
    else delete process.env.AUTH_SIGNUP_ENABLED;
    if (age) process.env.AGE_GATE_ENABLED = 'true';
    else delete process.env.AGE_GATE_ENABLED;
  };
  const call = async (ageConfirmed) => {
    jar.set(core.GOOGLE_NONCE_COOKIE, core.randomRawNonce());
    try {
      const result = await actions.signInWithGoogleAction(GOOD_TOKEN, '/dashboard', undefined, ageConfirmed);
      // AUTH-SIGNED-IN-REDIRECT (owner 24 Dec 2026): a success RETURNS the safe target (the button leaves with a full page
      // load) instead of a server redirect — the same "let in, to here" outcome
      if (result && result.code === 'signed-in') return { redirect: result.to };
      return { result };
    } catch (e) {
      if (e instanceof RedirectSignal) return { redirect: e.url };
      throw e;
    }
  };

  await test('H-01 NEW Google account + registrations closed → signup-closed; signed out; just-created account removed; no profile', async () => {
    reset();
    env({ signup: false, age: false });
    const r = await call(true);
    assert(r.result && r.result.code === 'signup-closed', JSON.stringify(r));
    assert(spy.signOut === 1 && spy.deleted.length === 1 && spy.audits.length === 1 && spy.audits[0].t === "admin_audit_logs" && spy.audits[0].row.target_id === spy.deleted[0] && spy.profiles.length === 0, JSON.stringify(spy));
    // the Supabase project switch alone closes it too
    reset({ settings: { disable_signup: true } });
    env({ signup: true, age: false });
    const r2 = await call(true);
    assert(r2.result && r2.result.code === 'signup-closed' && spy.profiles.length === 0, `project switch: ${JSON.stringify(r2)}`);
    assert(!spy.logs.join(' ').includes('h1@example.test') && !spy.logs.join(' ').includes('h1-new'), 'an e-mail or id was logged');
    return 'app flag + project switch → refused';
  });

  await test('H-02 NEW Google account + 18+ gate on + no 18+ box → age-required; signed out; removed; no profile', async () => {
    const inputs = [undefined, false, 'on', 'true', 1, null];
    for (const v of inputs) {
      reset();
      env({ signup: true, age: true });
      const r = await call(v);
      assert(r.result && r.result.code === 'age-required', `${JSON.stringify(v)} → ${JSON.stringify(r)}`);
      assert(spy.signOut === 1 && spy.deleted.length === 1 && spy.profiles.length === 0 && spy.ageRecorded === 0, JSON.stringify(spy));
    }
    return `${inputs.length} non-true inputs refused`;
  });

  await test('H-03 NEW Google account + gate on + box ticked → let in; profile created; 18+ recorded', async () => {
    reset();
    env({ signup: true, age: true });
    const r = await call(true);
    assert(r.redirect === '/dashboard', JSON.stringify(r));
    assert(spy.profiles.length === 1 && spy.ageRecorded === 1 && spy.signOut === 0 && spy.deleted.length === 0, JSON.stringify(spy));
    // gate off: a new account needs no box
    reset();
    env({ signup: true, age: false });
    const r2 = await call(undefined);
    assert(r2.redirect === '/dashboard' && spy.profiles.length === 1 && spy.ageRecorded === 0, JSON.stringify(r2));
    return 'let in; 18+ recorded only when the gate is on';
  });

  await test('H-04 EXISTING account: closed registrations + gate on + no box → let in as before (no sign-out / removal / 18+ here)', async () => {
    reset({ hasProfile: true, user: newUser({ id: 'h1-old', created_at: '2026-01-01T00:00:00Z' }) });
    env({ signup: false, age: true });
    const r = await call(undefined);
    assert(r.redirect === '/dashboard', JSON.stringify(r));
    assert(spy.signOut === 0 && spy.deleted.length === 0 && spy.profiles.length === 1 && spy.ageRecorded === 0, JSON.stringify(spy));
    return 'unaffected';
  });

  await test('H-05 the new-account lookup fails → generic; signed out; no profile (fails closed)', async () => {
    reset({ lookupError: true });
    env({ signup: true, age: false });
    const r = await call(true);
    assert(r.result && r.result.code === 'generic' && spy.signOut === 1 && spy.profiles.length === 0 && spy.deleted.length === 0, JSON.stringify({ r, spy }));
    return 'fails closed';
  });

  await test('H-06 Supabase settings unreadable → "unknown" → treated as open (as the email sign-up)', async () => {
    reset({ settingsFail: true });
    env({ signup: true, age: false });
    const r = await call(undefined);
    assert(r.redirect === '/dashboard' && spy.profiles.length === 1, JSON.stringify(r));
    assert(signin.newGoogleAccountRefusal({ signup: 'unknown', ageGate: false, ageConfirmed: false }) === null, 'unknown must not refuse');
    return 'open';
  });

  await test('H-07 removal guards: only Google-only, created < 2 min, no profile — everything else is kept', () => {
    const now = Date.parse('2026-11-14T12:00:00Z');
    const at = (sec) => new Date(now - sec * 1000).toISOString();
    const ok = (u, prof = false) => signin.isRemovableRefusedGoogleAccount(u, prof, now);
    assert(ok({ created_at: at(5), identities: [{ provider: 'google' }] }) === true, 'fresh google-only');
    const kept = [
      [{ created_at: at(5), identities: [{ provider: 'google' }] }, true, 'has a profile'],
      [{ created_at: at(5), identities: [{ provider: 'google' }, { provider: 'email' }] }, false, 'linked e-mail identity'],
      [{ created_at: at(5), identities: [{ provider: 'email' }] }, false, 'e-mail only'],
      [{ created_at: at(5), identities: [] }, false, 'no identities'],
      [{ created_at: at(5) }, false, 'identities missing'],
      [{ created_at: at(600), identities: [{ provider: 'google' }] }, false, '10 min old'],
      [{ created_at: 'not a date', identities: [{ provider: 'google' }] }, false, 'bad date'],
      [{ created_at: new Date(now + 60000).toISOString(), identities: [{ provider: 'google' }] }, false, 'in the future'],
      [null, false, 'no user'],
    ];
    for (const [u, prof, why] of kept) assert(ok(u, prof) === false, `removed although: ${why}`);
    return `${kept.length} cases kept`;
  });

  await test('H-08 sign-in: no consent box ever, never sends it; Create account: consent + Sign up with Google; age-required → /auth/signup?m=new-account', async () => {
    const { renderToStaticMarkup } = require('react-dom/server');
    const loginPage = require(path.join(ROOT, 'app/(auth)/auth/login/page.tsx')).default;
    // the page reads a nonce hash for the button: give it a fresh raw nonce on the "request"
    // AUTH-UX-1 (owner decision 1; re-pointed, rule kept — a NEW Google account always needs the consent): sign-in shows
    // NO consent box in any configuration and never sends the consent; Create account shows the consent box + "Sign up
    // with Google" (the same button); the server refusal reloads to Create account (?m=new-account)
    const signupPage = require(path.join(ROOT, 'app/(auth)/auth/signup/page.tsx')).default;
    const out = {};
    for (const [signup, age] of [[true, true], [true, false], [false, true]]) {
      reset({ settings: { disable_signup: !signup } });
      env({ signup, age });
      jar.set(core.GOOGLE_NONCE_COOKIE, core.randomRawNonce());
      const html = renderToStaticMarkup(await loginPage());
      out[`login ${signup ? 'open' : 'closed'}/${age ? 'gate' : 'nogate'}`] = /data-google-age|data-consent|name="ageConfirmed"|name="googleAgeConfirmed"/.test(html) ? 'consent' : html.includes('data-google-signin="login"') ? 'google' : 'none';
    }
    assert(Object.values(out).every((v) => v === 'google'), `sign-in: ${JSON.stringify(out)}`);
    reset({ settings: { disable_signup: false } });
    env({ signup: true, age: true });
    jar.set(core.GOOGLE_NONCE_COOKIE, core.randomRawNonce());
    const su = renderToStaticMarkup(await signupPage());
    assert(/data-consent=""/.test(su) && /name="ageConfirmed"/.test(su) && su.includes('data-google-signin="signup"') && !/name="ageConfirmed"[^>]*checked/.test(su), 'Create account: consent box (never pre-ticked) + "Sign up with Google" missing');
    const b = read('components/auth/google-signin-button.tsx');
    const g0 = require(path.join(ROOT, 'lib/auth/google-signin.ts'));
    // the callback: block (no action call) on Create account without the box; the consent only from Create account, ticked
    const cb = b.slice(b.indexOf('callback: (response) =>'), b.indexOf('gsi.renderButton('));
    assert(/const decision = googleCallbackDecision\(surface, consent\?\.isTicked\(\)\);\s*if \(decision === "block"\) \{\s*consent\?\.onBlocked\(\);\s*return;\s*\}\s*const ageConfirmed = decision === "call-with-consent";/.test(cb) && cb.indexOf('if (decision === "block")') < cb.indexOf('signInWithGoogleAction(') && /signInWithGoogleAction\(credential, next, undefined, ageConfirmed\)/.test(cb) /* AUTH-HARDEN-1-CAPTCHA: no Turnstile token on the Google path (owner decision 2); ageConfirmed stays 4th */, 'the Google button may send the consent from sign-in, or call the action without the box ticked');
    const d = g0.googleCallbackDecision;
    assert(d('login', true) === 'call-without-consent' && d('login', false) === 'call-without-consent' && d('login', undefined) === 'call-without-consent' && d('signup', true) === 'call-with-consent' && d('signup', false) === 'block' && d('signup', undefined) === 'block', 'googleCallbackDecision');
    const g = require(path.join(ROOT, 'lib/auth/google-signin.ts'));
    assert(g.googleRetryUrl('age-required', '/dashboard', 'login') === '/auth/signup?m=new-account&next=%2Fdashboard' && g.googleRetryUrl('google-failed', '', 'login') === '/auth/login?m=google-failed' && g.googleRetryUrl('google-failed', '', 'signup') === '/auth/signup?m=google-failed', 'retry targets');
    const n = messages.authNotice('age-required');
    assert(n && n.text === messages.AUTH_ERRORS['age-required'] && n.tone === 'error' && !/\d/.test(n.text), 'notice text ≠ action text (or carries an age number)');
    assert(messages.authNotice('new-account') && /Accept the Terms and Privacy Policy to create your account/.test(messages.authNotice('new-account').text), 'new-account notice');
    return `${JSON.stringify(out)} · signup: consent + Google · age-required → /auth/signup?m=new-account`;
  });

  /** static order check on the action: lookup → refusal (sign out + removal + return) → profile → 18+ record */
  function orderCheck(src) {
    const stripped = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1'); // comments are not code
    const body = stripped.slice(stripped.indexOf('export async function signInWithGoogleAction'));
    const iLookup = body.indexOf('isNew = await isNewAccount(user.id)');
    const iRefusal = body.indexOf('const refusal = newGoogleAccountRefusal(');
    const iReturn = body.indexOf('return fail(refusal);');
    const iProfile = body.indexOf('await UserProfileService.ensureProfile(user)');
    if (iLookup < 0 || iRefusal < 0 || iReturn < 0 || iProfile < 0) return 'missing step';
    if (!(iLookup < iRefusal && iRefusal < iReturn && iReturn < iProfile)) return 'wrong order (the profile must come after the check)';
    if (!/if \(isNew\) \{\n\s+const refusal/.test(body)) return 'the refusal must apply to new accounts';
    const block = body.slice(iRefusal, iReturn);
    if (!/signOut\(/.test(block) || !/removeRefusedGoogleAccount\(user, refusal\)/.test(block)) return 'a refusal must sign out and remove (with its fixed reason — IDENTITY-GUARD-G07 audit)';
    if (!/ageConfirmed: ageOk/.test(body) || !/const ageOk = ageConfirmed === true;/.test(body)) return 'only exactly true counts as 18+';
    return null;
  }

  await test('H-09 negative controls: mutated actions are caught (order / refusal ignored / check removed / lax 18+)', () => {
    const SRC = read('app/(site)/auth/google-actions.ts');
    assert(orderCheck(SRC) === null, `real source: ${orderCheck(SRC)}`);
    const muts = {
      'check removed': SRC.replace('    const refusal = newGoogleAccountRefusal(', '    const refusal = null && newGoogleAccountRefusal('),
      'refusal ignored': SRC.replace('      return fail(refusal);', '      // return fail(refusal);'),
      'profile before the check': SRC.replace('  // AUTH-HARDEN-1: a NEW account must pass the sign-up rules', '  await UserProfileService.ensureProfile(user);\n  // AUTH-HARDEN-1: a NEW account must pass the sign-up rules').replace(/\n  \/\/ insert-only profile \(#60\)[^\n]*\n  await UserProfileService\.ensureProfile\(user\);/, ''),
      'lax 18+ input': SRC.replace('const ageOk = ageConfirmed === true;', 'const ageOk = Boolean(ageConfirmed);'),
      'no sign-out on refusal': SRC.replace(/(const refusal = newGoogleAccountRefusal[\s\S]*?)await supabase\.auth\.signOut\(\{ scope: "local" \}\)\.catch\(\(\) => undefined\);/, '$1'),
    };
    for (const [k, m] of Object.entries(muts)) {
      assert(m !== SRC, `${k}: mutation did not apply`);
      assert(orderCheck(m) !== null, `${k}: not caught`);
    }
    return `${Object.keys(muts).length} mutations caught`;
  });

  console.error = origError;

  // ---------- CI MFA ----------
  const { totp, hotp, base32Decode } = require('./lib/totp.cjs');
  await test('H-10 TOTP = RFC 6238 test vectors (SHA-1); a non-base32 secret throws without echoing it', () => {
    const key = Buffer.from('12345678901234567890');
    const vectors = [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']];
    for (const [t, want] of vectors) assert(hotp(key, Math.floor(t / 30), 8) === want, `t=${t}`);
    assert(totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', { time: 59000 }) === '287082', 'base32 path');
    assert(base32Decode('gezd gnbv-gy3t qojq').equals(Buffer.from('1234567890')), 'base32 tolerant of case / spaces / dashes');
    try {
      totp('NOT*BASE32-SECRET-XYZ1', { time: 0 });
      throw new Error('accepted a bad secret');
    } catch (e) {
      assert(!String(e.message).includes('NOT*BASE32') && /not base32/.test(e.message), e.message);
    }
    return `${vectors.length} vectors`;
  });

  await test('H-11 elevateToAal2: right code → AAL2; rejected first code → one retry; not enrolled / wrong secret / network → fixed codes; no secret in errors', async () => {
    const qa = require('./live/qa-session.cjs');
    const SECRET = 'JBSWY3DPEHPK3PXP';
    const jwt = (aal) => `x.${Buffer.from(JSON.stringify({ aal })).toString('base64url')}.y`;
    const mk = ({ factors = [{ id: 'f1', status: 'verified' }], verify }) => {
      const seen = [];
      return {
        seen,
        supabase: {
          createClient: () => ({
            auth: {
              setSession: async () => ({ error: null }),
              mfa: {
                listFactors: async () => ({ data: { totp: factors }, error: null }),
                challengeAndVerify: async (a) => (seen.push(a.code), verify(a, seen.length)),
              },
            },
          }),
        },
      };
    };
    let clock = Date.parse('2026-11-14T12:00:10Z');
    const deps = (m) => ({ supabase: m.supabase, now: () => clock, sleep: async (ms) => { clock += ms; } });
    const cfg = { url: 'https://x.invalid', anon: 'anon' };
    const s0 = { access_token: jwt('aal1'), refresh_token: 'r1', expires_at: 0 };
    const ok = { data: { access_token: jwt('aal2'), refresh_token: 'r2', expires_in: 3600 }, error: null };
    const bad = { data: null, error: { status: 422, message: 'Invalid TOTP code entered' } };

    // right code first time
    let m = mk({ verify: (a) => (a.code === totp(SECRET, { time: clock }) ? ok : bad) });
    let s = await qa.elevateToAal2(s0, SECRET, cfg, deps(m));
    assert(qa.aalOf(s.access_token) === 'aal2' && s.refresh_token === 'r2' && m.seen.length === 1, 'first code');
    // first code rejected → next step's code
    clock = Date.parse('2026-11-14T12:00:29Z');
    m = mk({ verify: (a, n) => (n === 1 ? bad : ok) });
    s = await qa.elevateToAal2(s0, SECRET, cfg, deps(m));
    assert(qa.aalOf(s.access_token) === 'aal2' && m.seen.length === 2 && m.seen[0] !== m.seen[1], 'retry with a fresh code');
    // failures → fixed codes, never the secret or a code
    const cases = [
      [mk({ factors: [], verify: () => ok }), 'QA_SESSION_MFA_NOT_ENROLLED'],
      [mk({ factors: [{ id: 'f1', status: 'unverified' }], verify: () => ok }), 'QA_SESSION_MFA_NOT_ENROLLED'],
      [mk({ verify: () => bad }), 'QA_SESSION_MFA_CODE_REJECTED'],
      [mk({ verify: () => ({ data: null, error: { status: 0, message: 'fetch failed' } }) }), 'QA_SESSION_MFA_VERIFY_FAILED'],
    ];
    for (const [mm, want] of cases) {
      try {
        await qa.elevateToAal2(s0, SECRET, cfg, deps(mm));
        throw new Error(`no error (want ${want})`);
      } catch (e) {
        assert(e.code === want, `${e.code} (want ${want})`);
        assert(!String(e.message).includes(SECRET) && !mm.seen.some((c) => String(e.message).includes(c)), 'secret / code in the error');
      }
    }
    // the student never has a TOTP secret; admin / staff read theirs from the env only
    const env = (k) => ({ QA_ADMIN_TOTP_SECRET: 'AAAA', QA_STAFF_TOTP_SECRET: 'BBBB' })[k];
    assert(qa.totpSecretFor('qa-student@courage-library.test', { env }) === null, 'student');
    assert(qa.totpSecretFor('qa-admin@courage-library.test', { env }) === 'AAAA' && qa.totpSecretFor('qa-staff@courage-library.test', { env }) === 'BBBB', 'admin / staff');
    assert(qa.totpSecretFor('qa-admin@courage-library.test', { env: () => undefined }) === null, 'not configured → null (AAL1)');
    return `2 successes, ${cases.length} fixed failure codes`;
  });

  await test('H-11b MFA-LIST-400 retry: 3 attempts, next step + random 2–12 s, one safe DIAG line per refusal; set-session / list-factors retried 3× (random 2–12 s) with safe text per attempt; WARN on recovery; broken variants caught', async () => {
    const path = require('path');
    const Module = require('module');
    const { diagLines } = require('./ci/run-quiet.cjs');
    const QS = path.join(__dirname, 'live', 'qa-session.cjs');
    const SECRET = 'JBSWY3DPEHPK3PXP';
    const jwt = (aal) => `x.${Buffer.from(JSON.stringify({ aal })).toString('base64url')}.y`;
    const ok = { data: { access_token: jwt('aal2'), refresh_token: 'r2', expires_in: 3600 }, error: null };
    // a refusal whose message carries text that must never be logged; its Auth code is a fixed token
    const bad = (code) => ({ data: null, error: { name: 'AuthApiError', status: 422, code, message: 'Invalid TOTP code entered SECRETISH-123456' } });
    const load = (src) => { const m = new Module(QS, null); m.filename = QS; m.paths = Module._nodeModulePaths(path.dirname(QS)); m._compile(src, QS); return m.exports; };
    // runs one elevation against a mocked Auth; returns what it did (codes tried, sleeps, log lines, result / error)
    const runOnce = async (qa, verify, jitter, steps = {}) => {
      let clock = Date.parse('2026-11-14T12:00:29Z');
      const seen = [], sleeps = [], logs = [], landed = [], calls = { set: 0, list: 0 };
      // a step answer is fixed or a function of the call number; > 10 calls is a runaway retry (stops the run)
      const answer = (key, dflt) => { calls[key]++; if (calls[key] > 10) throw new Error('RUNAWAY'); const v = steps[key]; return typeof v === 'function' ? v(calls[key]) : (v || dflt); };
      const supabase = { createClient: () => ({ auth: { setSession: async () => answer('set', { error: null }), mfa: {
        listFactors: async () => answer('list', { data: { totp: [{ id: 'f1', status: 'verified' }] }, error: null }),
        challengeAndVerify: async (a) => (seen.push(a.code), verify(seen.length)),
      } } }) };
      const deps = { supabase, now: () => clock, sleep: async (ms) => { sleeps.push(ms); clock += ms; landed.push((clock / 1000) % 30); }, log: (l) => logs.push(l) };
      if (jitter) deps.mfaJitterMs = jitter;
      const s0 = { access_token: jwt('aal1'), refresh_token: 'r1', expires_at: 0 };
      try { return { seen, sleeps, logs, landed, calls, s: await qa.elevateToAal2(s0, SECRET, { url: 'https://x.invalid', anon: 'anon' }, deps) }; }
      catch (e) { return { seen, sleeps, logs, landed, calls, err: e }; }
    };
    const check = async (qa) => {
      const p = [];
      // 1. refused twice, third code accepted → AAL2; three distinct codes; 2 DIAG lines + 1 WARN
      const a = await runOnce(qa, (n) => (n < 3 ? bad('mfa_verification_failed') : ok));
      if (!a.s || qa.aalOf(a.s.access_token) !== 'aal2') p.push('third attempt does not reach AAL2');
      if (a.seen.length !== 3 || new Set(a.seen).size !== 3) p.push(`attempts ${a.seen.length}, distinct codes ${new Set(a.seen).size} (want 3 / 3)`);
      const diag = a.logs.filter((l) => l.startsWith('DIAG '));
      // MFA-LIST-400-FIX: the line carries the TOTP window (0, 1, 2 …: each retry in a new one), the error class, Supabase's
      // text as plain words (SECRETISH-123456 dropped) and the clock skew (none: the mock sends no Date header)
      const want2 = [1, 2].map((n) => `DIAG QS-MFAREFUSED attempt=${n} window=${n - 1} status=422 code=mfa_verification_failed err=AuthApiError text=Invalid_TOTP_code_entered skew=none`);
      if (JSON.stringify(diag) !== JSON.stringify(want2)) p.push(`refusal lines: ${JSON.stringify(diag)}`);
      if (a.logs.filter((l) => /^ {2}WARN {2}QS-MFARETRY /.test(l)).length !== 1) p.push('no WARN QS-MFARETRY line on recovery');
      // 2. every log line is safe: run-quiet's strict DIAG format, no secret, no TOTP code, no message text
      for (const l of a.logs) {
        if (l.startsWith('DIAG ') && diagLines(`  FAIL  X\n${l}`, 1, [SECRET]).length !== 1) p.push(`DIAG line not echoable: ${l}`);
        if (l.includes(SECRET) || a.seen.some((c) => l.includes(c)) || /SECRETISH|123456/.test(l)) p.push(`unsafe log line: ${l}`);
      }
      const odd = await runOnce(qa, (n) => (n < 2 ? bad('Invalid code 123456 for user x@y') : ok));
      if (!odd.logs.some((l) => / code=other err=/.test(l))) p.push('a non-token Auth code is logged as is (want code=other)');
      // 3. always refused → exactly 3 attempts, then MFA_CODE_REJECTED with the status
      const r = await runOnce(qa, () => bad('mfa_verification_failed'));
      if (!r.err || r.err.code !== 'QA_SESSION_MFA_CODE_REJECTED' || r.err.status !== 422) p.push(`always refused → ${r.err ? r.err.code + '/' + r.err.status : 'no error'}`);
      if (r.seen.length !== 3 || r.sleeps.length !== 2) p.push(`always refused: ${r.seen.length} attempts / ${r.sleeps.length} waits (want 3 / 2)`);
      // 4. each wait lands 2–12 s into a NEW step (default random jitter), and the jitter varies between runs
      const offs = [];
      for (let i = 0; i < 40; i++) {
        const x = await runOnce(qa, () => bad('mfa_verification_failed'));
        for (const o of x.landed) offs.push(o);
      }
      if (offs.some((o) => o < 2 || o > 12)) p.push(`a retry landed ${offs.find((o) => o < 2 || o > 12)} s into its step (want 2–12)`);
      if (new Set(offs.map((o) => Math.floor(o))).size < 5) p.push(`retry offsets barely vary: ${[...new Set(offs.map((o) => Math.floor(o)))].join(',')}`);
      // 6. MFA-STEP-RETRY: a failed set-session / list-factors step is retried (3 attempts in all, a random 2–12 s between),
      //    one safe DIAG line per failed attempt with Supabase's text as plain words, then the step's fixed error
      const LEAKY = 'Refresh Token Not Found: SECRETISH-123456 JBSWY3DPEHPK3PXP JBSWY eyJhbGciOiJIUzI1NiJ9.e30.x user@x.test https://x.invalid/a';
      const step400 = { data: null, error: { name: 'AuthApiError', status: 400, code: 'refresh_token_not_found', message: LEAKY } };
      const okList = { data: { totp: [{ id: 'f1', status: 'verified' }] }, error: null };
      for (const [step, key, want] of [['setsession', 'set', 'QA_SESSION_MFA_SET_SESSION_FAILED'], ['listfactors', 'list', 'QA_SESSION_MFA_LIST_FAILED']]) {
        const x = await runOnce(qa, () => ok, null, { [key]: step400 });
        if (!x.err || x.err.code !== want || x.err.status !== 400 || x.seen.length !== 0) p.push(`${step} always 400 → ${x.err ? x.err.code + '/' + x.err.status : 'no error'} after ${x.seen.length} verify call(s)`);
        if (x.calls[key] !== 3) p.push(`${step} always 400: ${x.calls[key]} attempt(s) (want 3)`);
        if (x.sleeps.length !== 2 || x.sleeps.some((ms) => ms < 2000 || ms > 12000)) p.push(`${step} waits ${JSON.stringify(x.sleeps)} (want 2, each 2–12 s)`);
        const want3 = [1, 2, 3].map((n) => `DIAG QS-MFASTEPFAILED step=${step} attempt=${n} status=400 code=refresh_token_not_found err=AuthApiError text=Refresh_Token_Not_Found skew=none`);
        if (JSON.stringify(x.logs) !== JSON.stringify(want3)) p.push(`${step} 400 logs ${JSON.stringify(x.logs)} (want one line per attempt)`);
        for (const l of x.logs) {
          if (diagLines(`  FAIL  X\n${l}`, 1, [SECRET]).length !== 1) p.push(`${step}: DIAG line not echoable: ${l}`);
          if (/SECRETISH|123456|JBSWY|eyJ|@|https?:/.test(l)) p.push(`${step}: unsafe log line: ${l}`);
        }
        // fails once, then recovers → AAL2, one DIAG line + one WARN
        const y = await runOnce(qa, () => ok, null, { [key]: (n) => (n === 1 ? step400 : key === 'list' ? okList : { error: null }) });
        if (!y.s || qa.aalOf(y.s.access_token) !== 'aal2') p.push(`${step}: no recovery on attempt 2`);
        if (y.logs.filter((l) => l.startsWith('DIAG QS-MFASTEPFAILED')).length !== 1 || y.logs.filter((l) => /^ {2}WARN {2}QS-MFASTEPRETRY recovered on attempt 2\/3 /.test(l)).length !== 1) p.push(`${step} recovery logs ${JSON.stringify(y.logs)}`);
      }
      // the step waits vary (random 2–12 s, not a fixed pause)
      const stepWaits = [];
      for (let i = 0; i < 20; i++) stepWaits.push(...(await runOnce(qa, () => ok, null, { set: step400 })).sleeps);
      if (new Set(stepWaits.map((ms) => Math.floor(ms / 1000))).size < 4) p.push(`step waits barely vary: ${[...new Set(stepWaits)].slice(0, 6).join(',')}`);
      // an empty or all-unsafe text degrades to none / other
      const t0 = await runOnce(qa, () => ok, null, { set: { data: null, error: { status: 400, code: 'x', message: '' } } });
      const t1 = await runOnce(qa, () => ok, null, { set: { data: null, error: { status: 400, code: 'x', message: 'eyJabc.def 9f8e7d user@x.test' } } });
      if (!/ text=none skew=none$/.test(t0.logs[0] || '') || !/ text=other skew=none$/.test(t1.logs[0] || '')) p.push(`empty / unsafe text → ${t0.logs[0]} | ${t1.logs[0]}`);
      // 5. a 5xx / network error is never retried (fail fast, as before)
      const n5 = await runOnce(qa, () => ({ data: null, error: { status: 503, code: 'x' } }));
      if (!n5.err || n5.err.code !== 'QA_SESSION_MFA_VERIFY_FAILED' || n5.seen.length !== 1) p.push('a 503 is retried');
      return p;
    };
    const real = await check(require('./live/qa-session.cjs'));
    assert(real.length === 0, real.join(' · '));
    // negative controls: each broken copy of qa-session.cjs must fail check()
    const src = fs.readFileSync(QS, 'utf8');
    const mut = (name, from, to) => { assert(src.split(from).length === 2, `control anchor missing or not unique: ${name}`); return [name, src.replace(from, to)]; };
    const controls = [
      mut('2 attempts (the old rule)', 'const MFA_ATTEMPTS = 3;', 'const MFA_ATTEMPTS = 2;'),
      mut('no jitter (+1 s, the old wait)', 'await sleep(TOTP_STEP_MS - (now() % TOTP_STEP_MS) + mfaJitterMs(deps));', 'await sleep(TOTP_STEP_MS - (now() % TOTP_STEP_MS) + 1000);'),
      mut('fixed jitter', ": 2000 + Math.floor(Math.random() * 10001));", ": 7000);"),
      mut('message text logged (refusal line)', 'window=${window} status=${status} code=${safeAuthCode(err && err.code)} err=${safeErrName(err)} text=${safeAuthText(err && err.message, secret)}', 'window=${window} status=${status} code=${safeAuthCode(err && err.code)} err=${safeErrName(err)} text=${err && err.message}'),
      mut('raw Supabase text logged (step line: secret, token, e-mail)', 'attempt=${attempt} status=${status} code=${safeAuthCode(err && err.code)} err=${safeErrName(err)} text=${safeAuthText(err && err.message, secret)}', 'attempt=${attempt} status=${status} code=${safeAuthCode(err && err.code)} err=${safeErrName(err)} text=${String(err && err.message).replace(/\\s+/g, "_")}'),
      mut('digits / dashes kept in the text', 'filter((w) => /^[A-Za-z]{1,20}[.,:;!?]?$/.test(w))', 'filter((w) => /^[A-Za-z0-9-]{1,20}[.,:;!?]?$/.test(w))'),
      mut('a word of the TOTP secret kept in the text', '    .filter((w) => !(w.length >= 4 && sec.includes(w.toUpperCase())));', '    ;'),
      mut('no text in the step line', 'attempt=${attempt} status=${status} code=${safeAuthCode(err && err.code)} err=${safeErrName(err)} text=${safeAuthText(err && err.message, secret)} skew', 'attempt=${attempt} status=${status} code=${safeAuthCode(err && err.code)} err=${safeErrName(err)} skew'),
      mut('raw Auth code logged', "const safeAuthCode = (c) => (typeof c === 'string' && /^[a-z0-9_]{1,40}$/.test(c) ? c : 'other');", "const safeAuthCode = (c) => String(c);"),
      mut('no refusal line', '      log(mfaRefusalLine(attempt, refused, Math.floor(codeAt / TOTP_STEP_MS) - ctx.w0, secret, ctx.probe.skew));\n', ''),
      mut('no window in the refusal line (all 0)', 'log(mfaRefusalLine(attempt, refused, Math.floor(codeAt / TOTP_STEP_MS) - ctx.w0,', 'log(mfaRefusalLine(attempt, refused, 0,'),
      mut('no WARN on recovery', "        if (attempt > 1) log(", "        if (false) log("),
      mut('step failure not logged', '    log(mfaStepLine(failed[0], failed[1], step, secret, ctx.probe.skew));\n', ''),
      mut('no step retry (the old rule)', 'const MFA_STEP_ATTEMPTS = 3;', 'const MFA_STEP_ATTEMPTS = 1;'),
      mut('unbounded step retry', 'for (let step = 1; step <= MFA_STEP_ATTEMPTS; step++) {', 'for (let step = 1; ; step++) {'),
      mut('fixed step wait', 'if (step < MFA_STEP_ATTEMPTS) await sleep(mfaJitterMs(deps));', 'if (step < MFA_STEP_ATTEMPTS) await sleep(5000);'),
      mut('no WARN on step recovery', "      if (step > 1) log(", "      if (false) log("),
      mut('5xx retried', "      if (r.error && (!r.error.status || r.error.status === 429 || r.error.status >= 500)) throw new QaSessionError('MFA_VERIFY_FAILED', r.error.status || null);\n      refused", '      refused'),
    ];
    const missed = [];
    for (const [name, broken] of controls) if ((await check(load(broken))).length === 0) missed.push(name);
    assert(missed.length === 0, `controls not caught: ${missed.join(', ')}`);
    return `3 attempts, waits land 2–12 s into a new step (80 samples), safe DIAG / WARN lines; set-session / list-factors retried 3× with safe text; ${controls.length}/${controls.length} controls caught`;
  });

  await test('H-11c MFA-LIST-400-FIX: a gone session (AuthSessionMissingError / session_not_found) is never retried on the same tokens; a FRESH AAL1 session is minted (≤ 6 rounds since QS-MFASESSIONGONE-400, random 2–12 s first; who=admin|staff); safe DIAG + WARN lines with window / error class / text / skew; probe = one fresh sign-in per job; broken variants caught', async () => {
    const path = require('path');
    const Module = require('module');
    const { diagLines } = require('./ci/run-quiet.cjs');
    const QS = path.join(__dirname, 'live', 'qa-session.cjs');
    const SECRET = 'JBSWY3DPEHPK3PXP';
    // QS-MFASESSIONGONE-400 (27 Dec 2026, re-pin needs the owner's OK by name): 3 → 6 rounds; H-11d ties it to the
    // number of CI jobs that run QA-SESSION-PROBE in parallel
    const WANT_ROUNDS = 6;
    const jwt = (aal, n) => `x.${Buffer.from(JSON.stringify({ aal, n })).toString('base64url')}.y`;
    const ok = { data: { access_token: jwt('aal2', 0), refresh_token: 'r2', expires_in: 3600 }, error: null };
    // what supabase-js returns when the server answers 403 session_not_found (lib/fetch.js handleError)
    const GONE = { name: 'AuthSessionMissingError', status: 400, message: 'Auth session missing! SECRETISH-123456 user@x.test' };
    const GONE_API = { name: 'AuthApiError', status: 403, code: 'session_not_found', message: 'Session from session_id claim in JWT does not exist' };
    const load = (src) => { const m = new Module(QS, null); m.filename = QS; m.paths = Module._nodeModulePaths(path.dirname(QS)); m._compile(src, QS); return m.exports; };
    // one elevation; answers = { set, list, verify }: fixed or a function of (call number, round); remint = fresh tokens per round
    const run = async (qa, answers, { remint = true, serverAheadMs = null, who } = {}) => {
      let clock = Date.parse('2026-11-14T12:00:29Z');
      const r = { sleeps: [], logs: [], tokens: [], remints: 0, calls: { set: 0, list: 0, verify: 0 }, perRound: [] };
      let round = 1;
      const ans = (key, dflt) => { r.calls[key]++; (r.perRound[round] ||= { set: 0, list: 0, verify: 0 })[key]++; if (r.calls[key] > 20) throw new Error('RUNAWAY'); const v = answers[key]; return (typeof v === 'function' ? v(r.calls[key], round) : v) || dflt; };
      const supabase = { createClient: (url, key, opts) => {
        const hit = async () => { if (opts && opts.global && typeof opts.global.fetch === 'function') await opts.global.fetch('https://x.invalid/auth/v1/x'); };
        return { auth: {
          setSession: async (t) => (r.tokens.push(t.access_token), await hit(), ans('set', { error: null })),
          mfa: { listFactors: async () => (await hit(), ans('list', { data: { totp: [{ id: 'f1', status: 'verified' }] }, error: null })),
                 challengeAndVerify: async () => (await hit(), ans('verify', ok)) },
        } };
      } };
      const fetch = async () => ({ headers: { get: (k) => (k === 'date' && serverAheadMs !== null ? new Date(clock + serverAheadMs).toUTCString() : null) } });
      const deps = { supabase, fetch, now: () => clock, sleep: async (ms) => { r.sleeps.push(ms); clock += ms; }, log: (l) => r.logs.push(l) };
      if (who !== undefined) deps.who = who;
      if (remint) deps.remint = async () => { r.remints++; round++; return { access_token: jwt('aal1', round), refresh_token: `fresh${round}`, expires_at: 0 }; };
      const s0 = { access_token: jwt('aal1', 1), refresh_token: 'r1', expires_at: 0 };
      try { r.s = await qa.elevateToAal2(s0, SECRET, { url: 'https://x.invalid', anon: 'anon' }, deps); } catch (e) { r.err = e; }
      return r;
    };
    const safe = (p, r, what) => { for (const l of r.logs) {
      if (l.startsWith('DIAG ') && diagLines(`  FAIL  X\n${l}`, 1, [SECRET]).length !== 1) p.push(`${what}: DIAG line not echoable: ${l}`);
      if (/SECRETISH|123456|JBSWY|eyJ|@|https?:/.test(l)) p.push(`${what}: unsafe log line: ${l}`);
    } };
    const check = async (qa) => {
      const p = [];
      // 1. gone at each step in round 1 → no same-token retry, ONE re-mint, round 2 on the fresh tokens reaches AAL2
      for (const [step, key, err] of [['setsession', 'set', GONE], ['listfactors', 'list', GONE], ['verify', 'verify', GONE], ['verify', 'verify', GONE_API]]) {
        const gone = key === 'verify' ? { data: null, error: err } : key === 'list' ? { data: null, error: err } : { error: err };
        const r = await run(qa, { [key]: (n, round) => (round === 1 ? gone : undefined) });
        const what = `${step}/${err.name}`;
        if (!r.s || qa.aalOf(r.s.access_token) !== 'aal2') p.push(`${what}: no AAL2 after the re-mint (${r.err && r.err.code})`);
        if ((r.perRound[1] || {})[key] !== 1) p.push(`${what}: ${(r.perRound[1] || {})[key]} call(s) on the gone session (want 1: never retried on the same tokens)`);
        if (r.remints !== 1) p.push(`${what}: ${r.remints} re-mint(s) (want 1)`);
        if (r.tokens.length < 2 || r.tokens[r.tokens.length - 1] === r.tokens[0]) p.push(`${what}: round 2 did not use the fresh session`);
        if (r.sleeps.length !== 1 || r.sleeps[0] < 2000 || r.sleeps[0] > 12000) p.push(`${what}: waits ${JSON.stringify(r.sleeps)} (want one, 2–12 s)`);
        const g = r.logs.filter((l) => l.startsWith('DIAG QS-MFASESSIONGONE'));
        const wantStatus = err === GONE ? 400 : 403;
        if (g.length !== 1 || !new RegExp(`^DIAG QS-MFASESSIONGONE round=1 step=${step} window=0 status=${wantStatus} err=${err.name} text=\\w+ skew=none who=other$`).test(g[0])) p.push(`${what}: gone line ${JSON.stringify(g)}`);
        if (r.logs.filter((l) => new RegExp(`^ {2}WARN {2}QS-MFASESSIONRETRY recovered on round 2/${WANT_ROUNDS} who=other `).test(l)).length !== 1) p.push(`${what}: no WARN QS-MFASESSIONRETRY`);
        if (r.logs.some((l) => /QS-MFAREFUSED|QS-MFASTEPFAILED/.test(l))) p.push(`${what}: a gone session logged as a refused code / failed step`);
        safe(p, r, what);
      }
      // 2. always gone → exactly WANT_ROUNDS rounds (WANT_ROUNDS − 1 re-mints and waits of 2–12 s), then MFA_SESSION_GONE with the status
      const all = await run(qa, { verify: { data: null, error: GONE } });
      if (!all.err || all.err.code !== 'QA_SESSION_MFA_SESSION_GONE' || all.err.status !== 400) p.push(`always gone → ${all.err ? all.err.code + '/' + all.err.status : 'no error'}`);
      if (all.remints !== WANT_ROUNDS - 1 || all.calls.verify !== WANT_ROUNDS || all.sleeps.length !== WANT_ROUNDS - 1 || all.sleeps.some((ms) => ms < 2000 || ms > 12000)) p.push(`always gone: ${all.remints} re-mints / ${all.calls.verify} verifies / waits ${JSON.stringify(all.sleeps)} (want ${WANT_ROUNDS - 1} / ${WANT_ROUNDS} / ${WANT_ROUNDS - 1} of 2–12 s)`);
      if (all.logs.filter((l) => l.startsWith('DIAG QS-MFASESSIONGONE')).map((l) => l.split(' ')[2]).join(',') !== Array.from({ length: WANT_ROUNDS }, (_, i) => `round=${i + 1}`).join(',')) p.push(`always gone lines ${JSON.stringify(all.logs)}`);
      // 3. no re-mint available (a direct elevateToAal2 caller) → fails at once with the fixed code, no wait
      const nr = await run(qa, { set: { error: GONE } }, { remint: false });
      if (!nr.err || nr.err.code !== 'QA_SESSION_MFA_SESSION_GONE' || nr.calls.set !== 1 || nr.sleeps.length) p.push(`no re-mint → ${nr.err && nr.err.code}, ${nr.calls.set} set-session call(s), ${nr.sleeps.length} wait(s)`);
      // 4. a refused code (422) and a plain 400 step error keep their old paths (not a re-mint)
      const ref = await run(qa, { verify: (n) => (n < 2 ? { data: null, error: { name: 'AuthApiError', status: 422, code: 'mfa_verification_failed', message: 'Invalid TOTP code entered' } } : ok) });
      if (!ref.s || ref.remints !== 0) p.push(`a refused code re-minted (${ref.remints})`);
      // an error class that is not a plain word (e-mail, digits, spaces) is logged as err=other
      const oddName = await run(qa, { verify: (n) => (n < 2 ? { data: null, error: { name: 'Auth Error user@x.test 123', status: 422, code: 'mfa_verification_failed', message: 'x' } } : ok) });
      if (!oddName.logs.some((l) => /^DIAG QS-MFAREFUSED .* err=other /.test(l))) p.push(`unsafe error class logged: ${JSON.stringify(oddName.logs)}`);
      safe(p, oddName, 'odd error class');
      const st = await run(qa, { set: (n) => (n < 2 ? { error: { name: 'AuthApiError', status: 400, code: 'refresh_token_not_found', message: 'x' } } : undefined) });
      if (!st.s || st.remints !== 0 || st.calls.set !== 2) p.push(`a plain 400 step error re-minted (${st.remints}) / ${st.calls.set} set-session call(s)`);
      // 5. clock skew comes from the server's Date header (whole seconds), on every line kind
      const sk = await run(qa, { verify: (n, round) => (round === 1 ? { data: null, error: GONE } : ok) }, { serverAheadMs: 5000 });
      if (!sk.logs.some((l) => /^DIAG QS-MFASESSIONGONE .* skew=5 who=other$/.test(l))) p.push(`skew not logged from the Date header: ${JSON.stringify(sk.logs)}`);
      const sk2 = await run(qa, { verify: (n) => (n < 2 ? { data: null, error: { name: 'AuthApiError', status: 422, code: 'mfa_verification_failed', message: 'Invalid TOTP code entered' } } : ok) }, { serverAheadMs: -3000 });
      if (!sk2.logs.some((l) => /^DIAG QS-MFAREFUSED .* skew=-3$/.test(l))) p.push(`refusal line skew: ${JSON.stringify(sk2.logs)}`);
      // 5b. QS-MFASESSIONGONE-400: who=<admin|staff> on the gone and WARN lines; anything else (an e-mail) → who=other
      const wa = await run(qa, { verify: (n, round) => (round === 1 ? { data: null, error: GONE } : ok) }, { who: 'admin' });
      if (!wa.logs.some((l) => /^DIAG QS-MFASESSIONGONE .* who=admin$/.test(l)) || !wa.logs.some((l) => /^ {2}WARN {2}QS-MFASESSIONRETRY .* who=admin /.test(l))) p.push(`who=admin missing: ${JSON.stringify(wa.logs)}`);
      const ws = await run(qa, { set: (n, round) => (round === 1 ? { error: GONE } : undefined) }, { who: 'staff' });
      if (!ws.logs.some((l) => /^DIAG QS-MFASESSIONGONE .* who=staff$/.test(l))) p.push(`who=staff missing: ${JSON.stringify(ws.logs)}`);
      const we = await run(qa, { verify: (n, round) => (round === 1 ? { data: null, error: GONE } : ok) }, { who: 'qa-admin@courage-library.test' });
      if (!we.logs.some((l) => /^DIAG QS-MFASESSIONGONE .* who=other$/.test(l)) || we.logs.some((l) => /@|qa-admin/.test(l))) p.push(`raw who logged: ${JSON.stringify(we.logs)}`);
      safe(p, we, 'raw who');
      // 6. the waits before re-mints vary (random, not a fixed pause)
      const waits = [];
      for (let i = 0; i < 20; i++) waits.push(...(await run(qa, { verify: { data: null, error: GONE } })).sleeps);
      if (new Set(waits.map((ms) => Math.floor(ms / 1000))).size < 4) p.push(`re-mint waits barely vary: ${[...new Set(waits)].slice(0, 6).join(',')}`);
      return p;
    };
    // static: qaSession hands elevateToAal2 a real re-mint; the probe's Q-03 uses the job cache (one fresh sign-in per job)
    const statics = (src) => {
      const p = [];
      if (!/s = await elevateToAal2\(s, secret, cfg, \{ \.\.\.deps, remint: deps\.remint \|\| \(\(\) => mintWith429Retry\(e, cfg, deps\)\)(, who: QA_WHO\[e\])? \}\);/.test(src)) p.push('qaSession: no re-mint passed to elevateToAal2');
      const probe = src.slice(src.indexOf("// ---------- probe"));
      const q3 = probe.slice(probe.indexOf('Q-03'));
      if (!/const s = await qaSession\(who\);/.test(q3) || /qaSession\(who, \{ noCache: true \}\)/.test(q3)) p.push('probe Q-03: not the job-cached session (a second fresh AAL2 mint per job)');
      if (!/await u\.auth\.getUser\(\)/.test(q3)) p.push('probe Q-03: the cached session is not proven usable');
      if (!/remint: deps\.remint \|\| \(\(\) => mintWith429Retry\(e, cfg, deps\)\), who: QA_WHO\[e\] \}/.test(src)) p.push('qaSession: elevateToAal2 is not told who (admin / staff)');
      return p;
    };
    const real = [...(await check(require('./live/qa-session.cjs'))), ...statics(fs.readFileSync(QS, 'utf8'))];
    assert(real.length === 0, real.join(' · '));
    const src = fs.readFileSync(QS, 'utf8');
    const mut = (name, from, to) => { assert(src.split(from).length === 2, `control anchor missing or not unique: ${name}`); return [name, src.replace(from, to)]; };
    const controls = [
      mut('gone step retried on the same tokens', "    if (isSessionGone(failed[1])) throw new MfaSessionGone(failed[0], failed[1]); // the same tokens can never recover\n", ''),
      mut('gone verify treated as a refused code', "      if (r.error && isSessionGone(r.error)) throw new MfaSessionGone('verify', r.error); // deleted by another job's verify, not a refused code\n", ''),
      mut('session_not_found not recognised', "const isSessionGone = (e) => !!e && (e.name === 'AuthSessionMissingError' || e.code === 'session_not_found');", "const isSessionGone = (e) => !!e && e.name === 'AuthSessionMissingError';"),
      mut('AuthSessionMissingError not recognised', "const isSessionGone = (e) => !!e && (e.name === 'AuthSessionMissingError' || e.code === 'session_not_found');", "const isSessionGone = (e) => !!e && e.code === 'session_not_found';"),
      mut('re-mint result ignored (same session again)', '      session = await deps.remint();', '      await deps.remint();'),
      mut('no round limit', 'if (round >= MFA_SESSION_ROUNDS || typeof deps.remint', 'if (typeof deps.remint'),
      mut('5 rounds (one below the pinned 6)', 'const MFA_SESSION_ROUNDS = 6;', 'const MFA_SESSION_ROUNDS = 5;'),
      mut('3 rounds (the value before QS-MFASESSIONGONE-400)', 'const MFA_SESSION_ROUNDS = 6;', 'const MFA_SESSION_ROUNDS = 3;'),
      mut('no wait before a re-mint', '      await sleep(mfaJitterMs(deps)); // a random 2–12 s, so jobs whose sessions were deleted together do not mint together\n', ''),
      mut('fixed wait before a re-mint', 'await sleep(mfaJitterMs(deps)); // a random 2–12 s, so jobs whose sessions', 'await sleep(5000); // a random 2–12 s, so jobs whose sessions'),
      mut('no session-gone line', '      log(mfaSessionGoneLine(round, e.step, e.err, windowNow(), secret, ctx.probe.skew, deps.who));\n', ''),
      mut('raw text in the session-gone line', 'err=${safeErrName(err)} text=${safeAuthText(err && err.message, secret)} skew=${fmtSkew(skew)} who=${safeWho(who)}`;\n}\n\n', 'err=${safeErrName(err)} text=${String(err && err.message).replace(/\\s+/g, "_")} skew=${fmtSkew(skew)} who=${safeWho(who)}`;\n}\n\n'),
      // QS-MFASESSIONGONE-400: the identity is named by a fixed word only
      mut('raw who (an e-mail could reach the log)', "const safeWho = (w) => (w === 'admin' || w === 'staff' ? w : 'other');", 'const safeWho = (w) => String(w);'),
      mut('gone line without who', ' skew=${fmtSkew(skew)} who=${safeWho(who)}`;', ' skew=${fmtSkew(skew)}`;'),
      mut('session-gone line not told who', 'ctx.probe.skew, deps.who));', 'ctx.probe.skew));'),
      mut('qaSession passes no who', ', who: QA_WHO[e] });', ' });'),
      mut('raw error class logged', "const safeErrName = (e) => (e && typeof e.name === 'string' && /^[A-Za-z]{1,40}$/.test(e.name) ? e.name : 'other');", 'const safeErrName = (e) => String(e && e.name);'),
      mut('no WARN on session recovery', '      if (round > 1) log(`  WARN  QS-MFASESSIONRETRY', '      if (false) log(`  WARN  QS-MFASESSIONRETRY'),
      mut('skew not measured (no recording fetch)', '{ ...NO_SESSION, global: { fetch: ctx.probe.fetch } }', 'NO_SESSION'),
      mut('qaSession passes no re-mint', '{ ...deps, remint: deps.remint || (() => mintWith429Retry(e, cfg, deps)), who: QA_WHO[e] }', '{ ...deps, who: QA_WHO[e] }'),
      mut('probe: a second fresh AAL2 mint per job', '        const s = await qaSession(who);\n', '        const s = await qaSession(who, { noCache: true });\n'),
      mut('probe: cached session not proven usable', '        const alive = await u.auth.getUser();\n', '        const alive = { data: { user: {} } };\n'),
    ];
    const missed = [];
    for (const [name, broken] of controls) if ([...(await check(load(broken))), ...statics(broken)].length === 0) missed.push(name);
    assert(missed.length === 0, `controls not caught: ${missed.join(', ')}`);
    return `gone at set-session / list-factors / verify (both signatures) → 1 re-mint, AAL2; always gone → ${WANT_ROUNDS} rounds; who= fixed words; skew from Date; probe 1 fresh sign-in per job; ${controls.length}/${controls.length} controls caught`;
  });

  await test('H-11d QS-MFASESSIONGONE-400: MFA_SESSION_ROUNDS ≥ (CI jobs that run QA-SESSION-PROBE in parallel) + 1 — each parallel job deletes a pending session at most once per identity, so N jobs need N rounds; a new parallel shard fails here until the rounds grow; broken variants caught', () => {
    const PROBE = '"$Q QA-SESSION-PROBE -- node scripts/live/qa-session.cjs --probe"';
    // jobs of ci-gates.yml → { name: { probes, needs[] } } (two-space job keys under `jobs:`; needs inline or a list)
    const jobsOf = (wf) => {
      const body = wf.slice(wf.indexOf('\njobs:\n') + 7);
      const out = {};
      const parts = body.split(/\n(?=  [A-Za-z0-9_-]+:\s*(?:#.*)?\n)/);
      for (const part of parts) {
        const m = /^ {2}([A-Za-z0-9_-]+):/.exec(part.replace(/^\n/, ''));
        if (!m) continue;
        const nl = /\n {4}needs:\s*\[([^\]]*)\]/.exec(part) || /\n {4}needs:\s*([A-Za-z0-9_-]+)\s*\n/.exec(part);
        const needs = nl ? nl[1].split(',').map((x) => x.trim()).filter(Boolean) : [];
        out[m[1]] = { probes: part.split(PROBE).length - 1, needs };
      }
      return out;
    };
    // parallel = probe runs in jobs that do not wait for another probe job (live-gates-tail waits for live-gates + live-journeys)
    const parallelProbes = (wf) => {
      const jobs = jobsOf(wf);
      const probeJobs = Object.keys(jobs).filter((j) => jobs[j].probes > 0);
      return probeJobs.filter((j) => !jobs[j].needs.some((n) => probeJobs.includes(n) && n !== j)).reduce((a, j) => a + jobs[j].probes, 0);
    };
    const roundsOf = (src) => Number((/const MFA_SESSION_ROUNDS = (\d+);/.exec(src) || [])[1]);
    const check = (src, wf) => {
      const p = [];
      const n = parallelProbes(wf);
      const r = roundsOf(src);
      if (!(n >= 1)) p.push(`no parallel QA-SESSION-PROBE found in ci-gates.yml (${n}) — parser out of date`);
      if (!(r >= n + 1)) p.push(`MFA_SESSION_ROUNDS = ${r}, but ${n} jobs run QA-SESSION-PROBE in parallel → need ≥ ${n + 1}`);
      return p;
    };
    const QS_SRC = read('scripts/live/qa-session.cjs');
    const WF = read('.github/workflows/ci-gates.yml');
    const n = parallelProbes(WF);
    assert(n === 5, `expected 5 parallel QA-SESSION-PROBE runs today (live-gates db / dbfree / security / pages + live-journeys), parser found ${n}`);
    const real = check(QS_SRC, WF);
    assert(real.length === 0, real.join(' · '));
    const mut = (txt, name, from, to) => { assert(txt.split(from).length === 2, `control anchor missing or not unique: ${name}`); return txt.replace(from, to); };
    const pagesStep = "        if: matrix.shard == 'pages'\n";
    const controls = [
      ['rounds back to 3', mut(QS_SRC, '3', 'const MFA_SESSION_ROUNDS = 6;', 'const MFA_SESSION_ROUNDS = 3;'), WF],
      ['rounds = parallel jobs (no spare)', mut(QS_SRC, '5', 'const MFA_SESSION_ROUNDS = 6;', 'const MFA_SESSION_ROUNDS = 5;'), WF],
      ['a 6th parallel shard with the probe, rounds unchanged', QS_SRC, mut(WF, 'shard', pagesStep, `${pagesStep}        run: ${PROBE}\n`)],
      ['live-gates-tail stops waiting for live-gates (dbtail goes parallel)', QS_SRC, mut(WF, 'needs', '    needs: [live-queue, live-gates, live-journeys]\n', '    needs: [live-queue]\n')],
    ];
    const missed = controls.filter(([, s, w]) => check(s, w).length === 0).map(([name]) => name);
    assert(missed.length === 0, `controls not caught: ${missed.join(', ')}`);
    return `${n} parallel probe runs → rounds ${roundsOf(QS_SRC)} ≥ ${n + 1}; ${controls.length}/${controls.length} controls caught`;
  });

  await test('H-12 TOTP secrets: only from GitHub secrets, only in the ci-live jobs that mint QA AAL2 sessions; in log-scan; never logged', () => {
    const wf = read('.github/workflows/ci-gates.yml');
    for (const k of ['QA_ADMIN_TOTP_SECRET', 'QA_STAFF_TOTP_SECRET']) {
    // CI-LEAN-2: three live jobs carry it — live-journeys, live-gates and live-gates-tail (the db group's second shard);
    // CHECK-CLAIMS-DISPATCH (owner 2026-12-22): + check-claims (the 184 pre-apply condition). Each in environment ci-live.
      const lines = wf.split('\n').filter((l) => l.includes(k));
      assert(lines.length === 4 && lines.every((l) => l.trim() === `${k}: \${{ secrets.${k} }}`), `${k}: ${lines.length} line(s), each must be "${k}: \${{ secrets.${k} }}"`);
      const jobs = wf.split(/\n(?= {2}[a-z][a-z-]*:\n)/).filter((j) => j.includes(k));
      const names = jobs.map((j) => /^ {2}([a-z][a-z-]*):/.exec(j)[1]).sort().join(',');
      assert(names === 'check-claims,live-gates,live-gates-tail,live-journeys', `${k} in jobs: ${names}`);
      assert(jobs.every((j) => /\n {4}environment: ci-live\n/.test(j)), `${k}: a job without environment ci-live`);
      assert(new RegExp(`'${k}'`).test(read('scripts/ci/log-scan.cjs')), `${k} not in log-scan SECRET_ENV`);
    }
    const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    for (const f of ['scripts/lib/totp.cjs', 'scripts/live/qa-session.cjs']) {
      const c = code(read(f));
      // a logging call that interpolates or passes the secret / code variables (fixed words in a message are fine)
      const leak = /console\.\w+\((?:[^;]*?[(,])?\s*(secret|code|secretBase32)\s*[,)]|console\.\w+\([^;]*?\$\{\s*(secret|code|secretBase32)\s*\}/;
      assert(!leak.test(c), `${f} logs a secret or a code`);
      // negative control: the check catches a leaking line
      assert(leak.test('console.log(`code ${code}`);') && leak.test('console.error(secret);'), 'leak check is blind');
    }
    assert(/(^|\n)\.env\*?\.local|(^|\n)\.env\*/.test(read('.gitignore')), '.env.local is not git-ignored');
    return 'wired from secrets only';
  });

  await test('H-13 CI switch: dispatch input admin_mfa (default false) → ADMIN_MFA_REQUIRED for both live jobs', () => {
    const wf = read('.github/workflows/ci-gates.yml');
    assert(/\n {6}admin_mfa:\n {8}description: [^\n]+\n {8}type: boolean\n {8}default: false/.test(wf), 'input admin_mfa (boolean, default false)');
    const lines = wf.split('\n').filter((l) => /^\s+ADMIN_MFA_REQUIRED: /.test(l));
    // CI-COST-1 fix 3: + live-build (the run's one production build reads the same switch)
    assert(lines.length === 4 && lines.every((l) => l.trim() === "ADMIN_MFA_REQUIRED: ${{ (github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && inputs.admin_mfa)) && 'true' || 'false' }}"), `${lines.length} line(s)`);
    return 'dispatch-only, default off';
  });

  console.log(`\nAUTH-HARDEN-1: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.log(`FAIL — ${String(e && e.message ? e.message : e).slice(0, 400)}`);
  process.exit(1);
});
