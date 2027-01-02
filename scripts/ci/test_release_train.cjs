#!/usr/bin/env node
/**
 * RELEASE-TRAIN-2 (owner, 1 Jan 2027) — offline gate for the release train: scripts/ci/train.cjs, affected-gates.cjs,
 * gate-trace-hook.cjs and heavy-lock.cjs. No network, no DB; temp folders only (git repos made in the OS temp dir).
 *   node scripts/ci/test_release_train.cjs          every check; exit 1 on any failure
 * Each check has negative controls: what must be refused is refused.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const results = [];
function test(group, name, fn) {
  try {
    const d = fn();
    results.push({ group, ok: true });
    console.log(`PASS  ${name}${d ? ` — ${d}` : ''}`);
  } catch (e) {
    results.push({ group, ok: false });
    console.log(`FAIL  ${name} — ${e.message}`);
  }
}
function assert(c, m) { if (!c) throw new Error(m); }
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

// ───────────────────────────── affected-gates + trace hook ─────────────────────────────
function affected() {
  const ag = require('./affected-gates.cjs');
  const gates = ['TSC', 'LINT', 'A', 'B', 'C', 'D', 'E', 'NEW'].map((id) => ({ id, cmd: `node ${id}` }));
  const map = { sha: 'x', gates: {
    TSC: { status: 0, files: [], dirs: [], flags: [] }, LINT: { status: 0, files: [], dirs: [], flags: [] },
    A: { status: 0, files: ['app/a.tsx', 'scripts/test_a.cjs'], dirs: [], flags: [] },
    B: { status: 0, files: ['lib/b.ts'], dirs: ['app/(site)/admin'], flags: [] },
    C: { status: 0, files: ['lib/c.ts'], dirs: [], flags: ['git-tree'] },
    D: { status: 1, files: [], dirs: [], flags: [] },
    E: { status: 0, files: ['components/e.tsx', 'lib/new-thing'], dirs: [], flags: [] },
  } };
  const ids = (sel) => sel.picked.map((p) => p.id).join(',');

  test('affected', 'AG-1 a modified file picks only the gates that read it (+ TSC, LINT, flagged, failed, new)', () => {
    const s = ag.selectGates({ gates, map, changes: [{ status: 'M', path: 'app/a.tsx' }] });
    assert(!s.full && ids(s) === 'TSC,LINT,A,C,D,NEW', ids(s));
    assert(s.skipped.join() === 'B,E', `skipped ${s.skipped}`);
    return ids(s);
  });
  test('affected', 'AG-2 an added file in a listed folder picks the folder-lister; a modified one there does not', () => {
    const add = ag.selectGates({ gates, map, changes: [{ status: 'A', path: 'app/(site)/admin/x/page.tsx' }] });
    const mod = ag.selectGates({ gates, map, changes: [{ status: 'M', path: 'app/(site)/admin/x/page.tsx' }] });
    assert(add.picked.some((p) => p.id === 'B') && !mod.picked.some((p) => p.id === 'B'), `${ids(add)} / ${ids(mod)}`);
    return 'B on add only';
  });
  test('affected', 'AG-3 a probed missing path: adding a file under it picks the gate; a rename\'s old path counts', () => {
    const s = ag.selectGates({ gates, map, changes: [{ status: 'A', path: 'lib/new-thing/index.ts' }] });
    const r = ag.selectGates({ gates, map, changes: [{ status: 'R', path: 'lib/zzz.ts', oldPath: 'lib/b.ts' }] });
    assert(s.picked.some((p) => p.id === 'E') && r.picked.some((p) => p.id === 'B'), `${ids(s)} / ${ids(r)}`);
    return 'E (probe) · B (rename)';
  });
  test('affected', 'AG-4 fail closed: no map / stale map / package, config, .github or scripts/ci change → FULL list', () => {
    const none = ag.selectGates({ gates, map: null, changes: [] });
    const stale = ag.selectGates({ gates, map, changes: [], stale: 'gate map is 30 commits behind' });
    const cfg = ['package.json', 'package-lock.json', 'tsconfig.json', 'next.config.ts', 'eslint.config.mjs', 'postcss.config.mjs', 'wrangler.jsonc', '.github/workflows/ci-gates.yml', 'scripts/ci/x.cjs']
      .map((p) => ag.selectGates({ gates, map, changes: [{ status: 'M', path: p }] }));
    assert(none.full && none.picked.length === gates.length, 'no map');
    assert(stale.full && stale.picked.length === gates.length, 'stale');
    assert(cfg.every((s) => s.full && s.picked.length === gates.length), 'config');
    const ctl = ag.selectGates({ gates, map, changes: [{ status: 'M', path: 'components/e.tsx' }] });
    assert(!ctl.full, 'control: a component change is not a full run');
    return `${cfg.length} config paths + no map + stale map`;
  });
  test('affected', 'AG-5 drift: a gate whose traced file main changed after the map runs', () => {
    const s = ag.selectGates({ gates, map, changes: [], drift: ['components/e.tsx'] });
    assert(s.picked.some((p) => p.id === 'E' && /stale/.test(p.why)), ids(s));
    return 'E';
  });
  test('affected', 'AG-6 name-status parsing (M / A / D / R with score / untracked) and trace merging', () => {
    const c = ag.parseNameStatus('M\tapp/a.tsx\nR087\tlib/old.ts\tlib/new.ts\nD\tx.md\n', ['u/new.ts']);
    assert(c.length === 4 && c[1].status === 'R' && c[1].oldPath === 'lib/old.ts' && c[1].path === 'lib/new.ts' && c[3].status === 'A', JSON.stringify(c));
    const m = ag.mergeTrace('{"files":["a","b"],"dirs":["d"],"flags":[]}\n{"files":["b","c"],"dirs":[],"flags":["git-tree"]}\nnot json\n');
    assert(m.files.join() === 'a,b,c' && m.flags.join() === 'bad-trace,git-tree', JSON.stringify(m));
    assert(ag.mergeTrace('') === null, 'empty trace → null (untraced)');
    return 'ok';
  });
  test('affected', 'AG-7 the trace hook records reads, probes, listings, git tree reads and untraced children', () => {
    const dir = tmp('trace-root-');
    fs.mkdirSync(path.join(dir, 'd'));
    fs.writeFileSync(path.join(dir, 'x.txt'), 'x');
    fs.writeFileSync(path.join(dir, 'gate.cjs'), [
      "const fs = require('fs'); const cp = require('child_process'); const path = require('path');",
      "fs.readFileSync(path.join(__dirname, 'x.txt')); fs.existsSync(path.join(__dirname, 'missing.ts')); fs.readdirSync(path.join(__dirname, 'd'));",
      "cp.spawnSync('git', ['ls-files'], { cwd: __dirname }); cp.spawnSync(process.execPath, ['-e', '1'], { env: { PATH: process.env.PATH } });",
    ].join('\n'));
    const out = path.join(dir, 'trace.jsonl');
    const r = spawnSync(process.execPath, [path.join(dir, 'gate.cjs')], { cwd: dir, encoding: 'utf8', env: { ...process.env, GATE_TRACE_ROOT: dir, GATE_TRACE_OUT: out, NODE_OPTIONS: `--require "${path.join(__dirname, 'gate-trace-hook.cjs').replace(/\\/g, '/')}"` } });
    const t = ag.mergeTrace(fs.readFileSync(out, 'utf8'));
    fs.rmSync(dir, { recursive: true, force: true });
    assert(r.status === 0 && r.stdout === '', `gate exit ${r.status}, printed ${JSON.stringify(r.stdout)} (the hook must print nothing)`);
    for (const f of ['x.txt', 'missing.ts', 'gate.cjs']) assert(t.files.includes(f), `files ${t.files}`);
    assert(t.dirs.includes('d'), `dirs ${t.dirs}`);
    assert(t.flags.includes('git-tree') && t.flags.includes('child-untraced'), `flags ${t.flags}`);
    return `files ${t.files.length}, dirs ${t.dirs.length}, flags ${t.flags.join('+')}`;
  });
  test('affected', 'AG-8 the hook keeps fs function properties (realpathSync.native) and is inert without its env', () => {
    const r = spawnSync(process.execPath, ['-e', "const fs=require('fs');process.stdout.write(String(typeof fs.realpathSync.native)+' '+fs.readFileSync.name)"],
      { encoding: 'utf8', env: { ...process.env, GATE_TRACE_ROOT: os.tmpdir(), GATE_TRACE_OUT: path.join(os.tmpdir(), `t-${process.pid}.jsonl`), NODE_OPTIONS: `--require "${path.join(__dirname, 'gate-trace-hook.cjs').replace(/\\/g, '/')}"` } });
    try { fs.unlinkSync(path.join(os.tmpdir(), `t-${process.pid}.jsonl`)); } catch { /* none */ }
    const off = spawnSync(process.execPath, ['-e', "process.stdout.write(String(require('fs').readFileSync.toString().includes('add(p)')))"],
      { encoding: 'utf8', env: { ...process.env, GATE_TRACE_ROOT: '', NODE_OPTIONS: `--require "${path.join(__dirname, 'gate-trace-hook.cjs').replace(/\\/g, '/')}"` } });
    assert(r.stdout === 'function readFileSync', `got ${r.stdout}`);
    assert(off.stdout === 'false', 'without GATE_TRACE_* the hook wraps nothing');
    return 'ok';
  });
  test('affected', 'AG-9 the map and notes live outside the repo (default E:\\cl-tools\\notes\\train)', () => {
    const src = fs.readFileSync(path.join(__dirname, 'affected-gates.cjs'), 'utf8');
    assert(/'E:\\\\cl-tools\\\\notes\\\\train'/.test(src) && !/path\.join\(ROOT, ['"]gate-map/.test(src), 'map dir');
    return 'ok';
  });
}

// ───────────────────────────── heavy lock ─────────────────────────────
function lock() {
  const hl = require('./heavy-lock.cjs');
  test('lock', 'HL-1 two slots max; one build; stale lock (90 min, dead pid) removed; release deletes the file', () => {
    const dir = tmp('heavy-locks-');
    const opts = { dir, waitMin: 0, pollMs: 1, log: () => {}, freeMem: () => 4 * 2 ** 30 };
    const relA = hl.take('LANE-A', 'offline', opts);
    const relB = hl.take('LANE-B', 'build', opts);
    let refused = 0;
    try { hl.take('LANE-C', 'offline', opts); } catch { refused++; }
    relA();
    try { hl.take('LANE-D', 'build', opts); } catch { refused++; } // a build is running
    assert(refused === 2, `refused ${refused} of 2`);
    const relE = hl.take('LANE-E', 'offline', opts);
    relB(); relE();
    fs.writeFileSync(path.join(dir, 'OLD.lock'), 'lane=OLD\npid=999999\nkind=offline\n');
    const past = new Date(Date.now() - 2 * 3600 * 1000);
    fs.utimesSync(path.join(dir, 'OLD.lock'), past, past);
    const said = [];
    const relF = hl.take('LANE-F', 'offline', { ...opts, log: (l) => said.push(l) });
    const left = fs.readdirSync(dir);
    relF();
    const after = fs.readdirSync(dir);
    fs.rmSync(dir, { recursive: true, force: true });
    assert(!left.includes('OLD.lock') && said.some((l) => /stale lock deleted/.test(l)), `left ${left}`);
    assert(after.length === 0, `after release ${after}`);
    return 'ok';
  });
  test('lock', 'HL-2 lock text: no "offline" line counts as a build; memory floor 1.5 GB for builds', () => {
    assert(hl.parseLock('lane=X\npid=12\nkind=offline').kind === 'offline' && hl.parseLock('lane=X pid 12 building').kind === 'build', 'kind');
    assert(!hl.canStart([], 'build', 1e9).ok && hl.canStart([], 'build', 2e9).ok && hl.canStart([], 'offline', 1e6).ok, 'memory');
    return 'ok';
  });
  test('lock', 'HL-3 HEAVY-LOCK-RACE: a competitor created between our create and the re-count → our own lock is deleted, we retry and win later', () => {
    const dir = tmp('heavy-race-');
    const base = { dir, waitMin: 0.2, pollMs: 5, freeMem: () => 4 * 2 ** 30 };
    const seen = [];
    // a build competitor appears right after our exclusive create
    let planted = false;
    const rel = hl.take('LANE-A', 'build', {
      ...base,
      onCreated: () => { if (!planted) { planted = true; fs.writeFileSync(path.join(dir, 'LANE-B.lock'), 'lane=LANE-B\npid=1\nkind=build\n'); } },
      log: (l) => {
        seen.push(l);
        if (/slot race lost/.test(l)) {
          const files = fs.readdirSync(dir);
          assert(!files.includes('LANE-A.lock') && files.includes('LANE-B.lock'), `at the loss: ${files}`);
          fs.unlinkSync(path.join(dir, 'LANE-B.lock')); // the competitor finishes
        }
      },
    });
    const won = fs.readdirSync(dir);
    rel();
    assert(seen.some((l) => /slot race lost \(2 locks, 2 build\)/.test(l)) && won.join() === 'LANE-A.lock', `${seen.join(' | ')} · ${won}`);
    // offline: two offline competitors appear → 3 locks > 2 → we give ours back
    let planted2 = false;
    const seen2 = [];
    const rel2 = hl.take('LANE-C', 'offline', {
      ...base,
      onCreated: () => { if (!planted2) { planted2 = true; for (const n of ['X', 'Y']) fs.writeFileSync(path.join(dir, `${n}.lock`), `lane=${n}\npid=1\nkind=offline\n`); } },
      log: (l) => { seen2.push(l); if (/slot race lost/.test(l)) { assert(!fs.existsSync(path.join(dir, 'LANE-C.lock')), 'own lock kept after a loss'); fs.unlinkSync(path.join(dir, 'Y.lock')); } },
    });
    const won2 = fs.readdirSync(dir).sort();
    rel2();
    fs.rmSync(dir, { recursive: true, force: true });
    assert(seen2.some((l) => /slot race lost \(3 locks/.test(l)) && won2.join() === 'LANE-C.lock,X.lock', `${seen2.join(' | ')} · ${won2}`);
    return 'build + offline races: own lock deleted, retry won';
  });
  test('lock', 'HL-4 HEAVY-LOCK-RACE: simultaneous acquirers in separate processes — never 2 builds, never 3 slots (6 rounds)', () => {
    const dir = tmp('heavy-sim-');
    const child = path.join(dir, 'acq.cjs');
    const runner = path.join(dir, 'run.cjs');
    fs.writeFileSync(child, [
      "const fs = require('fs');",
      `const hl = require(${JSON.stringify(path.join(__dirname, 'heavy-lock.cjs'))});`,
      'const [d, lane, kind, startAt, holdMs, out] = process.argv.slice(2);',
      'while (Date.now() < Number(startAt)) { /* start together */ }',
      "const rel = hl.take(lane, kind, { dir: d, waitMin: 1, pollMs: 20, freeMem: () => 4 * 2 ** 30, log: (l) => { if (/race lost/.test(l)) fs.appendFileSync(out, `${lane} LOST 0\\n`); } });",
      'fs.appendFileSync(out, `${lane} ACQ ${Date.now()}\\n`);',
      'const until = Date.now() + Number(holdMs); while (Date.now() < until) { /* hold */ }',
      'fs.appendFileSync(out, `${lane} REL ${Date.now()}\\n`);',
      'rel();',
    ].join('\n'));
    fs.writeFileSync(runner, [
      "const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path');",
      'const [d, child] = process.argv.slice(2);',
      "const rounds = [['build', 2], ['build', 2], ['build', 3], ['offline', 3], ['offline', 3], ['offline', 4]];",
      '(async () => {',
      '  const res = [];',
      '  for (let i = 0; i < rounds.length; i++) {',
      '    const [kind, n] = rounds[i];',
      '    const lockDir = path.join(d, `locks-${i}`); fs.mkdirSync(lockDir);',
      '    const out = path.join(d, `out-${i}.txt`); fs.writeFileSync(out, "");',
      '    const startAt = Date.now() + 700;',
      '    await Promise.all(Array.from({ length: n }, (_, k) => new Promise((ok) => spawn(process.execPath, [child, lockDir, `L${k}`, kind, String(startAt), "250", out], { stdio: "ignore" }).on("exit", ok))));',
      '    res.push({ kind, n, lines: fs.readFileSync(out, "utf8").trim().split("\\n") });',
      '  }',
      '  process.stdout.write(JSON.stringify(res));',
      '})();',
    ].join('\n'));
    const r = spawnSync(process.execPath, [runner, dir, child], { encoding: 'utf8', timeout: 120000 });
    fs.rmSync(dir, { recursive: true, force: true });
    assert(r.status === 0, `runner exit ${r.status}: ${(r.stderr || '').slice(0, 300)}`);
    let losses = 0;
    for (const round of JSON.parse(r.stdout)) {
      const ev = round.lines.map((l) => l.split(' ')).filter((x) => x[1] !== 'LOST').map(([lane, e, t]) => ({ lane, e, t: Number(t) }));
      losses += round.lines.filter((l) => / LOST /.test(l)).length;
      const acq = ev.filter((x) => x.e === 'ACQ');
      assert(acq.length === round.n, `${round.kind}: ${acq.length} of ${round.n} acquired`);
      // the most holders at any moment (REL sorts before ACQ at the same ms: a slot handed over is not an overlap)
      let cur = 0; let most = 0;
      for (const x of ev.sort((a, b) => a.t - b.t || (a.e === 'REL' ? -1 : 1))) { cur += x.e === 'ACQ' ? 1 : -1; most = Math.max(most, cur); }
      const cap = round.kind === 'build' ? 1 : 2;
      assert(most <= cap, `${round.kind} ×${round.n}: ${most} held at once (cap ${cap})`);
    }
    return `6 rounds, all acquired in turn, caps held; ${losses} race loss(es) resolved by backoff`;
  });
  test('lock', 'HL-5 the CLI: --status lists; --lane/--kind -- <cmd> holds the slot during the command and returns its exit code', () => {
    const dir = tmp('heavy-cli-');
    const env = { ...process.env, HEAVY_LOCK_DIR: dir };
    const script = path.join(__dirname, 'heavy-lock.cjs');
    const held = spawnSync(process.execPath, [script, '--lane', 'CLI-T', '--kind', 'offline', '--', `node -e "process.exit(require('fs').existsSync(require('path').join(process.env.HEAVY_LOCK_DIR,'CLI-T.lock'))?7:0)"`], { env, encoding: 'utf8' });
    const st = spawnSync(process.execPath, [script, '--status'], { env, encoding: 'utf8' });
    const bad = spawnSync(process.execPath, [script, '--lane', 'CLI-T'], { env, encoding: 'utf8' });
    const left = fs.readdirSync(dir);
    fs.rmSync(dir, { recursive: true, force: true });
    assert(held.status === 7, `the lock file existed during the command → exit 7; got ${held.status}: ${held.stdout}`);
    assert(left.length === 0 && /0\/2 slots held/.test(st.stdout) && bad.status === 2, `left ${left} · ${st.stdout} · usage exit ${bad.status}`);
    return 'ok';
  });
  /**
   * LOCAL-BUILD-HEAP (owner named OK, 2 Jan 2027): kind=exclusive. The scenario runs against a heavy-lock module; the
   * negative control runs it against a copy with every `// EXCLUSIVE-CHECK` line removed, which must fail it.
   */
  const exclusiveScenario = (mod) => {
    const dir = tmp('heavy-excl-');
    const base = { dir, waitMin: 0.1, pollMs: 5, freeMem: () => 4 * 2 ** 30 };
    const plant = (lane, kind) => fs.writeFileSync(path.join(dir, `${lane}.lock`), `lane=${lane}\npid=${process.pid}\nkind=${kind}\n`);
    const out = {};
    try {
      // (a) exclusive waits for a held offline lock
      plant('HELD-OFF', 'offline');
      let waited = false; let early = false;
      const r1 = mod.take('EXCL', 'exclusive', { ...base, log: (l) => { if (/waiting/.test(l) && !waited) { waited = true; early = fs.existsSync(path.join(dir, 'EXCL.lock')); fs.unlinkSync(path.join(dir, 'HELD-OFF.lock')); } } });
      out.a = { waited, early, alone: fs.readdirSync(dir).join() === 'EXCL.lock' };
      r1();
      // (b) an offline acquirer waits while exclusive is held
      plant('HELD-EX', 'exclusive');
      waited = false; early = false;
      const r2 = mod.take('OFF', 'offline', { ...base, log: (l) => { if (/waiting/.test(l) && !waited) { waited = true; early = fs.existsSync(path.join(dir, 'OFF.lock')); fs.unlinkSync(path.join(dir, 'HELD-EX.lock')); } } });
      out.b = { waited, early, alone: fs.readdirSync(dir).join() === 'OFF.lock' };
      r2();
      // (c) a build acquirer waits while exclusive is held
      plant('HELD-EX', 'exclusive');
      waited = false;
      const r3 = mod.take('BLD', 'build', { ...base, log: (l) => { if (/waiting/.test(l) && !waited) { waited = true; fs.unlinkSync(path.join(dir, 'HELD-EX.lock')); } } });
      out.c = { waited };
      r3();
      // (d) races: an offline lock appears between exclusive's create and re-count → exclusive gives its lock back; and
      //     an exclusive lock appears during an offline take → the offline acquirer gives its lock back
      let lostD = false; let planted = false;
      const r4 = mod.take('EXCL', 'exclusive', { ...base, onCreated: () => { if (!planted) { planted = true; plant('RACER', 'offline'); } }, log: (l) => { if (/race lost/.test(l)) { lostD = !fs.existsSync(path.join(dir, 'EXCL.lock')); fs.unlinkSync(path.join(dir, 'RACER.lock')); } } });
      r4();
      let lostE = false; planted = false;
      const r5 = mod.take('OFF', 'offline', { ...base, onCreated: () => { if (!planted) { planted = true; plant('RACER', 'exclusive'); } }, log: (l) => { if (/race lost/.test(l)) { lostE = !fs.existsSync(path.join(dir, 'OFF.lock')); fs.unlinkSync(path.join(dir, 'RACER.lock')); } } });
      r5();
      out.d = { lostD, lostE };
    } catch (e) { out.error = e.message; }
    fs.rmSync(dir, { recursive: true, force: true });
    return out;
  };
  const exclusiveOk = (o) => !o.error && o.a.waited && !o.a.early && o.a.alone && o.b.waited && !o.b.early && o.b.alone && o.c.waited && o.d.lostD && o.d.lostE;
  test('lock', 'HL-6 LOCAL-BUILD-HEAP exclusive: waits for a held offline lock; offline + build wait while it is held; races give the lock back; negative control without the check FAILS', () => {
    const real = exclusiveScenario(hl);
    assert(exclusiveOk(real), `real module: ${JSON.stringify(real)}`);
    assert(hl.canStart([{ lane: 'X', kind: 'exclusive' }], 'offline', 4e9).ok === false && hl.canStart([{ lane: 'O', kind: 'offline' }], 'exclusive', 4e9).ok === false && hl.canStart([], 'exclusive', 1e9).ok === false && hl.canStart([], 'exclusive', 2e9).ok, 'canStart exclusive rules (incl. 1.5 GB floor)');
    const src = fs.readFileSync(path.join(__dirname, 'heavy-lock.cjs'), 'utf8');
    const stripped = src.split('\n').filter((l) => !/\/\/ EXCLUSIVE-CHECK\s*$/.test(l)).join('\n');
    const removed = src.split('\n').length - stripped.split('\n').length;
    assert(removed === 5, `negative control strips the 5 EXCLUSIVE-CHECK lines (found ${removed})`);
    const d = tmp('heavy-neg-');
    fs.writeFileSync(path.join(d, 'heavy-lock-no-exclusive.cjs'), stripped);
    const neg = exclusiveScenario(require(path.join(d, 'heavy-lock-no-exclusive.cjs')));
    fs.rmSync(d, { recursive: true, force: true });
    assert(!exclusiveOk(neg), `negative control passed — the test would not catch a missing check: ${JSON.stringify(neg)}`);
    assert(!neg.a.waited && !neg.a.alone, `negative control: without the check exclusive starts beside the held offline lock (${JSON.stringify(neg)})`);
    return 'exclusive rules hold; the copy without the 5 checked lines fails (exclusive started beside a held offline lock)';
  });
  test('lock', 'HL-7 LOCAL-BUILD-HEAP exclusive in separate processes started together (4 rounds: 1 exclusive + 2 offline): exclusive never overlaps another holder', () => {
    const dir = tmp('heavy-xsim-');
    const child = path.join(dir, 'acq.cjs');
    fs.writeFileSync(child, [
      "const fs = require('fs');",
      `const hl = require(${JSON.stringify(path.join(__dirname, 'heavy-lock.cjs'))});`,
      'const [d, lane, kind, startAt, holdMs, out] = process.argv.slice(2);',
      'while (Date.now() < Number(startAt)) { /* start together */ }',
      'const rel = hl.take(lane, kind, { dir: d, waitMin: 1, pollMs: 20, freeMem: () => 4 * 2 ** 30, log: () => {} });',
      'fs.appendFileSync(out, `${lane} ${kind} ACQ ${Date.now()}\\n`);',
      'const until = Date.now() + Number(holdMs); while (Date.now() < until) { /* hold */ }',
      'fs.appendFileSync(out, `${lane} ${kind} REL ${Date.now()}\\n`);',
      'rel();',
    ].join('\n'));
    const runner = path.join(dir, 'run.cjs');
    fs.writeFileSync(runner, [
      "const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path');",
      'const [d, child] = process.argv.slice(2);',
      '(async () => {',
      '  const res = [];',
      '  for (let i = 0; i < 4; i++) {',
      '    const lockDir = path.join(d, `locks-${i}`); fs.mkdirSync(lockDir);',
      '    const out = path.join(d, `out-${i}.txt`); fs.writeFileSync(out, "");',
      '    const startAt = Date.now() + 700;',
      "    const jobs = [['X', 'exclusive'], ['O1', 'offline'], ['O2', 'offline']];",
      '    await Promise.all(jobs.map(([lane, kind]) => new Promise((ok) => spawn(process.execPath, [child, lockDir, lane, kind, String(startAt), "250", out], { stdio: "ignore" }).on("exit", ok))));',
      '    res.push(fs.readFileSync(out, "utf8").trim().split("\\n"));',
      '  }',
      '  process.stdout.write(JSON.stringify(res));',
      '})();',
    ].join('\n'));
    const r = spawnSync(process.execPath, [runner, dir, child], { encoding: 'utf8', timeout: 180000 });
    fs.rmSync(dir, { recursive: true, force: true });
    assert(r.status === 0, `runner exit ${r.status}: ${(r.stderr || '').slice(0, 300)}`);
    for (const lines of JSON.parse(r.stdout)) {
      const ev = lines.map((l) => l.split(' ')).map(([lane, kind, e, t]) => ({ lane, kind, e, t: Number(t) }));
      assert(ev.filter((x) => x.e === 'ACQ').length === 3, `all 3 acquired: ${lines.join(' | ')}`);
      let cur = 0; let most = 0; let xHeld = false; let overlap = false;
      for (const x of ev.sort((a, b) => a.t - b.t || (a.e === 'REL' ? -1 : 1))) {
        if (x.e === 'ACQ') { if (xHeld || (x.kind === 'exclusive' && cur > 0)) overlap = true; cur++; if (x.kind === 'exclusive') xHeld = true; } else { cur--; if (x.kind === 'exclusive') xHeld = false; }
        most = Math.max(most, cur);
      }
      assert(!overlap && most <= 2, `exclusive overlapped another holder (most ${most}): ${lines.join(' | ')}`);
    }
    return '4 rounds: every job ran, exclusive always alone';
  });
  test('lock', 'HL-8 LOCAL-BUILD-HEAP server-checks-local: 3072 MB heap only at >= 3 GB free, else the old options; takes the exclusive lock itself; refuses under a non-exclusive slot', () => {
    const sc = path.join(__dirname, 'server-checks-local.cjs');
    const tdir = tmp('sc-plan-');
    const env = { ...process.env }; delete env.HEAVY_LOCK_HELD;
    const plan = (gb, extraEnv = {}) => spawnSync(process.execPath, [sc, '--plan', `--free-gb=${gb}`, `--temp=${tdir}`, '--lane=PLAN-T'], { env: { ...env, ...extraEnv }, encoding: 'utf8' });
    const hi = plan(3); const lo = plan(2.99); const held = plan(4, { HEAVY_LOCK_HELD: 'exclusive' }); const bad = plan(4, { HEAVY_LOCK_HELD: 'offline' });
    fs.rmSync(tdir, { recursive: true, force: true });
    assert(/build NODE_OPTIONS: --stack-trace-limit=100 --max-old-space-size=3072\s*$/.test(hi.stdout), `3 GB free: ${hi.stdout}`);
    assert(/build NODE_OPTIONS: --stack-trace-limit=100\s*$/.test(lo.stdout), `2.99 GB free: old options ${lo.stdout}`);
    assert(/lock: exclusive as PLAN-T/.test(hi.stdout) && /exclusive, already held/.test(held.stdout), `lock line: ${hi.stdout} · ${held.stdout}`);
    assert(bad.status === 1 && /takes an EXCLUSIVE lock itself/.test(bad.stdout), `under an offline slot: ${bad.status} ${bad.stdout}`);
    const src = fs.readFileSync(sc, 'utf8');
    assert((src.match(/max-old-space-size/g) || []).length === 2 && /NODE_OPTIONS: BUILD_NODE_OPTIONS/.test(src), 'the heap flag appears only in the one decision (and its header line)');
    const yml = fs.readFileSync(path.join(ROOT, '.github/workflows/ci-gates.yml'), 'utf8');
    assert(!/3072/.test(yml), 'no CI workflow change');
    return 'heap rule + lock + refusal ok';
  });
  /**
   * EXCLUSIVE-STARVATION (owner named OK, 2 Jan 2027). A waiting exclusive acquirer writes <LANE>.pending-exclusive;
   * new offline / build acquirers wait while it exists. The negative control strips the one `// PENDING-CHECK` line.
   */
  const starvationScenario = (modPath) => {
    const mod = require(modPath);
    const dir = tmp('heavy-starve-');
    const base = { dir, waitMin: 0.1, pollMs: 5, freeMem: () => 4 * 2 ** 30 };
    const out = {};
    try {
      // (a) an exclusive acquirer that waits writes its marker; it is gone once it acquires
      fs.writeFileSync(path.join(dir, 'HELD.lock'), `lane=HELD\npid=${process.pid}\nkind=offline\n`);
      let markerWhileWaiting = false;
      const r1 = mod.take('EXCL', 'exclusive', { ...base, log: (l) => { if (/waiting/.test(l) && fs.existsSync(path.join(dir, 'HELD.lock'))) { markerWhileWaiting = fs.existsSync(path.join(dir, 'EXCL.pending-exclusive')); fs.unlinkSync(path.join(dir, 'HELD.lock')); } } });
      out.a = { markerWhileWaiting, markerAfter: fs.existsSync(path.join(dir, 'EXCL.pending-exclusive')) };
      r1();
      // (b) a new offline acquirer waits while a (live) marker exists, with a free slot
      fs.writeFileSync(path.join(dir, 'X.pending-exclusive'), `lane=X\npid=${process.pid}\nkind=pending-exclusive\n`);
      let waited = false; let earlyLock = false;
      const r2 = mod.take('OFF', 'offline', { ...base, log: (l) => { if (/waiting/.test(l) && !waited) { waited = true; earlyLock = fs.existsSync(path.join(dir, 'OFF.lock')); fs.unlinkSync(path.join(dir, 'X.pending-exclusive')); } } });
      out.b = { waited, earlyLock };
      r2();
      // (c) a build acquirer waits too
      fs.writeFileSync(path.join(dir, 'X.pending-exclusive'), `lane=X\npid=${process.pid}\nkind=pending-exclusive\n`);
      waited = false;
      const r3 = mod.take('BLD', 'build', { ...base, log: (l) => { if (/waiting/.test(l) && !waited) { waited = true; fs.unlinkSync(path.join(dir, 'X.pending-exclusive')); } } });
      out.c = { waited };
      r3();
      // (d) a stale marker (> 90 min, dead pid) is deleted and does not block
      const stale = path.join(dir, 'GONE.pending-exclusive');
      fs.writeFileSync(stale, 'lane=GONE\npid=999999\nkind=pending-exclusive\n');
      const old = new Date(Date.now() - 2 * 3600 * 1000); fs.utimesSync(stale, old, old);
      const logs = [];
      const r4 = mod.take('OFF', 'offline', { ...base, log: (l) => logs.push(l) });
      out.d = { staleDeleted: !fs.existsSync(stale) && logs.some((l) => /stale marker deleted: GONE/.test(l)), waited: logs.some((l) => /waiting/.test(l)) };
      r4();
      // (e) the marker is removed when the exclusive acquirer gives up
      fs.writeFileSync(path.join(dir, 'HELD.lock'), `lane=HELD\npid=${process.pid}\nkind=offline\n`);
      try { mod.take('EXCL2', 'exclusive', { ...base, waitMin: 0.001 }); out.e = { threw: false }; } catch { out.e = { threw: true, markerLeft: fs.existsSync(path.join(dir, 'EXCL2.pending-exclusive')) }; }
    } catch (e) { out.error = e.message; }
    fs.rmSync(dir, { recursive: true, force: true });
    return out;
  };
  const starvationOk = (o) => !o.error && o.a.markerWhileWaiting && !o.a.markerAfter && o.b.waited && !o.b.earlyLock && o.c.waited && o.d.staleDeleted && !o.d.waited && o.e.threw && !o.e.markerLeft;
  /** processes: O1 holds, X (exclusive) starts waiting, then O2 (offline) arrives with a slot free → X must run before O2 */
  const starvationRace = (modPath) => {
    const dir = tmp('heavy-starve-p-');
    const child = path.join(dir, 'acq.cjs');
    fs.writeFileSync(child, [
      "const fs = require('fs');",
      'const [mod, d, lane, kind, startAt, holdMs, out] = process.argv.slice(2);',
      'const hl = require(mod);',
      'while (Date.now() < Number(startAt)) { /* wait for my start */ }',
      'const rel = hl.take(lane, kind, { dir: d, waitMin: 1, pollMs: 20, freeMem: () => 4 * 2 ** 30, log: () => {} });',
      'fs.appendFileSync(out, `${lane} ACQ ${Date.now()}\\n`);',
      'const until = Date.now() + Number(holdMs); while (Date.now() < until) { /* hold */ }',
      'fs.appendFileSync(out, `${lane} REL ${Date.now()}\\n`);',
      'rel();',
    ].join('\n'));
    const runner = path.join(dir, 'run.cjs');
    fs.writeFileSync(runner, [
      "const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path');",
      'const [mod, d, child] = process.argv.slice(2);',
      'const lockDir = path.join(d, "locks"); fs.mkdirSync(lockDir); const out = path.join(d, "out.txt"); fs.writeFileSync(out, "");',
      'const t0 = Date.now() + 800;',
      "const jobs = [['O1', 'offline', 0, 900], ['X', 'exclusive', 200, 300], ['O2', 'offline', 450, 300]];",
      'Promise.all(jobs.map(([lane, kind, at, hold]) => new Promise((ok) => spawn(process.execPath, [child, mod, lockDir, lane, kind, String(t0 + at), String(hold), out], { stdio: "ignore" }).on("exit", ok))))',
      '  .then(() => process.stdout.write(fs.readFileSync(out, "utf8")));',
    ].join('\n'));
    const r = spawnSync(process.execPath, [runner, modPath, dir, child], { encoding: 'utf8', timeout: 120000 });
    fs.rmSync(dir, { recursive: true, force: true });
    const acq = Object.fromEntries((r.stdout || '').trim().split('\n').map((l) => l.split(' ')).filter((x) => x[1] === 'ACQ').map(([lane, , t]) => [lane, Number(t)]));
    return { status: r.status, acq, xBeforeO2: acq.X > 0 && acq.O2 > 0 && acq.X < acq.O2 };
  };
  test('lock', 'HL-9 EXCLUSIVE-STARVATION: a waiting exclusive acquirer writes a pending-exclusive marker; new offline / build acquirers wait while it exists; stale marker rule; processes: exclusive runs before a later offline job; negative control without the check FAILS', () => {
    const realPath = path.join(__dirname, 'heavy-lock.cjs');
    const real = starvationScenario(realPath);
    assert(starvationOk(real), `real module: ${JSON.stringify(real)}`);
    assert(hl.canStart([], 'offline', 4e9, [{ lane: 'X' }]).ok === false && hl.canStart([], 'build', 4e9, [{ lane: 'X' }]).ok === false && hl.canStart([], 'exclusive', 4e9, [{ lane: 'Y' }]).ok, 'canStart: a marker blocks offline + build, not another exclusive');
    const race = starvationRace(realPath);
    assert(race.status === 0 && race.xBeforeO2, `processes: exclusive should acquire before the later offline job: ${JSON.stringify(race)}`);
    const src = fs.readFileSync(realPath, 'utf8');
    const stripped = src.split('\n').filter((l) => !/\/\/ PENDING-CHECK\s*$/.test(l)).join('\n');
    assert(src.split('\n').length - stripped.split('\n').length === 1, 'negative control strips exactly the 1 PENDING-CHECK line');
    const d = tmp('heavy-neg2-');
    const negPath = path.join(d, 'heavy-lock-no-pending.cjs');
    fs.writeFileSync(negPath, stripped);
    const neg = starvationScenario(negPath);
    const negRace = starvationRace(negPath);
    fs.rmSync(d, { recursive: true, force: true });
    assert(!starvationOk(neg) && !neg.b.waited, `negative control passed the scenario: ${JSON.stringify(neg)}`);
    assert(negRace.status === 0 && !negRace.xBeforeO2, `negative control: without the check the later offline job should get in first: ${JSON.stringify(negRace)}`);
    return `marker rules hold; X acquired ${race.acq.O2 - race.acq.X} ms before O2; without the check O2 got in ${negRace.acq.X - negRace.acq.O2} ms before X`;
  });
}

// ───────────────────────────── train ─────────────────────────────
const READY = (o = {}) => `- **READY-TRAIN** lane=${o.lane || 'LANE-A'} branch=${o.branch || 'feat/a'} commit=${o.commit || 'abc1234'} affected=${o.affected || '12/12'} main=${o.main || 'def5678'} map=${o.map || 'def5678'} shots=${o.shots || 'none'} dispatch=${o.dispatch || 'none'} oks=${o.oks || 'none'}`;

function trainPure() {
  const t = require('./train.cjs');
  test('train', 'TR-1 READY-TRAIN parsing and refusals (missing fields, red affected, bad dispatch, two lines)', () => {
    const r = t.parseReady([READY({ oks: 'SEO-1 S-3 pin a → b (owner named OK 1 Jan)' })]);
    assert(!r.error && r.lane === 'LANE-A' && r.affected.total === 12 && r.oks.startsWith('SEO-1'), JSON.stringify(r));
    const bad = [
      t.parseReady([]), t.parseReady([READY(), READY()]), t.parseReady([READY({ affected: '11/12' })]),
      t.parseReady([READY({ dispatch: 'maybe' })]), t.parseReady([READY({ commit: 'zzz' })]), t.parseReady([READY().replace(/ shots=\S+/, '')]),
      t.parseReady([READY({ affected: '0/0' })]),
    ];
    assert(bad.every((b) => b.error), bad.map((b) => b.error || 'ACCEPTED').join(' | '));
    return `1 accepted, ${bad.length} refused`;
  });
  test('train', 'TR-2 D1 scope: DB, CI, deploy, packages, auth, payments, privacy refused; UI / lib / services / docs allowed', () => {
    const deny = ['supabase/migrations/197_x.sql', 'scripts/db/backup.cjs', '.github/workflows/x.yml', 'scripts/ci/route-js-budget.json', 'package.json', 'package-lock.json',
      'next.config.ts', 'wrangler.jsonc', 'open-next.config.ts', 'middleware.ts', 'lib/auth/session.ts', 'app/(auth)/auth/login/page.tsx', 'app/api/payments/x/route.ts',
      'lib/payments/razorpay.ts', 'app/(site)/pricing/page.tsx', 'lib/privacy/x.ts', 'lib/supabase/server.ts', '.env.local', 'app/api/store/redeem/route.ts'];
    const allow = ['app/(site)/learn/page.tsx', 'components/landing/x.tsx', 'lib/landing/copy.ts', 'services/dashboard.service.ts', 'docs/ops/BACKLOG.md', 'scripts/test_x.cjs', 'scripts/live/test_y.cjs', '.github/workflows/ci-gates.yml', 'scripts/ci/ci-speed1-gate-pin.json'];
    const d = deny.filter((p) => t.scopeProblems([p]).length === 0);
    const a = allow.filter((p) => t.scopeProblems([p]).length !== 0);
    assert(!d.length && !a.length, `wrongly allowed ${d} · wrongly refused ${a}`);
    return `${deny.length} refused, ${allow.length} allowed (the 2 gate-list files are judged by content)`;
  });
  test('train', 'TR-3 gate-list files: only new Offline gate lines / only appended offline_added ids', () => {
    const yml = ['jobs:', '  offline:', '    steps:', '      - name: Offline gates (summary lines only)', '        run: |', '          q A node scripts/test_a.cjs || fail=1', '          q B node scripts/test_b.cjs || fail=1', '      - name: Next', '        run: echo'].join('\n');
    const add = yml.replace('q B node scripts/test_b.cjs || fail=1', 'q B node scripts/test_b.cjs || fail=1\n          q NEW node scripts/test_new.cjs || fail=1');
    const outside = yml.replace('run: echo', 'run: echo\n          q NEW node scripts/test_new.cjs || fail=1');
    const changed = add.replace('test_a.cjs', 'test_a2.cjs');
    const removed = yml.replace('          q A node scripts/test_a.cjs || fail=1\n', '');
    assert((t.gateLinesOnlyAdded(yml, add) || []).join() === 'NEW', 'addition accepted');
    assert([outside, changed, removed, yml].every((n) => t.gateLinesOnlyAdded(yml, n) === null), 'outside the step / changed / removed / no change refused');
    const pin = (list, extra = {}) => `${JSON.stringify({ _doc: 'd', live: { X: 1 }, offline_before: ['A'], offline_added: list, ...extra }, null, 1)}\n`;
    assert((t.pinOnlyOfflineAdded(pin(['A1']), pin(['A1', 'N'])) || []).join() === 'N', 'append accepted');
    assert([pin(['N']), pin(['A1', 'A1']), pin(['A1', 'N'], { live: { X: 2 } }), pin(['A1'])].every((n) => t.pinOnlyOfflineAdded(pin(['A1']), n) === null), 'drop / duplicate / other key / no change refused');
    return 'ok';
  });
  test('train', 'TR-4 conflict resolver: pure additions merged (ours first); anything else refused', () => {
    const c = (o, b, th) => ['head', '<<<<<<< HEAD', ...o, '||||||| base', ...b, '=======', ...th, '>>>>>>> lane', 'tail'].join('\n');
    assert(t.resolvePureAdditions(c(['## A', ''], [], ['## B', ''])) === 'head\n## A\n\n## B\n\ntail', 'empty base');
    assert(t.resolvePureAdditions(c(['x', 'a'], ['x'], ['x', 'b'])) === 'head\nx\na\nb\ntail', 'added after a common line');
    assert(t.resolvePureAdditions(c(['a', 'x'], ['x'], ['b', 'x'])) === 'head\na\nb\nx\ntail', 'added before a common line');
    assert(t.resolvePureAdditions(c(['y'], ['x'], ['x', 'b'])) === null, 'an edit (x → y) is refused');
    assert(t.resolvePureAdditions(c(['a'], ['x'], ['b'])) === null, 'both edited is refused');
    assert(t.resolvePureAdditions('<<<<<<< HEAD\na\n=======\nb\n>>>>>>> x') === null, 'non-diff3 markers are refused');
    assert(t.resolvePureAdditions(c(['## A'], [], ['## B']).replace(/\n/g, '\r\n')) === 'head\n## A\n## B\ntail', 'CRLF markers (Windows checkout) resolved');
    const g = (l) => `          q ${l} node scripts/test_${l.toLowerCase()}.cjs || fail=1`;
    assert(t.resolvePureAdditions(c([g('A'), g('N1')], [g('A')], [g('A'), g('N2')]), { gateLinesOnly: true }) !== null, 'gate lines merged');
    assert(t.resolvePureAdditions(c([g('A'), 'run: rm -rf x'], [g('A')], [g('A'), g('N2')]), { gateLinesOnly: true }) === null, 'a non-gate line in the gate list is refused');
    const pin = (list) => `${JSON.stringify({ _doc: 'd', offline_added: list }, null, 1)}\n`;
    assert(t.resolvePinJson(pin(['A']), pin(['A', 'X']), pin(['A', 'Y'])) === pin(['A', 'X', 'Y']), 'pin append merged');
    assert(t.resolvePinJson(pin(['A']), pin(['X']), pin(['A', 'Y'])) === null, 'pin drop refused');
    const pinx = (list, extra) => `${JSON.stringify({ _doc: 'd', live: extra, offline_added: list }, null, 1)}\n`;
    assert(t.resolvePinJson(pinx(['A'], { X: 1 }), pinx(['A', 'M1', 'M2'], { X: 1, NEW: 2 }), pinx(['A', 'Y'], { X: 1 })) === pinx(['A', 'M1', 'M2', 'Y'], { X: 1, NEW: 2 }), 'main changed other keys + appended: lane id appended to main');
    assert(t.resolvePinJson(pinx(['A'], { X: 1 }), pinx(['A'], { X: 1 }), pinx(['A', 'Y'], { X: 9 })) === null, 'the lane changed another key: refused');
    assert(t.resolvePinJson(pinx(['A'], { X: 1 }), pinx(['M'], { X: 1 }), pinx(['A', 'Y'], { X: 1 })) === null, 'main dropped a base id: refused');
    return 'ok';
  });
  test('train', 'TR-5 D3 drop choice: affected sets, then logs naming a lane\'s files, else the last-added lane', () => {
    const lanes = [{ name: 'a', gates: new Set(['HOME-1']), paths: ['app/a.tsx'] }, { name: 'b', gates: new Set(['SEO-1']), paths: ['lib/b.ts'] }, { name: 'c', gates: new Set([]), paths: ['lib/c.ts'] }];
    assert(t.pickDrop(['SEO-1'], lanes).lane === 'b', 'affected set');
    assert(t.pickDrop(['TSC'], lanes, { TSC: 'lib/c.ts(3,1): error TS2322' }).lane === 'c', 'log names c');
    assert(t.pickDrop(['TSC'], lanes, { TSC: 'nothing' }).lane === 'c' && /last-added/.test(t.pickDrop(['TSC'], lanes).why), 'fallback: last-added');
    assert(t.pickDrop(['HOME-1'], [lanes[0], { ...lanes[1], gates: 'full' }]).lane === 'b', 'a full-list lane cannot be excluded → last-added');
    assert(t.pickDrop(['PREPUSH'], lanes).lane === 'c', 'prepush red → last-added');
    return 'ok';
  });
  test('train', 'TR-6 #175 security / auth / payment / data gates stop the train; UI gates do not', () => {
    const stop = ['SEC1B', 'PAGE-AUTH', 'AUTH1-2B1-PROBE-ON', 'ADMIN-MFA', 'RBAC-RB', 'PAY1-B7', 'F9B-PAYMENTS', 'PRIVACY-1-A', 'NO-PERSONAL-DATA', 'SAFE-NET', 'SERVICE-ROLE-RPC-GRANTS',
      'SECDEF-PENDING-REPLACE', 'EMAIL-OTP', 'SIGNIN-REDESIGN-1', 'LEGACY-REDIRECTS', 'COINS-FREEZE', 'RESIL-ACCESS', 'ROLLBACK-CHAIN', 'NO-RUNTIME-DB', 'FAKE-SUPABASE-FENCE', 'MODE-1 flags off', 'LOG-SCAN', 'STABLE-KEY-BUILD'];
    const go = ['HOME-1', 'SEO-1', 'DESIGN-RATCHET', 'DESIGN-V2-LEDGER', 'BRAND2', 'SHARP-TRACE', 'ROUTE-JS-BUDGET', 'CA-8-2', 'LANDING-1', 'TSC', 'LINT', 'PREPUSH', 'IMAGE-SLOTS'];
    const a = stop.filter((id) => !t.isSecurityGate(id));
    const b = go.filter((id) => t.isSecurityGate(id));
    assert(!a.length && !b.length, `not stopping: ${a} · stopping: ${b}`);
    return `${stop.length} stop, ${go.length} go`;
  });
  test('train', 'TR-7 D4 dispatch: none when every lane is none; live-mfa wins; time-cap flake = exit 124/timeout with 0 FAIL', () => {
    const L = (d) => ({ ready: { dispatch: d } });
    assert(!t.dispatchNeed([L('none'), L('none')]).dispatch, 'none');
    const d = t.dispatchNeed([L('none'), L('live'), L('live-mfa')]);
    assert(d.dispatch && d.admin_mfa, 'live-mfa');
    assert(!t.dispatchNeed([L('live')]).admin_mfa, 'live');
    assert(t.isTimeCapFlake('# X exit null (ETIMEDOUT) · t\n# CMD x\n12 passed\n') && t.isTimeCapFlake('# X exit 124 · t\n# CMD x\nok\n'), 'flake');
    assert(!t.isTimeCapFlake('# X exit 124 · t\n# CMD x\nFAIL  X-3 y\n') && !t.isTimeCapFlake('# X exit 1 · t\n# CMD x\nok\n'), 'not a flake');
    return 'ok';
  });
  test('train', 'TR-8 the train never pushes main: the only push is prepush.cjs (refs/heads/prepush/<lane>)', () => {
    const src = fs.readFileSync(path.join(__dirname, 'train.cjs'), 'utf8');
    const code = src.split('\n').filter((l) => !/^\s*(\*|\/\/)/.test(l)).join('\n');
    assert(!/['"]push['"]/.test(code) && !/git push/.test(code.replace(/NEXT \(one pusher[^\n]*/, '')), 'a git push in train.cjs');
    assert(/scripts\/ci\/prepush\.cjs/.test(code), 'prepush is run');
    assert(/run-offline-local\.cjs/.test(code), 'the FULL offline list runs (not affected-gates)');
    // TRAIN-SC-OPTIONAL (2027-01-02): no local server-checks build in the train — the prepush-server-checks job is the proof
    assert(!/server-checks-local\.cjs/.test(code), 'the train still runs the local server checks (TRAIN-SC-OPTIONAL: the prepush job is the proof)');
    assert(!/affected-gates\.cjs['"], *\[/.test(code) && !/runGates\(/.test(code), 'affected-gates never replaces the offline list in the train');
    return 'ok';
  });
  test('train', 'TR-11 TRAIN-SC-OPTIONAL: a red prepush is classified from its server-check lines — auth / LOG-SCAN stop (#175), a build red drops, a red job naming no check fails closed, a worker-probe red drops', () => {
    const pp = require('./prepush.cjs');
    const J = (c) => `  JOB prepush-scope 1 success\n  JOB prepush-worker-probe 2 success\n  JOB prepush-server-checks 3 ${c}\n`;
    const cases = [
      ['auth mode red → stop', t.prepushFailure(`  PASS  SC SC-BUILD\n  FAIL  SC AUTH1-RESILIENCE-HANG\n${J('failure')}PREPUSH FAIL run 9 failure`), { stage: 'server-checks', failing: ['AUTH1-RESILIENCE-HANG'], security: ['AUTH1-RESILIENCE-HANG'] }],
      ['LOG-SCAN red → stop', t.prepushFailure(`  FAIL  SC LOG-SCAN\n${J('failure')}`), { stage: 'server-checks', failing: ['LOG-SCAN'], security: ['LOG-SCAN'] }],
      ['build red (e.g. out of memory) → drop, not stop', t.prepushFailure(`  FAIL  SC SC-BUILD\n${J('failure')}`), { stage: 'server-checks', failing: ['SC-BUILD'], security: [] }],
      ['route budget red → drop', t.prepushFailure(`  PASS  SC SC-BUILD\n  FAIL  SC ROUTE-JS-BUDGET\n${J('failure')}`), { stage: 'server-checks', failing: ['ROUTE-JS-BUDGET'], security: [] }],
      ['server-checks job red, no check named → fail closed (stop)', t.prepushFailure(`${J('failure')}PREPUSH FAIL run 9 failure`), { stage: 'server-checks', failing: ['PREPUSH-SERVER-CHECKS'], security: ['PREPUSH-SERVER-CHECKS'] }],
      ['no job list (timeout) → fail closed (stop)', t.prepushFailure('PREPUSH FAIL timeout — the run is running'), { stage: 'server-checks', failing: ['PREPUSH-SERVER-CHECKS'], security: ['PREPUSH-SERVER-CHECKS'] }],
      ['server checks green, worker probe red → drop', t.prepushFailure(`  FAIL  WORKER-SIZE script 23000 KiB\n  PASS  SC SC-BUILD\n  JOB prepush-worker-probe 2 failure\n  JOB prepush-server-checks 3 success\n`), { stage: 'prepush', failing: ['PREPUSH'], security: [] }],
    ];
    const bad = cases.filter(([, got, want]) => JSON.stringify(got) !== JSON.stringify(want)).map(([n, got]) => `${n}: ${JSON.stringify(got)}`);
    assert(!bad.length, bad.join(' | '));
    assert(t.serverChecksLine(`  PASS  SC SC-BUILD\n  FAIL  SC LOG-SCAN\n${J('failure')}`) === 'PREPUSH-SERVER-CHECKS 1/2 passed (job 3 failure)', 'summary line');
    // the train reads exactly what prepush.cjs prints (same line shapes)
    const printed = pp.checkLines('prepush-server-checks\tS\t2027-01-02T12:08:01Z AUTH1-RESILIENCE-REFUSE FAIL exit 1 — x').map((l) => `  ${l}`).join('\n') + '\n' + pp.jobLines([{ name: 'prepush-server-checks', databaseId: 3, conclusion: 'failure' }]).map((l) => `  ${l}`).join('\n');
    const r = t.prepushFailure(printed);
    assert(r.security.includes('AUTH1-RESILIENCE-REFUSE'), `prepush.cjs output not understood: ${JSON.stringify(r)}`);
    // negative controls: copies of prepushFailure without the tagged line must get the case wrong
    const src = fs.readFileSync(path.join(__dirname, 'train.cjs'), 'utf8');
    const fn = (/function prepushFailure\(out\) \{[\s\S]*?\n\}\n/.exec(src) || [''])[0];
    assert(/\/\/ SC-CLASSIFY/.test(fn) && /\/\/ SC-FAILCLOSED/.test(fn), 'prepushFailure lost its tagged lines');
    const mk = (s) => new Function('isSecurityGate', `${s}\nreturn prepushFailure;`)(t.isSecurityGate);
    const strip = (tag) => fn.split('\n').filter((l) => !l.includes(`// ${tag}`)).join('\n');
    const authIn = `  FAIL  SC AUTH1-RESILIENCE-HANG\n${J('failure')}`;
    const closedIn = J('failure');
    assert(mk(fn)(authIn).security[0] === 'AUTH1-RESILIENCE-HANG' && mk(fn)(closedIn).security[0] === 'PREPUSH-SERVER-CHECKS', 'the extracted copy differs from the module');
    assert(!mk(strip('SC-CLASSIFY'))(authIn).security.includes('AUTH1-RESILIENCE-HANG'), 'negative control: without SC-CLASSIFY the auth check is still named — the case proves nothing');
    const nc = mk(strip('SC-FAILCLOSED'))(closedIn);
    assert(!nc.security.length, `negative control: without SC-FAILCLOSED a red job naming no check still stops (${JSON.stringify(nc)})`);
    return `${cases.length} cases + summary + prepush.cjs round trip + 2 negative controls (SC-CLASSIFY, SC-FAILCLOSED stripped → wrong)`;
  });
  test('train', 'TR-10 pin file: a lane that CHANGES or REMOVES an existing pin key / value is REFUSED (admission and conflict resolver); only pure lane appends to offline_added pass', () => {
    const base = { _doc: 'pin doc', before_commit: 'a9d30b6b', expected_changes: { 'UX2A-LIVE': { passed: 18, why: 'w' } }, live: { 'X-LIVE': { job: 'live-gates (db, 1)', passed: 5 } }, offline_before: ['CI-SUPPORT', 'BRAND1'], offline_added: ['CA-8-4', 'UI0-SHELL'] };
    const txt = (o) => `${JSON.stringify(o, null, 1)}\n`;
    const clone = () => JSON.parse(JSON.stringify(base));
    const mainSide = (() => { const o = clone(); o.offline_added.push('MAIN-NEW'); o.live['MAIN-LIVE'] = { job: 'j', passed: 1 }; return o; })();
    const lanes = {
      'changes a live passed count': (o) => { o.live['X-LIVE'].passed = 6; },
      'removes a live pin key': (o) => { delete o.live['X-LIVE']; },
      'changes an expected_changes value': (o) => { o.expected_changes['UX2A-LIVE'].passed = 19; },
      'removes an expected_changes entry': (o) => { delete o.expected_changes['UX2A-LIVE']; },
      'changes a top-level value (before_commit)': (o) => { o.before_commit = 'ffffffff'; },
      'removes a top-level key (_doc)': (o) => { delete o._doc; },
      'adds a new top-level key': (o) => { o.extra = 1; },
      'removes an offline_before id': (o) => { o.offline_before = ['CI-SUPPORT']; },
      'removes an offline_added id': (o) => { o.offline_added = ['CA-8-4']; },
      'renames an offline_added id': (o) => { o.offline_added = ['CA-8-4', 'UI0-SHELLX']; },
      'reorders offline_added': (o) => { o.offline_added = ['UI0-SHELL', 'CA-8-4']; },
      'appends a duplicate id': (o) => { o.offline_added.push('CA-8-4'); },
      'appends AND changes a live count': (o) => { o.offline_added.push('LANE-X'); o.live['X-LIVE'].passed = 6; },
      'appends AND removes an id': (o) => { o.offline_added = ['CA-8-4', 'LANE-X']; },
    };
    const accepted = [];
    for (const [name, change] of Object.entries(lanes)) {
      const lane = clone(); change(lane);
      if (t.pinOnlyOfflineAdded(txt(base), txt(lane)) !== null) accepted.push(`admission: ${name}`);
      if (t.resolvePinJson(txt(base), txt(mainSide), txt(lane)) !== null) accepted.push(`resolver: ${name}`);
    }
    assert(!accepted.length, `wrongly accepted — ${accepted.join('; ')}`);
    // the control: a pure append passes both, and main's own changes are kept
    const good = clone(); good.offline_added.push('LANE-X');
    assert((t.pinOnlyOfflineAdded(txt(base), txt(good)) || []).join() === 'LANE-X', 'control: pure append admitted');
    const merged = JSON.parse(t.resolvePinJson(txt(base), txt(mainSide), txt(good)));
    assert(merged.offline_added.join() === 'CA-8-4,UI0-SHELL,MAIN-NEW,LANE-X' && merged.live['MAIN-LIVE'] && merged.live['X-LIVE'].passed === 5, `control merge ${JSON.stringify(merged.offline_added)}`);
    return `${Object.keys(lanes).length} changes / removals refused twice each (${Object.keys(lanes).length * 2}); pure append accepted`;
  });
}

/** a real git repo: main + 5 lanes; the train must take a and b, drop c (real conflict), refuse d (DB) and e (no marker) */
function trainRepo() {
  const t = require('./train.cjs');
  test('train', 'TR-9 end to end in a temp repo: BACKLOG + gate list + pin conflicts resolved; a real conflict drops its lane; D1 refusals; lane branches never move', () => {
    const dir = tmp('train-repo-');
    const g = (...a) => { const r = spawnSync('git', ['-c', 'commit.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8' }); if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
    const w = (p, s) => { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), s); };
    const r = (p) => fs.readFileSync(path.join(dir, p), 'utf8').replace(/\r\n/g, '\n');
    const gl = (id) => `          q ${id} node scripts/test_${id.toLowerCase().replace(/-/g, '_')}.cjs || fail=1`;
    const yml = (ids) => ['jobs:', '  offline:', '    steps:', '      - name: Offline gates (summary lines only)', '        run: |', "          q() { node x; }", ...ids.map(gl), '      - name: Next', '        run: echo', ''].join('\n');
    const pin = (list) => `${JSON.stringify({ _doc: 'pin', offline_before: ['BASE'], offline_added: list }, null, 1)}\n`;
    const bl = (entries) => ['# Backlog', '', 'intro', '', ...entries, '## OLD (closed)', '', '- old', ''].join('\n');
    try {
      g('init', '-q', '-b', 'main'); g('config', 'core.autocrlf', 'true'); // as the Windows checkout: CRLF in the tree, LF in git
      g('config', 'user.name', 'train-test'); g('config', 'user.email', ''); g('config', 'commit.gpgsign', 'false'); // the train's own cherry-picks commit too (CI has no git identity)
      w('docs/ops/BACKLOG.md', bl([])); w('.github/workflows/ci-gates.yml', yml(['BASE'])); w('scripts/ci/ci-speed1-gate-pin.json', pin(['OLD1']));
      w('app/shared.ts', 'export const a = 1;\nexport const b = 2;\n');
      g('add', '-A'); g('commit', '-q', '-m', 'main');
      const main0 = g('rev-parse', 'HEAD');
      const lane = (name, code, opts = {}) => {
        g('checkout', '-q', '-b', name, main0);
        code();
        g('add', '-A'); g('commit', '-q', '-m', `${name} code`);
        const c = g('rev-parse', 'HEAD');
        if (opts.marker !== false) {
          w('docs/ops/BACKLOG.md', r('docs/ops/BACKLOG.md').replace('intro\n\n', `intro\n\n## ${name.toUpperCase()} (BUILT)\n\n${READY({ lane: name.toUpperCase(), branch: name, commit: c.slice(0, 8), dispatch: opts.dispatch || 'none', oks: opts.oks || 'none' })}\n\n`));
          g('add', '-A'); g('commit', '-q', '-m', `${name} backlog`);
        }
        return g('rev-parse', 'HEAD');
      };
      const tips = {
        'feat/a': lane('feat/a', () => { w('app/a.ts', 'a\n'); w('app/shared.ts', 'export const a = 10;\nexport const b = 2;\n'); w('.github/workflows/ci-gates.yml', yml(['BASE', 'LANE-A'])); w('scripts/ci/ci-speed1-gate-pin.json', pin(['OLD1', 'LANE-A'])); }, { oks: 'LANE-A gate line + offline_added (owner named OK)' }),
        'feat/b': lane('feat/b', () => { w('app/b.ts', 'b\n'); w('.github/workflows/ci-gates.yml', yml(['BASE', 'LANE-B'])); w('scripts/ci/ci-speed1-gate-pin.json', pin(['OLD1', 'LANE-B'])); }, { dispatch: 'live-mfa', oks: 'LANE-B gate line (owner named OK)' }),
        'feat/c': lane('feat/c', () => { w('app/shared.ts', 'export const a = 99;\nexport const b = 2;\n'); }),
        'feat/d': lane('feat/d', () => { w('supabase/migrations/900_x.sql', 'select 1;\n'); }),
        'feat/e': lane('feat/e', () => { w('app/e.ts', 'e\n'); }, { marker: false }),
        'feat/f': lane('feat/f', () => { w('.github/workflows/ci-gates.yml', yml(['BASE', 'LANE-F'])); w('scripts/ci/ci-speed1-gate-pin.json', pin(['OLD1', 'LANE-F'])); }),
      };
      g('checkout', '-q', 'main');
      const adm = Object.keys(tips).map((b) => t.admit(b, main0, dir));
      const [A, B, C, D, E, F] = adm;
      assert(A.ok && B.ok && C.ok, `a/b/c admitted: ${[A, B, C].map((x) => x.problems.join(';')).join(' | ')}`);
      assert(!D.ok && /not code-only/.test(D.problems.join()), `d refused (DB): ${D.problems}`);
      assert(!E.ok && /no READY-TRAIN/.test(E.problems.join()), `e refused (no marker): ${E.problems}`);
      assert(!F.ok && /named OK/.test(F.problems.join()), `f refused (gate list without a named OK): ${F.problems}`);
      const logs = [];
      const res = t.buildTrain(dir, 'train/test', main0, [A.lane, B.lane, C.lane], (l) => logs.push(l));
      assert(res.inLanes.map((l) => l.name).join() === 'feat/a,feat/b', `in: ${res.inLanes.map((l) => l.name)} · ${logs.join(' | ')}`);
      assert(res.dropped.length === 1 && res.dropped[0].lane.name === 'feat/c' && /conflict in app\/shared\.ts/.test(res.dropped[0].why), `dropped: ${JSON.stringify(res.dropped.map((d) => d.why))}`);
      const b = r('docs/ops/BACKLOG.md');
      assert(b.indexOf('## FEAT/A') > 0 && b.indexOf('## FEAT/A') < b.indexOf('## FEAT/B') && b.indexOf('## FEAT/B') < b.indexOf('## OLD') && !/<<<<<<<|>>>>>>>/.test(b), `backlog: ${b}`);
      const y = r('.github/workflows/ci-gates.yml');
      assert(t.offlineStepIds(y).join() === 'BASE,LANE-A,LANE-B', `gate list: ${t.offlineStepIds(y)}`);
      assert(JSON.parse(r('scripts/ci/ci-speed1-gate-pin.json')).offline_added.join() === 'OLD1,LANE-A,LANE-B', 'pin');
      assert(r('app/shared.ts').includes('a = 10') && fs.existsSync(path.join(dir, 'app/a.ts')) && fs.existsSync(path.join(dir, 'app/b.ts')), 'lane code');
      assert(g('status', '--porcelain') === '', `train tree clean: ${g('status', '--porcelain')}`);
      for (const [br, tip] of Object.entries(tips)) assert(g('rev-parse', `refs/heads/${br}`) === tip, `lane branch ${br} moved`);
      assert(g('rev-parse', 'refs/heads/main') === main0, 'main moved');
      assert(t.dispatchNeed(res.inLanes).admin_mfa === true, 'dispatch: b is live-mfa');
      // rebuild without b (a D3 drop) — same branch, from main again
      const res2 = t.buildTrain(dir, 'train/test', main0, [A.lane, C.lane], () => {});
      assert(res2.inLanes.map((l) => l.name).join() === 'feat/a' && !fs.existsSync(path.join(dir, 'app/b.ts')), 'rebuild without b');
      return `a+b in (3 conflict kinds resolved), c dropped (real conflict), d/e/f refused; ${Object.keys(tips).length} lane branches unmoved`;
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
}

function run(groups = ['affected', 'lock', 'train']) {
  results.length = 0;
  if (groups.includes('affected')) affected();
  if (groups.includes('lock')) lock();
  if (groups.includes('train')) { trainPure(); trainRepo(); }
  const ok = results.filter((r) => r.ok).length;
  console.log(`RELEASE-TRAIN-2: ${ok}/${results.length} passed`);
  return ok === results.length && results.length > 0;
}

module.exports = { run };
if (require.main === module) process.exit(run() ? 0 : 1);
