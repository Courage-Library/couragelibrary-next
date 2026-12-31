#!/usr/bin/env node
/**
 * WORKER-SIZE-TRIM R (owner, 2026-12-19) — WORKER-SIZE-RATCHET: what the worker is made of, pinned per bucket.
 *
 * Why: WORKER-SIZE (worker-size-budget.cjs) caps the TOTAL. A cap alone lets one area quietly regrow (the manifests
 * after MANIFEST-SHARE, a heavy package pulled into a page, next/og, every new route's ~14 KiB of Next entry code)
 * while another shrinks. This names the bucket that grew, at the deploy that grew it.
 *
 * How (no extra build): OpenNext's own esbuild metafile of the page handler
 * (.open-next/server-functions/default/handler.mjs.meta.json — bytes of each input in its bundle, before wrangler's
 * minify) + the handler's wasm / data modules (.open-next/split) + the middleware bundle. Buckets:
 *   manifests       next/dist/server/load-manifest.external.js (the inlined manifests; MANIFEST-SHARE)
 *   route-entries   .next/server/app|pages/** entry files (Next's per-route code) — also `routes`, their count
 *   server-chunks   .next/server/chunks (the app's own code + the packages webpack bundled)
 *   next-runtime    node_modules/next (minus the two above / next-og)
 *   next-og         next/og: @vercel/og + resvg / yoga wasm + font (split/*.wasm|bin)
 *   react           react, react-dom, scheduler
 *   pkg:<name>      every other package of ≥ 32 KiB (smaller ones: pkg:(small))
 *   middleware      .open-next/middleware/handler.mjs
 *   opennext-glue   everything else in the handler
 * Rule: a bucket over its pin by more than max(slackKiB, slackPct %) → FAIL; a bucket without a pin (a new package
 * ≥ 32 KiB) → FAIL; far under its pin → INFO (lower the pin); within NEAR_KIB (32 KiB) of its limit (pin + slack), not
 * over → WARN (WORKER-SIZE-PREPUSH B, owner 2026-12-31: info only, the exit code is unchanged). Raising a pin: edit worker-size-ratchet.json and add a
 * `raises` entry (date, bucket, kib, reason ≥ 20 chars, lane). Numbers only.
 *
 *   node scripts/ci/worker-size-ratchet.cjs [--dir .open-next] [--print]
 *   node scripts/ci/worker-size-ratchet.cjs --self-test
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const PIN = path.join(__dirname, 'worker-size-ratchet.json');
const PKG_MIN = 32 * 1024;
/** WORKER-SIZE-PREPUSH B: a bucket this close to its limit (pin + slack) prints a WARN — info only, never a FAIL */
const NEAR_KIB = 32;

/** bucket of one metafile input path — pure */
function bucketOf(input) {
  const p = input.replace(/\\/g, '/');
  if (/node_modules\/next\/dist\/server\/load-manifest(\.external)?\.js$/.test(p)) return 'manifests';
  if (/\/\.next\/server\/(app|pages)\//.test(p)) return 'route-entries';
  if (/\/\.next\/server\/chunks\//.test(p)) return 'server-chunks';
  if (/\/\.next\//.test(p)) return 'route-entries';
  if (/node_modules\/next\/dist\/compiled\/@vercel\/og\//.test(p)) return 'next-og';
  const m = p.match(/node_modules\/((?:@[^/]+\/)?[^/]+)/g);
  if (m) {
    const name = m[m.length - 1].replace(/^node_modules\//, '');
    if (name === 'next') return 'next-runtime';
    if (name === 'react' || name === 'react-dom' || name === 'scheduler') return 'react';
    return `pkg:${name}`;
  }
  return 'opennext-glue';
}

/** KiB per bucket + route count — pure over its inputs */
const SHIPPED = /\.(mjs|wasm|bin|txt)$/;

function measure(meta, splitSizes, middlewareBytes) {
  const out = Object.values(meta.outputs || {})[0];
  if (!out || !out.inputs) return null;
  const b = new Map();
  const add = (k, v) => b.set(k, (b.get(k) || 0) + v);
  let routes = 0;
  for (const [inp, v] of Object.entries(out.inputs)) {
    const k = bucketOf(inp);
    add(k, v.bytesInOutput);
    if (/\/\.next\/server\/app\/.*\/(page|route)\.js$/.test(inp.replace(/\\/g, '/'))) routes++;
  }
  // only what the wrangler.jsonc rules attach from split/ (*.mjs / *.wasm / *.bin / *.txt) ships; any other file there is not uploaded
  for (const [f, size] of Object.entries(splitSizes)) if (f !== 'handler.mjs' && SHIPPED.test(f)) add('next-og', size);
  add('middleware', middlewareBytes);
  for (const [k, v] of [...b]) if (k.startsWith('pkg:') && v < PKG_MIN) { b.delete(k); add('pkg:(small)', v); }
  const kib = Object.fromEntries([...b].sort((x, y) => y[1] - x[1]).map(([k, v]) => [k, Math.round(v / 1024)]));
  return { kib, routes };
}

/** pin file shape — returns an error string or '' */
function validatePin(pin) {
  if (!pin || typeof pin.buckets !== 'object' || !Number.isInteger(pin.maxRoutes)) return 'buckets / maxRoutes missing';
  if (!Number.isInteger(pin.slackKiB) || !(pin.slackPct > 0)) return 'slackKiB / slackPct missing';
  for (const [k, v] of Object.entries(pin.buckets)) if (!Number.isInteger(v) || v < 0) return `bucket ${k} is not a whole KiB number`;
  for (const [i, r] of (pin.raises || []).entries()) if (!r || !/^\d{4}-\d{2}-\d{2}$/.test(r.date || '') || !r.bucket || !Number.isInteger(r.kib) || typeof r.reason !== 'string' || r.reason.trim().length < 20 || !r.lane) return `raises[${i}] needs date, bucket, kib, lane and a reason`;
  return '';
}

/** lines + exit code — pure */
function verdict(m, pin) {
  const err = validatePin(pin);
  if (err) return { code: 1, lines: [`FAIL  WORKER-SIZE-RATCHET the pin file is invalid: ${err}`] };
  if (!m) return { code: 1, lines: ['FAIL  WORKER-SIZE-RATCHET the build could not be measured (no OpenNext metafile)'] };
  const lines = [];
  let bad = 0;
  const allow = (p) => p + Math.max(pin.slackKiB, Math.round((p * pin.slackPct) / 100));
  for (const [k, v] of Object.entries(m.kib)) {
    const p = pin.buckets[k];
    if (p === undefined) { bad++; lines.push(`FAIL  WORKER-SIZE-RATCHET new bucket ${k} ${v} KiB has no pin — a new package of ≥ 32 KiB in the worker; pin it with a reason or keep it out`); continue; }
    if (v > allow(p)) { bad++; lines.push(`FAIL  WORKER-SIZE-RATCHET ${k} ${v} KiB > pin ${p} KiB (+ slack → ${allow(p)}) — find what grew; raising the pin needs a raises entry`); }
    else if (allow(p) - v < NEAR_KIB) lines.push(`WARN  WORKER-SIZE-RATCHET ${k} ${v} KiB is within ${NEAR_KIB} KiB of its limit ${allow(p)} KiB (pin ${p} + slack): ${allow(p) - v} KiB left — the next growth here fails the deploy`);
    else if (v < p - Math.max(pin.slackKiB, Math.round((p * pin.slackPct) / 100))) lines.push(`INFO  WORKER-SIZE-RATCHET ${k} ${v} KiB is well under its pin ${p} KiB — lower the pin`);
  }
  if (m.routes > pin.maxRoutes) { bad++; lines.push(`FAIL  WORKER-SIZE-RATCHET ${m.routes} app routes > pin ${pin.maxRoutes} — each route adds ~14 KiB of Next entry code; raise maxRoutes with a reason`); }
  const top = Object.entries(m.kib).slice(0, 6).map(([k, v]) => `${k} ${v}`).join(' · ');
  lines.unshift(`${bad ? 'FAIL' : 'PASS'}  WORKER-SIZE-RATCHET ${Object.keys(m.kib).length} buckets within their pins (${m.routes} routes) — ${top} KiB`);
  return { code: bad ? 1 : 0, lines };
}

function load(dir) {
  const meta = path.join(dir, 'server-functions', 'default', 'handler.mjs.meta.json');
  if (!fs.existsSync(meta)) return null;
  const split = path.join(dir, 'split');
  const splitSizes = fs.existsSync(split) ? Object.fromEntries(fs.readdirSync(split).map((f) => [f, fs.statSync(path.join(split, f)).size])) : {};
  const mw = path.join(dir, 'middleware', 'handler.mjs');
  return measure(JSON.parse(fs.readFileSync(meta, 'utf8')), splitSizes, fs.existsSync(mw) ? fs.statSync(mw).size : 0);
}

function run(argv) {
  const i = argv.indexOf('--dir');
  const dir = path.resolve(i > 0 ? argv[i + 1] : path.join(ROOT, '.open-next'));
  const m = load(dir);
  if (argv.includes('--print')) { console.log(JSON.stringify(m, null, 1)); return 0; }
  const v = verdict(m, JSON.parse(fs.readFileSync(PIN, 'utf8')));
  for (const l of v.lines) console.log(l);
  return v.code;
}

function selfTest() {
  const meta = { outputs: { 'h.mjs': { inputs: {
    '.open-next/server-functions/default/node_modules/next/dist/server/load-manifest.external.js': { bytesInOutput: 300 * 1024 },
    '.open-next/server-functions/default/.next/server/app/(site)/a/page.js': { bytesInOutput: 14 * 1024 },
    '.open-next/server-functions/default/.next/server/app/api/b/route.js': { bytesInOutput: 14 * 1024 },
    '.open-next/server-functions/default/.next/server/chunks/1.js': { bytesInOutput: 100 * 1024 },
    '.open-next/server-functions/default/node_modules/next/dist/compiled/@vercel/og/index.edge.js': { bytesInOutput: 500 * 1024 },
    '.open-next/server-functions/default/node_modules/next/dist/compiled/next-server/app-page.runtime.prod.js': { bytesInOutput: 560 * 1024 },
    '.open-next/server-functions/default/node_modules/react-dom/cjs/x.js': { bytesInOutput: 190 * 1024 },
    '.open-next/server-functions/default/node_modules/katex/dist/katex.js': { bytesInOutput: 270 * 1024 },
    '.open-next/server-functions/default/node_modules/tiny/index.js': { bytesInOutput: 1024 },
    '.open-next/server-functions/default/index.mjs': { bytesInOutput: 10 * 1024 },
  } } } };
  const m = measure(meta, { 'handler.mjs': 1, 'x-resvg.wasm': 1300 * 1024 }, 500 * 1024);
  const pin = { slackKiB: 64, slackPct: 5, maxRoutes: 2, buckets: { manifests: 300, 'route-entries': 28, 'server-chunks': 100, 'next-og': 1800, 'next-runtime': 560, react: 190, 'pkg:katex': 270, 'pkg:(small)': 1, middleware: 500, 'opennext-glue': 10 }, raises: [] };
  const cases = [
    ['buckets + route count', m && m.kib.manifests === 300 && m.kib['next-og'] === 1800 && m.kib['pkg:katex'] === 270 && m.kib['pkg:(small)'] === 1 && m.routes === 2 && m.kib.middleware === 500],
    ['all within pins → PASS', verdict(m, pin).code === 0],
    ['manifests regrow by 1 MiB → FAIL naming the bucket', (() => { const v = verdict(measure({ outputs: { h: { inputs: { ...meta.outputs['h.mjs'].inputs, 'x/node_modules/next/dist/server/load-manifest.external.js': { bytesInOutput: 1300 * 1024 } } } } }, {}, 0), { ...pin, buckets: { ...pin.buckets, 'next-og': 500, middleware: 0 } }); return v.code === 1 && v.lines.some((l) => /FAIL {2}WORKER-SIZE-RATCHET manifests/.test(l)); })()],
    ['within slack → PASS', verdict(m, { ...pin, buckets: { ...pin.buckets, 'next-runtime': 500 } }).code === 0],
    ['a new heavy package without a pin → FAIL', (() => { const { 'pkg:katex': _, ...b } = pin.buckets; return verdict(m, { ...pin, buckets: b }).lines.some((l) => /new bucket pkg:katex/.test(l)); })()],
    ['more routes than pinned → FAIL', verdict(m, { ...pin, maxRoutes: 1 }).code === 1],
    ['far under a pin → INFO, still PASS', (() => { const v = verdict(m, { ...pin, buckets: { ...pin.buckets, 'server-chunks': 900 } }); return v.code === 0 && v.lines.some((l) => /INFO .*server-chunks/.test(l)); })()],
    ['no metafile → FAIL, not a pass', verdict(null, pin).code === 1],
    ['a raise without a reason → invalid', verdict(m, { ...pin, raises: [{ date: '2026-12-19', bucket: 'x', kib: 1, lane: 'L', reason: '' }] }).code === 1],
    ['a split/ file no rule ships (e.g. a metafile) is not counted', measure(meta, { 'handler.mjs': 1, 'x-resvg.wasm': 1300 * 1024, 'bundle-meta.json': 152 * 1024 }, 500 * 1024).kib['next-og'] === 1800],
    // WORKER-SIZE-PREPUSH B (owner 2026-12-31): WARN within 32 KiB of the limit, info only
    ['within 32 KiB of the limit → WARN naming the bucket, still PASS (exit 0)', (() => { const v = verdict(m, { ...pin, buckets: { ...pin.buckets, 'server-chunks': 50 } }); return v.code === 0 && v.lines.some((l) => /^WARN {2}WORKER-SIZE-RATCHET server-chunks 100 KiB is within 32 KiB of its limit 114 KiB .*: 14 KiB left/.test(l)) && /^PASS /.test(v.lines[0]); })()],
    ['exactly at the limit → WARN (0 KiB left), still PASS', (() => { const v = verdict(m, { ...pin, buckets: { ...pin.buckets, 'server-chunks': 36 } }); return v.code === 0 && v.lines.some((l) => /WARN .*server-chunks 100 KiB .*limit 100 KiB .*: 0 KiB left/.test(l)); })()],
    ['32 KiB or more left → no WARN', (() => { const v = verdict(m, { ...pin, buckets: { ...pin.buckets, 'server-chunks': 68 } }); return v.code === 0 && !v.lines.some((l) => /WARN .*server-chunks/.test(l)); })()],
    ['31 KiB left → WARN', (() => { const v = verdict(m, { ...pin, buckets: { ...pin.buckets, 'server-chunks': 67 } }); return v.lines.some((l) => /WARN .*server-chunks .*: 31 KiB left/.test(l)); })()],
    ['over the limit → FAIL only, no WARN for that bucket', (() => { const v = verdict(m, { ...pin, buckets: { ...pin.buckets, 'server-chunks': 35 } }); return v.code === 1 && v.lines.some((l) => /FAIL .*server-chunks/.test(l)) && !v.lines.some((l) => /WARN .*server-chunks/.test(l)); })()],
    ['the 635120df-shaped case: 8577 of 8581 → WARN; 8584 → FAIL', (() => { const p2 = { ...pin, maxRoutes: 999, buckets: { 'route-entries': 8172 } }; const a = verdict({ kib: { 'route-entries': 8577 }, routes: 1 }, p2); const b = verdict({ kib: { 'route-entries': 8584 }, routes: 1 }, p2); return a.code === 0 && a.lines.some((l) => /WARN .*route-entries 8577 KiB .*limit 8581 KiB .*: 4 KiB left/.test(l)) && b.code === 1; })()],
    ['committed pin file is valid', validatePin(JSON.parse(fs.readFileSync(PIN, 'utf8'))) === ''],
  ];
  let ok = true;
  for (const [name, pass] of cases) if (!pass) { ok = false; console.log(`worker-size-ratchet self-test FAIL: ${name}`); }
  console.log(`worker-size-ratchet self-test: ${ok ? 'OK' : 'FAIL'} — ${cases.length} cases`);
  return ok;
}

module.exports = { bucketOf, measure, verdict, validatePin, run, selfTest };

if (require.main === module) {
  if (process.argv.includes('--self-test')) process.exit(selfTest() ? 0 : 1);
  process.exit(run(process.argv));
}
