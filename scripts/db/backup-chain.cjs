/**
 * COURAGE LIBRARY — INCREMENTAL BACKUP CHAIN (BACKUP-INCREMENTAL; used by scripts/db/backup-resilient.cjs)
 *
 * Pure file logic — NO database connection here (the server hashes are passed in by the caller). Offline gate:
 * scripts/test_backup_incremental.cjs.
 *
 * Rule (owner, 2026-12-08): a table whose SERVER-SIDE hash (rows + md5 of its rows in key order) matches the previous
 * verified backup is not downloaded again; its file is COPIED from that backup into the new one (sha256-checked) and the
 * manifest entry records where it came from (carriedFrom). Every backup directory is therefore SELF-CONTAINED: a restore
 * never needs an earlier backup on disk (resolveTableFile still follows carriedFrom, sha256-checked, if a copy is lost).
 *
 * A table is carried ONLY if ALL of these agree — anything else downloads it in full (never a skip):
 *   - the previous backup is the most recent backup marked verified, of the same kind (local test vs project), same
 *     schemas, and its manifest SEAL (sha256 of the manifest without the seal) is intact — else: no previous backup
 *   - its chain is shorter than MAX_INCREMENTAL_LINKS — else: a full backup
 *   - the previous entry exists, has no error, and its file exists in that backup
 *   - sha256(stored file) = entry.sha256 (the stored file is unaltered)
 *   - rows: lines in the stored file = entry.rows = server rows now
 *   - md5: content md5 RECOMPUTED from the stored file = entry.contentMd5 = server md5 now (a tampered manifest hash or a
 *     tampered file cannot both match the server)
 * The copy is sha256-checked again after copying. The backup's own end check (rows + content hash of EVERY file vs the
 * live server, carried or downloaded) is unchanged: verified 100% means the same as for a full backup.
 *
 * MAX_INCREMENTAL_LINKS = 6: at most 6 incremental backups follow a full one; the 7th is full again. With the owner's
 * "backup before every DB write" that is one full download (~26 MB) per 7 writes, so the average stays near the
 * incremental cost, while no table's bytes go more than 6 backups without being re-read from the server — this bounds
 * the reach of any fault the hash comparison could not see (e.g. a bug in the carry path itself), and keeps the
 * provenance chain (carriedFrom) short enough to audit by hand.
 *
 * CLI (offline, reads only the backup directory; prints counts and hash prefixes, never row data):
 *   node scripts/db/backup-chain.cjs --verify <backup dir>
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_INCREMENTAL_LINKS = 6;
const MAX_RESOLVE_DEPTH = MAX_INCREMENTAL_LINKS + 1;
const METHOD = 'BACKUP-RESILIENT-1';

const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const fileLines = (file) => {
  const txt = fs.readFileSync(file, 'utf8');
  return txt === '' ? [] : txt.split('\n').filter((l) => l !== '');
};
/** = backup-resilient.cjs fileContentMd5: md5 of the lines joined by "\n" (= the server's string_agg in key order) */
const contentMd5OfLines = (lines) => crypto.createHash('md5').update(lines.join('\n'), 'utf8').digest('hex');
const fileContentMd5 = (file) => contentMd5OfLines(fileLines(file));
const tableKey = (e) => `${e.schema}.${e.table}`;

/** the seal: sha256 of the manifest without its seal field (detects any edit of a manifest after it was written) */
function sealOf(manifest) {
  const copy = { ...manifest };
  delete copy.seal;
  return crypto.createHash('sha256').update(JSON.stringify(copy)).digest('hex');
}
const sealIntact = (m) => !!m && typeof m.seal === 'string' && m.seal === sealOf(m);

function readManifest(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  } catch {
    return null;
  }
}

/** links since the last full backup (0 = this backup was full) */
const chainLength = (m) => (m && m.incremental && Number.isInteger(m.incremental.chainLength) ? m.incremental.chainLength : 0);

/**
 * The previous backup: the most recent *-resilient directory (by manifest stamp) marked verified, of the same kind.
 * If that one is broken (seal, method, kind) → no previous backup (never an older one: the chain base is the newest).
 * Returns { dir, name, manifest } or { none: reason }.
 */
function findPrevious(backupDir, { local, schemas, exclude } = {}) {
  let names;
  try {
    names = fs.readdirSync(backupDir).filter((d) => d.endsWith('-resilient'));
  } catch {
    return { none: 'backup directory unreadable' };
  }
  const cands = [];
  for (const name of names) {
    const dir = path.join(backupDir, name);
    if (exclude && path.resolve(dir) === path.resolve(exclude)) continue;
    const m = readManifest(dir);
    if (!m || m.verified !== true) continue;
    cands.push({ dir, name, manifest: m, stamp: String(m.stamp || '') });
  }
  if (!cands.length) return { none: 'no verified backup' };
  cands.sort((a, b) => (a.stamp < b.stamp ? 1 : a.stamp > b.stamp ? -1 : a.name < b.name ? 1 : -1));
  const p = cands[0];
  const m = p.manifest;
  if (m.method !== METHOD) return { none: `${p.name}: method ${m.method}` };
  if (!sealIntact(m)) return { none: `${p.name}: manifest seal missing or broken` };
  if (!!m.local !== !!local) return { none: `${p.name}: other target kind` };
  if (schemas && JSON.stringify(m.schemas) !== JSON.stringify(schemas)) return { none: `${p.name}: other schemas` };
  if (!Array.isArray(m.tables) || !m.tables.length) return { none: `${p.name}: no tables` };
  return { dir: p.dir, name: p.name, manifest: m };
}

/**
 * May this table be carried from the previous backup? server = { rows, md5 } computed by the server NOW.
 * Returns { carry: true, src, entry } or { carry: false, reason }.
 */
function checkCarry(prev, key, server) {
  if (!prev || !prev.manifest) return { carry: false, reason: 'no previous backup' };
  if (!server || typeof server.md5 !== 'string' || !Number.isInteger(server.rows)) return { carry: false, reason: 'no server hash' };
  const e = prev.manifest.tables.find((x) => tableKey(x) === key);
  if (!e) return { carry: false, reason: 'not in previous backup' };
  if (e.error) return { carry: false, reason: 'previous entry has an error' };
  if (e.contentMd5 !== server.md5) return { carry: false, reason: 'server hash changed (or previous manifest hash altered)' };
  if (e.rows !== server.rows) return { carry: false, reason: 'server rows changed (or previous manifest rows altered)' };
  if (!e.file || path.basename(e.file) !== e.file) return { carry: false, reason: 'previous entry has no file' };
  const src = path.join(prev.dir, e.file);
  if (!fs.existsSync(src)) return { carry: false, reason: 'stored file missing' };
  if (sha256File(src) !== e.sha256) return { carry: false, reason: 'stored file sha256 ≠ manifest (altered)' };
  const lines = fileLines(src);
  if (lines.length !== server.rows) return { carry: false, reason: 'stored file rows ≠ server' };
  if (contentMd5OfLines(lines) !== server.md5) return { carry: false, reason: 'stored file content hash ≠ server' };
  return { carry: true, src, entry: e };
}

/**
 * The plan for a new backup. keys = every table ("schema.table"); server = { key: { rows, md5 } } or null.
 * Returns { mode: 'full'|'incremental', reason, base, chainLength, carry: Map(key → checkCarry result), download: [key],
 * skipped: { key: reason } }.
 */
function planBackup({ prev, keys, server, full }) {
  const base = { carry: new Map(), download: [...keys], skipped: {} };
  if (full) return { ...base, mode: 'full', reason: '--full', base: null, chainLength: 0 };
  if (!prev || !prev.manifest) return { ...base, mode: 'full', reason: `no previous backup${prev && prev.none ? ` (${prev.none})` : ''}`, base: null, chainLength: 0 };
  if (chainLength(prev.manifest) >= MAX_INCREMENTAL_LINKS) return { ...base, mode: 'full', reason: `chain limit (${MAX_INCREMENTAL_LINKS} incremental links since the last full backup)`, base: null, chainLength: 0 };
  if (!server) return { ...base, mode: 'full', reason: 'server hashes unavailable', base: null, chainLength: 0 };
  const carry = new Map();
  const download = [];
  const skipped = {};
  for (const k of keys) {
    const c = checkCarry(prev, k, server[k]);
    if (c.carry) carry.set(k, c);
    else {
      download.push(k);
      skipped[k] = c.reason;
    }
  }
  return { mode: 'incremental', reason: `base ${prev.name}`, base: prev.name, chainLength: chainLength(prev.manifest) + 1, carry, download, skipped };
}

/**
 * Copy a carried table's file into the new backup and re-check it. Returns the manifest entry fields, or null when the
 * copy does not match (the caller then downloads the table in full).
 */
function carryInto(prevName, c, destDir) {
  const dest = path.join(destDir, c.entry.file);
  fs.copyFileSync(c.src, dest);
  if (sha256File(dest) !== c.entry.sha256 || fileContentMd5(dest) !== c.entry.contentMd5) {
    fs.rmSync(dest, { force: true });
    return null;
  }
  const origin = c.entry.carriedFrom ? c.entry.carriedFrom.origin || c.entry.carriedFrom.backup : prevName;
  return {
    file: c.entry.file,
    rows: c.entry.rows,
    batches: 0,
    resumes: 0,
    ms: 0,
    sha256: c.entry.sha256,
    contentMd5: c.entry.contentMd5,
    bytes: fs.statSync(dest).size,
    error: null,
    carriedFrom: { backup: prevName, file: c.entry.file, sha256: c.entry.sha256, contentMd5: c.entry.contentMd5, rows: c.entry.rows, origin },
  };
}

/**
 * The file holding a table's rows for a restore: the backup's own copy if it matches the entry; else (a lost copy) the
 * carriedFrom source in a sibling backup directory, sha256-checked, followed at most MAX_RESOLVE_DEPTH links.
 * Returns { file, via: [backup names] } or { error }.
 */
function resolveTableFile(dir, entry, depth = 0) {
  const own = entry.file && path.join(dir, entry.file);
  if (own && fs.existsSync(own) && sha256File(own) === entry.sha256) return { file: own, via: [path.basename(dir)] };
  const cf = entry.carriedFrom;
  if (!cf) return { error: own && fs.existsSync(own) ? 'file sha256 mismatch' : 'file missing' };
  if (depth >= MAX_RESOLVE_DEPTH) return { error: 'chain too long' };
  if (cf.sha256 !== entry.sha256 || cf.contentMd5 !== entry.contentMd5 || cf.rows !== entry.rows) return { error: 'carriedFrom hashes ≠ entry' };
  const srcDir = path.join(path.dirname(dir), cf.backup);
  const m = readManifest(srcDir);
  if (!m || m.verified !== true || !sealIntact(m)) return { error: `source ${cf.backup} missing or unverified` };
  const srcEntry = m.tables.find((x) => tableKey(x) === tableKey(entry));
  if (!srcEntry || srcEntry.sha256 !== entry.sha256 || srcEntry.contentMd5 !== entry.contentMd5) return { error: `source ${cf.backup} entry differs` };
  const r = resolveTableFile(srcDir, srcEntry, depth + 1);
  return r.error ? r : { file: r.file, via: [path.basename(dir), ...r.via] };
}

/**
 * RESTORE CONTENT from a backup (offline): every table of the manifest, carried tables resolved through the chain.
 * Each table's rows are checked: lines = rows, sha256 of the file = entry, content md5 = entry (which the backup proved
 * = the live server at backup time). Returns { ok, problems, tables: Map(key → { lines, rows, contentMd5, via }) }.
 */
function restoreContent(dir) {
  const m = readManifest(dir);
  const problems = [];
  const tables = new Map();
  if (!m) return { ok: false, problems: ['manifest unreadable'], tables };
  if (m.method !== METHOD || m.verified !== true) problems.push('manifest not verified');
  if (!sealIntact(m)) problems.push('manifest seal missing or broken');
  for (const e of m.tables || []) {
    const key = tableKey(e);
    const r = resolveTableFile(dir, e);
    if (r.error) {
      problems.push(`${key}: ${r.error}`);
      continue;
    }
    const lines = fileLines(r.file);
    const md5 = contentMd5OfLines(lines);
    if (lines.length !== e.rows) problems.push(`${key}: rows ${lines.length} ≠ manifest ${e.rows}`);
    if (md5 !== e.contentMd5) problems.push(`${key}: content hash ≠ manifest`);
    if (m.liveAtEnd && m.liveAtEnd[key] !== e.rows) problems.push(`${key}: rows ≠ live at backup time`);
    tables.set(key, { lines, rows: lines.length, contentMd5: md5, via: r.via });
  }
  return { ok: problems.length === 0, problems, tables, manifest: m };
}

module.exports = {
  MAX_INCREMENTAL_LINKS,
  sealOf,
  sealIntact,
  chainLength,
  findPrevious,
  checkCarry,
  planBackup,
  carryInto,
  resolveTableFile,
  restoreContent,
  fileContentMd5,
  contentMd5OfLines,
  sha256File,
};

if (require.main === module) {
  const i = process.argv.indexOf('--verify');
  const dir = i >= 0 ? process.argv[i + 1] : null;
  if (!dir) {
    console.log('usage: node scripts/db/backup-chain.cjs --verify <backup dir>');
    process.exit(1);
  }
  const r = restoreContent(path.resolve(dir));
  const viaOther = [...r.tables.values()].filter((t) => t.via.length > 1).length;
  const carried = (r.manifest && r.manifest.tables ? r.manifest.tables : []).filter((e) => e.carriedFrom).length;
  const rows = [...r.tables.values()].reduce((a, t) => a + t.rows, 0);
  console.log(`BACKUP-CHAIN verify ${path.basename(path.resolve(dir))}: ${r.tables.size} tables, ${rows} rows rebuilt (${carried} carried, ${viaOther} resolved through an earlier backup); ${r.ok ? 'every table = its manifest (rows + sha256 + content hash) — OK' : `FAILED — ${r.problems.slice(0, 5).join('; ')}`}`);
  process.exit(r.ok ? 0 : 1);
}
