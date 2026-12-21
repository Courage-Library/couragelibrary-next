#!/usr/bin/env node
/**
 * DESIGN-V2-1 P0 — ROUTE-JS-BUDGET (decision #129 §12: "each route keeps a JS size budget, set in DESIGN-V2-1 Step 0";
 * owner 19 Dec: capped at today's size, ratchet down only). Reads a finished production build (.next) — no server, no
 * network, no secret.
 *
 * For every STUDENT page route (admin, fixtures, /dev and API routes excluded) it sums the gzip size of the JavaScript
 * the browser loads first for that route (.next/app-build-manifest.json: shared runtime + layouts + page chunks), plus
 * the root stylesheet ("css:/layout"). Each must stay at or under its cap in scripts/ci/route-js-budget.json.
 * Caps are today's size rounded UP to the next 0.5 KiB (the only slack: a build on another machine can differ by a few
 * bytes). A new student route without a cap must stay under the §9 ceiling for its kind (exam console 200 KiB, any
 * other 180 KiB) and is listed so the next --write records it.
 *
 * ROUTE-BUDGET-STABLE-KEY (owner, 2026-12-21): Next salts every server-action id with the build's encryption key, so a
 * random key per build moved these bytes by ± tens of bytes. The CI server-checks build now uses one fixed CI-only key
 * (scripts/ci/ci-server-action-key.cjs) at the runner's fixed checkout path → the same bytes on every run. A build in
 * ANOTHER folder still differs by a few tens of bytes (webpack's module / chunk ids and the action ids hash the absolute
 * path), so a laptop number is close to, not equal to, CI's (measured 21 Dec: two folders, same key, max 29 B apart).
 *
 *   node scripts/ci/route-js-budget.cjs            check (exit 1 on any route over its cap)
 *   node scripts/ci/route-js-budget.cjs --write    record: caps only go DOWN; new routes added; refused if any is over
 *   --next=<dir>                                   another build folder (default .next)
 *   --sizes=<file>                                 also write the measured bytes per route (JSON)
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..', '..');
const BUDGET = path.join(__dirname, 'route-js-budget.json');
const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').split('=').slice(1).join('=');
const NEXT = path.resolve(ROOT, arg('next') || '.next');
const WRITE = process.argv.includes('--write');
const STEP = 512;
const CEILING = { exam: 200 * 1024, app: 180 * 1024 };
const kib = (b) => (b / 1024).toFixed(1);

const manifestFile = path.join(NEXT, 'app-build-manifest.json');
if (!fs.existsSync(manifestFile)) {
  console.log(`ROUTE-JS-BUDGET: FAIL no build at ${path.relative(ROOT, NEXT) || '.'} (app-build-manifest.json missing) — run the production build first`);
  process.exit(1);
}
const pages = JSON.parse(fs.readFileSync(manifestFile, 'utf8')).pages || {};

const isStudentPage = (k) =>
  /\/page$/.test(k) &&
  !/\/admin(?:\/|$)|\/\(admin-[\w-]+\)|\(admin-auth\)|fixture|\/dev\/|\/api\/|\/_not-found/.test(k);
const gzCache = new Map();
function gz(file) {
  if (gzCache.has(file)) return gzCache.get(file);
  const p = path.join(NEXT, file);
  const n = fs.existsSync(p) ? zlib.gzipSync(fs.readFileSync(p)).length : 0;
  gzCache.set(file, n);
  return n;
}
const sum = (files) => [...new Set(files)].reduce((a, f) => a + gz(f), 0);

const now = {};
for (const [k, files] of Object.entries(pages)) if (isStudentPage(k)) now[k] = sum(files.filter((f) => f.endsWith('.js')));
const rootCss = (pages['/layout'] || []).filter((f) => f.endsWith('.css'));
if (rootCss.length) now['css:/layout'] = sum(rootCss);

const minRoutes = 40;
const n = Object.keys(now).length;
if (n < minRoutes) {
  console.log(`ROUTE-JS-BUDGET: FAIL only ${n} student routes in the build (min ${minRoutes}) — wrong folder or a broken build`);
  process.exit(1);
}

// --sizes=<file>: the measured bytes per route (ROUTE-BUDGET-STABLE-KEY determinism proof; no secret, sizes only)
if (arg('sizes')) fs.writeFileSync(path.resolve(arg('sizes')), JSON.stringify({ sizes: now }, null, 1) + '\n');

const budget = fs.existsSync(BUDGET) ? JSON.parse(fs.readFileSync(BUDGET, 'utf8')) : { caps: {} };
const caps = budget.caps || {};
const over = [];
const overRows = []; // [route, bytes, limit] — for the CI-visible FAIL / DIAG lines below
const fresh = [];
for (const [k, b] of Object.entries(now)) {
  if (caps[k] != null) {
    if (b > caps[k]) { over.push(`${k} ${kib(b)} KiB > cap ${kib(caps[k])} KiB`); overRows.push([k, b, caps[k]]); }
  } else {
    fresh.push(k);
    const ceiling = /\/take\//.test(k) ? CEILING.exam : CEILING.app;
    if (b > ceiling) { over.push(`${k} ${kib(b)} KiB > §9 ceiling ${kib(ceiling)} KiB (new route, no cap yet)`); overRows.push([k, b, ceiling]); }
  }
}
// ROUTE-BUDGET-STABLE-KEY (owner, 2026-12-21): CI prints only run-quiet's summary — "failing [<check ids>]" from lines
// that START with FAIL (a route path id may not hold "(" ")"), plus up to 8 "DIAG" lines on a failure (values
// [A-Za-z0-9/_.-]). So each over-budget route gets one FAIL line named by its path without route groups, and one DIAG
// line with the exact bytes: which route and by how much is readable from the public push-run log (sizes only).
const ciRoute = (k) => (k === 'css:/layout' ? '/css/layout' : k.replace(/\/\([^)/]*\)/g, '') || '/');
const diagRoute = (k) => ciRoute(k).replace(/^\//, '').replace(/[^A-Za-z0-9/_.-]/g, '').slice(-40) || 'root';
const gone = Object.keys(caps).filter((k) => !(k in now));

if (WRITE) {
  if (over.length) {
    console.log(`ROUTE-JS-BUDGET: REFUSED --write, over budget: ${over.join('; ')}`);
    process.exit(1);
  }
  const next = {};
  for (const [k, b] of Object.entries(now).sort()) {
    const c = Math.ceil(b / STEP) * STEP;
    next[k] = caps[k] != null ? Math.min(caps[k], c) : c;
  }
  const out = {
    _doc:
      'DESIGN-V2-1 ROUTE-JS-BUDGET (scripts/ci/route-js-budget.cjs): gzip bytes of first-load JS per student page route (+ css:/layout = the root stylesheet), from .next/app-build-manifest.json. Caps only go DOWN (owner 19 Dec 2026); raising one is the OWNER\'s decision only. Cap = measured size rounded up to 0.5 KiB.',
    recordedAt: new Date().toISOString().slice(0, 10),
    ...(budget.note ? { note: budget.note } : {}),
    caps: next,
  };
  fs.writeFileSync(BUDGET, JSON.stringify(out, null, 1) + '\n');
  console.log(`ROUTE-JS-BUDGET: WROTE ${Object.keys(next).length} caps (${fresh.length} new, ${gone.length} dropped${gone.length ? ': ' + gone.join(', ') : ''})`);
  process.exit(0);
}

const exam = Object.entries(now).filter(([k]) => /\/take\//.test(k));
const biggest = Object.entries(now)
  .filter(([k]) => k !== 'css:/layout')
  .sort((a, b) => b[1] - a[1])[0];
const info = `${n} routes · largest ${biggest[0]} ${kib(biggest[1])} KiB · exam console max ${kib(Math.max(0, ...exam.map(([, b]) => b)))} KiB · root CSS ${kib(now['css:/layout'] || 0)} KiB`;
if (fresh.length) console.log(`ROUTE-JS-BUDGET: note ${fresh.length} route(s) without a cap (checked against the §9 ceiling): ${fresh.join(', ')}`);
if (gone.length) console.log(`ROUTE-JS-BUDGET: note ${gone.length} capped route(s) not in this build: ${gone.join(', ')}`);
if (over.length) {
  for (const [k, b, limit] of overRows) {
    console.log(`FAIL ${ciRoute(k)} — ${b} B > ${limit} B (+${b - limit} B)`);
    console.log(`DIAG ROUTE-JS-BUDGET over=${b - limit} size=${b} cap=${limit} route=${diagRoute(k)}`);
  }
  console.log(`ROUTE-JS-BUDGET: FAIL ${over.length} over budget — ${over.join('; ')}`);
  process.exit(1);
}
// ROUTE-BUDGET-STABLE-KEY: the 5 smallest headrooms with this build's exact bytes (route names and sizes only; in CI it
// stays in the captured log — run-quiet prints the summary line only)
const tight = Object.entries(now).filter(([k]) => caps[k] != null).map(([k, b]) => [k, b, caps[k] - b]).sort((a, b) => a[2] - b[2]).slice(0, 5);
console.log(`ROUTE-JS-BUDGET: tightest ${tight.map(([k, b, h]) => `${k} ${b} B (cap ${caps[k]}, ${h} B left)`).join('; ')}`);
console.log(`ROUTE-JS-BUDGET: PASS ${info}`);
