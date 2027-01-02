/**
 * ROUTE-HEADROOM-1 fixture data for the fake Supabase. It is the made-up student and lessons of learn.cjs (UI-4 LEARN,
 * copied verbatim), plus a public mock list with English-, Hindi- and no-medium papers. That way the exam page shows the
 * client pieces this lane changes:
 *   /exams/ssc-chsl  signed in, not following → "Add to my exams" (AddExamButton) + the medium filter (MockMediumFilter)
 *   /exams/ssc-cgl   signed in, following → "Continue" + the medium filter
 * Mock titles and figures are invented. The fake ignores every write (screenshots never write).
 */
'use strict';
const learnFixture = require('./learn.cjs');

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

module.exports = function headroomFixture() {
  const base = learnFixture();
  const mock = (n, title, type, medium, free) => ({ id: id(2100 + n), title, test_type: type, total_questions: 100, duration_minutes: 60, total_marks: 200, is_free: free, medium });
  const MOCKS = [
    mock(1, 'Full Mock 1 (English)', 'full_length', 'en', true),
    mock(2, 'Full Mock 1 (Hindi)', 'full_length', 'hi', true),
    mock(3, 'Full Mock 2 (English)', 'full_length', 'en', false),
    mock(4, 'Quant Sectional 1', 'sectional', null, false),
  ];
  return {
    ...base,
    rpc: {
      ...base.rpc,
      fn_public_exam_mocks: () => MOCKS,
    },
  };
};
