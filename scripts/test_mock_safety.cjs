#!/usr/bin/env node
/**
 * MOCK-SAFETY (MOCK-SAFETY-1, migration 160; owner 2026-12-06) — offline gate (no network, no DB).
 * One "mock is buildable" check, one publish path, a start never builds, totals from the sections, 0 stays 0.
 *   S-1 storedNumber: 0 / "0" stay 0; only null / undefined / "" take the default
 *   S-2 the 0-negative fixture: a section stored with negative_mark 0 plans negativeMark 0 (a 0.25 section keeps 0.25)
 *   S-3 totals come from the plan's sections (questions = Σ required, marks = Σ required × marks)
 *   S-4 shortMessage names each short section with "needs N, has M published"; nothing short → null; the database's
 *       MOCK_SHORT error reads as the same sentence
 *   S-5 no `negative… || 0.x` fallback anywhere in app / lib / services / components (0 would become 0.x)
 *   P-1 the start: the lazy builder is gone, and isStartable runs BEFORE the new attempt's insert
 *   P-2 the instructions page: availability from isStartable; Start hidden with a clear message when not startable
 *   P-3 createMockTestAction: requires a pattern of the exam, totals from the plan, inserts a DRAFT (never published)
 *   P-4 the bulk importer inserts a DRAFT with planned totals; an existing mock's update writes no status / totals
 *   P-5 the admin toggle publishes only through MockReadinessService.publish
 *   P-6 the daily mock day / program / toggle publish only through MockReadinessService.publish
 *   P-7 writers: only the current-affairs quiz and the (dynamic) adaptive session insert mock_sections / mock_questions
 *       from app code; nothing else sets a mock_tests row to 'published' except the CA quiz (it builds first; the
 *       trigger re-checks)
 *   D-1 migration 160: the builder locks the mock row (FOR UPDATE OF m)
 *   D-2 migration 160: every section is checked and MOCK_SHORT raised BEFORE the first insert; inserted rows are
 *       re-counted (ROW_COUNT = required)
 *   D-3 migration 160: the eligible rule (current PUBLISHED version, servable key, question published, the exam's own,
 *       the section's root subject) in the counter and in the builder's pick
 *   D-4 migration 160: the negative mark is copied as stored (no COALESCE / fallback)
 *   D-5 migration 160: the publish trigger (static mock → complete) and the exam backstop (QF_EXAM_MISMATCH_IN_TEST,
 *       CA quiz template exempt); the publish audit only on a real status change
 *   D-6 migration 160: anon / authenticated revoked, service_role granted, for every new function
 *   D-7 the rollback restores the 087 guard (md5 pinned) and drops the trigger
 *   D-8 DISPATCH-160-RED: the 5 SECURITY DEFINER functions of 160 are in scripts/secdef/allowlist.json — 4 B-service
 *       (no client grant) + the publish-guard trigger as B-trigger (no grant), all search_path public, pg_temp; max total
 *       135 / B-service 42 / B-trigger 18 with the MOCK-SAFETY-1 rule line; client counts unchanged
 *   G-1 registered in the CI offline list
 * Negative controls (the same checks on a broken copy — each must FAIL):
 *   N-1 storedNumber with `||` → S-1; the plan with the old `negative_mark || 0.5` → S-2
 *   N-2 the start without isStartable → P-1
 *   N-3 createMockTestAction inserting "published" → P-3
 *   N-4 the MOCK_SHORT raise moved after the inserts → D-2
 *   N-5 the row lock removed → D-1
 *   N-6 `|| 0.5` reintroduced on a negative mark → S-5
 *   N-7 the builder with COALESCE(negative_mark, 0.5) → D-4
 *   N-8 a stray mock_questions insert in another service → P-7
 *   N-9 allow-list: an entry missing / a client grant / wrong class / wrong search_path / max not raised / no rule line → D-8
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const F = {
  plan: 'lib/mocks/mock-plan.ts',
  readiness: 'services/mock-readiness.service.ts',
  assessment: 'services/assessment.service.ts',
  admin: 'services/admin.service.ts',
  actions: 'app/(site)/admin/actions.ts',
  page: 'app/(site)/mock-tests/[id]/page.tsx',
  bulk: 'lib/admin/bulk-importer.ts',
  mig: 'supabase/migrations/20261206000160_mock_safety_1.sql',
  rb: 'docs/database/rollback/160_rollback.sql',
  ci: '.github/workflows/ci-gates.yml',
  allow: 'scripts/secdef/allowlist.json',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));

let passed = 0;
let failed = 0;
const lines = [];
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  lines.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 600)}`}`);
};
const brk = (src, from, to) => { if (!src.includes(from)) throw new Error(`negative control did not change the source: ${from.slice(0, 80)}`); return src.replace(from, to); };

const transpile = (text, f) => ts.transpileModule(text, { fileName: f, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
let n = 0;
function loadPlan(text) {
  const f = path.join(ROOT, F.plan.replace(/\.ts$/, `.__ms${n++}.ts`));
  const m = new Module(f, module);
  m.filename = f;
  m.paths = Module._nodeModulePaths(path.dirname(f));
  m._compile(transpile(text, f), f);
  return m.exports;
}

// ---------- the source tree scan (app / lib / services / components) ----------
function walk(dir, out = []) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) walk(rel, out); }
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.d\.ts$/.test(e.name)) out.push(rel);
  }
  return out;
}
const TREE = Object.fromEntries(['app', 'lib', 'services', 'components'].flatMap((d) => walk(d)).map((f) => [f, read(f)]));

// ---------- the checks, as functions of the source ----------
const SEC = (id, neg) => ({ id, pattern_id: 'p', subject_id: `s-${id}`, section_name: id, num_questions: 2, marks_per_question: 2, negative_mark: neg, section_order: id === 'A' ? 1 : 2 });
function s1(text) {
  const { storedNumber: sn } = loadPlan(text);
  const r = [sn(0, 0.5), sn('0', 0.5), sn(null, 0.5), sn(undefined, 0.5), sn('', 0.5), sn('0.25', 0.5), sn('x', 2)];
  return { ok: JSON.stringify(r) === JSON.stringify([0, 0, 0.5, 0.5, 0.5, 0.25, 2]), detail: JSON.stringify(r) };
}
function s2(text) {
  const P = loadPlan(text);
  const plan = P.planMockSections({ pattern_id: 'p', test_type: 'full_length', description: '{}' }, 'qa-full', [SEC('A', 0), SEC('B', '0.25')]);
  return { ok: plan.length === 2 && plan[0].negativeMark === 0 && plan[1].negativeMark === 0.25, detail: JSON.stringify(plan.map((p) => p.negativeMark)) };
}
const NEG_FALLBACK = /negative[A-Za-z_]*\??\)?\s*(\|\||\?\?\s*\(?[^;]{0,40}\|\|)\s*0\.\d/;
function s5(tree) {
  const bad = [];
  for (const [f, s] of Object.entries(tree)) s.split('\n').forEach((l, i) => { if (NEG_FALLBACK.test(l)) bad.push(`${f}:${i + 1}`); });
  return { ok: bad.length === 0, detail: bad.join(', ') };
}
function fnBody(src, sig) {
  const i = src.indexOf(sig);
  if (i < 0) return '';
  const j = src.slice(i + sig.length).search(/\n {2}(static |public |private |async |\w+\()|\nexport /);
  return j < 0 ? src.slice(i) : src.slice(i, i + sig.length + j);
}
function p1(text) {
  const noLazy = !/ensureMockTestQuestions\s*\(/.test(text);
  const i = text.indexOf('MockReadinessService.isStartable(targetMockTestId, adminSb)');
  const ins = text.indexOf('.from("test_attempts")\n              .insert(');
  return { ok: noLazy && i > 0 && ins > 0 && i < ins && /if \(!\(await MockReadinessService\.isStartable\(targetMockTestId, adminSb\)\)\.ok\) return null;/.test(text), detail: `noLazy ${noLazy} check@${i} insert@${ins}` };
}
function p3(text) {
  const b = fnBody(text, 'export async function createMockTestAction(');
  const okDraft = /status: "draft"/.test(b) && !/status: "published"|status: isPublished|\? "published"/.test(b);
  const okPattern = /patternId/.test(b) && /if \(!categoryId \|\| !patternId\) return \{ error:/.test(b) && /patternExamId !== categoryId\) return \{ error:/.test(b);
  const okTotals = /planTotals\(/.test(b) && !/formData\.get\("totalQuestions"\)|formData\.get\("totalMarks"\)/.test(b);
  return { ok: b.length > 0 && okDraft && okPattern && okTotals, detail: `found ${b.length > 0} draft ${okDraft} pattern ${okPattern} totals ${okTotals}` };
}
function d1(sql) {
  const b = sql.slice(sql.indexOf('CREATE FUNCTION public.fn_mock_build('), sql.indexOf('CREATE FUNCTION public.fn_mock_publish'));
  return { ok: /WHERE m\.id = p_mock_test_id\s+FOR UPDATE OF m;/.test(b) };
}
function d2(sql) {
  const b = sql.slice(sql.indexOf('CREATE FUNCTION public.fn_mock_build('), sql.indexOf('CREATE FUNCTION public.fn_mock_publish'));
  const raise = b.indexOf("RAISE EXCEPTION 'MOCK_SHORT: %', v_short::text");
  const firstIns = b.indexOf('INSERT INTO public.mock_sections');
  const recount = /GET DIAGNOSTICS v_n = ROW_COUNT;\s+IF v_n <> v_req THEN\s+RAISE EXCEPTION 'MOCK_SHORT/.test(b);
  return { ok: raise > 0 && firstIns > 0 && raise < firstIns && recount, detail: `raise@${raise} insert@${firstIns} recount ${recount}` };
}
function d4(sql) {
  const b = sql.slice(sql.indexOf('CREATE FUNCTION public.fn_mock_build('), sql.indexOf('CREATE FUNCTION public.fn_mock_publish'));
  return { ok: /VALUES \(p_mock_test_id, v_ps\.subject_id, v_ps\.section_name, v_idx, v_req, v_ps\.marks_per_question, v_ps\.negative_mark\)/.test(b) && /SELECT p_mock_test_id, v_sec, e\.vid, v_q \+ e\.rn, v_ps\.marks_per_question, v_ps\.negative_mark/.test(b) && !/COALESCE\([^)]*negative_mark/i.test(b) };
}
const WRITER_OK = new Set(['services/current-affairs-daily-quiz.service.ts', 'services/adaptive/adaptive-session.service.ts']);
const D8_FNS = {
  'fn_mock_section_counts(p_exam_id uuid, p_subject_ids uuid[])': 'B-service',
  'fn_mock_build_state(p_mock_test_id uuid)': 'B-service',
  'fn_mock_build(p_mock_test_id uuid, p_plan jsonb)': 'B-service',
  'fn_mock_publish(p_mock_test_id uuid, p_plan jsonb, p_actor_id uuid, p_actor_email text)': 'B-service',
  'fn_mock_tests_publish_guard()': 'B-trigger',
};
function d8(allowText, mig) {
  let a;
  try { a = JSON.parse(allowText); } catch (e) { return { ok: false, detail: 'allow-list is not JSON' }; }
  const bad = [];
  for (const [sig, cls] of Object.entries(D8_FNS)) {
    const e = a.functions[sig];
    if (!e) { bad.push(`${sig} missing`); continue; }
    if (e.class !== cls) bad.push(`${sig} class ${e.class} ≠ ${cls}`);
    if (!Array.isArray(e.client) || e.client.length) bad.push(`${sig} has a client grant`);
    if (e.search_path !== 'public, pg_temp') bad.push(`${sig} search_path ${e.search_path}`);
    if (!/^MOCK-SAFETY-1 \(migration 160/.test(e.reason || '')) bad.push(`${sig} reason does not name MOCK-SAFETY-1 (migration 160)`);
    const name = sig.slice(0, sig.indexOf('('));
    const def = mig.slice(mig.indexOf(`CREATE FUNCTION public.${name}(`));
    const head = def.slice(0, def.indexOf('AS $'));
    if (!mig.includes('CREATE FUNCTION public.' + name + '(') || !head.includes('SECURITY DEFINER') || !head.includes("SET search_path TO 'public', 'pg_temp'")) bad.push(name + ': migration 160 does not create it SECURITY DEFINER with search_path public, pg_temp');
  }
  const want = { total: 135, 'B-service': 42, 'B-trigger': 18, client_executable_callable: 62, anon_or_public: 10, A: 62 };
  // + each LATER reviewed raise, each with its own rule line (QUESTION-SUBTOPIC-MAP 164: fn_question_subtopic_apply)
  const LATER = [[/^QUESTION-SUBTOPIC-MAP \(migration 164, owner Step 0 decisions 2026-12-09\): max total raised by exactly 1 and B-service by 1 for fn_question_subtopic_apply /, { total: 1, 'B-service': 1 }],
    // SECURITY-HARDENING (167): fn_qa_fixture_purge_questions
    [/^SECURITY-HARDENING \(migration 167, owner answers 2026-12-10\): max total raised by exactly 1 and B-service by 1 for fn_qa_fixture_purge_questions /, { total: 1, 'B-service': 1 }],
    // RBAC-FIX (178): 6 reviewed client entrypoints (authenticated, auth.uid() only) + 1 service-role read
    [/^RBAC-FIX 178 \(owner decisions 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md\): max total \/ client_executable_callable \/ A raised by exactly 6 for fn_is_owner, /, { total: 7, client_executable_callable: 6, A: 6, 'B-service': 1 }],
    // RBAC-FIX (179): +5 class A (fn_is_team + 4 *_self); 4 two-argument helpers A → B-service (G6); fn_has_permission anon
    [/^RBAC-FIX 179 \(owner GO 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md §4b\/§7\/§9\): max total raised by exactly 5 /, { total: 5, client_executable_callable: 1, anon_or_public: 1, A: 1, 'B-service': 4 }],
    // RBAC-RB (180): 2 reviewed Owner-only client reads (fn_team_overview, fn_team_find_account)
    [/^RBAC-RB 180 \(owner GO 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md §13\): max total \/ client_executable_callable \/ A raised by exactly 2 for fn_team_overview and fn_team_find_account /, { total: 2, client_executable_callable: 2, A: 2 }],
    // PRIVACY-1 (181): +3 class A (request / restore / status) and +1 B-service (the erase job)
    [/^PRIVACY-1 181 \(owner decision #123, mockup #127 approved 21 Dec 2026, docs\/legal\/ACCOUNT_DELETION_DESIGN_2\.md\): max total \/ client_executable_callable \/ A raised by exactly 3 /, { total: 4, client_executable_callable: 3, A: 3, 'B-service': 1 }],
    // PAY-1 P1 (182): +1 class A authenticated (fn_pro_quote), +1 B-trigger, +1 B-service while both order signatures are listed
    [/^PAY-1 P1 \(migration 182, owner change B 21 Dec 2026 pre-approved at most 3 new functions; owner 21 Dec: nothing for anon\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_pro_quote /, { total: 3, client_executable_callable: 1, A: 1, 'B-service': 1, 'B-trigger': 1 }],
    // PAY-1 P1 apply (182 applied): the 4-argument order entry removed → −1 total / B-service
    [/^PAY-1 P1 apply \(migration 182\): max total and B-service lowered by exactly 1 for the 4-argument fn_create_pro_order /, { total: -1, 'B-service': -1 }],
    // ONBOARD-1 Phase C (183): fn_save_study_plan, one reviewed client entrypoint (authenticated, auth.uid() only)
    [/^ONBOARD-1 Phase C \(migration 183, owner approval 2026-12-21\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_save_study_plan /, { total: 1, client_executable_callable: 1, A: 1 }],
    // OTP-ATTEMPT-LIMIT (186): fn_otp_attempt, service_role only (the e-mail code try counter)
    [/^OTP-ATTEMPT-LIMIT \(migration 186, owner 2026-12-25\): max total raised by exactly 1 and B-service by 1 for fn_otp_attempt /, { total: 1, 'B-service': 1 }],
    // SIGNED-IN-DEVICES (189): fn_my_sessions + fn_sign_out_session, two reviewed client entrypoints (authenticated, auth.uid() only)
    [/^SIGNED-IN-DEVICES \(migration 189, owner 2026-12-26\): max total \/ client_executable_callable \/ A raised by exactly 2 for fn_my_sessions and fn_sign_out_session /, { total: 2, client_executable_callable: 2, A: 2 }],
    // MOCK-RULES 2a (193): fn_set_free_limits_enabled, the owner-only Free limits switch (authenticated, fn_is_owner() only)
    [/^MOCK-RULES 2a \(migration 193, owner go 2026-12-27\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_set_free_limits_enabled /, { total: 1, client_executable_callable: 1, A: 1 }],
    // TOPIC-MASTERY-1 (197): fn_topic_status, the signed-in student's own per-topic status (authenticated, read-only)
    [/^TOPIC-MASTERY-1 \(migration 197, owner 2026-12-31\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_topic_status /, { total: 1, client_executable_callable: 1, A: 1 }]];
  for (const [re, d] of LATER) {
    if (!a.rules.some((r) => re.test(r))) bad.push(`a later raise's rule line is missing: ${re.source.slice(1, 40)}`);
    for (const [k, n] of Object.entries(d)) want[k] += n;
  }
  for (const [k, v] of Object.entries(want)) if (a.max[k] !== v) bad.push(`max.${k} ${a.max[k]} ≠ ${v}`);
  if (!a.rules.some((r) => /^MOCK-SAFETY-1 \(migration 160, owner GO 2026-12-06\): max total raised by exactly 5, B-service by 4 .*B-trigger by 1 /.test(r))) bad.push('the MOCK-SAFETY-1 rule line is missing');
  return { ok: bad.length === 0, detail: bad.join('; ') };
}

function p7(tree) {
  const bad = [];
  for (const [f, s] of Object.entries(tree)) {
    if (/from\(\s*['"]mock_(sections|questions)['"]\s*\)\s*\.(insert|upsert)\(/.test(s) && !WRITER_OK.has(f)) bad.push(`${f} writes mock_sections/mock_questions`);
    if (/from\(\s*['"]mock_tests['"]\s*\)\s*\.(update|insert|upsert)\(\s*\{[^}]{0,300}status:\s*['"]published['"]/.test(s) && f !== 'services/current-affairs-daily-quiz.service.ts') bad.push(`${f} publishes a mock directly`);
  }
  return { ok: bad.length === 0, detail: bad.join('; ') };
}

try {
  let r;
  r = s1(SRC.plan); check('S-1 storedNumber: 0 / "0" stay 0; only a missing value takes the default', r.ok, r.detail);
  r = s2(SRC.plan); check('S-2 0-negative fixture: a section stored with 0 plans 0 (0.25 stays 0.25)', r.ok, r.detail);
  {
    const P = loadPlan(SRC.plan);
    const plan = P.planMockSections({ pattern_id: 'p', test_type: 'full_length', description: '{}' }, 'qa-full', [{ ...SEC('A', 0), num_questions: 20, marks_per_question: 2 }, { ...SEC('B', 0.25), num_questions: 5, marks_per_question: '1.5' }]);
    const t = P.planTotals(plan);
    check('S-3 totals from the sections: 25 questions / 47.5 marks', t.questions === 25 && t.marks === 47.5, JSON.stringify(t));
    const msg = P.shortMessage([{ name: 'English', required: 20, eligible: 0, inBank: 7, short: 20 }, { name: 'Maths', required: 5, eligible: 5, inBank: 9, short: 0 }]);
    const none = P.shortMessage([{ name: 'Maths', required: 5, eligible: 5, inBank: 9, short: 0 }]);
    const db = P.shortFromDbError('MOCK_SHORT: [{"section": "English", "required": 20, "eligible": 0}]');
    check('S-4 the short message names the short section only; nothing short → null; the DB error reads the same', msg === 'Short of questions: English needs 20, has 0 published.' && none === null && db === msg && P.shortFromDbError('other error') === null, JSON.stringify([msg, none, db]));
  }
  r = s5(TREE); check('S-5 no negative-mark `|| 0.x` fallback in app / lib / services / components', r.ok, r.detail);

  r = p1(SRC.assessment); check('P-1 the start: no lazy builder; isStartable runs before the new attempt insert', r.ok, r.detail);
  check('P-2 the instructions page: availability from isStartable; Start replaced by a clear message', /availability: \{ startable: availability\.ok, message: availability\.message \}/.test(SRC.assessment) && /MockReadinessService\.isStartable\(String\(t\.id\), ad\)/.test(SRC.assessment) && /data-mock-unavailable/.test(SRC.page) && /availability\.startable/.test(SRC.page));
  r = p3(SRC.actions); check('P-3 createMockTestAction: a pattern required, totals from the plan, inserted as a DRAFT', r.ok, r.detail);
  {
    const ins = /status: "draft",[\s\S]{0,400}MockReadinessService\.plannedTotals\(newMock\.id, supabase\)/.test(SRC.bulk);
    const upd = !/\.update\(\{[^}]*(status|total_questions|total_marks)\s*:/.test(SRC.bulk.replace(/\.update\(\{ total_questions: totals\.questions, total_marks: totals\.marks \}\)/g, ''));
    check('P-4 the bulk importer: a new mock is a DRAFT with planned totals; an update writes no status / typed totals', ins && upd, `insert ${ins} update ${upd}`);
  }
  {
    const b = fnBody(SRC.actions, 'export async function toggleMockTestPublishAction(');
    check('P-5 the admin toggle publishes only through MockReadinessService.publish', /MockReadinessService\.publish\(mockTestId,/.test(b) && /MockReadinessService\.unpublish\(mockTestId\)/.test(b) && !/status: "published"/.test(b), b ? '' : 'toggleMockTestPublishAction not found');
  }
  {
    const day = fnBody(SRC.admin, 'static async saveAdminDailyMockDay(');
    const tog = fnBody(SRC.admin, 'static async toggleDailyMockDayStatus(');
    const ok = /MockReadinessService\.publish\(mockTestId, actor, sb\)/.test(day) && /MockReadinessService\.publish\(m\.id, actor, sb\)/.test(tog) && !/status: "published"/.test(day + tog) && /saveAdminDailyMockDay\([^)]*actor/.test(SRC.admin.slice(SRC.admin.indexOf('static async saveAdminDailyMockProgram(')));
    check('P-6 the daily mock day / program / toggle publish only through MockReadinessService.publish', ok, `day ${day.length} toggle ${tog.length}`);
  }
  r = p7(TREE); check('P-7 only the CA quiz and the adaptive session write mock_sections / mock_questions; only the CA quiz publishes directly', r.ok, r.detail);

  r = d1(SRC.mig); check('D-1 migration 160: the builder locks the mock row (FOR UPDATE OF m)', r.ok);
  r = d2(SRC.mig); check('D-2 migration 160: MOCK_SHORT before the first insert; inserted rows re-counted', r.ok, r.detail);
  {
    const elig = /JOIN public\.question_versions v ON v\.question_id = q\.id AND v\.is_current AND v\.lifecycle_status = 'PUBLISHED'/g;
    const cnt = (SRC.mig.match(elig) || []).length;
    const serv = (SRC.mig.match(/AND public\.fn_qf_version_is_servable\(v\.id\)/g) || []).length;
    const counts = SRC.mig.slice(SRC.mig.indexOf('CREATE FUNCTION public.fn_mock_section_counts'), SRC.mig.indexOf('CREATE FUNCTION public.fn_mock_build_state'));
    check('D-3 migration 160: one eligible rule in the counter and the pick (current PUBLISHED, servable, published, exam, root subject)', cnt === 2 && serv === 2 && /count\(DISTINCT q\.id\)/.test(counts) && /WHERE q\.exam_id = p_exam_id AND t\.root_subject_id = s\.sid AND q\.status = 'published'/.test(counts), `version joins ${cnt}, servable ${serv}`);
  }
  r = d4(SRC.mig); check('D-4 migration 160: the negative mark copied as stored (0 stays 0)', r.ok);
  check('D-5 migration 160: publish trigger + exam backstop (CA quiz exempt) + audit on a real status change', /CREATE TRIGGER trg_mock_tests_publish_guard\s+BEFORE INSERT OR UPDATE OF status ON public\.mock_tests/.test(SRC.mig) && /MOCK_NOT_BUILT/.test(SRC.mig) && /QF_EXAM_MISMATCH_IN_TEST/.test(SRC.mig) && /t\.slug <> 'ca-daily-quiz-template'/.test(SRC.mig) && /'MOCK_PUBLISH'/.test(SRC.mig) && /IF v_old IS DISTINCT FROM 'published' THEN[^\n]*\n\s+UPDATE public\.mock_tests SET status = 'published'[\s\S]{0,200}INSERT INTO public\.admin_audit_logs[\s\S]{0,400}END IF;\n\s+RETURN v_build;/.test(SRC.mig));
  {
    const fns = ['fn_mock_section_counts(uuid, uuid[])', 'fn_mock_build_state(uuid)', 'fn_mock_build(uuid, jsonb)', 'fn_mock_publish(uuid, jsonb, uuid, text)'];
    const miss = fns.filter((f) => !SRC.mig.includes(`REVOKE ALL ON FUNCTION public.${f} FROM PUBLIC, anon, authenticated;`) || !SRC.mig.includes(`GRANT EXECUTE ON FUNCTION public.${f} TO service_role;`));
    const sd = (SRC.mig.match(/SECURITY DEFINER/g) || []).length;
    check('D-6 migration 160: every new function revoked from anon / authenticated, granted to service_role', miss.length === 0 && sd >= 4 && /SET search_path/.test(SRC.mig), miss.join(', '));
  }
  check('D-7 the rollback drops the trigger and restores the 087 guard (md5 5bcfd117… pinned)', /DROP TRIGGER IF EXISTS trg_mock_tests_publish_guard ON public\.mock_tests/.test(SRC.rb) && /5bcfd1173e29c212a729564c57f3efa5/.test(SRC.rb) && !/QF_EXAM_MISMATCH_IN_TEST/.test(SRC.rb.replace(/--.*$/gm, '')));
  r = d8(SRC.allow, SRC.mig); check('D-8 the 5 SECURITY DEFINER functions of 160 allow-listed (4 B-service + 1 B-trigger, no client grant, public, pg_temp); max 135 / 42 / 18 + rule line', r.ok, r.detail);
  check('G-1 registered in the CI offline list', /q MOCK-SAFETY node scripts\/test_mock_safety\.cjs \|\| fail=1/.test(SRC.ci));

  // ---------- negative controls ----------
  const nc = (name, r) => check(`${name} (must fail)`, !r.ok, 'the broken copy still passed');
  const orPlan = brk(SRC.plan, '  if (v === null || v === undefined || v === "") return fallback;\n  const n = Number(v);\n  return Number.isFinite(n) ? n : fallback;', '  return Number(v) || fallback;');
  nc('N-1 storedNumber with `||` → S-1', s1(orPlan));
  nc('N-1b the plan with the old `negative_mark || 0.5` → the 0-negative fixture S-2', s2(brk(SRC.plan, 'negativeMark: storedNumber(ps.negative_mark, 0),', 'negativeMark: Number(ps.negative_mark || 0.5),')));
  nc('N-2 the start without isStartable → P-1', p1(brk(SRC.assessment, '        if (!(await MockReadinessService.isStartable(targetMockTestId, adminSb)).ok) return null;\n', '')));
  nc('N-3 createMockTestAction inserting "published" → P-3', p3(brk(SRC.actions, '    status: "draft",', '    status: "published",')));
  {
    const b0 = SRC.mig.indexOf('CREATE FUNCTION public.fn_mock_build(');
    const raise = "    IF jsonb_array_length(v_short) > 0 THEN\n        RAISE EXCEPTION 'MOCK_SHORT: %', v_short::text USING ERRCODE = 'P0001';\n    END IF;\n";
    let moved = brk(SRC.mig, raise, '');
    const anchor = '    -- totals come from the built sections, never from typed values';
    moved = brk(moved, anchor, raise + anchor);
    nc('N-4 the MOCK_SHORT raise moved after the inserts → D-2', d2(moved));
    if (b0 < 0) throw new Error('fn_mock_build not found');
  }
  nc('N-5 the row lock removed → D-1', d1(brk(SRC.mig, '       FOR UPDATE OF m;', '      ;')));
  nc('N-6 `|| 0.5` reintroduced on a negative mark → S-5', s5({ ...TREE, [F.admin]: brk(SRC.admin, 'negativeMark: storedNumber(s.negative_mark, 0.5), // 0 stays 0', 'negativeMark: Number(s.negative_mark || 0.5),') }));
  nc('N-7 the builder with COALESCE(negative_mark, 0.5) → D-4', d4(brk(SRC.mig, 'v_req, v_ps.marks_per_question, v_ps.negative_mark)', 'v_req, v_ps.marks_per_question, COALESCE(NULLIF(v_ps.negative_mark, 0), 0.5))')));
  nc('N-8 a stray mock_questions insert in another service → P-7', p7({ ...TREE, 'services/stray.service.ts': 'await sb.from("mock_questions").insert(rows);' }));
  {
    const A = SRC.allow;
    nc('N-9a allow-list entry missing → D-8', d8(JSON.stringify((() => { const j = JSON.parse(A); delete j.functions['fn_mock_build(p_mock_test_id uuid, p_plan jsonb)']; return j; })()), SRC.mig));
    nc('N-9b allow-list entry with a client grant → D-8', d8(JSON.stringify((() => { const j = JSON.parse(A); j.functions['fn_mock_publish(p_mock_test_id uuid, p_plan jsonb, p_actor_id uuid, p_actor_email text)'].client = ['authenticated']; return j; })()), SRC.mig));
    nc('N-9c the trigger function listed as B-service → D-8', d8(JSON.stringify((() => { const j = JSON.parse(A); j.functions['fn_mock_tests_publish_guard()'].class = 'B-service'; return j; })()), SRC.mig));
    nc('N-9d an entry with search_path "" → D-8', d8(JSON.stringify((() => { const j = JSON.parse(A); j.functions['fn_mock_section_counts(p_exam_id uuid, p_subject_ids uuid[])'].search_path = '""'; return j; })()), SRC.mig));
    nc('N-9e max total not raised (130) → D-8', d8(brk(A, '"total": 163', '"total": 130'), SRC.mig));
    nc('N-9f B-trigger not raised (17) → D-8', d8(brk(A, '"B-trigger": 19', '"B-trigger": 17'), SRC.mig));
    nc('N-9g the rule line removed → D-8', d8(brk(A, '"MOCK-SAFETY-1 (migration 160, owner GO 2026-12-06): max total raised by exactly 5', '"MOCK-SAFETY-1: max total raised by exactly 5'), SRC.mig));
    nc('N-9h migration 160 with an unpinned search_path → D-8', d8(A, SRC.mig.split("SET search_path TO 'public', 'pg_temp'").join("SET search_path TO 'public'")));
  }
} catch (e) {
  check('MOCK-SAFETY ran', false, e.stack);
}

for (const l of lines) console.log(l);
console.log(`\nMOCK-SAFETY: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
