/**
 * RELEASE-TRAIN-2 (owner, 1 Jan 2027) — records which repo files a gate reads, for the gate map of
 * scripts/ci/affected-gates.cjs (a LOCAL speed aid only; push CI always runs the full lists).
 * Loaded with NODE_OPTIONS="--require <this file>" and GATE_TRACE_ROOT / GATE_TRACE_OUT set; child node processes
 * inherit it. It prints nothing and changes no behaviour: it wraps fs and child_process calls, then appends one JSON
 * line per process to GATE_TRACE_OUT at exit:
 *   files  paths read or probed (read, exists, stat, open), relative to the root
 *   dirs   folders listed
 *   flags  'git-tree'        the process ran git ls-files / grep / diff / log / show / status (sees the whole tree)
 *          'child-untraced'  it started a child with its own env and without this hook (its reads are unknown)
 * A gate with a flag, no line or a failed run always runs (fail closed). node_modules and .git are not recorded.
 */
'use strict';
const ROOT = process.env.GATE_TRACE_ROOT;
const OUT = process.env.GATE_TRACE_OUT;
if (ROOT && OUT) {
  const fs = require('fs');
  const path = require('path');
  const cp = require('child_process');
  const { fileURLToPath } = require('url');
  const files = new Set();
  const dirs = new Set();
  const flags = new Set();
  const rootAbs = path.resolve(ROOT);
  const rel = (p) => {
    try {
      let s = p;
      if (s instanceof URL) s = fileURLToPath(s);
      else if (Buffer.isBuffer(s)) s = s.toString();
      if (typeof s !== 'string' || !s) return null;
      const r = path.relative(rootAbs, path.resolve(s)).split(path.sep).join('/');
      if (r.startsWith('..') || path.isAbsolute(r)) return null;
      if (r === 'node_modules' || r.startsWith('node_modules/') || r === '.git' || r.startsWith('.git/')) return null;
      return r;
    } catch { return null; }
  };
  const note = (set) => (p) => { const r = rel(p); if (r !== null) set.add(r); };
  const addFile = note(files);
  const addDir = note(dirs);
  const wrap = (obj, name, add) => {
    const orig = obj && obj[name];
    if (typeof orig !== 'function') return;
    const w = function (p, ...rest) { add(p); return orig.call(this, p, ...rest); };
    // keep the function's own properties (e.g. fs.realpathSync.native, promisify.custom)
    for (const k of Reflect.ownKeys(orig)) {
      if (k === 'length' || k === 'prototype') continue;
      try { Object.defineProperty(w, k, Object.getOwnPropertyDescriptor(orig, k)); } catch { /* not configurable */ }
    }
    obj[name] = w;
  };
  for (const n of ['readFileSync', 'readFile', 'existsSync', 'statSync', 'lstatSync', 'stat', 'lstat', 'openSync', 'open', 'createReadStream', 'accessSync', 'access', 'realpathSync']) wrap(fs, n, addFile);
  for (const n of ['readdirSync', 'readdir', 'opendirSync', 'opendir']) wrap(fs, n, addDir);
  if (fs.promises) {
    for (const n of ['readFile', 'stat', 'lstat', 'open', 'access']) wrap(fs.promises, n, addFile);
    for (const n of ['readdir', 'opendir']) wrap(fs.promises, n, addDir);
  }
    const GIT_TREE = /\bgit(\.exe)?["']?\s+(?:-C\s+\S+\s+|-c\s+\S+\s+)*(ls-files|grep|diff|log|show|status|ls-tree|cat-file)\b/;
  for (const n of ['spawnSync', 'execSync', 'execFileSync', 'spawn', 'exec', 'execFile', 'fork']) {
    const orig = cp[n];
    if (typeof orig !== 'function') continue;
    cp[n] = function (...args) {
      try {
        const words = [];
        for (const a of args) {
          if (typeof a === 'string') words.push(a);
          else if (Array.isArray(a)) words.push(...a.map(String));
        }
        const cmd = words.join(' ');
        if (GIT_TREE.test(cmd)) flags.add('git-tree');
        const opts = args.find((a) => a && typeof a === 'object' && !Array.isArray(a));
        const isGit = /^\s*["']?git(\.exe)?["']?(\s|$)/.test(cmd);
        if (!isGit && opts && opts.env && !String(opts.env.NODE_OPTIONS || '').includes('gate-trace-hook.cjs')) flags.add('child-untraced');
      } catch { /* never break the gate */ }
      return orig.apply(this, args);
    };
  }
  process.on('exit', () => {
    try { fs.appendFileSync(OUT, JSON.stringify({ pid: process.pid, files: [...files], dirs: [...dirs], flags: [...flags] }) + '\n'); } catch { /* the gate then counts as untraced */ }
  });
}
