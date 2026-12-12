#!/usr/bin/env node
/**
 * CI-SPEED-1 (owner 2026-12-13) — compare one live dispatch with the pinned BEFORE counts (scripts/ci/ci-speed1-gate-pin.json).
 * No network: give it the run log you saved, e.g.
 *   gh run view <run-id> --log > run.log
 *   node scripts/ci/compare-gate-counts.cjs run.log
 * PASS only when every pinned live gate ran, is green, and printed the same passed count as before (or the owner-approved
 * count in expected_changes), and no live gate is new or missing. Prints gate ids and counts only.
 */
const fs = require('fs');
const path = require('path');

const PIN = JSON.parse(fs.readFileSync(path.join(__dirname, 'ci-speed1-gate-pin.json'), 'utf8'));

/** parse run-quiet summary lines: `<job>\t<step>\t<ts> <ID> <STATUS> exit N — passed X/Y` or `passed X line(s)` */
function parseLog(log) {
  const out = {};
  for (const line of log.split('\n')) {
    const m = line.match(/^([^\t]+)\t[^\t]*\t\S+ ([A-Z0-9][A-Z0-9-]+) (PASS|FAIL|WARN)\S* exit (\d+) — passed (\d+)(?:\/(\d+)| line\(s\))/);
    if (!m || m[1] === 'offline') continue;
    (out[m[2]] = out[m[2]] || []).push({ job: m[1], status: m[3], exit: +m[4], passed: +m[5] });
  }
  return out;
}

function compare(rows, pin = PIN) {
  const problems = [];
  let same = 0;
  for (const [id, before] of Object.entries(pin.live)) {
    const runs = rows[id];
    if (!runs) { problems.push(`${id}: did not run`); continue; }
    const want = pin.expected_changes[id] ? pin.expected_changes[id].passed : before && before.passed;
    for (const r of runs) {
      if (r.status !== 'PASS' || r.exit !== 0) problems.push(`${id}: ${r.status} exit ${r.exit}`);
      else if (r.passed !== want) problems.push(`${id}: passed ${r.passed}, pinned ${want}`);
    }
    if (runs.every((r) => r.status === 'PASS' && r.passed === want)) same++;
  }
  return { problems, same };
}

module.exports = { parseLog, compare, PIN };

if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error('usage: node scripts/ci/compare-gate-counts.cjs <saved run log>'); process.exit(2); }
  const { problems, same } = compare(parseLog(fs.readFileSync(file, 'utf8')));
  const n = Object.keys(PIN.live).length;
  for (const p of problems) console.log(`  FAIL  ${p}`);
  console.log(`GATE-COUNTS ${problems.length ? 'FAIL' : 'PASS'} — ${same}/${n} live gates match the pin (before run ${PIN.before_run})`);
  process.exit(problems.length ? 1 : 0);
}
