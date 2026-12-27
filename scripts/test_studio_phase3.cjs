#!/usr/bin/env node
/**
 * Courage Studio phase 3 — batch 1 (Question bank, Question drafts / factory, Question reports, Current affairs admin):
 * the Studio template, statically. Offline, reads source only.
 *   P3-01 each batch-1 page uses StudioPageHeader with exactly ONE primary action (R4); quiet secondary actions
 *   P3-02 D-5: every report count is computed with the SAME predicate as its filter (Verified / Resolved separate)
 *   P3-03 list rows and filter counts are real buttons (no clickable <div>); counts are aria-pressed toggles
 *   P3-04 every <select> in the batch-1 components has a name (associated label / StudioField / aria-label)
 *   P3-05 icon-only buttons are named (delete / previous / next / close)
 *   P3-06 list + drawer: the question add / edit forms and the report inspector open in StudioDrawer (native dialog)
 *   P3-07 v3 status chips (StatusChip) for statuses; unknown counts show "–", never a made-up 0 (R12)
 *   P3-08 the factory tabs: real tablist / tab / tabpanel with arrow keys; underline style (no second solid primary)
 * Batch 2 (Mock tests + the mock-test setup overview, Patterns, Sections, Categories, Schedules, Bulk import):
 *   B2-01 Studio header; exactly ONE primary on the list pages and the overview; Schedules / Bulk import keep the
 *         contextual actions in their tabs (no solid primary in the header, no solid-blue tab)
 *   B2-02 list + drawer: create and edit open in StudioDrawer; no hand-rolled fixed overlay modal on the 3 list pages
 *   B2-03 every input / select / textarea on the 3 list pages has an id with a StudioField / <label htmlFor>
 *   B2-04 icon-only buttons are named (aria-label), never by title alone; pagination is labelled
 *   B2-05 v3 status chips; an inactive item reads "Inactive" (not "Draft"); stat strips filter (aria-pressed) with
 *         counts from the same list the filter uses
 *   B2-06 Schedules + Bulk import: real tablist / tab / tabpanel with arrow keys, underline style
 *   B2-07 R12: the question count is null on a failed read ("–"), never a made-up 0; failed toggles are shown
 * ADMIN-UX-13 (owner, 14 Dec 2026): Question reports moved into the shared Reports & support inbox
 *   (components/admin/inbox/inbox-layout.tsx, checked here as "inbox"): its one header, its status chips (counts and filter
 *   from the SAME chip statuses), its row buttons and its StudioDrawer are now the P3-01 / 02 / 03 / 06 anchors. Same
 *   meaning; the question bank, review and CA pins are ADMIN-UX-11's, unchanged here.
 * Run: node scripts/test_studio_phase3.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    const info = fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 900)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

const FILES = {
  bank: 'components/admin/admin-question-manager.tsx',
  // ADMIN-UX-11 (owner design #147): the Question Factory screen is retired — its tabs became Questions › Add questions
  // (three sub-tab pages) and Questions › Review
  review: 'components/admin/questions/review-queue.tsx',
  addUi: 'components/admin/questions/question-ui.tsx',
  reportsPage: 'app/(site)/admin/support/question-reports/page.tsx',
  reports: 'components/admin/admin-question-reports-manager.tsx',
  inbox: 'components/admin/inbox/inbox-layout.tsx',
  caHeader: 'components/admin/current-affairs/current-affairs-header.tsx',
  caStats: 'components/admin/current-affairs/current-affairs-stats-bar.tsx',
  caFilter: 'components/admin/current-affairs/current-affairs-filter-bar.tsx',
  caTable: 'components/admin/current-affairs/current-affairs-table.tsx',
};
const S = Object.fromEntries(Object.entries(FILES).map(([k, f]) => [k, code(read(f))]));

test('P3-01 Studio header with exactly ONE primary action per page', () => {
  // ADMIN-UX-11: one primary per VIEW — the Bank page has one ("Add questions"); its side panel and its edit drawer
  // (each a modal view of its own) have at most one each. Review's list has none; its panel one per stage (the
  // ADMIN-UX-11 gate U-03 checks the stages are exclusive).
  // REVIEW-STUDENT-FIXPACK (owner, 17 Dec 2026): a shared modal (<Dialog>) is a view of its own too — the fast-review
  // confirmation has its one confirm button; the Review list itself still has none
  const views = (src) => src.split(/<StudioDrawer|<Dialog\b/);
  const nPrim = (src) => (src.match(/className=\{studioPrimaryAction\}/g) || []).length;
  for (const [k, src] of [['bank', S.bank], ['review', S.review], ['ca', S.caHeader]]) {
    assert(/<StudioPageHeader\b/.test(src), `${k}: no StudioPageHeader`);
    const [page, ...drawers] = views(k === 'review' ? src.slice(0, src.indexOf('function ReviewPanel(')) : src);
    if (k === 'review') {
      // ADMIN-POLISH (owner #175, 27 Dec 2026, B1): the Review list has AT MOST ONE primary — only the selection toolbar's
      // Publish, and it is primary (blue) only when it has at least one approved question to publish; otherwise it is a
      // disabled secondary pill with its reason beside it. The drawer's Approve rule (U-03) is unchanged.
      const list = page.replace(/^import [\s\S]*? from "[^"]+";$/gm, '');
      const uses = list.match(/\bstudioPrimaryAction\b/g) || [];
      assert(nPrim(page) === 0 && uses.length <= 1, `review: ${uses.length} primary actions on the list`);
      if (uses.length === 1) {
        const bar = list.slice(list.indexOf('data-review-bulk=""'), list.indexOf('</div>\n      )}', list.indexOf('data-review-bulk=""')));
        const btn = (bar.match(/<button\b(?:=>| > 0|[^>])*data-review-bulk-publish=""[^>]*>/) || [''])[0];
        assert(/className=\{`focus-ring \$\{publishCount > 0 \? studioPrimaryAction : studioQuietAction\}`\}/.test(btn) && /disabled=\{publishCount === 0\}/.test(btn), 'review: the one primary is not the toolbar Publish (blue only with an approved question, else disabled secondary)');
        assert(/\{isAdmin && publishCount === 0 && \(\s*<span id="rq-publish-why"/.test(bar) && /aria-describedby=\{publishCount === 0 \? "rq-publish-why" : undefined\}/.test(btn), 'review: the disabled Publish has no reason beside it');
        assert(/const publishCount = Math\.min\(publishTarget\.length, FAST_REVIEW_MAX\);/.test(list) && /const publishIds = isAdmin \? \[\.\.\.selected\]\.filter\(\(id\) => items\.some\(\(i\) => i\.versionId === id && i\.lifecycleStatus === "APPROVED"\)\) : \[\];/.test(list), 'review: Publish counts something other than approved questions');
      }
    } else assert(nPrim(page) === 1, `${k}: ${nPrim(page)} primary actions on the page`);
    drawers.forEach((d, i) => assert(nPrim(d) <= 1, `${k}: drawer ${i + 1} has ${nPrim(d)} primary actions`));
  }
  // ADMIN-UX-13: the reports page draws the shared inbox; its ONE header has no primary action (decisions are in the panel)
  assert(/<AdminQuestionReportsManager\b/.test(S.reportsPage) && /<InboxLayout\s+kind="reports"/.test(S.reports) && (S.inbox.match(/<StudioPageHeader\b/g) || []).length === 1 && !/<h1\b/.test(S.inbox) && !/studioPrimaryAction/.test(S.inbox), 'reports page header'); // ADMIN-CONSISTENCY-1: the ONE header is the shared StudioPageHeader
  assert(!/bg-(emerald|purple|indigo)-50 hover:bg-/.test(S.caHeader), 'CA: no coloured pseudo-primary buttons');
  return 'bank, review, reports, current affairs';
});

test('P3-02 D-5: each report count uses the same predicate as its filter', () => {
  const r = S.reports;
  // ADMIN-UX-13: counts and filter both use the chip's statuses (lib/admin/support-inbox.ts) on r.status
  const inbox = code(read('lib/admin/support-inbox.ts'));
  assert(/statusOf=\{\(r\) => r\.status\}/.test(r) && /out\[c\.key\] = statuses\.filter\(\(s\) => c\.statuses\.includes\(String\(s\)\)\)\.length;/.test(inbox) && /const counts = useMemo\(\(\) => chipCounts\(kind, items\.map\(statusOf\)\), \[kind, items, statusOf\]\);/.test(S.inbox), 'count = r.status === key');
  assert(/const shown = items\.filter\(\(t\) => current\.statuses\.includes\(statusOf\(t\)\)/.test(S.inbox), 'filter = r.status === key');
  assert(/\{ key: "verified", label: "Verified", statuses: \["VERIFIED"\] \}/.test(inbox) && /\{ key: "resolved", label: "Resolved", statuses: \["RESOLVED"\] \}/.test(inbox), 'Verified and Resolved counted separately');
});

test('P3-03 rows and counts are buttons; no clickable divs', () => {
  for (const [k, src] of Object.entries(S)) assert(!/<div[^>]*\sonClick=/.test(src.replace(/<dialog[\s\S]*?>/g, '')), `${k}: clickable <div>`);
  assert(/<button type="button" onClick=\{\(\) => setOpenId\(idOf\(t\)\)\}/.test(S.inbox) && /aria-pressed=\{on\}/.test(code(read('components/admin/inbox/ui.tsx'))), 'report rows are buttons');
  const strip = code(read('components/admin/studio/studio-page.tsx'));
  assert(/aria-pressed=\{!!s\.active\}/.test(strip), 'counts are aria-pressed toggles');
});

test('P3-04 every <select> in batch 1 has a name', () => {
  const bad = [];
  for (const [k, src] of Object.entries(S)) {
    for (const m of src.matchAll(/<select\b([^>]*)>/g)) {
      const attrs = m[1];
      const id = (attrs.match(/\bid=["{]([^"}]+)["}]/) || [])[1];
      const named = /aria-label=|aria-labelledby=/.test(attrs) || (id && new RegExp(`htmlFor=["{]${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["}]`).test(src));
      if (!named) bad.push(`${k}: <select${attrs.slice(0, 60)}>`);
    }
  }
  assert(bad.length === 0, bad.join('\n        '));
});

test('P3-05 icon-only buttons are named', () => {
  assert(/aria-label="Delete question"/.test(S.bank) && /aria-label="Previous page"/.test(S.bank) && /aria-label="Next page"/.test(S.bank), 'bank: delete / prev / next');
  assert(/aria-label=\{`Close \$\{title\}`\}/.test(code(read('components/admin/studio/studio-drawer.tsx'))), 'drawer close button');
});

test('P3-06 list + drawer: add / edit / inspect open in the Studio drawer (native dialog)', () => {
  const d = code(read('components/admin/studio/studio-drawer.tsx'));
  assert(/<dialog/.test(d) && /showModal\(\)/.test(d) && /aria-labelledby=\{titleId\}/.test(d), 'native modal dialog, labelled');
  // ADMIN-UX-11: adding is its own page (Questions › Add questions); the row opens the side panel, Edit the edit drawer
  assert(/<StudioDrawer\s+open=\{!!panelQuestion\}/.test(S.bank) && /<StudioDrawer open=\{!!editingQuestion\}/.test(S.bank), 'bank: panel + edit drawers');
  assert(/<StudioDrawer\s+open=\{!!open\}/.test(S.inbox) && /renderPanel=\{/.test(S.reports), 'reports: inspector drawer');
  assert(/<Link href="\/admin\/questions\/add" className=\{studioPrimaryAction\}>/.test(S.bank), 'bank: "Add questions" opens the Add questions page');
  assert(/<StudioDrawer\b/.test(S.review) && /open=\{!!versionId\}/.test(S.review), 'review: the question opens in the Studio drawer');
});

test('P3-07 v3 status chips; unknown counts show "–", never 0', () => {
  assert(/<StatusChip status=\{r\.status\} \/>/.test(S.reports) && /<StatusChip status=\{status\} \/>/.test(S.caTable), 'StatusChip in reports + CA');
  assert(/const v = \(n: number \| undefined\) => \(isLoading \|\| !stats \? null : n \?\? 0\);/.test(S.caStats), 'CA counts null while loading / unknown');
  // ADMIN-CONSISTENCY-1: the strip renders the shared TileNumber — a dash (aria-hidden) read as "not available" for null, never 0
  { const sp = code(read('components/admin/studio/studio-page.tsx')); assert(/<TileNumber value=\{s\.value\} \/>/.test(sp) && /<span aria-hidden="true">—<\/span>\s*<span className="sr-only">not available<\/span>/.test(sp) && /if \(typeof value === "number"\) return/.test(sp), 'the strip renders "—" (not available) for null'); }
});

// ADMIN-UX-11: the Factory's in-page tabs became Add questions' three sub-tab PAGES (a link and a reload keep the
// place): links in a labelled nav, the current one aria-current="page" (the nav-tab pattern, like Test programs); no
// solid-blue tab (no second primary). The bulk importer keeps its ARIA step tabs (B2-06).
test('P3-08 Add questions sub-tabs: labelled nav of page links, aria-current, no solid-blue tab', () => {
  const f = S.addUi;
  const tabs = f.slice(f.indexOf('export function AddQuestionsTabs('), f.indexOf('export function AddQuestionsShell('));
  assert(/<nav aria-label="Ways to add questions"/.test(tabs) && /ADD_TABS\.map\(/.test(tabs) && /<Link\b/.test(tabs), 'a labelled nav of links');
  assert(/aria-current=\{t\.key === active \? "page" : undefined\}/.test(tabs), 'aria-current on the current sub-tab');
  assert(!/bg-primary-700 text-white|studioPrimaryAction/.test(tabs) && !/studioPrimaryAction/.test(f.slice(f.indexOf('export function AddQuestionsShell('))), 'no solid-blue tab; the shell has no primary');
  // BULK-IMPORTER-2 (decision #157): two sub-tabs; the bulk importer is its own page, opened by a quiet link in the same nav
  const hrefs = [...f.matchAll(/href: "(\/admin\/questions\/add[^"]*)"/g)].map((m) => m[1]);
  assert(hrefs.join() === '/admin/questions/add,/admin/questions/add/generate', `sub-tabs ${hrefs.join()}`);
  assert(/export const BULK_IMPORTER_HREF = "\/admin\/questions\/add\/bulk";/.test(f) && /<Link href=\{BULK_IMPORTER_HREF\} className=\{cn\(chipClass\(false\)/.test(tabs), 'the Bulk import link (quiet chip) in the sub-tab nav');
});

// ---------------------------------------------------------------- batch 2
const B2 = {
  patterns: read('components/admin/admin-patterns-manager.tsx'),
  sections: read('components/admin/admin-sections-manager.tsx'),
  mocks: read('components/admin/admin-mock-tests-manager.tsx'),
  // ADMIN-UX-5: the old Schedules page (cycles + daily program tabs) became two pages — Exams › Cycles and
  // Tests › Test programs (the tabs are now the admin nav's own tabs)
  cycles: read('components/admin/cycles/recruitment-cycles.tsx'),
  programs: read('components/admin/test-programs/daily-program.tsx'),
  bulk: read('components/admin/admin-bulk-import-studio.tsx'),
};
// ADMIN-IA-1 (2026-10-29): Categories folded into Exams and the orphan Mock test setup overview retired (their old
// addresses redirect); the three remaining list pages keep every check
const LISTS = ['patterns', 'sections', 'mocks'];

test('B2-01 Studio header; ONE primary on the list pages; Schedules / Bulk import: no header primary, no solid-blue tab', () => {
  for (const k of LISTS) {
    const src = code(B2[k]);
    assert(/<StudioPageHeader\b/.test(src), `${k}: no StudioPageHeader`);
    const n = (src.match(/className=\{studioPrimaryAction\}/g) || []).length;
    assert(n === 1, `${k}: ${n} primary actions`);
    assert(!/AdminBreadcrumbs|components\/ui\/legacy\/(card|button|badge|alert)/.test(src), `${k}: legacy breadcrumbs / cards / buttons / badges remain`);
  }
  for (const k of ['cycles', 'programs']) {
    const src = code(B2[k]);
    assert(!/AdminBreadcrumbs|components\/ui\/legacy\//.test(src) && !/role="tablist"/.test(src), `${k}: legacy parts or an in-page tab bar`);
    assert((src.match(/className=\{btnPrimary\}/g) || []).length >= 1 && !/<button\b[^>]*bg-primary-700/.test(src), `${k}: the one Design System v2 primary`);
  }
  for (const k of ['bulk']) {
    const src = code(B2[k]);
    assert(/<StudioPageHeader\b/.test(src) && !/AdminBreadcrumbs/.test(src), `${k}: Studio header`);
    const header = src.slice(src.indexOf('<StudioPageHeader'), src.indexOf('/>', src.indexOf('actions={')) + 2);
    assert(!/studioPrimaryAction|bg-primary-700/.test(header), `${k}: a solid primary in the header`);
  }
  return 'mock tests, patterns, sections · cycles, test programs, bulk import';
});

test('B2-02 list + drawer: create and edit open in StudioDrawer; no fixed overlay modal on the 3 list pages', () => {
  for (const k of LISTS) {
    const src = code(B2[k]);
    assert((src.match(/<StudioDrawer\b/g) || []).length === 2, `${k}: create + edit drawers`);
    assert(!/fixed inset-0/.test(src), `${k}: a hand-rolled overlay modal remains`);
  }
  return '4 pages × 2 drawers';
});

test('B2-03 every input / select / textarea on the 3 list pages is labelled', () => {
  let n = 0;
  for (const k of LISTS) {
    const src = code(B2[k]);
    for (const m of src.matchAll(/<(input|select|textarea)\b([^>]*)>/g)) {
      if (/type="hidden"/.test(m[2])) continue;
      const id = /\bid="([^"]+)"/.exec(m[2]);
      assert(id, `${k}: an unlabelled <${m[1]}> (${m[2].slice(0, 60)})`);
      assert(src.includes(`htmlFor="${id[1]}"`), `${k}: #${id[1]} has no StudioField / label`);
      n++;
    }
  }
  // ADMIN-UX-5 (decision 137): the schedules exam choice is the shared exam picker (its own visible label + labelled
  // button and combobox — gate ADMIN-UX-2-FIX F-04), no longer the #sched-exam select
  assert(/<ExamPicker [^>]*onChange=\{chooseExam\}/.test(B2.cycles) && !/id="sched-exam"/.test(B2.cycles), 'cycles: the exam choice is the shared picker');
  assert(/<ExamPicker [^>]*action="\/admin\/mock-tests\/programs" param="exam" hideTag \/>/.test(B2.programs), 'test programs: the exam choice is the shared picker');
  // ADMIN-UX-5: the cycle / day / start fields are wrapped in their <label> (implicit labels)
  for (const k of ['cycles', 'programs']) {
    const src = code(B2[k]);
    const controls = [...src.matchAll(/<(input|select|textarea)\b([^>]*)>/g)].filter((m) => !/type="hidden"/.test(m[2])).length;
    const labels = (src.match(/<label\b/g) || []).length + (src.match(/<legend\b/g) || []).length;
    assert(controls > 0 && labels >= controls - 1, `${k}: ${controls} controls, ${labels} labels`);
  }
  // BULK-IMPORTER-2 (owner #7): the exam is the shared ExamPicker (labelled by its own "Exam" label: aria-labelledby);
  // the section select keeps its <label for>
  assert(/<ExamPicker\s+exams=\{pickerExams\}\s+label="Exam"/.test(B2.bulk) && !/id="bi-category"/.test(B2.bulk), 'bulk: the exam is the shared picker, labelled');
  for (const [k, id] of [['bulk', 'bi-section']]) assert(B2[k].includes(`id="${id}"`) && B2[k].includes(`htmlFor="${id}"`), `${k}: #${id} labelled`);
  return `${n} controls`;
});

test('B2-04 icon-only buttons are named (aria-label); pagination labelled', () => {
  for (const k of LISTS) {
    const src = code(B2[k]);
    for (const m of src.matchAll(/<button\b([^>]*)>\s*<(Edit2|Power|Trash2|ChevronLeft|ChevronRight)\b/g)) assert(/aria-label=/.test(m[1]), `${k}: an unnamed ${m[2]} button`);
    assert(!/title="(Edit|Delete|Toggle|Deactivate|Activate)/.test(src), `${k}: a button named only by title`);
  }
  // ADMIN-UX-12: the sections live on ONE pattern's page (a short table, no pagination); Patterns keeps its pages
  for (const k of ['patterns']) assert(/aria-label="Previous page"/.test(B2[k]) && /aria-label="Next page"/.test(B2[k]) && /aria-label=\{`Page \$\{n\}`\}/.test(B2[k]), `${k}: labelled pagination`);
  // ADMIN-UX-12: the icon-only "⋯" row menus are named (RowMenu puts `label` on the button as aria-label)
  for (const k of ['patterns', 'sections']) {
    const menus = [...code(B2[k]).matchAll(/<RowMenu\b([\s\S]*?)\/>/g)];
    assert(menus.length >= 1 && menus.every((m) => /\blabel=\{`More actions for \$\{/.test(m[1])), `${k}: an unnamed ⋯ menu`);
  }
  assert(/aria-label=\{label\}\s+aria-haspopup="menu"/.test(read('components/admin/patterns/row-menu.tsx')), 'RowMenu names its button');
  assert(/aria-label=\{`Edit \$\{d\.dayLabel\}`\}/.test(B2.programs) && /aria-label=\{`Edit \$\{exam\.title\} \$\{cycle\.cycleYear\}`\}/.test(B2.cycles), 'cycles / test programs: the edit buttons are named');
  return 'ok';
});

test('B2-05 v3 status chips ("Inactive", not "Draft"); stat strips filter with counts from the filtered list', () => {
  assert(/<StatusChip status=\{pattern\.isActive \? "ACTIVE" : "INACTIVE"\} \/>/.test(B2.patterns) && /<StatusChip status=\{mock\.isPublished \? "PUBLISHED" : "DRAFT"\} \/>/.test(B2.mocks), 'chips');
  // ADMIN-UX-12 (owner design #148): Patterns and the pattern page have NO counter boxes (removed); Mock tests filters
  // with Published / Draft chips (pressed state + count). D-5 rule from batch 1 kept: each count uses its filter's rule.
  for (const k of ['patterns', 'sections']) assert(!/<StudioStatStrip\b/.test(code(B2[k])), `${k}: counter boxes are back`);
  assert(/aria-pressed=\{publish === c\.key\}/.test(B2.mocks) && /onClick=\{\(\) => setPublish\(c\.key\)\}/.test(B2.mocks) && /\{counts\[c\.key\]\}/.test(B2.mocks) && /\{ key: "ALL", label: "All" \}/.test(B2.mocks), 'mock tests: filtering chips with counts');
  assert(/PUBLISHED: scoped\.filter\(\(t\) => t\.isPublished\)\.length/.test(B2.mocks) && /if \(publish === "PUBLISHED" && !t\.isPublished\) return false;/.test(B2.mocks), 'mock tests: count = filter');
  assert(/DRAFT: scoped\.filter\(\(t\) => !t\.isPublished\)\.length/.test(B2.mocks) && /if \(publish === "DRAFT" && t\.isPublished\) return false;/.test(B2.mocks), 'mock tests: draft count = filter');
  // the pattern page's Ready / Short uses the build check's rule (PUBLISHED, never the bank) for its bar's colour
  assert(/const ready = \(s: AdminSectionItem\) => \(s\.questionsPublished \|\| 0\) >= s\.questionCount;/.test(B2.sections) && /const ok = ready\(sec\);/.test(B2.sections) && /tone=\{ok \? "ready" : "short"\}/.test(B2.sections), 'sections: readiness = the build rule');
  return 'ok';
});

test('B2-06 Bulk import: tablist / tab / tabpanel, arrow keys, underline; Test types tabs are nav tabs', () => {
  // ADMIN-UX-5: Schedules' two in-page tabs are gone — Cycles is an Exams tab, Daily program a Test programs nav tab
  // ADMIN-UX-16 (D6): the item is "Test types" (was "Test programs"); its first tab is still the Daily program
  assert(/label: "Test types", href: "\/admin\/mock-tests\/programs"[\s\S]{0,200}tabs: \[\{ label: "Daily program", href: "\/admin\/mock-tests\/programs"/.test(read('lib/admin/nav.ts')), 'nav: Test types › Daily program');
  for (const [k, prefix, n] of [['bulk', 'bi', 3]]) {
    const src = B2[k];
    assert(/role="tablist"/.test(src) && /role="tab"/.test(src) && /aria-selected=\{activeTab === key\}/.test(src) && /tabIndex=\{activeTab === key \? 0 : -1\}/.test(src), `${k}: tab roles`);
    assert(/e\.key !== "ArrowRight" && e\.key !== "ArrowLeft"/.test(src), `${k}: arrow keys`);
    assert((src.match(new RegExp(`role="tabpanel" id="${prefix}-panel-`, 'g')) || []).length === n, `${k}: ${n} tab panels`);
    assert(/border-b-2/.test(src) && !/activeTab === "(prompt|images|csv|daily_mocks|exam_cycles)"\s*\?\s*"bg-primary-700/.test(src), `${k}: underline, no solid-blue tab`);
  }
  return 'ok';
});

test('B2-07 R12: the overview question count is null on a failed read ("–"); failed toggles are shown', () => {
  const svc = read('services/admin.service.ts');
  assert(/static async getQuestionsCount\(\): Promise<number \| null> \{[\s\S]{0,260}return error \? null : \(count \?\? 0\);/.test(svc), 'getQuestionsCount: null on error');
  // ADMIN-IA-1: the overview page is retired (redirects to Mock tests); getQuestionsCount keeps its null-on-error contract
  assert(/if \(res\?\.error\) setActionFeedback\(\{ type: "error"/.test(B2.mocks), 'toggle failures are shown');
  return 'ok';
});

console.log(`\nCourage Studio phase 3 (batch 1 + 2): ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
