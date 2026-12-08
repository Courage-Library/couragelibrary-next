#!/usr/bin/env node
/**
 * LIVE-CERT-KEY-GUARD — offline gate (no network, no DB; 2026-12-08). FEATURE_LIVE_TESTS must not turn on without a real
 * LIVE_CERTIFICATE_SIGNING_KEY_V1, and the certificate service never signs with a fallback key or a fallback version.
 *   K-01 flag read (config/features.ts → config/live-cert-key.ts): flag on + key missing / blank → refused; + key equal to
 *        the retired repo constant → refused; + short key (31 chars) → refused; + good key (>= 32 chars) → on; flag off
 *        (unset / "false") + good key → off; getFeatureFlags agrees; other flags are unaffected by the key
 *   K-02 the refusal logs ONE console.error (once per process) naming the env var and the reason — never the key value
 *   K-03 signing (services/live-test-certificate.service.ts generateSignature): missing key → throws LIVE_CERT_KEY_MISSING;
 *        retired constant / short key → throws; unknown key version (v2, "", __proto__) → throws
 *        LIVE_CERT_KEY_UNKNOWN_VERSION (no fallback to v1); good key → the HMAC-SHA256 of sha256(payload) under that key
 *   K-04 static: no services/ file uses the retired constant (or any literal) as a key fallback; the service reads the key
 *        only through readLiveCertSigningKey; no app / lib / components / services / middleware / worker code reads
 *        FEATURE_LIVE_TESTS directly (every read goes through isFeatureEnabled); no client module imports the key module
 *   K-05 negative controls: mutated copies (flag key check removed; retired-constant check removed; length check removed;
 *        constant fallback re-added in the service; unknown-version fallback re-added) must each FAIL K-01 / K-03
 * Run: node scripts/test_live_cert_key_guard.cjs
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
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
function mut(src, from, to) {
  assert(src.includes(from), `mutation does not apply: ${from.slice(0, 80)}`);
  return src.split(from).join(to);
}

const KEY_ENV = 'LIVE_CERTIFICATE_SIGNING_KEY_V1';
const FLAG_ENV = 'FEATURE_LIVE_TESTS';
// the retired value, built at run time so this file does not carry it as one literal
const RETIRED = ['COURAGE', 'LIVE', 'CERT', 'SIGNING', 'KEY', 'V1'].join('_');
// the test-only constant the gates once used (refused), and another test-only key that only the prefix rule catches
const TEST_CONST = ['test', 'only', 'live', 'cert', 'signing', 'key', '0000000000'].join('-');
const TEST_OTHER = ['TEST', 'ONLY', 'another', 'signing', 'key', '1234567890abcdef'].join('_');
const GOOD = 'k'.repeat(16) + crypto.createHash('sha256').update('live-cert-key-guard-test').digest('hex').slice(0, 24); // 40 chars, test only
const SHORT = 'x'.repeat(31);

const SRC = {
  key: read('config/live-cert-key.ts'),
  features: read('config/features.ts'),
  service: read('services/live-test-certificate.service.ts'),
};

function compile(rel, src, requireMap) {
  const filename = path.join(ROOT, rel);
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true }, fileName: filename }).outputText;
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  const realRequire = m.require.bind(m);
  m.require = (id) => (Object.prototype.hasOwnProperty.call(requireMap, id) ? requireMap[id] : realRequire(id));
  m._compile(out, filename);
  return m.exports;
}
/** a fresh, isolated load of the three modules (sources may be mutated copies) */
function load(src = SRC) {
  const keyMod = compile('config/live-cert-key.ts', src.key, {});
  const features = compile('config/features.ts', src.features, { './live-cert-key': keyMod, '@/config/live-cert-key': keyMod });
  const stub = {};
  const service = compile('services/live-test-certificate.service.ts', src.service, {
    '@/config/live-cert-key': keyMod,
    '@/lib/supabase/server': { createAdminServerSupabaseClient: async () => { throw new Error('no DB in this gate'); } },
    '@/lib/supabase/quarantine': { quarantinedClient: (c) => c },
    '@/lib/profile/public-identity': { identityOf: () => null, resolvePublicIdentities: async () => new Map() },
    '@/types/live-test': stub,
  });
  return { keyMod, features, service };
}
function withEnv(env, fn) {
  const saved = {};
  for (const k of Object.keys(env)) {
    saved[k] = process.env[k];
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  try {
    return fn();
  } finally {
    for (const k of Object.keys(saved)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}
function captureConsole(fn) {
  const logs = [];
  const orig = { error: console.error, warn: console.warn, log: console.log };
  console.error = (...a) => logs.push(['error', a.join(' ')]);
  console.warn = (...a) => logs.push(['warn', a.join(' ')]);
  try {
    return { result: fn(), logs };
  } finally {
    console.error = orig.error;
    console.warn = orig.warn;
  }
}

// ---------- the behavioural checks (run on the real sources, and again on each mutated copy) ----------
function checkFlag(mods) {
  const { features } = mods;
  const cases = [
    [{ [FLAG_ENV]: 'true', [KEY_ENV]: undefined }, false, 'flag on + key missing'],
    [{ [FLAG_ENV]: 'true', [KEY_ENV]: '' }, false, 'flag on + key blank'],
    [{ [FLAG_ENV]: 'true', [KEY_ENV]: '   ' }, false, 'flag on + key whitespace'],
    [{ [FLAG_ENV]: 'true', [KEY_ENV]: RETIRED }, false, 'flag on + key = retired constant'],
    [{ [FLAG_ENV]: 'true', [KEY_ENV]: ` ${RETIRED} ` }, false, 'flag on + key = retired constant padded'],
    [{ [FLAG_ENV]: 'true', [KEY_ENV]: TEST_CONST }, false, 'flag on + key = the test-only constant'],
    [{ [FLAG_ENV]: 'true', [KEY_ENV]: TEST_OTHER }, false, 'flag on + key = another test-only key'],
    [{ [FLAG_ENV]: 'true', [KEY_ENV]: SHORT }, false, 'flag on + 31-char key'],
    [{ [FLAG_ENV]: 'true', [KEY_ENV]: GOOD }, true, 'flag on + good key'],
    [{ [FLAG_ENV]: undefined, [KEY_ENV]: GOOD }, false, 'flag unset + good key'],
    [{ [FLAG_ENV]: 'false', [KEY_ENV]: GOOD }, false, 'flag "false" + good key'],
    [{ [FLAG_ENV]: 'TRUE', [KEY_ENV]: GOOD }, false, 'flag "TRUE" + good key'],
  ];
  const bad = [];
  for (const [env, want, label] of cases) {
    let got;
    try {
      got = captureConsole(() => withEnv(env, () => [features.isFeatureEnabled('LIVE_TESTS'), features.getFeatureFlags().LIVE_TESTS])).result;
    } catch (e) {
      bad.push(`${label}: flag read threw ${String(e && e.message).slice(0, 80)}`);
      continue;
    }
    if (got[0] !== want || got[1] !== want) bad.push(`${label}: isFeatureEnabled ${got[0]}, getFeatureFlags ${got[1]} (want ${want})`);
  }
  // the key guard is LIVE_TESTS-only: another flag turns on without the key
  const other = withEnv({ FEATURE_ADAPTIVE: 'true', [KEY_ENV]: undefined }, () => features.isFeatureEnabled('ADAPTIVE'));
  if (other !== true) bad.push('FEATURE_ADAPTIVE=true without the key should stay on');
  return bad;
}
function sigOf(payload, key) {
  const h = crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
  return { canonicalHash: h, signature: crypto.createHmac('sha256', key).update(h, 'utf8').digest('hex') };
}
function checkSign(mods) {
  const S = mods.service.LiveTestCertificateService;
  const bad = [];
  const throwsCode = (env, version, code, label) => {
    let err = null;
    let out = null;
    withEnv(env, () => {
      try {
        out = version === null ? S.generateSignature('P') : S.generateSignature('P', version);
      } catch (e) {
        err = e;
      }
    });
    if (!err) bad.push(`${label}: signed (${out && out.signature ? out.signature.slice(0, 8) + '…' : 'no error'}) — expected ${code}`);
    else if (err.code !== code || !String(err.message).startsWith(code)) bad.push(`${label}: threw ${err.code || ''} "${String(err.message).slice(0, 80)}" — expected ${code}`);
    else if (env[KEY_ENV] && String(err.message).includes(env[KEY_ENV].trim())) bad.push(`${label}: the key value is in the error message`);
  };
  throwsCode({ [KEY_ENV]: undefined }, null, 'LIVE_CERT_KEY_MISSING', 'missing key, default version');
  throwsCode({ [KEY_ENV]: undefined }, 'v1', 'LIVE_CERT_KEY_MISSING', 'missing key, v1');
  throwsCode({ [KEY_ENV]: '' }, 'v1', 'LIVE_CERT_KEY_MISSING', 'blank key');
  throwsCode({ [KEY_ENV]: RETIRED }, 'v1', 'LIVE_CERT_KEY_RETIRED', 'retired constant');
  throwsCode({ [KEY_ENV]: SHORT }, 'v1', 'LIVE_CERT_KEY_TOO_SHORT', 'short key');
  for (const v of ['v2', '', 'V1', '__proto__', 'constructor', 'toString']) {
    throwsCode({ [KEY_ENV]: GOOD }, v, 'LIVE_CERT_KEY_UNKNOWN_VERSION', `unknown version ${JSON.stringify(v)} with a good v1 key`);
  }
  const ok = withEnv({ [KEY_ENV]: GOOD }, () => {
    try {
      return S.generateSignature('CL_CERT_V1|e|u|s|PARTICIPATION|1.00|NULL|0.00|1|t', 'v1');
    } catch (e) {
      return { error: e.message };
    }
  });
  const want = sigOf('CL_CERT_V1|e|u|s|PARTICIPATION|1.00|NULL|0.00|1|t', GOOD);
  if (!ok || ok.signature !== want.signature || ok.canonicalHash !== want.canonicalHash) bad.push(`good key: wrong or no signature ${JSON.stringify(ok).slice(0, 120)}`);
  return bad;
}

(async () => {
  console.log('LIVE-CERT-KEY-GUARD — the live-test flag and the certificate signer refuse a missing / weak / retired key\n');

  await test('K-01 flag read: missing / blank / retired / short key → LIVE_TESTS refused; good key → on; flag off → off', () => {
    const bad = checkFlag(load());
    assert(bad.length === 0, bad.join('\n        '));
    return '10 cases + ADAPTIVE unaffected';
  });

  await test('K-02 refusal logs ONE console.error per process, naming the env var + reason, never the value', () => {
    const { features } = load();
    const { logs } = captureConsole(() => {
      withEnv({ [FLAG_ENV]: 'true', [KEY_ENV]: SHORT }, () => {
        for (let i = 0; i < 5; i++) features.isFeatureEnabled('LIVE_TESTS');
        features.getFeatureFlags();
      });
      withEnv({ [FLAG_ENV]: 'true', [KEY_ENV]: RETIRED }, () => features.isFeatureEnabled('LIVE_TESTS'));
    });
    assert(logs.length === 1, `${logs.length} log lines (want 1)`);
    const [lvl, msg] = logs[0];
    assert(lvl === 'error' || lvl === 'warn', lvl);
    assert(msg.includes(KEY_ENV) && /TOO_SHORT/.test(msg) && /LIVE-CERT-KEY-GUARD/.test(msg), msg);
    assert(!msg.includes(SHORT) && !msg.includes(RETIRED), 'the key value is in the log line');
    // a fresh load with the retired constant names that reason and still not the value
    const f2 = load().features;
    const l2 = captureConsole(() => withEnv({ [FLAG_ENV]: 'true', [KEY_ENV]: RETIRED }, () => f2.isFeatureEnabled('LIVE_TESTS'))).logs;
    assert(l2.length === 1 && /RETIRED_CONSTANT/.test(l2[0][1]) && !l2[0][1].includes(RETIRED), JSON.stringify(l2).slice(0, 200));
    // flag off or a good key → no log at all
    const f3 = load().features;
    const l3 = captureConsole(() => {
      withEnv({ [FLAG_ENV]: undefined, [KEY_ENV]: undefined }, () => f3.isFeatureEnabled('LIVE_TESTS'));
      withEnv({ [FLAG_ENV]: 'true', [KEY_ENV]: GOOD }, () => f3.isFeatureEnabled('LIVE_TESTS'));
    }).logs;
    assert(l3.length === 0, `logged with the flag off / a good key: ${JSON.stringify(l3).slice(0, 160)}`);
    return `"${msg.slice(0, 110)}…"`;
  });

  await test('K-03 signing: missing / blank / retired / short key and unknown versions throw LIVE_CERT_KEY_*; good key signs', () => {
    const bad = checkSign(load());
    assert(bad.length === 0, bad.join('\n        '));
    return '11 refusals + 1 correct HMAC';
  });

  await test('K-04 static: no constant / literal key fallback in services; every FEATURE_LIVE_TESTS read goes through isFeatureEnabled', () => {
    const bad = [];
    const walk = (d, acc = []) => {
      if (!fs.existsSync(d)) return acc;
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) {
          if (!['node_modules', '.next', '.open-next'].includes(e.name)) walk(p, acc);
        } else if (/\.(ts|tsx|js|mjs|cjs)$/.test(e.name)) acc.push(p);
      }
      return acc;
    };
    const rel = (p) => path.relative(ROOT, p).replace(/\\/g, '/');
    for (const f of walk(path.join(ROOT, 'services'))) {
      const s = fs.readFileSync(f, 'utf8');
      if (s.includes(RETIRED)) bad.push(`${rel(f)}: carries the retired constant`);
      if (/LIVE_CERTIFICATE_SIGNING_KEY\w*\s*(\|\||\?\?)/.test(s)) bad.push(`${rel(f)}: a fallback after the signing-key env var`);
      if (/SIGNING_KEYS?\s*\[[^\]]*\]\s*(\|\||\?\?)/.test(s)) bad.push(`${rel(f)}: a fallback after a signing-key lookup`);
      if (/process\.env\.LIVE_CERTIFICATE_SIGNING_KEY/.test(s)) bad.push(`${rel(f)}: reads the key env directly (must use readLiveCertSigningKey)`);
    }
    const svc = SRC.service;
    assert(/readLiveCertSigningKey\(keyVersion\)/.test(svc), 'service does not read the key through readLiveCertSigningKey(keyVersion)');
    assert(/const secret = signingKeyOrThrow\(keyVersion\);/.test(svc), 'generateSignature does not use signingKeyOrThrow(keyVersion)');
    // the key module: retired list, min length 32, no default key
    const k = SRC.key;
    assert(/LIVE_CERT_KEY_MIN_LENGTH = 32;/.test(k), 'min length is not 32');
    assert(!/process\.env\[[^\]]+\]\s*(\|\||\?\?)/.test(k), 'the key module has an env fallback');
    // every FEATURE_LIVE_TESTS read goes through config/features.ts
    const dirs = ['app', 'lib', 'components', 'services', 'hooks', 'config'].map((d) => path.join(ROOT, d));
    const files = dirs.flatMap((d) => walk(d)).concat(['middleware.ts', 'worker.ts', 'instrumentation.ts'].map((f) => path.join(ROOT, f)).filter((f) => fs.existsSync(f)));
    for (const f of files) {
      const r = rel(f);
      if (r === 'config/features.ts') continue;
      const s = fs.readFileSync(f, 'utf8');
      if (/process\.env\s*(\.\s*FEATURE_LIVE_TESTS|\[\s*['"`]FEATURE_LIVE_TESTS)/.test(s)) bad.push(`${r}: reads FEATURE_LIVE_TESTS directly`);
      if (/NEXT_PUBLIC_FEATURE_LIVE_TESTS/.test(s)) bad.push(`${r}: a client-side LIVE_TESTS flag mirror`);
      if (/^\s*["']use client["']/.test(s) && /config\/live-cert-key/.test(s)) bad.push(`${r}: client module imports the key module`);
    }
    assert(/export function isFeatureEnabled\(key: FeatureKey\): boolean \{\n  const raw = process\.env\[FEATURE_ENV\[key\]\];/.test(SRC.features), 'isFeatureEnabled no longer the single flag reader');
    assert(/LIVE_TESTS: isFeatureEnabled\('LIVE_TESTS'\)/.test(SRC.features), 'getFeatureFlags does not go through isFeatureEnabled');
    assert(bad.length === 0, bad.join('\n        '));
    return `${files.length} files scanned`;
  });

  await test('K-05 negative controls: each mutated copy FAILS K-01 or K-03', () => {
    const MUTANTS = [
      ['flag key check removed', { features: mut(SRC.features, "if (on && key === 'LIVE_TESTS') {", 'if (false) {') }, 'flag'],
      ['retired-constant check removed', { key: mut(SRC.key, "if (RETIRED_KEYS.includes(raw.trim())) return { ok: false, reason: 'RETIRED_CONSTANT', envName };", '') }, 'both'],
      ['length check removed', { key: mut(SRC.key, "if (raw.trim().length < LIVE_CERT_KEY_MIN_LENGTH) return { ok: false, reason: 'TOO_SHORT', envName };", '') }, 'both'],
      ['missing-key check removed', { key: mut(SRC.key, "if (raw === undefined || raw.trim() === '') return { ok: false, reason: 'MISSING', envName };", '') }, 'both'],
      ['constant fallback re-added in the service', { service: mut(SRC.service, 'const secret = signingKeyOrThrow(keyVersion);', `const secret = process.env.${KEY_ENV} || "${RETIRED}";`) }, 'sign'],
      ['unknown-version fallback re-added in the service', { service: mut(SRC.service, 'const secret = signingKeyOrThrow(keyVersion);', 'const secret = signingKeyOrThrow(keyVersion === "v1" ? keyVersion : "v1");') }, 'sign'],
      ['unknown-version fallback re-added in the key module', { key: mut(SRC.key, "const envName = Object.prototype.hasOwnProperty.call(LIVE_CERT_KEY_ENV, version) ? LIVE_CERT_KEY_ENV[version] : null;", "const envName = LIVE_CERT_KEY_ENV[version] || LIVE_CERT_KEY_ENV.v1;") }, 'sign'],
      ['test-only key refusal removed', { key: mut(SRC.key, "  if (TEST_ONLY_KEY_RX.test(raw.trim())) return { ok: false, reason: 'RETIRED_CONSTANT', envName };\n", '') }, 'flag'],
      ['flag refusal turned into a warning only', { features: mut(SRC.features, '      return false;\n    }\n  }\n  return on;', '    }\n  }\n  return on;') }, 'flag'],
    ];
    const caught = [];
    const missed = [];
    for (const [label, over, which] of MUTANTS) {
      const mods = captureConsole(() => load({ ...SRC, ...over })).result;
      const bad = captureConsole(() => [...(which !== 'sign' ? checkFlag(mods) : []), ...(which !== 'flag' ? checkSign(mods) : [])]).result;
      (bad.length ? caught : missed).push(label);
    }
    assert(missed.length === 0, `mutants NOT caught: ${missed.join('; ')}`);
    return `${caught.length}/${MUTANTS.length} mutants caught`;
  });

  await test('K-06 no gate sets the signing key to a fixed value (each run generates a random key; test-only constants are refused)', () => {
    const dir = path.join(ROOT, 'scripts');
    const files = [];
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); } else if (/\.(c?js|mjs|ts)$/.test(e.name)) files.push(p); } };
    walk(dir);
    const bad = [];
    for (const f of files) {
      if (path.resolve(f) === path.resolve(__filename)) continue;
      const s = fs.readFileSync(f, 'utf8');
      if (/LIVE_CERTIFICATE_SIGNING_KEY_V1\s*=\s*['"`]/.test(s)) bad.push(path.relative(ROOT, f).replace(/\\/g, '/'));
    }
    assert(bad.length === 0, `fixed key literal in: ${bad.join(', ')}`);
    return `${files.length} script files scanned`;
  });

  console.log(`\nLIVE-CERT-KEY-GUARD: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('Suite crashed:', e && e.stack ? e.stack.slice(0, 600) : e);
  process.exit(1);
});
