#!/usr/bin/env node
/**
 * SYLLABUS-ALIAS-GUARD (migration 162; 2026-12-08) — offline gate (no network, no DB): static checks of the SQL.
 * An alias never repeats the name of an active, non-internal topic / subtopic (any scope), and such a name never repeats
 * an alias of another node; the master-intake publish skips (and counts) a colliding alias instead of failing.
 *   S-1 the one rule fn_taxonomy_alias_name_conflict: active, non-internal TOPIC / SUBTOPIC, name or Hindi name
 *       (normalized), the own node excluded; INVOKER, search_path pinned, service_role only
 *   S-2 the guard clause: fn_guard_taxonomy_node_alias = the 115 body + exactly the 162 block (global lock, the rule,
 *       TAXONOMY_RULE … ALIAS_NAME_COLLISION, SQLSTATE 23514), before the scope check
 *   S-3 the reverse guard: fn_guard_master_tree = the 115 body + the 162 block (create / rename / reactivation / leaving
 *       is_internal / level change; an alias of ANOTHER node; NAME_ALIAS_COLLISION, 23514); the global lock first
 *   S-4 the pre-check: DO $alias_precheck$ raises SYLLABUS_ALIAS_GUARD_PRECHECK on any colliding alias; it runs after
 *       the rule exists and before any guard is re-created
 *   S-5 the publish: fn_syllabus_map_import = the 139 body + exactly 3 edits (v_skipped, the skip before
 *       fn_taxonomy_add_alias, aliases_skipped in the result); CREATE OR REPLACE
 *   S-6 no SECURITY DEFINER anywhere in 162 (the SECDEF count is unchanged); preflight (122 + 139 applied, 162 not)
 *   R-1 the rollback restores the 115 / 139 texts byte-exactly, drops the rule, carries a ROLLBACK-CHAIN line and no 162
 *       marker
 *   G-1 registered in the CI offline list; G-2 SYLLABUS-ALIAS-GUARD-LIVE in the db shard, live-gate-caps and the
 *       nightly CANON list; the live gate covers AG-1 … AG-6 + its negative controls
 * Negative controls (each must make its check FAIL): N-1 guard clause removed → S-2; N-2 reverse block removed → S-3;
 *   N-3 the skip removed → S-5; N-4 pre-check removed → S-4; N-5 the rule without NOT is_internal → S-1; N-6 rollback
 *   without the 139 restore → R-1; N-7 a SECURITY DEFINER added → S-6; N-8 aliases_skipped missing → S-5.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const F = {
  mig: 'supabase/migrations/20261208000162_syllabus_alias_guard.sql',
  rb: 'docs/database/rollback/162_rollback.sql',
  m115: 'supabase/migrations/20261027000115_ca1_master_tree.sql',
  m139: 'supabase/migrations/20261115000139_syllabus_map_b2.sql',
  ci: '.github/workflows/ci-gates.yml',
  caps: 'scripts/ci/live-gate-caps.json',
  ciTest: 'scripts/ci/test_ci_scripts.cjs',
  live: 'scripts/live/test_syllabus_alias_guard_live.cjs',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));

let passed = 0;
let failed = 0;
const lines = [];
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  lines.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 600)}`}`);
};
const brk = (src, from, to) => { if (!src.includes(from)) throw new Error(`negative control did not change the source: ${from.slice(0, 80)}`); return src.replace(from, () => to); };
/** one function's text: from its CREATE line to the closing $fn$; (null when absent) */
const fnText = (src, head) => {
  const i = src.indexOf(head);
  if (i < 0) return null;
  const j = src.indexOf('\n$fn$;\n', i);
  return j < 0 ? null : src.slice(i, j + '\n$fn$;\n'.length);
};
const count = (s, sub) => s.split(sub).length - 1;
const R = (ok, detail = '') => ({ ok, detail });

const H_ALIAS = 'CREATE OR REPLACE FUNCTION public.fn_guard_taxonomy_node_alias()';
const H_TREE = 'CREATE OR REPLACE FUNCTION public.fn_guard_master_tree()';
const H_IMP = 'CREATE OR REPLACE FUNCTION public.fn_syllabus_map_import(';
const H_IMP_139 = 'CREATE FUNCTION public.fn_syllabus_map_import(';
const H_RULE = 'CREATE FUNCTION public.fn_taxonomy_alias_name_conflict(p_normalized text, p_exclude_node uuid)';
const A115 = fnText(SRC.m115, H_ALIAS);
const T115 = fnText(SRC.m115, H_TREE);
const I139 = fnText(SRC.m139, H_IMP_139).replace(H_IMP_139, H_IMP);

// the exact 162 blocks (the gate removes them and compares the rest with the 115 / 139 texts byte for byte)
const ALIAS_BLOCK = `    -- SYLLABUS-ALIAS-GUARD (162): an alias never repeats the name (or Hindi name) of ANY active, non-internal topic or
    -- subtopic, in any scope (a topic's alias equal to its own subtopic's name made the exam-map matcher ambiguous).
    -- The global lock is taken before any scope lock (same order in fn_guard_master_tree).
    PERFORM pg_advisory_xact_lock(hashtextextended('taxonomy-alias-names', 0));
    v_conflict := public.fn_taxonomy_alias_name_conflict(NEW.normalized_alias, v_node.id);
    IF v_conflict IS NOT NULL THEN
        RAISE EXCEPTION 'TAXONOMY_RULE: alias "%" equals the name of % (ALIAS_NAME_COLLISION: an alias may not repeat a topic or subtopic name)', NEW.alias, v_conflict
            USING ERRCODE = '23514';
    END IF;
`;
const TREE_DECL = '    v_alias_check   boolean;\n';
const TREE_BLOCK_START = '\n    -- SYLLABUS-ALIAS-GUARD (162): an active, non-internal topic / subtopic name';
const TREE_BLOCK_END = '            END IF;\n        END LOOP;\n    END IF;\n\n    IF v_name_check THEN';
const IMP_DECL = '    v_skipped   integer := 0;\n';
const IMP_SKIP = `                -- SYLLABUS-ALIAS-GUARD (162): an alias that repeats an active topic / subtopic name is skipped (counted), not added
                IF public.fn_taxonomy_alias_name_conflict(public.fn_taxonomy_normalize(v_alias), it.decision_node_id) IS NOT NULL THEN
                    v_skipped := v_skipped + 1;
                    CONTINUE;
                END IF;
`;
const IMP_RES = "'aliases_skipped', v_skipped, ";

function s1(mig) {
  const f = fnText(mig, H_RULE);
  if (!f) return R(false, 'fn_taxonomy_alias_name_conflict missing');
  const bad = [];
  if (!/WHERE n\.is_active AND NOT n\.is_internal AND n\.node_type IN \('TOPIC', 'SUBTOPIC'\)/.test(f)) bad.push('scope (active, non-internal, TOPIC / SUBTOPIC)');
  if (!/n\.id IS DISTINCT FROM p_exclude_node/.test(f)) bad.push('own node not excluded');
  if (!/public\.fn_taxonomy_normalize\(n\.name\) = p_normalized/.test(f) || !/public\.fn_taxonomy_normalize\(n\.name_hi\) = p_normalized/.test(f)) bad.push('name / Hindi name not both compared');
  if (/SECURITY DEFINER/.test(f) || !/SET search_path = public, pg_temp/.test(f) || !/\bSTABLE\b/.test(f)) bad.push('not STABLE INVOKER with a pinned search_path');
  if (!mig.includes('REVOKE ALL ON FUNCTION public.fn_taxonomy_alias_name_conflict(text, uuid) FROM PUBLIC, anon, authenticated;')
      || !mig.includes('GRANT EXECUTE ON FUNCTION public.fn_taxonomy_alias_name_conflict(text, uuid) TO service_role;')) bad.push('grants');
  return R(bad.length === 0, bad.join('; '));
}
function s2(mig) {
  const f = fnText(mig, H_ALIAS);
  if (!f) return R(false, 'alias guard not re-created');
  if (count(f, ALIAS_BLOCK) !== 1) return R(false, 'the 162 guard clause is not present exactly once');
  const scope = f.indexOf('PERFORM public.fn_taxonomy_lock_scope(v_node.parent_id);');
  if (!(f.indexOf(ALIAS_BLOCK) < scope)) return R(false, 'the global rule must run before the scope lock');
  if (f.replace(ALIAS_BLOCK, '') !== A115) return R(false, 'the rest of fn_guard_taxonomy_node_alias differs from 115');
  return R(true);
}
function s3(mig) {
  const f = fnText(mig, H_TREE);
  if (!f) return R(false, 'tree guard not re-created');
  const a = f.indexOf(TREE_BLOCK_START);
  const b = f.indexOf(TREE_BLOCK_END);
  if (a < 0 || b < 0 || count(f, TREE_DECL) !== 1) return R(false, 'the 162 reverse block is missing');
  const block = f.slice(a, b + TREE_BLOCK_END.length - '\n    IF v_name_check THEN'.length);
  const bad = [];
  if (!/v_alias_check := NEW\.is_active AND NOT NEW\.is_internal AND NEW\.node_type IN \('TOPIC', 'SUBTOPIC'\)/.test(block)) bad.push('scope');
  for (const t of ["TG_OP = 'INSERT'", 'NEW.name IS DISTINCT FROM OLD.name', 'NEW.name_hi IS DISTINCT FROM OLD.name_hi', 'NOT OLD.is_active', 'OLD.is_internal', 'NEW.node_type IS DISTINCT FROM OLD.node_type']) {
    if (!block.includes(t)) bad.push(`trigger condition lacks ${t}`);
  }
  if (!/a\.node_id <> NEW\.id AND a\.normalized_alias = public\.fn_taxonomy_normalize\(v_value\)/.test(block)) bad.push('not "an alias of ANOTHER node"');
  if (!/NAME_ALIAS_COLLISION/.test(block) || !/USING ERRCODE = '23514'/.test(block)) bad.push('message / SQLSTATE');
  if (!(block.indexOf("pg_advisory_xact_lock(hashtextextended('taxonomy-alias-names', 0))") >= 0 && f.indexOf('taxonomy-alias-names') < f.indexOf('PERFORM public.fn_taxonomy_lock_scope(NEW.parent_id);'))) bad.push('global lock not before the scope lock');
  const f2 = f.replace(TREE_DECL, '');
  const a2 = f2.indexOf(TREE_BLOCK_START);
  const e2 = f2.indexOf(TREE_BLOCK_END) + TREE_BLOCK_END.length - '    IF v_name_check THEN'.length;
  if (f2.slice(0, a2) + f2.slice(e2) !== T115) bad.push('the rest of fn_guard_master_tree differs from 115');
  return R(bad.length === 0, bad.join('; '));
}
function s4(mig) {
  const m = mig.match(/DO \$alias_precheck\$\n[\s\S]*?\n\$alias_precheck\$;\n/);
  if (!m) return R(false, 'pre-check DO block missing');
  const d = m[0];
  const bad = [];
  if (!/FROM public\.taxonomy_node_aliases a JOIN public\.canonical_taxonomy_nodes n ON n\.id = a\.node_id/.test(d)
      || !/WHERE public\.fn_taxonomy_alias_name_conflict\(a\.normalized_alias, a\.node_id\) IS NOT NULL/.test(d)) bad.push('does not test every alias with the rule');
  if (!/IF v_n > 0 THEN\n\s+RAISE EXCEPTION 'SYLLABUS_ALIAS_GUARD_PRECHECK:/.test(d)) bad.push('does not raise');
  const at = mig.indexOf(d);
  if (!(mig.indexOf(H_RULE) < at && at < mig.indexOf(H_ALIAS) && at < mig.indexOf(H_TREE) && at < mig.indexOf(H_IMP))) bad.push('order: rule → pre-check → functions');
  return R(bad.length === 0, bad.join('; '));
}
function s5(mig) {
  const f = fnText(mig, H_IMP);
  if (!f) return R(false, 'fn_syllabus_map_import not re-created (CREATE OR REPLACE)');
  const bad = [];
  if (count(f, IMP_DECL) !== 1) bad.push('v_skipped not declared');
  if (count(f, IMP_SKIP) !== 1) bad.push('the skip is missing');
  else if (!(f.indexOf(IMP_SKIP) < f.indexOf('PERFORM public.fn_taxonomy_add_alias(it.decision_node_id'))) bad.push('the skip must come before fn_taxonomy_add_alias');
  if (count(f, IMP_RES) !== 1 || !/'aliases_added', v_aliases, 'aliases_skipped', v_skipped, 'hindi_names_added', v_hi\)/.test(f)) bad.push('aliases_skipped not in the result');
  if (/SECURITY DEFINER/.test(f) || !/SET search_path = ''/.test(f)) bad.push('139 config changed');
  if (!bad.length && f.replace(IMP_DECL, '').replace(IMP_SKIP, '').replace(IMP_RES, '') !== I139) bad.push('the rest differs from the 139 definition');
  return R(bad.length === 0, bad.join('; '));
}
function s6(mig) {
  const bad = [];
  if (/SECURITY\s+DEFINER/i.test(mig.replace(/--[^\n]*/g, ''))) bad.push('SECURITY DEFINER in 162');
  if (!/filename = '20261028000122_ca7_launch_notes_internal\.sql' AND status = 'APPLIED'/.test(mig)
      || !/filename = '20261115000139_syllabus_map_b2\.sql' AND status = 'APPLIED'/.test(mig)
      || !/to_regprocedure\('public\.fn_taxonomy_alias_name_conflict\(text,uuid\)'\) IS NOT NULL THEN\n\s+RAISE EXCEPTION 'SYLLABUS_ALIAS_GUARD_162_PREFLIGHT: 162 is already applied'/.test(mig)) bad.push('preflight');
  if (/^\s*(BEGIN|COMMIT)\s*;/im.test(mig)) bad.push('transaction control');
  const others = fs.readdirSync(path.join(ROOT, 'supabase/migrations')).filter((x) => /^\d{8}000162_/.test(x));
  if (others.length !== 1) bad.push(`migration number 162 used ${others.length} times`);
  return R(bad.length === 0, bad.join('; '));
}
function r1(rb) {
  const bad = [];
  if (fnText(rb, H_ALIAS) !== A115) bad.push('alias guard not the 115 text');
  if (fnText(rb, H_TREE) !== T115) bad.push('tree guard not the 115 text');
  if (fnText(rb, H_IMP) !== I139) bad.push('import not the 139 text');
  if (!/^DROP FUNCTION IF EXISTS public\.fn_taxonomy_alias_name_conflict\(text, uuid\);$/m.test(rb)) bad.push('the rule is not dropped');
  if (rb.indexOf('DROP FUNCTION IF EXISTS public.fn_taxonomy_alias_name_conflict') < rb.lastIndexOf('$fn$;')) bad.push('the rule is dropped before its callers are restored');
  if ((rb.match(/^-- ROLLBACK-CHAIN: run first: .*$/gm) || []).length !== 1) bad.push('ROLLBACK-CHAIN line');
  const code = rb.replace(/--[^\n]*/g, '');
  if (/ALIAS_NAME_COLLISION|NAME_ALIAS_COLLISION|aliases_skipped|fn_taxonomy_alias_name_conflict\(/.test(code.replace(/DROP FUNCTION IF EXISTS public\.fn_taxonomy_alias_name_conflict\(text, uuid\);/, ''))) bad.push('a 162 marker left in the restored code');
  if (/^\s*(BEGIN|COMMIT)\s*;/im.test(rb)) bad.push('transaction control');
  return R(bad.length === 0, bad.join('; '));
}

try {
  if (!A115 || !T115 || !I139) throw new Error('the 115 / 139 source definitions were not found');
  let r;
  r = s1(SRC.mig); check('S-1 the one rule fn_taxonomy_alias_name_conflict: active, non-internal TOPIC / SUBTOPIC, name + Hindi name, own node excluded; INVOKER, pinned, service_role only', r.ok, r.detail);
  r = s2(SRC.mig); check('S-2 alias guard = 115 + the 162 clause (global lock, the rule, ALIAS_NAME_COLLISION / 23514) before the scope check', r.ok, r.detail);
  r = s3(SRC.mig); check('S-3 tree guard = 115 + the reverse block (create / rename / reactivation / internal / level; another node\'s alias; NAME_ALIAS_COLLISION / 23514; global lock first)', r.ok, r.detail);
  r = s4(SRC.mig); check('S-4 pre-check DO $alias_precheck$: every alias tested with the rule, raises SYLLABUS_ALIAS_GUARD_PRECHECK; rule → pre-check → functions', r.ok, r.detail);
  r = s5(SRC.mig); check('S-5 publish = 139 + v_skipped + the skip before fn_taxonomy_add_alias + aliases_skipped in the result (nothing else changed)', r.ok, r.detail);
  r = s6(SRC.mig); check('S-6 no SECURITY DEFINER in 162; preflight 122 + 139 applied, 162 not; no BEGIN / COMMIT; number 162 used once', r.ok, r.detail);
  r = r1(SRC.rb); check('R-1 rollback restores the 115 / 139 texts byte-exactly, then drops the rule; one ROLLBACK-CHAIN line; no 162 marker', r.ok, r.detail);
  check('G-1 registered in the CI offline list', /q SYLLABUS-ALIAS-GUARD node scripts\/test_syllabus_alias_guard\.cjs \|\| fail=1/.test(SRC.ci));
  {
    const caps = JSON.parse(SRC.caps).gates['SYLLABUS-ALIAS-GUARD-LIVE'];
    const inDb = /"\$Q SYLLABUS-ALIAS-GUARD-LIVE -- node scripts\/live\/test_syllabus_alias_guard_live\.cjs"/.test(SRC.ci);
    const canon = /'SYLLABUS-ALIAS-GUARD-LIVE'/.test(SRC.ciTest);
    const ag = ['AG-1', 'AG-2', 'AG-3', 'AG-4', 'AG-5', 'AG-6', 'AN-1', 'AN-2', 'AN-3'].filter((x) => !new RegExp(`['\`]${x}[a-z]? `).test(SRC.live));
    check('G-2 SYLLABUS-ALIAS-GUARD-LIVE: db shard + caps entry + nightly CANON; the gate covers AG-1 … AG-6 and AN-1 … AN-3', inDb && !!caps && caps.cap >= 120 && canon && ag.length === 0 && /require\('\.\.\/db\/safe-net\.cjs'\)/.test(SRC.live) && /withLiveTransaction/.test(SRC.live),
      JSON.stringify({ inDb, caps, canon, missing: ag }));
  }

  // ---------- negative controls ----------
  const nc = (name, r) => check(`${name} (must fail)`, !r.ok, 'the broken copy still passed');
  nc('N-1 guard clause removed → S-2', s2(brk(SRC.mig, ALIAS_BLOCK, '')));
  {
    const f = fnText(SRC.mig, H_TREE);
    const a = f.indexOf(TREE_BLOCK_START);
    const b = f.indexOf(TREE_BLOCK_END) + TREE_BLOCK_END.length - '    IF v_name_check THEN'.length;
    nc('N-2 reverse block removed → S-3', s3(brk(SRC.mig, f, f.slice(0, a) + f.slice(b))));
  }
  nc('N-3 the skip removed → S-5', s5(brk(SRC.mig, IMP_SKIP, '')));
  nc('N-4 pre-check removed → S-4', s4(SRC.mig.replace(/DO \$alias_precheck\$\n[\s\S]*?\n\$alias_precheck\$;\n/, '')));
  nc('N-5 the rule without NOT is_internal → S-1', s1(brk(SRC.mig, 'WHERE n.is_active AND NOT n.is_internal AND', 'WHERE n.is_active AND')));
  nc('N-6 rollback without the 139 restore → R-1', r1(brk(SRC.rb, I139, '')));
  nc('N-7 a SECURITY DEFINER added → S-6', s6(brk(SRC.mig, 'LANGUAGE sql\nSTABLE\nSET search_path = public, pg_temp', 'LANGUAGE sql\nSTABLE SECURITY DEFINER\nSET search_path = public, pg_temp')));
  nc('N-8 aliases_skipped missing from the result → S-5', s5(brk(SRC.mig, IMP_RES, '')));
} catch (e) {
  check('SYLLABUS-ALIAS-GUARD ran', false, e.stack);
}

for (const l of lines) console.log(l);
console.log(`\nSYLLABUS-ALIAS-GUARD: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
