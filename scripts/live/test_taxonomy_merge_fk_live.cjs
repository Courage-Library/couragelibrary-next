#!/usr/bin/env node
/**
 * TAXONOMY-MERGE-FK-CLASSIFIED-LIVE (migration 165; owner forward fix 2026-12-09, incident TAXONOMY-MERGE-164) — one
 * rolled-back transaction. The offline half is scripts/test_taxonomy_merge_fk.cjs; the subtopic-suggestion case is
 * QUESTION-SUBTOPIC-MAP-LIVE QSM-7 / NC-7.
 * Fixtures (all rolled back): one QA fixture topic (metadata.source = QA_FIXTURE, under the subject of a real active topic,
 * scripts/live/_qa-course.cjs qaTopic) with four QA fixture subtopics; merges run as service_role (as the app calls them).
 *   TMF-0 (--pre) 165 applies inside the transaction (its preflight md5 pins = the live 153 definition) and the rollback
 *         restores fn_taxonomy_merge_nodes byte-exactly (md5 = the 153 definition; in an undone savepoint)
 *   TMF-1 the live merge = the 165 definition (md5 pinned below, computed offline), SECURITY INVOKER, search_path
 *         public, pg_temp, EXECUTE service_role only (not anon / authenticated)
 *   TMF-2 every foreign key into the tree on this database (pg_constraint, public schema) is classified UPDATE or SKIP in
 *         the function definition (pg_get_functiondef, parsed by scripts/lib/taxonomy-merge-fk.cjs); the lists are
 *         well-formed and the fail-closed loop runs before the first lock / write
 *   TMF-3 a merge of two QA fixture subtopics as service_role succeeds (no 42501 since 164): the source is inactive and
 *         merged into the target
 *   TMF-4 with a dummy table holding a foreign key into the tree (undone savepoint), a merge RAISEs "TAXONOMY_RULE: merge
 *         blocked: <dummy>.node_id references taxonomy nodes but is not classified UPDATE/SKIP …" and writes nothing (the
 *         source stays active, no merge audit row)
 *   TMF-5 cleanup: after the rolled-back transaction no fixture node and no dummy table of this run is left (read-only)
 * Negative controls (each in an undone savepoint; each must make its check FAIL):
 *   NC-1 the dummy FK table → TMF-2 FAILS (the classification check names it)
 *   NC-2 the fail-closed RAISEs replaced by NULL (with the dummy table) → TMF-4 FAILS (the merge reaches the dummy table)
 *   NC-3 the 153 definition restored (165's rollback text) → TMF-3 FAILS (42501 on question_subtopic_suggestions)
 * Run: node scripts/live/test_taxonomy_merge_fk_live.cjs [--pre] | --local=<port> [--pre]
 *   --pre   165 is not applied yet: the transaction first runs the migration
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
const { qaTopic } = require(path.join(ROOT, 'scripts/live/_qa-course.cjs'));
const LIB = require(path.join(ROOT, 'scripts/lib/taxonomy-merge-fk.cjs'));

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261209000165_merge_skip_subtopic_suggestions.sql'), 'utf8').replace(/\r\n/g, '\n');
const RB = fs.readFileSync(path.join(ROOT, 'docs/database/rollback/165_rollback.sql'), 'utf8').replace(/\r\n/g, '\n');
const PRE_PIN = (SQL.match(/'public\.fn_taxonomy_merge_nodes\(uuid,uuid,uuid,text,text\)'::regprocedure\)\) <> '([0-9a-f]{32})'/) || [])[1];
/** md5(pg_get_functiondef) of the 165 merge (computed offline from the migration; TAXONOMY-MERGE-FK-CLASSIFIED T-6 re-derives it) */
const POST_MD5 = 'f448b047cb58b0073324109115cb3a93';
/** PINNED-GATES-1 (168, TAXONOMY-MERGE-QA-FIXTURE-GUARD): the merge since 168 = the 165 definition + the QA fixture refusal
 *  first (TAXONOMY-MERGE-QA-FIXTURE-GUARD T-2 proves it adds nothing else); either definition passes TMF-1 */
const MERGE_168_MD5 = 'a04d167e945a44ac40686d92dfeef2b9';
const MERGE = 'public.fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)';
const RB_153 = RB.slice(RB.indexOf('CREATE OR REPLACE FUNCTION public.fn_taxonomy_merge_nodes('), RB.indexOf('$function$;', RB.indexOf('AS $function$')) + '$function$;'.length);
const NOT_CLASSIFIED_RAISE = "RAISE EXCEPTION 'TAXONOMY_RULE: merge blocked: % references taxonomy nodes but is not classified UPDATE/SKIP in fn_taxonomy_merge_nodes', v_ref.fk_key;";
const RUN = `tmf-${Date.now().toString(36)}`;
const DUMMY = `tmf_nc_${Date.now().toString(36)}`;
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
  const merge = (a, b, reason = 'TMF live gate merge') => as('service_role', { role: 'service_role' }, `select public.fn_taxonomy_merge_nodes($1, $2, null, $3, $4) r`, [a, b, ACTOR, reason]);
  const md5def = async () => (await one(`select md5(pg_get_functiondef($1::regprocedure)) m`, [MERGE])).m;
  const liveDef = async () => (await one(`select pg_get_functiondef($1::regprocedure) d`, [MERGE])).d;
  const redefine = async (edits) => {
    let d = await liveDef();
    for (const [a, b] of edits) {
      if (!d.includes(a)) throw new Error(`negative control did not change the merge: ${a.slice(0, 60)}`);
      d = d.split(a).join(b);
    }
    await c.query(d);
  };
  const liveFks = async () => (await q(`select cl.relname::text || '.' || a.attname::text k
      from pg_constraint c join pg_class cl on cl.oid = c.conrelid
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.contype = 'f' and c.confrelid = 'public.canonical_taxonomy_nodes'::regclass and cl.relnamespace = 'public'::regnamespace
      order by 1`)).map((r) => r.k);
  /** TMF-2: problems ([] = every live FK classified, lists well-formed, fail closed) */
  const classifiedProblems = async () => {
    const def = await liveDef();
    const cl = LIB.classification(def);
    const keys = await liveFks();
    const un = LIB.unclassified(keys, cl);
    return {
      problems: [...cl.problems, ...LIB.failClosedProblems(def), ...(un.length ? [`not classified: ${un.join(', ')}`] : []), ...(keys.length ? [] : ['no FK found'])],
      counts: { fks: keys.length, update: cl.update.length, skip: cl.skip.length },
      unusedEntries: [...cl.update, ...cl.skip].filter((k) => !keys.includes(k)),
    };
  };
  const dummyTable = () => c.query(`create table public.${DUMMY} (id uuid primary key default gen_random_uuid(), node_id uuid references public.canonical_taxonomy_nodes (id))`);
  const nodeState = async (id) => one(`select is_active, metadata->>'merged_into' merged_into,
      (select count(*)::int from public.admin_audit_logs where action_type = 'TAXONOMY_NODE_MERGE' and target_id = $1::text) audits
      from public.canonical_taxonomy_nodes where id = $1::uuid`, [id]);

  try {
    await withLiveTransaction(c, async () => {
      const present = (await one(`select position('is not classified UPDATE/SKIP in fn_taxonomy_merge_nodes' in prosrc) > 0 p from pg_proc where oid = $1::regprocedure`, [MERGE])).p;
      if (PRE && present) throw Object.assign(new Error('--pre but the merge is already the 165 definition (165 applied?) — run without --pre'), { code: 'PRE_BUT_PRESENT' });
      if (!PRE && !present) {
        chk('TMF-0 migration 165 present', false, 'fn_taxonomy_merge_nodes is not the 165 definition (165 not applied) — run with --pre');
        return;
      }

      // ---------- TMF-0 (--pre): apply, then the rollback restores the 153 definition byte-exactly (undone)
      if (PRE) {
        const before = await md5def();
        const applied = await inSp(() => c.query(SQL));
        if (!applied.ok) {
          chk('TMF-0 the migration applies (preflight md5 pins = the live definition)', false, `${applied.code} ${applied.msg} · live md5 ${before} · pinned ${PRE_PIN}`);
          return;
        }
        const rb = await inSp(async () => {
          await c.query(RB);
          return md5def();
        }, { undo: true });
        chk('TMF-0 (--pre) 165 applies; its rollback restores fn_taxonomy_merge_nodes byte-exactly (md5 = the 153 definition)',
          before === PRE_PIN && rb.ok && rb.v === before && (await md5def()) === POST_MD5, JSON.stringify({ before, PRE_PIN, rb, after: await md5def() }));
      }

      // ---------- TMF-1 definition, class, grants
      const g = await one(`select md5(pg_get_functiondef(p.oid)) m, p.prosecdef d, p.proconfig cfg,
          has_function_privilege('anon', p.oid, 'EXECUTE') a, has_function_privilege('authenticated', p.oid, 'EXECUTE') u,
          has_function_privilege('service_role', p.oid, 'EXECUTE') s
          from pg_proc p where p.oid = $1::regprocedure`, [MERGE]);
      chk(`TMF-1 the merge is the 165 definition (md5 ${POST_MD5}; or 168 ${MERGE_168_MD5}, PINNED-GATES-1), INVOKER, search_path public, pg_temp, EXECUTE service_role only`,
        [POST_MD5, MERGE_168_MD5].includes(g.m) && g.d === false && JSON.stringify(g.cfg) === JSON.stringify(['search_path=public, pg_temp']) && !g.a && !g.u && g.s, JSON.stringify(g));

      // ---------- TMF-2 every live FK into the tree is classified
      const t2 = await classifiedProblems();
      chk(`TMF-2 every foreign key into the tree on this database (${t2.counts.fks}) is classified in the function (UPDATE ${t2.counts.update} / SKIP ${t2.counts.skip}); lists well-formed; fail closed before the first write${t2.unusedEntries.length ? ` (listed without a live FK: ${t2.unusedEntries.join(', ')})` : ''}`,
        t2.problems.length === 0, t2.problems.join(' | '));
      const nc1 = await inSp(async () => {
        await dummyTable();
        return classifiedProblems();
      }, { undo: true });
      chk('NC-1 a dummy table with a foreign key into the tree → TMF-2 FAILS (it names the dummy column)',
        nc1.ok && nc1.v.problems.some((x) => x.includes(`${DUMMY}.node_id`)), JSON.stringify(nc1));

      // ---------- fixtures
      const seed = await one(`select t.id::text id from public.canonical_taxonomy_nodes t where t.node_type = 'TOPIC' and t.is_active and not t.is_internal order by t.name, t.id limit 1`);
      if (!seed) throw new Error('an active topic is needed');
      const T = await qaTopic(q, seed.id, `${RUN}-t`, `TMF QA topic ${RUN}`);
      const sub = async (k) => (await one(`insert into public.canonical_taxonomy_nodes (parent_id, node_type, name, slug, metadata)
          values ($1, 'SUBTOPIC', $2, $3, '{"source":"QA_FIXTURE"}'::jsonb) returning id::text id`, [T, `TMF ${k} ${RUN}`, `${RUN}-${k}`])).id;
      const S1 = await sub('s1');
      const S2 = await sub('s2');
      const S3 = await sub('s3');
      const S4 = await sub('s4');

      // ---------- TMF-3 a merge as service_role succeeds
      const tmf3 = async () => {
        const m = await merge(S1, S2);
        const st = await nodeState(S1);
        return { ok: m.ok && st.is_active === false && st.merged_into === S2 && st.audits === 1, detail: { m: m.ok ? m.v.rows[0].r : `${m.code} ${m.msg}`, st } };
      };
      const r3 = await inSp(tmf3, { undo: true });
      chk('TMF-3 a merge of two QA fixture subtopics as service_role succeeds (no 42501): the source inactive, merged into the target, audited once',
        r3.ok && r3.v.ok, JSON.stringify(r3.v?.detail ?? r3.msg));
      const nc3 = await inSp(async () => {
        await c.query(RB_153);
        const r = await tmf3();
        return { ok: r.ok, detail: r.detail };
      }, { undo: true });
      chk('NC-3 the 153 definition restored → TMF-3 FAILS (permission denied, 42501)',
        nc3.ok && nc3.v.ok === false && /42501|permission denied/.test(String(nc3.v.detail.m)), JSON.stringify(nc3));

      // ---------- TMF-4 an unclassified FK blocks the merge before anything is written
      const tmf4 = async () => {
        await dummyTable();
        const m = await merge(S3, S4);
        const st = await nodeState(S3);
        const blocked = !m.ok && m.code === 'P0001' && m.msg.includes(`TAXONOMY_RULE: merge blocked: ${DUMMY}.node_id references taxonomy nodes but is not classified UPDATE/SKIP in fn_taxonomy_merge_nodes`);
        return { ok: blocked && st.is_active === true && !st.merged_into && st.audits === 0, detail: { m: m.ok ? 'merged' : `${m.code} ${m.msg}`, st } };
      };
      const r4 = await inSp(tmf4, { undo: true });
      chk('TMF-4 with a dummy FK table (undone) a merge RAISEs "… not classified UPDATE/SKIP …" naming it, and writes nothing (source active, no audit row)',
        r4.ok && r4.v.ok, JSON.stringify(r4.v?.detail ?? r4.msg));
      const nc2 = await inSp(async () => {
        await redefine([[NOT_CLASSIFIED_RAISE, 'NULL;']]);
        return tmf4();
      }, { undo: true });
      chk('NC-2 the fail-closed RAISEs removed → TMF-4 FAILS (the merge runs on to the dummy table)', nc2.ok && nc2.v.ok === false, JSON.stringify(nc2));
    });
  } catch (e) {
    chk('TAXONOMY-MERGE-FK-CLASSIFIED-LIVE ran', false, `${e.code || ''} ${e.message}`);
  }

  // ---------- TMF-5 cleanup: the transaction was rolled back — nothing of this run is left (read-only)
  try {
    const left = await one(`select (select count(*)::int from public.canonical_taxonomy_nodes where slug like $1) nodes, to_regclass($2) is not null dummy`, [`${RUN}%`, `public.${DUMMY}`]);
    chk('TMF-5 cleanup: no fixture node and no dummy table of this run is left after the rollback', left.nodes === 0 && left.dummy === false, JSON.stringify(left));
  } catch (e) {
    chk('TMF-5 cleanup check ran', false, `${e.code || ''} ${e.message}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`\nTAXONOMY-MERGE-FK-CLASSIFIED-LIVE: ${ok ? `${n}/${n} passed` : 'FAILURES'}${PRE ? ' (--pre)' : ''}${LOCAL ? ' (local)' : ''}`);
  process.exit(ok ? 0 : 1);
})();
