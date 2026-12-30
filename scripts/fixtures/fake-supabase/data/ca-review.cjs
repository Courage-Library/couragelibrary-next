/**
 * Fixture data for the fake Supabase — the OWNER on Current Affairs › Review (CA-8.2, owner-approved mockup tab
 * "Admin review"). INVENTED stories only (the headlines are placeholders in the mockup's style, not real news); every
 * source link is on example.test (gate FAKE-SUPABASE-FENCE F-5). The owner, the access answer and the audit rows come
 * from owner-team.cjs. Answers the reads the page makes: the queue read (articles with their versions and source tiers
 * pre-joined), the similar-story read (the same rows) and the existing detail GET (versions, sources, taxonomy / exam /
 * learning / question mappings). Writes are ignored by the fake server: targets-careview.cjs answers the decision calls
 * in the browser instead (never a write the fake would keep).
 * Story 4's feed text holds HTML on purpose: the E2E proves it shows as plain text.
 */
'use strict';
const ownerTeam = require('./owner-team.cjs');

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = (h, m = 0) => new Date(Date.UTC(2026, 11, 30, h, m, 0)).toISOString();
const link = (path) => `https://example.test/${path}`;
const TAX = id(990); // the single current-affairs node (D-TAX)
const EXAMS = { ssc: { id: id(991), title: 'SSC CGL', slug: 'ssc-cgl' }, bank: { id: id(992), title: 'IBPS PO', slug: 'ibps-po' }, rrb: { id: id(993), title: 'RRB NTPC', slug: 'rrb-ntpc' } };

function caReviewFixture() {
  const base = ownerTeam();
  const stories = [
    {
      n: 1, headline: 'RBI keeps repo rate at 5.25% in December policy', category: 'ECONOMY', tier: 'HIGH', date: '2026-12-30', created: at(6, 30), machine: true, feed: 'Daily digest',
      summary: 'The Monetary Policy Committee kept the policy repo rate unchanged at 5.25%. The vote was 4-2. The inflation forecast for the year was cut to 3.1%.',
      points: ['MPC kept the repo rate unchanged at 5.25%.', 'Vote 4-2; two members wanted a 25 basis point cut.', 'Inflation forecast cut to 3.1%.'],
      facts: ['Repo rate: 5.25% (unchanged)', 'MPC: 6 members (3 RBI + 3 external)'],
      sources: [['Monetary policy statement', 'Reserve Bank of India', link('rbi/policy-statement'), 'TIER_1'], ['RBI holds rates', 'National daily', link('daily/rbi-holds'), 'TIER_3'], ['Repo unchanged', 'Business news site', link('biz/repo-unchanged'), 'TIER_3']],
      exams: [['ssc', 'HIGH'], ['bank', 'CRITICAL'], ['rrb', 'MEDIUM']],
    },
    {
      n: 2, headline: 'India and Oman sign Comprehensive Economic Partnership Agreement', category: 'INTERNATIONAL', tier: 'HIGH', date: '2026-12-30', created: at(6, 25), machine: true, feed: 'Daily digest',
      summary: 'India and Oman signed a Comprehensive Economic Partnership Agreement. It gives zero duty on 98% of Indian exports to Oman.',
      points: ['Zero duty on 98% of Indian exports to Oman.', 'Covers goods, services and investment.'],
      facts: ['Partner: Oman', 'Coverage: 98% of export lines'],
      sources: [['Joint statement', 'Ministry of Commerce', link('commerce/oman-cepa'), 'TIER_2'], ['India-Oman deal', 'National daily', link('daily/oman-deal'), 'TIER_3']],
      exams: [['ssc', 'MEDIUM'], ['rrb', 'MEDIUM']],
    },
    {
      n: 3, headline: 'INS Aridhaman commissioned at Visakhapatnam', category: 'DEFENCE', tier: 'MEDIUM', date: '2026-12-29', created: at(3, 25), machine: true, feed: 'Defence wire',
      summary: 'The third nuclear-powered ballistic missile submarine of the Arihant class was commissioned at Visakhapatnam.',
      points: ['Third SSBN of the Arihant class.', 'Commissioned at Visakhapatnam.'],
      facts: [],
      sources: [['Commissioning ceremony', 'Press Information Bureau', link('pib/aridhaman'), 'TIER_1']],
      exams: [['ssc', 'MEDIUM']],
    },
    {
      n: 4, headline: 'ISRO tests semi-cryogenic engine for LVM3 upgrade', category: 'SCIENCE_TECH', tier: 'MEDIUM', date: '2026-12-29', created: at(0, 25), machine: true, feed: 'Science feed',
      summary: 'A full-duration hot test was done at Mahendragiri. <img src=x onerror=alert(1)> <b>Bold text from the feed</b> stays plain text.',
      points: ['Full-duration hot test at Mahendragiri.', '<script>alert(1)</script> is shown as text.'],
      facts: [],
      sources: [['Engine test', 'Science news site', link('science/semicryo'), 'TIER_3']],
      exams: [],
    },
    {
      n: 5, headline: 'Coaching portal lists new judges appointed to High Courts', category: 'NATIONAL', tier: 'LOW', date: '2026-12-28', created: at(0, 5), machine: true, feed: 'Daily digest',
      summary: 'A coaching portal listed the new judges appointed to several High Courts this week. No official notice is linked.',
      points: ['New judges listed for several High Courts.'],
      facts: [],
      sources: [['Judges list', 'Coaching blog', link('blog/judges'), 'TIER_4']],
      exams: [],
    },
    {
      n: 6, headline: 'PM-SETU scheme extended to 2030 for 1,000 ITIs', category: 'GOVT_SCHEMES', tier: 'MEDIUM', date: '2026-12-28', created: at(0, 2), machine: true, feed: 'Daily digest',
      summary: 'The PM-SETU scheme was extended to 2030. It covers 1,000 Industrial Training Institutes in a hub-and-spoke model.',
      points: ['Extended to 2030.', 'Covers 1,000 ITIs, hub-and-spoke model.'],
      facts: ['Scheme: PM-SETU'],
      sources: [['Cabinet decision', 'Press Information Bureau', link('pib/pm-setu'), 'TIER_1']],
      exams: [['ssc', 'MEDIUM']],
      feedback: 'Add the cabinet date and the outlay.',
    },
    {
      n: 7, headline: 'RBI keeps repo rate at 5.25%, cuts inflation forecast', category: 'ECONOMY', tier: 'HIGH', date: '2026-12-29', created: at(1, 0), machine: false, status: 'IN_REVIEW',
      summary: 'A staff explainer on the December policy: the repo rate stays at 5.25% and the inflation forecast falls to 3.1%.',
      points: ['Repo rate unchanged at 5.25%.', 'Inflation forecast 3.1%.'],
      facts: [],
      sources: [['Monetary policy statement', 'Reserve Bank of India', link('rbi/policy-statement-2'), 'TIER_1']],
      exams: [['bank', 'HIGH']],
    },
  ];
  // a published story of the same days (context for the similar-story read; never in the queue)
  const published = { n: 8, headline: 'Monsoon session of Parliament ends with seven bills passed', category: 'NATIONAL', tier: 'MEDIUM', date: '2026-12-27', created: at(-48), machine: false, status: 'PUBLISHED', summary: 'x'.repeat(60), points: ['Seven bills passed.'], facts: [], sources: [['Bulletin', 'Lok Sabha Secretariat', link('ls/bulletin'), 'TIER_1']], exams: [] };

  const versions = [];
  const sources = [];
  const taxonomy = [];
  const examMaps = [];
  const articles = [...stories, published].map((s) => {
    const art = id(800 + s.n);
    const ver = id(850 + s.n);
    const status = s.status || 'DRAFT';
    const verStatus = status === 'PUBLISHED' ? 'PUBLISHED' : status;
    const by = s.machine ? null : base.user.id;
    const src = s.sources.map(([title, publisher, url, tier], k) => ({ id: id(700 + s.n * 10 + k), version_id: ver, title, publisher, url, tier, citation_context: s.machine ? `Feed: ${s.feed}` : null, retrieved_at: s.created }));
    sources.push(...src);
    const version = {
      id: ver, article_id: art, version_number: 1, status: verStatus, headline: s.headline, summary_md: s.summary, key_takeaways: s.points, important_facts: s.facts,
      exam_relevance_notes: {}, provenance_sources: [], validation_flags: s.feedback ? { change_summary: s.feedback } : { gate1Passed: true, gate2Passed: true, gate3Passed: true, gate4Passed: true, gate5Passed: true },
      checksum_sha256: `fixture-${s.n}`, compiled_ast_json: null, created_by: by, reviewed_by: null, published_at: null, created_at: s.created, updated_at: s.created,
      // the queue read embeds the sources (pre-joined: the fake answers row fields as stored)
      current_affairs_sources: src.map((x) => ({ tier: x.tier, citation_context: x.citation_context })),
    };
    versions.push(version);
    taxonomy.push({ article_id: art, taxonomy_node_id: TAX, is_primary: true, relevance_score: 1, canonical_taxonomy_nodes: { name: 'Current affairs', slug: 'current-affairs' } });
    for (const [k, w] of s.exams) examMaps.push({ article_id: art, exam_id: EXAMS[k].id, relevance_weight: w, is_high_yield: w === 'CRITICAL', exams: { title: EXAMS[k].title, slug: EXAMS[k].slug } });
    return {
      id: art, slug: `fixture-ca-review-${s.n}`, news_date: s.date, category: s.category, importance_tier: s.tier, status, created_by: by, created_at: s.created, updated_at: s.created,
      published_version_id: status === 'PUBLISHED' ? ver : null, published_at: null,
      current_affairs_article_versions: [version],
    };
  });

  return {
    ...base,
    tables: {
      ...base.tables,
      current_affairs_articles: articles,
      current_affairs_article_versions: versions,
      current_affairs_sources: sources,
      current_affairs_taxonomy_mappings: taxonomy,
      current_affairs_exam_mappings: examMaps,
      current_affairs_learning_mappings: [],
      current_affairs_question_mappings: [],
    },
  };
}
caReviewFixture.ids = { article: (n) => id(800 + n), version: (n) => id(850 + n) };
module.exports = caReviewFixture;
