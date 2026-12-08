#!/usr/bin/env node
/**
 * LANDING-2 — offline gate for landing v2, header v2, footer v2, /featured and the public feature pages
 * (docs/design/LANDING_V2_SPEC.md, owner-approved 26 Nov 2026; decisions D1–D5 of 25 Nov 2026). No network, no DB:
 * the real components are rendered with react-dom/server (next/link + the client enhancer stubbed).
 *   L2-1 no placeholder ever ships: no "Real photo to be shot", "Image:", lorem, TODO / TBD, "{{" / "[[" in the visible
 *        text of "/", "/hi", /featured and /features/mistake-vault; the library shows real site_gallery photos (with alt)
 *        or no photo grid at all
 *   L2-2 every number on "/" traces to a live read or is absent: inside <main>, outside the aria-hidden "Example"
 *        illustrations, each number is one of the data values handed in (question count, full mocks, lessons) or a
 *        documented static fact (₹0, the library facts / founding year); unknown counts → hidden; < 2 items → no strip;
 *        the registered-aspirants count is never shown (D1); the example phone is aria-hidden and labelled "Example"
 *   L2-3 only live routes are links: every internal href on the rendered pages resolves to an app route; Memory Lock and
 *        Store (header + footer) are absent while their flags are off and appear when on; a not-live category is never
 *        a link (header menu, footer, landing)
 *   L2-4 the language menu: native <details> with a labelled summary (48 px), two REAL links (/ hreflang en, /hi hreflang
 *        hi) with aria-current on the current one and a tick; Esc closes + focus returns + outside click closes (the one
 *        enhancer); FOOTER-LISTINGS-1 (owner, 9 Dec 2026): the header only — no language menu in the footer (and no
 *        footer menu CSS left); the landing metadata keeps hreflang en / hi / x-default
 *   L2-5 /featured: typed entries; every card links out https-only with target _blank + rel "noopener noreferrer"; dates
 *        are the owner's (6 September 2026 / 14 October 2026); a malformed date is hidden and an http URL is dropped; no
 *        iframe / script / third-party image on the page
 *   L2-6 one h1 on every rendered page ("/", "/hi", /featured, /features/mistake-vault)
 *   L2-7 the footer Exams column is data-driven: the live category is a link with a Live tag, the others a "Soon" tag
 *        (no link), then All exams; a failed read → only All exams
 *   L2-8 Try a question: hidden with no curated question; with one, real <button> options (48 px), the answer and the
 *        explanation are NOT in the first HTML (revealed only after a choice); the curated list ships EMPTY until the
 *        owner approves it
 *   L2-9 CLS / font budget (static): the hero illustration is a fixed-size box; no next/font import outside the root
 *        layout; the landing loads no Devanagari face on "/" (no --font-devanagari-optional outside the /hi wrapper)
 *   L2-10 negative controls: each broken variant is caught
 * Run: node scripts/test_landing2.cjs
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
    results.push(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 1200)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

const h = React.createElement;
const STUBS = {
  'next/link': { __esModule: true, default: ({ href, children, prefetch, ...p }) => h('a', { href: String(href), ...p }, children) },
  './visitor-nav-enhancer': { VisitorNavEnhancer: () => null },
  '@/components/ui/breadcrumb': { Breadcrumb: ({ items }) => h('nav', { 'aria-label': 'Breadcrumb' }, items.map((i) => (i.href ? h('a', { key: i.label, href: i.href }, i.label) : h('span', { key: i.label }, i.label)))) },
  '@/components/ui/layout': { Container: ({ children, className }) => h('div', { className }, children), Section: ({ children, ...p }) => h('section', p, children) },
  '@/components/ui/button': { ButtonLink: ({ href, children, ...p }) => h('a', { href, ...p }, children) },
  '@/lib/seo/metadata': { constructMetadata: () => ({}) },
};
function loadTs(rel, src, overrides = {}) {
  const file = path.join(ROOT, rel);
  const js = ts.transpileModule(src ?? (overrides[rel] ?? read(rel)), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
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
      return loadTs(cand, undefined, overrides);
    }
    if (id === 'server-only') return {};
    return require(id);
  };
  m._compile(js, file);
  return m.exports;
}

// does an app route serve this path? (static segments, [param], [...rest]; route groups ignored)
const ROUTES = (() => {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      if (e.isDirectory()) walk(`${dir}/${e.name}`);
      else if (e.name === 'page.tsx') out.push((dir.replace(/^app/, '').replace(/\/\([^)]*\)/g, '') || '/').split('/').filter(Boolean));
    }
  };
  walk('app');
  return out;
})();
function routeExists(p) {
  const seg = p.split(/[?#]/)[0].split('/').filter(Boolean);
  return ROUTES.some((r) => {
    for (let i = 0; i < r.length; i++) {
      if (/^\[\.\.\./.test(r[i])) return seg.length > i;
      if (seg[i] === undefined) return false;
      if (!/^\[/.test(r[i]) && r[i] !== seg[i]) return false;
    }
    return r.length === seg.length;
  });
}
const hrefs = (html) => [...html.matchAll(/<a\b[^>]*?\shref="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
const count = (html, re) => (html.match(re) || []).length;
/** the visible text: aria-hidden subtrees removed, tags stripped */
function visibleText(html) {
  let s = html;
  // remove aria-hidden elements (balanced by tag name)
  for (;;) {
    const m = /<([a-z0-9]+)\b[^>]*\saria-hidden="true"[^>]*>/i.exec(s);
    if (!m) break;
    const tag = m[1];
    let depth = 0;
    const re = new RegExp(`<${tag}\\b[^>]*?(/?)>|</${tag}>`, 'gi');
    re.lastIndex = m.index;
    let end = -1;
    for (let x; (x = re.exec(s)); ) {
      if (x[0].startsWith('</')) depth--;
      else if (!x[1]) depth++;
      if (depth === 0) {
        end = re.lastIndex;
        break;
      }
    }
    s = s.slice(0, m.index) + ' ' + (end > 0 ? s.slice(end) : '');
  }
  return s.replace(/<script\b[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ');
}

// ---------------------------------------------------------------- render helpers
const LIVE = { ssc: true, banking: false, railway: false, police: false, defence: false, teaching: false, 'state-psc': false };
const DETAIL = { shortNames: { ssc: ['CGL'] }, moreComing: { ssc: true } };
const SAMPLE = { id: 'q-1', text: 'Choose the correctly spelt word.', options: [{ key: 'A', text: 'Recieve' }, { key: 'B', text: 'Receive' }, { key: 'C', text: 'Receeve' }, { key: 'D', text: 'Riceive' }], correct: 'B', explanation: 'The rule: i before e except after c, so the answer is Receive.', topic: { name: 'Spelling', learnHref: '/learn/english/spelling' }, subject: 'english' };
const GALLERY = [{ id: 'g1', position: 1, src: '/media/logos/abc.webp', srcSet: '/media/logos/abc-390.webp 390w', alt: 'The reading hall with desks', width: 1280, height: 853, peopleBasis: 'none' }];
const DATA = (over = {}) => ({ exam: { examSlug: 'ssc-cgl', title: 'SSC CGL', fullMocks: 17, lessons: 63, modules: [{ key: 'syllabus', href: '/exams/ssc-cgl/syllabus' }] }, questionCount: 4321, samples: [], gallery: [], paymentsOn: false, ...over });
const DATA_VALUES = ['4,321', '17', '63'];

function withEnv(env, fn) {
  const keep = {};
  for (const k of Object.keys(env)) {
    keep[k] = process.env[k];
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  try {
    return fn();
  } finally {
    for (const k of Object.keys(keep)) {
      if (keep[k] === undefined) delete process.env[k];
      else process.env[k] = keep[k];
    }
  }
}
const FLAGS_OFF = { MEMORY_LOCK_ENABLED: undefined, COINS_ENABLED: undefined };
const FLAGS_ON = { MEMORY_LOCK_ENABLED: 'true', COINS_ENABLED: 'true' };

function renderLanding({ lang = 'en', data = DATA(), overrides = {}, liveExamNames = ['SSC CGL'], env = FLAGS_OFF } = {}) {
  return withEnv(env, () => {
    const P = loadTs('components/landing-v1/landing-page.tsx', undefined, overrides);
    const C = loadTs('lib/landing/landing-copy.ts', undefined, overrides);
    const base = lang === 'hi' ? loadTs('content/landing-page/hi.ts', undefined, overrides).LANDING_HI : loadTs('content/landing-page/en.ts', undefined, overrides).LANDING_EN;
    const { t, start } = C.resolveLandingCopy(base, { liveExamNames, hindiLive: false, signupOpen: true, currentAffairsLive: false });
    return renderToStaticMarkup(h(P.LandingPageV1, { t, start, live: LIVE, detail: DETAIL, liveExamNames, data }));
  });
}
function renderFeatured(overrides = {}) {
  return renderToStaticMarkup(h(loadTs('app/(public)/featured/page.tsx', undefined, overrides).default));
}
function renderFeaturePage(slug = 'mistake-vault', overrides = {}) {
  const F = loadTs('components/public/feature-page.tsx', undefined, overrides);
  const C = loadTs('content/feature-pages.ts', undefined, overrides);
  return renderToStaticMarkup(h(F.FeaturePage, { t: C.FEATURE_PAGES[slug], start: { href: '/auth/signup', label: 'Start free' } }));
}
function renderFooter({ categories, env = FLAGS_OFF, lang = 'en', overrides = {} } = {}) {
  return withEnv(env, () => {
    const F = loadTs('components/footer/public-footer.tsx', undefined, overrides);
    const copy = loadTs('content/footer.ts', undefined, overrides);
    const VN = loadTs('lib/nav/visitor-nav.ts', undefined, overrides);
    const L = loadTs('content/nav/labels.ts', undefined, overrides);
    const t = lang === 'hi' ? L.NAV_HI : L.NAV_EN;
    const cats = categories ?? VN.navCategories(t, { categories: LIVE, liveShortNames: { ssc: ['CGL'] }, moreComing: {} });
    return renderToStaticMarkup(h(F.PublicFooter, { t: copy.footerCopy(lang), categories: cats, band: null, paymentsEnabled: false, year: 2026 }));
  });
}

// ---------------------------------------------------------------- checks
const PLACEHOLDER = /Real photo|to be shot|ली जानी है|\bImage:|lorem|ipsum|\bTODO\b|\bTBD\b|\{\{|\[\[|placeholder|coming soon photo/i;
function checkPlaceholders(o = {}) {
  const pages = [
    ['/', renderLanding({ overrides: o })],
    ['/hi', renderLanding({ lang: 'hi', overrides: o })],
    ['/ with photos', renderLanding({ data: DATA({ gallery: GALLERY }), overrides: o })],
    ['/featured', renderFeatured(o)],
    ['/features/mistake-vault', renderFeaturePage('mistake-vault', o)],
  ];
  for (const [n, html] of pages) {
    const txt = html.replace(/<[^>]+>/g, ' ');
    const hit = txt.match(PLACEHOLDER);
    assert(!hit, `${n}: placeholder "${hit && hit[0]}"`);
  }
  const noPhotos = pages[0][1];
  const withPhotos = pages[2][1];
  assert(!/data-landing-photos/.test(noPhotos) && /class="lp-lib lp-lib--text"/.test(noPhotos), 'no real photo → the library must be text-only (no photo grid)');
  const imgs = [...withPhotos.matchAll(/<ul[^>]*data-landing-photos=""[^>]*>([\s\S]*?)<\/ul>/g)].map((m) => m[1]).join('');
  assert(/<img [^>]*alt="The reading hall with desks"/.test(imgs) && !/<img [^>]*alt=""/.test(imgs) && /loading="lazy"/.test(imgs), 'library photos: real files with their alt text, lazy');
  return `${pages.length} renders, no placeholder; library text-only without photos`;
}

function mainOf(html) {
  const i = html.indexOf('<main');
  return html.slice(i, html.indexOf('</main>', i));
}
const STATIC_NUMBERS = () => {
  const facts = loadTs('content/landing-page/facts.ts');
  return new Set(JSON.stringify([facts.LANDING_FACTS, facts.LANDING_LIBRARY_FACTS]).match(/\d[\d,.]*/g) || []);
};
function numbersIn(text) {
  return (text.match(/\d[\d,]*(?:\.\d+)?/g) || []).map((n) => n.replace(/[.,]$/, ''));
}
function checkNumbers(o = {}) {
  const allowedStatic = STATIC_NUMBERS();
  allowedStatic.add('0'); // "₹0 to start" (free)
  for (const lang of ['en', 'hi']) {
    const html = renderLanding({ lang, overrides: o });
    const main = mainOf(html);
    // LANDING-LOOP-1: the loop's "Back to step 1" pill names a step, not a count — exempt that exact text only, and
    // only while it names step 1 and nothing else (a count slipped into the pill is still caught)
    const again = (lang === 'hi' ? loadTs('content/landing-page/hi.ts', undefined, o).LANDING_HI : loadTs('content/landing-page/en.ts', undefined, o).LANDING_EN).how.again;
    assert(numbersIn(again).join() === '1', `${lang}: the loop pill must name step 1 and no other number`);
    const text = visibleText(main).split(again).join(' ');
    const stray = numbersIn(text).filter((n) => !DATA_VALUES.includes(n) && !allowedStatic.has(n));
    assert(stray.length === 0, `${lang}: numbers on "/" that trace to no live read: ${[...new Set(stray)].join(', ')}`);
    for (const v of DATA_VALUES) assert(text.includes(v), `${lang}: the live value ${v} is not shown`);
    // the example illustration: aria-hidden + labelled "Example"
    assert(/<div class="lp-stage" aria-hidden="true" data-landing-example="">[\s\S]*?class="lp-phone__ex">(Example|उदाहरण)</.test(main), `${lang}: the example phone is not aria-hidden / labelled "Example"`);
    // D1: never a registered-aspirants count
    assert(!/\d[\d,]*\s*\+?\s*(aspirants|students|users|learners)|aspirants joined|students joined|registered aspirants/i.test(text), `${lang}: a registered-aspirants count`);
  }
  // unknown counts → hidden; < 2 items → no strip
  const none = mainOf(renderLanding({ data: DATA({ exam: null, questionCount: null }), overrides: o }));
  assert(!/data-landing-numbers/.test(none) && !DATA_VALUES.some((v) => visibleText(none).includes(v)), 'unknown counts must hide the numbers (strip hidden with < 2 items)');
  const one = mainOf(renderLanding({ data: DATA({ questionCount: null, exam: { ...DATA().exam, fullMocks: null } }), overrides: o }));
  assert(!/data-number="questions"/.test(one) && !/data-number="full-mocks"/.test(one) && !/data-landing-numbers/.test(one), 'a null count is shown / the strip with one item');
  const zero = mainOf(renderLanding({ data: DATA({ questionCount: 0 }), overrides: o }));
  assert(!/data-number="questions"/.test(zero), 'a zero count is shown as a number');
  return 'EN + HI: every number = a live value or a static fact; example aria-hidden; unknown / zero → hidden';
}

function checkLinks(o = {}) {
  const off = [renderLanding({ overrides: o }), renderLanding({ lang: 'hi', overrides: o }), renderFeatured(o), renderFeaturePage('mistake-vault', o), renderFooter({ overrides: o })].join('\n');
  const on = [renderLanding({ env: FLAGS_ON, overrides: o }), renderFooter({ env: FLAGS_ON, overrides: o }), withEnv(FLAGS_ON, () => renderFeaturePage('memory-lock', o))].join('\n');
  for (const [n, html] of [['flags off', off], ['flags on', on]]) {
    const bad = [...new Set(hrefs(html))].filter((x) => x.startsWith('/') && !routeExists(x));
    assert(bad.length === 0, `${n}: links without a route: ${bad.join(', ')}`);
  }
  assert(!hrefs(off).some((x) => /^\/(store|features\/memory-lock)\b/.test(x)) && !/data-nav-key="(store|memoryLock)"/.test(off), 'Memory Lock / Store linked while their flags are off');
  assert(hrefs(on).includes('/features/memory-lock') && hrefs(on).includes('/store') && /data-footer-coins=""/.test(on), 'Memory Lock / Store / the coins card missing while their flags are on');
  assert(!/data-footer-coins/.test(off), 'the coins card shows while coins are off');
  for (const slug of ['banking', 'railway', 'police', 'defence', 'teaching', 'state-psc']) assert(!hrefs(off).includes(`/exams/${slug}`), `a not-live category is a link: /exams/${slug}`);
  assert(hrefs(off).includes('/features/mistake-vault') && hrefs(off).includes('/featured'), 'Mistake Vault / Featured not linked');
  return `${new Set(hrefs(off + on)).size} hrefs resolve; flags off → no Memory Lock / Store / coins; on → shown`;
}

function checkLanguageMenu(o = {}) {
  const en = renderLanding({ overrides: o });
  const hi = renderLanding({ lang: 'hi', overrides: o });
  const menu = (html) => {
    const m = html.match(/<details class="cl-lang[^"]*" data-lang-switch="" data-dd="">([\s\S]*?)<\/details>/);
    assert(m, 'no language <details> menu');
    return m[1];
  };
  for (const [lang, html] of [['en', en], ['hi', hi]]) {
    const m = menu(html);
    assert(/<summary class="cl-lang__btn"[^>]*aria-label="[^"]+"/.test(m), `${lang}: the menu button has no label`);
    const links = [...m.matchAll(/<a\b([^>]*)>/g)].map((x) => x[1]);
    assert(links.length === 2 && /href="\/"/.test(links[0]) && /hrefLang="en"/i.test(links[0]) && /href="\/hi"/.test(links[1]) && /hrefLang="hi"/i.test(links[1]), `${lang}: the menu must hold two real links (/ en, /hi hi)`);
    const cur = links.findIndex((l) => /aria-current="page"/.test(l));
    assert(cur === (lang === 'en' ? 0 : 1) && links.filter((l) => /aria-current/.test(l)).length === 1, `${lang}: aria-current on the current language only`);
    assert(count(m, /class="cl-lang__tick"/g) === 1, `${lang}: one tick on the current language`);
  }
  // FOOTER-LISTINGS-1: the header menu only — none in the footer of "/" or "/hi"
  for (const [lang, html] of [['en', en], ['hi', hi]]) {
    const foot = html.slice(html.indexOf('<footer'));
    assert(html.indexOf('<footer') > 0 && count(html.slice(0, html.indexOf('<footer')), /data-lang-switch=""/g) >= 1 && !/data-lang-switch|cl-lang__/.test(foot), `${lang}: the language menu must be in the header only (not the footer)`);
  }
  const enh = read('components/nav/visitor-nav-enhancer.tsx');
  assert(/details\[data-dd\]\[open\]/.test(enh) && /"Escape"/.test(enh) && /\.focus\(\)/.test(enh) && /pointerdown/.test(enh), 'the enhancer must close on Esc (focus back to the summary) and on an outside click');
  const nav = read('app/nav.css');
  assert(/\.cl-lang__menu a \{[\s\S]*?min-height: 48px;/.test(nav) && /\.cl-lang__btn \{[\s\S]*?min-height: 48px;/.test(nav), 'language button / items under 48 px');
  assert(!/cl-ft__lang|\.cl-vh__lang|cl-lang__/.test(read('app/footer.css')), 'footer language-menu CSS is left in app/footer.css');
  assert(/languages: \{ en: abs\("\/"\), hi: abs\("\/hi"\), "x-default": abs\("\/"\) \}/.test(read('lib/landing/landing-page-data.ts')), 'hreflang alternates');
  return 'header menu only (none in the footer) · two real links · aria-current + tick · Esc / outside close · 48 px · hreflang';
}

function checkFeatured(o = {}) {
  const html = renderFeatured(o);
  const cards = [...html.matchAll(/<a\b([^>]*data-featured-entry="[a-z]+"[^>]*)>/g)].map((m) => m[1]);
  const F = loadTs('content/featured.ts', undefined, o);
  assert(cards.length === F.FEATURED.length && cards.length >= 2, `featured cards: ${cards.length}`);
  for (const a of cards) assert(/href="https:\/\/[^"]+"/.test(a) && /target="_blank"/.test(a) && /rel="noopener noreferrer"/.test(a), `an unsafe external link: ${a.slice(0, 160)}`);
  assert(/>6 September 2026</.test(html) && />14 October 2026</.test(html) && /dateTime="2026-09-06"/.test(html), 'the owner-confirmed dates (6 Sep 2026, 14 Oct 2026)');
  assert(/hypetrics\.com\/forward-tracker\/50-companies-making-their-move-forward\//.test(html) && /youtube\.com\/watch\?v=F56SrPUWiRI/.test(html), 'the two owner entries');
  assert(!/<iframe|<script(?![^>]*application\/ld\+json)|<img[^>]*src="https?:/i.test(html), 'an embed / third-party script / remote image on /featured');
  assert(F.featuredDate('2026-02-30') === null && F.featuredDate(null) === null && F.featuredDate('06/09/2026') === null && F.featuredHref('http://example.com') === null && F.featuredHref('javascript:alert(1)') === null, 'a malformed date / non-https URL must be dropped');
  assert(/<span class="sr-only">\(opens in a new tab\)<\/span>/.test(html), 'new-tab links must say so');
  return `${cards.length} entries · https + _blank + noopener noreferrer · owner dates · no embeds`;
}

function checkOneH1(o = {}) {
  const pages = [['/', renderLanding({ overrides: o })], ['/hi', renderLanding({ lang: 'hi', overrides: o })], ['/featured', renderFeatured(o)], ['/features/mistake-vault', renderFeaturePage('mistake-vault', o)]];
  for (const [n, html] of pages) assert(count(html, /<h1\b/g) === 1, `${n}: ${count(html, /<h1\b/g)} h1`);
  return '4 pages, one h1 each';
}

function checkFooterExams(o = {}) {
  const html = renderFooter({ overrides: o });
  const col = (html.match(/<div class="cl-ft__col" data-footer-col="exams">([\s\S]*?)<\/div>/) || [])[1] || '';
  assert(/<a href="\/exams\/ssc" class="cl-ft__a cl-ft__a--live">SSC<span class="cl-ft__pill cl-ft__pill--live" data-footer-live="">Live<\/span><\/a>/.test(col), 'the live category: a link with a Live tag');
  const soon = [...col.matchAll(/<span class="cl-ft__a cl-ft__a--soon" data-footer-soon="">([^<]+)<span class="cl-ft__pill">Soon<\/span><\/span>/g)].map((m) => m[1].trim());
  assert(soon.length === 4 && soon.includes('Banking') && !/<a[^>]*>(Banking|Railway|Police|Defence)/.test(col), `the not-live categories: "Soon" text, not links (${soon.join(', ')})`);
  assert(/href="\/exams" class="cl-ft__a cl-ft__a--more">All exams/.test(col), 'All exams');
  const failedRead = renderFooter({ categories: [], overrides: o });
  const col2 = (failedRead.match(/data-footer-col="exams">([\s\S]*?)<\/div>/) || [])[1] || '';
  assert(count(col2, /<li>/g) === 1 && /All exams/.test(col2), 'a failed read → only All exams');
  const hi = renderFooter({ lang: 'hi', overrides: o });
  assert(/लाइव/.test(hi) && /जल्द/.test(hi) && /फ़ीचर्ड/.test(hi), 'Hindi footer tags / Featured');
  assert(/<p class="cl-ft__sig" aria-hidden="true" data-footer-signature="">/.test(html) && /Har attempt,/.test(html), 'the signature line (decorative, aria-hidden)');
  // UX2A L-13 (axe, serious, dispatch 46818694697): even decorative large text needs ≥ 3:1 — both tones, from the tokens
  const fcss = o['app/footer.css'] ?? read('app/footer.css');
  const globals = read('app/globals.css');
  const hexOf = (rule) => {
    const tok = ((fcss.match(new RegExp(`\\.${rule} \\{[^}]*?color: var\\(--([a-z0-9-]+)\\)`)) || [])[1]);
    return tok && (globals.match(new RegExp(`--${tok}: (#[0-9a-f]{6});`, 'i')) || [])[1];
  };
  const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const onWhite = (h) => (lum('#ffffff') + 0.05) / (lum(h) + 0.05);
  for (const rule of ['cl-ft__sig', 'cl-ft__sig-b']) {
    const hex = hexOf(rule);
    assert(hex && onWhite(hex) >= 3, `.${rule}: contrast ${hex ? onWhite(hex).toFixed(2) : 'unknown'}:1 on white (large text needs ≥ 3:1)`);
  }
  return 'live = link + Live · others Soon (text) · failed read → All exams only · signature aria-hidden';
}

function checkTry(o = {}) {
  const ids = loadTs('content/landing-page/sample-questions.ts', undefined, o).LANDING_SAMPLE_QUESTION_IDS;
  assert(Array.isArray(ids) && ids.length === 0, `the curated list must stay EMPTY until the owner approves it (${ids.length} ids)`);
  const none = renderLanding({ overrides: o });
  assert(!/data-landing-section="try-question"/.test(none) && !/href="#lp-try"/.test(none), 'no curated question → the section and the hero link must be hidden');
  const html = renderLanding({ data: DATA({ samples: [SAMPLE] }), overrides: o });
  const sec = (html.match(/<section[^>]*data-landing-section="try-question"[\s\S]*?<\/section>/) || [])[0] || '';
  assert(sec && /href="#lp-try"/.test(html), 'a curated question → the section + the hero "Try a question" link');
  assert(count(sec, /<button type="button" class="lp-op"/g) === 4, 'four real <button> options');
  assert(!sec.includes(SAMPLE.explanation) && !/data-try-verdict/.test(sec) && !/lp-op--c/.test(sec), 'the answer / explanation is in the first HTML (must appear only after a choice)');
  assert(/\.lp-op \{[\s\S]*?min-height: 48px;/.test(read('app/(landing)/landing.css')), 'options under 48 px');
  const comp = (o['components/landing-v1/try-question.tsx'] ?? read('components/landing-v1/try-question.tsx')).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
  assert(/aria-live="polite"/.test(comp) && /t\.right : t\.wrong/.test(comp) && /\{t\.correct\}/.test(comp) && /\{t\.yourAnswer\}/.test(comp), 'the outcome must be announced and told in text');
  assert(!/public-stats\.server/.test(comp) && !/fetch\(|supabase/i.test(comp), 'the client island must not read data itself');
  return 'hidden when empty · buttons · answer hidden until chosen · announced in text · list empty until approved';
}

function checkBudgets(o = {}) {
  const css = o['app/(landing)/landing.css'] ?? read('app/(landing)/landing.css');
  assert(/\.lp-stage \{\s*position: relative;\s*height: 520px;/.test(css) && /\.lp-phone \{[\s\S]*?height: 480px;/.test(css), 'the hero illustration must be a fixed-size box (no layout shift)');
  const files = ['components/landing-v1/landing-page.tsx', 'components/landing-v1/try-question.tsx', 'app/(landing)/page.tsx', 'app/(landing)/hi/page.tsx', 'app/(public)/featured/page.tsx', 'components/public/feature-page.tsx', 'components/footer/public-footer.tsx'];
  for (const f of files) assert(!/next\/font/.test(o[f] ?? read(f)), `${f}: a font import outside the root layout`);
  const en = o['app/(landing)/page.tsx'] ?? read('app/(landing)/page.tsx');
  assert(!/font-devanagari-optional|data-hi-font/.test(en) && !/--font-devanagari-optional/.test(css), '"/" must not map the Devanagari face');
  // the rupee sign is in the Devanagari subsets' unicode-range: on "/" it must render in the system font
  const html = renderLanding({ overrides: o });
  assert(/<span class="lp-rupee">₹<\/span>0/.test(html) && !/>₹0</.test(html) && /\.lp-rupee \{\s*font-family: system-ui, sans-serif;/.test(css), 'the "₹" must render in the system font (a Poppins "₹" downloads a Devanagari file on "/")');
  return 'fixed hero box · no font import outside the root layout · no Devanagari mapping on "/" · ₹ in the system font';
}

(async () => {
  await test('L2-1 no placeholder ships; library photos real (with alt) or none', () => checkPlaceholders());
  await test('L2-2 every number on "/" traces to a live read or is absent (D1: no aspirants count)', () => checkNumbers());
  await test('L2-3 only live routes are links; Memory Lock / Store / coins only behind their flags', () => checkLinks());
  await test('L2-4 language menu: a11y, real links, Esc / outside close, header only (none in the footer), hreflang', () => checkLanguageMenu());
  await test('L2-5 /featured: safe external links, owner dates, no embeds', () => checkFeatured());
  await test('L2-6 one h1 per page', () => checkOneH1());
  await test('L2-7 footer Exams column data-driven (Live / Soon / All exams)', () => checkFooterExams());
  await test('L2-8 Try a question: hidden when empty; answer revealed only after a choice', () => checkTry());
  await test('L2-9 CLS / font budget (static)', () => checkBudgets());
  await test('L2-10 negative controls: each broken variant is caught', async () => {
    const mut = (rel, a, b) => {
      const s = read(rel);
      assert(s.includes(a), `mutation anchor missing: ${rel}: ${a.slice(0, 60)}`);
      return { [rel]: s.replace(a, b) };
    };
    const P = 'components/landing-v1/landing-page.tsx';
    const cases = [
      ['a placeholder label in the library', () => checkPlaceholders(mut(P, '<p className="lp-eyebrow">{t.library.eyebrow}</p>', '<p className="lp-eyebrow">{t.library.eyebrow}</p><span>Real photo to be shot</span>'))],
      ['a photo grid without real photos', () => checkPlaceholders(mut(P, 'const photos = gallery.slice(0, 3);', 'const photos = gallery.length ? gallery.slice(0, 3) : [{ id: "x", src: "/x.webp", srcSet: "", alt: "", width: 1, height: 1 }];'))],
      ['a hard-coded number on "/"', () => checkNumbers(mut(P, '<p className="lp-lead">{t.exams.lead}</p>', '<p className="lp-lead">{t.exams.lead} 1,240 questions</p>'))],
      ['the example phone not aria-hidden', () => checkNumbers(mut(P, '<div className="lp-stage" aria-hidden="true" data-landing-example="">', '<div className="lp-stage" data-landing-example="">'))],
      ['an unknown count shown as 0', () => checkNumbers(mut(P, 'if (typeof data.questionCount === "number" && data.questionCount > 0)', 'if (true)'))],
      ['an aspirants count', () => checkNumbers(mut(P, '  items.push({ k: "free", value: t.numbers.free, label: t.numbers.freeLabel });', '  items.push({ k: "free", value: t.numbers.free, label: t.numbers.freeLabel });\n  items.push({ k: "a", value: "161", label: "aspirants joined" });'))],
      ['Memory Lock linked with the flag off', () => checkLinks(mut('lib/nav/visitor-nav.ts', 'if (features.memoryLock) links.push(', 'if (true) links.push('))],
      ['Store in the footer with the flag off', () => checkLinks(mut('lib/site/footer-links.ts', 'if (features.store) prepare.push(', 'if (true) prepare.push('))],
      ['a link to a missing route', () => checkLinks(mut('content/feature-pages.ts', 'appHref: "/mistakes",', 'appHref: "/mistake-vault",'))],
      ['a not-live category linked on the landing', () => checkLinks(mut(P, '<li key={c.key} className="lp-srow" data-category={c.slug} data-live="false">', '<li key={c.key} className="lp-srow" data-category={c.slug} data-live="false"><a href={`/exams/${c.slug}`}>x</a>'))],
      ['the language menu without aria-current', () => checkLanguageMenu(mut('components/nav/visitor-header.tsx', 'aria-current={t.lang === "hi" ? "page" : undefined}', ''))],
      ['the language menu back in the footer', () => checkLanguageMenu(mut('components/footer/public-footer.tsx', '{listings.length > 0 && <FooterListings', '<details className="cl-lang cl-vh__lang" data-lang-switch="" data-dd="" />\n            {listings.length > 0 && <FooterListings'))],
      ['a featured link without noopener', () => checkFeatured(mut('app/(public)/featured/page.tsx', 'target="_blank"\n                  rel="noopener noreferrer"', 'target="_blank"\n                  rel="noreferrer"'))],
      ['the client island reads data itself', () => checkTry(mut('components/landing-v1/try-question.tsx', 'import Link from "next/link";', 'import Link from "next/link";\nconst r = () => fetch("/api/x");'))],
      ['an http featured URL', () => checkFeatured(mut('content/featured.ts', 'return u.protocol === "https:" ? u.toString() : null;', 'return u.toString();'))],
      ['a guessed featured date', () => checkFeatured(mut('content/featured.ts', 'date: "2026-10-14",', 'date: "2026-10-01",'))],
      ['a YouTube embed', () => checkFeatured(mut('app/(public)/featured/page.tsx', '<span className="text-body-lg font-semibold text-fg">{e.title}</span>', '<span className="text-body-lg font-semibold text-fg">{e.title}</span><iframe src="https://www.youtube.com/embed/x" />'))],
      ['a second h1', () => checkOneH1(mut(P, '<h2 id="lp-pain-h" className="lp-h2">', '<h1>x</h1><h2 id="lp-pain-h" className="lp-h2">'))],
      ['a not-live category as a footer link', () => checkFooterExams(mut('lib/site/footer-links.ts', 'c.href ? { label: c.name, href: c.href, live: true } : { label: c.name, href: null, soon: true }', '{ label: c.name, href: `/exams/${c.slug}`, live: true }'))],
      ['the signature tone back to 1.5:1', () => checkFooterExams(mut('app/footer.css', '.cl-ft__sig-b {\n  color: var(--color-cl-blue);', '.cl-ft__sig-b {\n  color: var(--color-cl-blue-line);'))],
      ['the signature line read aloud',() => checkFooterExams(mut('components/footer/public-footer.tsx', '<p className="cl-ft__sig" aria-hidden="true" data-footer-signature="">', '<p className="cl-ft__sig" data-footer-signature="">'))],
      ['the answer in the first HTML', () => checkTry(mut('components/landing-v1/try-question.tsx', '        {answered && (\n          <>', '        {true && (\n          <>'))],
      ['an unapproved curated id', () => checkTry(mut('content/landing-page/sample-questions.ts', 'LANDING_SAMPLE_QUESTION_IDS: readonly string[] = [];', 'LANDING_SAMPLE_QUESTION_IDS: readonly string[] = ["00000000-0000-0000-0000-000000000000"];'))],
      ['the hero box without a fixed height', () => checkBudgets(mut('app/(landing)/landing.css', '.lp-stage {\n  position: relative;\n  height: 520px;', '.lp-stage {\n  position: relative;\n  min-height: 520px;'))],
      ['the rupee sign in Poppins', () => checkBudgets(mut(P, '<span className="lp-rupee">₹</span>', '₹'))],
      ['a font import in the landing', () => checkBudgets(mut(P, 'import Link from "next/link";', 'import Link from "next/link";\nimport localFont from "next/font/local";'))],
    ];
    const missed = [];
    for (const [name, fn] of cases) {
      try {
        await fn();
        missed.push(name);
      } catch (e) {
        if (/mutation anchor missing/.test(String(e.message))) missed.push(`${name}: ${e.message}`);
      }
    }
    assert(missed.length === 0, `not caught: ${missed.join(' | ')}`);
    return `${cases.length} mutations caught`;
  });
  console.log('LANDING-2 landing v2 / header v2 / footer v2 / featured / feature pages (offline)');
  console.log(results.join('\n'));
  console.log(`\nLANDING-2: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
