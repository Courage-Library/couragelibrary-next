#!/usr/bin/env node
/**
 * BACKUP-INCREMENTAL — offline gate for scripts/db/backup-chain.cjs and its wiring in scripts/db/backup-resilient.cjs.
 * No database: a FAKE SERVER (tables of JSON lines; rows + md5 computed like the server's string_agg) and a fake runner
 * that drives the real chain module exactly as backup-resilient.cjs does (findPrevious → planBackup → carryInto →
 * download the rest → verify EVERY file against the server → sealed manifest). Scratch folder in the OS temp dir.
 * (End-to-end on a local PostgreSQL: scripts/db/test-backup-resilience.cjs R-8.)
 *   I-1 first backup → full; I-2 unchanged → every table carried, 0 data bytes downloaded; I-3 one table changed → only
 *   it downloaded; I-4 new / dropped tables; I-5 restore from the chain = a full backup = the server, also when a copy is
 *   lost (resolved through an earlier backup), and a lost copy with a tampered source FAILS
 *   N-1 … N-9 negative controls (each must force a FULL download, never a skip); M-1 … M-3 mutated chain modules are
 *   caught by those controls; S-1 … S-3 static wiring of backup-resilient.cjs (verification and limits unchanged)
 * Run: node scripts/test_backup_incremental.cjs
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const CHAIN_PATH = path.join(ROOT, 'scripts/db/backup-chain.cjs');
const chain = require(CHAIN_PATH);
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

let passed = 0;
let failed = 0;
let negatives = 0;
function test(name, fn) {
  if (/^N-|^M-/.test(name)) negatives++;
  try {
    const info = fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 600)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-incremental-'));
const SCHEMAS = ['public', 'auth'];
let clock = 0;

/** a fake server: { "schema.table": [json lines in key order] } */
function makeServer() {
  const srv = {};
  const rowsOf = (n, tag) => Array.from({ length: n }, (_, i) => JSON.stringify({ id: i + 1, tag, body: `${tag}-${i}-${'x'.repeat(i % 17)}` }));
  srv['public.exam_doc_versions'] = rowsOf(400, 'doc');
  srv['public.questions'] = rowsOf(120, 'q');
  srv['public.empty_table'] = [];
  srv['auth.users'] = rowsOf(15, 'u');
  srv['auth.sessions'] = rowsOf(30, 's');
  return srv;
}
const serverHashes = (srv) => Object.fromEntries(Object.entries(srv).map(([k, lines]) => [k, { rows: lines.length, md5: chain.contentMd5OfLines(lines) }]));

/**
 * The fake runner: the same steps as backup-resilient.cjs backup() step 2a + 3 (findPrevious, planBackup, carryInto,
 * download the rest, verify every file vs the server, seal). Returns { dir, manifest, downloadedBytes }.
 */
function runBackup(base, label, srv, { full = false, local = true, hashes, lib = chain } = {}) {
  const stamp = `2026-12-08T00-00-${String(++clock).padStart(4, '0')}`;
  const dir = path.join(base, `${label}-${stamp}-resilient`);
  fs.mkdirSync(dir, { recursive: true });
  const keys = Object.keys(srv).sort();
  const prev = full ? null : lib.findPrevious(base, { local, schemas: SCHEMAS, exclude: dir });
  const server = hashes === undefined ? serverHashes(srv) : hashes;
  const plan = lib.planBackup({ prev, keys, server, full });
  const entries = new Map(keys.map((k) => [k, { schema: k.split('.')[0], table: k.split('.')[1], attempts: 0 }]));
  const carried = new Set();
  for (const [k, c] of plan.carry) {
    const f = lib.carryInto(plan.base, c, dir);
    if (f) {
      Object.assign(entries.get(k), f);
      carried.add(k);
    }
  }
  let downloadedBytes = 0;
  for (const k of keys) {
    if (carried.has(k)) continue;
    const file = path.join(dir, `${k}.ndjson`);
    const body = srv[k].map((l) => l + '\n').join('');
    fs.writeFileSync(file, body);
    downloadedBytes += Buffer.byteLength(body);
    Object.assign(entries.get(k), { carriedFrom: null, file: path.basename(file), rows: srv[k].length, attempts: 1, sha256: chain.sha256File(file), contentMd5: chain.fileContentMd5(file), bytes: fs.statSync(file).size, error: null });
  }
  // step 3: EVERY file (carried or downloaded) against the live server
  const live = serverHashes(srv);
  const tables = [...entries.values()];
  const problems = [];
  for (const e of tables) {
    const key = `${e.schema}.${e.table}`;
    const f = path.join(dir, e.file || '');
    if (!e.file || !fs.existsSync(f)) { problems.push(`${key}: file missing`); continue; }
    if (chain.sha256File(f) !== e.sha256) problems.push(`${key}: sha256 mismatch`);
    if (e.rows !== live[key].rows) problems.push(`${key}: rows ≠ live`);
    if (chain.fileContentMd5(f) !== live[key].md5) problems.push(`${key}: content hash ≠ live`);
  }
  for (const k of keys) if (!tables.some((e) => `${e.schema}.${e.table}` === k)) problems.push(`${k}: not in manifest`);
  const manifest = {
    method: 'BACKUP-RESILIENT-1', version: 'BACKUP-RESILIENCE-1', label, stamp, schemas: SCHEMAS, local, schema: null, tables, orphansReported: [],
    verified: problems.length === 0, problems,
    incremental: { mode: plan.mode, reason: plan.reason, base: plan.base, chainLength: plan.chainLength, carried: carried.size, downloaded: keys.length - carried.size },
    liveAtEnd: Object.fromEntries(Object.entries(live).map(([k, v]) => [k, v.rows])),
  };
  manifest.seal = chain.sealOf(manifest);
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1));
  return { dir, manifest, downloadedBytes, plan };
}
const inc = (r) => r.manifest.incremental;
const entry = (r, k) => r.manifest.tables.find((e) => `${e.schema}.${e.table}` === k);
const freshBase = (name) => {
  const d = path.join(TMP, name);
  fs.mkdirSync(d, { recursive: true });
  return d;
};
/** rewrite a manifest (optionally keeping a valid seal, as a careful tamper would) */
function editManifest(dir, fn, reseal) {
  const p = path.join(dir, 'manifest.json');
  const m = JSON.parse(fs.readFileSync(p, 'utf8'));
  fn(m);
  if (reseal) m.seal = chain.sealOf(m);
  fs.writeFileSync(p, JSON.stringify(m, null, 1));
}
/** the restored content of a backup: { table: lines } (throws if the restore does not verify) */
function restored(dir, lib = chain) {
  const r = lib.restoreContent(dir);
  if (!r.ok) throw new Error(`restore failed: ${r.problems.slice(0, 3).join('; ')}`);
  return Object.fromEntries([...r.tables].map(([k, t]) => [k, t.lines]));
}
const sameContent = (a, b) => JSON.stringify(Object.keys(a).sort().map((k) => [k, a[k]])) === JSON.stringify(Object.keys(b).sort().map((k) => [k, b[k]]));

try {
  // ---------- I: behaviour ----------
  const A = freshBase('main');
  const srv = makeServer();
  const totalBytes = Object.values(srv).reduce((a, l) => a + Buffer.byteLength(l.map((x) => x + '\n').join('')), 0);
  let b0, b1, b2, b3;

  test('I-1 first backup (no previous) → FULL, every table downloaded, verified', () => {
    b0 = runBackup(A, 'pre-a', srv);
    assert(b0.manifest.verified, b0.manifest.problems.join('; '));
    assert(inc(b0).mode === 'full' && /no previous backup/.test(inc(b0).reason) && inc(b0).carried === 0, JSON.stringify(inc(b0)));
    assert(b0.downloadedBytes === totalBytes, 'all bytes downloaded');
    return `${b0.downloadedBytes} bytes`;
  });

  test('I-2 nothing changed → INCREMENTAL link 1, every table carried, 0 data bytes downloaded, verified', () => {
    b1 = runBackup(A, 'pre-b', srv);
    assert(b1.manifest.verified, b1.manifest.problems.join('; '));
    assert(inc(b1).mode === 'incremental' && inc(b1).chainLength === 1 && inc(b1).carried === 5 && inc(b1).downloaded === 0, JSON.stringify(inc(b1)));
    assert(b1.downloadedBytes === 0, `${b1.downloadedBytes} bytes downloaded`);
    const e = entry(b1, 'public.exam_doc_versions');
    assert(e.carriedFrom && e.carriedFrom.backup === path.basename(b0.dir) && e.carriedFrom.origin === path.basename(b0.dir) && fs.existsSync(path.join(b1.dir, e.file)), 'carriedFrom + own copy on disk');
    return `carried ${inc(b1).carried}/5, 0 / ${totalBytes} bytes`;
  });

  test('I-3 one table changed on the server → only that table downloaded, the rest carried, verified', () => {
    srv['auth.sessions'] = [...srv['auth.sessions'], JSON.stringify({ id: 999, tag: 's', body: 'new' })];
    b2 = runBackup(A, 'pre-c', srv);
    assert(b2.manifest.verified, b2.manifest.problems.join('; '));
    assert(inc(b2).mode === 'incremental' && inc(b2).chainLength === 2 && inc(b2).downloaded === 1 && inc(b2).carried === 4, JSON.stringify(inc(b2)));
    assert(!entry(b2, 'auth.sessions').carriedFrom && /server hash changed/.test(b2.plan.skipped['auth.sessions']), 'sessions downloaded');
    assert(entry(b2, 'public.exam_doc_versions').carriedFrom.origin === path.basename(b0.dir), 'origin kept through the chain');
    return `downloaded ${b2.downloadedBytes} of ${totalBytes} bytes`;
  });

  test('I-4 a new table is downloaded; a dropped table is not carried; every server table is in the manifest', () => {
    srv['public.new_table'] = ['{"id":1}'];
    const dropped = srv['public.empty_table'];
    delete srv['public.empty_table'];
    b3 = runBackup(A, 'pre-d', srv);
    assert(b3.manifest.verified, b3.manifest.problems.join('; '));
    assert(!entry(b3, 'public.new_table').carriedFrom && !entry(b3, 'public.empty_table'), 'new downloaded, dropped absent');
    assert(b3.manifest.tables.length === Object.keys(srv).length, 'every server table present');
    srv['public.empty_table'] = dropped;
    delete srv['public.new_table'];
    return `${inc(b3).downloaded} downloaded, ${inc(b3).carried} carried`;
  });

  test('I-5 RESTORE: rebuilding from the incremental chain = a full backup = the server (also through a lost copy)', () => {
    const b4 = runBackup(A, 'pre-e', srv); // carries from b3 (and b0 through it)
    assert(inc(b4).mode === 'incremental' && inc(b4).carried >= 4, JSON.stringify(inc(b4)));
    const F = freshBase('full-ref');
    const fullRef = runBackup(F, 'full', srv, { full: true });
    const fromChain = restored(b4.dir);
    assert(sameContent(fromChain, restored(fullRef.dir)), 'chain restore ≠ full backup restore');
    assert(sameContent(fromChain, srv), 'chain restore ≠ the server');
    // a lost own copy: resolved through the carriedFrom chain (sha256-checked)
    const e = entry(b4, 'public.exam_doc_versions');
    fs.rmSync(path.join(b4.dir, e.file));
    const r = chain.restoreContent(b4.dir);
    const via = r.tables.get('public.exam_doc_versions').via;
    assert(r.ok && via.length >= 2 && sameContent(restored(b4.dir), srv), `resolved via ${via.join(' → ')}`);
    // the same lost copy with EVERY earlier copy in the chain tampered → the restore FAILS (never silently wrong)
    const chainDirs = [b0, b1, b2, b3].map((b) => b.dir);
    const keep = chainDirs.map((d) => fs.readFileSync(path.join(d, e.file)));
    for (const d of chainDirs) fs.appendFileSync(path.join(d, e.file), '{"id":-1}\n');
    const bad = chain.restoreContent(b4.dir);
    // one intact copy at the origin is enough again (resolution skips the tampered links, each sha256-checked)
    fs.writeFileSync(path.join(b0.dir, e.file), keep[0]);
    const mid = chain.restoreContent(b4.dir);
    chainDirs.forEach((d, i) => fs.writeFileSync(path.join(d, e.file), keep[i]));
    assert(!bad.ok && /public\.exam_doc_versions/.test(bad.problems.join(' ')), 'tampered chain accepted');
    assert(mid.ok && sameContent(Object.fromEntries([...mid.tables].map(([k, t]) => [k, t.lines])), srv), 'intact origin not found');
    return `${Object.keys(fromChain).length} tables identical; lost copy resolved via ${via.length - 1} earlier link(s); all copies tampered → restore fails`;
  });

  // ---------- N: negative controls — each must force a FULL download, never a skip ----------
  /** a verified full + a base for the controls */
  const setup = (name) => {
    const B = freshBase(name);
    const s = makeServer();
    const base = runBackup(B, 'base', s);
    return { B, s, base };
  };

  test('N-1 previous manifest hash altered (and resealed) → that table downloaded in full', () => {
    const { B, s, base } = setup('n1');
    editManifest(base.dir, (m) => { m.tables.find((e) => e.table === 'questions').contentMd5 = 'f'.repeat(32); }, true);
    const r = runBackup(B, 'next', s);
    assert(r.manifest.verified && inc(r).mode === 'incremental', JSON.stringify(inc(r)));
    assert(!entry(r, 'public.questions').carriedFrom && inc(r).downloaded === 1, JSON.stringify(inc(r)));
    return r.plan.skipped['public.questions'];
  });

  test('N-2 previous manifest altered WITHOUT a valid seal → no previous backup → FULL', () => {
    const { B, s, base } = setup('n2');
    editManifest(base.dir, (m) => { m.tables.find((e) => e.table === 'questions').rows = 1; }, false);
    const r = runBackup(B, 'next', s);
    assert(r.manifest.verified && inc(r).mode === 'full' && inc(r).carried === 0 && /seal/.test(inc(r).reason), JSON.stringify(inc(r)));
    return inc(r).reason;
  });

  test('N-3 previous manifest rows altered (resealed) → that table downloaded in full', () => {
    const { B, s, base } = setup('n3');
    editManifest(base.dir, (m) => { m.tables.find((e) => e.table === 'users').rows = 14; }, true);
    const r = runBackup(B, 'next', s);
    assert(!entry(r, 'auth.users').carriedFrom && inc(r).downloaded === 1 && r.manifest.verified, JSON.stringify(inc(r)));
    return r.plan.skipped['auth.users'];
  });

  test('N-4 stored file of the previous backup altered → that table downloaded in full', () => {
    const { B, s, base } = setup('n4');
    fs.appendFileSync(path.join(base.dir, 'public.exam_doc_versions.ndjson'), '{"id":0}\n');
    const r = runBackup(B, 'next', s);
    assert(!entry(r, 'public.exam_doc_versions').carriedFrom && inc(r).downloaded === 1 && r.manifest.verified, JSON.stringify(inc(r)));
    return r.plan.skipped['public.exam_doc_versions'];
  });

  test('N-5 stored file altered AND its manifest sha256 + md5 rewritten to match (resealed) → downloaded (server hash disagrees)', () => {
    const { B, s, base } = setup('n5');
    const f = path.join(base.dir, 'public.questions.ndjson');
    const lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
    lines[0] = lines[0].replace('"q"', '"Q"');
    fs.writeFileSync(f, lines.map((l) => l + '\n').join(''));
    editManifest(base.dir, (m) => { const e = m.tables.find((x) => x.table === 'questions'); e.sha256 = chain.sha256File(f); e.contentMd5 = chain.fileContentMd5(f); }, true);
    const r = runBackup(B, 'next', s);
    assert(!entry(r, 'public.questions').carriedFrom && inc(r).downloaded === 1 && r.manifest.verified, JSON.stringify(inc(r)));
    return r.plan.skipped['public.questions'];
  });

  test('N-6 missing chain file (the previous backup lost a table file) → that table downloaded in full', () => {
    const { B, s, base } = setup('n6');
    fs.rmSync(path.join(base.dir, 'auth.sessions.ndjson'));
    const r = runBackup(B, 'next', s);
    assert(!entry(r, 'auth.sessions').carriedFrom && inc(r).downloaded === 1 && r.manifest.verified, JSON.stringify(inc(r)));
    return r.plan.skipped['auth.sessions'];
  });

  test('N-7 --full → every table downloaded, nothing carried', () => {
    const { B, s } = setup('n7');
    const r = runBackup(B, 'next', s, { full: true });
    assert(inc(r).mode === 'full' && inc(r).reason === '--full' && inc(r).carried === 0 && inc(r).downloaded === 5 && r.manifest.verified, JSON.stringify(inc(r)));
    return 'all 5 downloaded';
  });

  test(`N-8 chain limit: after ${chain.MAX_INCREMENTAL_LINKS} incremental links the next backup is FULL, then the chain restarts`, () => {
    const { B, s } = setup('n8');
    const seq = [];
    for (let i = 0; i < chain.MAX_INCREMENTAL_LINKS + 2; i++) seq.push(runBackup(B, `link${i}`, s));
    const modes = seq.map((r) => `${inc(r).mode[0]}${inc(r).chainLength}`);
    for (let i = 0; i < chain.MAX_INCREMENTAL_LINKS; i++) assert(inc(seq[i]).mode === 'incremental' && inc(seq[i]).chainLength === i + 1, modes.join(' '));
    const lim = seq[chain.MAX_INCREMENTAL_LINKS];
    assert(inc(lim).mode === 'full' && /chain limit/.test(inc(lim).reason) && inc(lim).carried === 0, modes.join(' '));
    assert(inc(seq[chain.MAX_INCREMENTAL_LINKS + 1]).chainLength === 1, modes.join(' '));
    return `base f0 then ${modes.join(' ')}`;
  });

  test('N-9 other cases treated as NO previous backup / full: server hashes unavailable; other target kind; newest unverified backup ignored', () => {
    const { B, s } = setup('n9');
    const noHash = runBackup(B, 'nohash', s, { hashes: null });
    assert(inc(noHash).mode === 'full' && /server hashes unavailable/.test(inc(noHash).reason), JSON.stringify(inc(noHash)));
    const other = runBackup(B, 'project-kind', s, { local: false });
    assert(inc(other).mode === 'full' && /other target kind/.test(inc(other).reason), JSON.stringify(inc(other)));
    const C = freshBase('n9b');
    const good = runBackup(C, 'good', s);
    const broken = runBackup(C, 'broken', s);
    editManifest(broken.dir, (m) => { m.verified = false; }, true); // a failed backup is never a base
    const r = runBackup(C, 'after', s);
    assert(inc(r).base === path.basename(good.dir), `base ${inc(r).base}`);
    return 'hashes unavailable → full; project vs local → full; unverified skipped';
  });

  // ---------- M: the controls have teeth — mutated chain modules must be caught ----------
  /** the chain module with each [from, to] replaced (every anchor must occur exactly once) */
  const mutate = (...pairs) => {
    let src = fs.readFileSync(CHAIN_PATH, 'utf8');
    for (const [from, to] of pairs) {
      assert(src.split(from).length === 2, `anchor not found once: ${from.slice(0, 50)}`);
      src = src.replace(from, to);
    }
    const m = new Module(CHAIN_PATH, module);
    m.filename = CHAIN_PATH;
    m.paths = Module._nodeModulePaths(path.dirname(CHAIN_PATH));
    m._compile(src, CHAIN_PATH);
    return m.exports;
  };
  const carriesTampered = (lib, tamper) => {
    const B = freshBase(`m-${crypto.randomBytes(3).toString('hex')}`);
    const s = makeServer();
    const base = runBackup(B, 'base', s, { lib });
    tamper(base);
    const r = runBackup(B, 'next', s, { lib });
    return r.manifest.tables.some((e) => e.carriedFrom && e.table === 'questions');
  };

  test('M-1 a chain module WITHOUT the sha256 checks (before and after the copy) would carry an altered file — caught', () => {
    const lib = mutate(
      ["if (sha256File(src) !== e.sha256) return { carry: false, reason: 'stored file sha256 ≠ manifest (altered)' };", ''],
      ['if (sha256File(dest) !== c.entry.sha256 || fileContentMd5(dest) !== c.entry.contentMd5) {', 'if (fileContentMd5(dest) !== c.entry.contentMd5) {'],
    );
    const lines = (f) => fs.readFileSync(f, 'utf8');
    // extra blank lines: rows and the content md5 stay equal, only the sha256 of the stored file differs
    const tamper = (b) => { const f = path.join(b.dir, 'public.questions.ndjson'); fs.writeFileSync(f, lines(f) + '\n\n'); };
    assert(carriesTampered(lib, tamper) === true, 'mutation not observable');
    assert(carriesTampered(chain, tamper) === false, 'the real module carried a file whose sha256 differs');
    return 'mutant carries; real module downloads';
  });

  test('M-2 a chain module that trusts the previous manifest md5 (no re-hash of the stored file, before or after the copy) — caught by N-5', () => {
    const lib = mutate(
      ["if (contentMd5OfLines(lines) !== server.md5) return { carry: false, reason: 'stored file content hash ≠ server' };", ''],
      ['if (sha256File(dest) !== c.entry.sha256 || fileContentMd5(dest) !== c.entry.contentMd5) {', 'if (sha256File(dest) !== c.entry.sha256) {'],
    );
    const tamper = (b) => {
      const f = path.join(b.dir, 'public.questions.ndjson');
      const l = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
      l[0] = l[0].replace('"q"', '"Q"');
      fs.writeFileSync(f, l.map((x) => x + '\n').join(''));
      editManifest(b.dir, (m) => { m.tables.find((x) => x.table === 'questions').sha256 = chain.sha256File(f); }, true);
    };
    assert(carriesTampered(lib, tamper) === true, 'mutation not observable');
    assert(carriesTampered(chain, tamper) === false, 'the real module carried a tampered file');
    return 'mutant carries; real module downloads';
  });

  test('M-3 a chain module without the chain limit never makes a full backup again (N-8 catches it)', () => {
    const lib = mutate(['if (chainLength(prev.manifest) >= MAX_INCREMENTAL_LINKS) return', 'if (false) return']);
    const B = freshBase('m3');
    const s = makeServer();
    let last;
    for (let i = 0; i <= chain.MAX_INCREMENTAL_LINKS + 1; i++) last = runBackup(B, `l${i}`, s, { lib });
    assert(inc(last).mode === 'incremental' && inc(last).chainLength === chain.MAX_INCREMENTAL_LINKS + 1, JSON.stringify(inc(last)));
    return `mutant reaches link ${inc(last).chainLength}`;
  });

  // ---------- S: static wiring of backup-resilient.cjs ----------
  const SRC = read('scripts/db/backup-resilient.cjs');
  test('S-1 backup-resilient uses the chain: findPrevious → planBackup → carryInto; queue = tables not carried; --full stripped from the label', () => {
    assert(/const chain = require\('\.\/backup-chain\.cjs'\);/.test(SRC), 'require');
    assert(/const FULL = ARGS\.includes\('--full'\);/.test(SRC) && /a !== '--full'/.test(SRC), '--full');
    assert(/chain\.findPrevious\(dir0, \{ local: !!target\.local, schemas: SCHEMAS, exclude: dir \}\)/.test(SRC), 'findPrevious same kind');
    assert(/chain\.planBackup\(\{ prev, keys: tables\.map/.test(SRC) && /chain\.carryInto\(plan\.base, c, dir\)/.test(SRC), 'plan + carry');
    assert(/const queue = tables\.filter\(\(tb\) => !carried\.has\(`\$\{tb\.s\}\.\$\{tb\.t\}`\)\);/.test(SRC), 'queue');
    assert(/Object\.assign\(entry, \{ carriedFrom: null, file:/.test(SRC), 'a re-dumped carried table loses carriedFrom');
    assert(/manifest\.seal = chain\.sealOf\(manifest\);[^\n]*\n\s+fs\.writeFileSync\(path\.join\(dir, 'manifest\.json'\)/.test(SRC), 'seal last, then write');
  });
  test('S-2 verification unchanged: EVERY manifest entry (carried or not) checked for sha256, rows and content hash = live', () => {
    const v = SRC.slice(SRC.indexOf('const problems = [];'), SRC.indexOf('manifest.problems = problems;'));
    assert(/for \(const e of manifest\.tables\) \{/.test(v) && !/carriedFrom/.test(v), 'no carried exemption');
    assert(/if \(sha256File\(f\) !== e\.sha256\)/.test(v) && /if \(e\.rows !== live\[key\]\.rows\)/.test(v) && /if \(fileContentMd5\(f\) !== live\[key\]\.md5\)/.test(v) && /not in manifest/.test(v), 'checks');
    assert(/manifest\.tables = \[\.\.\.entries\.values\(\)\];\n\s+manifest\.liveAtEnd/.test(SRC), 'all entries in the manifest');
  });
  test('S-3 no retries added, no timeouts raised: the pre-hash is read once; limits as before', () => {
    const pre = SRC.slice(SRC.indexOf('// 2a. BACKUP-INCREMENTAL'), SRC.indexOf('const plan = chain.planBackup'));
    assert((pre.match(/liveCheck\(/g) || []).length === 1 && !/for \(/.test(pre) && !/sleep\(/.test(pre), 'one attempt');
    assert(/const MAX_ATTEMPTS = 3;/.test(SRC) && /const MAX_BATCH_FAILURES = 5;/.test(SRC) && /setTimeout\(\(\) => c\.end\(\)\.catch\(\(\) => \{\}\), 300000\)/.test(SRC), 'limits');
    assert(chain.MAX_INCREMENTAL_LINKS === 6, 'MAX_INCREMENTAL_LINKS');
  });
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(`\nBACKUP-INCREMENTAL: ${passed}/${passed + failed} passed (${negatives} negative controls)`);
process.exit(failed ? 1 : 0);
