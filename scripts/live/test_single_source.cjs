#!/usr/bin/env node
/**
 * SINGLE-SOURCE (migration 153, decision #87 (a)) — DB gate SINGLE-SOURCE-LIVE. Every block runs in a transaction that is
 * ALWAYS rolled back (withLiveTransaction); nothing is written.
 *   --local=<port>  a throwaway LOCAL PostgreSQL (docs/database/LOCAL_PG_TEST.md); refuses any host but 127.0.0.1
 *   (default)       the project database — ONLY with the owner present
 *   --pre           153 is not applied yet: each block first runs the migration (the dry run)
 *   S-0a/b (project DB) the production master outlines hold the B3 copy (MIGRATED_FROM_EXAM 147 rows / 512 lines, hash
 *       pinned; other sources reported — DISPATCH-160-RED); the WHOLE table has the same hash before AND after the run
 *   S-1 schema: the guard trigger (BEFORE INSERT OR UPDATE OF metadata, row level) + its invoker function, search_path "",
 *       no client EXECUTE; the three re-created functions hash to the pinned 153 definitions; DEFINER / search_path /
 *       EXECUTE grants unchanged (create_draft: DEFINER, authenticated only; the other two: service_role only)
 *   S-2 the guard: adding outlines to a DRAFT unit (UPDATE) or inserting a unit with outlines → 22023 with the
 *       single-source message; another metadata change passes. S-2d (--pre / --local): a unit that already carries
 *       outlines may keep them unchanged or drop them, never change them
 *   S-3 W2 fn_syllabus_create_draft from a PUBLISHED version (as an admin JWT): every copied unit's metadata = the
 *       source's minus 'outlines' (0 copies keep outlines); the same mappings; the PUBLISHED version untouched
 *   S-4 W3 fn_syllabus__repointed_draft (service_role) on a PUBLISHED version: the copy has no outlines, the rest of each
 *       unit's metadata equal; the re-pointed mapping follows the target
 *   LIVE-REAL-ROW-WRITES (owner 2026-12-10): S-2 / S-2d / S-3 / S-4 no longer open DRAFTs on SSC CGL (a real exam). The
 *       source is the gate's OWN PUBLISHED version of the QA exam (assertQaExam) over its own QA_FIXTURE topic +
 *       subtopics, every unit with non-outline metadata. Its units carry outlines only where they can be written: --pre
 *       (before 153's guard exists) and --local (guard disabled on the throwaway copy only). On the project database
 *       after apply the guard refuses any new outline, so there S-3 proves the copy without an outline-bearing source;
 *       that create_draft strips outlines is then proven by S-1b (the pinned 153 definition) + S-6 (COPY_STRIPS).
 *   S-5 merge (QA fixtures): source-only outline → MOVED to the target (audited SET + CLEAR by the merge actor, the row's
 *       own source kept); two different outlines → P0001 naming both nodes + how to resolve, nothing changed; resolved
 *       (same lines) → SAME_KEPT; no outline → null, no outline audit. S-5r (project DB): two real CGL subtopics with
 *       different master outlines → refused the same way
 *   S-6 prosrc scan: every function that writes exam_syllabus_nodes.metadata is classified — copies strip 'outlines'
 *       (create_draft, repointed_draft); the v3 import (refused by the trigger when it carries outlines); the map import
 *       never writes 'outlines'. Any other / unclassified writer FAILS
 *   S-7 the lesson prompt's two sources still agree: for every node with a master outline, the master lines = the
 *       legacy unit reader's lines (PUBLISHED first, case-insensitive de-dup, ≤ 50) — 147 / 147 (production: over the B3
 *       copy, source MIGRATED_FROM_EXAM; intake outlines have no legacy copy by design — DISPATCH-160-RED)
 *   S-8 rollback 153 (in the transaction): trigger + function gone; the three functions hash to the pre-153 definitions
 * Run: node scripts/live/test_single_source.cjs --local=54329 [--pre]   |   node scripts/live/test_single_source.cjs [--pre]
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
// MFA-FACTOR-REMOVED-SESSION (184, owner 2026-12-21): an AAL2 team token needs a real session row (+ a verified factor);
// the shared helper makes one per transaction for the QA account, rolled back with it, and checks nothing is left
const AAL2 = require(path.join(ROOT, 'scripts/live/_qa-aal2-session.cjs'));
const { runFirst, body } = require(path.join(ROOT, 'scripts/db/rollback-chain.cjs'));

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const FILE = '20261203000153_single_source_outlines.sql';
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations', FILE), 'utf8');
const RB_FIRST = runFirst(153);
const RB = body('153_rollback.sql');
const B3O = require('./_b3-outlines.cjs'); // DISPATCH-160-RED: only the B3 copy (MIGRATED_FROM_EXAM) is pinned
const { assertQaExam, QA_EXAM } = require(path.join(ROOT, 'scripts/live/_qa-exam-guard.cjs'));
const { publishQaSyllabus } = require(path.join(ROOT, 'scripts/live/_qa-course.cjs'));
const ACTOR = 'single-source-153@courage-library.test';
const ADMIN_JWT = { role: 'authenticated', email: ACTOR, app_metadata: { role: 'admin' } }; // + aal2 / session_id per transaction (AAL2.begin)
const MUST_COVER_MAX = 50;
const SIGS = {
  create_draft: 'public.fn_syllabus_create_draft(uuid,uuid,uuid,text)',
  repointed: 'public.fn_syllabus__repointed_draft(uuid,uuid,uuid,uuid)',
  merge: 'public.fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)',
};
/** md5(pg_get_functiondef) before 153 (the live definitions 153 was written against) and after it */
const PRE_MD5 = { create_draft: '54f2e4ebc19d149607aeba4d4b211b62', repointed: '099157546861b157a22792b1f8438d56', merge: 'd3b0e4989e399f863198acb32cae5ab6' };
const POST_MD5 = { create_draft: '128de1733646be5158b20af17a074412', repointed: 'bc6a551bc249ea1395c58f234fa0a9a5', merge: 'f22cc0cb3c06f711e91553edd2316a1e' };
/** PINNED-GATES-1 (165, TAXONOMY-MERGE-FK-CLASSIFIED): the merge since 165 = the 153 definition + the explicit FK
 *  classification (TAXONOMY-MERGE-FK-CLASSIFIED T-2 proves it adds nothing else); either definition passes S-1b */
const MERGE_165_MD5 = 'f448b047cb58b0073324109115cb3a93';
/** PINNED-GATES-1 (168, TAXONOMY-MERGE-QA-FIXTURE-GUARD): the merge since 168 = the 165 definition + the QA fixture refusal first */
const MERGE_168_MD5 = 'a04d167e945a44ac40686d92dfeef2b9';
const postOk = (m) => m.create_draft === POST_MD5.create_draft && m.repointed === POST_MD5.repointed && [POST_MD5.merge, MERGE_165_MD5, MERGE_168_MD5].includes(m.merge);
const GUARD_MSG = /SYLLABUS_OUTLINE_SINGLE_SOURCE: lesson outlines live once on the master node/;

let ok = true;
const chk = (n, cond, info) => {
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${n}${cond ? '' : ' — ' + String(info ?? '').slice(0, 700)}`);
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
  // RBAC-FIX 179: the database reads the caller's team role by auth.uid(), not the app_metadata claim — the admin
  // token names the QA admin (an Admin-preset member since 178); before 179 the claim alone decided (same result)
  ADMIN_JWT.sub = (await one(`select id::text id from auth.users where email = 'qa-admin' || chr(64) || 'courage-library.test'`) || {}).id;
  if (!ADMIN_JWT.sub) throw new Error('QA admin account missing');
  const aal2T = AAL2.tracker();
  const aal2Before = await AAL2.snapshot(c);
  /** { ok, rows } or { ok: false, code, msg } — under a savepoint, optionally as a role with JWT claims */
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
  const block = (fn) => withLiveTransaction(c, async () => {
    await aal2T.begin(c, [ADMIN_JWT]); // 184: a real session row for the QA admin (READ ONLY → skipped)
    if (PRE) await c.query(SQL);
    await fn();
  });
  const md5s = async () => {
    const r = {};
    for (const [k, sig] of Object.entries(SIGS)) r[k] = (await one(`select md5(pg_get_functiondef($1::regprocedure)) m`, [sig])).m;
    return r;
  };
  const totals = () => one(B3O.B3_SQL); // whole table (rows / lines / h) + the B3 copy (b3_rows / b3_lines / b3_h)
  /**
   * LIVE-REAL-ROW-WRITES: the gate's own PUBLISHED QA-exam source (inside the caller's rolled-back transaction): a QA_FIXTURE
   * SUBJECT → TOPIC → SUBTOPICs A / B; one SECTION with two UNITs mapping the TOPIC and SUBTOPIC A, each with non-outline
   * metadata, and — with outlines: true — outline lines (only possible before 153's guard exists, or with it disabled on --local)
   */
  const qaSource = async ({ outlines = false, tag = 'ss153-qa-source' } = {}) => {
    const exam = await one(`select id from public.exams where slug = $1`, [QA_EXAM]);
    if (!exam) throw new Error(`the QA exam (${QA_EXAM}) is missing`);
    await assertQaExam(q, exam.id);
    const node = async (parent, type, name, slug) => (await one(`insert into public.canonical_taxonomy_nodes (parent_id, node_type, name, slug, is_internal, metadata)
        values ($1, $2, $3, $4, true, '{"source":"QA_FIXTURE"}') returning id`, [parent, type, name, slug])).id;
    const S = await node(null, 'SUBJECT', `SS153 QA Copy (${tag})`, `${tag}-subject`);
    const T = await node(S, 'TOPIC', 'SS153 QA Copy Topic', `${tag}-topic`);
    const A = await node(T, 'SUBTOPIC', 'SS153 QA Copy Sub A', `${tag}-sub-a`);
    const B = await node(T, 'SUBTOPIC', 'SS153 QA Copy Sub B', `${tag}-sub-b`);
    const vid = await publishQaSyllabus(q, exam.id, [T, A], tag, { draft: true });
    await q(`update public.exam_syllabus_nodes set metadata = metadata || '{"avg_questions": 3, "marks": 2}'::jsonb where syllabus_version_id = $1 and node_kind = 'UNIT'`, [vid]);
    if (outlines) {
      if (LOCAL && !PRE) await c.query('ALTER TABLE public.exam_syllabus_nodes DISABLE TRIGGER trg_guard_exam_syllabus_nodes_no_outlines'); // LOCAL only (a throwaway copy)
      await q(`update public.exam_syllabus_nodes u set metadata = u.metadata || jsonb_build_object('outlines', jsonb_build_object(m.canonical_node_id::text, jsonb_build_object('items', jsonb_build_array('QA line one', 'QA line two'))))
          from public.exam_syllabus_canonical_mappings m where m.syllabus_node_id = u.id and u.syllabus_version_id = $1`, [vid]);
      if (LOCAL && !PRE) await c.query('ALTER TABLE public.exam_syllabus_nodes ENABLE TRIGGER trg_guard_exam_syllabus_nodes_no_outlines');
    }
    await q(`update public.exam_syllabus_versions set status = 'PUBLISHED', is_active = true, published_at = now() where id = $1`, [vid]);
    return { examId: exam.id, id: vid, topic: T, subA: A, subB: B };
  };

  try {
    // ------------------------------------------------------------------ preflight
    const [led] = await q(`select count(*)::int n from public.schema_migration_ledger where filename = $1 and status = 'APPLIED'`, [FILE]);
    if (PRE && led.n > 0) throw new Error(`--pre refused: ${FILE} is already APPLIED`);
    if (!PRE && led.n === 0) throw new Error(`${FILE} is not applied (use --pre for the dry run)`);
    const before = await totals();
    if (!LOCAL) chk(`S-0a production master outlines before the run: ${B3O.describe(before)} (B3 pin ${B3O.B3.rows} / ${B3O.B3.lines} + hash; negative controls ok)`, B3O.b3Problems(before).length === 0 && B3O.selfTestOk(), B3O.b3Problems(before).join('; '));

    // ------------------------------------------------------------------ S-1 schema
    await block(async () => {
      const g = await one(`select pg_get_triggerdef(t.oid) d, p.prosecdef, p.proconfig,
          has_function_privilege('anon', p.oid, 'EXECUTE') anon_x, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth_x,
          (select count(*)::int from pg_proc x, aclexplode(coalesce(x.proacl, acldefault('f', x.proowner))) a where x.oid = p.oid and a.grantee = 0 and a.privilege_type = 'EXECUTE') public_x
          from pg_trigger t join pg_proc p on p.oid = t.tgfoid
          where t.tgrelid = 'public.exam_syllabus_nodes'::regclass and t.tgname = 'trg_guard_exam_syllabus_nodes_no_outlines'`);
      chk('S-1a guard: BEFORE INSERT OR UPDATE OF metadata, FOR EACH ROW; invoker, search_path "", no anon / authenticated / PUBLIC EXECUTE',
        g && /BEFORE INSERT OR UPDATE OF metadata ON public\.exam_syllabus_nodes FOR EACH ROW EXECUTE FUNCTION (public\.)?fn_guard_exam_syllabus_nodes_no_outlines\(\)/.test(g.d)
        && g.prosecdef === false && JSON.stringify(g.proconfig) === JSON.stringify(['search_path=""']) && !g.anon_x && !g.auth_x && g.public_x === 0, JSON.stringify(g));
      const m = await md5s();
      chk('S-1b the three re-created functions hash to the pinned 153 definitions (the merge: 153, or 165 after TAXONOMY-MERGE-FK-CLASSIFIED, or 168 after TAXONOMY-MERGE-QA-FIXTURE-GUARD)', postOk(m), JSON.stringify(m));
      const a = await q(`select p.oid::regprocedure::text sig, p.prosecdef, p.proconfig,
          has_function_privilege('anon', p.oid, 'EXECUTE') anon_x, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth_x, has_function_privilege('service_role', p.oid, 'EXECUTE') svc_x
          from pg_proc p where p.oid in (${Object.values(SIGS).map((s) => `'${s}'::regprocedure`).join(', ')}) order by 1`);
      const want = {
        'fn_syllabus__repointed_draft(uuid,uuid,uuid,uuid)': [false, 'search_path=public, pg_temp', false, false, true],
        'fn_syllabus_create_draft(uuid,uuid,uuid,text)': [true, 'search_path=""', false, true, false],
        'fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)': [false, 'search_path=public, pg_temp', false, false, true],
      };
      const bad = a.filter((x) => JSON.stringify([x.prosecdef, (x.proconfig || []).join(','), x.anon_x, x.auth_x, x.svc_x]) !== JSON.stringify(want[x.sig]));
      chk('S-1c DEFINER / search_path / EXECUTE unchanged (create_draft: DEFINER, authenticated only; repointed + merge: service_role only)', a.length === 3 && bad.length === 0, JSON.stringify(bad));
    });

    // ------------------------------------------------------------------ S-2 + S-3 the guard and W2 (create_draft)
    // LIVE-REAL-ROW-WRITES: on the gate's own PUBLISHED QA-exam source (was: SSC CGL's PUBLISHED version). Not block():
    // with --pre the source (with outlines) is built BEFORE the migration runs in the same transaction.
    await withLiveTransaction(c, async () => {
      await aal2T.begin(c, [ADMIN_JWT]); // 184: a real session row for the QA admin (READ ONLY → skipped)
      const withOutlines = PRE || !!LOCAL;
      const qs = await qaSource({ outlines: withOutlines });
      if (PRE) await c.query(SQL);
      const src = await q(`select id, metadata from public.exam_syllabus_nodes where syllabus_version_id = $1`, [qs.id]);
      const srcOutlines = src.filter((u) => u.metadata && u.metadata.outlines).length;
      const srcMaps = await one(`select count(*)::int n from public.exam_syllabus_canonical_mappings m join public.exam_syllabus_nodes n on n.id = m.syllabus_node_id where n.syllabus_version_id = $1`, [qs.id]);
      const srcHash = await one(`select md5(string_agg(id::text || metadata::text, ',' order by id)) h from public.exam_syllabus_nodes where syllabus_version_id = $1`, [qs.id]);
      // a LOCAL copy holds no auth users: stub the reviewers the copied mappings point at (rolled back with the block)
      if (LOCAL) await q(`insert into auth.users (id) select distinct m.reviewed_by from public.exam_syllabus_canonical_mappings m where m.reviewed_by is not null on conflict do nothing`);
      await assertQaExam(q, qs.examId);
      const d = await run(`select public.fn_syllabus_create_draft($2, null, $1, 'single-source-153') r`, [qs.id, qs.examId], 'authenticated', ADMIN_JWT);
      const vid = d.ok ? d.rows[0].r.version_id : null;
      const copy = vid ? await q(`select n.id, n.raw_title, n.node_kind, n.metadata, n.display_order, n.node_depth from public.exam_syllabus_nodes n where n.syllabus_version_id = $1`, [vid]) : [];
      const key = (u) => `${u.node_kind}|${u.raw_title}|${u.display_order}|${u.node_depth}`;
      const srcFull = await q(`select n.raw_title, n.node_kind, n.metadata, n.display_order, n.node_depth from public.exam_syllabus_nodes n where n.syllabus_version_id = $1`, [qs.id]);
      const strip = (m) => { const x = { ...(m || {}) }; delete x.outlines; return JSON.stringify(Object.keys(x).sort().reduce((o, k) => ((o[k] = x[k]), o), {})); };
      const byKey = new Map(copy.map((u) => [key(u), u]));
      const mism = srcFull.filter((u) => !byKey.has(key(u)) || strip(byKey.get(key(u)).metadata) !== strip(u.metadata));
      const kept = copy.filter((u) => u.metadata && Object.prototype.hasOwnProperty.call(u.metadata, 'outlines')).length;
      const maps = vid ? await one(`select count(*)::int n from public.exam_syllabus_canonical_mappings m join public.exam_syllabus_nodes n on n.id = m.syllabus_node_id where n.syllabus_version_id = $1`, [vid]) : { n: -1 };
      const srcAfter = await one(`select md5(string_agg(id::text || metadata::text, ',' order by id)) h from public.exam_syllabus_nodes where syllabus_version_id = $1`, [qs.id]);
      // the fixture exactly: 1 SECTION + 2 UNITs, both units with the non-outline keys (+ outlines where they can be written), 2 mappings
      const srcUnits = src.filter((u) => u.metadata && u.metadata.avg_questions === 3 && u.metadata.marks === 2).length;
      const copyUnits = copy.filter((u) => u.node_kind === 'UNIT' && u.metadata && u.metadata.avg_questions === 3 && u.metadata.marks === 2).length;
      chk(`S-3 W2 create_draft from the QA exam's own PUBLISHED version (${src.length} nodes, ${srcOutlines} units with outlines${withOutlines ? '' : ' — none can be written after 153 on the project database; S-1b + S-6 prove the strip'}): every copy = source metadata minus 'outlines' (${copy.length} copied, 0 keep outlines), ${srcMaps.n} mappings copied; the PUBLISHED version untouched`,
        d.ok && src.length === 3 && srcUnits === 2 && copyUnits === 2 && srcOutlines === (withOutlines ? 2 : 0) && copy.length === src.length && mism.length === 0 && kept === 0
        && srcMaps.n === 2 && maps.n === srcMaps.n && srcAfter.h === srcHash.h,
        JSON.stringify({ d: d.ok ? 'ok' : d.msg, src: src.length, srcUnits, copyUnits, srcOutlines, copy: copy.length, mism: mism.length, kept, maps: maps.n }));

      // S-2 the guard on the new DRAFT's units
      const unit = copy.find((u) => u.node_kind === 'UNIT');
      if (!unit) throw new Error('S-2: no DRAFT unit to probe (S-3 failed)');
      const add = await run(`update public.exam_syllabus_nodes set metadata = metadata || '{"outlines": {"x": {"items": ["a"]}}}'::jsonb where id = $1`, [unit.id]);
      const other = await run(`update public.exam_syllabus_nodes set metadata = metadata || '{"avg_questions": 3}'::jsonb where id = $1`, [unit.id]);
      const ins = await run(`insert into public.exam_syllabus_nodes (syllabus_version_id, parent_node_id, node_kind, raw_title, raw_slug, display_order, metadata)
          select syllabus_version_id, parent_node_id, node_kind, 'SS153 guard probe', 'ss153-guard-probe', 999, '{"outlines": {"x": {"items": ["a"]}}}'::jsonb from public.exam_syllabus_nodes where id = $1`, [unit.id]);
      const insPlain = await run(`insert into public.exam_syllabus_nodes (syllabus_version_id, parent_node_id, node_kind, raw_title, raw_slug, display_order, metadata)
          select syllabus_version_id, parent_node_id, node_kind, 'SS153 guard probe 2', 'ss153-guard-probe-2', 998, '{"avg_questions": 1}'::jsonb from public.exam_syllabus_nodes where id = $1`, [unit.id]);
      chk('S-2 guard: adding outlines to a DRAFT unit → 22023 (single-source message); inserting a unit with outlines → 22023; another metadata change / a plain insert pass',
        !add.ok && add.code === '22023' && GUARD_MSG.test(add.msg) && !ins.ok && ins.code === '22023' && GUARD_MSG.test(ins.msg) && other.ok && insPlain.ok,
        JSON.stringify({ add, ins, other, insPlain }));
    });

    // S-2d a unit that already carries outlines (needs one written BEFORE the guard: --pre on any DB, or --local)
    if (PRE || LOCAL) {
      await withLiveTransaction(c, async () => {
        await aal2T.begin(c, [ADMIN_JWT]); // 184: a real session row for the QA admin (READ ONLY → skipped)
        if (!PRE) await c.query('ALTER TABLE public.exam_syllabus_nodes DISABLE TRIGGER trg_guard_exam_syllabus_nodes_no_outlines'); // LOCAL only (a throwaway copy)
        // LIVE-REAL-ROW-WRITES: the DRAFT is on the QA exam (was: SSC CGL)
        const qaEx = await one(`select id from public.exams where slug = $1`, [QA_EXAM]);
        await assertQaExam(q, qaEx && qaEx.id);
        const d = await run(`select public.fn_syllabus_create_draft($1, null, null, 'single-source-153-d') r`, [qaEx.id], 'authenticated', ADMIN_JWT);
        const vid = d.ok ? d.rows[0].r.version_id : null;
        const u = vid ? await one(`select public.fn_syllabus__insert_node($1, null, 'PAPER', 'SS153 Paper', 'ss153-paper', 1, null, null, null, null, true) id`, [vid]) : null;
        if (u) await q(`update public.exam_syllabus_nodes set metadata = '{"outlines": {"n": {"items": ["a", "b"]}}, "marks": 1}'::jsonb where id = $1`, [u.id]);
        if (PRE) await c.query(SQL);
        else await c.query('ALTER TABLE public.exam_syllabus_nodes ENABLE TRIGGER trg_guard_exam_syllabus_nodes_no_outlines');
        const same = await run(`update public.exam_syllabus_nodes set metadata = metadata || '{"marks": 2}'::jsonb where id = $1`, [u && u.id]);
        const changed = await run(`update public.exam_syllabus_nodes set metadata = jsonb_set(metadata, '{outlines,n,items}', '["a", "c"]'::jsonb) where id = $1`, [u && u.id]);
        const dropped = await run(`update public.exam_syllabus_nodes set metadata = metadata - 'outlines' where id = $1`, [u && u.id]);
        chk('S-2d a unit that already has outlines: another key changes with the outlines unchanged → passes; the outlines changed → 22023; the outlines removed → passes',
          d.ok && u && same.ok && !changed.ok && changed.code === '22023' && dropped.ok, JSON.stringify({ d: d.ok || d.msg, same, changed, dropped }));
      });
    } else console.log('INFO  S-2d (a unit that already has outlines) runs with --pre or --local only (it needs a row written before the guard)');

    // ------------------------------------------------------------------ S-4 W3 (repointed_draft)
    // LIVE-REAL-ROW-WRITES: on the gate's own PUBLISHED QA-exam source (was: SSC CGL's); SUBTOPIC A → its sibling B
    await block(async () => {
      const qs = await qaSource({ tag: 'ss153-qa-repoint' });
      await assertQaExam(q, qs.examId);
      const pair = { src: qs.subA, tgt: qs.subB };
      if (LOCAL) await q(`insert into auth.users (id) select distinct m.reviewed_by from public.exam_syllabus_canonical_mappings m where m.reviewed_by is not null on conflict do nothing`);
      const r = pair && pair.tgt ? await svc(`select public.fn_syllabus__repointed_draft($1, $2, $3, null) id`, [qs.id, pair.src, pair.tgt]) : { ok: false, msg: 'no fixture pair' };
      const vid = r.ok ? r.rows[0].id : null;
      const copy = vid ? await q(`select metadata from public.exam_syllabus_nodes where syllabus_version_id = $1`, [vid]) : [];
      const kept = copy.filter((u) => u.metadata && Object.prototype.hasOwnProperty.call(u.metadata, 'outlines')).length;
      const m = vid ? await one(`select count(*) filter (where m.canonical_node_id = $2)::int src, count(*) filter (where m.canonical_node_id = $3)::int tgt from public.exam_syllabus_canonical_mappings m join public.exam_syllabus_nodes n on n.id = m.syllabus_node_id where n.syllabus_version_id = $1`, [vid, pair.src, pair.tgt]) : {};
      const other = copy.filter((u) => u.metadata && u.metadata.avg_questions === 3 && u.metadata.marks === 2).length;
      chk(`S-4 W3 repointed_draft on the QA exam's own PUBLISHED version: a DRAFT of ${copy.length} nodes, 0 keep outlines, both units keep their other metadata; the mapping follows the target`,
        r.ok && copy.length === 3 && other === 2 && kept === 0 && m.src === 0 && m.tgt === 1, JSON.stringify({ r: r.ok || r.msg, copy: copy.length, other, kept, m }));
    });

    // ------------------------------------------------------------------ S-5 merge
    await block(async () => {
      const mk = async (parent, type, name, slug) => {
        const r = await svc(`insert into public.canonical_taxonomy_nodes (parent_id, node_type, name, slug, metadata) values ($1, $2, $3, $4, '{"source":"SS153_GATE"}') returning id, hierarchy_path`, [parent, type, name, slug]);
        if (!r.ok) throw new Error(`fixture ${name}: ${r.msg}`);
        return r.rows[0];
      };
      const setO = async (id, items) => {
        const r = await svc(`select public.fn_taxonomy_outline_set($1, $2::text[], 'OWNER', null, $3) r`, [id, items, ACTOR]);
        if (!r.ok) throw new Error(`outline fixture: ${r.msg}`);
      };
      const outline = async (id) => (await one(`select items, source from public.taxonomy_node_outlines where node_id = $1`, [id])) || null;
      const audits = async (id) => (await q(`select action_type, actor_email, new_value from public.admin_audit_logs where target_id = $1::text and action_type like 'TAXONOMY_OUTLINE_%' order by created_at, id`, [id]));
      const merge = (a, b, reason = 'single-source 153 gate') => svc(`select public.fn_taxonomy_merge_nodes($1, $2, null, $3, $4) r`, [a, b, ACTOR, reason]);
      const S = await mk(null, 'SUBJECT', 'SS153 QA Merge', 'ss153-qa-merge');
      const T = await mk(S.id, 'TOPIC', 'SS153 Topic', 'ss153-topic');
      const sub = async (n) => mk(T.id, 'SUBTOPIC', `SS153 Sub ${n}`, `ss153-sub-${n.toLowerCase()}`);
      const subs = [];
      for (const n of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']) subs.push(await sub(n)); // one connection: one at a time
      const [A, B, C, D, E, F, G, H] = subs;
      await setO(A.id, ['Line one', 'Line two']);
      await setO(C.id, ['C line']);
      await setO(D.id, ['D line']);
      await setO(E.id, ['Same line']);
      await setO(F.id, ['Same line']);
      // M-1 source only → MOVED
      await q(`update public.taxonomy_node_outlines set source = 'MIGRATED_FROM_EXAM' where node_id = $1`, [A.id]);
      const m1 = await merge(A.id, B.id);
      const bO = await outline(B.id);
      const aO = await outline(A.id);
      const aA = await audits(A.id);
      const bA = await audits(B.id);
      const mergeAudit = await one(`select new_value->>'outline' o from public.admin_audit_logs where action_type = 'TAXONOMY_NODE_MERGE' and target_id = $1::text`, [A.id]);
      chk('S-5a merge, only the source has an outline → MOVED: the target holds the same lines with the row\'s source; the source row cleared; audited SET (target) + CLEAR (source) by the merge actor; the merge audit + result say MOVED',
        m1.ok && m1.rows[0].r.outline === 'MOVED' && bO && JSON.stringify(bO.items) === '["Line one","Line two"]' && bO.source === 'MIGRATED_FROM_EXAM' && aO === null
        && bA.length === 1 && bA[0].action_type === 'TAXONOMY_OUTLINE_SET' && bA[0].actor_email === ACTOR
        && aA.filter((x) => x.action_type === 'TAXONOMY_OUTLINE_CLEAR' && x.actor_email === ACTOR).length === 1 && mergeAudit && mergeAudit.o === 'MOVED',
        JSON.stringify({ m1: m1.ok ? m1.rows[0].r.outline : m1.msg, bO, aO, bA, aA, mergeAudit }));
      // M-2 two different outlines → refused, nothing changed
      const nAud = async () => (await one(`select count(*)::int n from public.admin_audit_logs where target_id = any($1::text[])`, [[C.id, D.id]])).n;
      const audBefore = await nAud();
      const m2 = await merge(C.id, D.id);
      const cNode = await one(`select is_active from public.canonical_taxonomy_nodes where id = $1`, [C.id]);
      chk('S-5b merge, two different outlines → P0001 naming both nodes (name + path) and how to resolve; the source still active, both outlines and the audit unchanged',
        !m2.ok && m2.code === 'P0001' && m2.msg.includes('"SS153 Sub C" (ss153-qa-merge.ss153-topic.ss153-sub-c)') && m2.msg.includes('"SS153 Sub D" (ss153-qa-merge.ss153-topic.ss153-sub-d)')
        && /have different master outlines/.test(m2.msg) && /set the outline you want on both nodes in the master tree, or clear the outline of "SS153 Sub C" \(the source\), then retry the merge/.test(m2.msg)
        && cNode.is_active === true && JSON.stringify((await outline(C.id)).items) === '["C line"]' && JSON.stringify((await outline(D.id)).items) === '["D line"]' && (await nAud()) === audBefore,
        JSON.stringify(m2));
      // the message's own resolution: the same lines on both → the merge goes through
      await setO(D.id, ['C line']);
      const m2b = await merge(C.id, D.id);
      chk('S-5c resolved as the message says (the same outline on both) → the retry merges: SAME_KEPT, the target keeps its lines, the source row cleared',
        m2b.ok && m2b.rows[0].r.outline === 'SAME_KEPT' && JSON.stringify((await outline(D.id)).items) === '["C line"]' && (await outline(C.id)) === null, JSON.stringify(m2b.ok ? m2b.rows[0].r : m2b.msg));
      // M-3 the same lines → SAME_KEPT; M-4 none → null
      const m3 = await merge(E.id, F.id);
      const hBefore = (await audits(H.id)).length;
      const m4 = await merge(G.id, H.id);
      chk('S-5d the same outline on both → SAME_KEPT (target kept, source cleared); neither has one → outline null, no outline audit row',
        m3.ok && m3.rows[0].r.outline === 'SAME_KEPT' && JSON.stringify((await outline(F.id)).items) === '["Same line"]' && (await outline(E.id)) === null
        && m4.ok && m4.rows[0].r.outline === null && (await audits(H.id)).length === hBefore && (await audits(G.id)).length === 0,
        JSON.stringify({ m3: m3.ok ? m3.rows[0].r.outline : m3.msg, m4: m4.ok ? m4.rows[0].r.outline : m4.msg }));
    });
    if (!LOCAL) {
      await block(async () => {
        const pair = await one(`select a.node_id a, b.node_id b, na.name an, nb.name bn from public.taxonomy_node_outlines a join public.canonical_taxonomy_nodes na on na.id = a.node_id
            join public.canonical_taxonomy_nodes nb on nb.parent_id = na.parent_id and nb.id > na.id join public.taxonomy_node_outlines b on b.node_id = nb.id
            where a.items is distinct from b.items order by a.node_id, b.node_id limit 1`);
        const r = pair ? await svc(`select public.fn_taxonomy_merge_nodes($1, $2, null, $3, 'single-source 153 gate (real)')`, [pair.a, pair.b, ACTOR]) : { ok: true };
        chk('S-5r two real CGL subtopics with different master outlines → the merge is refused (P0001, both named)', pair && !r.ok && r.code === 'P0001' && r.msg.includes(`"${pair.an}"`) && r.msg.includes(`"${pair.bn}"`), JSON.stringify({ pair: !!pair, r }));
      });
    }

    // ------------------------------------------------------------------ S-6 prosrc scan
    await block(async () => {
      const fns = await q(`select p.proname, p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.prosrc ~* '(update|insert\\s+into)\\s+public\\.exam_syllabus_nodes' and p.prosrc ~* 'metadata\\s*='`);
      const cls = {};
      for (const f of fns) {
        const s = f.prosrc;
        if (/metadata = r\.metadata - 'outlines'/.test(s) && !/metadata = r\.metadata(?! - 'outlines')/.test(s)) cls[f.proname] = 'COPY_STRIPS';
        else if (/metadata = r\.metadata/.test(s)) cls[f.proname] = 'COPY_KEEPS_OUTLINES';
        else if (/'outlines', v_outlines/.test(s)) cls[f.proname] = 'V3_IMPORT_REFUSED_BY_TRIGGER';
        else if (/'outlines'/.test(s.replace(/'outlines_(set|unchanged|kept)'/g, ''))) cls[f.proname] = 'MENTIONS_OUTLINES';
        else cls[f.proname] = 'NO_OUTLINES';
      }
      const want = { fn_syllabus__repointed_draft: 'COPY_STRIPS', fn_syllabus_create_draft: 'COPY_STRIPS', fn_syllabus_intake_import: 'V3_IMPORT_REFUSED_BY_TRIGGER', fn_syllabus_map_import: 'NO_OUTLINES' };
      // EXAM-INTAKE-1 E1 (154): the exam draft (papers) and the subject import write unit metadata without outlines (outlines go
      // to the master through fn_taxonomy_outline_set) — reviewed 2026-12-04
      const [{ e154 }] = await q(`select to_regprocedure('public.fn_syllabus_exam_intake_import(uuid,uuid,text)') is not null e154`);
      if (e154) Object.assign(want, { fn_syllabus_exam_draft_open: 'NO_OUTLINES', fn_syllabus_exam_intake_import: 'NO_OUTLINES' });
      chk(`S-6 prosrc scan: every function that writes exam_syllabus_nodes.metadata is one of the ${Object.keys(want).length} reviewed writers (copies strip outlines; the v3 import is refused by the trigger; the map import${e154 ? ', the exam draft and the subject import (154)' : ''} write none)`,
        JSON.stringify(Object.keys(cls).sort().reduce((o, k) => ((o[k] = cls[k]), o), {})) === JSON.stringify(Object.keys(want).sort().reduce((o, k) => ((o[k] = want[k]), o), {})), JSON.stringify(cls));
    });

    // ------------------------------------------------------------------ S-7 master = legacy reader
    await block(async () => {
      // DISPATCH-160-RED: over the B3 copy only on production — intake outlines (EXAM_INTAKE) were written to the master
      // directly and have no legacy unit copy by design
      const master = await q(`select node_id, items from public.taxonomy_node_outlines${LOCAL ? '' : ` where source = '${B3O.B3.source}'`}`);
      const units = await q(`select m.canonical_node_id node, v.status, u.metadata->'outlines'->(m.canonical_node_id::text)->'items' items
          from public.exam_syllabus_canonical_mappings m join public.exam_syllabus_nodes u on u.id = m.syllabus_node_id
          join public.exam_syllabus_versions v on v.id = u.syllabus_version_id and v.status in ('PUBLISHED', 'DRAFT')
          where jsonb_typeof(u.metadata->'outlines'->(m.canonical_node_id::text)->'items') = 'array'`);
      const legacy = (id) => {
        const out = [];
        const seen = new Set();
        for (const u of units.filter((x) => x.node === id).sort((a, b) => (a.status === 'PUBLISHED' ? 0 : 1) - (b.status === 'PUBLISHED' ? 0 : 1))) {
          for (const l of u.items) {
            if (typeof l !== 'string' || seen.has(l.toLowerCase()) || out.length >= MUST_COVER_MAX) continue;
            seen.add(l.toLowerCase());
            out.push(l);
          }
        }
        return out;
      };
      const same = master.filter((r) => JSON.stringify(legacy(r.node_id)) === JSON.stringify(r.items)).length;
      const expect = LOCAL ? master.length : B3O.B3.rows;
      chk(`S-7 the master outline = the legacy unit reader's lines for ${same} / ${expect} nodes (the reader switch stays byte-identical)`, master.length === expect && same === expect, `${same} / ${master.length}`);
    });

    // ------------------------------------------------------------------ S-8 rollback
    await block(async () => {
      for (const f of RB_FIRST) await c.query(body(f));
      await c.query(RB);
      const left = await one(`select (select count(*)::int from pg_trigger where tgname = 'trg_guard_exam_syllabus_nodes_no_outlines') trg,
          to_regprocedure('public.fn_guard_exam_syllabus_nodes_no_outlines()') is null fn_gone`);
      const m = await md5s();
      chk(`S-8 rollback 153${RB_FIRST.length ? ` (after ${RB_FIRST.join(', ')})` : ''}: the guard trigger + function gone; the three functions hash to the pre-153 definitions`,
        left.trg === 0 && left.fn_gone && JSON.stringify(m) === JSON.stringify(PRE_MD5), JSON.stringify({ left, m }));
    });

    const after = await totals();
    if (!LOCAL) chk(`S-0b production master outlines after the run: ${B3O.describe(after)} (whole table unchanged)`, B3O.b3Problems(after).length === 0 && B3O.sameWhole(after, before), B3O.b3Problems(after).join('; ') || 'whole table changed');
    const aal2Left = await AAL2.afterRun(c, aal2Before, aal2T, { exact: Boolean(LOCAL) });
    chk('AAL2-FIXTURE after the run: no fixture session / factor row left; the QA accounts\' factor count (and, --local, session count) unchanged', !aal2Left, aal2Left);
  } catch (e) {
    ok = false;
    console.log(`FAIL unexpected: ${e && e.message}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`\nSINGLE-SOURCE-LIVE: ${ok ? 'PASS' : 'FAIL'}`);
  process.exit(ok ? 0 : 1);
})();
