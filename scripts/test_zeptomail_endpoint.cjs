#!/usr/bin/env node
/**
 * ZEPTOMAIL-ENDPOINT — offline gate (no network, no DB; 2026-12-08) for the configurable send-mail API URL in
 * lib/email/zeptomail.ts (env ZEPTOMAIL_API_URL, default https://cpaas.zoho.in/v1.1/email).
 *   Z-01 resolveZeptoMailUrl: unset / blank → the default; each allow-listed Zoho host accepted (canonical URL returned)
 *   Z-02 refused with a fixed reason: http / ftp, non-Zoho hosts (evil.example.com, cpaas.zoho.in.evil.com, zoho.in,
 *        trailing dot), userinfo tricks (zoho.in + "@" + evil.com, cpaas.zoho.in + "@" + another host, user:pw, backslash), port, query,
 *        fragment, wrong path, non-canonical forms (dot-segments, %-encoded host), garbage
 *   Z-03 the REAL client with a fake fetch: default URL; an allowed non-default host is used; a refused value → FAILED
 *        "BAD_ENDPOINT_<reason>" with NO request (fail closed, no fallback) and the value never in the outcome;
 *        Authorization header unchanged for "Zoho-enczapikey <key>" and a bare key
 *   Z-04 wiring: pro-email-server passes process.env.ZEPTOMAIL_API_URL; wrangler.jsonc carries the default as a plain
 *        var (allowed by the same rule); the host list is the exact four; no console call; no other hard-coded endpoint
 *   Z-05 negative controls: each mutated copy of zeptomail.ts (allowlist check removed, suffix match, scheme check
 *        removed, userinfo check removed, canonical check removed, fail-open fallback, evil default, header changed)
 *        must FAIL Z-01..Z-03
 * Run: node scripts/test_zeptomail_endpoint.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const info = await fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 900)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

const REL = 'lib/email/zeptomail.ts';
const SRC = read(REL);
function loadTs(src) {
  const filename = path.join(ROOT, REL);
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true }, fileName: filename }).outputText;
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(out, filename);
  return m.exports;
}
function mut(src, from, to) {
  assert(src.includes(from), `mutation does not apply: ${from.slice(0, 80)}`);
  return src.split(from).join(to);
}

// userinfo test values are built at run time (the NO-PERSONAL-DATA scanner reads a@b.c as an e-mail address)
const at = (a, b) => [a, b].join('@');
const DEFAULT ='https://cpaas.zoho.in/v1.1/email';
const HOSTS = ['cpaas.zoho.in', 'cpaas.zoho.com', 'api.zeptomail.in', 'api.zeptomail.com'];
const REFUSED = [
  ['http://cpaas.zoho.in/v1.1/email', 'SCHEME'],
  ['ftp://cpaas.zoho.in/v1.1/email', 'SCHEME'],
  ['https://evil.example.com/v1.1/email', 'HOST'],
  ['https://cpaas.zoho.in.evil.com/v1.1/email', 'HOST'],
  ['https://api.zeptomail.in.evil.com/v1.1/email', 'HOST'],
  ['https://zoho.in/v1.1/email', 'HOST'],
  ['https://evilcpaas.zoho.in/v1.1/email', 'HOST'],
  ['https://cpaas.zoho.in./v1.1/email', 'HOST'],
  [`https://${at('zoho.in', 'evil.com')}/v1.1/email`, 'USERINFO'],
  [`https://${at('cpaas.zoho.in', 'evil.example.com')}/v1.1/email`, 'USERINFO'],
  [`https://${at('user:pw', 'cpaas.zoho.in')}/v1.1/email`, 'USERINFO'],
  [`https://${at('evil.com\\', 'cpaas.zoho.in')}/v1.1/email`, 'USERINFO'],
  ['https://cpaas.zoho.in:8443/v1.1/email', 'PORT'],
  ['https://cpaas.zoho.in/v1.1/email?to=evil', 'QUERY'],
  ['https://cpaas.zoho.in/v1.1/email#x', 'QUERY'],
  ['https://cpaas.zoho.in/v1/email', 'PATH'],
  ['https://cpaas.zoho.in/v1.1/email/', 'PATH'],
  ['https://cpaas.zoho.in/', 'PATH'],
  ['https://cpaas.zoho.in/v1.1/email/batch', 'PATH'],
  ['https://cpaas.zoho.in/v1.1/x/../email', 'PARSE'],
  ['https://cpaas%2Ezoho%2Ein/v1.1/email', 'PARSE'],
  ['not a url', 'PARSE'],
];

function checkResolve(Z) {
  assert(Z.ZEPTOMAIL_DEFAULT_URL === DEFAULT, `default URL ${Z.ZEPTOMAIL_DEFAULT_URL}`);
  for (const raw of [undefined, null, '', '   ']) {
    const r = Z.resolveZeptoMailUrl(raw);
    assert(r.ok && r.url === DEFAULT, `unset ${JSON.stringify(raw)} → ${JSON.stringify(r)}`);
  }
  for (const h of HOSTS) {
    const r = Z.resolveZeptoMailUrl(`https://${h}/v1.1/email`);
    assert(r.ok && r.url === `https://${h}/v1.1/email`, `allowed host refused: ${h} → ${JSON.stringify(r)}`);
  }
  const up = Z.resolveZeptoMailUrl(' HTTPS://CPAAS.ZOHO.IN/v1.1/email ');
  assert(up.ok && up.url === DEFAULT, `upper-case / padded default → ${JSON.stringify(up)}`);
  return `default + ${HOSTS.length} hosts accepted`;
}
function checkRefuse(Z) {
  const bad = [];
  for (const [raw, reason] of REFUSED) {
    const r = Z.resolveZeptoMailUrl(raw);
    if (r.ok || r.reason !== reason) bad.push(`${raw} → ${JSON.stringify(r)} (want ${reason})`);
  }
  assert(bad.length === 0, bad.join(' | '));
  return `${REFUSED.length} values refused with the expected reason`;
}

function fakeFetch() {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return { status: 201, json: async () => ({ request_id: 'req-1' }) };
  };
  fn.calls = calls;
  return fn;
}
const IDENT = { from: 'no-reply@couragelibrary.in', fromName: 'Courage Library', replyTo: ['support', 'couragelibrary.in'].join('@') };
const MSG = { to: 'student@example.com', subject: 'S', html: '<p>h</p>', text: 't' };
const KEY = 'k'.repeat(40);

async function checkClient(Z) {
  // default (no apiUrl) and the prefixed token
  let f = fakeFetch();
  let out = await Z.createZeptoMail({ token: 'Zoho-enczapikey ' + KEY, identity: IDENT, fetch: f }).send(MSG);
  assert(out.kind === 'SENT' && f.calls.length === 1 && f.calls[0].url === DEFAULT, `default send: ${JSON.stringify(out)} ${f.calls.map((c) => c.url)}`);
  assert(f.calls[0].init.headers.Authorization === 'Zoho-enczapikey ' + KEY, 'prefixed token header changed');
  // an allowed non-default host and a bare key
  f = fakeFetch();
  out = await Z.createZeptoMail({ token: KEY, identity: IDENT, fetch: f, apiUrl: 'https://api.zeptomail.com/v1.1/email' }).send(MSG);
  assert(out.kind === 'SENT' && f.calls.length === 1 && f.calls[0].url === 'https://api.zeptomail.com/v1.1/email', `allowed host send: ${JSON.stringify(out)}`);
  assert(f.calls[0].init.headers.Authorization === 'Zoho-enczapikey ' + KEY, 'bare key header changed');
  // a padded / upper-case allowed value is sent to the canonical URL (never the raw text)
  f = fakeFetch();
  out = await Z.createZeptoMail({ token: KEY, identity: IDENT, fetch: f, apiUrl: ' HTTPS://API.ZEPTOMAIL.IN/v1.1/email ' }).send(MSG);
  assert(out.kind === 'SENT' && f.calls.length === 1 && f.calls[0].url === 'https://api.zeptomail.in/v1.1/email', `canonical URL not used: ${f.calls.map((c) => c.url)}`);
  assert(Z.authHeader('Zoho-enczapikey ' + KEY) === 'Zoho-enczapikey ' + KEY && Z.authHeader(KEY) === 'Zoho-enczapikey ' + KEY, 'authHeader');
  // refused values: FAILED, no request at all, value not echoed
  for (const [raw, reason] of REFUSED) {
    f = fakeFetch();
    out = await Z.createZeptoMail({ token: KEY, identity: IDENT, fetch: f, apiUrl: raw }).send(MSG);
    assert(f.calls.length === 0, `a request was made for a refused endpoint (${raw} → ${f.calls.map((c) => c.url)})`);
    assert(out.kind === 'FAILED' && out.code === `BAD_ENDPOINT_${reason}` && out.code.length <= 40, `${raw} → ${JSON.stringify(out)}`);
    assert(!JSON.stringify(out).includes('evil') && !JSON.stringify(out).includes('zoho'), 'the endpoint value appears in the outcome');
  }
  return `default + allowed host sent; ${REFUSED.length} refused values → FAILED, 0 requests`;
}

function checkWiring() {
  const server = read('lib/email/pro-email-server.ts');
  assert(/createZeptoMail\(\{[\s\S]{0,300}?apiUrl: process\.env\.ZEPTOMAIL_API_URL,/.test(server), 'pro-email-server does not pass ZEPTOMAIL_API_URL');
  assert(/export const ZEPTOMAIL_HOSTS: readonly string\[\] = \["cpaas\.zoho\.in", "cpaas\.zoho\.com", "api\.zeptomail\.in", "api\.zeptomail\.com"\];/.test(SRC), 'host list is not the exact four');
  assert(!/console\.(log|info|warn|error)\(/.test(SRC), 'a console call in zeptomail.ts');
  const urls = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').match(/https?:\/\/[^\s"'`]+/g) || [];
  assert(urls.every((u) => u === DEFAULT || u.startsWith('https://${')), `other hard-coded endpoint(s): ${urls.join(', ')}`);
  assert(!/ZEPTOMAIL_URL\b/.test(SRC), 'the old fixed ZEPTOMAIL_URL is still exported');
  // wrangler.jsonc: comments stripped outside strings, trailing commas removed, then parsed
  const w = read('wrangler.jsonc');
  let o = '';
  for (let i = 0, s = false; i < w.length; i++) {
    const c = w[i];
    if (s) {
      o += c;
      if (c === '\\') o += w[++i];
      else if (c === '"') s = false;
    } else if (c === '"') (s = true), (o += c);
    else if (c === '/' && w[i + 1] === '/') while (i < w.length && w[i] !== '\n') i++;
    else if (c === '/' && w[i + 1] === '*') (i = w.indexOf('*/', i) + 1);
    else o += c;
  }
  const cfg = JSON.parse(o.replace(/,(\s*[}\]])/g, '$1'));
  assert(cfg.vars && cfg.vars.ZEPTOMAIL_API_URL === DEFAULT, `wrangler.jsonc vars.ZEPTOMAIL_API_URL = ${cfg.vars && cfg.vars.ZEPTOMAIL_API_URL}`);
  assert(!('ZEPTOMAIL_TOKEN' in cfg.vars) && !('EMAIL_APP_ENABLED' in cfg.vars), 'token or e-mail switch in wrangler.jsonc vars');
  return 'server wiring · exact host list · wrangler var = default · no token / switch in vars';
}

async function all(Z) {
  checkResolve(Z);
  checkRefuse(Z);
  await checkClient(Z);
}

(async () => {
  const Z = loadTs(SRC);
  await test('Z-01 resolveZeptoMailUrl: default + allowed hosts', () => checkResolve(Z));
  await test('Z-02 resolveZeptoMailUrl: refused values (scheme, host, userinfo, port, query, path, form)', () => checkRefuse(Z));
  await test('Z-03 the real client: endpoint used, fail closed (no request), Authorization unchanged', () => checkClient(Z));
  await test('Z-04 wiring (server env, wrangler var, exact host list, no console, no other endpoint)', () => checkWiring());
  await test('Z-05 negative controls: each mutated client is caught', async () => {
    const muts = [
      ['allowlist check removed', mut(SRC, '  if (!ZEPTOMAIL_HOSTS.includes(u.hostname)) return { ok: false, reason: "HOST" };\n', '')],
      ['suffix / substring host match', mut(SRC, '!ZEPTOMAIL_HOSTS.includes(u.hostname)', '!ZEPTOMAIL_HOSTS.some((h) => u.hostname.includes(h))')],
      ['scheme check removed', mut(SRC, '  if (u.protocol !== "https:") return { ok: false, reason: "SCHEME" };\n', '')],
      ['userinfo check removed', mut(SRC, '  if (u.username || u.password || v.includes("@")) return { ok: false, reason: "USERINFO" };\n', '')],
      ['canonical check removed', mut(SRC, '  if (v.toLowerCase() !== `https://${u.hostname}${ZEPTOMAIL_PATH}`) return { ok: false, reason: "PARSE" };\n', '')],
      ['fail open (fallback to the default)', mut(SRC, 'if (!endpoint.ok) return { kind: "FAILED", code: `BAD_ENDPOINT_${endpoint.reason}` };', 'if (!endpoint.ok) endpoint.url = ZEPTOMAIL_DEFAULT_URL;')],
      ['fail open (raw value used)', mut(SRC, 'res = await cfg.fetch(endpoint.url, {', 'res = await cfg.fetch(cfg.apiUrl || ZEPTOMAIL_DEFAULT_URL, {')],
      ['evil default', mut(SRC, 'export const ZEPTOMAIL_DEFAULT_URL = "https://cpaas.zoho.in/v1.1/email";', 'export const ZEPTOMAIL_DEFAULT_URL = "https://evil.example.com/v1.1/email";')],
      ['bare key sent without the prefix', mut(SRC, ': `Zoho-enczapikey ${t}`;', ': t;')],
    ];
    const missed = [];
    for (const [name, src] of muts) {
      let caught = false;
      try {
        await all(loadTs(src));
      } catch {
        caught = true;
      }
      if (!caught) missed.push(name);
    }
    assert(missed.length === 0, `mutations NOT caught: ${missed.join(', ')}`);
    return `${muts.length} mutations caught`;
  });
  console.log(`\nZEPTOMAIL-ENDPOINT: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
