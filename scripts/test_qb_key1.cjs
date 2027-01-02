/**
 * QB-KEY-1 Stage 2 — question validity guard (087), retired CA-4 fixtures (088), no fabricated answer keys.
 *
 * Offline:
 *   K-0  helper lib/questions/answer-key.ts: valid / NO_ANSWER / OPTION_COUNT / OPTION_KEYS / KEY_NOT_IN_OPTIONS /
 *        MULTIPLE_ANSWERS / KEY_INVALID; display mode (no options) checks the key only
 *   K-7s static: 087 = functions + one DEFERRABLE INITIALLY DEFERRED constraint trigger, owner-only grants, LF;
 *        rollback drops / restores; 088 = exactly the 8 fixture ids + audited reason; CA-4 suite archived, refuses
 *        to run, referenced by no gate
 *   K-11 grading (offline harness, stubbed DB): a keyless question is excluded from score AND max score, never marked
 *        incorrect, never negatively marked, never sent to the Mistake Vault; logged as a data error
 *   K-12 UI: no fabricated "A" / default key anywhere (app, services, components, lib); QuestionReviewCard renders
 *        "Answer key unavailable" + "Not scored" and marks no option when the key is missing; every fixed view
 *        handles a null key (static)
 *   K-13 admin archive action writes an audit row on archive / unarchive; an audit failure reverts the status
 * Live (couragelibrary-next, verified TLS; every write inside a rolled-back transaction; needs 087 + 088 applied):
 *   K-1  valid 4-option version → fn_publish_question_version succeeds; publishing v2 supersedes v1
 *   K-2/3/4/8  publish attempts via the publish RPC AND direct SQL (QF flag, commit-time check): 3 options, 5 options,
 *        no key, two keys, key not in options → all blocked; valid → allowed
 *   K-5  fn_transition_question_version → APPROVED with a full checklist is refused for a keyless version
 *   K-6  every published version of a live question is servable (QA fixture versions in scope); archiving a QA
 *        fixture question is not blocked (superseding: K-1)
 *   K-7  live grants: the 4 new functions owner-only; the 7 replaced functions keep their ACLs; P-9 shape
 *   K-9  published / pre-existing (SUPERSEDED) versions are immutable, proven on QA fixture versions: 7 edit attempts
 *        per version refused (QF_IMMUTABLE_VERSION, even with the lifecycle flag) and the versions / options / answers
 *        hash identical before and after; a DRAFT control edit is allowed (owner E3 replaces the real-row baseline)
 *   K-9b the published-immutable trigger functions hash-pinned and enabled; every PUBLISHED version has a valid key
 *        (QA fixture versions in scope)
 *   K-10 an ARCHIVED question (a QA fixture, archived through the admin action's path with its audit row) is never
 *        served: practice (service_role with student claims — the practice RPC is not client-callable since
 *        SECDEF-S2-2 / 090), battles' pool, drills (predicate) and mock assembly (guard, on a QA fixture mock: an
 *        archived and a keyless version refused, a published one allowed as the control)
 *   K-14 decision #54 invoker safety: as qa-student (role authenticated + JWT claims): the helpers are not callable
 *        directly (42501) and, since 090, neither is the practice RPC (42501); practice (manual + bookmarked + 4 modes,
 *        run as service_role with qa-student's claims; 2 with a pre-existing 42703), drill generate, battle room and the
 *        assembled mocks serve only valid-key published questions and do not error — all on QA fixture questions / a
 *        QA fixture mock built in ONE rolled-back transaction (each probe in its own savepoint); passage sets: K14_BAD
 * LIVE-REAL-ROW-WRITES (owner 2026-12-10, CONTENT-PURGE-1): no live check reads or writes a real question, version,
 * option, answer, mock, attempt or vault row any more — every one builds its own QA fixture rows (scripts/live/_qa-mock.cjs:
 * the permanent QA_FIXTURE topic of migration 166 on the QA exam; gate key QBKEY1) inside its rolled-back transaction.
 *
 * Run: node scripts/test_qb_key1.cjs [--offline]
 */
require('./db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const { safeBegin } = require('./db/live-safety.cjs'); // LIVE-LOCK-SWEEP: the one safe BEGIN (timeouts + rollback on stop)
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const OFFLINE = process.argv.includes('--offline');
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { const info = await fn(); passed++; console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`); } catch (e) { failed++; console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 1500)}`); }
}
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`])\/\/[^\n]*/g, '$1');

const M87 = 'supabase/migrations/20261017000087_qb_key1_question_validity_guard.sql';
const M88 = 'supabase/migrations/20261017000088_qb_key1_retire_ca4_fixtures.sql';
const RB87 = 'docs/database/rollback/087_rollback.sql';
const RB88 = 'docs/database/rollback/088_rollback.sql';
// the 8 CA-4 fixture ids retired by 088: K-7s (static, offline) still proves 088 lists exactly these. Live, they are only
// TOLERATED by K-9b (an invalid key on one of them, archived, is the known pre-087 state until CONTENT-PURGE-1 deletes them);
// no live check needs them to exist any more (K-10 / K-14 build their own archived QA fixture).
const FIXTURES = ['c6cbfdbf-def4-45a5-9ef6-4d0a24ab61cc', '234486ee-4485-49fe-8e7d-e2cab11b250b', '597c1c98-9a54-4662-95d1-430b18b8dc61', '1fdd3747-a113-4f63-8cef-49aa63ce1c32',
  'd00219c2-13be-47c7-8584-bf00bc187fd4', '3735364e-5993-4378-9d89-3b3347fe3bfe', '78bd0707-d8eb-4ef7-8c80-ef707df6e1cd', '94b30583-2969-493a-80bd-85e179fe1ab4'];
// the 087 precondition's keyless version (static K-7s); live only as an argument of a call that must be refused (42501)
const BAD_VERSION = 'bc0b7703-22a0-4234-933e-9db0029e59b8';
// RETIRED (owner E3, 2026-12-10): real-row baseline — K-9 compared the 113 pre-087 question_versions (created before
// 2026-10-12T11:24:49Z; immutable-column hash 56049b3694c7) and their question_options (ac7af53d81e7) / question_answers
// (06afec0c4af2) with a recorded hash. CONTENT-PURGE-1 deletes every question, so that baseline can only fail (0 of 113)
// or prove nothing. The RULE it protected — a published / pre-existing version can never change — is proven instead on
// QA fixture versions (K-9: every edit refused, the rows hash identical before and after). Same rule, no real rows.
// QA fixture questions (LIVE-REAL-ROW-WRITES): the stem tag of every question this gate imports (unique per gate)
const TAG = 'QBKEY1-LRW';
// K-9b: the published-immutable trigger functions — md5(pg_get_functiondef) prefixes. 063 definitions until migration 167
// (SECURITY-HARDENING, owner answer 3) is applied; 167 re-creates them with ONE anchored DELETE exemption (setting
// app.qa_fixture_purge = 'on' AND fn_qa_fixture_question_purgeable re-checks the row's question) — its rollback restores
// the 063 text byte-exactly. Which pair applies: the purge function's presence (167 creates both in one transaction).
const IMMUTABLE_FN_HASH_063 = { child: 'bf756826dfd4', version: '68ce8e657c53' };
const IMMUTABLE_FN_HASH_167 = { child: '653f8d43bf6d', version: 'd0ed49f682fd' };

// ---------------------------------------------------------------- TS loader with stubs
function loadTs(rel, stubs = {}) {
  const file = path.join(ROOT, rel);
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const m = new Module(file);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  const req = (id) => {
    if (stubs[id]) return stubs[id];
    // UI-3: a CSS Module (the answer player's answer.module.css) → its class names (key = class)
    if (id.endsWith('.css')) return { __esModule: true, default: new Proxy({}, { get: (_, k) => String(k) }) };
    if (id.startsWith('./') || id.startsWith('../') || id.startsWith('@/')) {
      const t = id.startsWith('@/') ? id.slice(2) : path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
      const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
      if (cand) return loadTs(cand, stubs);
      if (id.startsWith('@/')) return new Proxy({}, { get: () => new Proxy(function () {}, { get: () => () => ({}), apply: () => ({}) }) });
    }
    return m.require(id);
  };
  new Function('module', 'exports', 'require', 'process', js)(m, m.exports, req, process);
  return m.exports;
}
const React = require('react');

/** chainable Supabase mock: records inserts / updates; resolves per table */
function supaMock(results) {
  const writes = [];
  const from = (table) => {
    let op = 'select';
    let payload = null;
    const b = new Proxy({}, {
      get(_, prop) {
        if (prop === 'then') {
          const res = op === 'insert' ? { data: { id: `new-${table}` }, error: (results.errors || {})[`${table}:insert`] || null }
            : op === 'update' ? { data: null, error: (results.errors || {})[`${table}:update`] || null }
            : results[table] || { data: [], error: null };
          return (ok, ko) => Promise.resolve(res).then(ok, ko);
        }
        return (...args) => {
          if (prop === 'insert' || prop === 'update') { op = prop; payload = args[0]; writes.push({ table, op, payload }); }
          return b;
        };
      },
    });
    return b;
  };
  return { writes, from, rpc: async () => ({ data: null, error: null }) };
}

(async () => {
  console.log('QB-KEY-1 Stage 2');

  await test('K-0 answer-key helper mirrors the DB rule (and never invents a key)', async () => {
    const H = loadTs('lib/questions/answer-key.ts');
    const opts = (keys) => keys.map((k) => ({ option_key: k }));
    const four = opts(['A', 'B', 'C', 'D']);
    assert(H.validAnswerKey({ correct_option_key: 'B' }, four) === 'B', 'valid');
    assert(H.validAnswerKey([{ correct_option_key: 'C' }], four) === 'C', 'embed array');
    const cases = [
      [null, four, 'NO_ANSWER'], [[], four, 'NO_ANSWER'], [[{ correct_option_key: 'A' }, { correct_option_key: 'B' }], four, 'MULTIPLE_ANSWERS'],
      [{ correct_option_key: 'E' }, four, 'KEY_INVALID'], [{ correct_option_key: 'B' }, opts(['A', 'B', 'C']), 'OPTION_COUNT'],
      [{ correct_option_key: 'B' }, opts(['A', 'B', 'C', 'D', 'A']), 'OPTION_COUNT'], [{ correct_option_key: 'B' }, opts(['A', 'B', 'B', 'D']), 'OPTION_KEYS'],
    ];
    for (const [a, o, want] of cases) assert(H.answerKeyProblem(a, o) === want, `${JSON.stringify(a)} → ${H.answerKeyProblem(a, o)} (want ${want})`);
    assert(H.validAnswerKey(null) === null && H.validAnswerKey({ correct_option_key: 'D' }) === 'D', 'display mode');
    assert(H.ANSWER_KEY_UNAVAILABLE === 'Answer key unavailable', 'notice text');
    return `${cases.length + 3} cases`;
  });

  await test('K-7s static: 087 functions + deferred constraint trigger, owner-only, LF; 088 fixed list + audit; rollbacks', async () => {
    const m87 = read(M87);
    for (const f of [M87, M88, RB87, RB88]) assert(!read(f).includes('\r'), `${f} has CR`);
    assert(/CREATE CONSTRAINT TRIGGER trg_qf_version_publishable\s+AFTER INSERT OR UPDATE OF lifecycle_status, is_current ON public\.question_versions\s+DEFERRABLE INITIALLY DEFERRED/.test(m87), 'deferred constraint trigger');
    assert(/WHEN \(NEW\.lifecycle_status = 'PUBLISHED' OR NEW\.is_current\)/.test(m87), 'trigger WHEN');
    for (const fn of ['fn_qf_version_key_problem(uuid)', 'fn_qf_version_is_servable(uuid)', 'fn_qf_assert_version_publishable(uuid)', 'fn_qf_version_publishable_trg()']) {
      assert(m87.includes(`REVOKE ALL ON FUNCTION public.${fn} FROM PUBLIC, anon, authenticated;`), `${fn} not owner-only`);
    }
    assert(!/GRANT EXECUTE/.test(m87), '087 grants EXECUTE');
    assert((m87.match(/AND public\.fn_qf_version_is_servable\(qv\.id\)/g) || []).length === 7, 'practice: 7 branches');
    assert((m87.match(/public\.fn_qf_version_is_servable\(sv\.id\)/g) || []).length === 4, 'battles: 4 pools');
    assert(/QF_INVALID_KEY_IN_TEST/.test(m87) && /QF_ARCHIVED_QUESTION_IN_TEST/.test(m87), 'mock assembly guard');
    assert((m87.match(/PERFORM public\.fn_qf_assert_version_publishable\(p_version_id\);/g) || []).length === 2, 'publish + approve asserts');
    assert(/QB_KEY1_PRECHECK_FAILED/.test(m87) && m87.includes(BAD_VERSION), '087 precondition');
    const rb87 = read(RB87);
    assert(/DROP TRIGGER trg_qf_version_publishable ON public\.question_versions;/.test(rb87) && (rb87.match(/CREATE OR REPLACE FUNCTION/g) || []).length === 7 && (rb87.match(/DROP FUNCTION/g) || []).length === 4, 'rollback 087');
    const m88 = read(M88);
    for (const id of FIXTURES) assert(m88.includes(`'${id}'`), `088 missing ${id}`);
    assert((m88.match(/'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'/g) || []).length === 8, '088: exactly 8 ids');
    assert(/QUESTION_ARCHIVE/.test(m88) && /QB-KEY-1: CA-4 test fixture retired/.test(m88) && /system:migration/.test(m88), '088 audit');
    assert(!/UPDATE public\.question_(versions|options|answers)|DELETE FROM/i.test(m88.replace(/--[^\n]*/g, '')), '088 touches versions / deletes');
    assert(/QUESTION_UNARCHIVE/.test(read(RB88)), 'rollback 088 audited');
    // CA-4 suite archived and never runnable from gates
    assert(!fs.existsSync(path.join(ROOT, 'scripts/test_ca4_forensic_suite.cjs')) && fs.existsSync(path.join(ROOT, 'scripts/archive/ca4/test_ca4_forensic_suite.cjs')), 'CA-4 suite not archived');
    assert(/^\/\/ ARCHIVED[\s\S]{0,400}process\.exit\(1\);/.test(read('scripts/archive/ca4/test_ca4_forensic_suite.cjs')), 'CA-4 suite has no refusal guard');
    assert(!/test_ca4_forensic_suite/.test(read('docs/testing/PERMANENT_GATES.md') + read('package.json')), 'CA-4 suite referenced by a gate');
    return 'static';
  });

  await test('K-11 grading: a keyless question is excluded from score + max, never incorrect / negative / vaulted', async () => {
    const vault = [];
    const awards = [];
    const mock = supaMock({
      test_attempts: { data: { id: 'att1', mock_test_id: 'mt1', user_id: 'u1', started_at: new Date(Date.now() - 600000).toISOString(), status: 'in_progress' }, error: null },
      mock_tests: { data: { id: 'mt1', total_questions: 3, total_marks: 6, mock_templates: { id: 't1', title: 'T', test_type: 'FULL_MOCK' } }, error: null },
      mock_sections: { data: [{ id: 's1', marks_per_question: 2, negative_mark: 0.5 }], error: null },
      mock_questions: { data: [
        { id: 'mq1', mock_section_id: 's1', question_version_id: 'v1', marks: 2, negative_mark: 0.5, question_versions: { id: 'v1', question_id: 'q1', question_answers: { correct_option_key: 'A' }, question_options: ['A', 'B', 'C', 'D'].map((k) => ({ id: `o1${k}`, option_key: k })) } },
        { id: 'mq2', mock_section_id: 's1', question_version_id: 'v2', marks: 2, negative_mark: 0.5, question_versions: { id: 'v2', question_id: 'q2', question_answers: { correct_option_key: 'C' }, question_options: ['A', 'B', 'C', 'D'].map((k) => ({ id: `o2${k}`, option_key: k })) } },
        { id: 'mq3', mock_section_id: 's1', question_version_id: 'v3', marks: 2, negative_mark: 0.5, question_versions: { id: 'v3', question_id: 'q3', question_answers: null, question_options: [] } },
      ], error: null },
      attempt_answers: { data: [
        { id: 'aa1', mock_question_id: 'mq1', selected_option_key: 'A', time_spent_seconds: 10 },
        { id: 'aa2', mock_question_id: 'mq2', selected_option_key: 'B', time_spent_seconds: 10 },
        { id: 'aa3', mock_question_id: 'mq3', selected_option_key: 'B', time_spent_seconds: 10 },
      ], error: null },
    });
    const stubs = {
      '@/lib/supabase/server': { createAdminServerSupabaseClient: () => mock, createServerSupabaseClient: async () => mock },
      'next/cache': { revalidatePath() {} },
      'server-only': {}, // SECURITY-HARDENING 167: assessment.service imports lib/qa/fixture-mock-access (server-only)
      '@/services/mistake.service': { MistakeService: { recordExamMistakes: async (x) => { vault.push(...x.mistakes); return { success: true }; } } },
      '@/services/gamification.service': { GamificationService: new Proxy({}, { get: () => async (x) => { awards.push(x); return { success: true }; } }) },
      '@/services/premium-entitlement.service': { PremiumEntitlementService: new Proxy({}, { get: () => async () => ({}) }) },
      '@/services/content.service': { ContentService: new Proxy({}, { get: () => async () => new Map() }) },
      // USERNAME-1: the leaderboard label resolver (server-only; not part of grading)
      '@/lib/profile/public-identity': { resolvePublicIdentities: async () => new Map(), identityOf: () => ({ label: 'Member', isTeam: false }) },
      // PAY-1 B2b: the access policy (server-only; grading does not depend on it)
      '@/lib/access/policy': { canAccess: async () => true },
    };
    const warn = console.warn;
    const warned = [];
    console.warn = (...a) => warned.push(a.join(' '));
    let r;
    try {
      const { AssessmentService } = loadTs('services/assessment.service.ts', stubs);
      r = await AssessmentService.submitTestAttempt('att1', 'u1');
    } finally { console.warn = warn; }
    assert(r && r.success, `submit failed: ${JSON.stringify(r)}`);
    const result = mock.writes.find((w) => w.table === 'test_results' && w.op === 'insert').payload;
    assert(result.max_score === 4 && result.total_questions === 2, `max ${result.max_score} / total ${result.total_questions} (want 4 / 2)`);
    assert(result.total_score === 1.5 && result.correct_count === 1 && result.incorrect_count === 1 && result.attempted_count === 2 && result.unanswered_count === 0, `score row ${JSON.stringify(result)}`);
    const graded = mock.writes.filter((w) => w.table === 'attempt_answers' && w.op === 'update').map((w) => w.payload);
    // 3 answers, only the 2 keyed questions are graded: the keyless answer gets no is_correct / evaluated_marks at all
    assert(graded.length === 2 && graded.filter((g) => g.is_correct === true && g.evaluated_marks === 2).length === 1 && graded.filter((g) => g.is_correct === false && g.evaluated_marks === -0.5).length === 1, `graded rows ${JSON.stringify(graded)}`);
    assert(vault.length === 1 && vault[0].questionId === 'q2', `vault ${JSON.stringify(vault)}`);
    const sec = mock.writes.find((w) => w.table === 'section_results').payload;
    assert(sec.total_questions === 2 && sec.max_section_score === 4, `section ${JSON.stringify(sec)}`);
    assert(warned.some((w) => /DATA_ERROR/.test(w) && /v3/.test(w) && !/@|u1/.test(w)), 'data error not logged (or contains user data)');
    return 'score 1.5 / max 4 (keyless excluded); vault 1; data error logged';
  });

  await test('K-12 UI: no fabricated default key anywhere; review card shows "Answer key unavailable"; all views null-safe', async () => {
    const hits = [];
    let scanned = 0;
    const walk = (dir) => {
      for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) { if (!['node_modules', '.next', 'design-system'].includes(e.name)) walk(rel); continue; }
        if (!/\.(ts|tsx)$/.test(e.name)) continue;
        scanned++;
        const s = stripComments(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
        s.split('\n').forEach((l, i) => { if (/(\|\||\?\?)\s*["'][A-D]["']/.test(l)) hits.push(`${rel}:${i + 1}`); });
      }
    };
    ['app', 'services', 'components', 'lib'].forEach(walk);
    assert(scanned >= 300, `files scanned ${scanned} (min 300)`); // GATE-HYGIENE-1
    assert(hits.length === 0, `default key fallback: ${hits.join(', ')}`);
    for (const f of ['services/assessment.service.ts', 'services/live-test-result.service.ts', 'services/admin.service.ts', 'services/mistake.service.ts']) {
      assert(/validAnswerKey\(/.test(read(f)), `${f} does not use the shared helper`);
    }
    assert(/correctOption !== null && opt\.key === q\.correctOption/.test(read('components/live-test/live-test-result-client.tsx')) && /AnswerKeyUnavailableNotice/.test(read('components/live-test/live-test-result-client.tsx')), 'live-test view');
    assert(/correctOptionKey !== null && opt\.key === activeReport\.correctOptionKey/.test(read('components/admin/admin-question-reports-manager.tsx')) && /AnswerKeyUnavailableNotice/.test(read('components/admin/admin-question-reports-manager.tsx')), 'admin reports view');
    assert(/correctOptionKey !== null && opt\.key === mistake\.correctOptionKey/.test(read('app/(site)/mistakes/[id]/page.tsx')) && /AnswerKeyUnavailableNotice/.test(read('app/(site)/mistakes/[id]/page.tsx')), 'mistake view');
    assert(/setEditCorrectAnswer\(q\.correctOptionKey \?\? ""\)/.test(read('components/admin/admin-question-manager.tsx')), 'admin edit form default');
    assert(/useState\(detail\.correctKey \?\? ""\)/.test(read('components/admin/questions/review-queue.tsx')), 'review form default'); // ADMIN-UX-11: the draft editor moved to Questions › Review (same rule)
    // render the mock review card
    const { renderToStaticMarkup } = require('react-dom/server');
    const stubs = {
      'next/link': { __esModule: true, default: ({ href, children, ...p }) => React.createElement('a', { href: String(href), ...p }, children) },
      // F2: the card's "Report this question" control (server action) is covered by scripts/test_f2_practice.cjs
      '@/components/practice/report-question-button': { ReportQuestionButton: () => null },
      '@/components/memory-lock/add-to-memory-lock-button': { AddToMemoryLockButton: () => null },
    };
    // UI-3 (owner D5/D6, 1 Jan 2027; re-pointed, rule kept): the mock review is ResultReview on the ONE answer player
    const { ResultReview } = loadTs('components/assessment/result-review.tsx', stubs);
    const base = { questionOrder: 1, mockQuestionId: 'm1', questionId: null, sectionName: 'S', questionText: 'Q?', questionImageUrl: null, options: ['A', 'B', 'C', 'D'].map((k) => ({ key: k, text: `opt ${k}` })), selectedOption: 'B', isCorrect: false, marks: 1, marksAwarded: 0, explanation: null, topicName: null, topicSlug: null, isMarked: false, correction: null };
    const card = (q) => renderToStaticMarkup(React.createElement(ResultReview, { questions: [q], passages: {}, memoryLockEnabled: false, initialFilter: 'all', initialQ: 1 }));
    const none = card({ ...base, correctOption: null });
    assert(none.includes('Answer key unavailable') && none.includes('Not scored'), 'notice / not-scored badge missing');
    // RESULT-UX-1 (re-pointed, rule kept): "marked" = the option's state + its text label, not a colour class
    assert(!/data-option="correct"|data-option="your-wrong"|data-label="correct-answer"|>Correct</.test(none), 'an option is marked correct / wrong without a key');
    const keyed = card({ ...base, correctOption: 'C' });
    assert(!keyed.includes('Answer key unavailable') && /data-option="correct"/.test(keyed) && /data-label="correct-answer"[^>]*>(<svg[\s\S]*?<\/svg>)?Correct</.test(keyed) && /data-option="your-wrong"/.test(keyed), 'valid key no longer marked');
    return 'no fallbacks; card + 5 views';
  });

  await test('K-13 admin archive action writes an audit row; an audit failure reverts the status', async () => {
    const run = async (auditError) => {
      const mock = supaMock({ errors: auditError ? { 'admin_audit_logs:insert': { code: 'XX000', message: 'audit down' } } : {} });
      const stubs = {
        '@/lib/supabase/server': { createAdminServerSupabaseClient: () => mock, createServerSupabaseClient: async () => mock },
        // RBAC-FIX R-A: the guard answers an AdminContext (no role; can(key)); access.ts is server-only (stubbed offline)
        'server-only': {},
        '@/lib/auth/require-admin': { guardAdminAction: async (o) => (o && o.permission === 'questions.edit' ? { ok: true, userId: 'admin-1', userEmail: 'qa-admin@courage-library.test', isOwner: false, roleNames: ['Admin'], permissions: ['questions.edit'], can: (k) => k === 'questions.edit' } : { ok: false, error: 'FORBIDDEN' }), dbFailure: (ctx) => ({ error: `db ${ctx}` }), sanitizeActionResult: (_, r) => r, actionFailure: (c, m) => ({ ok: false, error: c, message: m }) },
        'next/cache': { revalidatePath() {} },
      };
      const actions = loadTs('app/(site)/admin/actions.ts', stubs);
      const r = await actions.toggleQuestionStatusAction('q-1', 'published');
      return { r, writes: mock.writes };
    };
    const ok = await run(false);
    const audit = ok.writes.find((w) => w.table === 'admin_audit_logs');
    assert(ok.r.success && audit && audit.payload.action_type === 'QUESTION_ARCHIVE' && audit.payload.target_id === 'q-1' && audit.payload.actor_id === 'admin-1', `archive: ${JSON.stringify(ok)}`);
    assert(audit.payload.old_value.status === 'published' && audit.payload.new_value.status === 'archived', 'audit values');
    const bad = await run(true);
    const updates = bad.writes.filter((w) => w.table === 'questions' && w.op === 'update').map((w) => w.payload.status);
    assert(!bad.r.success && updates.join(',') === 'archived,published', `audit failure must revert: ${JSON.stringify(updates)}`);
    return 'audited; reverted on audit failure';
  });

  if (OFFLINE) { console.log('  SKIP  live K-1 … K-10, K-14 (--offline)'); return finish(); }

  // ---------------------------------------------------------------- live (rolled back)
  const { Client } = require('pg');
  const { dbTarget } = require('./db/_db-env.cjs');
  const c = new Client({ ...dbTarget().pg, port: 6543 });
  c.on('error', () => {});
  await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  // LIVE-REAL-ROW-WRITES: QA fixture questions / mocks (scripts/live/_qa-mock.cjs). The helper caches a gate's cycle /
  // pattern / template per q FUNCTION, so every rolled-back transaction that builds a mock gets a FRESH q (txq()):
  // a cached row from an earlier, rolled-back transaction would no longer exist.
  const { qaBankTopic, qaBankQuestions, qaFixtureMockWithQuestions } = require('./live/_qa-mock.cjs');
  const txq = () => async (s, p) => (await c.query(s, p)).rows;
  const ro = async (fn) => { await safeBegin(c, { readOnly: true }); try { return await fn(); } finally { await c.query('ROLLBACK'); } };
  const QID = '11111111-1111-4111-8111-00000000b087';
  const V1 = '22222222-2222-4222-8222-00000000b087';
  const V2 = '22222222-2222-4222-8222-00000000b088';
  let topic;
  let admin;
  let qaExam = null; // EXAM-QUESTION-LINK-1 (158): the fixture question's ONE exam (the QA exam) once questions.exam_id exists
  try {
    ({ topic, admin, qaExam } = await ro(async () => ({
      // LIVE-REAL-ROW-WRITES: the permanent QA fixture topic (166), never the topic of a real question
      topic: await qaBankTopic(q),
      admin: (await q(`SELECT id FROM auth.users WHERE email = 'qa-admin@courage-library.test'`))[0].id,
      qaExam: (await q(`SELECT exists (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'questions' AND column_name = 'exam_id') has`))[0].has
        ? (await q(`SELECT id FROM public.exams WHERE slug = 'qa-syllabus-test'`))[0].id : null,
    })));
    /** the fixture question row (with the QA exam after 158) */
    const insertQuestion = () => (qaExam
      ? { sql: `INSERT INTO public.questions (id, canonical_topic_id, status, exam_id) VALUES ($1, $2, 'draft', $3)`, params: [QID, topic, qaExam] }
      : { sql: `INSERT INTO public.questions (id, canonical_topic_id, status) VALUES ($1, $2, 'draft')`, params: [QID, topic] });
    /** runs fn inside one transaction that is always rolled back; savepoint per probe */
    const rolledBack = async (fn) => {
      await safeBegin(c);
      try { return await fn(); } finally { await c.query('ROLLBACK'); }
    };
    const attempt = async (steps) => {
      await c.query('SAVEPOINT k');
      try { for (const s of steps) await c.query(s.sql || s, s.params || []); await c.query('SET CONSTRAINTS ALL IMMEDIATE'); await c.query('RELEASE SAVEPOINT k'); return null; }
      catch (e) { await c.query('ROLLBACK TO SAVEPOINT k'); return e; }
    };
    const draft = (vid, vn, opts, keys) => [
      ...(vn === 1 ? [insertQuestion()] : []),
      { sql: `INSERT INTO public.question_versions (id, question_id, version_number, question_text, difficulty, language, options_type, lifecycle_status, is_current) VALUES ($1, $2, $3, $4, 'easy', 'en', 'text', 'DRAFT', false)`, params: [vid, QID, vn, `QB-KEY-1 test stem v${vn}`] },
      ...opts.map((k, i) => ({ sql: `INSERT INTO public.question_options (question_version_id, option_key, option_text, order_index) VALUES ($1, $2, $3, $4)`, params: [vid, k, `test option ${k} ${i}`, i + 1] })),
      ...keys.map((k) => ({ sql: `INSERT INTO public.question_answers (question_version_id, correct_option_key, explanation_md) VALUES ($1, $2, 'test')`, params: [vid, k] })),
    ];
    const approve = (vid) => [`SELECT set_config('app.qf_lifecycle_write', 'on', true)`, { sql: `UPDATE public.question_versions SET lifecycle_status = 'APPROVED' WHERE id = $1`, params: [vid] }, `SELECT set_config('app.qf_lifecycle_write', 'off', true)`];
    const publishRpc = (vid) => [{ sql: `SELECT public.fn_publish_question_version($1, $2)`, params: [vid, admin] }];
    const publishSql = (vid) => [`SELECT set_config('app.qf_lifecycle_write', 'on', true)`, { sql: `UPDATE public.question_versions SET lifecycle_status = 'PUBLISHED', is_current = true, published_at = now() WHERE id = $1`, params: [vid] }];
    /** archives a QA fixture question the way the admin action does (toggleQuestionStatusAction, offline K-13): the
     *  service-role client updates questions.status and writes the QUESTION_ARCHIVE audit row. Inside the caller's
     *  rolled-back transaction. Returns the audit rows for that question (exactly the one just written). */
    const archiveViaAdminAction = async (questionId) => {
      await c.query('SAVEPOINT arch');
      await c.query('SET LOCAL ROLE service_role');
      const u = await c.query(`UPDATE public.questions SET status = 'archived' WHERE id = $1 AND status = 'published'`, [questionId]);
      await c.query(`INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value, reason)
          VALUES ($1, 'qa-admin@courage-library.test', 'QUESTION_ARCHIVE', 'question', $2, '{"status":"published"}'::jsonb, '{"status":"archived"}'::jsonb, NULL)`, [admin, questionId]);
      await c.query('RESET ROLE');
      await c.query('RELEASE SAVEPOINT arch');
      assert(u.rowCount === 1, `archive: ${u.rowCount} question row(s) updated (want 1)`);
      return q(`SELECT actor_id::text actor, old_value->>'status' was, new_value->>'status' now FROM public.admin_audit_logs
          WHERE action_type = 'QUESTION_ARCHIVE' AND target_entity = 'question' AND target_id = $1`, [questionId]);
    };
    /** one mock_questions row into a QA fixture mock's section */
    const mockInsert = (mock, vid, order) => ({ sql: `INSERT INTO public.mock_questions (mock_test_id, mock_section_id, question_version_id, question_order, marks, negative_mark) VALUES ($1, $2, $3, $4, 1, 0)`, params: [mock.mockId, mock.sections[0].id, vid, order] });

    await test('K-1 valid 4-option version publishes through fn_publish_question_version; v2 supersedes v1', async () => rolledBack(async () => {
      let e = await attempt([...draft(V1, 1, ['A', 'B', 'C', 'D'], ['B']), ...approve(V1), ...publishRpc(V1)]);
      assert(!e, `v1 publish: ${e && e.message}`);
      e = await attempt([...draft(V2, 2, ['A', 'B', 'C', 'D'], ['D']), ...approve(V2), ...publishRpc(V2)]);
      assert(!e, `v2 publish: ${e && e.message}`);
      const v = await q(`SELECT id, lifecycle_status, is_current FROM public.question_versions WHERE question_id = $1 ORDER BY version_number`, [QID]);
      assert(v[0].lifecycle_status === 'SUPERSEDED' && !v[0].is_current && v[1].lifecycle_status === 'PUBLISHED' && v[1].is_current, JSON.stringify(v));
      return 'published; superseded';
    }));

    await test('K-2/3/4/8 invalid versions blocked via the publish RPC AND direct SQL (commit-time); valid allowed', async () => rolledBack(async () => {
      const matrix = [
        ['3 options', ['A', 'B', 'C'], ['B'], /QF_KEY_INVALID: OPTION_COUNT/],
        ['5 options', ['A', 'B', 'C', 'D', 'A'], ['B'], /uq_question_options_key|duplicate key|question_options_option_key_check/],
        ['no key', ['A', 'B', 'C', 'D'], [], /QF_KEY_INVALID: NO_ANSWER/],
        ['two keys', ['A', 'B', 'C', 'D'], ['A', 'B'], /question_answers_pkey|duplicate key/],
        ['key not in options', ['A', 'B', 'C'], ['D'], /QF_KEY_INVALID/],
      ];
      const out = [];
      for (const [name, opts, keys, re] of matrix) {
        for (const [pathName, publish] of [['publish RPC', (v) => [...approve(v), ...publishRpc(v)]], ['direct SQL', publishSql]]) {
          const e = await attempt([...draft(V1, 1, opts, keys), ...publish(V1)]);
          assert(e && re.test(e.message), `${name} via ${pathName}: ${e ? e.message.slice(0, 120) : 'ALLOWED'}`);
          out.push(`${name}/${pathName}`);
        }
      }
      for (const [pathName, publish] of [['publish RPC', (v) => [...approve(v), ...publishRpc(v)]], ['direct SQL', publishSql]]) {
        // an allowed publish is undone before the next path, so each path starts from the same empty state
        await c.query('SAVEPOINT valid');
        const e = await attempt([...draft(V1, 1, ['A', 'B', 'C', 'D'], ['C']), ...publish(V1)]);
        await c.query('ROLLBACK TO SAVEPOINT valid');
        assert(!e, `valid via ${pathName}: ${e && e.message}`);
      }
      // a direct INSERT that is already PUBLISHED / current with no children
      const e = await attempt([insertQuestion(), `SELECT set_config('app.qf_lifecycle_write', 'on', true)`,
        { sql: `INSERT INTO public.question_versions (id, question_id, version_number, question_text, difficulty, language, options_type, lifecycle_status, is_current, published_at) VALUES ($1, $2, 1, 'QB-KEY-1 direct insert', 'easy', 'en', 'text', 'PUBLISHED', true, now())`, params: [V1, QID] }]);
      assert(e && /QF_KEY_INVALID/.test(e.message), `direct published insert: ${e ? e.message : 'ALLOWED'}`);
      return `${out.length} blocked + direct insert blocked; valid allowed on both paths`;
    }));

    await test('K-5 approve (fn_transition_question_version → APPROVED, full checklist) refused without a valid key', async () => rolledBack(async () => {
      const checklist = { correct_key_verified: true, explanation_correct: true, no_ambiguity: true, topic_correct: true, difficulty_sensible: true, provenance_verified: true };
      const inReview = (v) => [`SELECT set_config('app.qf_lifecycle_write', 'on', true)`, { sql: `UPDATE public.question_versions SET lifecycle_status = 'IN_REVIEW' WHERE id = $1`, params: [v] }, `SELECT set_config('app.qf_lifecycle_write', 'off', true)`];
      const transition = (v) => [{ sql: `SELECT public.fn_transition_question_version($1, 'APPROVED', $2, NULL, $3::jsonb)`, params: [v, admin, JSON.stringify(checklist)] }];
      let e = await attempt([...draft(V1, 1, ['A', 'B', 'C', 'D'], []), ...inReview(V1), ...transition(V1)]);
      assert(e && /QF_KEY_INVALID: NO_ANSWER/.test(e.message), `keyless approve: ${e ? e.message : 'ALLOWED'}`);
      e = await attempt([...draft(V1, 1, ['A', 'B', 'C', 'D'], ['A']), ...inReview(V1), ...transition(V1)]);
      assert(!e, `valid approve: ${e && e.message}`);
      return 'keyless refused; valid approved';
    }));

    // GATE-SCOPE-SWEEP (2026-10-29): no pinned totals — the owner publishes questions. The invariant: every PUBLISHED version
    // of a question that is not archived is servable (the 1 non-servable at 087 time = the archived CA-4 fixture)
    // LIVE-REAL-ROW-WRITES: 2 QA fixture questions published through the official path are in scope (never vacuous), and
    // the archive probe archives a QA fixture question — never a real one (was: s.n > 0 over real rows + "any published
    // real question" archived)
    // IMPORTER-POLISH-B (owner, 2026-12-17, migration 174): a time-sensitive question is never selected. The rule above stays for
    // every question that is NOT time-sensitive, and a time-sensitive one must still have a valid answer key (no loosening).
    // PASSAGE-GROUPS P1 (migration 190; owner OK needed, named in the report): a question of a passage set is not served in P1
    // (sets reach students in P2), so it is out of "bad" the same way — and must never be servable and must still have a
    // valid answer key (no loosening).
    await test('K-6 every published version of a live question is servable (fixtures in scope), a time-sensitive one is not but has its key; archiving a fixture not blocked', async () => rolledBack(async () => {
      const fx = await qaBankQuestions(q, admin, 2, `${TAG} K-6`);
      const s = (await q(`SELECT count(*) FILTER (WHERE public.fn_qf_version_is_servable(v.id))::int ok, count(*)::int n,
          count(*) FILTER (WHERE NOT public.fn_qf_version_is_servable(v.id) AND q.status <> 'archived' AND NOT q.time_sensitive AND v.passage_version_id IS NULL)::int bad,
          count(*) FILTER (WHERE v.passage_version_id IS NOT NULL AND public.fn_qf_version_is_servable(v.id))::int set_served,
          count(*) FILTER (WHERE v.passage_version_id IS NOT NULL AND q.status <> 'archived' AND public.fn_qf_version_key_problem(v.id) IS NOT NULL)::int set_no_key,
          count(*) FILTER (WHERE q.time_sensitive AND (q.stale_after IS NULL OR q.stale_after <= (now() AT TIME ZONE 'Asia/Kolkata')::date) AND public.fn_qf_version_is_servable(v.id))::int flagged_served,
          count(*) FILTER (WHERE q.time_sensitive AND q.status <> 'archived' AND public.fn_qf_version_key_problem(v.id) IS NOT NULL)::int flagged_no_key,
          count(*) FILTER (WHERE v.id = ANY($1::uuid[]) AND public.fn_qf_version_is_servable(v.id) AND q.status = 'published')::int fx
        FROM public.question_versions v JOIN public.questions q ON q.id = v.question_id WHERE v.lifecycle_status = 'PUBLISHED'`, [fx.map((x) => x.versionId)]))[0];
      assert(s.fx === fx.length, `${s.fx} of ${fx.length} QA fixture versions in scope as published + servable`);
      assert(s.bad === 0, `servable ${s.ok}/${s.n}; ${s.bad} non-servable on a live question`);
      // CA-8.4 E-4 (owner named OK 31 Dec 2026, migration 196): a time-sensitive question is served only while stale_after (IST) is ahead
      assert(s.flagged_served === 0, `${s.flagged_served} stale or undated time-sensitive question(s) can be selected`);
      assert(s.flagged_no_key === 0, `${s.flagged_no_key} time-sensitive question(s) without a valid answer key`);
      assert(s.set_served === 0, `${s.set_served} question(s) of a passage set can be selected`);
      assert(s.set_no_key === 0, `${s.set_no_key} question(s) of a passage set without a valid answer key`);
      // the flag alone takes a fixture out, and back in
      const flag = async (on) => {
        await q(`UPDATE public.questions SET time_sensitive = $2 WHERE id = $1`, [fx[1].questionId, on]);
        return (await q(`SELECT public.fn_qf_version_is_servable($1) s, public.fn_qf_version_key_problem($1) k`, [fx[1].versionId]))[0];
      };
      const on = await flag(true);
      const off = await flag(false);
      assert(on.s === false && on.k === null && off.s === true, `flag on: servable ${on.s}, key problem ${on.k}; off: servable ${off.s}`);
      // CA-8.4 E-4: with the flag on, stale_after tomorrow (IST) → servable; today → not
      const dated = async (offset) => {
        await q(`UPDATE public.questions SET time_sensitive = true, stale_after = (now() AT TIME ZONE 'Asia/Kolkata')::date + $2::int WHERE id = $1`, [fx[1].questionId, offset]);
        return (await q(`SELECT public.fn_qf_version_is_servable($1) s`, [fx[1].versionId]))[0].s;
      };
      const tomorrow = await dated(1);
      const today = await dated(0);
      await q(`UPDATE public.questions SET time_sensitive = false, stale_after = NULL WHERE id = $1`, [fx[1].questionId]);
      assert(tomorrow === true && today === false, `stale_after tomorrow: servable ${tomorrow}; today: servable ${today}`);
      const e = await attempt([{ sql: `UPDATE public.questions SET status = 'archived' WHERE id = $1 AND status = 'published'`, params: [fx[0].questionId] }]);
      assert(!e, `archiving a valid QA fixture question: ${e && e.message}`);
      const st = (await q(`SELECT status FROM public.questions WHERE id = $1`, [fx[0].questionId]))[0].status;
      assert(st === 'archived', `fixture question status after archive: ${st}`);
      return `${s.ok}/${s.n} servable (${s.fx} fixtures); every non-servable one is an archived question; fixture archived`;
    }));

    await test('K-7 live grants: new functions owner-only; replaced functions keep their ACLs (P-9 shape)', async () => ro(async () => {
      const acl = Object.fromEntries((await q(`SELECT p.oid::regprocedure::text sig, coalesce(array_to_string(p.proacl, ','), 'NULL') acl, p.prosecdef s, p.proconfig::text cfg FROM pg_proc p
          WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('fn_qf_version_key_problem','fn_qf_version_is_servable','fn_qf_assert_version_publishable','fn_qf_version_publishable_trg',
            'fn_publish_question_version','fn_transition_question_version','fn_qf_guard_mock_question_version','fn_generate_custom_practice_session','fn_generate_mistake_drill','fn_find_or_create_battle_room')`)).map((r) => [r.sig, r]));
      for (const n of ['fn_qf_version_key_problem(uuid)', 'fn_qf_version_is_servable(uuid)', 'fn_qf_assert_version_publishable(uuid)', 'fn_qf_version_publishable_trg()']) {
        const r = acl[n];
        assert(r && r.acl === 'postgres=X/postgres' && r.cfg === '{"search_path=\\"\\""}', `${n}: ${JSON.stringify(r)}`);
      }
      const want = {
        'fn_publish_question_version(uuid,uuid)': 'postgres=X/postgres,service_role=X/postgres',
        'fn_transition_question_version(uuid,text,uuid,text,jsonb)': 'postgres=X/postgres,service_role=X/postgres',
        'fn_qf_guard_mock_question_version()': 'postgres=X/postgres',
        // SECDEF-S2-2 (090): authenticated EXECUTE revoked (no app caller)
        'fn_generate_custom_practice_session(text,text,uuid[],integer,uuid[])': 'postgres=X/postgres,service_role=X/postgres',
        'fn_generate_mistake_drill(uuid[],uuid,text)': 'postgres=X/postgres,authenticated=X/postgres',
        'fn_find_or_create_battle_room(uuid,boolean)': 'postgres=X/postgres,service_role=X/postgres',
        'fn_find_or_create_battle_room(uuid,boolean,text)': 'postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres',
      };
      for (const [sig, a] of Object.entries(want)) assert(acl[sig] && acl[sig].acl === a, `${sig}: ${acl[sig] && acl[sig].acl} (want ${a})`);
      const anonExec = (await q(`SELECT count(*)::int n FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'fn_qf_%' AND has_function_privilege('anon', p.oid, 'EXECUTE')`))[0].n;
      assert(anonExec === 0, `${anonExec} fn_qf_* executable by anon`);
      const trg = (await q(`SELECT tgdeferrable d, tginitdeferred i FROM pg_trigger WHERE tgname = 'trg_qf_version_publishable'`))[0];
      assert(trg && trg.d && trg.i, 'constraint trigger not deferred');
      return '4 owner-only; 7 ACLs unchanged; deferred';
    }));

    // RETIRED (owner E3, 2026-12-10): real-row baseline — the old K-9 hashed the 113 pre-087 versions (+ options /
    // answers) against a recorded baseline and K-9b probed edits on the oldest / newest REAL published version.
    // CONTENT-PURGE-1 deletes them all. The SAME RULE — a published or pre-existing (superseded) version can never change:
    // every edit attempt is refused and nothing changes — is proven here on QA fixture versions built through the
    // official path (import → IN_REVIEW → APPROVED → publish; a revision published over one of them makes its v1
    // SUPERSEDED). A DRAFT control edit is ALLOWED, so "refused" is a real signal. All in one rolled-back transaction.
    const ITEM = (stem) => ({ client_ref: 'k9rev', stem, difficulty: 'medium', language: 'en',
      options: [{ key: 'A', text: 'alpha' }, { key: 'B', text: 'beta' }, { key: 'C', text: 'gamma' }, { key: 'D', text: 'delta' }],
      correct_key: 'C', explanation_md: 'Option C is correct by the fixture rule; option A is the trap.', source_type: 'ORIGINAL',
      authoring_metadata: { clientRef: 'k9rev', sourceType: 'ORIGINAL', distractorRationale: { A: 'trap' } } });
    const REVIEW = JSON.stringify({ correct_key_verified: true, explanation_correct: true, no_ambiguity: true, topic_correct: true, difficulty_sensible: true, provenance_verified: true });
    /** md5 of the versions (every column that must never change for a published / superseded version) + their options /
     *  answers (full rows), and the row counts */
    const snapshot = async (ids) => (await q(`SELECT
        (SELECT md5(coalesce(string_agg(r::text, '|' ORDER BY r::text), '')) FROM (SELECT row(x.id, x.question_id, x.version_number, x.question_text,
            x.options_type, x.language, x.difficulty, x.content_checksum, x.question_image_url, x.created_at, x.published_at, x.lifecycle_status, x.is_current) r
          FROM public.question_versions x WHERE x.id = ANY($1::uuid[])) t) v,
        (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM public.question_options x WHERE x.question_version_id = ANY($1::uuid[])) o,
        (SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM public.question_answers x WHERE x.question_version_id = ANY($1::uuid[])) a,
        (SELECT count(*)::int FROM public.question_versions WHERE id = ANY($1::uuid[])) nv,
        (SELECT count(*)::int FROM public.question_options WHERE question_version_id = ANY($1::uuid[])) no,
        (SELECT count(*)::int FROM public.question_answers WHERE question_version_id = ANY($1::uuid[])) na`, [ids]))[0];
    /** the 7 edits K-9 tries on one version (its own option keys; never a hard-coded key that could touch 0 rows) */
    const editTries = async (vid) => {
      const k = (await q(`SELECT correct_option_key k FROM public.question_answers WHERE question_version_id = $1`, [vid]))[0];
      const keys = (await q(`SELECT option_key k FROM public.question_options WHERE question_version_id = $1 ORDER BY option_key`, [vid])).map((r) => r.k);
      assert(k && keys.length >= 2 && keys.includes(k.k), `probe version has ${keys.length} option(s) / key ${k && k.k} not among them`);
      const other = keys.find((x) => x !== k.k);
      return {
        'change the key': [{ sql: `UPDATE public.question_answers SET correct_option_key = $2 WHERE question_version_id = $1`, params: [vid, other] }],
        'change the key with the lifecycle flag on': [`SELECT set_config('app.qf_lifecycle_write', 'on', true)`, { sql: `UPDATE public.question_answers SET correct_option_key = $2 WHERE question_version_id = $1`, params: [vid, other] }],
        'edit the explanation': [{ sql: `UPDATE public.question_answers SET explanation_md = explanation_md || ' x' WHERE question_version_id = $1`, params: [vid] }],
        'delete the answer': [{ sql: `DELETE FROM public.question_answers WHERE question_version_id = $1`, params: [vid] }],
        'edit an option': [{ sql: `UPDATE public.question_options SET option_text = option_text || ' x' WHERE question_version_id = $1 AND option_key = $2`, params: [vid, keys[0]] }],
        'delete an option': [{ sql: `DELETE FROM public.question_options WHERE question_version_id = $1 AND option_key = $2`, params: [vid, keys[keys.length - 1]] }],
        'edit the stem': [{ sql: `UPDATE public.question_versions SET question_text = question_text || ' x' WHERE id = $1`, params: [vid] }],
      };
    };
    await test('K-9 published / superseded versions are immutable (QA fixtures): 7 edits × 3 versions refused, rows hash identical; DRAFT control allowed', async () => rolledBack(async () => {
      const fx = await qaBankQuestions(q, admin, 2, `${TAG} K-9`);
      // a published revision over fixture 1: its v1 becomes SUPERSEDED (the "pre-existing version" case)
      const rev = (await q(`SELECT public.fn_create_question_revision($1, $2, $3::jsonb) r`, [fx[0].questionId, admin, JSON.stringify(ITEM(`${TAG} K-9 revision stem for the live gate`))]))[0].r;
      await q(`SELECT public.fn_transition_question_version($1, 'IN_REVIEW', $2, NULL, NULL)`, [rev.version_id, admin]);
      await q(`SELECT public.fn_transition_question_version($1, 'APPROVED', $2, NULL, $3::jsonb)`, [rev.version_id, admin, REVIEW]);
      await q(`SELECT public.fn_publish_question_version($1, $2)`, [rev.version_id, admin]);
      const probe = [fx[0].versionId, rev.version_id, fx[1].versionId];
      const states = (await q(`SELECT id::text id, lifecycle_status s FROM public.question_versions WHERE id = ANY($1::uuid[])`, [probe])).reduce((m, r) => ({ ...m, [r.id]: r.s }), {});
      assert(states[fx[0].versionId] === 'SUPERSEDED' && states[rev.version_id] === 'PUBLISHED' && states[fx[1].versionId] === 'PUBLISHED', `fixture states ${JSON.stringify(Object.values(states))} (want SUPERSEDED, PUBLISHED, PUBLISHED)`);
      // control: the same kind of edit on a DRAFT version is ALLOWED (so "refused" below is a real signal)
      assert((await attempt([...draft(V1, 1, ['A', 'B', 'C', 'D'], ['B']), { sql: `UPDATE public.question_answers SET explanation_md = explanation_md || ' x' WHERE question_version_id = $1`, params: [V1] }])) === null,
        'control: a DRAFT edit was refused (the probe cannot tell refused from allowed)');
      const before = await snapshot(probe);
      assert(before.nv === 3 && before.no === 12 && before.na === 3, `fixture rows ${JSON.stringify({ nv: before.nv, no: before.no, na: before.na })} (want 3 / 12 / 3)`);
      const refused = (e) => e && /QF_IMMUTABLE_VERSION/.test(e.message);
      let n = 0;
      for (const vid of probe) {
        for (const [name, steps] of Object.entries(await editTries(vid))) {
          const e = await attempt(steps);
          assert(refused(e), `${name} on a ${states[vid]} version was ${e ? `refused with another error (${String(e.message).slice(0, 60)})` : 'ALLOWED'}`);
          n++;
        }
      }
      const after = await snapshot(probe);
      assert(JSON.stringify(after) === JSON.stringify(before), 'a fixture version / option / answer changed although every edit was refused');
      return `${n} edits refused on 1 SUPERSEDED + 2 PUBLISHED fixture versions; rows identical; DRAFT control allowed`;
    }));

    // K-9b (architect, 2026-10-27): the published-immutable triggers are enabled and their function bodies equal the
    // recorded hashes (a silent weakening fails); every PUBLISHED version has a valid key — QA fixture versions in scope
    // (never vacuous). Tolerated: the 8 archived CA-4 fixtures (088) while they still exist (CONTENT-PURGE-1 deletes them).
    await test('K-9b immutable triggers hash-pinned + enabled; every PUBLISHED version has a valid key (fixtures in scope)', async () => rolledBack(async () => {
      const fns = Object.fromEntries((await q(`SELECT p.proname, left(md5(pg_get_functiondef(p.oid)), 12) h FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('fn_qf_enforce_question_child_integrity', 'fn_qf_enforce_question_version_integrity')`)).map((r) => [r.proname, r.h]));
      const purge167 = (await q(`SELECT to_regprocedure('public.fn_qa_fixture_purge_questions(uuid[], text)') IS NOT NULL ok`))[0].ok === true;
      const IMMUTABLE_FN_HASH = purge167 ? IMMUTABLE_FN_HASH_167 : IMMUTABLE_FN_HASH_063;
      assert(fns.fn_qf_enforce_question_child_integrity === IMMUTABLE_FN_HASH.child && fns.fn_qf_enforce_question_version_integrity === IMMUTABLE_FN_HASH.version, `trigger functions changed (${purge167 ? '167' : '063'} pins): ${JSON.stringify(fns)}`);
      const trg = await q(`SELECT tgname, tgenabled FROM pg_trigger WHERE tgname IN ('trg_qf_question_answers_integrity', 'trg_qf_question_options_integrity', 'trg_qf_question_version_integrity')`);
      assert(trg.length === 3 && trg.every((t) => t.tgenabled === 'O'), `triggers: ${JSON.stringify(trg)}`);
      const fx = await qaBankQuestions(q, admin, 2, `${TAG} K-9b`);
      const scope = (await q(`SELECT count(*)::int n, count(*) FILTER (WHERE v.id = ANY($1::uuid[]) AND public.fn_qf_version_key_problem(v.id) IS NULL)::int fx
          FROM public.question_versions v WHERE v.lifecycle_status = 'PUBLISHED'`, [fx.map((x) => x.versionId)]))[0];
      assert(scope.fx === fx.length, `${scope.fx} of ${fx.length} QA fixture versions in scope with a valid key`);
      const bad = await q(`SELECT v.question_id::text qid, q.status FROM public.question_versions v JOIN public.questions q ON q.id = v.question_id WHERE v.lifecycle_status = 'PUBLISHED' AND public.fn_qf_version_key_problem(v.id) IS NOT NULL`);
      const unexpected = bad.filter((b) => !(b.status === 'archived' && FIXTURES.includes(b.qid)));
      assert(unexpected.length === 0, `${unexpected.length} PUBLISHED version(s) without a valid key outside the archived CA-4 fixtures`);
      return `${scope.n} PUBLISHED versions (${scope.fx} fixtures) checked; triggers + function hashes unchanged; ${bad.length} tolerated archived CA-4 fixture(s)`;
    }));

    // K-10 (owner E3, 2026-12-10): was the 8 hard-coded archived CA-4 ids + their 8 migration audit rows, and mock inserts
    // into "the first real mock_questions row" (with no mock rows the INSERT … SELECT inserted nothing and "passed"). Now:
    // a QA fixture question is archived through the admin action's path (its audit row written by that archive) and a QA
    // fixture mock (gate QBKEY1) takes the inserts, so every refusal is a real one — and a published fixture version is
    // ALLOWED into the same mock first (the control).
    await test('K-10 an archived QA fixture (audited archive) is never served: practice, battles, drills, mock assembly (fixture mock)', async () => rolledBack(async () => {
      const qx = txq();
      const mock = await qaFixtureMockWithQuestions(qx, 'QBKEY1', admin, { count: 1, slugSuffix: 'k10' });
      const [arch] = await qaBankQuestions(q, admin, 1, `${TAG} K-10 archived`);
      // control: the same question, still published, IS accepted by the mock guard (undone again)
      await c.query('SAVEPOINT ctl');
      const ctl = await attempt([mockInsert(mock, arch.versionId, 995)]);
      await c.query('ROLLBACK TO SAVEPOINT ctl');
      assert(!ctl, `control: a published fixture version into the fixture mock: ${ctl && ctl.message}`);
      const audit = await archiveViaAdminAction(arch.questionId);
      const st = (await q(`SELECT status FROM public.questions WHERE id = $1`, [arch.questionId]))[0].status;
      assert(st === 'archived', `fixture status ${st}`);
      assert(audit.length === 1 && audit[0].actor === admin && audit[0].was === 'published' && audit[0].now === 'archived', `audit rows for the archive: ${JSON.stringify(audit.map((a) => ({ was: a.was, now: a.now, byQaAdmin: a.actor === admin })))}`);
      // practice: manual selection of exactly the archived fixture → nothing served. SECDEF-S2-2 (090): the RPC is no longer
      // client-callable (authenticated → 42501), so the selection is exercised as service_role with the same claims
      await c.query('SAVEPOINT pr');
      await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: '00000000-0000-4000-8000-0000000000a1', role: 'service_role', app_metadata: {} })]);
      await c.query('SET LOCAL ROLE service_role');
      const pr = (await q(`SELECT public.fn_generate_custom_practice_session('qb-key1', 'MANUAL_SELECTION', NULL, 10, $1::uuid[]) r`, [[arch.questionId]]))[0].r;
      await c.query('ROLLBACK TO SAVEPOINT pr');
      assert(!pr.success || !(pr.question_version_ids || []).length, `practice served the archived fixture: ${JSON.stringify(pr).slice(0, 200)}`);
      // battles' pool predicate (both overloads use it) and drills' predicate
      const pool = (await q(`SELECT count(*)::int n FROM public.questions WHERE id = $1 AND status = 'published'
          AND EXISTS (SELECT 1 FROM public.question_versions sv WHERE sv.question_id = questions.id AND sv.is_current AND public.fn_qf_version_is_servable(sv.id))`, [arch.questionId]))[0].n;
      assert(pool === 0, `the archived fixture is in the battle pool (${pool})`);
      const drillDef = (await q(`SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_generate_mistake_drill(uuid[],uuid,text)'::regprocedure`))[0].prosrc;
      assert(/q\.status = 'published'/.test(drillDef) && /fn_qf_version_is_servable\(qv\.id\)/.test(drillDef), 'drill predicate');
      // mock assembly: the archived fixture is refused …
      const e2 = await attempt([mockInsert(mock, arch.versionId, 996)]);
      assert(e2 && /QF_ARCHIVED_QUESTION_IN_TEST/.test(e2.message), `archived fixture into a mock: ${e2 ? e2.message : 'ALLOWED'}`);
      // … and so is a keyless version that is current + PUBLISHED (direct SQL with the flag: the commit-time check of K-2
      // has not run yet, so only the mock guard stands between it and the mock)
      // attempt() ends with SET CONSTRAINTS ALL IMMEDIATE, which stays in force for the transaction (the control above ran
      // one) → restore the deferred commit-time check first, else the publish itself fails and the guard is never reached
      const e1 = await attempt([`SET CONSTRAINTS ALL DEFERRED`, ...draft(V1, 1, ['A', 'B', 'C', 'D'], []), ...publishSql(V1), mockInsert(mock, V1, 997)]);
      assert(e1 && /QF_INVALID_KEY_IN_TEST/.test(e1.message), `keyless into a mock: ${e1 ? e1.message : 'ALLOWED'}`);
      return 'archived + 1 audit row; practice 0, battle pool 0, drill predicate, mock guard ×2 (control allowed)';
    }));

    // decision #54: the 4 helpers are SECURITY INVOKER with no client EXECUTE. Every client-role path reaches them only
    // through a SECURITY DEFINER caller, so they run as the owner and see all options / answers. Proven here as
    // qa-student (role authenticated + JWT claims, i.e. what PostgREST does).
    // LIVE-REAL-ROW-WRITES (owner 2026-12-10): K-14 no longer reads "up to 5 servable real questions", the 8 CA-4 ids,
    // real mocks or real questions for its vault rows. ONE rolled-back transaction builds the QA fixtures — 5 valid
    // published questions, 1 published-then-archived question (its audited archive), a QA fixture mock with 3 questions —
    // and every probe runs in its own savepoint on top of them (each probe still undone; the fixtures never commit).
    await test('K-14 #54 invoker safety: client-role paths as qa-student serve only valid-key questions and do not error', async () => {
      const student = (await ro(() => q(`SELECT id FROM auth.users WHERE email = 'qa-student@courage-library.test'`)))[0];
      assert(student, 'qa-student not found');
      return rolledBack(async () => {
        const fxValid = await qaBankQuestions(q, admin, 5, `${TAG} K-14`);
        const valid = fxValid.map((x) => x.questionId);
        const [fxArch] = await qaBankQuestions(q, admin, 1, `${TAG} K-14 archived`);
        assert((await archiveViaAdminAction(fxArch.questionId)).length === 1, 'the archived K-14 fixture has no audit row');
        const retired = [fxArch.questionId]; // the archived fixture: must never be served (was: the 8 CA-4 ids)
        const fxMock = await qaFixtureMockWithQuestions(txq(), 'QBKEY1', admin, { count: 3, slugSuffix: 'k14' });
        /** one probe, undone (savepoint) — role / claims / rows of the probe never leak into the next one */
        const sp = async (fn) => { await c.query('SAVEPOINT k14'); try { return await fn(); } finally { await c.query('ROLLBACK TO SAVEPOINT k14'); } };
        /** runs `call` as qa-student, then checks the served versions / questions as the owner; always undone */
        const asStudent = (call, served) => sp(async () => {
          await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: student.id, role: 'authenticated' })]);
          await c.query('SET LOCAL ROLE authenticated');
          const out = (await c.query(call.sql, call.params || [])).rows[0].r;
          await c.query('RESET ROLE');
          return served ? { out, ...(await served(out)) } : { out };
        });
        // CI-DIAG-K14: each check also names its offenders — short question / version id (first 8 hex, masked) + the reason
        // (fixture / status / not servable); never question text, options or answers
        const checkVersions = async (ids) => (await q(`SELECT count(*)::int n, count(*) FILTER (WHERE NOT public.fn_qf_version_is_servable(v.id) OR q.status <> 'published' OR q.id = ANY($2))::int bad,
            (array_agg(left(q.id::text, 8) || '/v' || left(v.id::text, 8) || ' ' || CASE WHEN q.id = ANY($2) THEN 'fixture' WHEN q.status <> 'published' THEN 'status=' || q.status ELSE 'version not servable' END)
              FILTER (WHERE NOT public.fn_qf_version_is_servable(v.id) OR q.status <> 'published' OR q.id = ANY($2)))[1:10] offenders
            FROM unnest($1::uuid[]) x(id) JOIN public.question_versions v ON v.id = x.id JOIN public.questions q ON q.id = v.question_id`, [ids, retired]))[0];
        const checkQuestions = async (ids) => (await q(`WITH x AS (SELECT q.id, q.status, q.id = ANY($2) fixture, EXISTS (SELECT 1 FROM public.question_versions v
            WHERE v.question_id = q.id AND v.is_current AND public.fn_qf_version_is_servable(v.id)) servable FROM unnest($1::uuid[]) u(id) JOIN public.questions q ON q.id = u.id)
            SELECT count(*)::int n, count(*) FILTER (WHERE status <> 'published' OR fixture OR NOT servable)::int bad,
            (array_agg(left(id::text, 8) || ' ' || CASE WHEN fixture THEN 'fixture' WHEN status <> 'published' THEN 'status=' || status ELSE 'no servable current version' END)
              FILTER (WHERE status <> 'published' OR fixture OR NOT servable))[1:10] offenders FROM x`, [ids, retired]))[0];
        /** a probe result without the long id arrays: success / error / code, counts, offenders (masked) */
        const brief = (x) => {
          const o = x && x.out ? x.out : {};
          return JSON.stringify({ success: o.success, error: o.error, code: o.code, served: Array.isArray(o.question_version_ids) ? o.question_version_ids.length : undefined, n: x && x.n, bad: x && x.bad, offenders: x && x.offenders });
        };
        const out = [];
        // the helpers themselves are not callable by a client role (42501) — the definer path is the only way in
        const denied = await sp(async () => {
          await c.query('SET LOCAL ROLE authenticated');
          try { await c.query('SELECT public.fn_qf_version_is_servable($1)', [BAD_VERSION]); return 'ALLOWED'; } catch (e) { return e.code; }
        });
        assert(denied === '42501', `direct helper call as authenticated: ${denied}`);
        out.push('helper direct 42501');
        // practice (SECDEF-S2-2, 090): the practice RPC is no longer client-callable — qa-student → 42501. The selection
        // logic (DEFINER RPC → INVOKER helper) is still exercised, as service_role with qa-student's claims.
        const practiceDenied = await sp(async () => {
          await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: student.id, role: 'authenticated' })]);
          await c.query('SET LOCAL ROLE authenticated');
          try { await c.query(`SELECT public.fn_generate_custom_practice_session('QB-KEY-1 K-14', 'PYQ', '{}'::uuid[], 20, NULL)`); return 'ALLOWED'; } catch (e) { return e.code; }
        });
        assert(practiceDenied === '42501', `practice RPC as qa-student: ${practiceDenied} (want 42501 since 090)`);
        out.push('practice as qa-student 42501');
        const asPracticeService = (call, served) => sp(async () => {
          await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: student.id, role: 'service_role' })]);
          await c.query('SET LOCAL ROLE service_role');
          const out = (await c.query(call.sql, call.params || [])).rows[0].r;
          await c.query('RESET ROLE');
          return served ? { out, ...(await served(out)) } : { out };
        });
        // practice: manual selection of the 5 valid fixtures + the archived fixture → exactly the 5 valid ones are served.
        // p_topic_ids is '{}', not NULL: the RPC stores to_jsonb(p_topic_ids) in a NOT NULL column (pre-existing, unchanged by 087)
        const pr = await asPracticeService({ sql: `SELECT public.fn_generate_custom_practice_session('QB-KEY-1 K-14', 'MANUAL_SELECTION', '{}'::uuid[], 20, $1::uuid[]) r`, params: [[...valid, ...retired]] },
          async (r) => (r && r.success ? checkVersions(r.question_version_ids) : {}));
        assert(pr.out && pr.out.success && pr.n === valid.length && pr.bad === 0, `practice MANUAL_SELECTION (${valid.length} valid + ${retired.length} archived fixture asked): ${brief(pr)}`);
        out.push(`practice ${pr.n}/${valid.length} valid, 0 archived`);
        // practice BOOKMARKED, non-vacuous: qa-student bookmarks 2 valid fixtures + the archived one; scoped to the QA
        // fixture topic, both valid bookmarked versions are served and the archived one never is (the bookmarks live in
        // the outer, rolled-back transaction)
        const bmRows = await q(`INSERT INTO public.user_question_bookmarks (user_id, question_id, question_version_id)
            SELECT $1, x.question_id, x.version_id FROM unnest($2::uuid[], $3::uuid[]) x(question_id, version_id)
            ON CONFLICT DO NOTHING RETURNING id`, [student.id, [fxValid[0].questionId, fxValid[1].questionId, fxArch.questionId], [fxValid[0].versionId, fxValid[1].versionId, fxArch.versionId]]);
        assert(bmRows.length === 3, `${bmRows.length} of 3 fixture bookmarks written for qa-student`);
        const bm2 = await asPracticeService({ sql: `SELECT public.fn_generate_custom_practice_session('QB-KEY-1 K-14', 'BOOKMARKED', ARRAY[$1::uuid], 20, NULL) r`, params: [topic] },
          async (r) => (r && r.success ? { ...(await checkVersions(r.question_version_ids)), ids: r.question_version_ids } : {}));
        const bmWant = [fxValid[0].versionId, fxValid[1].versionId];
        assert(bm2.out && bm2.out.success && bm2.bad === 0 && bmWant.every((v) => (bm2.ids || []).includes(v)) && !(bm2.ids || []).includes(fxArch.versionId),
          `practice BOOKMARKED (2 valid + 1 archived fixture bookmarked): ${brief(bm2)}`);
        out.push(`BOOKMARKED ${bm2.n} (2 fixture bookmarks served, archived excluded)`);
        // practice: WEAK_TOPICS / FORGOTTEN_TOPICS fail with 42703 (columns confidence_level / last_evaluated_at do not exist).
        // Pre-existing and identical with 087 rolled back (QB-KEY-1 report §2a, backlog PRACTICE-RPC-DRIFT); asserted here
        // to stay exactly that — never a permission error, which would mean the invoker helper broke the path.
        for (const [mode, col] of [['WEAK_TOPICS', 'confidence_level'], ['FORGOTTEN_TOPICS', 'last_evaluated_at']]) {
          const err = await asPracticeService({ sql: `SELECT public.fn_generate_custom_practice_session('QB-KEY-1 K-14', $1, '{}'::uuid[], 20, NULL) r`, params: [mode] }).then(() => null, (e) => e);
          assert(err && err.code === '42703' && err.message.includes(col), `practice ${mode}: ${err ? err.code + ' ' + err.message.slice(0, 80) : 'no error (drift fixed? update K-14)'}`);
          out.push(`${mode} pre-existing 42703`);
        }
        // practice: the other modes must not error (a "no qualifying questions" business result is not an error)
        for (const mode of ['PYQ', 'WRONG_QUESTIONS']) {
          const m = await asPracticeService({ sql: `SELECT public.fn_generate_custom_practice_session('QB-KEY-1 K-14', $1, '{}'::uuid[], 20, NULL) r`, params: [mode] },
            async (r) => (r && r.success ? checkVersions(r.question_version_ids) : { n: 0, bad: 0 }));
          assert(m.out && (m.out.success || /No qualifying/.test(m.out.error || '')) && m.bad === 0, `practice ${mode}: ${brief(m)}`);
          if (!m.out.success) console.log(`  WARN  VACUOUS (0 items): K-14 practice ${mode} selected no question for qa-student`); // GATE-HYGIENE-1
          out.push(`${mode} ${m.out.success ? m.n : 'VACUOUS'}`);
        }
        // drill (QBKEY1-K14-OWN-ROWS, owner 2026-12-02): K-14 creates ITS OWN vault rows for qa-student — now on QA fixture
        // questions (new, so qa-student has no vault row for them: the unique key (user_id, question_id)): 3 valid fixtures +
        // the archived fixture. The drill must serve EXACTLY the valid ones (never the archived one) — never VACUOUS.
        const d = await sp(async () => {
          const validIds = (await c.query(`INSERT INTO public.user_mistake_vault (user_id, question_id) SELECT $1, unnest($2::uuid[]) RETURNING id`, [student.id, valid.slice(0, 3)])).rows.map((r) => r.id);
          const fixtureIds = (await c.query(`INSERT INTO public.user_mistake_vault (user_id, question_id) VALUES ($1, $2) RETURNING id`, [student.id, fxArch.questionId])).rows.map((r) => r.id);
          await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: student.id, role: 'authenticated' })]);
          await c.query('SET LOCAL ROLE authenticated');
          const o = (await c.query(`SELECT public.fn_generate_mistake_drill($1::uuid[], NULL, NULL) r`, [[...validIds, ...fixtureIds]])).rows[0].r;
          await c.query('RESET ROLE');
          const served = o && o.success ? o.questions.map((x) => x.vault_id) : [];
          return { out: o, own: validIds.length, fixtureRows: fixtureIds.length, fixtureServed: served.some((v) => fixtureIds.includes(v)), allOwn: served.every((v) => validIds.includes(v)), ...(o && o.success ? await checkVersions(o.questions.map((x) => x.question_version_id)) : {}) };
        });
        assert(d.own === 3 && d.fixtureRows === 1, `K-14 drill: own rows ${d.own} valid + ${d.fixtureRows} archived fixture (want 3 + 1) — never vacuous`);
        assert(d.out && d.out.success && d.bad === 0 && d.n === d.own && d.out.total_questions === d.own && !d.fixtureServed && d.allOwn, `drill on its own rows (${d.own} valid + 1 archived fixture): ${brief(d)} fixtureServed=${d.fixtureServed} allOwn=${d.allOwn}`);
        out.push(`drill ${d.n}/${d.own} own valid served, archived excluded`);
        // battle (feature flag off in the app; the RPC is still granted to authenticated): room questions all valid.
        // Topic room on the QA fixture topic (≥ 3 valid fixtures there, the archived one never drawn) + the global pool as
        // before (the fixtures guarantee ≥ 3 servable questions in it)
        const bt = await asStudent({ sql: `SELECT public.fn_find_or_create_battle_room($1, true, 'FREE') r`, params: [topic] },
          async (r) => (r && r.success ? checkQuestions((await q(`SELECT question_ids FROM public.quiz_battle_rooms WHERE id = $1`, [r.room_id]))[0].question_ids) : {}));
        // SECURITY-HARDENING 167 (owner answer 1): the QA bank topic is a QA fixture (is_qa_fixture) — a room on it is refused
        // before any question is drawn, and the global pool holds only student-visible questions (active exam, not a QA
        // fixture topic), so
        // the QA fixtures are never in it; with 167 a global room may find too few real questions (never an invalid one).
        // SEC-HARDEN-167-LIVE BT-* proves the 167 pools on a visible fixture topic.
        const has167 = (await q(`SELECT to_regprocedure('public.fn_question_student_visible(uuid)') IS NOT NULL ok`))[0].ok === true;
        if (has167) assert(bt.out && bt.out.success === false && bt.out.error === 'This battle topic is not available', `167: battle on the QA fixture topic (is_qa_fixture) must be refused: ${brief(bt)}`);
        else assert(bt.out && bt.out.success && bt.n >= 3 && bt.bad === 0, `battle on the QA fixture topic (want ≥ 3 valid): ${brief(bt)}`);
        const b = await asStudent({ sql: `SELECT public.fn_find_or_create_battle_room(NULL, false, 'FREE') r` },
          async (r) => (r && r.success ? checkQuestions((await q(`SELECT question_ids FROM public.quiz_battle_rooms WHERE id = $1`, [r.room_id]))[0].question_ids) : {}));
        if (has167) assert(b.out && ((b.out.success && b.n >= 3 && b.bad === 0) || b.out.error === 'Insufficient active questions available in global pool'), `167: battle global (all valid, or too few visible questions): ${brief(b)}`);
        else assert(b.out && b.out.success && b.n >= 3 && b.bad === 0, `battle global (want ≥ 3 valid): ${brief(b)}`);
        out.push(`battle topic ${bt.n} + global ${b.n} valid`);
        // mock start serves the mock's assembled questions: every assembled question is valid (the start itself: E2E
        // journey); the QA fixture mock's 3 questions are in scope (never vacuous).
        // PASSAGE-GROUPS K-14 (owner 29 Dec 2026, #175): since 192 a mock may hold a reading / cloze set. Its questions are
        // never servable on their own (servable unchanged), so "valid" is the 192 guard's rule plus the publish rule:
        // servable, OR a member of a published, current set (fn_qf_passage_member_servable) in a mock that holds the set
        // whole (fn_mock_sets_whole: every question, one section, consecutive, passage order). Nothing else changes here.
        const K14_BAD = `(NOT (public.fn_qf_version_is_servable(mq.question_version_id)
              OR (public.fn_qf_passage_member_servable(mq.question_version_id) AND public.fn_mock_sets_whole(mq.mock_test_id)))
            OR q.status <> 'published')`;
        // negative control (rolled back): a published QA set of 2 in the QA fixture mock — one member placed alone is
        // invalid, the whole set is valid (so the rule is neither the old "servable only" nor "any set member")
        const ks = await sp(async () => {
          const run = Date.now().toString(36); // own passage / item checksums per run (the import's duplicate locks)
          const pass = `K-14 control ${TAG} ${run}. `.padEnd(160, 'The river market opened before sunrise and the boatmen tied their boats in long rows. ');
          const items = [1, 2].map((i) => ({
            client_ref: `r${i}`, target_topic_id: topic, stem: `${TAG} K-14 set question ${i} ${run}`, difficulty: 'medium',
            options: ['A', 'B', 'C', 'D'].map((k) => ({ key: k, text: `K-14 set option ${k}${i}` })), correct_key: 'A',
            explanation_md: 'The passage says so in its second sentence; the other options contradict it.',
          }));
          const set = {
            origin: 'CSV_IMPORT', contract_version: 'v', exam_id: fxMock.examId, submitted_count: 2,
            passage: { key: `QBK14${run}`, kind: 'reading', title: null, text: pass, language: 'en', pyq: null }, items,
          };
          const imp = (await q('SELECT public.fn_import_passage_set($1::jsonb, $2::uuid) r', [JSON.stringify(set), admin]))[0].r;
          const pv = imp && imp.passage_version_id;
          if (!pv) return { err: `set import: ${JSON.stringify(imp).slice(0, 160)}` };
          const checklist = { correct_key_verified: true, explanation_correct: true, no_ambiguity: true, topic_correct: true, difficulty_sensible: true, provenance_verified: true, passage_checked: true };
          await q('SELECT public.fn_transition_passage_set($1::uuid, $2, $3::uuid, null, null)', [pv, 'IN_REVIEW', admin]);
          await q('SELECT public.fn_transition_passage_set($1::uuid, $2, $3::uuid, null, $4::jsonb)', [pv, 'APPROVED', admin, JSON.stringify(checklist)]);
          await q('SELECT public.fn_publish_passage_set($1::uuid, $2::uuid)', [pv, admin]);
          const vids = (await q('SELECT id FROM public.question_versions WHERE passage_version_id = $1 ORDER BY passage_position', [pv])).map((r) => r.id);
          const badOf = async () => (await q(`SELECT count(*) FILTER (WHERE ${K14_BAD})::int bad FROM public.mock_questions mq
              JOIN public.question_versions v ON v.id = mq.question_version_id JOIN public.questions q ON q.id = v.question_id
             WHERE mq.mock_test_id = $1`, [fxMock.mockId]))[0].bad;
          const place = (vid, order) => q(`INSERT INTO public.mock_questions (mock_test_id, mock_section_id, question_version_id, question_order, marks, negative_mark)
              VALUES ($1, $2, $3, $4, 2, 0.5)`, [fxMock.mockId, fxMock.sections[0].id, vid, order]);
          const servable = (await q('SELECT public.fn_qf_version_is_servable($1) s', [vids[0]]))[0].s;
          await place(vids[0], 4);
          const lone = await badOf();
          await place(vids[1], 5);
          return { n: vids.length, servable, lone, whole: await badOf() };
        });
        assert(!ks.err && ks.n === 2 && ks.servable === false, `K-14 control: a published QA set of 2, not servable on its own (${ks.err || `n=${ks.n} servable=${ks.servable}`})`);
        assert(ks.lone === 1, `K-14 control: a set member placed alone must count as invalid (got ${ks.lone})`);
        assert(ks.whole === 0, `K-14 control: the whole published set must count as valid (got ${ks.whole})`);
        out.push('set control: lone member invalid, whole set valid');
        const mk = await q(`SELECT count(*)::int n, count(*) FILTER (WHERE mq.mock_test_id = $1)::int fx,
            count(*) FILTER (WHERE ${K14_BAD})::int bad,
            (array_agg(left(q.id::text, 8) || '/v' || left(v.id::text, 8) || ' ' || CASE WHEN q.status <> 'published' THEN 'status=' || q.status
                WHEN v.passage_version_id IS NOT NULL THEN 'set question: not a whole, published, current set' ELSE 'version not servable' END)
              FILTER (WHERE ${K14_BAD}))[1:10] offenders
            FROM public.mock_questions mq JOIN public.question_versions v ON v.id = mq.question_version_id JOIN public.questions q ON q.id = v.question_id`, [fxMock.mockId]);
        assert(mk[0].fx === 3, `${mk[0].fx} of 3 QA fixture mock questions in scope`); // GATE-HYGIENE-1
        assert(mk[0].bad === 0, `mock questions not servable: ${mk[0].bad} of ${mk[0].n} — ${JSON.stringify(mk[0].offenders)}`);
        out.push(`mocks ${mk[0].n} assembled (${mk[0].fx} fixture), 0 invalid`);
        return out.join('; ');
      });
    });
  } finally {
    await c.end().catch(() => {});
  }
  finish();
})().catch((e) => { console.error('SUITE ERROR', String(e && e.message ? e.message : e).split('\n')[0].slice(0, 300)); process.exit(1); });

function finish() {
  console.log(`\nQB-KEY-1: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
}
