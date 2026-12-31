/**
 * CA-8.2 fixture E2E — the REAL /admin/current-affairs/review page as the fake OWNER (fake Supabase, data/ca-review.cjs,
 * 127.0.0.1 only, invented stories). The page's queue read and the drawer's detail GET go to the REAL services and route
 * through the fake. The decision calls (save, submit, approve, archive) are answered IN THE BROWSER by a stand-in that
 * records them (the fake never keeps a write): each target's steps ASSERT what the screen shows and which calls it sent —
 * a throw fails the run.
 * Sizes (owner): 1920 × 1080, 1366 × 768 and a phone (390 × 844).
 * Run (HEAVY, alone, under HEAVY-LOCK): node scripts/fixtures/screenshots/run-screens.cjs --label after --build --data ca-review --targets targets-careview.cjs --out <dir outside the repo>
 */
'use strict';

const PATH = '/admin/current-affairs/review';
const seenErrors = [];
const sent = [];
function watch(ctx) {
  seenErrors.length = 0;
  ctx.on('page', (p) => {
    p.on('pageerror', (e) => seenErrors.push(`pageerror: ${String(e.message).slice(0, 300)}`));
    p.on('console', (m) => m.type() === 'error' && seenErrors.push(`console: ${m.text().slice(0, 300)}`));
  });
}
/** the stand-in for the decision routes (browser side only): records the call, answers success */
async function decisions(ctx) {
  sent.length = 0;
  await ctx.route(/\/api\/admin\/current-affairs\/articles\/[^/]+(\/(submit|approve|archive|publish|compile|request-changes))?$/, (r) => {
    const req = r.request();
    if (req.method() === 'GET') return r.continue();
    const u = new URL(req.url());
    const step = u.pathname.split('/').pop();
    let body = {};
    try {
      body = JSON.parse(req.postData() || '{}');
    } catch {
      body = {};
    }
    sent.push({ method: req.method(), step: /^[0-9a-f-]{36}$/.test(step) ? 'save' : step, body });
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { success: true } }) });
  });
}
function expect(cond, msg) {
  if (!cond) throw new Error(`CA review: ${msg}\n  ${seenErrors.slice(0, 10).join('\n  ')}`);
}
async function rows(page) {
  await page.waitForSelector('[data-ca-review-row]', { timeout: 30000 });
  return page.locator('[data-ca-review-row]');
}
async function open(page, headline) {
  await rows(page);
  await page.locator('[data-ca-review-row] button', { hasText: headline }).first().click();
  await page.waitForSelector('[data-ca-review-panel]', { timeout: 30000 });
  await page.waitForTimeout(300);
}
const approveState = (page) => page.getAttribute('[data-ca-review-approve]', 'data-approve-state');
const approveDisabled = (page) => page.locator('[data-ca-review-approve]').isDisabled();
async function tickAll(page) {
  for (const id of ['facts_match_official', 'date_category_right', 'own_words']) await page.check(`[data-ca-check="${id}"]`);
}

const setup = async (ctx) => {
  watch(ctx);
  await decisions(ctx);
};

const queue = {
  name: 'ca-review-queue',
  path: PATH,
  signedIn: true,
  setup,
  steps: async (page) => {
    const r = await rows(page);
    expect((await r.count()) === 7, `7 waiting stories expected, saw ${await r.count()}`);
    const first = await r.first().innerText();
    expect(/RBI keeps repo rate at 5\.25% in December policy/.test(first), `newest first: ${first.slice(0, 120)}`);
    const all = await page.locator('[data-ca-review-table]').innerText();
    expect(/Similar story 29 Dec/.test(all) && /Tier 4 only/.test(all) && /Changes requested/.test(all) && /Staff draft/.test(all), 'flags missing in the list');
    expect(/7 waiting/.test(await page.locator('[data-ca-review-bar]').innerText()), 'toolbar count');
    // filters: the Tier 4 only filter leaves the one blocked story
    await page.selectOption('[data-ca-filter-tier]', 'T4ONLY');
    expect((await page.locator('[data-ca-review-row]').count()) === 1, 'tier filter');
    await page.selectOption('[data-ca-filter-tier]', 'ANY');
    await page.selectOption('[data-ca-filter-category]', 'ECONOMY');
    expect((await page.locator('[data-ca-review-row]').count()) === 2, 'category filter');
    await page.selectOption('[data-ca-filter-category]', 'ALL');
    expect(sent.length === 0, `the list sent ${sent.length} decision call(s)`);
  },
};

const drawer = {
  viewportOnly: true,
  name: 'ca-review-drawer',
  path: PATH,
  signedIn: true,
  setup,
  steps: async (page) => {
    await open(page, 'RBI keeps repo rate at 5.25% in December policy');
    expect((await page.inputValue('[data-ca-event-date]')) === '', 'a machine draft must start with NO event date (never the feed date)');
    expect(await approveDisabled(page), 'Approve enabled before the checks and the date');
    const chips = await page.locator('[data-ca-review-checks]').innerText();
    expect(/Schema/.test(chips) && /Links safe/.test(chips) && /Source Tier 1/.test(chips) && /Category mapped/.test(chips) && /Similar story/.test(chips), `chips: ${chips}`);
    expect(/Feed item \(untrusted, plain text\)/.test(await page.locator('[data-ca-feed-item]').innerText()), 'feed item label');
    expect(/1 of 7 waiting/.test(await page.locator('[data-ca-review-position]').innerText()), 'position');
    await tickAll(page);
    expect(await approveDisabled(page), 'Approve enabled with no event date');
    await page.fill('[data-ca-event-date]', '');
  },
};

const ready = {
  viewportOnly: true,
  name: 'ca-review-ready',
  path: PATH,
  signedIn: true,
  setup,
  steps: async (page, vp) => {
    await open(page, 'RBI keeps repo rate at 5.25% in December policy');
    await page.fill('[data-ca-event-date]', '2026-12-30');
    await page.check('[data-ca-check="facts_match_official"]');
    await page.check('[data-ca-check="date_category_right"]');
    expect(await approveDisabled(page), 'Approve enabled with 2 of 3 checks');
    await page.check('[data-ca-check="own_words"]');
    expect(!(await approveDisabled(page)), 'Approve still disabled with the date and 3 checks');
    expect(sent.length === 0, 'a call was sent before Approve');
    await layout(page, vp);
  },
};

/** owner 31 Dec: "Your checks" label on top with the 3 checks left-aligned under it; on a phone (480 px or narrower)
 *  Approve & next is full width on its own bottom row, previous / next / Edit / Reject on the row above */
async function layout(page, vp) {
  const box = async (sel) => {
    const b = await page.locator(sel).first().boundingBox();
    expect(b, `no box for ${sel}`);
    return b;
  };
  const set = await box('[data-ca-review-checklist]');
  const title = await box('[data-ca-review-checklist] .cl-rq-checks-title');
  for (const id of ['facts_match_official', 'date_category_right', 'own_words']) {
    const c = await box(`[data-ca-check="${id}"]`);
    expect(c.y >= title.y + title.height - 1, `check ${id} is not under the "Your checks" label`);
    expect(c.x - set.x <= 32, `check ${id} is not left-aligned (${Math.round(c.x - set.x)} px from the box edge)`);
  }
  const ap = await box('[data-ca-review-approve]');
  const rj = await box('[data-ca-review-reject]');
  const prev = await box('[data-ca-review-prev]');
  const edit = await box('[data-ca-review-edit]');
  const row = await box('[data-ca-review-footer]');
  const mid = (b) => b.y + b.height / 2;
  for (const [n, b] of [['next', await box('[data-ca-review-next]')], ['Edit', edit], ['Reject', rj]]) expect(Math.abs(mid(b) - mid(prev)) < 6, `${n} is not on the row of ‹ (${vp})`);
  const width = (page.viewportSize() || {}).width || 0;
  if (width <= 480) {
    expect(ap.y >= rj.y + rj.height - 1, `phone: Approve is not on its own row below Reject (${vp})`);
    expect(ap.width >= row.width - 2, `phone: Approve is ${Math.round(ap.width)} px of the ${Math.round(row.width)} px row, not full width`);
  } else {
    expect(Math.abs(mid(ap) - mid(rj)) < 6, `${vp}: Approve left the one-row footer`);
  }
}

const approved = {
  viewportOnly: true,
  name: 'ca-review-approved',
  path: PATH,
  signedIn: true,
  setup,
  steps: async (page, vp, out) => {
    await open(page, 'RBI keeps repo rate at 5.25% in December policy');
    await page.fill('[data-ca-event-date]', '2026-12-30');
    await tickAll(page);
    await page.click('[data-ca-review-approve]');
    await page.waitForSelector('[data-ca-review-approve][data-approve-state="done"]', { timeout: 15000 });
    await page.screenshot({ path: require('path').join(out.dir, `${out.name}-${vp}-done.png`) }); // the approve moment (toast + tick)
    const steps = sent.map((s) => `${s.method} ${s.step}`).join(', ');
    expect(steps === 'PUT save, POST submit, POST approve', `calls: ${steps}`);
    const save = sent[0].body;
    expect(save.newsDate === '2026-12-30' && Array.isArray(save.taxonomyMappings) && save.taxonomyMappings.length === 1 && save.examMappings.length === 3, `save payload: ${JSON.stringify(save).slice(0, 300)}`);
    const rev = sent[2].body.review;
    expect(rev && rev.eventDateConfirmed === true && rev.checks.own_words === true && rev.via === 'button', `review record: ${JSON.stringify(rev)}`);
    expect(!sent.some((s) => /publish|compile/.test(s.step)), 'a publish / compile call');
    // then the next story opens and the toolbar counts the approval
    await page.waitForFunction(() => /1 of 6 waiting/.test(document.querySelector('[data-ca-review-position]')?.textContent || ''), null, { timeout: 15000 });
    await page.waitForSelector('[data-ca-review-panel]', { timeout: 15000 });
    expect(/1\s*approved this visit/.test(await page.locator('[data-ca-review-bar]').innerText()), 'approved count');
  },
};

const tier4 = {
  viewportOnly: true,
  name: 'ca-review-tier4',
  path: PATH,
  signedIn: true,
  setup,
  steps: async (page) => {
    await open(page, 'Coaching portal lists new judges');
    await page.fill('[data-ca-event-date]', '2026-12-28');
    await page.locator('[data-ca-review-panel] h3').first().focus();
    await page.keyboard.press('a'); // key A ticks the 3 checks — and is still blocked
    await page.waitForTimeout(300);
    expect(await page.isChecked('[data-ca-check="own_words"]'), 'key A did not tick');
    expect(await approveDisabled(page), 'Approve enabled for a Tier-4-only story');
    expect(/Tier 4 sources can never be the only source/.test(await page.locator('[data-ca-review-blockers]').innerText()), 'blocker text');
    expect(sent.length === 0, `sent ${sent.length} call(s) for a Tier-4-only story`);
  },
};

const plainText = {
  viewportOnly: true,
  name: 'ca-review-plain-text',
  path: PATH,
  signedIn: true,
  setup,
  steps: async (page) => {
    await open(page, 'ISRO tests semi-cryogenic engine');
    const feed = page.locator('[data-ca-feed-item]');
    const text = await feed.innerText();
    expect(/<img src=x onerror=alert\(1\)>/.test(text) && /<b>Bold text from the feed<\/b>/.test(text) && /<script>alert\(1\)<\/script>/.test(text), `feed HTML not shown as text: ${text.slice(0, 300)}`);
    expect((await feed.locator('img, script, b').count()) === 0, 'feed HTML was rendered as elements');
    expect((await page.locator('[data-ca-draft] img, [data-ca-draft] script').count()) === 0, 'draft HTML rendered');
  },
};

const edit = {
  viewportOnly: true,
  name: 'ca-review-edit',
  path: PATH,
  signedIn: true,
  setup,
  steps: async (page) => {
    await open(page, 'India and Oman sign');
    await page.click('[data-ca-review-edit]');
    await page.waitForSelector('[data-ca-draft-editor]', { timeout: 10000 });
    expect((await page.locator('[data-ca-sources-editor] select').count()) === 2, 'two sources editable');
  },
};

const reject = {
  viewportOnly: true,
  name: 'ca-review-reject',
  path: PATH,
  signedIn: true,
  setup,
  steps: async (page, vp) => {
    await open(page, 'India and Oman sign');
    await page.locator('[data-ca-review-panel] h3').first().focus();
    await page.keyboard.press('r');
    await page.waitForSelector('[data-ca-reject-dialog]', { timeout: 10000 });
    const submit = page.locator('[data-ca-reject-dialog] button[type="submit"]');
    expect(await submit.isDisabled(), 'Reject enabled without a reason');
    await page.fill('#ca-rv-reject-reason', 'Same event as the 29 Dec story.');
    if (vp === 'phone') return; // the phone shot keeps the filled dialog open
    await submit.click();
    await page.waitForFunction(() => !document.querySelector('[data-ca-reject-dialog]'), null, { timeout: 10000 });
    const s = sent.map((x) => `${x.method} ${x.step}`).join(', ');
    expect(s === 'POST archive' && sent[0].body.reject === true && /29 Dec/.test(sent[0].body.reason), `reject calls: ${s} ${JSON.stringify(sent[0] && sent[0].body)}`);
  },
};

module.exports = {
  viewports: { desktop: { width: 1920, height: 1080 }, laptop: { width: 1366, height: 768 }, phone: { width: 390, height: 844 } },
  pages: [queue, drawer, ready, approved, tier4, plainText, edit, reject],
};
