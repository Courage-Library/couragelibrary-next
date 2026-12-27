#!/usr/bin/env node
/**
 * ADMIN-UX-11 · Questions redesign (owner design #147; decisions D1–D6, 14 Dec 2026) — offline gate. No network, no DB.
 * Each rule runs on the real source AND on a broken copy (negative control: the rule must fire).
 *   U-01 three tabs: Bank · Add questions · Review; no Subtopics / Drafts tab, no "Start focus review", no Coverage tab;
 *        the old Factory / Focus review screens are gone
 *   U-02 no code words on the screens: CL-QUESTION-AUTHOR-v1.0, decision #35, Dry-run gates, "Commit N accepted as DRAFT"
 *        (comments may name them; the contract stays in the server-built prompt)
 *   U-03 one primary per view: Bank 1 · Type 1 · Generate 1 visible at a time · Bulk header none (BULK-IMPORTER-2: the
 *        check view's "Import N as drafts" and the done view's "Review this batch", never both) · Review footer one per
 *        stage (the stages are exclusive)
 *   U-04 reject needs a reason: the single reject (trimmed reason, disabled button, required field) and the bulk loop
 *        (D3) — the REAL rejectSequentially: empty reason refused, > 50 refused, one call at a time, every failure listed
 *   U-05 no bulk approve, nothing pre-ticked (D3): qfApproveAction called once, for one version, with the checklist the
 *        reviewer ticked (starts {} and resets on every question); no "Approve N" / "Approve all" (ADMIN-POLISH, owner #175:
 *        only the exact "Approve N you've opened"; "Tick all" = admin only, ticks only, never approves)
 *   U-06 publish (D4): "Ready to publish" chip (ADMIN-POLISH, owner #175; was "Approved — ready to publish"); qfPublishAction called once, only from the confirm dialog,
 *        only for APPROVED; approve never publishes
 *   U-07 mechanism unchanged (D1): importer / factory / subtopic actions and services byte-pinned to main c34883e3, and
 *        (BULK-IMPORTER-2, owner #4 b) handleImportToDatabase = its main body + exactly ONE line passing the confirmed
 *        subtopic (SUBTOPIC_LINE); every other function unchanged,
 *        the bulk studio's prompt, upload, validate and import functions byte-pinned to their main bodies
 *   U-08 Bank loader (D5): +1 read at most vs main (8 → 9 .from(), the subtopics list); read-only (no insert / update /
 *        delete / upsert / rpc); no correct rate, no history, no "added by" filter on the screens
 *   U-09 image limit (D2): the REAL csvRowToItem + gate1Item / gate2Item still refuse every image form a row can carry;
 *        the Bulk import text says so. A plain link in the question, an option or the explanation passes and is kept as
 *        text, and the text says that too. If either ever changes, this fails: change the text with the checks
 *   U-10 addresses: the retired ones redirect (factory, review/focus, bulk-import, drafts, import); every tab and
 *        sub-tab is a page with the staff guard; /admin/questions/subtopics stays a real page
 *   U-11 D6: Save draft, THEN the existing applySubtopicsAction; a failure says "Draft saved — subtopic not set" with
 *        a retry; Bank's bulk "Set subtopic" uses the same action (action "change", at most 500)
 *   U-12 D1 wording: "Import N as drafts" → Go to Review (BULK-IMPORTER-2: N = the rows the checks accept, the button
 *        text from lib/admin/bulk-check importLabel; "Review this batch →" goes to Review filtered to the import); no
 *        "Import to Database"; staff can prepare, only an admin imports
 *   U-13 keys A / R / J / K: never while typing, in a dialog or with a modifier
 *   U-14 the screenshot fixture (app/(questions-fixture)) exists only in fixture builds: .fixture.tsx files only, a 404
 *        unless EXAM_UX_FIXTURE=1 and never on production, no server read (no Supabase client, no service import); the
 *        two preload props default to the real paths (Review reads through qfGetFocusItemAction)
 *   U-15 plain row errors: the REAL plainMessage turns the importer's and the checks' texts into plain words (no field
 *        names, "QF-1", "DRAFT" or "Question Factory"); Bulk import and Generate show every message through it
 * Run: node scripts/test_admin_ux11.cjs
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
/** code without comments (the rules look at what runs, not at the notes) */
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/(^|[^:"'`])\/\/.*$/gm, '$1');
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
/** the balanced { … } body that follows `name(…)` */
function body(src, name) {
  const i = src.indexOf(name);
  if (i < 0) return null;
  const open = src.indexOf('{', src.indexOf(')', i));
  let d = 0;
  for (let k = open; k < src.length; k++) {
    if (src[k] === '{') d++;
    else if (src[k] === '}' && --d === 0) return src.slice(i, k + 1);
  }
  return null;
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
  nav: 'lib/admin/nav.ts',
  redirects: 'lib/admin/nav-redirects.ts',
  bank: 'components/admin/admin-question-manager.tsx',
  bankPage: 'app/(site)/admin/questions/page.tsx',
  type: 'components/admin/questions/type-question-form.tsx',
  generate: 'components/admin/questions/generate-questions.tsx',
  bulk: 'components/admin/admin-bulk-import-studio.tsx',
  review: 'components/admin/questions/review-queue.tsx',
  reviewPage: 'app/(site)/admin/questions/review/page.tsx',
  ui: 'components/admin/questions/question-ui.tsx',
  svc: 'services/admin.service.ts',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, v]) => [k, read(v)]));
const SCREENS = ['bank', 'bankPage', 'type', 'generate', 'bulk', 'review', 'reviewPage', 'ui'];

// ---------------------------------------------------------------------------------------------------------------- rules
function ruleTabs(nav) {
  const m = /label: "Questions", href: "\/admin\/questions"[^\n]*\n\s*tabs: \[([\s\S]*?)\n\s*\],/.exec(nav);
  assert(m, 'nav: the Questions entry with tabs');
  // RBAC-FIX R-A: tabs name a permission; "staff" = a key the Staff preset holds
  const tabs = [...code(m[1]).matchAll(/\{ label: "([^"]+)", href: "([^"]+)", permission: "([a-z_.]+)"(?:, pages: \[[^\]]*\])? \}/g)].filter((x) => STAFF_UX11.includes(x[3])).map((x) => `${x[1]}=${x[2]}`);
  assert(tabs.join(' | ') === 'Bank=/admin/questions | Add questions=/admin/questions/add | Review=/admin/questions/review', `nav tabs: ${tabs.join(' | ')}`);
  assert(!/label: "(Subtopics|Drafts|Coverage|Import questions)"/.test(code(nav)), 'nav: a removed tab or action is back');
}
/** the bulk studio's screen text: without the pinned mechanism functions and plainMessage's own source patterns */
function bulkScreen(bulk) {
  let s = bulk;
  for (const fn of Object.keys(PIN_BULK_FNS)) {
    const b = body(s, fn);
    if (b) s = s.replace(b, '');
  }
  const pm = body(s, 'export function plainMessage');
  return pm ? s.replace(pm, '') : s;
}
function ruleCodeWords(srcs) {
  const b = code(srcs.bulk);
  assert(/\{plainMessage\(log\.message\)\}/.test(b) && /\{plainMessage\(msg\.text\)\}/.test(b) && !/\{(log\.message|msg\.text)\}/.test(b), 'bulk: a log / check message shown without plainMessage');
  for (const [k, s] of Object.entries(srcs)) {
    const c = code(k === 'bulk' ? bulkScreen(s) : s);
    for (const re of [/CL-QUESTION-AUTHOR-v1\.0/, /decision #35/i, /Dry-run gates/i, /Commit \S+ accepted as DRAFT/i, /Start focus review/i, /Focus review/, /Question Factory/, />\s*Coverage\s*</]) {
      assert(!re.test(c), `${k}: "${re.source}" on the screen`);
    }
  }
}
const primaries = (s) => (code(s).replace(/^import [\s\S]*?;$/gm, '').match(/\bstudioPrimaryAction\b/g) || []).length;
function rulePrimary({ bank, type, generate, bulk, review }) {
  // Bank: the one Link "Add questions"
  // (the side panel's Edit and the edit drawer's Save are each the one primary of their own drawer)
  const views = code(bank).split('<StudioDrawer');
  assert(primaries(views[0]) === 1 && /<Link href="\/admin\/questions\/add" className=\{studioPrimaryAction\}>/.test(views[0]), `bank page: ${primaries(views[0])} primaries`);
  views.slice(1).forEach((v, i) => assert(primaries(v) <= 1, `bank drawer ${i + 1}: ${primaries(v)} primaries`));
  // Type: Save draft (Save & add another is quiet)
  assert(primaries(type) === 1, `type: ${primaries(type)} primaries`);
  // Generate: Copy prompt is primary only until a report exists; then "Save N as drafts" is
  assert(/report \? studioQuietAction : studioPrimaryAction/.test(code(generate)) && primaries(generate) === 2, `generate: ${primaries(generate)} primaries / copy not conditional`);
  // Bulk: none in the header; one per view (BULK-IMPORTER-2): the done view's "Review this batch" inside the
  // importFinished branch, the check view's "Import N as drafts" outside it — the two branches are exclusive
  const b = code(bulk);
  const header = b.slice(b.indexOf('<StudioPageHeader'), b.indexOf('/>', b.indexOf('actions={')) + 2);
  const doneAt = b.indexOf('{importFinished ? (');
  const doneView = doneAt >= 0 ? b.slice(doneAt, b.indexOf(') : !rowsShown ? (', doneAt)) : '';
  assert(!/studioPrimaryAction/.test(header) && primaries(bulk) === 2 && primaries(doneView) === 1, `bulk: ${primaries(bulk)} primaries / ${primaries(doneView)} in the done view / one in the header`);
  // Review footer: one primary per stage, and the stages are exclusive
  const r = code(review);
  const foot = r.slice(r.indexOf('footer={'), r.indexOf('      }\n    >', r.indexOf('footer={')));
  // REVIEW-STUDENT-FIXPACK F16 a (owner, 17 Dec 2026): DRAFT is split by role — an admin's primary is Approve (Send for review
  // quiet), staff's is Send for review; "isAdmin" / "!isAdmin" make the two blocks exclusive, so a stage+role has one primary
  const conds = [...foot.matchAll(/\{(\(?status === [^&]+?)&&\s*(!?isAdmin\s*&&\s*)?\(?\s*(?:<>)?[\s\S]*?(?=\{\(?status ===|$)/g)].filter((x) => /studioPrimaryAction/.test(x[0])).map((x) => [...x[1].matchAll(/status === "([A-Z_]+)"/g)].map((y) => y[1] + (x[2] ? (/!/.test(x[2]) ? ':staff' : ':admin') : '')));
  const seen = new Set();
  for (const set of conds) for (const st of set) {
    const [stage] = st.split(':');
    assert(!seen.has(st) && !seen.has(stage) && !(st === stage && [...seen].some((x) => x.startsWith(stage + ':'))), `review footer: two primaries for ${stage}`);
    seen.add(st);
  }
  assert(conds.length === 4 && (foot.match(/studioPrimaryAction/g) || []).length === 4, `review footer: ${conds.length} stage blocks with a primary`);
}
function ruleSingleReject(review) {
  const r = code(review);
  assert(/const reject = \(\) => \{\s+if \(!versionId \|\| !rejectReason\.trim\(\)\) return;/.test(r), 'reject runs without a reason');
  assert(/qfRejectAction\(id, rejectReason\.trim\(\)\)/.test(r), 'reject sends an untrimmed reason');
  assert(/<textarea id="rq-reject-reason"[^\n]*\brequired\b/.test(r) && /disabled=\{!rejectReason\.trim\(\) \|\| isPending\}/.test(r), 'reject: field not required / button not disabled');
  assert(/<textarea id="rq-bulk-reason"[^\n]*\brequired\b/.test(r) && /disabled=\{!bulkReason\.trim\(\) \|\| isBulkRunning/.test(r), 'bulk reject: field not required / button not disabled');
  assert((r.match(/qfRejectAction\(/g) || []).length === 2, 'qfRejectAction: one single call + one bulk loop call');
}
const UI_STUBS = {
  'next/navigation': { useRouter: () => ({ refresh() {} }) },
  '@/actions/question-factory.actions': {},
  '@/components/admin/studio/studio-drawer': { StudioDrawer: () => null },
  '@/components/admin/studio/studio-page': { StudioField: () => null, StudioPageHeader: () => null, StudioPanel: () => null, studioControl: '', studioPrimaryAction: '', studioQuietAction: '' },
  '@/components/ui/domain/question-renderer': { QuestionRenderer: () => null },
  '@/components/admin/questions/question-ui': { ORIGIN_LABEL: {}, STAGE_LABEL: {}, SquareTag: () => null, chipClass: () => '', stageTone: () => 'muted' },
};
async function ruleBulkLoop(reviewSrc) {
  const { rejectSequentially, BULK_REJECT_MAX } = loader(UI_STUBS, { [F.review]: reviewSrc })(F.review);
  assert(BULK_REJECT_MAX === 50, `max ${BULK_REJECT_MAX}`);
  let inFlight = 0;
  let maxInFlight = 0;
  const calls = [];
  const fake = async (id, notes) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    calls.push([id, notes]);
    await new Promise((r) => setTimeout(r, 2));
    inFlight--;
    if (id === 'bad') return { success: false, message: 'Only questions in review can be rejected.' };
    if (id === 'boom') throw new Error('network');
    return { success: true };
  };
  let refused = false;
  try {
    await rejectSequentially(['a'], '   ', fake);
  } catch {
    refused = true;
  }
  assert(refused && calls.length === 0, 'an empty reason was not refused');
  refused = false;
  try {
    await rejectSequentially(Array.from({ length: 51 }, (_, i) => `x${i}`), 'dup', fake);
  } catch {
    refused = true;
  }
  assert(refused && calls.length === 0, '51 questions were not refused');
  const out = await rejectSequentially(['a', 'bad', 'b', 'boom', 'c'], '  Duplicate of an existing question  ', fake);
  assert(maxInFlight === 1, `${maxInFlight} rejects at once (must be sequential)`);
  assert(calls.length === 5 && calls.every(([, n]) => n === 'Duplicate of an existing question'), 'every item gets the one trimmed reason');
  assert(out.rejected.join() === 'a,b,c' && out.failed.map((f) => f.id).join() === 'bad,boom' && out.failed.every((f) => f.message), `failures not listed: ${JSON.stringify(out)}`);
}
// REVIEW-STUDENT-FIXPACK F16 (owner, 17 Dec 2026): the one approve call now carries how it was approved ("button" sends the
// list as ticked; an ADMIN's key A ticks all six on screen first and records "key_A"); "Approve all seen" is admin-only and
// approves only what this admin opened in this visit, server-side — those rules are REVIEW-STUDENT-FIXPACK R-05 / R-06
function ruleNoBulkApprove(review) {
  const full = code(review);
  const keyA = body(full, 'const confirmAllAndApprove = () =>');
  assert(keyA && /!isAdmin/.test(keyA) && /setChecklist\(confirmed\)/.test(keyA) && /"key_A"/.test(keyA), 'key A: not admin-only / the six not ticked on screen');
  // ADMIN-POLISH (owner #175, 27 Dec 2026): "Tick all" — admin only, it ticks the six on screen and never approves; the
  // Approve-seen action's label is now exactly "Approve N you've opened" (the same server rule); any other "Approve {n}" fails
  const tick = body(full, 'const tickAll = () =>');
  assert(tick && /^const tickAll = \(\) => \{\s+if \(!isAdmin \|\| !item \|\| !approvable\) return;\s+setChecklist\(/.test(tick), 'Tick all: not admin-only / not only ticking');
  assert(!/sendApproval|qfApproveAction|approve\(|confirmAllAndApprove|onDecided|run\(|publish/i.test(tick.replace(/!approvable/g, '')), 'Tick all approves');
  assert((full.match(/onClick=\{tickAll\}/g) || []).length === 1 && /\{isAdmin && \(\s+<button type="button" onClick=\{tickAll\}/.test(full), 'the Tick all control is shown to staff');
  const r = full.replace(keyA, '').replace(tick, '').replace(/Approve \{openedCount\} you&apos;ve opened/g, '');
  assert((r.match(/qfApproveAction\(/g) || []).length === 1 && /run\(id, \(\) => qfApproveAction\(id, ticked, undefined, via\)/.test(r) && /sendApproval\(versionId, ticked, "button"\)/.test(r), 'qfApproveAction: not exactly one single call with the ticked list');
  assert(/const ticked = Object\.fromEntries\(QF_REVIEW_CHECKLIST_ITEMS\.map\(\(i\) => \[i\.id, checklist\[i\.id\] === true\]\)\)/.test(r), 'the checklist sent is not the one ticked by hand');
  assert(/useState<Partial<QuestionReviewChecklist>>\(\{\}\)/.test(r) && /setChecklist\(\{\}\);/.test(r), 'the checklist does not start empty / reset per question');
  assert(!/ALL_CHECKED|\[i\.id, true\]|checked=\{true\}|defaultChecked/.test(r), 'a pre-ticked checklist');
  assert(/const approvable = status === "IN_REVIEW" \|\| \(isAdmin && status === "DRAFT"\);/.test(r) && /const canApprove = !!item && approvable && allTicked && blocking\.length === 0 && !isPending;/.test(r), 'approve not gated on the checklist and the blocking checks');
  assert(!/Approve (all|\{|\d)|Approve selected|approveSelected|bulkApprove/i.test(r), 'a bulk approve');
}
function rulePublish(review) {
  const r = code(review);
  assert(/label: "Ready to publish"/.test(r), 'no "Ready to publish" chip'); // ADMIN-POLISH (owner #175, 27 Dec 2026): renamed from "Approved — ready to publish"
  assert((r.match(/qfPublishAction\(/g) || []).length === 1 && /if \(!versionId \|\| status !== "APPROVED"\) return;/.test(r), 'publish: not one call / not only for APPROVED');
  assert((r.match(/\bpublish\(\);/g) || []).length === 1 && /setDialog\(null\);\s+publish\(\);/.test(r), 'publish runs outside its confirm dialog');
  const approve = body(r, 'const approve = () =>');
  assert(approve && !/publish/i.test(approve), 'approve publishes');
}
const STAFF_UX11 = require('./lib/rbac-access-fixture.cjs').readPresets(ROOT).presets.staff.permissions; // RBAC-FIX R-A
const PIN_FILES = {
  // IMPORTER-POLISH-A (owner, 2026-12-16): re-pinned — validation + importer (paged duplicate lookups, the same exam's other
  // topics) and listReviewQueue's batch filter; what they accept and refuse is checked by scripts/test_importer_polish_a.cjs
  // BULK-IMPORT-IMAGES (owner, 2026-12-16): re-pinned — actions.ts (questionFormToItem) and the four question-factory services
  // below carry the image fields; what they accept and refuse is checked by scripts/test_bulk_import_images.cjs
  // CF-IMAGES-HEALTH Part 1 (owner, 2026-12-15): re-pinned — only uploadBulkImportImageAction + its two imports changed;
  // the rest of actions.ts and the import mechanism are byte-pinned to main a34109f8 by CF-IMAGES-HEALTH U-14
  // QUESTION-EDIT-FIX (owner, 2026-12-16): re-pinned — only updateQuestionHierarchyAction changed (a form naming another exam is refused)
  // IMPORTER-POLISH-B (owner, 2026-12-17): re-pinned — past-paper date and shift, optional CSV columns, AI mark, time-sensitive; gate: test_importer_polish_b.cjs
  // IMPORTER-FIXPACK (owner, 2026-12-17): re-pinned — exam by name or slug (F3/F17), the duplicate rule of migration 175 (options +
  // right answer), the raw CSV row text for "incomplete row" (F8); gate: test_importer_fixpack.cjs + db/test-importer-fixpack-local.cjs
  // RBAC-FIX R-A (owner GO 20 Dec 2026): re-pinned (guard names its permission) — actions.ts, question-factory.actions.ts,
  // admin-question-factory.service.ts (+ its internal admin/staff label now from can("questions.bulk_publish")),
  // bulk-importer.ts and the two subtopics files changed ONLY in their guard lines; keys vs baseline: test_rbac_ra.cjs
  // RBAC-RB (owner 20 Dec 2026): re-pinned — only the three cycle guards changed (mocks.edit → exams.edit, the Cycles page key)
  // MOCK-RULES 2a (owner go 27 Dec 2026): re-pinned — only createMockTestAction's new-template insert names the kind (...MOCK_KIND_FIELDS("SERIES"), migration 193 makes mock_kind NOT NULL) + its import; gate: test_mock_rules_2a.cjs K-03
  'app/(site)/admin/actions.ts': '6f32aa37e2205ded',
  // REVIEW-STUDENT-FIXPACK (owner, 2026-12-17): re-pinned — qfApproveAction carries "via", qfGetFocusItemAction the review
  // session, + the two admin-only fast-review actions; gate: test_review_student_fixpack.cjs (R-04…R-08)
  // PASSAGE-GROUPS P1 (owner OK needed, 26 Dec 2026; migration 190): re-pinned — the 7 guarded set actions (question-factory.actions.ts),
  // the passage columns + whole-set import (csv importer, factory importer), the passage in the duplicate check + the set limits
  // (validation), the set Review drawer methods (admin service: listReviewQueue marks set members); one question's paths
  // are unchanged — gate: scripts/test_passage_groups_p1.cjs (PG-01…PG-09) + db/test-passage-groups-local.cjs
  'actions/question-factory.actions.ts': '40410f9af484c6f3', // RBAC-FIX R-A: re-pinned (guard names its permission); PASSAGE-GROUPS P1
  'services/question-factory/question-csv-importer.service.ts': '3c4498053dd3b4bd', // PASSAGE-GROUPS P1
  'services/question-factory/question-validation.service.ts': '4fd1366ab6809a71', // PASSAGE-GROUPS P1; IMPORTER-PASSAGE-COPY (PROPOSED, owner OK by name): option equality = trim + spaces + case only
  // QUESTION-EDIT-FIX (owner, 2026-12-16): re-pinned — only the edit / revision functions changed (stored exam, kept authoring
  // data; gate: test_question_edit_fix.cjs); import, review and publish are as on main 44ec9a37
  // REVIEW-STUDENT-FIXPACK (owner, 2026-12-17): re-pinned — only the review / publish part (plain messages, admin direct
  // approve, Approve all seen, bulk publish, viewed marks, F28 LANGUAGE subject); the import part is as on main bae51cb4
  'services/question-factory/admin-question-factory.service.ts': '5c4da8f0d7c942ea', // RBAC-FIX R-A: re-pinned (guard names its permission); PASSAGE-GROUPS P1
  'services/question-factory/question-factory-importer.service.ts': 'b18dcbd4bae4af53', // PASSAGE-GROUPS P1
  'services/question-factory/question-prompt-builder.service.ts': '248587bff05da43f',
  'lib/admin/bulk-importer.ts': 'ceafcbf4c6ebc1a5', // MOCK-RULES 2a: re-pinned (the new full-length template names its kind, ...MOCK_KIND_FIELDS("SERIES"), + its import); RBAC-FIX R-A: re-pinned (guard names its permission)
  'lib/admin/csv-parser.ts': '9fc864739c59b8a2',
  'app/(site)/admin/questions/subtopics/actions.ts': 'c8b7db7fecc2accf', // RBAC-FIX R-A: re-pinned (guard names its permission)
  'app/(site)/admin/questions/subtopics/page.tsx': '36d935cb035802a6', // RBAC-FIX R-A: re-pinned (guard names its permission)
};
const PIN_BULK_FNS = {
  'function handleGeneratePrompt': '9d1a69b6b050efcc',
  'function handleCopyPrompt': 'cedb24604fd8d628',
  'async function handleFilesUpload': 'fe4fca9a79be25b0', // CF-IMAGES-HEALTH: browser shrink + server message, no folder; fixture-injectable action
  'function handleValidateCsv': 'c34e847a68eebd48',
  'async function handleImportToDatabase': '20df203f2fc7dc00',
};
/** BULK-IMPORTER-2 (owner #4 b): the ONE line added to handleImportToDatabase — the confirmed subtopic, nothing else */
const SUBTOPIC_LINE = '\n        ...(r.confirmed_subtopic_id ? { subtopic: r.confirmed_subtopic_id } : {}),';
function ruleMechanism(files, bulk) {
  for (const [f, want] of Object.entries(PIN_FILES)) assert(sha(files[f]) === want, `${f} changed (${sha(files[f])} ≠ main ${want})`);
  for (const [fn, want] of Object.entries(PIN_BULK_FNS)) {
    let b = body(bulk, fn);
    if (b && fn === 'async function handleImportToDatabase') {
      // IMPORTER-POLISH-B (owner, 2026-12-17): the two approved lines (optional columns, AI mark) are taken out before the hash
      b = require('./image-slots-prompt.cjs').importBefore(b);
      assert(b.split(SUBTOPIC_LINE).length === 2 && b.indexOf(SUBTOPIC_LINE) === b.indexOf('        language: r.language,') + '        language: r.language,'.length, 'bulk studio: the subtopic line is missing or not right after language');
      b = b.replace(SUBTOPIC_LINE, '');
    }
    // IMAGE-SLOTS (owner, 16 Dec 2026): the 13 approved prompt pieces are put back before the hash (scripts/image-slots-prompt.cjs); the pin is the old one
    if (b && fn === 'function handleGeneratePrompt') b = require('./image-slots-prompt.cjs').promptBefore(b);
    if (b && fn === 'function handleValidateCsv') b = require('./image-slots-prompt.cjs').validateBefore(b); // IMPORTER-POLISH-B
    assert(b && sha(b) === want, `bulk studio: ${fn} changed`);
  }
}
function ruleLoader(svc, screens) {
  const m = body(svc, 'static async getAdminQuestionsWithHierarchy');
  assert(m, 'getAdminQuestionsWithHierarchy');
  const reads = (m.match(/\.from\(/g) || []).length;
  assert(reads <= 9, `Bank loader: ${reads} .from( reads (main 8; at most +1)`);
  assert(!/\.(insert|update|delete|upsert|rpc)\(/.test(m), 'Bank loader writes');
  for (const k of ['bank', 'review']) assert(!/correct rate|Correct %|History|added by/i.test(code(screens[k])), `${k}: correct rate / history / "added by" on the screen`);
}
const IMG = 'https://example.org/storage/v1/object/public/question-images/questions/1734_ab12cd.png';
async function ruleImageLimit(bulk) {
  const load = loader({ 'server-only': {} });
  const { csvRowToItem } = load('services/question-factory/question-csv-importer.service.ts');
  const { QuestionValidationService } = load('services/question-factory/question-validation.service.ts');
  const base = {
    question_text: 'Find the missing number in the figure.', options: JSON.stringify({ A: '12', B: '14', C: '16', D: '18' }), options_type: 'text',
    correct_answer: 'B', difficulty: 'easy', topic: 'number-series', explanation: 'Each term adds 2 to the one before it, so the missing number is 14.',
    category_id: '', pattern_section_id: '', section_name: 'Reasoning', question_image: '', pyq_year: '', pyq_source: '', is_active: 'true', language: 'english',
  };
  const run = (patch) => {
    const item = csvRowToItem({ ...base, ...patch }, 1);
    const g1 = { gate: 'G1', passed: true, errors: [], warnings: [] };
    const g2 = { gate: 'G2', passed: true, errors: [], warnings: [] };
    QuestionValidationService.gate1Item(item, g1, {});
    try {
      QuestionValidationService.gate2Item(item, g2);
    } catch (e) {
      g2.errors.push(String(e && e.message));
    }
    return [...g1.errors, ...g2.errors];
  };
  assert(run({}).length === 0, `control row refused: ${run({}).join('; ')}`);
  const forms = {
    'question_image column': { question_image: IMG },
    'image options': { options_type: 'image', options: JSON.stringify({ A: IMG, B: IMG, C: IMG, D: IMG }) },
    'an option image key': { options: JSON.stringify({ A: { text: '12', image: IMG }, B: '14', C: '16', D: '18' }) },
    'a markdown image in the question': { question_text: `Find the missing number. ![fig](${IMG})` },
    'a markdown image in the explanation': { explanation: `Each term adds 2 to the one before it, see ![fig](${IMG}) for the full series.` },
    'a markdown image in an option': { options: JSON.stringify({ A: `![12](${IMG})`, B: '14', C: '16', D: '18' }) },
  };
  for (const [k, patch] of Object.entries(forms)) {
    const errs = run(patch);
    assert(errs.some((e) => /image/i.test(e)), `the checks now accept ${k}: change the Bulk import image text with them`);
  }
  // a plain link typed into the text passes and is kept verbatim (students see the address as text, not a picture)
  const bare = {
    question: [{ question_text: `Find the missing number. ${IMG}` }, (it) => it.stem],
    option: [{ options: JSON.stringify({ A: `12 ${IMG}`, B: '14', C: '16', D: '18' }) }, (it) => it.options[0].text],
    explanation: [{ explanation: `Each term adds 2 to the one before it, so it is 14. See ${IMG}` }, (it) => it.explanationMd],
  };
  for (const [k, [patch, pick]] of Object.entries(bare)) {
    assert(run(patch).length === 0, `a plain link in the ${k} is now refused: change the Bulk import image text with it`);
    const cleaned = QuestionValidationService.gate2Item(csvRowToItem({ ...base, ...patch }, 1), { gate: 'G2', passed: true, errors: [], warnings: [] });
    assert(String(pick(cleaned)).includes(IMG), `a plain link in the ${k} is no longer kept as text: change the Bulk import image text with it`);
  }
  const b = code(bulk);
  assert(/data-bulk-image-limit/.test(b) && /Only images uploaded here are accepted\./.test(b), 'the Bulk import image text is missing');
  assert(/A plain link typed into the text is imported, but as text: students see the link, not the picture\./.test(b), 'the Bulk import text does not say what happens to a plain link');
  return Object.keys(forms).length;
}
function ruleAddresses(redirects, has) {
  const r = code(redirects);
  for (const [from, to] of [
    ['/admin/questions/factory', '/admin/questions/review'],
    ['/admin/review/focus', '/admin/questions/review'],
    ['/admin/bulk-import', '/admin/questions/add/bulk'],
    ['/admin/questions/drafts', '/admin/questions/review'],
    ['/admin/questions/import', '/admin/questions/add/bulk'],
  ]) assert(r.includes(`{ from: "${from}", to: "${to}" }`), `redirect ${from} → ${to}`);
  for (const gone of ['drafts', 'import', 'factory']) assert(!has(`app/(site)/admin/questions/${gone}/page.tsx`), `a retired page remains: ${gone}`);
  for (const [p, guard] of [
    ['app/(site)/admin/questions/page.tsx', null],
    ['app/(site)/admin/questions/add/page.tsx', '/admin/questions/add'],
    ['app/(site)/admin/questions/add/generate/page.tsx', '/admin/questions/add/generate'],
    ['app/(site)/admin/questions/add/bulk/page.tsx', '/admin/questions/add/bulk'],
    ['app/(site)/admin/questions/review/page.tsx', '/admin/questions/review'],
    ['app/(site)/admin/questions/subtopics/page.tsx', null],
  ]) {
    assert(has(p), `${p} missing`);
    // RBAC-FIX R-A: the page names a key the Staff preset holds (was allowStaff: true)
    if (guard) {
      const key = (read(p).match(new RegExp(`requireAdminPage\\(\\{ permission: "([a-z_.]+)", path: "${guard.replace(/\//g, '\\/')}" \\}\\)`)) || [])[1];
      assert(key && STAFF_UX11.includes(key), `${p}: staff guard`);
    }
  }
  for (const gone of ['components/admin/studio/focus-review.tsx', 'components/admin/question-factory/question-factory-studio.tsx', 'components/admin/question-factory/coverage-tab.tsx']) assert(!has(gone), `${gone} remains`);
}
function ruleSubtopic({ type, bank }) {
  const t = code(type);
  assert(/const res = await createQuestionHierarchyAction\(null, formData\);\s+if \(res\.error \|\| !res\.success\) \{[\s\S]{0,160}?return;\s+\}[\s\S]{0,80}?if \(step2 && !\(await setSubtopicOfNewDraft\(step2\)\)\) setSubtopicPending\(step2\);/.test(t), 'Type: the subtopic is not set after the draft is saved');
  const step = body(t, 'const setSubtopicOfNewDraft = async');
  assert(step && /applySubtopicsAction\(/.test(step) && (t.match(/applySubtopicsAction\(/g) || []).length === 1, 'Type: applySubtopicsAction outside the second step');
  assert(/Draft saved — subtopic not set/.test(t) && /data-subtopic-not-set/.test(t), 'Type: no "Draft saved — subtopic not set" with a retry');
  assert(/action: "change"/.test(t), 'Type: applySubtopicsAction without action "change"');
  const b = code(bank);
  assert(/applySubtopicsAction\(/.test(b) && /action: "change"/.test(b) && /500/.test(b), 'Bank: bulk Set subtopic is not the existing action (change, ≤ 500)');
  assert(/\/admin\/questions\/subtopics/.test(b), 'Bank: the No subtopic view does not open the subtopic suggestions page');
}
function ruleWording(bulk) {
  const b = code(bulk);
  const lib = code(read('lib/admin/bulk-check.ts'));
  assert(/\{isImporting \? "Importing…" : importText\.button\}/.test(b) && /const importText = importLabel\(counts\);/.test(b) && /button: `Import \$\{c\.ready\} as drafts`/.test(lib), 'Bulk: no "Import N as drafts"');
  assert(/Review this batch →/.test(b) && /reviewBatchHref\(batchIds\)/.test(b) && /return `\/admin\/questions\/review\?batch=/.test(lib), 'Bulk: no "Review this batch" → Review');
  assert(!/Import to Database|relational|Ready to Import!/i.test(b), 'Bulk: old wording');
  assert(/Only an admin can import; staff can prepare and check\./.test(b), 'Bulk: the admin-only import is not stated');
}
const FIX_DIR = 'app/(questions-fixture)';
function ruleFixture(files, review, generate) {
  assert(files.length >= 3 && files.every((f) => /\.fixture\.tsx$/.test(f)), `fixture files: ${files.join(', ')}`);
  const page = files.find((f) => /\/page\.fixture\.tsx$/.test(f));
  const src = (f) => (f === page && files.srcPage !== undefined ? files.srcPage : read(f));
  assert(page && /if \(process\.env\.APP_ENV === "production" \|\| process\.env\.EXAM_UX_FIXTURE !== "1"\) notFound\(\);/.test(src(page)), 'fixture page: not a 404 outside fixture builds / on production');
  for (const f of files) assert(!/supabase|@\/services\/(?!admin\.service")|Service\.|createAdminServerSupabaseClient|from\("@\/lib\/supabase/.test(code(src(f)).replace(/import type [^;]+;/g, '')), `${f}: a server read`);
  assert(/getItem = readItem,/.test(review) && /const readItem: GetItem = \(versionId, reviewSessionId\) => qfGetFocusItemAction\(versionId, reviewSessionId\)/.test(review), 'Review: the default read is not the guarded action');
  assert(/useState<string \| null>\(initial\?\.prompt \?\? null\)/.test(generate) && /useState<QuestionImportResult \| null>\(initial\?\.result \?\? null\)/.test(generate), 'Generate: the preload does not default to empty');
  assert(!/initial=|getItem=|initialOpenId=/.test(read('app/(site)/admin/questions/add/generate/page.tsx') + read(F.reviewPage)), 'a real page passes a fixture preload');
}
function ruleKeys(review) {
  const r = code(review);
  const keys = body(r, 'const onKey = (e: KeyboardEvent) =>');
  assert(keys, 'no key handler');
  assert(/if \(e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey\) return;/.test(keys) && /if \(typing \|\| dialog\) return;/.test(keys), 'keys fire with a modifier / while typing / in a dialog');
  for (const k of ['a', 'r', 'j', 'k']) assert(new RegExp(`k === "${k}"`).test(keys), `key ${k.toUpperCase()}`);
}

// ---------------------------------------------------------------------------------------------------------------- tests
(async () => {
  console.log('ADMIN-UX-11 · Questions redesign — offline gate');
  const screens = Object.fromEntries(SCREENS.map((k) => [k, SRC[k]]));

  await test('U-01 three tabs; no Subtopics / Drafts / Coverage tab; old screens gone', async () => {
    ruleTabs(SRC.nav);
    await fires(() => ruleTabs(swap(SRC.nav, '{ label: "Review", href: "/admin/questions/review", permission: "questions.review" },', '{ label: "Review", href: "/admin/questions/review", permission: "questions.review" },\n          { label: "Subtopics", href: "/admin/questions/subtopics", permission: "questions.edit" },')), 'Subtopics tab back');
    // RBAC-FIX R-A: a tab closed to staff (a key outside the Staff preset) is no longer one of the three staff tabs
    await fires(() => ruleTabs(swap(SRC.nav, '{ label: "Review", href: "/admin/questions/review", permission: "questions.review" },', '{ label: "Review", href: "/admin/questions/review", permission: "questions.bulk_publish" },')), 'Review closed to staff');
    return 'Bank · Add questions · Review';
  });
  await test('U-02 no code words on the screens', async () => {
    ruleCodeWords(screens);
    await fires(() => ruleCodeWords({ ...screens, generate: swap(SRC.generate, '"use client";', '"use client";\nconst x = <p>CL-QUESTION-AUTHOR-v1.0</p>;') }), 'contract on screen');
    await fires(() => ruleCodeWords({ ...screens, bulk: swap(SRC.bulk, 'Only an admin can import; staff can prepare and check.', 'Commit 12 accepted as DRAFT.') }), 'commit wording');
    return `${SCREENS.length} files`;
  });
  await test('U-03 one primary per view', async () => {
    rulePrimary(SRC);
    await fires(() => rulePrimary({ ...SRC, bank: swap(SRC.bank, 'aria-label="Previous page"', 'aria-label="Previous page" className={studioPrimaryAction}') }), 'second primary on the Bank page');
    await fires(() => rulePrimary({ ...SRC, type: SRC.type.replace(/className=\{studioQuietAction\}/, 'className={studioPrimaryAction}') }), 'second primary in Type');
    await fires(() => rulePrimary({ ...SRC, bulk: swap(SRC.bulk, 'className={studioQuietAction} data-bulk-change=""', 'className={studioPrimaryAction} data-bulk-change=""') }), 'primary in the Bulk header');
    await fires(() => rulePrimary({ ...SRC, bulk: swap(SRC.bulk, '<button type="button" onClick={startOver} className={studioQuietAction}>\n                  Import more', '<button type="button" onClick={startOver} className={studioPrimaryAction}>\n                  Import more') }), 'second primary in the Bulk done view');
  });
  await test('U-04 reject needs a reason (single + bulk ≤ 50, sequential, failures listed)', async () => {
    ruleSingleReject(SRC.review);
    await fires(() => ruleSingleReject(swap(SRC.review, 'if (!versionId || !rejectReason.trim()) return;', 'if (!versionId) return;')), 'reject without reason');
    await ruleBulkLoop(SRC.review);
    await fires(() => ruleBulkLoop(swap(SRC.review, 'if (!why) throw new Error("A reason is required.");', '')), 'bulk without reason');
    await fires(() => ruleBulkLoop(swap(SRC.review, 'export const BULK_REJECT_MAX = 50;', 'export const BULK_REJECT_MAX = 500;')), 'bulk max 500');
    await fires(() => ruleBulkLoop(swap(SRC.review, '    const res = await reject(ids[i], why)', '    const res = await Promise.resolve(reject(ids[i], why)); await Promise.all(ids.slice(i + 1).map((x) => reject(x, why)));\n    if (false) await reject(ids[i], why)')), 'parallel rejects');
    await fires(() => ruleBulkLoop(swap(SRC.review, 'if (err) failed.push({ id: ids[i], message: err });', 'if (err) void 0;')), 'failures dropped');
    return 'real rejectSequentially: empty, 51, concurrency 1, 2 failures listed';
  });
  await test('U-05 no bulk approve; nothing pre-ticked; approve gated', async () => {
    ruleNoBulkApprove(SRC.review);
    await fires(() => ruleNoBulkApprove(swap(SRC.review, 'useState<Partial<QuestionReviewChecklist>>({})', 'useState<Partial<QuestionReviewChecklist>>(Object.fromEntries(QF_REVIEW_CHECKLIST_ITEMS.map((i) => [i.id, true])))')), 'pre-ticked');
    await fires(() => ruleNoBulkApprove(swap(SRC.review, 'Reject {Math.min(selectedIds.length, BULK_REJECT_MAX)} in review…', 'Approve {selectedIds.length}')), 'Approve N');
    await fires(() => ruleNoBulkApprove(swap(SRC.review, 'allTicked && blocking.length === 0 && !isPending;', 'allTicked && !isPending;')), 'blocking checks ignored');
    // ADMIN-POLISH: Tick all stays admin-only and never approves; only the exact "Approve N you've opened" label is allowed
    await fires(() => ruleNoBulkApprove(swap(SRC.review, 'if (!isAdmin || !item || !approvable) return;', 'if (!item || !approvable) return;')), 'Tick all for staff');
    await fires(() => ruleNoBulkApprove(swap(SRC.review, 'setChecklist(Object.fromEntries(QF_REVIEW_CHECKLIST_ITEMS.map((i) => [i.id, true])) as QuestionReviewChecklist);\n  };', 'setChecklist(Object.fromEntries(QF_REVIEW_CHECKLIST_ITEMS.map((i) => [i.id, true])) as QuestionReviewChecklist);\n    approve();\n  };')), 'Tick all approves');
    await fires(() => ruleNoBulkApprove(swap(SRC.review, '{isAdmin && (\n                <button type="button" onClick={tickAll}', '{(\n                <button type="button" onClick={tickAll}')), 'Tick all shown to staff');
    await fires(() => ruleNoBulkApprove(swap(SRC.review, 'Approve {openedCount} you&apos;ve opened', 'Approve {openedCount} questions')), 'another Approve N label');
  });
  await test('U-06 publish: single, confirmed, only APPROVED; approve never publishes', async () => {
    rulePublish(SRC.review);
    await fires(() => rulePublish(swap(SRC.review, '() => onDecided(id, "APPROVED", "Approved. Next question.")', '() => { onDecided(id, "APPROVED", "Approved. Next question."); publish(); }')), 'auto-publish');
    await fires(() => rulePublish(swap(SRC.review, 'if (!versionId || status !== "APPROVED") return;', 'if (!versionId) return;')), 'publish any stage');
  });
  await test('U-07 mechanism unchanged: actions / services / importer functions byte-pinned to main', async () => {
    const files = Object.fromEntries(Object.keys(PIN_FILES).map((f) => [f, read(f)]));
    ruleMechanism(files, SRC.bulk);
    await fires(() => ruleMechanism({ ...files, 'lib/admin/csv-parser.ts': files['lib/admin/csv-parser.ts'] + '\n' }, SRC.bulk), 'parser touched');
    await fires(() => ruleMechanism(files, swap(SRC.bulk, 'async function handleImportToDatabase() {', 'async function handleImportToDatabase() {\n    void 0;')), 'import fn touched');
    await fires(() => ruleMechanism(files, swap(SRC.bulk, SUBTOPIC_LINE, SUBTOPIC_LINE + '\n        subtopic_slug: r.topic,')), 'a second field added with the subtopic');
    await fires(() => ruleMechanism(files, swap(SRC.bulk, SUBTOPIC_LINE, '')), 'the subtopic line removed (the re-pin is exact)');
    return `${Object.keys(PIN_FILES).length} files + ${Object.keys(PIN_BULK_FNS).length} functions`;
  });
  await test('U-08 Bank loader: +1 read at most, read-only; no correct rate / history / added by', async () => {
    ruleLoader(SRC.svc, screens);
    await fires(() => ruleLoader(swap(SRC.svc, 'static async getAdminQuestionsWithHierarchy(): Promise<AdminQuestionsPageData> {', 'static async getAdminQuestionsWithHierarchy(): Promise<AdminQuestionsPageData> {\n    void sb.from("question_attempts");'), screens), '+2 reads');
    await fires(() => ruleLoader(SRC.svc, { ...screens, review: swap(SRC.review, '<StudioField label="How it was added"', '<StudioField label="Added by"') }), 'added by filter');
    return '9 .from( (main 8)';
  });
  await test('U-09 image limit (D2; BULK-IMPORT-IMAGES): the real checks refuse an outside image in every form; the text says so', async () => {
    const n = await ruleImageLimit(SRC.bulk);
    await fires(() => ruleImageLimit(swap(SRC.bulk, 'Only images uploaded here are accepted.', 'Images are accepted.')), 'text removed');
    await fires(() => ruleImageLimit(swap(SRC.bulk, 'students see the link, not the picture.', 'images are not supported.')), 'plain-link sentence removed');
    return `${n} image forms refused by gate 1 / gate 2; plain links in question, option, explanation kept as text`;
  });
  await test('U-10 addresses: retired ones redirect; tabs are guarded pages; subtopics stays', async () => {
    ruleAddresses(SRC.redirects, exists);
    await fires(() => ruleAddresses(swap(SRC.redirects, '{ from: "/admin/questions/drafts", to: "/admin/questions/review" }', ''), exists), 'drafts redirect gone');
    await fires(() => ruleAddresses(SRC.redirects, (p) => (p.endsWith('drafts/page.tsx') ? true : exists(p))), 'drafts page back');
  });
  await test('U-11 D6: draft first, then the existing subtopic action; failure + retry; Bank bulk Set subtopic', async () => {
    ruleSubtopic(SRC);
    await fires(() => ruleSubtopic({ ...SRC, type: SRC.type.replace(/Draft saved — subtopic not set/g, 'Saved') }), 'no failure message');
  });
  await test('U-12 D1 wording: Import N as drafts → Go to Review; admin-only import stated', async () => {
    ruleWording(SRC.bulk);
    await fires(() => ruleWording(swap(SRC.bulk, '{isImporting ? "Importing…" : importText.button}', '{isImporting ? "Importing…" : "Import to Database"}')), 'old button');
    await fires(() => ruleWording(swap(SRC.bulk, 'Review this batch →', 'Done')), 'no way to Review');
  });
  await test('U-13 keys A / R / J / K with typing, dialog and modifier guards', async () => {
    ruleKeys(SRC.review);
    await fires(() => ruleKeys(swap(SRC.review, 'if (typing || dialog) return;', '')), 'keys while typing');
  });

  await test('U-14 the screenshot fixture: fixture builds only, 404 on production, no server read; preloads default to the real paths', async () => {
    const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
    const files = walk(FIX_DIR);
    ruleFixture(files, SRC.review, SRC.generate);
    const page = files.find((f) => /\/page\.fixture\.tsx$/.test(f));
    await fires(() => ruleFixture(Object.assign([...files], { srcPage: read(page).replace('process.env.APP_ENV === "production" || ', '') }), SRC.review, SRC.generate), 'production guard removed');
    await fires(() => ruleFixture([...files, `${FIX_DIR}/dev/questions-fixture/extra.tsx`], SRC.review, SRC.generate), 'a non-fixture file');
    await fires(() => ruleFixture(files, swap(SRC.review, 'getItem = readItem,', 'getItem = async () => ({ success: true }),'), SRC.generate), 'review default not the action');
    return `${files.length} files`;
  });

  await test('U-15 plain row errors (the real plainMessage); Bulk import and Generate show messages through it', async () => {
    const PM = 'components/admin/questions/plain-message.ts';
    const rule = async (pmSrc, gen) => {
      const { plainMessage } = loader({}, { [PM]: pmSrc })(PM);
      const samples = [
        'Row 3: options is not valid JSON — check double-quote escaping',
        'Row 7: correct_answer "E" must be A, B, C, or D',
        'Missing required columns: options, explanation',
        'explanationMd must be at least 40 characters.',
        'Rows 1–20: 2 rejected — Row 4: Image fields are not accepted here: question_image_url.', // BULK-IMPORT-IMAGES: today's texts
        'Rows 21–40: 3 rejected — Row 2: stem: an image inside the text is not accepted; use the image columns.',
        'Row 2: question_image is not one of our uploaded images. Upload it in the Images step and paste the copied link.',
        'Import Finished: 18 saved as DRAFT (review & publish in Question Factory), 2 rejected.',
      ];
      for (const t of samples) {
        const out = plainMessage(t);
        assert(!/explanationMd|correct_answer|question_image|JSON|rejected/i.test(out) && !/QF-1|DRAFT|Question Factory/.test(out) && /^[A-Z]/.test(out), `not plain: "${t}" → "${out}"`);
      }
      assert(plainMessage('Something new.') === 'Something new.', 'an unknown message must be shown as it is');
      const g = code(gen);
      assert((g.match(/plainMessage\((e|w)\)/g) || []).length === 3 && !/\{(e|w)\}<\/li>/.test(g), 'Generate shows a check message without plainMessage');
    };
    await rule(read(PM), SRC.generate);
    await fires(() => rule(swap(read(PM), '"the explanation needs at least $1 characters."', '"explanationMd must be at least $1 characters."'), SRC.generate), 'a field name left');
    await fires(() => rule(read(PM), swap(SRC.generate, '{it.errors.map((e, i) => <li key={i}>{plainMessage(e)}</li>)}', '{it.errors.map((e, i) => <li key={i}>{e}</li>)}')), 'Generate raw errors');
    return '8 messages';
  });

  console.log(`\nADMIN-UX-11: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
