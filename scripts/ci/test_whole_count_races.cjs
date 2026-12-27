#!/usr/bin/env node
/**
 * WHOLE-COUNT-RACES (owner, 2026-12-27 — CI-HYGIENE-1 item 1): the HIGH gates no longer compare counts that a parallel
 * CI job can change.
 *   static (CI offline list; reads the gate sources, no DB):
 *   W-1 RLS (scripts/test_sec_hotfix4_rls.cjs): each table's P-2 / P-3 block begins REPEATABLE READ (one snapshot for
 *       total / anon / student / staff), P-2 asserts the snapshot guard, and the guard refuses read committed
 *   W-2 SECDEF-S2-1 (scripts/test_secdef_s2_1.cjs): the snapshot counts only the room's own rows (coin_ledger /
 *       gamification_events source_id = room, activity resource_slug 'quiz-battle-<room>'), never user_id = ANY(QA
 *       users); S-2 carries the three controls; failures print before → after numbers
 *   W-3 LESSON-PERF-B3-LIVE: own rows only (QA student x QA lesson); delete retries wait; L-4 prints start → before
 *       cleanup → end
 *   W-4 negative controls: each W check fails on the old source form (whole-user counts, no isolation, no guard, no wait)
 *   --local-pg (local only, never in CI: needs C:\pg17-local; an EMPTY throwaway cluster in a temp dir, 127.0.0.1, a
 *   random port, no backup data; stopped and deleted at the end):
 *   L-1 the race is real: at READ COMMITTED a row another connection commits between two counts changes the second
 *       count (the old RLS P-2 / P-3 compare would trip)
 *   L-2 the fix holds: inside safeBegin({ isolation: 'REPEATABLE READ' }) the same commit changes neither count, while
 *       the gate's own write inside its transaction is still seen (a leak is still caught)
 *   L-3 own rows (SECDEF-S2-1 / Z-1 pattern): another connection's committed row for the same user does not change the
 *       room's own count; a committed row with the room's source does
 */
require('../db/safe-net.cjs'); // SAFE-NET (the --local-pg part connects; 127.0.0.1 only)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0;
let total = 0;
const chk = (id, cond, info) => {
  total++;
  if (cond) pass++;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${id}${cond ? '' : ` — ${String(info ?? '').slice(0, 500)}`}`);
};

/** W-1 verdict on the RLS source */
function w1(src) {
  const bad = [];
  if (!/for \(const t of TABLES\) \{\s*\n\s*await safeBegin\(c, \{ isolation: 'REPEATABLE READ' \}\)/.test(src)) bad.push('the per-table block does not begin REPEATABLE READ');
  if (!/const snapshotGuard = \(iso\) => iso === 'repeatable read' \|\| iso === 'serializable';/.test(src)) bad.push('no snapshot guard');
  if (!/results\.filter\(\(r\) => !snapshotGuard\(r\.iso\)\)/.test(src) || !/!snapshotGuard\('read committed'\)/.test(src)) bad.push('P-2 does not assert the guard (with its control)');
  if (!/current_setting\('transaction_isolation'\)/.test(src)) bad.push('the isolation is not read back');
  return bad;
}
/** W-2 verdict on the SECDEF-S2-1 source */
function w2(src) {
  const bad = [];
  const snap = (/const snapshot = async \(\) => JSON\.stringify\(await q\(`([\s\S]*?)`/.exec(src) || [])[1] || '';
  if (!snap) bad.push('snapshot() not found');
  if (/user_id = ANY/.test(snap.replace(/user_battle_stats s WHERE s\.user_id = ANY\(\$2\)/, ''))) bad.push('snapshot still counts whole QA users');
  if (!/coin_ledger WHERE source_id = \$1/.test(snap) || !/gamification_events WHERE source_id = \$1/.test(snap) || !/resource_slug = 'quiz-battle-' \|\| \$1::text/.test(snap)) bad.push('own-room counts missing');
  if (!/oldWouldTrip/.test(src) || !/a leaked own coin \/ gamification row/.test(src) || !/a leaked own activity row/.test(src)) bad.push('S-2 controls missing');
  if (!/rows changed after a refused call: \$\{countsDiff\(before, after\)\}/.test(src)) bad.push('the FAIL line does not print before → after');
  return bad;
}
/** W-3 verdict on the LESSON-PERF-B3 source */
function w3(src) {
  const bad = [];
  if (!/where user_id = \$1 and document_id = \$2/.test(src)) bad.push('counts are not own rows');
  if (!/if \(i > 1\) await new Promise\(\(r\) => setTimeout\(r, \(i - 1\) \* 3000\)\)/.test(src)) bad.push('delete retries do not wait');
  if (!/start \$\{fmtRows\(s\.studentRows\)\} → before cleanup/.test(src)) bad.push('L-4 does not print start → before cleanup → end');
  return bad;
}

const RLS = read('scripts/test_sec_hotfix4_rls.cjs');
const S21 = read('scripts/test_secdef_s2_1.cjs');
const B3 = read('scripts/live/test_lesson_perf_b3.cjs');
chk('W-1 RLS: one REPEATABLE READ snapshot per table, guard asserted in P-2', w1(RLS).length === 0, w1(RLS).join('; '));
chk('W-2 SECDEF-S2-1: own-room counts, S-2 controls, before → after in the FAIL line', w2(S21).length === 0, w2(S21).join('; '));
chk('W-3 LESSON-PERF-B3: own rows, waiting delete retries, start → before cleanup → end', w3(B3).length === 0, w3(B3).join('; '));
const ncs = [
  ['RLS without the isolation', w1(RLS.replace("await safeBegin(c, { isolation: 'REPEATABLE READ' }); // WHOLE", 'await safeBegin(c); // WHOLE'))],
  ['RLS without the guard assert', w1(RLS.replace('!snapshotGuard(\'read committed\')', 'true'))],
  ['S2-1 back to whole-user counts', w2(S21.replace('coin_ledger WHERE source_id = $1) coins', 'coin_ledger WHERE user_id = ANY($2)) coins'))],
  ['S2-1 without the FAIL numbers', w2(S21.replace('rows changed after a refused call: ${countsDiff(before, after)}', 'rows changed after a refused call'))],
  ['B3 retrying at once', w3(B3.replace('if (i > 1) await new Promise((r) => setTimeout(r, (i - 1) * 3000));', ''))],
];
const missed = ncs.filter(([, bad]) => bad.length === 0).map(([l]) => l);
chk(`W-4 negative controls: ${ncs.length - missed.length}/${ncs.length} old forms caught`, missed.length === 0, `missed: ${missed.join(', ')}`);

async function localPg() {
  const BIN = 'C:/pg17-local/pgsql/bin';
  if (!fs.existsSync(path.join(BIN, 'initdb.exe'))) { chk('L-0 local PostgreSQL 17 binaries present', false, BIN); return; }
  const { Client } = require('pg');
  const { safeBegin } = require(path.join(ROOT, 'scripts', 'db', 'live-safety.cjs'));
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'wcr-pg-'));
  const port = 55000 + Math.floor(Math.random() * 900);
  const run = (exe, args) => spawnSync(path.join(BIN, exe), args, { encoding: 'utf8', timeout: 120000 });
  const init = run('initdb.exe', ['-D', path.join(data, 'db'), '-U', 'postgres', '-A', 'trust', '--no-instructions', '-E', 'UTF8']);
  if (init.status !== 0) { chk('L-0 throwaway cluster created', false, init.stderr); return; }
  const start = run('pg_ctl.exe', ['-D', path.join(data, 'db'), '-o', `-p ${port} -c listen_addresses=127.0.0.1`, '-l', path.join(data, 'log.txt'), '-w', 'start']);
  if (start.status !== 0) { chk('L-0 throwaway cluster started on 127.0.0.1', false, start.stderr || start.stdout); return; }
  const conn = () => { const c = new Client({ host: '127.0.0.1', port, user: 'postgres', database: 'postgres' }); c.on('error', () => {}); return c; };
  const gate = conn(); const other = conn();
  try {
    await gate.connect(); await other.connect();
    await gate.query('CREATE TABLE t (id serial primary key, user_id int, source int)');
    await gate.query('INSERT INTO t (user_id, source) VALUES (1, 100), (1, 100), (2, 200)');
    const n = async (sql = 'SELECT count(*)::int n FROM t') => (await gate.query(sql)).rows[0].n;
    // L-1 read committed: the race is real
    await safeBegin(gate); // default READ COMMITTED (the old form)
    const a1 = await n();
    await other.query('INSERT INTO t (user_id, source) VALUES (1, 999)'); // another gate's committed row
    const b1 = await n();
    await gate.query('ROLLBACK');
    chk(`L-1 READ COMMITTED: another connection's commit changes the second count (${a1} → ${b1}; the old compare trips)`, b1 === a1 + 1, `${a1} → ${b1}`);
    // L-2 repeatable read: one snapshot; own writes still seen
    await safeBegin(gate, { isolation: 'REPEATABLE READ' });
    const a2 = await n();
    await other.query('INSERT INTO t (user_id, source) VALUES (1, 999)');
    const b2 = await n();
    await gate.query('INSERT INTO t (user_id, source) VALUES (1, 100)'); // the gate's own leak, inside its transaction
    const c2 = await n();
    const iso = (await gate.query("SELECT current_setting('transaction_isolation') v")).rows[0].v;
    await gate.query('ROLLBACK');
    chk(`L-2 REPEATABLE READ (safeBegin): the same commit changes nothing (${a2} → ${b2}), the gate's own write is still seen (→ ${c2}), isolation "${iso}"`, b2 === a2 && c2 === a2 + 1 && iso === 'repeatable read', `${a2} → ${b2} → ${c2} ${iso}`);
    // L-3 own rows
    const own = 'SELECT count(*)::int n FROM t WHERE source = 100';
    const whole = 'SELECT count(*)::int n FROM t WHERE user_id = 1';
    const o1 = await n(own); const w1n = await n(whole);
    await other.query('INSERT INTO t (user_id, source) VALUES (1, 555)');
    const o2 = await n(own); const w2n = await n(whole);
    await other.query('INSERT INTO t (user_id, source) VALUES (1, 100)');
    const o3 = await n(own);
    chk(`L-3 own rows: another gate's committed row for the same user leaves the own count (${o1} → ${o2}; whole-user ${w1n} → ${w2n} would trip); a committed own-source row moves it (→ ${o3})`, o2 === o1 && w2n === w1n + 1 && o3 === o1 + 1, `${o1} ${o2} ${o3} / ${w1n} ${w2n}`);
  } catch (e) {
    chk('L-x local run', false, e.message);
  } finally {
    await gate.end().catch(() => {}); await other.end().catch(() => {});
    run('pg_ctl.exe', ['-D', path.join(data, 'db'), '-m', 'immediate', '-w', 'stop']);
    fs.rmSync(data, { recursive: true, force: true });
  }
}

(async () => {
  if (process.argv.includes('--local-pg')) await localPg();
  console.log(`WHOLE-COUNT-RACES: ${pass}/${total} passed`);
  process.exit(pass === total ? 0 : 1);
})();
