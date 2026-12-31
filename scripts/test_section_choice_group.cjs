#!/usr/bin/env node
/**
 * SECTION-CHOICE-GROUP (migration 161; owner Step 0 accepted 2026-12-06) — offline gate (no network, no DB).
 * "Choose one" sections in a mock (SSC GD: English OR Hindi): built at publish, chosen at every start, taken only.
 * Pure (the real modules, transpiled):
 *   P-1 planMockSections marks a group only when the plan holds >= 2 members; planTotals = normal + ONE member per
 *       group (SSC GD fixture: 80 questions / 160 marks)
 *   P-2 a plan that targets ONE member (sectional) → a normal section (no group), totals of that section
 *   P-3 short: an empty alternative is not short while another member is full; a group with no full member names every
 *       member; a short normal section is named
 *   P-4 unequalGroups: members differing in questions / marks / negative mark are reported (the builder refuses them)
 *   T-1 the take filter: takenSectionIds + filterTaken + renumberTaken keep the normal sections + the CHOSEN member,
 *       numbered 1..N; a mock without groups → null and every item unchanged (same order, same numbers)
 *   T-2 resolveChoice: none / an unavailable member / a foreign id / an unknown group → refused; one available member
 *       per group → the ids; a mock without groups → null (any pick ignored)
 *   T-3 preselectChoice: the member of the last chosen subject when available; else nothing. parseChoiceForm keeps only
 *       "choice:<key>" = uuid
 *   E-1 exam intake: patternSums (countedTotals) = 80 / 160 on the SSC GD fixture; the section label "English or Hindi";
 *       the service sums with patternSums and selects choice_group; the exam screen shows the label
 *   E-2 the public exam table: "General Knowledge, …, English or Hindi"
 * Migration 161 (static):
 *   D-1 mock_sections.choice_group with 157's CHECK; test_attempts.chosen_section_ids uuid[]
 *   D-2 the builder copies ps.choice_group only for a group the plan holds >= 2 members of
 *   D-3 MOCK_GROUP_UNEQUAL and MOCK_SHORT are raised BEFORE the first insert; inserted rows re-counted (ROW_COUNT)
 *   D-4 short is group-aware (a group is short only when NO member has enough); a short member is listed EMPTY
 *   D-5 totals: ONE member per group (v_counted)
 *   D-6 build state: normal exact + >= 1 complete member per group + no partly built member; sections carry id + group
 *   D-7 attempt triggers: BEFORE INSERT check (CHOICE_REQUIRED / CHOICE_INVALID: own mock, grouped, fully built, one
 *       per group; no groups → NULL) and BEFORE UPDATE lock (CHOICE_LOCKED); both INVOKER
 *   D-8 fn_attempt_answer_writable = the 146 rule + LEFT JOIN mock_sections + (choice_group IS NULL OR chosen);
 *       STABLE, SECURITY DEFINER, search_path ''
 *   D-9 pattern guard (CHOICE_GROUP_LOCKED on a pattern with a published mock) + the audited setter
 *       (PATTERN_SECTION_CHOICE_GROUP, service_role only); no new SECURITY DEFINER; MOCK-MEDIUM not coupled (no
 *       language filter)
 *   D-10 PINNED-GATES-1: the strings MOCK-SAFETY-LIVE's negative controls replace (MN-5 / MN-6) are in the 161 builder
 *   D-11 preflight md5 pins = the rollback's restored definitions (rebuilt here from 160 / 146 and compared byte-exactly);
 *        the rollback refuses while grouped data exists and proves the md5s
 *   D-12 the allow-list records 161 (no new SECURITY DEFINER; every max unchanged)
 * App (static):
 *   A-1 the start: checkChoice after isStartable and before the insert; the insert writes chosen_section_ids
 *   A-2 the player: sections + questions filtered to the taken ones, renumbered
 *   A-3 the scoring: sections + questions filtered BEFORE the loop (score, section results, Mistake Vault)
 *   A-4 the review: filtered; the choice read through the SESSION client
 *   A-5 the take page sends a grouped mock back to its instructions; the start action passes the choice
 *   A-6 the instructions page: one required radio group per choice group, unavailable members disabled, preselected
 *   A-7 the admin section form: the group goes through fn_pattern_section_set_choice_group only
 *   A-8 the readiness: planFor selects choice_group; short / unequal group-aware; publish maps MOCK_GROUP_UNEQUAL
 *   A-9 types/database.ts: the two columns + the setter
 *   G-1 registered in the CI offline list; SECTION-CHOICE-GROUP-LIVE in the db shard + caps + the canonical list
 * B-add-1 (delete lock, static):
 *   D-13 the pattern guard refuses DELETE of a GROUPED section of a pattern with a published mock (CHOICE_GROUP_LOCKED,
 *        RETURN OLD otherwise); the trigger fires on INSERT OR UPDATE OR DELETE; the proof checks the DELETE event; the
 *        admin delete action maps the error; SECTION-CHOICE-GROUP-LIVE holds SC-9b + NC-6 and NC-6's anchor is in 161
 * B-add-2 (live tests / adaptive fail closed):
 *   C-1 choiceGroupsUnsupported (pure): any grouped row → CHOICE_GROUP_UNSUPPORTED naming the feature; none → null
 *   C-2 refuseChoiceGroups (lib/mocks/choice-guard.ts, server-only, reads with the ADMIN client — the adaptive start runs
 *       with the student's session, which cannot read mock_tests; admin client faked here): grouped built sections / the
 *       mock's template pattern grouped / an explicit grouped pattern → refused; nothing grouped → null; a read error or
 *       a throw → refused (fail closed)
 *   C-3 every live / adaptive entry calls it BEFORE it acts: createLiveEvent (before the insert), freezeLiveInstance
 *       (before the paper read), the live runner start (before the attempt insert and the paper read), the adaptive start
 *       (config + pattern before the lock; the container mock before the attempt insert), the adaptive config save
 *       (before the payload is written); AdaptiveErrorCode has CHOICE_GROUP_UNSUPPORTED; BACKLOG records the follow-up
 * Negative controls (each must FAIL its check): N-1 planTotals summing every member → P-1; N-2 takenSectionIds ignoring
 *   the choice → T-1; N-3 patternSums summing every section → E-1; N-4 the writable clause removed → D-8; N-5 the builder
 *   counting every member → D-5; N-6 the lock trigger removed → D-7; N-7 the start without checkChoice → A-1; N-8 the
 *   scoring without the filter → A-3; N-9 a MOCK-SAFETY-LIVE anchor changed → D-10; N-10 the build state ignoring
 *   groups → D-6; N-11 the pattern guard removed → D-9; N-12 the delete branch a no-op → D-13; N-13 the trigger without
 *   DELETE → D-13; N-14 choiceGroupsUnsupported always null → C-1; N-15 refuseChoiceGroups ignoring a read error → C-2;
 *   N-16 the live runner start without the check → C-3; N-17 the adaptive container check removed → C-3
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const crypto = require('crypto');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 600)}`}`);
};
const brk = (src, from, to) => {
  if (!src.includes(from)) throw new Error(`negative control did not change the source: ${from.slice(0, 80)}`);
  return src.split(from).join(to);
};

// ---------------------------------------------------------------- TS loader (real modules; "server-only" stubbed)
const STUB = path.join(ROOT, '__server_only_stub_scg__.js');
{
  const m = new Module(STUB);
  m.loaded = true;
  m.exports = {};
  require.cache[STUB] = m;
}
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request === 'server-only') return STUB;
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
const transpile = (text, f) => ts.transpileModule(text, { fileName: f, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
require.extensions['.ts'] = (module, filename) => module._compile(transpile(fs.readFileSync(filename, 'utf8'), filename), filename);
let nLoad = 0;
const loadText = (rel, text) => {
  const f = path.join(ROOT, rel.replace(/\.ts$/, `.__scg${nLoad++}.ts`));
  const m = new Module(f, module);
  m.filename = f;
  m.paths = Module._nodeModulePaths(path.dirname(f));
  m._compile(transpile(text, f), f);
  return m.exports;
};

const F = {
  choice: 'lib/mocks/choice.ts',
  guard: 'lib/mocks/choice-guard.ts',
  plan: 'lib/mocks/mock-plan.ts',
  view: 'lib/syllabus/exam-intake-view.ts',
  examPage: 'lib/exams/exam-page.ts',
  examServer: 'lib/exams/exam-page-server.ts',
  examHome: 'app/(site)/exams/[slug]/page.tsx',
  candidate: 'services/exam-knowledge/exam-knowledge-candidate.service.ts',
  readiness: 'services/mock-readiness.service.ts',
  assessment: 'services/assessment.service.ts',
  intake: 'services/syllabus/exam-intake.service.ts',
  screen: 'components/admin/syllabus/exam-intake/exam-screen.tsx',
  actions: 'app/(site)/admin/actions.ts',
  page: 'app/(site)/mock-tests/[id]/page.tsx',
  take: 'app/(exam)/mock-tests/[id]/take/page.tsx',
  startAction: 'app/(site)/mock-tests/[id]/actions.ts',
  types: 'types/database.ts',
  mig: 'supabase/migrations/20261208000161_section_choice_group.sql',
  m192: 'supabase/migrations/20261227000192_passage_groups_p2a.sql',
  rb: 'docs/database/rollback/161_rollback.sql',
  m160: 'supabase/migrations/20261206000160_mock_safety_1.sql',
  m157: 'supabase/migrations/20261205000157_pattern_intake_p1.sql',
  m146: 'supabase/migrations/20261116000146_pay1_b2b_content_revoke.sql',
  ci: '.github/workflows/ci-gates.yml',
  caps: 'scripts/ci/live-gate-caps.json',
  ciScripts: 'scripts/ci/test_ci_scripts.cjs',
  allow: 'scripts/secdef/allowlist.json',
  mockSafetyLive: 'scripts/live/test_mock_safety_live.cjs',
  live: 'scripts/live/test_section_choice_group_live.cjs',
  liveFoundation: 'services/live-test-foundation.service.ts',
  liveRunner: 'services/live-test-runner.service.ts',
  adaptiveSession: 'services/adaptive/adaptive-session.service.ts',
  adaptiveTypes: 'services/adaptive/adaptive-types.ts',
  adminAdaptive: 'services/admin-adaptive.service.ts',
  backlog: 'docs/ops/BACKLOG.md',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));

// ---------------------------------------------------------------- fixtures
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const GD = [
  { id: 'gk', pattern_id: 'p', subject_id: 's-gk', section_name: 'General Knowledge and General Awareness', num_questions: 20, marks_per_question: 2, negative_mark: 0.5, section_order: 1 },
  { id: 'ma', pattern_id: 'p', subject_id: 's-ma', section_name: 'Elementary Mathematics', num_questions: 20, marks_per_question: 2, negative_mark: 0.5, section_order: 2 },
  { id: 're', pattern_id: 'p', subject_id: 's-re', section_name: 'General Intelligence and Reasoning', num_questions: 20, marks_per_question: 2, negative_mark: 0.5, section_order: 3 },
  { id: 'en', pattern_id: 'p', subject_id: 's-en', section_name: 'English', num_questions: 20, marks_per_question: 2, negative_mark: 0.5, section_order: 4, choice_group: 'language' },
  { id: 'hi', pattern_id: 'p', subject_id: 's-hi', section_name: 'Hindi', num_questions: 20, marks_per_question: 2, negative_mark: 0.5, section_order: 5, choice_group: 'language' },
];
const FULL = { pattern_id: 'p', test_type: 'full_length', description: '{}' };

// ---------------------------------------------------------------- checks as functions of the source
function p1(planText) {
  const P = loadText(F.plan, planText);
  const plan = P.planMockSections(FULL, 'gd-full', GD);
  const t = P.planTotals(plan);
  const groups = plan.map((x) => x.choiceGroup);
  return { ok: plan.length === 5 && JSON.stringify(groups) === JSON.stringify([null, null, null, 'language', 'language']) && t.questions === 80 && t.marks === 160, detail: JSON.stringify({ groups, t }) };
}
function t1(choiceText) {
  const C = loadText(F.choice, choiceText);
  const secs = [{ id: U(1), choiceGroup: null }, { id: U(2), choiceGroup: 'language' }, { id: U(3), choiceGroup: 'language' }];
  const qs = [
    { id: 'a', sec: U(1), questionOrder: 1 }, { id: 'b', sec: U(1), questionOrder: 2 },
    { id: 'c', sec: U(2), questionOrder: 3 }, { id: 'd', sec: U(2), questionOrder: 4 },
    { id: 'e', sec: U(3), questionOrder: 5 }, { id: 'f', sec: U(3), questionOrder: 6 }, { id: 'g', sec: null, questionOrder: 7 },
  ];
  const taken = C.takenSectionIds(secs, [U(3)]);
  const out = C.renumberTaken(C.filterTaken(qs, (q) => q.sec, taken), taken);
  const okGroup = out.map((q) => `${q.id}${q.questionOrder}`).join() === 'a1,b2,e3,f4,g5' && C.filterTaken(secs, (s) => s.id, taken).map((s) => s.id).join() === [U(1), U(3)].join();
  const plain = [{ id: U(1), choiceGroup: null }];
  const none = C.takenSectionIds(plain, null);
  const same = C.renumberTaken(C.filterTaken(qs, (q) => q.sec, none), none);
  const okPlain = none === null && same.length === qs.length && same.every((q, i) => q === qs[i]);
  return { ok: okGroup && okPlain, detail: JSON.stringify({ out: out.map((q) => `${q.id}${q.questionOrder}`), okPlain }) };
}
function e1(viewText) {
  const V = loadText(F.view, viewText);
  const secs = GD.map((s) => ({ name: s.section_name, questions: s.num_questions, marksPerQuestion: s.marks_per_question, choiceGroup: s.choice_group ?? null }));
  const sums = V.patternSums(secs);
  const labels = V.sectionChoiceLabels(secs);
  const svc = /const \{ questions: qSum, marks: mSum \} = patternSums\(pattern\.sections\);/.test(SRC.intake) && !/pattern\.sections\.reduce\(/.test(SRC.intake)
    && /select\("section_order, section_name, num_questions, marks_per_question, subject_id, choice_group"\)/.test(SRC.intake) && /choiceLabel: choiceLabels\[i\]/.test(SRC.intake);
  const screen = /s\.choiceLabel \?/.test(SRC.screen) && /Choose one: \{s\.choiceLabel\}/.test(SRC.screen);
  return { ok: sums.questions === 80 && sums.marks === 160 && labels[3] === 'English or Hindi' && labels[4] === 'English or Hindi' && labels[0] === null && svc && screen, detail: JSON.stringify({ sums, labels, svc, screen }) };
}
const builder = (sql) => sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.fn_mock_build(p_mock_test_id uuid, p_plan jsonb)'), sql.indexOf('-- ------------------------------------------------------------------ 4.'));
const stateFn = (sql) => sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.fn_mock_build_state('), sql.indexOf('-- ------------------------------------------------------------------ 3.'));
const writable = (sql) => sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.fn_attempt_answer_writable('), sql.indexOf('-- ------------------------------------------------------------------ 6.'));
function d5(sql) {
  const b = builder(sql);
  return { ok: /IF v_grp IS NULL OR NOT \(v_grp = ANY \(v_counted\)\) THEN\s+v_tq := v_tq \+ v_req;\s+v_tm := v_tm \+ v_req \* v_ps\.marks_per_question;\s+IF v_grp IS NOT NULL THEN\s+v_counted := v_counted \|\| v_grp;/.test(b) && (b.match(/v_tq := v_tq \+/g) || []).length === 1 };
}
function d6(sql) {
  const s = stateFn(sql);
  return {
    ok: /AND NOT EXISTS \(SELECT 1 FROM secs WHERE choice_group IS NULL AND built <> num_questions\)/.test(s)
      && /AND NOT EXISTS \(SELECT 1 FROM secs WHERE choice_group IS NOT NULL AND built <> 0 AND built <> num_questions\)/.test(s)
      && /AND NOT EXISTS \(SELECT 1 FROM secs WHERE choice_group IS NOT NULL GROUP BY choice_group HAVING NOT bool_or\(built = num_questions\)\)/.test(s)
      && !/WHERE built <> num_questions OR num_questions < 1/.test(s)
      && /'id', id, 'name', section_name, 'required', num_questions, 'built', built, 'group', choice_group/.test(s),
  };
}
function d7(sql) {
  const chk = sql.slice(sql.indexOf('CREATE FUNCTION public.fn_test_attempts_choice_check()'), sql.indexOf('CREATE FUNCTION public.fn_test_attempts_choice_lock()'));
  const lock = sql.slice(sql.indexOf('CREATE FUNCTION public.fn_test_attempts_choice_lock()'), sql.indexOf('CREATE TRIGGER trg_test_attempts_choice_check'));
  const okChk = /RAISE EXCEPTION 'CHOICE_INVALID: this mock has no choice of sections'/.test(chk) && /CHOICE_REQUIRED/.test(chk)
    && /ms\.id = c\.id AND ms\.mock_test_id = NEW\.mock_test_id AND ms\.choice_group IS NOT NULL AND ms\.num_questions >= 1/.test(chk)
    && /\(SELECT count\(\*\) FROM public\.mock_questions mq WHERE mq\.mock_section_id = ms\.id\) = ms\.num_questions/.test(chk)
    && /WHERE ms\.choice_group = grp\.g\) <> 1\) THEN/.test(chk) && /count\(DISTINCT c\)/.test(chk);
  const okLock = /IF NEW\.chosen_section_ids IS DISTINCT FROM OLD\.chosen_section_ids THEN\s+RAISE EXCEPTION 'CHOICE_LOCKED/.test(lock);
  const trg = /CREATE TRIGGER trg_test_attempts_choice_check\s+BEFORE INSERT ON public\.test_attempts\s+FOR EACH ROW EXECUTE FUNCTION public\.fn_test_attempts_choice_check\(\);/.test(sql)
    && /CREATE TRIGGER trg_test_attempts_choice_lock\s+BEFORE UPDATE ON public\.test_attempts\s+FOR EACH ROW EXECUTE FUNCTION public\.fn_test_attempts_choice_lock\(\);/.test(sql);
  const invoker = !/SECURITY DEFINER/.test(chk + lock);
  return { ok: okChk && okLock && trg && invoker, detail: JSON.stringify({ okChk, okLock, trg, invoker }) };
}
function d8(sql) {
  const w = writable(sql);
  const base146 = ['ta.user_id = auth.uid()', "ta.status = 'in_progress'", "now() <= ta.started_at + make_interval(mins => mt.duration_minutes) + interval '30 seconds'", 'JOIN public.mock_questions mq ON mq.mock_test_id = ta.mock_test_id AND mq.id = p_mock_question_id'];
  return {
    ok: base146.every((x) => w.includes(x)) && /LEFT JOIN public\.mock_sections ms ON ms\.id = mq\.mock_section_id/.test(w)
      && /AND \(ms\.choice_group IS NULL OR ms\.id = ANY \(ta\.chosen_section_ids\)\)/.test(w) && /LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''/.test(w),
  };
}
function d9(sql) {
  const g = sql.slice(sql.indexOf('CREATE FUNCTION public.fn_pattern_sections_choice_group_guard()'), sql.indexOf('CREATE FUNCTION public.fn_pattern_section_set_choice_group('));
  const s = sql.slice(sql.indexOf('CREATE FUNCTION public.fn_pattern_section_set_choice_group('), sql.indexOf('DO $proof$'));
  const guard = /\(TG_OP = 'INSERT' AND NEW\.choice_group IS NOT NULL\)\s+OR \(TG_OP = 'UPDATE' AND NEW\.choice_group IS DISTINCT FROM OLD\.choice_group\)/.test(g) && /m\.status = 'published'/.test(g) && /CHOICE_GROUP_LOCKED/.test(g)
    && /CREATE TRIGGER trg_pattern_sections_choice_group_guard\s+BEFORE INSERT OR UPDATE OR DELETE ON public\.pattern_sections\s+FOR EACH ROW EXECUTE FUNCTION public\.fn_pattern_sections_choice_group_guard\(\);/.test(sql);
  const setter = /UPDATE public\.pattern_sections SET choice_group = v_new/.test(s) && /'PATTERN_SECTION_CHOICE_GROUP'/.test(s) && /INSERT INTO public\.admin_audit_logs/.test(s)
    && sql.includes('REVOKE ALL ON FUNCTION public.fn_pattern_section_set_choice_group(uuid, text, uuid, text) FROM PUBLIC, anon, authenticated;')
    && sql.includes('GRANT EXECUTE ON FUNCTION public.fn_pattern_section_set_choice_group(uuid, text, uuid, text) TO service_role;');
  // no NEW SECURITY DEFINER: the definer functions of 161 are exactly the 3 replaced in place
  const definers = [...sql.matchAll(/FUNCTION public\.(\w+)\([^)]*\)\s+RETURNS \w+\s+LANGUAGE \w+\s+(?:STABLE )?SECURITY DEFINER/g)].map((m) => m[1]).sort().join();
  const definerCount = (sql.replace(/^--.*$/gm, '').match(/SECURITY DEFINER/g) || []).length;
  const noNewDefiner = definers === 'fn_attempt_answer_writable,fn_mock_build,fn_mock_build_state' && definerCount === 3;
  const noMedium = !/\blanguage\b\s*=|q\.language|medium/i.test(builder(sql));
  return { ok: guard && setter && noMedium && noNewDefiner, detail: JSON.stringify({ guard, setter, noNewDefiner, noMedium }) };
}
// B-add-1: a grouped section of a pattern with a published mock is not deleted
const DELETE_RAISE = "RAISE EXCEPTION 'CHOICE_GROUP_LOCKED: this pattern has a published mock; a section of a choice group cannot be deleted'";
function d13(sql, act, live) {
  const g = sql.slice(sql.indexOf('CREATE FUNCTION public.fn_pattern_sections_choice_group_guard()'), sql.indexOf('CREATE FUNCTION public.fn_pattern_section_set_choice_group('));
  const del = g.slice(g.indexOf("IF TG_OP = 'DELETE' THEN"), g.indexOf("IF (TG_OP = 'INSERT'"));
  const branch = g.indexOf("IF TG_OP = 'DELETE' THEN") > 0 && g.indexOf("IF TG_OP = 'DELETE' THEN") < g.indexOf("IF (TG_OP = 'INSERT'")
    && /IF OLD\.choice_group IS NOT NULL\s+AND EXISTS \(SELECT 1 FROM public\.mock_templates t JOIN public\.mock_tests m ON m\.template_id = t\.id\s+WHERE t\.pattern_id = OLD\.pattern_id AND m\.status = 'published'\) THEN/.test(del)
    && del.includes(`${DELETE_RAISE} USING ERRCODE = 'P0001';`) && /END IF;\s+RETURN OLD;\s+END IF;/.test(del) && !/RETURN NEW/.test(del);
  const trg = /CREATE TRIGGER trg_pattern_sections_choice_group_guard\s+BEFORE INSERT OR UPDATE OR DELETE ON public\.pattern_sections/.test(sql);
  const proof = sql.slice(sql.indexOf('DO $proof$')).includes("tgname = 'trg_pattern_sections_choice_group_guard' AND (tgtype::int & 8) <> 0");
  const da = act.slice(act.indexOf('export async function deleteSectionAction('), act.indexOf('export async function deleteSectionAction(') + 1200);
  const action = /if \(error && \/CHOICE_GROUP_LOCKED\/\.test\(error\.message \|\| ""\)\) return actionFailure\("VALIDATION", /.test(da);
  const liveOk = /chk\('SC-9b DELETE of a grouped section/.test(live) && /chk\('NC-6 the delete guard a no-op → SC-9b FAILS'/.test(live)
    && live.includes(`[["${DELETE_RAISE}", "${DELETE_RAISE.replace('RAISE EXCEPTION', 'RAISE NOTICE')}"]]`)
    && /const del = \(id\) => inSp\(\(\) => c\.query\(`delete from pattern_sections where id = \$1`/.test(live);
  return { ok: branch && trg && proof && action && liveOk, detail: JSON.stringify({ branch, trg, proof, action, liveOk }) };
}
// B-add-2: live tests / adaptive refuse a mock / pattern with choice groups (fail closed)
function c1(choiceText) {
  const C = loadText(F.choice, choiceText);
  const none = C.choiceGroupsUnsupported('live test', [{ choice_group: null }, {}]);
  const empty = C.choiceGroupsUnsupported('adaptive test', null);
  const live = C.choiceGroupsUnsupported('live test', [{ choice_group: null }, { choice_group: 'language' }]);
  const adap = C.choiceGroupsUnsupported('adaptive test', [{ choice_group: 'language' }]);
  return {
    ok: none === null && empty === null && C.CHOICE_GROUP_UNSUPPORTED === 'CHOICE_GROUP_UNSUPPORTED' && Boolean(live) && live.code === 'CHOICE_GROUP_UNSUPPORTED' && /^CHOICE_GROUP_UNSUPPORTED: /.test(live.message) && /a live test does not support/.test(live.message)
      && Boolean(adap) && adap.code === 'CHOICE_GROUP_UNSUPPORTED' && /adaptive test does not support/.test(adap.message),
    detail: JSON.stringify({ none, empty, live, adap }),
  };
}
function fakeDb(tables, { errorOn = null, throwOn = null } = {}) {
  return {
    from(table) {
      return {
        select(cols) {
          return {
            eq(col, val) {
              if (throwOn === table) throw new Error('network');
              if (errorOn === table) return Promise.resolve({ data: null, error: { message: 'boom' } });
              const rows = (tables[table] || []).filter((r) => r[col] === val).map((r) => Object.fromEntries(cols.split(',').map((x) => [x.trim(), r[x.trim()]])));
              return Promise.resolve({ data: rows, error: null });
            },
          };
        },
      };
    },
  };
}
const SERVER_TS = path.join(ROOT, 'lib/supabase/server.ts');
async function c2(guardText) {
  let fake = null;
  const stub = new Module(SERVER_TS);
  stub.loaded = true;
  stub.exports = { createAdminServerSupabaseClient: () => fake };
  const prev = require.cache[SERVER_TS];
  require.cache[SERVER_TS] = stub;
  let C;
  try { C = loadText(F.guard, guardText); } finally { if (prev) require.cache[SERVER_TS] = prev; else delete require.cache[SERVER_TS]; }
  const base = {
    mock_sections: [{ mock_test_id: 'm-plain', choice_group: null }, { mock_test_id: 'm-built', choice_group: null }, { mock_test_id: 'm-built', choice_group: 'language' }],
    mock_tests: [{ id: 'm-plain', template_id: 't-plain' }, { id: 'm-built', template_id: 't-plain' }, { id: 'm-draft', template_id: 't-grouped' }, { id: 'm-dyn', template_id: null }],
    mock_templates: [{ id: 't-plain', pattern_id: 'p-plain' }, { id: 't-grouped', pattern_id: 'p-grouped' }],
    pattern_sections: [{ pattern_id: 'p-plain', choice_group: null }, { pattern_id: 'p-grouped', choice_group: null }, { pattern_id: 'p-grouped', choice_group: 'language' }],
  };
  const run = (target, opts) => { fake = fakeDb(base, opts); return C.refuseChoiceGroups('live test', target); };
  const r = {
    built: await run({ mockTestId: 'm-built' }),
    draftPattern: await run({ mockTestId: 'm-draft' }),
    pattern: await run({ patternId: 'p-grouped' }),
    plain: await run({ mockTestId: 'm-plain' }),
    plainPattern: await run({ patternId: 'p-plain', mockTestId: 'm-dyn' }),
    nothing: await run({}),
    errSections: await run({ mockTestId: 'm-plain' }, { errorOn: 'mock_sections' }),
    errTests: await run({ mockTestId: 'm-plain' }, { errorOn: 'mock_tests' }),
    errTemplates: await run({ mockTestId: 'm-plain' }, { errorOn: 'mock_templates' }),
    errPattern: await run({ patternId: 'p-plain' }, { errorOn: 'pattern_sections' }),
    thrown: await run({ mockTestId: 'm-plain' }, { throwOn: 'mock_tests' }),
  };
  const refused = (x) => Boolean(x) && x.code === 'CHOICE_GROUP_UNSUPPORTED';
  const ok = ['built', 'draftPattern', 'pattern', 'errSections', 'errTests', 'errTemplates', 'errPattern', 'thrown'].every((k) => refused(r[k])) && r.plain === null && r.plainPattern === null && r.nothing === null
    && /could not check/.test(r.errSections.message);
  const admin = /^import "server-only";/.test(guardText) && /\n    const sb = createAdminServerSupabaseClient\(\);\n/.test(guardText)
    && /export async function refuseChoiceGroups\(feature: ChoiceUnsupportedFeature, target: /.test(guardText) && (guardText.match(/\.from\(/g) || []).length === 4
    && (guardText.match(/sb\.from\(/g) || []).length === 4;
  return { ok: ok && admin, detail: JSON.stringify({ admin, r: Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v ? v.code : null])) }) };
}
/** the check is called in a method, its refusal acted on right after, BEFORE every given anchor */
function callsBefore(src, from, to, call, act, anchors) {
  const i = src.indexOf(from);
  const m = i < 0 ? '' : src.slice(i, src.indexOf(to, i + from.length));
  const at = m.indexOf(call);
  const acted = at >= 0 && m.slice(at + call.length, at + call.length + 300).trimStart().startsWith(act);
  const before = anchors.every((a) => m.indexOf(a) > at);
  return at > 0 && acted && before;
}
function c3(S) {
  const paths = {
    createLiveEvent: callsBefore(S.liveFoundation, 'static async createLiveEvent(', 'static async getLiveEvent(', 'const unsupported = await refuseChoiceGroups("live test", { mockTestId: dto.mock_test_id });',
      'if (unsupported) return { success: false, code: unsupported.code, error: unsupported.message };', ['.from("live_test_events")\n      .insert(']),
    freezeLiveInstance: callsBefore(S.liveFoundation, 'static async freezeLiveInstance(', 'static async recordAuditLog(', 'const unsupported = await refuseChoiceGroups("live test", { mockTestId: event.mock_test_id });',
      'if (unsupported) return { success: false, code: unsupported.code, error: unsupported.message };', ['.from("mock_sections")', '.from("live_test_instances")']),
    liveRunnerStart: callsBefore(S.liveRunner, 'static async startOrResumeLiveAttempt(', 'static async saveLiveAnswer(', 'const unsupported = await refuseChoiceGroups("live test", { mockTestId: event.mock_test_id });',
      'if (unsupported) return { success: false, code: unsupported.code, error: unsupported.message };', ['const { data: newAttempt, error: attemptCreateErr } = await adminSb', '.from("mock_sections")', 'freezeLiveInstance(']),
    adaptiveStartConfig: callsBefore(S.adaptiveSession, 'public static async startOrResumeAdaptiveAttempt(', 'public static async getAdaptiveSession(',
      'const unsupportedConfig = await refuseChoiceGroups("adaptive test", { patternId: targetConfig.pattern_id, mockTestId: detection.mockTestId });',
      'if (unsupportedConfig) throw new AdaptiveEngineError(unsupportedConfig.code, unsupportedConfig.message);', ['const lockKey', 'return await this.buildAdaptiveSession(']),
    adaptiveStartContainer: callsBefore(S.adaptiveSession, 'public static async startOrResumeAdaptiveAttempt(', 'public static async getAdaptiveSession(',
      'const unsupportedContainer = await refuseChoiceGroups("adaptive test", { mockTestId: containerMockTestId });',
      'if (unsupportedContainer) throw new AdaptiveEngineError(unsupportedContainer.code, unsupportedContainer.message);', ['.from("test_attempts")\n        .insert(', 'AdaptiveEngineService.initializeAdaptiveAttempt(']),
    adaptiveConfigSave: callsBefore(S.adminAdaptive, 'static async saveAdaptiveConfig(', 'static async getItemCalibrations(', 'const unsupported = await refuseChoiceGroups("adaptive test", { patternId: config.pattern_id ?? null });',
      'if (unsupported) throw new Error(unsupported.message);', ['const payload = {']),
  };
  const imports = [S.liveFoundation, S.liveRunner, S.adaptiveSession, S.adminAdaptive].every((x) => x.includes('import { refuseChoiceGroups } from "@/lib/mocks/choice-guard";'));
  const code = /\| "CHOICE_GROUP_UNSUPPORTED"/.test(S.adaptiveTypes.slice(S.adaptiveTypes.indexOf('export type AdaptiveErrorCode'), S.adaptiveTypes.indexOf('export class AdaptiveEngineError')));
  const backlog = /group support for live tests \/ adaptive/i.test(S.backlog) && /CHOICE_GROUP_UNSUPPORTED/.test(S.backlog);
  return { ok: Object.values(paths).every(Boolean) && imports && code && backlog, detail: JSON.stringify({ paths, imports, code, backlog }) };
}

// the exact strings MOCK-SAFETY-LIVE's MN-5 / MN-6 replace in the LIVE fn_mock_build (PINNED-GATES-1)
const ANCHORS = ['v_ps.marks_per_question, v_ps.negative_mark)\n        RETURNING id INTO v_sec;', 'v_q + k.pos, v_ps.marks_per_question, v_ps.negative_mark', '       FOR UPDATE OF m;'];
function d10(sql, live) {
  const b = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.fn_mock_build(p_mock_test_id uuid, p_plan jsonb)'), sql.indexOf('-- ------------------------------------------------------------------ 6.')); // 192 builder (section 5)
  const inLive = ANCHORS.every((a) => live.includes(JSON.stringify(a).slice(1, -1)) || live.includes(a.replace(/\n/g, '\\n')));
  const missing = ANCHORS.filter((a) => !b.includes(a));
  return { ok: missing.length === 0 && inLive, detail: `missing ${JSON.stringify(missing)} · anchors still used by MOCK-SAFETY-LIVE ${inLive}` };
}
// pg_get_functiondef text of the 160 / 146 definitions (as the rollback restores them)
function defs() {
  const fromCreate = (src, name) => {
    const i = src.indexOf(`CREATE FUNCTION public.${name}(`);
    const j = src.indexOf('$function$;', i);
    return `CREATE OR REPLACE FUNCTION ${src.slice(i + 'CREATE FUNCTION '.length, j)}$function$\n`;
  };
  const i = SRC.m146.indexOf('CREATE OR REPLACE FUNCTION public.fn_attempt_answer_writable(');
  const raw = SRC.m146.slice(i, SRC.m146.indexOf('$$;', i));
  const w = "CREATE OR REPLACE FUNCTION public.fn_attempt_answer_writable(p_attempt_id uuid, p_mock_question_id uuid)\n RETURNS boolean\n LANGUAGE sql\n STABLE SECURITY DEFINER\n SET search_path TO ''\nAS $function$" + raw.slice(raw.indexOf('AS $$') + 5) + '$function$\n';
  return { build: fromCreate(SRC.m160, 'fn_mock_build'), state: fromCreate(SRC.m160, 'fn_mock_build_state'), writable: w };
}

(async () => {
try {
  const C = require(path.join(ROOT, F.choice));
  const P = require(path.join(ROOT, F.plan));
  let r;

  // ---------------------------------------------------------------- pure
  r = p1(SRC.plan); check('P-1 a group needs >= 2 plan members; totals = normal + ONE member per group (SSC GD 80 / 160)', r.ok, r.detail);
  {
    const plan = P.planMockSections({ pattern_id: 'p', test_type: 'sectional', description: JSON.stringify({ activeSectionId: 'en' }) }, 'gd-en', GD);
    const t = P.planTotals(plan);
    check('P-2 a plan targeting ONE member → a normal section (no group), totals of that section', plan.length === 1 && plan[0].choiceGroup === null && t.questions === 20 && t.marks === 40, JSON.stringify({ plan, t }));
  }
  {
    const row = (name, req, el, group = null) => ({ name, required: req, eligible: el, inBank: el, short: Math.max(0, req - el), group });
    const oneFull = P.shortSections([row('GK', 20, 20), row('English', 20, 20, 'language'), row('Hindi', 20, 0, 'language')]);
    const noneFull = P.shortSections([row('GK', 20, 20), row('English', 20, 3, 'language'), row('Hindi', 20, 0, 'language')]).map((s) => s.name);
    const normal = P.shortMessage([row('GK', 20, 5), row('English', 20, 20, 'language'), row('Hindi', 20, 0, 'language')]);
    check('P-3 short: an empty alternative is fine while another member is full; a group with no full member names every member; a short normal section is named',
      oneFull.length === 0 && noneFull.join() === 'English,Hindi' && normal === 'Short of questions: GK needs 20, has 5 published.', JSON.stringify({ oneFull, noneFull, normal }));
  }
  {
    const plan = P.planMockSections(FULL, 'gd-full', GD.map((s) => (s.id === 'hi' ? { ...s, marks_per_question: 1 } : s)));
    check('P-4 unequalGroups reports members differing in marks (the builder refuses them: MOCK_GROUP_UNEQUAL)', JSON.stringify(P.unequalGroups(plan)) === '["language"]' && P.unequalGroups(P.planMockSections(FULL, 'gd-full', GD)).length === 0);
  }
  r = t1(SRC.choice); check('T-1 take filter: normal + the CHOSEN member, numbered 1..N; no groups → null, items unchanged', r.ok, r.detail);
  {
    const secs = [
      { id: U(1), name: 'GK', choiceGroup: null, required: 20, built: 20, subjectId: 's-gk' },
      { id: U(2), name: 'English', choiceGroup: 'language', required: 20, built: 20, subjectId: 's-en' },
      { id: U(3), name: 'Hindi', choiceGroup: 'language', required: 20, built: 0, subjectId: 's-hi' },
    ];
    const res = [
      C.resolveChoice(secs, {}), C.resolveChoice(secs, { language: U(3) }), C.resolveChoice(secs, { language: U(1) }),
      C.resolveChoice(secs, { language: U(2), other: U(2) }), C.resolveChoice(secs, { language: U(9) }), C.resolveChoice(secs, { language: U(2) }),
      C.resolveChoice([secs[0]], { language: U(2) }),
    ];
    const ok = res[0].ok === false && res[0].code === 'CHOICE_REQUIRED' && [1, 2, 3, 4].every((i) => res[i].ok === false && res[i].code === 'CHOICE_INVALID')
      && res[5].ok === true && JSON.stringify(res[5].chosenIds) === JSON.stringify([U(2)]) && res[6].ok === true && res[6].chosenIds === null;
    check('T-2 resolveChoice: none / unavailable / non-group / unknown group / foreign → refused; one available member → its id; no groups → null', ok, JSON.stringify(res));
    const groups = C.choiceGroups(secs);
    const pre = C.preselectChoice(groups, ['s-en']);
    const preNone = C.preselectChoice(groups, ['s-hi']);
    const form = C.parseChoiceForm([['choice:language', U(2)], ['choice:Bad', U(2)], ['choice:language2', 'x'], ['testId', U(1)]]);
    check('T-3 preselect the last chosen subject when available (an unavailable one → nothing); the form keeps only choice:<key> = uuid; label "English or Hindi"',
      pre.language === U(2) && !preNone.language && JSON.stringify(form) === JSON.stringify({ language: U(2) }) && groups[0].label === 'English or Hindi' && groups[0].members[1].available === false,
      JSON.stringify({ pre, preNone, form, groups }));
  }
  r = e1(SRC.view); check('E-1 exam intake: patternSums = 80 / 160 (SSC GD), label "English or Hindi"; service + exam screen use them', r.ok, r.detail);
  {
    const G = require(path.join(ROOT, F.examPage));
    const names = G.sectionNames(GD.map((s) => ({ name: s.section_name, order: s.section_order, questionCount: 20, marksPerQuestion: 2, negativeMark: 0.5, choiceGroup: s.choice_group ?? null })));
    check('E-2 the public exam table joins a group with "or"', names === 'General Knowledge and General Awareness, Elementary Mathematics, General Intelligence and Reasoning, English or Hindi' && /sectionNames\(p\.sections\)/.test(SRC.examPage), names);
    // E-3: the groups come from a separate session-client read, merged by pattern id + section order; the candidate
    // read model's reader stays byte-identical to main (EXAM-INTAKE-E2-LIVE L-1a), so it must not read choice_group
    const pats = [{ id: 'p1', sections: [{ name: 'GK', order: 1 }, { name: 'English', order: 2 }, { name: 'Hindi', order: 3 }] }, { id: 'p2', sections: [{ name: 'English', order: 2 }] }];
    const merged = G.withChoiceGroups(pats, [{ patternId: 'p1', order: 2, choiceGroup: 'language' }, { patternId: 'p1', order: 3, choiceGroup: 'language' }]);
    const mergedNames = merged.map((p) => G.sectionNames(p.sections));
    check('E-3 withChoiceGroups merges by pattern id + order (another pattern untouched, input unchanged); the page wires examPatternChoiceGroups; the candidate reader does not read choice_group',
      JSON.stringify(mergedNames) === JSON.stringify(['GK, English or Hindi', 'English']) && pats[0].sections[1].choiceGroup === undefined && G.withChoiceGroups(pats, []) === pats
        && /examPatternChoiceGroups\(structuredFacts\.patterns\.map\(\(p\) => p\.id\)\)/.test(SRC.examHome) && /glanceRows\(withChoiceGroups\(structuredFacts\.patterns, choiceRows\)\)/.test(SRC.examHome)
        && /\.from\("pattern_sections"\)\s*\.select\("pattern_id, section_order, choice_group"\)/.test(SRC.examServer) && !/choice_group/.test(SRC.candidate),
      JSON.stringify(mergedNames));
  }

  // ---------------------------------------------------------------- migration 161
  const M = SRC.mig;
  const chk157 = "CHECK (choice_group IS NULL OR choice_group ~ '^[a-z][a-z0-9_]{0,39}$')";
  check('D-1 mock_sections.choice_group with 157\'s CHECK; test_attempts.chosen_section_ids uuid[]', SRC.m157.includes(chk157) && M.includes(`ALTER TABLE public.mock_sections\n    ADD COLUMN choice_group text CONSTRAINT chk_mock_sections_choice_group ${chk157};`) && /ALTER TABLE public\.test_attempts\s+ADD COLUMN chosen_section_ids uuid\[\];/.test(M));
  {
    const b = builder(M);
    check('D-2 the builder copies ps.choice_group only for a group the plan holds >= 2 members of', /HAVING count\(\*\) >= 2\);/.test(b) && /v_grp := CASE WHEN v_ps\.choice_group = ANY \(v_groups\) THEN v_ps\.choice_group END;/.test(b)
      && /INSERT INTO public\.mock_sections \(mock_test_id, subject_id, section_name, section_order, num_questions, choice_group, marks_per_question, negative_mark\)\n\s+VALUES \(p_mock_test_id, v_ps\.subject_id, v_ps\.section_name, v_idx, v_req, v_grp, v_ps\.marks_per_question, v_ps\.negative_mark\)/.test(b));
    const unequal = b.indexOf("RAISE EXCEPTION 'MOCK_GROUP_UNEQUAL");
    const short = b.indexOf("RAISE EXCEPTION 'MOCK_SHORT: %', v_short::text");
    const ins = b.indexOf('INSERT INTO public.mock_sections');
    const recount = /GET DIAGNOSTICS v_n = ROW_COUNT;\s+IF v_n <> v_req THEN\s+RAISE EXCEPTION 'MOCK_SHORT/.test(b);
    check('D-3 MOCK_GROUP_UNEQUAL and MOCK_SHORT before the first insert; inserted rows re-counted', unequal > 0 && short > unequal && ins > short && recount, `unequal@${unequal} short@${short} insert@${ins} recount ${recount}`);
    check('D-4 short is group-aware (a group short only when NO member has enough); a short member is listed EMPTY',
      /THEN NOT EXISTS \(SELECT 1 FROM jsonb_array_elements\(v_rows\) m WHERE m ->> 'group' = r ->> 'group' AND \(m ->> 'eligible'\)::int >= \(m ->> 'required'\)::int\)/.test(b)
        && /CONTINUE WHEN v_grp IS NOT NULL AND \(SELECT \(r ->> 'eligible'\)::int < v_req FROM jsonb_array_elements\(v_rows\) r WHERE \(r ->> 'id'\)::uuid = v_ps\.id\);/.test(b)
        && b.indexOf('CONTINUE WHEN v_grp') > b.indexOf('RETURNING id INTO v_sec;') && b.indexOf('CONTINUE WHEN v_grp') < b.indexOf('INSERT INTO public.mock_questions'));
  }
  r = d5(M); check('D-5 totals: every normal section + ONE member per group', r.ok);
  r = d6(M); check('D-6 build state: normal exact + >= 1 complete member per group + no partly built member; sections carry id + group', r.ok);
  r = d7(M); check('D-7 attempt triggers: INSERT check (own mock, grouped, fully built, one per group; none → NULL) + UPDATE lock CHOICE_LOCKED; INVOKER', r.ok, r.detail);
  r = d8(M); check('D-8 fn_attempt_answer_writable = 146 rule + (choice_group IS NULL OR chosen); STABLE SECURITY DEFINER search_path \'\'', r.ok);
  r = d9(M); check('D-9 pattern guard (CHOICE_GROUP_LOCKED) + audited setter (service_role only); MOCK-MEDIUM not coupled', r.ok, r.detail);
  r = d10(SRC.m192, SRC.mockSafetyLive); check('D-10 PINNED-GATES-1: MOCK-SAFETY-LIVE MN-5 / MN-6 anchors are in the 192 builder (20261227000192_passage_groups_p2a.sql)', r.ok, r.detail);
  {
    const d = defs();
    const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
    const want = { build: md5(d.build), state: md5(d.state), writable: md5(d.writable) };
    const pre = M.slice(0, M.indexOf('$pre$;'));
    const prePins = pre.includes(`'public.fn_mock_build(uuid,jsonb)'::regprocedure)) <> '${want.build}'`) && pre.includes(`'public.fn_mock_build_state(uuid)'::regprocedure)) <> '${want.state}'`) && pre.includes(`'public.fn_attempt_answer_writable(uuid,uuid)'::regprocedure)) <> '${want.writable}'`);
    const rbBodies = SRC.rb.includes(`${d.state};\n`) && SRC.rb.includes(`${d.build};\n`) && SRC.rb.includes(`${d.writable};\n`);
    const rbProof = SRC.rb.slice(SRC.rb.indexOf('DO $proof$'));
    const rbPins = [want.build, want.state, want.writable].every((h) => rbProof.includes(`'${h}'`));
    const rbRefuse = /IF EXISTS \(SELECT 1 FROM public\.mock_sections WHERE choice_group IS NOT NULL\)\s+OR EXISTS \(SELECT 1 FROM public\.test_attempts WHERE chosen_section_ids IS NOT NULL\) THEN\s+RAISE EXCEPTION/.test(SRC.rb)
      && SRC.rb.indexOf('$pre$') < SRC.rb.indexOf('DROP TRIGGER') && /ROLLBACK-CHAIN: run first: none/.test(SRC.rb) && /DROP COLUMN chosen_section_ids/.test(SRC.rb) && /DROP COLUMN choice_group/.test(SRC.rb)
      && SRC.rb.indexOf('DROP COLUMN') > SRC.rb.indexOf(d.writable);
    check('D-11 preflight md5 pins = the rollback\'s byte-exact 160 / 146 definitions; the rollback refuses while grouped data exists and proves the md5s', prePins && rbBodies && rbPins && rbRefuse, JSON.stringify({ want, prePins, rbBodies, rbPins, rbRefuse }));
  }
  {
    let a;
    try { a = JSON.parse(SRC.allow); } catch { a = null; }
    const ok = a && a.rules.some((x) => /^SECTION-CHOICE-GROUP \(migration 161/.test(x) && /NO new SECURITY DEFINER/.test(x))
      // 161 itself left max total at 135; the only later raise is QUESTION-SUBTOPIC-MAP (164, +1 for fn_question_subtopic_apply)
      // + SECURITY-HARDENING (167, +1 for fn_qa_fixture_purge_questions), with its rule line
      && a.max.total === 135 + (a.rules.some((x) => /^QUESTION-SUBTOPIC-MAP \(migration 164/.test(x)) && a.functions['fn_question_subtopic_apply(p_items jsonb, p_actor_id uuid, p_actor_email text)'] ? 1 : 0)
        + (a.rules.some((x) => /^SECURITY-HARDENING \(migration 167, owner answers 2026-12-10\): max total raised by exactly 1 and B-service by 1 for fn_qa_fixture_purge_questions /.test(x)) && a.functions['fn_qa_fixture_purge_questions(p_question_ids uuid[], p_reason text)'] ? 1 : 0)
        + (a.rules.some((x) => /^RBAC-FIX 178 \(owner decisions 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md\): max total \/ client_executable_callable \/ A raised by exactly 6 for fn_is_owner, /.test(x)) && a.functions['fn_has_permission(p_key text)'] ? 7 : 0) // RBAC-FIX 178: +7
        + (a.rules.some((x) => /^RBAC-FIX 179 \(owner GO 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md §4b\/§7\/§9\): max total raised by exactly 5 /.test(x)) && a.functions['fn_is_team()'] ? 5 : 0) // RBAC-FIX 179: +5
        + (a.rules.some((x) => /^RBAC-RB 180 \(owner GO 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md §13\): max total \/ client_executable_callable \/ A raised by exactly 2 for fn_team_overview and fn_team_find_account /.test(x)) && a.functions['fn_team_overview()'] ? 2 : 0) // RBAC-RB 180: +2
        + (a.rules.some((x) => /^PRIVACY-1 181 \(owner decision #123, mockup #127 approved 21 Dec 2026, docs\/legal\/ACCOUNT_DELETION_DESIGN_2\.md\): max total \/ client_executable_callable \/ A raised by exactly 3 /.test(x)) && a.functions['fn_erase_next_account()'] ? 4 : 0) // PRIVACY-1 181: +4
        + (a.rules.some((x) => /^PAY-1 P1 \(migration 182, owner change B 21 Dec 2026 pre-approved at most 3 new functions; owner 21 Dec: nothing for anon\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_pro_quote /.test(x)) && a.functions['fn_pro_quote(p_plan_code text, p_exam_cycle_id uuid, p_gateway_mode text)'] ? 3 : 0) // PAY-1 P1 182: +3 (fn_pro_quote, the trigger, the 6-argument order while both signatures are listed)
        - (a.rules.some((x) => /^PAY-1 P1 apply \(migration 182\): max total and B-service lowered by exactly 1 for the 4-argument fn_create_pro_order /.test(x)) ? 1 : 0) // PAY-1 P1 apply: −1 (the 4-argument order entry removed)
        + (a.rules.some((x) => /^ONBOARD-1 Phase C \(migration 183, owner approval 2026-12-21\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_save_study_plan /.test(x)) && a.functions['fn_save_study_plan(p_daily_minutes integer, p_own_exam_dates jsonb)'] ? 1 : 0) // ONBOARD-1 Phase C 183: +1
        + (a.rules.some((x) => /^OTP-ATTEMPT-LIMIT \(migration 186, owner 2026-12-25\): max total raised by exactly 1 and B-service by 1 for fn_otp_attempt /.test(x)) && a.functions['fn_otp_attempt(p_key text, p_action text)'] ? 1 : 0) // OTP-ATTEMPT-LIMIT 186: +1
        + (a.rules.some((x) => /^SIGNED-IN-DEVICES \(migration 189, owner 2026-12-26\): max total \/ client_executable_callable \/ A raised by exactly 2 for fn_my_sessions and fn_sign_out_session /.test(x)) && a.functions['fn_sign_out_session(p_session_id uuid)'] ? 2 : 0) // SIGNED-IN-DEVICES 189: +2
        + (a.rules.some((x) => /^MOCK-RULES 2a \(migration 193, owner go 2026-12-27\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_set_free_limits_enabled /.test(x)) && a.functions['fn_set_free_limits_enabled(p_enabled boolean)'] ? 1 : 0) // MOCK-RULES 2a 193: +1
        + (a.rules.some((x) => /^TOPIC-MASTERY-1 \(migration 197, owner 2026-12-31\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_topic_status /.test(x)) && a.functions['fn_topic_status(p_topic_ids uuid[])'] ? 1 : 0) // TOPIC-MASTERY-1 197: +1
      && ['fn_mock_build_state(p_mock_test_id uuid)', 'fn_mock_build(p_mock_test_id uuid, p_plan jsonb)', 'fn_attempt_answer_writable(p_attempt_id uuid, p_mock_question_id uuid)'].every((k) => a.functions[k])
      && !Object.keys(a.functions).some((k) => /choice/.test(k));
    check('D-12 the allow-list records 161: no new SECURITY DEFINER, max total 135 unchanged, the 3 replaced entries kept', Boolean(ok));
  }

  r = d13(M, SRC.actions, SRC.live); check('D-13 DELETE of a grouped section of a pattern with a published mock → CHOICE_GROUP_LOCKED (else RETURN OLD); trigger on DELETE; proof; admin message; live SC-9b + NC-6', r.ok, r.detail);
  r = c1(SRC.choice); check('C-1 choiceGroupsUnsupported: a grouped row → CHOICE_GROUP_UNSUPPORTED naming the feature; none → null', r.ok, r.detail);
  r = await c2(SRC.guard); check('C-2 refuseChoiceGroups: grouped built sections / template pattern / explicit pattern → refused; none → null; a read error or a throw → refused (fail closed)', r.ok, r.detail);
  r = c3(SRC); check('C-3 every live / adaptive entry refuses before it acts (createLiveEvent, freezeLiveInstance, live start, adaptive start x2, adaptive config save); error code; BACKLOG', r.ok, r.detail);

  // ---------------------------------------------------------------- app
  const A = SRC.assessment;
  const a1 = (src) => {
    const st = src.indexOf('if (!(await MockReadinessService.isStartable(targetMockTestId, adminSb)).ok) return null;');
    const ch = src.indexOf('const choice = await MockReadinessService.checkChoice(targetMockTestId, opts?.choice ?? null, adminSb);\n        if (!choice.ok) return null;');
    const ins = src.indexOf('.from("test_attempts")\n              .insert(');
    const res = src.indexOf('if (inProgAttempt) {');
    return { ok: st > 0 && ch > st && ins > ch && res > 0 && res < ch && /chosen_section_ids: choice\.chosenIds,/.test(src.slice(ins, ins + 400)), detail: `startable@${st} choice@${ch} insert@${ins} resume@${res}` };
  };
  r = a1(A); check('A-1 the start: checkChoice after isStartable, before the insert (a resume before it ignores a new choice); insert writes chosen_section_ids', r.ok, r.detail);
  const start = A.slice(A.indexOf('static async startOrResumeAttempt('), A.indexOf('static async saveAttemptPosition('));
  check('A-2 the player: sections + questions filtered to the taken ones (the attempt\'s chosen_section_ids), renumbered 1..N',
    /select\("last_question_order, visited_orders, chosen_section_ids"\)/.test(start) && /const taken = takenSectionIds\(\(sectionsRes\.data \|\| \[\]\)\.map\(\(s\) => \(\{ id: s\.id, choiceGroup: s\.choice_group \?\? null \}\)\), positionRes\.data\?\.chosen_section_ids \?\? null\);/.test(start)
      && /const sectionsData = filterTaken\(sectionsRes\.data \|\| \[\], \(s\) => s\.id, taken\);/.test(start) && /const rawQuestions = filterTaken\(questionsRes\.data \|\| \[\], \(mq\) => mq\.mock_section_id, taken\);/.test(start) && /\}\), taken\);/.test(start));
  const a3 = (src) => {
    const sub = src.slice(src.indexOf('static async submitTestAttempt('), src.indexOf('static async submitTestAttempt(') + 9000);
    const f1 = sub.indexOf('const sectionsList = filterTaken(sectionsRes.data || [], (s) => s.id, taken);');
    const f2 = sub.indexOf('const questionsList = filterTaken(questionsRes.data || [], (mq) => mq.mock_section_id, taken);');
    const loop = sub.indexOf('questionsList.forEach((mq) => {');
    return { ok: /select\("id, mock_test_id, user_id, started_at, status, chosen_section_ids"\)/.test(sub) && f1 > 0 && f2 > f1 && loop > f2 && /attempt\.chosen_section_ids \?\? null/.test(sub), detail: `f1@${f1} f2@${f2} loop@${loop}` };
  };
  r = a3(A); check('A-3 the scoring: sections + questions filtered BEFORE the loop (score, section results, Mistake Vault = taken only)', r.ok, r.detail);
  {
    const rv = A.slice(A.indexOf('static async getTestResult('), A.indexOf('// GAP2-2a', A.indexOf('static async getTestResult(')));
    check('A-4 the review: the taken sections only (renumbered); the choice read through the SESSION client',
      /await sb\.from\("test_attempts"\)\.select\("chosen_section_ids"\)\.eq\("id", resolvedAttemptId\)\.eq\("user_id", viewerId\)/.test(rv) && /filterTaken\(allQuestions, \(mq\) => mq\.mock_section_id, takenSecs\)/.test(rv) && /mock_sections\(id, section_name, choice_group\)/.test(rv));
  }
  check('A-5 the take page sends a grouped mock back to its instructions; the start action passes the choice and never builds',
    /if \(await AssessmentService\.mockHasChoiceGroups\(id\)\) redirect\(`\/mock-tests\/\$\{id\}`\);\n\n    redirect\("\/mock-tests"\);/.test(SRC.take)
      // MOCK-RULES 2a: + the practice re-attempt intent and the refusal outcome (the choice is still passed, never a build)
      && /AssessmentService\.startOrResumeAttempt\(testId, auth\.user\.id, \{ choice: parseChoiceForm\(formData\.entries\(\)\), reattempt, outcome \}\)/.test(SRC.startAction) && /^"use server";/.test(SRC.startAction));
  check('A-6 the instructions page: a required radio per group, unavailable members disabled, the last choice preselected, asked at every new start',
    /name=\{`choice:\$\{g\.key\}`\} value=\{m\.id\} required disabled=\{!m\.available\} defaultChecked=\{data\.choice\.preselected\[g\.key\] === m\.id\}/.test(SRC.page)
      // MOCK-RULES 2a: also asked for a practice re-attempt (?reattempt=1, the database said PRACTICE); never while a Free limit locks the start
      && /const askChoice = groups\.length > 0 && \(reattemptAsked \|\| \(!isCompleted && !isInProgress && !startLocked\)\) && data\.availability\.startable;/.test(SRC.page) && /action=\{startMockWithChoiceAction\}/.test(SRC.page) && /not available yet/.test(SRC.page));
  {
    const act = SRC.actions;
    const create = act.slice(act.indexOf('export async function createSectionAction('), act.indexOf('export async function updateSectionAction('));
    const update = act.slice(act.indexOf('export async function updateSectionAction('), act.indexOf('/** SECTION-CHOICE-GROUP: the form'));
    check('A-7 the admin section form: the group only through the audited setter (create + update); never written directly',
      /rpc\("fn_pattern_section_set_choice_group"/.test(act) && /setSectionChoiceGroup\(inserted\.id, choiceGroup, authCheck\)/.test(create) && /setSectionChoiceGroup\(id, choiceGroup, authCheck\)/.test(update)
        && !/choice_group:/.test(create + update) && /CHOICE_GROUP_LOCKED/.test(act));
  }
  check('A-8 the readiness: planFor selects choice_group; the short / unequal checks are group-aware; MOCK_GROUP_UNEQUAL mapped; checkChoice from the BUILT sections',
    /negative_mark, section_order, choice_group"\)/.test(SRC.readiness) && /unequalGroups\(plan\)/.test(SRC.readiness) && /MOCK_GROUP_UNEQUAL/.test(SRC.readiness) && /group: p\.choiceGroup/.test(SRC.readiness)
      && /return resolveChoice\(await MockReadinessService\.choiceSections\(mockTestId, sb\), picked\);/.test(SRC.readiness) && /const short = shortSections\(sections\);/.test(SRC.plan));
  {
    const ms = SRC.types.slice(SRC.types.indexOf('      mock_sections: {'), SRC.types.indexOf('      mock_templates: {'));
    const ta = SRC.types.slice(SRC.types.indexOf('      test_attempts: {'), SRC.types.indexOf('      test_results: {'));
    check('A-9 types/database.ts: mock_sections.choice_group, test_attempts.chosen_section_ids (Row / Insert / Update) + the setter',
      (ms.match(/choice_group\??: string \| null/g) || []).length === 3 && (ta.match(/chosen_section_ids\??: string\[\] \| null/g) || []).length === 3 && /fn_pattern_section_set_choice_group: \{/.test(SRC.types));
  }
  {
    const caps = JSON.parse(SRC.caps);
    const db = SRC.ci.slice(SRC.ci.indexOf("if: matrix.shard == 'db'"), SRC.ci.indexOf("if: matrix.shard == 'dbfree'"))
      // CI-LEAN-2: the db object group runs as two sequential shards — db (live-gates) then dbtail (live-gates-tail)
      + SRC.ci.slice(SRC.ci.indexOf("if: matrix.shard == 'dbtail'"), SRC.ci.indexOf('\n      - name: Orphan-session check', SRC.ci.indexOf("if: matrix.shard == 'dbtail'")));
    check('G-1 registered: SECTION-CHOICE-GROUP in the CI offline list; SECTION-CHOICE-GROUP-LIVE in the db shard, caps and the canonical list',
      /q SECTION-CHOICE-GROUP node scripts\/test_section_choice_group\.cjs \|\| fail=1/.test(SRC.ci) && /"\$Q SECTION-CHOICE-GROUP-LIVE -- node scripts\/live\/test_section_choice_group_live\.cjs"/.test(db)
        && caps.gates && caps.gates['SECTION-CHOICE-GROUP-LIVE'] && /'SECTION-CHOICE-GROUP-LIVE'/.test(SRC.ciScripts));
  }

  // ---------------------------------------------------------------- negative controls
  const neg = [
    ['N-1 planTotals summing every member → P-1', () => p1(brk(SRC.plan, '    if (!s.choiceGroup) return true;', '    return true;')).ok],
    ['N-2 takenSectionIds ignoring the choice → T-1', () => t1(brk(SRC.choice, 'filter((s) => !s.choiceGroup || c.has(s.id))', 'filter(() => true)')).ok],
    ['N-3 patternSums summing every section → E-1', () => e1(brk(SRC.view, 'choiceGroup: s.choiceGroup })));', 'choiceGroup: null })));')).ok],
    ['N-4 the writable clause removed → D-8', () => d8(brk(SRC.mig, '           AND (ms.choice_group IS NULL OR ms.id = ANY (ta.chosen_section_ids))\n', '')).ok],
    ['N-5 the builder counting every member → D-5', () => d5(brk(SRC.mig, 'IF v_grp IS NULL OR NOT (v_grp = ANY (v_counted)) THEN', 'IF true THEN')).ok],
    ['N-6 the lock trigger removed → D-7', () => d7(brk(SRC.mig, 'CREATE TRIGGER trg_test_attempts_choice_lock\n    BEFORE UPDATE ON public.test_attempts\n    FOR EACH ROW EXECUTE FUNCTION public.fn_test_attempts_choice_lock();', '')).ok],
    ['N-7 the start without checkChoice → A-1', () => a1(brk(A, '        if (!choice.ok) return null;\n', '')).ok],
    ['N-8 the scoring without the filter → A-3', () => a3(brk(A, 'const questionsList = filterTaken(questionsRes.data || [], (mq) => mq.mock_section_id, taken);', 'const questionsList = questionsRes.data || [];')).ok],
    ['N-9 a MOCK-SAFETY-LIVE anchor changed in the builder → D-10', () => d10(brk(SRC.m192, '       FOR UPDATE OF m;', '       FOR UPDATE;'), SRC.mockSafetyLive).ok],
    ['N-10 the build state ignoring groups → D-6', () => d6(brk(SRC.mig, "AND NOT EXISTS (SELECT 1 FROM secs WHERE choice_group IS NULL AND built <> num_questions)", 'AND NOT EXISTS (SELECT 1 FROM secs WHERE built <> num_questions OR num_questions < 1)')).ok],
    ['N-11 the pattern guard trigger removed → D-9', () => d9(brk(SRC.mig, 'CREATE TRIGGER trg_pattern_sections_choice_group_guard', '-- (removed)')).ok],
    ['N-12 the delete branch a no-op (RAISE → NOTICE) → D-13', () => d13(brk(SRC.mig, DELETE_RAISE, DELETE_RAISE.replace('RAISE EXCEPTION', 'RAISE NOTICE')), SRC.actions, SRC.live).ok],
    ['N-13 the trigger without DELETE → D-13', () => d13(brk(SRC.mig, 'BEFORE INSERT OR UPDATE OR DELETE ON public.pattern_sections', 'BEFORE INSERT OR UPDATE ON public.pattern_sections'), SRC.actions, SRC.live).ok],
    ['N-14 choiceGroupsUnsupported always null → C-1', () => c1(brk(SRC.choice, '  if (!(rows ?? []).some((r) => Boolean(r?.choice_group))) return null;', '  return null;')).ok],
    ['N-15 refuseChoiceGroups ignoring a read error (fail open) → C-2', async () => (await c2(brk(SRC.guard, '      if (ms.error) return choiceGroupsUnreadable(feature);\n', ''))).ok],
    ['N-16 the live runner start without the check → C-3', () => c3({ ...SRC, liveRunner: brk(SRC.liveRunner, '    if (unsupported) return { success: false, code: unsupported.code, error: unsupported.message };\n', '') }).ok],
    ['N-17 the adaptive container check removed → C-3', () => c3({ ...SRC, adaptiveSession: brk(SRC.adaptiveSession, '      const unsupportedContainer = await refuseChoiceGroups("adaptive test", { mockTestId: containerMockTestId });\n', '') }).ok],
  ];
  for (const [name, run] of neg) {
    let res;
    try { res = await run(); } catch (e) { res = `error: ${e.message}`; }
    check(`${name} FAILS`, res === false, `the check still passed (${res})`);
  }
} catch (e) {
  check('SECTION-CHOICE-GROUP ran', false, e.stack || e.message);
}

console.log(`\nSECTION-CHOICE-GROUP: ${failed === 0 ? `${passed}/${passed} passed` : `${failed} FAILED of ${passed + failed}`}`);
process.exit(failed === 0 ? 0 : 1);
})();
