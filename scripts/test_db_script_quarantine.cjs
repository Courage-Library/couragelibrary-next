#!/usr/bin/env node
/**
 * DB-SCRIPT-QUARANTINE gate (CI-HYGIENE-2, owner D4 1 Jan 2027; backlog DB-SCRIPT-QUARANTINE) — offline, no network, no DB.
 * On 31 Dec 2026 a lane started scripts/apply_learning_migrations_53_56.cjs by mistake; it stopped only because its worktree
 * had no .env.local. Owner D4: the old runners are deleted (git keeps their history) and migrations run ONLY through
 * scripts/db/apply-migration.cjs (backup → dry run → apply → verify → ledger).
 *   Q-1 no migration-runner file anywhere in the repository but scripts/db/apply-migration.cjs: no file named
 *       apply_migration* / apply-migration* / run_migration* / run-migration* / apply_learning_migrations* (any case,
 *       any extension), tracked (git ls-files) or only on disk under scripts/ (a new file counts before it is staged)
 *   Q-2 the 11 deleted runners stay deleted (48–51, 57–61, 53_56, run_migration_62) and scripts/db/apply-migration.cjs exists
 *   Q-3 no workflow or package.json script names a runner other than scripts/db/apply-migration.cjs
 *   N   negative controls: each deleted name, a new variant (hyphen / capitals / another extension / archive folder),
 *       an untracked file on disk and a workflow line that calls an old runner are all caught; the allowed path is not
 * Run: node scripts/test_db_script_quarantine.cjs
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const ALLOWED = 'scripts/db/apply-migration.cjs';
const RUNNER_NAME = /^(?:apply[_-]?migrations?|run[_-]?migrations?|apply[_-]?learning[_-]?migrations?)(?:[_.-]|\d|$)/i;
const DELETED = [
  'scripts/apply_learning_migrations_53_56.cjs',
  ...[48, 49, 50, 51, 57, 58, 59, 60, 61].map((n) => `scripts/apply_migration${n}.cjs`),
  'scripts/run_migration_62.cjs',
];
const RUNNER_CALL = /\b(?:apply[_-]?migrations?|run[_-]?migrations?|apply[_-]?learning[_-]?migrations?)[\w-]*\.(?:c?js|mjs|ts|sh|ps1|py)\b/gi;
const assert = (c, m) => { if (!c) throw new Error(m); };

/** every path under dir (repo-relative, forward slashes), skipping node_modules / .git / .next / .open-next */
function walk(root, dir = 'scripts', out = []) {
  const abs = path.join(root, dir);
  if (!fs.existsSync(abs)) return out;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    if (['node_modules', '.git', '.next', '.open-next'].includes(e.name)) continue;
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(root, rel, out); else out.push(rel);
  }
  return out;
}
const tracked = () => execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);

function ruleQ1(files) {
  const bad = [...new Set(files)].filter((f) => f !== ALLOWED && RUNNER_NAME.test(path.posix.basename(f)));
  assert(bad.length === 0, `migration runner(s) outside ${ALLOWED}: ${bad.join(', ')}`);
  return `${new Set(files).size} paths checked`;
}
function ruleQ2(exists) {
  const back = DELETED.filter((f) => exists(f));
  assert(back.length === 0, `deleted runner(s) are back: ${back.join(', ')}`);
  assert(exists(ALLOWED), `${ALLOWED} is missing`);
  return `${DELETED.length} stay deleted; ${ALLOWED} present`;
}
function ruleQ3(texts) {
  const bad = [];
  for (const [f, s] of Object.entries(texts)) {
    for (const m of s.matchAll(RUNNER_CALL)) if (!/^apply-migration\.cjs$/.test(m[0])) bad.push(`${f}: ${m[0]}`);
  }
  assert(bad.length === 0, `names a migration runner other than ${ALLOWED}: ${bad.join(', ')}`);
  return `${Object.keys(texts).length} workflow / package files checked`;
}
function callerTexts() {
  const out = {};
  const wf = '.github/workflows';
  for (const f of fs.readdirSync(path.join(ROOT, wf)).filter((x) => /\.ya?ml$/.test(x))) out[`${wf}/${f}`] = fs.readFileSync(path.join(ROOT, wf, f), 'utf8');
  out['package.json'] = JSON.stringify(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts || {});
  return out;
}

const results = [];
let passed = 0;
let failed = 0;
const test = (name, fn) => {
  try { const note = fn(); passed++; results.push(`  PASS  ${name}${note ? ` — ${note}` : ''}`); } catch (e) { failed++; results.push(`  FAIL  ${name}: ${String(e.message || e).slice(0, 400)}`); }
};

const FILES = [...tracked(), ...walk(ROOT)];
const onDisk = (f) => fs.existsSync(path.join(ROOT, f));
test(`Q-1 no migration runner outside ${ALLOWED} (tracked + on disk under scripts/)`, () => ruleQ1(FILES));
test('Q-2 the 11 old runners stay deleted; apply-migration.cjs exists', () => ruleQ2(onDisk));
test('Q-3 no workflow / package.json script calls another runner', () => ruleQ3(callerTexts()));

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'db-quarantine-'));
fs.mkdirSync(path.join(TMP, 'scripts', 'db'), { recursive: true });
fs.writeFileSync(path.join(TMP, 'scripts', 'db', 'apply-migration.cjs'), '// allowed\n');
fs.writeFileSync(path.join(TMP, 'scripts', 'new_apply_helper.cjs'), '// not a runner name\n');
fs.writeFileSync(path.join(TMP, 'scripts', 'apply_migration99.cjs'), '// planted, never run\n');
const controls = [
  ...DELETED.map((f) => [`deleted name back: ${f}`, () => ruleQ1([...FILES, f])]),
  ['hyphen variant', () => ruleQ1([...FILES, 'scripts/apply-migration-63.cjs'])],
  ['capitals + another extension', () => ruleQ1([...FILES, 'scripts/live/Run-Migration.ps1'])],
  ['no separator', () => ruleQ1([...FILES, 'scripts/runmigrations.js'])],
  ['archive folder', () => ruleQ1([...FILES, 'scripts/archive/apply_learning_migrations_64.mjs'])],
  ['untracked file on disk', () => ruleQ1(walk(TMP))],
  ['Q-2: a deleted runner present', () => ruleQ2((f) => f === ALLOWED || f === DELETED[3])],
  ['Q-2: apply-migration.cjs missing', () => ruleQ2(() => false)],
  ['Q-3: a workflow calls an old runner', () => ruleQ3({ 'x.yml': 'run: node scripts/apply_migration57.cjs' })],
  ['Q-3: a package script calls a runner', () => ruleQ3({ 'package.json': '{"db":"node scripts/run-migration.js"}' })],
];
const missed = [];
for (const [name, fn] of controls) { try { fn(); missed.push(name); } catch { /* caught */ } }
const allowedOk = (() => {
  try { ruleQ1(['scripts/db/apply-migration.cjs', 'scripts/new_apply_helper.cjs', 'docs/database/MIGRATION_RUNBOOK.md']); ruleQ3({ 'ok.yml': 'node scripts/db/apply-migration.cjs --dry-run' }); return true; } catch { return false; }
})();
test('N  negative controls: every runner variant is caught; the allowed path is not', () => {
  assert(missed.length === 0, `not caught: ${missed.join(' | ')}`);
  assert(allowedOk, 'the allowed path (or a non-runner name) was refused');
  return `${controls.length}/${controls.length} caught + allowed path accepted`;
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log('DB-SCRIPT-QUARANTINE (offline: file names, workflows and package scripts only; nothing runs, no database)');
for (const r of results) console.log(r);
console.log(`\nDB-SCRIPT-QUARANTINE: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
