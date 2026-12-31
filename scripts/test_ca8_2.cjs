#!/usr/bin/env node
/**
 * CA-8-2 · Current Affairs › Review (owner-approved mockup "Current Affairs (review-first)", tab "Admin review") —
 * offline gate. No network, no DB. Each rule runs on the real source AND on a broken copy (negative control: it must fire).
 *   C82-01 approve is blocked until all 3 checks are ticked (the REAL approveBlockers; key A ticks them, still blocked by
 *          the other rules); the server refuses a review-screen approval whose record lacks a check
 *   C82-02 the event date is required and never defaults to the feed date (a machine draft starts empty; future /
 *          impossible dates refused); the server refuses a review-screen approval without the confirmed date
 *   C82-03 Tier 4 sources can never be the only source: blocked on screen AND refused by the existing approve (a read
 *          failure refuses too) — before any status change
 *   C82-04 raw feed text is never rendered as HTML: rendered with react-dom/server on the REAL panel, every tag comes out
 *          as text; no dangerouslySetInnerHTML / markdown renderer / innerHTML in the new screen
 *   C82-05 no publish from this screen: the drawer calls only the existing save, submit, approve and archive routes; no
 *          compile / publish route, no publish service anywhere in the screen
 *   C82-06 the EXISTING approve path: no new route under app/api/admin/current-affairs; approve and submit refuse when no
 *          row moved (the article is never set APPROVED with its version still a draft); the review record goes to the
 *          audit row; the studio's approve (no record) is unchanged
 *   C82-07 Edit keeps every mapping: the save payload carries the existing taxonomy / exam / learning / question
 *          mappings; the existing save leaves the article itself out of the duplicate gate (B1: the service passes the
 *          id AND the strict gate adapter honours it — the real gate 5 on a filtering fake; another article still matches)
 *   C82-08 Reject = the existing archive with a required reason (audit reason column), for a waiting story only
 *   C82-09 the queue read: DRAFT / IN_REVIEW only, newest first, machine = no author, source tiers, similar story; a read
 *          that fails is an error (never a list without its warnings); guarded by current_affairs.edit
 *   C82-10 similar story: ±3 days, archived and itself left out, ≥ 3 shared words and ≥ 60 % of the shorter headline
 *   C82-11 route + nav: /admin/current-affairs/review guarded by current_affairs.edit (page + route map + nav tab);
 *          Approve / Reject shown only with current_affairs.publish
 *   C82-12 drawer pattern: StudioDrawer, one-row footer (‹ › Edit Reject Approve & next), Approve shows the shared
 *          spinner / "Approved" only after the server confirmed, keys A R J K never while typing, read-ahead never shown
 *   C82-13 admin-polish.css: the wider drawer rule is in the admin scope and full width on a phone
 */
require('./db/safe-net.cjs'); // SAFE-NET: masked output
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const results = [];
async function test(name, fn) {
  try {
    const note = await fn();
    results.push({ name, ok: true, note });
  } catch (e) {
    results.push({ name, ok: false, note: e && e.message ? e.message : String(e) });
  }
}
function assert(c, m) {
  if (!c) throw new Error(m);
}
async function fires(fn, label) {
  let threw = false;
  try {
    await fn();
  } catch {
    threw = true;
  }
  assert(threw, `negative control did not fire: ${label}`);
}
function swap(src, a, b) {
  assert(src.includes(a), `swap target missing: ${a.slice(0, 90)}`);
  return src.replace(a, b);
}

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
        const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
        if (!cand) throw new Error(`unresolved ${id}`);
        return load(cand);
      }
      return require(id);
    };
    m._compile(js, file);
    return m.exports;
  };
  return load;
}

const F = {
  rules: 'lib/current-affairs/review-rules.ts',
  drawer: 'components/admin/current-affairs/ca-review-drawer.tsx',
  queue: 'components/admin/current-affairs/ca-review-queue.tsx',
  page: 'app/(site)/admin/current-affairs/review/page.tsx',
  service: 'services/admin-current-affairs.service.ts',
  approveRoute: 'app/api/admin/current-affairs/articles/[id]/approve/route.ts',
  archiveRoute: 'app/api/admin/current-affairs/articles/[id]/archive/route.ts',
  nav: 'lib/admin/nav.ts',
  sheet: 'app/(site)/admin/admin-polish.css',
  types: 'types/current-affairs-review.ts',
  panel: 'components/admin/current-affairs/ca-mcq-panel.tsx', // CA-8.4 E-3
  validation: 'services/current-affairs-validation.service.ts',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));
const rules = (src = SRC.rules) => loader({}, { [F.rules]: src })(F.rules);

const NOW = Date.parse('2026-12-30T12:00:00Z');
const goodDraft = () => ({
  headline: 'RBI keeps repo rate at 5.25% in December policy',
  summaryMd: 'The Monetary Policy Committee kept the policy repo rate unchanged at 5.25% in December.',
  keyTakeaways: ['Repo rate unchanged at 5.25%.'],
  importantFacts: [],
  category: 'ECONOMY',
  sources: [{ title: 'Statement', publisher: 'Reserve Bank of India', url: 'https://example.test/rbi', tier: 'TIER_1' }],
});
const ALL = { facts_match_official: true, date_category_right: true, own_words: true };

// ------------------------------------------------------------------------------------------- the service harness
/** a chainable stand-in for the Supabase client: every finished query is answered by `answer({ table, op, ... })` */
function fakeDb(answer) {
  const calls = [];
  const from = (table) => {
    const q = { table, op: 'select', filters: [], payload: null, selected: null, order: [], limit: null };
    const b = {
      select(cols) {
        if (q.op === 'select') q.selected = cols;
        else q.returning = cols;
        return b;
      },
      update(p) { q.op = 'update'; q.payload = p; return b; },
      insert(p) { q.op = 'insert'; q.payload = p; return b; },
      delete() { q.op = 'delete'; return b; },
      eq(c, v) { q.filters.push(['eq', c, v]); return b; },
      neq(c, v) { q.filters.push(['neq', c, v]); return b; },
      in(c, v) { q.filters.push(['in', c, v]); return b; },
      gte(c, v) { q.filters.push(['gte', c, v]); return b; },
      lte(c, v) { q.filters.push(['lte', c, v]); return b; },
      order(c, o) { q.order.push([c, o]); return b; },
      limit(n) { q.limit = n; return b; },
      range() { return b; },
      maybeSingle() { q.single = 'maybe'; return b; },
      single() { q.single = 'one'; return b; },
      then(ok, bad) {
        calls.push(q);
        return Promise.resolve(answer(q)).then(ok, bad);
      },
    };
    return b;
  };
  return { db: { from }, calls };
}
function loadService(answer, { serviceSrc = SRC.service, auth = { ok: true, userId: 'u-1' }, gates } = {}) {
  const { db, calls } = fakeDb(answer);
  const gateCalls = [];
  const stubs = {
    '@/lib/auth/require-admin': { guardAdminAction: async (o) => (calls.push({ guard: o.permission }), auth), requireAdmin: async () => ({ userEmail: 'reviewer@example.test' }) },
    '@/lib/supabase/server': { createAdminServerSupabaseClient: () => db },
    'next/cache': { revalidatePath() {} },
    '@/services/current-affairs-compiler.service': { CurrentAffairsCompilerService: { compileToAst: () => ({ isCompiled: true, compiledAstJson: {} }) } },
    '@/services/current-affairs-import.service': { CurrentAffairsImportService: { importDraft: async () => ({ success: true }) } },
    '@/services/current-affairs-validation.service': {
      CurrentAffairsValidationService: { runAllGates: async (...a) => (gateCalls.push(a), gates || { passed: true, gates: {}, errors: [], checksumSha256: 'c' }) },
    },
  };
  const svc = loader(stubs, { [F.service]: serviceSrc })(F.service);
  return { svc: svc.AdminCurrentAffairsService, calls, gateCalls };
}
const isUpdate = (q, table) => q.op === 'update' && q.table === table;
const audits = (calls) => calls.filter((q) => q.table === 'admin_audit_logs' && q.op === 'insert').map((q) => q.payload);

/** the answers of a normal approve: sources readable, the version moves, the article and audit writes work */
const approveAnswers = ({ tiers = ['TIER_1'], moved = 1, srcError = null } = {}) => (q) => {
  if (q.table === 'current_affairs_sources' && q.op === 'select') return srcError ? { data: null, error: srcError } : { data: tiers.map((tier) => ({ tier })), error: null };
  if (isUpdate(q, 'current_affairs_article_versions')) return { data: Array.from({ length: moved }, () => ({ id: 'v-1' })), error: null };
  return { data: null, error: null };
};

// ------------------------------------------------------------------------------------------------------ rules
async function ruleChecks(src = SRC.rules, svcSrc = SRC.service) {
  const r = rules(src);
  assert(r.CA_REVIEW_CHECKS.length === 3, `${r.CA_REVIEW_CHECKS.length} checks`);
  const labels = r.CA_REVIEW_CHECKS.map((c) => c.label).join(' | ');
  assert(/official source/.test(labels) && /date and category/.test(labels) && /our words/.test(labels), labels);
  const base = { status: 'DRAFT', canApprove: true, eventDate: '2026-12-30', draft: goodDraft(), similar: null, nowMs: NOW };
  assert(r.approveBlockers({ ...base, checks: ALL }).length === 0, `ready story blocked: ${r.approveBlockers({ ...base, checks: ALL }).join(' ')}`);
  for (const id of Object.keys(ALL)) {
    const b = r.approveBlockers({ ...base, checks: { ...ALL, [id]: false } });
    assert(b.includes('Tick your 3 checks.'), `missing ${id} not blocked`);
  }
  assert(r.approveBlockers({ ...base, checks: {} }).includes('Tick your 3 checks.'), 'no checks not blocked');
  assert(!r.canApproveNow({ ...base, checks: { facts_match_official: true, date_category_right: true } }), 'two checks approved');
  // server: a review-screen approval with a check missing is refused before anything is read or written
  const { svc, calls } = loadService(approveAnswers(), { serviceSrc: svcSrc });
  const res = await svc.approveDraft('a-1', 'v-1', { checks: { ...ALL, own_words: false }, eventDateConfirmed: true, via: 'button', screen: 'ca_review' });
  assert(!res.success && /CHECKS_INCOMPLETE/.test(res.error), `server: ${JSON.stringify(res)}`);
  assert(!calls.some((q) => q.op === 'update'), 'server wrote despite a missing check');
  // key A ticks all three, recorded as key_A
  const rec = r.reviewRecord(r.tickAllChecks(), true, 'key_A');
  assert(rec.via === 'key_A' && r.allChecksTicked(rec.checks), 'key A record');
  assert(/const tickAndApprove = \(\) => \{[\s\S]*?const all = tickAllChecks\(\);[\s\S]*?approveBlockers\(\{ status, canApprove, checks: all, eventDate: draft\.eventDate[\s\S]*?\.length > 0\) return;[\s\S]*?sendApproval\(all, "key_A"\)/.test(SRC.drawer), 'key A does not re-check the other blockers');
  return '3 checks; each missing one blocks; server refuses an incomplete record; key A ticks + rechecks';
}

async function ruleEventDate(src = SRC.rules, svcSrc = SRC.service, drawer = SRC.drawer) {
  const r = rules(src);
  assert(r.initialEventDate('2026-12-30', true) === '', 'a machine draft starts with the feed date');
  assert(r.initialEventDate('2026-12-29', false) === '2026-12-29', 'a staff draft loses its date');
  const base = { status: 'DRAFT', canApprove: true, checks: ALL, draft: goodDraft(), similar: null, nowMs: NOW };
  const msg = 'Confirm the event date (it never defaults to the feed date).';
  for (const bad of ['', '2026-12-31x', '2026-02-30', '2027-01-05', '1999-12-31', '30-12-2026']) assert(r.approveBlockers({ ...base, eventDate: bad }).includes(msg), `date "${bad}" accepted`);
  assert(r.isValidEventDate('2026-12-30', NOW) && !r.isValidEventDate('2026-12-31', Date.parse('2026-12-30T18:00:00Z')), 'IST today / tomorrow');
  assert(r.isValidEventDate('2026-12-31', Date.parse('2026-12-30T19:00:00Z')), 'IST day after 18:30 UTC');
  assert(/eventDate: initialEventDate\(String\(a\.newsDate\)\.slice\(0, 10\), isMachine\)/.test(drawer), 'the drawer does not use initialEventDate');
  assert(!/value=\{draft\.eventDate \|\| /.test(drawer) && /value=\{draft\.eventDate\}/.test(drawer), 'the date input falls back to another value');
  const { svc, calls } = loadService(approveAnswers(), { serviceSrc: svcSrc });
  const res = await svc.approveDraft('a-1', 'v-1', { checks: ALL, eventDateConfirmed: false, via: 'button', screen: 'ca_review' });
  assert(!res.success && /CHECKS_INCOMPLETE/.test(res.error) && !calls.some((q) => q.op === 'update'), `server: ${JSON.stringify(res)}`);
  return 'machine draft starts empty; 6 bad dates refused; IST day; server refuses an unconfirmed date';
}

async function ruleTier4(src = SRC.rules, svcSrc = SRC.service) {
  const r = rules(src);
  const base = { status: 'IN_REVIEW', canApprove: true, checks: ALL, eventDate: '2026-12-30', similar: null, nowMs: NOW };
  const t4 = { ...goodDraft(), sources: [{ title: 'Blog', publisher: 'Coaching blog', url: 'https://example.test/blog', tier: 'TIER_4' }] };
  assert(r.approveBlockers({ ...base, draft: t4 }).includes('Tier 4 sources can never be the only source.'), 'Tier 4 only not blocked');
  assert(r.approveBlockers({ ...base, draft: { ...t4, sources: [] } }).length > 0, 'no source not blocked');
  const mixed = { ...t4, sources: [...t4.sources, { title: 'Daily', publisher: 'National daily', url: 'https://example.test/d', tier: 'TIER_3' }] };
  assert(r.approveBlockers({ ...base, draft: mixed }).length === 0, 'Tier 4 + Tier 3 blocked');
  const chip = r.autoChecks(t4, null).find((c) => c.id === 'source_tier');
  assert(chip && !chip.ok && chip.blocking, 'source tier chip not blocking');
  // server: Tier 4 only → refused before the status update; a failed read → refused (never a pass)
  for (const [answers, want] of [[approveAnswers({ tiers: ['TIER_4', 'TIER_4'] }), /TIER4_ONLY/], [approveAnswers({ tiers: [] }), /TIER4_ONLY/], [approveAnswers({ srcError: { code: '08006' } }), /SOURCES_UNREADABLE/]]) {
    const { svc, calls } = loadService(answers, { serviceSrc: svcSrc });
    const res = await svc.approveDraft('a-1', 'v-1');
    assert(!res.success && want.test(res.error), `server: ${JSON.stringify(res)}`);
    assert(!calls.some((q) => q.op === 'update'), 'server moved a Tier-4-only version');
  }
  const ok = loadService(approveAnswers({ tiers: ['TIER_4', 'TIER_2'] }), { serviceSrc: svcSrc });
  assert((await ok.svc.approveDraft('a-1', 'v-1')).success, 'Tier 4 + Tier 2 refused by the server');
  const srcQ = ok.calls.find((q) => q.table === 'current_affairs_sources');
  assert(srcQ && srcQ.filters.some(([o, c, v]) => o === 'eq' && c === 'version_id' && v === 'v-1'), 'the tier read is not for THIS version');
  return 'screen + server (incl. no source and a failed read) block Tier-4-only; mixed passes';
}

function renderPanel(drawerSrc = SRC.drawer) {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const mod = loader({ 'next/navigation': { useRouter: () => ({ refresh() {} }) } }, { [F.drawer]: drawerSrc })(F.drawer);
  const evil = '<img src=x onerror=alert(1)> <b>bold</b> <script>alert(2)</script>';
  const article = {
    id: 'a-1', slug: 's', newsDate: '2026-12-30', category: 'ECONOMY', importanceTier: 'HIGH', status: 'DRAFT',
    activeVersion: { id: 'v-1', versionNumber: 1, status: 'DRAFT', headline: `<i>${evil}</i>`, summaryMd: `line one ${evil}\nline two`, keyTakeaways: [evil], importantFacts: [evil], examRelevanceNotes: {}, sources: [{ id: 's1', title: evil, publisher: `<u>pub</u>`, url: 'javascript:alert(3)', tier: 'TIER_1' }] },
    taxonomyMappings: [], examMappings: [], learningMappings: [], questionMappings: [], versions: [],
  };
  const item = { articleId: 'a-1', versionId: 'v-1', status: 'DRAFT', headline: evil, category: 'ECONOMY', newsDate: '2026-12-30', createdAt: '2026-12-30T06:00:00Z', isMachine: true, feedName: `<b>feed</b>`, sourceTiers: ['TIER_1'], bestTier: 1, tier4Only: false, similar: null, feedback: null };
  return renderToStaticMarkup(React.createElement(mod.FeedItemPanel, { article, item }));
}
async function ruleRawText(drawerSrc = SRC.drawer, queueSrc = SRC.queue) {
  const html = renderPanel(drawerSrc);
  for (const tag of ['<img', '<script', '<b>', '<i>', '<u>', 'href="javascript']) assert(!html.toLowerCase().includes(tag), `rendered as HTML: ${tag}`);
  for (const text of ['&lt;img src=x onerror=alert(1)&gt;', '&lt;script&gt;', '&lt;b&gt;bold&lt;/b&gt;']) assert(html.includes(text), `not shown as text: ${text}`);
  assert(/Feed item \(untrusted, plain text\)/.test(html), 'panel label');
  assert(/link blocked/.test(html), 'an unsafe link was rendered as a link');
  for (const [name, src] of [['drawer', drawerSrc], ['queue', queueSrc]]) {
    const c = code(src);
    assert(!/dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML|createContextualFragment/.test(c), `${name}: an HTML sink`);
    assert(!/react-markdown|MarkdownRenderer|remark|rehype|marked|mdx/i.test(c), `${name}: a markdown renderer`);
  }
  return 'img / script / b / i / u / javascript: rendered as text; no HTML sink or markdown renderer';
}

async function ruleNoPublish(drawerSrc = SRC.drawer, queueSrc = SRC.queue, pageSrc = SRC.page, panelSrc = SRC.panel) {
  for (const [name, src] of [['drawer', drawerSrc], ['queue', queueSrc], ['page', pageSrc]]) {
    const c = code(src);
    assert(!/\/publish\b|\/compile\b|compileAndPublish|compileVersion|qfPublish|qfBulkPublish|publishOneByOne/.test(c), `${name}: a publish / compile call`);
  }
  const urls = [...code(drawerSrc).matchAll(/call\((`[^`]*`|"[^"]*"|[a-zA-Z]+), "(POST|PUT)"/g)].map((m) => `${m[2]} ${m[1]}`);
  const want = ['PUT base', 'POST `${base}/submit`', 'POST `${base}/approve`', 'POST `/api/admin/current-affairs/articles/${encodeURIComponent(id)}/archive`'];
  assert(JSON.stringify(urls) === JSON.stringify(want), `drawer calls: ${urls.join(' | ')}`);
  // CA-8.4 E-3: the question panel inside the drawer calls only its own two routes (GET / POST base, POST base/draft)
  const pc = code(panelSrc);
  assert(!/\/publish\b|\/compile\b|\/approve\b|fetch\(\s*["'`]\/api/.test(pc.replace(/const realCall[\s\S]*?;\n\n/, '')), 'question panel: a publish / compile / approve call');
  const pUrls = [...pc.matchAll(/call\((`[^`]*`|"[^"]*"|[a-zA-Z]+), "(GET|POST|PUT|PATCH|DELETE)"/g)].map((m) => `${m[2]} ${m[1]}`);
  const pWant = ['GET base', 'POST `${base}/draft`', 'POST base'];
  assert(JSON.stringify(pUrls) === JSON.stringify(pWant), `question panel calls: ${pUrls.join(' | ')}`);
  assert(/const base = `\/api\/admin\/current-affairs\/articles\/\$\{encodeURIComponent\(article\.id\)\}\/mcq`;/.test(pc), 'question panel: base is not the mcq route');
  return 'only save, submit, approve, archive (+ the question panel: its own mcq routes); nothing compiles or publishes';
}

const ROUTE_BASELINE = [
  'articles/[id]/approve/route.ts', 'articles/[id]/archive/route.ts', 'articles/[id]/compile/route.ts', 'articles/[id]/diff/route.ts', 'articles/[id]/publish/route.ts',
  'articles/[id]/request-changes/route.ts', 'articles/[id]/revision/route.ts', 'articles/[id]/route.ts', 'articles/[id]/submit/route.ts', 'articles/route.ts', 'import/route.ts',
  'lookup/route.ts', 'quiz/eligibility/route.ts', 'quiz/generate/route.ts', 'quiz/publish/route.ts', 'stats/route.ts', 'sync-status/route.ts', 'validate/route.ts',
  // CA-8.4 E-3 (owner named OK 31 Dec 2026): the story's Daily 10Q question (draft / save; nothing approves or publishes)
  'articles/[id]/mcq/draft/route.ts', 'articles/[id]/mcq/route.ts',
];
function listRoutes() {
  const base = path.join(ROOT, 'app/api/admin/current-affairs');
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(path.relative(base, p).split(path.sep).join('/'));
    }
  };
  walk(base);
  return out.sort();
}
async function ruleExistingPath(svcSrc = SRC.service, routes = listRoutes(), approveRoute = SRC.approveRoute) {
  assert(JSON.stringify(routes) === JSON.stringify([...ROUTE_BASELINE].sort()), `routes changed: ${routes.filter((r) => !ROUTE_BASELINE.includes(r)).join(', ') || 'one removed'}`);
  // approve: 0 rows moved → refused, the article row untouched
  const none = loadService(approveAnswers({ moved: 0 }), { serviceSrc: svcSrc });
  const r0 = await none.svc.approveDraft('a-1', 'v-1');
  assert(!r0.success && /NOT_IN_REVIEW/.test(r0.error), `0 rows: ${JSON.stringify(r0)}`);
  assert(!none.calls.some((q) => isUpdate(q, 'current_affairs_articles')), 'article set APPROVED although no version moved');
  // approve: success, status filter IN_REVIEW, the review record in the audit row
  const ok = loadService(approveAnswers(), { serviceSrc: svcSrc });
  const rec = { checks: ALL, eventDateConfirmed: true, via: 'key_A', screen: 'ca_review' };
  assert((await ok.svc.approveDraft('a-1', 'v-1', rec)).success, 'approve failed');
  const vUp = ok.calls.find((q) => isUpdate(q, 'current_affairs_article_versions'));
  assert(vUp.payload.status === 'APPROVED' && vUp.filters.some(([o, c, v]) => o === 'eq' && c === 'status' && v === 'IN_REVIEW') && vUp.returning, 'approve update filter / returning');
  const a = audits(ok.calls)[0];
  assert(a && a.action_type === 'APPROVE_DRAFT' && a.new_value.review && a.new_value.review.via === 'key_A', `audit: ${JSON.stringify(a)}`);
  assert(ok.calls.some((q) => q.guard === 'current_affairs.publish'), 'approve not guarded by publish');
  // the studio's approve (no record) still works and writes no review key
  const studio = loadService(approveAnswers(), { serviceSrc: svcSrc });
  assert((await studio.svc.approveDraft('a-1', 'v-1')).success && !('review' in audits(studio.calls)[0].new_value), 'studio approve changed');
  // submit: 0 rows → refused
  const sub = loadService((q) => (isUpdate(q, 'current_affairs_article_versions') ? { data: [], error: null } : { data: null, error: null }), { serviceSrc: svcSrc });
  const rs = await sub.svc.submitForReview('a-1', 'v-1');
  assert(!rs.success && /NOT_A_DRAFT/.test(rs.error) && !sub.calls.some((q) => isUpdate(q, 'current_affairs_articles')), `submit 0 rows: ${JSON.stringify(rs)}`);
  // the route passes the parsed record only (unknown keys dropped)
  assert(/const review = body && body\.review !== undefined \? parseReviewRecord\(body\.review\) : null;/.test(approveRoute) && /approveDraft\(id, versionId, review\)/.test(approveRoute), 'approve route does not pass the parsed record');
  return '18 routes (no new one); 0-row approve / submit refused; record audited; studio approve unchanged';
}

async function ruleMappings(src = SRC.rules, svcSrc = SRC.service, valSrc = SRC.validation) {
  const r = rules(src);
  const detail = {
    slug: 'rbi', newsDate: '2026-12-29', importanceTier: 'HIGH', examRelevanceNotes: { 'ssc-cgl': { focus: 'rates' } },
    taxonomyMappings: [{ taxonomyNodeId: 'tax-1', isPrimary: true, relevanceScore: 1 }],
    examMappings: [{ examId: 'e1', relevanceWeight: 'HIGH', isHighYield: true }, { examId: 'e2', relevanceWeight: 'LOW', isHighYield: false }],
    learningMappings: [{ learningDocumentId: 'l1' }], questionMappings: [{ questionId: 'q1', displayOrder: 2 }],
  };
  const edits = { ...goodDraft(), eventDate: '2026-12-30', importanceTier: 'CRITICAL', examWeights: { e2: 'CRITICAL' } };
  const p = r.buildSavePayload(detail, edits);
  assert(p.newsDate === '2026-12-30', 'the save does not carry the confirmed event date');
  assert(p.taxonomyMappings.length === 1 && p.taxonomyMappings[0].taxonomyNodeId === 'tax-1', 'taxonomy mapping lost');
  assert(p.examMappings.length === 2 && p.examMappings[1].relevanceWeight === 'CRITICAL' && p.examMappings[0].relevanceWeight === 'HIGH', 'exam mappings lost / weight not applied');
  assert(p.learningMappings.length === 1 && p.questionMappings.length === 1 && p.examRelevanceNotes['ssc-cgl'], 'learning / question / notes lost');
  assert(r.needsSave(edits, { ...edits }) === false && r.needsSave(edits, { ...edits, eventDate: '2026-12-29' }) === true, 'needsSave');
  // B1: the existing save leaves THIS article out of the duplicate gate
  const { svc, gateCalls } = loadService(() => ({ data: { status: 'DRAFT', version_number: 1 }, error: null }), { serviceSrc: svcSrc });
  await svc.saveDraft('a-77', 'v-1', p);
  assert(gateCalls.length === 1 && gateCalls[0][2] === 'a-77', `runAllGates called with ${JSON.stringify(gateCalls[0] && gateCalls[0].slice(1))}`);
  // B1 needs the gate adapter too: the REAL gate 5 through the REAL strict adapter, on a client that applies the filters
  // like the database (one stored article a-77 with the same checksum and headline) — a re-save of a-77 passes, a
  // different article with the same content is still a duplicate
  const g5 = await gate5(valSrc, 'a-77');
  assert(g5.passed, `a re-save of the article matched itself: ${g5.errors.join(' | ')}`);
  const other = await gate5(valSrc, 'a-99');
  assert(!other.passed && other.errors.length === 2, `another article with the same content passed gate 5: ${JSON.stringify(other.errors)}`);
  return 'every mapping kept; confirmed date saved; duplicate gate (service + adapter) excludes the article itself, never another';
}
async function gate5(valSrc, exclude) {
  const stored = { id: 'v-1', article_id: 'a-77', version_number: 1, status: 'DRAFT' };
  const art = { id: 'a-77', slug: 'rbi', current_affairs_article_versions: [{ headline: 'RBI keeps repo rate' }] };
  const keep = (q, row) => q.filters.every(([op, c, v]) => (op === 'neq' ? row[c] !== v : true));
  const { db } = fakeDb((q) => {
    if (q.table === 'current_affairs_article_versions') return { data: keep(q, stored) ? [stored] : [], error: null };
    if (q.table === 'current_affairs_articles') return { data: keep(q, art) ? [art] : [], error: null };
    return { data: [], error: null };
  });
  const load = loader({ '@/lib/supabase/server': { createAdminServerSupabaseClient: () => db }, '@/services/mdx-security-scanner': { MdxSecurityScanner: {} } }, { [F.validation]: valSrc });
  const m = load(F.validation);
  return m.CurrentAffairsValidationService.validateGate5_AntiDuplicateHash('c', '2026-12-30', 'ECONOMY', 'RBI keeps repo rate', m.createGateDbAdapter(), exclude);
}

async function ruleReject(svcSrc = SRC.service, drawer = SRC.drawer, route = SRC.archiveRoute) {
  const noReason = loadService(() => ({ data: [{ id: 'a-1' }], error: null }), { serviceSrc: svcSrc });
  const r1 = await noReason.svc.archiveItem('a-1', { reason: '   ' });
  assert(!r1.success && /REASON_REQUIRED/.test(r1.error) && !noReason.calls.some((q) => q.op === 'update'), `no reason: ${JSON.stringify(r1)}`);
  const ok = loadService((q) => (isUpdate(q, 'current_affairs_articles') ? { data: [{ id: 'a-1' }], error: null } : { data: null, error: null }), { serviceSrc: svcSrc });
  assert((await ok.svc.archiveItem('a-1', { reason: 'Same event as 29 Dec story' })).success, 'reject failed');
  const up = ok.calls.find((q) => isUpdate(q, 'current_affairs_articles'));
  assert(up.payload.status === 'ARCHIVED' && up.filters.some(([o, c, v]) => o === 'in' && c === 'status' && JSON.stringify(v) === '["DRAFT","IN_REVIEW"]'), 'reject not limited to waiting stories');
  const a = audits(ok.calls)[0];
  assert(a.action_type === 'REJECT_ARTICLE' && a.reason === 'Same event as 29 Dec story', `audit: ${JSON.stringify(a)}`);
  const gone = loadService((q) => (isUpdate(q, 'current_affairs_articles') ? { data: [], error: null } : { data: null, error: null }), { serviceSrc: svcSrc });
  assert(/NOT_WAITING/.test((await gone.svc.archiveItem('a-1', { reason: 'x' })).error || ''), 'a published story was archived by Reject');
  assert(/body\.reject === true \? \{ reason: String\(body\.reason \?\? ''\) \} : null/.test(route), 'archive route reject body');
  assert(/disabled=\{!rejectReason\.trim\(\) \|\| isPending\}/.test(drawer) && /if \(!articleId \|\| !rejectReason\.trim\(\)\) return;/.test(drawer), 'drawer sends a reject without a reason');
  return 'reason required (audit reason column); waiting stories only; studio archive unchanged';
}

async function ruleQueue(svcSrc = SRC.service) {
  const v = (id, n, extra = {}) => ({ id, version_number: n, status: 'DRAFT', headline: 'Old', validation_flags: {}, created_by: null, current_affairs_sources: [], ...extra });
  const rows = [
    { id: 'a1', news_date: '2026-12-30', category: 'ECONOMY', importance_tier: 'HIGH', status: 'DRAFT', created_by: null, created_at: '2026-12-30T06:00:00Z', current_affairs_article_versions: [v('v1', 1, { headline: 'RBI keeps repo rate at 5.25% in December policy', current_affairs_sources: [{ tier: 'TIER_3', citation_context: 'Feed: Daily digest' }, { tier: 'TIER_1', citation_context: 'Feed: Daily digest' }] })] },
    { id: 'a2', news_date: '2026-12-28', category: 'NATIONAL', importance_tier: 'LOW', status: 'IN_REVIEW', created_by: 'staff-1', created_at: '2026-12-29T06:00:00Z', current_affairs_article_versions: [v('v2a', 1), v('v2b', 2, { headline: 'Judges list', status: 'IN_REVIEW', created_by: 'staff-1', validation_flags: { change_summary: 'Add the notice' }, current_affairs_sources: [{ tier: 'TIER_4', citation_context: null }] })] },
  ];
  const near = [{ id: 'p1', news_date: '2026-12-29', status: 'PUBLISHED', current_affairs_article_versions: [{ headline: 'RBI keeps repo rate at 5.25%, cuts inflation forecast', version_number: 1 }] }];
  let qn = 0;
  const { svc, calls } = loadService((q) => (q.table === 'current_affairs_articles' && q.op === 'select' ? (qn++ === 0 ? { data: rows, error: null } : { data: near, error: null }) : { data: null, error: null }), { serviceSrc: svcSrc });
  const res = await svc.listReviewQueue();
  assert(res.success && res.data.length === 2, JSON.stringify(res).slice(0, 300));
  const q1 = calls.find((q) => q.table === 'current_affairs_articles');
  assert(q1.filters.some(([o, c, val]) => o === 'in' && c === 'status' && JSON.stringify(val) === '["DRAFT","IN_REVIEW"]'), 'queue status filter');
  assert(JSON.stringify(q1.order[0]) === JSON.stringify(['created_at', { ascending: false }]) && q1.limit <= 300, 'not newest first / unbounded');
  assert(calls.some((q) => q.guard === 'current_affairs.edit'), 'queue not guarded by edit');
  assert(!calls.some((q) => q.op !== 'select' && q.table !== undefined && !q.guard), 'the queue read wrote something');
  const [m, s] = res.data;
  assert(m.isMachine && m.feedName === 'Daily digest' && m.bestTier === 1 && !m.tier4Only && m.similar && m.similar.id === 'p1', `machine row: ${JSON.stringify(m)}`);
  assert(!s.isMachine && s.versionId === 'v2b' && s.status === 'IN_REVIEW' && s.tier4Only && s.feedback === 'Add the notice', `staff row: ${JSON.stringify(s)}`);
  const qNear = calls.filter((q) => q.table === 'current_affairs_articles')[1];
  assert(qNear.filters.some(([o, c, val]) => o === 'gte' && c === 'news_date' && val === '2026-12-25') && qNear.filters.some(([o, c, val]) => o === 'lte' && c === 'news_date' && val === '2027-01-02') && qNear.filters.some(([o, c, val]) => o === 'neq' && c === 'status' && val === 'ARCHIVED') && qNear.limit <= 1000, 'similar-story read window');
  // a failed read is an error, never a list
  for (const failAt of [0, 1]) {
    let k = 0;
    const f = loadService((q) => (q.table === 'current_affairs_articles' ? (k++ === failAt ? { data: null, error: { code: '08006' } } : { data: rows, error: null }) : { data: null, error: null }), { serviceSrc: svcSrc });
    const out = await f.svc.listReviewQueue();
    assert(!out.success && !out.data, `read ${failAt} failed but a list came back`);
  }
  return 'waiting only, newest first, ≤ 300; machine / tiers / feedback / similar; failed reads are errors';
}

async function ruleSimilar(src = SRC.rules) {
  const r = rules(src);
  const me = { id: 'me', headline: 'RBI keeps repo rate at 5.25% in December policy', newsDate: '2026-12-30' };
  const o = (id, headline, newsDate, status = 'PUBLISHED') => ({ id, headline, newsDate, status });
  assert(r.findSimilar(me, [o('x', 'RBI keeps repo rate at 5.25%, cuts inflation forecast', '2026-12-29')])?.id === 'x', 'paraphrase not found');
  assert(r.findSimilar(me, [o('x', 'RBI keeps repo rate at 5.25%, cuts inflation forecast', '2026-12-26')]) === null, 'outside ±3 days flagged');
  assert(r.findSimilar(me, [o('x', 'RBI keeps repo rate at 5.25%, cuts inflation forecast', '2026-12-29', 'ARCHIVED')]) === null, 'archived flagged');
  assert(r.findSimilar(me, [o('me', me.headline, me.newsDate, 'DRAFT')]) === null, 'itself flagged');
  assert(r.findSimilar(me, [o('x', 'ISRO tests semi-cryogenic engine for LVM3 upgrade', '2026-12-30')]) === null, 'unrelated flagged');
  assert(r.findSimilar(me, [o('x', 'RBI repo explainer', '2026-12-30')]) === null, 'two shared words flagged');
  const chip = r.autoChecks(goodDraft(), o('x', 'y', '2026-12-29')).find((c) => c.id === 'similar_story');
  assert(chip && !chip.ok && !chip.blocking && chip.reason === '29 Dec', `similar chip: ${JSON.stringify(chip)}`);
  const base = { status: 'DRAFT', canApprove: true, checks: ALL, eventDate: '2026-12-30', draft: goodDraft(), nowMs: NOW };
  assert(r.approveBlockers({ ...base, similar: o('x', 'y', '2026-12-29') }).length === 0, 'a similar story blocks approve (it only warns)');
  return 'window, archived, itself, threshold; warning only';
}

async function ruleRoute(page = SRC.page, nav = SRC.nav, drawer = SRC.drawer) {
  assert(/requireAdminPage\(\{ permission: "current_affairs\.edit", path: "\/admin\/current-affairs\/review" \}\)/.test(page), 'page guard');
  assert(/canApprove=\{viewer\.can\("current_affairs\.publish"\)\}/.test(page), 'Approve not tied to current_affairs.publish');
  assert(nav.includes('["/admin/current-affairs/review", "current_affairs.edit"],'), 'route map entry');
  assert(/\{ label: "Review", href: "\/admin\/current-affairs\/review", permission: "current_affairs\.edit" \}/.test(nav) && /\{ label: "Studio", href: "\/admin\/current-affairs", permission: "current_affairs\.edit" \}/.test(nav), 'nav tabs');
  assert(/\{approvable && \(\s*<>\s*<button type="button" onClick=\{\(\) => setDialog\("reject"\)\}/.test(drawer) && /const approvable = !!article && \(status === "DRAFT" \|\| status === "IN_REVIEW"\) && canApprove;/.test(drawer), 'Reject / Approve shown without the publish key');
  return 'page + route map + nav tabs on current_affairs.edit; decisions on .publish';
}

async function rulePattern(drawer = SRC.drawer) {
  const c = code(drawer);
  assert(/<StudioDrawer[\s\S]*?variant="ca-review"/.test(c), 'not the shared StudioDrawer');
  const footer = c.slice(c.indexOf('data-ca-review-footer'), c.indexOf('data-ca-review-hint'));
  const order = ['data-ca-review-prev', 'data-ca-review-next', 'data-ca-review-edit', 'data-ca-review-reject', 'data-ca-review-approve'].map((k) => footer.indexOf(k));
  assert(order.every((n) => n > 0) && order.every((n, i) => i === 0 || n > order[i - 1]), `footer order ${order}`);
  assert(/<ApproveLabel state=\{approveState\} \/>/.test(c), 'not the shared ApproveLabel');
  assert(/setApproveState\("busy"\);\s*run\(/.test(c) && /const celebrate = \(id: string\) => \{\s*setApproveState\("done"\);/.test(c), '"Approved" outside the confirmed path');
  assert(/if \(err\) \{\s*setActionError\(err\);\s*setApproveState\("idle"\);/.test(c), 'an error does not put the button back');
  assert(/if \(t && \(t\.isContentEditable \|\| \/\^\(INPUT\|TEXTAREA\|SELECT\)\$\/\.test\(t\.tagName\)\)\) return;/.test(c) && /if \(e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey \|\| dialog\) return;/.test(c), 'keys work while typing');
  // read-ahead: the cached copy is never shown — only the fresh read calls show()
  const effect = c.slice(c.indexOf('getDetail(articleId).then'), c.indexOf('return () => {', c.indexOf('getDetail(articleId).then')));
  assert(/cache\.current\.set\(articleId, a\);\s*show\(a\);/.test(effect), 'the fresh read is not what is shown');
  assert(!/show\(cache\.current\.get/.test(c) && !/cache\.current\.get\(/.test(c), 'a cached copy is shown');
  assert(/<ReviewBodySkeleton \/>/.test(c), 'no skeleton while loading');
  return 'shared drawer, one-row footer, spinner → Approved only on success, keys guarded, read-ahead never shown';
}

async function ruleCss(sheet = SRC.sheet) {
  const rule = /\[data-admin-shell\] dialog\[data-drawer-variant="ca-review"\]:not\(\[data-student-preview\] \*\) \{\s*width: min\(1120px, 100vw\);\s*max-width: 100vw;\s*\}/;
  assert(rule.test(sheet), 'the ca-review drawer rule is missing, outside the admin scope or not full width on a phone');
  assert(!/^\s*dialog\[data-drawer-variant="ca-review"\]/m.test(sheet), 'an unscoped rule');
  return 'admin scope; min(1120px, 100vw); full width on a phone';
}

(async () => {
  await test('C82-01 approve blocked until the 3 checks (screen + server; key A ticks and re-checks)', async () => {
    const note = await ruleChecks();
    await fires(() => ruleChecks(swap(SRC.rules, 'export const allChecksTicked = (c: Partial<CaReviewChecklist> | null | undefined) => !!c && CA_REVIEW_CHECKS.every((x) => c[x.id] === true);', 'export const allChecksTicked = (c: Partial<CaReviewChecklist> | null | undefined) => !!c;')), 'checks not required');
    await fires(() => ruleChecks(undefined, swap(SRC.service, 'if (review && (!allChecksTicked(review.checks) || !review.eventDateConfirmed)) {', 'if (review && false) {')), 'server ignores the record');
    return note;
  });
  await test('C82-02 event date required, never the feed date by default (screen + server)', async () => {
    const note = await ruleEventDate();
    await fires(() => ruleEventDate(swap(SRC.rules, 'export const initialEventDate = (storedDate: string, isMachine: boolean) => (isMachine ? "" : storedDate);', 'export const initialEventDate = (storedDate: string, _isMachine: boolean) => storedDate;')), 'feed date as default');
    await fires(() => ruleEventDate(swap(SRC.rules, '  return v >= "2000-01-01" && v <= istToday(nowMs);', '  return v >= "2000-01-01";')), 'future date accepted');
    await fires(() => ruleEventDate(undefined, swap(SRC.service, 'if (review && (!allChecksTicked(review.checks) || !review.eventDateConfirmed)) {', 'if (review && !allChecksTicked(review.checks)) {')), 'server ignores the date');
    return note;
  });
  await test('C82-03 Tier 4 can never be the only source (screen + existing approve, failed read refuses)', async () => {
    const note = await ruleTier4();
    await fires(() => ruleTier4(swap(SRC.rules, 'export const tier4Only = (sources: ReadonlyArray<Pick<ReviewSource, "tier">>) => !hasAuthoritativeSource(sources);', 'export const tier4Only = (_sources: ReadonlyArray<Pick<ReviewSource, "tier">>) => false;')), 'screen allows Tier 4 only');
    await fires(() => ruleTier4(undefined, swap(SRC.service, '    if (!hasAuthoritativeSource(srcRows as Array<{ tier: string }>)) {', '    if (false) {')), 'server allows Tier 4 only');
    await fires(() => ruleTier4(undefined, swap(SRC.service, '    if (srcErr || !Array.isArray(srcRows)) {', '    if (false) {')), 'a failed read passes');
    return note;
  });
  await test('C82-04 raw feed text never rendered as HTML (react-dom/server on the real panel)', async () => {
    const note = await ruleRawText();
    await fires(() => ruleRawText(swap(SRC.drawer, '<p className="text-body font-semibold text-fg" data-ca-feed-headline="">{v.headline}</p>', '<p className="text-body font-semibold text-fg" data-ca-feed-headline="" dangerouslySetInnerHTML={{ __html: v.headline }} />')), 'headline as HTML');
    await fires(() => ruleRawText(swap(SRC.drawer, '              {isSafeLink(s.url) ? (', '              {true ? (')), 'unsafe link as a link');
    await fires(() => ruleRawText(undefined, swap(SRC.queue, '"use client";', '"use client";\nimport ReactMarkdown from "react-markdown";')), 'markdown renderer');
    return note;
  });
  await test('C82-05 no publish from this screen (only save, submit, approve, archive)', async () => {
    const note = await ruleNoPublish();
    await fires(() => ruleNoPublish(swap(SRC.drawer, '        return call(`${base}/approve`, "POST", { versionId, review: reviewRecord(ticked, true, via) });', '        await call(`${base}/approve`, "POST", { versionId, review: reviewRecord(ticked, true, via) });\n        return call(`${base}/publish`, "POST", { versionId });')), 'publish after approve');
    await fires(() => ruleNoPublish(undefined, swap(SRC.queue, '"use client";', '"use client";\nconst x = "/api/admin/current-affairs/articles/1/compile";')), 'compile in the queue');
    await fires(() => ruleNoPublish(undefined, undefined, undefined, swap(SRC.panel, 'const r = await call(`${base}/draft`, "POST", {});', 'const r = await call(`${base}/draft`, "POST", {});\n    await call(`/api/admin/questions/x/approve`, "POST", {});')), 'the question panel approves');
    await fires(() => ruleNoPublish(undefined, undefined, undefined, swap(SRC.panel, '/mcq`;', '/publish`;')), 'the question panel base is publish');
    return note;
  });
  await test('C82-06 the existing approve path: no new route, 0-row approve / submit refused, record audited', async () => {
    const note = await ruleExistingPath();
    await fires(() => ruleExistingPath(undefined, [...listRoutes(), 'review/approve/route.ts'].sort()), 'a new endpoint');
    await fires(() => ruleExistingPath(swap(SRC.service, "    if (!Array.isArray(moved) || moved.length !== 1) {\n      return { success: false, error: 'NOT_IN_REVIEW", "    if (false) {\n      return { success: false, error: 'NOT_IN_REVIEW")), 'approve without the row check');
    await fires(() => ruleExistingPath(swap(SRC.service, "    if (!Array.isArray(moved) || moved.length !== 1) {\n      return { success: false, error: 'NOT_A_DRAFT", "    if (false) {\n      return { success: false, error: 'NOT_A_DRAFT")), 'submit without the row check');
    await fires(() => ruleExistingPath(swap(SRC.service, "review ? { versionId, review } : { versionId }", '{ versionId }')), 'record not audited');
    return note;
  });
  await test('C82-07 Edit keeps every mapping; the save leaves the article out of its own duplicate check (B1)', async () => {
    const note = await ruleMappings();
    await fires(() => ruleMappings(swap(SRC.rules, '    taxonomyMappings: detail.taxonomyMappings.map(', '    taxonomyMappings: [].map(')), 'taxonomy wiped');
    await fires(() => ruleMappings(swap(SRC.rules, '    newsDate: e.eventDate,', '    newsDate: detail.newsDate,')), 'feed date saved');
    await fires(() => ruleMappings(undefined, swap(SRC.service, 'runAllGates(payload, undefined, articleId);', 'runAllGates(payload);')), 'B1 back');
    await fires(() => ruleMappings(undefined, undefined, swap(SRC.validation, "if (sql.includes('article_id != $2')) q = q.neq('article_id', params?.[1]);", '')), 'adapter ignores the checksum exclude');
    await fires(() => ruleMappings(undefined, undefined, swap(SRC.validation, "if (sql.includes('a.id != $4')) hq = hq.neq('id', params?.[3]);", '')), 'adapter ignores the headline exclude');
    return note;
  });
  await test('C82-08 Reject = existing archive with a required reason, waiting stories only', async () => {
    const note = await ruleReject();
    await fires(() => ruleReject(swap(SRC.service, "    if (reject && !reason) {", '    if (false) {')), 'no reason accepted');
    await fires(() => ruleReject(swap(SRC.service, "        .in('status', ['DRAFT', 'IN_REVIEW'])\n", '')), 'any status archived');
    await fires(() => ruleReject(swap(SRC.service, "{ via: 'ca_review' }, reason);", "{ via: 'ca_review' });")), 'reason not audited');
    return note;
  });
  await test('C82-09 queue read: waiting only, newest first, tiers / machine / similar; failed reads are errors', async () => {
    const note = await ruleQueue();
    await fires(() => ruleQueue(swap(SRC.service, "      .in('status', ['DRAFT', 'IN_REVIEW'])\n      .order('created_at', { ascending: false })", "      .order('created_at', { ascending: false })")), 'all statuses');
    await fires(() => ruleQueue(swap(SRC.service, "      if (nearErr || !Array.isArray(near)) {", '      if (false) {')), 'similar read failure hidden');
    await fires(() => ruleQueue(swap(SRC.service, "        isMachine: r.created_by === null && (v.created_by ?? null) === null,", '        isMachine: true,')), 'staff draft as machine');
    return note;
  });
  await test('C82-10 similar story: ±3 days, not archived, not itself, ≥ 3 words and ≥ 60 %; warns only', async () => {
    const note = await ruleSimilar();
    await fires(() => ruleSimilar(swap(SRC.rules, '    if (o.id === me.id || o.status === "ARCHIVED") continue;', '    if (o.id === me.id) continue;')), 'archived compared');
    await fires(() => ruleSimilar(swap(SRC.rules, 'export const SIMILAR_MIN_SHARED = 3;', 'export const SIMILAR_MIN_SHARED = 1;')), 'one shared word');
    await fires(() => ruleSimilar(swap(SRC.rules, '      ? { id: "similar_story", ok: false, blocking: false,', '      ? { id: "similar_story", ok: false, blocking: true,')), 'similar blocks');
    return note;
  });
  await test('C82-11 route + nav on current_affairs.edit; Approve / Reject only with current_affairs.publish', async () => {
    const note = await ruleRoute();
    await fires(() => ruleRoute(swap(SRC.page, 'permission: "current_affairs.edit"', 'permission: "team.dashboard"')), 'weaker page guard');
    await fires(() => ruleRoute(undefined, swap(SRC.nav, '  ["/admin/current-affairs/review", "current_affairs.edit"],\n', '')), 'route map entry missing');
    await fires(() => ruleRoute(undefined, undefined, swap(SRC.drawer, '(status === "DRAFT" || status === "IN_REVIEW") && canApprove;', '(status === "DRAFT" || status === "IN_REVIEW");')), 'decisions without the key');
    return note;
  });
  await test('C82-12 drawer pattern: shared drawer, one-row footer, Approved only after the server, keys, read-ahead', async () => {
    const note = await rulePattern();
    await fires(() => rulePattern(swap(SRC.drawer, '    setApproveState("busy");\n    run(', '    setApproveState("done");\n    run(')), '"Approved" before the server');
    await fires(() => rulePattern(swap(SRC.drawer, '        cache.current.set(articleId, a);\n        show(a);', '        cache.current.set(articleId, a);\n        show(cache.current.get(articleId) ?? a);')), 'cached copy shown');
    await fires(() => rulePattern(swap(SRC.drawer, '      if (e.ctrlKey || e.metaKey || e.altKey || dialog) return;', '      if (dialog) return;')), 'keys with a modifier');
    return note;
  });
  await test('C82-13 admin-polish.css: the wider drawer, admin scope, full width on a phone', async () => {
    const note = await ruleCss();
    await fires(() => ruleCss(swap(SRC.sheet, '  width: min(1120px, 100vw);', '  width: 1120px;')), 'fixed width');
    await fires(() => ruleCss(swap(SRC.sheet, '[data-admin-shell] dialog[data-drawer-variant="ca-review"]:not([data-student-preview] *)', 'dialog[data-drawer-variant="ca-review"]')), 'unscoped');
    return note;
  });

  console.log('CA-8-2 · Current Affairs › Review — offline gate');
  for (const r of results) console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.note ? (r.ok ? ` — ${r.note}` : `\n        ${r.note}`) : ''}`);
  const passed = results.filter((r) => r.ok).length;
  console.log(`\nCA-8-2: ${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})();
