/**
 * DAILY-STUDY-PLAN Phase 1 fixture data (owner #127 screenshots) — the made-up student of data/student.cjs (no real person,
 * example.test address only; gate FAKE-SUPABASE-FENCE F-5) in SIX plan states: normal, progress (2 of 4), alldone, new,
 * missed and close (exam in 12 days). One fake server run serves all six: targets-plan.cjs calls setPlanState(<state>)
 * before each shot and the fake reads `tables` / `rpc` on every request (getters below).
 * Dates are relative to the real clock in India time (the plan's "today"), not a fixed day, so the plan always has
 * today's Daily Mock (one template per weekday) and today's Daily 10Q.
 */
'use strict';

const base = require('./student.cjs');

const STATES = ['normal', 'progress', 'alldone', 'new', 'missed', 'close'];
let STATE = 'normal';

const IST = 330 * 60 * 1000;
const istToday = () => new Date(Date.now() + IST).toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** an ISO instant at <hh:mm> India time, <offset> days from today */
const at = (offset, hh = 10, mm = 0) => new Date(Date.parse(`${addDays(istToday(), offset)}T00:00:00Z`) - IST + (hh * 60 + mm) * 60000).toISOString();
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function build(state) {
  const b = base();
  const USER = b.user.id;
  const t = b.tables;
  const cgl = t.exams.find((e) => e.slug === 'ssc-cgl');
  const today = istToday();
  const isNew = state === 'new';
  const examDays = state === 'close' ? 12 : 64;
  const minutes = state === 'close' ? 90 : 60;

  // Memory Lock columns on the student's mistakes: 6 due today (normal / missed / close); in progress / alldone all
  // six were answered today (next due later); a new student has no mistakes at all
  const open = t.user_mistake_vault.filter((v) => v.lifecycle_status !== 'MASTERED');
  const vault = isNew
    ? []
    : t.user_mistake_vault.map((v) => {
        const i = open.indexOf(v);
        const due = i >= 0 && i < 6;
        const reviewedToday = due && (state === 'progress' || state === 'alldone');
        return {
          ...v,
          ml_state: 'LEARNING',
          ml_due_at: reviewedToday ? at(3, 0) : due ? at(0, 0) : at(5, 0),
          ml_last_reviewed_at: reviewedToday ? at(0, 8, 10 + i) : state === 'missed' ? at(-3, 19) : at(-1, 20),
          questions: { time_sensitive: false },
        };
      });

  // practice answers: yesterday (normal / progress / alldone / close), only the day before yesterday (missed), none (new);
  // a full set of topic practice today (progress / alldone)
  const answers = [];
  const ans = (n, when, mode = 'TOPIC') => {
    for (let k = 0; k < n; k++) answers.push({ id: `pa-${answers.length + 1}`, user_id: USER, question_id: t.questions[k % t.questions.length].id, is_correct: k % 3 !== 0, answered_at: when, mode, set_id: null, language: 'en' });
  };
  if (state === 'missed') ans(10, at(-2, 19));
  else if (!isNew) ans(10, at(-1, 19));
  if (state === 'progress' || state === 'alldone') ans(10, at(0, 8, 40));

  // the mocks: one Daily Mock template per weekday (a published fixed test each) + today's / yesterday's Daily 10Q
  const dm = (w, i) => ({ id: `00000000-0000-4000-8000-0000000071${String(i).padStart(2, '0')}`, title: ['Full-length mock', 'Quant drill', 'Reasoning drill', 'English drill', 'GA drill', 'Quant drill 2', 'Mixed drill'][i], duration_minutes: i === 0 ? 60 : 15, total_questions: i === 0 ? 100 : 25, status: 'published', is_dynamic: false });
  const templates = WEEKDAYS.map((w, i) => ({ slug: `ssc-cgl-daily-${w}`, exam_id: cgl.id, is_active: true, mock_tests: [dm(w, i)] }));
  const quizToday = { id: '00000000-0000-4000-8000-000000007201', slug: `ca-daily-${today}`, status: 'published', duration_minutes: 8, title: 'Daily 10Q' };
  const quizYesterday = { id: '00000000-0000-4000-8000-000000007202', slug: `ca-daily-${addDays(today, -1)}`, status: 'published', duration_minutes: 8, title: 'Daily 10Q' };
  const attempts = [];
  if (!isNew && state !== 'missed') attempts.push({ id: 'ta-1', user_id: USER, mock_test_id: quizYesterday.id, started_at: at(-1, 21), submitted_at: at(-1, 21, 9) });
  if (state === 'alldone') attempts.push({ id: 'ta-2', user_id: USER, mock_test_id: quizToday.id, started_at: at(0, 9), submitted_at: at(0, 9, 7) });

  // lesson progress: the Percentage lesson being read (yesterday; today in alldone); none for a new student
  const progress = isNew ? [] : t.user_lesson_progress.map((p) => ({ ...p, updated_at: state === 'alldone' ? at(0, 8, 55) : state === 'missed' ? at(-2, 20) : at(-1, 18) }));

  return {
    tables: {
      ...t,
      user_mistake_vault: vault,
      practice_answers: answers,
      test_attempts: attempts,
      user_lesson_progress: progress,
      mock_templates: templates,
      mock_tests: [...templates.flatMap((x) => x.mock_tests), quizToday, quizYesterday],
      exam_cycles: [{ id: 'cy-1', exam_id: cgl.id, status: 'active', cycle_year: 2027, created_at: '2026-06-01T00:00:00Z', exam_window_start: addDays(today, examDays), exam_window_end: null, dates_tentative: false }],
      exam_patterns: t.exam_patterns.map((p) => ({ ...p, duration_minutes: 60 })),
      learning_activity_events: isNew ? [] : t.learning_activity_events,
    },
    rpc: {
      ...b.rpc,
      fn_get_my_onboarding: { ...b.rpc.fn_get_my_onboarding, daily_minutes: minutes, own_exam_dates: {} },
      // the exam course is not live in this fixture (no launch row): the plan's lesson comes from the lesson being read
      fn_exam_course_outline: { chapters: [] },
      fn_exam_syllabus_read_model: { nodes: [] },
    },
  };
}

function studyPlanFixture() {
  const b = base();
  return {
    user: b.user,
    get tables() {
      return build(STATE).tables;
    },
    get rpc() {
      return build(STATE).rpc;
    },
    errors: b.errors,
  };
}
studyPlanFixture.STATES = STATES;
studyPlanFixture.setPlanState = (s) => {
  if (!STATES.includes(s)) throw new Error(`unknown plan state ${s}`);
  STATE = s;
};
module.exports = studyPlanFixture;
