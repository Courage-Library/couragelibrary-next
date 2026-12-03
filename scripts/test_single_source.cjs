#!/usr/bin/env node
/**
 * SINGLE-SOURCE (migration 153) — offline gate (no network, no DB). The database half is scripts/live/test_single_source.cjs.
 *   O-1 migration shape: preflight (152 applied, 138 present, not already applied, the 3 live definitions by md5); no
 *       transaction control; exactly one SECURITY DEFINER (the existing fn_syllabus_create_draft); the guard trigger
 *       BEFORE INSERT OR UPDATE OF metadata refusing ADDED / CHANGED outlines (22023), invoker, search_path '', revoked
 *   O-2 the re-created functions = the rollback's pre-153 definitions + ONLY the intended edits: create_draft and
 *       repointed_draft copy metadata minus 'outlines'; the merge gains the outline block (before step 0 and the retire),
 *       the step-5 exclusion of taxonomy_node_outlines, and 'outline' in its audit + result — nothing else
 *   O-3 the merge outline rules: different outlines → P0001 naming both nodes + how to resolve; moved / cleared only
 *       through the audited fn_taxonomy_outline_set (the row's own source kept)
 *   O-4 rollback: ROLLBACK-CHAIN line; drops the trigger + function; restores the 3 definitions; no transaction control
 *   O-5 editor-state: the unit outline count is labelled a LEGACY COPY (legacy_outline_lines), not shown
 *   O-6 gates: SINGLE-SOURCE-LIVE pins PRE md5 = the migration's preflight and real POST md5s; INTAKE-ASSIST-1-LIVE has
 *       the post-153 branch (import with outlines refused); SINGLE-SOURCE-LIVE is in the CI db shard + caps + canon
 *   N-1…N-5 negative controls: no strip in create_draft; a guard that lets outlines change; a merge without the P0001;
 *       a merge whose step 5 still re-points outlines; an extra edit in the merge — each FAILS O-1 / O-2 / O-3
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const MIG = read('supabase/migrations/20261203000153_single_source_outlines.sql');
const RB = read('docs/database/rollback/153_rollback.sql');

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

/** the CREATE OR REPLACE FUNCTION public.<name>(… block of a file, through its closing $function$; */
const fnBlock = (text, name) => {
  const i = text.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  if (i < 0) return null;
  const j = text.indexOf('$function$;', text.indexOf('AS $function$', i));
  return j < 0 ? null : text.slice(i, j + '$function$;'.length);
};
const once = (s, a, b) => (s.split(a).length === 2 ? s.replace(a, b) : null);
const PRE_MD5 = { create_draft: '54f2e4ebc19d149607aeba4d4b211b62', repointed: '099157546861b157a22792b1f8438d56', merge: 'd3b0e4989e399f863198acb32cae5ab6' };

function shapeProblems(mig) {
  const p = [];
  for (const re of [/filename = '20261203000152_admin_qa_exclude_user_counts\.sql' AND status = 'APPLIED'/, /to_regclass\('public\.taxonomy_node_outlines'\) IS NULL/, /to_regprocedure\('public\.fn_guard_exam_syllabus_nodes_no_outlines\(\)'\) IS NOT NULL THEN\n\s+RAISE EXCEPTION 'SINGLE_SOURCE_PREFLIGHT: 153 is already applied'/])
    if (!re.test(mig)) p.push(`preflight ${re.source.slice(0, 40)}`);
  for (const [sig, m] of [['fn_syllabus_create_draft(uuid,uuid,uuid,text)', PRE_MD5.create_draft], ['fn_syllabus__repointed_draft(uuid,uuid,uuid,uuid)', PRE_MD5.repointed], ['fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)', PRE_MD5.merge]])
    if (!mig.includes(`IF md5(pg_get_functiondef('public.${sig}'::regprocedure)) <> '${m}' THEN`)) p.push(`preflight md5 ${sig}`);
  const code = mig.replace(/--[^\n]*/g, '');
  if (/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im.test(code) || /\b(START\s+TRANSACTION|SAVEPOINT)\b/i.test(code)) p.push('transaction control');
  if ((code.match(/SECURITY DEFINER/g) || []).length !== 1 || !/fn_syllabus_create_draft[\s\S]*?SECURITY DEFINER[\s\S]*?SET search_path TO ''/.test(code)) p.push('SECURITY DEFINER count');
  const guard = /CREATE FUNCTION public\.fn_guard_exam_syllabus_nodes_no_outlines\(\)\nRETURNS trigger\nLANGUAGE plpgsql\nSET search_path = ''\nAS \$fn\$\nBEGIN\n    IF NEW\.metadata \? 'outlines'\n       AND \(TG_OP = 'INSERT' OR NOT \(OLD\.metadata \? 'outlines'\) OR \(NEW\.metadata -> 'outlines'\) IS DISTINCT FROM \(OLD\.metadata -> 'outlines'\)\) THEN\n        RAISE EXCEPTION 'SYLLABUS_OUTLINE_SINGLE_SOURCE: [^']+'\n            USING ERRCODE = '22023';\n    END IF;\n    RETURN NEW;\nEND\n\$fn\$;/;
  if (!guard.test(mig)) p.push('guard function body');
  if (!/REVOKE ALL ON FUNCTION public\.fn_guard_exam_syllabus_nodes_no_outlines\(\) FROM PUBLIC, anon, authenticated;/.test(mig)) p.push('guard revoke');
  if (!/CREATE TRIGGER trg_guard_exam_syllabus_nodes_no_outlines\n    BEFORE INSERT OR UPDATE OF metadata ON public\.exam_syllabus_nodes\n    FOR EACH ROW EXECUTE FUNCTION public\.fn_guard_exam_syllabus_nodes_no_outlines\(\);/.test(mig)) p.push('trigger');
  return p;
}

const OUTLINE_BLOCK_START = '    -- SINGLE-SOURCE (153, owner 2026-12-03)';
function editProblems(mig, rb) {
  const p = [];
  // create_draft + repointed: exactly the strip
  for (const [name, a] of [['fn_syllabus_create_draft', 'metadata = r.metadata WHERE id = v_new_id;'], ['fn_syllabus__repointed_draft', 'metadata = r.metadata WHERE id = v_id;']]) {
    const m = fnBlock(mig, name);
    const r = fnBlock(rb, name);
    const want = r && once(r, a, a.replace('metadata = r.metadata', "metadata = r.metadata - 'outlines'"));
    if (!m || !want || m !== want) p.push(`${name}: not the pre-153 definition + only the strip`);
  }
  // merge: undo the intended edits → must equal the pre-153 definition exactly
  const m = fnBlock(mig, 'fn_taxonomy_merge_nodes');
  const r = fnBlock(rb, 'fn_taxonomy_merge_nodes');
  if (!m || !r) return [...p, 'merge blocks missing'];
  const s = m.indexOf(OUTLINE_BLOCK_START);
  const e = m.indexOf('    -- 0. syllabi (CA-2)');
  let u = s > 0 && e > s ? m.slice(0, s) + m.slice(e) : null;
  const steps = [
    ['    v_src_outline public.taxonomy_node_outlines%ROWTYPE;\n    v_tgt_outline public.taxonomy_node_outlines%ROWTYPE;\n    v_outline  text;\n', ''],
    [`'public.taxonomy_node_aliases'::regclass,\n                                  'public.taxonomy_node_outlines'::regclass)`, `'public.taxonomy_node_aliases'::regclass)`],
    [`'syllabus_drafts', v_drafts,\n                           'outline', v_outline),\n        p_reason);`, `'syllabus_drafts', v_drafts),\n        p_reason);`],
    [`'syllabus_drafts', v_drafts, 'outline', v_outline);\nEND`, `'syllabus_drafts', v_drafts);\nEND`],
  ];
  for (const [a, b] of steps) u = u === null ? null : once(u, a, b);
  if (u !== r) p.push('merge: not the pre-153 definition + only the 153 edits');
  return p;
}

function mergeRuleProblems(mig) {
  const p = [];
  const m = fnBlock(mig, 'fn_taxonomy_merge_nodes') || '';
  const s = m.indexOf(OUTLINE_BLOCK_START);
  const e = m.indexOf('    -- 0. syllabi (CA-2)');
  const blk = s > 0 && e > s ? m.slice(s, e) : '';
  if (!(s > 0 && e > s && e < m.indexOf('    -- 1. retire the source'))) p.push('outline block not before step 0 / the retire');
  if (!/IF v_tgt_outline\.node_id IS NOT NULL AND v_tgt_outline\.items IS DISTINCT FROM v_src_outline\.items THEN\n\s+RAISE EXCEPTION 'TAXONOMY_RULE: merge blocked: "%" \(%\) and "%" \(%\) have different master outlines\. Make them the same first: set the outline you want on both nodes in the master tree, or clear the outline of "%" \(the source\), then retry the merge\.',\n\s+v_src\.name, v_src\.hierarchy_path, v_tgt\.name, v_tgt\.hierarchy_path, v_src\.name\n\s+USING ERRCODE = 'P0001';/.test(blk)) p.push('different outlines → P0001 naming both + how to resolve');
  if (!blk.includes('PERFORM public.fn_taxonomy_outline_set(p_target_id, v_src_outline.items, v_src_outline.source, p_actor_id, p_actor_email);')) p.push('move via fn_taxonomy_outline_set (source kept)');
  if (!blk.includes('PERFORM public.fn_taxonomy_outline_set(p_source_id, NULL, v_src_outline.source, p_actor_id, p_actor_email);')) p.push('clear via fn_taxonomy_outline_set');
  if (/\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+public\.taxonomy_node_outlines/i.test(m)) p.push('a direct write to taxonomy_node_outlines');
  if (!/'public\.taxonomy_node_aliases'::regclass,\n\s+'public\.taxonomy_node_outlines'::regclass\)/.test(m)) p.push('step 5 still re-points outlines');
  return p;
}

// ------------------------------------------------------------------ O-1 … O-3
check('O-1 migration shape: preflight (152, 138, not applied, 3 md5s); no transaction control; one SECURITY DEFINER (create_draft); the guard refuses added / changed outlines (22023), invoker, search_path \'\', revoked; trigger BEFORE INSERT OR UPDATE OF metadata', shapeProblems(MIG).length === 0, shapeProblems(MIG).join(' | '));
check('O-2 the re-created functions = the pre-153 definitions + ONLY the intended edits (strip ×2; merge: outline block, step-5 exclusion, audit + result key)', editProblems(MIG, RB).length === 0, editProblems(MIG, RB).join(' | '));
check('O-3 merge outline rules: before step 0 and the retire; different → P0001 naming both + how to resolve; move / clear only through fn_taxonomy_outline_set; step 5 excludes the outline table', mergeRuleProblems(MIG).length === 0, mergeRuleProblems(MIG).join(' | '));

// ------------------------------------------------------------------ O-4 rollback
{
  const code = RB.replace(/--[^\n]*/g, '');
  const ok = /^-- ROLLBACK-CHAIN: run first: none$/m.test(RB) && /DROP TRIGGER IF EXISTS trg_guard_exam_syllabus_nodes_no_outlines ON public\.exam_syllabus_nodes;/.test(RB)
    && /DROP FUNCTION IF EXISTS public\.fn_guard_exam_syllabus_nodes_no_outlines\(\);/.test(RB)
    && ['fn_syllabus_create_draft', 'fn_syllabus__repointed_draft', 'fn_taxonomy_merge_nodes'].every((n) => fnBlock(RB, n))
    && !/'outlines'/.test(fnBlock(RB, 'fn_syllabus_create_draft') + fnBlock(RB, 'fn_syllabus__repointed_draft')) && !/taxonomy_node_outlines/.test(fnBlock(RB, 'fn_taxonomy_merge_nodes'))
    && !/^\s*(BEGIN|COMMIT)\s*;/im.test(code);
  check('O-4 rollback 153: chain line "none"; drops the trigger + function; restores the 3 pre-153 definitions (no strip, no outline block); no transaction control', ok);
}

// ------------------------------------------------------------------ O-5 editor-state
{
  const es = read('lib/syllabus/editor-state.ts');
  const ty = read('types/syllabus.ts');
  const ok = /legacy_outline_lines: number \}/.test(es) && /LEGACY COPY \(SINGLE-SOURCE, 153/.test(es) && /legacy_outline_lines: lines \}/.test(es) && !/\boutline_lines\b/.test(es.replace(/legacy_outline_lines/g, ''))
    && /legacy_outline_lines\?: number;/.test(ty) && /a LEGACY COPY since SINGLE-SOURCE/.test(ty) && !/\boutline_lines\?/.test(ty.replace(/legacy_outline_lines/g, ''));
  const shown = ['components', 'app'].some((d) => {
    const walk = (p) => fs.readdirSync(p, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? walk(path.join(p, x.name)) : /\.tsx?$/.test(x.name) ? [path.join(p, x.name)] : []));
    return walk(path.join(ROOT, d)).some((f) => /outline_lines/.test(fs.readFileSync(f, 'utf8')));
  });
  check('O-5 editor-state: the unit outline count is labelled a LEGACY COPY (legacy_outline_lines) in code; no component or page shows it', ok && !shown);
}

// ------------------------------------------------------------------ O-6 gates
{
  const live = read('scripts/live/test_single_source.cjs');
  const pre = live.match(/const PRE_MD5 = \{ create_draft: '([0-9a-f]{32})', repointed: '([0-9a-f]{32})', merge: '([0-9a-f]{32})' \};/);
  const post = live.match(/const POST_MD5 = \{ create_draft: '([0-9a-f]{32})', repointed: '([0-9a-f]{32})', merge: '([0-9a-f]{32})' \};/);
  const ia = read('scripts/live/test_intake_assist1.cjs');
  const ci = read('.github/workflows/ci-gates.yml');
  const caps = JSON.parse(read('scripts/ci/live-gate-caps.json')).gates;
  const canon = read('scripts/ci/test_ci_scripts.cjs');
  const ok = pre && pre[1] === PRE_MD5.create_draft && pre[2] === PRE_MD5.repointed && pre[3] === PRE_MD5.merge
    && post && new Set([post[1], post[2], post[3], ...Object.values(PRE_MD5)]).size === 6
    && /const SS153 = g153\.n > 0;/.test(ia) && /refused\.code === '22023' && \/SYLLABUS_OUTLINE_SINGLE_SOURCE\//.test(ia)
    && /"\$Q SINGLE-SOURCE-LIVE -- node scripts\/live\/test_single_source\.cjs" \\\n/.test(ci) && /q SINGLE-SOURCE node scripts\/test_single_source\.cjs \|\| fail=1/.test(ci)
    && caps['SINGLE-SOURCE-LIVE'] && /'SINGLE-SOURCE-LIVE'/.test(canon);
  check('O-6 gates: SINGLE-SOURCE-LIVE pins PRE md5 = the preflight and 3 real POST md5s; INTAKE-ASSIST-1-LIVE has the post-153 branch; registered (offline list, db shard, caps, canon)', !!ok, JSON.stringify({ pre: !!pre, post: post && post.slice(1) }));
}

// ------------------------------------------------------------------ negative controls
{
  const muts = {
    'N-1 create_draft without the strip': [MIG.replace("metadata = r.metadata - 'outlines' WHERE id = v_new_id;", 'metadata = r.metadata WHERE id = v_new_id;'), editProblems],
    'N-2 a guard that lets outlines change': [MIG.replace("OR (NEW.metadata -> 'outlines') IS DISTINCT FROM (OLD.metadata -> 'outlines')) THEN", ') THEN'), shapeProblems],
    'N-3 a merge without the P0001': [MIG.replace("                USING ERRCODE = 'P0001';\n        END IF;\n        IF v_tgt_outline.node_id IS NULL THEN", "                USING ERRCODE = 'P0002';\n        END IF;\n        IF v_tgt_outline.node_id IS NULL THEN"), mergeRuleProblems],
    'N-4 a merge whose step 5 still re-points outlines': [MIG.replace(",\n                                  'public.taxonomy_node_outlines'::regclass)", ')'), mergeRuleProblems],
    'N-5 an extra edit in the merge': [MIG.replace("RAISE EXCEPTION 'TAXONOMY_RULE: choose two different nodes';", "RAISE EXCEPTION 'TAXONOMY_RULE: pick two nodes';"), (m) => editProblems(m, RB)],
  };
  for (const [name, [m, fn]] of Object.entries(muts)) {
    const probs = fn === editProblems ? editProblems(m, RB) : fn(m);
    check(`${name}: the mutation applies and FAILS`, m !== MIG && probs.length > 0, probs.join(' | '));
  }
}

console.log(`\nSINGLE-SOURCE: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
