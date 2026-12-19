#!/usr/bin/env node
/**
 * WORKER-SIZE-TRIM gate (owner, 2026-12-19) — offline, no build needed.
 *
 *   T-1 the INSTALLED adapter (lockfile) is exactly the pinned one: version + SHA-256 of load-manifest.js, and the S1 + A
 *       patch lands on the pinned patched hash (in memory, nothing written). NEGATIVE CONTROL: one changed byte → refused.
 *   T-2 MANIFEST-SHARE + S1 self-test (sharing, lazy build, identity, own entries, bundle check, pins, negative controls).
 *   T-3 WORKER-SIZE-RATCHET self-test + the committed pin file (core buckets pinned, every raise has a reason).
 *   T-4 WORKER-PROBE self-test (landmarks, asset sets, refuses a build that is not on the blackhole / has env files).
 *   T-5 the adapter patch imports the share module from the repository (8 levels above the adapter file) and nothing
 *       in the share module reaches the network or the filesystem.
 * The deploy / CI wiring (apply → build → verify → size → ratchet; worker-probe job; deploy waits for it) is in
 * DEPLOY-GATE-1 (scripts/test_deploy_gate1.cjs, G-2 / G-18 / G-8).
 * Run: node scripts/test_worker_size_trim.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
let passed = 0;
let failed = 0;
function test(name, fn) {
  let out;
  try { out = fn(); } catch (e) { out = e; }
  if (out instanceof Error || out === false) { failed++; console.log(`  FAIL  ${name}${out instanceof Error ? ` — ${out.message}` : ''}`); }
  else { passed++; console.log(`  PASS  ${name}${typeof out === 'string' ? ` — ${out}` : ''}`); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };
const quiet = (fn) => { const log = console.log; const seen = []; console.log = (...a) => seen.push(a.join(' ')); try { return { r: fn(), seen }; } finally { console.log = log; } };

const O = require('./ci/opennext-route-manifests.cjs');
const R = require('./ci/worker-size-ratchet.cjs');
const P = require('./ci/worker-probe.cjs');

console.log('WORKER-SIZE-TRIM (offline)');

test('T-1 the installed adapter matches the pins (version + SHA-256); S1 + A land on the patched pin; one changed byte is refused', () => {
  const file = path.join(ROOT, 'node_modules/@opennextjs/cloudflare/dist/cli/build/patches/plugins/load-manifest.js');
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules/@opennextjs/cloudflare/package.json'), 'utf8')).version;
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  const locked = lock.packages && lock.packages['node_modules/@opennextjs/cloudflare'] && lock.packages['node_modules/@opennextjs/cloudflare'].version;
  assert(locked === O.ADAPTER_VERSION && version === O.ADAPTER_VERSION, `lockfile ${locked} / installed ${version} ≠ pinned ${O.ADAPTER_VERSION}`);
  const src = fs.readFileSync(file, 'utf8');
  const r = O.patchSource(src, version);
  assert(!r.error, r.error);
  const again = O.patchSource(r.src, version);
  assert(again.already === true, 'the patched result is not recognised as patched');
  const bad = O.patchSource(src.replace('function', 'function '), version);
  assert(bad.error && /differs from the pinned source/.test(bad.error), 'a changed adapter source was not refused');
  return `adapter ${version} ${r.already ? 'already patched' : 'pristine'} · patch → pinned hash · changed byte refused`;
});

test('T-2 MANIFEST-SHARE + S1 self-test', () => {
  const { r, seen } = quiet(() => O.selfTest());
  assert(r === true, seen.filter((l) => /FAIL/.test(l)).join(' | '));
  return seen[seen.length - 1];
});

test('T-3 WORKER-SIZE-RATCHET self-test + committed pins', () => {
  const { r, seen } = quiet(() => R.selfTest());
  assert(r === true, seen.filter((l) => /FAIL/.test(l)).join(' | '));
  const pin = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/ci/worker-size-ratchet.json'), 'utf8'));
  for (const k of ['manifests', 'route-entries', 'server-chunks', 'next-runtime', 'next-og', 'react', 'middleware', 'opennext-glue']) assert(Number.isInteger(pin.buckets[k]), `core bucket ${k} has no pin`);
  assert(pin.buckets.manifests <= 1024, `the manifests pin ${pin.buckets.manifests} KiB undoes MANIFEST-SHARE (≤ 1024 KiB)`);
  return `${seen[seen.length - 1]} · ${Object.keys(pin.buckets).length} buckets pinned, manifests ${pin.buckets.manifests} KiB`;
});

test('T-4 WORKER-PROBE self-test', () => {
  const { r, seen } = quiet(() => P.selfTest());
  assert(r === true, seen.filter((l) => /FAIL/.test(l)).join(' | '));
  assert(P.PAGES.length >= 40, `only ${P.PAGES.length} pages probed`);
  return `${seen[seen.length - 1]} · ${P.PAGES.length} pages`;
});

test('T-5 the patch imports the repository share module; the share module is pure', () => {
  assert(O.A_AFTER.includes('new URL("../../../../../../../../scripts/ci/opennext-manifest-share.cjs", import.meta.url)') && O.A_AFTER.includes('.default.shareFactoredObjects(factoredObjects, factoredManifest, { parse, Lang })'), 'the A patch does not import the share module as pinned');
  const s = fs.readFileSync(path.join(ROOT, 'scripts/ci/opennext-manifest-share.cjs'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  assert(!/require\(|import\(|fetch\(|process\.env/.test(s), 'the share module requires / imports / fetches / reads env');
  assert(/let __clS;/.test(s) && !/__clShared\(\);\s*$/m.test(s.split('RUNTIME')[0]), 'the generated code shape changed');
  return 'A → scripts/ci/opennext-manifest-share.cjs · no require / import / fetch / env';
});

console.log(`\nWORKER-SIZE-TRIM: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
