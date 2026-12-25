#!/usr/bin/env node
'use strict';
/**
 * WORKER-SECRET-CHECK (OTP-ATTEMPT-LIMIT, owner 25 Dec 2026): the production worker has every app secret the code needs
 * to fail OPEN-free — checked BY NAME ONLY, before a new version is uploaded (cloudflare-deploy.yml, blocks).
 *   REQUIRED: OTP_COUNTER_HMAC_KEY — the code-try counter's HMAC key (lib/auth/otp-attempts.ts). Without it the code
 *   screen refuses every check and resend (fail closed), so the deploy stops instead.
 * Reads `wrangler secret list --format json` (names and types only; Cloudflare never returns a value). The listing goes to
 * memory only; this prints PASS / FAIL with the REQUIRED names, never any other name.
 *   node scripts/ci/worker-secret-check.cjs                 the production worker (needs CLOUDFLARE_API_TOKEN / _ACCOUNT_ID)
 *   node scripts/ci/worker-secret-check.cjs --from-file f   a saved listing (tests)
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const REQUIRED = ['OTP_COUNTER_HMAC_KEY'];

function check(listingText) {
  let names;
  try {
    const list = JSON.parse(listingText);
    if (!Array.isArray(list)) throw new Error('not a list');
    names = new Set(list.filter((x) => x && typeof x.name === 'string').map((x) => x.name));
  } catch {
    return { ok: false, lines: ['FAIL  WORKER-SECRET-CHECK the secret listing is not readable JSON'] };
  }
  const missing = REQUIRED.filter((n) => !names.has(n));
  return missing.length
    ? { ok: false, lines: missing.map((n) => `FAIL  WORKER-SECRET-CHECK worker secret missing (by name): ${n}`) }
    : { ok: true, lines: [`PASS  WORKER-SECRET-CHECK worker secrets present (by name): ${REQUIRED.join(', ')}`] };
}

function listFromWrangler() {
  const r = spawnSync('npx', ['wrangler', 'secret', 'list', '--format', 'json'], {
    cwd: path.resolve(__dirname, '..', '..'),
    encoding: 'utf8',
    shell: process.platform === 'win32',
    timeout: 120000,
    maxBuffer: 4 * 1024 * 1024,
  });
  if (r.status !== 0) return { error: `FAIL  WORKER-SECRET-CHECK could not list the worker's secret names (wrangler exit ${r.status ?? 'timeout'})` };
  const out = String(r.stdout || '');
  const start = out.indexOf('[');
  return { text: start >= 0 ? out.slice(start) : out };
}

if (require.main === module) {
  const i = process.argv.indexOf('--from-file');
  let text;
  if (i > 0) text = fs.readFileSync(process.argv[i + 1], 'utf8');
  else {
    const got = listFromWrangler();
    if (got.error) {
      console.log(got.error);
      process.exit(1);
    }
    text = got.text;
  }
  const res = check(text);
  for (const l of res.lines) console.log(l);
  process.exit(res.ok ? 0 : 1);
}

module.exports = { REQUIRED, check };
