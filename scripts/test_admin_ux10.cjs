#!/usr/bin/env node
/**
 * ADMIN-UX-10 — Admin › Content › Master tree redesign (owner design #146), offline gate with negative controls.
 *   U-01 browse: the tree rows carry name, Hindi name and small signs only — no L1/L2/L3 badges, no slug, no "No lesson"
 *        text, no ↑ ↓ +; the header has ONE primary ("Add topic") and "Reorder" as a secondary; 4 counts, no coloured dots
 *   U-02 reorder: ↑ ↓ exist ONLY in Reorder mode (named buttons, keyboard reachable), with Save order / Cancel
 *   U-03 inactive and merged nodes are hidden by default (filter "All"); the Inactive filter shows them
 *   U-04 destructive actions ask in the page and show what they affect: Make inactive (new) with the counts, Move with the
 *        new path, Merge with the counts + the unchanged reason length + typed word; no browser dialog anywhere
 *   U-05 a subject or a concept (no question column) shows NO question count — child counts instead; never an estimate
 *   U-06 no per-row queries: the tree uses the page's 3 existing loads; ONE node's counts load on selection (≤ 3
 *        queries: level, question count, exams); history (1 query) loads only when opened
 *   U-07 the new read is admin only: TaxonomyService.nodeUsage / nodeHistory and loadTaxonomyNodeInfoAction refuse staff
 *        (the tree reads that allow staff are unchanged)
 *   U-08 read only and UI only: the new service methods never write; taxonomy.rules.ts and every existing service
 *        method are byte-identical to main (pinned hashes)
 *   U-09 the panel: exams labelled Published / Draft and "maps this node" / "via a parent"; History says "Reorders show
 *        on the parent."; a missing Hindi name shows "No Hindi name yet"; the two definitions (§3) in one shared helper
 *   U-10 phone: tree first, the panel full screen with a Back button
 *   U-11 the screenshot fixture: fixture builds only, 404 on production, no server read; prod-smoke checks the 404
 * Run: node scripts/test_admin_ux10.cjs
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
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

const UI = 'app/(site)/admin/master-tree/taxonomy-manager.tsx';
const PAGE = 'app/(site)/admin/master-tree/page.tsx';
const ACTIONS = 'app/(site)/admin/taxonomy/actions.ts';
const SERVICE = 'services/taxonomy/taxonomy.service.ts';
const RULES = 'services/taxonomy/taxonomy.rules.ts';
const PANEL = 'lib/taxonomy/node-panel.ts';
const FX = 'app/(master-tree-fixture)/dev/master-tree-fixture/page.fixture.tsx';

/** main c34883e3 — a change here is a taxonomy rule / write-path change, not UI (ADMIN-UX-10 HARD STOP) */
// RBAC-FIX R-A (owner GO 20 Dec 2026): serviceRest re-pinned (guard names its permission) — the only change is requireAdmin's
// argument: () → 'taxonomy.manage' (14 writes), { allowStaff: true } → TREE_READ (4 tree reads) + that list and its type imports
const PIN = { rules: 'b79978b22ab865e1', serviceRest: '506e6c38280fd438' };
const STAFF_U10 = require('./lib/rbac-access-fixture.cjs').readPresets(ROOT).presets.staff.permissions;
/** the service without the ADMIN-UX-10 block and its one type import: what main had */
const serviceRest = (s) =>
  s.replace(/\nimport type \{ NodeHistoryEntry, NodeUsage, NodeUsageExam \} from '@\/lib\/taxonomy\/node-panel';/, '').replace(/  \/\*\*\n   \* ADMIN-UX-10: the selected node's usage[\s\S]*?\n  static deactivate\(/, '  static deactivate(');

// ------------------------------------------------------------------ the screen, rendered with made-up nodes
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const node = (n, parent, type, name, slug, o = {}) => ({
  id: U(n), parentId: parent === null ? null : U(parent), rootSubjectId: type === 'SUBJECT' ? null : U(1), name, slug, nodeType: type, depth: 1, path: `p.${slug}`,
  displayOrder: n, isActive: true, nameHi: null, subjectType: null, stateCode: null, mergedInto: null, isInternal: false, lessonAtTopic: false, ...o,
});
const FLAT = [
  node(1, null, 'SUBJECT', 'Quant Subject', 'quant-subject', { subjectType: 'APTITUDE' }),
  node(2, null, 'SUBJECT', 'Second Subject', 'second-subject'),
  node(10, 1, 'TOPIC', 'Topic Alpha', 'topic-alpha-slug', { nameHi: 'HINDI-ALPHA' }),
  node(11, 10, 'SUBTOPIC', 'Sub Alpha One', 'sub-alpha-one-slug'),
  node(12, 11, 'CONCEPT', 'Concept Alpha', 'concept-alpha-slug'),
  node(20, 1, 'TOPIC', 'Topic Beta', 'topic-beta-slug', { nameHi: 'HINDI-BETA' }),
  node(30, 1, 'TOPIC', 'Gone Topic', 'gone-topic-slug', { isActive: false }),
  node(31, 1, 'TOPIC', 'Merged Topic', 'merged-topic-slug', { isActive: false, mergedInto: U(10) }),
  node(40, 1, 'TOPIC', 'Legacy Bucket', 'legacy-bucket-slug', { isInternal: true }),
];
const tree = () => {
  const byId = new Map(FLAT.map((n) => [n.id, { ...n, children: [] }]));
  const roots = [];
  byId.forEach((n) => (n.parentId ? byId.get(n.parentId).children.push(n) : roots.push(n)));
  return roots;
};
const ALIASES = [{ id: U(901), nodeId: U(10), alias: 'Alpha alias', normalized: 'alpha alias', language: 'en', source: 'OWNER' }];
const LESSONS = { [U(10)]: 'PUBLISHED', [U(11)]: 'DRAFT' };
const EXAMS = [
  { examTitle: 'Exam One', versionNumber: 3, status: 'PUBLISHED', via: 'NODE' },
  { examTitle: 'Exam Two', versionNumber: 1, status: 'DRAFT', via: 'ANCESTOR' },
];
const USAGE = {
  [U(1)]: { nodeId: U(1), questions: null, exams: EXAMS },
  [U(10)]: { nodeId: U(10), questions: 148, exams: EXAMS },
  [U(12)]: { nodeId: U(12), questions: null, exams: [] },
};
const actionCalls = [];
const UI_STUBS = {
  'next/link': { __esModule: true, default: ({ href, children, prefetch, ...p }) => h('a', { href, ...p }, children) },
  'next/navigation': { useRouter: () => ({ push() {}, refresh() {} }) },
  '@/app/(site)/admin/taxonomy/actions': new Proxy({}, { get: (_, k) => (k === '__esModule' ? false : async (...a) => (actionCalls.push([k, a]), { success: false, error: 'stub' })) }),
  '@/components/admin/studio/studio-drawer': { StudioDrawer: ({ children }) => h('div', { 'data-drawer': '' }, children) },
};
const render = (src, fixture) => {
  const load = loader(UI_STUBS, src ? { [UI]: src } : {});
  const { TaxonomyManager } = load(UI);
  return renderToStaticMarkup(h(TaxonomyManager, { tree: tree(), aliases: ALIASES, lessonStatus: LESSONS, loadError: null, fixture: { usage: USAGE, subjectId: U(1), ...fixture } }));
};
const treeHtml = (html) => {
  const at = html.indexOf('data-master-tree=""');
  assert(at > 0, 'no tree rendered');
  const ul = html.lastIndexOf('<ul', at);
  let depth = 0;
  for (let i = ul; i < html.length; i++) {
    if (html.startsWith('<ul', i)) depth++;
    else if (html.startsWith('</ul>', i) && --depth === 0) return html.slice(ul, i + 5);
  }
  throw new Error('tree not closed');
};
const section = (html, marker) => {
  const at = html.indexOf(marker);
  assert(at > 0, `no ${marker}`);
  const start = html.lastIndexOf('<section', at);
  return html.slice(start, html.indexOf('</section>', at) + 10);
};

(async () => {
  console.log('ADMIN-UX-10 master tree (offline)');
  const ui = read(UI);

  await test('U-01 browse: rows show name, Hindi name, small signs only; header 1 primary (Add topic) + Reorder; 4 counts, no dots', async () => {
    const rule = (src) => {
      const html = render(src, {});
      const t = treeHtml(html);
      for (const bad of [/\bL[1-4]\b/, /L2 Topic|L3 Subtopic|L4 Concept/, /-slug\b/, /No lesson/, /Move [^"]+ (up|down)/, /Add a child/, /Lesson draft/]) assert(!bad.test(t), `row shows ${bad}`);
      assert(/Topic Alpha/.test(t) && /HINDI-ALPHA/.test(t) && /Sub Alpha One|aria-expanded="false"/.test(t), 'name + Hindi name');
      assert(/<span class="sr-only">Lesson published<\/span>/.test(t) && /Alpha alias|1<span class="sr-only"> alias<\/span>/.test(t) && />Internal</.test(t), 'signs: published dot (with text), alias count, Internal tag');
      const header = html.slice(html.indexOf('data-studio-header'), html.indexOf('data-studio-stats'));
      assert((header.match(/Add topic/g) || []).length === 1 && /Reorder/.test(header), 'header actions');
      const stats = html.slice(html.indexOf('data-studio-stats=""'), html.indexOf('role="status"'));
      const labels = ['Topics · subtopics', 'Have a lesson', 'Missing a Hindi name', 'Aliases'];
      assert(labels.every((l) => stats.includes(l)) && !/Concepts|Inactive|Subjects/.test(stats) && !/rounded-full bg-/.test(stats), 'the 4 counts, no Concepts / Inactive tile, no coloured dots');
      assert(/\+?<\/svg> Subject<\/button><\/div>/.test(html.slice(html.indexOf('data-subject-tabs'))), 'a quiet "+ Subject" ends the tabs');
      // values: active topics + subtopics in the subject = Alpha, Beta, Legacy, Sub Alpha One = 4; published = 1 (Alpha); no Hindi = Sub Alpha One (Legacy is internal) = 1
      // ADMIN-CONSISTENCY-1: the shared tile puts the number on top, the label below
      assert(/>4<\/span><span[^>]*>Topics · subtopics</.test(stats) && />1<\/span><span[^>]*>Have a lesson</.test(stats) && />1<\/span><span[^>]*>Missing a Hindi name</.test(stats), 'count values');
    };
    rule();
    await fires(() => rule(swap(ui, '<span className="ml-auto flex shrink-0 items-center gap-2 pl-2" data-row-signs="">', '<span>{node.slug}</span><span className="ml-auto flex shrink-0 items-center gap-2 pl-2" data-row-signs="">')), 'slug in a row');
    await fires(() => rule(swap(ui, '            {reordering && (\n              <span className="flex shrink-0 items-center">', '            {true && (\n              <span className="flex shrink-0 items-center">')), 'arrows in browse');
    await fires(() => rule(swap(ui, '{ key: "ALIASES", label: "Aliases", value: aliasCount },', '{ key: "ALIASES", label: "Aliases", value: aliasCount },\n      { key: "INACTIVE", label: "Inactive", value: 0, tone: "red" },')), 'an Inactive tile');
    return 'rows, header, counts';
  });

  await test('U-02 reorder mode: ↑ ↓ only here, named and keyboard reachable; Save order / Cancel; no row selection', async () => {
    const rule = (src) => {
      const html = render(src, { reorder: true });
      const t = treeHtml(html);
      const ups = t.match(/<button type="button" data-reorder="up"[^>]*aria-label="Move [^"]+ up"/g) || [];
      const downs = t.match(/<button type="button" data-reorder="down"[^>]*aria-label="Move [^"]+ down"/g) || [];
      assert(ups.length >= 3 && ups.length === downs.length, `arrow buttons: ${ups.length} / ${downs.length}`);
      assert(!/tabindex="-1"/.test(t), 'arrows stay in the Tab order');
      assert(/data-reorder-bar=""[\s\S]{0,600}>Cancel<[\s\S]{0,300}>Save order</.test(html), 'Save order / Cancel');
      assert(!/aria-current|data-node-panel/.test(html), 'no selection / panel while reordering');
      const c = code(src || ui);
      assert(/reorderTaxonomyNodesAction\(pid, ids\)/.test(c) && !/reorderTaxonomyNodesAction\([^)]*\)[\s\S]{0,40}moveInDraft/.test(c) && /const moveInDraft[\s\S]{0,900}setDraftOrder/.test(c) && !/const moveInDraft[\s\S]{0,900}reorderTaxonomyNodesAction/.test(c), 'arrows change a draft; only Save order writes');
    };
    rule();
    await fires(() => rule(swap(ui, '    setDraftOrder((prev) => ({ ...prev, [parent.id]: ids }));', '    reorderTaxonomyNodesAction(parent.id, ids);\n    setDraftOrder((prev) => ({ ...prev, [parent.id]: ids }));')), 'an arrow saves at once');
    await fires(() => rule(swap(ui, '                  data-reorder="up"\n', '                  data-reorder="up"\n                  tabIndex={-1}\n')), 'arrows out of the Tab order');
    return 'draft until Save order';
  });

  await test('U-03 inactive and merged hidden by default; the Inactive filter shows them', async () => {
    const rule = (src) => {
      const t = treeHtml(render(src, {}));
      assert(!/Gone Topic|Merged Topic/.test(t), 'inactive / merged rows shown by default');
      assert(/useState<Filter>\("all"\)/.test(src || ui) && /if \(filter === "inactive"\) return hiddenByDefault\(n\);/.test(src || ui), 'default All; Inactive filter = inactive + merged');
      const P = loader()(PANEL);
      assert(P.hiddenByDefault({ isActive: false, mergedInto: null }) && P.hiddenByDefault({ isActive: true, mergedInto: 'x' }) && !P.hiddenByDefault({ isActive: true, mergedInto: null }), 'helper');
    };
    rule();
    await fires(() => rule(swap(ui, 'if (filter === "all") return !chainHidden(n);', 'if (filter === "all") return true;')), 'inactive shown by default');
    return 'hidden by default';
  });

  await test('U-04 destructive actions: in-page confirms that show the impact; merge keeps reason length + typed word; no browser dialog', async () => {
    const rule = (src) => {
      const s = src || ui;
      assert(!/window\.confirm|\bconfirm\(|alert\(|prompt\(/.test(code(s)), 'browser dialog');
      const inactive = section(render(src, { selectedId: U(10), panelMode: 'inactive' }), 'data-confirm="inactive"');
      assert(/148 questions filed on this topic/.test(inactive) && /2 exam syllabi use it \(1 published, 1 draft\)/.test(inactive) && /Below it: 1 subtopic, 1 concept/.test(inactive) && /1 alias/.test(inactive), 'inactive confirm shows the counts');
      assert(/>Make inactive<\/button>/.test(inactive) && />Cancel</.test(inactive), 'confirm + cancel');
      const merge = section(render(src, { selectedId: U(10), panelMode: 'merge' }), 'data-confirm="merge"');
      assert(/148 questions/.test(merge) && /Reason \(at least 5 characters\)/.test(merge) && /Type MERGE to confirm/.test(merge) && /disabled=""[^>]*>Merge</.test(merge), 'merge: impact + reason + word, disabled until filled');
      assert(/disabled=\{pending \|\| !mergeTarget \|\| mergeReason\.trim\(\)\.length < MERGE_REASON_MIN \|\| mergeWord !== MERGE_CONFIRM_WORD\}/.test(s), 'merge gating unchanged');
      const move = section(render(src, { selectedId: U(10), panelMode: 'move' }), 'data-confirm="move"');
      assert(/New parent/.test(move) && /Confirm move/.test(move), 'move confirm');
      assert(/data-confirm="inactive"[\s\S]{0,900}disabled=\{pending \|\| !usage\}[\s\S]{0,200}setTaxonomyNodeActiveAction\(node\.id, false\)/.test(s) && (s.match(/setTaxonomyNodeActiveAction\(node\.id, false\)/g) || []).length === 1, 'deactivate only from the confirm, only once the impact is loaded');
    };
    rule();
    await fires(() => rule(swap(ui, "It leaves the tree (find it again under the Inactive filter). Nothing is deleted; what points here stays. What it affects:</p>\n            <Impact node={node} usage={usage} usageError={usageError} aliasCount={aliases.length} />", 'It leaves the tree.</p>')), 'inactive confirm without counts');
    await fires(() => rule(swap(ui, 'mergeReason.trim().length < MERGE_REASON_MIN || mergeWord', 'mergeReason.trim().length < 1 || mergeWord')), 'weaker merge gate');
    await fires(() => rule(ui.replace('const open = (m: PanelMode) => {', 'const zap = () => window.confirm("x");\n  const open = (m: PanelMode) => {')), 'a browser dialog');
    return 'inactive, move, merge';
  });

  await test('U-05 subject / concept: no question column → no question count (child counts instead); topic shows it', async () => {
    const rule = (src) => {
      const subj = section(render(src, { selectedId: U(1) }), 'data-panel-counts=""');
      assert(!/data-count="questions"|Questions/.test(subj) && /data-count="children"[\s\S]{0,200}3 topics · 1 subtopic/.test(subj), 'subject: child counts, no question count');
      const concept = render(src, { selectedId: U(12), panelMode: 'inactive' });
      assert(!/data-count="questions"/.test(section(concept, 'data-panel-counts=""')) && !/data-impact-questions/.test(concept), 'concept: none, also in the impact');
      assert(/data-count="questions"[\s\S]{0,200}>148</.test(section(render(src, { selectedId: U(10) }), 'data-panel-counts=""')), 'topic: the count');
      const P = loader()(PANEL);
      assert(['TOPIC', 'SUBTOPIC'].every(P.hasQuestionColumn) && !['SUBJECT', 'CONCEPT'].some(P.hasQuestionColumn), 'helper');
    };
    rule();
    await fires(() => rule(swap(ui, '{hasQuestionColumn(node.nodeType) ? (', '{true ? (')), 'question count on a subject');
    return 'never estimated';
  });

  await test('U-06 no per-row queries: the page keeps its 3 loads; one node\'s counts on selection (≤ 3 queries); history on open', async () => {
    const rule = (uiSrc, svcSrc) => {
      const c = code(uiSrc);
      const calls = [...c.matchAll(/loadTaxonomyNodeInfoAction\(([^,]+), "(usage|history)"\)/g)];
      assert(calls.length === 2 && calls.some((m) => m[2] === 'usage') && calls.some((m) => m[2] === 'history'), `load calls: ${calls.length}`);
      const rows = c.slice(c.indexOf('const renderNodes'), c.indexOf('const shownSubjects'));
      assert(rows.length > 500 && !/loadTaxonomyNodeInfoAction|Action\(/.test(rows), 'a row loads data');
      assert(/useEffect\(\(\) => \{\s*const id = panelNode\?\.id;\s*if \(!id \|\| usage\[id\]\) return;/.test(c), 'usage: on selection, once per node');
      assert(/if \(mode !== "history" \|\| history\) return;/.test(c), 'history: when opened');
      const page = code(read(PAGE));
      assert(/Promise\.all\(\[TaxonomyService\.listTree\(\), TaxonomyService\.listAliases\(\), TaxonomyService\.listNodeLessonStatus\(\)\]\)/.test(page) && (page.match(/TaxonomyService\./g) || []).length === 3, 'page: the 3 existing loads');
      return svcSrc;
    };
    rule(ui, read(SERVICE));
    // behaviour: count the queries a selection makes, per level
    const svc = (guardOk = () => true, src) => {
      const log = [];
      const db = {
        from(table) {
          const q = { table, ops: [] };
          log.push(q);
          const p = new Proxy({}, {
            get(_, k) {
              if (k === 'then') return (res, rej) => Promise.resolve(result(q)).then(res, rej);
              if (k === 'maybeSingle' || k === 'single') return () => Promise.resolve(result(q));
              return (...a) => (q.ops.push([k, a]), p);
            },
          });
          return p;
        },
        rpc(fn, args) {
          log.push({ table: `rpc:${fn}`, ops: [['args', [args]]] });
          return Promise.resolve({ data: [{ exam_title: 'Exam One', version_number: 3, status: 'PUBLISHED', via: 'NODE' }, { exam_title: 'Exam Two', version_number: 1, status: 'DRAFT', via: 'ANCESTOR' }], error: null });
        },
      };
      let level = 'TOPIC';
      const result = (q) => {
        if (q.table === 'canonical_taxonomy_nodes') return { data: { id: 'n', node_type: level }, error: null };
        if (q.table === 'questions') return { data: null, count: 7, error: null };
        if (q.table === 'admin_audit_logs') return { data: [{ id: 'a', action_type: 'TAXONOMY_NODE_RENAME', actor_email: 'x@example.com', created_at: '2026-12-01T00:00:00Z', reason: null }], error: null };
        return { data: [], error: null };
      };
      const load = loader({
        '@/lib/auth/require-admin': { guardAdminAction: async (o) => (guardOk(o) ? { ok: true, userId: 'u', userEmail: 'e' } : { ok: false, success: false, code: 'UNAUTHORIZED', error: 'no' }) },
        '@/lib/supabase/server': { createAdminServerSupabaseClient: () => db },
      }, src ? { [SERVICE]: src } : {});
      return { T: load(SERVICE).TaxonomyService, log, setLevel: (l) => (level = l) };
    };
    const per = {};
    for (const lvl of ['TOPIC', 'SUBTOPIC', 'SUBJECT', 'CONCEPT']) {
      const s = svc();
      s.setLevel(lvl);
      const r = await s.T.nodeUsage('n');
      assert(r.success, `${lvl}: ${JSON.stringify(r)}`);
      assert(s.log.length <= 3, `${lvl}: ${s.log.length} queries`);
      const qq = s.log.filter((q) => q.table === 'questions');
      if (lvl === 'TOPIC' || lvl === 'SUBTOPIC') {
        const col = lvl === 'TOPIC' ? 'canonical_topic_id' : 'subtopic_id';
        assert(qq.length === 1 && qq[0].ops.some(([k, a]) => k === 'eq' && a[0] === col && a[1] === 'n') && qq[0].ops.some(([k, a]) => k === 'select' && a[1] && a[1].head === true && a[1].count === 'exact'), `${lvl}: exact head count on ${col}`);
        assert(r.data.questions === 7, `${lvl}: count`);
      } else assert(qq.length === 0 && r.data.questions === null, `${lvl}: no question count`);
      assert(r.data.exams.length === 2 && r.data.exams[0].status === 'PUBLISHED' && r.data.exams[0].via === 'NODE' && r.data.exams[1].status === 'DRAFT' && r.data.exams[1].via === 'ANCESTOR', `${lvl}: exam labels`);
      per[lvl] = s.log.length;
    }
    const hs = svc();
    const hr = await hs.T.nodeHistory('n');
    assert(hr.success && hs.log.length === 1 && hs.log[0].table === 'admin_audit_logs' && hs.log[0].ops.some(([k, a]) => k === 'eq' && a[0] === 'target_entity' && a[1] === 'canonical_taxonomy_node') && hs.log[0].ops.some(([k, a]) => k === 'limit'), 'history: 1 bounded query');
    // negative controls: a per-row load; a 4th query per selection
    await fires(() => rule(swap(ui, '      const isSelected = selectedId === node.id;', '      const isSelected = selectedId === node.id;\n      void loadTaxonomyNodeInfoAction(node.id, "usage");'), read(SERVICE)), 'a per-row load');
    await fires(async () => {
      const s = svc(undefined, swap(read(SERVICE), "      ctx.supabase.rpc('fn_taxonomy_node_used_by', { p_node_id: id }),", "      ctx.supabase.rpc('fn_taxonomy_node_used_by', { p_node_id: id }),\n      ctx.supabase.from('learning_documents').select('id'),"));
      await s.T.nodeUsage('n');
      assert(s.log.length <= 3, `${s.log.length} queries`);
    }, 'a 4th query');
    return `queries per selection: ${Object.entries(per).map(([k, v]) => `${k} ${v}`).join(', ')}; history 1`;
  });

  await test('U-07 the new read is admin only: staff refused (service + action); tree reads still allow staff', async () => {
    // RBAC-FIX R-A: a Staff-preset user passes only where the guard names a key (any-of) the Staff preset holds
    const staff = (o) => Boolean(o && [].concat(o.permission || []).some((k) => STAFF_U10.includes(k)));
    const run = async (src) => {
      const db = { from: () => { throw new Error('queried'); }, rpc: () => { throw new Error('queried'); } };
      const load = loader({
        '@/lib/auth/require-admin': { guardAdminAction: async (o) => (staff(o) ? { ok: true, userId: 'u', userEmail: 'e' } : { ok: false, success: false, code: 'UNAUTHORIZED', error: 'no' }) },
        '@/lib/supabase/server': { createAdminServerSupabaseClient: () => db },
      }, src ? { [SERVICE]: src } : {});
      const T = load(SERVICE).TaxonomyService;
      const u = await T.nodeUsage('n');
      const hh = await T.nodeHistory('n');
      assert(!u.success && u.code === 'UNAUTHORIZED' && !hh.success && hh.code === 'UNAUTHORIZED', 'staff got the node panel data');
    };
    await run();
    const svcCalls = [];
    const A = loader({
      '@/lib/auth/require-admin': { guardAdminAction: async (o) => (staff(o) ? { ok: true } : { ok: false, success: false, code: 'UNAUTHORIZED', error: 'no' }), sanitizeActionResult: (_c, r) => r },
      'next/cache': { revalidatePath() {}, revalidateTag() {} },
      '@/services/learning/master-lesson.service': { LEARN_CACHE_TAG: 'learn' },
      '@/services/taxonomy/taxonomy.service': new Proxy({ TAXONOMY_NODE_TYPES: [], SUBJECT_TYPES: [], ALIAS_LANGUAGES: [] }, { get: (t, k) => (k in t ? t[k] : k === 'TaxonomyService' ? new Proxy({}, { get: (_, m) => async () => (svcCalls.push(m), { success: true, data: {} }) }) : undefined) }),
    })(ACTIONS);
    const ar = await A.loadTaxonomyNodeInfoAction('n', 'usage');
    assert(!ar.success && svcCalls.length === 0, 'action: staff refused before the service');
    const act = code(read(ACTIONS));
    const body = act.slice(act.indexOf('export async function loadTaxonomyNodeInfoAction'), act.indexOf('export async function setTaxonomyLessonAtTopicAction'));
    assert(/const __auth = await guardAdminAction\(\{ permission: "taxonomy\.manage" \}\) ;\s*if \(!__auth\.ok\) return __auth;/.test(body) && !/allowStaff/.test(body) && !STAFF_U10.includes('taxonomy.manage'), 'action guard first, no allowStaff');
    await fires(() => run(swap(read(SERVICE), "  static async nodeUsage(id: string): Promise<TaxonomyResult<NodeUsage>> {\n    const ctx = await this.requireAdmin('taxonomy.manage');", "  static async nodeUsage(id: string): Promise<TaxonomyResult<NodeUsage>> {\n    const ctx = await this.requireAdmin(TREE_READ);")), 'staff allowed');
    // tree reads still allow staff: listTree / listNodesByType take TREE_READ, which holds a Staff-preset key
    const sv = code(read(SERVICE));
    const treeRead = [...((sv.match(/const TREE_READ: readonly PermissionKey\[\] = \[([^\]]*)\]/) || ['', ''])[1]).matchAll(/'([a-z_.]+)'/g)].map((x) => x[1]);
    assert(treeRead.some((k) => STAFF_U10.includes(k)) && /static async listTree\(\)[^{]*\{\s*const ctx = await this\.requireAdmin\(TREE_READ\);/.test(sv) && /static async listNodesByType\([^)]*\)[^{]*\{\s*const ctx = await this\.requireAdmin\(TREE_READ\);/.test(sv), 'tree reads still allow staff');
    return 'admin only';
  });

  await test('U-08 read only, UI only: the new methods never write; rules + every existing service method byte-identical to main', async () => {
    const rule = (svc, rules) => {
      const c = code(svc);
      const block = c.slice(c.indexOf('static async nodeUsage('), c.indexOf('static deactivate('));
      assert(block.length > 400 && !/\.(insert|update|upsert|delete)\(|this\.audit\(/.test(block), 'a write in the new reads');
      assert((block.match(/\.rpc\('([a-z_]+)'/g) || []).join() === ".rpc('fn_taxonomy_node_used_by'", 'only the existing read RPC');
      assert(sha(rules) === PIN.rules, `taxonomy.rules.ts changed (${sha(rules)})`);
      assert(sha(serviceRest(svc)) === PIN.serviceRest, `an existing service method changed (${sha(serviceRest(svc))})`);
      assert(!fs.readdirSync(path.join(ROOT, 'supabase/migrations')).some((f) => /admin_ux_?10/i.test(f)), 'a migration');
    };
    rule(read(SERVICE), read(RULES));
    await fires(() => rule(read(SERVICE), read(RULES).replace('export const MERGE_REASON_MIN = 5;', 'export const MERGE_REASON_MIN = 3;')), 'a rule change');
    await fires(() => rule(read(SERVICE).replace("if (!reason || reason.trim().length < MERGE_REASON_MIN)", 'if (!reason)'), read(RULES)), 'a write-path change');
    await fires(() => rule(read(SERVICE).replace("    if (nErr) return fail('DB_ERROR', 'Could not load the node.');", "    await ctx.supabase.from('canonical_taxonomy_nodes').update({ name: 'x' }).eq('id', id);\n    if (nErr) return fail('DB_ERROR', 'Could not load the node.');"), read(RULES)), 'a write in a read');
    return `rules ${PIN.rules}, service ${PIN.serviceRest}`;
  });

  await test('U-09 panel: exam labels, History note, "No Hindi name yet", the §3 definitions in one helper', async () => {
    const html = render(null, { selectedId: U(10), history: undefined });
    const counts = section(html, 'data-panel-counts=""');
    assert(/Exam One[\s\S]{0,200}Published[\s\S]{0,120}maps this node/.test(counts) && /Exam Two[\s\S]{0,200}Draft[\s\S]{0,120}via a parent/.test(counts), 'exam labels');
    assert(/Newest first\. Reorders show on the parent\./.test(ui), 'history note');
    const sub = render(null, { selectedId: U(11) });
    assert(/data-no-hindi="">No Hindi name yet</.test(sub) && !/data-no-hindi/.test(html), 'missing Hindi name warning');
    assert(/Lesson<\/h3>[\s\S]{0,400}Draft/.test(section(sub, 'data-panel-lesson=""')) && /Open in lesson writer|Write lesson/.test(sub), 'lesson state + Write lesson');
    const P = loader()(PANEL);
    const n = (o) => ({ nodeType: 'TOPIC', isActive: true, isInternal: false, nameHi: null, ...o });
    assert(P.missingHindiName(n({})) && P.missingHindiName(n({ nodeType: 'SUBTOPIC' })) && !P.missingHindiName(n({ nodeType: 'CONCEPT' })) && !P.missingHindiName(n({ nodeType: 'SUBJECT' })) && !P.missingHindiName(n({ isActive: false })) && !P.missingHindiName(n({ isInternal: true })) && !P.missingHindiName(n({ nameHi: 'x' })), 'missing Hindi name = active, non-internal topic/subtopic, name_hi empty');
    assert(P.hasPublishedLesson('PUBLISHED') && !P.hasPublishedLesson('DRAFT') && !P.hasPublishedLesson(null), 'has a lesson = published');
    await fires(() => assert(/Reorders show on the parent\./.test(ui.replace('Reorders show on the parent.', ''))), 'note removed');
    return 'labels + definitions';
  });

  await test('U-10 phone: the panel opens full screen with Back; desktop side by side', () => {
    const html = render(null, { selectedId: U(10) });
    const aside = html.slice(html.indexOf('<aside'), html.indexOf('>', html.indexOf('<aside')) + 1);
    assert(/fixed inset-0/.test(aside) && /lg:static/.test(aside), 'full-screen panel below lg');
    assert(/aria-label="Back to the tree"/.test(html), 'Back button');
    const none = render(null, {});
    const a2 = none.slice(none.indexOf('<aside'), none.indexOf('>', none.indexOf('<aside')) + 1);
    assert(/class="hidden /.test(a2) && /lg:block/.test(a2), 'nothing selected: phone shows the tree only');
    assert(/lg:grid-cols-\[minmax\(0,1fr\)_minmax\(0,26rem\)\]/.test(ui), 'desktop: tree + panel');
    return 'tree, then panel';
  });

  await test('U-11 fixture: fixture builds only, 404 on production, no server read; prod-smoke checks the 404', async () => {
    const rule = (p, sm) => {
      assert(/if \(process\.env\.VERCEL_ENV === "production" \|\| process\.env\.EXAM_UX_FIXTURE !== "1"\) notFound\(\);/.test(p), 'the production / flag 404');
      const imports = [...code(p).matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
      assert(imports.every((i) => ['next/navigation', '@/app/(site)/admin/master-tree/taxonomy-manager', '@/lib/taxonomy/node-panel', '@/services/taxonomy/taxonomy.rules'].includes(i)) && !/supabase|server-only|fetch\(/i.test(code(p)), `server read: ${imports}`);
      assert(/import type \{[^}]+\} from "@\/services\/taxonomy\/taxonomy\.rules"/.test(p), 'rules: types only');
      const ex = (rel) => fs.existsSync(path.join(ROOT, rel));
      assert(ex('app/(master-tree-fixture)/layout.fixture.tsx') && !ex('app/(master-tree-fixture)/layout.tsx') && !ex('app/(master-tree-fixture)/dev/master-tree-fixture/page.tsx'), 'fixture-only extensions');
      assert(/const mt = await get\('\/dev\/master-tree-fixture'\);/.test(sm) && /check\('anon \/dev\/master-tree-fixture → 404 \(fixture builds only\)', mt\.status === 404 &&/.test(sm), 'prod-smoke');
    };
    const p = read(FX);
    const sm = read('scripts/smoke/anonymous-smoke.cjs');
    rule(p, sm);
    await fires(() => rule(swap(p, 'process.env.VERCEL_ENV === "production" || ', ''), sm), 'no production 404');
    await fires(() => rule(p.replace('import { notFound } from "next/navigation";', 'import { notFound } from "next/navigation";\nimport { TaxonomyService } from "@/services/taxonomy/taxonomy.service";'), sm), 'a server read');
    await fires(() => rule(p, swap(sm, 'mt.status === 404 &&', 'mt.status < 500 &&')), 'any status accepted');
    return 'fixture-only';
  });

  console.log(`\nADMIN-UX-10 offline: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
