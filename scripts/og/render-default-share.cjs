#!/usr/bin/env node
/**
 * OG-IMAGE-1 — renders the site's DEFAULT share image (Open Graph + Twitter, 1200 × 630) into
 * public/og/default-share.png, served by app/opengraph-image.tsx (and app/twitter-image.tsx).
 *
 * Why a real browser and not next/og: the owner-approved design (B1 · Sharper product proof) uses the site's own
 * Poppins 700 and Inter 600, and the site ships them only as woff2 (app/fonts; Inter is a variable font). next/og
 * (satori) reads neither woff2 nor variable-font weights. Chromium renders the exact files the pages use.
 *
 * Offline: no network (fonts + logo are inlined as data URLs). The copy comes from content/share.ts (one source).
 * Writes the PNG and scripts/og/default-share.lock.json (sha256 of the inputs and of the PNG); the gate
 * scripts/test_og_image1.cjs fails when an input changed without a fresh render.
 *   node scripts/og/render-default-share.cjs              → render + write PNG + lock
 *   node scripts/og/render-default-share.cjs --out=<png>  → render to another file only (preview; no lock written)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..', '..');
const PNG_REL = 'public/og/default-share.png';
const LOCK_REL = 'scripts/og/default-share.lock.json';
/** every input of the picture; text files are hashed with LF line ends (a Windows checkout gives the same hash) */
const INPUTS = ['content/share.ts', 'scripts/og/render-default-share.cjs', 'app/fonts/poppins-700-latin.woff2', 'app/fonts/inter-latin.woff2', 'public/images/logo.png'];
const W = 1200;
const H = 630;

function inputsHash() {
  const h = crypto.createHash('sha256');
  for (const rel of INPUTS) {
    const buf = fs.readFileSync(path.join(ROOT, rel));
    h.update(rel + '\0');
    h.update(/\.(ts|cjs)$/.test(rel) ? Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n')) : buf);
  }
  return h.digest('hex');
}

function loadShare() {
  const src = fs.readFileSync(path.join(ROOT, 'content/share.ts'), 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const m = { exports: {} };
  new Function('module', 'exports', 'require', js)(m, m.exports, require);
  return m.exports.DEFAULT_SHARE;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const dataUrl = (rel, type) => `data:${type};base64,${fs.readFileSync(path.join(ROOT, rel)).toString('base64')}`;

function html(S) {
  const c = S.card;
  // the arrow (U+2192) is not in the Latin subsets the site ships: drawn as a small SVG, the text keeps the copy
  const cta = c.cta.replace(/\s*→\s*$/, '');
  const arrow = /→\s*$/.test(c.cta)
    ? '<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h11M10.5 5l5 5-5 5" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    : '';
  const rows = c.rows
    .map(
      (r) => `<div class="row"><div class="rt"><span>${esc(r.topic)}</span><b class="${r.weak ? 'weak' : ''}">${r.pct}%</b></div>` +
        `<div class="track"><div class="fill ${r.weak ? 'weak' : ''}" style="width:${r.pct}%"></div></div></div>`,
    )
    .join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@font-face{font-family:"Poppins";font-weight:700;font-style:normal;src:url(${dataUrl('app/fonts/poppins-700-latin.woff2', 'font/woff2')}) format("woff2")}
@font-face{font-family:"Inter";font-weight:100 900;font-style:normal;src:url(${dataUrl('app/fonts/inter-latin.woff2', 'font/woff2')}) format("woff2")}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${W}px;height:${H}px;overflow:hidden;background:#fff;-webkit-font-smoothing:antialiased}
.wrap{display:flex;width:${W}px;height:${H}px}
.left{width:52%;height:100%;background:#fff;padding:52px 56px 50px 64px;display:flex;flex-direction:column}
.brand{display:flex;align-items:center;gap:14px}
.tile{width:56px;height:56px;border-radius:15px;background:#eef1ff;display:flex;align-items:center;justify-content:center}
.tile img{width:38px;height:38px}
.name{font:700 26px/1 "Poppins";color:#10195c;letter-spacing:-0.2px}
.copy{margin-top:auto;margin-bottom:auto;padding-top:8px}
h1{font:700 74px/1.04 "Poppins";color:#10195c;letter-spacing:-1.6px}
.sub{margin-top:20px;font:600 30px/1.2 "Inter";color:#4a5cf5;letter-spacing:-0.3px}
.pill{align-self:flex-start;border:2px solid #c9d0fd;border-radius:999px;padding:11px 22px;font:600 19px/1 "Inter";color:#2c3ac2}
.right{position:relative;width:48%;height:100%;overflow:hidden;background:linear-gradient(150deg,#4a5cf5 0%,#2c3ac2 100%);display:flex;align-items:center;justify-content:center}
.ring{position:absolute;top:-170px;right:-150px;width:420px;height:420px;border-radius:50%;border:46px solid rgba(255,255,255,.09)}
.card{position:relative;width:418px;background:#fff;border-radius:26px;padding:30px 32px 30px;transform:rotate(-2deg);box-shadow:0 34px 70px rgba(10,18,90,.38),0 8px 18px rgba(10,18,90,.18)}
.label{font:600 16px/1 "Inter";color:#6b7280;letter-spacing:.1px}
.score{margin-top:10px;font:700 54px/1 "Poppins";color:#10195c;letter-spacing:-1px}
.chip{display:inline-block;margin-top:14px;background:#fde8e8;color:#c0262d;border-radius:999px;padding:7px 13px;font:600 15px/1 "Inter"}
.rows{margin-top:20px;display:flex;flex-direction:column;gap:13px}
.rt{display:flex;justify-content:space-between;font:600 17px/1 "Inter";color:#1f2433}
.rt b{font-weight:600;color:#2c3ac2}.rt b.weak{color:#c0262d}
.track{margin-top:7px;height:9px;border-radius:9px;background:#edf0f7;overflow:hidden}
.fill{height:100%;border-radius:9px;background:#4a5cf5}.fill.weak{background:#e5484d}
.cta{margin-top:22px;display:flex;align-items:center;justify-content:center;gap:8px;background:#4a5cf5;color:#fff;border-radius:999px;padding:14px 18px;font:600 18px/1 "Inter"}
</style></head><body><div class="wrap">
<div class="left">
  <div class="brand"><div class="tile"><img src="${dataUrl('public/images/logo.png', 'image/png')}" alt=""></div><div class="name">${esc(c.brand)}</div></div>
  <div class="copy"><h1>${c.headline.map(esc).join('<br>')}</h1><div class="sub">${esc(c.subline)}</div></div>
  <div class="pill">${esc(c.pill)}</div>
</div>
<div class="right"><div class="ring"></div>
  <div class="card">
    <div class="label">${esc(c.resultLabel)}</div>
    <div class="score">${esc(c.score)}</div>
    <div class="chip">${esc(c.weakChip)}</div>
    <div class="rows">${rows}</div>
    <div class="cta"><span>${esc(cta)}</span>${arrow}</div>
  </div>
</div>
</div></body></html>`;
}

async function launch() {
  const { chromium } = require('playwright');
  const tries = [{}, { channel: 'chrome' }, { channel: 'msedge' }];
  let last;
  for (const t of tries) {
    try {
      return await chromium.launch({ headless: true, ...t });
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

async function main() {
  const outArg = process.argv.find((a) => a.startsWith('--out='));
  const out = outArg ? path.resolve(outArg.slice(6)) : path.join(ROOT, PNG_REL);
  const S = loadShare();
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    await page.setContent(html(S), { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    const fontsOk = await page.evaluate(() => document.fonts.check('700 20px "Poppins"') && document.fonts.check('600 20px "Inter"') && [...document.fonts].every((f) => f.status === 'loaded'));
    if (!fontsOk) throw new Error('OG_FONTS_NOT_LOADED');
    const raw = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: W, height: H } });
    const sharp = require('sharp');
    const png = await sharp(raw).png({ compressionLevel: 9, adaptiveFiltering: true, palette: true, quality: 95, colours: 256, dither: 0.6 }).toBuffer();
    const meta = await sharp(png).metadata();
    if (meta.width !== W || meta.height !== H) throw new Error(`OG_SIZE ${meta.width}x${meta.height}`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, png);
    if (!outArg) {
      const lock = { png: PNG_REL, width: W, height: H, bytes: png.length, pngSha256: crypto.createHash('sha256').update(png).digest('hex'), inputs: INPUTS, inputsSha256: inputsHash() };
      fs.writeFileSync(path.join(ROOT, LOCK_REL), JSON.stringify(lock, null, 2) + '\n');
    }
    console.log(`OG-IMAGE-1: wrote ${path.relative(ROOT, out)} (${W}×${H}, ${png.length} bytes, raw ${raw.length})`);
  } finally {
    await browser.close();
  }
}

module.exports = { inputsHash, INPUTS, PNG_REL, LOCK_REL };
if (require.main === module) {
  main().catch((e) => {
    console.error(`OG-IMAGE-1 render failed: ${e && e.message ? e.message.split('\n')[0] : e}`);
    process.exit(1);
  });
}
