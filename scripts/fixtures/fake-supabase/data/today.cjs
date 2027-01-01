/**
 * UI-1 TODAY fixture data (owner brief 1 Jan 2027: screenshots before / after at 360 + 1440, incl. new student, no exam,
 * failed section; the avatar drawer open on Today and on Mistake Vault). The made-up student of data/student.cjs through
 * data/study-plan.cjs (no real person, example.test address only; gate FAKE-SUPABASE-FENCE F-5), in FOUR states:
 *   normal   the study-plan "progress" day (2 of 4 done), a live 6-day streak (today counts), 4 Memory Lock items locked
 *   new      a brand-new student (no mistakes, no streak)
 *   noexam   setup finished with "Decide later" (no main exam)
 *   error    the plan's open-mistakes read fails (PostgREST error) — only Today's plan section says so
 * targets-today.cjs calls setTodayState(<state>) before each shot; the fake reads the getters on every request.
 */
'use strict';

const planFixture = require('./study-plan.cjs');

const STATES = ['normal', 'new', 'noexam', 'error'];
let STATE = 'normal';

const IST = 330 * 60 * 1000;
const istToday = () => new Date(Date.now() + IST).toISOString().slice(0, 10);

function build(state) {
  planFixture.setPlanState(state === 'new' ? 'new' : 'progress');
  const p = planFixture();
  const tables = p.tables;
  const rpc = p.rpc;
  const user = p.user.id;
  const vault = tables.user_mistake_vault.map((v, i) => ({ ...v, ml_state: i < 4 ? 'locked' : 'learning' }));
  const streak = state === 'normal' ? [{ user_id: user, current_streak: 6, longest_streak: 11, is_frozen: false, last_qualifying_date: istToday() }] : [];
  const onboarding = state === 'noexam' ? { ...rpc.fn_get_my_onboarding, exam_slugs: [], exam_ids: [], goal_exam_slugs: [] } : rpc.fn_get_my_onboarding;
  const errors = { ...(p.errors || {}) };
  if (state === 'error') {
    // the plan's open-mistakes read (lifecycle filter) fails; other reads of the vault still answer
    errors.user_mistake_vault = (params) => (/lifecycle_status/.test(String(params)) ? { code: '57014', message: 'canceling statement due to statement timeout' } : null);
  }
  return { tables: { ...tables, user_mistake_vault: vault, user_streaks: streak }, rpc: { ...rpc, fn_get_my_onboarding: onboarding }, errors };
}

function todayFixture() {
  const b = planFixture();
  return {
    user: b.user,
    get tables() {
      return build(STATE).tables;
    },
    get rpc() {
      return build(STATE).rpc;
    },
    get errors() {
      return build(STATE).errors;
    },
  };
}
todayFixture.STATES = STATES;
todayFixture.setTodayState = (s) => {
  if (!STATES.includes(s)) throw new Error(`unknown Today state ${s}`);
  STATE = s;
};
module.exports = todayFixture;
