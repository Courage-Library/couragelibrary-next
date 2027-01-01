#!/usr/bin/env node
/**
 * PASSAGE-GROUPS P2b (migration 194) — the practice answer check, Memory Lock add + answer and the mistake drill accept a
 * question of a published, current reading / cloze set. ONE transaction, always rolled back.
 *
 * Modes:
 *   (default)  the throwaway local PostgreSQL on 127.0.0.1 (--port=54394, scripts/db/local-pg.cjs), 190 + 192 + 193 + 194
 *              applied; also the rollback round trip and the preflight re-run (inside the transaction)
 *   --live     PASSAGE-GROUPS-P2B-LIVE (CI live job, shard dbtail): the project database, AFTER 194 is applied
 *   --pre      the project database BEFORE 194: the migration is applied inside the transaction first (rolled back)
 * Live / pre never write a real row: an ACTIVE copy of the QA exam (as SEC-HARDEN-167-LIVE), a QA topic, synthetic students,
 * the QA admin as actor, everything rolled back.
 *
 * Checks
 *   C-0  security: the 4 functions stay SECURITY DEFINER, search_path "", anon none / authenticated EXECUTE; md5(prosrc) =
 *        the 194 after-pins (read from the migration); fn_qf_version_is_servable = the 196 body (CA-8.4; E-6 owner-named md5), fn_qf_passage_member_servable
 *        = the 192 body; the SECURITY DEFINER count is the one before 194 (--pre / local: measured before the apply)
 *   C-1  practice: a question of a published set → CHECKED (right answer correct; a wrong one saved to the Mistake Vault)
 *   C-2  Memory Lock: add a set question the student met in practice → ADDED; answer it → CHECKED
 *   C-3  drill: the vault row of a set question → a drill of that one question (its own version), no key in the payload
 *   C-4  refusals: a question of an UNPUBLISHED (in review) set, a set question made time-sensitive, and a non-servable
 *        single (time-sensitive) → practice NOT_FOUND, Memory Lock add NOT_FOUND, Memory Lock answer NOT_FOUND, no drill
 *   C-5  servable is unchanged: it still refuses a question of a published set (mocks, battles, the guard unchanged)
 *   L-1  (local) a second apply is refused by the preflight; the rollback restores the 167 / 193 bodies byte-exactly and
 *        194 applies again
 *   NC-1 … NC-3 negative controls (a broken copy of one function inside a savepoint): each named check FAILS — local and
 *        --pre only (a redefinition is DDL: LIVE-GATE-NO-DDL); --live prints C-0 … C-5
 */
require('./safe-net.cjs');
const { safeBegin } = require('./live-safety.cjs');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Client } = require('pg');

const LIVE = process.argv.includes('--live');
const PRE = process.argv.includes('--pre');
const REMOTE = LIVE || PRE;
const NAME = LIVE ? 'PASSAGE-GROUPS-P2B-LIVE' : PRE ? 'PASSAGE-GROUPS-P2B-PRE' : 'PASSAGE-GROUPS-P2B-LOCAL';
const ROOT = path.resolve(__dirname, '..', '..');
const PORT = Number((process.argv.find((a) => a.startsWith('--port=')) || '').slice(7) || 54394);
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const MIG = read('supabase/migrations/20261229000194_passage_groups_p2b.sql');
const ROLL = read('docs/database/rollback/194_rollback.sql');
const SERVABLE_196 = '864e6a329f69d80c4ff3b647301209b5'; // CA-8.4 196 (was the 190 body 7626d8dc49bb32f095e6f89826a42042); owner E-6 1 Jan 2027
const MEMBER_192 = '22099a12bfaffd7e8c47805e54d8c1a8';
const SIG = {
  practice: 'public.fn_check_practice_answer(uuid,text,integer,uuid,text)',
  mlAdd: 'public.fn_memory_lock_add(uuid)',
  mlAnswer: 'public.fn_memory_lock_answer(uuid,text,integer,uuid)',
  drill: 'public.fn_generate_mistake_drill(uuid[],uuid,text)',
};
/** md5(pg_get_functiondef) of the 167 / 193 bodies (the preflight pins) */
const OLD = { practice: 'e20bb7b8a6151cfbce81f121baedab37', mlAdd: '7a0e11a8df2ee2f71f50a462e0d911d4', mlAnswer: '313bf96325c3f51a88e27babb2508a51', drill: '8846c7c5d0c0d9dd2e81250d06ed6700' };
/** md5(prosrc) after-pins, read from the migration's proof block */
const PROOF = MIG.slice(MIG.indexOf('DO $proof$'));
const AFTER = Object.fromEntries(Object.entries(SIG).map(([k, sig]) => {
  const m = PROOF.match(new RegExp(`'${sig.replace(/[()[\].]/g, '\\$&')}'::regprocedure\\)\\) <> '([0-9a-f]{32})'`));
  return [k, m && m[1]];
}));
const RUN = crypto.randomBytes(4).toString('hex');

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 700)}`}`);
};

(async () => {
  if (Object.values(AFTER).some((v) => !v)) {
    console.log(`BLOCKED: the 194 proof block has no md5(prosrc) pin for every function: ${JSON.stringify(AFTER)}`);
    process.exit(2);
  }
  const c = REMOTE ? new Client({ ...require('./_db-env.cjs').dbTarget().pg, port: 6543 }) : new Client({ host: '127.0.0.1', port: PORT, user: 'postgres', database: 'postgres' });
  c.on('error', () => {});
  await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  const one = async (s, p) => (await q(s, p))[0];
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
  /** SQL as a signed-in student (role + claims undone with the savepoint) → the function's jsonb, or { error } */
  const as = async (uid, sql, params) => {
    const n = `a${++sp}`;
    await c.query(`SAVEPOINT ${n}; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claims', ${c.escapeLiteral(JSON.stringify({ sub: uid, role: 'authenticated', aal: 'aal1' }))}, true)`);
    try {
      const r = await c.query(sql, params);
      await c.query(`RESET ROLE; SELECT set_config('request.jwt.claims', '', true); RELEASE SAVEPOINT ${n}`);
      return r.rows[0].r;
    } catch (e) {
      await c.query(`ROLLBACK TO SAVEPOINT ${n}`);
      return { error: e.message };
    }
  };
  const md5def = async (sig) => (await one('select md5(pg_get_functiondef($1::regprocedure)) m', [sig])).m;
  const isApplied = async () => (await md5def(SIG.practice)) !== OLD.practice;
  const secdefCount = async () => (await one(`select count(*)::int n from pg_proc where pronamespace = 'public'::regnamespace and prosecdef`)).n;

  await safeBegin(c);
  try {
    let applied = await isApplied();
    if (LIVE && !applied) {
      console.log('BLOCKED: 194 is not applied; run --pre before the apply');
      process.exit(2);
    }
    if (PRE && applied) {
      console.log('BLOCKED: 194 is already applied; use --live');
      process.exit(2);
    }
    if (!REMOTE && !applied) {
      console.log('BLOCKED: apply 194 to the local copy first (node scripts/db/local-pg.cjs apply --file=… --port=…)');
      process.exit(2);
    }
    let secdefBefore = null;
    if (PRE) {
      secdefBefore = await secdefCount();
      const live = Object.fromEntries(await Promise.all(Object.entries(SIG).map(async ([k, s]) => [k, await md5def(s)])));
      const r = await inSp(() => c.query(MIG));
      check('C-0p the migration applies inside the transaction (preflight pins = the live definitions)', r.ok, `${r.msg} · live ${JSON.stringify(live)}`);
      if (!r.ok) throw Object.assign(new Error('stop'), { stop: true });
      applied = true;
    } else if (!REMOTE) {
      // local: the count before 194 = after its rollback (measured inside a savepoint, undone)
      const r = await inSp(async () => {
        await c.query(ROLL);
        return secdefCount();
      }, { undo: true });
      secdefBefore = r.ok ? r.v : null;
    }

    // ---------- C-0 catalog
    {
      const cat = await q(`select k, (select prosecdef from pg_proc where oid = f::regprocedure) d,
          (select array_to_string(proconfig, ',') from pg_proc where oid = f::regprocedure) cfg,
          has_function_privilege('anon', f, 'EXECUTE') a, has_function_privilege('authenticated', f, 'EXECUTE') u,
          (select md5(prosrc) from pg_proc where oid = f::regprocedure) m
          from jsonb_each_text($1::jsonb) as j(k, f)`, [JSON.stringify(SIG)]);
      const by = Object.fromEntries(cat.map((r) => [r.k, r]));
      const secdefNow = await secdefCount();
      const ok = Object.keys(SIG).every((k) => by[k] && by[k].d === true && by[k].cfg === 'search_path=""' && !by[k].a && by[k].u && by[k].m === AFTER[k])
        && (await md5def('public.fn_qf_version_is_servable(uuid)')) === SERVABLE_196
        && (await md5def('public.fn_qf_passage_member_servable(uuid)')) === MEMBER_192
        && (secdefBefore === null || secdefBefore === secdefNow);
      check('C-0 security: the 4 functions stay SECURITY DEFINER, search_path "", authenticated only; prosrc = the 194 pins; servable (196) and the member rule (192) unchanged; SECURITY DEFINER count unchanged',
        ok, JSON.stringify({ cat, secdefBefore, secdefNow, AFTER }));
    }

    // ---------- fixtures (all rolled back)
    const { publishQaQuestions, qaTopic } = require('../live/_qa-course.cjs');
    let actor;
    let exam;
    if (REMOTE) {
      actor = (await one(`select id::text id from auth.users where email = 'qa-admin' || chr(64) || 'courage-library.test'`))?.id;
      const qaExamRow = (await one(`select to_jsonb(e) j from public.exams e where e.slug = 'qa-syllabus-test'`))?.j;
      if (!actor || !qaExamRow) {
        console.log('BLOCKED: the QA admin or the QA exam (qa-syllabus-test) is missing');
        process.exit(2);
      }
      // an ACTIVE copy of the QA exam (student-visible questions need an active exam), as SEC-HARDEN-167-LIVE does
      const uniq = (await q(`select distinct a.attname c from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
          where i.indrelid = 'public.exams'::regclass and i.indisunique and a.attname <> 'id' and format_type(a.atttypid, a.atttypmod) in ('text', 'character varying')`)).map((r) => r.c);
      const copy = { ...qaExamRow, id: crypto.randomUUID(), is_active: true };
      for (const col of new Set(['slug', 'title', ...uniq])) if (typeof copy[col] === 'string') copy[col] = `${copy[col]}-p2b-${RUN}`;
      const cols = (await q(`select quote_ident(attname) c from pg_attribute where attrelid = 'public.exams'::regclass and attnum > 0 and not attisdropped and attgenerated = '' order by attnum`)).map((r) => r.c).join(', ');
      exam = (await one(`insert into public.exams (${cols}) select ${cols} from jsonb_populate_record(null::public.exams, $1::jsonb) returning id::text id`, [JSON.stringify(copy)])).id;
    } else {
      actor = '00000000-0000-4000-8000-0000000000bb';
      await q(`insert into auth.users (id, aud, role) values ($1, 'authenticated', 'authenticated') on conflict do nothing`, [actor]);
      // the local copy restores no reference rows of mistake_cognitive_types; the vault writer needs 'UNCLASSIFIED' (rolled back)
      await q(`insert into public.mistake_cognitive_types (id, name, description, remediation_guidance, default_remediation_action)
          values ('UNCLASSIFIED', 'Unclassified', 'local copy', 'local copy', 'REVIEW') on conflict do nothing`);
      exam = (await one(`select e.id::text id from public.exams e join public.exam_categories ec on ec.id = e.category_id where e.is_active and not ec.is_internal and not e.require_subtopic_on_publish order by e.slug limit 1`))?.id;
    }
    const host = await one(`select t.id::text id from public.canonical_taxonomy_nodes t join public.canonical_taxonomy_nodes r on r.id = t.root_subject_id
        where t.node_type = 'TOPIC' and t.is_active and not t.is_internal and not t.is_qa_fixture and not r.is_internal order by t.name limit 1`);
    if (!exam || !host) {
      console.log('BLOCKED: no active exam / host topic');
      process.exit(2);
    }
    const topic = String(await qaTopic(q, host.id, `qa-fixture-run-p2b-${RUN}`, `P2B QA topic ${RUN}`));
    const newUser = async (kind) => (await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), 'p2b-' || $1 || '-' || substr(md5(random()::text), 1, 8) || chr(64) || 'courage-library.test', 'authenticated', 'authenticated') returning id::text id`, [kind])).id;
    const CHECKLIST = { correct_key_verified: true, explanation_correct: true, no_ambiguity: true, topic_correct: true, difficulty_sensible: true, provenance_verified: true, passage_checked: true };
    const KEYS = ['A', 'B', 'C', 'D'];
    let seq = 0;
    /** a set of n questions on `topic`; publish = false leaves it IN_REVIEW. Returns [{ qid, vid }] in passage order */
    const mkSet = async (n, publish) => {
      const key = `P2B${RUN}${++seq}`.slice(0, 32);
      let text = `Set ${seq} ${RUN}. `;
      while (text.length < 400) text += `In set ${seq} the river market opened before sunrise and the boatmen tied their boats in long rows. `;
      const s = {
        origin: 'CSV_IMPORT', contract_version: 'v', exam_id: exam, submitted_count: n,
        passage: { key, kind: 'reading', title: null, text: text.slice(0, 400).trim(), language: 'en', pyq: null },
        items: Array.from({ length: n }, (_, i) => ({
          client_ref: `r${i + 1}`, target_topic_id: topic, stem: `P2B set ${seq} question ${i + 1} ${RUN}`, difficulty: 'medium',
          options: ['first', 'second', 'third', 'fourth'].map((t, k) => ({ key: KEYS[k], text: `${t} ${seq}-${i + 1}` })), correct_key: 'A',
          explanation_md: 'The passage says so in its second sentence; the other options contradict it.',
        })),
      };
      const pv = (await one('select public.fn_import_passage_set($1::jsonb, $2::uuid) r', [JSON.stringify(s), actor])).r.passage_version_id;
      await q('select public.fn_transition_passage_set($1::uuid,$2,$3::uuid,null,null)', [pv, 'IN_REVIEW', actor]);
      if (publish) {
        await q('select public.fn_transition_passage_set($1::uuid,$2,$3::uuid,null,$4::jsonb)', [pv, 'APPROVED', actor, JSON.stringify(CHECKLIST)]);
        await q('select public.fn_publish_passage_set($1::uuid,$2::uuid)', [pv, actor]);
      }
      return (await q('select question_id::text qid, id::text vid from public.question_versions where passage_version_id = $1 order by passage_position', [pv]));
    };
    const SET = await mkSet(2, true);
    const DRAFT = await mkSet(2, false);
    const [SINGLE] = (await publishQaQuestions(q, topic, actor, [`P2B single ${RUN}`], { examId: exam })).map((x) => ({ qid: String(x.qid), vid: String(x.vid) }));
    const servable = async (vid) => (await one('select public.fn_qf_version_is_servable($1) r', [vid])).r;
    const member = async (vid) => (await one('select public.fn_qf_passage_member_servable($1) r', [vid])).r;
    const shape = { set: await member(SET[0].vid), draft: await member(DRAFT[0].vid), single: await servable(SINGLE.vid) };
    if (shape.set !== true || shape.draft !== false || shape.single !== true) throw new Error(`fixture shapes: ${JSON.stringify(shape)}`);

    const practice = (u, x, key = 'A', setId = crypto.randomUUID()) => as(u, `select public.fn_check_practice_answer($1, $2, 1500, $3, 'TOPIC') r`, [x.vid, key, setId]);
    const mlAdd = (u, x) => as(u, 'select public.fn_memory_lock_add($1) r', [x.qid]);
    const mlAnswer = (u, x) => as(u, `select public.fn_memory_lock_answer($1, 'A', 1200, $2) r`, [x.vid, crypto.randomUUID()]);
    const drill = (u, vaultId) => as(u, 'select public.fn_generate_mistake_drill(array[$1::uuid]) r', [vaultId]);
    const vaultOf = async (u, x) => (await one('select id::text id from public.user_mistake_vault where user_id = $1 and question_id = $2', [u, x.qid]))?.id ?? null;
    const keyless = (r) => !/correct_option_key|explanation/.test(JSON.stringify(r?.questions ?? []));

    // ---------- the scenarios (each in a savepoint, undone; NC-n re-run them against a broken copy)
    const SCEN = {
      'C-1': async () => {
        const u = await newUser('c1');
        const right = await practice(u, SET[0], 'A');
        const wrong = await practice(u, SET[1], 'B');
        return { ok: right.success === true && right.code === 'CHECKED' && right.is_correct === true && wrong.success === true && wrong.is_correct === false && wrong.saved_to_mistakes === true && (await vaultOf(u, SET[1])) !== null, detail: { right, wrong } };
      },
      'C-2': async () => {
        const u = await newUser('c2');
        await practice(u, SET[0], 'A');
        const add = await mlAdd(u, SET[0]);
        const ans = await mlAnswer(u, SET[0]);
        return { ok: add.success === true && add.code === 'ADDED' && ans.success === true && ans.code === 'CHECKED' && ans.is_correct === true, detail: { add, ans } };
      },
      'C-3': async () => {
        const u = await newUser('c3');
        await practice(u, SET[1], 'B');
        const v = await vaultOf(u, SET[1]);
        const d = v ? await drill(u, v) : null;
        const qs = d?.questions ?? [];
        return { ok: d?.success === true && qs.length === 1 && qs[0].question_version_id === SET[1].vid && keyless(d), detail: { v, d: d && { success: d.success, n: qs.length, error: d.error } } };
      },
      'C-4': async () => {
        const u = await newUser('c4');
        // a set question made time-sensitive, a non-servable single (time-sensitive), a question of an unpublished set
        const ts = SET[0];
        await q('update public.questions set time_sensitive = true where id = any($1::uuid[])', [[ts.qid, SINGLE.qid]]);
        const out = {};
        for (const [label, x] of [['draft', DRAFT[0]], ['timeSensitiveSet', ts], ['single', SINGLE]]) {
          // the student "met" it (a practice row written directly: the RPC itself refuses) and holds a vault row for it
          await q(`insert into public.practice_answers (user_id, question_id, question_version_id, selected_option_key, is_correct, time_taken_ms, set_id, mode, language) values ($1, $2, $3, 'B', false, 1000, gen_random_uuid(), 'TOPIC', 'en')`, [u, x.qid, x.vid]);
          const vault = (await one(`insert into public.user_mistake_vault (user_id, question_id, last_mistake_at, total_mistakes_count) values ($1, $2, now(), 1) returning id::text id`, [u, x.qid])).id;
          const p = await practice(u, x, 'A');
          const a = await mlAdd(u, x);
          const m = await mlAnswer(u, x);
          const d = await drill(u, vault);
          out[label] = { p: p.code, a: a.code, m: m.code, d: d?.success === true ? (d.questions ?? []).length : 0 };
        }
        const ok = Object.values(out).every((r) => r.p === 'NOT_FOUND' && r.a === 'NOT_FOUND' && r.m === 'NOT_FOUND' && r.d === 0);
        return { ok, detail: out };
      },
      'C-5': async () => {
        const s = await servable(SET[0].vid);
        return { ok: s === false, detail: { servable: s } };
      },
    };
    const LABEL = {
      'C-1': 'C-1 practice: a question of a published set → CHECKED (right answer correct; a wrong one saved to the Mistake Vault)',
      'C-2': 'C-2 Memory Lock: add a set question met in practice → ADDED; answer it → CHECKED',
      'C-3': 'C-3 drill: the vault row of a set question → a one-question drill on its own version; no key in the payload',
      'C-4': 'C-4 refusals: an unpublished set, a time-sensitive set question, a non-servable single → practice / Memory Lock add / answer NOT_FOUND, no drill',
      'C-5': 'C-5 servable unchanged: it still refuses a question of a published set (mocks, battles, the guard unchanged)',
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
    const redefine = async (sig, a, b) => {
      const d = (await one('select pg_get_functiondef($1::regprocedure) d', [sig])).d;
      if (!d.includes(a)) throw new Error(`NC anchor missing in ${sig}: ${a.slice(0, 60)}`);
      await c.query(d.replace(a, b));
    };
    const WIDE = (x) => `(public.fn_qf_version_is_servable(${x}) OR public.fn_qf_passage_member_servable(${x}))`;
    const NCS = [
      ['NC-1 the practice check back to servable only (the 167 rule) → C-1 FAILS', 'C-1', SIG.practice, WIDE('p_question_version_id'), 'public.fn_qf_version_is_servable(p_question_version_id)'],
      ['NC-2 the practice check accepting any published question (no set rule) → C-4 FAILS', 'C-4', SIG.practice, WIDE('p_question_version_id'), 'true'],
      ['NC-3 the drill accepting any published version (no set rule) → C-4 FAILS', 'C-4', SIG.drill, WIDE('qv.id'), 'true'],
    ];
    // LIVE-GATE-NO-DDL (LIVE-ISOLATION-1 I-5): a broken copy is DDL — local and --pre only, never in the CI live run
    for (const [label, target, sig, a, b] of LIVE ? [] : NCS) {
      const r = await inSp(async () => {
        await redefine(sig, a, b);
        return (await run(target)).ok;
      }, { undo: true });
      check(label, r.ok && r.v === false, JSON.stringify(r));
    }

    // ---------- local only: preflight re-run + rollback round trip
    if (!REMOTE) {
      const again = await inSp(() => c.query(MIG), { undo: true });
      check('L-1 a second apply is refused by the preflight', !again.ok && /PASSAGE_GROUPS_194_PREFLIGHT/.test(again.msg), again.msg);
      const rb = await inSp(async () => {
        await c.query(ROLL);
        const now = Object.fromEntries(await Promise.all(Object.entries(SIG).map(async ([k, s]) => [k, await md5def(s)])));
        await c.query(MIG);
        return { now, reapplied: await isApplied() };
      }, { undo: true });
      check('L-1b the rollback restores the 167 / 193 bodies byte-exactly; 194 applies again',
        rb.ok && JSON.stringify(rb.v.now) === JSON.stringify(OLD) && rb.v.reapplied, JSON.stringify(rb));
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
