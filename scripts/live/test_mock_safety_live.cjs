#!/usr/bin/env node
/**
 * MOCK-SAFETY-LIVE (MOCK-SAFETY-1 + SECTION-CARDS, migration 160; owner 2026-12-06) — one rolled-back transaction.
 * Fixtures (all rolled back): on the internal QA exam (qa-syllabus-test) a cycle, a pattern with two sections —
 * S1 (subject A, 2 questions, 2 marks, NEGATIVE 0) and S2 (subject B, 1 question, 2 marks, −0.25) —, a full-length
 * template and a DRAFT mock; QA fixture topics under A and B with QA questions published through the official path,
 * plus one DRAFT question on A and one QA question on A published for ANOTHER exam (SSC CGL).
 *   ML-1  fn_mock_section_counts = an independent count: A in the bank 2 (1 published + 1 draft), eligible 1; B 1 / 1
 *   ML-2  publish while S1 is short (needs 2, 1 eligible — the draft does not count) → MOCK_SHORT naming S1; NOTHING
 *         written (no section, no question, still a draft, no audit row)
 *   ML-3  publish guard: an unbuilt mock set to published → MOCK_NOT_BUILT; a mock inserted as published → refused
 *   ML-4  a second QA question published on A → publish: BUILT, 2 sections (2 + 1), 3 questions in order 1..3,
 *         totals 3 questions / 6 marks from the sections, published + published_at, one MOCK_PUBLISH audit row
 *   ML-5  negative mark: S1's section and questions carry 0 (0 stays 0, never 0.5); S2's carry 0.25
 *   ML-6  the pick: S1 holds the 2 oldest eligible questions of A on the QA exam (created_at, id)
 *   ML-7  a built mock is never rebuilt: build again → ALREADY_BUILT, same question ids; publish again → no new audit row
 *   ML-8  exam backstop: a published question of ANOTHER exam inserted into the QA mock → QF_EXAM_MISMATCH_IN_TEST; a
 *         QA-exam question is accepted (positive control)
 *   ML-9  the plan is re-checked: a section of another pattern / a section listed twice / no section → refused
 *   ML-10 build state: the built mock complete; a fresh draft mock not built
 *   ML-11 grants: the four functions execute for service_role only (anon / authenticated → 42501)
 *   ML-12 every mock that existed before the run: its questions unchanged after build calls (ALREADY_BUILT), and every
 *         published static mock is complete (the CGL mocks stay exactly as built)
 *   ML-13 SECTION-CARDS: for every section of SSC GD's active pattern, fn_mock_section_counts = an independent count
 *         (bank and published), and the bank holds > 0 questions
 * Negative controls (each in a savepoint, undone):
 *   MN-1 the eligible count re-created to count every status → ML-1 FAILS (the builder's insert re-check — rows
 *        inserted must equal required — still refuses the short section: a second net)
 *   MN-2 the eligible count without the exam filter → ML-1 FAILS (another exam's questions counted)
 *   MN-3 the backstop removed (087 guard body) → ML-8 FAILS (the other exam's question is accepted)
 *   MN-4 the publish guard trigger disabled → ML-3 FAILS (an unbuilt mock is published)
 *   MN-5 the builder with the old 0 → 0.5 fallback → ML-5 FAILS (MOCK-MEDIUM 163, Q7: its second mock of the QA exam
 *        never reuses the first mock's questions, so MN-5 first publishes 2 fresh A + 1 fresh B questions — undone)
 *   MN-6 the builder without its row lock (FOR UPDATE) → the lock check FAILS
 * Run: node scripts/live/test_mock_safety_live.cjs [--pre] | --local=<port> [--pre]
 *   --pre   160 is not applied yet: the transaction first runs the migration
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
const { qaTopic, publishQaQuestion } = require(path.join(ROOT, 'scripts/live/_qa-course.cjs'));

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261206000160_mock_safety_1.sql'), 'utf8');
const GUARD_087 = fs.readFileSync(path.join(ROOT, 'docs/database/rollback/160_rollback.sql'), 'utf8')
  .match(/CREATE OR REPLACE FUNCTION public\.fn_qf_guard_mock_question_version\(\)[\s\S]*?\nEND;\n\$function\$\n/)[0];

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
const FNS = ['public.fn_mock_section_counts(uuid,uuid[])', 'public.fn_mock_build_state(uuid)', 'public.fn_mock_build(uuid,jsonb)', 'public.fn_mock_publish(uuid,jsonb,uuid,text)'];

(async () => {
  const c = client();
  await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  const one = async (s, p) => (await q(s, p))[0];
  let sp = 0;
  /** runs fn inside a savepoint; undo = always roll the savepoint back (negative controls) */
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
  // SET LOCAL ROLE is undone with the savepoint on an error; RESET only on success
  const asRole = async (role, s, p) => inSp(async () => {
    await c.query(`SET LOCAL ROLE ${role}`);
    const r = await q(s, p);
    await c.query('RESET ROLE');
    return r;
  });
  const redefine = async (sig, edits) => {
    let d = (await one(`select pg_get_functiondef($1::regprocedure) d`, [sig])).d;
    for (const [a, b] of edits) {
      if (!d.includes(a)) throw new Error(`negative control did not change ${sig}: ${a.slice(0, 60)}`);
      d = d.split(a).join(b);
    }
    await c.query(d);
  };
  const mockQs = async (mock) => (await q(`select ms.section_order, mq.question_order, mq.question_version_id::text v, mq.marks::text m, mq.negative_mark::text n
      from mock_questions mq join mock_sections ms on ms.id = mq.mock_section_id where mq.mock_test_id = $1 order by mq.question_order`, [mock]));
  const md5 = (rows) => crypto.createHash('md5').update(JSON.stringify(rows)).digest('hex');

  try {
    await withLiveTransaction(c, async () => {
      const present = (await one(`select to_regprocedure('public.fn_mock_build(uuid,jsonb)') is not null p`)).p;
      if (PRE && present) throw Object.assign(new Error('--pre but fn_mock_build exists (160 applied?) — run without --pre'), { code: 'PRE_BUT_PRESENT' });
      if (!PRE && !present) {
        chk('ML-0 migration 160 present', false, 'fn_mock_build absent (160 not applied) — run with --pre');
        return;
      }
      if (PRE) await c.query(SQL);

      // ---------- ML-12 (before): every existing mock's questions
      const existing = (await q(`select id::text id, slug, status, is_dynamic from mock_tests order by slug`));
      const before = {};
      for (const m of existing) before[m.id] = md5(await mockQs(m.id));

      // ---------- fixtures
      let admin = (await one(`select id::text id from auth.users where email = 'qa-admin@courage-library.test'`))?.id;
      if (!admin && LOCAL) admin = (await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), 'qa-admin@courage-library.test', 'authenticated', 'authenticated') returning id::text id`)).id;
      if (!admin) throw new Error('the QA admin identity is missing');
      const qa = (await one(`select id::text id from exams where slug = 'qa-syllabus-test'`)).id;
      const cgl = (await one(`select id::text id from exams where slug = 'ssc-cgl'`)).id;
      const anchorA = await one(`select t.id::text topic, t.root_subject_id::text subject from canonical_taxonomy_nodes t
          where t.node_type = 'TOPIC' and t.is_active and t.root_subject_id is not null order by t.name limit 1`);
      const anchorB = await one(`select t.id::text topic, t.root_subject_id::text subject from canonical_taxonomy_nodes t
          where t.node_type = 'TOPIC' and t.is_active and t.root_subject_id is not null and t.root_subject_id <> $1 order by t.name limit 1`, [anchorA.subject]);
      const A = anchorA.subject;
      const B = anchorB.subject;
      const TA = await qaTopic(q, anchorA.topic, 'mock-safety-qa-a', 'MOCK-SAFETY QA topic A');
      const TB = await qaTopic(q, anchorB.topic, 'mock-safety-qa-b', 'MOCK-SAFETY QA topic B');
      await publishQaQuestion(q, TA, admin, 'MOCK-SAFETY A1');
      await publishQaQuestion(q, TB, admin, 'MOCK-SAFETY B1');
      // another exam's question on subject A (SSC CGL; a QA fixture, rolled back): never counted, never drawn, refused by the backstop
      const otherQ = await publishQaQuestion(q, TA, admin, 'MOCK-SAFETY CGL-on-A', { examId: cgl });
      // one DRAFT question on A (imported, never published)
      await q(`select public.fn_import_question_drafts($1::jsonb, $2::uuid)`, [JSON.stringify({
        origin: 'AI_EXTERNAL', contract_version: 'CL-QUESTION-AUTHOR-v1.0', context_hash: 'e'.repeat(64), target_topic_id: TA, target_exam_id: qa,
        items: [{ client_ref: 'qa-draft', stem: 'MOCK-SAFETY A-draft QA fixture question stem for the live gate', difficulty: 'medium', language: 'en',
          options: [{ key: 'A', text: 'alpha' }, { key: 'B', text: 'beta' }, { key: 'C', text: 'gamma' }, { key: 'D', text: 'delta' }],
          correct_key: 'B', explanation_md: 'Option B is correct by the fixture rule; option A is the trap.', source_type: 'ORIGINAL',
          authoring_metadata: { clientRef: 'qa-draft', sourceType: 'ORIGINAL', distractorRationale: { A: 'trap' } } }],
      }), admin]);
      const cycle = (await one(`insert into exam_cycles (exam_id, cycle_year) values ($1, 2099) returning id::text id`, [qa])).id;
      const pattern = (await one(`insert into exam_patterns (exam_cycle_id, name, duration_minutes, total_questions, total_marks) values ($1, 'MOCK-SAFETY QA pattern', 30, 3, 6) returning id::text id`, [cycle])).id;
      const S1 = (await one(`insert into pattern_sections (pattern_id, subject_id, section_name, num_questions, marks_per_question, negative_mark, section_order) values ($1, $2, 'MS Section One', 2, 2, 0, 1) returning id::text id`, [pattern, A])).id;
      const S2 = (await one(`insert into pattern_sections (pattern_id, subject_id, section_name, num_questions, marks_per_question, negative_mark, section_order) values ($1, $2, 'MS Section Two', 1, 2, 0.25, 2) returning id::text id`, [pattern, B])).id;
      const k = await kindSql(one, 'SERIES');
      const tpl = (await one(`insert into mock_templates (exam_id, exam_cycle_id, pattern_id, title, slug, test_type${k.cols}) values ($1, $2, $3, 'MOCK-SAFETY QA template', 'mock-safety-qa-template', 'full_length'${k.vals}) returning id::text id`, [qa, cycle, pattern])).id;
      const mkMock = async (slug) => (await one(`insert into mock_tests (template_id, title, slug, duration_minutes, total_questions, total_marks, status) values ($1, $2, $3, 30, 0, 0, 'draft') returning id::text id`, [tpl, slug, slug])).id;
      const mock = await mkMock('mock-safety-qa-mock');
      const PLAN = JSON.stringify([{ pattern_section_id: S1, required: 2 }, { pattern_section_id: S2, required: 1 }]);
      const publish = (m, plan = PLAN) => q(`select public.fn_mock_publish($1, $2::jsonb, $3::uuid, 'qa-admin@courage-library.test') r`, [m, plan, admin]);
      const audits = async (m) => (await one(`select count(*)::int n from admin_audit_logs where action_type = 'MOCK_PUBLISH' and target_id = $1`, [m])).n;

      // ---------- ML-1 counts vs an independent count
      const indep = async (subject) => one(`select
          (select count(*)::int from questions q join canonical_taxonomy_nodes t on t.id = q.canonical_topic_id where q.exam_id = $1 and t.root_subject_id = $2) bank,
          (select count(distinct q.id)::int from questions q join canonical_taxonomy_nodes t on t.id = q.canonical_topic_id
             join question_versions v on v.question_id = q.id and v.is_current and v.lifecycle_status = 'PUBLISHED'
            where q.exam_id = $1 and t.root_subject_id = $2 and q.status = 'published' and public.fn_qf_version_is_servable(v.id)) eligible`, [qa, subject]);
      const counts = async () => Object.fromEntries((await q(`select subject_id::text s, in_bank, eligible from public.fn_mock_section_counts($1, $2::uuid[])`, [qa, [A, B]])).map((r) => [r.s, r]));
      const ml1 = async () => {
        const got = await counts();
        const ia = await indep(A);
        const ib = await indep(B);
        return got[A].in_bank === 2 && got[A].eligible === 1 && got[B].in_bank === 1 && got[B].eligible === 1
          && got[A].in_bank === ia.bank && got[A].eligible === ia.eligible && got[B].in_bank === ib.bank && got[B].eligible === ib.eligible;
      };
      chk('ML-1 counts = independent count (A: bank 2 / eligible 1 — the draft is in the bank, not eligible; B: 1 / 1)', await ml1(), JSON.stringify(await counts()));

      // ---------- ML-2 short publish writes nothing
      const shortRun = async () => {
        const r = await inSp(() => publish(mock));
        const secs = (await one(`select count(*)::int n from mock_sections where mock_test_id = $1`, [mock])).n;
        const st = (await one(`select status from mock_tests where id = $1`, [mock])).status;
        return { refused: !r.ok && /MOCK_SHORT/.test(r.msg) && /MS Section One/.test(r.msg) && !/MS Section Two/.test(r.msg), nothing: secs === 0 && st === 'draft' && (await audits(mock)) === 0, msg: r.msg };
      };
      const s2 = await shortRun();
      chk('ML-2 publish while S1 is short → MOCK_SHORT naming S1 only; nothing written (no section, still a draft, no audit)', s2.refused && s2.nothing, JSON.stringify(s2));

      // ---------- MN-1 / MN-2 (counting rule broken → ML-1 / ML-2 fail)
      const mn1 = await inSp(async () => {
        // "eligible" = every question of the exam on the subject, whatever its status (no version / status / key rule)
        await redefine('public.fn_mock_section_counts(uuid,uuid[])', [[` AND q.status = 'published'\n               AND public.fn_qf_version_is_servable(v.id))`, `)`], [`              JOIN public.question_versions v ON v.question_id = q.id AND v.is_current AND v.lifecycle_status = 'PUBLISHED'\n`, ``]]);
        const a = await ml1();
        const b = await shortRun();
        return { ml1: a, ml2: b.refused && b.nothing };
      }, { undo: true });
      // the builder's own insert re-check (rows inserted = required) is the second net: it still refuses the short section
      chk('MN-1 the eligible count re-created to count drafts → ML-1 FAILS (and the builder insert re-check still refuses the short section)', mn1.ok && mn1.v.ml1 === false && mn1.v.ml2 === true, JSON.stringify(mn1));
      const mn2 = await inSp(async () => {
        await redefine('public.fn_mock_section_counts(uuid,uuid[])', [[`WHERE q.exam_id = p_exam_id AND t.root_subject_id = s.sid AND q.status = 'published'`, `WHERE t.root_subject_id = s.sid AND q.status = 'published'`]]);
        return ml1();
      }, { undo: true });
      chk('MN-2 the eligible count without the exam filter → ML-1 FAILS (another exam\'s published questions counted)', mn2.ok && mn2.v === false, JSON.stringify(mn2));

      // ---------- ML-3 publish guard (+ MN-4)
      const guardRun = async () => {
        const upd = await inSp(() => q(`update mock_tests set status = 'published' where id = $1`, [mock]));
        const ins = await inSp(() => q(`insert into mock_tests (template_id, title, slug, duration_minutes, total_questions, total_marks, status) values ($1, 'x', 'mock-safety-qa-direct', 30, 3, 6, 'published')`, [tpl]));
        return !upd.ok && /MOCK_NOT_BUILT/.test(upd.msg) && !ins.ok && /MOCK_NOT_BUILT/.test(ins.msg);
      };
      chk('ML-3 publish guard: an unbuilt mock set to published → MOCK_NOT_BUILT; a mock inserted as published → refused', await guardRun());
      const mn4 = await inSp(async () => { await c.query('alter table public.mock_tests disable trigger trg_mock_tests_publish_guard'); return guardRun(); }, { undo: true });
      chk('MN-4 the publish guard disabled → ML-3 FAILS (an unbuilt mock is published)', mn4.ok && mn4.v === false, JSON.stringify(mn4));

      // ---------- ML-9 the plan is re-checked
      const foreign = (await one(`select ps.id::text id from pattern_sections ps where ps.pattern_id <> $1 limit 1`, [pattern])).id;
      const p9 = [
        await inSp(() => q(`select public.fn_mock_build($1, $2::jsonb)`, [mock, JSON.stringify([{ pattern_section_id: foreign, required: 1 }])])),
        await inSp(() => q(`select public.fn_mock_build($1, $2::jsonb)`, [mock, JSON.stringify([{ pattern_section_id: S2, required: 1 }, { pattern_section_id: S2, required: 1 }])])),
        await inSp(() => q(`select public.fn_mock_build($1, '[]'::jsonb)`, [mock])),
      ];
      chk('ML-9 the plan is re-checked: another pattern\'s section / a section twice / no section → refused',
        !p9[0].ok && /not a section of the mock's pattern/.test(p9[0].msg) && !p9[1].ok && /listed twice/.test(p9[1].msg) && !p9[2].ok && /no section/.test(p9[2].msg), JSON.stringify(p9.map((x) => x.msg)));

      // ---------- ML-4 build at publish
      await publishQaQuestion(q, TA, admin, 'MOCK-SAFETY A2');
      const pub = await inSp(() => publish(mock));
      const built = (pub.ok && pub.v[0].r) || {};
      const m4 = await one(`select status, published_at is not null pa, total_questions tq, total_marks::text tm from mock_tests where id = $1`, [mock]);
      const secs4 = await q(`select section_order o, section_name n, num_questions k, negative_mark::text neg from mock_sections where mock_test_id = $1 order by section_order`, [mock]);
      const qs4 = await mockQs(mock);
      chk('ML-4 publish builds: BUILT, 2 sections (2 + 1), 3 questions in order 1..3, totals 3 / 6 from the sections, published, one audit row',
        pub.ok && built.state === 'BUILT' && built.complete === true && secs4.length === 2 && secs4[0].k === 2 && secs4[1].k === 1
          && qs4.map((r) => r.question_order).join() === '1,2,3' && m4.status === 'published' && m4.pa && m4.tq === 3 && Number(m4.tm) === 6 && (await audits(mock)) === 1,
        JSON.stringify({ pub: pub.msg || built.state, m4, secs4, n: qs4.length }));

      // ---------- ML-5 negative mark (0 stays 0)
      const negOk = (secs, qs) => secs.length === 2 && Number(secs[0].neg) === 0 && Number(secs[1].neg) === 0.25
        && qs.filter((r) => r.section_order === 1).every((r) => Number(r.n) === 0) && qs.filter((r) => r.section_order === 2).every((r) => Number(r.n) === 0.25);
      chk('ML-5 negative mark: S1 section + questions 0 (never 0.5); S2 0.25', negOk(secs4, qs4), JSON.stringify({ secs4, qs4 }));
      const mn5 = await inSp(async () => {
        await redefine('public.fn_mock_build(uuid,jsonb)', [['v_ps.marks_per_question, v_ps.negative_mark)\n        RETURNING id INTO v_sec;', 'v_ps.marks_per_question, COALESCE(NULLIF(v_ps.negative_mark, 0), 0.5))\n        RETURNING id INTO v_sec;'], ['v_q + k.pos, v_ps.marks_per_question, v_ps.negative_mark', 'v_q + k.pos, v_ps.marks_per_question, COALESCE(NULLIF(v_ps.negative_mark, 0), 0.5)']]);
        // MOCK-MEDIUM (163, Q7): a second mock of the exam draws only questions no other mock holds — fresh ones (undone)
        await publishQaQuestion(q, TA, admin, 'MOCK-SAFETY A3');
        await publishQaQuestion(q, TA, admin, 'MOCK-SAFETY A4');
        await publishQaQuestion(q, TB, admin, 'MOCK-SAFETY B2');
        const m = await mkMock('mock-safety-qa-mock-mn5');
        await q(`select public.fn_mock_build($1, $2::jsonb)`, [m, PLAN]);
        return negOk(await q(`select section_order o, negative_mark::text neg from mock_sections where mock_test_id = $1 order by section_order`, [m]), await mockQs(m));
      }, { undo: true });
      chk('MN-5 the builder with the old 0 → 0.5 fallback → ML-5 FAILS', mn5.ok && mn5.v === false, JSON.stringify(mn5));

      // ---------- ML-6 the pick
      const expectS1 = (await q(`select v.id::text v from questions q join canonical_taxonomy_nodes t on t.id = q.canonical_topic_id
          join question_versions v on v.question_id = q.id and v.is_current and v.lifecycle_status = 'PUBLISHED'
         where q.exam_id = $1 and t.root_subject_id = $2 and q.status = 'published' and public.fn_qf_version_is_servable(v.id) order by q.created_at, q.id limit 2`, [qa, A])).map((r) => r.v);
      chk('ML-6 S1 holds the 2 oldest eligible QA-exam questions of A (created_at, id)', JSON.stringify(qs4.filter((r) => r.section_order === 1).map((r) => r.v)) === JSON.stringify(expectS1));

      // ---------- ML-7 never rebuilt
      const h4 = md5(qs4);
      const again = await inSp(() => q(`select public.fn_mock_build($1, $2::jsonb) r`, [mock, PLAN]));
      const again2 = await inSp(() => publish(mock));
      chk('ML-7 a built mock is never rebuilt: ALREADY_BUILT, same question ids; publish again → no new audit row',
        again.ok && again.v[0].r.state === 'ALREADY_BUILT' && md5(await mockQs(mock)) === h4 && again2.ok && (await audits(mock)) === 1, JSON.stringify({ again: again.msg || (again.v && again.v[0].r.state), same: md5(await mockQs(mock)) === h4, again2: again2.msg, audits: await audits(mock) }));
      const lock = (await one(`select prosrc from pg_proc where oid = 'public.fn_mock_build(uuid,jsonb)'::regprocedure`)).prosrc;
      const lockOk = (src) => /FOR UPDATE OF m;/.test(src) && src.indexOf('FOR UPDATE OF m;') < src.indexOf('INSERT INTO public.mock_sections');
      chk('ML-7b the builder locks the mock row (FOR UPDATE) before any insert (no double build)', lockOk(lock));
      const mn6 = await inSp(async () => {
        await redefine('public.fn_mock_build(uuid,jsonb)', [['       FOR UPDATE OF m;', '      ;']]);
        return lockOk((await one(`select prosrc from pg_proc where oid = 'public.fn_mock_build(uuid,jsonb)'::regprocedure`)).prosrc);
      }, { undo: true });
      chk('MN-6 the builder without its row lock → the lock check FAILS', mn6.ok && mn6.v === false, JSON.stringify(mn6));

      // ---------- ML-8 exam backstop (+ MN-3)
      const sec1 = (await one(`select id::text id from mock_sections where mock_test_id = $1 and section_order = 1`, [mock])).id;
      const other = (await one(`select v.id::text v from question_versions v where v.question_id = $1 and v.is_current`, [otherQ])).v;
      const mine = (await one(`select v.id::text v from questions q join question_versions v on v.question_id = q.id and v.is_current
          join canonical_taxonomy_nodes t on t.id = q.canonical_topic_id where q.exam_id = $1 and t.id = $2 and q.status = 'published' limit 1`, [qa, TB])).v;
      const backstop = async () => {
        const bad = await inSp(() => q(`insert into mock_questions (mock_test_id, mock_section_id, question_version_id, question_order, marks, negative_mark) values ($1, $2, $3, 98, 2, 0)`, [mock, sec1, other]), { undo: true });
        const good = await inSp(() => q(`insert into mock_questions (mock_test_id, mock_section_id, question_version_id, question_order, marks, negative_mark) values ($1, $2, $3, 99, 2, 0)`, [mock, sec1, mine]), { undo: true });
        return { refused: !bad.ok && /QF_EXAM_MISMATCH_IN_TEST/.test(bad.msg), accepted: good.ok, bad: bad.msg, good: good.msg };
      };
      const b8 = await backstop();
      chk('ML-8 exam backstop: another exam\'s question → QF_EXAM_MISMATCH_IN_TEST; a QA-exam question accepted', b8.refused && b8.accepted, JSON.stringify(b8));
      const mn3 = await inSp(async () => { await c.query(GUARD_087); const r = await backstop(); return r.refused; }, { undo: true });
      chk('MN-3 the backstop removed (087 guard) → ML-8 FAILS (the other exam\'s question is accepted)', mn3.ok && mn3.v === false, JSON.stringify(mn3));

      // ---------- ML-10 build state
      const fresh = await mkMock('mock-safety-qa-mock-fresh');
      const st1 = (await one(`select public.fn_mock_build_state($1) s`, [mock])).s;
      const st2 = (await one(`select public.fn_mock_build_state($1) s`, [fresh])).s;
      chk('ML-10 build state: the built mock complete (3 questions); a fresh draft not built', st1.complete === true && st1.questions === 3 && st2.built === false && st2.complete === false, JSON.stringify({ st1, st2 }));

      // ---------- ML-11 grants
      const g = await q(`select f, has_function_privilege('anon', f, 'EXECUTE') a, has_function_privilege('authenticated', f, 'EXECUTE') u, has_function_privilege('service_role', f, 'EXECUTE') s from unnest($1::text[]) f`, [FNS]);
      const asAuth = await asRole('authenticated', `select public.fn_mock_publish($1, '[]'::jsonb, null, '')`, [fresh]);
      chk('ML-11 grants: the four functions execute for service_role only; authenticated → 42501', g.every((r) => !r.a && !r.u && r.s) && !asAuth.ok && asAuth.code === '42501', JSON.stringify({ g, asAuth: asAuth.code }));

      // ---------- ML-12 the mocks that existed before the run
      const changed = [];
      // VACUOUS-GUARD (owner 2026-12-10): after CONTENT-PURGE-1 no mock exists before the run, so the gate's own PUBLISHED
      // fixture mocks join the set (fingerprinted now, then the same never-rebuilt / unchanged rule) — ML-12 fails on 0 checked
      const own = await q(`select id::text id, slug from mock_tests where slug like 'mock-safety-qa-%' and status = 'published' order by slug`);
      for (const m of own) before[m.id] = md5(await mockQs(m.id));
      const checked = [...existing, ...own];
      for (const m of checked) {
        const r = await inSp(() => q(`select public.fn_mock_build($1, '[{"pattern_section_id":"00000000-0000-0000-0000-000000000000","required":1}]'::jsonb) r`, [m.id]), { undo: true });
        if (r.ok && r.v[0].r.state !== 'ALREADY_BUILT') changed.push(`${m.slug}: ${r.v[0].r.state}`);
        if (md5(await mockQs(m.id)) !== before[m.id]) changed.push(`${m.slug}: questions changed`);
      }
      const incomplete = (await q(`select slug from mock_tests m where m.status = 'published' and not m.is_dynamic and not (public.fn_mock_build_state(m.id) ->> 'complete')::boolean`)).map((r) => r.slug);
      chk(`ML-12 the ${existing.length} mock(s) that existed + the gate's ${own.length} published fixture mock(s): questions unchanged, never rebuilt; every published static mock complete`,
        checked.length > 0 && own.length > 0 && changed.length === 0 && incomplete.length === 0, JSON.stringify({ checked: checked.length, changed, incomplete }));

      // ---------- ML-13 SECTION-CARDS on the gate's OWN QA pattern
      // RETIRED (owner E3, 2026-12-10): the real-row baseline "SSC GD's active pattern, bank > 0" — CONTENT-PURGE-1 empties
      // every exam's bank. The same rule (fn_mock_section_counts' bank and eligible = an independent count per section) is
      // proven on the fixture pattern above: published, DRAFT and another exam's question on its subjects, so the bank
      // (all of this exam's questions) is larger than the eligible count (published + servable) by construction.
      const gd = await q(`select ps.section_name, ps.subject_id::text s, $2::text e from pattern_sections ps where ps.pattern_id = $1 order by ps.section_order`, [pattern, qa]);
      const bad13 = [];
      let bank13 = 0;
      let pub13 = 0;
      if (gd.length) {
        const got = Object.fromEntries((await q(`select subject_id::text s, in_bank, eligible from public.fn_mock_section_counts($1, $2::uuid[])`, [gd[0].e, gd.map((r) => r.s)])).map((r) => [r.s, r]));
        for (const r of gd) {
          const iq = await one(`select
              (select count(*)::int from questions q join canonical_taxonomy_nodes t on t.id = q.canonical_topic_id where q.exam_id = $1 and t.root_subject_id = $2) bank,
              (select count(distinct q.id)::int from questions q join canonical_taxonomy_nodes t on t.id = q.canonical_topic_id
                 join question_versions v on v.question_id = q.id and v.is_current and v.lifecycle_status = 'PUBLISHED'
                where q.exam_id = $1 and t.root_subject_id = $2 and q.status = 'published' and public.fn_qf_version_is_servable(v.id)) pub`, [r.e, r.s]);
          bank13 += iq.bank;
          pub13 += iq.pub;
          if (!got[r.s] || got[r.s].in_bank !== iq.bank || got[r.s].eligible !== iq.pub) bad13.push(`${r.section_name}: ${JSON.stringify(got[r.s])} vs bank ${iq.bank} / published ${iq.pub}`);
        }
      }
      chk(`ML-13 SECTION-CARDS: the QA pattern's ${gd.length} section(s) — bank and published = an independent count; bank ${bank13} > published ${pub13} > 0 (a DRAFT is in the bank, not eligible)`,
        gd.length > 0 && pub13 > 0 && bank13 > pub13 && bad13.length === 0, bad13.join(' | ') || `sections ${gd.length}, bank ${bank13}, published ${pub13}`);
    });
  } catch (e) {
    chk('MOCK-SAFETY-LIVE ran', false, `${e.code || ''} ${e.message}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`\nMOCK-SAFETY-LIVE: ${ok ? `${n}/${n} passed` : 'FAILURES'}${PRE ? ' (--pre)' : ''}${LOCAL ? ' (local)' : ''}`);
  process.exit(ok ? 0 : 1);
})();
