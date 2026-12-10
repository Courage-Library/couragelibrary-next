#!/usr/bin/env node
/**
 * TAXONOMY-MERGE-QA-FIXTURE-GUARD (migration 168; owner decision 2026-12-10) — offline gate (no network, no DB). The
 * database half is scripts/live/test_taxonomy_merge_qa_fixture_guard_live.cjs (TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE).
 * Why: 167 hides a QA fixture topic (is_qa_fixture) and its questions from students; a merge into it would hide real
 * questions, a merge out of it would put fixture questions on a real node. 168 refuses both in fn_taxonomy_merge_nodes.
 *   T-1 migration 168 shape: preflight (167 APPLIED, the is_qa_fixture column, not yet applied, md5(pg_get_functiondef)
 *       AND md5(prosrc) of the CURRENT merge = the 165 definition — both computed here from the 165 file; INVOKER); no
 *       transaction control; no SECURITY DEFINER, no GRANT / REVOKE (CREATE OR REPLACE keeps the ACL); exactly one
 *       function with the 165 header (signature, RETURNS jsonb, plpgsql, SET search_path TO 'public', 'pg_temp'); a proof
 *       block pinning BOTH after-md5s (computed here) + class / search_path / grants; the header names both pin pairs
 *   T-2 the 168 merge = the 165 merge + ONLY the guard insertion directly after the body's BEGIN — byte-exact
 *   T-3 the refusal, both directions, at the very start: the first statements of the body are the source-side IF (the
 *       source, a node above it, a node of its subtree is_qa_fixture) and then the target-side IF (the target or a node
 *       above it); each RAISEs 'TAXONOMY_MERGE_QA_FIXTURE: …' USING ERRCODE = 'P0001'; both run before the actor check
 *       and before the first lock / write; the guard itself locks / writes nothing
 *   T-4 165 is kept: the FK classification lists are unchanged and the fail-closed loop still runs before the first
 *       lock / write (scripts/lib/taxonomy-merge-fk.cjs)
 *   T-5 rollback 168: ROLLBACK-CHAIN line; the 165 definition byte-exactly; a proof (both 165 md5s, class, grants); no
 *       transaction control / DEFINER / grants
 *   T-6 the pins: the 168 after-md5 (computed here) in the migration header + proof, in the live gate, and accepted by
 *       TAXONOMY-MERGE-FK-CLASSIFIED-LIVE TMF-1 and SINGLE-SOURCE-LIVE S-1b (PINNED-GATES-1); SECDEF allow-list untouched
 *   T-7 registered: this gate in the CI offline list; the live gate in the db shard, caps and the canonical list; the live
 *       gate requires safe-net first, one rolled-back transaction, --pre (refused when 168 is in the ledger), MG-0…MG-5 +
 *       NC-1…NC-3; EXAM-INTAKE-E2-LIVE L-0a OWN lists 168
 * Negative controls (each must FAIL its check):
 *   N-1 the refusal removed → T-3; N-2 only the source side (target side removed) → T-3; N-3 only the target side →
 *   T-3; N-4 the refusal moved after the first write (the source retired) → T-3; N-5 the refusal moved after the row
 *   locks → T-3; N-6 the source side without the subtree → T-3; N-7 no ERRCODE → T-3; N-8 an extra edit in the merge →
 *   T-2; N-9 SECURITY DEFINER added → T-1; N-10 a changed preflight pin → T-1; N-11 a wrong proof pin → T-1; N-12 the
 *   rollback not byte-exact → T-5; N-13 not in the offline list → T-7; N-14 TMF-1 without the 168 pin → T-6
 * Run: node scripts/test_taxonomy_merge_qa_fixture_guard.cjs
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

const F = {
  mig: 'supabase/migrations/20261210000168_taxonomy_merge_qa_fixture_guard.sql',
  m165: 'supabase/migrations/20261209000165_merge_skip_subtopic_suggestions.sql',
  rb: 'docs/database/rollback/168_rollback.sql',
  ci: '.github/workflows/ci-gates.yml',
  caps: 'scripts/ci/live-gate-caps.json',
  ciScripts: 'scripts/ci/test_ci_scripts.cjs',
  live: 'scripts/live/test_taxonomy_merge_qa_fixture_guard_live.cjs',
  tmf: 'scripts/live/test_taxonomy_merge_fk_live.cjs',
  ss: 'scripts/live/test_single_source.cjs',
  e2: 'scripts/live/test_exam_intake_e2.cjs',
  secdef: 'scripts/secdef/allowlist.json',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));

const SIG = "'public.fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)'::regprocedure";
const HEAD = 'CREATE OR REPLACE FUNCTION public.fn_taxonomy_merge_nodes(p_source_id uuid, p_target_id uuid, p_actor_id uuid, p_actor_email text, p_reason text)\n RETURNS jsonb\n LANGUAGE plpgsql\n SET search_path TO \'public\', \'pg_temp\'\nAS $function$\n';
/** the merge's CREATE block of a file, through its closing $function$; (null when absent) */
const block = (src) => {
  const i = src.indexOf('CREATE OR REPLACE FUNCTION public.fn_taxonomy_merge_nodes(');
  if (i < 0) return null;
  const j = src.indexOf('$function$;', src.indexOf('AS $function$', i));
  return j < 0 ? null : src.slice(i, j + '$function$;'.length);
};
/** as pg_get_functiondef prints it: the block without the ";" + "\n" (the 165 / SINGLE-SOURCE convention) */
const fnDef = (b) => b.slice(0, -1) + '\n';
const prosrc = (b) => b.slice(b.indexOf('AS $function$') + 'AS $function$'.length, b.length - '$function$;'.length);
const B165 = block(SRC.m165);
const PRE_DEF = md5(fnDef(B165));
const PRE_SRC = md5(prosrc(B165));
const postOf = (mig) => { const b = block(mig); return b ? { def: md5(fnDef(b)), src: md5(prosrc(b)) } : { def: null, src: null }; };
const POST = postOf(SRC.mig);

/** the index right after the body's first line 'BEGIN' (a regex: no transaction-control string literal, LIVE-LOCK-SWEEP) */
const bodyStart = (b) => { const m = /\nBEGIN\n/.exec(b); return m ? m.index + m[0].length : -1; };
const GUARD_START = '    -- TAXONOMY-MERGE-QA-FIXTURE-GUARD (168';
const GUARD_END = "            USING ERRCODE = 'P0001';\n    END IF;\n";
const CODE = 'TAXONOMY_MERGE_QA_FIXTURE:';

// ---------------------------------------------------------------- T-1 shape
function t1(mig = SRC.mig) {
  const p = [];
  const ck = (cond, what) => { if (!cond) p.push(what); };
  ck(mig.includes("WHERE filename = '20261210000167_security_hardening.sql' AND status = 'APPLIED') THEN\n        RAISE EXCEPTION 'MERGE_QA_FIXTURE_168_PREFLIGHT: 167 is not applied';"), 'preflight 167 APPLIED');
  ck(mig.includes("table_name = 'canonical_taxonomy_nodes' AND column_name = 'is_qa_fixture') THEN\n        RAISE EXCEPTION 'MERGE_QA_FIXTURE_168_PREFLIGHT"), 'preflight is_qa_fixture column');
  ck(mig.includes(`IF position('${CODE}' IN (SELECT prosrc FROM pg_proc WHERE oid = ${SIG})) > 0 THEN\n        RAISE EXCEPTION 'MERGE_QA_FIXTURE_168_PREFLIGHT: 168 is already applied';`), 'preflight not yet applied');
  ck(mig.includes(`IF md5(pg_get_functiondef(${SIG})) <> '${PRE_DEF}'`), `preflight md5(pg_get_functiondef) = ${PRE_DEF} (165)`);
  ck(mig.includes(`OR md5((SELECT prosrc FROM pg_proc WHERE oid = ${SIG})) <> '${PRE_SRC}' THEN`), `preflight md5(prosrc) = ${PRE_SRC} (165)`);
  ck(/IF \(SELECT prosecdef FROM pg_proc WHERE oid = 'public\.fn_taxonomy_merge_nodes\(uuid,uuid,uuid,text,text\)'::regprocedure\) THEN\n\s+RAISE EXCEPTION 'MERGE_QA_FIXTURE_168_PREFLIGHT: fn_taxonomy_merge_nodes is not SECURITY INVOKER'/.test(mig), 'preflight INVOKER');
  const code = LIB.stripComments(mig);
  ck(!/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im.test(code) && !/\b(START\s+TRANSACTION|SAVEPOINT)\b/i.test(code), 'no transaction control');
  ck(!/SECURITY\s+DEFINER/i.test(code), 'no SECURITY DEFINER');
  ck(!/^\s*(GRANT|REVOKE)\b/im.test(code), 'no GRANT / REVOKE (CREATE OR REPLACE keeps the ACL)');
  ck((code.match(/CREATE (OR REPLACE )?FUNCTION/g) || []).length === 1, 'exactly one function (the merge)');
  const b = block(mig);
  ck(b && b.startsWith(HEAD), 'the 165 header (signature, RETURNS jsonb, plpgsql, search_path public, pg_temp; INVOKER)');
  const pre = mig.indexOf('DO $pre$');
  const proofAt = mig.indexOf('DO $proof$');
  ck(pre >= 0 && pre < mig.indexOf('CREATE OR REPLACE FUNCTION'), 'the preflight runs before the CREATE');
  const post = postOf(mig);
  const proof = proofAt >= 0 ? mig.slice(proofAt) : '';
  ck(proofAt > mig.indexOf('$function$;')
    && proof.includes(`IF md5(pg_get_functiondef(v_sig)) <> '${post.def}'`) && proof.includes(`OR md5((SELECT prosrc FROM pg_proc WHERE oid = v_sig)) <> '${post.src}' THEN`)
    && proof.includes("IS DISTINCT FROM ARRAY['search_path=public, pg_temp']") && proof.includes("has_function_privilege('anon', v_sig, 'EXECUTE')")
    && proof.includes("has_function_privilege('authenticated', v_sig, 'EXECUTE')") && proof.includes("NOT has_function_privilege('service_role', v_sig, 'EXECUTE')")
    && proof.includes('a.grantee = 0') && proof.includes('(SELECT prosecdef FROM pg_proc WHERE oid = v_sig)'),
  `the proof block (the 168 md5s ${post.def} / ${post.src} computed here, class, search_path, grants)`);
  const header = mig.slice(0, pre);
  ck(header.includes(`before (165) ${PRE_DEF} / ${PRE_SRC}`) && header.includes(`after  (168) ${post.def} / ${post.src}`), 'the header names both md5 pairs');
  return p;
}

// ---------------------------------------------------------------- T-2 168 = 165 + only the guard, directly after BEGIN
function guardOf(b) {
  const s = bodyStart(b);
  if (s < 0) return null;
  if (!b.startsWith(GUARD_START, s)) return null;
  let e = s;
  for (let k = 0; k < 2; k++) { e = b.indexOf(GUARD_END, e); if (e < 0) return null; e += GUARD_END.length; }
  return { s, e, text: b.slice(s, e) };
}
function t2(mig = SRC.mig) {
  const b = block(mig);
  if (!b) return ['no merge block'];
  const g = guardOf(b);
  if (!g) return ['the guard insertion is not directly after the body BEGIN'];
  const u = b.slice(0, g.s) + b.slice(g.e);
  return u === B165 ? [] : ['the merge differs from the 165 definition beyond the guard insertion'];
}

// ---------------------------------------------------------------- T-3 the refusal: both directions, first, before writes
const WRITES = [/\bFOR UPDATE\b/, /\bFOR SHARE\b/, /\bUPDATE\s+public\./, /\bINSERT\s+INTO\b/, /\bDELETE\s+FROM\b/, /\bPERFORM\s+public\.fn_taxonomy_outline_set\b/, /\bPERFORM\s+public\.fn_taxonomy_audit\b/, /\bEXECUTE\s+format\b/, /fn_syllabus__repointed_draft\(/, /\bPERFORM\s+1\s+FROM\b/];
const firstOf = (s, rxs) => Math.min(...rxs.map((rx) => { const m = s.match(rx); return m ? m.index : Infinity; }));
const SRC_IF = new RegExp([
  String.raw`^\s*IF EXISTS \(WITH RECURSIVE up AS \(\n`,
  String.raw`\s+SELECT n\.id, n\.parent_id FROM public\.canonical_taxonomy_nodes n WHERE n\.id = p_source_id\n`,
  String.raw`\s+UNION\n`,
  String.raw`\s+SELECT a\.id, a\.parent_id FROM public\.canonical_taxonomy_nodes a JOIN up ON a\.id = up\.parent_id\)\n`,
  String.raw`\s+SELECT 1 FROM public\.canonical_taxonomy_nodes f\n`,
  String.raw`\s+WHERE f\.is_qa_fixture\n`,
  String.raw`\s+AND \(f\.id IN \(SELECT up\.id FROM up\) OR f\.id = ANY \(public\.fn_taxonomy_subtree_ids\(p_source_id\)\)\)\) THEN\n`,
  String.raw`\s+RAISE EXCEPTION 'TAXONOMY_MERGE_QA_FIXTURE: merge refused: the source node [^'\n]*'\n`,
  String.raw`\s+USING ERRCODE = 'P0001';\n`,
  String.raw`\s+END IF;\n`,
].join(''));
const TGT_IF = new RegExp([
  String.raw`^\s*IF EXISTS \(WITH RECURSIVE up AS \(\n`,
  String.raw`\s+SELECT n\.id, n\.parent_id FROM public\.canonical_taxonomy_nodes n WHERE n\.id = p_target_id\n`,
  String.raw`\s+UNION\n`,
  String.raw`\s+SELECT a\.id, a\.parent_id FROM public\.canonical_taxonomy_nodes a JOIN up ON a\.id = up\.parent_id\)\n`,
  String.raw`\s+SELECT 1 FROM public\.canonical_taxonomy_nodes f\n`,
  String.raw`\s+WHERE f\.is_qa_fixture\n`,
  String.raw`\s+AND f\.id IN \(SELECT up\.id FROM up\)\) THEN\n`,
  String.raw`\s+RAISE EXCEPTION 'TAXONOMY_MERGE_QA_FIXTURE: merge refused: the target node [^'\n]*'\n`,
  String.raw`\s+USING ERRCODE = 'P0001';\n`,
  String.raw`\s+END IF;\n`,
].join(''));
function t3(mig = SRC.mig) {
  const p = [];
  const b = block(mig);
  if (!b) return ['no merge block'];
  // comments blanked (same length), so positions stay comparable
  const code = LIB.stripComments(b);
  const at = bodyStart(code);
  if (at < 0) return ['no body BEGIN'];
  const body = code.slice(at);
  const raises = [...body.matchAll(/RAISE EXCEPTION 'TAXONOMY_MERGE_QA_FIXTURE: /g)].map((m) => m.index);
  if (raises.length !== 2) p.push(`expected 2 refusals (source + target), found ${raises.length}`);
  const s = body.match(SRC_IF);
  if (!s) p.push('the FIRST statement of the body is not the source-side refusal (source / above / subtree is_qa_fixture → RAISE TAXONOMY_MERGE_QA_FIXTURE … P0001)');
  const rest = s ? body.slice(s[0].length) : body;
  const t = s ? rest.match(TGT_IF) : null;
  if (s && !t) p.push('the statement right after it is not the target-side refusal (target / above is_qa_fixture → RAISE TAXONOMY_MERGE_QA_FIXTURE … P0001)');
  const fw = firstOf(body, WRITES);
  const actor = body.indexOf('IF p_actor_email IS NULL');
  for (const r of raises) {
    if (!(r < fw)) p.push('a refusal runs after the first lock / write');
    if (!(actor > r)) p.push('a refusal runs after the actor check');
  }
  if (s && t) {
    const guard = s[0] + t[0];
    if (firstOf(guard, WRITES) !== Infinity) p.push('the guard itself locks / writes');
  }
  if ((b.match(new RegExp(`'${CODE}`, 'g')) || []).length !== 2) p.push(`the stable code ${CODE} is not on exactly the 2 refusals`);
  return p;
}

// ---------------------------------------------------------------- T-5 rollback
function t5(rb = SRC.rb) {
  const p = [];
  if (!/^-- ROLLBACK-CHAIN: run first: none$/m.test(rb)) p.push('ROLLBACK-CHAIN line');
  const b = block(rb);
  if (!b || b !== B165) p.push('not the 165 definition byte-exactly');
  else if (md5(fnDef(b)) !== PRE_DEF || md5(prosrc(b)) !== PRE_SRC) p.push('md5');
  if (!rb.includes(`IF md5(pg_get_functiondef(${SIG})) <> '${PRE_DEF}'`) || !rb.includes(`OR md5((SELECT prosrc FROM pg_proc WHERE oid = ${SIG})) <> '${PRE_SRC}'`)
    || !rb.includes("NOT has_function_privilege('service_role', 'public.fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)', 'EXECUTE')")) p.push('proof');
  const code = LIB.stripComments(rb);
  if (/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im.test(code) || /SECURITY\s+DEFINER/i.test(code) || /^\s*(GRANT|REVOKE)\b/im.test(code)) p.push('transaction control / DEFINER / grants');
  if ((code.match(/CREATE (OR REPLACE )?FUNCTION/g) || []).length !== 1) p.push('exactly one function');
  return p;
}

// ---------------------------------------------------------------- T-6 pins
function t6(tmf = SRC.tmf) {
  const p = [];
  const live = SRC.live;
  if ((live.match(/const POST_MD5 = '([0-9a-f]{32})'/) || [])[1] !== POST.def) p.push('the live gate POST_MD5');
  if ((live.match(/const POST_SRC_MD5 = '([0-9a-f]{32})'/) || [])[1] !== POST.src) p.push('the live gate POST_SRC_MD5');
  if (!/process\.argv\.includes\('--pre'\)/.test(live) || !live.includes("'docs/database/rollback/168_rollback.sql'")) p.push('the live gate --pre / rollback');
  if ((tmf.match(/const MERGE_168_MD5 = '([0-9a-f]{32})'/) || [])[1] !== POST.def || !/\[POST_MD5, MERGE_168_MD5\]\.includes\(g\.m\)/.test(tmf)) p.push('TMF-1 does not accept the 168 definition');
  if ((SRC.ss.match(/const MERGE_168_MD5 = '([0-9a-f]{32})'/) || [])[1] !== POST.def || !/\[POST_MD5\.merge, MERGE_165_MD5, MERGE_168_MD5\]\.includes\(m\.merge\)/.test(SRC.ss)) p.push('SINGLE-SOURCE-LIVE S-1b does not accept the 168 definition');
  if (SRC.secdef.includes('fn_taxonomy_merge_nodes')) p.push('the merge is on the SECDEF allow-list (it is INVOKER)');
  return p;
}

// ---------------------------------------------------------------- T-7 registration
function t7(ci = SRC.ci) {
  const caps = JSON.parse(SRC.caps);
  const shards = ci.slice(ci.indexOf("if: matrix.shard == 'db'"), ci.indexOf("if: matrix.shard == 'dbfree'"))
      + ci.slice(ci.indexOf("if: matrix.shard == 'dbtail'"), ci.indexOf('\n      - name: Orphan-session check', ci.indexOf("if: matrix.shard == 'dbtail'")));
  const L = SRC.live;
  const sn = L.indexOf("require('../db/safe-net.cjs')");
  const live = sn >= 0 && sn < L.indexOf("require('pg')")
    && (L.match(/withLiveTransaction\(c, async/g) || []).length === 1 && !/\bCOMMIT\b/.test(L)
    && /schema_migration_ledger where filename = \$1/.test(L) && L.includes("const MIGRATION = '20261210000168_taxonomy_merge_qa_fixture_guard.sql';")
    && ['MG-0 ', 'MG-1 ', 'MG-2 ', 'MG-3 ', 'MG-4 ', 'MG-5 ', 'NC-1 ', 'NC-2 ', 'NC-3 '].every((id) => L.includes(`'${id}`) || L.includes('`' + id));
  const own = /\/000168_taxonomy_merge_qa_fixture_guard\\\.sql\$\//.test(SRC.e2);
  const offline = /q TAXONOMY-MERGE-QA-FIXTURE-GUARD node scripts\/test_taxonomy_merge_qa_fixture_guard\.cjs \|\| fail=1/.test(ci);
  const shard = /"\$Q TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE -- node scripts\/live\/test_taxonomy_merge_qa_fixture_guard_live\.cjs"/.test(shards);
  const reg = Boolean(caps.gates && caps.gates['TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE']) && /'TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE'/.test(SRC.ciScripts);
  return { ok: offline && shard && reg && live && own, detail: JSON.stringify({ offline, shard, reg, live, own }) };
}

// ---------------------------------------------------------------- run
let r;
r = t1(); check(`T-1 migration 168 shape: preflight (167 APPLIED + column, not applied, md5 def ${PRE_DEF} + prosrc ${PRE_SRC} = 165, INVOKER); no tx control, DEFINER, GRANT / REVOKE; one function with the 165 header; proof pins ${POST.def} / ${POST.src}`, r.length === 0, r.join(' | '));
r = t2(); check('T-2 the 168 merge = the 165 merge + ONLY the guard insertion directly after the body BEGIN — byte-exact', r.length === 0, r.join(' | '));
r = t3(); check('T-3 the refusal at the very start, both directions: source (itself / above / subtree) then target (itself / above) is_qa_fixture → RAISE TAXONOMY_MERGE_QA_FIXTURE (P0001), before the actor check and the first lock / write', r.length === 0, r.join(' | '));
{
  const c165 = LIB.classification(B165);
  const c168 = LIB.classification(block(SRC.mig) || '');
  const fc = LIB.failClosedProblems(block(SRC.mig) || '');
  const ok = c168.problems.length === 0 && JSON.stringify(c168.update) === JSON.stringify(c165.update) && JSON.stringify(c168.skip) === JSON.stringify(c165.skip) && fc.length === 0;
  check(`T-4 165 kept: the FK classification (UPDATE ${c168.update.length} / SKIP ${c168.skip.length}) unchanged; fail closed before the first lock / write`, ok, [...c168.problems, ...fc].join(' | '));
}
r = t5(); check('T-5 rollback 168: ROLLBACK-CHAIN none; the 165 definition byte-exactly (md5s = the preflight pins); proof; no tx control / DEFINER / grants', r.length === 0, r.join(' | '));
r = t6(); check(`T-6 pins: the 168 md5 ${POST.def} in the live gate, TMF-1 and SINGLE-SOURCE-LIVE S-1b (PINNED-GATES-1); SECDEF allow-list untouched`, r.length === 0, r.join(' | '));
r = t7(); check('T-7 registered: offline list; TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE in a db-group shard, caps, canonical list; live gate safe-net first, one rolled-back transaction, ledger-refusing --pre, MG-0…5 + NC-1…3; E2 OWN lists 168', r.ok, r.detail);

// ---------------------------------------------------------------- negative controls
const B168 = block(SRC.mig);
const G = guardOf(B168);
const [GS, GT] = (() => { const i = G.text.indexOf('    IF EXISTS', G.text.indexOf('END IF;')); return [G.text.slice(0, i), G.text.slice(i)]; })();
const RETIRE = '     WHERE id = p_source_id;\n\n    -- 2. children move under the target';
const LOCK = '    PERFORM 1 FROM public.canonical_taxonomy_nodes WHERE id IN (p_source_id, p_target_id) ORDER BY id FOR UPDATE;\n';
const neg = [
  ['N-1 the refusal removed → T-3', () => t3(brk(SRC.mig, G.text, '')).length === 0],
  ['N-2 only the source side (the target side removed) → T-3', () => t3(brk(SRC.mig, GT, '')).length === 0],
  ['N-3 only the target side (the source side removed) → T-3', () => t3(brk(SRC.mig, GS, '')).length === 0],
  ['N-4 the refusal moved after the first write (the source retired) → T-3', () => t3(brk(brk(SRC.mig, G.text, ''), RETIRE, `     WHERE id = p_source_id;\n${G.text}\n    -- 2. children move under the target`)).length === 0],
  ['N-5 the refusal moved after the row locks → T-3', () => t3(brk(brk(SRC.mig, G.text, ''), LOCK, LOCK + G.text)).length === 0],
  ['N-6 the source side without its subtree → T-3', () => t3(brk(SRC.mig, ' OR f.id = ANY (public.fn_taxonomy_subtree_ids(p_source_id))', '')).length === 0],
  ['N-7 the refusals without ERRCODE P0001 → T-3', () => t3(brk(SRC.mig, "\n            USING ERRCODE = 'P0001';", ';')).length === 0],
  ['N-8 an extra edit in the merge → T-2', () => t2(brk(SRC.mig, "RAISE EXCEPTION 'TAXONOMY_RULE: both nodes must be active';", "RAISE EXCEPTION 'TAXONOMY_RULE: both nodes must be active (168)';")).length === 0],
  ['N-9 SECURITY DEFINER added → T-1', () => t1(brk(SRC.mig, " LANGUAGE plpgsql\n SET search_path TO 'public', 'pg_temp'\nAS $function$", " LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public', 'pg_temp'\nAS $function$")).length === 0],
  ['N-10 a changed preflight pin → T-1', () => t1(brk(SRC.mig, `<> '${PRE_DEF}'`, "<> '00000000000000000000000000000000'")).length === 0],
  ['N-11 a wrong proof pin → T-1', () => t1(brk(SRC.mig, `IF md5(pg_get_functiondef(v_sig)) <> '${POST.def}'`, "IF md5(pg_get_functiondef(v_sig)) <> '00000000000000000000000000000000'")).length === 0],
  ['N-12 the rollback not byte-exact → T-5', () => t5(brk(SRC.rb, "RAISE EXCEPTION 'TAXONOMY_RULE: both nodes must be active';", "RAISE EXCEPTION 'TAXONOMY_RULE: both nodes must be active.';")).length === 0],
  ['N-13 not in the offline list → T-7', () => t7(brk(SRC.ci, '          q TAXONOMY-MERGE-QA-FIXTURE-GUARD node scripts/test_taxonomy_merge_qa_fixture_guard.cjs || fail=1\n', '')).ok],
  ['N-14 TMF-1 without the 168 pin → T-6', () => t6(brk(SRC.tmf, '[POST_MD5, MERGE_168_MD5].includes(g.m)', 'g.m === POST_MD5')).length === 0],
];
for (const [name, run] of neg) {
  let res;
  try { res = run(); } catch (e) { res = `error: ${e.message}`; }
  check(`${name} FAILS`, res === false, `the check still passed (${res})`);
}

console.log(`\nTAXONOMY-MERGE-QA-FIXTURE-GUARD: ${failed === 0 ? `${passed}/${passed} passed` : `${failed} FAILED of ${passed + failed}`}`);
process.exit(failed === 0 ? 0 : 1);
