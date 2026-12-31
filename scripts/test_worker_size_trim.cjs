#!/usr/bin/env node
/**
 * WORKER-SIZE-TRIM gate (owner, 2026-12-19) — offline, no build needed.
 *
 *   T-1 the INSTALLED adapter (lockfile) is exactly the pinned one: version + SHA-256 of load-manifest.js, and the S1 + A
 *       patch lands on the pinned patched hash (in memory, nothing written). NEGATIVE CONTROL: one changed byte → refused.
 *   T-2 MANIFEST-SHARE + S1 self-test (sharing, lazy build, identity, own entries, bundle check, pins, negative controls).
 *   T-3 WORKER-SIZE-RATCHET self-test + the committed pin file (core buckets pinned, every raise has a reason).
 *       WORKER-SIZE-PREPUSH B (owner, 2026-12-31): a bucket within 32 KiB of its limit (pin + slack) prints a WARN naming
 *       it and the KiB left, the exit code stays 0 (info only); 32+ KiB left → no WARN; over the limit → FAIL, not WARN.
 *   T-4 WORKER-PROBE self-test (landmarks, asset sets, refuses a build that is not on the blackhole / has env files).
 *   T-5 the adapter patch imports the share module from the repository (8 levels above the adapter file) and nothing
 *       in the share module reaches the network or the filesystem.
 *   T-6 every job that runs wrangler sets up a Node that wrangler's engines field accepts (worker-probe: 22.12.0).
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
  // WORKER-SIZE-PREPUSH B: WARN within 32 KiB of the limit — info only (with the committed slack rules)
  const re = pin.buckets['route-entries'];
  const lim = re + Math.max(pin.slackKiB, Math.round((re * pin.slackPct) / 100));
  const one = (kib) => R.verdict({ kib: { 'route-entries': kib }, routes: 1 }, { ...pin, buckets: { 'route-entries': re } });
  const near = one(lim - 4);
  const far = one(lim - 32);
  const over = one(lim + 1);
  assert(near.code === 0 && near.lines.some((l) => new RegExp(`^WARN {2}WORKER-SIZE-RATCHET route-entries ${lim - 4} KiB is within 32 KiB of its limit ${lim} KiB .*: 4 KiB left`).test(l)), `4 KiB under the limit: no WARN or not exit 0 (${near.code}: ${near.lines.join(' | ')})`);
  assert(far.code === 0 && !far.lines.some((l) => /^WARN /.test(l)), '32 KiB under the limit still WARNs');
  assert(over.code === 1 && !over.lines.some((l) => /^WARN /.test(l)), 'over the limit: not a FAIL, or a WARN instead');
  return `${seen[seen.length - 1]} · ${Object.keys(pin.buckets).length} buckets pinned, manifests ${pin.buckets.manifests} KiB · WARN within 32 KiB (exit 0)`;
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

// T-6 (fix-forward, 20 Dec): ci-gates' worker-probe job ran wrangler on the workflow's Node 20.19.4; wrangler 4.x needs
// Node >= 22.12.0 (engines), so worker-split --build failed in CI only (run 50532985716). Every job that runs wrangler
// must set up a Node that satisfies wrangler's engines field.
const semver = (v) => String(v).replace(/^[^0-9]*/, '').split('.').map((n) => parseInt(n, 10) || 0);
const atLeast = (a, b) => { const x = semver(a); const y = semver(b); for (let i = 0; i < 3; i++) { if (x[i] !== y[i]) return x[i] > y[i]; } return true; };
function jobNode(wfText, jobName) {
  const top = (wfText.match(/^env:\n((?: {2}[^\n]*\n)+)/m) || [])[1] || '';
  const wfNode = (top.match(/^ {2}NODE_VERSION: '?([0-9.]+)'?/m) || [])[1];
  const start = wfText.indexOf(`\n  ${jobName}:\n`);
  if (start < 0) return { error: `job ${jobName} not found` };
  const rest = wfText.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[A-Za-z0-9_-]+:\n/);
  const body = next < 0 ? rest : rest.slice(0, next + 1);
  const head = body.split('\n    steps:')[0];
  const jobNodeV = (head.match(/^ {6}NODE_VERSION: '?([0-9.]+)'?/m) || [])[1];
  const usesEnv = /node-version: \$\{\{ env\.NODE_VERSION \}\}/.test(body);
  const literal = (body.match(/node-version: '?([0-9][0-9.]*)'?/) || [])[1];
  return { node: literal || (usesEnv ? jobNodeV || wfNode : undefined), wrangler: /wrangler|worker-split\.cjs --build|worker-probe\.cjs/.test(body) };
}
function nodeForWrangler(ciGates, deployWf, wranglerMin) {
  const a = jobNode(ciGates, 'worker-probe');
  if (a.error) return a.error;
  if (!a.node) return 'worker-probe: no Node version found';
  if (!atLeast(a.node, wranglerMin)) return `worker-probe sets up Node ${a.node} < ${wranglerMin} (wrangler engines)`;
  const d = (deployWf.match(/^ {2}NODE_VERSION: '?([0-9.]+)'?/m) || [])[1];
  if (!d || !atLeast(d, wranglerMin)) return `cloudflare-deploy sets up Node ${d} < ${wranglerMin}`;
  return '';
}
test('T-6 every job that runs wrangler sets up a Node that wrangler accepts (engines); NEGATIVE CONTROL: the job override removed → caught', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  const w = (lock.packages || {})['node_modules/wrangler'];
  assert(w && w.engines && w.engines.node, 'wrangler engines not found in package-lock.json');
  const min = (w.engines.node.match(/>=\s*([0-9.]+)/) || [])[1];
  assert(min, `unexpected wrangler engines "${w.engines.node}"`);
  const ci = fs.readFileSync(path.join(ROOT, '.github/workflows/ci-gates.yml'), 'utf8');
  const dep = fs.readFileSync(path.join(ROOT, '.github/workflows/cloudflare-deploy.yml'), 'utf8');
  const bad = nodeForWrangler(ci, dep, min);
  assert(!bad, bad);
  const broken = ci.replace(/\n {6}NODE_VERSION: '22\.12\.0'\n/, '\n');
  assert(broken !== ci && nodeForWrangler(broken, dep, min), 'negative control: removing the worker-probe Node override is not caught');
  assert(nodeForWrangler(ci, dep.replace(/^( {2}NODE_VERSION: )'?[0-9.]+'?/m, "$1'20.19.4'"), min), 'negative control: an old deploy Node is not caught');
  assert(atLeast('22.12.0', '22.12.0') && !atLeast('20.19.4', '22.12.0') && atLeast('24.1.0', '22.12.0'), 'version compare broken');
  return `wrangler ${w.version} needs Node >= ${min}; worker-probe ${jobNode(ci, 'worker-probe').node}, deploy ${(dep.match(/^ {2}NODE_VERSION: '?([0-9.]+)'?/m) || [])[1]}; 2/2 broken variants caught`;
});

console.log(`\nWORKER-SIZE-TRIM: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
