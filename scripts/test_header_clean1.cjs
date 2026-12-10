#!/usr/bin/env node
/**
 * HEADER-CLEAN-1 — the clean public header (owner-approved design, 2026-12-10). Static + server-render gate (no browser,
 * no network) over components/nav/visitor-header.tsx and app/nav.css:
 *   HC-1 no nav container box: .cl-vh__nav has no border, background, shadow, padding or rounded box in any rule
 *   HC-2 states by text colour only: .cl-vh__link default cl-slate, hover cl-charcoal, aria-current="page" cl-blue /
 *        cl-blue-text + font-weight 600; no underline, no per-item pill (background / shadow / border) on any link rule;
 *        keyboard focus keeps a visible outline
 *   HC-3 the bar's language button is plain: no circle / border, transparent, cl-slate; hover cl-charcoal on a light
 *        cl-* background; the menu still offers English → "/" and हिंदी → "/hi"
 *   HC-4 aria-current: the server-rendered header marks exactly the active desktop item (and none when nothing is active)
 *   HC-5 contrast (LL-7 style): default, hover and current text colours reach WCAG AA 4.5:1 on white and on cl-cloud
 *   HC-6 negative controls: each broken variant is caught
 * Run: node scripts/test_header_clean1.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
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
    results.push(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 900)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

const CSS_FILE = 'app/nav.css';
const GLOBALS = 'app/globals.css';
const VH_REL = 'components/nav/visitor-header.tsx';

// ------------------------------------------------------------------ a small CSS reader (rules + one @media level)
/** → [{ media, sel, decls: {prop: value} }] for every selector of every rule; @keyframes skipped */
function rules(css) {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  let i = 0;
  const block = (from) => {
    // returns index after the matching "}"
    let depth = 0;
    for (let j = from; j < src.length; j++) {
      if (src[j] === '{') depth++;
      else if (src[j] === '}' && --depth === 0) return j + 1;
    }
    throw new Error('unbalanced braces in the CSS');
  };
  const walk = (start, end, media) => {
    let k = start;
    while (k < end) {
      const open = src.indexOf('{', k);
      if (open < 0 || open >= end) break;
      const head = src.slice(k, open).trim();
      const close = block(open);
      if (head.startsWith('@media') || head.startsWith('@supports')) walk(open + 1, close - 1, head);
      else if (!head.startsWith('@')) {
        const decls = {};
        for (const d of src.slice(open + 1, close - 1).split(';')) {
          const c = d.indexOf(':');
          if (c > 0) decls[d.slice(0, c).trim()] = d.slice(c + 1).trim();
        }
        for (const sel of head.split(',').map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean)) out.push({ media, sel, decls });
      }
      k = close;
    }
  };
  walk(i, src.length, null);
  return out;
}
const declsOf = (rs, pred) => rs.filter((r) => pred(r.sel));
const merged = (rs, pred) => Object.assign({}, ...declsOf(rs, pred).map((r) => r.decls));

// ------------------------------------------------------------------ HC-1
const BOX = ['border', 'border-width', 'border-style', 'border-color', 'background', 'background-color', 'box-shadow', 'border-radius', 'outline'];
const none = (v) => v === undefined || /^(0|0px|none|transparent)$/.test(v);
function checkNoBox(o = {}) {
  const rs = rules(o.css ?? read(CSS_FILE));
  const nav = declsOf(rs, (s) => s === '.cl-vh__nav');
  assert(nav.length > 0, 'no .cl-vh__nav rule');
  for (const r of nav) {
    for (const p of BOX) assert(none(r.decls[p]), `.cl-vh__nav${r.media ? ` (${r.media})` : ''} has a box: ${p}: ${r.decls[p]}`);
    assert(none(r.decls.padding), `.cl-vh__nav${r.media ? ` (${r.media})` : ''} has padding ${r.decls.padding} (the old pill)`);
  }
  return `${nav.length} .cl-vh__nav rule(s), none draws a box`;
}

// ------------------------------------------------------------------ HC-2
const SLATE = /^var\(--color-cl-slate\)$/;
const INK = /^var\(--color-cl-charcoal\)$/;
const BLUE = /^var\(--color-cl-blue(-text)?\)$/;
function checkStates(o = {}) {
  const rs = rules(o.css ?? read(CSS_FILE));
  const linkRules = declsOf(rs, (s) => /(^|\s)\.cl-vh__link(?![\w-])/.test(s) && !/\.cl-vh__chev$/.test(s));
  for (const r of linkRules) {
    for (const p of ['background', 'background-color', 'box-shadow', 'border', 'border-color', 'border-bottom'])
      assert(none(r.decls[p]), `${r.sel} has a per-item pill / line: ${p}: ${r.decls[p]}`);
    assert(!/underline/.test(r.decls['text-decoration'] || '') && !/underline/.test(r.decls['text-decoration-line'] || ''), `${r.sel} is underlined`);
  }
  const base = merged(rs, (s) => s === '.cl-vh__link');
  const hover = merged(rs, (s) => s === '.cl-vh__link:hover');
  const cur = merged(rs, (s) => s === '.cl-vh__link[aria-current="page"]');
  assert(SLATE.test(base.color || ''), `default link colour must be cl-slate (is ${base.color})`);
  assert(INK.test(hover.color || ''), `hover link colour must be cl-charcoal (is ${hover.color})`);
  assert(BLUE.test(cur.color || ''), `current link colour must be cl-blue / cl-blue-text (is ${cur.color})`);
  assert(cur['font-weight'] === '600', `current link weight must be 600 (is ${cur['font-weight']})`);
  const focus = merged(rs, (s) => s === '.cl-vh a:focus-visible');
  assert(/^2px solid var\(--color-cl-blue\)$/.test(focus.outline || ''), `keyboard focus must keep a visible outline (is ${focus.outline})`);
  const lost = declsOf(rs, (s) => /\.cl-vh__link.*:focus/.test(s)).find((r) => /^(0|none)$/.test(r.decls.outline || ''));
  assert(!lost, `${lost && lost.sel} removes the focus ring`);
  return `${linkRules.length} link rules, no pill / underline; slate → charcoal → ${cur.color} 600; focus ring kept`;
}

// ------------------------------------------------------------------ HC-3 + HC-4 (render)
const STUBS = {
  'next/link': { __esModule: true, default: ({ href, children, prefetch, ...p }) => React.createElement('a', { href: String(href), ...p }, children) },
  './visitor-nav-enhancer': { VisitorNavEnhancer: () => null },
};
function loadTs(rel, src) {
  const file = path.join(ROOT, rel);
  const js = ts.transpileModule(src ?? read(rel), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m.require = (id) => {
    if (Object.prototype.hasOwnProperty.call(STUBS, id)) return STUBS[id];
    let t = null;
    if (id.startsWith('@/')) t = id.slice(2);
    else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
    if (t !== null) {
      const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
      if (!cand) throw new Error(`unresolved ${id}`);
      return loadTs(cand);
    }
    return require(id);
  };
  m._compile(js, file);
  return m.exports;
}
function render(props = {}, vhSrc) {
  const VN = loadTs('lib/nav/visitor-nav.ts');
  const L = loadTs('content/nav/labels.ts');
  const VH = loadTs(VH_REL, vhSrc);
  const t = L.NAV_EN;
  return renderToStaticMarkup(
    React.createElement(VH.VisitorHeader, { t, homeHref: '/', langSwitch: true, categories: VN.navCategories(t, null), start: VN.startAction(t, true), auth: 'hint', ...props }),
  );
}
/** the desktop <nav class="cl-vh__nav"> … </nav> */
const deskNav = (html) => {
  const m = /<nav class="cl-vh__nav"[^>]*>([\s\S]*?)<\/nav>/.exec(html);
  assert(m, 'no desktop <nav class="cl-vh__nav"> in the rendered header');
  return m[1];
};

function checkLang(o = {}) {
  const rs = rules(o.css ?? read(CSS_FILE));
  const btn = { ...merged(rs, (s) => s === '.cl-lang__btn'), ...merged(rs, (s) => s === '.cl-vh__lang--bar .cl-lang__btn') };
  assert(/^(0|none)$/.test(btn.border || ''), `the bar's language button still has a border / circle (border: ${btn.border})`);
  assert(/^transparent$/.test(btn.background || ''), `the bar's language button must sit on the header (background: ${btn.background})`);
  assert(SLATE.test(btn.color || ''), `the bar's language button must be cl-slate (is ${btn.color})`);
  assert(!/999px|50%/.test(btn['border-radius'] || ''), `the bar's language button is still round (border-radius: ${btn['border-radius']})`);
  const hov = merged(rs, (s) => s === '.cl-vh__lang--bar .cl-lang__btn:hover');
  assert(INK.test(hov.color || ''), `language hover must be cl-charcoal (is ${hov.color})`);
  assert(/^var\(--color-cl-(cloud|line|blue-tint)\)$/.test(hov.background || ''), `language hover needs a light cl-* background (is ${hov.background})`);
  const html = render({}, o.vh);
  const bar = /<details class="cl-lang cl-vh__lang cl-vh__lang--bar"[\s\S]*?<\/details>/.exec(html);
  assert(bar, 'no language switch in the bar');
  assert(/<summary class="cl-lang__btn"[^>]*aria-label="[^"]+"/.test(bar[0]) && /class="cl-lang__globe"/.test(bar[0]) && /class="cl-lang__code">EN</.test(bar[0]) && /class="cl-vh__chev"/.test(bar[0]), 'the button must be globe + "EN" + chevron, labelled');
  assert(/<a href="\/" hrefLang="en" lang="en"/i.test(bar[0]) && /<a href="\/hi" hrefLang="hi" lang="hi"/i.test(bar[0]), 'the menu must offer English → "/" and हिंदी → "/hi"');
  return 'plain globe + EN + chevron (no border, transparent, slate); hover charcoal on a light background; EN / हिंदी links kept';
}

function checkCurrent(o = {}) {
  // every item, Memory Lock included (its flag is read on the server at render time)
  const prev = process.env.MEMORY_LOCK_ENABLED;
  process.env.MEMORY_LOCK_ENABLED = 'true';
  try {
    return checkCurrentItems(o);
  } finally {
    if (prev === undefined) delete process.env.MEMORY_LOCK_ENABLED;
    else process.env.MEMORY_LOCK_ENABLED = prev;
  }
}
function checkCurrentItems(o) {
  const keys = [...deskNav(render({}, o.vh)).matchAll(/data-nav-key="([^"]+)"/g)].map((m) => m[1]);
  assert(keys.length >= 4, `too few desktop items: ${keys.join(',')}`);
  for (const k of keys) {
    const nav = deskNav(render({ active: k }, o.vh));
    const cur = [...nav.matchAll(/<a\b[^>]*aria-current="page"[^>]*>/g)].map((m) => m[0]);
    const top = cur.filter((a) => /class="cl-vh__link/.test(a));
    assert(top.length === 1 && top[0].includes(`data-nav-key="${k}"`), `active "${k}": the desktop items marked current are ${top.map((a) => (/data-nav-key="([^"]+)"/.exec(a) || [])[1]).join(',') || 'none'}`);
  }
  const idle = deskNav(render({ active: null }, o.vh));
  assert(!/<a\b[^>]*class="cl-vh__link[^"]*"[^>]*aria-current="page"/.test(idle), 'an item is marked current with nothing active');
  return `${keys.length} items (${keys.join(', ')}): exactly the active one has aria-current="page"`;
}

// ------------------------------------------------------------------ HC-5 (LL-7 style)
function tokenHex(globals, name) {
  const m = new RegExp(`--color-cl-${name}:\\s*(#[0-9a-fA-F]{6})\\b`).exec(globals);
  assert(m, `token --color-cl-${name} has no #rrggbb value in ${GLOBALS}`);
  return [1, 3, 5].map((i) => parseInt(m[1].slice(i, i + 2), 16));
}
function paint(value, globals) {
  const v = /^var\(--color-cl-([a-z0-9-]+)\)$/.exec(value || '');
  assert(v, `unsupported colour value: ${value}`);
  return tokenHex(globals, v[1]);
}
function contrast(fg, bg) {
  const lum = (c) => {
    const [r, g, b] = c.map((x) => {
      x /= 255;
      return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
function checkContrast(o = {}) {
  const globals = o.globals ?? read(GLOBALS);
  const rs = rules(o.css ?? read(CSS_FILE));
  const lang = { ...merged(rs, (s) => s === '.cl-lang__btn'), ...merged(rs, (s) => s === '.cl-vh__lang--bar .cl-lang__btn') };
  const langHover = merged(rs, (s) => s === '.cl-vh__lang--bar .cl-lang__btn:hover');
  const cases = [
    ['link default', merged(rs, (s) => s === '.cl-vh__link').color, null],
    ['link hover', merged(rs, (s) => s === '.cl-vh__link:hover').color, null],
    ['link current', merged(rs, (s) => s === '.cl-vh__link[aria-current="page"]').color, null],
    ['language default', lang.color, null],
    ['language hover', langHover.color, langHover.background],
  ];
  const worst = [];
  for (const [name, fg, ownBg] of cases) {
    // the header is white (92 % over the page; solid in lite mode) — check white and the Cloud page tint, plus the
    // element's own background when it has one
    const bases = ownBg ? [['own', paint(ownBg, globals)]] : [['white', [255, 255, 255]], ['cloud', tokenHex(globals, 'cloud')]];
    for (const [bn, bg] of bases) {
      const r = contrast(paint(fg, globals), bg);
      worst.push([r, `${name} on ${bn}`]);
      assert(r >= 4.5, `${name}: ${fg} on ${bn} is ${r.toFixed(2)}:1 (< 4.5:1 WCAG AA)`);
    }
  }
  worst.sort((a, b) => a[0] - b[0]);
  return `${worst.length} pairs meet AA 4.5:1; lowest ${worst[0][0].toFixed(2)}:1 (${worst[0][1]})`;
}

(async () => {
  await test('HC-1 no container box around the desktop nav items', () => checkNoBox());
  await test('HC-2 states by text colour only (slate / charcoal / blue 600), no underline or pill, focus ring kept', () => checkStates());
  await test('HC-3 the bar language button is plain (no circle), hover charcoal on light; EN / हिंदी menu kept', () => checkLang());
  await test('HC-4 aria-current="page" on exactly the active desktop item', () => checkCurrent());
  await test('HC-5 text contrast ≥ 4.5:1 (WCAG AA) for default, hover and current', () => checkContrast());

  await test('HC-6 negative controls: each broken variant is caught', () => {
    const CSS = read(CSS_FILE);
    const VH = read(VH_REL);
    const G = read(GLOBALS);
    const mut = (src, a, b) => {
      if (!src.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 60)}`);
      return src.replace(a, b);
    };
    const NAV = '.cl-vh__nav {\n  display: flex;\n  align-items: center;\n  gap: 4px;\n';
    const CUR = '.cl-vh__link[aria-current="page"] {\n  color: var(--color-cl-blue-text);\n  font-weight: 600;\n';
    const cases = [
      ['the nav pill back (border + Cloud)', () => checkNoBox({ css: mut(CSS, NAV, NAV + '  border: 1px solid var(--color-cl-line);\n  background: var(--color-cl-cloud);\n') })],
      ['the nav box only on wide screens', () => checkNoBox({ css: mut(CSS, '    transform: translate(-50%, -50%);\n', '    transform: translate(-50%, -50%);\n    padding: 3px;\n    border-radius: 999px;\n') })],
      ['a white chip on the current item', () => checkStates({ css: mut(CSS, CUR, CUR + '  background: var(--color-cl-white);\n  box-shadow: var(--cl-shadow-chip);\n') })],
      ['an underline on hover', () => checkStates({ css: mut(CSS, '.cl-vh__link:hover {\n  color: var(--color-cl-charcoal);\n', '.cl-vh__link:hover {\n  color: var(--color-cl-charcoal);\n  text-decoration: underline;\n') })],
      ['current item charcoal (not blue)', () => checkStates({ css: mut(CSS, CUR, '.cl-vh__link[aria-current="page"] {\n  color: var(--color-cl-charcoal);\n  font-weight: 600;\n') })],
      ['current item not bold', () => checkStates({ css: mut(CSS, CUR, '.cl-vh__link[aria-current="page"] {\n  color: var(--color-cl-blue-text);\n  font-weight: 500;\n') })],
      ['focus ring removed', () => checkStates({ css: CSS + '\n.cl-vh__link:focus-visible {\n  outline: none;\n}\n' })],
      ['language circle back', () => checkLang({ css: mut(CSS, '.cl-vh__lang--bar .cl-lang__btn {\n  padding: 0 10px;\n  border: 0;\n  border-radius: 8px;', '.cl-vh__lang--bar .cl-lang__btn {\n  padding: 0 10px;\n  border-radius: 999px;') })],
      ['language button on white', () => checkLang({ css: mut(CSS, '  color: var(--color-cl-slate);\n  background: transparent;\n}', '  color: var(--color-cl-slate);\n  background: var(--color-cl-white);\n}') })],
      ['Hindi dropped from the menu', () => checkLang({ vh: mut(VH, '<Link href="/hi" hrefLang="hi" lang="hi"', '<Link href="/" hrefLang="hi" lang="hi"') })],
      ['aria-current never set', () => checkCurrent({ vh: mut(VH, 'data-nav-key={l.key} aria-current={cur(l.key)}>', 'data-nav-key={l.key}>') })],
      ['aria-current on every item', () => checkCurrent({ vh: mut(VH, 'data-nav-key={l.key} aria-current={cur(l.key)}>', 'data-nav-key={l.key} aria-current="page">') })],
      ['muted grey too light (3.9:1)', () => checkContrast({ globals: mut(G, '--color-cl-slate: #5b6070;', '--color-cl-slate: #8a8f9c;') })],
      ['current blue too light', () => checkContrast({ globals: mut(G, '--color-cl-blue-text: #3a4beb;', '--color-cl-blue-text: #8f9bff;') })],
    ];
    const missed = [];
    for (const [name, fn] of cases) {
      let caught = false;
      try {
        fn();
      } catch (e) {
        if (/mutation anchor missing/.test(e.message)) throw e;
        caught = true;
      }
      if (!caught) missed.push(name);
    }
    assert(missed.length === 0, `not caught: ${missed.join(' | ')}`);
    return `${cases.length} mutations caught`;
  });

  console.log(results.join('\n'));
  console.log(`\nHEADER-CLEAN-1: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
