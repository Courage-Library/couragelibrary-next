#!/usr/bin/env node
/**
 * GATE-LOG-ALWAYS (owner #175, 2026-12-26) — the ONE way to run a live gate locally (production --pre / post-apply rounds,
 * a changed function's gates, a diagnostic rerun). One gate per call; live gates never run in parallel.
 *
 *   node scripts/live/run-live-local.cjs --id <GATE-ID> [--dir <log dir>] [--env-file <path>] [--timeout <s>]
 *                                        [--owner-ok-retry] -- <command> [args...]
 *
 * - The log file <dir>/<n>-<GATE-ID>-<attempt>.log is CREATED FIRST (exclusive: an existing file is never overwritten;
 *   no log → the gate does not run) with a header (gate, class, attempt, UTC start, git HEAD, masked command). Then the
 *   gate runs; every line of its stdout / stderr goes into that file through SAFE-NET mask(). Every attempt keeps its
 *   own file. <n> = the gate's run number in <dir> (the same gate keeps its n across attempts).
 * - Default <dir>: ~/cl-gate-logs/<UTC date> (outside the repo: logs never go into git).
 * - --env-file: loaded with process.loadEnvFile BEFORE SAFE-NET, so a worktree (no .env.local of its own) runs with the
 *   main checkout's file and the project ref is still masked. The file is read, never copied.
 * - Time cap: --timeout, else the gate's cap in scripts/ci/live-gate-caps.json, else 900 s. On the cap: exit 124.
 * - Class (scripts/live/gate-classes.json; a gate in neither list = security, fail closed):
 *     security → any non-zero exit (even with 0 FAIL lines) prints "STOP: security gate — ask the owner", writes
 *                <dir>/STOP-<GATE-ID> and NO retry happens — not in this call and not in a later call with the same dir
 *                (refused before the gate starts) unless --owner-ok-retry is given (the owner said so in chat).
 *     other    → exit 124 with 0 FAIL lines gets ONE automatic retry (CLAUDE.md time-cap rule); a FAIL line, another
 *                exit code or a second timeout = STOP (also written as STOP-<GATE-ID>).
 * - Console: one result line per attempt (PASS|FAIL, exit, fail-lines, seconds, log path); on a failure also every FAIL
 *   line with the 2 lines after it (masked, 300 chars each, at most 6 groups) — the full output is in the log.
 * - Exit code: the last attempt's exit code; 2 = refused before the gate ran (no log possible, STOP marker, bad usage).
 * Offline gate: scripts/ci/test_gate_log_always.cjs (GATE-LOG-ALWAYS).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const CAPS = path.join(ROOT, 'scripts', 'ci', 'live-gate-caps.json');
const CLASSES = path.join(ROOT, 'scripts', 'live', 'gate-classes.json');

function parseArgs(argv) {
  const sep = argv.indexOf('--');
  const own = sep < 0 ? argv : argv.slice(0, sep);
  const cmd = sep < 0 ? [] : argv.slice(sep + 1);
  const val = (k) => { const i = own.indexOf(k); return i >= 0 ? own[i + 1] : undefined; };
  return {
    id: val('--id'),
    dir: val('--dir'),
    envFile: val('--env-file'),
    timeout: val('--timeout') !== undefined ? Number(val('--timeout')) : undefined,
    ownerOkRetry: own.includes('--owner-ok-retry'),
    cmd,
  };
}

/** Pure: the gate's class. Not listed anywhere → 'security' (fail closed). */
function gateClass(id, classes) {
  if ((classes.security || []).includes(id)) return 'security';
  if ((classes.other || []).includes(id)) return 'other';
  return 'security';
}

/** Pure: the run number for <id> in a dir listing, and the next attempt. */
function nextSlot(files, id) {
  const rx = /^(\d+)-(.+)-(\d+)\.log$/;
  let maxN = 0;
  let own = null;
  let maxAttempt = 0;
  for (const f of files) {
    const m = rx.exec(f);
    if (!m) continue;
    const n = Number(m[1]);
    maxN = Math.max(maxN, n);
    if (m[2] === id) { own = own === null ? n : own; maxAttempt = Math.max(maxAttempt, Number(m[3])); }
  }
  const n = own === null ? maxN + 1 : own;
  return { n, attempt: maxAttempt + 1, file: `${String(n).padStart(2, '0')}-${id}-${maxAttempt + 1}.log` };
}

/** Pure: the retry decision after an attempt. */
function decide({ cls, exit, failLines, attempt }) {
  if (exit === 0) return 'done';
  if (cls === 'security') return 'stop-security';
  if (exit === 124 && failLines === 0 && attempt === 1) return 'retry';
  return 'stop';
}

/** Pure: FAIL lines with the 2 lines after each (at most 6 groups). */
function failContext(lines, after = 2, groups = 6) {
  const out = [];
  for (let i = 0; i < lines.length && out.length < groups; i++) {
    if (!/^\s*FAIL\b/.test(lines[i])) continue;
    out.push(lines.slice(i, i + 1 + after).map((l) => l.trim().slice(0, 300)).filter(Boolean).join('\n      '));
  }
  return out;
}

/** Creates the log file exclusively (throws EEXIST on an existing file) and writes the header. */
function openLog(file, header) {
  const fd = fs.openSync(file, 'wx');
  fs.writeSync(fd, header);
  return fd;
}

function runOnce({ id, cls, dir, cmd, timeoutS, mask }) {
  return new Promise((resolve) => {
    const slot = nextSlot(fs.readdirSync(dir), id);
    const file = path.join(dir, slot.file);
    let head = 'unknown';
    try { head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(); } catch { /* not a repo */ }
    let fd;
    try {
      fd = openLog(file, mask(`# GATE ${id} · class ${cls} · attempt ${slot.attempt} · start ${new Date().toISOString()} · HEAD ${head} · cap ${timeoutS} s\n# CMD ${cmd.join(' ')}\n`));
    } catch (e) {
      resolve({ refused: `no log file (${e.code || e.message}) — the gate did not run`, file });
      return;
    }
    const t0 = Date.now();
    const child = spawn(cmd[0], cmd.slice(1), { cwd: process.cwd(), env: { ...process.env, GATE_LOG_FILE: file }, shell: process.platform === 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    const lines = [];
    let partial = { out: '', err: '' };
    const feed = (k) => (buf) => {
      const text = partial[k] + buf.toString('utf8');
      const parts = text.split(/\r?\n/);
      partial[k] = parts.pop();
      for (const p of parts) { const m = mask(p); lines.push(m); fs.writeSync(fd, `${m}\n`); }
    };
    child.stdout.on('data', feed('out'));
    child.stderr.on('data', feed('err'));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === 'win32') { try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone */ } } else child.kill('SIGKILL');
    }, timeoutS * 1000);
    child.on('close', (code) => {
      clearTimeout(timer);
      for (const k of ['out', 'err']) if (partial[k]) { const m = mask(partial[k]); lines.push(m); fs.writeSync(fd, `${m}\n`); }
      const exit = timedOut ? 124 : (code === null ? 1 : code);
      const failLines = lines.filter((l) => /^\s*FAIL\b/.test(l)).length;
      const secs = Math.round((Date.now() - t0) / 1000);
      fs.writeSync(fd, `# END exit ${exit}${timedOut ? ' (time cap)' : ''} · fail-lines ${failLines} · ${secs} s\n`);
      fs.closeSync(fd);
      resolve({ exit, failLines, secs, file, lines, attempt: slot.attempt });
    });
    child.on('error', (e) => { fs.writeSync(fd, `# SPAWN-ERROR ${mask(e.message)}\n`); });
  });
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (!a.id || !/^[A-Z0-9][A-Z0-9-]*$/.test(a.id) || !a.cmd.length) {
    console.log('usage: run-live-local.cjs --id <GATE-ID> [--dir d] [--env-file f] [--timeout s] [--owner-ok-retry] -- <command…>');
    process.exit(2);
  }
  if (a.envFile) process.loadEnvFile(a.envFile); // before SAFE-NET: the project ref is masked too
  const { mask } = require(path.join(ROOT, 'scripts', 'db', 'safe-net.cjs'));
  const classes = JSON.parse(fs.readFileSync(CLASSES, 'utf8'));
  const caps = JSON.parse(fs.readFileSync(CAPS, 'utf8')).gates || {};
  const cls = gateClass(a.id, classes);
  const timeoutS = Number.isFinite(a.timeout) && a.timeout > 0 ? a.timeout : ((caps[a.id] && caps[a.id].cap) || 900);
  const dir = path.resolve(a.dir || path.join(os.homedir(), 'cl-gate-logs', new Date().toISOString().slice(0, 10)));
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { console.log(`${a.id} REFUSED — log dir not usable (${e.code}); the gate did not run`); process.exit(2); }
  const stop = path.join(dir, `STOP-${a.id}`);
  if (fs.existsSync(stop) && !a.ownerOkRetry) {
    console.log(`${a.id} REFUSED — STOP marker in ${dir}: ${fs.readFileSync(stop, 'utf8').trim()} · a retry needs the owner's OK (--owner-ok-retry)`);
    process.exit(2);
  }
  if (fs.existsSync(stop) && a.ownerOkRetry) fs.renameSync(stop, `${stop}.owner-ok-${Date.now()}`);
  for (;;) {
    const r = await runOnce({ id: a.id, cls, dir, cmd: a.cmd, timeoutS, mask });
    if (r.refused) { console.log(`${a.id} REFUSED — ${r.refused}`); process.exit(2); }
    console.log(`${a.id} attempt ${r.attempt}: ${r.exit === 0 ? 'PASS' : 'FAIL'} exit ${r.exit}${r.exit === 124 ? ' (time cap)' : ''} · fail-lines ${r.failLines} · ${r.secs} s · log ${r.file}`);
    if (r.exit !== 0) for (const g of failContext(r.lines)) console.log(`    ${g}`);
    const d = decide({ cls, exit: r.exit, failLines: r.failLines, attempt: r.attempt });
    if (d === 'done') process.exit(0);
    if (d === 'retry') { console.log(`${a.id} time cap with 0 FAIL lines — the one automatic retry`); continue; }
    const why = d === 'stop-security'
      ? `security gate exit ${r.exit} (fail-lines ${r.failLines}) at attempt ${r.attempt}`
      : `exit ${r.exit} (fail-lines ${r.failLines}) at attempt ${r.attempt}`;
    fs.writeFileSync(stop, `${why} · log ${r.file}\n`);
    console.log(d === 'stop-security' ? `STOP: security gate — ask the owner (${why}; no retry)` : `STOP: ${why} — report it (no further retry)`);
    process.exit(r.exit);
  }
}

if (require.main === module) main();
module.exports = { gateClass, nextSlot, decide, failContext, openLog, parseArgs };
