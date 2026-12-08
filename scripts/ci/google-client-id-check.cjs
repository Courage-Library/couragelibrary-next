#!/usr/bin/env node
/**
 * OPS-LEAN-1 C1 (owner, 2026-12-08): the deploy checks NEXT_PUBLIC_GOOGLE_CLIENT_ID's SHAPE with the very rule the worker
 * uses — lib/auth/google-flag.ts (googleClientId / isGoogleSignInEnabled), transpiled and called here, never a copy —
 * against the flag the worker will run with (AUTH_GOOGLE_ENABLED in wrangler.jsonc "vars").
 *   flag "true" + valid shape   → PASS
 *   flag "true" + invalid shape → FAIL, exit 1 (the deploy stops before build / upload: production is untouched)
 *   flag not "true"             → PASS (Google sign-in off; the shape is not required)
 * Prints PASS / FAIL lines only — NEVER the value, its length or any part of it.
 * Usage: node scripts/ci/google-client-id-check.cjs | --self-test
 * Gate: scripts/test_ops_lean1_ci.cjs (OPS-LEAN-1-CI).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');

/** The worker's own rule: lib/auth/google-flag.ts transpiled to CommonJS (typescript from node_modules). */
function loadFlagModule(root = ROOT) {
  const ts = require(path.join(root, 'node_modules', 'typescript'));
  const src = fs.readFileSync(path.join(root, 'lib/auth/google-flag.ts'), 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const m = { exports: {} };
  new Function('module', 'exports', 'require', js)(m, m.exports, require);
  if (typeof m.exports.googleClientId !== 'function' || typeof m.exports.isGoogleSignInEnabled !== 'function') throw new Error('google-flag.ts exports changed');
  return m.exports;
}

/** AUTH_GOOGLE_ENABLED from wrangler.jsonc "vars" (JSONC: comments stripped outside strings). */
function wranglerFlag(text) {
  let out = '';
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      out += c;
      if (c === '\\') { out += text[++i] || ''; continue; }
      if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; out += c; continue; }
    if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; out += '\n'; continue; }
    if (c === '/' && text[i + 1] === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++; i++; continue; }
    out += c;
  }
  const json = JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
  return json && json.vars ? json.vars.AUTH_GOOGLE_ENABLED : undefined;
}

/** Pure: the verdict line + exit code. Never includes the value. */
function verdict(flagModule, flag, clientId) {
  const env = { AUTH_GOOGLE_ENABLED: flag, NEXT_PUBLIC_GOOGLE_CLIENT_ID: clientId };
  if (flag !== 'true') return { code: 0, line: 'PASS  GOOGLE-CLIENT-ID Google sign-in is off (AUTH_GOOGLE_ENABLED is not "true") — the shape is not required' };
  if (flagModule.isGoogleSignInEnabled(env) && flagModule.googleClientId(env) !== null) return { code: 0, line: 'PASS  GOOGLE-CLIENT-ID NEXT_PUBLIC_GOOGLE_CLIENT_ID has the Google web client id shape (AUTH_GOOGLE_ENABLED=true; the button will render)' };
  return { code: 1, line: 'FAIL  GOOGLE-CLIENT-ID NEXT_PUBLIC_GOOGLE_CLIENT_ID does not have the Google web client id shape while AUTH_GOOGLE_ENABLED=true (value not printed) — fix the cf-deploy secret: exactly the web client id ending .apps.googleusercontent.com' };
}

function selfTest() {
  const m = loadFlagModule();
  const GOOD = 'ci-test-client.apps.googleusercontent.com';
  const cases = [
    ['true', GOOD, 0],
    ['true', `  ${GOOD}\n`, 0], // trimmed, as the worker does
    ['true', '', 1],
    ['true', undefined, 1],
    ['true', `"${GOOD}"`, 1], // quoted
    ['true', `https://${GOOD}`, 1], // URL prefix
    ['true', 'not-a-client-id-value', 1], // something else pasted instead (e.g. the client secret)
    ['true', 'ci test.apps.googleusercontent.com', 1], // embedded space
    ['true', '.apps.googleusercontent.com', 1], // suffix only
    ['true', `${'a'.repeat(200)}.apps.googleusercontent.com`, 1], // over 200 characters
    ['false', 'garbage', 0], // flag off: not required
    [undefined, '', 0],
  ];
  let ok = true;
  for (const [flag, id, want] of cases) {
    const v = verdict(m, flag, id);
    const leaks = id && id.trim().length > 3 && id.trim() !== '.apps.googleusercontent.com' && v.line.includes(id.trim()); // the bare suffix is the rule's public text
    if (v.code !== want || leaks) { ok = false; console.log(`google-client-id self-test FAIL: flag ${flag} case ${cases.indexOf(cases.find((c) => c[1] === id))} → ${v.code}${leaks ? ' (value leaked)' : ''}`); }
  }
  const flagCases = [
    ['{ // c\n "vars": { "AUTH_GOOGLE_ENABLED": "true", }, }', 'true'],
    ['{ "vars": { /* "AUTH_GOOGLE_ENABLED": "true" */ "X": "y" } }', undefined],
    ['{ "vars": { "URL": "https://a//b", "AUTH_GOOGLE_ENABLED": "false" } }', 'false'],
  ];
  for (const [t, want] of flagCases) {
    const got = wranglerFlag(t);
    if (got !== want) { ok = false; console.log(`google-client-id self-test FAIL (wrangler flag): want ${want} got ${got}`); }
  }
  console.log(`google-client-id self-test: ${ok ? 'OK' : 'FAIL'} — ${cases.length + flagCases.length} cases`);
  return ok;
}

module.exports = { loadFlagModule, wranglerFlag, verdict, selfTest };

if (require.main === module) {
  if (process.argv.includes('--self-test')) process.exit(selfTest() ? 0 : 1);
  try {
    const flag = wranglerFlag(fs.readFileSync(path.join(ROOT, 'wrangler.jsonc'), 'utf8'));
    const v = verdict(loadFlagModule(), flag, process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID);
    console.log(v.line);
    process.exit(v.code);
  } catch (e) {
    console.log(`FAIL  GOOGLE-CLIENT-ID the check could not run (${String(e && e.message).replace(/[^\x20-\x7e]/g, '').slice(0, 60)})`);
    process.exit(1);
  }
}
