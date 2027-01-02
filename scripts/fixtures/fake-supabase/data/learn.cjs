/**
 * UI-4 LEARN fixture data for the fake Supabase — the made-up student of student.cjs (no real person, no real data) with
 * a Learn tab worth looking at: SSC CGL as a LIVE course, 6 published lessons over 3 subjects (one read, one in progress,
 * four not started), a Hindi version of one lesson, and topics with no lesson yet ("coming soon", some with practice).
 * Lesson text is invented for the screenshots. Writes are ignored by the fake (screenshots never write).
 */
'use strict';
const studentFixture = require('./student.cjs');

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const day = (d, h = 10) => new Date(Date.UTC(2026, 11, 19 - d, h, 0, 0)).toISOString();

module.exports = function learnFixture() {
  const base = studentFixture();
  const USER = base.user.id;
  const EX_CGL = id(101);
  const nodes = base.tables.canonical_taxonomy_nodes;
  const subjects = nodes.filter((n) => n.node_type === 'SUBJECT');
  const topics = nodes.filter((n) => n.node_type === 'TOPIC');
  const topic = (name) => topics.find((t) => t.name === name);

  const meta = (title, summary, minutes) => ({ title, summary, estimated_minutes: minutes });
  const P = (i, text) => ({ id: `p-${i}`, type: 'paragraph', text });
  const H = (i, text) => ({ id: `h-${i}`, type: 'heading', level: 2, text });

  const pct = base.tables.document_versions[0];
  const LESSONS = [
    { topic: 'Percentage', status: 'READING', last: 'formula-change', en: { meta: pct.lesson_meta, blocks: pct.blocks } },
    {
      topic: 'Profit and Loss',
      status: 'COMPLETED',
      en: {
        meta: meta('Profit and loss: cost price is the base', 'Profit and loss are always a percentage of the cost price. Learn the two formulas and the one trap SSC repeats.', 8),
        blocks: [
          P(1, 'Every profit or loss question starts from the **cost price** (CP): what the seller paid. The selling price (SP) is what the buyer pays.'),
          H(1, 'The two formulas'),
          { id: 'f-profit', type: 'formula', name: 'Profit percent', latex: '\\frac{SP - CP}{CP} \\times 100', reading: 'Selling price minus cost price, divided by the cost price, times 100.' },
          { id: 'f-loss', type: 'formula', name: 'Loss percent', latex: '\\frac{CP - SP}{CP} \\times 100', reading: 'Cost price minus selling price, divided by the cost price, times 100.' },
          H(2, 'Common trap'),
          { id: 'trap-base', type: 'trap', kind: 'FORMULA_CONFUSION', text: 'Taking the percentage on the selling price.', why: 'Profit and loss percent are always on the cost price unless the question says otherwise.' },
          { id: 'sum-pl', type: 'revision_summary', bullets: ['Profit and loss are on the cost price.', 'SP = CP × (100 + profit%) / 100.', 'Two equal successive changes never cancel.'] },
        ],
      },
      hi: {
        meta: meta('लाभ और हानि: क्रय मूल्य ही आधार है', 'लाभ और हानि हमेशा क्रय मूल्य के प्रतिशत में होते हैं। दो सूत्र और SSC का एक बार-बार आने वाला जाल।', 8),
        blocks: [
          P(1, 'हर लाभ-हानि प्रश्न **क्रय मूल्य** (CP) से शुरू होता है: विक्रेता ने जो चुकाया। विक्रय मूल्य (SP) वह है जो खरीदार चुकाता है।'),
          H(1, 'दो सूत्र'),
          { id: 'f-profit', type: 'formula', name: 'लाभ प्रतिशत', latex: '\\frac{SP - CP}{CP} \\times 100', reading: 'विक्रय मूल्य घटा क्रय मूल्य, भाग क्रय मूल्य, गुणा 100।' },
          H(2, 'आम गलती'),
          { id: 'trap-base', type: 'trap', kind: 'FORMULA_CONFUSION', text: 'प्रतिशत को विक्रय मूल्य पर निकालना।', why: 'जब तक प्रश्न अलग न कहे, लाभ और हानि प्रतिशत क्रय मूल्य पर ही होते हैं।' },
          { id: 'sum-pl', type: 'revision_summary', bullets: ['लाभ और हानि क्रय मूल्य पर होते हैं।', 'दो बराबर क्रमिक बदलाव कभी रद्द नहीं होते।'] },
        ],
      },
    },
    {
      topic: 'Time and Work',
      status: null,
      en: {
        meta: meta('Combined work: add rates, not days', 'When people work together their daily rates add. The days never do.', 7),
        blocks: [
          P(1, 'If A finishes a job in 12 days, A does **1/12** of the job each day. That share per day is A\u2019s **rate**. When two people work together, their rates add.'),
          H(1, 'Rate'),
          { id: 'f-together', type: 'formula', name: 'Working together', latex: '\\frac{1}{a} + \\frac{1}{b} = \\frac{a + b}{ab}', reading: 'One over a plus one over b equals a plus b over a times b.' },
          H(2, 'Example'),
          { id: 'ex-1', type: 'solved_example', difficulty: 'EASY', question: 'A can finish a job in 12 days and B in 18 days. How long do they take together?', steps: [{ text: 'Rates: 1/12 and 1/18 of the job per day.' }, { text: 'Together: 1/12 + 1/18 = 5/36 of the job per day.' }, { text: 'Days: 36 / 5 = 7.2 days.' }], answer: '7.2 days' },
          H(3, 'Common trap'),
          { id: 'trap-avg', type: 'trap', kind: 'DISTRACTOR_TRAP', text: 'Averaging the days: 12 and 18 give 15, halved to 7.5.', why: 'Days do not add; rates do.' },
          H(4, 'LCM shortcut'),
          P(2, 'Take the LCM of 12 and 18 as the total work: 36 units. A does 3 units a day, B does 2, together 5, so 36 / 5 = 7.2 days.'),
          { id: 'qc-1', type: 'quick_check', prompt: 'A can finish a job in 10 days and B in 15 days. How long do they take together?', options: [{ id: 'a', text: '12.5 days', correct: false, feedback: 'That averages the days. Add the rates instead.' }, { id: 'b', text: '6 days', correct: true, feedback: '1/10 + 1/15 = 1/6, so 6 days.' }] },
          { id: 'sum-tw', type: 'revision_summary', bullets: ['Rate = 1 / days.', 'Rates add when people work together.', 'Use LCM units for speed.', 'Never average the days.'] },
        ],
      },
    },
    { topic: 'Analogy', status: 'COMPLETED', en: { meta: meta('Analogy: find the relation first', 'Name the relation in the first pair before you look at the options.', 5), blocks: [P(1, 'An analogy question gives one pair and asks for a second pair with the **same relation**. Say the relation in words first.'), H(1, 'Relations SSC uses most'), { id: 'l-1', type: 'list', ordered: false, items: ['Worker and tool', 'Part and whole', 'Cause and effect', 'Number patterns'] }] } },
    { topic: 'Series', status: null, en: { meta: meta('Number series: check the differences', 'Most SSC series are built from differences, ratios or squares.', 6), blocks: [P(1, 'Write the difference between each pair of numbers. If the differences repeat or grow steadily, the pattern is found.'), H(1, 'Three checks in order'), { id: 'l-1', type: 'list', ordered: true, items: ['Differences', 'Ratios', 'Squares and cubes'] }] } },
    { topic: 'Error Spotting', status: null, en: { meta: meta('Error spotting: subject and verb first', 'Half of all SSC error questions are about subject and verb agreement.', 6), blocks: [P(1, 'Read the sentence once for meaning, then find the subject of each verb and check that they agree.'), H(1, 'Neither and either'), P(2, 'With **neither … nor**, the verb follows the nearer subject: Neither the teacher nor the students **were** present.')] } },
  ];

  const docs = [];
  const versions = [];
  const progress = [];
  const servable = [];
  const chapters = new Map();
  LESSONS.forEach((L, i) => {
    const t = topic(L.topic);
    const DOC = i === 0 ? pct.document_id : id(1500 + i);
    const VER = i === 0 ? pct.id : id(1600 + i);
    docs.push({
      id: DOC, canonical_slug: t.slug, document_type: 'NODE_LESSON', access_level: 'FREE', status: 'PUBLISHED', current_published_version_id: VER, node_id: t.id, is_test_content: false,
      node: { id: t.id, name: t.name, slug: t.slug, node_type: 'TOPIC', parent_id: t.parent_id, is_active: true, root_subject_id: t.root_subject_id, hierarchy_path: t.hierarchy_path },
      current_version: { id: VER, is_published: true, review_status: 'PUBLISHED', published_at: day(20 - i), content_format: 'BLOCKS', language: 'en' },
      learning_units: [],
    });
    const v = (lang, body, vid) => ({ id: vid, document_id: DOC, language: lang, is_current: true, is_published: true, review_status: 'PUBLISHED', content_format: 'BLOCKS', published_at: day(20 - i), lesson_meta: body.meta, blocks: body.blocks });
    versions.push(v('en', L.en, VER));
    if (L.hi) versions.push(v('hi', L.hi, id(1700 + i)));
    if (L.status) progress.push({ user_id: USER, document_id: DOC, status: L.status, last_block_id: L.last ?? null, updated_at: day(i, 8) });
    servable.push({ document_id: DOC, canonical_slug: t.slug, node_id: t.id, node_type: 'TOPIC', topic_id: t.id, chapter_position: 1, published_at: day(20 - i), hi_current: Boolean(L.hi) });
    chapters.set(t.id, { topic_id: t.id, name: t.name, subject_name: subjects.find((s) => s.id === t.root_subject_id).name, weightage_tier: 'CORE', expected_questions_max: 3, lessons: [{ document_id: DOC, slug: t.slug, position: 1, node_id: t.id, name: t.name, node_type: 'TOPIC', hi_available: Boolean(L.hi) }] });
  });

  // the SSC CGL syllabus: one SECTION per subject, one UNIT per master topic (every topic listed; no lesson = coming soon)
  const rmNodes = [];
  subjects.forEach((s, i) => {
    const SEC = id(1200 + i);
    rmNodes.push({ id: SEC, parent_id: null, kind: 'SECTION', title: s.name, slug: s.slug, order: i + 1, weightage_tier: null, topics: [] });
    topics
      .filter((t) => t.root_subject_id === s.id)
      .forEach((t, j) => rmNodes.push({ id: id(1300 + i * 20 + j), parent_id: SEC, kind: 'UNIT', title: t.name, slug: t.slug, order: j + 1, weightage_tier: 'CORE', topics: [{ node_id: t.id, topic_id: t.id }] }));
  });

  return {
    ...base,
    tables: {
      ...base.tables,
      learning_documents: docs,
      document_versions: versions,
      user_lesson_progress: progress,
      exam_course_launches: [{ exam_id: EX_CGL, status: 'LIVE' }],
      lesson_quick_check_attempts: [],
      lesson_reading_sessions: progress.map((p) => ({ user_id: USER, document_id: p.document_id, started_at: day(2, 8), end_reached_at: p.status === 'COMPLETED' ? day(2, 9) : null })),
    },
    rpc: {
      ...base.rpc,
      fn_servable_node_lessons: servable,
      fn_live_course_document_ids: docs.map((d) => d.id),
      fn_exam_course_outline: { state: 'AVAILABLE', chapters: [...chapters.values()], totals: { mapped_nodes: topics.length, covered_nodes: chapters.size } },
      fn_exam_syllabus_read_model: { state: 'AVAILABLE', nodes: rmNodes },
      // TM-1b (migration 197 shape; made-up values): four topics with a status, every other topic left out → "unknown" →
      // the subject screen keeps its learned-only rail there (fails closed)
      fn_topic_status: {
        success: true,
        code: 'OK',
        topics: [
          ['Percentage', 'improving', { learned: false, practiced: true, mocked: false, revised: null, mastered: false }, 24, 62],
          ['Profit and Loss', 'strong', { learned: true, practiced: true, mocked: true, revised: false, mastered: false }, 41, 81],
          ['Time and Work', 'not-started', { learned: false, practiced: false, mocked: false, revised: null, mastered: false }, 0, null],
          ['Simple Interest', 'weak', { learned: null, practiced: true, mocked: false, revised: null, mastered: false }, 12, 38],
        ]
          .filter(([name]) => topic(name))
          .map(([name, status, steps, answered, accuracy]) => ({ topic_id: topic(name).id, status, steps, answered, correct: accuracy === null ? 0 : Math.round((answered * accuracy) / 100), accuracy, trend: null, last_answered_at: answered ? day(1, 9) : null })),
      },
    },
  };
};
