#!/usr/bin/env node
/**
 * ROLLBACK-CHAIN-PROBE-SAFE gate (owner, 2026-12-20 / 12-21, priority HIGH) — `rollback-chain.cjs --probe` rewrote
 * `-- ROLLBACK-CHAIN:` lines in UNRELATED rollback files twice (20 Dec: lost its connection mid-run and still wrote
 * ALL-LATER into 20 files; 21 Dec: downgraded PROVEN chains in 079 / 115 / 138 / 154 / 169 on a partial local copy).
 * Offline: temp copies of fixture rollback files in os.tmpdir() and a FAKE pg-like client — no database, the real
 * docs/database/rollback/ files are never opened for writing.
 *   P   --write=<n> changes exactly n's header line (old → new printed BEFORE the write); --write --only=<n> the same
 *   A   a probe whose results would change OTHER headers (a new chain, a PROVEN line → ALL-LATER) → only n changes,
 *       every other file byte-identical
 *   B   a bare --write is refused (exit 1, never connects, nothing written) — at the CLI, in planWrites and in probe
 *   C   the connection dies mid-probe (plain error + error event; a server shutdown 57P01; a rollback error that hides a
 *       dead connection) → exit 1, nothing written, also without --write
 *   D   a PROVEN line ("none" or a list) would become ALL-LATER → refused, file unchanged
 *   E   default run (no --write) writes nothing, prints what it WOULD change
 *   U   target names (n, n_rollback.sql, the migration file), --check unchanged as the default mode
 *   N   negative controls: rollback-chain.cjs with one safety removed → the matching case above fails
 * Run: node scripts/ci/test_rollback_chain_probe_safe.cjs
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const DB_DIR = path.join(ROOT, 'scripts/db');
const SRC_PATH = path.join(DB_DIR, 'rollback-chain.cjs');
const SRC = fs.readFileSync(SRC_PATH, 'utf8');
const RC = require(SRC_PATH);

let failed = 0;
let passed = 0;
const results = [];
const assert = (c, m) => { if (!c) throw new Error(m); };
async function test(name, fn) {
  try { const d = await fn(); passed++; results.push(`  PASS  ${name}${d ? ` — ${d}` : ''}`); } catch (e) { failed++; results.push(`  FAIL  ${name}\n        ${String(e.message).split('\n').join('\n        ')}`); }
}

/** rollback-chain.cjs loaded from (possibly mutated) source, its requires resolved from scripts/db */
const load = (src) => {
  const m = { exports: {} };
  const req = (p) => require(p.startsWith('.') ? path.join(DB_DIR, p) : p);
  new Function('module', 'exports', 'require', '__dirname', '__filename', src.replace(/^#![^\n]*\n/, '').replace(/if \(require\.main === module\)[\s\S]*?\n\}\n/, ''))(m, m.exports, req, DB_DIR, SRC_PATH);
  return m.exports;
};
const mut = (s, a, b) => { if (!s.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 90)}`); return s.split(a).join(b); };

// ---------- fixtures: temp rollback dirs + a fake client ----------
const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-probe-safe-'));
let dirN = 0;
const NONE = '-- ROLLBACK-CHAIN: run first: none';
/** a temp dir with NNN_rollback.sql files: headers = { '101': '<ROLLBACK-CHAIN line>' }; 102 uses CRLF */
function fixture(headers) {
  const dir = path.join(TMP_ROOT, `d${++dirN}`);
  fs.mkdirSync(dir);
  for (const [n, line] of Object.entries(headers)) {
    const eol = n === '102' ? '\r\n' : '\n';
    fs.writeFileSync(path.join(dir, `${n}_rollback.sql`), [`-- Rollback for migration ${n} (fixture)`, line, `SELECT 'R${n}';`, ''].join(eol));
  }
  return dir;
}
const snap = (dir) => Object.fromEntries(fs.readdirSync(dir).sort().map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
const changed = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((f) => a[f] !== b[f]);
const dbErr = (code, message, severity = 'ERROR') => Object.assign(new Error(message), { code, severity });

/**
 * A pg-like client. Rollback NNN (its `SELECT 'RNNN'`) fails with a SQL error (2BP01) unless every rollback in
 * deps[NNN] ran earlier in the same transaction; alwaysFail ones never run. die: { at: <query no.>, kind } breaks it:
 *   'conn'     → a plain Error + an 'error' event (what pg does when the server goes away)
 *   'shutdown' → a FATAL 57P01 server error (admin shutdown)
 *   'hidden'   → that query fails with an ordinary 2BP01 SQL error, but the connection is gone afterwards (no event)
 */
function fakeClient({ deps = {}, alwaysFail = [], die = null } = {}) {
  const listeners = {};
  let ran = [];
  let up = false;
  const fc = {
    connects: 0,
    queries: 0,
    on(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
    async connect() { fc.connects++; up = true; },
    async end() { up = false; },
    async query(sql) {
      fc.queries++;
      if (!up) throw new Error('Client was closed and is not queryable');
      if (die && fc.queries >= die.at) {
        up = false;
        if (die.kind === 'conn') { const e = new Error('Connection terminated unexpectedly'); (listeners.error || []).forEach((f) => f(e)); throw e; }
        if (die.kind === 'shutdown') throw dbErr('57P01', 'terminating connection due to administrator command', 'FATAL');
        if (die.kind === 'hidden') throw dbErr('2BP01', 'cannot drop function: other objects depend on it');
      }
      if (/^BEGIN\b/.test(sql) || sql === 'ROLLBACK') { ran = []; return { rows: [] }; }
      const m = sql.match(/SELECT 'R(\d{3})';/);
      if (m) {
        const id = m[1];
        if (alwaysFail.includes(id) || (deps[id] || []).some((d) => !ran.includes(d))) throw dbErr('2BP01', `cannot drop function f_${id}: other objects depend on it`);
        ran.push(id);
      }
      return { rows: [] };
    },
  };
  return fc;
}
/** runs main(argv) of module M on dir with client → { code, log } */
async function run(M, argv, dir, client) {
  const log = [];
  const code = await M.main(argv, { dir, client, log: (s) => log.push(String(s)) });
  return { code, log };
}
const PORT = '--local=54329'; // never used: an injected client replaces pg (no connection is ever opened)

// scenario builders (also used by the negative controls with a mutated module)
// 101 and 102 newly need 103; 104 (later) cannot run on this copy and has a PROVEN "none" line (the 21 Dec downgrade)
const baseHeaders = () => ({ 101: NONE, 102: NONE, 103: NONE, 104: NONE });
const baseClient = (extra = {}) => fakeClient({ deps: { 101: ['103'], 102: ['103'] }, alwaysFail: ['104'], ...extra });

async function caseP(M, argv = [PORT, '--probe', '--write=101']) {
  const dir = fixture(baseHeaders());
  const before = snap(dir);
  const { code, log } = await run(M, argv, dir, baseClient());
  const after = snap(dir);
  assert(code === 0, `exit ${code}: ${log.slice(-3).join(' | ')}`);
  assert(after['101_rollback.sql'].split('\n')[1] === '-- ROLLBACK-CHAIN: run first: 103_rollback.sql', `101 header is "${after['101_rollback.sql'].split('\n')[1]}"`);
  const diff = changed(before, after);
  assert(diff.length === 1 && diff[0] === '101_rollback.sql', `changed: ${diff.join(', ') || 'none'}`);
  const iChange = log.findIndex((l) => l.startsWith(`CHANGE 101_rollback.sql: ${NONE} → -- ROLLBACK-CHAIN: run first: 103_rollback.sql`));
  const iWritten = log.findIndex((l) => l.startsWith('WRITTEN 1 file: 101_rollback.sql'));
  assert(iChange >= 0 && iWritten > iChange, `old → new not listed before the write (CHANGE at ${iChange}, WRITTEN at ${iWritten})`);
  return { before, after, log };
}
async function caseA(M) {
  const { before, after, log } = await caseP(M, [PORT, '--probe', '--write', '--only=101']);
  assert(log.some((l) => l.startsWith('NOT WRITTEN (not the named file) 102_rollback.sql')), '102 had no pending change — the case does not test anything');
  assert(log.some((l) => l.startsWith('NOT WRITTEN (not the named file) 104_rollback.sql') && l.includes('[downgrade')), '104 had no pending downgrade');
  for (const f of ['102_rollback.sql', '103_rollback.sql', '104_rollback.sql']) assert(before[f] === after[f], `${f} changed`);
  return '102 (new chain) and 104 (PROVEN → ALL-LATER) left byte-identical; 102 keeps its CRLF';
}
async function caseB(M) {
  const out = [];
  for (const argv of [[PORT, '--probe', '--write'], [PORT, '--probe', '--write='], [PORT, '--probe', '--write=101,102'], [PORT, '--probe', '--write=101', '--only=102'], [PORT, '--probe', '--write=101', '--write=102'], ['--write=101'], ['--check', '--write']]) {
    const dir = fixture(baseHeaders());
    const before = snap(dir);
    const fc = baseClient();
    const { code, log } = await run(M, argv, dir, fc);
    assert(code !== 0, `${argv.join(' ')}: exit 0`);
    assert(fc.connects === 0, `${argv.join(' ')}: connected`);
    assert(changed(before, snap(dir)).length === 0, `${argv.join(' ')}: wrote`);
    assert(log.some((l) => l.startsWith('REFUSED')), `${argv.join(' ')}: no REFUSED line`);
    out.push(argv.slice(1).join(' '));
  }
  // the inner layers refuse on their own too
  const p = M.planWrites({ '101_rollback.sql': '-- ROLLBACK-CHAIN: run first: 103_rollback.sql' }, { '101_rollback.sql': NONE }, { write: true });
  assert(p.refused && p.writes.length === 0, 'planWrites accepted a bare write');
  const dir = fixture(baseHeaders());
  const before = snap(dir);
  const fc = baseClient();
  const log = [];
  const ok = await M.probe({ dir, client: fc, write: true, target: null, log: (s) => log.push(s) });
  assert(ok === false && fc.connects === 0 && changed(before, snap(dir)).length === 0, 'probe() accepted a bare write');
  return `${out.length} CLI forms refused before connecting; planWrites + probe() refuse too`;
}
async function caseC(M) {
  const out = [];
  for (const kind of ['conn', 'shutdown', 'hidden']) {
    for (const at of [4, 9]) {
      for (const argv of [[PORT, '--probe', '--write=101'], [PORT, '--probe']]) {
        const dir = fixture(baseHeaders());
        const before = snap(dir);
        const { code, log } = await run(M, argv, dir, baseClient({ die: { at, kind } }));
        const tag = `${kind}@${at} ${argv.slice(2).join(' ') || '(read-only)'}`;
        assert(code !== 0, `${tag}: exit 0 after the connection died (${log.slice(-2).join(' | ')})`);
        assert(changed(before, snap(dir)).length === 0, `${tag}: a rollback file changed`);
        assert(log.some((l) => /probe aborted \(fail closed, NOTHING written\)/.test(l)), `${tag}: no fail-closed line`);
        assert(!log.some((l) => /^(CHANGE|WRITTEN|WOULD CHANGE|READ-ONLY)/.test(l)), `${tag}: a plan was printed after the failure`);
      }
    }
    out.push(kind);
  }
  return `${out.join(', ')} × 2 points × (write, read-only): exit 1, 0 files changed`;
}
async function caseD(M) {
  // the named file itself: a PROVEN list → ALL-LATER (101 cannot run on this copy)
  const PROVEN = '-- ROLLBACK-CHAIN: run first: 103_rollback.sql';
  const dir = fixture({ 101: PROVEN, 103: NONE });
  const before = snap(dir);
  const { code, log } = await run(M, [PORT, '--probe', '--write=101'], dir, fakeClient({ alwaysFail: ['101'] }));
  assert(code !== 0, 'exit 0 — the downgrade was not refused');
  assert(changed(before, snap(dir)).length === 0, '101 changed');
  assert(log.some((l) => l.startsWith('REFUSED 101_rollback.sql: would downgrade its PROVEN line')), 'no downgrade REFUSED line');
  // "none" is PROVEN too
  const p = M.planWrites({ '103_rollback.sql': '-- ROLLBACK-CHAIN: run first: ALL-LATER (not provable on a local copy: fails with x)' }, { '103_rollback.sql': NONE }, { write: true, target: '103_rollback.sql' });
  assert(p.refused && p.writes.length === 0, 'planWrites wrote a none → ALL-LATER downgrade');
  // an upgrade / a different proven chain is allowed
  const q = M.planWrites({ '103_rollback.sql': '-- ROLLBACK-CHAIN: run first: 104_rollback.sql' }, { '103_rollback.sql': '-- ROLLBACK-CHAIN: run first: ALL-LATER (not provable on a local copy: fails with x)' }, { write: true, target: '103_rollback.sql' });
  assert(!q.refused && q.writes.length === 1, 'planWrites refused ALL-LATER → proven');
  return 'list → ALL-LATER and none → ALL-LATER refused; ALL-LATER → proven allowed';
}
async function caseE(M) {
  const dir = fixture(baseHeaders());
  const before = snap(dir);
  const { code, log } = await run(M, [PORT, '--probe'], dir, baseClient());
  assert(code === 0, `exit ${code}`);
  assert(changed(before, snap(dir)).length === 0, 'a file changed');
  const would = log.filter((l) => l.startsWith('WOULD CHANGE'));
  assert(would.length === 3, `${would.length} WOULD CHANGE lines (expected 101, 102, 104)`);
  assert(log.some((l) => l.startsWith('READ-ONLY: 4 file(s) probed, 3 header line(s) would change; nothing written')), 'no READ-ONLY summary');
  const o = await run(M, [PORT, '--probe', '--only=103'], fixture(baseHeaders()), baseClient());
  assert(o.code === 0 && o.log.some((l) => l.startsWith('READ-ONLY: 2 file(s) probed')), '--only=103 did not limit the probe to 103 + later');
  return `${would.length} WOULD CHANGE lines, 0 files written; --only narrows to n + later`;
}

(async () => {
  await test('P  --write=<n> changes only n\'s header, old → new printed first', async () => { await caseP(RC); return '101: none → 103_rollback.sql'; });
  await test('A  other files\' pending changes are never written', () => caseA(RC));
  await test('B  a bare --write is refused, nothing connects or changes', () => caseB(RC));
  await test('C  the connection dies mid-probe → exit 1, nothing written', () => caseC(RC));
  await test('D  a PROVEN line is never downgraded to ALL-LATER', () => caseD(RC));
  await test('E  the default run is read-only', () => caseE(RC));
  await test('U  target names, modes, error classes', () => {
    for (const v of ['180', '180_rollback.sql', 'docs/database/rollback/180_rollback.sql', '20261220000180_rbac_rb.sql', 'supabase\\migrations\\20261220000180_rbac_rb.sql']) assert(RC.targetFile(v) === '180_rollback.sql', `${v} → ${RC.targetFile(v)}`);
    for (const v of ['', '180,181', '1800', 'abc', '180 181', '2026122000180_x.sql']) assert(RC.targetFile(v) === null, `${v} accepted`);
    assert(RC.parseArgs(['--check']).mode === 'check' && RC.parseArgs([]).mode === 'check', '--check / no args is not the check mode');
    const r = RC.parseArgs(['--probe', PORT]);
    assert(r.mode === 'probe' && r.write === false && r.target === null && r.port === '54329', 'read-only probe args');
    const w = RC.parseArgs(['--probe', PORT, '--write', '--only=20261220000180_rbac_rb.sql']);
    assert(w.write === true && w.target === '180_rollback.sql', '--write --only=<migration>');
    assert(RC.isRollbackError(dbErr('2BP01', 'x')) && RC.isRollbackError(dbErr('P0001', 'ROLLBACK_154')), 'a rollback SQL error is not recognised');
    for (const e of [new Error('Connection terminated unexpectedly'), Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }), Object.assign(new Error('EPIPE'), { code: 'EPIPE' }), dbErr('57P01', 'x', 'FATAL'), dbErr('08006', 'x'), dbErr('57014', 'canceling statement due to statement timeout'), dbErr('55P03', 'lock timeout'), dbErr('25P02', 'current transaction is aborted')]) assert(!RC.isRollbackError(e), `${e.code || e.message} counted as a rollback result`);
    return '5 name forms, 6 bad names, 8 fatal error kinds';
  });

  // N: each safety removed from rollback-chain.cjs → the matching case must fail
  const controls = [
    ['downgrade guard removed', caseD, (s) => mut(s, '  if (ch.downgrade) {', '  if (false) {')],
    ['writes another file than the named one', caseA, (s) => mut(s, 'const ch = changes.find((c) => c.file === t);', 'const ch = changes.filter((c) => !c.downgrade).pop();')],
    // the pre-fix behaviour: every error = "this order fails", no liveness check, connection events ignored
    ['connection errors counted as rollback results', caseC, (s) => [
      ["return !!e && typeof e.severity === 'string' &&", "return true || !!e && typeof e.severity === 'string' &&"],
      ["try { await c.query('select 1'); } catch (e2) {", 'try { void 0; } catch (e2) {'],
      ["c.on('error', (e) => { dead = dead || e || new Error('client error'); });", "c.on('error', () => {});"],
      ["c.on('end', () => { if (probing) dead = dead || new Error('connection ended'); });", "c.on('end', () => {});"],
    ].reduce((x, [a, b]) => mut(x, a, b), s)],
    ['bare --write allowed (every layer)', caseB, (s) => mut(mut(mut(s, "  if (write && !target) return { error:", '  if (false) return { error:'), "  if (!t) return out('a bare --write", "  if (false) return out('a bare --write"), "  if (write && !target) { log('REFUSED a bare --write", "  if (false) { log('REFUSED a bare --write")],
    ['default run writes', caseE, (s) => mut(s, '  const write = w.length === 1;', "  const write = w.length === 1 || !!target || argv.includes('--probe');\n  if (write && !target) return { mode: 'probe', port, write, target: '101_rollback.sql' };")],
  ];
  const missed = [];
  for (const [name, c, m] of controls) {
    let M;
    try { M = load(m(SRC)); } catch (e) { missed.push(`${name} (mutation failed: ${e.message})`); continue; }
    try { await c(M); missed.push(name); } catch { /* caught — the case failed on the broken variant */ }
  }
  await test('N  negative controls: each removed safety is caught', () => { assert(missed.length === 0, `not caught: ${missed.join(' | ')}`); return `${controls.length}/${controls.length} broken variants caught`; });

  fs.rmSync(TMP_ROOT, { recursive: true, force: true });
  console.log('ROLLBACK-CHAIN-PROBE-SAFE (offline: temp copies + a fake client, no database)');
  for (const r of results) console.log(r);
  console.log(`\nROLLBACK-CHAIN-PROBE-SAFE: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log(`  FAIL  ROLLBACK-CHAIN-PROBE-SAFE crashed: ${e && e.stack}`); console.log('\nROLLBACK-CHAIN-PROBE-SAFE: 0/1 passed'); process.exit(1); });
