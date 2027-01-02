#!/usr/bin/env node
/**
 * UI3-PLAYER gate — UI-3 PRACTICE + RESULT + REVIEW (owner decisions D1–D10, 1 Jan 2027; approved mockup "Courage UI v1 ·
 * Practice, result & review"). Offline, source + render only (no network, no DB):
 *   PL-1 the rank band (D1): the early-stage display is the percentile BAND only — "Top 1/5/10/25/50%" or "Keep going" —
 *        and only with ≥ 30 real first attempts (RANK_MIN_COHORT); null otherwise
 *   PL-2 the result page never shows a rank number, "of N" or the percentile number (rendered with a standing of
 *        rank 12 · percentile 81 · n 64: "Top 25%" and none of 12 / 64 / 81); no leaderboard link; coins only when the
 *        coins switch is on AND the ledger recorded an amount (D2)
 *   PL-3 the answer review's filters All / Wrong / Skipped / Marked (F4's one rule) and the first view (?filter=&q=)
 *   PL-4 ONE shared answer player: the option list's three looks (choose / checked / review) mark the key and a wrong
 *        choice with words (never colour alone); no key → nothing marked correct (QB-KEY-1)
 *   PL-5 honest feedback: "Right" / "Not quite" / "Skipped"; the note and the lesson link only when given; nothing in the
 *        player claims a pace comparison, coins or a streak (D2, D3)
 *   PL-6 who uses the player: practice + Memory Lock, the drill's question area (D5), the mock review — never the exam
 *        console (UI-2 / RESIL-MOCK); Skip in topic practice = the same check with no option (D9), not in Memory Lock
 *   PL-7 the result page is server-rendered (cap 147,968 B): only the review is a client component, with no search-params
 *        hook; the old whole-page client view is gone
 *   PL-8 the mock hub quick fixes (D10): no viewport-tall minimum (the signed-out phone gap, backlog UI-0-MOCK-HUB-GAP);
 *        the accuracy / solved pill and the per-exam summary only with real attempts (unknown → hidden, never 0)
 *   PL-9 negative controls
 * Run: node scripts/test_ui3_player.cjs
 */
'use strict';
const { read, loadTs, render, h, runner, assert, mut, controls } = require('./lib/ui0-harness.cjs');
const fs = require('fs');
const path = require('path');

const R = runner('UI3-PLAYER — one answer player, honest result (band only), review filters');
const F = {
  band: 'lib/assessment/rank-band.ts',
  filter: 'lib/assessment/review-filter.ts',
  options: 'components/student/answer/answer-options.tsx',
  // the option rows / inputs / states; answer-options.tsx wraps it with the text marks (the drill uses the core alone)
  list: 'components/student/answer/option-list.tsx',
  feedback: 'components/student/answer/answer-feedback.tsx',
  stem: 'components/student/answer/question-stem.tsx',
  dots: 'components/student/answer/progress-dots.tsx',
  bar: 'components/student/answer/player-bar.tsx',
  view: 'components/assessment/result-view.tsx',
  hub: 'components/assessment/mock-test-dashboard-view.tsx',
  review: 'components/assessment/result-review.tsx',
  page: 'app/(site)/mock-tests/[id]/result/page.tsx',
  runner: 'components/practice/practice-runner.tsx',
  drill: 'components/mistakes/mistake-drill-runner.tsx',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));

// ------------------------------------------------------------------ PL-1
function checkBand(src = SRC.band) {
  const B = loadTs(F.band, src);
  const at = (percentile, n = 64) => B.percentileBand({ rank: 1, percentile, n });
  assert(B.percentileBand(null) === null && B.percentileBand(undefined) === null, 'no standing must say nothing');
  assert(at(99, 29) === null, 'a cohort under 30 must say nothing');
  assert(at(99, 30) === 'Top 1%', `n = 30 → ${at(99, 30)}`);
  const cases = [[100, 'Top 1%'], [99, 'Top 1%'], [98, 'Top 5%'], [95, 'Top 5%'], [90, 'Top 10%'], [81, 'Top 25%'], [75, 'Top 25%'], [74, 'Top 50%'], [50, 'Top 50%'], [49, 'Keep going'], [0, 'Keep going']];
  for (const [p, want] of cases) assert(at(p) === want, `percentile ${p} → ${at(p)} (want ${want})`);
  assert(at(Number.NaN) === null && at(101) === null && at(-1) === null, 'an invalid percentile must say nothing');
  for (let p = 0; p <= 100; p++) assert(/^(Top (1|5|10|25|50)%|Keep going)$/.test(at(p)), `percentile ${p} → "${at(p)}" is not a band`);
  return `${cases.length} cases + every percentile 0–100 is a band; < 30 → nothing`;
}
R.test('PL-1 the rank band: band only, ≥ 30 real first attempts', () => checkBand());

// ------------------------------------------------------------------ PL-2 (render the real server view)
const q = (order, over = {}) => ({
  mockQuestionId: `mq-${order}`, questionId: null, questionVersionId: null, questionOrder: order, sectionName: 'Reasoning', topicId: `t-${order % 2}`, marks: 2, isMarked: order === 3,
  questionText: `Question ${order}`, options: ['A', 'B', 'C', 'D'].map((key) => ({ key, text: `Option ${key}` })), selectedOption: 'C', correctOption: 'C', isCorrect: true, marksAwarded: 2,
  explanation: 'Because.', topicName: order % 2 ? 'Series' : 'Coding', topicSlug: null, timeSpentSeconds: 40, learningSlug: null, learningHref: null, hasPublishedLearning: false, correction: null, ...over,
});
function data(over = {}) {
  const reviewQuestions = [q(1), q(2, { selectedOption: 'B', isCorrect: false, marksAwarded: -0.5 }), q(3, { selectedOption: null, isCorrect: false, marksAwarded: 0 }), q(4)];
  return {
    result: { id: 'r', attemptId: 'a', totalQuestions: 4, attemptedCount: 3, correctCount: 2, incorrectCount: 1, unansweredCount: 1, totalScore: 3.5, maxScore: 8, accuracyPercentage: 66.67, timeSpentSeconds: 300, rank: 12, percentile: 81 },
    test: { id: 'm', title: 'Fixture mock', durationMinutes: 10, totalQuestions: 4, totalMarks: 8 },
    standing: { rank: 12, percentile: 81, n: 64 },
    unrankedPractice: false,
    security: { candidateId: 'u', maskedId: 'CL••', attemptIdShort: 'A1', examTitle: 'X', timestamp: '1 Jan 2027, 9:00 am' },
    rewards: { completionCoins: 20, completionReason: 'Daily Mock', isAccuracyEligible: false, minAttemptRequired: 0, accuracyPercentage: 0, accuracyBonusCoins: 0, accuracyReason: '', streakCoins: 0, streakReason: '', currentStreak: 0, totalCoinsEarned: 20 },
    insights: { accuracyLevel: '', speedSecondsPerQuestion: 0, reviewCount: 1 },
    analysis: { negativeMarksLost: 0.5, takeaways: [], trend: null, examSlug: null, memoryLockEnabled: false, trendGroup: null, practiceTopicIds: [], practiceEnabled: false },
    sections: [],
    reviewQuestions,
    ...over,
  };
}
const STUBS = {
  '@/components/assessment/candidate-security-watermark': { CandidateSecurityWatermark: () => h('span', { 'data-watermark': '' }) },
  '@/components/assessment/passage-block': { PassageReview: () => null },
  '@/components/practice/report-question-button': { ReportQuestionButton: () => h('button', null, 'Report') },
  '@/components/memory-lock/add-to-memory-lock-button': { AddToMemoryLockButton: () => h('button', null, 'Add to Memory Lock') },
  '@/components/questions/question-image': { QuestionImage: () => null, EnlargeImageButton: () => null },
  '@/components/questions/corrected-version': { CorrectedVersion: () => null },
  '@/components/questions/answer-key-notice': { AnswerKeyUnavailableNotice: () => h('p', null, 'No answer key') },
};
function renderView(viewSrc = SRC.view, props = {}) {
  const over = { [F.view]: viewSrc };
  const V = loadTs(F.view, viewSrc, STUBS, over);
  return render(h(V.ResultView, { data: data(), coinsEnabled: false, initialFilter: 'wrong', initialQ: 2, ...props }));
}
function checkResult(viewSrc = SRC.view, reviewSrc = SRC.review) {
  const html = renderView(viewSrc);
  const text = html.replace(/<[^>]+>/g, ' ');
  assert(/data-band="Top 25%"/.test(html) && /Top 25%/.test(text), 'the band "Top 25%" is not shown for percentile 81');
  assert(!/\b12\b/.test(text) && !/\b64\b/.test(text) && !/\b81\b/.test(text), 'a rank number, the cohort size or the percentile number reaches the page');
  assert(!/\bRank\b|\bpercentile\b|\bof 64\b/i.test(text), 'the page names a rank or a percentile');
  assert(!/leaderboard/i.test(html), 'the result page links to the leaderboard (it shows rank numbers)');
  assert(!/data-coin-ui/.test(html), 'coins shown with the coins switch off');
  const on = renderView(viewSrc, { coinsEnabled: true });
  assert(/data-coin-ui/.test(on) && /\+20 coins/.test(on) && /Daily Mock 20/.test(on), 'coins (switch on, ledger 20) not shown with their reason');
  const V = loadTs(F.view, viewSrc, STUBS, { [F.view]: viewSrc });
  const none = render(h(V.ResultView, { data: data({ rewards: { ...data().rewards, totalCoinsEarned: 0 } }), coinsEnabled: true, initialFilter: 'all', initialQ: 1 }));
  assert(!/data-coin-ui/.test(none), 'a coin row without an amount');
  const small = render(h(V.ResultView, { data: data({ standing: null }), coinsEnabled: false, initialFilter: 'all', initialQ: 1 }));
  assert(!/data-band/.test(small) && /data-rank-note=""/.test(small), 'no standing → no band, a plain note');
  for (const [name, src] of [['result-view', viewSrc], ['result-review', reviewSrc]]) {
    assert(!/standing\.(rank|n|percentile)\b|\.rank\}|result\.(rank|percentile)\b/.test(src), `${name} reads a rank number or the percentile`);
  }
  return 'Top 25% only; no 12 / 64 / 81, no leaderboard link; coins only with the switch + a ledger amount';
}
R.test('PL-2 the result page: no rank number, no "of N", no percentile number; coins per D2', () => checkResult());

// ------------------------------------------------------------------ PL-3
function checkFilter(src = SRC.filter, raSrc = read('lib/assessment/result-analysis.ts'), reviewSrc = SRC.review) {
  const RA = loadTs('lib/assessment/result-analysis.ts', raSrc);
  const Fm = loadTs(F.filter, src, { './result-analysis': RA });
  // the filters sit in review-filter.ts, built on result-analysis' isWrong / isSkipped (one rule for "wrong")
  assert(/import \{ isSkipped, isWrong, type AnalysisQuestion \} from "\.\/result-analysis";/.test(src) && !/function filterReview|REVIEW_FILTERS/.test(raSrc), 'the filters are not built on result-analysis\' one rule');
  const qs = data().reviewQuestions;
  assert(Fm.REVIEW_FILTERS.map((x) => x.label).join(',') === 'All,Wrong,Skipped,Marked', 'filters are not All / Wrong / Skipped / Marked');
  const n = (f) => Fm.filterReview(qs, f).map((x) => x.questionOrder).join(',');
  assert(n('all') === '1,2,3,4' && n('wrong') === '2' && n('skipped') === '3' && n('marked') === '3', `filters: all ${n('all')} wrong ${n('wrong')} skipped ${n('skipped')} marked ${n('marked')}`);
  const unscored = [{ ...qs[0], correctOption: null, selectedOption: 'A', isCorrect: false }];
  assert(Fm.filterReview(unscored, 'wrong').length === 0, 'an answer without a key counted as wrong');
  const v1 = Fm.initialReview(qs, {});
  assert(v1.filter === 'wrong' && v1.q === 2, `default view ${JSON.stringify(v1)}`);
  const v2 = Fm.initialReview(qs, { filter: 'all', q: '4' });
  assert(v2.filter === 'all' && v2.q === 4, `asked view ${JSON.stringify(v2)}`);
  const v3 = Fm.initialReview(qs, { filter: 'nonsense', q: '999' });
  assert(v3.filter === 'wrong' && v3.q === 2, `invalid view ${JSON.stringify(v3)}`);
  const v4 = Fm.initialReview([qs[0]], {});
  assert(v4.filter === 'all' && v4.q === 1, 'no wrong answers → All');
  assert(/from "@\/lib\/assessment\/review-filter"/.test(reviewSrc) && !/function (filterReview|reviewFilter)|isWrong =|=> q\.selectedOption === null/.test(reviewSrc), 'a second copy of the filter rule');
  return 'All / Wrong / Skipped / Marked (one rule: result-analysis isWrong / isSkipped); default Wrong when any; invalid → default';
}
R.test('PL-3 the review filters and the first view', () => checkFilter());

// ------------------------------------------------------------------ PL-4
const OPTS = ['A', 'B', 'C', 'D'].map((key) => ({ key, text: `Option ${key}` }));
function checkOptions(src = SRC.options, listSrc = SRC.list) {
  const O = loadTs(F.options, src, STUBS, { [F.options]: src, [F.list]: listSrc });
  const choose = render(h(O.AnswerOptions, { name: 'q1', options: OPTS, mode: 'choose', selected: 'B', legend: 'Question 1 of 4' }));
  assert((choose.match(/type="radio"/g) || []).length === 4 && /<fieldset/.test(choose) && /<legend[^>]*>Question 1 of 4<\/legend>/.test(choose), 'choose: four radios in a named group');
  assert(!/data-label="correct-answer"/.test(choose) && !/Your answer/.test(choose), 'choose marks an answer before the check');
  assert(/data-option="yours"/.test(choose) && /class="option sel/.test(choose), 'choose: the selected option is not marked as selected');
  const checked = render(h(O.AnswerOptions, { name: 'q1', options: OPTS, mode: 'checked', selected: 'B', correctKey: 'C', legend: 'Q' }));
  assert(/data-option="correct"/.test(checked) && /data-option="your-wrong"/.test(checked), 'checked: the key and the wrong choice are not marked');
  assert(/data-label="correct-answer"[^>]*>.*?Correct</.test(checked) && /data-label="your-answer"[^>]*>.*?Your answer</.test(checked), 'checked: the marks are not words ("Correct" / "Your answer")');
  assert((checked.match(/disabled=""/g) || []).length === 4, 'checked: the inputs are not disabled');
  const nokey = render(h(O.AnswerOptions, { name: 'q1', options: OPTS, mode: 'checked', selected: 'B', correctKey: null, legend: 'Q' }));
  assert(!/data-option="correct"/.test(nokey) && !/your-wrong/.test(nokey), 'no answer key: an option is marked correct or wrong');
  const review = render(h(O.AnswerOptions, { name: 'q1', options: OPTS, mode: 'review', selected: null, correctKey: 'C', legend: 'Q' }));
  assert(!/<input/.test(review) && /<ul[^>]*aria-label="Q"/.test(review) && /data-option="correct"/.test(review) && !/Your answer/.test(review), 'review: read-only list, the key marked, a skip not marked as an answer');
  return 'choose (radios, nothing marked) · checked (words + icon, disabled) · review (no inputs); no key → nothing marked';
}
R.test('PL-4 the option list: choose / checked / review', () => checkOptions());

// ------------------------------------------------------------------ PL-5
function checkFeedback(src = SRC.feedback) {
  const Fb = loadTs(F.feedback, src);
  const w = render(h(Fb.AnswerFeedback, { verdict: 'wrong', note: 'saved to your Mistake Vault', explanation: 'Rates add.', learn: { href: '/learn/quant/time-work', topic: 'Time & Work' } }));
  assert(/data-verdict="wrong"[^>]*>.*Not quite/.test(w) && /saved to your Mistake Vault/.test(w), 'wrong: "Not quite" + the note');
  assert(/href="\/learn\/quant\/time-work"[^>]*data-learn-link=""/.test(w) && /Learn: Time &amp; Work/.test(w), 'the canonical lesson link');
  const r = render(h(Fb.AnswerFeedback, { verdict: 'right', explanation: null }));
  assert(/Right/.test(r) && !/data-learn-link|data-explanation|Mistake Vault/.test(r), 'right without data renders extras');
  assert(/Skipped/.test(render(h(Fb.AnswerFeedback, { verdict: 'skipped', explanation: null }))), 'skipped');
  const player = [SRC.options, src, SRC.stem, SRC.dots, SRC.bar].join('\n');
  const said = player.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  assert(!/faster than|coins?\b|streak|Wrong!/i.test(said), 'the player claims a pace comparison, coins or a streak, or says "Wrong!"');
  return '"Right" / "Not quite" / "Skipped"; extras only with data; no pace / coin / streak claim';
}
R.test('PL-5 honest feedback', () => checkFeedback());

// ------------------------------------------------------------------ PL-6
const PLAYER_RX = /from "@\/components\/student\/answer\//;
function checkUsers(srcs = SRC, consoleFiles = ['components/assessment/question-options.tsx', 'components/assessment/question-renderer.tsx']) {
  assert(PLAYER_RX.test(srcs.runner) && /AnswerOptions/.test(srcs.runner) && /AnswerFeedback/.test(srcs.runner), 'the practice runner is not on the shared player');
  // the drill only chooses (answer all, one submit): the core option list, without the after-check marks
  assert(/QuestionStem/.test(srcs.drill) && /<OptionList\b[^>]*?\n?[^>]*mode="choose"|<OptionList\b[\s\S]{0,400}?mode="choose"/.test(srcs.drill) && /submitDrillAction/.test(srcs.drill), 'the drill question area is not on the shared player (or its submit changed)');
  assert(/AnswerOptions/.test(srcs.review) && /mode="review"/.test(srcs.review), 'the mock review is not on the shared player');
  for (const f of consoleFiles) {
    const p = path.join(__dirname, '..', f);
    assert(fs.existsSync(p), `the exam console file ${f} is missing (update this gate)`);
    assert(!PLAYER_RX.test(fs.readFileSync(p, 'utf8')), `the exam console (${f}) uses the practice player`);
  }
  assert(/const skip = \(\) => \(error && GONE\.has\(error\.code\) \? next\(\) : ask\(null\)\)/.test(srcs.runner), 'Skip is not the same check with no option');
  assert(/\{!props\.memoryLock && \(\s*<BarButton kind="secondary" onClick=\{skip\}/.test(srcs.runner), 'Skip shows in Memory Lock (its answer needs an option)');
  return 'practice + Memory Lock, drill question area, mock review; console untouched; Skip = no option';
}
R.test('PL-6 one player: who uses it; Skip', () => checkUsers());

// ------------------------------------------------------------------ PL-7
function checkServer(srcs = SRC, exists = (f) => fs.existsSync(path.join(__dirname, '..', f))) {
  assert(!/^\s*["']use client["']/m.test(srcs.view), 'the result view is a client component');
  assert(/^["']use client["']/.test(srcs.review), 'the review is not the client part');
  assert(!/useSearchParams/.test(srcs.review) && !/useSearchParams/.test(srcs.view), 'a search-params hook on the result page');
  assert(/import \{ ResultView \} from "@\/components\/assessment\/result-view"/.test(srcs.page) && /<ResultView /.test(srcs.page), 'the result page does not render the server view');
  assert(/getServerSession\(\)/.test(srcs.page) && /getTestResult\(id, viewerId\)/.test(srcs.page), 'RESULT-SEC-1 guard / owner-scoped loader missing');
  assert(!exists('components/assessment/result-view-client.tsx'), 'the old whole-page client view is back');
  return 'server view + one client review; RESULT-SEC-1 kept';
}
R.test('PL-7 the result page is server-rendered', () => checkServer());

// ------------------------------------------------------------------ PL-8
function checkHub(src = SRC.hub) {
  const c = src.replace(/\{?\/\*[\s\S]*?\*\/\}?|\/\/[^\n]*/g, '');
  assert(!/min-h-\[calc\(100vh|min-h-screen|min-h-\[100vh|min-h-dvh/.test(c), 'the hub has a viewport-tall minimum again (an empty band above the footer)');
  assert(/\{user && performance\.questionsSolved > 0 && \(/.test(c), 'the accuracy / solved pill shows without an answered question (0% for unknown)');
  assert(/\{user && examPrepSummaries\.some\(\(x\) => x\.totalMocksAttempted > 0\) && \(/.test(c) && /examPrepSummaries\.filter\(\(x\) => x\.totalMocksAttempted > 0\)\.map\(/.test(c), 'an exam without a submitted mock shows 0% / 0');
  return 'no viewport minimum; unknown stats hidden';
}
R.test('PL-8 the mock hub: no empty band, unknown stats hidden (D10)', () => checkHub());

// ------------------------------------------------------------------ PL-9
R.test('PL-9 negative controls', () =>
  controls([
    ['band without the cohort gate', () => checkBand(mut(SRC.band, 'if (!standing || !canShowRank(standing.n)) return null;', 'if (!standing) return null;'))],
    ['band says the percentile', () => checkBand(mut(SRC.band, 'return band === undefined ? KEEP_GOING : `Top ${band}%`;', 'return `Top ${Math.round(top)}%`;'))],
    ['rank number back on the result', () => checkResult(mut(SRC.view, '                  {band}\n', '                  {band} · Rank {standing?.rank}\n'))],
    ['leaderboard link back', () => checkResult(mut(SRC.view, '<Icon icon={ArrowLeft} size={16} /> Mock tests', '<Icon icon={ArrowLeft} size={16} /> Mock tests</Link><Link href={`/mock-tests/${test.id}/leaderboard`}>Leaderboard'))],
    ['coins with the switch off', () => checkResult(mut(SRC.view, '{coinsEnabled && rewards && rewards.totalCoinsEarned > 0 && (', '{rewards && rewards.totalCoinsEarned > 0 && ('))],
    ['marked filter counts everything', () => checkFilter(mut(SRC.filter, 'if (f === "marked") return qs.filter((q) => q.isMarked);', 'if (f === "marked") return qs;'))],
    ['keyless answers counted wrong', () => checkFilter(SRC.filter, mut(read('lib/assessment/result-analysis.ts'), 'export const isWrong = (q: AnalysisQuestion) => scored(q) && ', 'export const isWrong = (q: AnalysisQuestion) => '))],
    ['a second filter rule in the review', () => checkFilter(SRC.filter, undefined, mut(SRC.review, 'export function ResultReview(', 'const isWrong = (q: { isCorrect: boolean }) => !q.isCorrect;\nexport function ResultReview('))],
    ['first view ignores wrong answers', () => checkFilter(mut(SRC.filter, '(filterReview(qs, "wrong").length > 0 ? "wrong" : "all")', '"all"'))],
    ['checked colour only', () => checkOptions(mut(SRC.options, '        Correct\n', '\n'))],
    ['choose marks the key early', () => checkOptions(SRC.options, mut(SRC.list, 'const marked = mode !== "choose";', 'const marked = true;'))],
    ['the wrapper drops the marks', () => checkOptions(mut(SRC.options, 'return <OptionList {...props} marks={marks} />;', 'return <OptionList {...props} />;'))],
    ['"faster than" in the player', () => checkFeedback(mut(SRC.feedback, 'const WORD: Record<Verdict, string> = { right: "Right",', 'const WORD: Record<Verdict, string> = { right: "Right · faster than 70%",'))],
    ['drill off the player', () => checkUsers({ ...SRC, drill: SRC.drill.replace(/OptionList/g, 'OldOptions') })],
    ['Skip in Memory Lock', () => checkUsers({ ...SRC, runner: mut(SRC.runner, '{!props.memoryLock && (\n              <BarButton kind="secondary" onClick={skip}', '{(\n              <BarButton kind="secondary" onClick={skip}') })],
    ['result view made client', () => checkServer({ ...SRC, view: `"use client";\n${SRC.view}` })],
    ['old client view back', () => checkServer(SRC, () => true)],
    ['hub viewport minimum back', () => checkHub(mut(SRC.hub, '<div className="py-6 sm:py-9 bg-slate-50/60" data-mock-hub="">', '<div className="py-6 sm:py-9 bg-slate-50/60 min-h-[calc(100vh-4rem)]" data-mock-hub="">'))],
    ['hub 0% pill for a new student', () => checkHub(mut(SRC.hub, '{user && performance.questionsSolved > 0 && (', '{user && ('))],
    ['hub 0-mock exam summary', () => checkHub(mut(SRC.hub, 'examPrepSummaries.filter((x) => x.totalMocksAttempted > 0).map(', 'examPrepSummaries.map('))],
  ])
);

R.done('UI3-PLAYER');
