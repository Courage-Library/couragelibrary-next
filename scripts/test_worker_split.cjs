#!/usr/bin/env node
/**
 * WORKER-SPLIT gate (WORKER-STARTUP, owner 2026-12-17, option A) — the OpenNext page handler stays its own worker module,
 * so Cloudflare does not parse a 20 MB script at startup (code 10021). Offline: reads the config, the workflow and the
 * installed adapter; no build, no network. The built worker itself is checked by `worker-split.cjs --verify` in the deploy.
 *   W-1 worker-split.cjs self-test (config, patch, bundle; every broken variant caught)
 *   W-2 wrangler.jsonc pins the new module registry BY FLAG, the legacy one is off, only split/ is attached
 *   W-3 cloudflare-deploy.yml: build → split --build → split --verify → WORKER-SIZE → cache → upload; none of them
 *       conditional, softened (|| true) or continue-on-error
 *   W-4 the installed OpenNext adapter still has exactly one handler import, AFTER the awaited middleware (an adapter
 *       upgrade that changes this fails here, before any deploy)
 *   W-5 the deploy prints Cloudflare's own startup_time_ms: the number only, and never fails on a missing line
 *   W-6 negative controls for W-2 … W-5
 * Run: node scripts/test_worker_split.cjs
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { parseJsonc, checkConfig, patchWorker } = require('./ci/worker-split.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const assert = (c, m) => {
  if (!c) throw new Error(m);
};
let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    const info = fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ` — ${info}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String((e && e.message) || e).slice(0, 600)}`);
  }
}

const CF = read('.github/workflows/cloudflare-deploy.yml');
const WR = read('wrangler.jsonc');
const TEMPLATE = read('node_modules/@opennextjs/cloudflare/dist/cli/templates/worker.js');

const steps = (cf) => cf.slice(cf.indexOf('\n    steps:\n')).split(/\n(?= {6}- (?:name|uses):)/).map((s) => s.replace(/^ *#[^\n]*(\n|$)/gm, ''));
const runLine = (s) => ((s.match(/\n {8}run: ([^\n]*)/) || [])[1] || '').trim();

function checkWorkflow(cf) {
  const all = steps(cf);
  const at = (re) => {
    const hits = all.map((s, i) => [s, i]).filter(([s]) => re.test(s));
    return hits.length === 1 ? hits[0][1] : -1;
  };
  const ix = {
    'OpenNext build': at(/npx opennextjs-cloudflare build/),
    'split --build': at(/worker-split\.cjs --build/),
    'split --verify': at(/worker-split\.cjs --verify/),
    'WORKER-SIZE': at(/node scripts\/ci\/worker-size-budget\.cjs/),
    'fill the cache': at(/opennextjs-cloudflare populateCache remote/),
    upload: at(/wrangler versions upload/),
  };
  const names = Object.keys(ix);
  const missing = names.filter((n) => ix[n] < 0);
  assert(!missing.length, `missing or repeated: ${missing.join(', ')}`);
  names.slice(1).forEach((n, i) => assert(ix[n] > ix[names[i]], `${n} does not come after ${names[i]}`));
  for (const [n, want] of [['split --build', 'node scripts/ci/worker-split.cjs --build'], ['split --verify', 'node scripts/ci/worker-split.cjs --verify']]) {
    const s = all[ix[n]];
    assert(runLine(s) === want, `${n}: the step runs "${runLine(s)}" (want exactly "${want}")`);
    assert(!/\n {8}(if|continue-on-error):/.test(s), `${n} can be skipped / softened`);
  }
  return names.join(' → ');
}

/** the upload step's own startup lines, run with GitHub's bash flags over a planted upload log */
function startupLines(cf, log) {
  const up = steps(cf).find((s) => /wrangler versions upload/.test(s)) || '';
  const body = up.split('\n').map((l) => l.trim());
  const i = body.findIndex((l) => l.startsWith('ms=$(grep'));
  assert(i > 0 && body[i + 1] && body[i + 1].startsWith('if [ -n "$ms" ]'), 'the upload step does not print startup_time_ms');
  assert(i > body.findIndex((l) => l.startsWith('echo "id=$id"')), 'startup_time_ms is read before the version id is kept');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wsplit-'));
  try {
    fs.writeFileSync(path.join(tmp, 'upload.log'), log);
    return spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', `cd "$D"; RUNNER_TEMP=.\n${body[i]}\n${body[i + 1]}`], { env: { PATH: process.env.PATH, D: tmp.replace(/\\/g, '/') }, encoding: 'utf8', timeout: 20000 });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
function checkStartupPrint(cf) {
  const PLANT = 'acct-9f8e7d6c token_AbCdEf https://x.workers.dev';
  const ok = startupLines(cf, `Total Upload: 21176 KiB\nWorker Startup Time: 87 ms\n${PLANT}\nWorker Version ID: x\n`);
  assert(ok.status === 0 && ok.stdout.trim() === "STARTUP-CF  startup_time_ms 87 (Cloudflare's measurement, limit 1000 ms)", `printed "${ok.stdout.trim()}" (exit ${ok.status})`);
  const none = startupLines(cf, `${PLANT}\n`);
  assert(none.status === 0 && /^WARN {2}STARTUP-CF/.test(none.stdout) && none.stdout.trim().split('\n').length === 1, `no startup line: exit ${none.status}, "${none.stdout.trim()}"`);
  assert(!/acct-|token_|workers\.dev/.test(ok.stdout + none.stdout), 'other wrangler output is printed');
  return 'one number, nothing else; a missing line only warns';
}
const config = (wr) => {
  const e = checkConfig(parseJsonc(wr));
  assert(!e, e);
  return 'new_module_registry pinned by flag · legacy off · only split/ attached, no default rules';
};
const template = (src) => {
  const p = patchWorker(src);
  assert(!p.error, p.error);
  assert(!p.already, 'the adapter template is already patched');
  return 'one handler import, after the awaited middleware';
};

test('W-1 worker-split.cjs self-test', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/ci/worker-split.cjs'), '--self-test'], { encoding: 'utf8', timeout: 60000 });
  assert(r.status === 0, (r.stdout || '').slice(0, 500));
  return r.stdout.trim();
});
test('W-2 wrangler.jsonc: module registry pinned by flag, legacy off', () => config(WR));
test('W-3 cloudflare-deploy.yml: split and verified before the size check, the cache and the upload', () => checkWorkflow(CF));
test('W-4 the installed OpenNext adapter: one handler import, middleware first', () => template(TEMPLATE));
test("W-5 the deploy prints Cloudflare's own startup_time_ms", () => checkStartupPrint(CF));
test('W-6 negative controls', () => {
  const sub = (s, a, b) => {
    assert(s.includes(a), `control anchor not found: ${a.slice(0, 60)}`);
    return s.split(a).join(b);
  };
  const B = '        run: node scripts/ci/worker-split.cjs --build';
  const V = '        run: node scripts/ci/worker-split.cjs --verify';
  const swap = (cf) => sub(sub(sub(cf, B, '@@'), V, B), '@@', V);
  const late = (cf) => {
    const s = cf.split(/\n(?= {6}- (?:name|uses):)/);
    const i = s.findIndex((x) => x.includes('worker-split.cjs --verify'));
    const [x] = s.splice(i, 1);
    s.splice(s.findIndex((y) => /wrangler versions upload/.test(y)) + 1, 0, x);
    return s.join('\n');
  };
  const cases = {
    'registry flag removed (the date alone stays)': () => config(sub(WR, ', "new_module_registry"', '')),
    'legacy registry added': () => config(sub(WR, '"new_module_registry"]', '"new_module_registry", "legacy_module_registry"]')),
    'legacy registry instead': () => config(sub(WR, '"new_module_registry"]', '"legacy_module_registry"]')),
    'find_additional_modules off': () => config(sub(WR, '"find_additional_modules": true', '"find_additional_modules": false')),
    'default rules back (fallthrough)': () => config(sub(WR, '"fallthrough": false', '"fallthrough": true')),
    'split step removed': () => checkWorkflow(sub(CF, B, '        run: "true"')),
    'verify step removed': () => checkWorkflow(sub(CF, V, '        run: "true"')),
    'verify softened': () => checkWorkflow(sub(CF, V, `${V} || true`)),
    'verify continue-on-error': () => checkWorkflow(sub(CF, V, `        continue-on-error: true\n${V}`)),
    'split conditional': () => checkWorkflow(sub(CF, B, `        if: github.ref == 'x'\n${B}`)),
    'verify before the split': () => checkWorkflow(swap(CF)),
    'verify after the upload': () => checkWorkflow(late(CF)),
    'adapter: a second handler import': () => template(TEMPLATE + TEMPLATE),
    'adapter: the import changed': () => template(sub(TEMPLATE, './server-functions/default/handler.mjs', './x.mjs')),
    'adapter: the middleware call gone': () => template(sub(TEMPLATE, 'await middlewareHandler(request, env, ctx)', 'request')),
    'startup line removed': () => checkStartupPrint(sub(CF, 'ms=$(grep', 'xs=$(grep')),
    'startup: the whole log printed': () => checkStartupPrint(sub(CF, 'echo "STARTUP-CF  startup_time_ms $ms', 'cat upload.log; echo "STARTUP-CF  startup_time_ms $ms')),
    'startup: a missing line fails the deploy': () => checkStartupPrint(sub(CF, "grep -oE '[0-9]+' | head -1 || true)", "grep -oE '[0-9]+' | head -1)")),
  };
  const missed = Object.entries(cases).filter(([, fn]) => {
    try {
      fn();
      return true;
    } catch (e) {
      if (/control anchor/.test(e.message)) throw e;
      return false;
    }
  }).map(([n]) => n);
  assert(!missed.length, `not caught: ${missed.join(' | ')}`);
  return `${Object.keys(cases).length}/${Object.keys(cases).length} broken variants caught`;
});

console.log(`\nWORKER-SPLIT: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
