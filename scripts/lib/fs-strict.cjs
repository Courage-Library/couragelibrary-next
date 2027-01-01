'use strict';
/**
 * FS-STRICT (CI-HYGIENE-2, owner 1 Jan 2027; backlog GATE-RESOLVER-FLAKE): "missing" is not the same as "could not look".
 * fs.existsSync answers false on ANY error, so a file held for a moment by antivirus or load (EBUSY / EPERM / EACCES)
 * read as "unresolved" in AUTH-UX-1 (30eb7db1), and a temp-file rename hit EPERM in ROLLBACK-CHAIN-PROBE-SAFE (d3422511).
 *
 *   existsStrict(p)          true when p exists; false ONLY on ENOENT / ENOTDIR. EBUSY / EPERM / EACCES: one retry after
 *                            RETRY_MS, then an Error naming the real code. Any other code: that Error at once.
 *   renameStrict(from, to)   fs.renameSync with the same single retry on EBUSY / EPERM / EACCES; otherwise the real error.
 *
 * The last argument (deps) is for the gate only: { statSync, renameSync, sleep, retryMs }.
 * Gate: scripts/test_fs_strict.cjs (FS-STRICT). Backlog rule: a lane that edits a resolver file converts it to existsStrict.
 */
const fs = require('fs');

const MISSING = new Set(['ENOENT', 'ENOTDIR']);
const TRANSIENT = new Set(['EBUSY', 'EPERM', 'EACCES']);
const RETRY_MS = 100;
const sleep = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

function fsError(e, what, retried) {
  const code = (e && e.code) || 'UNKNOWN';
  const err = new Error(`fs ${code} on ${what}${retried ? ' (after one retry)' : ''}`);
  err.code = code;
  err.cause = e;
  return err;
}

/** runs op; on a transient code waits once and runs it again; every other failure names its real code */
function once(op, what, deps) {
  const d = { sleep, retryMs: RETRY_MS, ...deps };
  try {
    return op(d);
  } catch (e) {
    if (!e || !TRANSIENT.has(e.code)) throw fsError(e, what, false);
    d.sleep(d.retryMs);
    try {
      return op(d);
    } catch (e2) {
      throw fsError(e2, what, true);
    }
  }
}

function existsStrict(p, deps = {}) {
  return once((d) => {
    try {
      (d.statSync || fs.statSync)(p);
      return true;
    } catch (e) {
      if (e && MISSING.has(e.code)) return false;
      throw e;
    }
  }, p, deps);
}

function renameStrict(from, to, deps = {}) {
  return once((d) => { (d.renameSync || fs.renameSync)(from, to); }, `rename ${from} -> ${to}`, deps);
}

module.exports = { existsStrict, renameStrict, MISSING, TRANSIENT, RETRY_MS };
