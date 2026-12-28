#!/usr/bin/env node
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
/**
 * MOCK-RULES2A-LIVE (owner "go" 27 Dec 2026, migration 193; docs/ops/MOCK_RULES_2_STEP0.md §10). AS THE REAL ROLES, every
 * write inside a rolled-back transaction (withLiveTransaction → safeBegin). Production keeps FREE_LIMITS_ENABLED OFF:
 * both switch states are set INSIDE the transaction only.
 * Fixtures (all rolled back): on the QA exam (qa-syllabus-test) its own cycle (year 2055, CYCLE_YEARS MOCK-RULES2A) and
 * pattern; one template per kind (SERIES, SECTIONAL, PYQ, DAILY today, DAILY another day, CA10, OTHER); two SERIES mocks
 * built from 2 QA bank questions and published (the first one an hour earlier); two SECTIONAL mocks on subject A and one
 * on subject B; two PYQ mocks; stub students on example.invalid: F (no Pro) and P (a PROMOTIONAL_PASS).
 *   M-0  production: free_limits_enabled is OFF (read before anything is changed)
 *   M-1  shape: 4 INVOKER functions EXECUTE service_role only; fn_set_free_limits_enabled SECURITY DEFINER, search_path
 *        "", EXECUTE authenticated (not anon); topic_test_starts RLS on with no client privilege; the column defaults
 *   M-2  backfill: no template without a kind, DAILY ⇔ weekday; the owner-checked ids carry their listed kind / weekday
 *   M-3  switch OFF (everyone treated as Pro), student F: SERIES 2nd mock RANKED; re-attempt PRACTICE (is_practice true);
 *        SECTIONAL same subject RANKED; PYQ 2nd RANKED; DAILY archive PRACTICE
 *   M-4  switch ON, F: SERIES 1st RANKED, 2nd REFUSED_SERIES_PRO; re-attempt REFUSED_REATTEMPT_PRO; SECTIONAL same subject
 *        REFUSED_SECTIONAL_LIMIT, other subject RANKED; PYQ 2nd REFUSED_PYQ_LIMIT; DAILY archive REFUSED_ARCHIVE_PRO;
 *        DAILY today RANKED then REFUSED_ONE_ATTEMPT; every refusal leaves NO row
 *   M-5  switch ON, P (Pro): SERIES 2nd RANKED, re-attempt PRACTICE; SECTIONAL / PYQ RANKED; DAILY archive PRACTICE; DAILY
 *        today second → REFUSED_ONE_ATTEMPT (everyone); CA10 second same day → MOCK_OCCURRENCE_ALREADY_SUBMITTED;
 *        a second in-progress attempt → ACTIVE_ATTEMPT_EXISTS
 *   M-6  the daily window (decision at a given time): 04:59 IST → archive, 05:00 and 23:59 → RANKED
 *   M-7  is_practice: set by the trigger only (a client true on a RANKED insert is stored false); an UPDATE either way →
 *        PRACTICE_LOCKED; practice rows are the ones the ranking leaves out (never RANKED)
 *   M-8  Topic Tests: ON + F: 3 starts OK, the 4th TOPIC_LIMIT (no row); the same topic again within 2 minutes is the same
 *        start (no row); OFF + F and ON + P: the 4th OK
 *   M-9  drills: ON + F: the oldest of 21 mistakes → FREE_WINDOW; the newest passes the window; OFF + F and ON + P: the
 *        oldest passes the window
 *   M-10 the switch: anon → 42501; a student and a team member (AAL2) → NOT_OWNER; the value and the FREE_LIMITS_SET audit
 *        count unchanged. --pre / --local: a stub Owner (AAL2) → changed, exactly ONE audit row (actor, old → new); the
 *        same value again → unchanged, no row; the Owner at AAL1 with the MFA rule on → NOT_OWNER, no row
 *   M-R  (--pre) the rollback file restores the trigger and drill definitions byte-exactly and drops every 193 object
 * Negative controls (--pre / --local, each in a savepoint, undone; each must make its check FAIL):
 *   NC-1 the decision without the Free limits → M-4 FAILS     NC-2 the practice lock a no-op → M-7 FAILS
 *   NC-3 the switch without the owner check → M-10 FAILS       NC-4 Topic Tests without the limit → M-8 FAILS
 *   NC-5 the drill without the window → M-9 FAILS               NC-6 the trigger never setting practice → M-3 FAILS
 * Run: node scripts/live/test_mock_rules_2a_live.cjs [--pre] | --local=<port> [--pre]
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const FULL = PRE || !!LOCAL;
const FILE = '20261227000193_mock_rules_2a.sql';
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations', FILE), 'utf8');
const RB = fs.readFileSync(path.join(ROOT, 'docs/database/rollback/193_rollback.sql'), 'utf8');
const CYCLE_YEAR = 2055; // scripts/live/_qa-mock.cjs CYCLE_YEARS 'MOCK-RULES2A'
// the owner-checked backfill (MOCK_RULES_2_STEP0.md §10.10) — the same ids as the migration
const BACKFILL = {
  '9729284b-7626-4edb-bad3-685ad911e19f': ['DAILY', 1], 'd73a28ca-f3e8-48d7-8c11-5fc94e9c42f1': ['DAILY', 2],
  '873fda83-c9d5-43c9-bce6-33446064e0b0': ['DAILY', 3], 'c72cb65f-8cee-4862-8c78-f253ba2949b9': ['DAILY', 4],
  '9b00fb48-9bf1-45e4-99bb-0b771eb56fc3': ['DAILY', 5], 'c013c49e-bcd9-4153-ad2e-9378b2dbb8ac': ['DAILY', 6],
  '1b1e66d7-edbf-43c9-8422-e56f2a00d4a2': ['DAILY', 7], '577ad1ec-3760-4840-b2d3-943704764e23': ['SERIES', null],
};

let ok = true;
// MR2A-STEP-TIME (owner 28 Dec 2026, #175): the time of each check — step id + seconds only, no data, no secrets. One
// "DIAG MR2A-TIME" line per two finished checks (the setup before the first check counts in its time); run-quiet shows the
// first 8 DIAG lines of a failed or timed-out gate in CI (R6-DIAG-1), so the slow step is visible there.
const T0 = Date.now();
let tPrev = T0;
const tBuf = [];
const flushTime = () => {
  if (!tBuf.length) return;
  const [a, b] = tBuf.splice(0, 2);
  console.log(`DIAG MR2A-TIME stepa=${a[0]} sa=${a[1]}${b ? ` stepb=${b[0]} sb=${b[1]}` : ''} total=${((Date.now() - T0) / 1000).toFixed(1)}`);
};
const stepTime = (n) => {
  const now = Date.now();
  tBuf.push([(String(n).match(/^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*/) || ['STEP'])[0], ((now - tPrev) / 1000).toFixed(1)]);
  tPrev = now;
  if (tBuf.length === 2) flushTime();
};
const chk = (n, cond, info) => {
  stepTime(n);
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${n}${cond ? '' : ' — ' + String(info ?? '').slice(0, 900)}`);
};
/** a function of the migration, as CREATE OR REPLACE text (negative controls mutate it) */
const fnText = (name) => {
  const m = new RegExp(`CREATE (OR REPLACE )?FUNCTION public\\.${name}\\(`).exec(SQL);
  if (!m) throw new Error(`fnText: ${name} not in ${FILE}`);
  const end = SQL.indexOf('\n$$;\n', m.index);
  return 'CREATE OR REPLACE FUNCTION ' + SQL.slice(m.index + m[0].length - `public.${name}(`.length, end + 4);
};
const mutate = (name, from, to) => {
  const t = fnText(name);
  if (!t.includes(from)) throw new Error(`mutate ${name}: anchor missing`);
  return t.replace(from, to);
};

async function main() {
  const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
  const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
  const AAL2 = require(path.join(ROOT, 'scripts/live/_qa-aal2-session.cjs'));
  const { assertQaExam, QA_EXAM } = require(path.join(ROOT, 'scripts/live/_qa-exam-guard.cjs'));
  const { qaBankQuestions } = require(path.join(ROOT, 'scripts/live/_qa-mock.cjs'));
  let c;
  if (LOCAL) {
    if (!/^\d{4,5}$/.test(LOCAL)) throw new Error('--local=<port>');
    c = new Client({ host: '127.0.0.1', port: Number(LOCAL), user: 'postgres', database: 'postgres' });
    c.on('error', () => {});
  } else c = pgClient();
  await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  const one = async (s, p) => (await q(s, p))[0];
  const run = async (s, p, role = null, claims = null) => {
    await c.query('SAVEPOINT t');
    try {
      if (role) await c.query(`SET LOCAL ROLE ${role}`);
      if (claims) await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
      const res = await c.query(s, p);
      if (role) await c.query('RESET ROLE');
      await c.query('RELEASE SAVEPOINT t');
      return { ok: true, rows: res.rows };
    } catch (e) {
      await c.query('ROLLBACK TO SAVEPOINT t');
      const msg = String(e.message || 'ERR');
      return { ok: false, code: e.code || 'ERR', msg, word: (/^([A-Z_]+):/.exec(msg) || [])[1] || null };
    }
  };
  const SVC = ['service_role', { role: 'service_role' }];
  const svc = (s, p) => run(s, p, ...SVC);
  /** a negative control: the replacement inside a savepoint, the check, then everything undone */
  const nc = async (ddl, check) => {
    await c.query('SAVEPOINT nc');
    try {
      if (PRE || LOCAL) await c.query(ddl); // LIVE-GATE-NO-DDL: --pre / --local only (rolled back to the savepoint)
      return await check();
    } catch (e) {
      return { ok: 'ERROR', detail: String(e.message || e) };
    } finally {
      await c.query('ROLLBACK TO SAVEPOINT nc');
    }
  };
  const aal2T = AAL2.tracker();
  const block = (fn) => withLiveTransaction(c, async () => {
    if (PRE) await c.query(SQL); // the migration under test, rolled back with the transaction
    await fn();
  });
  const tag = () => crypto.randomBytes(4).toString('hex');
  const stub = async (label) => (await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), $1, 'authenticated', 'authenticated') returning id::text id`,
    [`mr2a-${label}-${tag()}${String.fromCharCode(64)}example.invalid`])).id;
  const setSwitch = (on) => q(`update public.access_settings set free_limits_enabled = $1, paywall_enabled = false where id`, [on]);

  // ------------------------------------------------------------------ fixtures (inside the caller's transaction)
  const fixtures = async () => {
    const exam = (await one(`select id::text id from public.exams where slug = $1`, [QA_EXAM]))?.id;
    if (!exam) throw new Error('the QA exam is missing');
    await assertQaExam(q, exam);
    let admin = (await one(`select id::text id from auth.users where email = 'qa-admin' || chr(64) || 'courage-library.test'`))?.id;
    if (!admin && LOCAL) admin = (await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), 'qa-admin' || chr(64) || 'courage-library.test', 'authenticated', 'authenticated') returning id::text id`)).id;
    if (!admin) throw new Error('the QA admin identity is missing');
    const subj = await q(`select id::text id from public.canonical_taxonomy_nodes where node_type = 'SUBJECT' and is_active order by name, id limit 2`);
    if (subj.length < 2) throw new Error('two active subjects are needed');
    const day = await one(`select extract(isodow from now() at time zone 'Asia/Kolkata')::int d, (now() at time zone 'Asia/Kolkata')::time >= time '05:00' w`);
    const cycle = (await one(`insert into public.exam_cycles (exam_id, cycle_year) values ($1, $2) returning id::text id`, [exam, CYCLE_YEAR])).id;
    const pattern = (await one(`insert into public.exam_patterns (exam_cycle_id, name, duration_minutes, total_questions, total_marks) values ($1, 'MOCK-RULES2A QA pattern', 30, 1, 2) returning id::text id`, [cycle])).id;
    const tpl = async (kind, weekday = null) => (await one(`insert into public.mock_templates (exam_id, exam_cycle_id, pattern_id, title, slug, test_type, is_free, is_active, mock_kind, daily_weekday)
        values ($1, $2, $3, $4, $5, 'custom_practice', false, false, $6, $7) returning id::text id`,
    [exam, cycle, pattern, `MOCK-RULES2A ${kind} ${weekday ?? ''}`, `qa-fixture-run-mock-rules2a-${kind.toLowerCase()}${weekday ? '-' + weekday : ''}-template`, kind, weekday])).id;
    const T = { SERIES: await tpl('SERIES'), SECTIONAL: await tpl('SECTIONAL'), PYQ: await tpl('PYQ'), DAILY: await tpl('DAILY', day.d),
      ARCHIVE: await tpl('DAILY', (day.d % 7) + 1), CA10: await tpl('CA10'), OTHER: await tpl('OTHER') };
    const mock = async (t, slug, subject = null) => {
      const id = (await one(`insert into public.mock_tests (template_id, title, slug, duration_minutes, total_questions, total_marks, status)
          values ($1, $2, $3, 30, 0, 0, 'draft') returning id::text id`, [t, `MOCK-RULES2A ${slug}`, `qa-fixture-run-mock-rules2a-${slug}`])).id;
      if (subject) await q(`insert into public.mock_sections (mock_test_id, subject_id, section_name, section_order, num_questions, marks_per_question, negative_mark)
          values ($1, $2, 'MOCK-RULES2A section', 1, 1, 2, 0.5)`, [id, subject]);
      return id;
    };
    const qs = await qaBankQuestions(q, admin, 2, `MOCK-RULES2A ${tag()}`);
    const [bank] = await q(`select root_subject_id::text s from public.canonical_taxonomy_nodes where slug = 'qa-fixture-run-permanent-bank'`);
    const published = async (slug, qv, ago) => {
      const id = await mock(T.SERIES, slug);
      const sec = (await one(`insert into public.mock_sections (mock_test_id, subject_id, section_name, section_order, num_questions, marks_per_question, negative_mark)
          values ($1, $2, 'MOCK-RULES2A series section', 1, 1, 2, 0.5) returning id::text id`, [id, bank.s])).id;
      await q(`insert into public.mock_questions (mock_test_id, mock_section_id, question_version_id, question_order, marks, negative_mark) values ($1, $2, $3, 1, 2, 0.5)`, [id, sec, qv]);
      await q(`update public.mock_tests set total_questions = 1, total_marks = 2 where id = $1`, [id]);
      await q(`update public.mock_tests set status = 'published', published_at = now() - $2::interval where id = $1`, [id, ago]);
      return id;
    };
    const M = {
      S1: await published('series-1', qs[0].versionId, '1 hour'), S2: await published('series-2', qs[1].versionId, '0 minutes'),
      SA1: await mock(T.SECTIONAL, 'sec-a1', subj[0].id), SA2: await mock(T.SECTIONAL, 'sec-a2', subj[0].id), SB: await mock(T.SECTIONAL, 'sec-b', subj[1].id),
      P1: await mock(T.PYQ, 'pyq-1'), P2: await mock(T.PYQ, 'pyq-2'),
      D: await mock(T.DAILY, 'daily-today'), DA: await mock(T.ARCHIVE, 'daily-archive'), CA: await mock(T.CA10, 'ca10'), O: await mock(T.OTHER, 'other'),
    };
    const F = await stub('free');
    const P = await stub('pro');
    await q(`insert into public.user_entitlements (user_id, entitlement_type, starts_at, expires_at, is_active, source) values ($1, 'PROMOTIONAL_PASS', now() - interval '1 day', null, true, 'PROMO')`, [P]);
    return { exam, admin, subj, day, T, M, F, P, qs };
  };
  /** start an attempt as the service role (the app's insert path): { ok, id, practice, word, code } */
  const start = async (u, m, clientPractice = false) => {
    const r = await svc(`insert into public.test_attempts (user_id, mock_test_id, status, started_at, is_practice) values ($1, $2, 'in_progress', now(), $3) returning id::text id, is_practice p`, [u, m, clientPractice]);
    return r.ok ? { ok: true, id: r.rows[0].id, practice: r.rows[0].p } : { ok: false, word: r.word, code: r.code };
  };
  const submit = (id) => svc(`update public.test_attempts set status = 'submitted', submitted_at = now() where id = $1`, [id]);
  const rows = async (u, m) => (await one(`select count(*)::int n from public.test_attempts where user_id = $1 and mock_test_id = $2`, [u, m])).n;
  /** a refusal: the expected code word and no new row */
  const refused = async (u, m, word, code) => {
    const before = await rows(u, m);
    const r = await start(u, m);
    const after = await rows(u, m);
    return { ok: !r.ok && r.word === word && (!code || r.code === code) && after === before, r, before, after };
  };
  const ranked = async (u, m) => { const r = await start(u, m); return { ok: r.ok && r.practice === false, r }; };
  const practice = async (u, m) => { const r = await start(u, m); return { ok: r.ok && r.practice === true, r }; };
  const takeAndSubmit = async (u, m) => { const r = await start(u, m); if (r.ok) await submit(r.id); return r; };

  // ------------------------------------------------------------------ the cases (reused by the negative controls)
  const caseOff = async (fx) => {
    await setSwitch(false);
    const { M, F } = fx;
    const out = {};
    await takeAndSubmit(F, M.S1);
    out.series2 = await ranked(F, M.S2);
    out.reattempt = await practice(F, M.S1);
    await takeAndSubmit(F, M.SA1);
    out.sectional = await ranked(F, M.SA2);
    await takeAndSubmit(F, M.P1);
    out.pyq = await ranked(F, M.P2);
    out.archive = await practice(F, M.DA);
    return { ok: Object.values(out).every((x) => x.ok), out };
  };
  const caseOnFree = async (fx) => {
    await setSwitch(true);
    const { M, F, day } = fx;
    const out = {};
    out.series1 = await ranked(F, M.S1);
    out.series2 = await refused(F, M.S2, 'REFUSED_SERIES_PRO', '42501');
    await submit(out.series1.r.id);
    out.reattempt = await refused(F, M.S1, 'REFUSED_REATTEMPT_PRO', '42501');
    await takeAndSubmit(F, M.SA1);
    out.sectionalSame = await refused(F, M.SA2, 'REFUSED_SECTIONAL_LIMIT', '42501');
    out.sectionalOther = await ranked(F, M.SB);
    await takeAndSubmit(F, M.P1);
    out.pyq = await refused(F, M.P2, 'REFUSED_PYQ_LIMIT', '42501');
    out.archive = await refused(F, M.DA, 'REFUSED_ARCHIVE_PRO', '42501');
    if (day.w) {
      const d = await ranked(F, M.D);
      if (d.ok) await submit(d.r.id);
      out.dailyToday = d;
      out.dailyAgain = await refused(F, M.D, 'REFUSED_ONE_ATTEMPT', '23505');
    } else out.dailyBefore5 = await refused(F, M.D, 'REFUSED_ARCHIVE_PRO', '42501'); // 00:00–05:00 IST: today's paper is not open yet
    const o = await ranked(F, M.O);
    if (o.ok) await submit(o.r.id);
    out.otherAgain = await refused(F, M.O, 'REFUSED_REATTEMPT_PRO', '42501');
    return { ok: Object.values(out).every((x) => x.ok), out };
  };
  const caseOnPro = async (fx) => {
    await setSwitch(true);
    const { M, P, day } = fx;
    const out = {};
    await takeAndSubmit(P, M.S1);
    out.series2 = await ranked(P, M.S2);
    out.reattempt = await practice(P, M.S1);
    await takeAndSubmit(P, M.SA1);
    out.sectional = await ranked(P, M.SA2);
    await takeAndSubmit(P, M.P1);
    out.pyq = await ranked(P, M.P2);
    out.archive = await practice(P, M.DA);
    if (day.w) {
      await takeAndSubmit(P, M.D);
      out.dailyAgain = await refused(P, M.D, 'REFUSED_ONE_ATTEMPT', '23505');
    }
    await takeAndSubmit(P, M.CA);
    out.caAgain = await refused(P, M.CA, 'MOCK_OCCURRENCE_ALREADY_SUBMITTED', '23505');
    out.otherFirst = await ranked(P, M.O);
    out.otherActive = await refused(P, M.O, 'ACTIVE_ATTEMPT_EXISTS', '23505');
    return { ok: Object.values(out).every((x) => x.ok), out };
  };
  const caseWindow = async (fx) => {
    await setSwitch(true);
    const { M, F } = fx;
    const at = async (hhmm) => (await one(`select public.fn_mock_attempt_decision($1, $2, (((now() at time zone 'Asia/Kolkata')::date + $3::time) at time zone 'Asia/Kolkata')) d`, [F, M.D, hhmm])).d;
    const out = { '04:59': await at('04:59'), '05:00': await at('05:00'), '23:59': await at('23:59') };
    return { ok: out['04:59'] === 'REFUSED_ARCHIVE_PRO' && out['05:00'] === 'RANKED' && out['23:59'] === 'RANKED', out };
  };
  const caseLock = async (fx) => {
    await setSwitch(false);
    const { M, F } = fx;
    const first = await start(F, M.S1, true); // a client "true" on a RANKED start
    await submit(first.id);
    const again = await practice(F, M.S1);
    const upPractice = await svc(`update public.test_attempts set is_practice = false where id = $1`, [again.r.id]);
    const upRanked = await svc(`update public.test_attempts set is_practice = true where id = $1`, [first.id]);
    const out = { clientTrueStored: first.practice, again: again.ok, upPractice: upPractice.word, upRanked: upRanked.word };
    return { ok: first.ok && first.practice === false && again.ok && upPractice.word === 'PRACTICE_LOCKED' && upRanked.word === 'PRACTICE_LOCKED', out };
  };
  const topic = (u, t) => svc(`select public.fn_start_topic_test($1, $2) r`, [u, t]).then((r) => (r.ok ? r.rows[0].r : { decision: `ERR ${r.word || r.code}` }));
  const starts = async (u) => (await one(`select count(*)::int n from public.topic_test_starts where user_id = $1`, [u])).n;
  const caseTopics = async (fx) => {
    const { F, P } = fx;
    const ts = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    await setSwitch(true);
    const on = [];
    for (const t of ts.slice(0, 3)) on.push(await topic(F, t));
    const repeat = await topic(F, ts[2]);
    const fourth = await topic(F, ts[3]);
    const onRows = await starts(F);
    const pro = [];
    for (const t of ts) pro.push(await topic(P, t));
    await setSwitch(false);
    const offFourth = await topic(F, ts[3]);
    const out = { on: on.map((x) => `${x.decision}/${x.used}`), repeat, fourth, onRows, pro: pro.map((x) => x.decision), offFourth: offFourth.decision };
    return { ok: on.every((x, i) => x.decision === 'OK' && x.used === i + 1) && repeat.decision === 'OK' && repeat.repeat === true
      && fourth.decision === 'TOPIC_LIMIT' && onRows === 3 && pro.every((x) => x.decision === 'OK') && offFourth.decision === 'OK', out };
  };
  const caseDrill = async (fx) => {
    const { F, P } = fx;
    if (LOCAL) await q(`insert into public.mistake_cognitive_types (id, name, description, remediation_guidance, default_remediation_action) values ('UNCLASSIFIED', 'Unclassified', 'local copy', 'local copy', 'REVIEW') on conflict (id) do nothing`);
    const bank21 = await qaBankQuestions(q, fx.admin, 21, `MOCK-RULES2A drill ${tag()}`); // one mistake per question (uq_user_question_mistake)
    const vault = async (u) => {
      const ids = [];
      for (let i = 0; i < 21; i++) ids.push((await one(`insert into public.user_mistake_vault (user_id, question_id, last_mistake_at) values ($1, $2, now() - ($3 || ' days')::interval) returning id::text id`, [u, bank21[i].questionId, String(21 - i)])).id);
      return ids; // ids[0] the oldest, ids[20] the newest
    };
    const vf = await vault(F);
    const vp = await vault(P);
    const drill = async (u, id) => {
      const r = await run(`select public.fn_generate_mistake_drill(array[$1::uuid]) r`, [id], 'authenticated', { sub: u, role: 'authenticated', aal: 'aal1' });
      return r.ok ? r.rows[0].r.code || 'OK' : `ERR ${r.code}`;
    };
    await setSwitch(true);
    const out = { onOldest: await drill(F, vf[0]), onNewest: await drill(F, vf[20]), proOldest: await drill(P, vp[0]) };
    await setSwitch(false);
    out.offOldest = await drill(F, vf[0]);
    const passes = (x) => x !== 'FREE_WINDOW' && !String(x).startsWith('ERR');
    return { ok: out.onOldest === 'FREE_WINDOW' && passes(out.onNewest) && passes(out.proOldest) && passes(out.offOldest), out };
  };
  const audits = async () => (await one(`select count(*)::int n from public.admin_audit_logs where action_type = 'FREE_LIMITS_SET'`)).n;
  const switchVal = async () => (await one(`select free_limits_enabled v from public.access_settings where id`)).v;
  const setAs = async (uid, on, aal = 'aal2') => {
    const claims = aal === 'aal2' ? await aal2T.claims(c, { sub: uid, role: 'authenticated' }) : { sub: uid, role: 'authenticated', aal };
    const r = await run(`select public.fn_set_free_limits_enabled($1) r`, [on], 'authenticated', claims);
    return r.ok ? r.rows[0].r : { word: r.word, code: r.code };
  };
  const anyRole = async () => {
    const [r] = await q(`select id::text id from public.team_roles where archived_at is null order by key limit 1`);
    if (r) return r.id;
    return (await one(`insert into public.team_roles (key, name) values ('mr2a_gate_' || substr(md5(random()::text), 1, 8), 'MOCK-RULES2A gate role') returning id::text id`)).id;
  };
  const caseNonOwner = async (fx) => {
    await setSwitch(false);
    const a0 = await audits();
    const anon = await run(`select public.fn_set_free_limits_enabled(true) r`, [], 'anon', { role: 'anon' });
    const student = await setAs(fx.F, true, 'aal1');
    const member = await stub('member');
    await q(`insert into public.team_members (user_id, role_id) values ($1, $2)`, [member, await anyRole()]);
    const team = await setAs(member, true);
    const out = { anon: anon.ok ? 'ALLOWED' : anon.code, student: student.word || 'ALLOWED', team: team.word || 'ALLOWED', value: await switchVal(), audits: (await audits()) - a0 };
    return { ok: !anon.ok && anon.code === '42501' && out.student === 'NOT_OWNER' && out.team === 'NOT_OWNER' && out.value === false && out.audits === 0, out };
  };

  try {
    const [led] = await q(`select count(*)::int n from public.schema_migration_ledger where filename = $1 and status = 'APPLIED'`, [FILE]);
    if (PRE && led.n > 0) throw new Error(`--pre refused: ${FILE} is already APPLIED`);
    if (!PRE && led.n === 0) throw new Error(`${FILE} is not applied (use --pre for the pre-apply run)`);
    const aal2Before = await AAL2.snapshot(c);

    // ---------- M-0 production stays OFF (before any change)
    if (!PRE) {
      const v = await one(`select free_limits_enabled v from public.access_settings where id`);
      chk('M-0 FREE_LIMITS_ENABLED is OFF in the database (production stays OFF; both states are tested inside rolled-back transactions)', v && v.v === false, JSON.stringify(v));
    }

    // ---------- M-R (--pre) the rollback round trip
    if (PRE) {
      await withLiveTransaction(c, async () => {
        const defs = async () => one(`select md5(pg_get_functiondef('public.trg_enforce_mock_attempt_lifecycle()'::regprocedure)) t,
            md5(pg_get_functiondef('public.fn_generate_mistake_drill(uuid[],uuid,text)'::regprocedure)) d`);
        const before = await defs();
        await c.query(SQL);
        await c.query(RB);
        const after = await defs();
        const left = await one(`select (select count(*)::int from information_schema.columns where table_schema = 'public' and column_name in ('mock_kind', 'daily_weekday', 'is_practice', 'free_limits_enabled')) cols,
            (select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname in ('fn_free_limited', 'fn_mock_attempt_decision', 'fn_mock_attempt_decisions', 'fn_start_topic_test', 'fn_set_free_limits_enabled', 'fn_test_attempts_practice_lock')) fns,
            to_regclass('public.topic_test_starts') is null tbl`);
        chk('M-R (--pre) the rollback restores the trigger and drill definitions byte-exactly and drops every 193 column, function and the table',
          before.t === after.t && before.d === after.d && left.cols === 0 && left.fns === 0 && left.tbl === true, JSON.stringify({ before, after, left }));
      });
    }

    // ---------- M-1 / M-2 shape and backfill
    await block(async () => {
      const fns = await q(`select p.proname n, p.prosecdef d, p.proconfig cfg,
          has_function_privilege('anon', p.oid, 'EXECUTE') anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth,
          has_function_privilege('service_role', p.oid, 'EXECUTE') svc
        from pg_proc p where p.pronamespace = 'public'::regnamespace
          and p.proname in ('fn_free_limited', 'fn_mock_attempt_decision', 'fn_mock_attempt_decisions', 'fn_start_topic_test', 'fn_set_free_limits_enabled') order by 1`);
      const inv = fns.filter((f) => f.n !== 'fn_set_free_limits_enabled');
      const set = fns.find((f) => f.n === 'fn_set_free_limits_enabled');
      const tbl = await one(`select c.relrowsecurity rls, has_table_privilege('anon', c.oid, 'SELECT') a_sel, has_table_privilege('authenticated', c.oid, 'SELECT') u_sel,
          has_table_privilege('authenticated', c.oid, 'INSERT') u_ins, (select count(*)::int from pg_policy where polrelid = c.oid) pols from pg_class c where c.oid = 'public.topic_test_starts'::regclass`);
      const cols = await q(`select table_name t, column_name n, is_nullable nul, column_default def from information_schema.columns
          where table_schema = 'public' and column_name in ('mock_kind', 'daily_weekday', 'is_practice', 'free_limits_enabled') order by 1, 2`);
      const colOk = (t, n, nul, def) => cols.some((x) => x.t === t && x.n === n && x.nul === nul && (def === null ? x.def === null : String(x.def) === def));
      chk('M-1 four INVOKER functions EXECUTE service_role only; fn_set_free_limits_enabled SECURITY DEFINER, search_path "", EXECUTE authenticated (not anon); topic_test_starts RLS on, no policy, no client privilege; columns as designed',
        inv.length === 4 && inv.every((f) => !f.d && f.svc && !f.auth && !f.anon && JSON.stringify(f.cfg) === '["search_path=\\"\\""]')
        && set && set.d && set.auth && !set.anon && JSON.stringify(set.cfg) === '["search_path=\\"\\""]'
        && tbl.rls && !tbl.a_sel && !tbl.u_sel && !tbl.u_ins && tbl.pols === 0
        && colOk('mock_templates', 'mock_kind', 'NO', "'OTHER'::text") /* temporary default, owner option 1 (28 Dec) */ && colOk('mock_templates', 'daily_weekday', 'YES', null)
        && colOk('test_attempts', 'is_practice', 'NO', 'false') && colOk('access_settings', 'free_limits_enabled', 'NO', 'false'),
      JSON.stringify({ fns, tbl, cols }));
      const tpls = await q(`select id::text id, mock_kind k, daily_weekday w from public.mock_templates`);
      const listed = tpls.filter((t) => BACKFILL[t.id]);
      chk(`M-2 every template has a kind, DAILY ⇔ weekday (${tpls.length}); the owner-checked ids present carry their listed kind / weekday (${listed.length})`,
        tpls.every((t) => t.k && ((t.k === 'DAILY') === (t.w !== null)))
        && listed.every((t) => BACKFILL[t.id][0] === t.k && BACKFILL[t.id][1] === t.w) && (LOCAL || PRE || listed.length > 0 || tpls.length === 0),
      JSON.stringify(tpls.filter((t) => !t.k || (BACKFILL[t.id] && (BACKFILL[t.id][0] !== t.k || BACKFILL[t.id][1] !== t.w)))));
    });

    // ---------- M-3 .. M-10 (one transaction each; negative controls inside it)
    const cases = [
      ['M-3 switch OFF, Free student: SERIES 2nd RANKED, re-attempt PRACTICE, SECTIONAL same subject RANKED, PYQ 2nd RANKED, DAILY archive PRACTICE', caseOff,
        ['NC-6 the trigger never setting practice → M-3 FAILS', () => mutate('trg_enforce_mock_attempt_lifecycle', `NEW.is_practice := (v_decision = 'PRACTICE');`, 'NULL;')]],
      ['M-4 switch ON, Free student: SERIES 2nd REFUSED_SERIES_PRO, re-attempt REFUSED_REATTEMPT_PRO, SECTIONAL same subject REFUSED_SECTIONAL_LIMIT (other subject RANKED), PYQ 2nd REFUSED_PYQ_LIMIT, DAILY archive REFUSED_ARCHIVE_PRO, DAILY today once; no row on any refusal', caseOnFree,
        ['NC-1 the decision without the Free limits → M-4 FAILS', () => mutate('fn_mock_attempt_decision', 'v_limited := public.fn_free_limited(p_user);', 'v_limited := false;')]],
      ['M-5 switch ON, Pro student: SERIES 2nd RANKED, re-attempt PRACTICE, SECTIONAL / PYQ RANKED, DAILY archive PRACTICE; DAILY today and CA10 once a day; one in-progress attempt', caseOnPro, null],
      ['M-6 the daily window: 04:59 IST → archive (REFUSED_ARCHIVE_PRO for a Free student), 05:00 and 23:59 → RANKED', caseWindow, null],
      ['M-7 is_practice: a client "true" on a RANKED start is stored false; UPDATE either way → PRACTICE_LOCKED', caseLock,
        ['NC-2 the practice lock a no-op → M-7 FAILS', () => mutate('fn_test_attempts_practice_lock', 'IF NEW.is_practice IS DISTINCT FROM OLD.is_practice THEN', 'IF false THEN')]],
      ['M-8 Topic Tests: ON + Free 3 OK, the 4th TOPIC_LIMIT (no row), a reload within 2 minutes is the same start; OFF + Free and ON + Pro: the 4th OK', caseTopics,
        ['NC-4 Topic Tests without the limit → M-8 FAILS', () => mutate('fn_start_topic_test', 'IF v_limited AND v_used >= 3 THEN', 'IF false THEN')]],
      ['M-9 drills: ON + Free: the oldest of 21 mistakes → FREE_WINDOW, the newest passes; OFF + Free and ON + Pro: the oldest passes', caseDrill,
        ['NC-5 the drill without the window → M-9 FAILS', () => mutate('fn_generate_mistake_drill', 'IF public.fn_free_limited(v_user_id) AND EXISTS (', 'IF false AND EXISTS (')]],
      ['M-10 the switch: anon → 42501; a student and a team member (AAL2) → NOT_OWNER; value and FREE_LIMITS_SET audit count unchanged', caseNonOwner,
        ['NC-3 the switch without the owner check → M-10 FAILS', () => mutate('fn_set_free_limits_enabled', 'IF NOT public.fn_is_owner() THEN', 'IF false THEN')]],
    ];
    for (const [name, fn, ncDef] of cases) {
      await block(async () => {
        const fx = await fixtures();
        await c.query('SAVEPOINT mcase');
        const r = await fn(fx);
        await c.query('ROLLBACK TO SAVEPOINT mcase');
        chk(name, r.ok, JSON.stringify(r.out));
        if (ncDef && FULL) {
          const n = await nc(ncDef[1](), () => fn(fx));
          chk(ncDef[0], n.ok === false, JSON.stringify(n));
        }
      });
    }

    // ---------- M-10b (--pre / --local) the Owner: one audit row per change
    if (FULL) {
      await block(async () => {
        await setSwitch(false);
        const o = await stub('owner');
        const [cur] = await q(`select user_id::text u from public.team_owner`);
        if (PRE || LOCAL) await q(`alter table public.team_owner disable trigger trg_team_owner_guard`); // LIVE-GATE-NO-DDL: --pre / --local only
        if (cur) await q(`delete from public.team_owner where user_id = $1`, [cur.u]);
        await q(`insert into public.team_owner (user_id) values ($1)`, [o]);
        if (PRE || LOCAL) await q(`alter table public.team_owner enable trigger trg_team_owner_guard`); // LIVE-GATE-NO-DDL: --pre / --local only
        await q(`insert into public.security_settings (id, admin_mfa_required) values (true, true) on conflict (id) do update set admin_mfa_required = true`);
        const a0 = await audits();
        const on = await setAs(o, true);
        const a1 = await audits();
        const row = await one(`select actor_id::text a, old_value o, new_value n from public.admin_audit_logs where action_type = 'FREE_LIMITS_SET' order by created_at desc, id desc limit 1`);
        const same = await setAs(o, true);
        const a2 = await audits();
        const aal1 = await setAs(o, false, 'aal1');
        const a3 = await audits();
        const v = await switchVal();
        chk('M-10b (--pre / --local) the Owner (AAL2): changed + exactly ONE FREE_LIMITS_SET row (actor, false → true); the same value again: unchanged, no row; the Owner at AAL1 (MFA rule on) → NOT_OWNER, no row',
          on.changed === true && a1 - a0 === 1 && row && row.a === o && row.o.free_limits_enabled === false && row.n.free_limits_enabled === true
          && same.changed === false && a2 === a1 && aal1.word === 'NOT_OWNER' && a3 === a2 && v === true, JSON.stringify({ on, d1: a1 - a0, row, same, aal1, a3: a3 - a2, v }));
      });
    }

    // ---------- M-OFF production stays OFF (after every rolled-back switch change; the column is gone again after a --pre run)
    if (!PRE) {
      const v = await one(`select free_limits_enabled v from public.access_settings where id`);
      chk('M-OFF FREE_LIMITS_ENABLED is OFF again after the run (every switch change of this gate was rolled back)', v && v.v === false, JSON.stringify(v));
    }

    const aal2Left = await AAL2.afterRun(c, aal2Before, aal2T, { exact: Boolean(LOCAL) });
    chk('AAL2-FIXTURE every fixture session / factor of this run is gone; the QA accounts\' factor count unchanged', aal2Left === null, aal2Left);
  } finally {
    await c.end().catch(() => {});
  }
  flushTime();
  console.log(ok ? 'MOCK-RULES2A-LIVE: ALL PASS' : 'MOCK-RULES2A-LIVE: FAIL');
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.log(`MOCK-RULES2A-LIVE: ERROR ${String(e.message || e).slice(0, 400)}`);
  process.exit(1);
});
