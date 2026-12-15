/**
 * SMOKE-GOOGLE-CONFIG-1 (owner, 2026-12-15): root-cause fix of the GOOGLE-CONFIG deploy-smoke flake + the image check
 * blocking again. Offline (no network, no DB, no build).
 *
 * Cause (Step 0): the check ran a regex over the raw /auth/login HTML. Next.js inlines the RSC payload as many
 * `self.__next_f.push([1,"…"])` scripts, React cuts them at 2048-byte buffer edges mid-row, and the browser joins them
 * before parsing — so a cut inside `"google":{` failed the smoke (objects 0 · null 0) while students had the config.
 * Deploys 49297772505 (staged) and 49496216534 (post-promotion) rolled back on exactly that pattern of evidence.
 *
 *   S-1 the parser counts in the JOINED stream: the config split at EVERY byte is found; a binary (base64) chunk joins;
 *       the self-test's null / mixed / outside-Flight / no-Flight / undecodable / empty cases fail (fail closed)
 *   S-2 strictness unchanged: present = 200 page, ≥ 1 non-null config, 0 null, no bad segment — mutations that loosen
 *       any part (≥ 0 objects, nulls ignored, bad segments ignored, raw instead of joined) are caught
 *   S-3 the smoke: one GET /auth/login, no retry loop, the same pass rule, counts only (no clientId / nonceHash read),
 *       ONE DIAG line on a failure and only on a failure
 *   S-4 the DIAG line never carries a value: planted client id / nonce hash / header texts never appear in it; it matches
 *       run-quiet's R6-DIAG-1 format and passes the log scan, so the CI log echoes it for a failing gate
 *   S-5 the image check blocks: no workflow passes --image-health-advisory, no warning-only image-health step or script,
 *       the smoke refuses the flag (FAIL + exit 1, run offline) and runs LOGO-P0 unconditionally
 * Every check has negative controls; a control that is NOT caught fails the gate.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const SRC = {
  parser: read('scripts/smoke/_google-config.cjs'),
  smoke: read('scripts/smoke/anonymous-smoke.cjs'),
  cf: read('.github/workflows/cloudflare-deploy.yml'),
  flows: Object.fromEntries(fs.readdirSync(path.join(ROOT, '.github/workflows')).filter((f) => /\.ya?ml$/.test(f)).map((f) => [f, read(`.github/workflows/${f}`)])),
};
const { DIAG_RX, diagLines } = require(path.join(ROOT, 'scripts/ci/run-quiet.cjs'));
const { scanLine } = require(path.join(ROOT, 'scripts/ci/log-scan.cjs'));

let passed = 0;
let failed = 0;
let controls = 0;
const assert = (c, m) => { if (!c) throw new Error(m); };
function check(id, name, fn) {
  try {
    const info = fn();
    passed++;
    console.log(`  PASS  ${id} ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${id} ${name}\n        ${String(e.message).split('\n')[0]}`);
  }
}
const mut = (s, a, b) => {
  if (!s.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 80)}`);
  return s.split(a).join(b);
};
/** a negative control: fn must throw (or return a non-empty problem list) */
function control(label, fn) {
  let caught = false;
  const log = console.log;
  console.log = () => {}; // a broken variant's own self-test lines are expected noise
  try {
    const r = fn();
    caught = Array.isArray(r) ? r.length > 0 : r === false;
  } catch {
    caught = true;
  } finally {
    console.log = log;
  }
  if (!caught) throw new Error(`negative control NOT caught: ${label}`);
  controls++;
}
/** load a (possibly mutated) parser source as a module — it has no requires */
function loadParser(src) {
  const f = path.join(os.tmpdir(), `google-config-${process.pid}-${Math.random().toString(36).slice(2)}.cjs`);
  fs.writeFileSync(f, src);
  try {
    return require(f);
  } finally {
    delete require.cache[f];
    fs.rmSync(f, { force: true });
  }
}
const P = loadParser(SRC.parser);
const HEADERS = (o) => ({ get: (n) => (o[n.toLowerCase()] ?? null) });

console.log('SMOKE-GOOGLE-CONFIG-1 (offline)');

// ---------------------------------------------------------------- S-1
function parserProblems(p) {
  const out = [];
  const st = p.selfTest();
  if (!st.ok || st.n < 200) out.push(`self-test ${st.ok ? 'ok' : 'FAILED'} with ${st.n} cases (≥ 200 expected: every split point)`);
  const row = p.SYNTHETIC_ROW;
  const b = p.BOOTSTRAP;
  let splitMiss = 0;
  for (let cut = 1; cut < row.length; cut++) if (!p.googleConfigPresent(b + p.pushScript(1, row.slice(0, cut)) + p.pushScript(1, row.slice(cut))).present) splitMiss++;
  if (splitMiss) out.push(`config missed at ${splitMiss} split point(s)`);
  // three-way split right through the prop
  const i = row.indexOf('"google"');
  const three = b + p.pushScript(1, row.slice(0, i + 3)) + p.pushScript(1, row.slice(i + 3, i + 9)) + p.pushScript(1, row.slice(i + 9));
  const g3 = p.googleConfigPresent(three);
  if (!g3.present || g3.objects !== 1 || g3.rawObjects !== 0) out.push(`three-way split: present ${g3.present} joined ${g3.objects} raw ${g3.rawObjects} (want true / 1 / 0)`);
  return out;
}
check('S-1', 'the Google config is counted in the JOINED RSC stream (every split point found; fail closed)', () => {
  const p = parserProblems(P);
  assert(p.length === 0, p.join('; '));
  // the flake's exact shape, reproduced: the OLD rule (raw HTML) misses a split config the new one finds
  const row = P.SYNTHETIC_ROW;
  let oldMiss = 0;
  for (let cut = 1; cut < row.length; cut++) {
    const g = P.googleConfigPresent(P.BOOTSTRAP + P.pushScript(1, row.slice(0, cut)) + P.pushScript(1, row.slice(cut)));
    if (!(g.rawObjects >= 1 && g.rawNulls === 0)) oldMiss++;
  }
  assert(oldMiss > 0, 'the raw-HTML rule no longer misses any split — the repro is gone (the test data changed?)');
  control('a parser that only reads the raw HTML', () => parserProblems(loadParser(mut(SRC.parser, '  const joined = countGoogle(j.text);', '  const joined = countGoogle(html);'))));
  control('a parser that keeps only the first chunk', () => parserProblems(loadParser(mut(SRC.parser, "    if (seg[0] === 1 && typeof seg[1] === 'string') { parts.push(", "    if (seg[0] === 1 && typeof seg[1] === 'string' && !parts.length) { parts.push("))));
  control('binary (type 3) chunks dropped', () => parserProblems(loadParser(mut(SRC.parser, "    else if (seg[0] === 3 && typeof seg[1] === 'string') { parts.push(Buffer.from(seg[1], 'base64')); segments++; }\n", ''))));
  return `${P.selfTest().n} parser cases; the raw-HTML rule misses ${oldMiss}/${row.length - 1} split points, the joined rule 0; 3 negative controls caught`;
});

// ---------------------------------------------------------------- S-2
function strictProblems(p) {
  const out = [];
  const b = p.BOOTSTRAP;
  const row = p.SYNTHETIC_ROW;
  const cases = [
    ['no config at all', b + p.pushScript(1, '7:{"captcha":null}\n'), false],
    ['a null config', b + p.pushScript(1, '7:{"google":null}\n'), false],
    ['object + null', b + p.pushScript(1, row) + p.pushScript(1, '9:{"google":null}\n'), false],
    ['a bad segment next to the config', b + p.pushScript(1, row) + '<script>self.__next_f.push([1,"x)</script>' + p.pushScript(1, '9:{}\n'), false],
    ['an object only outside the Flight data', b + p.pushScript(1, '7:{}\n') + '<i>"google":{"a":1}</i>', false],
    ['one config', b + p.pushScript(1, row), true],
  ];
  for (const [label, html, want] of cases) if (p.googleConfigPresent(html).present !== want) out.push(`${label}: present should be ${want}`);
  return out;
}
check('S-2', 'strictness unchanged: ≥ 1 non-null config, 0 null, no bad segment (joined stream)', () => {
  const p = strictProblems(P);
  assert(p.length === 0, p.join('; '));
  assert(/present: j\.bad === 0 && joined\.objects >= 1 && joined\.nulls === 0,/.test(SRC.parser), 'the presence rule is not exactly "bad 0 · objects ≥ 1 · nulls 0" on the joined stream');
  const loosen = [
    ['≥ 0 objects', 'joined.objects >= 1', 'joined.objects >= 0'],
    ['nulls ignored', ' && joined.nulls === 0,', ','],
    ['bad segments ignored', 'present: j.bad === 0 && ', 'present: '],
    ['raw counts decide', 'present: j.bad === 0 && joined.objects >= 1 && joined.nulls === 0,', 'present: raw.objects >= 1 && raw.nulls === 0,'],
  ];
  for (const [label, a, b] of loosen) control(label, () => { const m = loadParser(mut(SRC.parser, a, b)); return [...strictProblems(m), ...parserProblems(m)]; });
  return `6 strictness cases; ${loosen.length} loosening mutations caught`;
});

// ---------------------------------------------------------------- S-3
function smokeProblems(smoke) {
  const out = [];
  const start = smoke.indexOf('  if (EXPECT_GOOGLE) {');
  const end = start < 0 ? -1 : smoke.indexOf('\n  }\n', start);
  if (start < 0 || end < 0) return ['no EXPECT_GOOGLE block in the smoke'];
  const block = smoke.slice(start, end);
  if ((block.match(/await get\('\/auth\/login'\)/g) || []).length !== 1) out.push('the block must GET /auth/login exactly once');
  if (/\bfor\s*\(|\bwhile\s*\(|retry|attempt/i.test(block)) out.push('a retry / loop around the Google check');
  if (!/const g = r\.status === 200 \? googleConfigPresent\(await r\.text\(\)\) : null;/.test(block)) out.push('the page is not parsed with googleConfigPresent (200 only)');
  if (!/const ok = r\.status === 200 && g !== null && g\.present;/.test(block)) out.push('the pass rule is not exactly 200 && present');
  if (!/check\('GOOGLE-CONFIG [^']*', ok, /.test(block)) out.push('the GOOGLE-CONFIG check does not use that rule');
  if (!/\n {4}if \(!ok\) console\.log\(googleDiagLine\(\{ phase: VERSION_OVERRIDE \? 'staged' : EXPECT_SHA \? 'production' : 'local', status: r\.status, headers: r\.headers, g \}\)\);/.test(block)) out.push('no single DIAG line on a failure (or printed on success)');
  if ((block.match(/console\.log\(/g) || []).length !== 1) out.push('the block prints something besides the one DIAG line');
  if (/clientId|nonceHash/.test(block)) out.push('the block reads the client id / nonce hash');
  if (!/\nconst \{ googleConfigPresent, googleDiagLine \} = require\('\.\/_google-config\.cjs'\);\n/.test(smoke)) out.push('the smoke does not use the shared parser + DIAG builder');
  return out;
}
check('S-3', 'the smoke: one GET, no retry, same rule, counts only, one DIAG line on a failure', () => {
  const p = smokeProblems(SRC.smoke);
  assert(p.length === 0, p.join('; '));
  const S = SRC.smoke;
  control('a retry loop added', () => smokeProblems(mut(S, "    const r = await get('/auth/login');", "    let r; for (let i = 0; i < 3; i++) { r = await get('/auth/login'); if (r.status === 200) break; }")));
  control('non-200 accepted', () => smokeProblems(mut(S, 'const ok = r.status === 200 && g !== null && g.present;', 'const ok = g === null || g.present;')));
  control('DIAG on every run', () => smokeProblems(mut(S, '    if (!ok) console.log(googleDiagLine(', '    console.log(googleDiagLine(')));
  control('no DIAG line', () => smokeProblems(mut(S, '    if (!ok) console.log(googleDiagLine(', '    if (false) console.log(googleDiagLine(')));
  control('the block prints the page', () => smokeProblems(mut(S, "    const r = await get('/auth/login');", "    const r = await get('/auth/login');\n    console.log(r.url);")));
  control('the smoke reads the client id', () => smokeProblems(mut(S, '    const ok = r.status === 200', '    const clientId = null;\n    const ok = r.status === 200')));
  return 'one GET, no loop, 200 && present, DIAG only when it fails; 6 negative controls caught';
});

// ---------------------------------------------------------------- S-4
const PLANT = { id: '123456789012-plantedsecretvalue.apps.googleusercontent.com', hash: 'f'.repeat(23) + 'plantedhash' + 'e'.repeat(30) };
function diagProblems(builder) {
  const out = [];
  const html = P.BOOTSTRAP + P.pushScript(1, `7:{"google":null,"x":"${PLANT.id}","y":"${PLANT.hash}"}\n`);
  const g = P.googleConfigPresent(html);
  const variants = [
    { phase: 'staged', status: 200, headers: HEADERS({ 'x-cl-version': '1fed06cdaa312f65b37340fcde15771e6d9fac74', 'cache-control': 'private, no-cache, no-store, max-age=0, must-revalidate' }), g },
    { phase: 'production', status: 503, headers: HEADERS({ 'x-cl-version': PLANT.id, 'cache-control': `public, max-age=60, ${PLANT.id}`, 'cf-cache-status': PLANT.hash }), g: null },
    { phase: `x ${PLANT.id}`, status: PLANT.id, headers: HEADERS({}), g: { objects: PLANT.id, nulls: -1, rawObjects: 1.5, rawNulls: 0, segments: 1, bad: 0 } },
  ];
  for (const v of variants) {
    let line;
    try { line = builder(v); } catch (e) { out.push(`builder threw: ${e.message}`); continue; }
    if (!DIAG_RX.test(line)) out.push(`not in run-quiet's DIAG format: ${line.slice(0, 60)}`);
    if (line.includes(PLANT.id) || line.includes(PLANT.hash) || /planted|googleusercontent|max-age|must-revalidate/.test(line)) out.push('the DIAG line carries a value / header text');
    if (scanLine(line, [PLANT.id, PLANT.hash]).length) out.push('the DIAG line trips the log scan');
    if (diagLines(`  FAIL  GOOGLE-CONFIG x\n${line}`, 1, [PLANT.id, PLANT.hash]).length !== 1) out.push('run-quiet would not echo the DIAG line for a failing gate');
    if (diagLines(`  PASS  GOOGLE-CONFIG x\n${line}`, 0, []).length !== 0) out.push('run-quiet would echo it for a passing gate');
  }
  const first = builder(variants[0]);
  if (!/^DIAG GOOGLE-CONFIG phase=staged status=200 version=1fed06c cache=no-store\.cdn-none objects=0 nulls=1 raw=0\/1 segments=1\/0$/.test(first)) out.push(`unexpected DIAG content: ${first}`);
  return out;
}
check('S-4', 'the DIAG line: counts / status / version / fixed tokens only — never a value; echoed by run-quiet on a failure', () => {
  const p = diagProblems(P.googleDiagLine);
  assert(p.length === 0, p.join('; '));
  control('the cache header text copied in', () => diagProblems(loadParser(mut(SRC.parser, 'cache=${cacheToken(headers)}', "cache=${String(headers.get('cache-control') || 'none').replace(/[^A-Za-z0-9/_.-]/g, '')}")).googleDiagLine));
  control('the version header unvalidated', () => diagProblems(loadParser(mut(SRC.parser, "const ver = /^[0-9a-f]{7,40}$/.test(v) ? v.slice(0, 7) : 'none';", "const ver = v.replace(/[^A-Za-z0-9/_.-]/g, '').slice(0, 40) || 'none';")).googleDiagLine));
  control('the phase passed through', () => diagProblems(loadParser(mut(SRC.parser, "const ph = ['staged', 'production', 'local'].includes(phase) ? phase : 'other';", 'const ph = String(phase);')).googleDiagLine));
  control('counts unvalidated', () => diagProblems(loadParser(mut(SRC.parser, 'const n = (x) => (Number.isInteger(x) && x >= 0 && x < 1e6 ? x : 0);', 'const n = (x) => x;')).googleDiagLine));
  return 'planted client id / nonce hash / header texts never in the line · DIAG format + log scan OK · echoed only for a failing gate; 4 negative controls caught';
});

// ---------------------------------------------------------------- S-5
function imageProblems(flows, smoke, scriptExists) {
  const out = [];
  for (const [f, t] of Object.entries(flows)) {
    const code = t.replace(/#[^\n]*/g, '');
    if (/--image-health-advisory/.test(code)) out.push(`${f} passes --image-health-advisory`);
    if (/image-health\.cjs|- name: Image health of/.test(code)) out.push(`${f} has a separate warning-only image-health step`);
  }
  const smokes = [...(flows['cloudflare-deploy.yml'] || '').replace(/#[^\n]*/g, '').matchAll(/anonymous-smoke\.cjs [^\n]*/g)].map((m) => m[0]);
  if (smokes.length !== 2) out.push(`cloudflare-deploy.yml has ${smokes.length} anonymous smokes (2 expected: staged + post-promotion)`);
  if (scriptExists) out.push('scripts/smoke/image-health.cjs exists again');
  if (!/\nif \(process\.argv\.includes\('--image-health-advisory'\)\) \{\n {2}console\.log\('FAIL {2}IMAGE-HEALTH-ADVISORY [^\n]*\n {2}process\.exit\(1\);\n\}\n/.test(smoke)) out.push('the smoke does not refuse --image-health-advisory');
  if (/IMAGE_HEALTH_ADVISORY/.test(smoke)) out.push('the smoke has an advisory switch');
  if (!/\n {2}\{\n {4}const img = await get\('\/api\/health\/image'\);\n[^\n]*\n {4}check\('LOGO-P0 /.test(smoke)) out.push('LOGO-P0 is not unconditional');
  return out;
}
check('S-5', 'the image check blocks in both deploy smokes: advisory flag + advisory steps gone, flag refused', () => {
  const exists = fs.existsSync(path.join(ROOT, 'scripts/smoke/image-health.cjs'));
  const p = imageProblems(SRC.flows, SRC.smoke, exists);
  assert(p.length === 0, p.join('; '));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/smoke/anonymous-smoke.cjs'), 'http://127.0.0.1:9', '--image-health-advisory'], { encoding: 'utf8', timeout: 30000 });
  assert(r.status === 1 && /^FAIL {2}IMAGE-HEALTH-ADVISORY /m.test(r.stdout), `the smoke with --image-health-advisory exits ${r.status} (must FAIL + exit 1)`);
  const F = SRC.flows;
  const C = SRC.cf;
  control('flag back on the staged smoke', () => imageProblems({ ...F, 'cloudflare-deploy.yml': mut(C, '--version-override "$VERSION_ID" --expect-google', '--version-override "$VERSION_ID" --image-health-advisory --expect-google') }, SRC.smoke, false));
  control('flag back on the post-promotion smoke', () => imageProblems({ ...F, 'cloudflare-deploy.yml': mut(C, '"$PAYLOAD_SHA" --expect-google\n', '"$PAYLOAD_SHA" --image-health-advisory --expect-google\n') }, SRC.smoke, false));
  control('advisory step back', () => imageProblems({ ...F, 'cloudflare-deploy.yml': mut(C, '      - name: Promote the version to 100%\n', '      - name: Image health of the staged version\n        run: node scripts/smoke/image-health.cjs "$PROD_BASE_URL" staged "$VERSION_ID"\n      - name: Promote the version to 100%\n') }, SRC.smoke, false));
  control('advisory script back', () => imageProblems(F, SRC.smoke, true));
  control('flag accepted by the smoke', () => imageProblems(F, mut(SRC.smoke, "if (process.argv.includes('--image-health-advisory')) {", "if (false) {"), false));
  control('LOGO-P0 conditional again', () => imageProblems(F, mut(SRC.smoke, "  {\n    const img = await get('/api/health/image');", "  if (process.env.IMG) {\n    const img = await get('/api/health/image');"), false));
  return 'no flag / advisory step / script; the smoke refuses the flag (exit 1, run offline); LOGO-P0 unconditional; 6 negative controls caught';
});

console.log(`\nSMOKE-GOOGLE-CONFIG-1: ${passed}/${passed + failed} passed · ${controls} negative controls caught`);
process.exit(failed ? 1 : 0);
