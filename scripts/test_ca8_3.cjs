#!/usr/bin/env node
/**
 * CA-8.3 — Current Affairs student pages + SEO. Offline gate (no network, no DB): the pure helpers, then the REAL pages
 * (day, story, hub metadata) and the dashboard card rendered server-side over a fake public Supabase client.
 *   V-1 isolation matrix: only PUBLISHED + pointer + pointed-to version PUBLISHED (+ a slug) is renderable
 *   V-2 India time: today flips at 18:30 UTC; real calendar days only; month grid (blanks, future, dots, selected)
 *   V-3 key facts split into label / value; states: a failed read is "error", never "empty"
 *   S-1 story metadata: canonical /current-affairs/<slug>, article, own share image, description ≤ 160, indexed
 *   S-2 day metadata: indexed only with ≥ 1 published story and a working read; empty / error / invalid → noindex
 *   S-3 NewsArticle shape: absolute url + image, headline ≤ 110, author / publisher Organization + logo, datePublished =
 *       first published version, dateModified = current version (a correction moves it; never before published);
 *       a missing date is left out (never "now")
 *   S-4 ItemList (positions 1..n, absolute urls; empty → none) and BreadcrumbList (every crumb has a URL)
 *   R-1 day page with stories: published rows shown in order, drafts / pointer-to-draft / no-pointer rows never
 *       rendered — also when the read is WIDENED (status filter ignored); ItemList lists exactly the published ones
 *   R-2 day page empty: "Nothing published for …" (CA-ROUTES C-2 wording), noindex, no ItemList; error: "Couldn't load
 *       stories", noindex, never the empty wording; malformed date → 404; quiz banner only with a published quiz
 *   R-3 story page: Verified, key points, key facts table, exams, sources with tier, lesson / quiz links, Report an
 *       error, NO "Save to revise" in the page HTML (CA-8.4, owner named OK 31 Dec: it appears only after the student has
 *       answered the story's question — CaSaveToRevise asks after load; that rule is CA-8-4 S-…), no "Coming soon"; a revision in progress (DRAFT v2) never shown; NewsArticle
 *       dates from v1 / v2; a draft / unknown slug → 404; a failed read → error state (noindex), not 404
 *   R-4 dashboard card: ok (top 4, count, quiz ready, All stories link) / empty / error; calendar: future days are not
 *       links, published days carry the dot, ?ca= in the future falls back to today; HIDDEN (renders nothing) while no
 *       story is published at all (only drafts / archived / pointer-to-draft rows) and when every read fails (owner 30 Dec);
 *       a story in another month is enough to show the card (with the day's empty state)
 *   R-5 share image: a draft slug or a failed read never puts a draft headline on the card
 *   SRC source rules: public client only (no service role / no feed adapter / no fetch), CA pages never import the feed;
 *       the route stylesheet is not in the root layout; the sitemap stays the SITEMAP-CA-1 published-only builder
 *   HUB hub category counts (CA-5 getHubData, both the SQL and the Supabase path) use the same rule as the stories:
 *       the current version must be PUBLISHED (owner 30 Dec); the Supabase path is paged and never keeps a partial count
 *   N-* negative controls: a broken isolation check, an indexed empty day, a "now" dateModified, an empty-on-error read
 *       and a draft-leaking day read are each caught
 * Run: node scripts/test_ca8_3.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`])\/\/.*$/gm, '$1');
const queue = [];
const test = (name, fn) => queue.push([name, fn]);
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

// ------------------------------------------------------------------------------------------------ TS loader + mocks
const tsOpts = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX };
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
const transpile = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: tsOpts }).outputText, filename);
require.extensions['.ts'] = transpile;
require.extensions['.tsx'] = transpile;
require.extensions['.css'] = () => {};

const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const h = React.createElement;

class NotFound extends Error {}
const DB = { tables: {}, fail: new Set(), failIf: null, widened: false, quiz: {}, calls: [] };
function fakeClient() {
  const builder = (table) => {
    const f = [];
    let order = null;
    let lim = null;
    let range = null;
    const run = () => {
      DB.calls.push(table);
      if (DB.fail.has(table) || (DB.failIf && DB.failIf(table, f))) return { data: null, error: { code: '08006', message: 'fake: connection failure' } };
      let rows = (DB.tables[table] || []).slice();
      for (const [op, col, val] of f) {
        if (DB.widened && col === 'status') continue; // a WIDENED read: the status filter is ignored
        if (op === 'eq') rows = rows.filter((r) => String(r[col]) === String(val));
        if (op === 'notnull') rows = rows.filter((r) => r[col] !== null && r[col] !== undefined);
        if (op === 'gte') rows = rows.filter((r) => String(r[col]) >= String(val));
        if (op === 'lte') rows = rows.filter((r) => String(r[col]) <= String(val));
      }
      if (order) rows.sort((a, b) => (String(a[order.col]) < String(b[order.col]) ? -1 : String(a[order.col]) > String(b[order.col]) ? 1 : 0) * (order.asc ? 1 : -1));
      if (range) rows = rows.slice(range[0], range[1] + 1);
      if (lim !== null) rows = rows.slice(0, lim);
      return { data: rows, error: null };
    };
    const q = {
      select: () => q,
      eq: (c, v) => (f.push(['eq', c, v]), q),
      not: (c, o, v) => (o === 'is' && v === null && f.push(['notnull', c]), q),
      gte: (c, v) => (f.push(['gte', c, v]), q),
      lte: (c, v) => (f.push(['lte', c, v]), q),
      order: (c, o) => ((order = { col: c, asc: !o || o.ascending !== false }), q),
      limit: (n) => ((lim = n), q),
      range: (a, b) => ((range = [a, b]), q),
      maybeSingle: async () => {
        const r = run();
        return r.error ? r : { data: r.data[0] ?? null, error: null };
      },
      then: (res, rej) => Promise.resolve(run()).then(res, rej),
    };
    return q;
  };
  return { from: builder, rpc: async () => ({ data: null, error: null }) };
}
const MOCKS = {
  'server-only': {},
  'next/link': { __esModule: true, default: ({ href, children, ...rest }) => h('a', { href, ...rest }, children) },
  'next/navigation': { notFound: () => { throw new NotFound('NEXT_NOT_FOUND'); } },
  react: { ...React, cache: (fn) => fn },
  '@/lib/supabase/server': { createPublicServerSupabaseClient: () => fakeClient() },
  '@/services/current-affairs.service': {
    CurrentAffairsService: { getPublishedDailyQuizMockId: async (d) => DB.quiz[d] ?? null, getHubData: async () => { throw new Error('hub not rendered here'); } },
  },
  '@/lib/current-affairs/daily-quiz': { dailyQuizShape: async (id) => (id ? { totalQuestions: 10, durationMinutes: 6, totalMarks: 20 } : null) },
  '@/lib/og/og-card': { OG_SIZE: { width: 1200, height: 630 }, OG_CONTENT_TYPE: 'image/png', ogCard: async (x) => ({ card: x }) },
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(MOCKS, request)) return MOCKS[request];
  return origLoad.call(this, request, parent, isMain);
};
/** Load a TS module from a (mutated) source string, for the negative controls. */
function loadSrc(rel, src) {
  const filename = path.join(ROOT, rel);
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(ts.transpileModule(src, { fileName: filename, compilerOptions: tsOpts }).outputText, filename);
  return m.exports;
}

const VIEW_REL = 'lib/current-affairs/student-view.ts';
const SEO_REL = 'lib/current-affairs/student-seo.ts';
const SVC_REL = 'services/current-affairs-student.service.ts';
const DAY_REL = 'app/(site)/current-affairs/date/[date]/page.tsx';
const STORY_REL = 'app/(site)/current-affairs/[slug]/page.tsx';
const HUB_REL = 'app/(site)/current-affairs/page.tsx';
const CARD_REL = 'components/current-affairs/ca-today-card.tsx';
const OG_REL = 'app/(site)/current-affairs/[slug]/opengraph-image.tsx';
const V = require(path.join(ROOT, VIEW_REL));
const S = require(path.join(ROOT, SEO_REL));
const BASE = 'https://couragelibrary.in';
const text = (html) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const jsonLds = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));

// ------------------------------------------------------------------------------------------------ fixture rows
const TODAY = V.istToday();
const D = V.addDays(TODAY, -1); // a past day with stories
const EMPTY = V.addDays(TODAY, -2); // a past day with nothing published
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function article(n, { slug, status = 'PUBLISHED', date = D, category = 'ECONOMY', tier = 'MEDIUM', pointer = true, vstatus = 'PUBLISHED', headline, vno = 1, published = '2026-12-01T05:00:00.000Z', created }) {
  const versionId = uid(500 + n);
  return {
    id: uid(n),
    slug,
    status,
    news_date: date,
    category,
    importance_tier: tier,
    created_at: created || `2026-12-0${(n % 9) + 1}T00:00:00.000Z`,
    published_version_id: pointer ? versionId : null,
    published_at: published,
    published_version: pointer
      ? {
          id: versionId,
          status: vstatus,
          version_number: vno,
          headline,
          summary_md: `- ${headline} point one.\n- Point two.`,
          key_takeaways: [`${headline}: key point one.`, 'Key point two.'],
          important_facts: ['Repo rate: 5.25% (unchanged)', 'A fact without a short label that stays on one line because it is long'],
          published_at: published,
          current_affairs_sources: [
            { title: 'Monetary policy statement', publisher: 'Reserve Bank of India', url: 'https://rbi.org.in/x', tier: 'TIER_1' },
            { title: 'Report', publisher: 'National daily', url: 'https://news.example.test/y', tier: 'TIER_3' },
            { title: 'Unsafe', publisher: 'Bad link', url: 'javascript:alert(1)', tier: 'TIER_1' },
          ],
        }
      : null,
    current_affairs_exam_mappings: [{ exams: { title: 'SSC CGL' } }, { exams: { title: 'Banking' } }],
    current_affairs_learning_mappings: [{ display_order: 1, learning_documents: { canonical_slug: 'monetary-policy-tools', status: 'PUBLISHED', learning_units: { title: 'Monetary policy tools' } } }],
    current_affairs_question_mappings: [{ count: 3 }],
  };
}
const PUB = [
  article(1, { slug: 'fx-rbi-repo-rate', headline: 'Fixture RBI keeps repo rate unchanged', tier: 'CRITICAL', vno: 2, published: '2026-12-02T06:00:00.000Z' }),
  article(2, { slug: 'fx-india-oman-cepa', headline: 'Fixture India and Oman sign a trade pact', category: 'INTERNATIONAL', tier: 'HIGH' }),
  article(3, { slug: 'fx-ins-commissioned', headline: 'Fixture navy commissions a submarine', category: 'DEFENCE' }),
  article(4, { slug: 'fx-isro-engine', headline: 'Fixture ISRO tests an engine', category: 'SCIENCE_TECH', tier: 'LOW' }),
  article(5, { slug: 'fx-scheme-extended', headline: 'Fixture scheme extended to 2030', category: 'GOVT_SCHEMES', tier: 'LOW' }),
];
const HIDDEN = [
  article(11, { slug: 'fx-draft-secret', status: 'DRAFT', headline: 'DRAFTLEAK draft story', pointer: false }),
  article(12, { slug: 'fx-review-secret', status: 'IN_REVIEW', headline: 'DRAFTLEAK in review story', pointer: false }),
  article(13, { slug: 'fx-archived-secret', status: 'ARCHIVED', headline: 'DRAFTLEAK archived story' }),
  article(14, { slug: 'fx-pointer-to-draft', headline: 'DRAFTLEAK pointer to a draft version', vstatus: 'DRAFT' }),
  article(15, { slug: 'fx-no-pointer', headline: 'DRAFTLEAK published without pointer', pointer: false }),
];
const VERSIONS = [
  { article_id: uid(1), status: 'PUBLISHED', version_number: 1, published_at: '2026-12-01T05:00:00.000Z', headline: 'Fixture RBI old headline' },
  { article_id: uid(1), status: 'PUBLISHED', version_number: 2, published_at: '2026-12-02T06:00:00.000Z', headline: 'Fixture RBI keeps repo rate unchanged' },
  { article_id: uid(1), status: 'DRAFT', version_number: 3, published_at: null, headline: 'DRAFTLEAK revision in progress' },
];
function reset() {
  DB.tables = { current_affairs_articles: [...PUB, ...HIDDEN], current_affairs_article_versions: VERSIONS };
  DB.fail = new Set();
  DB.failIf = null;
  DB.widened = false;
  DB.quiz = { [D]: '11111111-2222-4333-8444-555555555555' };
  DB.calls = [];
}

// ------------------------------------------------------------------------------------------------ V: pure helpers
function isolationMatrix(isRenderable) {
  const ok = { status: 'PUBLISHED', published_version_id: 'v1', slug: 's', published_version: { status: 'PUBLISHED' } };
  const bad = [
    ...['DRAFT', 'IN_REVIEW', 'APPROVED', 'COMPILED', 'ARCHIVED', null].map((status) => ({ ...ok, status })),
    { ...ok, published_version_id: null },
    { ...ok, published_version_id: '' },
    { ...ok, slug: '  ' },
    { ...ok, slug: null },
    { ...ok, published_version: null },
    ...['DRAFT', 'IN_REVIEW', 'APPROVED', 'COMPILED', 'ARCHIVED'].map((s) => ({ ...ok, published_version: { status: s } })),
  ];
  const errs = [];
  if (!isRenderable(ok)) errs.push('published row refused');
  bad.forEach((r, i) => isRenderable(r) && errs.push(`bad row ${i} accepted (${JSON.stringify(r)})`));
  if (isRenderable(null)) errs.push('null accepted');
  return errs;
}
test('V-1 isolation matrix: only PUBLISHED + pointer + PUBLISHED version + slug', () => {
  const errs = isolationMatrix(V.isRenderableStory);
  assert(errs.length === 0, errs.join('; '));
  return '1 accepted, 17 refused';
});
test('V-2 India time, real days, month grid', () => {
  assert(V.istToday(Date.parse('2026-12-30T18:29:59Z')) === '2026-12-30' && V.istToday(Date.parse('2026-12-30T18:30:00Z')) === '2026-12-31', 'IST day boundary');
  assert(V.isDay('2026-12-30') && !V.isDay('2026-02-30') && !V.isDay('2026-1-1') && !V.isDay('20261230') && !V.isDay(null), 'isDay');
  assert(V.addDays('2026-12-31', 1) === '2027-01-01' && V.addMonths('2026-12', 1) === '2027-01' && V.addMonths('2026-01', -1) === '2025-12' && V.lastDayOfMonth('2028-02') === '2028-02-29', 'date arithmetic');
  const g = V.monthGrid('2026-12', new Set(['2026-12-01', '2026-12-29']), '2026-12-30', '2026-12-29');
  const cells = g.flat();
  assert(g.every((w) => w.length === 7), 'weeks of 7');
  assert(cells[0].kind === 'blank' && cells[1].kind === 'blank' && cells[2].kind === 'day' && cells[2].n === 1, 'Dec 2026 starts on a Tuesday');
  const day = (n) => cells.find((c) => c.kind === 'day' && c.n === n);
  assert(day(1).state === 'has' && day(2).state === 'none' && day(29).state === 'has' && day(29).selected && day(30).state === 'none' && day(31).state === 'future', 'states');
  assert(V.pillLabel('2026-12-30', '2026-12-30') === 'Today' && V.pillLabel('2026-12-27', '2026-12-30') === '27 Dec' && V.dayLabel('2026-12-05') === '5 Dec 2026', 'labels');
  return `IST boundary, ${cells.length} cells`;
});
test('V-3 key facts, lists, states', () => {
  const a = V.splitFact('Repo rate: 5.25% (unchanged)');
  assert(a.label === 'Repo rate' && a.value === '5.25% (unchanged)', 'label / value');
  assert(V.splitFact('No label here').label === null && V.splitFact('Time: ').label === null, 'no label');
  assert(V.splitFact(`${'x'.repeat(45)}: y`).label === null, 'a long "label" stays one line');
  assert(V.asStringList('["a"," ",1,"b"]').join() === 'a,b' && V.asStringList('bad').length === 0 && V.asStringList(null).length === 0, 'asStringList');
  assert(V.readState(true, 5) === 'error' && V.readState(false, 0) === 'empty' && V.readState(false, 2) === 'ok', 'readState: error wins');
  assert(V.plainText('**Bold** [link](https://x) `c`') === 'Bold link c', 'plainText');
});

// ------------------------------------------------------------------------------------------------ S: SEO builders
const STORY = { slug: 'fx-rbi-repo-rate', newsDate: '2026-12-30', category: 'ECONOMY', headline: 'RBI keeps the repo rate at 5.25%', keyPoints: ['The committee kept the rate.', 'The vote was 4–2.'], summaryMd: '', exams: ['SSC CGL'], firstPublishedAt: '2026-12-30T05:00:00.000Z', publishedAt: '2026-12-31T04:00:00.000Z' };
test('S-1 story metadata: canonical, article, own share image, ≤ 160, indexed', () => {
  const m = S.storyMeta(STORY);
  assert(m.canonicalUrl === '/current-affairs/fx-rbi-repo-rate' && m.ogType === 'article' && m.noIndex === false, 'canonical / type / index');
  assert(m.ogImage === '/current-affairs/fx-rbi-repo-rate/opengraph-image', 'share image');
  assert(m.description.length <= 160 && m.description.startsWith('The committee kept the rate.'), 'description');
  assert(m.publishedTime === STORY.firstPublishedAt && m.modifiedTime === '2026-12-31T04:00:00.000Z', 'og times');
  const long = S.storyMeta({ ...STORY, keyPoints: ['word '.repeat(80)] });
  assert(long.description.length <= 160 && long.description.endsWith('…'), 'clamped at a word');
});
function dayMetaErrors(dayMeta) {
  const errs = [];
  const ok = dayMeta('2026-12-30', 3, 'ok');
  if (ok.noIndex || ok.canonicalUrl !== '/current-affairs/date/2026-12-30') errs.push('a day with stories must be indexed with its canonical');
  if (!dayMeta('2026-12-30', 0, 'empty').noIndex) errs.push('empty day indexed');
  if (!dayMeta('2026-12-30', 0, 'error').noIndex) errs.push('failed read indexed');
  if (!dayMeta('2026-12-30', 3, 'error').noIndex) errs.push('failed read with rows indexed');
  if (!dayMeta('2026-99-99', 0, 'invalid').noIndex) errs.push('invalid date indexed');
  return errs;
}
test('S-2 day metadata: indexed only with stories and a working read', () => {
  const errs = dayMetaErrors(S.dayMeta);
  assert(errs.length === 0, errs.join('; '));
  assert(/3 verified current affairs stories for 30 Dec 2026/.test(S.dayMeta('2026-12-30', 3, 'ok').description), 'description');
});
function newsErrors(news) {
  const errs = [];
  const j = news(STORY, BASE);
  if (j['@context'] !== 'https://schema.org' || j['@type'] !== 'NewsArticle') errs.push('type');
  if (j.url !== `${BASE}/current-affairs/fx-rbi-repo-rate` || j.mainEntityOfPage?.['@id'] !== j.url) errs.push('url / mainEntityOfPage');
  if (!Array.isArray(j.image) || !/^https:\/\/couragelibrary\.in\/current-affairs\/fx-rbi-repo-rate\/opengraph-image\?v=/.test(j.image[0])) errs.push(`image ${JSON.stringify(j.image)}`);
  if (j.datePublished !== STORY.firstPublishedAt || j.dateModified !== STORY.publishedAt) errs.push(`dates ${j.datePublished} / ${j.dateModified}`);
  if (j.author?.['@type'] !== 'Organization' || j.publisher?.['@type'] !== 'Organization' || !/^https:\/\//.test(j.publisher?.logo?.url || '')) errs.push('author / publisher');
  if (j.articleSection !== 'Economy' || j.keywords !== 'SSC CGL') errs.push('section / keywords');
  const longH = news({ ...STORY, headline: 'word '.repeat(40) }, BASE);
  if (longH.headline.length > 110) errs.push('headline over 110');
  const noDates = news({ ...STORY, firstPublishedAt: null, publishedAt: null }, BASE);
  if ('datePublished' in noDates || 'dateModified' in noDates) errs.push('a missing date was filled in (never "now")');
  const backwards = news({ ...STORY, firstPublishedAt: '2026-12-31T00:00:00.000Z', publishedAt: '2026-12-30T00:00:00.000Z' }, BASE);
  if (backwards.dateModified < backwards.datePublished) errs.push('dateModified before datePublished');
  const firstOnly = news({ ...STORY, firstPublishedAt: null }, BASE);
  if (firstOnly.datePublished !== STORY.publishedAt || firstOnly.dateModified !== STORY.publishedAt) errs.push('one version: both dates = its publication');
  return errs;
}
test('S-3 NewsArticle: shape, dates from versions, never "now"', () => {
  const errs = newsErrors(S.newsArticleJsonLd);
  assert(errs.length === 0, errs.join('; '));
});
test('S-4 ItemList + BreadcrumbList', () => {
  const l = S.storyItemListJsonLd('Day', [{ slug: 'a-b', headline: 'A' }, { slug: 'c d', headline: 'C' }], BASE);
  assert(l['@type'] === 'ItemList' && l.numberOfItems === 2 && l.itemListElement[1].position === 2 && l.itemListElement[1].url === `${BASE}/current-affairs/c%20d`, 'item list');
  assert(S.storyItemListJsonLd('x', [], BASE) === null, 'empty list → none');
  const b = S.caBreadcrumbJsonLd(S.storyCrumbs(STORY), BASE);
  assert(b['@type'] === 'BreadcrumbList' && b.itemListElement.length === 4 && b.itemListElement.every((i) => /^https:\/\//.test(i.item)), 'breadcrumbs with URLs');
  assert(b.itemListElement[2].item === `${BASE}/current-affairs/date/2026-12-30`, 'day crumb');
});

// ------------------------------------------------------------------------------------------------ R: real pages
const DayPage = require(path.join(ROOT, DAY_REL));
const StoryPage = require(path.join(ROOT, STORY_REL));
const Card = require(path.join(ROOT, CARD_REL));
const Og = require(path.join(ROOT, OG_REL));
const params = (o) => ({ params: Promise.resolve(o) });
async function renderPage(mod, p) {
  return renderToStaticMarkup(await mod.default(params(p)));
}
const leaks = (html) => /DRAFTLEAK|fx-draft-secret|fx-review-secret|fx-archived-secret|fx-pointer-to-draft|fx-no-pointer/.test(html);

test('R-1 day page with stories: published only (also on a widened read), order, ItemList', async () => {
  for (const widened of [false, true]) {
    reset();
    DB.widened = widened;
    const html = await renderPage(DayPage, { date: D });
    assert(!leaks(html), `a hidden story was rendered (widened=${widened})`);
    for (const a of PUB) assert(html.includes(a.published_version.headline), `missing ${a.slug}`);
    assert(html.indexOf('Fixture RBI keeps') < html.indexOf('Fixture India and Oman') && html.indexOf('Fixture India and Oman') < html.indexOf('Fixture navy'), 'importance order');
    assert(/data-ca-state="ok"/.test(html) && /5 verified stories/.test(text(html)), 'ok state + count');
    const list = jsonLds(html).find((j) => j['@type'] === 'ItemList');
    assert(list && list.numberOfItems === 5 && list.itemListElement.every((i) => !/secret|pointer|no-pointer/.test(i.url)), 'ItemList = the 5 published');
    assert(/data-ca-chip="ECONOMY"/.test(html) && /All 5/.test(text(html)), 'category chips');
    assert(/data-ca-quiz=""/.test(html) && /Daily 10-question quiz/.test(text(html)) && /href="\/mock-tests\/11111111-2222-4333-8444-555555555555"/.test(html), 'quiz banner (published quiz)');
    const meta = await DayPage.generateMetadata(params({ date: D }));
    assert(meta.robots.index === true && meta.alternates.canonical === `${BASE}/current-affairs/date/${D}`, 'indexed + canonical');
  }
  reset();
  DB.quiz = {};
  const noQuiz = await renderPage(DayPage, { date: D });
  assert(!/data-ca-quiz/.test(noQuiz), 'no banner without a published quiz');
  return '5 published, 5 hidden never shown (normal + widened read)';
});
test('R-2 day page empty / error / malformed', async () => {
  reset();
  const empty = await renderPage(DayPage, { date: EMPTY });
  assert(/data-ca-state="empty"/.test(empty) && /Nothing published for/.test(text(empty)) && !/Couldn't load/.test(text(empty)), 'empty state');
  assert(!jsonLds(empty).some((j) => j['@type'] === 'ItemList'), 'no ItemList on an empty day');
  const em = await DayPage.generateMetadata(params({ date: EMPTY }));
  assert(em.robots.index === false, 'empty day noindex');
  reset();
  DB.fail.add('current_affairs_articles');
  const err = await renderPage(DayPage, { date: D });
  assert(/data-ca-state="error"/.test(err) && /Couldn't load stories/.test(text(err)) && !/Nothing published/.test(text(err)), 'error state, never the empty wording');
  const erm = await DayPage.generateMetadata(params({ date: D }));
  assert(erm.robots.index === false, 'error noindex');
  reset();
  let threw = false;
  try {
    await renderPage(DayPage, { date: '2026-1-1' });
  } catch (e) {
    threw = e instanceof NotFound;
  }
  assert(threw, 'malformed date → 404');
  const future = await renderPage(DayPage, { date: V.addDays(TODAY, 3) });
  assert(/data-ca-state="empty"/.test(future) && !/rel="next"/.test(future), 'future day: empty, no next link');
});
test('R-3 story page: content, correction dates, revision in progress hidden, 404 / error', async () => {
  reset();
  const html = await renderPage(StoryPage, { slug: 'fx-rbi-repo-rate' });
  const t = text(html);
  assert(!leaks(html) && !/Fixture RBI old headline/.test(html), 'a draft revision / old version is shown');
  assert(/<h1[^>]*>Fixture RBI keeps repo rate unchanged<\/h1>/.test(html), 'headline from the published pointer');
  assert(/data-ca-verified/.test(html) && /✓ Verified/.test(t) && /For SSC CGL, Banking/.test(t), 'Verified + exams');
  assert(/data-ca-key-points/.test(html) && /<th scope="row">Repo rate<\/th><td>5\.25% \(unchanged\)<\/td>/.test(html) && /colSpan="2"|colspan="2"/.test(html), 'key points + facts table');
  assert(/Reserve Bank of India: Monetary policy statement<\/a> \(Tier 1, official\)/.test(html) && /\(Tier 3, national media\)/.test(html) && !/javascript:/.test(html), 'sources with tier; unsafe link dropped');
  assert(/href="\/articles\/monetary-policy-tools"/.test(html) && /href="\/mock-tests\/11111111-2222-4333-8444-555555555555"/.test(html) && /href="\/practice"/.test(html), 'lesson / quiz / practice links');
  assert(!/data-ca-save/.test(html) && !/Save to revise/i.test(t) && !/Coming soon/i.test(t) && !/<button[^>]*disabled/.test(html), 'no Save to revise in the cached HTML / Coming soon / disabled control');
  assert(/<CaSaveToRevise slug=\{s\.slug\} \/>/.test(read(STORY_REL)), 'the page does not mount CaSaveToRevise (CA-8.4: shown after the student answered)');
  assert(/data-ca-report=""/.test(html) && /Report an error/.test(t), 'Report an error');
  assert(/data-ca-corrected/.test(html), 'a corrected story says Updated');
  assert(/More from/.test(t) && html.includes('href="/current-affairs/fx-india-oman-cepa"'), 'internal links to the same day');
  const news = jsonLds(html).find((j) => j['@type'] === 'NewsArticle');
  assert(news && news.datePublished === '2026-12-01T05:00:00.000Z' && news.dateModified === '2026-12-02T06:00:00.000Z', `NewsArticle dates ${news && news.datePublished} / ${news && news.dateModified}`);
  assert(jsonLds(html).some((j) => j['@type'] === 'BreadcrumbList'), 'BreadcrumbList');
  const meta = await StoryPage.generateMetadata(params({ slug: 'fx-rbi-repo-rate' }));
  assert(meta.robots.index === true && meta.alternates.canonical === `${BASE}/current-affairs/fx-rbi-repo-rate` && meta.openGraph.type === 'article', 'story metadata');
  assert(String(meta.openGraph.images[0].url).startsWith(`${BASE}/current-affairs/fx-rbi-repo-rate/opengraph-image`), 'own share image');
  for (const slug of ['fx-draft-secret', 'fx-archived-secret', 'fx-pointer-to-draft', 'fx-no-pointer', 'no-such-story', 'Bad Slug!']) {
    for (const widened of [false, true]) {
      reset();
      DB.widened = widened;
      let nf = false;
      try {
        await renderPage(StoryPage, { slug });
      } catch (e) {
        nf = e instanceof NotFound;
      }
      assert(nf, `${slug} (widened=${widened}) must 404`);
      const m = await StoryPage.generateMetadata(params({ slug }));
      assert(m.robots.index === false && !/DRAFTLEAK/.test(JSON.stringify(m)), `${slug}: noindex, no draft text in metadata`);
    }
  }
  reset();
  DB.fail.add('current_affairs_articles');
  const err = await renderPage(StoryPage, { slug: 'fx-rbi-repo-rate' });
  assert(/data-ca-state="error"/.test(err) && /Couldn't load stories/.test(text(err)), 'error state, not 404');
  assert((await StoryPage.generateMetadata(params({ slug: 'fx-rbi-repo-rate' }))).robots.index === false, 'error noindex');
  reset();
  const single = await renderPage(StoryPage, { slug: 'fx-isro-engine' });
  assert(!/data-ca-corrected/.test(single), 'a first version says no Updated');
});
test('R-4 dashboard card: ok / empty / error; calendar links', async () => {
  reset();
  const ok = renderToStaticMarkup(await Card.CaTodayCard({ requested: D }));
  assert(/data-ca-card="ok"/.test(ok) && !leaks(ok), 'ok, no draft');
  assert((ok.match(/data-ca-story="/g) || []).length === Card.CA_CARD_TOP, 'top 4 only');
  assert(/5 stories · Daily quiz ready/.test(text(ok)) && ok.includes(`href="/current-affairs/date/${D}"`), 'count + quiz + All stories');
  assert(ok.includes(`data-ca-day="${D}"`) && new RegExp(`cas-cal__d--has[^"]*"[^>]*data-ca-day="${D}"`).test(ok), 'published day has a dot');
  const fut = V.addDays(TODAY, 1);
  // the card draws D's month (D = yesterday, IST): on the 1st, tomorrow is in a month the calendar does not show
  if (fut.slice(0, 7) === D.slice(0, 7)) assert(new RegExp(`<span[^>]*data-ca-day="${fut}" data-ca-day-state="future"`).test(ok), 'future day is not a link');
  assert(!/href="[^"]*\?ca=\d{4}-\d{2}-\d{2}[^"]*"[^>]*data-ca-day-state="future"/.test(ok), 'no link to a future day');
  const empty = renderToStaticMarkup(await Card.CaTodayCard({ requested: EMPTY }));
  assert(/data-ca-card="empty"/.test(empty) && /Nothing published for/.test(text(empty)), 'empty');
  const future = renderToStaticMarkup(await Card.CaTodayCard({ requested: V.addDays(TODAY, 5) }));
  assert(new RegExp(`aria-current="date"[^>]*data-ca-day="${TODAY}"`).test(future), 'a future ?ca= falls back to today');
  // only the one-day read fails: the card knows stories exist → "Couldn't load", never the empty wording
  DB.failIf = (table, f) => table === 'current_affairs_articles' && f.some(([op, col]) => op === 'eq' && col === 'news_date');
  const err = renderToStaticMarkup(await Card.CaTodayCard({ requested: D }));
  assert(/data-ca-card="error"/.test(err) && /Couldn't load stories/.test(text(err)) && /Retry/.test(text(err)) && !/Nothing published/.test(text(err)), 'error');
  // every read fails: hidden (it never guesses)
  reset();
  DB.fail.add('current_affairs_articles');
  assert(renderToStaticMarkup(await Card.CaTodayCard({ requested: D })) === '', 'every read fails: the card is hidden');
  assert(renderToStaticMarkup(await Card.CaTodayCard({ requested: null })) === '', 'every read fails (today): hidden');
  // nothing published at all: only hidden rows → hidden, on today and on any ?ca= day
  reset();
  DB.tables.current_affairs_articles = [...HIDDEN];
  for (const r of [null, D, EMPTY]) assert(renderToStaticMarkup(await Card.CaTodayCard({ requested: r })) === '', `nothing published: card hidden (?ca=${r})`);
  // one published story, in another month: the card shows, with the chosen day's empty state
  reset();
  const far = V.addDays(TODAY, -70);
  DB.tables.current_affairs_articles = [...HIDDEN, { ...PUB[0], news_date: far }];
  const other = renderToStaticMarkup(await Card.CaTodayCard({ requested: null }));
  assert(/data-ca-card="empty"/.test(other) && /Nothing published for/.test(text(other)), 'a story in another month shows the card (empty day)');
  return 'ok / empty / day-error / hidden ×5 / other-month';
});
test('R-5 share image: never a draft headline', async () => {
  for (const [slug, fail] of [['fx-pointer-to-draft', false], ['fx-draft-secret', false], ['fx-rbi-repo-rate', true]]) {
    reset();
    if (fail) DB.fail.add('current_affairs_articles');
    const r = await Og.default(params({ slug }));
    assert(!/DRAFTLEAK/.test(JSON.stringify(r)) && /Daily current affairs/.test(r.card.title), `${slug}: generic card`);
  }
  reset();
  const r = await Og.default(params({ slug: 'fx-rbi-repo-rate' }));
  assert(r.card.title === 'Fixture RBI keeps repo rate unchanged' && /Economy · Verified/.test(r.card.subtitle), 'story card');
});

// ------------------------------------------------------------------------------------------------ SRC
test('SRC public client only, never the feed; route stylesheet; sitemap unchanged rule', () => {
  const files = [SVC_REL, DAY_REL, STORY_REL, CARD_REL, OG_REL, VIEW_REL, SEO_REL, 'components/current-affairs/ca-calendar.tsx', 'components/current-affairs/ca-day-browser.tsx', 'components/current-affairs/ca-story-row.tsx', 'components/current-affairs/ca-states.tsx'];
  for (const f of files) {
    const s = code(read(f));
    assert(!/createAdminServerSupabaseClient|SERVICE_ROLE|service_role/.test(s), `${f}: service role`);
    assert(!/feed-adapter|production-sync|\bfetch\(|githubusercontent|raw\.github/i.test(s), `${f}: reads the feed`);
    assert(!/dangerouslySetInnerHTML/.test(s), `${f}: raw HTML`);
  }
  const svc = code(read(SVC_REL));
  const reads = svc.match(/\.from\("current_affairs_articles"\)[\s\S]*?;/g) || [];
  assert(reads.length === 4 && reads.every((r) => /\.eq\("status", "PUBLISHED"\)/.test(r) && /\.not\("published_version_id", "is", null\)/.test(r)), `every article read (${reads.length} of 4: day, month days, any-published, story) filters PUBLISHED + pointer`);
  assert((svc.match(/isRenderableStory\(/g) || []).length >= 3, 'every read re-checks isolation');
  assert(!/catch\s*\{\s*return \{ state: "empty"/.test(svc), 'a failed read is never "empty"');
  // the CA-5 hub reads (still used by /current-affairs) check the pointed-to version too, not only RLS (fixture E2E 30 Dec)
  const legacy = read("services/current-affairs.service.ts");
  assert(/row\.current_affairs_article_versions\?\.status === "PUBLISHED"/.test(legacy) && /if \(!version \|\| version\.status !== "PUBLISHED"\) return;/.test(legacy), "hub reads drop a pointer to a non-published version");
  const joins = legacy.split("JOIN public.current_affairs_article_versions v ON v.id = a.published_version_id").slice(1);
  assert(joins.length >= 5 && joins.every((q) => {
    const w = q.split("ORDER BY")[0]; // getByDate adds its WHERE in a second string, so the window runs to ORDER BY
    return /AND v\.status = 'PUBLISHED'/.test(w) && (w.match(/AND v\.status = 'PUBLISHED'/g) || []).length >= (w.match(/AND a\.published_version_id IS NOT NULL/g) || []).length;
  }), "every SQL read of a published version checks v.status");
  const layout = read('app/layout.tsx') + read('app/globals.css') + read('app/(site)/layout.tsx');
  assert(!/ca-student\.css/.test(layout), 'the route stylesheet is not in a root layout');
  for (const f of [DAY_REL, STORY_REL, HUB_REL, "app/(site)/dashboard/layout.tsx"]) assert(/ca-student\.css/.test(read(f)), `${f} imports the route stylesheet`);
  // client bundle: the day browser and the row it renders never import the SEO builders (they pull in siteConfig → +429 B on the exam consoles, ROUTE-JS-BUDGET 30 Dec)
  for (const f of ["components/current-affairs/ca-day-browser.tsx", "components/current-affairs/ca-story-row.tsx"]) assert(!/student-seo|@\/config\/site|@\/lib\/seo\//.test(read(f)), `${f} imports server-side SEO code into the client bundle`);
  // the card and the dashboard page stay plain TS modules (AUTH1-OFFLINE E-2/E-3 require the dashboard page)
  for (const f of [CARD_REL, "app/(site)/dashboard/page.tsx"]) assert(!/\.css["']/.test(read(f)), `${f} imports a stylesheet`);
  assert(/caSitemapEntries\(baseUrl, caRes\.data\)|caSitemapEntries\(/.test(read('app/sitemap.ts')), 'sitemap uses the published-only builder');
  const css = read('components/current-affairs/ca-student.css');
  const classes = [...css.matchAll(/\.([a-z][\w-]*)/g)].map((m) => m[1]).filter((c) => !/^\d/.test(c));
  assert(classes.every((c) => c.startsWith('cas-')), `non-prefixed class in the route stylesheet: ${classes.filter((c) => !c.startsWith('cas-')).join(', ')}`);
  const hub = read(HUB_REL);
  assert(/storyItemListJsonLd\(/.test(hub) && /caBreadcrumbJsonLd\(hubCrumbs\(\)\)/.test(hub), 'hub structured data');
  const dash = read('app/(site)/dashboard/page.tsx');
  assert(/<CaTodayCard requested=\{typeof caParam === "string" \? caParam : null\} \/>/.test(dash), 'dashboard card');
});
test('SRC sitemap: drafts and empty days never listed (SITEMAP-CA-1 builder)', () => {
  const { caSitemapEntries } = require(path.join(ROOT, 'lib/seo/ca-sitemap.ts'));
  const row = (slug, status, vstatus, date, pointer = 'v') => ({ slug, status, published_version_id: pointer, news_date: date, published_at: '2026-12-01T00:00:00Z', updated_at: null, published_version: vstatus ? { status: vstatus, published_at: '2026-12-01T00:00:00Z' } : null });
  const r = caSitemapEntries(BASE, [row('ok-1', 'PUBLISHED', 'PUBLISHED', '2026-12-29'), row('dr', 'DRAFT', 'DRAFT', '2026-12-28'), row('ptr', 'PUBLISHED', 'DRAFT', '2026-12-27'), row('np', 'PUBLISHED', null, '2026-12-26', null)]);
  const urls = r.entries.map((e) => e.url);
  assert(urls.includes(`${BASE}/current-affairs/ok-1`) && urls.includes(`${BASE}/current-affairs/date/2026-12-29`), 'published listed');
  assert(!urls.some((u) => /\/dr$|\/ptr$|\/np$|2026-12-2[678]/.test(u)), `draft / empty day listed: ${urls.join(' ')}`);
});

// ------------------------------------------------------------------------------------------------ N: negative controls
test('N-1 a broken isolation check is caught (version status not checked)', () => {
  const src = read(VIEW_REL).replace('row.published_version.status === "PUBLISHED"', 'true');
  assert(src !== read(VIEW_REL), 'mutation did not apply');
  const broken = loadSrc(VIEW_REL, src);
  assert(isolationMatrix(broken.isRenderableStory).length > 0, 'the matrix did not catch a pointer to a draft version');
});
test('N-2 an indexed empty day is caught', () => {
  const src = read(SEO_REL).replace('const indexable = state === "ok" && count > 0;', 'const indexable = state !== "error";');
  assert(src !== read(SEO_REL), 'mutation did not apply');
  assert(dayMetaErrors(loadSrc(SEO_REL, src).dayMeta).length > 0, 'not caught');
});
test('N-3 a "now" dateModified / a missing date filled in is caught', () => {
  const src = read(SEO_REL).replace('let modified = validIso(s.publishedAt) ?? published;', 'let modified = validIso(s.publishedAt) ?? new Date().toISOString();');
  assert(src !== read(SEO_REL), 'mutation did not apply');
  assert(newsErrors(loadSrc(SEO_REL, src).newsArticleJsonLd).length > 0, 'not caught');
});
test('N-4 a read that turns an error into "empty" is caught', async () => {
  const src = read(SVC_REL).replace('if (error || !Array.isArray(data)) return { state: "error", date, stories: [], quizMockId: null };', 'if (error || !Array.isArray(data)) return { state: "empty", date, stories: [], quizMockId: null };');
  assert(src !== read(SVC_REL), 'mutation did not apply');
  const svc = loadSrc(SVC_REL, src).CurrentAffairsStudentService;
  reset();
  DB.fail.add('current_affairs_articles');
  const r = await svc.readDay(D);
  assert(r.state === 'empty', 'the broken copy should answer empty');
  const good = await require(path.join(ROOT, SVC_REL)).CurrentAffairsStudentService.readDay(D);
  assert(good.state === 'error', 'the real service must answer error');
});
test('N-5 a day read that skips the isolation re-check leaks on a widened read (caught)', async () => {
  const src = read(SVC_REL).replace('if (!isObj(row) || !isRenderableStory(isolationOf(row))) return null;', 'if (!isObj(row)) return null;');
  assert(src !== read(SVC_REL), 'mutation did not apply');
  const svc = loadSrc(SVC_REL, src).CurrentAffairsStudentService;
  reset();
  DB.widened = true;
  const r = await svc.readDay(D);
  assert(r.stories.some((s) => /DRAFTLEAK/.test(s.headline)), 'the broken copy should leak a hidden story');
});
const LEGACY_REL = 'services/current-affairs.service.ts';
function hubCountErrors(src) {
  const errs = [];
  const start = src.indexOf('async getHubData(');
  if (start < 0) return ['getHubData not found'];
  const next = src.indexOf('\n  async ', start + 10);
  const hub = src.slice(start, next < 0 ? undefined : next);
  const sqlCounts = [...hub.matchAll(/`SELECT[^`]*count\(\*\) as cnt[^`]*`/g)].map((m) => m[0]);
  if (sqlCounts.length !== 1) errs.push(`expected 1 SQL category count, found ${sqlCounts.length}`);
  for (const q of sqlCounts) {
    if (!q.includes('JOIN public.current_affairs_article_versions v ON v.id = a.published_version_id')) errs.push('SQL count does not join the published version');
    if (!/AND v\.status = 'PUBLISHED'/.test(q)) errs.push('SQL count does not check v.status');
    if (!/a\.status = 'PUBLISHED'/.test(q)) errs.push('SQL count does not check the article status');
  }
  const inc = hub.indexOf('categoryCounts[r.category as CurrentAffairsCategory]++');
  if (inc < 0) return [...errs, 'Supabase count not found'];
  const pre = hub.slice(hub.lastIndexOf(".from('current_affairs_articles')", inc), inc);
  if (!/current_affairs_article_versions!fk_ca_articles_published_version\(status\)/.test(pre)) errs.push('Supabase count does not read the version status');
  if (!/\.filter\(\(r: any\) => r\.current_affairs_article_versions\?\.status === "PUBLISHED"\)/.test(pre)) errs.push('Supabase count does not drop a non-published version');
  if (!/\.eq\('status', 'PUBLISHED'\)/.test(pre) || !/\.not\('published_version_id', 'is', null\)/.test(pre)) errs.push('Supabase count does not filter PUBLISHED + pointer');
  if (!/\.range\(/.test(pre)) errs.push('Supabase count is not paged (1,000-row cap)');
  if (!/never a partial count/.test(pre)) errs.push('a failed page can leave a partial count');
  return errs;
}
test('HUB hub category counts use the current-version-PUBLISHED rule (SQL + Supabase paths)', () => {
  const errs = hubCountErrors(read(LEGACY_REL));
  assert(errs.length === 0, errs.join('; '));
  return 'SQL join + v.status; Supabase embed filter, paged';
});
test('N-7 hub counts without the version check are caught (both paths)', () => {
  const src = read(LEGACY_REL);
  const sql = src.replace(`             AND v.status = 'PUBLISHED'\n           GROUP BY a.category`, '           GROUP BY a.category');
  assert(sql !== src, 'SQL mutation did not apply');
  assert(hubCountErrors(sql).some((e) => /v\.status/.test(e)), 'SQL count without v.status not caught');
  const old = src.replace(/`SELECT a\.category, count\(\*\) as cnt[^`]*`/, "`SELECT category, count(*) as cnt FROM public.current_affairs_articles WHERE status = 'PUBLISHED' AND published_version_id IS NOT NULL GROUP BY category`");
  assert(old !== src && hubCountErrors(old).length > 0, 'the pre-8.3 SQL count not caught');
  const sb = src.replace('            .filter((r: any) => r.current_affairs_article_versions?.status === "PUBLISHED")\n            .forEach', '            .forEach');
  assert(sb !== src, 'Supabase mutation did not apply');
  assert(hubCountErrors(sb).some((e) => /non-published/.test(e)), 'Supabase count without the version filter not caught');
  return '3/3 caught';
});

test('N-6 a card without the "anything published?" check is caught (shows "Nothing published" on an empty site)', async () => {
  const src = read(CARD_REL).replace('if (any !== true) return null;', '');
  assert(src !== read(CARD_REL), 'mutation did not apply');
  const broken = loadSrc(CARD_REL, src);
  reset();
  DB.tables.current_affairs_articles = [...HIDDEN];
  const html = renderToStaticMarkup(await broken.CaTodayCard({ requested: null }));
  assert(/Nothing published/.test(text(html)), 'the broken copy should render the empty card');
  const svcSrc = read(SVC_REL).replace('if (rows.some((r) => isObj(r) && isRenderableStory(isolationOf(r)))) return true;', 'if (rows.length > 0) return true;');
  assert(svcSrc !== read(SVC_REL), 'service mutation did not apply');
  const any = await loadSrc(SVC_REL, svcSrc).CurrentAffairsStudentService.hasAnyPublished();
  assert(any === true, 'an existence check without the isolation rule should count a pointer-to-draft row');
  assert((await require(path.join(ROOT, SVC_REL)).CurrentAffairsStudentService.hasAnyPublished()) === false, 'the real check must answer false');
});

(async () => {
  let passed = 0;
  let failed = 0;
  for (const [name, fn] of queue) {
    try {
      const info = await fn();
      passed++;
      console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
    } catch (e) {
      failed++;
      console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 1200)}`);
    }
  }
  console.log(`\nCA-8-3: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
