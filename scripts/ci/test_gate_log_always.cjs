#!/usr/bin/env node
/**
 * GATE-LOG-ALWAYS + OFFLINE-LOG-DETAIL (owner #175, 2026-12-26) — offline gate for scripts/live/run-live-local.cjs and
 * the failure logs of scripts/ci/run-offline-local.cjs. Fake gates only (node -e), temp dirs only; no network, no DB.
 *   G-1 the log file exists, with its header, BEFORE the gate prints anything (the fake gate checks it itself)
 *   G-2 a non-security time cap with 0 FAIL lines → exactly one automatic retry; both attempts keep their own file;
 *       a second time cap → STOP, no third attempt
 *   G-3 a SECURITY gate's non-zero exit with 0 FAIL lines → "STOP: security gate — ask the owner", no attempt 2; a later
 *       call with the same dir is REFUSED before the gate runs; --owner-ok-retry runs it (attempt 2, same n)
 *   G-4 a non-security FAIL line → STOP, no retry
 *   G-5 no log possible (dir is a file) → REFUSED, the gate did not run; an existing log file is never overwritten
 *   G-6 a gate in neither class list is treated as security
 *   G-7 the log is masked through SAFE-NET (a postgres URL and an IP never reach the file)
 *   G-8 every gate in live-gate-caps.json is classified exactly once (security / other)
 *   G-9 OFFLINE-LOG-DETAIL: a failing offline gate's whole output is kept in <log dir>/<ID>.log and the console line shows
 *       the line AFTER the FAIL line (the reason); a passing gate keeps nothing
 *   G-10 FAIL context: the live runner prints each FAIL line with the 2 lines after it
 * Negative controls are the failing variants above; each must be caught.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const RUNNER = path.join(ROOT, 'scripts', 'live', 'run-live-local.cjs');
const OFFLINE = path.join(ROOT, 'scripts', 'ci', 'run-offline-local.cjs');
const lib = require(RUNNER);

let pass = 0;
let total = 0;
const chk = (id, cond, info) => {
  total++;
  if (cond) pass++;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${id}${cond ? '' : ` — ${String(info ?? '').slice(0, 600)}`}`);
};
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `gla-${p}-`));
const node = JSON.stringify(process.execPath);
/** Writes a fake gate script and returns its command words. */
function fake(dir, name, body) {
  const f = path.join(dir, `${name}.cjs`);
  fs.writeFileSync(f, body);
  return [process.execPath, f];
}
function run(args, cmd) {
  const r = spawnSync(process.execPath, [RUNNER, ...args, '--', ...cmd], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
}
const logs = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.log')).sort();

// G-1
{
  const d = tmp('g1'); const s = tmp('s1');
  const cmd = fake(s, 'g1', `const fs=require('fs');const f=process.env.GATE_LOG_FILE;
    const ok=f&&fs.existsSync(f)&&/^# GATE QA-SESSION-PROBE · class other · attempt 1/.test(fs.readFileSync(f,'utf8'));
    console.log(ok?'PASS header-first':'FAIL header-first');process.exit(ok?0:1);`);
  const r = run(['--id', 'QA-SESSION-PROBE', '--dir', d], cmd);
  const l = logs(d);
  chk('G-1 log + header exist before the gate prints', r.code === 0 && l.length === 1 && l[0] === '01-QA-SESSION-PROBE-1.log', `${r.code} ${l} ${r.out}`);
  chk('G-1b the log ends with the exit line', /# END exit 0/.test(fs.readFileSync(path.join(d, l[0] || 'x'), 'utf8')), l);
}
// G-2
{
  const d = tmp('g2'); const s = tmp('s2');
  const cmd = fake(s, 'slow', `console.log('PASS start');setTimeout(()=>{},60000);`);
  const r = run(['--id', 'CA-ROUTES', '--dir', d, '--timeout', '1'], cmd);
  const l = logs(d);
  chk('G-2 time cap + 0 FAIL → exactly one automatic retry, both logs kept', l.join(',') === '01-CA-ROUTES-1.log,01-CA-ROUTES-2.log' && /one automatic retry/.test(r.out), `${l} ${r.out}`);
  chk('G-2b second time cap → STOP, exit 124, no third attempt', r.code === 124 && /STOP: exit 124/.test(r.out) && fs.existsSync(path.join(d, 'STOP-CA-ROUTES')), `${r.code} ${r.out}`);
}
// G-3
{
  const d = tmp('g3'); const s = tmp('s3');
  const marker = path.join(s, 'ran.txt');
  const cmd = fake(s, 'sec', `require('fs').appendFileSync(${JSON.stringify(marker)},'x');console.log('PASS R-1 something');process.exit(1);`);
  const r = run(['--id', 'RLS', '--dir', d], cmd);
  chk('G-3 security gate exit 1 with 0 FAIL lines → STOP, no retry', r.code === 1 && /STOP: security gate — ask the owner/.test(r.out) && logs(d).length === 1 && fs.readFileSync(marker, 'utf8') === 'x', `${r.code} ${logs(d)} ${r.out}`);
  const r2 = run(['--id', 'RLS', '--dir', d], cmd);
  chk('G-3b a later call with the same dir is REFUSED before the gate runs', r2.code === 2 && /REFUSED — STOP marker/.test(r2.out) && fs.readFileSync(marker, 'utf8') === 'x' && logs(d).length === 1, `${r2.code} ${r2.out}`);
  const r3 = run(['--id', 'RLS', '--dir', d, '--owner-ok-retry'], cmd);
  chk('G-3c --owner-ok-retry runs attempt 2 under the same n', logs(d).join(',') === '01-RLS-1.log,01-RLS-2.log' && fs.readFileSync(marker, 'utf8') === 'xx' && r3.code === 1, `${logs(d)} ${r3.out}`);
  // negative control: a security time cap must NOT be retried either
  const d2 = tmp('g3d');
  const slow = fake(s, 'secslow', `setTimeout(()=>{},60000);`);
  const r4 = run(['--id', 'SECDEF-RATCHET', '--dir', d2, '--timeout', '1'], slow);
  chk('G-3d security gate time cap (0 FAIL) → STOP, no automatic retry', r4.code === 124 && logs(d2).length === 1 && /STOP: security gate/.test(r4.out), `${r4.code} ${logs(d2)} ${r4.out}`);
}
// G-4
{
  const d = tmp('g4'); const s = tmp('s4');
  const cmd = fake(s, 'failer', `console.log('FAIL X-1 broke');setTimeout(()=>{},60000);`);
  const r = run(['--id', 'CA-ROUTES', '--dir', d, '--timeout', '1'], cmd);
  chk('G-4 time cap WITH a FAIL line → STOP, no retry', r.code === 124 && logs(d).length === 1 && /STOP/.test(r.out), `${r.code} ${logs(d)} ${r.out}`);
}
// G-5
{
  const s = tmp('s5');
  const marker = path.join(s, 'ran.txt');
  const notDir = path.join(s, 'a-file');
  fs.writeFileSync(notDir, 'x');
  const cmd = fake(s, 'g5', `require('fs').writeFileSync(${JSON.stringify(marker)},'ran');`);
  const r = run(['--id', 'CA-ROUTES', '--dir', notDir], cmd);
  chk('G-5 no log possible → REFUSED, the gate did not run', r.code === 2 && /REFUSED/.test(r.out) && !fs.existsSync(marker), `${r.code} ${r.out}`);
  const d = tmp('g5b');
  const f = path.join(d, '01-CA-ROUTES-1.log');
  fs.writeFileSync(f, 'OLD');
  let threw = null;
  try { lib.openLog(f, 'NEW'); } catch (e) { threw = e.code; }
  chk('G-5b an existing log file is never overwritten (EEXIST)', threw === 'EEXIST' && fs.readFileSync(f, 'utf8') === 'OLD', threw);
  const slot = lib.nextSlot(['01-CA-ROUTES-1.log', '02-RLS-1.log'], 'CA-ROUTES');
  chk('G-5c the next attempt gets a new file under the same n', slot.file === '01-CA-ROUTES-2.log' && lib.nextSlot(['01-CA-ROUTES-1.log', '02-RLS-1.log'], 'SEC1C-LIVE').file === '03-SEC1C-LIVE-1.log', JSON.stringify(slot));
}
// G-6
{
  const classes = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'live', 'gate-classes.json'), 'utf8'));
  chk('G-6 a gate in neither list is security (fail closed)', lib.gateClass('BRAND-NEW-LIVE', classes) === 'security' && lib.gateClass('CA-ROUTES', classes) === 'other' && lib.gateClass('RLS', classes) === 'security');
  chk('G-6b decide(): unknown/security never retries, other retries only 124 + 0 FAIL at attempt 1',
    lib.decide({ cls: 'security', exit: 124, failLines: 0, attempt: 1 }) === 'stop-security'
    && lib.decide({ cls: 'other', exit: 124, failLines: 0, attempt: 1 }) === 'retry'
    && lib.decide({ cls: 'other', exit: 124, failLines: 0, attempt: 2 }) === 'stop'
    && lib.decide({ cls: 'other', exit: 1, failLines: 0, attempt: 1 }) === 'stop'
    && lib.decide({ cls: 'other', exit: 124, failLines: 1, attempt: 1 }) === 'stop');
}
// G-7
{
  const d = tmp('g7'); const s = tmp('s7');
  const cmd = fake(s, 'leaky', `console.log('PASS x postgres'+'://u:p'+String.fromCharCode(64)+'db.example:5432/x and 10.'+'1.2.3');`);
  run(['--id', 'CA-ROUTES', '--dir', d], cmd);
  const text = fs.readFileSync(path.join(d, logs(d)[0]), 'utf8');
  chk('G-7 the log is masked (no postgres URL, no IP)', !/postgres:\/\//.test(text) && !/10\.1\.2\.3/.test(text) && /\[redacted-url\]/.test(text), text);
}
// G-8
{
  const classes = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'live', 'gate-classes.json'), 'utf8'));
  const caps = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'ci', 'live-gate-caps.json'), 'utf8')).gates);
  const sec = new Set(classes.security); const oth = new Set(classes.other);
  const both = [...sec].filter((g) => oth.has(g));
  const missing = caps.filter((g) => !sec.has(g) && !oth.has(g));
  const stale = [...sec, ...oth].filter((g) => !caps.includes(g));
  chk(`G-8 every live gate classified exactly once (${caps.length} gates: ${sec.size} security, ${oth.size} other)`, !both.length && !missing.length && !stale.length, `both ${both} · missing ${missing} · not a live gate ${stale}`);
}
// G-9
{
  const s = tmp('s9'); const logDir = path.join(tmp('g9'), 'logs');
  const failer = fake(s, 'fail', `console.log('PASS A-1');console.log('FAIL P-anonymous: every admin page');console.log('  /admin/foo: ERROR spawn EAGAIN');console.log('more detail');process.exit(1);`);
  const lines = ['jobs:', '  offline:', '    steps:', '      - name: Offline gates', '        run: |'];
  for (let i = 0; i < 50; i++) lines.push(`          q OK-${i} ${node} -e 0 || fail=1`);
  lines.push(`          q BROKEN ${failer.map((x) => JSON.stringify(x)).join(' ')} || fail=1`);
  lines.push('      - name: next');
  const wf = path.join(s, 'wf.yml');
  fs.writeFileSync(wf, lines.join('\n'));
  const r = spawnSync(process.execPath, [OFFLINE, '--workflow', wf, '--log-dir', logDir], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  const out = `${r.stdout}${r.stderr}`;
  const kept = path.join(logDir, 'BROKEN.log');
  chk('G-9 the console line shows the line AFTER the FAIL line', r.status === 1 && /FAIL BROKEN .*P-anonymous.*\/admin\/foo: ERROR spawn EAGAIN/.test(out), out.split('\n').filter((l) => /BROKEN/.test(l)).join(' '));
  chk('G-9b the whole output is kept in <log dir>/BROKEN.log', fs.existsSync(kept) && /more detail/.test(fs.readFileSync(kept, 'utf8')) && /PASS A-1/.test(fs.readFileSync(kept, 'utf8')), kept);
  chk('G-9c a passing gate keeps nothing', fs.readdirSync(logDir).join(',') === 'BROKEN.log', fs.existsSync(logDir) && fs.readdirSync(logDir));
  const { failDetail } = require(OFFLINE);
  chk('G-9d failDetail: FAIL + 2 following lines; old behaviour (FAIL line only) would lose the reason',
    failDetail('PASS a\nFAIL X\n  reason here\n\nnext\nPASS b').join('') === 'FAIL X ⏎ reason here ⏎ next'
    && !/reason here/.test('PASS a\nFAIL X\n  reason here'.split('\n').filter((x) => /FAIL|Error/.test(x)).join('')));
}
// G-10
{
  const ctx = lib.failContext(['PASS a', 'FAIL B-1 x', '  why 1', '  why 2', '  not shown', 'FAIL B-2 y']);
  chk('G-10 FAIL lines carry the 2 lines after them', ctx.length === 2 && /why 2/.test(ctx[0]) && !/not shown/.test(ctx[0]), JSON.stringify(ctx));
}

console.log(`GATE-LOG-ALWAYS: ${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
