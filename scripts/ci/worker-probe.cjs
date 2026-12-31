#!/usr/bin/env node
/**
 * WORKER-SIZE-TRIM (owner, 2026-12-19) — WORKER-PROBE: the BUILT Cloudflare worker answers signed-out pages exactly
 * like `next start` of the SAME build.
 *
 * Why: the server-checks run `next start`, which never loads the OpenNext worker bundle — a change that only touches
 * the bundle (MANIFEST-SHARE rewrites how every page's client-reference manifest is built) is invisible to them. This
 * runs both from one build folder, side by side, against the Supabase blackhole (the build's public URL must be a
 * `.invalid` host: neither server can reach a database), and compares per page: status, redirect target, content type
 * and the landmarks (html lang, title, first h1, main / header / nav / footer present, robots meta).
 * The worker side serves EXACTLY what would be uploaded: the `wrangler deploy --dry-run` output (worker.js + split/
 * modules), run with `wrangler dev --no-bundle --local` from its own folder (no file watcher on the build tree), after
 * `opennextjs-cloudflare populateCache local` (prerendered pages → local KV, tag table → local D1), as the deploy does
 * remotely. Local only — nothing is uploaded, no account is used.
 * Numbers, paths and field names only; no page body or server log is printed (the repository is public).
 *
 *   node scripts/ci/worker-probe.cjs [--dir <build folder>] [--next-port 3410] [--worker-port 8790]
 *   node scripts/ci/worker-probe.cjs --cold-starts 5 [--dir <build folder>]   (timing only: first / second request medians)
 *   node scripts/ci/worker-probe.cjs --self-test
 * Needs, in the build folder: .next (next build) and .open-next with split/ (opennextjs-cloudflare build +
 * worker-split.cjs --build). Run it after the build steps, as one heavy step (#156).
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');

// signed-out pages: public pages, the sign-in pages, protected pages (→ redirect), legacy / config redirects, 404,
// metadata files, health. `body: false` = status + content type only (platform-specific bodies).
const PAGES = [
  '/', '/hi', '/exams', '/exams/ssc', '/exams/ssc-cgl', '/exams/ssc-cgl/course', '/pricing', '/about', '/terms', '/privacy',
  '/contact', '/help', '/current-affairs', '/mock-tests', '/practice', '/learn', '/articles', '/institutes', '/courses',
  '/auth/login', '/auth/signup', '/auth/login?next=%2Fdashboard',
  '/dashboard', '/admin', '/admin/exams', '/wallet', '/mistakes', '/store', '/notifications', '/billing', '/certificates',
  '/performance?exam=ssc-cgl', '/community/new', '/descriptive/submissions', '/faculty/evaluations', '/live-tests/some-event/result',
  '/category/ssc', '/premium', '/checkout', '/grievance', '/SSC-CGL.html', '/about.html',
  '/no-such-page-worker-probe', '/exams/no-such-exam-worker-probe',
  '/sitemap.xml', '/robots.txt',
  // the static-assets server names .ico image/vnd.microsoft.icon, Next image/x-icon (platform, not ours): status only
  { path: '/favicon.ico', body: false, ct: false }, { path: '/opengraph-image', body: false }, { path: '/api/health', body: false },
];

/** the landmarks of one response — pure */
function landmarks(status, headers, body) {
  const ct = String(headers['content-type'] || '').split(';')[0].trim();
  const loc = headers.location ? String(headers.location).replace(/^https?:\/\/[^/]+/, '') : '';
  const out = { status, ct, loc };
  if (ct !== 'text/html' || body == null) return out;
  const one = (re) => { const m = re.exec(body); return m ? m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() : ''; };
  out.lang = one(/<html[^>]*\slang="([^"]*)"/i);
  out.title = one(/<title[^>]*>([\s\S]*?)<\/title>/i);
  out.h1 = one(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  out.robots = one(/<meta[^>]*name="robots"[^>]*content="([^"]*)"/i);
  out.parts = ['main', 'header', 'nav', 'footer'].filter((t) => new RegExp(`<${t}[\\s>]`, 'i').test(body)).join(',');
  // the JS / CSS files the page names (script tags + the RSC payload's client references) — they come from the
  // client-reference manifests, so a manifest that differs changes this set
  const assets = [...new Set((body.match(/\/_next\/static\/(?:chunks|css)\/[A-Za-z0-9_\-./()[\]%@]+?\.(?:js|css)/g) || []).concat((body.match(/static\/(?:chunks|css)\/[A-Za-z0-9_\-./()[\]%@]+?\.(?:js|css)/g) || []).map((x) => `/_next/${x}`)))].sort();
  out.assets = assets.length ? `${assets.length}:${require('crypto').createHash('sha1').update(assets.join('|')).digest('hex').slice(0, 10)}` : '0';
  return out;
}

/** the fields that differ — pure */
function diff(a, b) {
  return Object.keys({ ...a, ...b }).filter((k) => (a[k] ?? '') !== (b[k] ?? ''));
}

async function fetchOne(base, p, withBody) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 60000);
  try {
    const r = await fetch(base + p, { redirect: 'manual', signal: ctl.signal, headers: { accept: 'text/html,*/*' } });
    const headers = Object.fromEntries(r.headers);
    const body = withBody ? await r.text() : (await r.arrayBuffer(), null);
    return landmarks(r.status, headers, body);
  } catch (e) {
    return { status: 'ERR', ct: String(e && e.name) };
  } finally {
    clearTimeout(t);
  }
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } } }
}

async function waitUp(base, child, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (child.exitCode !== null) return false;
    try { const r = await fetch(`${base}/robots.txt`, { redirect: 'manual' }); if (r.status < 500) return true; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

/** refuses anything that could reach a real database or carry secrets — returns an error string or '' */
function preflight(dir) {
  if (!fs.existsSync(path.join(dir, '.next', 'BUILD_ID'))) return 'no next build (.next/BUILD_ID) in the folder';
  if (!fs.existsSync(path.join(dir, '.open-next', 'split', 'handler.mjs'))) return 'no split worker (.open-next/split/handler.mjs) — run worker-split.cjs --build first';
  const secretFiles = fs.readdirSync(dir).filter((f) => /^\.env($|\.)/.test(f) && f !== '.env.example' || f === '.dev.vars');
  if (secretFiles.length) return `refusing: ${secretFiles.length} env / dev-vars file(s) in the folder`;
  const handler = fs.readFileSync(path.join(dir, '.open-next', 'split', 'handler.mjs'), 'utf8');
  if (!handler.includes('ciblackhole.invalid')) return 'refusing: the build was not made against the Supabase blackhole (NEXT_PUBLIC_SUPABASE_URL=https://cl0000000000.ciblackhole.invalid)';
  const k = katexOnce(handler);
  if (k) return `KATEX-ONE-COPY ${k}`;
  return '';
}

/**
 * WORKER-SIZE-TRIM B1 (KATEX-ONE-COPY): katex is a server external (next.config.ts), so the worker must carry it ONCE,
 * resolved at bundle time. No signed-out page renders a formula on the blackhole, so the probe pages cannot show a broken
 * katex — this reads the handler instead: exactly one KaTeX library copy, and no require("katex") left for workerd to
 * resolve at run time (it cannot: every lesson page would fail).
 */
function katexOnce(handler) {
  const copies = (handler.match(/KaTeX parse error/g) || []).length;
  if (copies !== 1) return `the worker carries ${copies} KaTeX copies (want exactly 1)`;
  if (/require\(\s*["'\x60]katex(?:\/[^"'\x60]*)?["'\x60]\s*\)/.test(handler)) return 'the worker still requires "katex" at run time (unresolved external)';
  return '';
}

/** the config that serves the dry-run output as uploaded: same name, dates, flags, vars and bindings; main = worker.js */
function probeConfig(cfg, dir) {
  const keep = ['name', 'compatibility_date', 'compatibility_flags', 'rules', 'vars', 'services', 'kv_namespaces', 'd1_databases', 'durable_objects', 'migrations', 'images', 'limits'];
  const out = Object.fromEntries(keep.filter((k) => cfg[k] !== undefined).map((k) => [k, cfg[k]]));
  return { ...out, main: 'worker.js', no_bundle: true, find_additional_modules: true, assets: { ...cfg.assets, directory: path.join(dir, '.open-next', 'assets') } };
}

async function run(argv) {
  const arg = (n, d) => { const i = argv.indexOf(n); return i > 0 && argv[i + 1] ? argv[i + 1] : d; };
  const dir = path.resolve(arg('--dir', ROOT));
  const nextPort = Number(arg('--next-port', 3410));
  const workerPort = Number(arg('--worker-port', 8790));
  const bad = preflight(dir);
  if (bad) { console.log(`FAIL  WORKER-PROBE ${bad}`); return 1; }
  const { parseJsonc } = require('./worker-split.cjs');
  const cfg = parseJsonc(fs.readFileSync(path.join(dir, 'wrangler.jsonc'), 'utf8'));
  const tmp = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'worker-probe-'));
  const env = { ...process.env, ...cfg.vars, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', NEXT_PUBLIC_SUPABASE_URL: 'https://cl0000000000.ciblackhole.invalid', WRANGLER_SEND_METRICS: 'false' };
  const logs = { next: fs.openSync(path.join(tmp, 'next.log'), 'w'), worker: fs.openSync(path.join(tmp, 'worker.log'), 'w') };
  const opts = (log) => ({ cwd: dir, env, stdio: ['ignore', log, log], shell: process.platform === 'win32', detached: process.platform !== 'win32' });
  const nextP = spawn('node', [path.join('node_modules', 'next', 'dist', 'bin', 'next'), 'start', '-p', String(nextPort), '-H', '127.0.0.1'], opts(logs.next));
  // the upload artefacts (dry run, nothing uploaded) in their own folder, with a config that serves them unbundled
  const bundle = path.join(tmp, 'bundle');
  const step = (args, log) => spawnSync('npx', args, { cwd: dir, env, stdio: ['ignore', log, log], shell: process.platform === 'win32', timeout: 900000 }).status;
  if (step(['wrangler', 'deploy', '--dry-run', '--outdir', bundle], logs.worker) !== 0) { console.log('FAIL  WORKER-PROBE the dry-run bundle failed — output withheld'); return 1; }
  fs.writeFileSync(path.join(bundle, 'wrangler.json'), JSON.stringify(probeConfig(cfg, dir)));
  if (step(['opennextjs-cloudflare', 'populateCache', 'local'], logs.worker) !== 0) { console.log('FAIL  WORKER-PROBE populateCache local failed — output withheld'); return 1; }
  const workerP = spawn('npx', ['wrangler', 'dev', '-c', path.join(bundle, 'wrangler.json'), '--no-bundle', '--local', '--ip', '127.0.0.1', '--port', String(workerPort), '--inspector-port', String(workerPort + 1), '--persist-to', path.join(dir, '.wrangler', 'state'), '--show-interactive-dev-session=false', '--log-level', 'error'], { ...opts(logs.worker), cwd: bundle });
  const A = `http://127.0.0.1:${nextPort}`;
  const B = `http://127.0.0.1:${workerPort}`;
  let code = 1;
  try {
    const [upA, upB] = await Promise.all([waitUp(A, nextP, 180000), waitUp(B, workerP, 240000)]);
    if (!upA || !upB) {
      console.log(`FAIL  WORKER-PROBE could not start ${[!upA && 'next start', !upB && 'wrangler dev'].filter(Boolean).join(' + ')} — logs withheld`);
      return 1;
    }
    // one warm-up request each (first-use work: the handler module, the shared manifest table)
    const t0 = Date.now();
    await fetchOne(B, '/', false);
    const firstMs = Date.now() - t0;
    await fetchOne(A, '/', false);
    let fails = 0;
    for (const p of PAGES) {
      const { path: pth, body, ct = true } = typeof p === 'string' ? { path: p, body: true } : p;
      const [a, b] = await Promise.all([fetchOne(A, pth, body), fetchOne(B, pth, body)]);
      if (!ct) { delete a.ct; delete b.ct; }
      const d = diff(a, b);
      if (a.status === 'ERR' || b.status === 'ERR') d.push('no answer');
      if (d.length) {
        fails++;
        console.log(`FAIL  WORKER-PROBE ${pth} — differs in ${[...new Set(d)].join(', ')} (next ${a.status}${a.loc ? ` → ${a.loc}` : ''} · worker ${b.status}${b.loc ? ` → ${b.loc}` : ''})`);
      }
    }
    code = fails ? 1 : 0;
    console.log(`${fails ? 'FAIL' : 'PASS'}  WORKER-PROBE ${PAGES.length - fails}/${PAGES.length} signed-out pages answer the same on the built worker and next start (status, redirect, type, landmarks) · worker first request ${firstMs} ms (local, incl. handler load)`);
    return code;
  } finally {
    killTree(nextP);
    killTree(workerP);
    fs.closeSync(logs.next);
    fs.closeSync(logs.worker);
    if (code === 0 || !argv.includes('--keep-logs')) fs.rmSync(tmp, { recursive: true, force: true });
    else console.log('INFO  WORKER-PROBE logs kept in the temp folder (local only; never commit them)');
  }
}

/**
 * `--cold-starts N` (timing only, no comparison): starts the dry-run worker N times; per start, times the FIRST request
 * (handler module load + first manifests + render) and a second one, for a few pages in a fixed order. Medians only.
 * For A/B timing of two builds, run it on each build in turn on a quiet machine (local wall time, not Cloudflare CPU).
 */
async function coldStarts(argv) {
  const arg = (n, d) => { const i = argv.indexOf(n); return i > 0 && argv[i + 1] ? argv[i + 1] : d; };
  const dir = path.resolve(arg('--dir', ROOT));
  const n = Math.max(1, Math.min(9, Number(arg('--cold-starts', 3))));
  const port = Number(arg('--worker-port', 8790));
  const bad = preflight(dir);
  if (bad) { console.log(`FAIL  WORKER-COLD-START ${bad}`); return 1; }
  const { parseJsonc } = require('./worker-split.cjs');
  const cfg = parseJsonc(fs.readFileSync(path.join(dir, 'wrangler.jsonc'), 'utf8'));
  const tmp = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'worker-cold-'));
  const env = { ...process.env, ...cfg.vars, NODE_ENV: 'production', WRANGLER_SEND_METRICS: 'false' };
  const log = fs.openSync(path.join(tmp, 'worker.log'), 'w');
  const bundle = path.join(tmp, 'bundle');
  const step = (args) => spawnSync('npx', args, { cwd: dir, env, stdio: ['ignore', log, log], shell: process.platform === 'win32', timeout: 900000 }).status;
  const order = ['/', '/exams', '/auth/login', '/pricing'];
  const firsts = [];
  const seconds = [];
  try {
    if (step(['wrangler', 'deploy', '--dry-run', '--outdir', bundle]) !== 0 || (fs.writeFileSync(path.join(bundle, 'wrangler.json'), JSON.stringify(probeConfig(cfg, dir))), step(['opennextjs-cloudflare', 'populateCache', 'local'])) !== 0) {
      console.log('FAIL  WORKER-COLD-START the dry-run bundle / local cache failed — output withheld');
      return 1;
    }
    for (let i = 0; i < n; i++) {
      const p = spawn('npx', ['wrangler', 'dev', '-c', path.join(bundle, 'wrangler.json'), '--no-bundle', '--local', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', String(port + 1), '--persist-to', path.join(dir, '.wrangler', 'state'), '--show-interactive-dev-session=false', '--log-level', 'error'], { cwd: bundle, env, stdio: ['ignore', log, log], shell: process.platform === 'win32', detached: process.platform !== 'win32' });
      try {
        // up = the static robots.txt answers (served by the assets layer, not the page handler)
        if (!(await waitUp(`http://127.0.0.1:${port}`, p, 240000))) { console.log('FAIL  WORKER-COLD-START wrangler dev did not start — logs withheld'); return 1; }
        const f = {};
        const s = {};
        for (const pth of order) {
          let t = Date.now(); await fetchOne(`http://127.0.0.1:${port}`, pth, false); f[pth] = Date.now() - t;
          t = Date.now(); await fetchOne(`http://127.0.0.1:${port}`, pth, false); s[pth] = Date.now() - t;
        }
        firsts.push(f);
        seconds.push(s);
      } finally {
        killTree(p);
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    const med = (rows, k) => [...rows.map((r) => r[k])].sort((a, b) => a - b)[Math.floor(rows.length / 2)];
    console.log(`WORKER-COLD-START ${n} starts (median ms, local wall time) — ${order.map((k) => `${k} first ${med(firsts, k)} / again ${med(seconds, k)}`).join(' · ')}`);
    return 0;
  } finally {
    fs.closeSync(log);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function selfTest() {
  const html = '<html lang="en"><head><title>A &amp; B</title><meta name="robots" content="noindex"></head><body><header></header><main><h1>Hi <span>there</span></h1></main><footer></footer></body></html>';
  const a = landmarks(200, { 'content-type': 'text/html; charset=utf-8' }, html);
  const cases = [
    ['landmarks read', a.lang === 'en' && a.title === 'A &amp; B' && a.h1 === 'Hi there' && a.robots === 'noindex' && a.parts === 'main,header,footer'],
    ['same page → no diff', diff(a, landmarks(200, { 'content-type': 'text/html' }, html)).length === 0],
    ['another h1 → diff h1', diff(a, landmarks(200, { 'content-type': 'text/html' }, html.replace('Hi', 'Ho'))).join() === 'h1'],
    ['another status → diff status', diff(a, landmarks(500, { 'content-type': 'text/html' }, html)).includes('status')],
    ['redirect target compared without the origin', diff(landmarks(307, { location: 'http://127.0.0.1:1/auth/login?next=%2Fx' }, null), landmarks(307, { location: '/auth/login?next=%2Fx' }, null)).length === 0],
    ['the page names other chunks → diff assets', diff(a, landmarks(200, { 'content-type': 'text/html' }, html.replace('</body>', '<script src="/_next/static/chunks/9-x.js"></script></body>'))).join() === 'assets'],
    ['a missing landmark → diff parts', diff(a, landmarks(200, { 'content-type': 'text/html' }, html.replace('<footer></footer>', ''))).join() === 'parts'],
    ['one KaTeX copy, resolved → ok', katexOnce('var a="KaTeX parse error: "+x;') === ''],
    ['two KaTeX copies → refused', /2 KaTeX copies/.test(katexOnce('"KaTeX parse error" … "KaTeX parse error"'))],
    ['no KaTeX at all → refused', /0 KaTeX copies/.test(katexOnce('nothing'))],
    ['an unresolved require("katex") → refused', /unresolved external/.test(katexOnce('"KaTeX parse error"; const k = __require("katex");'))],
    ['an unresolved require of a katex subpath → refused', /unresolved external/.test(katexOnce("\"KaTeX parse error\"; require('katex/dist/katex.js')"))],
    ['preflight refuses a folder without a build', /no next build/.test(preflight(os.tmpdir()))],
    ['probe config: dry-run main, unbundled, same flags / bindings, no routes or base_dir', (() => { const c = probeConfig({ name: 'n', compatibility_flags: ['a'], base_dir: '.open-next', routes: [1], kv_namespaces: [1], assets: { directory: 'x', binding: 'ASSETS' } }, '/d'); return c.main === 'worker.js' && c.no_bundle === true && c.compatibility_flags[0] === 'a' && !c.routes && !c.base_dir && c.kv_namespaces.length === 1 && c.assets.binding === 'ASSETS' && c.assets.directory === path.join('/d', '.open-next', 'assets'); })()],
  ];
  let ok = true;
  for (const [name, pass] of cases) if (!pass) { ok = false; console.log(`worker-probe self-test FAIL: ${name}`); }
  console.log(`worker-probe self-test: ${ok ? 'OK' : 'FAIL'} — ${cases.length} cases`);
  return ok;
}

module.exports = { landmarks, diff, preflight, probeConfig, katexOnce, selfTest, PAGES };

if (require.main === module) {
  if (process.argv.includes('--self-test')) process.exit(selfTest() ? 0 : 1);
  (process.argv.includes('--cold-starts') ? coldStarts : run)(process.argv).then((c) => process.exit(c), (e) => { console.log(`FAIL  WORKER-PROBE threw — ${String(e && e.message).slice(0, 200)}`); process.exit(1); });
}
