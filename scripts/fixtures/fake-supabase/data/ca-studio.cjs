/**
 * Fixture data for the fake Supabase — the OWNER on Current Affairs › Studio with the CA-7.5a "Automatic sync" card.
 * Made-up rows only (gate FAKE-SUPABASE-FENCE F-5). The owner, the access answer and the audit rows come from
 * owner-team.cjs; this adds two machine-imported DRAFT articles (no author) and one staff DRAFT (with an author, so it is
 * NOT counted by the card). The card's two reads (a HEAD count and the newest created_at) go to the REAL
 * /api/admin/current-affairs/sync-status route, which reads this fake through the real service.
 *
 * failDraftReads(true) makes every read of current_affairs_articles answer a PostgREST 08006 error (the "database not
 * reachable" state): targets-ca.cjs flips it in a target's setup, so one run shows both states. Writes are ignored.
 */
'use strict';
const ownerTeam = require('./owner-team.cjs');

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let failReads = false;

function caStudioFixture() {
  const base = ownerTeam();
  const article = (n, headline, createdBy, createdAt) => ({
    id: id(900 + n),
    slug: `fixture-ca-${n}`,
    headline,
    status: 'DRAFT',
    category: 'NATIONAL',
    importance_tier: 'MEDIUM',
    news_date: '2026-12-20',
    created_by: createdBy,
    created_at: createdAt,
    updated_at: createdAt,
    published_version_id: null,
    published_at: null,
    // the list's embedded select (the fake answers row fields as stored)
    current_affairs_article_versions: [{ id: id(950 + n), version_number: 1, status: 'DRAFT', headline, summary_md: '- Fixture point one.\n- Fixture point two.', validation_flags: {}, updated_at: createdAt }],
    current_affairs_sources: [{ count: 1 }],
    current_affairs_exam_mappings: [],
  });
  const current_affairs_articles = [
    article(1, 'Fixture: ministry reviews a national scheme', null, '2026-12-20T05:30:00.000Z'),
    article(2, 'Fixture: state finance commission report tabled', null, '2026-12-20T08:15:00.000Z'),
    article(3, 'Fixture: staff-written explainer on monsoon data', base.user.id, '2026-12-20T09:00:00.000Z'),
  ];
  return {
    ...base,
    tables: { ...base.tables, current_affairs_articles },
    errors: {
      current_affairs_articles: () => (failReads ? { code: '08006', message: 'fixture: connection failure' } : null),
    },
  };
}
caStudioFixture.failDraftReads = (on) => {
  failReads = Boolean(on);
};
module.exports = caStudioFixture;
