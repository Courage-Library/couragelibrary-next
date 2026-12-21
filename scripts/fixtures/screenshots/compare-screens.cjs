#!/usr/bin/env node
/**
 * DESIGN-V2-1 P1 admin zero-pixel proof — compares the before / after shots of the ADMIN targets (targets.cjs, admin: true)
 * pixel by pixel and fails on any changed pixel outside the [data-student-preview] boxes (owner answer 3: the 3 student
 * previews inside the admin show the new look). Also writes a side-by-side contact sheet for the student targets.
 *   node scripts/fixtures/screenshots/compare-screens.cjs [--out <dir>] [--set p2]   (p1 = the default set; another set
 *   reads <set>-before / <set>-after and writes <set>-sheets, element crops (-el.png) side by side too)
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const OUT = path.resolve(arg('out', path.join(os.tmpdir(), 'cl-design-v2-screens')));
const PROJECT = path.resolve(__dirname, '../../..');
const sharp = require(require.resolve('sharp', { paths: [PROJECT] }));
const SET = arg('set', 'p1');
const all = require(path.join(__dirname, 'targets.cjs'));
const targets = SET === 'p1' ? all : all.sets[SET];
const D = (k) => (SET === 'p1' ? k : `${SET}-${k}`);

const inBox = (x, y, boxes) => boxes.some((b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h);
const boxesOf = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).boxes || [] : []);

(async () => {
  const lines = [];
  let fail = 0;
  for (const t of targets.pages.filter((p) => p.admin)) {
    for (const vp of ['phone', 'desktop']) {
      const a = path.join(OUT, D('before'), `${t.name}-${vp}.png`);
      const b = path.join(OUT, D('after'), `${t.name}-${vp}.png`);
      if (!fs.existsSync(a) || !fs.existsSync(b)) {
        fail++;
        lines.push(`FAIL ${t.name}-${vp}: missing shot`);
        continue;
      }
      const [ia, ib] = await Promise.all([a, b].map((f) => sharp(f).ensureAlpha().raw().toBuffer({ resolveWithObject: true })));
      if (ia.info.width !== ib.info.width || ia.info.height !== ib.info.height) {
        fail++;
        lines.push(`FAIL ${t.name}-${vp}: size ${ia.info.width}×${ia.info.height} → ${ib.info.width}×${ib.info.height}`);
        continue;
      }
      const boxes = [...boxesOf(a.replace(/\.png$/, '.boxes.json')), ...boxesOf(b.replace(/\.png$/, '.boxes.json'))];
      const { width, height } = ia.info;
      let changed = 0;
      let masked = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          if (ia.data[i] !== ib.data[i] || ia.data[i + 1] !== ib.data[i + 1] || ia.data[i + 2] !== ib.data[i + 2] || ia.data[i + 3] !== ib.data[i + 3]) {
            if (inBox(x, y, boxes)) masked++;
            else changed++;
          }
        }
      }
      if (changed) fail++;
      lines.push(`${changed ? 'FAIL' : 'PASS'} ${t.name}-${vp}: ${changed} changed pixels outside the student previews${boxes.length ? ` (${masked} inside ${boxes.length} preview box(es), allowed)` : ''}`);
    }
  }
  // contact sheets (before | after) for the student targets, for the owner
  const sheets = path.join(OUT, D('sheets'));
  fs.mkdirSync(sheets, { recursive: true });
  const labelSvg = (w, text) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="56"><rect width="100%" height="100%" fill="#18191b"/><text x="20" y="37" font-family="Segoe UI, Arial, sans-serif" font-size="${Math.max(11, Math.min(24, Math.floor(w / 16)))}" font-weight="700" fill="#ffffff">${text}</text></svg>`);
  const BEFORE = arg('before-label', 'BEFORE — main (today)');
  const AFTER = arg('after-label', 'AFTER — DESIGN-V2-1 P1');
  // student pages, plus one admin page as the visible zero-pixel sample
  for (const t of targets.pages.filter((p) => !p.admin || p.name === 'admin-dashboard')) {
    for (const vp of [...['phone', 'desktop'], ...(t.el ? ['phone-el', 'desktop-el'] : [])]) {
      const a = path.join(OUT, D('before'), `${t.name}-${vp}.png`);
      const b = path.join(OUT, D('after'), `${t.name}-${vp}.png`);
      if (!fs.existsSync(a) || !fs.existsSync(b)) continue;
      const [ma, mb] = await Promise.all([sharp(a).metadata(), sharp(b).metadata()]);
      const gap = 24;
      const w = ma.width + mb.width + gap;
      const h = Math.max(ma.height, mb.height) + 56;
      await sharp({ create: { width: w, height: h, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } })
        .composite([
          { input: labelSvg(ma.width, BEFORE), left: 0, top: 0 },
          { input: labelSvg(mb.width, AFTER), left: ma.width + gap, top: 0 },
          { input: a, left: 0, top: 56 },
          { input: b, left: ma.width + gap, top: 56 },
        ])
        .png()
        .toFile(path.join(sheets, `${t.name}-${vp}.png`));
    }
  }
  console.log(lines.join('\n'));
  console.log(`contact sheets: ${sheets}`);
  console.log(`ADMIN-ZERO-PIXEL: ${fail ? `FAIL (${fail})` : 'PASS'}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.log(`COMPARE FAILED: ${String((e && e.message) || e)}`);
  process.exit(1);
});
