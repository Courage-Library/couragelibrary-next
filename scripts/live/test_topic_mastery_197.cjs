#!/usr/bin/env node
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
/**
 * TOPIC-MASTERY-197-LIVE (owner 31 Dec 2026: TOPIC-MASTERY-1 TM-1a, migration 197; docs/ops/TOPIC_MASTERY_1_STEP0.md).
 * AS THE REAL ROLES, every write inside ONE rolled-back transaction (withLiveTransaction → safeBegin). Nothing is kept.
 * Fixtures (all rolled back): 20 QA TOPIC nodes under the QA bank topic's subject (metadata.source QA_FIXTURE; two with a
 * SUBTOPIC), 12–22 QA questions per topic published through the official path (publishQaQuestions), node lessons
 * published through the official functions, one QA fixture mock on the QA exam (own cycle 2073, CYCLE_YEARS
 * TOPIC-MASTERY, inactive template) holding 3 questions of 5 topics and published; stub students on example.invalid:
 * S (the designed one), S2 (another student), H (heavy: ~3,300 answers). Their answers, attempts, vault rows, lesson
 * progress and errata reports are written as the server writes them (owner role), inside the transaction.
 *   T-1 shape: one overload, STABLE SECURITY DEFINER, search_path "", EXECUTE authenticated only; anon and service_role
 *       → 42501; every access-path index present (the owner's index check)
 *   T-2 codes: no sub → NOT_SIGNED_IN; 201 ids → TOO_MANY_TOPICS; NULL / [] → OK with no topics; a SUBJECT id, a random id
 *       and a duplicate → exactly one row (the topic)
 *   T-3 statuses and steps for S (default rules), one line per designed case: not-started (no data; covered by a mock →
 *       mocked false, not covered → null); lesson started only; 9 answers + 3 answers of an IN-PROGRESS attempt (still 9);
 *       weak (50 %); improving (60 % flat; 40 % +80); weak (60 % falling); strong (80 %); mastered (90 % / 20, all steps,
 *       subtopic lesson rolled up, ≥ 3 mock answers, revised, no overdue item); not mastered with ONE overdue Memory Lock
 *       item; not mastered with the subtopic lesson unfinished; D4 (answers older than 90 days → not-enough-data, steps
 *       kept); D3 (a question answered wrong 6× then right counts once); D7 (accepted wrong-key reports left out; an OPEN
 *       one and a TYPO one are not); revised through a drill streak only; skips are not answers; DIAGNOSTIC answers count
 *       toward accuracy but not toward practiced
 *   T-4 isolation: S2's answers on a topic never reach S (and the other way round); a student with no rows sees not-started
 *   T-5 rules: a valid TOPIC_MASTERY_RULES row (strong_from 85) moves the 80 % topic to improving with rules_source
 *       "setting"; an invalid row (weak_below ≥ strong_from), a disabled row, a string value or a missing key → the defaults
 *   T-P cost (owner: p95 < 50 ms): server-side time of fn_topic_status(20 topics) — one DO block as the student times
 *       each call with clock_timestamp (planning included) and reports it by NOTICE, so the network to CI is not measured —
 *       200 calls for S (realistic: ~200 answers, 20 topics) and 100 for H (heavy). --load=<n>: n other sessions call it
 *       nonstop at the same time (read only, random subs, 20 real topic ids). Enforced (FAIL at 50 ms) only with --load;
 *       otherwise a regression cap of 200 ms (4× the target); the numbers are always printed
 *   T-R (--pre / --local) the rollback file drops the function; the migration re-applies
 * Negative controls (--pre / --local only, each in a savepoint and undone; each must make its check FAIL):
 *   NC-1 no caller filter on practice_answers → T-4      NC-2 every answer counted (no D3) → T-3 D3
 *   NC-3 wrong-key reports not left out (no D7) → T-3 D7  NC-4 EXECUTE granted to anon → T-1
 *   NC-5 no minimum before a label → T-3 (9 answers)       NC-6 in-progress attempts counted → T-3 (9 answers)
 * Run: node scripts/live/test_topic_mastery_197.cjs --local=<port> [--pre] [--load=<n>] | --pre [--load=<n>] | [--load=<n>]
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const LOAD_ARG = process.argv.find((a) => a.startsWith('--load'));
const LOAD = LOAD_ARG ? Number(LOAD_ARG.split('=')[1] || 8) : 0;
const FULL = PRE || !!LOCAL;
const FILE = '20261231000197_topic_mastery_status.sql';
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations', FILE), 'utf8');
const RB_SQL = fs.readFileSync(path.join(ROOT, 'docs/database/rollback/197_rollback.sql'), 'utf8');
const FN = 'public.fn_topic_status(uuid[])';
const ACTOR = 'tm197-smoke@courage-library.test';
const TARGET_MS = 50;
const REGRESSION_MS = 200;

const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
require.extensions['.ts'] = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } });
  module._compile(out.outputText, filename);
};
const { lessonExample } = require(path.join(ROOT, 'lib/prompts/lesson-prompt.ts'));
const { qaTopic, publishNodeLessons, publishQaQuestions } = require(path.join(ROOT, 'scripts/live/_qa-course.cjs'));
const { qaBankTopic, qaFixtureMock, BANK_SLUG } = require(path.join(ROOT, 'scripts/live/_qa-mock.cjs'));

let ok = true;
const chk = (n, cond, info) => {
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${n}${cond ? '' : ' — ' + String(info ?? '').slice(0, 900)}`);
};
const tag = () => crypto.randomBytes(4).toString('hex');
const p = (xs, f) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil(f * s.length) - 1)] : NaN; };

function connect() {
  if (LOCAL) {
    if (!/^\d{4,5}$/.test(LOCAL)) throw new Error('--local=<port>');
    const c = new Client({ host: '127.0.0.1', port: Number(LOCAL), user: 'postgres', database: 'postgres' });
    c.on('error', () => {});
    return c;
  }
  const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
  return pgClient();
}

(async () => {
  const { withLiveTransaction, safeBegin } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
  const c = connect();
  await c.connect();
  const q = async (s, prm) => (await c.query(s, prm)).rows;
  const one = async (s, prm) => (await q(s, prm))[0];
  const ROLES = new Set(['anon', 'authenticated', 'service_role']);
  /** one statement as a role (3 round trips: set-up, the statement, tear-down — CI reaches the database over a slow link) */
  const run = async (s, prm, role = null, claims = null) => {
    if (role && !ROLES.has(role)) throw new Error(`role ${role}`);
    await c.query(['SAVEPOINT t', role ? `SET LOCAL ROLE ${role}` : '', claims ? `SELECT set_config('request.jwt.claims', ${c.escapeLiteral(JSON.stringify(claims))}, true)` : '']
      .filter(Boolean).join('; '));
    try {
      const res = await c.query(s, prm);
      await c.query(role ? 'RESET ROLE; RELEASE SAVEPOINT t' : 'RELEASE SAVEPOINT t');
      return { ok: true, rows: res.rows };
    } catch (e) {
      await c.query('ROLLBACK TO SAVEPOINT t');
      return { ok: false, code: e.code || 'ERR', msg: String(e.message || 'ERR') };
    }
  };
  const svc = (s, prm) => run(s, prm, 'service_role', { role: 'service_role' });
  const tok = (uid) => ({ sub: uid, role: 'authenticated', aal: 'aal1' });
  const status = async (uid, ids) => {
    const r = await run(`select public.fn_topic_status($1::uuid[]) r`, [ids], 'authenticated', uid ? tok(uid) : { role: 'authenticated' });
    return r.ok ? r.rows[0].r : { code: `ERR ${r.code}` };
  };
  /** a broken copy of the function (or a grant), inside a savepoint: the check must FAIL against it */
  const nc = async (name, ddl, check) => {
    await c.query('SAVEPOINT nc');
    try {
      if (FULL) await c.query(ddl); // LIVE-GATE-NO-DDL: --pre / --local only (rolled back to the savepoint)
      const caught = !(await check());
      chk(`${name} caught`, caught, 'the broken copy still passed');
    } finally {
      await c.query('ROLLBACK TO SAVEPOINT nc');
    }
  };
  const fnDef = async () => (await one(`select pg_get_functiondef($1::regprocedure) d`, [FN])).d;
  const broken = async (from, to) => {
    const d = await fnDef();
    if (!d.includes(from)) throw new Error(`negative control: "${from.slice(0, 60)}" not found in the function`);
    return d.split(from).join(to);
  };

  try {
    const [led] = await q(`select count(*)::int n from public.schema_migration_ledger where filename = $1 and status = 'APPLIED'`, [FILE]);
    if (PRE && led.n > 0) throw new Error(`--pre refused: ${FILE} is already APPLIED`);
    if (!PRE && led.n === 0) throw new Error(`${FILE} is not applied (use --pre for the pre-apply smoke)`);

    await withLiveTransaction(c, async () => {
      if (PRE) await c.query(SQL); // LIVE-GATE-NO-DDL: --pre only (the migration under test, rolled back)
      const T = tag();

      // ------------------------------------------------------------------ fixtures
      let admin = (await one(`select id::text id from auth.users where email = 'qa-admin' || chr(64) || 'courage-library.test'`))?.id;
      if (!admin && LOCAL) admin = (await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), 'qa-admin' || chr(64) || 'courage-library.test', 'authenticated', 'authenticated') returning id::text id`)).id;
      if (!admin) throw new Error('the QA admin identity is missing');
      if (LOCAL) await q(`insert into public.mistake_cognitive_types (id, name, description, remediation_guidance, default_remediation_action) values ('UNCLASSIFIED', 'Unclassified', 'local copy', 'local copy', 'REVIEW') on conflict (id) do nothing`);
      const stub = async (label) => (await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), $1, 'authenticated', 'authenticated') returning id::text id`,
        [`tm197-${label}-${T}@example.invalid`])).id;
      const S = await stub('s');
      const S2 = await stub('s2');
      const H = await stub('h');
      const EMPTY = await stub('empty');

      const bank = await qaBankTopic(q);
      const [subj] = await q(`select root_subject_id::text s from public.canonical_taxonomy_nodes where slug = $1`, [BANK_SLUG]);
      const SIZE = [12, 12, 12, 12, 12, 12, 12, 12, 22, 22, 22, 12, 12, 14, 12, 12, 12, 12, 12, 12];
      const topics = [];
      const QS = []; // QS[i][j] = { qid, vid }
      for (let i = 0; i < 20; i++) {
        topics.push(await qaTopic(q, bank, `tm197-${T}-t${i}`, `TM197 Topic ${i} ${T}`));
        const tags = [];
        for (let j = 0; j < SIZE[i]; j++) tags.push(`TM197 ${T} t${i} q${j}`);
        QS.push(await publishQaQuestions(q, topics[i], admin, tags));
      }
      const sub = async (i) => (await one(`insert into public.canonical_taxonomy_nodes (parent_id, node_type, name, slug, metadata) values ($1, 'SUBTOPIC', $2, $3, '{"source":"QA_FIXTURE"}') returning id::text id`,
        [topics[i], `TM197 Sub ${i} ${T}`, `tm197-${T}-s${i}`])).id;
      const sub8 = await sub(8);
      const sub10 = await sub(10);
      const lessonNodes = [topics[1], topics[8], sub8, topics[10], sub10, topics[15]];
      const docs = await publishNodeLessons(svc, lessonNodes.map((n) => [n, lessonExample(n)]), ACTOR);
      const DOC = Object.fromEntries(lessonNodes.map((n, k) => [n, docs[k]]));

      // the mock: 3 questions (q0..q2) of topics 2, 8, 9, 10 and 14, published
      const mock = await qaFixtureMock(q, 'TOPIC-MASTERY', { slugSuffix: `m-${T}` });
      const inMock = [2, 8, 9, 10, 14];
      const [sec] = await q(`insert into public.mock_sections (mock_test_id, subject_id, section_name, section_order, num_questions, marks_per_question, negative_mark)
          values ($1, $2, 'TM197 QA section', 1, $3, 2, 0.5) returning id::text id`, [mock.mockId, subj.s, inMock.length * 3]);
      const MQ = {}; // `${i}:${j}` → mock question id
      const slots = inMock.flatMap((i) => [0, 1, 2].map((j) => [i, j]));
      const order = slots.length;
      const mqRows = await q(`insert into public.mock_questions (mock_test_id, mock_section_id, question_version_id, question_order, marks, negative_mark)
          select $1, $2, qv, ord, 2, 0.5 from unnest($3::uuid[]) with ordinality as x(qv, ord) returning id::text id, question_order o`,
      [mock.mockId, sec.id, slots.map(([i, j]) => QS[i][j].vid)]);
      for (const r of mqRows) { const [i, j] = slots[Number(r.o) - 1]; MQ[`${i}:${j}`] = r.id; }
      await q(`update public.mock_tests set total_questions = $2, total_marks = $3 where id = $1`, [mock.mockId, order, order * 2]);
      await q(`update public.mock_tests set status = 'published', published_at = now() where id = $1`, [mock.mockId]);

      // ------------------------------------------------------------------ answers (as the server writes them)
      const PA = { u: [], qid: [], vid: [], ok: [], ago: [], mode: [], sel: [] };
      const pa = (u, i, j, correct, agoDays, mode = 'TOPIC', skip = false) => {
        PA.u.push(u); PA.qid.push(QS[i][j].qid); PA.vid.push(QS[i][j].vid); PA.ok.push(skip ? false : correct);
        PA.ago.push(agoDays * 86400 + PA.u.length); PA.mode.push(mode); PA.sel.push(skip ? null : (correct ? 'A' : 'B'));
      };
      /** one answer per question j0.., oldest first, one day apart, ending `endAgo` days ago */
      const series = (u, i, pattern, endAgo = 1, mode = 'TOPIC', j0 = 0) => pattern.forEach((x, k) => pa(u, i, j0 + k, x === 1, endAgo + (pattern.length - 1 - k), mode));
      // T1: lesson started only · T15: lesson completed, no answers
      // T2: 9 answers (q3..q11) + 3 answers of an in-progress attempt (q0..q2)
      series(S, 2, [1, 1, 1, 1, 1, 1, 1, 1, 1], 1, 'TOPIC', 3);
      series(S, 3, [1, 1, 1, 0, 0, 1, 1, 0, 0, 0]);          // 50 %, trend -20 → weak
      series(S, 4, [1, 1, 1, 0, 0, 1, 1, 1, 0, 0]);          // 60 %, trend 0 → improving
      series(S, 5, [0, 0, 0, 0, 0, 1, 1, 1, 1, 0]);          // 40 %, trend +80 → improving
      series(S, 6, [1, 1, 1, 1, 0, 1, 1, 0, 0, 0]);          // 60 %, trend -40 → weak
      series(S, 7, [1, 1, 1, 1, 0, 1, 1, 1, 1, 0]);          // 80 % → strong
      const twenty = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0]; // 90 % over 20, days 30 .. 11
      for (const i of [8, 9, 10]) series(S, i, twenty, 11);
      for (let j = 0; j < 12; j++) pa(S, 11, j, true, 100 + j); // D4: all older than 90 days
      series(S, 12, [1, 1, 1, 1, 1, 1, 1, 1, 0, 0]);         // D3: q0 right at day 10 …
      for (let k = 0; k < 6; k++) pa(S, 12, 0, false, 20 - k); // … after 6 wrong answers on q0 (days 20 .. 15)
      series(S, 13, [1, 1, 1, 1, 1, 1, 1, 1, 0, 0]);         // D7: 8 / 10 …
      for (const j of [10, 11, 12]) pa(S, 13, j, false, 15);   // … + 3 wrong answers on versions with accepted wrong-key reports
      for (const i of [16, 17]) for (let j = 0; j < 10; j++) pa(S, i, j, j < 6, 20); // all on one day (20 days ago)
      series(S, 18, [1, 1, 1, 1, 1, 1, 1, 1, 1]);             // 9 answers …
      for (const j of [9, 10, 11]) pa(S, 18, j, false, 1, 'TOPIC', true); // … + 3 skips
      series(S, 19, [1, 1, 1, 1, 1, 1, 1, 1, 0, 0], 1, 'DIAGNOSTIC');
      series(S2, 0, [1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);          // isolation: only S2 has answers on topic 0
      const realisticAnswers = PA.u.filter((u) => u === S).length;
      // H (heavy): 11 practice sets over every question of every topic, ~70 % right, spread over 120 days
      for (let set = 0; set < 11; set++) for (let i = 0; i < 20; i++) for (let j = 0; j < SIZE[i]; j++) pa(H, i, j, ((set * 7 + i * 3 + j) % 10) < 7, (set * 11 + i + j) % 120);
      await q(`insert into public.practice_answers (user_id, question_id, question_version_id, is_correct, answered_at, set_id, mode, language, selected_option_key)
          select u, qid, vid, ok, now() - make_interval(secs => ago), gen_random_uuid(), mode, 'en', sel
            from unnest($1::uuid[], $2::uuid[], $3::uuid[], $4::boolean[], $5::int[], $6::text[], $7::text[]) as x(u, qid, vid, ok, ago, mode, sel)`,
      [PA.u, PA.qid, PA.vid, PA.ok, PA.ago, PA.mode, PA.sel]);

      // attempts: S one submitted (topics 8 / 9 / 10, q0..q2 right, 2 days ago) and one in progress (topic 2); H 20 submitted
      // as the app does: the attempt starts in progress, answers are saved, submit scores them, then the attempt is submitted
      const attempt = async (u, agoDays) => (await one(`insert into public.test_attempts (user_id, mock_test_id, status, started_at)
          values ($1, $2, 'in_progress', now() - make_interval(days => $3) - interval '30 minutes') returning id::text id`, [u, mock.mockId, agoDays])).id;
      /** saves the answers of one attempt in one statement, then scores them (as submit does) in one statement */
      const answerAll = async (att, list) => {
        const ids = (await q(`insert into public.attempt_answers (attempt_id, mock_question_id, question_version_id, selected_option_key, time_spent_seconds)
            select $1, mq, qv, sel, 30 from unnest($2::uuid[], $3::uuid[], $4::text[]) as x(mq, qv, sel) returning id::text id`,
        [att, list.map(([i, j]) => MQ[`${i}:${j}`]), list.map(([i, j]) => QS[i][j].vid), list.map(([, , ok]) => (ok ? 'A' : 'B'))])).map((r) => r.id);
        await q(`update public.attempt_answers aa set is_correct = x.ok, evaluated_marks = case when x.ok then 2 else -0.5 end
            from unnest($1::uuid[], $2::boolean[]) as x(id, ok) where aa.id = x.id and aa.attempt_id = $3`, [ids, list.map(([, , ok]) => ok), att]);
      };
      const submit = (att, agoDays) => q(`update public.test_attempts set status = 'submitted', submitted_at = now() - make_interval(days => $2) where id = $1`, [att, agoDays]);
      const sAtt = await attempt(S, 2);
      await answerAll(sAtt, [8, 9, 10].flatMap((i) => [0, 1, 2].map((j) => [i, j, true])));
      await submit(sAtt, 2);
      // still in progress, but its answers already scored (a submit whose scoring ran and whose status change failed):
      // only a SUBMITTED attempt may count, whatever its answers say
      const sOpen = await attempt(S, 0);
      await answerAll(sOpen, [0, 1, 2].map((j) => [2, j, true]));
      for (let k = 0; k < 20; k++) {
        const att = await attempt(H, 3 + k * 5);
        await answerAll(att, inMock.flatMap((i) => [0, 1, 2].map((j) => [i, j, (k + i + j) % 3 !== 0])));
        await submit(att, 3 + k * 5);
      }

      // vault: topic 8 one item due in 2 days; topic 9 one item overdue (due 2 days ago); topic 16 a drill streak 10 days ago
      const vault = async (u, i, j, extra) => {
        const [r] = await q(`insert into public.user_mistake_vault (user_id, question_id, topic_id, primary_cognitive_type_id, first_mistake_at, last_mistake_at, total_mistakes_count)
            values ($1, $2, $3, 'UNCLASSIFIED', now() - interval '12 days', now() - interval '12 days', 1) returning id::text id`, [u, QS[i][j].qid, topics[i]]);
        await extra(r.id);
      };
      await vault(S, 8, 18, (id) => q(`update public.user_mistake_vault set ml_due_at = now() + interval '2 days' where id = $1`, [id]));
      await vault(S, 9, 18, (id) => q(`update public.user_mistake_vault set ml_due_at = now() - interval '2 days' where id = $1`, [id]));
      await vault(S, 16, 6, (id) => q(`update public.user_mistake_vault set consecutive_correct_in_remediation = 1, last_practiced_at = now() - interval '10 days', ml_due_at = now() + interval '3 days' where id = $1`, [id]));

      // lessons: S started T1; finished T8 + its subtopic, T10 (its subtopic only started), T15
      const prog = (u, node, st) => q(`insert into public.user_lesson_progress (user_id, document_id, language, node_id, status, completed_at)
          values ($1, $2, 'en', $3, $4, case when $4 = 'COMPLETED' then now() - interval '5 days' end)`, [u, DOC[node], node, st]);
      await prog(S, topics[1], 'READING');
      await prog(S, topics[8], 'COMPLETED');
      await prog(S, sub8, 'COMPLETED');
      await prog(S, topics[10], 'COMPLETED');
      await prog(S, sub10, 'READING');
      await prog(S, topics[15], 'COMPLETED');

      // errata: topic 13 q10 / q12 VERIFIED, q11 RESOLVED (all INCORRECT_ANSWER); topic 7 q0 an OPEN wrong-key + a VERIFIED typo
      const errata = async (i, j, issue, path) => {
        const [r] = await q(`insert into public.question_errata_reports (question_id, question_version_id, reporter_user_id, issue_type, description, status)
            values ($1, $2, $3, $4, 'TM197 QA report', 'OPEN') returning id::text id`, [QS[i][j].qid, QS[i][j].vid, S2, issue]);
        for (const st of path) await q(`update public.question_errata_reports set status = $2 where id = $1`, [r.id, st]);
      };
      await errata(13, 10, 'INCORRECT_ANSWER', ['UNDER_REVIEW', 'VERIFIED']);
      await errata(13, 11, 'INCORRECT_ANSWER', ['UNDER_REVIEW', 'VERIFIED', 'RESOLVED']);
      await errata(13, 12, 'INCORRECT_ANSWER', ['UNDER_REVIEW', 'VERIFIED']);
      await errata(7, 0, 'INCORRECT_ANSWER', []);
      await errata(7, 1, 'TYPO', ['UNDER_REVIEW', 'VERIFIED']);

      // ------------------------------------------------------------------ T-1 shape
      const shape = async () => {
        const fns = await q(`select p.prosecdef d, p.provolatile v, p.proconfig cfg, pg_get_function_identity_arguments(p.oid) a,
            has_function_privilege('anon', p.oid, 'EXECUTE') anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth,
            has_function_privilege('service_role', p.oid, 'EXECUTE') svc, has_function_privilege('public', p.oid, 'EXECUTE') pub
          from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'fn_topic_status'`);
        const calls = [];
        for (const [role, claims] of [['anon', { role: 'anon' }], ['service_role', { role: 'service_role' }]]) calls.push(await run(`select public.fn_topic_status($1::uuid[]) r`, [[topics[0]]], role, claims));
        const f = fns[0];
        return { ok: fns.length === 1 && f.a === 'p_topic_ids uuid[]' && f.d && f.v === 's' && JSON.stringify(f.cfg) === '["search_path=\\"\\""]' && f.auth && !f.anon && !f.svc && !f.pub
          && calls.every((r) => !r.ok && r.code === '42501'), info: JSON.stringify({ fns, calls: calls.map((r) => r.code || 'OK') }) };
      };
      const s1 = await shape();
      chk('T-1 one overload, STABLE SECURITY DEFINER, search_path "", EXECUTE authenticated only; anon / service_role → 42501', s1.ok, s1.info);
      const idx = await q(`select indexname from pg_indexes where schemaname = 'public' and indexname = any($1)`, [['idx_practice_answers_user_question', 'idx_practice_answers_user_time', 'idx_test_attempts_user', 'idx_attempt_answers_attempt', 'idx_umv_user_topic', 'idx_questions_topic', 'idx_question_versions_qid', 'idx_mock_questions_qversion', 'idx_qer_question']]);
      chk('T-1 every access path has its index (9 / 9)', idx.length === 9, idx.map((r) => r.indexname).join(', '));

      // ------------------------------------------------------------------ T-2 codes
      const nosub = await status(null, [topics[0]]);
      const many = await status(S, Array.from({ length: 201 }, () => crypto.randomUUID()));
      const nul = await status(S, null);
      const empty = await status(S, []);
      const mixed = await status(S, [subj.s, crypto.randomUUID(), topics[0], topics[0]]);
      chk('T-2 no sub → NOT_SIGNED_IN; 201 ids → TOO_MANY_TOPICS; NULL / [] → OK, no topics',
        nosub.code === 'NOT_SIGNED_IN' && nosub.success === false && many.code === 'TOO_MANY_TOPICS' && many.success === false
        && nul.code === 'OK' && nul.topics.length === 0 && empty.code === 'OK' && empty.topics.length === 0, JSON.stringify({ nosub, many, nul, empty }));
      chk('T-2 a SUBJECT id, a random id and a duplicate → exactly the one topic row', mixed.code === 'OK' && mixed.topics.length === 1 && mixed.topics[0].topic_id === topics[0], JSON.stringify(mixed));

      // ------------------------------------------------------------------ T-3 statuses and steps
      const byTopic = (res) => Object.fromEntries((res.topics || []).map((x) => [x.topic_id, x]));
      const at = async (u = S) => byTopic(await status(u, topics));
      const st = (r, i) => r[topics[i]] || {};
      const STEP_KEYS = ['learned', 'practiced', 'mocked', 'revised', 'mastered'];
      const steps = (r, i) => JSON.stringify(STEP_KEYS.map((k) => (st(r, i).steps || {})[k]));
      const want = (o) => JSON.stringify(STEP_KEYS.map((k) => o[k]));
      const CASES = {
        notStarted: (r) => st(r, 0).status === 'not-started' && st(r, 0).answered === 0 && st(r, 0).accuracy === null && steps(r, 0) === want({ learned: null, practiced: false, mocked: null, revised: false, mastered: false })
          && st(r, 14).status === 'not-started' && st(r, 14).steps.mocked === false,
        lessonOnly: (r) => st(r, 1).status === 'not-enough-data' && st(r, 1).steps.learned === false && st(r, 15).status === 'not-enough-data' && st(r, 15).steps.learned === true,
        nine: (r) => st(r, 2).status === 'not-enough-data' && st(r, 2).answered === 9 && st(r, 2).steps.mocked === false,
        weak50: (r) => st(r, 3).status === 'weak' && st(r, 3).accuracy === 50 && Number(st(r, 3).trend) === -20,
        improvingFlat: (r) => st(r, 4).status === 'improving' && st(r, 4).accuracy === 60 && Number(st(r, 4).trend) === 0,
        improvingRising: (r) => st(r, 5).status === 'improving' && st(r, 5).accuracy === 40 && Number(st(r, 5).trend) === 80,
        weakFalling: (r) => st(r, 6).status === 'weak' && st(r, 6).accuracy === 60 && Number(st(r, 6).trend) === -40,
        strong: (r) => st(r, 7).status === 'strong' && st(r, 7).accuracy === 80 && st(r, 7).answered === 10 && st(r, 7).steps.mocked === null,
        mastered: (r) => st(r, 8).status === 'mastered' && st(r, 8).answered === 20 && st(r, 8).accuracy === 90
          && steps(r, 8) === want({ learned: true, practiced: true, mocked: true, revised: true, mastered: true }),
        overdue: (r) => st(r, 9).status === 'strong' && st(r, 9).steps.learned === null && st(r, 9).steps.mocked === true && st(r, 9).steps.mastered === false,
        subtopic: (r) => st(r, 10).status === 'strong' && st(r, 10).steps.learned === false,
        d4: (r) => st(r, 11).status === 'not-enough-data' && st(r, 11).answered === 0 && st(r, 11).accuracy === null && st(r, 11).steps.practiced === true && st(r, 11).last_answered_at !== null,
        d3: (r) => st(r, 12).status === 'strong' && st(r, 12).answered === 10 && st(r, 12).accuracy === 80,
        d7: (r) => st(r, 13).status === 'strong' && st(r, 13).answered === 10 && st(r, 13).accuracy === 80,
        drill: (r) => st(r, 16).steps.revised === true && st(r, 17).steps.revised === false,
        skips: (r) => st(r, 18).status === 'not-enough-data' && st(r, 18).answered === 9,
        diagnostic: (r) => st(r, 19).status === 'strong' && st(r, 19).steps.practiced === false,
      };
      const LABEL = {
        notStarted: 'not-started: no data (steps null / false; mocked false only where a published mock holds the topic — D5)',
        lessonOnly: 'a lesson started only → not-enough-data, learned false; a lesson finished, no answers → learned true',
        nine: '9 answers + 3 of an in-progress attempt → not-enough-data, answered 9 (in-progress never counts); covered → mocked false',
        weak50: '50 %, trend -20 → weak', improvingFlat: '60 %, trend 0 → improving', improvingRising: '40 %, trend +80 → improving',
        weakFalling: '60 %, trend -40 → weak', strong: '80 % → strong (an OPEN wrong-key and a VERIFIED typo report do not leave answers out)',
        mastered: '90 % over 20 + lesson AND subtopic lesson finished + 3 mock answers + revised + no overdue item → mastered, all steps true',
        overdue: 'the same with ONE overdue Memory Lock item → strong (no lesson: learned null does not block)',
        subtopic: 'the same with the subtopic lesson only started → strong, learned false (subtopic rolled up)',
        d4: 'D4: answers older than 90 days → not-enough-data, answered 0, practiced kept',
        d3: 'D3: a question answered wrong 6× then right counts once → 10 answered, 80 % strong',
        d7: 'D7: 3 answers on versions with accepted wrong-key reports left out → 10 answered, 80 % strong',
        drill: 'revised through a drill streak ≥ 3 days after the first answer; none without it',
        skips: 'skips are not answers → 9 answered, not-enough-data',
        diagnostic: 'DIAGNOSTIC answers count toward accuracy (strong) but not toward practiced',
      };
      const rS = await at(S);
      chk('T-3 S gets all 20 topics', Object.keys(rS).length === 20, Object.keys(rS).length);
      const summary = (r) => JSON.stringify(topics.map((id, i) => [i, r[id]?.status, r[id]?.answered, r[id]?.accuracy, r[id]?.trend, r[id]?.steps]));
      for (const [k, f] of Object.entries(CASES)) chk(`T-3 ${LABEL[k]}`, f(rS), summary(rS));

      // ------------------------------------------------------------------ T-4 isolation
      const isolation = async () => {
        const a = await at(S);
        const b = await at(S2);
        const e = await at(EMPTY);
        return st(a, 0).status === 'not-started' && st(b, 0).status === 'strong' && st(b, 0).answered === 10 && st(b, 8).status === 'not-started'
          && Object.values(e).length === 20 && Object.values(e).every((x) => x.status === 'not-started' && x.answered === 0);
      };
      chk('T-4 S2\'s answers never reach S, S\'s never reach S2; a student with no rows sees not-started everywhere', await isolation());

      // ------------------------------------------------------------------ T-5 rules
      const DEF = { window_days: 90, min_answers: 10, trend_block: 5, weak_below: 55, strong_from: 75, mastered_from: 85, mastered_min_answers: 20, improving_delta: 10, practice_min: 10, mock_min: 3, revise_gap_days: 3 };
      const hasRow = (await one(`select count(*)::int n from public.premium_system_configs where config_key = 'TOPIC_MASTERY_RULES'`)).n > 0;
      const setRules = async (value, enabled = true) => {
        const exists = (await one(`select count(*)::int n from public.premium_system_configs where config_key = $1`, ['TOPIC_MASTERY_RULES'])).n > 0;
        if (exists) await q(`update public.premium_system_configs set config_value = $2::jsonb, is_enabled = $3, config_domain = 'GLOBAL' where config_key = $1`, ['TOPIC_MASTERY_RULES', JSON.stringify(value), enabled]);
        else await q(`insert into public.premium_system_configs (config_domain, config_key, config_value, is_enabled) values ('GLOBAL', $1, $2::jsonb, $3) on conflict (config_key) do nothing`, ['TOPIC_MASTERY_RULES', JSON.stringify(value), enabled]);
      };
      const before = await status(S, [topics[7]]);
      // before TM-1b there is no row: the defaults, exactly as documented; once the admin writes one, either source is valid
      chk('T-5 without a row: rules_source default with exactly the documented defaults', hasRow ? ['setting', 'default'].includes(before.rules_source) : before.rules_source === 'default' && Object.keys(DEF).length === Object.keys(before.rules || {}).length && Object.entries(DEF).every(([k, v]) => before.rules[k] === v), JSON.stringify(before));
      await c.query('SAVEPOINT rules');
      await setRules({ ...DEF, strong_from: 85 });
      const valid = await status(S, [topics[7]]);
      const bad = [];
      for (const [label, v, en] of [['weak_below ≥ strong_from', { ...DEF, weak_below: 80 }, true], ['disabled', { ...DEF, strong_from: 85 }, false],
        ['a string value', { ...DEF, strong_from: '85' }, true], ['a missing key', (({ mock_min, ...r }) => ({ ...r, strong_from: 85 }))(DEF), true],
        ['a value out of range', { ...DEF, strong_from: 85, window_days: 3 }, true], ['a fraction', { ...DEF, strong_from: 85.5 }, true]]) {
        await setRules(v, en);
        const r = await status(S, [topics[7]]);
        bad.push({ label, src: r.rules_source, s: r.topics?.[0]?.status });
      }
      await c.query('ROLLBACK TO SAVEPOINT rules');
      chk('T-5 a valid row (strong_from 85) → the 80 % topic is improving, rules_source setting', valid.rules_source === 'setting' && valid.rules.strong_from === 85 && valid.topics[0].status === 'improving', JSON.stringify(valid));
      chk('T-5 an invalid / disabled / string / missing-key / out-of-range / fractional row → the defaults (strong)', bad.every((b) => b.src === 'default' && b.s === 'strong'), JSON.stringify(bad));

      // ------------------------------------------------------------------ negative controls (--pre / --local)
      if (FULL) {
        await nc('NC-1 no caller filter on practice_answers → T-4', `${await broken('pa.user_id = v_uid', 'true')}`, isolation);
        await nc('NC-2 every answer counted (no D3) → T-3 D3', await broken('SELECT DISTINCT ON (w.topic_id, w.question_id) w.topic_id, w.is_correct', 'SELECT w.topic_id, w.is_correct'), async () => CASES.d3(await at(S)));
        await nc('NC-3 wrong-key reports not left out (no D7) → T-3 D7', await broken("e.issue_type = 'INCORRECT_ANSWER'", 'false'), async () => CASES.d7(await at(S)));
        await nc('NC-4 EXECUTE granted to anon → T-1', `grant execute on function ${FN} to anon`, async () => (await shape()).ok);
        await nc('NC-5 no minimum before a label → T-3 (9 answers)', await broken("WHEN s.n < r_min THEN 'not-enough-data'", "WHEN false THEN 'not-enough-data'"), async () => CASES.nine(await at(S)));
        await nc('NC-6 in-progress attempts counted → T-3 (9 answers)', await broken("ta.status IN ('submitted', 'auto_submitted', 'completed', 'evaluated')", 'true'), async () => CASES.nine(await at(S)));
      }

      // ------------------------------------------------------------------ T-P cost
      // server-side time of each call (clock_timestamp around it, planning included), n calls in ONE round trip: a DO block
      // as the student reports every call's milliseconds by NOTICE — the network between CI and the database is not measured
      const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
      if (!topics.every((id) => UUID.test(id))) throw new Error('topic ids');
      const timed = async (u, n) => {
        const xs = [];
        const onNotice = (m) => { const x = /^TM197-MS (\S+)$/.exec(m.message || ''); if (x) xs.push(Number(x[1])); };
        c.on('notice', onNotice);
        try {
          const r = await run(`DO $tm$ DECLARE t0 timestamptz; BEGIN
              FOR k IN 1..${Number(n)} LOOP
                t0 := pg_catalog.clock_timestamp();
                PERFORM public.fn_topic_status('{${topics.join(',')}}'::uuid[]);
                RAISE NOTICE 'TM197-MS %', round(extract(epoch FROM pg_catalog.clock_timestamp() - t0) * 1000, 2);
              END LOOP; END $tm$`, [], 'authenticated', tok(u));
          if (!r.ok) throw new Error(`timing: ${r.code}`);
        } finally { c.removeListener('notice', onNotice); }
        if (xs.length !== n) throw new Error(`timing: ${xs.length} of ${n} notices`);
        return xs;
      };
      const heavyAnswers = PA.u.filter((u) => u === H).length + 20 * inMock.length * 3;
      let bg = [];
      let stop = false;
      let bgCalls = 0;
      if (LOAD > 0) {
        const real = (await q(`select id::text id from public.canonical_taxonomy_nodes where node_type = 'TOPIC' and is_active order by id limit 20`)).map((r) => r.id);
        bg = Array.from({ length: LOAD }, () => (async () => {
          const b = connect();
          await b.connect();
          try {
            while (!stop) {
              await safeBegin(b, { readOnly: true }); // the shared helper (3 s lock / 60 s statement timeouts), read only
              await b.query('SET LOCAL ROLE authenticated');
              await b.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(tok(crypto.randomUUID()))]);
              for (let k = 0; k < 10 && !stop; k++) { await b.query(`select public.fn_topic_status($1::uuid[])`, [real]); bgCalls++; }
              await b.query('ROLLBACK');
            }
          } finally { await b.end().catch(() => {}); }
        })());
        await new Promise((r) => setTimeout(r, 1500)); // the background sessions are running before the first measured call
      }
      await timed(S, 5); // warm-up
      const tR = await timed(S, 200);
      const tH = await timed(H, 100);
      stop = true;
      await Promise.all(bg);
      const fmt = (xs) => `p50 ${p(xs, 0.5).toFixed(1)} ms · p95 ${p(xs, 0.95).toFixed(1)} ms · max ${Math.max(...xs).toFixed(1)} ms (n=${xs.length})`;
      console.log(`INFO T-P realistic student (${realisticAnswers} answers, 20 topics): ${fmt(tR)}${LOAD ? ` · under ${LOAD} concurrent sessions (${bgCalls} background calls)` : ''}`);
      console.log(`INFO T-P heavy student (${heavyAnswers} answers, 20 topics): ${fmt(tH)}`);
      const cap = LOAD ? TARGET_MS : REGRESSION_MS;
      chk(`T-P realistic student p95 < ${cap} ms (server-side execution time${LOAD ? `, ${LOAD} concurrent sessions` : ''})`, p(tR, 0.95) < cap, fmt(tR));
      chk(`T-P heavy student p95 < ${REGRESSION_MS} ms (regression cap)`, p(tH, 0.95) < REGRESSION_MS, fmt(tH));

      // ------------------------------------------------------------------ T-R rollback (--pre / --local)
      if (FULL) {
        await c.query('SAVEPOINT rb');
        await c.query(RB_SQL); // LIVE-GATE-NO-DDL: --pre / --local only (rolled back to the savepoint)
        const gone = (await one(`select to_regprocedure($1) r`, [FN])).r === null;
        await c.query(SQL); // LIVE-GATE-NO-DDL: --pre / --local only — re-apply (its preflight passes again once the function is gone)
        const back = (await one(`select to_regprocedure($1) r`, [FN])).r !== null;
        await c.query('ROLLBACK TO SAVEPOINT rb');
        chk('T-R the rollback file drops fn_topic_status; the migration re-applies', gone && back, JSON.stringify({ gone, back }));
      }
    });
  } catch (e) {
    chk('run', false, e.message);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(ok ? 'TOPIC-MASTERY-197-LIVE: ALL PASS' : 'TOPIC-MASTERY-197-LIVE: FAIL');
  process.exit(ok ? 0 : 1);
})();
