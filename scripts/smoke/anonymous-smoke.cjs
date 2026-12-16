/**
 * Anonymous smoke (HOTFIX-1, extended by UX-2a, SEC-HOTFIX-6/7, GAP2-4b/4c, DRILL-1, SYL-IMPORT-1; moved into the repo
 * by QB-KEY-1 round 2 so its checks are audited). Anonymous requests only — safe against production.
 *   GET / 200 without diagnostics text and without the project ref (sha-compared, never printed); landing checks;
 *   /api/health 200; /api/health/image 200 { ok: true } (LOGO-P0); anon /admin 307; the 4 fixed routes → /auth/login?next=… (only when their flags are on);
 *   anon PostgREST probes (42501 / retired tables not exposed);
 *   /exams/ssc-cgl syllabus section matches the read model (AVAILABLE → paper / section titles, no coming-soon;
 *   NO_SYLLABUS → "Syllabus coming soon") — scripts/smoke/_syllabus-expect.cjs
 *   GATE-HYGIENE-1: the project-ref scan covers the HTML and every same-origin JS chunk, with a minimum-coverage
 *   assertion (0 chunks / 0 tokens scanned = FAIL); --self-test proves offline that a planted ref is caught.
 *   PAY-1 B2b part 2: public question / mock pages render for anon through server-side reads; the CA article payload
 *   carries no question text; their canonicals stay self-canonical; anon cannot call fn_reserved_question_ids.
 * SMOKE-GOOGLE-CONFIG-1 (owner, 2026-12-15): LOGO-P0 (/api/health/image) is blocking on EVERY run again — the
 *   --image-health-advisory flag is gone and is refused if passed; GOOGLE-CONFIG reads the joined RSC stream and prints
 *   one DIAG line (counts / status / version / fixed tokens, never a value) when it fails.
 * Usage: node scripts/smoke/anonymous-smoke.cjs <baseUrl> [--expect-redirects] [--expect-sha <sha>] [--version-override <version-id>] [--expect-google] | --self-test
 */
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..', '..');
const { readModelForSlug, checkSyllabusFresh } = require('./_syllabus-expect.cjs');
const { scanRef, chunkPaths, selfTest } = require('./_ref-scan.cjs');
const { LEGAL_PAGES, checkLegalPages, describe: describeLegal } = require('./_legal-links.cjs');
if (process.argv.includes('--self-test')) process.exit(selfTest() ? 0 : 1); // offline: planted-ref fixture
const { readEnv } = require(path.join(ROOT, 'scripts/db/_db-env.cjs'));
// CI-1 (ci-public, least privilege): the anonymous smoke needs ONLY public values — the ref lock uses the public API URL
const { refFromPublicUrl, assertProjectRef } = require(path.join(ROOT, 'scripts/db/gen-types.cjs'));
const BASE = (process.argv[2] || 'http://localhost:3100').replace(/\/$/, '');
const EXPECT_REDIRECTS = process.argv.includes('--expect-redirects');
// SMOKE-GOOGLE-CONFIG-1 (owner, 2026-12-15): the image check blocks on every run (staged + production: a 503 → rollback).
// The old advisory flag is REFUSED, so a workflow that passes it again fails at once instead of skipping LOGO-P0.
if (process.argv.includes('--image-health-advisory')) {
  console.log('FAIL  IMAGE-HEALTH-ADVISORY --image-health-advisory was removed (SMOKE-GOOGLE-CONFIG-1): /api/health/image is blocking on every run');
  process.exit(1);
}
// OPS-LEAN-1 C2 (owner, 2026-12-08): --expect-google = /auth/login's page data must carry a NON-null Google config
// (presence only — the client id / nonce hash are never read out). The production deploy smokes pass it.
const EXPECT_GOOGLE = process.argv.includes('--expect-google');
const { googleConfigPresent, googleDiagLine } = require('./_google-config.cjs');
// DEPLOY-GATE-1: --bypass = smoke a PROTECTED Vercel deployment URL before it is promoted, with Vercel's automation
// bypass header (value from the VERCEL_AUTOMATION_BYPASS_SECRET env / GitHub secret). FAILS CLOSED: a missing or empty
// secret ends the smoke at once (no skip, no unprotected fallback). The header and its value are never printed; the
// header goes ONLY to BASE (never to Supabase). --expect-sha <sha> = the deployment must serve exactly that commit.
const BYPASS = process.argv.includes('--bypass');
const BYPASS_SECRET = BYPASS ? String(process.env.VERCEL_AUTOMATION_BYPASS_SECRET || '').trim() : '';
if (BYPASS && !BYPASS_SECRET) {
  console.log('FAIL  BYPASS-SECRET VERCEL_AUTOMATION_BYPASS_SECRET is missing or empty — refusing to smoke the protected deployment without it');
  process.exit(1);
}
const EXPECT_SHA = (() => {
  const i = process.argv.indexOf('--expect-sha');
  return i > 0 ? String(process.argv[i + 1] || '').slice(0, 7).toLowerCase() : null;
})();
if (EXPECT_SHA !== null && !/^[0-9a-f]{7}$/.test(EXPECT_SHA)) {
  console.log('FAIL  EXPECT-SHA --expect-sha needs a commit sha');
  process.exit(1);
}
// RELEASE-1 (owner, 2026-12-07): --version-override <version-id> = smoke a Cloudflare Worker version that is deployed at
// 0% next to the serving one (Cloudflare gives no preview URL to a Worker with a Durable Object). Every request to BASE
// carries `Cloudflare-Workers-Version-Overrides: courage-library="<id>"` (never sent to Supabase). FAILS CLOSED: a bad
// id, or no --expect-sha (the sha check is what proves the override reached that version), ends the smoke at once.
const VERSION_OVERRIDE = (() => {
  const i = process.argv.indexOf('--version-override');
  return i > 0 ? String(process.argv[i + 1] || '') : null;
})();
if (VERSION_OVERRIDE !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(VERSION_OVERRIDE)) {
  console.log('FAIL  VERSION-OVERRIDE --version-override needs a Worker version id (uuid)');
  process.exit(1);
}
if (VERSION_OVERRIDE !== null && EXPECT_SHA === null) {
  console.log('FAIL  VERSION-OVERRIDE --version-override needs --expect-sha (proof that the override reached the version)');
  process.exit(1);
}
const BYPASS_HEADERS = {
  ...(BYPASS ? { ['x-vercel-protection-bypass']: BYPASS_SECRET } : {}),
  ...(VERSION_OVERRIDE ? { 'Cloudflare-Workers-Version-Overrides': `courage-library="${VERSION_OVERRIDE}"` } : {}),
};
const env = readEnv();
const refHash = crypto.createHash('sha256').update(assertProjectRef(refFromPublicUrl(env))).digest('hex');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? ' — ' + info : ''}`); };
// RELEASE-1 (owner, 2026-12-07): with --version-override EVERY response from the site must carry x-cl-version = the
// expected sha (worker.ts + the deploy-time _headers rule) — the override is not sticky per request, so a response from
// the serving version would otherwise be tested as if it were the staged one. A missing / other value is a FAIL.
const versionSeen = { checked: 0, bad: [] };
const assertVersion = (p, r) => {
  if (!VERSION_OVERRIDE || !r) return r;
  versionSeen.checked++;
  const v = String(r.headers.get('x-cl-version') || '').toLowerCase();
  if (v !== EXPECT_SHA && versionSeen.bad.length < 5) versionSeen.bad.push(`${p.split('?')[0].slice(0, 60)} → ${v || '(missing)'}`);
  else if (v !== EXPECT_SHA) versionSeen.bad.push('…');
  return r;
};
const get = async (p) => { for (let i = 1; i <= 3; i++) { try { return assertVersion(p, await fetch(BASE + p, { redirect: 'manual', headers: BYPASS_HEADERS })); } catch (e) { if (i === 3) throw e; } } };

(async () => {
  // DEPLOY-GATE-1: with --bypass the protection must actually let the smoke in (never a redirect to the Vercel login),
  // and with --expect-sha the deployment must serve exactly this commit — checked BEFORE anything else
  if (BYPASS || EXPECT_SHA) {
    const h = await get('/api/health');
    const loc = h.headers.get('location') || '';
    const body = h.status === 200 ? await h.json().catch(() => ({})) : {};
    if (BYPASS) check('DEPLOY-GATE-1 the protected deployment admits the smoke (bypass accepted, no login redirect)', h.status === 200 && !/vercel\.com\/sso/.test(loc), `${h.status}${loc ? ' → login redirect' : ''}`);
    if (EXPECT_SHA) check('DEPLOY-GATE-1 the deployment serves exactly this commit (/api/health version)', String(body.version || '').toLowerCase() === EXPECT_SHA, `${body.version || '(none)'} vs ${EXPECT_SHA}`);
    if (fails) {
      console.log(`\nSMOKE: ${fails} failed (stopped before the page checks)`);
      process.exit(1);
    }
  }
  const home = await get('/');
  const html = await home.text();
  check('GET / → 200', home.status === 200, String(home.status));
  // LEGAL-LINK-1 (owner 2026-11-23): every public footer links all five compliance pages (counts only in the log)
  // each page's COMPLETE final HTML (redirects followed, ≤ 30 s × 3 attempts); a fetch failure is reported as such
  {
    const res = await checkLegalPages(BASE, { headers: BYPASS_HEADERS, onResponse: (u, r) => assertVersion(new URL(u).pathname, r) });
    const fetchFailed = res.filter((r) => r.kind === 'fetch-failed');
    const missing = res.filter((r) => r.kind === 'missing');
    if (fetchFailed.length) check(`LEGAL-LINK-1 fetch failed — links NOT checked for ${fetchFailed.map((r) => r.page).join(' ')}`, false, fetchFailed.map(describeLegal).join(' | '));
    check(`LEGAL-LINK-1 footers of ${LEGAL_PAGES.join(' ')} link /privacy /terms /refund-policy /shipping-policy /contact (5/5 each)`, fetchFailed.length === 0 && missing.length === 0, res.map(describeLegal).join(' | '));
  }
  for (const bad of ['Supabase', 'Connection State', 'Phase 1B', 'Auth Probe', 'Target Project', 'Production']) check(`GET / has no "${bad}"`, !html.includes(bad));
  // DOMAIN-CUTOVER-1: the base URL is a parameter (the vercel.app alias before the cutover, couragelibrary.in after) —
  // "couragelibrary-next" may appear only as a site URL (the alias origin or this run's own base)
  const outsideSiteUrl = html.split(BASE).join('').split('https://couragelibrary-next.vercel.app').join('');
  check('GET / mentions couragelibrary-next only as the site URL (no project label)', !outsideSiteUrl.includes('couragelibrary-next'));
  // DOMAIN-CUTOVER-1: the canonical host is indexable; every other host (the vercel.app alias, previews) is noindex
  {
    const canonicalHost = /^(www\.)?couragelibrary\.in$/i.test(new URL(BASE).hostname);
    const robots = home.headers.get('x-robots-tag') || '';
    check(`DOMAIN-CUTOVER-1 GET / X-Robots-Tag ${canonicalHost ? 'absent on the canonical host' : 'noindex on a non-canonical host'}`, canonicalHost ? !/noindex/i.test(robots) : /noindex/i.test(robots), robots || '(none)');
    // the legacy redirect map (lib/seo/legacy-redirects.ts): one 308 hop to the closest page, on every host
    const sample = [['/about.html', '/about'], ['/SSC-CGL.html', '/exams/ssc-cgl'], ['/enroll.html', '/pricing'], ['/delhi-police/Computer%20knowledge/Basics%20of%20Computers/computer-processing-cycle.html', '/exams/police'], ['/Blog/Beginner-Strategy.html', '/exams']];
    const bad = [];
    for (const [from, to] of sample) {
      const r = await get(from);
      const loc = (r.headers.get('location') || '').replace(/^https?:\/\/[^/]+/, '');
      if (r.status !== 308 || loc !== to) bad.push(`${from} → ${r.status} ${loc}`);
    }
    check('DOMAIN-CUTOVER-1 legacy URLs → one 308 to the closest page (5-URL sample)', bad.length === 0, bad.join(' | '));
  }
  // SEO-1: private pages answer X-Robots-Tag noindex and claim no canonical; the root icons are files (200, no redirect);
  // /category/<slug> is one 308 to /exams/<slug>
  {
    const bad = [];
    for (const p of ['/auth/login', '/auth/signup', '/dashboard', '/billing']) {
      const r = await get(p);
      const robots = r.headers.get('x-robots-tag') || '';
      const body = r.status === 200 ? await r.text() : '';
      const canonical = (body.match(/<link rel="canonical" href="([^"]*)"/) || [])[1] || null;
      if (!/noindex/i.test(robots) || (canonical && canonical.replace(/\/$/, '') === BASE.replace(/\/$/, ''))) bad.push(`${p} ${r.status} robots=${robots || '-'} canonical=${canonical || '-'}`);
    }
    check('SEO-1 private pages: X-Robots-Tag noindex, no canonical to the home page (4 pages)', bad.length === 0, bad.join(' | '));
    const icons = [];
    for (const p of ['/favicon.ico', '/apple-touch-icon.png']) {
      const r = await get(p);
      if (r.status !== 200 || !/^image\//.test(r.headers.get('content-type') || '')) icons.push(`${p} ${r.status} ${r.headers.get('content-type') || ''}`);
    }
    check('SEO-1 /favicon.ico + /apple-touch-icon.png → 200 image (no redirect)', icons.length === 0, icons.join(' | '));
    const c = await get('/category/ssc');
    const loc = (c.headers.get('location') || '').replace(/^https?:\/\/[^/]+/, '');
    check('SEO-1 /category/ssc → one 308 to /exams/ssc', c.status === 308 && loc === '/exams/ssc', `${c.status} ${loc}`);
  }
  // GATE-HYGIENE-1: scan the HTML AND every same-origin JS chunk it loads; 0 chunks or 0 tokens scanned is a FAIL
  {
    const paths = chunkPaths(html);
    const sources = [{ name: 'GET /', text: html }];
    let chunkFails = 0;
    for (const p of paths) {
      const r = await get(p).catch(() => null);
      if (r && r.status === 200) sources.push({ name: p, text: await r.text() }); else chunkFails++;
    }
    const scan = scanRef(sources, refHash);
    const chunks = sources.length - 1;
    check('GET / HTML + JS chunks: minimum coverage (≥ 1 chunk, ≥ 1 candidate token, every chunk fetched)', chunks >= 1 && scan.tokens >= 1 && chunkFails === 0, `${chunks}/${paths.length} chunk(s) fetched, ${scan.tokens} candidate tokens`);
    check('GET / HTML + JS chunks contain no project ref (sha-compared, never printed)', scan.hits.length === 0, scan.hits.length ? `found in ${scan.hits.length} source(s): ${scan.hits.join(', ')}` : `1 document + ${chunks} chunk(s) scanned`);
  }
  // LANDING-1 (2026-11-21): the new landing page — its H1 replaces the old tagline; /hi is the Hindi landing page
  // OG-IMAGE-1 (re-pointed, rule kept): the headline is read from the H1's VISIBLE text (it renders as
  // "<b>Find your weak topics.</b> Fix them."); the raw-HTML match only passed through the old <title>, which changed
  // (cloudflare-deploy 48563666775: staged smoke FAIL, auto-rolled back, production untouched)
  const h1Text = ((html.match(/<h1[\s>][\s\S]*?<\/h1>/) || [''])[0]).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  check('GET / has the LANDING-1 headline + links', h1Text.includes('Find your weak topics. Fix them.') && html.includes('href="/exams"') && html.includes('href="/auth/login"') && html.includes('href="/hi"'), h1Text ? '' : 'no <h1>');
  // UX-2a: landing page content checks
  {
    const visible = html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ');
    // LANDING-LOOP-1: "Har attempt, behtar." left the how-it-works heading; it stays as the footer signature, split over two
    // spans (React adds a comment between them) — compare whitespace-normalised visible text
    check('LANDING-1 GET / contains the headline and the tagline', visible.includes('Score better') && visible.replace(/\s+/g, ' ').includes('Har attempt, behtar.'));
    const bad = ['undefined', 'NaN', 'null'].filter((t) => new RegExp('\\b' + t + '\\b').test(visible));
    check('UX-2a GET / has no "undefined" / "NaN" / "null" text', bad.length === 0, bad.join(', '));
    let ld = [];
    let ldOk = true;
    try { ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1])); } catch { ldOk = false; }
    check('UX-2a GET / JSON-LD parses (EducationalOrganization, support e-mail)', ldOk && ld.some((o) => o['@type'] === 'EducationalOrganization' && o.email === 'support@couragelibrary.in'), `${ld.length} block(s)`);
    check('UX-2a GET / has one h1', (html.match(/<h1[\s>]/g) || []).length === 1);
  }
  const health = await get('/api/health');
  check('GET /api/health → 200', health.status === 200, String(health.status));
  // LOGO-P0: the logo image pipeline loads and encodes in THIS runtime — a boolean only. SMOKE-GOOGLE-CONFIG-1 (owner,
  // 2026-12-15): blocking on every run again, the Cloudflare deploy's staged + post-promotion smokes included.
  {
    const img = await get('/api/health/image');
    const imgBody = await img.json().catch(() => null);
    check('LOGO-P0 GET /api/health/image → 200 { ok: true } (sharp works in the deployed runtime)', img.status === 200 && imgBody && imgBody.ok === true && Object.keys(imgBody).join() === 'ok', String(img.status));
  }
  const adm = await get('/admin');
  check('anon /admin → 307 /auth/login', adm.status === 307 && /\/auth\/login/.test(adm.headers.get('location') || ''), `${adm.status} ${(adm.headers.get('location') || '').replace(/^https?:\/\/[^/]+/, '')}`);
  // PAGE-AUTH-REDIRECTS (owner, 2026-12-17): signed-in pages and /faculty answer a signed-out visitor with a real 307 to
  // sign-in (return path kept, noindex). Only pages without a feature flag, so the list is the same on every host.
  {
    const bad = [];
    for (const p of ['/dashboard', '/billing', '/wallet', '/store', '/notifications', '/mistakes', '/mistakes/drill', '/descriptive/submissions', '/community/new', '/faculty/evaluations']) {
      const r = await get(p);
      const loc = (r.headers.get('location') || '').replace(/^https?:\/\/[^/]+/, '');
      if (r.status !== 307 || loc !== `/auth/login?next=${encodeURIComponent(p)}` || !/noindex/i.test(r.headers.get('x-robots-tag') || '')) bad.push(`${p} ${r.status} ${loc || '(no redirect)'}`);
    }
    check('PAGE-AUTH signed out: 10 signed-in pages incl. /faculty/evaluations → 307 /auth/login?next=… + noindex', bad.length === 0, bad.join(' | '));
  }
  // ADMIN-UX-4 (owner, 13 Dec 2026): the coverage screenshot fixture exists only in EXAM_UX_FIXTURE=1 builds — production
  // answers 404 to an anonymous request, and never the fixture markup
  {
    const fx = await get('/dev/coverage-fixture');
    const fxBody = await fx.text().catch(() => '');
    check('anon /dev/coverage-fixture → 404 (fixture builds only)', fx.status === 404 && !/data-coverage-fixture|data-admin-coverage/.test(fxBody), String(fx.status));
  }
  // ADMIN-UX-7: the exam-notes screenshot fixture, the same rule
  {
    const fx = await get('/dev/notes-fixture');
    const fxBody = await fx.text().catch(() => '');
    check('anon /dev/notes-fixture → 404 (fixture builds only)', fx.status === 404 && !/data-notes-fixture|data-notes-list/.test(fxBody), String(fx.status));
  }
  // ADMIN-UX-9 (owner, 14 Dec 2026): the lessons screenshot fixture, the same rule
  {
    const lx = await get('/dev/lessons-fixture');
    const lxBody = await lx.text().catch(() => '');
    check('anon /dev/lessons-fixture → 404 (fixture builds only)', lx.status === 404 && !/data-lessons-fixture|data-lesson-list|data-lesson-editor/.test(lxBody), String(lx.status));
  }
  // ADMIN-UX-10 (owner #146): the master-tree screenshot fixture — EXAM_UX_FIXTURE=1 builds only; production answers 404
  {
    const mt = await get('/dev/master-tree-fixture');
    const mtBody = await mt.text().catch(() => '');
    check('anon /dev/master-tree-fixture → 404 (fixture builds only)', mt.status === 404 && !/data-master-tree-fixture|data-master-tree=/.test(mtBody), String(mt.status));
  }
  for (const [p, next] of [['/achievements', '/achievements'], ['/certificates', '/certificates'], ['/live-tests/some-event/result', '/live-tests/some-event/result'], ['/performance?exam=ssc-cgl', '/performance?exam=ssc-cgl']]) {
    const r = await get(p);
    const body = r.status === 200 ? await r.text() : '';
    // Next.js server redirect() from a page streams 307 (before the shell) or a meta/RSC redirect inside 200
    const loc = (r.headers.get('location') || '').replace(/^https?:\/\/[^/]+/, '');
    const metaMatch = body.match(/NEXT_REDIRECT;[a-z]+;([^;"]+);/) || body.match(/<meta[^>]+http-equiv="refresh"[^>]+url=([^"]+)"/i);
    const target = decodeURIComponent(loc) || (metaMatch ? decodeURIComponent(metaMatch[1].replace(/&amp;/g, '&')) : '');
    const want = `/auth/login?next=${next}`; // compared decoded (the Location / RSC payload carries the encoded form)
    if (EXPECT_REDIRECTS) check(`anon ${p} → ${want}`, target === want, `${r.status} → ${target || '(none)'}`);
    else check(`anon ${p} (flag off) → not-found, never /login`, !/(^|[^/a-z])\/login/.test(target) && (r.status === 404 || /NEXT_HTTP_ERROR_FALLBACK;404|could not be found/.test(body)), `${r.status} ${target || ''}`);
  }
  // SEC-HOTFIX-6 (INC-3): anon must not be able to execute fn_delete_exam_controlled (zero uuid — never a real exam)
  {
    const sbUrl = env('NEXT_PUBLIC_SUPABASE_URL');
    const anonKey = env('NEXT_PUBLIC_SUPABASE_ANON_KEY');
    let rr = null;
    for (let i = 1; i <= 3 && !rr; i++) rr = await fetch(`${sbUrl}/rest/v1/rpc/fn_delete_exam_controlled`, { method: 'POST', headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_exam_id: '00000000-0000-0000-0000-000000000000', p_slug: 'sec-hotfix6-probe' }) }).catch(() => null);
    const rb = rr ? await rr.json().catch(() => ({})) : {};
    check('anon POST /rest/v1/rpc/fn_delete_exam_controlled → permission denied (42501)', rr && (rr.status === 401 || rr.status === 403) && rb.code === '42501', rr ? `${rr.status} ${rb.code || ''}` : 'no response');
    // GAP2-4c (084): the legacy syllabus tables are in schema retired — not exposed by PostgREST
    let rt = null;
    for (let i = 1; i <= 3 && !rt; i++) rt = await fetch(`${sbUrl}/rest/v1/exam_topics?select=*&limit=1`, { headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` } }).catch(() => null);
    const tb = rt ? await rt.json().catch(() => ({})) : {};
    check('anon GET /rest/v1/exam_topics → 404 (retired, not exposed)', rt && rt.status === 404, rt ? `${rt.status} ${(tb && tb.code) || ''}` : 'no response');
    // DRILL-1 (085): drill RPCs are authenticated-only; no direct table write for anon
    const anonProbe = async (p, body) => {
      let r = null;
      for (let i = 1; i <= 3 && !r; i++) r = await fetch(`${sbUrl}/rest/v1/${p}`, { method: 'POST', headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
      const j = r ? await r.json().catch(() => ({})) : {};
      return { ok: r && (r.status === 401 || r.status === 403) && j.code === '42501', info: r ? `${r.status} ${j.code || ''}` : 'no response' };
    };
    const dg = await anonProbe('rpc/fn_generate_mistake_drill', { p_vault_ids: [] });
    check('anon POST /rest/v1/rpc/fn_generate_mistake_drill → permission denied (42501)', dg.ok, dg.info);
    const ds = await anonProbe('rpc/fn_submit_mistake_drill', { p_drill_id: '00000000-0000-0000-0000-000000000000', p_answers: [] });
    check('anon POST /rest/v1/rpc/fn_submit_mistake_drill → permission denied (42501)', ds.ok, ds.info);
    const si = await anonProbe('rpc/fn_syllabus_import_draft', { p_exam_id: '00000000-0000-0000-0000-000000000000', p_payload: { contract_version: 1 } });
    check('anon POST /rest/v1/rpc/fn_syllabus_import_draft → permission denied (42501)', si.ok, si.info);
    const dw = await anonProbe('user_mistake_drills', { user_id: '00000000-0000-0000-0000-000000000000', total_questions: 1, questions_data: [], status: 'IN_PROGRESS' });
    check('anon POST /rest/v1/user_mistake_drills (direct write) → permission denied (42501)', dw.ok, dw.info);
    // CA-5: lesson progress is written only by a signed-in student's RPC (auth.uid())
    const lp = await anonProbe('rpc/fn_lesson_progress_save', { p_document_id: '00000000-0000-0000-0000-000000000000', p_language: 'en', p_status: 'READING' });
    check('anon POST /rest/v1/rpc/fn_lesson_progress_save → permission denied (42501)', lp.ok, lp.info);
    const lw = await anonProbe('user_lesson_progress', { user_id: '00000000-0000-0000-0000-000000000000', document_id: '00000000-0000-0000-0000-000000000000', language: 'en', status: 'COMPLETED' });
    check('anon POST /rest/v1/user_lesson_progress (direct write) → permission denied (42501)', lw.ok, lw.info);
    // SEC-HOTFIX-7: the reward RPC is service-role only (zero uuids — never a real user / source)
    let ra = null;
    const Z = '00000000-0000-0000-0000-000000000000';
    for (let i = 1; i <= 3 && !ra; i++) ra = await fetch(`${sbUrl}/rest/v1/rpc/fn_award_gamification_reward`, { method: 'POST', headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_user_id: Z, p_event_type: 'SEC_HOTFIX7_PROBE', p_source_type: 'SMOKE', p_source_id: Z, p_idempotency_key: 'sec-hotfix7-probe', p_calculated_coins: 0, p_reason_code: 'SMOKE', p_metadata: {} }) }).catch(() => null);
    const ab = ra ? await ra.json().catch(() => ({})) : {};
    check('anon POST /rest/v1/rpc/fn_award_gamification_reward → permission denied (42501)', ra && (ra.status === 401 || ra.status === 403) && ab.code === '42501', ra ? `${ra.status} ${ab.code || ''}` : 'no response');
  }
  // GAP2-4b + QB-KEY-1 round 2: the SSC CGL hub's syllabus section must match the canonical read model
  let hubStatus = 0;
  const sy = await checkSyllabusFresh(async () => {
    const hub = await get('/exams/ssc-cgl');
    hubStatus = hub.status;
    return { html: hub.status === 200 ? await hub.text() : '', rm: await readModelForSlug(env, 'ssc-cgl') };
  });
  check('GET /exams/ssc-cgl → 200, syllabus section matches the read model', hubStatus === 200 && sy.ok, `${hubStatus} ${sy.detail}`);
  // CA-5 / CA-7: the generated exam course exists only while it is LIVE (launched); before that → 404. The launch state
  // comes from anon PostgREST (anon reads LIVE launch rows only; public values only)
  {
    const sbUrl = env('NEXT_PUBLIC_SUPABASE_URL');
    const anonKey = env('NEXT_PUBLIC_SUPABASE_ANON_KEY');
    let lr = null;
    for (let i = 1; i <= 3 && !lr; i++) lr = await fetch(`${sbUrl}/rest/v1/exam_course_launches?select=status,exams!inner(slug)&exams.slug=eq.ssc-cgl&status=eq.LIVE`, { headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` } }).catch(() => null);
    const rows = lr && lr.ok ? await lr.json().catch(() => null) : null;
    check('anon GET /rest/v1/exam_course_launches (LIVE rows) → 200', Array.isArray(rows), lr ? String(lr.status) : 'no response');
    const live = Array.isArray(rows) && rows.length > 0;
    const course = await get('/exams/ssc-cgl/course');
    const courseHtml = course.status === 200 ? await course.text() : '';
    check(live ? 'GET /exams/ssc-cgl/course (LIVE) → 200, the course heading' : 'GET /exams/ssc-cgl/course (not launched) → 404',
      live ? course.status === 200 && /course<\/h1>/.test(courseHtml) : course.status === 404, `${course.status}`);
  }
  // CA-6: the first published master lesson and exam-topic page in the sitemap render for anon (VACUOUS while none)
  const sm = await get('/sitemap.xml');
  const locs = sm.status === 200 ? [...(await sm.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname) : [];
  const learn = locs.find((p) => /^\/learn\/[a-z0-9-]+\/[a-z0-9-]+/.test(p));
  const examTopic = locs.find((p) => /^\/exams\/[a-z0-9-]+\/[a-z0-9-]+\/[a-z0-9-]+/.test(p) && !/\/cycle\//.test(p));
  for (const [label, p] of [['master lesson', learn], ['exam-topic page', examTopic]]) {
    if (!p) { console.log(`  WARN  VACUOUS: no published ${label} in the sitemap yet`); continue; }
    const r = await get(p);
    const h = r.status === 200 ? await r.text() : '';
    check(`GET ${p} (${label}) → 200, self-canonical, JSON-LD`, r.status === 200 && h.includes(`${p}"`) && /application\/ld\+json/.test(h), `${r.status}`);
  }
  // PAY-1 B2b part 2 (E1 = b, D2): public question / mock pages via server-side reads. A page must render (200, no error
  // boundary, never a 5xx); the CA article must not ship question text; canonicals / sitemap entries stay as they were.
  {
    const ERR = /Something went wrong|Application error|NEXT_HTTP_ERROR_FALLBACK;500/;
    const page = async (p) => { const r = await get(p); return { status: r.status, html: r.status === 200 ? await r.text() : '' }; };
    const canonicalOf = (h) => { const m = h.match(/<link[^>]+rel="canonical"[^>]+href="([^"]+)"/) || h.match(/<link[^>]+href="([^"]+)"[^>]+rel="canonical"/); return m ? new URL(m[1]).pathname : null; };
    // SEO-CANONICAL-1 (owner 2026-11-15): all three are self-canonical and stay in the sitemap
    const CANONICAL = { '/practice': '/practice', '/mock-tests': '/mock-tests', '/current-affairs': '/current-affairs' };
    for (const p of Object.keys(CANONICAL)) {
      const r = await page(p);
      check(`PAY-1 anon GET ${p} → 200, renders`, r.status === 200 && !ERR.test(r.html), String(r.status));
      check(`PAY-1 ${p} canonical unchanged (${CANONICAL[p]}) and still in the sitemap`, canonicalOf(r.html) === CANONICAL[p] && locs.includes(p), `${canonicalOf(r.html)} · in sitemap: ${locs.includes(p)}`);
    }
    const ps = await get('/practice/session');
    check('PAY-1 anon GET /practice/session → no 5xx (renders or redirects)', ps.status < 500, String(ps.status));
    const mt = await page('/mock-tests');
    const mockHref = (mt.html.match(/href="(\/mock-tests\/[0-9a-f-]{36})"/) || [])[1];
    if (!mockHref) console.log('  WARN  VACUOUS: no mock link on /mock-tests — /mock-tests/[id] not checked');
    else { const r = await page(mockHref); check('PAY-1 anon GET /mock-tests/[id] → no 5xx, no error boundary', r.status < 500 && !ERR.test(r.html), String(r.status)); }
    const caSlug = locs.find((p) => /^\/current-affairs\/(?!date\/|month\/)[a-z0-9-]+$/.test(p));
    const caDate = locs.find((p) => /^\/current-affairs\/date\/\d{4}-\d{2}-\d{2}$/.test(p));
    for (const [label, p] of [['article', caSlug], ['date page', caDate]]) {
      if (!p) { console.log(`  WARN  VACUOUS: no current-affairs ${label} in the sitemap`); continue; }
      const r = await page(p);
      check(`PAY-1 anon GET /current-affairs ${label} → 200, renders, self-canonical`, r.status === 200 && !ERR.test(r.html) && canonicalOf(r.html) === p, `${r.status} ${canonicalOf(r.html)}`);
      if (label === 'article') check('PAY-1 CA article payload carries no question text (questionText / question_text)', !/question_?[tT]ext/.test(r.html));
    }
    const sbUrl = env('NEXT_PUBLIC_SUPABASE_URL');
    const anonKey = env('NEXT_PUBLIC_SUPABASE_ANON_KEY');
    let rq = null;
    for (let i = 1; i <= 3 && !rq; i++) rq = await fetch(`${sbUrl}/rest/v1/rpc/fn_reserved_question_ids`, { method: 'POST', headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}`, 'Content-Type': 'application/json' }, body: '{}' }).catch(() => null);
    const qb = rq ? await rq.json().catch(() => ({})) : {};
    check('PAY-1 anon POST /rest/v1/rpc/fn_reserved_question_ids → permission denied (42501)', rq && (rq.status === 401 || rq.status === 403) && qb.code === '42501', rq ? `${rq.status} ${qb.code || ''}` : 'no response');
  }
  // OPS-LEAN-1 C2: the Google button's config reaches the sign-in page (counts only in the log, never the value).
  // SMOKE-GOOGLE-CONFIG-1: counted in the JOINED RSC stream (what the browser parses); same rule (200, ≥ 1, 0 null);
  // no retry. On a failure ONE DIAG line (run-quiet echoes it in the CI log): phase, status, served version, cache
  // token, joined + raw counts, segments — never a value.
  if (EXPECT_GOOGLE) {
    const r = await get('/auth/login');
    const g = r.status === 200 ? googleConfigPresent(await r.text()) : null;
    const ok = r.status === 200 && g !== null && g.present;
    check('GOOGLE-CONFIG /auth/login page data carries a non-null Google sign-in config (presence only)', ok, `${r.status} · config objects ${g ? g.objects : 0} · null ${g ? g.nulls : 0}`);
    if (!ok) console.log(googleDiagLine({ phase: VERSION_OVERRIDE ? 'staged' : EXPECT_SHA ? 'production' : 'local', status: r.status, headers: r.headers, g }));
  }
  // RELEASE-1: the staged version must still answer at the END (sha), and every request on the way must have reached it
  if (VERSION_OVERRIDE) {
    const h2 = await get('/api/health');
    const b2 = h2.status === 200 ? await h2.json().catch(() => ({})) : {};
    check('DEPLOY-GATE-1 the staged version still serves this commit at the end (/api/health version)', String(b2.version || '').toLowerCase() === EXPECT_SHA, `${b2.version || '(none)'} vs ${EXPECT_SHA}`);
    check('DEPLOY-GATE-1 every response came from the staged version (x-cl-version on every request)', versionSeen.checked >= 20 && versionSeen.bad.length === 0, `${versionSeen.checked} responses checked${versionSeen.bad.length ? ' · other / missing: ' + versionSeen.bad.join(', ') : ''}`);
  }
  console.log(fails ? `\nSMOKE: ${fails} failed` : '\nSMOKE: all passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('SMOKE ERROR', String(e.message).slice(0, 160)); process.exit(1); });
