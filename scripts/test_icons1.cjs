#!/usr/bin/env node
/**
 * ICONS-1 + OG-IMAGE-CACHE-BUST gate (decision 132). Offline (no network, no DB).
 *   I-1 every linked icon (page <head> EN + /hi, web manifest) exists; PNG sizes are exactly the stated ones;
 *       favicon.ico holds 16 + 32 + 48; nothing links the old transparent logo-suite favicons; root copies byte-identical
 *   I-2 Google 48 / 96 / 144 and app icons (180 / 192 / 512 / maskable): NO transparent pixel, square white background
 *   I-3 tab 16 / 32: rounded white tile (transparent corners, white edge middles); mark padding ≈ spec for every icon;
 *       maskable: every mark pixel inside the 80 % safe-zone circle
 *   I-4 generated, not hand-made: public/icons/favicon.svg = the generator's output from the suite mark.svg (exact
 *       text), the mark embedded unchanged (same paths + colours, uniform scale)
 *   I-5 og:image / twitter:image carry ?v=<OG_VERSION> (default, /hi, exam / category card); an image on another
 *       host is unchanged; one constant in lib/seo/og-version.ts
 *   I-6 negative controls: each broken variant is caught
 * Run: node scripts/test_icons1.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const sharp = require('sharp');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const pub = (u) => path.join(ROOT, 'public', u.split('?')[0]);
let passed = 0;
let failed = 0;
const results = [];
async function test(name, fn) {
  try {
    const info = await fn();
    passed++;
    results.push(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    results.push(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 1200)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

function loadTs(rel, src, stubs = {}) {
  const file = path.join(ROOT, rel);
  const js = ts.transpileModule(src ?? read(rel), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m.require = (id) => {
    if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
    let t = null;
    if (id.startsWith('@/')) t = id.slice(2);
    else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
    if (t !== null) {
      const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
      if (!cand) throw new Error(`unresolved ${id}`);
      return loadTs(cand, undefined, stubs);
    }
    return require(id);
  };
  m._compile(js, file);
  return m.exports;
}
const STUBS = { 'server-only': {}, 'next/cache': { unstable_cache: (f) => f }, '@/lib/supabase/server': { createPublicServerSupabaseClient: () => ({}) } };

const GOOGLE = ['/icons/favicon-48.png', '/icons/favicon-96.png', '/icons/favicon-144.png'];
const APP = ['/icons/apple-touch-icon-180.png', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-512-maskable.png'];
const TAB = ['/icons/favicon-16.png', '/icons/favicon-32.png'];

/** raw RGBA pixels of a PNG (an image without alpha gets alpha 255) */
async function rgba(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height, px: (x, y) => data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4) };
}
/** bounding box of the mark: pixels that are opaque and clearly not white */
function markBox(img) {
  let x0 = img.w, y0 = img.h, x1 = -1, y1 = -1;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      const [r, g, b, a] = img.px(x, y);
      if (a > 128 && Math.min(r, g, b) < 200) {
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      }
    }
  return { x0, y0, x1, y1 };
}

// ---------------------------------------------------------------- I-1
async function linkedIcons(I) {
  const why = [];
  const links = [...I.SITE_ICONS.icon.map((i) => [i.url, i.sizes]), [I.SITE_ICONS.apple.url, I.SITE_ICONS.apple.sizes], ...I.MANIFEST_ICONS.map((i) => [i.src, i.sizes])];
  for (const [u, sizes] of links) {
    if (/courage-library-logo-suite\/(favicon|app)\//.test(u)) why.push(`${u}: an old transparent suite icon is still linked`);
    if (!fs.existsSync(pub(u))) { why.push(`missing public${u}`); continue; }
    if (/\.png$/.test(u)) {
      const m = await sharp(pub(u)).metadata();
      if (`${m.width}x${m.height}` !== sizes) why.push(`${u} is ${m.width}x${m.height}, says ${sizes}`);
    }
  }
  const need = ['/icons/favicon.svg', '/favicon.ico', ...TAB, ...GOOGLE];
  for (const n of need) if (!I.SITE_ICONS.icon.some((i) => i.url === n)) why.push(`<head> does not link ${n}`);
  if (I.SITE_ICONS.apple.url !== '/icons/apple-touch-icon-180.png') why.push('apple-touch-icon');
  const man = I.MANIFEST_ICONS.map((i) => `${i.src}|${i.purpose}`).sort().join();
  if (man !== ['/icons/icon-192.png|any', '/icons/icon-512.png|any', '/icons/icon-512-maskable.png|maskable'].sort().join()) why.push(`manifest icons ${man}`);
  return why;
}
function icoSizes(buf) {
  if (buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) return null;
  const n = buf.readUInt16LE(4);
  return Array.from({ length: n }, (_, i) => buf.readUInt8(6 + i * 16) || 256);
}

// ---------------------------------------------------------------- I-2
async function noTransparency(files, load = rgba) {
  const why = [];
  for (const f of files) {
    const img = await load(pub(f));
    let t = 0;
    for (let i = 3; i < img.data.length; i += 4) if (img.data[i] !== 255) t++;
    if (t) why.push(`${f}: ${t} transparent pixel(s)`);
    for (const [x, y] of [[0, 0], [img.w - 1, 0], [0, img.h - 1], [img.w - 1, img.h - 1]]) {
      const [r, g, b] = img.px(x, y);
      if (r !== 255 || g !== 255 || b !== 255) { why.push(`${f}: corner (${x},${y}) not white`); break; }
    }
  }
  return why;
}

// ---------------------------------------------------------------- I-3
async function geometry(G) {
  const why = [];
  const pads = [];
  const check = async (f, padding) => {
    const img = await rgba(pub(f));
    const b = markBox(img);
    const side = Math.max(b.x1 - b.x0 + 1, b.y1 - b.y0 + 1);
    const want = img.w * (1 - 2 * padding);
    const tol = Math.max(1.5, img.w * 0.03);
    if (Math.abs(side - want) > tol) why.push(`${f}: mark ${side}px, want ≈ ${want.toFixed(1)} (padding ${padding})`);
    const cx = (b.x0 + b.x1 + 1) / 2, cy = (b.y0 + b.y1 + 1) / 2;
    if (Math.abs(cx - img.w / 2) > tol || Math.abs(cy - img.h / 2) > tol) why.push(`${f}: mark not centred`);
    pads.push(`${path.basename(f)} ${(((img.w - side) / 2 / img.w) * 100).toFixed(0)}%`);
    return img;
  };
  for (const f of TAB) {
    const img = await check(f, G.SPEC.tab.padding);
    if (img.px(0, 0)[3] > 40) why.push(`${f}: corner not transparent (rounded tile)`);
    const [r, g, b, a] = img.px(Math.floor(img.w / 2), 0);
    if (a < 250 || Math.min(r, g, b) < 250) why.push(`${f}: tile edge not white`);
  }
  for (const f of GOOGLE) await check(f, G.SPEC.google.padding);
  for (const f of APP.slice(0, 3)) await check(f, G.SPEC.app.padding);
  const mk = await rgba(pub('/icons/icon-512-maskable.png'));
  const r = mk.w * 0.4;
  let out = 0;
  for (let y = 0; y < mk.h; y++)
    for (let x = 0; x < mk.w; x++) {
      const [R, Gr, B] = mk.px(x, y);
      if (Math.min(R, Gr, B) < 245 && Math.hypot(x + 0.5 - mk.w / 2, y + 0.5 - mk.h / 2) > r) out++;
    }
  if (out) why.push(`maskable: ${out} mark pixel(s) outside the 80 % safe zone`);
  return { why, pads };
}

// ---------------------------------------------------------------- I-4
function generated(G, svgText) {
  const why = [];
  const mark = G.readMark();
  if (svgText !== G.iconSvg(64, G.SPEC.tab, mark)) why.push('public/icons/favicon.svg differs from the generator output (regenerate: node scripts/brand/generate-site-icons.cjs)');
  const suite = read('public/brand/courage-library-logo-suite/svg/mark.svg');
  for (const p of suite.match(/<path [^>]*\/>/g) || []) if (!svgText.includes(p)) why.push(`mark path changed: ${p.slice(0, 60)}`);
  if (!/preserveAspectRatio="xMidYMid meet"/.test(svgText)) why.push('mark not scaled uniformly');
  const inner = svgText.match(/<svg x="[\d.]+" y="[\d.]+" width="([\d.]+)" height="([\d.]+)" viewBox="0 0 512 512"/);
  if (!inner || inner[1] !== inner[2]) why.push('mark box not square');
  if (/filter|shadow|opacity|stroke="#(?!4B00E6)/i.test(svgText)) why.push('effect / recolour in favicon.svg');
  return why;
}

// ---------------------------------------------------------------- I-5
function ogUrls(M, L, EN, HI, OGV) {
  const why = [];
  const v = `?v=${OGV.OG_VERSION}`;
  if (!/^[a-z0-9]+$/.test(OGV.OG_VERSION)) why.push('OG_VERSION must be a short token');
  const pages = {
    default: M.constructMetadata(),
    titled: M.constructMetadata({ title: 'Indian Polity', canonicalUrl: '/learn/x' }),
    exam: M.constructMetadata({ title: 'SSC', ogImage: '/exams/ssc/opengraph-image' }),
    en: L.landingMetadata(EN),
    hi: L.landingMetadata(HI),
  };
  for (const [k, md] of Object.entries(pages)) {
    const og = md.openGraph.images[0].url;
    const tw = md.twitter.images[0];
    if (!og.endsWith(v)) why.push(`${k}: og:image ${og} has no ${v}`);
    if (!tw.endsWith(v)) why.push(`${k}: twitter:image ${tw} has no ${v}`);
  }
  if (!pages.exam.openGraph.images[0].url.endsWith(`/exams/ssc/opengraph-image${v}`)) why.push('exam card lost its own image');
  const ext = M.constructMetadata({ ogImage: 'https://img.example/a.jpg' }).openGraph.images[0].url;
  if (ext !== 'https://img.example/a.jpg') why.push(`another host's image changed: ${ext}`);
  return why;
}

(async () => {
  const I = loadTs('lib/seo/brand-icons.ts');
  const G = require('./brand/generate-site-icons.cjs');
  const OGV = loadTs('lib/seo/og-version.ts');
  const M = loadTs('lib/seo/metadata.ts', undefined, STUBS);
  const L = loadTs('lib/landing/landing-page-data.ts', undefined, STUBS);
  const EN = loadTs('content/landing-page/en.ts');
  const HI = loadTs('content/landing-page/hi.ts');
  const pickCopy = (mod) => Object.values(mod).find((x) => x && x.meta && x.lang);
  const EN_COPY = pickCopy(EN);
  const HI_COPY = pickCopy(HI);
  const SVG = read('public/icons/favicon.svg');

  await test('I-1 every linked icon exists with its exact size; favicon.ico = 16 + 32 + 48; no old transparent link; root copies identical', async () => {
    const why = await linkedIcons(I);
    const ico = icoSizes(fs.readFileSync(pub('/icons/favicon.ico')));
    if (JSON.stringify(ico) !== '[16,32,48]') why.push(`favicon.ico sizes ${JSON.stringify(ico)}`);
    for (const [a, b] of [['/favicon.ico', '/icons/favicon.ico'], ['/apple-touch-icon.png', '/icons/apple-touch-icon-180.png']]) if (!fs.readFileSync(pub(a)).equals(fs.readFileSync(pub(b)))) why.push(`public${a} differs from public${b}`);
    for (const f of ['favicon/favicon.svg', 'favicon/favicon.ico', 'app/icon-512.png']) if (!fs.existsSync(pub(`/brand/courage-library-logo-suite/${f}`))) why.push(`suite file removed: ${f} (keep the brand asset)`);
    assert(why.length === 0, why.join('; '));
    return `${I.SITE_ICONS.icon.length} head icons + apple + ${I.MANIFEST_ICONS.length} manifest`;
  });
  await test('I-2 Google 48 / 96 / 144 + app icons: no transparent pixel, white corners', async () => {
    const why = await noTransparency([...GOOGLE, ...APP]);
    assert(why.length === 0, why.join('; '));
    return `${GOOGLE.length + APP.length} files`;
  });
  await test('I-3 geometry: rounded white tab tile; mark padding ≈ spec (tab 14 %, Google / app 18 %); maskable inside the 80 % safe zone', async () => {
    const { why, pads } = await geometry(G);
    assert(why.length === 0, why.join('; '));
    return pads.join(', ');
  });
  await test('I-4 generated from the suite mark.svg by the committed script (exact favicon.svg; mark unchanged, uniform scale)', () => {
    const why = generated(G, SVG);
    assert(why.length === 0, why.join('; '));
  });
  await test('I-5 og:image / twitter:image carry ?v=OG_VERSION (default, titled, exam card, EN home, /hi); other hosts unchanged', () => {
    assert(EN_COPY && HI_COPY && EN_COPY.lang === 'en' && HI_COPY.lang === 'hi', 'landing copy not found');
    const why = ogUrls(M, L, EN_COPY, HI_COPY, OGV);
    assert(why.length === 0, why.join('; '));
    return `v=${OGV.OG_VERSION}`;
  });
  await test('I-6 negative controls: each broken variant is caught', async () => {
    const caught = [];
    const expect = async (label, fn) => {
      const why = await fn();
      if (!why.length) throw new Error(`not caught: ${label}`);
      caught.push(label);
    };
    await expect('an old transparent suite favicon linked', () => linkedIcons({ ...I, SITE_ICONS: { ...I.SITE_ICONS, icon: [...I.SITE_ICONS.icon, { url: '/brand/courage-library-logo-suite/favicon/favicon-32.png', sizes: '32x32' }] } }));
    await expect('a linked icon that does not exist', () => linkedIcons({ ...I, SITE_ICONS: { ...I.SITE_ICONS, apple: { ...I.SITE_ICONS.apple, url: '/icons/apple-999.png' } } }));
    await expect('a wrong stated size', () => linkedIcons({ ...I, MANIFEST_ICONS: I.MANIFEST_ICONS.map((i) => (i.src.endsWith('icon-192.png') ? { ...i, sizes: '180x180' } : i)) }));
    await expect('the 96 px Google icon not linked', () => linkedIcons({ ...I, SITE_ICONS: { ...I.SITE_ICONS, icon: I.SITE_ICONS.icon.filter((i) => !i.url.endsWith('-96.png')) } }));
    await expect('no maskable icon', () => linkedIcons({ ...I, MANIFEST_ICONS: I.MANIFEST_ICONS.filter((i) => i.purpose !== 'maskable') }));
    await expect('a Google icon with a transparent pixel', () => noTransparency(['/icons/favicon-48.png'], async (f) => { const img = await rgba(f); img.data[3] = 0; return img; }));
    await expect('a transparent tab icon used as a Google icon', () => noTransparency(['/icons/favicon-32.png']));
    await expect('favicon.svg edited by hand', async () => generated(G, SVG.replace('#FFFFFF', '#FFFFFE')));
    await expect('the mark recoloured', async () => generated(G, SVG.replace(/#4B00E6/g, '#5500EE')));
    await expect('the mark stretched', async () => generated(G, SVG.replace('preserveAspectRatio="xMidYMid meet"', 'preserveAspectRatio="none"')));
    const metaSrc = read('lib/seo/metadata.ts');
    const M0 = loadTs('lib/seo/metadata.ts', metaSrc.replace(/versionedOgImage\((.*), siteConfig\.url\);/, '$1;'), STUBS);
    await expect('og:image without ?v=', async () => ogUrls(M0, L, EN_COPY, HI_COPY, OGV));
    await expect('an empty OG version', async () => ogUrls(M, L, EN_COPY, HI_COPY, { OG_VERSION: '' }));
    return `${caught.length} variants caught`;
  });

  console.log(results.join('\n'));
  console.log(`\nICONS-1: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
