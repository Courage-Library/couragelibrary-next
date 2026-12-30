/**
 * CA-8.3 fixture E2E + owner screenshots (phone 390 + desktop 1440): the student Current Affairs pages on the REAL build
 * over the fake Supabase (data/ca-student.cjs, 127.0.0.1 only, made-up stories). Each target's steps ASSERT what the page
 * shows (a throw fails the run) — including that no hidden story (draft, archived, pointer to a draft version) appears
 * anywhere, and that "nothing published" and "couldn't load" are different states. Nothing is pressed except the date
 * pill (opens the calendar); nothing is written.
 * The CA pages are ISR (60 s): every state is shot on a path not opened before in that state (the dashboard is dynamic).
 * Run (HEAVY, alone, under HEAVY-LOCK):
 *   node scripts/fixtures/screenshots/run-screens.cjs --label after --build --data ca-student --targets targets-castudent.cjs --out <dir outside the repo>
 */
'use strict';
const fixture = require('../fake-supabase/data/ca-student.cjs');

const PROD_ENV = { AGE_GATE_ENABLED: 'true', ONBOARDING_ENABLED: 'true', PRACTICE_ENABLED: 'true', PROFILES_ENABLED: 'true', MEMORY_LOCK_ENABLED: 'true', PAYMENTS_ENABLED: 'false', PRO_ENABLED: 'false' };
const today = fixture.istToday();
const EMPTY_DAY = fixture.addDays(today, -2);
const ERROR_DAY = fixture.addDays(today, -3);

function expect(cond, msg) {
  if (!cond) throw new Error(`CA-8.3 E2E: ${msg}`);
}
async function noHidden(page) {
  const html = await page.content();
  expect(!/HIDDEN (DRAFT|ARCHIVED|POINTER)|fixture-hidden-/.test(html), `a hidden story is on ${new URL(page.url()).pathname}`);
}
async function body(page) {
  return (await page.locator('main, body').first().innerText()).replace(/\s+/g, ' ');
}
const state = (s) => async () => fixture.setCaState(s);

const pages = [
  {
    name: 'ca-dashboard-card',
    path: '/dashboard',
    signedIn: true,
    setup: state('normal'),
    el: '[data-ca-card]',
    steps: async (page) => {
      await page.waitForSelector('[data-ca-card="ok"]', { timeout: 30000 });
      expect((await page.locator('[data-ca-card] [data-ca-story]').count()) === 4, 'the card shows the top 4');
      const t = await page.locator('[data-ca-card]').innerText();
      expect(/Today's Current Affairs/.test(t) && /6 stories · Daily quiz ready/.test(t) && /All stories/.test(t), `card text: ${t}`);
      await noHidden(page);
    },
  },
  {
    name: 'ca-dashboard-calendar',
    path: '/dashboard',
    signedIn: true,
    setup: state('normal'),
    el: '[data-ca-card]',
    steps: async (page) => {
      await page.waitForSelector('[data-ca-card="ok"]', { timeout: 30000 });
      await page.locator('[data-ca-card] [data-ca-calendar] > summary').click();
      const fut = fixture.addDays(today, 1);
      if (fut.slice(0, 7) === today.slice(0, 7)) expect((await page.locator(`[data-ca-day="${fut}"]`).evaluate((n) => n.tagName)) === 'SPAN', 'a future day is not a link');
      expect((await page.locator(`[data-ca-day="${today}"][data-ca-day-state="has"]`).count()) === 1, 'today has a dot');
    },
  },
  {
    name: 'ca-day',
    path: `/current-affairs/date/${today}`,
    setup: state('normal'),
    steps: async (page) => {
      await page.waitForSelector('[data-ca-page="day"][data-ca-state="ok"]', { timeout: 30000 });
      expect((await page.locator('[data-ca-story]').count()) === 6, 'six published stories');
      expect((await page.locator('[data-ca-quiz]').count()) === 1, 'quiz banner');
      const t = await body(page);
      expect(/Daily 10-question quiz/.test(t) && /6 verified stories/.test(t), `day text: ${t.slice(0, 300)}`);
      const robots = await page.locator('meta[name="robots"]').getAttribute('content');
      expect(/^index/.test(robots || ''), `a day with stories is indexed (robots ${robots})`);
      expect((await page.locator('link[rel="canonical"]').getAttribute('href')).endsWith(`/current-affairs/date/${today}`), 'canonical');
      const lds = await page.$$eval('script[type="application/ld+json"]', (s) => s.map((x) => JSON.parse(x.textContent)));
      expect(lds.some((j) => j['@type'] === 'ItemList' && j.numberOfItems === 6), 'ItemList of 6');
      await noHidden(page);
    },
  },
  {
    name: 'ca-story',
    path: '/current-affairs/sample-central-bank-keeps-policy-rate',
    setup: state('normal'),
    steps: async (page) => {
      await page.waitForSelector('[data-ca-page="story"][data-ca-state="ok"]', { timeout: 30000 });
      const t = await body(page);
      for (const s of ['✓ Verified', 'Key points', 'Key facts for revision', 'Tier 1, official', 'Learn & practice', 'Report an error', 'Updated']) expect(t.includes(s), `story page lacks "${s}"`);
      for (const s of ['Save to revise', 'Coming soon']) expect(!t.includes(s), `story page shows "${s}" (CA-8.4 wires it)`);
      expect((await page.locator('[data-ca-save]').count()) === 0, 'no Save to revise control');
      const lds = await page.$$eval('script[type="application/ld+json"]', (s) => s.map((x) => JSON.parse(x.textContent)));
      const news = lds.find((j) => j['@type'] === 'NewsArticle');
      expect(news && news.dateModified > news.datePublished, 'a corrected story: dateModified after datePublished');
      expect((await page.locator('meta[property="og:image"]').first().getAttribute('content')).includes('/current-affairs/sample-central-bank-keeps-policy-rate/opengraph-image'), 'own share image');
      await noHidden(page);
    },
  },
  {
    name: 'ca-hub',
    path: '/current-affairs',
    setup: state('normal'),
    steps: async (page) => {
      await page.waitForSelector('[data-ca-calendar]', { timeout: 30000 });
      await noHidden(page);
      // category counts follow the story rule: the pointer-to-draft National row is not counted (1, not 2)
      const chips = (await page.locator('button').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim());
      const national = chips.find((s) => /^National\b/.test(s));
      expect(national && /^National ?1$/.test(national), `hub National chip counts only published versions (${national})`);
    },
  },
  {
    name: 'ca-empty-dashboard',
    path: `/dashboard?ca=${EMPTY_DAY}`,
    signedIn: true,
    setup: state('normal'),
    el: '[data-ca-card]',
    steps: async (page) => {
      await page.waitForSelector('[data-ca-card="empty"]', { timeout: 30000 });
      const t = await page.locator('[data-ca-card]').innerText();
      expect(/Nothing published for/.test(t) && !/Couldn't load/.test(t), `empty card: ${t}`);
    },
  },
  {
    name: 'ca-empty-day',
    path: `/current-affairs/date/${EMPTY_DAY}`,
    setup: state('normal'),
    steps: async (page) => {
      await page.waitForSelector('[data-ca-page="day"][data-ca-state="empty"]', { timeout: 30000 });
      const robots = await page.locator('meta[name="robots"]').getAttribute('content');
      expect(/noindex/.test(robots || ''), `an empty day is noindex (robots ${robots})`);
    },
  },
  {
    name: 'ca-none-dashboard',
    path: '/dashboard',
    signedIn: true,
    setup: state('none'),
    steps: async (page) => {
      await page.waitForSelector('main', { timeout: 30000 });
      await page.waitForLoadState('networkidle').catch(() => {});
      expect((await page.locator('[data-ca-card]').count()) === 0, 'no story published at all: the dashboard card is hidden');
      const t = await body(page);
      expect(!/Today's Current Affairs|Nothing published/.test(t), 'no CA card text on the dashboard while nothing is published');
      await noHidden(page);
    },
  },
  {
    name: 'ca-error-all-dashboard',
    path: '/dashboard',
    signedIn: true,
    setup: state('error'),
    steps: async (page) => {
      await page.waitForSelector('main', { timeout: 30000 });
      await page.waitForLoadState('networkidle').catch(() => {});
      expect((await page.locator('[data-ca-card]').count()) === 0, 'every CA read fails: the card is hidden (it never guesses)');
    },
  },
  {
    name: 'ca-error-dashboard',
    path: '/dashboard',
    signedIn: true,
    setup: state('day-error'),
    el: '[data-ca-card]',
    steps: async (page) => {
      await page.waitForSelector('[data-ca-card="error"]', { timeout: 30000 });
      const t = await page.locator('[data-ca-card]').innerText();
      expect(/Couldn't load stories/.test(t) && /Retry/.test(t) && !/Nothing published/.test(t), `error card: ${t}`);
    },
  },
  {
    name: 'ca-error-day',
    path: `/current-affairs/date/${ERROR_DAY}`,
    setup: state('error'),
    steps: async (page) => {
      await page.waitForSelector('[data-ca-page="day"][data-ca-state="error"]', { timeout: 30000 });
      const robots = await page.locator('meta[name="robots"]').getAttribute('content');
      expect(/noindex/.test(robots || ''), `a failed read is noindex (robots ${robots})`);
      fixture.setCaState('normal');
    },
  },
];

module.exports = { env: PROD_ENV, pages };
