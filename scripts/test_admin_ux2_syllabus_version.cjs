#!/usr/bin/env node
/**
 * ADMIN-UX-2 · Screen 2 (owner decision 134) — offline gate for the redesigned syllabus VERSION page
 * (/admin/syllabus/[id]). No network, no DB. Each rule runs on the real source AND on a broken copy (negative control:
 * the rule must fire). The component is rendered on the server (react-dom/server) against stubbed actions.
 *   V-01 read-only (PUBLISHED / ARCHIVED) shows NO edit controls: 🔒 Read-only, Run checks, and "New draft from this"
 *        on a published version only (the database copies only PUBLISHED versions)
 *   V-02 drafts keep every existing edit action: details, topics (search, subject, Suggest, ticks + weights), position,
 *        add section / unit / paper / sub-section, delete with a confirm, Current Affairs (admin), publish (admin);
 *        the section tab ⋯ menu; "Discard changes?" before switching away from unsaved edits
 *   V-03 "Run checks" = validateSyllabusVersionAction; "New draft from this" = createSyllabusDraftAction from this
 *        version (the versions page's "Copy of published"); the publish dialog is unchanged
 *   V-04 staff vs admin unchanged: page guard first (allowStaff), action guards as before, Publish… and the Current
 *        Affairs link for admins only, the staff note for staff
 *   V-05 decimals are never shown: "~2", "<1", "2–3", "~103"; no "Σ"; no decimal in the rendered text
 *   V-06 no amber / yellow: priority = blue tint / neutral / outline; no timer or coin colours in these files
 *   V-07 In bank / Lesson / Checks / layout rules (D4: the checks' definition, fallback has / has-not; one paper hides
 *        the picker; sub-sections are group rows; uncertain reason trimmed; "Go to unit" targets the unit)
 *   V-08 Design System v2: 48 px targets, focus rings, ≥ 12 px text, no transition-all, the table scrolls inside its
 *        card, sticky side panel on desktop; the cyan read-only alert, "Tag …", chips and the tree hint are gone
 *   V-09 reads only: the page's new reads run after the guard; the question counts never write and use the checks'
 *        definition (status published, canonical_topic_id)
 * Run: node scripts/test_admin_ux2_syllabus_version.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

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
/** the rule must fire on the broken copy */
const fires = (rule, label) => {
  let threw = false;
  try {
    rule();
  } catch {
    threw = true;
  }
  assert(threw, `negative control did not fire: ${label}`);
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

const EDITOR = 'components/admin/syllabus/syllabus-editor.tsx';
const PARTS = 'components/admin/syllabus/version-parts.tsx';
const VIEW = 'lib/syllabus/version-view.ts';
const PAGE = 'app/(site)/admin/syllabus/[id]/page.tsx';
const COUNTS = 'lib/syllabus/version-counts.ts';
const ACTIONS = 'app/(site)/admin/syllabus/actions.ts';

const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const calls = [];
const rec = (name) => async (...args) => {
  calls.push([name, ...args]);
  return { ok: true, state: null, report: { ok: true, error_count: 0, warnings: [], errors: [] }, versionId: 'x' };
};
const STUBS = {
  'next/link': { __esModule: true, default: ({ href, children, ...p }) => React.createElement('a', { href, ...p }, children) },
  'next/navigation': { useRouter: () => ({ push() {}, refresh() {} }) },
  '@/app/(site)/admin/syllabus/actions': Object.fromEntries(
    ['createSyllabusDraftAction', 'deleteSyllabusNodeAction', 'moveSyllabusNodeAction', 'publishSyllabusVersionAction', 'setUnitMappingsAction', 'upsertSyllabusNodeAction', 'validateSyllabusVersionAction'].map((n) => [n, rec(n)]),
  ),
  '@/app/(site)/admin/taxonomy/actions': { setTaxonomyContentSourceAction: rec('setTaxonomyContentSourceAction') },
};

// ---------------------------------------------------------------- fixture: one paper-less version, 2 sections, a sub-section
const node = (id, parent, kind, title, order, extra = {}) => ({
  id, parent_id: parent, kind, title, slug: id, description: null, display_order: order, depth: parent ? 2 : 1, weightage_tier: null,
  expected_questions_min: null, expected_questions_max: null, is_mandatory: true, mappings: [], ...extra,
});
const NODES = [
  node('s1', null, 'SECTION', 'Reasoning', 1),
  node('u1', 's1', 'UNIT', 'Number Series', 1, { weightage_tier: 'HIGH_YIELD', avg_questions: 1.75, mappings: [{ topic_id: 't1', weight: null }] }),
  node('u2', 's1', 'UNIT', 'Coding Decoding', 2, { weightage_tier: 'LOW', avg_questions: 0.2, mappings: [{ topic_id: 't2', weight: null }] }),
  node('s1b', 's1', 'SECTION', 'Puzzles', 3),
  node('u3', 's1b', 'UNIT', 'Seating', 1, { depth: 3, weightage_tier: 'CORE', expected_questions_min: 2, expected_questions_max: 3 }),
  node('s2', null, 'SECTION', 'English', 2),
  node('u4', 's2', 'UNIT', 'Grammar', 1, { avg_questions: 2.4, mappings: [{ topic_id: 'st1', weight: null }] }),
];
const TAX = {
  t1: { name: 'Series', parent: null, level: 'TOPIC' },
  st1: { name: 'Missing term', parent: 't1', level: 'SUBTOPIC' },
  t2: { name: 'Coding', parent: null, level: 'TOPIC' },
};
const ROLLUP = { t1: { topicId: 't1', level: 'TOPIC' }, st1: { topicId: 't1', level: 'SUBTOPIC' }, t2: { topicId: 't2', level: 'TOPIC' } };
const W = (code, extra) => ({ code, node_id: null, topic_id: null, ...extra });
const REPORT = {
  version_id: 'v', status: 'PUBLISHED', ok: true, error_count: 0, warning_count: 4, errors: [],
  counts: { nodes: 7, papers: 0, sections: 3, units: 4, mappings: 3, topics: 2 },
  warnings: [
    W('TOPIC_NO_PUBLISHED_QUESTIONS', { topic_id: 't2', message: 'Topic "Coding" has no published questions yet.' }),
    W('TOPIC_NO_SERVABLE_DOCUMENTS', { topic_id: 't2', message: 'Topic "Coding" has no published learning documents yet.' }),
    W('UNCERTAIN_ITEM', { node_id: 'u2', message: '"Coding Decoding" was flagged uncertain: Not separately named in the 2026 syllabus. Kept as an extension because older papers asked it often enough to keep it in the plan for now, as the owner decided.' }),
    W('TOPIC_IN_MULTIPLE_SECTIONS', { topic_id: 't1', message: 'Topic "Series" appears in 2 sections.' }),
  ],
};
const COUNTS_OK = { byTopic: { t1: 5 }, bySubtopic: { st1: 3 } };
const TOPICS = [{ id: 't1', name: 'Series', slug: 't1', subject_id: 'sub', subject_name: 'Reasoning' }, { id: 't2', name: 'Coding', slug: 't2', subject_id: 'sub', subject_name: 'Reasoning' }, { id: 'st1', name: 'Series › Missing term', slug: 'st1', subject_id: 'sub', subject_name: 'Reasoning' }];
const version = (status) => ({
  id: '11111111-1111-1111-1111-111111111111', exam_id: 'e', exam_cycle_id: 'c', tier: 'tier-1', version_number: 2, version_tag: 'v2', status, source_kind: 'IMPORT',
  is_active: status === 'PUBLISHED', created_at: '2026-12-01T05:00:00Z', published_at: status === 'DRAFT' ? null : '2026-12-09T05:00:00Z', archived_at: status === 'ARCHIVED' ? '2026-12-10T05:00:00Z' : null, supersedes_version_id: null,
});
function render(status, { isAdmin = true, overrides = {}, counts = COUNTS_OK } = {}) {
  const { SyllabusEditor } = loader(STUBS, overrides)(EDITOR);
  return renderToStaticMarkup(
    React.createElement(SyllabusEditor, {
      version: version(status), exam: { id: 'e', title: 'SSC GD Constable' }, nodes: NODES, topics: TOPICS, initialReport: { ...REPORT, status }, publishedPeer: null,
      isAdmin, loadError: false, rollup: ROLLUP, caLinked: [], impact: null, cycleYear: 2026, publishedBy: 'Jan', taxLite: TAX, questionCounts: counts, checkedAt: '2026-12-12T08:35:00Z',
    }),
  );
}
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ').replace(/\s+/g, ' ');
const EDIT_LABELS = ['Save details', 'Save topics', 'Suggest topics', 'Use weights', 'Move up', 'Move down', 'Move under', 'Add section', 'Add unit', 'Add paper', 'Delete unit', 'Publish…', 'Discard changes', 'data-add-unit', 'data-add-section', 'data-section-menu'];

(async () => {
  const editor = read(EDITOR);
  const parts = read(PARTS);
  const PILLS = read('components/admin/pill-tabs.tsx');
  const view = read(VIEW);

  // ---------------------------------------------------------------- V-01
  await test('V-01 read-only versions show no edit controls; published offers "New draft from this", archived does not', () => {
    const rule = (overrides) => {
      for (const status of ['PUBLISHED', 'ARCHIVED']) {
        const html = render(status, { overrides });
        const leaked = EDIT_LABELS.filter((l) => html.includes(l));
        assert(!leaked.length, `${status}: edit controls shown: ${leaked.join(', ')}`);
        assert(!/<(input|textarea|select)\b/.test(html), `${status}: a form field is shown`);
        assert(html.includes('data-read-only') && html.includes('Read-only') && html.includes('Run checks'), `${status}: no read-only label / Run checks`);
        assert(html.includes('New draft from this') === (status === 'PUBLISHED'), `${status}: New draft from this`);
      }
    };
    rule({});
    fires(() => rule({ [EDITOR]: editor.replace('const readOnly = status !== "DRAFT";', 'const readOnly = false;') }), 'read-only forced off');
    fires(() => rule({ [EDITOR]: editor.replace('status === "PUBLISHED" && (', '(') }), 'New draft offered on archived');
    return 'published + archived: no fields, no edit buttons';
  });

  // ---------------------------------------------------------------- V-02
  await test('V-02 drafts keep every existing edit action (render + source), tab ⋯ menu, Discard changes?', () => {
    const rule = (src) => {
      const html = render('DRAFT', { overrides: { [EDITOR]: src } });
      for (const l of ['Save details', 'Save topics', 'Suggest topics', 'Use weights', 'Move up', 'Move down', 'Move to', 'Add section', 'Add unit', 'Add paper', 'Delete unit…', 'Publish…', 'Mandatory', 'Expected Q min', 'Expected Q max', 'Priority', 'Kind', 'Search topics', 'Current Affairs link', 'More for section Reasoning', 'Editing unit', 'Topics (1 linked)'])
        assert(html.includes(l), `draft: missing "${l}"`);
      for (const a of ['upsertSyllabusNodeAction(version.id', 'moveSyllabusNodeAction(version.id', 'deleteSyllabusNodeAction(version.id', 'setUnitMappingsAction(', 'publishSyllabusVersionAction(version.id', 'setTaxonomyContentSourceAction(topicId'])
        assert(src.includes(a), `draft: action not called: ${a}`);
      for (const l of ['"Edit section details"', '"Move left"', '"Move right"', '"Add sub-section"', '"Delete section…"', 'Add unit inside', 'Edit paper details', 'Delete paper…'])
        assert(src.includes(l), `draft: missing ${l}`);
      assert(/title="Discard changes\?"/.test(src) && /const guard = \(go: \(\) => void\) => \{\s*if \(dirty\) setPendingNav/.test(src), 'no "Discard changes?" guard');
      assert(/onClick=\{\(\) => guard\(\(\) => setSelectedId\(n\.id\)\)\}/.test(src), 'row selection does not go through the guard');
      assert(/open=\{confirm === "delete"\}/.test(src) && (src.match(/deleteSyllabusNodeAction\(/g) || []).length === 1 && /askDelete\(n\.id\)/.test(src), 'delete only through its confirm');
      // approved draft mockup: side panel order, tab ⋯ menu order, one card, "+ Add section" / "+ Add unit"
      const at = (x) => html.indexOf(x);
      const order = ['data-edit-details', 'Save details', 'data-edit-topics', 'Save topics', 'data-edit-position=""', 'data-ca-link=""', 'data-delete-node=""'].map(at);
      assert(order.every((p, i) => p > 0 && (i === 0 || p > order[i - 1])), `side panel order: ${order.join(',')}`);
      const menu = ['"Edit section details"', '"Move left"', '"Move right"', '"Add sub-section"', '<hr', '"Delete section…"'].map((x) => src.indexOf(x));
      assert(menu.every((p, i) => p > 0 && (i === 0 || p > menu[i - 1])), `tab menu order: ${menu.join(',')}`);
      assert(at('data-units-card') > 0 && at('data-units-card') < at('data-section-tabs') && at('data-section-tabs') < at('data-unit-table') && at('data-unit-table') < at('data-side-panel'), 'tabs, table and side panel in one card');
      assert(at('data-add-section') > at('data-section-tabs') && at('data-add-unit') > at('data-unit-row') && at('data-add-unit') < at('data-side-panel'), '+ Add section after the tabs; + Add unit at the end of the table');
    };
    rule(editor);
    fires(() => rule(editor.replace(/Save topics \(/, 'Store topics (')), 'Save topics removed');
    const noGuard = editor.replace(/if \(dirty\) setPendingNav\(\(\) => go\);\s*else go\(\);/, 'go();');
    assert(noGuard !== editor, 'negative control could not be applied');
    fires(() => rule(noGuard), 'discard guard removed');
    fires(() => rule(editor.replace('data-ca-link=""', 'data-ca-link-x=""')), 'Current Affairs fold missing');
    return 'every edit control rendered on a draft';
  });

  // ---------------------------------------------------------------- V-03
  await test('V-03 Run checks / New draft from this call the same actions; the publish dialog is unchanged', () => {
    const rule = (src) => {
      assert(/const validate = \(\) =>\s*start\(async \(\) => \{\s*const r = await validateSyllabusVersionAction\(version\.id\);/.test(src), 'validate');
      assert(/onClick=\{validate\}[^>]*data-run-checks=""/.test(src), 'Run checks → validate');
      assert(/await createSyllabusDraftAction\(exam\.id, version\.exam_cycle_id, version\.id\)/.test(src) && /onClick=\{newDraftFromThis\}[^>]*data-new-draft-from-this=""/.test(src), 'New draft from this → createSyllabusDraftAction(from this version)');
      assert(/publishSyllabusVersionAction\(version\.id, \{\s*archiveOtherIds: \[\.\.\.archiveOthers\],\s*confirm: typed\.trim\(\) \|\| undefined,?\s*\}\)/.test(src) && /disabled=\{!impact \|\| !typedOk\}/.test(src) && /data-publish-impact=""/.test(src) && /needsTypedConfirm\(impact\)/.test(src), 'publish dialog');
    };
    rule(editor);
    fires(() => rule(editor.replace('createSyllabusDraftAction(exam.id, version.exam_cycle_id, version.id)', 'createSyllabusDraftAction(exam.id, null, null)')), 'New draft from an empty draft');
    fires(() => rule(editor.replace('onClick={validate} disabled={pending} data-run-checks=""', 'onClick={() => router.refresh()} disabled={pending} data-run-checks=""')), 'Run checks not validating');
    return 'same actions';
  });

  // ---------------------------------------------------------------- V-04
  await test('V-04 staff vs admin unchanged (page guard, action guards, admin-only Publish… and Current Affairs)', () => {
    const page = read(PAGE);
    const pageRule = (src) => {
      // RBAC-FIX R-A: the page names syllabus.edit, a key the Staff preset holds (was allowStaff: true)
      const g = src.indexOf('await requireAdminPage({ permission: "syllabus.edit", path: "/admin/syllabus" })');
      assert(g > 0 && ['createServerSupabaseClient()', 'loadTopicQuestionCounts(', 'admin_audit_logs', 'computePublishImpact(v.id)'].every((x) => src.indexOf(x) > g), 'guard first');
      // RBAC-FIX R-A: "admin" = syllabus.publish (a key the Staff preset lacks)
      assert(/ctx\.can\("syllabus\.publish"\) && v\.status === "DRAFT" \? await computePublishImpact\(v\.id\)/.test(src) && /isAdmin=\{ctx\.can\("syllabus\.publish"\)\}/.test(src), 'impact + isAdmin');
    };
    pageRule(page);
    fires(() => pageRule(page.replace('await requireAdminPage({ permission: "syllabus.edit", path: "/admin/syllabus" })', 'null')), 'page guard removed');
    const act = read(ACTIONS);
    const PRE_V4 = require('./lib/rbac-access-fixture.cjs').readPresets(ROOT).presets;
    const STAFF_V4 = PRE_V4.staff.permissions;
    const ADMIN_V4 = PRE_V4.admin.permissions;
    const guardOf = (fn) => {
      const body = act.slice(act.indexOf(`export async function ${fn}(`));
      // RBAC-FIX R-A: the guard names one key; 'staff' = the Staff preset holds it, 'admin' = only the Admin preset does
      const key = /^[^\n]*\n\s*const __auth = await guardAdminAction\(\{ permission: "([a-z_.]+)" \}\);/.exec(body)?.[1];
      if (!key) return 'none';
      return STAFF_V4.includes(key) ? 'staff' : ADMIN_V4.includes(key) ? 'admin' : 'owner';
    };
    const want = { createSyllabusDraftAction: 'staff', upsertSyllabusNodeAction: 'staff', moveSyllabusNodeAction: 'staff', deleteSyllabusNodeAction: 'staff', setUnitMappingsAction: 'staff', validateSyllabusVersionAction: 'staff', publishSyllabusVersionAction: 'admin', archiveSyllabusVersionAction: 'admin' };
    for (const [fn, g] of Object.entries(want)) assert(guardOf(fn) === g, `${fn}: ${guardOf(fn)}, expected ${g}`);
    const roles = (src) => {
      const admin = render('DRAFT', { overrides: { [EDITOR]: src } });
      const staff = render('DRAFT', { isAdmin: false, overrides: { [EDITOR]: src } });
      assert(admin.includes('data-publish=""') && !admin.includes('data-staff-publish-note'), 'admin: Publish…');
      assert(!staff.includes('data-publish=""') && staff.includes('Only an admin can publish') && !staff.includes('Current Affairs link'), 'staff: note, no Publish…, no Current Affairs link');
    };
    roles(editor);
    const meta = render('DRAFT');
    assert(!meta.includes('Source') && !meta.includes('data-read-only'), 'draft meta: no source, no read-only label');
    const leak = editor.replace(/:\s*isAdmin\s*\?\s*\(/, ': true ? (');
    assert(leak !== editor, 'negative control could not be applied');
    fires(() => roles(leak), 'Publish… shown to staff');
    return 'guards + role rendering';
  });

  // ---------------------------------------------------------------- V-05
  await test('V-05 decimals are never shown ("~2", "<1", "2–3", "~103"; no Σ)', () => {
    const rule = (overrides) => {
      const V = loader({}, overrides)(VIEW);
      const eq = (a, b, m) => assert(a === b, `${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
      eq(V.formatQ(0.2, true), '<1', '0.2');
      eq(V.formatQ(1.75, true), '~2', '1.75');
      eq(V.formatQ(2, false), '2', 'exact 2');
      eq(V.formatQ(0, true), '0', '0');
      eq(V.formatTotal(102.6), '~103', 'total');
      eq(V.formatChecked('2026-12-11T18:35:00Z'), 'Checked 12 Dec 2026, 00:05', 'just after midnight IST (never 24:05)');
      eq(V.unitExpected(NODES[1]).label, '~2', 'avg 1.75');
      eq(V.unitExpected(NODES[2]).label, '<1', 'avg 0.2');
      eq(V.unitExpected(NODES[4]).label, '2–3', 'range');
      for (const status of ['PUBLISHED', 'DRAFT']) {
        const t = text(render(status, { overrides }));
        const dec = t.match(/\b\d+\.\d+\b/g);
        assert(!dec, `${status}: decimal shown: ${dec && dec.join(', ')}`);
        assert(!t.includes('Σ'), `${status}: Σ shown`);
      }
    };
    rule({});
    fires(() => rule({ [VIEW]: view.replace('return Number.isInteger(v) && !estimate ? String(v) : `~${whole(v)}`;', 'return v.toFixed(1);') }), 'decimals formatted');
    return 'formatting + rendered text';
  });

  // ---------------------------------------------------------------- V-06
  await test('V-06 no amber / yellow: priority pills are blue tint / neutral / outline', () => {
    const rule = (srcs) => {
      for (const [f, s] of Object.entries(srcs)) {
        const hit = /\b(amber|yellow)\b|-amber-|-yellow-|cl-timer|cl-coin|timer-amber/i.exec(s);
        assert(!hit, `${f}: ${hit && hit[0]}`);
      }
      const p = srcs[PARTS];
      assert(/HIGH_YIELD: "border-cl-blue-line bg-cl-blue-tint text-cl-blue-text"/.test(p), 'High yield = blue tint');
      assert(/CORE: "[^"]*bg-cl-cloud[^"]*"/.test(p) && /MODERATE: "[^"]*bg-cl-cloud[^"]*"/.test(p), 'Core / Moderate = neutral');
      assert(/LOW: "border-cl-line bg-transparent[^"]*"/.test(p) && /OPTIONAL: "border-cl-line bg-transparent[^"]*"/.test(p), 'Low / Optional = outline');
    };
    const srcs = { [EDITOR]: editor, [PARTS]: parts, [VIEW]: view };
    rule(srcs);
    fires(() => rule({ ...srcs, [PARTS]: parts.replace('bg-cl-blue-tint text-cl-blue-text"', 'bg-amber-100 text-cl-blue-text"') }), 'amber pill');
    fires(() => rule({ ...srcs, [PARTS]: parts.replace('LOW: "border-cl-line bg-transparent', 'LOW: "border-cl-line bg-cl-cloud') }), 'Low not outlined');
    return 'no amber; pill tones';
  });

  // ---------------------------------------------------------------- V-07
  await test('V-07 In bank / Lesson / Checks / layout rules (D4 fallback; one paper hides the picker)', () => {
    const rule = (overrides) => {
      const V = loader({}, overrides)(VIEW);
      const views = V.buildUnitViews(NODES, ROLLUP, TAX, REPORT, new Set(), COUNTS_OK);
      const u = (id) => views.get(id);
      assert(u('u1').inBank === 5 && u('u1').hasQuestions === true && u('u1').lesson === 'YES', `u1: ${JSON.stringify(u('u1'))}`);
      assert(u('u2').inBank === 0 && u('u2').hasQuestions === false && u('u2').lesson === 'NO', 'u2: no questions, no lesson');
      assert(u('u3').hasQuestions === false && u('u3').lesson === 'NO' && u('u3').topicIds.length === 0, 'u3: no topics');
      assert(JSON.stringify(u('u1').subtopics) === JSON.stringify([{ id: 'st1', name: 'Missing term', questions: 3 }]), 'u1 subtopics of its topic, counted');
      assert(u('u4').subtopics.length === 1 && u('u4').subtopics[0].id === 'st1', 'u4 maps the subtopic itself');
      assert(u('u2').uncertain && u('u2').uncertain.startsWith('Not separately named'), 'uncertain reason');
      // fallback: count read failed → the checks' has / has-not, no number
      const fb = V.buildUnitViews(NODES, ROLLUP, TAX, REPORT, new Set(), null);
      assert(fb.get('u1').inBank === null && fb.get('u1').hasQuestions === true && fb.get('u2').hasQuestions === false && fb.get('u1').subtopics[0].questions === null, 'fallback has / has-not');
      // Current Affairs: no lesson expected
      assert(V.buildUnitViews(NODES, ROLLUP, TAX, REPORT, new Set(['t2']), COUNTS_OK).get('u2').lesson === 'CA', 'CA-linked lesson');
      const s = V.buildSummary(NODES, views, true);
      assert(s.sections === 2 && s.units === 4 && s.subtopics === 1 && s.noQuestions === 2 && s.noLesson === 2 && s.questionsPerPaper === '~7', `summary ${JSON.stringify(s)}`);
      const checks = V.buildChecks(NODES, ROLLUP, REPORT, views);
      assert(checks.LOOK.length === 2 && checks.NO_QUESTIONS.length === 2 && checks.NO_LESSON.length === 2 && checks.ERROR.length === 0, 'check counts');
      const unc = checks.LOOK.find((c) => c.nodeId === 'u2');
      assert(unc && unc.name === 'Coding Decoding' && unc.short === 'Not separately named in the 2026 syllabus.' && unc.reason.length > unc.short.length, `uncertain line ${JSON.stringify(unc)}`);
      const multi = checks.LOOK.find((c) => c.name !== 'Coding Decoding');
      assert(multi.nodeId === 'u1' && multi.short === 'Appears in 2 sections.', `topic warning → its unit: ${JSON.stringify(multi)}`);
      const one = V.buildLayout(NODES);
      assert(one.length === 1 && one[0].tabs.map((t) => t.title).join('|') === 'Reasoning|English', 'one group, section tabs');
      assert(one[0].tabs[0].rows.map((r) => `${r.kind}:${r.node.id}`).join(' ') === 'unit:u1 unit:u2 group:s1b unit:u3' && one[0].tabs[0].units === 3, 'sub-section as a group row');
      const single = V.buildLayout([node('p1', null, 'PAPER', 'Paper I', 1), node('a', 'p1', 'SECTION', 'A', 1), node('b', null, 'SECTION', 'B', 2)]);
      assert(single.length === 1 && single[0].paper.id === 'p1' && single[0].tabs.map((t) => t.title).join('|') === 'A|B', 'one paper → one group (picker hidden)');
      const two = V.buildLayout([node('p1', null, 'PAPER', 'Paper I', 1), node('p2', null, 'PAPER', 'Paper II', 2), node('a', 'p1', 'SECTION', 'A', 1), node('b', 'p2', 'SECTION', 'B', 1)]);
      assert(two.length === 2 && two[0].tabs[0].title === 'A' && two[1].tabs[0].title === 'B', 'two papers → two groups');
    };
    rule({});
    fires(() => rule({ [VIEW]: view.replace('const inBank = counts ? topicIds.reduce((a, t) => a + (counts.byTopic[t] ?? 0), 0) : null;', 'const inBank = counts ? topicIds.reduce((a, t) => a + (counts.byTopic[t] ?? 0), 0) : 0;') }), 'fallback shows 0');
    fires(() => rule({ [VIEW]: view.replace('if (papers.length <= 1) {', 'if (papers.length <= 0) {') }), 'one paper split');
    // the page: the picker only with several papers
    assert(/groups\.length > 1 \|\| \(!readOnly && Boolean\(group\?\.paper\)\)/.test(editor) && /\{groups\.length > 1 && \(\s*<Field id="paper-picker"/.test(editor), 'paper picker only with several papers');
    const html = render('PUBLISHED');
    assert(!html.includes('paper-picker') && html.includes('Uncertain') && /data-in-bank="">5</.test(html), 'rendered: no picker, Uncertain tag, In bank 5');
    return 'units, fallback, summary, checks, layout';
  });

  // ---------------------------------------------------------------- V-08
  await test('V-08 Design System v2 + removed clutter (48 px, focus rings, ≥ 12 px, table scrolls in its card, sticky panel)', () => {
    const rule = (src, partsSrc) => {
      const both = src + partsSrc;
      assert(!/text-\[(?:[0-9]|1[01])px\]|text-\[0\.[0-6]/.test(both), 'text under 12 px');
      assert(!/transition-all/.test(both), 'transition-all');
      assert(!/size="sm"/.test(src), 'a 44 px (sm) shared button');
      assert(/<div className="relative overflow-x-auto" id="unit-table"/.test(src) && /min-w-\[40rem\]/.test(src), 'table scrolls inside its card');
      assert(/<div className="relative flex min-w-0 flex-1 overflow-x-auto">/.test(src) && /grid-cols-\[minmax\(0,1fr\)\] lg:grid-cols/.test(src), 'tab scroller contains its sr-only text; the card grid never grows past a phone screen');
      assert(/lg:sticky lg:top-4/.test(src) && /lg:grid-cols-\[minmax\(0,1fr\)_minmax\(0,22rem\)\]/.test(src), 'sticky side panel on desktop, below on a phone');
      assert(/data-unit-row=""[\s\S]{0,200}tabIndex=\{n\.id === rovingId \? 0 : -1\}/.test(src) && /"focus-ring cursor-pointer border-b/.test(src) && /<PillTabs\s[\s\S]{0,900}onSelect=\{selectTab\}[\s\S]{0,120}data-section-tabs=""/.test(src) && /role="tab"/.test(PILLS) && /"focus-ring inline-flex min-h-12/.test(PILLS), 'focusable rows + tabs with focus rings (section tabs = the shared pill tabs, decision 136)');
      assert(/e\.key === "Enter" \|\| e\.key === " "/.test(src) && /e\.key === "ArrowDown"/.test(src), 'Enter selects; arrows move');
      for (const gone of ['Read-only version', 'Tag {version.version_tag}', 'Arrow keys move through the tree', 'KIND_TONE', 'Validate now'])
        assert(!src.includes(gone), `still there: ${gone}`);
    };
    rule(editor, parts);
    fires(() => rule(editor.replace('<div className="relative overflow-x-auto" id="unit-table"', '<div id="unit-table"'), parts), 'table not scrolled inside');
    fires(() => rule(editor.replace('<div className="relative flex min-w-0 flex-1 overflow-x-auto">', '<div className="flex min-w-0 flex-1 overflow-x-auto">'), parts), 'tab scroller without relative');
    fires(() => rule(editor + '\n// <Alert tone="info" title="Read-only version">', parts), 'read-only alert back');
    fires(() => rule(editor, parts.replace('min-h-12 items-center rounded-badge border px-3', 'min-h-12 items-center rounded-badge border px-3 text-[11px]')), '11 px text');
    return 'tokens, targets, layout';
  });

  // ---------------------------------------------------------------- V-09
  await test('V-09 reads only: question counts use the checks\' definition and never write', () => {
    const rule = (src) => {
      const fn = src.slice(src.indexOf('export async function loadTopicQuestionCounts'));
      assert(fn.length > 50, 'loader missing');
      assert(!/\.(insert|update|upsert|delete)\(|\.rpc\(/.test(fn), 'the count loader writes / calls an RPC');
      assert(/\.from\("questions"\)\.select\("id, canonical_topic_id, subtopic_id"\)\.eq\("status", "published"\)\.in\("canonical_topic_id", ids\)/.test(fn) && !/\.eq\("exam_id"/.test(fn), 'not the checks\' definition (published, canonical topic, any exam)');
      assert(/if \(rows\.error \|\| rows\.truncated\) return null;/.test(fn), 'a failed or cut-short read must give null');
    };
    rule(read(COUNTS));
    fires(() => rule(read(COUNTS).replace('.in("canonical_topic_id", ids).order("id")', '.in("canonical_topic_id", ids).eq("exam_id", "x").order("id")')), 'other definition');
    fires(() => rule(read(COUNTS).replace('if (rows.error || rows.truncated) return null;', 'if (rows.error) return null;')), 'partial counts');
    return 'read-only, same definition';
  });

  console.log(`\nADMIN-UX-2 S2 version page offline: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
