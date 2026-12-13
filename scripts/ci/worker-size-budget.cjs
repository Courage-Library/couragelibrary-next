#!/usr/bin/env node
/**
 * STABILITY-1 (owner, 2026-12-14) — WORKER-SIZE: a BLOCKING cap on the worker script Cloudflare would receive.
 *
 * Why size, not time: Cloudflare refuses an upload whose startup exceeds its CPU limit (code 10021). Startup is almost
 * all V8 compiling the script, so it grows with the script's size; the runner's own startup timing (startup-budget.cjs,
 * an info line) swings 270–370 ms on the SAME code and stayed under its budget on both refused uploads. Size is
 * deterministic. Refused uploads: 24,697 KiB (4a15f483) and 25,342 KiB (255742b3).
 *
 * How: `wrangler deploy --dry-run --outdir <tmp>` (no credentials, nothing uploaded), then the sum of the module files
 * Cloudflare receives (the script + wasm / data modules; source maps excluded). Over the cap in
 * scripts/ci/worker-size-budget.json → FAIL (exit 1) before the remote cache is filled, so production is untouched.
 * Numbers only; wrangler's own output is never printed (the repository is public).
 * The cap is FIXED, not "current + x %": in-flight lanes may add code up to it. Raising it is the owner's decision only:
 * a new `history` entry (date, capKiB, approvedBy "owner", reason) whose capKiB equals the top-level capKiB.
 *
 *   node scripts/ci/worker-size-budget.cjs              build-free: measures the current .open-next output
 *   node scripts/ci/worker-size-budget.cjs --dir <d>    measures an existing dry-run outdir
 *   node scripts/ci/worker-size-budget.cjs --self-test
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const PIN = path.join(__dirname, 'worker-size-budget.json');

/** the pin is well-formed and every raise is an owner decision with a reason; returns an error string or '' */
function validatePin(pin) {
  if (!pin || !Number.isInteger(pin.capKiB) || pin.capKiB <= 0) return 'capKiB is not a positive integer';
  const h = pin.history;
  if (!Array.isArray(h) || h.length === 0) return 'no history';
  for (const [i, e] of h.entries()) {
    if (!e || !/^\d{4}-\d{2}-\d{2}$/.test(e.date || '') || !Number.isInteger(e.capKiB) || typeof e.reason !== 'string' || e.reason.trim().length < 20) return `history[${i}] needs date, capKiB and a reason`;
    if (i > 0 && e.capKiB > h[i - 1].capKiB && e.approvedBy !== 'owner') return `history[${i}] raises the cap without approvedBy "owner"`;
  }
  if (h[h.length - 1].capKiB !== pin.capKiB) return 'capKiB differs from the last history entry (record every change)';
  return '';
}

/** the module files Cloudflare receives: everything in the dry-run outdir except source maps / readmes */
function measure(dir) {
  let bytes = 0;
  let files = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!e.isFile() || /\.(map|md)$/i.test(e.name)) continue;
    bytes += fs.statSync(path.join(e.parentPath || e.path, e.name)).size;
    files++;
  }
  return { kib: Math.round(bytes / 1024), files };
}

/** the lines this step prints and its exit code */
function verdict(kib, pin) {
  const err = validatePin(pin);
  if (err) return { code: 1, lines: [`FAIL  WORKER-SIZE the cap file is invalid: ${err}`] };
  if (!Number.isFinite(kib) || kib <= 0) return { code: 1, lines: ['FAIL  WORKER-SIZE the worker could not be measured'] };
  const room = pin.capKiB - kib;
  const pct = ((room / pin.capKiB) * 100).toFixed(1);
  if (room < 0) return { code: 1, lines: [`FAIL  WORKER-SIZE script ${kib} KiB > cap ${pin.capKiB} KiB (over by ${-room} KiB) — make it smaller; raising the cap is the owner's decision (worker-size-budget.json)`] };
  return { code: 0, lines: [`PASS  WORKER-SIZE script ${kib} KiB ≤ cap ${pin.capKiB} KiB (headroom ${room} KiB, ${pct} %)`] };
}

function dryRun() {
  const out = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'worker-size-'));
  const r = spawnSync('npx', ['wrangler', 'deploy', '--dry-run', '--outdir', out], { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32', timeout: 600000, maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status, out };
}

function run(argv) {
  const pin = JSON.parse(fs.readFileSync(PIN, 'utf8'));
  const i = argv.indexOf('--dir');
  let dir = i > 0 ? argv[i + 1] : null;
  if (!dir) {
    const r = dryRun();
    if (r.status !== 0) { console.log(`FAIL  WORKER-SIZE the dry-run bundle failed (exit ${r.status === null ? 'signal' : r.status}) — output withheld`); return 1; }
    dir = r.out;
  }
  const m = measure(dir);
  const v = verdict(m.files ? m.kib : NaN, pin);
  for (const l of v.lines) console.log(l);
  return v.code;
}

function selfTest() {
  const PIN_OK = { capKiB: 22528, history: [{ date: '2026-12-14', capKiB: 22528, approvedBy: 'owner', reason: 'STABILITY-1: fixed cap below the refused sizes' }] };
  const raised = (approvedBy) => ({ capKiB: 23552, history: [...PIN_OK.history, { date: '2026-12-20', capKiB: 23552, approvedBy, reason: 'owner approved a raise for lane X with reason' }] });
  const cases = [
    ['under the cap → PASS with headroom', verdict(20480, PIN_OK), (v) => v.code === 0 && /^PASS {2}WORKER-SIZE script 20480 KiB ≤ cap 22528 KiB \(headroom 2048 KiB, 9\.1 %\)$/.test(v.lines[0])],
    ['exactly the cap → PASS', verdict(22528, PIN_OK), (v) => v.code === 0],
    ['a planted ~2 MiB import over the cap → FAIL', verdict(20480 + 2100, PIN_OK), (v) => v.code === 1 && /over by 52 KiB/.test(v.lines[0])],
    ['not measured → FAIL, not a pass', verdict(NaN, PIN_OK), (v) => v.code === 1],
    ['raise approved by the owner → valid', verdict(20000, raised('owner')), (v) => v.code === 0],
    ['raise without the owner → FAIL', verdict(20000, raised('lane')), (v) => v.code === 1 && /without approvedBy "owner"/.test(v.lines[0])],
    ['cap edited without a history entry → FAIL', verdict(20000, { ...PIN_OK, capKiB: 30000 }), (v) => v.code === 1 && /differs from the last history entry/.test(v.lines[0])],
    ['history entry without a reason → FAIL', verdict(20000, { capKiB: 22528, history: [{ date: '2026-12-14', capKiB: 22528, approvedBy: 'owner', reason: '' }] }), (v) => v.code === 1],
  ];
  let ok = true;
  for (const [name, v, want] of cases) if (!want(v)) { ok = false; console.log(`worker-size-budget self-test FAIL: ${name} — ${v.lines.join(' | ')}`); }
  // measure(): source maps / readmes excluded, nested module files counted
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wsb-'));
  try {
    fs.writeFileSync(path.join(tmp, 'worker.js'), Buffer.alloc(3 * 1024));
    fs.writeFileSync(path.join(tmp, 'worker.js.map'), Buffer.alloc(50 * 1024));
    fs.writeFileSync(path.join(tmp, 'README.md'), 'x');
    fs.mkdirSync(path.join(tmp, 'sub'));
    fs.writeFileSync(path.join(tmp, 'sub', 'a.wasm'), Buffer.alloc(1024));
    const m = measure(tmp);
    if (m.kib !== 4 || m.files !== 2) { ok = false; console.log(`worker-size-budget self-test FAIL: measure counted ${m.kib} KiB in ${m.files} files (want 4 KiB, 2)`); }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  // the committed pin itself is valid
  const err = validatePin(JSON.parse(fs.readFileSync(PIN, 'utf8')));
  if (err) { ok = false; console.log(`worker-size-budget self-test FAIL: committed pin — ${err}`); }
  console.log(`worker-size-budget self-test: ${ok ? 'OK' : 'FAIL'} — ${cases.length + 2} cases`);
  return ok;
}

module.exports = { validatePin, measure, verdict, run, selfTest };

if (require.main === module) {
  if (process.argv.includes('--self-test')) process.exit(selfTest() ? 0 : 1);
  process.exit(run(process.argv));
}
