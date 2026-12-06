#!/usr/bin/env node
/**
 * RANGE-ERROR-1 (architect 2026-10-30) — offline gate. /admin/exams/cycles threw "RangeError: Invalid time value"
 * between 00:00 and 00:59 IST: lib/utils.ts getIstCurrentDateTime formatted the hour with hour12:false, which V8 renders
 * as "24" at midnight → "…T24:mm:ss+05:30" → an invalid date → getIstTomorrowDateStr's format() threw.
 *   T-1 every minute of a whole IST day (1 440 instants, incl. 00:00–00:59 IST): a valid timestamp equal to the real
 *       instant, an hour 00–23, the IST calendar date, and tomorrow's date — never a throw
 *   T-2 negative control: T-1's checks run against the OLD formatter (hour12:false) and must flag exactly the 60 instants
 *       00:00–00:59 IST (+ the RangeError). Engines that still render midnight as "24" (Node 20) are used as-is; newer ones
 *       (Node 24 ICU renders "00") get exactly that "24" output simulated — the same proof on every engine
 *   T-3 no hour12:false anywhere in app / lib / services / components / actions (hourCycle "h23" instead)
 * Run: node scripts/test_ist_time.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
require.extensions['.ts'] = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } });
  module._compile(out.outputText, filename);
};

let passed = 0;
let failed = 0;
function test(name, fn) {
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

const U = require(path.join(ROOT, 'lib/utils.ts'));
const IST_MS = 330 * 60 * 1000;
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);

// T-1's checks as one function, so T-2 can prove they catch the bug: returns the failing instants of an implementation.
function istDayFailures(impl) {
  const start = Date.parse('2026-10-29T18:30:00Z'); // 2026-10-30 00:00 IST
  const bad = [];
  for (let m = 0; m < 1440; m++) {
    const now = new Date(start + m * 60000);
    const istWall = now.getTime() + IST_MS;
    try {
      const r = impl.getIstCurrentDateTime(now);
      if (!(Number.isFinite(r.istTimestampMs) && r.istTimestampMs === Math.floor(now.getTime() / 1000) * 1000)) throw new Error(`timestamp ${r.istTimestampMs}`);
      if (!(/^([01]\d|2[0-3]):[0-5]\d$/.test(r.istTimeStr) && r.istTimeStr === new Date(istWall).toISOString().slice(11, 16))) throw new Error(`time ${r.istTimeStr}`);
      if (r.istDateStr !== ymd(istWall)) throw new Error(`date ${r.istDateStr}`);
      const t = impl.getIstTomorrowDateStr(now);
      if (t !== ymd(istWall + 86400000)) throw new Error(`tomorrow ${t}`);
    } catch (e) {
      bad.push({ ist: new Date(istWall).toISOString().slice(11, 16), why: String(e && e.message) });
    }
  }
  return bad;
}

test('T-1 every minute of an IST day (00:00–00:59 IST included): valid timestamp, hour 00–23, IST date, tomorrow — never a throw', () => {
  const bad = istDayFailures(U);
  assert(bad.length === 0, `${bad.length} failing instants, first ${JSON.stringify(bad.slice(0, 3))}`);
  return '1440 instants';
});

// The OLD implementation (hour12:false). Older V8/ICU render the midnight hour as "24"; newer ones (Node 24) render "00".
// The engine's own output is used when it still has the bug; otherwise exactly that output is simulated ("00" → "24"),
// so the control proves the same thing on every engine: T-1's checks catch the "hour 24" bug, in the 00:xx IST hour only.
const OLD_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const ENGINE_HOUR_AT_0013 = Object.fromEntries(OLD_FMT.formatToParts(new Date('2026-10-29T18:43:00Z')).map((x) => [x.type, x.value])).hour;
const ENGINE_HAS_BUG = ENGINE_HOUR_AT_0013 === '24';
function oldParts(d) {
  const p = Object.fromEntries(OLD_FMT.formatToParts(d).map((x) => [x.type, x.value]));
  if (!ENGINE_HAS_BUG && p.hour === '00') p.hour = '24'; // simulate the engine behaviour the bug depended on
  return p;
}
const OLD_IMPL = {
  getIstCurrentDateTime(now) {
    const p = oldParts(now);
    const ms = new Date(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}+05:30`).getTime();
    return { istTimestampMs: ms, istTimeStr: `${p.hour}:${p.minute}`, istDateStr: `${p.year}-${p.month}-${p.day}` };
  },
  getIstTomorrowDateStr(now) {
    const ms = OLD_IMPL.getIstCurrentDateTime(now).istTimestampMs;
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(ms + 86400000)); // RangeError on NaN
  },
};

test('T-2 negative control: the OLD hour12:false formatter fails the T-1 checks — exactly the 60 instants 00:00–00:59 IST, with RangeError', () => {
  const bad = istDayFailures(OLD_IMPL);
  assert(bad.length === 60, `T-1's checks flagged ${bad.length} instants of the old formatter (want 60)`);
  assert(bad.every((x) => x.ist.startsWith('00:')), `a flagged instant outside 00:xx IST: ${JSON.stringify(bad.find((x) => !x.ist.startsWith('00:')))}`);
  let threw = false;
  try { OLD_IMPL.getIstTomorrowDateStr(new Date('2026-10-29T18:43:00Z')); } catch (e) { threw = /Invalid time value/.test(e.message); }
  assert(threw, 'the old path did not throw RangeError at 00:13 IST');
  return `60/1440 flagged, all 00:xx IST · RangeError · engine ${ENGINE_HAS_BUG ? 'reproduces hour "24" itself' : `renders hour "${ENGINE_HOUR_AT_0013}" (bug simulated)`}`;
});

test('T-3 no hour12:false in app code (hourCycle "h23")', () => {
  const walk = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'node_modules' ? [] : walk(path.join(d, e.name))) : /\.(ts|tsx)$/.test(e.name) ? [path.join(d, e.name)] : [])) : []);
  const files = ['app', 'lib', 'services', 'components', 'actions'].flatMap((d) => walk(path.join(ROOT, d)));
  assert(files.length > 100, `scanned ${files.length}`);
  const bad = files.filter((f) => /hour12:\s*false/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(ROOT, f));
  assert(bad.length === 0, bad.join(', '));
  return `${files.length} files`;
});

console.log(`\nIST-TIME: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
