#!/usr/bin/env node
/**
 * LESSON-PERF-B3 live gate (owner decision 2026-11-18): the ANONYMOUS lesson access answer is cached (and only the
 * anonymous one), and a signed-in reader always gets the live per-request check.
 *
 * Against a LOCAL production build (BASE, default http://localhost:3100) and the production database. It writes ONE
 * LESSON policy row for the QA test lesson (is_test_content) with the service role (fn_access_policy_set — a write
 * OUTSIDE the app, which does not invalidate the cache), clears it again with the service role
 * (fn_access_policy_clear), and removes any leftover at the end (finally). Nothing is written through the app. It runs
 * ONLY while the paywall is OFF and the lesson has no row of its own, so no visitor sees any change (with the switch
 * off every lesson is open; the tier only goes into the page's data-access-tier attribute).
 *
 * RBAC-FIX R-A: /admin/access is an owner-only page (pricing.manage). The QA admin (Admin preset = every non-owner-only
 * key) is refused there, there is no QA owner and the owner never signs in from automation, so the OWNER'S SAVE
 * INVALIDATING THE ANONYMOUS CACHE CAN NO LONGER BE PROVEN LIVE (it was L-1 / L-3: save on /admin/access → the next
 * anonymous request follows). Its offline proof: PAY1-B3 P4-08 (scripts/test_pay1_b3.cjs) — every access-policy /
 * switch write in app/(site)/admin/access/actions.ts (setAccessPolicyAction, clearAccessPolicyAction,
 * setPaywallAction) calls revalidateTag(ACCESS_CACHE_TAG) after the write, with negative controls (a removed tag line
 * is caught), and the anonymous cache in lib/access/policy.ts carries that tag. The owner checks the signed-in save.
 *
 * Why L-2 shows the cache: anonLessonAccess (lib/access/policy.ts) caches the anonymous LESSON answer with
 * unstable_cache, key = LESSON + the paywall switch + the hashed lesson keys, tag ACCESS_CACHE_TAG, 60 s backstop.
 * L-0's two anonymous requests for the same route fill (and then read) that entry with FREE; a service-role write
 * does not touch the tag, so the next anonymous request still answers the cached FREE while the live check says PRO.
 * L-1 runs BEFORE L-0's two requests so the cached entry is seconds old when L-2 reads it (well inside the 60 s).
 *
 *   L-0 preconditions: paywall OFF, a published QA test lesson, no LESSON row for it, LESSON default FREE;
 *       anonymous page → data-access-tier FREE (twice: the second answer comes from the cache)
 *   L-1 the QA admin opens /admin/access (pricing.manage, owner-only) → 404, the policy form (#ap-kind) is absent, no
 *       error boundary / client exception; nothing is written through the app
 *   L-2 a write OUTSIDE the app (service role, no invalidation) sets the lesson to PRO → the signed-in QA student sees
 *       PRO at once (live per-request check) while the anonymous page still shows the cached FREE (anonymous = cached)
 *   L-3 the service role clears the row again (fn_access_policy_clear) → the signed-in QA student sees FREE again at
 *       once (live per-request check); the 60 s cache backstop is NOT awaited
 *   L-4 cleanup: no LESSON row for the lesson is left (also on any failure); QA-STUDENT-CLEAN: the QA student has no
 *       progress / reading-session / ARTICLE_VIEWED row for the lesson left either
 *
 * QA-STUDENT-CLEAN (owner 2026-12-13, live dispatch 49100136062): L-2 / L-3 open the lesson as the QA student, and a signed-in
 * open records READING (components/learning/master-lesson-page.tsx → fn_lesson_progress_save: user_lesson_progress +
 * lesson_reading_sessions + one ARTICLE_VIEWED event). Those rows used to stay until the live-journeys cleanup ran, and
 * CA5-COURSES-LIVE C-2 / PUBLISH-CONFIRM-LIVE Z (db shard, in parallel) count every QA-student row. Now: the QA student
 * must have NO such row for the lesson before the gate starts (else L-0 FAILS and nothing is written or deleted), and
 * `finally` deletes exactly that student's rows for that lesson in the 3 tables (also on a throw); L-4 asserts 0 left.
 * Negative controls (pure verdicts, folded into L-0 / L-4): a pre-existing row refuses the start; a leftover fails L-4.
 * WHOLE-COUNT-RACES (owner, 2026-12-27): every count here is already the gate's OWN rows (the QA student x the QA lesson).
 * The race is with live-journeys' cleanup, which deletes ALL QA-student rows in parallel and can hold their row locks:
 * the delete retries now wait 3 s / 6 s (lock_timeout is 3 s) instead of retrying at once, and L-4 prints the own-row
 * numbers start → before cleanup → end, so a failure shows whether the rows were never written, left behind or re-added.
 *
 * Usage: node scripts/live/test_lesson_perf_b3.cjs [http://localhost:3100]
 */
require('../db/safe-net.cjs'); // SAFE-NET
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { pgClient, supabaseAdmin } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { safeBegin } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
const { qaBrowserLogin, qaCookies } = require('./qa-session.cjs');

const BASE = (process.argv.find((a) => /^https?:\/\//.test(a)) || 'http://localhost:3100').replace(/\/$/, '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(BASE).hostname)) throw new Error('runs against a local build only');
const ADMIN = 'qa-admin@courage-library.test';
const STUDENT = 'qa-student@courage-library.test';
const PAGE_MS = 30000;
const ERROR_BOUNDARY = /Something went wrong|Application error: a (client|server)-side exception/i;

let ok = true;
const chk = (n, cond, info) => {
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${n}${info ? ' — ' + String(info).slice(0, 400) : ''}`);
};

// QA-STUDENT-CLEAN: the QA student's rows for ONE lesson in the three tables a signed-in open writes ($1 user, $2 lesson)
const STUDENT_ROWS_SQL = `select
    (select count(*)::int from public.user_lesson_progress where user_id = $1 and document_id = $2) progress,
    (select count(*)::int from public.lesson_reading_sessions where user_id = $1 and document_id = $2) sessions,
    (select count(*)::int from public.learning_activity_events where user_id = $1 and event_type = 'ARTICLE_VIEWED' and metadata->>'document_id' = $2::text) events`;
/** fail-closed: unread counts (null) are never "clean" */
const anyStudentRows = (r) => !r || r.progress + r.sessions + r.events > 0;
/** the gate refuses to start when the QA student already has a row for the lesson (it would not know which rows are its own) */
const refuseStart = (rows) => anyStudentRows(rows);
/** L-4: no LESSON row, paywall still off, no QA-student row for the lesson */
const cleanAfter = (after) => !after.row && after.paywallOn === false && !anyStudentRows(after.studentRows);
const Z0 = { progress: 0, sessions: 0, events: 0 };
const CONTROLS = [
  ['a pre-existing progress row refuses the start', refuseStart({ ...Z0, progress: 1 }) === true],
  ['a pre-existing ARTICLE_VIEWED event refuses the start', refuseStart({ ...Z0, events: 1 }) === true],
  ['unread counts refuse the start', refuseStart(null) === true],
  ['no row → the start is allowed', refuseStart(Z0) === false],
  ['a leftover reading session fails L-4', cleanAfter({ row: null, paywallOn: false, studentRows: { ...Z0, sessions: 1 } }) === false],
  ['a leftover progress row fails L-4', cleanAfter({ row: null, paywallOn: false, studentRows: { ...Z0, progress: 1 } }) === false],
  ['nothing left → L-4 passes', cleanAfter({ row: null, paywallOn: false, studentRows: Z0 }) === true],
];
const controlsOk = CONTROLS.every(([, ok]) => ok);
const controlsInfo = () => `${CONTROLS.filter(([, ok]) => ok).length}/${CONTROLS.length} negative controls${controlsOk ? '' : ' — BROKEN: ' + CONTROLS.filter(([, ok]) => !ok).map(([n]) => n).join('; ')}`;
const fmtRows = (r) => (r ? `progress ${r.progress}, reading sessions ${r.sessions}, ARTICLE_VIEWED ${r.events}` : 'unread');

/** QA-STUDENT-CLEAN: delete exactly the QA student's rows for the lesson in the three tables (one committed transaction) */
async function deleteStudentRows(studentId, lessonId) {
  const c = pgClient();
  await c.connect();
  try {
    await safeBegin(c);
    await c.query('delete from public.user_lesson_progress where user_id = $1 and document_id = $2', [studentId, lessonId]);
    await c.query('delete from public.lesson_reading_sessions where user_id = $1 and document_id = $2', [studentId, lessonId]);
    await c.query(`delete from public.learning_activity_events where user_id = $1 and event_type = 'ARTICLE_VIEWED' and metadata->>'document_id' = $2::text`, [studentId, lessonId]);
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await c.end().catch(() => {});
  }
}

async function readState() {
  const c = pgClient();
  await c.connect();
  try {
    await safeBegin(c, { readOnly: true });
    const sw = (await c.query('select paywall_enabled from public.access_settings where id')).rows[0];
    const [lesson] = (await c.query(`select d.id, n.hierarchy_path from public.learning_documents d join public.canonical_taxonomy_nodes n on n.id = d.node_id
        where d.document_type = 'NODE_LESSON' and d.status = 'PUBLISHED' and n.is_active and d.is_test_content order by d.updated_at desc limit 1`)).rows;
    const row = lesson ? (await c.query(`select tier from public.access_policies where item_kind = 'LESSON' and item_key = $1`, [lesson.id])).rows[0] : null;
    const def = (await c.query(`select tier from public.access_policies where item_kind = 'LESSON' and item_key = '*'`)).rows[0];
    const [stu] = (await c.query('select id from auth.users where email = $1', [STUDENT])).rows;
    const studentRows = lesson && stu ? (await c.query(STUDENT_ROWS_SQL, [stu.id, lesson.id])).rows[0] : null;
    await c.query('ROLLBACK');
    return { paywallOn: sw ? sw.paywall_enabled === true : null, lesson, row: row || null, def: def ? def.tier : null, studentId: stu ? stu.id : null, studentRows };
  } finally {
    await c.end().catch(() => {});
  }
}

const tierOf = (html) => {
  const m = html.match(/data-master-lesson=""[^>]*data-access-tier="(FREE|PRO)"/);
  return m ? m[1] : null;
};
async function anonTier(route) {
  const r = await fetch(BASE + route, { redirect: 'manual', signal: AbortSignal.timeout(PAGE_MS) });
  return { status: r.status, tier: tierOf(await r.text()) };
}
async function studentTier(route) {
  const jar = await qaCookies(STUDENT, BASE);
  const cookie = jar.map((c) => `${c.name}=${c.value}`).join('; ');
  const r = await fetch(BASE + route, { redirect: 'manual', headers: { cookie }, signal: AbortSignal.timeout(PAGE_MS) });
  return { status: r.status, tier: tierOf(await r.text()) };
}

(async () => {
  const s = await readState();
  if (s.paywallOn !== false || !s.lesson || s.row || s.def !== 'FREE') {
    // never change anything a visitor could see: refuse to run outside the safe state
    console.log(`SKIP L-0..L-4 — preconditions not met (paywall off: ${s.paywallOn === false}, QA test lesson: ${Boolean(s.lesson)}, own row: ${Boolean(s.row)}, LESSON default: ${s.def})`);
    console.log('LESSON-PERF-B3 live: VACUOUS (nothing written)');
    process.exit(s.paywallOn === true || s.row ? 1 : 0);
  }
  const id = s.lesson.id;
  if (!s.studentId || refuseStart(s.studentRows) || !controlsOk) {
    // QA-STUDENT-CLEAN: the QA student already has rows for this lesson (or the controls are broken) → refuse; delete NOTHING
    chk('L-0 preconditions: the QA student has no progress / reading-session / ARTICLE_VIEWED row for the QA lesson', false,
      `${s.studentId ? fmtRows(s.studentRows) : 'QA student missing'} — refusing to start, nothing written or deleted; ${controlsInfo()}`);
    console.log('LESSON-PERF-B3 live: FAILURES');
    process.exit(1);
  }
  const route = `/learn/${s.lesson.hierarchy_path.split('.').join('/')}`;
  const admin = supabaseAdmin();
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    // L-1 first (read-only, nothing written): the browser sign-in takes seconds, so it runs BEFORE L-0's two anonymous
    // requests — the cached FREE entry they leave is then seconds old when L-2 reads it (60 s backstop)
    // (the QA admin: MFA-elevated session cookies; no password, no captcha)
    const ctx = await browser.newContext();
    await qaBrowserLogin(ctx, ADMIN, BASE);
    const page = await ctx.newPage();
    page.setDefaultTimeout(PAGE_MS);
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(String(e.message).slice(0, 120)));
    const ar = await page.goto(BASE + '/admin/access', { waitUntil: 'load' });
    const accessHtml = await page.content();
    const formCount = await page.locator('#ap-kind').count();
    const l1 = { status: ar ? ar.status() : 0, form: formCount > 0 || /id="ap-kind"/.test(accessHtml), boundary: ERROR_BOUNDARY.test(accessHtml), errors: pageErrors.slice() };
    await ctx.close();

    const a0 = await anonTier(route);
    const a0b = await anonTier(route);
    chk('L-0 preconditions: paywall OFF, QA test lesson without its own row, LESSON default FREE, no QA-student row for it; anonymous page → FREE (twice)', controlsOk && a0.status === 200 && a0.tier === 'FREE' && a0b.tier === 'FREE', `${controlsInfo()}; ${a0.status} ${a0.tier} / ${a0b.tier}`);
    // RBAC-FIX R-A: owner-only page (pricing.manage) — the QA admin (Admin preset) is refused; the owner checks the signed-in view
    chk('L-1 the QA admin opens /admin/access (pricing.manage, owner-only) → 404, no policy form (#ap-kind), no error boundary / client exception; nothing written through the app',
      l1.status === 404 && !l1.form && !l1.boundary && l1.errors.length === 0, `${l1.status}${l1.form ? ' form present' : ''}${l1.boundary ? ' error-boundary' : ''} ${l1.errors.join(' | ')}`);

    // RBAC-FIX R-A: a write outside the app (the service role, no cache invalidation) to PRO — the owner's save on
    // /admin/access is not reachable from automation any more (see the header: PAY1-B3 P4-08 proves its invalidation)
    const { error: wErr } = await admin.rpc('fn_access_policy_set', { p_kind: 'LESSON', p_key: id, p_tier: 'PRO', p_actor_id: null, p_actor_email: 'gate:LESSON-PERF-B3' });
    const st = await studentTier(route);
    const a2 = await anonTier(route);
    chk('L-2 a write outside the app (no invalidation) sets PRO → the signed-in QA student sees PRO at once (live); the anonymous page still shows the cached FREE', !wErr && st.status === 200 && st.tier === 'PRO' && a2.status === 200 && a2.tier === 'FREE',
      `${wErr ? `write failed (${wErr.code || String(wErr.message || 'network').slice(0, 60)})` : 'written'}; student ${st.status} ${st.tier}; anonymous ${a2.status} ${a2.tier}`);

    // the row cleared again with the service role (the cache TTL is NOT awaited)
    const { error: cErr } = await admin.rpc('fn_access_policy_clear', { p_kind: 'LESSON', p_key: id, p_actor_id: null, p_actor_email: 'gate:LESSON-PERF-B3' });
    const st3 = await studentTier(route);
    chk('L-3 the service role clears the row → the signed-in QA student sees FREE again at once (live; no cache wait)', !cErr && st3.status === 200 && st3.tier === 'FREE',
      `${cErr ? `clear failed (${cErr.code || String(cErr.message || 'network').slice(0, 60)})` : 'cleared'}; student ${st3.status} ${st3.tier}`);
  } catch (e) {
    chk('L-x the gate ran to the end', false, e && e.message ? e.message.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '[id]') : e);
  } finally {
    await browser.close().catch(() => {});
    // cleanup: the lesson has no row of its own again (it had none before)
    // (retried: a dropped connection must not leave the row behind)
    for (let i = 1; i <= 3; i++) {
      try {
        const { data: left, error } = await admin.from('access_policies').select('tier').eq('item_kind', 'LESSON').eq('item_key', id).maybeSingle();
        if (error) throw error;
        if (left) { const { error: cErr } = await admin.rpc('fn_access_policy_clear', { p_kind: 'LESSON', p_key: id, p_actor_id: null, p_actor_email: 'gate:LESSON-PERF-B3' }); if (cErr) throw cErr; }
        break;
      } catch {
        if (i === 3) console.log('WARN cleanup could not reach the database — check access_policies for the QA lesson');
      }
    }
    // QA-STUDENT-CLEAN: the QA student's rows for this lesson (L-2's signed-in open) — only this student, only this lesson
    const mid = await readState().catch(() => null); // WHOLE-COUNT-RACES: own rows before the cleanup, for L-4's numbers
    for (let i = 1; i <= 3; i++) {
      if (i > 1) await new Promise((r) => setTimeout(r, (i - 1) * 3000)); // a lock held by journeys' cleanup clears first
      try { await deleteStudentRows(s.studentId, id); break; } catch {
        if (i === 3) console.log('WARN cleanup could not delete the QA-student rows for the QA lesson — L-4 reports what is left');
      }
    }
    const after = await readState();
    chk('L-4 cleanup: no LESSON row left for the QA lesson; paywall still OFF; no QA-student progress / reading-session / ARTICLE_VIEWED row left for it',
      controlsOk && cleanAfter(after), `row ${after.row ? after.row.tier : 'none'}; QA student own rows: start ${fmtRows(s.studentRows)} → before cleanup ${mid ? fmtRows(mid.studentRows) : 'unread'} → end ${fmtRows(after.studentRows)}; ${controlsInfo()}`);
  }
  console.log(`LESSON-PERF-B3 live: ${ok ? 'ALL PASS' : 'FAILURES'}`);
  process.exit(ok ? 0 : 1);
})().catch((e) => {
  console.log(`FAIL — ${String(e && e.message ? e.message : e).slice(0, 300)}`);
  process.exit(1);
});
