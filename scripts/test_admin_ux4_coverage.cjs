#!/usr/bin/env node
/**
 * ADMIN-UX-4 · Coverage & launch (/admin/coverage, approved design admin-coverage-v2) — offline gate. No network, no DB.
 * Each rule runs on the real source AND on a broken copy (negative control: the rule must fire).
 *   C-01 launch / pause unchanged: setCourseLaunchAction (admin guard first), CoverageService (byte pin — the live gate
 *        EXAM-INTAKE-E2 L-1a pins it to main too) and the pure counts (lib/learning/coverage.ts) are untouched
 *   C-02 pause ONLY via the confirm: the ⋯ menu's "Pause course…" only opens the confirm; the action is called from one
 *        place (apply), and apply runs only from the two confirm buttons; no primary pause button; the approved copy
 *   C-03 header states: "Course live" → no primary, ⋯ has View course ↗ + Pause; "Course paused" / "Not launched" →
 *        one primary "Launch course" (its own confirm, Free & Pro link kept); no syllabus → no launch
 *   C-04 sections: nearest SECTION (else PAPER), merged by title across versions, a node under every section it maps
 *        to; "published / total" per tab; nodes in no section → "Other topics"; no sections → one "All topics"
 *   C-05 filters / sort: Missing (default) · Published · All + search; high yield first, then master order; 15 rows then
 *        "Show N more"
 *   C-06 no duplicate lists: each topic once on the page; no "Build next" list, no "All mapped nodes" table
 *   C-07 India time: formatIst (hourCycle h23 — never "24:xx"); no UTC / toISOString on the screen
 *   C-08 Design System v2: shared pill tabs; "Missing" never red, no amber / warning on the screen; 48 px targets
 *        (chips, search, Build lesson, Show more, ⋯, buttons); no text under 12 px; focus rings
 *   C-09 the extra reader: "server-only", the admin guard before the client, reads only (no insert / update / delete /
 *        upsert, one RPC: fn_servable_node_lessons), every row read paged (ROW-LIMIT); the page guard first
 *   C-10 the screenshot fixture (app/(coverage-fixture)) exists only in fixture builds: .fixture.tsx files only, a 404
 *        unless EXAM_UX_FIXTURE=1 and never on production, and no server read (no Supabase client, no service import)
 *   C-11 the exam picker's Live / Draft tag is hidden on this page only (owner, 13 Dec 2026): a CSS rule on the page's
 *        wrapper, the shared picker unchanged (it still draws the tag, data-exam-tag, everywhere else)
 *   C-12 prod-smoke (scripts/smoke/anonymous-smoke.cjs) checks, anonymously, that /dev/coverage-fixture is a 404 on
 *        production
 * Run: node scripts/test_admin_ux4_coverage.cjs
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
/** code without comments (the rules look at what runs, not at the notes) */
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
const fires = (rule, label) => {
  let threw = false;
  try {
    rule();
  } catch (e) {
    // a broken-copy anchor that is not in the source is a gate bug, never a "fired" control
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

const PAGE = 'app/(site)/admin/coverage/page.tsx';
const MATRIX = 'components/admin/lessons/coverage-matrix.tsx';
const TABLE = 'components/admin/coverage/coverage-table.tsx';
const MENU = 'components/admin/coverage/course-menu.tsx';
const VIEW = 'lib/learning/coverage-view.ts';
const READER = 'services/learning/coverage-sections.service.ts';
const ACTIONS = 'app/(site)/admin/lessons/actions.ts';
const SERVICE = 'services/learning/coverage.service.ts';
const COUNTS = 'lib/learning/coverage.ts';

/** pinned on main 9e767d58 / 673be86c (unchanged by ADMIN-UX-4) — a change here is a launch / guard change, not UI */
// RBAC-FIX R-A: re-pinned (guard names its permission) — action 39aef918dce08d5b → d6e7857fa7b0d392 (guardAdminAction() →
// guardAdminAction({ permission: "courses.launch" })), service b690b74b308194bf → 1a75c4c07173f9ac (ctx: allowStaff:
// !adminOnly → permission: adminOnly ? "courses.launch" : ["questions.view", "system.view"]); with only that guard line
// put back, both hash to the old pins (checked 20 Dec 2026). Counts unchanged.
const PIN = { action: 'd6e7857fa7b0d392', service: '1a75c4c07173f9ac', counts: '0cc54d0e33454b35' };
const { presets: PRESETS } = require(path.join(ROOT, 'scripts/lib/rbac-access-fixture.cjs')).readPresets(ROOT);
/** RBAC-FIX R-A: "admin only" = every named key is one the Staff preset lacks (and the Admin preset holds) */
const adminOnlyKeys = (keys) => keys.length > 0 && keys.every((k) => !PRESETS.staff.permissions.includes(k) && PRESETS.admin.permissions.includes(k));
const APPROVED_PAUSE = 'Students will no longer see the ${exam.title} course page or its path; its lessons stay readable on their own. Nothing is deleted.';

const calls = [];
const STUBS = {
  'next/link': { __esModule: true, default: ({ href, children, prefetch, ...p }) => h('a', { href, ...p }, children) },
  'next/navigation': { useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => '/admin/coverage' },
  '@/app/(site)/admin/lessons/actions': { setCourseLaunchAction: async (...a) => (calls.push(a), { success: true, data: { status: a[1] } }) },
};

const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const row = (n, tier, en, hi = false) => ({ nodeId: U(n), name: `Topic ${n}`, path: `a.${String(n).padStart(3, '0')}`, nodeType: 'TOPIC', weightageTier: tier, en, hi, documentId: en ? U(1000 + n) : null });
const TIERS = ['LOW', 'HIGH_YIELD', 'CORE', null, 'MODERATE', 'OPTIONAL'];
const ROWS = Array.from({ length: 24 }, (_, i) => row(i + 1, TIERS[i % TIERS.length], i % 5 === 0, i % 10 === 0));
const coverage = (rows) => {
  const en = rows.filter((r) => r.en).length;
  const hi = rows.filter((r) => r.hi).length;
  const pct = (n) => (rows.length ? Math.round((n / rows.length) * 1000) / 10 : 0);
  return { total: rows.length, en, hi, enPercent: pct(en), hiPercent: pct(hi), rows, missing: rows.filter((r) => !r.en), excludedInternal: 0 };
};
const exam = (status) => ({ id: U(900), title: 'SSC CGL', slug: 'ssc-cgl', launch: status ? { status, launchedAt: '2026-12-04T00:39:00Z', changedAt: '2026-12-04T18:40:00Z', changedBy: 'x', cycleId: null } : null });
const viewOf = (status, state = 'OK', rows = ROWS) => ({ exam: exam(status), cycleId: U(950), cycleYear: 2026, state, coverage: coverage(state === 'OK' ? rows : []) });
const SECTIONS = [
  { key: 'general-awareness', title: 'General Awareness', order: 1, nodeIds: ROWS.slice(0, 20).map((r) => r.nodeId) },
  { key: 'reasoning', title: 'Reasoning', order: 2, nodeIds: ROWS.slice(18, 22).map((r) => r.nodeId) },
];
const PICKER = [{ id: U(900), title: 'SSC CGL', isActive: true, categoryId: 'c', categoryName: 'SSC', categoryOrder: 1 }];

function render(status, { state = 'OK', sections = SECTIONS, overrides = {} } = {}) {
  const M = loader(STUBS, overrides)(MATRIX);
  const v = viewOf(status, state);
  return renderToStaticMarkup(h(M.CoverageMatrix, { exams: [v.exam], pickerExams: PICKER, view: v, sections, lastLessonAt: '2026-12-11T20:05:00Z', loadError: null }));
}
const count = (s, re) => (s.match(re) || []).length;
/** text outside <dialog>…</dialog> (the confirms are always in the markup, closed) */
const outsideDialogs = (html) => html.replace(/<dialog[\s\S]*?<\/dialog>/g, '');

(async () => {
  console.log('ADMIN-UX-4 coverage & launch (offline)');

  await test('C-01 launch / pause action, guards and counts unchanged (byte pins)', () => {
    const rule = (act, svc, cnt) => {
      const fn = (act.match(/^export async function setCourseLaunchAction[\s\S]*?\n}\n/m) || [''])[0];
      const g = /const __auth = await guardAdminAction\(\{ permission: "([a-z_.]+)" \}\) \/\* CA-7: admin only \*\//.exec(fn);
      assert(g && adminOnlyKeys([g[1]]), 'setCourseLaunchAction: the admin guard first (a key the Staff preset lacks)');
      assert(sha(fn) === PIN.action, `setCourseLaunchAction changed (${sha(fn)})`);
      assert(sha(svc) === PIN.service, `coverage.service.ts changed (${sha(svc)}) — it must stay byte-identical to main`);
      assert(sha(cnt) === PIN.counts, `lib/learning/coverage.ts changed (${sha(cnt)})`);
    };
    const act = read(ACTIONS);
    const svc = read(SERVICE);
    const cnt = read(COUNTS);
    rule(act, svc, cnt);
    fires(() => rule(swap(act, 'guardAdminAction({ permission: "courses.launch" }) /* CA-7: admin only */', 'guardAdminAction({ permission: "questions.view" }) /* CA-7: admin only */'), svc, cnt), 'staff allowed to launch');
    fires(() => rule(act, swap(svc, 'const c = await ctx(true);', 'const c = await ctx(false);'), cnt), 'service guard loosened');
    fires(() => rule(act, svc, swap(cnt, 'const missing =', 'const missing2 =')), 'counts changed');
    return 'action / service / counts pinned';
  });

  await test('C-02 pause only through the confirm; one call site; the approved pause copy; no primary pause button', () => {
    const rule = (m, menu) => {
      assert(count(m, /setCourseLaunchAction\(/g) === 1 && /const r = await setCourseLaunchAction\(view\.exam\.id, confirm\);/.test(m), 'one call site: apply');
      assert(count(m, /onClick=\{apply\}/g) === 2 && count(m, /\bapply\(/g) === 0, 'apply runs only from the two confirm buttons');
      const pauseDlg = (m.match(/open=\{confirm === "PAUSED"\}[\s\S]*?<\/Dialog>/) || [''])[0];
      assert(pauseDlg.includes(APPROVED_PAUSE) && /onClick=\{apply\}/.test(pauseDlg) && /"Pause course"/.test(pauseDlg), 'pause confirm: the approved copy + its confirm button');
      assert(count(m, /setConfirm\("PAUSED"\)/g) === 1 && /onPause=\{live \? \(\) => setConfirm\("PAUSED"\) : null\}/.test(m), 'only the ⋯ menu (live only) opens the pause confirm');
      assert(!/className=\{btnPrimary\}[^>]*setConfirm\("PAUSED"\)|setConfirm\(live \? "PAUSED"/.test(m), 'no primary pause / toggle button');
      assert(/onClick=\{\(\) => \{\s*close\(false\);\s*onPause\(\);\s*\}\}/.test(menu) && !/setCourseLaunchAction|apply/.test(menu), 'the menu item only opens the confirm');
      assert(!/window\.(confirm|alert|prompt)\(/.test(m + menu), 'no browser dialogs');
    };
    const m = read(MATRIX);
    const menu = read(MENU);
    rule(m, menu);
    fires(() => rule(swap(m, '<CourseMenu exam={exam} live={live} onPause={live ? () => setConfirm("PAUSED") : null} />', '<CourseMenu exam={exam} live={live} onPause={live ? apply : null} />'), menu), 'menu pauses directly');
    fires(() => rule(swap(m, 'its lessons stay readable on their own', 'and its lessons'), menu), 'pause copy changed');
    fires(() => rule(m.replace('<CourseMenu ', '<button type="button" className={btnPrimary} onClick={() => setConfirm("PAUSED")}>Pause course</button><CourseMenu '), menu), 'a primary pause button');
    fires(() => rule(m, swap(menu, 'onPause();', 'onPause(); void setCourseLaunchAction;')), 'menu calls the action');
    // render: a live course has no Pause / Launch button on the page itself (only inside the closed confirm)
    const live = outsideDialogs(render('LIVE'));
    assert(!/>Pause course</.test(live) && !/data-course-launch/.test(live), 'render (live): no pause / launch button on the page');
    return 'menu → confirm → apply';
  });

  await test('C-03 header states: live / paused / not launched / no syllabus', () => {
    const rule = (overrides) => {
      const live = outsideDialogs(render('LIVE', { overrides }));
      const paused = outsideDialogs(render('PAUSED', { overrides }));
      const none = outsideDialogs(render(null, { overrides }));
      const noSyl = outsideDialogs(render(null, { state: 'NO_SYLLABUS', overrides }));
      assert(/<h1[^>]*>Coverage &amp; launch<\/h1>/.test(live), 'title');
      assert(new RegExp(`data-coverage-exam="${U(900)}"`).test(live), 'the page root names its exam (the live pages gate P-4 opens it)');
      assert(/data-course-status="live"[^>]*>[\s\S]*?Course live/.test(live) && count(live, /data-course-launch/g) === 0, 'live: "Course live", no primary');
      assert(/data-course-status="paused"[^>]*>[\s\S]*?Course paused/.test(paused) && count(paused, /data-course-launch=""/g) === 1, 'paused: "Course paused" + one "Launch course"');
      assert(/data-course-status="none"[^>]*>[\s\S]*?Not launched/.test(none) && count(none, /data-course-launch=""/g) === 1, 'not launched: one "Launch course"');
      assert(count(noSyl, /data-course-launch/g) === 0 && /No published syllabus/.test(noSyl), 'no syllabus: no launch');
      for (const html of [live, paused, none]) assert(count(html, /data-course-menu=""/g) === 1 && /aria-haspopup="menu"/.test(html), 'the ⋯ menu button');
      const src = overrides[MENU] ?? read(MENU);
      assert(/\{live && \(\s*<a role="menuitem" href=\{`\/exams\/\$\{exam\.slug\}\/course`\} target="_blank"/.test(src), 'View course on student site ↗: live only, new tab');
      assert(/href=\{`\/admin\/syllabus\?exam=\$\{exam\.id\}`\}/.test(src) && /\{live && onPause && \(/.test(src), 'Open syllabus always; Pause course… live only');
      const m = overrides[MATRIX] ?? read(MATRIX);
      const launchDlg = (m.match(/open=\{confirm === "LIVE"\}[\s\S]*?<\/Dialog>/) || [''])[0];
      assert(/href="\/admin\/access"/.test(launchDlg) && /"Launch course"/.test(launchDlg) && /onClick=\{apply\}/.test(launchDlg), 'launch: its own confirm, Free & Pro link');
    };
    rule({});
    const m = read(MATRIX);
    fires(() => rule({ [MATRIX]: swap(m, '{view?.state === "OK" && !live && (', '{view?.state === "OK" && (') }), 'launch shown while live');
    fires(() => rule({ [MATRIX]: swap(m, ': live ? "Course live" : "Course paused"', ': live ? "Live" : "Paused"') }), 'pill wording');
    fires(() => rule({ [MENU]: swap(read(MENU), '{live && (\n            <a role="menuitem"', '{(\n            <a role="menuitem"') }), 'view course for a paused course');
    return '4 states';
  });

  const V = loader()(VIEW);

  await test('C-04 sections: nearest SECTION else PAPER, merged by title, multi-section nodes, Other / All topics', () => {
    const n = (id, parent, kind, title, order, maps = []) => ({ id, parent_node_id: parent, node_kind: kind, raw_title: title, display_order: order, exam_syllabus_canonical_mappings: maps.map((c) => ({ canonical_node_id: c })) });
    const nodes = [
      n('p1', null, 'PAPER', 'Tier 1', 1),
      n('s2', 'p1', 'SECTION', 'Reasoning', 2),
      n('s1', 'p1', 'SECTION', 'General Awareness', 1),
      n('u1', 's1', 'UNIT', 'History', 1, ['A', 'B']),
      n('u2', 's2', 'UNIT', 'Series', 1, ['C', 'A']), // A under two sections
      n('u3', 'p1', 'UNIT', 'Loose', 9, ['D']), // no SECTION → its PAPER
      n('v2s', null, 'SECTION', 'General  awareness', 5), // second version, same section (merged by title)
      n('v2u', 'v2s', 'UNIT', 'Polity', 1, ['E', null]),
      n('orphan', null, 'UNIT', 'No parent', 1, ['F']), // no section, no paper
    ];
    const rule = (Vx) => {
      const s = Vx.sectionsFromSyllabus(nodes);
      assert(JSON.stringify(s.map((x) => x.title)) === JSON.stringify(['General Awareness', 'Tier 1', 'Reasoning']) || JSON.stringify(s.map((x) => x.title)) === JSON.stringify(['General Awareness', 'Reasoning', 'Tier 1']), `sections: ${JSON.stringify(s.map((x) => x.title))}`);
      const by = Object.fromEntries(s.map((x) => [x.title, x.nodeIds.join(',')]));
      assert(by['General Awareness'] === 'A,B,E' && by['Reasoning'] === 'C,A' && by['Tier 1'] === 'D', JSON.stringify(by));
      const rows = ['A', 'B', 'C', 'D', 'E', 'F'].map((id, i) => ({ ...row(i + 1, 'CORE', i % 2 === 0), nodeId: id }));
      const tabs = Vx.groupBySection(rows, s);
      const t = Object.fromEntries(tabs.map((x) => [x.title, `${x.published}/${x.total}`]));
      assert(t['General Awareness'] === '2/3' && t['Reasoning'] === '2/2' && t['Other topics'] === '0/1', JSON.stringify(t));
      assert(tabs[tabs.length - 1].key === 'other', 'Other topics last');
      const all = Vx.groupBySection(rows, []);
      assert(all.length === 1 && all[0].title === 'All topics' && all[0].total === 6, 'no sections → one All topics');
      assert(Vx.groupBySection([], s).length === 0, 'no rows → no tabs');
    };
    rule(V);
    const src = read(VIEW);
    const broken = (a, b) => loader({}, { [VIEW]: swap(src, a, b) })(VIEW);
    fires(() => rule(broken('if (cur.node_kind === "SECTION") return cur;', 'if (cur.node_kind === "PAPER") return cur;')), 'paper before section');
    fires(() => rule(broken('const key = slugKey(s.raw_title);', 'const key = s.id;')), 'not merged by title');
    fires(() => rule(broken('if (rest.length) tabs.push(tab(OTHER_KEY, "Other topics", rest));', '')), 'Other topics dropped');
    fires(() => rule(broken('for (const id of ids) {', 'for (const id of ids.slice(0, 1)) {')), 'a mapping dropped');
    return 'nearest section, merge, multi-map';
  });

  await test('C-05 filters / sort / search / Show N more', () => {
    const rule = (Vx, tableSrc) => {
      const miss = Vx.filterRows(ROWS, 'missing', '');
      assert(miss.length === ROWS.filter((r) => !r.en).length && miss.every((r) => !r.en), 'Missing = no English lesson');
      const order = ['HIGH_YIELD', 'CORE', 'MODERATE', 'LOW', 'OPTIONAL', null];
      const ranks = miss.map((r) => order.indexOf(r.weightageTier));
      assert(ranks.every((x, i) => i === 0 || ranks[i - 1] <= x), `high yield first: ${ranks.join(',')}`);
      const hy = miss.filter((r) => r.weightageTier === 'HIGH_YIELD').map((r) => r.path);
      assert(hy.join() === [...hy].sort().join(), 'then master order');
      assert(Vx.filterRows(ROWS, 'published', '').every((r) => r.en) && Vx.filterRows(ROWS, 'all', '').length === ROWS.length, 'Published / All');
      assert(Vx.filterRows(ROWS, 'all', 'topic 13').map((r) => r.name).join() === 'Topic 13' && Vx.filterRows(ROWS, 'all', 'high yield').every((r) => r.weightageTier === 'HIGH_YIELD'), 'search: name or priority');
      const c = Vx.filterCounts(ROWS);
      assert(c.missing + c.published === c.all && c.all === 24, 'counts');
      assert(Vx.PAGE_ROWS === 15, '15 rows per page');
      assert(/useState<CoverageFilter>\("missing"\)/.test(tableSrc), 'Missing is the default');
      assert(/const shown = rows\.slice\(0, limit\);/.test(tableSrc) && /Show \{more\} more/.test(tableSrc), 'Show N more');
    };
    const src = read(VIEW);
    const table = read(TABLE);
    rule(V, table);
    fires(() => rule(loader({}, { [VIEW]: swap(src, 'rank(a.weightageTier) - rank(b.weightageTier) ||', '') })(VIEW), table), 'not high yield first');
    fires(() => rule(loader({}, { [VIEW]: swap(src, 'if (filter === "missing" && r.en) return false;', '') })(VIEW), table), 'Missing shows published');
    fires(() => rule(V, swap(table, 'useState<CoverageFilter>("missing")', 'useState<CoverageFilter>("all")')), 'default All');
    // render: 15 rows, "Show N more", the Missing chip pressed
    const html = render('LIVE');
    const missingGA = ROWS.slice(0, 20).filter((r) => !r.en).length;
    assert(count(html, /data-coverage-row=/g) === Math.min(15, missingGA), `render: ${count(html, /data-coverage-row=/g)} rows`);
    assert(missingGA <= 15 || new RegExp(`Show ${missingGA - 15} more`).test(html), 'render: Show N more');
    assert(/aria-pressed="true"[^>]*data-filter="missing"/.test(html), 'render: Missing pressed');
    return `${missingGA} missing in the first section`;
  });

  await test('C-06 one list: each topic once; no "Build next", no "All mapped nodes"', () => {
    const rule = (m, t) => {
      assert(!/Build next|All mapped nodes|c\?\.missing\.slice|c\?\.rows\.map/.test(code(m) + code(t)), 'the old lists are gone');
      assert(count(m, /<CoverageTable /g) === 1 && count(t, /<table /g) === 1, 'one table');
    };
    const m = read(MATRIX);
    const t = read(TABLE);
    rule(m, t);
    fires(() => rule(m.replace('<CoverageTable ', '<h2>Build next</h2><CoverageTable '), t), 'Build next back');
    fires(() => rule(m.replace('<CoverageTable ', '<CoverageTable /><CoverageTable '), t), 'two tables');
    const html = render('LIVE', { sections: [{ key: 'all', title: 'All', order: 1, nodeIds: ROWS.slice(0, 6).map((r) => r.nodeId) }] });
    for (const r of ROWS.slice(0, 6).filter((x) => !x.en)) assert(count(html, new RegExp(`>${r.name}<`, 'g')) === 1, `${r.name} shown once`);
    return 'single table';
  });

  await test('C-07 India time: h23, never "24:xx", no UTC on the screen', () => {
    const rule = (Vx, m, viewSrc = read(VIEW)) => {
      // V8 / ICU builds differ: hour12:false prints "24:10" on some — the source must say hourCycle "h23"
      assert(/hourCycle: "h23"/.test(code(viewSrc)) && !/hour12/.test(code(viewSrc)), 'formatIst: hourCycle "h23", never hour12');
      assert(Vx.formatIst('2026-12-04T18:40:00Z') === '5 Dec 2026, 00:10 IST', `after midnight IST: ${Vx.formatIst('2026-12-04T18:40:00Z')}`);
      assert(Vx.formatIst('2026-12-04T00:39:00Z') === '4 Dec 2026, 06:09 IST', Vx.formatIst('2026-12-04T00:39:00Z'));
      assert(Vx.formatIst(null) === null && Vx.formatIst('nope') === null, 'no date → nothing');
      assert(!/UTC|toISOString|hour12/.test(code(m)), 'no UTC / toISOString / hour12 on the screen');
    };
    const src = read(VIEW);
    const m = read(MATRIX);
    rule(V, m);
    const h12 = swap(src, 'hourCycle: "h23"', 'hour12: false');
    fires(() => rule(loader({}, { [VIEW]: h12 })(VIEW), m, h12), 'hour12:false (24:xx)');
    fires(() => rule(V, m + '\nconst t = new Date().toISOString().slice(0, 16) + " UTC";'), 'UTC back');
    const html = render('PAUSED');
    assert(/Paused since 5 Dec 2026, 00:10 IST/.test(html) && /last lesson published 12 Dec 2026, 01:35 IST/.test(html) && !/24:\d\d/.test(html), 'render: IST times');
    return 'IST';
  });

  await test('C-08 Design System v2: pill tabs, no red / amber Missing, 48 px targets, ≥ 12 px text, focus rings', () => {
    const PILLS_SRC = read('components/admin/pill-tabs.tsx');
    const rule = (t, m, menu, pills = PILLS_SRC) => {
      const all = t + m + menu;
      assert(/import \{ PillTabs \} from "@\/components\/admin\/pill-tabs";/.test(t) && /<PillTabs\s/.test(t) && /count: `\$\{t\.published\}\/\$\{t\.total\}`/.test(t), 'section tabs = the shared pill tabs, "published / total"');
      assert(!/danger|warning|amber|yellow|red-/.test(t), 'the table: no red / amber (Missing is never red)');
      assert(!/text-\[(?:[0-9]|1[01])px\]|text-\[0?\.[0-6]/.test(all), 'no text under 12 px');
      const targets = t.match(/<button\b[\s\S]*?<\/button>|<Link\b[\s\S]*?<\/Link>/g) || [];
      assert(targets.length >= 3, 'the table has its buttons and links');
      for (const el of targets) assert(/min-h-12/.test(el) && /focus-ring/.test(el), `48 px target with a focus ring: ${el.replace(/\s+/g, ' ').slice(0, 90)}`);
      assert(/className=\{cn\(field, "w-full pl-9"\)\}/.test(t), 'search: the 48 px field');
      // PILL-TABS-48 (ADMIN-BUTTONS-1): the shared pills are 48 px themselves; no per-page override any more
      assert(/data-coverage-tabs=""/.test(t) && !/data-pill-tab\]\]:min-h/.test(t) && /"focus-ring inline-flex min-h-12 /.test(pills), 'section tabs 48 px from the shared pills, no per-page override');
      assert(/className=\{btnIcon\}/.test(menu) && /className=\{btnPrimary\}/.test(m), '⋯ and buttons: the 48 px button classes');
      assert(/overflow-x-auto/.test(t) && /min-w-0/.test(t), 'the table scrolls in its own box (no page sideways scroll on a phone)');
      assert(/sm:min-w-\[34rem\]/.test(t) && !/"w-full min-w-\[/.test(t) && /className="hidden px-4 py-2 align-middle sm:table-cell"/.test(t) && /<div className="mt-1 sm:hidden">\s*<Priority /.test(t), 'phone: priority under the name; Topic · English · Hindi fit without a sideways scroll');
    };
    const t = read(TABLE);
    const m = read(MATRIX);
    const menu = read(MENU);
    rule(t, m, menu);
    fires(() => rule(t.replace('border-cl-line bg-cl-white text-cl-slate hover:bg-cl-cloud', 'border-danger-200 bg-danger-50 text-danger-800'), m, menu), 'Missing chip red');
    fires(() => rule(t.replace('"focus-ring inline-flex min-h-12 items-center whitespace-nowrap rounded-control border border-cl-blue-line', '"focus-ring inline-flex min-h-8 items-center whitespace-nowrap rounded-control border border-cl-blue-line'), m, menu), 'Build lesson under 48 px');
    fires(() => rule(t + '<span className="text-[11px]">x</span>', m, menu), '11 px text');
    fires(() => rule(swap(t, ' data-coverage-tabs=""', ' [&_[data-pill-tab]]:min-h-12 data-coverage-tabs=""'), m, menu), 'a per-page tab override back');
    fires(() => rule(t, m, menu, PILLS_SRC.replace('"focus-ring inline-flex min-h-12 ', '"focus-ring inline-flex min-h-11 ')), 'shared pills back at 44 px');
    fires(() => rule(t.replace('<PillTabs', '<OldTabs'), m, menu), 'not the pill tabs');
    fires(() => rule(t.replace('className="relative overflow-x-auto"', 'className="relative"'), m, menu), 'table not in its own scroller');
    fires(() => rule(swap(t, 'sm:min-w-[34rem]', 'min-w-[34rem]'), m, menu), 'phone table wider than the screen');
    return 'v2 rules';
  });

  await test('C-09 the extra reader: server-only, admin guard first, read only, paged; the page guard first', () => {
    const rule = (r, p) => {
      assert(/^import "server-only";/.test(r), '"server-only" first');
      const g = /async function db\(\) \{\s*const auth = await guardAdminAction\(\{ permission: \[([^\]]+)\] \}\);\s*return auth\.ok \? createAdminServerSupabaseClient\(\) : null;/.exec(r);
      assert(g && adminOnlyKeys([...g[1].matchAll(/"([a-z_.]+)"/g)].map((m) => m[1])), 'admin guard before the service-role client (keys the Staff preset lacks)');
      assert(count(r, /const c = await db\(\);\s*if \(!c\) return/g) === 2, 'every export guarded');
      assert(!/\.(insert|update|upsert|delete)\(/.test(r), 'reads only');
      const rpcs = r.match(/\.rpc\("([a-z_]+)"/g) || [];
      assert(rpcs.length === 1 && rpcs[0] === '.rpc("fn_servable_node_lessons"', `one RPC: ${rpcs.join()}`);
      assert(count(r, /pageAll</g) === 2 && /\.truncated\)/.test(r), 'row reads paged; a cut read fails');
      const pg = /await requireAdminPage\(\{ permission: "([a-z_.]+)", path: "\/admin\/coverage" \}\); \/\/ admin only\n\s*const \{ exam \} = await searchParams;/.exec(p);
      assert(pg && adminOnlyKeys([pg[1]]), 'the page guard first, admin only');
    };
    const r = read(READER);
    const p = read(PAGE);
    rule(r, p);
    fires(() => rule(r.replace('import "server-only";\n', ''), p), 'no server-only');
    fires(() => rule(swap(r, 'const auth = await guardAdminAction({ permission: ["system.view", "lessons.edit"] });\n  return auth.ok ?', 'const auth = { ok: true };\n  return auth.ok ?'), p), 'no guard');
    fires(() => rule(swap(r, 'permission: ["system.view", "lessons.edit"]', 'permission: ["system.view", "questions.view"]'), p), 'a staff key in the reader guard');
    fires(() => rule(r + '\nvoid c.from("x").update({});', p), 'a write');
    fires(() => rule(r, swap(p, 'await requireAdminPage({ permission: "system.view", path: "/admin/coverage" });', 'await requireAdminPage({ permission: "questions.view", path: "/admin/coverage" });')), 'staff page');
    return 'read only';
  });

  await test('C-10 the screenshot fixture: fixture builds only, 404 on production, no reads', () => {
    const FX = 'app/(coverage-fixture)/dev/coverage-fixture/page.fixture.tsx';
    const rule = (p, exists) => {
      assert(/if \(process\.env\.VERCEL_ENV === "production" \|\| process\.env\.EXAM_UX_FIXTURE !== "1"\) notFound\(\);/.test(p), 'the production / flag 404');
      assert(!/supabase|@\/services\/|server-only|fetch\(/i.test(code(p)), 'no server read');
      assert(exists('app/(coverage-fixture)/layout.fixture.tsx') && !exists('app/(coverage-fixture)/layout.tsx') && !exists('app/(coverage-fixture)/dev/coverage-fixture/page.tsx'), 'fixture-only extensions');
      assert(/EXAM_UX_FIXTURE === "1" \? \["fixture\.tsx"\]/.test(read('next.config.ts')), 'pageExtensions gate');
    };
    const p = read(FX);
    const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
    rule(p, exists);
    fires(() => rule(swap(p, 'process.env.VERCEL_ENV === "production" || ', ''), exists), 'no production 404');
    fires(() => rule(p + '\nimport { createAdminServerSupabaseClient } from "@/lib/supabase/server";', exists), 'a server read');
    fires(() => rule(p, (rel) => rel.endsWith('layout.tsx') || exists(rel)), 'a plain layout.tsx');
    return 'fixture-only';
  });

  // ADMIN-UX-5 (decision 137): the CSS rule became the shared picker's hideTag option (same intent, stricter: the tag is
  // not drawn at all here, and the picker still draws it by default everywhere else)
  await test('C-11 the picker status tag is hidden on /admin/coverage (hideTag); the shared picker draws it by default', () => {
    const PICK = 'components/admin/exam-picker/exam-picker.tsx';
    const rule = (m, p) => {
      assert(/<div className="min-w-0 max-w-full" data-coverage-picker="">\s*<ExamPicker exams=\{pickerList\} selectedId=\{exam\.id\} action="\/admin\/coverage" hideTag \/>/.test(m), 'the coverage picker passes hideTag');
      assert(/data-exam-tag=\{live \? "live" : "draft"\}/.test(p) && /hideTag = false/.test(p) && /\{!hideTag && selected && <StatusTag live=\{selected\.isActive\} \/>\}/.test(p) && /\{!hideTag && <StatusTag live=\{e\.isActive\} \/>\}/.test(p), 'the shared picker draws its tag unless hideTag');
      assert(!/exam-picker/.test(read('components/admin/coverage/coverage-table.tsx')), 'no second picker');
    };
    const m = read(MATRIX);
    const p = read(PICK);
    rule(m, p);
    fires(() => rule(swap(m, ' hideTag />', ' />'), p), 'tag shown');
    fires(() => rule(m, swap(p, 'hideTag = false', 'hideTag = true')), 'tag hidden by default everywhere');
    // render (the hydrated picker is client-only; the server render is the no-JS form): the wrapper is there
    assert(/data-coverage-picker=""/.test(render('PAUSED')), 'render: the wrapper');
    return 'CSS only';
  });

  await test('C-12 prod-smoke: anonymous /dev/coverage-fixture → 404', () => {
    const rule = (sm) => {
      assert(/const fx = await get\('\/dev\/coverage-fixture'\);/.test(sm) && /check\('anon \/dev\/coverage-fixture → 404 \(fixture builds only\)', fx\.status === 404 && !\/data-coverage-fixture\|data-admin-coverage\/\.test\(fxBody\)/.test(sm), 'the smoke check');
      assert(!/BYPASS|cookie/i.test((sm.match(/const fx = await get[\s\S]*?\n  \}/) || [''])[0]), 'anonymous: the shared get(), no session');
    };
    const sm = read('scripts/smoke/anonymous-smoke.cjs');
    rule(sm);
    fires(() => rule(swap(sm, 'fx.status === 404 &&', 'fx.status < 500 &&')), 'any status accepted');
    fires(() => rule(swap(sm, "const fx = await get('/dev/coverage-fixture');", "const fx = { status: 404, text: async () => '' };")), 'check not run');
    return 'in anonymous-smoke';
  });

  console.log(`\nADMIN-UX-4 coverage offline: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
