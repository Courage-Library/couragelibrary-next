/**
 * RELEASE-1 (owner, 2026-12-07): when a wrangler step of cloudflare-deploy.yml FAILS, print the last lines of its
 * captured output (the repository is public: wrangler output otherwise only goes to a file) — MASKED:
 *   1. every known secret value (log-scan secretValues + CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID + the public
 *      build values) → [secret]
 *   2. SAFE-NET mask() (scripts/db/safe-net.cjs; requiring it also masks this process's stdout / stderr): Supabase /
 *      AWS hosts, the project ref, JWTs, Supabase keys, postgres URLs, IPs, e-mails
 *   3. Cloudflare: any URL → [url]; any *.workers.dev / other host name → [host]; a 32-hex id (account id shape) → [id];
 *      anything token / key-like (≥ 24 chars of [A-Za-z0-9_-], incl. version uuids) → [token]
 *   4. a line the log-scan scanner still flags is dropped whole ([redacted line])
 * Only ever called from the failure branch of a step (DEPLOY-GATE-1 G-14). Always exits 0 (the step itself fails).
 * Usage: node scripts/ci/wrangler-tail.cjs <log-file> [lines=40]      node scripts/ci/wrangler-tail.cjs --self-test
 */
const fs = require('fs');
const path = require('path');
const { mask } = require(path.join(__dirname, '..', 'db', 'safe-net.cjs'));
const { secretValues, scanLine } = require(path.join(__dirname, 'log-scan.cjs'));

const MAX_LINES = 40;
const EXTRA_SECRET_ENV = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'NEXT_PUBLIC_GOOGLE_CLIENT_ID', 'NEXT_PUBLIC_TURNSTILE_SITE_KEY'];

function secretsOf(env) {
  const out = new Set(secretValues(env));
  for (const k of EXTRA_SECRET_ENV) if (env[k] && String(env[k]).length >= 6) out.add(String(env[k]));
  return [...out].sort((a, b) => b.length - a.length);
}

function maskLine(line, secrets) {
  let s = String(line).replace(/\u001b\[[0-9;]*m|[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
  for (const v of secrets) s = s.split(v).join('[secret]');
  s = mask(s);
  s = s.replace(/\bhttps?:\/\/\S+/gi, '[url]');
  s = s.replace(/\b(?:[a-z0-9-]+\.)+(?:workers\.dev|pages\.dev|cloudflare\.com|cloudflarestorage\.com|com|net|org|in|io|dev|app|cloud)\b/gi, '[host]');
  s = s.replace(/\b[0-9a-f]{32}\b/gi, '[id]');
  s = s.replace(/[A-Za-z0-9_-]{24,}/g, '[token]');
  if (scanLine(s, secrets).length) return '[redacted line]';
  return s;
}

/** the last `n` non-empty lines of `text`, masked */
function tail(text, env = process.env, n = MAX_LINES) {
  const secrets = secretsOf(env);
  const lines = String(text || '').split(/\r?\n/).filter((l) => l.trim());
  return lines.slice(-Math.min(n, MAX_LINES)).map((l) => maskLine(l, secrets));
}

function selfTest() {
  const env = { CLOUDFLARE_ACCOUNT_ID: '0123456789abcdef0123456789abcdef', CLOUDFLARE_API_TOKEN: 'FAKEtokenVALUE_abcdefghijklmnopqrstuvwxyz0123' };
  const log = [
    'Total Upload: 9000 KiB / gzip: 2000 KiB',
    `X [ERROR] A request to the Cloudflare API (/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/workers/scripts/courage-library/versions) failed.`,
    '  Authentication error [code: 10000]',
    `  token used: ${env.CLOUDFLARE_API_TOKEN}`,
    '  see https://fake-sub.workers.dev/x and fake-sub.workers.dev',
    '  other id 89abcdef0123456789abcdef01234567 and key ZZZZyyyyXXXXwwwwVVVVuuuu1234',
  ].join('\n');
  const out = tail(log, env).join('\n');
  const leaks = [env.CLOUDFLARE_ACCOUNT_ID, env.CLOUDFLARE_API_TOKEN, 'workers.dev', 'fake-sub', '89abcdef0123456789abcdef01234567', 'ZZZZyyyyXXXXwwwwVVVVuuuu1234'].filter((v) => out.includes(v));
  const kept = ['Authentication error [code: 10000]', 'A request to the Cloudflare API', 'failed.'].every((v) => out.includes(v));
  const capped = tail(Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n'), {}, 500).length === MAX_LINES;
  return { ok: leaks.length === 0 && kept && capped, leaks, kept, capped, out };
}

if (require.main === module) {
  if (process.argv[2] === '--self-test') {
    const r = selfTest();
    console.log(r.ok ? 'PASS  wrangler-tail self-test (planted token / account id / workers.dev host masked; error text kept; ≤ 40 lines)' : `FAIL  wrangler-tail self-test — leaks: ${r.leaks.length}, kept: ${r.kept}, capped: ${r.capped}`);
    process.exit(r.ok ? 0 : 1);
  }
  const file = process.argv[2];
  const n = Number(process.argv[3] || MAX_LINES);
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    console.log('wrangler output: (no log file)');
    process.exit(0);
  }
  console.log(`wrangler output (last ${Math.min(n, MAX_LINES)} lines, masked):`);
  for (const l of tail(text, process.env, n)) console.log(`  | ${l}`);
  process.exit(0);
}
module.exports = { tail, maskLine, secretsOf, selfTest, MAX_LINES };
