#!/usr/bin/env node
/**
 * E2E-FIXTURE-INVISIBLE (owner decision E2 condition a, 2026-12-10) — with the run's committed QA fixture mock in place
 * (scripts/e2e/_e2e-fixture-mock.cjs create → E2E_MOCK_ID), prove ANONYMOUSLY that it is listed nowhere public.
 * READ ONLY: anon-key RPCs, anonymous HTTP against the job's LOCAL production build, one READ ONLY transaction.
 *   IV-0 precondition (never vacuous): the mock exists, is published + non-dynamic (it WOULD be listed if the filters
 *        failed), its template is inactive, its slug is qa-fixture-run-e2e-journey-*, its exam is the inactive QA exam
 *   IV-1 fn_public_mock_counts (anon): no row for the QA exam
 *   IV-2 fn_public_exam_mocks (anon) for every active exam AND the QA exam: the mock id is in no row
 *   IV-3 fn_public_mock_shape (anon) for the mock id: no row
 *   IV-4 GET /mock-tests (signed out): the HTML names neither the mock id, its slug nor its title
 *   IV-5 GET /exams/<slug> for every active exam (+ /exams/qa-syllabus-test): the same
 *   IV-6 GET /sitemap.xml (+ every nested sitemap of an index, fetched from the local build by path): the same, and no
 *        qa-syllabus-test / qa-fixture-run- URL
 *   IV-7 GET / and /hi (landing; its mock counts come from fn_public_mock_counts, IV-1): the same
 *   NC-1 negative control (READ ONLY): the live bodies of fn_public_exam_mocks / fn_public_mock_counts with their
 *        active-template and qa-fixture-run- filters neutralized DO find the mock / the QA exam — so IV-1 / IV-2 pass
 *        because of those filters, not because the query could never see it
 *   NC-2 negative control (pure): the HTML / XML leak detector flags a page that contains the id, the slug or the title
 * Usage: E2E_MOCK_ID=<id> node scripts/e2e/assert-fixture-mock-invisible.cjs [http://localhost:3100]
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const { safeBegin } = require('../db/live-safety.cjs'); // LIVE-LOCK-SWEEP: the one safe BEGIN (timeouts + rollback on stop)

const FIXTURE_PREFIX = 'qa-fixture-run-e2e-journey-';
const QA_EXAM = 'qa-syllabus-test';
const PAGE_MS = 30000;

/** the markers of the fixture mock that must never appear in a public page / sitemap. Pure. */
function leakMarkers({ id, slug, title }) {
  return [id, slug, title].filter(Boolean).map(String);
}
/** → the markers found in the text (empty = clean). Pure. */
function leaks(text, markers) {
  const t = String(text || '');
  return markers.filter((m) => t.includes(m) || t.includes(encodeURIComponent(m)));
}

/**
 * NC-1 helper (pure): the SELECT body of a live function definition with the two visibility filters neutralized. Throws
 * when a filter is not found exactly once (the function changed — the control must be re-pointed, never skipped).
 */
function neutralizedBody(def, { examParam = false } = {}) {
  const m = /\$function\$([\s\S]*?)\$function\$/.exec(String(def));
  if (!m) throw new Error('no $function$ body');
  let body = m[1].trim().replace(/;\s*$/, '');
  for (const f of ['t.is_active = true', "m.slug NOT LIKE 'qa-fixture-run-%'"]) {
    const n = body.split(f).length - 1;
    if (n !== 1) throw new Error(`filter "${f}" found ${n} times (expected 1)`);
    body = body.replace(f, 'true');
  }
  if (examParam) {
    const n = body.split('p_exam_id').length - 1;
    if (n !== 1) throw new Error(`p_exam_id found ${n} times (expected 1)`);
    body = body.replace('p_exam_id', '$1::uuid');
  }
  return body;
}

module.exports = { leakMarkers, leaks, neutralizedBody };

if (require.main === module) {
  const BASE = (process.argv.slice(2).find((a) => /^https?:/.test(a)) || process.env.E2E_BASE_URL || 'http://localhost:3100').replace(/\/$/, '');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(BASE).hostname)) { console.log('  FAIL  IV-0 refused: local build only'); process.exit(2); }
  const MOCK_ID = process.env.E2E_MOCK_ID;
  if (!MOCK_ID) { console.log('  FAIL  IV-0 E2E_MOCK_ID is unset (run scripts/e2e/_e2e-fixture-mock.cjs create first)'); process.exit(1); }

  let failed = 0;
  let passed = 0;
  const check = (name, ok, info = '') => {
    if (ok) passed++; else failed++;
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${info ? ' — ' + info : ''}`);
  };
  const get = async (p) => {
    try {
      const r = await fetch(BASE + p, { redirect: 'follow', signal: AbortSignal.timeout(PAGE_MS) });
      return { status: r.status, text: await r.text() };
    } catch (e) {
      return { status: 0, text: '', error: e.name || 'error' };
    }
  };

  (async () => {
    const { Client } = require('pg');
    const { readEnv, dbTarget, redactor } = require('../db/_db-env.cjs');
    if (typeof globalThis.WebSocket === 'undefined') globalThis.WebSocket = class DummyWebSocket {};
    const { createClient } = require('@supabase/supabase-js');
    const env = readEnv();
    const target = dbTarget();
    const red = redactor(target);
    const anon = createClient(env('NEXT_PUBLIC_SUPABASE_URL'), env('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY') || env('NEXT_PUBLIC_SUPABASE_ANON_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });

    // ---- READ ONLY: precondition, the exam list and NC-1
    const c = new Client(target.pg);
    c.on('error', () => {});
    await c.connect();
    const q = async (s, p) => (await c.query(s, p)).rows;
    let fx;
    let exams;
    try {
      await safeBegin(c, { readOnly: true });
      [fx] = await q(`select m.id::text id, m.slug, m.title, m.status, m.is_dynamic, t.is_active template_active, e.id::text exam_id, e.slug exam_slug, e.is_active exam_active
          from public.mock_tests m join public.mock_templates t on t.id = m.template_id join public.exams e on e.id = t.exam_id where m.id = $1::uuid`, [MOCK_ID]);
      check('IV-0 the fixture mock is committed and WOULD be listable (published, static) but is hidden (inactive template, qa-fixture-run-e2e-journey-*, inactive QA exam)',
        !!fx && fx.status === 'published' && fx.is_dynamic === false && fx.template_active === false && fx.slug.startsWith(FIXTURE_PREFIX) && fx.exam_slug === QA_EXAM && fx.exam_active === false,
        fx ? JSON.stringify({ status: fx.status, dynamic: fx.is_dynamic, template_active: fx.template_active, exam: fx.exam_slug, exam_active: fx.exam_active }) : 'not found');
      if (!fx) throw new Error('fixture mock missing');
      exams = await q(`select id::text id, slug from public.exams where is_active order by slug`);
      // NC-1: the same queries without the two visibility filters find it
      const defOf = async (sig) => (await q(`select pg_get_functiondef($1::regprocedure) d`, [sig]))[0].d;
      try {
        const listed = await q(neutralizedBody(await defOf('public.fn_public_exam_mocks(uuid)'), { examParam: true }), [fx.exam_id]);
        const counted = await q(neutralizedBody(await defOf('public.fn_public_mock_counts()')));
        const inList = listed.some((r) => String(r.id) === fx.id);
        const qaRow = counted.find((r) => String(r.exam_id) === fx.exam_id);
        // the bare SELECT body names its count column "count" (published_mocks is only the RETURNS TABLE name) → by position
        const qaCount = qaRow ? Number(Object.values(qaRow)[1]) : 0;
        check('NC-1 negative control: with the active-template + qa-fixture-run- filters neutralized, fn_public_exam_mocks lists the mock and fn_public_mock_counts counts the QA exam',
          inList && qaCount >= 1, `listed ${inList}, QA exam counted ${qaCount}`);
      } catch (e) {
        check('NC-1 negative control: the filters were found and neutralized', false, red(String(e.message)).slice(0, 200));
      }
      await c.query('ROLLBACK');
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      check('IV-0 read-only precondition', false, red(String(e.message)).slice(0, 200));
    } finally {
      await c.end().catch(() => {});
    }
    if (!fx || !exams) { console.log(`\nE2E-FIXTURE-INVISIBLE: ${passed}/${passed + failed} passed`); process.exit(1); }
    const markers = leakMarkers(fx);

    // NC-2: the detector catches a leak (pure)
    const nc2 = [`<a href="/mock-tests/${fx.id}">x</a>`, `<loc>https://x/${fx.slug}</loc>`, `<h3>${fx.title}</h3>`].map((t) => leaks(t, markers).length > 0);
    check('NC-2 negative control: the leak detector flags a page holding the id, the slug or the title', nc2.every(Boolean), JSON.stringify(nc2));

    // ---- anon RPCs
    const counts = await anon.rpc('fn_public_mock_counts');
    check('IV-1 fn_public_mock_counts (anon): no row for the QA exam', !counts.error && Array.isArray(counts.data) && !counts.data.some((r) => r.exam_id === fx.exam_id),
      counts.error ? `error ${counts.error.code}` : `${counts.data.length} exam row(s)`);
    const hits = [];
    const errs = [];
    for (const ex of [...exams, { id: fx.exam_id, slug: QA_EXAM }]) {
      const r = await anon.rpc('fn_public_exam_mocks', { p_exam_id: ex.id });
      if (r.error) errs.push(`${ex.slug}: ${r.error.code}`);
      else if ((r.data || []).some((x) => x.id === fx.id)) hits.push(ex.slug);
    }
    check(`IV-2 fn_public_exam_mocks (anon) for ${exams.length} active exam(s) + the QA exam: the mock is in no list`, hits.length === 0 && errs.length === 0, `listed in [${hits.join(', ')}] errors [${errs.join(', ')}]`);
    const shape = await anon.rpc('fn_public_mock_shape', { p_mock_test_id: fx.id });
    check('IV-3 fn_public_mock_shape (anon): no row for the fixture mock', !shape.error && (shape.data || []).length === 0, shape.error ? `error ${shape.error.code}` : `${(shape.data || []).length} row(s)`);

    // ---- anonymous HTTP against the local build
    const page = async (id, p, { mustBeOk = true } = {}) => {
      const r = await get(p);
      const found = leaks(r.text, markers);
      check(`${id} GET ${p} (signed out): ${mustBeOk ? '200 and ' : ''}the fixture mock is not named`, (!mustBeOk || r.status === 200) && found.length === 0,
        `status ${r.status}${r.error ? ' ' + r.error : ''}${found.length ? `, leaked ${found.length} marker(s)` : ''}`);
      return r;
    };
    await page('IV-4', '/mock-tests');
    for (const ex of exams) await page('IV-5', `/exams/${encodeURIComponent(ex.slug)}`);
    await page('IV-5', `/exams/${QA_EXAM}`, { mustBeOk: false }); // the inactive QA exam's hub: not-found or no mock
    const sm = await page('IV-6', '/sitemap.xml');
    const extraMarkers = [...markers, QA_EXAM, 'qa-fixture-run-'];
    check('IV-6 /sitemap.xml lists no QA exam / qa-fixture-run- URL', leaks(sm.text, extraMarkers).length === 0);
    if (/<sitemapindex/i.test(sm.text)) {
      for (const loc of [...sm.text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((x) => x[1])) {
        let p;
        try { p = new URL(loc).pathname; } catch { p = null; }
        if (!p) { check('IV-6 nested sitemap URL parses', false, 'unparsable <loc>'); continue; }
        const r = await page('IV-6', p);
        check(`IV-6 ${p} lists no QA exam / qa-fixture-run- URL`, leaks(r.text, extraMarkers).length === 0);
      }
    }
    await page('IV-7', '/');
    await page('IV-7', '/hi');

    console.log(`\nE2E-FIXTURE-INVISIBLE: ${passed}/${passed + failed} passed`);
    process.exit(failed ? 1 : 0);
  })().catch((e) => {
    console.log(`  FAIL  IV-0 aborted — ${String(e && e.message).slice(0, 200)}`);
    process.exit(1);
  });
}
