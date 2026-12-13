#!/usr/bin/env node
/**
 * STABILITY-1 S1 (owner, 2026-12-14) — compact the API-route client-reference manifests in the Cloudflare worker.
 *
 * Why: Cloudflare refuses an upload when the worker's startup exceeds its CPU limit (code 10021). Startup is almost all
 * V8 compiling the ~25 MiB script, so it grows with the script's size. @opennextjs/cloudflare inlines every
 * `*_client-reference-manifest.js` into the worker; it already FACTORS the page manifests (large repeated values become
 * one shared `const`), but loads the 67 route manifests verbatim (~3.0 MiB of near-identical objects).
 *
 * What: `--apply` widens the adapter's one condition so route manifests go through the SAME factoring as page manifests
 * (its own `factorManifestValues` / `factorObjectValues`). Next.js still receives the same manifest objects; only the
 * script shrinks. Pinned to the adapter version below: any other version or source text → FAIL, nothing written
 * (re-check the adapter before raising the pin). Idempotent.
 * `--verify` (after a build): runs the adapter's factoring over every built client-reference manifest exactly as the
 * build does, evaluates the original and the factored code, and requires deep equality for each one.
 *
 *   node scripts/ci/opennext-route-manifests.cjs --apply
 *   node scripts/ci/opennext-route-manifests.cjs --verify [.open-next/server-functions/default/.next]
 *   node scripts/ci/opennext-route-manifests.cjs --self-test
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const util = require('util');
const v8 = require('v8');

const ROOT = path.resolve(__dirname, '..', '..');
const ADAPTER_VERSION = '1.20.20';
const REL = 'node_modules/@opennextjs/cloudflare/dist/cli/build/patches/plugins/load-manifest.js';
const BEFORE = '        if (path.endsWith("page_client-reference-manifest.js")) {';
const AFTER = '        if (path.endsWith("page_client-reference-manifest.js") || path.endsWith("route_client-reference-manifest.js")) { // STABILITY-1 S1';

/** the patched source, or an error string — pure (self-tested) */
function patchSource(src, version) {
  if (version !== ADAPTER_VERSION) return { error: `adapter ${version || '?'} ≠ pinned ${ADAPTER_VERSION}` };
  if (src.includes(AFTER)) {
    if (src.split(AFTER).length !== 2 || src.includes(BEFORE)) return { error: 'patched source is not in the expected shape' };
    return { src, already: true };
  }
  if (src.split(BEFORE).length !== 2) return { error: 'the page-manifest condition was not found exactly once' };
  return { src: src.replace(BEFORE, AFTER), already: false };
}

function apply(root = ROOT) {
  const file = path.join(root, REL);
  const pkg = path.join(root, 'node_modules/@opennextjs/cloudflare/package.json');
  if (!fs.existsSync(file) || !fs.existsSync(pkg)) {
    console.log('FAIL  OPENNEXT-ROUTE-MANIFESTS the adapter is not installed');
    return 1;
  }
  const r = patchSource(fs.readFileSync(file, 'utf8'), JSON.parse(fs.readFileSync(pkg, 'utf8')).version);
  if (r.error) {
    console.log(`FAIL  OPENNEXT-ROUTE-MANIFESTS ${r.error} — nothing written`);
    return 1;
  }
  if (!r.already) fs.writeFileSync(file, r.src);
  console.log(`PASS  OPENNEXT-ROUTE-MANIFESTS route manifests factored like page manifests (${r.already ? 'already applied' : 'applied'}; adapter ${ADAPTER_VERSION})`);
  return 0;
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('_client-reference-manifest.js')) out.push(p);
  }
  return out;
}

/** evaluates manifest code in a fresh context and returns its __RSC_MANIFEST */
function evalManifest(code) {
  const ctx = { globalThis: {} };
  ctx.globalThis = ctx;
  vm.runInNewContext(code, ctx, { timeout: 10000 });
  // cloned into this realm (objects of another vm realm never deep-equal: different prototypes)
  return v8.deserialize(v8.serialize(ctx.__RSC_MANIFEST));
}

async function verify(dotNext) {
  const mod = await import(require('url').pathToFileURL(path.join(ROOT, REL)).href);
  const files = walk(path.join(dotNext, 'server', 'app'));
  const factoredObjects = new Map();
  const prefixMap = new Map();
  const factored = new Map();
  let routes = 0;
  for (const f of files) {
    if (!/(page|route)_client-reference-manifest\.js$/.test(f)) continue;
    if (f.endsWith('route_client-reference-manifest.js')) routes++;
    factored.set(f, mod.factorManifestValues(fs.readFileSync(f, 'utf8'), factoredObjects, prefixMap));
  }
  const sharedValues = new Map();
  mod.factorObjectValues(factoredObjects, sharedValues, prefixMap);
  const prelude = [...sharedValues].map(([n, v]) => `const ${n} = ${v};`).join('\n') + '\n' + [...factoredObjects].map(([n, { source }]) => `const ${n} = ${source};`).join('\n');
  let bad = 0;
  for (const [f, code] of factored) {
    const a = evalManifest(fs.readFileSync(f, 'utf8'));
    const b = evalManifest(`${prelude}\n${code}`);
    if (!util.isDeepStrictEqual(a, b)) {
      bad++;
      console.log(`FAIL  OPENNEXT-ROUTE-MANIFESTS-VERIFY ${path.relative(dotNext, f).replace(/\\/g, '/')} differs after factoring`);
    }
  }
  const ok = bad === 0 && routes > 0;
  console.log(`${ok ? 'PASS' : 'FAIL'}  OPENNEXT-ROUTE-MANIFESTS-VERIFY ${factored.size - bad}/${factored.size} manifests identical after factoring (${routes} route manifests)`);
  return ok ? 0 : 1;
}

function selfTest() {
  const SRC = `x\n${BEFORE}\n  y\n`;
  const cases = [
    ['pinned version → patched once', () => { const r = patchSource(SRC, ADAPTER_VERSION); return !r.error && r.src.split(AFTER).length === 2 && !r.src.includes(BEFORE); }],
    ['idempotent', () => { const r = patchSource(patchSource(SRC, ADAPTER_VERSION).src, ADAPTER_VERSION); return r.already === true; }],
    ['another adapter version → refused', () => !!patchSource(SRC, '1.21.0').error],
    ['condition missing → refused', () => !!patchSource('x\n', ADAPTER_VERSION).error],
    ['condition twice → refused', () => !!patchSource(SRC + BEFORE, ADAPTER_VERSION).error],
    ['equal manifests compare equal, a changed one does not', () => {
      const m = 'globalThis.__RSC_MANIFEST=globalThis.__RSC_MANIFEST||{};globalThis.__RSC_MANIFEST["/a/route"]={"clientModules":{"x":{"id":1}}};';
      return util.isDeepStrictEqual(evalManifest(m), evalManifest(m)) && !util.isDeepStrictEqual(evalManifest(m), evalManifest(m.replace('"id":1', '"id":2')));
    }],
  ];
  let ok = true;
  for (const [name, fn] of cases) {
    let pass = false;
    try { pass = fn(); } catch { pass = false; }
    if (!pass) { ok = false; console.log(`opennext-route-manifests self-test FAIL: ${name}`); }
  }
  console.log(`opennext-route-manifests self-test: ${ok ? 'OK' : 'FAIL'} — ${cases.length} cases`);
  return ok;
}

module.exports = { patchSource, apply, verify, selfTest, ADAPTER_VERSION, BEFORE, AFTER };

if (require.main === module) {
  const a = process.argv;
  if (a.includes('--self-test')) process.exit(selfTest() ? 0 : 1);
  if (a.includes('--apply')) process.exit(apply());
  if (a.includes('--verify')) {
    const i = a.indexOf('--verify');
    const dir = a[i + 1] && !a[i + 1].startsWith('--') ? a[i + 1] : path.join(ROOT, '.open-next/server-functions/default/.next');
    verify(path.resolve(dir)).then((c) => process.exit(c), (e) => { console.log(`FAIL  OPENNEXT-ROUTE-MANIFESTS-VERIFY threw — ${String(e && e.message).slice(0, 200)}`); process.exit(1); });
  } else {
    console.log('usage: --apply | --verify [dir] | --self-test');
    process.exit(1);
  }
}
