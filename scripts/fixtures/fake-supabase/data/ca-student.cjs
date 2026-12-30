/**
 * CA-8.3 fixture data (owner screenshots of the student Current Affairs pages) — the made-up student of student.cjs (no
 * real person, example.test address only; gate FAKE-SUPABASE-FENCE F-5) plus made-up Current Affairs stories. The
 * headlines are invented placeholders ("Sample …"), never real news. Dates are relative to the real clock in India
 * time, so "today" always has stories in the normal state.
 *
 * Every story row is pre-joined the way the fake answers embedded selects (published_version for the CA-8.3 reads,
 * current_affairs_article_versions for the CA-5 hub read). Hidden rows prove the pages never show a draft: a DRAFT, an
 * ARCHIVED story, and a PUBLISHED article whose pointer names a DRAFT version (the fake applies the status filter but
 * not RLS, so that last row reaches the app and must be dropped by its own isolation check).
 *
 * setCaState(): 'normal' (today has stories + a published Daily 10Q) · 'empty' (nothing today; yesterday has stories)
 * · 'error' (every current_affairs_articles read answers a PostgREST 08006 error) · 'none' (no story published at all:
 * only the hidden rows — the dashboard card is hidden) · 'day-error' (only the one-day reads, news_date=eq., fail: the
 * card knows stories exist and shows "Couldn't load").
 */
'use strict';
const base = require('./student.cjs');

const STATES = ['normal', 'empty', 'error', 'none', 'day-error'];
let STATE = 'normal';

const IST = 330 * 60 * 1000;
const istToday = () => new Date(Date.now() + IST).toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const QUIZ_ID = id(7001);

function story(n, { slug, date, category, tier = 'MEDIUM', status = 'PUBLISHED', vstatus = 'PUBLISHED', headline, points, facts = [], exams = [], lesson = null, questions = 0, vno = 1, sources }) {
  const vid = id(6500 + n);
  const publishedAt = new Date(Date.parse(`${date}T04:30:00Z`) + n * 60000).toISOString();
  const version = {
    id: vid,
    status: vstatus,
    version_number: vno,
    headline,
    summary_md: points.map((p) => `- ${p}`).join('\n'),
    key_takeaways: points,
    important_facts: facts,
    published_at: status === 'PUBLISHED' ? publishedAt : null,
    current_affairs_sources: sources || [{ title: 'Press release', publisher: 'Sample ministry (fixture)', url: 'https://example.test/press-release', tier: 'TIER_1' }],
  };
  return {
    id: id(6000 + n),
    slug,
    status,
    news_date: date,
    category,
    importance_tier: tier,
    created_at: publishedAt,
    updated_at: publishedAt,
    published_version_id: status === 'PUBLISHED' ? vid : null,
    published_at: status === 'PUBLISHED' ? publishedAt : null,
    daily_quiz_mock_id: null,
    published_version: version,
    current_affairs_article_versions: version,
    current_affairs_exam_mappings: exams.map((title) => ({ exams: { title } })),
    current_affairs_learning_mappings: lesson ? [{ display_order: 1, learning_documents: { canonical_slug: lesson.slug, status: 'PUBLISHED', learning_units: { title: lesson.title } } }] : [],
    current_affairs_question_mappings: [{ count: questions }],
  };
}

function build(state) {
  const b = base();
  const today = istToday();
  const y = addDays(today, -1);
  const d = state === 'empty' ? y : today; // the day that has stories
  const published = [
    story(1, {
      slug: 'sample-central-bank-keeps-policy-rate',
      date: d,
      category: 'ECONOMY',
      tier: 'CRITICAL',
      vno: 2,
      headline: 'Sample: central bank keeps its policy rate unchanged',
      points: ['The monetary policy committee kept the policy rate unchanged in this fixture story.', 'The vote was 4–2; two members wanted a cut.', 'The inflation forecast for the year was lowered.'],
      facts: ['Policy rate: unchanged (fixture value)', 'Committee members: 6 (3 internal + 3 external)', 'Next review: in two months (fixture)'],
      exams: ['SSC CGL', 'SSC CHSL'],
      lesson: { slug: 'percentage', title: 'Percentage' },
      questions: 4,
      sources: [
        { title: 'Monetary policy statement', publisher: 'Sample central bank (fixture)', url: 'https://example.test/policy-statement', tier: 'TIER_1' },
        { title: 'Explainer', publisher: 'Sample national daily (fixture)', url: 'https://example.test/explainer', tier: 'TIER_3' },
      ],
    }),
    story(2, { slug: 'sample-two-countries-sign-trade-pact', date: d, category: 'INTERNATIONAL', tier: 'HIGH', headline: 'Sample: two countries sign a trade partnership', points: ['Zero duty on most exports under the fixture agreement.'], exams: ['SSC CGL'] }),
    story(3, { slug: 'sample-navy-commissions-vessel', date: d, category: 'DEFENCE', headline: 'Sample: navy commissions a new vessel', points: ['The third vessel of its class in this fixture story.'], exams: ['SSC GD Constable'] }),
    story(4, { slug: 'sample-space-agency-tests-engine', date: d, category: 'SCIENCE_TECH', headline: 'Sample: space agency tests a new engine', points: ['A full-duration hot test, according to the fixture.'] }),
    story(5, { slug: 'sample-scheme-extended', date: d, category: 'GOVT_SCHEMES', tier: 'LOW', headline: 'Sample: training scheme extended to 2030', points: ['Covers 1,000 institutes in a hub-and-spoke model (fixture).'] }),
    story(6, { slug: 'sample-wetland-site-added', date: d, category: 'ENVIRONMENT', tier: 'LOW', headline: 'Sample: a new wetland site is added to the list', points: ['The country now has more listed wetlands (fixture).'] }),
    story(7, { slug: 'sample-older-story', date: addDays(today, -4), category: 'NATIONAL', headline: 'Sample: an older national story', points: ['Published four days ago in the fixture.'] }),
    story(8, { slug: 'sample-earlier-month-story', date: addDays(today, -9), category: 'SPORTS', headline: 'Sample: a sports story from earlier', points: ['An earlier fixture story.'] }),
  ];
  const hidden = [
    // hidden: never shown on any page
    story(20, { slug: 'fixture-hidden-draft', date: d, category: 'NATIONAL', status: 'DRAFT', vstatus: 'DRAFT', headline: 'HIDDEN DRAFT must never render', points: ['hidden'] }),
    story(21, { slug: 'fixture-hidden-archived', date: d, category: 'NATIONAL', status: 'ARCHIVED', headline: 'HIDDEN ARCHIVED must never render', points: ['hidden'] }),
    { ...story(22, { slug: 'fixture-hidden-pointer-to-draft', date: d, category: 'NATIONAL', vstatus: 'DRAFT', headline: 'HIDDEN POINTER TO DRAFT must never render', points: ['hidden'] }) },
  ];
  const rows = state === 'none' ? hidden : [...published, ...hidden];
  const versions = rows
    .filter((r) => r.published_version && r.published_version.status === 'PUBLISHED')
    .flatMap((r) =>
      r.published_version.version_number > 1
        ? [
            { article_id: r.id, status: 'PUBLISHED', version_number: 1, published_at: new Date(Date.parse(r.published_at) - 3600000).toISOString() },
            { article_id: r.id, status: 'PUBLISHED', version_number: r.published_version.version_number, published_at: r.published_at },
            { article_id: r.id, status: 'DRAFT', version_number: r.published_version.version_number + 1, published_at: null },
          ]
        : [{ article_id: r.id, status: 'PUBLISHED', version_number: 1, published_at: r.published_at }],
    );
  return {
    ...b,
    tables: { ...b.tables, current_affairs_articles: rows, current_affairs_article_versions: versions },
    rpc: {
      ...(b.rpc || {}),
      fn_public_ca_daily_mock_id: (args) => (args && args.p_date === d ? QUIZ_ID : null),
      fn_public_mock_shape: (args) => (args && args.p_mock_test_id === QUIZ_ID ? [{ total_questions: 10, duration_minutes: 6, total_marks: 20 }] : []),
    },
    errors: {
      ...(b.errors || {}),
      current_affairs_articles: (params) =>
        STATE === 'error' || (STATE === 'day-error' && params && /^eq\./.test(params.get('news_date') || ''))
          ? { code: '08006', message: 'fixture: connection failure' }
          : null,
    },
  };
}

function caStudentFixture() {
  // the fake reads `tables` / `rpc` / `errors` on every request: getters follow setCaState()
  const out = { ...build(STATE) };
  for (const k of ['tables', 'rpc', 'errors']) Object.defineProperty(out, k, { enumerable: true, get: () => build(STATE)[k] });
  return out;
}
caStudentFixture.STATES = STATES;
caStudentFixture.setCaState = (s) => {
  if (!STATES.includes(s)) throw new Error(`unknown CA fixture state ${s}`);
  STATE = s;
};
caStudentFixture.istToday = istToday;
caStudentFixture.addDays = addDays;
module.exports = caStudentFixture;
