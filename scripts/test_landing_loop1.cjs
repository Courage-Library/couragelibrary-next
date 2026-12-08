#!/usr/bin/env node
/**
 * LANDING-LOOP-1 — the "How you prepare" six-step loop on "/" and "/hi" (owner-approved design "Learning Loop Strip"
 * v5, 2026-12-07). Static + server-render gate (no browser, no network):
 *   LL-1 DOM order 1 → 6 in BOTH languages: one <ol class="lp-loop"> with exactly six <li data-loop-step="1…6"> in order,
 *        the owner's titles in order, only step 6 is the filled card with the "Back to step 1" pill, the number pills
 *        and icons are aria-hidden, the two-tone heading, no "→" link (there is no how-it-works page)
 *   LL-2 colours: no coral / gold / amber in the strip's markup or styles; the strip's styles use cl-* tokens only (no
 *        colour literal); step 6 is cl-blue
 *   LL-3 desktop (> 700 px) placement: 3 columns, the grid puts the cards round as 1 2 3 / 6 5 4; pointer tabs
 *        1 → right, 2 → right, 3 → down, 4 → left, 5 → left, 6 → up; tabs are ::after (decorative, never in the DOM)
 *   LL-4 phone (≤ 700 px): one column, placement reset, tabs point down on 1–5 and none on 6
 *   LL-5 honest copy: the loop promises nothing ("score better", guarantee, बेहतर स्कोर …); the old strip is gone
 *   LL-6 negative controls: each broken variant is caught
 * Run: node scripts/test_landing_loop1.cjs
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

const PAGE = 'components/landing-v1/landing-page.tsx';
const CSS_FILE = 'app/(landing)/landing.css';
const EN = 'content/landing-page/en.ts';
const HI = 'content/landing-page/hi.ts';

const h = React.createElement;
const STUBS = {
  'next/link': { __esModule: true, default: ({ href, children, prefetch, ...p }) => h('a', { href: String(href), ...p }, children) },
  './visitor-nav-enhancer': { VisitorNavEnhancer: () => null },
};
function loadTs(rel, overrides = {}) {
  const file = path.join(ROOT, rel);
  const js = ts.transpileModule(overrides[rel] ?? read(rel), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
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
      return loadTs(cand, overrides);
    }
    if (id === 'server-only') return {};
    return require(id);
  };
  m._compile(js, file);
  return m.exports;
}

const DATA = { exam: null, questionCount: null, samples: [], gallery: [], paymentsOn: false };
const LIVE = { ssc: true };
const DETAIL = { shortNames: { ssc: ['CGL'] }, moreComing: { ssc: true } };
function renderLanding(lang, o = {}) {
  const P = loadTs(PAGE, o);
  const C = loadTs('lib/landing/landing-copy.ts', o);
  const base = lang === 'hi' ? loadTs(HI, o).LANDING_HI : loadTs(EN, o).LANDING_EN;
  const { t, start } = C.resolveLandingCopy(base, { liveExamNames: ['SSC CGL'], hindiLive: false, signupOpen: true, currentAffairsLive: false });
  return { html: renderToStaticMarkup(h(P.LandingPageV1, { t, start, live: LIVE, detail: DETAIL, liveExamNames: ['SSC CGL'], data: DATA })), t };
}
function sectionOf(html) {
  const i = html.indexOf('data-landing-section="how"');
  assert(i > 0, 'no "how" section');
  const s = html.lastIndexOf('<section', i);
  return html.slice(s, html.indexOf('</section>', i) + 10);
}

const OWNER = {
  en: { h2: 'How you prepare', h2b: 'with Courage Library', lead: 'Six steps you repeat until every topic is strong.', again: 'Back to step 1', titles: ['Learn', 'Practice', 'Mock', 'Weak topics', 'Fix', 'Improve'], texts: ['Clear lessons, topic by topic', 'Topic questions with full solutions', 'Full tests in the real exam pattern', 'See where your marks were lost', 'Revisit the lesson, practice again', 'Track your score, attempt by attempt'] },
  hi: { h2: 'आप कैसे तैयारी करते हैं', h2b: 'Courage Library के साथ', lead: 'छह कदम, जिन्हें आप तब तक दोहराते हैं जब तक हर टॉपिक मज़बूत न हो जाए।', again: 'फिर से कदम 1 पर', titles: ['पढ़ें', 'अभ्यास', 'मॉक', 'कमज़ोर टॉपिक', 'सुधारें', 'आगे बढ़ें'], texts: ['हर टॉपिक के साफ़, आसान पाठ', 'टॉपिक-वार प्रश्न, पूरे हल के साथ', 'असली परीक्षा पैटर्न में पूरे टेस्ट', 'देखें कि अंक कहाँ कटे', 'पाठ दोबारा पढ़ें, फिर से अभ्यास करें', 'हर प्रयास में अपना स्कोर देखें'] },
};

// ------------------------------------------------------------------ LL-1
function checkDom(o = {}) {
  for (const lang of ['en', 'hi']) {
    const { html } = renderLanding(lang, o);
    const sec = sectionOf(html);
    const want = OWNER[lang];
    assert((sec.match(/<ol class="lp-loop"/g) || []).length === 1 && !/<ul class="lp-loop"/.test(sec), `${lang}: the steps must be ONE <ol class="lp-loop">`);
    const lis = [...sec.matchAll(/<li class="([^"]*)" data-loop-step="(\d+)">([\s\S]*?)<\/li>/g)];
    assert(lis.length === 6, `${lang}: ${lis.length} steps, want 6`);
    assert(lis.map((m) => m[2]).join() === '1,2,3,4,5,6', `${lang}: DOM order ${lis.map((m) => m[2]).join()} (want 1–6)`);
    const titles = lis.map((m) => (/<h3 class="lp-loop__t">([^<]*)<\/h3>/.exec(m[3]) || [])[1]);
    assert(titles.join('|') === want.titles.join('|'), `${lang}: titles ${titles.join('|')}`);
    const texts = lis.map((m) => (/<p class="lp-loop__d">([^<]*)<\/p>/.exec(m[3]) || [])[1]);
    assert(texts.join('|') === want.texts.join('|'), `${lang}: descriptions ${texts.join('|')}`);
    lis.forEach((m, i) => {
      const last = /\blp-loop__c--last\b/.test(m[1]);
      assert(last === (i === 5), `${lang}: step ${i + 1} ${last ? 'is' : 'is not'} the filled card`);
      assert(/<span class="lp-loop__again">/.test(m[3]) === (i === 5), `${lang}: the "${want.again}" pill must be on step 6 only`);
      assert(new RegExp(`<span class="lp-loop__num" aria-hidden="true">${i + 1}</span>`).test(m[3]), `${lang}: step ${i + 1} number pill missing / not aria-hidden`);
      assert(/<span class="lp-loop__ic"><svg[^>]*aria-hidden="true"/.test(m[3]), `${lang}: step ${i + 1} icon not aria-hidden`);
    });
    assert(sec.includes(want.again), `${lang}: pill text "${want.again}"`);
    assert(new RegExp(`<h2 id="lp-how-h" class="lp-h2">${want.h2} <span>${want.h2b}</span></h2>`).test(sec) && sec.includes(`<p class="lp-lead">${want.lead}</p>`), `${lang}: two-tone heading / subline`);
    assert(!/<a\b/.test(sec), `${lang}: a link in the strip (no how-it-works page exists → no "→" button)`);
    assert(!/lp-how(?![\w-])|lp-step/.test(sec), `${lang}: the old strip markup is still rendered`);
  }
  return 'EN + HI: one <ol>, six steps 1–6 in order, owner copy, filled step 6 + pill, decorative numbers / icons, no link';
}

// ------------------------------------------------------------------ CSS helpers
function loopCss(css) {
  const a = css.indexOf('/* ---------- how you prepare: the six-step loop');
  const b = css.indexOf('/* ---------- free / pro', a);
  assert(a >= 0 && b > a, 'the loop style block is missing');
  return css.slice(a, b);
}
function blockAfter(src, head) {
  const i = src.indexOf(head);
  if (i < 0) return null;
  let d = 0;
  const open = src.indexOf('{', i);
  for (let j = open; j < src.length; j++) {
    if (src[j] === '{') d++;
    else if (src[j] === '}' && --d === 0) return { inner: src.slice(open + 1, j), start: i, end: j + 1 };
  }
  return null;
}
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
function rules(src) {
  const out = [];
  for (const m of stripComments(src).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decl = {};
    for (const d of m[2].split(';')) {
      const k = d.slice(0, d.indexOf(':')).trim();
      if (k) decl[k] = d.slice(d.indexOf(':') + 1).trim();
    }
    for (const sel of m[1].split(',')) out.push({ sel: sel.trim(), decl });
  }
  return out;
}
/** the cascade for one selector set: later rules win (all loop selectors have equal specificity per kind) */
function resolve(rs, match) {
  const out = {};
  for (const r of rs) if (match(r.sel)) Object.assign(out, r.decl);
  return out;
}
function parts(o = {}) {
  const css = loopCss(o.css ?? read(CSS_FILE));
  const phone = blockAfter(css, '@container (max-width: 700px)');
  assert(phone, 'no @container (max-width: 700px) block for phones');
  const desk = css.slice(0, phone.start) + css.slice(phone.end);
  const darkAt = desk.indexOf('/* dark');
  return { css, desktop: rules(darkAt > 0 ? desk.slice(0, darkAt) : desk), phone: rules(phone.inner), dark: darkAt > 0 ? desk.slice(darkAt) : '' };
}
const nth = (n) => (sel) => sel === `.lp-loop__c:nth-child(${n})`;
const nthAfter = (n) => (sel) => sel === `.lp-loop__c:nth-child(${n})::after` || sel === '.lp-loop__c::after' || sel === '.lp-loop__c:nth-child(n)::after';
function tabDir(d) {
  if (d.display === 'none') return 'none';
  const v = (k) => d[k] && /^-\d/.test(d[k]);
  return v('right') ? 'right' : v('left') ? 'left' : v('bottom') ? 'down' : v('top') ? 'up' : '?';
}

// ------------------------------------------------------------------ LL-2
function checkColours(o = {}) {
  const { css } = parts(o);
  const COLD = /coral|gold|amber|orange|yellow/i;
  assert(!COLD.test(stripComments(css)), 'coral / gold in the loop styles');
  for (const lang of ['en', 'hi']) assert(!COLD.test(sectionOf(renderLanding(lang, o).html)), `${lang}: coral / gold class in the strip`);
  const lit = stripComments(css).match(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/gi);
  assert(!lit, `colour literal in the loop styles: ${lit && lit.join(', ')}`);
  const colours = [...stripComments(css).matchAll(/(?:^|[;{\s])(?:color|background|border-color|background-color)\s*:\s*([^;}]+)/g)].map((m) => m[1].trim());
  const bad = colours.filter((c) => c !== 'inherit' && !/^var\(--color-cl-[a-z0-9-]+\)$/.test(c) && !/^color-mix\(in srgb, var\(--color-cl-[a-z0-9-]+\) \d+%, transparent\)$/.test(c));
  assert(bad.length === 0, `non-token colours: ${bad.join(' | ')}`);
  const last = resolve(parts(o).desktop, (s) => s === '.lp-loop__c--last');
  assert(last.background === 'var(--color-cl-blue)' && last['border-color'] === 'var(--color-cl-blue)' && last.color === 'var(--color-cl-white)', 'step 6 must be filled cl-blue with white text');
  return `${colours.length} colour declarations, all cl-* tokens; step 6 cl-blue`;
}

// ------------------------------------------------------------------ LL-7
// RELEASE-1 live dispatch 47969043741: UX2A L-13 (axe, 360 px) found serious color-contrast on
// `.lp-loop__c--last .lp-loop__d` — white 88 % on cl-blue = 4.23:1. Every text colour on the filled step-6 card must
// reach WCAG AA 4.5:1 (all loop text is < 18.66 px bold / < 24 px) against what it actually sits on.
const GLOBALS = 'app/globals.css';
function tokenHex(globals, name) {
  const m = new RegExp(`--color-cl-${name}:\\s*(#[0-9a-fA-F]{6})\\b`).exec(globals);
  assert(m, `token --color-cl-${name} has no #rrggbb value in ${GLOBALS}`);
  return [1, 3, 5].map((i) => parseInt(m[1].slice(i, i + 2), 16));
}
/** a loop colour value over an opaque base → opaque rgb (tokens and color-mix(…, transparent) only — LL-2 enforces that) */
function paint(value, base, globals) {
  const v = /^var\(--color-cl-([a-z0-9-]+)\)$/.exec(value);
  if (v) return tokenHex(globals, v[1]);
  const m = /^color-mix\(in srgb, var\(--color-cl-([a-z0-9-]+)\) (\d+)%, transparent\)$/.exec(value);
  assert(m, `unsupported colour value: ${value}`);
  const a = Number(m[2]) / 100;
  return tokenHex(globals, m[1]).map((c, i) => Math.round(c * a + base[i] * (1 - a)));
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
  const p = parts(o);
  const worst = [];
  for (const [view, rs] of [['desktop', p.desktop], ['phone', [...p.desktop, ...p.phone]]]) {
    const card = resolve(rs, (s) => s === '.lp-loop__c--last');
    const cardBg = paint(card.background, [255, 255, 255], globals);
    const cardFg = card.color;
    assert(cardFg, `${view}: step 6 has no text colour`);
    const inner = [...new Set(rs.map((r) => r.sel).filter((s) => /^\.lp-loop__c--last \./.test(s) || s === '.lp-loop__again'))];
    for (const sel of ['(card text)', ...inner]) {
      // the step number is aria-hidden decoration (LL-1 enforces that) — no contrast requirement; the icon box is
      // non-text content (WCAG 1.4.11: 3:1); everything else is text (1.4.3: 4.5:1)
      if (sel === '.lp-loop__c--last .lp-loop__num') continue;
      const min = sel === '.lp-loop__c--last .lp-loop__ic' ? 3 : 4.5;
      const d = sel === '(card text)' ? {} : resolve(rs, (s) => s === sel);
      const bg = d.background ? paint(d.background, cardBg, globals) : cardBg;
      const fgVal = d.color ?? cardFg;
      const r = contrast(paint(fgVal, bg, globals), bg);
      worst.push([r, `${view} ${sel}`]);
      assert(r >= min, `${view}: ${sel} ${fgVal} on step 6 is ${r.toFixed(2)}:1 (< ${min}:1 WCAG AA)`);
    }
  }
  worst.sort((a, b) => a[0] - b[0]);
  return `${worst.length} colours meet AA (text 4.5:1, icon 3:1); lowest ${worst[0][0].toFixed(2)}:1 (${worst[0][1]})`;
}

// ------------------------------------------------------------------ LL-3
function placement(rs) {
  const grid = resolve(rs, (s) => s === '.lp-loop');
  const cols = (/^repeat\((\d+),/.exec(grid['grid-template-columns'] || '') || [])[1];
  const cells = {};
  let auto = 0;
  for (let n = 1; n <= 6; n++) {
    const d = resolve(rs, nth(n));
    if (d['grid-column'] && d['grid-row'] && d['grid-column'] !== 'auto') cells[`${d['grid-row']}/${d['grid-column']}`] = n;
    else {
      auto++;
      cells[`1/${auto}`] = cells[`1/${auto}`] ?? n; // unplaced cards flow into row 1 in DOM order
    }
  }
  const row = (r) => [1, 2, 3].map((c) => cells[`${r}/${c}`] ?? '-').join(' ');
  return { cols: Number(cols), layout: `${row(1)} / ${row(2)}` };
}
function checkDesktop(o = {}) {
  const { desktop } = parts(o);
  const p = placement(desktop);
  assert(p.cols === 3, `desktop columns ${p.cols} (want 3)`);
  assert(p.layout === '1 2 3 / 6 5 4', `desktop placement ${p.layout} (want 1 2 3 / 6 5 4)`);
  const tabs = [1, 2, 3, 4, 5, 6].map((n) => tabDir(resolve(desktop, nthAfter(n))));
  assert(tabs.join() === 'right,right,down,left,left,up', `desktop tabs ${tabs.join()} (want right,right,down,left,left,up)`);
  const base = resolve(desktop, (s) => s === '.lp-loop__c::after');
  assert(base.content === '""' && base.background === 'inherit' && /var\(--color-cl-line\)/.test(base.border || ''), 'the tab = an empty ::after with the card fill and line border');
  return `grid ${p.layout}; tabs ${tabs.join(' ')}`;
}

// ------------------------------------------------------------------ LL-4
function checkPhone(o = {}) {
  const { phone } = parts(o);
  const grid = resolve(phone, (s) => s === '.lp-loop');
  assert(/^minmax\(0, 1fr\)$|^1fr$/.test(grid['grid-template-columns'] || ''), `phone columns "${grid['grid-template-columns']}" (want one)`);
  const reset = resolve(phone, (s) => s === '.lp-loop__c:nth-child(n)');
  assert(reset['grid-column'] === 'auto' && reset['grid-row'] === 'auto', 'phone: the desktop placement is not reset');
  const tabs = [1, 2, 3, 4, 5, 6].map((n) => tabDir(resolve(phone, nthAfter(n))));
  assert(tabs.join() === 'down,down,down,down,down,none', `phone tabs ${tabs.join()} (want down ×5, none on 6)`);
  return `one column; tabs ${tabs.join(' ')}`;
}

// ------------------------------------------------------------------ LL-5
function checkHonest(o = {}) {
  const PROMISE = /score better|better score|improve your score|guarantee|100\s?%|selection|rank|बेहतर स्कोर|गारंटी|पक्का/i;
  for (const lang of ['en', 'hi']) {
    const how = renderLanding(lang, o).t.how;
    const all = [how.h2, how.h2b, how.lead, how.again, ...how.steps.flatMap((s) => [s.title, s.text])];
    const hit = all.find((s) => PROMISE.test(s));
    assert(!hit, `${lang}: a promise in the loop copy: "${hit}"`);
  }
  const page = o[PAGE] ?? read(PAGE);
  const css = o.css ?? read(CSS_FILE);
  assert(!/lp-how(?![\w-])|lp-step/.test(page) && !/\.lp-how(?![\w-])|\.lp-step/.test(css), 'the old strip (lp-how / lp-step) is still in the page or the styles');
  return 'EN + HI: no promise; the old strip removed from markup and styles';
}

(async () => {
  await test('LL-1 DOM order 1 → 6 in both languages, owner copy, filled step 6, decorative numbers / icons', () => checkDom());
  await test('LL-2 no coral / gold; cl-* tokens only; step 6 cl-blue', () => checkColours());
  await test('LL-3 desktop: 3 columns, 1 2 3 / 6 5 4, tabs right right down left left up', () => checkDesktop());
  await test('LL-4 phone ≤ 700 px: one column, tabs down on 1–5, none on 6', () => checkPhone());
  await test('LL-5 honest copy; the old strip is gone', () => checkHonest());
  await test('LL-7 step 6 text contrast ≥ 4.5:1 (WCAG AA) on desktop and phone', () => checkContrast());

  await test('LL-6 negative controls: each broken variant is caught', () => {
    const CSS = read(CSS_FILE);
    const PG = read(PAGE);
    const ENS = read(EN);
    const HIS = read(HI);
    const mut = (src, a, b) => {
      if (!src.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 60)}`);
      return src.replace(a, b);
    };
    const cases = [
      ['steps reversed in the DOM', () => checkDom({ [PAGE]: mut(PG, '{t.how.steps.map((s, i) => (', '{[...t.how.steps].reverse().map((s, i) => (') })],
      ['an unordered list', () => checkDom({ [PAGE]: mut(mut(PG, '<ol className="lp-loop"', '<ul className="lp-loop"'), '</ol>\n      </div>\n    </section>\n  );\n}\n\nfunction Plans', '</ul>\n      </div>\n    </section>\n  );\n}\n\nfunction Plans') })],
      ['Hindi step order swapped', () => checkDom({ [HI]: mut(HIS, '{ title: "पढ़ें", text: "हर टॉपिक के साफ़, आसान पाठ" },\n      { title: "अभ्यास", text: "टॉपिक-वार प्रश्न, पूरे हल के साथ" },', '{ title: "अभ्यास", text: "टॉपिक-वार प्रश्न, पूरे हल के साथ" },\n      { title: "पढ़ें", text: "हर टॉपिक के साफ़, आसान पाठ" },') })],
      ['filled card on step 5', () => checkDom({ [PAGE]: mut(PG, 'className={i === 5 ? "lp-loop__c lp-loop__c--last" : "lp-loop__c"}', 'className={i === 4 ? "lp-loop__c lp-loop__c--last" : "lp-loop__c"}') })],
      ['number pill read aloud', () => checkDom({ [PAGE]: mut(PG, '<span className="lp-loop__num" aria-hidden="true">', '<span className="lp-loop__num">') })],
      ['a "→" link added', () => checkDom({ [PAGE]: mut(PG, '<p className="lp-lead">{t.how.lead}</p>', '<p className="lp-lead">{t.how.lead}</p><a href="/about">→</a>') })],
      ['a coral class on step 6', () => checkColours({ [PAGE]: mut(PG, '"lp-loop__c lp-loop__c--last"', '"lp-loop__c lp-loop__c--last lp-loop--coral"') })],
      ['gold in the styles', () => checkColours({ css: mut(CSS, '.lp-loop__c--last {\n  background: var(--color-cl-blue);', '.lp-loop__c--last {\n  background: var(--color-cl-gold);') })],
      ['a colour literal', () => checkColours({ css: mut(CSS, '  background: var(--color-cl-blue-tint);\n  color: var(--color-cl-blue);\n}', '  background: #eef0ff;\n  color: var(--color-cl-blue);\n}') })],
      ['step 6 not blue', () => checkColours({ css: mut(CSS, '.lp-loop__c--last {\n  background: var(--color-cl-blue);', '.lp-loop__c--last {\n  background: var(--color-cl-white);') })],
      ['desktop 1 2 3 / 4 5 6 (no loop)', () => checkDesktop({ css: mut(mut(CSS, '.lp-loop__c:nth-child(4) {\n  grid-column: 3;', '.lp-loop__c:nth-child(4) {\n  grid-column: 1;'), '.lp-loop__c:nth-child(6) {\n  grid-column: 1;', '.lp-loop__c:nth-child(6) {\n  grid-column: 3;') })],
      ['desktop 4 columns', () => checkDesktop({ css: mut(CSS, 'grid-template-columns: repeat(3, minmax(0, 1fr));\n  gap: 24px;', 'grid-template-columns: repeat(4, minmax(0, 1fr));\n  gap: 24px;') })],
      ['step 3 tab points right', () => checkDesktop({ css: mut(CSS, '.lp-loop__c:nth-child(2)::after {', '.lp-loop__c:nth-child(2)::after,\n.lp-loop__c:nth-child(3)::after {').replace(/\.lp-loop__c:nth-child\(3\)::after \{\n  left: 50%;\n  bottom: -10px;/, '.lp-loop__x::after {\n  left: 50%;\n  bottom: -10px;') })],
      ['step 6 tab points left', () => checkDesktop({ css: mut(CSS, '.lp-loop__c:nth-child(6)::after {\n  left: 50%;\n  top: -10px;', '.lp-loop__c:nth-child(6)::after {\n  left: -10px;\n  top: 50%;') })],
      ['phone keeps the desktop placement', () => checkPhone({ css: mut(CSS, '  .lp-loop__c:nth-child(n) {\n    grid-column: auto;\n    grid-row: auto;', '  .lp-loop__c:nth-child(n) {') })],
      ['phone tab on step 6', () => checkPhone({ css: mut(CSS, '  .lp-loop__c:nth-child(6)::after {\n    display: none;\n  }', '') })],
      ['phone two columns', () => checkPhone({ css: mut(CSS, '  .lp-loop {\n    grid-template-columns: minmax(0, 1fr);', '  .lp-loop {\n    grid-template-columns: 1fr 1fr;') })],
      ['a promise in the copy', () => checkHonest({ [EN]: mut(ENS, '"Track your score, attempt by attempt"', '"Score better, attempt by attempt"') })],
      ['a Hindi promise', () => checkHonest({ [HI]: mut(HIS, '"हर प्रयास में अपना स्कोर देखें"', '"हर प्रयास में बेहतर स्कोर"') })],
      ['old strip styles kept', () => checkHonest({ css: CSS + '\n.lp-how {\n  display: grid;\n}\n' })],
      ['step 6 description back at 88 % white (the L-13 failure)', () => checkContrast({ css: mut(CSS, '.lp-loop__c--last .lp-loop__d {\n  color: var(--color-cl-white);', '.lp-loop__c--last .lp-loop__d {\n  color: color-mix(in srgb, var(--color-cl-white) 88%, transparent);') })],
      ['step 6 text slate on blue', () => checkContrast({ css: mut(CSS, '.lp-loop__c--last {\n  background: var(--color-cl-blue);\n  border-color: var(--color-cl-blue);\n  color: var(--color-cl-white);', '.lp-loop__c--last {\n  background: var(--color-cl-blue);\n  border-color: var(--color-cl-blue);\n  color: var(--color-cl-slate);') })],
      ['phone-only dim description', () => checkContrast({ css: mut(CSS, '@container (max-width: 700px) {', '@container (max-width: 700px) {\n  .lp-loop__c--last .lp-loop__d {\n    color: color-mix(in srgb, var(--color-cl-white) 80%, transparent);\n  }') })],
      ['the "again" pill filled 16 % white again', () => checkContrast({ css: mut(CSS, '.lp-loop__again {\n  border: 1px solid transparent;', '.lp-loop__again {\n  background: color-mix(in srgb, var(--color-cl-white) 16%, transparent);\n  border: 1px solid transparent;') })],
      ['a lighter blue token',() => checkContrast({ globals: read(GLOBALS).replace(/--color-cl-blue:\s*#[0-9a-fA-F]{6}/, '--color-cl-blue: #8a98ff') })],
    ];
    const missed = [];
    for (const [name, fn] of cases) {
      try {
        fn();
        missed.push(name);
      } catch (e) {
        if (/mutation anchor missing/.test(e.message)) missed.push(`${name} (${e.message})`);
      }
    }
    assert(missed.length === 0, `not caught: ${missed.join(' | ')}`);
    return `${cases.length} mutations caught`;
  });

  console.log(results.join('\n'));
  console.log(`\nLANDING-LOOP: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
