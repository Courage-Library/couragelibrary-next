#!/usr/bin/env node
/**
 * SEC-HARDEN-167-LIVE (migration 167 SECURITY-HARDENING; owner decisions 1-5, 2026-12-10) — ONE rolled-back transaction.
 * Fixtures (all rolled back): an ACTIVE copy of the QA exam (qa-syllabus-test) and a NON-internal QA_FIXTURE topic T
 * (qaTopic, under a non-internal subject); QA questions published through the official path: V = on T + the active
 * exam (student-visible), I = on T + the inactive QA exam, B = on the internal QA bank topic (166) + the QA exam;
 * a QA fixture mock (gate key SEC-HARDEN-167, cycle year 2054); a synthetic student acts (Memory Lock must be open to a
 * signed-in student — the paywall switch off, as FLAGS-LIVE FL-1 also assumes — else ML-1 shows PRO_REQUIRED).
 *   SH-0  (--pre) refuses when 167 is in the ledger; the migration applies (its preflight pins hold) and the rollback
 *         restores the 6 definitions (prosrc md5 = the preflight pins), the grants, the policies, removes the flag and
 *         drops the 3 helpers (in an undone savepoint)
 *   SH-0b catalog: the 3 helpers INVOKER + service_role only (authenticated → 42501); the 6 replaced functions keep
 *         DEFINER, search_path and grants; prosrc md5 = the after-pins of the migration
 *   SH-1  helpers: V visible; I (inactive exam) and B (internal topic) not; encountered via an own practice answer and
 *         via an answer in an own mock attempt; another user's answer does not count; servable ids keep order + filter
 *   BT-1  a battle room on the internal bank topic is refused ("This battle topic is not available"), nothing written
 *   BT-2  a battle room on T draws ONLY the 3 visible questions (I on the same topic never drawn)
 *   BT-3  both battle pools (topic + global) carry the visibility filter in the live definition
 *   PR-1  fn_check_practice_answer: B and I → NOT_FOUND with no key / explanation; V → success
 *   ML-1  fn_memory_lock_add: B → NOT_FOUND, an unseen V2 → NOT_ENCOUNTERED (nothing written); after a practice answer
 *         V → ADDED; fn_memory_lock_answer on V → CHECKED; with the practice answer removed → NOT_ENCOUNTERED (no key)
 *   HI-1  fn_public_hindi_question_count (as anon): +1 for a Hindi V, +0 for a Hindi B
 *   MP-1  fn_mock_test_published: a published fixture mock with an ACTIVE template and a qa-fixture-run- slug → false;
 *         slug renamed → true; template inactive → false
 *   QF-1  the QA flag: app_metadata.qa_fixture_access = true on exactly the 3 QA identities; an audit row
 *         QA_FIXTURE_ACCESS_GRANT exists
 *   RD-1  anon: SELECT on questions / question_sources / exam_question_mappings → 42501; authenticated keeps questions;
 *         no anon-applicable policy on an anon-readable table references public.questions
 *   RD-2  anon and a student read no internal canonical node (bank topic) but do read T; topics: the same where a row
 *         exists; the policy quals are the 167 ones
 * Negative controls (each in an undone savepoint; each must make its check FAIL):
 *   NC-1 fn_question_student_visible without the exam / internal filters → PR-1 FAILS
 *   NC-2 fn_question_encountered → true → ML-1 (unseen V2) FAILS
 *   NC-3 the internal-topic refusal removed from the battle function → BT-1 FAILS
 *   NC-4 fn_mock_test_published = the 146 definition (from the rollback) → MP-1 FAILS
 *   NC-5 the canonical node policy without "is_internal = false" → RD-2 FAILS
 *   NC-6 anon SELECT on questions re-granted → RD-1 FAILS
 * Run: node scripts/live/test_security_hardening_167_live.cjs [--pre] | --local=<port> [--pre]
 *   --pre   167 is not applied yet: the transaction first runs the migration (refused if 167 is in the ledger)
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
const { qaTopic, publishQaQuestion } = require(path.join(ROOT, 'scripts/live/_qa-course.cjs'));
const { CYCLE_YEARS, qaBankTopic, qaBankQuestions, qaFixtureMockWithQuestions } = require(path.join(ROOT, 'scripts/live/_qa-mock.cjs'));

const GATE = 'SEC-HARDEN-167';
const MIGRATION = '20261210000167_security_hardening.sql';
const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations', MIGRATION), 'utf8');
const RB = fs.readFileSync(path.join(ROOT, 'docs/database/rollback/167_rollback.sql'), 'utf8');
const SIGS = {
  battle: 'public.fn_find_or_create_battle_room(uuid,boolean,text)',
  mlAdd: 'public.fn_memory_lock_add(uuid)',
  mlAnswer: 'public.fn_memory_lock_answer(uuid,text,integer,uuid)',
  practice: 'public.fn_check_practice_answer(uuid,text,integer,uuid,text)',
  hindi: 'public.fn_public_hindi_question_count()',
  published: 'public.fn_mock_test_published(uuid)',
};
const HELPERS = ['public.fn_question_student_visible(uuid)', 'public.fn_question_encountered(uuid,uuid)', 'public.fn_memory_lock_servable_ids(uuid,uuid[])'];
// the md5(prosrc) pins: before = the preflight ($pre$), after = the proof ($proof$)
const pinsOf = (block) => {
  const out = {};
  for (const [k, sig] of Object.entries(SIGS)) {
    const m = block.match(new RegExp(`'${sig.replace(/[()[\].]/g, '\\$&')}'::regprocedure\\)\\) <> '([0-9a-f]{32})'`));
    out[k] = m && m[1];
  }
  return out;
};
const BEFORE = pinsOf(SQL.slice(SQL.indexOf('DO $pre$'), SQL.indexOf('$pre$;')));
const AFTER = pinsOf(SQL.slice(SQL.indexOf('DO $proof$')));
// the 146 fn_mock_test_published, as the rollback restores it (NC-4)
const PUBLISHED_146 = (() => {
  const i = RB.indexOf('CREATE OR REPLACE FUNCTION public.fn_mock_test_published(');
  return RB.slice(i, RB.indexOf('$$;', i) + 3);
})();
const NODE_POLICY = 'Public candidates can view active canonical taxonomy nodes';

let ok = true;
let n = 0;
const chk = (name, cond, info) => {
  n++;
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' — ' + String(info ?? '').slice(0, 600)}`);
};
function client() {
  if (!LOCAL) return pgClient();
  if (!/^\d{4,5}$/.test(LOCAL)) throw new Error('--local=<port>');
  const c = new Client({ host: '127.0.0.1', port: Number(LOCAL), user: 'postgres', database: 'postgres' });
  c.on('error', () => {});
  return c;
}

(async () => {
  const c = client();
  await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  const one = async (s, p) => (await q(s, p))[0];
  let sp = 0;
  const inSp = async (fn, { undo = false } = {}) => {
    const name = `s${++sp}`;
    await c.query(`SAVEPOINT ${name}`);
    try {
      const v = await fn();
      await c.query(undo ? `ROLLBACK TO SAVEPOINT ${name}` : `RELEASE SAVEPOINT ${name}`);
      return { ok: true, v };
    } catch (e) {
      await c.query(`ROLLBACK TO SAVEPOINT ${name}`);
      return { ok: false, code: e.code, msg: String(e.message) };
    }
  };
  /** run SQL as a role with JWT claims; the rows (or { ok:false, code }) — role + claims reset either way */
  const as = async (role, claims, s, p) => inSp(async () => {
    await c.query(`SET LOCAL ROLE ${role}`);
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    const r = await c.query(s, p);
    await c.query('RESET ROLE');
    await c.query(`select set_config('request.jwt.claims', '', true)`);
    return r.rows;
  });
  const ANON = ['anon', { role: 'anon' }];
  const redefine = async (sig, edits) => {
    let d = (await one(`select pg_get_functiondef($1::regprocedure) d`, [sig])).d;
    for (const [a, b] of edits) {
      if (!d.includes(a)) throw new Error(`negative control did not change ${sig}: ${a.slice(0, 60)}`);
      d = d.split(a).join(b);
    }
    await c.query(d);
  };
  const prosrcMd5 = async () => Object.fromEntries(await Promise.all(Object.entries(SIGS).map(async ([k, sig]) => [k, (await one(`select md5(prosrc) m from pg_proc where oid = $1::regprocedure`, [sig])).m])));

  try {
    await withLiveTransaction(c, async () => {
      const inLedger = (await one(`select exists (select 1 from public.schema_migration_ledger where filename = $1) a`, [MIGRATION])).a;
      const present = (await one(`select to_regprocedure('public.fn_question_student_visible(uuid)') is not null p`)).p;
      if (PRE && (inLedger || present)) throw Object.assign(new Error('--pre but 167 is in the ledger / applied — run without --pre'), { code: 'PRE_BUT_APPLIED' });
      if (!PRE && !present) {
        chk('SH-0 migration 167 present', false, '167 not applied — run with --pre');
        return;
      }
      if (!CYCLE_YEARS[GATE]) {
        chk(`SH-0 gate key ${GATE} in scripts/live/_qa-mock.cjs CYCLE_YEARS`, false, `add '${GATE}': 2054 to CYCLE_YEARS (the fixture mock needs its own cycle year)`);
        return;
      }

      // ---------- SH-0 (--pre): apply, then the rollback restores (undone)
      if (PRE) {
        const live = await prosrcMd5();
        const applied = await inSp(() => c.query(SQL));
        if (!applied.ok) {
          chk('SH-0 the migration applies (preflight pins = the live definitions)', false, `${applied.code} ${applied.msg} · live ${JSON.stringify(live)} · pinned ${JSON.stringify(BEFORE)}`);
          return;
        }
        const rb = await inSp(async () => {
          await c.query(RB);
          const left = (await one(`select count(*)::int n from unnest($1::text[]) f where to_regprocedure(f) is not null`, [HELPERS])).n;
          const anonQ = (await one(`select has_table_privilege('anon', 'public.questions', 'SELECT') a`)).a;
          const flag = (await one(`select count(*)::int n from auth.users where raw_app_meta_data ? 'qa_fixture_access'`)).n;
          const qual = (await one(`select qual from pg_policies where schemaname = 'public' and tablename = 'canonical_taxonomy_nodes' and policyname = $1`, [NODE_POLICY])).qual;
          return { md5: await prosrcMd5(), left, anonQ, flag, qual };
        }, { undo: true });
        chk('SH-0 (--pre) the migration applies; the rollback restores the 6 definitions (prosrc = the preflight pins), anon SELECT, the node policy, removes the flag, drops the 3 helpers',
          rb.ok && Object.keys(SIGS).every((k) => rb.v.md5[k] === BEFORE[k] && live[k] === BEFORE[k]) && rb.v.left === 0 && rb.v.anonQ === true && rb.v.flag === 0 && rb.v.qual === '(is_active = true)',
          JSON.stringify({ live, rb }));
      }

      // ---------- SH-0b catalog
      const g = await q(`select f, (select prosecdef from pg_proc where oid = f::regprocedure) d, has_function_privilege('anon', f, 'EXECUTE') a,
          has_function_privilege('authenticated', f, 'EXECUTE') u, has_function_privilege('service_role', f, 'EXECUTE') s,
          (select array_to_string(proconfig, ',') from pg_proc where oid = f::regprocedure) cfg from unnest($1::text[]) f`, [[...HELPERS, ...Object.values(SIGS)]]);
      const G = Object.fromEntries(g.map((r) => [r.f, r]));
      const md5Now = await prosrcMd5();
      const authHelper = await as('authenticated', { role: 'authenticated', sub: crypto.randomUUID() }, `select public.fn_question_student_visible(gen_random_uuid()) r`);
      chk('SH-0b helpers INVOKER + service_role only (authenticated → 42501); the 6 functions DEFINER, anon only on hindi / published, authenticated on all; prosrc = the after-pins',
        HELPERS.every((f) => G[f].d === false && !G[f].a && !G[f].u && G[f].s) && !authHelper.ok && authHelper.code === '42501'
          && Object.values(SIGS).every((f) => G[f].d === true && G[f].u)
          && G[SIGS.hindi].a && G[SIGS.published].a && !G[SIGS.battle].a && !G[SIGS.mlAdd].a && !G[SIGS.mlAnswer].a && !G[SIGS.practice].a
          && Object.keys(SIGS).every((k) => md5Now[k] === AFTER[k]),
        JSON.stringify({ g, md5Now, AFTER, authHelper: authHelper.code }));

      // ---------- fixtures
      const admin = (await one(`select id::text id from auth.users where email = 'qa-admin@courage-library.test'`))?.id;
      if (!admin) throw new Error('the QA admin identity is missing');
      // a synthetic student (rolled back), NOT the permanent QA student: the Memory Lock / practice RPCs hold per-user advisory
      // locks to the end of the transaction, which would make FLAGS-LIVE / PAY1-* (other jobs) wait on the QA student
      const student = (await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), 'sh167-student-' || substr(md5(random()::text), 1, 8) || '@courage-library.test', 'authenticated', 'authenticated') returning id::text id`)).id;
      const STUDENT = ['authenticated', { sub: student, role: 'authenticated' }];
      const tag = crypto.randomBytes(3).toString('hex');
      // an ACTIVE copy of the QA exam (every unique text column suffixed)
      const qaExamRow = (await one(`select to_jsonb(e) j from public.exams e where e.slug = 'qa-syllabus-test'`))?.j;
      if (!qaExamRow) throw new Error('the QA exam (qa-syllabus-test) is missing');
      const uniqText = (await q(`select distinct a.attname c from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
          where i.indrelid = 'public.exams'::regclass and i.indisunique and a.attname <> 'id' and format_type(a.atttypid, a.atttypmod) in ('text', 'character varying')`)).map((r) => r.c);
      const copy = { ...qaExamRow, id: crypto.randomUUID(), is_active: true };
      for (const col of new Set(['slug', 'title', ...uniqText])) if (typeof copy[col] === 'string') copy[col] = `${copy[col]}-sh167-${tag}`;
      // explicit columns: exams has GENERATED columns (e.g. logo_override_path), which take no inserted value
      const cols = (await q(`select quote_ident(attname) c from pg_attribute where attrelid = 'public.exams'::regclass and attnum > 0
          and not attisdropped and attgenerated = '' order by attnum`)).map((r) => r.c).join(', ');
      const activeExam = (await one(`insert into public.exams (${cols}) select ${cols} from jsonb_populate_record(null::public.exams, $1::jsonb) returning id::text id`, [JSON.stringify(copy)])).id;
      const host = await one(`select t.id::text id from canonical_taxonomy_nodes t join canonical_taxonomy_nodes r on r.id = t.root_subject_id
          where t.node_type = 'TOPIC' and t.is_active and not t.is_internal and not r.is_internal order by t.name limit 1`);
      if (!host) throw new Error('a non-internal active TOPIC under a non-internal subject is needed');
      const T = String(await qaTopic(q, host.id, `qa-fixture-run-sec-harden-167-${tag}`, `SH167 QA topic ${tag}`));
      const tInternal = (await one(`select is_internal i from canonical_taxonomy_nodes where id = $1`, [T])).i;
      if (tInternal !== false) throw new Error('the fixture topic T came out internal');
      const bank = await qaBankTopic(q);
      const vOf = async (qid) => (await one(`select id::text v from question_versions where question_id = $1 and is_current`, [qid])).v;
      const pub = async (topic, label, opts = {}) => {
        const qid = String(await publishQaQuestion(q, topic, admin, `SH167 ${label} ${tag}`, opts));
        return { qid, vid: await vOf(qid) };
      };
      const V = [await pub(T, 'V1', { examId: activeExam }), await pub(T, 'V2', { examId: activeExam }), await pub(T, 'V3', { examId: activeExam })];
      const I = [await pub(T, 'I1'), await pub(T, 'I2'), await pub(T, 'I3')]; // the inactive QA exam
      const [B] = (await qaBankQuestions(q, admin, 1, `SH167 B ${tag}`)).map((x) => ({ qid: x.questionId, vid: x.versionId }));

      // ---------- SH-1 helpers
      const vis = async (x) => (await one(`select public.fn_question_student_visible($1) r`, [x.qid])).r;
      const enc = async (u, x) => (await one(`select public.fn_question_encountered($1, $2) r`, [u, x.qid])).r;
      const visOk = (await vis(V[0])) === true && (await vis(I[0])) === false && (await vis(B)) === false;
      const setId = crypto.randomUUID();
      const practice = (x) => as(...STUDENT, `select public.fn_check_practice_answer($1, 'B', 1500, $2, 'TOPIC') r`, [x.vid, setId]);
      const p0 = await practice(V[0]);
      const encPractice = (await enc(student, V[0])) === true && (await enc(student, V[1])) === false;
      // attempt branch: an answer row in an own mock attempt (a fixture mock of bank questions) — encounter is independent of visibility
      const mock = await qaFixtureMockWithQuestions(q, GATE, admin, { count: 1, publish: true, templateActive: true });
      const mq = mock.questions[0];
      const other = (await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), 'sh167-other-' || substr(md5(random()::text), 1, 8) || '@courage-library.test', 'authenticated', 'authenticated') returning id::text id`)).id;
      const att = (await one(`insert into public.test_attempts (mock_test_id, user_id) values ($1, $2) returning id::text id`, [mock.mockId, other])).id;
      await q(`insert into public.attempt_answers (attempt_id, mock_question_id, question_version_id) values ($1, $2, $3)`, [att, mq.mockQuestionId, mq.versionId]);
      const encAttempt = (await enc(other, { qid: mq.questionId })) === true && (await enc(student, { qid: mq.questionId })) === false;
      const servable = (await one(`select public.fn_memory_lock_servable_ids($1, $2::uuid[]) r`, [student, [B.qid, V[1].qid, V[0].qid, I[0].qid]])).r;
      chk('SH-1 helpers: V visible, I (inactive exam) + B (internal topic) not; encountered via own practice and via own attempt answer, not via another user\'s; servable = [V1] only',
        visOk && p0.ok && p0.v[0].r.success === true && encPractice && encAttempt && Array.isArray(servable) && servable.length === 1 && servable[0] === V[0].qid,
        JSON.stringify({ visOk, p0, encPractice, encAttempt, servable }));

      // ---------- BT-1 / BT-2 / BT-3 battle
      const room = (topic) => as(...STUDENT, `select public.fn_find_or_create_battle_room($1, true, 'FREE') r`, [topic]);
      const bt1 = async () => {
        const before = (await one(`select count(*)::int n from quiz_battle_rooms where created_by_user_id = $1`, [student])).n;
        const r = await room(bank);
        const after = (await one(`select count(*)::int n from quiz_battle_rooms where created_by_user_id = $1`, [student])).n;
        return r.ok && r.v[0].r.success === false && r.v[0].r.error === 'This battle topic is not available' && after === before;
      };
      chk('BT-1 a battle room on the internal QA bank topic → "This battle topic is not available", nothing written', await bt1());
      const r2 = await room(T);
      const drawn = r2.ok && r2.v[0].r.success ? (await one(`select question_ids::text[] ids from quiz_battle_rooms where id = $1`, [r2.v[0].r.room_id])).ids : null;
      const vIds = new Set(V.map((x) => x.qid));
      chk('BT-2 a battle room on T draws exactly the 3 visible questions (the 3 inactive-exam questions on the same topic never)',
        Array.isArray(drawn) && drawn.length === 3 && drawn.every((id) => vIds.has(id)), JSON.stringify({ r2, drawn }));
      const def = (await one(`select prosrc s from pg_proc where oid = $1::regprocedure`, [SIGS.battle])).s;
      chk('BT-3 both battle pools (topic + global) carry fn_question_student_visible in the live definition',
        (def.match(/AND public\.fn_question_student_visible\(questions\.id\)/g) || []).length === 2);

      // ---------- PR-1 practice
      const pr1 = async () => {
        const rs = [await practice(B), await practice(I[0])];
        return rs.every((r) => r.ok && r.v[0].r.success === false && r.v[0].r.code === 'NOT_FOUND' && !('correct_option_key' in r.v[0].r) && !('explanation' in r.v[0].r) && !('explanation_md' in r.v[0].r));
      };
      chk('PR-1 fn_check_practice_answer: B (internal topic) and I (inactive exam) → NOT_FOUND, no key / explanation; V → success (SH-1)', await pr1());

      // ---------- ML-1 Memory Lock
      const mlAdd = (x) => as(...STUDENT, `select public.fn_memory_lock_add($1) r`, [x.qid]);
      const vaultN = async (x) => (await one(`select count(*)::int n from user_mistake_vault where user_id = $1 and question_id = $2`, [student, x.qid])).n;
      const mlUnseen = async () => {
        const r = await mlAdd(V[1]);
        return r.ok && r.v[0].r.code === 'NOT_ENCOUNTERED' && (await vaultN(V[1])) === 0;
      };
      const aB = await mlAdd(B);
      const unseen = await mlUnseen();
      const aV = await mlAdd(V[0]);
      const ans = await as(...STUDENT, `select public.fn_memory_lock_answer($1, 'B', 1200, $2) r`, [V[0].vid, crypto.randomUUID()]);
      const noEnc = await inSp(async () => {
        await q(`delete from practice_answers where user_id = $1 and question_id = $2`, [student, V[0].qid]);
        return (await as(...STUDENT, `select public.fn_memory_lock_answer($1, 'B', 1200, $2) r`, [V[0].vid, crypto.randomUUID()])).v[0].r;
      }, { undo: true });
      chk('ML-1 Memory Lock: B → NOT_FOUND, unseen V2 → NOT_ENCOUNTERED (nothing written); practised V1 → ADDED → answer CHECKED; practice answer removed → NOT_ENCOUNTERED with no key',
        aB.ok && aB.v[0].r.code === 'NOT_FOUND' && (await vaultN(B)) === 0 && unseen
          && aV.ok && aV.v[0].r.code === 'ADDED' && ans.ok && ans.v[0].r.code === 'CHECKED'
          && noEnc.ok && noEnc.v.code === 'NOT_ENCOUNTERED' && !('correct_option_key' in noEnc.v) && !('is_correct' in noEnc.v),
        JSON.stringify({ aB, unseen, aV, ans, noEnc }).slice(0, 600));

      // ---------- HI-1 Hindi count (anon)
      const hindi = async () => (await as(...ANON, `select public.fn_public_hindi_question_count() n`)).v[0].n;
      const h0 = await hindi();
      await pub(bank, 'HB', { language: 'hi' });
      const h1 = await hindi();
      await pub(T, 'HV', { language: 'hi', examId: activeExam });
      const h2 = await hindi();
      chk('HI-1 fn_public_hindi_question_count (anon): +0 for a Hindi question on the internal bank topic, +1 for a visible one', h1 === h0 && h2 === h0 + 1, JSON.stringify({ h0, h1, h2 }));

      // ---------- MP-1 fn_mock_test_published
      const published = async () => (await one(`select public.fn_mock_test_published($1) r`, [mock.mockId])).r;
      const mp1 = async () => {
        const a = await published(); // fixture slug, active template
        const r = await inSp(async () => {
          await q(`update mock_tests set slug = $2 where id = $1`, [mock.mockId, `sh167-probe-${tag}`]);
          const b = await published();
          await q(`update mock_templates set is_active = false where id = $1`, [mock.templateId]);
          return { b, c: await published() };
        }, { undo: true });
        return { a, ...(r.v || {}), ok: r.ok };
      };
      const m = await mp1();
      chk('MP-1 fn_mock_test_published: fixture slug + active template → false; slug renamed → true; template inactive → false',
        m.ok && m.a === false && m.b === true && m.c === false, JSON.stringify(m));

      // ---------- QF-1 QA flag
      const flagged = await q(`select lower(email) e from auth.users where raw_app_meta_data -> 'qa_fixture_access' = 'true'::jsonb order by 1`);
      const audit = (await one(`select count(*)::int n from public.admin_audit_logs where action_type = 'QA_FIXTURE_ACCESS_GRANT'`)).n;
      chk('QF-1 app_metadata.qa_fixture_access = true on exactly the 3 QA identities; a QA_FIXTURE_ACCESS_GRANT audit row exists',
        flagged.length === 3 && flagged.every((r) => /^qa-(student|staff|admin)@courage-library\.test$/.test(r.e)) && audit >= 1, `flagged ${flagged.length}, audit ${audit}`);

      // ---------- RD-1 anon reads of questions
      const rd1 = async () => {
        const refused = [];
        for (const t of ['questions', 'question_sources', 'exam_question_mappings']) {
          const r = await as(...ANON, `select count(*)::int n from public.${t}`);
          refused.push(!r.ok && r.code === '42501');
        }
        const authQ = (await one(`select has_table_privilege('authenticated', 'public.questions', 'SELECT') a`)).a;
        // by oid: a name-based has_table_privilege may be evaluated before the schema filter (42P01 on another schema's name)
        const leaks = await q(`select c.relname tablename, p.polname policyname from pg_policy p join pg_class c on c.oid = p.polrelid
            where c.relnamespace = 'public'::regnamespace
              and (p.polroles @> array[0::oid] or p.polroles @> array['anon'::regrole::oid])
              and coalesce(pg_get_expr(p.polqual, p.polrelid), '') ~ '\\mquestions\\M' and has_table_privilege('anon', c.oid, 'SELECT')`);
        return { refused, authQ, leaks: leaks.length, pass: refused.every(Boolean) && authQ === true && leaks.length === 0 };
      };
      const d1 = await rd1();
      chk('RD-1 anon: 42501 on questions / question_sources / exam_question_mappings; authenticated keeps questions; no anon-applicable policy reads questions', d1.pass, JSON.stringify(d1));

      // ---------- RD-2 internal nodes hidden
      const rd2 = async () => {
        const seen = async (role, tbl, id) => {
          const r = await as(role[0], role[1], `select count(*)::int n from public.${tbl} where id = $1`, [id]);
          return r.ok ? r.v[0].n : -1;
        };
        const topicRow = async (id) => (await one(`select count(*)::int n from public.topics where id = $1 and is_active`, [id])).n;
        const out = { anonBank: await seen(ANON, 'canonical_taxonomy_nodes', bank), anonT: await seen(ANON, 'canonical_taxonomy_nodes', T),
          stuBank: await seen(STUDENT, 'canonical_taxonomy_nodes', bank), stuT: await seen(STUDENT, 'canonical_taxonomy_nodes', T) };
        out.topicsBank = (await topicRow(bank)) ? [await seen(ANON, 'topics', bank), await seen(STUDENT, 'topics', bank)] : null;
        out.topicsT = (await topicRow(T)) ? [await seen(ANON, 'topics', T), await seen(STUDENT, 'topics', T)] : null;
        const quals = Object.fromEntries((await q(`select tablename || ':' || policyname k, qual from pg_policies where schemaname = 'public' and policyname in ($1, 'Public read topics', 'topics: admin/staff read')`, [NODE_POLICY])).map((r) => [r.k, r.qual]));
        out.qualNode = quals[`canonical_taxonomy_nodes:${NODE_POLICY}`];
        out.pass = out.anonBank === 0 && out.stuBank === 0 && out.anonT === 1 && out.stuT === 1
          && (out.topicsBank === null || (out.topicsBank[0] === 0 && out.topicsBank[1] === 0))
          && (out.topicsT === null || (out.topicsT[0] === 1 && out.topicsT[1] === 1))
          && out.qualNode === '((is_active = true) AND (is_internal = false))'
          && /is_internal = false/.test(quals['topics:Public read topics'] || '') && /fn_jwt_is_admin_or_staff/.test(quals['topics:topics: admin/staff read'] || '');
        return out;
      };
      const d2 = await rd2();
      chk('RD-2 anon + a student read no internal node (bank topic), do read T; topics the same where a row exists; the 167 policy quals', d2.pass, JSON.stringify(d2));

      // ---------- negative controls (each undone; each must make its check FAIL)
      const nc = async (name, setup, check) => {
        const r = await inSp(async () => {
          await setup();
          return check();
        }, { undo: true });
        chk(name, r.ok && r.v === false, JSON.stringify(r));
      };
      await nc('NC-1 fn_question_student_visible without the exam / internal filters → PR-1 FAILS',
        () => redefine(HELPERS[0], [['           AND e.is_active = true\n           AND n.is_internal = false\n', '']]), pr1);
      await nc('NC-2 fn_question_encountered → true → ML-1 (unseen V2 → NOT_ENCOUNTERED) FAILS',
        () => redefine(HELPERS[1], [['SELECT p_uid IS NOT NULL AND p_question_id IS NOT NULL AND (', 'SELECT true OR (']]), mlUnseen);
      await nc('NC-3 the internal-topic refusal removed from the battle function → BT-1 FAILS',
        () => redefine(SIGS.battle, [['n.id = p_topic_id AND n.is_internal = false', 'n.id = p_topic_id']]), bt1);
      await nc('NC-4 fn_mock_test_published = the 146 definition (from the rollback) → MP-1 FAILS',
        () => c.query(PUBLISHED_146), async () => {
          const x = await mp1();
          return x.ok && x.a === false && x.b === true && x.c === false;
        });
      await nc('NC-5 the canonical node policy without "is_internal = false" → RD-2 FAILS',
        async () => {
          await c.query(`DROP POLICY "${NODE_POLICY}" ON public.canonical_taxonomy_nodes`);
          await c.query(`CREATE POLICY "${NODE_POLICY}" ON public.canonical_taxonomy_nodes FOR SELECT USING (is_active = true)`);
        }, async () => (await rd2()).pass);
      await nc('NC-6 anon SELECT on questions re-granted → RD-1 FAILS', () => c.query('GRANT SELECT ON public.questions TO anon'), async () => (await rd1()).pass);
    });
  } catch (e) {
    chk('SEC-HARDEN-167-LIVE ran', false, `${e.code || ''} ${e.message}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`\nSEC-HARDEN-167-LIVE: ${ok ? `${n}/${n} passed` : 'FAILURES'}${PRE ? ' (--pre)' : ''}${LOCAL ? ' (local)' : ''}`);
  process.exit(ok ? 0 : 1);
})();
