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
 *   node scripts/ci/route-js-budget.cjs            check (exit 1 on any route over its cap)
 *   node scripts/ci/route-js-budget.cjs --write    record: caps only go DOWN; new routes added; refused if any is over
 *   --next=<dir>                                   another build folder (default .next)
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

const budget = fs.existsSync(BUDGET) ? JSON.parse(fs.readFileSync(BUDGET, 'utf8')) : { caps: {} };
const caps = budget.caps || {};
const over = [];
const fresh = [];
for (const [k, b] of Object.entries(now)) {
  if (caps[k] != null) {
    if (b > caps[k]) over.push(`${k} ${kib(b)} KiB > cap ${kib(caps[k])} KiB`);
  } else {
    fresh.push(k);
    const ceiling = /\/take\//.test(k) ? CEILING.exam : CEILING.app;
    if (b > ceiling) over.push(`${k} ${kib(b)} KiB > §9 ceiling ${kib(ceiling)} KiB (new route, no cap yet)`);
  }
}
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
  console.log(`ROUTE-JS-BUDGET: FAIL ${over.length} over budget — ${over.join('; ')}`);
  process.exit(1);
}
console.log(`ROUTE-JS-BUDGET: PASS ${info}`);
