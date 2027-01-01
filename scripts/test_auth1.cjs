#!/usr/bin/env node
/**
 * AUTH-1 Stage 2a gate (decision #60).
 *
 * Offline (default, no network, no DB):
 *   A  access source     — RBAC-FIX R-A: the team tables only (fn_my_access via lib/auth/access.ts); an ADMIN_EMAILS
 *                          match, app_metadata and user_metadata grant nothing
 *   B  profile           — ensureProfile is insert-only (edited name / deactivated profile survive a sign-in)
 *   C  /auth/confirm     — valid / invalid / expired token_hash, bad type, legacy code, recovery override,
 *                          open-redirect vectors; /auth/callback provider error → fixed code
 *   D  messages          — error-code mapping, ?m= allow-list, identical sign-up / reset / login answers
 *                          (no enumeration), provider text never returned, signup-closed page has no form
 *   E  session helper    — tri-state classification; simulated Supabase failure → retry UI, no redirect, no data
 *                          (pages, middleware, admin guards fail closed)
 *   F  ratchet           — raw `auth.getUser()` call sites outside the helper may only go down
 *
 * Live (--live, run ONLY via scripts/live/with-server.cjs; BASE_URL from the runner):
 *   L  /auth/confirm with a bogus / reused / valid token_hash (admin.generateLink for the permanent qa-student —
 *      no email is sent), open-redirect `next` with a valid token, profile name unchanged by the sign-in,
 *      ?m= allow-list in the browser, identical login errors, QA password sign-in still works.
 * Prints no secrets, emails, tokens or ids.
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const ARGS = new Set(process.argv.slice(2));
const LIVE = ARGS.has('--live');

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
// UI-1 TODAY (1 Jan 2027): a guarded page may import its own CSS module (route-level CSS, e.g. the dashboard's
// components/today/today.module.css) — the stand-in maps each class name to itself; a plain .css import is empty
require.extensions['.css'] = (module, filename) => {
  module.exports = /\.module\.css$/.test(filename) ? { __esModule: true, default: new Proxy({}, { get: (_, k) => (typeof k === 'string' ? k : undefined) }) } : {};
};

// ---------- Harness ----------
let passed = 0;
let failed = 0;
const lines = [];
async function test(name, fn) {
  try {
    await fn();
    passed++;
    lines.push(`  PASS  ${name}`);
  } catch (e) {
    failed++;
    lines.push(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 1500)}`);
  }
}
function assert(c, m) {
  if (!c) throw new Error(m || 'assertion failed');
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) walk(p, acc); }
    else acc.push(p);
  }
  return acc;
}
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');

async function offline() {
  // ---------- Controllable mocks ----------
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://auth1-test.example.invalid';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test-key';
  process.env.NEXT_PUBLIC_SITE_URL = 'https://site.example.invalid';
  delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  delete process.env.AUTH_SIGNUP_ENABLED;
  process.env.ADMIN_EMAILS = 'student@courage-library.test,admin-by-email@courage-library.test';
  // RBAC-FIX R-A: the database's access read (fn_my_access) — the team is filled in section A; MFA not required here
  delete process.env.ADMIN_MFA_REQUIRED;
  const { myAccess, readPresets } = require('./lib/rbac-access-fixture.cjs');
  const TEAM = {};

  const PROVIDER_TEXT = 'PROVIDER-RAW-TEXT-a1b2';
  const state = {
    db: 0,
    writes: [],
    upserts: [],
    redirects: [],
    getUser: () => ({ data: { user: null }, error: { name: 'AuthSessionMissingError', status: 400, message: 'Auth session missing!' } }),
    auth: {},
    existingProfile: null,
    signupDisabled: false,
  };
  const reset = () => {
    state.db = 0;
    state.writes = [];
    state.upserts = [];
    state.redirects = [];
    state.auth = {};
  };
  const makeClient = () => {
    const builder = (table) => {
      const chain = {};
      const ops = [];
      const rec = (op) => (...args) => {
        ops.push(op);
        if (['insert', 'update', 'delete', 'upsert'].includes(op)) state.writes.push(`${table}.${op}`);
        if (op === 'upsert') state.upserts.push({ table, row: args[0], opts: args[1] });
        return chain;
      };
      ['select', 'eq', 'neq', 'in', 'not', 'or', 'lte', 'lt', 'gte', 'gt', 'order', 'limit', 'range', 'insert', 'update', 'delete', 'upsert', 'ilike', 'is', 'match', 'filter', 'returns'].forEach((op) => (chain[op] = rec(op)));
      const resolve = () => {
        if (ops.includes('upsert')) return Promise.resolve({ data: null, error: null });
        if (table === 'user_profiles') return Promise.resolve({ data: state.existingProfile, error: null });
        return Promise.resolve({ data: null, error: null, count: 0 });
      };
      chain.maybeSingle = resolve;
      chain.single = resolve;
      chain.then = (f, r) => resolve().then(f, r);
      return chain;
    };
    const authCall = (name, dflt) => async (...args) => {
      const impl = state.auth[name];
      return impl ? impl(...args) : dflt;
    };
    return {
      from: (t) => {
        state.db++;
        return builder(t);
      },
      rpc: async (name) => {
        // RBAC-FIX R-A: the access read (fn_my_access) is answered from the team fixture — not a data call
        if (name === 'fn_my_access') {
          let user = null;
          try {
            const r = await state.getUser();
            user = (r && r.data && r.data.user) || null;
          } catch {
            return { data: null, error: { message: 'fetch failed' } };
          }
          return { data: myAccess(ROOT, user, TEAM), error: null };
        }
        state.db++;
        return { data: null, error: null };
      },
      auth: {
        getUser: async () => state.getUser(),
        verifyOtp: authCall('verifyOtp', { data: { user: null }, error: { code: 'otp_expired', status: 403, message: PROVIDER_TEXT } }),
        exchangeCodeForSession: authCall('exchangeCodeForSession', { data: { user: null }, error: { status: 400, message: PROVIDER_TEXT } }),
        signInWithPassword: authCall('signInWithPassword', { data: { user: null }, error: null }),
        signUp: authCall('signUp', { data: { user: null, session: null }, error: null }),
        resetPasswordForEmail: authCall('resetPasswordForEmail', { data: {}, error: null }),
        updateUser: authCall('updateUser', { data: {}, error: null }),
        signOut: authCall('signOut', { error: null }),
      },
    };
  };
  class RedirectSignal extends Error {
    constructor(url) {
      super(`NEXT_REDIRECT ${url}`);
      this.url = url;
    }
  }
  let sessionOverride = null; // E: lets a test force getServerSession() to a state
  const realSessionPath = path.join(ROOT, 'lib/auth/session.ts');
  const MOCKS = {
    'server-only': {},
    'next/cache': { revalidatePath: () => undefined, revalidateTag: () => undefined, unstable_cache: (fn) => fn },
    'next/headers': { cookies: async () => ({ getAll: () => [], get: () => undefined, set: () => undefined }), headers: async () => new Map() },
    'next/navigation': {
      redirect: (url) => {
        state.redirects.push(String(url));
        throw new RedirectSignal(String(url));
      },
      notFound: () => {
        throw new Error('NEXT_NOT_FOUND');
      },
      useSearchParams: () => new URLSearchParams(),
      useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
      usePathname: () => '/',
    },
    '@/lib/supabase/server': {
      createServerSupabaseClient: async () => makeClient(),
      createAdminServerSupabaseClient: () => makeClient(),
      createPublicServerSupabaseClient: () => makeClient(),
    },
    '@supabase/ssr': { createServerClient: () => makeClient(), createBrowserClient: () => makeClient() },
  };
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(MOCKS, request)) return MOCKS[request];
    if (sessionOverride && (request === '@/lib/auth/session' || request === realSessionPath)) {
      return { getServerSession: async () => sessionOverride() };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/auth/v1/settings')) {
      return { ok: true, status: 200, json: async () => ({ disable_signup: state.signupDisabled, mailer_autoconfirm: false }) };
    }
    state.db++;
    throw new Error('network disabled in AUTH-1 offline tests');
  };
  if (typeof globalThis.WebSocket === 'undefined') globalThis.WebSocket = class DummyWebSocket {};

  const { NextRequest } = require('next/server');

  // ================= A. Access source =================
  // RBAC-FIX R-A: resolveRole is gone. Access = public.fn_my_access() (team tables) read by lib/auth/access.ts getAccess /
  // parseAccess; the equivalent checks below run the REAL getAccess + requireAdmin against the team fixture.
  const ra = require(path.join(ROOT, 'lib/auth/require-admin.ts'));
  const AC = require(path.join(ROOT, 'lib/auth/access.ts'));
  const U = {
    student: { id: 's', email: 'student@courage-library.test', app_metadata: {}, user_metadata: {} },
    emailOnly: { id: 'e', email: 'admin-by-email@courage-library.test', app_metadata: {}, user_metadata: {} },
    metaAdmin: { id: 'm', email: 'm@courage-library.test', app_metadata: {}, user_metadata: { role: 'admin' } },
    staff: { id: 't', email: 't@courage-library.test', app_metadata: { role: 'staff' }, user_metadata: {} },
    admin: { id: 'a', email: 'a@courage-library.test', app_metadata: { role: 'admin' }, user_metadata: {} },
    bogusRole: { id: 'b', email: 'b@courage-library.test', app_metadata: { role: 'superuser' }, user_metadata: {} },
    // RBAC-FIX R-A: app_metadata says admin, but the account is on no team
    metaOnlyAdmin: { id: 'x', email: 'x@courage-library.test', app_metadata: { role: 'admin' }, user_metadata: {} },
  };
  // the team tables: only these two accounts are members (U.admin / U.staff keep their app_metadata role — it grants nothing)
  TEAM[U.admin.id] = 'admin';
  TEAM[U.staff.id] = 'staff';
  const accessOf = async (user) => {
    state.getUser = () => ({ data: { user }, error: user ? null : { name: 'AuthSessionMissingError', status: 400 } });
    return AC.getAccess();
  };
  const none = (s) => s.state === 'user' && !s.access.isTeam && !s.access.isOwner && s.access.permissions.size === 0;
  await test('A-1 an email listed in ADMIN_EMAILS (no team role) is NOT admin or staff', async () => {
    assert(/admin-by-email@/.test(process.env.ADMIN_EMAILS || ''), 'ADMIN_EMAILS fixture not set');
    assert(none(await accessOf(U.emailOnly)), 'an ADMIN_EMAILS address got access');
    assert(none(await accessOf(U.student)), 'a student (also in ADMIN_EMAILS) got access');
  });
  await test('A-2 team roles resolve (fn_my_access): Admin / Staff presets; app_metadata.role alone grants nothing', async () => {
    const P = readPresets(ROOT).presets;
    const a = await accessOf(U.admin);
    const t = await accessOf(U.staff);
    const same = (set, list) => set.size === list.length && list.every((k) => set.has(k));
    assert(a.state === 'user' && a.access.isTeam && !a.access.isOwner && same(a.access.permissions, P.admin.permissions), 'admin preset');
    assert(t.state === 'user' && t.access.isTeam && same(t.access.permissions, P.staff.permissions), 'staff preset');
    assert(none(await accessOf(U.metaOnlyAdmin)), 'app_metadata.role admin without a team role got access');
    // the answer must be for THIS session: another user's answer → no access (fails closed)
    assert(AC.parseAccess(myAccess(ROOT, U.admin, TEAM), U.student.id, false).permissions.size === 0, "another user's access answer accepted");
  });
  await test('A-3 user_metadata.role and unknown app_metadata roles grant nothing', async () => {
    assert(none(await accessOf(U.metaAdmin)), 'user_metadata');
    assert(none(await accessOf(U.bogusRole)), 'unknown role');
    const src = read('lib/auth/access.ts').split(/\r?\n/).filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n');
    assert(!/app_metadata\??\.|user_metadata\??\.|\.role\b/.test(src.replace(/app_metadata\?: Record<string, unknown> \| null; user_metadata\?: Record<string, unknown> \| null/, '')), 'lib/auth/access.ts reads a metadata role');
  });
  await test('A-4 requireAdmin: email-only match denied (FORBIDDEN), team admin allowed, anon UNAUTHORIZED', async () => {
    const as = (user) => () => ({ data: { user }, error: user ? null : { name: 'AuthSessionMissingError', status: 400 } });
    // RBAC-FIX R-A: every guard names a permission — an admin-only key (not in the Staff preset) and a staff key
    const ADMIN_KEY = 'students.view_basic';
    const STAFF_KEY = 'questions.view';
    const P = readPresets(ROOT).presets;
    assert(!P.staff.permissions.includes(ADMIN_KEY) && P.admin.permissions.includes(ADMIN_KEY) && P.staff.permissions.includes(STAFF_KEY), 'preset fixture keys');
    const codeOf = async (permission) => {
      try {
        await ra.requireAdmin({ permission });
        return 'OK';
      } catch (e) {
        return e.code || e.message;
      }
    };
    state.getUser = as(U.emailOnly);
    assert((await codeOf(ADMIN_KEY)) === 'FORBIDDEN' && (await codeOf(STAFF_KEY)) === 'FORBIDDEN', 'email-only');
    state.getUser = as(U.metaOnlyAdmin);
    assert((await codeOf(STAFF_KEY)) === 'FORBIDDEN', 'app_metadata-only admin');
    state.getUser = as(U.admin);
    assert((await codeOf(ADMIN_KEY)) === 'OK', 'admin');
    state.getUser = as(U.staff);
    assert((await codeOf(STAFF_KEY)) === 'OK' && (await codeOf(ADMIN_KEY)) === 'FORBIDDEN', 'staff: own key only');
    state.getUser = as(null);
    assert((await codeOf(ADMIN_KEY)) === 'UNAUTHORIZED', 'anon');
  });
  await test('A-5 no source file reads ADMIN_EMAILS or grants by email any more', () => {
    const hits = [];
    for (const dir of ['app', 'lib', 'services', 'components', 'middleware.ts']) {
      const abs = path.join(ROOT, dir);
      if (!fs.existsSync(abs)) continue;
      const files = fs.statSync(abs).isDirectory() ? walk(abs) : [abs];
      for (const f of files.filter((x) => /\.(ts|tsx)$/.test(x))) {
        const code = fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n');
        if (/ADMIN_EMAILS|configuredAdminEmails|getConfiguredAdminEmails/.test(code)) hits.push(rel(f));
      }
    }
    assert(hits.length === 0, `still referenced in: ${hits.join(', ')}`);
  });

  // ================= B. Profile insert-only =================
  const { UserProfileService } = require(path.join(ROOT, 'services/user-profile.service.ts'));
  await test('B-1 ensureProfile writes one INSERT … ON CONFLICT DO NOTHING (upsert ignoreDuplicates), never an update', async () => {
    reset();
    state.existingProfile = { id: 'u1', full_name: 'New', is_active: true };
    await UserProfileService.ensureProfile({ id: 'u1', email: 'x@courage-library.test', user_metadata: { full_name: 'New' } });
    assert(state.upserts.length === 1, `upserts ${state.upserts.length}`);
    const { row, opts } = state.upserts[0];
    assert(opts && opts.ignoreDuplicates === true && opts.onConflict === 'id', `opts ${JSON.stringify(opts)}`);
    const keys = Object.keys(row).sort().join(',');
    assert(keys === 'full_name,id,language_preference', `columns written: ${keys}`);
    assert(!state.writes.some((w) => /\.(update|insert|delete)$/.test(w)), `writes ${state.writes.join(',')}`);
  });
  await test('B-2 an edited name and a deactivated profile survive a sign-in (row returned as stored)', async () => {
    reset();
    state.existingProfile = { id: 'u2', full_name: 'Name Edited By Student', is_active: false, language_preference: 'hi' };
    const out = await UserProfileService.ensureProfile({ id: 'u2', email: 'y@courage-library.test', user_metadata: { full_name: 'Provider Name' } });
    assert(out && out.full_name === 'Name Edited By Student', `name ${out && out.full_name}`);
    assert(out.is_active === false, 'is_active flipped');
    assert(state.upserts[0].row.is_active === undefined && state.upserts[0].row.updated_at === undefined, 'is_active / updated_at written');
  });
  await test('B-3 static: ensureProfile has no .update( and no is_active write', () => {
    const src = read('services/user-profile.service.ts');
    const body = src.slice(src.indexOf('static async ensureProfile'), src.indexOf('\n  static ', src.indexOf('static async ensureProfile') + 10) >>> 0 || undefined);
    assert(!/\.update\(/.test(body), 'update() in ensureProfile');
    assert(!/is_active\s*:/.test(body), 'is_active written in ensureProfile');
    assert(/ignoreDuplicates:\s*true/.test(body), 'ignoreDuplicates missing');
  });

  // ================= C. /auth/confirm + /auth/callback =================
  const confirm = require(path.join(ROOT, 'app/(site)/auth/confirm/route.ts'));
  const callback = require(path.join(ROOT, 'app/(site)/auth/callback/route.ts'));
  const ORIGIN = 'https://app.example.invalid';
  const USER = { id: 'u-confirm', email: 'c@courage-library.test', user_metadata: {} };
  const otp = async ({ token_hash }) => {
    if (token_hash === 'valid-hash') return { data: { user: USER, session: {} }, error: null };
    if (token_hash === 'expired-hash') return { data: { user: null }, error: { code: 'otp_expired', status: 403, message: PROVIDER_TEXT } };
    return { data: { user: null }, error: { code: 'bad_jwt', status: 400, message: PROVIDER_TEXT } };
  };
  const hit = async (mod, qs) => {
    reset();
    state.auth.verifyOtp = otp;
    state.auth.exchangeCodeForSession = async (code) => (code === 'valid-code' ? { data: { user: USER }, error: null } : { data: { user: null }, error: { status: 400, message: PROVIDER_TEXT } });
    const res = await mod.GET(new NextRequest(`${ORIGIN}${mod === confirm ? '/auth/confirm' : '/auth/callback'}?${qs}`));
    const loc = res.headers.get('location') || '';
    return { status: res.status, loc, url: loc ? new URL(loc) : null };
  };
  const expectFail = (r, label) => {
    assert(r.status >= 300 && r.status < 400, `${label}: status ${r.status}`);
    assert(r.url && r.url.origin === ORIGIN && r.url.pathname === '/auth/login' && r.url.search === '?m=link-expired', `${label}: → ${r.loc}`);
    assert(!r.loc.includes('PROVIDER'), `${label}: provider text in redirect`);
  };
  await test('C-1 valid token_hash (signup / email / email_change) → verifyOtp → `next` on this origin + ensureProfile', async () => {
    for (const type of ['signup', 'email', 'email_change']) {
      const r = await hit(confirm, `token_hash=valid-hash&type=${type}&next=%2Fperformance`);
      assert(r.url && r.url.origin === ORIGIN && r.url.pathname === '/performance', `${type}: → ${r.loc}`);
      assert(state.upserts.length === 1, `${type}: ensureProfile not called`);
    }
    const d = await hit(confirm, 'token_hash=valid-hash&type=signup');
    assert(d.url.pathname === '/dashboard', `default → ${d.loc}`);
  });
  await test('C-2 invalid token_hash → /auth/login?m=link-expired (fixed code, no provider text)', async () => {
    expectFail(await hit(confirm, 'token_hash=not-a-real-hash&type=signup&next=%2Fdashboard'), 'invalid');
  });
  await test('C-3 expired token_hash → /auth/login?m=link-expired', async () => {
    expectFail(await hit(confirm, 'token_hash=expired-hash&type=recovery'), 'expired');
  });
  await test('C-4 missing / unknown type, oversize hash, no params, bad legacy code → link-expired', async () => {
    expectFail(await hit(confirm, 'token_hash=valid-hash'), 'no type');
    expectFail(await hit(confirm, 'token_hash=valid-hash&type=magiclink_admin'), 'unknown type');
    expectFail(await hit(confirm, `token_hash=${'a'.repeat(600)}&type=signup`), 'oversize');
    expectFail(await hit(confirm, ''), 'no params');
    expectFail(await hit(confirm, 'code=bogus-code'), 'bad code');
  });
  await test('C-5 recovery always lands on /auth/update-password (next ignored) and creates no profile', async () => {
    for (const next of ['%2Fadmin', 'https%3A%2F%2Fevil.example', '%2Fdashboard']) {
      const r = await hit(confirm, `token_hash=valid-hash&type=recovery&next=${next}`);
      assert(r.url && r.url.origin === ORIGIN && r.url.pathname === '/auth/update-password', `next=${next} → ${r.loc}`);
      assert(state.upserts.length === 0, 'ensureProfile on recovery');
    }
  });
  await test('C-6 open-redirect vectors in `next` never leave the origin (confirm + legacy code + callback)', async () => {
    const vectors = ['//evil.example', 'https://evil.example/x', '/\\evil.example', '\\\\evil.example', 'javascript:alert(1)', '%2F%2Fevil.example', '/%09/evil.example', ' //evil.example', '///evil.example', 'http:/evil.example', '/%5Cevil.example', 'data:text/html,x'];
    for (const v of vectors) {
      const q = encodeURIComponent(v);
      for (const [mod, qs] of [[confirm, `token_hash=valid-hash&type=signup&next=${q}`], [confirm, `code=valid-code&next=${q}`], [callback, `code=valid-code&next=${q}`]]) {
        const r = await hit(mod, qs);
        assert(r.url && r.url.origin === ORIGIN, `${JSON.stringify(v)} → ${r.loc}`);
        assert(!/evil/i.test(r.url.host) && !/^javascript:|^data:/i.test(r.loc), `${JSON.stringify(v)} → ${r.loc}`);
      }
    }
  });
  await test('C-7 /auth/callback: provider error → ?m=oauth-failed; bad code → ?m=link-expired (no raw text)', async () => {
    const a = await hit(callback, `error=access_denied&error_description=${encodeURIComponent(PROVIDER_TEXT)}`);
    assert(a.url && a.url.pathname === '/auth/login' && a.url.search === '?m=oauth-failed', `→ ${a.loc}`);
    expectFail(await hit(callback, 'code=bogus'), 'callback bad code');
  });
  await test('C-8 sign-up and reset links point at /auth/confirm (emailRedirectTo / redirectTo)', () => {
    const src = read('app/(site)/auth/actions.ts');
    assert(/emailRedirectTo:\s*confirmUrl\(/.test(src), 'emailRedirectTo');
    assert(/redirectTo:\s*confirmUrl\("\/auth\/update-password"\)/.test(src), 'reset redirectTo');
    assert(/new URL\("\/auth\/confirm"/.test(src), 'confirmUrl target');
  });

  // ================= D. Messages, no enumeration =================
  const msgs = require(path.join(ROOT, 'lib/auth/messages.ts'));
  await test('D-1 mapAuthError: provider errors → fixed codes; unknown → generic', () => {
    const cases = [
      [{ status: 429 }, 'rate-limited'],
      [{ code: 'over_email_send_rate_limit' }, 'rate-limited'],
      [{ code: 'invalid_credentials' }, 'invalid-credentials'],
      [{ message: 'Invalid login credentials' }, 'invalid-credentials'],
      [{ code: 'email_not_confirmed' }, 'email-not-confirmed'],
      [{ code: 'weak_password' }, 'weak-password'],
      [{ code: 'signup_disabled' }, 'signup-closed'],
      [{ code: 'session_not_found' }, 'session-missing'],
      [{ code: 'email_address_invalid' }, 'invalid-email'],
      [{ message: PROVIDER_TEXT, status: 500 }, 'generic'],
      [null, 'generic'],
    ];
    for (const [err, want] of cases) assert(msgs.mapAuthError(err) === want, `${JSON.stringify(err)} → ${msgs.mapAuthError(err)} (want ${want})`);
    for (const code of Object.keys(msgs.AUTH_ERRORS)) assert(!/supabase|gotrue|postgres/i.test(msgs.AUTH_ERRORS[code]), `${code} mentions a provider`);
  });
  await test('D-2 ?m= allow-list: known codes only; unknown / prototype / free text ignored', () => {
    for (const c of Object.keys(msgs.AUTH_NOTICES)) assert(msgs.authNotice(c) && msgs.authNotice(c).text === msgs.AUTH_NOTICES[c].text, c);
    for (const c of [null, undefined, '', 'toString', '__proto__', 'constructor', 'hasOwnProperty', '<script>alert(1)</script>', 'Your account is locked, call 1800', 'link-expired ', 'LINK-EXPIRED', 42]) {
      assert(msgs.authNotice(c) === null, `${JSON.stringify(c)} rendered`);
    }
  });
  await test('D-3 password rule mirrors the dashboard rule (≥ 8, letters + digits)', () => {
    for (const ok of ['abcdefg1', 'Passw0rdLong', '1234567a']) assert(msgs.isAcceptablePassword(ok), ok);
    for (const bad of ['abc1', 'abcdefgh', '12345678', '', null]) assert(!msgs.isAcceptablePassword(bad), String(bad));
  });

  const actions = require(path.join(ROOT, 'app/(site)/auth/actions.ts'));
  const fd = (o) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(o)) f.set(k, v);
    return f;
  };
  const run = async (fn, form) => {
    try {
      return { result: await fn(null, fd(form)) };
    } catch (e) {
      if (e instanceof RedirectSignal) return { redirect: e.url };
      throw e;
    }
  };
  await test('D-4 sign-up: new address and already-registered address get IDENTICAL responses', async () => {
    reset();
    state.signupDisabled = false;
    state.auth.signUp = async () => ({ data: { user: { id: 'n', identities: [{}] }, session: null }, error: null });
    const fresh = await run(actions.signupAction, { fullName: 'A', email: 'new@courage-library.test', password: 'abcdefg1' });
    state.auth.signUp = async () => ({ data: { user: null, session: null }, error: { code: 'user_already_exists', status: 422, message: PROVIDER_TEXT } });
    const existing = await run(actions.signupAction, { fullName: 'A', email: 'old@courage-library.test', password: 'abcdefg1' });
    state.auth.signUp = async () => ({ data: { user: { id: 'o', identities: [] }, session: null }, error: null }); // obfuscated "exists" shape
    const obfuscated = await run(actions.signupAction, { fullName: 'A', email: 'old2@courage-library.test', password: 'abcdefg1' });
    const a = JSON.stringify(fresh);
    assert(a === JSON.stringify(existing) && a === JSON.stringify(obfuscated), `differ: ${a} | ${JSON.stringify(existing)} | ${JSON.stringify(obfuscated)}`);
    assert(fresh.result && fresh.result.code === 'check-email', a);
  });
  await test('D-5 reset: existing, unknown and failing addresses get IDENTICAL responses', async () => {
    reset();
    const answers = [];
    for (const res of [{ data: {}, error: null }, { data: null, error: { code: 'user_not_found', status: 404, message: PROVIDER_TEXT } }, { data: null, error: { status: 500, message: PROVIDER_TEXT } }]) {
      state.auth.resetPasswordForEmail = async () => res;
      answers.push(JSON.stringify(await run(actions.forgotPasswordAction, { email: 'who@courage-library.test' })));
    }
    assert(new Set(answers).size === 1, `differ: ${answers.join(' | ')}`);
    assert(answers[0].includes('check-email'), answers[0]);
  });
  await test('D-6 login: wrong password and unknown account give the same code; provider text never returned', async () => {
    reset();
    const answers = [];
    for (const err of [{ code: 'invalid_credentials', status: 400, message: PROVIDER_TEXT }, { code: 'user_not_found', status: 400, message: PROVIDER_TEXT }, { name: 'AuthApiError', status: 400, message: PROVIDER_TEXT }]) {
      state.auth.signInWithPassword = async () => ({ data: { user: null }, error: err });
      answers.push(JSON.stringify(await run(actions.loginAction, { email: 'who@courage-library.test', password: 'abcdefg1' })));
    }
    assert(new Set(answers).size === 1, `differ: ${answers.join(' | ')}`);
    assert(answers[0].includes('invalid-credentials'), answers[0]);
    // Supabase unreachable → "something went wrong", not "incorrect password" (account-independent)
    const outages = [];
    for (const err of [{ name: 'AuthRetryableFetchError', status: 0, message: PROVIDER_TEXT }, { status: 503, message: PROVIDER_TEXT }]) {
      state.auth.signInWithPassword = async () => ({ data: { user: null }, error: err });
      outages.push(JSON.stringify(await run(actions.loginAction, { email: 'who@courage-library.test', password: 'abcdefg1' })));
    }
    assert(outages.every((x) => x.includes('"code":"generic"')), `outage → ${outages.join(' | ')}`);
    assert(!answers.concat(outages).some((x) => x.includes('PROVIDER')), 'provider text returned');
  });
  await test('D-7 sign-up / update-password validate the password rule before calling Supabase', async () => {
    reset();
    let called = 0;
    state.auth.signUp = async () => (called++, { data: {}, error: null });
    state.auth.updateUser = async () => (called++, { data: {}, error: null });
    const s = await run(actions.signupAction, { email: 'x@courage-library.test', password: 'short1' });
    const u = await run(actions.updatePasswordAction, { password: 'abcdefgh', confirmPassword: 'abcdefgh' });
    const m = await run(actions.updatePasswordAction, { password: 'abcdefg1', confirmPassword: 'abcdefg2' });
    assert(s.result.code === 'weak-password' && u.result.code === 'weak-password' && m.result.code === 'password-mismatch', JSON.stringify([s, u, m]));
    assert(called === 0, 'Supabase called with an invalid password');
  });
  await test('D-8 static: auth actions / routes never return or redirect with provider error text', () => {
    for (const f of ['app/(site)/auth/actions.ts', 'app/(site)/auth/confirm/route.ts', 'app/(site)/auth/callback/route.ts']) {
      const src = read(f);
      assert(!/error\??\.message/.test(src), `${f} uses error.message`);
      assert(!/error_description|\?error=|\?message=/.test(src), `${f} forwards provider text`);
    }
    for (const f of walk(path.join(ROOT, 'app/(site)/auth')).filter((x) => /page\.tsx$/.test(x))) {
      const src = fs.readFileSync(f, 'utf8');
      assert(!/searchParams\??\.get\(\s*["'](error|message|error_description)["']/.test(src), `${rel(f)} renders a free-text query param`);
    }
  });
  await test('D-9 sign-up closed (server setting) → honest "Registrations open soon" page, no form; open → form', async () => {
    const signupPage = require(path.join(ROOT, 'app/(auth)/auth/signup/page.tsx'));
    const { SignupForm } = require(path.join(ROOT, 'app/(auth)/auth/signup/signup-form.tsx'));
    const find = (el, pred) => {
      if (!el || typeof el !== 'object') return false;
      if (Array.isArray(el)) return el.some((x) => find(x, pred));
      if (pred(el)) return true;
      return find(el.props && el.props.children, pred);
    };
    state.signupDisabled = true;
    const closed = await signupPage.default();
    assert(find(closed, (e) => e.props && Object.prototype.hasOwnProperty.call(e.props, 'data-signup-closed')), 'closed marker missing');
    assert(!find(closed, (e) => e.type === SignupForm), 'form rendered while closed');
    // AUTH-UX-1 (re-pointed, rule kept): the one h1 comes from THE auth heading (AuthHeading title → <h1>)
    assert(find(closed, (e) => (e.type === 'h1' && /Registrations open soon/.test(String(e.props.children))) || (e.type && e.type.name === 'AuthHeading' && e.props.title === 'Registrations open soon')), 'heading');
    state.signupDisabled = false;
    process.env.AUTH_SIGNUP_ENABLED = 'false';
    const forced = await signupPage.default();
    assert(!find(forced, (e) => e.type === SignupForm), 'AUTH_SIGNUP_ENABLED=false ignored');
    delete process.env.AUTH_SIGNUP_ENABLED;
    const open = await signupPage.default();
    // AUTH-UX-1 (re-pointed, rule kept): the form now sits inside THE auth layout (AuthShell → Suspense → SignupForm)
    assert(find(open, (e) => e.type === SignupForm) && !find(open, (e) => e.props && Object.prototype.hasOwnProperty.call(e.props, 'data-signup-closed')), 'form not rendered while open');
    reset();
    state.signupDisabled = true;
    let called = 0;
    state.auth.signUp = async () => (called++, { data: {}, error: null });
    const r = await run(actions.signupAction, { email: 'x@courage-library.test', password: 'abcdefg1' });
    assert(r.result.code === 'signup-closed' && called === 0, JSON.stringify(r));
    state.signupDisabled = false;
  });

  // ================= E. Session helper =================
  const ss = require(path.join(ROOT, 'lib/auth/session-state.ts'));
  await test('E-1 tri-state classification (user / none / error)', async () => {
    const c = (getUser) => ss.getSessionState({ auth: { getUser } });
    assert((await c(async () => ({ data: { user: { id: 1 } }, error: null }))).state === 'user', 'user');
    assert((await c(async () => ({ data: { user: null }, error: { name: 'AuthSessionMissingError', status: 400, message: 'Auth session missing!' } }))).state === 'none', 'missing');
    assert((await c(async () => ({ data: { user: null }, error: { name: 'AuthApiError', status: 403, code: 'bad_jwt', message: 'invalid JWT' } }))).state === 'none', 'bad jwt');
    assert((await c(async () => ({ data: { user: null }, error: { name: 'AuthRetryableFetchError', status: 0, message: 'fetch failed' } }))).state === 'error', 'retryable');
    assert((await c(async () => ({ data: { user: null }, error: { name: 'AuthApiError', status: 503, message: 'x' } }))).state === 'error', '503');
    assert((await c(async () => ({ data: null, error: { message: 'x', cause: { message: 'connect ETIMEDOUT' } } }))).state === 'error', 'cause');
    assert((await c(async () => { throw new TypeError('fetch failed'); })).state === 'error', 'thrown');
  });
  // feature-gated pages (notFound when a flag is off) are exercised with every flag on
  const { FEATURE_ENV } = require(path.join(ROOT, 'config/features.ts'));
  for (const k of Object.values(FEATURE_ENV)) process.env[k] = 'true';
  process.env.LIVE_CERTIFICATE_SIGNING_KEY_V1 = require('crypto').randomBytes(24).toString('hex'); // LIVE-CERT-KEY-GUARD: LIVE_TESTS needs a valid key (random per run; test-only constants are refused)
  const SU = require(path.join(ROOT, 'components/auth/session-unavailable.tsx'));
  const PAGES = [
    ['app/(site)/dashboard/page.tsx', {}],
    ['app/(site)/performance/page.tsx', {}],
    ['app/(site)/achievements/page.tsx', {}],
    ['app/(site)/certificates/page.tsx', {}],
    // app/(site)/premium/page.tsx removed by UX-2b (/premium → 308 /pricing)
    ['app/(site)/store/page.tsx', {}],
    ['app/(site)/wallet/page.tsx', {}],
    ['app/(exam)/mock-tests/[id]/take/page.tsx', { id: 'm-1' }],
    ['app/(exam)/live-tests/[slug]/take/page.tsx', { slug: 'l-1' }],
    ['app/(site)/live-tests/[slug]/result/page.tsx', { slug: 'l-1' }],
  ];
  await test(`E-2 simulated Supabase failure → retry UI, no redirect, no data (${PAGES.length} guarded pages)`, async () => {
    sessionOverride = () => ({ state: 'error' });
    const bad = [];
    try {
      for (const [file, params] of PAGES) {
        reset();
        let el;
        try {
          const mod = require(path.join(ROOT, file));
          el = await mod.default({ params: Promise.resolve(params), searchParams: Promise.resolve({}) });
        } catch (e) {
          bad.push(`${file}: threw ${e instanceof RedirectSignal ? 'redirect ' + e.url : e.message}`);
          continue;
        }
        if (!el || el.type !== SU.SessionUnavailable) bad.push(`${file}: rendered ${el && (el.type && (el.type.name || el.type))}`);
        if (state.redirects.length) bad.push(`${file}: redirect ${state.redirects.join(',')}`);
        if (state.db) bad.push(`${file}: ${state.db} data call(s)`);
      }
    } finally {
      sessionOverride = null;
    }
    assert(bad.length === 0, bad.join('\n        '));
  });
  await test('E-3 the same pages still redirect a signed-out visitor to login (state none)', async () => {
    sessionOverride = () => ({ state: 'none' });
    const bad = [];
    try {
      for (const [file, params] of PAGES) {
        reset();
        try {
          await require(path.join(ROOT, file)).default({ params: Promise.resolve(params), searchParams: Promise.resolve({}) });
          bad.push(`${file}: no redirect`);
        } catch (e) {
          if (!(e instanceof RedirectSignal) || !e.url.startsWith('/auth/login')) bad.push(`${file}: ${e.message}`);
        }
        if (state.db) bad.push(`${file}: ${state.db} data call(s)`);
      }
    } finally {
      sessionOverride = null;
    }
    assert(bad.length === 0, bad.join('\n        '));
  });
  await test('E-4 admin guards fail closed on a Supabase failure (deny; page guard → /auth/unavailable, not login)', async () => {
    state.getUser = () => {
      throw new TypeError('fetch failed');
    };
    let code = 'OK';
    try {
      await ra.requireAdmin({ permission: 'questions.view' });
    } catch (e) {
      code = e.code;
    }
    assert(code === 'UNAUTHORIZED', `requireAdmin → ${code}`);
    reset();
    let target = null;
    try {
      await ra.requireAdminPage({ permission: 'syllabus.edit', path: '/admin/syllabus' });
    } catch (e) {
      target = e instanceof RedirectSignal ? e.url : `threw ${e.message}`;
    }
    assert(target && target.startsWith('/auth/unavailable?next='), `requireAdminPage → ${target}`);
    assert(decodeURIComponent(target.split('next=')[1]) === '/admin/syllabus', target);
    state.getUser = () => ({ data: { user: null }, error: { name: 'AuthRetryableFetchError', status: 0, message: 'fetch failed' } });
    code = 'OK';
    try {
      await ra.requireAdmin({ permission: 'questions.view' });
    } catch (e) {
      code = e.code;
    }
    assert(code === 'UNAUTHORIZED', `requireAdmin (returned error) → ${code}`);
  });
  await test('E-5 middleware: Supabase failure does not send an admin page to login; signed-out still does', async () => {
    const { updateSession } = require(path.join(ROOT, 'lib/supabase/middleware.ts'));
    state.getUser = () => {
      throw new TypeError('fetch failed');
    };
    const err = await updateSession(new NextRequest('http://localhost:3100/admin/syllabus'));
    assert(!err.headers.get('location'), `error → ${err.headers.get('location')}`);
    state.getUser = () => ({ data: { user: null }, error: { name: 'AuthSessionMissingError', status: 400 } });
    const none = await updateSession(new NextRequest('http://localhost:3100/admin/syllabus'));
    const loc = none.headers.get('location') || '';
    assert(/\/auth\/login\?next=%2Fadmin%2Fsyllabus$/.test(loc), `none → ${loc}`);
  });
  await test('E-6 shell + guards use the shared helper; retry UI is a design-system component', () => {
    const shell = read('components/shell/app-shell.tsx');
    // RBAC-FIX R-A: the shell reads the tri-state session through getAccess() (lib/auth/access.ts → getSessionState, the
    // shared helper); "error" shows the retry banner; the studio link comes from team membership, never app_metadata
    const acc = read('lib/auth/access.ts');
    assert(/getAccess\(\)/.test(shell) && /\{session\.state === "error" && <SessionUnavailableBanner \/>\}/.test(shell) && !/auth\.getUser\(\)|app_metadata/.test(shell) && /isStaff: session\.state === "user" && session\.access\.isTeam,/.test(shell), 'app shell not tri-state');
    assert(/const session = await getSessionState<SessionUser>\(supabase\);/.test(acc) && /\} catch \{\s*return \{ state: "error" \};\s*\}/.test(acc), 'getAccess not built on the shared tri-state helper');
    for (const [file] of PAGES) {
      const src = read(file);
      assert(/getServerSession\(\)/.test(src) && /state === "error"\) return <SessionUnavailable/.test(src), `${file} not migrated`);
    }
    const su = read('components/auth/session-unavailable.tsx');
    assert(/@\/components\/ui\//.test(su) && /role="status"/.test(su), 'retry UI not built from the design system');
    assert(/Connection problem/.test(su) && /try again/i.test(su), 'retry copy');
  });

  // ================= F. Ratchet =================
  await test(`F-1 ratchet: raw auth.getUser() call sites outside the helper ≤ ${RATCHET_BASELINE}`, () => {
    const { count, sites } = countRawGetUser();
    assert(count <= RATCHET_BASELINE, `${count} > baseline ${RATCHET_BASELINE} — use getServerSession() / getSessionState() instead. New: ${sites.slice(-5).join(', ')}`);
    if (count < RATCHET_BASELINE) lines.push(`        note: ${count} < baseline ${RATCHET_BASELINE} — lower RATCHET_BASELINE in scripts/test_auth1.cjs`);
  });
}

/**
 * Raw `auth.getUser()` call sites (code lines, comments excluded) in app/ components/ lib/ services/, excluding
 * the tri-state helper itself and the app shell (which classifies its single call with classifyAuthResult).
 * AUTH-1 Stage 2a baseline after migrating the page guards, middleware and admin guards. May only go down.
 */
// RBAC-FIX R-A: 70 → 67 (the app shell and the role reads moved to getAccess(); ratchet tightened, never raised)
const RATCHET_BASELINE = 67;
const RATCHET_EXEMPT = new Set(['lib/auth/session-state.ts', 'components/shell/app-shell.tsx']);
function countRawGetUser() {
  const sites = [];
  for (const dir of ['app', 'components', 'lib', 'services']) {
    for (const f of walk(path.join(ROOT, dir)).filter((x) => /\.(ts|tsx)$/.test(x))) {
      const r = rel(f);
      if (RATCHET_EXEMPT.has(r)) continue;
      fs.readFileSync(f, 'utf8').split(/\r?\n/).forEach((line, i) => {
        const t = line.trim();
        if (t.startsWith('*') || t.startsWith('//') || t.startsWith('/*')) return;
        if (/auth\.getUser\(\)/.test(line)) sites.push(`${r}:${i + 1}`);
      });
    }
  }
  return { count: sites.length, sites };
}

// ================= L. Live =================
async function live() {
  const BASE = (process.env.BASE_URL || '').replace(/\/$/, '');
  const host = BASE ? new URL(BASE).hostname : '';
  if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(host)) throw new Error('--live needs BASE_URL on a local host (run via scripts/live/with-server.cjs)');
  if (typeof globalThis.WebSocket === 'undefined') globalThis.WebSocket = class DummyWebSocket {};
  const { readEnv } = require('./db/_db-env.cjs');
  const env = readEnv();
  const { createClient } = require('@supabase/supabase-js');
  const { chromium } = require('playwright');
  const { findUserByEmail } = require('./e2e/find-user.cjs');
  const admin = createClient(env('NEXT_PUBLIC_SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });
  const QA_STUDENT = 'qa-student@courage-library.test';
  const get = (p) => fetch(BASE + p, { redirect: 'manual', signal: AbortSignal.timeout(60000) });
  const locOf = (res) => {
    const l = res.headers.get('location');
    return l ? new URL(l, BASE) : null;
  };
  const freshHash = async () => {
    const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email: QA_STUDENT });
    if (error || !data || !data.properties || !data.properties.hashed_token) throw new Error(`generateLink failed (${error && error.status})`);
    return data.properties.hashed_token;
  };
  const profileName = async () => {
    // errors surface as-is (a network failure must not read as "qa-student missing")
    const u = await findUserByEmail(admin, QA_STUDENT);
    if (!u) throw new Error('qa-student missing');
    const { data, error } = await admin.from('user_profiles').select('full_name,is_active').eq('id', u.id).maybeSingle();
    if (error) throw new Error(`user_profiles read failed (${error.code || error.message})`);
    return data;
  };

  await test('L-1 /auth/confirm with a bogus token_hash → /auth/login?m=link-expired', async () => {
    const res = await get('/auth/confirm?token_hash=0000deadbeef0000deadbeef0000deadbeef0000deadbeef00000000&type=signup&next=%2Fdashboard');
    const l = locOf(res);
    assert(res.status >= 300 && res.status < 400 && l && l.pathname === '/auth/login' && l.search === '?m=link-expired', `${res.status} → ${l}`);
  });
  const before = await profileName();
  await test('L-2 valid token_hash (generated, no email sent) → signed in, lands on sanitized `next`; reuse → link-expired', async () => {
    const hash = await freshHash();
    const res = await get(`/auth/confirm?token_hash=${hash}&type=email&next=%2Fperformance`);
    const l = locOf(res);
    assert(res.status >= 300 && res.status < 400 && l && l.origin === new URL(BASE).origin && l.pathname === '/performance', `${res.status} → ${l && l.pathname}`);
    const cookies = (res.headers.getSetCookie ? res.headers.getSetCookie() : []).filter((c) => /sb-[^=]*-auth-token/.test(c));
    assert(cookies.length > 0, 'no session cookie set');
    const again = await get(`/auth/confirm?token_hash=${hash}&type=email&next=%2Fperformance`);
    const l2 = locOf(again);
    assert(l2 && l2.pathname === '/auth/login' && l2.search === '?m=link-expired', `reuse → ${l2}`);
  });
  await test('L-3 open redirect with a VALID token_hash stays on this origin', async () => {
    for (const v of ['//evil.example', 'https://evil.example/x', '/\\evil.example']) {
      const hash = await freshHash();
      const res = await get(`/auth/confirm?token_hash=${hash}&type=email&next=${encodeURIComponent(v)}`);
      const l = locOf(res);
      assert(l && l.origin === new URL(BASE).origin, `${JSON.stringify(v)} → ${l && l.host}`);
    }
  });
  await test('L-4 the confirm sign-in did not overwrite the stored profile (insert-only)', async () => {
    const after = await profileName();
    assert(before && after && before.full_name === after.full_name && before.is_active === after.is_active, 'profile changed by sign-in');
  });

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await (await browser.newContext()).newPage();
    const loginAt = async (q) => {
      await page.goto(`${BASE}/auth/login${q}`, { waitUntil: 'load', timeout: 120000 });
      await page.locator('input[type="email"]').first().waitFor({ state: 'visible', timeout: 120000 });
    };
    await test('L-5 ?m= allow-listed code renders its fixed text; unknown code / free text / ?error= render nothing', async () => {
      await loginAt('?m=link-expired');
      const n = await page.locator('[data-auth-notice]').allInnerTexts();
      assert(n.length === 1 && /invalid or has expired/.test(n[0]), `notice ${JSON.stringify(n)}`);
      for (const q of ['?m=hacked-by-someone', '?m=__proto__', `?m=${encodeURIComponent('<b>Call 1800 now</b>')}`, '?error=Call+1800+now&message=Call+1800+now&error_description=Call+1800+now']) {
        await loginAt(q);
        const cnt = await page.locator('[data-auth-notice],[data-auth-error]').count();
        const body = await page.locator('body').innerText();
        assert(cnt === 0 && !/1800|hacked/i.test(body), `${q}: ${cnt} message(s)`);
      }
    });
    await test('L-6 login: wrong password for a real account and an unknown account show the same fixed error', async () => {
      const errFor = async (email) => {
        await loginAt('');
        await page.fill('input[type="email"]', email);
        await page.fill('input[type="password"]', 'wrongpass1');
        await page.locator('button[type="submit"]').first().click();
        const el = page.locator('[data-auth-error]').first();
        await el.waitFor({ state: 'visible', timeout: 60000 });
        return [await el.getAttribute('data-auth-error'), await el.innerText()];
      };
      const a = await errFor(QA_STUDENT);
      const b = await errFor('nobody-auth1@example.test');
      // CI-FIX-1 (#74): with Supabase CAPTCHA on, both answers are the fixed captcha code instead — still identical
      assert(JSON.stringify(a) === JSON.stringify(b) && ['invalid-credentials', 'captcha-failed', 'captcha-required'].includes(a[0]), `${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
    });
    await test('L-7 (NEGATIVE, CI-FIX-1 #74) login form under CAPTCHA: field names unchanged, a fixed captcha code is shown, `next` is not followed', async () => {
      // Supabase CAPTCHA is ON: the form cannot sign in from a test (never solved / bypassed). A fixed dummy password —
      // never a real one. Signed-in behaviour is covered with CAPTCHA-safe QA sessions (scripts/live/qa-session.cjs).
      await loginAt('?next=%2Fperformance');
      await page.fill('input[name="email"]', QA_STUDENT);
      await page.fill('input[name="password"]', 'not-the-password-1');
      await page.locator('button[type="submit"]').first().click();
      const el = page.locator('[data-auth-error]').first();
      await el.waitFor({ state: 'visible', timeout: 60000 });
      const code = await el.getAttribute('data-auth-error');
      assert(['captcha-failed', 'captcha-required'].includes(code), `code ${code}`);
      assert(new URL(page.url()).pathname === '/auth/login', `moved to ${new URL(page.url()).pathname}`);
    });
    await test('L-8 /auth/unavailable renders the retry UI with a sanitized retry link', async () => {
      await page.goto(`${BASE}/auth/unavailable?next=${encodeURIComponent('//evil.example')}`, { waitUntil: 'load', timeout: 120000 });
      const box = page.locator('[data-session-unavailable]').first();
      await box.waitFor({ state: 'visible', timeout: 60000 });
      const href = await box.locator('a').first().getAttribute('href');
      assert(href === '/', `retry href ${href}`);
    });
  } finally {
    await browser.close();
  }
}

// ================= R. Resilience (Supabase blackholed in the server process) =================
/**
 * Run ONLY as:  AUTH1_BLACKHOLE=<refuse|hang> NODE_OPTIONS="--require ./scripts/live/supabase-blackhole.cjs"
 *               node scripts/live/with-server.cjs -- "node scripts/test_auth1.cjs --resilience=<refuse|hang>"
 * The preload makes every Supabase fetch of the LOCAL server fail at once (refuse) or never answer (hang). The visitor
 * presents a well-formed but never-validated session cookie (fake token; it is never sent anywhere: the blackhole
 * intercepts it), so every guard takes the "could not ask Supabase" path. No network is needed.
 */
const RES_MAX_MS = 20000; // middleware + page + shell auth reads, each ≤ AUTH_FETCH_TIMEOUT_MS (5 s)

/**
 * R6-DIAG-1 (FOOTER-1, owner): R-6's assertions — UNCHANGED, same order and messages — as a pure check. On a failure it
 * also returns fixed-format "DIAG R-6 …" lines (scripts/ci/run-quiet.cjs echoes them in CI, log-scanned): the
 * sub-check, route, HTTP status, elapsed ms, banner yes/no, "/" anonymous-vs-signed-in equality (+ where the two pages
 * first differ: char index and the nearest data-* attribute NAME). Never a server log, cookie, header, env value or body text.
 * Returns null when R-6 passes.
 */
const BANNER_RX = /couldn(&#x27;|')t check your sign-in/;
/** R6-DIAG-2: does a comment follow <!DOCTYPE html> directly (where the CI diff began, at=16)? yes / no */
const r6Marker = (t) => (/^\s*<!DOCTYPE html><!--/i.test(t || '') ? 'yes' : 'no');
/**
 * R6-SAME-GEN (FOOTER-1 retry, owner-approved): every ANONYMOUS "/" (the one fetched with the round and the one fetched
 * right after the signed-in "/") must carry no session-specific content — asserted explicitly by markers derived from
 * the fake session, not just by equality: the user id / e-mail / display name, pieces of the session token and cookie,
 * the "couldn't check your sign-in" banner, a server-set data-auth attribute, the session-unavailable marker, a visible
 * "Go to dashboard" outside the CSS-hidden auth-in wrapper (PERF-HOME-1: every visitor gets the same cached HTML with
 * the signed-in variant hidden until the pre-paint hint), and any Set-Cookie on the response.
 * Returns the name of the first marker found, or null.
 */
function r6AnonLeak(r, markers = []) {
  const t = r.text || '';
  for (const [name, value] of markers) if (value && t.includes(value)) return name;
  if (BANNER_RX.test(t)) return 'banner';
  if (r.setCookie) return 'setcookie';
  const markup = t.replace(/<script\b[\s\S]*?<\/script>/gi, '');
  if (/\sdata-auth="[^"]*"/.test(markup)) return 'dataauth';
  if (/data-session-unavailable/.test(markup)) return 'session';
  let i = -1;
  while ((i = markup.indexOf('>Go to dashboard<', i + 1)) >= 0) {
    const wrap = [...markup.slice(Math.max(0, i - 700), i).matchAll(/class="([^"]*\bauth-(?:in|out)\b[^"]*)"/g)].map((m) => m[1]).pop();
    if (!wrap || !/\bauth-in\b/.test(wrap)) return 'dashboard';
  }
  return null;
}

function r6Check(results, fmt, markers = []) {
  const d = (o) => `DIAG R-6 ${Object.entries(o).map(([k, v]) => `${k}=${String(v).replace(/[^A-Za-z0-9/_.-]/g, '_').slice(0, 40)}`).join(' ')}`;
  const row = (check, r, extra = {}) => d({ check, route: r.p, status: r.status, ms: r.ms, banner: BANNER_RX.test(r.text || '') ? 'yes' : 'no', round: r.round, ...extra });
  const anon = results.filter((r) => r.kind === 'public page' || r.kind === 'auth page' || r.kind === 'public page after');
  const withCookie = results.filter((r) => r.kind === 'public page + session cookie');
  const bad = anon.concat(withCookie).filter((r) => r.status !== 200);
  if (bad.length > 0) return { msg: `${bad.length}: ${fmt(bad)}`, diag: bad.slice(0, 8).map((r) => row('status', r)) };
  const noBanner = withCookie.filter((r) => !BANNER_RX.test(r.text));
  if (noBanner.length > 0) return { msg: 'banner missing for the signed-in visitor', diag: noBanner.slice(0, 8).map((r) => row('banner', r)) };
  const anonBanner = anon.filter((r) => r.p === '/' && BANNER_RX.test(r.text));
  if (anonBanner.length > 0) return { msg: 'banner shown to an anonymous visitor', diag: anonBanner.slice(0, 8).map((r) => row('anonbanner', r)) };
  // R6-SAME-GEN guard: every anonymous "/" (before and after) carries no session-specific content
  const anonHome = anon.filter((r) => r.p === '/');
  const leaks = anonHome.map((r) => [r, r6AnonLeak(r, markers)]).filter(([, m]) => m);
  if (leaks.length > 0) return { msg: `an anonymous "/" carries session-specific content (${leaks.map(([r, m]) => `round ${r.round} ${r.kind === 'public page after' ? 'after' : 'before'}: ${m}`).slice(0, 4).join('; ')})`, diag: leaks.slice(0, 8).map(([r, m]) => d({ check: 'anonguard', route: r.p, status: r.status, round: r.round, which: r.kind === 'public page after' ? 'after' : 'before', marker: m })) };
  // the cached "/" for a signed-in visitor: 200, no redirect, byte-identical (nothing normalised beyond the existing
  // <!-- --> text separators) to an anonymous "/" of the SAME cache generation — the one fetched with the round (before)
  // OR the one fetched right after the signed-in response (after). Both neighbours passed the guard above.
  const cached = results.filter((r) => r.kind === 'cached page + session cookie');
  const strip = (t) => t.replace(/<!-- -->/g, '');
  const before = (r) => anon.find((x) => x.kind === 'public page' && x.p === '/' && x.round === r.round);
  const after = (r) => anon.find((x) => x.kind === 'public page after' && x.p === '/' && x.round === r.round);
  const same = (r) => {
    if (r.status !== 200) return false;
    return [before(r), after(r)].some((a) => a && a.status === 200 && strip(r.text) === strip(a.text));
  };
  if (!(cached.length >= 1 && cached.every(same))) {
    // ≤ 2 failing rounds × 3 lines = 6 DIAG lines (the run-quiet maximum is 8)
    const diag = (cached.length ? cached : [{ p: '/', status: 0, ms: 0, text: '', round: -1 }]).filter((r) => !same(r)).slice(0, 2).flatMap((r) => {
      const a = before(r);
      const n = after(r);
      const x = strip(r.text || '');
      const y = strip((a && a.text) || '');
      let i = 0;
      while (i < x.length && i < y.length && x[i] === y[i]) i++;
      const attr = (x.slice(Math.max(0, i - 400), i).match(/data-[a-z][a-z-]*/g) || ['none']).pop();
      // ≤ 8 pairs (the run-quiet DIAG format): the signed-in "/" vs the anonymous "/" of the same round
      // R6-DIAG-2 (FOOTER-1 retry, owner): for BOTH "/" responses — x-nextjs-cache, age, body length, and whether the
      // build-marker comment follows <!DOCTYPE html> directly (s = signed-in, a = anonymous; none = header absent)
      return [
        d({ check: 'same', route: r.p, status: r.status, ms: r.ms, same: 'no', anonms: a ? a.ms : 'missing', at: i, attr }),
        d({ sxcache: r.xcache || 'none', sage: r.age || 'none', slen: (r.text || '').length, smark: r6Marker(r.text), axcache: (a && a.xcache) || 'none', aage: (a && a.age) || 'none', alen: ((a && a.text) || '').length, amark: a ? r6Marker(a.text) : 'missing' }),
        // R6-SAME-GEN: the anonymous "/" fetched right after the signed-in one (n = next)
        d({ nxcache: (n && n.xcache) || (n ? 'none' : 'missing'), nage: (n && n.age) || 'none', nlen: ((n && n.text) || '').length, nmark: n ? r6Marker(n.text) : 'missing', nms: n ? n.ms : 'missing', nsame: n && strip(r.text || '') === strip(n.text || '') ? 'yes' : 'no' }),
      ];
    });
    return { msg: `cached "/" with a session cookie: ${cached.map((r) => r.status)} (must be 200 and identical to an anonymous page of the same round, fetched before or right after it)`, diag };
  }
  return null;
}

/** R6-DIAG-1 negative control: forced failures print well-formed DIAG lines; a passing set prints none. */
function r6SelfTest() {
  const { DIAG_RX } = require('./ci/run-quiet.cjs');
  const fmt = (rs) => rs.map((r) => `${r.p} ${r.status}`).join('; ');
  const page = (p, kind, round, text, status = 200, ms = 120) => ({ p, kind, round, text, status, ms });
  const HOME = '<html><body><div data-landing="v1">x</div><footer data-footer="public">f</footer></body></html>';
  const ABOUT = '<p>We couldn&#x27;t check your sign-in.</p>';
  const ok = [page('/', 'public page', 0, HOME), page('/auth/signup', 'auth page', 0, '<form>'), page('/', 'cached page + session cookie', 0, HOME), page('/about', 'public page + session cookie', 0, ABOUT, 200, 5100)];
  const cases = [
    ['passing set → null, no DIAG', ok, null, 0],
    ['status', ok.map((r) => (r.p === '/auth/signup' ? { ...r, status: 500 } : r)), 'check=status', 1],
    ['banner missing', ok.map((r) => (r.p === '/about' ? { ...r, text: '<p>about</p>' } : r)), 'check=banner route=/about status=200 ms=5100 banner=no', 1],
    ['anon banner', ok.map((r) => (r.kind === 'public page' ? { ...r, text: HOME + ABOUT } : r)), 'check=anonbanner', 1],
    ['"/" differs', ok.map((r) => (r.kind === 'cached page + session cookie' ? { ...r, text: HOME.replace('>f<', '>g<') } : r)), 'check=same route=/ status=200 ms=120 same=no', 3],
  ];
  let fails = 0;
  for (const [name, rs, want, n] of cases) {
    const f = r6Check(rs, fmt);
    const good = want === null ? f === null : !!f && f.diag.length === n && f.diag.every((l) => DIAG_RX.test(l)) && f.diag[0].includes(want);
    if (want !== null && f) console.log(`  ${name}: ${f.diag[0]}`);
    if (!good) {
      fails++;
      console.log(`  FAIL  R6-DIAG ${name}: ${f ? JSON.stringify(f.diag) : 'null'}`);
    }
  }
  const same = r6Check(cases[4][1], fmt);
  if (!/^DIAG R-6 check=same route=\/ status=200 ms=120 same=no anonms=120 at=\d+ attr=data-footer$/.test(same.diag[0])) {
    fails++;
    console.log(`  FAIL  R6-DIAG "/" diff location: ${same.diag[0]}`);
  }
  // R6-DIAG-2: the second line — both "/" responses' cache header, age, length, marker (headers absent → none)
  if (!/^DIAG R-6 sxcache=none sage=none slen=\d+ smark=no axcache=none aage=none alen=\d+ amark=no$/.test(same.diag[1] || '')) {
    fails++;
    console.log(`  FAIL  R6-DIAG-2 headers line (absent headers): ${same.diag[1]}`);
  }
  const MARKED = `<!DOCTYPE html><!--b1d-->${HOME}`;
  const hdr = r6Check(ok.map((r) => (r.kind === 'cached page + session cookie' ? { ...r, text: MARKED, xcache: 'STALE', age: '17' } : r.kind === 'public page' ? { ...r, text: `<!DOCTYPE html>${HOME}`, xcache: 'HIT', age: '3' } : r)), fmt);
  if (!hdr || !/^DIAG R-6 sxcache=STALE sage=17 slen=\d+ smark=yes axcache=HIT aage=3 alen=\d+ amark=no$/.test(hdr.diag[1] || '') || !hdr.diag.every((l) => DIAG_RX.test(l))) {
    fails++;
    console.log(`  FAIL  R6-DIAG-2 headers line (present headers): ${hdr && hdr.diag[1]}`);
  } else console.log(`  headers: ${hdr.diag[1]}`);
  // never more than 8 lines: 6 failing rounds → 2 rounds × 3 lines
  const many = r6Check([0, 1, 2, 3, 4, 5].flatMap((rd) => [page('/', 'public page', rd, HOME), page('/', 'cached page + session cookie', rd, HOME.replace('>f<', '>g<'))]).concat([page('/about', 'public page + session cookie', 0, ABOUT)]), fmt);
  if (!many || many.diag.length !== 6 || !many.diag.every((l) => DIAG_RX.test(l))) {
    fails++;
    console.log(`  FAIL  R6-DIAG-2 line cap: ${many ? many.diag.length : 'null'} lines`);
  }
  // R6-DIAG-2 third line: the anonymous "/" fetched right after the signed-in one (missing → missing)
  if (!/^DIAG R-6 nxcache=missing nage=none nlen=0 nmark=missing nms=missing nsame=no$/.test(same.diag[2] || '')) {
    fails++;
    console.log(`  FAIL  R6-DIAG-2 after line: ${same.diag[2]}`);
  }

  // ---- R6-SAME-GEN (owner-approved): before OR right-after, byte-exact; every anonymous "/" guarded by markers
  const UID = '00000000-0000-4000-8000-0000000a0711';
  const MK = [['userid', UID], ['email', 'resilience@example.test'], ['name', 'resilience']];
  const OLD = `<!DOCTYPE html><!--b1d-->${HOME}`; // build-time generation (build-id comment)
  const NEW = `<!DOCTYPE html>${HOME}`; // a runtime regeneration
  const round = (before, signed, after, extra = {}) => [
    page('/', 'public page', 0, before),
    { ...page('/', 'cached page + session cookie', 0, signed), ...(extra.signed || {}) },
    ...(after === null ? [] : [{ ...page('/', 'public page after', 0, after), ...(extra.after || {}) }]),
    page('/about', 'public page + session cookie', 0, ABOUT, 200, 5100),
  ];
  const GEN = [
    // the CI case: before = build-time page, signed-in + after = the regenerated page → pass
    ['regeneration between before and signed-in, after = same generation → pass', round(OLD, NEW, NEW), null],
    ['no regeneration: before = signed-in → pass', round(NEW, NEW, NEW), null],
    // owner negative control (1): the signed-in page carries the banner / the user id → fail
    ['(1) signed-in page with the banner → fail', round(NEW, NEW.replace('>x<', `>x${ABOUT}<`), NEW), 'check=same'],
    ['(1) signed-in page with the user id → fail', round(NEW, NEW.replace('>x<', `>${UID}<`), NEW), 'check=same'],
    // owner negative control (2): a poisoned anonymous-after page that carries the user marker AND equals the signed-in page
    ['(2) poisoned after page = signed-in page with the user id → fail (guard)', round(NEW, NEW.replace('>x<', `>${UID}<`), NEW.replace('>x<', `>${UID}<`)), 'check=anonguard route=/ status=200 round=0 which=after marker=userid'],
    ['(2) poisoned after page with the e-mail → fail (guard)', round(NEW, NEW.replace('>x<', '>resilience@example.test<'), NEW.replace('>x<', '>resilience@example.test<')), 'check=anonguard'],
    ['(2) poisoned before page with the banner → fail (guard)', round(NEW.replace('>x<', `>x${ABOUT}<`), NEW.replace('>x<', `>x${ABOUT}<`), NEW), 'check=anon'],
    // owner negative control (3): both neighbours from other generations → fail
    ['(3) before and after both from other generations → fail', round(OLD, NEW, NEW.replace('>f<', '>h<')), 'check=same'],
    ['(3) after missing, before from another generation → fail', round(OLD, NEW, null), 'check=same'],
    // the guard's other markers
    ['anonymous "/" sets a cookie → fail', round(NEW, NEW, NEW, { after: { setCookie: true } }), 'marker=setcookie'],
    ['anonymous "/" with a server-set data-auth → fail', round(NEW, NEW, NEW.replace('<html>', '<html data-auth="in">')), 'marker=dataauth'],
    ['anonymous "/" with a visible "Go to dashboard" → fail', round(NEW, NEW, NEW.replace('>x<', '><a href="/dashboard">Go to dashboard</a><')), 'marker=dashboard'],
    ['"Go to dashboard" inside the CSS-hidden auth-in wrapper → pass', round(NEW.replace('>x<', '><span class="auth-in cl-vh__auth"><a href="/dashboard">Go to dashboard</a></span><'), NEW.replace('>x<', '><span class="auth-in cl-vh__auth"><a href="/dashboard">Go to dashboard</a></span><'), NEW), null],
    ['the hint script itself (data-auth inside <script>) → pass', round(`${NEW}<script>document.documentElement.setAttribute("data-auth","in")</script>`, `${NEW}<script>document.documentElement.setAttribute("data-auth","in")</script>`, NEW), null],
  ];
  for (const [name, rs, want] of GEN) {
    const f = r6Check(rs, fmt, MK);
    const good = want === null ? f === null : !!f && f.diag.length >= 1 && f.diag.every((l) => DIAG_RX.test(l)) && f.diag[0].includes(want);
    if (!good) {
      fails++;
      console.log(`  FAIL  R6-SAME-GEN ${name}: ${f ? JSON.stringify(f.diag.slice(0, 2)) : 'null (passed)'}`);
    } else if (want !== null) console.log(`  ${name}: ${f.diag[0]}`);
  }
  const total = cases.length + 4 + GEN.length;
  console.log(`R6-DIAG self-test: ${total - fails}/${total} passed`);
  return fails === 0;
}

async function resilience(mode) {
  const BASE = (process.env.BASE_URL || '').replace(/\/$/, '');
  if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) throw new Error('--resilience needs BASE_URL on a local host (run via scripts/live/with-server.cjs)');
  if (!['refuse', 'hang'].includes(mode)) throw new Error('--resilience=refuse|hang');
  const { readEnv } = require('./db/_db-env.cjs');
  const env = readEnv();
  const ref = new URL(env('NEXT_PUBLIC_SUPABASE_URL')).hostname.split('.')[0];
  const b64u = (s) => Buffer.from(s).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const fakeUser = { id: '00000000-0000-4000-8000-0000000a0711', aud: 'authenticated', role: 'authenticated', email: 'resilience@example.test', app_metadata: { role: 'admin' }, user_metadata: {} };
  const fakeJwt = `${b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64u(JSON.stringify({ sub: fakeUser.id, aud: 'authenticated', role: 'authenticated', exp: now + 3600 }))}.${b64u('not-a-signature')}`;
  const session = { access_token: fakeJwt, token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: 'not-a-refresh-token', user: fakeUser };
  const COOKIE = `sb-${ref}-auth-token=base64-${b64u(JSON.stringify(session))}`;
  const STACK = /\bat [\w.<>]+ \(|node_modules|\.next[\\/]server|fetch failed|ECONNREFUSED|AuthRetryableFetchError|blackhole|TypeError:/;

  const timed = async (method, p, { cookie = true, body } = {}) => {
    const started = Date.now();
    const headers = { accept: p.startsWith('/api/') ? 'application/json' : 'text/html' };
    if (cookie) headers.cookie = COOKIE;
    if (body) headers['content-type'] = 'application/json';
    try {
      const res = await fetch(BASE + p, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(RES_MAX_MS + 10000) });
      const text = await res.text();
      // FOOTER-1 retry R6-DIAG-2: only these two cache headers are kept (for the failure-only DIAG lines) — never others
      // R6-SAME-GEN: whether the response sets a cookie (a yes / no only — the value is never kept)
      const setCookie = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie().length > 0 : !!res.headers.get('set-cookie');
      return { p, status: res.status, location: res.headers.get('location') || '', text, ms: Date.now() - started, xcache: res.headers.get('x-nextjs-cache'), age: res.headers.get('age'), setCookie };
    } catch (e) {
      return { p, status: 0, location: '', text: '', ms: Date.now() - started, err: e.name };
    }
  };
  const TARGETS = [
    ['GET', '/', { cookie: false }, 'public page'],
    // PERF-HOME-1 (owner, option 1): "/" is cached HTML identical for everyone (no per-visitor banner possible there);
    // the banner rule applies to the public pages that still render the session shell — /about
    ['GET', '/', {}, 'cached page + session cookie'],
    ['GET', '/about', {}, 'public page + session cookie'],
    ['GET', '/dashboard', {}, 'student page'],
    ['GET', '/wallet', {}, 'student page'],
    ['GET', '/store', {}, 'student page'],
    ['GET', '/admin', {}, 'admin page'],
    ['GET', '/admin/syllabus', {}, 'admin page'],
    ['GET', '/api/admin/current-affairs/articles', {}, 'admin API'],
    ['POST', '/api/store/redeem', { body: JSON.stringify({ rewardId: 'x' }) }, 'student API'],
    ['GET', '/auth/signup', { cookie: false }, 'auth page'],
  ];
  const results = [];
  for (let round = 0; round < 6; round++) {
    // 11 concurrent requests per round, 6 rounds = 66 requests; R6-SAME-GEN: right after the signed-in "/" answers, one
    // more ANONYMOUS "/" (same cache generation as the signed-in page) → 72 requests
    const rs = await Promise.all(
      TARGETS.map(([m, p, o, kind]) =>
        timed(m, p, o).then(async (r) => {
          const row = { ...r, kind, round };
          if (kind !== 'cached page + session cookie') return [row];
          const next = await timed('GET', '/', { cookie: false });
          return [row, { ...next, kind: 'public page after', round }];
        }),
      ),
    );
    results.push(...rs.flat());
  }
  // R6-SAME-GEN: markers derived from the fake session — none may appear in an anonymous "/"
  const sessionB64 = COOKIE.split('=base64-')[1] || '';
  const R6_MARKERS = [
    ['userid', fakeUser.id],
    ['email', fakeUser.email],
    ['name', fakeUser.email.split('@')[0]],
    ['token', fakeJwt.split('.')[1]],
    ['refresh', session.refresh_token],
    ['cookie', sessionB64.slice(0, 40)],
  ];
  const fmt = (rs) => rs.map((r) => `${r.p} ${r.status}${r.location ? ' → ' + r.location : ''} ${r.ms}ms${r.err ? ' ' + r.err : ''}`).slice(0, 4).join('; ');

  await test(`R-1 [${mode}] ${results.length} requests across public / student / admin pages, admin + student API: all answered within ${RES_MAX_MS / 1000} s`, () => {
    const bad = results.filter((r) => r.status === 0 || r.ms > RES_MAX_MS);
    const max = Math.max(...results.map((r) => r.ms));
    assert(bad.length === 0, `${bad.length} unanswered / slow: ${fmt(bad)}`);
    lines.push(`        slowest ${max} ms`);
  });
  await test(`R-2 [${mode}] no response contains a stack trace or provider error text`, () => {
    const bad = results.filter((r) => STACK.test(r.text));
    assert(bad.length === 0, `${bad.length}: ${fmt(bad)} — ${bad[0] && (bad[0].text.match(STACK) || [''])[0]}`);
  });
  await test(`R-3 [${mode}] student pages: "Connection problem" retry UI, 200, no redirect (to login or anywhere), no student data`, () => {
    const rs = results.filter((r) => r.kind === 'student page');
    const bad = rs.filter((r) => r.status !== 200 || r.location || !/data-session-unavailable/.test(r.text) || !/Connection problem/.test(r.text));
    assert(rs.length >= 18 && bad.length === 0, `${bad.length}/${rs.length}: ${fmt(bad)}`);
    // the visitor's identity never reaches the HTML (nothing was loaded for them)
    assert(!rs.some((r) => r.text.includes('resilience@example.test') || r.text.includes(fakeUser.id)), 'user identity rendered');
  });
  await test(`R-4 [${mode}] admin pages: denied → /auth/unavailable?next=<admin path>, never login, never rendered`, () => {
    const rs = results.filter((r) => r.kind === 'admin page');
    const bad = rs.filter((r) => !(r.status >= 300 && r.status < 400) || !/^\/auth\/unavailable\?next=%2Fadmin/.test(r.location.replace(BASE, '')));
    assert(rs.length >= 12 && bad.length === 0, `${bad.length}/${rs.length}: ${fmt(bad)}`);
  });
  await test(`R-5 [${mode}] APIs fail closed: admin API 401, student API 401 (no data, JSON only)`, () => {
    const rs = results.filter((r) => r.kind === 'admin API' || r.kind === 'student API');
    const bad = rs.filter((r) => r.status !== 401 || !/^\s*\{/.test(r.text));
    assert(rs.length >= 12 && bad.length === 0, `${bad.length}/${rs.length}: ${fmt(bad)}`);
  });
  await test(`R-6 [${mode}] public pages render (200); the signed-in visitor sees the "couldn't check your sign-in" banner on session-shell pages, not a login redirect; cached "/" is the same page for everyone`, () => {
    // R6-DIAG-1: the SAME assertions (unchanged), moved into r6Check so a failure also prints which sub-check failed
    const failure = r6Check(results, fmt, R6_MARKERS);
    if (failure) {
      for (const l of failure.diag) console.log(l);
      throw new Error(failure.msg);
    }
  });

  // server action: the real login form (useActionState → loginAction → signInWithPassword, blackholed)
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await (await browser.newContext()).newPage();
    await test(`R-7 [${mode}] server action (login × 3): fixed "something went wrong" code, no "incorrect password", stays on the page`, async () => {
      for (let i = 0; i < 3; i++) {
        await page.goto(`${BASE}/auth/login`, { waitUntil: 'load', timeout: 60000 });
        await page.locator('input[name="email"]').waitFor({ state: 'visible', timeout: 60000 });
        await page.fill('input[name="email"]', 'resilience@example.test');
        await page.fill('input[name="password"]', 'abcdefg1');
        const started = Date.now();
        await page.locator('button[type="submit"]').first().click();
        const el = page.locator('[data-auth-error]').first();
        await el.waitFor({ state: 'visible', timeout: RES_MAX_MS });
        const code = await el.getAttribute('data-auth-error');
        const text = await el.innerText();
        assert(code === 'generic' && !/incorrect/i.test(text) && !STACK.test(text), `attempt ${i + 1}: ${code} / ${text}`);
        assert(new URL(page.url()).pathname === '/auth/login', `moved to ${page.url()}`);
        assert(Date.now() - started <= RES_MAX_MS, `took ${Date.now() - started} ms`);
      }
    });
  } finally {
    await browser.close();
  }
  await test(`R-8 [${mode}] the server is still up and serving at the end`, async () => {
    const r = await timed('GET', '/auth/login', { cookie: false });
    assert(r.status === 200, `GET /auth/login → ${r.status} ${r.err || ''}`);
  });
}

(async () => {
  if (ARGS.has('--r6-self-test')) process.exit(r6SelfTest() ? 0 : 1);
  const resMode = [...ARGS].find((a) => a.startsWith('--resilience'));
  if (resMode) {
    await resilience(resMode.split('=')[1]);
    console.log(`AUTH-1 Stage 2a resilience gate (${resMode.split('=')[1]})`);
    console.log(lines.join('\n'));
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
  }
  if (ARGS.has('--count')) {
    const { count, sites } = countRawGetUser();
    console.log(`raw auth.getUser() call sites: ${count}`);
    if (ARGS.has('--list')) sites.forEach((s) => console.log(`  ${s}`));
    return;
  }
  if (LIVE) await live();
  else await offline();
  console.log(`AUTH-1 Stage 2a ${LIVE ? 'live' : 'offline'} gate`);
  console.log(lines.join('\n'));
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(`AUTH-1 gate crashed: ${e && e.message}`);
  process.exit(2);
});
