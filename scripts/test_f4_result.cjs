#!/usr/bin/env node
/**
 * F4 — result & analysis page (R1, R3, R4, R5, R10, R12). Offline gate: TS transpile + module mocks + static render.
 *   F4-01 takeaway rules are deterministic: biggest topic loss → pacing → penalty → 2nd topic; ≤ 3; exact marks
 *   F4-02 topic takeaway links to F2 topic practice only when the topic can be practised; else a review filter
 *   F4-03 pacing / penalty thresholds (end-of-paper skips, time ran out, negative marking share) and the fallbacks
 *   F4-04 percentile threshold: null below RANK_MIN_COHORT real students (test accounts / retakes excluded); exact rank
 *   F4-05 trend: abandoned attempts never shown; null below 2; a later retake is not "previous"
 *   F4-06 review filters All / Wrong / Skipped / Marked (keyless questions never "wrong")
 *   F4-07 page (UI-3 layout, owner D1–D10 1 Jan 2027): section order, ONE primary action in summary + next step, no amber, standing
 *         omitted entirely when null and a BAND only when real (never a rank number, "of N" or the percentile number), no
 *         fabricated numbers (score card shows the server values; no average / topper / estimated rank)
 *   F4-08 builder: standing from cohortStanding (fail closed), trend excludes abandoned, practice links behind the flag
 * Run: node scripts/test_f4_result.cjs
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
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 1500)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
const eq = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m || 'not equal'}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);

// ---------- TS loader + mocks ----------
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
// UI-3: CSS Modules → class name = its key
require.extensions['.css'] = (module) => {
  module.exports = new Proxy({}, { get: (_, k) => (k === '__esModule' ? false : typeof k === 'string' ? k : undefined) });
};
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const h = React.createElement;
const MOCKS = {
  'server-only': {},
  'next/link': { __esModule: true, default: ({ href, children, prefetch: _p, ...rest }) => h('a', { href, ...rest }, children) },
  '@/components/practice/report-question-button': { ReportQuestionButton: () => h('button', { 'data-report-question': '' }, 'Report this question') },
  // RESULT-UX-1: the page now reads its review filter from the URL, imports its CSS and the Memory Lock action
  'next/navigation': { useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push() {}, replace() {} }) },
  '@/lib/coins/flag-context': { useCoinsEnabled: () => false },
  // UI-3: the result page is server-rendered with one client review (components/assessment/result-view.tsx + result-review.tsx)
  'next/image': { __esModule: true, default: (p) => h('img', { src: p.src, alt: p.alt }) },
  '@/app/(site)/memory-lock/actions': { addToMemoryLockAction: async () => 'ADDED' },
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(MOCKS, request)) return MOCKS[request];
  return origLoad.call(this, request, parent, isMain);
};

const RA = require(path.join(ROOT, 'lib/assessment/result-analysis.ts'));
// UI-3 (1 Jan 2027, re-pointed, rule kept): the review filters live in review-filter.ts (built on RA.isWrong / isSkipped)
const RF = require(path.join(ROOT, 'lib/assessment/review-filter.ts'));
const { RANK_MIN_COHORT } = require(path.join(ROOT, 'lib/assessment/display-rules.ts'));

// ---------- fixtures ----------
const T = { td: 'aaaaaaaa-0000-4000-8000-000000000001', pct: 'aaaaaaaa-0000-4000-8000-000000000002', syn: 'aaaaaaaa-0000-4000-8000-000000000003' };
let order = 0;
const q = (o) => ({
  questionOrder: ++order,
  sectionName: 'Quantitative Aptitude',
  topicId: null,
  topicName: null,
  selectedOption: 'A',
  correctOption: 'A',
  isCorrect: true,
  isMarked: false,
  marks: 2,
  marksAwarded: 2,
  ...o,
});
const wrong = (o) => q({ selectedOption: 'B', isCorrect: false, marksAwarded: -0.5, ...o });
const skip = (o) => q({ selectedOption: null, isCorrect: false, marksAwarded: 0, ...o });
function paper() {
  order = 0;
  return [
    // Time & Distance: 5 of 9 wrong → lost 5 × (2 + 0.5) = 12.5
    ...[1, 2, 3, 4].map(() => q({ topicId: T.td, topicName: 'Time and Distance' })),
    ...[1, 2, 3, 4, 5].map(() => wrong({ topicId: T.td, topicName: 'Time and Distance' })),
    // Percentage: 2 of 3 wrong → lost 5
    q({ topicId: T.pct, topicName: 'Percentage' }),
    ...[1, 2].map(() => wrong({ topicId: T.pct, topicName: 'Percentage' })),
    // Synonyms: 1 wrong only (below topicMinWrong)
    wrong({ sectionName: 'English', topicId: T.syn, topicName: 'Synonyms' }),
    // keyless question answered: never "wrong"
    q({ correctOption: null, selectedOption: 'C', isCorrect: false, marksAwarded: 0, topicId: T.syn, topicName: 'Synonyms' }),
    ...Array.from({ length: 6 }, () => q({ sectionName: 'English' })),
    // end of the paper: 4 skipped in the last 5 (tail = max(5, ceil(25 × 0.2)) = 5)
    q({ sectionName: 'English', isMarked: true }),
    ...[1, 2, 3, 4].map(() => skip({ sectionName: 'English', isMarked: false })),
  ];
}
const input = (o = {}) => ({ questions: paper(), maxScore: 50, accuracyPercentage: 61.9, timeUsedSeconds: 1200, durationMinutes: 60, examSlug: 'ssc-cgl', practiceTopicIds: new Set([T.td]), ...o });

(async () => {
  await test('F4-01 takeaways are deterministic, ordered and exact', () => {
    const a = RA.buildTakeaways(input());
    const b = RA.buildTakeaways(input());
    eq(a, b, 'same attempt → same takeaways');
    eq(a.map((t) => t.kind), ['TOPIC', 'PACING', 'PENALTY'], 'order');
    assert(a.length <= 3, '≤ 3');
    assert(a[0].text === 'Time and Distance (Quantitative Aptitude) cost you 12.5 marks: 5 of 9 wrong.', a[0].text);
    assert(a[1].text.startsWith('You left 4 of the last 5 questions unanswered.'), a[1].text);
    // penalty: 8 wrong (keyless excluded) × 0.5 = 4 ≥ 5% of 50 (2.5)
    assert(a[2].text.startsWith('Negative marking cost you 4 marks on 8 wrong answers (accuracy 61.9%).'), a[2].text);
    eq(RA.negativeMarksLost(paper()), 4, 'negative marks lost from evaluated marks');
    const losses = RA.topicLosses(paper());
    eq(losses.map((t) => [t.topicName, t.wrong, t.total, t.lost]), [['Time and Distance', 5, 9, 12.5], ['Percentage', 2, 3, 5]], 'topic losses (Synonyms: 1 wrong, keyless excluded)');
    // tie-break: equal loss → more wrong → name
    const tie = RA.topicLosses([wrong({ topicId: 'b', topicName: 'Beta', marks: 3, marksAwarded: -1 }), wrong({ topicId: 'b', topicName: 'Beta', marks: 3, marksAwarded: -1 }), wrong({ topicId: 'a', topicName: 'Alpha', marks: 3, marksAwarded: -1 }), wrong({ topicId: 'a', topicName: 'Alpha', marks: 3, marksAwarded: -1 })]);
    eq(tie.map((t) => t.topicName), ['Alpha', 'Beta'], 'tie broken by name');
    return a.map((t) => t.kind).join(' → ');
  });

  await test('F4-02 practice link only when the topic can be practised; primary = top takeaway action', () => {
    const a = RA.buildTakeaways(input());
    eq(a[0].action, { kind: 'practice', href: '/practice/session?topic=aaaaaaaa-0000-4000-8000-000000000001&exam=ssc-cgl&n=10', label: 'Practice Time and Distance' }, 'practice action');
    eq(RA.primaryAction(a), a[0].action, 'primary = top takeaway action');
    const off = RA.buildTakeaways(input({ practiceTopicIds: new Set() }));
    eq(off[0].action, { kind: 'filter', filter: 'wrong', label: 'Review wrong answers' }, 'no practice → review filter, never a dead link');
    // 2nd topic fills the 3rd slot when pacing or penalty does not qualify
    const calm = RA.buildTakeaways(input({ questions: paper().map((x) => (x.selectedOption === null ? { ...x, selectedOption: 'A', isCorrect: true, marksAwarded: 2 } : x)), maxScore: 500 }));
    eq(calm.map((t) => t.kind), ['TOPIC', 'TOPIC'], 'no pacing / penalty → two topics');
    assert(calm[1].text.startsWith('Percentage (Quantitative Aptitude) cost you 5 marks: 2 of 3 wrong.'), calm[1].text);
  });

  await test('F4-03 pacing / penalty thresholds and fallbacks', () => {
    // time ran out (≥ 98%) with 3 skipped spread out (not end-heavy)
    order = 0;
    const spread = [skip(), ...Array.from({ length: 8 }, () => q()), skip(), ...Array.from({ length: 8 }, () => q()), skip(), ...Array.from({ length: 6 }, () => q())];
    const base = { questions: spread, maxScore: 50, accuracyPercentage: 100, durationMinutes: 60, examSlug: null, practiceTopicIds: new Set() };
    assert(RA.pacingTakeaway({ ...base, timeUsedSeconds: 3000 }) === null, 'not end-heavy, time left → no pacing');
    const ran = RA.pacingTakeaway({ ...base, timeUsedSeconds: 3600 * 0.98 });
    assert(ran && ran.text.startsWith('Time ran out with 3 questions unanswered.'), ran && ran.text);
    // penalty below 5% of max → none
    assert(RA.penaltyTakeaway(input({ maxScore: 200 })) === null, 'penalty under 5% of max');
    // fallbacks
    order = 0;
    eq(RA.buildTakeaways({ ...base, questions: [wrong(), q(), q()], timeUsedSeconds: 10 }).map((t) => [t.kind, t.text]), [['REVIEW', 'Read the explanation for each of your 1 wrong answer.']], 'review fallback');
    order = 0;
    eq(RA.buildTakeaways({ ...base, questions: [q(), q()], timeUsedSeconds: 10 }).map((t) => [t.kind, t.action]), [['CLEAN', null]], 'clean: no action');
  });

  await test('F4-04 percentile only from ≥ RANK_MIN_COHORT real students; exact rank', () => {
    // MOCK-RULES-1 P1 (updated with intent): the rule lives in lib/assessment/ranking.ts (first submitted attempt only;
    // shared isTestAccount + team excluded; #105 order). The order itself is pinned in scripts/test_mock_rules1_p1.cjs.
    const RK = require(path.join(ROOT, 'lib/assessment/ranking.ts'));
    assert(RANK_MIN_COHORT === 30, 'threshold 30');
    const row = (i, score, extra = {}) => ({ userId: `u${i}`, attemptId: `a${i}`, score, wrong: 0, serverSeconds: 600, submittedAt: `2026-10-${String(1 + (i % 28)).padStart(2, '0')}T00:00:${String(i % 60).padStart(2, '0')}Z`, excluded: false, ...extra });
    const twentyNine = Array.from({ length: 29 }, (_, i) => row(i, i));
    assert(RK.attemptStanding(twentyNine, 'a5').standing === null, '29 students → omitted');
    // 30 rows but one is a QA account and one student appears twice (retake) → 28 real students → omitted
    const padded = [...Array.from({ length: 28 }, (_, i) => row(i, i)), row(90, 50, { excluded: true }), { ...row(3, 99), attemptId: 'a3-retake', submittedAt: '2026-11-30T00:00:00Z' }];
    assert(RK.attemptStanding(padded, 'a3').standing === null, 'test accounts + retakes do not count toward n');
    const thirty = Array.from({ length: 30 }, (_, i) => row(i, i));
    eq(RK.attemptStanding(thirty, 'a10').standing, { rank: 20, percentile: 34, n: 30 }, '30 students: 19 higher, 10 of 29 others lower');
    eq(RK.attemptStanding(thirty, 'a29').standing, { rank: 1, percentile: 100, n: 30 }, 'top');
    const retake = [...thirty, { ...row(10, 29.5), attemptId: 'a10-retake', submittedAt: '2026-12-01T00:00:00Z' }];
    eq(RK.attemptStanding(retake, 'a10-retake'), { standing: null, firstAttempt: false }, 'a later attempt is practice: never ranked');
    assert(RK.isRankingExcluded({ email: 'qa-student@courage-library.test', team: false }) && RK.isRankingExcluded({ email: 'ops@couragelibrary.internal', team: false }) && RK.isRankingExcluded({ email: 'x@example.com', team: true }) && !RK.isRankingExcluded({ email: 'someone@example.com', team: false }), 'shared test-account rule + team excluded');
    return 'n<30 → null; n=30 exact; retake unranked';
  });

  await test('F4-05 trend: abandoned never shown, null below 2, later retakes excluded', () => {
    const r = (id, status, at, score) => ({ attemptId: id, status, mockTitle: `Mock ${id}`, submittedAt: at, score, maxScore: 100, accuracy: 50 });
    eq(RA.buildTrend([r('a', 'abandoned', '2026-10-01', 10), r('b', 'submitted', '2026-10-02', 20)], 'b'), null, 'one scored attempt (the other abandoned) → null');
    const t = RA.buildTrend([r('a', 'submitted', '2026-10-01', 10), r('x', 'abandoned', '2026-10-02', 99), r('b', 'submitted', '2026-10-03', 40), r('c', 'submitted', '2026-10-04', 70)], 'b');
    eq(t.map((p) => [p.attemptId, p.scorePct, p.isCurrent]), [['a', 10, false], ['b', 40, true]], 'abandoned excluded; later retake c not "previous"');
  });

  await test('F4-06 review filters', () => {
    const qs = paper();
    const c = RF.reviewCounts(qs);
    eq(c, { all: 25, wrong: 8, skipped: 4, marked: 1 }, 'counts');
    assert(RF.filterReview(qs, 'wrong').every((x) => x.correctOption !== null && x.selectedOption !== null && !x.isCorrect), 'wrong = answered, keyed, incorrect');
    assert(!RF.filterReview(qs, 'wrong').some((x) => x.correctOption === null), 'keyless never wrong');
    eq(RF.filterReview(qs, 'marked').length, 1, 'marked');
    eq(RF.REVIEW_FILTERS.map((f) => f.label), ['All', 'Wrong', 'Skipped', 'Marked'], 'filter labels');
  });

  // ---------- page render ----------
  const { ResultView } = require(path.join(ROOT, 'components/assessment/result-view.tsx'));
  const view = (data) => h(ResultView, { data, coinsEnabled: false, initialFilter: 'wrong', initialQ: null });
  const review = paper().map((x, i) => ({ ...x, mockQuestionId: `mq${i}`, questionId: null, questionVersionId: null, questionText: `Question ${i + 1}`, options: [{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }], explanation: null, topicSlug: null }));
  const fixture = (o = {}) => ({
    result: { id: 'r', attemptId: 'att', totalQuestions: 24, attemptedCount: 20, correctCount: 12, incorrectCount: 8, unansweredCount: 4, totalScore: 20, maxScore: 48, accuracyPercentage: 60, timeSpentSeconds: 2730, rank: null, percentile: null },
    test: { id: 'mock1', title: 'SSC CGL Mock 1', durationMinutes: 60, totalQuestions: 25, totalMarks: 50 },
    standing: null,
    security: { candidateId: 'u', maskedId: 'CL••••ABCD', attemptIdShort: 'ATT123', examTitle: 'SSC CGL Mock 1', timestamp: '25 Oct 2026, 4:30 pm' },
    rewards: null,
    insights: { strongestSection: null, weakestSection: null, accuracyLevel: '', speedSecondsPerQuestion: 0, reviewCount: 8 },
    analysis: { negativeMarksLost: 4, takeaways: RA.buildTakeaways(input()), trend: null, examSlug: 'ssc-cgl', memoryLockEnabled: false, trendGroup: null, practiceTopicIds: [T.td], practiceEnabled: true },
    sections: [
      { id: 's1', sectionName: 'Quantitative Aptitude', totalQuestions: 12, attemptedCount: 12, correctCount: 5, incorrectCount: 7, unansweredCount: 0, sectionScore: 6.5, maxScore: 24, accuracyPercentage: 41.67, timeSpentSeconds: 1500 },
      { id: 's2', sectionName: 'English', totalQuestions: 12, attemptedCount: 8, correctCount: 7, incorrectCount: 1, unansweredCount: 4, sectionScore: 13.5, maxScore: 24, accuracyPercentage: 87.5, timeSpentSeconds: 1230 },
    ],
    reviewQuestions: review,
    ...o,
  });
  const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

  // UI-3 (re-pointed, rules kept; owner D1–D10, 1 Jan 2027): the page layout is the approved mockup tab "Mock result"
  // (gated in full by scripts/test_result_ux1.cjs and scripts/test_ui3_player.cjs); F4 keeps its own rules on it — server
  // numbers only, ONE primary action in the summary / next-step area, no amber, no cohort numbers without a real standing,
  // and with one only the band (D1: no rank number, no "of N", no percentile number).
  await test('F4-07 page: order, one primary, no amber, standing omitted when null, server numbers only', () => {
    const html = renderToStaticMarkup(view(fixture()));
    const order = [...html.matchAll(/data-result-section="([\w-]+)"/g)].map((m) => m[1]);
    eq(order, ['summary', 'next-step', 'topics', 'sections', 'review'], 'section order (no past attempts without a series)');
    const top = html.slice(html.indexOf('data-result-section="summary"'), html.indexOf('data-result-section="topics"'));
    eq((top.match(/class="sui-primary"/g) || []).length, 1, 'exactly one primary action in the summary + next step');
    const ambers = html.match(/\b(?:bg|text|border|border-l|from|to|via|ring)-(?:accent|amber|yellow|warning)-\d+|cl-timer-amber/g) || [];
    eq(ambers.length, 0, `ambers: ${ambers.join(', ')}`);
    const t = text(html);
    assert(!/\b(average|topper|highest score|all india)\b/i.test(t) && !/Rank \d|percentile \d|\d+(st|nd|rd|th) percentile/i.test(t) && !/data-standing/.test(html), 'no standing / cohort numbers when standing is null');
    for (const s of ['>20<', 'of 48 marks', 'wrong (−4)', 'skipped', 'time used 45:30', '>12<', '>8<', '>4<']) assert(html.includes(s) || t.includes(s), `score card misses "${s}"`);
    assert(t.includes('6.5 / 24') && t.includes('41.7%') && t.includes('2m 05s per question'), 'section numbers visible (not colour-only)');
    assert(/data-filter-count="all">25</.test(html) && /data-filter-count="wrong">8</.test(html) && /data-filter-count="skipped">4</.test(html), 'filter counts');
    // the standing renders only with real data, as a band (D1): percentile 34 → "Keep going", 81 → "Top 25%"; never 20 / 30 / 34
    const withAll = renderToStaticMarkup(view(fixture({ standing: { rank: 20, percentile: 34, n: 30 } })));
    const tw = text(withAll);
    assert(/data-band="Keep going"/.test(withAll) && !/Rank 20|of 30|percentile|\b34\b/i.test(tw), 'standing is the band only');
    const top25 = renderToStaticMarkup(view(fixture({ standing: { rank: 5, percentile: 81, n: 30 } })));
    assert(/data-band="Top 25%"/.test(top25) && !/\b81\b/.test(text(top25)), 'percentile 81 → "Top 25%", number hidden');
    return `${order.join(' → ')}; ambers ${ambers.length}`;
  });

  await test('F4-08 builder wiring: cohort gate (fail closed), abandoned excluded, practice behind the flag', () => {
    const svc = code(read('services/assessment.service.ts'));
    const fn = svc.slice(svc.indexOf('static async getTestResult('), svc.indexOf('static async getTestLeaderboard('));
    // MOCK-RULES-1 P1 (updated with intent): standing of THIS attempt (first submitted attempt only) from the shared rule
    // MOCK-RULES 2a: practice attempts never ranked; an unreadable practice list → no standing (fail closed)
    assert(/const cohort = await AssessmentService\.realCohortStanding\(adminSb, cohortRows, resolvedAttemptId\);\s*const standing = practiceIds \? cohort\.standing : null;/.test(fn), 'standing from the real cohort');
    assert(/if \(!firstAttempt \|\| users\.size < RANK_MIN_COHORT\) return \{ standing: null, firstAttempt \};/.test(fn) && /if \(error\) return null;/.test(fn) && /catch \{\s*return null;\s*\}/.test(fn), 'cohort gate fails closed');
    assert(/unrankedPractice: !firstAttempt,/.test(fn), 'a later attempt is flagged as unranked practice');
    assert(!/totalParticipants|averageScore|topScore|Math\.max\(1, rankedCandidates/.test(fn), 'old unthresholded standing removed');
    assert(/status: att\.get\(x\.attempt_id\)\?\.status \?\? "abandoned"/.test(fn) && /buildTrend\(/.test(fn), 'trend: unknown / abandoned attempts excluded');
    assert(/if \(isPracticeEnabled\(\) && wrongTopicIds\.length > 0\)/.test(fn) && /servableTopicCounts\(sb, wrongTopicIds, examId \?\? "PUBLIC_EXAMS"\)/.test(fn), 'practice links only with practice on and servable questions');
    assert(/rank: standing\?\.rank \?\? null,\s*percentile: standing\?\.percentile \?\? null,/.test(fn), 'result.rank / percentile only from the standing');
    const card = code(read('components/assessment/result-review.tsx'));
    // UI-3: the review card is the shared player's feedback; "Learn: <topic>" (components/student/answer/answer-feedback.tsx);
    // LEARN-CANONICAL L1 (decision 118): its target is the direct /learn link (learnHref(slug, href); /articles/<slug> only as the legacy fallback)
    assert(!/\/practice\?topic=/.test(card) && /learn=\{q\.learningSlug \? \{ href: learnHref\(q\.learningSlug, q\.learningHref\), topic: q\.topicName \} : null\}/.test(card) && /<ReportQuestionButton/.test(card), 'review card: report kept, "Learn: <topic>", no dead practice link');
    assert(/\`Learn: \$\{learn\.topic/.test(code(read('components/student/answer/answer-feedback.tsx'))), 'the player says "Learn: <topic>"');
  });

  console.log(`\nF4 result: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
