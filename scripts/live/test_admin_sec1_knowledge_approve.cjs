#!/usr/bin/env node
/**
 * ADMIN-SEC-1-LIVE — KNOWLEDGE-APPROVE-FROM-STATE on the project database (migration 171 knowledge_approve_from_state).
 * Prints codes / counts / booleans only (SAFE-NET masks the rest).
 *
 * Rows it COMMITS (fixtures, removed again): one QA document pair on the QA exam (qa-syllabus-test) with canonical_slug
 * prefix `qa-fixture-run-admin-sec1-`, their versions, and the QA reviewers' saved checks on them. It REFUSES to start
 * while any such row already exists (reports the counts, deletes nothing). In `finally` it deletes ONLY the ids it
 * created; the last check asserts 0 fixture rows left. Every APPROVAL runs inside a transaction that is rolled back:
 * admin_audit_logs is append-only (a trigger blocks DELETE), so an approval must never commit here.
 *
 *   L-0 pure: refuse-on-existing, leftover and cleanup-by-created-ids rules, each with a negative control
 *   L-1 catalogue: exam_doc_review_checks RLS ON, ZERO policies, grants exactly service_role DELETE/INSERT/SELECT/UPDATE;
 *       both functions SECURITY INVOKER, search_path '', EXECUTE for service_role only (no anon / authenticated / PUBLIC)
 *   L-2 anon and authenticated (signed-in admin claims): table SELECT / INSERT and both functions → 42501
 *   L-3 saving checks: bad point / partial bulk / not IN_REVIEW refused; points saved per reviewer
 *   L-4 approve refused, nothing changed, no audit row: 9/10 saved · another reviewer's 10 · each wrong status (DRAFT,
 *       AI_GENERATED, STRUCTURALLY_VALID, REJECTED, SUPERSEDED, APPROVED, PUBLISHED) · stale version (newer exists) ·
 *       version of another document (both ways) · checks older than the last change · unknown version
 *   L-5 positive (rolled back): IN_REVIEW → APPROVED, approved_by = reviewer, exactly ONE EXAM_KNOWLEDGE_APPROVE row with
 *       the 10 saved points in order, bulkConfirmed false; via "Mark all 10" → bulkConfirmed true; after rollback: nothing
 *   L-6 two reviewers at once: while one approval holds the row, a second one waits until safeBegin's lock_timeout (55P03) — never both
 *   L-7 cleanup: 0 fixture rows left
 *
 * Run: node scripts/live/test_admin_sec1_knowledge_approve.cjs [--pre]
 *   --pre  171 not applied yet: ONE transaction, always rolled back — applies the draft, runs L-1..L-5 (L-6 needs
 *          committed rows: reported as SKIP, never as PASS); nothing is committed.
 */
'use strict';
require('../db/safe-net.cjs'); // SAFE-NET: masks hosts / e-mails / keys in all output
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');

const MARK = 'qa-fixture-run-admin-sec1-';
const MODULE_A = 'QA_ADMIN_SEC1_APPROVE_A';
const MODULE_B = 'QA_ADMIN_SEC1_APPROVE_B';
const TEN = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ------------------------------------------------------------------ pure rules (L-0, also used by the offline gate)
/** null when no fixture row exists yet, else the refusal (the gate deletes nothing) */
function preexistingProblem(counts) {
  const n = (counts && (counts.docs | 0) + (counts.versions | 0) + (counts.checks | 0)) || 0;
  if (!counts || [counts.docs, counts.versions, counts.checks].some((v) => !Number.isInteger(v) || v < 0)) return 'fixture counts unreadable';
  return n === 0 ? null : `fixture rows already exist (docs ${counts.docs}, versions ${counts.versions}, checks ${counts.checks}) — refusing to start; nothing deleted`;
}
/** null when nothing is left, else the problem */
function leftoverProblem(counts) {
  if (!counts || [counts.docs, counts.versions, counts.checks].some((v) => !Number.isInteger(v) || v < 0)) return 'fixture counts unreadable';
  return counts.docs + counts.versions + counts.checks === 0 ? null : `left behind: docs ${counts.docs}, versions ${counts.versions}, checks ${counts.checks}`;
}
/** the cleanup touches ONLY the ids this run created (never a pattern) */
function cleanupStatements(created) {
  const ids = (k) => {
    const a = (created && created[k]) || [];
    if (!Array.isArray(a) || a.some((x) => typeof x !== 'string' || !UUID.test(x))) throw new Error(`cleanup: ${k} ids invalid`);
    return a;
  };
  const versions = ids('versions');
  const docs = ids('docs');
  const out = [];
  if (versions.length) {
    out.push({ sql: 'delete from public.exam_doc_review_checks where version_id = any($1::uuid[])', params: [versions], table: 'checks' });
    out.push({ sql: 'delete from public.exam_doc_versions where id = any($1::uuid[])', params: [versions], table: 'versions' });
  }
  if (docs.length) out.push({ sql: 'delete from public.exam_knowledge_documents where id = any($1::uuid[])', params: [docs], table: 'docs' });
  return out;
}
const refusalOf = (e) => {
  const m = /\b(KNOWLEDGE_(?:APPROVE|CHECK)_[A-Z_]+)\b/.exec(String((e && e.message) || ''));
  return m ? m[1] : (e && e.code) || 'ERR';
};

module.exports = { MARK, preexistingProblem, leftoverProblem, cleanupStatements, refusalOf };
if (require.main !== module) return;

// ------------------------------------------------------------------ live
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { safeBegin, LIVE_SAFETY_SQL } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
const { assertQaExam, QA_EXAM } = require(path.join(ROOT, 'scripts/live/_qa-exam-guard.cjs'));

const PRE = process.argv.includes('--pre');
const DRAFT = path.join(ROOT, 'docs/database/drafts/NNN_draft_knowledge_approve_from_state.sql');
const applied = fs.readdirSync(path.join(ROOT, 'supabase/migrations')).find((f) => /_knowledge_approve_from_state\.sql$/.test(f));
const SQL = fs.readFileSync(applied ? path.join(ROOT, 'supabase/migrations', applied) : DRAFT, 'utf8').replace(/^\s*BEGIN;\s*$/m, '').replace(/^\s*COMMIT;\s*$/m, '');

let ok = true;
let n = 0;
const chk = (name, cond, info) => {
  n++;
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' — ' + String(info ?? '').slice(0, 500)}`);
};

(async () => {
  // L-0 pure rules + negative controls
  {
    const zero = { docs: 0, versions: 0, checks: 0 };
    const nc = [
      preexistingProblem({ docs: 0, versions: 0, checks: 1 }) !== null,
      preexistingProblem({ docs: 1, versions: 0, checks: 0 }) !== null,
      preexistingProblem(null) !== null,
      leftoverProblem({ docs: 0, versions: 1, checks: 0 }) !== null,
      leftoverProblem({ docs: 0, versions: 0, checks: 'x' }) !== null,
      (() => { try { cleanupStatements({ versions: ['%'], docs: [] }); return false; } catch { return true; } })(),
    ];
    const plan = cleanupStatements({ versions: ['22222222-2222-4222-8222-222222222222'], docs: ['33333333-3333-4333-8333-333333333333'] });
    chk('L-0 pure: refuses on existing fixture rows, flags leftovers, cleans only created ids (6 negative controls fire)',
      preexistingProblem(zero) === null && leftoverProblem(zero) === null && nc.every(Boolean) && plan.length === 3 && plan.every((s) => /= any\(\$1::uuid\[\]\)/.test(s.sql) && !/like/i.test(s.sql)),
      JSON.stringify(nc));
  }

  const c = pgClient();
  await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  const one = async (s, p) => (await q(s, p))[0];
  let sp = 0;
  /** a statement as a role inside the current transaction; returns { code, rows } (refusal code for P0001) */
  const as = async (role, claims, s, p) => {
    const name = `s${++sp}`;
    await c.query(`SAVEPOINT ${name}`);
    try {
      await c.query(`SET LOCAL ROLE ${role}`);
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims || {})]);
      const r = await c.query(s, p);
      await c.query('RESET ROLE');
      await c.query(`RELEASE SAVEPOINT ${name}`);
      return { code: null, rows: r.rows };
    } catch (e) {
      await c.query(`ROLLBACK TO SAVEPOINT ${name}`);
      await c.query('RESET ROLE');
      return { code: refusalOf(e), rows: [] };
    }
  };
  const SVC = (s, p) => as('service_role', { role: 'service_role' }, s, p);
  // committed mode: own transactions; --pre: savepoints inside the one outer transaction
  const committed = async (fn) => {
    if (PRE) { await c.query('SAVEPOINT blk'); await fn(); await c.query('RELEASE SAVEPOINT blk'); return; }
    await safeBegin(c);
    try { await fn(); await c.query('COMMIT'); } catch (e) { await c.query('ROLLBACK').catch(() => undefined); throw e; }
  };
  const rolledBack = async (fn) => {
    if (PRE) { await c.query('SAVEPOINT rb'); try { return await fn(); } finally { await c.query('ROLLBACK TO SAVEPOINT rb'); } }
    await safeBegin(c);
    try { return await fn(); } finally { await c.query('ROLLBACK').catch(() => undefined); }
  };
  const countFixtures = async () => {
    const hasTable = (await one(`select to_regclass('public.exam_doc_review_checks') is not null t`)).t;
    const r = await one(`select
        (select count(*)::int from public.exam_knowledge_documents d where d.canonical_slug like $1 || '%') docs,
        (select count(*)::int from public.exam_doc_versions v join public.exam_knowledge_documents d on d.id = v.document_id where d.canonical_slug like $1 || '%') versions`, [MARK]);
    r.checks = hasTable
      ? (await one(`select count(*)::int n from public.exam_doc_review_checks c join public.exam_doc_versions v on v.id = c.version_id
            join public.exam_knowledge_documents d on d.id = v.document_id where d.canonical_slug like $1 || '%'`, [MARK])).n
      : 0;
    return r;
  };

  const created = { docs: [], versions: [] };
  let started = false;
  try {
    if (PRE) await safeBegin(c);
    const present = (await one(`select to_regprocedure('public.fn_exam_doc_approve(uuid,uuid,uuid,text)') is not null p`)).p;
    if (PRE && present) throw Object.assign(new Error('--pre but fn_exam_doc_approve already exists (applied?) — run without --pre'), { code: 'PRE_BUT_PRESENT' });
    if (!PRE && !present) { chk('L-1 migration applied', false, 'fn_exam_doc_approve absent — run with --pre'); return; }

    const pre = await countFixtures();
    const problem = preexistingProblem(pre);
    if (problem) { chk('L-0b refuse to start on existing fixture rows', false, problem); return; }
    started = true;
    if (PRE) await c.query(SQL);

    const exam = (await one(`select id::text id from public.exams where slug = $1`, [QA_EXAM]));
    if (!exam) throw new Error('QA exam missing');
    await assertQaExam(q, exam.id);
    const ids = {};
    for (const [k, e] of [['admin', 'qa-admin@courage-library.test'], ['staff', 'qa-staff@courage-library.test']]) ids[k] = (await one(`select id::text id from auth.users where email = $1`, [e]))?.id;
    if (!ids.admin || !ids.staff) throw new Error('QA admin / staff user missing');

    // fixtures (committed in normal mode)
    let A1, A2, B1, DA, DB;
    await committed(async () => {
      const t = Date.now().toString(36);
      DA = (await one(`insert into public.exam_knowledge_documents (exam_id, module_key, canonical_slug, language) values ($1, $2, $3, 'en') returning id::text id`, [exam.id, MODULE_A, `${MARK}a-${t}`])).id;
      DB = (await one(`insert into public.exam_knowledge_documents (exam_id, module_key, canonical_slug, language) values ($1, $2, $3, 'en') returning id::text id`, [exam.id, MODULE_B, `${MARK}b-${t}`])).id;
      created.docs.push(DA, DB);
      const ver = async (doc, num) => (await one(`insert into public.exam_doc_versions (document_id, version_number, review_status) values ($1, $2, 'IN_REVIEW') returning id::text id`, [doc, num])).id;
      A1 = await ver(DA, 1); A2 = await ver(DA, 2); B1 = await ver(DB, 1);
      created.versions.push(A1, A2, B1);
    });

    // ---------- L-1 catalogue
    const cat = await one(`select c.relrowsecurity rls,
          (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = 'exam_doc_review_checks') policies,
          (select array_agg((coalesce(r.rolname::text, 'PUBLIC') || ':' || a.privilege_type)::text order by coalesce(r.rolname::text, 'PUBLIC') || ':' || a.privilege_type)::text[] from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
             left join pg_roles r on r.oid = a.grantee where a.grantee <> c.relowner) grants
        from pg_class c where c.oid = 'public.exam_doc_review_checks'::regclass`);
    const fns = await q(`select p.proname, p.prosecdef, coalesce(p.proconfig, array[]::text[]) = array['search_path=""']::text[] sp_empty,
          (select array_agg(coalesce(r.rolname::text, 'PUBLIC') order by coalesce(r.rolname::text, 'PUBLIC'))::text[] from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
             left join pg_roles r on r.oid = a.grantee where a.grantee <> p.proowner and a.privilege_type = 'EXECUTE') exec
        from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('fn_exam_doc_approve', 'fn_exam_doc_review_check_set') order by 1`);
    const wantGrants = ['service_role:DELETE', 'service_role:INSERT', 'service_role:SELECT', 'service_role:UPDATE'];
    chk('L-1 catalogue: RLS ON, 0 policies, grants only service_role D/I/S/U; 2 functions INVOKER, search_path \'\', EXECUTE service_role only',
      cat.rls === true && cat.policies === 0 && JSON.stringify(cat.grants) === JSON.stringify(wantGrants) && fns.length === 2 &&
        fns.every((f) => f.prosecdef === false && f.sp_empty === true && JSON.stringify(f.exec) === JSON.stringify(['service_role'])),
      JSON.stringify({ rls: cat.rls, policies: cat.policies, grants: cat.grants, fns }));

    // ---------- L-2 client roles refused
    await rolledBack(async () => {
      const adminClaims = { sub: ids.admin, role: 'authenticated', app_metadata: { role: 'admin' } };
      const res = [];
      for (const [role, claims] of [['anon', { role: 'anon' }], ['authenticated', adminClaims]]) {
        res.push((await as(role, claims, 'select count(*) from public.exam_doc_review_checks')).code);
        res.push((await as(role, claims, `insert into public.exam_doc_review_checks (version_id, reviewer_id, point_id) values ($1, $2, 'c1')`, [A2, ids.admin])).code);
        res.push((await as(role, claims, `select public.fn_exam_doc_review_check_set($1, $2, array['c1'], true, false)`, [A2, ids.admin])).code);
        res.push((await as(role, claims, `select public.fn_exam_doc_approve($1, $2, $3, 'x')`, [A2, DA, ids.admin])).code);
      }
      chk('L-2 anon + signed-in admin claims: table SELECT / INSERT and both functions → 42501 (8/8)', res.every((x) => x === '42501'), JSON.stringify(res));
    });

    const save = (ver, actor, points, on = true, bulk = false) => SVC(`select public.fn_exam_doc_review_check_set($1, $2, $3::text[], $4, $5) r`, [ver, actor, points, on, bulk]);
    const approve = (ver, doc, actor) => SVC(`select public.fn_exam_doc_approve($1, $2, $3, 'qa-reviewer') r`, [ver, doc, actor]);
    const stateOf = async (ver) => one(`select v.review_status st, v.approved_by_user_id::text by,
        (select count(*)::int from public.admin_audit_logs a where a.target_id = v.id::text and a.action_type = 'EXAM_KNOWLEDGE_APPROVE') audits
        from public.exam_doc_versions v where v.id = $1`, [ver]);

    // ---------- L-3 saving checks
    let l3 = [];
    await committed(async () => {
      l3.push((await save(A2, ids.staff, TEN.slice(0, 9))).code === null);         // staff: 9 points
      l3.push((await save(A2, ids.admin, TEN)).code === null);                     // admin: all 10 (another reviewer)
      l3.push((await save(A1, ids.staff, TEN)).code === null);                     // staff: 10 on the OLDER version
      l3.push((await save(B1, ids.staff, TEN)).code === null);                     // staff: 10 on the other document
    });
    const refusedSaves = await rolledBack(async () => {
      const r = [];
      r.push((await save(A2, ids.staff, ['c11'])).code);
      r.push((await save(A2, ids.staff, TEN.slice(0, 9), true, true)).code);
      await q(`update public.exam_doc_versions set review_status = 'DRAFT' where id = $1`, [A2]);
      r.push((await save(A2, ids.staff, ['c10'])).code);
      return r;
    });
    const saved = await one(`select count(*) filter (where reviewer_id = $2)::int staff, count(*) filter (where reviewer_id = $3)::int admin from public.exam_doc_review_checks where version_id = $1`, [A2, ids.staff, ids.admin]);
    chk('L-3 checks saved per reviewer (staff 9, admin 10 on v2); bad point / partial bulk / not in review refused',
      l3.every(Boolean) && saved.staff === 9 && saved.admin === 10 && JSON.stringify(refusedSaves) === JSON.stringify(['KNOWLEDGE_CHECK_BAD_POINT', 'KNOWLEDGE_CHECK_BAD_BULK', 'KNOWLEDGE_CHECK_NOT_IN_REVIEW']),
      JSON.stringify({ l3, saved, refusedSaves }));

    // ---------- L-4 approve refused (nothing changes, no audit row)
    const refused = async (label, want, setup, ver, doc, actor) => {
      const r = await rolledBack(async () => {
        if (setup) await setup();
        const a = await approve(ver, doc, actor);
        const s = ver && UUID.test(ver) ? await stateOf(ver) : null;
        return { code: a.code, s };
      });
      const unchanged = !r.s || (r.s.st !== 'APPROVED' && r.s.audits === 0) || want === 'KNOWLEDGE_APPROVE_NOT_IN_REVIEW';
      return { label, ok: r.code === want && unchanged && (!r.s || r.s.audits === 0), got: r.code };
    };
    const l4 = [];
    l4.push(await refused('9/10 saved', 'KNOWLEDGE_APPROVE_CHECKLIST_INCOMPLETE', null, A2, DA, ids.staff));
    await committed(async () => { await save(A2, ids.staff, ['c10']); }); // staff now 10/10 on v2
    l4.push(await refused("admin's 10 do not count for a reviewer with none", 'KNOWLEDGE_APPROVE_CHECKLIST_INCOMPLETE',
      async () => { await q(`delete from public.exam_doc_review_checks where version_id = $1 and reviewer_id = $2`, [A2, ids.staff]); }, A2, DA, ids.staff));
    for (const st of ['DRAFT', 'AI_GENERATED', 'STRUCTURALLY_VALID', 'REJECTED', 'SUPERSEDED', 'APPROVED']) {
      l4.push(await refused(`status ${st}`, 'KNOWLEDGE_APPROVE_NOT_IN_REVIEW', async () => { await q(`update public.exam_doc_versions set review_status = $2 where id = $1`, [A2, st]); }, A2, DA, ids.staff));
    }
    l4.push(await refused('status PUBLISHED', 'KNOWLEDGE_APPROVE_NOT_IN_REVIEW', async () => { await q(`update public.exam_doc_versions set review_status = 'PUBLISHED', is_published = true where id = $1`, [A2]); }, A2, DA, ids.staff));
    l4.push(await refused('stale: v1 while v2 exists', 'KNOWLEDGE_APPROVE_STALE', null, A1, DA, ids.staff));
    l4.push(await refused('version of another document (A2 as B)', 'KNOWLEDGE_APPROVE_WRONG_DOCUMENT', null, A2, DB, ids.staff));
    l4.push(await refused('version of another document (B1 as A)', 'KNOWLEDGE_APPROVE_WRONG_DOCUMENT', null, B1, DA, ids.staff));
    l4.push(await refused('checks older than the last change', 'KNOWLEDGE_APPROVE_CHECKLIST_INCOMPLETE', async () => { await q(`update public.exam_doc_versions set updated_at = now() + interval '1 minute' where id = $1`, [A2]); }, A2, DA, ids.staff));
    l4.push(await refused('unknown version', 'KNOWLEDGE_APPROVE_NOT_FOUND', null, '44444444-4444-4444-8444-444444444444', DA, ids.staff));
    const after4 = await stateOf(A2);
    chk(`L-4 approve refused with nothing changed and no audit row (${l4.length} cases)`, l4.every((x) => x.ok) && after4.st === 'IN_REVIEW' && after4.audits === 0,
      JSON.stringify({ bad: l4.filter((x) => !x.ok), after4 }));

    // ---------- L-5 positive (rolled back)
    const pos = await rolledBack(async () => {
      const a = await approve(A2, DA, ids.staff);
      const s = await stateOf(A2);
      const row = await one(`select actor_id::text actor, actor_email, target_entity, old_value, new_value from public.admin_audit_logs where target_id = $1 and action_type = 'EXAM_KNOWLEDGE_APPROVE'`, [A2]);
      return { code: a.code, r: a.rows[0] && a.rows[0].r, s, row };
    });
    const pts = pos.row && pos.row.new_value && pos.row.new_value.checklist;
    const posOk = pos.code === null && pos.r && pos.r.approved === true && pos.s.st === 'APPROVED' && pos.s.by === ids.staff && pos.s.audits === 1 &&
      pos.row.actor === ids.staff && pos.row.target_entity === 'exam_doc_versions' && pos.row.old_value.review_status === 'IN_REVIEW' &&
      Array.isArray(pts) && JSON.stringify(pts.map((p) => p.point)) === JSON.stringify(TEN) && pts.every((p) => p.checked_at && p.via_bulk === false) &&
      pos.row.new_value.bulkConfirmed === false && pos.row.new_value.checklistComplete === true && pos.row.new_value.source === 'saved_review_checks';
    const bulk = await rolledBack(async () => {
      await q(`delete from public.exam_doc_review_checks where version_id = $1 and reviewer_id = $2`, [A2, ids.staff]);
      const b = await save(A2, ids.staff, TEN, true, true);
      const a = await approve(A2, DA, ids.staff);
      const row = await one(`select new_value from public.admin_audit_logs where target_id = $1 and action_type = 'EXAM_KNOWLEDGE_APPROVE'`, [A2]);
      return { b: b.code, a: a.code, bulk: row && row.new_value.bulkConfirmed };
    });
    const after5 = await stateOf(A2);
    chk('L-5 positive (rolled back): APPROVED by the reviewer + ONE audit row with the 10 saved points in order; "Mark all 10" → bulkConfirmed true; after rollback nothing',
      posOk && bulk.b === null && bulk.a === null && bulk.bulk === true && after5.st === 'IN_REVIEW' && after5.audits === 0,
      JSON.stringify({ code: pos.code, s: pos.s, points: pts && pts.length, bulk, after5 }));

    // ---------- L-6 two reviewers at once
    if (PRE) {
      console.log('SKIP L-6 two reviewers at once — needs committed rows (runs without --pre after the apply)');
    } else {
      const c2 = pgClient();
      await c2.connect();
      try {
        await safeBegin(c);
        let second = null;
        try {
          const first = await SVC(`select public.fn_exam_doc_approve($1, $2, $3, 'qa-reviewer') r`, [A2, DA, ids.staff]);
          await safeBegin(c2);
          await c2.query('SET LOCAL ROLE service_role');
          try {
            await c2.query(`select public.fn_exam_doc_approve($1, $2, $3, 'qa-reviewer')`, [A2, DA, ids.admin]);
            second = 'APPROVED';
          } catch (e) { second = e.code || refusalOf(e); }
          await c2.query('ROLLBACK').catch(() => undefined);
          chk('L-6 while one approval holds the version, a second reviewer\'s approval waits (55P03) — never both', first.code === null && second === '55P03', JSON.stringify({ first: first.code, second }));
        } finally { await c.query('ROLLBACK').catch(() => undefined); }
      } finally { await c2.end().catch(() => undefined); }
    }
  } catch (e) {
    chk('ADMIN-SEC-1-LIVE ran', false, `${e.code || ''} ${String(e.message).slice(0, 200)}`);
  } finally {
    if (PRE) {
      await c.query('ROLLBACK').catch(() => undefined);
    } else if (started && (created.docs.length || created.versions.length)) {
      try {
        await safeBegin(c);
        for (const st of cleanupStatements(created)) await c.query(st.sql, st.params);
        await c.query('COMMIT');
      } catch (e) {
        await c.query('ROLLBACK').catch(() => undefined);
        chk('cleanup of the created rows', false, `${e.code || ''} ${String(e.message).slice(0, 160)}`);
      }
    }
    if (started) {
      try {
        const left = await countFixtures();
        const p = leftoverProblem(left);
        chk('L-7 cleanup: 0 fixture rows left (documents, versions, saved checks)', p === null, p);
      } catch (e) {
        chk('L-7 cleanup: 0 fixture rows left', false, e.code || String(e.message).slice(0, 120));
      }
    }
    await c.end().catch(() => undefined);
    console.log(`\nADMIN-SEC-1-LIVE${PRE ? ' (--pre, rolled back)' : ''}: ${ok ? `${n}/${n} passed` : 'FAILED'}`);
    process.exit(ok ? 0 : 1);
  }
})();
