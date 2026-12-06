#!/usr/bin/env node
/**
 * EXAM-QUESTION-LINK-1 — LOCAL-PG gate for migration 158 (fn_import_question_drafts + questions.exam_id + the
 * immutability trigger). Runs ONLY against the throwaway local PostgreSQL on 127.0.0.1 (scripts/db/local-pg.cjs) with
 * 158 applied; every scenario runs in a transaction that is ROLLED BACK.
 *   L-1 an import WITHOUT an exam is refused (QF_EXAM_REQUIRED)
 *   L-2 an import into a DRAFT exam (SSC GD) is accepted; the question row carries exam_id; NO exam_question_mappings row
 *   L-3 an internal exam (QA) with a real topic is refused (QF_EXAM_INTERNAL)
 *   L-4 the internal QA exam with a QA_FIXTURE topic is accepted (the live gates' own rows)
 *   L-5 an unknown exam is refused (QF_EXAM_INVALID)
 *   L-6 a question's exam never changes (QUESTION_EXAM_IMMUTABLE); NULL → exam is allowed (the backfill)
 *   L-7 negative control: the PRE-158 body (exam optional) accepts an import without an exam → L-1 would fail
 *   L-8 negative control: the 158 body WITHOUT the internal-exam refusal accepts the QA exam + a real topic → L-3 would fail
 *   L-9 the duplicate check stays GLOBAL: a stem already in SSC CGL is refused for SSC GD, and the message names SSC CGL
 * Usage: node scripts/db/test-exam-question-link-local.cjs [--port=54329]
 */
require('./safe-net.cjs');
const { safeBegin } = require('./live-safety.cjs');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const PORT = Number((process.argv.find((a) => a.startsWith('--port=')) || '').slice(7) || 54329);
let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 400)}`}`);
};

(async () => {
  const c = new Client({ host: '127.0.0.1', port: PORT, user: 'postgres', database: 'postgres' });
  c.on('error', () => {});
  await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  const scenario = async (fn) => {
    await safeBegin(c);
    try { return await fn(); } finally { await c.query('ROLLBACK'); }
  };
  const err = async (s, p) => { await c.query('SAVEPOINT x'); try { await c.query(s, p); await c.query('RELEASE SAVEPOINT x'); return null; } catch (e) { await c.query('ROLLBACK TO SAVEPOINT x'); return e.message; } };

  const [{ has }] = await q(`select exists (select 1 from information_schema.columns where table_schema='public' and table_name='questions' and column_name='exam_id') has`);
  if (!has) { console.log('BLOCKED: 158 is not applied on the local database'); process.exit(2); }
  const ex = Object.fromEntries((await q(`select slug, id from public.exams where slug in ('ssc-cgl','ssc-gd-constable','qa-syllabus-test')`)).map((r) => [r.slug, r.id]));
  const [topic] = await q(`select t.id from public.topics t join public.canonical_taxonomy_nodes n on n.id = t.id where t.is_active and coalesce(n.metadata->>'source','') <> 'QA_FIXTURE' order by t.id limit 1`);
  if (!topic) { console.log('BLOCKED: no active topic present in both topics and canonical_taxonomy_nodes'); process.exit(2); }
  const actor = '00000000-0000-4000-8000-0000000000aa';
  const batch = (examId, topicId, ref) => JSON.stringify({
    origin: 'AI_EXTERNAL', contract_version: 'CL-QUESTION-AUTHOR-v1.0', context_hash: 'e'.repeat(64), target_topic_id: topicId, ...(examId ? { target_exam_id: examId } : {}),
    items: [{ client_ref: ref, stem: `EQL local gate ${ref} question stem ${Date.now()}`, difficulty: 'medium', language: 'en',
      options: [{ key: 'A', text: 'alpha' }, { key: 'B', text: 'beta' }, { key: 'C', text: 'gamma' }, { key: 'D', text: 'delta' }],
      correct_key: 'B', explanation_md: 'Option B is correct by the fixture rule; option A is the trap here.', source_type: 'ORIGINAL',
      authoring_metadata: { clientRef: ref, sourceType: 'ORIGINAL', distractorRationale: { A: 'trap' } } }],
  });
  const fixedStem = (examId, topicId, ref, stem) => { const o = JSON.parse(batch(examId, topicId, ref)); o.items[0].stem = stem; return JSON.stringify(o); };
  const imp = (b) => `select public.fn_import_question_drafts('${b.replace(/'/g, "''")}'::jsonb, '${actor}'::uuid) r`;
  const withFkOff = async (sql) => { await c.query(`set local session_replication_role = replica`); const e = await err(sql); await c.query(`set local session_replication_role = origin`); return e; };

  await scenario(async () => {
    const e = await withFkOff(imp(batch(null, topic.id, 'l1')));
    check('L-1 an import without an exam is refused', /QF_EXAM_REQUIRED/.test(e || ''), e || 'accepted');
  });
  await scenario(async () => {
    const e = await withFkOff(imp(batch(ex['ssc-gd-constable'], topic.id, 'l2')));
    const rows = e ? [] : await q(`select q.exam_id, (select count(*)::int from public.exam_question_mappings m where m.question_id = q.id) maps from public.questions q where q.exam_id = $1`, [ex['ssc-gd-constable']]);
    check('L-2 a DRAFT exam (SSC GD) is accepted; exam_id set; no mapping row', !e && rows.length === 1 && rows[0].maps === 0, e || JSON.stringify(rows));
  });
  await scenario(async () => {
    const e = await withFkOff(imp(batch(ex['qa-syllabus-test'], topic.id, 'l3')));
    check('L-3 the internal QA exam with a real topic is refused', /QF_EXAM_INTERNAL/.test(e || ''), e || 'accepted');
  });
  await scenario(async () => {
    const [qa] = await q(`insert into public.canonical_taxonomy_nodes (parent_id, node_type, name, slug, metadata)
        select n.root_subject_id, 'TOPIC', 'EQL QA fixture topic', 'eql-qa-fixture-topic', '{"source":"QA_FIXTURE"}'::jsonb from public.canonical_taxonomy_nodes n where n.id = $1 returning id`, [topic.id]);
    await c.query(`set local session_replication_role = replica`);
    await c.query(`insert into public.topics (id, subject_id, name, slug, is_active) select $1, subject_id, 'EQL QA fixture topic', 'eql-qa-fixture-topic', true from public.topics where id = $2 on conflict (id) do nothing`, [qa.id, topic.id]);
    await c.query(`set local session_replication_role = origin`);
    const e = await withFkOff(imp(batch(ex['qa-syllabus-test'], qa.id, 'l4')));
    check('L-4 the internal QA exam with a QA_FIXTURE topic is accepted', !e, e);
  });
  await scenario(async () => {
    const e = await withFkOff(imp(batch('00000000-0000-4000-8000-00000000dead', topic.id, 'l5')));
    check('L-5 an unknown exam is refused', /QF_EXAM_INVALID/.test(e || ''), e || 'accepted');
  });
  await scenario(async () => {
    const [one] = await q(`select id from public.questions where exam_id is null order by id limit 1`);
    const e1 = await err(`update public.questions set exam_id = $1 where id = $2`, [ex['ssc-cgl'], one.id]);
    const e2 = await err(`update public.questions set exam_id = $1 where id = $2`, [ex['ssc-gd-constable'], one.id]);
    const e3 = await err(`update public.questions set status = status where id = $1`, [one.id]);
    check('L-6 NULL → exam allowed; exam → other exam refused; other edits unaffected', !e1 && /QUESTION_EXAM_IMMUTABLE/.test(e2 || '') && !e3, JSON.stringify({ e1, e2, e3 }));
  });
  await scenario(async () => {
    const pre = fs.readFileSync(path.join(__dirname, '..', '..', 'docs/database/rollback/158_rollback.sql'), 'utf8');
    const body = pre.slice(pre.indexOf('CREATE OR REPLACE FUNCTION public.fn_import_question_drafts'), pre.indexOf('$function$;', pre.indexOf('AS $function$')) + 11);
    await c.query(body);
    const e = await withFkOff(imp(batch(null, topic.id, 'l7')));
    check('L-7 negative control: the pre-158 body accepts an import without an exam (L-1 would fail)', !e, e || '');
  });

  await scenario(async () => {
    const mig = fs.readFileSync(path.join(__dirname, '..', '..', 'supabase/migrations/20261206000158_exam_question_link_1.sql'), 'utf8');
    const i = mig.indexOf('CREATE OR REPLACE FUNCTION public.fn_import_question_drafts');
    const body = mig.slice(i, mig.indexOf('$function$;', i) + 11);
    const cut = body.replace("RAISE EXCEPTION 'QF_EXAM_INTERNAL: an internal exam takes QA fixture questions only';", 'NULL;');
    if (cut === body) throw new Error('L-8: the internal refusal line was not found');
    await c.query(cut);
    const e = await withFkOff(imp(batch(ex['qa-syllabus-test'], topic.id, 'l8')));
    check('L-8 negative control: without the internal refusal the QA exam + a real topic is accepted (L-3 would fail)', !e, e || '');
  });
  await scenario(async () => {
    const stem = `EQL local gate L-9 shared stem ${Date.now()} for the global duplicate check`;
    const e1 = await withFkOff(imp(fixedStem(ex['ssc-cgl'], topic.id, 'l9a', stem)));
    const e2 = await withFkOff(imp(fixedStem(ex['ssc-gd-constable'], topic.id, 'l9b', stem)));
    const [cgl] = await q(`select title from public.exams where id = $1`, [ex['ssc-cgl']]);
    check('L-9 the duplicate check stays global: the same stem in another exam is refused and names the exam that has it',
      !e1 && /QF_DUPLICATE/.test(e2 || '') && (e2 || '').includes(`already in exam: ${cgl.title}`), JSON.stringify({ e1, e2 }));
  });

  await c.end();
  console.log(`\nEXAM-QUESTION-LINK-LOCAL: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FAIL  crashed:', e.message); process.exit(1); });
