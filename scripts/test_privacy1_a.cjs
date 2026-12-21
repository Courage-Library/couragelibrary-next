#!/usr/bin/env node
/**
 * PRIVACY-1 Phase A (owner decisions 21 Dec 2026; mockup #127; migration 181) — offline gate PRIVACY-1-A.
 * No network, no database. The database half is gate PRIVACY-181-LIVE (scripts/live/test_privacy1_181.cjs).
 *
 *   PA-01 pure helpers: the restore gate (GET only, signed-in only, server-written app_metadata flag exactly true,
 *         exempt paths), the date from ?until= (bounded), days left, blockers
 *   PA-02 middleware: the restore gate runs BEFORE the 18+ gate and a pending account skips the 18+ gate (no loop);
 *         the redirect is noindex; no flag check (a pending account is never stuck)
 *   PA-03 confirm actions: the password is checked against the SESSION's e-mail (never one from the form); Google: own
 *         identity checked BEFORE the nonce is spent and the token exchanged; the same user id after; the request only
 *         after the re-check; then a local sign-out; nothing sensitive logged
 *   PA-04 database calls: exactly the 4 functions of 181, no user id ever sent, the tick sent as true only after the
 *         re-check; restore = an explicit form action (never on sign-in)
 *   PA-05 flag + entry: ACCOUNT_DELETION_ENABLED default "false" in wrangler.jsonc; Settings keeps the e-mail request
 *         while it is off, the red text link when on; the screens 404 while it is off (restore excepted)
 *   PA-06 erase job: POST only, constant-time bearer, ≤ 25 per run, counts only, "not installed" before 181; the
 *         workflow sends the secret only to the production URL and runs only behind ACCOUNT_ERASE_ENABLED
 *   PA-07 migration ↔ code: the tombstone id, the flag name and the 7 days match; rollback chain line; the SECDEF
 *         allow-list lists the 4 functions with pending_migration 181; the gate PRIVACY-181-LIVE exists
 *   PA-08 the screens carry the approved copy (mockup #127) and "Ask the owner" for team / blocked accounts
 *   PA-09 negative controls: each check above fires on a broken copy
 *
 * Run: node scripts/test_privacy1_a.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n').replace(/^\uFEFF/, '');
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`])\/\/[^\n]*/g, '$1');

let passed = 0;
let failed = 0;
const lines = [];
async function test(name, fn) {
  try {
    const note = await fn();
    passed++;
    lines.push(`  PASS  ${name}${note ? ` — ${note}` : ''}`);
  } catch (e) {
    failed++;
    lines.push(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 600)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
  module._compile(out.outputText, filename);
};
const L = require(path.join(ROOT, 'lib/privacy/account-deletion.ts'));

const F = {
  lib: 'lib/privacy/account-deletion.ts',
  mw: 'lib/supabase/middleware.ts',
  rootMw: 'middleware.ts',
  confirm: 'app/(site)/settings/account/delete/confirm/actions.ts',
  confirmPage: 'app/(site)/settings/account/delete/confirm/page.tsx',
  startPage: 'app/(site)/settings/account/delete/page.tsx',
  pendingPage: 'app/(site)/account/deleted/page.tsx',
  restorePage: 'app/(site)/account/restore/page.tsx',
  restoreActions: 'app/(site)/account/restore/actions.ts',
  service: 'services/account-deletion.service.ts',
  profile: 'app/(site)/settings/profile/page.tsx',
  form: 'components/privacy/delete-confirm-form.tsx',
  ui: 'components/privacy/deletion-ui.tsx',
  route: 'app/api/cron/account-erase/route.ts',
  wf: '.github/workflows/account-erase.yml',
  wrangler: 'wrangler.jsonc',
  sql: 'supabase/migrations/20261221000181_account_deletion.sql',
  rollback: 'docs/database/rollback/181_rollback.sql',
  allow: 'scripts/secdef/allowlist.json',
  live: 'scripts/live/test_privacy1_181.cjs',
};

/* ------------------------------------------------------------------ checks (pure: source map in → reasons out) */

function checkHelpers(Lx) {
  const why = [];
  const u = (am) => ({ app_metadata: am });
  const gate = (method, pathname, user) => Lx.needsRestoreGate({ method, pathname, user });
  if (!gate('GET', '/dashboard', u({ deletion_pending: true }))) why.push('pending GET /dashboard not gated');
  if (!gate('GET', '/settings/profile', u({ deletion_pending: true }))) why.push('pending GET /settings/profile not gated');
  if (gate('POST', '/dashboard', u({ deletion_pending: true }))) why.push('a POST (server action) is redirected');
  if (gate('GET', '/dashboard', null)) why.push('a signed-out visitor is gated');
  if (gate('GET', '/dashboard', u({}))) why.push('a normal account is gated');
  if (gate('GET', '/dashboard', u({ deletion_pending: 'true' }))) why.push('a non-boolean flag counts');
  if (gate('GET', '/dashboard', { app_metadata: {}, user_metadata: { deletion_pending: true } })) why.push('user_metadata trusted');
  for (const p of ['/account/restore', '/account/deleted', '/auth/login', '/api/x', '/privacy', '/terms', '/']) if (gate('GET', p, u({ deletion_pending: true }))) why.push(`exempt path ${p} gated`);
  const now = new Date('2026-12-21T06:00:00.000Z');
  const ok = Lx.parseEraseAfter('2026-12-28T06:00:00.000Z', now);
  if (!ok || ok.toISOString() !== '2026-12-28T06:00:00.000Z') why.push('a valid ?until= refused');
  for (const bad of ['2027-02-01T00:00:00Z', '2026-12-01T00:00:00Z', 'tomorrow', '2026-12-28', '<script>', 42, null, 'x'.repeat(60)]) if (Lx.parseEraseAfter(bad, now)) why.push(`bad ?until= accepted: ${String(bad).slice(0, 20)}`);
  if (Lx.daysLeft(ok, now) !== 7) why.push(`days left ${Lx.daysLeft(ok, now)} ≠ 7`);
  if (Lx.daysLeft(new Date('2026-12-21T07:00:00Z'), now) !== 1) why.push('1 hour left must show 1 day');
  if (Lx.daysLeft(new Date('2026-12-20T00:00:00Z'), now) !== 0) why.push('past date must show 0');
  if (Lx.formatEraseDate(ok) !== '28 Dec') why.push(`date format ${Lx.formatEraseDate(ok)} ≠ 28 Dec`);
  for (const b of ['TEAM_ACCOUNT', 'STAFF_HISTORY', 'INSTITUTE_OWNER', 'TOMBSTONE']) if (Lx.blockerOf(b) !== b) why.push(`blocker ${b} lost`);
  if (Lx.blockerOf('ALREADY_PENDING') !== null || Lx.blockerOf(undefined) !== null) why.push('non-blocker read as blocker');
  if (Lx.isAccountDeletionEnabled({ ACCOUNT_DELETION_ENABLED: 'TRUE' }) || !Lx.isAccountDeletionEnabled({ ACCOUNT_DELETION_ENABLED: 'true' }) || Lx.isAccountDeletionEnabled({})) why.push('flag must be exactly "true"');
  return why;
}

function checkMiddleware(S) {
  const why = [];
  const m = code(S[F.mw]);
  const restore = m.indexOf('needsRestoreGate(');
  const age = m.indexOf('needsAgeGate(');
  if (restore < 0) why.push('no restore gate in the session middleware');
  if (age < 0) why.push('the 18+ gate is gone');
  if (restore > age) why.push('the restore gate runs after the 18+ gate');
  if (!/!deletionPending &&\s*needsAgeGate\(/.test(m)) why.push('a pending account is not exempt from the 18+ gate (loop)');
  const block = m.slice(restore, age);
  if (!/restoreUrl\.pathname = RESTORE_PATH/.test(block) || !/X-Robots-Tag", PRIVATE_NOINDEX_VALUE/.test(block)) why.push('restore redirect target / noindex');
  if (/isAccountDeletionEnabled/.test(m)) why.push('the restore gate depends on the flag (a pending account could be stuck)');
  const root = code(S[F.rootMw]);
  if (!/request\.method === "GET" && \([^)]*"\/settings\/account\/delete\/confirm"[^)]*\) && isGoogleSignInEnabled\(\)/.test(root)) why.push('nonce not minted (GET-only) for the confirm screen');
  return why;
}

function checkConfirm(S) {
  const why = [];
  const c = code(S[F.confirm]);
  const pw = c.slice(c.indexOf('export async function confirmDeleteWithPasswordAction'), c.indexOf('function tokenSubject'));
  if (!/signInWithPassword\(\{ email: user\.email,/.test(pw)) why.push('password not checked against the session e-mail');
  if (/formData\.get\("email"\)/.test(c)) why.push('an e-mail is read from the form');
  if (!/formData\.get\(UNDERSTOOD_FIELD\) !== "1"/.test(pw)) why.push('password path: the tick is not required');
  if (!/data\?\.user\?\.id !== user\.id/.test(pw)) why.push('password path: user id not compared');
  const gg = c.slice(c.indexOf('export async function confirmDeleteWithGoogleAction'), c.indexOf('function logFailure'));
  const order = ['isWellFormedIdToken(credential)', 'checkCaptchaToken(captchaToken)', 'currentUser(supabase)', 'isOwnGoogleSubject(user, sub)', 'consumeNonce()', 'signInWithIdToken(', 'data.user.id !== user.id', 'finish(supabase)'].map((k) => gg.indexOf(k));
  if (!order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1]))) why.push(`Google order changed: ${order}`);
  if (!/understood !== "1"/.test(gg)) why.push('Google path: the tick is not required');
  const fin = c.slice(c.indexOf('async function finish'), c.indexOf('export async function confirmDeleteWithPasswordAction'));
  const f = ['requestDeletion(supabase)', 'signOut({ scope: "local" })', 'redirect('].map((k) => fin.indexOf(k));
  if (!f.every((x, i) => x > 0 && (i === 0 || x > f[i - 1]))) why.push('finish: request → local sign-out → redirect order');
  if (/console\.(log|error|warn)\([^)]*(password|credential|nonce|email|token)\b/i.test(c.replace(/\{ code: e\.code[^}]*\}/g, ''))) why.push('a secret may be logged');
  if (!/"use server"/.test(S[F.confirm])) why.push('not a server action file');
  return why;
}

function checkService(S) {
  const why = [];
  const s = code(S[F.service]);
  const rpcs = [...s.matchAll(/\.rpc\("([a-z_]+)"(, \{([^}]*)\})?/g)].map((m) => ({ fn: m[1], args: (m[3] || '').trim() }));
  const names = rpcs.map((r) => r.fn).sort().join();
  if (names !== 'fn_account_deletion_status,fn_erase_next_account,fn_request_account_deletion,fn_restore_account') why.push(`rpc set: ${names}`);
  for (const r of rpcs) if (/user|uid|id\b/i.test(r.args)) why.push(`${r.fn} is sent an id (${r.args})`);
  const req = rpcs.find((r) => r.fn === 'fn_request_account_deletion');
  if (!req || req.args !== 'p_understood: true') why.push('the request must send exactly p_understood: true');
  if (!/TYPES-1:C-PRIVACY-181/.test(S[F.service])) why.push('quarantine tag missing');
  const ra = code(S[F.restoreActions]);
  if (!/restoreAccount\(supabase\)/.test(ra) || !/"use server"/.test(S[F.restoreActions])) why.push('restore is not a server action');
  if (!/<form action=\{restoreAccountAction\}>/.test(S[F.restorePage])) why.push('restore is not an explicit form tap');
  for (const f of ['app/(site)/auth/actions.ts', 'app/(site)/auth/google-actions.ts', F.mw]) if (S[f] && /restoreAccount|fn_restore_account/.test(S[f])) why.push(`${f} restores without the tap`);
  return why;
}

function checkFlag(S) {
  const why = [];
  if (!/"ACCOUNT_DELETION_ENABLED": "false"/.test(S[F.wrangler])) why.push('wrangler default is not "false"');
  const p = S[F.profile];
  if (!/isAccountDeletionEnabled\(\) \?/.test(p)) why.push('Settings does not branch on the flag');
  if (!p.includes('"mailto:support@couragelibrary.in?subject=Account%20deletion%20request"')) why.push('the e-mail request (flag off) is gone');
  if (!/href=\{DELETE_START_PATH\}[^>]*text-danger-700/.test(p) || !/>\s*Delete my account\s*</.test(p)) why.push('the red "Delete my account" text link');
  if (!/Download my data/.test(p) || !/Coming soon/.test(p)) why.push('"Download my data · Coming soon"');
  for (const f of [F.startPage, F.confirmPage]) if (!/if \(!isAccountDeletionEnabled\(\)\) notFound\(\);/.test(S[f])) why.push(`${f}: no 404 while off`);
  if (/isAccountDeletionEnabled/.test(S[F.restorePage])) why.push('restore depends on the flag');
  return why;
}

function checkCron(S) {
  const why = [];
  const r = code(S[F.route]);
  if (/export (async )?function GET/.test(r)) why.push('GET handler');
  if (!/timingSafeEqual\(digest\(req\.headers\.get\("authorization"\) \?\? ""\), digest\(`Bearer \$\{secret\}`\)\)/.test(r) || !/secret\.length < 16/.test(r)) why.push('bearer check');
  if (r.indexOf('authorized(req)') > r.indexOf('createAdminServerSupabaseClient()', r.indexOf('export async function POST'))) why.push('a client is made before the auth check');
  if (!/const MAX_PER_RUN = 25;/.test(r) || !/i < MAX_PER_RUN/.test(r)) why.push('per-run bound');
  if (!/skipped: "NOT_INSTALLED"/.test(r)) why.push('no "not installed" answer');
  if (/user_id|email|\.id\b/.test(r.slice(r.indexOf('console.log')))) why.push('the log may carry ids');
  const w = S[F.wf];
  if (!/"\$\{ACCOUNT_ERASE_URL\}" != "https:\/\/couragelibrary\.in\/api\/cron\/account-erase"/.test(w)) why.push('URL not pinned before the secret is sent');
  if (!/vars\.ACCOUNT_ERASE_ENABLED == 'true'/.test(w)) why.push('not behind ACCOUNT_ERASE_ENABLED');
  if (!/^permissions: \{\}$/m.test(w)) why.push('workflow permissions');
  if (/secrets\.(?!CRON_SECRET\b)/.test(w)) why.push('another secret in the workflow');
  return why;
}

function checkMigration(S) {
  const why = [];
  const sql = S[F.sql];
  if (!sql.includes(`'${L.TOMBSTONE_USER_ID}'`)) why.push('tombstone id differs from the migration');
  if (!new RegExp(`'${L.DELETION_PENDING_FLAG}'`).test(sql)) why.push('flag name differs from the migration');
  if (!new RegExp(`interval '${L.UNDO_DAYS} days'`).test(sql)) why.push('the undo window differs from the migration');
  if (!/^-- ROLLBACK-CHAIN: /m.test(S[F.rollback])) why.push('rollback chain line');
  const allow = JSON.parse(S[F.allow]);
  const entries = JSON.stringify(allow);
  for (const fn of ['fn_request_account_deletion', 'fn_restore_account', 'fn_account_deletion_status', 'fn_erase_next_account']) if (!new RegExp(`${fn}[^}]*20261221000181_account_deletion\\.sql`).test(entries)) why.push(`allow-list: ${fn} without pending_migration 181`);
  if (!/PRIVACY-181-LIVE/.test(S[F.live])) why.push('the live gate is missing');
  return why;
}

function checkCopy(S) {
  const why = [];
  const want = [
    [F.startPage, ['Delete your account?', 'days to change your mind', 'Profile, progress, mistakes and notes are deleted', 'Library Pro ends now. Refund only within 7 days of buying', 'Payment records stay, as the law requires, without your name', 'Your community posts stay, shown as &ldquo;Deleted user&rdquo;', "I understand this can&apos;t be undone after", 'Continue to delete', 'Keep my account']],
    [F.confirmPage, ["Confirm it's you", 'Sign in again to delete your account.']],
    [F.form, ['Delete my account', "You&apos;ll be signed out on all devices.", 'label="or"', 'continue_with']],
    [F.pendingPage, ['Your account will be deleted on', "You&apos;ve been signed out on all devices. Sign in before then to restore it.", 'days left to change your mind', 'Back to home']],
    [F.restorePage, ['Your account is set to be deleted', 'Restore it to keep your progress, mistakes and coins.', 'Everything is still here until then.', "it can't be recovered.", 'Restore my account', 'Keep deleting and sign out']],
    [F.ui, ['Ask the owner']],
  ];
  for (const [f, texts] of want) for (const t of texts) if (!S[f].includes(t)) why.push(`${f}: "${t}" missing`);
  for (const f of [F.startPage, F.confirmPage]) if (!/if \(status\.blocked\) return <AskTheOwner \/>;/.test(S[f])) why.push(`${f}: no "Ask the owner" for blocked accounts`);
  return why;
}

/* ------------------------------------------------------------------ run */

const SRC = Object.fromEntries(Object.values(F).map((f) => [f, read(f)]));
for (const f of ['app/(site)/auth/actions.ts', 'app/(site)/auth/google-actions.ts']) SRC[f] = read(f);

const CHECKS = [
  ['PA-01 pure helpers: restore gate, ?until= bound, days left, blockers, flag', () => checkHelpers(L)],
  ['PA-02 middleware: restore gate before the 18+ gate, no loop, noindex, no flag; nonce for the confirm screen (GET only)', () => checkMiddleware(SRC)],
  ['PA-03 confirm: session e-mail only; Google identity checked before the nonce / exchange; same user; request → sign-out', () => checkConfirm(SRC)],
  ['PA-04 database calls: the 4 functions of 181, no ids sent, p_understood true; restore = an explicit tap only', () => checkService(SRC)],
  ['PA-05 flag ACCOUNT_DELETION_ENABLED default off; Settings e-mail request while off, red text link when on; 404 while off', () => checkFlag(SRC)],
  ['PA-06 erase job: POST + constant-time bearer, ≤ 25 per run, counts only; workflow pinned URL, behind its switch', () => checkCron(SRC)],
  ['PA-07 migration ↔ code: tombstone id, flag, 7 days; rollback chain; SECDEF allow-list pending 181; live gate present', () => checkMigration(SRC)],
  ['PA-08 the approved copy (mockup #127) and "Ask the owner"', () => checkCopy(SRC)],
];

const BROKEN = [
  ['restore gate on POST', 'PA-01', () => checkHelpers({ ...L, needsRestoreGate: (i) => !!i.user && i.user.app_metadata?.deletion_pending === true })],
  ['user_metadata trusted', 'PA-01', () => checkHelpers({ ...L, needsRestoreGate: (i) => i.method === 'GET' && !!i.user && !L.isRestoreGateExempt(i.pathname) && (i.user.app_metadata?.deletion_pending === true || i.user.user_metadata?.deletion_pending === true) })],
  ['unbounded ?until=', 'PA-01', () => checkHelpers({ ...L, parseEraseAfter: (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v) : null) })],
  ['restore gate after the 18+ gate', 'PA-02', () => checkMiddleware({ ...SRC, [F.mw]: SRC[F.mw].replace('!deletionPending &&\n    needsAgeGate(', 'needsAgeGate(').replace(/const deletionPending[\s\S]*?return redirectResponse;\n  }\n/, '') + '\nneedsRestoreGate(' })],
  ['pending account not exempt from the 18+ gate', 'PA-02', () => checkMiddleware({ ...SRC, [F.mw]: SRC[F.mw].replace('!deletionPending &&\n', '') })],
  ['restore gate behind the flag', 'PA-02', () => checkMiddleware({ ...SRC, [F.mw]: SRC[F.mw].replace('if (session.state === "user" && needsRestoreGate(', 'if (isAccountDeletionEnabled() && session.state === "user" && needsRestoreGate(') })],
  ['e-mail from the form', 'PA-03', () => checkConfirm({ ...SRC, [F.confirm]: SRC[F.confirm].replace('{ email: user.email,', '{ email: String(formData.get("email")),') })],
  ['nonce spent before the identity check', 'PA-03', () => checkConfirm({ ...SRC, [F.confirm]: SRC[F.confirm].replace('  const nonce = await consumeNonce();\n', '').replace('  const sub = tokenSubject(credential);', '  const nonce = await consumeNonce();\n  const sub = tokenSubject(credential);') })],
  ['no user id compare (Google)', 'PA-03', () => checkConfirm({ ...SRC, [F.confirm]: SRC[F.confirm].replace('if (data.user.id !== user.id) {', 'if (false) {') })],
  ['request before the sign-out order broken', 'PA-03', () => checkConfirm({ ...SRC, [F.confirm]: SRC[F.confirm].replace('    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);\n    redirect(`${PENDING_PATH}', '    redirect(`${PENDING_PATH}') })],
  ['user id sent to the database', 'PA-04', () => checkService({ ...SRC, [F.service]: SRC[F.service].replace('{ p_understood: true }', '{ p_understood: true, p_user_id: "x" }') })],
  ['restore on sign-in', 'PA-04', () => checkService({ ...SRC, 'app/(site)/auth/actions.ts': SRC['app/(site)/auth/actions.ts'] + '\nawait restoreAccount(supabase);' })],
  ['flag default on', 'PA-05', () => checkFlag({ ...SRC, [F.wrangler]: SRC[F.wrangler].replace('"ACCOUNT_DELETION_ENABLED": "false"', '"ACCOUNT_DELETION_ENABLED": "true"') })],
  ['screen open while off', 'PA-05', () => checkFlag({ ...SRC, [F.startPage]: SRC[F.startPage].replace('if (!isAccountDeletionEnabled()) notFound();', '') })],
  ['cron GET handler', 'PA-06', () => checkCron({ ...SRC, [F.route]: SRC[F.route] + '\nexport async function GET() {}' })],
  ['workflow URL not pinned', 'PA-06', () => checkCron({ ...SRC, [F.wf]: SRC[F.wf].replace('!= "https://couragelibrary.in/api/cron/account-erase"', '= ""') })],
  ['tombstone id drift', 'PA-07', () => checkMigration({ ...SRC, [F.sql]: SRC[F.sql].split(L.TOMBSTONE_USER_ID).join('dead0000-0000-4000-8000-000000000002') })],
  ['allow-list without pending marker', 'PA-07', () => checkMigration({ ...SRC, [F.allow]: SRC[F.allow].split('20261221000181_account_deletion.sql').join('x.sql') })],
  ['copy changed', 'PA-08', () => checkCopy({ ...SRC, [F.restorePage]: SRC[F.restorePage].replace('Restore my account', 'Undo') })],
  ['blocked account gets the flow', 'PA-08', () => checkCopy({ ...SRC, [F.confirmPage]: SRC[F.confirmPage].replace('if (status.blocked) return <AskTheOwner />;', '') })],
];

(async () => {
  for (const [name, fn] of CHECKS) {
    await test(name, () => {
      const why = fn();
      assert(why.length === 0, why.join('\n        '));
      return '';
    });
  }
  await test(`PA-09 negative controls: each broken copy is caught (${BROKEN.length})`, () => {
    const missed = BROKEN.filter(([, , fn]) => fn().length === 0).map(([n, id]) => `${id} ${n}`);
    assert(missed.length === 0, `not caught: ${missed.join(' | ')}`);
    return `${BROKEN.length}/${BROKEN.length} caught`;
  });
  console.log('PRIVACY-1-A (offline)');
  console.log(lines.join('\n'));
  console.log(`\nPRIVACY-1-A: ${passed}/${passed + failed} passed`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  console.log('SUITE ERROR', String(e && e.stack ? e.stack : e).slice(0, 1500));
  process.exit(1);
});
