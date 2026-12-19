#!/usr/bin/env node
/**
 * STABILITY-1 S1 (owner, 2026-12-14) + WORKER-SIZE-TRIM A (owner, 2026-12-19) — compact the client-reference manifests
 * the Cloudflare worker carries. Both are patches of ONE adapter file, pinned together.
 *
 * Why: @opennextjs/cloudflare inlines every `*_client-reference-manifest.js` into the worker. Its own factoring lifts a
 * page manifest's large values into module-level `const`s, but only IDENTICAL values share one.
 *   S1 — the 67 route manifests were inlined verbatim (~3.0 MiB): they now go through the SAME factoring as pages.
 *   A  — MANIFEST-SHARE: the factored objects (375 near-identical objects, 3.8 MiB) hold only 1,166 distinct entries
 *        (178 KiB). They become range lists over one shared table, built LAZILY on first use — never at module init
 *        (scripts/ci/opennext-manifest-share.cjs). Same manifest objects for Next.js; a much smaller script.
 *
 * `--apply`: writes both patches. PINNED: the adapter version AND the SHA-256 of the pristine file (and of the patched
 * result) — any other version or source text → FAIL, nothing written (re-check the adapter before changing a pin).
 * Idempotent (an already patched file with the pinned patched hash passes).
 * `--verify` (after a build; BLOCKING in cloudflare-deploy.yml): runs the adapter's factoring + the sharing over every
 * built client-reference manifest exactly as the build does, and requires
 *   · every manifest deep-equal before / after,
 *   · loading the code builds nothing (the table exists only after the first use),
 *   · every reference to one factored object gets the SAME object (today's `const` semantics),
 *   · first use (table + the largest manifest) within FIRST_USE_BUDGET_MS (median of 3 fresh contexts),
 *   · the built bundle (handler.mjs) carries the shared table and no factored object constants.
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
const crypto = require('crypto');
const share = require('./opennext-manifest-share.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const ADAPTER_VERSION = '1.20.20';
const REL = 'node_modules/@opennextjs/cloudflare/dist/cli/build/patches/plugins/load-manifest.js';
// S1: route manifests are factored like page manifests
const BEFORE = '        if (path.endsWith("page_client-reference-manifest.js")) {';
const AFTER = '        if (path.endsWith("page_client-reference-manifest.js") || path.endsWith("route_client-reference-manifest.js")) { // STABILITY-1 S1';
// A: the factored objects come from one shared table (the share module sits 8 levels above the adapter file)
const A_BEFORE = '    const factoredObjectCode = [...factoredObjects.entries()]\n        .map(([varName, { source }]) => `const ${varName} = ${source};`)\n        .join("\\n");';
const A_AFTER = '    // WORKER-SIZE-TRIM A (scripts/ci/opennext-route-manifests.cjs): one shared entry table, each object built on first use\n    const factoredObjectCode = (await import(new URL("../../../../../../../../scripts/ci/opennext-manifest-share.cjs", import.meta.url).href)).default.shareFactoredObjects(factoredObjects, factoredManifest, { parse, Lang });';
// SHA-256 of load-manifest.js as npm installs adapter 1.20.20, and after both patches
const PINS = {
  pristine: '02a06e0a55aee541dbac8023cc9e11956c1ba9993e71d4f6972c12739208372d',
  patched: '790b6f209396bc78e157e56d2548681ff2423b3462df7da5086db043422357b9',
};
const FIRST_USE_BUDGET_MS = 50; // the table + the largest manifest's objects (node vm, median of 3)

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** the patched source, or an error string — pure (self-tested) */
function patchSource(src, version, pins = PINS) {
  if (version !== ADAPTER_VERSION) return { error: `adapter ${version || '?'} ≠ pinned ${ADAPTER_VERSION}` };
  const h = sha256(src);
  if (h === pins.patched) return { src, already: true };
  if (h !== pins.pristine) return { error: `load-manifest.js differs from the pinned source (sha256 ${h.slice(0, 12)}…, want pristine ${pins.pristine.slice(0, 12)}… or patched ${pins.patched.slice(0, 12)}…) — re-check the adapter before changing a pin` };
  if (src.split(BEFORE).length !== 2) return { error: 'the page-manifest condition (S1) was not found exactly once' };
  if (src.split(A_BEFORE).length !== 2) return { error: 'the factored-object declaration (A) was not found exactly once' };
  const out = src.replace(BEFORE, AFTER).replace(A_BEFORE, A_AFTER);
  if (sha256(out) !== pins.patched) return { error: `the patched result differs from the pinned hash (${sha256(out).slice(0, 12)}…)` };
  return { src: out, already: false };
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
  console.log(`PASS  OPENNEXT-ROUTE-MANIFESTS route manifests factored like page manifests (S1) + shared entry table built on first use (A) (${r.already ? 'already applied' : 'applied'}; adapter ${ADAPTER_VERSION}, source pinned)`);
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

/** the generated code builds nothing when loaded, references share objects, distinct objects own their entries */
function checkLazyAndIdentity(prelude, codes) {
  const ctx = vm.createContext({});
  vm.runInContext('globalThis.globalThis = globalThis;', ctx);
  vm.runInContext(prelude, ctx, { timeout: 10000 });
  if (vm.runInContext('__clS !== undefined', ctx)) return 'the shared table was built when the code was loaded (must be first use only)';
  const refs = [];
  for (const code of codes) {
    vm.runInContext(code, ctx, { timeout: 10000 });
    const m = /__RSC_MANIFEST\["([^"]+)"\]\s*=\s*\{/.exec(code);
    if (!m) continue;
    for (const r of code.slice(m.index).matchAll(/"([A-Za-z]+)": __clObj\((\d+)\)/g)) refs.push([m[1], r[1], Number(r[2])]);
  }
  if (!refs.length) return 'no manifest references a shared object';
  ctx.__refs = refs;
  const same = vm.runInContext('__refs.every(([k, f, i]) => globalThis.__RSC_MANIFEST[k] && globalThis.__RSC_MANIFEST[k][f] === __clObj(i))', ctx);
  if (!same) return 'a reference does not get the one shared object';
  // two different objects with a common entry must not share that entry's value object (separate literals today)
  const fresh = vm.runInContext(`(() => { const s = __clShared(); const seen = new Map();
    for (let i = 0; i < s.R.length; i++) { const o = __clObj(i);
      for (const k of Object.keys(o)) { const v = o[k]; if (v === null || typeof v !== 'object') continue;
        const p = seen.get(k); if (p && p.i !== i && p.v === v) return false; if (!p) seen.set(k, { i, v }); } }
    return true; })()`, ctx);
  if (!fresh) return 'two objects share one entry value (each object must own its entries)';
  return '';
}

/** ms for: the table, then the objects of the manifest that needs the most; and all objects (info) — fresh context */
function timeFirstUse(prelude, largestCode) {
  const ctx = vm.createContext({});
  vm.runInContext('globalThis.globalThis = globalThis;', ctx);
  vm.runInContext(prelude, ctx, { timeout: 10000 });
  const t = () => Number(process.hrtime.bigint()) / 1e6;
  const t0 = t();
  vm.runInContext('__clShared()', ctx);
  const t1 = t();
  vm.runInContext(largestCode, ctx, { timeout: 10000 });
  const t2 = t();
  vm.runInContext('for (let i = 0; i < __clShared().R.length; i++) __clObj(i)', ctx);
  const t3 = t();
  return { table: t1 - t0, manifest: t2 - t1, all: t3 - t0 };
}

/** the built handler.mjs carries the shared table once, uses it, and has no factored object constants — pure */
function checkBundle(src) {
  const n = (re) => (src.match(re) || []).length;
  if (n(/function __clShared\(/g) !== 1) return `function __clShared found ${n(/function __clShared\(/g)} times (want 1)`;
  if (n(/function __clObj\(/g) !== 1) return `function __clObj found ${n(/function __clObj\(/g)} times (want 1)`;
  if (n(/(?<!function )__clShared\(\)/g) !== 1) return 'the shared table is called from more than the one place inside __clObj';
  if (n(/__clObj\(\d+\)/g) < 1) return 'no manifest uses a shared object';
  const objConsts = n(/(?:^|[\s,;])v[0-9a-f]{3,}\s*=\s*\{/gm);
  if (objConsts) return `${objConsts} factored object constant(s) left in the bundle`;
  return '';
}

const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

async function verify(dotNext) {
  const adapterFile = path.join(ROOT, REL);
  const mod = await import(require('url').pathToFileURL(adapterFile).href);
  const { parse, Lang } = require(require.resolve('@ast-grep/napi', { paths: [path.dirname(adapterFile)] }));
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
  const objects = factoredObjects.size;
  const shareCode = share.shareFactoredObjects(factoredObjects, factored, { parse, Lang });
  const entries = (shareCode.match(/ from (\d+) shared entries/) || [])[1];
  const prelude = [...sharedValues].map(([n, v]) => `const ${n} = ${v};`).join('\n') + '\n' + shareCode;
  let bad = 0;
  for (const [f, code] of factored) {
    const a = evalManifest(fs.readFileSync(f, 'utf8'));
    const b = evalManifest(`${prelude}\n${code}`);
    if (!util.isDeepStrictEqual(a, b)) {
      bad++;
      console.log(`FAIL  OPENNEXT-ROUTE-MANIFESTS-VERIFY ${path.relative(dotNext, f).replace(/\\/g, '/')} differs after factoring + sharing`);
    }
  }
  const okEq = bad === 0 && routes > 0;
  console.log(`${okEq ? 'PASS' : 'FAIL'}  OPENNEXT-ROUTE-MANIFESTS-VERIFY ${factored.size - bad}/${factored.size} manifests identical after factoring + sharing (${routes} route manifests)`);

  const lazyErr = checkLazyAndIdentity(prelude, [...factored.values()]);
  const handler = path.join(dotNext, '..', 'handler.mjs');
  const bundleErr = fs.existsSync(handler) ? checkBundle(fs.readFileSync(handler, 'utf8')) : `no built bundle next to ${path.basename(dotNext)} (handler.mjs)`;
  const err = lazyErr || bundleErr;
  console.log(err ? `FAIL  MANIFEST-SHARE ${err}` : `PASS  MANIFEST-SHARE ${objects} objects from ${entries} shared entries · nothing built at load · one object per reference · each object owns its entries · bundle: shared table present, 0 object constants`);

  const count = (c) => (c.match(/__clObj\(/g) || []).length;
  const largest = [...factored.values()].sort((x, y) => count(y) - count(x) || y.length - x.length)[0];
  const runs = [0, 1, 2].map(() => timeFirstUse(prelude, largest));
  const table = median(runs.map((r) => r.table));
  const manifest = median(runs.map((r) => r.manifest));
  const all = median(runs.map((r) => r.all));
  const okT = table + manifest <= FIRST_USE_BUDGET_MS;
  console.log(`${okT ? 'PASS' : 'FAIL'}  MANIFEST-SHARE-FIRST-USE table ${table.toFixed(1)} ms + largest manifest ${manifest.toFixed(1)} ms = ${(table + manifest).toFixed(1)} ms ≤ budget ${FIRST_USE_BUDGET_MS} ms (all ${objects} objects ${all.toFixed(1)} ms, info; median of 3)`);
  return okEq && !err && okT ? 0 : 1;
}

function selfTest() {
  const SRC = `x\n${BEFORE}\n  y\n${A_BEFORE}\nz\n`;
  const PATCHED = SRC.replace(BEFORE, AFTER).replace(A_BEFORE, A_AFTER);
  const P = { pristine: sha256(SRC), patched: sha256(PATCHED) };
  const astGrep = (() => { try { return require(require.resolve('@ast-grep/napi', { paths: [path.dirname(path.join(ROOT, REL))] })); } catch { return null; } })();
  const cases = [
    ['pinned version + pinned source → both patches once', () => { const r = patchSource(SRC, ADAPTER_VERSION, P); return !r.error && r.src === PATCHED; }],
    ['idempotent', () => patchSource(PATCHED, ADAPTER_VERSION, P).already === true],
    ['another adapter version → refused', () => !!patchSource(SRC, '1.21.0', P).error],
    ['NEGATIVE CONTROL: one changed byte in the adapter source → refused', () => /differs from the pinned source/.test(patchSource(SRC.replace('y', 'Y'), ADAPTER_VERSION, P).error || '')],
    ['NEGATIVE CONTROL: the real pins refuse a changed adapter file', () => /differs from the pinned source/.test(patchSource(`${SRC} `, ADAPTER_VERSION).error || '')],
    ['S1 condition missing (pinned) → refused', () => { const s = 'x\n'; return /\(S1\)/.test(patchSource(s, ADAPTER_VERSION, { pristine: sha256(s), patched: 'x' }).error || ''); }],
    ['A declaration missing (pinned) → refused', () => { const s = `x\n${BEFORE}\n`; return /\(A\)/.test(patchSource(s, ADAPTER_VERSION, { pristine: sha256(s), patched: 'x' }).error || ''); }],
    ['a patched result off its pin → refused', () => /patched result differs/.test(patchSource(SRC, ADAPTER_VERSION, { pristine: P.pristine, patched: 'f'.repeat(64) }).error || '')],
    ['the committed pins are 64-hex and different', () => /^[0-9a-f]{64}$/.test(PINS.pristine) && /^[0-9a-f]{64}$/.test(PINS.patched) && PINS.pristine !== PINS.patched],
    ['the share module sits 8 levels above the adapter file', () => path.resolve(path.dirname(path.join(ROOT, REL)), '../../../../../../../../scripts/ci/opennext-manifest-share.cjs') === path.join(__dirname, 'opennext-manifest-share.cjs') && fs.existsSync(path.join(__dirname, 'opennext-manifest-share.cjs'))],
    ['equal manifests compare equal, a changed one does not', () => {
      const m = 'globalThis.__RSC_MANIFEST=globalThis.__RSC_MANIFEST||{};globalThis.__RSC_MANIFEST["/a/route"]={"clientModules":{"x":{"id":1}}};';
      return util.isDeepStrictEqual(evalManifest(m), evalManifest(m)) && !util.isDeepStrictEqual(evalManifest(m), evalManifest(m.replace('"id":1', '"id":2')));
    }],
    ['ranges round-trip', () => { const ids = [0, 1, 2, 5, 7, 8, 40, 41, 42, 1000]; return util.isDeepStrictEqual(share.decodeRanges(share.encodeRanges(ids)), ids) && share.encodeRanges([]) === ''; }],
    ['bundle check: shared table passes, a leftover object constant or a second call fails', () => {
      const ok = `${share.RUNTIME}\nfunction __clShared(){return __clS}\nvar va1=["1"];x={"clientModules": __clObj(0)}`;
      return checkBundle(ok) === '' && !!checkBundle(`${ok}\nvar vab1={"a":1}`) && !!checkBundle(`${ok}\n__clShared()`) && !!checkBundle('');
    }],
    ['sharing: same manifests, lazy, one object per reference, own entries (near-identical objects)', () => {
      if (!astGrep) return false;
      const objs = new Map([
        ['va01', { source: '{"/p/a.tsx": {"id": 1, "name": "*", "chunks": vc1, "async": false}, "/p/b.tsx": {"id": 2, "name": "*", "chunks": [], "async": false}}' }],
        ['va02', { source: '{"/p/a.tsx": {"id": 1, "name": "*", "chunks": vc1, "async": false}, "/p/c.tsx": {"id": 3, "name": "*", "chunks": [], "async": false}, 12: {"id": 4}}' }],
      ]);
      const pre = 'globalThis.__RSC_MANIFEST = (globalThis.__RSC_MANIFEST || {});';
      const man = new Map([['m1', `${pre}globalThis.__RSC_MANIFEST["/x/page"] = {"moduleLoading": {"prefix": ""}, "clientModules": va01, "ssrModuleMapping": va02};`], ['m2', `${pre}globalThis.__RSC_MANIFEST["/y/route"] = {"clientModules": va02};`]]);
      const orig = new Map(man);
      const pv = `const vc1 = ["9", "static/chunks/9.js"];\nconst va01 = ${objs.get('va01').source};\nconst va02 = ${objs.get('va02').source};`;
      const code = share.shareFactoredObjects(objs, man, astGrep);
      const values = 'const vc1 = ["9", "static/chunks/9.js"];\n';
      for (const k of man.keys()) if (!util.isDeepStrictEqual(evalManifest(`${pv}\n${orig.get(k)}`), evalManifest(`${values}${code}\n${man.get(k)}`))) return false;
      return /from 4 shared entries/.test(code) && !/va0[12]/.test([...man.values()].join('')) && checkLazyAndIdentity(`${values}${code}`, [...man.values()]) === '';
    }],
    ['sharing refuses a spread / computed / __proto__ key', () => {
      if (!astGrep) return false;
      const t = (src) => { try { share.shareFactoredObjects(new Map([['va01', { source: src }]]), new Map([['m', '"clientModules": va01']]), astGrep); return false; } catch { return true; } };
      return t('{...x, "a": 1}') && t('{[k]: 1}') && t('{"__proto__": {}}');
    }],
    ['NEGATIVE CONTROL: the same code, but building the table at load, fails the lazy check (and only that)', () => {
      if (!astGrep) return false;
      const objs = new Map([['va01', { source: '{"/p/a.tsx": {"id": 1}, "/p/b.tsx": {"id": 2}}' }]]);
      const man = new Map([['m1', 'globalThis.__RSC_MANIFEST = (globalThis.__RSC_MANIFEST || {});globalThis.__RSC_MANIFEST["/x/page"] = {"clientModules": va01};']]);
      const code = share.shareFactoredObjects(objs, man, astGrep);
      return checkLazyAndIdentity(code, [...man.values()]) === '' && /built when the code was loaded/.test(checkLazyAndIdentity(`${code}\n__clShared();`, [...man.values()]));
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

module.exports = { patchSource, apply, verify, selfTest, checkBundle, ADAPTER_VERSION, BEFORE, AFTER, A_BEFORE, A_AFTER, PINS };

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
