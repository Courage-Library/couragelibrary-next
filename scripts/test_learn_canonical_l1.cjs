#!/usr/bin/env node
/**
 * LEARN-CANONICAL L1 (decision 118: one canonical lesson home — the master lessons, learning_documents NODE_LESSON at
 * /learn). Offline: recording Supabase mocks, no network, no database.
 *   L1-01 resolveForTopics: master lessons and unit documents both served when the unit read works (master first)
 *   L1-02 resolveForTopics: the unit read forced to ERROR / to THROW / to a non-list → the master lessons stay
 *   L1-03 listPublished: same three failures → the master lessons stay
 *   L1-04 resolveDocuments: same three failures → the master lesson by id stays
 *   L1-05 getArticle: same three failures → the master lesson by slug stays (and a unit-only slug is still null-safe)
 *   L1-06 mistakes / result source: ContentService.resolveLearningResourcesForTopics carries the resolver's /learn link
 *         (learningHref) even with the unit read failing
 *   L1-07 test-result "Learn more": learnHref(slug, href) → the /learn (or /hi/learn) link as given; no link, or anything
 *         that is not a /learn path (absolute URL, //host, /articles, javascript:) → /articles/<slug>; topicStats and
 *         nextSteps carry the link; the review card, the weak-topic list and the service pass it (source)
 *   L1-08 sitemap section C: run with a mocked client — only a servable row is listed (legacy MDX, non-current version,
 *         unpublished version, inactive unit → not listed); the shared rule refuses each of them
 *   L1-09 negative controls: each mutated copy (helper rethrows, early return on no unit rows, unit-first getArticle,
 *         listPublished / resolveDocuments drop master lessons, learnHref ignores / trusts any href, sitemap filter
 *         removed, BLOCKS check removed) must FAIL its check
 * Run: node scripts/test_learn_canonical_l1.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
const compile = (src, filename) =>
  ts.transpileModule(src, { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText;
require.extensions['.ts'] = (m, filename) => m._compile(compile(fs.readFileSync(filename, 'utf8'), filename), filename);

/** Load a (possibly mutated) copy of a source file as its own module. */
function loadTs(rel, src) {
  const filename = path.join(ROOT, rel);
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(compile(src, filename), filename);
  return m.exports;
}
function mut(src, from, to) {
  if (!src.includes(from)) throw new Error(`mutation does not apply: ${from.slice(0, 90)}`);
  return src.split(from).join(to);
}

// ------------------------------------------------------------------------------------------------ fixtures
const T1 = '3569f1f2-0000-4000-8000-000000000001';
const N1 = '47f9c646-0000-4000-8000-000000000011';
const S1 = '5a5a5a5a-0000-4000-8000-000000000021';
const D_NODE = '6b6b6b6b-0000-4000-8000-000000000031';
const D_UNIT = '7c7c7c7c-0000-4000-8000-000000000041';
const NODE_PATH = 'quantitative-aptitude.percentage.percentage-basics';
const NODE_HREF = '/learn/quantitative-aptitude/percentage/percentage-basics';

const nodeRow = () => ({
  id: D_NODE,
  canonical_slug: 'percentage-basics',
  document_type: 'NODE_LESSON',
  access_level: 'FREE',
  status: 'PUBLISHED',
  current_published_version_id: 'v-node',
  node_id: N1,
  node: { id: N1, name: 'Percentage basics', slug: 'percentage-basics', node_type: 'SUBTOPIC', parent_id: T1, is_active: true, root_subject_id: S1, hierarchy_path: NODE_PATH },
  current_version: { id: 'v-node', is_published: true, review_status: 'PUBLISHED', published_at: '2026-12-01T00:00:00Z', content_format: 'BLOCKS', language: 'en' },
});
const unitRow = (o = {}) => ({
  id: o.id || D_UNIT,
  canonical_slug: o.slug || 'percentage-legacy-notes',
  document_type: 'CONCEPT_LESSON',
  access_level: 'FREE',
  status: o.status || 'PUBLISHED',
  current_published_version_id: 'v-unit',
  updated_at: '2026-12-01T00:00:00Z',
  learning_units: { id: 'u1', topic_id: T1, title: 'Percentage (legacy)', estimated_minutes: 7, is_active: o.unitActive !== false, topics: { id: T1, name: 'Percentage', slug: 'percentage', subject_id: S1, subjects: { name: 'Quant' } } },
  current_version: { id: o.verId || 'v-unit', is_published: o.verPublished !== false, review_status: 'PUBLISHED', published_at: '2026-12-01T00:00:00Z', content_format: o.format || 'BLOCKS', language: 'en' },
});

// ------------------------------------------------------------------------------------------------ mock client
/** unit: 'ok' | 'error' | 'throw' | 'nolist' — how the legacy unit read (DOC_SELECT, learning_units embed) answers */
function resolverClient(unit = 'ok') {
  const log = [];
  const builder = (table) => {
    const q = { table, ops: [] };
    const chain = {};
    ['select', 'eq', 'neq', 'in', 'not', 'or', 'order', 'limit', 'is', 'ilike'].forEach((op) => (chain[op] = (...a) => (q.ops.push({ op, a }), chain)));
    const answer = (mode) => {
      log.push(q);
      const sel = String((q.ops.find((o) => o.op === 'select') || { a: [''] }).a[0]);
      const val = (op, col) => (q.ops.find((o) => o.op === op && o.a[0] === col) || { a: [] }).a[1];
      if (table === 'learning_documents' && /learning_units!inner/.test(sel)) {
        if (unit === 'throw') throw new Error('relation "public.learning_units" does not exist');
        if (unit === 'error') return { data: null, error: { code: '42P01', message: 'relation "public.learning_units" does not exist' } };
        if (unit === 'nolist') return { data: { not: 'a list' }, error: null };
        const rows = [unitRow()];
        const slug = val('eq', 'canonical_slug');
        return { data: slug ? rows.filter((r) => r.canonical_slug === slug) : rows, error: null };
      }
      if (table === 'learning_documents' && /learning_documents_node_id_fkey/.test(sel)) {
        const slug = val('eq', 'canonical_slug');
        const rows = [nodeRow()].filter((r) => !slug || r.canonical_slug === slug);
        return { data: mode === 'maybeSingle' ? rows[0] || null : rows, error: null };
      }
      if (table === 'canonical_taxonomy_nodes') {
        const parents = val('in', 'parent_id');
        if (parents) return { data: parents.includes(T1) ? [{ id: N1 }] : [], error: null };
        const ids = val('in', 'id');
        if (ids) return { data: ids.includes(T1) ? [{ id: T1, name: 'Percentage', node_type: 'TOPIC', parent_id: S1 }] : [], error: null };
        const id = val('eq', 'id');
        if (id === S1) return { data: { name: 'Quantitative Aptitude' }, error: null };
        if (id === T1) return { data: { slug: 'percentage' }, error: null };
        return { data: null, error: null };
      }
      return { data: mode === 'many' ? [] : null, error: null };
    };
    const resolve = (mode) => {
      try {
        return Promise.resolve(answer(mode));
      } catch (e) {
        return Promise.reject(e);
      }
    };
    chain.maybeSingle = () => resolve('maybeSingle');
    chain.single = () => resolve('single');
    chain.then = (f, r) => resolve('many').then(f, r);
    return chain;
  };
  return { log, from: builder, rpc: async () => ({ data: [], error: null }), storage: { from: () => ({ createSignedUrl: async () => ({ data: null }) }) }, auth: { getUser: async () => ({ data: { user: null } }) } };
}

let client = resolverClient();
const sitemapState = { rows: [] };
const sitemapClient = () => {
  const builder = (table) => {
    const q = { table, ops: [] };
    const chain = {};
    ['select', 'eq', 'neq', 'in', 'not', 'or', 'order', 'limit', 'is', 'gte', 'lte'].forEach((op) => (chain[op] = (...a) => (q.ops.push({ op, a }), chain)));
    const ans = () => (table === 'learning_documents' ? { data: sitemapState.rows, error: null } : { data: [], error: null });
    chain.maybeSingle = async () => ({ data: null, error: null });
    chain.then = (f, r) => Promise.resolve(ans()).then(f, r);
    return chain;
  };
  return { from: builder, rpc: async () => ({ data: [], error: null }) };
};
const MOCKS = {
  'server-only': {},
  '@/lib/supabase/server': { createServerSupabaseClient: async () => client, createAdminServerSupabaseClient: () => client, createPublicServerSupabaseClient: () => client },
  '@/lib/access/policy': { accessMany: async (_k, keys) => new Map(keys.map((k) => [k, { tier: 'FREE', allowed: true }])) },
  '@/lib/exams/exam-page-server': { userContentLanguage: async () => 'en' },
  '@supabase/supabase-js': { createClient: () => sitemapClient() },
  '@/config/env': { getAppEnv: () => ({ supabaseUrl: 'http://127.0.0.1:9', supabaseAnonKey: 'offline-test-key' }) },
  '@/services/learning/topic-canon.service': { loadTopicCanon: async () => ({ topicToSub: {}, subToTopic: {} }) },
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(MOCKS, request)) return MOCKS[request];
  return origLoad.call(this, request, parent, isMain);
};

// ------------------------------------------------------------------------------------------------ harness
let passed = 0;
let failed = 0;
const out = [];
async function test(name, fn) {
  try {
    await fn();
    passed++;
    out.push(`  PASS  ${name}`);
  } catch (e) {
    failed++;
    out.push(`  FAIL  ${name}\n        ${e && e.message ? e.message : e}`);
  }
}
function assert(c, m) {
  if (!c) throw new Error(m || 'assertion failed');
}
const FAILURES = ['error', 'throw', 'nolist'];

// ------------------------------------------------------------------------------------------------ checks (run on real + mutated copies)
const RESOLVER_REL = 'services/learning/learning-resolver.service.ts';
const RESOLVER_SRC = read(RESOLVER_REL);

async function checkTopics(R) {
  client = resolverClient('ok');
  const ok = (await R.LearningResolverService.resolveForTopics([T1])).get(T1) || [];
  assert(ok.length === 2 && ok[0].document_type === 'NODE_LESSON' && ok[0].href === NODE_HREF && ok[1].href === '/articles/percentage-legacy-notes', `healthy: ${JSON.stringify(ok.map((d) => d.href))}`);
  for (const f of FAILURES) {
    client = resolverClient(f);
    let docs;
    try {
      docs = (await R.LearningResolverService.resolveForTopics([T1])).get(T1) || [];
    } catch (e) {
      throw new Error(`unit read ${f}: resolveForTopics threw (${e.message})`);
    }
    assert(docs.length === 1 && docs[0].document_type === 'NODE_LESSON' && docs[0].href === NODE_HREF && docs[0].is_locked === false, `unit read ${f}: master lesson lost (${docs.length})`);
  }
}
async function checkList(R) {
  for (const f of ['ok', ...FAILURES]) {
    client = resolverClient(f);
    let docs;
    try {
      docs = await R.LearningResolverService.listPublished({});
    } catch (e) {
      throw new Error(`unit read ${f}: listPublished threw (${e.message})`);
    }
    const node = docs.filter((d) => d.document_type === 'NODE_LESSON');
    assert(node.length === 1 && docs[0].document_type === 'NODE_LESSON', `unit read ${f}: listPublished lost the master lesson`);
    assert(docs.length === (f === 'ok' ? 2 : 1), `unit read ${f}: ${docs.length} documents`);
  }
}
async function checkDocs(R) {
  for (const f of ['ok', ...FAILURES]) {
    client = resolverClient(f);
    let m;
    try {
      m = await R.LearningResolverService.resolveDocuments([D_NODE, D_UNIT]);
    } catch (e) {
      throw new Error(`unit read ${f}: resolveDocuments threw (${e.message})`);
    }
    assert(m.get(D_NODE) && m.get(D_NODE).href === NODE_HREF, `unit read ${f}: master lesson by id lost`);
    assert(Boolean(m.get(D_UNIT)) === (f === 'ok'), `unit read ${f}: unit document ${m.get(D_UNIT) ? 'present' : 'absent'}`);
  }
}
async function checkArticle(R) {
  for (const f of ['ok', ...FAILURES]) {
    client = resolverClient(f);
    let a;
    try {
      a = await R.LearningResolverService.getArticle('percentage-basics');
    } catch (e) {
      throw new Error(`unit read ${f}: getArticle threw (${e.message})`);
    }
    assert(a && a.document_type === 'NODE_LESSON' && a.href === NODE_HREF && a.subject_name === 'Quantitative Aptitude' && a.topic_slug === 'percentage', `unit read ${f}: master lesson by slug lost`);
    const legacy = await R.LearningResolverService.getArticle('percentage-legacy-notes');
    assert(f === 'ok' ? legacy && legacy.href === '/articles/percentage-legacy-notes' && legacy.topic_slug === 'percentage' : legacy === null, `unit read ${f}: legacy slug ${legacy ? 'served' : 'null'}`);
  }
  client = resolverClient('ok');
  assert((await R.LearningResolverService.getArticle('no-such-slug')) === null, 'unknown slug → null');
}

const UX_REL = 'lib/assessment/result-ux.ts';
const UX_SRC = read(UX_REL);
function checkLearnHref(U) {
  const s = 'percentage-basics';
  const eq = (a, b, m) => assert(a === b, `${m}: ${a} ≠ ${b}`);
  eq(U.learnHref(s, NODE_HREF), NODE_HREF, 'master lesson → its /learn page');
  eq(U.learnHref(s, '/hi/learn/quantitative-aptitude/percentage'), '/hi/learn/quantitative-aptitude/percentage', 'Hindi /learn page kept');
  eq(U.learnHref(s), `/articles/${s}`, 'no link → /articles fallback');
  eq(U.learnHref(s, null), `/articles/${s}`, 'null link → /articles fallback');
  for (const bad of ['https://evil.example.com/learn/x', '//evil.example.com/learn/x', '/articles/other', 'javascript:alert(1)', '/learn/', '/learning/x', ' /learn/x'])
    eq(U.learnHref(s, bad), `/articles/${s}`, `not a /learn path (${bad})`);
  const q = (o) => ({ mockQuestionId: 'm', questionOrder: 1, sectionName: 'Quant', topicId: T1, topicName: 'Percentage', selectedOption: 'A', correctOption: 'B', isCorrect: false, marksAwarded: 0, learningSlug: s, learningHref: NODE_HREF, hasPublishedLearning: true, ...o });
  const stats = U.topicStats([q({}), q({ selectedOption: 'B', isCorrect: true })]);
  assert(stats.length === 1 && stats[0].learningHref === NODE_HREF, 'topicStats carries the link');
  const steps = U.nextSteps({ weak: stats, wrongCount: 1, practiceEnabled: false, practiceTopicIds: new Set(), examSlug: null, idealSeconds: 36 });
  assert(steps[0] && steps[0].kind === 'learn' && steps[0].href === NODE_HREF, `next step "Open lesson" → ${steps[0] && steps[0].href}`);
}
// UI-3 (re-pointed, rule kept): card = the answer review (components/assessment/result-review.tsx, the shared player's
// "Learn: <topic>"); view = the server result page, whose one learn target is the next step from result-ux nextSteps()
function checkResultWiring(card, view, svc, content) {
  assert(/learn=\{q\.learningSlug \? \{ href: learnHref\(q\.learningSlug, q\.learningHref\), topic: q\.topicName \} : null\}/.test(card), 'review card: "Learn: <topic>" uses the direct link');
  assert(/nextSteps\(\{ weak,/.test(view) && /<PrimaryButton href=\{step\.href\}>/.test(view) && /href: learnHref\(learn\.learningSlug!, learn\.learningHref\)/.test(UX_SRC), 'the next step passes the direct link');
  assert(/learningHref: learningRes\?\.learningHref \|\| null,/.test(svc), 'assessment service passes the link');
  assert(/learningHref: top\.href,/.test(content), "content service: the resolver's own href");
  assert(!/learnHref\((learningSlug|t\.learningSlug|learn\.learningSlug!)\)/.test(card + view + UX_SRC), 'no slug-only learn link left');
}

const SITEMAP_REL = 'app/sitemap.ts';
const SITEMAP_SRC = read(SITEMAP_REL);
const SERV_REL = 'lib/learning/servable-document.ts';
const SERV_SRC = read(SERV_REL);
const SITEMAP_ROWS = () => [
  unitRow({ slug: 'good-blocks' }),
  unitRow({ slug: 'legacy-mdx', format: 'LEGACY_MDX' }),
  unitRow({ slug: 'stale-version', verId: 'v-older' }),
  unitRow({ slug: 'unpublished-version', verPublished: false }),
  unitRow({ slug: 'inactive-unit', unitActive: false }),
];
async function checkSitemap(sitemapFn) {
  sitemapState.rows = SITEMAP_ROWS();
  const entries = await sitemapFn();
  const articles = entries.map((e) => e.url).filter((u) => /\/articles\//.test(u)).map((u) => u.replace(/^.*\/articles\//, ''));
  assert(JSON.stringify(articles) === JSON.stringify(['good-blocks']), `sitemap /articles entries: ${JSON.stringify(articles)}`);
}
function checkRule(S) {
  const [good, ...bad] = SITEMAP_ROWS();
  assert(S.isServableDocumentRow(good) === true, 'a servable row is accepted');
  bad.forEach((r) => assert(S.isServableDocumentRow(r) === false, `${r.canonical_slug} must be refused`));
  assert(S.isServableDocumentRow(null) === false && S.isServableDocumentRow({}) === false, 'empty rows refused');
}
function checkSitemapSource(src) {
  assert(/import \{ isServableDocumentRow \} from "@\/lib\/learning\/servable-document";/.test(src), 'sitemap imports the shared rule');
  assert(/content_format\)/.test(src) && /learning_units!inner\(is_active\)/.test(src) && /fk_learning_doc_current_published_version/.test(src), 'sitemap selects the fields of the rule');
  assert(/if \(!doc\.canonical_slug \|\| !isServableDocumentRow\(doc\)\) continue;/.test(src), 'section C filters with the rule');
  assert(/\.neq\("document_type", "NODE_LESSON"\)/.test(src), 'node lessons stay out of /articles (CA-6)');
}

// ------------------------------------------------------------------------------------------------ run
(async () => {
  const R = require(path.join(ROOT, RESOLVER_REL));
  const U = require(path.join(ROOT, UX_REL));
  const S = require(path.join(ROOT, SERV_REL));
  const sitemap = require(path.join(ROOT, SITEMAP_REL)).default;

  await test('L1-01/02 resolveForTopics: master + unit when healthy; master lessons kept when the unit read errors / throws / is not a list', () => checkTopics(R));
  await test('L1-03 listPublished: master lessons kept on every unit-read failure', () => checkList(R));
  await test('L1-04 resolveDocuments: the master lesson by id kept on every unit-read failure', () => checkDocs(R));
  await test('L1-05 getArticle: the master lesson by slug kept on every unit-read failure; legacy slug null-safe', () => checkArticle(R));
  await test('L1-06 mistakes / result source: resolveLearningResourcesForTopics carries the /learn link with the unit read failing', async () => {
    const { ContentService } = require(path.join(ROOT, 'services/content.service.ts'));
    for (const f of ['ok', ...FAILURES]) {
      client = resolverClient(f);
      const r = (await ContentService.resolveLearningResourcesForTopics([T1])).get(T1);
      assert(r && r.learningHref === NODE_HREF && r.learningSlug === 'percentage-basics' && r.documentType === 'NODE_LESSON', `unit read ${f}: ${r && r.learningHref}`);
    }
    const ms = read('services/mistake.service.ts');
    assert(/LearningResolverService\.resolveForTopics\(validTopicIds\)/.test(ms) && /canonicalUrl: d\.href,/.test(ms), 'mistakes "Learn more" uses the resolver href');
  });
  await test('L1-07 test-result "Learn more": direct /learn link; only a /learn path is trusted; wiring', () => {
    checkLearnHref(U);
    checkResultWiring(read('components/assessment/result-review.tsx'), read('components/assessment/result-view.tsx'), read('services/assessment.service.ts'), read('services/content.service.ts'));
  });
  await test('L1-08 sitemap section C lists only servable rows (MDX, stale, unpublished, inactive unit refused)', async () => {
    checkRule(S);
    checkSitemapSource(SITEMAP_SRC);
    await checkSitemap(sitemap);
  });

  await test('L1-09 negative controls: every mutated copy is caught', async () => {
    const caught = async (label, fn) => {
      let threw = false;
      try {
        await fn();
      } catch {
        threw = true;
      }
      assert(threw, `negative control NOT caught: ${label}`);
    };
    const resolverMut = (from, to) => loadTs(RESOLVER_REL, mut(RESOLVER_SRC, from, to));
    await caught('legacy helper rethrows the error', () =>
      checkTopics(resolverMut('    return !error && Array.isArray(data) ? data : [];\n  } catch {\n    return [];\n  }', '    if (error) throw error;\n    return Array.isArray(data) ? data : [];\n  } catch (e) {\n    throw e;\n  }'))
    );
    await caught('resolveForTopics returns early without unit rows', () => checkTopics(resolverMut('    for (const doc of nodeDocs) {', '    if (!unitRows.length) return result;\n    for (const doc of nodeDocs) {')));
    await caught('listPublished drops master lessons without unit rows', () => checkList(resolverMut('[...nodeDocs, ...unitRows', '[...(unitRows.length ? nodeDocs : []), ...unitRows')));
    await caught('resolveDocuments drops master lessons without unit rows', () => checkDocs(resolverMut('const servable = ((nodeRows || [])', 'const servable = (((unitRows.length ? nodeRows : null) || [])')));
    await caught('getArticle unit-first (null when the unit read fails)', () => checkArticle(resolverMut('    if (!(row && isServableNodeRow(row))) {', '    if (!data) return null;\n    if (!(row && isServableNodeRow(row))) {')));
    const uxMut = (from, to) => loadTs(UX_REL, mut(UX_SRC, from, to));
    const HREF_RULE = 'typeof href === "string" && /^\\/(?:hi\\/)?learn\\/[a-z0-9]/.test(href) ? href : `/articles/${slug}`';
    await caught('learnHref ignores the direct link', () => checkLearnHref(uxMut(HREF_RULE, '`/articles/${slug}`')));
    await caught('learnHref trusts any href', () => checkLearnHref(uxMut(HREF_RULE, 'href ? href : `/articles/${slug}`')));
    await caught('topicStats drops the link', () => checkLearnHref(uxMut('      t.learningHref = q.learningHref ?? null;\n', '')));
    await caught('review card back to the slug-only link', () =>
      checkResultWiring(mut(read('components/assessment/result-review.tsx'), 'learnHref(q.learningSlug, q.learningHref)', 'learnHref(q.learningSlug)'), read('components/assessment/result-view.tsx'), read('services/assessment.service.ts'), read('services/content.service.ts'))
    );
    await caught('content service without the href', () =>
      checkResultWiring(read('components/assessment/result-review.tsx'), read('components/assessment/result-view.tsx'), read('services/assessment.service.ts'), mut(read('services/content.service.ts'), '        learningHref: top.href,\n', ''))
    );
    const smMut = mut(SITEMAP_SRC, '        if (!doc.canonical_slug || !isServableDocumentRow(doc)) continue;', '        if (!doc.canonical_slug) continue;');
    await caught('sitemap filter removed (source)', () => checkSitemapSource(smMut));
    await caught('sitemap filter removed (run)', () => checkSitemap(loadTs(SITEMAP_REL, smMut).default));
    const servMut = loadTs(SERV_REL, mut(SERV_SRC, "    ver.content_format === 'BLOCKS' &&\n", ''));
    await caught('BLOCKS check removed from the rule', () => checkRule(servMut));
  });

  console.log('LEARN-CANONICAL L1 (offline)');
  console.log(out.join('\n'));
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.log(`FAIL unexpected: ${e && e.stack ? e.stack : e}`);
  process.exit(1);
});
