#!/usr/bin/env node
/**
 * HEAVY-LOCK (owner rule, 28 Dec 2026; text in E:\cl-tools\notes\HEAVY-LOCK.md) for every lane and the release train
 * (RELEASE-TRAIN-2; HEAVY-LOCK-RACE, owner 1 Jan 2027: every lane uses this script — no hand-made lock files):
 *   node scripts/ci/heavy-lock.cjs --lane <LANE> --kind offline|build|exclusive -- <command …>   holds the slot while it runs
 *   node scripts/ci/heavy-lock.cjs --status                                             the locks + free memory
 *   - a heavy job takes a slot: <dir>/<LANE>.lock, exclusive create, then a re-count (see take()); max 2 locks
 *   - kind=build (next build / server checks / fixture build) also needs no other build lock and >= 1.5 GB free memory
 *   - kind=exclusive (LOCAL-BUILD-HEAP, owner 2 Jan 2027; server-checks-local.cjs takes it itself): starts only when NO
 *     other lock is held (and >= 1.5 GB free); while it is held every other acquirer waits
 *   - EXCLUSIVE-STARVATION (owner named OK, 2 Jan 2027): an exclusive acquirer that has to wait writes
 *     <dir>/<LANE>.pending-exclusive; while such a marker exists NEW offline / build acquirers wait too, so the running
 *     jobs drain and the exclusive job gets the machine. The marker goes when it acquires, gives up or exits; a marker
 *     older than 90 min whose PID is not running is stale (same rule as a lock)
 *   - 2 locks (or a build / an exclusive job already running, or too little memory) → wait, check every minute
 *   - the lock is deleted when the job ends, also on failure, exit or Ctrl-C
 *   - a lock older than 90 min whose PID is not running is stale: deleted and reported
 *   - never touches another lane's process
 * Lock dir: E:\cl-tools\notes\heavy-locks (HEAVY_LOCK_DIR overrides it, for the offline self-test only).
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_DIR = 'E:\\cl-tools\\notes\\heavy-locks';
const MAX_SLOTS = 2;
const STALE_MS = 90 * 60 * 1000;
const BUILD_FREE_BYTES = 1.5 * 1024 * 1024 * 1024;
const PENDING_EXT = '.pending-exclusive';

const lockDir = () => process.env.HEAVY_LOCK_DIR || DEFAULT_DIR;
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** what a lock file says: { kind: 'offline'|'build'|'exclusive', pid } — a lock with no kind line counts as a build — pure */
function parseLock(text) {
  const t = String(text || '');
  const pid = Number((/\bpid\s*[=:]\s*(\d+)/i.exec(t) || [])[1]) || 0;
  const kindOf = (k) => new RegExp(`\\b(kind|job)\\s*[=:]\\s*${k}\\b`, 'i').test(t);
  const kind = kindOf('exclusive') ? 'exclusive' : kindOf('offline') ? 'offline' : 'build';
  return { kind, pid };
}

function pidRunning(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/** the locks in the folder: [{ file, lane, kind, pid, ageMs }] */
function listLocks(dir = lockDir()) {
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.lock')); } catch { return []; }
  const out = [];
  for (const n of names) {
    const f = path.join(dir, n);
    try {
      const st = fs.statSync(f);
      out.push({ file: f, lane: n.slice(0, -5), ...parseLock(fs.readFileSync(f, 'utf8')), ageMs: Date.now() - st.mtimeMs });
    } catch { /* deleted meanwhile */ }
  }
  return out;
}

/** the pending-exclusive markers in the folder: [{ file, lane, pid, ageMs }] */
function listPending(dir = lockDir()) {
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith(PENDING_EXT)); } catch { return []; }
  const out = [];
  for (const n of names) {
    const f = path.join(dir, n);
    try { out.push({ file: f, lane: n.slice(0, -PENDING_EXT.length), pid: parseLock(fs.readFileSync(f, 'utf8')).pid, ageMs: Date.now() - fs.statSync(f).mtimeMs }); } catch { /* deleted meanwhile */ }
  }
  return out;
}

/** may this job start now? — pure: { ok, why }; pending = the pending-exclusive markers of OTHER lanes */
function canStart(locks, kind, freeBytes, pending = []) {
  if (kind !== 'exclusive' && pending.length) return { ok: false, why: `an exclusive job is waiting (${pending.map((p) => p.lane).join(', ')})` }; // PENDING-CHECK
  const x = locks.find((l) => l.kind === 'exclusive'); // EXCLUSIVE-CHECK
  if (x) return { ok: false, why: `an exclusive job is running (${x.lane})` }; // EXCLUSIVE-CHECK
  if (kind === 'exclusive' && locks.length) return { ok: false, why: `exclusive: waiting for ${locks.length} lock(s) (${locks.map((l) => l.lane).join(', ')})` }; // EXCLUSIVE-CHECK
  if (locks.length >= MAX_SLOTS) return { ok: false, why: `${locks.length} locks held (${locks.map((l) => l.lane).join(', ')})` };
  if (kind === 'build' || kind === 'exclusive') {
    const b = locks.find((l) => l.kind === 'build');
    if (b) return { ok: false, why: `a build is running (${b.lane})` };
    if (freeBytes < BUILD_FREE_BYTES) return { ok: false, why: `free memory ${(freeBytes / 2 ** 30).toFixed(2)} GB < 1.5 GB` };
  }
  return { ok: true, why: '' };
}

/**
 * Take a slot; waits (checking every minute) up to waitMin. Returns a release() function, or throws.
 * HEAVY-LOCK-RACE (owner, 2027-01-01 — at 14:56:14Z two lanes both took BUILD locks): the lock file is created with an
 * exclusive create ('wx', O_EXCL), THEN the folder is listed again; if that shows > 2 locks, or > 1 build lock when this
 * is a build (counting this one), this lock is deleted and the take retries after a random backoff (1–5 s, growing to
 * 30 s), so two acquirers that collide do not collide again in step. Of two acquirers at most one build can win: a lock
 * that won was listed alone, so any later acquirer's listing sees it. A lock being written (no kind line yet) counts as
 * a build: collisions resolve toward waiting, never toward two builds. kind=exclusive wins only when its re-count shows
 * its own lock alone; any other kind loses when its re-count shows an exclusive lock (the same argument: never an
 * exclusive job beside another heavy job).
 * Options: log (report lines), what (what the job is, written into the lock), dir, pollMs, freeMem; onCreated is for the
 * offline self-test only (called between the create and the re-list).
 */
function take(lane, kind, { waitMin = 180, log = console.log, dir = lockDir(), pollMs = 60000, freeMem = os.freemem, what = '', onCreated = null } = {}) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/.test(lane)) throw new Error(`HEAVY-LOCK refused: bad lane name ${lane}`);
  if (!['offline', 'build', 'exclusive'].includes(kind)) throw new Error('HEAVY-LOCK refused: kind must be offline, build or exclusive');
  fs.mkdirSync(dir, { recursive: true });
  const mine = path.join(dir, `${lane}.lock`);
  // EXCLUSIVE-STARVATION: an exclusive acquirer that waits announces itself (removed on acquire / give-up / exit)
  const marker = path.join(dir, `${lane}${PENDING_EXT}`);
  let marked = false;
  const unmark = () => { if (!marked) return; marked = false; try { fs.unlinkSync(marker); } catch { /* gone */ } };
  const mark = () => {
    if (kind !== 'exclusive' || marked) return;
    fs.writeFileSync(marker, `lane=${lane}\npid=${process.pid}\nstart=${new Date().toISOString()}\nkind=pending-exclusive\n`);
    marked = true;
    process.on('exit', unmark);
  };
  const giveUp = (msg) => { unmark(); return new Error(msg); };
  const deadline = Date.now() + waitMin * 60000;
  let said = '';
  let lost = 0;
  for (;;) {
    let locks = listLocks(dir);
    for (const l of locks) {
      if (l.ageMs > STALE_MS && !pidRunning(l.pid)) {
        try { fs.unlinkSync(l.file); log(`HEAVY-LOCK stale lock deleted: ${path.basename(l.file)} (${Math.round(l.ageMs / 60000)} min, pid ${l.pid || '?'} not running)`); } catch { /* gone */ }
      }
    }
    for (const p of listPending(dir)) {
      if (p.lane !== lane && p.ageMs > STALE_MS && !pidRunning(p.pid)) {
        try { fs.unlinkSync(p.file); log(`HEAVY-LOCK stale marker deleted: ${path.basename(p.file)} (${Math.round(p.ageMs / 60000)} min, pid ${p.pid || '?'} not running)`); } catch { /* gone */ }
      }
    }
    locks = listLocks(dir);
    const c = canStart(locks, kind, freeMem(), listPending(dir).filter((p) => p.lane !== lane));
    let why = c.why;
    if (c.ok) {
      try {
        fs.writeFileSync(mine, `lane=${lane}\npid=${process.pid}\nstart=${new Date().toISOString()}\nkind=${kind}\n${what ? `what=${String(what).replace(/\s+/g, ' ').slice(0, 200)}\n` : ''}`, { flag: 'wx' });
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        throw giveUp(`HEAVY-LOCK refused: ${path.basename(mine)} already exists — this lane already holds a slot`);
      }
      if (onCreated) onCreated();
      const after = listLocks(dir);
      const builds = after.filter((l) => l.kind === 'build').length;
      const others = after.length - 1;
      let won = after.length <= MAX_SLOTS && !(kind === 'build' && builds > 1);
      if (kind === 'exclusive' && others > 0) won = false; // EXCLUSIVE-CHECK
      if (kind !== 'exclusive' && after.some((l) => l.kind === 'exclusive')) won = false; // EXCLUSIVE-CHECK
      if (won) {
        unmark();
        let released = false;
        const release = () => { if (released) return; released = true; try { fs.unlinkSync(mine); } catch { /* already gone */ } };
        process.on('exit', release);
        for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => { release(); process.exit(130); });
        return release;
      }
      try { fs.unlinkSync(mine); } catch { /* gone */ }
      lost++;
      why = `slot race lost (${after.length} locks, ${builds} build${after.some((l) => l.kind === 'exclusive') ? ', exclusive' : ''}) — retry ${lost}`;
      if (Date.now() > deadline) throw giveUp(`HEAVY-LOCK gave up after ${waitMin} min: ${why}`);
      log(`HEAVY-LOCK ${why}`);
      mark();
      sleep(Math.min(30000, (1000 + Math.random() * 4000) * Math.min(lost, 6)) * (pollMs < 1000 ? pollMs / 1000 : 1));
      continue;
    }
    if (Date.now() > deadline) throw giveUp(`HEAVY-LOCK gave up after ${waitMin} min: ${why}`);
    mark();
    if (why !== said) { log(`HEAVY-LOCK waiting: ${why} — checking every minute`); said = why; }
    sleep(pollMs + (pollMs >= 1000 ? Math.floor(Math.random() * 5000) : 0));
  }
}

/** CLI: run one command holding a slot, or show the locks. */
function cli(argv) {
  const sep = argv.indexOf('--');
  const opts = sep >= 0 ? argv.slice(0, sep) : argv;
  const cmd = sep >= 0 ? argv.slice(sep + 1) : [];
  const val = (k) => { const i = opts.indexOf(k); return i >= 0 ? opts[i + 1] : ''; };
  if (opts.includes('--status')) {
    const locks = listLocks();
    for (const l of locks) console.log(`${l.lane}\t${l.kind}\tpid ${l.pid || '?'}\t${Math.round(l.ageMs / 60000)} min${l.ageMs > STALE_MS && !pidRunning(l.pid) ? '\tSTALE' : ''}`);
    for (const p of listPending()) console.log(`${p.lane}\tpending-exclusive\tpid ${p.pid || '?'}\t${Math.round(p.ageMs / 60000)} min${p.ageMs > STALE_MS && !pidRunning(p.pid) ? '\tSTALE' : ''}`);
    console.log(`HEAVY-LOCK: ${locks.length}/${MAX_SLOTS} slots held, ${locks.filter((l) => l.kind === 'build').length} build${locks.some((l) => l.kind === 'exclusive') ? ', EXCLUSIVE' : ''}; free memory ${(os.freemem() / 2 ** 30).toFixed(2)} GB`);
    return 0;
  }
  const lane = val('--lane'); const kind = val('--kind');
  if (!lane || !kind || !cmd.length) {
    console.log('usage: node scripts/ci/heavy-lock.cjs --lane <LANE> --kind offline|build|exclusive [--wait-min 180] -- <command …>\n       node scripts/ci/heavy-lock.cjs --status');
    return 2;
  }
  let release;
  try { release = take(lane, kind, { waitMin: Number(val('--wait-min')) || 180, what: cmd.join(' ') }); } catch (e) { console.log(e.message); return 1; }
  console.log(`HEAVY-LOCK taken: ${lane} (${kind})`);
  // HEAVY_LOCK_HELD tells a child that takes its own lock (server-checks-local.cjs) what is already held for it
  const r = require('child_process').spawnSync(cmd.join(' '), { shell: true, stdio: 'inherit', env: { ...process.env, HEAVY_LOCK_HELD: kind } });
  release();
  console.log(`HEAVY-LOCK released: ${lane} — the job exited ${r.status === null ? `by signal ${r.signal}` : r.status}`);
  return r.status === null ? 1 : r.status;
}

module.exports = { take, listLocks, listPending, parseLock, canStart, pidRunning, cli, MAX_SLOTS, STALE_MS, BUILD_FREE_BYTES, PENDING_EXT };

if (require.main === module) process.exit(cli(process.argv.slice(2)));
