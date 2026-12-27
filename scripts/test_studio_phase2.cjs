#!/usr/bin/env node
/**
 * Courage Studio phase 2 (decision #84) — offline gate: Today v2 numbers, Focus review, auto checks, settings.
 * Non-writing: pure modules + static reads only (no DB, no server).
 *   SP-01 auto checks: the 6 checks, reasons, Hindi = warning unless the exam is in EXAM_REQUIRES_BILINGUAL
 *   SP-02 review stats: IST day, avg (gaps > 15 min ignored), streak, minutes left never invented, 14-day counts
 *   SP-03 settings: defaults, bounds, disabled rows ignored, source; the settings module never writes
 *   SP-04 service: approve runs the server auto checks after the checklist and BEFORE the transition RPC;
 *         Q4 second-reviewer rule before the publish RPC + QF_SELF_APPROVED_PUBLISH audit (behaviour: QF-1 Q4-1..3)
 *   SP-05 focus page: guard first (staff + admin, like Question drafts); only version ids reach the client; the client
 *         imports only the guarded QF actions; approve sends the existing 6-item checklist only after "I checked all 6"
 *         and no blocking failure; reject needs a reason; edit = request changes → edit → resubmit (existing actions)
 *   SP-06 focus a11y (static): keys A / R / E / J / K / Esc never fire while typing; native <dialog>s; live region;
 *         visible focus; ≥ 44 px targets; motion only under motion-safe; surround remembered with try/catch storage
 *   SP-07 colours: dark surround = the focus-surround token, the card white; the mission card = the concept gradient
 *         (no navy scrim), cyan glow right of the text column, white small text ≥ 4.5:1 at the worst point
 *   SP-08 settings page: admin only, read only; sidebar counts (ADMIN-UX-16: getSidebarCounts) = counts only, never break the layout
 *   SP-09 the new read action: guard first, sanitized (same pattern as every QF action)
 *   SP-10 content health: a question counts for an exam only via mapping / past-paper source / mock membership (topic
 *         overlap = a hint, never counted); rows = exams with ≥ 1 linked question (inactive = "not live"); published + in review
 * Run: node scripts/test_studio_phase2.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const { presets: PRESETS } = require(path.join(ROOT, 'scripts/lib/rbac-access-fixture.cjs')).readPresets(ROOT); // RBAC-FIX R-A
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
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
  module._compile(out.outputText, filename);
};
// studio-settings imports the server client; nothing here may reach a database
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === '@/lib/supabase/server') return { createAdminServerSupabaseClient: () => { throw new Error('no DB in this gate'); } };
  return originalLoad.call(this, request, parent, isMain);
};
const AC = require(path.join(ROOT, 'lib/question-factory/auto-checks.ts'));
const RS = require(path.join(ROOT, 'lib/admin/review-stats-core.ts'));
const SS = require(path.join(ROOT, 'lib/admin/studio-settings.ts'));
const CH = require(path.join(ROOT, 'lib/admin/content-health-core.ts'));

test('SP-01 auto checks: six checks, reasons, Hindi is a warning, blocking failures', () => {
  const good = { correctKey: 'A', optionKeys: ['A', 'B', 'C', 'D'], explanationMd: 'Because 12 × 3 = 36, only A fits.', topicId: 't', topicName: 'Arithmetic', difficulty: 'medium', language: 'en', hasOtherLanguage: false, duplicateCount: 0 };
  const c = AC.computeAutoChecks(good);
  assert(JSON.stringify(c.map((x) => x.id)) === '["answer_key","explanation","topic_mapped","hindi_linked","no_duplicate","difficulty_set"]', 'the six checks in order');
  assert(AC.blockingFailures(c).length === 0 && c.find((x) => x.id === 'hindi_linked').ok === false && c.find((x) => x.id === 'hindi_linked').blocking === false, 'English-only passes; Hindi missing = warning');
  const fail = (patch, id) => {
    const f = AC.blockingFailures(AC.computeAutoChecks({ ...good, ...patch }));
    assert(f.length === 1 && f[0].id === id && f[0].reason.length > 10, `${id}: ${JSON.stringify(f.map((x) => x.id))}`);
  };
  fail({ correctKey: null }, 'answer_key');
  fail({ correctKey: 'E' }, 'answer_key');
  fail({ explanationMd: '  short ' }, 'explanation');
  fail({ explanationMd: null }, 'explanation');
  fail({ topicId: null }, 'topic_mapped');
  fail({ duplicateCount: 2 }, 'no_duplicate');
  fail({ difficulty: 'tricky' }, 'difficulty_set');
  assert(AC.computeAutoChecks({ ...good, language: 'hi', hasOtherLanguage: true }).find((x) => x.id === 'hindi_linked').label === 'English version linked', 'a Hindi version checks for its English twin');
  // ruling 2026-10-27: an exam in EXAM_REQUIRES_BILINGUAL makes the other-language check BLOCK
  fail({ bilingualRequired: true }, 'hindi_linked');
  assert(AC.blockingFailures(AC.computeAutoChecks({ ...good, bilingualRequired: true, hasOtherLanguage: true })).length === 0, 'bilingual exam + both languages passes');
  return 'Hindi = warning; blocks for EXAM_REQUIRES_BILINGUAL exams';
});

test('SP-02 review stats from real audit times (IST)', () => {
  const now = new Date('2026-10-26T10:00:00Z'); // 15:30 IST
  const t = (iso) => new Date(iso).toISOString();
  const ev = [t('2026-10-26T09:00:00Z'), t('2026-10-26T09:01:00Z'), t('2026-10-26T09:03:00Z'), t('2026-10-26T09:40:00Z'), t('2026-10-25T05:00:00Z'), t('2026-10-24T05:00:00Z'), t('2026-10-22T05:00:00Z')];
  const s = RS.computeReviewStats(ev, 20, now);
  assert(s.doneToday === 4 && s.avgSeconds === 90 && s.streakDays === 3, JSON.stringify(s));
  assert(s.minutesLeft === Math.ceil((16 * 90) / 60), 'minutes left = remaining × avg');
  const ist = RS.computeReviewStats([t('2026-10-25T19:00:00Z')], 20, now); // 00:30 IST on the 26th
  assert(ist.doneToday === 1 && ist.avgSeconds === null && ist.minutesLeft === null, 'IST day boundary; no average → no estimate');
  const y = RS.computeReviewStats([t('2026-10-25T05:00:00Z'), t('2026-10-24T05:00:00Z')], 20, now);
  assert(y.doneToday === 0 && y.streakDays === 2, 'a streak may still end yesterday');
  assert(RS.computeReviewStats([], 20, now).streakDays === 0, 'empty');
  const d = RS.dailyCounts(ev, 14, now);
  assert(d.length === 14 && d[13] === 4 && d[12] === 1 && d.reduce((a, b) => a + b, 0) === 7, JSON.stringify(d));
  assert(RS.greeting(new Date('2026-10-26T02:00:00Z')) === 'Good morning' && RS.greeting(now) === 'Good afternoon' && RS.greeting(new Date('2026-10-26T14:00:00Z')) === 'Good evening', 'greeting by IST hour');
  // STUDIO-P2-POLISH: recent activity groups identical consecutive actions, max 5 rows, the newest time kept
  const ev2 = ['A', 'A', 'A', 'B', 'A', 'C', 'D', 'E', 'F'].map((a, i) => ({ action: a, entity: 'x', at: `2026-10-26T1${9 - Math.min(i, 9)}:00:00Z` }));
  const g = RS.groupRecent(ev2, 5);
  assert(JSON.stringify(g.map((x) => `${x.action}${x.count}`)) === '["A3","B1","A1","C1","D1"]' && g[0].at === ev2[0].at, JSON.stringify(g));
  // a group that runs to the end of a FULL page is a lower bound ("×60+"); a short page is exact
  const full = Array.from({ length: 60 }, () => ({ action: 'Q', entity: 'x', at: '2026-10-27T05:00:00Z' }));
  assert(RS.groupRecent(full, 5, 60)[0].more === true && RS.groupRecent(full.slice(0, 10), 5, 60)[0].more === false && g.every((x) => x.more === false), 'lower-bound flag');
  assert(JSON.stringify(RS.REVIEW_ACTIONS) === '["QF_TRANSITION_APPROVED","QF_TRANSITION_REJECTED","QF_TRANSITION_CHANGES_REQUESTED"]', 'review actions');
});

test('SP-03 settings: defaults, bounds, source; the module never writes', () => {
  const P = SS.parseStudioSettings;
  const d = P([]);
  assert(d.dailyReviewGoal === 20 && d.requireSecondReviewer === false && d.source.dailyReviewGoal === 'default' && d.source.requireSecondReviewer === 'default', 'defaults');
  const row = (k, v, on = true) => ({ config_key: k, config_value: { value: v }, is_enabled: on });
  assert(P([row('ADMIN_DAILY_REVIEW_GOAL', 35), row('ADMIN_REQUIRE_SECOND_REVIEWER', true)]).dailyReviewGoal === 35, 'goal from a row');
  assert(P([row('ADMIN_REQUIRE_SECOND_REVIEWER', true)]).requireSecondReviewer === true && P([row('ADMIN_REQUIRE_SECOND_REVIEWER', 'true')]).requireSecondReviewer === false, 'only a real true turns it on');
  for (const bad of [0, 201, '20', 2.5, null]) assert(P([row('ADMIN_DAILY_REVIEW_GOAL', bad)]).dailyReviewGoal === 20, `bad goal ${bad}`);
  assert(P([row('ADMIN_DAILY_REVIEW_GOAL', 50, false)]).dailyReviewGoal === 20, 'disabled row ignored');
  const E1 = '11111111-1111-4111-8111-111111111111';
  const bil = (v, on = true) => P([{ config_key: 'EXAM_REQUIRES_BILINGUAL', config_value: v, is_enabled: on }]);
  assert(d.bilingualExamIds.length === 0 && d.source.bilingualExamIds === 'default', 'bilingual default: none');
  assert(JSON.stringify(bil({ exam_ids: [E1, E1] }).bilingualExamIds) === JSON.stringify([E1]) && bil({ exam_ids: [E1] }).source.bilingualExamIds === 'setting', 'bilingual exam ids');
  for (const badIds of [{ exam_ids: ['ssc-gd'] }, { exam_ids: E1 }, { value: [E1] }]) assert(bil(badIds).bilingualExamIds.length === 0, `bad bilingual ${JSON.stringify(badIds)}`);
  assert(bil({ exam_ids: [E1] }, false).bilingualExamIds.length === 0, 'disabled bilingual row ignored');
  const src = code(read('lib/admin/studio-settings.ts'));
  assert(!/\.(insert|update|upsert|delete|rpc)\(/.test(src) && /\.in\("config_domain", \["GLOBAL", "EXAM"\]\)/.test(src), 'read only, GLOBAL + EXAM domains');
  assert(/if \(error\) return parseStudioSettings\(\[\]\);/.test(src), 'a failed read = defaults (second reviewer off = today\'s behaviour)');
  assert(!/^import "server-only"/m.test(src), 'loadable by offline gates');
});

test('SP-04 service: auto checks before the transition RPC; Q4 before the publish RPC', () => {
  const s = code(read('services/question-factory/admin-question-factory.service.ts'));
  // REVIEW-STUDENT-FIXPACK (owner, 17 Dec 2026): the approval checks moved into approvalRefusal(), which transitionIn() and the
  // admin direct approve both call BEFORE any RPC — same order, never weaker
  const ar = s.slice(s.indexOf('private static async approvalRefusal('));
  const iChecklist = ar.indexOf("fail('QF_CHECKLIST_REQUIRED'");
  const iAuto = ar.indexOf("fail('QF_AUTO_CHECK_FAILED'");
  assert(iChecklist > 0 && iAuto > iChecklist, 'checklist → auto checks');
  const tr = s.slice(s.indexOf('private static async transitionIn('));
  const iRefusal = tr.indexOf("if (to === 'APPROVED') {\n      const refused = await this.approvalRefusal(ctx, versionId, checklist);\n      if (refused) return refused;");
  const iRpc = tr.indexOf("rpc('fn_transition_question_version'");
  assert(iRefusal > 0 && iRpc > iRefusal, 'checklist → auto checks → RPC');
  const di = s.slice(s.indexOf('private static async approveIn('));
  assert(di.indexOf('await this.approvalRefusal(ctx, versionId, checklist)') > 0 && di.indexOf('await this.approvalRefusal(ctx, versionId, checklist)') < di.indexOf("this.transitionIn(ctx, 'IN_REVIEW'"), 'direct approve: the checks before the first step');
  assert(/blockingFailures\(await this\.computeChecks\(ctx, detail\)\)/.test(ar), 'server-computed checks');
  assert(/bilingualRequired: await this\.bilingualRequired\(ctx, detail\.topicId\)/.test(s) && /loadPublishedExamsForTopics\(ctx\.supabase, \[topicId\]\)/.test(s) && /if \(!map\) throw new QuestionFactoryError\('LOOKUP_FAILED'/.test(s), 'bilingual exam via the canonical syllabus read model; fails closed');
  const pub = s.slice(s.indexOf('static async publish('));
  const iQ4 = pub.indexOf("fail('QF_SECOND_REVIEWER_REQUIRED'");
  const iPub = pub.indexOf("rpc('fn_publish_question_version'");
  assert(iQ4 > 0 && iPub > iQ4 && /approver === ctx\.userId/.test(pub) && /requireSecondReviewer/.test(pub), 'Q4 refused before the RPC');
  assert(pub.indexOf("'QF_SELF_APPROVED_PUBLISH'") > iPub, 'self-approve + publish audited after the publish');
  const fi = s.slice(s.indexOf('static async getFocusItem('));
  assert(/return this\.guard\(async \(ctx\) =>/.test(fi.slice(0, 400)), 'getFocusItem inside the service guard');
});

// ADMIN-UX-11 (owner design #147, D3/D4): the full-screen focus review is retired; its rules move to Questions › Review
// (app/(site)/admin/questions/review/page.tsx + components/admin/questions/review-queue.tsx), same meaning, never weaker:
// approve sends the checklist the reviewer TICKED (six real checkboxes, nothing pre-ticked) instead of one
// "I checked all 6" confirmation that sent all six as true.
test('SP-05 review (was focus review): guard first, no answers in the list, existing guarded actions, the checklist', () => {
  const p = code(read('app/(site)/admin/questions/review/page.tsx'));
  const body = p.slice(p.indexOf('export default async function QuestionsReviewPage('));
  // RBAC-FIX R-A: staff + admin = questions.review, held by the Staff and Admin presets
  assert(PRESETS.staff.permissions.includes('questions.review') && PRESETS.admin.permissions.includes('questions.review'), 'questions.review: Staff + Admin presets');
  assert(/const viewer = await requireAdminPage\(\{ permission: "questions\.review", path: "\/admin\/questions\/review" \}\)/.test(body) && body.indexOf('await requireAdminPage') === body.indexOf('await '), 'guard first (staff + admin)');
  assert(/listReviewQueue\(\{ limit: 500 \}\)/.test(body) && /getFocusQueueCount\(\)/.test(body), 'the review list (newest 500) + the real in-review head count');
  // BULK-IMPORTER-2: + the one-import banner (a count only) when ?batch= filters the same read
  // REVIEW-STUDENT-FIXPACK: + isAdmin (shows the admin-only fast review controls; the server checks the role itself)
  // RBAC-FIX R-A: isAdmin = can("questions.bulk_publish"), a key the Staff preset lacks
  assert(!PRESETS.staff.permissions.includes('questions.bulk_publish') && PRESETS.admin.permissions.includes('questions.bulk_publish'), 'questions.bulk_publish: Admin only');
  assert(/<ReviewQueue items=\{items\} inReviewTotal=\{inReviewTotal\} loadError=\{loadError\} batch=\{batchIds\.length > 0 \? \{ count: items\.length \} : null\} isAdmin=\{viewer\.can\("questions\.bulk_publish"\)\} \/>/.test(body), 'props: list items + numbers + an error text (+ the batch count, the admin permission)');
  const types = read('types/question-factory.ts');
  const item = types.slice(types.indexOf('export interface QuestionReviewQueueItem {'), types.indexOf('}', types.indexOf('export interface QuestionReviewQueueItem {')));
  assert(item && !/correct|explanation|options|answer/i.test(item), 'a list item carries no answer key, options or explanation (those load one at a time through qfGetFocusItemAction)');
  const c = read('components/admin/questions/review-queue.tsx');
  assert(/^"use client";/.test(c), 'client component');
  // BULK-IMPORTER-2: next/link added (the banner's "Show all drafts" link); still no data module
  // BULK-IMPORT-IMAGES: + the shared question image and its pure address / alt-text rules (display only)
  // UNDERLINE-RENDER: + the shared [[u]] renderer (text nodes only, no hooks, no data)
  // IMPORTER-POLISH-B: + the time-sensitive switch (client; it calls one guarded QF action)
  // REVIEW-STUDENT-FIXPACK: + the shared modal (F15) and the pure fast-review constants (F16)
  // PASSAGE-GROUPS P1: + the pure passage-set rules (kind labels) and the set drawer (client; guarded QF actions only —
  // its own static rule is PASSAGE-GROUPS-P1 in scripts/test_passage_groups_p1.cjs)
  const imports = [...c.matchAll(/^import [\s\S]*? from "([^"]+)";$/gm)].map((m) => m[1]);
  assert(imports.length && imports.every((m) => /^(react|next\/link|next\/navigation|@\/actions\/question-factory\.actions|@\/types\/question-factory|@\/lib\/question-factory\/auto-checks|@\/components\/admin\/studio\/studio-drawer|@\/components\/admin\/studio\/studio-page|@\/components\/ui\/domain\/question-renderer|@\/components\/admin\/questions\/question-ui|@\/components\/admin\/questions\/time-sensitive-switch|@\/components\/questions\/question-image|@\/components\/questions\/underline-text|@\/lib\/images\/question-image|@\/components\/ui\/dialog|@\/lib\/question-factory\/fast-review|@\/lib\/questions\/passage-set|@\/components\/admin\/questions\/passage-set-panel|@\/components\/admin\/questions\/review-polish|@\/components\/admin\/questions\/review-filter-bar)$/.test(m)), `imports: ${imports.join(', ')}`);
  // ADMIN-POLISH (owner #175, 27 Dec 2026): + review-polish and review-filter-bar — display parts only. They import no server
  // action, no service, no Supabase / server-only module (checked here, and one level down), and the publish runner RECEIVES
  // qfBulkPublishAction from review-queue.tsx as a parameter (it never imports an action itself).
  const PARTS = ['components/admin/questions/review-polish.tsx', 'components/admin/questions/review-filter-bar.tsx'];
  const SERVERISH = /^(@\/actions\/|@\/services\/|@\/lib\/supabase|@supabase\/|server-only$|next\/headers$|next\/cache$|@\/lib\/auth\/|pg$)|supabase|service/i;
  const PART_OK = /^(react|lucide-react|@\/lib\/question-factory\/auto-checks|@\/lib\/question-factory\/fast-review|@\/components\/ui\/skeleton|@\/components\/admin\/pill-tabs|@\/components\/admin\/questions\/review-polish)$/;
  const importsOf = (src) => [...src.matchAll(/^import [\s\S]*? from "([^"]+)";$/gm)].map((m) => m[1]);
  for (const f of PARTS) {
    const src = read(f);
    const im = importsOf(src);
    assert(im.length && im.every((m) => PART_OK.test(m) && !SERVERISH.test(m)), `${f}: imports ${im.join(', ')}`);
    assert(!/["']use server["']|\bqf[A-Z]\w*Action\b|createAdminServerSupabaseClient|SERVICE_ROLE|process\.env/.test(code(src)), `${f}: a server action / server code inside a display part`);
    for (const dep of im.filter((m) => m.startsWith('@/'))) {
      const rel = dep.slice(2);
      const file = ['.ts', '.tsx'].map((x) => rel + x).find((x) => fs.existsSync(path.join(ROOT, x)));
      assert(file, `${f}: ${dep} not found`);
      assert(importsOf(read(file)).every((m) => !SERVERISH.test(m)) && !/["']use server["']/.test(read(file)), `${f}: ${dep} reaches server code`);
    }
  }
  assert(/publishOneByOne\(ids, \(one\) => qfBulkPublishAction\(one\) as Promise<Res>,/.test(code(c)) && (code(c).match(/qfBulkPublishAction\(/g) || []).length === 1, 'the publish runner does not receive the one bulk publish action from review-queue.tsx');
  assert(!/supabase|SERVICE_ROLE|services\//.test(c), 'no DB / service access from the client');
  const cc = code(c);
  // REVIEW-STUDENT-FIXPACK F16 b (owner decision): the button sends the list as ticked; an ADMIN's key A confirms all six (ticked on
  // screen, recorded in the audit row as key_A) — its own gate is REVIEW-STUDENT-FIXPACK R-05
  assert(/const ticked = Object\.fromEntries\(QF_REVIEW_CHECKLIST_ITEMS\.map\(\(i\) => \[i\.id, checklist\[i\.id\] === true\]\)\)/.test(cc) && /sendApproval\(versionId, ticked, "button"\)/.test(cc) && /qfApproveAction\(id, ticked, undefined, via\)/.test(cc), 'approve sends the existing 6-item checklist, as ticked');
  assert(/const approvable = status === "IN_REVIEW" \|\| \(isAdmin && status === "DRAFT"\);/.test(cc) && /const canApprove = !!item && approvable && allTicked && blocking\.length === 0 && !isPending;/.test(cc) && /if \(!versionId \|\| !canApprove\) return;/.test(cc) && /disabled=\{!canApprove\}/.test(cc), 'approve only after all 6 are ticked and no blocking failure');
  assert(/QF_REVIEW_CHECKLIST_ITEMS\.map\(\(c\) => \(\s*<label key=\{c\.id\}[\s\S]{0,120}<input type="checkbox" checked=\{checklist\[c\.id\] === true\}/.test(cc) && !/ALL_CHECKED|defaultChecked/.test(cc), 'the 6 items visible, each a checkbox the reviewer ticks; nothing pre-ticked');
  assert(/Approve is blocked: \{blocking\.map\(\(b\) => b\.reason\)/.test(cc), 'blocking reason shown');
  assert(/if \(!versionId \|\| !rejectReason\.trim\(\)\) return;/.test(cc) && /qfRejectAction\(id, rejectReason\.trim\(\)\)/.test(cc) && /disabled=\{!rejectReason\.trim\(\) \|\| isPending\}/.test(cc), 'reject needs a reason');
  const iRc = cc.indexOf('qfRequestChangesAction(id'), iEd = cc.indexOf('qfEditDraftAction(id', iRc), iSub = cc.indexOf('qfSubmitForReviewAction(id', iEd);
  assert(iRc > 0 && iEd > iRc && iSub > iEd && /if \(!editNotes\.trim\(\)\) \{/.test(cc), 'edit in review = request changes (note) → edit → resubmit');
  assert(/prev\.filter\(\(i\) => i\.versionId !== versionId\)/.test(cc) && /if \(to === null \|\| to === "APPROVED"\) setOpenId\(nextId\);/.test(cc), 'a decided item leaves the queue; the next one opens');
  assert(/qfGetFocusItemAction\(versionId, reviewSessionId\)/.test(cc), 'checks come from the server');
  return 'K = previous, J = next (one key per action)';
});

test('SP-06 review a11y (static): keys, typing guard, dialogs, live region, focus, targets, motion', () => {
  const c = code(read('components/admin/questions/review-queue.tsx'));
  assert(/const typing = !!t && \(t\.isContentEditable \|\| \/\^\(INPUT\|TEXTAREA\|SELECT\)\$\/\.test\(t\.tagName\)\);/.test(c) && /if \(typing \|\| dialog\) return;/.test(c), 'shortcuts never fire while typing or in a dialog');
  assert(/if \(e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey\) return;/.test(c), 'no modifier hijack');
  for (const k of ['"a"', '"r"', '"j"', '"k"']) assert(c.includes(`k === ${k}`), `key ${k}`);
  assert(/<StudioDrawer\b/.test(c), 'Esc closes the panel (the drawer is a native modal dialog)');
  // REVIEW-STUDENT-FIXPACK F15: the confirmations are the shared modal (components/ui/dialog.tsx: a native <dialog> opened with
  // showModal(), labelled by its title, centred, Esc closes) instead of bare <dialog>s that lost their centring margin
  const dlg = read('components/ui/dialog.tsx');
  assert(!/<dialog\b/.test(c) && (c.match(/<Dialog\b/g) || []).length === 4 && /title="Reject this question"/.test(c) && /title="Publish this question\?"/.test(c) && /title=\{`Reject \$\{Math\.min\(selectedIds\.length, BULK_REJECT_MAX\)\} questions`\}/.test(c) && /d\.showModal\(\)/.test(dlg) && /aria-labelledby=\{titleId\}/.test(dlg) && /variant === "modal" && "m-auto/.test(dlg), 'native modal dialogs, labelled');
  assert(/aria-live="polite"/.test(c) && /headingRef\.current\?\.focus\(\)/.test(c), 'announcements + focus moves to the new question');
  const buttons = [...c.matchAll(/<button\b(?:=>|[^>])*>/g)].map((m) => m[0]); // (an arrow function inside a tag is not its end)
  const unfocusable = buttons.filter((b) => !/focus-ring|className=\{(studioQuietAction|studioPrimaryAction|dangerAction|chipClass\()/.test(b));
  assert(buttons.length >= 8 && unfocusable.length === 0 && !/outline-none/.test(c), `visible focus on every button (${unfocusable.length} without)`);
  assert(!/min-h-(?:[0-9]|10)\b/.test(c) && /min-h-1[12]\b/.test(c) && /const dangerAction = "adm-btn-danger /.test(c), 'targets ≥ 44 px (the admin button system lifts studio actions to 48 px)');
  assert(!/\banimate-/.test(c) && !/(?<!motion-safe:)transition-/.test(c), 'motion only under motion-safe (prefers-reduced-motion respected)');
  const sc = code(read('components/admin/studio/focus-shortcut.tsx'));
  assert(/e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey/.test(sc) && /INPUT\|TEXTAREA\|SELECT/.test(sc), 'F on Today: no modifiers, never while typing');
});

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = (c) => {
  const [r, g, b] = c.map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

test('SP-07 colours: surround token kept, mission text ≥ 4.5:1 at its worst point', () => {
  const css = read('app/globals.css');
  const token = (name) => {
    let v = (css.match(new RegExp(`--color-${name}:\\s*([^;]+);`)) || [])[1];
    for (let i = 0; i < 4 && v && /^var\(/.test(v); i++) v = (css.match(new RegExp(`--color-${v.slice(12, -1)}:\\s*([^;]+);`)) || [])[1];
    return v && v.trim();
  };
  const surround = token('focus-surround');
  assert(surround && surround.toLowerCase() === '#1d2563', `focus surround ${surround} (DESIGN-V2-1 P1: primary-950 #1D2563)`);
  // ADMIN-UX-11: the dark full-screen surround went with the focus review; Review is the standard light panel
  assert(!fs.existsSync(path.join(ROOT, 'components/admin/studio/focus-review.tsx')) && !/focus-surround/.test(read('components/admin/questions/review-queue.tsx')), 'no dark surround left behind');
  // STUDIO-P2-POLISH: the concept gradient 115deg primary-700 0% → primary-500 45% → violet 100%, no navy scrim; white
  // text only in the left text column over a primary-700 tint. Worst point checked along the WHOLE gradient line.
  const blocks = [...css.matchAll(/\.mission-gradient \{[\s\S]*?\n {2,4}\}/g)].map((x) => x[0]);
  assert(blocks.length === 2, `.mission-gradient blocks ${blocks.length} (base + ≥ 640 px)`);
  for (const b of blocks) {
    assert(/linear-gradient\(115deg, var\(--color-primary-700\) 0%, var\(--color-primary-500\) 45%, var\(--color-brand-violet\) 100%\)/.test(b), 'the concept gradient');
    assert(!/focus-surround|ink-9/.test(b), 'no navy scrim');
  }
  assert(!/accent-300/.test(blocks[0]) && /radial-gradient\(circle at 100% 0%, color-mix\(in srgb, var\(--color-accent-300\)/.test(blocks[1]), 'cyan glow top-right, only ≥ 640 px');
  const tint = (b) => [...b.matchAll(/var\(--color-primary-700\) (\d+)%, transparent\) (\d+)%/g)].map((x) => ({ a: Number(x[1]) / 100, at: Number(x[2]) }));
  const wide = tint(blocks[1]);
  // ADMIN-UX-15: the mission card left the admin home (owner design #152); the .mission-gradient CSS stays in the shared
  // globals.css, so it is still checked against the text column it was approved with (sm:max-w-[70%])
  const col = 70;
  assert(col > 0 && wide.length === 2 && wide[0].at === 0 && wide[1].at >= col, `tint (${JSON.stringify(wide)}) covers the whole text column (0–${col} %)`);
  const glow = Number((blocks[1].match(/var\(--color-accent-300\) 60%, transparent\) 0, transparent (\d+)%\)/) || [])[1]);
  assert(glow > 0 && glow <= 100 - col, `the glow (radius ${glow} %) stays right of the text column`);
  const stops = [[0, hex(token('primary-700'))], [0.45, hex(token('primary-500'))], [1, hex(token('brand-violet'))]];
  const at = (t) => {
    for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) { const f = (t - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]); return stops[i - 1][1].map((v, k) => v * (1 - f) + stops[i][1][k] * f); }
    return stops[2][1];
  };
  const T = hex(token('primary-700'));
  const a = Math.min(...[...tint(blocks[0]), ...wide].map((x) => x.a));
  let worst = 99;
  for (let t = 0; t <= 1.0001; t += 0.01) worst = Math.min(worst, contrast([255, 255, 255], at(t).map((v, k) => v * (1 - a) + T[k] * a)));
  assert(worst >= 4.5, `white small text on the mission card: ${worst.toFixed(2)}`);
  return `worst ${worst.toFixed(2)}:1 (blue-700 tint ${Math.round(a * 100)}% under the text column)`;
});

test('SP-08 settings page admin-only + read-only; sidebar badge is a count that never breaks the layout', () => {
  const p = code(read('app/(site)/admin/system/page.tsx'));
  // RBAC-FIX R-A: admin only = system.view, a key the Staff preset lacks
  assert(!PRESETS.staff.permissions.includes('system.view') && PRESETS.admin.permissions.includes('system.view'), 'system.view: Admin, not Staff');
  assert(/await requireAdminPage\(\{ permission: "system\.view", path: "\/admin\/system" \}\);/.test(p) && !/allowStaff/.test(p), 'admin only');
  assert(!/"use server"|<form|action=|\.(insert|update|upsert|delete)\(/.test(p), 'read only');
  const t = code(read('lib/admin/today.ts'));
  const f = t.slice(t.indexOf('export async function getFocusQueueCount('));
  assert(/try \{[\s\S]*?\} catch \{[\s\S]*?return null;/.test(f.slice(0, 600)) && /head: true/.test(f.slice(0, 600)), 'count only (head), never throws');
  // ADMIN-UX-16 (D4): the layout's counts come from ONE cached, role-aware read — counts only (head), never throws
  const sc = code(read('lib/admin/sidebar-counts.ts'));
  const gsc = sc.slice(sc.indexOf('export async function getSidebarCounts('));
  assert(/^import "server-only";/.test(read('lib/admin/sidebar-counts.ts')) && /try \{[\s\S]*?unstable_cache\([\s\S]*?\} catch \{\s*return \{\};/.test(gsc) && (sc.match(/head: true/g) || []).length === 1 && !/select\("(?!id")/.test(sc), 'counts only (head), never throws');
  const l = code(read('app/(site)/admin/layout.tsx'));
  // RBAC-FIX R-A: the layout guard is requireTeamPage (any team member); counts by the viewer's permissions
  assert(l.indexOf('await requireTeamPage(') > 0 && l.indexOf('await requireTeamPage(') < l.indexOf('getSidebarCounts(') && /const viewer = viewerOf\(ctx\);/.test(l) && /await Promise\.all\(\[getSidebarCounts\(viewer, flags\), getAdminFirstName\(userId\), cookies\(\)\]\)/.test(l) && /<AdminSidebar nav=\{nav\} badges=\{badges\} prefs=\{prefs\} \/>/.test(l), 'badges + first name read after the guard');
  const s = read('components/admin/admin-sidebar.tsx');
  assert(/Courage Library/.test(s) && /"\/brand\/courage-library-logo-suite\/svg\/mark\.svg"/.test(s) && />Admin</.test(s) && /<span className="sr-only"> \{BADGE_TEXT\[kind\]\}<\/span>/.test(s) && /inReview: "waiting review", caDrafts: "drafts", supportWaiting: "waiting"/.test(s), 'brand (real mark), badge text for AT');
});

test('SP-10 content health: explicit links only (mapping / past-paper source / mock membership); topic overlap = hint only', () => {
  const T1 = 't1', T2 = 't2', S1 = 's1', S2 = 's2';
  const g = CH.buildContentHealth({
    questions: [
      { id: 'q1', topicId: T1, published: true, inReview: false },   // CGL mock member (explicit)
      { id: 'q2', topicId: T1, published: false, inReview: true },   // GD past paper (explicit); shares a CGL topic → hint only
      { id: 'q3', topicId: T2, published: false, inReview: false },  // a draft only, GD via mapping
      { id: 'q4', topicId: null, published: false, inReview: true }, // no topic → no cell, exam still listed
      { id: 'q5', topicId: T1, published: true, inReview: false },   // on a CGL topic, linked to NOTHING → counted nowhere
    ],
    subjectOfTopic: new Map([[T1, S1], [T2, S2]]),
    topicExams: new Map([[T1, ['cgl']]]),
    explicitExams: new Map([['q1', ['cgl']], ['q2', ['gd']], ['q3', ['gd']], ['q4', ['mts']]]),
    exams: [{ id: 'cgl', title: 'SSC CGL', isActive: true }, { id: 'gd', title: 'SSC GD Constable', isActive: false }, { id: 'mts', title: 'SSC MTS', isActive: false }, { id: 'chsl', title: 'SSC CHSL', isActive: false }],
    subjects: [{ id: S1, name: 'Quantitative Aptitude' }, { id: S2, name: 'General Awareness' }, { id: 's3', name: 'Unused' }],
  });
  assert(JSON.stringify(g.exams) === JSON.stringify([{ id: 'cgl', title: 'SSC CGL', live: true, sharedTopics: 2 }, { id: 'gd', title: 'SSC GD Constable', live: false, sharedTopics: 0 }, { id: 'mts', title: 'SSC MTS', live: false, sharedTopics: 0 }]), `rows ${JSON.stringify(g.exams)}`);
  assert(JSON.stringify(g.cells['cgl:s1']) === '{"published":1,"inReview":0}' && JSON.stringify(g.cells['gd:s1']) === '{"published":0,"inReview":1}' && JSON.stringify(g.cells['gd:s2']) === '{"published":0,"inReview":0}', `topic overlap must not count: ${JSON.stringify(g.cells)}`);
  assert(JSON.stringify(g.subjects.map((x) => x.id)) === '["s1","s2"]', 'only subjects that have linked questions');
  assert(g.lowestExamId === 'gd' || g.lowestExamId === 'mts', `lowest ${g.lowestExamId}`);
  // ADMIN-UX-15: content health left the admin home; its successor, Content readiness (lib/admin/dashboard.ts), counts a
  // question for its own exam only (fn_mock_section_counts filters q.exam_id) and reads none of the old links
  const t = code(read('lib/admin/dashboard.ts'));
  // EXAM-QUESTION-LINK-1: the ONE explicit link is the question's own exam (questions.exam_id); the old three-way link
  // (mapping / past-paper source / mock membership) is gone, and exam_question_mappings is no longer read
  assert(/rpc\("fn_mock_section_counts", \{ p_exam_id: e\.id/.test(t) && !/from\("exam_question_mappings"\)/.test(t) && !/from\("question_sources"\)/.test(t) && !/from\("mock_questions"\)/.test(t), 'dashboard readiness reads questions by their own exam only');
  const v = code(read('app/(site)/admin/_dashboard/dashboard-view.tsx'));
  assert(/r\.live \? "Live" : "Draft"/.test(v) && /No pattern yet/.test(v) && /data-readiness-q=\{q\.ready \? "ready" : "short"\}/.test(v) && /q\.ready \? "text-success-700" : "text-warning-700"/.test(v), 'live / draft label; "No pattern yet"; ready (green) / short (orange)');
});

test('SP-09 qfGetFocusItemAction: guard first, sanitized', () => {
  const a = code(read('actions/question-factory.actions.ts'));
  const fn = a.slice(a.indexOf('export async function qfGetFocusItemAction('));
  // RBAC-FIX R-A: staff + admin = questions.view, held by the Staff and Admin presets
  assert(PRESETS.staff.permissions.includes('questions.view') && PRESETS.admin.permissions.includes('questions.view'), 'questions.view: Staff + Admin presets');
  assert(/const __auth = await guardAdminAction\(\{ permission: "questions\.view" \}\);\s*if \(!__auth\.ok\) return __auth;\s*return sanitizeActionResult\("qfGetFocusItemAction"/.test(fn), 'guard first + sanitized');
});

console.log(`\nCourage Studio phase 2: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
