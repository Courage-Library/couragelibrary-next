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
      ['brand processing outside the try (throws)', () => ({ LI, P, B: loadFrom('lib/brand/brand-image.ts', mutOf(SRC.brand, '  try {\n    return await encodeBrand(sharp, key, input);\n  } catch {', '  const r = await encodeBrand(sharp, key, input);\n  try {\n    return r;\n  } catch {')) })],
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
  console.log(`\nCF-IMAGES-HEALTH upload messages: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
