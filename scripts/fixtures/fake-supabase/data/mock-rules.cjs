/**
 * Fixture data for the fake Supabase — MOCK-RULES 2a screenshots (approved mockup 127: limit-reached messages, the
 * practice re-attempt, the topic-test day limit, the drill "latest 20" note, the owner-only Free limits switch).
 * A TEST TOOL (scripts/ only). Made-up people and data only: the student of data/student.cjs (an example.test address,
 * an invented name) is reused, here ALSO the Owner (fn_my_access at aal2) so /admin/access renders with the same session.
 *
 * The switch is a MUTABLE shared state (module.exports.state): the targets file (targets-mockrules.cjs) requires this
 * same module (Node's module cache: one instance per run) and sets state.freeLimits in each target's setup(), before the
 * page loads. The rpcs and the state-dependent tables read the state at request time:
 *   access_settings.free_limits_enabled, fn_mock_attempt_decision(s), fn_free_limited, fn_start_topic_test, and the
 *   student's attempts of Full Mock Series · Mock 1 (ON: the ranked first attempt only; OFF: + one practice re-attempt).
 * Writes are ignored by the fake server (screenshots never write). Deterministic: fixed ids, fixed dates (today =
 * 2026-12-27, India time).
 */
'use strict';
const studentFixture = require('./student.cjs');
const ownerTeamFixture = require('./owner-team.cjs'); // its fn_my_access: the Owner at aal2 with the real permission catalog

const state = { freeLimits: false };

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// a fixed IST wall-clock time as an ISO instant (IST = UTC+5:30)
const ist = (d, h, m = 0) => new Date(Date.UTC(2026, 11, d, h, m) - 330 * 60000).toISOString();
const plusMin = (iso, min) => new Date(new Date(iso).getTime() + min * 60000).toISOString();

const IDS = {
  // templates
  T_SERIES: id(2901), T_SECT: id(2902), T_PYQ: id(2903), T_DAILY: id(2904),
  // mocks (the series has 20 published mocks: 3001 … 3020)
  M_SERIES1: id(3001), M_SERIES2: id(3002), M_SECT: id(3101), M_PYQ_2025: id(3201), M_PYQ_2024: id(3202), M_DAILY: id(3301),
  // the student's attempts / results
  A1: id(3401), A2: id(3402), A_PYQ: id(3403),
  R1: id(3501), R2: id(3502), R_PYQ: id(3503),
};

module.exports = function mockRulesFixture() {
  const base = studentFixture();
  const USER = base.user.id;
  const cgl = base.tables.exams.find((e) => e.slug === 'ssc-cgl');
  const subjects = base.tables.canonical_taxonomy_nodes.filter((n) => n.node_type === 'SUBJECT');
  const topic = (name) => base.tables.canonical_taxonomy_nodes.find((n) => n.node_type === 'TOPIC' && n.name === name);
  const TOPIC_TEST = topic('Synonyms and Antonyms');

  // ---------------------------------------------------------------- templates + mocks (SSC CGL)
  const exam = { id: cgl.id, title: cgl.title, slug: cgl.slug, category: 'SSC' };
  const tpl = (tid, title, testType, kind, weekday = null) => ({ id: tid, title, slug: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'), is_active: true, exam_id: cgl.id, test_type: testType, mock_kind: kind, daily_weekday: weekday, exams: exam });
  const TPL = {
    series: tpl(IDS.T_SERIES, 'Full Mock Series', 'full_length', 'SERIES'),
    sect: tpl(IDS.T_SECT, 'Sectional Tests', 'sectional', 'SECTIONAL'),
    pyq: tpl(IDS.T_PYQ, 'Previous Year Papers', 'full_length', 'PYQ'),
    daily: tpl(IDS.T_DAILY, 'Daily Mock', 'daily', 'DAILY', 6), // 26 Dec 2026 is a Saturday (ISO 6)
  };
  const mock = (mid, title, t, o = {}) => ({
    id: mid, title, slug: title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), duration_minutes: o.minutes ?? 60, total_questions: o.questions ?? 100,
    total_marks: o.marks ?? 200, is_free: false, status: 'published', is_dynamic: false, created_for_user_id: null, medium: null, template_id: t.id, mock_templates: t,
  });
  const seriesMocks = Array.from({ length: 20 }, (_, i) => mock(id(3001 + i), `Full Mock Series · Mock ${i + 1}`, TPL.series));
  const mock_tests = [
    ...seriesMocks,
    mock(IDS.M_SECT, 'Sectional Test · Quantitative Aptitude', TPL.sect, { minutes: 20, questions: 25, marks: 50 }),
    mock(IDS.M_PYQ_2025, 'Previous Year Paper · 2025 Shift 2', TPL.pyq),
    mock(IDS.M_PYQ_2024, 'Previous Year Paper · 2024 Shift 1', TPL.pyq),
    mock(IDS.M_DAILY, 'Daily Mock · 26 Dec (Combo Day)', TPL.daily, { minutes: 30, questions: 50, marks: 100 }),
  ];
  const mockById = new Map(mock_tests.map((m) => [m.id, m]));

  // sections: the CGL Tier 1 blueprint (25 questions per subject) for full papers; one section for the sectional test
  const mock_sections = [];
  let s = 3600;
  for (const m of mock_tests) {
    const subs = m.id === IDS.M_SECT ? subjects.filter((x) => x.slug === 'quantitative-aptitude') : subjects;
    subs.forEach((sub, i) => mock_sections.push({
      id: id(++s), mock_test_id: m.id, section_name: sub.name, num_questions: m.id === IDS.M_DAILY ? 12 + (i < 2 ? 1 : 0) : 25, marks_per_question: 2, negative_mark: 0.5,
      section_order: i + 1, choice_group: null, subject_id: sub.id, duration_minutes: null,
    }));
  }

  // ---------------------------------------------------------------- the student's attempts and results
  const attempt = (aid, m, startedIso, minutes, o = {}) => ({
    id: aid, user_id: USER, mock_test_id: m, status: 'submitted', started_at: startedIso, submitted_at: plusMin(startedIso, minutes), is_practice: o.practice === true,
    chosen_section_ids: null, last_question_order: null, visited_orders: null,
    mock_tests: { id: m, title: mockById.get(m).title, duration_minutes: mockById.get(m).duration_minutes, mock_templates: mockById.get(m).mock_templates },
  });
  const result = (rid, a, o) => ({
    id: rid, attempt_id: a.id, user_id: USER, mock_test_id: a.mock_test_id, total_questions: 100, attempted_count: o.attempted, correct_count: o.correct, incorrect_count: o.attempted - o.correct,
    unanswered_count: 100 - o.attempted, total_score: o.score, max_score: 200, accuracy_percentage: Math.round((o.correct / o.attempted) * 100), time_spent_seconds: o.minutes * 60, created_at: a.submitted_at,
  });
  const aPyq = attempt(IDS.A_PYQ, IDS.M_PYQ_2024, ist(10, 18), 59); // the PYQ already used (the PYQ lock box names it)
  const a1 = attempt(IDS.A1, IDS.M_SERIES1, ist(26, 10), 58); // the ranked first attempt
  const a2 = attempt(IDS.A2, IDS.M_SERIES1, ist(27, 9), 55, { practice: true }); // a practice re-attempt (switch OFF only)
  const rPyq = result(IDS.R_PYQ, aPyq, { attempted: 76, correct: 58, score: 97, minutes: 59 });
  const r1 = result(IDS.R1, a1, { attempted: 82, correct: 64, score: 132.5, minutes: 58 });
  const r2 = result(IDS.R2, a2, { attempted: 88, correct: 74, score: 151, minutes: 55 });
  const withResult = (a, r) => ({ ...a, test_results: [{ id: r.id, total_score: r.total_score }] });
  const attempts = () => (state.freeLimits ? [withResult(aPyq, rPyq), withResult(a1, r1)] : [withResult(aPyq, rPyq), withResult(a1, r1), withResult(a2, r2)]);
  const results = () => (state.freeLimits ? [rPyq, r1] : [rPyq, r1, r2]);
  const sectionResults = [];
  [r1, r2, rPyq].forEach((r, k) => {
    const secs = mock_sections.filter((x) => x.mock_test_id === (r === rPyq ? IDS.M_PYQ_2024 : IDS.M_SERIES1));
    const correct = [[18, 15, 19, 12], [20, 17, 21, 16], [16, 13, 17, 12]][k];
    secs.forEach((sec, i) => {
      const attempted = correct[i] + [4, 5, 3, 6][i];
      sectionResults.push({
        id: id(3800 + k * 10 + i), test_result_id: r.id, mock_section_id: sec.id, total_questions: 25, attempted_count: attempted, correct_count: correct[i], incorrect_count: attempted - correct[i],
        unanswered_count: 25 - attempted, section_score: correct[i] * 2 - (attempted - correct[i]) * 0.5, max_section_score: 50, accuracy_percentage: Math.round((correct[i] / attempted) * 100),
        time_spent_seconds: 14 * 60, mock_sections: { id: sec.id, section_name: sec.section_name, duration_minutes: null },
      });
    });
  });

  // ---------------------------------------------------------------- 2a decisions (what the database would answer now)
  const LOCK_ON = {
    [IDS.M_SERIES1]: 'REFUSED_REATTEMPT_PRO', // taken once; a re-attempt is Pro while the switch is ON
    [IDS.M_SERIES2]: 'REFUSED_SERIES_PRO',
    [IDS.M_SECT]: 'REFUSED_SECTIONAL_LIMIT',
    [IDS.M_PYQ_2025]: 'REFUSED_PYQ_LIMIT',
    [IDS.M_PYQ_2024]: 'REFUSED_REATTEMPT_PRO',
    [IDS.M_DAILY]: 'REFUSED_ARCHIVE_PRO',
  };
  const taken = new Set([IDS.M_SERIES1, IDS.M_PYQ_2024]);
  const decide = (mockId) => {
    if (!mockById.has(mockId)) return null;
    if (state.freeLimits) return LOCK_ON[mockId] ?? (seriesMocks.some((m) => m.id === mockId) ? 'REFUSED_SERIES_PRO' : 'RANKED');
    return taken.has(mockId) ? 'PRACTICE' : 'RANKED'; // OFF: everyone treated as Pro — every re-attempt is practice
  };

  // ---------------------------------------------------------------- practice questions of the topic test (switch OFF)
  const topicQuestions = base.tables.questions.filter((q) => q.canonical_topic_id === TOPIC_TEST.id); // every servable one (a set of 10 picks among them)
  const WORDS = [['ABUNDANT', 'Plentiful', 'Scarce', 'Narrow', 'Silent'], ['CANDID', 'Frank', 'Secretive', 'Hostile', 'Careless'], ['DILIGENT', 'Hard-working', 'Lazy', 'Clever', 'Rude'],
    ['FRUGAL', 'Thrifty', 'Wasteful', 'Generous', 'Greedy'], ['LUCID', 'Clear', 'Vague', 'Dark', 'Heavy'], ['OBSOLETE', 'Outdated', 'Modern', 'Rare', 'Costly'],
    ['PRUDENT', 'Wise', 'Reckless', 'Proud', 'Timid'], ['TRANQUIL', 'Calm', 'Noisy', 'Busy', 'Angry'], ['VIVID', 'Bright', 'Dull', 'Slow', 'Weak'], ['ZEAL', 'Enthusiasm', 'Apathy', 'Fear', 'Doubt']];
  const practiceVersions = topicQuestions.map((q, i) => ({
    id: id(4000 + i), question_id: q.id, language: 'en', is_current: true, lifecycle_status: 'PUBLISHED', passage_version_id: null,
    question_text: `Choose the word nearest in meaning to **${WORDS[i % 10][0]}**.`, question_image_url: null, options_type: 'text',
    question_options: WORDS[i % 10].slice(1).map((w, k) => ({ option_key: 'ABCD'[k], option_text: w, option_image_url: null, order_index: k + 1 })),
    questions: { canonical_topic_id: TOPIC_TEST.id, status: 'published', time_sensitive: false, question_sources: [] },
  }));
  const questions = base.tables.questions.map((q) => (topicQuestions.includes(q) ? { ...q, question_versions: [{ id: practiceVersions[topicQuestions.indexOf(q)].id }] } : q));

  // ---------------------------------------------------------------- the access page (pricing.manage — Owner only)
  const access_policies = [
    { item_kind: 'FEATURE', item_key: 'MISTAKE_DRILLS', tier: 'PRO', updated_at: ist(20, 11) },
    { item_kind: 'FEATURE', item_key: 'MEMORY_LOCK', tier: 'FREE', updated_at: ist(20, 11) },
    { item_kind: 'MOCK_TEST', item_key: '*', tier: 'FREE', updated_at: ist(18, 16) },
    { item_kind: 'LESSON', item_key: '*', tier: 'FREE', updated_at: ist(18, 16) },
  ];

  const tables = {
    ...base.tables,
    questions,
    question_versions: [...base.tables.question_versions, ...practiceVersions],
    practice_answers: [],
    mock_tests,
    mock_sections,
    mock_templates: Object.values(TPL).map(({ exams: _e, ...t }) => t),
    section_results: sectionResults,
    gamification_events: [],
    access_policies,
    mock_questions: [],
    attempt_answers: [],
  };
  // state-dependent rows (read at request time)
  Object.defineProperty(tables, 'test_attempts', { enumerable: true, get: attempts });
  Object.defineProperty(tables, 'test_results', { enumerable: true, get: results });
  Object.defineProperty(tables, 'access_settings', { enumerable: true, get: () => [{ id: true, paywall_enabled: false, free_limits_enabled: state.freeLimits }] });

  return {
    user: base.user,
    ids: { ...IDS, TOPIC_TEST: TOPIC_TEST.id, EXAM_SLUG: cgl.slug },
    tables,
    errors: base.errors,
    rpc: {
      ...base.rpc,
      // the Owner (MFA done) — the student pages render for the same session; /admin/access needs pricing.manage
      fn_my_access: { ...ownerTeamFixture().rpc.fn_my_access, uid: USER },
      fn_mock_build_state: () => ({ complete: true, sections: [] }),
      fn_mock_attempt_decision: (args) => decide(args && args.p_mock),
      fn_mock_attempt_decisions: (args) => (Array.isArray(args && args.p_mocks) ? args.p_mocks : []).map((m) => ({ mock_id: m, decision: decide(m) })).filter((r) => r.decision),
      fn_free_limited: () => state.freeLimits === true,
      fn_start_topic_test: () => (state.freeLimits ? { decision: 'TOPIC_LIMIT', used: 3, limit: 3 } : { decision: 'OK', used: 1, limit: null }),
      fn_set_free_limits_enabled: () => ({ ok: true, changed: false, enabled: state.freeLimits }),
    },
  };
};

module.exports.state = state;
module.exports.IDS = IDS;
