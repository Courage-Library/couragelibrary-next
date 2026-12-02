/**
 * HOTFIX-1: permanent QA identity guard (unit, NO network).
 *
 *   G-01 the protected set is parsed from docs/testing/QA_IDENTITIES.md (qa-admin, qa-staff, qa-student, W2 reviewer)
 *   G-02 assertDeletable refuses every permanent identity (also with different case / whitespace) and unknown e-mails
 *   G-03 guardedDeleteUser (mocked admin) refuses each permanent identity by id: deleteUser is never called
 *   G-04 guardedDeleteUser allows a non-listed user: deleteUser is reached exactly once
 *   G-05 guardedDeleteUser fails closed when the user cannot be verified (lookup error / missing user)
 *   G-06 cleanup-student.cjs: refuses a permanent identity without E2E_KEEP_USER=1 BEFORE any connection, re-checks the
 *        found user, and deletes only through guardedDeleteUser
 *   G-07 no script/source calls auth.admin.deleteUser directly (only the guard; test mocks excluded)
 *   G-08 findUserByEmail / findUser use their e-mail argument (the cause of the false existence check in B1)
 *   G-07 (IDENTITY-GUARD-G07, 2026-12-02): allowed = the script guard + THE app helper lib/auth/refused-google-delete.ts
 *        (re-read by id, QA refusal, the rule, fail closed, one audit row); 7 negative controls
 *   G-09 the app helper against a mocked service-role client: removes only a fresh Google-only account without a profile,
 *        one audit row (id + reason, no personal data); refusals, failed reads and bad input delete nothing
 *
 * Run: node scripts/test_qa_identity_guard.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const guard = require('./qa/qa-identity-guard.cjs');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { const info = await fn(); passed++; console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`); } catch (e) { failed++; console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 800)}`); }
}
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };

// IDENTITY-GUARD-G07: THE app-side guarded delete and the G-07 rule (exact allowance + required structure)
const APP_DELETE_HELPER = 'lib/auth/refused-google-delete.ts';
const DELETE_CALL = /\.deleteUser\s*\(/; // mocks define `deleteUser:` (property), not a call
function g07(files) {
  const why = [];
  for (const [rel, raw] of files) {
    // comments never count (a doc comment may NAME the call); newlines kept so line numbers stay right
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
    const lines = src.split(/\r?\n/);
    const hits = lines.map((l, i) => (DELETE_CALL.test(l) ? i + 1 : 0)).filter(Boolean);
    if (!hits.length) continue;
    if (rel !== APP_DELETE_HELPER) { why.push(...hits.map((n) => `${rel}:${n}`)); continue; }
    if (hits.length !== 1) why.push(`${rel}: ${hits.length} deleteUser calls (exactly 1 allowed)`);
    const at = src.search(DELETE_CALL);
    const before = src.slice(0, at);
    const need = [
      ['re-read by id', /const reread = await admin\.auth\.admin\.getUserById\(userId\);/],
      ['fail closed on a failed re-read', /if \(reread\.error \|\| !reread\.data \|\| !reread\.data\.user \|\| reread\.data\.user\.id !== userId\) return "failed";/],
      ['QA identities refused', /if \(isQaIdentity\(fresh\.email\)\) return "kept";/],
      ['fail closed on a failed profile read', /if \(profile\.error\) return "failed";/],
      ['the rule on the re-read account', /if \(!isRemovableRefusedGoogleAccount\(fresh, !!profile\.data, deps\.now\)\) return "kept";/],
    ];
    for (const [n, re] of need) if (!re.test(before)) why.push(`${rel}: ${n} missing before the delete`);
    if (!/const audit = await admin\.from\("admin_audit_logs"\)\.insert\(\{/.test(src.slice(at))) why.push(`${rel}: no audit row after the delete`);
    if (!/^import "server-only";/.test(src)) why.push(`${rel}: not server-only`);
  }
  if (!files.some(([f]) => f === APP_DELETE_HELPER)) why.push(`${APP_DELETE_HELPER} missing`);
  return why;
}
/** load the TS helper with its real rule modules; server-only + the service-role client stubbed (never used: deps.admin) */
function loadAppHelper() {
  const ts = require('typescript');
  const Module = require('module');
  const load = (rel) => {
    const file = path.join(ROOT, rel);
    const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
    const m = new Module(file, module);
    m.filename = file;
    m.paths = Module._nodeModulePaths(path.dirname(file));
    m.require = (id) => {
      if (id === 'server-only') return {};
      if (id === '@/lib/supabase/server') return { createAdminServerSupabaseClient: () => { throw new Error('the real service-role client must never be used in the test'); } };
      if (id.startsWith('@/')) {
        const t = id.slice(2);
        const cand = [`${t}.ts`, `${t}.tsx`].find((c) => fs.existsSync(path.join(ROOT, c)));
        if (!cand) throw new Error(`unresolved ${id}`);
        return load(cand);
      }
      return require(id);
    };
    m._compile(js, file);
    return m.exports;
  };
  return load(APP_DELETE_HELPER);
}
const throws = (fn, re) => { try { fn(); } catch (e) { if (!re || re.test(e.message)) return true; throw new Error(`unexpected error: ${e.message}`); } throw new Error('expected a refusal'); };
const rejects = async (p, re) => { try { await p; } catch (e) { if (!re || re.test(e.message)) return true; throw new Error(`unexpected error: ${e.message}`); } throw new Error('expected a refusal'); };

const PERMANENT = ['qa-admin@courage-library.test', 'qa-staff@courage-library.test', 'qa-student@courage-library.test'];

/** Mock of supabase-js admin auth: users by id, records deleteUser calls. No network. */
function mockAdmin(usersById, { lookupError = false } = {}) {
  const calls = { deleteUser: [] };
  return {
    calls,
    auth: { admin: {
      getUserById: async (id) => (lookupError ? { data: null, error: { message: 'lookup failed' } } : { data: { user: usersById[id] || null }, error: null }),
      deleteUser: async (id) => { calls.deleteUser.push(id); return { data: {}, error: null }; },
    } },
  };
}

(async () => {
  console.log('HOTFIX-1 QA identity guard');

  await test('G-01 protected identities parsed from QA_IDENTITIES.md', async () => {
    const list = guard.permanentIdentityEmails();
    for (const e of PERMANENT) assert(list.includes(e), `missing ${e.split('@')[0]}`);
    assert(list.some((e) => e.startsWith('qa-content-reviewer-gap22a@')), 'W2 reviewer residue must be protected too');
    return `${list.length} protected`;
  });

  await test('G-02 assertDeletable refuses permanent identities (case/whitespace variants) and unknown e-mails', async () => {
    for (const e of PERMANENT) {
      throws(() => guard.assertDeletable(e), /permanent QA identity/);
      throws(() => guard.assertDeletable(`  ${e.toUpperCase()} `), /permanent QA identity/);
    }
    throws(() => guard.assertDeletable(null), /unknown/);
    throws(() => guard.assertDeletable(''), /unknown/);
    assert(guard.assertDeletable('qa-student-e2e@example.test') === true, 'temp E2E student must be deletable');
  });

  await test('G-03 guardedDeleteUser refuses each permanent identity by id; deleteUser never called', async () => {
    const users = Object.fromEntries(PERMANENT.map((e, i) => [`id-${i}`, { id: `id-${i}`, email: e }]));
    const admin = mockAdmin(users);
    for (const id of Object.keys(users)) await rejects(guard.guardedDeleteUser(admin, id), /permanent QA identity/);
    assert(admin.calls.deleteUser.length === 0, `deleteUser was called ${admin.calls.deleteUser.length}x`);
    return `${PERMANENT.length} refused`;
  });

  await test('G-04 guardedDeleteUser allows a non-listed user (deleteUser reached once)', async () => {
    const admin = mockAdmin({ 'id-temp': { id: 'id-temp', email: 'qa-student-e2e@example.test' } });
    await guard.guardedDeleteUser(admin, 'id-temp');
    assert(admin.calls.deleteUser.length === 1 && admin.calls.deleteUser[0] === 'id-temp', 'allowed path not reached');
  });

  await test('G-05 guardedDeleteUser fails closed when the user cannot be verified', async () => {
    const a1 = mockAdmin({}, { lookupError: true });
    await rejects(guard.guardedDeleteUser(a1, 'id-x'), /cannot verify/);
    const a2 = mockAdmin({});
    await rejects(guard.guardedDeleteUser(a2, 'id-missing'), /cannot verify/);
    await rejects(guard.guardedDeleteUser(a2, ''), /user id required/);
    assert(a1.calls.deleteUser.length + a2.calls.deleteUser.length === 0, 'deleteUser called on an unverified user');
  });

  await test('G-06 cleanup-student.cjs: early refusal, re-check, guarded deletion', async () => {
    const src = fs.readFileSync(path.join(ROOT, 'scripts/e2e/cleanup-student.cjs'), 'utf8');
    const refuse = src.indexOf('if (!KEEP_USER && isPermanentIdentity(EMAIL))');
    const connect = src.indexOf('await c.connect()');
    const find = src.indexOf('await findUser()');
    assert(refuse > 0, 'early refusal for permanent identities missing');
    assert(refuse < find && refuse < connect, 'refusal must run before findUser / DB connect');
    assert(/if \(!KEEP_USER\) assertDeletable\(u\.email\)/.test(src), 'found user is not re-checked');
    assert(/guardedDeleteUser\(admin, uid\)/.test(src), 'deletion does not go through guardedDeleteUser');
    assert(!/admin\.auth\.admin\.deleteUser\(/.test(src), 'direct deleteUser call remains');
  });

  // IDENTITY-GUARD-G07 (owner, 2026-12-02; re-pointed, rule kept): a direct auth.admin.deleteUser is allowed in EXACTLY
  // two places — the script guard and THE app-side guarded helper (lib/auth/refused-google-delete.ts), whose body must
  // re-read by id, refuse QA identities, re-check the rule and fail closed BEFORE its one deleteUser call, then audit
  await test('G-07 no direct auth.admin.deleteUser outside the guard + the guarded app helper (scripts, lib, services, app); negative controls', async () => {
    const files = [];
    const walk = (dir) => {
      if (!fs.existsSync(dir)) return;
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (!['node_modules', '.next'].includes(e.name)) walk(p); continue; }
        if (!/\.(c?js|mjs|ts|tsx)$/.test(e.name)) continue;
        const rel = path.relative(ROOT, p).replace(/\\/g, '/');
        if (rel === 'scripts/qa/qa-identity-guard.cjs' || rel === 'scripts/test_qa_identity_guard.cjs') continue;
        files.push([rel, fs.readFileSync(p, 'utf8')]);
      }
    };
    ['scripts', 'lib', 'services', 'app'].forEach((d) => walk(path.join(ROOT, d)));
    assert(files.length >= 300, `files scanned ${files.length} (min 300)`); // GATE-HYGIENE-1
    const why = g07(files);
    assert(why.length === 0, why.join(' | '));
    // negative controls: each broken variant is caught
    const helper = files.find(([f]) => f === APP_DELETE_HELPER)[1];
    const swap = (rel, a, b) => files.map(([f, s]) => [f, f === rel ? (s.includes(a) ? s.replace(a, b) : '__ANCHOR_MISSING__') : s]);
    const cases = [
      ['a direct call elsewhere', files.map(([f, s]) => [f, f === 'lib/auth/google-new-user.ts' ? s + '\nawait admin.auth.admin.deleteUser(id);\n' : s])],
      ['the re-read removed', swap(APP_DELETE_HELPER, 'const reread = await admin.auth.admin.getUserById(userId);', 'const reread = { data: { user: { id: userId } }, error: null };')],
      ['the QA refusal removed', swap(APP_DELETE_HELPER, '    if (isQaIdentity(fresh.email)) return "kept";\n', '')],
      ['the rule skipped', swap(APP_DELETE_HELPER, '    if (!isRemovableRefusedGoogleAccount(fresh, !!profile.data, deps.now)) return "kept";\n', '')],
      ['the failed re-read not failing closed', swap(APP_DELETE_HELPER, 'if (reread.error || !reread.data || !reread.data.user || reread.data.user.id !== userId) return "failed";', 'if (!reread.data) return "failed";')],
      ['the audit row removed', swap(APP_DELETE_HELPER, 'const audit = await admin.from("admin_audit_logs").insert({', 'const audit = await Promise.resolve({')],
      ['a second delete in the helper', swap(APP_DELETE_HELPER, '    const del = await admin.auth.admin.deleteUser(userId);\n', '    const del = await admin.auth.admin.deleteUser(userId);\n    await admin.auth.admin.deleteUser(userId);\n')],
    ];
    const missed = cases.filter(([, v]) => v.some(([, s]) => s === '__ANCHOR_MISSING__') || g07(v).length === 0).map(([n]) => n);
    assert(missed.length === 0, `negative controls not caught: ${missed.join(', ')}`);
    assert(helper.length > 0, 'helper missing');
    return `${files.length} files scanned; only the script guard + ${APP_DELETE_HELPER}; ${cases.length} negative controls caught`;
  });

  // G-09 IDENTITY-GUARD-G07: the app helper, run against a mocked service-role client (no network)
  await test('G-09 app guarded delete: re-read by id, QA identities refused, Google-only + < 2 min + no profile, fails closed, one audit row (no personal data)', async () => {
    const H = loadAppHelper();
    const NOW = Date.parse('2026-12-02T10:00:00Z');
    const mk = (over = {}) => ({ id: 'u-new', email: 'someone@example.test', created_at: new Date(NOW - 30 * 1000).toISOString(), identities: [{ provider: 'google' }], ...over });
    const world = (user, { profile = false, rereadError = false, profileError = false, deleteError = false, auditError = false } = {}) => {
      const spy = { deleted: [], audits: [], rereads: 0 };
      const admin = {
        auth: { admin: {
          getUserById: async (id) => (spy.rereads++, rereadError ? { data: null, error: { code: 'x' } } : { data: { user: user && user.id === id ? user : null }, error: null }),
          deleteUser: async (id) => (spy.deleted.push(id), { error: deleteError ? { code: 'x' } : null }),
        } },
        from: (t) => t === 'user_profiles'
          ? { select: () => ({ eq: () => ({ maybeSingle: async () => (profileError ? { data: null, error: { code: 'x' } } : { data: profile ? { id: 'u-new' } : null, error: null }) }) }) }
          : { insert: async (row) => (spy.audits.push({ table: t, row }), { error: auditError ? { code: '42501' } : null }) },
      };
      return { admin, spy };
    };
    const run = async (user, opts, id = 'u-new', reason = 'signup-closed') => { const w = world(user, opts); const out = await H.deleteRefusedGoogleAccount(id, reason, { admin: w.admin, now: NOW }); return { out, ...w.spy }; };
    // a fresh Google-only account without a profile → removed + exactly one audit row
    const ok = await run(mk());
    assert(ok.out === 'removed' && ok.deleted.length === 1 && ok.rereads === 1, `fresh Google account: ${JSON.stringify(ok)}`);
    assert(ok.audits.length === 1 && ok.audits[0].table === 'admin_audit_logs', 'one audit row');
    const row = ok.audits[0].row;
    assert(row.actor_id === null && row.actor_email === 'system:auth' && row.action_type === 'AUTH_REFUSED_GOOGLE_ACCOUNT_REMOVED' && row.target_entity === 'auth.users' && row.target_id === 'u-new' && JSON.stringify(row.new_value) === '{"reason":"signup-closed"}', `audit row ${JSON.stringify(row)}`);
    assert(!/@|someone|full_name|name/i.test(JSON.stringify({ ...row, actor_email: '' })), 'the audit row carries personal data');
    // every refusal: nothing deleted
    const cases = [
      ['a QA identity', mk({ email: 'qa-student@courage-library.test' }), {}, 'kept'],
      ['a QA identity (case)', mk({ email: 'QA-Flags@Courage-Library.test' }), {}, 'kept'],
      ['an old account', mk({ created_at: new Date(NOW - 10 * 60 * 1000).toISOString() }), {}, 'kept'],
      ['Google + e-mail identities', mk({ identities: [{ provider: 'google' }, { provider: 'email' }] }), {}, 'kept'],
      ['an e-mail-only account', mk({ identities: [{ provider: 'email' }] }), {}, 'kept'],
      ['an account with a profile', mk(), { profile: true }, 'kept'],
      ['a failed re-read', mk(), { rereadError: true }, 'failed'],
      ['the user no longer exists', null, {}, 'failed'],
      ['a failed profile read', mk(), { profileError: true }, 'failed'],
    ];
    for (const [n, user, opts, want] of cases) {
      const r = await run(user, opts);
      assert(r.out === want && r.deleted.length === 0 && r.audits.length === 0, `${n}: ${JSON.stringify({ out: r.out, deleted: r.deleted.length, audits: r.audits.length })}`);
    }
    // the decision uses the RE-READ account, never a caller object (the helper takes only the id)
    assert(H.deleteRefusedGoogleAccount.length >= 2 && !/user\./.test(String(H.deleteRefusedGoogleAccount).split('getUserById')[0]), 'the helper must take an id, not a user object');
    // a bad id / reason → nothing at all
    for (const [id, reason] of [['', 'signup-closed'], ['u-new', 'Signup Closed!'], ['u-new', '']]) {
      const r = await run(mk(), {}, id, reason);
      assert(r.out === 'failed' && r.rereads === 0 && r.deleted.length === 0, `bad input ${id}/${reason}`);
    }
    // a failed delete → "failed", no audit; a failed audit → still "removed", logged with its code only
    const delFail = await run(mk(), { deleteError: true });
    assert(delFail.out === 'failed' && delFail.audits.length === 0, 'a failed delete must not be audited');
    const logs = [];
    const origErr = console.error;
    console.error = (...a) => logs.push(JSON.stringify(a));
    let audFail;
    try { audFail = await run(mk(), { auditError: true }); } finally { console.error = origErr; }
    assert(audFail.out === 'removed' && logs.length === 1 && /audit write failed/.test(logs[0]) && /42501/.test(logs[0]) && !/u-new|someone|@/.test(logs[0]), `audit failure log ${logs[0]}`);
    return `removed 1 (1 audit row, no personal data) · ${cases.length} refusals delete nothing · bad input · delete / audit failures`;
  });

  await test('G-08 findUserByEmail uses its argument (pagination, case-insensitive, fail-closed) and findUser forwards it', async () => {
    const { findUserByEmail } = require('./e2e/find-user.cjs');
    // 450 users over 3 pages; the target sits on page 3, the E2E default e-mail on page 1.
    const users = Array.from({ length: 450 }, (_, i) => ({ id: `u${i}`, email: `user${i}@example.test` }));
    users[3].email = 'qa-student-e2e@example.test';
    users[420].email = 'qa-student@courage-library.test';
    const pages = [];
    const admin = { auth: { admin: { listUsers: async ({ page, perPage }) => (pages.push(page), { data: { users: users.slice((page - 1) * perPage, page * perPage) }, error: null }) } } };
    const hit = await findUserByEmail(admin, 'QA-Student@Courage-Library.test ');
    assert(hit && hit.id === 'u420', `expected u420, got ${hit && hit.id}`);
    assert((await findUserByEmail(admin, 'qa-student-e2e@example.test')).id === 'u3', 'different argument must find a different user');
    assert((await findUserByEmail(admin, 'nobody@example.test')) === null, 'absent user → null after the last page');
    await rejects(findUserByEmail(admin, ''), /e-mail required/);
    const failing = { auth: { admin: { listUsers: async () => ({ data: null, error: new Error('network down') }) } } };
    await rejects(findUserByEmail(failing, 'qa-student@courage-library.test'), /network down/); // never a false "not found"
    const env = fs.readFileSync(path.join(ROOT, 'scripts/e2e/_e2e-env.cjs'), 'utf8');
    assert(/async function findUser\(email = EMAIL\) \{\s*return findUserByEmail\(admin, email\);/.test(env), '_e2e-env findUser must forward its argument');
    assert(!/x\.email === EMAIL/.test(env), 'old argument-ignoring lookup still present');
    return `pages read ${Math.max(...pages)}`;
  });

  console.log(`\nQA identity guard: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
