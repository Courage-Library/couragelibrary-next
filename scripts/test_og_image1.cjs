#!/usr/bin/env node
/**
 * OG-IMAGE-1 gate (owner design "B1 · Sharper product proof", 2026-12-10) — the site's DEFAULT share image + text.
 * Offline (default; no network, no DB):
 *   O-1 the asset: public/og/default-share.png is a PNG, 1200 × 630, < 300 kB, and matches its lock
 *       (scripts/og/default-share.lock.json): the PNG hash, and the hash of every render input (content/share.ts, the
 *       render script, the two font files, the logo) — a copy change without a fresh render fails here
 *   O-2 the route: app/opengraph-image.tsx is CALLED (asset read stubbed to disk) → 200, Content-Type image/png, body =
 *       that PNG (1200 × 630); size / contentType / alt exports; app/twitter-image.tsx re-exports it; no DB read
 *   O-3 the metadata: constructMetadata() (root layout default) and landingMetadata(LANDING_EN) ("/") carry og:title =
 *       DEFAULT_SHARE.title, og:description = twitter:description = siteConfig.description, the default image
 *       (1200 × 630, alt = the image alt), twitter card summary_large_image; /hi keeps its own Hindi share text
 *   O-4 the words: default title, description, image alt and every string on the card contain no "Free", no
 *       "mock test(s)", no SSC-only wording, no claim phrase (BRAND2 C-10) and no "practise" (UXFIX1); the card keeps
 *       "Example" (it is sample data)
 *   O-5 page-specific images unchanged: exam / category pages keep their own ogCard route; an article's own image wins
 *   O-6 negative controls: each broken variant is caught
 *   O-7 home meta + hero (owner, 2026-12-10): the EN <title> / meta description of "/" and the /hi meta (also its share
 *       text) keep "free" / मुफ़्त and carry no mock-test wording; the hero sub of "/" and "/hi" names mock tests only
 *       while the PUBLIC mock count (the LANDING-MOCKS-CLAIM fact, E4: fn_public_mock_counts; failed read = none) is > 0 (with negative controls)
 * Probe (--probe; CI server-checks mode 1, a LOCAL production build, BASE_URL from with-server.cjs):
 *   P-1 GET /opengraph-image and /twitter-image → 200 image/png 1200 × 630
 *   P-2 GET / → og:image (→ /opengraph-image, 1200 × 630, image/png), og:title, og:description, twitter:card / image /
 *       title / description present and equal to the default share text; GET /exams (no own image) shares the image
 * Run: node scripts/test_og_image1.cjs [--probe]
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const PROBE = process.argv.includes('--probe');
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
const throws = (fn) => {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
};

const W = 1200;
const H = 630;
const MAX_BYTES = 300 * 1024;
const PNG_REL = 'public/og/default-share.png';

// ---------- pure checks (each has a negative control in O-6) ----------
function pngSize(buf) {
  assert(Buffer.isBuffer(buf) && buf.length > 33, 'not a PNG (too short)');
  assert(buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'not a PNG (signature)');
  assert(buf.toString('latin1', 12, 16) === 'IHDR', 'not a PNG (no IHDR)');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}
function checkPng(buf) {
  const { width, height } = pngSize(buf);
  assert(width === W && height === H, `PNG is ${width} × ${height}, want ${W} × ${H}`);
  assert(buf.length < MAX_BYTES, `PNG is ${buf.length} bytes (cap ${MAX_BYTES})`);
  return buf.length;
}
const FORBIDDEN = [
  [/\bfree\b/i, '"Free"'],
  [/\bmock[\s-]*tests?\b/i, '"mock tests"'],
  [/\bSSC\b/, 'SSC-only wording'],
  [/\bpractise\b/i, '"practise" (UXFIX1)'],
  [/\bguarantee/i, 'claim "guarantee"'],
  [/\btoppers?\b/i, 'claim "toppers"'],
  [/\bno\.?\s*1\b|#1\b|\bnumber one\b/i, 'claim "No. 1"'],
  [/\bbest\b/i, 'claim "best"'],
];
function checkWords(label, text) {
  for (const [re, what] of FORBIDDEN) assert(!re.test(text), `${label} contains ${what}: ${JSON.stringify(text)}`);
}
function cardStrings(card) {
  return [card.brand, ...card.headline, card.subline, card.pill, card.resultLabel, card.score, card.weakChip, ...card.rows.map((r) => r.topic), card.cta];
}
function checkShareCopy(share, description) {
  assert(typeof share.title === 'string' && share.title.length > 10 && share.title.length <= 70, 'default share title: 11–70 characters');
  assert(typeof description === 'string' && description.length > 50 && description.length <= 160, 'default description: 51–160 characters');
  checkWords('default title', share.title);
  checkWords('default description', description);
  checkWords('image alt', share.imageAlt);
  for (const s of cardStrings(share.card)) checkWords('card', s);
  assert(/\bExample\b/.test(share.card.resultLabel), 'the card must say "Example" (sample data)');
  assert(/\bexample\b/i.test(share.imageAlt), 'the image alt must say the card is an example');
}
/** O-7: the home page's own <title> / meta description (EN) and the /hi meta (= /hi share text) */
const MOCK_WORDING = /\bmock[\s-]*tests?\b|मॉक\s*टेस्ट/i;
function checkHomeMeta(en, hi) {
  for (const [label, m] of [['EN', en], ['HI', hi]]) {
    assert(m.title.length <= 70 && m.description.length >= 50 && m.description.length <= 160, `${label} meta lengths (title ≤ 70, description 50–160)`);
    for (const k of ['title', 'description']) assert(!MOCK_WORDING.test(m[k]), `${label} meta ${k} has mock-test wording: ${m[k]}`);
  }
  assert(/\bfree\b/i.test(en.title) && /\bfree\b/i.test(en.description), 'EN meta keeps "free" (owner)');
  assert(hi.title.includes('मुफ़्त') && hi.description.includes('मुफ़्त'), 'HI meta keeps मुफ़्त (owner)');
}
/** O-7: the hero sub of "/" and "/hi" for every (mock count × Hindi live) case, through the real resolveLandingCopy */
function checkHeroSub(C, en, hi) {
  const FACTS = { liveExamNames: ['SSC CGL'], signupOpen: true, currentAffairsLive: true };
  for (const [label, base, freeRe] of [['EN', en, /\bfree\b/i], ['HI', hi, /मुफ़्त/]]) {
    for (const hindiLive of [true, false]) {
      for (const mocksLive of [false, undefined, 'yes', 1, true]) {
        const sub = C.resolveLandingCopy(base, { ...FACTS, hindiLive, mocksLive }).t.hero.sub;
        const live = mocksLive === true;
        const tag = `${label} hindiLive=${hindiLive} mocksLive=${String(mocksLive)}`;
        assert(freeRe.test(sub), `${tag}: the hero sub must keep ${label === 'EN' ? '"free"' : 'मुफ़्त'}: ${sub}`);
        if (live) assert(MOCK_WORDING.test(sub) && sub === (hindiLive ? base.hero.sub : base.hindiPending.sub), `${tag}: the mock line is allowed and expected: ${sub}`);
        else assert(!MOCK_WORDING.test(sub) && sub === (hindiLive ? base.noMocks.sub : base.noMocks.hindiPendingSub), `${tag}: no mock wording without public mocks: ${sub}`);
      }
    }
  }
}
/** O-7: the fact comes from the public RPC (anon; LANDING-MOCKS-CLAIM E4), fails closed to false and reaches the facts */
function checkMockSource(src) {
  assert(src.includes('timed(sb.rpc("fn_public_mock_counts")),'), 'the public mock count read (fn_public_mock_counts) is missing');
  assert(src.includes('mocksLive: mocksLiveFor(mocks, exams.data.map((e) => e.id)),') && src.includes('if (!res || res.error || !Array.isArray(res.data)) return false;') && src.includes('live.has('), 'only live exams count; a failed read = false');
  assert(src.includes('currentAffairsLive: false, mocksLive: false }));'), 'a failed cached read must give mocksLive: false');
  assert(src.includes('mocksLive: live.mocksLive === true } };'), 'loadLandingFacts must pass mocksLive');
  assert(!/createAdminServerSupabaseClient|service_role/i.test(src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')), 'public reads only');
}
function metaContent(html, key) {
  const re = new RegExp(`<meta\\s+(?:property|name)="${key.replace(/[.:]/g, (c) => `\\${c}`)}"\\s+content="([^"]*)"`, 'g');
  return [...html.matchAll(re)].map((m) => m[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'"));
}
function checkHomeTags(html, want) {
  const one = (k) => {
    const v = metaContent(html, k);
    assert(v.length >= 1, `missing <meta ${k}>`);
    return v[0];
  };
  assert(/^https?:\/\/[^/]+\/opengraph-image(\?[^/]*)?$/.test(one('og:image')), `og:image is not the default image: ${one('og:image')}`);
  assert(one('og:image:width') === String(W) && one('og:image:height') === String(H), 'og:image width / height');
  assert(one('og:title') === want.title, `og:title "${one('og:title')}"`);
  assert(one('og:description') === want.description, `og:description "${one('og:description')}"`);
  assert(one('twitter:card') === 'summary_large_image', 'twitter:card');
  assert(/\/(twitter|opengraph)-image(\?|$)/.test(one('twitter:image')), `twitter:image ${one('twitter:image')}`);
  assert(one('twitter:title') === want.title && one('twitter:description') === want.description, 'twitter title / description');
  return one('og:image');
}

// ---------- TS loader (stubs keep the route / metadata off the network and the DB) ----------
const STUB_EMPTY = {};
const STUBS = {
  'server-only': STUB_EMPTY,
  'next/cache': { unstable_cache: (f) => f, revalidateTag: () => {} },
  '@/lib/supabase/server': { createPublicServerSupabaseClient: () => { throw new Error('OG-IMAGE-1: DB read'); } },
  '@/lib/landing/hindi-content': { loadHindiAvailability: async () => ({}) },
  '@/lib/landing/hindi-claim': { hindiClaimLive: () => false },
  '@/lib/auth/signup-availability': { getSignupAvailability: async () => ({}) },
  '@/lib/learning/course-view': { courseFromOutline: () => null },
  '@/content/public-pages': { COMING_SOON_EXAMS: [] },
  '@/lib/landing/landing-copy': { examShortName: (s) => s },
};
function loadTs(rel, extra = {}) {
  const file = path.join(ROOT, rel);
  // a string under the file's own path = a mutated source (negative controls)
  const js = ts.transpileModule(typeof extra[rel] === 'string' ? extra[rel] : read(rel), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  const stubs = { ...STUBS, ...extra };
  m.require = (id) => {
    if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
    let t = null;
    if (id.startsWith('@/')) t = id.slice(2);
    else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
    if (t !== null) {
      const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
      if (!cand) throw new Error(`unresolved ${id}`);
      return loadTs(cand, extra);
    }
    return require(id);
  };
  m._compile(js, file);
  return m.exports;
}
const OG_CARD_STUB = (() => {
  const s = read('lib/og/og-card.tsx');
  const m = /OG_SIZE = \{ width: (\d+), height: (\d+) \}/.exec(s);
  const ct = /OG_CONTENT_TYPE = "([^"]+)"/.exec(s);
  return { OG_SIZE: m ? { width: Number(m[1]), height: Number(m[2]) } : null, OG_CONTENT_TYPE: ct ? ct[1] : null, ogCard: () => { throw new Error('OG-IMAGE-1: the default route must not draw the ogCard'); } };
})();
/** the real public-asset helper, minus `server-only` (Node branch: reads public/ from disk) */
const routeStubs = (readAsset) => ({ '@/lib/og/og-card': OG_CARD_STUB, ...(readAsset ? { '@/lib/og/public-asset': { readPublicAsset: readAsset } } : {}) });

async function offline() {
  const S = loadTs('content/share.ts').DEFAULT_SHARE;
  const site = loadTs('config/site.ts').siteConfig;
  const OGV = loadTs('lib/seo/og-version.ts'); // ICONS-1: OG-IMAGE-CACHE-BUST version
  const png = fs.readFileSync(path.join(ROOT, PNG_REL));

  await test('O-1 asset: public/og/default-share.png — PNG 1200 × 630, < 300 kB, PNG + render inputs match the lock', () => {
    const bytes = checkPng(png);
    const lock = JSON.parse(read('scripts/og/default-share.lock.json'));
    const { inputsHash, INPUTS } = require(path.join(ROOT, 'scripts/og/render-default-share.cjs'));
    assert(lock.png === PNG_REL && lock.width === W && lock.height === H, 'lock: file / size');
    assert(lock.pngSha256 === crypto.createHash('sha256').update(png).digest('hex') && lock.bytes === png.length, 'the PNG differs from the lock — run node scripts/og/render-default-share.cjs');
    assert(JSON.stringify(lock.inputs) === JSON.stringify(INPUTS) && lock.inputsSha256 === inputsHash(), 'a render input changed (copy, template, font or logo) — run node scripts/og/render-default-share.cjs');
    for (const f of ['app/fonts/poppins-700-latin.woff2', 'app/fonts/inter-latin.woff2']) assert(INPUTS.includes(f), `render uses the site font ${f}`);
    return `${bytes} bytes`;
  });

  await test('O-2 route: /opengraph-image → 200 image/png = the PNG (1200 × 630); twitter-image re-exports it; no DB read', async () => {
    const src = read('app/opengraph-image.tsx');
    assert(/export const dynamic = "force-dynamic";/.test(src) && /export const size = OG_SIZE;/.test(src) && /export const contentType = OG_CONTENT_TYPE;/.test(src) && /export const alt = DEFAULT_SHARE\.imageAlt;/.test(src), 'route exports');
    assert(/readPublicAsset\(DEFAULT_SHARE_PNG\)/.test(src) && /"og\/default-share\.png"/.test(src), 'route serves public/og/default-share.png');
    assert(!/supabase|loadLiveCategoryNames|ogCard\(/i.test(src), 'the default route reads no data and draws no ogCard');
    assert(/export \{ default, alt, size, contentType \} from "\.\/opengraph-image";/.test(read('app/twitter-image.tsx')), 'twitter-image = the OG image');
    const helper = read('lib/og/public-asset.ts');
    assert(/^import "server-only";/.test(helper) && /Cloudflare-Workers/.test(helper) && /ASSETS/.test(helper) && /join\(process\.cwd\(\), "public", clean\)/.test(helper) && /\.\./.test(helper), 'asset helper: server-only, Workers ASSETS + disk, no path escape');
    const H_ = loadTs('lib/og/public-asset.ts', { 'server-only': STUB_EMPTY });
    assert(await H_.readPublicAsset('og/default-share.png').then((b) => b.equals(png)), 'helper reads the PNG from disk');
    assert(await H_.readPublicAsset('../package.json').then(() => false, () => true), 'helper refuses ../');
    const R = loadTs('app/opengraph-image.tsx', routeStubs(null));
    assert(R.size.width === W && R.size.height === H && R.contentType === 'image/png' && R.alt === S.imageAlt, 'size / contentType / alt values');
    const res = await R.default();
    assert(res instanceof Response && res.status === 200, `status ${res && res.status}`);
    assert(res.headers.get('content-type') === 'image/png', `content-type ${res.headers.get('content-type')}`);
    const body = Buffer.from(await res.arrayBuffer());
    assert(body.equals(png), 'body is not public/og/default-share.png');
    checkPng(body);
    return `200 image/png ${body.length} bytes`;
  });

  await test('O-3 metadata: default (root layout) and "/" share the default title / description / image; /hi keeps its own', () => {
    const M = loadTs('lib/seo/metadata.ts');
    const def = M.constructMetadata();
    const want = { title: S.title, description: site.description };
    const chk = (md, label) => {
      assert(md.openGraph.title === want.title && md.openGraph.description === want.description, `${label}: og title / description ${JSON.stringify([md.openGraph.title, md.openGraph.description])}`);
      assert(md.twitter.title === want.title && md.twitter.description === want.description && md.twitter.card === 'summary_large_image', `${label}: twitter`);
      const img = md.openGraph.images[0];
      assert(img.url === `${site.url}/opengraph-image?v=${OGV.OG_VERSION}` && img.width === W && img.height === H && img.alt === S.imageAlt && img.type === 'image/png', `${label}: og image ${JSON.stringify(img)}`);
      assert(JSON.stringify(md.twitter.images) === JSON.stringify([`${site.url}/opengraph-image?v=${OGV.OG_VERSION}`]), `${label}: twitter image`);
    };
    chk(def, 'default');
    assert(site.ogImage === '/opengraph-image', 'siteConfig.ogImage');
    const L = loadTs('lib/landing/landing-page-data.ts');
    const { LANDING_EN } = loadTs('content/landing-page/en.ts');
    const { LANDING_HI } = loadTs('content/landing-page/hi.ts');
    chk(L.landingMetadata(LANDING_EN), '/');
    const hi = L.landingMetadata(LANDING_HI);
    assert(hi.openGraph.title === LANDING_HI.meta.title && hi.openGraph.description === LANDING_HI.meta.description && hi.openGraph.locale === 'hi_IN', '/hi keeps its own share text');
    // a page with its own title keeps it for og:title (only untitled pages take the default share title)
    const titled = M.constructMetadata({ title: 'Indian Polity' });
    assert(titled.openGraph.title === 'Indian Polity | Courage Library' && titled.openGraph.images[0].alt === S.imageAlt, 'titled page: own og:title, default image alt');
    return `og:title "${S.title}"`;
  });

  await test('O-4 words: no "Free" / "mock tests" / SSC-only / claims / "practise" in the default text or on the card; "Example" stays', () => {
    checkShareCopy(S, site.description);
    assert(S.card.headline.join(' ') === 'Know exactly where you lose marks' && S.card.score === '124 / 200' && S.card.rows.length === 4 && S.card.rows.filter((r) => r.weak).length === 1, 'the approved card copy');
    return `${cardStrings(S.card).length} card strings`;
  });

  await test('O-7 home meta (owner, 2026-12-10): EN / HI <title> + meta description keep "free" / मुफ़्त, no mock-test wording; /hi share = its meta', () => {
    const { LANDING_EN } = loadTs('content/landing-page/en.ts');
    const { LANDING_HI } = loadTs('content/landing-page/hi.ts');
    checkHomeMeta(LANDING_EN.meta, LANDING_HI.meta);
    const bad = [];
    const caught = (name, fn) => {
      if (!throws(fn)) bad.push(name);
    };
    caught('EN title with "mock tests"', () => checkHomeMeta({ ...LANDING_EN.meta, title: 'Courage Library — Free mock tests' }, LANDING_HI.meta));
    caught('EN description without "free"', () => checkHomeMeta({ ...LANDING_EN.meta, description: 'Government exam preparation: lessons and practice for every exam you are preparing for, step by step.' }, LANDING_HI.meta));
    caught('HI description with mock tests', () => checkHomeMeta(LANDING_EN.meta, { ...LANDING_HI.meta, description: 'सरकारी परीक्षाओं के लिए मुफ़्त lessons, practice और mock tests। हर गलत जवाब revision बनता है, हर दिन।' }));
    caught('HI with मॉक टेस्ट', () => checkHomeMeta(LANDING_EN.meta, { ...LANDING_HI.meta, title: 'Courage Library — मुफ़्त मॉक टेस्ट' }));
    caught('HI title without मुफ़्त', () => checkHomeMeta(LANDING_EN.meta, { ...LANDING_HI.meta, title: 'Courage Library — सरकारी परीक्षाओं की तैयारी' }));

    // hero sub (owner): mock-test wording only while the PUBLIC mock count > 0 (0 / unknown → none); "free" always
    const COPY = read('lib/landing/landing-copy.ts');
    const DATA = read('lib/landing/landing-page-data.ts');
    checkHeroSub(loadTs('lib/landing/landing-copy.ts'), LANDING_EN, LANDING_HI);
    checkMockSource(DATA);
    const copyWith = (from, to) => {
      assert(COPY.includes(from), `mutation anchor missing: ${from}`);
      return loadTs('lib/landing/landing-copy.ts', { 'lib/landing/landing-copy.ts': COPY.replace(from, to) });
    };
    const L0 = loadTs('lib/landing/landing-copy.ts');
    caught('hero ignores the count (always the mock line)', () => checkHeroSub(copyWith('if (mocksLive) return', 'if (true) return'), LANDING_EN, LANDING_HI));
    caught('hero never names mocks (count > 0 → no mock line)', () => checkHeroSub(copyWith('if (mocksLive) return', 'if (false) return'), LANDING_EN, LANDING_HI));
    caught('unknown fact treated as live', () => checkHeroSub(copyWith('const mocksLive = f.mocksLive === true;', 'const mocksLive = f.mocksLive !== false;'), LANDING_EN, LANDING_HI));
    caught('EN no-mock line says "mock tests"', () => checkHeroSub(L0, { ...LANDING_EN, noMocks: { ...LANDING_EN.noMocks, hindiPendingSub: 'Free lessons, practice and mock tests for government exams.' } }, LANDING_HI));
    caught('HI no-mock line says मॉक टेस्ट', () => checkHeroSub(L0, LANDING_EN, { ...LANDING_HI, noMocks: { ...LANDING_HI.noMocks, sub: 'मुफ़्त lessons, practice और मॉक टेस्ट।' } }));
    caught('EN no-mock line without "free"', () => checkHeroSub(L0, { ...LANDING_EN, noMocks: { ...LANDING_EN.noMocks, sub: 'Lessons, practice and a Mistake Vault for government exams.' } }, LANDING_HI));
    caught('the count read removed', () => checkMockSource(DATA.replace('timed(sb.rpc("fn_public_mock_counts")),', '')));
    caught('a failed read counted as mocks', () => checkMockSource(DATA.replace('currentAffairsLive: false, mocksLive: false }));', 'currentAffairsLive: false, mocksLive: true }));')));
    caught('the fact not passed to the facts', () => checkMockSource(DATA.replace(', mocksLive: live.mocksLive === true } };', ' } };')));
    assert(bad.length === 0, `not caught: ${bad.join('; ')}`);
    return `"${LANDING_EN.meta.title}" · hero sub follows the public mock count · 14 variants caught`;
  });

  await test('O-5 page-specific images unchanged: exam / category cards and an article\'s own image', () => {
    const ex = read('app/(site)/exams/[slug]/opengraph-image.tsx');
    assert(/ogCard\(/.test(ex) && !/default-share/.test(ex), 'exam / category card still drawn by ogCard');
    assert(/export \{ default, alt, size, contentType \} from "\.\/opengraph-image";/.test(read('app/(site)/exams/[slug]/twitter-image.tsx')), 'exam twitter-image');
    assert((read('app/(site)/exams/[slug]/page.tsx').match(/ogImage: `\/exams\/\$\{slug\}\/opengraph-image`/g) || []).length === 2, 'exam / category pages name their own image');
    assert(/ogImage: article\.featuredImageUrl \|\| undefined/.test(read('app/(site)/articles/[slug]/page.tsx')), 'articles keep their own image');
    const M = loadTs('lib/seo/metadata.ts');
    const own = M.constructMetadata({ title: 'A', ogImage: 'https://img.example/a.jpg' });
    assert(own.openGraph.images[0].url === 'https://img.example/a.jpg' && own.openGraph.images[0].alt === 'A | Courage Library', 'own image + own alt win');
    const cat = M.constructMetadata({ title: 'SSC', ogImage: '/exams/ssc/opengraph-image' });
    assert(cat.openGraph.images[0].url.endsWith(`/exams/ssc/opengraph-image?v=${OGV.OG_VERSION}`), 'category image (ICONS-1: ?v= cache-bust)');
    return 'exams, categories, articles';
  });

  await test('O-6 negative controls: each broken variant is caught', async () => {
    const bad = [];
    const caught = (name, fn) => {
      if (!throws(fn)) bad.push(name);
    };
    const reSize = (w, h) => {
      const b = Buffer.from(png);
      b.writeUInt32BE(w, 16);
      b.writeUInt32BE(h, 20);
      return b;
    };
    caught('PNG 1200 × 600', () => checkPng(reSize(1200, 600)));
    caught('PNG 630 × 1200', () => checkPng(reSize(630, 1200)));
    caught('not a PNG (JPEG bytes)', () => checkPng(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), png.subarray(4)])));
    caught('PNG over 300 kB', () => checkPng(Buffer.concat([png, Buffer.alloc(MAX_BYTES)])));
    const mut = (f) => {
      const c = JSON.parse(JSON.stringify(S));
      f(c);
      return c;
    };
    caught('"Free" in the title', () => checkShareCopy(mut((c) => (c.title = 'Courage Library — Free preparation')), site.description));
    caught('"mock tests" in the description', () => checkShareCopy(S, 'Government exam preparation with full-length mock tests, lessons, practice and a Mistake Vault for revision.'));
    caught('"mock test" on the card', () => checkShareCopy(mut((c) => (c.card.cta = 'Take a mock test next')), site.description));
    caught('SSC-only pill', () => checkShareCopy(mut((c) => (c.card.pill = 'SSC Exams · couragelibrary.in')), site.description));
    caught('"Example" removed from the card', () => checkShareCopy(mut((c) => (c.card.resultLabel = 'Your result')), site.description));
    caught('claim phrase', () => checkShareCopy(mut((c) => (c.card.subline = 'Guaranteed selection.')), site.description));
    caught('"practise"', () => checkShareCopy(mut((c) => (c.card.subline = 'Practise more.')), site.description));
    const home = (o) => `<meta property="og:title" content="${o.t ?? S.title}"/><meta property="og:description" content="${o.d ?? site.description}"/><meta property="og:image" content="${o.i ?? 'https://couragelibrary.in/opengraph-image?abc'}"/><meta property="og:image:width" content="${o.w ?? '1200'}"/><meta property="og:image:height" content="630"/><meta name="twitter:card" content="${o.c ?? 'summary_large_image'}"/><meta name="twitter:title" content="${S.title}"/><meta name="twitter:description" content="${site.description}"/><meta name="twitter:image" content="https://couragelibrary.in/twitter-image?abc"/>`;
    const want = { title: S.title, description: site.description };
    if (throws(() => checkHomeTags(home({}), want))) bad.push('(control) the good page was refused');
    caught('og:image missing', () => checkHomeTags(home({}).replace(/<meta property="og:image" [^>]+>/, ''), want));
    caught('og:image = another image', () => checkHomeTags(home({ i: 'https://couragelibrary.in/exams/ssc/opengraph-image' }), want));
    caught('og:image:width 600', () => checkHomeTags(home({ w: '600' }), want));
    caught('old og:title', () => checkHomeTags(home({ t: 'Courage Library — Find your weak topics. Fix them. Score better.' }), want));
    caught('old og:description', () => checkHomeTags(home({ d: 'Free lessons, practice and mock tests for government exams.' }), want));
    caught('twitter:card summary', () => checkHomeTags(home({ c: 'summary' }), want));
    // the route: wrong content type / not the asset
    const routeWith = async (readAsset) => {
      const R = loadTs('app/opengraph-image.tsx', routeStubs(readAsset));
      const res = await R.default();
      const body = Buffer.from(await res.arrayBuffer());
      assert(res.status === 200 && res.headers.get('content-type') === 'image/png', 'route status / type');
      checkPng(body);
    };
    await routeWith(async () => reSize(1200, 600)).then(() => bad.push('route serving a 1200 × 600 PNG'), () => {});
    await routeWith(async () => png).catch(() => bad.push('(control) the good route was refused'));
    assert(bad.length === 0, `not caught: ${bad.join('; ')}`);
    return '18 variants caught, 2 controls pass';
  });
}

// ---------- probe: the local production build (CI server-checks mode 1) ----------
async function probe() {
  const base = process.env.BASE_URL;
  assert(base && /^http:\/\/localhost:\d+$/.test(base), 'BASE_URL must be the local server (with-server.cjs)');
  const S = loadTs('content/share.ts').DEFAULT_SHARE;
  const site = loadTs('config/site.ts').siteConfig;
  const want = { title: S.title, description: site.description };
  const get = async (p) => {
    const r = await fetch(`${base}${p}`, { redirect: 'manual', signal: AbortSignal.timeout(60000) });
    return { status: r.status, type: r.headers.get('content-type') || '', buf: Buffer.from(await r.arrayBuffer()) };
  };
  await test('P-1 GET /opengraph-image and /twitter-image → 200 image/png 1200 × 630 (the shipped PNG)', async () => {
    const png = fs.readFileSync(path.join(ROOT, PNG_REL));
    const out = [];
    for (const p of ['/opengraph-image', '/twitter-image']) {
      const r = await get(p);
      assert(r.status === 200, `${p}: ${r.status}`);
      assert(/^image\/png\b/.test(r.type), `${p}: ${r.type}`);
      checkPng(r.buf);
      assert(r.buf.equals(png), `${p}: not public/og/default-share.png`);
      out.push(`${p} ${r.buf.length} B`);
    }
    return out.join(', ');
  });
  await test('P-2 GET / → default og / twitter tags (image, title, description); /exams shares the default image', async () => {
    const home = await get('/');
    assert(home.status === 200, `/: ${home.status}`);
    const html = home.buf.toString('utf8');
    const img = checkHomeTags(html, want);
    assert(metaContent(html, 'og:image:type')[0] === 'image/png', 'og:image:type');
    assert(metaContent(html, 'og:image:alt')[0] === S.imageAlt, `og:image:alt ${metaContent(html, 'og:image:alt')[0]}`);
    const ex = await get('/exams');
    assert(ex.status === 200, `/exams: ${ex.status}`);
    const exImg = metaContent(ex.buf.toString('utf8'), 'og:image');
    assert(exImg.some((u) => /\/opengraph-image(\?|$)/.test(u)), `/exams og:image ${JSON.stringify(exImg)}`);
    return `og:image ${new URL(img).pathname}`;
  });
}

(async () => {
  console.log(`OG-IMAGE-1 default share image (${PROBE ? 'probe' : 'offline'})`);
  if (PROBE) await probe();
  else await offline();
  console.log(results.join('\n'));
  console.log(`\nOG-IMAGE-1${PROBE ? '-PROBE' : ''}: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(`OG-IMAGE-1 crashed: ${e && e.message ? e.message : e}`);
  process.exit(1);
});
