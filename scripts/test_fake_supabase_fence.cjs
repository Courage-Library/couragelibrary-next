#!/usr/bin/env node
/**
 * FAKE-SUPABASE-FENCE gate — DESIGN-V2-1 P1 (owner 19 Dec 2026): the local fake Supabase (scripts/fixtures/fake-supabase/)
 * is a TEST TOOL for fixture / screenshot runs only. Offline, deterministic; never starts a server.
 *   F-1 nothing outside scripts/ references it: app/, components/, lib/, services/, config/, types/, middleware, the build
 *       and deploy config (next / open-next / wrangler / package.json) carry no path, name or marker of it
 *   F-2 it binds 127.0.0.1 only (no 0.0.0.0, no ::, no listen without the loopback host)
 *   F-3 throwaway key only: the signing secret is crypto.randomBytes in memory; no env / .env read, no file write, no JWT
 *       literal, no real Supabase host anywhere in the tool or its fixture data
 *   F-4 it refuses to start outside a fixture run (start() without { fixtureRun: true } throws before binding)
 *   F-5 fixture data is fake: every e-mail address is @example.test, no real host
 *   F-6 negative controls: an app file importing the tool, a server binding 0.0.0.0 and a real-looking key are each caught
 *   F-7 the tool's own token + filter logic (signed token verifies, a forged / expired one does not; eq / in / is / order /
 *       limit behave like PostgREST)
 *   --build (server-checks, after the production build): the build output (.next, .open-next) contains no trace of it
 * Run: node scripts/test_fake_supabase_fence.cjs [--build]
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TOOL = 'scripts/fixtures/fake-supabase';
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');
let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    const info = fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 2000)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
function walk(dir, rx, skip = () => false) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' || e.name.startsWith('.') || skip(p) ? [] : walk(p, rx, skip);
    return rx.test(e.name) ? [p] : [];
  });
}

// what counts as a reference to the tool
const REF = /fake-supabase|cl-fake-supabase-fixture-only|scripts\/fixtures\/|fixtures[\\/]fake/i;
const referencesTool = (s) => REF.test(s);
// what counts as a non-loopback bind / a real key or host
const badBind = (s) => /0\.0\.0\.0|['"`]::['"`]|\.listen\(\s*[\w.]+\s*\)|\.listen\(\s*[\w.]+\s*,(?!\s*LOOPBACK\b)\s*[^,)]+[,)]/.test(s) || !/const LOOPBACK = '127\.0\.0\.1';/.test(s);
const realSecret = (s) => /eyJ[\w-]{10,}\.[\w-]{10,}/.test(s) || /[\w-]+\.supabase\.(?:co|in|net)/i.test(s) || /process\.env|dotenv|\.env\b|writeFileSync|writeFile\(|createWriteStream/.test(s);

const toolFiles = walk(path.join(ROOT, TOOL), /\.(c?js|json)$/);
const serverSrc = fs.readFileSync(path.join(ROOT, TOOL, 'server.cjs'), 'utf8');

console.log('FAKE-SUPABASE-FENCE (the local fake Supabase is a test tool only)');

if (process.argv.includes('--build')) {
  test('B-1 the production build contains no trace of the fixture server', () => {
    const dirs = ['.next', '.open-next'].map((d) => path.join(ROOT, d)).filter((d) => fs.existsSync(d));
    assert(dirs.length > 0, 'no build output (.next / .open-next) — run the production build first');
    const files = dirs.flatMap((d) => walk(d, /\.(js|mjs|cjs|json|html|rsc|txt|map)$/, (p) => /[\\/]cache$/.test(p)));
    const hits = [];
    for (const f of files) {
      const st = fs.statSync(f);
      if (st.size > 40 * 1024 * 1024) continue;
      const s = fs.readFileSync(f, 'utf8');
      if (referencesTool(s) || /127\.0\.0\.1:54\d{3}/.test(s)) hits.push(rel(f));
    }
    assert(hits.length === 0, `found in: ${hits.slice(0, 10).join(', ')}`);
    return `${files.length} build files clean`;
  });
  console.log(`\nFAKE-SUPABASE-FENCE --build: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
}

test('F-1 nothing outside scripts/ references the tool (app, components, lib, services, config, types, middleware, build / deploy config)', () => {
  const dirs = ['app', 'components', 'lib', 'services', 'config', 'types', 'hooks', 'content', 'public'];
  const files = [
    ...dirs.flatMap((d) => walk(path.join(ROOT, d), /\.(tsx?|jsx?|mjs|cjs|css|json|mdx?)$/)),
    ...['middleware.ts', 'next.config.ts', 'next.config.mjs', 'next.config.js', 'open-next.config.ts', 'wrangler.jsonc', 'wrangler.toml', 'package.json', 'tsconfig.json', 'postcss.config.mjs']
      .map((f) => path.join(ROOT, f))
      .filter((f) => fs.existsSync(f)),
  ];
  assert(files.length >= 400, `files scanned ${files.length} (min 400)`);
  const hits = files.filter((f) => referencesTool(fs.readFileSync(f, 'utf8'))).map(rel);
  assert(hits.length === 0, `referenced from: ${hits.join(', ')}`);
  return `${files.length} files clean`;
});

test('F-2 the server binds 127.0.0.1 only', () => {
  assert(!badBind(serverSrc), 'server.cjs binds something other than the LOOPBACK constant 127.0.0.1');
  assert(/server\.listen\(port, LOOPBACK, resolve\)/.test(serverSrc), 'the one listen() call is not (port, LOOPBACK)');
  return 'listen(port, 127.0.0.1)';
});

test('F-3 throwaway key only: in-memory random secret; no env read, file write, JWT literal or real host', () => {
  assert(/const secret = crypto\.randomBytes\(32\);/.test(serverSrc), 'the signing secret is not crypto.randomBytes(32)');
  const bad = toolFiles.filter((f) => realSecret(fs.readFileSync(f, 'utf8'))).map(rel);
  assert(bad.length === 0, `env / file write / key / real host in: ${bad.join(', ')}`);
  return `${toolFiles.length} tool files`;
});

test('F-5 fixture data is fake: e-mail addresses @example.test only, no real host', () => {
  const dataFiles = toolFiles.filter((f) => /[\\/]data[\\/]/.test(f));
  assert(dataFiles.length >= 1, 'no fixture data files');
  const bad = [];
  for (const f of dataFiles) {
    const s = fs.readFileSync(f, 'utf8');
    for (const m of s.matchAll(/[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/g)) if (m[1].toLowerCase() !== 'example.test') bad.push(`${rel(f)}: ${m[0]}`);
    if (/https?:\/\/(?!127\.0\.0\.1|localhost|example\.test)[\w-]+\.[\w.-]+/.test(s)) bad.push(`${rel(f)}: a real URL`);
  }
  assert(bad.length === 0, bad.join('; '));
  return `${dataFiles.length} data files`;
});

test('F-6 negative controls: an app import, a 0.0.0.0 bind and a real-looking key are each caught', () => {
  assert(referencesTool('import { start } from "../../scripts/fixtures/fake-supabase/server.cjs";'), 'an app import was not caught');
  assert(referencesTool('headers: { "x-fixture-server": "cl-fake-supabase-fixture-only" }'), 'the marker was not caught');
  assert(badBind(serverSrc.replace("server.listen(port, LOOPBACK, resolve)", "server.listen(port, '0.0.0.0', resolve)")), 'a 0.0.0.0 bind was not caught');
  assert(badBind(serverSrc.replace("server.listen(port, LOOPBACK, resolve)", 'server.listen(port)')), 'a listen() without a host was not caught');
  assert(realSecret("const k = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.abc';"), 'a JWT literal was not caught');
  assert(realSecret('const u = "https://abcdefgh.supabase.co";'), 'a real Supabase host was not caught');
  assert(realSecret('const k = process.env.SUPABASE_SERVICE_ROLE_KEY;'), 'an env read was not caught');
  return '7 / 7 caught';
});

test('F-7 token + filter logic: a signed token verifies, a forged / expired one does not; filters behave like PostgREST', () => {
  const { _test } = require(path.join(ROOT, TOOL, 'server.cjs'));
  const a = require('crypto').randomBytes(32);
  const b = require('crypto').randomBytes(32);
  const now = Math.floor(Date.now() / 1000);
  const t = _test.signJwt({ sub: 'u', exp: now + 60 }, a);
  assert(_test.verifyJwt(t, a) && _test.verifyJwt(t, a).sub === 'u', 'a signed token does not verify');
  assert(!_test.verifyJwt(t, b), 'a token verifies with another key');
  assert(!_test.verifyJwt(_test.signJwt({ sub: 'u', exp: now - 5 }, a), a), 'an expired token verifies');
  const rows = [{ id: 1, k: 'a', d: null }, { id: 2, k: 'b', d: 'x' }, { id: 3, k: 'a', d: 'y' }];
  const q = (s, range) => _test.queryRows(rows, new URLSearchParams(s), range).rows.map((r) => r.id).join(',');
  assert(q('k=eq.a') === '1,3', `eq ${q('k=eq.a')}`);
  assert(q('id=in.(2,3)') === '2,3', 'in');
  assert(q('d=is.null') === '1' && q('d=not.is.null') === '2,3', 'is / not.is');
  assert(q('order=id.desc&limit=2') === '3,2', `order + limit ${q('order=id.desc&limit=2')}`);
  assert(q('select=*', '1-1') === '2', 'range header');
  return 'token 3 / 3 · filters 5 / 5';
});

(async () => {
  // F-4 is async (start() returns a promise)
  try {
    const { start } = require(path.join(ROOT, TOOL, 'server.cjs'));
    let threw = false;
    try {
      await start({ data: { user: { id: 'x' } }, port: 1 });
    } catch (e) {
      threw = /refused/.test(String(e && e.message));
    }
    assert(threw, 'start() without { fixtureRun: true } did not refuse');
    assert(/if \(!opts \|\| opts\.fixtureRun !== true\) throw/.test(serverSrc), 'the guard is not the first statement of start()');
    passed++;
    console.log('  PASS  F-4 it refuses to start outside a fixture run — start() without { fixtureRun: true } throws before binding');
  } catch (e) {
    failed++;
    console.log(`  FAIL  F-4 it refuses to start outside a fixture run\n        ${String(e && e.message ? e.message : e)}`);
  }
  console.log(`\nFAKE-SUPABASE-FENCE: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
