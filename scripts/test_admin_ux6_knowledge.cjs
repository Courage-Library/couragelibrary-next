#!/usr/bin/env node
/**
 * ADMIN-UX-6 · Exam knowledge redesign (owner decision 139, approved design admin-knowledge-v2) — offline gate.
 * No network, no DB. Every rule runs on the real source AND on a broken copy (negative control: it must fire).
 *
 *   K-01 isSafeUrl: https / http / mailto / "/path" / "#x" (any letter case) allowed; javascript:, data:, vbscript:, file:,
 *        "//host", "/\host", mixed-case schemes and scheme smuggling (tab / newline / inner space) refused
 *   K-02 every URL from the AI payload (sources, citations, callouts, inline links) is rendered only through isSafeUrl —
 *        rendered proof (student renderer, reader view, docSources) + every href in the Knowledge UI is a known-safe value
 *   K-03 review markdown is rendered ONLY by ExamMdxArticleRenderer (no raw HTML, no raw "**bold**" on screen)
 *   K-04 bug "Official Sources (0)": the Sources tab counts the DOCUMENT's sources (payload), not the exam registry
 *   K-05 bug "compare v1 with v1 reports changes": each source is matched once — FAILS on the frozen old algorithm
 *   K-06 bug "empty Canonical Slug / code as title": slug from canonical_slug, title = payload title → registry name
 *   K-07 India-time dates "13 Dec, 08:21" (h23), no locale-less toLocale* in the Knowledge UI
 *   K-08 status transitions unchanged: the service is byte-identical; each action calls the same service method
 *   K-09 guards unchanged: every knowledge action starts with guardAdminAction({ permission: … }) naming a key the Staff
 *        preset holds (RBAC-FIX R-A; was allowStaff: true); every Knowledge page (and the old redirect page) calls
 *        requireAdminPage first with a Staff-preset key
 *   K-10 Approve decided on the server from SAVED state (ADMIN-SEC-1): the status action refuses APPROVED / PUBLISHED;
 *        approve sends only the ids + the session reviewer (full checks: scripts/test_admin_sec1_knowledge_approve.cjs)
 *   K-11 "Mark all 10 as checked…" needs the "I have checked all 10 points myself" tick; Approve stays off until 10/10
 *   K-12 never auto-publish: publish only from its confirm; Write only imports drafts
 *   K-13 Queue delete only via ⋯ + confirm, drafts only; no bin button on rows
 *   K-14 plain language (no CONTROL PLANE / CORE_OVERVIEW / PROMPT_READY / EXTERNAL_IMPORT / AI_GENERATED / Canonical Slug);
 *        hashes only in History; one blue primary per screen state
 *   K-15 nav: "Knowledge" under Exams (not an Exams tab); old URLs incl. ?tab= deep links map to the new pages
 *   K-16 "Needs a cycle" + Add cycle; step bar; next action per stage; mockup labels
 *   K-17 imported AI content stays untrusted: the 5 validation gates, the importer, MDX scanner and citation sanitiser
 *        are byte-identical; the import / prompt actions unchanged
 *   K-18 PAYLOAD-CAP-80K: a guide of 80,000 characters is accepted, 80,001 refused; a paste of 90,000 is read (also fenced), 90,001
 *        refused from its length alone (never cleaned, parsed or scanned); without those additions both files are still
 *        the approved ones (b8303735…, dc1a6801…), so every other check and the order are unchanged
 *   G-1  registered in the CI offline list
 * Run: node scripts/test_admin_ux6_knowledge.cjs
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

let passed = 0;
let failed = 0;
const pending = [];
function test(name, fn) {
  pending.push(async () => {
    try {
      const note = await fn();
      passed++;
      console.log(`  PASS  ${name}${note ? ` — ${note}` : ''}`);
    } catch (e) {
      failed++;
      console.log(`  FAIL  ${name}\n        ${e && e.message ? e.message : e}`);
    }
  });
}
const assert = (c, m) => {
  if (!c) throw new Error(m);
};
const fires = async (rule, label) => {
  let threw = false;
  try {
    await rule();
  } catch (e) {
    if (e && e.setup) throw e;
    threw = true;
  }
  assert(threw, `negative control did not fire: ${label}`);
};
const swap = (src, a, b) => {
  if (!src.includes(a)) throw Object.assign(new Error(`negative control setup: "${a.slice(0, 80)}" not in the source`), { setup: true });
  return src.replace(a, b);
};

function loader(stubs = {}, overrides = {}) {
  const cache = new Map();
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const file = path.join(ROOT, rel);
    const src = overrides[rel] ?? read(rel);
    const js = ts.transpileModule(src, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    const m = new Module(file, module);
    cache.set(rel, m);
    m.filename = file;
    m.paths = Module._nodeModulePaths(path.dirname(file));
    m.require = (id) => {
      if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
      let t = null;
      if (id.startsWith('@/')) t = id.slice(2);
      else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
      if (t !== null) {
        const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => exists(c));
        if (!cand) throw new Error(`unresolved ${id}`);
        return load(cand);
      }
      if (id === 'server-only') return {};
      return require(id);
    };
    m._compile(js, file);
    return m.exports;
  };
  return load;
}

const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const h = React.createElement;
const STUBS = {
  'next/link': { __esModule: true, default: ({ href, children, prefetch, ...p }) => h('a', { href, ...p }, children) },
  'next/navigation': { useRouter: () => ({ push() {}, refresh() {}, replace() {} }), usePathname: () => '/admin', useSearchParams: () => new URLSearchParams(), redirect: (u) => { throw Object.assign(new Error('REDIRECT'), { url: u }); }, notFound: () => { throw new Error('NOT_FOUND'); } },
};

const SAFE = 'lib/content/safe-url.ts';
const VIEW = 'lib/admin/knowledge-view.ts';
const RENDERER = 'components/exams/exam-mdx-article-renderer.tsx';
const READER = 'components/exams/exam-module-reader-view.tsx';
const DIFF = 'services/exam-knowledge/exam-knowledge-diff.service.ts';
const ACTIONS = 'actions/admin-exam-knowledge.actions.ts';
const SERVICE = 'services/exam-knowledge/admin-exam-knowledge.service.ts';
const UI_DIR = 'components/admin/knowledge';
const DOC = `${UI_DIR}/knowledge-document.tsx`;
const QUEUE = `${UI_DIR}/knowledge-queue.tsx`;
const MENU = `${UI_DIR}/queue-row-menu.tsx`;
const WRITE = `${UI_DIR}/knowledge-write.tsx`;
const CHECK = `${UI_DIR}/review-checklist.tsx`;
const HISTORY = `${UI_DIR}/knowledge-history.tsx`;
const MODULES = `${UI_DIR}/knowledge-modules.tsx`;
const UI_FILES = fs.readdirSync(path.join(ROOT, UI_DIR)).filter((n) => n.endsWith('.tsx')).sort().map((n) => `${UI_DIR}/${n}`);
const PAGES = {
  'app/(site)/admin/knowledge/page.tsx': '/admin/knowledge',
  'app/(site)/admin/knowledge/write/page.tsx': '/admin/knowledge/write',
  'app/(site)/admin/knowledge/queue/page.tsx': '/admin/knowledge/queue',
  'app/(site)/admin/knowledge/[id]/page.tsx': '/admin/knowledge',
  'app/(site)/admin/exams/knowledge/page.tsx': '/admin/exams/knowledge',
};

const loadView = (over = {}) => loader(STUBS, over)(VIEW);
// RBAC-FIX R-A: "staff allowed" = the guard names a key (or an any-of list with a key) the Staff preset holds
const RBAC = require('./lib/rbac-access-fixture.cjs').readPresets(ROOT);
const STAFF = RBAC.presets.staff.permissions;
const keysOf = (list) => [...String(list).matchAll(/"([a-z_.]+)"/g)].map((m) => m[1]);
const staffMay = (list) => {
  const k = keysOf(list);
  return k.length > 0 && k.every((x) => RBAC.all.includes(x)) && k.some((x) => STAFF.includes(x));
};

// ================================================================ K-01
const URL_ALLOWED = ['https://bsf.gov.in/notice.pdf', 'http://rectt.bsf.gov.in', 'HTTPS://BSF.GOV.IN', 'HtTpS://mha.gov.in/x', 'mailto:help@example.org', '/exams/bsf', '#sources', '  https://ssc.gov.in  '];
const URL_REFUSED = [
  'javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'JAVASCRIPT:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)', 'java\nscript:alert(1)', 'javascript :alert(1)',
  'data:text/html,<script>alert(1)</script>', 'DATA:text/html;base64,PHNjcmlwdD4=', 'Data:image/svg+xml,<svg onload=alert(1)>',
  'vbscript:msgbox(1)', 'VBScript:msgbox(1)', 'vBsCrIpT:msgbox(1)',
  'https://bsf.gov.in/a b', 'https://bsf.gov.in/\tnotice', 'https://bsf.gov.in/\nx',
  '//evil.example', '//EVIL.example/path', '/\\evil.example', 'file:///etc/passwd', 'ftp://x.example', '', '   ', null, undefined, 42,
];
test('K-01 isSafeUrl: http(s) / mailto / same-site only; javascript:, data:, vbscript:, //host, mixed case, smuggling refused', async () => {
  const rule = (src) => {
    const { isSafeUrl } = loader({}, { [SAFE]: src })(SAFE);
    for (const u of URL_ALLOWED) assert(isSafeUrl(u) === true, `refused a safe URL: ${JSON.stringify(u)}`);
    for (const u of URL_REFUSED) assert(isSafeUrl(u) === false, `accepted an unsafe URL: ${JSON.stringify(u)}`);
  };
  const src = read(SAFE);
  rule(src);
  await fires(() => rule(swap(src, 'return !(trimmed.startsWith("//") || trimmed.startsWith("/\\\\"));', 'return true;')), '//host accepted (the old rule)');
  await fires(() => rule(swap(src, 'const SAFE_PROTOCOLS = ["https:", "http:", "mailto:"];', 'const SAFE_PROTOCOLS = ["https:", "http:", "mailto:", "javascript:"];')), 'javascript: accepted');
  await fires(() => rule(swap(src, '  if (/[\\u0000-\\u001F\\u007F\\s]/.test(trimmed)) return false;\n', '')), 'whitespace smuggling accepted');
  return `${URL_ALLOWED.length} allowed, ${URL_REFUSED.length} refused`;
});

// ================================================================ K-02
const EVIL = ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'vbscript:msgbox(1)', '//evil.example', '/\\evil.example'];
const hrefs = (html) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
// every href={…} expression, with balanced braces (href={writeHref({ examId })})
const hrefExprs = (c) => {
  const out = [];
  let i = c.indexOf('href={');
  while (i >= 0) {
    let d = 0;
    let j = i + 5;
    for (; j < c.length; j++) {
      if (c[j] === '{') d++;
      else if (c[j] === '}' && --d === 0) break;
    }
    out.push(c.slice(i + 6, j).trim().replace(/\s+/g, ' '));
    i = c.indexOf('href={', j);
  }
  return out;
};
const badHref = (html) => hrefs(html).filter((u) => /^\s*(javascript|data|vbscript):/i.test(u) || /^\/\//.test(u) || /^\/\\/.test(u));
test('K-02 every payload URL renders only through isSafeUrl (renderer, reader view, docSources, every href in the Knowledge UI)', async () => {
  const renderRule = (rendererSrc, readerSrc) => {
    const L = loader(STUBS, { [RENDERER]: rendererSrc, [READER]: readerSrc });
    const { ExamMdxArticleRenderer } = L(RENDERER);
    const md = [
      '## Official Sources',
      ...EVIL.map((u, i) => `- [Evil ${i}](${u}) (Board)`),
      '- [BSF](https://bsf.gov.in) (Border Security Force)',
      '',
      ...EVIL.map((u, i) => `A link [x${i}](${u}) inline.`),
      '> **Note** — see [callout](javascript:alert(2)) and [ok](https://mha.gov.in).',
    ].join('\n');
    const html = renderToStaticMarkup(h(ExamMdxArticleRenderer, { content: md }));
    assert(badHref(html).length === 0, `renderer emitted unsafe hrefs: ${badHref(html).join(', ')}`);
    assert(hrefs(html).includes('https://bsf.gov.in') && hrefs(html).includes('https://mha.gov.in'), 'renderer dropped the safe links');
    const { ExamModuleReaderView } = L(READER);
    const moduleData = {
      documentId: 'd', versionId: 'v', moduleKey: 'EXAM_OVERVIEW', displayName: 'Overview', title: 'T', description: '', compiledMdx: 'Hello', faqs: [],
      officialSources: [...EVIL, 'https://bsf.gov.in'].map((u, i) => ({ title: `S${i}`, issuingAuthority: 'A', sourceUrl: u, publishedDate: null, sourceType: 'OFFICIAL_WEBSITE' })),
      lastVerifiedDate: null, publishedAt: '2026-12-13T02:51:00Z',
    };
    const rv = renderToStaticMarkup(h(ExamModuleReaderView, { examSlug: 'bsf', examTitle: 'BSF', moduleData, isPreview: true }));
    assert(badHref(rv).length === 0, `reader view emitted unsafe source hrefs: ${badHref(rv).join(', ')}`);
    assert(hrefs(rv).includes('https://bsf.gov.in'), 'reader view dropped the safe source');
  };
  const rSrc = read(RENDERER);
  const vSrc = read(READER);
  renderRule(rSrc, vSrc);
  await fires(() => renderRule(swap(rSrc, 'export { isSafeUrl };', 'export { isSafeUrl };\nconst __any = (u: string) => true;').replace(/isSafeUrl\(rawUrl\)/g, '__any(rawUrl)'), vSrc), 'renderer links without isSafeUrl');
  await fires(() => renderRule(rSrc, swap(vSrc, '{isSafeUrl(src.sourceUrl) && (', '{src.sourceUrl && (')), 'reader view links without isSafeUrl');

  // docSources: unsafe URLs are kept as text (href null), safe ones linked
  const V = loadView();
  const ds = V.docSources({ officialSources: [...EVIL.map((u) => ({ title: 'x', url: u })), { title: 'ok', url: 'https://bsf.gov.in', issuingAuthority: 'BSF' }, { title: 'alt', sourceUrl: 'https://ssc.gov.in' }] });
  assert(ds.length === EVIL.length + 2 && ds.slice(0, EVIL.length).every((s) => s.href === null) && ds[EVIL.length].href === 'https://bsf.gov.in' && ds[EVIL.length + 1].href === 'https://ssc.gov.in', 'docSources does not gate URLs');
  await fires(() => {
    const B = loadView({ [VIEW]: swap(read(VIEW), 'href: isSafeUrl(raw) ? raw : null,', 'href: raw || null,') });
    const x = B.docSources({ officialSources: [{ title: 'x', url: 'javascript:alert(1)' }] });
    assert(x[0].href === null, 'unsafe kept as link');
  }, 'docSources links an unsafe URL');

  // every href in the Knowledge UI is a known-safe value
  const ALLOWED_HREF = [
    /^docHref\([\w.?]+\)$/, /^docHref\(supersededLive\)$/, /^writeHref\(\{[^}]*\}\)$/, /^modulesHref\(/, /^KNOWLEDGE_ROUTES\.\w+$/, /^backHref$/, /^openHref$/, /^addCycleHref$/, /^studentUrl$/,
    /^s\.href$/, /^r\.source_url\.trim\(\)$/,
  ];
  const hrefRule = (files) => {
    const bad = [];
    for (const [f, src] of files) {
      const c = code(src);
      for (const e of hrefExprs(c)) {
        if (!ALLOWED_HREF.some((re) => re.test(e))) bad.push(`${f}: href={${e}}`);
        if (e === 's.href' && !/const sources = docSources\(payload\)/.test(c)) bad.push(`${f}: s.href not from docSources`);
        if (e === 'r.source_url.trim()' && !/\{isSafeUrl\(r\.source_url\) \? \(\s*<a href=\{r\.source_url\.trim\(\)\}/.test(c)) bad.push(`${f}: registry URL not gated by isSafeUrl`);
      }
      for (const m of c.matchAll(/href="([^"]*)"/g)) if (!/^\/admin\//.test(m[1])) bad.push(`${f}: href="${m[1]}"`);
    }
    assert(bad.length === 0, bad.join('\n        '));
  };
  const files = UI_FILES.map((f) => [f, read(f)]);
  hrefRule(files);
  await fires(() => hrefRule(files.map(([f, s]) => [f, f === DOC ? swap(s, '<a href={s.href} target="_blank"', '<a href={s.rawUrl} target="_blank"') : s])), 'a raw payload URL as href');
  await fires(() => hrefRule(files.map(([f, s]) => [f, f === DOC ? swap(s, '{isSafeUrl(r.source_url) ? (', '{r.source_url ? (') : s])), 'registry URL without isSafeUrl');

  // the student renderer and the other source lists use the shared rule
  const r = read(RENDERER);
  assert(/import \{ isSafeUrl \} from "@\/lib\/content\/safe-url";/.test(r) && !/const SAFE_PROTOCOLS/.test(r), 'renderer keeps its own URL rule');
  assert(/\{isSafeUrl\(src\.sourceUrl\) && \(/.test(read('components/exams/exam-official-sources.tsx')), 'exam-official-sources links without isSafeUrl');
  assert(/sources\.filter\(\(s\) => isSafeUrl\(s\.sourceUrl\)\)\.map/.test(read('components/exams/exam-home.tsx')), 'exam-home links without isSafeUrl');
  return `${EVIL.length} hostile URLs × renderer / reader / docSources; ${UI_FILES.length} UI files scanned`;
});

// ================================================================ K-03
test('K-03 review markdown via ExamMdxArticleRenderer only (no raw HTML, no raw markdown on screen)', async () => {
  const L = loader(STUBS);
  const { ExamMdxArticleRenderer } = L(RENDERER);
  const V = L(VIEW);
  const sec = V.docSections({ contentSections: [{ heading: 'Introduction', bodyMarkdown: 'The **Border Security Force** <script>alert(1)</script> <img src=x onerror=alert(1)>', calloutNotes: [{ variant: 'INFO', title: 'Conducting authority', body: 'BSF *recruits*.' }] }] })[0];
  const html = renderToStaticMarkup(h(ExamMdxArticleRenderer, { content: V.sectionMarkdown(sec) }));
  assert(/<strong[^>]*>Border Security Force<\/strong>/.test(html) && !html.includes('**Border'), 'bold markdown not rendered (raw ** on screen)');
  assert(!/<(script|img|iframe|svg[^>]*onload)\b/i.test(html.replace(/<svg[^>]*class="lucide[\s\S]*?<\/svg>/g, '')) && !/<[^>]+\son\w+=/i.test(html), 'raw HTML reached the page');
  assert(html.includes('&lt;script&gt;'), 'raw HTML not shown as inert text');
  const rule = (docSrc, files) => {
    const c = code(docSrc);
    assert(/import \{ ExamMdxArticleRenderer \} from "@\/components\/exams\/exam-mdx-article-renderer";/.test(docSrc), 'document does not use the student renderer');
    assert(/<ExamMdxArticleRenderer content=\{sectionMarkdown\(s\)\} \/>/.test(c), 'content sections not rendered by ExamMdxArticleRenderer');
    assert(!/\{s\.body\}|\{sec\.bodyMarkdown\}|\{s\.bodyMarkdown\}/.test(c), 'raw markdown printed as text');
    for (const [f, s] of files) assert(!/dangerouslySetInnerHTML/.test(s), `${f}: dangerouslySetInnerHTML`);
  };
  const files = UI_FILES.map((f) => [f, read(f)]);
  rule(read(DOC), files);
  await fires(() => rule(swap(read(DOC), '<ExamMdxArticleRenderer content={sectionMarkdown(s)} />', '<p>{s.body}</p>'), files), 'raw markdown');
  await fires(() => rule(read(DOC), files.map(([f, s]) => [f, f === HISTORY ? s + '\nconst X = () => <div dangerouslySetInnerHTML={{ __html: "x" }} />;' : s])), 'raw HTML');
  return 'bold rendered, script / img dropped';
});

// ================================================================ K-04
test('K-04 bug "Official Sources (0)": the Sources tab counts the document\'s own sources', async () => {
  const V = loadView();
  const payload = { officialSources: Array.from({ length: 7 }, (_, i) => ({ title: `S${i}`, url: `https://bsf.gov.in/${i}` })) };
  assert(V.docSources(payload).length === 7 && V.docSources({}).length === 0 && V.docSources(null).length === 0, 'docSources count');
  const rule = (src) => {
    const c = code(src);
    assert(/const sources = docSources\(payload\);/.test(c), 'sources from the payload');
    assert(/\{ key: "sources", label: "Sources", count: String\(sources\.length\) \}/.test(c), 'tab count = document sources');
    assert(!/count: String\(detail\.sources\.length\)/.test(c) && !/Official Sources \(/.test(c), 'tab counts the exam registry');
  };
  rule(read(DOC));
  await fires(() => rule(swap(read(DOC), '{ key: "sources", label: "Sources", count: String(sources.length) }', '{ key: "sources", label: "Sources", count: String(detail.sources.length) }')), 'registry count');
  return '7 cited → 7 shown';
});

// ================================================================ K-05
// Frozen copy of the OLD source match (admin-ux-5, exam-knowledge-diff.service.ts compareSources): the regression input
// below makes it report changes for a version compared with itself — the new code must report none.
function oldCompareSources(a, b) {
  const srcsA = a.officialSources || [];
  const srcsB = b.officialSources || [];
  const diffs = [];
  const normUrl = (u) => (u || '').trim().toLowerCase();
  const matchedB = new Set();
  srcsA.forEach((srcA) => {
    const urlA = (srcA.url || srcA.sourceUrl || '').trim();
    const titleA = (srcA.title || '').trim();
    const authA = (srcA.issuingAuthority || srcA.authorityName || '').trim();
    const idxB = srcsB.findIndex((s) => normUrl(s.url || s.sourceUrl) === normUrl(urlA) || (s.title && s.title.trim().toLowerCase() === titleA.toLowerCase()));
    if (idxB === -1) diffs.push('REMOVED');
    else {
      matchedB.add(idxB);
      const srcB = srcsB[idxB];
      if (urlA !== (srcB.url || '').trim() || titleA !== (srcB.title || '').trim() || authA !== (srcB.issuingAuthority || '').trim()) diffs.push('CHANGED');
    }
  });
  srcsB.forEach((_, i) => {
    if (!matchedB.has(i)) diffs.push('ADDED');
  });
  return diffs;
}
const V1 = {
  structured_payload: {
    officialSources: [
      { title: 'The Border Security Force Act, 1968', url: 'https://mha.gov.in/act.pdf', issuingAuthority: 'Government of India' },
      { title: 'BSF official website', url: 'https://bsf.gov.in', issuingAuthority: 'BSF' },
      { title: 'BSF recruitment notice', url: 'https://bsf.gov.in', issuingAuthority: 'BSF' },
      { title: 'BSF recruitment portal', url: 'https://rectt.bsf.gov.in', issuingAuthority: 'BSF' },
      { title: 'Pay matrix', url: '', issuingAuthority: 'DoE' },
      { title: 'Medical standards', url: '', issuingAuthority: 'MHA' },
      { title: 'BSF recruitment portal', url: 'https://rectt.bsf.gov.in', issuingAuthority: 'BSF' },
    ],
  },
};
test('K-05 bug "compare v1 with v1 reports changes": sources matched once each (fails on the old algorithm)', async () => {
  const before = oldCompareSources(V1.structured_payload, V1.structured_payload);
  assert(before.length > 0, 'regression input does not reproduce the old bug');
  const rule = (src) => {
    const { ExamKnowledgeDiffService } = loader({}, { [DIFF]: src })(DIFF);
    const self = ExamKnowledgeDiffService.compareVersions(V1, V1);
    assert(self.sourceChanges.length === 0, `v1 vs v1: ${self.sourceChanges.length} source changes (${self.sourceChanges.map((c) => c.changeType).join(',')})`);
    const reordered = { structured_payload: { officialSources: [...V1.structured_payload.officialSources].reverse() } };
    assert(ExamKnowledgeDiffService.compareVersions(V1, reordered).sourceChanges.length === 0, 'reordering reported as changes');
    const v2 = { structured_payload: { officialSources: [...V1.structured_payload.officialSources, { title: 'Corrigendum', url: 'https://bsf.gov.in/corr.pdf', issuingAuthority: 'BSF' }] } };
    const add = ExamKnowledgeDiffService.compareVersions(V1, v2).sourceChanges;
    assert(add.length === 1 && add[0].changeType === 'ADDED', `one added source: ${add.map((c) => c.changeType)}`);
    const v3 = { structured_payload: { officialSources: V1.structured_payload.officialSources.map((s, i) => (i === 1 ? { ...s, issuingAuthority: 'Border Security Force' } : s)) } };
    const ch = ExamKnowledgeDiffService.compareVersions(V1, v3).sourceChanges;
    assert(ch.length === 1 && ch[0].changeType === 'CHANGED', `one changed source: ${ch.map((c) => c.changeType)}`);
  };
  const src = read(DIFF);
  rule(src);
  await fires(() => rule(swap(src, '(s, i) => !matchedB.has(i) && same(srcA, s)', '(s, i) => same(srcA, s)')), 'a source matched twice');
  return `old algorithm: ${before.length} false changes; new: 0`;
});

// ================================================================ K-06
test('K-06 bug "empty Canonical Slug / code as title": slug from canonical_slug; title never the module code', async () => {
  const V = loadView();
  assert(V.docSlug({ canonical_slug: 'bsf-constable-overview' }) === 'bsf-constable-overview' && V.docSlug({ canonical_slug: '' }) === null && V.docSlug(null) === null, 'docSlug');
  assert(V.docTitle('  BSF overview ', 'Exam Overview & Conducting Authority') === 'BSF overview' && V.docTitle(null, 'Exam Overview & Conducting Authority') === 'Exam Overview & Conducting Authority' && V.docTitle(undefined, null) === 'Exam guide', 'docTitle');
  const rule = (docSrc, pageSrc) => {
    const c = code(docSrc);
    assert(/const title = payload\?\.metadata\?\.title\?\.trim\(\) \|\| moduleName;/.test(c) && /\{title\}/.test(c), 'header title = payload title → module name');
    assert(/const slug = docSlug\(d\);/.test(c) && !/document\?\.slug|d\.slug\b/.test(c), 'slug from canonical_slug');
    assert(!/d\.module_key\}|\{d\.module_key|document\?\.module_key\}/.test(c), 'module code shown');
    assert(/moduleName=\{docTitle\(null, registryName\)\}/.test(code(pageSrc)), 'page passes the registry name');
  };
  const pageSrc = read('app/(site)/admin/knowledge/[id]/page.tsx');
  rule(read(DOC), pageSrc);
  await fires(() => rule(swap(read(DOC), 'const slug = docSlug(d);', 'const slug = (d as any).slug;'), pageSrc), 'slug read from .slug');
  await fires(() => rule(swap(read(DOC), 'const title = payload?.metadata?.title?.trim() || moduleName;', 'const title = payload?.metadata?.title?.trim() || d.module_key;'), pageSrc), 'module code as title');
  return 'ok';
});

// ================================================================ K-07
test('K-07 India-time dates ("13 Dec, 08:21"), no locale-less toLocale* in the Knowledge UI', async () => {
  const rule = (src) => {
    const V = loadView({ [VIEW]: src });
    assert(V.istDateTime('2026-12-13T02:51:00Z') === '13 Dec, 08:21', `istDateTime ${V.istDateTime('2026-12-13T02:51:00Z')}`);
    assert(V.istDateTime('2026-12-12T18:35:00Z') === '13 Dec, 00:05', `just after midnight IST: ${V.istDateTime('2026-12-12T18:35:00Z')}`);
    assert(V.istDay('2026-12-13T02:51:00Z') === '13 Dec' && V.istDayYear('2026-12-13T02:51:00Z') === '13 Dec 2026' && V.istDateTime(null) === '—', 'istDay');
  };
  rule(read(VIEW));
  await fires(() => rule(read(VIEW).replace('const IST = "Asia/Kolkata";', 'const IST = "UTC";')), 'UTC time');
  const scan = (files) => {
    const bad = files.filter(([, s]) => /toLocale(Date|Time)?String\(\s*(\)|\[\])/.test(code(s)) || /\/\d{4}/.test('')).map(([f]) => f);
    assert(bad.length === 0, `locale-less dates: ${bad.join(', ')}`);
  };
  const files = UI_FILES.map((f) => [f, read(f)]);
  scan(files);
  await fires(() => scan([[HISTORY, read(HISTORY) + '\nconst d = new Date().toLocaleDateString();']]), 'toLocaleDateString()');
  return 'ok';
});

// ================================================================ K-08
const SERVICE_PIN = 'e8cb1ec561fab3c8';
const CALLS = {
  getDocumentDetailAction: 'AdminExamKnowledgeService.getDocumentDetail(versionId)',
  compareDocVersionsAction: 'AdminExamKnowledgeService.compareDocVersions(params)',
  updateDocVersionReviewStatusAction: 'AdminExamKnowledgeService.updateDocVersionReviewStatus({\n      versionId: params.versionId,\n      newStatus: params.newStatus,\n      feedback: params.feedback,\n      userId: userId || undefined,\n    })',
  requestChangesExamDocVersionAction: 'AdminExamKnowledgeService.requestChangesExamDocVersion({',
  compileExamDocVersionAction: 'AdminExamKnowledgeService.compileExamDocVersion(versionId)',
  publishExamDocVersionAction: 'AdminExamKnowledgeService.publishExamDocVersion({\n      versionId,\n      userId: userId || undefined,\n    })',
  createRevisionDraftAction: 'AdminExamKnowledgeService.createRevisionDraft({',
  discardDraftVersionAction: 'AdminExamKnowledgeService.discardDraftVersion(versionId)',
  updateDraftPayloadAction: 'AdminExamKnowledgeService.updateDraftPayload({',
  submitDraftForReviewAction: 'AdminExamKnowledgeService.submitDraftForReview({',
};
const actionBody = (src, name) => {
  const i = src.indexOf(`export async function ${name}(`);
  if (i < 0) return '';
  const j = src.indexOf('\nexport async function ', i + 10);
  return src.slice(i, j < 0 ? undefined : j);
};
test('K-08 status transitions unchanged: the service is byte-identical; every action calls the same service method', async () => {
  const rule = (svc, act) => {
    assert(sha(svc) === SERVICE_PIN, `the service changed (${sha(svc)} ≠ ${SERVICE_PIN}) — status changes are out of scope`);
    for (const [n, call] of Object.entries(CALLS)) assert(actionBody(act, n).includes(call), `${n} no longer calls ${call.split('(')[0]}`);
  };
  rule(read(SERVICE), read(ACTIONS));
  await fires(() => rule(swap(read(SERVICE), "review_status: 'IN_REVIEW',", "review_status: 'APPROVED',"), read(ACTIONS)), 'submit jumps to APPROVED');
  await fires(() => rule(read(SERVICE), swap(read(ACTIONS), 'AdminExamKnowledgeService.discardDraftVersion(versionId)', 'AdminExamKnowledgeService.publishExamDocVersion({ versionId })')), 'delete calls publish');
  return `${Object.keys(CALLS).length} action → service calls`;
});

// ================================================================ K-09
const KNOWLEDGE_ACTIONS = ['getAdminExamKnowledgeDashboardAction', 'getExamsAndCyclesAction', 'getExamWorkspaceAction', 'getDraftsListAction', 'getDocumentDetailAction', 'getDocumentVersionHistoryAction', 'compareDocVersionsAction', 'updateDocVersionReviewStatusAction', 'requestChangesExamDocVersionAction', 'compileExamDocVersionAction', 'publishExamDocVersionAction', 'createRevisionDraftAction', 'verifyExamSourceAction', 'verifyExamClaimAction', 'discardDraftVersionAction', 'updateDraftPayloadAction', 'submitDraftForReviewAction', 'saveKnowledgeReviewCheckAction', 'approveExamDocVersionAction'];
test('K-09 guards unchanged: every action guards first (staff allowed); every Knowledge page calls requireAdminPage first', async () => {
  const actRule = (act) => {
    for (const n of KNOWLEDGE_ACTIONS) {
      const b = actionBody(act, n);
      assert(b, `${n} missing`);
      const firstStmt = b.slice(b.indexOf('{', b.indexOf(')')) + 1).trim().split('\n')[0];
      const g = /^const __auth\d* = await guardAdminAction\(\{ permission: ("[a-z_.]+"|\[(?:"[a-z_.]+"(?:, )?)+\]) \}\);$/.exec(firstStmt);
      assert(g, `${n}: first statement is not the guard (${firstStmt})`);
      assert(staffMay(g[1]), `${n}: staff no longer allowed (${g[1]})`);
    }
    const imp = read('actions/exam-knowledge-import.actions.ts');
    const pr = read('actions/exam-knowledge-prompt.actions.ts');
    assert(/const authCheck = await guardAdminAction\(\{ permission: "knowledge\.edit" \}\);/.test(imp) && /const authCheck = await guardAdminAction\(\{ permission: "knowledge\.edit" \}\);/.test(pr) && STAFF.includes('knowledge.edit'), 'import / prompt actions guard');
  };
  actRule(read(ACTIONS));
  await fires(() => actRule(swap(read(ACTIONS), '  const __auth14 = await guardAdminAction({ permission: "knowledge.edit" });\n  if (!__auth14.ok) return __auth14;\n', '')), 'delete without guard');
  await fires(() => actRule(swap(read(ACTIONS), '  const __auth7 = await guardAdminAction({ permission: "knowledge.review" });', '  const __auth7 = await guardAdminAction({ permission: "lessons.edit" });')), 'an action made admin-only');
  const pageRule = (get) => {
    for (const [p, route] of Object.entries(PAGES)) {
      const src = code(get(p));
      const body = src.slice(src.indexOf('export default async function'));
      const firstAwait = (body.match(/await [^;]+;/) || [''])[0];
      const g = /^await requireAdminPage\(\{ permission: ("[a-z_.]+"), path: "([^"]+)" \}\);$/.exec(firstAwait);
      assert(g && g[2] === route, `${p}: first await is ${firstAwait}`);
      assert(staffMay(g[1]), `${p}: staff no longer allowed (${g[1]})`);
    }
  };
  pageRule(read);
  await fires(() => pageRule((f) => (f === 'app/(site)/admin/knowledge/[id]/page.tsx' ? read(f).replace('  const ctx = await requireAdminPage({ permission: "knowledge.edit", path: "/admin/knowledge" });\n  const id = cleanId((await params).id);', '  const id = cleanId((await params).id);\n  const ctx = await requireAdminPage({ permission: "knowledge.edit", path: "/admin/knowledge" });') : read(f))), 'data before the guard');
  await fires(() => pageRule((f) => (f === 'app/(site)/admin/knowledge/queue/page.tsx' ? read(f).replace('requireAdminPage({ permission: "knowledge.review", path: "/admin/knowledge/queue" })', 'requireAdminPage({ permission: "lessons.edit", path: "/admin/knowledge/queue" })') : read(f))), 'guard options changed');
  return `${KNOWLEDGE_ACTIONS.length} actions + 2, ${Object.keys(PAGES).length} pages`;
});

// ================================================================ K-10
// ADMIN-SEC-1: the approval rules themselves run in the database (fn_exam_doc_approve) and are proven by
// scripts/test_admin_sec1_knowledge_approve.cjs (offline) and ADMIN-SEC-1-LIVE; here only the action contract.
const SESSION = { ok: true, isAdmin: true, userId: '11111111-1111-4111-8111-111111111111', userEmail: 'reviewer@example.org', role: 'staff' };
async function runAction(actSrc, name, params, guard = SESSION) {
  const state = { calls: [], approve: [], save: [], inserts: [] };
  const stubs = {
    '@/lib/auth/require-admin': { guardAdminAction: async () => guard, toActionFailure: (_n, e) => ({ success: false, error: String(e && e.message) }), sanitizeActionResult: (_n, r) => r },
    'next/cache': { revalidatePath() {} },
    '@/services/admin.service': { AdminService: {} },
    '@/lib/cache/revalidate-public': { revalidatePublicPages() {} },
    '@/services/exam-knowledge/admin-exam-knowledge.service': {
      AdminExamKnowledgeService: new Proxy({}, { get: (_t, k) => async (...a) => { state.calls.push([k, a]); return { success: true }; } }),
    },
    '@/services/exam-knowledge/knowledge-approval.server': {
      approveFromSavedState: async (p) => { state.approve.push(p); return { success: true }; },
      saveReviewChecks: async (p) => { state.save.push(p); return { success: true, checked: 1 }; },
    },
    '@/lib/supabase/server': { createAdminServerSupabaseClient: () => ({ from: (t) => ({ insert: async (row) => { state.inserts.push({ t, row }); return { error: null }; } }) }) },
    '@/types/exam-knowledge': {},
  };
  const A = loader(stubs, { [ACTIONS]: actSrc })(ACTIONS);
  const res = await A[name](params);
  return { res, ...state };
}
const TEN = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10'];
const VER1 = '22222222-2222-4222-8222-222222222222';
const DOC1 = '33333333-3333-4333-8333-333333333333';
test('K-10 Approve decided on the server from saved state: status action refuses APPROVED / PUBLISHED; approve sends only the ids + the session reviewer', async () => {
  const V = loadView();
  assert(V.isCompleteChecklist(TEN) && V.isCompleteChecklist([...TEN].reverse()), '10 known ids');
  for (const bad of [TEN.slice(0, 9), [...TEN.slice(0, 9), 'c9'], [...TEN, 'c11'], [...TEN.slice(0, 9), 'x'], 'c1', null, undefined, {}]) assert(!V.isCompleteChecklist(bad), `accepted ${JSON.stringify(bad)}`);
  const rule = async (src) => {
    for (const st of ['APPROVED', 'PUBLISHED']) {
      const r = await runAction(src, 'updateDocVersionReviewStatusAction', { versionId: VER1, newStatus: st, checklist: { checkedIds: TEN, bulkConfirmed: true } });
      assert(r.res.success === false && r.calls.length === 0 && r.approve.length === 0 && r.inserts.length === 0, `status action moved a version to ${st}`);
    }
    const other = await runAction(src, 'updateDocVersionReviewStatusAction', { versionId: VER1, newStatus: 'IN_REVIEW' });
    assert(other.res.success === true && other.calls.length === 1 && other.calls[0][0] === 'updateDocVersionReviewStatus', 'other statuses changed');
    const forged = { versionId: VER1, documentId: DOC1, checklist: { checkedIds: TEN, bulkConfirmed: true }, actorId: '99999999-9999-4999-8999-999999999999', actorEmail: 'x@example.org', bulkConfirmed: true };
    const ok = await runAction(src, 'approveExamDocVersionAction', forged);
    assert(ok.res.success === true && ok.approve.length === 1 && ok.calls.length === 0 && ok.inserts.length === 0, 'approve did not go through approveFromSavedState only');
    assert(JSON.stringify(ok.approve[0]) === JSON.stringify({ versionId: VER1, documentId: DOC1, actorId: SESSION.userId, actorEmail: SESSION.userEmail }), `approve passed request values ${JSON.stringify(ok.approve[0])}`);
    const denied = await runAction(src, 'approveExamDocVersionAction', forged, { ok: false, success: false, error: 'FORBIDDEN' });
    assert(denied.res.ok === false && denied.approve.length === 0, 'guard bypassed');
  };
  const src = read(ACTIONS);
  await rule(src);
  await fires(() => rule(swap(src, "  if (params.newStatus === 'APPROVED' || params.newStatus === 'PUBLISHED') {", "  if (false) {")), 'status action approves');
  await fires(() => rule(swap(src, '      actorId: userId,\n      actorEmail: userEmail,', '      actorId: (params as any).actorId,\n      actorEmail: userEmail,')), 'reviewer from the request');
  await fires(() => rule(swap(src, '  const __auth18 = await guardAdminAction({ permission: "knowledge.review" });\n  if (!__auth18.ok) return __auth18;\n  const { userId, userEmail } = __auth18;', '  const { userId, userEmail } = { userId: "11111111-1111-4111-8111-111111111111", userEmail: "reviewer@example.org" };')), 'approve without guard');
  return 'APPROVED / PUBLISHED refused on the status action; approve = ids + session reviewer';
});

// ================================================================ K-11
test('K-11 "Mark all 10 as checked…" needs the confirm tick; Approve off until 10/10; every tick saved on the server; approve sends only the ids', async () => {
  const V = loadView();
  assert(V.canBulkCheck(true) === true && V.canBulkCheck(false) === false && V.canBulkCheck('true') === false, 'canBulkCheck');
  const rule = (chk, doc) => {
    const c = code(chk);
    assert(/disabled=\{!canBulkCheck\(tick\)\}/.test(c) && /if \(!canBulkCheck\(tick\)\) return;\s*onChange\(new Set\(CHECKLIST_ITEMS\.map\(\(i\) => i\.id\)\), true\);/.test(c), 'bulk button / handler not tied to the tick');
    assert((c.match(/onChange\(.*, true\);/g) || []).length === 1, 'bulk flag set outside the confirm');
    assert(/I have checked all 10 points myself/.test(c) && /Your name and the time are saved with this review\./.test(c), 'confirm copy');
    assert(/setTick\(false\);\s*setOpen\(true\);/.test(c), 'tick not reset when the confirm opens');
    const d = code(doc);
    assert(/disabled=\{pending \|\| checked\.size !== CHECKLIST_ITEMS\.length\}/.test(d), 'Approve not disabled until 10/10');
    assert(/approveExamDocVersionAction\(\{ versionId: v\.id, documentId: d\.id \}\)/.test(d) && !/updateDocVersionReviewStatusAction/.test(d), 'approve does not send only the ids');
    assert(/onChange=\{\(next, viaBulk\) => saveChecks\(next, viaBulk\)\}/.test(d) && /saveKnowledgeReviewCheckAction\(\{ versionId: v\.id, pointIds: \[\.\.\.pointIds\], checked: on, viaBulk: viaBulk && on \}\)/.test(d), 'ticks not saved on the server');
    assert(/setChecked\(before\);/.test(d), 'a failed save does not put the boxes back');
  };
  rule(read(CHECK), read(DOC));
  await fires(() => rule(swap(read(CHECK), 'disabled={!canBulkCheck(tick)}', 'disabled={false}'), read(DOC)), 'bulk without tick');
  await fires(() => rule(read(CHECK), swap(read(DOC), 'disabled={pending || checked.size !== CHECKLIST_ITEMS.length}', 'disabled={pending}')), 'Approve always on');
  await fires(() => rule(read(CHECK), swap(read(DOC), 'onChange={(next, viaBulk) => saveChecks(next, viaBulk)}', 'onChange={(next) => setChecked(next)}')), 'ticks only in the browser');
  // rendered: the 10 points are real checkboxes, and the bulk opener is a button
  const L = loader(STUBS);
  const { ReviewChecklist } = L(CHECK);
  const html = renderToStaticMarkup(h(ReviewChecklist, { checked: new Set(['c1']), onChange() {}, readOnly: false }));
  assert((html.match(/data-check-item="c\d+"><input type="checkbox"/g) || []).length === 10 && /data-knowledge-checklist="1\/10"/.test(html) && /data-bulk-open=""/.test(html), 'rendered checklist');
  return 'ok';
});

// ================================================================ K-12
test('K-12 never auto-publish: publish only from its confirm; Write only imports drafts', async () => {
  const rule = (doc, write) => {
    const d = code(doc);
    assert((d.match(/publishExamDocVersionAction\(/g) || []).length === 1 && /const publish = \(\) =>\s*run\(async \(\) => \{\s*const res = await publishExamDocVersionAction\(v\.id\);/.test(d), 'publish call');
    assert((d.match(/onClick=\{publish\}/g) || []).length === 1 && /data-publish-confirm=""[\s\S]*onClick=\{publish\}[\s\S]*data-publish-yes=""/.test(d), 'publish not only from its confirm');
    assert(/onClick=\{\(\) => setDialog\("publish"\)\}[^>]*data-doc-primary="PUBLISH"/.test(d), '"Publish…" does not open the confirm');
    const w = code(write);
    assert(!/publishExamDocVersionAction|compileExamDocVersionAction|updateDocVersionReviewStatusAction|submitDraftForReviewAction/.test(w), 'Write changes status');
    assert(/importExamKnowledgeAction\(/.test(w) && /nothing is published/.test(w), 'Write imports drafts only');
  };
  rule(read(DOC), read(WRITE));
  await fires(() => rule(swap(read(DOC), 'onClick={() => setDialog("publish")} disabled={pending} data-doc-primary="PUBLISH"', 'onClick={publish} disabled={pending} data-doc-primary="PUBLISH"'), read(WRITE)), 'publish without confirm');
  await fires(() => rule(read(DOC), read(WRITE) + '\nimport { publishExamDocVersionAction } from "x";'), 'Write publishes');
  return 'ok';
});

// ================================================================ K-13
test('K-13 Queue delete only via ⋯ + confirm, drafts only; no bin button on rows', async () => {
  const V = loadView();
  assert(V.canDeleteDraft('DRAFT', false) && V.canDeleteDraft('AI_GENERATED', false) && !V.canDeleteDraft('IN_REVIEW', false) && !V.canDeleteDraft('APPROVED', false) && !V.canDeleteDraft('DRAFT', true) && !V.canDeleteDraft('PUBLISHED', false), 'canDeleteDraft');
  const rule = (q, m) => {
    const c = code(q);
    assert((c.match(/discardDraftVersionAction\(/g) || []).length === 1 && /const remove = \(\) =>\s*start\(async \(\) => \{[\s\S]*discardDraftVersionAction\(target\.id\)/.test(c), 'delete call');
    assert((c.match(/onClick=\{remove\}/g) || []).length === 1 && /data-queue-delete-confirm=""[\s\S]*onClick=\{remove\}/.test(c), 'delete not only from its confirm');
    assert(/onDelete=\{canDeleteDraft\(r\.reviewStatus, r\.isPublished\) \? \(\) => setConfirm\(r\) : null\}/.test(c), 'delete offered for non-drafts');
    assert(!/Trash2|Trash\b/.test(c), 'a bin icon on the row');
    const mm = code(m);
    assert(/\{onDelete && \(/.test(mm) && /Delete draft…/.test(mm) && /close\(false\);\s*onDelete\(\);/.test(mm), 'menu item only opens the confirm');
  };
  rule(read(QUEUE), read(MENU));
  await fires(() => rule(swap(read(QUEUE), 'onDelete={canDeleteDraft(r.reviewStatus, r.isPublished) ? () => setConfirm(r) : null}', 'onDelete={() => setConfirm(r)}'), read(MENU)), 'delete for every row');
  await fires(() => rule(swap(read(QUEUE), '<QueueRowMenu id={r.id}', '<button onClick={remove}><Trash2 /></button><QueueRowMenu id={r.id}'), read(MENU)), 'bin button');
  return 'ok';
});

// ================================================================ K-14
const CODES = ['CONTROL PLANE', 'CORE_OVERVIEW', 'PROMPT_READY', 'EXTERNAL_IMPORT', 'AI_GENERATED', 'AI_RESPONSE_PENDING', 'Driven by', 'Canonical Slug', 'Immutable Lock', 'Compile MDX', 'Academic Review', 'Review Workbench'];
test('K-14 plain language; hashes only in History; one blue primary per screen state', async () => {
  const words = (files) => {
    const bad = [];
    for (const [f, s] of files) for (const w of CODES) if (code(s).includes(w)) bad.push(`${f}: "${w}"`);
    assert(bad.length === 0, bad.join(', '));
  };
  const files = UI_FILES.map((f) => [f, read(f)]);
  words(files);
  await fires(() => words(files.map(([f, s]) => [f, f === MODULES ? swap(s, '<KnowledgePill kind={r.chip}>{r.label}</KnowledgePill>', '<KnowledgePill kind={r.chip}>{r.label} PROMPT_READY</KnowledgePill>') : s])), 'a status code on screen');
  const hashes = (fs2) => {
    const bad = fs2.filter(([f, s]) => f !== HISTORY && /\{\s*[\w.?]*(?:Hash|_hash)\s*\}|_hash\}|Hash\}/.test(code(s).replace(/\[[^\]]*\]/g, ''))).map(([f]) => f);
    assert(bad.length === 0, `hash shown outside History: ${bad.join(', ')}`);
    assert(/v\.sourceSpecHash/.test(code(read(HISTORY))), 'History keeps the audit hashes');
  };
  hashes(files);
  await fires(() => hashes(files.map(([f, s]) => [f, f === DOC ? swap(s, '<StepBar stage={stage} />', '<StepBar stage={stage} /><p>{v.source_spec_hash}</p>') : s])), 'hash in the header');
  // one primary: document — exactly one btnPrimary per next-action block; Modules / Queue none; Write mutually exclusive
  const primaries = (doc, write, others) => {
    const d = code(doc);
    for (const a of ['SUBMIT', 'APPROVE', 'BUILD_PREVIEW', 'PUBLISH', 'NEW_REVISION']) {
      const i = d.indexOf(`{primary === "${a}" && (`);
      assert(i >= 0, `no block for ${a}`);
      const j = d.indexOf('{primary === "', i + 10);
      const block = d.slice(i, j < 0 ? d.indexOf('<StepBar', i) : j);
      assert((block.match(/className=\{btnPrimary\}/g) || []).length === 1, `${a}: ${(block.match(/btnPrimary/g) || []).length} primaries`);
    }
    for (const [f, s] of others) assert(!/btnPrimary/.test(code(s)), `${f}: a blue primary (the design has none)`);
    const w = code(write);
    const copyExpr = (w.match(/className=\{([^}]*)\} onClick=\{copy\}/) || [])[1];
    const checkExpr = (w.match(/className=\{([^}]*)\}\s*disabled=\{!answer\.trim\(\)/) || [])[1];
    assert(copyExpr && checkExpr && /href=\{docHref\(saved\.versionId\)\} className=\{cn\(btnPrimary/.test(w), 'Write buttons');
    for (const answerFirst of [false, true]) {
      for (const saved of [false, true]) {
        const ev = (e) => Function('answerFirst', 'saved', 'btnPrimary', 'btnSecondary', `return ${e};`)(answerFirst, saved, 'P', 'S');
        const n = (ev(copyExpr) === 'P') + (ev(checkExpr) === 'P') + (saved ? 1 : 0);
        assert(n === 1, `Write (answerFirst=${answerFirst}, saved=${saved}): ${n} primaries`);
      }
    }
  };
  const others = [[MODULES, read(MODULES)], [QUEUE, read(QUEUE)]];
  primaries(read(DOC), read(WRITE), others);
  await fires(() => primaries(read(DOC), swap(read(WRITE), 'className={answerFirst || saved ? btnSecondary : btnPrimary} onClick={copy}', 'className={answerFirst ? btnSecondary : btnPrimary} onClick={copy}'), others), 'two primaries after save');
  await fires(() => primaries(swap(read(DOC), 'className={btnSecondary} onClick={() => setDialog("changes")}', 'className={btnPrimary} onClick={() => setDialog("changes")}'), read(WRITE), others), 'two primaries in review');
  return 'ok';
});

// ================================================================ K-15
test('K-15 nav: Knowledge under Exams (not an Exams tab); old URLs and ?tab= deep links map to the new pages', async () => {
  const navRule = (nav, redir) => {
    const exams = /id: "exams",[\s\S]*?\n  \},\n/.exec(nav);
    assert(exams, 'Exams group');
    const g = exams[0];
    assert(/\{ label: "Syllabus", href: "\/admin\/syllabus"[^\n]*\n(?:\s*\/\/[^\n]*\n)*\s*\{ label: "Knowledge", href: "\/admin\/knowledge", icon: "library", permission: "knowledge\.edit" \},/.test(g) && STAFF.includes('knowledge.edit'), 'Knowledge item after Syllabus (staff)');
    assert(!/href: "\/admin\/exams\/knowledge"/.test(g), 'Knowledge still an Exams tab');
    // RBAC-FIX R-A: ADMIN_ONLY_ROUTES → ROUTE_PERMISSIONS; every Knowledge route keeps a Staff-preset key
    const routes = [...nav.slice(nav.indexOf('export const ROUTE_PERMISSIONS')).matchAll(/\["(\/admin\/(?:exams\/)?knowledge[^"]*)", "([a-z_.]+)"\]/g)];
    assert(routes.length >= 5 && routes.every((r) => STAFF.includes(r[2])), 'Knowledge became admin-only');
    assert(/\{ from: "\/admin\/exam-knowledge", to: "\/admin\/knowledge" \}/.test(redir), 'old alias');
  };
  navRule(read('lib/admin/nav.ts'), read('lib/admin/nav-redirects.ts'));
  await fires(() => navRule(swap(read('lib/admin/nav.ts'), '["/admin/knowledge/queue", "knowledge.review"]', '["/admin/knowledge/queue", "lessons.edit"]'), read('lib/admin/nav-redirects.ts')), 'a Knowledge route made admin-only');
  await fires(() => navRule(swap(read('lib/admin/nav.ts'), '{ label: "Cycles", href: "/admin/exams/cycles", permission: "exams.edit" },', '{ label: "Knowledge", href: "/admin/exams/knowledge", permission: "knowledge.edit" },\n          { label: "Cycles", href: "/admin/exams/cycles", permission: "exams.edit" },'), read('lib/admin/nav-redirects.ts')), 'Knowledge back in the tab row');
  const E = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const C = '11111111-2222-4333-8444-555555555555';
  const VID = '99999999-8888-4777-8666-555555555555';
  const cases = [
    [{}, '/admin/knowledge'],
    [{ examId: E }, `/admin/knowledge?examId=${E}`],
    [{ examId: E, cycleId: C, tab: 'EXAMS' }, `/admin/knowledge?examId=${E}&cycleId=${C}`],
    [{ tab: 'DASHBOARD' }, '/admin/knowledge'],
    [{ tab: 'AUTHORING', examId: E, cycleId: C, moduleKey: 'ELIGIBILITY' }, `/admin/knowledge/write?examId=${E}&cycleId=${C}&moduleKey=ELIGIBILITY`],
    [{ tab: 'AUTHORING', mode: 'EDIT', versionId: VID }, `/admin/knowledge/${VID}`],
    [{ tab: 'REVIEW', versionId: VID }, `/admin/knowledge/${VID}`],
    [{ tab: 'review', versionId: VID }, `/admin/knowledge/${VID}`],
    [{ tab: 'DRAFTS' }, '/admin/knowledge/queue'],
    [{ tab: 'REVIEW' }, '/admin/knowledge/queue'],
    [{ examId: E, moduleKey: 'EXAM_OVERVIEW' }, `/admin/knowledge/write?examId=${E}&moduleKey=EXAM_OVERVIEW`],
    [{ examId: 'javascript:alert(1)', tab: 'REVIEW', versionId: '../../x' }, '/admin/knowledge/queue'],
    [{ examId: ['//evil.example', E] }, '/admin/knowledge'],
    [{ tab: 'AUTHORING', moduleKey: 'x"><script>' }, '/admin/knowledge/write'],
  ];
  const mapRule = (src) => {
    const V = loadView({ [VIEW]: src });
    for (const [q, want] of cases) assert(V.legacyKnowledgeTarget(q) === want, `${JSON.stringify(q)} → ${V.legacyKnowledgeTarget(q)} (want ${want})`);
    for (const [q] of cases) assert(V.legacyKnowledgeTarget(q).startsWith('/admin/knowledge'), 'left Knowledge');
  };
  mapRule(read(VIEW));
  await fires(() => mapRule(swap(read(VIEW), 'if (tab === "DRAFTS" || tab === "REVIEW") return KNOWLEDGE_ROUTES.queue;', '')), 'DRAFTS deep link lost');
  await fires(() => mapRule(swap(read(VIEW), 'const UUIDISH = /^[0-9a-f-]{8,64}$/i;', 'const UUIDISH = /^.+$/;')), 'unclean ids carried');
  const old = code(read('app/(site)/admin/exams/knowledge/page.tsx'));
  assert(/await requireAdminPage\(\{ permission: "knowledge\.edit", path: "\/admin\/exams\/knowledge" \}\);\s*const params = searchParams \? await searchParams : \{\};\s*redirect\(legacyKnowledgeTarget\(params\)\);/.test(old), 'old page: guard, then redirect');
  return `${cases.length} old URLs`;
});

// ================================================================ K-16
test('K-16 "Needs a cycle" + Add cycle; step bar; one next action per stage; mockup labels', async () => {
  const V = loadView();
  const m = (o) => V.moduleRow({ moduleKey: 'IMPORTANT_DATES', title: 'Important Dates', isCycleSpecific: true, applicability: 'APPLICABLE', status: 'NOT_STARTED', ...o });
  const nc = m({ applicability: 'REQUIRES_CYCLE', status: 'BLOCKED' });
  assert(nc.label === 'Needs a cycle' && nc.action === 'addCycle' && nc.appliesTo === 'One cycle' && nc.kind === 'needsCycle', `needs cycle ${JSON.stringify(nc)}`);
  assert(m({ status: 'PUBLISHED', versionNumber: 1, versionId: 'v' }).label === 'Published v1' && m({ status: 'PUBLISHED', versionId: 'v' }).action === 'open', 'published row');
  assert(m({ status: 'PROMPT_READY' }).label === 'Not started' && m({ status: 'PROMPT_READY' }).action === 'write', 'not started row');
  assert(m({ status: 'IN_REVIEW', versionId: 'v' }).label === 'In review' && m({ status: 'COMPILED', versionId: 'v' }).label === 'Ready to publish', 'progress rows');
  const st = (rs, pub, mdx) => V.docStage({ review_status: rs, is_published: pub, compiled_mdx: mdx });
  assert(st('AI_GENERATED') === 'DRAFT' && st('DRAFT') === 'DRAFT' && st('IN_REVIEW') === 'REVIEW' && st('APPROVED') === 'APPROVED' && st('APPROVED', false, 'x') === 'PREVIEW_BUILT' && st('PUBLISHED', true) === 'PUBLISHED', 'docStage');
  assert(V.nextAction('DRAFT') === 'SUBMIT' && V.nextAction('REVIEW') === 'APPROVE' && V.nextAction('APPROVED') === 'BUILD_PREVIEW' && V.nextAction('PREVIEW_BUILT') === 'PUBLISH' && V.nextAction('PUBLISHED') === 'NEW_REVISION' && V.nextAction('PUBLISHED', { isCurrentPublished: false }) === null, 'nextAction');
  assert(JSON.stringify(V.stepBar('REVIEW').map((s) => s.state)) === JSON.stringify(['done', 'current', 'todo', 'todo', 'todo']) && V.stepBar('PUBLISHED').every((s) => s.state === 'done'), 'stepBar');
  assert(JSON.stringify(V.STEPS) === JSON.stringify(['Draft', 'Review', 'Approved', 'Preview built', 'Published']), 'step labels');
  assert(V.ACTION_LABEL.BUILD_PREVIEW === 'Build preview' && V.ACTION_LABEL.PUBLISH === 'Publish…' && V.ACTION_LABEL.SUBMIT === 'Submit for review', 'action labels');
  const mod = code(read(MODULES));
  assert(/href=\{addCycleHref\}[^>]*data-module-action="add-cycle"/.test(mod) && /`\/admin\/exams\/cycles\?category=\$\{encodeURIComponent\(examSlug\)\}`/.test(mod), 'Add cycle link');
  const doc = code(read(DOC));
  for (const l of ['"Checklist"', '"Student preview"', '"Sources"', '"History"']) assert(doc.includes(`label: ${l}`), `tab ${l}`);
  assert(/label="Knowledge"/.test(code(read(`${UI_DIR}/knowledge-ui.tsx`))) && /label: "Modules"[\s\S]*label: "Write"[\s\S]*label: "Queue"/.test(code(read(`${UI_DIR}/knowledge-ui.tsx`))), 'Modules · Write · Queue');
  // rendered step bar + modules row
  const L = loader(STUBS);
  const ui = L(`${UI_DIR}/knowledge-ui.tsx`);
  const bar = renderToStaticMarkup(h(ui.StepBar, { stage: 'REVIEW' }));
  assert(/aria-current="step"/.test(bar) && (bar.match(/data-step-state="done"/g) || []).length === 1, 'rendered step bar');
  await fires(() => {
    const B = loadView({ [VIEW]: swap(read(VIEW), 'if (m.applicability === "REQUIRES_CYCLE") return { ...base, kind: "needsCycle", label: "Needs a cycle"', 'if (m.applicability === "REQUIRES_CYCLE") return { ...base, kind: "needsCycle", label: "Blocked"') });
    assert(B.moduleRow({ moduleKey: 'X', title: 'X', isCycleSpecific: true, applicability: 'REQUIRES_CYCLE', status: 'BLOCKED' }).label === 'Needs a cycle', 'label');
  }, '"Blocked" label');
  return 'ok';
});

// ================================================================ K-17
// KNOWLEDGE-SANITIZER-PERF (owner, 2026-12-17): the importer, scanner and sanitiser pins moved to the linear versions; gate
// KNOWLEDGE-SANITIZER-PERF runs them next to the versions pinned before (e6d4fe48…, 94436c52…, 5f6d8964…): same output
const UNTOUCHED = {
  'services/exam-knowledge/exam-knowledge-importer.service.ts': 'e28745dfc3f03c63',
  'services/exam-knowledge/exam-knowledge-validator.service.ts': '748069bca0bf7a81',
  'services/mdx-security-scanner.ts': '7a032351d65a0f53',
  'services/ai/ai-citation-sanitizer.ts': 'd2fe0915d439a393',
  'lib/text/next-index.ts': '0522bc1a7667d107',
  // RBAC-FIX R-A: 3f7077f6… → ee7a60b7… and 190d9158… → 2969635e… re-pinned (guard names its permission: allowStaff →
  // knowledge.edit, a Staff-preset key; the one guard line is the whole diff of each file)
  'actions/exam-knowledge-prompt.actions.ts': 'ee7a60b793db6746',
  'actions/exam-knowledge-import.actions.ts': '2969635e042d3d41',
  'services/exam-knowledge/exam-knowledge-prompt-builder.service.ts': '70b6ddfdc69558fe',
};
test('K-17 imported AI content stays untrusted: 5 gates, importer, MDX scanner, citation sanitiser, import / prompt actions byte-identical', async () => {
  const rule = (get) => {
    for (const [f, pin] of Object.entries(UNTOUCHED)) assert(sha(get(f)) === pin, `${f} changed (${sha(get(f))} ≠ ${pin})`);
    const imp = get('services/exam-knowledge/exam-knowledge-importer.service.ts');
    assert(/ExamKnowledgeValidatorService\.validate\(/.test(imp), 'importer no longer validates');
  };
  rule(read);
  await fires(() => rule((f) => (f === 'services/mdx-security-scanner.ts' ? read(f) + '\n// weakened' : read(f))), 'scanner changed');
  const w = code(read(WRITE));
  assert(/importExamKnowledgeAction\(\{\s*rawInput: answer,[\s\S]*expectedContextHash: contextHash,/.test(w), 'Write sends the raw answer to the server import (all gates server-side)');
  assert(!/JSON\.parse\(|ExamKnowledgeValidatorService/.test(w), 'Write parses / validates on the client instead of the server');
  return `${Object.keys(UNTOUCHED).length} pins`;
});

// ================================================================ K-18
const IMPORTER = 'services/exam-knowledge/exam-knowledge-importer.service.ts';
const VALIDATOR = 'services/exam-knowledge/exam-knowledge-validator.service.ts';
const CAP_LINE = 'export const MAX_PAYLOAD_SIZE = 80000;';
const RAW_LINE = 'export const MAX_RAW_INPUT_SIZE = 90000;';
const cut = (s, from, to) => {
  const a = s.indexOf(from);
  const b = s.indexOf(to, a);
  if (a < 0 || b < 0) throw Object.assign(new Error(`K-18 setup: "${from.slice(0, 60)}" not in the source`), { setup: true });
  return s.slice(0, a) + s.slice(b);
};
const withoutGuard = (s) => cut(s, '    // 0. PAYLOAD-CAP-80K', '    // 1. JSON Extraction');
/** KNOWLEDGE-SANITIZER-PERF: the importer's one other change, the shortcut in front of the code-fence regex, taken back */
const withoutShortcut = (s) => swap(cut(s, '    // KNOWLEDGE-SANITIZER-PERF', '    const match = '), "cleaned.endsWith('\\n```') ? cleaned.match(fenceRegex) : null", 'cleaned.match(fenceRegex)');
const CAP_TARGET = { examId: 'e1', examSlug: 'ssc-cgl', examName: 'SSC CGL', cycleYear: 2026, moduleKey: 'ELIGIBILITY', language: 'en', promptContractVersion: 'v' };
/** a valid guide whose JSON is exactly n characters */
function guideOf(n) {
  const para = 'A candidate must hold a **bachelor degree** from a recognised university. See [the notice](https://ssc.gov.in/n.pdf).\n\n';
  const s = {
    schemaVersion: '1.0.0', documentId: 'd', examSlug: 'ssc-cgl', cycleYear: 2026, moduleKey: 'ELIGIBILITY', language: 'en',
    metadata: { title: 'Eligibility', description: 'Who can apply', lastVerifiedDate: '2026-06-24', authoritativeKeywords: ['age'] },
    structuredData: { dates: [], parameters: {}, tables: [], claims: [] },
    contentSections: Array.from({ length: 8 }, (_, i) => ({ id: `s${i}`, heading: `Who can apply ${i}`, sectionType: 'DETAILED_GUIDE', bodyMarkdown: 'x' })),
    faqs: [],
    officialSources: [{ sourceType: 'OFFICIAL_NOTIFICATION', title: 'Notice', url: 'https://ssc.gov.in/n.pdf', issuingAuthority: 'SSC' }],
    seo: { metaTitle: 'a', metaDescription: 'b', canonicalUrlSlug: 'c' },
  };
  const paraLen = JSON.stringify(para).length - 2;
  const each = Math.floor((n - JSON.stringify(s).length) / 8 / paraLen);
  for (const sec of s.contentSections) sec.bodyMarkdown += para.repeat(each);
  s.contentSections[7].bodyMarkdown += 'y'.repeat(n - JSON.stringify(s).length);
  const j = JSON.stringify(s);
  if (j.length !== n) throw Object.assign(new Error(`K-18 setup: ${j.length} ≠ ${n}`), { setup: true });
  return j;
}
test('K-18 guide ceiling 80,000 (80,001 refused) · raw paste 90,000 (90,001 refused before any cleaning) · all else unchanged', async () => {
  // a) the two additions are the ONLY change to the approved files
  assert(sha(withoutShortcut(withoutGuard(read(IMPORTER)))) === 'b8303735ef0217b1', 'the importer changed beyond the raw-length guard and the fence shortcut');
  const NEXT = 'export interface ValidationContextOptions';
  const oldValidator = cut(cut(read(VALIDATOR), '/** PAYLOAD-CAP-80K (owner', NEXT).replace(NEXT, () => `const MAX_PAYLOAD_SIZE = 64000;\n\n${NEXT}`), '  /**\n   * PAYLOAD-CAP-80K: refuses', '  /**\n   * GATE 1: Schema');
  assert(sha(oldValidator) === 'dc1a68016ded2622', `the validator changed beyond the ceiling and the raw-length rule (${sha(oldValidator)})`);
  // one copy of each number
  for (const f of [IMPORTER, WRITE, 'actions/exam-knowledge-import.actions.ts']) assert(!/\b(64|80|90)[_,]?000\b/.test(code(read(f))), `${f} holds its own copy of the ceiling`);

  // b) behaviour, through the real import pipeline
  const importWith = async (rawInput, overrides = {}) => {
    const L = loader({}, overrides);
    const I = L(IMPORTER).ExamKnowledgeImporterService;
    let cleaned = 0;
    const extract = I.extractJsonFromRaw;
    I.extractJsonFromRaw = function (...a) { cleaned++; return extract.apply(this, a); };
    const t = performance.now();
    const r = await I.importContent({ rawInput, expectedTarget: CAP_TARGET, expectedContextHash: 'h', adminUserId: 'a', prefetchedData: { serverCalculatedContextHash: 'h' } });
    return { r, cleaned, ms: performance.now() - t };
  };
  const rawOf = (n) => { const g = guideOf(80000); return g + ' '.repeat(n - g.length); };
  // the same guide as people paste it: in a code fence, with spaces around it
  const fenced = `  \n\`\`\`json\n${guideOf(80000)}\n\`\`\`\n`.padEnd(90000, ' ');
  assert(fenced.length === 90000, `fenced sample is ${fenced.length}`);
  // hostile: a run of spaces after a citation mark, the cleaner's slow case
  const hostile = `{"a":"[oaicite:1]${' '.repeat(89981)}x"}`;
  assert(hostile.length === 90001, `hostile sample is ${hostile.length}`);
  let note = '';
  const rule = async (o = {}) => {
    const ok = await importWith(guideOf(80000), o);
    assert(ok.r.status === 'IMPORTED' && ok.r.validation.gates.gate1_schema.status === 'PASS', `80,000 refused: ${ok.r.errorMessage}`);
    const over = await importWith(guideOf(80001), o);
    assert(over.r.status === 'REJECTED' && over.r.errorMessage === 'Payload size (80001 chars) exceeds maximum allowed ceiling (80000 chars).' && over.r.validation.summary.blockedGates.join() === 'GATE_1_SCHEMA', `80,001: ${over.r.status} ${over.r.errorMessage}`);
    const raw = await importWith(rawOf(90000), o);
    assert(raw.r.status === 'IMPORTED', `a raw paste of 90,000 was refused: ${raw.r.errorMessage}`);
    const inFence = await importWith(fenced, o);
    assert(inFence.r.status === 'IMPORTED' && inFence.r.validation.gates.gate1_schema.status === 'PASS', `an 80,000 guide in a fence with spaces was refused: ${inFence.r.errorMessage}`);
    const big = await importWith(rawOf(90001), o);
    assert(big.r.status === 'REJECTED' && big.r.errorCode === 'INVALID_SCHEMA' && big.r.errorMessage === 'Raw input size (90001 chars) exceeds maximum allowed ceiling (90000 chars).', `90,001: ${big.r.status} ${big.r.errorMessage}`);
    assert(big.cleaned === 0, '90,001 was cleaned before it was refused');
    const g = big.r.validation.gates;
    assert(g.gate1_schema.status === 'FAIL' && g.gate1_schema.errors[0] === big.r.errorMessage, 'the Format check does not show the reason');
    for (const k of ['gate2_target', 'gate3_security', 'gate4_provenance', 'gate5_domain']) assert(g[k].status === 'WARNING' && /^Not checked/.test(g[k].warnings[0]), `${k} claims a result although it did not run`);
    const bad = await importWith(hostile, o);
    assert(bad.r.status === 'REJECTED' && bad.cleaned === 0 && bad.ms < 1000, `hostile 90,001: ${bad.r.status} after ${bad.ms.toFixed(0)} ms`);
    note = `80,000 in ${ok.ms.toFixed(1)} ms; 90,001 refused in ${big.ms.toFixed(2)} ms, hostile ${bad.ms.toFixed(2)} ms`;
  };
  await rule();
  const result = note;
  // c) negative controls
  const V = read(VALIDATOR);
  const I = read(IMPORTER);
  await fires(() => rule({ [VALIDATOR]: swap(V, CAP_LINE, 'export const MAX_PAYLOAD_SIZE = 64000;') }), 'ceiling still 64,000');
  await fires(() => rule({ [VALIDATOR]: swap(V, CAP_LINE, 'export const MAX_PAYLOAD_SIZE = 80001;') }), 'ceiling one too high');
  await fires(() => rule({ [VALIDATOR]: swap(V, 'rawInput.length <= MAX_RAW_INPUT_SIZE', 'rawInput.length < MAX_RAW_INPUT_SIZE') }), 'raw 90,000 refused');
  await fires(() => rule({ [VALIDATOR]: swap(V, RAW_LINE, 'export const MAX_RAW_INPUT_SIZE = 90001;') }), 'raw ceiling one too high');
  await fires(() => rule({ [IMPORTER]: withoutGuard(I) }), 'no raw-length guard');
  await fires(() => rule({ [IMPORTER]: swap(I, 'const oversized = ', 'this.extractJsonFromRaw(rawInput); const oversized = ') }), 'guard runs after the cleaning');
  return `${result}; 6 controls`;
});

// ================================================================ G-1
test('G-1 registered in the CI offline list', () => {
  assert(/q ADMIN-UX-6 node scripts\/test_admin_ux6_knowledge\.cjs \|\| fail=1/.test(read('.github/workflows/ci-gates.yml')), 'not in ci-gates.yml');
});

(async () => {
  for (const t of pending) await t();
  console.log(`\nADMIN-UX-6 offline: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
