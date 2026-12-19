/**
 * UX-2a — public shell (header / footer) + landing page "/".
 *
 * Static (offline):
 *   L-1 content/landing.ts holds no hardcoded number (comments excluded); the only allowed figure is the founding
 *       year 2024. Counts come from lib/landing/landing-data.ts at request time.
 *   L-2 no dead links: every href in the landing copy, landing sections, header and footer resolves to an app route
 *       (dynamic segments allowed), and no link points to a route UX-2b has not built (/about, /contact, /privacy,
 *       /terms, /cnts)
 *   L-3 CTA targets: Start free → /auth/signup, Sign in → /auth/login, Go to dashboard → /dashboard, Explore SSC CGL →
 *       /exams/ssc-cgl; the header labels come from the copy file; "/" is never redirected
 *   L-4 honest data access: the landing reader uses the visitor's session client only (no service role, no writes),
 *       reads only published rows (mock_tests published + non-dynamic, PUBLISHED guides, PUBLISHED current affairs,
 *       the PUBLISHED-only syllabus read model) and is bounded by a timeout
 *   L-5 DB-read failure → honest fallback (simulated): malformed rows / an error / a thrown read / a hung read all
 *       give { ok: false }; the rendered Exams + What-you-get sections then contain no digit at all
 *   L-6 Organization JSON-LD: documented facts only (name, url, email, logo, Kanpur address), no sameAs / rating /
 *       counts; the JsonLd component escapes "<"
 *   L-7 design: the new / changed UX-2a files use tokens only (no raw colour, palette class, dark: variant, text
 *       under 12 px); content width 1200 px in header and footer
 *   L-8 honest copy: no testimonials, ratings, toppers, rankings, "best", guarantees, student counts; no internal
 *       words; Pro / payments described as coming soon, no prices
 * Live (local production build only, anonymous + qa-student; refuses non-localhost):
 *   L-9  GET / → 200; brand line; exactly one h1; landmarks; canonical + og:title / og:description; JSON-LD parses;
 *        no "undefined" / "NaN" / "null" in the visible text
 *   L-10 (HOME-1, owner-approved re-point) numbers on the page equal the live anonymous counts (PostgREST, same
 *        filters): every public category tile shows its exact active-exam count (a link) or "Coming soon" (not a link);
 *        the feature totals (mock tests / guides) match; current affairs / syllabus are listed exactly when published;
 *        every other number is accounted for. Each category page /exams/<category> lists exactly its active exams as
 *        links (no extra, none missing) and shows no unexplained number.
 *        NIGHTLY-RED-1218 (owner option A): the star card is the FIRST live exam (order=title) with one start link; FAQ 1
 *        names exactly the live exams; "/" links to each live category page; 5 negative controls on the real page
 *   L-10o (offline) the scripts/lib/landing-live-exams.cjs rules for 0 / 1 / 2 / 3 live exams agree with the page's own
 *        copy code, and their negative controls are rejected
 *   L-11 every internal link on "/" answers < 400 for an anonymous visitor (redirects not followed)
 *   L-12 sitemap.xml lists "/"
 *   L-13 axe-core (bundled with eslint-plugin-jsx-a11y; no new dependency) on "/" at 360 and 1440: 0 serious /
 *        critical violations; CLS ≤ 0.1. On a CLS failure the message names the 5 largest shifts (source selector, y /
 *        height before → after, time) and the browser's major version (CI-DIAG-L13)
 *   L-13d (offline) that failure message passes the CI log scan — no dotted quad (run-quiet would withhold the output);
 *        negative controls: the full reduced UA version ("141.0.0.0") and a raw dotted quad are flagged
 *   L-14 signed-in visitor (qa-student, local): "/" is not redirected, shows "Go to dashboard" (header + hero), no
 *        Sign in / Get started
 * UX-2a.1 (decisions #47 / #48 / #49):
 *   L-15 no root app/loading.tsx; every segment loading.tsx renders the design-system PageLoading; live: the "/" hero
 *        is in the first HTML flush (before any streamed segment)
 *   L-16 site default description is exactly the #47 text (siteConfig → metadata default, manifest, Organization
 *        JSON-LD fallback); no exam-count claim ("50+", "thousands of") in any page metadata description
 *   L-17 live: every URL in sitemap.xml answers 200 on the local build (no /learn, /blog or flagged-off routes)
 *
 * Run: node scripts/test_ux2a_landing.cjs [--offline] [http://localhost:3100]
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const OFFLINE = process.argv.includes('--offline');
const BASE = (process.argv.slice(2).find((a) => /^https?:/.test(a)) || 'http://localhost:3100').replace(/\/$/, '');
const { scanLine } = require('./ci/log-scan.cjs');

/**
 * CI-DIAG-L13 (2026-11-13): the L-13 failure message — CLS, the browser's MAJOR version, the 5 largest shifts with their
 * sources. It must pass the CI log scan, or run-quiet withholds the whole gate output and keeps no artifact: dispatch
 * #209 lost its L-13 detail because the reduced user-agent version "141.0.0.0" reads as an IPv4 address. So: major
 * version only, and any dotted quad left anywhere (a selector, a value) is defused "a.b.c·d" before it is printed.
 */
function clsFailureMessage(w, cls, userAgent, shifts) {
  const m = /(Headless)?Chrome\/(\d+)/.exec(String(userAgent || ''));
  const browser = m ? `${m[1] ? 'HeadlessChrome' : 'Chrome'} ${m[2]}` : 'browser ?';
  const top = [...shifts].sort((a, b) => b.v - a.v).slice(0, 5).map((s) => `${s.v.toFixed(4)} @${s.t}ms: ${s.src.join(' | ') || '(no sources)'}`);
  const msg = `${w}: CLS ${cls} · ${browser} · ${shifts.length} shift(s); largest: ${top.join(' ;; ')}`;
  return scanLine(msg, []).includes('ipv4') ? msg.replace(/\b(\d{1,3}\.\d{1,3}\.\d{1,3})\.(\d{1,3})\b/g, '$1·$2') : msg;
}
let passed = 0;
let failed = 0;
// UX2A-TIMECAP-1: every result line carries its own time and the gate's elapsed time, so a capped run's kept log shows
// which check was running when the cap hit (the one after the last line) and where the time goes
const T0 = Date.now();
const took = (t) => `[${((Date.now() - t) / 1000).toFixed(1)} s · at ${((Date.now() - T0) / 1000).toFixed(0)} s]`;
async function test(name, fn) {
  const t = Date.now();
  try { const info = await fn(); passed++; console.log(`  PASS  ${name}${info ? ' — ' + info : ''} ${took(t)}`); } catch (e) { failed++; console.log(`  FAIL  ${name} ${took(t)}\n        ${String(e && e.message ? e.message : e).slice(0, 1500)}`); }
}
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`])\/\/[^\n]*/g, '$1');

const CONTENT = 'content/landing.ts';
const SECTIONS = 'components/landing/landing-sections.tsx';
const DATA = 'lib/landing/landing-data.ts';
const JSONLD = 'lib/landing/organization-jsonld.ts';
const PAGE = 'app/(public)/page.tsx';
const HEADER = 'components/nav/visitor-header.tsx'; // NAV-1: THE visitor header (Stage A) replaced components/shell/header-bar.tsx
// FOOTER-1: THE public footer (its link table: lib/site/footer-links.ts FOOTER_ROUTES)
const FOOTER = 'components/footer/public-footer.tsx';
const CTA = 'components/landing/landing-cta.tsx';
const NEW_FILES = [CONTENT, SECTIONS, CTA, DATA, JSONLD, PAGE, HEADER, FOOTER, 'components/seo/json-ld.tsx'];

// ---------------------------------------------------------------- TS loader (stubs for next/* and the supabase server)
function loadTs(rel, stubs = {}) {
  const file = path.join(ROOT, rel);
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const m = new Module(file);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  const req = (id) => {
    if (stubs[id]) return stubs[id];
    if (id.startsWith('./') || id.startsWith('../')) {
      const t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
      const cand = [`${t}.ts`, `${t}.tsx`].find((c) => fs.existsSync(path.join(ROOT, c)));
      if (cand) return loadTs(cand, stubs);
    }
    if (id.startsWith('@/')) {
      const t = id.slice(2);
      if (t.endsWith('.json') && fs.existsSync(path.join(ROOT, t))) return JSON.parse(fs.readFileSync(path.join(ROOT, t), 'utf8')); // HOME-1 marketing-shots manifest
      const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
      if (!cand) throw new Error(`unresolved ${id}`);
      return loadTs(cand, stubs);
    }
    return m.require(id);
  };
  new Function('module', 'exports', 'require', 'process', js)(m, m.exports, req, process);
  return m.exports;
}
const React = require('react');
const STUBS = {
  'next/link': { __esModule: true, default: ({ href, children, ...p }) => React.createElement('a', { href: String(href), ...p }, children) },
  // the session-dependent CTA spots render their signed-out fallback in the static render
  '@/lib/supabase/server': { createServerSupabaseClient: async () => { throw new Error('no session in the offline render'); } },
  // UX-FIX-1: the CTA spots also read the sign-up availability (server-only module); the static render shows the fallback
  'server-only': {},
  '@/lib/auth/signup-availability': { getSignupAvailability: async () => 'closed' },
};

// ---------------------------------------------------------------- routes
function appRoutes() {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (e.name === 'page.tsx') out.push(('/' + rel.replace(/^app\/?/, '').replace(/\/?page\.tsx$/, '')).replace(/\/\([^/]+\)/g, '') || '/'); // route groups add no segment
    }
  };
  walk('app');
  return out.map((r) => (r === '/' ? '/' : r.replace(/\/$/, '')));
}
const ROUTES = appRoutes();
const routeExists = (href) => {
  const p = href.split(/[?#]/)[0].replace(/\/$/, '') || '/';
  return ROUTES.some((r) => {
    if (r === p) return true;
    const re = new RegExp('^' + r.replace(/\/\[\[?\.\.\.[^\]]+\]\]?/g, '(?:/.*)?').replace(/\[[^\]]+\]/g, '[^/]+') + '$');
    return re.test(p);
  });
};
// routes not built yet (UX-2b built /about, /contact, /privacy, /terms, /cnts — they are real routes now)
const UX2B_ROUTES = ['/legal'];

(async () => {
  console.log('UX-2a landing + public shell');

  await test('L-1 content/landing.ts has no hardcoded numbers (only the founding year 2024)', async () => {
    const code = stripComments(read(CONTENT)).replace(/\$\{n\}|\(n\)|n === 1|\(n: number\)/g, '');
    const digits = [...code.matchAll(/\d+/g)].map((m) => m[0]).filter((d) => d !== '2024');
    assert(digits.length === 0, `numbers in the copy: ${digits.join(', ')}`);
    assert(/since August 2024/.test(code), 'founding year sentence missing');
    // the number templates only format what the reader passes in
    const C = loadTs(CONTENT, STUBS);
    assert(C.LANDING_EXAMS.mocks(8) === '8 free mock tests' && C.LANDING_EXAMS.mocks(1) === '1 free mock test', 'mock template');
    return 'no digits except 2024';
  });

  await test('L-2 no dead links: every landing / header / footer / public-page href routes; nothing points to unbuilt pages', async () => {
    // NAV-1: the headers (visitor header, student shell) and their link rules (lib/nav) are scanned too
    const files = [CONTENT, SECTIONS, CTA, HEADER, 'components/nav/student-shell.tsx', 'lib/nav/student-nav.ts', 'lib/nav/visitor-nav.ts', FOOTER, 'components/footer/student-footer.tsx', 'content/public-pages.ts'];
    const hrefs = new Set();
    for (const f of files) {
      const s = read(f);
      for (const m of s.matchAll(/href(?:=|: )"(\/[^"]*)"/g)) hrefs.add(m[1]);
    }
    // FOOTER-1 (re-pointed, rule kept): every footer link comes from FOOTER_ROUTES — each value must route
    const fr = read('lib/site/footer-links.ts');
    const table = fr.slice(fr.indexOf('export const FOOTER_ROUTES = {'), fr.indexOf('} as const;', fr.indexOf('export const FOOTER_ROUTES = {')));
    const footerRoutes = [...table.matchAll(/:\s*"(\/[^"]*)"/g)].map((m) => m[1]);
    assert(footerRoutes.length >= 10, `only ${footerRoutes.length} footer routes found`);
    // Learn stays unlinked until the Learn index exists (the footer adds it only with LEARN_INDEX_READY)
    footerRoutes.filter((h) => h !== '/learn').forEach((h) => hrefs.add(h));
    assert(hrefs.size >= 15, `only ${hrefs.size} hrefs found in the landing / header / footer sources (min 15)`); // GATE-HYGIENE-1
    hrefs.add('/exams/ssc-cgl');
    const dead = [...hrefs].filter((h) => !routeExists(h));
    const ux2b = [...hrefs].filter((h) => UX2B_ROUTES.some((r) => h === r || h.startsWith(`${r}/`)));
    assert(dead.length === 0, `no route for: ${dead.join(', ')}`);
    assert(ux2b.length === 0, `links to unbuilt UX-2b pages: ${ux2b.join(', ')}`);
    return `${hrefs.size} hrefs routed`;
  });

  // (retired L-3 — see the note above L-4; kept as a function only so the old landing copy file stays covered)
  const retiredL3 = async () => {
    const C = loadTs(CONTENT, STUBS);
    assert(C.LANDING_HERO.primaryCta.href === '/auth/signup' && C.LANDING_HERO.primaryCta.label === 'Start free', 'Start free');
    assert(C.LANDING_HERO.signedInCta.href === '/dashboard' && C.LANDING_FINAL_CTA.signedInCta.href === '/dashboard', 'Go to dashboard');
    // HOME-1 (ruling Q2): the closed-sign-up primary is "Explore exams" → the category tiles; never an exam-specific action
    assert(C.LANDING_HERO.secondaryCta.href === '/#categories' && C.LANDING_HERO.secondaryCta.label === 'Explore exams', 'Explore exams');
    // HOME-1 expert UX pass (owner): the slogan is the eyebrow; the H1 names only categories with live exams
    assert(C.LANDING_BRAND_LINE === 'Learn Smarter. Prepare Independently.' && C.LANDING_HERO.eyebrow === C.LANDING_BRAND_LINE, 'brand line (eyebrow)');
    assert(C.LANDING_HERO.title([]) === 'Free preparation for government exams' && C.LANDING_HERO.title(['SSC']) === 'Free preparation for SSC exams' && C.LANDING_HERO.title(['SSC', 'Railway', 'Banking']) === 'Free preparation for SSC, Railway & Banking exams', 'honest H1');
    const header = read(HEADER);
    assert(/href="\/auth\/login"[^>]*>\s*\{SHELL_COPY\.signIn\}/.test(header) && /href="\/auth\/signup"[^>]*>\s*\{SHELL_COPY\.startFree\}/.test(header), 'Sign in / Start free'); // UX-FIX-1: one label "Start free" (only while sign-up is open)
    assert(/href="\/dashboard"[^>]*>\s*\{SHELL_COPY\.goToDashboard\}/.test(header) && /const onLanding = pathname === "\/";/.test(header), 'Go to dashboard on "/"');
    const page = stripComments(read(PAGE));
    const cta = stripComments(read(CTA));
    assert(!/redirect\(|notFound\(|requireAuth|getUser\(\)/.test(page + cta), '"/" must not redirect or gate (display-only session check)');
    // HOME-1 expert UX pass (amendment, for owner sign-off): the page may await EXACTLY ONE thing before the hero — the
    // cached, 800 ms-bounded, never-rejecting live-category names for the honest H1. Everything else stays streamed;
    // L-15 (live) still proves the hero is in the first HTML flush.
    const sync = /export default function HomePage\(\)/.test(page);
    const awaits = [...page.slice(page.indexOf('export default')).matchAll(/await\s+([\w.]+)\(/g)].map((m) => m[1]);
    const loader = stripComments(read('lib/exams/category-data.ts'));
    const bounded = /export async function loadLiveCategoryNames\(\)[\s\S]{0,300}readLiveCategoryNames\(\)\.catch\(\(\) => null\), new Promise<null>\(\(ok\) => setTimeout\(\(\) => ok\(null\), 800\)\)/.test(loader) && /unstable_cache\(/.test(loader);
    // + HOME-1 pre-release: the Hindi availability (honest chip / FAQ) is read in the SAME bounded step (lib/landing/home-facts.ts)
    const facts = stripComments(read('lib/landing/home-facts.ts'));
    const hindi = stripComments(read('lib/landing/hindi-content.ts'));
    const factsOk = /await Promise\.all\(\[loadLiveCategoryNames\(\), loadHindiAvailability\(\)\]\)/.test(facts) && (facts.match(/await /g) || []).length === 1
      && /readHindiAvailability\(\)\.catch\(\(\) => null\), new Promise<null>\(\(ok\) => setTimeout\(\(\) => ok\(null\), 800\)\)/.test(hindi) && /unstable_cache\(/.test(hindi);
    // PERF-HOME-1b (owner GO 2026-11-02): "/" is cached HTML rendered in the background, so it may read ALL its data
    // before rendering (final HTML, no streamed swap) — exactly these bounded, never-rejecting reads, in one Promise.all
    const allRead = /await Promise\.all\(\[\s*loadHomeFacts\(\),\s*loadPublicCategories\(\),\s*loadLandingData\(createPublicServerSupabaseClient\(\)\),\s*loadGallery\(\),\s*getSignupAvailability\(\),\s*\]\)/.test(page) && awaits.join() === 'Promise.all';
    assert(sync || (/export default async function HomePage\(\)/.test(page) && (awaits.join() === 'loadHomeFacts' || allRead) && bounded && factsOk), `HomePage: synchronous, or awaiting only the cached + bounded home facts (awaits: ${awaits.join() || 'none'}, names bounded: ${bounded}, facts: ${factsOk})`);
    // PERF-HOME-1 (owner, option 1): "/" is cached HTML shared by everyone — the CTA reads NO session; both variants are
    // rendered and CSS shows one from <html data-auth> (no JS → signed-out). UX-FIX-1 kept: the signed-out variant is
    // "signup-closed" (never a link to a closed sign-up) unless the GLOBAL sign-up setting is open.
    assert(!/getSession\(|getUser\(|cookies\(|headers\(|createServerSupabaseClient|createClient\(/.test(cta), 'the CTA reads no session / request (cached page)');
    assert(/<span className="auth-in contents" data-cta-variant="signed-in">\s*<Cta spot=\{spot\} mode="signed-in" \/>/.test(cta) && /<span className="auth-out contents" data-cta-variant="signed-out">\s*<Cta spot=\{spot\} mode=\{signedOut\} \/>/.test(cta), 'both variants, toggled by the auth-in / auth-out classes');
    assert(/export function LandingCta\(\{ spot, signupOpen = false \}: \{ spot: Spot; signupOpen\?: boolean \}\) \{\s*const signedOut: Mode = signupOpen \? "signup-open" : "signup-closed";/.test(cta), 'signed-out variant follows the global sign-up setting passed by the page (default closed → no sign-up link)');
    return 'hero, final CTA, header';
  };
  void retiredL3;

  // L-3 (CTA targets / header labels / "/" public) — RETIRED for the landing page (LANDING-1, owner round 3,
  // 2026-11-21); successor: scripts/test_landing1.cjs LD-4 / LD-5 / LD-8 ("/" never redirects or gates; start action
  // resolved from the sign-up setting; header link sets).
  // L-4 (honest data access) — the landing part is RETIRED here and encoded in scripts/test_landing1.cjs LD-5 (owner
  // condition: the landing reader uses only the anon / public client or the public read functions of migration 145,
  // never the service role, and reads no cookie / header). The check of the old data module below stays.
  await test('L-4 honest data access (the old landing data module): session client, published rows only, no writes, no service role, timeout', async () => {
    const s = stripComments(read(DATA));
    assert(!/createAdminServerSupabaseClient|service_role|SERVICE_ROLE/.test(s), 'service role');
    assert(!/\.(insert|update|upsert|delete)\(/.test(s), 'writes');
    // PAY-1 B2b (145): the mock counts are the narrow public function through the same session client — the filters
    // (published, non-dynamic, active template, no QA fixtures) are hard-coded inside it; it returns counts only
    const f145 = read('supabase/migrations/20261116000145_pay1_b2b_public_reads.sql').match(/CREATE OR REPLACE FUNCTION public\.fn_public_mock_counts\(\)[\s\S]*?\$\$;/);
    assert(/supabase\.rpc\("fn_public_mock_counts"\)/.test(s) && f145 && /RETURNS TABLE \(exam_id uuid, published_mocks integer\)/.test(f145[0]) && /m\.status = 'published'[\s\S]*?m\.is_dynamic = false/.test(f145[0]) && /t\.is_active = true/.test(f145[0]), 'mock filter');
    assert(/from\("exam_knowledge_documents"\)[\s\S]*?\.eq\("status", "PUBLISHED"\)\s*\.not\("current_published_version_id", "is", null\)/.test(s), 'guide filter');
    assert(/from\("current_affairs_articles"\)[\s\S]*?\.eq\("status", "PUBLISHED"\)/.test(s), 'current-affairs filter');
    assert(/rpc\("fn_exam_syllabus_read_model"/.test(s) && /\.eq\("is_active", true\)/.test(s), 'read model + active exams');
    assert(/Promise\.race\(\[readRows\(supabase\), timeout\]\)/.test(s), 'timeout');
    assert(!/draft|DRAFT/.test(s.replace(/DRAFT data/g, '')), 'DRAFT data referenced');
    return 'published-only, read-only';
  });

  await test('L-5 DB-read failure → { ok: false } and a no-number fallback (simulated)', async () => {
    const D = loadTs(DATA, STUBS);
    const good = { exams: [{ id: 'e1', slug: 'ssc-cgl', title: 'SSC CGL', category: 'SSC' }], mocks: [{ mock_templates: { exam_id: 'e1' } }, { mock_templates: { exam_id: 'e1' } }], guides: [{ exam_id: 'e1' }], syllabusStates: { e1: { state: 'NO_SYLLABUS' } }, currentAffairsCount: 0 };
    const ok = D.buildLandingData(good);
    assert(ok.ok && ok.exams[0].publishedMocks === 2 && ok.exams[0].publishedGuides === 1 && !ok.exams[0].syllabusAvailable && ok.currentAffairsPublished === 0, JSON.stringify(ok));
    for (const bad of [{ ...good, exams: null }, { ...good, mocks: [{}] }, { ...good, currentAffairsCount: null }, { ...good, exams: [{ id: 'e1' }] }]) assert(D.buildLandingData(bad).ok === false, 'malformed rows accepted');
    const chain = (result) => { const b = new Proxy({}, { get: (_, p) => (p === 'then' ? (r, j) => Promise.resolve(result).then(r, j) : () => b) }); return b; };
    const clients = {
      error: { from: () => chain({ data: null, error: { code: 'XX' } }), rpc: async () => ({ data: null, error: null }) },
      throws: { from: () => { throw new Error('network'); }, rpc: async () => ({}) },
      hangs: { from: () => chain(new Promise(() => {})), rpc: () => new Promise(() => {}) },
    };
    for (const [name, client] of Object.entries(clients)) {
      const r = await D.loadLandingData(client, 300);
      assert(r.ok === false, `${name}: ${JSON.stringify(r)}`);
    }
    // render the data sections with the failed read: no digits anywhere, fallback text + browse link present
    const { renderToStaticMarkup } = require('react-dom/server');
    const S = loadTs(SECTIONS, STUBS);
    // HOME-1: the category tiles (a failed read = null) + "What you get" (ONLY live features; nothing "coming soon")
    const html = renderToStaticMarkup(React.createElement(React.Fragment, null, React.createElement(S.LandingCategories, { categories: null }), React.createElement(S.LandingFeatures, { data: { ok: false } })));
    const text = html.replace(/<[^>]+>/g, ' ');
    assert(!/\d/.test(text), `digits in the fallback: ${text.match(/.{0,30}\d.{0,30}/)}`);
    assert(/could not be loaded right now/.test(text) && /href="\/exams"/.test(html), 'fallback text / browse link');
    assert(!/Coming soon/.test(text) && !/Syllabus tracker|Daily current affairs/.test(text), 'unknown content features must be left out (not listed as coming soon) on home');
    // with live data the numbers come only from the data; a category without exams is an honest, non-link "Coming soon"
    const live = renderToStaticMarkup(React.createElement(React.Fragment, null, React.createElement(S.LandingFeatures, { data: ok }),
      React.createElement(S.LandingCategories, { categories: [{ id: 'c1', slug: 'ssc', name: 'SSC', shortDesc: null, iconKey: 'ssc', icon: null, activeExams: 1 }, { id: 'c2', slug: 'police', name: 'Police', shortDesc: null, iconKey: 'police', icon: null, activeExams: 0 }] })));
    const liveText = live.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    assert(/2 free mock tests/.test(liveText) && /1 guide published/.test(liveText) && /1 exam/.test(liveText) && /Police Coming soon/.test(liveText), liveText.slice(0, 300));
    assert(/href="\/exams\/ssc"/.test(live) && !/href="\/exams\/police"/.test(live), 'only a category with exams is a link');
    return 'error / throw / hang → fallback; 0 digits rendered';
  });

  await test('L-6 Organization JSON-LD: documented facts only; JsonLd escapes "<"', async () => {
    const J = loadTs(JSONLD, STUBS);
    const o = J.landingOrganizationJsonLd();
    assert(JSON.stringify(Object.keys(o).sort()) === JSON.stringify(['@context', '@type', 'address', 'email', 'logo', 'name', 'url']), Object.keys(o).join(','));
    assert(o.email === 'support@couragelibrary.in' && o.address.addressLocality === 'Kanpur' && o.name === 'Courage Library', 'values');
    assert(!/sameAs|aggregateRating|review|numberOf|alumni/i.test(JSON.stringify(o)), 'invented fields');
    assert(/replace\(\/<\/g, "\\\\u003c"\)/.test(read('components/seo/json-ld.tsx')), 'JsonLd must escape <');
    const { renderToStaticMarkup } = require('react-dom/server');
    const { JsonLd } = loadTs('components/seo/json-ld.tsx', STUBS);
    const out = renderToStaticMarkup(React.createElement(JsonLd, { data: { x: '</script><b>' } }));
    assert(!out.includes('</script><b>') && JSON.parse(out.replace(/^<script[^>]*>|<\/script>$/g, '')).x === '</script><b>', 'escape');
    return 'EducationalOrganization; escaped';
  });

  // L-7 (tokens only in the UX-2a files; 1200 px header / footer) — RETIRED for the landing page (LANDING-1, owner
  // round 3); successor: scripts/test_landing1.cjs LD-6 (cl-* tokens only, no colour literal, 1080 px content).
  const retiredL7 = async () => {
    const PALETTE = 'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';
    const bad = [];
    for (const f of NEW_FILES) {
      const s = stripComments(read(f));
      if (/#[0-9a-fA-F]{3,8}\b(?![^"]*")|rgba?\(|hsla?\(|oklch\(/.test(s.replace(/href="#main-content"/g, ''))) bad.push(`${f}: raw colour`);
      if (new RegExp(`\\b(?:bg|text|border|ring|from|via|to|fill|stroke)-(?:${PALETTE})-\\d`).test(s)) bad.push(`${f}: palette class`);
      if (/\bdark:/.test(s)) bad.push(`${f}: dark:`);
      if (/text-\[(?:[0-9]|1[01])(?:\.\d+)?px\]|text-\[0?\.\d+rem\]|text-xs\b/.test(s)) bad.push(`${f}: text under 12 px`);
    }
    assert(bad.length === 0, bad.join('; '));
    assert(/max-w-\[1200px\]/.test(read(HEADER)) && (read(FOOTER).match(/max-w-\[1200px\]/g) || []).length === 2 && !/max-w-7xl/.test(read(HEADER) + read(FOOTER)), '1200 px');
    return `${NEW_FILES.length} files`;
  };
  void retiredL7;

  await test('L-8 honest copy: no testimonials / ratings / toppers / counts of students; Pro coming soon, no prices', async () => {
    const C = loadTs(CONTENT, STUBS);
    const all = JSON.stringify(C, (k, v) => (typeof v === 'function' ? v(1) : v));
    const banned = /testimonial|rating|rated|topper|rank(?:ed|ing)|\bbest\b|guarantee|lakh|thousands|million|\bno\.?\s*1\b|#1|students? trust|selected|Supabase|Production|canonical|deterministic|telemetry|debug/i;
    const hit = all.match(banned);
    assert(!hit, `banned word: ${hit && hit[0]}`);
    assert(!/₹|\bRs\.?\s?\d|\bINR\b|\/month|per month|\bprices?\b/.test(all), 'a price');
    assert(C.LANDING_PLANS.text === 'Free during early access. Pro coming soon.', 'plans line');
    return 'clean';
  });


  await test('L-15 no root app/loading.tsx; segment loading UIs use the design-system PageLoading (#48)', async () => {
    assert(!fs.existsSync(path.join(ROOT, 'app/loading.tsx')), 'root app/loading.tsx must not exist (#48)');
    const found = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) walk(rel);
        else if (e.name === 'loading.tsx') found.push(rel);
      }
    };
    walk('app');
    if (!found.length) console.log('  WARN  VACUOUS (0 items): L-15 no segment loading.tsx found to check'); // GATE-HYGIENE-1
    const bad = found.filter((f) => !/import \{ PageLoading \} from "@\/components\/shell\/page-loading";/.test(read(f)) || /legacy/.test(read(f)));
    assert(bad.length === 0, `not built from PageLoading: ${bad.join(', ')}`);
    const pl = read('components/shell/page-loading.tsx');
    assert(/from "@\/components\/ui\/skeleton"/.test(pl) && !/legacy|dark:|#[0-9a-f]{3,6}\b/i.test(stripComments(pl)), 'PageLoading must use components/ui only');
    // PERF-HOME-1: the same routes in either route group
    const PUBLIC = ['app/loading.tsx', 'app/exams/loading.tsx', 'app/(public)/loading.tsx', 'app/(site)/loading.tsx', 'app/(public)/exams/loading.tsx', 'app/(site)/exams/loading.tsx', 'app/(site)/mock-tests/loading.tsx', 'app/(site)/current-affairs/loading.tsx', 'app/(site)/pricing/loading.tsx'];
    assert(!found.some((f) => PUBLIC.includes(f)), 'public routes must render static content immediately (no segment loading UI)');
    return `${found.length} segment loading UIs: ${found.map((f) => f.replace(/^app\//, '/').replace(/\/loading\.tsx$/, '')).join(', ')}`;
  });

  // OG-IMAGE-1 (owner, 2026-12-10): re-pointed, rule kept — the ONE site default description is now the default share
  // description (no "Free", no "mock tests"; scripts/test_og_image1.cjs); still one literal used by metadata / JSON-LD / manifest
  await test('L-16 site default description is the OG-IMAGE-1 text (was #47); no exam-count claims in page metadata', async () => {
    const WANT = 'Government exam preparation: lessons, practice and a Mistake Vault that turns every wrong answer into revision.';
    const site = loadTs('config/site.ts', STUBS).siteConfig;
    assert(site.description === WANT, `siteConfig.description: ${site.description}`);
    assert(/description = siteConfig\.description/.test(read('lib/seo/metadata.ts')), 'metadata default must use siteConfig.description');
    assert(/description: siteConfig\.description/.test(read('lib/seo/jsonld.ts')) && /description: siteConfig\.description/.test(read('app/manifest.ts')), 'Organization JSON-LD fallback / manifest must use siteConfig.description');
    const claims = [];
    let descriptions = 0;
    const walk = (dir) => {
      for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) { if (!rel.startsWith('app/(site)/admin') && !rel.startsWith('app/api')) walk(rel); continue; }
        if (!/\.(ts|tsx)$/.test(e.name)) continue;
        const src = read(rel);
        for (const m of src.matchAll(/description:\s*(?:\n\s*)?["'`]([^"'`]+)["'`]/g)) if (++descriptions && /\b\d+\+|thousands of|lakhs? of|millions? of/i.test(m[1])) claims.push(`${rel}: ${m[1].slice(0, 80)}`);
      }
    };
    walk('app');
    walk('config');
    assert(descriptions >= 5, `only ${descriptions} metadata descriptions scanned (min 5)`); // GATE-HYGIENE-1
    assert(claims.length === 0, claims.join(' | '));
    return `exact; 0 count claims in ${descriptions} metadata descriptions`;
  });

  await test('L-13d the L-13 failure message passes the CI log scan (else run-quiet withholds the whole output); negative controls', async () => {
    const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/141.0.0.0 Safari/537.36';
    const shifts = [
      { v: 0.1310, t: 1404, src: ['null (pseudo-element or removed node) y 140→548 h 520→260', 'div.flex.flex-col.items-start y 129→167 h 275→376'] },
      { v: 0.0008, t: 1845, src: ['span[data-category-icon].inline-flex.shrink-0 y 817→786 h 48→48'] },
      { v: 0.0004, t: 1900, src: ['div.gap-1.5.px-2 y 10.20.30.40 h 1→1'] }, // a dotted quad planted in a source
    ];
    const msg = clsFailureMessage(360, 0.1318986547282236, UA, shifts);
    assert(scanLine(msg, []).length === 0, `flagged: ${JSON.stringify(scanLine(msg, []))} — ${msg}`);
    assert(/· HeadlessChrome 141 ·/.test(msg) && !/141\.0\.0\.0/.test(msg), `major version only: ${msg.slice(0, 80)}`);
    assert(msg.includes('null (pseudo-element or removed node) y 140→548 h 520→260') && msg.includes('0.1310 @1404ms') && /3 shift\(s\)/.test(msg), 'the sources stay readable');
    // NEGATIVE CONTROLS: the #209 format (full reduced version) and a raw dotted quad ARE flagged by the scan
    assert(scanLine('360: CLS 0.13 · HeadlessChrome 141.0.0.0 · 2 shift(s)', []).includes('ipv4'), 'control: the full reduced UA version must be flagged');
    assert(scanLine('div.gap-1.5.px-2 y 10.20.30.40', []).includes('ipv4'), 'control: a raw dotted quad must be flagged');
    return `${msg.length} chars, 0 scan findings`;
  });

  // NIGHTLY-RED-1218 (owner 2026-12-19): the live-exam rules used by L-10 (and LANDING1-PAGES L-11 / L-12), proved here
  // without a server: they agree with the page's own copy code (lib/landing/landing-copy.ts + content/landing-page) for
  // 0–3 live exams, and every negative control is rejected
  await test('L-10o (offline) live-exam rules: FAQ 1 / star card / category page for 0–3 live exams = the page\'s copy; negative controls rejected', async () => {
    const LLE = require('./lib/landing-live-exams.cjs');
    const copy = loadTs('lib/landing/landing-copy.ts', STUBS);
    const base = { en: loadTs('content/landing-page/en.ts', STUBS), hi: loadTs('content/landing-page/hi.ts', STUBS) };
    const pick = (m) => Object.values(m).find((v) => v && v.liveExams && v.faq);
    const EX = [{ slug: 'ssc-cgl', title: 'SSC CGL' }, { slug: 'ssc-gd-constable', title: 'SSC GD Constable' }, { slug: 'ssc-chsl', title: 'SSC CHSL' }];
    let agreed = 0;
    for (const lang of ['en', 'hi']) {
      const t = pick(base[lang]);
      assert(t, `content/landing-page/${lang}.ts: no copy object with liveExams + faq`);
      for (let n = 0; n <= 3; n++) {
        const titles = EX.slice(0, n).map((e) => e.title);
        const page = copy.liveExamsAnswer(t, titles);
        assert(LLE.faq1NamesExactly(page, lang, titles), `${lang} ${n} live: the page says ${JSON.stringify(page)}, the gate wants ${JSON.stringify(LLE.faq1Expected(lang, titles))}`);
        agreed++;
      }
    }
    // negative controls on the two-exam page of 19 Dec (FAQ 1 EN + HI, the star card, the /exams/ssc list)
    const live = EX.slice(0, 2);
    const faq1 = { en: copy.liveExamsAnswer(pick(base.en), live.map((e) => e.title)), hi: copy.liveExamsAnswer(pick(base.hi), live.map((e) => e.title)) };
    const card = { star: true, live: 'true', text: 'SSC SSC CGL Live 17 lessons Syllabus Exam pattern Previous cut-offs Start SSC CGL free', starts: ['/exams/ssc-cgl'] };
    const active = live.map((e) => ({ href: `/exams/${e.slug}`, text: e.title }));
    assert(LLE.faq1NamesExactly(faq1.en, 'en', live.map((e) => e.title)) && LLE.faq1NamesExactly(faq1.hi, 'hi', live.map((e) => e.title)) && LLE.starCardOk(card, live) && LLE.categoryListsExactly(active, live), 'the good two-exam page must pass');
    const missed = LLE.negativeControls({ faq1, live, card, categoryActive: active });
    assert(missed.length === 0, `negative controls NOT caught: ${missed.join('; ')}`);
    // the 18 Dec failure mode: the OLD hard-coded sentence on a two-exam page, and a star card with two start links, are rejected
    assert(!LLE.faq1NamesExactly('SSC CGL is live now. More exams are coming next.', 'en', live.map((e) => e.title)), 'control: the old one-exam sentence must fail on a two-exam list');
    assert(!LLE.starCardOk({ ...card, starts: ['/exams/ssc-cgl', '/exams/ssc-gd-constable'] }, live) && !LLE.starCardOk({ ...card, text: card.text.replace(/SSC CGL/g, 'SSC GD') }, live) && !LLE.starCardOk({ ...card, live: 'false' }, live), 'control: two start links / the first exam not named / not live must fail');
    return `${agreed} copy cases agree (EN + HI × 0–3 exams); 11/11 negative controls rejected`;
  });

  if (OFFLINE) { console.log('  SKIP  live L-9 … L-17 (--offline)'); return finish(); }
  if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(BASE).hostname)) { console.log('  FAIL  live checks run against a local build only'); failed++; return finish(); }

  // ---------------------------------------------------------------- live (local build)
  const { readEnv } = require('./db/_db-env.cjs');
  const env = readEnv();
  const { chromium } = require('playwright');
  const get = async (p) => { for (let i = 1; i <= 3; i++) { try { return await fetch(BASE + p, { redirect: 'manual' }); } catch (e) { if (i === 3) throw new Error(`GET ${p}: ${e.cause ? e.cause.code : 'network error'}`); } } };
  const home = await get('/');
  const html = await home.text();
  const visible = html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ');

  // LIVE-GREEN-1 3b (owner, re-pointed to LANDING-1's "/", rules kept): L-15b / L-9 / L-10 / L-14 pinned the pre-LANDING-1
  // home page (hero id, OG text, category tiles, hero CTA) and failed in every live run since 44968433798.
  await test('L-15b live: the "/" hero is in the first HTML flush (no streamed root loading boundary)', async () => {
    const hero = html.indexOf('data-landing-section="hero"');
    const seg = html.indexOf('<div hidden id="S:');
    assert(hero > 0, 'hero missing');
    assert(seg === -1 || hero < seg, `hero at ${hero} comes after the first streamed segment at ${seg}`);
    return seg === -1 ? 'no streamed segments before the hero' : `hero ${hero} < first segment ${seg}`;
  });

  await test('L-17 every sitemap URL answers 200 on the local build (#49)', async () => {
    const xml = await (await get('/sitemap.xml')).text();
    const paths = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname + new URL(m[1]).search);
    assert(paths.length > 0, 'empty sitemap');
    assert(!paths.some((p) => p === '/learn' || p === '/blog'), 'removed routes still listed');
    // GATE-SCOPE-SWEEP (2026-10-29): the sitemap is prerendered at BUILD time; a lesson / course the owner unpublishes or
    // pauses after the build may 404 legitimately — such a 404 is tolerated ONLY for a path whose content changed after the
    // build (read-only lookup); every other non-200 still fails
    const buildAt = fs.statSync(path.join(ROOT, '.next', 'BUILD_ID')).mtime;
    const { Client } = require('pg');
    const { dbTarget } = require('./db/_db-env.cjs');
    const { safeBegin } = require('./db/live-safety.cjs');
    const changed = new Set();
    const db = new Client(dbTarget().pg); db.on('error', () => {}); await db.connect();
    try {
      await safeBegin(db, { readOnly: true });
      const nodes = (await db.query(`select replace(n.hierarchy_path, '.', '/') p from public.learning_documents d join public.canonical_taxonomy_nodes n on n.id = d.node_id
          where d.document_type = 'NODE_LESSON' and (d.updated_at > $1 or n.updated_at > $1)`, [buildAt])).rows.map((r) => r.p);
      for (const x of nodes) { changed.add(`/learn/${x}`); changed.add(`/hi/learn/${x}`); }
      const courses = (await db.query(`select e.slug from public.exam_course_launches l join public.exams e on e.id = l.exam_id where l.changed_at > $1`, [buildAt])).rows.map((r) => r.slug);
      for (const sl of courses) changed.add(`/exams/${sl}/course`);
      await db.query('ROLLBACK');
    } finally { await db.end().catch(() => {}); }
    const isChanged = (p) => {
      if (changed.has(p)) return true;
      const m = p.match(/^\/exams\/[a-z0-9-]+\/(.+)$/); // an exam-topic page of a changed lesson node
      return !!m && changed.has(`/learn/${m[1]}`);
    };
    const bad = [];
    let skipped = 0;
    // UX2A-TIMECAP-1: 4 URLs at a time (same checks per URL). Sequential, the 73 URLs — 41 of them exam-topic pages —
    // took most of the 240 s cap (local 2026-11-18: warm 377 s sequential vs 97 s 4 at a time)
    const L17_CONCURRENCY = 4;
    let next = 0;
    const one = async (p) => {
      let r = null;
      for (let i = 1; i <= 3 && (!r || r.status >= 500); i++) r = await get(p);
      await r.arrayBuffer().catch(() => null); // drain: free the socket for the next URL
      if (r.status === 404 && isChanged(p)) { skipped++; return; }
      if (r.status !== 200) bad.push(`${p} ${r.status}`);
    };
    await Promise.all(Array.from({ length: L17_CONCURRENCY }, async () => { while (next < paths.length) await one(paths[next++]); }));
    assert(bad.length === 0, bad.join(', '));
    return `${paths.length} URLs, all 200${skipped ? ` (${skipped} changed after the build: 404 tolerated)` : ''}`;
  });

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  // the rendered text (React streams some segments out of order in the HTML; the DOM has them in place)
  const domText = await (async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle', timeout: 30000 });
    const t = await page.evaluate(() => document.body.innerText);
    await ctx.close();
    return t.replace(/\s+/g, ' ');
  })();

  await test('L-9 GET / 200: brand line, one h1, landmarks, canonical + OG text, JSON-LD parses, no undefined/NaN/null', async () => {
    assert(home.status === 200, String(home.status));
    assert(visible.includes('Learn Smarter. Prepare Independently.'), 'brand line');
    assert((html.match(/<h1[\s>]/g) || []).length === 1, 'exactly one h1');
    assert(/<header[\s>]/.test(html) && /<main id="main-content"/.test(html) && /<footer[\s>]/.test(html), 'landmarks');
    // LIVE-GREEN-1 3b → OG-IMAGE-1 (re-pointed, rule kept): the OG title is exact — now the default share title
    // (content/share.ts DEFAULT_SHARE.title) that goes with the default share image
    const ogWant = (read('content/share.ts').match(/^\s*title: "([^"]+)"/m) || [])[1];
    assert(ogWant, 'content/share.ts: DEFAULT_SHARE.title not found');
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    assert(/<link rel="canonical" href="[^"]+"/.test(html) && html.includes(`<meta property="og:title" content="${esc(ogWant)}"`) && /<meta property="og:description"/.test(html), `canonical / OG (want og:title "${ogWant}")`);
    const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
    assert(ld.length >= 1 && ld.some((o) => o['@type'] === 'EducationalOrganization' && o.email === 'support@couragelibrary.in'), 'JSON-LD');
    const bad = ['undefined', 'NaN', 'null'].filter((t) => new RegExp(`\\b${t}\\b`).test(visible) || new RegExp(`\\b${t}\\b`).test(domText));
    assert(bad.length === 0, `visible text contains ${bad.join(', ')}`);
    assert(!/Phase 1B|Supabase|Production/.test(visible), 'diagnostic text');
    return `${ld.length} JSON-LD block(s)`;
  });

  await test('L-10 numbers on "/" and on each category page equal the live anonymous counts (categories, exams, mocks, guides)', async () => {
    const URL_ = env('NEXT_PUBLIC_SUPABASE_URL');
    const ANON = env('NEXT_PUBLIC_SUPABASE_ANON_KEY');
    const h = { apikey: ANON, Authorization: `Bearer ${ANON}`, Prefer: 'count=exact', 'Content-Type': 'application/json' };
    const rest = async (p, init) => { for (let i = 1; i <= 3; i++) { try { return await fetch(`${URL_}/rest/v1/${p}`, { headers: h, ...init }); } catch (e) { if (i === 3) throw new Error(`rest: ${e.cause ? e.cause.code : 'network error'}`); } } };
    const total = (r) => Number((r.headers.get('content-range') || '*/0').split('/')[1]);
    // NIGHTLY-RED-1218: order=title = the page's own read (lib/landing/landing-page-data.ts .order("title")), so "first
    // live exam" means the same exam here and on the page
    const exams = await (await rest('exams?select=id,slug,title,category_id&is_active=eq.true&order=title')).json();
    assert(Array.isArray(exams) && exams.length >= 1, `active exams read: ${Array.isArray(exams) ? exams.length : 'error'} (min 1)`); // GATE-HYGIENE-1
    // anonymous RLS already hides inactive / internal categories; the filters repeat the page's own rule
    const cats = await (await rest('exam_categories?select=id,slug,name&is_active=eq.true&is_internal=eq.false')).json();
    assert(Array.isArray(cats) && cats.length >= 1, `public categories read: ${Array.isArray(cats) ? cats.length : 'error'} (min 1)`); // GATE-HYGIENE-1
    assert(!/could not be loaded right now/.test(domText), 'the page shows the fallback (live read failed on the server)');
    const LLE = require('./lib/landing-live-exams.cjs');
    const controlsMissed = [];
    let starCard = null;
    let starLive = null;
    const perCat = new Map(cats.map((c) => [c.slug, exams.filter((e) => e.category_id === c.id)]));
    assert([...perCat.values()].some((l) => l.length > 0), 'no category has an active exam (min 1 live tile)'); // GATE-HYGIENE-1

    // the tiles as rendered (per tile: link or not, its own text)
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    // LIVE-GREEN-1 3b (re-pointed to LANDING-1's category cards, owner L3 "data-driven"; rule kept): every public category
    // has a card; a card is LIVE exactly when its category has ≥ 1 active exam — a link to /exams/<slug> that names
    // exactly its live exams (lib/landing/landing-copy.ts examShortName / liveCategorySubtitle, the page's own rule);
    // every other card (incl. the fixed cards of categories that are not public yet) is a "Coming soon" card that is not
    // a link and shows no number
    const ts = require('typescript');
    const lc = { exports: {} };
    new Function('require', 'module', 'exports', ts.transpileModule(read('lib/landing/landing-copy.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText)(require, lc, lc.exports);
    // LANDING-2 (owner-approved v2 page; re-pointed, rules kept): the live category is the STAR card (an <article>, not a
    // link); a category without a live exam is a "Coming soon" row (not a link, no number) or is named in the "+ … →"
    // line, which links to /exams only — never to its own page.
    // NIGHTLY-RED-1218 (owner 2026-12-19, option A; re-pointed, rule kept: every live exam is named and reachable on "/"):
    // the page shows ONE star exam — the first live exam (order=title) with one start link to its exam page. The other
    // live exams of the category are named in FAQ 1 (exactly the live list) and listed as links on /exams/<category>,
    // which "/" links to (scripts/lib/landing-live-exams.cjs; negative controls against the real page below)
    const cardsOf = async () => page.evaluate(() => [...document.querySelectorAll('main [data-category]')].filter((t) => t.dataset.category !== 'all').map((t) => ({
      slug: t.dataset.category, live: t.dataset.live, star: t.tagName === 'ARTICLE', link: t.tagName === 'A' || !!t.closest('a'),
      starts: [...t.querySelectorAll('a[data-landing-start-exam]')].map((a) => a.getAttribute('href')),
      text: t.innerText.replace(/\s+/g, ' ').trim(),
    })));
    try {
      await page.goto(`${BASE}/`, { waitUntil: 'networkidle', timeout: 30000 });
      const cards = await cardsOf();
      const moreLine = await page.evaluate(() => { const a = document.querySelector('[data-landing-coming] > a.lp-see'); return a ? { href: a.getAttribute('href'), text: a.innerText.replace(/\s+/g, ' ').trim() } : null; });
      const missingCard = cats.filter((c) => !cards.some((t) => t.slug === c.slug) && !(moreLine && moreLine.href === '/exams' && moreLine.text.includes(c.name))).map((c) => c.slug);
      assert(missingCard.length === 0, `public categories not represented on "/": ${missingCard.join(', ')} (cards: ${cards.map((t) => t.slug)}; more line: ${JSON.stringify(moreLine)})`);
      for (const t of cards) {
        const c = cats.find((x) => x.slug === t.slug);
        const live = c ? perCat.get(c.slug) : [];
        if (live.length > 0) {
          assert(exams[0].category_id === c.id, `${t.slug}: the first live exam ${JSON.stringify(exams[0].title)} is not in this category (the page shows one star card)`);
          assert(LLE.starCardOk(t, live), `${t.slug}: expected the star card naming the first live exam ${JSON.stringify(live[0].title)} with one start link /exams/${live[0].slug} (got ${JSON.stringify(t)})`);
          assert(html.includes(`href="/exams/${c.slug}"`), `${t.slug}: "/" does not link to /exams/${c.slug} (the page that lists all ${live.length} live exam(s))`);
          starCard = t;
          starLive = live;
        } else {
          assert(!t.link && !t.star && t.live === 'false' && /Coming soon/.test(t.text) && !/\d/.test(t.text), `${t.slug}: expected a "Coming soon" row that is not a link and shows no number (got ${JSON.stringify(t)})`);
        }
      }
      // NIGHTLY-RED-1218: FAQ 1 names exactly the live exams (all categories, the page's order) — so the live exams the
      // star card does not show are still named on "/"; negative controls: one too few / one extra non-live → rejected
      const faq1 = await page.evaluate(() => ((document.querySelector('.lp-faq details p') || {}).textContent || '').replace(/\s+/g, ' ').trim());
      assert(LLE.faq1NamesExactly(faq1, 'en', exams.map((e) => e.title)), `FAQ 1 ${JSON.stringify(faq1.slice(0, 160))} ≠ the live exams: want it to start with ${JSON.stringify(LLE.faq1Expected('en', exams.map((e) => e.title)))}`);
      controlsMissed.push(...LLE.negativeControls({ faq1: { en: faq1 }, live: exams }));

      // PAY-1 B2b (146): anon reads no mock_tests directly — the live count is the narrow public read the page uses (145)
      const mc = await (await rest('rpc/fn_public_mock_counts', { method: 'POST', body: '{}' })).json();
      assert(Array.isArray(mc), `fn_public_mock_counts read: ${JSON.stringify(mc).slice(0, 80)}`);
      const mockCount = new Map(mc.map((r) => [r.exam_id, r.published_mocks]));
      let mocksAll = 0;
      let guidesAll = 0;
      let anySyllabus = false;
      for (const e of exams) {
        mocksAll += mockCount.get(e.id) ?? 0;
        guidesAll += total(await rest(`exam_knowledge_documents?select=id&exam_id=eq.${e.id}&status=eq.PUBLISHED&current_published_version_id=not.is.null&limit=1`));
        const rm = await (await rest('rpc/fn_exam_syllabus_read_model', { method: 'POST', body: JSON.stringify({ p_exam_id: e.id }) })).json();
        anySyllabus = anySyllabus || (rm && rm.state === 'AVAILABLE');
      }
      // LIVE-GREEN-1 3b (re-pointed, rule kept): a count shown on "/" equals the live count; LANDING-1's "/" shows no mock /
      // guide totals any more — if one comes back, it must match
      const mockTotal = domText.match(/\b(\d+) free mock tests? live\b/);
      if (mockTotal) assert(Number(mockTotal[1]) === mocksAll, `"/" says ${mockTotal[1]} free mock tests, live ${mocksAll}`);
      const guideTotal = domText.match(/\b(\d+) guides? published\b/);
      if (guideTotal) assert(Number(guideTotal[1]) === guidesAll, `"/" says ${guideTotal[1]} guides, live ${guidesAll}`);
      // a feature is claimed exactly when its content is published (the LANDING-1 claims: "Daily current affairs" in the
      // Free plan, "Free mock tests …", "Syllabus, lessons …" in the band)
      const ca = total(await rest('current_affairs_articles?select=id&status=eq.PUBLISHED&limit=1'));
      // LANDING-2 (re-pointed, rule kept): the "Syllabus, lessons" band claim moved into the star card's guide tags — each
      // tag is shown EXACTLY when its guide is published for the star exam (the page's own anonymous read)
      const claims = [['Daily current affairs', ca > 0, `current affairs ${ca}`], ['Free mock tests', mocksAll > 0, `mocks ${mocksAll}`]];
      for (const [phrase, has, what] of claims) assert(domText.includes(phrase) === has, `"/" ${domText.includes(phrase) ? 'claims' : 'does not claim'} "${phrase}" but ${what}`);
      const star = await page.evaluate(() => { const a = document.querySelector('[data-landing-star]'); return a ? { slug: a.getAttribute('data-landing-star'), tags: [...a.querySelectorAll('[data-landing-exam-tags] a')].map((x) => x.getAttribute('href')), numbers: Object.fromEntries([...a.querySelectorAll('[data-number]')].map((x) => [x.getAttribute('data-number'), Number(x.querySelector('b').textContent.replace(/,/g, ''))])) } : null; });
      const starExam = star && exams.find((e) => e.slug === star.slug);
      assert(star && starExam, `the star card is not a live exam (${star && star.slug})`);
      const docs = await (await rest(`exam_knowledge_documents?select=module_key&exam_id=eq.${starExam.id}&status=eq.PUBLISHED&current_published_version_id=not.is.null`)).json();
      const pub = new Set((Array.isArray(docs) ? docs : []).map((d) => d.module_key));
      const slugOf = (k) => k.toLowerCase().replace(/_/g, '-');
      const wantTags = [['SYLLABUS', 'SYLLABUS_OVERVIEW'], ['EXAM_PATTERN'], ['CUTOFF', 'CUTOFF_TRENDS']].map((ks) => ks.find((k) => pub.has(k))).filter(Boolean).map((k) => `/exams/${starExam.slug}/${slugOf(k)}`);
      assert(JSON.stringify(star.tags) === JSON.stringify(wantTags), `the star card's guide tags ${JSON.stringify(star.tags)} ≠ the published guides ${JSON.stringify(wantTags)}`);
      // the star card's full-mock count equals its anonymous public read (fn_public_exam_mocks, full_length) and is shown
      // only when known and > 0; its lessons count (course outline minus test content) is accepted as shown here and
      // traced offline by LANDING-2 L2-2 (re-deriving the outline in this gate would copy the page's own logic)
      const pm = await (await rest('rpc/fn_public_exam_mocks', { method: 'POST', body: JSON.stringify({ p_exam_id: starExam.id }) })).json();
      const fullMocks = Array.isArray(pm) && pm.length < 60 ? pm.filter((m) => m.test_type === 'full_length').length : null;
      if ('full-mocks' in star.numbers) assert(fullMocks !== null && star.numbers['full-mocks'] === fullMocks, `star card full mocks ${star.numbers['full-mocks']} ≠ live ${fullMocks}`);
      else assert(!fullMocks, `full mocks ${fullMocks} are live but not shown`);
      // every number in the VISIBLE text is accounted for: aria-hidden illustrations (the example phone, the snippets, the
      // signature line) are left out — LANDING-2 L2-2 proves they are aria-hidden and labelled "Example"; the strip's
      // question count comes from the approved service-role module (not readable anonymously: traced offline by L2-2)
      const visibleNums = await page.evaluate(() => {
        const root = document.querySelector('main').cloneNode(true);
        root.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
        document.body.appendChild(root);
        root.style.position = 'absolute';
        const t = root.innerText;
        root.remove();
        return t;
      });
      const shown = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-landing-numbers] [data-number]')].map((x) => [x.getAttribute('data-number'), x.querySelector('b').textContent.replace(/,/g, '')])));
      const nums = [...visibleNums.replace(/(\d),(\d)/g, '$1$2').matchAll(/\b\d+\b/g)].map((x) => Number(x[0]));
      const allowed = new Set([mocksAll, guidesAll, exams.length, ...[...perCat.values()].map((l) => l.length), 0, 1, 2, 3, 4, 5, 6, 2024, new Date().getFullYear(),
        ...(fullMocks ? [fullMocks] : []), ...Object.values(star.numbers), ...(shown.questions ? [Number(shown.questions)] : [])]);
      const unknown = nums.filter((n) => !allowed.has(n));
      assert(unknown.length === 0, `unexplained numbers on "/": ${[...new Set(unknown)].join(', ')}`);
      assert(!('aspirants' in shown) && !/aspirants joined/i.test(visibleNums), 'a registered-aspirants count on "/" (D1: hidden)');

      // each live category page lists exactly its active exams as links (no extra, none missing); no unexplained number
      const pages = [];
      for (const c of cats.filter((x) => perCat.get(x.slug).length > 0)) {
        const live = perCat.get(c.slug);
        const r = await page.goto(`${BASE}/exams/${c.slug}`, { waitUntil: 'networkidle', timeout: 30000 });
        assert(r.status() === 200, `/exams/${c.slug} → ${r.status()}`);
        const got = await page.evaluate(() => ({
          active: [...document.querySelectorAll('[data-category-exam="active"] a')].map((a) => ({ href: a.getAttribute('href'), text: a.textContent.trim() })),
          soonLinks: document.querySelectorAll('[data-category-exam="soon"] a').length,
          failed: !!document.querySelector('[data-category-unavailable]'),
          text: document.querySelector('main').innerText.replace(/\s+/g, ' '),
        }));
        assert(!got.failed, `/exams/${c.slug}: the exam read failed on the server`);
        assert(LLE.categoryListsExactly(got.active, live), `/exams/${c.slug}: active exams ${JSON.stringify(got.active)} ≠ live ${live.map((e) => e.slug)}`);
        // NIGHTLY-RED-1218 negative controls on the star category: a different first exam / one too few / one extra → rejected
        if (live === starLive) controlsMissed.push(...LLE.negativeControls({ live, card: starCard, categoryActive: got.active }));
        assert(got.soonLinks === 0, `/exams/${c.slug}: a coming-soon exam is a link`);
        // exam titles may contain digits (a year, "Tier 2") — the listed titles are stripped first
        const soonTitles = await page.evaluate(() => [...document.querySelectorAll('[data-category-exam="soon"] h2')].map((h) => h.textContent.trim()));
        const stripped = [...live.map((e) => e.title), ...soonTitles].reduce((t, x) => t.split(x).join(' '), got.text);
        const bad = [...stripped.matchAll(/\b\d+\b/g)].map((x) => Number(x[0])).filter((n) => n !== new Date().getFullYear());
        assert(bad.length === 0, `/exams/${c.slug}: unexplained numbers ${[...new Set(bad)].join(', ')}`);
        pages.push(`${c.slug}: ${live.length} active`);
      }
      assert(starCard && starLive, 'no star card was checked (min 1 live category)'); // GATE-HYGIENE-1
      assert(controlsMissed.length === 0, `negative controls NOT caught: ${controlsMissed.join('; ')}`);
      return `${cats.length} categories (${pages.join('; ')}); star ${exams[0].slug}; FAQ 1 names ${exams.length} live exam(s); 5/5 negative controls caught; mocks ${mocksAll}; guides ${guidesAll}; current affairs ${ca}; syllabus ${anySyllabus ? 'listed' : 'not listed'}`;
    } finally {
      await ctx.close();
    }
  });

  await test('L-11 every internal link on "/" answers < 400 for an anonymous visitor', async () => {
    const hrefs = [...new Set([...html.matchAll(/href="(\/[^"#]*)"/g)].map((m) => m[1]).filter((h) => !h.startsWith('/_next') && !/\.(png|ico|svg|webmanifest|json)$/.test(h)))];
    assert(hrefs.length >= 10, `only ${hrefs.length} internal links on "/" (min 10)`); // GATE-HYGIENE-1
    const bad = [];
    for (const h of hrefs) {
      const r = await get(h.replace(/&amp;/g, '&'));
      if (r.status >= 400) bad.push(`${h} ${r.status}`);
    }
    assert(bad.length === 0, bad.join(', '));
    return `${hrefs.length} links`;
  });

  await test('L-12 sitemap.xml lists "/"', async () => {
    const r = await get('/sitemap.xml');
    const xml = await r.text();
    assert(r.status === 200 && /<loc>https?:\/\/[^<]+?\/?<\/loc>/.test(xml) && [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].some((m) => new URL(m[1]).pathname === '/'), 'no "/" entry');
  });

  try {
    await test('L-13 axe-core on "/" at 360 and 1440: 0 serious / critical; CLS ≤ 0.1', async () => {
      let axePath = null;
      try { axePath = require.resolve('axe-core/axe.min.js'); } catch { /* not installed */ }
      const out = [];
      for (const w of [360, 1440]) {
        const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, colorScheme: 'light' });
        const page = await ctx.newPage();
        // CI-DIAG-L13: every shift is also recorded with its sources (selector or "pseudo/removed" for a null node,
        // y / height before → after, time) — printed only when CLS fails, so the CI artifact says WHAT moved
        await page.addInitScript(() => {
          window.__cls = 0;
          window.__shifts = [];
          const sel = (n) => {
            if (!n) return 'null (pseudo-element or removed node)';
            if (n.nodeType !== 1) return `#${n.nodeName}`;
            const cls = typeof n.className === 'string' && n.className.trim() ? '.' + n.className.trim().split(/\s+/).slice(0, 3).join('.') : '';
            const data = [...n.attributes].filter((a) => a.name.startsWith('data-')).map((a) => `[${a.name}]`).slice(0, 2).join('');
            return `${n.tagName.toLowerCase()}${n.id ? '#' + n.id : ''}${data}${cls}`;
          };
          new PerformanceObserver((l) => {
            for (const e of l.getEntries()) {
              if (e.hadRecentInput) continue;
              window.__cls += e.value;
              window.__shifts.push({ v: e.value, t: Math.round(e.startTime), src: (e.sources || []).map((x) => `${sel(x.node)} y ${Math.round(x.previousRect.y)}→${Math.round(x.currentRect.y)} h ${Math.round(x.previousRect.height)}→${Math.round(x.currentRect.height)}`) });
            }
          }).observe({ type: 'layout-shift', buffered: true });
        });
        await page.goto(`${BASE}/`, { waitUntil: 'networkidle', timeout: 30000 });
        await page.waitForTimeout(500);
        const cls = await page.evaluate(() => window.__cls);
        if (cls > 0.1) {
          const shifts = await page.evaluate(() => window.__shifts);
          assert(false, clsFailureMessage(w, cls, await page.evaluate(() => navigator.userAgent), shifts));
        }
        if (axePath) {
          await page.addScriptTag({ path: axePath });
          const res = await page.evaluate(async () => {
            // eslint-disable-next-line no-undef
            const r = await axe.run(document, { resultTypes: ['violations'] });
            return r.violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, target: v.nodes[0] && v.nodes[0].target.join(' ') }));
          });
          const serious = res.filter((v) => v.impact === 'serious' || v.impact === 'critical');
          assert(serious.length === 0, `${w}: ${JSON.stringify(serious)}`);
          out.push(`${w}: ${res.length} violation(s), 0 serious/critical, CLS ${cls.toFixed(3)}`);
        } else out.push(`${w}: axe-core not installed (skipped), CLS ${cls.toFixed(3)}`);
        await ctx.close();
      }
      return out.join('; ');
    });

    await test('L-14 signed-in visitor (qa-student, local): "/" stays public, shows Go to dashboard, no Sign in / Get started', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      // CI-FIX-1 (#74): CAPTCHA-safe QA session cookies (no login form; scripts/live/qa-session.cjs)
      await require('./live/qa-session.cjs').qaBrowserLogin(ctx, 'qa-student@courage-library.test', BASE);
      const page = await ctx.newPage();
      page.setDefaultTimeout(30000);
      const resp = await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
      assert(new URL(page.url()).pathname === '/' && resp.status() === 200, `redirected to ${new URL(page.url()).pathname}`);
      const banner = page.getByRole('banner');
      assert(await banner.getByRole('link', { name: 'Go to dashboard' }).isVisible(), 'header: Go to dashboard');
      // LIVE-GREEN-1 3b (re-pointed, rule kept): LANDING-1's header calls its start action "Start free" (was "Get started")
      assert((await banner.getByRole('link', { name: 'Sign in' }).count()) === 0 && (await banner.getByRole('link', { name: /^(Get started|Start free)$/ }).count()) === 0, 'Sign in / Start free shown to a signed-in visitor');
      assert(await page.getByRole('main').getByRole('link', { name: 'Go to dashboard' }).first().isVisible(), 'hero: Go to dashboard');
      assert((await page.getByRole('main').getByRole('link', { name: 'Start free' }).count()) === 0, 'Start free shown to a signed-in visitor');
      await ctx.close();
      return 'public, Go to dashboard ×2';
    });
  } finally {
    await browser.close();
  }
  finish();
})().catch((e) => { console.error('SUITE ERROR', String(e && e.message ? e.message : e).split('\n')[0].slice(0, 300)); process.exit(1); });

function finish() {
  console.log(`\nUX-2a landing: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
}
