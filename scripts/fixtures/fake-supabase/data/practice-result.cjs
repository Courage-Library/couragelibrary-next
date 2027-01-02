/**
 * Fixture data for the fake Supabase — UI-3 PRACTICE + RESULT + REVIEW screenshots (approved mockup "Courage UI v1 ·
 * Practice, result & review", owner decisions D1–D10, 1 Jan 2027). A TEST TOOL (scripts/ only), made-up data only.
 * The MOCK-RULES 2a set (data/mock-rules.cjs: the topic-test questions, the drill, the student's mock attempts) plus ONE
 * rpc the practice screens need to show an answered question: fn_check_practice_answer, answered by a fixed rule —
 * option A is the key of every question, so a shot can show a right answer (pick A) and a wrong one (pick B).
 * The fake ignores writes: nothing is recorded, nothing reaches the Mistake Vault.
 */
'use strict';
const mockRules = require('./mock-rules.cjs');

const EXPLANATION = 'Made-up explanation for the screenshots. The key is A in every fixture question.\nThe second line shows how a longer explanation wraps.';

module.exports = function practiceResultFixture() {
  const base = mockRules();
  return {
    ...base,
    rpc: {
      ...base.rpc,
      fn_check_practice_answer: (args) => {
        const picked = args && typeof args.p_selected_option_key === 'string' ? args.p_selected_option_key : null;
        const right = picked === 'A';
        return { success: true, is_correct: right, correct_option_key: 'A', explanation_md: EXPLANATION, saved_to_mistakes: !right };
      },
    },
  };
};

module.exports.IDS = mockRules.IDS;
