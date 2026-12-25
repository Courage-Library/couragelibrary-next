/**
 * Fixture data for the fake Supabase — ONE made-up student (no real person, no real data; example.test address only;
 * gate FAKE-SUPABASE-FENCE F-5). Shaped from the reads the student pages make (DESIGN-V2-1 P1 map, 19 Dec 2026):
 * /dashboard, /practice, /mistakes, /learn/quantitative-aptitude/percentage, plus the shared shell.
 *
 * Matches production where production differs from the schema: the four dashboard reads that fail in production
 * (user_exam_readiness, user_topic_mastery, daily_study_recommendations, the user_mistake_vault "status" count) answer
 * the same PostgREST error here, so the screenshots never show a card a student never sees.
 * Deterministic: fixed ids and fixed dates relative to a fixed "today" (2026-12-19).
 */
'use strict';

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const day = (d, h = 10) => new Date(Date.UTC(2026, 11, 19 - d, h, 0, 0)).toISOString();

module.exports = function studentFixture() {
  const USER = id(1);
  const user = {
    id: USER,
    aud: 'authenticated',
    role: 'authenticated',
    email: 'aarav.student@example.test',
    email_confirmed_at: day(60),
    phone: '',
    app_metadata: { provider: 'email', providers: ['email'], adult_confirmed: true },
    user_metadata: { full_name: 'Aarav Sharma' },
    identities: [],
    created_at: day(60),
    updated_at: day(1),
  };

  // ---------------------------------------------------------------- exams + taxonomy
  const EX = { cgl: id(101), chsl: id(102), mts: id(103) };
  const exams = [
    { id: EX.chsl, slug: 'ssc-chsl', title: 'SSC CHSL', category_id: id(91), is_active: true },
    { id: EX.cgl, slug: 'ssc-cgl', title: 'SSC CGL', category_id: id(91), is_active: true },
    { id: EX.mts, slug: 'ssc-mts', title: 'SSC MTS', category_id: id(91), is_active: true },
  ];
  const SUB = { qa: id(201), reas: id(202), eng: id(203), ga: id(204) };
  const subjectNodes = [
    ['qa', 'Quantitative Aptitude', 'quantitative-aptitude'],
    ['reas', 'General Intelligence & Reasoning', 'reasoning'],
    ['eng', 'English Comprehension', 'english'],
    ['ga', 'General Awareness', 'general-awareness'],
  ].map(([k, name, slug], i) => ({ id: SUB[k], name, slug, node_type: 'SUBJECT', hierarchy_path: slug, parent_id: null, root_subject_id: SUB[k], is_active: true, is_internal: false, display_order: i + 1, metadata: {} }));
  const topicSpec = {
    qa: ['Percentage', 'Profit and Loss', 'Ratio and Proportion', 'Time and Work', 'Simple Interest', 'Averages'],
    reas: ['Analogy', 'Coding-Decoding', 'Series', 'Blood Relations', 'Syllogism'],
    eng: ['Reading Comprehension', 'Error Spotting', 'Synonyms and Antonyms', 'Idioms and Phrases'],
    ga: ['Indian Polity', 'Modern History', 'Geography of India', 'Static GK'],
  };
  let n = 300;
  const topics = [];
  for (const [k, names] of Object.entries(topicSpec)) {
    const parent = subjectNodes.find((s) => s.id === SUB[k]);
    names.forEach((name, i) => {
      const slug = name.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      topics.push({ id: id(++n), name, slug, node_type: 'TOPIC', hierarchy_path: `${parent.hierarchy_path}.${slug}`, parent_id: parent.id, root_subject_id: parent.id, is_active: true, is_internal: false, display_order: i + 1, metadata: {} });
    });
  }
  const topic = (name) => topics.find((t) => t.name === name);
  const PCT = topic('Percentage');

  // servable published questions per topic (the practice chooser hides a topic with 0)
  const questions = [];
  topics.forEach((t, i) => {
    const count = [24, 18, 0, 31, 12, 9, 40, 22, 15, 0, 11, 28, 16, 20, 7, 33, 26, 14, 19][i % 19];
    for (let q = 0; q < count; q++) questions.push({ id: id(10000 + i * 100 + q), status: 'published', exam_id: EX.cgl, time_sensitive: false, canonical_topic_id: t.id });
  });

  // ---------------------------------------------------------------- the one lesson (Learn)
  const DOC = id(501);
  const VER = id(502);
  const lessonDoc = {
    id: DOC, canonical_slug: 'percentage', document_type: 'NODE_LESSON', access_level: 'FREE', status: 'PUBLISHED', current_published_version_id: VER, node_id: PCT.id, is_test_content: false,
    node: { id: PCT.id, name: PCT.name, slug: PCT.slug, node_type: 'TOPIC', parent_id: PCT.parent_id, is_active: true, root_subject_id: PCT.root_subject_id, hierarchy_path: PCT.hierarchy_path },
    current_version: { id: VER, is_published: true, review_status: 'PUBLISHED', published_at: day(20), content_format: 'BLOCKS', language: 'en' },
    learning_units: [],
  };
  const lessonVersion = {
    id: VER, document_id: DOC, language: 'en', is_current: true, is_published: true, review_status: 'PUBLISHED', content_format: 'BLOCKS', published_at: day(20),
    lesson_meta: { title: 'Percentage', summary: 'What a percentage means, how to turn it into a fraction, and the three question types SSC asks most.', estimated_minutes: 12 },
    blocks: [
      { id: 'intro', type: 'paragraph', text: 'A **percentage** is a number out of 100. 25% means 25 out of every 100, which is the same as the fraction 1/4.' },
      { id: 'h-convert', type: 'heading', level: 2, text: 'Fractions you should know by heart' },
      { id: 'list-fractions', type: 'list', ordered: false, items: ['1/2 = 50%', '1/4 = 25%', '1/5 = 20%', '1/8 = 12.5%', '1/3 = 33.33%'] },
      { id: 'formula-change', type: 'formula', name: 'Percentage change', latex: '\\frac{\\text{new} - \\text{old}}{\\text{old}} \\times 100', reading: 'New value minus old value, divided by the old value, times 100.' },
      { id: 'tip-base', type: 'callout', variant: 'TIP', title: 'Watch the base', text: 'A 20% rise followed by a 20% fall does not bring you back: the second 20% is taken on a bigger number.' },
      { id: 'h-types', type: 'heading', level: 2, text: 'The three question types' },
      { id: 'list-types', type: 'list', ordered: true, items: ['Find x% of a number.', 'Find what percent one number is of another.', 'Find the percentage change between two values.'] },
      { id: 'outro', type: 'paragraph', text: 'Practise each type until the fraction comes to mind before the calculation does.' },
    ],
  };

  // ---------------------------------------------------------------- mistakes
  const COG = [
    { id: id(601), name: 'Concept gap', description: 'The idea behind the question was not clear yet.', is_active: true, display_order: 1 },
    { id: id(602), name: 'Calculation slip', description: 'The method was right; the arithmetic went wrong.', is_active: true, display_order: 2 },
    { id: id(603), name: 'Misread the question', description: 'A word or number in the question was missed.', is_active: true, display_order: 3 },
    { id: id(604), name: 'Time pressure', description: 'Answered in a hurry near the end.', is_active: true, display_order: 4 },
  ];
  const subjectRow = (sid) => {
    const s = subjectNodes.find((x) => x.id === sid);
    return { id: s.id, name: s.name };
  };
  const mistakeSpec = [
    ['Percentage', 3, 'UNRESOLVED', 0, 1, 'A shop raises a price by 20% and then gives a 20% discount. What is the net change in the price?'],
    ['Profit and Loss', 2, 'REVISITING', 1, 0, 'By selling an article for Rs 450 a trader loses 10%. At what price should he sell it to gain 10%?'],
    ['Time and Work', 1, 'UNRESOLVED', 0, 2, 'A can finish a job in 12 days and B in 18 days. In how many days can they finish it together?'],
    ['Coding-Decoding', 2, 'UNRESOLVED', 0, 1, 'If PAPER is written as QBQFS, how is PENCIL written in that code?'],
    ['Syllogism', 1, 'MASTERED', 3, 0, 'All pens are books. Some books are bags. Which conclusion follows?'],
    ['Error Spotting', 1, 'REVISITING', 2, 2, 'Find the part with an error: Neither the teacher nor the students was present in the hall.'],
    ['Indian Polity', 2, 'UNRESOLVED', 0, 0, 'Which Article of the Constitution deals with the Right to Constitutional Remedies?'],
    ['Simple Interest', 1, 'UNRESOLVED', 0, 3, 'At what rate of simple interest does a sum double itself in 8 years?'],
  ];
  const vault = [];
  const qVersions = [];
  const occurrences = [];
  mistakeSpec.forEach(([tname, count, status, streak, cog, text], i) => {
    const t = topic(tname);
    const QID = id(700 + i);
    const VID = id(800 + i);
    const VAULT = id(900 + i);
    const cogRow = COG[cog];
    const last = day(i + 1, 9 + i);
    vault.push({
      id: VAULT, user_id: USER, question_id: QID, topic_id: t.id, subject_id: t.root_subject_id, total_mistakes_count: count, consecutive_correct_in_remediation: streak, lifecycle_status: status,
      primary_cognitive_type_id: cogRow.id, user_override_cognitive_type_id: null, user_custom_notes: null, first_mistake_at: day(i + 10), last_mistake_at: last, mastered_at: status === 'MASTERED' ? day(i) : null,
      topics: { id: t.id, name: t.name, slug: t.slug, subject_id: t.root_subject_id, subjects: subjectRow(t.root_subject_id) },
      subjects: subjectRow(t.root_subject_id),
      mistake_cognitive_types: { id: cogRow.id, name: cogRow.name, description: cogRow.description },
    });
    qVersions.push({ id: VID, question_id: QID, question_text: text, is_current: true, lifecycle_status: 'PUBLISHED' });
    for (let k = 0; k < count; k++) {
      occurrences.push({ id: id(1000 + i * 10 + k), vault_id: VAULT, user_id: USER, question_id: QID, question_version_id: VID, attempt_answer_id: null, source_context: 'PRACTICE', source_reference_id: null, selected_option_id: null, response_time_seconds: 40 + i * 7, inferred_cognitive_type_id: cogRow.id, occurrence_status: 'RECORDED', occurred_at: day(i + 1 + k * 4, 9 + i) });
    }
  });

  return {
    user,
    tables: {
      // shared shell
      access_settings: [{ id: true, paywall_enabled: false }],
      exam_categories: [{ id: id(91), slug: 'ssc', name: 'SSC', is_active: true, is_internal: false }],
      exams,
      current_affairs_articles: [],
      // dashboard
      coin_wallets: [{ user_id: USER, current_balance: 120, lifetime_earned: 340 }],
      user_streaks: [{ user_id: USER, current_streak: 6, longest_streak: 11, is_frozen: false }],
      // ONBOARD-FIX-1: the student's own profile row (fake) — the shell avatar, Settings and Profile read it
      user_profiles: [{ id: USER, username: 'eagle_4821', username_changed_at: null, full_name: 'Aarav Sharma', avatar_choice: 'eagle', language_preference: 'en', qualification: 'graduate', home_state: 'DL', profile_public: false, adult_confirmed_at: null, leaderboard_opt_in: false, created_at: day(55) }],
      learning_activity_events: [
        { id: id(401), user_id: USER, event_type: 'LESSON_READ', resource_slug: 'percentage', time_spent_seconds: 780, occurred_at: day(0, 8) },
        { id: id(402), user_id: USER, event_type: 'PRACTICE_SESSION', resource_slug: 'profit-and-loss', time_spent_seconds: 1260, occurred_at: day(1, 18) },
        { id: id(403), user_id: USER, event_type: 'MISTAKE_DRILL', resource_slug: 'coding-decoding', time_spent_seconds: 540, occurred_at: day(2, 20) },
      ],
      batch_memberships: [],
      user_lesson_progress: [{ user_id: USER, document_id: DOC, status: 'READING', last_block_id: 'formula-change', updated_at: day(0, 8) }],
      test_attempts: [],
      // practice
      user_exam_goals: [{ user_id: USER, exam_id: EX.cgl, priority_rank: 1, is_active: true }],
      exam_patterns: [{ id: id(150), is_active: true, exam_cycles: { exam_id: EX.cgl }, pattern_sections: subjectNodes.map((s, i) => ({ subject_id: s.id, section_name: s.name, section_order: i + 1 })) }],
      canonical_taxonomy_nodes: [...subjectNodes, ...topics],
      questions,
      // learn
      learning_documents: [lessonDoc],
      document_versions: [lessonVersion],
      exam_syllabus_canonical_mappings: [],
      exam_node_notes: [],
      lesson_quick_check_attempts: [],
      lesson_reading_sessions: [],
      // mistakes
      user_mistake_vault: vault,
      user_mistake_occurrences: occurrences,
      user_mistake_drills: [],
      user_question_bookmarks: [],
      question_sources: [],
      question_versions: qVersions,
      subjects: subjectNodes.map((s) => ({ id: s.id, name: s.name })),
      mistake_cognitive_types: COG,
      attempt_answers: [],
      mock_questions: [],
    },
    // the reads that fail in production (42703: a column the select names does not exist) fail here too
    errors: {
      user_exam_readiness: () => ({ code: '42703', message: 'column does not exist' }),
      user_topic_mastery: () => ({ code: '42703', message: 'column does not exist' }),
      daily_study_recommendations: () => ({ code: '42703', message: 'column does not exist' }),
      user_mistake_vault: (params) => (params.has('status') ? { code: '42703', message: 'column user_mistake_vault.status does not exist' } : null),
    },
    rpc: {
      // RBAC-FIX R-A: the shell's one access read — a student: no team, no permission
      fn_my_access: { uid: USER, is_owner: false, is_team: false, roles: [], permissions: [], mfa_required: false, aal: 'aal1', mfa_ok: true },
      fn_public_mock_counts: [],
      fn_get_my_onboarding: { completed_at: day(55), language: 'en', exam_slugs: ['ssc-cgl'], exam_ids: [EX.cgl], goal_exam_slugs: ['ssc-cgl'], qualification: 'GRADUATE', home_state: 'Delhi', username: 'brave-tiger' },
      fn_live_course_document_ids: [],
      fn_reserved_question_ids: [],
      fn_servable_node_lessons: [{ document_id: DOC, canonical_slug: 'percentage', node_id: PCT.id, node_type: 'TOPIC', topic_id: PCT.id, chapter_position: 1, published_at: day(20), hi_current: false }],
      fn_access_allowed_many: (args) => (Array.isArray(args.p_keys) ? args.p_keys : []).map((k) => ({ item_key: k, tier: 'FREE', allowed: true })),
      fn_lesson_progress_save: { status: 'READING' },
      fn_taxonomy_topic_of: null,
      // SIGNED-IN-DEVICES (189): 7 made-up sessions (fake ids, sample browser strings), the first = this device. Times are
      // relative to the clock (not the fixed "today"), so "Active now / today / yesterday …" read as a student sees them.
      // The fake keeps no write: "Sign out" answers SIGNED_OUT and the card drops the row on the page only.
      fn_my_sessions: () => {
        const now = Date.now();
        const ago = (h) => new Date(now - h * 3_600_000).toISOString();
        const UA = [
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
          'Mozilla/5.0 (Linux; Android 14; SM-A146B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
          'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0 Mobile Safari/537.36',
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0',
        ];
        const last = [0.1, 3, 27, 80, 200, 500, 1000];
        const sessions = last.map((h, i) => ({ id: id(900 + i), signed_in_at: ago(h + 24 * (i + 3)), last_active_at: ago(h), user_agent: UA[i], is_current: i === 0 }));
        return { success: true, total: sessions.length, can_end_others: true, sessions };
      },
      fn_sign_out_session: (args) => ({ success: true, code: args && args.p_session_id === id(900) ? 'CURRENT_SESSION' : 'SIGNED_OUT' }),
    },
  };
};
