#!/usr/bin/env node
/**
 * CF-IMAGES-HEALTH upload gate (owner decision, 2026-12-07): when the image pipeline itself is down (sharp cannot load,
 * or it loads — e.g. the Cloudflare Images binding — but every operation fails), logo, home-photo and brand uploads
 * show ONE clear "Image processing unavailable … nothing was saved" message (lib/images/unavailable.ts) — never a
 * silent failure and never "export it again" (which would blame a good file). Offline: the real pipelines, transpiled,
 * with the real sharp (working) or a simulated broken pipeline injected through their `load` parameter.
 *   U-1 the message: one constant, says "Image processing unavailable" + "nothing was saved"; logo / photo / brand use it
 *   U-2 pipeline loads but every operation fails → all three pipelines (both brand shapes) return the message
 *   U-3 pipeline cannot load → all three return the message
 *   U-4 negative control: a WORKING pipeline + a corrupt file → "could not be read" (the probe never blames the pipeline)
 *   U-5 a working pipeline + a good file → ok (the probe adds nothing to the happy path)
 *   U-6 the three admin actions turn a thrown error into the same message, and the panels show the action's message
 *   U-7 negative controls: each pipeline with its probe branch removed is caught by U-2
 * CF-IMAGES-HEALTH Part 1 (owner, 2026-12-15) — content uploads (question / option / reward) + metadata on EVERY stored
 * image. Fixtures are made here with sharp (a GPS + XMP JPEG, an animated GIF built by hand); no binary files.
 *   U-8  real PNG / JPEG / WebP / GIF → WebP ≤ 1600 px (shrink only), named by the hash of the stored bytes; animated
 *        GIF → still + "Animated GIF saved as a still image" (real sharp and the binding shim over a fake binding)
 *   U-9  refused by bytes / size / pixels BEFORE any decoder: HTML-as-png, SVG with a script, > 1 MB, 30 MP, empty,
 *        corrupt; a valid header + junk is refused by the decoder
 *   U-10 a GPS JPEG through content / photo / brand logo / brand mark / logo leaves no EXIF / GPS / XMP — with sharp, a
 *        pipeline that KEEPS metadata (as the Images binding does) and the binding shim (cf-sharp over a fake binding)
 *   U-11 stripImageMetadata: pixels + ICC unchanged, bad inputs refused; header dimensions = decoder dimensions
 *   U-12 storage: fixed bucket + folder, <sha>.webp, upsert false; fake MIME both ways, a hostile name, HTML, > 1 MB;
 *        refused files never reach storage; same-hash reuse; storage errors fail
 *   U-13 the two upload actions: guard unchanged and first, the shared store, no folder / name / type / SVG / upsert
 *        (+ 4 negative controls)
 *   U-14 import mechanism byte-pinned to main a34109f8 (fn_import_question_drafts migrations, checks, columns, prompt,
 *        importer, actions.ts outside the upload action, the studio's prompt / validate / import functions)
 *   U-15 the panels show the server's message, shrink big files first, send no folder
 * CF-IMAGES-HEALTH Part 2 — the binding fix (root cause: #RRGGBBAA background → binding error 9432):
 *   U-16 the pad background is rgba(…); logo (512 × 512, transparent letterbox) + the health probe work over the binding
 *        shim with a fake binding that refuses #RGBA / #RRGGBBAA; the old 8-digit variant is caught
 *   U-17 a failure logs only "[image] <pipeline>: processing failed, binding error <9xxx>" — never the message, a path,
 *        an address or a key; no other console call in the image modules
 *   U-18 the screenshot fixture (app/(image-upload-fixture)): EXAM_UX_FIXTURE=1 builds only, 404 + refusing actions on
 *        production, the real pipelines but no Supabase / storage; the three panels default to the real actions and no
 *        real page replaces them (+ 5 negative controls)
 *   U-20 IMAGE-GATE-SKIP-PIN (owner, 16 Dec 2026): U-18 skips *.fixture.tsx files, and only those — 5 planted real pages /
 *        components are always caught; no non-fixture file of the repo imports a *.fixture file (+ 9 import forms as controls)
 *   U-19 stored files fit the owner's bucket limits (question-images 2 MB, store-rewards 5 MB, org-logos 1 MB): content WebP
 *        <= 1 MB (q85 → 70 → 55 → 40, then "too detailed"), proven on a tall detailed figure; brand mark <= 1 MB
 * Run: node scripts/test_cf_images_health.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'server-only') return {};
  return origLoad.call(this, request, parent, isMain);
};
const compile = (src, filename) => ts.transpileModule(src, { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
require.extensions['.ts'] = (module, filename) => module._compile(compile(fs.readFileSync(filename, 'utf8'), filename), filename);
/** a module compiled from (possibly mutated) source, never cached */
function loadFrom(rel, src) {
  const filename = path.join(ROOT, rel);
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(compile(src, filename), filename);
  return m.exports;
}
const sharp = require(path.join(ROOT, 'node_modules/sharp'));

/** U-07 (test_admin_ux11.cjs) body(): from the name to the brace that closes the first { after the first ) — kept
 *  byte-identical so the studio pins below are the same hashes as U-07's */
function body(src, name) {
  const i = src.indexOf(name);
  if (i < 0) return null;
  const open = src.indexOf('{', src.indexOf(')', i));
  let d = 0;
  for (let k = open; k < src.length; k++) {
    if (src[k] === '{') d++;
    else if (src[k] === '}' && --d === 0) return src.slice(i, k + 1);
  }
  return null;
}
/** a function's whole text: from the name to the brace closing the first "{" that ends a line (skips return types) */
function fnBody(src, name) {
  const i = src.indexOf(name);
  if (i < 0) return null;
  const open = src.indexOf('{\n', i);
  let d = 0;
  for (let k = open; k < src.length; k++) {
    if (src[k] === '{') d++;
    else if (src[k] === '}' && --d === 0) return src.slice(i, k + 1);
  }
  return null;
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const info = await fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 700)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

/** the pipeline loads, but every operation fails (what the Images binding does when it is down) */
function brokenSharp() {
  const chain = () => {
    const c = {};
    for (const op of ['rotate', 'resize', 'webp', 'png', 'jpeg', 'flatten', 'extend']) c[op] = () => c;
    c.metadata = async () => {
      throw new Error('IMAGES binding: 9412 internal error (simulated)');
    };
    c.toBuffer = async () => {
      throw new Error('IMAGES binding: 9412 internal error (simulated)');
    };
    return c;
  };
  return () => chain();
}
const DOWN = async () => brokenSharp();
const UNLOADABLE = async () => {
  throw new Error('Could not load the "sharp" module (simulated)');
};
const WORKING = async () => sharp;

const png = (w, h) => sharp({ create: { width: w, height: h, channels: 4, background: { r: 20, g: 120, b: 200, alpha: 1 } } }).png().toBuffer();
// a PNG signature (passes the content sniff) followed by junk: a corrupt file, not a down pipeline
const CORRUPT = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('this is not really a png '.repeat(40))]);

const SRC = {
  logo: read('lib/logos/logo-image.ts'),
  photo: read('lib/media/photo-image.ts'),
  brand: read('lib/brand/brand-image.ts'),
};
const { IMAGE_PROCESSING_UNAVAILABLE: MSG } = require(path.join(ROOT, 'lib/images/unavailable.ts'));
const LI = require(path.join(ROOT, 'lib/logos/logo-image.ts'));
const P = require(path.join(ROOT, 'lib/media/photo-image.ts'));
const B = require(path.join(ROOT, 'lib/brand/brand-image.ts'));
const { PHOTO_MESSAGES } = require(path.join(ROOT, 'lib/media/photo-rules.ts'));
const { BRAND_MESSAGES } = require(path.join(ROOT, 'lib/brand/brand-rules.ts'));

/** every pipeline, with the given loader, must answer the unavailable message */
async function allUnavailable(mods, load) {
  const [p300, p1600, b800, b600] = await Promise.all([png(300, 300), png(1600, 900), png(800, 200), png(600, 600)]);
  const out = {
    logo: await mods.LI.processLogo(p300, load),
    photo: await mods.P.processHomePhoto(p1600, load),
    brandLogo: await mods.B.processBrandImage('brand_header_logo', b800, load),
    brandMark: await mods.B.processBrandImage('brand_square_mark', b600, load),
  };
  const bad = Object.entries(out).filter(([, r]) => r.ok !== false || r.message !== MSG);
  assert(bad.length === 0, `not "image processing unavailable": ${bad.map(([k, r]) => `${k} → ${JSON.stringify(r).slice(0, 140)}`).join(' | ')}`);
  assert(out.logo.code === 'UNAVAILABLE', `logo code ${out.logo.code} (want UNAVAILABLE)`);
  return Object.keys(out).join(' · ');
}

(async () => {
  console.log('CF-IMAGES-HEALTH upload messages (offline)');
  await test('U-1 one clear message, used by logo / photo / brand', () => {
    assert(/^Image processing unavailable\b/.test(MSG) && /nothing was saved/.test(MSG) && /file is fine/.test(MSG), `message: ${MSG}`);
    assert(LI.LOGO_UNAVAILABLE === MSG, 'LOGO_UNAVAILABLE is not the shared message');
    // the client-safe rule modules (imported by the wordmark / landing on every page) must not carry the message: the
    // servers use lib/images/unavailable.ts directly, so the shared client bundle stays within its budget (BRAND-2 P-07)
    assert(!('unavailable' in PHOTO_MESSAGES) && !('unavailable' in BRAND_MESSAGES), 'PHOTO_MESSAGES / BRAND_MESSAGES carry their own unavailable text again');
    for (const rel of ['lib/brand/brand-rules.ts', 'lib/media/photo-rules.ts']) assert(!/images\/unavailable/.test(read(rel)), `${rel} imports the server message (client bundle)`);
    for (const rel of ['lib/brand/brand-image.ts', 'lib/media/photo-image.ts', 'app/(site)/admin/system/brand-actions.ts', 'app/(site)/admin/system/photo-actions.ts']) assert(/import \{ IMAGE_PROCESSING_UNAVAILABLE \} from "@\/lib\/images\/unavailable";/.test(read(rel)), `${rel} does not use the shared message`);
    assert(!/could not be read|export/i.test(MSG), 'the unavailable message blames the file');
    return 'logo / photo / brand pipelines + actions use the one constant; not in the client-safe rule modules';
  });
  await test('U-2 pipeline loads but fails (Images binding down) → "Image processing unavailable"', () => allUnavailable({ LI, P, B }, DOWN));
  await test('U-3 pipeline cannot load → "Image processing unavailable"', () => allUnavailable({ LI, P, B }, UNLOADABLE));
  await test('U-4 negative control: working pipeline + corrupt file → "could not be read" (not unavailable)', async () => {
    const l = await LI.processLogo(CORRUPT, WORKING);
    const p = await P.processHomePhoto(CORRUPT, WORKING);
    const b = await B.processBrandImage('brand_header_logo', CORRUPT, WORKING);
    assert(l.ok === false && l.code === 'UNREADABLE', `logo: ${JSON.stringify(l).slice(0, 140)}`);
    assert(p.ok === false && p.message === PHOTO_MESSAGES.unreadable, `photo: ${JSON.stringify(p).slice(0, 140)}`);
    assert(b.ok === false && b.message === BRAND_MESSAGES.unreadable, `brand: ${JSON.stringify(b).slice(0, 140)}`);
    return 'logo UNREADABLE · photo unreadable · brand unreadable';
  });
  await test('U-5 working pipeline + good file → ok', async () => {
    const l = await LI.processLogo(await png(300, 300), WORKING);
    const p = await P.processHomePhoto(await png(1600, 900), WORKING);
    const b = await B.processBrandImage('brand_square_mark', await png(600, 600), WORKING);
    assert(l.ok && p.ok && b.ok, `logo ${l.ok} · photo ${p.ok} · brand ${b.ok}`);
    assert((await LI.imageProcessingUp(sharp)) === true && (await LI.imageProcessingUp(brokenSharp())) === false, 'the probe does not tell a working pipeline from a broken one');
    return 'logo · photo · brand ok; probe true / false';
  });
  await test('U-6 the admin actions catch a throw with the same message; the panels show the action message', () => {
    const logoAct = read('app/(site)/admin/exams/logo-actions.ts');
    const photoAct = read('app/(site)/admin/system/photo-actions.ts');
    const brandAct = read('app/(site)/admin/system/brand-actions.ts');
    assert(logoAct.includes('.catch(() => ({ ok: false as const, message: LOGO_UNAVAILABLE }))') && logoAct.includes('if (!processed.ok) return actionFailure("VALIDATION", processed.message);'), 'logo action');
    assert(photoAct.includes('.catch(() => ({ ok: false as const, message: IMAGE_PROCESSING_UNAVAILABLE }))'), 'photo action');
    assert(brandAct.includes('.catch(() => ({ ok: false as const, message: IMAGE_PROCESSING_UNAVAILABLE }))') && brandAct.includes('if (!p.ok) return actionFailure("VALIDATION", p.message);'), 'brand action');
    const brandPanel = read('components/admin/settings/brand-panel.tsx');
    const gallery = read('components/admin/settings/library-gallery-panel.tsx');
    assert(/const failText = \(r: \{ message\?: string; error\?: string \}\) => r\.message \|\|/.test(brandPanel) && /const failText = \(r: \{ message\?: string; error\?: string \}\) => r\.message \|\|/.test(gallery), 'a panel no longer shows the action message');
    return 'logo · photo · brand actions · brand + gallery panels';
  });
  await test('U-7 negative controls: a pipeline without its probe branch is caught', async () => {
    const strip = (src, rel) => {
      const re = /\n\s*(?:\/\/[^\n]*\n\s*)?if \(!\(await imageProcessingUp\(sharp\)\)\) return [^\n]*/;
      assert(re.test(src), `probe branch not found in ${rel}`);
      return src.replace(re, '');
    };
    const mutOf = (s, a, b) => {
      if (!s.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 60)}`);
      return s.split(a).join(b);
    };
    const muts = [
      ['logo without the probe', () => ({ LI: loadFrom('lib/logos/logo-image.ts', strip(SRC.logo, 'logo-image')), P, B })],
      ['photo without the probe', () => ({ LI, P: loadFrom('lib/media/photo-image.ts', strip(SRC.photo, 'photo-image')), B })],
      ['brand without the probe', () => ({ LI, P, B: loadFrom('lib/brand/brand-image.ts', strip(SRC.brand, 'brand-image')) })],
      ['brand processing outside the try (throws)', () => ({ LI, P, B: loadFrom('lib/brand/brand-image.ts', mutOf(SRC.brand, '  try {\n    return await encodeBrand(sharp, key, input);\n  } catch (e) {', '  const r = await encodeBrand(sharp, key, input);\n  try {\n    return r;\n  } catch (e) {')) })],
      ['logo load failure says "could not be read"', () => ({ LI: loadFrom('lib/logos/logo-image.ts', mutOf(SRC.logo, '    sharp = await load();\n  } catch {\n    return { ok: false, code: "UNAVAILABLE", message: LOGO_UNAVAILABLE };', '    sharp = await load();\n  } catch {\n    return { ok: false, code: "UNREADABLE", message: "x" };')), P, B })],
    ];
    const missed = [];
    for (const [name, mk] of muts) {
      let mods;
      try {
        mods = mk();
      } catch (e) {
        missed.push(`${name} (${String(e.message).slice(0, 80)})`);
        continue;
      }
      const loads = name.includes('load failure') ? [UNLOADABLE] : [DOWN];
      let caught = false;
      for (const l of loads) {
        try {
          await allUnavailable(mods, l);
        } catch {
          caught = true;
        }
      }
      if (!caught) missed.push(name);
    }
    assert(missed.length === 0, `not caught: ${missed.join('; ')}`);
    return `${muts.length}/${muts.length} broken variants caught`;
  });

  // ───────────── CF-IMAGES-HEALTH Part 1 (owner, 2026-12-15): content uploads + metadata on every stored image ─────────────
  const BY = require(path.join(ROOT, 'lib/images/image-bytes.ts'));
  const CI = require(path.join(ROOT, 'lib/images/content-image.ts'));
  const CU = require(path.join(ROOT, 'lib/images/content-upload.ts'));
  const { CONTENT_IMAGE_MESSAGES: CM } = require(path.join(ROOT, 'lib/images/content-image-rules.ts'));
  const crypto = require('crypto');
  const EXIF_GPS = { IFD0: { Copyright: 'GATEMARK', Make: 'GateCam' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '28/1 36/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '77/1 12/1 0/1' } };
  const XMP = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></x:xmpmeta>';
  const solid = (w, h, bg = '#336699') => sharp({ create: { width: w, height: h, channels: 3, background: bg } });
  /** a JPEG carrying EXIF with GPS + XMP — what a phone photo looks like */
  const gpsJpeg = (w, h) => solid(w, h).jpeg().withExif(EXIF_GPS).withXmp(XMP).toBuffer();
  /** independent of lib/images/image-bytes.ts: any EXIF / XMP / GPS / text left in a stored file? */
  const leftovers = async (buf) => {
    const m = await sharp(buf).metadata();
    const s = buf.toString('latin1');
    const found = [];
    if (m.exif) found.push('EXIF');
    if (m.xmp) found.push('XMP');
    if (/GATEMARK|GateCam/.test(s)) found.push('EXIF strings');
    if (/xmpmeta|XML:com\.adobe\.xmp/.test(s)) found.push('XMP strings');
    if (m.comments && m.comments.length) found.push('text');
    return found;
  };
  /** an animated GIF built by hand (2 frames: the frame block of a sharp GIF repeated) — independent of the code under test */
  const animatedGif = async () => {
    const g = await solid(64, 40, '#e76f51').gif().toBuffer();
    const head = 13 + (g[10] & 0x80 ? 3 * (1 << ((g[10] & 0x07) + 1)) : 0);
    const frames = g.subarray(head, g.length - 1);
    return Buffer.concat([g.subarray(0, head), frames, frames, Buffer.from([0x3b])]);
  };
  /** the pipeline as the Cloudflare Images binding behaves (diagnostic 2026-12-15): works, but KEEPS EXIF in its output */
  const KEEPS_METADATA = async () => {
    const wrap = (s) => {
      const tb = s.toBuffer.bind(s);
      s.toBuffer = (o) => (s.withExif(EXIF_GPS), tb(o));
      return s;
    };
    return (input, opts) => wrap(sharp(input, opts));
  };
  /** a fake Images binding for lib/images/cf-sharp.ts: real decoding, CF's fit names, EXIF kept, #RGBA / #RRGGBBAA → 9432 */
  const fakeBinding = () => {
    const read2 = async (s) => Buffer.from(await new Response(s).arrayBuffer());
    const MIME = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml' };
    const FIT = { pad: 'contain', cover: 'cover', 'scale-down': 'inside', contain: 'inside' };
    const calls = [];
    return {
      calls,
      async info(stream) {
        const b = await read2(stream);
        let m;
        try {
          m = await sharp(b).metadata();
        } catch {
          throw new Error('IMAGES_INFO_ERROR 9412: Bad request: not an image');
        }
        return { format: MIME[m.format], fileSize: b.length, width: m.width, height: m.height };
      },
      input(stream) {
        const ts = [];
        const api = {
          transform(t) {
            ts.push(t);
            calls.push(t);
            return api;
          },
          async output(o) {
            for (const t of ts) if (t.background && /^#([0-9a-f]{4}|[0-9a-f]{8})$/i.test(t.background)) throw new Error('IMAGES_TRANSFORM_ERROR 9432: Bad request: invalid background');
            let s = sharp(await read2(stream)).rotate();
            for (const t of ts) if (t.width || t.height) s = s.resize(t.width || null, t.height || null, { fit: FIT[t.fit] || 'inside', withoutEnlargement: t.fit === 'scale-down', background: t.background || '#ffffff' });
            s = o.format === 'image/webp' ? s.webp({ quality: o.quality || 85 }) : s.png();
            const out = await s.withExif(EXIF_GPS).toBuffer();
            return { response: () => new Response(out), image: () => new Response(out).body, contentType: () => o.format };
          },
        };
        return api;
      },
    };
  };
  const { makeCfSharp } = require(path.join(ROOT, 'lib/images/cf-sharp.ts'));
  const VIA_BINDING = async () => makeCfSharp(fakeBinding());
  /** a loader that must never be reached (the guard refuses before any decoder) */
  const NEVER = async () => {
    throw new Error('the decoder was reached');
  };

  await test('U-8 content images: real PNG / JPEG / WebP / GIF stored as WebP ≤ 1600 px (shrink only), q85', async () => {
    const cases = {
      png: await solid(2400, 1200).png().toBuffer(),
      jpeg: await gpsJpeg(1000, 700),
      webp: await solid(800, 600).webp().toBuffer(),
      gif: await solid(64, 40, '#e76f51').gif().toBuffer(),
    };
    const want = { png: [1600, 800], jpeg: [1000, 700], webp: [800, 600], gif: [64, 40] };
    const out = [];
    for (const [k, b] of Object.entries(cases)) {
      for (const [lname, load] of [['sharp', WORKING], ['binding', VIA_BINDING]]) {
        const r = await CI.processContentImage(b, load);
        assert(r.ok, `${k} via ${lname}: ${JSON.stringify(r).slice(0, 160)}`);
        const m = await sharp(r.webp).metadata();
        assert(m.format === 'webp' && m.width === want[k][0] && m.height === want[k][1], `${k} via ${lname}: ${m.format} ${m.width}x${m.height} (want webp ${want[k].join('x')})`);
        assert(r.sha256 === crypto.createHash('sha256').update(r.webp).digest('hex'), `${k}: the name is not the hash of the stored bytes`);
        assert(r.stillFromAnimatedGif === false, `${k}: flagged as animated`);
      }
      out.push(`${k} ${want[k].join('x')}`);
    }
    const a = await CI.processContentImage(await animatedGif(), WORKING);
    assert(a.ok && a.stillFromAnimatedGif === true && ((await sharp(a.webp).metadata()).pages ?? 1) === 1, `animated GIF: ${JSON.stringify(a).slice(0, 120)}`);
    assert(CM.animatedGif === 'Animated GIF saved as a still image', 'the GIF note text');
    return `${out.join(' · ')} · animated GIF → still + note (sharp and binding)`;
  });

  await test('U-9 refused by their bytes / size / pixels, BEFORE any decoder: HTML-as-png, SVG, > 1 MB, > 25 MP, corrupt', async () => {
    const big = await solid(6000, 5000, '#ffffff').png().toBuffer(); // 30 MP, ~100 KB
    assert(big.length < 1024 * 1024, 'the 30 MP fixture is not under 1 MB');
    const cases = [
      ['HTML named .png', Buffer.from('<!doctype html><html><body><script>alert(1)</script></body></html>'), 'NOT_AN_IMAGE', CM.notImage, NEVER],
      ['SVG with a script', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>'), 'NOT_AN_IMAGE', CM.notImage, NEVER],
      ['> 1 MB', Buffer.concat([await solid(100, 100).png().toBuffer(), Buffer.alloc(1024 * 1024)]), 'TOO_LARGE', CM.tooLarge, NEVER],
      ['30 MP (6000 × 5000)', big, 'TOO_MANY_PIXELS', CM.tooManyPixels(6000, 5000), NEVER],
      ['empty', Buffer.alloc(0), 'EMPTY', CM.notImage, NEVER],
      ['PNG signature + junk', CORRUPT, 'UNREADABLE', CM.unreadable, NEVER],
      ['PNG signature + valid header + junk (decoder refuses)', Buffer.concat([(await solid(50, 50).png().toBuffer()).subarray(0, 33), Buffer.from('junk'.repeat(50))]), 'UNREADABLE', CM.unreadable, WORKING],
    ];
    for (const [name, buf, code, msg, load] of cases) {
      const r = await CI.processContentImage(buf, load);
      assert(r.ok === false && r.code === code && r.message === msg, `${name}: ${JSON.stringify(r).slice(0, 160)} (want ${code})`);
    }
    return `${cases.length} refused with their own message (the decoder never saw the first 6)`;
  });

  await test('U-10 metadata: a GPS JPEG through EVERY stored-image pipeline leaves no EXIF / GPS / XMP (sharp, a metadata-keeping pipeline, the binding shim)', async () => {
    const report = [];
    for (const [lname, load] of [['sharp', WORKING], ['keeps-metadata', KEEPS_METADATA], ['binding', VIA_BINDING]]) {
      const outs = {};
      const c = await CI.processContentImage(await gpsJpeg(2000, 1000), load);
      assert(c.ok, `content via ${lname}: ${JSON.stringify(c).slice(0, 140)}`);
      outs.content = [c.webp];
      const p = await P.processHomePhoto(await gpsJpeg(1600, 900), load);
      assert(p.ok, `photo via ${lname}: ${JSON.stringify(p).slice(0, 140)}`);
      outs.photo = [p.main, ...Object.values(p.variants)];
      const bl = await B.processBrandImage('brand_header_logo', await gpsJpeg(800, 200), load);
      assert(bl.ok, `brand logo via ${lname}: ${JSON.stringify(bl).slice(0, 140)}`);
      outs.brandLogo = bl.files.map((f) => f.buf);
      const bm = await B.processBrandImage('brand_square_mark', await gpsJpeg(600, 600), load);
      assert(bm.ok, `brand mark via ${lname}: ${JSON.stringify(bm).slice(0, 140)}`);
      outs.brandMark = bm.files.map((f) => f.buf);
      const l = await LI.processLogo(await gpsJpeg(400, 400), load); // over the binding since Part 2 (rgba background)
      assert(l.ok, `logo via ${lname}: ${JSON.stringify(l).slice(0, 140)}`);
      outs.logo = [l.webp, ...Object.values(l.variants)];
      for (const [k, bufs] of Object.entries(outs))
        for (const b of bufs) {
          const left = await leftovers(b);
          assert(left.length === 0, `${k} via ${lname} stored with ${left.join(' + ')}`);
        }
      report.push(`${lname}: ${Object.keys(outs).join(' / ')}`);
    }
    // the fixtures really carry what we remove (else this test proves nothing)
    const src = await gpsJpeg(400, 400);
    const kept = await (await KEEPS_METADATA())(await solid(64, 64).webp().toBuffer()).webp().toBuffer();
    assert((await leftovers(src)).includes('EXIF') && (await leftovers(src)).includes('XMP') && (await leftovers(kept)).includes('EXIF'), 'the GPS fixture / the metadata-keeping pipeline carry no metadata');
    return report.join(' · ');
  });

  await test('U-11 stripImageMetadata: EXIF / XMP / PNG text / eXIf / JPEG APP1 + COM removed, pixels and colour data unchanged', async () => {
    const base = solid(320, 200);
    const files = {
      jpeg: await base.clone().jpeg().withExif(EXIF_GPS).withXmp(XMP).toBuffer(),
      webp: await base.clone().webp().withExif(EXIF_GPS).withXmp(XMP).toBuffer(),
      png: await base.clone().png().withExif(EXIF_GPS).withXmp(XMP).toBuffer(),
      webpIcc: await base.clone().webp().withIccProfile('p3').withExif(EXIF_GPS).toBuffer(),
    };
    for (const [k, b] of Object.entries(files)) {
      const s = Buffer.from(BY.stripImageMetadata(b));
      const left = await leftovers(s);
      assert(left.length === 0, `${k}: ${left.join(' + ')} left`);
      assert((await sharp(b).raw().toBuffer()).equals(await sharp(s).raw().toBuffer()), `${k}: pixels changed`);
      const md = BY.imageMetadata(s);
      assert(!md.exif && !md.xmp && !md.text, `${k}: imageMetadata still reports ${JSON.stringify(md)}`);
      if (k === 'webpIcc') assert((await sharp(s).metadata()).icc, 'the ICC colour profile was dropped');
    }
    let threw = 0;
    for (const bad of [Buffer.from('<svg/>'), Buffer.from('GIF89a'), CORRUPT])
      try {
        BY.stripImageMetadata(bad);
      } catch {
        threw++;
      }
    assert(threw === 3, `${3 - threw} malformed / unsupported file(s) passed the stripper`);
    // the header reader agrees with the decoder (PNG / JPEG / WebP lossy, lossless, extended / GIF)
    const dimsCases = [await solid(123, 45).png().toBuffer(), await solid(123, 45).jpeg().toBuffer(), await solid(123, 45).webp().toBuffer(), await solid(123, 45).webp({ lossless: true }).toBuffer(), files.webpIcc, await solid(123, 45).gif().toBuffer()];
    for (const b of dimsCases) {
      const d = BY.imageDimensions(b);
      const m = await sharp(b).metadata();
      assert(d && d.width === m.width && d.height === m.height, `header ${JSON.stringify(d)} ≠ decoder ${m.width}x${m.height} (${m.format})`);
    }
    return `jpeg · webp · png · webp+ICC stripped; 3 bad inputs refused; header size = decoder size for ${dimsCases.length} formats`;
  });

  await test('U-12 storage: fixed bucket + folder, <sha>.webp, upsert false; the file name / browser type / any folder never reach the path', async () => {
    const calls = [];
    const db = {
      storage: {
        from: (bucket) => ({
          upload: async (p, body, opts) => (calls.push({ bucket, path: p, opts, bytes: body.length }), { error: null }),
          getPublicUrl: (p) => ({ data: { publicUrl: `https://storage.example.test/${bucket}/${p}` } }),
        }),
      },
    };
    const png1 = await solid(300, 200).png().toBuffer();
    // fake MIME both ways + a hostile name: the bytes decide, the name is ignored
    const evil = new File([png1], '../../../evil.svg', { type: 'image/svg+xml' });
    const r1 = await CU.storeContentImage(evil, db, 'question', WORKING);
    assert(r1.ok && /^questions\/[0-9a-f]{64}\.webp$/.test(r1.path), `question path ${JSON.stringify(r1)}`);
    const r2 = await CU.storeContentImage(new File([png1], 'x.png', { type: 'application/octet-stream' }), db, 'reward', WORKING);
    assert(r2.ok && /^rewards\/[0-9a-f]{64}\.webp$/.test(r2.path), `reward path ${JSON.stringify(r2)}`);
    const html = await CU.storeContentImage(new File([Buffer.from('<html><script>1</script></html>')], 'a.png', { type: 'image/png' }), db, 'question', WORKING);
    assert(html.ok === false && html.message === CM.notImage, `HTML with image/png type: ${JSON.stringify(html)}`);
    const huge = await CU.storeContentImage(new File([Buffer.alloc(1024 * 1024 + 1)], 'a.png', { type: 'image/png' }), db, 'question', NEVER);
    assert(huge.ok === false && huge.message === CM.tooLarge, `> 1 MB: ${JSON.stringify(huge)}`);
    assert((await CU.storeContentImage('not a file', db, 'question', NEVER)).ok === false, 'a non-file accepted');
    assert(calls.length === 2, `${calls.length} uploads (want 2: the refused files must never reach storage)`);
    for (const c of calls) assert(c.opts.upsert === false && c.opts.contentType === 'image/webp', `upload options ${JSON.stringify(c.opts)}`);
    assert(calls[0].bucket === 'question-images' && calls[1].bucket === 'store-rewards', `buckets ${calls.map((c) => c.bucket)}`);
    // an existing object with the same name (= same bytes) is reused; any other storage error is a failure
    const dupDb = { storage: { from: () => ({ upload: async () => ({ error: { message: 'The resource already exists' } }), getPublicUrl: (p) => ({ data: { publicUrl: p } }) }) } };
    assert((await CU.storeContentImage(new File([png1], 'a.png'), dupDb, 'question', WORKING)).ok, 'same-hash re-upload refused');
    const errDb = { storage: { from: () => ({ upload: async () => ({ error: { message: 'boom' } }), getPublicUrl: (p) => ({ data: { publicUrl: p } }) }) } };
    const e = await CU.storeContentImage(new File([png1], 'a.png'), errDb, 'question', WORKING);
    assert(e.ok === false && e.message === CM.storeFailed, `storage error: ${JSON.stringify(e)}`);
    // an animated GIF says so
    const g = await CU.storeContentImage(new File([await animatedGif()], 'a.gif', { type: 'image/gif' }), db, 'question', WORKING);
    assert(g.ok && g.note === CM.animatedGif, `animated GIF note: ${JSON.stringify(g)}`);
    return 'questions/<sha>.webp · rewards/<sha>.webp · fake MIME / hostile name / HTML / > 1 MB handled · same hash reused · errors fail · GIF note';
  });

  /** the two upload actions: guard first, the shared store, no folder / name / type / extension / upsert in the action */
  const ruleActions = (bulkSrc, rewardSrc) => {
    const bulkFn = fnBody(bulkSrc, 'export async function uploadBulkImportImageAction');
    const rewardFn = fnBody(rewardSrc, 'export async function uploadRewardImageAction');
    assert(bulkFn && rewardFn, 'upload action not found');
    // RBAC-FIX R-A: guards name their permission — bulk = questions.add (the Staff preset holds it, as allowStaff before),
    // reward = rewards.manage (admin only: the Staff preset lacks it)
    const cfP = require('./lib/rbac-access-fixture.cjs').readPresets(ROOT);
    assert(cfP.presets.staff.permissions.includes('questions.add') && cfP.all.includes('rewards.manage') && !cfP.presets.staff.permissions.includes('rewards.manage'), 'Staff preset: must hold questions.add and lack rewards.manage');
    for (const [name, fn, guard, target] of [['bulk', bulkFn, 'await guardAdminAction({ permission: "questions.add" });', '"question"'], ['reward', rewardFn, 'await guardAdminAction({ permission: "rewards.manage" }) /* SEC-1B Q1: admin only */;', '"reward"']]) {
      const g = fn.indexOf(guard);
      const st = fn.indexOf('storeContentImage(');
      assert(g > 0 && st > g && /if \(!\w+\.ok\) return \w+;/.test(fn.slice(g, st)), `${name}: the guard is not first`);
      assert(fn.includes(`createAdminServerSupabaseClient(), ${target})`), `${name}: not the fixed ${target} target`);
      for (const [bad, what] of [[/formData\.get\("folder"\)/, 'a folder from the form'], [/\.upload\(/, 'its own storage upload'], [/file\.type|\.type\b/, 'the browser type'], [/\.name\.split|\.split\("\."\)/, 'an extension from the name'], [/upsert:\s*true/, 'upsert'], [/svg/i, 'SVG']])
        assert(!bad.test(fn), `${name}: uses ${what}`);
    }
  };
  await test('U-13 the two upload actions: guard unchanged and first, the shared store, no folder / name / type / SVG / upsert', async () => {
    const bulkSrc = read('app/(site)/admin/actions.ts');
    const rewardSrc = read('app/(site)/admin/rewards/actions.ts');
    ruleActions(bulkSrc, rewardSrc);
    const mut = (s, a, b) => {
      assert(s.includes(a), `mutation anchor missing: ${a.slice(0, 60)}`);
      return s.replace(a, b);
    };
    const muts = [
      ['bulk reads a folder', () => ruleActions(mut(bulkSrc, '  const file = formData.get("file");\n  const stored', '  const folder = formData.get("folder");\n  const file = formData.get("file");\n  const stored'), rewardSrc)],
      ['reward allows SVG again', () => ruleActions(bulkSrc, mut(rewardSrc, '  const __auth4', '  const allowedTypes = ["image/svg+xml"];\n  const __auth4'))],
      ['bulk guard removed', () => ruleActions(mut(bulkSrc, '  const authCheck = await guardAdminAction({ permission: "questions.add" });\n  if (!authCheck.ok) return authCheck;\n', ''), rewardSrc)],
      ['reward stores to the question bucket', () => ruleActions(bulkSrc, mut(rewardSrc, 'createAdminServerSupabaseClient(), "reward")', 'createAdminServerSupabaseClient(), "question")'))],
    ];
    const missed = muts.filter(([, f]) => {
      try {
        f();
        return true;
      } catch {
        return false;
      }
    });
    assert(missed.length === 0, `not caught: ${missed.map(([n]) => n).join('; ')}`);
    return `bulk (admin + staff) · reward (admin) · ${muts.length}/${muts.length} broken variants caught`;
  });

  /** the import mechanism, byte-pinned to main a34109f8 (owner: fn_import_question_drafts, the 5 checks, 15 columns,
   *  prompt unchanged; actions.ts compared WITHOUT the upload action + its two imports — the only lines this lane changes) */
  // BULK-IMPORT-IMAGES (owner, 2026-12-16): four services + actions.ts re-pinned (the image fields; gate BULK-IMPORT-IMAGES);
  // the parser, the prompt, the studio functions and the applied migrations keep their pins
  // IMPORTER-POLISH-A (owner, 2026-12-16): validation, importer and listReviewQueue re-pinned (gate IMPORTER-POLISH-A)
  const IMPORT_PIN = {
    files: {
      // IMPORTER-POLISH-B (owner, 2026-12-17): re-pinned — past-paper date and shift, optional CSV columns, AI mark, time-sensitive; gate: test_importer_polish_b.cjs
      // REVIEW-STUDENT-FIXPACK (owner, 2026-12-17): re-pinned — review / publish actions only (via, review session, two admin-only
      // fast-review actions); the import actions are unchanged; gate: test_review_student_fixpack.cjs
      // RBAC-FIX R-A: re-pinned (guard names its permission) — every changed line is a guardAdminAction({ permission }) call
      // PASSAGE-GROUPS P1 (owner OK needed, 26 Dec 2026; migration 190): these five re-pinned — passage sets (guarded set actions,
      // passage columns + whole-set import, the passage in the duplicate check + set limits, the set Review drawer); one question's
      // import is unchanged — gate: test_passage_groups_p1.cjs + db/test-passage-groups-local.cjs (same five as ADMIN-UX-11 U-07)
      'actions/question-factory.actions.ts': '40410f9af484c6f3', // PASSAGE-GROUPS P1
      // IMPORTER-FIXPACK (owner, 2026-12-17): re-pinned — exam by name or slug (F3/F17), the duplicate rule of migration 175 (options +
      // right answer), the raw CSV row text for "incomplete row" (F8); gate: test_importer_fixpack.cjs + db/test-importer-fixpack-local.cjs
      'services/question-factory/question-csv-importer.service.ts': '3c4498053dd3b4bd', // PASSAGE-GROUPS P1
      'services/question-factory/question-validation.service.ts': '4fd1366ab6809a71', // PASSAGE-GROUPS P1; IMPORTER-PASSAGE-COPY (PROPOSED, owner OK by name): option equality = trim + spaces + case only
      // QUESTION-EDIT-FIX (owner, 2026-12-16): re-pinned — only the edit / revision functions changed (stored exam, kept authoring
      // data; gate: test_question_edit_fix.cjs); import, review and publish are as on main 44ec9a37
      // REVIEW-STUDENT-FIXPACK (owner, 2026-12-17): re-pinned — only the review / publish part; the import part is as on main bae51cb4
      // RBAC-FIX R-A: re-pinned (guard names its permission) — only requireAdmin(): the guard key list + the internal label from can()
      'services/question-factory/admin-question-factory.service.ts': '5c4da8f0d7c942ea', // PASSAGE-GROUPS P1
      'services/question-factory/question-factory-importer.service.ts': 'b18dcbd4bae4af53', // PASSAGE-GROUPS P1
      'services/question-factory/question-prompt-builder.service.ts': '248587bff05da43f',
      'lib/admin/bulk-importer.ts': 'ceafcbf4c6ebc1a5', // MOCK-RULES 2a: re-pinned (the new full-length template names its kind, ...MOCK_KIND_FIELDS("SERIES"), + its import); RBAC-FIX R-A: re-pinned (guard names its permission) — the one guard line
      'lib/admin/csv-parser.ts': '9fc864739c59b8a2',
      'supabase/migrations/20261012000063_qf1_question_factory_core.sql': '5d904c8e09112672',
      'supabase/migrations/20261206000158_exam_question_link_1.sql': '049d508f75e7b98d',
      'supabase/migrations/20261210000166_qa_fixture_topic.sql': '6b2bdca06ef36731',
      // BULK-IMPORT-IMAGES (owner, 2026-12-16): 173 = the same import function + the image fields
      'supabase/migrations/20261216000173_question_images.sql': '6945d133523f290a',
      // IMPORTER-POLISH-B (owner, 2026-12-17): 174 = the same import function + exam date, shift, time-sensitive
      'supabase/migrations/20261217000174_past_paper_details.sql': '5ef62d2a1f97f4c1',
      // IMPORTER-FIXPACK (owner, 2026-12-17): 175 = the same three functions + the option-set duplicate rule (no data change)
      'supabase/migrations/20261218000175_duplicate_option_set.sql': '0b5165eec34cd6c3',
    },
    // QUESTION-EDIT-FIX (owner, 2026-12-16): re-pinned — only updateQuestionHierarchyAction changed (a form naming another exam is refused)
    // BULK-IMPORT-IMAGES (owner, 2026-12-16): re-pinned — only questionFormToItem (the question form's image fields) changed
    // IMPORTER-POLISH-B (owner, 2026-12-17): re-pinned — the import record's new cells + AI mark, the form's exam date and shift
    // IMPORTER-FIXPACK (owner, 2026-12-17): re-pinned — importBulkQuestionsAction passes the CSV text (F8)
    // RBAC-FIX R-A: re-pinned (guard names its permission) — every changed line is a guardAdminAction({ permission }) call
    // RBAC-RB (owner 20 Dec 2026): re-pinned — only the three cycle guards changed (mocks.edit → exams.edit, the Cycles page key)
    // MOCK-RULES 2a (owner go 27 Dec 2026): re-pinned — only createMockTestAction's new template names its kind (MOCK_KIND_FIELDS) + its import
    actionsWithoutUpload: '1a1d5381afeb3157',
    studioFns: { 'function handleGeneratePrompt': '9d1a69b6b050efcc', 'function handleCopyPrompt': 'cedb24604fd8d628', 'function handleValidateCsv': 'c34e847a68eebd48', 'async function handleImportToDatabase': '20df203f2fc7dc00' },
  };
  const sha16 = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
  const actionsWithoutUpload = (s) => {
    const i = s.indexOf('/**\n * Server Action: Upload Question or Option Image');
    const j = s.indexOf('\n}\n', s.indexOf('export async function uploadBulkImportImageAction')) + 3;
    assert(i > 0 && j > i, 'upload action block not found in app/(site)/admin/actions.ts');
    return (s.slice(0, i) + s.slice(j)).replace('import { storeContentImage } from "@/lib/images/content-upload";\n', '').replace('import { IMAGE_PROCESSING_UNAVAILABLE } from "@/lib/images/unavailable";\n', '');
  };
  const ruleImportPinned = (get) => {
    for (const [f, want] of Object.entries(IMPORT_PIN.files)) assert(sha16(get(f)) === want, `${f} changed (${sha16(get(f))} ≠ main ${want})`);
    assert(sha16(actionsWithoutUpload(get('app/(site)/admin/actions.ts'))) === IMPORT_PIN.actionsWithoutUpload, 'app/(site)/admin/actions.ts changed outside the upload action');
    const studio = get('components/admin/admin-bulk-import-studio.tsx');
    // BULK-IMPORTER-2 (owner #4 b, decision 157): handleImportToDatabase = main + exactly ONE line passing the confirmed
    // subtopic, right after language; that line is stripped before the hash (any other change still fails, as in ADMIN-UX-11 U-07)
    const SUBTOPIC_LINE = '\n        ...(r.confirmed_subtopic_id ? { subtopic: r.confirmed_subtopic_id } : {}),';
    for (const [fn, want] of Object.entries(IMPORT_PIN.studioFns)) {
      let b = body(studio, fn) || '';
      if (fn === 'async function handleImportToDatabase') {
        // IMPORTER-POLISH-B (owner, 2026-12-17): the two approved lines (optional columns, AI mark) are taken out before the hash
        b = require('./image-slots-prompt.cjs').importBefore(b);
        assert(b.split(SUBTOPIC_LINE).length === 2 && b.indexOf(SUBTOPIC_LINE) === b.indexOf('        language: r.language,') + '        language: r.language,'.length, 'bulk studio: not exactly one subtopic line right after language');
        b = b.replace(SUBTOPIC_LINE, '');
      }
      // IMAGE-SLOTS (owner, 16 Dec 2026): the 13 approved prompt pieces are put back before the hash (scripts/image-slots-prompt.cjs); the pin is the old one
      if (fn === 'function handleGeneratePrompt') b = require('./image-slots-prompt.cjs').promptBefore(b);
      if (fn === 'function handleValidateCsv') b = require('./image-slots-prompt.cjs').validateBefore(b); // IMPORTER-POLISH-B
      assert(sha16(b) === want, `bulk studio: ${fn} changed`);
    }
    const migs = fs.readdirSync(path.join(ROOT, 'supabase/migrations')).filter((f) => f.endsWith('.sql') && read(`supabase/migrations/${f}`).includes('fn_import_question_drafts'));
    const pinned = Object.keys(IMPORT_PIN.files).filter((f) => f.startsWith('supabase/')).map((f) => f.split('/').pop());
    assert(migs.length === pinned.length && migs.every((m) => pinned.includes(m)), `migrations touching fn_import_question_drafts: ${migs.join(', ')} (pinned: ${pinned.join(', ')})`);
  };
  await test('U-14 import mechanism unchanged: fn_import_question_drafts migrations, checks, columns, prompt, importer byte-pinned to main', async () => {
    ruleImportPinned(read);
    const bad = [
      ['csv parser touched', (f) => (f === 'lib/admin/csv-parser.ts' ? read(f) + '\n' : read(f))],
      ['an actions.ts line outside the upload changed', (f) => (f === 'app/(site)/admin/actions.ts' ? read(f).replace('"use server";', '"use server"; ') : read(f))],
      ['studio import function touched', (f) => (f === 'components/admin/admin-bulk-import-studio.tsx' ? read(f).replace('async function handleImportToDatabase() {', 'async function handleImportToDatabase() {\n    void 0;') : read(f))],
      ['a second field added next to the subtopic', (f) => (f === 'components/admin/admin-bulk-import-studio.tsx' ? read(f).replace('{ subtopic: r.confirmed_subtopic_id } : {}),', '{ subtopic: r.confirmed_subtopic_id } : {}),\n        topic: r.topic,') : read(f))],
    ];
    const missed = bad.filter(([, get]) => {
      try {
        ruleImportPinned(get);
        return true;
      } catch {
        return false;
      }
    });
    assert(missed.length === 0, `not caught: ${missed.map(([n]) => n).join('; ')}`);
    return `${Object.keys(IMPORT_PIN.files).length} files + actions.ts outside the upload + ${Object.keys(IMPORT_PIN.studioFns).length} studio functions; ${bad.length}/${bad.length} broken variants caught`;
  });

  await test('U-15 the panels: the server message is shown (never a bare "try again"), big files are shrunk first, no folder is sent', async () => {
    const studio = read('components/admin/admin-bulk-import-studio.tsx');
    const qm = read('components/admin/admin-question-manager.tsx');
    const up = fnBody(studio, 'async function handleFilesUpload');
    assert(up && up.includes('await prepareContentImage(file)') && up.includes('message: res.message ?? res.error') && up.includes('res.note ?? prepared.note'), 'studio: no preparation / message / note');
    assert(!/append\("folder"/.test(up) && !/uploadFolder/.test(studio), 'studio still sends / keeps a folder');
    assert(studio.includes('`Not uploaded — ${item.message || "try again"}`'), 'studio: the failure line does not show the reason');
    const h = fnBody(qm, 'const handleImageUpload = async');
    assert(h && h.includes('await prepareContentImage(file)') && !/append\("folder"/.test(h) && h.includes('(res.message ?? res.error)'), 'question editor: no preparation / sends a folder / hides the message');
    const prep = read('lib/images/content-image-prepare.ts');
    assert(prep.includes('if (!type) return { ok: false, message: M.notImage };') && prep.includes('if (file.size <= CONTENT_IMAGE_MAX_BYTES) return { ok: true, file };'), 'the preparation: sniff first, small files sent as they are');
    return 'studio + question editor';
  });

  // ───────────── CF-IMAGES-HEALTH Part 2 (owner, 2026-12-15): the binding fix + the masked error code ─────────────
  const IH = require(path.join(ROOT, 'lib/logos/image-health.ts'));
  const HEX_ALPHA = /^#([0-9a-f]{4}|[0-9a-f]{8})$/i;
  /** the logo pipeline + the health probe over a fake binding that answers #RRGGBBAA / #RGBA with 9432 (as the real one did) */
  const viaBinding = async (cfMod) => {
    const fb = fakeBinding();
    const load = async () => cfMod.makeCfSharp(fb);
    const logo = await LI.processLogo(await gpsJpeg(400, 300), load);
    const health = await IH.imagePipelineWorks({ loadSharp: load, processLogo: (b) => LI.processLogo(b, load) });
    return { fb, logo, health };
  };
  await test('U-16 root cause fixed: the pad background is rgba(…), never #RRGGBBAA (binding 9432) — logo + health probe work over the binding shim', async () => {
    const { fb, logo, health } = await viaBinding({ makeCfSharp });
    assert(logo.ok, `logo via the binding shim: ${JSON.stringify(logo).slice(0, 160)}`);
    assert(health === true, 'the health probe (/api/health/image) is false over the binding shim');
    const bgs = fb.calls.map((t) => t.background).filter(Boolean);
    assert(bgs.length > 0 && bgs.every((b) => /^rgba\(\d{1,3}, \d{1,3}, \d{1,3}, (0|1|0?\.\d+)\)$/.test(b)), `backgrounds sent: ${[...new Set(bgs)].join(', ')}`);
    // the letterbox stays transparent (what #00000000 meant)
    const raw = await sharp(logo.webp).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    assert(raw.info.width === 512 && raw.info.height === 512 && raw.data[3] === 0, `512 × 512 with a transparent corner (got ${raw.info.width}x${raw.info.height}, alpha ${raw.data[3]})`);
    // negative control: the old 8-digit hex colour → the fake binding refuses (9432) → logo + health fail
    const cfSrc = read('lib/images/cf-sharp.ts');
    const anchor = 'c ? `rgba(${channel(c.r)}, ${channel(c.g)}, ${channel(c.b)}, ${Math.max(0, Math.min(1, c.alpha ?? 1))})` : undefined;';
    assert(cfSrc.includes(anchor), 'cssColour anchor missing');
    const old = loadFrom('lib/images/cf-sharp.ts', cfSrc.replace(anchor, 'c ? "#" + [c.r, c.g, c.b, (c.alpha ?? 1) * 255].map((n) => Math.round(n).toString(16).padStart(2, "0")).join("") : undefined;'));
    const warn = console.warn;
    console.warn = () => {};
    let bad;
    try {
      bad = await viaBinding(old);
    } finally {
      console.warn = warn;
    }
    assert(!bad.logo.ok && bad.health === false && bad.fb.calls.some((t) => HEX_ALPHA.test(t.background || '')), 'negative control: the 8-digit hex variant was not caught');
    return `logo 512 × 512, transparent letterbox, health true; ${new Set(bgs).size} rgba background(s); old #RRGGBBAA variant caught`;
  });

  await test('U-17 a failure logs ONLY the masked binding code (9xxx): no message, path, name or secret; each pipeline with its label', async () => {
    const IE = require(path.join(ROOT, 'lib/images/image-error.ts'));
    const lines = [];
    const warn = console.warn;
    console.warn = (...a) => lines.push(a.map(String).join(' '));
    const SECRET = 'IMAGES_TRANSFORM_ERROR 9432: Bad request at /tmp/u/qa-admin@courage-library.test/logo.png key=sb_secret_abcdefghijklmnop';
    const leaky = async () => () => {
      const c = {};
      for (const op of ['rotate', 'resize', 'webp', 'png']) c[op] = () => c;
      c.metadata = async () => ({ format: 'png', width: 2000, height: 1000 });
      c.toBuffer = async () => {
        throw new Error(SECRET);
      };
      return c;
    };
    try {
      const big = await solid(2000, 1000).png().toBuffer();
      await LI.processLogo(big, leaky);
      await P.processHomePhoto(big, leaky);
      await B.processBrandImage('brand_header_logo', await solid(800, 200).png().toBuffer(), leaky);
      await CI.processContentImage(big, leaky);
      await LI.processLogo(big, DOWN); // brokenSharp: "IMAGES binding: 9412 internal error (simulated)"
    } finally {
      console.warn = warn;
    }
    const want = ['logo: processing failed, binding error 9432', 'photo: processing failed, binding error 9432', 'brand: processing failed, binding error 9432', 'content: processing failed, binding error 9432', 'logo: processing failed, binding error 9412'].map((s) => `[image] ${s}`);
    const got = lines.filter((l) => l.startsWith('[image]'));
    assert(want.every((w) => got.includes(w)), `logged: ${got.join(' | ')}`);
    assert(!lines.some((l) => /tmp|@|sb_secret|logo\.png|Bad request|IMAGES_TRANSFORM_ERROR/.test(l)), `something besides the code was logged: ${lines.join(' | ').slice(0, 200)}`);
    assert(IE.imageErrorCode(new Error('no code here')) === 'none' && IE.imageErrorCode('9520 x') === '9520' && IE.imageErrorCode(null) === 'none', 'imageErrorCode');
    for (const rel of ['lib/logos/logo-image.ts', 'lib/media/photo-image.ts', 'lib/brand/brand-image.ts', 'lib/images/content-image.ts', 'lib/images/cf-sharp.ts', 'lib/images/content-upload.ts', 'lib/images/clean.ts'])
      assert(!/console\.(log|error|info|debug)\(/.test(read(rel)) && !/console\.warn\(/.test(read(rel)), `${rel} logs on its own (only logImageError may)`);
    return `${got.length} lines, codes only (9432 / 9412); no message, path, address or key`;
  });

  /** the screenshot fixture: fixture builds only, 404 + refusing actions on production, stores nothing; real pages use the real actions */
  const FIXDIR = 'app/(image-upload-fixture)';
  const CODE = /\.[cm]?[jt]sx?$/;
  const isFixture = (f) => /\.fixture\.tsx?$/.test(f);
  const NOT_OURS = new Set(['node_modules', '.next', '.open-next', '.git', '.wrangler']);
  const walkCode = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => {
    const rel = d ? `${d}/${e.name}` : e.name;
    return e.isDirectory() ? (NOT_OURS.has(e.name) ? [] : walkCode(rel)) : CODE.test(e.name) ? [rel] : [];
  });
  /** the files on disk plus the planted ones ({ path: source }; a planted path wins over the file on disk) */
  const withPlanted = (dirs, plant) => [...new Set([...dirs.flatMap(walkCode), ...Object.keys(plant).filter((f) => dirs.some((d) => d === '' || f.startsWith(`${d}/`)))])];
  const sourceOf = (f, plant) => (Object.hasOwn(plant, f) ? plant[f] : read(f));
  /** no real page / component passes a replacement (IMAGE-SLOTS: a *.fixture.tsx is not a real page — it is built only with
   *  EXAM_UX_FIXTURE=1 and is a 404 on production, U-07 of ADMIN-UX-11; U-20 pins that nothing else is skipped) */
  const ruleRealPages = (plant = {}) => {
    const users = withPlanted(['app', 'components'], plant).filter((f) => !f.startsWith(`${FIXDIR}/`) && !/\.fixture\.tsx$/.test(f) && f !== 'components/admin/settings/brand-panel.tsx' && /\b(uploadImage|uploadAction)=\{/.test(sourceOf(f, plant)));
    assert(users.length === 0, `a real page replaces an upload action: ${users.join(', ')}`);
  };
  /** every module a file names: import / export … from, import type, import = require, import(), require() — read from the syntax tree */
  const importsOf = (f, src) => {
    const out = [];
    const visit = (n) => {
      if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier) out.push(n.moduleSpecifier.getText());
      else if (ts.isExternalModuleReference(n)) out.push(n.expression.getText());
      else if (ts.isImportTypeNode(n)) out.push(n.argument.getText());
      else if (ts.isCallExpression(n) && n.arguments.length && (n.expression.kind === ts.SyntaxKind.ImportKeyword || /^require(\.resolve)?$/.test(n.expression.getText()))) out.push(n.arguments[0].getText());
      ts.forEachChild(n, visit);
    };
    visit(ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true, /x$/.test(f) ? ts.ScriptKind.TSX : /\.[cm]?js$/.test(f) ? ts.ScriptKind.JS : ts.ScriptKind.TS));
    return out;
  };
  /** no non-fixture file imports a *.fixture file: only a file named *.fixture.ts(x) is left out of a deployed build, so an
   *  import would ship the fixture's code (and its replaced upload) inside a real page */
  const ruleFixtureImports = (plant = {}) => {
    const files = withPlanted([''], plant).filter((f) => !isFixture(f));
    const bad = [];
    for (const f of files) {
      const src = sourceOf(f, plant);
      if (!src.includes('.fixture')) continue;
      for (const m of importsOf(f, src)) if (/\.fixture(?=["'`./?]|$)/.test(m)) bad.push(`${f} → ${m}`);
    }
    assert(bad.length === 0, `a non-fixture file imports a fixture: ${bad.join('; ')}`);
    return files.length;
  };
  const ruleFixture = (src) => {
    const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
    const files = src.files || walk(FIXDIR);
    assert(files.length && files.every((f) => /\.fixture\.tsx?$/.test(f)), `a non-fixture file in ${FIXDIR}: ${files.filter((f) => !/\.fixture\.tsx?$/.test(f)).join(', ')}`);
    const page = src.page ?? read(`${FIXDIR}/dev/image-upload-fixture/page.fixture.tsx`);
    const act = src.actions ?? read(`${FIXDIR}/dev/image-upload-fixture/actions.fixture.ts`);
    assert(page.includes('if (process.env.APP_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();'), 'fixture page: production / fixture-build guard');
    assert(act.includes('const off = () => process.env.APP_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1";') && (act.match(/if \(off\(\)\) return/g) || []).length === 3, 'fixture actions: each refuses outside a local fixture build');
    assert(!/supabase|\.upload\(|storage\.from|createAdmin|\.rpc\(|fetch\(/i.test(act.replace(/\/\*\*[\s\S]*?\*\//g, '')), 'fixture actions reach Supabase / storage / the network');
    const studio = src.studio ?? read('components/admin/admin-bulk-import-studio.tsx');
    const brand = read('components/admin/settings/brand-panel.tsx');
    const drawer = read('components/admin/logos/logo-drawer.tsx');
    assert(studio.includes('uploadImage = uploadBulkImportImageAction }: Props)') && brand.includes('uploadAction = uploadBrandAssetAction }') && drawer.includes('uploadAction ? uploadAction(fd) : mode.kind === "ORG" ? uploadOrgLogoAction(fd)'), 'a panel does not default to the real action');
    ruleRealPages();
  };
  await test('U-18 screenshot fixture: fixture builds only, 404 / refusing actions on production, stores nothing; real pages keep the real actions', async () => {
    ruleFixture({});
    const page = read(`${FIXDIR}/dev/image-upload-fixture/page.fixture.tsx`);
    const act = read(`${FIXDIR}/dev/image-upload-fixture/actions.fixture.ts`);
    const muts = [
      ['page production guard removed', { page: page.replace('process.env.APP_ENV === "production" || ', '') }],
      ['an action stores', { actions: act.replace('const r = await processLogo(Buffer.from(f.b));', 'const r = await processLogo(Buffer.from(f.b)); await db.storage.from("org-logos").upload("x", r);') }],
      ['an action without its guard', { actions: act.replace('  if (off()) return OFF;\n  const f = await readFile(fd);\n  if (!f) return refuse("Choose an image file.");\n  const r = await processLogo', '  const f = await readFile(fd);\n  if (!f) return refuse("Choose an image file.");\n  const r = await processLogo') }],
      ['a non-fixture file in the group', { files: [`${FIXDIR}/dev/image-upload-fixture/page.fixture.tsx`, `${FIXDIR}/dev/image-upload-fixture/extra.tsx`] }],
      ['the studio defaults to another action', { studio: read('components/admin/admin-bulk-import-studio.tsx').replace('uploadImage = uploadBulkImportImageAction }: Props)', 'uploadImage = async () => ({ success: true }) }: Props)') }],
    ];
    for (const [n, m] of muts) if (m.actions !== undefined) assert(m.actions !== act, `mutation anchor missing: ${n}`);
    const missed = muts.filter(([, m]) => {
      try {
        ruleFixture(m);
        return true;
      } catch {
        return false;
      }
    });
    assert(missed.length === 0, `not caught: ${missed.map(([n]) => n).join('; ')}`);
    return `${muts.length}/${muts.length} broken variants caught`;
  });

  await test('U-20 IMAGE-GATE-SKIP-PIN: only *.fixture.tsx is skipped — 5 planted real pages are caught; no non-fixture file imports a fixture', async () => {
    const scanned = ruleFixtureImports();
    // the files on disk are really read: a planted file alone would not notice a folder that is no longer walked
    const onDisk = new Set(walkCode(''));
    const unread = ['app/layout.tsx', 'components/admin/admin-bulk-import-studio.tsx', 'lib/images/question-image.ts', 'services/question-factory/question-validation.service.ts', 'scripts/test_cf_images_health.cjs', 'middleware.ts', 'next.config.ts', 'worker.ts'].filter((f) => !onDisk.has(f));
    const dirs = fs.readdirSync(ROOT, { withFileTypes: true }).filter((e) => e.isDirectory() && !NOT_OURS.has(e.name)).map((e) => e.name);
    assert(unread.length === 0 && ['app', 'components', 'lib', 'services', 'actions', 'config', 'content', 'types', 'scripts'].every((d) => dirs.includes(d) && [...onDisk].some((f) => f.startsWith(`${d}/`))), `not scanned: ${unread.join(', ') || 'a code folder'}`);
    ruleRealPages();
    /** the rule on planted files must fail and name the planted file */
    const caught = (rule, what, f, src) => {
      let msg = null;
      try {
        rule({ [f]: src });
      } catch (e) {
        msg = String(e.message);
      }
      assert(msg !== null && msg.includes(f), `negative control not caught: ${what} (${f})${msg ? ` — ${msg}` : ''}`);
    };
    const passes = (rule, what, f, src) => {
      try {
        rule({ [f]: src });
      } catch (e) {
        throw new Error(`refused, but it is allowed: ${what} — ${e.message}`);
      }
    };
    // 1. the skip: real files that replace the upload action
    const replaces = '"use client";\nexport default function P() { return <Panel uploadImage={async () => ({ success: true })} />; }\n';
    const importer = 'app/(site)/admin/questions/add/bulk/page.tsx';
    const importerNow = read(importer);
    const importerBad = importerNow.replace('<AdminBulkImportStudio', '<AdminBulkImportStudio uploadImage={fake}');
    assert(importerBad !== importerNow, `control anchor missing in ${importer}`);
    const real = [
      ['a new real page', 'app/(site)/admin/zz-control/page.tsx', replaces],
      ['a new real component', 'components/admin/zz-control.tsx', replaces],
      ['a real page inside a fixture folder', 'app/(questions-fixture)/dev/questions-fixture/page.tsx', replaces],
      ['a look-alike name', 'components/admin/zz-fixture.tsx', replaces],
      ['the real importer page', importer, importerBad],
    ];
    for (const [what, f, src] of real) {
      assert(what === 'the real importer page' || !fs.existsSync(path.join(ROOT, f)), `${f} exists: choose another control path`);
      caught(ruleRealPages, what, f, src);
    }
    passes(ruleRealPages, 'a fixture file', 'components/admin/zz-control.fixture.tsx', replaces);
    // 2. the imports: every form, from every kind of file
    const X = 'components/admin/zz-control.tsx';
    const forms = [
      ['import', X, 'import { Q } from "./zz.fixture";\nexport const P = () => <Q />;'],
      ['import over several lines, @/ path', X, 'import {\n  Q,\n} from "@/components/admin/zz.fixture";\nexport const P = () => <Q />;'],
      ['import for its effect, with the extension', 'app/(site)/zz-control/page.tsx', "import './zz.fixture.tsx';\nexport default () => null;"],
      ['import type', 'lib/zz-control.ts', 'import type { Q } from "./zz.fixture";\nexport type R = Q;'],
      ['re-export', 'lib/zz-control.ts', 'export * from "./zz.fixture";'],
      ['lazy import', X, 'const Q = dynamic(() => import("./zz.fixture").then((m) => m.Q));\nexport const P = () => <Q />;'],
      ['lazy import with a template', X, 'export const P = (n: string) => import(`./${n}.fixture`);'],
      ['require', 'scripts/zz-control.cjs', "const { Q } = require('../app/zz.fixture');"],
      ['an import type query', 'types/zz-control.ts', 'export type R = import("../app/zz.fixture").Q;'],
    ];
    for (const [what, f, src] of forms) caught(ruleFixtureImports, what, f, src);
    passes(ruleFixtureImports, 'a fixture importing a fixture', 'app/(questions-fixture)/zz.fixture.tsx', 'import { Q } from "./yy.fixture";\nexport const P = () => <Q />;');
    passes(ruleFixtureImports, 'a path in a text or a comment', 'scripts/zz-control.cjs', "// import { Q } from './zz.fixture'\nconst f = 'app/zz/page.fixture.tsx';\nconst t = 'import x from \"./zz.fixture\"';");
    return `${scanned} non-fixture files, 0 import a fixture; ${real.length}/${real.length} planted real files and ${forms.length}/${forms.length} import forms caught`;
  });

  await test('U-19 stored files fit the owner\'s bucket limits (2026-12-15): content WebP <= 1 MB (lower qualities, then a clear refusal); brand mark <= 1 MB', async () => {
    const R = require(path.join(ROOT, 'lib/images/content-image-rules.ts'));
    assert(R.CONTENT_IMAGE_STORED_MAX_BYTES === 1024 * 1024 && JSON.stringify(R.CONTENT_IMAGE_FALLBACK_QUALITIES) === '[70,55,40]', 'content stored cap / fallback qualities');
    // a tall, detailed figure: 835 KB in, re-encoded at q85 it was 2.3 MB (over question-images' 2 MB) before this rule
    const rnd = (w, h, seed) => { const b = Buffer.alloc(w * h * 3); let x = seed; for (let i = 0; i < b.length; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; b[i] = x >> 23; } return b; };
    const tall = await sharp(rnd(1600, 15000, 7), { raw: { width: 1600, height: 15000, channels: 3 } }).blur(2).jpeg({ quality: 20 }).toBuffer();
    assert(tall.length <= 1024 * 1024, `fixture ${tall.length} B`);
    const q85 = await sharp(tall).webp({ quality: 85, effort: 4 }).toBuffer();
    const c = await CI.processContentImage(new Uint8Array(tall));
    assert(c.ok ? c.webp.length <= 1024 * 1024 : c.code === 'TOO_LARGE' && c.message === R.CONTENT_IMAGE_MESSAGES.tooDetailed, `tall figure: ${c.ok ? c.webp.length + ' B stored' : c.code}`);
    // a figure that cannot fit at any quality is refused with the message, never stored oversize (tiny cap via a mutated rule)
    const src = read('lib/images/content-image-rules.ts');
    assert(src.includes('export const CONTENT_IMAGE_STORED_MAX_BYTES = 1024 * 1024;'), 'rule anchor');
    const cis = read('lib/images/content-image.ts');
    assert(/for \(const q of CONTENT_IMAGE_FALLBACK_QUALITIES\) \{\n\s+if \(out\.data\.length <= CONTENT_IMAGE_STORED_MAX_BYTES\) break;\n\s+out = await encode\(q\);\n\s+\}\n\s+if \(out\.data\.length > CONTENT_IMAGE_STORED_MAX_BYTES\) return \{ ok: false, code: "TOO_LARGE", message: M\.tooDetailed \};/.test(cis), 'content pipeline: the fallback loop + refusal');
    const tiny = loadFrom('lib/images/content-image.ts', cis.replace(/CONTENT_IMAGE_STORED_MAX_BYTES\) /g, '100) ').replace('out.data.length > CONTENT_IMAGE_STORED_MAX_BYTES', 'out.data.length > 100'));
    const t = await tiny.processContentImage(new Uint8Array(await gpsJpeg(800, 600)));
    assert(!t.ok && t.code === 'TOO_LARGE' && t.message === R.CONTENT_IMAGE_MESSAGES.tooDetailed, `over the cap at every quality: ${JSON.stringify(t).slice(0, 120)}`);
    // the brand mark: <= 1 MB or refused
    const BR = require(path.join(ROOT, 'lib/brand/brand-rules.ts'));
    assert(BR.BRAND_STORED_MAX_BYTES === 1024 * 1024 && /if \(main\.length > BRAND_STORED_MAX_BYTES\) return \{ ok: false, message: BRAND_MESSAGES\.tooDetailed \};/.test(read('lib/brand/brand-image.ts')), 'brand mark: stored cap');
    return `tall figure ${(tall.length / 1024) | 0} KB in → q85 would be ${(q85.length / 1024) | 0} KB → ${c.ok ? `stored ${(c.webp.length / 1024) | 0} KB` : 'refused (too detailed)'}; over-cap refusal proven; brand mark capped`;
  });
  console.log(`\nCF-IMAGES-HEALTH upload messages: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
