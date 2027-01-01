#!/usr/bin/env node
/**
 * PASSAGE-GROUPS P2a (migration 192) — the mock builder takes passage sets whole. ONE transaction, always rolled back.
 *
 * Modes:
 *   (default)  the throwaway local PostgreSQL on 127.0.0.1 (--port=54392, scripts/db/local-pg.cjs), 190 + 192 applied;
 *              also the rollback round trip and the preflight re-run (inside the transaction)
 *   --live     PASSAGE-GROUPS-P2A-LIVE (CI live job, shard dbtail): the project database, AFTER 192 is applied
 *   --pre      the project database BEFORE 192: the migration is applied inside the transaction first (rolled back)
 * Live / pre never write a real row: the QA exam (_qa-exam-guard), the permanent QA bank topic (migration 166), the QA admin
 * as actor, its own cycle year 2072 (CYCLE_YEARS 'PASSAGE-GROUPS-P2A'), everything rolled back.
 *
 * Checks
 *   B-0  security: the three new functions INVOKER + service_role only; the four replaced bodies keep their class; anon /
 *        authenticated cannot call the builder or the counts; fn_qf_version_is_servable is the 196 body (CA-8.4; E-6 owner-named md5)
 *   B-1  a set goes in whole, oldest first, in passage order, before younger singles; the built mock is complete and publishes
 *   B-2  a set that does not fit the section is skipped (never cut); younger singles fill the section
 *   B-3  the pattern's maximum: 1 → the second set is skipped; 0 → no set at all; the setting is 2 by default
 *   B-4  MOCK_SHORT stays exact: singles + one set of 6 for a section of (singles + 5) → refused, nothing written
 *   B-5  a broken set never publishes: a lone member / a set split over two sections / out of order → MOCK_NOT_BUILT
 *   B-6  the guard: a member of a published set enters a mock; servable still refuses it (P2a: practice, Memory Lock, the
 *        drill, battles unchanged); a single is no "set member"
 *   B-7  without a set the pick is the 163 pick (same questions, same order)
 *   B-8  readiness counts include the questions of a whole set, none with the maximum 0
 *   B-9  a set over two subjects is never taken (all its questions must be in the section's subject)
 *   L-1  (local) a second apply is refused by the preflight; the rollback restores the 161 / 163 bodies byte-exactly
 *   NC-1 … NC-4 negative controls (a broken copy of one function inside a savepoint): each named check FAILS — local and
 *        --pre only (a redefinition is DDL: LIVE-GATE-NO-DDL); --live prints B-0 … B-9 (11 checks)
 */
require('./safe-net.cjs');
const { kindSql } = require('../live/_mock-kind.cjs'); // MOCK-RULES 2a (193): mock_kind when the column exists
const { safeBegin } = require('./live-safety.cjs');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Client } = require('pg');

const LIVE = process.argv.includes('--live');
const PRE = process.argv.includes('--pre');
const REMOTE = LIVE || PRE;
const NAME = LIVE ? 'PASSAGE-GROUPS-P2A-LIVE' : PRE ? 'PASSAGE-GROUPS-P2A-PRE' : 'PASSAGE-GROUPS-P2A-LOCAL';
const ROOT = path.resolve(__dirname, '..', '..');
const PORT = Number((process.argv.find((a) => a.startsWith('--port=')) || '').slice(7) || 54392);
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const MIG = read('supabase/migrations/20261227000192_passage_groups_p2a.sql');
const ROLL = read('docs/database/rollback/192_rollback.sql');
const SERVABLE_196 = '864e6a329f69d80c4ff3b647301209b5'; // CA-8.4 196 (was the 190 body 7626d8dc49bb32f095e6f89826a42042); owner E-6 1 Jan 2027
const OLD = { build: 'cad81f13896ab82263ec2e5c5f369424', state: '5a178ad353176976b08d97e9ee1ecdc2', guard: '4de721a3d397dfc8f67bd915eefe6922', elig: '0ffa1190b7e5191be71a30b62873f90f' };
const SIG = { build: 'public.fn_mock_build(uuid,jsonb)', state: 'public.fn_mock_build_state(uuid)', guard: 'public.fn_qf_guard_mock_question_version()', elig: 'public.fn_mock_eligible_counts(uuid,uuid[])' };
const NEW_FNS = ['public.fn_qf_passage_member_servable(uuid)', 'public.fn_mock_section_pick(uuid,uuid,text,uuid,integer,integer)', 'public.fn_mock_sets_whole(uuid)'];
const YEAR = 2072;
const RUN = crypto.randomBytes(4).toString('hex');

let passed = 0;
let failed = 0;
let collect = null;
const check = (name, ok, detail = '') => {
  if (collect) {
    if (!ok) collect.push(name.split(' ')[0]);
    return;
  }
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 700)}`}`);
};

(async () => {
  const c = REMOTE ? new Client({ ...require('./_db-env.cjs').dbTarget().pg, port: 6543 }) : new Client({ host: '127.0.0.1', port: PORT, user: 'postgres', database: 'postgres' });
  c.on('error', () => {});
  await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  let sp = 0;
  /** run fn inside a savepoint; undo: always roll it back; returns { ok, v, msg } */
  const inSp = async (fn, { undo = false } = {}) => {
    const n = `s${++sp}`;
    await c.query(`SAVEPOINT ${n}`);
    try {
      const v = await fn();
      await c.query(undo ? `ROLLBACK TO SAVEPOINT ${n}` : `RELEASE SAVEPOINT ${n}`);
      return { ok: true, v };
    } catch (e) {
      await c.query(`ROLLBACK TO SAVEPOINT ${n}`);
      return { ok: false, msg: e.message };
    }
  };
  const md5def = async (sig) => (await q('select md5(pg_get_functiondef($1::regprocedure)) m', [sig]))[0].m;
  const isApplied = async () => (await q(`select count(*)::int n from information_schema.columns where table_schema = 'public' and table_name = 'exam_patterns' and column_name = 'max_passage_sets_per_section'`))[0].n === 1;

  await safeBegin(c);
  try {
    let applied = await isApplied();
    if (LIVE && !applied) {
      console.log('BLOCKED: 192 is not applied; run --pre before the apply');
      process.exit(2);
    }
    if (PRE && applied) {
      console.log('BLOCKED: 192 is already applied; use --live');
      process.exit(2);
    }
    if (!REMOTE && !applied) {
      console.log('BLOCKED: apply 190 + 192 to the local copy first (node scripts/db/local-pg.cjs apply --file=… --port=…)');
      process.exit(2);
    }
    if (PRE) {
      const pins = Object.fromEntries(await Promise.all(Object.entries(SIG).map(async ([k, s]) => [k, await md5def(s)])));
      const r = await inSp(() => c.query(MIG));
      check('B-0p the migration applies inside the transaction (preflight pins = the live definitions)', r.ok, `${r.msg} · live ${JSON.stringify(pins)}`);
      if (!r.ok) throw Object.assign(new Error('stop'), { stop: true });
      applied = true;
    }

    // ---------- fixtures
    const { assertQaExam, QA_EXAM } = require('../live/_qa-exam-guard.cjs');
    const { publishQaQuestions } = require('../live/_qa-course.cjs');
    const [exam] = REMOTE
      ? await q(`select id::text id, slug from public.exams where slug = $1`, [QA_EXAM])
      : await q(`select e.id::text id, e.slug from public.exams e join public.exam_categories ec on ec.id = e.category_id where not ec.is_internal and not e.require_subtopic_on_publish order by e.slug limit 1`);
    if (REMOTE && exam) await assertQaExam(q, exam.id);
    const topicId = REMOTE
      ? await require('../live/_qa-mock.cjs').qaBankTopic(q)
      : (await q(`select t.id::text id from public.topics t join public.canonical_taxonomy_nodes n on n.id = t.id where t.is_active and coalesce(n.metadata->>'source','') <> 'QA_FIXTURE' and n.root_subject_id is not null order by t.id limit 1`))[0]?.id;
    if (!exam || !topicId) {
      console.log('BLOCKED: no exam / topic');
      process.exit(2);
    }
    const [{ subj }] = await q(`select root_subject_id::text subj from public.canonical_taxonomy_nodes where id = $1`, [topicId]);
    // a second topic under ANOTHER root subject (B-9)
    const [other] = await q(`select t.id::text id from public.topics t join public.canonical_taxonomy_nodes n on n.id = t.id
        where t.is_active and n.root_subject_id is not null and n.root_subject_id <> $1 and coalesce(n.metadata->>'source','') <> 'QA_FIXTURE'
        order by t.id limit 1`, [subj]);
    let actor = '00000000-0000-4000-8000-0000000000bb';
    if (REMOTE) {
      const [admin] = await q(`select id::text id from auth.users where email = 'qa-admin@courage-library.test'`);
      if (!admin) {
        console.log('BLOCKED: the QA admin is missing');
        process.exit(2);
      }
      actor = admin.id;
    } else {
      await q(`insert into auth.users (id, aud, role) values ($1, 'authenticated', 'authenticated') on conflict do nothing`, [actor]);
    }
    const CHECKLIST = { correct_key_verified: true, explanation_correct: true, no_ambiguity: true, topic_correct: true, difficulty_sensible: true, provenance_verified: true, passage_checked: true };
    const KEYS = ['A', 'B', 'C', 'D'];
    let seq = 0;
    const text = (seed) => {
      let s = `${seed} ${RUN}. `;
      while (s.length < 400) s += `In ${seed} the river market opened before sunrise and the boatmen tied their boats in long rows. `;
      return s.slice(0, 400).trim();
    };
    /** a published set of n questions (all under `topic`), created_at = at; returns { pv, pid, vids (passage order) } */
    const pubSet = async (n, at, topic = topicId, topics = null) => {
      const key = `P2A${RUN}${++seq}`.slice(0, 32);
      const s = {
        origin: 'CSV_IMPORT', contract_version: 'v', exam_id: exam.id, submitted_count: n,
        passage: { key, kind: 'reading', title: null, text: text(`Set ${seq}`), language: 'en', pyq: null },
        items: Array.from({ length: n }, (_, i) => ({
          client_ref: `r${i + 1}`, target_topic_id: topics ? topics[i] : topic, stem: `Set ${seq} question ${i + 1} ${RUN}`, difficulty: 'medium',
          options: ['first', 'second', 'third', 'fourth'].map((t, k) => ({ key: KEYS[k], text: `${t} ${seq}-${i + 1}` })), correct_key: 'A',
          explanation_md: 'The passage says so in its second sentence; the other options contradict it.',
        })),
      };
      const [{ r }] = await q('select public.fn_import_passage_set($1::jsonb, $2::uuid) r', [JSON.stringify(s), actor]);
      const pv = r.passage_version_id;
      for (const [to, list] of [['IN_REVIEW', null], ['APPROVED', CHECKLIST]]) {
        await q('select public.fn_transition_passage_set($1::uuid,$2,$3::uuid,null,$4::jsonb)', [pv, to, actor, list ? JSON.stringify(list) : null]);
      }
      await q('select public.fn_publish_passage_set($1::uuid,$2::uuid)', [pv, actor]);
      const [{ pid }] = await q('select passage_id::text pid from public.passage_versions where id = $1', [pv]);
      await q('update public.passages set created_at = $2 where id = $1', [pid, at]);
      const vids = (await q('select id::text id from public.question_versions where passage_version_id = $1 order by passage_position', [pv])).map((x) => x.id);
      return { pv, pid, vids };
    };
    /** n published single questions, created_at = at + i minutes; returns version ids in age order */
    const pubSingles = async (n, at) => {
      const tags = Array.from({ length: n }, (_, i) => `P2A single ${RUN} ${++seq}-${i}`);
      const xs = await publishQaQuestions(q, topicId, actor, tags, { examId: exam.id });
      for (const [i, x] of xs.entries()) await q(`update public.questions set created_at = $2::timestamptz + make_interval(mins => $3) where id = $1`, [x.qid, at, i]);
      return xs.map((x) => x.vid);
    };
    // one cycle + pattern + template (setting changed per check)
    const [cy] = await q(`insert into public.exam_cycles (exam_id, cycle_year) values ($1, $2) returning id::text id`, [exam.id, YEAR]);
    const [pt] = await q(`insert into public.exam_patterns (exam_cycle_id, name, duration_minutes, total_questions, total_marks) values ($1, 'P2A QA pattern', 30, 1, 2) returning id::text id, max_passage_sets_per_section m`, [cy.id]);
    const [ps] = await q(`insert into public.pattern_sections (pattern_id, subject_id, section_name, num_questions, marks_per_question, negative_mark, section_order)
        values ($1, $2, 'P2A Section', 1, 2, 0.5, 1) returning id::text id`, [pt.id, subj]);
    const [ps2] = await q(`insert into public.pattern_sections (pattern_id, subject_id, section_name, num_questions, marks_per_question, negative_mark, section_order)
        values ($1, $2, 'P2A Section two', 1, 2, 0.5, 2) returning id::text id`, [pt.id, subj]);
    const k = await kindSql(q, 'OTHER');
    const [tp] = await q(`insert into public.mock_templates (exam_id, exam_cycle_id, pattern_id, title, slug, test_type${k.cols}) values ($1, $2, $3, 'P2A QA template', $4, 'full_length'${k.vals}) returning id::text id`, [exam.id, cy.id, pt.id, `qa-fixture-run-p2a-template-${RUN}`]);
    let mocks = 0;
    const mkMock = async () => (await q(`insert into public.mock_tests (template_id, title, slug, duration_minutes, total_questions, total_marks, status) values ($1, $2, $2, 30, 0, 0, 'draft') returning id::text id`, [tp.id, `qa-fixture-run-p2a-${RUN}-${++mocks}`]))[0].id;
    const setMax = (n) => q('update public.exam_patterns set max_passage_sets_per_section = $2 where id = $1', [pt.id, n]);
    const build = (m, req, ids = [ps.id]) => inSp(() => q(`select public.fn_mock_build($1, $2::jsonb) r`, [m, JSON.stringify(ids.map((id) => ({ pattern_section_id: id, required: req })))]));
    const built = async (m) => (await q(`select mq.question_version_id::text v, mq.question_order o, mq.mock_section_id::text s from public.mock_questions mq where mq.mock_test_id = $1 order by mq.question_order`, [m]));
    const complete = async (m) => (await q(`select (public.fn_mock_build_state($1) ->> 'complete')::boolean c`, [m]))[0].c;
    const publishes = (m) => inSp(() => q(`update public.mock_tests set status = 'published', published_at = now() where id = $1`, [m]), { undo: true });
    const pick = async (m, req, max) => (await q(`select question_version_id::text v from public.fn_mock_section_pick($1, $2, null, $3, $4, $5) order by pos`, [m, exam.id, subj, req, max])).map((x) => x.v);
    const T1990 = '1990-01-01T00:00:00Z';
    const T2099 = '2099-01-01T00:00:00Z';

    // ---------- B-0 security
    {
      const sec = await q(`select f, (select prosecdef from pg_proc where oid = f::regprocedure) d,
          has_function_privilege('anon', f, 'EXECUTE') a, has_function_privilege('authenticated', f, 'EXECUTE') u, has_function_privilege('service_role', f, 'EXECUTE') s
          from unnest($1::text[]) f`, [[...NEW_FNS, SIG.build, SIG.state, SIG.guard, SIG.elig]]);
      const by = Object.fromEntries(sec.map((r) => [r.f, r]));
      const ok = NEW_FNS.every((f) => by[f] && !by[f].d && !by[f].a && !by[f].u && by[f].s)
        && by[SIG.build].d && by[SIG.state].d && by[SIG.guard].d && !by[SIG.elig].d
        && !by[SIG.build].a && !by[SIG.build].u && !by[SIG.elig].a && !by[SIG.elig].u
        && (await md5def('public.fn_qf_version_is_servable(uuid)')) === SERVABLE_196;
      check('B-0 security: 3 new INVOKER functions for service_role only; the 4 replaced bodies keep their class; anon / authenticated cannot build or count; servable = the 196 body', ok, JSON.stringify(sec));
      check('B-0b the pattern setting defaults to 2', pt.m === 2, String(pt.m));
    }

    // ---------- the scenarios (each in a savepoint, undone; NC-n re-run them against a broken copy)
    const SCEN = {
      'B-1': async () => {
        const A = await pubSet(5, T1990);
        const s = await pubSingles(2, '1990-01-02T00:00:00Z');
        const m = await mkMock();
        const r = await build(m, 7);
        const b = await built(m);
        const pub = await publishes(m);
        return { ok: r.ok && JSON.stringify(b.map((x) => x.v)) === JSON.stringify([...A.vids, ...s]) && (await complete(m)) && pub.ok, detail: { msg: r.msg, b: b.length, pub: pub.msg } };
      },
      'B-2': async () => {
        await pubSet(5, T1990);
        const s = await pubSingles(4, '1990-01-02T00:00:00Z');
        const m = await mkMock();
        const r = await build(m, 4);
        const b = await built(m);
        return { ok: r.ok && JSON.stringify(b.map((x) => x.v)) === JSON.stringify(s), detail: { msg: r.msg, b: b.length } };
      },
      'B-3': async () => {
        const A = await pubSet(2, T1990);
        await pubSet(2, '1990-01-01T01:00:00Z');
        const s = await pubSingles(4, '1990-01-02T00:00:00Z');
        // maximum 0 first, undone (a built mock's questions are never reused by another mock of the exam)
        await setMax(0);
        const z = await inSp(async () => {
          const m0 = await mkMock();
          const p0 = await pick(m0, 4, 0);
          const r0 = await build(m0, 4);
          return { p0, r0, b0: (await built(m0)).map((x) => x.v) };
        }, { undo: true });
        await setMax(1);
        const m1 = await mkMock();
        const r1 = await build(m1, 6);
        const b1 = (await built(m1)).map((x) => x.v);
        await setMax(2);
        const zero = z.ok && z.v.r0.ok && JSON.stringify(z.v.b0) === JSON.stringify(s) && JSON.stringify(z.v.p0) === JSON.stringify(s);
        return { ok: r1.ok && JSON.stringify(b1) === JSON.stringify([...A.vids, ...s]) && zero, detail: { r1: r1.msg, b1: b1.length, z } };
      },
      'B-4': async () => {
        const m = await mkMock();
        const have = (await pick(m, 100000, 0)).length; // the singles already in the bank for this section (live: QA bank)
        await pubSet(6, T2099); // the youngest unit: every single comes first
        const r = await build(m, have + 5);
        const b = await built(m);
        return { ok: !r.ok && /MOCK_SHORT/.test(r.msg) && b.length === 0, detail: { msg: r.msg, have, b: b.length } };
      },
      'B-5': async () => {
        const A = await pubSet(3, T1990);
        const mk = async () => {
          const m = await mkMock();
          const [s1] = await q(`insert into public.mock_sections (mock_test_id, subject_id, section_name, section_order, num_questions, marks_per_question, negative_mark) values ($1, $2, 'S1', 1, 3, 2, 0.5) returning id::text id`, [m, subj]);
          const [s2] = await q(`insert into public.mock_sections (mock_test_id, subject_id, section_name, section_order, num_questions, marks_per_question, negative_mark) values ($1, $2, 'S2', 2, 3, 2, 0.5) returning id::text id`, [m, subj]);
          return { m, s1: s1.id, s2: s2.id };
        };
        const ins = (m, s, v, o) => q(`insert into public.mock_questions (mock_test_id, mock_section_id, question_version_id, question_order, marks, negative_mark) values ($1, $2, $3, $4, 2, 0.5)`, [m, s, v, o]);
        const fill = await pubSingles(5, '1990-02-01T00:00:00Z');
        // lone member: S1 = member 1 + 2 singles, S2 = 3 singles
        const a = await mk();
        await ins(a.m, a.s1, A.vids[0], 1); await ins(a.m, a.s1, fill[0], 2); await ins(a.m, a.s1, fill[1], 3);
        await ins(a.m, a.s2, fill[2], 4); await ins(a.m, a.s2, fill[3], 5); await ins(a.m, a.s2, fill[4], 6);
        const lone = await publishes(a.m);
        // split: S1 = members 1, 2 + single; S2 = member 3 + 2 singles
        const b = await mk();
        await ins(b.m, b.s1, A.vids[0], 1); await ins(b.m, b.s1, A.vids[1], 2); await ins(b.m, b.s1, fill[0], 3);
        await ins(b.m, b.s2, A.vids[2], 4); await ins(b.m, b.s2, fill[1], 5); await ins(b.m, b.s2, fill[2], 6);
        const split = await publishes(b.m);
        // out of order: S1 = members 2, 1, 3; S2 = 3 singles
        const d = await mk();
        await ins(d.m, d.s1, A.vids[1], 1); await ins(d.m, d.s1, A.vids[0], 2); await ins(d.m, d.s1, A.vids[2], 3);
        await ins(d.m, d.s2, fill[0], 4); await ins(d.m, d.s2, fill[1], 5); await ins(d.m, d.s2, fill[2], 6);
        const order = await publishes(d.m);
        // whole + in order: publishes
        const e = await mk();
        await ins(e.m, e.s1, A.vids[0], 1); await ins(e.m, e.s1, A.vids[1], 2); await ins(e.m, e.s1, A.vids[2], 3);
        await ins(e.m, e.s2, fill[0], 4); await ins(e.m, e.s2, fill[1], 5); await ins(e.m, e.s2, fill[2], 6);
        const whole = await publishes(e.m);
        const nb = (r) => !r.ok && /MOCK_NOT_BUILT/.test(r.msg);
        return { ok: nb(lone) && nb(split) && nb(order) && whole.ok, detail: { lone: lone.msg, split: split.msg, order: order.msg, whole: whole.msg } };
      },
      'B-6': async () => {
        const A = await pubSet(2, T1990);
        const [single] = await pubSingles(1, T1990);
        const [r] = await q(`select public.fn_qf_passage_member_servable($1) ms, public.fn_qf_version_is_servable($1) sv, public.fn_qf_passage_member_servable($2) single_ms, public.fn_qf_version_is_servable($2) single_sv`, [A.vids[0], single]);
        const m = await mkMock();
        const [sec] = await q(`insert into public.mock_sections (mock_test_id, subject_id, section_name, section_order, num_questions, marks_per_question, negative_mark) values ($1, $2, 'S1', 1, 2, 2, 0.5) returning id::text id`, [m, subj]);
        const ins = await inSp(() => q(`insert into public.mock_questions (mock_test_id, mock_section_id, question_version_id, question_order, marks, negative_mark) values ($1, $2, $3, 1, 2, 0.5)`, [m, sec.id, A.vids[0]]), { undo: true });
        return { ok: r.ms === true && r.sv === false && r.single_ms === false && r.single_sv === true && ins.ok, detail: { r, ins: ins.msg } };
      },
      'B-7': async () => {
        const s = await pubSingles(3, T1990);
        const m = await mkMock();
        const mine = await pick(m, 3, 2);
        const old = (await q(`select v.id::text v from public.questions q
            join public.canonical_taxonomy_nodes t on t.id = q.canonical_topic_id
            join public.question_versions v on v.question_id = q.id and v.is_current and v.lifecycle_status = 'PUBLISHED'
           where q.exam_id = $1 and t.root_subject_id = $2 and q.status = 'published' and public.fn_qf_version_is_servable(v.id)
             and public.fn_mock_medium_fits(null, $2, v.language) and not public.fn_mock_question_used_elsewhere($3, $1, null, q.id)
           order by q.created_at, q.id limit 3`, [exam.id, subj, m])).map((x) => x.v);
        return { ok: JSON.stringify(mine) === JSON.stringify(old) && JSON.stringify(mine) === JSON.stringify(s), detail: { mine, old } };
      },
      'B-8': async () => {
        const m = await mkMock();
        const cnt = async () => (await q(`select in_medium, eligible from public.fn_mock_eligible_counts($1, $2::uuid[])`, [m, [subj]]))[0];
        const before = await cnt();
        await pubSet(4, T1990);
        const after = await cnt();
        await setMax(0);
        const none = await cnt();
        await setMax(2);
        return { ok: after.eligible === before.eligible + 4 && after.in_medium === before.in_medium + 4 && none.eligible === before.eligible, detail: { before, after, none } };
      },
      'B-9': async () => {
        if (!other) return { ok: true, detail: 'no second subject in this database (skipped)' };
        const X = await pubSet(2, T1990, topicId, [topicId, other.id]);
        const m = await mkMock();
        const p = await pick(m, 5, 2);
        return { ok: !p.includes(X.vids[0]) && !p.includes(X.vids[1]), detail: { picked: p.length } };
      },
    };
    const LABEL = {
      'B-1': 'B-1 a set goes in whole, oldest first, in passage order, before younger singles; the mock is complete and publishes',
      'B-2': 'B-2 a set that does not fit is skipped (never cut); younger singles fill the section',
      'B-3': 'B-3 the pattern maximum: 1 → the second set is skipped; 0 → no set at all',
      'B-4': 'B-4 MOCK_SHORT stays exact (section = singles + 5, one set of 6) → refused, nothing written',
      'B-5': 'B-5 a broken set never publishes: lone member / split over two sections / out of order → MOCK_NOT_BUILT; whole + in order publishes',
      'B-6': 'B-6 a member of a published set enters a mock; servable still refuses it (P2a); a single is no set member',
      'B-7': 'B-7 without a set the pick is the 163 pick (same questions, same order)',
      'B-8': 'B-8 readiness counts include the questions of a whole set; none with the maximum 0',
      'B-9': 'B-9 a set over two subjects is never taken',
    };
    const run = async (name) => {
      const r = await inSp(SCEN[name], { undo: true });
      return r.ok ? r.v : { ok: false, detail: r.msg };
    };
    for (const name of Object.keys(SCEN)) {
      const r = await run(name);
      check(LABEL[name], r.ok, JSON.stringify(r.detail));
    }

    // ---------- negative controls: a broken copy of one function (inside a savepoint) → the named check FAILS
    const redefine = async (sig, swaps) => {
      let d = (await q('select pg_get_functiondef($1::regprocedure) d', [sig]))[0].d;
      for (const [a, b] of swaps) {
        if (!d.includes(a)) throw new Error(`NC anchor missing in ${sig}: ${a.slice(0, 60)}`);
        d = d.replace(a, b);
      }
      await c.query(d);
    };
    const NCS = [
      ['NC-1 the fit rule removed (a set is cut) → B-2 FAILS', 'B-2', 'public.fn_mock_section_pick(uuid,uuid,text,uuid,integer,integer)', [['ELSIF v_sets < v_max AND u.n <= v_left THEN', 'ELSIF v_sets < v_max THEN']]],
      ['NC-2 the maximum removed → B-3 FAILS', 'B-3', 'public.fn_mock_section_pick(uuid,uuid,text,uuid,integer,integer)', [['ELSIF v_sets < v_max AND u.n <= v_left THEN', 'ELSIF u.n <= v_left THEN'], ['WHERE v_max > 0 AND pa.exam_id', 'WHERE pa.exam_id']]],
      ['NC-3 the order rule removed from fn_mock_sets_whole → B-5 FAILS', 'B-5', 'public.fn_mock_sets_whole(uuid)', [['          OR count(DISTINCT mq.question_order - v.passage_position) <> 1);', '          OR false);']]],
      ['NC-4 the guard refuses set members again → B-1 FAILS', 'B-1', SIG.guard, [['IF NOT (public.fn_qf_version_is_servable(NEW.question_version_id) OR public.fn_qf_passage_member_servable(NEW.question_version_id)) THEN', 'IF NOT public.fn_qf_version_is_servable(NEW.question_version_id) THEN']]],
    ];
    // LIVE-GATE-NO-DDL (LIVE-ISOLATION-1 I-5): a broken copy is DDL — local and --pre only, never in the CI live run
    for (const [label, target, sig, swaps] of LIVE ? [] : NCS) {
      const r = await inSp(async () => {
        await redefine(sig, swaps);
        return (await run(target)).ok;
      }, { undo: true });
      check(label, r.ok && r.v === false, JSON.stringify(r));
    }

    // ---------- local only: preflight re-run + rollback round trip
    if (!REMOTE) {
      const again = await inSp(() => c.query(MIG), { undo: true });
      check('L-1 a second apply is refused by the preflight', !again.ok && /PASSAGE_GROUPS_192_PREFLIGHT: 192 is already/.test(again.msg), again.msg);
      const rb = await inSp(async () => {
        await c.query(ROLL);
        const now = Object.fromEntries(await Promise.all(Object.entries(SIG).map(async ([k, s]) => [k, await md5def(s)])));
        const left = (await q(`select count(*)::int n from unnest($1::text[]) f where to_regprocedure(f) is not null`, [NEW_FNS]))[0].n;
        const col = await isApplied();
        await c.query(MIG); // and 192 applies again on top of the restored bodies
        return { now, left, col, reapplied: await isApplied() };
      }, { undo: true });
      check('L-1b the rollback restores the 161 / 163 bodies byte-exactly, removes the 3 functions + the column; 192 applies again',
        rb.ok && JSON.stringify(rb.v.now) === JSON.stringify(OLD) && rb.v.left === 0 && !rb.v.col && rb.v.reapplied, JSON.stringify(rb));
    }
  } catch (e) {
    if (!e.stop) check(NAME, false, e.message);
  } finally {
    await c.query('ROLLBACK').catch(() => {});
    await c.end();
  }
  console.log(`\n${NAME}: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
})();
