#!/usr/bin/env node
/**
 * FOOTER-1 gate (owner spec docs/design/FOOTER_V1_SPEC.md + decisions 23 Nov 2026) — offline, no network, no DB.
 *   F-1 page groups: the landing, the cached public shell and the per-request visitor pages render THE PublicFooter;
 *       signed-in student pages THE StudentFooter; a live attempt (exam focus) and admin no footer; no other <footer>
 *       in app / components; the old navy SiteFooter and the landing's inline footer are gone; each footer renders ONE
 *       <footer> landmark. SIGNIN-REDESIGN-1 (re-pointed, rule kept): the four auth pages get THE small auth footer
 *       (components/footer/auth-footer.tsx) instead — its own rules are held by SIGNIN-REDESIGN-1 S-4
 *   F-2 config: FOOTER-1b (owner, 23 Nov 2026) — the e-mail is exactly the owner-approved public address, set in
 *       lib/site/footer-config.ts only (never read from the account / shell copy: no supportEmail / SHELL_COPY in footer
 *       code) and rendered as ONE mailto; never a placeholder ("[contact", "example.com", href="#"); a placeholder value in
 *       the config is refused; an unset value hides its element; the library line links /about#started and that anchor
 *       exists on /about
 *   F-3 only real routes: every footer href resolves to an existing app route; not-ready items are text, not links
 *       (Daily free mock, Learn, Partner Schools left out)
 *   F-4 sign-up band: never on / and /hi or auth pages; "Start free" → /auth/signup when sign-up is open, "Explore
 *       exams" → /exams when closed; hidden for a signed-in visitor (cached pages: the data-auth hint; per-request pages:
 *       a student never gets the public footer)
 *   F-5 language: FOOTER-LISTINGS-1 (owner, 9 Dec 2026) — no language switch in the footer (EN or HI, any call site);
 *       THE header switch stays on / and /hi; Hindi copy only on /hi (same keys)
 *   F-6 links: external social links rel="noopener noreferrer" + target _blank + aria-label (the listings: F-14); no
 *       emoji in any render
 *   F-7 payment-gateway compliance (owner decision 6): the public footer ALWAYS links Privacy, Terms, Refund, Shipping
 *       and Contact (whatever the category data, language or band)
 *   F-8 trust line: "© year Courage Library · Registered MSME (Udyam)" always; Razorpay only while payments are on; the
 *       not-affiliated line in EN and HI
 *   F-9 student slim line: Help · Privacy · Terms · Refunds (+ Contact on desktop); 48 px rows on phones (R10); tokens only
 *   F-10 negative controls: each broken variant is caught
 *   F-11 the band never waits on a DB / auth / settings read (R-6 follow-up): a value, no Suspense, no reads
 *   F-12 FOOTER-1b socials: siteConfig.links = exactly the five official accounts (never fetched here); rendered order
 *       YouTube · Instagram · Facebook · X · LinkedIn; aria-label "Courage Library on <Platform>" (X: "X (Twitter)");
 *       target _blank + rel noopener noreferrer; monochrome SVG (currentColor, no colour literal); the JSON-LD sameAs is
 *       exactly these five
 *   F-14 FOOTER-LISTINGS-1 "Find us on": footerListings() = exactly Aura++ · Buy Me a Coffee · GitHub (https only, no
 *       social network repeated); every listing <a> is in the server HTML (EN + HI) with target _blank + rel "noopener"
 *       (never nofollow), plain text; <nav aria-label> from the copy (EN + HI keys); right after the socials; none when
 *       the list is empty; 2.5 s rotation pausing on hover / focus; a reduced-motion static list; student footer untouched
 * Run: node scripts/test_footer1.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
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

const STUBS = {
  'next/link': { __esModule: true, default: ({ href, children, prefetch: _p, ...p }) => React.createElement('a', { href: String(href), ...p }, children) },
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
    return require(id);
  };
  m._compile(js, file);
  return m.exports;
}

const PF = 'components/footer/public-footer.tsx';
const SF = 'components/footer/student-footer.tsx';
const AF = 'components/footer/auth-footer.tsx'; // SIGNIN-REDESIGN-1: the four auth pages only
const CFG = 'lib/site/footer-config.ts';
const LINKS = 'lib/site/footer-links.ts';
const COPY = 'content/footer.ts';
const SRC = {
  pf: read(PF),
  sf: read(SF),
  cfg: read(CFG),
  links: read(LINKS),
  copy: read(COPY),
  // AUTH-FRAME-1 (re-pointed, rules kept): the session shell + its visitor header module (shared with THE auth frame)
  app: read('components/shell/app-shell.tsx') + '\n' + read('components/shell/signed-out-header.tsx'),
  // AUTH-FRAME-1 (owner OK 26 Dec 2026, exam-frame checks moved): THE exam console's own route group layout
  exam: read('app/(exam)/layout.tsx'),
  pub: read('components/shell/public-shell.tsx'),
  landing: read('components/landing-v1/landing-page.tsx'),
  css: read('app/footer.css'),
  navcss: read('app/nav-student.css'),
  site: read('config/site.ts'),
  icon: read('components/footer/social-icon.tsx'),
};
// FOOTER-1b (owner-approved, 23 Nov 2026): the public contact address and the five official accounts
const APPROVED_EMAIL = ['support', 'couragelibrary.in'].join('@');
const OFFICIAL = [
  ['youtube', 'YouTube', 'https://www.youtube.com/@CourageLibraryMock'],
  ['instagram', 'Instagram', 'https://www.instagram.com/couragelibraryofficial/'],
  ['facebook', 'Facebook', 'https://www.facebook.com/couragelibrary'],
  ['twitter', 'X (Twitter)', 'https://x.com/CourageLibrary'],
  ['linkedin', 'LinkedIn', 'https://www.linkedin.com/company/courage-library'],
];
const CATS = [
  { slug: 'ssc', name: 'SSC', href: '/exams/ssc' },
  { slug: 'banking', name: 'Banking', href: null },
  { slug: 'railway', name: 'Railways', href: null },
  { slug: 'police', name: 'Police', href: null },
  { slug: 'defence', name: 'Defence', href: null },
  { slug: 'teaching', name: 'Teaching', href: null },
];
function renderPublic(o = {}, overrides = {}) {
  const { PublicFooter } = loadTs(PF, overrides);
  const { FOOTER_EN, FOOTER_HI } = loadTs(COPY, overrides);
  const lang = o.lang ?? 'en';
  return renderToStaticMarkup(
    React.createElement(PublicFooter, {
      t: lang === 'hi' ? FOOTER_HI : FOOTER_EN,
      categories: o.categories ?? CATS,
      band: o.band === undefined ? { open: true, authHint: false } : o.band,
      paymentsEnabled: o.payments ?? false,
      year: 2026,
    }),
  );
}
const renderStudent = (overrides = {}) => renderToStaticMarkup(React.createElement(loadTs(SF, overrides).StudentFooter, { year: 2026 }));
const hrefs = (html) => [...html.matchAll(/<a\b[^>]*href="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));

// ---------------------------------------------------------------- route table (app/**/page.tsx, deployed extensions only)
function routePatterns() {
  const out = [];
  (function walk(dir, segs) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (e.name === 'api' || e.name.startsWith('_')) continue;
        walk(path.join(dir, e.name), /^\(.*\)$/.test(e.name) ? segs : [...segs, e.name]);
      } else if (e.name === 'page.tsx' || e.name === 'page.ts') {
        const rx = segs.map((s) => (/^\[\[?\.\.\./.test(s) ? '(?:/.+)?' : /^\[.+\]$/.test(s) ? '/[^/]+' : `/${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)).join('');
        out.push(new RegExp(`^${rx || '/'}$`.replace('^/$', '^/$')));
      }
    }
  })(path.join(ROOT, 'app'), []);
  return out;
}
const ROUTES = routePatterns();
const resolves = (href) => {
  const p = href.split(/[?#]/)[0] || '/';
  return ROUTES.some((r) => r.test(p));
};

// ---------------------------------------------------------------- checks
function checkGroups(src) {
  const app = code(src.app);
  // exam focus: only <main>, no footer — AUTH-FRAME-1 (owner OK 26 Dec 2026): THE route group app/(exam), its layout
  const focus = code(src.exam);
  assert(/<main id="main-content"[^>]*data-exam-focus=""/.test(focus) && !/footer|Footer/.test(focus.replace(/data-exam-focus/g, '')) && !/isExamFocus\(/.test(app), 'exam focus renders a footer');
  assert(/const footer = <StudentFooter \/>;/.test(app) && /footer=\{footer\}/.test(app), 'students do not get THE student footer');
  // SIGNIN-REDESIGN-1 (re-pointed, rule kept): every visitor page but the four auth pages (isAuthFooterPage) gets THE public footer
  assert(/const visitorFooter = pathname\.startsWith\("\/admin"\) \? null : (?:isAuthFooterPage\(pathname\) \? \(\s*<AuthFooter \/>\s*\) : )?\(\s*<PublicFooter/.test(app) && /<\/main>\s*\{visitorFooter\}/.test(app), 'visitors do not get THE public footer (or admin gets one)');
  assert(/<PublicFooter t=\{FOOTER_EN\} categories=\{categories\}/.test(code(src.pub)), 'the cached public shell does not render THE public footer');
  assert(/<PublicFooter\s+t=\{footerCopy\(t\.lang\)\}/.test(code(src.landing)) && !/<footer\b|function Footer\(/.test(code(src.landing)), 'the landing keeps its own footer');
  assert(!fs.existsSync(path.join(ROOT, 'components/shell/site-footer.tsx')) && !/SiteFooter/.test(app + code(src.pub)), 'the old navy SiteFooter is still there');
  // no other <footer> element in app / components
  const files = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (e.name !== 'node_modules') walk(p);
      } else if (/\.tsx$/.test(e.name)) files.push(p);
    }
  })(path.join(ROOT, 'app'));
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx$/.test(e.name)) files.push(p);
    }
  })(path.join(ROOT, 'components'));
  const others = files.filter((f) => /<footer\b/.test(code(fs.readFileSync(f, 'utf8')))).map((f) => path.relative(ROOT, f).split(path.sep).join('/')).filter((f) => ![PF, SF, AF].includes(f));
  assert(others.length === 0, `other <footer> elements: ${others.join(', ')}`);
  const pf = renderPublic();
  const sf = renderStudent();
  assert((pf.match(/<footer\b/g) || []).length === 1 && (sf.match(/<footer\b/g) || []).length === 1 && (code(read(AF)).match(/<footer\b/g) || []).length === 1, 'a footer renders more than one <footer> landmark');
  assert(/<nav aria-label="Footer"/.test(pf) && /<nav aria-label="Help and legal"/.test(sf), 'footer navs lack their distinct labels');
  return `${files.length} files · one <footer> each · exam focus + admin none`;
}

const PLACEHOLDER = /\[contact|example\.com|href="#"|placeholder|your-handle|lorem/i;
function checkConfig(overrides = {}) {
  const html = renderPublic({}, overrides);
  // FOOTER-1b: exactly ONE mailto, to the owner-approved public address
  const mails = [...html.matchAll(/href="mailto:([^"]*)"/g)].map((m) => m[1]);
  assert(mails.length === 1 && mails[0] === APPROVED_EMAIL && /data-footer-email=""/.test(html), `the footer e-mail is not exactly the approved address (${mails.length} mailto)`);
  assert(!PLACEHOLDER.test(html), `a placeholder in the footer: ${(html.match(PLACEHOLDER) || [])[0]}`);
  const cfg = loadTs(CFG, overrides);
  assert(cfg.FOOTER_CONFIG.contactEmail === APPROVED_EMAIL, 'contactEmail is not the owner-approved public address');
  assert(cfg.footerEmail({ ...cfg.FOOTER_CONFIG, contactEmail: 'hello@example.com' }) === null && cfg.footerSocials({ ...cfg.FOOTER_CONFIG, social: { youtube: 'https://example.com/x', instagram: '#', telegram: 'http://t.me/x' } }).length === 0, 'a placeholder / non-https value is accepted');
  // an unset value hides its element
  const unset = renderPublic({}, { ...overrides, [CFG]: (overrides[CFG] ?? SRC.cfg).replace(`contactEmail: "${APPROVED_EMAIL}",`, 'contactEmail: null,') });
  assert(!/mailto:/.test(unset) && !/data-footer-email/.test(unset), 'an unset contact e-mail is rendered');
  // never read from the account / shell copy; the address is written in footer-config only
  const all = [SRC.pf, SRC.sf, overrides[CFG] ?? SRC.cfg, SRC.links, SRC.copy].join('\n');
  assert(!/supportEmail|SHELL_COPY|SUPPORT_EMAIL/.test(all), 'the footer reads the account / shell support address');
  const literal = (s) => (s.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/g) || []).filter((e) => !/example\.com$/.test(e));
  assert(literal(overrides[CFG] ?? SRC.cfg).join() === APPROVED_EMAIL && [SRC.pf, SRC.sf, SRC.links, SRC.copy].every((s) => literal(s).length === 0), 'an address other than the approved one, or outside footer-config');
  // library line
  assert(cfg.FOOTER_CONFIG.libraryPath === '/about#started' && /<PublicSection id="started"/.test(read('app/(site)/about/page.tsx')) && /<h2 id=\{id\}/.test(read('components/public/public-page.tsx')), 'the library path is not /about#started or the anchor is missing');
  assert(/href="\/about#started"[^>]*data-footer-library=""/.test(html), 'library line missing');
  return 'one mailto = the approved address (footer-config only) · unset → hidden · placeholders refused · library → /about#started';
}

function checkConfigured(overrides = {}) {
  // another configured state (test-only values on an invented test domain, never shipped) renders correctly too
  const src = (overrides[CFG] ?? SRC.cfg).replace(`contactEmail: "${APPROVED_EMAIL}",`, 'contactEmail: "team@fixture-domain.test",');
  const html = renderPublic({}, { ...overrides, [CFG]: src });
  assert(/href="mailto:team@fixture-domain\.test"/.test(html), 'a configured e-mail is not rendered');
  const socials = [...html.matchAll(/<a\b[^>]*class="cl-ft__soc-a"[^>]*>/g)].map((m) => m[0]);
  assert(socials.length === 5, `configured socials ${socials.length}`);
  // the listings (F-14) carry rel="noopener" without noreferrer and a visible text label instead of an aria-label
  for (const a of (html.match(/<a\b[^>]*href="https?:[^"]*"[^>]*>/g) || []).filter((x) => !/data-footer-listing=/.test(x))) {
    assert(/target="_blank"/.test(a) && /rel="noopener noreferrer"/.test(a) && /aria-label="[^"]+"/.test(a), `external link without target / rel / aria-label: ${a.slice(0, 160)}`);
  }
  assert(/aria-label="Courage Library on YouTube"/.test(html), 'social aria-label');
  return 'e-mail + five socials · rel + target + aria-label';
}

/** F-12 FOOTER-1b: the five official accounts — config, render order, labels, link safety, monochrome icons, sameAs */
function checkSocials(overrides = {}, src = SRC) {
  const site = loadTs('config/site.ts', overrides).siteConfig;
  const set = Object.entries(site.links).filter(([, v]) => String(v || '').trim());
  assert(set.length === 5 && OFFICIAL.every(([k, , u]) => site.links[k] === u), `siteConfig.links is not exactly the five official accounts: ${set.map(([k]) => k).join(', ')}`);
  const html = renderPublic({}, overrides);
  const as = [...html.matchAll(/<a\b([^>]*class="cl-ft__soc-a"[^>]*)>/g)].map((m) => m[1]);
  const got = as.map((a) => [(a.match(/href="([^"]*)"/) || [])[1], (a.match(/aria-label="([^"]*)"/) || [])[1]]);
  const want = OFFICIAL.map(([, label, url]) => [url, `Courage Library on ${label}`]);
  assert(JSON.stringify(got) === JSON.stringify(want), `socials (order / href / aria-label) differ:\n got ${JSON.stringify(got)}\n want ${JSON.stringify(want)}`);
  assert(as.every((a) => /target="_blank"/.test(a) && /rel="noopener noreferrer"/.test(a)), 'a social link without target _blank / rel noopener noreferrer');
  const hi = renderPublic({ lang: 'hi', band: null }, overrides);
  assert((hi.match(/class="cl-ft__soc-a"/g) || []).length === 5 && /aria-label="YouTube पर Courage Library"/.test(hi), '/hi socials');
  // monochrome: every icon draws with currentColor, no colour literal, no gradient / image
  const icon = code(src.icon);
  assert(/stroke: "currentColor"/.test(icon) && !/#[0-9a-fA-F]{3,8}\b|rgba?\(|linearGradient|<image|fill: "(?!none|currentColor)/.test(icon), 'a social icon is not monochrome (currentColor only)');
  const svgs = html.match(/<a\b[^>]*class="cl-ft__soc-a"[^>]*>[\s\S]*?<\/a>/g) || [];
  assert(svgs.length === 5 && svgs.every((s) => /<svg\b/.test(s) && !/fill="#|stroke="#/.test(s)), 'rendered icons are not monochrome SVG');
  // JSON-LD sameAs = exactly the five
  const org = loadTs('lib/seo/jsonld.ts', overrides).generateOrganizationSchema();
  assert(Array.isArray(org.sameAs) && org.sameAs.length === 5 && [...org.sameAs].sort().join() === OFFICIAL.map(([, , u]) => u).sort().join(), `JSON-LD sameAs is not exactly the five: ${JSON.stringify(org.sameAs)}`);
  // brief: sameAs = the configured NON-EMPTY links (whatever is configured, not a hard-coded list)
  assert([...org.sameAs].sort().join() === set.map(([, v]) => v).sort().join(), 'JSON-LD sameAs differs from the configured non-empty links');
  // brief: the config is set → 5 icons + the mailto render
  assert(as.length === 5 && /href="mailto:[^"]+"[^>]*data-footer-email=""/.test(html), 'configured: 5 icons + mailto not rendered');
  return 'five accounts · YouTube Instagram Facebook X LinkedIn · aria-labels · _blank + noopener · monochrome · sameAs = configured 5';
}

/** F-13 brief: an empty / unset value still hides its element (component behaviour), though the config is now filled */
function checkUnsetHides(overrides = {}) {
  const cfgSrc = overrides[CFG] ?? SRC.cfg;
  const blankOne = renderPublic({}, { ...overrides, [CFG]: cfgSrc.replace('linkedin: siteConfig.links.linkedin,', 'linkedin: "",') });
  assert((blankOne.match(/class="cl-ft__soc-a"/g) || []).length === 4 && !/linkedin\.com/.test(blankOne), 'an empty social still renders its icon');
  const spaces = renderPublic({}, { ...overrides, [CFG]: cfgSrc.replace('youtube: siteConfig.links.youtube,', 'youtube: "   ",') });
  assert((spaces.match(/class="cl-ft__soc-a"/g) || []).length === 4 && !/youtube\.com/.test(spaces), 'a blank (spaces) social still renders its icon');
  let none = cfgSrc;
  for (const k of ['youtube', 'instagram', 'telegram', 'twitter', 'linkedin', 'facebook', 'whatsapp']) none = none.replace(`${k}: siteConfig.links.${k},`, `${k}: "",`);
  const noneHtml = renderPublic({}, { ...overrides, [CFG]: none });
  assert(!/data-footer-social/.test(noneHtml) && !/cl-ft__soc/.test(noneHtml), 'no socials configured, but the social list renders');
  const noMail = renderPublic({}, { ...overrides, [CFG]: cfgSrc.replace(/contactEmail: "[^"]*",/, 'contactEmail: null,') });
  assert(!/mailto:/.test(noMail) && !/data-footer-email/.test(noMail), 'an unset e-mail still renders');
  const emptyMail = renderPublic({}, { ...overrides, [CFG]: cfgSrc.replace(/contactEmail: "[^"]*",/, 'contactEmail: "",') });
  assert(!/mailto:/.test(emptyMail), 'an empty e-mail still renders');
  // and the JSON-LD drops an empty link too
  const site = loadTs('config/site.ts', { ...overrides, 'config/site.ts': SRC.site.replace('linkedin: "https://www.linkedin.com/company/courage-library",', 'linkedin: "",') }).siteConfig;
  const org = loadTs('lib/seo/jsonld.ts', { ...overrides, 'config/site.ts': SRC.site.replace('linkedin: "https://www.linkedin.com/company/courage-library",', 'linkedin: "",') }).generateOrganizationSchema();
  assert(org.sameAs.length === 4 && !org.sameAs.some((u) => /linkedin/.test(u)) && !site.links.linkedin, 'an empty link stays in the JSON-LD sameAs');
  // the gate never fetches a social URL (offline)
  const self = fs.readFileSync(__filename, 'utf8');
  assert(!/\bfetch\(|https?\.get\(|require\(['"]https?['"]\)|undici/.test(self.replace(/assert\(!\/[^\n]*/g, '')), 'the gate makes a network request');
  return 'one empty / blank social → 4 icons · none → no list · unset / empty e-mail → no mailto · sameAs drops empties · gate offline';
}

function checkRoutes(overrides = {}) {
  const html = renderPublic({}, overrides) + renderPublic({ lang: 'hi', band: null }, overrides) + renderStudent(overrides);
  const bad = [...new Set(hrefs(html).filter((h) => h.startsWith('/') && !resolves(h)))];
  assert(bad.length === 0, `footer links to missing routes: ${bad.join(', ')}`);
  // muted items are text
  const soon = html.match(/<span[^>]*data-footer-soon=""[^>]*>[^<]*/g) || [];
  assert(soon.length >= 4 && soon.every((s) => !/<a/.test(s)) && /Banking <span class="cl-ft__pill">Soon<\/span>/.test(html), 'not-ready categories must be muted text');
  assert(!/<a[^>]*>(?:Banking|Railways)</.test(html), 'a not-live category is a link');
  const L = loadTs(LINKS, overrides);
  const cols = L.footerColumns(loadTs(COPY, overrides).FOOTER_EN, CATS, { learnReady: false });
  const labels = cols.flatMap((c) => c.items.map((i) => i.label)).join(' | ');
  assert(!/Daily free mock|Partner Schools|^Learn$|\| Learn\b/.test(labels), `left-out items shown: ${labels}`);
  assert(cols[0].items.length === 6 && cols[0].items[5].href === '/exams', 'Exams column: 5 categories + All exams');
  assert(L.footerColumns(loadTs(COPY, overrides).FOOTER_EN, CATS, { learnReady: true })[1].items.some((i) => i.href === '/learn'), 'Learn does not appear once the index is ready');
  return `${new Set(hrefs(html)).size} hrefs resolve · muted = text`;
}

function checkBand(overrides = {}) {
  const L = loadTs(LINKS, overrides);
  assert(!L.bandAllowed('/') && !L.bandAllowed('/hi') && !L.bandAllowed('/auth/login') && !L.bandAllowed('/auth/signup?x=1') && L.bandAllowed('/exams') && L.bandAllowed('/privacy'), 'band page rule');
  const open = renderPublic({ band: { open: true, authHint: false } }, overrides);
  assert(/href="\/auth\/signup"[^>]*data-footer-start="signup"[^>]*>Start free</.test(open), 'open → Start free /auth/signup');
  const closed = renderPublic({ band: { open: false, authHint: false } }, overrides);
  assert(/href="\/exams"[^>]*data-footer-start="explore"[^>]*>Explore exams</.test(closed) && !/auth\/signup/.test(closed), 'closed → Explore exams /exams');
  const hint = renderPublic({ band: { open: true, authHint: true } }, overrides);
  assert(/<aside class="cl-ft-band auth-out"/.test(hint) && /html\[data-auth="in"\] \.auth-out/.test(read('app/globals.css')), 'signed-in hint does not hide the band on cached pages');
  assert(!/data-footer-band/.test(renderPublic({ band: null }, overrides)), 'band: null still renders');
  // R-6 follow-up (owner): per-request pages pass the safe default (no read); cached pages pass the value they resolved
  assert(/band=\{bandAllowed\(pathname\) \? \{ open: false, authHint: false \} : null\}/.test(code(SRC.app)) && /band=\{null\}/.test(code(SRC.landing)) && /band=\{\{ open: signup, authHint: true \}\}/.test(code(SRC.pub)), 'band wiring');
  return 'open / closed / hint / landing + auth none';
}

/**
 * F-11 (owner, R-6 follow-up): the band NEVER waits on a DB / auth / settings read on a request — `open` is a value (no
 * promise, no Suspense, no async band component); the per-request shell passes a literal; the footer components call
 * no auth / settings / data read themselves; the cached shell's value is read BEFORE rendering (ISR, not per request).
 */
const READ_CALLS = /getSignupAvailability|signupOpen\(|getUser\(|getSession\(|getServerSession|createServerSupabaseClient|createAdminServerSupabaseClient|\.rpc\(|\.from\(/;
function checkNoBlockingBand(src = SRC) {
  const pf = code(src.pf);
  assert(/band: \{ open: boolean; authHint: boolean \} \| null;/.test(pf), 'the band takes a promise (it could wait on a read)');
  assert(!/BandSlot|ResolvedBand/.test(pf) && !/open instanceof Promise/.test(pf), 'a streamed / awaited band slot is back');
  for (const [n, s] of [['public-footer', pf], ['student-footer', code(src.sf)], ['footer-links', code(src.links)], ['footer-config', code(src.cfg)]]) {
    const m = s.match(READ_CALLS);
    assert(!m, `${n} reads auth / settings / data itself (${m && m[0]})`);
  }
  const app = code(src.app);
  const bandArg = (app.match(/<PublicFooter[\s\S]*?band=\{([^\n]*)\}\n/) || [])[1] || '';
  assert(/^bandAllowed\(pathname\) \? \{ open: false, authHint: false \} : null$/.test(bandArg.trim()), `the per-request band reads something: ${bandArg}`);
  const pub = code(src.pub);
  assert(/const \[signup, live\] = await Promise\.all\(\[signupOpen\(\), loadNavLive\(\)\]\);/.test(pub) && /band=\{\{ open: signup, authHint: true \}\}/.test(pub), 'the cached shell does not pass its already-resolved value');
  return 'value only · no Suspense · no reads in the footer · per-request default "Explore exams"';
}

function checkLang(overrides = {}, src = SRC) {
  const L = loadTs(LINKS, overrides);
  assert(L.footerLangFor('/hi') === 'hi' && L.footerLangFor('/') === 'en' && L.footerLangFor('/hi/learn/x') === 'en', 'Hindi only on /hi');
  // FOOTER-LISTINGS-1: no switch in the footer — no prop, no import, no render (EN or HI), no footer switch CSS
  const pf = code(overrides[PF] ?? SRC.pf);
  assert(!/langSwitch|LangSwitch|visitor-header/.test(pf), 'PublicFooter still takes / imports the language switch');
  for (const [n, s] of [['landing', src.landing], ['app shell', src.app], ['public shell', src.pub]]) {
    const calls = code(s).match(/<PublicFooter\b[\s\S]*?\/>/g) || [];
    assert(calls.length >= 1 && calls.every((c) => !/langSwitch/.test(c)), `${n}: PublicFooter still gets a langSwitch prop`);
  }
  assert(!/cl-ft__lang|\.cl-vh__lang/.test(code(src.css)), 'footer language-switch CSS left in app/footer.css');
  const hi = renderPublic({ lang: 'hi', band: null }, overrides);
  const en = renderPublic({ band: null }, overrides);
  for (const [n, h] of [['en', en], ['hi', hi]]) assert(!/data-lang-switch|cl-lang__|hrefLang="(en|hi)"|hreflang="(en|hi)"/i.test(h), `${n}: the footer renders a language switch`);
  // THE header switch is untouched: still on the landing (/ and /hi) only
  const vh = read('components/nav/visitor-header.tsx');
  assert((vh.match(/\{langSwitch && <LangSwitch t=\{t\} className="cl-vh__lang cl-vh__lang--(bar|menu)" \/>\}/g) || []).length === 2 && /<VisitorHeader[\s\S]*?\n\s+langSwitch\n/.test(src.landing) && /langSwitch=\{false\}/.test(src.pub) && /langSwitch=\{false\}/.test(src.app), 'THE header switch changed (bar + menu on the landing only)');
  for (const s of ['परीक्षाएँ', 'तैयारी', 'कंपनी', 'नियम', 'फ़ीचर्ड', 'लाइव', 'प्राइवेसी पॉलिसी', 'पंजीकृत MSME (उद्यम)', 'जल्द']) assert(hi.includes(s), `/hi footer misses "${s}"`);
  const { FOOTER_EN, FOOTER_HI } = loadTs(COPY, overrides);
  const keys = (o) => Object.keys(o).sort().join(',');
  assert(keys(FOOTER_EN) === keys(FOOTER_HI) && Object.entries(FOOTER_HI).every(([, v]) => typeof v === 'function' || String(v).length > 0), 'EN / HI keys differ or a Hindi string is empty');
  return 'no footer switch (EN / HI, any call site) · THE header switch unchanged · Hindi copy on /hi';
}

/** F-14 FOOTER-LISTINGS-1: the "Find us on" spot */
const LST = 'components/footer/footer-listings.tsx';
const LISTINGS = [
  ['auraplusplus', 'Aura++', 'https://auraplusplus.com/projects/courage-library'],
  ['buymeacoffee', 'Buy Me a Coffee', 'https://buymeacoffee.com/couragelibrary'],
  ['github', 'GitHub', 'https://github.com/Courage-Library'],
];
const SOCIAL_HOST = /youtube\.com|youtu\.be|instagram\.com|facebook\.com|fb\.com|(^|\.)x\.com|twitter\.com|linkedin\.com|t\.me|telegram|whatsapp|wa\.me/i;
function checkListings(overrides = {}, css = SRC.css) {
  const cfg = loadTs(CFG, overrides);
  const site = loadTs('config/site.ts', overrides).siteConfig;
  const got = cfg.footerListings().map((l) => [l.key, l.label, l.href]);
  assert(JSON.stringify(got) === JSON.stringify(LISTINGS), `footerListings() is not exactly Aura++ · Buy Me a Coffee · GitHub:\n got ${JSON.stringify(got)}`);
  const socialUrls = Object.values(site.links).filter(Boolean);
  assert(got.every(([, , u]) => !SOCIAL_HOST.test(new URL(u).hostname) && !socialUrls.includes(u)), 'a social network is repeated in the listings');
  // validation: only absolute https URLs with a label
  const bad = [['a', 'A', 'http://listing.test/'], ['b', 'B', '//listing.test/'], ['c', 'C', '/relative'], ['d', '', 'https://listing.test/'], ['e', 'E', 'javascript:alert(1)'], ['f', 'F', 'https://example.com/x'], ['g', 'G', 'https://listing.test/a b']];
  const kept = cfg.footerListings({ ...cfg.FOOTER_CONFIG, listings: [...bad.map(([key, label, href]) => ({ key, label, href })), { key: 'ok', label: 'Ok', href: 'https://listing.test/ok' }] });
  assert(kept.length === 1 && kept[0].key === 'ok', `a non-https / placeholder / unlabelled listing is accepted: ${kept.map((l) => l.key).join(',')}`);
  // copy: same keys EN + HI
  const { FOOTER_EN, FOOTER_HI } = loadTs(COPY, overrides);
  assert(FOOTER_EN.findUsOn === 'Find us on' && FOOTER_HI.findUsOn === 'यहाँ भी मिलें' && FOOTER_EN.listingsNav && FOOTER_HI.listingsNav && FOOTER_EN.listingsNav !== FOOTER_HI.listingsNav, 'findUsOn / listingsNav copy (EN "Find us on", HI "यहाँ भी मिलें")');
  // the server HTML holds EVERY listing link, EN and HI
  for (const [lang, t] of [['en', FOOTER_EN], ['hi', FOOTER_HI]]) {
    const html = renderPublic({ lang, band: null }, overrides);
    assert(!/nofollow/i.test(html), `${lang}: nofollow in the footer`);
    const nav = (html.match(/<nav aria-label="([^"]*)" class="cl-ft__lst" data-footer-listings="">([\s\S]*?)<\/nav>/) || []);
    assert(nav[1] === t.listingsNav && nav[2].includes(`>${t.findUsOn}<`), `${lang}: no <nav aria-label="${t.listingsNav}"> with "${t.findUsOn}"`);
    const as = [...nav[2].matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)];
    assert(as.length === LISTINGS.length, `${lang}: ${as.length} listing links in the HTML (want all ${LISTINGS.length})`);
    as.forEach(([, attrs, text], i) => {
      const [, label, href] = LISTINGS[i];
      assert(attrs.includes(`href="${href}"`) && /target="_blank"/.test(attrs) && /rel="noopener"/.test(attrs) && text === label, `${lang}: listing ${i + 1} is not <a href="${href}" target="_blank" rel="noopener">${label}</a>: ${attrs} ${text}`);
    });
    assert(!/aria-hidden|aria-live|<img|<svg|\shidden[\s>=]/.test(nav[2]), `${lang}: a listing is hidden from assistive tech, announced live, or not plain text`);
    assert((nav[2].match(/data-on=""/g) || []).length === 1, `${lang}: not exactly one visible listing at first paint`);
    const soc = html.indexOf('data-footer-social');
    const lst = html.indexOf('data-footer-listings');
    const trust = html.indexOf('data-footer-trust');
    assert(soc > 0 && soc < lst && lst < trust, `${lang}: the listings are not right after the social icons`);
  }
  // empty → nothing
  const cfgSrc = overrides[CFG] ?? SRC.cfg;
  const emptyCfg = cfgSrc.replace(/ {2}listings: \[\n[\s\S]*?\n {2}\],/, '  listings: [],');
  assert(emptyCfg !== cfgSrc, 'listings block anchor missing');
  const empty = renderPublic({}, { ...overrides, [CFG]: emptyCfg });
  assert(!/data-footer-listings|cl-ft__lst|Find us on/.test(empty), 'no listings, but the listings nav renders');
  // the component directly with an empty list renders nothing either
  const { FooterListings } = loadTs(LST, overrides);
  assert(renderToStaticMarkup(React.createElement(FooterListings, { label: 'x', navLabel: 'y', listings: [] })) === '', 'FooterListings renders with no listings');
  // rotation: 2.5 s, pauses on hover and focus, never for reduced motion
  const comp = code(overrides[LST] ?? read(LST));
  assert(/^"use client";/.test((overrides[LST] ?? read(LST)).trim()) && /LISTINGS_ROTATE_MS = 2500;/.test(comp) && /setInterval\(/.test(comp) && /onMouseEnter=/.test(comp) && /onMouseLeave=/.test(comp) && /onFocus=/.test(comp) && /onBlur=/.test(comp) && /matchMedia\("\(prefers-reduced-motion: reduce\)"\)/.test(comp) && /const paused = hover \|\| focus \|\| reduced/.test(comp), 'rotation is not 2.5 s, or it does not pause on hover / focus / reduced motion');
  // reduced motion (CSS): no animation — the whole list inline with " · "
  const rm = (code(css).match(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/) || [])[1] || '';
  assert(/\.cl-ft__lst-li \{[^}]*opacity: 1;[^}]*transform: none;[^}]*transition: none;/.test(rm) && /\.cl-ft__lst-li \+ \.cl-ft__lst-li::before \{\s*content: "\\00b7";/.test(rm) && /\.cl-ft__lst-ul \{[^}]*display: inline-flex;/.test(rm), 'no reduced-motion static list (no animation, " · " separators)');
  assert(/\.cl-ft__lst-li \{[^}]*grid-area: 1 \/ 1;[^}]*opacity: 0;/.test(code(css)) && /\.cl-ft__lst-li\[data-on\],\s*\.cl-ft__lst-li:focus-within \{[^}]*opacity: 1;/.test(code(css)), 'the rotating stack (one visible, a focused link shown) is missing');
  // the student footer is untouched
  const sf = renderStudent(overrides);
  assert(!/data-footer-listings|cl-ft__lst|data-lang-switch/.test(sf) && !/footer-listings|footerListings/.test(SRC.sf), 'the student footer shows the listings or a switch');
  return '3 listings in order · https only · every link in the HTML (EN + HI) · _blank + noopener, no nofollow · nav label · after the socials · empty → none · 2.5 s, pause hover / focus · reduced-motion static list · student untouched';
}

const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{2712}\u{2714}\u{2716}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/u;
function checkEmoji(htmls) {
  for (const [n, h] of htmls) assert(!EMOJI.test(h), `${n}: emoji in the footer`);
  return `${htmls.length} renders`;
}

function checkCompliance(overrides = {}) {
  const L = loadTs(LINKS, overrides);
  const variants = [
    renderPublic({}, overrides),
    renderPublic({ categories: [] }, overrides),
    renderPublic({ lang: 'hi', band: null }, overrides),
    renderPublic({ band: null, payments: true }, overrides),
  ];
  for (const v of variants) {
    const hs = hrefs(v);
    const missing = [...L.COMPLIANCE_ROUTES, '/help'].filter((r) => !hs.includes(r));
    assert(missing.length === 0, `public footer misses compliance links: ${missing.join(', ')}`);
  }
  assert(JSON.stringify([...L.COMPLIANCE_ROUTES]) === JSON.stringify(['/privacy', '/terms', '/refund-policy', '/shipping-policy', '/contact']), 'the compliance set changed');
  return '/privacy /terms /refund-policy /shipping-policy /contact in every variant';
}

function checkTrust(overrides = {}) {
  const off = renderPublic({ payments: false }, overrides);
  const on = renderPublic({ payments: true }, overrides);
  assert(off.includes('© 2026 Courage Library · Registered MSME (Udyam)') && !/Razorpay/.test(off), 'payments off: no Razorpay, © + MSME always');
  assert(on.includes('© 2026 Courage Library · Registered MSME (Udyam) · Secure payments by Razorpay'), 'payments on: Razorpay line');
  assert(/data-not-affiliated=""[^>]*>Courage Library is an independent platform and is not affiliated with any exam conducting body\.</.test(off), 'EN not-affiliated line');
  assert(/data-not-affiliated=""[^>]*>Courage Library एक स्वतंत्र प्लेटफ़ॉर्म है/.test(renderPublic({ lang: 'hi', band: null }, overrides)), 'HI not-affiliated line');
  assert(/paymentsEnabled=\{isPaymentsEnabled\(\)\}/.test(SRC.app) && /paymentsEnabled=\{isPaymentsEnabled\(\)\}/.test(SRC.pub) && // LANDING-2 (re-pointed, rule kept): the landing reads the flag in its data module and hands it to the footer
    /paymentsEnabled=\{data\.paymentsOn\}/.test(SRC.landing) && /paymentsOn: isPaymentsEnabled\(\),/.test(read('lib/landing/landing-v2-data.ts')), 'payments flag not wired');
  return 'MSME always · Razorpay only with payments on · disclaimer EN + HI';
}

function checkStudent(overrides = {}, css = SRC.css) {
  const html = renderStudent(overrides);
  for (const [l, h] of [['Help', '/help'], ['Privacy', '/privacy'], ['Terms', '/terms'], ['Refunds', '/refund-policy'], ['Contact', '/contact']]) assert(new RegExp(`href="${h}"[^>]*>${l}<`).test(html), `student line misses ${l}`);
  assert(/© 2026 Courage Library/.test(html) && /<li class="cl-sf__desk"><a[^>]*href="\/contact"/.test(html), 'Contact is desktop-only; © line');
  const phone = (css.match(/@media \(max-width: 1023\.98px\) \{([\s\S]*?)\n\}/) || [])[1] || '';
  // 48 px on phones (R10 — above the spec's 44 px minimum)
  assert(/\.cl-sf__a \{\s*min-height: 48px;/.test(phone) && /\.cl-sf__desk \{\s*display: none;/.test(phone), 'student phone rows < 48 px or Contact shown on phones');
  const pub = (css.match(/@media \(max-width: 899\.98px\) \{([\s\S]*?)\n\}/) || [])[1] || '';
  assert(/\.cl-ft__a,\s*\.cl-ft__lib,\s*\.cl-ft__mail \{\s*min-height: 48px;/.test(pub) && /\.cl-ft__soc-a \{\s*width: 48px;\s*height: 48px;/.test(pub) && /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/.test(pub), 'public phone: 2 × 2 columns with 48 px rows');
  // tokens only
  const lit = code(css).match(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  assert(!lit, `colour literal in app/footer.css: ${lit && lit[0]}`);
  for (const [n, s] of [['public-footer', SRC.pf], ['student-footer', SRC.sf]]) assert(!/#[0-9a-fA-F]{3,8}\b(?![\w-])|rgba?\(/.test(code(s)), `colour literal in ${n}`);
  return 'links · desktop-only Contact · 48 px · tokens';
}

(async () => {
  console.log('FOOTER-1 site footer (static + render)');
  await test('F-1 page groups: public / student / none; one <footer>; old footers gone', () => checkGroups(SRC));
  await test('F-2 config: the approved public e-mail (footer-config only, one mailto), unset → hidden, no placeholders, library /about#started', () => checkConfig());
  await test('F-2b configured values render safely (test-only values)', () => checkConfigured());
  await test('F-12 FOOTER-1b socials: five accounts, order, labels, link safety, monochrome, JSON-LD sameAs', () => checkSocials());
  await test('F-13 an empty / unset value still hides its element (social icon, social list, mailto, sameAs entry)', () => checkUnsetHides());
  await test('F-3 only real routes are links; not-ready items muted / left out', () => checkRoutes());
  await test('F-4 sign-up band rules', () => checkBand());
  await test('F-5 no language switch in the footer (THE header switch unchanged); Hindi copy on /hi', () => checkLang());
  await test('F-14 FOOTER-LISTINGS-1 "Find us on": 3 listings, all in the HTML, noopener (no nofollow), rotation + reduced motion, empty → none', () => checkListings());
  await test('F-6 no emoji in any footer render', () =>
    checkEmoji([['public', renderPublic()], ['hi', renderPublic({ lang: 'hi', band: null })], ['student', renderStudent()], ['payments', renderPublic({ payments: true })]]));
  await test('F-7 payment-gateway compliance links always present', () => checkCompliance());
  await test('F-8 trust line + not-affiliated line', () => checkTrust());
  await test('F-11 the band never waits on a DB / auth / settings read (value only; per-request default "Explore exams")', () => checkNoBlockingBand());
  await test('F-9 student slim line; 48 px phone rows; tokens only', () => checkStudent());

  await test('F-10 negative controls: each broken variant is caught', () => {
    const mut = (s, a, b) => {
      if (!s.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 80)}`);
      return s.split(a).join(b);
    };
    const muts = [
      ['a footer inside a live exam', () => checkGroups({ ...SRC, exam: mut(SRC.exam, '    </main>', '    </main>\n    <StudentFooter />') })],
      ['students get the public footer', () => checkGroups({ ...SRC, app: mut(SRC.app, 'const footer = <StudentFooter />;', 'const footer = <PublicFooter t={FOOTER_EN} categories={[]} band={null} paymentsEnabled={false} />;') })],
      ['the landing keeps an inline footer', () => checkGroups({ ...SRC, landing: SRC.landing + '\nfunction Footer() { return <footer className="lp-ft" />; }\n' })],
      ['placeholder contact text', () => checkConfig({ [PF]: mut(SRC.pf, '{email && (', '{true && (').replace('{email}\n', '{email ?? "[contact email]"}\n') })],
      ['the address read from the shell copy', () => checkConfig({ [CFG]: mut(SRC.cfg, `contactEmail: "${APPROVED_EMAIL}",`, 'contactEmail: SHELL_COPY.supportEmail,') })],
      ['another address', () => checkConfig({ [CFG]: mut(SRC.cfg, `contactEmail: "${APPROVED_EMAIL}",`, 'contactEmail: "someone@other-domain.test",') })],
      ['the e-mail dropped', () => checkConfig({ [CFG]: mut(SRC.cfg, `contactEmail: "${APPROVED_EMAIL}",`, 'contactEmail: null,') })],
      ['FOOTER-1b icons out of order', () => checkSocials({ [CFG]: mut(SRC.cfg, '["youtube", "instagram", "facebook", "twitter", "linkedin",', '["youtube", "instagram", "twitter", "linkedin", "facebook",') })],
      ['FOOTER-1b X without "(Twitter)"', () => checkSocials({ [CFG]: mut(SRC.cfg, 'twitter: "X (Twitter)",', 'twitter: "X",') })],
      ['FOOTER-1b aria-label suffix', () => checkSocials({ [PF]: mut(SRC.pf, 'aria-label={t.socialOn(s.label)}', 'aria-label={`${t.socialOn(s.label)} ${t.opensNewTab}`}') })],
      ['FOOTER-1b a sixth account (sameAs + icons)', () => checkSocials({ 'config/site.ts': mut(SRC.site, 'telegram: "",', 'telegram: "https://t.me/couragelibrary",') })],
      ['FOOTER-1b a wrong URL', () => checkSocials({ 'config/site.ts': mut(SRC.site, 'https://x.com/CourageLibrary', 'https://x.com/CourageLibrary1') })],
      ['FOOTER-1b social without noopener', () => checkSocials({ [PF]: mut(SRC.pf, 'target="_blank" rel="noopener noreferrer" aria-label={t.socialOn(s.label)}', 'target="_blank" aria-label={t.socialOn(s.label)}') })],
      ['FOOTER-1b a coloured icon', () => checkSocials({}, { ...SRC, icon: SRC.icon.replace('stroke: "currentColor"', 'stroke: "#ff0000"') })],
      ['F-13 an empty social still renders', () => checkUnsetHides({ [CFG]: mut(SRC.cfg, 'return /^https:\\/\\/[^\\s]+$/.test(v) && !PLACEHOLDER_RX.test(v) ? [{ key, href: v, label: SOCIAL_LABEL[key] }] : [];', 'return [{ key, href: v || "https://x.invalid/", label: SOCIAL_LABEL[key] }];') })],
      ['F-13 the social list renders with no socials', () => checkUnsetHides({ [PF]: mut(SRC.pf, '{socials.length > 0 && (', '{socials.length >= 0 && (') })],
      ['F-13 an unset e-mail still renders', () => checkUnsetHides({ [PF]: mut(SRC.pf, '{email && (', '{true && (') })],
      ['socials without rel', () => checkConfigured({ [PF]: mut(SRC.pf, 'target="_blank" rel="noopener noreferrer" ', 'target="_blank" ') })],
      ['a link to a missing route', () => checkRoutes({ [LINKS]: mut(SRC.links, 'about: "/about",', 'about: "/about-us",') })],
      ['a not-ready category as a link', () => checkRoutes({ [LINKS]: mut(SRC.links, 'top.map((c) => (c.href ? { label: c.name, href: c.href, live: true } : { label: c.name, href: null, soon: true }))', 'top.map((c) => ({ label: c.name, href: `/exams/${c.slug}` }))') })],
      ['Daily free mock linked to a guess', () => checkRoutes({ [LINKS]: mut(SRC.links, '    { label: t.currentAffairs, href: FOOTER_ROUTES.currentAffairs, icon: "current-affairs" },\n', '    { label: t.currentAffairs, href: FOOTER_ROUTES.currentAffairs, icon: "current-affairs" },\n    { label: "Daily free mock", href: "/mock-tests" },\n') })],
      ['band on the landing', () => checkBand({ [LINKS]: mut(SRC.links, 'if (p === "/" || p === "/hi") return false;', '') })],
      ['band on auth pages', () => checkBand({ [LINKS]: mut(SRC.links, 'return !(p === "/auth" || p.startsWith("/auth/"));', 'return true;') })],
      ['closed sign-up still links sign-up', () => checkBand({ [PF]: mut(SRC.pf, 'href={band.open ? FOOTER_ROUTES.signUp : FOOTER_ROUTES.exams}', 'href={FOOTER_ROUTES.signUp}') })],
      ['the per-request band waits on the sign-up read', () => checkNoBlockingBand({ ...SRC, app: mut(SRC.app, 'band={bandAllowed(pathname) ? { open: false, authHint: false } : null}', 'band={bandAllowed(pathname) ? { open: await signupOpen(), authHint: false } : null}') })],
      ['the band takes a promise again', () => checkNoBlockingBand({ ...SRC, pf: mut(SRC.pf, 'band: { open: boolean; authHint: boolean } | null;', 'band: { open: boolean | Promise<boolean>; authHint: boolean } | null;') })],
      ['the footer reads the setting itself', () => checkNoBlockingBand({ ...SRC, pf: mut(SRC.pf, 'const email = footerEmail();', 'const email = footerEmail();\n  void getSignupAvailability();') })],
      ['Hindi footer on /hi/learn', () => checkLang({ [LINKS]: mut(SRC.links, 'return (pathname.split(/[?#]/)[0] || "/") === "/hi" ? "hi" : "en";', 'return pathname.startsWith("/hi") ? "hi" : "en";') })],
      ['a missing Hindi string', () => checkLang({ [COPY]: mut(SRC.copy, 'helpLegal: "मदद और नियम",', 'helpLegal: "",') })],
      ['emoji in the footer', () => checkEmoji([['x', renderPublic({}, { [COPY]: mut(SRC.copy, 'bandTitle: "Start preparing today",', 'bandTitle: "Start preparing today \u{1F680}",') })]])],
      ['Shipping Policy dropped', () => checkCompliance({ [LINKS]: mut(SRC.links, '        { label: t.shipping, href: FOOTER_ROUTES.shipping },\n', '') })],
      ['Contact dropped', () => checkCompliance({ [LINKS]: mut(SRC.links, '        { label: t.contact, href: FOOTER_ROUTES.contact },\n', '') })],
      ['Razorpay claimed with payments off', () => checkTrust({ [LINKS]: mut(SRC.links, '...(paymentsEnabled ? [t.razorpay] : [])', 't.razorpay') })],
      ['not-affiliated line removed', () => checkTrust({ [PF]: mut(SRC.pf, '                {t.notAffiliated}\n', '') })],
      ['student phone rows under 48 px', () => checkStudent({}, mut(SRC.css, '  .cl-sf__a {\n    min-height: 48px;', '  .cl-sf__a {\n    min-height: 30px;'))],
      ['public phone rows under 48 px', () => checkStudent({}, mut(SRC.css, '  .cl-ft__lib,\n  .cl-ft__mail {\n    min-height: 48px;', '  .cl-ft__lib,\n  .cl-ft__mail {\n    min-height: 36px;'))],
      ['a colour literal in the footer CSS', () => checkStudent({}, mut(SRC.css, '  background: var(--color-cl-cloud);', '  background: #f5f6fa;'))],
      // FOOTER-LISTINGS-1
      ['the language switch back in the footer (render)', () => checkLang({ [PF]: mut(SRC.pf, '{listings.length > 0 && <FooterListings', '<details className="cl-lang" data-lang-switch="" />\n            {listings.length > 0 && <FooterListings') })],
      ['the langSwitch prop back on a call site', () => checkLang({}, { ...SRC, landing: mut(SRC.landing, '        band={null}\n', '        band={null}\n        langSwitch={navLabels(t.lang)}\n') })],
      ['footer switch CSS left', () => checkLang({}, { ...SRC, css: SRC.css + '\n.cl-ft__lang {\n  background: var(--color-cl-white);\n}\n' })],
      ['THE header switch removed from the landing', () => checkLang({}, { ...SRC, landing: mut(SRC.landing, '      langSwitch\n', '') })],
      ['a listing link with nofollow', () => checkListings({ [LST]: mut(read(LST), 'rel="noopener"', 'rel="noopener nofollow"') })],
      ['a listing link with noreferrer (Aura++ verification)', () => checkListings({ [LST]: mut(read(LST), 'rel="noopener"', 'rel="noopener noreferrer"') })],
      ['only the visible listing in the HTML', () => checkListings({ [LST]: mut(read(LST), '{listings.map((l, i) => (', '{listings.filter((_, i) => i === active).map((l, i) => (') })],
      ['the hidden listings aria-hidden', () => checkListings({ [LST]: mut(read(LST), 'data-on={i === active % count ? "" : undefined}', 'data-on={i === active % count ? "" : undefined} aria-hidden={i === active % count ? undefined : true}') })],
      ['an http listing accepted', () => checkListings({ [CFG]: mut(SRC.cfg, 'label && HTTPS_RX.test(href) && ', 'label && ') })],
      ['a social network repeated in the listings', () => checkListings({ [CFG]: mut(SRC.cfg, '    { key: "github", label: "GitHub", href: "https://github.com/Courage-Library" },\n', '    { key: "github", label: "GitHub", href: "https://github.com/Courage-Library" },\n    { key: "youtube", label: "YouTube", href: "https://www.youtube.com/@CourageLibraryMock" },\n') })],
      ['listings out of order', () => checkListings({ [CFG]: mut(SRC.cfg, '    { key: "github", label: "GitHub", href: "https://github.com/Courage-Library" },\n', '').replace('  listings: [\n', '  listings: [\n    { key: "github", label: "GitHub", href: "https://github.com/Courage-Library" },\n') })],
      ['the listings nav with no listings', () => checkListings({ [PF]: mut(SRC.pf, '{listings.length > 0 && <FooterListings', '{<FooterListings'), [LST]: mut(read(LST), '  if (count === 0) return null;\n', '') })],
      ['the listings before the socials', () => checkListings({ [PF]: mut(SRC.pf, '            {listings.length > 0 && <FooterListings label={t.findUsOn} navLabel={t.listingsNav} listings={listings} />}\n', '').replace('            {socials.length > 0 && (', '            {listings.length > 0 && <FooterListings label={t.findUsOn} navLabel={t.listingsNav} listings={listings} />}\n            {socials.length > 0 && (') })],
      ['no reduced-motion static list', () => checkListings({}, mut(SRC.css, '@media (prefers-reduced-motion: reduce) {\n  .cl-ft__lst-ul', '@media print {\n  .cl-ft__lst-ul'))],
      ['the rotation never pauses on hover', () => checkListings({ [LST]: mut(read(LST), '        onMouseEnter={() => setHover(true)}\n', '') })],
      ['a Hindi "Find us on" missing', () => checkListings({ [COPY]: mut(SRC.copy, 'findUsOn: "यहाँ भी मिलें",', 'findUsOn: "",') })],
    ];
    const missed = [];
    for (const [name, run] of muts) {
      try {
        run();
        missed.push(name);
      } catch (e) {
        if (/mutation anchor missing/.test(String(e && e.message))) missed.push(`${name} (${e.message})`);
      }
    }
    assert(missed.length === 0, `not caught: ${missed.join('; ')}`);
    return `${muts.length}/${muts.length} broken variants caught`;
  });

  console.log(results.join('\n'));
  console.log(`\nFOOTER-1: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
