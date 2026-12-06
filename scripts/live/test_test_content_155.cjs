#!/usr/bin/env node
/**
 * TEST-CONTENT-PUBLIC-COUNT (migration 155, owner GO 2026-12-04) — DB gate TEST-CONTENT-155-LIVE. Every block runs in a
 * transaction that is ALWAYS rolled back (withLiveTransaction); nothing is written. Fixtures: a QA SUBJECT tree built in
 * the transaction (metadata.source = QA_FIXTURE) and a PUBLISHED version of the QA exam qa-syllabus-test (the QA exam's
 * other versions are deactivated inside the same rolled-back transaction).
 *   --local=<port>  a throwaway LOCAL PostgreSQL (docs/database/LOCAL_PG_TEST.md); refuses any host but 127.0.0.1
 *   (default)       the project database — ONLY with the owner present
 *   --pre           155 is not applied yet: each block first runs the migration (the dry run)
 *   --variant=<f>   (--local --pre only) run a broken copy of the migration instead — the negative controls
 *   T-0  schema: the 2 functions keep their security mode (read model DEFINER, outline INVOKER), search_path "" and their
 *        anon / authenticated EXECUTE exactly as without 155; their definitions hash to the pinned 155 ones
 *   T-1  ONE lesson set for every count (fixture): lessons A, B on mapped subtopics, C on a mapped Current Affairs
 *        subtopic, D on an UNMAPPED subtopic of the same topic. Read model totals = 2 (A, B), the topic entry 2, the CA
 *        unit 0; the course outline holds A, B, C (the course drops C itself); the course page's "lessons ready" = 2 =
 *        the exam page number
 *   T-2  NEGATIVE CONTROL (data): B marked is_test_content → read model totals 1, the topic entry 1, B gone from the
 *        course outline (as anon AND service_role), course "lessons ready" 1 = the exam page number; B stays SERVABLE
 *   T-3  every exam with a PUBLISHED syllabus (real data): the exam page number (read model totals.servable_documents)
 *        == the course page "lessons ready" (lib/learning buildCourseStructure, the page's own code); SSC CGL reported
 *   T-4  SSC CGL course outline (en + hi) IDENTICAL with 155 and without it; fn_servable_node_lessons unchanged (test
 *        content stays SERVED: noindex, CA-7; the perf gate reads one)
 *   T-5  rollback 155 (in the transaction): both functions hash back to the 154 definitions
 * Run: node scripts/live/test_test_content_155.cjs --local=54329 [--pre]   |   node scripts/live/test_test_content_155.cjs [--pre]
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
const { runFirst, body } = require(path.join(ROOT, 'scripts/db/rollback-chain.cjs'));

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
const { courseFromOutline } = require(path.join(ROOT, 'lib/learning/course-view.ts'));
const { buildCourseStructure, readModelNodes } = require(path.join(ROOT, 'lib/learning/course-structure.ts'));
const { publishNodeLesson } = require(path.join(ROOT, 'scripts/live/_qa-course.cjs'));

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const VARIANT = (process.argv.find((a) => a.startsWith('--variant=')) || '').slice('--variant='.length);
if (VARIANT && !(LOCAL && PRE)) throw new Error('--variant needs --local and --pre');
const FILE = '20261204000155_test_content_public_count.sql';
const SQL = fs.readFileSync(VARIANT || path.join(ROOT, 'supabase/migrations', FILE), 'utf8');
const RB_FIRST = runFirst(155);
const RB = body('155_rollback.sql');
const ACTOR = 'test-content-155@courage-library.test';
const QA_EXAM = 'qa-syllabus-test';
const SIGS = { outline: 'public.fn_exam_course_outline(uuid,uuid,text)', read_model: 'public.fn_exam_syllabus_read_model(uuid,uuid)' };
/** md5(pg_get_functiondef): 154's definitions (what 155 replaces and its rollback restores) and 155's own */
const MD5_154 = { outline: 'dcbc19221086f4a467236df3d4e1937a', read_model: '171744f4444a87004331d4fbf9c80c71' };
const MD5_155 = { outline: '2592ebe08d632f20289726194f0e34bc', read_model: '2b942c489f0ec5ae94e5fad94d4a2da8' };
/** EXAM-QUESTION-LINK-1 (159) re-creates the read model (questions counted by q.exam_id) */
const MD5_159_READ_MODEL = '7e97fc794d58672136dbb3f311f0a31e';

let ok = true;
const chk = (n, cond, info) => {
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${n}${cond ? '' : ' — ' + String(info ?? '').slice(0, 900)}`);
};
const md5 = (x) => crypto.createHash('md5').update(JSON.stringify(x)).digest('hex');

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
  const run = async (s, p, role = null, claims = null) => {
    await c.query('SAVEPOINT t');
    try {
      if (role) await c.query(`SET LOCAL ROLE ${role}`);
      if (claims) await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
      const rows = (await c.query(s, p)).rows;
      if (role) await c.query('RESET ROLE');
      await c.query('RELEASE SAVEPOINT t');
      return { ok: true, rows };
    } catch (e) {
      await c.query('ROLLBACK TO SAVEPOINT t');
      return { ok: false, code: e.code || 'ERR', msg: String(e.message || 'ERR') };
    }
  };
  const svc = (s, p) => run(s, p, 'service_role', { role: 'service_role' });
  const as = async (role, s, p) => {
    const r = await run(s, p, role, { role });
    if (!r.ok) throw new Error(`${role} ${s.slice(0, 60)}: ${r.code} ${r.msg}`);
    return r.rows[0]?.r;
  };
  const block = (fn) => withLiveTransaction(c, async () => {
    if (PRE) await c.query(SQL);
    await fn();
  });
  const fnMd5 = async () => {
    const r = {};
    for (const [k, sig] of Object.entries(SIGS)) r[k] = (await one(`select md5(pg_get_functiondef($1::regprocedure)) m`, [sig])).m;
    return r;
  };
  const fnMeta = async () => q(`select p.proname, p.prosecdef, p.proconfig, has_function_privilege('anon', p.oid, 'EXECUTE') anon,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') auth, has_function_privilege('service_role', p.oid, 'EXECUTE') svc
      from pg_proc p where p.oid = any(array[${Object.values(SIGS).map((s) => `to_regprocedure('${s}')`).join(', ')}]::oid[]) order by 1`);
  const node = async (parent, type, name, order = 0, slug = null) => (await one(`insert into public.canonical_taxonomy_nodes (parent_id, node_type, name, slug, display_order, metadata)
      values ($1, $2, $3, $4, $5, '{"source":"QA_FIXTURE"}'::jsonb) returning id`, [parent, type, name, slug || 'tc155-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), order])).id;
  /** the course page's own "lessons ready" for an exam (outline + read model + paths → buildCourseStructure) */
  const courseLessons = async (examId, slug) => {
    const outline = await as('anon', `select public.fn_exam_course_outline($1, null, 'en') r`, [examId]);
    const rm = await as('anon', `select public.fn_exam_syllabus_read_model($1, null) r`, [examId]);
    const view = courseFromOutline(outline, { slug, title: slug }, 'en');
    const nodes = readModelNodes(rm);
    const base = view.chapters.flatMap((ch) => ch.lessons);
    const ids = [...new Set([...base.map((l) => l.nodeId), ...nodes.flatMap((n) => n.mapped.map((m) => m.nodeId)).filter(Boolean)])];
    const paths = Object.fromEntries((ids.length ? await q(`select id, hierarchy_path from public.canonical_taxonomy_nodes where id = any($1::uuid[])`, [ids]) : []).map((r) => [r.id, r.hierarchy_path]));
    const s = buildCourseStructure({ nodes, lessons: base.map((l) => ({ ...l, locked: false, access: 'FREE' })), paths, practice: new Map() });
    return { course: s.totals.lessons, exam: rm && rm.totals ? rm.totals.servable_documents : null, outline, rm };
  };
  const lessonIds = (o) => (o.chapters || []).flatMap((ch) => (ch.lessons || []).map((l) => l.document_id));

  try {
    const [led] = await q(`select count(*)::int n from public.schema_migration_ledger where filename = $1 and status = 'APPLIED'`, [FILE]);
    if (PRE && led.n > 0) throw new Error(`--pre refused: ${FILE} is already APPLIED`);
    if (!PRE && led.n === 0) throw new Error(`${FILE} is not applied (use --pre for the dry run)`);
    const qa = await one(`select id from public.exams where slug = $1`, [QA_EXAM]);
    if (!qa) throw new Error('the QA exam is missing');

    // ------------------------------------------------------------------ T-0 schema
    await block(async () => {
      const after = await fnMeta();
      const m = await fnMd5();
      await c.query('SAVEPOINT rb');
      for (const f of RB_FIRST) await c.query(body(f));
      await c.query(RB);
      const before = await fnMeta();
      await c.query('ROLLBACK TO SAVEPOINT rb');
      chk('T-0a both functions keep security mode, search_path and anon / authenticated / service_role EXECUTE exactly as without 155 (read model DEFINER, outline INVOKER)',
        JSON.stringify(after) === JSON.stringify(before) && after.length === 2 && after.find((r) => r.proname === 'fn_exam_syllabus_read_model').prosecdef === true && after.find((r) => r.proname === 'fn_exam_course_outline').prosecdef === false,
        JSON.stringify({ after, before }));
      const [h159] = (await c.query(`select count(*)::int n from public.schema_migration_ledger where filename = '20261206000159_exam_question_link_2.sql' and status = 'APPLIED'`)).rows;
      const rmWant = h159.n > 0 ? MD5_159_READ_MODEL : MD5_155.read_model;
      chk(`T-0b both functions hash to the pinned definitions (outline 155, read model ${h159.n > 0 ? '159' : '155'})`, m.outline === MD5_155.outline && m.read_model === rmWant, JSON.stringify(m));
    });

    // ------------------------------------------------------------------ T-1 / T-2 one lesson set; the test-content control
    await block(async () => {
      const S = await node(null, 'SUBJECT', 'TC155 Subject');
      const T = await node(S, 'TOPIC', 'TC155 Topic', 0);
      const A = await node(T, 'SUBTOPIC', 'TC155 Sub A', 0);
      const B = await node(T, 'SUBTOPIC', 'TC155 Sub B', 1);
      const D = await node(T, 'SUBTOPIC', 'TC155 Sub D unmapped', 2);
      const CA = await node(S, 'TOPIC', 'Current Affairs', 1, 'current-affairs'); // path <subject>.current-affairs
      const C = await node(CA, 'SUBTOPIC', 'TC155 CA Sub C', 0);
      const doc = {};
      for (const [k, n] of Object.entries({ A, B, C, D })) doc[k] = await publishNodeLesson(svc, n, lessonExample(n), ACTOR);
      await q(`update public.exam_syllabus_versions set is_active = false where exam_id = $1 and is_active and status <> 'ARCHIVED'`, [qa.id]);
      const [v] = await q(`insert into public.exam_syllabus_versions (exam_id, version_tag, version_number, status)
          values ($1, 'tc155', (select coalesce(max(version_number), 0) + 1 from public.exam_syllabus_versions where exam_id = $1), 'DRAFT') returning id`, [qa.id]);
      const [sec] = await q(`select public.fn_syllabus__insert_node($1, null, 'SECTION', 'TC155 section', null, 1, null, null, null, null, true) id`, [v.id]);
      let order = 1;
      for (const maps of [[A, B], [C]]) {
        const [u] = await q(`select public.fn_syllabus__insert_node($1, $2, 'UNIT', $3, null, $4, null, null, null, null, true) id`, [v.id, sec.id, `TC155 unit ${order}`, order]);
        for (const n of maps) await q(`insert into public.exam_syllabus_canonical_mappings (syllabus_node_id, canonical_node_id, match_status, match_confidence, match_method) values ($1, $2, 'MANUALLY_MAPPED', 1.00, 'MANUAL')`, [u.id, n]);
        order++;
      }
      await q(`update public.exam_syllabus_versions set status = 'PUBLISHED', is_active = true, published_at = now() where id = $1`, [v.id]);
      const topicCount = (rm, topicId) => [...new Set(((rm && rm.nodes) || []).flatMap((n) => n.topics || []).filter((t) => t.topic_id === topicId).map((t) => t.servable_documents))];
      const unitOf = (rm, nodeId) => ((rm && rm.nodes) || []).find((n) => (n.topics || []).some((t) => t.node_id === nodeId));

      const r1 = await courseLessons(qa.id, QA_EXAM);
      const ol1 = lessonIds(r1.outline);
      chk('T-1a one lesson set: read model totals 2 (A, B — never the CA lesson C, never D on the unmapped subtopic); the topic entry 2; the CA unit 0',
        r1.exam === 2 && JSON.stringify(topicCount(r1.rm, T)) === '[2]' && unitOf(r1.rm, C) && unitOf(r1.rm, C).counts.servable_documents === 0,
        JSON.stringify({ totals: r1.exam, topic: topicCount(r1.rm, T), caUnit: unitOf(r1.rm, C) && unitOf(r1.rm, C).counts }));
      chk('T-1b the course outline holds A, B and C (the course page drops C itself), never D; course "lessons ready" 2 = the exam page number',
        ol1.includes(doc.A) && ol1.includes(doc.B) && ol1.includes(doc.C) && !ol1.includes(doc.D) && r1.course === 2 && r1.course === r1.exam,
        JSON.stringify({ outline: ol1.length, A: ol1.includes(doc.A), B: ol1.includes(doc.B), C: ol1.includes(doc.C), D: ol1.includes(doc.D), course: r1.course, exam: r1.exam }));

      // NEGATIVE CONTROL (data): B becomes test content
      await q(`update public.learning_documents set is_test_content = true where id = $1`, [doc.B]);
      const r2 = await courseLessons(qa.id, QA_EXAM);
      const ol2 = lessonIds(r2.outline);
      const ol2svc = lessonIds(await as('service_role', `select public.fn_exam_course_outline($1, null, 'en') r`, [qa.id]));
      const servable = await one(`select count(*)::int n from public.fn_servable_node_lessons() s where s.document_id = $1`, [doc.B]);
      chk('T-2a B marked test content → read model totals 2 → 1 and the topic entry 2 → 1 (the count drops)',
        r2.exam === 1 && JSON.stringify(topicCount(r2.rm, T)) === '[1]', JSON.stringify({ totals: r2.exam, topic: topicCount(r2.rm, T) }));
      chk('T-2b … B leaves the course outline as anon AND as service_role; course "lessons ready" 1 = the exam page number',
        !ol2.includes(doc.B) && !ol2svc.includes(doc.B) && ol2.includes(doc.A) && r2.course === 1 && r2.course === r2.exam, JSON.stringify({ anonB: ol2.includes(doc.B), svcB: ol2svc.includes(doc.B), course: r2.course, exam: r2.exam }));
      chk('T-2c … and B stays SERVABLE (fn_servable_node_lessons unchanged: test content is served, noindex)', servable.n === 1, JSON.stringify(servable));
    });

    // ------------------------------------------------------------------ T-3 / T-4 real data
    await block(async () => {
      const exams = await q(`select distinct e.id, e.slug from public.exams e join public.exam_syllabus_versions v on v.exam_id = e.id
          where e.is_active and v.status = 'PUBLISHED' and v.is_active order by e.slug`);
      const bad = [];
      let cglLine = 'SSC CGL not found';
      for (const e of exams) {
        const r = await courseLessons(e.id, e.slug);
        if (r.course !== r.exam) bad.push(`${e.slug}: exam page ${r.exam} vs course ${r.course}`);
        if (e.slug === 'ssc-cgl') cglLine = `SSC CGL exam page ${r.exam} = course "lessons ready" ${r.course}`;
      }
      chk(`T-3 every exam with a PUBLISHED syllabus (${exams.length}): exam page lesson number == course "lessons ready" — ${cglLine}`, bad.length === 0 && exams.length > 0, bad.join('; '));

      const cgl = exams.find((e) => e.slug === 'ssc-cgl');
      const snap = async () => cgl ? ({
        en: md5(await as('anon', `select public.fn_exam_course_outline($1, null, 'en') r`, [cgl.id])),
        hi: md5(await as('anon', `select public.fn_exam_course_outline($1, null, 'hi') r`, [cgl.id])),
        servable: md5(await q(`select node_id, document_id from public.fn_servable_node_lessons() order by 1, 2`)),
      }) : null;
      const after = await snap();
      await c.query('SAVEPOINT rb');
      for (const f of RB_FIRST) await c.query(body(f));
      await c.query(RB);
      const pre = await snap();
      await c.query('ROLLBACK TO SAVEPOINT rb');
      chk('T-4 SSC CGL course outline (en + hi) identical with 155 and without it; fn_servable_node_lessons unchanged (test content still served)',
        !!after && after.en === pre.en && after.hi === pre.hi && after.servable === pre.servable, JSON.stringify({ pre, after }));
    });

    // ------------------------------------------------------------------ T-5 rollback
    await block(async () => {
      for (const f of RB_FIRST) await c.query(body(f));
      await c.query(RB);
      const m = await fnMd5();
      chk('T-5 rollback 155: both functions hash back to the 154 definitions', JSON.stringify(m) === JSON.stringify(MD5_154), JSON.stringify(m));
    });
  } catch (e) {
    chk('gate ran', false, e && e.message);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`TEST-CONTENT-155-LIVE: ${ok ? 'ALL PASS' : 'FAILED'}${PRE ? ' (--pre: 155 applied inside each rolled-back block)' : ''}${LOCAL ? ` (local :${LOCAL})` : ''}${VARIANT ? ` (variant ${path.basename(VARIANT)})` : ''}`);
  process.exit(ok ? 0 : 1);
})();
