#!/usr/bin/env node
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
/**
 * CA84-LIVE (CA-8.4, owner decisions 31 Dec 2026; migration 196 — questions.stale_after + the freshness rule in
 * fn_qf_version_is_servable). EVERYTHING runs in ONE transaction that is ALWAYS rolled back (safeBegin … ROLLBACK).
 *
 * Modes
 *   --pre        the project database BEFORE 196: the migration is applied inside the transaction first (rolled back)
 *   (default)    the project database AFTER 196 (CI live job); refuses when 196 is not applied
 *   --local=<p>  the throwaway local PostgreSQL on 127.0.0.1:<p>, 196 applied inside the transaction
 *
 * Checks
 *   L-0  196 applies inside the transaction (--pre / --local) · 196 is APPLIED in the ledger (default)
 *   L-1  fn_qf_version_is_servable: not SECURITY DEFINER, no EXECUTE for anon / authenticated (owner only since 087);
 *        (--pre / --local) the ACL is identical before and after 196; (--pre) the SECURITY DEFINER
 *        count and the bodies of fn_memory_lock_add / fn_memory_lock_answer are unchanged by 196 (owner D5)
 *   L-2  the freshness rule on a real servable question (made time-sensitive inside a savepoint, undone): no
 *        stale_after → not servable; stale_after = today (IST) → not servable; yesterday → not; tomorrow → servable;
 *        time_sensitive false → servable — and the TS rule isQuestionFresh says the same for each case
 *   L-3  CA-QUIZ-TEMPLATE-FK + D6: the anchor (ssc-cgl → its non-archived latest cycle → its first active pattern) and
 *        the subject general-awareness exist; an existing ca-daily-quiz-template is CA10; the template row the service
 *        writes (real cycle + pattern ids, mock_kind CA10, test_type daily) is accepted by the FKs and checks; the
 *        exam id in the cycle column is refused (23503)
 *   L-4  the mock guard (trg_qf_mock_question_version_guard): a DRAFT CA quiz on that template takes a FRESH
 *        time-sensitive question and refuses a STALE one
 *   L-5  the counts of questions (time-sensitive), mock_templates, mock_tests, mock_sections, mock_questions equal the
 *        baseline after the savepoints are undone
 *   NC-1 (--pre / --local only, in a savepoint, undone): with the 190 body put back, L-2 FAILS
 * Run: node scripts/live/test_ca84_live.cjs --pre | (no flag, after apply) | --local=<port>
 * Output: counts, codes and PASS / FAIL lines only (no row text, ids, host or key).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');
const { Client } = require('pg');

const ROOT = path.resolve(__dirname, '..', '..');
const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const APPLY_IN_TX = PRE || !!LOCAL;
const NAME = PRE ? 'CA84-LIVE --pre' : LOCAL ? 'CA84-LIVE --local' : 'CA84-LIVE';
const FILE = '20261231000196_ca_question_freshness.sql';
const SQL196 = fs.readFileSync(path.join(ROOT, 'supabase/migrations', FILE), 'utf8');
const ROLLBACK196 = fs.readFileSync(path.join(ROOT, 'docs/database/rollback/196_rollback.sql'), 'utf8');
const HEAD190 = ['CREATE OR REPLACE FUNCTION', 'public.fn_qf_version_is_servable'].join(' '); // a text needle (LIVE-GATE-NO-DDL: the body runs only in NC-1, --pre / --local)
const BODY190 = ROLLBACK196.slice(ROLLBACK196.indexOf(HEAD190), ROLLBACK196.indexOf('$function$;') + '$function$;'.length);
const RUN = crypto.randomBytes(4).toString('hex');
const { mockKind } = require('./_mock-kind.cjs'); // MOCK-RULES 2a K-04: the kind through the shared helper (193 is applied: CA10)

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 600)}`}`);
  return ok;
};

// the TS freshness rule, transpiled from the source (no other module)
function loadTs(rel) {
  const filename = path.join(ROOT, rel);
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, filename);
  return m.exports;
}
const { isQuestionFresh } = loadTs('lib/current-affairs/ca-question-freshness.ts');

(async () => {
  const c = LOCAL ? new Client({ host: '127.0.0.1', port: Number(LOCAL), user: 'postgres', database: 'postgres' }) : require(path.join(ROOT, 'scripts/db/safe-net.cjs')).pgClient();
  c.on('error', () => {});
  await c.connect();
  const { safeBegin } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
  const q = async (s, p) => (await c.query(s, p)).rows;
  const one = async (s, p) => (await q(s, p))[0];
  let sp = 0;
  /** fn inside a savepoint; undo → always rolled back. Returns { ok, v, code } (never the DB text) */
  const inSp = async (fn, { undo = false } = {}) => {
    const n = `ca84_${++sp}`;
    await c.query(`SAVEPOINT ${n}`);
    try {
      const v = await fn();
      await c.query(undo ? `ROLLBACK TO SAVEPOINT ${n}` : `RELEASE SAVEPOINT ${n}`);
      return { ok: true, v };
    } catch (e) {
      await c.query(`ROLLBACK TO SAVEPOINT ${n}`);
      return { ok: false, code: e.code || 'ERR', msg: /^[A-Z0-9_]+:/.test(String(e.message)) ? String(e.message).split(':')[0] : '' };
    }
  };
  const fnMd5 = async (sig) => (await one(`select md5(pg_get_functiondef($1::regprocedure)) h`, [sig])).h;
  const secdefCount = async () => (await one(`select count(*)::int n from pg_proc where pronamespace = 'public'::regnamespace and prosecdef`)).n;
  const counts = async () =>
    one(`select (select count(*)::int from public.questions where time_sensitive) ts_questions,
                (select count(*)::int from public.mock_templates) templates, (select count(*)::int from public.mock_tests) tests,
                (select count(*)::int from public.mock_sections) sections, (select count(*)::int from public.mock_questions) mqs`);

  await safeBegin(c);
  try {
    // ---------------------------------------------------------------- L-0
    const aclOf = async () => (await one(`select coalesce(proacl::text, '<default>') acl from pg_proc where oid = 'public.fn_qf_version_is_servable(uuid)'::regprocedure`)).acl;
    const hasCol = async () => (await one(`select count(*)::int n from information_schema.columns where table_schema = 'public' and table_name = 'questions' and column_name = 'stale_after'`)).n === 1;
    let before = null;
    if (APPLY_IN_TX) {
      if (await hasCol()) {
        console.log(`BLOCKED: 196 is already applied here; run ${LOCAL ? 'the default mode' : 'CA84-LIVE without --pre'}`);
        process.exitCode = 2;
        return;
      }
      const servableCount = async () => (await one(`select count(*) filter (where public.fn_qf_version_is_servable(v.id))::int s, count(*)::int n from public.question_versions v where v.lifecycle_status = 'PUBLISHED'`));
      const bodyOf = async () => (await one(`select pg_get_functiondef('public.fn_qf_version_is_servable(uuid)'::regprocedure) d`)).d;
      const countBefore = await servableCount();
      const bodyBefore = await bodyOf();
      const aclBefore = await aclOf();
      before = { countBefore, bodyBefore, aclBefore, servableCount, bodyOf, servable: await fnMd5('public.fn_qf_version_is_servable(uuid)'), secdef: await secdefCount(), add: await fnMd5('public.fn_memory_lock_add(uuid)'), answer: await fnMd5('public.fn_memory_lock_answer(uuid, text, integer, uuid)').catch(() => null) };
      const r = await inSp(() => c.query(SQL196));
      if (!check('L-0 196 applies inside the transaction (preflight + proof block)', r.ok, `${r.code} ${r.msg}`)) throw Object.assign(new Error('stop'), { stop: true });
      // owner E-6 (a) + (c): the body diff 190 → 196 and the servable count before / after inside this transaction
      const countAfter = await before.servableCount();
      check('L-0b 196 leaves the servable count unchanged (no question has a stale_after yet)', countAfter.s === before.countBefore.s && countAfter.n === before.countBefore.n, `${JSON.stringify(before.countBefore)} → ${JSON.stringify(countAfter)}`);
      console.log(`INFO  servable published versions before 196: ${before.countBefore.s} of ${before.countBefore.n}; after 196 (inside the transaction): ${countAfter.s} of ${countAfter.n}`);
      const bodyAfter = await before.bodyOf();
      const a = before.bodyBefore.split('\n');
      const b = bodyAfter.split('\n');
      console.log('INFO  servable body diff 190 → 196 (- before, + after, unchanged lines with two spaces):');
      const nA = new Set(b);
      const nB = new Set(a);
      for (const l of a) console.log(`INFO  ${nA.has(l) ? '  ' : '- '}${l}`);
      for (const l of b) if (!nB.has(l)) console.log(`INFO  + ${l}`);
    } else {
      const led = await one(`select count(*)::int n from public.schema_migration_ledger where filename = $1 and status = 'APPLIED'`, [FILE]);
      if (!(await hasCol()) || led.n !== 1) {
        console.log('BLOCKED: 196 is not applied (column or ledger row missing); run --pre before the apply');
        process.exitCode = 2;
        return;
      }
      check('L-0 196 is applied (questions.stale_after + one APPLIED ledger row)', true);
    }
    const base = await counts();
    console.log(`INFO  baseline counts ${JSON.stringify(base)}`);

    // ---------------------------------------------------------------- L-1
    const fnRow = await one(`select p.prosecdef sd, has_function_privilege('anon', p.oid, 'EXECUTE') a, has_function_privilege('authenticated', p.oid, 'EXECUTE') u from pg_proc p where p.oid = 'public.fn_qf_version_is_servable(uuid)'::regprocedure`);
    check('L-1 fn_qf_version_is_servable: INVOKER, no EXECUTE for anon / authenticated', fnRow && !fnRow.sd && !fnRow.a && !fnRow.u, JSON.stringify(fnRow));
    if (before) {
      const aclAfter = await aclOf();
      check('L-1 196 leaves the ACL of fn_qf_version_is_servable unchanged', aclAfter === before.aclBefore, aclAfter === before.aclBefore ? 'identical' : 'changed');
    }
    // PINNED-GATES-1: the md5 of the 196 body (PASSAGE-GROUPS-P2A-LIVE B-0 / P2B-LIVE C-0 pin the servable md5)
    console.log(`INFO  fn_qf_version_is_servable md5(pg_get_functiondef) ${await fnMd5('public.fn_qf_version_is_servable(uuid)')}${before ? ` (before 196: ${before.servable})` : ''}`);
    if (before) {
      const after = { secdef: await secdefCount(), add: await fnMd5('public.fn_memory_lock_add(uuid)'), answer: await fnMd5('public.fn_memory_lock_answer(uuid, text, integer, uuid)').catch(() => null) };
      check('L-1 196 leaves the SECURITY DEFINER count and the Memory Lock bodies unchanged', after.secdef === before.secdef && after.add === before.add && after.answer === before.answer, `secdef ${before.secdef}→${after.secdef}, add ${after.add === before.add}, answer ${after.answer === before.answer}`);
    }

    // ---------------------------------------------------------------- pick one real servable, non-time-sensitive question
    const pick = await one(`select v.id vid, q.id qid from public.question_versions v join public.questions q on q.id = v.question_id
                             where v.is_current and v.lifecycle_status = 'PUBLISHED' and v.passage_version_id is null and q.status = 'published'
                               and not q.time_sensitive and public.fn_qf_version_is_servable(v.id)
                             order by v.id limit 1`);
    if (!pick && LOCAL) {
      console.log('INFO  the local copy holds no question rows (schema + non-personal tables only): L-2 … L-5 run in --pre and the default mode');
      throw Object.assign(new Error('stop'), { stop: true });
    }
    if (!check('L-2 a servable published question exists to test with', Boolean(pick))) throw Object.assign(new Error('stop'), { stop: true });
    const todayIst = (await one(`select to_char((now() AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') d`)).d;
    const shift = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
    const CASES = [
      ['not time-sensitive', false, null, true],
      ['time-sensitive, no stale_after', true, null, false],
      ['stale_after = today (IST)', true, todayIst, false],
      ['stale_after = yesterday', true, shift(todayIst, -1), false],
      ['stale_after = tomorrow', true, shift(todayIst, 1), true],
    ];
    const L2 = async () => {
      const bad = [];
      for (const [label, tsv, date, want] of CASES) {
        const r = await inSp(async () => {
          await c.query(`update public.questions set time_sensitive = $2, stale_after = $3 where id = $1`, [pick.qid, tsv, date]);
          return (await one(`select public.fn_qf_version_is_servable($1) s`, [pick.vid])).s;
        }, { undo: true });
        const tsSays = isQuestionFresh({ time_sensitive: tsv, stale_after: date }, todayIst);
        if (!r.ok || r.v !== want || tsSays !== want) bad.push(`${label}: sql ${r.ok ? r.v : r.code}, ts ${tsSays}, want ${want}`);
      }
      return bad;
    };
    const l2 = await L2();
    check('L-2 the freshness rule (SQL = TS): undated / today / yesterday stale, tomorrow fresh, non-time-sensitive served', l2.length === 0, l2.join('; '));

    // ---------------------------------------------------------------- L-3 + L-4
    const anchor = await one(`select e.id exam, cy.id cycle, p.id pattern from public.exams e
        join lateral (select id from public.exam_cycles where exam_id = e.id and status <> 'archived' order by cycle_year desc, id limit 1) cy on true
        join lateral (select id from public.exam_patterns where exam_cycle_id = cy.id and is_active order by created_at, id limit 1) p on true
       where e.slug = 'ssc-cgl'`);
    // the service's subject: subjects.general-awareness, which must be a SUBJECT node (mock_sections FK, migration 075)
    const subject = await one(`select s.id from public.subjects s join public.canonical_taxonomy_nodes n on n.id = s.id and n.node_type = 'SUBJECT' where s.slug = 'general-awareness'`);
    check('L-3 the anchor exists (ssc-cgl → cycle → active pattern) and the subject general-awareness (a SUBJECT node)', Boolean(anchor && subject), `anchor ${Boolean(anchor)}, subject ${Boolean(subject)}`);
    const existing = await one(`select id, mock_kind from public.mock_templates where slug = 'ca-daily-quiz-template'`);
    check('L-3 an existing ca-daily-quiz-template is CA10 (else Generate refuses TEMPLATE_KIND_WRONG)', !existing || existing.mock_kind === 'CA10', existing ? `mock_kind ${existing.mock_kind}` : '');
    console.log(`INFO  ca-daily-quiz-template ${existing ? 'exists' : 'absent (the first Generate creates it)'}`);
    if (anchor && subject && (!existing || existing.mock_kind === 'CA10')) {
      const k = mockKind(true)('CA10');
      const tplInsert = (cycleCol) =>
        c.query(
          `insert into public.mock_templates (exam_id, exam_cycle_id, pattern_id, title, slug, test_type, description, is_free, is_active${k.cols})
           values ($1, $2, $3, 'CA84-LIVE template', $4, 'daily', '{}', true, true${k.vals}) returning id`,
          [anchor.exam, cycleCol, anchor.pattern, existing ? `ca84-live-${RUN}` : 'ca-daily-quiz-template'],
        );
      const wrongFk = await inSp(() => tplInsert(anchor.exam), { undo: true });
      check('L-3 the exam id in the cycle column is refused (23503)', !wrongFk.ok && wrongFk.code === '23503', wrongFk.ok ? 'accepted' : wrongFk.code);
      const chain = await inSp(async () => {
        const tplId = existing ? existing.id : (await tplInsert(anchor.cycle)).rows[0].id;
        const mt = await one(
          `insert into public.mock_tests (template_id, title, slug, status, duration_minutes, total_questions, total_marks, is_free, is_dynamic, lifecycle_status, generation_metadata)
           values ($1, 'CA84-LIVE quiz', $2, 'draft', 10, 10, 20.0, true, false, 'GENERATED', '{"source":"CA84_LIVE"}'::jsonb) returning id`,
          [tplId, `ca84-live-${RUN}`],
        );
        const sec = await one(
          `insert into public.mock_sections (mock_test_id, subject_id, section_name, section_order, num_questions, marks_per_question, negative_mark, duration_minutes)
           values ($1, $2, 'Current Affairs', 1, 10, 2.0, 0.5, 10) returning id`,
          [mt.id, subject.id],
        );
        const addQ = (order) =>
          inSp(() => c.query(`insert into public.mock_questions (mock_test_id, mock_section_id, question_version_id, question_order, marks, negative_mark) values ($1, $2, $3, $4, 2.0, 0.5)`, [mt.id, sec.id, pick.vid, order]), { undo: true });
        await c.query(`update public.questions set time_sensitive = true, stale_after = $2 where id = $1`, [pick.qid, shift(todayIst, 30)]);
        const fresh = await addQ(1);
        await c.query(`update public.questions set stale_after = $2 where id = $1`, [pick.qid, todayIst]);
        const stale = await addQ(2);
        return { fresh, stale, kind: (await one(`select mock_kind from public.mock_templates where id = $1`, [tplId])).mock_kind };
      }, { undo: true });
      check('L-3 the service template row (real cycle + pattern, CA10, daily) is accepted', chain.ok && chain.v.kind === 'CA10', chain.ok ? `kind ${chain.v.kind}` : `${chain.code} ${chain.msg}`);
      check('L-4 the mock guard takes a FRESH time-sensitive question into a CA quiz', chain.ok && chain.v.fresh.ok, chain.ok ? `${chain.v.fresh.code} ${chain.v.fresh.msg}` : chain.code);
      check('L-4 the mock guard refuses a STALE one', chain.ok && !chain.v.stale.ok && chain.v.stale.code === 'P0001', chain.ok ? (chain.v.stale.ok ? 'accepted' : chain.v.stale.code) : chain.code);
    }

    // ---------------------------------------------------------------- L-5
    const end = await counts();
    check('L-5 the counts equal the baseline (every gate row undone)', JSON.stringify(end) === JSON.stringify(base), `${JSON.stringify(base)} → ${JSON.stringify(end)}`);

    // ---------------------------------------------------------------- NC-1 (--pre / --local only)
    if (PRE || LOCAL) {
      const nc = await inSp(async () => {
        await c.query(BODY190);
        return (await L2()).length > 0;
      }, { undo: true });
      check('NC-1 with the 190 body put back, L-2 (negative control: the check must FAIL)', nc.ok && nc.v === true, nc.ok ? 'the check passed' : nc.code);
    }
  } catch (e) {
    if (!e.stop) check('CA84-LIVE crashed', false, `${e.code || ''} ${String(e.message).slice(0, 200)}`);
  } finally {
    await c.query('ROLLBACK').catch(() => undefined);
    await c.end().catch(() => undefined);
  }
  console.log(`\n${NAME}: ${passed}/${passed + failed} passed`);
  if (!process.exitCode) process.exitCode = failed ? 1 : 0;
})().catch((e) => {
  console.log(`CA84-LIVE crashed: ${String(e && e.message).slice(0, 300)}`);
  process.exit(1);
});
