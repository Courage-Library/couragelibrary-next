#!/usr/bin/env node
/**
 * RELEASE-TRAIN-2 (owner, 1 Jan 2027) — "affected gates": a LOCAL speed aid for a lane. It runs only the offline gates
 * that read the lane's changed files. It never replaces anything: the train and push CI always run the FULL lists.
 * It fails closed: when in doubt a gate runs, and with no usable gate map the whole offline list runs.
 *
 *   node scripts/ci/affected-gates.cjs --build-map [--lane <lane>]
 *       clean tree only: runs every offline gate of ci-gates.yml once with scripts/ci/gate-trace-hook.cjs and writes the
 *       gate map for HEAD to <notes>/gate-map/<sha>.json (outside the repo). Run it in a clean checkout of main.
 *   node scripts/ci/affected-gates.cjs [--lane <lane>] [--base <ref>] [--list]
 *       picks the gates for the changes from the merge-base with --base (default origin/main) to the working tree
 *       (untracked files included), runs them (HEAVY-LOCK kind=offline) and prints
 *       AFFECTED: N/N passed on main <sha> (map <sha>; …)    — the line for the lane's READY-TRAIN marker.
 *       --list prints the choice with a reason per gate and runs nothing.
 *   node scripts/ci/affected-gates.cjs --self-test
 * <notes> = E:\cl-tools\notes\train (owner: the gate map stays outside the repo); TRAIN_NOTES_DIR overrides it (tests).
 *
 * A gate runs when: it is TSC or LINT; it is not in the map (new); its trace failed or is flagged (git sees the whole
 * tree, or a child ran untraced); the lane changes a file it read or probed; the lane adds, deletes or renames a file in
 * a folder it listed (or under a path it probed); or main changed one of its traced files after the map was built.
 * The whole list runs when: no map is an ancestor of the base, the map is > 20 commits or > 7 days behind the base, or
 * the lane changes package files, TS / lint / Next / Tailwind / PostCSS / OpenNext / wrangler config, .github/** or
 * scripts/ci/**.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const HOOK = path.join(__dirname, 'gate-trace-hook.cjs');
const WF = path.join(ROOT, '.github', 'workflows', 'ci-gates.yml');
const ALWAYS = new Set(['TSC', 'LINT']);
const MAP_MAX_COMMITS = 20;
const MAP_MAX_DAYS = 7;
const FULL_RX = [
  /^package(-lock)?\.json$/, /^tsconfig[^/]*\.json$/, /^eslint\.config\.[cm]?js$/, /^\.eslintrc/, /^next\.config\.[cm]?[jt]s$/,
  /^tailwind\.config\./, /^postcss\.config\./, /^open-next\.config\./, /^wrangler\.jsonc?$/, /^\.github\//, /^scripts\/ci\//,
  /^\.gitignore$/, /^\.gitattributes$/, /^\.npmrc$/, /^\.nvmrc$/,
];

const notesDir = () => process.env.TRAIN_NOTES_DIR || 'E:\\cl-tools\\notes\\train';
const mapDir = () => path.join(notesDir(), 'gate-map');
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : ''; };
const git = (args, cwd = ROOT) => spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const gitOut = (args, cwd) => { const r = git(args, cwd); return r.status === 0 ? r.stdout.trim() : null; };

/** the parent folders of a repo path, nearest first, ending with '' (the root) — pure */
function parents(p) {
  const out = [];
  let d = path.posix.dirname(p);
  while (d && d !== '.' && d !== '/') { out.push(d); d = path.posix.dirname(d); }
  out.push('');
  return out;
}

/** `git diff --name-status -M` lines (+ untracked as A) → [{ status, path, oldPath }] — pure */
function parseNameStatus(text, untracked = []) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    const st = parts[0][0];
    if ((st === 'R' || st === 'C') && parts.length >= 3) out.push({ status: st, path: parts[2], oldPath: parts[1] });
    else if (parts.length >= 2) out.push({ status: st, path: parts[1] });
  }
  for (const u of untracked) if (u.trim()) out.push({ status: 'A', path: u.trim() });
  return out;
}

/** why the whole list must run for these changes, or '' — pure */
function fullReason(changes) {
  for (const c of changes) for (const p of [c.path, c.oldPath].filter(Boolean)) if (FULL_RX.some((r) => r.test(p))) return `${p} changed`;
  return '';
}

/**
 * The gate choice — pure.
 * gates: [{ id, cmd }] (the workflow's list) · map: { gates: { id: { status, files, dirs, flags } } } or null
 * changes: [{ status, path, oldPath }] · drift: repo paths main changed after the map was built · stale: reason or ''
 * → { full: reason|'', picked: [{ id, why }], skipped: [id] }
 */
function selectGates({ gates, map, changes, drift = [], stale = '' }) {
  const full = !map ? 'no usable gate map' : stale || fullReason(changes);
  if (full) return { full, picked: gates.map((g) => ({ id: g.id, why: 'full list' })), skipped: [] };
  const picked = [];
  const skipped = [];
  for (const g of gates) {
    const t = map.gates[g.id];
    let why = '';
    if (ALWAYS.has(g.id)) why = 'always';
    else if (!t) why = 'not in the map (new gate)';
    else if (t.status !== 0) why = `trace run failed (exit ${t.status})`;
    else if ((t.flags || []).length) why = `trace flag ${t.flags.join('+')}`;
    else {
      const files = new Set(t.files || []);
      const dirs = new Set(t.dirs || []);
      const touches = (p, addOrDelete) => {
        if (files.has(p)) return `reads ${p}`;
        if (addOrDelete) {
          for (const d of parents(p)) {
            if (dirs.has(d)) return `lists ${d || '(root)'}/ (${p} added or removed)`;
            if (d && files.has(d)) return `probes ${d} (${p} added or removed)`;
          }
        }
        return '';
      };
      for (const c of changes) {
        why = touches(c.path, c.status !== 'M' && c.status !== 'T') || (c.oldPath ? touches(c.oldPath, true) : '');
        if (why) break;
      }
      if (!why) for (const p of drift) { if (files.has(p) || parents(p).some((d) => dirs.has(d))) { why = `trace stale: main changed ${p}`; break; } }
    }
    if (why) picked.push({ id: g.id, why }); else skipped.push(g.id);
  }
  return { full: '', picked, skipped };
}

/** merge a gate's trace lines (one JSON line per process) — pure: { files, dirs, flags } or null when empty */
function mergeTrace(text) {
  const files = new Set(); const dirs = new Set(); const flags = new Set();
  let n = 0;
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    let j; try { j = JSON.parse(line); } catch { flags.add('bad-trace'); continue; }
    n++;
    (j.files || []).forEach((f) => files.add(f)); (j.dirs || []).forEach((d) => dirs.add(d)); (j.flags || []).forEach((f) => flags.add(f));
  }
  if (!n) return null;
  return { files: [...files].sort(), dirs: [...dirs].sort(), flags: [...flags].sort() };
}

function loadGates() {
  const { parseOfflineGates } = require('./run-offline-local.cjs');
  return parseOfflineGates(fs.readFileSync(WF, 'utf8'));
}

/** the newest map whose sha is an ancestor of base: { map, sha, behind, stale } or null */
function pickMap(base, cwd = ROOT, dir = mapDir()) {
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => /^[0-9a-f]{40}\.json$/.test(n)); } catch { return null; }
  let best = null;
  for (const n of names) {
    const sha = n.slice(0, 40);
    if (git(['merge-base', '--is-ancestor', sha, base], cwd).status !== 0) continue;
    const behind = Number(gitOut(['rev-list', '--count', `${sha}..${base}`], cwd));
    if (!Number.isFinite(behind)) continue;
    if (!best || behind < best.behind) best = { sha, behind };
  }
  if (!best) return null;
  let map;
  try { map = JSON.parse(fs.readFileSync(path.join(dir, `${best.sha}.json`), 'utf8')); } catch { return null; }
  if (!map || map.sha !== best.sha || !map.gates) return null;
  const ageDays = (Date.now() - Date.parse(map.built || 0)) / 86400000;
  const stale = best.behind > MAP_MAX_COMMITS ? `gate map ${best.sha.slice(0, 8)} is ${best.behind} commits behind (> ${MAP_MAX_COMMITS})`
    : !(ageDays <= MAP_MAX_DAYS) ? `gate map ${best.sha.slice(0, 8)} is ${Number.isFinite(ageDays) ? ageDays.toFixed(1) : '?'} days old (> ${MAP_MAX_DAYS})` : '';
  return { map, sha: best.sha, behind: best.behind, stale };
}

function laneName() {
  const l = arg('--lane') || (gitOut(['rev-parse', '--abbrev-ref', 'HEAD']) || 'lane').replace(/[^A-Za-z0-9._-]+/g, '-');
  return l.toUpperCase().slice(0, 60);
}

/** run gates like run-offline-local.cjs (same command, same log handling); returns failed ids */
function runGates(list, logDir) {
  const { failDetail } = require('./run-offline-local.cjs');
  const failed = [];
  for (const g of list) {
    const t = Date.now();
    const r = spawnSync(g.cmd, { cwd: ROOT, shell: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60 * 1000 });
    const pass = r.status === 0;
    let detail = '';
    if (!pass) {
      failed.push(g.id);
      const out = `${r.stdout || ''}\n${r.stderr || ''}`;
      let kept = 'log not written';
      try {
        const { mask } = require(path.join(ROOT, 'scripts', 'db', 'safe-net.cjs'));
        fs.mkdirSync(logDir, { recursive: true });
        const f = path.join(logDir, `${g.id}.log`);
        fs.writeFileSync(f, mask(`# ${g.id} exit ${r.status}${r.error ? ` (${r.error.code || r.error.message})` : ''} · ${new Date().toISOString()}\n# CMD ${g.cmd}\n${out}`));
        kept = `log ${f}`;
      } catch (e) { kept = `log not written (${e.code || e.message})`; }
      detail = ` — ${failDetail(out).join(' | ') || '(no FAIL / Error line)'} · ${kept}`;
    }
    console.log(`${pass ? 'PASS' : 'FAIL'} ${g.id} (${Math.round((Date.now() - t) / 1000)} s)${detail}`);
  }
  return failed;
}

function buildMap() {
  if ((gitOut(['status', '--porcelain']) || '').length) { console.log('AFFECTED-MAP refused: the tree is not clean (the map must describe a commit)'); return 1; }
  const sha = gitOut(['rev-parse', 'HEAD']);
  const gates = loadGates();
  const release = require('./heavy-lock.cjs').take(laneName(), 'offline');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-trace-'));
  const out = { version: 1, sha, built: new Date().toISOString(), node: process.version, gates: {} };
  const t0 = Date.now();
  try {
    for (const g of gates) {
      if (ALWAYS.has(g.id)) { out.gates[g.id] = { status: 0, always: true, files: [], dirs: [], flags: [] }; continue; }
      const traceFile = path.join(tmp, `${g.id}.jsonl`);
      const env = { ...process.env, GATE_TRACE_ROOT: ROOT, GATE_TRACE_OUT: traceFile, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require "${HOOK.replace(/\\/g, '/')}"`.trim() };
      const t = Date.now();
      const r = spawnSync(g.cmd, { cwd: ROOT, shell: true, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60 * 1000 });
      let trace = null;
      try { trace = mergeTrace(fs.readFileSync(traceFile, 'utf8')); } catch { trace = null; }
      const status = r.status === null ? -1 : r.status;
      out.gates[g.id] = trace ? { status, ...trace } : { status: status === 0 ? -2 : status, files: [], dirs: [], flags: ['no-trace'] };
      const e = out.gates[g.id];
      console.log(`${status === 0 ? 'TRACE' : 'FAIL '} ${g.id} (${Math.round((Date.now() - t) / 1000)} s) files ${e.files.length} dirs ${e.dirs.length}${e.flags.length ? ` flags ${e.flags.join('+')}` : ''}`);
    }
  } finally { release(); fs.rmSync(tmp, { recursive: true, force: true }); }
  fs.mkdirSync(mapDir(), { recursive: true });
  const f = path.join(mapDir(), `${sha}.json`);
  fs.writeFileSync(f, JSON.stringify(out));
  const vals = Object.values(out.gates);
  console.log(`AFFECTED-MAP: ${sha.slice(0, 8)} — ${vals.length} gates, ${vals.filter((v) => v.status !== 0).length} failed, ${vals.filter((v) => (v.flags || []).length).length} flagged (always run) in ${Math.round((Date.now() - t0) / 1000)} s → ${f}`);
  return vals.some((v) => v.status !== 0) ? 1 : 0;
}

/** the changes of the working tree against the merge-base with baseRef — { base, changes } */
function laneChanges(baseRef, cwd = ROOT) {
  const base = gitOut(['merge-base', 'HEAD', baseRef], cwd);
  if (!base) throw new Error(`no merge-base with ${baseRef}`);
  const ns = gitOut(['diff', '--name-status', '-M', base], cwd) || '';
  const untracked = (gitOut(['ls-files', '--others', '--exclude-standard'], cwd) || '').split('\n').filter(Boolean);
  return { base, changes: parseNameStatus(ns, untracked) };
}

/** everything the selection needs for a base + changes: { picked, skipped, full, mapSha } */
function choose(base, changes, cwd = ROOT) {
  const gates = loadGates();
  const m = pickMap(base, cwd);
  let drift = [];
  if (m && !m.stale && m.behind > 0) drift = (gitOut(['diff', '--name-only', m.sha, base], cwd) || '').split('\n').filter(Boolean);
  const sel = selectGates({ gates, map: m && m.map, changes, drift, stale: m ? m.stale : '' });
  return { ...sel, gates, mapSha: m ? m.sha : '' };
}

function main() {
  if (process.argv.includes('--build-map')) return buildMap();
  const baseRef = arg('--base') || 'origin/main';
  const { base, changes } = laneChanges(baseRef);
  const sel = choose(base, changes);
  const byId = new Map(sel.gates.map((g) => [g.id, g]));
  if (process.argv.includes('--list')) {
    for (const p of sel.picked) console.log(`RUN  ${p.id} — ${p.why}`);
    console.log(`AFFECTED-LIST: ${sel.picked.length} of ${sel.gates.length} gates for ${changes.length} changed file(s) on main ${base.slice(0, 8)} (map ${sel.mapSha ? sel.mapSha.slice(0, 8) : 'none'})${sel.full ? ` — FULL LIST: ${sel.full}` : ''}`);
    return 0;
  }
  if (sel.full) console.log(`AFFECTED: running the FULL offline list — ${sel.full}`);
  const release = require('./heavy-lock.cjs').take(laneName(), 'offline');
  const t0 = Date.now();
  let failed;
  try {
    failed = runGates(sel.picked.map((p) => byId.get(p.id)), path.join(os.homedir(), 'cl-gate-logs', `affected-${new Date().toISOString().replace(/[:.]/g, '-')}`));
  } finally { release(); }
  const n = sel.picked.length;
  console.log(`AFFECTED: ${n - failed.length}/${n} passed on main ${base.slice(0, 8)} (map ${sel.mapSha ? sel.mapSha.slice(0, 8) : 'none'}; ${n} of ${sel.gates.length} gates${sel.full ? `; full list: ${sel.full}` : ''}) in ${Math.round((Date.now() - t0) / 1000)} s${failed.length ? ` · FAILED ${failed.join(', ')}` : ''}`);
  return failed.length ? 1 : 0;
}

module.exports = { selectGates, parseNameStatus, fullReason, mergeTrace, parents, pickMap, laneChanges, choose, loadGates, ALWAYS, FULL_RX };

if (require.main === module) {
  if (process.argv.includes('--self-test')) process.exit(require('./test_release_train.cjs').run(['affected']) ? 0 : 1);
  process.exit(main());
}
