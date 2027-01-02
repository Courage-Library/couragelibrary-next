#!/usr/bin/env node
/**
 * MOCK-RULES-1 Phase 1 (server-only; decision #105, owner "go Phase 1" 19 Dec 2026). Offline gate: TS transpile + static
 * render + source checks — no DB, no network, no server.
 *   R-01 ranking order: net marks → fewer wrong → less SERVER time → earlier submitted_at; equal on all four = one rank
 *   R-02 first SUBMITTED attempt only (earliest submitted_at); a later attempt is practice (never ranked); excluded
 *        accounts never count, not even toward n
 *   R-03 who is excluded: the shared isTestAccount rule + the team; user_metadata never. RBAC-FIX R-A: the team is the
 *        team tables (teamRolesOf, lib/auth/team-roles.server.ts, loaded on use; a failed read → null, fail closed);
 *        the service passes team = team.has(u.id); app_metadata decides nothing
 *   R-04 service: result page + leaderboard build the same rows (rankRows: test_results + the attempt's server times);
 *        the device-reported time is never read for ranking; the account listing fails closed
 *   T-01 timer: the deadline counts from the page's monotonic anchor (taken at hydration, before the fullscreen gate)
 *   S-01 submit drain: in-flight saves land first, the device queue is flushed in rounds, unsent answers are counted;
 *        the auto schedule fits inside the 30 s save grace; a failed auto-submit retries with capped backoff
 *   S-02 player wiring: drain before the submit request; a manual submit with unsent answers is not sent; both auto
 *        failure paths schedule a retry; the retry button stays
 *   C-01 time caps: a question's time ≤ server time run + grace and ≤ the paper; the attempt total is server time only
 *   E-01 submit route: fixed codes only (400 INVALID_INPUT / 500 SUBMIT_FAILED), never exception text
 *   W-01 result page only READS rewards: no award call in getTestResult; submit still awards once
 *   N-01 the "practice, unranked" note: plain text, shown only for a later attempt, never with a rank
 *   NC-1..4 negative controls (the checks above must catch a broken rule)
 * Run: node scripts/test_mock_rules1_p1.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const info = await fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 1200)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
// RBAC-FIX R-A: the team rule's module (and require-admin) must stay a lazy import in the assessment service
const STATIC_AUTH_IMPORT = /^import [^;]*from "@\/lib\/auth\/(?:team-roles\.server|require-admin)";/m;
const eq = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);

const ts = require('typescript');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
const transpile = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } });
  module._compile(out.outputText, filename);
};
require.extensions['.ts'] = transpile;
require.extensions['.tsx'] = transpile;

const RK = require(path.join(ROOT, 'lib/assessment/ranking.ts'));
const T = require(path.join(ROOT, 'lib/assessment/timer.ts'));
const F = require(path.join(ROOT, 'lib/assessment/finalize.ts'));
const SF = require(path.join(ROOT, 'lib/assessment/submit-flush.ts'));
const PLAYER = 'app/(exam)/mock-tests/[id]/take/player-client.tsx';

const row = (i, o = {}) => ({ userId: `u${i}`, attemptId: `a${i}`, score: 100, wrong: 5, serverSeconds: 1800, submittedAt: `2026-12-01T10:00:${String(i % 60).padStart(2, '0')}Z`, excluded: false, ...o });
const cohort = (n, f = () => ({})) => Array.from({ length: n }, (_, i) => row(i, f(i)));

(async () => {
  await test('R-01 order: net marks → fewer wrong → less server time → earlier submitted_at; a full tie shares the rank', () => {
    const base = row(1);
    assert(RK.compareRank({ ...base, score: 101 }, base) < 0, 'higher net marks first');
    assert(RK.compareRank({ ...base, score: 100, wrong: 4 }, base) < 0, 'same marks: fewer wrong first');
    assert(RK.compareRank({ ...base, serverSeconds: 1700 }, base) < 0, 'same marks + wrong: less server time first');
    assert(RK.compareRank({ ...base, submittedAt: '2026-12-01T09:59:59Z' }, base) < 0, 'all else equal: earlier submission first');
    assert(RK.compareRank({ ...base, attemptId: 'other', userId: 'u2' }, base) === 0, 'equal on all four = a tie');
    assert(RK.compareRank({ ...base, serverSeconds: null }, base) > 0, 'unknown server time ranks after a known one');
    assert(RK.compareRank({ ...base, score: 99, wrong: 0, serverSeconds: 1 }, base) > 0, 'marks outrank wrong / time');
    // 30 students all on 100 marks; wrong answers decide, then time
    const rows = cohort(30, (i) => ({ wrong: i % 3, serverSeconds: 1000 + i }));
    const ranked = RK.rankedCohort(rows);
    assert(ranked[0].row.wrong === 0 && ranked[0].row.serverSeconds === 1000 && ranked[0].rank === 1, 'best: 0 wrong, fastest');
    const ties = RK.rankedCohort([...cohort(29, (i) => ({ score: i })), row(40, { score: 28, wrong: 5, serverSeconds: 1800, submittedAt: row(28).submittedAt })]);
    const t = ties.filter((x) => x.row.score === 28);
    assert(t.length === 2 && t[0].rank === t[1].rank && t[0].rank === 1 && ties.find((x) => x.row.score === 27).rank === 3, `a full tie shares one rank: ${JSON.stringify(t.map((x) => x.rank))}`);
    return 'marks · wrong · server time · submitted_at · ties';
  });

  await test('R-02 first SUBMITTED attempt only; a later attempt is practice; excluded accounts never count', () => {
    const rows = cohort(30, (i) => ({ score: i }));
    // u5 retakes later with a top score: still ranked by the first attempt; the retake gets no standing
    rows.push(row(5, { attemptId: 'a5-retake', score: 999, submittedAt: '2026-12-02T10:00:00Z' }));
    eq(RK.attemptStanding(rows, 'a5'), { standing: { rank: 25, percentile: 17, n: 30 }, firstAttempt: true }, 'first attempt ranked (24 above, 5 of 29 below)');
    eq(RK.attemptStanding(rows, 'a5-retake'), { standing: null, firstAttempt: false }, 'retake: practice, unranked');
    assert(RK.rankedCohort(rows).every((x) => x.row.attemptId !== 'a5-retake'), 'the retake is not on the board');
    // "first" = earliest submitted_at, not the row order
    const early = row(6, { attemptId: 'a6-early', score: 1, submittedAt: '2026-11-01T00:00:00Z' });
    assert(!RK.isFirstSubmittedAttempt([...rows, early], 'a6') && RK.isFirstSubmittedAttempt([...rows, early], 'a6-early'), 'earliest submitted_at is the first attempt');
    // excluded students do not reach n and get no standing
    const withQa = [...cohort(29, (i) => ({ score: i })), row(70, { excluded: true, score: 50 })];
    eq(RK.attemptStanding(withQa, 'a3').standing, null, '29 real + 1 excluded → below the threshold');
    eq(RK.attemptStanding([...cohort(30), row(71, { excluded: true })], 'a71').standing, null, 'an excluded account gets no standing');
    return 'first attempt · retake unranked · exclusion';
  });

  await test('R-03 excluded: shared isTestAccount + team (team tables); never user_metadata; one team rule', () => {
    const { TEST_ACCOUNT_DOMAINS } = require(path.join(ROOT, 'lib/admin/test-accounts.ts'));
    for (const d of TEST_ACCOUNT_DOMAINS) assert(RK.isRankingExcluded({ email: `someone${d}` }), `${d} excluded`);
    assert(RK.isRankingExcluded({ email: 'a@example.com', team: true }), 'team excluded');
    assert(!RK.isRankingExcluded({ email: 'a@example.com', team: false }) && !RK.isRankingExcluded({ email: 'a@other.test', team: false }) && !RK.isRankingExcluded(null), 'students, other .test domains and unknown accounts count');
    assert(!RK.isRankingExcluded({ email: 'a@example.com', team: false, user_metadata: { role: 'admin' } }), 'user_metadata is never read (#60)');
    const rk = code(read('lib/assessment/ranking.ts'));
    assert(/import \{ isTestAccount \} from "\.\.\/admin\/test-accounts";/.test(rk) && !/app_metadata|user_metadata|appRole|isTestAccountEmail|\\\.test\$/.test(rk), 'the shared test rule, no local role or test-domain copy');
    // RBAC-FIX R-A (updated with intent): the team flag comes from THE team rule (teamRolesOf, lib/auth/team-roles.server.ts
    // — the team tables via service-role fn_team_roles_of; resolveRole / app_metadata roles are gone)
    const svc = code(read('services/assessment.service.ts'));
    // loaded on use inside accountFlags' try (worker size: a static auth import inlined into ~40 routes)
    const flagsFn = svc.slice(svc.indexOf('private static async accountFlags('), svc.indexOf('private static async leaderboardOptIns('));
    assert(!STATIC_AUTH_IMPORT.test(svc), 'no static import of team-roles.server / require-admin in the service (worker size)');
    assert(/try \{\s*(?:\/\/[^\n]*\n\s*)*const \{ teamRolesOf \} = await import\("@\/lib\/auth\/team-roles\.server"\);/.test(flagsFn), 'teamRolesOf is loaded inside the try of accountFlags (a failed load → null, fail closed)');
    assert(/const team = await teamRolesOf\(data\.users\.map\(\(u\) => u\.id\)\);\s*if \(!team\) return null;/.test(flagsFn), 'a failed team read → null (fail closed)');
    assert(/isRankingExcluded\(\{ email: u\.email, team: team\.has\(u\.id\) \}\)/.test(flagsFn) && !/app_metadata|user_metadata/.test(flagsFn), 'service: team = team.has(u.id); no auth metadata');
    assert(!fs.existsSync(path.join(ROOT, 'lib/auth/role.ts')), 'no second role module');
    assert(!/isTestAccountEmail/.test(code(read('services/assessment.service.ts')) + code(read('lib/assessment/result-analysis.ts'))), 'the old .test-only rule is gone');
    return `${TEST_ACCOUNT_DOMAINS.length} domains + team`;
  });

  await test('R-04 service: one row builder for page + board; server time; no device time; fails closed', () => {
    const svc = code(read('services/assessment.service.ts'));
    const rows = svc.slice(svc.indexOf('private static rankRows('), svc.indexOf('private static async realCohortStanding('));
    assert(/serverSeconds: serverAttemptSeconds\(a\.started_at, a\.submitted_at, durationMinutes\)/.test(rows) && /if \(!a \|\| a\.user_id !== tr\.user_id \|\| !a\.submitted_at\) continue;/.test(rows), 'server time from the attempt; no attempt → no row');
    assert(!/time_spent_seconds/.test(rows), 'device time never read');
    const page = svc.slice(svc.indexOf('static async getTestResult('), svc.indexOf('private static rankRows('));
    // MOCK-RULES 2a: + the practice ids (is_practice); unreadable → no standing (checked in MOCK-RULES2A P-01)
    assert(/const cohortRows = AssessmentService\.rankRows\(allTestResultsRes\.data \|\| \[\], cohortAttempts \|\| \[\], Number\(mt\.duration_minutes\) \|\| 0, practiceIds \?\? new Set\(\)\);/.test(page), 'result page builds the shared rows');
    assert(/\.in\("status", \["submitted", "auto_submitted", "completed", "evaluated"\]\)/.test(page), 'submitted attempts only');
    const board = svc.slice(svc.indexOf('static async getTestLeaderboard('));
    assert(/AssessmentService\.rankRows\(results, attemptsData \?\? \[\]/.test(board), 'board builds the same rows');
    const flags = svc.slice(svc.indexOf('private static async accountFlags('), svc.indexOf('private static async leaderboardOptIns('));
    assert(/if \(page > 20\) return null;/.test(flags) && /if \(error\) return null;/.test(flags) && /catch \{\s*return null;\s*\}/.test(flags), 'account listing fails closed (no migration in Phase 1)');
    return 'rankRows ×2 · server time · fail closed';
  });

  await test('T-01 timer: deadline from the page anchor (hydration, before the gate), not the mount', () => {
    eq(T.anchoredDeadlineMs(3600, 10_000, 70_000), 3_610_000, '60 s on the gate are not added back');
    eq(T.anchoredDeadlineMs(3600, null, 70_000), 3_670_000, 'no anchor → now');
    const timer = code(read('components/assessment/assessment-timer.tsx'));
    assert(/anchoredDeadlineMs\(initialRemainingSeconds, anchorMs, monotonicNowMs\(\)\)/.test(timer) && !/Date\.now\(\)/.test(timer), 'timer anchors on the page anchor, monotonic');
    const p = read(PLAYER);
    assert(/anchorMs=\{pageAnchorMs\}/.test(p) && p.indexOf('const [pageAnchorMs]') < p.indexOf('if (!isExamStarted) {'), 'player anchors before the gate');
  });

  await test('S-01 drain: in-flight first, rounds until empty, unsent counted; auto fits the grace; capped retry', async () => {
    const log = [];
    let inFlight = 2;
    let queue = 3;
    let flushes = 0;
    const deps = {
      inFlight: () => inFlight,
      flush: async () => { log.push(`flush(${queue})`); if (++flushes === 2) throw new Error('offline'); queue = Math.max(0, queue - 2); },
      pending: () => queue,
      sleep: async (ms) => { log.push(`sleep ${ms}`); if (ms === SF.IN_FLIGHT_POLL_MS) inFlight--; },
    };
    const r = await SF.drainBeforeSubmit(deps, SF.MANUAL_SUBMIT_WAITS_MS);
    eq(r, { unsent: 0, rounds: 3 }, 'drained over three rounds (one offline round)');
    assert(log.indexOf('sleep 100') < log.findIndex((x) => x.startsWith('flush')) && log.filter((x) => x === 'sleep 100').length === 2, `waits for the 2 in-flight saves before the first flush: ${log.join(', ')}`);
    let stuck = 4;
    const r2 = await SF.drainBeforeSubmit({ inFlight: () => 0, flush: async () => {}, pending: () => stuck, sleep: async () => {} }, SF.MANUAL_SUBMIT_WAITS_MS);
    eq(r2, { unsent: 4, rounds: SF.MANUAL_SUBMIT_WAITS_MS.length }, 'a queue that never drains → unsent counted after every round');
    let polls = 0;
    await SF.drainBeforeSubmit({ inFlight: () => 1, flush: async () => { stuck = 0; }, pending: () => stuck, sleep: async (ms) => { if (ms === SF.IN_FLIGHT_POLL_MS) polls++; } }, [0]);
    assert(polls === SF.IN_FLIGHT_POLLS, 'a stuck in-flight save never blocks forever');
    const { SAVE_GRACE_SECONDS } = F;
    // worst case of the auto drain (all pauses + the whole in-flight budget) stays within half the save grace
    const autoWorst = SF.AUTO_SUBMIT_WAITS_MS.reduce((x, y) => x + y, 0) + SF.IN_FLIGHT_POLLS * SF.IN_FLIGHT_POLL_MS;
    assert(autoWorst <= (SAVE_GRACE_SECONDS * 1000) / 2, `auto drain worst case ${autoWorst} ms ≤ half the save grace`);
    let budget = 0;
    await SF.drainBeforeSubmit({ inFlight: () => 1, flush: async () => {}, pending: () => 1, sleep: async (ms) => { if (ms === SF.IN_FLIGHT_POLL_MS) budget++; } }, SF.AUTO_SUBMIT_WAITS_MS);
    assert(budget === SF.IN_FLIGHT_POLLS, `one in-flight budget for the whole drain, not per round: ${budget}`);
    eq([0, 1, 2, 3, 4, 9, 10].map(SF.autoSubmitRetryMs), [2000, 4000, 8000, 16000, 30000, 30000, null], 'retry 2 s → 30 s cap, stops after 10');
    return 'in-flight · rounds · unsent · retry';
  });

  await test('S-02 player: drain before the submit request; manual with unsent stops; auto failures retry', () => {
    const p = code(read(PLAYER));
    const fn = p.slice(p.indexOf('const handleSubmitAttempt = useCallback('), p.indexOf('// Palette Items Calculation') > 0 ? p.indexOf('const paletteItems') : undefined);
    assert(fn.indexOf('await drainBeforeSubmit(') > 0 && fn.indexOf('await drainBeforeSubmit(') < fn.indexOf('fetch("/api/assessment/submit-attempt"'), 'drain before the submit request');
    assert(/isAutoSubmit \? AUTO_SUBMIT_WAITS_MS : MANUAL_SUBMIT_WAITS_MS/.test(fn) && /if \(!isAutoSubmit && drained\.unsent > 0\) throw new Error\("ANSWERS_NOT_SAVED"\);/.test(fn), 'manual with unsent answers is not sent');
    assert(/inFlight: \(\) => syncRef\.current\?\.inFlightCount\(\) \?\? 0/.test(fn), 'waits for the autosave engine');
    assert((fn.match(/else scheduleAutoSubmitRetry\(\);/g) || []).length === 2, 'both auto failure paths retry');
    assert(/if \(isSubmittingRef\.current\) return;/.test(fn), 'one submit at a time (a retry during a submit is a no-op)');
    assert(/submitRef\.current = \(isAutoSubmit\) => void handleSubmitAttempt\(isAutoSubmit\);/.test(p) && /setTimeout\(\(\) => submitRef\.current\(true\), ms\)/.test(p), 'retry calls the latest submit');
    assert(/data-retry-submit=""/.test(read(PLAYER)), 'the retry button stays');
    const sync = code(read('lib/assessment/answer-sync.ts'));
    assert(/inFlightCount: \(\) => \[\.\.\.pending\.values\(\)\]\.filter\(\(p\) => p\.inFlight\)\.length/.test(sync), 'engine reports in-flight saves');
  });

  await test('C-01 time caps: question time ≤ server time run + grace and ≤ paper; total = server time only', () => {
    const start = '2026-12-01T10:00:00.000Z';
    const at = (s) => new Date(Date.parse(start) + s * 1000);
    eq(F.capQuestionSeconds(500, start, 60, at(100)), 130, 'capped at time run + 30 s grace');
    eq(F.capQuestionSeconds(99999, start, 60, at(7200)), 3600, 'capped at the paper');
    eq(F.capQuestionSeconds(42, start, 60, at(600)), 42, 'a real value stays');
    eq([F.capQuestionSeconds(-5, start, 60, at(600)), F.capQuestionSeconds(Number.NaN, start, 60, at(600)), F.capQuestionSeconds(5, 'bad', 60, at(600))], [0, 0, 0], 'invalid → 0');
    eq(F.serverAttemptSeconds(start, '2026-12-01T10:30:00.000Z', 60), 1800, 'submitted − started');
    eq(F.serverAttemptSeconds(start, '2026-12-01T12:00:00.000Z', 60), 3600, 'capped at the paper');
    eq(F.serverAttemptSeconds(start, null, 60), null, 'not submitted → null');
    const svc = code(read('services/assessment.service.ts'));
    assert(/time_spent_seconds: capQuestionSeconds\(timeSpentSeconds, att\.started_at, duration\),/.test(svc), 'save caps the device time');
    assert(/const finalDurationSeconds = serverAttemptSeconds\(attempt\.started_at, submittedAtIso, Number\(testData\.duration_minutes\) \|\| 0\) \?\? 0;/.test(svc) && !/totalTimeSpent|Math\.max\(authoritativeWallClockSeconds/.test(svc), 'total = server time only');
  });

  await test('E-01 submit route: fixed codes only, never exception text', () => {
    const r = code(read('app/api/assessment/submit-attempt/route.ts'));
    assert(/code: "INVALID_INPUT" \}, \{ status: 400 \}/.test(r) && /code: "SUBMIT_FAILED" \}, \{ status: 500 \}/.test(r), 'fixed codes');
    assert(!/err\.message|\.message\b|String\(err\)/.test(r), 'no exception text in a response');
    assert(/if \(typeof attemptId !== "string" \|\| attemptId\.length === 0\)/.test(r), 'attemptId validated');
  });

  await test('W-01 the result page only READS rewards; submit awards once', () => {
    const svc = code(read('services/assessment.service.ts'));
    const page = svc.slice(svc.indexOf('static async getTestResult('), svc.indexOf('private static rankRows('));
    assert(!/GamificationService\./.test(page), 'no reward write on a page view');
    assert(/completionReason: "Reward verification pending"/.test(page), 'a missing event shows as pending');
    const submit = svc.slice(svc.indexOf('static async submitTestAttempt('), svc.indexOf('static async getTestResult('));
    assert((submit.match(/GamificationService\.awardMockCompletionReward\(/g) || []).length === 1, 'submit awards (coins frozen, streak / badge recorded there)');
    assert((svc.match(/GamificationService\.awardMockCompletionReward\(/g) || []).length === 1, 'nowhere else');
  });

  await test('N-01 the note: plain text for a later attempt only, never with a rank', () => {
    const React = require('react');
    const { renderToStaticMarkup } = require('react-dom/server');
    // UI-3: the result page is components/assessment/result-view.tsx (server); the position is the band (D1) before the note
    const rv = code(read('components/assessment/result-view.tsx'));
    assert(/\) : unrankedPractice \? \(/.test(rv) && /data-rank-note="practice"/.test(rv), 'note branch after the standing branch');
    const note = rv.slice(rv.indexOf('data-rank-note="practice"'), rv.indexOf('</span>', rv.indexOf('data-rank-note="practice"')));
    assert(/Practice attempt, unranked\. Only your first attempt of a mock is ranked\./.test(note) && !/<(a|Link|button|strong|Icon)\b/.test(note), 'plain text, no link / emphasis');
    const svcTypes = read('services/assessment.service.ts');
    assert(/unrankedPractice: boolean;/.test(svcTypes), 'typed on the summary');
    assert(typeof React.createElement === 'function' && typeof renderToStaticMarkup === 'function', 'react available');
  });

  // ---------------- negative controls: a broken rule must be caught
  await test('NC-1 negative control: ranking a retake (latest attempt) would change the standing → R-02 catches it', () => {
    const rows = [...cohort(30, (i) => ({ score: i })), row(5, { attemptId: 'a5-retake', score: 999, submittedAt: '2026-12-02T10:00:00Z' })];
    const latestFirst = rows.map((r) => (r.attemptId === 'a5-retake' ? { ...r, submittedAt: '2026-11-01T00:00:00Z' } : r));
    assert(RK.attemptStanding(latestFirst, 'a5-retake').firstAttempt === true, 'with the retake first in time it would rank → the R-02 expectation would fail');
  });
  await test('NC-2 negative control: a .test-only rule would rank @couragelibrary.internal → R-03 catches it', () => {
    const old = (e) => /\.test$/i.test(String(e ?? ''));
    assert(!old('ops@couragelibrary.internal') && RK.isRankingExcluded({ email: 'ops@couragelibrary.internal', team: false }), 'the shared rule differs from the old one on .internal');
  });
  await test('NC-3 negative control: accuracy-first order differs from wrong-first → R-01 catches it', () => {
    const a = row(1, { wrong: 2 });
    const b = row(2, { wrong: 3, serverSeconds: 10 });
    assert(RK.compareRank(a, b) < 0 && b.serverSeconds < a.serverSeconds, 'fewer wrong beats faster: a time-first order would invert it');
  });
  await test('NC-4 negative control: a drain that ignores unsent answers → S-01 catches it', async () => {
    const r = await SF.drainBeforeSubmit({ inFlight: () => 0, flush: async () => { throw new Error('offline'); }, pending: () => 2, sleep: async () => {} }, [0]);
    assert(r.unsent === 2, 'unsent reported, so the player refuses a manual submit');
  });
  await test('NC-5 negative control: a static team-roles.server (or require-admin) import in the service → R-03 catches it', () => {
    const svc = code(read('services/assessment.service.ts'));
    for (const line of ['import { teamRolesOf } from "@/lib/auth/team-roles.server";', 'import { requireAdmin } from "@/lib/auth/require-admin";']) {
      const broken = line + '\n' + svc;
      assert(STATIC_AUTH_IMPORT.test(broken) && !STATIC_AUTH_IMPORT.test(svc), `the R-03 static-import check fails on the broken variant (${line}) and passes on the real file`);
    }
  });

  console.log(`\nMOCK-RULES1-P1: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
