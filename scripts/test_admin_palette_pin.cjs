#!/usr/bin/env node
/**
 * ADMIN-PALETTE-PIN gate — DESIGN-V2-1 P1 (owner 19 Dec 2026): the student side moves to palette v3, the admin is PINNED
 * to its current look (palette B) until lane ADMIN-PALETTE-V3. "The P1 gate must prove no admin page changes colour."
 * Offline, deterministic; reads source files only. The pixel proof (admin fixture screenshots before / after, 0 changed
 * pixels outside the student previews) is the owner's approval step, not this gate.
 *   P-1 the frozen palette-B copy is intact (scripts/design/palette-b-snapshot.json: 449 tokens, known anchors)
 *   P-2 app/(site)/admin/admin-palette-pin.css is exactly what scripts/design/gen-admin-palette-pin.cjs writes
 *   P-3 inside the admin every --color-* token resolves to its palette-B value (pin value, else the root value)
 *   P-4 inside the 3 student previews every token resolves to today's student (palette v3) value (owner answer 3)
 *   P-5 every admin surface carries the marker and imports the pin: the admin layout shell, the /admin/mfa frame,
 *       every admin fixture layout; no student file carries the marker
 *   P-6 exactly the 3 approved student previews carry data-student-preview, all inside admin code
 *   P-7 the pin lives only in the admin sheet: app/globals.css has no data-palette rule, no student layout imports it
 *   P-8 self-test: a pin missing one token, or one wrong value, is caught by P-3
 *   P-9 the retired palette-B tokens (DESIGN-V2-1 P2: the three 4 Dec coin tokens) are gone from app/globals.css and no
 *       file in app/ or components/ names them (negative control: one in an admin file fails)
 * Run: node scripts/test_admin_palette_pin.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { parseVars, resolveAll } = require('./lib/palette-tokens.cjs');
const { build, OUT, RETIRED } = require('./design/gen-admin-palette-pin.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = (r) => fs.readFileSync(path.join(ROOT, r), 'utf8').replace(/\r\n/g, '\n');
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');
let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    const info = fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 2000)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
function walk(dir, rx) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' || e.name.startsWith('.') ? [] : walk(p, rx);
    return rx.test(e.name) ? [p] : [];
  });
}

const PIN_REL = rel(OUT);
const B = JSON.parse(read('scripts/design/palette-b-snapshot.json')).colors;
const V3 = resolveAll(parseVars(read('app/globals.css')));
// the declarations of one rule of the pin sheet (literal values only: the generator writes hex)
function ruleVars(css, selector) {
  const at = css.indexOf(`\n${selector} {\n`);
  if (at < 0) return null;
  const body = css.slice(at + selector.length + 4, css.indexOf('\n}', at + 1));
  const out = {};
  for (const m of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim().toLowerCase();
  return out;
}
function adminMismatches(pin) {
  return Object.keys(B).filter((k) => !RETIRED.includes(k) && (pin[k] || V3[k]) !== B[k]);
}
// a retired token named anywhere in app/ or components/ (a class like bg-cl-coin, or var(--color-cl-coin))
function retiredUses(override = {}) {
  const files = [...walk(path.join(ROOT, 'app'), /\.(?:tsx?|css)$/), ...walk(path.join(ROOT, 'components'), /\.(?:tsx?|css)$/)].map(rel).filter((r) => !/admin-palette-pin\.css$/.test(r));
  const bad = [];
  for (const r of [...files, ...Object.keys(override).filter((k) => !files.includes(k))]) {
    const s = (override[r] ?? read(r)).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const k of RETIRED) if (new RegExp(`(?<![\\w])${k.replace(/^color-/, '')}(?![\\w-])`).test(s)) bad.push(`${r}: ${k}`);
  }
  return bad;
}

console.log('ADMIN-PALETTE-PIN (DESIGN-V2-1 P1: student on palette v3, admin pinned to palette B)');

test('P-1 the frozen palette-B copy is intact (449 tokens, known anchors)', () => {
  const n = Object.keys(B).length;
  const anchors = { 'color-primary-700': '#1d4ed8', 'color-primary-900': '#0b1b4d', 'color-ink-50': '#f7f8fc', 'color-ink-900': '#0b1b4d', 'color-accent-400': '#22c7dc', 'color-brand': '#1d4ed8', 'color-canvas': '#f7f8fc', 'color-blue-600': '#2563eb', 'color-slate-500': '#64708a', 'color-cl-blue': '#475bff' };
  const off = Object.entries(anchors).filter(([k, v]) => B[k] !== v).map(([k, v]) => `${k} ${B[k]} (want ${v})`);
  assert(n === 449 && off.length === 0, `tokens ${n} (want 449)${off.length ? '; ' + off.join(', ') : ''}`);
  return `${n} tokens`;
});

const pinCss = fs.existsSync(OUT) ? read(PIN_REL) : '';
const adminPin = ruleVars(pinCss, '[data-palette="b"]') || {};
const rootPin = ruleVars(pinCss, ':root:has([data-palette="b"])') || {};
const previewPin = ruleVars(pinCss, '[data-palette="b"] [data-student-preview]') || {};

test('P-2 the pin sheet is exactly what the generator writes (in sync with app/globals.css)', () => {
  assert(pinCss, `${PIN_REL} missing`);
  const { css, changed } = build();
  assert(css === pinCss, `${PIN_REL} is out of date — run node scripts/design/gen-admin-palette-pin.cjs`);
  return `${changed.length} tokens pinned`;
});

test('P-3 inside the admin every --color-* token resolves to its palette-B value', () => {
  const bad = adminMismatches(adminPin);
  const badRoot = adminMismatches(rootPin);
  assert(bad.length === 0 && badRoot.length === 0, `marker rule: ${bad.slice(0, 8).join(', ') || 'ok'}; :root:has rule: ${badRoot.slice(0, 8).join(', ') || 'ok'}`);
  const changed = Object.keys(B).filter((k) => !RETIRED.includes(k) && V3[k] !== B[k]).length;
  assert(changed >= 100, `only ${changed} tokens differ from palette B — is the student remap in app/globals.css?`);
  return `${Object.keys(B).length} / ${Object.keys(B).length} tokens = palette B (${changed} via the pin, ${RETIRED.length} retired, the rest unchanged at the root)`;
});

test('P-4 inside the 3 student previews every token resolves to the student (palette v3) value', () => {
  const bad = Object.keys(B).filter((k) => (previewPin[k] || adminPin[k] || V3[k]) !== V3[k]);
  assert(bad.length === 0, bad.slice(0, 10).join(', '));
  return `${Object.keys(previewPin).length} tokens re-declared to palette v3`;
});

const fixtureLayouts = fs
  .readdirSync(path.join(ROOT, 'app'))
  .filter((d) => /^\(.*fixture\)$/.test(d))
  .map((d) => `app/${d}/layout.fixture.tsx`)
  .filter((r) => fs.existsSync(path.join(ROOT, r)));
const isAdminFixture = (r) => /import "\.\.\/\(site\)\/admin\/admin-buttons\.css";/.test(read(r)) || r === 'app/(mfa-fixture)/layout.fixture.tsx';

test('P-5 every admin surface carries the marker and imports the pin; no student file carries it', () => {
  const bad = [];
  const need = [
    ['app/(site)/admin/layout.tsx', /import "\.\/admin-palette-pin\.css";/, /<div data-admin-shell="" data-palette="b" /],
    ['app/(site)/(admin-auth)/admin/layout.tsx', /import "\.\.\/\.\.\/admin\/admin-palette-pin\.css";/, /<AdminAuthFrame>/],
    ['components/admin/mfa/admin-auth-frame.tsx', null, /<div data-admin-auth="" data-palette="b" /],
  ];
  for (const [r, imp, mark] of need) {
    const s = read(r);
    if (imp && !imp.test(s)) bad.push(`${r}: no pin import`);
    if (!mark.test(s)) bad.push(`${r}: no marker`);
  }
  const adminFx = fixtureLayouts.filter(isAdminFixture);
  for (const r of adminFx) {
    const s = read(r);
    if (!/import "\.\.\/\(site\)\/admin\/admin-palette-pin\.css";/.test(s)) bad.push(`${r}: no pin import`);
    if (!/<(?:main|div) data-palette="b" /.test(s)) bad.push(`${r}: no marker on its outer element`);
  }
  assert(adminFx.length >= 15, `admin fixture layouts ${adminFx.length} (min 15)`);
  const isAdmin = (r) => r.startsWith('app/(site)/admin/') || r.startsWith('components/admin/') || r.startsWith('app/(site)/(admin-auth)/') || adminFx.some((f) => r.startsWith(path.posix.dirname(f) + '/'));
  for (const f of [...walk(path.join(ROOT, 'app'), /\.tsx?$/), ...walk(path.join(ROOT, 'components'), /\.tsx?$/)]) {
    const r = rel(f);
    if (/data-palette=/.test(read(r)) && !isAdmin(r)) bad.push(`${r}: student file carries data-palette`);
  }
  assert(bad.length === 0, bad.join('; '));
  return `admin layout + /admin/mfa frame + ${adminFx.length} admin fixtures`;
});

test('P-6 exactly the 3 approved student previews carry data-student-preview (owner answer 3)', () => {
  const want = ['components/admin/design-system/design-system-preview.tsx', 'components/admin/knowledge/knowledge-document.tsx', 'components/admin/lessons/exam-notes-editor.tsx'];
  const have = [...walk(path.join(ROOT, 'app'), /\.tsx$/), ...walk(path.join(ROOT, 'components'), /\.tsx$/)]
    .map(rel)
    .filter((r) => /data-student-preview=""/.test(read(r)))
    .sort();
  assert(JSON.stringify(have) === JSON.stringify(want), `found: ${have.join(', ')}`);
  return '/admin/system/design · /admin/knowledge/[id] preview · /admin/exams/notes';
});

test('P-7 the pin lives only in the admin sheet (root stylesheet untouched, no student import)', () => {
  assert(!/data-palette/.test(read('app/globals.css')), 'app/globals.css has a data-palette rule');
  const importers = [...walk(path.join(ROOT, 'app'), /\.tsx?$/), ...walk(path.join(ROOT, 'components'), /\.tsx?$/)].map(rel).filter((r) => /admin-palette-pin\.css/.test(read(r)));
  const ok = (r) => r.startsWith('app/(site)/admin/') || r.startsWith('app/(site)/(admin-auth)/') || fixtureLayouts.filter(isAdminFixture).includes(r);
  const bad = importers.filter((r) => !ok(r));
  assert(bad.length === 0, `imported outside the admin: ${bad.join(', ')}`);
  return `${importers.length} admin importers`;
});

test('P-8 self-test: a pin missing one token, or with one wrong value, is caught', () => {
  const keys = Object.keys(adminPin);
  assert(keys.length > 0, 'empty pin');
  const drop = { ...adminPin };
  delete drop[keys[0]];
  const wrong = { ...adminPin, [keys[1]]: '#000000' };
  assert(adminMismatches(drop).includes(keys[0]), 'a missing token was not caught');
  assert(adminMismatches(wrong).includes(keys[1]), 'a wrong value was not caught');
  return '2 / 2 caught';
});

test('P-9 the retired palette-B tokens (DESIGN-V2-1 P2: the 4 Dec coin) are gone and nothing names them', () => {
  const left = RETIRED.filter((k) => V3[k]);
  assert(left.length === 0, `still in app/globals.css: ${left.join(', ')}`);
  const bad = retiredUses();
  assert(bad.length === 0, bad.join('; '));
  // negative control: an admin file that uses a retired token is caught
  const probe = 'app/(site)/admin/_probe.tsx';
  assert(retiredUses({ [probe]: '<span className="bg-cl-coin-deep" />' }).some((b) => b.startsWith(probe)), 'a retired token in an admin file was not caught');
  return `${RETIRED.length} retired, 0 uses (negative control caught)`;
});

console.log(`\nADMIN-PALETTE-PIN: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
