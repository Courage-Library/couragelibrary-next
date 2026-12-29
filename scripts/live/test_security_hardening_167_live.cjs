#!/usr/bin/env node
/**
 * SEC-HARDEN-167-LIVE (migration 167 SECURITY-HARDENING; owner decisions 1-5 + answers 1-3, 2026-12-10) — ONE rolled-back
 * transaction. Fixtures (all rolled back): an ACTIVE copy of the QA exam (qa-syllabus-test); three topics made with
 * qaTopic (metadata QA_FIXTURE, under a non-internal subject): T (NOT internal), G (INTERNAL, NOT a QA fixture — the
 * shape of a "<Subject> General Topics" catch-all) and F (internal + is_qa_fixture, set as the owner role); QA questions
 * published through the official path: V = on T + the active exam (student-visible), GQ = on G + the active exam,
 * FQ = on F + the active exam, I = on T + the inactive QA exam, B = on the QA bank topic (166, is_qa_fixture) + the QA
 * exam; a QA fixture mock of bank questions (gate key SEC-HARDEN-167, cycle year 2054) and draft FREE mocks on the ACTIVE
 * exam copy (its own cycle 2054) holding visible questions, for the attempt rules. A synthetic student acts (Memory Lock
 * must be open to a signed-in student — the paywall switch off, as FLAGS-LIVE FL-1 also assumes — else ML-* show
 * PRO_REQUIRED).
 *   SH-0  (--pre) refuses when 167 is in the ledger; the migration applies (its preflight pins hold) and the rollback
 *         restores the 9 definitions (prosrc md5 = the preflight pins), the grants, the policies, removes the flag, drops
 *         the 4 helpers, the purge function, the flag guard and the column (in an undone savepoint)
 *   SH-0b catalog: the 4 helpers INVOKER + service_role only (authenticated → 42501); the 9 replaced functions keep
 *         DEFINER, search_path and grants; prosrc md5 = the after-pins; the purge function DEFINER, search_path "",
 *         service_role only; the flag column / check / guard trigger; exactly the 166 node flagged
 *   SH-1  helpers: V and GQ visible; I (inactive exam), B and FQ (QA fixture topic) not; encountered via an own practice
 *         answer and via a SKIPPED question of an own SUBMITTED attempt; NOT via an IN-PROGRESS or ABANDONED attempt nor
 *         another user's submitted attempt; servable ids keep order + filter
 *   GT-1  answer 1 positive control: the internal-but-not-fixture topic G — its question is visible, practice-checkable
 *         (CHECKED with the key), a battle room on G is created and draws its 3 questions, anon + a student read node G
 *   FX-1  the QA fixture topic F (active exam!): FQ not visible, practice → NOT_FOUND with no key, Memory Lock add →
 *         NOT_FOUND, a battle room on F refused, anon + a student read no node F
 *   FG-1  the flag guard: a staff session (authenticated, admin claims) cannot set the flag on T nor clear it on F
 *         (TAXONOMY_QA_FIXTURE_FLAG); the owner role cannot flag a node without the qa-fixture-run- slug, nor a
 *         non-internal node; F stays flagged, T and the probe stay unflagged
 *   BT-1  a battle room on the QA bank topic is refused ("This battle topic is not available"), nothing written
 *   BT-2  a battle room on T draws ONLY visible questions of T (I on the same topic never drawn)
 *   BT-3  both battle pools (topic + global) carry the visibility filter in the live definition
 *   PR-1  fn_check_practice_answer: B, I and FQ → NOT_FOUND with no key / explanation; V → success
 *   ML-1  fn_memory_lock_add: B → NOT_FOUND, an unseen V2 → NOT_ENCOUNTERED (nothing written); after a practice answer
 *         V → ADDED; fn_memory_lock_answer on V → CHECKED; with the practice answer removed → NOT_ENCOUNTERED (no key)
 *   ML-2  answer 2: a question SKIPPED in the student's own SUBMITTED attempt (no answer row, no practice) → ADDED, then
 *         fn_memory_lock_answer → CHECKED
 *   ML-3  a question only in the student's own IN-PROGRESS attempt, never practised: not encountered; Memory Lock add +
 *         answer refused with NO answer data (IN_OPEN_ATTEMPT — the PAY-1 B2b block keeps precedence); the same shape in
 *         an ABANDONED attempt → NOT_ENCOUNTERED; a question only in ANOTHER user's submitted attempt → NOT_ENCOUNTERED
 *   HI-1  fn_public_hindi_question_count (as anon): +1 for a Hindi V, +0 for a Hindi B
 *   MP-1  fn_mock_test_published: a published fixture mock with an ACTIVE template and a qa-fixture-run- slug → false;
 *         slug renamed → true; template inactive → false
 *   QF-1  the QA flag: app_metadata.qa_fixture_access = true on exactly the 3 QA identities; an audit row
 *         QA_FIXTURE_ACCESS_GRANT exists
 *   RD-1  anon: SELECT on questions / question_sources / exam_question_mappings → 42501; authenticated keeps questions;
 *         no anon-applicable policy on an anon-readable table references public.questions
 *   RD-2  anon and a student read no QA fixture node (bank topic, F) but do read T AND the internal G; topics: the same
 *         where a row exists; the policy quals are the 167 ones (is_qa_fixture, never is_internal)
 *   PG-1  purge (answer 3): an archived, unreferenced QA fixture question → deleted (question, versions, options,
 *         answers, authoring) + exactly 1 QA_FIXTURE_PURGE audit row naming it; result.purged = 1
 *   PG-2  REFUSED, nothing deleted, no audit row: a real-shaped question (active exam, non-fixture topic) archived; a
 *         NON-archived QA fixture question; a QA-exam question on a non-fixture topic, archived; an archived fixture
 *         still in mock_questions; a mixed batch (a purgeable + a real-shaped id: the purgeable one survives)
 *   PG-3  anon / authenticated EXECUTE on the purge function → 42501
 *   PG-4  a forged app.qa_fixture_purge = 'on' + a direct DELETE (owner role) of a PUBLISHED non-fixture version's
 *         options / authoring / the version itself → QF_IMMUTABLE_VERSION; the anchored exemption works only for an
 *         archived QA fixture question (its options deletable under the same forged setting — the documented limit)
 * Negative controls (each in an undone savepoint; each must make its check FAIL):
 *   NC-1  fn_question_student_visible without the exam / fixture filters → PR-1 FAILS
 *   NC-2  fn_question_encountered → true → ML-1 (unseen V2 → NOT_ENCOUNTERED) FAILS
 *   NC-3  the QA-fixture-topic refusal removed from the battle function → BT-1 FAILS
 *   NC-4  fn_mock_test_published = the 146 definition (from the rollback) → MP-1 FAILS
 *   NC-5  the canonical node policy without "is_qa_fixture = false" → RD-2 FAILS
 *   NC-6  anon SELECT on questions re-granted → RD-1 FAILS
 *   NC-7  fn_question_student_visible hiding ALL internal topics again → GT-1 FAILS
 *   NC-8  fn_question_encountered counting an IN-PROGRESS attempt → ML-3 FAILS
 *   NC-9  fn_qa_fixture_question_purgeable → always true → PG-2 FAILS (a real-shaped question would be purged)
 *   NC-10 the child delete guard trusting the setting alone (no purgeable re-check) → PG-4 FAILS
 *   NC-11 the flag guard without the client-session refusal → FG-1 FAILS
 * Run: node scripts/live/test_security_hardening_167_live.cjs [--pre] | --local=<port> [--pre]
 *   --pre   167 is not applied yet: the transaction first runs the migration (refused if 167 is in the ledger). The
 *           migration's ALTER TABLE / policy DDL holds ACCESS EXCLUSIVE on canonical_taxonomy_nodes / topics until the
 *           rollback at the end of this run (the earlier --pre already did so for the policies).
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const { kindSql } = require('./_mock-kind.cjs'); // MOCK-RULES 2a (193): mock_kind when the column exists
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
// MFA-FACTOR-REMOVED-SESSION (184, owner 2026-12-21): an AAL2 team token needs a real session row (+ a verified factor);
// the shared helper makes one per transaction for the QA account, rolled back with it, and checks nothing is left
const AAL2 = require(path.join(ROOT, 'scripts/live/_qa-aal2-session.cjs'));
const { qaTopic, publishQaQuestion, publishQaQuestions } = require(path.join(ROOT, 'scripts/live/_qa-course.cjs'));
const { CYCLE_YEARS, qaBankTopic, qaBankQuestions, qaFixtureMockWithQuestions } = require(path.join(ROOT, 'scripts/live/_qa-mock.cjs'));

const GATE = 'SEC-HARDEN-167';
const MIGRATION = '20261210000167_security_hardening.sql';
const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations', MIGRATION), 'utf8').replace(/\r\n/g, '\n');
const RB = fs.readFileSync(path.join(ROOT, 'docs/database/rollback/167_rollback.sql'), 'utf8').replace(/\r\n/g, '\n');
const SIGS = {
  battle: 'public.fn_find_or_create_battle_room(uuid,boolean,text)',
  mlAdd: 'public.fn_memory_lock_add(uuid)',
  mlAnswer: 'public.fn_memory_lock_answer(uuid,text,integer,uuid)',
  practice: 'public.fn_check_practice_answer(uuid,text,integer,uuid,text)',
  hindi: 'public.fn_public_hindi_question_count()',
  published: 'public.fn_mock_test_published(uuid)',
  qfVersion: 'public.fn_qf_enforce_question_version_integrity()',
  qfChild: 'public.fn_qf_enforce_question_child_integrity()',
  qfAuthoring: 'public.fn_qf_enforce_authoring_integrity()',
};
const TRIGGER_FNS = ['qfVersion', 'qfChild', 'qfAuthoring'];
const HELPERS = ['public.fn_question_student_visible(uuid)', 'public.fn_question_encountered(uuid,uuid)', 'public.fn_memory_lock_servable_ids(uuid,uuid[])', 'public.fn_qa_fixture_question_purgeable(uuid)'];
const PURGE = 'public.fn_qa_fixture_purge_questions(uuid[],text)';
const FLAG_GUARD = 'public.fn_guard_taxonomy_qa_fixture_flag()';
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
// PASSAGE-GROUPS P2b (194, owner OK by name): practice / Memory Lock add + answer were re-created by 194 (one condition
// widened each); their after-pins come from 194's proof, every other function keeps the 167 after-pin
const SQL194 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261229000194_passage_groups_p2b.sql'), 'utf8');
const AFTER194 = pinsOf(SQL194.slice(SQL194.indexOf('DO $proof$')));
const AFTER = { ...pinsOf(SQL.slice(SQL.indexOf('DO $proof$'))), ...Object.fromEntries(Object.entries(AFTER194).filter(([, v]) => v)) };
if (!['practice', 'mlAdd', 'mlAnswer'].every((k) => AFTER194[k]) || Object.values(AFTER194).filter(Boolean).length !== 3) throw new Error('194 proof pins: want exactly practice / mlAdd / mlAnswer');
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
  // GATE-SPEED (owner A, 2026-12-10): 3 round trips instead of 7 (CI pays ~0.25 s per trip) — the savepoint, role and
  // claims go in ONE simple-protocol statement, the reset + release in another; same isolation: its own savepoint, rolled
  // back on error (which also undoes SET LOCAL ROLE / the local claims), role + claims reset before the release
  const ROLES = new Set(['anon', 'authenticated', 'service_role']);
  const as = async (role, claims, s, p) => {
    if (!ROLES.has(role)) throw new Error(`as(): unknown role ${role}`);
    const name = `s${++sp}`;
    await c.query(`SAVEPOINT ${name}; SET LOCAL ROLE ${role}; SELECT set_config('request.jwt.claims', ${c.escapeLiteral(JSON.stringify(claims))}, true)`);
    try {
      const r = await c.query(s, p);
      await c.query(`RESET ROLE; SELECT set_config('request.jwt.claims', '', true); RELEASE SAVEPOINT ${name}`);
      return { ok: true, v: r.rows };
    } catch (e) {
      await c.query(`ROLLBACK TO SAVEPOINT ${name}`);
      return { ok: false, code: e.code, msg: String(e.message) };
    }
  };
  const ANON = ['anon', { role: 'anon' }];
  const SERVICE = ['service_role', { role: 'service_role' }];
  const redefine = async (sig, edits) => {
    let d = (await one(`select pg_get_functiondef($1::regprocedure) d`, [sig])).d;
    for (const [a, b] of edits) {
      if (!d.includes(a)) throw new Error(`negative control did not change ${sig}: ${a.slice(0, 60)}`);
      d = d.split(a).join(b);
    }
    await c.query(d);
  };
  const prosrcMd5 = async () => Object.fromEntries(await Promise.all(Object.entries(SIGS).map(async ([k, sig]) => [k, (await one(`select md5(prosrc) m from pg_proc where oid = $1::regprocedure`, [sig])).m])));

  const aal2T = AAL2.tracker();
  const aal2Before = await AAL2.snapshot(c);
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
          const left = (await one(`select count(*)::int n from unnest($1::text[]) f where to_regprocedure(f) is not null`, [[...HELPERS, PURGE, FLAG_GUARD]])).n;
          const col = (await one(`select count(*)::int n from information_schema.columns where table_schema = 'public' and table_name = 'canonical_taxonomy_nodes' and column_name = 'is_qa_fixture'`)).n;
          const anonQ = (await one(`select has_table_privilege('anon', 'public.questions', 'SELECT') a`)).a;
          const flag = (await one(`select count(*)::int n from auth.users where raw_app_meta_data ? 'qa_fixture_access'`)).n;
          const qual = (await one(`select qual from pg_policies where schemaname = 'public' and tablename = 'canonical_taxonomy_nodes' and policyname = $1`, [NODE_POLICY])).qual;
          return { md5: await prosrcMd5(), left, col, anonQ, flag, qual };
        }, { undo: true });
        chk('SH-0 (--pre) the migration applies; the rollback restores the 9 definitions (prosrc = the preflight pins), anon SELECT, the node policy, removes the flag, drops the helpers / purge / guard / column',
          rb.ok && Object.keys(SIGS).every((k) => rb.v.md5[k] === BEFORE[k] && live[k] === BEFORE[k]) && rb.v.left === 0 && rb.v.col === 0 && rb.v.anonQ === true && rb.v.flag === 0 && rb.v.qual === '(is_active = true)',
          JSON.stringify({ live, rb }));
      }

      // ---------- SH-0b catalog
      const g = await q(`select f, (select prosecdef from pg_proc where oid = f::regprocedure) d, has_function_privilege('anon', f, 'EXECUTE') a,
          has_function_privilege('authenticated', f, 'EXECUTE') u, has_function_privilege('service_role', f, 'EXECUTE') s,
          (select array_to_string(proconfig, ',') from pg_proc where oid = f::regprocedure) cfg from unnest($1::text[]) f`, [[...HELPERS, ...Object.values(SIGS), PURGE]]);
      const G = Object.fromEntries(g.map((r) => [r.f, r]));
      const md5Now = await prosrcMd5();
      const authHelper = await as('authenticated', { role: 'authenticated', sub: crypto.randomUUID() }, `select public.fn_question_student_visible(gen_random_uuid()) r`);
      const flagCat = await one(`select
          (select count(*)::int from information_schema.columns where table_schema = 'public' and table_name = 'canonical_taxonomy_nodes' and column_name = 'is_qa_fixture' and data_type = 'boolean' and is_nullable = 'NO') col,
          (select count(*)::int from pg_constraint where conrelid = 'public.canonical_taxonomy_nodes'::regclass and conname = 'canonical_taxonomy_nodes_qa_fixture_internal_check') chk,
          (select count(*)::int from pg_trigger where tgrelid = 'public.canonical_taxonomy_nodes'::regclass and tgname = 'trg_guard_taxonomy_qa_fixture_flag' and tgenabled = 'O') trg,
          (select array_agg(slug order by slug) from public.canonical_taxonomy_nodes where is_qa_fixture) flagged`);
      chk('SH-0b helpers INVOKER + service_role only (authenticated → 42501); the 9 functions DEFINER, anon only on hindi / published, authenticated on the 6 callable, none on the 3 trigger functions; prosrc = the after-pins; purge DEFINER search_path "" service_role only; flag column / check / guard; only the 166 node flagged',
        HELPERS.every((f) => G[f].d === false && !G[f].a && !G[f].u && G[f].s) && !authHelper.ok && authHelper.code === '42501'
          && Object.values(SIGS).every((f) => G[f].d === true)
          && Object.entries(SIGS).filter(([k]) => !TRIGGER_FNS.includes(k)).every(([, f]) => G[f].u)
          && TRIGGER_FNS.every((k) => !G[SIGS[k]].a && !G[SIGS[k]].u && G[SIGS[k]].cfg === 'search_path=public, pg_temp')
          && G[SIGS.hindi].a && G[SIGS.published].a && !G[SIGS.battle].a && !G[SIGS.mlAdd].a && !G[SIGS.mlAnswer].a && !G[SIGS.practice].a
          && G[PURGE].d === true && !G[PURGE].a && !G[PURGE].u && G[PURGE].s && G[PURGE].cfg === 'search_path=""'
          && Object.keys(SIGS).every((k) => md5Now[k] === AFTER[k])
          && flagCat.col === 1 && flagCat.chk === 1 && flagCat.trg === 1 && JSON.stringify(flagCat.flagged) === JSON.stringify(['qa-fixture-run-permanent-bank']),
        JSON.stringify({ g, md5Now, AFTER, authHelper: authHelper.code, flagCat }));

      // ---------- fixtures
      const admin = (await one(`select id::text id from auth.users where email = 'qa-admin@courage-library.test'`))?.id;
      if (!admin) throw new Error('the QA admin identity is missing');
      // synthetic students (rolled back), NOT the permanent QA student: the Memory Lock / practice RPCs hold per-user advisory
      // locks to the end of the transaction, which would make FLAGS-LIVE / PAY1-* (other jobs) wait on the QA student
      const newUser = async (kind) => (await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), 'sh167-' || $1 || '-' || substr(md5(random()::text), 1, 8) || '@courage-library.test', 'authenticated', 'authenticated') returning id::text id`, [kind])).id;
      const student = await newUser('student');
      const other = await newUser('other');
      const STUDENT = ['authenticated', { sub: student, role: 'authenticated' }];
      const STAFF = ['authenticated', await aal2T.claims(c, { sub: admin, role: 'authenticated', app_metadata: { role: 'admin' } })]; // 184: a real (rolled-back) AAL2 session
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
          where t.node_type = 'TOPIC' and t.is_active and not t.is_internal and not t.is_qa_fixture and not r.is_internal order by t.name limit 1`);
      if (!host) throw new Error('a non-internal active TOPIC under a non-internal subject is needed');
      const T = String(await qaTopic(q, host.id, `qa-fixture-run-sec-harden-167-${tag}`, `SH167 QA topic ${tag}`));
      // G: internal, NOT a QA fixture (a General Topics catch-all's shape); F: a QA fixture (internal + flagged, owner role)
      const Gt = String(await qaTopic(q, host.id, `qa-fixture-run-sec-harden-167-g-${tag}`, `SH167 internal topic ${tag}`));
      await q(`update public.canonical_taxonomy_nodes set is_internal = true where id = $1`, [Gt]);
      const F = String(await qaTopic(q, host.id, `qa-fixture-run-sec-harden-167-f-${tag}`, `SH167 fixture topic ${tag}`));
      await q(`update public.canonical_taxonomy_nodes set is_internal = true, is_qa_fixture = true where id = $1`, [F]);
      const shape = Object.fromEntries((await q(`select id::text id, is_internal i, is_qa_fixture f from canonical_taxonomy_nodes where id = any($1::uuid[])`, [[T, Gt, F]])).map((r) => [r.id, `${r.i}/${r.f}`]));
      if (shape[T] !== 'false/false' || shape[Gt] !== 'true/false' || shape[F] !== 'true/true') throw new Error(`fixture topic shapes: ${JSON.stringify(shape)}`);
      const bank = await qaBankTopic(q);
      const vOf = async (qid) => (await one(`select id::text v from question_versions where question_id = $1 and is_current`, [qid])).v;
      const pub = async (topic, label, opts = {}) => {
        const qid = String(await publishQaQuestion(q, topic, admin, `SH167 ${label} ${tag}`, opts));
        return { qid, vid: await vOf(qid) };
      };
      // GATE-SPEED: one import batch per (topic, exam) — the same questions as 17 single publishes
      const pubs = (topic, labels, opts = {}) => publishQaQuestions(q, topic, admin, labels.map((l) => `SH167 ${l} ${tag}`), opts);
      const TV = await pubs(T, ['V1', 'V2', 'V3', 'S1', 'S2', 'S3', 'S4'], { examId: activeExam });
      const V = TV.slice(0, 3);
      const S = TV.slice(3);
      const I = await pubs(T, ['I1', 'I2', 'I3']); // the inactive QA exam
      const GQ = await pubs(Gt, ['G1', 'G2', 'G3'], { examId: activeExam });
      const FQ = await pubs(F, ['F1', 'F2', 'F3'], { examId: activeExam });
      const [B] = (await qaBankQuestions(q, admin, 1, `SH167 B ${tag}`)).map((x) => ({ qid: x.questionId, vid: x.versionId }));
      // draft FREE mocks on the ACTIVE exam copy (own cycle: the mock-question guard wants the mock's exam) for the attempt rules
      const subj = (await one(`select root_subject_id::text s from canonical_taxonomy_nodes where id = $1`, [T])).s;
      const [cy] = await q(`insert into public.exam_cycles (exam_id, cycle_year) values ($1, $2) returning id::text id`, [activeExam, CYCLE_YEARS[GATE]]);
      const [pt] = await q(`insert into public.exam_patterns (exam_cycle_id, name, duration_minutes, total_questions, total_marks) values ($1, 'SH167 QA pattern', 30, 1, 2) returning id::text id`, [cy.id]);
      const k = await kindSql(q, 'OTHER');
      const [tp] = await q(`insert into public.mock_templates (exam_id, exam_cycle_id, pattern_id, title, slug, test_type, is_free, is_active${k.cols})
          values ($1, $2, $3, 'SH167 QA template', $4, 'full_length', true, false${k.vals}) returning id::text id`, [activeExam, cy.id, pt.id, `qa-fixture-run-sec-harden-167-active-${tag}-template`]);
      const activeMock = async (suffix, x) => {
        const [m] = await q(`insert into public.mock_tests (template_id, title, slug, duration_minutes, total_questions, total_marks, is_free, status)
            values ($1, 'SH167 QA mock', $2, 30, 1, 2, true, 'draft') returning id::text id`, [tp.id, `qa-fixture-run-sec-harden-167-active-${tag}-${suffix}`]);
        const [sec] = await q(`insert into public.mock_sections (mock_test_id, subject_id, section_name, section_order, num_questions, marks_per_question, negative_mark)
            values ($1, $2, 'SH167 section', 1, 1, 2, 0.5) returning id::text id`, [m.id, subj]);
        await q(`insert into public.mock_questions (mock_test_id, mock_section_id, question_version_id, question_order, marks, negative_mark) values ($1, $2, $3, 1, 2, 0.5)`, [m.id, sec.id, x.vid]);
        return m.id;
      };
      const attempt = async (mockId, uid, status) => (await one(`insert into public.test_attempts (mock_test_id, user_id, status, submitted_at)
          values ($1, $2, $3, case when $3 in ('submitted', 'auto_submitted') then now() end) returning id::text id`, [mockId, uid, status])).id;
      await attempt(await activeMock('submitted', S[0]), student, 'submitted'); // S1: SKIPPED (no attempt_answers row) in an own submitted attempt
      await attempt(await activeMock('open', S[1]), student, 'in_progress'); // S2: only in an own IN-PROGRESS attempt
      await attempt(await activeMock('abandoned', S[2]), student, 'abandoned'); // S3: only in an own ABANDONED attempt
      await attempt(await activeMock('other', S[3]), other, 'submitted'); // S4: only in ANOTHER user's submitted attempt

      // ---------- SH-1 helpers
      const vis = async (x) => (await one(`select public.fn_question_student_visible($1) r`, [x.qid])).r;
      const enc = async (u, x) => (await one(`select public.fn_question_encountered($1, $2) r`, [u, x.qid])).r;
      const visOk = (await vis(V[0])) === true && (await vis(GQ[0])) === true && (await vis(I[0])) === false && (await vis(B)) === false && (await vis(FQ[0])) === false;
      const setId = crypto.randomUUID();
      const practice = (x) => as(...STUDENT, `select public.fn_check_practice_answer($1, 'B', 1500, $2, 'TOPIC') r`, [x.vid, setId]);
      const p0 = await practice(V[0]);
      const encPractice = (await enc(student, V[0])) === true && (await enc(student, V[1])) === false;
      const ea = {
        submittedSkipped: await enc(student, S[0]), inProgress: await enc(student, S[1]), abandoned: await enc(student, S[2]),
        othersAttempt: await enc(student, S[3]), ownerOfOther: await enc(other, S[3]),
      };
      const encAttempt = ea.submittedSkipped === true && ea.inProgress === false && ea.abandoned === false && ea.othersAttempt === false && ea.ownerOfOther === true;
      const servable = (await one(`select public.fn_memory_lock_servable_ids($1, $2::uuid[]) r`, [student, [B.qid, V[1].qid, S[0].qid, V[0].qid, I[0].qid, FQ[0].qid, S[1].qid]])).r;
      chk('SH-1 helpers: V + GQ visible, I (inactive exam) / B / FQ (QA fixture topic) not; encountered via own practice and via a skipped question of an own SUBMITTED attempt — not in-progress / abandoned / another user\'s; servable = [S1, V1] in order',
        visOk && p0.ok && p0.v[0].r.success === true && encPractice && encAttempt && Array.isArray(servable) && JSON.stringify(servable) === JSON.stringify([S[0].qid, V[0].qid]),
        JSON.stringify({ visOk, p0, encPractice, ea, servable }));

      // ---------- battle / practice probes (shared by the checks and their negative controls)
      const room = (topic) => as(...STUDENT, `select public.fn_find_or_create_battle_room($1, true, 'FREE') r`, [topic]);
      const roomsOf = async (uid) => (await one(`select count(*)::int n from quiz_battle_rooms where created_by_user_id = $1`, [uid])).n;
      const refusedRoom = async (topic) => {
        const before = await roomsOf(student);
        const r = await room(topic);
        return r.ok && r.v[0].r.success === false && r.v[0].r.error === 'This battle topic is not available' && (await roomsOf(student)) === before;
      };
      const noKey = (r) => r.ok && r.v[0].r.success === false && r.v[0].r.code === 'NOT_FOUND' && !('correct_option_key' in r.v[0].r) && !('explanation' in r.v[0].r) && !('explanation_md' in r.v[0].r);
      const nodeSeen = async (role, id) => {
        const r = await as(role[0], role[1], `select count(*)::int n from public.canonical_taxonomy_nodes where id = $1`, [id]);
        return r.ok ? r.v[0].n : -1;
      };

      // ---------- GT-1 answer 1 positive control: internal but not a QA fixture
      const gt1 = async () => {
        const v = await vis(GQ[0]);
        const p = await as(...STUDENT, `select public.fn_check_practice_answer($1, 'B', 1500, $2, 'TOPIC') r`, [GQ[1].vid, crypto.randomUUID()]);
        const r = await room(Gt);
        const drawn = r.ok && r.v[0].r.success ? (await one(`select question_ids::text[] ids from quiz_battle_rooms where id = $1`, [r.v[0].r.room_id])).ids : null;
        const gIds = new Set(GQ.map((x) => x.qid));
        return v === true && p.ok && p.v[0].r.success === true && p.v[0].r.correct_option_key === 'B'
          && Array.isArray(drawn) && drawn.length === 3 && drawn.every((id) => gIds.has(id))
          && (await nodeSeen(ANON, Gt)) === 1 && (await nodeSeen(STUDENT, Gt)) === 1;
      };
      chk('GT-1 an INTERNAL topic that is not a QA fixture (General Topics shape): visible, practice-checkable (key returned), battle room created on its 3 questions, node readable by anon + a student', await gt1());

      // ---------- FX-1 the QA fixture topic F on an ACTIVE exam: excluded everywhere
      const fx1 = async () => {
        const p = await practice(FQ[0]);
        const a = await as(...STUDENT, `select public.fn_memory_lock_add($1) r`, [FQ[1].qid]);
        return (await vis(FQ[0])) === false && noKey(p) && a.ok && a.v[0].r.code === 'NOT_FOUND' && (await refusedRoom(F))
          && (await nodeSeen(ANON, F)) === 0 && (await nodeSeen(STUDENT, F)) === 0;
      };
      chk('FX-1 a QA fixture topic (is_qa_fixture) on an ACTIVE exam: not visible, practice NOT_FOUND without a key, Memory Lock NOT_FOUND, battle room refused, node hidden from anon + a student', await fx1());

      // ---------- FG-1 the flag guard
      const fg1 = async () => {
        const staffSees = await as(...STAFF, `select count(*)::int n from public.canonical_taxonomy_nodes where id = any($1::uuid[])`, [[T, F]]);
        // the guard itself is under test: when authenticated holds no UPDATE privilege on the table (a 42501 before any
        // trigger), it is granted inside an undone savepoint so the staff UPDATE reaches the guard
        const staffProbe = await inSp(async () => {
          const priv = (await one(`select has_table_privilege('authenticated', 'public.canonical_taxonomy_nodes', 'UPDATE') u`)).u;
          if (!priv) await c.query('GRANT UPDATE ON public.canonical_taxonomy_nodes TO authenticated');
          return {
            setT: await as(...STAFF, `update public.canonical_taxonomy_nodes set is_qa_fixture = true where id = $1 returning id`, [T]),
            clearF: await as(...STAFF, `update public.canonical_taxonomy_nodes set is_qa_fixture = false where id = $1 returning id`, [F]),
          };
        }, { undo: true });
        const { setT, clearF } = staffProbe.ok ? staffProbe.v : { setT: staffProbe, clearF: staffProbe };
        const rnd = crypto.randomBytes(3).toString("hex"); // unique name too: NC-11 replays fg1 (TAXONOMY_RULE: equal names)
        const probe = String(await qaTopic(q, host.id, `sh167-real-shaped-${tag}-${rnd}`, `SH167 real-shaped topic ${tag} ${rnd}`));
        const ownerNoSlug = await inSp(() => q(`update public.canonical_taxonomy_nodes set is_internal = true, is_qa_fixture = true where id = $1`, [probe]));
        const ownerNotInternal = await inSp(() => q(`update public.canonical_taxonomy_nodes set is_qa_fixture = true where id = $1`, [T]));
        const after = Object.fromEntries((await q(`select id::text id, is_qa_fixture f from canonical_taxonomy_nodes where id = any($1::uuid[])`, [[T, F, probe]])).map((r) => [r.id, r.f]));
        const guarded = (r) => !r.ok && /TAXONOMY_QA_FIXTURE_FLAG/.test(r.msg || '');
        const out = { staffSees: staffSees.ok ? staffSees.v[0].n : staffSees.code, setT: setT.ok ? 'ALLOWED' : setT.msg, clearF: clearF.ok ? 'ALLOWED' : clearF.msg,
          ownerNoSlug: ownerNoSlug.ok ? 'ALLOWED' : ownerNoSlug.msg, ownerNotInternal: ownerNotInternal.ok ? 'ALLOWED' : ownerNotInternal.code, after };
        out.pass = staffSees.ok && staffSees.v[0].n === 2 && guarded(setT) && guarded(clearF) && guarded(ownerNoSlug)
          && !ownerNotInternal.ok && after[T] === false && after[F] === true && after[probe] === false;
        return out;
      };
      const f1 = await fg1();
      chk('FG-1 the flag guard: a staff session cannot set (T) or clear (F) is_qa_fixture; the owner cannot flag a non-qa-fixture-run- node nor a non-internal one', f1.pass, JSON.stringify(f1));

      // ---------- BT-1 / BT-2 / BT-3 battle
      const bt1 = () => refusedRoom(bank);
      chk('BT-1 a battle room on the QA bank topic → "This battle topic is not available", nothing written', await bt1());
      const r2 = await room(T);
      const drawn = r2.ok && r2.v[0].r.success ? (await one(`select question_ids::text[] ids from quiz_battle_rooms where id = $1`, [r2.v[0].r.room_id])).ids : null;
      const tVisible = new Set([...V, ...S].map((x) => x.qid));
      chk('BT-2 a battle room on T draws only visible questions of T (the 3 inactive-exam questions on the same topic never)',
        Array.isArray(drawn) && drawn.length >= 3 && drawn.every((id) => tVisible.has(id)), JSON.stringify({ r2, drawn }));
      const def = (await one(`select prosrc s from pg_proc where oid = $1::regprocedure`, [SIGS.battle])).s;
      chk('BT-3 both battle pools (topic + global) carry fn_question_student_visible in the live definition',
        (def.match(/AND public\.fn_question_student_visible\(questions\.id\)/g) || []).length === 2);

      // ---------- PR-1 practice
      const pr1 = async () => {
        const rs = [await practice(B), await practice(I[0]), await practice(FQ[2])];
        return rs.every(noKey);
      };
      chk('PR-1 fn_check_practice_answer: B (bank), I (inactive exam) and FQ (QA fixture topic, active exam) → NOT_FOUND, no key / explanation; V → success (SH-1)', await pr1());

      // ---------- ML-1 Memory Lock (practice encounter)
      const mlAdd = (x) => as(...STUDENT, `select public.fn_memory_lock_add($1) r`, [x.qid]);
      const mlAnswer = (x) => as(...STUDENT, `select public.fn_memory_lock_answer($1, 'B', 1200, $2) r`, [x.vid, crypto.randomUUID()]);
      const vaultN = async (x) => (await one(`select count(*)::int n from user_mistake_vault where user_id = $1 and question_id = $2`, [student, x.qid])).n;
      const answerData = (r) => ['correct_option_key', 'explanation_md', 'explanation', 'is_correct'].some((k) => k in r);
      const mlUnseen = async () => {
        const r = await mlAdd(V[1]);
        return r.ok && r.v[0].r.code === 'NOT_ENCOUNTERED' && (await vaultN(V[1])) === 0;
      };
      const aB = await mlAdd(B);
      const unseen = await mlUnseen();
      const aV = await mlAdd(V[0]);
      const ans = await mlAnswer(V[0]);
      const noEnc = await inSp(async () => {
        await q(`delete from practice_answers where user_id = $1 and question_id = $2`, [student, V[0].qid]);
        return (await mlAnswer(V[0])).v[0].r;
      }, { undo: true });
      chk('ML-1 Memory Lock: B → NOT_FOUND, unseen V2 → NOT_ENCOUNTERED (nothing written); practised V1 → ADDED → answer CHECKED; practice answer removed → NOT_ENCOUNTERED with no key',
        aB.ok && aB.v[0].r.code === 'NOT_FOUND' && (await vaultN(B)) === 0 && unseen
          && aV.ok && aV.v[0].r.code === 'ADDED' && ans.ok && ans.v[0].r.code === 'CHECKED'
          && noEnc.ok && noEnc.v.code === 'NOT_ENCOUNTERED' && !answerData(noEnc.v),
        JSON.stringify({ aB, unseen, aV, ans, noEnc }).slice(0, 600));

      // ---------- ML-2 answer 2: skipped in an own SUBMITTED attempt
      const s1 = await mlAdd(S[0]);
      const s1a = await mlAnswer(S[0]);
      chk('ML-2 a question SKIPPED in the student\'s own SUBMITTED attempt (no answer row, never practised) → Memory Lock ADDED, then answer CHECKED',
        s1.ok && s1.v[0].r.code === 'ADDED' && (await vaultN(S[0])) === 1 && s1a.ok && s1a.v[0].r.code === 'CHECKED', JSON.stringify({ s1, s1a }));

      // ---------- ML-3 not encountered: own in-progress / abandoned attempt, another user's attempt
      const ml3 = async () => {
        const out = {};
        const open = [await mlAdd(S[1]), await mlAnswer(S[1])];
        out.open = open.map((r) => (r.ok ? r.v[0].r.code : r.code));
        out.openEnc = await enc(student, S[1]);
        const ab = [await mlAdd(S[2]), await mlAnswer(S[2])];
        out.abandoned = ab.map((r) => (r.ok ? r.v[0].r.code : r.code));
        const ot = [await mlAdd(S[3]), await mlAnswer(S[3])];
        out.others = ot.map((r) => (r.ok ? r.v[0].r.code : r.code));
        out.vault = (await vaultN(S[1])) + (await vaultN(S[2])) + (await vaultN(S[3]));
        out.leak = [...open, ...ab, ...ot].some((r) => !r.ok || r.v[0].r.success !== false || answerData(r.v[0].r));
        out.pass = out.openEnc === false && out.open.every((x) => x === 'IN_OPEN_ATTEMPT' || x === 'NOT_ENCOUNTERED')
          && out.abandoned.every((x) => x === 'NOT_ENCOUNTERED') && out.others.every((x) => x === 'NOT_ENCOUNTERED') && out.vault === 0 && !out.leak;
        return out;
      };
      const m3 = await ml3();
      chk('ML-3 not encountered → refused with NO answer data, nothing written: own IN-PROGRESS attempt (not encountered; IN_OPEN_ATTEMPT keeps precedence), own ABANDONED attempt → NOT_ENCOUNTERED, another user\'s submitted attempt → NOT_ENCOUNTERED',
        m3.pass, JSON.stringify(m3));

      // ---------- HI-1 Hindi count (anon)
      const hindi = async () => (await as(...ANON, `select public.fn_public_hindi_question_count() n`)).v[0].n;
      const h0 = await hindi();
      await pub(bank, 'HB', { language: 'hi' });
      const h1 = await hindi();
      await pub(T, 'HV', { language: 'hi', examId: activeExam });
      const h2 = await hindi();
      chk('HI-1 fn_public_hindi_question_count (anon): +0 for a Hindi question on the QA bank topic, +1 for a visible one', h1 === h0 && h2 === h0 + 1, JSON.stringify({ h0, h1, h2 }));

      // ---------- MP-1 fn_mock_test_published (a QA fixture mock of bank questions)
      const mock = await qaFixtureMockWithQuestions(q, GATE, admin, { count: 1, publish: true, templateActive: true });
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

      // ---------- RD-2 only QA fixture nodes hidden
      const rd2 = async () => {
        // GATE-SPEED: one read per role and table for the 4 ids (was one per id) — the same per-id counts
        const IDS = [['bank', bank], ['F', F], ['T', T], ['G', Gt]];
        const seenAll = async (role, tbl) => {
          const r = await as(role[0], role[1], `select x.id::text id, (select count(*)::int from public.${tbl} t where t.id = x.id) n from unnest($1::uuid[]) x(id)`, [IDS.map(([, id]) => id)]);
          return r.ok ? Object.fromEntries(r.v.map((row) => [row.id, row.n])) : {};
        };
        const topicRows = Object.fromEntries((await q(`select x.id::text id, (select count(*)::int from public.topics t where t.id = x.id and t.is_active) n from unnest($1::uuid[]) x(id)`, [IDS.map(([, id]) => id)])).map((r) => [r.id, r.n]));
        const [nA, nS, tA, tS] = [await seenAll(ANON, 'canonical_taxonomy_nodes'), await seenAll(STUDENT, 'canonical_taxonomy_nodes'), await seenAll(ANON, 'topics'), await seenAll(STUDENT, 'topics')];
        const val = (m, id) => (id in m ? m[id] : -1);
        const out = {};
        for (const [k, id] of IDS) {
          out[`node_${k}`] = [val(nA, id), val(nS, id)];
          out[`topic_${k}`] = topicRows[id] ? [val(tA, id), val(tS, id)] : null;
        }
        const at179 = (await q(`select exists (select 1 from public.schema_migration_ledger where filename = '20261220000179_team_access_switch.sql' and status = 'APPLIED') a`))[0].a === true;
        const quals = Object.fromEntries((await q(`select tablename || ':' || policyname k, qual from pg_policies where schemaname = 'public' and policyname in ($1, 'Public read topics', 'topics: admin/staff read')`, [NODE_POLICY])).map((r) => [r.k, r.qual]));
        out.qualNode = quals[`canonical_taxonomy_nodes:${NODE_POLICY}`];
        const hidden = (a) => a === null || (a[0] === 0 && a[1] === 0);
        const shown = (a) => a === null || (a[0] === 1 && a[1] === 1);
        out.pass = out.node_bank.every((x) => x === 0) && out.node_F.every((x) => x === 0) && out.node_T.every((x) => x === 1) && out.node_G.every((x) => x === 1)
          && hidden(out.topic_bank) && hidden(out.topic_F) && shown(out.topic_T) && shown(out.topic_G)
          && out.qualNode === '((is_active = true) AND (is_qa_fixture = false))'
          && /is_qa_fixture = false/.test(quals['topics:Public read topics'] || '') && !/is_internal/.test(quals['topics:Public read topics'] || '')
          // RBAC-FIX 179 (APPLIED 2026-12-20): the staff read checks questions.view (team tables) instead of the JWT role
          && (at179 ? /fn_has_permission\('questions\.view'(::text)?\)/.test(quals['topics:topics: admin/staff read'] || '') && !/fn_jwt_is_/.test(quals['topics:topics: admin/staff read'] || '')
            : /fn_jwt_is_admin_or_staff/.test(quals['topics:topics: admin/staff read'] || ''));
        return out;
      };
      const d2 = await rd2();
      chk('RD-2 anon + a student read no QA fixture node (bank, F) but do read T and the internal G; topics the same where a row exists; the 167 policy quals (is_qa_fixture, no is_internal)', d2.pass, JSON.stringify(d2));

      // ---------- PG-* the QA fixture purge (answer 3)
      const archive = (ids) => q(`update public.questions set status = 'archived', updated_at = now() where id = any($1::uuid[]) returning id`, [ids]);
      const purge = (ids, role = SERVICE) => as(...role, `select public.fn_qa_fixture_purge_questions($1::uuid[], $2) r`, [ids, `SEC-HARDEN-167-LIVE ${tag}`]);
      const rowsOf = async (ids) => one(`select (select count(*)::int from public.questions where id = any($1::uuid[])) q,
          (select count(*)::int from public.question_versions where question_id = any($1::uuid[])) v,
          (select count(*)::int from public.question_options o join public.question_versions v on v.id = o.question_version_id where v.question_id = any($1::uuid[])) o,
          (select count(*)::int from public.question_answers a join public.question_versions v on v.id = a.question_version_id where v.question_id = any($1::uuid[])) a,
          (select count(*)::int from public.question_version_authoring w join public.question_versions v on v.id = w.version_id where v.question_id = any($1::uuid[])) w`, [ids]);
      const purgeAudits = async () => (await one(`select count(*)::int n from public.admin_audit_logs where action_type = 'QA_FIXTURE_PURGE' and created_at = now()`)).n;
      const [P1, P2, P3] = (await qaBankQuestions(q, admin, 3, `SH167 P ${tag}`)).map((x) => ({ qid: x.questionId, vid: x.versionId }));
      const X = await pub(T, 'X', { examId: activeExam }); // real-shaped: active exam, non-fixture topic
      const N3 = await pub(T, 'N3'); // the QA exam, a non-fixture topic
      const mq = mock.questions[0]; // an archived bank question still in mock_questions
      await archive([P1.qid, P2.qid, P3.qid, X.qid, N3.qid, mq.questionId]);
      const pg1 = async () => {
        const a0 = await purgeAudits();
        const r = await purge([P1.qid]);
        const left = await rowsOf([P1.qid]);
        const a1 = await purgeAudits();
        const named = (await one(`select count(*)::int n from public.admin_audit_logs where action_type = 'QA_FIXTURE_PURGE' and created_at = now() and old_value -> 'question_ids' ? $1`, [P1.qid])).n;
        return { r: r.ok ? r.v[0].r : r.msg, left, audits: a1 - a0, named, pass: r.ok && r.v[0].r.success === true && r.v[0].r.purged === 1 && Object.values(left).every((x) => x === 0) && a1 - a0 === 1 && named === 1 };
      };
      const g1 = await inSp(pg1, { undo: true });
      chk('PG-1 purge: an archived, unreferenced QA fixture question → question / versions / options / answers / authoring deleted; purged = 1; exactly 1 QA_FIXTURE_PURGE audit row naming it',
        g1.ok && g1.v.pass, JSON.stringify(g1));
      const refusedNothing = async (ids, mustSurvive = ids) => {
        const before = await rowsOf(mustSurvive);
        const a0 = await purgeAudits();
        const r = await purge(ids);
        const after = await rowsOf(mustSurvive);
        return { refused: !r.ok && /QA_FIXTURE_PURGE_REFUSED/.test(r.msg || ''), msg: r.ok ? 'PURGED' : r.msg.slice(0, 120), same: JSON.stringify(before) === JSON.stringify(after) && before.q === mustSurvive.length, audits: (await purgeAudits()) - a0 };
      };
      const pg2 = async () => {
        const out = {
          realShaped: await refusedNothing([X.qid]),
          notArchived: await refusedNothing([B.qid]),
          qaExamNonFixtureTopic: await refusedNothing([N3.qid]),
          inMockQuestions: await refusedNothing([mq.questionId]),
          mixed: await refusedNothing([P2.qid, X.qid]),
        };
        out.pass = Object.values(out).every((x) => x.refused && x.same && x.audits === 0);
        return out;
      };
      const g2 = await pg2();
      chk('PG-2 purge REFUSED, nothing deleted, no audit row: real-shaped archived question; non-archived QA fixture; QA-exam question on a non-fixture topic; archived fixture still in mock_questions; mixed batch (the purgeable id survives)', g2.pass, JSON.stringify(g2));
      const pg3 = async () => {
        const a = await purge([P2.qid], ANON);
        const u = await purge([P2.qid], STUDENT);
        const s = await purge([P2.qid], STAFF);
        return { anon: a.code, authenticated: u.code, staff: s.code, pass: [a, u, s].every((r) => !r.ok && r.code === '42501') && (await rowsOf([P2.qid])).q === 1 };
      };
      const g3 = await pg3();
      chk('PG-3 anon / authenticated (student and staff claims) EXECUTE on fn_qa_fixture_purge_questions → 42501, nothing deleted', g3.pass, JSON.stringify(g3));
      const forged = (sql, params) => inSp(async () => {
        await c.query(`select set_config('app.qa_fixture_purge', 'on', true)`);
        return q(sql, params);
      }, { undo: true });
      const pg4 = async () => {
        const opts = await forged(`delete from public.question_options where question_version_id = $1 returning id`, [V[2].vid]);
        const auth = await forged(`delete from public.question_version_authoring where version_id = $1 returning version_id`, [V[2].vid]);
        const ver = await forged(`delete from public.question_versions where id = $1 returning id`, [V[2].vid]);
        const fixture = await forged(`delete from public.question_options where question_version_id = $1 returning id`, [P3.vid]);
        const imm = (r) => !r.ok && /QF_IMMUTABLE_VERSION/.test(r.msg || '');
        return { opts: opts.ok ? 'DELETED' : opts.msg.slice(0, 80), auth: auth.ok ? 'DELETED' : auth.msg.slice(0, 80), ver: ver.ok ? 'DELETED' : ver.msg.slice(0, 80),
          fixture: fixture.ok ? fixture.v.length : fixture.msg.slice(0, 80), pass: imm(opts) && imm(auth) && imm(ver) && fixture.ok && fixture.v.length === 4 };
      };
      const g4 = await pg4();
      chk('PG-4 forged app.qa_fixture_purge = on + direct DELETE (owner role) of a PUBLISHED non-fixture version\'s options / authoring / the version → QF_IMMUTABLE_VERSION; only an archived QA fixture question\'s rows pass the anchored exemption', g4.pass, JSON.stringify(g4));

      // ---------- negative controls (each undone; each must make its check FAIL)
      const nc = async (name, setup, check) => {
        const r = await inSp(async () => {
          await setup();
          return check();
        }, { undo: true });
        chk(name, r.ok && r.v === false, JSON.stringify(r));
      };
      await nc('NC-1 fn_question_student_visible without the exam / fixture filters → PR-1 FAILS',
        () => redefine(HELPERS[0], [['           AND e.is_active = true\n           AND n.is_qa_fixture = false\n', '']]), pr1);
      await nc('NC-2 fn_question_encountered → true → ML-1 (unseen V2 → NOT_ENCOUNTERED) FAILS',
        () => redefine(HELPERS[1], [['SELECT p_uid IS NOT NULL AND p_question_id IS NOT NULL AND (', 'SELECT true OR (']]), mlUnseen);
      await nc('NC-3 the QA-fixture-topic refusal removed from the battle function → BT-1 FAILS',
        () => redefine(SIGS.battle, [['n.id = p_topic_id AND n.is_qa_fixture = false', 'n.id = p_topic_id']]), bt1);
      await nc('NC-4 fn_mock_test_published = the 146 definition (from the rollback) → MP-1 FAILS',
        () => c.query(PUBLISHED_146), async () => {
          const x = await mp1();
          return x.ok && x.a === false && x.b === true && x.c === false;
        });
      await nc('NC-5 the canonical node policy without "is_qa_fixture = false" → RD-2 FAILS',
        async () => {
          await c.query(`DROP POLICY "${NODE_POLICY}" ON public.canonical_taxonomy_nodes`);
          await c.query(`CREATE POLICY "${NODE_POLICY}" ON public.canonical_taxonomy_nodes FOR SELECT USING (is_active = true)`);
        }, async () => (await rd2()).pass);
      await nc('NC-6 anon SELECT on questions re-granted → RD-1 FAILS', () => c.query('GRANT SELECT ON public.questions TO anon'), async () => (await rd1()).pass);
      await nc('NC-7 fn_question_student_visible hiding ALL internal topics again → GT-1 FAILS',
        () => redefine(HELPERS[0], [['           AND n.is_qa_fixture = false\n', '           AND n.is_qa_fixture = false\n           AND n.is_internal = false\n']]), gt1);
      await nc('NC-8 fn_question_encountered counting an IN-PROGRESS attempt → ML-3 FAILS',
        () => redefine(HELPERS[1], [["ta.status IN ('submitted', 'auto_submitted')", "ta.status IN ('submitted', 'auto_submitted', 'in_progress')"]]), async () => (await ml3()).pass);
      await nc('NC-9 fn_qa_fixture_question_purgeable → always true → PG-2 FAILS (a real-shaped question purged)',
        () => redefine(HELPERS[3], [["           AND q.status = 'archived'\n           AND e.slug = 'qa-syllabus-test'\n           AND n.is_qa_fixture = true\n", '']]), async () => (await pg2()).pass);
      await nc('NC-10 the child delete guard trusting the setting alone → PG-4 FAILS',
        () => redefine(SIGS.qfChild, [['               AND public.fn_qa_fixture_question_purgeable((SELECT v.question_id FROM public.question_versions v WHERE v.id = OLD.question_version_id)) THEN', '               THEN']]), async () => (await pg4()).pass);
      await nc('NC-11 the flag guard without the client-session refusal → FG-1 FAILS',
        () => redefine(FLAG_GUARD, [["AND current_user IN ('anon', 'authenticated') THEN", 'AND false THEN']]), async () => (await fg1()).pass);
    });
    const aal2Left = await AAL2.afterRun(c, aal2Before, aal2T, { exact: Boolean(LOCAL) });
    chk('AAL2-FIXTURE after the run: no fixture session / factor row left; the QA accounts\' factor count (and, --local, session count) unchanged', !aal2Left, aal2Left);
  } catch (e) {
    chk('SEC-HARDEN-167-LIVE ran', false, `${e.code || ''} ${e.message}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`\nSEC-HARDEN-167-LIVE: ${ok ? `${n}/${n} passed` : 'FAILURES'}${PRE ? ' (--pre)' : ''}${LOCAL ? ' (local)' : ''}`);
  process.exit(ok ? 0 : 1);
})();
