#!/usr/bin/env node
/**
 * EXAM-INTAKE-1 E1 (migration 154) — offline gate (no network, no DB). The database half is scripts/live/test_exam_intake_e1.cjs.
 *   O-1 migration shape: preflight (153 applied, not already applied, the helpers, the 3 live definitions by md5); no
 *       transaction control; the only SECURITY DEFINER is the re-created fn_exam_syllabus_read_model (pre-existing);
 *       every new function SET search_path = '' and revoked from PUBLIC / anon / authenticated, granted to service_role;
 *       the two guard triggers; contract 4 + outline checks; mapping position 1..10000; anon gets SELECT (position) only
 *   O-2 the 3 re-created functions = the rollback's pre-154 definitions + ONLY the intended edits (the line diff is pinned:
 *       course outline: exam order + explicit-only covered set; read model: the CONCEPT-children filter; outline_set:
 *       the EXAM_INTAKE source)
 *   O-3 owner rules in the code: rule 2 — the import maps subtopics explicitly (position 1..n), a topic only when it has
 *       none; the course covers mapped nodes + CONCEPT children only (no recursive descendants); outlines reach the master
 *       ONLY through fn_taxonomy_outline_set with source EXAM_INTAKE (never unit metadata, never a direct write); an older
 *       DRAFT is refused ("Archive it first"); the SUBJECT root is fixed; the v3 import cannot import a subject paste
 *   O-4 rollback: ROLLBACK-CHAIN line; refuses while 154 data exists; drops every new object; restores the 2 constraints and
 *       the 3 pre-154 definitions (md5 named); no transaction control
 *   O-5 gates: EXAM-INTAKE-E1-LIVE pins PRE md5 = the preflight and real POST md5s; CA5-COURSES-LIVE knows the explicit-only
 *       rule; registered (offline list, db shard, caps, canon)
 *   N-1…N-5 negative controls: a recursive (descendant) course; an import that maps the topic instead of its subtopics; a
 *       direct write to the outline table; a missing anon column grant; an extra edit in the read model — each FAILS
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const MIG = read('supabase/migrations/20261204000154_exam_intake_e1.sql');
const RB = read('docs/database/rollback/154_rollback.sql');

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const PRE_MD5 = { 'fn_exam_course_outline(uuid,uuid,text)': 'e66f97ba687e01ee77f5bd0cb9fd5ee3', 'fn_exam_syllabus_read_model(uuid,uuid)': '4ed74a4de2c88e615796e1e1cf369cc0', 'fn_taxonomy_outline_set(uuid,text[],text,uuid,text)': '1de3c8cc3369746536c389d417e2243d' };
/** md5 of the "-removed / +added" line diff (pre-154 → 154) and its line counts — reviewed 2026-12-04 */
const DIFF = {
  fn_exam_course_outline: ['a4231bb7233862a1f72d71233ea7b050', 12, 19],
  fn_exam_syllabus_read_model: ['87aafabf7acc17ebceead01846f46459', 1, 6],
  fn_taxonomy_outline_set: ['88a2d2c24f7dfa64a95e3c88536abc30', 1, 1],
};
const NEW_FNS = [
  ['fn_syllabus_exam_draft_open', 'uuid, uuid, text, jsonb, uuid, text'],
  ['fn_syllabus_exam_intake_create', 'uuid, uuid, uuid, jsonb, jsonb, uuid, text'],
  ['fn_taxonomy_node_used_by', 'uuid'],
  ['fn_syllabus_exam_intake_summary', 'uuid'],
  ['fn_syllabus_exam_intake_set_outline_action', 'uuid, text, uuid, text'],
  ['fn_syllabus_exam_intake_import', 'uuid, uuid, text'],
];

/** a CREATE [OR REPLACE] FUNCTION public.<name>( block through its closing dollar tag */
const fnBlock = (text, name, replace = true) => {
  const i = text.indexOf(`CREATE ${replace ? 'OR REPLACE ' : ''}FUNCTION public.${name}(`);
  if (i < 0) return null;
  const a = text.indexOf('AS $', i);
  const tag = text.slice(a + 3, text.indexOf('\n', a)).trim();
  const j = text.indexOf(`${tag};`, a + 3 + tag.length);
  return j < 0 ? null : text.slice(i, j + tag.length + 1);
};
const lineDiff = (pre, post) => {
  const a = pre.split('\n');
  const b = post.split('\n');
  const sa = new Set(a);
  const sb = new Set(b);
  const minus = a.filter((l) => !sb.has(l));
  const plus = b.filter((l) => !sa.has(l));
  return { md5: crypto.createHash('md5').update([...minus.map((l) => '-' + l), ...plus.map((l) => '+' + l)].join('\n')).digest('hex'), minus: minus.length, plus: plus.length };
};

function shapeProblems(mig) {
  const p = [];
  if (!/filename = '20261203000153_single_source_outlines\.sql' AND status = 'APPLIED'\) THEN\n\s+RAISE EXCEPTION 'EXAM_INTAKE_E1_PREFLIGHT: 153 is not applied'/.test(mig)) p.push('preflight 153');
  if (!/RAISE EXCEPTION 'EXAM_INTAKE_E1_PREFLIGHT: 154 is already applied'/.test(mig)) p.push('preflight not applied');
  for (const [sig, m] of Object.entries(PRE_MD5)) if (!mig.includes(`md5(pg_get_functiondef('public.${sig}'::regprocedure)) <> '${m}'`)) p.push(`preflight md5 ${sig}`);
  const code = mig.replace(/--[^\n]*/g, '');
  if (/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im.test(code) || /\b(START\s+TRANSACTION|SAVEPOINT)\b/i.test(code)) p.push('transaction control');
  const defs = code.match(/SECURITY DEFINER/g) || [];
  if (defs.length !== 1 || !/FUNCTION public\.fn_exam_syllabus_read_model\([^)]*\)\n RETURNS jsonb\n LANGUAGE plpgsql\n STABLE SECURITY DEFINER/.test(code)) p.push(`SECURITY DEFINER: ${defs.length} (only the re-created read model)`);
  for (const [n, args] of NEW_FNS) {
    const b = fnBlock(mig, n, false) || '';
    if (!/\nSET search_path = ''\n/.test(b)) p.push(`${n}: search_path ''`);
    if (!mig.includes(`REVOKE ALL ON FUNCTION public.${n}(${args}) FROM PUBLIC, anon, authenticated;`)) p.push(`${n}: revoke`);
    if (!mig.includes(`GRANT EXECUTE ON FUNCTION public.${n}(${args}) TO service_role;`)) p.push(`${n}: service_role grant`);
    if (new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${n}\\([^)]*\\) TO (anon|authenticated|PUBLIC)`).test(mig)) p.push(`${n}: client grant`);
  }
  for (const g of ['fn_guard_exam_intake_items', 'fn_guard_exam_intake_sessions']) {
    if (!(fnBlock(mig, g, false) || '').includes("\nSET search_path = ''\n") || !mig.includes(`REVOKE ALL ON FUNCTION public.${g}() FROM PUBLIC, anon, authenticated;`)) p.push(`${g}: search_path / revoke`);
  }
  if (!/CREATE TRIGGER trg_guard_exam_intake_items\n    BEFORE UPDATE OF decision, decision_node_id ON public\.syllabus_intake_items\n    FOR EACH ROW EXECUTE FUNCTION public\.fn_guard_exam_intake_items\(\);/.test(mig)) p.push('items trigger');
  if (!/CREATE TRIGGER trg_guard_exam_intake_sessions\n    BEFORE UPDATE OF status ON public\.syllabus_intake_sessions\n    FOR EACH ROW EXECUTE FUNCTION public\.fn_guard_exam_intake_sessions\(\);/.test(mig)) p.push('sessions trigger');
  if (!/OR \(contract_version = 4 AND based_on IS NOT NULL AND subject_node_id IS NOT NULL\)\);/.test(mig)) p.push('contract 4 check');
  if (!/ADD COLUMN outline text\[\] CHECK \(outline IS NULL OR public\.fn_outline_lines_valid\(outline\)\)/.test(mig)) p.push('item outline check');
  if (!/ADD COLUMN position integer CHECK \(position IS NULL OR position BETWEEN 1 AND 10000\);/.test(mig)) p.push('mapping position check');
  if (!/\nGRANT SELECT \(position\) ON public\.exam_syllabus_canonical_mappings TO anon;\n/.test(mig) || /GRANT SELECT ON (TABLE )?public\.exam_syllabus_canonical_mappings TO anon/i.test(mig)) p.push('anon column grant (position only)');
  if (!/CHECK \(source IN \('MASTER_INTAKE', 'MIGRATED_FROM_EXAM', 'OWNER', 'EXAM_INTAKE'\)\);/.test(mig)) p.push('outline source check');
  return p;
}

function editProblems(mig, rb) {
  const p = [];
  for (const [n, [m, minus, plus]] of Object.entries(DIFF)) {
    const a = fnBlock(rb, n);
    const b = fnBlock(mig, n);
    if (!a || !b) { p.push(`${n}: block missing`); continue; }
    const d = lineDiff(a, b);
    if (d.md5 !== m || d.minus !== minus || d.plus !== plus) p.push(`${n}: diff ${d.md5} −${d.minus} +${d.plus} (pinned ${m} −${minus} +${plus})`);
  }
  return p;
}

function ruleProblems(mig) {
  const p = [];
  const imp = fnBlock(mig, 'fn_syllabus_exam_intake_import', false) || '';
  if (!/FOR rs IN SELECT \* FROM public\.syllabus_intake_items WHERE parent_item_id = rt\.id AND decision <> 'IGNORE' ORDER BY position, item_key LOOP\n\s+v_pos := v_pos \+ 1;\n\s+INSERT INTO public\.exam_syllabus_canonical_mappings[\s\S]{0,300}VALUES \(v_uid, rs\.decision_node_id,[\s\S]{0,200}'EXAM_INTAKE',\n\s+p_actor_id, now\(\), v_pos\);/.test(imp)) p.push('import: subtopics mapped explicitly with position');
  if (!/IF v_pos = 0 THEN\n\s+INSERT INTO public\.exam_syllabus_canonical_mappings[\s\S]{0,300}VALUES \(v_uid, rt\.decision_node_id,/.test(imp)) p.push('import: the topic itself only when it has no subtopics');
  if ((imp.match(/fn_taxonomy_outline_set\(r\.decision_node_id, r\.outline, 'EXAM_INTAKE', p_actor_id, p_actor_email\)/g) || []).length !== 2) p.push('import: outlines only via fn_taxonomy_outline_set (EXAM_INTAKE), set + replace');
  // the one writer of the outline table is fn_taxonomy_outline_set itself (re-created for the EXAM_INTAKE source)
  if (/\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+public\.taxonomy_node_outlines/i.test(mig.replace(fnBlock(mig, 'fn_taxonomy_outline_set') || '\u0000', ''))) p.push('a direct write to taxonomy_node_outlines');
  if (/'outlines'/.test(imp)) p.push('import touches unit metadata outlines');
  const co = fnBlock(mig, 'fn_exam_course_outline') || '';
  // (the pre-existing WITH RECURSIVE keyword stays; what matters is that covered no longer walks its own rows)
  if (/JOIN covered cv ON c\.parent_id = cv\.id/.test(co) || /\bcv\.depth\b/.test(co)) p.push('course: still recursive (descendants)');
  if (!/FROM public\.canonical_taxonomy_nodes c JOIN mapped m ON c\.parent_id = m\.node_id\n\s+WHERE c\.is_active AND c\.node_type = 'CONCEPT'\)/.test(co)) p.push('course: CONCEPT children only');
  const rm = fnBlock(mig, 'fn_exam_syllabus_read_model') || '';
  if (!/WHERE s\.node_id IN \(SELECT m\.node_id FROM m\n\s+UNION\n\s+SELECT c\.id FROM public\.canonical_taxonomy_nodes c JOIN m ON c\.parent_id = m\.node_id\n\s+WHERE c\.is_active AND c\.node_type = 'CONCEPT'\)\) x/.test(rm)) p.push('read model: explicit-only filter');
  const open = fnBlock(mig, 'fn_syllabus_exam_draft_open', false) || '';
  if (!/IF v_open\.metadata \? 'exam_intake' THEN[\s\S]{0,400}RAISE EXCEPTION 'EXAM_INTAKE: an older DRAFT \(version %\) is open for this exam \/ cycle \/ tier\. Archive it first/.test(open)) p.push('draft_open: an older DRAFT refused');
  if (!/IF OLD\.level = 'SUBJECT' AND \(NEW\.decision IS DISTINCT FROM OLD\.decision OR NEW\.decision_node_id IS DISTINCT FROM OLD\.decision_node_id\)/.test(mig)) p.push('subject fixed');
  if (!/IF OLD\.contract_version = 4 AND NEW\.status = 'IMPORTED'[\s\S]{0,300}v\.metadata \? 'exam_intake'/.test(mig)) p.push('sessions guard');
  return p;
}

// ------------------------------------------------------------------ O-1 … O-3
check('O-1 migration shape: preflight (153, not applied, 3 md5s); no transaction control; the only SECURITY DEFINER is the re-created read model; new functions search_path \'\' + service_role only; 2 guard triggers; contract 4 / outline / position checks; anon SELECT (position) only',
  shapeProblems(MIG).length === 0, shapeProblems(MIG).join(' | '));
check('O-2 the 3 re-created functions = the pre-154 definitions + ONLY the reviewed edits (line diff pinned)', editProblems(MIG, RB).length === 0, editProblems(MIG, RB).join(' | '));
check('O-3 owner rules: explicit subtopic mappings with position, the topic only without subtopics; course + read model = mapped + CONCEPT children; outlines only via fn_taxonomy_outline_set (EXAM_INTAKE); older DRAFT refused; SUBJECT fixed; v3 import guarded',
  ruleProblems(MIG).length === 0, ruleProblems(MIG).join(' | '));

// ------------------------------------------------------------------ O-4 rollback
{
  const code = RB.replace(/--[^\n]*/g, '');
  const p = [];
  if (!/^-- ROLLBACK-CHAIN: run first: none$/m.test(RB)) p.push('chain line');
  for (const re of [/WHERE contract_version = 4\) THEN\n\s+RAISE EXCEPTION 'ROLLBACK_154/, /WHERE source = 'EXAM_INTAKE'\) THEN\n\s+RAISE EXCEPTION 'ROLLBACK_154/, /WHERE position IS NOT NULL\)' INTO v_pos;\n\s+END IF;\n\s+IF v_pos THEN\n\s+RAISE EXCEPTION 'ROLLBACK_154/]) if (!re.test(RB)) p.push(`refusal ${re.source.slice(6, 40)}`);
  for (const n of [...NEW_FNS.map(([x]) => x), 'fn_guard_exam_intake_items', 'fn_guard_exam_intake_sessions']) if (!new RegExp(`DROP FUNCTION IF EXISTS public\\.${n}\\(`).test(RB)) p.push(`drop ${n}`);
  for (const t of ['trg_guard_exam_intake_items', 'trg_guard_exam_intake_sessions']) if (!RB.includes(`DROP TRIGGER IF EXISTS ${t} ON`)) p.push(`drop ${t}`);
  for (const c of ['position', 'subject_node_id', 'target_version_id', 'target_paper_node_id', 'outline', 'outline_action']) if (!new RegExp(`DROP COLUMN IF EXISTS ${c}\\b`).test(RB)) p.push(`drop column ${c}`);
  for (const n of Object.keys(DIFF)) if (!fnBlock(RB, n)) p.push(`restore ${n}`);
  if (/EXAM_INTAKE'\)/.test(fnBlock(RB, 'fn_taxonomy_outline_set') || '') || /node_type = 'CONCEPT'/.test(fnBlock(RB, 'fn_exam_syllabus_read_model') || '')) p.push('restored definitions are not the pre-154 ones');
  if (!/CHECK \(source IN \('MASTER_INTAKE', 'MIGRATED_FROM_EXAM', 'OWNER'\)\)/.test(RB) || !/\(contract_version = 3 AND based_on IS NOT NULL\)\);/.test(RB)) p.push('restore constraints');
  if (/^\s*(BEGIN|COMMIT)\s*;/im.test(code)) p.push('transaction control');
  check('O-4 rollback 154: chain "none"; refuses while subject pastes / EXAM_INTAKE outlines / positions exist; drops every new object; restores the 2 constraints + 3 pre-154 definitions; no transaction control', p.length === 0, p.join(' | '));
}

// ------------------------------------------------------------------ O-5 gates
{
  const live = read('scripts/live/test_exam_intake_e1.cjs');
  const pre = live.match(/const PRE_MD5 = \{ outline: '([0-9a-f]{32})', read_model: '([0-9a-f]{32})', outline_set: '([0-9a-f]{32})' \};/);
  const post = live.match(/const POST_MD5 = \{ outline: '([0-9a-f]{32})', read_model: '([0-9a-f]{32})', outline_set: '([0-9a-f]{32})' \};/);
  const ca5 = read('scripts/live/test_ca5_courses.cjs');
  const ci = read('.github/workflows/ci-gates.yml');
  const caps = JSON.parse(read('scripts/ci/live-gate-caps.json')).gates;
  const canon = read('scripts/ci/test_ci_scripts.cjs');
  const pv = Object.values(PRE_MD5);
  const ok = pre && pre.slice(1).join() === pv.join() && post && new Set([...post.slice(1), ...pv]).size === 6
    && /to_regprocedure\('public\.fn_taxonomy_node_used_by\(uuid\)'\) is not null "explicitOnly"/.test(ca5) && /order === \(explicitOnly \? '1' : '1,2,3,4'\)/.test(ca5)
    && /"\$Q EXAM-INTAKE-E1-LIVE -- node scripts\/live\/test_exam_intake_e1\.cjs" \\\n/.test(ci) && /q EXAM-INTAKE-E1 node scripts\/test_exam_intake_e1\.cjs \|\| fail=1/.test(ci)
    && caps['EXAM-INTAKE-E1-LIVE'] && /'EXAM-INTAKE-E1-LIVE'/.test(canon);
  check('O-5 gates: EXAM-INTAKE-E1-LIVE pins PRE md5 = the preflight and 3 real POST md5s; CA5-COURSES-LIVE knows the explicit-only rule; registered (offline list, db shard, caps, canon)', !!ok,
    JSON.stringify({ pre: !!pre, post: post && post.slice(1), ca5: /explicitOnly/.test(ca5), ci: /EXAM-INTAKE-E1-LIVE/.test(ci), caps: !!caps['EXAM-INTAKE-E1-LIVE'] }));
}

// ------------------------------------------------------------------ negative controls
{
  const once = (s, a, b) => (s.split(a).length === 2 ? s.replace(a, b) : null);
  const co = fnBlock(MIG, 'fn_exam_course_outline');
  const recursive = once(MIG, co, co.replace("JOIN mapped m ON c.parent_id = m.node_id\n", "JOIN covered cv ON c.parent_id = cv.id\n").replace('WITH ', 'WITH RECURSIVE '));
  const topicMap = once(MIG, 'VALUES (v_uid, rs.decision_node_id,', 'VALUES (v_uid, rt.decision_node_id,');
  const direct = once(MIG, "    UPDATE public.syllabus_intake_sessions SET status = 'IMPORTED'", "    UPDATE public.taxonomy_node_outlines SET source = 'EXAM_INTAKE' WHERE false;\n    UPDATE public.syllabus_intake_sessions SET status = 'IMPORTED'");
  const noGrant = once(MIG, 'GRANT SELECT (position) ON public.exam_syllabus_canonical_mappings TO anon;\n', '');
  const extra = once(MIG, "WHERE c.is_active AND c.node_type = 'CONCEPT')) x", "WHERE c.is_active AND c.node_type = 'CONCEPT') AND true) x");
  const n = [
    ['N-1 a recursive (descendant) course fails O-3', recursive && ruleProblems(recursive).some((x) => /course/.test(x))],
    ['N-2 an import that maps the topic instead of its subtopics fails O-3', topicMap && ruleProblems(topicMap).some((x) => /subtopics mapped explicitly/.test(x))],
    ['N-3 a direct write to the outline table fails O-3', direct && ruleProblems(direct).some((x) => /direct write/.test(x))],
    ['N-4 a missing anon column grant fails O-1', noGrant && shapeProblems(noGrant).some((x) => /anon column grant/.test(x))],
    ['N-5 an extra edit in the read model fails O-2', extra && editProblems(extra, RB).some((x) => /fn_exam_syllabus_read_model/.test(x))],
  ];
  for (const [name, ok] of n) check(name, !!ok);
}

console.log(`\nEXAM-INTAKE-E1: ${passed}/${passed + failed} passed${failed ? ` · ${failed} FAILED` : ''}`);
process.exit(failed ? 1 : 0);
