#!/usr/bin/env node
/**
 * TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE (migration 168; owner decision 2026-12-10: no taxonomy merge into or out of a QA
 * fixture node) — ONE rolled-back transaction. The offline half is scripts/test_taxonomy_merge_qa_fixture_guard.cjs.
 * Fixtures (all rolled back), under the subject of the first active, non-internal, non-fixture TOPIC (scripts/live/
 * _qa-course.cjs qaTopic, metadata QA_FIXTURE): two real-shaped topics A and B (NOT is_qa_fixture, not internal) and a QA
 * fixture topic F (internal + is_qa_fixture, set as the owner role — 167's trg_guard_taxonomy_qa_fixture_flag rules:
 * TOPIC, internal, slug qa-fixture-run-…, source QA_FIXTURE); a subtopic SA under A and SF under F; one QA question
 * published on A (QA) and one on F (QF) through the official path. Merges run as service_role (as the app calls them).
 *   MG-0 (--pre) refused when 168 is in the ledger or applied; 168 applies inside the transaction (its preflight md5 pins
 *        = the live 165 definition) and its rollback restores fn_taxonomy_merge_nodes byte-exactly (md5 = the 165
 *        definition; in an undone savepoint)
 *   MG-1 real → fixture REFUSED: A → F and SA → SF (the target lies inside F) raise TAXONOMY_MERGE_QA_FIXTURE (P0001,
 *        "the target node …"); nothing changed: the node rows, the question rows, the alias and merge-audit rows are
 *        the same, and the transaction's write counters (pg_stat_xact_user_tables ins + upd + del, which count the
 *        attempts of a rolled-back subtransaction too) did not move — the refusal ran before the first write
 *   MG-2 fixture → real REFUSED: F → A and SF → SA (the source lies inside F) raise it ("the source node …"); nothing
 *        changed (the same proof)
 *   MG-3 positive control: a normal real → real merge A → B still succeeds exactly as before (what
 *        TAXONOMY-MERGE-FK-CLASSIFIED-LIVE TMF-3 expects): A inactive and merged_into B, one TAXONOMY_NODE_MERGE audit
 *        row, SA moved under B, the question QA re-pointed to B (undone savepoint)
 *   MG-4 catalog: md5(pg_get_functiondef) and md5(prosrc) = the 168 after-pins (computed offline), SECURITY INVOKER,
 *        search_path public, pg_temp, EXECUTE service_role only (not anon / authenticated)
 *   MG-5 cleanup: after the rolled-back transaction no node of this run is left (read-only)
 * Negative controls (each in an undone savepoint; each must make its check FAIL):
 *   NC-1 the merge redefined WITHOUT the target-side refusal → MG-1 FAILS (A → F merges)
 *   NC-2 the merge redefined WITHOUT the source-side refusal → MG-2 FAILS (F → A merges)
 *   NC-3 the refusal moved after the first write (the source retired) → MG-1 FAILS (refused, but written first)
 * Run: node scripts/live/test_taxonomy_merge_qa_fixture_guard_live.cjs [--pre] | --local=<port> [--pre]
 *   --pre   168 is not applied yet: the transaction first runs the migration (refused if 168 is in the ledger)
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
const { qaTopic, publishQaQuestion } = require(path.join(ROOT, 'scripts/live/_qa-course.cjs'));

const GATE = 'TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE';
const MIGRATION = '20261210000168_taxonomy_merge_qa_fixture_guard.sql';
const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations', MIGRATION), 'utf8').replace(/\r\n/g, '\n');
const RB = fs.readFileSync(path.join(ROOT, 'docs/database/rollback/168_rollback.sql'), 'utf8').replace(/\r\n/g, '\n');
const PRE_PIN = (SQL.match(/'public\.fn_taxonomy_merge_nodes\(uuid,uuid,uuid,text,text\)'::regprocedure\)\) <> '([0-9a-f]{32})'/) || [])[1];
/** md5(pg_get_functiondef) / md5(prosrc) of the 168 merge (computed offline; TAXONOMY-MERGE-QA-FIXTURE-GUARD T-6 re-derives them) */
const POST_MD5 = 'a04d167e945a44ac40686d92dfeef2b9';
const POST_SRC_MD5 = '8b3364a1ec48915918b8542925b8d97c';
const MERGE = 'public.fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)';
const CODE = 'TAXONOMY_MERGE_QA_FIXTURE:';
// the 168 guard as the migration writes it: the source-side IF, then the target-side IF (NC-1 / NC-2 / NC-3 cut them)
const GUARD = (() => {
  const b = SQL.slice(SQL.indexOf('CREATE OR REPLACE FUNCTION public.fn_taxonomy_merge_nodes('));
  const s = /\nBEGIN\n/.exec(b).index + 7; // the body after its first line 'BEGIN' (a regex: LIVE-LOCK-SWEEP)
  const END = "            USING ERRCODE = 'P0001';\n    END IF;\n";
  const e1 = b.indexOf(END, s) + END.length;
  const e2 = b.indexOf(END, e1) + END.length;
  return { all: b.slice(s, e2), source: b.slice(s, e1), target: b.slice(e1, e2) };
})();
const RETIRED = '     WHERE id = p_source_id;\n\n    -- 2. children move under the target';
const ACTOR = 'qa-admin@courage-library.test';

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
  /** as a role (JWT claims set); undone with the savepoint on an error, reset on success */
  const as = async (role, claims, s, p) => inSp(async () => {
    await c.query(`SET LOCAL ROLE ${role}`);
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    const r = await c.query(s, p);
    await c.query('RESET ROLE');
    await c.query(`select set_config('request.jwt.claims', '', true)`);
    return r;
  });
  const merge = (a, b) => as('service_role', { role: 'service_role' }, `select public.fn_taxonomy_merge_nodes($1, $2, null, $3, $4) r`, [a, b, ACTOR, 'MG168 live gate merge']);
  const md5s = async () => one(`select md5(pg_get_functiondef(p.oid)) d, md5(p.prosrc) s from pg_proc p where p.oid = $1::regprocedure`, [MERGE]);
  const redefine = async (edits) => {
    let d = (await one(`select pg_get_functiondef($1::regprocedure) d`, [MERGE])).d;
    for (const [a, b] of edits) {
      if (!d.includes(a)) throw new Error(`negative control did not change the merge: ${a.slice(0, 60)}`);
      d = d.split(a).join(b);
    }
    await c.query(d);
  };
  /** the transaction's tuple-write counters (rolled-back subtransactions' attempts included) */
  const writes = async () => Number((await one(`select coalesce(sum(n_tup_ins + n_tup_upd + n_tup_del), 0)::bigint w from pg_stat_xact_user_tables`)).w);

  try {
    await withLiveTransaction(c, async () => {
      const inLedger = (await one(`select exists (select 1 from public.schema_migration_ledger where filename = $1) a`, [MIGRATION])).a;
      const present = (await one(`select position($2 in prosrc) > 0 p from pg_proc where oid = $1::regprocedure`, [MERGE, CODE])).p;
      if (PRE && (inLedger || present)) throw Object.assign(new Error('--pre but 168 is in the ledger / applied — run without --pre'), { code: 'PRE_BUT_APPLIED' });
      if (!PRE && !present) {
        chk('MG-0 migration 168 present', false, 'fn_taxonomy_merge_nodes has no QA fixture refusal (168 not applied) — run with --pre');
        return;
      }

      // ---------- MG-0 (--pre): apply, then the rollback restores the 165 definition byte-exactly (undone)
      if (PRE) {
        const before = await md5s();
        const applied = await inSp(() => c.query(SQL));
        if (!applied.ok) {
          chk('MG-0 the migration applies (preflight md5 pins = the live definition)', false, `${applied.code} ${applied.msg} · live ${JSON.stringify(before)} · pinned ${PRE_PIN}`);
          return;
        }
        const rb = await inSp(async () => {
          await c.query(RB);
          return md5s();
        }, { undo: true });
        const after = await md5s();
        chk('MG-0 (--pre) 168 applies; its rollback restores fn_taxonomy_merge_nodes byte-exactly (md5 = the 165 definition)',
          before.d === PRE_PIN && rb.ok && rb.v.d === before.d && rb.v.s === before.s && after.d === POST_MD5, JSON.stringify({ before, PRE_PIN, rb, after }));
      }

      // ---------- MG-4 catalog
      const g = await one(`select md5(pg_get_functiondef(p.oid)) m, md5(p.prosrc) s, p.prosecdef d, p.proconfig cfg,
          has_function_privilege('anon', p.oid, 'EXECUTE') a, has_function_privilege('authenticated', p.oid, 'EXECUTE') u,
          has_function_privilege('service_role', p.oid, 'EXECUTE') sr
          from pg_proc p where p.oid = $1::regprocedure`, [MERGE]);
      chk(`MG-4 the merge is the 168 definition (md5 ${POST_MD5} / prosrc ${POST_SRC_MD5}), INVOKER, search_path public, pg_temp, EXECUTE service_role only`,
        g.m === POST_MD5 && g.s === POST_SRC_MD5 && g.d === false && JSON.stringify(g.cfg) === JSON.stringify(['search_path=public, pg_temp']) && !g.a && !g.u && g.sr, JSON.stringify(g));

      // ---------- fixtures
      const admin = (await one(`select id::text id from auth.users where email = $1`, [ACTOR]))?.id;
      if (!admin) throw new Error('the QA admin identity is missing');
      const host = await one(`select t.id::text id from public.canonical_taxonomy_nodes t join public.canonical_taxonomy_nodes r on r.id = t.root_subject_id
          where t.node_type = 'TOPIC' and t.is_active and not t.is_internal and not t.is_qa_fixture and not r.is_internal and not r.is_qa_fixture
          order by t.name, t.id limit 1`);
      if (!host) throw new Error('an active non-internal TOPIC under a non-internal subject is needed');
      const tag = crypto.randomBytes(3).toString('hex');
      const RUN = `qa-fixture-run-mg168-${tag}`;
      const A = String(await qaTopic(q, host.id, `${RUN}-a`, `MG168 topic A ${tag}`));
      const B = String(await qaTopic(q, host.id, `${RUN}-b`, `MG168 topic B ${tag}`));
      const Fx = String(await qaTopic(q, host.id, `${RUN}-f`, `MG168 fixture topic ${tag}`));
      await q(`update public.canonical_taxonomy_nodes set is_internal = true, is_qa_fixture = true where id = $1`, [Fx]);
      const sub = async (parent, k) => (await one(`insert into public.canonical_taxonomy_nodes (parent_id, node_type, name, slug, metadata)
          values ($1, 'SUBTOPIC', $2, $3, '{"source":"QA_FIXTURE"}'::jsonb) returning id::text id`, [parent, `MG168 ${k} ${tag}`, `${RUN}-${k}`])).id;
      const SA = await sub(A, 'sa');
      const SF = await sub(Fx, 'sf');
      const shape = Object.fromEntries((await q(`select id::text id, is_internal i, is_qa_fixture f from public.canonical_taxonomy_nodes where id = any($1::uuid[])`, [[A, B, Fx, SA, SF]])).map((r) => [r.id, `${r.i}/${r.f}`]));
      if (shape[A] !== 'false/false' || shape[B] !== 'false/false' || shape[Fx] !== 'true/true' || shape[SA] !== 'false/false' || shape[SF] !== 'false/false') throw new Error(`fixture shapes: ${JSON.stringify(shape)}`);
      const QA = String(await publishQaQuestion(q, A, admin, `MG168 QA ${tag}`));
      const QF = String(await publishQaQuestion(q, Fx, admin, `MG168 QF ${tag}`));
      const NODES = [A, B, Fx, SA, SF];
      const QUESTIONS = [QA, QF];

      /** everything a merge of these nodes would change: node rows, question rows, aliases, merge audit rows */
      const state = async () => one(`select
          (select jsonb_agg(to_jsonb(n) order by n.id) from public.canonical_taxonomy_nodes n where n.id = any($1::uuid[])) nodes,
          (select jsonb_agg(jsonb_build_object('id', x.id, 't', x.canonical_topic_id, 's', x.subtopic_id, 'st', x.status) order by x.id) from public.questions x where x.id = any($2::uuid[])) questions,
          (select count(*)::int from public.taxonomy_node_aliases a where a.node_id = any($1::uuid[])) aliases,
          (select count(*)::int from public.admin_audit_logs l where l.action_type = 'TAXONOMY_NODE_MERGE' and l.target_id = any($3::text[])) audits`,
      [NODES, QUESTIONS, NODES]);
      /** one refused merge: the code + side, nothing changed, nothing written (counters unmoved) */
      const refused = async (src, tgt, side) => {
        const s0 = await state();
        const w0 = await writes();
        const m = await merge(src, tgt);
        const w1 = await writes();
        const s1 = await state();
        const isRefusal = !m.ok && m.code === 'P0001' && m.msg.startsWith(`${CODE} merge refused: the ${side} node`);
        const same = JSON.stringify(s0) === JSON.stringify(s1);
        return { pass: isRefusal && same && w1 - w0 === 0, detail: { m: m.ok ? 'merged' : `${m.code} ${m.msg.slice(0, 160)}`, same, written: w1 - w0 } };
      };
      const both = async (pairs, side) => {
        const out = [];
        for (const [s, t] of pairs) out.push(await refused(s, t, side));
        return { pass: out.every((x) => x.pass), detail: out.map((x) => x.detail) };
      };
      const mg1 = () => both([[A, Fx], [SA, SF]], 'target');
      const mg2 = () => both([[Fx, A], [SF, SA]], 'source');

      // ---------- MG-1 / MG-2 refused, nothing written
      const r1 = await mg1();
      chk('MG-1 real → fixture REFUSED (A → F, SA → SF): TAXONOMY_MERGE_QA_FIXTURE P0001 (target side); node / question / alias / audit rows unchanged; no write attempted',
        r1.pass, JSON.stringify(r1.detail));
      const r2 = await mg2();
      chk('MG-2 fixture → real REFUSED (F → A, SF → SA): TAXONOMY_MERGE_QA_FIXTURE P0001 (source side); node / question / alias / audit rows unchanged; no write attempted',
        r2.pass, JSON.stringify(r2.detail));

      // ---------- MG-3 a normal real → real merge still works (undone)
      const r3 = await inSp(async () => {
        const m = await merge(A, B);
        const st = await one(`select n.is_active, n.metadata->>'merged_into' merged_into,
            (select count(*)::int from public.admin_audit_logs l where l.action_type = 'TAXONOMY_NODE_MERGE' and l.target_id = $1::text) audits,
            (select parent_id::text from public.canonical_taxonomy_nodes where id = $2::uuid) sa_parent,
            (select canonical_topic_id::text from public.questions where id = $3::uuid) qa_topic
            from public.canonical_taxonomy_nodes n where n.id = $1::uuid`, [A, SA, QA]); // B is compared in JS (an unused $n has no type)
        return { pass: m.ok && st.is_active === false && st.merged_into === B && st.audits === 1 && st.sa_parent === B && st.qa_topic === B,
          detail: { m: m.ok ? m.v.rows[0].r : `${m.code} ${m.msg}`, st } };
      }, { undo: true });
      chk('MG-3 positive control: real → real (A → B) merges as before — A inactive + merged_into B, audited once, SA under B, the question re-pointed to B',
        r3.ok && r3.v.pass, JSON.stringify(r3.v?.detail ?? r3.msg));

      // ---------- negative controls (each undone; each must make its check FAIL)
      const nc = async (name, edits, run) => {
        const r = await inSp(async () => {
          await redefine(edits);
          return (await run()).pass;
        }, { undo: true });
        chk(name, r.ok && r.v === false, JSON.stringify(r));
      };
      await nc('NC-1 the merge without the target-side refusal → MG-1 FAILS (real → fixture merges)', [[GUARD.target, '']], mg1);
      await nc('NC-2 the merge without the source-side refusal → MG-2 FAILS (fixture → real merges)', [[GUARD.source, '']], mg2);
      await nc('NC-3 the refusal moved after the first write (the source retired) → MG-1 FAILS (written before the refusal)',
        [[GUARD.all, ''], [RETIRED, `     WHERE id = p_source_id;\n${GUARD.all}\n    -- 2. children move under the target`]], mg1);
    });
  } catch (e) {
    chk(`${GATE} ran`, false, `${e.code || ''} ${e.message}`);
  }

  // ---------- MG-5 cleanup: the transaction was rolled back — nothing of this run is left (read-only)
  try {
    const left = await one(`select count(*)::int nodes from public.canonical_taxonomy_nodes where slug like 'qa-fixture-run-mg168-%' and name like 'MG168 %'`);
    chk('MG-5 cleanup: no node of this gate is left after the rollback', left.nodes === 0, JSON.stringify(left));
  } catch (e) {
    chk('MG-5 cleanup check ran', false, `${e.code || ''} ${e.message}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`\n${GATE}: ${ok ? `${n}/${n} passed` : 'FAILURES'}${PRE ? ' (--pre)' : ''}${LOCAL ? ' (local)' : ''}`);
  process.exit(ok ? 0 : 1);
})();
