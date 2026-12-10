#!/usr/bin/env node
/**
 * TAXONOMY-MERGE-FK-CLASSIFIED (migration 165; owner forward fix 2026-12-09, incident TAXONOMY-MERGE-164) — offline gate
 * (no network, no DB). The database half is scripts/live/test_taxonomy_merge_fk_live.cjs (+ QUESTION-SUBTOPIC-MAP-LIVE
 * QSM-7 / NC-7). Why: 164 added a foreign key into the tree on a table service_role cannot UPDATE; the 153 merge re-pointed
 * every such column it did not exclude, so every merge failed with 42501 and no gate saw it before the live run.
 *   T-1 migration 165 shape: preflight (164 APPLIED, its table present, not yet applied, md5(pg_get_functiondef) AND
 *       md5(prosrc) of the CURRENT merge = the 153 definition — both computed here from the 153 file; INVOKER); no
 *       transaction control; no SECURITY DEFINER, no GRANT / REVOKE (CREATE OR REPLACE keeps the ACL); the same header as
 *       153 (signature, RETURNS jsonb, plpgsql, SET search_path TO 'public', 'pg_temp'); a proof block (class, search_path,
 *       grants, the lists + refusal, every live FK named, the 164 no-UPDATE rule)
 *   T-2 the 165 merge = the 153 merge + ONLY the classification edits (the two lists, the fail-closed loop, step 5's
 *       SKIP / refuse lines and its catalogue query without the NOT IN list) — derived byte-exactly
 *   T-3 classification: EVERY <table>.<column> that a migration gives a foreign key to canonical_taxonomy_nodes (tables a
 *       later migration moved out of public excepted) is listed UPDATE or SKIP in the 165 function; no key in both lists or
 *       twice; no stale key (classified without a migration FK); the old NOT IN tables + the two 164 columns are SKIP;
 *       exam_syllabus_canonical_mappings keeps its DRAFT-only special case (UPDATE)
 *   T-4 fail closed: the catalogue loop RAISEs "… is not classified UPDATE/SKIP in fn_taxonomy_merge_nodes" BEFORE the first
 *       lock / write; step 5 skips SKIP columns and refuses unclassified ones; no NOT IN list left
 *   T-5 rollback 165: ROLLBACK-CHAIN line; the 153 definition byte-exactly (md5 = the preflight pin); a proof (md5, class,
 *       grants); no transaction control
 *   T-6 the POST pin: md5 of the 165 definition (computed here) = the pin in the migration header, in
 *       TAXONOMY-MERGE-FK-CLASSIFIED-LIVE and among SINGLE-SOURCE-LIVE's accepted merge definitions (PINNED-GATES-1)
 *   T-7 the 164 apply refuses a suggestion whose subtopic is inactive (a merged source): fn_question_subtopic_fits needs
 *       s.is_active and the apply checks it before the questions update
 *   T-8 registered: this gate in the CI offline list; TAXONOMY-MERGE-FK-CLASSIFIED-LIVE in the db shard, caps and the
 *       canonical list; the live gate requires safe-net first, one rolled-back transaction, --pre, TMF-0…TMF-5 + NC-1…NC-3;
 *       QUESTION-SUBTOPIC-MAP-LIVE has QSM-7 + NC-7 and --pre165; EXAM-INTAKE-E2-LIVE L-0a OWN lists 165
 * Negative controls (each must FAIL its check):
 *   N-1 a dummy migration adding an FK table into the tree → T-3; N-2 a composite ADD CONSTRAINT … FOREIGN KEY on a new
 *   table → T-3; N-3 a column removed from the lists (question_subtopic_suggestions.subtopic_id) → T-3; N-4 a key in both
 *   lists → T-3; N-5 the fail-closed RAISE removed → T-4; N-6 the fail-closed loop moved after the row locks → T-4;
 *   N-7 an extra edit in the merge → T-2; N-8 SECURITY DEFINER added → T-1; N-9 a changed preflight pin → T-1;
 *   N-10 the rollback not byte-exact → T-5; N-11 not in the offline list → T-8; N-12 the 164 fit rule without is_active
 *   → T-7
 * Run: node scripts/test_taxonomy_merge_fk.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const LIB = require(path.join(ROOT, 'scripts/lib/taxonomy-merge-fk.cjs'));

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 700)}`}`);
};
const brk = (src, from, to) => {
  if (!src.includes(from)) throw new Error(`negative control did not change the source: ${from.slice(0, 80)}`);
  return src.split(from).join(to);
};
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

const MIG_DIR = 'supabase/migrations';
const F = {
  mig: `${MIG_DIR}/20261209000165_merge_skip_subtopic_suggestions.sql`,
  m153: `${MIG_DIR}/20261203000153_single_source_outlines.sql`,
  m164: `${MIG_DIR}/20261209000164_question_subtopic_map.sql`,
  rb: 'docs/database/rollback/165_rollback.sql',
  ci: '.github/workflows/ci-gates.yml',
  caps: 'scripts/ci/live-gate-caps.json',
  ciScripts: 'scripts/ci/test_ci_scripts.cjs',
  live: 'scripts/live/test_taxonomy_merge_fk_live.cjs',
  qsm: 'scripts/live/test_question_subtopic_map_live.cjs',
  ss: 'scripts/live/test_single_source.cjs',
  e2: 'scripts/live/test_exam_intake_e2.cjs',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));
const MIGS = fs.readdirSync(path.join(ROOT, MIG_DIR)).filter((f) => f.endsWith('.sql')).sort().map((name) => ({ name, text: read(`${MIG_DIR}/${name}`) }));

const HEAD = 'CREATE OR REPLACE FUNCTION public.fn_taxonomy_merge_nodes(p_source_id uuid, p_target_id uuid, p_actor_id uuid, p_actor_email text, p_reason text)\n RETURNS jsonb\n LANGUAGE plpgsql\n SET search_path TO \'public\', \'pg_temp\'\nAS $function$\n';
/** the merge's CREATE block of a file, through its closing $function$; (null when absent) */
const block = (src) => {
  const i = src.indexOf('CREATE OR REPLACE FUNCTION public.fn_taxonomy_merge_nodes(');
  if (i < 0) return null;
  const j = src.indexOf('$function$;', src.indexOf('AS $function$', i));
  return j < 0 ? null : src.slice(i, j + '$function$;'.length);
};
/** as pg_get_functiondef prints it: the block without the ";" + "\n" — verified: the 153 block hashes to SINGLE-SOURCE-LIVE's measured POST md5 */
const fnDef = (b) => b.slice(0, -1) + '\n';
const prosrc = (b) => b.slice(b.indexOf('AS $function$') + 'AS $function$'.length, b.length - '$function$;'.length);
const B153 = block(SRC.m153);
const PRE_DEF = md5(fnDef(B153));
const PRE_SRC = md5(prosrc(B153));
const POST_DEF = (s = SRC.mig) => md5(fnDef(block(s)));

// the 165 edits, exactly (T-2 undoes them and must get the 153 block back)
const DECL_START = '    -- TAXONOMY-MERGE-FK-CLASSIFIED (165): EVERY public column';
const PRE_START = '    -- TAXONOMY-MERGE-FK-CLASSIFIED (165): fail closed BEFORE anything is locked or written';
const OLD5 = `    -- 5. every other app reference (catalogue-driven; the tree's own columns, the projection and aliases are handled
    --    above). The frozen archive (schema retired, no service_role access) keeps pointing at the source, which is
    --    deactivated and never deleted, so its foreign keys stay valid. Syllabus mappings: DRAFT versions only.
    FOR v_ref IN
        SELECT c.conrelid::regclass AS tbl, a.attname AS col
          FROM pg_constraint c
          JOIN pg_class cl ON cl.oid = c.conrelid
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
         WHERE c.contype = 'f' AND c.confrelid = 'public.canonical_taxonomy_nodes'::regclass
           AND cl.relnamespace = 'public'::regnamespace
           AND c.conrelid NOT IN ('public.canonical_taxonomy_nodes'::regclass, 'public.topics'::regclass,
                                  'public.subtopics'::regclass, 'public.taxonomy_node_aliases'::regclass,
                                  'public.taxonomy_node_outlines'::regclass)
         ORDER BY 1, 2
    LOOP
        BEGIN
`;
const NEW5 = `    -- 5. every other app reference (catalogue-driven; each column classified in v_fk_update / v_fk_skip: the tree's own
    --    columns, the projection, aliases, outlines and the 164 subtopic suggestions are SKIP). The frozen archive (schema
    --    retired, no service_role access) keeps pointing at the source, which is deactivated and never deleted, so its
    --    foreign keys stay valid. Syllabus mappings: DRAFT versions only.
    FOR v_ref IN
        SELECT c.conrelid::regclass AS tbl, a.attname AS col, cl.relname::text || '.' || a.attname::text AS fk_key
          FROM pg_constraint c
          JOIN pg_class cl ON cl.oid = c.conrelid
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
         WHERE c.contype = 'f' AND c.confrelid = 'public.canonical_taxonomy_nodes'::regclass
           AND cl.relnamespace = 'public'::regnamespace
         ORDER BY 1, 2
    LOOP
        CONTINUE WHEN v_ref.fk_key = ANY (v_fk_skip);
        IF NOT (v_ref.fk_key = ANY (v_fk_update)) THEN
            RAISE EXCEPTION 'TAXONOMY_RULE: merge blocked: % references taxonomy nodes but is not classified UPDATE/SKIP in fn_taxonomy_merge_nodes', v_ref.fk_key;
        END IF;
        BEGIN
`;
const OLD_NOT_IN_TABLES = ['canonical_taxonomy_nodes', 'topics', 'subtopics', 'taxonomy_node_aliases', 'taxonomy_node_outlines'];
const SKIP_164 = ['question_subtopic_suggestions.subtopic_id', 'question_subtopic_suggestions.applied_subtopic_id'];

// ---------------------------------------------------------------- T-1 shape
function t1(mig = SRC.mig) {
  const p = [];
  const ck = (cond, what) => { if (!cond) p.push(what); };
  ck(mig.includes("WHERE filename = '20261209000164_question_subtopic_map.sql' AND status = 'APPLIED') THEN\n        RAISE EXCEPTION 'MERGE_FK_165_PREFLIGHT: 164 is not applied';"), 'preflight 164 APPLIED');
  ck(mig.includes("IF to_regclass('public.question_subtopic_suggestions') IS NULL THEN"), 'preflight 164 table');
  ck(/IF position\('is not classified UPDATE\/SKIP in fn_taxonomy_merge_nodes' IN \(SELECT prosrc FROM pg_proc WHERE oid = 'public\.fn_taxonomy_merge_nodes\(uuid,uuid,uuid,text,text\)'::regprocedure\)\) > 0 THEN\n\s+RAISE EXCEPTION 'MERGE_FK_165_PREFLIGHT: 165 is already applied';/.test(mig), 'preflight not yet applied');
  ck(mig.includes(`IF md5(pg_get_functiondef('public.fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)'::regprocedure)) <> '${PRE_DEF}'`), `preflight md5(pg_get_functiondef) = ${PRE_DEF} (153)`);
  ck(mig.includes(`OR md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)'::regprocedure)) <> '${PRE_SRC}' THEN`), `preflight md5(prosrc) = ${PRE_SRC} (153)`);
  ck(/IF \(SELECT prosecdef FROM pg_proc WHERE oid = 'public\.fn_taxonomy_merge_nodes\(uuid,uuid,uuid,text,text\)'::regprocedure\) THEN\n\s+RAISE EXCEPTION 'MERGE_FK_165_PREFLIGHT/.test(mig), 'preflight INVOKER');
  const code = LIB.stripComments(mig);
  ck(!/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im.test(code) && !/\b(START\s+TRANSACTION|SAVEPOINT)\b/i.test(code), 'no transaction control');
  ck(!/SECURITY\s+DEFINER/i.test(code), 'no SECURITY DEFINER');
  ck(!/^\s*(GRANT|REVOKE)\b/im.test(code), 'no GRANT / REVOKE (CREATE OR REPLACE keeps the ACL)');
  ck((code.match(/CREATE (OR REPLACE )?FUNCTION/g) || []).length === 1, 'exactly one function (the merge)');
  const b = block(mig);
  ck(b && b.startsWith(HEAD), 'the 153 header (signature, RETURNS jsonb, plpgsql, search_path public, pg_temp; INVOKER)');
  const proof = mig.slice(mig.indexOf('DO $proof$'));
  ck(mig.indexOf('DO $proof$') > mig.indexOf('$function$;')
    && proof.includes("IS DISTINCT FROM ARRAY['search_path=public, pg_temp']") && proof.includes("has_function_privilege('anon', v_sig, 'EXECUTE')")
    && proof.includes("has_function_privilege('authenticated', v_sig, 'EXECUTE')") && proof.includes("NOT has_function_privilege('service_role', v_sig, 'EXECUTE')")
    && proof.includes("position('is not classified UPDATE/SKIP in fn_taxonomy_merge_nodes' IN v_src) = 0") && proof.includes("position('c.conrelid NOT IN (' IN v_src) > 0")
    && proof.includes('WHERE position(quote_literal(k) IN v_src) = 0;') && proof.includes("has_table_privilege('service_role', 'public.question_subtopic_suggestions', 'UPDATE, DELETE, TRUNCATE')"),
  'the proof block (class, search_path, grants, lists + refusal, every live FK named, the 164 no-UPDATE rule)');
  return p;
}

// ---------------------------------------------------------------- T-2 165 = 153 + only the classification edits
function t2(mig = SRC.mig) {
  const b = block(mig);
  if (!b) return ['no merge block'];
  let u = b;
  const cut = (start, endMark, nth = 1) => {
    const i = u.indexOf(start);
    if (i < 0) return false;
    let j = i;
    for (let k = 0; k < nth; k++) { j = u.indexOf(endMark, j); if (j < 0) return false; j += endMark.length; }
    u = u.slice(0, i) + u.slice(j);
    return true;
  };
  if (!cut(DECL_START, '    ];\n', 2)) return ['the classification declarations are not where expected'];
  if (!cut(PRE_START, '    END LOOP;\n')) return ['the fail-closed loop is not where expected'];
  if (u.split(NEW5).length !== 2) return ['step 5 is not the expected 165 text'];
  u = u.replace(NEW5, () => OLD5);
  return u === B153 ? [] : ['the merge differs from the 153 definition beyond the classification edits'];
}

// ---------------------------------------------------------------- T-3 classification vs every migration FK
function t3(mig = SRC.mig, migs = MIGS) {
  const p = [];
  const c = LIB.classification(block(mig) || '');
  p.push(...c.problems);
  const fks = LIB.migrationFks(migs);
  const bad = fks.filter((f) => !f.key);
  if (bad.length) p.push(`unparsed FK(s): ${bad.map((f) => `${f.file}: ${f.at}`).join(' | ')}`);
  const keys = fks.filter((f) => f.key).map((f) => f.key);
  const un = LIB.unclassified(keys, c);
  if (un.length) p.push(`not classified UPDATE/SKIP: ${un.join(', ')}`);
  const stale = [...c.update, ...c.skip].filter((k) => !keys.includes(k));
  if (stale.length) p.push(`classified but no migration FK: ${stale.join(', ')}`);
  const skipTables = new Set(c.skip.map((k) => k.split('.')[0]));
  for (const t of OLD_NOT_IN_TABLES) {
    if (!skipTables.has(t)) p.push(`${t} (old NOT IN list) is not SKIP`);
    if (c.update.some((k) => k.startsWith(`${t}.`))) p.push(`${t} has an UPDATE column`);
  }
  for (const k of SKIP_164) if (!c.skip.includes(k)) p.push(`${k} is not SKIP`);
  if (!c.update.includes('exam_syllabus_canonical_mappings.canonical_node_id')) p.push('exam_syllabus_canonical_mappings.canonical_node_id is not UPDATE');
  const b = block(mig) || '';
  if (!/IF v_ref\.tbl = 'public\.exam_syllabus_canonical_mappings'::regclass THEN\n\s+UPDATE public\.exam_syllabus_canonical_mappings mp SET canonical_node_id = p_target_id\n[\s\S]*?WHERE mp\.syllabus_node_id = n\.id AND v\.status = 'DRAFT' AND mp\.canonical_node_id = p_source_id;/.test(b)) p.push('the DRAFT-only mapping update is gone');
  return { p, c, keys };
}

// ---------------------------------------------------------------- T-5 rollback
function t5(rb = SRC.rb) {
  const p = [];
  if (!/^-- ROLLBACK-CHAIN: run first: none$/m.test(rb)) p.push('ROLLBACK-CHAIN line');
  const b = block(rb);
  if (!b || b !== B153) p.push('not the 153 definition byte-exactly');
  else if (md5(fnDef(b)) !== PRE_DEF) p.push('md5');
  if (!rb.includes(`IF md5(pg_get_functiondef('public.fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)'::regprocedure)) <> '${PRE_DEF}'`) || !rb.includes("NOT has_function_privilege('service_role', 'public.fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)', 'EXECUTE')")) p.push('proof');
  const code = LIB.stripComments(rb);
  if (/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im.test(code) || /SECURITY\s+DEFINER/i.test(code) || /^\s*(GRANT|REVOKE)\b/im.test(code)) p.push('transaction control / DEFINER / grants');
  return p;
}

// ---------------------------------------------------------------- T-7 the 164 apply refuses an inactive subtopic
function t7(m164 = SRC.m164) {
  const fits = m164.slice(m164.indexOf('CREATE FUNCTION public.fn_question_subtopic_fits('), m164.indexOf('$function$;', m164.indexOf('CREATE FUNCTION public.fn_question_subtopic_fits(')));
  const apply = m164.slice(m164.indexOf('CREATE FUNCTION public.fn_question_subtopic_apply('));
  const iFit = apply.indexOf('IF NOT public.fn_question_subtopic_fits(v_qid, v_sub) THEN');
  const iUpd = apply.indexOf('UPDATE public.questions SET subtopic_id = v_sub');
  return /AND s\.node_type = 'SUBTOPIC'\n\s+AND s\.is_active\);/.test(fits) && iFit > 0 && iUpd > iFit
    && /IF v_action = 'approve' THEN[\s\S]*?v_sub := v_sug_sub;[\s\S]*?IF NOT public\.fn_question_subtopic_fits\(v_qid, v_sub\) THEN\n\s+RAISE EXCEPTION 'SUBTOPIC_NOT_IN_TOPIC/.test(apply);
}

// ---------------------------------------------------------------- T-8 registration
function t8(ci = SRC.ci) {
  const caps = JSON.parse(SRC.caps);
  const db = ci.slice(ci.indexOf("if: matrix.shard == 'db'"), ci.indexOf("if: matrix.shard == 'dbfree'"))
      // CI-LEAN-2: the db object group runs as two sequential shards — db (live-gates) then dbtail (live-gates-tail)
      + ci.slice(ci.indexOf("if: matrix.shard == 'dbtail'"), ci.indexOf('\n      - name: Orphan-session check', ci.indexOf("if: matrix.shard == 'dbtail'")));
  const L = SRC.live;
  const live = L.indexOf("require('../db/safe-net.cjs')") >= 0 && L.indexOf("require('../db/safe-net.cjs')") < L.indexOf("require('pg')")
    && /withLiveTransaction\(c, async/.test(L) && /process\.argv\.includes\('--pre'\)/.test(L) && !/\bCOMMIT\b/.test(L)
    && ['TMF-0 ', 'TMF-1 ', 'TMF-2 ', 'TMF-3 ', 'TMF-4 ', 'TMF-5 ', 'NC-1 ', 'NC-2 ', 'NC-3 '].every((id) => L.includes(`'${id}`) || L.includes('`' + id))
    && L.includes("require(path.join(ROOT, 'scripts/lib/taxonomy-merge-fk.cjs'))");
  const Q = SRC.qsm;
  const qsm = ["'QSM-7 ", "'NC-7 "].every((id) => Q.includes(id)) && /process\.argv\.includes\('--pre165'\)/.test(Q) && Q.includes("'docs/database/rollback/165_rollback.sql'");
  const own = /\/000165_merge_skip_subtopic_suggestions\\\.sql\$\//.test(SRC.e2);
  const offline = /q TAXONOMY-MERGE-FK-CLASSIFIED node scripts\/test_taxonomy_merge_fk\.cjs \|\| fail=1/.test(ci);
  const shard = /"\$Q TAXONOMY-MERGE-FK-CLASSIFIED-LIVE -- node scripts\/live\/test_taxonomy_merge_fk_live\.cjs"/.test(db);
  const reg = Boolean(caps.gates && caps.gates['TAXONOMY-MERGE-FK-CLASSIFIED-LIVE']) && /'TAXONOMY-MERGE-FK-CLASSIFIED-LIVE'/.test(SRC.ciScripts);
  return { ok: offline && shard && reg && live && qsm && own, detail: JSON.stringify({ offline, shard, reg, live, qsm, own }) };
}

// ---------------------------------------------------------------- run
let r;
r = t1(); check(`T-1 migration 165 shape: preflight (164 APPLIED + table, not applied, md5 def ${PRE_DEF} + prosrc ${PRE_SRC} = 153, INVOKER); no tx control, DEFINER, GRANT / REVOKE; one function with the 153 header; the proof block`, r.length === 0, r.join(' | '));
r = t2(); check('T-2 the 165 merge = the 153 merge + ONLY the classification edits (lists, fail-closed loop, step 5 SKIP / refuse, no NOT IN) — byte-exact', r.length === 0, r.join(' | '));
const T3 = t3();
check(`T-3 classification: all ${new Set(T3.keys).size} migration FKs into the tree are UPDATE (${T3.c.update.length}) or SKIP (${T3.c.skip.length}); none in both / twice / stale; old NOT IN tables + 164 columns SKIP; mappings DRAFT-only UPDATE`, T3.p.length === 0, T3.p.join(' | '));
r = LIB.failClosedProblems(block(SRC.mig)); check('T-4 fail closed: an unclassified FK RAISEs "… not classified UPDATE/SKIP …" before the first lock / write; step 5 skips SKIP, refuses the unclassified', r.length === 0, r.join(' | '));
r = t5(); check('T-5 rollback 165: ROLLBACK-CHAIN none; the 153 definition byte-exactly (md5 = the preflight pin); proof; no tx control / DEFINER / grants', r.length === 0, r.join(' | '));
{
  const post = POST_DEF();
  const pinLive = (SRC.live.match(/const POST_MD5 = '([0-9a-f]{32})'/) || [])[1];
  const ok = SRC.mig.includes(`after ${post} (computed offline`) && pinLive === post && SRC.ss.includes(`'${post}'`) && SRC.ss.includes('MERGE_165_MD5');
  check(`T-6 the POST pin ${post} (165 definition, computed here) is in the migration header, TAXONOMY-MERGE-FK-CLASSIFIED-LIVE and SINGLE-SOURCE-LIVE (PINNED-GATES-1)`, ok, JSON.stringify({ post, pinLive }));
}
check('T-7 a pending suggestion on a merged (inactive) source is refused at approval: the 164 fit rule needs s.is_active, checked before the questions update (SUBTOPIC_NOT_IN_TOPIC)', t7());
r = t8(); check('T-8 registered: offline list; TAXONOMY-MERGE-FK-CLASSIFIED-LIVE in the db shard, caps, canonical list; the live gate safe-net first, rolled back, --pre, TMF-0…5 + NC-1…3; QSM-7 + NC-7 + --pre165; E2 OWN lists 165', r.ok, r.detail);

// ---------------------------------------------------------------- negative controls
const dummyInline = { name: '20991231000999_dummy_fk.sql', text: 'CREATE TABLE public.tmf_dummy (\n    id uuid PRIMARY KEY,\n    node_id uuid NOT NULL REFERENCES public.canonical_taxonomy_nodes (id) ON DELETE RESTRICT\n);\n' };
const dummyComposite = { name: '20991231000998_dummy_fk2.sql', text: 'ALTER TABLE public.tmf_dummy2\n  ADD CONSTRAINT tmf_dummy2_fkey\n  FOREIGN KEY (topic_ref, topic_ref_type) REFERENCES public.canonical_taxonomy_nodes (id, node_type)\n  ON DELETE RESTRICT;\n' };
const neg = [
  ['N-1 a dummy migration adding an FK table into the tree → T-3', () => t3(SRC.mig, [...MIGS, dummyInline]).p.length === 0],
  ['N-2 a composite ADD CONSTRAINT … FOREIGN KEY on a new table → T-3', () => t3(SRC.mig, [...MIGS, dummyComposite]).p.length === 0],
  ['N-3 question_subtopic_suggestions.subtopic_id removed from the lists → T-3', () => t3(brk(SRC.mig, "        'question_subtopic_suggestions.subtopic_id',", '')).p.length === 0],
  ['N-4 a key in both lists → T-3', () => t3(brk(SRC.mig, "        'batch_curriculum_assignments.topic_id',", "        'batch_curriculum_assignments.topic_id',\n        'topics.subject_id',")).p.length === 0],
  ['N-5 the fail-closed RAISE removed → T-4', () => LIB.failClosedProblems(block(brk(SRC.mig, "        IF NOT (v_ref.fk_key = ANY (v_fk_update) OR v_ref.fk_key = ANY (v_fk_skip)) THEN\n            RAISE EXCEPTION 'TAXONOMY_RULE: merge blocked: % references taxonomy nodes but is not classified UPDATE/SKIP in fn_taxonomy_merge_nodes', v_ref.fk_key;\n        END IF;\n", ''))).length === 0],
  ['N-6 the fail-closed loop moved after the row locks → T-4', () => {
    const b = block(SRC.mig);
    const i = b.indexOf(PRE_START);
    const j = b.indexOf('    END LOOP;\n', i) + '    END LOOP;\n'.length;
    const loop = b.slice(i, j);
    const lock = '    PERFORM 1 FROM public.canonical_taxonomy_nodes WHERE id IN (p_source_id, p_target_id) ORDER BY id FOR UPDATE;\n';
    return LIB.failClosedProblems(brk(b.slice(0, i) + b.slice(j), lock, lock + loop)).length === 0;
  }],
  ['N-7 an extra edit in the merge → T-2', () => t2(brk(SRC.mig, "RAISE EXCEPTION 'TAXONOMY_RULE: both nodes must be active';", "RAISE EXCEPTION 'TAXONOMY_RULE: both nodes must be active (165)';")).length === 0],
  ['N-8 SECURITY DEFINER added → T-1', () => t1(brk(SRC.mig, " LANGUAGE plpgsql\n SET search_path TO 'public', 'pg_temp'\nAS $function$", " LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'\nAS $function$")).length === 0],
  ['N-9 a changed preflight pin → T-1', () => t1(brk(SRC.mig, `<> '${PRE_DEF}'`, "<> '00000000000000000000000000000000'")).length === 0],
  ['N-10 the rollback not byte-exact → T-5', () => t5(brk(SRC.rb, "RAISE EXCEPTION 'TAXONOMY_RULE: both nodes must be active';", "RAISE EXCEPTION 'TAXONOMY_RULE: both nodes must be active.';")).length === 0],
  ['N-11 not in the offline list → T-8', () => t8(brk(SRC.ci, '          q TAXONOMY-MERGE-FK-CLASSIFIED node scripts/test_taxonomy_merge_fk.cjs || fail=1\n', '')).ok],
  ['N-12 the 164 fit rule without is_active → T-7', () => t7(brk(SRC.m164, "           AND s.node_type = 'SUBTOPIC'\n           AND s.is_active);", "           AND s.node_type = 'SUBTOPIC');"))],
];
for (const [name, run] of neg) {
  let res;
  try { res = run(); } catch (e) { res = `error: ${e.message}`; }
  check(`${name} FAILS`, res === false, `the check still passed (${res})`);
}

console.log(`\nTAXONOMY-MERGE-FK-CLASSIFIED: ${failed === 0 ? `${passed}/${passed} passed` : `${failed} FAILED of ${passed + failed}`}`);
process.exit(failed === 0 ? 0 : 1);
