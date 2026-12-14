#!/usr/bin/env node
/**
 * QA-FLAGS-IDENTITY (owner, 2026-12-01; FLAGS-LIVE-FLAKE-1) — offline, no network, no DB.
 *   QF-1 one list of permanent QA identities: scripts/qa/ensure-qa-identities.cjs, the session allow-list
 *        (scripts/live/qa-session.cjs) and docs/testing/QA_IDENTITIES.md (the delete guard's list) name the SAME four
 *        e-mails, all on the QA domain @courage-library.test
 *   QF-2 qa-flags belongs to FLAGS-LIVE alone: FLAGS-LIVE signs in as qa-flags (never the shared qa-student), and the
 *        address appears nowhere else in scripts / app / lib / services / supabase / the workflows (no other gate can
 *        lock its user_profiles row)
 *   QF-3 counted as QA, never as a real user: the shared QA-domain exclusion covers it — isQaIdentity() and QA_EMAIL_LIKE
 *        (lib/qa/fixtures.ts) and the SQL form LIKE '%@courage-library.test'
 *   QF-4 no public page counts users (D1: the registered-aspirants count stays hidden): the landing / public routes,
 *        their data modules and the public footer never count user_profiles or list auth users
 *   QF-5 provisioning creates exactly one identity on request: ensure-qa-identities --only=<e-mail> refuses an unknown
 *        e-mail and skips every other identity; passwords are never printed
 *   QF-6 negative controls: each broken variant is caught
 *   QF-7 ADMIN-QA-EXCLUDE (owner, 2026-12-03): every admin user count excludes the QA domain — no admin file counts
 *        user_profiles or shows a listUsers total; the users directory's cards come ONLY from fn_admin_user_counts
 *        (migration 152, the same SQL QA form as QF-3), null on error (never an unfiltered fallback), with the
 *        "N test accounts excluded" line; getAdminOverview has no user count. Negative controls in QF-6.
 *        ADMIN-UX-13 (owner decision 1, 14 Dec 2026): Admin › Students takes its four counts from ONE source — the same
 *        bounded account scan as its list, every row marked by isTestAccount (lib/admin/test-accounts.ts: the QA domain +
 *        @example.test + @couragelibrary.internal), test rows never counted, null ("Not available") on a cap or a read
 *        failure (never an unfiltered fallback), and the list's "N test accounts hidden" line. Same meaning; the
 *        directory pins above stay (its fn_admin_user_counts read is unchanged); fn_admin_user_counts (152) and
 *        isQaIdentity are unchanged.
 * Run: node scripts/test_qa_flags_identity.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
let passed = 0;
let failed = 0;
const results = [];
async function test(name, fn) {
  try {
    const info = await fn();
    passed++;
    results.push(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    results.push(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 900)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

const QA_DOMAIN = '@courage-library.test';
const FLAGS = 'qa-flags@courage-library.test';
// a non-QA address, built at runtime (the no-personal-data gate scans literals)
const NOT_QA = ['someone', 'example.invalid'].join('@');
const WANT = ['qa-admin', 'qa-staff', 'qa-student', 'qa-flags'].map((n) => `${n}${QA_DOMAIN}`).sort();
const F = {
  ensure: 'scripts/qa/ensure-qa-identities.cjs',
  session: 'scripts/live/qa-session.cjs',
  doc: 'docs/testing/QA_IDENTITIES.md',
  flags: 'scripts/live/test_flags_live.cjs',
  fixtures: 'lib/qa/fixtures.ts',
  self: 'scripts/test_qa_flags_identity.cjs',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, v]) => [k, read(v)]));

function loadTs(rel, src) {
  const file = path.join(ROOT, rel);
  const js = ts.transpileModule(src, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m._compile(js, file);
  return m.exports;
}

function checkLists(s = SRC) {
  const ensure = [...code(s.ensure).matchAll(/email: '([^']+)'/g)].map((m) => m[1]).sort();
  const sess = ((code(s.session).match(/const QA_IDENTITIES = Object\.freeze\(\[([^\]]*)\]\)/) || [])[1] || '').match(/'[^']+'/g) || [];
  const session = sess.map((x) => x.slice(1, -1)).sort();
  const doc = [...new Set([...s.doc.matchAll(/`([^`\s@]+@courage-library\.test)`/g)].map((m) => m[1].toLowerCase()))].sort();
  for (const [n, list] of [['ensure-qa-identities', ensure], ['qa-session allow-list', session], ['QA_IDENTITIES.md', doc]]) {
    assert(JSON.stringify(list) === JSON.stringify(WANT), `${n}: ${list.join(', ')} ≠ ${WANT.join(', ')}`);
    assert(list.every((e) => e.endsWith(QA_DOMAIN)), `${n}: an identity outside the QA domain`);
  }
  return `${WANT.length} identities, identical in 3 places, all on ${QA_DOMAIN}`;
}

function walk(dir, out = []) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return out;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.next')) continue;
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(rel, out);
    else if (/\.(c?js|mjs|ts|tsx|sql|ya?ml|json)$/.test(e.name)) out.push(rel);
  }
  return out;
}
const ALLOWED_FLAGS_FILES = [F.ensure, F.session, F.flags, F.self];
function checkOwnership(s = SRC, files = null) {
  const scan = files || ['scripts', 'app', 'lib', 'services', 'components', 'supabase', '.github'].flatMap((d) => walk(d)).map((f) => [f, read(f)]);
  const users = scan.filter(([f, t]) => t.includes(FLAGS) && !ALLOWED_FLAGS_FILES.includes(f)).map(([f]) => f);
  assert(users.length === 0, `qa-flags used outside FLAGS-LIVE / provisioning: ${users.join(', ')}`);
  const fl = code(s.flags);
  assert(new RegExp(`const EMAIL = '${FLAGS.replace(/\./g, '\\.')}';`).test(fl) && !/qa-student@courage-library\.test/.test(fl), 'FLAGS-LIVE must sign in as qa-flags only (never the shared qa-student)');
  return `${scan.length} files scanned; qa-flags only in FLAGS-LIVE + provisioning`;
}

function checkCountedAsQa(s = SRC) {
  const fx = loadTs(F.fixtures, s.fixtures);
  assert(fx.isQaIdentity(FLAGS) === true && fx.isQaIdentity('QA-FLAGS@Courage-Library.test') === true, 'isQaIdentity does not cover qa-flags');
  assert(fx.isQaIdentity(NOT_QA) === false, 'isQaIdentity matches a real address');
  const like = new RegExp(`^${fx.QA_EMAIL_LIKE.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`);
  assert(like.test(FLAGS) && !like.test(NOT_QA), 'QA_EMAIL_LIKE does not cover qa-flags');
  const sqlLike = /LIKE '%@courage-library\.test'/;
  assert(/^qa-flags@courage-library\.test$/.test(FLAGS) && sqlLike.test(read('supabase/migrations/20261118000149_pay1_b4_payment_robustness.sql')), 'the SQL QA-domain form');
  return 'isQaIdentity · QA_EMAIL_LIKE · SQL LIKE all cover qa-flags';
}

const PUBLIC = ['app/(landing)', 'app/(public)', 'lib/landing', 'components/landing-v1', 'components/footer', 'components/nav', 'components/shell/public-shell.tsx'];
function checkNoPublicCount(extra = []) {
  const files = PUBLIC.flatMap((p) => (fs.existsSync(path.join(ROOT, p)) && fs.statSync(path.join(ROOT, p)).isFile() ? [p] : walk(p))).map((f) => [f, read(f)]).concat(extra);
  const bad = files.filter(([, t]) => /from\("user_profiles"\)[^;]*count|auth\.admin\.listUsers|from\("auth\.users"\)|fn_public_aspirant|aspirants joined/.test(code(t))).map(([f]) => f);
  assert(bad.length === 0, `a public page counts users: ${bad.join(', ')}`);
  return `${files.length} public files: no user count`;
}

// QF-7 (ADMIN-QA-EXCLUDE): admin-side files = the admin pages / API routes, lib/admin, services/admin*, components/admin
const ADMIN_DIRS = ['app/(site)/admin', 'app/api/admin', 'lib/admin', 'components/admin'];
const ADMIN_FILES = () => [...ADMIN_DIRS.flatMap((d) => walk(d)), ...fs.readdirSync(path.join(ROOT, 'services')).filter((f) => /^admin.*\.ts$/.test(f)).map((f) => `services/${f}`)].filter((f) => /\.tsx?$/.test(f));
const DIR = 'lib/admin/users-directory.ts';
const CARDS = 'components/admin/admin-users-manager.tsx';
const CORE = 'lib/admin/students-core.ts';
const SDIR = 'lib/admin/students-directory.ts';
const TESTACC = 'lib/admin/test-accounts.ts';
const BROWSER = 'components/admin/students/students-browser.tsx';
const OVERVIEW = 'services/admin.service.ts';
const MIG152 = 'supabase/migrations/20261203000152_admin_qa_exclude_user_counts.sql';
function checkAdminCounts(over = {}, extra = []) {
  const files = ADMIN_FILES().map((f) => [f, over[f] ?? read(f)]).concat(extra);
  const get = (f) => code(over[f] ?? read(f));
  // 1. nobody on the admin side counts user_profiles directly
  const profCount = files.filter(([, t]) => /from\(\s*["'`]user_profiles["'`]\s*\)\s*\.select\([^)]*count/.test(code(t))).map(([f]) => f);
  assert(profCount.length === 0, `an admin file counts user_profiles without the QA exclusion: ${profCount.join(', ')}`);
  // 2. a listUsers total is a LIST size (paging) only: just the one assignment in the directory, nowhere else
  const totals = files.filter(([, t]) => /auth\.admin\.listUsers/.test(code(t)) && /\.total\b/.test(code(t))).map(([f]) => f);
  assert(totals.every((f) => f === DIR), `a listUsers total read outside the directory paging: ${totals.filter((f) => f !== DIR).join(', ')}`);
  const dir = get(DIR);
  const dirTotals = dir.match(/[^\n]*\.total\b[^\n]*/g) || [];
  assert(dirTotals.length === 1 && /^\s*total = typeof data\.total === "number" \? data\.total : pageUsers\.length;$/.test(dirTotals[0]), `the directory may use the listUsers total only as the list size (got: ${dirTotals.map((l) => l.trim()).join(' | ')})`);
  // 3. the cards' numbers come only from fn_admin_user_counts; null on error
  assert(/admin\.rpc\("fn_admin_user_counts"\)/.test(dir), 'the directory does not read fn_admin_user_counts');
  assert(/if \(error\) \{\s*logRead\("fn_admin_user_counts", error\.code\);\s*return null;\s*\}/.test(dir), 'a count read error must give null (no fallback)');
  assert(/return \{ authReal: row\.auth_real, profilesReal: row\.profiles_real, qaExcluded: row\.auth_qa \};/.test(dir), 'the cards must take auth_real / profiles_real / auth_qa');
  assert(!/totalAuthUsers|totalProfiles/.test(dir), 'the directory still returns an unfiltered total');
  const cards = get(CARDS);
  assert(!/totalAuthUsers|totalProfiles/.test(cards) && !/\{total\}/.test(cards.split('<form')[0]), 'the cards still show an unfiltered number');
  // ADMIN-UX-13 (owner decision 1): the Students cards = studentCounts over the SAME scanned rows as the list; every row is
  // marked by isTestAccount (the QA domain included) and test rows are never counted; null ("Not available") on a cap or a
  // read failure; the list says how many test accounts it hides
  const ta = get(TESTACC);
  assert(/export const TEST_ACCOUNT_DOMAINS = \[[^\]]*"@courage-library\.test"[^\]]*\] as const;/.test(ta) && /e\.endsWith\(d\) && e\.length > d\.length/.test(ta), 'the test-account rule must cover the QA domain (address end)');
  const core = get(CORE);
  assert(/import \{ isTestAccount \} from "\.\/test-accounts";/.test(core) && /isTest: isTestAccount\(email\),/.test(core), 'the student rows must be marked by isTestAccount');
  assert(/const real = rows\.filter\(\(r\) => !r\.isTest\);/.test(core) && /const students = real\.filter\(\(r\) => r\.role === "student"\);/.test(core) && /missingProfiles: real\.filter\(/.test(core), 'the counts must leave every test row out');
  assert(/counts: capped \? null : studentCounts\(all, nowMs\),/.test(core), 'a capped scan must give null ("Not available"), never an undercount');
  assert(/if \(!loaded\) \{\s*return \{ rows: \[\], total: 0, counts: null,/.test(get(SDIR)), 'a read failure must give null counts (no fallback)');
  assert(/const c = view\.counts;/.test(cards) && ['students', 'joinedThisWeek', 'activeLast7Days', 'onPro'].every((k) => new RegExp(`value=\\{c \\? c\\.${k} : null\\}`).test(cards)) && !/view\.total/.test(cards), 'the cards must show the real counts only (Not available when null)');
  assert(/\{view\.testHidden\} test \{view\.testHidden === 1 \? "account" : "accounts"\} hidden/.test(get(BROWSER)), 'the list must say "N test accounts hidden"');
  // 4. no user count in the overview
  const ov = (get(OVERVIEW).match(/static async getAdminOverview\(\)[\s\S]*?\n  \}\n/) || [])[0];
  assert(ov && !/totalUsers|user_profiles/.test(ov), 'getAdminOverview counts users again (or is missing)');
  // 5. migration 152: the same SQL QA form as QF-3, on both counts
  const mig = over[MIG152] ?? read(MIG152);
  assert((mig.match(/lower\(u\.email\) LIKE '%@courage-library\.test'/g) || []).length === 2 && !/LIKE '%@(?!courage-library\.test')/.test(mig), "fn_admin_user_counts must use the QF-3 SQL form (lower(email) LIKE '%@courage-library.test') for auth AND profiles");
  return `${files.length} admin files: no direct user count; Students cards from the isTestAccount rows (null on cap / failure); directory from fn_admin_user_counts; overview has none`;
}

function checkProvisioning(s = SRC) {
  const c = code(s.ensure);
  assert(/const ONLY = \(process\.argv\.find\(\(a\) => a\.startsWith\('--only='\)\)/.test(c) && /if \(ONLY && !IDENTITIES\.some\(\(i\) => i\.email === ONLY\)\) \{[\s\S]*?process\.exit\(1\);/.test(c), '--only must refuse an unknown e-mail');
  assert(/for \(const id of IDENTITIES\) \{\s*if \(ONLY && id\.email !== ONLY\) continue;/.test(c), '--only must skip every other identity');
  // a count of stored passwords may be printed; a password value or the stored env lines may not
  assert(!/console\.(log|error|warn)\([^;]*\$\{\s*(password|additions(?!\.length))/.test(c) && !/console\.(log|error|warn)\(\s*(password|additions)\b/.test(c), 'a password may be printed');
  assert(/require\('\.\.\/db\/safe-net\.cjs'\)/.test(c), 'provisioning output is not masked (SAFE-NET)');
  return '--only refuses unknown / skips others · no password printed · masked';
}

(async () => {
  await test('QF-1 one list of permanent QA identities (provisioning = session allow-list = QA_IDENTITIES.md), all on the QA domain', () => checkLists());
  await test('QF-2 qa-flags belongs to FLAGS-LIVE alone (never the shared qa-student there; nowhere else)', () => checkOwnership());
  await test('QF-3 qa-flags is counted as QA, never as a real user (isQaIdentity / QA_EMAIL_LIKE / SQL LIKE)', () => checkCountedAsQa());
  await test('QF-4 no public page counts users (D1)', () => checkNoPublicCount());
  await test('QF-5 provisioning: --only creates exactly one identity; nothing secret printed', () => checkProvisioning());
  await test('QF-7 every admin user count excludes the QA domain (ADMIN-QA-EXCLUDE)', () => checkAdminCounts());
  await test('QF-6 negative controls: each broken variant is caught', async () => {
    const amut = (f, a, b) => {
      const t = read(f);
      assert(t.includes(a), `mutation anchor missing: ${f}: ${a.slice(0, 60)}`);
      return t.replace(a, b);
    };
    const mut = (k, a, b) => {
      assert(SRC[k].includes(a), `mutation anchor missing: ${k}: ${a.slice(0, 60)}`);
      return { ...SRC, [k]: SRC[k].replace(a, b) };
    };
    const cases = [
      ['qa-flags missing from the session allow-list', () => checkLists(mut('session', ", 'qa-flags@courage-library.test'", ''))],
      ['qa-flags missing from the identities document', () => checkLists(mut('doc', '`qa-flags@courage-library.test`', 'qa-flags'))],
      ['an identity outside the QA domain', () => checkLists(mut('ensure', "email: 'qa-flags@courage-library.test'", "email: 'qa-flags@example.com'"))],
      ['FLAGS-LIVE back on the shared qa-student', () => checkOwnership(mut('flags', "const EMAIL = 'qa-flags@courage-library.test';", "const EMAIL = 'qa-student@courage-library.test';"), [])],
      ['another gate uses qa-flags', () => checkOwnership(SRC, [['scripts/live/test_pay1_b4.cjs', `const U = '${FLAGS}';`]])],
      ['isQaIdentity no longer covers the domain', () => checkCountedAsQa(mut('fixtures', 'email.toLowerCase().endsWith(QA_EMAIL_DOMAIN)', 'email.toLowerCase() === "qa-student@courage-library.test"'))],
      ['a public page counts users', () => checkNoPublicCount([['lib/landing/x.ts', 'const n = await sb.from("user_profiles").select("id", { count: "exact", head: true });']])],
      ['--only does not refuse an unknown e-mail', () => checkProvisioning(mut('ensure', "if (ONLY && !IDENTITIES.some((i) => i.email === ONLY)) {", 'if (false) {'))],
      ['a generated password printed', () => checkProvisioning(mut('ensure', "    const appMetadata = id.role", "    console.log(`pw ${password}`);\n    const appMetadata = id.role"))],
      ['--only touches every identity', () => checkProvisioning(mut('ensure', '    if (ONLY && id.email !== ONLY) continue;\n', ''))],
      ['QF-7: the overview counts profiles again', () => checkAdminCounts({ [OVERVIEW]: amut(OVERVIEW, '      sb.from("questions").select("*", { count: "exact", head: true }),', '      sb.from("user_profiles").select("*", { count: "exact", head: true }),\n      sb.from("questions").select("*", { count: "exact", head: true }),') })],
      ['QF-7: totalUsers back in the overview', () => checkAdminCounts({ [OVERVIEW]: amut(OVERVIEW, '      totalQuestions:', '      totalUsers: 0,\n      totalQuestions:') })],
      ['QF-7: another admin file shows a listUsers total', () => checkAdminCounts({}, [['lib/admin/x.ts', 'const { data } = await admin.auth.admin.listUsers(); const n = data.total;']])],
      ['QF-7: the directory falls back to an unfiltered count', () => checkAdminCounts({ [DIR]: amut(DIR, '    logRead("fn_admin_user_counts", error.code);\n    return null;', '    logRead("fn_admin_user_counts", error.code);\n    const { count } = await admin.from("user_profiles").select("id", { count: "exact", head: true });\n    return { authReal: count ?? 0, profilesReal: count ?? 0, qaExcluded: 0 };') })],
      ['QF-7: the cards take the QA-inclusive total', () => checkAdminCounts({ [DIR]: amut(DIR, 'authReal: row.auth_real,', 'authReal: row.auth_total,') })],
      ['QF-7: the cards show the list total', () => checkAdminCounts({ [CARDS]: amut(CARDS, '<CountCard label="Students" value={c ? c.students : null} />', '<CountCard label="Students" value={view.total} />') })],
      ['QF-7: the hidden line removed', () => checkAdminCounts({ [BROWSER]: amut(BROWSER, '{view.testHidden} test {view.testHidden === 1 ? "account" : "accounts"} hidden', '') })],
      ['QF-7: the Students counts include test rows', () => checkAdminCounts({ [CORE]: amut(CORE, 'const real = rows.filter((r) => !r.isTest);', 'const real = rows;') })],
      ['QF-7: a capped scan undercounts', () => checkAdminCounts({ [CORE]: amut(CORE, 'counts: capped ? null : studentCounts(all, nowMs),', 'counts: studentCounts(all, nowMs),') })],
      ['QF-7: the QA domain dropped from the test-account rule', () => checkAdminCounts({ [TESTACC]: amut(TESTACC, '"@courage-library.test", ', '') })],
      ['QF-7: a read failure falls back to zero counts', () => checkAdminCounts({ [SDIR]: amut(SDIR, 'return { rows: [], total: 0, counts: null,', 'return { rows: [], total: 0, counts: { students: 0, joinedThisWeek: 0, activeLast7Days: 0, onPro: 0, missingProfiles: 0 },') })],
      ['QF-7: the function uses another domain rule', () => checkAdminCounts({ [MIG152]: amut(MIG152, "LIKE '%@courage-library.test'))::integer AS qa\n        FROM public.user_profiles", "LIKE '%@example.test'))::integer AS qa\n        FROM public.user_profiles") })],
    ];
    const missed = [];
    for (const [name, fn] of cases) {
      try {
        await fn();
        missed.push(name);
      } catch (e) {
        if (/mutation anchor missing/.test(String(e.message))) missed.push(`${name}: ${e.message}`);
      }
    }
    assert(missed.length === 0, `not caught: ${missed.join(' | ')}`);
    return `${cases.length} mutations caught`;
  });
  console.log('QA-FLAGS-IDENTITY (offline)');
  console.log(results.join('\n'));
  console.log(`\nQA-FLAGS-IDENTITY: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
