/**
 * NO-SHARED-SIGNOUT (MFA-LIST-400-FIX 5 + 6, owner 2026-12-24) — offline gate.
 * Parallel CI jobs share the permanent QA identities, so a sign-out that is not local, or the app's own Sign out (a global
 * sign-out), ends that identity's sessions in every running job. In scripts/live, scripts/e2e and scripts/ci:
 *   N-1 every .signOut(...) is exactly signOut({ scope: 'local' }) — no signOut(), no scope 'global' / 'others'
 *   N-1b SIGNED-IN-DEVICES (owner approval by name, 26 Dec 2026): signOut({ scope: 'others' }) only inside the try of a
 *        throwaway student (const X = await createThrowawayStudent(); try { … } finally { await removeThrowaway(X); }), on
 *        a client given a session with .auth.setSession( in that same block — never a QA identity
 *   N-9  SIGNED-IN-DEVICES (owner approval by name, 26 Dec 2026): fn_sign_out_session only (a) as .rpc('fn_sign_out_session'
 *        inside a throwaway student's try (as N-1b), or (b) as SQL in a file whose SQL runs in withLiveTransaction (always
 *        rolled back) and that has no COMMIT
 *   N-2 no auth.admin.signOut (ends a user's sessions everywhere)
 *   N-3 an app Sign-out click ([data-sign-out], a "Sign out" text / role locator) only in a browser context made with
 *       browser.newContext and signed in with throwawayCookies — never the QA login (qaBrowserLogin / qaCookies / newCtx)
 *   N-4 every createThrowawayStudent() is removed in a finally (removeThrowaway), also when a step fails
 * The throwaway helper (scripts/live/_throwaway-student.cjs), mocked Supabase, no network:
 *   N-5 e-mail nav-signout-<12 hex>@example.test only; a permanent QA identity or any other address is refused before
 *       any call
 *   N-6 create: leftovers swept FIRST (only throwaway addresses older than 1 h, through guardedDeleteUser), then
 *       createUser with e-mail confirmed, adult_confirmed, no password, no role; magic-link sign-in; a failure after the
 *       create removes the half-made account; removal goes through the permanent-identity guard
 *   N-7 nothing printed: no e-mail, id, link or token on the console or in an error
 *   N-8 negative controls: each broken copy (of the scripts or the helper) is caught
 */
require('./db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const DIRS = ['scripts/live', 'scripts/e2e', 'scripts/ci'];
const HELPER = 'scripts/live/_throwaway-student.cjs';
const S9 = 'scripts/live/test_nav1_student.cjs';
const D8 = 'scripts/live/test_signed_in_devices_189.cjs'; // SIGNED-IN-DEVICES (N-1b, N-9)

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const info = await fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 600)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m);
};
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
function files() {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'node_modules' ? [] : walk(path.join(d, e.name))) : /\.(c|m)?js$/.test(e.name) ? [path.join(d, e.name)] : []));
  return DIRS.flatMap((d) => walk(path.join(ROOT, d))).map((f) => path.relative(ROOT, f).replace(/\\/g, '/'));
}

// ---------- N-1 … N-4: static rules on one file ----------
/** [start, end) of every throwaway try body: const X = await createThrowawayStudent(); try { … } finally { await removeThrowaway(X); */
function throwawayBlocks(src) {
  const rx = /const (\w+) = await createThrowawayStudent\(\);\s*try \{([\s\S]*?)\} finally \{\s*await removeThrowaway\(\1\);/g;
  return [...src.matchAll(rx)].map((m) => { const start = m.index + m[0].indexOf(m[2], m[0].indexOf("try {")); return [start, start + m[2].length]; });
}
const inBlock = (blocks, i) => blocks.find(([a, b]) => i >= a && i < b) || null;
const CLICK_RX = /\.click\(\s*['"`][^'"`]*data-sign-out[^'"`]*['"`]|getByRole\([^)]*\/sign out\/i|getByRole\([^)]*['"`]Sign out['"`]|getByText\([^)]*(?:\/sign out\/i|['"`]Sign out['"`])|['"`]text=Sign out['"`]/g;
function problems(rel, raw) {
  const src = strip(raw);
  const p = [];
  const blocks = throwawayBlocks(src);
  for (const m of src.matchAll(/\.signOut\(([^)]*)\)/g)) {
    const arg = m[1].trim();
    if (arg === "{ scope: 'local' }") continue;
    if (arg === "{ scope: 'others' }") {
      // N-1b: inside a throwaway try, on a client whose session was set in that same block
      const recv = (src.slice(0, m.index).match(/(\w+)\.auth$/) || [])[1];
      const b = inBlock(blocks, m.index);
      if (b && recv && src.slice(b[0], m.index).includes(`${recv}.auth.setSession(`) && !/qaBrowserLogin\(|qaCookies\(|qaSession\(|newCtx\(/.test(src.slice(b[0], b[1]))) continue;
      p.push(`${rel}: signOut({ scope: 'others' }) outside a throwaway student's try / not on a client set in it (N-1b)`);
      continue;
    }
    p.push(`${rel}: signOut(${arg}) (N-1: only { scope: 'local' })`);
  }
  // N-9: fn_sign_out_session only on a throwaway client or in rolled-back SQL
  for (const m of src.matchAll(/fn_sign_out_session\b/g)) {
    const before = src.slice(Math.max(0, m.index - 12), m.index);
    const after = src.slice(m.index + m[0].length, m.index + m[0].length + 2);
    if (/\.rpc\(\s*['"`]$/.test(before)) {
      if (!inBlock(blocks, m.index)) p.push(`${rel}: rpc fn_sign_out_session outside a throwaway student's try (N-9)`);
    } else if (/^\s*\(/.test(after)) {
      if (!/withLiveTransaction\(/.test(src) || /\bCOMMIT\b/i.test(src)) p.push(`${rel}: SQL fn_sign_out_session( not in a rolled-back transaction (N-9)`);
    }
  }
  if (/auth\s*\.\s*admin\s*\.\s*signOut\b/.test(src)) p.push(`${rel}: auth.admin.signOut (N-2)`);
  for (const m of src.matchAll(CLICK_RX)) {
    const before = src.slice(0, m.index);
    const at = Math.max(before.lastIndexOf('newContext('), before.lastIndexOf('newCtx('));
    const region = at < 0 ? before : before.slice(at);
    const fresh = at >= 0 && before.startsWith('newContext(', at) && /browser\.$/.test(before.slice(0, at));
    if (!fresh || !/throwawayCookies\(/.test(region) || /qaBrowserLogin\(|qaCookies\(|newCtx\(/.test(region)) p.push(`${rel}: an app Sign-out click not in a throwaway-student context (N-3)`);
  }
  const made = [...src.matchAll(/createThrowawayStudent\(/g)].length;
  const safe = [...src.matchAll(/const (\w+) = await createThrowawayStudent\(\);\s*try \{[\s\S]*?\} finally \{\s*await removeThrowaway\(\1\);/g)].length;
  if (rel !== HELPER && made !== safe) p.push(`${rel}: ${made - safe} throwaway student(s) not removed in a finally (N-4)`);
  return p;
}

// ---------- N-5 … N-7: the helper against a mocked Supabase ----------
const QA_EMAILS = ['qa-student@courage-library.test', 'qa-admin@courage-library.test', 'qa-staff@courage-library.test'];
function loadHelper(src) {
  const f = path.join(ROOT, HELPER);
  const m = new Module(f, null);
  m.filename = f;
  m.paths = Module._nodeModulePaths(path.dirname(f));
  m._compile(src, f);
  return m.exports;
}
function mock({ users = [], failVerify = false } = {}) {
  const log = [];
  const deleted = [];
  const guard = {
    guardedDeleteUser: async (admin, id) => {
      const u = users.find((x) => x.id === id) || made.find((x) => x.id === id);
      if (!u || QA_EMAILS.includes(u.email)) throw new Error('QA_IDENTITY_GUARD');
      log.push(['delete', id]);
      deleted.push(id);
      return { data: {}, error: null };
    },
  };
  const made = [];
  const supabase = {
    createClient: () => ({
      auth: {
        admin: {
          listUsers: async (a) => (log.push(['list', a.page]), { data: { users: a.page === 1 ? users : [] }, error: null }),
          createUser: async (a) => { log.push(['create', a]); const u = { id: `id-${made.length + 1}`, email: a.email }; made.push(u); return { data: { user: u }, error: null }; },
          generateLink: async (a) => (log.push(['link', a.type]), { data: { properties: { hashed_token: 'HASH-n7q' } }, error: null }),
        },
        verifyOtp: async (a) => (log.push(['verify', a.type]), failVerify ? { data: {}, error: { status: 403, message: 'expired' } } : { data: { session: { access_token: 'ACCESS-n7q', refresh_token: 'REFRESH-n7q', expires_at: 1 }, user: { email: made[made.length - 1].email } }, error: null }),
      },
    }),
  };
  const qaSession = { projectConfig: () => ({ url: 'https://x.invalid', anon: 'anon', service: 'svc' }), qaCookies: async (email, base, d) => (log.push(['cookies', !!d.session]), [{ name: 'sb-x-auth-token', value: 'v' }]) };
  const now = Date.parse('2026-12-24T12:00:00Z');
  return { log, deleted, made, deps: { supabase, guard, qaSession, now: () => now, rand: () => 'a1b2c3d4e5f6' } };
}
async function helperProblems(H) {
  const p = [];
  // N-5
  if (!H.THROWAWAY_RX.test(H.throwawayEmail())) p.push('a generated address does not match the throwaway pattern');
  for (const e of [...QA_EMAILS, 'student@example.com', 'nav-signout-a1b2c3d4e5f6@courage-library.test', 'nav-signout-xyz@example.test']) if (H.THROWAWAY_RX.test(e)) p.push(`pattern accepts ${e}`);
  for (const email of [QA_EMAILS[0], 'student@example.com']) {
    const m = mock({ users: [{ id: 'q1', email }] });
    let refused = false;
    try { await H.removeThrowaway({ id: 'q1', email }, m.deps); } catch (e) { refused = /NOT_A_THROWAWAY/.test(e.code || ''); }
    if (!refused || m.log.length) p.push(`removeThrowaway of a non-throwaway (${email.split('@')[0]}) not refused before any call`);
  }
  // N-6 create
  const OLD = { id: 'old1', email: 'nav-signout-000000000001@example.test', created_at: '2026-12-24T09:00:00Z' };
  const YOUNG = { id: 'yng1', email: 'nav-signout-000000000002@example.test', created_at: '2026-12-24T11:50:00Z' };
  const OTHER = { id: 'oth1', email: 'someone@example.test', created_at: '2026-12-01T00:00:00Z' };
  const QA = { id: 'qa1', email: QA_EMAILS[0], created_at: '2026-01-01T00:00:00Z' };
  const m = mock({ users: [OLD, YOUNG, OTHER, QA] });
  const t = await H.createThrowawayStudent(m.deps);
  const kinds = m.log.map((x) => x[0]);
  if (kinds.indexOf('list') !== 0 || kinds.indexOf('create') < kinds.lastIndexOf('delete')) p.push(`order ${kinds.join('>')} (want the sweep before the create)`);
  if (JSON.stringify(m.deleted) !== JSON.stringify(['old1'])) p.push(`sweep deleted ${JSON.stringify(m.deleted)} (want only the old throwaway)`);
  const c = (m.log.find((x) => x[0] === 'create') || [])[1] || {};
  if (!H.THROWAWAY_RX.test(c.email) || c.email_confirm !== true || 'password' in c || !c.app_metadata || c.app_metadata.adult_confirmed !== true || c.app_metadata.role !== undefined) p.push(`createUser args ${JSON.stringify({ ...c, email: c.email && c.email.replace(/^[^@]+/, '…') })}`);
  if (!t.session || t.session.access_token !== 'ACCESS-n7q' || !kinds.includes('link') || !kinds.includes('verify')) p.push('no magic-link session');
  const ck = await H.throwawayCookies(t, 'http://localhost:3100', m.deps);
  if (!ck.length || !(m.log.find((x) => x[0] === 'cookies') || [])[1]) p.push('cookies not written from the throwaway session');
  await H.removeThrowaway(t, m.deps);
  if (m.deleted[m.deleted.length - 1] !== t.id) p.push('removeThrowaway did not delete the throwaway through the guard');
  // a failure after the create removes the half-made account
  const f = mock({ failVerify: true });
  let threw = false;
  try { await H.createThrowawayStudent(f.deps); } catch { threw = true; }
  if (!threw || f.deleted.length !== 1 || f.deleted[0] !== f.made[0].id) p.push(`a failed sign-in left the account behind (deleted ${JSON.stringify(f.deleted)})`);
  // N-7 nothing printed, nothing secret in errors
  const out = [];
  const orig = { log: console.log, error: console.error, warn: console.warn };
  console.log = console.error = console.warn = (...a) => out.push(a.join(' '));
  let errText = '';
  try {
    const q = mock();
    const tt = await H.createThrowawayStudent(q.deps);
    await H.throwawayCookies(tt, 'http://localhost:3100', q.deps);
    await H.removeThrowaway(tt, q.deps);
    try { await H.createThrowawayStudent(mock({ failVerify: true }).deps); } catch (e) { errText = String(e && e.message); }
  } finally {
    Object.assign(console, orig);
  }
  const leak = [...out, errText].find((l) => /nav-signout|id-\d|HASH-n7q|ACCESS-n7q|REFRESH-n7q|@/.test(l));
  if (leak) p.push(`something printed or in an error: ${leak.slice(0, 80)}`);
  return p;
}

(async () => {
  console.log('NO-SHARED-SIGNOUT (MFA-LIST-400-FIX 5 + 6)');
  const all = files();

  await test('N-1 … N-4 scripts/live, scripts/e2e, scripts/ci: only local sign-outs; no admin sign-out; the app Sign out only as a throwaway student, removed in a finally', () => {
    assert(all.length >= 100, `files scanned: ${all.length} (min 100)`);
    const bad = all.flatMap((f) => problems(f, read(f)));
    assert(bad.length === 0, bad.join('; '));
    const s9 = strip(read(S9));
    assert((s9.match(CLICK_RX) || []).length === 1, 'S-9: exactly one app Sign-out click expected');
    return `${all.length} files; ${all.filter((f) => /\.signOut\(/.test(strip(read(f)))).length} with sign-outs: local, or scope others as N-1b; S-9 as a throwaway student`;
  });

  await test('N-5 … N-7 throwaway helper: throwaway addresses only; sweep (old throwaways only) before the create; confirmed, 18+, no password, no role; removed through the guard, also after a failure; nothing printed', async () => {
    const bad = await helperProblems(require(path.join(ROOT, HELPER)));
    assert(bad.length === 0, bad.join(' · '));
    return 'pattern, sweep, create args, magic link, cookies, cleanup on failure, guard, no output';
  });

  await test('N-8 negative controls: each broken copy is caught', async () => {
    const s9 = read(S9);
    const sOk = (name, from, to, rel = S9, src = s9) => { assert(src.split(from).length === 2, `control anchor: ${name}`); return [name, rel, src.replace(from, to)]; };
    const scriptControls = [
      sOk('S-9 back on the shared QA login', "const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });\n      await ctx.addCookies(await throwawayCookies(t, BASE));", "const ctx = await newCtx({ viewport: { width: 1280, height: 860 } });"),
      sOk('S-9 throwaway context also signed in as qa-student', "      await ctx.addCookies(await throwawayCookies(t, BASE));\n", "      await ctx.addCookies(await throwawayCookies(t, BASE));\n      await qaBrowserLogin(ctx, QA, BASE);\n"),
      sOk('S-9 throwaway not removed in a finally', "    } finally {\n      await removeThrowaway(t);\n    }", "    } catch (e) { throw e; }\n    await removeThrowaway(t);"),
      sOk('a second throwaway never removed', "    const t = await createThrowawayStudent();\n", "    const t = await createThrowawayStudent();\n    const t2 = await createThrowawayStudent();\n"),
      ['a plain signOut()', 'scripts/live/x.cjs', 'async function f(u) { await u.auth.signOut(); }'],
      ['a global sign-out', 'scripts/e2e/x.cjs', "async function f(u) { await u.auth.signOut({ scope: 'global' }); }"],
      ["scope 'others'", 'scripts/ci/x.cjs', "async function f(u) { await u.auth.signOut({ scope: 'others' }); }"],
      ['auth.admin.signOut', 'scripts/live/x.cjs', 'async function f(a, jwt) { await a.auth.admin.signOut(jwt); }'],
      ['a Sign-out click by role on the QA login', 'scripts/e2e/x.cjs', "async function f(browser) { const ctx = await browser.newContext(); await qaBrowserLogin(ctx, QA, BASE); const p = await ctx.newPage(); await p.getByRole('button', { name: /sign out/i }).click(); }"],
      ['a Sign-out click by text', 'scripts/live/x.cjs', "async function f(page) { await page.getByText('Sign out').click(); }"],
    ];
    const d8 = read(D8);
    scriptControls.push(
      sOk("N-1b scope 'others' after the throwaway's finally", "    await removeThrowaway(t);\n  }\n}", "    await removeThrowaway(t);\n  }\n  await cA.auth.signOut({ scope: 'others' });\n}", D8, d8),
      sOk("N-1b scope 'others' on a client never set in the block", "    const so = set.error ? set : await cA.auth.signOut({ scope: 'others' });", "    const so = set.error ? set : await anon.auth.signOut({ scope: 'others' });", D8, d8),
      sOk("N-1b scope 'others' inside a block that also signs in a QA identity", "    const A = t.session;\n", "    const A = t.session;\n    const qa = await qaSession('student');\n", D8, d8),
      sOk("N-1b throwaway not removed in a finally", "  } finally {\n    await removeThrowaway(t);\n  }\n}", "  } catch (e) { throw e; }\n  await removeThrowaway(t);\n}", D8, d8),
      sOk("N-9 rpc fn_sign_out_session outside a throwaway try", "    await removeThrowaway(t);\n  }\n}", "    await removeThrowaway(t);\n  }\n  await admin.rpc('fn_sign_out_session', { p_session_id: sidOf(A) });\n}", D8, d8),
      sOk("N-9 the SQL part committed", "    await fn();\n", "    await fn();\n    await c.query('COMMIT');\n", D8, d8),
      sOk("N-9 the SQL part without the rolled-back transaction", "  const block = (fn) => withLiveTransaction(c, async () => {", "  const block = (fn) => (async () => {", D8, d8),
      ['N-9 an rpc fn_sign_out_session on a QA client', 'scripts/live/x.cjs', "async function f(qa, id) { await qa.rpc('fn_sign_out_session', { p_session_id: id }); }"],
      ['N-9 a raw SQL fn_sign_out_session with no transaction', 'scripts/ci/x.cjs', "async function f(c, id) { await c.query('select public.fn_sign_out_session($1)', [id]); }"],
    );
    const missed = scriptControls.filter(([, rel, src]) => problems(rel, src).length === 0).map(([n]) => n);
    const h = read(HELPER);
    const hOk = (name, from, to) => { assert(h.split(from).length === 2, `control anchor: ${name}`); return [name, h.replace(from, to)]; };
    const helperControls = [
      hOk('pattern accepts the QA domain', "const THROWAWAY_RX = /^nav-signout-[0-9a-f]{12}@example\\.test$/;", "const THROWAWAY_RX = /^nav-signout-[0-9a-f]{12}@[a-z.-]+\\.test$/;"),
      hOk('pattern accepts any address', "const THROWAWAY_RX = /^nav-signout-[0-9a-f]{12}@example\\.test$/;", 'const THROWAWAY_RX = /@/;'),
      hOk('no sweep before the create', '  await sweepLeftovers(deps, admin);\n', ''),
      hOk('sweep ignores the age', '      if (THROWAWAY_RX.test(String(u.email || \'\').toLowerCase()) && old) {', "      if (THROWAWAY_RX.test(String(u.email || '').toLowerCase())) {"),
      hOk('sweep ignores the pattern', '      if (THROWAWAY_RX.test(String(u.email || \'\').toLowerCase()) && old) {', '      if (old) {'),
      hOk('a password set', "email_confirm: true, app_metadata", "email_confirm: true, password: 'Aa1!xxxxxxxx', app_metadata"),
      hOk('no 18+ flag', 'app_metadata: { adult_confirmed: true }', 'app_metadata: {}'),
      hOk('a role given', 'app_metadata: { adult_confirmed: true }', "app_metadata: { adult_confirmed: true, role: 'staff' }"),
      hOk('no cleanup after a failed sign-in', '    await removeThrowaway(t, deps).catch(() => {}); // never leave a half-made account behind\n', ''),
      hOk('remove skips the pattern check', "  if (!t || !t.id || !THROWAWAY_RX.test(String(t.email || ''))) throw new ThrowawayError('NOT_A_THROWAWAY');\n  const guard", "  if (!t || !t.id) throw new ThrowawayError('NOT_A_THROWAWAY');\n  const guard"),
      hOk('the e-mail printed', '  const email = throwawayEmail(deps.rand);\n', "  const email = throwawayEmail(deps.rand);\n  console.log('throwaway', email);\n"),
      hOk('the e-mail in an error', "throw new ThrowawayError('VERIFY_FAILED', res.error && res.error.status);", "throw new Error('verify failed for ' + email);"),
    ];
    for (const [name, src] of helperControls) {
      let caught = false;
      const keep = { log: console.log, error: console.error, warn: console.warn };
      console.log = console.error = console.warn = () => {}; // a broken copy may print; never echo it
      try { caught = (await helperProblems(loadHelper(src))).length > 0; } catch { caught = true; } finally { Object.assign(console, keep); }
      if (!caught) missed.push(name);
    }
    assert(missed.length === 0, `controls not caught: ${missed.join(', ')}`);
    return `${scriptControls.length + helperControls.length}/${scriptControls.length + helperControls.length} controls caught`;
  });

  console.log(`\nNO-SHARED-SIGNOUT: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
