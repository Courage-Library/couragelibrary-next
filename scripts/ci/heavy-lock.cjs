#!/usr/bin/env node
/**
 * HEAVY-LOCK (owner rule, 28 Dec 2026; text in E:\cl-tools\notes\HEAVY-LOCK.md) as a helper for the release-train scripts
 * (RELEASE-TRAIN-2, owner 1 Jan 2027). Other lanes keep taking their locks by hand; this writes the same kind of file.
 *   - a heavy job takes a slot: <dir>/<LANE>.lock, created atomically (fails if it exists), only while < 2 locks exist
 *   - kind=build (next build / server checks / fixture build) also needs no other build lock and >= 1.5 GB free memory
 *   - 2 locks (or a build already running, or too little memory) → wait, check every minute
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

const lockDir = () => process.env.HEAVY_LOCK_DIR || DEFAULT_DIR;
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** what a lock file says: { kind: 'offline'|'build', pid } — a lock with no "offline" line counts as a build — pure */
function parseLock(text) {
  const t = String(text || '');
  const pid = Number((/\bpid\s*[=:]\s*(\d+)/i.exec(t) || [])[1]) || 0;
  const kind = /\b(kind|job)\s*[=:]\s*offline\b/i.test(t) ? 'offline' : 'build';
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

/** may this job start now? — pure: { ok, why } */
function canStart(locks, kind, freeBytes) {
  if (locks.length >= MAX_SLOTS) return { ok: false, why: `${locks.length} locks held (${locks.map((l) => l.lane).join(', ')})` };
  if (kind === 'build') {
    const b = locks.find((l) => l.kind === 'build');
    if (b) return { ok: false, why: `a build is running (${b.lane})` };
    if (freeBytes < BUILD_FREE_BYTES) return { ok: false, why: `free memory ${(freeBytes / 2 ** 30).toFixed(2)} GB < 1.5 GB` };
  }
  return { ok: true, why: '' };
}

/**
 * Take a slot; waits (checking every minute) up to waitMin. Returns a release() function, or throws.
 * log: a function for the report lines (stale locks deleted, waiting).
 */
function take(lane, kind, { waitMin = 180, log = console.log, dir = lockDir(), pollMs = 60000, freeMem = os.freemem } = {}) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/.test(lane)) throw new Error(`HEAVY-LOCK refused: bad lane name ${lane}`);
  if (kind !== 'offline' && kind !== 'build') throw new Error(`HEAVY-LOCK refused: kind must be offline or build`);
  fs.mkdirSync(dir, { recursive: true });
  const mine = path.join(dir, `${lane}.lock`);
  const deadline = Date.now() + waitMin * 60000;
  let said = '';
  for (;;) {
    let locks = listLocks(dir);
    for (const l of locks) {
      if (l.ageMs > STALE_MS && !pidRunning(l.pid)) {
        try { fs.unlinkSync(l.file); log(`HEAVY-LOCK stale lock deleted: ${path.basename(l.file)} (${Math.round(l.ageMs / 60000)} min, pid ${l.pid || '?'} not running)`); } catch { /* gone */ }
      }
    }
    locks = listLocks(dir);
    const c = canStart(locks, kind, freeMem());
    if (c.ok) {
      try {
        const fd = fs.openSync(mine, 'wx');
        fs.writeSync(fd, `lane=${lane}\npid=${process.pid}\nstart=${new Date().toISOString()}\nkind=${kind}\n`);
        fs.closeSync(fd);
        // two lanes may have created at once: re-count, give the slot back when over the limit
        const after = listLocks(dir);
        if (after.length > MAX_SLOTS || (kind === 'build' && after.filter((l) => l.kind === 'build').length > 1)) {
          fs.unlinkSync(mine);
        } else {
          let released = false;
          const release = () => { if (released) return; released = true; try { fs.unlinkSync(mine); } catch { /* already gone */ } };
          process.on('exit', release);
          for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => { release(); process.exit(130); });
          return release;
        }
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        throw new Error(`HEAVY-LOCK refused: ${path.basename(mine)} already exists — this lane already holds a slot`);
      }
    }
    if (Date.now() > deadline) throw new Error(`HEAVY-LOCK gave up after ${waitMin} min: ${c.why || 'slot race'}`);
    if (c.why !== said) { log(`HEAVY-LOCK waiting: ${c.why || 'slot race'} — checking every minute`); said = c.why; }
    sleep(pollMs);
  }
}

module.exports = { take, listLocks, parseLock, canStart, pidRunning, MAX_SLOTS, STALE_MS, BUILD_FREE_BYTES };
