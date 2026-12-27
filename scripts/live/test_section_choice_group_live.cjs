#!/usr/bin/env node
/**
 * SECTION-CHOICE-GROUP-LIVE (migration 161; owner Step 0 accepted 2026-12-06) — one rolled-back transaction.
 * Fixtures (all rolled back): on the internal QA exam (qa-syllabus-test) a cycle and a pattern with three sections —
 * N (subject A, normal), E and H (subjects B / C, choice group "lang", 1 question, 2 marks, −0.5 each) —, a full-length
 * template, QA questions published through the official path (A first, then B, then C), a synthetic student.
 *   SC-0  (--pre) the preflight md5 pins hold (the migration applies) and the rollback restores the 160 / 146
 *         definitions byte-exactly and drops both columns (in a savepoint, before any fixture)
 *   SC-2b no member of the group can be built (B and C empty) → MOCK_SHORT naming E and H (not N); nothing written
 *   SC-2  H empty, E full → BUILT and published: H listed EMPTY (0 questions), the build state complete, totals 2 / 4
 *   SC-1  both full → BUILT: choice_group "lang" copied on E and H (N NULL), totals 2 questions / 4 marks (N + ONE
 *         member), 3 questions numbered 1..3; a plan with ONE member (sectional) → a normal section (no group)
 *   SC-3  members unequal (H 1 mark) → MOCK_GROUP_UNEQUAL, nothing written
 *   SC-4  attempt inserts on the grouped mock: no choice → CHOICE_REQUIRED; both members / a foreign section / a normal
 *         section / the EMPTY member (other mock) → CHOICE_INVALID; one available member → accepted; a mock without
 *         groups: a choice → CHOICE_INVALID, NULL → accepted
 *   SC-5  as the student (JWT): an answer in the chosen member and in the normal section → written; in the OTHER member
 *         → 42501
 *   SC-6  UPDATE of chosen_section_ids (another member / NULL), as the service role → CHOICE_LOCKED
 *   SC-7  every mock that existed: the build state (complete, questions, sections) = the 160 definition's; no existing
 *         mock section grouped, no attempt with a choice; every published static mock complete
 *   SC-8  grants: the setter service_role only (authenticated → 42501); the trigger functions no client EXECUTE; the 3
 *         replaced functions keep SECURITY DEFINER + grants; the 4 new ones INVOKER
 *   SC-9  a pattern with a PUBLISHED mock: the setter / a direct UPDATE / a grouped INSERT → CHOICE_GROUP_LOCKED; a
 *         pattern without one: the setter writes the group + one PATTERN_SECTION_CHOICE_GROUP audit row
 *   SC-9b DELETE of a GROUPED section of a pattern with a published mock → CHOICE_GROUP_LOCKED (the row stays); a normal
 *         section of that pattern, and a grouped section of a pattern without a published mock → deleted as before
 *   SC-10 PINNED-GATES-1: the live fn_mock_build still holds the strings MOCK-SAFETY-LIVE's MN-5 / MN-6 replace
 * MOCK-MEDIUM (163, Q7): a new mock of the exam never reuses another mock's questions, so every fresh build (SC-2 / SC-1 and
 * their negative controls) first publishes one fresh question per section subject it needs (A + B; A + B + C).
 * Negative controls (each in a savepoint, undone; each must make its check FAIL):
 *   NC-1 the writable clause removed → SC-5 FAILS        NC-2 the lock trigger function a no-op → SC-6 FAILS
 *   NC-3 the builder summing every member → SC-1 FAILS   NC-4 the build state ignoring groups (160 body) → SC-2 FAILS
 *   NC-5 the pattern guard a no-op → SC-9 FAILS          NC-6 the delete guard a no-op → SC-9b FAILS
 * Run: node scripts/live/test_section_choice_group_live.cjs [--pre] | --local=<port> [--pre]
 *   --pre   161 is not applied yet: the transaction first runs the migration
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const { kindSql } = require('./_mock-kind.cjs'); // MOCK-RULES 2a (193): mock_kind when the column exists
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
const { qaTopic, publishQaQuestion } = require(path.join(ROOT, 'scripts/live/_qa-course.cjs'));
const { qaFixtureMockWithQuestions } = require(path.join(ROOT, 'scripts/live/_qa-mock.cjs'));

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261208000161_section_choice_group.sql'), 'utf8');
const RB = fs.readFileSync(path.join(ROOT, 'docs/database/rollback/161_rollback.sql'), 'utf8');
const M160 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261206000160_mock_safety_1.sql'), 'utf8');
// the 160 build state, as a temp function (SC-7 compares every existing mock against it)
const STATE_160 = (() => {
  const i = M160.indexOf('CREATE FUNCTION public.fn_mock_build_state(');
  return M160.slice(i, M160.indexOf('$function$;', i) + '$function$;'.length);
})();
const PIN = (fn) => (SQL.match(new RegExp(`'public\\.${fn}\\([^']*'::regprocedure\\)\\) <> '([0-9a-f]{32})'`)) || [])[1];
// the strings MOCK-SAFETY-LIVE's MN-5 / MN-6 replace in the live fn_mock_build
const ANCHORS = ['v_ps.marks_per_question, v_ps.negative_mark)\n        RETURNING id INTO v_sec;', 'v_q + k.pos, v_ps.marks_per_question, v_ps.negative_mark', '       FOR UPDATE OF m;'];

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
  /** as a role with JWT claims (the student); undone with the savepoint on an error, reset on success */
  const as = async (role, claims, s, p) => inSp(async () => {
    await c.query(`SET LOCAL ROLE ${role}`);
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    const r = await c.query(s, p);
    await c.query('RESET ROLE');
    await c.query(`select set_config('request.jwt.claims', '', true)`);
    return r.rowCount;
  });
  const redefine = async (sig, edits) => {
    let d = (await one(`select pg_get_functiondef($1::regprocedure) d`, [sig])).d;
    for (const [a, b] of edits) {
      if (!d.includes(a)) throw new Error(`negative control did not change ${sig}: ${a.slice(0, 60)}`);
      d = d.split(a).join(b);
    }
    await c.query(d);
  };
  const md5def = async (sig) => (await one(`select md5(pg_get_functiondef($1::regprocedure)) m`, [sig])).m;

  try {
    await withLiveTransaction(c, async () => {
      const present = (await one(`select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'test_attempts' and column_name = 'chosen_section_ids') p`)).p;
      if (PRE && present) throw Object.assign(new Error('--pre but test_attempts.chosen_section_ids exists (161 applied?) — run without --pre'), { code: 'PRE_BUT_PRESENT' });
      if (!PRE && !present) {
        chk('SC-0 migration 161 present', false, 'test_attempts.chosen_section_ids absent (161 not applied) — run with --pre');
        return;
      }

      // ---------- SC-7 (before): the existing mocks
      const existing = await q(`select id::text id, slug, status, is_dynamic from mock_tests order by slug`);
      if (PRE) {
        const before = {};
        const pins = { build: await md5def('public.fn_mock_build(uuid,jsonb)'), state: await md5def('public.fn_mock_build_state(uuid)'), writable: await md5def('public.fn_attempt_answer_writable(uuid,uuid)') };
        for (const m of existing) before[m.id] = (await one(`select total_questions tq, total_marks::text tm from mock_tests where id = $1`, [m.id]));
        const applied = await inSp(() => c.query(SQL));
        if (!applied.ok) {
          chk('SC-0 the migration applies (preflight md5 pins = the live definitions)', false, `${applied.code} ${applied.msg} · live md5 ${JSON.stringify(pins)} · pinned ${JSON.stringify({ build: PIN('fn_mock_build'), state: PIN('fn_mock_build_state'), writable: PIN('fn_attempt_answer_writable') })}`);
          return;
        }
        const rb = await inSp(async () => {
          await c.query(RB);
          const cols = (await one(`select count(*)::int n from information_schema.columns where table_schema = 'public' and ((table_name = 'mock_sections' and column_name = 'choice_group') or (table_name = 'test_attempts' and column_name = 'chosen_section_ids'))`)).n;
          return { build: await md5def('public.fn_mock_build(uuid,jsonb)'), state: await md5def('public.fn_mock_build_state(uuid)'), writable: await md5def('public.fn_attempt_answer_writable(uuid,uuid)'), cols };
        }, { undo: true });
        chk('SC-0 (--pre) the migration applies; the rollback restores the 160 / 146 definitions byte-exactly and drops both columns',
          rb.ok && rb.v.build === pins.build && rb.v.state === pins.state && rb.v.writable === pins.writable && rb.v.cols === 0, JSON.stringify({ pins, rb }));
        const totalsSame = [];
        for (const m of existing) {
          const now = await one(`select total_questions tq, total_marks::text tm from mock_tests where id = $1`, [m.id]);
          if (now.tq !== before[m.id].tq || now.tm !== before[m.id].tm) totalsSame.push(m.slug);
        }
        chk('SC-7a (--pre) applying 161 changes no mock\'s totals', totalsSame.length === 0, totalsSame.join(', '));
      }

      // ---------- SC-7 the existing mocks against the 160 build state
      await c.query(STATE_160.replace('CREATE FUNCTION public.fn_mock_build_state(', 'CREATE FUNCTION pg_temp.scg_state_160('));
      const diff = [];
      // VACUOUS-GUARD (owner 2026-12-10): after CONTENT-PURGE-1 no mock exists before the run — one UNGROUPED, built,
      // published fixture mock (2 sections, bank questions, rolled back) joins the set; SC-7 fails on 0 checked
      await c.query('savepoint scg_sc7'); // the fixture is undone right after SC-7: later checks count this exam's bank
      const sc7Admin = (await one(`select id::text id from auth.users where email = 'qa-admin@courage-library.test'`))?.id;
      const sc7 = sc7Admin ? await qaFixtureMockWithQuestions(q, 'SCG-SC7', sc7Admin, { count: 2, sections: 2, publish: true }) : null;
      const sc7Set = sc7 ? [...existing, { id: sc7.mockId, slug: sc7.slug }] : existing;
      for (const m of sc7Set) {
        const a = (await one(`select public.fn_mock_build_state($1) s`, [m.id])).s;
        const b = (await one(`select pg_temp.scg_state_160($1) s`, [m.id])).s;
        const strip = (s) => JSON.stringify({ built: s.built, complete: s.complete, questions: s.questions, sections: (s.sections || []).map((x) => [x.name, x.required, x.built]) });
        if (strip(a) !== strip(b)) diff.push(m.slug);
      }
      const grouped = (await one(`select (select count(*)::int from mock_sections where choice_group is not null) s, (select count(*)::int from test_attempts where chosen_section_ids is not null) a`));
      const incomplete = (await q(`select slug from mock_tests m where m.status = 'published' and not m.is_dynamic and not (public.fn_mock_build_state(m.id) ->> 'complete')::boolean`)).map((r) => r.slug);
      chk(`SC-7 the ${existing.length} existing mock(s) + 1 ungrouped fixture mock: build state = the 160 definition's; none grouped, no attempt with a choice; every published static mock complete`,
        !!sc7 && sc7Set.length > 0 && diff.length === 0 && grouped.s === 0 && grouped.a === 0 && incomplete.length === 0, JSON.stringify({ checked: sc7Set.length, diff, grouped, incomplete }));
      await c.query('rollback to savepoint scg_sc7');

      // ---------- SC-10 the MOCK-SAFETY-LIVE anchors
      const liveDef = (await one(`select pg_get_functiondef('public.fn_mock_build(uuid,jsonb)'::regprocedure) d`)).d;
      chk('SC-10 PINNED-GATES-1: the live fn_mock_build holds the strings MOCK-SAFETY-LIVE MN-5 / MN-6 replace', ANCHORS.every((a) => liveDef.includes(a)), ANCHORS.filter((a) => !liveDef.includes(a)).join(' | '));

      // ---------- fixtures
      let admin = (await one(`select id::text id from auth.users where email = 'qa-admin@courage-library.test'`))?.id;
      if (!admin && LOCAL) admin = (await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), 'qa-admin@courage-library.test', 'authenticated', 'authenticated') returning id::text id`)).id;
      if (!admin) throw new Error('the QA admin identity is missing');
      const student = (await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), 'scg-live-student-' || substr(md5(random()::text), 1, 8) || '@courage-library.test', 'authenticated', 'authenticated') returning id::text id`)).id;
      const STUDENT = ['authenticated', { sub: student, role: 'authenticated' }];
      const qa = (await one(`select id::text id from exams where slug = 'qa-syllabus-test'`)).id;
      const anchors = await q(`select distinct on (t.root_subject_id) t.id::text topic, t.root_subject_id::text subject from canonical_taxonomy_nodes t
          where t.node_type = 'TOPIC' and t.is_active and t.root_subject_id is not null order by t.root_subject_id, t.name limit 3`);
      if (anchors.length < 3) throw new Error('three subjects with an active topic are needed');
      const [A, B, Cs] = anchors.map((x) => x.subject);
      const TA = await qaTopic(q, anchors[0].topic, 'scg-qa-a', 'SCG QA topic A');
      const TB = await qaTopic(q, anchors[1].topic, 'scg-qa-b', 'SCG QA topic B');
      const TC = await qaTopic(q, anchors[2].topic, 'scg-qa-c', 'SCG QA topic C');
      await publishQaQuestion(q, TA, admin, 'SCG A1');
      const cycle = (await one(`insert into exam_cycles (exam_id, cycle_year) values ($1, 2098) returning id::text id`, [qa])).id;
      const mkPattern = async (name, cyc = cycle) => (await one(`insert into exam_patterns (exam_cycle_id, name, duration_minutes, total_questions, total_marks) values ($1, $2, 30, 2, 4) returning id::text id`, [cyc, name])).id;
      const pattern = await mkPattern('SCG QA pattern');
      const sec = async (p, subject, name, order, group, marks = 2) => (await one(`insert into pattern_sections (pattern_id, subject_id, section_name, num_questions, marks_per_question, negative_mark, section_order, choice_group)
          values ($1, $2, $3, 1, $4, 0.5, $5, $6) returning id::text id`, [p, subject, name, marks, order, group])).id;
      const N = await sec(pattern, A, 'SCG Normal', 1, null);
      const E = await sec(pattern, B, 'SCG English', 2, 'lang');
      const H = await sec(pattern, Cs, 'SCG Hindi', 3, 'lang');
      const k = await kindSql(one, 'SERIES');
      const tpl = (await one(`insert into mock_templates (exam_id, exam_cycle_id, pattern_id, title, slug, test_type${k.cols}) values ($1, $2, $3, 'SCG QA template', 'scg-qa-template', 'full_length'${k.vals}) returning id::text id`, [qa, cycle, pattern])).id;
      const mkMock = async (slug) => (await one(`insert into mock_tests (template_id, title, slug, duration_minutes, total_questions, total_marks, status) values ($1, $2, $3, 30, 0, 0, 'draft') returning id::text id`, [tpl, slug, slug])).id;
      const PLAN = JSON.stringify([{ pattern_section_id: N, required: 1 }, { pattern_section_id: E, required: 1 }, { pattern_section_id: H, required: 1 }]);
      const build = (m, plan = PLAN) => q(`select public.fn_mock_build($1, $2::jsonb) r`, [m, plan]);
      const publish = (m, plan = PLAN) => q(`select public.fn_mock_publish($1, $2::jsonb, $3::uuid, 'qa-admin@courage-library.test') r`, [m, plan, admin]);
      const secsOf = (m) => q(`select ms.id::text id, ms.section_name n, ms.choice_group g, ms.num_questions k, (select count(*)::int from mock_questions mq where mq.mock_section_id = ms.id) b
          from mock_sections ms where ms.mock_test_id = $1 order by ms.section_order`, [m]);
      const totals = (m) => one(`select status, total_questions tq, total_marks::text tm from mock_tests where id = $1`, [m]);

      // ---------- SC-2b no member buildable → MOCK_SHORT, nothing written
      const m0 = await mkMock('scg-qa-m0');
      const r0 = await inSp(() => build(m0));
      const w0 = (await one(`select count(*)::int n from mock_sections where mock_test_id = $1`, [m0])).n;
      chk('SC-2b no member of the group buildable → MOCK_SHORT naming E and H (not N); nothing written',
        !r0.ok && /MOCK_SHORT/.test(r0.msg) && /SCG English/.test(r0.msg) && /SCG Hindi/.test(r0.msg) && !/SCG Normal/.test(r0.msg) && w0 === 0, JSON.stringify({ msg: r0.msg, w0 }));

      // ---------- SC-2 H empty → built, H listed empty, complete, publishable
      await publishQaQuestion(q, TB, admin, 'SCG B1');
      const sc2 = async () => {
        // Q7 (163): fresh questions for N and E (H stays empty: C has none yet)
        await publishQaQuestion(q, TA, admin, `SCG A-fresh-${sp + 1}`);
        await publishQaQuestion(q, TB, admin, `SCG B-fresh-${sp + 1}`);
        const m = await mkMock(`scg-qa-m1-${++sp}`);
        const p = await inSp(() => publish(m));
        const s = await secsOf(m);
        const st = (await one(`select public.fn_mock_build_state($1) s`, [m])).s;
        const t = await totals(m);
        return { m, ok: p.ok && st.complete === true && t.status === 'published' && s.length === 3 && s[2].b === 0 && s[1].b === 1 && s[0].b === 1 && t.tq === 2 && Number(t.tm) === 4, detail: { msg: p.msg, s, st: st.complete, t } };
      };
      const s2 = await sc2();
      const m1 = s2.m;
      chk('SC-2 H empty, E full → BUILT + published; H listed EMPTY; build state complete; totals 2 / 4', s2.ok, JSON.stringify(s2.detail));
      const nc4 = await inSp(async () => {
        await c.query(STATE_160.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION'));
        return (await sc2()).ok;
      }, { undo: true });
      chk('NC-4 the build state ignoring groups (the 160 body) → SC-2 FAILS', nc4.ok && nc4.v === false, JSON.stringify(nc4));

      // ---------- SC-1 both full → one member counted, group copied
      await publishQaQuestion(q, TC, admin, 'SCG C1');
      const sc1 = async () => {
        // Q7 (163): fresh questions for N, E and H
        await publishQaQuestion(q, TA, admin, `SCG A-fresh-${sp + 1}`);
        await publishQaQuestion(q, TB, admin, `SCG B-fresh-${sp + 1}`);
        await publishQaQuestion(q, TC, admin, `SCG C-fresh-${sp + 1}`);
        const m = await mkMock(`scg-qa-m2-${++sp}`);
        const b = await inSp(() => publish(m));
        const s = await secsOf(m);
        const t = await totals(m);
        const orders = (await q(`select question_order o from mock_questions where mock_test_id = $1 order by 1`, [m])).map((r) => r.o).join();
        return { m, s, ok: b.ok && s.map((x) => x.g).join() === ',lang,lang' && s.every((x) => x.b === 1) && t.tq === 2 && Number(t.tm) === 4 && orders === '1,2,3', detail: { msg: b.msg, s, t, orders } };
      };
      const s1 = await sc1();
      const m2 = s1.m;
      const m3 = await mkMock('scg-qa-m3');
      const one3 = await inSp(() => build(m3, JSON.stringify([{ pattern_section_id: E, required: 1 }])));
      const s3secs = await secsOf(m3);
      const t3 = await totals(m3);
      chk('SC-1 both full → choice_group "lang" copied on E / H (N NULL), totals 2 / 4 (N + ONE member), questions 1..3; ONE member planned → a normal section',
        s1.ok && one3.ok && s3secs.length === 1 && s3secs[0].g === null && t3.tq === 1, JSON.stringify({ s1: s1.detail, one3: one3.msg, s3secs, t3 }));
      const nc3 = await inSp(async () => {
        await redefine('public.fn_mock_build(uuid,jsonb)', [['IF v_grp IS NULL OR NOT (v_grp = ANY (v_counted)) THEN', 'IF true THEN']]);
        return (await sc1()).ok;
      }, { undo: true });
      chk('NC-3 the builder summing every member → SC-1 FAILS', nc3.ok && nc3.v === false, JSON.stringify(nc3));

      // ---------- SC-3 unequal members refused
      const sc3 = await inSp(async () => {
        await q(`update pattern_sections set marks_per_question = 1 where id = $1`, [H]);
        const m = await mkMock('scg-qa-m4');
        const r = await inSp(() => build(m));
        const w = (await one(`select count(*)::int n from mock_sections where mock_test_id = $1`, [m])).n;
        return { refused: !r.ok && /MOCK_GROUP_UNEQUAL/.test(r.msg) && /lang/.test(r.msg), nothing: w === 0, msg: r.msg };
      }, { undo: true });
      chk('SC-3 members unequal (H 1 mark) → MOCK_GROUP_UNEQUAL; nothing written', sc3.ok && sc3.v.refused && sc3.v.nothing, JSON.stringify(sc3));

      // ---------- SC-4 the attempt insert check
      const S2 = Object.fromEntries(s1.s.map((x) => [x.n, x.id]));
      const S1 = Object.fromEntries((await secsOf(m1)).map((x) => [x.n, x.id]));
      const ins = (m, chosen) => inSp(() => q(`insert into test_attempts (user_id, mock_test_id, status, started_at, chosen_section_ids) values ($1, $2, 'in_progress', now(), $3::uuid[]) returning id::text id`, [student, m, chosen]), { undo: true });
      const tries = {
        none: await ins(m2, null),
        both: await ins(m2, [S2['SCG English'], S2['SCG Hindi']]),
        foreign: await ins(m2, [S1['SCG English']]),
        normal: await ins(m2, [S2['SCG Normal']]),
        unbuilt: await ins(m1, [S1['SCG Hindi']]),
        plainChoice: await ins(m3, [s3secs[0].id]),
        plainNull: await ins(m3, null),
      };
      const att = (await one(`insert into test_attempts (user_id, mock_test_id, status, started_at, chosen_section_ids) values ($1, $2, 'in_progress', now(), $3::uuid[]) returning id::text id`, [student, m2, [S2['SCG English']]])).id;
      const refused = (r, code) => !r.ok && new RegExp(code).test(r.msg);
      chk('SC-4 attempt insert: none → CHOICE_REQUIRED; both / foreign / normal / empty member → CHOICE_INVALID; one available member → accepted; no groups: a choice refused, NULL accepted',
        refused(tries.none, 'CHOICE_REQUIRED') && ['both', 'foreign', 'normal', 'unbuilt', 'plainChoice'].every((k) => refused(tries[k], 'CHOICE_INVALID')) && tries.plainNull.ok && Boolean(att),
        JSON.stringify(Object.fromEntries(Object.entries(tries).map(([k, v]) => [k, v.ok ? 'accepted' : v.msg.slice(0, 80)]))));

      // ---------- SC-5 answers only in the taken sections (as the student)
      const mqOf = async (secId) => (await one(`select id::text id from mock_questions where mock_section_id = $1 limit 1`, [secId])).id;
      const [qN, qE, qH] = [await mqOf(S2['SCG Normal']), await mqOf(S2['SCG English']), await mqOf(S2['SCG Hindi'])];
      const ANSWER = `insert into public.attempt_answers (attempt_id, mock_question_id, selected_option_key, is_marked_for_review, time_spent_seconds, updated_at) values ($1, $2, 'B', false, 5, now())`;
      const sc5 = async () => {
        const e = await as(...STUDENT, ANSWER, [att, qE]);
        const nn = await as(...STUDENT, ANSWER, [att, qN]);
        const h = await as(...STUDENT, ANSWER, [att, qH]);
        await q(`delete from attempt_answers where attempt_id = $1`, [att]);
        return { ok: e.ok && e.v === 1 && nn.ok && nn.v === 1 && !h.ok && h.code === '42501', detail: { e: e.code || e.v, n: nn.code || nn.v, h: h.code || h.v } };
      };
      const r5 = await sc5();
      chk('SC-5 as the student: answers in the chosen member + the normal section written; in the OTHER member → 42501', r5.ok, JSON.stringify(r5.detail));
      const nc1 = await inSp(async () => {
        await redefine('public.fn_attempt_answer_writable(uuid,uuid)', [['           AND (ms.choice_group IS NULL OR ms.id = ANY (ta.chosen_section_ids))\n', '']]);
        return (await sc5()).ok;
      }, { undo: true });
      chk('NC-1 the writable clause removed → SC-5 FAILS', nc1.ok && nc1.v === false, JSON.stringify(nc1));

      // ---------- SC-6 the choice is locked
      const sc6 = async () => {
        const a = await inSp(() => q(`update test_attempts set chosen_section_ids = $2::uuid[] where id = $1`, [att, [S2['SCG Hindi']]]), { undo: true });
        const b = await inSp(() => q(`update test_attempts set chosen_section_ids = null where id = $1`, [att]), { undo: true });
        const same = await inSp(() => q(`update test_attempts set last_activity_at = now() where id = $1`, [att]), { undo: true });
        return { ok: !a.ok && /CHOICE_LOCKED/.test(a.msg) && !b.ok && /CHOICE_LOCKED/.test(b.msg) && same.ok, detail: { a: a.msg, b: b.msg, same: same.msg || 'ok' } };
      };
      const r6 = await sc6();
      chk('SC-6 UPDATE of chosen_section_ids (another member / NULL) as the service role → CHOICE_LOCKED; other columns still update', r6.ok, JSON.stringify(r6.detail));
      const nc2 = await inSp(async () => {
        await redefine('public.fn_test_attempts_choice_lock()', [["RAISE EXCEPTION 'CHOICE_LOCKED", "RAISE NOTICE 'CHOICE_LOCKED"]]);
        return (await sc6()).ok;
      }, { undo: true });
      chk('NC-2 the lock trigger function a no-op → SC-6 FAILS', nc2.ok && nc2.v === false, JSON.stringify(nc2));

      // ---------- SC-8 grants
      const NEW = ['public.fn_test_attempts_choice_check()', 'public.fn_test_attempts_choice_lock()', 'public.fn_pattern_sections_choice_group_guard()', 'public.fn_pattern_section_set_choice_group(uuid,text,uuid,text)'];
      const REPL = ['public.fn_mock_build(uuid,jsonb)', 'public.fn_mock_build_state(uuid)', 'public.fn_attempt_answer_writable(uuid,uuid)'];
      const g = await q(`select f, (select prosecdef from pg_proc where oid = f::regprocedure) d, has_function_privilege('anon', f, 'EXECUTE') a, has_function_privilege('authenticated', f, 'EXECUTE') u, has_function_privilege('service_role', f, 'EXECUTE') s from unnest($1::text[]) f`, [[...NEW, ...REPL]]);
      const G = Object.fromEntries(g.map((r) => [r.f, r]));
      const asAuth = await as('authenticated', { sub: student, role: 'authenticated' }, `select public.fn_pattern_section_set_choice_group($1, 'x', null, 'x@courage-library.test')`, [N]);
      const g8 = NEW.every((f) => !G[f].d && !G[f].a && !G[f].u) && G[NEW[3]].s
        && G[REPL[0]].d && G[REPL[1]].d && G[REPL[2]].d && !G[REPL[0]].u && !G[REPL[1]].u && G[REPL[2]].u && !G[REPL[2]].a && G[REPL[0]].s
        && !asAuth.ok && asAuth.code === '42501';
      chk('SC-8 grants: the 4 new functions INVOKER, no client EXECUTE (setter: service_role; authenticated → 42501); the 3 replaced keep DEFINER + grants', g8, JSON.stringify({ g, asAuth: asAuth.code }));

      // ---------- SC-9 the pattern's groups are locked once a mock is published
      const sc9 = async () => {
        const setter = await inSp(() => q(`select public.fn_pattern_section_set_choice_group($1, '', $2::uuid, 'qa-admin@courage-library.test') r`, [H, admin]), { undo: true });
        const direct = await inSp(() => q(`update pattern_sections set choice_group = 'other' where id = $1`, [E]), { undo: true });
        const insert = await inSp(() => sec(pattern, A, 'SCG Extra', 4, 'lang'), { undo: true });
        // uq_exam_patterns_cycle_tier: one pattern per (cycle, tier) → the free pattern gets its own cycle (rolled back)
        const cycle2 = (await one(`insert into exam_cycles (exam_id, cycle_year) values ($1, 2097) returning id::text id`, [qa])).id;
        const p2 = await mkPattern('SCG QA pattern free', cycle2);
        const free = await sec(p2, A, 'SCG Free', 1, null);
        const set = await inSp(() => q(`select public.fn_pattern_section_set_choice_group($1, 'lang', $2::uuid, 'qa-admin@courage-library.test') r`, [free, admin]));
        const now = (await one(`select choice_group g from pattern_sections where id = $1`, [free])).g;
        const audit = (await one(`select count(*)::int n from admin_audit_logs where action_type = 'PATTERN_SECTION_CHOICE_GROUP' and target_id = $1`, [free])).n;
        const locked = (r) => !r.ok && /CHOICE_GROUP_LOCKED/.test(r.msg);
        return { ok: locked(setter) && locked(direct) && locked(insert) && set.ok && set.v[0].r.changed === true && now === 'lang' && audit === 1, detail: { setter: setter.msg || 'accepted', direct: direct.msg || 'accepted', insert: insert.msg || 'accepted', set: set.msg || set.v[0].r, now, audit } };
      };
      const r9 = await inSp(sc9, { undo: true });
      chk('SC-9 a pattern with a published mock: setter / UPDATE / grouped INSERT → CHOICE_GROUP_LOCKED; without one: the setter writes + one audit row', r9.ok && r9.v.ok, JSON.stringify(r9.v ? r9.v.detail : r9.msg));
      const nc5 = await inSp(async () => {
        await redefine('public.fn_pattern_sections_choice_group_guard()', [["RAISE EXCEPTION 'CHOICE_GROUP_LOCKED", "RAISE NOTICE 'CHOICE_GROUP_LOCKED"]]);
        return (await sc9()).ok;
      }, { undo: true });
      chk('NC-5 the pattern guard a no-op → SC-9 FAILS', nc5.ok && nc5.v === false, JSON.stringify(nc5));

      // ---------- SC-9b a grouped section of a pattern with a published mock cannot be deleted
      const sc9b = async () => {
        const del = (id) => inSp(() => c.query(`delete from pattern_sections where id = $1`, [id]).then((r) => r.rowCount), { undo: true });
        const grouped = await del(E);
        const stays = (await one(`select count(*)::int n from pattern_sections where id = $1`, [E])).n;
        const normal = await del(N);
        // a pattern without a published mock (own cycle: one pattern per cycle and tier), its grouped section deletable
        const cycle3 = (await one(`insert into exam_cycles (exam_id, cycle_year) values ($1, 2096) returning id::text id`, [qa])).id;
        const p3 = await mkPattern('SCG QA pattern unpublished', cycle3);
        const free = await sec(p3, B, 'SCG Free grouped', 1, 'lang');
        const freeDel = await del(free);
        const locked = !grouped.ok && /CHOICE_GROUP_LOCKED/.test(grouped.msg);
        return { ok: locked && stays === 1 && normal.ok && normal.v === 1 && freeDel.ok && freeDel.v === 1, detail: { grouped: grouped.msg || `deleted ${grouped.v}`, stays, normal: normal.msg || normal.v, free: freeDel.msg || freeDel.v } };
      };
      const r9b = await inSp(sc9b, { undo: true });
      chk('SC-9b DELETE of a grouped section of a pattern with a published mock → CHOICE_GROUP_LOCKED; a normal section / a grouped section of an unpublished pattern → deleted as before',
        r9b.ok && r9b.v.ok, JSON.stringify(r9b.v ? r9b.v.detail : r9b.msg));
      const nc6 = await inSp(async () => {
        await redefine('public.fn_pattern_sections_choice_group_guard()', [["RAISE EXCEPTION 'CHOICE_GROUP_LOCKED: this pattern has a published mock; a section of a choice group cannot be deleted'", "RAISE NOTICE 'CHOICE_GROUP_LOCKED: this pattern has a published mock; a section of a choice group cannot be deleted'"]]);
        return (await sc9b()).ok;
      }, { undo: true });
      chk('NC-6 the delete guard a no-op → SC-9b FAILS', nc6.ok && nc6.v === false, JSON.stringify(nc6));
    });
  } catch (e) {
    chk('SECTION-CHOICE-GROUP-LIVE ran', false, `${e.code || ''} ${e.message}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`\nSECTION-CHOICE-GROUP-LIVE: ${ok ? `${n}/${n} passed` : 'FAILURES'}${PRE ? ' (--pre)' : ''}${LOCAL ? ' (local)' : ''}`);
  process.exit(ok ? 0 : 1);
})();
