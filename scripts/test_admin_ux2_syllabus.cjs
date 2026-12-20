#!/usr/bin/env node
/**
 * ADMIN-UX-2 · Screen 1 (owner decision 134) — offline gate for the redesigned /admin/syllabus (no network, no DB).
 * Each rule runs on the real source AND on a broken copy (negative control: the rule must fire).
 *   U-01 menu: no "Intakes" tab and no "Syllabus import (being rebuilt)" action for admin or staff — but the intake and
 *        map routes stay admin-only (RBAC-FIX R-A: ROUTE_PERMISSIONS / page guard name syllabus.intake, which the Staff
 *        preset lacks), so a staff URL still gets the 404
 *   U-02 archive needs a confirm: the only call of archiveSyllabusVersionAction is the dialog's confirm button; the ⋯
 *        item only opens the dialog, which names the version and says students will have no syllabus
 *   U-03 exam change updates the page: the select pushes ?exam= on change; GET form + <noscript> submit without JS;
 *        the page keys its client parts by exam (state resets); no "Show versions" button
 *   U-04 staff vs admin unchanged: page guard first (syllabus.edit, a Staff key), Archive (syllabus.publish) and "exam by
 *        exam" (syllabus.intake) shown to admins only, and every action still authorizes on the server (create/import =
 *        syllabus.edit, archive = syllabus.publish; RBAC-FIX R-A: "admin" = a key the Staff preset lacks)
 *   U-05 counts: the read model only when it describes the card's version; else the exact-version fallback; a failed
 *        or cut-short read → null ("—"), never a partial number (runs the real module against stub clients)
 *   U-06 content + Design System v2: the hint box, the "being rebuilt" sentence and "Show versions" are gone; the
 *        Taxonomy footer stays; v3 tokens; no transition-all; no text under 12 px; 48 px targets; labelled selects
 *   U-07 version label: "v4", never "v4 · v4"
 * Run: node scripts/test_admin_ux2_syllabus.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
// RBAC-FIX R-A: viewers are `can` functions built from the presets in lib/auth/permissions.ts
const { readPresets } = require('./lib/rbac-access-fixture.cjs');
const RBAC = readPresets(ROOT);
const canOf = (keys) => { const s = new Set(keys); return (k) => s.has(k); };
const VIEWERS = { admin: canOf(RBAC.presets.admin.permissions), staff: canOf(RBAC.presets.staff.permissions) };
const STAFF = VIEWERS.staff;
const ADMIN = VIEWERS.admin;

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

const PAGE = 'app/(site)/admin/syllabus/page.tsx';
const LIST = 'components/admin/syllabus/version-list.tsx';
const MENU = 'components/admin/syllabus/new-draft-menu.tsx';
// ADMIN-UX-2 fixes (decision 134): the reusable picker replaced components/admin/syllabus/exam-picker.tsx
const PICKER = 'components/admin/exam-picker/exam-picker.tsx';
const UI = 'components/admin/syllabus/syllabus-ui.tsx';
const COUNTS = 'lib/syllabus/version-counts.ts';
const ACTIONS = 'app/(site)/admin/syllabus/actions.ts';
const NAV_FILE = 'lib/admin/nav.ts';

(async () => {
  // ---------------------------------------------------------------- U-01
  await test('U-01 Intakes / "being rebuilt" not in the menu (admin or staff); the routes stay admin-only by URL', () => {
    const rule = (navSrc) => {
      const NAV = loader({}, { [NAV_FILE]: navSrc })(NAV_FILE);
      for (const role of ['admin', 'staff']) {
        const nav = NAV.visibleNav(VIEWERS[role], { ADAPTIVE: true, LIVE_TESTS: true, SUPPORT: true, PAYMENTS: true });
        const hrefs = nav.flatMap((g) => g.items.flatMap((it) => [it, ...(it.tabs ?? []), ...(it.actions ?? [])]));
        assert(!hrefs.some((x) => /^\/admin\/syllabus\/(intake|map)/.test(x.href) || /Intakes|being rebuilt/.test(x.label)), `${role}: the intake is still in the menu`);
        assert(!NAV.searchEntries(nav).some((x) => /\/admin\/syllabus\/intake/.test(x.href)), `${role}: Ctrl-K still lists the intake`);
      }
      const syl = NAV.ADMIN_NAV.flatMap((g) => g.items).find((it) => it.label === 'Syllabus');
      assert(syl && syl.href === '/admin/syllabus' && syl.permission === 'syllabus.edit' && STAFF(syl.permission), 'Syllabus item (staff)');
      // was isAdminOnlyPath: the layout's key for the route (routePermission) is one the Admin preset holds, Staff lacks
      const adminOnly = (p) => { const k = NAV.routePermission(p); return Boolean(k && ADMIN(k) && !STAFF(k)); };
      for (const p of ['/admin/syllabus/intake', '/admin/syllabus/intake/abc', '/admin/syllabus/map', '/admin/syllabus/map/abc', '/admin/syllabus/exams/abc'])
        assert(adminOnly(p), `${p} is no longer admin-only (${NAV.routePermission(p)})`);
      assert(!adminOnly('/admin/syllabus') && STAFF(NAV.routePermission('/admin/syllabus')), 'the syllabus page itself stays staff');
    };
    const nav = read(NAV_FILE);
    rule(nav);
    for (const f of ['app/(site)/admin/syllabus/intake/page.tsx', 'app/(site)/admin/syllabus/intake/[id]/page.tsx', 'app/(site)/admin/syllabus/map/page.tsx'])
      assert(/await requireAdminPage\(\{ permission: "syllabus\.intake", path: "\/admin\/syllabus\/(intake|map)" \}\)/.test(read(f)) && !STAFF('syllabus.intake') && ADMIN('syllabus.intake'), `${f}: admin page guard`);
    fires(
      () => rule(nav.replace('{ label: "Syllabus", href: "/admin/syllabus", icon: "syllabus", permission: "syllabus.edit" }', '{ label: "Syllabus", href: "/admin/syllabus", icon: "syllabus", permission: "syllabus.edit", tabs: [{ label: "Versions", href: "/admin/syllabus", permission: "syllabus.edit" }, { label: "Intakes", href: "/admin/syllabus/intake", permission: "syllabus.edit" }] }')),
      'Intakes tab back',
    );
    fires(() => rule(nav.replace('  ["/admin/syllabus/intake", "syllabus.intake"],\n', '')), 'intake route dropped from ROUTE_PERMISSIONS');
    fires(() => rule(nav.replace('  ["/admin/syllabus/map", "syllabus.intake"],\n', '  ["/admin/syllabus/map", "syllabus.edit"],\n')), 'map route given a Staff key');
    return 'menu clean for both roles; intake / map / exams routes admin-only';
  });

  // ---------------------------------------------------------------- U-02
  await test('U-02 Archive requires the confirm dialog (it names the version and the student impact)', () => {
    const rule = (s) => {
      const calls = s.match(/archiveSyllabusVersionAction\(/g) ?? [];
      assert(calls.length === 1, `archive action called ${calls.length}×`);
      const fn = s.slice(s.indexOf('const archive = () =>'), s.indexOf('const otherLive'));
      assert(/await archiveSyllabusVersionAction\(archiveTarget\.id\)/.test(fn), 'the call lives in archive() on the dialog target');
      const refs = s.match(/onClick=\{archive\}/g) ?? [];
      const dialog = s.slice(s.lastIndexOf('<Dialog'));
      assert(refs.length === 1 && /onClick=\{archive\}/.test(dialog), 'archive() runs only from the dialog confirm');
      assert(!/archive\(\)/.test(s.replace(fn, '')), 'archive() is not called anywhere else');
      // the ⋯ item and the table button only choose the target
      assert(/data-archive-version=\{v\.id\}\s*onClick=\{\(\) => \{\s*close\(\);\s*setArchiveTarget\(v\);\s*\}\}/.test(s), '⋯ › Archive opens the dialog');
      assert(/"Students will have no syllabus until another version is published\."/.test(s) && /\$\{exam\.title\} · Version \$\{archiveTarget\.version_number\}/.test(s) && /becomes read-only/.test(s), 'the dialog names the version and the impact');
      assert(/title=\{`Archive \$\{exam\.title\} · Version \$\{archiveTarget\?\.version_number \?\? ""\}\?`\}/.test(s), 'dialog title names the version');
    };
    const s = read(LIST);
    rule(s);
    fires(() => rule(s.replace(/close\(\);\s*setArchiveTarget\(v\);/, 'close();\n              setArchiveTarget(v);\n              archive();')), 'menu archives without confirm');
    fires(() => rule(s.replace('onClick={() => setArchiveTarget(v)}', 'onClick={() => archiveSyllabusVersionAction(v.id)}')), 'table button archives directly');
    return 'one call site, behind the dialog';
  });

  // ---------------------------------------------------------------- U-03
  await test('U-03 exam change updates the page (JS: on change; no JS: GET form); no "Show versions"', () => {
    const rule = (p, page) => {
      // no JS (and before hydration): the GET form with a labelled native select + a submit button
      // ADMIN-UX-5 (decision 137): the picker has modes; in navigate mode (this page) the no-JS fallback is still the GET form
      assert(/if \(!enhanced\) \{[\s\S]{0,1600}if \(mode === "navigate"\) \{\s*return \(\s*<form method="get" action=\{action\}/.test(p) && /name=\{param\}/.test(p) && /<label htmlFor=\{`\$\{uid\}-select`\}/.test(p) && /id=\{`\$\{uid\}-select`\}/.test(p), 'GET form + labelled select');
      assert(/<button type="submit"[^>]*>\s*Show\s*<\/button>/.test(p), 'no-JS submit');
      // with JS: picking an exam navigates at once (an admin path only)
      assert(/const href: AdminPath = `\$\{action\}\?\$\{param\}=\$\{encodeURIComponent\(o\.value\)\}`;/.test(p) && /router\.push\(href\)/.test(p) && /action="\/admin\/syllabus"/.test(page), 'picking navigates to ?exam=');
      assert(!/Show versions/.test(p + page), '"Show versions" is gone');
      assert(/<ExamPicker /.test(page) && /<NewDraftMenu\s+key=\{selected\.id\}/.test(page) && /<SyllabusVersionList\s+key=\{selected\.id\}/.test(page), 'the client parts reset per exam');
    };
    const p = read(PICKER);
    const page = read(PAGE);
    rule(p, page);
    fires(() => rule(p.replace('router.push(href)', 'void href'), page), 'no navigation');
    fires(() => rule(p.replace(/<button type="submit"[^>]*>\s*Show\s*<\/button>/, ''), page), 'no no-JS submit');
    return 'ok';
  });

  // ---------------------------------------------------------------- U-04
  await test('U-04 staff vs admin unchanged: guard first, admin-only UI, every action authorizes on the server', () => {
    const page = read(PAGE);
    const body = page.slice(page.indexOf('export default async function AdminSyllabusPage'));
    assert(/^export default async function AdminSyllabusPage\([^\n]*\{\n  const ctx = await requireAdminPage\(\{ permission: "syllabus\.edit", path: "\/admin\/syllabus" \}\);/.test(body) && STAFF('syllabus.edit') && ADMIN('syllabus.edit'), 'page guard is the first statement');
    // RBAC-FIX R-A: "admin" = syllabus.intake ("exam by exam", New draft menu) / syllabus.publish (Archive, version list),
    // the same keys as the exam-syllabus page and the archive action; the Staff preset holds neither
    assert(/const isAdmin = ctx\.can\("syllabus\.intake"\);/.test(page) && /const canPublish = ctx\.can\("syllabus\.publish"\);/.test(page) && /<NewDraftMenu\b[^>]*?\bisAdmin=\{isAdmin\}/.test(page) && /<SyllabusVersionList\b[^>]*?\bisAdmin=\{canPublish\}/.test(page) && (page.match(/isAdmin=\{/g) ?? []).length === 2, 'role passed down');
    assert(!STAFF('syllabus.intake') && !STAFF('syllabus.publish') && ADMIN('syllabus.intake') && ADMIN('syllabus.publish'), 'the Staff preset holds an admin-only syllabus key');
    const list = read(LIST);
    const menu = read(MENU);
    const uiRule = (l, m) => {
      assert(/const moreMenu = \(v: SyllabusVersionRow\) =>\s*isAdmin \?/.test(l) && /\{isAdmin && v\.status !== "ARCHIVED" && \(/.test(l), 'Archive only for admins');
      assert(/\{isAdmin && \(\s*<>\s*\{setup && !setup\.hasPattern \?[\s\S]{0,2400}<Link href=\{`\/admin\/syllabus\/exams\/\$\{exam\.id\}`\}/.test(m) && /Add subjects from pattern<\/span>/.test(m), '"exam by exam" only for admins (as the old box), first in the menu');
      const first = m.indexOf('Add subjects from pattern');
      assert(first > 0 && first < m.indexOf('Copy of published') && m.indexOf('Copy of published') < m.indexOf('Empty draft') && m.indexOf('Empty draft') < m.indexOf('Import JSON') && m.indexOf('Import JSON') < m.indexOf('Cycle for the new draft'), 'menu order');
    };
    uiRule(list, menu);
    fires(() => uiRule(list.replace('isAdmin ? (', 'true ? ('), menu), 'Archive shown to staff');
    fires(() => uiRule(list, menu.replace('{isAdmin && (\n              <>', '{true && (\n              <>')), 'exam-by-exam shown to staff');
    const a = read(ACTIONS);
    const guard = (name) => {
      const f = a.slice(a.indexOf(`export async function ${name}(`));
      return f.split('\n')[1].trim();
    };
    assert(guard('createSyllabusDraftAction') === 'const __auth = await guardAdminAction({ permission: "syllabus.edit" });', 'create: staff + admin');
    assert(guard('archiveSyllabusVersionAction') === 'const __auth = await guardAdminAction({ permission: "syllabus.publish" });', 'archive: admin only');
    assert(guard('previewSyllabusImportAction') === 'const __auth = await guardAdminAction({ permission: "syllabus.edit" });' && guard('importSyllabusDraftAction') === 'const __auth = await guardAdminAction({ permission: "syllabus.edit" });', 'import: staff + admin');
    const ex = read('app/(site)/admin/syllabus/exams/[examId]/page.tsx');
    assert(/requireAdminPage\(\{ permission: "syllabus\.intake", path: [^}]*\}\)/.test(ex), 'exam-by-exam page: admin only');
    return 'ok';
  });

  // ---------------------------------------------------------------- U-05
  await test('U-05 counts: read model only for the same version; exact-version fallback; failures → null', async () => {
    const C = loader()(COUNTS);
    const V = '00000000-0000-4000-8000-00000000000a';
    const model = (id) => ({
      state: 'AVAILABLE',
      version: { id },
      totals: { topics: 3, published_questions: 41 },
      nodes: [
        { topics: [{ subject_id: 's1', node_type: 'SUBTOPIC', node_id: 'n1' }, { subject_id: 's1', node_type: 'SUBTOPIC', node_id: 'n2' }] },
        { topics: [{ subject_id: 's2', node_type: 'TOPIC', node_id: 't3' }, { subject_id: 's1', node_type: 'SUBTOPIC', node_id: 'n1' }] },
      ],
    });
    assert(JSON.stringify(C.countsFromReadModel(model(V), V)) === JSON.stringify({ subjects: 2, topics: 3, subtopics: 2, questionsLinked: 41 }), 'read model counts');
    assert(C.countsFromReadModel(model('other'), V) === null && C.countsFromReadModel({ state: 'NO_SYLLABUS' }, V) === null, 'another version / no syllabus → not used');

    // a stub client: the read model answers for another version → the fallback reads the exact version
    const stub = ({ modelFor = 'other', nodesError = null, qError = null, many = false } = {}) => {
      const log = [];
      const nodes = many
        ? Array.from({ length: 20000 }, (_, i) => ({ id: `n${i}`, exam_syllabus_canonical_mappings: [] }))
        : [
            { id: 'a', exam_syllabus_canonical_mappings: [{ topic_id: 't1', canonical_node_id: 'x1', canonical_node_type: 'SUBTOPIC' }, { topic_id: 't1', canonical_node_id: 'x2', canonical_node_type: 'SUBTOPIC' }] },
            { id: 'b', exam_syllabus_canonical_mappings: [{ topic_id: 't2', canonical_node_id: 't2', canonical_node_type: 'TOPIC' }, { topic_id: 't9', canonical_node_id: null, canonical_node_type: null }] },
          ];
      const q = (table) => {
        const st = { table, filters: [], range: null, head: false };
        const api = {
          select: (_c, o) => ((st.head = Boolean(o && o.head)), api),
          eq: (k, v) => (st.filters.push(['eq', k, v]), api),
          in: (k, v) => (st.filters.push(['in', k, v]), api),
          order: () => api,
          range: (f, t) => ((st.range = [f, t]), api),
          then: (res, rej) => {
            log.push(st);
            let out;
            if (table === 'exam_syllabus_nodes') out = nodesError ? { data: null, error: nodesError } : { data: nodes.slice(st.range[0], st.range[1] + 1), error: null };
            else if (table === 'canonical_taxonomy_nodes') out = { data: [{ id: 't1', root_subject_id: 'S1' }, { id: 't2', root_subject_id: 'S2' }], error: null };
            else if (table === 'questions') out = qError ? { data: null, error: qError, count: null } : { data: null, error: null, count: 7 };
            return Promise.resolve(out).then(res, rej);
          },
        };
        return api;
      };
      return { log, client: { from: q, rpc: async () => ({ data: model(modelFor), error: null }) } };
    };
    const ver = { id: V, exam_id: 'E', exam_cycle_id: null };
    const same = stub({ modelFor: V });
    assert(JSON.stringify(await C.loadLiveVersionCounts(same.client, ver)) === JSON.stringify({ subjects: 2, topics: 3, subtopics: 2, questionsLinked: 41 }) && same.log.length === 0, 'same version → read model only');
    const diff = stub();
    const r = await C.loadLiveVersionCounts(diff.client, ver);
    assert(JSON.stringify(r) === JSON.stringify({ subjects: 2, topics: 2, subtopics: 2, questionsLinked: 7 }), `fallback counts: ${JSON.stringify(r)}`);
    const nodesRead = diff.log.find((s) => s.table === 'exam_syllabus_nodes');
    const qRead = diff.log.find((s) => s.table === 'questions');
    assert(nodesRead && nodesRead.filters.some(([o, k, v]) => o === 'eq' && k === 'syllabus_version_id' && v === V), 'fallback reads exactly the card version');
    assert(qRead && qRead.head && qRead.filters.some(([, k, v]) => k === 'status' && v === 'published') && qRead.filters.some(([, k, v]) => k === 'exam_id' && v === 'E') && qRead.filters.some(([o, k, v]) => o === 'in' && k === 'canonical_topic_id' && v.join() === 't1,t2'), 'questions: published, this exam, the version topics');
    assert((await C.loadLiveVersionCounts(stub({ nodesError: { message: 'x' } }).client, ver)) === null, 'nodes read failed → null');
    assert((await C.loadLiveVersionCounts(stub({ qError: { message: 'x' } }).client, ver)) === null, 'question count failed → null');
    assert((await C.loadLiveVersionCounts(stub({ many: true }).client, ver)) === null, 'cut-short read → null');
    // negative control: a counts module that trusts any read-model version gives the wrong (other version's) numbers
    const broken = loader({}, { [COUNTS]: read(COUNTS).replace(' || obj(m.version)?.id !== versionId', '') })(COUNTS);
    const wrong = await broken.loadLiveVersionCounts(stub().client, ver);
    assert(JSON.stringify(wrong) !== JSON.stringify(r), 'negative control did not fire: version check removed');
    const page = read(PAGE);
    assert(/Promise\.all\(liveVersions\.map\(\(v\) => loadLiveVersionCounts\(supabase, v\)\)\)/.test(page), 'the page counts every live card, server-side');
    assert(!/version-counts/.test(read(LIST).replace('import type { SyllabusVersionCounts } from "@/lib/syllabus/version-counts";', '')), 'the client only gets the numbers');
    return 'read model when same version; fallback exact; failures null';
  });

  // ---------------------------------------------------------------- U-06
  await test('U-06 removed content gone; Taxonomy footer; DS v2: v3 tokens, no transition-all, ≥12 px, 48 px targets, labels', () => {
    const files = [PAGE, LIST, MENU, PICKER, UI].map((f) => [f, read(f)]);
    const all = files.map(([, s]) => s).join('\n');
    const rule = (src) => {
      assert(!/data-exam-intake-entry=""[^]*?Exam by exam:/.test(src) && !/<b className="font-semibold">Exam by exam:<\/b>/.test(src), 'the "Exam by exam…" box is gone');
      assert(!/INTAKE_REBUILT_TEXT|being rebuilt/.test(src), 'the "being rebuilt" sentence is gone');
      assert(!/transition-all/.test(src), 'no transition-all');
      assert(!/text-\[(?:[0-9]|1[01])(?:\.\d+)?px\]|text-xs\b|text-\[0\.[0-6]\d*rem\]/.test(src), 'no text under 12 px');
      assert(!/\bh-(?:9|10|11)\b/.test(src), 'no control under 48 px');
    };
    rule(all);
    fires(() => rule(all + '\n<div className="transition-all" />'), 'transition-all');
    fires(() => rule(all + '\n<span className="text-[11px]" />'), 'tiny text');
    fires(() => rule(all + '\n<button className="h-9" />'), 'small target');
    const page = read(PAGE);
    assert(/Topic names are managed in\{" "\}\s*<Link href="\/admin\/master-tree"[^>]*>\s*Taxonomy\s*<\/Link>/.test(page), 'Taxonomy footer');
    // ADMIN-CONSISTENCY-1: the title + line now come from the shared StudioPageHeader (the same look; picker in its slot)
    assert(/<StudioPageHeader\s+title="Syllabus"\s+description="One published syllabus per exam\. Drafts are edited, then published\."\s+picker=\{<ExamPicker /.test(page), 'title + one-line description + picker (shared header)');
    const ui = read(UI);
    assert(/bg-cl-blue text-cl-white hover:bg-cl-blue-hover/.test(ui) && /border-cl-line bg-cl-white text-cl-charcoal/.test(ui) && /h-12/.test(ui) && /rounded-control/.test(ui) && /focus-ring/.test(ui), 'v3 buttons: Space Blue primary, 12 px corners, 48 px, focus ring');
    assert(/const card = "rounded-card border border-cl-line bg-cl-white";/.test(ui), '16 px cards');
    assert(/Live — students see this/.test(read(LIST)) && /data-draft-card=""/.test(read(LIST)) && /Continue/.test(read(LIST)) && /Older versions \(\{older\.length\}\)/.test(read(LIST)) && /<details/.test(read(LIST)), 'cards + collapsible older versions');
    for (const id of ['new-draft-cycle']) assert(new RegExp(`htmlFor="${id}"`).test(all) && new RegExp(`id="${id}"`).test(all), `${id} is labelled`);
    assert(/ariaLabel=\{`More actions for version \$\{v\.version_number\}`\}/.test(read(LIST)), 'the ⋯ button has a label');
    // 390 px: the table scrolls inside its card; "relative" keeps its sr-only labels from widening the page
    assert(/<div className="relative overflow-x-auto">\s*<table/.test(read(LIST)), 'table scroller contains its sr-only labels');
    assert((read(LIST).match(/<Button variant="(?:secondary|danger)" className="h-12"/g) ?? []).length === 2, 'confirm dialog buttons are 48 px');
    // BRAND-1 B-08 (owner #84): no yellow / amber outside the exam timer — the draft card uses the warning scale
    assert(/data-draft-card=""/.test(read(LIST)) && /border-warning-200 bg-warning-50/.test(read(LIST)) && !/amber|yellow/.test(all), 'draft card: warning tokens, no amber / yellow');
    // ADMIN-CONSISTENCY-1: the four tiles now go through the shared CountTiles (same labels, same order)
    for (const t of ['Subjects', 'Topics', 'Subtopics', 'Questions linked']) assert(read(LIST).includes(`label: "${t}", value: `), `tile ${t}`);
    assert(/<CountTiles\b/.test(read(LIST)), 'tiles via the shared CountTiles');
    return 'ok';
  });

  // ---------------------------------------------------------------- U-07
  await test('U-07 version label never repeats ("v4", not "v4 · v4")', () => {
    const U = loader({ react: { useEffect() {}, useRef() {}, useState() {} }, 'react/jsx-runtime': { jsx() {}, jsxs() {}, Fragment: null } })(UI);
    const cases = [[{ version_number: 4, version_tag: 'v4' }, 'v4'], [{ version_number: 2, version_tag: '2' }, 'v2'], [{ version_number: 3, version_tag: 'tier1-ek-draft-v1' }, 'v3 · tier1-ek-draft-v1'], [{ version_number: 5, version_tag: '' }, 'v5']];
    for (const [v, want] of cases) assert(U.versionLabel(v) === want, `${JSON.stringify(v)} → ${U.versionLabel(v)}`);
    assert(U.tierLabel(null) === 'all tiers' && U.tierLabel('tier-1') === 'Tier 1', 'tier label');
    assert(/\{versionLabel\(v\)\}/.test(read(LIST)) && !/v\{v\.version_number\} <span/.test(read(LIST)), 'the table uses it');
    return 'ok';
  });

  console.log(`\nADMIN-UX-2 offline: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
