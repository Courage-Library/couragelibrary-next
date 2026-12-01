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
  await test('QF-6 negative controls: each broken variant is caught', async () => {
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
