#!/usr/bin/env node
/**
 * SYLLABUS-ALIAS-GUARD-LIVE (migration 162; 2026-12-08) — ONE rolled-back transaction (savepoints inside).
 * Fixtures (all rolled back): two QA subjects A and B with a run token in every name; under A the topic T1 with the
 * subtopic U1, and the topic T3; under B the topic T2.
 *   AG-0 structure: fn_taxonomy_alias_name_conflict exists, INVOKER, search_path pinned, EXECUTE service_role only (anon /
 *        authenticated → none); the two guards and fn_syllabus_map_import stay INVOKER (SECDEF count unchanged)
 *   AG-1 an alias on T1 equal to its own subtopic U1's name (exact and with other case / punctuation) → refused, SQLSTATE
 *        23514, TAXONOMY_RULE … ALIAS_NAME_COLLISION; nothing written
 *   AG-2 an alias on T1 equal to the name of T2 (a topic of ANOTHER subject) → refused (23514)
 *   AG-3 a normal alias on T1 → accepted; an alias equal to a SUBJECT name (B) → accepted (only topics / subtopics count)
 *   AG-4 a node named like an existing alias of another node → refused (23514, NAME_ALIAS_COLLISION): (a) a new topic
 *        under B; (b) T2 renamed to it (other case); (c) an inactive topic with that name → allowed, then reactivated →
 *        refused; (d) control: T2 renamed to a free name → accepted
 *   AG-5 master-intake publish (fn_syllabus_map_import, as service_role) of a session linking T1 with aliases
 *        [U1's name, a normal alias] → succeeds, aliases_added = 1, aliases_skipped = 1; U1's name is NOT an alias of T1
 *   AG-6 pre-check: with trg_guard_taxonomy_node_alias disabled (savepoint) a colliding alias is inserted, then the
 *        migration's DO $alias_precheck$ block → raises SYLLABUS_ALIAS_GUARD_PRECHECK (before the insert: no raise)
 *   AG-7 115 rules unchanged: an alias equal to a sibling's name → refused (P0001, not 23514); the own name → refused;
 *        merge T3 into T1 → succeeds and T3's name becomes an alias of T1 (the source is retired first)
 *   AG-8 rollback 162 (savepoint): the rule dropped; the three functions back to their pre-162 md5 (--pre: the values
 *        read before the apply); the 115 behaviour returns (the U1-name alias accepted)
 * Negative controls (each in a savepoint, undone; each must make its check FAIL):
 *   AN-1 the guard clause removed from fn_guard_taxonomy_node_alias → AG-1 / AG-2 fail (the aliases are accepted)
 *   AN-2 the skip removed from fn_syllabus_map_import → AG-5 fails (the publish errors, 23514)
 *   AN-3 the reverse block removed from fn_guard_master_tree → AG-4 fails (the topic is created)
 * Run: node scripts/live/test_syllabus_alias_guard_live.cjs [--pre] | --local=<port> [--pre]
 *   --pre   162 is not applied yet: the transaction first runs the migration (the accepted pattern)
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const SQL = read('supabase/migrations/20261208000162_syllabus_alias_guard.sql');
const RB = read('docs/database/rollback/162_rollback.sql');
const PRECHECK = SQL.match(/DO \$alias_precheck\$\n[\s\S]*?\n\$alias_precheck\$;\n/)[0];
const ACTOR = 'syllabus-alias-guard@courage-library.test';
const SIGS = {
  alias: 'public.fn_guard_taxonomy_node_alias()',
  tree: 'public.fn_guard_master_tree()',
  imp: 'public.fn_syllabus_map_import(uuid,text,uuid,text)',
};
// the 162 blocks the negative controls remove (must be found verbatim in pg_get_functiondef)
const ALIAS_CLAUSE = SQL.match(/    -- SYLLABUS-ALIAS-GUARD \(162\): an alias never repeats[\s\S]*?USING ERRCODE = '23514';\n    END IF;\n/)[0];
const SKIP = SQL.match(/                -- SYLLABUS-ALIAS-GUARD \(162\): an alias that repeats[\s\S]*?CONTINUE;\n                END IF;\n/)[0];
const REVERSE = SQL.match(/    IF v_alias_check THEN\n[\s\S]*?NAME_ALIAS_COLLISION[\s\S]*?\n        END LOOP;\n    END IF;\n/)[0];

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
  /** runs fn inside a savepoint; undo = always roll the savepoint back */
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
  /** a statement as service_role (SET LOCAL ROLE is undone with the savepoint on an error; RESET on success) */
  const svc = (s, p) => inSp(async () => {
    await c.query('SET LOCAL ROLE service_role');
    const r = await q(s, p);
    await c.query('RESET ROLE');
    return r;
  });
  const redefine = async (sig, block) => {
    const d = (await one(`select pg_get_functiondef($1::regprocedure) d`, [sig])).d;
    if (!d.includes(block)) throw new Error(`negative control did not change ${sig}`);
    await c.query(d.replace(block, () => ''));
  };
  const md5s = async () => {
    const r = {};
    for (const [k, sig] of Object.entries(SIGS)) r[k] = (await one(`select md5(pg_get_functiondef($1::regprocedure)) m`, [sig])).m;
    return r;
  };
  const tok = crypto.randomBytes(4).toString('hex');
  const NM = {
    A: `AG QA Alpha ${tok}`, B: `AG QA Beta ${tok}`, T1: `AG QA History ${tok}`, U1: `AG QA Ancient History ${tok}`,
    T2: `AG QA Geography ${tok}`, T3: `AG QA Medieval ${tok}`, OK: `AG QA Old Times ${tok}`, FREE: `AG QA Rivers ${tok}`,
  };
  const COLL = /TAXONOMY_RULE: alias .* \(ALIAS_NAME_COLLISION/;
  const REV = /TAXONOMY_RULE: .* \(NAME_ALIAS_COLLISION/;
  const mk = async (parent, type, name, slug, active = true) => svc(`insert into public.canonical_taxonomy_nodes (parent_id, node_type, name, slug, is_active, metadata)
      values ($1, $2, $3, $4, $5, '{"source":"SYLLABUS_ALIAS_GUARD_LIVE"}') returning id, hierarchy_path`, [parent, type, name, slug, active]).then((r) => (r.ok ? { ok: true, ...r.v[0] } : r));
  const addAlias = (nodeId, alias) => svc(`select public.fn_taxonomy_add_alias($1, $2, 'en', 'OWNER', null, $3) id`, [nodeId, alias, ACTOR]);
  const hasAlias = async (nodeId, alias) => (await one(`select count(*)::int n from public.taxonomy_node_aliases where node_id = $1 and normalized_alias = public.fn_taxonomy_normalize($2)`, [nodeId, alias])).n;

  // the checks, as functions (the negative controls re-run them against broken definitions)
  const ag1 = async (F) => {
    const a = await addAlias(F.T1, NM.U1);
    const b = await addAlias(F.T1, NM.U1.toUpperCase().replace(/ /g, ' - '));
    return { pass: !a.ok && a.code === '23514' && COLL.test(a.msg) && !b.ok && b.code === '23514' && (await hasAlias(F.T1, NM.U1)) === 0, info: JSON.stringify({ a, b }) };
  };
  const ag2 = async (F) => {
    const a = await addAlias(F.T1, NM.T2);
    return { pass: !a.ok && a.code === '23514' && COLL.test(a.msg) && (await hasAlias(F.T1, NM.T2)) === 0, info: JSON.stringify(a) };
  };
  const ag4a = async (F) => {
    const a = await mk(F.B, 'TOPIC', NM.OK, `ag-qa-ok-${tok}`);
    return { pass: !a.ok && a.code === '23514' && REV.test(a.msg), info: JSON.stringify(a) };
  };
  /** a MASTER_INTAKE session (inserted directly, review decided): T1 linked with aliases [U1's name, a normal alias] */
  const session = async (F, extra) => {
    const sha = crypto.createHash('sha256').update(`ag-${tok}-${extra}`).digest('hex');
    const s = await one(`insert into public.syllabus_map_sessions (contract, contract_version, subject_node_id, payload, payload_sha256, created_by_email)
                         values ('MASTER_INTAKE', 1, $1, '{"contract":"MASTER_INTAKE"}'::jsonb, $2, $3) returning id`, [F.A, sha, ACTOR]);
    await q(`insert into public.syllabus_map_items (session_id, item_key, position, kind, level, ref_path, aliases, match_status, matched_node_id, decision, decision_node_id, decided_by_email, decided_at)
             values ($1, 'n0', 0, 'REF', 'TOPIC', $2, $3::text[], 'EXACT_REF', $4, 'LINK', $4, $5, now())`, [s.id, F.T1path, [NM.U1, `AG QA Intake Alias ${tok} ${extra}`], F.T1, ACTOR]);
    return s.id;
  };
  const ag5 = async (F, extra) => {
    const sid = await session(F, extra);
    const r = await svc(`select public.fn_syllabus_map_import($1, null, null, $2) r`, [sid, ACTOR]);
    const res = r.ok ? r.v[0].r : null;
    const u1 = await hasAlias(F.T1, NM.U1);
    const good = await hasAlias(F.T1, `AG QA Intake Alias ${tok} ${extra}`);
    return { pass: r.ok && res.aliases_added === 1 && res.aliases_skipped === 1 && u1 === 0 && good === 1, info: JSON.stringify({ r: r.ok ? res : r, u1, good }) };
  };

  try {
    await withLiveTransaction(c, async () => {
      const present = (await one(`select to_regprocedure('public.fn_taxonomy_alias_name_conflict(text,uuid)') is not null p`)).p;
      if (PRE && present) throw Object.assign(new Error('--pre but fn_taxonomy_alias_name_conflict exists (162 applied?) — run without --pre'), { code: 'PRE_BUT_PRESENT' });
      if (!PRE && !present) {
        chk('AG-0 migration 162 present', false, 'fn_taxonomy_alias_name_conflict absent (162 not applied) — run with --pre');
        return;
      }
      const before = PRE ? await md5s() : null;
      if (PRE) await c.query(SQL);

      // ---------- AG-0 structure
      const f = await q(`select p.proname, p.prosecdef, array_to_string(p.proconfig, ',') cfg, has_function_privilege('anon', p.oid, 'EXECUTE') a,
                                has_function_privilege('authenticated', p.oid, 'EXECUTE') u, has_function_privilege('service_role', p.oid, 'EXECUTE') s
                           from pg_proc p where p.pronamespace = 'public'::regnamespace
                            and p.proname in ('fn_taxonomy_alias_name_conflict', 'fn_guard_taxonomy_node_alias', 'fn_guard_master_tree', 'fn_syllabus_map_import')`);
      const by = Object.fromEntries(f.map((x) => [x.proname, x]));
      const rule = by.fn_taxonomy_alias_name_conflict;
      chk('AG-0 the rule: INVOKER, search_path public, pg_temp, EXECUTE service_role only; the guards + import stay INVOKER (import search_path "")',
        f.length === 4 && f.every((x) => !x.prosecdef) && rule && rule.cfg === 'search_path=public, pg_temp' && !rule.a && !rule.u && rule.s && by.fn_syllabus_map_import.cfg === 'search_path=""',
        JSON.stringify(f));

      // ---------- fixtures
      const F = {};
      const mkOrThrow = async (k, parent, type, name, slug) => {
        const r = await mk(parent, type, name, slug);
        if (!r.ok) throw new Error(`fixture ${k}: ${r.code} ${r.msg}`);
        F[k] = r.id;
        F[`${k}path`] = r.hierarchy_path;
      };
      await mkOrThrow('A', null, 'SUBJECT', NM.A, `ag-qa-alpha-${tok}`);
      await mkOrThrow('B', null, 'SUBJECT', NM.B, `ag-qa-beta-${tok}`);
      await mkOrThrow('T1', F.A, 'TOPIC', NM.T1, `ag-qa-history-${tok}`);
      await mkOrThrow('U1', F.T1, 'SUBTOPIC', NM.U1, `ag-qa-ancient-history-${tok}`);
      await mkOrThrow('T3', F.A, 'TOPIC', NM.T3, `ag-qa-medieval-${tok}`);
      await mkOrThrow('T2', F.B, 'TOPIC', NM.T2, `ag-qa-geography-${tok}`);

      // ---------- AG-6 (control half): the pre-check passes on the current data (+ fixtures)
      const preOk = await inSp(() => c.query(PRECHECK), { undo: true });
      chk('AG-6a pre-check on the current data: no colliding alias (no raise)', preOk.ok, preOk.msg);

      let r = await ag1(F);
      chk('AG-1 alias on T1 = its own subtopic U1\'s name (exact; other case / punctuation) → refused 23514 ALIAS_NAME_COLLISION, nothing written', r.pass, r.info);
      r = await ag2(F);
      chk('AG-2 alias on T1 = the name of a topic of ANOTHER subject (T2) → refused 23514', r.pass, r.info);
      {
        const a = await addAlias(F.T1, NM.OK);
        const b = await addAlias(F.T1, NM.B);
        chk('AG-3 a normal alias on T1 → accepted; an alias equal to a SUBJECT name → accepted (only topics / subtopics count)',
          a.ok && b.ok && (await hasAlias(F.T1, NM.OK)) === 1 && (await hasAlias(F.T1, NM.B)) === 1, JSON.stringify({ a, b }));
      }
      {
        const a = await ag4a(F);
        const b = await svc(`update public.canonical_taxonomy_nodes set name = $2 where id = $1`, [F.T2, NM.OK.toLowerCase()]);
        const inactive = await mk(F.B, 'TOPIC', NM.OK, `ag-qa-ok-inactive-${tok}`, false);
        const re = inactive.ok ? await svc(`update public.canonical_taxonomy_nodes set is_active = true where id = $1`, [inactive.id]) : inactive;
        const d = await svc(`update public.canonical_taxonomy_nodes set name = $2 where id = $1`, [F.T2, NM.FREE]);
        chk('AG-4 a topic named like an alias of another node → refused 23514 NAME_ALIAS_COLLISION: (a) create, (b) rename, (c) inactive → allowed, reactivated → refused; (d) a free rename → accepted',
          a.pass && !b.ok && b.code === '23514' && REV.test(b.msg) && inactive.ok && !re.ok && re.code === '23514' && d.ok,
          JSON.stringify({ a: a.info, b, inactive: inactive.ok || inactive, re, d }));
      }
      r = await ag5(F, 'x');
      chk('AG-5 master-intake publish with a colliding alias → succeeds, aliases_added 1, aliases_skipped 1; the colliding alias not added', r.pass, r.info);

      // ---------- AG-7 the 115 rules and merge
      {
        const sib = await addAlias(F.T1, NM.T3); // T3 is T1's sibling topic: refused (162's rule runs before the 115 scope rule)
        const own = await addAlias(F.T1, NM.T1);
        const sibSub = await mk(F.T1, 'SUBTOPIC', `AG QA Sib ${tok}`, `ag-qa-sib-${tok}`);
        const sibAlias = sibSub.ok ? await svc(`select public.fn_taxonomy_add_alias($1, $2, 'en', 'OWNER', null, $3)`, [F.U1, `AG QA Sib Alias ${tok}`, ACTOR]) : sibSub;
        // a sibling's ALIAS (not a name) is still refused by the 115 scope rule (P0001)
        const sibAliasClash = await addAlias(sibSub.id, `AG QA Sib Alias ${tok}`);
        const merge = await svc(`select public.fn_taxonomy_merge_nodes($1, $2, null, $3, 'alias guard live merge') r`, [F.T3, F.T1, ACTOR]);
        const t3alias = await hasAlias(F.T1, NM.T3);
        chk('AG-7 115 rules unchanged: own name → refused; a sibling\'s alias → refused P0001 (115 scope rule); a sibling topic\'s name → refused; merge T3 → T1 succeeds and T3\'s name becomes T1\'s alias',
          !own.ok && /own name/.test(own.msg) && !sib.ok && sibSub.ok && sibAlias.ok && !sibAliasClash.ok && sibAliasClash.code === 'P0001' && merge.ok && t3alias === 1,
          JSON.stringify({ own, sib, sibSub: sibSub.ok || sibSub, sibAlias, sibAliasClash, merge: merge.ok || merge, t3alias }));
      }

      // ---------- AG-6 the pre-check catches a colliding alias (trigger disabled inside a savepoint, undone)
      {
        const r6 = await inSp(async () => {
          await c.query('ALTER TABLE public.taxonomy_node_aliases DISABLE TRIGGER trg_guard_taxonomy_node_alias');
          await c.query(`insert into public.taxonomy_node_aliases (node_id, alias, normalized_alias, language, source) values ($1, $2, public.fn_taxonomy_normalize($2), 'en', 'OWNER')`, [F.T1, NM.U1]);
          await c.query('ALTER TABLE public.taxonomy_node_aliases ENABLE TRIGGER trg_guard_taxonomy_node_alias');
          const p = await inSp(() => c.query(PRECHECK));
          return p;
        }, { undo: true });
        chk('AG-6b a colliding alias (inserted with the trigger disabled) → the migration\'s pre-check raises SYLLABUS_ALIAS_GUARD_PRECHECK',
          r6.ok && !r6.v.ok && /SYLLABUS_ALIAS_GUARD_PRECHECK: 1 alias/.test(r6.v.msg), JSON.stringify(r6));
      }

      // ---------- negative controls
      {
        const r1 = await inSp(async () => {
          await redefine(SIGS.alias, ALIAS_CLAUSE);
          return { ag1: await ag1(F), ag2: await ag2(F) };
        }, { undo: true });
        chk('AN-1 the guard clause removed → AG-1 and AG-2 FAIL (the aliases are accepted)', r1.ok && !r1.v.ag1.pass && !r1.v.ag2.pass, JSON.stringify(r1));
        const r2 = await inSp(async () => {
          await redefine(SIGS.imp, SKIP);
          return ag5(F, 'y');
        }, { undo: true });
        chk('AN-2 the skip removed → AG-5 FAILS (the publish errors with 23514)', r2.ok && !r2.v.pass && /"code":"23514"/.test(r2.v.info), JSON.stringify(r2));
        const r3 = await inSp(async () => {
          await redefine(SIGS.tree, REVERSE);
          return ag4a(F);
        }, { undo: true });
        chk('AN-3 the reverse block removed → AG-4 FAILS (the topic is created)', r3.ok && !r3.v.pass, JSON.stringify(r3));
      }

      // ---------- AG-8 rollback 162 (savepoint, undone)
      {
        const r8 = await inSp(async () => {
          await c.query(RB);
          const gone = (await one(`select to_regprocedure('public.fn_taxonomy_alias_name_conflict(text,uuid)') is null g`)).g;
          const after = await md5s();
          const back = await addAlias(F.T1, NM.U1);
          return { gone, after, back: back.ok };
        }, { undo: true });
        const same = !before || JSON.stringify(r8.v && r8.v.after) === JSON.stringify(before);
        chk(`AG-8 rollback 162: the rule dropped; the 3 functions${PRE ? ' back to their pre-162 md5' : ''}; the 115 behaviour returns (U1's name accepted as T1's alias)`,
          r8.ok && r8.v.gone && same && r8.v.back, JSON.stringify({ r8, before }));
      }
    });
  } catch (e) {
    chk('SYLLABUS-ALIAS-GUARD-LIVE ran', false, `${e.code || ''} ${e.message}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`\nSYLLABUS-ALIAS-GUARD-LIVE: ${ok ? `${n}/${n} passed` : 'FAILURES'}${PRE ? ' (--pre)' : ''}${LOCAL ? ' (local)' : ''}`);
  process.exit(ok ? 0 : 1);
})();
