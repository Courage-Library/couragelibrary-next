#!/usr/bin/env node
/**
 * DESIGN-V2-1 screenshot runner (owner #127 approvals) — a TEST TOOL, scripts/ only. HEAVY (a production build + a server
 * + a browser): run only when the owner has said "go heavy" (machine rule #156), never next to another heavy step.
 *
 *   node scripts/fixtures/screenshots/run-screens.cjs --label before|after [--build] [--port 3390] [--fake-port 54399]
 *        [--project <dir>] [--out <dir>] [--data student|owner-team] [--targets targets.cjs|targets-team.cjs]
 *        [--phone 360] [--desktop 1366]
 *   (RBAC-RB: --data picks the fixture data set under fake-supabase/data, --targets the target list; a target may have
 *   steps(page) — clicks that open a dialog / a tab before the shot, never a write the fake would keep)
 *
 * 1. starts the local fake Supabase (scripts/fixtures/fake-supabase, 127.0.0.1 only, throwaway key, fixture data)
 * 2. --build: `next build` with EXAM_UX_FIXTURE=1 (the dev fixture routes exist) and the fake's URL / anon key — a LOCAL
 *    build only (gate FAKE-SUPABASE-FENCE --build fails on it, so server-checks always rebuild before a push)
 * 3. `next start` on the port, then Chromium (Playwright) shoots every target in targets.cjs at phone 390 × 844 and
 *    desktop 1440 × 900, full page; signed-in targets get the fake session cookie; [data-student-preview] boxes are saved
 *    next to each shot (the admin zero-pixel proof masks them, owner answer 3)
 * 4. prints what the fake server did not model (unknown tables / rpcs) and any write it ignored
 *
 * Output: <out>/<label>/<target>-<phone|desktop>.png + .boxes.json. Screenshots stay OUTSIDE the repo (default: the OS temp
 * folder) — no screenshot with any data goes into the repo (CLAUDE.md); the fixture data is fake anyway.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : d;
};
const has = (k) => process.argv.includes(`--${k}`);
const TOOL = path.resolve(__dirname, '..');
const PROJECT = path.resolve(arg('project', path.resolve(__dirname, '../../..')));
const LABEL = arg('label');
const PORT = Number(arg('port', 3390));
const FAKE_PORT = Number(arg('fake-port', 54399));
const OUT = path.resolve(arg('out', path.join(os.tmpdir(), 'cl-design-v2-screens')));
const SET = arg('set', 'p1'); // targets.cjs: p1 = the default pages / env; any other = targets.sets[<name>]
const DATA = arg('data', 'student');
const TARGETS = arg('targets', 'targets.cjs');
if (!/^[a-z][a-z-]*$/.test(DATA) || !/^targets(-[a-z]+)?\.cjs$/.test(TARGETS)) {
  console.log('refused: --data must name a file of fake-supabase/data, --targets a targets*.cjs file next to this runner');
  process.exit(2);
}
if (!/^(before|after)$/.test(LABEL || '')) {
  console.log('usage: run-screens.cjs --label before|after [--build] [--port 3390] [--fake-port 54399] [--project dir] [--out dir]');
  process.exit(2);
}
if (OUT.startsWith(PROJECT + path.sep)) {
  console.log(`refused: --out ${OUT} is inside the project — screenshots never go into the repo`);
  process.exit(2);
}

// UI-0: --phone <width> (e.g. 360) changes the phone width only; the default stays 390 × 844
const PHONE_W = Number(arg('phone', 390));
if (!(PHONE_W >= 320 && PHONE_W <= 430)) {
  console.log('refused: --phone must be a phone width between 320 and 430');
  process.exit(2);
}
// UI-3: --desktop <width> (e.g. 1366) changes the desktop width only; the default stays 1440 × 900
const DESKTOP_W = Number(arg('desktop', 1440));
if (!(DESKTOP_W >= 1024 && DESKTOP_W <= 1920)) {
  console.log('refused: --desktop must be a desktop width between 1024 and 1920');
  process.exit(2);
}
const VIEWPORTS = { phone: { width: PHONE_W, height: PHONE_W === 390 ? 844 : 800 }, desktop: { width: DESKTOP_W, height: DESKTOP_W === 1440 ? 900 : 768 } };

function run(cmd, args, env, { quiet = true, timeoutMs = 20 * 60 * 1000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: PROJECT, env, shell: process.platform === 'win32', stdio: quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
    let tail = '';
    const keep = (b) => (tail = (tail + b.toString()).slice(-4000));
    if (quiet) {
      child.stdout.on('data', keep);
      child.stderr.on('data', keep);
    }
    const t = setTimeout(() => child.kill(), timeoutMs);
    child.on('exit', (code) => {
      clearTimeout(t);
      code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} exited ${code}\n${tail}`));
    });
  });
}

async function waitFor(url, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const r = await fetch(url, { redirect: 'manual' });
      if (r.status < 500) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`server not up at ${url} after ${ms / 1000} s`);
}

(async () => {
  const envFiles = fs.readdirSync(PROJECT).filter((f) => /^\.env(?:\.local|\.production(?:\.local)?)?$/.test(f)); // the files next build loads (.env.example is not one)
  if (envFiles.length) throw new Error(`refused: ${envFiles.join(', ')} in the project folder — next build would load real values; run in a worktree without .env files`);
  const { start } = require(path.join(TOOL, 'fake-supabase/server.cjs'));
  const data = require(path.join(TOOL, 'fake-supabase/data', `${DATA}.cjs`))();
  const all = require(path.join(__dirname, TARGETS));
  const targets = SET === 'p1' ? all : all.sets && all.sets[SET];
  if (!targets) throw new Error(`unknown --set ${SET}`);
  const fake = await start({ fixtureRun: true, port: FAKE_PORT, data });
  console.log(`fake Supabase on ${fake.url} (127.0.0.1 only, throwaway key)`);
  // a minimal allow-listed environment: nothing real (no Supabase URL / key, no token) can reach the fixture build
  const KEEP = ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'windir', 'ComSpec', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ProgramFiles', 'ProgramData', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS'];
  const base = Object.fromEntries(KEEP.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
  const env = {
    ...base,
    NODE_ENV: 'production',
    CI: 'true',
    EXAM_UX_FIXTURE: '1',
    NEXT_TELEMETRY_DISABLED: '1',
    NEXT_PUBLIC_SUPABASE_URL: fake.url,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: fake.anonKey,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: fake.anonKey,
    SUPABASE_SERVICE_ROLE_KEY: fake.anonKey,
    ...(targets.env || {}),
  };
  let server;
  try {
    if (has('build')) {
      console.log('build: next build (EXAM_UX_FIXTURE=1, fake Supabase) …');
      await run('npx', ['next', 'build'], env);
    }
    server = spawn('npx', ['next', 'start', '-p', String(PORT), '-H', '127.0.0.1'], { cwd: PROJECT, env, shell: process.platform === 'win32', stdio: 'ignore' });
    const base = `http://127.0.0.1:${PORT}`;
    await waitFor(`${base}/auth/login`, 120000);
    const { chromium } = require(require.resolve('playwright', { paths: [PROJECT] }));
    // the installed Chromium (its build number can differ from the one this Playwright version names)
    const pwDir = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
    const installed = fs.existsSync(pwDir) ? fs.readdirSync(pwDir).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse() : [];
    const exe = installed.map((d) => path.join(pwDir, d, 'chrome-win64', 'chrome.exe')).find((f) => fs.existsSync(f));
    const browser = await chromium.launch(exe ? { executablePath: exe } : {});
    const dir = path.join(OUT, SET === 'p1' ? LABEL : `${SET}-${LABEL}`);
    fs.mkdirSync(dir, { recursive: true });
    const results = [];
    for (const t of targets.pages) {
      // CA-8.2: a target file may name its own sizes (owner: 1920 × 1080, 1366 × 768, phone)
      for (const [vp, size] of Object.entries(targets.viewports || all.viewports || VIEWPORTS)) {
        const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: 1, reducedMotion: 'reduce', locale: 'en-IN', timezoneId: 'Asia/Kolkata' });
        // nothing leaves the machine: every request that is not the local build or the local fake is aborted (the auth
        // fixture's test captcha would otherwise keep calling Cloudflare and the page never goes network-idle)
        await ctx.route('**/*', (r) => (/^https?:\/\/127\.0\.0\.1[:/]/.test(r.request().url()) || /^(data|blob):/.test(r.request().url()) ? r.continue() : r.abort()));
        // AUTH-FRAME-1: a target may add its own in-browser routes (registered later = checked first), e.g. a stand-in for
        // Google's sign-in script or one stubbed API answer — the browser side only, never the app or the fake
        if (t.setup) await t.setup(ctx, { fake });
        if (t.signedIn) await ctx.addCookies(fake.cookies().map((c) => ({ ...c, domain: '127.0.0.1', path: '/', httpOnly: false, sameSite: 'Lax' })));
        const page = await ctx.newPage();
        const resp = await page.goto(`${base}${t.path}`, { waitUntil: 'networkidle', timeout: 60000 });
        await page.addStyleTag({ content: '*,*::before,*::after{caret-color:transparent!important}' });
        if (t.steps) await t.steps(page, vp, { dir, name: t.name }); // CA-8.2: dir lets a step save a moment (the approve animation)
        await page.waitForTimeout(400);
        // optional steps before the capture: keys (e.g. the expo's ArrowRight to a scene), one click (open a review card)
        for (const k of t.keys || []) { await page.keyboard.press(k); await page.waitForTimeout(150); }
        if (t.click) { await page.click(t.click, { timeout: 15000 }); await page.waitForTimeout(400); }
        // optional element crop next to the full page (the review card, the coin chip …), at the real viewport
        if (t.el) {
          const el = await page.$(t.el);
          if (el) { await el.evaluate((n) => window.scrollTo(0, n.getBoundingClientRect().top + window.scrollY - 200)); await page.waitForTimeout(300); // below the sticky bars
            await el.screenshot({ path: path.join(dir, `${t.name}-${vp}-el.png`) }); }
          else results.push(`${t.name}-${vp}: element ${t.el} NOT FOUND`);
        }
        const file = path.join(dir, `${t.name}-${vp}.png`);
        // one resize to the page height measured at the real viewport, then a full-page capture from the top: the fixed
        // shell (sidebar, top bar) spans the page instead of one screen, and it is never drawn mid-page (the lesson page
        // scrolls to the last-read block). A min-h-screen column + footer still adds the footer below — the capture takes it.
        // CA-8.2: viewportOnly = the screen as the reviewer sees it (an open drawer is fixed to the window)
        const h = Math.min(8000, await page.evaluate(() => Math.ceil(document.documentElement.scrollHeight)));
        if (h > size.height && !t.viewportOnly) await page.setViewportSize({ width: size.width, height: h });
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.waitForTimeout(400);
        await page.screenshot({ path: file, fullPage: !t.viewportOnly });
        const boxes = await page.$$eval('[data-student-preview]', (els) => els.map((e) => {
          const r = e.getBoundingClientRect();
          return { x: Math.floor(r.left + window.scrollX), y: Math.floor(r.top + window.scrollY), w: Math.ceil(r.width), h: Math.ceil(r.height) };
        }));
        fs.writeFileSync(file.replace(/\.png$/, '.boxes.json'), JSON.stringify({ url: t.path, status: resp && resp.status(), finalUrl: page.url().replace(base, ''), boxes }, null, 1));
        results.push(`${t.name}-${vp}: HTTP ${resp && resp.status()} → ${page.url().replace(base, '')}${boxes.length ? ` · ${boxes.length} preview box(es)` : ''}`);
        await ctx.close();
      }
    }
    await browser.close();
    console.log(results.map((r) => `  ${r}`).join('\n'));
    console.log(`shots: ${dir}`);
    const unknown = fake.unknown();
    if (unknown.length) console.log(`not modelled by the fake (empty answers): ${unknown.join(', ')}`);
    const writes = fake.writes();
    if (writes.length) console.log(`writes ignored: ${writes.join(', ')}`);
  } finally {
    if (server) {
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
      else server.kill();
    }
    await fake.close();
  }
})().catch((e) => {
  console.log(`SCREENS FAILED: ${String((e && e.message) || e).slice(0, 3000)}`);
  process.exit(1);
});
