#!/usr/bin/env node
/**
 * EXAM-INTAKE-1 E1 (migration 154, owner decision 2026-12-04, option (A)) — DB gate EXAM-INTAKE-E1-LIVE. Every block runs
 * in a transaction that is ALWAYS rolled back (withLiveTransaction); nothing is written. QA fixtures only: the QA exam
 * qa-syllabus-test, a QA SUBJECT built in the transaction ("E1 Smoke …", metadata.source = QA_FIXTURE).
 *   --local=<port>  a throwaway LOCAL PostgreSQL (docs/database/LOCAL_PG_TEST.md); refuses any host but 127.0.0.1
 *   (default)       the project database — ONLY with the owner present
 *   --pre           154 is not applied yet: each block first runs the migration (the dry run)
 *   --variant=<f>   (--local --pre only) run a broken copy of the migration instead — the negative controls
 *   E-0  (project DB) master outlines: the B3 copy (MIGRATED_FROM_EXAM 147 rows / 512 lines, hash pinned; other sources
 *        reported — DISPATCH-160-RED); the WHOLE table the same hash before AND after; CGL maps 147 SUBTOPIC, 0 TOPIC
 *   E-1  schema: position / session / item columns + checks; the two guard triggers; 6 new functions INVOKER, search_path "",
 *        service_role only (no anon / authenticated / PUBLIC); no SECURITY DEFINER added; the 3 re-created functions hash to
 *        the pinned 154 definitions and keep their security mode / grants
 *   E-2  the exam draft: an older (non exam-intake) DRAFT is refused ("Archive it first"); archived → opened with its papers
 *        (audited); opening again returns the same draft (created:false); bad papers / tier refused
 *   E-3  a subject paste (contract 4): stored with the SUBJECT root pre-linked; bad payloads refused (contract 3, key "s",
 *        a wrong EXACT claim, markup, a 31-line outline, a second open review of the subject, a non-subject, a foreign paper)
 *   E-4  the SUBJECT of a subject paste is fixed (direct UPDATE and the v3 decide → 22023)
 *   E-5  decisions through the v3 functions; summary counts before / after
 *   E-6  "Used by": a mapping of the node AND of an ancestor (PUBLISHED + DRAFT, never ARCHIVED)
 *   E-7  Keep / Replace: only where the master outline differs; import waits for it; a changed decision clears it
 *   E-8  import into the SAME draft: SECTION (metadata.subject_id) → one UNIT per topic; subtopics mapped explicitly with
 *        position 1..n in paste order; a topic without subtopics maps itself; outlines to the MASTER (EXAM_INTAKE: set /
 *        same / kept), never unit metadata; audited; no new version
 *   E-9  a second subject → its own section; re-importing the first subject replaces only its section; REPLACE writes the
 *        master outline
 *   E-10 the v3 import never imports a subject paste (guard trigger 22023)
 *   E-11 explicit-only course rule: a mapped topic brings ONLY itself + its CONCEPT children (no subtopics); mapped
 *        subtopics follow the exam's position order; read model counts the same set; every exam: course ⊆ mapped ∪ CONCEPT
 *        children
 *   E-12 (owner decision 2026-12-09) rollback 154 REFUSES with no write — READ ONLY transaction, nothing cleared — while a
 *        PUBLISHED version holds mapping positions (precondition, counted; none → FAIL "PRECONDITION NOT MET", never a vacuous
 *        pass): the rollback stops with ROLLBACK_154 (P0001) and its position guard on its own (the 2 earlier data guards cut
 *        from a copy) with "mappings with a position exist"; SSC CGL course outline (en + hi), lesson list and read model
 *        identical before / after the refused rollback (scripts/live/_rollback-154-refusal.cjs)
 *   E-13 the same refusal; afterwards every 154 object (8 functions, 6 columns, 2 triggers, the EXAM_INTAKE source) is still
 *        there and the 3 re-created functions hash as before
 *   NC-E12 / NC-E13 the position guard removed from rollback 154 (a mutated copy, READ ONLY) → E-12 / E-13 FAIL
 *   E-13a rollback 154 refused while the gate's own QA subject paste exists (nothing cleared)
 *   LOCAL ONLY (--local; ROLLBACK-154-LOCAL-PROOF in docs/ops/BACKLOG.md) — the full rollback, after clear154Guarded (which
 *        refuses on anything but a throwaway local PostgreSQL):
 *   E-12a SSC CGL: course outline (en + hi) and lesson list IDENTICAL with 154 and without it
 *   E-12b the exam read model: local copy (no lessons) identical; on a copy WITH lessons EXACTLY one leaf differs (owner
 *        decision (c)): "Number System" (unmapped TOPIC) servable lessons 1 → 0, its only lesson test content
 *   E-12c the per-topic read-model delta of every exam is REPORTED
 *   E-13L the 3 functions hash back to the pre-154 definitions and every new object is gone
 *   LATER: a later APPLIED migration that re-creates one of the 3 functions (155 TEST-CONTENT-PUBLIC-COUNT) is rolled back
 *        first, inside the same savepoint, wherever this gate pins or compares 154's own state (E-1d, E-12) — 154 is
 *        tested alone; the later migration has its own gate
 *   QA-EXAM-GUARD (owner 2026-12-09): every syllabus write (versions, nodes, mappings) targets qa-syllabus-test;
 *        assertQaExam (scripts/live/_qa-exam-guard.cjs) runs before the first write and inside openDraft / publishMapped.
 *        SSC CGL is only READ (E-0b, E-12). Until 2026-12-09 E-12 / E-13's clear154Guarded nulled every mapping position,
 *        which crashed on SSC GD v2 (PUBLISHED 2026-12-08) with SYLLABUS_IMMUTABLE; the helper is now LOCAL-ONLY.
 *   E1-LIVE-TIME-CAP (2026-12-16): CI took 178-240 s of the 240 s cap because the gate waits for one network round trip per
 *        statement (about 910 of them; the database itself needs about 2 s). Round trips are saved, no check is: a role call is
 *        3 round trips instead of 6 (runAll), item ids are read once per session (idOf), fixture nodes / lessons and the
 *        per-exam reads of E-11d / E-12 go in sets. Every intake function call under test stays its own call under its own savepoint.
 * Run: node scripts/live/test_exam_intake_e1.cjs --local=54329 [--pre]   |   node scripts/live/test_exam_intake_e1.cjs [--pre]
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
// MFA-FACTOR-REMOVED-SESSION (184, owner 2026-12-21): an AAL2 team token needs a real session row (+ a verified factor);
// the shared helper makes one per transaction for the QA account, rolled back with it, and checks nothing is left
const AAL2 = require(path.join(ROOT, 'scripts/live/_qa-aal2-session.cjs'));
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
const { publishNodeLessons } = require(path.join(ROOT, 'scripts/live/_qa-course.cjs'));

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const VARIANT = (process.argv.find((a) => a.startsWith('--variant=')) || '').slice('--variant='.length);
if (VARIANT && !(LOCAL && PRE)) throw new Error('--variant needs --local and --pre');
const FILE = '20261204000154_exam_intake_e1.sql';
const SQL = fs.readFileSync(VARIANT || path.join(ROOT, 'supabase/migrations', FILE), 'utf8');
const RB_FIRST = runFirst(154);
const RB = body('154_rollback.sql');
// ROLLBACK-DATA-GUARDS / LIVE-WRITE-SCOPE (owner 2026-12-09): on the project database rollback 154 must REFUSE (E-12 / E-13,
// READ ONLY, nothing cleared); its guarded data is cleared only for the LOCAL full proof (clear154Guarded refuses elsewhere)
const { clear154Guarded } = require(path.join(ROOT, 'scripts/live/_rollback-prep.cjs'));
const R154 = require(path.join(ROOT, 'scripts/live/_rollback-154-refusal.cjs'));
// QA-EXAM-GUARD: every syllabus write of this gate targets the QA exam, checked at run time before the first write
const { assertQaExam } = require(path.join(ROOT, 'scripts/live/_qa-exam-guard.cjs'));
/** later migrations that re-create fn_exam_course_outline / fn_exam_syllabus_read_model / fn_taxonomy_outline_set (newest first) */
const LATER = [
  { file: '20261206000159_exam_question_link_2.sql', rollback: '159_rollback.sql' }, // EXAM-QUESTION-LINK-1: re-creates the read model
  { file: '20261204000155_test_content_public_count.sql', rollback: '155_rollback.sql' },
];
const B3O = require('./_b3-outlines.cjs'); // DISPATCH-160-RED: only the B3 copy (MIGRATED_FROM_EXAM) is pinned
const CGL_MAPPINGS = { SUBTOPIC: 147, TOPIC: 0 };
const ACTOR = 'exam-intake-e1@courage-library.test';
const QA_EXAM = 'qa-syllabus-test';
const TIER = 'e1-smoke';
const ADMIN_JWT = { role: 'authenticated', email: ACTOR, app_metadata: { role: 'admin' } }; // + aal2 / session_id per transaction (AAL2.begin)
const SIGS = {
  outline: 'public.fn_exam_course_outline(uuid,uuid,text)',
  read_model: 'public.fn_exam_syllabus_read_model(uuid,uuid)',
  outline_set: 'public.fn_taxonomy_outline_set(uuid,text[],text,uuid,text)',
};
/** md5(pg_get_functiondef): the live definitions 154 was written against, and 154's own */
const PRE_MD5 = { outline: 'e66f97ba687e01ee77f5bd0cb9fd5ee3', read_model: '4ed74a4de2c88e615796e1e1cf369cc0', outline_set: '1de3c8cc3369746536c389d417e2243d' };
const POST_MD5 = { outline: 'dcbc19221086f4a467236df3d4e1937a', read_model: '171744f4444a87004331d4fbf9c80c71', outline_set: '301da216d208a265d334553cd0357bdd' };
const NEW_FNS = [
  'public.fn_syllabus_exam_draft_open(uuid,uuid,text,jsonb,uuid,text)',
  'public.fn_syllabus_exam_intake_create(uuid,uuid,uuid,jsonb,jsonb,uuid,text)',
  'public.fn_taxonomy_node_used_by(uuid)',
  'public.fn_syllabus_exam_intake_summary(uuid)',
  'public.fn_syllabus_exam_intake_set_outline_action(uuid,text,uuid,text)',
  'public.fn_syllabus_exam_intake_import(uuid,uuid,text)',
];
const GUARDS = ['public.fn_guard_exam_intake_items()', 'public.fn_guard_exam_intake_sessions()'];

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
  // RBAC-FIX 179: the database reads the caller's team role by auth.uid(), not the app_metadata claim — the admin
  // token names the QA admin (an Admin-preset member since 178); before 179 the claim alone decided (same result)
  ADMIN_JWT.sub = (await one(`select id::text id from auth.users where email = 'qa-admin' || chr(64) || 'courage-library.test'`) || {}).id;
  if (!ADMIN_JWT.sub) throw new Error('QA admin account missing');
  const aal2T = AAL2.tracker();
  const aal2Before = await AAL2.snapshot(c);
  /**
   * each [sql, params] in order, each under its OWN savepoint, optionally as a role with JWT claims → one { ok, rows } or
   * { ok: false, code, msg } per call. The savepoint / role / claims statements between two calls travel together in one
   * round trip (2 per call + 1). A failing setup statement (e.g. SET ROLE) throws: it is never taken for the call's own error.
   */
  const runAll = async (calls, role = null, claims = null) => {
    if (role && !/^[a-z_]+$/.test(role)) throw new Error(`role ${role}`);
    const enter = ['SAVEPOINT t', ...(role ? [`SET LOCAL ROLE ${role}`] : []),
      ...(claims ? [`select set_config('request.jwt.claims', ${c.escapeLiteral(JSON.stringify(claims))}, true)`] : [])];
    const out = [];
    let leave = [];
    for (const [s, p] of calls) {
      await c.query([...leave, ...enter].join('; '));
      try {
        out.push({ ok: true, rows: (await c.query(s, p)).rows });
        leave = [...(role ? ['RESET ROLE'] : []), 'RELEASE SAVEPOINT t'];
      } catch (e) {
        out.push({ ok: false, code: e.code || 'ERR', msg: String(e.message || 'ERR') });
        leave = ['ROLLBACK TO SAVEPOINT t', 'RELEASE SAVEPOINT t'];
      }
    }
    if (leave.length) await c.query(leave.join('; '));
    return out;
  };
  const run = async (s, p, role = null, claims = null) => (await runAll([[s, p]], role, claims))[0];
  const svcAll = (calls) => runAll(calls, 'service_role', { role: 'service_role' });
  const svc = (s, p) => run(s, p, 'service_role', { role: 'service_role' });
  /** fn_syllabus_archive_version checks the admin JWT (aal2) */
  const archive = async (v) => { const r = await run('select public.fn_syllabus_archive_version($1)', [v], 'authenticated', ADMIN_JWT); if (!r.ok) throw new Error(`archive: ${r.code} ${r.msg}`); };
  const anonR = async (s, p) => { const r = await run(s, p, 'anon', { role: 'anon' }); if (!r.ok) throw new Error(`anon ${s.slice(0, 60)}: ${r.code} ${r.msg}`); return r.rows[0]?.r; };
  const svcR = async (s, p) => { const r = await svc(s, p); if (!r.ok) throw new Error(`${s.slice(0, 80)}: ${r.code} ${r.msg}`); return r.rows[0]?.r; };
  const block = (fn) => withLiveTransaction(c, async () => {
    await aal2T.begin(c, [ADMIN_JWT]); // 184: a real session row for the QA admin (READ ONLY → skipped)
    if (PRE) await c.query(SQL);
    await fn();
  });
  /** roll back every APPLIED later migration (newest first) — call inside a savepoint */
  const rollbackLater = async () => {
    const applied = (await q(`select filename from public.schema_migration_ledger where filename = any($1::text[]) and status = 'APPLIED'`, [LATER.map((l) => l.file)])).map((r) => r.filename);
    for (const l of LATER) if (applied.includes(l.file)) await c.query(body(l.rollback));
  };
  const fnMd5 = async () => ({ ...(await one(`select ${Object.keys(SIGS).map((k, i) => `md5(pg_get_functiondef($${i + 1}::regprocedure)) "${k}"`).join(', ')}`, Object.values(SIGS))) });
  const totals = () => one(B3O.B3_SQL); // whole table (rows / lines / h) + the B3 copy (b3_rows / b3_lines / b3_h)
  const err = (r, code, re) => !r.ok && r.code === code && (!re || re.test(r.msg));
  const show = (r) => (r.ok ? 'ok' : `${r.code} ${r.msg.slice(0, 140)}`);

  // ------------------------------------------------------------------ fixtures (inside the block's transaction)
  /** nodes of ONE level in one statement ([parent, type, name, order] each) → their ids in the same order */
  const nodes = async (list) => {
    const rows = await q(`insert into public.canonical_taxonomy_nodes (parent_id, node_type, name, slug, display_order, metadata)
      select x.parent_id, x.node_type, x.name, x.slug, x.display_order, '{"source":"QA_FIXTURE"}'::jsonb
        from jsonb_populate_recordset(null::public.canonical_taxonomy_nodes, $1::jsonb) with ordinality x order by x.ordinality returning id, name`,
    [JSON.stringify(list.map(([parent_id, node_type, name, display_order = 0]) => ({ parent_id, node_type, name, slug: 'e1-smoke-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), display_order })))]);
    if (rows.length !== list.length) throw new Error(`fixture nodes: ${rows.length} of ${list.length}`);
    return list.map(([, , name]) => rows.find((r) => r.name === name).id);
  };
  const setOutlines = async (list) => {
    for (const r of await svcAll(list.map(([n, lines]) => [`select public.fn_taxonomy_outline_set($1, $2::text[], 'OWNER', null, $3) r`, [n, lines, ACTOR]]))) if (!r.ok) throw new Error(`fixture outline: ${r.code} ${r.msg}`);
  };
  const outlineOf = async (n) => one(`select items, source from public.taxonomy_node_outlines where node_id = $1`, [n]);
  /** a QA SUBJECT tree: T1 (A1 with an outline that will differ, A2 with the paste's outline), T2 (no subtopics, no outline) */
  const subjectTree = async (tag) => {
    const [S] = await nodes([[null, 'SUBJECT', `E1 Smoke Subject ${tag}`]]);
    const [T1, T2] = await nodes([[S, 'TOPIC', `E1 ${tag} Topic One`, 0], [S, 'TOPIC', `E1 ${tag} Topic Two`, 1]]);
    const [A1, A2] = await nodes([[T1, 'SUBTOPIC', `E1 ${tag} Sub A1`, 0], [T1, 'SUBTOPIC', `E1 ${tag} Sub A2`, 1]]);
    await setOutlines([[A1, ['Master line one', 'Master line two']], [A2, ['Same line one', 'Same line two']]]);
    return { S, T1, A1, A2, T2 };
  };
  /** the paste items (paste order differs from master order: A2 before A1) */
  const pasteItems = (t, tag, { a1Outline = ['Paste line one', 'Paste line two'] } = {}) => [
    { key: 't1', level: 'TOPIC', name: `E1 ${tag} Topic One`, position: 0, match_status: 'EXACT', matched_node_id: t.T1 },
    { key: 'a2', parent_key: 't1', level: 'SUBTOPIC', name: `E1 ${tag} Sub A2`, position: 0, match_status: 'EXACT', matched_node_id: t.A2, outline: ['Same line one', 'Same line two'] },
    { key: 'a1', parent_key: 't1', level: 'SUBTOPIC', name: `E1 ${tag} Sub A1`, position: 1, match_status: 'EXACT', matched_node_id: t.A1, outline: a1Outline },
    { key: 'a3', parent_key: 't1', level: 'SUBTOPIC', name: `E1 ${tag} Sub A3 New`, position: 2, match_status: 'NEW', outline: ['New sub line'] },
    { key: 't2', level: 'TOPIC', name: `E1 ${tag} Topic Two`, position: 1, match_status: 'EXACT', matched_node_id: t.T2, outline: ['Topic two line'] },
    { key: 't3', level: 'TOPIC', name: `E1 ${tag} Topic Three New`, position: 2, match_status: 'NEW' },
    { key: 'b1', parent_key: 't3', level: 'SUBTOPIC', name: `E1 ${tag} Sub B1 New`, position: 0, match_status: 'NEW' },
    { key: 't4', level: 'TOPIC', name: `E1 ${tag} Topic Close`, position: 3, match_status: 'CLOSE', candidates: [] },
  ];
  const payload = (extra = {}) => ({ contract_version: 4, based_on: 'E1 smoke notice (QA fixture)', ...extra });
  const papers = [{ name: 'E1 Smoke Paper I', questions: 100, marks: 200, duration_minutes: 60, negative_marking: '0.5 per wrong answer' }, { name: 'E1 Smoke Paper II', questions: 50 }];
  const openDraft = async (exam) => (await assertQaExam(c, exam), svcR(`select public.fn_syllabus_exam_draft_open($1, null, $2, $3::jsonb, null, $4) r`, [exam, TIER, JSON.stringify(papers), ACTOR]));
  const paperIds = async (v) => (await q(`select id from public.exam_syllabus_nodes where syllabus_version_id = $1 and node_kind = 'PAPER' order by display_order`, [v])).map((r) => r.id);
  const createCall = (v, paper, subj, items, pl = payload()) => [`select public.fn_syllabus_exam_intake_create($1, $2, $3, $4::jsonb, $5::jsonb, null, $6) r`, [v, paper, subj, JSON.stringify(pl), JSON.stringify(items), ACTOR]];
  const create = (...a) => svc(...createCall(...a));
  const items = async (sid) => q(`select id, item_key, level, decision, decision_node_id, matched_node_id, outline, outline_action from public.syllabus_intake_items where session_id = $1 order by item_key`, [sid]);
  const it = async (sid, key) => (await items(sid)).find((x) => x.item_key === key);
  /** the item's id (a primary key, so one read per session is enough; its state is always read fresh with it / items) */
  const idCache = new Map();
  const idOf = async (sid, key) => {
    if (!idCache.has(sid)) idCache.set(sid, Object.fromEntries((await items(sid)).map((x) => [x.item_key, x.id])));
    const id = idCache.get(sid)[key];
    if (!id) throw new Error(`no item ${key} in the subject paste`);
    return id;
  };
  /** [key, decision, node] each → one result per decision, in order, each call under its own savepoint */
  const decideMany = async (sid, list) => {
    const calls = [];
    for (const [key, d, n = null] of list) calls.push([`select public.fn_syllabus_intake_decide($1, $2, $3, null, $4) r`, [await idOf(sid, key), d, n, ACTOR]]);
    return svcAll(calls);
  };
  /** the standard decisions: EXACT → LINK, NEW → APPROVE_NEW (parents first), CLOSE → IGNORE */
  const decideAll = async (sid, t) => (await decideMany(sid, [['t1', 'LINK', t.T1], ['a1', 'LINK', t.A1], ['a2', 'LINK', t.A2], ['a3', 'APPROVE_NEW'],
    ['t2', 'LINK', t.T2], ['t3', 'APPROVE_NEW'], ['b1', 'APPROVE_NEW'], ['t4', 'IGNORE']])).filter((r) => !r.ok).map(show);
  const summary = (sid) => svcR(`select public.fn_syllabus_exam_intake_summary($1) r`, [sid]);
  const importS = (sid) => svc(`select public.fn_syllabus_exam_intake_import($1, null, $2) r`, [sid, ACTOR]);
  const action = async (sid, key, a) => svc(`select public.fn_syllabus_exam_intake_set_outline_action($1, $2, null, $3) r`, [await idOf(sid, key), a, ACTOR]);
  const tree = async (v) => q(`select n.id, n.node_kind, n.raw_title as name, n.display_order, n.parent_node_id, n.metadata,
      (select json_agg(json_build_object('node', m.canonical_node_id, 'pos', m.position, 'method', m.match_method, 'status', m.match_status) order by m.position)
         from public.exam_syllabus_canonical_mappings m where m.syllabus_node_id = n.id) maps
      from public.exam_syllabus_nodes n where n.syllabus_version_id = $1 order by n.node_kind, n.display_order`, [v]);
  /** a PUBLISHED QA version: one SECTION, one UNIT per entry; each entry maps [node, position|null] pairs */
  const publishMapped = async (exam, units, tag) => {
    await assertQaExam(c, exam); // QA-EXAM-GUARD
    const [v] = await q(`insert into public.exam_syllabus_versions (exam_id, version_tag, version_number, status, tier)
        values ($1, $2, (select coalesce(max(version_number), 0) + 1 from public.exam_syllabus_versions where exam_id = $1), 'DRAFT', $3) returning id`, [exam, tag, tag]);
    const [sec] = await q(`select public.fn_syllabus__insert_node($1, null, 'SECTION', 'E1 fixture section', null, 1, null, null, null, null, true) id`, [v.id]);
    let order = 1;
    for (const maps of units) {
      const [u] = await q(`select public.fn_syllabus__insert_node($1, $2, 'UNIT', $3, null, $4, null, null, null, null, true) id`, [v.id, sec.id, `E1 fixture unit ${order}`, order]);
      for (const [n, pos] of maps) {
        await q(`insert into public.exam_syllabus_canonical_mappings (syllabus_node_id, canonical_node_id, match_status, match_confidence, match_method, position)
            values ($1, $2, 'MANUALLY_MAPPED', 1.00, 'MANUAL', $3)`, [u.id, n, pos]);
      }
      order++;
    }
    await q(`update public.exam_syllabus_versions set status = 'PUBLISHED', is_active = true, published_at = now() where id = $1`, [v.id]);
    return v.id;
  };
  const lessonsOf = (o) => (o.chapters || []).flatMap((ch) => (ch.lessons || []).map((l) => ({ d: l.document_id, n: l.node_id, p: l.position, ch: ch.topic_id })));

  try {
    // ------------------------------------------------------------------ preflight
    const [led] = await q(`select count(*)::int n from public.schema_migration_ledger where filename = $1 and status = 'APPLIED'`, [FILE]);
    if (PRE && led.n > 0) throw new Error(`--pre refused: ${FILE} is already APPLIED`);
    if (!PRE && led.n === 0) throw new Error(`${FILE} is not applied (use --pre for the dry run)`);
    const qa = await one(`select id from public.exams where slug = $1`, [QA_EXAM]);
    const cgl = await one(`select e.id from public.exams e join public.exam_syllabus_versions v on v.exam_id = e.id where e.slug = 'ssc-cgl' and v.status = 'PUBLISHED' limit 1`);
    if (!qa || !cgl) throw new Error('the QA exam or the SSC CGL PUBLISHED version is missing');
    await assertQaExam(c, qa.id); // QA-EXAM-GUARD: before any write to an exam's syllabus data (SSC CGL is read only)
    const before = await totals();
    if (!LOCAL) chk(`E-0a production master outlines before the run: ${B3O.describe(before)} (B3 pin ${B3O.B3.rows} / ${B3O.B3.lines} + hash; negative controls ok)`, B3O.b3Problems(before).length === 0 && B3O.selfTestOk(), B3O.b3Problems(before).join('; '));
    const cglMaps = Object.fromEntries((await q(`select m.canonical_node_type t, count(*)::int n from public.exam_syllabus_canonical_mappings m
        join public.exam_syllabus_nodes sn on sn.id = m.syllabus_node_id join public.exam_syllabus_versions v on v.id = sn.syllabus_version_id
        where v.exam_id = $1 and v.status = 'PUBLISHED' group by 1`, [cgl.id])).map((r) => [r.t, r.n]));
    chk(`E-0b SSC CGL PUBLISHED maps ${cglMaps.SUBTOPIC || 0} SUBTOPIC / ${cglMaps.TOPIC || 0} TOPIC (expected 147 / 0: the explicit-only rule cannot change it)`,
      (cglMaps.SUBTOPIC || 0) === CGL_MAPPINGS.SUBTOPIC && (cglMaps.TOPIC || 0) === CGL_MAPPINGS.TOPIC, JSON.stringify(cglMaps));

    // ------------------------------------------------------------------ E-1 schema
    await block(async () => {
      const cols = await q(`select table_name || '.' || column_name c from information_schema.columns where table_schema = 'public' and (
          (table_name = 'exam_syllabus_canonical_mappings' and column_name = 'position')
          or (table_name = 'syllabus_intake_sessions' and column_name in ('subject_node_id', 'target_version_id', 'target_paper_node_id'))
          or (table_name = 'syllabus_intake_items' and column_name in ('outline', 'outline_action'))) order by 1`);
      const cons = await q(`select conname, pg_get_constraintdef(oid) d from pg_constraint where conname in ('chk_intake_session_contract', 'chk_intake_item_outline_level',
          'chk_intake_item_outline_action', 'taxonomy_node_outlines_source_check') order by 1`);
      const consOk = cons.length === 4 && /contract_version = 4/.test(cons.find((x) => x.conname === 'chk_intake_session_contract').d)
        && /EXAM_INTAKE/.test(cons.find((x) => x.conname === 'taxonomy_node_outlines_source_check').d);
      chk('E-1a columns: mapping position; session subject / target draft / target paper; item outline + outline_action; contract 4 + EXAM_INTAKE source constraints',
        cols.length === 6 && consOk, JSON.stringify({ cols: cols.map((x) => x.c), cons }));
      const trg = await q(`select t.tgname, pg_get_triggerdef(t.oid) d from pg_trigger t where t.tgname in ('trg_guard_exam_intake_items', 'trg_guard_exam_intake_sessions') order by 1`);
      chk('E-1b guards: items BEFORE UPDATE OF decision, decision_node_id; sessions BEFORE UPDATE OF status; FOR EACH ROW',
        trg.length === 2 && /BEFORE UPDATE OF decision, decision_node_id ON public\.syllabus_intake_items FOR EACH ROW/.test(trg[0].d)
        && /BEFORE UPDATE OF status ON public\.syllabus_intake_sessions FOR EACH ROW/.test(trg[1].d), JSON.stringify(trg));
      const fns = await q(`select p.oid::regprocedure::text sig, p.prosecdef, p.proconfig,
          has_function_privilege('anon', p.oid, 'EXECUTE') anon_x, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth_x,
          has_function_privilege('service_role', p.oid, 'EXECUTE') svc_x,
          (select count(*)::int from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') public_x
          from pg_proc p where p.oid = any($1::regprocedure[])`, [[...NEW_FNS, ...GUARDS]]);
      const bad = fns.filter((f) => f.prosecdef || JSON.stringify(f.proconfig) !== JSON.stringify(['search_path=""']) || f.anon_x || f.auth_x || f.public_x > 0
        || (NEW_FNS.some((s) => s.replace('public.', '').replace(/,/g, ', ') === f.sig) ? !f.svc_x : false));
      const svcMissing = fns.filter((f) => !f.sig.startsWith('fn_guard') && !f.svc_x).map((f) => f.sig);
      chk('E-1c the 6 new functions + 2 guards: INVOKER, search_path "", no anon / authenticated / PUBLIC EXECUTE; the 6 callable by service_role',
        fns.length === 8 && bad.length === 0 && svcMissing.length === 0, JSON.stringify({ n: fns.length, bad, svcMissing }));
      await c.query('SAVEPOINT later');
      await rollbackLater();
      const m = await fnMd5();
      await c.query('ROLLBACK TO SAVEPOINT later');
      chk('E-1d the 3 re-created functions hash to the pinned 154 definitions (later migrations rolled back first)', JSON.stringify(m) === JSON.stringify(POST_MD5), JSON.stringify(m));
      const g = await one(`select (select prosecdef from pg_proc where oid = $1::regprocedure) o_def, has_function_privilege('anon', $1::regprocedure, 'EXECUTE') o_anon,
          has_function_privilege('authenticated', $1::regprocedure, 'EXECUTE') o_auth,
          (select prosecdef from pg_proc where oid = $2::regprocedure) rm_def, has_function_privilege('anon', $2::regprocedure, 'EXECUTE') rm_anon,
          (select prosecdef from pg_proc where oid = $3::regprocedure) os_def, has_function_privilege('anon', $3::regprocedure, 'EXECUTE') os_anon,
          has_function_privilege('authenticated', $3::regprocedure, 'EXECUTE') os_auth, has_function_privilege('service_role', $3::regprocedure, 'EXECUTE') os_svc`,
      [SIGS.outline, SIGS.read_model, SIGS.outline_set]);
      chk('E-1e unchanged modes: course outline INVOKER for anon + authenticated; read model DEFINER for anon; outline_set service_role only',
        g.o_def === false && g.o_anon && g.o_auth && g.rm_def === true && g.rm_anon && g.os_def === false && !g.os_anon && !g.os_auth && g.os_svc, JSON.stringify(g));
      const secdef = await one(`select count(*)::int n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.prosecdef
          and (p.proname like 'fn_syllabus_exam_%' or p.proname in ('fn_taxonomy_node_used_by', 'fn_guard_exam_intake_items', 'fn_guard_exam_intake_sessions'))`);
      chk('E-1f no SECURITY DEFINER function added', secdef.n === 0, JSON.stringify(secdef));
      const col = await one(`select has_column_privilege('anon', 'public.exam_syllabus_canonical_mappings', 'position', 'SELECT') pos,
          has_column_privilege('anon', 'public.exam_syllabus_canonical_mappings', 'reviewed_by', 'SELECT') rby,
          has_table_privilege('anon', 'public.exam_syllabus_canonical_mappings', 'SELECT') tbl`);
      chk('E-1g anon reads the mapping table by a column list: position added (the course outline reads it); reviewed_by still hidden, no table-wide grant',
        col.pos === true && col.rby === false && col.tbl === false, JSON.stringify(col));
    });

    // ------------------------------------------------------------------ E-2 the exam draft
    await block(async () => {
      const [old] = await q(`insert into public.exam_syllabus_versions (exam_id, version_tag, version_number, status, tier)
          values ($1, 'e1-old-draft', (select coalesce(max(version_number), 0) + 1 from public.exam_syllabus_versions where exam_id = $1), 'DRAFT', $2) returning id`, [qa.id, TIER]);
      const refused = await svc(`select public.fn_syllabus_exam_draft_open($1, null, $2, $3::jsonb, null, $4) r`, [qa.id, TIER, JSON.stringify(papers), ACTOR]);
      const oldStill = await one(`select status from public.exam_syllabus_versions where id = $1`, [old.id]);
      await archive(old.id);
      const opened = await openDraft(qa.id);
      const again = await openDraft(qa.id);
      const ver = await one(`select status, tier, metadata from public.exam_syllabus_versions where id = $1`, [opened.version_id]);
      const pp = await q(`select raw_title as name, display_order, metadata, parent_node_id from public.exam_syllabus_nodes where syllabus_version_id = $1 order by display_order`, [opened.version_id]);
      const [audit] = await q(`select count(*)::int n from public.admin_audit_logs where action_type = 'SYLLABUS_EXAM_DRAFT_OPEN' and target_id = $1::text`, [opened.version_id]);
      chk('E-2a an older (non exam-intake) DRAFT → P0001 "Archive it first", the old draft untouched; archived → a new exam-intake DRAFT with 2 papers (marks / duration / negative marking kept), audited; opening again → the same draft, created:false',
        err(refused, 'P0001', /older DRAFT .* Archive it first/) && oldStill.status === 'DRAFT' && opened.created === true && opened.papers === 2
        && ver.status === 'DRAFT' && ver.tier === TIER && ver.metadata.exam_intake?.contract_version === 4
        && pp.length === 2 && pp[0].name === papers[0].name && pp.every((x) => x.parent_node_id === null) && Number(pp[0].metadata.marks) === 200 && pp[0].metadata.duration_minutes === 60
        && pp[0].metadata.negative_marking === papers[0].negative_marking && audit.n === 1 && again.created === false && again.version_id === opened.version_id,
        JSON.stringify({ refused: show(refused), oldStill, opened, again, ver, pp: pp.length, audit }));
      const badArgs = [['0 papers', [qa.id, 'e1-other', '[]']], ['11 papers', [qa.id, 'e1-other', JSON.stringify(Array.from({ length: 11 }, (_, i) => ({ name: `P${i}` })))]],
        ['markup name', [qa.id, 'e1-other', JSON.stringify([{ name: '<b>x</b>' }])]], ['bad tier', [qa.id, 'Bad Tier', JSON.stringify(papers)]], ['bad marks', [qa.id, 'e1-other', JSON.stringify([{ name: 'P', marks: 'lots' }])]]];
      const badR = await svcAll(badArgs.map(([, args]) => [`select public.fn_syllabus_exam_draft_open($1, null, $2, $3::jsonb, null, $4) r`, [...args, ACTOR]]));
      const bad = badArgs.map(([label], i) => [label, badR[i]]).filter(([, r]) => !err(r, '22023')).map(([label, r]) => `${label}: ${show(r)}`);
      const anon = await run(`select public.fn_syllabus_exam_draft_open($1, null, 'x', '[]', null, 'x')`, [qa.id], 'anon', { role: 'anon' });
      const auth = await run(`select public.fn_syllabus_exam_draft_open($1, null, 'x', '[]', null, 'x')`, [qa.id], 'authenticated', { role: 'authenticated', app_metadata: { role: 'admin' } });
      chk('E-2b bad papers / tier → 22023; anon and an admin JWT cannot call it (42501)', bad.length === 0 && err(anon, '42501') && err(auth, '42501'), JSON.stringify({ bad, anon: show(anon), auth: show(auth) }));
    });

    // ------------------------------------------------------------------ E-3 … E-10 one subject paste, end to end
    await block(async () => {
      const t = await subjectTree('A');
      const draft = await openDraft(qa.id);
      const [P1, P2] = await paperIds(draft.version_id);
      const versionsBefore = (await one(`select count(*)::int n from public.exam_syllabus_versions where exam_id = $1`, [qa.id])).n;

      // E-3 negative creates first (each under its own savepoint)
      const negCalls = {
        contract3: createCall(draft.version_id, P1, t.S, pasteItems(t, 'A'), { contract_version: 3, based_on: 'x' }),
        noBasedOn: createCall(draft.version_id, P1, t.S, pasteItems(t, 'A'), { contract_version: 4 }),
        keyS: createCall(draft.version_id, P1, t.S, [{ key: 's', level: 'TOPIC', name: 'X', match_status: 'NEW' }]),
        wrongExact: createCall(draft.version_id, P1, t.S, [{ key: 'x', level: 'TOPIC', name: 'X', match_status: 'EXACT', matched_node_id: t.A1 }]),
        markup: createCall(draft.version_id, P1, t.S, [{ key: 'x', level: 'TOPIC', name: '<script>x</script>', match_status: 'NEW' }]),
        longOutline: createCall(draft.version_id, P1, t.S, [{ key: 'x', level: 'TOPIC', name: 'X', match_status: 'NEW', outline: Array.from({ length: 31 }, (_, i) => `Line ${i}`) }]),
        subjectLevel: createCall(draft.version_id, P1, t.S, [{ key: 'x', level: 'SUBJECT', name: 'X', match_status: 'NEW' }]),
        orphanSub: createCall(draft.version_id, P1, t.S, [{ key: 'x', parent_key: 'nope', level: 'SUBTOPIC', name: 'X', match_status: 'NEW' }]),
        notSubject: createCall(draft.version_id, P1, t.T1, pasteItems(t, 'A')),
        foreignPaper: createCall(draft.version_id, t.S, t.S, pasteItems(t, 'A')),
      };
      const negR = await svcAll(Object.values(negCalls));
      const neg = Object.fromEntries(Object.keys(negCalls).map((k, i) => [k, negR[i]]));
      const negBad = Object.entries(neg).filter(([, r]) => !err(r, '22023')).map(([k, r]) => `${k}: ${show(r)}`);
      const created = await create(draft.version_id, P1, t.S, pasteItems(t, 'A'));
      const sid = created.ok ? created.rows[0].r : null;
      const second = await create(draft.version_id, P1, t.S, pasteItems(t, 'A'));
      const sess = sid ? await one(`select contract_version, status, subject_node_id, target_version_id, target_paper_node_id, exam_id, tier from public.syllabus_intake_sessions where id = $1`, [sid]) : null;
      const root = sid ? await it(sid, 's') : null;
      chk('E-3a bad subject pastes → 22023 (contract 3, no based_on, key "s", an EXACT claim outside its parent, markup, a 31-line outline, a SUBJECT item, an orphan subtopic, a non-subject, a foreign paper)',
        negBad.length === 0, JSON.stringify(negBad));
      chk('E-3b a subject paste is stored: contract 4, REVIEW, its subject / draft / paper; the SUBJECT root pre-linked (LINK to the subject); a second open review of the same subject → P0001',
        !!sid && sess.contract_version === 4 && sess.status === 'REVIEW' && sess.subject_node_id === t.S && sess.target_version_id === draft.version_id && sess.target_paper_node_id === P1
        && sess.exam_id === qa.id && sess.tier === TIER && root.level === 'SUBJECT' && root.decision === 'LINK' && root.decision_node_id === t.S && err(second, 'P0001', /already open/),
        JSON.stringify({ created: show(created), sess, root, second: show(second) }));

      // E-4 the SUBJECT is fixed
      const direct = await run(`update public.syllabus_intake_items set decision_node_id = $1 where id = $2`, [t.T1, root.id]);
      const v3 = await svc(`select public.fn_syllabus_intake_decide($1, 'IGNORE', null, null, $2)`, [root.id, ACTOR]);
      const rootAfter = await it(sid, 's');
      chk('E-4 the subject of a subject paste is fixed: a direct UPDATE and the v3 decide on the SUBJECT item are refused (22023 / refused), unchanged',
        err(direct, '22023', /subject of a subject paste is fixed/) && !v3.ok && rootAfter.decision === 'LINK' && rootAfter.decision_node_id === t.S,
        JSON.stringify({ direct: show(direct), v3: show(v3), rootAfter }));

      // E-5 decisions + summary
      const s0 = await summary(sid);
      const notYet = await importS(sid);
      const decBad = await decideAll(sid, t);
      const s1 = await summary(sid);
      const all = await items(sid);
      const newNodes = all.filter((x) => ['a3', 't3', 'b1'].includes(x.item_key)).map((x) => x.decision_node_id);
      chk('E-5a summary before decisions: 8 items, 4 reused (EXACT), 3 new, 1 close, 8 undecided, 6 outline lines; import refused (P0001 "not decided")',
        s0.items === 8 && s0.reused === 4 && s0.new_to_master === 3 && s0.close === 1 && s0.undecided === 8 && s0.outline_lines === 6 && err(notYet, 'P0001', /not decided/),
        JSON.stringify({ s0, notYet: show(notYet) }));
      chk('E-5b decisions through the v3 functions: LINK / APPROVE_NEW (master nodes created under the linked parents) / IGNORE; summary: 0 undecided, 1 ignored, 1 shared outline open (A1)',
        decBad.length === 0 && s1.undecided === 0 && s1.ignored === 1 && s1.reused === 4 && s1.new_to_master === 3 && s1.shared_outline_changes === 1 && s1.shared_outline_open === 1
        && newNodes.every(Boolean), JSON.stringify({ decBad, s1, newNodes }));

      // E-6 Used by: PUBLISHED mapping of T1 (ancestor of A1) + this DRAFT does not map anything yet; an ARCHIVED one never counts
      const pubV = await publishMapped(qa.id, [[[t.T1, null]]], 'e1-used-by');
      const arcV = await publishMapped(qa.id, [[[t.A1, null]]], 'e1-used-by-arc');
      await archive(arcV);
      const ub = await svcR(`select public.fn_taxonomy_node_used_by($1) r`, [t.A1]);
      const ubT2 = await svcR(`select public.fn_taxonomy_node_used_by($1) r`, [t.T2]);
      chk('E-6 "Used by" A1: the PUBLISHED QA version via ANCESTOR (T1); the ARCHIVED one never; T2 (unmapped) → []',
        ub.length === 1 && ub[0].version_id === pubV && ub[0].via === 'ANCESTOR' && ub[0].via_node_id === t.T1 && ub[0].status === 'PUBLISHED' && ub[0].exam_slug === QA_EXAM
        && Array.isArray(ubT2) && ubT2.length === 0, JSON.stringify({ ub, ubT2 }));

      // E-7 Keep / Replace
      const blocked = await importS(sid);
      const onSame = await action(sid, 'a2', 'KEEP');
      const onNew = await action(sid, 'a3', 'KEEP');
      const badAct = await action(sid, 'a1', 'MERGE');
      const keep = await action(sid, 'a1', 'KEEP');
      const [aAudit] = await q(`select count(*)::int n, max((new_value -> 'used_by' -> 0 ->> 'via')) via from public.admin_audit_logs where action_type = 'SYLLABUS_EXAM_INTAKE_OUTLINE_ACTION' and target_id = $1::text`, [await idOf(sid, 'a1')]);
      const s2 = await summary(sid);
      chk('E-7a Keep / Replace: import waits for it (P0001); refused where the master outline is the same (A2) or empty (new A3) (P0001), a bad choice 22023; KEEP on A1 → audited with "used by"; nothing open',
        err(blocked, 'P0001', /need Keep or Replace/) && err(onSame, 'P0001', /no shared-outline conflict/) && err(onNew, 'P0001', /no shared-outline conflict/) && err(badAct, '22023')
        && keep.ok && keep.rows[0].r.action === 'KEEP' && keep.rows[0].r.used_by.length === 1 && aAudit.n === 1 && aAudit.via === 'ANCESTOR' && s2.shared_outline_open === 0,
        JSON.stringify({ blocked: show(blocked), onSame: show(onSame), onNew: show(onNew), badAct: show(badAct), keep: show(keep), aAudit, s2 }));

      // E-8 import into the SAME draft
      const a1Before = await outlineOf(t.A1);
      const imp = await importS(sid);
      const r = imp.ok ? imp.rows[0].r : {};
      const tr = await tree(draft.version_id);
      const sec = tr.filter((n) => n.node_kind === 'SECTION');
      const units = tr.filter((n) => n.node_kind === 'UNIT').sort((a, b) => a.display_order - b.display_order);
      const mapOf = (u) => (u.maps || []).map((m) => `${m.node}@${m.pos}`).join(',');
      const nn = Object.fromEntries((await items(sid)).map((x) => [x.item_key, x.decision_node_id]));
      const outl = { a1: await outlineOf(t.A1), a2: await outlineOf(t.A2), a3: await outlineOf(nn.a3), t2: await outlineOf(t.T2) };
      const unitOutlines = tr.filter((n) => n.metadata && Object.prototype.hasOwnProperty.call(n.metadata, 'outlines')).length;
      const sessAfter = await one(`select status, imported_version_id from public.syllabus_intake_sessions where id = $1`, [sid]);
      const versionsAfter = (await one(`select count(*)::int n from public.exam_syllabus_versions where exam_id = $1 and created_at >= now()`, [qa.id])).n;
      const draftAfter = await one(`select status from public.exam_syllabus_versions where id = $1`, [draft.version_id]);
      const [impAudit] = await q(`select count(*)::int n from public.admin_audit_logs where action_type = 'SYLLABUS_EXAM_INTAKE_IMPORT' and target_id = $1::text`, [draft.version_id]);
      const [olAudit] = await q(`select count(*)::int n from public.admin_audit_logs where actor_email = $1 and action_type like 'TAXONOMY_OUTLINE%' and target_id = any($2::text[])`, [ACTOR, [t.T2, nn.a3]]);
      chk('E-8a import into the SAME draft (still DRAFT, no new version): one SECTION under Paper I (metadata.subject_id) → 3 UNITs in paste order (the ignored topic left out); session IMPORTED into the draft; audited',
        imp.ok && r.version_id === draft.version_id && r.units === 3 && sec.length === 1 && sec[0].parent_node_id === P1 && sec[0].metadata.subject_id === t.S
        && units.length === 3 && units.every((u) => u.parent_node_id === sec[0].id) && units.map((u) => u.name).join('|') === 'E1 A Topic One|E1 A Topic Two|E1 A Topic Three New'
        && sessAfter.status === 'IMPORTED' && sessAfter.imported_version_id === draft.version_id && draftAfter.status === 'DRAFT' && impAudit.n === 1,
        JSON.stringify({ imp: show(imp), r, sec: sec.length, units: units.map((u) => u.name), sessAfter, versionsBefore, versionsAfter, draftAfter, impAudit }));
      chk('E-8b mappings: Topic One maps ONLY its subtopics, explicitly, in paste order (A2@1, A1@2, A3@3); Topic Two (no subtopics) maps itself @1; Topic Three maps B1 @1; method EXAM_INTAKE',
        mapOf(units[0]) === `${t.A2}@1,${t.A1}@2,${nn.a3}@3` && mapOf(units[1]) === `${t.T2}@1` && mapOf(units[2]) === `${nn.b1}@1`
        && units.flatMap((u) => u.maps || []).every((m) => m.method === 'EXAM_INTAKE' && m.status === 'MANUALLY_MAPPED'),
        JSON.stringify(units.map((u) => mapOf(u))));
      chk('E-8c outlines go to the MASTER only: T2 + new A3 set (source EXAM_INTAKE, audited); A2 same (kept); A1 KEEP (master unchanged); no unit carries outlines',
        r.outlines_set === 2 && r.outlines_same === 1 && r.outlines_kept === 1 && r.outlines_replaced === 0
        && outl.t2?.source === 'EXAM_INTAKE' && outl.t2.items.join('|') === 'Topic two line' && outl.a3?.source === 'EXAM_INTAKE'
        && outl.a2.source === 'OWNER' && JSON.stringify(outl.a1) === JSON.stringify(a1Before) && unitOutlines === 0 && olAudit.n >= 2,
        JSON.stringify({ r, outl, unitOutlines, olAudit }));

      // E-9 a second subject on Paper II; then re-import subject A with REPLACE
      const t2 = await subjectTree('B');
      const sB = (await create(draft.version_id, P2, t2.S, pasteItems(t2, 'B', { a1Outline: ['Master line one', 'Master line two'] }))).rows?.[0]?.r;
      const decB = await decideAll(sB, t2);
      const impB = await importS(sB);
      const tr1 = await tree(draft.version_id);
      const secs1 = tr1.filter((n) => n.node_kind === 'SECTION');
      const secA1 = secs1.find((x) => x.metadata.subject_id === t.S);
      const unitsA1 = tr1.filter((n) => n.node_kind === 'UNIT' && n.parent_node_id === secA1.id).map((u) => u.id).sort().join(',');
      const sA2 = (await create(draft.version_id, P1, t.S, pasteItems(t, 'A').filter((x) => x.key !== 't3' && x.key !== 'b1')
        .map((x) => (x.match_status === 'NEW' && x.key === 'a3' ? { ...x, match_status: 'EXACT', matched_node_id: nn.a3 } : x)))).rows?.[0]?.r;
      await decideMany(sA2, [['t1', 'LINK', t.T1], ['a1', 'LINK', t.A1], ['a2', 'LINK', t.A2], ['a3', 'LINK', nn.a3], ['t2', 'LINK', t.T2], ['t4', 'IGNORE', null]]);
      const rep = await action(sA2, 'a1', 'REPLACE');
      // a changed decision clears the choice (trigger), then it is chosen again
      await q(`update public.syllabus_intake_items set decision_node_id = $1 where id = $2`, [t.A1, await idOf(sA2, 'a1')]);
      const afterSame = (await it(sA2, 'a1')).outline_action;
      await q(`update public.syllabus_intake_items set decision = 'ALIAS' where id = $1`, [await idOf(sA2, 'a1')]);
      const cleared = (await it(sA2, 'a1')).outline_action;
      await q(`update public.syllabus_intake_items set decision = 'LINK' where id = $1`, [await idOf(sA2, 'a1')]);
      const rep2 = await action(sA2, 'a1', 'REPLACE');
      const impA2 = await importS(sA2);
      const tr2 = await tree(draft.version_id);
      const secs2 = tr2.filter((n) => n.node_kind === 'SECTION');
      const secA2 = secs2.find((x) => x.metadata.subject_id === t.S);
      const secB2 = secs2.find((x) => x.metadata.subject_id === t2.S);
      const unitsA2 = tr2.filter((n) => n.node_kind === 'UNIT' && n.parent_node_id === secA2.id);
      const staleMaps = (await one(`select count(*)::int n from public.exam_syllabus_canonical_mappings m where m.syllabus_node_id = any($1::uuid[])`, [unitsA1.split(',')])).n;
      const a1After = await outlineOf(t.A1);
      chk('E-9a a second subject → its own SECTION under Paper II (the first untouched); the subject paste for B: A1 outline equal to the master → no Keep / Replace needed',
        decB.length === 0 && impB.ok && secs1.length === 2 && secs1.find((x) => x.metadata.subject_id === t2.S).parent_node_id === P2,
        JSON.stringify({ decB, impB: show(impB), secs: secs1.length }));
      chk('E-9b a changed decision clears Keep / Replace (the same node keeps it); re-importing subject A replaces ONLY its section (same place, old units + mappings gone, 2 units now); subject B untouched; REPLACE writes A1\'s master outline (EXAM_INTAKE)',
        rep.ok && afterSame === 'REPLACE' && cleared === null && rep2.ok && impA2.ok && impA2.rows[0].r.replaced_section === true && impA2.rows[0].r.outlines_replaced === 1
        && secs2.length === 2 && secA2.display_order === secA1.display_order && secA2.id !== secA1.id && unitsA2.length === 2 && staleMaps === 0
        && secB2 && secB2.id === secs1.find((x) => x.metadata.subject_id === t2.S).id
        && a1After.source === 'EXAM_INTAKE' && a1After.items.join('|') === 'Paste line one|Paste line two',
        JSON.stringify({ rep: show(rep), afterSame, cleared, rep2: show(rep2), impA2: show(impA2), secs: secs2.length, unitsA2: unitsA2.length, staleMaps, a1After }));

      // E-10 the v3 import never imports a subject paste
      const t3 = await subjectTree('C');
      const sC = (await create(draft.version_id, P1, t3.S, pasteItems(t3, 'C', { a1Outline: ['Master line one', 'Master line two'] }))).rows?.[0]?.r;
      await decideAll(sC, t3);
      const v3open = await svc(`select public.fn_syllabus_intake_import($1, null, null, $2) r`, [sC, ACTOR]);
      await archive(draft.version_id);
      const v3closed = await svc(`select public.fn_syllabus_intake_import($1, null, null, $2) r`, [sC, ACTOR]);
      const e1closed = await importS(sC);
      const sCAfter = await one(`select status from public.syllabus_intake_sessions where id = $1`, [sC]);
      const drafts = (await one(`select count(*)::int n from public.exam_syllabus_versions where exam_id = $1 and status = 'DRAFT'`, [qa.id])).n;
      // the guard itself: a subject paste marked IMPORTED into anything but its exam draft (here the PUBLISHED QA version)
      const other = (await one(`select id from public.exam_syllabus_versions where exam_id = $1 and status = 'PUBLISHED' limit 1`, [qa.id])).id;
      const forged = await run(`update public.syllabus_intake_sessions set status = 'IMPORTED', imported_version_id = $1 where id = $2`, [other, sC]);
      chk('E-10 the v3 import never imports a subject paste: refused while the draft is open and after it is archived (P0001, no draft left behind); the guard refuses marking it IMPORTED into any other version (22023); the exam import refuses an archived draft (P0001)',
        err(v3open, 'P0001') && !v3closed.ok && err(forged, '22023', /imported only into its exam draft/) && err(e1closed, 'P0001', /no longer open/) && sCAfter.status === 'REVIEW' && drafts === 0,
        JSON.stringify({ v3open: show(v3open), v3closed: show(v3closed), forged: show(forged), e1closed: show(e1closed), sCAfter, drafts }));
    });

    // ------------------------------------------------------------------ E-11 explicit-only course rule
    await block(async () => {
      const [S] = await nodes([[null, 'SUBJECT', 'E1 Smoke Subject Course']]);
      const [T, U] = await nodes([[S, 'TOPIC', 'E1 Course Topic', 0], [S, 'TOPIC', 'E1 Course Topic U', 1]]);
      const [A, B, X, Y] = await nodes([[T, 'SUBTOPIC', 'E1 Course Sub A', 0], [T, 'SUBTOPIC', 'E1 Course Sub B', 1], [U, 'SUBTOPIC', 'E1 Course Sub X', 0], [U, 'SUBTOPIC', 'E1 Course Sub Y', 1]]);
      const [AC, XC] = await nodes([[A, 'CONCEPT', 'E1 Course Sub A Concept', 0], [X, 'CONCEPT', 'E1 Course Sub X Concept', 0]]); // a CONCEPT sits only under a SUBTOPIC (taxonomy rule)
      const lessonNodes = { T, A, AC, B, U, X, XC, Y };
      const docIds = await publishNodeLessons(svc, Object.values(lessonNodes).map((n) => [n, lessonExample(n)]), ACTOR);
      const doc = Object.fromEntries(Object.keys(lessonNodes).map((k, i) => [k, docIds[i]]));
      // unit 1 maps the TOPIC T only; unit 2 maps Y @1 and X @2 (the exam's order reverses the master order)
      await publishMapped(qa.id, [[[T, null]], [[Y, 1], [X, 2]]], 'e1-course');
      const o = await anonR(`select public.fn_exam_course_outline($1, null, 'en') r`, [qa.id]);
      const ls = lessonsOf(o);
      const has = (k) => ls.some((l) => l.d === doc[k]);
      const chT = (o.chapters || []).find((ch) => ch.topic_id === T);
      const chU = (o.chapters || []).find((ch) => ch.topic_id === U);
      chk('E-11a a mapped TOPIC brings only its own lesson: T in the course; its subtopics A, B and A\'s concept are NOT (no descendant pull-in)',
        has('T') && !has('A') && !has('B') && !has('AC') && !!chT && chT.lessons.length === 1, JSON.stringify({ chapters: (o.chapters || []).length, ls: ls.length, T: has('T'), A: has('A'), B: has('B'), AC: has('AC') }));
      chk('E-11b mapped subtopics follow the exam\'s position (Y @1 before X @2, master order is X, Y), X\'s CONCEPT child right after X; the unmapped topic U\'s own lesson is not in the course',
        !!chU && chU.lessons.map((l) => l.document_id).join(',') === [doc.Y, doc.X, doc.XC].join(',') && !has('U'),
        JSON.stringify(chU ? chU.lessons.map((l) => Object.keys(doc).find((k) => doc[k] === l.document_id)) : null));
      const rm = await anonR(`select public.fn_exam_syllabus_read_model($1, null) r`, [qa.id]);
      const topics = (rm.nodes || []).flatMap((n) => n.topics || []);
      const rmT = topics.find((x) => x.topic_id === T);
      const rmU = topics.find((x) => x.topic_id === U);
      chk('E-11c the read model counts the same set: topic T → 1 servable lesson (T), topic U → 3 (Y, X, XC)',
        rmT && rmT.servable_documents === 1 && rmU && rmU.servable_documents === 3, JSON.stringify({ rmT, rmU }));
      // every exam with a PUBLISHED syllabus: course lessons ⊆ mapped nodes ∪ their CONCEPT children
      const exams = await q(`select distinct exam_id id from public.exam_syllabus_versions where status = 'PUBLISHED' and is_active`);
      const ids = exams.map((e) => e.id);
      const allowed = new Set((await q(`with m as (select v.exam_id, m.canonical_node_id id from public.exam_syllabus_canonical_mappings m join public.exam_syllabus_nodes sn on sn.id = m.syllabus_node_id
            join public.exam_syllabus_versions v on v.id = sn.syllabus_version_id where v.exam_id = any($1::uuid[]) and v.status = 'PUBLISHED' and v.is_active)
            select exam_id, id from m union select m.exam_id, c.id from public.canonical_taxonomy_nodes c join m on c.parent_id = m.id where c.node_type = 'CONCEPT'`, [ids])).map((r) => `${r.exam_id} ${r.id}`));
      const courses = await q(`select e.id, l.lang, public.fn_exam_course_outline(e.id, null, l.lang) r from unnest($1::uuid[]) e(id) cross join unnest(array['en', 'hi']) l(lang)`, [ids]);
      if (courses.length !== ids.length * 2) throw new Error(`E-11d read ${courses.length} course outlines for ${ids.length} exams`);
      const viol = [];
      for (const { id, lang, r } of courses) for (const l of lessonsOf(r)) if (!allowed.has(`${id} ${l.n}`)) viol.push({ exam: id.slice(0, 8), lang, node: l.n.slice(0, 8) });
      chk(`E-11d every exam with a PUBLISHED syllabus (${exams.length}): course lessons ⊆ mapped nodes ∪ their CONCEPT children (en + hi)`, viol.length === 0, JSON.stringify(viol.slice(0, 10)));
    });

    // ------------------------------------------------------------------ E-12 / E-13 rollback 154 REFUSES (project DB: no write)
    // owner decision 2026-12-09: on the project database nothing is cleared — rollback 154 must REFUSE while a PUBLISHED
    // version holds mapping positions (SSC GD v2). READ ONLY transaction: a rollback that got past its guards would fail
    // with 25006 at its first DROP, so even a broken guard writes nothing. The full rollback runs on --local only (below).
    const chain154 = (rb) => [...RB_FIRST.map((f) => body(f)), rb]; // 154's chain: nothing runs first
    const MUT154 = R154.withoutPositionGuard(RB); // the negative control: the position guard removed (a mutated copy)
    const objs154 = () => one(`select (select count(*)::int from pg_proc where oid = any(array[${[...NEW_FNS, ...GUARDS].map((s) => `to_regprocedure('${s}')`).join(', ')}]::oid[])) fns,
        (select count(*)::int from information_schema.columns where table_schema = 'public' and ((table_name = 'exam_syllabus_canonical_mappings' and column_name = 'position')
          or (table_name = 'syllabus_intake_sessions' and column_name in ('subject_node_id', 'target_version_id', 'target_paper_node_id'))
          or (table_name = 'syllabus_intake_items' and column_name in ('outline', 'outline_action')))) cols,
        (select count(*)::int from pg_trigger where tgname in ('trg_guard_exam_intake_items', 'trg_guard_exam_intake_sessions')) trg,
        (select pg_get_constraintdef(oid) from pg_constraint where conname = 'taxonomy_node_outlines_source_check') src`);
    const noPre = 'PRECONDITION NOT MET: --pre applies 154 inside a read-write block; no PUBLISHED version holds a position there — the refusal is unproven (not passed vacuously)';
    const refusalInfo = (r) => ({ why: r.why, pre: r.pre, full: r.full, stage: r.stage });
    if (PRE) {
      chk('E-12 rollback 154 REFUSES with no write while a PUBLISHED version holds mapping positions', false, noPre);
      chk('E-13 rollback 154 REFUSES with no write while a PUBLISHED version holds mapping positions; every 154 object stays', false, noPre);
    } else {
      await withLiveTransaction(c, async () => {
        const cglSnap = async () => {
          const { en, hi, rm } = await one(`select public.fn_exam_course_outline($1, null, 'en') en, public.fn_exam_course_outline($1, null, 'hi') hi,
              public.fn_exam_syllabus_read_model($1, null) rm`, [cgl.id]);
          return { en: md5(en), hi: md5(hi), list: md5(lessonsOf(en)), n: lessonsOf(en).length, rm: md5(rm) };
        };
        const b = await cglSnap();
        const r = await R154.refusal154(c, { chain: chain154(RB), rb154: RB });
        const a = await cglSnap();
        chk(`E-12 rollback 154 REFUSES with no write (READ ONLY transaction, nothing cleared) while ${R154.describe(r)}: the rollback stops with ROLLBACK_154 (P0001) and its position guard on its own with "mappings with a position exist"; SSC CGL course outline (en + hi), lesson list (${b.n} lessons) and read model identical before and after the refused rollback`,
          r.ok && JSON.stringify(a) === JSON.stringify(b), JSON.stringify({ refusal: refusalInfo(r), before: b, after: a }));
        const nc = await R154.refusal154(c, { chain: chain154(MUT154), rb154: MUT154 });
        chk('NC-E12 the position guard removed from rollback 154 (a mutated copy, READ ONLY transaction) → E-12 FAILS', nc.precondition === true && nc.ok === false, JSON.stringify(refusalInfo(nc)));
      }, { readOnly: true });

      await withLiveTransaction(c, async () => {
        const fb = await fnMd5();
        const ob = await objs154();
        const r = await R154.refusal154(c, { chain: chain154(RB), rb154: RB });
        const fa = await fnMd5();
        const oa = await objs154();
        const all = (o) => o.fns === NEW_FNS.length + GUARDS.length && o.cols === 6 && o.trg === 2 && /EXAM_INTAKE/.test(o.src);
        chk(`E-13 rollback 154 REFUSES with no write (READ ONLY transaction, nothing cleared) while ${R154.describe(r)}; afterwards every 154 object is still there (${NEW_FNS.length + GUARDS.length} functions, 6 columns, 2 triggers, the EXAM_INTAKE source) and the 3 re-created functions hash as before`,
          r.ok && all(ob) && JSON.stringify(oa) === JSON.stringify(ob) && JSON.stringify(fa) === JSON.stringify(fb), JSON.stringify({ refusal: refusalInfo(r), before: ob, after: oa, fb, fa }));
        const nc = await R154.refusal154(c, { chain: chain154(MUT154), rb154: MUT154 });
        chk('NC-E13 the position guard removed from rollback 154 (a mutated copy, READ ONLY transaction) → E-13 FAILS', nc.precondition === true && nc.ok === false, JSON.stringify(refusalInfo(nc)));
      }, { readOnly: true });
    }

    // ------------------------------------------------------------------ E-13a refused while the gate's own subject paste exists
    await block(async () => {
      const t = await subjectTree('R');
      const draft = await openDraft(qa.id);
      const [P1] = await paperIds(draft.version_id);
      const made = await create(draft.version_id, P1, t.S, pasteItems(t, 'R'));
      const r = await R154.attempt(c, chain154(RB)); // nothing cleared; the savepoint is rolled back
      chk('E-13a rollback 154 refused (P0001) while a subject paste exists — the gate\'s own QA paste on qa-syllabus-test; nothing cleared',
        made.ok && r.refused && r.code === 'P0001' && /^ROLLBACK_154: subject pastes \(contract 4\) exist/.test(r.msg), JSON.stringify({ made: show(made), r }));
    });

    // ------------------------------------------------------------------ LOCAL ONLY: the full rollback-154 proof
    // ROLLBACK-154-LOCAL-PROOF (docs/ops/BACKLOG.md): positions cleared → rollback runs → schema state. clear154Guarded
    // refuses on anything but a throwaway local PostgreSQL (scripts/live/_local-throwaway.cjs).
    if (!LOCAL) console.log('INFO E-12a / E-12b / E-12c / E-13L: the full rollback-154 proof runs only on a throwaway local PostgreSQL (--local=<port>; ROLLBACK-154-LOCAL-PROOF)');
    // E-12a / E-12b / E-12c (local): SSC CGL before / after + read-model delta (reported)
    if (LOCAL) await block(async () => {
      const snap = async () => {
        const en = (await q(`select public.fn_exam_course_outline($1, null, 'en') r`, [cgl.id]))[0].r;
        const hi = (await q(`select public.fn_exam_course_outline($1, null, 'hi') r`, [cgl.id]))[0].r;
        const rms = {};
        for (const e of await q(`select distinct e.id, e.slug from public.exams e join public.exam_syllabus_versions v on v.exam_id = e.id where v.status = 'PUBLISHED' and v.is_active order by e.slug`)) {
          const rm = (await q(`select public.fn_exam_syllabus_read_model($1, null) r`, [e.id]))[0].r;
          rms[e.slug] = Object.fromEntries(((rm && rm.nodes) || []).flatMap((n) => n.topics || []).map((x) => [x.topic_id, x.servable_documents]));
        }
        const cglRm = (await q(`select public.fn_exam_syllabus_read_model($1, null) r`, [cgl.id]))[0].r;
        return { en: md5(en), hi: md5(hi), list: md5(lessonsOf(en)), n: lessonsOf(en).length, nHi: lessonsOf(hi).length, rms, cglRm: md5(cglRm), cglRmRaw: cglRm };
      };
      await c.query('SAVEPOINT rb');
      await clear154Guarded(q); // before BOTH snapshots: they differ only by 154, not by the cleared intake data
      await rollbackLater(); // 154 alone: a later migration (155) has its own gate
      const after = await snap();
      for (const f of RB_FIRST) await c.query(body(f));
      await c.query(RB);
      const pre = await snap();
      await c.query('ROLLBACK TO SAVEPOINT rb');
      chk(`E-12a SSC CGL course outline (en + hi) and lesson list identical with 154 and without it (${pre.n} lessons en, ${pre.nHi} hi)`,
        pre.en === after.en && pre.hi === after.hi && pre.list === after.list, JSON.stringify({ pre: { en: pre.en, hi: pre.hi, list: pre.list, n: pre.n }, after: { en: after.en, hi: after.hi, list: after.list, n: after.n } }));
      const delta = [];
      for (const slug of Object.keys(pre.rms)) {
        for (const tid of new Set([...Object.keys(pre.rms[slug]), ...Object.keys(after.rms[slug] || {})])) {
          const b = pre.rms[slug][tid] ?? null;
          const a = (after.rms[slug] || {})[tid] ?? null;
          if (b !== a) delta.push(`${slug} topic ${tid.slice(0, 8)}: ${b} → ${a}`);
        }
      }
      // owner decision (c), 2026-12-04: the SSC CGL read model may differ in EXACTLY ONE leaf — the "Number System" TOPIC's
      // servable_documents 1 → 0. That 1 is a test-content lesson on the TOPIC node, which CGL does not map (it maps the 3
      // subtopics); before 154 the read model counted every lesson under the topic. Anything else differing fails. On a
      // local copy (no lessons) the read model must be identical.
      const leafDiff = (a, b, p = '', out = []) => {
        if (a && b && typeof a === 'object' && typeof b === 'object') {
          for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) leafDiff(a[k], b[k], `${p}${Array.isArray(a) ? `[${k}]` : `.${k}`}`, out);
        } else if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ path: p, pre: a ?? null, after: b ?? null });
        return out;
      };
      const diffs = leafDiff(pre.cglRmRaw, after.cglRmRaw);
      const ns = await one(`select n.id, n.node_type, n.name, n.hierarchy_path,
          exists (select 1 from public.exam_syllabus_canonical_mappings m join public.exam_syllabus_nodes sn on sn.id = m.syllabus_node_id
                    join public.exam_syllabus_versions v on v.id = sn.syllabus_version_id
                   where v.exam_id = $1 and v.status = 'PUBLISHED' and v.is_active and m.canonical_node_id = n.id) mapped
          from public.canonical_taxonomy_nodes n where n.hierarchy_path = 'quantitative-aptitude.number-system' and n.node_type = 'TOPIC' and n.is_active`, [cgl.id]);
      const nsLessons = ns ? await q(`select d.canonical_slug slug, d.is_test_content from public.fn_servable_node_lessons() s
          join public.learning_documents d on d.id = s.document_id where s.node_id = $1 order by 1`, [ns.id]) : [];
      // the expected 154 read model = the pre-154 one minus EXACTLY that one lesson. The read model lists a topic once per
      // mapped node (CGL maps Number System's 3 subtopics → 3 entries in ONE unit, each carrying the topic's count 1): every
      // entry with that topic_id 1 → 0, and the rolled-up counts (servable_documents, topics_with_documents) of that unit and
      // its ancestors 1 lower. totals stay as they are (measured: unchanged). The 154 read model must equal it exactly (hash).
      let expected = null;
      if (ns) {
        expected = JSON.parse(JSON.stringify(pre.cglRmRaw));
        const byId = new Map((expected.nodes || []).map((n) => [n.id, n]));
        const touched = new Set();
        const units = new Set();
        let bad = false;
        for (const n of expected.nodes || []) {
          for (const t of n.topics || []) {
            if (t.topic_id !== ns.id) continue;
            if (t.servable_documents !== 1) bad = true;
            t.servable_documents = 0;
            units.add(n.id);
            for (let x = n, hop = 0; x && hop < 10; x = byId.get(x.parent_id), hop++) touched.add(x.id);
          }
        }
        for (const id of touched) {
          const cn = byId.get(id).counts;
          cn.servable_documents -= 1;
          cn.topics_with_documents -= 1;
        }
        if (bad || units.size !== 1) expected = null; // one unit holds the topic; each entry had exactly that 1 lesson
      }
      const okProject = !!ns && !!expected && md5(expected) === after.cglRm && diffs.length > 0
        && ns.mapped === false && ns.node_type === 'TOPIC' && nsLessons.length === 1 && nsLessons[0].is_test_content === true;
      chk(LOCAL
        ? 'E-12b SSC CGL exam read model identical with 154 and without it (local copy: no lessons)'
        : `E-12b SSC CGL exam read model: EXACTLY one difference — "Number System" (unmapped TOPIC) servable lessons 1 → 0, its only lesson is test content (slug ${nsLessons.map((l) => l.slug).join(', ') || '?'}), shown on each of its mapped-subtopic entries, and the rolled-up counts of its unit and the unit's ancestors each 1 lower (${diffs.length} leaves); nothing else differs`,
        LOCAL ? diffs.length === 0 : okProject,
        JSON.stringify({ diffs: diffs.slice(0, 12).map((d) => `${d.path} ${d.pre}→${d.after}`), expectedMatches: !!expected && md5(expected) === after.cglRm, topic: ns && { name: ns.name, type: ns.node_type, mapped: ns.mapped }, lessons: nsLessons }));
      console.log(`INFO E-12c read model servable lessons per topic (every exam with a PUBLISHED syllabus), 154 vs without: ${delta.length ? delta.length + ' topic(s) change — ' + delta.slice(0, 20).join('; ') : 'no change'}`);
    });

    // E-13L (local): the full rollback 154
    if (LOCAL) await block(async () => {
      const t = await subjectTree('R');
      const draft = await openDraft(qa.id);
      const [P1] = await paperIds(draft.version_id);
      await create(draft.version_id, P1, t.S, pasteItems(t, 'R'));
      await clear154Guarded(q); // the gate's own paste AND the local copy's intake data (pastes, EXAM_INTAKE outlines, positions) — LOCAL ONLY
      for (const f of RB_FIRST) await c.query(body(f));
      await c.query(RB);
      const m = await fnMd5();
      const left = await objs154();
      chk('E-13L (local) rollback 154 with its guarded data cleared: the 3 functions hash back to the pre-154 definitions and every new function / column / trigger / EXAM_INTAKE source is gone',
        JSON.stringify(m) === JSON.stringify(PRE_MD5) && left.fns === 0 && left.cols === 0 && left.trg === 0 && !/EXAM_INTAKE/.test(left.src), JSON.stringify({ m, left }));
    });

    const after = await totals();
    if (!LOCAL) chk(`E-0c production master outlines after the run: ${B3O.describe(after)} (whole table unchanged)`, B3O.b3Problems(after).length === 0 && B3O.sameWhole(after, before) && JSON.stringify(after) === JSON.stringify(before), B3O.b3Problems(after).join('; ') || 'whole table changed');
    const aal2Left = await AAL2.afterRun(c, aal2Before, aal2T, { exact: Boolean(LOCAL) });
    chk('AAL2-FIXTURE after the run: no fixture session / factor row left; the QA accounts\' factor count (and, --local, session count) unchanged', !aal2Left, aal2Left);
  } catch (e) {
    ok = false;
    console.log(`FAIL EXAM-INTAKE-E1-LIVE crashed — ${String(e && e.message).slice(0, 500)}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`EXAM-INTAKE-E1-LIVE: ${ok ? 'ALL PASS' : 'FAILED'}${PRE ? ' (--pre: 154 applied inside each rolled-back block)' : ''}${LOCAL ? ` (local :${LOCAL})` : ''}${VARIANT ? ` (variant ${path.basename(VARIANT)})` : ''}`);
  process.exit(ok ? 0 : 1);
})();
