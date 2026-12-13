#!/usr/bin/env node
/**
 * LOGO-UX-1 + LOGO-P0b end-to-end (admin, against a locally running production build; local dev host only).
 * Works ONLY on its own fixture body "QA Logo Fixture <run>" (slug qa-logo-fixture-<run>); the owner's real bodies and
 * logos are never opened, and the SSC logo row is compared before / after. The fixture body, its stored files and the
 * browser state are removed in `finally`.
 *   L-1  Add body: drag-and-drop a PNG → preview at the 3 placements (48 / 32 / 28) → alt auto-filled → Add body →
 *        toast; the card shows "Logo added"
 *   L-2  SVG refused inline; nothing sent
 *   L-3  1.5 MB payload (browser resize forced to return it) → "File is 1.5 MB; maximum is 1 MB…"; NOTHING sent
 *   L-4  oversize ORIGINAL (≈1.5 MB photo-like PNG) → resized in the browser (< 1 MB sent) → saved; stored file is a
 *        512 × 512 WebP made by the server
 *   L-5  0.95 MB payload sent as-is (resize bypassed) → accepted end to end (the server validates it; 2 MB body limit)
 *   L-6  forced action failure (the POST answered 413, as production did) → inline "nothing was changed"; the page and
 *        the drawer stay (no error boundary). Negative control: L-4/L-5 (no interception) saved through the same path
 *   L-7  remove (confirmed) → "Logo missing"
 *   L-8  staff: the cards are read-only (no card buttons, no "Add body")
 *   L-1c the saved logo actually loads in the body card from our OWN origin (/media/logos/…) as the SIZED copy for
 *        the card (HOME-1, b713b27: a 64 px "tile" card loads the <sha>-128.webp copy, naturalWidth 128 — not the 512 px
 *        main file); a 512 / 64 px image or another path fails (owner-approved update, 2026-11-02). (Formerly: the
 *        LOGO-MEDIA-1 rewrite) — never the storage host
 *   L-10 exam-level override (Advanced) on the internal QA exam `qa-syllabus-test` (never a real exam): save → the
 *        exam row shows it → "Use the body's logo" (confirmed) → cleared; the override is cleared in `finally` too
 *   L-9  axe 0 serious / critical on the page and with the drawer open; layout shift on load < 0.1
 * LOGO-UX1-FLAKE (owner, 2026-12-04): a throw is reported as `FAIL  <phase> (threw) — <message>` (the phase = the check
 *   being worked on), never the unnamed "suite"; the waits in L-1b (Add body save) and L-10 (Advanced) are explicit.
 * LOGO-UX1-E2E-FLAKE (2026-12-08): every throw prints the error's code and a masked message (hosts, e-mail addresses
 *   and UUIDs replaced; ≤ 200 chars). Each CLEANUP part (fixture-body removal, QA-exam override, SSC read, browser close)
 *   is caught on its own and reported as `FAIL  CLEANUP <part> (threw) — code … · …` (it still fails the run), so one
 *   failing part neither hides the reason nor skips the rest of the cleanup. No check was relaxed and no retry added.
 * STABILITY-1 (owner, 2026-12-14): the four "failing [CLEANUP]" reds (48973985966, 49004796734, 49039910776, 49144057357)
 *   were throws in L-8 / L-10 reported under the wrong name: `finally` set phase = 'CLEANUP' BEFORE the outer .catch
 *   printed it. The phase is now recorded when the throw happens (thrownPhase), so a throw in L-8 prints
 *   `FAIL  L-8 (threw)`. L-8 / L-10 wait for the qa-syllabus-test row explicitly; when the exams page shows its own
 *   load-failed state (data-exams-error) the fail line is `FAIL  <phase>-EXAMS-LIST-LOAD-FAILED`.
 *   ROOT CAUSE (reproduced locally — 4 of 5 runs `L-8 (threw) — TimeoutError · locator.waitFor` on [data-exam-guides] —
 *   and proved with an event trace): the row's ⋯ menu (exam-row-menu.tsx) closes on ANY scroll event (capture). The
 *   qa-syllabus-test row sits below the fold of the shell's scroll container, so the click first scrolls it into view;
 *   the browser dispatches that scroll event on the NEXT frame — after the click has opened the menu — and the menu
 *   closes 1–2 ms after opening (aria-expanded true → false). Pre-scrolled and settled: the menu stays open 2/2; direct:
 *   closes 2/2. Test-only race (a person cannot scroll and click in one frame), not a product bug. Both menu clicks
 *   (L-10 admin, L-8 staff) now scroll the row into view and wait two animation frames (the pending scroll event is
 *   dispatched) before clicking. (CLEANUP of the QA exam
 *   override is unchanged: logo_override_path is a generated column, cleared by nulling the sha.) No check relaxed, no
 *   retry added.
 * Negative control (local only; refused on GitHub Actions): LOGO_UX1_FAULT=L-8 | L-10 throws at the start of that phase;
 *   LOGO_UX1_FAULT=exams-list answers the L-10 exams page with its load-failed state (expect L-10-EXAMS-LIST-LOAD-FAILED).
 * --dry-run (the first run, non-writing): L-2, L-3 and the preview of L-1 only — no action is ever sent.
 * Screenshots (no personal data) go to E2E_SCREENS_DIR when set, never into the repo.
 * Usage: node scripts/e2e/logo-ux1.cjs [--dry-run]
 */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { chromium } = require('playwright');
const { qaBrowserLogin } = require('../live/qa-session.cjs');
const { BASE, admin } = require('./_e2e-env.cjs');

/** L-1c: the tile card (64 px) must load the 128 px sized copy from our own origin, and it must answer as an image */
const l1cOk = (n) => n.w === 128 && n.src === true && n.status === 200 && /^image\/webp/.test(n.type);
const DRY = process.argv.includes('--dry-run');
const SHOTS = process.env.E2E_SCREENS_DIR || '';
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const RUN = `${Date.now().toString(36)}`;
const BODY = `QA Logo Fixture ${RUN}`;
const SLUG = `qa-logo-fixture-${RUN}`;
let failed = 0;
/** LOGO-UX1-FLAKE: the check being worked on — named in the fail line when something throws */
let phase = 'setup';
/** STABILITY-1: the phase a throw came from — recorded before `finally` moves phase to CLEANUP */
let thrownPhase = null;
/** STABILITY-1 negative control — test-only, never in CI */
const FAULT = process.env.LOGO_UX1_FAULT || '';
if (FAULT && process.env.GITHUB_ACTIONS === 'true') { console.log('FAIL  setup — LOGO_UX1_FAULT is local-only (refused on GitHub Actions)'); process.exit(1); }
const faultAt = (p) => { if (FAULT === p) throw new Error(`negative control: injected throw in ${p}`); };
const step = (n, ok, info = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${info ? ' — ' + info : ''}`); };
/** LOGO-UX1-E2E-FLAKE: no data in the output — hosts, e-mail addresses and UUIDs are masked */
const maskText = (t) => String(t)
  .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
  .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[uuid]')
  .replace(/\b(?:https?|wss?|postgres(?:ql)?):\/\/[^\s/'"`]+/gi, (m) => `${m.split(':')[0]}://[host]`)
  .replace(/\b[a-z0-9.-]+\.supabase\.(?:co|com|in)\b/gi, '[host]');
/** the thrown value's code + masked message (≤ 200 chars) */
const errInfo = (e) => {
  const code = (e && (e.code || e.status || e.name)) || 'no-code';
  const msg = e && e.message ? e.message : e;
  return `code ${maskText(code).slice(0, 60)} · ${maskText(msg).slice(0, 200)}`;
};
/** a CLEANUP part that throws is reported (and fails the run) without skipping the parts after it */
const cleanupPart = async (part, fn) => {
  try { await fn(); } catch (e) { failed++; console.log(`FAIL  CLEANUP ${part} (threw) — ${errInfo(e)}`); }
};

const png = (w, h, noise = false) => {
  if (!noise) return sharp({ create: { width: w, height: h, channels: 4, background: { r: 29, g: 78, b: 216, alpha: 1 } } }).png().toBuffer();
  const raw = Buffer.alloc(w * h * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 2654435761) >>> 24; // deterministic noise: big PNGs
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
};
/** a PNG of about `bytes` bytes (uncompressed noise, then cropped to size) */
async function pngOfSize(bytes) {
  let side = Math.ceil(Math.sqrt(bytes / 3));
  let best = null;
  for (let i = 0; i < 12; i++) {
    const b = await png(side, side, true);
    if (!best || Math.abs(b.length - bytes) < Math.abs(best.length - bytes)) best = b;
    if (b.length >= bytes * 0.97 && b.length <= bytes * 1.01) return b;
    side = Math.max(300, Math.round(side * Math.sqrt(bytes / b.length)));
  }
  if (Math.abs(best.length - bytes) > bytes * 0.05) throw new Error(`fixture size: wanted ${bytes}, got ${best.length}`);
  return best;
}

async function main() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const files = {
    logo: await png(600, 400),
    svg: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><script>alert(1)</script><rect width="300" height="300"/></svg>'),
    original15: await pngOfSize(1.5 * 1024 * 1024),
    payload15: await pngOfSize(1.5 * 1024 * 1024),
    payload095: await pngOfSize(0.95 * 1024 * 1024),
  };
  console.log(`  fixtures: original ${(files.original15.length / 1048576).toFixed(2)} MB, payloads ${(files.payload15.length / 1048576).toFixed(2)} / ${(files.payload095.length / 1048576).toFixed(2)} MB`);
  const ssc = async () => {
    const r = await admin.from('conducting_orgs').select('logo_path, logo_alt, logo_updated_at').eq('slug', 'ssc').maybeSingle();
    if (r.error) console.log(`  WARN  SSC logo row read: ${errInfo(r.error)}`);
    return r.data;
  };
  const sscBefore = await ssc();
  let orgId = null;
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await qaBrowserLogin(ctx, 'qa-admin@courage-library.test', BASE);
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      window.__cls = 0;
      try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); } catch {}
      // test hook (this page only, set by the test): canvas.toBlob returns a given payload instead of the resized image
      // bytes of every Server Action body the page sends (FormData files + fields), read before it leaves the page
      window.__sent = [];
      const of = window.fetch;
      window.fetch = function (input, init) {
        const h = init && init.headers;
        const isAction = h && (h['Next-Action'] || h['next-action'] || (typeof h.get === 'function' && h.get('next-action')));
        if (isAction && init.body instanceof FormData) {
          let n = 0;
          for (const [, v] of init.body.entries()) n += typeof v === 'string' ? v.length : v.size;
          window.__sent.push(n);
        }
        return of.apply(this, arguments);
      };
      const orig = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (cb, type, q) {
        if (window.__forceBlob) return cb(window.__forceBlob);
        return orig.call(this, cb, type, q);
      };
    });
    // bytes of every Server Action request the browser actually sent (multipart bodies are not exposed as post data)
    const posts = [];
    page.on('request', (r) => { if (r.method() === 'POST' && r.headers()['next-action']) posts.push(r); });
    const sentLog = () => page.evaluate(() => window.__sent.slice());
    const axe = async () => { await page.addScriptTag({ content: AXE }); return page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${v.id}×${v.nodes.length}`)); };
    const shot = async (n) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `${n}.png`) }); } };
    const drawer = () => page.locator('dialog[data-studio-drawer][open]');
    const setFile = async (buf, name, type) => drawer().locator('[data-logo-input]').setInputFiles({ name, mimeType: type, buffer: buf });
    const dropFile = async (buf, name, type) => {
      const dt = await page.evaluateHandle(({ b64, name, type }) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const d = new DataTransfer();
        d.items.add(new File([bytes], name, { type }));
        return d;
      }, { b64: buf.toString('base64'), name, type });
      await drawer().locator('[data-logo-dropzone]').dispatchEvent('dragover', { dataTransfer: dt });
      await drawer().locator('[data-logo-dropzone]').dispatchEvent('drop', { dataTransfer: dt });
    };
    const forceBlob = (buf, type) => page.evaluate(({ b64, type }) => { window.__forceBlob = b64 ? new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type }) : null; }, { b64: buf ? buf.toString('base64') : null, type });
    const toast = () => page.locator('[role="status"]').filter({ hasText: /Logo saved|added with its logo|Logo removed/ }).first();
    /** waits for success (drawer closed + toast); on an inline error / timeout throws with what the drawer says */
    const saved = async () => {
      const r = await Promise.race([
        // success closes the drawer (a toast from an earlier save may still be showing, so the toast alone is no signal)
        page.locator('dialog[data-studio-drawer][open]').waitFor({ state: 'detached', timeout: 60000 }).then(() => toast().waitFor({ timeout: 10000 })).then(() => null),
        page.locator('dialog[open] [data-logo-error]').waitFor({ timeout: 60000 }).then(async () => `inline error: ${await page.locator('dialog[open] [data-logo-error]').textContent()}`),
      ]).catch(() => 'timeout');
      if (r) { await shot('fail-save'); throw new Error(`save did not succeed (${r}; boundary ${await boundary()})`); }
    };
    const boundary = () => page.locator('text=This page could not be loaded').count();
    /** STABILITY-1: the qa-syllabus-test row on /admin/exams?internal=1, or a named failure when the list did not load */
    const examRow = async (p) => {
      const row = p.locator('[data-exam-row="qa-syllabus-test"]');
      const which = await Promise.race([
        row.waitFor({ timeout: 45000 }).then(() => 'row'),
        p.locator('[data-exams-error]').waitFor({ timeout: 45000 }).then(() => 'load-failed'),
      ]).catch(() => 'timeout');
      if (which === 'load-failed') { phase = `${phase}-EXAMS-LIST-LOAD-FAILED`; throw new Error('the exams list failed to load (the page showed "The exams could not be loaded")'); }
      if (which === 'timeout') throw new Error('the qa-syllabus-test row did not appear within 45 s');
      return row;
    };
    /** STABILITY-1 root cause: the menu closes on any scroll — scroll it into view and let that scroll event fire first */
    const clickMenu = async (loc) => {
      await loc.scrollIntoViewIfNeeded({ timeout: 30000 });
      await loc.page().evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
      await loc.click({ timeout: 30000 });
    };

    phase = 'L-9a';
    // ADMIN-UX-3: the bodies grid is its own tab (Exams › Conducting bodies)
    await page.goto(`${BASE}/admin/exams/bodies`, { waitUntil: 'load', timeout: 180000 });
    await page.locator('[data-conducting-bodies]').scrollIntoViewIfNeeded();
    await shot('01-bodies-grid');
    await page.waitForTimeout(2000);
    const loadCls = await page.evaluate(() => window.__cls);
    const a0 = await axe();
    step('L-9a page: axe 0 serious/critical; layout shift on load < 0.1', a0.length === 0 && loadCls < 0.1, `${a0.join(' ')} cls ${loadCls}`);

    // ---- L-1 (preview) / L-2 / L-3 in the Add body drawer
    phase = 'L-1a';
    await page.locator('[data-add-body]').click();
    await drawer().waitFor();
    await drawer().getByLabel('Official name').fill(BODY);
    await dropFile(files.logo, 'logo.png', 'image/png');
    await drawer().locator('[data-logo-prepared]').waitFor({ timeout: 15000 });
    const sizes = await drawer().locator('[data-preview-placement] [data-exam-logo]').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
    const alt = await drawer().locator('[data-logo-alt]').inputValue();
    step('L-1a drag-and-drop → preview at hub / card / admin row (48 / 32 / 28); alt auto-filled', sizes.join() === '48,32,28' && alt === `${BODY} logo`, `${sizes} "${alt}"`);
    const a1 = await axe();
    step('L-9b drawer open: axe 0 serious/critical', a1.length === 0, a1.join(' '));
    await shot('02-add-body-preview');

    phase = 'L-2';
    const sent0 = posts.length;
    await setFile(files.svg, 'logo.svg', 'image/svg+xml');
    const svgMsg = await drawer().locator('[data-logo-file-error]').textContent({ timeout: 10000 });
    step('L-2 SVG refused inline; nothing sent', /Only PNG, JPG or WebP/.test(svgMsg || '') && posts.length === sent0, svgMsg);
    phase = 'L-3';
    await forceBlob(files.payload15, 'image/png');
    await setFile(files.logo, 'logo.png', 'image/png');
    const bigMsg = await drawer().locator('[data-logo-file-error]').textContent({ timeout: 10000 });
    await forceBlob(null);
    step('L-3 1.5 MB payload → "File is 1.5 MB; maximum is 1 MB. Resize to 512×512 and try again."; nothing sent', bigMsg === 'File is 1.5 MB; maximum is 1 MB. Resize to 512×512 and try again.' && posts.length === sent0 && (await drawer().locator('[data-logo-save]').isDisabled()), bigMsg);
    await shot('03-too-large');

    if (DRY) {
      step('DRY-RUN: no Server Action was sent', posts.length === 0, `${posts.length} sent`);
      return;
    }

    // ---- L-1 save (LOGO-UX1-FLAKE: explicit waits — the CI runner is slower than a desktop)
    phase = 'L-1b';
    await dropFile(files.logo, 'logo.png', 'image/png');
    await drawer().locator('[data-logo-prepared]').waitFor({ timeout: 45000 });
    await drawer().locator('[data-logo-save]').click({ timeout: 30000 });
    await saved();
    const created = (await admin.from('conducting_orgs').select('id, logo_path, logo_alt').eq('slug', SLUG).maybeSingle()).data;
    orgId = created && created.id;
    const card = page.locator(`[data-org="${SLUG}"]`);
    await card.locator('[data-logo-ok]').waitFor({ timeout: 45000 });
    step('L-1b Add body → body created WITH its logo; toast; card "Logo added"', Boolean(created && created.logo_path && created.logo_alt === `${BODY} logo`), JSON.stringify(created));
    phase = 'L-1c';
    const img = card.locator('img');
    await img.scrollIntoViewIfNeeded();
    await page.waitForFunction((sel) => { const i = document.querySelector(sel); return i && i.complete && i.naturalWidth > 0; }, `[data-org="${SLUG}"] img`, { timeout: 20000 }).catch(() => {});
    const nat = await img.evaluate(async (i) => {
      let status = 0;
      let type = '';
      try { const r = await fetch(i.src, { cache: 'no-store' }); status = r.status; type = r.headers.get('content-type') || ''; } catch (e) { status = -1; type = String(e && e.name); }
      const u = new URL(i.src);
      return { w: i.naturalWidth, src: u.origin === location.origin && /^\/media\/logos\/orgs\/[^/]+\/[0-9a-f]{64}-128\.webp$/.test(u.pathname), status, type };
    });
    step('L-1c the saved logo loads in the card as the sized 128 px copy from the same-origin /media/logos rewrite', l1cOk(nat), JSON.stringify(nat));
    await shot('04-body-added');

    // ---- L-4 replace with an oversize original (resized in the browser)
    phase = 'L-4';
    await card.locator('button').click();
    await drawer().waitFor();
    const before4 = posts.length;
    const sentBefore4 = (await sentLog()).length;
    await setFile(files.original15, 'big-original.png', 'image/png');
    const prepText = await drawer().locator('[data-logo-prepared]').textContent({ timeout: 20000 });
    await drawer().locator('[data-logo-save]').click();
    await saved();
    const sent4 = (await sentLog()).slice(sentBefore4);
    const r4 = (await admin.from('conducting_orgs').select('logo_path').eq('id', orgId).single()).data;
    const stored = r4 && (await admin.storage.from('org-logos').download(r4.logo_path)).data;
    const meta = stored ? await sharp(Buffer.from(await stored.arrayBuffer())).metadata() : {};
    step('L-4 oversize original (≈1.5 MB) resized in the browser → < 1 MB sent → saved as a 512×512 WebP; replaced', /original \d+ × \d+, 1\.\d MB/.test(prepText || '') && posts.length - before4 === 1 && sent4.length === 1 && sent4[0] > 0 && sent4[0] < 1024 * 1024 && r4.logo_path !== created.logo_path && meta.format === 'webp' && meta.width === 512, `${prepText} · sent ${sent4.map((b) => (b / 1024).toFixed(0) + ' KB')} · ${meta.format} ${meta.width}`);

    // ---- L-6 forced action failure (413 like production) → inline error, page intact
    phase = 'L-6';
    await card.locator('button').click();
    await drawer().waitFor();
    await page.route(`${BASE}/admin/exams/bodies`, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 413, contentType: 'text/plain', body: 'Body exceeded 1 MB limit' }) : route.continue()));
    await setFile(files.logo, 'logo.png', 'image/png');
    await drawer().locator('[data-logo-prepared]').waitFor();
    await drawer().locator('[data-logo-save]').click();
    const err6 = await drawer().locator('[data-logo-error]').textContent({ timeout: 30000 });
    await page.unroute(`${BASE}/admin/exams/bodies`);
    const r6 = (await admin.from('conducting_orgs').select('logo_path').eq('id', orgId).single()).data;
    step('L-6 the upload POST answered 413 → inline "nothing was changed"; drawer + page intact; no error boundary; row unchanged', /nothing was changed/.test(err6 || '') && (await boundary()) === 0 && (await drawer().count()) === 1 && r6.logo_path === r4.logo_path, err6);
    await shot('05-forced-413-inline');

    // ---- L-5 0.95 MB payload sent as-is (server validates; under the 2 MB body limit)
    phase = 'L-5';
    const before5 = posts.length;
    const sentBefore5 = (await sentLog()).length;
    const prev5 = await drawer().locator('[data-logo-prepared]').textContent();
    await forceBlob(files.payload095, 'image/png');
    await setFile(files.logo, 'logo.png', 'image/png');
    await page.waitForFunction((prev) => { const t = document.querySelector('dialog[open] [data-logo-prepared]'); return t && t.textContent !== prev; }, prev5, { timeout: 20000 });
    await forceBlob(null);
    await drawer().locator('[data-logo-save]').click();
    await saved();
    const sent5 = (await sentLog()).slice(sentBefore5);
    const r5 = (await admin.from('conducting_orgs').select('logo_path').eq('id', orgId).single()).data;
    step('L-5 0.95 MB payload accepted end to end (server sniffed, validated, re-encoded); the body limit no longer rejects it', posts.length - before5 === 1 && sent5.length === 1 && sent5[0] > 0.9 * 1024 * 1024 && r5.logo_path !== r4.logo_path && (await boundary()) === 0, `sent ${sent5.map((b) => (b / 1048576).toFixed(2) + ' MB')}`);

    // ---- L-7 remove (confirmed)
    phase = 'L-7';
    await card.locator('button').click();
    await drawer().waitFor();
    await drawer().getByRole('button', { name: 'Remove logo' }).click();
    await drawer().locator('[data-logo-remove-confirm]').click();
    await card.locator('[data-logo-missing]').waitFor({ timeout: 30000 });
    const r7 = (await admin.from('conducting_orgs').select('logo_path').eq('id', orgId).single()).data;
    step('L-7 remove (confirmed) → "Logo missing"; row cleared', r7.logo_path === null);
    await shot('06-removed');

    // ---- L-10 exam-level override on the internal QA exam only (LOGO-UX1-FLAKE: every wait / click explicit)
    phase = 'L-10';
    faultAt('L-10');
    if (FAULT === 'exams-list') await page.route(/\/admin\/exams\?internal=1$/, (r) => (r.request().method() === 'GET' ? r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><div role="alert" data-exams-error="">The exams could not be loaded. Reload the page to try again.</div>' }) : r.continue()));
    // ADMIN-UX-3: the QA exam is internal → listed only with ?internal=1; its logo flow sits in the row's ⋯ menu
    await page.goto(`${BASE}/admin/exams?internal=1`, { waitUntil: 'load', timeout: 180000 });
    const qaCard = await examRow(page);
    await qaCard.evaluate((el) => el.scrollIntoView({ block: 'center' }), undefined, { timeout: 30000 });
    const openAdvanced = async () => {
      await clickMenu(qaCard.locator('[data-exam-menu]'));
      await qaCard.locator('[data-exam-logo-advanced]').click({ timeout: 30000 });
    };
    await openAdvanced();
    await drawer().waitFor({ timeout: 30000 });
    const advTitle = await drawer().locator('h2').textContent({ timeout: 15000 });
    await dropFile(files.logo, 'exam-logo.png', 'image/png');
    await drawer().locator('[data-logo-prepared]').waitFor({ timeout: 45000 });
    await drawer().locator('[data-logo-save]').click({ timeout: 30000 });
    const examSaved = await Promise.race([
      page.locator('dialog[data-studio-drawer][open]').waitFor({ state: 'detached', timeout: 60000 }).then(() => true),
      page.locator('dialog[open] [data-logo-error]').waitFor({ timeout: 60000 }).then(() => false),
    ]).catch(() => false);
    const q1 = (await admin.from('exams').select('logo_override_path').eq('slug', 'qa-syllabus-test').single()).data;
    await qaCard.locator('[data-exam-logo]').first().waitFor({ timeout: 30000 }).catch(() => {});
    const rowShows = await qaCard.locator('[data-exam-logo]').count();
    await openAdvanced();
    await drawer().waitFor({ timeout: 30000 });
    await drawer().getByRole('button', { name: "Use the body's logo" }).click({ timeout: 30000 });
    await drawer().locator('[data-logo-remove-confirm]').click({ timeout: 30000 });
    await page.locator('dialog[data-studio-drawer][open]').waitFor({ state: 'detached', timeout: 60000 }).catch(() => {});
    const q2 = (await admin.from('exams').select('logo_override_path').eq('slug', 'qa-syllabus-test').single()).data;
    step('L-10 Advanced: exam-level override on the QA exam → saved, shown on its row, then "Use the body\'s logo" clears it', /Exam's own logo/.test(advTitle || '') && examSaved && Boolean(q1 && q1.logo_override_path) && rowShows >= 1 && q2 && q2.logo_override_path === null, `${advTitle} · saved ${examSaved} · row ${rowShows} · after ${q2 && q2.logo_override_path}`);
    await ctx.close();

    // ---- L-8 staff read-only
    phase = 'L-8';
    faultAt('L-8');
    const sctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await qaBrowserLogin(sctx, 'qa-staff@courage-library.test', BASE);
    const sp = await sctx.newPage();
    await sp.goto(`${BASE}/admin/exams/bodies`, { waitUntil: 'load', timeout: 180000 });
    const panel = sp.locator('[data-conducting-bodies]');
    await panel.waitFor({ timeout: 45000 });
    const staffButtons = await panel.locator('button').count();
    const staffCards = await panel.locator('li[data-org]').count();
    // ADMIN-UX-3: the staff ⋯ menu has no logo item
    await sp.goto(`${BASE}/admin/exams?internal=1`, { waitUntil: 'load', timeout: 180000 });
    // STABILITY-1: explicit wait; a load-failed exams page is named (examRow takes the page it checks)
    const staffRow = await examRow(sp);
    await clickMenu(staffRow.locator('[data-exam-menu]'));
    await staffRow.locator('[data-exam-guides]').waitFor({ timeout: 30000 });
    const staffAdvanced = await sp.locator('[data-exam-logo-advanced]').count();
    step('L-8 staff: cards shown read-only (no card buttons, no "Add body"); no "Advanced" logo controls in the ⋯ menu', staffCards > 0 && staffButtons === 0 && staffAdvanced === 0, `${staffCards} cards, ${staffButtons} buttons, ${staffAdvanced} logo items`);
    if (SHOTS) await sp.screenshot({ path: path.join(SHOTS, '07-staff-read-only.png') });
    await sctx.close();
  } catch (e) {
    thrownPhase = phase;
    throw e;
  } finally {
    phase = 'CLEANUP';
    // the fixture body + its stored files go, whatever happened; never another body
    await cleanupPart('fixture body', async () => {
      const { data: rows, error: rowsErr } = await admin.from('conducting_orgs').select('id, slug').like('slug', `qa-logo-fixture-${RUN}%`);
      if (rowsErr) console.log(`  WARN  fixture body lookup: ${errInfo(rowsErr)}`);
      for (const r of rows || []) {
        for (let i = 1; i <= 3; i++) {
          try {
            const { data: objs } = await admin.storage.from('org-logos').list(`orgs/${r.id}`);
            if (objs && objs.length) await admin.storage.from('org-logos').remove(objs.map((o) => `orgs/${r.id}/${o.name}`));
            const d = await admin.from('conducting_orgs').delete().eq('id', r.id);
            if (d.error) throw new Error(d.error.code || d.error.message);
            const still = (await admin.from('conducting_orgs').select('id').eq('id', r.id)).data || [];
            if (!still.length) break;
            throw new Error('row still present');
          } catch (e) {
            console.log(`  WARN  cleanup attempt ${i}: ${errInfo(e)}`);
            await new Promise((ok) => setTimeout(ok, 2000));
          }
        }
      }
      const left = (await admin.from('conducting_orgs').select('id').like('slug', `qa-logo-fixture-${RUN}%`)).data || [];
      step(`CLEANUP fixture body removed (${(rows || []).length} found)`, left.length === 0);
    });
    // the QA exam's override (L-10) never outlives the run
    await cleanupPart('QA exam override', async () => {
      const { data: qa } = await admin.from('exams').select('id, logo_override_path').eq('slug', 'qa-syllabus-test').maybeSingle();
      if (qa && qa.logo_override_path) {
        await admin.from('exams').update({ logo_override_sha256: null, logo_override_alt: null }).eq('id', qa.id);
        console.log('  WARN  cleared the QA exam override left by a failed L-10');
      }
      if (qa) {
        const { data: objs } = await admin.storage.from('org-logos').list(`exams/${qa.id}`);
        if (objs && objs.length) await admin.storage.from('org-logos').remove(objs.map((o) => `exams/${qa.id}/${o.name}`));
      }
    });
    await cleanupPart('SSC logo row', async () => {
      const sscAfter = await ssc();
      step("CLEANUP the owner's SSC logo row untouched", JSON.stringify(sscAfter) === JSON.stringify(sscBefore));
    });
    await cleanupPart('browser close', () => browser.close());
  }
}

main()
  .catch((e) => { failed++; console.log(`FAIL  ${thrownPhase || phase} (threw) — ${errInfo(e)}`); })
  .finally(() => { console.log(`\nLOGO-UX-1 E2E${DRY ? ' (dry run)' : ''}: ${failed ? `${failed} FAILED` : 'all passed'}`); process.exit(failed ? 1 : 0); });
