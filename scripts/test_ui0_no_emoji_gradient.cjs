#!/usr/bin/env node
/**
 * UI0-NO-EMOJI-GRADIENT gate (UI-0 FOUNDATION; principles "calm study desk", owner 31 Dec 2026: "no emoji, no exclamation
 * marks", "no gradients inside the app") — offline, source only.
 *   NE-1 the strict zone (the new student pieces, the student shell, its stylesheet, its nav rules, the focus group):
 *        ZERO emoji, ZERO gradients, ZERO raw colour literals (tokens only), ZERO "!" in visible copy. Allowed glyphs: the
 *        typographic marks ✓ ✕ › ‹ → ▾ ▴ (they are text, not emoji).
 *   NE-2 the ratchet over the rest of the student code (app/(site) minus admin + dev, app/(exam), app/(public),
 *        app/(focus), components minus admin + ui primitives; fixtures excluded): the number of files with an emoji and
 *        the number of gradient uses may only go DOWN from the baseline below. When the INFO line says a count is lower,
 *        lower the baseline in the same change (never raise it).
 *   NE-3 negative controls
 * Run: node scripts/test_ui0_no_emoji_gradient.cjs
 */
'use strict';
const { read, runner, assert, controls, walk } = require('./lib/ui0-harness.cjs');

// baseline measured on the UI-0 branch (31 Dec 2026, after the mock hub's rewards card left): only goes down
const BASELINE = { emojiFiles: 6, gradientUses: 42 };

const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{2B55}\u{FE0F}]/gu;
const ALLOWED = new Set(['✓', '✕']);
const GRADIENT = /linear-gradient|radial-gradient|conic-gradient|\bbg-gradient-to-|\bbg-(?:linear|radial|conic)-|\bhero-gradient\b|\bbrand-gradient\b|\bmission-gradient\b|\bauth-gradient\b|--cl-band\b|--cl-grad-|\bgradient-hero\b/g;
const COLOUR = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/;

const isComment = (l) => /^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l);
const codeLines = (src) => src.split('\n').filter((l) => !isComment(l));
const emojiIn = (src) => codeLines(src).flatMap((l) => (l.match(EMOJI) || []).filter((c) => !ALLOWED.has(c)));
const gradientsIn = (src) => codeLines(src).reduce((n, l) => n + (l.match(GRADIENT) || []).length, 0);

const STRICT = () => [
  ...walk('components/student', /\.(tsx|ts|css)$/),
  'components/nav/student-shell.tsx',
  'components/nav/student-nav-enhancer.tsx',
  'app/nav-student.css',
  'lib/nav/student-nav.ts',
  ...walk('app/(focus)', /\.(tsx|ts)$/).filter((f) => !/\/page\.tsx$|drill-client\.tsx$/.test(f)),
];
const R = runner('UI0-NO-EMOJI-GRADIENT — no emoji, no gradient in the student pieces; a ratchet for the rest');

// ------------------------------------------------------------------ NE-1
function checkStrict(files = STRICT(), readFn = read) {
  const bad = [];
  for (const f of files) {
    const src = readFn(f);
    const e = emojiIn(src);
    if (e.length) bad.push(`${f}: emoji ${e.join('')}`);
    if (gradientsIn(src)) bad.push(`${f}: a gradient`);
    const lit = codeLines(src).find((l) => COLOUR.test(l.replace(/var\(--[a-z0-9-]+\)/g, '')));
    if (lit) bad.push(`${f}: a raw colour (${lit.trim().slice(0, 60)})`);
    if (/\.tsx$/.test(f)) {
      const bang = codeLines(src).find((l) => />[^<{]*[A-Za-z]![^=]/.test(l) || /"[A-Z][^"]*[a-z]!"/.test(l));
      if (bang) bad.push(`${f}: an exclamation mark in copy (${bang.trim().slice(0, 60)})`);
    }
  }
  assert(bad.length === 0, bad.join(' | '));
  return `${files.length} files clean`;
}
R.test('NE-1 strict zone: no emoji, gradient, raw colour or "!"', () => checkStrict());

// ------------------------------------------------------------------ NE-2
const STUDENT = () =>
  [
    ...walk('app/(site)', /\.(tsx|ts|css)$/).filter((f) => !/^app\/\(site\)\/(admin|\(admin-auth\)|dev)\//.test(f)),
    ...walk('app/(exam)', /\.(tsx|ts|css)$/),
    ...walk('app/(public)', /\.(tsx|ts|css)$/),
    ...walk('app/(focus)', /\.(tsx|ts|css)$/),
    ...walk('components', /\.(tsx|ts|css)$/).filter((f) => !/^components\/(admin|ui)\//.test(f)),
  ].filter((f) => !/fixture/.test(f));
function measure(files = STUDENT(), readFn = read) {
  let emojiFiles = 0;
  let gradientUses = 0;
  const where = [];
  for (const f of files) {
    const src = readFn(f);
    if (emojiIn(src).length) {
      emojiFiles++;
      where.push(f);
    }
    gradientUses += gradientsIn(src);
  }
  return { emojiFiles, gradientUses, where, files: files.length };
}
function checkRatchet(m = measure()) {
  assert(m.files > 300, `only ${m.files} student files scanned (wrong folder?)`);
  assert(m.emojiFiles <= BASELINE.emojiFiles, `emoji in ${m.emojiFiles} student files > baseline ${BASELINE.emojiFiles} (new: ${m.where.join(', ')})`);
  assert(m.gradientUses <= BASELINE.gradientUses, `${m.gradientUses} gradient uses > baseline ${BASELINE.gradientUses}`);
  const lower = [];
  if (m.emojiFiles < BASELINE.emojiFiles) lower.push(`emojiFiles ${BASELINE.emojiFiles} → ${m.emojiFiles}`);
  if (m.gradientUses < BASELINE.gradientUses) lower.push(`gradientUses ${BASELINE.gradientUses} → ${m.gradientUses}`);
  if (lower.length) console.log(`UI0-NO-EMOJI-GRADIENT: INFO lower the baseline: ${lower.join(', ')}`);
  return `${m.files} files: emoji in ${m.emojiFiles} (≤ ${BASELINE.emojiFiles}), ${m.gradientUses} gradient uses (≤ ${BASELINE.gradientUses})`;
}
R.test('NE-2 ratchet over the rest of the student code', () => checkRatchet());

// ------------------------------------------------------------------ NE-3
R.test('NE-3 negative controls', () =>
  controls([
    ['an emoji in a piece', () => checkStrict(undefined, (f) => (f.endsWith('states.tsx') ? read(f).replace('Retry\n', 'Retry 🔁\n') : read(f)))],
    ['a gradient in the shell CSS', () => checkStrict(undefined, (f) => (f === 'app/nav-student.css' ? read(f).replace('background: var(--color-cl-white);\n  border-top', 'background: linear-gradient(var(--color-cl-blue), var(--color-cl-white));\n  border-top') : read(f)))],
    ['a gradient class in a piece', () => checkStrict(undefined, (f) => (f.endsWith('buttons.tsx') ? `${read(f)}\nexport const X = () => <i data-x="bg-gradient-to-r" />;\n` : read(f)))],
    ['a raw colour in the student sheet', () => checkStrict(undefined, (f) => (f.endsWith('components/student/student-ui.css') ? read(f).replace('background: var(--color-cl-blue);', 'background: #475bff;') : read(f)))],
    ['an exclamation mark in copy', () => checkStrict(undefined, (f) => (f.endsWith('focus-frame.tsx') ? read(f).replace('<span>Close</span>', '<span>Close now!</span>') : read(f)))],
    ['one more file with an emoji', () => checkRatchet({ ...measure(), emojiFiles: BASELINE.emojiFiles + 1 })],
    ['one more gradient', () => checkRatchet({ ...measure(), gradientUses: BASELINE.gradientUses + 1 })],
    ['scan finds no files', () => checkRatchet({ emojiFiles: 0, gradientUses: 0, where: [], files: 0 })],
  ])
);

R.done('UI0-NO-EMOJI-GRADIENT');
