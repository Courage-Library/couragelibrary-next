#!/usr/bin/env node
/**
 * ICONS-1 (decision 132) — generates every site icon (tab, Google, app) from the ONE logo mark SVG in the logo suite
 * (public/brand/courage-library-logo-suite/svg/mark.svg: cyan #3EF3F1 → #1BDCF4 front, violet #4B00E6 back).
 * The mark is embedded unchanged (same paths, colours and gradient), scaled UNIFORMLY into a square box (never
 * recoloured, stretched or shadowed); only the white background tile is added around it.
 *
 *   tab icons    favicon.svg, favicon-16.png, favicon-32.png, favicon.ico (16 + 32 + 48)
 *                → white ROUNDED tile (radius 22 % of the size), no border, 14 % padding on each side
 *   Google       favicon-48.png, favicon-96.png, favicon-144.png
 *                → SOLID white square, edge to edge, no rounding, 18 % padding, no alpha channel (Google crops a circle)
 *   app icons    apple-touch-icon-180.png, icon-192.png, icon-512.png → solid white full square, 18 % padding
 *                icon-512-maskable.png → solid white, the mark inside the 80 % safe-zone circle (22 % padding)
 *
 * Output: public/icons/ ; plus the byte-identical root copies public/favicon.ico and public/apple-touch-icon.png
 * (browsers and crawlers ask for those two paths without reading the page). The old transparent files in the logo
 * suite stay (brand asset) — they are just no longer linked. Gate: scripts/test_icons1.cjs.
 *
 * Usage: node scripts/brand/generate-site-icons.cjs
 */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ROOT = path.resolve(__dirname, '..', '..');
const MARK_SVG = path.join(ROOT, 'public/brand/courage-library-logo-suite/svg/mark.svg');
const OUT_DIR = path.join(ROOT, 'public/icons');

/** The spec (decision 132): padding = share of the size on EACH side; radius = share of the size (0 = square). */
const SPEC = {
  tab: { padding: 0.14, radius: 0.22 },
  google: { padding: 0.18, radius: 0 },
  app: { padding: 0.18, radius: 0 },
  // maskable: the safe zone is a centred circle of diameter 80 %; a square box of side s fits when s·√2 ≤ 0.8 → s ≤ 56.6 %
  maskable: { padding: 0.22, radius: 0 },
};

const PNGS = [
  ['favicon-16.png', 16, 'tab'],
  ['favicon-32.png', 32, 'tab'],
  ['favicon-48.png', 48, 'google'],
  ['favicon-96.png', 96, 'google'],
  ['favicon-144.png', 144, 'google'],
  ['apple-touch-icon-180.png', 180, 'app'],
  ['icon-192.png', 192, 'app'],
  ['icon-512.png', 512, 'app'],
  ['icon-512-maskable.png', 512, 'maskable'],
];
const ICO_SIZES = [16, 32, 48]; // tab style

/** The mark's own drawing: its <defs> + <g>, read from the suite file and validated (fails loudly when it changed). */
function readMark() {
  const svg = fs.readFileSync(MARK_SVG, 'utf8').trim();
  const m = svg.match(/^<svg [^>]*viewBox="0 0 512 512"[^>]*>([\s\S]*)<\/svg>$/);
  if (!m) throw new Error('mark.svg: expected one <svg viewBox="0 0 512 512"> root');
  const inner = m[1];
  for (const c of ['#3EF3F1', '#1BDCF4', '#4B00E6']) if (!inner.includes(c)) throw new Error(`mark.svg: brand colour ${c} missing`);
  if (/filter|feDropShadow|opacity/i.test(inner)) throw new Error('mark.svg: unexpected effect (filter / opacity)');
  return inner;
}

/** One icon as SVG text. The mark keeps its 1:1 aspect (nested viewBox, xMidYMid meet). */
function iconSvg(size, { padding, radius }, mark) {
  const p = +(size * padding).toFixed(3);
  const box = +(size - 2 * p).toFixed(3);
  const rx = radius ? ` rx="${+(size * radius).toFixed(3)}"` : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<rect width="${size}" height="${size}"${rx} fill="#FFFFFF"/>` +
    `<svg x="${p}" y="${p}" width="${box}" height="${box}" viewBox="0 0 512 512" preserveAspectRatio="xMidYMid meet">${mark}</svg>` +
    `</svg>\n`
  );
}

async function png(size, style, mark) {
  // rendered at 4× then downscaled (clean edges at 16 px); square styles lose the alpha channel entirely
  const big = sharp(Buffer.from(iconSvg(size * 4, SPEC[style], mark)), { density: 72 * 4 }).resize(size, size, { kernel: 'lanczos3' });
  const out = SPEC[style].radius ? big.png({ compressionLevel: 9 }) : big.flatten({ background: '#FFFFFF' }).removeAlpha().png({ compressionLevel: 9 });
  return out.toBuffer();
}

/** ICO with PNG entries (supported by every current browser and Windows Vista+). */
function ico(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const dir = Buffer.alloc(16 * entries.length);
  let offset = 6 + dir.length;
  entries.forEach(({ size, data }, i) => {
    const o = i * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, o);
    dir.writeUInt8(size >= 256 ? 0 : size, o + 1);
    dir.writeUInt8(0, o + 2);
    dir.writeUInt8(0, o + 3);
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(data.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += data.length;
  });
  return Buffer.concat([header, dir, ...entries.map((e) => e.data)]);
}

async function main() {
  const mark = readMark();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const write = (name, buf) => {
    fs.writeFileSync(path.join(OUT_DIR, name), buf);
    console.log(`  ${name.padEnd(26)} ${buf.length} B`);
  };
  write('favicon.svg', Buffer.from(iconSvg(64, SPEC.tab, mark)));
  for (const [name, size, style] of PNGS) write(name, await png(size, style, mark));
  write('favicon.ico', ico(await Promise.all(ICO_SIZES.map(async (size) => ({ size, data: await png(size, 'tab', mark) })))));
  // root copies (byte-identical): /favicon.ico and /apple-touch-icon.png
  fs.copyFileSync(path.join(OUT_DIR, 'favicon.ico'), path.join(ROOT, 'public/favicon.ico'));
  fs.copyFileSync(path.join(OUT_DIR, 'apple-touch-icon-180.png'), path.join(ROOT, 'public/apple-touch-icon.png'));
  console.log('  + public/favicon.ico, public/apple-touch-icon.png (copies)');
}

module.exports = { SPEC, PNGS, ICO_SIZES, iconSvg, readMark };

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
