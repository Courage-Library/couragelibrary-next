/**
 * CA-7.5a fixture E2E — the "Automatic sync" card on the REAL /admin/current-affairs page, as the fake OWNER (fake
 * Supabase, data/ca-studio.cjs, 127.0.0.1 only). The card calls the REAL /api/admin/current-affairs/sync-status route,
 * which reads the fake through the real health reader. Each target's steps ASSERT what the card shows (a throw fails the
 * run); nothing is pressed and nothing is written.
 *   default set: healthy (2 machine drafts, switch Off, no warning) · database not reachable (reads fail → "—", never 0)
 *   --set switch-on: CA_SYNC_ENABLED=true on the server before the 7.5b route exists → "Needs a look" + the warning
 * Run (HEAVY, alone): node scripts/fixtures/screenshots/run-screens.cjs --label after --build --data ca-studio --targets targets-ca.cjs --out <dir outside the repo>
 *              then:  node scripts/fixtures/screenshots/run-screens.cjs --label after --data ca-studio --targets targets-ca.cjs --set switch-on --out <same dir>
 */
'use strict';
const caStudio = require('../fake-supabase/data/ca-studio.cjs');

const card = '[data-ca-sync-card]';
// browser-side errors of the current target, printed when a check fails (a failing page names its cause)
const seenErrors = [];
function watch(ctx) {
  seenErrors.length = 0;
  ctx.on('page', (p) => {
    p.on('pageerror', (e) => seenErrors.push(`pageerror: ${String(e.message).slice(0, 300)}`));
    p.on('console', (m) => m.type() === 'error' && seenErrors.push(`console: ${m.text().slice(0, 300)}`));
    p.on('response', (r) => r.status() >= 400 && seenErrors.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`));
  });
}
async function cardText(page, state) {
  try {
    await page.waitForSelector(`${card}[data-ca-sync-card="${state}"]`, { timeout: 30000 });
  } catch {
    const seen = await page.locator(card).first().getAttribute('data-ca-sync-card').catch(() => null);
    const text = await page.locator(seen === null ? 'main, body' : card).first().innerText().catch(() => '');
    throw new Error(`CA sync card: want ${state}, saw ${seen === null ? 'no card' : seen} on ${new URL(page.url()).pathname} — ${text.replace(/\s+/g, ' ').slice(0, 300)}\n  ${seenErrors.slice(0, 12).join('\n  ')}`);
  }
  await page.locator(card).scrollIntoViewIfNeeded();
  return page.locator(card).innerText();
}
function expect(cond, msg) {
  if (!cond) throw new Error(`CA sync card: ${msg}`);
}
async function noButtonsInCard(page) {
  const n = await page.locator(`${card} button, ${card} a[href], ${card} form`).count();
  expect(n === 0, `${n} button / link / form inside the read-only card`);
}

const healthy = {
  name: 'ca-sync-healthy',
  path: '/admin/current-affairs',
  signedIn: true,
  setup: async (ctx) => { watch(ctx); caStudio.failDraftReads(false); },
  steps: async (page) => {
    const text = await cardText(page, 'HEALTHY');
    expect(/Automatic sync/.test(text) && /Healthy/.test(text), `healthy chip missing: ${text}`);
    expect((await page.getAttribute('[data-ca-sync-drafts]', 'data-ca-sync-drafts')) === '2', 'machine drafts must be 2 (the staff draft is not counted)');
    expect((await page.getAttribute('[data-ca-sync-switch]', 'data-ca-sync-switch')) === 'false' && /Off \(owner switch\)/.test(text), 'switch must read Off');
    expect(/20 Dec 2026/.test(text) && /1:45/.test(text), `newest draft time (IST) missing: ${text}`);
    expect((await page.locator('[data-ca-sync-warning]').count()) === 0, 'no warning expected');
    await noButtonsInCard(page);
  },
};
const unreachable = {
  name: 'ca-sync-unreachable',
  path: '/admin/current-affairs',
  signedIn: true,
  setup: async (ctx) => { watch(ctx); caStudio.failDraftReads(true); },
  steps: async (page) => {
    const text = await cardText(page, 'UNHEALTHY');
    expect(/Database not reachable/.test(text), `unreachable chip missing: ${text}`);
    expect((await page.getAttribute('[data-ca-sync-drafts]', 'data-ca-sync-drafts')) === '', 'drafts must be unknown, never 0');
    expect(!/(^|\s)0(\s|$)/.test(text.replace(/\d{1,2}:\d{2}/g, '')), `a 0 is shown while the database is unreachable: ${text}`);
    expect((await page.locator('[data-ca-sync-warning="DRAFT_READ_FAILED"]').count()) === 1, 'DRAFT_READ_FAILED warning missing');
    await noButtonsInCard(page);
    caStudio.failDraftReads(false);
  },
};
const switchOn = {
  name: 'ca-sync-switch-on',
  path: '/admin/current-affairs',
  signedIn: true,
  setup: async (ctx) => { watch(ctx); caStudio.failDraftReads(false); },
  steps: async (page) => {
    const text = await cardText(page, 'DEGRADED');
    expect(/Needs a look/.test(text) && /On \(owner switch\)/.test(text), `switch-on state missing: ${text}`);
    expect((await page.locator('[data-ca-sync-warning="SWITCH_ON_BEFORE_ROUTE"]').count()) === 1, 'SWITCH_ON_BEFORE_ROUTE warning missing');
    expect((await page.getAttribute('[data-ca-sync-drafts]', 'data-ca-sync-drafts')) === '2', 'drafts must still read 2');
    await noButtonsInCard(page);
  },
};

module.exports = {
  env: {},
  pages: [healthy, unreachable],
  sets: { 'switch-on': { env: { CA_SYNC_ENABLED: 'true' }, pages: [switchOn] } },
};
