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
 *         after the re-check; then a local sign-out; nothing sensitive logged; Turnstile on the password path only, none on
 *         the Google path (AUTH-HARDEN-1 decision 2; owner OK for this re-pin 23 Dec 2026)
 *   PA-04 database calls: exactly the 4 functions of 181, no user id ever sent, the tick sent as true only after the
 *         re-check; restore = an explicit form action (never on sign-in)
 *   PA-05 flag + entry: ACCOUNT_DELETION_ENABLED default "false" in wrangler.jsonc; Settings keeps the e-mail request
 *         while it is off, the red text link when on; the screens 404 while it is off (restore excepted)
 *   PA-06 erase job: POST only, constant-time bearer, ≤ 25 per run, counts only, "not installed" before 181; the
 *         workflow sends the secret only to the production URL and runs only behind ACCOUNT_ERASE_ENABLED
 *   PA-07 migration ↔ code: the tombstone id, the flag name and the 7 days match; rollback chain line; the SECDEF
 *         allow-list lists the 4 functions WITHOUT pending_migration (181 applied 23 Dec 2026) and the rule line says so;
 *         the gate PRIVACY-181-LIVE exists; the service calls them on the TYPED client (TYPES-1 quarantine removed)
 *   PA-08 the screens carry the approved copy (mockup #127) and "Ask the owner" for team / blocked accounts
 *   PA-09 negative controls: each check above fires on a broken copy
 *   PA-10 (owner 21 Dec 2026) the erase route itself, loaded with stubbed database modules: without the right secret
 *         (none / wrong / other case / one extra character / a secret under 16 characters / no secret set) → 401 and NOTHING
 *         is called; GET does not exist; the right secret reaches the job (positive control); broken routes are caught
 *   PA-11 (owner 21 Dec 2026) the admin count cards leave out the "Deleted user" account; the live gate reports erase
 *         checks it could not run as WARN, never PASS; the interim payment-records wording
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
  // ONBOARD-1 Phase C v3 (owner-approved 24 Dec 2026): Delete my account lives in Settings › Privacy (rules unchanged)
  // ONBOARD-FIX-1 (owner-approved 25 Dec 2026; path only, every PA-05 rule unchanged): the flag branch moved from the old
  // Settings › Privacy page into the Danger zone of Settings › Account (one server component, drawn into the window)
  profile: 'components/settings/danger-zone.tsx',
  form: 'components/privacy/delete-confirm-form.tsx',
  ui: 'components/privacy/deletion-ui.tsx',
  screens: 'components/privacy/deletion-screens.tsx',
  understood: 'components/privacy/understood-form.tsx', // FORM-VALIDATION-STYLE (owner 24 Dec 2026): screen 2's tick form, noValidate + our message
  section: 'components/privacy/privacy-settings-section.tsx',
  route: 'app/api/cron/account-erase/route.ts',
  wf: '.github/workflows/account-erase.yml',
  wrangler: 'wrangler.jsonc',
  sql: 'supabase/migrations/20261221000181_account_deletion.sql',
  // ONBOARD-FIX-1 Part B (PROPOSED re-pin, owner approval by name): 188 replaces the request (15 days + optional survey)
  sql188: 'supabase/migrations/20261226000188_onboard_fix_1_deletion.sql',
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
  const order = ['isWellFormedIdToken(credential)', 'currentUser(supabase)', 'isOwnGoogleSubject(user, sub)', 'consumeNonce()', 'signInWithIdToken(', 'data.user.id !== user.id', 'finish(supabase, parseSurveyField(survey))'].map((k) => gg.indexOf(k));
  if (!order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1]))) why.push(`Google order changed: ${order}`);
  if (!/understood !== "1"/.test(gg)) why.push('Google path: the tick is not required');
  // AUTH-HARDEN-1 decision 2 applied to the delete re-check (owner OK 23 Dec 2026, PA-03 re-pin): NO Turnstile token on the
  // Google path — Supabase never captcha-checks an ID-token sign-in; the checks are Google's token, own subject, nonce
  if (/captcha/i.test(gg)) why.push('Google path: a captcha token is read or forwarded (AUTH-HARDEN-1 decision 2: none)');
  const pwc = c.slice(c.indexOf('export async function confirmDeleteWithPasswordAction'), c.indexOf('function isOwnGoogleSubject'));
  if (!/checkCaptchaToken\(formData\.get\(CAPTCHA_FIELD\)\)/.test(pwc) || !/captchaToken: captcha\.token/.test(pwc)) why.push('password path: the Turnstile token is not checked and forwarded');
  const fin = c.slice(c.indexOf('async function finish'), c.indexOf('export async function confirmDeleteWithPasswordAction'));
  const f = ['requestDeletion(supabase, survey)', 'signOut({ scope: "local" })', 'redirect('].map((k) => fin.indexOf(k));
  // Part B: the survey reaches finish() only through parseSurveyField (fixed codes, never the raw field) on both paths
  if (!/return finish\(supabase, parseSurveyField\(formData\.get\(SURVEY_FIELD\)\)\);/.test(pw) || (c.match(/finish\(supabase, /g) || []).length !== 2 || /finish\(supabase, (?!parseSurveyField\()/.test(c.replace('async function finish(supabase: AppSupabaseClient, survey', ''))) why.push('the survey is not checked (parseSurveyField) before the request');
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
  // Part B (188): exactly p_understood: true, plus p_survey (the checked codes) only when there is an answer — the whole call pinned
  if (!req || !s.includes('sb.rpc("fn_request_account_deletion", survey ? { p_understood: true, p_survey: survey } : { p_understood: true })') || (s.match(/fn_request_account_deletion"/g) || []).length !== 1) why.push('the request must send exactly p_understood: true (+ p_survey: the checked survey)');
  // 181 applied (23 Dec 2026): the four calls are typed — no quarantine client, no quarantine tag, the generated types
  if (/quarantinedClient|TYPES-1:C-PRIVACY-/.test(S[F.service])) why.push('the service is still quarantined (181 is applied: typed client)');
  if (!/SupabaseClient<Database>/.test(S[F.service])) why.push('the service does not take the typed client');
  const ra = code(S[F.restoreActions]);
  if (!/restoreAccount\(supabase\)/.test(ra) || !/"use server"/.test(S[F.restoreActions])) why.push('restore is not a server action');
  if (!/<form action=\{restoreAction\}>\s*<button type="submit"[^>]*data-restore-account=""[^>]*>\s*Restore my account/.test(S[F.screens]) || !/restoreAction=\{restoreAccountAction\}/.test(S[F.restorePage])) why.push('restore is not an explicit form tap');
  for (const f of ['app/(site)/auth/actions.ts', 'app/(site)/auth/google-actions.ts', F.mw]) if (S[f] && /restoreAccount|fn_restore_account/.test(S[f])) why.push(`${f} restores without the tap`);
  return why;
}

function checkFlag(S) {
  const why = [];
  if (!/"ACCOUNT_DELETION_ENABLED": "false"/.test(S[F.wrangler])) why.push('wrangler default is not "false"');
  const p = S[F.profile];
  if (!/isAccountDeletionEnabled\(\) \?/.test(p)) why.push('Settings does not branch on the flag');
  if (!p.includes('"mailto:support@couragelibrary.in?subject=Account%20deletion%20request"')) why.push('the e-mail request (flag off) is gone');
  if (!/isAccountDeletionEnabled\(\) \? \(\s*<PrivacySettingsSection \/>/.test(p)) why.push('Settings does not show the Privacy group when on');
  const sec = S[F.section];
  if (!/import \{ PrivacySettingsSection \} from "@\/components\/privacy\/privacy-settings-section";/.test(p)) why.push('Settings must import the small section file (not the deletion screens: ROUTE-JS-BUDGET)');
  if (!/href=\{DELETE_START_PATH\}[^>]*text-danger-700/.test(sec) || !/>\s*Delete my account\s*</.test(sec) || /<button/.test(sec)) why.push('the red "Delete my account" text link');
  if (!/Download my data/.test(sec) || !/Coming soon/.test(sec)) why.push('"Download my data · Coming soon"');
  if (/isAccountDeletionEnabled|createServerSupabaseClient|deletionStatus|\.rpc\(/.test(S[F.screens] + S[F.section])) why.push('the screen views load data or read the flag (pages decide)');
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
  if (!/interval '7 days'/.test(sql)) why.push('181 (applied) is not the 7-day version any more');
  if (L.UNDO_DAYS !== 15 || !new RegExp(`interval '${L.UNDO_DAYS} days'`).test(S[F.sql188] || '') || /interval '7 days'/.test(S[F.sql188] || '')) why.push('the undo window differs from migration 188 (15 days)');
  if (!/^-- ROLLBACK-CHAIN: /m.test(S[F.rollback])) why.push('rollback chain line');
  const allow = JSON.parse(S[F.allow]);
  const entries = JSON.stringify(allow);
  for (const fn of ['fn_request_account_deletion', 'fn_restore_account', 'fn_account_deletion_status', 'fn_erase_next_account']) {
    const all = Object.entries(allow.functions || {}).filter(([sig]) => sig.startsWith(`${fn}(`));
    // Part B: the 188 signature of the request is listed with its pending marker until 188 is applied
    const p188 = all.filter(([sig, b]) => fn === 'fn_request_account_deletion' && sig === 'fn_request_account_deletion(p_understood boolean, p_survey jsonb)' && b.pending_migration === '20261226000188_onboard_fix_1_deletion.sql' && b.class === 'A' && JSON.stringify(b.client) === '["authenticated"]');
    if (fn === 'fn_request_account_deletion' && all.length === 2 && p188.length !== 1) why.push('allow-list: the 188 request signature is not listed as pending (class A, authenticated only)');
    const hit = all.filter((e) => !p188.includes(e));
    if (hit.length !== 1) why.push(`allow-list: ${fn} listed ${hit.length} times`);
    else if ('pending_migration' in hit[0][1]) why.push(`allow-list: ${fn} still carries pending_migration (181 is applied)`);
  }
  if (entries.includes('20261221000181_account_deletion.sql')) why.push('allow-list: a 181 pending marker is left');
  if (!(allow.rules || []).some((r) => /^PRIVACY-1 181 .*181 applied 23 Dec 2026; its pending_migration markers are removed/.test(r))) why.push('allow-list: the 181 rule line does not record the apply');
  if (!/PRIVACY-181-LIVE/.test(S[F.live])) why.push('the live gate is missing');
  return why;
}

function checkCopy(S) {
  const why = [];
  const want = [
    [F.screens, ['Delete your account?', 'days to change your mind', 'Profile, progress, mistakes and notes are deleted', 'Library Pro ends now. Refund only within 7 days of buying', 'Payment records and invoices are kept as the law requires.', 'Your community posts stay, shown as &ldquo;Deleted user&rdquo;']],
    [F.understood, ["I understand this can&apos;t be undone after", 'Continue to delete', 'Keep my account']],
    [F.screens, ["Confirm it's you", 'Sign in again to delete your account.']],
    [F.form, ['Delete my account', "You&apos;ll be signed out on all devices.", 'label="or"', 'continue_with']],
    [F.screens, ['Your account will be deleted on', "You&apos;ve been signed out on all devices. Sign in and tap Restore my account before then.", "आपको सभी डिवाइस से साइन आउट कर दिया गया है। उससे पहले साइन इन करें और “Restore my account” दबाएँ।" /* owner 26 Dec 2026 (ONBOARD-FIX-1 Part B): EN + HI */, 'days left to change your mind', 'Back to home']],
    [F.screens, ['Your account is set to be deleted', 'Restore it to keep your progress, mistakes and coins.', 'Everything is still here until then.', "it can't be recovered.", 'Restore my account', 'Keep deleting and sign out']],
    [F.ui, ['Ask the owner']],
  ];
  for (const [f, texts] of want) for (const t of texts) if (!S[f].includes(t)) why.push(`${f}: "${t}" missing`);
  for (const f of [F.startPage, F.confirmPage]) if (!/if \(status\.blocked\) return <AskTheOwner \/>;/.test(S[f])) why.push(`${f}: no "Ask the owner" for blocked accounts`);
  for (const [f, view] of [[F.startPage, 'WhatHappensScreen'], [F.confirmPage, 'ConfirmScreen'], [F.pendingPage, 'PendingScreen'], [F.restorePage, 'RestoreScreen']]) if (!new RegExp(`return <${view} `).test(S[f])) why.push(`${f}: does not render ${view}`);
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
  ['PA-07 migration ↔ code: tombstone id, flag, 15 days (188); rollback chain; SECDEF allow-list: 181 applied, no pending marker; live gate present', () => checkMigration(SRC)],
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
  ['captcha token back on the Google path', 'PA-03', () => checkConfirm({ ...SRC, [F.confirm]: SRC[F.confirm].replace('token: credential, nonce });', 'token: credential, nonce, options: { captchaToken: "x" } });') })],
  ['password path without Turnstile', 'PA-03', () => checkConfirm({ ...SRC, [F.confirm]: SRC[F.confirm].replace('checkCaptchaToken(formData.get(CAPTCHA_FIELD))', 'checkCaptchaToken("ok")') })],
  ['no user id compare (Google)', 'PA-03', () => checkConfirm({ ...SRC, [F.confirm]: SRC[F.confirm].replace('if (data.user.id !== user.id) {', 'if (false) {') })],
  ['request before the sign-out order broken', 'PA-03', () => checkConfirm({ ...SRC, [F.confirm]: SRC[F.confirm].replace('    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);\n    redirect(`${PENDING_PATH}', '    redirect(`${PENDING_PATH}') })],
  ['user id sent to the database', 'PA-04', () => checkService({ ...SRC, [F.service]: SRC[F.service].replace('{ p_understood: true }', '{ p_understood: true, p_user_id: "x" }') })],
  ['the raw survey field sent', 'PA-03', () => checkConfirm({ ...SRC, [F.confirm]: SRC[F.confirm].replace('return finish(supabase, parseSurveyField(formData.get(SURVEY_FIELD)));', 'return finish(supabase, formData.get(SURVEY_FIELD) as never);') })],
  ['the raw Google survey sent', 'PA-03', () => checkConfirm({ ...SRC, [F.confirm]: SRC[F.confirm].replace('return finish(supabase, parseSurveyField(survey));', 'return finish(supabase, survey as never);') })],
  ['the survey always sent', 'PA-04', () => checkService({ ...SRC, [F.service]: SRC[F.service].replace('survey ? { p_understood: true, p_survey: survey } : { p_understood: true }', '{ p_understood: true, p_survey: survey }') })],
  ['188 back to 7 days', 'PA-07', () => checkMigration({ ...SRC, [F.sql188]: SRC[F.sql188].split("interval '15 days'").join("interval '7 days'") })],
  // 188 APPLIED 26 Dec 2026 04:21Z (owner go DB): the pre-apply control (marker required) became the post-apply ones
  ['a 188 pending marker left behind', 'PA-07', () => checkMigration({ ...SRC, [F.allow]: SRC[F.allow].replace('"fn_request_account_deletion(p_understood boolean, p_survey jsonb)": {\n   "class": "A",', '"fn_request_account_deletion(p_understood boolean, p_survey jsonb)": {\n   "pending_migration": "20261226000188_onboard_fix_1_deletion.sql",\n   "class": "A",') })],
  ['the old 181 request signature still listed', 'PA-07', () => checkMigration({ ...SRC, [F.allow]: SRC[F.allow].replace('  "fn_restore_account()": {', '  "fn_request_account_deletion(p_understood boolean)": {\n   "class": "A",\n   "client": [\n    "authenticated"\n   ],\n   "search_path": "\\"\\"",\n   "reason": "x"\n  },\n  "fn_restore_account()": {') })],
  ['restore on sign-in', 'PA-04', () => checkService({ ...SRC, 'app/(site)/auth/actions.ts': SRC['app/(site)/auth/actions.ts'] + '\nawait restoreAccount(supabase);' })],
  ['flag default on', 'PA-05', () => checkFlag({ ...SRC, [F.wrangler]: SRC[F.wrangler].replace('"ACCOUNT_DELETION_ENABLED": "false"', '"ACCOUNT_DELETION_ENABLED": "true"') })],
  ['screen open while off', 'PA-05', () => checkFlag({ ...SRC, [F.startPage]: SRC[F.startPage].replace('if (!isAccountDeletionEnabled()) notFound();', '') })],
  ['cron GET handler', 'PA-06', () => checkCron({ ...SRC, [F.route]: SRC[F.route] + '\nexport async function GET() {}' })],
  ['workflow URL not pinned', 'PA-06', () => checkCron({ ...SRC, [F.wf]: SRC[F.wf].replace('!= "https://couragelibrary.in/api/cron/account-erase"', '= ""') })],
  ['tombstone id drift', 'PA-07', () => checkMigration({ ...SRC, [F.sql]: SRC[F.sql].split(L.TOMBSTONE_USER_ID).join('dead0000-0000-4000-8000-000000000002') })],
  ['a 181 pending marker left behind', 'PA-07', () => checkMigration({ ...SRC, [F.allow]: SRC[F.allow].replace('"fn_restore_account()": {', '"fn_restore_account()": {\n      "pending_migration": "20261221000181_account_deletion.sql",') })],
  ['the service quarantined again', 'PA-04', () => checkService({ ...SRC, [F.service]: SRC[F.service].replace('sb.rpc("fn_restore_account")', 'quarantinedClient(sb, "TYPES-1:C-PRIVACY-181").rpc("fn_restore_account")') })],
  ['copy changed', 'PA-08', () => checkCopy({ ...SRC, [F.screens]: SRC[F.screens].split('Restore my account').join('Undo') })],
  ['page renders another view', 'PA-08', () => checkCopy({ ...SRC, [F.pendingPage]: SRC[F.pendingPage].replace('return <PendingScreen ', 'return <RestoreScreen ') })],
  ['restore view without the form tap', 'PA-04', () => checkService({ ...SRC, [F.screens]: SRC[F.screens].replace('<form action={restoreAction}>', '<form>') })],
  ['red link turned into a button', 'PA-05', () => checkFlag({ ...SRC, [F.section]: SRC[F.section].replace('        Delete my account\n      </Link>', '        <button>Delete my account</button>\n      </Link>') })],
  ['Settings imports the heavy screens file', 'PA-05', () => checkFlag({ ...SRC, [F.profile]: SRC[F.profile].replace('@/components/privacy/privacy-settings-section', '@/components/privacy/deletion-screens') })],
  ['Settings no longer shows the group', 'PA-05', () => checkFlag({ ...SRC, [F.profile]: SRC[F.profile].replace('<PrivacySettingsSection />', '<span />') })],
  ['view reads the flag', 'PA-05', () => checkFlag({ ...SRC, [F.screens]: SRC[F.screens] + '\nisAccountDeletionEnabled();' })],
  ['blocked account gets the flow', 'PA-08', () => checkCopy({ ...SRC, [F.confirmPage]: SRC[F.confirmPage].replace('if (status.blocked) return <AskTheOwner />;', '') })],
];

/* ------------------------------------------------------------------ PA-10: the erase route, without the secret */
const SECRET = 'x'.repeat(16) + 'gate-only-not-a-real-secret';
async function routeRefusals(src) {
  const why = [];
  const calls = { client: 0, erase: 0 };
  const stubs = {
    '@/lib/supabase/server': { createAdminServerSupabaseClient: () => { calls.client++; return {}; } },
    '@/services/account-deletion.service': { eraseNext: async () => { calls.erase++; return { processed: false }; } },
  };
  const out = ts.transpileModule(src, { fileName: 'route.ts', compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const mod = { exports: {} };
  new Function('exports', 'require', 'module', out)(mod.exports, (id) => stubs[id] || require(id), mod);
  const R = mod.exports;
  const { NextRequest } = require('next/server');
  const call = async (secret, header) => {
    const prev = process.env.CRON_SECRET;
    if (secret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = secret;
    try {
      const headers = header === undefined ? {} : { authorization: header };
      return (await R.POST(new NextRequest('https://couragelibrary.in/api/cron/account-erase', { method: 'POST', headers }))).status;
    } finally {
      if (prev === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = prev;
    }
  };
  if (typeof R.POST !== 'function') return ['no POST handler'];
  if (R.GET !== undefined) why.push('a GET handler exists');
  const refused = [
    ['no header', SECRET, undefined], ['empty header', SECRET, ''], ['wrong secret', SECRET, 'Bearer wrong-secret-value-123456'],
    ['other case', SECRET, `bearer ${SECRET}`], ['secret + 1 character', SECRET, `Bearer ${SECRET}x`], ['no scheme', SECRET, SECRET],
    ['secret under 16', 'short-secret', 'Bearer short-secret'], ['no secret set', undefined, 'Bearer undefined'], ['no secret set, empty bearer', undefined, 'Bearer '],
  ];
  for (const [name, secret, header] of refused) {
    const st = await call(secret, header);
    if (st !== 401) why.push(`${name} → ${st} (want 401)`);
  }
  if (calls.client !== 0 || calls.erase !== 0) why.push(`a refused call reached the database (client ${calls.client}, erase ${calls.erase})`);
  const ok = await call(SECRET, `Bearer ${SECRET}`);
  if (ok !== 200 || calls.erase !== 1) why.push(`positive control: the right secret → ${ok}, erase calls ${calls.erase}`);
  return why;
}

/* ------------------------------------------------------------------ PA-11 */
function checkCountsWarnWording(Lx, S) {
  const why = [];
  const c = { authReal: 10, profilesReal: 9, qaExcluded: 3 };
  const a = Lx.countsWithoutTombstone(c, true);
  if (!a || a.authReal !== 9 || a.profilesReal !== 9 || a.qaExcluded !== 3) why.push(`tombstone not taken off the cards: ${JSON.stringify(a)}`);
  if (Lx.countsWithoutTombstone(c, false)?.authReal !== 10) why.push('cards changed although the account does not exist');
  if (Lx.countsWithoutTombstone(null, true) !== null) why.push('a failed count read became a number');
  if (Lx.countsWithoutTombstone({ ...c, authReal: 0 }, true)?.authReal !== 0) why.push('count below 0');
  const dir = code(S['lib/admin/users-directory.ts']);
  if (!/const counts = opts\.counts === false \? null : countsWithoutTombstone\(await readUserCounts\(admin\), await tombstoneExists\(admin\)\);/.test(dir)) why.push('the directory cards do not leave out the Deleted user account');
  const live = S[F.live];
  const due = live.slice(live.indexOf('if (due > 0) {'), live.indexOf('const nothing = await erase();'));
  if (!/warns\.push\('E-1\.\.E-4'\)/.test(due) || !/console\.log\(`WARN /.test(due) || /\b(PASS|SKIP)\b/.test(due)) why.push('the erase skip is not a WARN line');
  if (!/!ok \? 'PRIVACY-181-LIVE: FAILED' : warns\.length \? `PRIVACY-181-LIVE: WARN /.test(live)) why.push('the summary can say ALL PASS while erase checks did not run');
  if (/update public\.account_deletion_requests set next_attempt_at = now\(\) \+ interval '30 days' where status = 'PENDING'/.test(live)) why.push('the gate writes to real requests');
  if (!S[F.screens].includes('Payment records and invoices are kept as the law requires.') || /without your name/.test(S[F.screens])) why.push('payment-records wording');
  // owner 24 Dec 2026: the coins line only when the student has coins (hidden at 0)
  if (!/\{coins > 0 && \(\s*<HappensItem kind="lost">\s*Your \{coins\.toLocaleString\("en-IN"\)\}/.test(S[F.screens])) why.push('the coins line shows at 0 coins');
  return why;
}
SRC['lib/admin/users-directory.ts'] = read('lib/admin/users-directory.ts');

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
  await test('PA-10 the erase route without the right secret: 401 and nothing called (9 cases); no GET; the right secret reaches the job; broken routes caught', async () => {
    const why = await routeRefusals(SRC[F.route]);
    assert(why.length === 0, why.join('\n        '));
    const broken = [
      ['auth check removed', SRC[F.route].replace('if (!authorized(req)) return NextResponse.json({ ok: false }, { status: 401 });', '')],
      ['short secrets accepted', SRC[F.route].replace('if (secret.length < 16) return false;', '')],
      ['GET added', SRC[F.route] + '\nexport async function GET() { return new Response(null); }'],
    ];
    const missed = [];
    for (const [n, src] of broken) if (src === SRC[F.route] || (await routeRefusals(src)).length === 0) missed.push(n);
    assert(missed.length === 0, `broken route not caught: ${missed.join(', ')}`);
    return `9 refusals, 0 database calls; ${broken.length}/${broken.length} broken routes caught`;
  });
  await test('PA-11 admin cards without the Deleted user account; erase checks not run = WARN, never PASS; no write to real requests; interim payment wording', () => {
    const why = checkCountsWarnWording(L, SRC);
    assert(why.length === 0, why.join('\n        '));
    const broken = [
      ['cards keep the account', checkCountsWarnWording({ ...L, countsWithoutTombstone: (x) => x }, SRC)],
      ['directory not wired', checkCountsWarnWording(L, { ...SRC, 'lib/admin/users-directory.ts': SRC['lib/admin/users-directory.ts'].replace('countsWithoutTombstone(await readUserCounts(admin), await tombstoneExists(admin))', 'await readUserCounts(admin)') })],
      ['skip printed as SKIP', checkCountsWarnWording(L, { ...SRC, [F.live]: SRC[F.live].replace('console.log(`WARN  E-1..E-4', 'console.log(`SKIP E-1..E-4') })],
      ['summary ALL PASS despite the skip', checkCountsWarnWording(L, { ...SRC, [F.live]: SRC[F.live].replace("!ok ? 'PRIVACY-181-LIVE: FAILED' : warns.length ?", "!ok ? 'PRIVACY-181-LIVE: FAILED' : false ?") })],
      ['coins line at 0 coins', checkCountsWarnWording(L, { ...SRC, [F.screens]: SRC[F.screens].replace('{coins > 0 && (', '{(') })],
      ['old wording', checkCountsWarnWording(L, { ...SRC, [F.screens]: SRC[F.screens].replace('Payment records and invoices are kept as the law requires.', 'Payment records stay, as the law requires, without your name') })],
    ];
    const missed = broken.filter(([, w]) => w.length === 0).map(([n]) => n);
    assert(missed.length === 0, `not caught: ${missed.join(', ')}`);
    return `${broken.length}/${broken.length} broken variants caught`;
  });
  console.log('PRIVACY-1-A (offline)');
  console.log(lines.join('\n'));
  console.log(`\nPRIVACY-1-A: ${passed}/${passed + failed} passed`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  console.log('SUITE ERROR', String(e && e.stack ? e.stack : e).slice(0, 1500));
  process.exit(1);
});
