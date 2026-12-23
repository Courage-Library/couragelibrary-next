#!/usr/bin/env node
/**
 * AUTH-HARDEN-1 (owner, 2026-12-21) — CAPTCHA-NEGATIVE-LIVE: Supabase Auth refuses an email + password sign-in that
 * carries NO captcha token, and one that carries a FAKE token. Harmless by construction:
 *   - only POST /auth/v1/token?grant_type=password, with the PUBLIC (anon / publishable) key — never sign-up, never
 *     password reset, never the service role: even if CAPTCHA were off, nothing is created, changed or e-mailed
 *     (the worst case is "invalid credentials")
 *   - the address is on the reserved .test domain (RFC 6761), so it can never be a real account
 *   - Supabase checks the captcha BEFORE it looks at the credentials, so no account is ever read
 *   - prints the HTTP status + Supabase's error code only (SAFE-NET masks the rest)
 * The FAKE-token case also makes Supabase call Cloudflare siteverify with the stored secret: after a run, the Turnstile
 * widget's analytics should show one more "invalid token" — proof that Supabase is wired to THIS widget.
 *   CN-1 no captcha token   → 400 captcha_failed
 *   CN-2 fake captcha token → 400 captcha_failed
 * Run:  node scripts/live/test_captcha_negative.cjs            (live; CI env or .env.local)
 *       node scripts/live/test_captcha_negative.cjs --self-test (offline: the classifier on canned answers)
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks hosts / keys / e-mails in all output (scripts/db/safe-net.cjs)
const crypto = require('crypto');

const PROBE_EMAIL = 'captcha-probe@courage-library.test';
const FAKE_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';

/** PASS only on Supabase's captcha refusal; everything else is a named failure (fail closed). */
function classify(status, body) {
  const code = String((body && (body.error_code || body.code || body.error)) || '');
  const msg = String((body && (body.msg || body.message || body.error_description)) || '');
  if (status === 400 && (code === 'captcha_failed' || /captcha/i.test(msg))) return { ok: true, code: 'captcha_failed' };
  if (status === 429) return { ok: false, code: 'RATE_LIMITED' };
  if (status >= 200 && status < 300) return { ok: false, code: 'SIGNED_IN_WITHOUT_CAPTCHA' };
  if (status === 400 && /invalid_credentials|invalid_grant/.test(code + ' ' + msg)) return { ok: false, code: 'CAPTCHA_NOT_ENFORCED' };
  return { ok: false, code: `UNEXPECTED_${status}_${code.replace(/[^a-z_]/gi, '').slice(0, 40) || 'nocode'}` };
}

let passed = 0;
let failed = 0;
const result = (ok, name, info) => {
  if (ok) passed++; else failed++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${info ? ' — ' + info : ''}`);
};

function selfTest() {
  console.log('CAPTCHA-NEGATIVE self-test (offline, canned answers)');
  const cases = [
    ['captcha refusal (error_code)', 400, { error_code: 'captcha_failed', msg: 'captcha protection: request disallowed' }, true],
    ['captcha refusal (message only)', 400, { msg: 'captcha protection: request disallowed (no captcha response)' }, true],
    ['negative: CAPTCHA off → invalid credentials', 400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, false],
    ['negative: signed in', 200, { access_token: 'x' }, false],
    ['negative: rate limited', 429, { error_code: 'over_request_rate_limit' }, false],
    ['negative: server error', 500, {}, false],
    ['negative: captcha word on a 500 is not a pass', 500, { msg: 'captcha service down' }, false],
  ];
  for (const [name, status, body, want] of cases) {
    const r = classify(status, body);
    result(r.ok === want, name, r.code);
  }
  return finish('CAPTCHA-NEGATIVE-SELFTEST');
}

function env(k) {
  if (process.env[k]) return process.env[k];
  try {
    return require('../db/_db-env.cjs').readEnv()(k);
  } catch {
    return undefined;
  }
}

async function attempt(url, key, token) {
  const body = { email: PROBE_EMAIL, password: crypto.randomBytes(18).toString('base64url') + 'a1' };
  if (token !== undefined) body.gotrue_meta_security = { captcha_token: token };
  for (let i = 1; i <= 3; i++) {
    try {
      const r = await fetch(`${url.replace(/\/$/, '')}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      });
      const json = await r.json().catch(() => ({}));
      return { status: r.status, json };
    } catch (e) {
      if (i === 3) return { status: 0, json: { error_code: `NETWORK_${(e && e.name) || 'error'}` } };
    }
  }
}

function finish(id) {
  console.log(`${id}: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

async function live() {
  console.log('CAPTCHA-NEGATIVE-LIVE (public key, reserved .test address, sign-in only — no account is read or changed)');
  const url = env('NEXT_PUBLIC_SUPABASE_URL');
  const key = env('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY') || env('NEXT_PUBLIC_SUPABASE_ANON_KEY');
  if (!url || !key) {
    result(false, 'environment', 'ENV_MISSING');
    return finish('CAPTCHA-NEGATIVE-LIVE');
  }
  const a = await attempt(url, key, undefined);
  const ra = classify(a.status, a.json);
  result(ra.ok, 'CN-1 no captcha token → refused', `HTTP ${a.status} ${ra.code}`);
  const b = await attempt(url, key, FAKE_TOKEN);
  const rb = classify(b.status, b.json);
  result(rb.ok, 'CN-2 fake captcha token → refused', `HTTP ${b.status} ${rb.code}`);
  finish('CAPTCHA-NEGATIVE-LIVE');
}

module.exports = { classify, PROBE_EMAIL };

if (require.main === module) {
  if (process.argv.includes('--self-test')) selfTest();
  else live().catch((e) => {
    console.log(`  FAIL  run — ${(e && e.name) || 'error'}`);
    process.exit(1);
  });
}
