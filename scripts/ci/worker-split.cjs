#!/usr/bin/env node
/**
 * WORKER-STARTUP (owner, 2026-12-17; option A) — ship the OpenNext page handler as its OWN worker module.
 *
 * Why: Cloudflare allows 1 s of startup CPU and refuses an upload over it (code 10021). ~97 % of our startup was V8
 * parsing one 20 MB script. OpenNext's worker.js already loads the page handler with `await import(...)` on the first
 * request that needs it, but wrangler bundled it back into the one script, so it was parsed at startup anyway. The new
 * module registry compiles a module on its first import, so a separate module costs nothing at startup.
 *
 * `--build` (after `opennextjs-cloudflare build`, in the folder that holds .open-next):
 *   1. bundles .open-next/server-functions/default/handler.mjs with the same wrangler and the same compatibility
 *      settings / minify as wrangler.jsonc into .open-next/split/handler.mjs (+ its wasm / font modules);
 *   2. points the ONE import in .open-next/worker.js at ./split/handler.mjs. Anything unexpected → FAIL, nothing changed.
 * `--verify` (BLOCKING in cloudflare-deploy.yml, before the cache is filled): bundles the real worker (dry run, nothing
 *   uploaded) and requires: the registry pinned (new_module_registry on, legacy_module_registry off) · the handler only
 *   in split/handler.mjs, loaded by a dynamic import, never by a static one · the main script under ENTRY_CAP_KIB · the
 *   middleware (session refresh, sign-in redirects) in the main script and awaited BEFORE the handler is imported.
 * MIDDLEWARE: it is not moved. Every request still goes worker.ts → OpenNext worker.js → middleware → (only then) the
 *   handler. Page and API checks (requireAdminPage, MFA) run inside the handler exactly as before.
 * Numbers and PASS / FAIL only — wrangler's output is never printed (the repository is public).
 *
 *   node scripts/ci/worker-split.cjs --build | --verify [--dir <dry-run outdir>] | --self-test
 * Gate: scripts/test_worker_split.cjs (WORKER-SPLIT).
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const BEFORE = 'await import("./server-functions/default/handler.mjs")';
const AFTER = 'await import("./split/handler.mjs")';
const MIDDLEWARE_CALL = 'await middlewareHandler(request, env, ctx)';
const ENTRY_CAP_KIB = 1024; // the main script was 499 KiB on 2026-12-17 (middleware + OpenNext glue); 19 MiB before the split
const HANDLER_MIN_KIB = 5120; // the handler is ~19 MiB; far less means it was not the real one

/** JSONC → object: comments outside strings and trailing commas removed */
function parseJsonc(t) {
  let out = '';
  let inS = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (inS) {
      out += c;
      if (c === '\\') out += t[++i] ?? '';
      else if (c === '"') inS = false;
    } else if (c === '"') {
      inS = true;
      out += c;
    } else if (c === '/' && t[i + 1] === '/') {
      while (i < t.length && t[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && t[i + 1] === '*') {
      i = t.indexOf('*/', i + 2) + 1;
      if (i === 0) break;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

/** owner condition 1: the registry is pinned by FLAG — a later change of compatibility_date cannot switch it off */
function checkConfig(cfg) {
  const flags = Array.isArray(cfg.compatibility_flags) ? cfg.compatibility_flags : [];
  if (flags.includes('legacy_module_registry')) return 'legacy_module_registry is on — it compiles every module at startup (the split would do nothing)';
  if (!flags.includes('new_module_registry')) return 'compatibility_flags does not pin new_module_registry';
  if (cfg.find_additional_modules !== true) return 'find_additional_modules is not true';
  if (cfg.base_dir !== '.open-next') return `base_dir is ${JSON.stringify(cfg.base_dir)} (want ".open-next")`;
  if (cfg.env && Object.keys(cfg.env).length) return 'wrangler.jsonc has "env" sections — they can override the pinned flags';
  const rules = Array.isArray(cfg.rules) ? cfg.rules : [];
  // every type is narrowed to split/ with no fallback: the default rules would attach every .wasm / .bin / .txt / .html
  // under .open-next, and a build without the split step stops on the page handler's wasm instead of shipping one script
  for (const type of ['ESModule', 'CompiledWasm', 'Data', 'Text']) {
    const r = rules.filter((x) => x.type === type);
    if (r.length !== 1 || r[0].fallthrough !== false || !Array.isArray(r[0].globs) || !r[0].globs.length || !r[0].globs.every((g) => g.startsWith('**/split/'))) return `rules: ${type} must be one rule, globs under **/split/, fallthrough false`;
  }
  if (rules.length !== 4) return `rules: ${rules.length} rules (want 4)`;
  return '';
}

/** OpenNext's worker.js with its one handler import pointing at the split module, or an error — pure */
function patchWorker(src) {
  if (src.split(AFTER).length === 2 && !src.includes(BEFORE)) return { src, already: true };
  if (src.split(BEFORE).length !== 2 || src.includes(AFTER)) return { error: 'the handler import was not found exactly once in .open-next/worker.js' };
  const mw = src.indexOf(MIDDLEWARE_CALL);
  if (mw < 0 || mw > src.indexOf(BEFORE)) return { error: 'the middleware is not awaited before the handler import' };
  return { src: src.replace(BEFORE, AFTER), already: false };
}

/** the bundle Cloudflare would receive: { name: text | size } checks — pure over (main script, module list) */
function checkBundle({ main, worker, handlerKiB, jsModules }) {
  const kib = Math.round(Buffer.byteLength(main) / 1024);
  if (kib > ENTRY_CAP_KIB) return `the main script is ${kib} KiB > ${ENTRY_CAP_KIB} KiB — something big is parsed at startup again`;
  if (!Number.isFinite(handlerKiB) || handlerKiB < HANDLER_MIN_KIB) return `split/handler.mjs is ${Number.isFinite(handlerKiB) ? `${handlerKiB} KiB` : 'missing'} (want ≥ ${HANDLER_MIN_KIB} KiB)`;
  const extra = jsModules.filter((m) => m !== 'worker.js' && m !== 'split/handler.mjs');
  if (extra.length) return `unexpected script modules: ${extra.slice(0, 5).join(', ')}`;
  const dyn = main.match(/import\(\s*["'`]\.\/split\/handler\.mjs["'`]\s*\)/g) || [];
  if (dyn.length !== 1) return `the main script imports the handler dynamically ${dyn.length} times (want 1)`;
  if (/(?:from|import)\s*["']\.\/split\/handler\.mjs["']/.test(main)) return 'the main script imports the handler STATICALLY — it would be parsed at startup';
  const p = patchWorker(worker);
  if (p.error || !p.already) return p.error || '.open-next/worker.js still imports the unsplit handler';
  const mw = worker.indexOf(MIDDLEWARE_CALL);
  if (mw < 0 || mw > worker.indexOf(AFTER)) return 'the middleware is not awaited before the handler import';
  if (!/import \{ handler as middlewareHandler \} from "\.\/middleware\/handler\.mjs"/.test(worker)) return 'the middleware is not a static import of the main script';
  return '';
}

const wrangler = (args, cwd) => spawnSync('npx', ['wrangler', ...args], { cwd, encoding: 'utf8', shell: process.platform === 'win32', timeout: 600000, maxBuffer: 64 * 1024 * 1024 });
const fail = (m) => {
  console.log(`FAIL  WORKER-SPLIT ${m}`);
  return 1;
};

function build(root = ROOT) {
  const cfg = parseJsonc(fs.readFileSync(path.join(root, 'wrangler.jsonc'), 'utf8'));
  const bad = checkConfig(cfg);
  if (bad) return fail(`wrangler.jsonc: ${bad}`);
  const on = path.join(root, '.open-next');
  const workerFile = path.join(on, 'worker.js');
  if (!fs.existsSync(workerFile) || !fs.existsSync(path.join(on, 'server-functions/default/handler.mjs'))) return fail('no OpenNext build (.open-next) here');
  const p = patchWorker(fs.readFileSync(workerFile, 'utf8'));
  if (p.error) return fail(p.error);
  const tmp = path.join(on, 'split-src');
  const split = path.join(on, 'split');
  for (const d of [tmp, split]) fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  fs.writeFileSync(path.join(tmp, 'entry.mjs'), 'export { handler } from "../server-functions/default/handler.mjs";\nexport default {};\n');
  // same runtime settings as the worker itself, so both modules are bundled for the same runtime
  const { compatibility_date, compatibility_flags, minify } = cfg;
  fs.writeFileSync(path.join(tmp, 'wrangler.json'), JSON.stringify({ name: 'split', main: 'entry.mjs', compatibility_date, compatibility_flags, minify }));
  const r = wrangler(['deploy', '--dry-run', '--config', 'wrangler.json', '--outdir', 'out'], tmp);
  if (r.status !== 0) return fail(`bundling the handler failed (exit ${r.status === null ? 'signal' : r.status}) — output withheld`);
  fs.mkdirSync(split);
  let n = 0;
  for (const f of fs.readdirSync(path.join(tmp, 'out'))) {
    if (/\.(map|md)$/i.test(f)) continue;
    fs.copyFileSync(path.join(tmp, 'out', f), path.join(split, f === 'entry.js' ? 'handler.mjs' : f));
    n++;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  if (!fs.existsSync(path.join(split, 'handler.mjs'))) return fail('the bundled handler was not written');
  fs.writeFileSync(workerFile, p.src);
  console.log(`PASS  WORKER-SPLIT the page handler is its own module (${Math.round(fs.statSync(path.join(split, 'handler.mjs')).size / 1024)} KiB, ${n} files)`);
  return 0;
}

function verify(dirArg, root = ROOT) {
  const bad = checkConfig(parseJsonc(fs.readFileSync(path.join(root, 'wrangler.jsonc'), 'utf8')));
  if (bad) return fail(`wrangler.jsonc: ${bad}`);
  let dir = dirArg;
  if (!dir) {
    dir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'worker-split-'));
    const r = wrangler(['deploy', '--dry-run', '--outdir', dir], root);
    if (r.status !== 0) return fail(`the dry-run bundle failed (exit ${r.status === null ? 'signal' : r.status}) — output withheld`);
  }
  const names = fs.readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile()).map((e) => path.relative(dir, path.join(e.parentPath || e.path, e.name)).replace(/\\/g, '/'));
  if (!names.includes('worker.js')) return fail('no worker.js in the dry-run bundle');
  const main = fs.readFileSync(path.join(dir, 'worker.js'), 'utf8');
  const h = path.join(dir, 'split/handler.mjs');
  const handlerKiB = fs.existsSync(h) ? Math.round(fs.statSync(h).size / 1024) : NaN;
  const err = checkBundle({ main, worker: fs.readFileSync(path.join(root, '.open-next/worker.js'), 'utf8'), handlerKiB, jsModules: names.filter((f) => /\.(m|c)?js$/.test(f)) });
  if (err) return fail(err);
  console.log(`PASS  WORKER-SPLIT main script ${Math.round(Buffer.byteLength(main) / 1024)} KiB ≤ ${ENTRY_CAP_KIB} KiB (parsed at startup) · handler ${handlerKiB} KiB loaded on first use · module registry pinned · middleware first`);
  return 0;
}

function selfTest() {
  const CFG = () => ({
    compatibility_flags: ['nodejs_compat', 'new_module_registry'],
    find_additional_modules: true,
    base_dir: '.open-next',
    rules: ['ESModule', 'CompiledWasm', 'Data', 'Text'].map((type) => ({ type, globs: ['**/split/*.x'], fallthrough: false })),
  });
  const cfg = (fn) => {
    const c = CFG();
    fn(c);
    return checkConfig(c);
  };
  const W = `import { handler as middlewareHandler } from "./middleware/handler.mjs";\nconst r = ${MIDDLEWARE_CALL};\nconst { handler } = ${AFTER};\n`;
  const B = (o = {}) => checkBundle({ main: 'x;let{handler:w}=await import("./split/handler.mjs");', worker: W, handlerKiB: 19000, jsModules: ['worker.js', 'split/handler.mjs'], ...o });
  const RAW = W.replace(AFTER, BEFORE);
  const cases = [
    ['a correct config passes', cfg(() => {}), ''],
    ['registry flag missing (date alone) → FAIL', cfg((c) => c.compatibility_flags.pop()), 'does not pin'],
    ['legacy registry on → FAIL', cfg((c) => c.compatibility_flags.push('legacy_module_registry')), 'legacy_module_registry is on'],
    ['find_additional_modules off → FAIL', cfg((c) => { c.find_additional_modules = false; }), 'find_additional_modules'],
    ['a rule with a fallback → FAIL', cfg((c) => { c.rules[1].fallthrough = true; }), 'CompiledWasm'],
    ['a wide glob → FAIL', cfg((c) => { c.rules[0].globs = ['**/*.mjs']; }), 'ESModule'],
    ['an env section → FAIL', cfg((c) => { c.env = { x: {} }; }), '"env"'],
    ['a correct bundle passes', B(), ''],
    ['the handler back in the main script → FAIL', B({ main: `${'a'.repeat(19 * 1024 * 1024)}import("./split/handler.mjs")` }), 'parsed at startup again'],
    ['a static import of the handler → FAIL', B({ main: 'import{handler}from"./split/handler.mjs";import("./split/handler.mjs")' }), 'STATICALLY'],
    ['no import of the handler → FAIL', B({ main: 'x' }), '0 times'],
    ['handler module missing → FAIL', B({ handlerKiB: NaN }), 'missing'],
    ['a stub handler → FAIL', B({ handlerKiB: 3 }), 'want ≥'],
    ['another script module → FAIL', B({ jsModules: ['worker.js', 'split/handler.mjs', 'x.js'] }), 'unexpected'],
    ['middleware after the handler → FAIL', B({ worker: `import { handler as middlewareHandler } from "./middleware/handler.mjs";\n${AFTER}\n${MIDDLEWARE_CALL}` }), 'middleware is not awaited before'],
    ['middleware removed → FAIL', B({ worker: W.replace(MIDDLEWARE_CALL, 'request') }), 'middleware is not awaited before'],
    ['worker.js not split → FAIL', B({ worker: RAW }), 'unsplit'],
    ['patch: one import moved', patchWorker(RAW).src === W ? '' : 'wrong output', ''],
    ['patch: idempotent', patchWorker(W).already ? '' : 'not idempotent', ''],
    ['patch: no import → FAIL', patchWorker('x').error || '', 'exactly once'],
    ['patch: two imports → FAIL', patchWorker(RAW + RAW).error || '', 'exactly once'],
    ['patch: middleware missing → FAIL', patchWorker(RAW.replace(MIDDLEWARE_CALL, 'y')).error || '', 'middleware'],
  ];
  let ok = true;
  for (const [name, got, want] of cases) if (want === '' ? got !== '' : !got.includes(want)) { ok = false; console.log(`worker-split self-test FAIL: ${name} — got "${got}"`); }
  console.log(`worker-split self-test: ${ok ? 'OK' : 'FAIL'} — ${cases.length} cases`);
  return ok;
}

module.exports = { parseJsonc, checkConfig, patchWorker, checkBundle, build, verify, selfTest, ENTRY_CAP_KIB };

if (require.main === module) {
  const a = process.argv;
  if (a.includes('--self-test')) process.exit(selfTest() ? 0 : 1);
  if (a.includes('--build')) process.exit(build());
  if (a.includes('--verify')) process.exit(verify(a.includes('--dir') ? a[a.indexOf('--dir') + 1] : null));
  console.log('FAIL  WORKER-SPLIT use --build, --verify or --self-test');
  process.exit(1);
}
