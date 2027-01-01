#!/usr/bin/env node
/**
 * FS-STRICT gate (CI-HYGIENE-2, owner 1 Jan 2027; backlog GATE-RESOLVER-FLAKE) — offline, temp files only, no network, no DB.
 * scripts/lib/fs-strict.cjs tells "missing" apart from "could not look":
 *   F-1 existsStrict: an existing file → true; a missing file → false; a path under a file (ENOTDIR) → false
 *   F-2 EBUSY / EPERM / EACCES once → exactly one wait of RETRY_MS, then the second answer counts
 *   F-3 the same code twice → an Error naming it ("after one retry"); never false
 *   F-4 any other code (EIO, ELOOP) → that Error at once, no wait, never false
 *   F-5 renameStrict: a real rename works; EPERM once → one retry, renamed; EBUSY twice → its Error; ENOENT → at once
 *   F-6 the two converted sites use it: the AUTH-UX-1 resolver (existsStrict) and the rollback-chain temp-file rename
 *       (renameStrict); each requires the helper
 *   N   negative controls: the helper or a converted site put back to the old behaviour → the matching case fails
 * Run: node scripts/test_fs_strict.cjs
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const HELPER = 'scripts/lib/fs-strict.cjs';
const AUTH_UX1 = 'scripts/test_auth_ux1.cjs';
const RB_CHAIN = 'scripts/db/rollback-chain.cjs';
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const assert = (c, m) => { if (!c) throw new Error(m); };
const mut = (s, a, b) => { if (!s.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 80)}`); return s.split(a).join(b); };
const load = (src) => {
  const m = { exports: {} };
  new Function('module', 'exports', 'require', src)(m, m.exports, require);
  return m.exports;
};
const errOf = (code) => Object.assign(new Error(`fake ${code}`), { code });
/** a fake fs call: throws the listed codes in order, then calls ok() */
const seq = (codes, ok = () => ({})) => { let i = 0; const f = (...a) => { f.calls++; if (i < codes.length) throw errOf(codes[i++]); return ok(...a); }; f.calls = 0; return f; };
const sleeper = () => { const s = (ms) => { s.waits.push(ms); }; s.waits = []; return s; };
const throwsCode = (fn, code, msg) => {
  let e = null;
  try { fn(); } catch (x) { e = x; }
  assert(e, `${msg}: nothing was thrown`);
  assert(e.code === code, `${msg}: code ${e.code}, want ${code}`);
  return e;
};

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-strict-'));
const SRC = read(HELPER);

function caseF1(H) {
  const f = path.join(TMP, 'here.txt');
  fs.writeFileSync(f, 'x');
  assert(H.existsStrict(f) === true, 'an existing file is not found');
  assert(H.existsStrict(path.join(TMP, 'nope.txt')) === false, 'a missing file is not false');
  assert(H.existsStrict(path.join(f, 'under')) === false, 'a path under a file (ENOTDIR) is not false');
}
function caseF2(H) {
  for (const code of ['EBUSY', 'EPERM', 'EACCES']) {
    const st = seq([code]); const sl = sleeper();
    assert(H.existsStrict('/x', { statSync: st, sleep: sl }) === true, `${code} once: the retry's answer is not used`);
    assert(st.calls === 2 && sl.waits.length === 1 && sl.waits[0] === H.RETRY_MS, `${code} once: ${st.calls} call(s), waits ${JSON.stringify(sl.waits)}`);
    const gone = seq([code, 'ENOENT']);
    assert(H.existsStrict('/x', { statSync: gone, sleep: sleeper() }) === false, `${code} then ENOENT is not false`);
  }
}
function caseF3(H) {
  for (const code of ['EBUSY', 'EPERM', 'EACCES']) {
    const st = seq([code, code]);
    const e = throwsCode(() => H.existsStrict('/x', { statSync: st, sleep: sleeper() }), code, `${code} twice`);
    assert(/after one retry/.test(e.message) && st.calls === 2, `${code} twice: ${st.calls} call(s), message "${e.message}"`);
  }
}
function caseF4(H) {
  for (const code of ['EIO', 'ELOOP']) {
    const st = seq([code]); const sl = sleeper();
    throwsCode(() => H.existsStrict('/x', { statSync: st, sleep: sl }), code, code);
    assert(st.calls === 1 && sl.waits.length === 0, `${code}: retried (${st.calls} calls)`);
  }
}
function caseF5(H) {
  const a = path.join(TMP, 'a.tmp'); const b = path.join(TMP, 'b.sql');
  fs.writeFileSync(a, 'new');
  H.renameStrict(a, b);
  assert(!fs.existsSync(a) && fs.readFileSync(b, 'utf8') === 'new', 'a real rename did not happen');
  const once = seq(['EPERM']); const sl = sleeper();
  H.renameStrict('/f', '/t', { renameSync: once, sleep: sl });
  assert(once.calls === 2 && sl.waits.length === 1, `EPERM once: ${once.calls} call(s)`);
  const twice = seq(['EBUSY', 'EBUSY']);
  throwsCode(() => H.renameStrict('/f', '/t', { renameSync: twice, sleep: sleeper() }), 'EBUSY', 'rename EBUSY twice');
  const missing = seq(['ENOENT']); const sl2 = sleeper();
  throwsCode(() => H.renameStrict('/f', '/t', { renameSync: missing, sleep: sl2 }), 'ENOENT', 'rename ENOENT');
  assert(missing.calls === 1 && sl2.waits.length === 0, 'rename ENOENT was retried');
}
function caseF6(src = { [AUTH_UX1]: read(AUTH_UX1), [RB_CHAIN]: read(RB_CHAIN) }) {
  const a = src[AUTH_UX1];
  assert(a.includes("const { existsStrict } = require('./lib/fs-strict.cjs');"), 'AUTH-UX-1 does not require the helper');
  assert(a.includes('.find((c) => existsStrict(path.join(ROOT, c)));') && !/\.find\(\(c\) => fs\.existsSync\(/.test(a), 'the AUTH-UX-1 resolver does not use existsStrict');
  const r = src[RB_CHAIN];
  assert(r.includes("const { renameStrict } = require('../lib/fs-strict.cjs');"), 'rollback-chain does not require the helper');
  assert(r.includes('    renameStrict(tmp, path.join(dir, w.file));') && !/fs\.renameSync\(/.test(r), 'the rollback-chain temp-file rename does not use renameStrict');
}

const results = [];
let passed = 0;
let failed = 0;
const test = (name, fn) => {
  try { const note = fn(); passed++; results.push(`  PASS  ${name}${note ? ` — ${note}` : ''}`); } catch (e) { failed++; results.push(`  FAIL  ${name}: ${String(e.message || e).slice(0, 300)}`); }
};

const H = require(path.join(ROOT, HELPER));
test('F-1 existsStrict: existing → true, missing (ENOENT / ENOTDIR) → false', () => caseF1(H));
test('F-2 EBUSY / EPERM / EACCES once → one wait, the retry answers', () => caseF2(H));
test('F-3 the same code twice → its Error, never false', () => caseF3(H));
test('F-4 other codes (EIO, ELOOP) → their Error at once, no retry', () => caseF4(H));
test('F-5 renameStrict: real rename, one retry on EPERM, EBUSY twice → Error, ENOENT at once', () => caseF5(H));
test('F-6 the AUTH-UX-1 resolver and the rollback-chain rename use the helper', () => caseF6());

const controls = [
  ['existsSync behaviour (every error = missing)', caseF3, () => load(mut(SRC, '      if (e && MISSING.has(e.code)) return false;\n      throw e;', '      return false;'))],
  ['other codes = missing', caseF4, () => load(mut(SRC, "const MISSING = new Set(['ENOENT', 'ENOTDIR']);", "const MISSING = new Set(['ENOENT', 'ENOTDIR', 'EIO', 'ELOOP']);"))],
  ['no retry', caseF2, () => load(mut(SRC, '    if (!e || !TRANSIENT.has(e.code)) throw fsError(e, what, false);', '    throw fsError(e, what, false);'))],
  ['rename errors swallowed', caseF5, () => load(mut(SRC, '(d.renameSync || fs.renameSync)(from, to);', 'try { (d.renameSync || fs.renameSync)(from, to); } catch { /* */ }'))],
  ['AUTH-UX-1 back on fs.existsSync', () => caseF6({ [AUTH_UX1]: mut(read(AUTH_UX1), '.find((c) => existsStrict(path.join(ROOT, c)));', '.find((c) => fs.existsSync(path.join(ROOT, c)));'), [RB_CHAIN]: read(RB_CHAIN) }), null],
  ['rollback-chain back on fs.renameSync', () => caseF6({ [AUTH_UX1]: read(AUTH_UX1), [RB_CHAIN]: mut(read(RB_CHAIN), '    renameStrict(tmp, path.join(dir, w.file));', '    fs.renameSync(tmp, path.join(dir, w.file));') }), null],
];
const missed = [];
for (const [name, c, mk] of controls) {
  let M = null;
  try { if (mk) M = mk(); } catch (e) { missed.push(`${name} (mutation failed: ${e.message})`); continue; }
  try { c(M); missed.push(name); } catch { /* caught: the case failed on the broken variant */ }
}
test('N  negative controls: each old behaviour is caught', () => { assert(missed.length === 0, `not caught: ${missed.join(' | ')}`); return `${controls.length}/${controls.length} broken variants caught`; });

fs.rmSync(TMP, { recursive: true, force: true });
console.log('FS-STRICT (offline: temp files + fake fs calls, no network, no database)');
for (const r of results) console.log(r);
console.log(`\nFS-STRICT: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
