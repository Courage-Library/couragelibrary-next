#!/usr/bin/env node
/**
 * OFFLINE-LOCAL-1 (owner process fix, 2026-11-03): run EXACTLY the CI offline gate list, parsed from the workflow —
 * the "Offline gates" step of .github/workflows/ci-gates.yml — locally, before every push. No name-based skipping, no
 * hand-kept list: what CI runs is what runs here (TSC and LINT included). A gate line that does not parse fails the run
 * (fail closed). Stage new files first (several gates scan tracked files only).
 *   node scripts/ci/run-offline-local.cjs            → one line per gate, then a summary; exit 1 on any failure
 *   node scripts/ci/run-offline-local.cjs --list     → print the parsed list only
 *   --log-dir <d>   where failing gates' full output goes (default ~/cl-gate-logs/offline-<UTC time>, outside the repo)
 *   --workflow <f>  parse another workflow file (offline test only)
 * OFFLINE-LOG-DETAIL (owner, 2026-12-26 — part of GATE-LOG-ALWAYS): a FAILING gate's whole output (stdout + stderr,
 * through SAFE-NET mask()) is kept in <log dir>/<GATE-ID>.log, and its console line shows every FAIL line WITH the 2
 * lines after it (several gates print the reason on the next line, e.g. SEC1C's page and outcome), so a security-gate
 * failure can be explained without a rerun. A passing gate keeps nothing.
 * Background: COURSE-UX-1 push CI 41625360184 failed LIVE-LOCK-SWEEP, which a local run had skipped by name.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const os = require('os');
const argVal = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : undefined; };
const WF = argVal('--workflow') ? path.resolve(argVal('--workflow')) : path.join(ROOT, '.github', 'workflows', 'ci-gates.yml');
const LOG_DIR = path.resolve(argVal('--log-dir') || path.join(os.homedir(), 'cl-gate-logs', `offline-${new Date().toISOString().replace(/[:.]/g, '-')}`));

/** OFFLINE-LOG-DETAIL (pure): each FAIL / Error line with the 2 lines after it; at most 4 groups, 200 chars a line. */
function failDetail(out, after = 2, groups = 4) {
  const lines = String(out || '').split(/\r?\n/);
  const res = [];
  for (let i = 0; i < lines.length && res.length < groups; i++) {
    if (!/FAIL|Error/.test(lines[i])) continue;
    const grp = [];
    for (let j = i; j < lines.length && grp.length < 1 + after; j++) if (lines[j].trim()) grp.push(lines[j].trim().slice(0, 200));
    res.push(grp.join(' ⏎ '));
    i += after; // the context lines are not groups of their own
  }
  return res;
}

function parseOfflineGates(yml) {
  const lines = yml.split(/\r?\n/);
  const start = lines.findIndex((l) => /^\s*- name: Offline gates\b/.test(l));
  if (start < 0) throw new Error('no "Offline gates" step in the workflow');
  const indent = lines[start].search(/\S/);
  const gates = [];
  const bad = [];
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (l.trim() && l.search(/\S/) <= indent) break; // the next step / job
    if (!/fail=1/.test(l)) continue;
    const m = /^\s*q\s+([A-Z0-9][A-Z0-9-]*)\s+(.+?)\s*\|\|\s*fail=1\s*$/.exec(l);
    if (m) gates.push({ id: m[1], cmd: m[2] });
    else bad.push(l.trim());
  }
  if (bad.length) throw new Error(`unparsed gate line(s): ${bad.join(' | ')}`);
  if (gates.length < 50) throw new Error(`only ${gates.length} gates parsed — refusing (the list must come from the workflow)`);
  return gates;
}

if (require.main !== module) { module.exports = { parseOfflineGates, failDetail }; return; }
const gates = parseOfflineGates(fs.readFileSync(WF, 'utf8'));
if (process.argv.includes('--list')) {
  for (const g of gates) console.log(`${g.id}\t${g.cmd}`);
  process.exit(0);
}
const failed = [];
const t0 = Date.now();
for (const g of gates) {
  const t = Date.now();
  const r = spawnSync(g.cmd, { cwd: ROOT, shell: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60 * 1000 });
  const pass = r.status === 0;
  if (!pass) failed.push(g.id);
  const out = `${r.stdout || ''}\n${r.stderr || ''}`;
  let detail = '';
  if (!pass) {
    let kept = 'log not written';
    try {
      const { mask } = require(path.join(ROOT, 'scripts', 'db', 'safe-net.cjs'));
      fs.mkdirSync(LOG_DIR, { recursive: true });
      const f = path.join(LOG_DIR, `${g.id}.log`);
      fs.writeFileSync(f, mask(`# ${g.id} exit ${r.status}${r.error ? ` (${r.error.code || r.error.message})` : ''} · ${new Date().toISOString()}\n# CMD ${g.cmd}\n${out}`));
      kept = `log ${f}`;
    } catch (e) { kept = `log not written (${e.code || e.message})`; }
    detail = ` — ${failDetail(out).join(' | ') || '(no FAIL / Error line)'} · ${kept}`;
  }
  console.log(`${pass ? 'PASS' : 'FAIL'} ${g.id} (${Math.round((Date.now() - t) / 1000)} s)${detail}`);
}
console.log(`OFFLINE-LOCAL: ${gates.length - failed.length}/${gates.length} passed in ${Math.round((Date.now() - t0) / 1000)} s${failed.length ? ` · FAILED ${failed.join(', ')}` : ''}`);
process.exit(failed.length ? 1 : 0);
