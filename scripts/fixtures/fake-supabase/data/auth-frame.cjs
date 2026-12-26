/**
 * AUTH-FRAME-1 fixture data — the made-up student of data/student.cjs (example.test address, made-up name) plus ONE
 * published mock test with an attempt IN PROGRESS, so the real pages can walk dashboard → instructions ("Continue
 * test") → the exam console → the result by client navigation. Nothing here is real; writes are ignored by the fake.
 * The attempt starts two minutes before the run (not on the fixed fixture day): the console's timer reads the server's
 * start time and an older attempt would already be over.
 */
'use strict';

const student = require('./student.cjs');

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

module.exports = function authFrameFixture() {
  const base = student();
  const USER = base.user.id;
  const MOCK = id(7001);
  const TPL = id(7002);
  const SEC = id(7003);
  const ATTEMPT = id(7004);
  const startedAt = new Date(Date.now() - 2 * 60 * 1000).toISOString();

  const questions = [1, 2, 3].map((n) => {
    const qid = id(7100 + n);
    const vid = id(7200 + n);
    return {
      id: id(7300 + n),
      mock_test_id: MOCK,
      mock_section_id: SEC,
      question_order: n,
      marks: 2,
      negative_mark: 0.5,
      question_versions: {
        id: vid,
        question_id: qid,
        question_text: `<p>Fixture question ${n}: what is ${n * 10}% of 200?</p>`,
        question_image_url: null,
        options_type: 'text',
        question_options: ['a', 'b', 'c', 'd'].map((k, i) => ({ id: id(7400 + n * 10 + i), option_key: k.toUpperCase(), option_text: String(n * 20 + i * 5), option_image_url: null, order_index: i })),
      },
    };
  });

  const mockTest = {
    id: MOCK,
    title: 'SSC CGL Fixture Mock 1',
    slug: 'ssc-cgl-fixture-mock-1',
    duration_minutes: 60,
    total_questions: questions.length,
    total_marks: questions.length * 2,
    is_free: true,
    status: 'published',
    is_dynamic: false,
    created_for_user_id: null,
    medium: 'en',
    template_id: TPL,
    mock_templates: { id: TPL, title: 'SSC CGL Tier 1', test_type: 'FULL', slug: 'ssc-cgl-tier-1', is_active: true, exams: { title: 'SSC CGL', category: 'SSC' } },
  };

  return {
    ...base,
    tables: {
      ...base.tables,
      mock_tests: [mockTest],
      mock_templates: [mockTest.mock_templates],
      mock_sections: [{ id: SEC, mock_test_id: MOCK, section_name: 'Quantitative Aptitude', num_questions: questions.length, marks_per_question: 2, negative_mark: 0.5, section_order: 1, choice_group: null, subject_id: base.tables.subjects[0].id }],
      mock_questions: questions,
      test_attempts: [{ id: ATTEMPT, mock_test_id: MOCK, user_id: USER, status: 'in_progress', started_at: startedAt, submitted_at: null, last_question_order: 1, visited_orders: [1], chosen_section_ids: null, test_results: [] }],
      attempt_answers: [],
    },
    rpc: {
      ...base.rpc,
      // OTP-ATTEMPT-LIMIT (186): the e-mail code counter says "ok" (the fixture never blocks a code)
      fn_otp_attempt: 'ok',
    },
    ids: { MOCK, ATTEMPT },
  };
};
module.exports.IDS = { MOCK: id(7001), ATTEMPT: id(7004) };
