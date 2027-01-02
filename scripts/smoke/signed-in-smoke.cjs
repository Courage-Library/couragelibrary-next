/**
 * Signed-in smoke for the permanent QA identities (TYPES-1 batch smokes). Read-only browsing: signs in through
 * /auth/login, opens pages, asserts content. Never prints passwords, cookies or ids.
 *
 * Usage: node scripts/smoke/signed-in-smoke.cjs <check> [baseUrl]
 *   check = student-mistake   qa-student: /mistakes lists ≥1 mistake; its detail shows the question text,
 *                             the options A–D and a marked correct answer; latest mock result renders a score
 *           student-pages     qa-student: community, descriptive, flashcards, institutes, premium, store, wallet,
 *                             dashboard render (200, no not-found, no error boundary); first thread / deck detail too;
 *                             /exams/ssc-cgl renders its syllabus section as the read model says: AVAILABLE → the
 *                             paper / section titles, no "coming soon"; NO_SYLLABUS → "Syllabus coming soon"
 *           admin-home        qa-admin:  /admin renders (200, no not-found)
 *           admin-pages       qa-admin:  B6 admin pages render (questions, sections, payments, community flags,
 *                             institutes, mock tests, import, master tree, exams, …) — no error boundary
 *           staff-content     qa-staff:  /admin/questions and /admin/syllabus render (200, no not-found)
 *   baseUrl defaults to http://localhost:3100. Passwords come from .env.local (QA_*_PASSWORD).
 * CI-SPEED-1 fail-fast (architect 2026-10-29): every page has ONE 30 s budget (load + required element); the suite stops
 * at the FIRST failing check (a broken expectation fails in seconds, not minutes). --all = keep going (local diagnosis
 * only; never in CI). SMOKE_NEGATIVE_CONTROL=1 = an impossible /admin/questions heading (the negative control proving
 * the suite fails fast; never set in CI — scripts/ci/test_ci_scripts.cjs C-19).
 * The student check needs data: run scripts/e2e/ensure-student-fixture.cjs first (SMOKE-FIXTURE-1; idempotent,
 * creates one completed mock attempt with wrong answers for qa-student only when missing).
 */
const { chromium } = require('playwright');
const { qaBrowserLogin } = require('../live/qa-session.cjs');
const { readEnv } = require('../db/_db-env.cjs');
const { readModelForSlug, checkSyllabusFresh } = require('./_syllabus-expect.cjs');

const ARGS = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const ALL = process.argv.includes('--all');
const [CHECK = 'student-mistake', BASE_ARG] = ARGS;
const PAGE_MS = 30000; // CI-SPEED-1: per-page budget (load + required element)
class FailFast extends Error {}
const BASE = (BASE_ARG || 'http://localhost:3100').replace(/\/$/, '');
const env = readEnv();
const IDS = {
  'student-mistake': ['qa-student@courage-library.test', 'QA_STUDENT_PASSWORD'],
  'student-pages': ['qa-student@courage-library.test', 'QA_STUDENT_PASSWORD'],
  'admin-home': ['qa-admin@courage-library.test', 'QA_ADMIN_PASSWORD'],
  'admin-pages': ['qa-admin@courage-library.test', 'QA_ADMIN_PASSWORD'],
  'staff-content': ['qa-staff@courage-library.test', 'QA_STAFF_PASSWORD'],
};
// app/error.tsx ("Something went wrong") or Next's error page ("Application error: a client-side / server-side
// exception has occurred"). Not a bare "Application error": published exam content can contain that phrase.
const ERROR_BOUNDARY = /Something went wrong|Application error: a (client|server)-side exception/i;
let fails = 0;
let vacuous = 0; // GATE-HYGIENE-1: a skipped check is reported as VACUOUS, never a silent pass
const check = (name, ok, info) => {
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? ' — ' + info : ''}`);
  if (!ok && !ALL) throw new FailFast(name); // CI-SPEED-1 fail-fast: stop at the first failing check
};
/**
 * ADMIN-SHELL-NESTED (owner, 2026-12-08): the admin workspace must never render inside the student shell. /admin shares
 * the app/(site) layout with the student pages and a shared layout is not re-rendered on client navigation, so "Admin
 * studio" in the student menu must be a FULL page load (lib/nav/student-nav.ts MenuLink.document). Counted in the page:
 * no [data-student-shell]; one admin shell; exactly one visible sidebar and one visible header outside #admin-content,
 * and they are the admin ones.
 */
function readShell() {
  const vis = (e) => {
    const r = e.getBoundingClientRect();
    const cs = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
  };
  const outside = (sel) => [...document.querySelectorAll(sel)].filter((e) => vis(e) && !e.closest('#admin-content'));
  return {
    student: document.querySelectorAll('[data-student-shell]').length,
    admin: document.querySelectorAll('[data-admin-shell]').length,
    sidebars: outside('aside').length,
    adminSidebar: outside('[data-admin-sidebar]').length,
    headers: outside('header').length,
    adminHeader: outside('[data-admin-header]').length,
  };
}
const adminAlone = (c) => c.student === 0 && c.admin === 1 && c.sidebars === 1 && c.adminSidebar === 1 && c.headers === 1 && c.adminHeader === 1;

async function adminShellChecks(page) {
  // 1) hard load of /admin (the page was just opened with page.goto)
  const hard = await page.evaluate(readShell);
  check('ADMIN-SHELL hard load /admin: the admin shell alone (no student shell; one sidebar, one header)', adminAlone(hard), JSON.stringify(hard));

  // 2) soft path: a student page, the avatar menu, "Admin studio" — must be a full page load into the admin shell alone
  await page.goto(BASE + '/dashboard', { waitUntil: 'load', timeout: PAGE_MS });
  await page.locator('[data-student-shell]').first().waitFor({ state: 'attached', timeout: PAGE_MS });
  await page.evaluate(() => { window.__clSameDocument = 1; }); // survives a client navigation, gone after a full load
  await page.locator('[data-account-toggle]').first().click();
  const item = page.locator('[data-account-item="admin"]').first();
  await item.waitFor({ state: 'visible', timeout: PAGE_MS });
  await item.click();
  await page.waitForURL((u) => new URL(u).pathname === '/admin', { timeout: PAGE_MS });
  await page.locator('[data-admin-shell]').first().waitFor({ state: 'attached', timeout: PAGE_MS });
  await page.waitForTimeout(500);
  const fullLoad = await page.evaluate(() => window.__clSameDocument === undefined);
  const soft = await page.evaluate(readShell);
  check('ADMIN-SHELL "Admin studio" from the student menu: a full page load; the admin shell alone (no student shell; one sidebar, one header)', fullLoad && adminAlone(soft), JSON.stringify({ fullLoad, ...soft }));

  // 3) negative control at runtime: a CLIENT navigation /dashboard → /admin (Next's router, when the page exposes it)
  //    must produce the nested shell and the detector above must see it — proves the check can fail
  await page.goto(BASE + '/dashboard', { waitUntil: 'load', timeout: PAGE_MS });
  await page.locator('[data-student-shell]').first().waitFor({ state: 'attached', timeout: PAGE_MS });
  const pushed = await page.evaluate(() => {
    const r = window.next && window.next.router;
    if (!r || typeof r.push !== 'function') return false;
    r.push('/admin');
    return true;
  });
  if (!pushed) {
    vacuous++;
    console.log('VACUOUS  ADMIN-SHELL negative control: the page exposes no client router (window.next.router) — the soft-navigation detector was not proven at runtime this run');
  } else {
    await page.waitForURL((u) => new URL(u).pathname === '/admin', { timeout: PAGE_MS });
    await page.locator('[data-admin-shell]').first().waitFor({ state: 'attached', timeout: PAGE_MS });
    await page.waitForTimeout(500);
    const nested = await page.evaluate(readShell);
    check('ADMIN-SHELL negative control: a client navigation into /admin IS detected as nested (the detector can fail)', !adminAlone(nested) && nested.student === 1, JSON.stringify(nested));
  }
}

const isNotFound = async (page) => /NEXT_HTTP_ERROR_FALLBACK;404|This page could not be found/.test(await page.content());

/** Runs in the page: reads the mistake detail without relying on ids or exact markup. */
function readMistakeDetail() {
  const lines = document.body.innerText.split(/\n/).map((l) => l.trim()).filter(Boolean);
  const i = lines.indexOf('QUESTION PROMPT');
  const prompt = i >= 0 ? lines[i + 1] || '' : '';
  const end = lines.findIndex((l, k) => k > i && /^(Explanation|My Revision Note)/.test(l));
  const block = i >= 0 ? lines.slice(i + 2, end > i ? end : i + 30) : [];
  const letters = new Set(block.filter((l) => /^[A-D]$/.test(l)));
  const rows = [...document.querySelectorAll('div, li, button, label')].filter((el) => /^[A-D]\s*\n/.test(el.innerText || '') && (el.innerText || '').length < 300);
  const marked = rows.some((el) => /emerald|green|success/.test(String(el.className || '')));
  return { promptLen: /^My Revision Note$/.test(prompt) ? 0 : prompt.length, optionLetters: letters.size, correctMarked: marked };
}

// PROD-TIMEOUT-1 (architect-approved): no 'networkidle'. Every navigation waits for 'load', then a page-specific required
// element, then observes a short window and FAILS if any path is requested > 3× or any request stays open > 30 s
// (counts recorded). networkidle measured "prefetching stopped", not "page ready", and timed out on prefetch bursts.
const OBSERVE_MS = 3000;
// loop-revealing requests (document, fetch / XHR / RSC, script, other) may repeat at most 3× per path; static resources
// (images, fonts, media, stylesheets, manifest) at most 10× — a page with several <img> of the same logo legitimately
// fetches it more than 3× (srcset variants), which is not a loop. Both maxima are recorded.
const STATIC_TYPES = new Set(['image', 'font', 'media', 'stylesheet', 'manifest']);
// Chromium reports some image fetches (e.g. the logo preloaded by next/image) as type "other": the path decides too
const STATIC_PATH = /^\/_next\/(image|static\/media)\b|\.(png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|otf|css)$/i;
const MAX_REPEAT = 3;
const MAX_STATIC_REPEAT = 10;
const H = (name) => (pg) => pg.getByRole('heading', { name }).first();
const REQUIRED = {
  '/auth/login': ['email field', (pg) => pg.locator('input[type="email"]').first()],
  '/mistakes': ['a mistake detail link', (pg) => pg.locator('a[href^="/mistakes/"]:not([href^="/mistakes/drill"])').first()],
  'mistake-detail': ['"Question prompt" heading', H(/question prompt/i)],
  '/mock-tests': ['"Mock Tests" heading', H(/^Mock Tests$/)],
  // UI-3 (owner D6, 1 Jan 2027): the result page's review is the one "Answer review" (components/assessment/result-review.tsx)
  'mock-result': ['"Answer review" heading', H(/^Answer review$/i)],
  // UI-1 TODAY (owner 1 Jan 2027): the dashboard is "Today" — one h1 (screen-reader only; the big number leads the eye)
  '/dashboard': ['"Today" heading', H(/^Today$/)],
  '/community': ['"Community Knowledge Exchange" heading', H(/Community Knowledge Exchange/)],
  '/descriptive': ['"Descriptive Answer Writing Studio" heading', H(/Descriptive Answer Writing Studio/)],
  '/descriptive/submissions': ['"My Descriptive Submissions" heading', H(/My Descriptive Submissions/)],
  '/flashcards': ['"Flashcard Library" heading', H(/Flashcard Library/)],
  '/institutes': ['"Coaching Institutes" heading', H(/^Coaching Institutes/)],
  // UX-2b: /premium permanently redirects to /pricing; the smoke follows the redirect and expects the pricing page
  '/premium': ['"Plans and pricing" heading (redirected from /premium)', H(/^Plans and pricing$/)],
  // COINS-FREEZE (fix 1, 2026-10-26): while COINS_ENABLED is off both pages show ONLY the paused notice (lib/coins/flag.ts);
  // when coins return, restore the store / wallet headings here
  '/store': ['"Coins are paused for now" heading (COINS_ENABLED off)', H(/^Coins are paused for now$/)],
  '/wallet': ['"Coins are paused for now" heading (COINS_ENABLED off)', H(/^Coins are paused for now$/)],
  'detail-h1': ['an h1', (pg) => pg.locator('h1').first()],
  '/exams/ssc-cgl': ['"SSC CGL" heading + syllabus section', (pg) => pg.locator('section#syllabus')],
  // ADMIN-UX-15 (owner design 152): the read-only Dashboard replaced Today v2 — its h1 is "Dashboard"
  '/admin': ['"Dashboard" heading (ADMIN-UX-15)', H(/^Dashboard$/)],
  // Courage Studio phase 3 batch 1: the Studio header title
  '/admin/questions': ['"Question bank" heading', H(/^Question bank$/)],
  // ADMIN-UX-12 (owner D4): the retired Sections address 308s straight to Patterns — the check lands on its heading
  '/admin/mock-tests/sections': ['"Patterns" heading (Sections retired → redirect, ADMIN-UX-12)', H(/^Patterns$/)],
  '/admin/access': ['"Free & Pro" heading', H(/Free & Pro/)], // PAY-1 B2a: the access policy page (admin only)
  '/admin/payments': ['"Payment orders" heading', H(/Payment orders/)], // PAY-1 B1: read-only order list (legacy plan CMS retired)
  // ADMIN-UX-13 (item 150): flags live in the shared Reports & support inbox — its h1 (components/admin/inbox/inbox-layout.tsx);
  // SMOKE-HEADING-SYNC keeps this expectation tied to the source
  '/admin/support/flags': ['"Reports & support" heading (ADMIN-UX-13 inbox)', H(/Reports & support/)],
  '/admin/institutes': ['"Partner Coaching Institutes CMS" heading', H(/Partner Coaching Institutes CMS/)],
  // ADMIN-IA-1: the "Mock test setup" overview and the Descriptive CMS are retired (their addresses redirect)
  '/admin/mock-tests': ['"Mock tests" heading (Studio)', H(/^Mock tests$/)],
  // ADMIN-UX-11: the importer moved to Questions › Add questions › Bulk import (/admin/questions/import redirects there);
  // BULK-IMPORTER-2 (decision #157): it is its own page now — its h1 is "Bulk importer" (no Add questions h1 above it)
  '/admin/questions/add/bulk': ['"Bulk importer" heading (BULK-IMPORTER-2: its own page)', H(/^Bulk importer$/)],
  '/admin/master-tree': ['"Master tree" heading (CA-1)', H(/Master tree/)],
  '/admin/exams': ['"Exams" heading (UX-IMP-1 plain label)', H(/^Exams$/)],
  // ADMIN-UX-6 (decision 139): the old address redirects (guard first) to /admin/knowledge — Modules, heading "Knowledge"
  '/admin/exams/knowledge': ['"Knowledge" heading (after the redirect)', H(/^Knowledge$/)],
  '/admin/knowledge/queue': ['"Queue" heading (Knowledge)', H(/^Queue$/)],
  '/admin/system/design': ['"Design system" heading', H(/^Design system$/)],
  '/admin/syllabus': ['"Syllabus" heading', H(/^Syllabus$/)],
  // CA-4 + SYLLABUS-PROMPT-2
  '/admin/lessons': ['"Lessons" heading', H(/^Lessons$/)],
  '/admin/lessons/new': ['"Lesson prompt generator" heading', H(/^Lesson prompt generator$/)],
  '/admin/prompts': ['"Prompt templates" heading', H(/^Prompt templates$/)],
  '/admin/syllabus/intake': ['"Syllabus intake" heading', H(/^Syllabus intake$/)],
  // ADMIN-UX-9: the legacy tab is retired; the old address redirects (guard first) to the Lessons list
  '/admin/lessons/legacy': ['"Lessons" heading (after the redirect, ADMIN-UX-9)', H(/^Lessons$/)],
  // PAY-1 B2b part 2: pages whose mock / question reads moved server-side (their 200 / no error boundary is the check)
  '/practice': ['an h1', (pg) => pg.locator('h1').first()],
  '/current-affairs': ['an h1', (pg) => pg.locator('h1').first()],
  '/admin/mock-tests/patterns': ['a heading (Studio)', (pg) => pg.getByRole('heading').first()],
  '/admin/exams/cycles': ['a heading (Studio)', (pg) => pg.getByRole('heading').first()],
  '/admin/mock-tests/programs': ['a heading (Studio)', (pg) => pg.getByRole('heading').first()], // ADMIN-UX-5: Tests › Test programs
  // MFA-PAGE-FIX (owner 2026-12-22): the QA admin is enrolled and signed in at AAL2 → the "already verified" screen
  // (components/admin/admin-mfa-panel.tsx stage "already"; lib/auth/mfa-ui.ts firstMfaScreen)
  '/admin/mfa': ['"You\'re already verified" heading (MFA-PAGE-FIX)', H(/^You['’]re already verified$/)],
};
if (process.env.SMOKE_NEGATIVE_CONTROL === '1') REQUIRED['/admin/questions'] = ['NEGATIVE CONTROL: an impossible heading', H(/^CI-SPEED-1 negative control — never rendered$/)];

(async () => {
  if (!IDS[CHECK]) throw new Error(`unknown check ${CHECK}`);
  const [email, key] = IDS[CHECK];
  const password = env(key);
  if (!password) throw new Error(`${key} missing in .env.local`);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await (await browser.newContext()).newPage();
  const NET = { reqs: new Map(), active: false };
  const origin = new URL(BASE).origin;
  const pathOf = (u) => { try { const x = new URL(u); return (x.origin === origin ? '' : x.hostname.endsWith('supabase.co') ? '[supabase]' : '[external]') + x.pathname; } catch { return '?'; } };
  page.on('request', (r) => { if (NET.active) NET.reqs.set(r, { key: `${r.method()} ${pathOf(r.url())}`, isStatic: STATIC_TYPES.has(r.resourceType()) || STATIC_PATH.test(pathOf(r.url())), start: Date.now(), end: null }); });
  page.on('requestfinished', (r) => { const e = NET.reqs.get(r); if (e) e.end = Date.now(); });
  page.on('requestfailed', (r) => { const e = NET.reqs.get(r); if (e) e.end = Date.now(); });
  /** navigate: 'load' → required element visible → observe; checks the element and the request pattern; returns the response */
  const go = async (p, reqKey) => {
    const label = p.replace(/[0-9a-f-]{36}/g, '[id]');
    const [what, locate] = REQUIRED[reqKey || p];
    NET.reqs = new Map();
    NET.active = true;
    const deadline = Date.now() + PAGE_MS;
    const res = await page.goto(BASE + p, { waitUntil: 'load', timeout: PAGE_MS });
    let visible = true;
    try { await locate(page).waitFor({ state: 'visible', timeout: Math.max(1000, deadline - Date.now()) }); } catch { visible = false; }
    await page.waitForTimeout(OBSERVE_MS);
    NET.active = false;
    const now = Date.now();
    const all = [...NET.reqs.values()];
    const tally = (list) => { const m = {}; for (const e of list) m[e.key] = (m[e.key] || 0) + 1; return Object.entries(m).sort((a, b) => b[1] - a[1])[0] || ['-', 0]; };
    const [topKey, top] = tally(all.filter((e) => !e.isStatic));
    const [sKey, sTop] = tally(all.filter((e) => e.isStatic));
    const long = all.filter((e) => (e.end === null ? now : e.end) - e.start > 30000);
    let where = '';
    if (!visible) {
      const at = await page.evaluate(() => ({ path: location.pathname, h: [...document.querySelectorAll('h1,h2')].filter((e) => e.offsetParent !== null).map((e) => e.innerText.trim().slice(0, 40)).slice(0, 3) })).catch(() => ({ path: '?', h: [] }));
      where = `; now at ${at.path.replace(/[0-9a-f-]{36}/g, '[id]')}, headings ${JSON.stringify(at.h)}`;
    }
    check(`${label} required element visible (${what})`, visible, visible ? '' : `not visible within the ${PAGE_MS / 1000} s page budget${where}`);
    check(`${label} network: no path requested > ${MAX_REPEAT}× (static > ${MAX_STATIC_REPEAT}×), nothing open > 30 s`, top <= MAX_REPEAT && sTop <= MAX_STATIC_REPEAT && long.length === 0,
      `${all.length} requests, max ${top}× ${topKey}, static max ${sTop}× ${sKey}${long.length ? `, ${long.length} > 30 s: ${long.slice(0, 3).map((e) => e.key).join(', ')}` : ', none > 30 s'}`);
    return res;
  };
  // the sign-in page itself still renders (no form submit: password sign-in is captcha-protected, decision #74)
  await go('/auth/login');
  // CI-FIX-1 (#74): CAPTCHA-safe QA session cookies (scripts/live/qa-session.cjs)
  await qaBrowserLogin(page.context(), email, BASE);
  await page.goto(BASE + '/dashboard', { waitUntil: 'load', timeout: PAGE_MS });
  check('signed in (QA session)', !/\/auth\/login/.test(page.url()), new URL(page.url()).pathname);

  if (CHECK === 'student-mistake') {
    await go('/mistakes');
    const hrefs = await page.$$eval('a[href^="/mistakes/"]', (as) => as.map((a) => a.getAttribute('href')).filter((h) => /^\/mistakes\/[0-9a-f-]{36}$/.test(h)));
    check('/mistakes lists at least one mistake', hrefs.length > 0, `${hrefs.length} links`);
    if (hrefs.length) {
      const res = await go(hrefs[0], 'mistake-detail');
      const info = await page.evaluate(readMistakeDetail);
      check('mistake detail → 200, not not-found', res && res.status() === 200 && !(await isNotFound(page)), String(res && res.status()));
      check('mistake detail shows question text (non-empty prompt)', info.promptLen > 10, `${info.promptLen} chars`);
      check('mistake detail shows the options A–D', info.optionLetters >= 2, `${info.optionLetters} option letters`);
      check('mistake detail marks the correct answer', info.correctMarked);
    }
    await go('/mock-tests');
    await page.locator('a[href*="/result"]').first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => undefined);
    const resultHref = await page.$$eval('a[href*="/result"]', (as) => (as[0] ? as[0].getAttribute('href') : null));
    if (resultHref) {
      const r = await go(resultHref, 'mock-result');
      check('mock result renders a score', r && r.status() === 200 && /score|marks|accuracy/i.test(await page.content()));
    } else {
      check('mock result link present on /mock-tests', false, 'none found');
    }
  } else if (CHECK === 'student-pages') {
    // PAY-1 B2b part 2: + the pages whose mock / question reads moved server-side (practice, mocks, Mistake Vault, CA)
    const PAGES = ['/dashboard', '/community', '/descriptive', '/descriptive/submissions', '/flashcards', '/institutes', '/premium', '/store', '/wallet', '/practice', '/mock-tests', '/mistakes', '/current-affairs'];
    const visit = async (p, reqKey) => {
      const r = await go(p, reqKey);
      const html = await page.content();
      const errorBoundary = ERROR_BOUNDARY.test(html);
      check(`${p.replace(/[0-9a-f-]{36}/g, '[id]')} → 200, renders`, r && r.status() === 200 && !(await isNotFound(page)) && !errorBoundary, String(r && r.status()) + (errorBoundary ? ' error-boundary' : ''));
    };
    for (const p of PAGES) await visit(p);
    for (const [list, re] of [['/community', /^\/community\/[0-9a-f-]{36}$/], ['/flashcards', /^\/flashcards\/[0-9a-f-]{36}$/]]) {
      await go(list);
      const href = await page.$$eval('a[href]', (as, src) => { const r = new RegExp(src); const h = as.map((a) => a.getAttribute('href')).find((x) => r.test(x || '')); return h || null; }, re.source);
      if (href) await visit(href, 'detail-h1'); else { vacuous++; console.log(`WARN  VACUOUS (0 items): no detail link on ${list} — its detail page was not checked`); }
    }
    // GAP2-4b + QB-KEY-1 round 2: the exam hub's syllabus section must match the canonical read model — AVAILABLE →
    // the paper / section titles and no coming-soon; NO_SYLLABUS → "Syllabus coming soon" (scripts/smoke/_syllabus-expect.cjs)
    await visit('/exams/ssc-cgl');
    let firstLoad = true;
    const sy = await checkSyllabusFresh(async () => {
      if (!firstLoad) await page.reload({ waitUntil: 'load', timeout: PAGE_MS });
      firstLoad = false;
      return { html: await page.content(), rm: await readModelForSlug(env, 'ssc-cgl') };
    });
    check('/exams/ssc-cgl syllabus section matches the read model', sy.ok, sy.detail);
  } else if (CHECK === 'admin-pages') {
    const ADMIN = ['/admin', '/admin/questions', '/admin/mock-tests/sections', '/admin/support/flags', '/admin/institutes', '/admin/mock-tests', '/admin/questions/add/bulk', '/admin/master-tree', '/admin/exams', '/admin/exams/knowledge', '/admin/knowledge/queue', '/admin/system/design', '/admin/syllabus', '/admin/lessons', '/admin/lessons/new', '/admin/prompts', '/admin/syllabus/intake', '/admin/mock-tests/patterns', '/admin/exams/cycles', '/admin/mock-tests/programs'];
    for (const p of ADMIN) {
      const r = await go(p);
      const html = await page.content();
      const errorBoundary = ERROR_BOUNDARY.test(html);
      check(`${p} → 200, renders`, r && r.status() === 200 && !(await isNotFound(page)) && !errorBoundary, String(r && r.status()) + (errorBoundary ? ' error-boundary' : ''));
    }
    // MFA-PAGE-FIX (owner 2026-12-22): /admin/mfa signed in. The QA admin has a verified authenticator and an AAL2 session
    // (qaBrowserLogin elevates with QA_ADMIN_TOTP_SECRET), so the page must open on the "already verified" screen — not
    // setup, not the code prompt, not "Setup not finished". Reachable with the team MFA flag on or off (allowAal1).
    {
      const r = await go('/admin/mfa');
      const html = await page.content();
      const screen = await page.locator('[data-admin-mfa]').first().getAttribute('data-admin-mfa').catch(() => null);
      check('/admin/mfa → 200, the "already verified" screen for the QA admin at AAL2', r && r.status() === 200 && screen === 'already' && !ERROR_BOUNDARY.test(html) && !(await isNotFound(page)),
        `${r && r.status()} screen=${screen || 'none'}`);
    }
    // RBAC-FIX R-A (dispatch 50631466351): owner-only pages (an owner-only key the Admin preset lacks) → the QA admin gets
    // the not-found UI and none of the page's content; the owner checks them signed in after releases (BACKLOG)
    // dispatch 50646035114: /admin/access needs pricing.manage (owner-only) — the whole list was checked against the Admin preset
    const OWNER_ONLY = { '/admin/payments': /Payment orders/, '/admin/access': /Free &(amp;)? Pro/ };
    for (const [p, content] of Object.entries(OWNER_ONLY)) {
      // NOT go(): go() waits for the page's REQUIRED heading, which an owner-only page never shows the QA admin
      // (dispatch 50656419033 failed exactly there); a plain load, then the not-found UI and no content
      const r = await page.goto(BASE + p, { waitUntil: 'load', timeout: PAGE_MS });
      const html = await page.content();
      const nf = (r && r.status() === 404) || (await isNotFound(page));
      check(`${p} → owner-only: not-found for the QA admin, no content`, nf && !content.test(html), String(r && r.status()) + (content.test(html) ? ' content shown' : ''));
    }
  } else {
    // GAP2-4b: staff also reach the syllabus editor (publish stays admin-only)
    // ADMIN-IA-1: the staff content check uses a staff page (the retired Content Studio is now the admin-only legacy tab)
    for (const p of CHECK === 'admin-home' ? ['/admin'] : ['/admin/questions', '/admin/syllabus']) {
      const r = await go(p);
      check(`${p} → 200 and renders`, r && r.status() === 200 && !(await isNotFound(page)), String(r && r.status()));
    }
    if (CHECK === 'admin-home') await adminShellChecks(page);
  }
  await browser.close();
  const vac = vacuous ? ` (${vacuous} VACUOUS WARN)` : '';
  console.log(fails ? `\nSIGNED-IN SMOKE (${CHECK}): ${fails} failed${vac}` : `\nSIGNED-IN SMOKE (${CHECK}): all passed${vac}`);
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  if (e instanceof FailFast) console.log(`
SIGNED-IN SMOKE (${CHECK}): FAIL-FAST — stopped at the first failing check (${fails} failed; --all runs every check)`);
  else console.error('SIGNED-IN SMOKE ERROR', String(e.message).slice(0, 200));
  process.exit(1);
});
