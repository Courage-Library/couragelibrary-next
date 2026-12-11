#!/usr/bin/env node
/**
 * CONTENT-PURGE-169 (offline, static) — migration 169 CONTENT-PURGE-FULL (owner decision #104 D1–D4 + #104 ADDENDUM).
 * The database half is scripts/live/test_content_purge_169_live.cjs (--pre before the apply, --post after).
 *
 *   T-1 one transaction: ONE top-level statement (a DO block), no BEGIN / COMMIT / ROLLBACK / SAVEPOINT outside it
 *   T-2 preflight first: 168 applied, 169 never ran, live counts vs the pins (RAISE … nothing deleted) — all before the
 *       first DELETE; EXACT for everything but the protected tables, which must be >= their pin (REVIEW CHANGE 2); the
 *       pins cover every purged / zero / protected table + the templates + the 4 QA counts
 *   T-3 named triggers only: exactly the 4 question delete guards disabled BY NAME, each enabled again after the last
 *       question delete and before the postflight; never DISABLE TRIGGER ALL / USER; no session_replication_role
 *   T-4 no DROP / TRUNCATE / CREATE / GRANT / REVOKE / ROW LEVEL SECURITY / POLICY / ALTER other than the 8 trigger lines
 *   T-5 the deletes: one per purged table, nothing else deleted, FK-safe order (each child before its parent)
 *   T-6 templates: UPDATE only (is_active = false), never deleted; no other table updated
 *   T-7 QA fixtures excluded in the split (is_qa_fixture, QA_FIXTURE source, qa-* exam, qa-fixture-run-* mock / template)
 *   T-8 ONE CONTENT_PURGE audit row with counts only (no question text, stem, option or explanation)
 *   T-9 postflight: purged = 0, zero tables = 0, templates inactive, QA unchanged, protected = preflight, audit + 1,
 *       the 4 guards 'O', trigger states unchanged, guard functions unchanged, RLS / policies unchanged — all RAISE
 *   T-10 the protected list holds the owner's tables; the rollback .sql refuses with its ROLLBACK-CHAIN line; the
 *        rollback .md names the pre-169 backup restore; the live gate reads the pins from the migration (single source)
 *   T-11 REVIEW FIX 1: before the first DELETE, every FK into a purged table from a table 169 does not purge (live
 *        catalog, ANY schema, ANY ON DELETE rule) is scanned; a referencing row RAISEs (nothing deleted); rows + NULLs
 *        per column recorded; the postflight rescans and RAISEs on any change (nothing nulled / cascaded); the live
 *        gate has the same check (P-5) and the >= pin rule
 * Negative controls: each breaks a copy of the source and must make its check FAIL.
 * Run: node scripts/test_content_purge_169.cjs
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const F = {
  mig: 'supabase/migrations/20261211000169_content_purge_full.sql',
  rbSql: 'docs/database/rollback/169_rollback.sql',
  rbMd: 'docs/database/rollback/169_rollback.md',
  live: 'scripts/live/test_content_purge_169_live.cjs',
  ci: '.github/workflows/ci-gates.yml',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n')]));

const GUARDS = [
  ['question_options', 'trg_qf_question_options_integrity'],
  ['question_answers', 'trg_qf_question_answers_integrity'],
  ['question_version_authoring', 'trg_qf_question_version_authoring_integrity'],
  ['question_versions', 'trg_qf_question_version_integrity'],
];
const PROTECTED_REQUIRED = ['user_profiles', 'learning_documents', 'canonical_taxonomy_nodes', 'topics', 'exams', 'coin_ledger', 'gamification_events', 'streak_activity_logs'];
// child → parents among the purged tables (the live FK catalog of 2026-12-11; P-4 of the live gate keeps it honest)
const FK_PARENTS = {
  user_mistake_occurrences: ['user_mistake_vault', 'questions', 'question_versions', 'question_options'],
  user_mistake_vault: ['questions'],
  user_question_bookmarks: ['questions', 'question_versions', 'test_attempts'],
  practice_answers: ['questions', 'question_versions'],
  question_errata_reports: ['questions', 'question_versions'],
  section_results: ['test_results', 'mock_sections'],
  test_results: ['test_attempts', 'mock_tests'],
  attempt_proctor_events: ['test_attempts'],
  attempt_answers: ['test_attempts', 'mock_questions', 'question_versions'],
  test_attempts: ['mock_tests'],
  mock_questions: ['mock_tests', 'mock_sections', 'question_versions'],
  mock_sections: ['mock_tests'],
  question_options: ['question_versions'],
  question_answers: ['question_versions'],
  question_version_authoring: ['question_versions'],
  question_sources: ['questions'],
  question_subtopic_suggestions: ['questions'],
  question_versions: ['questions'],
};

/** the postflight's first statement (comments are stripped before searching) */
const POST_MARK = 'v_check := v_check || jsonb_build_object(v_t, v_n);';
/** the SQL without comments and with dollar-quoted bodies kept (we inspect the body) */
const noComments = (s) => s.replace(/--[^\n]*/g, '');
const body = (s) => {
  const m = noComments(s).match(/DO \$purge\$([\s\S]*)\$purge\$;/);
  return m ? m[1] : '';
};
const list = (s, name) => {
  const m = s.match(new RegExp(`${name} CONSTANT text\\[\\] := ARRAY\\[([^\\]]+)\\]`));
  return m ? [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]) : [];
};

// ---------------------------------------------------------------- checks (each returns [] when it passes)
function t1(mig) {
  const p = [];
  const outside = noComments(mig).replace(/DO \$purge\$[\s\S]*?\$purge\$;/, '').trim();
  if (outside !== '') p.push(`text outside the one DO block: ${outside.slice(0, 60)}`);
  if ((noComments(mig).match(/DO \$purge\$/g) || []).length !== 1) p.push('not exactly one DO block');
  if (/^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|START TRANSACTION)\s*;/im.test(outside)) p.push('transaction control');
  if (/\b(COMMIT|ROLLBACK|SAVEPOINT)\b/i.test(body(mig))) p.push('transaction control inside the block');
  return p;
}
function t2(mig) {
  const p = [];
  const b = body(mig);
  const firstDelete = b.search(/\bDELETE FROM\b/);
  const pre = b.slice(0, firstDelete);
  if (firstDelete < 0) p.push('no DELETE');
  if (!pre.includes("filename = '20261210000168_taxonomy_merge_qa_fixture_guard.sql' AND status = 'APPLIED'")) p.push('168 check missing before the deletes');
  if (!/action_type = 'CONTENT_PURGE' AND reason LIKE '169 %'\) THEN\s*RAISE EXCEPTION 'CONTENT_PURGE_169_PREFLIGHT: 169 already ran/.test(pre)) p.push('double-run guard missing');
  if (!/IF \(v_live - c_protected\) <> \(c_pins - c_protected\) THEN\s*RAISE EXCEPTION 'CONTENT_PURGE_169_PREFLIGHT: the live counts differ from the pins — nothing deleted/.test(pre)) p.push('exact pin comparison (all but protected) missing before the deletes');
  if (!/FOREACH v_t IN ARRAY c_protected LOOP\s*IF \(v_live ->> v_t\)::bigint < \(c_pins ->> v_t\)::bigint THEN\s*RAISE EXCEPTION 'CONTENT_PURGE_169_PREFLIGHT: protected % has % row\(s\) < the pinned % — nothing deleted/.test(pre)) p.push('protected >= pin check missing before the deletes');
  if ((pre.match(/c_protected/g) || []).length < 3 || /v_live - c_protected - |c_pins - c_protected - /.test(pre)) p.push('only the protected tables may leave the exact comparison');
  if (!/IF v_audit_pre < c_audit_min THEN\s*RAISE EXCEPTION/.test(pre)) p.push('audit minimum missing');
  const m = mig.match(/c_pins CONSTANT jsonb := '(\{[\s\S]*?\})'::jsonb;/);
  let pins = {};
  try {
    pins = JSON.parse(m[1]);
  } catch {
    p.push('pins do not parse');
  }
  const want = [...list(mig, 'c_purged'), ...list(mig, 'c_zero'), ...list(mig, 'c_protected'), 'mock_templates', 'mock_templates_active', 'qa_questions', 'qa_mocks', 'qa_templates', 'qa_attempts'];
  const missing = want.filter((k) => !(k in pins));
  const extra = Object.keys(pins).filter((k) => !want.includes(k));
  if (missing.length || extra.length) p.push(`pins ≠ the lists: missing ${missing} extra ${extra}`);
  for (const z of list(mig, 'c_zero')) if (pins[z] !== 0) p.push(`zero table ${z} pinned ${pins[z]}`);
  for (const k of ['qa_questions', 'qa_mocks', 'qa_templates', 'qa_attempts']) if (pins[k] !== 0) p.push(`${k} pinned ${pins[k]} (none exist)`);
  return p;
}
function t3(mig) {
  const p = [];
  const b = body(mig);
  if (/DISABLE\s+TRIGGER\s+(ALL|USER)\b/i.test(noComments(mig)) || /ENABLE\s+TRIGGER\s+(ALL|USER)\b/i.test(noComments(mig))) p.push('ALL / USER trigger toggle');
  if (/session_replication_role/i.test(noComments(mig))) p.push('session_replication_role');
  const dis = [...b.matchAll(/ALTER TABLE public\.([a-z_]+) DISABLE TRIGGER ([a-z_]+);/g)].map((x) => `${x[1]}.${x[2]}`);
  const en = [...b.matchAll(/ALTER TABLE public\.([a-z_]+) ENABLE TRIGGER ([a-z_]+);/g)].map((x) => `${x[1]}.${x[2]}`);
  const want = GUARDS.map(([t, g]) => `${t}.${g}`);
  if (JSON.stringify([...dis].sort()) !== JSON.stringify([...want].sort())) p.push(`disabled ${dis}`);
  if (JSON.stringify([...en].sort()) !== JSON.stringify([...want].sort())) p.push(`enabled ${en}`);
  if ((b.match(/DISABLE TRIGGER/g) || []).length !== 4 || (b.match(/ENABLE TRIGGER/g) || []).length !== 4) p.push('not exactly 4 + 4 trigger lines');
  const lastQDelete = Math.max(b.lastIndexOf('DELETE FROM public.questions '), b.lastIndexOf('DELETE FROM public.question_versions '));
  const firstEnable = b.indexOf('ENABLE TRIGGER');
  const lastDisable = b.lastIndexOf('DISABLE TRIGGER');
  const firstQChild = b.indexOf('DELETE FROM public.question_options ');
  const post = b.indexOf(POST_MARK);
  if (!(lastDisable < firstQChild && lastQDelete < firstEnable && b.lastIndexOf('ENABLE TRIGGER') < post)) p.push('the trigger lines are not around the question deletes / before the postflight');
  return p;
}
function t4(mig) {
  const p = [];
  const s = noComments(mig);
  for (const re of [/\bDROP\b/i, /\bTRUNCATE\b/i, /\bCREATE\b/i, /\bGRANT\b/i, /\bREVOKE\b/i, /ROW LEVEL SECURITY/i, /\bPOLICY\b/i]) if (re.test(s)) p.push(`forbidden ${re}`);
  const alters = s.match(/\bALTER\b[^;]*;/gi) || [];
  if (alters.length !== 8 || !alters.every((a) => /^ALTER TABLE public\.[a-z_]+ (DISABLE|ENABLE) TRIGGER trg_qf_[a-z_]+;$/.test(a.replace(/\s+/g, ' ').trim()))) p.push(`ALTER other than the 8 trigger lines (${alters.length})`);
  return p;
}
function t5(mig) {
  const p = [];
  const b = body(mig);
  const purged = list(mig, 'c_purged');
  const order = [...b.matchAll(/DELETE FROM public\.([a-z_]+)\b/g)].map((x) => x[1]);
  const notPurged = order.filter((t) => !purged.includes(t));
  if (notPurged.length) p.push(`deletes outside the purge list: ${notPurged}`);
  const missing = purged.filter((t) => !order.includes(t));
  if (missing.length) p.push(`purged table without a delete: ${missing}`);
  if (new Set(order).size !== order.length) p.push('a table deleted twice');
  for (const [child, parents] of Object.entries(FK_PARENTS)) {
    for (const par of parents) if (order.includes(child) && order.includes(par) && order.indexOf(child) > order.indexOf(par)) p.push(`${par} deleted before its child ${child}`);
  }
  return p;
}
function t6(mig) {
  const p = [];
  const b = body(mig);
  const ups = [...b.matchAll(/\bUPDATE public\.([a-z_]+)\b[^;]*;/g)];
  if (ups.length !== 1 || ups[0][1] !== 'mock_templates' || !/SET is_active = false, updated_at = now\(\) WHERE id = ANY \(v_tpl\) AND is_active;/.test(ups[0][0])) p.push(`updates: ${ups.map((u) => u[1])}`);
  if (/DELETE FROM public\.mock_templates/.test(b)) p.push('templates deleted');
  return p;
}
function t7(mig) {
  const p = [];
  const b = body(mig);
  if (!b.includes("WHERE NOT (coalesce(n.is_qa_fixture, false) OR coalesce(n.metadata->>'source', '') LIKE 'QA_FIXTURE%' OR coalesce(e.slug, '') LIKE 'qa-%');")) p.push('question QA filter');
  if (!b.includes("WHERE t.slug NOT LIKE 'qa-fixture-run-%' AND e.slug NOT LIKE 'qa-%';")) p.push('template QA filter');
  if (!b.includes("WHERE m.slug NOT LIKE 'qa-fixture-run-%' AND coalesce(t.slug, '') NOT LIKE 'qa-fixture-run-%' AND coalesce(e.slug, '') NOT LIKE 'qa-%';")) p.push('mock QA filter');
  if (!/RAISE EXCEPTION 'CONTENT_PURGE_169_PREFLIGHT: a real mock \/ attempt uses a QA fixture question or the reverse/.test(b)) p.push('split cleanliness check');
  return p;
}
function t8(mig) {
  const p = [];
  const b = body(mig);
  const ins = [...b.matchAll(/INSERT INTO public\.([a-z_]+)[\s\S]*?;/g)];
  if (ins.length !== 1 || ins[0][1] !== 'admin_audit_logs' || !/'CONTENT_PURGE'/.test(ins[0][0])) p.push(`inserts: ${ins.map((x) => x[1])}`);
  if (ins[0] && /question_text|stem|explanation|option_text|\btext\b|to_jsonb\(v_q\)|to_jsonb\(v_v\)/i.test(ins[0][0])) p.push('the audit row carries content / ids');
  if (ins[0] && !/jsonb_build_object\('counts', v_before/.test(ins[0][0])) p.push('before counts missing');
  return p;
}
function t9(mig) {
  const p = [];
  const b = body(mig);
  const post = b.indexOf(POST_MARK) < 0 ? '' : b.slice(b.indexOf(POST_MARK));
  const need = [
    [/still has % row\(s\)/, 'purged = 0'],
    [/now has % row\(s\) \(pinned 0\)/, 'zero tables'],
    [/an active real template remains/, 'templates inactive'],
    [/QA fixture counts changed/, 'QA unchanged'],
    [/a protected table changed/, 'protected = preflight'],
    [/is not exactly preflight \+ the one CONTENT_PURGE row/, 'audit + 1'],
    [/delete guard %\.% is not enabled again/, 'guards O'],
    [/a trigger''s enabled state on a touched table changed/, 'trigger states'],
    [/a delete-guard function changed/, 'guard functions'],
    [/RLS \/ policies on a touched table changed or are off/, 'RLS / policies'],
    [/the counts changed after the audit row was written/, 'fresh recount'],
  ];
  for (const [re, what] of need) if (!re.test(post)) p.push(what);
  if (!/t\.tgenabled = 'O'/.test(post)) p.push("guard state 'O'");
  return p;
}
function t10(mig, rbSql, rbMd, live, ci) {
  const p = [];
  const prot = list(mig, 'c_protected');
  const miss = PROTECTED_REQUIRED.filter((t) => !prot.includes(t));
  if (miss.length) p.push(`protected list misses ${miss}`);
  if (list(mig, 'c_purged').some((t) => prot.includes(t))) p.push('a protected table is purged');
  if (!/^-- ROLLBACK-CHAIN: run first: none$/m.test(rbSql) || !/RAISE EXCEPTION 'ROLLBACK_169_REFUSED/.test(rbSql) || /\bDELETE\b|\bINSERT\b/i.test(noComments(rbSql))) p.push('rollback .sql does not just refuse');
  if (!/pre-169-content-purge/.test(rbMd) || !/Never use `DISABLE TRIGGER ALL`/.test(rbMd)) p.push('rollback .md: backup name / named-trigger rule');
  if (!/c_pins CONSTANT jsonb := '\(\\\{\[\\s\\S\]\*\?\\\}\)'::jsonb;/.test(live) || !live.includes("'20261211000169_content_purge_full.sql'")) p.push('the live gate does not read the pins from the migration');
  if (!/q CONTENT-PURGE-169 node scripts\/test_content_purge_169\.cjs \|\| fail=1/.test(ci)) p.push('not in the CI offline list');
  return p;
}

function t11(mig, live) {
  const p = [];
  const b = body(mig);
  const firstDelete = b.search(/\bDELETE FROM\b/);
  const pre = b.slice(0, firstDelete);
  const post = b.indexOf(POST_MARK) < 0 ? '' : b.slice(b.indexOf(POST_MARK));
  const scan = /WHERE con\.contype = 'f' AND pl\.relnamespace = 'public'::regnamespace AND pl\.relname = ANY \(c_purged\)\s*AND NOT \(cn\.nspname = 'public' AND cl\.relname = ANY \(c_purged\)\)\s*ORDER BY 1, 2, 4/;
  if (!scan.test(pre)) p.push('preflight FK scan (any schema, every non-purged referrer) missing');
  if (!scan.test(post)) p.push('postflight FK rescan missing');
  if (/confdeltype/.test(b)) p.push('the scan filters by ON DELETE rule (every rule must be covered)');
  if (!/IF v_ref > 0 THEN\s*RAISE EXCEPTION 'CONTENT_PURGE_169_PREFLIGHT: %\.%\.% \(FK % → %\) has % row\(s\) referencing purged rows — nothing deleted'/.test(pre)) p.push('referencing-row RAISE missing');
  if (!/IF v_fk\.ncols <> 1 THEN\s*RAISE EXCEPTION/.test(pre)) p.push('multi-column FK RAISE missing');
  if (!/v_ref_pre := v_ref_pre \|\| jsonb_build_object\(v_fk\.ns \|\| '\.' \|\| v_fk\.child \|\| '\.' \|\| v_fk\.col, jsonb_build_array\(v_rows, v_nulls\)\);/.test(pre)) p.push('rows + NULLs not recorded');
  if (!/IF v_ref_post <> v_ref_pre THEN\s*RAISE EXCEPTION 'CONTENT_PURGE_169_PROOF: a referencing column outside the purge was nulled \/ cascaded/.test(post)) p.push('postflight NULL / row proof missing');
  if (!/WHEN 'test_attempts' THEN v_a/.test(pre)) p.push('attempt references not matched on the purged attempt ids');
  if (!/const pinDiff = \(live\) => Object\.keys\(PINS\)\.filter\(\(k\) => \(PROTECTED\.includes\(k\) \? !\(Number\(live\[k\]\) >= Number\(PINS\[k\]\)\)/.test(live)) p.push('live gate: >= pin rule for protected');
  if (!/chk\(`P-5 no row outside the purge references a purged table/.test(live) || /confdeltype = /.test(live)) p.push('live gate: P-5');
  return p;
}

// ---------------------------------------------------------------- run
let ok = true;
let n = 0;
const ck = (name, problems) => {
  n++;
  const pass = problems.length === 0;
  if (!pass) ok = false;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${pass ? '' : ' — ' + problems.join('; ').slice(0, 400)}`);
};
const { mig, rbSql, rbMd, live, ci } = SRC;
ck('T-1 one transaction: one DO block, no transaction control', t1(mig));
ck('T-2 preflight (168, double run, pins, audit minimum) before the first DELETE; the pins cover every listed table', t2(mig));
ck('T-3 exactly the 4 named guards disabled + enabled around the question deletes; no ALL / USER; no replication role', t3(mig));
ck('T-4 no DROP / TRUNCATE / CREATE / GRANT / REVOKE / RLS / POLICY; the only ALTERs are the 8 trigger lines', t4(mig));
ck('T-5 one DELETE per purged table, nothing else deleted, every child before its parent', t5(mig));
ck('T-6 templates: one UPDATE (is_active = false), never deleted; no other UPDATE', t6(mig));
ck('T-7 QA fixtures excluded from the question / template / mock split; split cleanliness RAISE', t7(mig));
ck('T-8 ONE CONTENT_PURGE audit insert, counts only', t8(mig));
ck('T-9 postflight RAISEs: purged 0, zero 0, templates, QA, protected, audit + 1, guards O, triggers, guard fns, RLS, fresh recount', t9(mig));
ck('T-11 FIX 1: every FK into a purged table from outside the purge scanned (any schema / rule); referencing row → RAISE; NULLs + rows proven unchanged; live P-5', t11(mig, live));
ck('T-10 protected list; rollback .sql refuses; rollback .md restore; live gate pins single-source; in the CI offline list', t10(mig, rbSql, rbMd, live, ci));

// negative controls: each must make its check FAIL
const brk = (s, a, b) => {
  if (!s.includes(a)) throw new Error(`negative control edit not found: ${a.slice(0, 60)}`);
  return s.split(a).join(b);
};
const NC = [
  ['N-1 a COMMIT after the block → T-1', () => t1(mig + '\nCOMMIT;\n')],
  ['N-2 the pin comparison removed → T-2', () => t2(brk(mig, 'IF (v_live - c_protected) <> (c_pins - c_protected) THEN', 'IF false THEN'))],
  ['N-2b protected pins compared loosely (≠ instead of <) → T-2', () => t2(brk(mig, 'IF (v_live ->> v_t)::bigint < (c_pins ->> v_t)::bigint THEN', 'IF (v_live ->> v_t)::bigint < 0 THEN'))],
  ['N-2c zero tables moved out of the exact comparison → T-2', () => t2(brk(mig, 'IF (v_live - c_protected) <> (c_pins - c_protected) THEN', 'IF (v_live - c_protected - c_zero) <> (c_pins - c_protected - c_zero) THEN'))],
  ['N-3 a pinned-zero table pinned 1 → T-2', () => t2(brk(mig, '"study_plan_items": 0', '"study_plan_items": 1'))],
  ['N-4 DISABLE TRIGGER ALL → T-3', () => t3(brk(mig, 'ALTER TABLE public.question_versions DISABLE TRIGGER trg_qf_question_version_integrity;', 'ALTER TABLE public.question_versions DISABLE TRIGGER ALL;'))],
  ['N-5 one ENABLE removed → T-3', () => t3(brk(mig, '    ALTER TABLE public.question_answers ENABLE TRIGGER trg_qf_question_answers_integrity;\n', ''))],
  ['N-6 session_replication_role → T-3', () => t3(brk(mig, '    -- ================================================================================================ 2. deletes', "    SET LOCAL session_replication_role = replica;\n    -- 2. deletes"))],
  ['N-7 a DROP POLICY → T-4', () => t4(brk(mig, '    -- ================================================================================================ 3. templates', '    DROP POLICY x ON public.questions;\n    -- 3. templates'))],
  ['N-8 RLS disabled → T-4', () => t4(brk(mig, '    -- ================================================================================================ 3. templates', '    ALTER TABLE public.questions DISABLE ROW LEVEL SECURITY;\n    -- 3. templates'))],
  ['N-9 a protected table deleted (coin_ledger) → T-5', () => t5(brk(mig, '    -- ================================================================================================ 3. templates', '    DELETE FROM public.coin_ledger;\n    -- 3. templates'))],
  ['N-10 questions deleted before their versions → T-5', () => {
    const a = "    WITH d AS (DELETE FROM public.question_versions v WHERE v.id = ANY (v_v) RETURNING 1)\n    SELECT v_deleted || jsonb_build_object('question_versions', count(*)) INTO v_deleted FROM d;\n";
    const q = "    WITH d AS (DELETE FROM public.questions q WHERE q.id = ANY (v_q) RETURNING 1)\n    SELECT v_deleted || jsonb_build_object('questions', count(*)) INTO v_deleted FROM d;\n";
    return t5(brk(brk(mig, a, '@@V@@'), q, a).replace('@@V@@', q));
  }],
  ['N-11 templates deleted instead of updated → T-6', () => t6(brk(mig, 'UPDATE public.mock_templates SET is_active = false, updated_at = now() WHERE id = ANY (v_tpl) AND is_active;', 'DELETE FROM public.mock_templates WHERE id = ANY (v_tpl);'))],
  ['N-12 the QA question filter removed → T-7', () => t7(brk(mig, "WHERE NOT (coalesce(n.is_qa_fixture, false) OR coalesce(n.metadata->>'source', '') LIKE 'QA_FIXTURE%' OR coalesce(e.slug, '') LIKE 'qa-%');", 'WHERE true;'))],
  ['N-13 the question ids written to the audit row → T-8', () => t8(brk(mig, "jsonb_build_object('counts', v_after, 'deleted', v_deleted)", "jsonb_build_object('counts', v_after, 'deleted', v_deleted, 'ids', to_jsonb(v_q))"))],
  ['N-14 the protected-table RAISE removed → T-9', () => t9(brk(mig, "RAISE EXCEPTION 'CONTENT_PURGE_169_PROOF: a protected table changed % → %', v_prot_pre, v_prot_post;", 'NULL;'))],
  ['N-15 the guard re-enable proof removed → T-9', () => t9(brk(mig, "RAISE EXCEPTION 'CONTENT_PURGE_169_PROOF: delete guard %.% is not enabled again', v_g[1], v_g[2];", 'NULL;'))],
  ['N-16 coin_ledger dropped from the protected list → T-10', () => t10(brk(mig, "'exam_patterns', 'coin_ledger', 'gamification_events'", "'exam_patterns', 'gamification_events'"), rbSql, rbMd, live, ci)],
  ['N-17 the rollback .sql deletes instead of refusing → T-10', () => t10(mig, rbSql + '\nDELETE FROM public.questions;\n', rbMd, live, ci)],
  ['N-19 the referencing-row RAISE removed → T-11', () => t11(brk(mig, '        IF v_ref > 0 THEN', '        IF false THEN'), live)],
  ['N-20 the scan limited to SET NULL FKs → T-11', () => t11(mig.split("AND pl.relname = ANY (c_purged)\n").join("AND pl.relname = ANY (c_purged) AND con.confdeltype = 'n'\n"), live)],
  ['N-21 the scan limited to the public schema → T-11', () => t11(mig.split("AND NOT (cn.nspname = 'public' AND cl.relname = ANY (c_purged))").join("AND cn.nspname = 'public' AND NOT cl.relname = ANY (c_purged)"), live)],
  ['N-22 the postflight NULL proof removed → T-11', () => t11(brk(mig, '    IF v_ref_post <> v_ref_pre THEN', '    IF false THEN'), live)],
  ['N-23 the live gate compares protected pins exactly → T-11', () => t11(mig, brk(live, '(PROTECTED.includes(k) ? !(Number(live[k]) >= Number(PINS[k]))', '(false ? 0'))],
  ['N-18 not in the CI offline list → T-10', () => t10(mig, rbSql, rbMd, live, brk(ci, 'q CONTENT-PURGE-169 node scripts/test_content_purge_169.cjs || fail=1', ''))],
];
for (const [name, fn] of NC) {
  let fails;
  try {
    fails = fn().length > 0;
  } catch (e) {
    fails = false;
    console.log(`   (${e.message})`);
  }
  n++;
  if (!fails) ok = false;
  console.log(`${fails ? 'PASS' : 'FAIL'} ${name}${fails ? '' : ' — the check did NOT fail'}`);
}
console.log(`\nCONTENT-PURGE-169: ${ok ? `${n}/${n} passed` : 'FAILURES'}`);
process.exit(ok ? 0 : 1);
