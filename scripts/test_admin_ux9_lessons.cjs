#!/usr/bin/env node
/**
 * ADMIN-UX-9 · Admin › Content › Lessons list + lesson editor (approved owner design #145) — offline gate. No network, no
 * DB. Each rule runs on the real source AND on a broken copy (negative control: the rule must fire).
 *   L-01 list rows: Lesson (+ topic path) · English · Hindi · Used by · Updated · ONE Open; never the slug, "vN blocks",
 *        "Node lesson", a per-row Translate or a legacy label; header = "Prompt templates" text button + ONE primary
 *        "New lesson"
 *   L-02 list view logic: subject tabs (master order, counts), four counts (Topics without a lesson → /admin/coverage),
 *        chips All / Draft / Published / Needs Hindi / Archived + search; test lessons hidden unless "Show test lessons"
 *   L-03 ONE batched read: the reader runs on a fake client — the request count does not grow with the number of
 *        lessons (no per-row query); Used by = explicit membership in each exam's course cycle (a CONCEPT via its parent;
 *        inactive exams left out); Topics without a lesson = the Coverage rule; read only, guard first, "server-only"
 *   E-01 editor: ONE primary per state (Check / Save draft / Publish vN+1… / none on "No Hindi yet"); the step bar; H1 =
 *        lesson name; meta = topic path · used by · read time; slug only under History; no back link, no "All lessons"
 *   E-02 save / check / publish rules unchanged: actions, LessonAdminService and the validator byte-identical to main;
 *        Save checks first; only the SAVED draft can be published; one confirm "Students will see vN+1 instead of vN.";
 *        "Discard changes" is UI only (a confirm, no action call)
 *   W-01 the two warnings: "first heading repeats the title", "a table column is empty" — advice only, they never block
 *        (Check passes, the step and the main button ignore them) and nothing edits a lesson (#100)
 *   G-01 Legacy retired: no nav tab; /admin/lessons/legacy = admin guard FIRST, then redirect to /admin/lessons, no reads;
 *        old Content Studio addresses go straight to /admin/lessons; the address stays admin-only (ROUTE_PERMISSIONS, RBAC-FIX R-A) + SEC-1C count unchanged
 *   T-01 the top bar is untouched: header / section bar / pill tabs / studio template byte-identical to main; the URL path
 *        is "Content / Lessons"; the lesson page names the LAST part with the lesson title through ADMIN-UX-8's
 *        AdminCrumbLabel (owner, ADMIN-UX-9 release: "Content / ‹title›", same link); the list keeps "Content / Lessons";
 *        no in-page path (decision 134)
 *   B-01 students unchanged: the lesson renderer, the lesson page and its service byte-identical to main; /learn budgets
 *   F-01 the screenshot fixture (app/(lessons-fixture)) exists only in fixture builds (.fixture.tsx, 404 unless
 *        EXAM_UX_FIXTURE=1, never on production, no server read); prod-smoke checks the 404 anonymously
 * Run: node scripts/test_admin_ux9_lessons.cjs
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const note = await fn();
    passed++;
    console.log(`  PASS  ${name}${note ? ` — ${note}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${e && e.message ? e.message : e}`);
  }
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
  if (!src.includes(a)) throw Object.assign(new Error(`negative control setup: "${a.slice(0, 60)}" not in the source`), { setup: true });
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

const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const h = React.createElement;
// RBAC-FIX R-A: "admin-only" = a permission key the Staff preset lacks (presets: lib/auth/permissions.ts)
const STAFF = require('./lib/rbac-access-fixture.cjs').readPresets(ROOT).presets.staff.permissions;

const F = {
  listPage: 'app/(site)/admin/lessons/page.tsx',
  editPage: 'app/(site)/admin/lessons/[id]/page.tsx',
  legacy: 'app/(site)/admin/lessons/legacy/page.tsx',
  list: 'components/admin/lessons/lesson-list.tsx',
  editor: 'components/admin/lessons/lesson-editor.tsx',
  view: 'lib/lessons/lesson-list-view.ts',
  check: 'lib/lessons/lesson-check-view.ts',
  reader: 'services/lessons/lesson-overview.service.ts',
  nav: 'lib/admin/nav.ts',
  redirects: 'lib/admin/nav-redirects.ts',
  site: 'config/site.ts',
  fixture: 'app/(lessons-fixture)/dev/lessons-fixture/page.fixture.tsx',
  fixtureLayout: 'app/(lessons-fixture)/layout.fixture.tsx',
  smoke: 'scripts/smoke/anonymous-smoke.cjs',
  signedSmoke: 'scripts/smoke/signed-in-smoke.cjs',
};

/** byte pins: main ff00b3b3 (unchanged by ADMIN-UX-9; re-pinned on the rebases to main's bytes, same meaning: studio-page.tsx —
 *  ADMIN-UX-11 added an optional heading level; admin-top-header.tsx / admin-section-bar.tsx — ADMIN-UX-8 / -16 top bar and
 *  sidebar; ADMIN-CONSISTENCY-1 (15 Dec): the shared Syllabus-pattern header / tile / field label, owner mockup #159) — a
 *  change here is not a lessons-lane change */
const PIN = {
  // RBAC-FIX R-A: re-pinned (guard names its permission) — actions.ts 8eea5679… → f3f43c71… (guardAdminAction() →
  // lessons.edit / lessons.publish / courses.launch, all outside the Staff preset); lesson-admin.service.ts c7b01171… →
  // f104d0f4… (its ctx() guard → lessons.edit); no other line of either file changed
  'app/(site)/admin/lessons/actions.ts': 'f3f43c7166b57378',
  'services/lessons/lesson-admin.service.ts': 'f104d0f4662714a7',
  'lib/lessons/blocks.ts': 'd6f87644cb12ffa4',
  // ROUTE-HEADROOM-1 L2 (owner named OK 2 Jan 2027, D4): 442e87d4… → 4ad28aa4… — the quick-check context carries the
  // server action (answer: answerQuickCheckAction) and hands it to LessonQuickCheck; nothing else changed
  'components/learning/lesson-blocks-renderer.tsx': '4ad28aa4db9b5384',
  // LEARN-CANONICAL L2 (owner, Learn tab mockup approved 21 Dec 2026): 72c70192… → 8e649142… — the lesson end only
  // ("Practice N on this topic" primary + "Next lesson: <name>" link, gate LEARN-CANONICAL-L2 L2-10); renderer untouched
  // RESIL-ACCESS R16 (owner OK by name 31 Dec 2026): page 8e649142… → e354c6d1…, service 6ec740c3… → 8b8763a7… — an access
  // check with no answer shows "We couldn't check your access" instead of the Pro card (still locked; gate RESIL-ACCESS RA-16)
  // ROUTE-HEADROOM-1 L1 + L2 (owner named OK 2 Jan 2027, D4): e354c6d1… → 444b1cbc… — icons from the server Lucide file
  // (same names, byte-identical markup, gate UI-ICONS-1 IC-10), the status icon + words from learning/lesson-status.tsx
  // (moved out of course-ui unchanged, gate ROUTE-HEADROOM-1 RH-3 / RH-7) and the 3 lesson actions passed to the islands
  // as props (gate ROUTE-HEADROOM-1 RH-4 / RH-5); nothing else changed
  // UI-4 LEARN (owner D8–D15 1 Jan; plain scoped stylesheet + named OK 2 Jan 2027), rebased on ROUTE-HEADROOM-1:
  // 444b1cbc… → b501d811… — reader restyle from the plain stylesheet scoped under [data-master-lesson], "Lesson x of y" +
  // "updated <date>", compact EN · हिं switch, "<Topic>: learned" after completion, course bar at the bottom edge in
  // reading mode (gates LEARN-CANONICAL-L2 L2-10, COURSE-UX-1); ROUTE-HEADROOM-1 server icons / lesson-status / action
  // props kept as on main; access / Pro path and the renderer untouched
  'components/learning/master-lesson-page.tsx': 'b501d811d9de1d93',
  'services/learning/master-lesson.service.ts': '8b8763a7b8d7ac2c',
  // RBAC-FIX R-A: bd43d6c0… → ba3463a3… re-pinned (the shell takes viewer {label, searchUsers} instead of role; the account
  // badge shows the viewer's label; the breadcrumb / bar markup is unchanged — T-01 still renders the crumbs)
  'components/admin/admin-top-header.tsx': 'ba3463a3fe21b2dc',
  // BULK-IMPORTER-2: 456bc3ff… → e45e50e6… — one line: no section tabs on a tab's path-only sub-page (the Bulk importer;
  // decision 157); the Lessons top bar is unchanged (T-01 still checks it)
  'components/admin/admin-section-bar.tsx': 'e45e50e63daf47a8',
  'components/admin/pill-tabs.tsx': '6f07fdb456d96b11',
  'components/admin/studio/studio-page.tsx': '774b4e5b16bc5b50',
  // RBAC-FIX R-A: b690b74b… → 1a75c4c0… re-pinned (guard names its permission: its ctx() guard only — allowStaff: !adminOnly →
  // adminOnly ? "courses.launch" : ["questions.view", "system.view"]; no read or student-facing line changed)
  'services/learning/coverage.service.ts': '1a75c4c07173f9ac',
  'services/learning/exam-membership.service.ts': '554e8b4458f31d92',
  // RBAC-FIX R-A: 05ce3a1c… → a38fa561… re-pinned (guard names its permission: requireAdminPage → lessons.edit)
  'app/(site)/admin/lessons/[id]/translate/page.tsx': 'a38fa56180a47291',
  'components/admin/lessons/lesson-translation.tsx': 'cf2488238798d582',
};

const calls = [];
const STUBS = {
  'next/link': { __esModule: true, default: ({ href, children, prefetch, ...p }) => h('a', { href, ...p }, children) },
  'next/navigation': { useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => '/admin/lessons', notFound: () => { throw new Error('NEXT_NOT_FOUND'); }, redirect: (u) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url: u }); } },
  '@/app/(site)/admin/lessons/actions': {
    saveLessonDraftAction: async (...a) => (calls.push(['save', ...a]), { success: true, data: { versionId: 'v', versionNumber: 4 } }),
    publishLessonAction: async (...a) => (calls.push(['publish', ...a]), { success: true, data: { versionId: a[1] } }),
  },
  '@/app/(site)/learn/actions': { answerQuickCheckAction: async () => ({ success: false }) },
};

const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const row = (n, o = {}) => ({ id: U(n), title: `Lesson ${n}`, topicPath: `English › Grammar › Lesson ${n}`, subjectId: U(1), status: 'PUBLISHED', publishedVersion: 2, hasDraft: false, hiState: 'NONE', usedBy: ['SSC CGL'], updatedAt: '2026-12-13T18:40:00Z', isTest: false, ...o });
const ROWS = [
  row(10),
  row(11, { hiState: 'PUBLISHED', usedBy: ['SSC CGL', 'SSC CHSL', 'SSC GD'] }),
  row(12, { hasDraft: true, hiState: 'OUTDATED' }),
  row(13, { status: 'DRAFT', publishedVersion: null, usedBy: [], subjectId: U(2), topicPath: 'Quant › Percentage' }),
  row(14, { status: 'ARCHIVED', publishedVersion: null, subjectId: null, topicPath: null }),
  row(15, { isTest: true, title: 'QA test lesson', subjectId: U(2) }),
];
const LIST = { rows: ROWS, subjects: [{ id: U(2), name: 'Quantitative Aptitude', order: 2 }, { id: U(1), name: 'English', order: 1 }, { id: U(3), name: 'Empty subject', order: 3 }], missing: { total: 40, bySubject: { [U(1)]: 9, [U(2)]: 31 } }, examsRead: true, reads: 6 };

(async () => {
  const load = loader(STUBS);
  const V = load(F.view);
  const C = load(F.check);
  const B = load('lib/lessons/blocks.ts');

  // ------------------------------------------------------------------------------------------------- L-01
  const listRule = (src) => {
    const L = loader(STUBS, { [F.list]: src })(F.list);
    const html = renderToStaticMarkup(h(L.LessonList, { data: LIST }));
    const visible = ROWS.filter((r) => !r.isTest);
    assert((html.match(/data-open=""/g) || []).length === visible.length, 'one Open per row');
    assert((html.match(/data-lesson-row=/g) || []).length === visible.length, 'rows');
    for (const head of ['Lesson', 'English', 'Hindi', 'Used by', 'Updated']) assert(new RegExp(`<th[^>]*>${head}</th>`).test(html), `column ${head}`);
    assert(!/\bblocks\b|Node lesson|Translat|[Ll]egacy|canonical_slug|\/translate/.test(html), 'no slug / "blocks" / "Node lesson" / Translate / legacy in the rows');
    for (const r of visible) assert(!html.includes(`lesson-${r.id.slice(-2)}`), 'no slug-like ids');
    assert(html.includes('Published v2') && html.includes('data-tag="draft"') && html.includes('Outdated') && html.includes('Not started'), 'square tags');
    assert(html.includes('English › Grammar › Lesson 10') && html.includes('IST'), 'topic path + India time');
    assert((html.match(/data-phone-tags=""/g) || []).length === visible.length && (html.match(/<td class="hidden [^"]*sm:table-cell[^"]*" data-col="hindi"/g) || []).length === visible.length, 'phone: the language tags sit under the name, the columns start at sm (Open stays on screen)');
  };
  await test('L-01 list rows: Lesson + path · English · Hindi · Used by · Updated · one Open; no slug / blocks / Node lesson / Translate', async () => {
    listRule(read(F.list));
    const page = code(read(F.listPage));
    const head = renderToStaticMarkup(h(load('components/admin/lessons/lessons-header.tsx').LessonsHeader));
    assert(/<LessonsHeader \/>/.test(page) && (head.match(/adm-btn-primary/g) || []).length === 1 && /<a href="\/admin\/lessons\/new" class="adm-btn-primary[^"]*">New lesson<\/a>/.test(head) && /<a href="\/admin\/prompts" class="adm-btn-text[^"]*">Prompt templates<\/a>/.test(head), 'header: Prompt templates text button + one primary New lesson');
    assert(!/listDocuments|\.slug|currentFormat|Node lesson|Translate/.test(page), 'the page renders no old row parts');
    await fires(() => listRule(swap(read(F.list), '{r.title}\n                          </span>', '{r.title} v1 blocks\n                          </span>')), '"blocks" in a row');
    await fires(() => listRule(swap(read(F.list), 'Open<span className="sr-only">', 'Open</a><a data-open="">Translate<span className="sr-only">')), 'a second link per row');
    await fires(() => listRule(swap(read(F.list), 'visibleRows(data.rows, showTest)', 'visibleRows(data.rows, true)')), 'test lessons shown by default');
    await fires(() => listRule(swap(read(F.list), 'className="mt-1 flex flex-wrap items-center gap-1 sm:hidden" data-phone-tags=""', 'className="mt-1 flex flex-wrap items-center gap-1 sm:hidden"')), 'no language tags on a phone');
    return `${ROWS.filter((r) => !r.isTest).length} rows, 1 test row hidden`;
  });

  // ------------------------------------------------------------------------------------------------- L-02
  await test('L-02 view logic: subject tabs, four counts, chips + search, test lessons only on request', async () => {
    const vis = V.visibleRows(ROWS, false);
    assert(vis.length === 5 && V.visibleRows(ROWS, true).length === 6, 'test lessons follow the toggle');
    const tabs = V.subjectTabs(vis, LIST.subjects);
    assert(JSON.stringify(tabs.map((t) => [t.label, t.count])) === JSON.stringify([['All', 5], ['English', 3], ['Quantitative Aptitude', 1]]), `tabs ${JSON.stringify(tabs)}`);
    const c = V.filterCounts(vis);
    assert(c.all === 5 && c.draft === 2 && c.published === 3 && c['needs-hindi'] === 2 && c.archived === 1, `chips ${JSON.stringify(c)}`);
    const s = V.listStats(vis, LIST.missing, 'all');
    assert(s.published === 3 && s.drafts === 2 && s.needHindi === 2 && s.missingTopics === 40, `stats ${JSON.stringify(s)}`);
    assert(V.listStats(V.inSubject(vis, U(2)), LIST.missing, U(2)).missingTopics === 31 && V.listStats(vis, null, 'all').missingTopics === null, 'missing per subject; unknown stays unknown');
    assert(V.filterLessons(vis, 'all', 'chsl').length === 1 && V.filterLessons(vis, 'all', 'percentage').length === 1 && V.filterLessons(vis, 'all', 'LESSON 10').length === 1, 'search: name, path, exam');
    assert(V.LESSON_FILTERS.map((f) => f.label).join() === 'All,Draft,Published,Needs Hindi,Archived', 'the five chips');
    const html = renderToStaticMarkup(h(load(F.list).LessonList, { data: LIST }));
    assert(/<a href="\/admin\/coverage"[^>]*data-stat="missing"/.test(html) && /Topics without a lesson/.test(html), 'Topics without a lesson → Coverage');
    assert(/Show test lessons <span class="tabular-nums">\(<!-- -->1<!-- -->\)/.test(html) || /Show test lessons/.test(html), 'the toggle');
    await fires(() => {
      const bad = loader(STUBS, { [F.view]: swap(read(F.view), 'export const needsHindi = (r: LessonListRow) => isPublished(r) && r.hiState !== "PUBLISHED";', 'export const needsHindi = (r: LessonListRow) => r.hiState === "NONE";') })(F.view);
      assert(bad.filterCounts(vis)['needs-hindi'] === 2, 'needs hindi');
    }, 'Needs Hindi ignores an outdated translation');
    await fires(() => {
      const bad = loader(STUBS, { [F.view]: swap(read(F.view), '.filter((s) => (count.get(s.id) ?? 0) > 0)', '') })(F.view);
      assert(bad.subjectTabs(vis, LIST.subjects).length === 3, 'tabs');
    }, 'an empty subject tab');
  });

  // ------------------------------------------------------------------------------------------------- L-03
  function fakeDb(tables, log) {
    const mk = (name, rows) => {
      const st = { from: 0, to: Infinity };
      const b = new Proxy(
        {},
        {
          get(_, k) {
            if (k === 'then') return (res) => (log.push(name), res({ data: rows.slice(st.from, st.to + 1), error: null }));
            if (k === 'range') return (f, t) => ((st.from = f), (st.to = t), b);
            if (k === 'maybeSingle') return () => b;
            return () => b;
          },
        },
      );
      return b;
    };
    return { from: (t) => mk(t, tables[t] || []), rpc: (fn) => mk(`rpc:${fn}`, tables[`rpc:${fn}`] || []) };
  }
  const tree = new Map([
    [U(1), { id: U(1), parent_id: null, node_type: 'SUBJECT', name: 'English', subject_type: null, root_subject_id: null, display_order: 1 }],
    [U(2), { id: U(2), parent_id: U(1), node_type: 'TOPIC', name: 'Grammar', subject_type: null, root_subject_id: U(1), display_order: 1 }],
    [U(3), { id: U(3), parent_id: U(2), node_type: 'SUBTOPIC', name: 'Articles', subject_type: null, root_subject_id: U(1), display_order: 1 }],
    [U(4), { id: U(4), parent_id: U(3), node_type: 'CONCEPT', name: 'Zero article', subject_type: null, root_subject_id: U(1), display_order: 1 }],
    [U(5), { id: U(5), parent_id: U(2), node_type: 'SUBTOPIC', name: 'Tenses', subject_type: null, root_subject_id: U(1), display_order: 2 }],
    [U(6), { id: U(6), parent_id: U(2), node_type: 'SUBTOPIC', name: 'Voice', subject_type: null, root_subject_id: U(1), display_order: 3 }],
  ]);
  const runReader = async (docCount, src) => {
    const log = [];
    const docs = [
      { id: U(100), canonical_slug: 'articles', status: 'PUBLISHED', current_published_version_id: U(200), node_id: U(3), is_test_content: false, updated_at: '2026-12-01T00:00:00Z', learning_units: null, node: { name: 'Articles' } },
      { id: U(101), canonical_slug: 'zero-article', status: 'PUBLISHED', current_published_version_id: U(201), node_id: U(4), is_test_content: false, updated_at: '2026-12-01T00:00:00Z', learning_units: null, node: { name: 'Zero article' } },
    ];
    for (let i = docs.length; i < docCount; i++) docs.push({ id: U(5000 + i), canonical_slug: `x-${i}`, status: 'PUBLISHED', current_published_version_id: null, node_id: U(5), is_test_content: i % 2 === 0, updated_at: null, learning_units: null, node: null });
    const tables = {
      learning_documents: docs,
      document_versions: [
        { id: U(200), document_id: U(100), version_number: 3, content_format: 'BLOCKS', review_status: 'PUBLISHED', is_published: true, is_current: true, language: 'en', translated_from_version_id: null, updated_at: '2026-12-10T05:00:00Z' },
        { id: U(201), document_id: U(101), version_number: 1, content_format: 'BLOCKS', review_status: 'PUBLISHED', is_published: true, is_current: true, language: 'en', translated_from_version_id: null, updated_at: null },
        { id: U(202), document_id: U(101), version_number: 2, content_format: 'BLOCKS', review_status: 'DRAFT', is_published: false, is_current: false, language: 'en', translated_from_version_id: null, updated_at: null },
      ],
      exam_syllabus_versions: [
        { id: U(300), exam_id: U(400), exam_cycle_id: null, published_at: '2026-01-01', tier: null, exam: { title: 'SSC CGL', is_active: true } },
        { id: U(301), exam_id: U(400), exam_cycle_id: U(9), published_at: '2026-06-01', tier: null, exam: { title: 'SSC CGL', is_active: true } }, // not the course cycle (exam-wide wins)
        { id: U(302), exam_id: U(401), exam_cycle_id: null, published_at: '2026-01-01', tier: null, exam: { title: 'Old exam', is_active: false } },
      ],
      exam_syllabus_nodes: [
        { id: U(500), syllabus_version_id: U(300), exam_syllabus_canonical_mappings: [{ canonical_node_id: U(3) }, { canonical_node_id: U(6) }] },
        { id: U(501), syllabus_version_id: U(301), exam_syllabus_canonical_mappings: [{ canonical_node_id: U(5) }] },
        { id: U(502), syllabus_version_id: U(302), exam_syllabus_canonical_mappings: [{ canonical_node_id: U(5) }] }, // an INACTIVE exam's course
      ],
      'rpc:fn_servable_node_lessons': [{ node_id: U(3) }],
    };
    const db = fakeDb(tables, log);
    let treeReads = 0;
    const S = loader(
      {
        'server-only': {},
        '@/lib/auth/require-admin': { guardAdminAction: async () => ({ ok: true, userId: 'u', userEmail: 'qa@courage-library.test' }) },
        '@/lib/supabase/server': { createAdminServerSupabaseClient: () => db },
        '@/services/lessons/lesson-authoring.service': {
          loadTree: async () => (treeReads++, tree),
          pathOf: (t, id) => {
            const out = [];
            for (let c = t.get(id); c; c = c.parent_id ? t.get(c.parent_id) : undefined) out.unshift(c.name);
            return out.join(' › ');
          },
          examCoverage: async () => [],
        },
      },
      src ? { [F.reader]: src } : {},
    )(F.reader);
    const r = await S.LessonOverviewService.list();
    assert(r.success, JSON.stringify(r));
    return { data: r.data, requests: log.length + treeReads, log };
  };
  await test('L-03 one batched read: requests do not grow with the lessons; explicit Used by; the Coverage rule; read only', async () => {
    const small = await runReader(2);
    const big = await runReader(900);
    assert(small.requests === big.requests && small.data.reads === small.requests && big.data.reads === big.requests, `requests ${small.requests} vs ${big.requests} (reads ${small.data.reads} / ${big.data.reads})`);
    const byId = Object.fromEntries(small.data.rows.map((x) => [x.id, x]));
    assert(JSON.stringify(byId[U(100)].usedBy) === '["SSC CGL"]', `node mapped: ${JSON.stringify(byId[U(100)].usedBy)}`);
    assert(JSON.stringify(byId[U(101)].usedBy) === '["SSC CGL"]', 'a CONCEPT is in the course through its parent');
    assert(byId[U(100)].topicPath === 'English › Grammar › Articles' && byId[U(100)].publishedVersion === 3 && byId[U(101)].hasDraft === true && byId[U(100)].updatedAt === '2026-12-10T05:00:00Z', 'path / version / draft / updated');
    // mapped in the course cycle: Articles (has a lesson), Voice (no lesson) → 1; Tenses is mapped only in another cycle
    assert(small.data.missing && small.data.missing.total === 1 && small.data.missing.bySubject[U(1)] === 1, `missing ${JSON.stringify(small.data.missing)}`);
    assert(small.data.subjects.length === 1 && small.data.subjects[0].name === 'English', 'subjects from the master tree');
    const src = code(read(F.reader));
    assert(/^import "server-only";/.test(read(F.reader)) && !/\.(insert|update|delete|upsert)\(/.test(src) && (src.match(/\.rpc\(/g) || []).length === 1 && /\.rpc\("fn_servable_node_lessons"\)/.test(src), 'read only (one RPC: fn_servable_node_lessons), server-only');
    // RBAC-FIX R-A: admin-only = lessons.edit, a key the Staff preset lacks
    assert(/const auth = await guardAdminAction\(\{ permission: "lessons\.edit" \}\);\s*if \(!auth\.ok\) return null;/.test(src) && !STAFF.includes('lessons.edit') && /static async list\(\)[^{]*\{\s*const c = await ctx\(\);\s*if \(!c\) return fail\("UNAUTHORIZED"/.test(src), 'guard first');
    const rowsMap = src.slice(src.indexOf('const rows: LessonListRow[] = docs.data.map('), src.indexOf('if (missing) for'));
    assert(!/await|\.from\(|\.rpc\(/.test(rowsMap), 'no query inside the row loop');
    await fires(async () => {
      const bad = swap(read(F.reader), 'const rows: LessonListRow[] = docs.data.map((d) => {', 'for (const d of docs.data) await counted(db.from("document_versions").select("id").eq("document_id", d.id));\n    const rows: LessonListRow[] = docs.data.map((d) => {');
      const a = await runReader(2, bad);
      const b = await runReader(50, bad);
      assert(a.requests === b.requests, 'per-row');
    }, 'a per-row query');
    await fires(async () => {
      const bad = swap(read(F.reader), 'for (const id of membershipIds({ id: node.id, nodeType: node.node_type, parentId: node.parent_id }))', 'for (const id of [node.id])');
      const r = await runReader(2, bad);
      assert(JSON.stringify(r.data.rows.find((x) => x.id === U(101)).usedBy) === '["SSC CGL"]', 'concept');
    }, 'a CONCEPT without its parent');
    await fires(async () => {
      const bad = swap(read(F.reader), 'const active = syl.data.filter((v) => one(v.exam)?.is_active === true);', 'const active = syl.data;');
      const r = await runReader(2, bad);
      assert(!r.data.rows.some((x) => x.usedBy.includes('Old exam')) && r.data.missing.total === 1, 'inactive');
    }, 'an inactive exam counted');
    return `${small.requests} requests for 2 lessons and for 900`;
  });

  // ------------------------------------------------------------------------------------------------- E-01
  const META = { title: 'Subject-Verb Agreement' };
  const BLOCKS = [
    { id: 'intro', type: 'heading', level: 2, text: 'Subject-verb agreement.' },
    { id: 'p1', type: 'paragraph', text: 'A verb agrees with its subject.' },
    { id: 't1', type: 'table', headers: ['Subject', 'Verb', 'Note'], rows: [['He', 'is', ''], ['They', 'are', ' ']] },
  ];
  const doc = { id: U(1), slug: 'subject-verb-agreement', title: 'Subject-Verb Agreement', documentType: 'NODE_LESSON', status: 'PUBLISHED', accessLevel: 'FREE', currentFormat: 'BLOCKS', currentVersion: 3, hasDraft: false, nodeId: U(2), hiState: 'NONE' };
  const ctx = { slug: 'subject-verb-agreement', topicPath: 'English › Grammar › Subject-Verb Agreement', usedBy: ['SSC CGL', 'SSC CHSL'], publishedVersionNumber: 3, nextVersionNumber: 4, history: [{ versionNumber: 3, state: 'LIVE', at: '2026-12-10T05:30:00Z' }] };
  const editorData = (o) => ({ document: doc, language: 'en', source: 'PUBLISHED', versionId: U(9), versionNumber: 3, meta: META, blocks: BLOCKS, ...o });
  const renderEditor = (props, src) => renderToStaticMarkup(h(loader(STUBS, src ? { [F.editor]: src } : {})(F.editor).LessonEditor, props));
  const primaries = (html) => (html.match(/adm-btn-primary/g) || []).length;
  const editorRule = (src) => {
    const pub = renderEditor({ data: editorData({}), context: ctx, loadError: null }, src);
    assert(primaries(pub) === 1 && /data-main="check"[^>]*>Check</.test(pub), 'published: one primary, Check');
    assert(/<h1[^>]*>Subject-Verb Agreement<\/h1>/.test(pub), 'H1 = lesson name');
    assert(pub.includes('English › Grammar › Subject-Verb Agreement · Used by SSC CGL, SSC CHSL · 1 min read'), 'meta: path · used by · read time');
    assert(/aria-current="step"[^>]*>(<span[^>]*>[^<]*<\/span>)?Published v3</.test(pub) && pub.includes('Published v4'), 'step bar Published v3 → … → Published v4');
    const slugAt = pub.indexOf('subject-verb-agreement');
    assert(slugAt > pub.indexOf('data-history=""') && pub.indexOf('data-history=""') > 0, 'the slug only under History');
    assert(!/All lessons|href="\/admin\/lessons"|Legacy|Back to|←/.test(pub), 'no back link, no All lessons, no Lessons / Legacy tabs');
    const draft = renderEditor({ data: editorData({ source: 'DRAFT', versionId: U(10), versionNumber: 4 }), context: { ...ctx, history: [] }, loadError: null }, src);
    assert(primaries(draft) === 1 && /data-main="publish"[^>]*>Publish v4…</.test(draft) && /aria-current="step"[^>]*>Published v4</.test(draft), 'draft ready: one primary, Publish v4…');
    const none = renderEditor({ data: editorData({ language: 'hi', source: 'NONE', versionId: null, versionNumber: null, meta: null, blocks: null }), context: { ...ctx, publishedVersionNumber: null, history: [] }, loadError: null }, src);
    assert(primaries(none) === 0 && none.includes('No translation yet') && none.includes(`href="/admin/lessons/${U(1)}/translate"`) && !none.includes('data-steps'), 'no translation yet: no primary, the translation screen link');
    assert(/aria-current="page"[^>]*>Hindi</.test(none) && /href="\/admin\/lessons\/[0-9a-f-]+\?lang=hi"/.test(none), 'English | Hindi tabs (?lang=hi)');
    const err = renderEditor({ data: null, context: null, loadError: 'Could not load the lesson.' }, src);
    assert(primaries(err) === 0, 'load error: no primary');
  };
  await test('E-01 editor: one primary per state, step bar, H1 + meta, slug under History, no back link / tabs', async () => {
    editorRule(read(F.editor));
    const M = C.MAIN_BUTTON;
    const steps = [
      [{ dirty: false, checkedOk: false, source: 'PUBLISHED', hasVersion: true }, 'start', 'check'],
      [{ dirty: false, checkedOk: false, source: 'NONE', hasVersion: false }, 'start', 'check'],
      [{ dirty: true, checkedOk: false, source: 'PUBLISHED', hasVersion: true }, 'editing', 'check'],
      [{ dirty: true, checkedOk: true, source: 'DRAFT', hasVersion: true }, 'checked', 'save'],
      [{ dirty: false, checkedOk: true, source: 'DRAFT', hasVersion: true }, 'ready', 'publish'],
      [{ dirty: false, checkedOk: false, source: 'DRAFT', hasVersion: false }, 'start', 'check'],
    ];
    for (const [s, step, main] of steps) assert(C.editorStep(s) === step && M[step] === main, `${JSON.stringify(s)} → ${C.editorStep(s)}`);
    await fires(() => editorRule(swap(read(F.editor), 'primary={noTranslation || confirm ? undefined : mainButton}', 'primary={mainButton}')), 'a primary on "No Hindi yet"');
    await fires(() => editorRule(swap(read(F.editor), '<PillRouteTabs label="Lesson language"', '<Link href="/admin/lessons">All lessons</Link><PillRouteTabs label="Lesson language"')), 'an All lessons link');
    await fires(() => editorRule(swap(read(F.editor), 'description={metaLine || undefined}', 'description={context?.slug}')), 'the slug as the meta line');
    await fires(() => {
      const bad = loader(STUBS, { [F.check]: swap(read(F.check), 'return s.source === "DRAFT" && s.hasVersion ? "ready" : "start";', 'return s.source === "DRAFT" ? "ready" : "start";') })(F.check);
      assert(bad.editorStep({ dirty: false, checkedOk: false, source: 'DRAFT', hasVersion: false }) === 'start', 'x');
    }, 'publish without a saved version');
  });

  // ------------------------------------------------------------------------------------------------- E-02
  await test('E-02 save / check / publish rules unchanged; one publish confirm; Discard changes is UI only', async () => {
    for (const [f, want] of Object.entries(PIN).slice(0, 3)) assert(sha(read(f)) === want, `${f} changed (${sha(read(f))}): not a UI change`);
    const s = code(read(F.editor));
    assert(/const save = \(\) => \{\s*if \(!check\(\)\) return;/.test(s), 'Save checks first');
    assert(/const v = validateLesson\(o\.meta, o\.blocks\);/.test(s) && (s.match(/saveLessonDraftAction\(/g) || []).length === 1 && (s.match(/publishLessonAction\(/g) || []).length === 1, 'the same validator; one save call, one publish call');
    assert(/const r = await publishLessonAction\(id, data\.versionId\);/.test(s) && /main === "check" \? \([\s\S]*?\) : main === "save" \? \([\s\S]*?\) : \([\s\S]*?onClick=\{\(\) => setConfirm\("publish"\)\}/.test(s), 'publish = the saved version, only from the ready step, through the confirm');
    assert(/\{published \? `Students will see \$\{nextLabel\} instead of v\$\{published\}\.` : `Students will see \$\{nextLabel\}\.`\}/.test(s) && (s.match(/onClick=\{publish\}/g) || []).length === 1, 'one confirm: "Students will see vN+1 instead of vN."');
    const discard = s.slice(s.indexOf('const discard = () => {'), s.indexOf('const goToLine'));
    assert(/setJson\(initial\)/.test(discard) && !/Action\(|start\(/.test(discard) && (s.match(/onClick=\{discard\}/g) || []).length === 1 && /onClick=\{\(\) => setConfirm\("discard"\)\}/.test(s) && /Discard changes/.test(s) && !/Discard draft/.test(s), 'Discard changes: a confirm, then UI only');
    const draftHtml = renderToStaticMarkup(h(load(F.editor).LessonEditor, { data: { document: { id: U(1), slug: 's', title: 'T', documentType: 'NODE_LESSON', status: 'PUBLISHED', accessLevel: 'FREE', currentFormat: 'BLOCKS', currentVersion: 3, hasDraft: true, nodeId: null, hiState: 'NONE' }, language: 'en', source: 'DRAFT', versionId: U(10), versionNumber: 4, meta: { title: 'T' }, blocks: [{ id: 'p', type: 'paragraph', text: 'x' }] }, context: null, loadError: null }));
    assert(!/data-discard/.test(draftHtml), 'Discard changes only after an edit');
    await fires(() => {
      const bad = swap(read(F.editor), '  const save = () => {\n    if (!check()) return;', '  const save = () => {');
      assert(/const save = \(\) => \{\s*if \(!check\(\)\) return;/.test(code(bad)), 'x');
    }, 'save without a check');
    await fires(() => {
      const bad = code(swap(read(F.editor), '    setJson(initial);\n    setChecked(null);', '    start(async () => { await saveLessonDraftAction(id, data.language, initial); });\n    setJson(initial);\n    setChecked(null);'));
      const d = bad.slice(bad.indexOf('const discard = () => {'), bad.indexOf('const goToLine'));
      assert(!/Action\(|start\(/.test(d), 'x');
    }, 'discard writes');
  });

  // ------------------------------------------------------------------------------------------------- W-01
  await test('W-01 the two warnings: title repeated, empty table column — advice only, never blocking, no content edits', async () => {
    const text = JSON.stringify({ meta: META, blocks: BLOCKS }, null, 2);
    const w = C.lessonWarnings(META, BLOCKS, text);
    assert(w.map((x) => x.code).join() === 'TITLE_REPEATED,EMPTY_TABLE_COLUMN' && w.every((x) => typeof x.line === 'number'), JSON.stringify(w));
    assert(/first heading repeats the title/.test(w[0].message) && /table column is empty: “Note”/.test(w[1].message), 'plain words');
    const fine = [{ id: 'a', type: 'heading', level: 2, text: 'Why agreement matters' }, { id: 't', type: 'table', headers: ['A', 'B'], rows: [['1', ''], ['', '2']] }];
    assert(C.lessonWarnings(META, fine, '').length === 0, 'no false warning');
    assert(B.validateLesson(META, BLOCKS).ok === true, 'a lesson with both warnings still passes the (unchanged) validator');
    const html = renderToStaticMarkup(h(load(F.editor).LessonEditor, { data: editorData({}), context: ctx, loadError: null }));
    assert(/data-warning="TITLE_REPEATED"/.test(html) && /data-warning="EMPTY_TABLE_COLUMN"/.test(html) && /does not stop saving or publishing/.test(html) && /data-main="check"/.test(html), 'shown, and the main button is unchanged');
    const s = code(read(F.editor));
    assert(/setChecked\(\{ json, ok: true, problems: \[\], warnings: lessonWarnings\(v\.meta, v\.blocks, json\) \}\);/.test(s), 'Check passes with warnings');
    const previewRule = (src) => assert(!/setPreview\(null\)/.test(code(src)) && /setPreview\(\{ meta: v\.meta, blocks: v\.blocks \}\);/.test(code(src)), 'a failed Check keeps the last good preview');
    previewRule(read(F.editor));
    await fires(() => previewRule(swap(read(F.editor), '      return null; // the preview keeps', '      setPreview(null);\n      return null; // the preview keeps')), 'a failed Check blanks the preview');
    assert(!/warnings/.test(read(F.check).slice(read(F.check).indexOf('export function editorStep'), read(F.check).indexOf('export const MAIN_BUTTON'))), 'the step ignores warnings');
    const cv = code(read(F.check));
    assert(!/import\s+(?!type)[^;]*from\s+"@\/(services|app)|fetch\(|\.rpc\(|Action\(/.test(cv), 'the warnings read and write nothing');
    // describeProblem: plain words + line
    const txt = '{\n  "meta": { "title": "T" },\n  "blocks": [\n    { "id": "t1", "type": "table", "headers": ["A"], "rows": [["x", "y"]] }\n  ]\n}';
    const p = C.describeProblem({ path: '$.blocks[0].rows[0]', code: 'SHAPE', message: 'Each row has one cell per header.' }, txt, JSON.parse(txt).blocks);
    assert(p.where === 'Block 1 (table “t1”) › row 1' && p.line === 4, JSON.stringify(p));
    assert(C.jsonErrorLine('a\nb\nc', 'Unexpected token at position 3') === 2 && C.jsonErrorLine('', 'x (line 7 column 2)') === 7, 'JSON error line');
    assert(C.canonicalJson('{"b":1,"a":[2,{"d":1,"c":2}]}') === C.canonicalJson('{ "a": [2, { "c": 2, "d": 1 }], "b": 1 }') && C.canonicalJson('{"a":1}') !== C.canonicalJson('{"a":2}'), 'changed = content, not key order / spacing');
    await fires(() => {
      const bad = swap(read(F.editor), 'setChecked({ json, ok: true, problems: [], warnings: lessonWarnings(v.meta, v.blocks, json) });', 'setChecked({ json, ok: lessonWarnings(v.meta, v.blocks, json).length === 0, problems: [], warnings: lessonWarnings(v.meta, v.blocks, json) });');
      assert(/setChecked\(\{ json, ok: true, problems: \[\], warnings: lessonWarnings\(v\.meta, v\.blocks, json\) \}\);/.test(code(bad)), 'x');
    }, 'a warning that blocks');
    await fires(() => {
      const bad = loader(STUBS, { [F.check]: swap(read(F.check), 'plainTitle(h.text) === plainTitle(meta.title)', 'h.text === meta.title') })(F.check);
      assert(bad.lessonWarnings(META, BLOCKS, text).some((x) => x.code === 'TITLE_REPEATED'), 'x');
    }, 'title repeat missed on case / punctuation');
  });

  // ------------------------------------------------------------------------------------------------- G-01
  const navRule = (navSrc, legacySrc, redirSrc) => {
    const nav = code(navSrc);
    assert(!/lessons\/legacy", (access|permission)/.test(nav) && !/Legacy \(read only\)/.test(nav), 'no Legacy tab');
    // RBAC-FIX R-A: ADMIN_ONLY_ROUTES → ROUTE_PERMISSIONS; the old address keeps a key the Staff preset lacks
    const route = /  \["\/admin\/lessons\/legacy", "([a-z_.]+)"\],/.exec(navSrc.slice(navSrc.indexOf('export const ROUTE_PERMISSIONS')));
    assert(route && route[1] === 'lessons.edit' && !STAFF.includes(route[1]), 'ADMIN_ONLY_ROUTES keeps the old address');
    const lg = code(legacySrc);
    assert(/export default async function LegacyLessonsPage\(\) \{\s*await requireAdminPage\(\{ permission: "lessons\.edit", path: "\/admin\/lessons\/legacy" \}\);\s*redirect\("\/admin\/lessons"\);\s*\}/.test(lg) && !/supabase|\.from\(|Service/.test(lg), 'legacy: guard FIRST, then the redirect, no reads');
    assert(/\{ from: "\/admin\/content", to: "\/admin\/lessons" \}/.test(redirSrc) && /\{ from: "\/admin\/content\/topics", to: "\/admin\/lessons" \}/.test(redirSrc) && !/to: "\/admin\/lessons\/legacy"/.test(redirSrc), 'old addresses → /admin/lessons in one hop');
  };
  await test('G-01 Legacy retired: no tab; guard-first redirect; one-hop redirects; admin-only + SEC-1C count unchanged', async () => {
    navRule(read(F.nav), read(F.legacy), read(F.redirects));
    assert(/content: "\/admin\/lessons",/.test(read(F.site)), 'config/site.ts');
    assert(/'\/admin\/lessons\/legacy': \['"Lessons" heading \(after the redirect, ADMIN-UX-9\)', H\(\/\^Lessons\$\/\)\]/.test(read(F.signedSmoke)), 'signed-in smoke follows the redirect');
    const pages = [];
    const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : e.name === 'page.tsx' && pages.push(`${d}/${e.name}`)));
    walk('app/(site)/admin');
    assert(pages.includes('app/(site)/admin/lessons/legacy/page.tsx'), 'the legacy page file stays (SEC-1C inventory)');
    const legacy = read(F.legacy);
    await fires(() => navRule(swap(read(F.nav), '        // ADMIN-UX-9 (owner, 14 Dec 2026): no route tabs', '        tabs: [{ label: "Lessons", href: "/admin/lessons", permission: "lessons.edit" }, { label: "Legacy (read only)", href: "/admin/lessons/legacy", permission: "lessons.edit" }],\n        // ADMIN-UX-9 (owner, 14 Dec 2026): no route tabs'), legacy, read(F.redirects)), 'the tab back');
    await fires(() => navRule(read(F.nav), swap(legacy, '  await requireAdminPage({ permission: "lessons.edit", path: "/admin/lessons/legacy" }); // admin only\n  redirect("/admin/lessons");', '  redirect("/admin/lessons");\n  await requireAdminPage({ permission: "lessons.edit", path: "/admin/lessons/legacy" });'), read(F.redirects)), 'redirect before the guard');
    await fires(() => navRule(swap(read(F.nav), '["/admin/lessons/legacy", "lessons.edit"]', '["/admin/lessons/legacy", "questions.view"]'), legacy, read(F.redirects)), 'the old address opened to staff');
    await fires(() => navRule(read(F.nav), legacy, swap(read(F.redirects), '{ from: "/admin/content", to: "/admin/lessons" }', '{ from: "/admin/content", to: "/admin/lessons/legacy" }')), 'a two-hop redirect');
  });

  // ------------------------------------------------------------------------------------------------- T-01
  await test('T-01 top bar untouched; "Content / Lessons" on the list, "Content / ‹lesson title›" on a lesson (AdminCrumbLabel); no in-page path', async () => {
    for (const f of ['components/admin/admin-top-header.tsx', 'components/admin/admin-section-bar.tsx', 'components/admin/pill-tabs.tsx', 'components/admin/studio/studio-page.tsx']) assert(sha(read(f)) === PIN[f], `${f} changed`);
    const N = loader({})(F.nav);
    const nav = N.navForRole ? N.navForRole('admin', {}) : N.NAV ?? N.ADMIN_NAV;
    const groups = Array.isArray(nav) ? nav : Object.values(N).find((v) => Array.isArray(v) && v[0] && v[0].items);
    for (const p of ['/admin/lessons', `/admin/lessons/${U(1)}`, `/admin/lessons/${U(1)}?lang=hi`]) {
      const crumbs = N.breadcrumbs(p.split('?')[0], groups);
      assert(crumbs.map((c) => c.label).join(' / ') === 'Content / Lessons', `${p}: ${crumbs.map((c) => c.label).join(' / ')}`);
    }
    const item = groups.flatMap((g) => g.items).find((i) => i.href === '/admin/lessons');
    assert(!(item.tabs && item.tabs.length > 1) && (item.actions || []).every((a) => a.inPage), 'the section bar draws nothing for Lessons (no tabs, in-page action only)');
    assert(!/breadcrumb|Breadcrumb|aria-label="Breadcrumb"/.test(read(F.editor) + read(F.list) + read(F.listPage)), 'no in-page breadcrumb (#134)');
    // the crumb: the lesson page (executed) sets ADMIN-UX-8's label to the lesson title; the top bar's own helpers apply it
    const CL = loader({})('lib/admin/crumb-label.ts');
    const crumbRule = (pageSrc, listSrc, editorSrc) => {
      const stubs = {
        ...STUBS,
        '@/lib/auth/require-admin': { requireAdminPage: async () => ({ userId: 'u' }) },
        '@/services/lessons/lesson-admin.service': { LessonAdminService: { getEditor: async () => ({ success: true, data: editorData({}) }) } },
        '@/services/lessons/lesson-overview.service': { LessonOverviewService: { editorContext: async () => ({ success: true, data: ctx }) } },
        '@/components/admin/lessons/lesson-editor': { LessonEditor: () => h('div', { 'data-editor-stub': '' }) },
        '@/components/admin/admin-crumb-label': { AdminCrumbLabel: ({ label }) => h('i', { 'data-crumb-label': label }) },
      };
      return (async () => {
        const P = loader(stubs, { [F.editPage]: pageSrc })(F.editPage);
        const html = renderToStaticMarkup(await P.default({ params: Promise.resolve({ id: U(1) }), searchParams: Promise.resolve({}) }));
        const labels = [...html.matchAll(/data-crumb-label="([^"]*)"/g)].map((m) => m[1]);
        assert(labels.length === 1 && labels[0] === 'Subject-Verb Agreement' && html.includes('data-editor-stub'), `lesson page: one crumb label = the lesson title (got ${JSON.stringify(labels)})`);
        assert(/import \{ AdminCrumbLabel \} from "@\/components\/admin\/admin-crumb-label";/.test(pageSrc), "ADMIN-UX-8's crumb label (no copy)");
        assert(!/AdminCrumbLabel|setCrumbLabel/.test(code(listSrc) + code(editorSrc)), 'the list page and the client editor set no crumb');
        const at = `/admin/lessons/${U(1)}`;
        CL.setCrumbLabel(at, labels[0]);
        const st = CL.getCrumbLabelState();
        const lesson = CL.withCrumbLabel(N.breadcrumbs(at, groups), CL.crumbLabelFor(st, at));
        const list = CL.withCrumbLabel(N.breadcrumbs('/admin/lessons', groups), CL.crumbLabelFor(st, '/admin/lessons'));
        CL.clearCrumbLabel(at);
        assert(lesson.map((c) => c.label).join(' / ') === 'Content / Subject-Verb Agreement' && lesson[lesson.length - 1].href === '/admin/lessons', `lesson top bar: ${lesson.map((c) => `${c.label}(${c.href})`).join(' / ')}`);
        assert(list.map((c) => c.label).join(' / ') === 'Content / Lessons', 'the list keeps Content / Lessons');
      })();
    };
    await crumbRule(read(F.editPage), read(F.listPage), read(F.editor));
    await fires(() => crumbRule(swap(read(F.editPage), '      {crumbTitle && <AdminCrumbLabel label={crumbTitle} />}\n', ''), read(F.listPage), read(F.editor)), 'no crumb label');
    await fires(() => crumbRule(swap(read(F.editPage), 'const crumbTitle = r.success ? r.data.document.title : null;', 'const crumbTitle = r.success ? r.data.document.slug : null;'), read(F.listPage), read(F.editor)), 'the slug as the crumb');
    await fires(() => crumbRule(read(F.editPage), swap(read(F.listPage), '      <LessonsHeader />', '      <AdminCrumbLabel label="All lessons" />\n      <LessonsHeader />'), read(F.editor)), 'a crumb on the list');
  });

  // ------------------------------------------------------------------------------------------------- B-01
  await test('B-01 students unchanged: renderer, lesson page, its service byte-identical; /learn budgets unchanged', async () => {
    for (const f of ['components/learning/lesson-blocks-renderer.tsx', 'components/learning/master-lesson-page.tsx', 'services/learning/master-lesson.service.ts', 'services/learning/coverage.service.ts', 'services/learning/exam-membership.service.ts', 'app/(site)/admin/lessons/[id]/translate/page.tsx', 'components/admin/lessons/lesson-translation.tsx']) assert(sha(read(f)) === PIN[f], `${f} changed (${sha(read(f))})`);
    const b = JSON.parse(read('scripts/perf/route-budgets.json')).routes;
    assert(b['/learn/[...path]'].max === 112 && b['/hi/learn/[...path]'].max === 112 && b['/exams/[slug]/[moduleSlug]/[...rest]'].max === 110, 'budgets unchanged');
  });

  // ------------------------------------------------------------------------------------------------- F-01
  const fxRule = (src, smoke) => {
    assert(exists(F.fixtureLayout) && !exists('app/(lessons-fixture)/layout.tsx') && !exists('app/(lessons-fixture)/dev/lessons-fixture/page.tsx'), 'fixture-only extensions');
    const c = code(src);
    assert(/if \(process\.env\.APP_ENV === "production" \|\| process\.env\.EXAM_UX_FIXTURE !== "1"\) notFound\(\);/.test(c) && c.indexOf('notFound();') < c.indexOf('searchParams;'), '404 unless a fixture build; never on production; first');
    assert(!/@\/lib\/supabase|@\/services\/|\.from\(|\.rpc\(|cookies\(|headers\(/.test(c), 'no server read');
    assert(/const lx = await get\('\/dev\/lessons-fixture'\);/.test(smoke) && /lx\.status === 404 && !\/data-lessons-fixture\|data-lesson-list\|data-lesson-editor\/\.test\(lxBody\)/.test(smoke), 'prod-smoke checks the 404');
  };
  await test('F-01 screenshot fixture: fixture builds only, 404 on production, no reads; prod-smoke checks it', async () => {
    fxRule(read(F.fixture), read(F.smoke));
    await fires(() => fxRule(swap(read(F.fixture), 'if (process.env.APP_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();', ''), read(F.smoke)), 'no 404 guard');
    await fires(() => fxRule(swap(read(F.fixture), 'import { notFound } from "next/navigation";', 'import { notFound } from "next/navigation";\nimport { LessonOverviewService } from "@/services/lessons/lesson-overview.service";'), read(F.smoke)), 'a server read');
    await fires(() => fxRule(read(F.fixture), swap(read(F.smoke), "const lx = await get('/dev/lessons-fixture');", "const lx = { status: 404, text: async () => '' };")), 'smoke check not run');
  });

  console.log(`\nADMIN-UX-9 offline: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
