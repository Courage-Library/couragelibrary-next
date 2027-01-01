#!/usr/bin/env node
/**
 * DATE-BOUNDARY gate (CI-HYGIENE-2, owner 1 Jan 2027; backlog DATE-BOUNDARY-GATES) — offline, no network, no DB.
 * Push run 53020126031 went red on CA-8-3 R-4 only because it ran on the 1st of a month (IST). This gate runs the gates
 * that read the real clock for IST-day logic on every push at the boundary instants, through the fixed-clock preload
 * scripts/lib/fixed-clock.cjs (CL_FIXED_NOW; test tooling only, no app change):
 *   B-0 the preload: Date.now() / new Date() / Date() start at CL_FIXED_NOW; new Date(value) untouched; without the
 *       variable the real clock; a value that is not an ISO instant ending in Z refuses (exit 2)
 *   B-1 2027-01-31T17:59Z  (31 Jan, 23:29 IST — last day of a month)
 *   B-2 2027-01-31T18:31Z  (1 Feb, 00:01 IST — the 1st of a month)
 *   B-3 2026-12-31T17:59Z  (31 Dec, 23:29 IST — last day of a year)
 *   B-4 2026-12-31T18:31Z  (1 Jan, 00:01 IST — the 1st of a year)
 *       each: CA-8-3 and MEMORY-LOCK-F5, under TZ=UTC (the CI runner) and TZ=Asia/Kolkata (the laptop); every run exits
 *       0 with N/N passed and its stderr proves the clock was fixed (FIXED-CLOCK <instant>)
 *   N   negative controls: the preload without its constructor or Date.now patch fails B-0; CA-8-3 with the pre-fix
 *       guard (today's month instead of D's) fails at B-2 — the boundary really reaches the case that broke on 1 Jan
 * Run: node scripts/test_date_boundary.cjs
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const PRELOAD = path.join(ROOT, 'scripts/lib/fixed-clock.cjs');
const GATES = [['CA-8-3', 'scripts/test_ca8_3.cjs'], ['MEMORY-LOCK-F5', 'scripts/test_memory_lock_f5.cjs']];
const TZS = ['UTC', 'Asia/Kolkata'];
const INSTANTS = [
  ['B-1', '2027-01-31T17:59:00Z', '31 Jan 23:29 IST, last day of a month'],
  ['B-2', '2027-01-31T18:31:00Z', '1 Feb 00:01 IST, the 1st of a month'],
  ['B-3', '2026-12-31T17:59:00Z', '31 Dec 23:29 IST, last day of a year'],
  ['B-4', '2026-12-31T18:31:00Z', '1 Jan 00:01 IST, the 1st of a year'],
];
const OLD_GUARD = ['  if (fut.slice(0, 7) === D.slice(0, 7)) assert(', '  if (fut.slice(0, 7) === TODAY.slice(0, 7)) assert('];
const assert = (c, m) => { if (!c) throw new Error(m); };
const mut = (s, a, b) => { if (!s.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 80)}`); return s.split(a).join(b); };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'date-boundary-'));

/** one child node process; env values replace the parent's (undefined = removed) */
function run(args, env = {}) {
  const e = { ...process.env };
  delete e.CL_FIXED_NOW;
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete e[k]; else e[k] = v; }
  const r = spawnSync(process.execPath, args, { cwd: ROOT, env: e, encoding: 'utf8', timeout: 180000 });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '', timedOut: !!(r.error && r.error.code === 'ETIMEDOUT') };
}
const PROBE = "console.log(JSON.stringify({ now: Date.now(), made: new Date().getTime(), called: Date(), zero: new Date(0).getTime(), utc: Date.UTC(2020, 0, 1), inst: new Date() instanceof Date }))";
const lastJson = (s) => JSON.parse(s.trim().split(/\r?\n/).pop());

function checkPreload(preload = PRELOAD) {
  const at = '2027-01-31T18:31:00Z';
  const fixed = Date.parse(at);
  const r = run(['-r', preload, '-e', PROBE], { CL_FIXED_NOW: at, TZ: 'UTC' });
  assert(r.code === 0, `fixed run exit ${r.code}: ${r.err.slice(0, 200)}`);
  const p = lastJson(r.out);
  assert(Math.abs(p.now - fixed) < 15000, `Date.now() not fixed (${new Date(p.now).toISOString()})`);
  assert(Math.abs(p.made - fixed) < 15000, `new Date() not fixed (${new Date(p.made).toISOString()})`);
  assert(/^Sun Jan 31 2027 18:3\d/.test(p.called), `Date() not fixed (${p.called})`);
  assert(p.zero === 0 && p.utc === 1577836800000 && p.inst === true, 'a date built from a value changed, or instanceof broke');
  assert(r.err.includes('FIXED-CLOCK 2027-01-31T18:31:00.000Z'), 'no FIXED-CLOCK proof line on stderr');
  const real = run(['-r', preload, '-e', PROBE], { TZ: 'UTC' });
  assert(real.code === 0 && Math.abs(lastJson(real.out).now - Date.now()) < 60000 && !real.err.includes('FIXED-CLOCK'), 'without CL_FIXED_NOW the clock is not the real one');
  for (const bad of ['2027-01-31', '2027-01-31T18:31:00', '2027-02-30T00:00:00Z', 'tomorrow']) {
    const b = run(['-r', preload, '-e', 'console.log("RAN")'], { CL_FIXED_NOW: bad });
    assert(b.code === 2 && !b.out.includes('RAN') && /FIXED-CLOCK REFUSED/.test(b.err), `"${bad}" was not refused (exit ${b.code})`);
  }
  return 'fixed / real / 4 bad values refused';
}

/** runs one gate file at an instant; src: optional mutated source, compiled under the real file name */
function runGate(rel, at, tz, src = null) {
  const file = path.join(ROOT, rel);
  if (src === null) return run(['-r', PRELOAD, file], { CL_FIXED_NOW: at, TZ: tz });
  const copy = path.join(TMP, `${path.basename(rel, '.cjs')}.mutated.txt`);
  fs.writeFileSync(copy, src);
  const loader = "const M = require('module'); const fs = require('fs'); const path = require('path'); const f = process.env.DB_GATE_FILE;"
    + " const m = new M(f, null); m.filename = f; m.paths = M._nodeModulePaths(path.dirname(f)); process.mainModule = m;"
    + " m._compile(fs.readFileSync(process.env.DB_GATE_SRC, 'utf8'), f);";
  return run(['-r', PRELOAD, '-e', loader], { CL_FIXED_NOW: at, TZ: tz, DB_GATE_FILE: file, DB_GATE_SRC: copy });
}
const verdict = (out) => { const m = out.trim().split(/\r?\n/).pop().match(/(\d+)\/(\d+) passed/); return m ? [Number(m[1]), Number(m[2])] : null; };

function checkInstant(at) {
  const notes = [];
  for (const [id, rel] of GATES) {
    for (const tz of TZS) {
      const r = runGate(rel, at, tz);
      const v = verdict(r.out);
      const fails = r.out.split(/\r?\n/).filter((l) => /^\s*FAIL\b/.test(l)).map((l) => l.trim().slice(0, 200));
      assert(!r.timedOut, `${id} @ ${tz}: time cap`);
      assert(r.code === 0 && v && v[0] === v[1] && v[1] > 0, `${id} @ ${tz}: exit ${r.code}, ${v ? `${v[0]}/${v[1]}` : 'no count'}${fails.length ? ` — ${fails.join(' | ')}` : ''}`);
      assert(r.err.includes(`FIXED-CLOCK ${new Date(at).toISOString()}`), `${id} @ ${tz}: the clock was not fixed`);
      notes.push(`${id}@${tz === 'UTC' ? 'UTC' : 'IST'} ${v[0]}/${v[1]}`);
    }
  }
  return notes.join(', ');
}

const results = [];
let passed = 0;
let failed = 0;
const test = (name, fn) => {
  try { const note = fn(); passed++; results.push(`  PASS  ${name}${note ? ` — ${note}` : ''}`); } catch (e) { failed++; results.push(`  FAIL  ${name}: ${String(e.message || e).slice(0, 600)}`); }
};

test('B-0 the fixed-clock preload fixes now, leaves dated values alone, refuses bad values', () => checkPreload());
for (const [id, at, what] of INSTANTS) test(`${id} ${at} (${what}): CA-8-3 + MEMORY-LOCK-F5, TZ UTC + IST`, () => checkInstant(at));

const PRE_SRC = fs.readFileSync(PRELOAD, 'utf8');
const preCopy = (name, src) => { const f = path.join(TMP, name); fs.writeFileSync(f, src); return f; };
const controls = [
  ['preload without the constructor patch', () => checkPreload(preCopy('no-construct.cjs', mut(PRE_SRC, 'return args.length === 0 ? Reflect.construct(target, [now()], newTarget) : Reflect.construct(target, args, newTarget);', 'return Reflect.construct(target, args, newTarget);')))],
  ['preload without the Date.now patch', () => checkPreload(preCopy('no-now.cjs', mut(PRE_SRC, "      if (prop === 'now') return now;\n", '')))],
  ['preload accepts any value', () => checkPreload(preCopy('any-value.cjs', mut(PRE_SRC, '  if (!Number.isFinite(fixed)) {', '  if (false) {')))],
  ['CA-8-3 with the pre-fix guard (today\'s month) at the 1st of a month', () => {
    const src = mut(fs.readFileSync(path.join(ROOT, GATES[0][1]), 'utf8'), OLD_GUARD[0], OLD_GUARD[1]);
    const r = runGate(GATES[0][1], INSTANTS[1][1], 'UTC', src);
    assert(r.err.includes('FIXED-CLOCK'), 'mutated run: the clock was not fixed');
    const v = verdict(r.out);
    assert(r.code === 0 && v && v[0] === v[1], `old guard failed (exit ${r.code})`);
  }],
];
const missed = [];
for (const [name, fn] of controls) {
  try { fn(); missed.push(name); } catch (e) { if (/mutation anchor missing/.test(e.message)) missed.push(`${name} (${e.message})`); }
}
test('N  negative controls: each broken variant is caught', () => { assert(missed.length === 0, `not caught: ${missed.join(' | ')}`); return `${controls.length}/${controls.length} broken variants caught`; });

fs.rmSync(TMP, { recursive: true, force: true });
console.log('DATE-BOUNDARY (offline: fixed-clock child runs of CA-8-3 + MEMORY-LOCK-F5, no network, no database)');
for (const r of results) console.log(r);
console.log(`\nDATE-BOUNDARY: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
