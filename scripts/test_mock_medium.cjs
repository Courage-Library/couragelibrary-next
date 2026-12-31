#!/usr/bin/env node
/**
 * MOCK-MEDIUM (migration 163; owner Step 0 approved 2026-12-09) — offline gate (no network, no DB).
 * A mock has a medium (en / hi) or none (NULL = every language, as before). Owner decisions: Q1 one mock per medium; Q2
 * LANGUAGE subjects exempt; Q3 preselect = the latest attempt's medium on the exam, else the language preference; Q4
 * ranking per mock; Q5 English Comprehension draws regardless; Q6 the Hindi.csv flow (draft only); Q7 no question reused
 * across the (static) mocks of an exam + medium.
 * Pure (the real modules, transpiled):
 *   P-1 parseMedium / mediumLabel / mediaInList
 *   P-2 matchesMedium: "all" shows every mock; a medium shows its own mocks and the no-medium ones, hides the other medium
 *   P-3 preselectMedium (Q3): the latest attempt's medium when the list offers it; else the preference (en / hi; hinglish →
 *       none); else "all"; a list offering < 2 media → "all"
 *   P-4 latestAttemptMockId: the latest start (ties: the greater id), attempts without a start ignored
 *   P-5 mediumErrorMessage maps MEDIUM_LOCKED / MOCK_MEDIUM_MISMATCH (only); withMedia is gone (the public list carries medium)
 *   P-6 shortMessage: without a medium byte-identical to before; with one "… published in Hindi medium"; the no-reuse note
 *       only when questions exist in the medium but are already in another mock
 * Migration 163 (static):
 *   S-1 mock_tests.medium text CHECK (medium IN ('en','hi')), nullable (no default)
 *   S-2 fn_mock_medium_fits = NULL medium OR the version's language OR a LANGUAGE root subject; INVOKER, STABLE, search_path ''
 *   S-3 fn_mock_question_used_elsewhere: the question in ANOTHER static mock of the same exam (pattern's, else template's)
 *       and the same medium (NULL its own group); Q7 SCOPE (owner 2026-12-09): FULL series only, both ways — the mock being
 *       built must be in the full series (else nothing is "used") and the other mock must be in it (a Daily Mock's
 *       questions never count)
 *   S-3b fn_mock_in_full_series: static, template test_type full_length, not a Daily Mock (template / mock slug
 *       %-daily-% / %-daily), not ca-daily-quiz-template; INVOKER, STABLE, search_path ''
 *   S-4 fn_mock_eligible_counts: the mock's own exam + medium; in_medium before / eligible after the no-reuse rule
 *   S-5 fn_mock_build = the 161 builder + exactly 3 edits (medium read; the check uses the mock's counter; the pick has the
 *       medium rule and the no-reuse rule) — derived byte-exactly; nothing written before MOCK_SHORT (161 kept)
 *   S-6 fn_qf_guard_mock_question_version = the 160 guard + the MOCK_MEDIUM_MISMATCH block (LANGUAGE section exempt) —
 *       derived byte-exactly; the QF_EXAM_MISMATCH_IN_TEST check kept
 *   S-7 the lock: BEFORE UPDATE OF medium; a change with sections or questions → MEDIUM_LOCKED; INVOKER
 *   S-8 grants: the 4 new functions INVOKER (no SECURITY DEFINER), REVOKE from PUBLIC / anon / authenticated; counter + rules
 *       service_role; the trigger function no grant
 *   S-9 preflight: 161 + 162 APPLIED, the column absent, the md5 pins = md5 of the 161 builder / 160 guard (computed here)
 *   S-10 rollback: refuses while a mock has a medium; restores the 161 / 160 definitions byte-exactly (the proof pins the
 *        same md5s); drops the trigger, the 4 functions and the column (after the restore); ROLLBACK-CHAIN: none
 *   S-11 the migration's proof: INVOKER / grants, DEFINER kept, the trigger, the rules in the builder / guard, no mock with
 *        a medium, every published static mock complete
 *   S-12 the allow-list records 163: NO new SECURITY DEFINER, max total 135, the 2 replaced entries kept, no new entry
 *   S-14 fn_public_exam_mocks (PAY-1 145 public list) in 163 = the 145 definition byte-exactly + medium as the LAST result
 *        column (DROP + CREATE), same LANGUAGE line (STABLE SECURITY DEFINER search_path ''), PUBLIC revoked, anon +
 *        authenticated + service_role EXECUTE; the preflight pins md5(prosrc) of the 145 body (computed here) and the 145
 *        result type; the rollback restores the 145 text and grants before the column drop
 *   S-13 PINNED-GATES-1: the strings MOCK-SAFETY-LIVE / SECTION-CHOICE-GROUP-LIVE replace in fn_mock_build are in the 163
 *        builder; MOCK-MEDIUM-LIVE's negative-control anchors are in 163; EXAM-INTAKE-E2-LIVE L-0a OWN lists 163; the
 *        existing live gates that build a 2nd mock of the QA exam publish fresh questions (Q7)
 * App (static):
 *   A-1 readiness: planFor selects medium; an unbuilt mock counts with fn_mock_eligible_counts (mockCounts) — the
 *       builder's own counter — and shortMessage(sections, medium); publish maps the medium errors; sectionCounts unchanged
 *   A-2 admin actions: create writes medium (parseMedium); update writes it only when the form sends it; MEDIUM_LOCKED →
 *       a VALIDATION sentence
 *   A-3 admin form: the medium select with three LITERAL options (none / English medium / Hindi medium — the E-04
 *       PAPER_MEDIUM_EXEMPTION, no constants workaround) in the create and edit forms; the list shows the label; the admin
 *       service reads medium
 *   A-4 instructions page: the medium label (assessment service reads medium)
 *   A-5 exam page: the listed mocks carry their medium from the PUBLIC list (fn_public_exam_mocks through the session
 *       client in exam-page-server, parseMedium); the page / exam-page-server import no admin / service-role client and no
 *       server-reads (publishedMockMedia is gone); preselect per Q3 (signed out → "all"); the filter only when both media
 *       are listed
 *   A-6 types/database.ts: mock_tests.medium (Row / Insert / Update) + the 3 callable functions
 *   A-7 Hindi.csv: subject "Hindi"; the FULL owner mapping pinned (HINDI_MAP: 9 labels → topic › subtopic, 7 with a
 *       subtopic, 2 topic only; Classification / History in "skip", never mapped); every topic one of the 12 Hindi topics;
 *       the importer sends the subtopic (resolved under the topic only), rejects SUBTOPIC_NOT_IN_TOPIC / UNMAPPED_SUBTOPIC,
 *       lists UNMAPPED_TOPIC rows by row number only; --draft-only skips the IN_REVIEW move and is refused without --commit
 *   G-1 registered: MOCK-MEDIUM in the CI offline list; MOCK-MEDIUM-LIVE in the db shard, caps and the canonical list;
 *       the live gate requires safe-net first, one rolled-back transaction, --pre, MM-0..MM-10 + NC-1..NC-7
 * Negative controls (each must FAIL its check): N-1 the medium clause removed → S-2; N-2 the LANGUAGE exemption removed →
 *   S-2; N-3 the self-exclusion removed → S-3; N-4 the builder without the medium rule → S-5; N-5 the guard raise a
 *   NOTICE → S-6; N-6 the lock a NOTICE → S-7; N-7 the rollback refusal removed → S-10; N-8 the preselect ignoring the
 *   latest attempt → P-3; N-9 matchesMedium hiding no-medium mocks → P-2; N-10 the create without medium → A-2; N-11 the
 *   readiness with the exam-wide counts → A-1; N-12 --draft-only not skipping → A-7; N-13 a guessed Hindi topic → A-7;
 *   N-14 a changed preflight md5 pin → S-9; N-15 a MOCK-SAFETY-LIVE anchor changed in the builder → S-13; N-16 the counter
 *   without the no-reuse rule → S-4; N-17 the exam page filter on one medium only → A-5; N-18 the full-series scope
 *   removed for the mock being built → S-3; N-19 the full-series scope removed for the other mock → S-3; N-20 the Daily
 *   Mock exclusion removed from fn_mock_in_full_series → S-3b; N-21 the exam page back on the service-role read → A-5;
 *   N-22 medium not the last column of the public list → S-14; N-23 a changed 145 prosrc pin → S-14; N-24 a Hindi
 *   subtopic changed → A-7; N-25 Classification mapped → A-7; N-26 the importer not sending the subtopic → A-7
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const crypto = require('crypto');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 600)}`}`);
};
const brk = (src, from, to) => {
  if (!src.includes(from)) throw new Error(`negative control did not change the source: ${from.slice(0, 80)}`);
  return src.split(from).join(to);
};
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

// ---------------------------------------------------------------- TS loader (pure modules, no imports)
const transpile = (text, f) => ts.transpileModule(text, { fileName: f, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
let nLoad = 0;
const loadText = (rel, text) => {
  const f = path.join(ROOT, rel.replace(/\.ts$/, `.__mm${nLoad++}.ts`));
  const m = new Module(f, module);
  m.filename = f;
  m.paths = Module._nodeModulePaths(path.dirname(f));
  m._compile(transpile(text, f), f);
  return m.exports;
};

const F = {
  medium: 'lib/mocks/medium.ts',
  plan: 'lib/mocks/mock-plan.ts',
  readiness: 'services/mock-readiness.service.ts',
  actions: 'app/(site)/admin/actions.ts',
  form: 'components/admin/admin-mock-tests-manager.tsx',
  adminSvc: 'services/admin.service.ts',
  assessment: 'services/assessment.service.ts',
  instr: 'app/(site)/mock-tests/[id]/page.tsx',
  examPage: 'app/(site)/exams/[slug]/page.tsx',
  examServer: 'lib/exams/exam-page-server.ts',
  examTypes: 'lib/exams/exam-page.ts',
  reads: 'lib/mocks/server-reads.ts',
  home: 'components/exams/exam-home.tsx',
  filter: 'components/exams/mock-medium-filter.tsx',
  content: 'content/exam-page.ts',
  types: 'types/database.ts',
  topicMap: 'scripts/content/content-import-1.topic-map.json',
  importer: 'scripts/content/content-import-1.cjs',
  resolver: 'services/question-factory/question-taxonomy-resolver.ts',
  csvImporter: 'services/question-factory/question-csv-importer.service.ts',
  mig: 'supabase/migrations/20261209000163_mock_medium.sql',
  rb: 'docs/database/rollback/163_rollback.sql',
  m161: 'supabase/migrations/20261208000161_section_choice_group.sql',
  m160: 'supabase/migrations/20261206000160_mock_safety_1.sql',
  m145: 'supabase/migrations/20261116000145_pay1_b2b_public_reads.sql',
  allow: 'scripts/secdef/allowlist.json',
  ci: '.github/workflows/ci-gates.yml',
  caps: 'scripts/ci/live-gate-caps.json',
  ciScripts: 'scripts/ci/test_ci_scripts.cjs',
  live: 'scripts/live/test_mock_medium_live.cjs',
  mockSafetyLive: 'scripts/live/test_mock_safety_live.cjs',
  scgLive: 'scripts/live/test_section_choice_group_live.cjs',
  e2: 'scripts/live/test_exam_intake_e2.cjs',
  qaCourse: 'scripts/live/_qa-course.cjs',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));

/** a function as pg_get_functiondef prints it: the file text from its CREATE line to the closing $function$ + "\n" */
const fnDef = (src, head) => {
  const i = src.indexOf(head);
  if (i < 0) return null;
  const j = src.indexOf('$function$;', i);
  return src.slice(i, j) + '$function$\n';
};
const BUILD_HEAD = 'CREATE OR REPLACE FUNCTION public.fn_mock_build(p_mock_test_id uuid, p_plan jsonb)';
const GUARD_HEAD = 'CREATE OR REPLACE FUNCTION public.fn_qf_guard_mock_question_version()';
const fnBody = (src, name) => {
  const i = src.indexOf(`FUNCTION public.${name}(`);
  return i < 0 ? '' : src.slice(i, src.indexOf('$function$;', i));
};

// ---------------------------------------------------------------- the 3 builder edits / the guard block (S-5 / S-6)
const EDIT_READ = ['    SELECT m.id, t.pattern_id INTO v_mock\n', '    SELECT m.id, m.medium, t.pattern_id INTO v_mock\n'];
const EDIT_CHECK = ['        SELECT c.eligible INTO v_have FROM public.fn_mock_section_counts(v_exam, ARRAY[v_ps.subject_id]) c;\n',
  '        -- MOCK-MEDIUM (163): eligible = in the mock\'s medium (a LANGUAGE section: any) and not in another mock of the exam + medium\n'
  + '        SELECT c.eligible INTO v_have FROM public.fn_mock_eligible_counts(p_mock_test_id, ARRAY[v_ps.subject_id]) c;\n'];
const EDIT_PICK = ['               AND public.fn_qf_version_is_servable(v.id)\n          ) e\n',
  '               AND public.fn_qf_version_is_servable(v.id)\n'
  + '               -- MOCK-MEDIUM (163): the mock\'s medium (a LANGUAGE section: any language) and never a question of another mock (Q7)\n'
  + '               AND public.fn_mock_medium_fits(v_mock.medium, v_ps.subject_id, v.language)\n'
  + '               AND NOT public.fn_mock_question_used_elsewhere(p_mock_test_id, v_exam, v_mock.medium, q.id)\n'
  + '          ) e\n'];

function s5(mig, m161 = SRC.m161) {
  const old = fnDef(m161, BUILD_HEAD);
  const now = fnDef(mig, BUILD_HEAD);
  if (!old || !now) return { ok: false, detail: 'builder missing' };
  let want = old;
  for (const [a, b] of [EDIT_READ, EDIT_CHECK, EDIT_PICK]) {
    if (want.split(a).length !== 2) return { ok: false, detail: `161 anchor not unique: ${a.slice(0, 60)}` };
    want = want.replace(a, b);
  }
  const shortFirst = now.indexOf("RAISE EXCEPTION 'MOCK_SHORT: %'") > 0 && now.indexOf("RAISE EXCEPTION 'MOCK_SHORT: %'") < now.indexOf('INSERT INTO public.mock_sections');
  return { ok: now === want && shortFirst && /SECURITY DEFINER/.test(now), detail: now === want ? `shortFirst ${shortFirst}` : 'the 163 builder is not the 161 builder + the 3 edits' };
}

const GUARD_DECL = '    v_medium text;\n';
function guardBlock(g) {
  const i = g.indexOf('    -- MOCK-MEDIUM (163): a mock with a medium');
  if (i < 0) return null;
  const j = g.indexOf('    END IF;\n', i) + '    END IF;\n'.length;
  return { i, j, text: g.slice(i, j) };
}
function s6(mig) {
  const old = fnDef(SRC.m160, GUARD_HEAD);
  const now = fnDef(mig, GUARD_HEAD);
  if (!old || !now) return { ok: false, detail: 'guard missing' };
  const b = guardBlock(now);
  if (!b) return { ok: false, detail: 'block missing' };
  const back = (now.slice(0, b.i) + now.slice(b.j)).replace(GUARD_DECL, '');
  const t = b.text;
  const rules = /SELECT m\.medium INTO v_medium FROM public\.mock_tests m WHERE m\.id = NEW\.mock_test_id;/.test(t)
    && /IF v_medium IS NOT NULL\n/.test(t)
    && /AND NOT EXISTS \(SELECT 1 FROM public\.mock_sections ms JOIN public\.canonical_taxonomy_nodes r ON r\.id = ms\.subject_id\s+WHERE ms\.id = NEW\.mock_section_id AND r\.subject_type = 'LANGUAGE'\)/.test(t)
    && /AND EXISTS \(SELECT 1 FROM public\.question_versions v WHERE v\.id = NEW\.question_version_id AND v\.language IS DISTINCT FROM v_medium\) THEN/.test(t)
    && /RAISE EXCEPTION 'MOCK_MEDIUM_MISMATCH:/.test(t);
  const order = now.indexOf('QF_EXAM_MISMATCH_IN_TEST') > 0 && now.indexOf('QF_EXAM_MISMATCH_IN_TEST') < b.i && b.j === now.lastIndexOf('    RETURN NEW;');
  return { ok: back === old && rules && order && now.includes(GUARD_DECL), detail: JSON.stringify({ same: back === old, rules, order }) };
}

function s2(mig) {
  const b = fnBody(mig, 'fn_mock_medium_fits');
  const head = /fn_mock_medium_fits\(p_medium text, p_subject_id uuid, p_language text\)\n RETURNS boolean\n LANGUAGE sql\n STABLE\n SET search_path TO ''\nAS \$function\$/.test(b);
  const rule = b.includes("    SELECT p_medium IS NULL\n        OR p_language = p_medium\n        OR EXISTS (SELECT 1 FROM public.canonical_taxonomy_nodes r WHERE r.id = p_subject_id AND r.subject_type = 'LANGUAGE');\n");
  return { ok: head && rule && !/SECURITY DEFINER/.test(b), detail: JSON.stringify({ head, rule }) };
}
function s3(mig) {
  const b = fnBody(mig, 'fn_mock_question_used_elsewhere');
  const lines = ['    SELECT public.fn_mock_in_full_series(p_mock_test_id) AND EXISTS (\n', 'WHERE ov.question_id = p_question_id\n', '           AND om.id <> p_mock_test_id\n', '           AND om.is_dynamic IS NOT TRUE\n',
    '           AND om.medium IS NOT DISTINCT FROM p_medium\n', '           AND COALESCE(oc.exam_id, ot.exam_id) = p_exam_id\n', '           AND public.fn_mock_in_full_series(om.id));\n'];
  const joins = /JOIN public\.question_versions ov ON ov\.id = mq\.question_version_id/.test(b) && /LEFT JOIN public\.exam_patterns op ON op\.id = ot\.pattern_id/.test(b) && /LEFT JOIN public\.exam_cycles oc ON oc\.id = op\.exam_cycle_id/.test(b);
  return { ok: lines.every((l) => b.includes(l)) && joins && /STABLE\n SET search_path TO ''/.test(b) && !/SECURITY DEFINER/.test(b), detail: JSON.stringify(lines.map((l) => b.includes(l))) };
}
function s3b(mig) {
  const b = fnBody(mig, 'fn_mock_in_full_series');
  const want = "fn_mock_in_full_series(p_mock_test_id uuid)\n RETURNS boolean\n LANGUAGE sql\n STABLE\n SET search_path TO ''\nAS $function$\n";
  const where = ['         WHERE m.id = p_mock_test_id\n', '           AND m.is_dynamic IS NOT TRUE\n', "           AND t.test_type = 'full_length'\n",
    "           AND t.slug NOT LIKE '%-daily-%' AND t.slug NOT LIKE '%-daily'\n", "           AND m.slug NOT LIKE '%-daily-%' AND m.slug NOT LIKE '%-daily'\n",
    "           AND t.slug <> 'ca-daily-quiz-template');\n"];
  const ok = b.includes(want) && /SELECT EXISTS \(\n\s+SELECT 1\n\s+FROM public\.mock_tests m\n\s+JOIN public\.mock_templates t ON t\.id = m\.template_id\n/.test(b) && where.every((l) => b.includes(l)) && !/SECURITY DEFINER/.test(b);
  return { ok, detail: JSON.stringify(where.map((l) => b.includes(l))) };
}
const LIST_HEAD = 'CREATE OR REPLACE FUNCTION public.fn_public_exam_mocks(p_exam_id uuid)';
const LIST_RESULT_145 = 'TABLE(id uuid, title text, duration_minutes integer, total_questions integer, total_marks numeric, is_free boolean, test_type text)';
/** the 145 public list (file text, CREATE OR REPLACE … $$;) and its body (prosrc = the text between AS $$ and $$) */
const list145 = (m145 = SRC.m145) => {
  const i = m145.indexOf(LIST_HEAD);
  const def = m145.slice(i, m145.indexOf('$$;', i) + 3);
  return { def, body: def.slice(def.indexOf('AS $$') + 5, def.lastIndexOf('$$')) };
};
function s14(mig, rb = SRC.rb) {
  const o = list145();
  const want = o.def.replace('CREATE OR REPLACE FUNCTION', 'CREATE FUNCTION')
    .replace('is_free boolean, test_type text)', 'is_free boolean, test_type text, medium text)')
    .replace('m.is_free, t.test_type::text\n', 'm.is_free, t.test_type::text, m.medium::text\n');
  const block = `DROP FUNCTION public.fn_public_exam_mocks(uuid);\n${want}\nREVOKE ALL ON FUNCTION public.fn_public_exam_mocks(uuid) FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION public.fn_public_exam_mocks(uuid) TO anon, authenticated, service_role;\n`;
  const defined = mig.includes(block) && (mig.match(/FUNCTION public\.fn_public_exam_mocks\(p_exam_id uuid\)/g) || []).length === 1;
  const last = /RETURNS TABLE \([^)]*, medium text\)\nLANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''\n/.test(mig) && /t\.test_type::text, m\.medium::text\n\s+FROM public\.mock_tests m/.test(mig);
  const pre = mig.slice(0, mig.indexOf('$pre$;'));
  const pin = pre.includes(`md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_public_exam_mocks(uuid)'::regprocedure)) <> '${md5(o.body)}'`)
    && pre.includes(`pg_get_function_result('public.fn_public_exam_mocks(uuid)'::regprocedure) <> '${LIST_RESULT_145}'`);
  const proof = mig.slice(mig.indexOf('DO $proof$'));
  const proved = proof.includes(`pg_get_function_result('public.fn_public_exam_mocks(uuid)'::regprocedure) <> '${LIST_RESULT_145.replace(')', ', medium text)')}'`)
    && /has_function_privilege\('anon', 'public\.fn_public_exam_mocks\(uuid\)', 'EXECUTE'\)/.test(proof) && /prosecdef FROM pg_proc WHERE oid = 'public\.fn_public_exam_mocks\(uuid\)'/.test(proof);
  const rbDef = o.def.replace('CREATE OR REPLACE FUNCTION', 'CREATE FUNCTION');
  const restored = rb.includes(`DROP FUNCTION public.fn_public_exam_mocks(uuid);\n${rbDef}\nREVOKE ALL ON FUNCTION public.fn_public_exam_mocks(uuid) FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION public.fn_public_exam_mocks(uuid) TO anon, authenticated, service_role;\n`)
    && rb.indexOf(rbDef) < rb.indexOf('DROP COLUMN medium') && rb.includes(`<> '${md5(o.body)}'`);
  return { ok: defined && last && pin && proved && restored, detail: JSON.stringify({ defined, last, pin, proved, restored }) };
}
function s4(mig) {
  const b = fnBody(mig, 'fn_mock_eligible_counts');
  const ok = /RETURNS TABLE\(subject_id uuid, in_medium integer, eligible integer\)/.test(b)
    && /SELECT m\.id, m\.medium, cy\.exam_id\s+FROM public\.mock_tests m/.test(b) && /WHERE m\.id = p_mock_test_id/.test(b)
    && /NOT public\.fn_mock_question_used_elsewhere\(mk\.id, mk\.exam_id, mk\.medium, q\.id\) AS unused/.test(b)
    && /JOIN public\.questions q ON q\.exam_id = mk\.exam_id AND q\.status = 'published'/.test(b)
    && /v\.is_current AND v\.lifecycle_status = 'PUBLISHED'/.test(b) && /public\.fn_qf_version_is_servable\(v\.id\)/.test(b)
    && /AND public\.fn_mock_medium_fits\(mk\.medium, s\.sid, v\.language\)/.test(b)
    && /\(SELECT count\(DISTINCT pool\.qid\)::int FROM pool WHERE pool\.sid = s\.sid\),\n\s+\(SELECT count\(DISTINCT pool\.qid\)::int FROM pool WHERE pool\.sid = s\.sid AND pool\.unused\)/.test(b)
    && !/SECURITY DEFINER/.test(b);
  return { ok };
}
function s7(mig) {
  const b = fnBody(mig, 'fn_mock_tests_medium_lock');
  const ok = /IF NEW\.medium IS DISTINCT FROM OLD\.medium\n\s+AND \(EXISTS \(SELECT 1 FROM public\.mock_sections ms WHERE ms\.mock_test_id = OLD\.id\)\n\s+OR EXISTS \(SELECT 1 FROM public\.mock_questions mq WHERE mq\.mock_test_id = OLD\.id\)\) THEN\n\s+RAISE EXCEPTION 'MEDIUM_LOCKED/.test(b)
    && /CREATE TRIGGER trg_mock_tests_medium_lock\n\s+BEFORE UPDATE OF medium ON public\.mock_tests\n\s+FOR EACH ROW EXECUTE FUNCTION public\.fn_mock_tests_medium_lock\(\);/.test(mig)
    && !/SECURITY DEFINER/.test(b);
  return { ok };
}
function s9(mig) {
  const pre = mig.slice(0, mig.indexOf('$pre$;'));
  const want = { build: md5(fnDef(SRC.m161, BUILD_HEAD)), guard: md5(fnDef(SRC.m160, GUARD_HEAD)) };
  const ok = pre.includes("filename = '20261208000161_section_choice_group.sql' AND status = 'APPLIED'") && pre.includes("filename = '20261208000162_syllabus_alias_guard.sql' AND status = 'APPLIED'")
    && /table_name = 'mock_tests' AND column_name = 'medium'\) THEN\n\s+RAISE EXCEPTION/.test(pre)
    && pre.includes(`md5(pg_get_functiondef('public.fn_mock_build(uuid,jsonb)'::regprocedure)) <> '${want.build}'`)
    && pre.includes(`md5(pg_get_functiondef('public.fn_qf_guard_mock_question_version()'::regprocedure)) <> '${want.guard}'`);
  return { ok, detail: JSON.stringify(want) };
}
function s10(rb) {
  const b = fnDef(SRC.m161, BUILD_HEAD);
  const g = fnDef(SRC.m160, GUARD_HEAD);
  const proof = rb.slice(rb.indexOf('DO $proof$'));
  const refuse = /DO \$pre\$\nBEGIN\n\s+IF EXISTS \(SELECT 1 FROM public\.mock_tests WHERE medium IS NOT NULL\) THEN\n\s+RAISE EXCEPTION/.test(rb);
  const bodies = rb.includes(`${b};\n`) && rb.includes(`${g};\n`);
  const pins = proof.includes(`<> '${md5(b)}'`) && proof.includes(`<> '${md5(g)}'`);
  const drops = ['DROP TRIGGER IF EXISTS trg_mock_tests_medium_lock ON public.mock_tests;', 'DROP FUNCTION IF EXISTS public.fn_mock_tests_medium_lock();', 'DROP FUNCTION IF EXISTS public.fn_mock_eligible_counts(uuid, uuid[]);',
    'DROP FUNCTION IF EXISTS public.fn_mock_question_used_elsewhere(uuid, uuid, text, uuid);', 'DROP FUNCTION IF EXISTS public.fn_mock_in_full_series(uuid);', 'DROP FUNCTION IF EXISTS public.fn_mock_medium_fits(text, uuid, text);', 'ALTER TABLE public.mock_tests DROP COLUMN medium;'].every((x) => rb.includes(x))
    && rb.indexOf('DROP FUNCTION IF EXISTS public.fn_mock_question_used_elsewhere(') < rb.indexOf('DROP FUNCTION IF EXISTS public.fn_mock_in_full_series(')
    && /to_regprocedure\('public\.fn_mock_in_full_series\(uuid\)'\) IS NOT NULL/.test(rb.slice(rb.indexOf('DO $proof$')));
  const order = rb.indexOf('$pre$;') < rb.indexOf('DROP TRIGGER') && rb.indexOf(b) < rb.indexOf('DROP FUNCTION IF EXISTS public.fn_mock_eligible_counts') && rb.indexOf(g) < rb.indexOf('DROP COLUMN medium');
  return { ok: refuse && bodies && pins && drops && order && /ROLLBACK-CHAIN: run first: none/.test(rb) && !/^\s*(BEGIN|COMMIT);/m.test(rb), detail: JSON.stringify({ refuse, bodies, pins, drops, order }) };
}
const MOCK_SAFETY_ANCHORS = ['       FOR UPDATE OF m;', 'v_ps.marks_per_question, v_ps.negative_mark)\n        RETURNING id INTO v_sec;', 'v_q + e.rn, v_ps.marks_per_question, v_ps.negative_mark', 'IF v_grp IS NULL OR NOT (v_grp = ANY (v_counted)) THEN'];
function s13(mig) {
  const b = fnDef(mig, BUILD_HEAD) || '';
  const anchors = MOCK_SAFETY_ANCHORS.every((a) => b.includes(a));
  const liveAnchors = ['        OR p_language = p_medium\n', "        OR EXISTS (SELECT 1 FROM public.canonical_taxonomy_nodes r WHERE r.id = p_subject_id AND r.subject_type = 'LANGUAGE');",
    "RAISE EXCEPTION 'MOCK_MEDIUM_MISMATCH", "RAISE EXCEPTION 'MEDIUM_LOCKED", '           AND om.id <> p_mock_test_id\n',
    // NC-6 / NC-7 (MOCK-MEDIUM-LIVE) redefine these exact lines
    '    SELECT public.fn_mock_in_full_series(p_mock_test_id) AND EXISTS (', '           AND public.fn_mock_in_full_series(om.id));', "       AND m.status = 'published'\n"].every((a) => mig.includes(a));
  const e2 = /\/000163_mock_medium\\\.sql\$\//.test(SRC.e2);
  const ms = SRC.mockSafetyLive.slice(SRC.mockSafetyLive.indexOf("// MOCK-MEDIUM (163, Q7)"));
  const freshMs = /publishQaQuestion\(q, TA, admin, 'MOCK-SAFETY A3'\);\n\s+await publishQaQuestion\(q, TA, admin, 'MOCK-SAFETY A4'\);\n\s+await publishQaQuestion\(q, TB, admin, 'MOCK-SAFETY B2'\);/.test(ms);
  const freshScg = (SRC.scgLive.match(/publishQaQuestion\(q, T[ABC], admin, `SCG [ABC]-fresh-\$\{sp \+ 1\}`\)/g) || []).length === 5;
  const lang = /publishQaQuestion\(q, topicId, actorId, tag, \{ examId = null, language = 'en' \} = \{\}\)/.test(SRC.qaCourse) && /difficulty: 'medium', language,/.test(SRC.qaCourse);
  return { ok: anchors && liveAnchors && e2 && freshMs && freshScg && lang, detail: JSON.stringify({ anchors, liveAnchors, e2, freshMs, freshScg, lang }) };
}

// ---------------------------------------------------------------- pure checks as functions of the source
function p2(text) {
  const M = loadText(F.medium, text);
  const L = [{ id: 'e', medium: 'en' }, { id: 'h', medium: 'hi' }, { id: 'n', medium: null }, { id: 'u' }];
  const show = (f) => L.filter((m) => M.matchesMedium(m, f)).map((m) => m.id).join();
  return { ok: show('all') === 'e,h,n,u' && show('en') === 'e,n,u' && show('hi') === 'h,n,u', detail: JSON.stringify({ all: show('all'), en: show('en'), hi: show('hi') }) };
}
function p3(text) {
  const M = loadText(F.medium, text);
  const both = ['en', 'hi'];
  const cases = [
    [{ latestAttemptMedium: 'hi', languagePreference: 'en', offered: both }, 'hi'],
    [{ latestAttemptMedium: null, languagePreference: 'hi', offered: both }, 'hi'],
    [{ latestAttemptMedium: null, languagePreference: 'EN ', offered: both }, 'en'],
    [{ latestAttemptMedium: null, languagePreference: 'hinglish', offered: both }, 'all'],
    [{ latestAttemptMedium: null, languagePreference: null, offered: both }, 'all'],
    [{ latestAttemptMedium: 'hi', languagePreference: 'en', offered: ['hi'] }, 'all'],
    [{ latestAttemptMedium: 'en', languagePreference: 'hi', offered: both }, 'en'],
  ];
  const got = cases.map(([i]) => M.preselectMedium(i));
  return { ok: cases.every(([, w], k) => got[k] === w), detail: JSON.stringify(got) };
}
function a1(readiness) {
  const ok = /static async mockCounts\(mockTestId: string, subjectIds: string\[\]/.test(readiness)
    && /sb\.rpc\("fn_mock_eligible_counts", \{ p_mock_test_id: mockTestId, p_subject_ids: ids \}\)/.test(readiness)
    && /if \(error\) throw new Error\("MOCK_ELIGIBLE_COUNTS_READ_FAILED"\);/.test(readiness)
    && /\.select\("id, slug, status, is_dynamic, medium, template_id, mock_templates\(id, pattern_id, test_type, description\)"\)/.test(readiness)
    && /MockReadinessService\.mockCounts\(mockTestId, plan\.map\(\(p\) => p\.subjectId\), sb\),\n\s+\]\);/.test(readiness)
    && /const c = counts\.get\(p\.subjectId\) \?\? \{ inMedium: 0, eligible: 0 \};/.test(readiness)
    && /eligible: c\.eligible, inMedium: c\.inMedium, inBank: bank\.get\(p\.subjectId\)\?\.inBank \?\? 0, short: Math\.max\(0, p\.required - c\.eligible\)/.test(readiness)
    && /shortMessage\(sections, medium\)/.test(readiness) && /shortFromDbError\(error\.message\) \?\? mediumErrorMessage\(error\.message\) \?\?/.test(readiness)
    && /static async sectionCounts\(/.test(readiness);
  return { ok };
}
function a2(actions) {
  const create = actions.slice(actions.indexOf('export async function createMockTestAction'), actions.indexOf('export async function updateMockTestAction'));
  const update = actions.slice(actions.indexOf('export async function updateMockTestAction'));
  const upd = update.slice(0, update.indexOf('\nexport async function', 10));
  const ok = /const medium = parseMedium\(formData\.get\("medium"\)\);/.test(create) && /\n\s+medium,\n/.test(create)
    && /const mediumSent = formData\.has\("medium"\);/.test(upd) && /\.\.\.\(mediumSent \? \{ medium \} : \{\}\)/.test(upd)
    && /if \(error && mediumErrorMessage\(error\.message\)\) return actionFailure\("VALIDATION", mediumErrorMessage\(error\.message\)!\);/.test(upd);
  return { ok };
}
function a5(home, page, reads, server, filter) {
  // MOCK-MEDIUM item 3 (owner): the medium comes from the PAY-1 public list (fn_public_exam_mocks) through the session
  // client — no service-role / admin read on the public exam page
  const readOk = !/publishedMockMedia|\.select\("id, medium"\)/.test(reads)
    && /const \{ data, error \} = await supabase\.rpc\("fn_public_exam_mocks", \{ p_exam_id: examId \}\);/.test(server) && /const supabase = await createServerSupabaseClient\(\);/.test(server)
    && /medium: parseMedium\(m\.medium\),/.test(server);
  const noAdmin = (t) => !/createAdminServerSupabaseClient|SUPABASE_SERVICE_ROLE|service_role|@\/lib\/mocks\/server-reads|publishedMockMedia|withMedia/.test(t);
  const pageOk = noAdmin(page) && /\n\s+examMocks\(exam\.id\),\n/.test(page)
    && /const medium = user\.signedIn \? preselectMedium\(\{ latestAttemptMedium: latestMedium, languagePreference: language, offered: mediaInList\(mocks\) \}\) : "all";/.test(page)
    && /mocks\.find\(\(m\) => m\.id === user\.latestMockId\)\?\.medium/.test(page) && /<ExamMocks mocks=\{mocks\} statuses=\{user\.signedIn \? user\.statuses : null\} medium=\{medium\} \/>/.test(page);
  const serverOk = /latestMockId: latestAttemptMockId\(rows\)/.test(server) && noAdmin(server);
  const homeOk = /const filtered = mediaInList\(mocks\)\.length === 2;/.test(home) && /<MockMediumFilter initial=\{medium \?\? "all"\}/.test(home) && /\{m\.medium && <Badge tone="neutral">\{C\.mocks\.medium\[m\.medium\]\}<\/Badge>\}/.test(home);
  const filterOk = /^"use client";/.test(filter) && /matchesMedium\(/.test(filter) && /aria-pressed=/.test(filter);
  return { ok: readOk && pageOk && serverOk && homeOk && filterOk, detail: JSON.stringify({ readOk, pageOk, serverOk, homeOk, filterOk }) };
}
// the Hindi subject's 12 topics (name -> slug), read-only from the database 2026-12-09; a mapped label must be one of these names EXACTLY
const HINDI_TOPICS = {
  'Upsarg and Pratyay': 'upsarg-and-pratyay', Samas: 'samas', Sandhi: 'sandhi',
  'Sentence Structure and Transformation': 'sentence-structure-and-transformation', 'Word Classification': 'word-classification',
  'Hindi Grammar': 'hindi-grammar', 'Fill in the Blanks': 'fill-in-the-blanks', 'Sentence Correction': 'sentence-correction',
  Spelling: 'spelling', 'Idioms and Proverbs': 'idioms-and-proverbs', Vocabulary: 'vocabulary', 'Reading Comprehension': 'reading-comprehension',
};
// the owner's Hindi.csv mapping (2026-12-09), pinned in full: CSV label → [topic name, subtopic name | null, topic slug,
// subtopic slug | null]; the subtopics were checked read-only (active, exactly once under their topic in the Hindi subject)
const HINDI_MAP = {
  Comprehension: ['Reading Comprehension', 'Passage Understanding', 'reading-comprehension', 'passage-understanding'],
  Synonyms: ['Vocabulary', 'Synonyms', 'vocabulary', 'synonyms'],
  Antonyms: ['Vocabulary', 'Antonyms', 'vocabulary', 'antonyms'],
  'One Word Substitution': ['Vocabulary', 'One Word Substitution', 'vocabulary', 'one-word-substitution'],
  'Idioms & Phrases': ['Idioms and Proverbs', 'Idioms', 'idioms-and-proverbs', 'idioms'],
  'Error Spotting': ['Sentence Correction', 'Grammatical Sentence Correction', 'sentence-correction', 'grammatical-sentence-correction'],
  'Sentence Rearrangement': ['Sentence Structure and Transformation', 'Sentence Rearrangement', 'sentence-structure-and-transformation', 'sentence-rearrangement'],
  'Fill in the Blanks': ['Fill in the Blanks', null, 'fill-in-the-blanks', null],
  Spelling: ['Spelling', null, 'spelling', null],
};
const HINDI_SKIP = ['Classification', 'History'];
function a7(mapText, importer) {
  let map;
  try { map = JSON.parse(mapText); } catch { map = null; }
  const h = map && (map['Hindi.csv'] || (map.files && map.files['Hindi.csv']));
  const sameKeys = (o, keys) => Boolean(o) && typeof o === 'object' && Object.keys(o).sort().join('|') === [...keys].sort().join('|');
  const entryOk = ([label, v]) => {
    const pin = HINDI_MAP[label];
    if (!pin || HINDI_TOPICS[pin[0]] !== pin[2]) return false; // the topic is one of the 12 Hindi topics, by exact name → slug
    if (pin[1] === null) return v === pin[2];
    return sameKeys(v, ['topic', 'subtopic']) && v.topic === pin[2] && v.subtopic === pin[3];
  };
  const mapOk = Boolean(h) && h.subject === 'Hindi' && sameKeys(h.topics, Object.keys(HINDI_MAP)) && Object.entries(h.topics).every(entryOk)
    && sameKeys(h.skip, HINDI_SKIP) && !HINDI_SKIP.some((l) => Object.prototype.hasOwnProperty.call(h.topics, l));
  const sub = /\n\s+\.\.\.\(r\.subtopicSlug \? \{ subtopic: r\.subtopicSlug \} : \{\}\),/.test(importer)
    && /r\.subtopicSlug = target\.subtopic;/.test(importer)
    && /else if \(typeof map\.topics\[r\.topicLabel\] !== 'string' && !mapTarget\(map\.topics\[r\.topicLabel\]\)\) r\.skip = 'UNMAPPED_SUBTOPIC';/.test(importer)
    && /return topic && subtopic \? \{ topic, subtopic \} : null;/.test(importer)
    && /r\.skip = \/Subtopic '\[\^'\]\*' not found under topic\/\.test\(e\) \|\| \/QF_SUBTOPIC_INVALID\|does not belong to the target topic\/\.test\(e\) \? 'SUBTOPIC_NOT_IN_TOPIC'/.test(importer)
    && /unmappedTopicRows: unmappedTopicRows\(rows\),/.test(importer) && /e\.rows\.push\(r\.line\);/.test(importer)
    && !/rows\.push\(r\.(stem|explanation)/.test(importer);
  const resolver = SRC.resolver;
  const underTopic = /\.from\('subtopics'\)\n\s+\.select\('id, name, slug, is_active'\)\n\s+\.eq\('topic_id', topicId\)/.test(resolver) && /not found under topic/.test(resolver)
    && /subtopic: firstOf\(r, \['subtopic', 'subtopic_slug'\]\),/.test(SRC.csvImporter);
  const skip = importer.indexOf("if (DRAFT_ONLY) { r.final = 'DRAFT'; committed.draftOnly++; continue; }");
  const move = importer.indexOf("p_to: 'IN_REVIEW'");
  const importOk = /const DRAFT_ONLY = flag\('draft-only'\);/.test(importer) && /if \(DRAFT_ONLY && !COMMIT\) throw new Error\(/.test(importer) && skip > 0 && move > skip
    && /wouldGoInReview: DRAFT_ONLY \? 0 :/.test(importer);
  return { ok: mapOk && sub && underTopic && importOk, detail: JSON.stringify({ mapOk, sub, underTopic, importOk, skip, move }) };
}

(async () => {
try {
  const M = loadText(F.medium, SRC.medium);
  const P = loadText(F.plan, SRC.plan);
  let r;

  // ---------------------------------------------------------------- pure
  check('P-1 parseMedium / mediumLabel / mediaInList',
    M.parseMedium('hi') === 'hi' && M.parseMedium(' EN ') === 'en' && M.parseMedium('') === null && M.parseMedium('hinglish') === null && M.parseMedium(null) === null
      && M.mediumLabel('hi') === 'Hindi medium' && M.mediumLabel(null) === null
      && M.mediaInList([{ medium: 'hi' }, { medium: null }, { medium: 'en' }]).join() === 'en,hi' && M.mediaInList([{ medium: 'hi' }, {}]).join() === 'hi');
  r = p2(SRC.medium); check('P-2 matchesMedium: "all" every mock; a medium its own + the no-medium mocks, never the other medium', r.ok, r.detail);
  r = p3(SRC.medium); check('P-3 preselectMedium (Q3): latest attempt → preference (en / hi) → "all"; < 2 media offered → "all"', r.ok, r.detail);
  {
    const got = M.latestAttemptMockId([
      { id: 'a1', mockTestId: 'm1', startedAt: '2026-12-01T10:00:00Z' }, { id: 'a3', mockTestId: 'm3', startedAt: '2026-12-02T10:00:00Z' },
      { id: 'a2', mockTestId: 'm2', startedAt: '2026-12-02T10:00:00Z' }, { id: 'a9', mockTestId: 'm9', startedAt: null },
    ]);
    check('P-4 latestAttemptMockId: the latest start, ties → the greater id, no start ignored; none → null', got === 'm3' && M.latestAttemptMockId([]) === null && M.latestAttemptMockId([{ id: 'x', mockTestId: 'm', startedAt: null }]) === null, got);
  }
  check('P-5 mediumErrorMessage maps MEDIUM_LOCKED / MOCK_MEDIUM_MISMATCH only; withMedia is gone (the public list carries medium)',
    typeof M.withMedia === 'undefined' && /cannot change once the mock is built/.test(M.mediumErrorMessage('ERROR: MEDIUM_LOCKED: x')) && /another language/.test(M.mediumErrorMessage('MOCK_MEDIUM_MISMATCH: v')) && M.mediumErrorMessage('MOCK_SHORT: []') === null);
  {
    const secs = [{ name: 'Reasoning', required: 20, eligible: 3, inBank: 30, short: 17 }, { name: 'GK', required: 5, eligible: 9, inBank: 9, short: 0 }];
    const plain = P.shortMessage(secs);
    const hi = P.shortMessage(secs, 'hi');
    const reused = P.shortMessage([{ ...secs[0], inMedium: 25 }], 'en');
    const notReused = P.shortMessage([{ ...secs[0], inMedium: 3 }], 'en');
    check('P-6 shortMessage: no medium → unchanged; "in Hindi medium"; the no-reuse note only when in_medium > eligible',
      plain === 'Short of questions: Reasoning needs 20, has 3 published.' && hi === 'Short of questions: Reasoning needs 20, has 3 published in Hindi medium.'
        && reused === 'Short of questions: Reasoning needs 20, has 3 published in English medium. Questions already in another mock of this exam are not reused.'
        && notReused === 'Short of questions: Reasoning needs 20, has 3 published in English medium.' && P.shortMessage([secs[1]], 'hi') === null,
      JSON.stringify({ plain, hi, reused, notReused }));
  }

  // ---------------------------------------------------------------- migration 163
  const MIG = SRC.mig;
  check('S-1 mock_tests.medium text CHECK (en / hi), nullable, no default', MIG.includes("ALTER TABLE public.mock_tests\n    ADD COLUMN medium text CONSTRAINT chk_mock_tests_medium CHECK (medium IN ('en', 'hi'));") && !/medium text[^;]*(DEFAULT|NOT NULL)/.test(MIG));
  r = s2(MIG); check('S-2 fn_mock_medium_fits = NULL medium OR the language OR a LANGUAGE root; INVOKER STABLE search_path \'\'', r.ok, r.detail);
  r = s3(MIG); check('S-3 fn_mock_question_used_elsewhere: another static mock, same exam (pattern / template), same medium (NULL its own group)', r.ok, r.detail);
  r = s3b(MIG); check('S-3b fn_mock_in_full_series: static, full_length template, not a Daily Mock (template / mock slug -daily-), not the CA quiz; INVOKER STABLE search_path \'\'', r.ok, r.detail);
  r = s4(MIG); check('S-4 fn_mock_eligible_counts: the mock\'s exam + medium; in_medium before / eligible after the no-reuse rule', r.ok);
  r = s5(MIG); check('S-5 fn_mock_build = the 161 builder + exactly the 3 edits (byte-exact); MOCK_SHORT before the first insert', r.ok, r.detail);
  r = s6(MIG); check('S-6 the guard = the 160 guard + the MOCK_MEDIUM_MISMATCH block (LANGUAGE section exempt), byte-exact', r.ok, r.detail);
  r = s7(MIG); check('S-7 the lock: BEFORE UPDATE OF medium; sections / questions exist → MEDIUM_LOCKED; INVOKER', r.ok);
  {
    const sigs = ['fn_mock_medium_fits(text, uuid, text)', 'fn_mock_question_used_elsewhere(uuid, uuid, text, uuid)', 'fn_mock_eligible_counts(uuid, uuid[])', 'fn_mock_in_full_series(uuid)', 'fn_mock_tests_medium_lock()'];
    const revoke = sigs.every((s) => MIG.includes(`REVOKE ALL ON FUNCTION public.${s} FROM PUBLIC, anon, authenticated;`));
    const grant = sigs.slice(0, 4).every((s) => MIG.includes(`GRANT EXECUTE ON FUNCTION public.${s} TO service_role;`)) && !MIG.includes('GRANT EXECUTE ON FUNCTION public.fn_mock_tests_medium_lock');
    // code only (comments mention SECURITY DEFINER): the 2 replaced functions + the re-created public list, nothing else
    const code = MIG.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');
    const definers = (code.match(/SECURITY DEFINER/g) || []).length;
    const replacedDefiners = (fnDef(MIG, BUILD_HEAD).match(/SECURITY DEFINER/g) || []).length + (fnDef(MIG, GUARD_HEAD).match(/SECURITY DEFINER/g) || []).length;
    // the ONE client grant is the re-created PAY-1 public list (its 145 grant, unchanged)
    const clientGrants = (MIG.match(/GRANT [^;]*TO [^;]*(anon|authenticated|PUBLIC)[^;]*;/gi) || []);
    const noClient = clientGrants.length === 1 && clientGrants[0] === 'GRANT EXECUTE ON FUNCTION public.fn_public_exam_mocks(uuid) TO anon, authenticated, service_role;' && !/ALTER FUNCTION/.test(MIG);
    check('S-8 grants: the 5 new functions INVOKER + REVOKEd from PUBLIC / anon / authenticated; counter + rules + full-series test service_role; the only client grant = the public list\'s 145 grant; DEFINER only on the 2 replaced + the public list',
      revoke && grant && noClient && replacedDefiners === 2 && definers === 3 && !/BEGIN;|COMMIT;/.test(MIG),
      JSON.stringify({ revoke, grant, noClient, clientGrants, replacedDefiners, definers }));
  }
  r = s14(MIG); check('S-14 fn_public_exam_mocks = the 145 definition + medium LAST (DROP + CREATE, same class / grants); preflight pins the 145 prosrc md5 + result type; rollback restores 145 before the column drop', r.ok, r.detail);
  r = s9(MIG); check('S-9 preflight: 161 + 162 APPLIED, column absent, md5 pins = the 161 builder / 160 guard (computed here)', r.ok, r.detail);
  r = s10(SRC.rb); check('S-10 rollback: refuses while a mock has a medium; restores 161 / 160 byte-exactly; proof md5s; drops after the restore', r.ok, r.detail);
  {
    const p = MIG.slice(MIG.indexOf('DO $proof$'));
    const ok = /prosecdef FROM pg_proc WHERE oid = f::regprocedure\)\n\s+OR has_function_privilege\('anon', f, 'EXECUTE'\) OR has_function_privilege\('authenticated', f, 'EXECUTE'\)/.test(p)
      && /tgname = 'trg_mock_tests_medium_lock'/.test(p) && /position\('MOCK_MEDIUM_MISMATCH' IN/.test(p) && /position\('QF_EXAM_MISMATCH_IN_TEST' IN/.test(p)
      && /position\('fn_mock_medium_fits' IN/.test(p) && /position\('fn_mock_question_used_elsewhere' IN/.test(p)
      && p.includes("position('public.fn_mock_in_full_series(p_mock_test_id) AND EXISTS' IN") && p.includes("position('AND public.fn_mock_in_full_series(om.id)' IN")
      && p.includes("'public.fn_mock_in_full_series(uuid)'] LOOP") && p.includes("has_function_privilege('service_role', 'public.fn_mock_in_full_series(uuid)', 'EXECUTE')")
      && /EXISTS \(SELECT 1 FROM public\.mock_tests WHERE medium IS NOT NULL\)/.test(p) && /m\.status = 'published' AND NOT m\.is_dynamic AND NOT \(public\.fn_mock_build_state\(m\.id\) ->> 'complete'\)::boolean/.test(p);
    check('S-11 the proof: INVOKER / grants, DEFINER kept, trigger, rules in builder + guard, no medium, every published static mock complete', ok);
  }
  {
    let a;
    try { a = JSON.parse(SRC.allow); } catch { a = null; }
    const ok = a && a.rules.some((x) => /^MOCK-MEDIUM \(migration 163/.test(x) && /NO new SECURITY DEFINER/.test(x) && /fn_mock_in_full_series/.test(x) && /fn_public_exam_mocks \(A, migration 145\) is re-created/.test(x))
      // 135 after 163 + the LATER reviewed raises, each with its rule line (QUESTION-SUBTOPIC-MAP 164: +1)
      && a.max.total === 135 + (a.rules.some((x) => /^QUESTION-SUBTOPIC-MAP \(migration 164, owner Step 0 decisions 2026-12-09\): max total raised by exactly 1 and B-service by 1 for fn_question_subtopic_apply /.test(x)) ? 1 : 0)
        + (a.rules.some((x) => /^SECURITY-HARDENING \(migration 167, owner answers 2026-12-10\): max total raised by exactly 1 and B-service by 1 for fn_qa_fixture_purge_questions /.test(x)) ? 1 : 0) // SECURITY-HARDENING 167: +1
        + (a.rules.some((x) => /^RBAC-FIX 178 \(owner decisions 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md\): max total \/ client_executable_callable \/ A raised by exactly 6 for fn_is_owner, /.test(x)) ? 7 : 0) // RBAC-FIX 178: +7
        + (a.rules.some((x) => /^RBAC-FIX 179 \(owner GO 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md §4b\/§7\/§9\): max total raised by exactly 5 /.test(x)) ? 5 : 0) // RBAC-FIX 179: +5
        + (a.rules.some((x) => /^RBAC-RB 180 \(owner GO 20 Dec 2026, docs\/auth\/RBAC_FIX_DESIGN\.md §13\): max total \/ client_executable_callable \/ A raised by exactly 2 for fn_team_overview and fn_team_find_account /.test(x)) ? 2 : 0) // RBAC-RB 180: +2
        + (a.rules.some((x) => /^PRIVACY-1 181 \(owner decision #123, mockup #127 approved 21 Dec 2026, docs\/legal\/ACCOUNT_DELETION_DESIGN_2\.md\): max total \/ client_executable_callable \/ A raised by exactly 3 /.test(x)) ? 4 : 0) // PRIVACY-1 181: +4
        + (a.rules.some((x) => /^PAY-1 P1 \(migration 182, owner change B 21 Dec 2026 pre-approved at most 3 new functions; owner 21 Dec: nothing for anon\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_pro_quote /.test(x)) ? 3 : 0) // PAY-1 P1 182: +3
        - (a.rules.some((x) => /^PAY-1 P1 apply \(migration 182\): max total and B-service lowered by exactly 1 for the 4-argument fn_create_pro_order /.test(x)) ? 1 : 0) // PAY-1 P1 apply: −1 (the 4-argument order entry removed)
        + (a.rules.some((x) => /^ONBOARD-1 Phase C \(migration 183, owner approval 2026-12-21\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_save_study_plan /.test(x)) ? 1 : 0) // ONBOARD-1 Phase C 183: +1
        + (a.rules.some((x) => /^OTP-ATTEMPT-LIMIT \(migration 186, owner 2026-12-25\): max total raised by exactly 1 and B-service by 1 for fn_otp_attempt /.test(x)) ? 1 : 0) // OTP-ATTEMPT-LIMIT 186: +1
        + (a.rules.some((x) => /^SIGNED-IN-DEVICES \(migration 189, owner 2026-12-26\): max total \/ client_executable_callable \/ A raised by exactly 2 for fn_my_sessions and fn_sign_out_session /.test(x)) ? 2 : 0) // SIGNED-IN-DEVICES 189: +2
        + (a.rules.some((x) => /^MOCK-RULES 2a \(migration 193, owner go 2026-12-27\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_set_free_limits_enabled /.test(x)) ? 1 : 0) // MOCK-RULES 2a 193: +1
        + (a.rules.some((x) => /^TOPIC-MASTERY-1 \(migration 197, owner 2026-12-31\): max total \/ client_executable_callable \/ A raised by exactly 1 for fn_topic_status /.test(x)) ? 1 : 0) // TOPIC-MASTERY-1 197: +1
      && ['fn_mock_build(p_mock_test_id uuid, p_plan jsonb)', 'fn_qf_guard_mock_question_version()', 'fn_public_exam_mocks(p_exam_id uuid)'].every((k) => a.functions[k])
      && /145/.test(a.functions['fn_public_exam_mocks(p_exam_id uuid)'].reason) && /MOCK-MEDIUM \(migration 163\): \+ medium/.test(a.functions['fn_public_exam_mocks(p_exam_id uuid)'].reason)
      && !Object.keys(a.functions).some((k) => /medium|eligible_counts|used_elsewhere|full_series/.test(k));
    check('S-12 the allow-list records 163: NO new SECURITY DEFINER, max total 135, the 2 replaced entries + the re-created public list kept', Boolean(ok));
  }
  r = s13(MIG); check('S-13 PINNED-GATES-1: MOCK-SAFETY-LIVE anchors in the 163 builder; MOCK-MEDIUM-LIVE NC anchors in 163; E2 OWN lists 163; fresh questions for 2nd mocks (Q7)', r.ok, r.detail);

  // ---------------------------------------------------------------- app
  r = a1(SRC.readiness); check('A-1 readiness: the mock\'s own counter (fn_mock_eligible_counts) + shortMessage(sections, medium); publish maps the medium errors', r.ok);
  r = a2(SRC.actions); check('A-2 admin actions: create writes medium; update only when sent; MEDIUM_LOCKED → VALIDATION sentence', r.ok);
  check('A-3 admin form: medium select (none / en / hi) in create + edit; the list label; the admin service reads medium',
    /<select id="mt-new-medium" name="medium" defaultValue=\{""\} className=\{studioControl\} data-mock-medium-field="">\n\s+<option value="">None — every language<\/option>\n\s+<option value="en">English medium<\/option>\n\s+<option value="hi">Hindi medium<\/option>\n\s+<\/select>/.test(SRC.form)
      && /<select id="mt-edit-medium" name="medium" defaultValue=\{editingMock\.medium \?\? ""\} className=\{studioControl\} data-mock-medium-field="">\n\s+<option value="">None — every language<\/option>\n\s+<option value="en">English medium<\/option>\n\s+<option value="hi">Hindi medium<\/option>\n\s+<\/select>/.test(SRC.form)
      && !/MediumOptions|\bMEDIA\b/.test(SRC.form)
      && /\{mock\.medium \? ` · \$\{MEDIUM_LABEL\[mock\.medium\]\}` : ""\}/.test(SRC.form)
      // ADMIN-UX-12 (owner D1): the admin list also reads updated_at + the attempts count (same query); medium still read
      && /select\("id, title, slug, duration_minutes, total_questions, total_marks, status, created_at, updated_at, template_id, medium, test_attempts\(count\)"\)/.test(SRC.adminSvc));
  check('A-4 instructions page: the medium label; the assessment service reads medium',
    /created_for_user_id, medium, mock_templates/.test(SRC.assessment) && /medium: t\.medium === "en" \|\| t\.medium === "hi" \? t\.medium : null/.test(SRC.assessment)
      && /\{data\.test\.medium && \(\n\s+<Badge variant="outline" className="text-xs" data-mock-medium=\{data\.test\.medium\}>\n\s+\{MEDIUM_LABEL\[data\.test\.medium\]\}/.test(SRC.instr));
  r = a5(SRC.home, SRC.examPage, SRC.reads, SRC.examServer, read(F.filter)); check('A-5 exam page: medium from the PUBLIC list (fn_public_exam_mocks, session client); no admin / service-role read in the page or exam-page-server; Q3 preselect (signed out "all"); filter only with both media', r.ok, r.detail);
  {
    const mt = SRC.types.slice(SRC.types.indexOf('      mock_tests: {'), SRC.types.indexOf('Relationships', SRC.types.indexOf('      mock_tests: {')));
    check('A-6 types/database.ts: mock_tests.medium (Row / Insert / Update) + the 3 callable functions',
      (mt.match(/\n\s+medium\??: string \| null/g) || []).length === 3 && /fn_mock_eligible_counts: \{\n\s+Args: \{ p_mock_test_id: string; p_subject_ids: string\[\] \}/.test(SRC.types)
        && /fn_mock_medium_fits: \{/.test(SRC.types) && /fn_mock_question_used_elsewhere: \{/.test(SRC.types) && !/fn_mock_tests_medium_lock/.test(SRC.types)
        && /fn_mock_in_full_series: \{\n\s+Args: \{ p_mock_test_id: string \}\n\s+Returns: boolean/.test(SRC.types)
        && /fn_public_exam_mocks: \{\n\s+Args: \{ p_exam_id: string \}\n\s+Returns: \{\n\s+duration_minutes: number\n\s+id: string\n\s+is_free: boolean\n\s+medium: string\n/.test(SRC.types)
        && /medium\?: "en" \| "hi" \| null;/.test(SRC.examTypes) && /medium: \{ legend: "Show mocks in", all: "All", en: "English medium", hi: "Hindi medium" \}/.test(SRC.content));
  }
  r = a7(SRC.topicMap, SRC.importer); check('A-7 Hindi.csv: the owner mapping pinned in full (9 labels → topic › subtopic; Classification / History skipped); subtopic sent + resolved under the topic only (SUBTOPIC_NOT_IN_TOPIC / UNMAPPED_SUBTOPIC); unmapped rows by row number only; --draft-only keeps DRAFT', r.ok, r.detail);
  {
    const caps = JSON.parse(SRC.caps);
    const db = SRC.ci.slice(SRC.ci.indexOf("if: matrix.shard == 'db'"), SRC.ci.indexOf("if: matrix.shard == 'dbfree'"))
      // CI-LEAN-2: the db object group runs as two sequential shards — db (live-gates) then dbtail (live-gates-tail)
      + SRC.ci.slice(SRC.ci.indexOf("if: matrix.shard == 'dbtail'"), SRC.ci.indexOf('\n      - name: Orphan-session check', SRC.ci.indexOf("if: matrix.shard == 'dbtail'")));
    const L = SRC.live;
    const live = L.indexOf("require('../db/safe-net.cjs')") > 0 && L.indexOf("require('../db/safe-net.cjs')") < L.indexOf("require('pg')") && /withLiveTransaction\(c, async/.test(L) && /process\.argv\.includes\('--pre'\)/.test(L)
      && ['MM-0 ', 'MM-0b ', 'MM-1 ', 'MM-2 ', 'MM-3 ', 'MM-4 ', 'MM-4b ', 'MM-5 ', 'MM-6 ', 'MM-7 ', 'MM-8 ', 'MM-9 ', 'MM-10 ', 'NC-1 ', 'NC-2 ', 'NC-3 ', 'NC-4 ', 'NC-5 ', 'NC-6 ', 'NC-7 '].every((id) => L.includes(`'${id}`) || L.includes(`\`${id}`))
      && /-daily-monday`/.test(L) && /-daily-monday-mock`/.test(L) && /fn_public_exam_mocks\(\$1\)/.test(L) && /SET LOCAL ROLE \$\{role\}/.test(L)
      && !/COMMIT/.test(L.replace(/withLiveTransaction/g, ''));
    check('G-1 registered: MOCK-MEDIUM offline; MOCK-MEDIUM-LIVE in the db shard, caps, canonical list; the live gate safe-net first, one rolled-back transaction, MM-0..MM-10 + NC-1..NC-7',
      /q MOCK-MEDIUM node scripts\/test_mock_medium\.cjs \|\| fail=1/.test(SRC.ci) && /"\$Q MOCK-MEDIUM-LIVE -- node scripts\/live\/test_mock_medium_live\.cjs"/.test(db)
        && caps.gates && caps.gates['MOCK-MEDIUM-LIVE'] && /'MOCK-MEDIUM-LIVE'/.test(SRC.ciScripts) && live, JSON.stringify({ live }));
  }

  // ---------------------------------------------------------------- negative controls
  const neg = [
    ['N-1 the medium clause removed → S-2', () => s2(brk(SRC.mig, '        OR p_language = p_medium\n', '        OR true\n')).ok],
    ['N-2 the LANGUAGE exemption removed → S-2', () => s2(brk(SRC.mig, "r.subject_type = 'LANGUAGE');\n$function$", "false);\n$function$")).ok],
    ['N-3 the self-exclusion removed → S-3', () => s3(brk(SRC.mig, '           AND om.id <> p_mock_test_id\n', '')).ok],
    ['N-4 the builder without the medium rule → S-5', () => s5(brk(SRC.mig, '               AND public.fn_mock_medium_fits(v_mock.medium, v_ps.subject_id, v.language)\n', '')).ok],
    ['N-5 the guard raise a NOTICE → S-6', () => s6(brk(SRC.mig, "RAISE EXCEPTION 'MOCK_MEDIUM_MISMATCH", "RAISE NOTICE 'MOCK_MEDIUM_MISMATCH")).ok],
    ['N-6 the lock a NOTICE → S-7', () => s7(brk(SRC.mig, "RAISE EXCEPTION 'MEDIUM_LOCKED", "RAISE NOTICE 'MEDIUM_LOCKED")).ok],
    ['N-7 the rollback refusal removed → S-10', () => s10(brk(SRC.rb, 'IF EXISTS (SELECT 1 FROM public.mock_tests WHERE medium IS NOT NULL) THEN', 'IF false THEN')).ok],
    ['N-8 the preselect ignoring the latest attempt → P-3', () => p3(brk(SRC.medium, '  if (input.latestAttemptMedium && input.offered.includes(input.latestAttemptMedium)) return input.latestAttemptMedium;\n', '')).ok],
    ['N-9 matchesMedium hiding no-medium mocks → P-2', () => p2(brk(SRC.medium, 'filter === "all" || !mock.medium || mock.medium === filter', 'filter === "all" || mock.medium === filter')).ok],
    ['N-10 the create without medium → A-2', () => a2(brk(SRC.actions, '  const medium = parseMedium(formData.get("medium"));\n', '  const medium = null;\n')).ok],
    ['N-11 the readiness with the exam-wide counts → A-1', () => a1(brk(SRC.readiness, 'MockReadinessService.mockCounts(mockTestId, plan.map((p) => p.subjectId), sb),', 'MockReadinessService.sectionCounts(examId, plan.map((p) => p.subjectId), sb),')).ok],
    ['N-12 --draft-only not skipping → A-7', () => a7(SRC.topicMap, brk(SRC.importer, "if (DRAFT_ONLY) { r.final = 'DRAFT'; committed.draftOnly++; continue; }", '')).ok],
    ['N-13 a guessed Hindi topic → A-7', () => {
      const m = JSON.parse(SRC.topicMap);
      (m['Hindi.csv'] || m.files['Hindi.csv']).topics = { Synonyms: 'Paryayvachi' };
      return a7(JSON.stringify(m), SRC.importer).ok;
    }],
    ['N-14 a changed preflight md5 pin → S-9', () => s9(brk(SRC.mig, `<> '${md5(fnDef(SRC.m161, BUILD_HEAD))}'`, "<> '00000000000000000000000000000000'")).ok],
    ['N-15 a MOCK-SAFETY-LIVE anchor changed in the builder → S-13', () => s13(brk(SRC.mig, '       FOR UPDATE OF m;', '       FOR UPDATE;')).ok],
    ['N-16 the counter without the no-reuse rule → S-4', () => s4(brk(SRC.mig, 'FROM pool WHERE pool.sid = s.sid AND pool.unused)', 'FROM pool WHERE pool.sid = s.sid)')).ok],
    ['N-17 the exam page filter on one medium only → A-5', () => a5(brk(SRC.home, 'const filtered = mediaInList(mocks).length === 2;', 'const filtered = mediaInList(mocks).length >= 1;'), SRC.examPage, SRC.reads, SRC.examServer, read(F.filter)).ok],
    ['N-18 the full-series scope removed for the mock being built → S-3', () => s3(brk(SRC.mig, '    SELECT public.fn_mock_in_full_series(p_mock_test_id) AND EXISTS (\n', '    SELECT EXISTS (\n')).ok],
    ['N-19 the full-series scope removed for the other mock → S-3', () => s3(brk(SRC.mig, '           AND COALESCE(oc.exam_id, ot.exam_id) = p_exam_id\n           AND public.fn_mock_in_full_series(om.id));\n', '           AND COALESCE(oc.exam_id, ot.exam_id) = p_exam_id);\n')).ok],
    ['N-20 the Daily Mock exclusion removed from fn_mock_in_full_series → S-3b', () => s3b(brk(SRC.mig, "           AND t.slug NOT LIKE '%-daily-%' AND t.slug NOT LIKE '%-daily'\n", '')).ok],
    ['N-21 the exam page back on the service-role medium read → A-5', () => a5(SRC.home, brk(SRC.examPage, '\n    examMocks(exam.id),\n', '\n    examMocks(exam.id).then(async (list) => withMedia(list, await publishedMockMedia(list.map((m) => m.id)))),\n'), SRC.reads, SRC.examServer, read(F.filter)).ok],
    ['N-22 medium not the last column of the public list → S-14', () => s14(brk(SRC.mig, 'is_free boolean, test_type text, medium text)', 'is_free boolean, medium text, test_type text)')).ok],
    ['N-23 a changed 145 prosrc pin in the preflight → S-14', () => s14(brk(SRC.mig, `<> '${md5(list145().body)}'`, "<> '00000000000000000000000000000000'")).ok],
    ['N-24 a Hindi subtopic changed (Idioms → Proverbs) → A-7', () => {
      const m = JSON.parse(SRC.topicMap);
      m['Hindi.csv'].topics['Idioms & Phrases'] = { topic: 'idioms-and-proverbs', subtopic: 'proverbs' };
      return a7(JSON.stringify(m), SRC.importer).ok;
    }],
    ['N-25 Classification mapped (a guessed topic) → A-7', () => {
      const m = JSON.parse(SRC.topicMap);
      m['Hindi.csv'].topics.Classification = 'word-classification';
      return a7(JSON.stringify(m), SRC.importer).ok;
    }],
    ['N-26 the importer not sending the subtopic → A-7', () => a7(SRC.topicMap, brk(SRC.importer, '  ...(r.subtopicSlug ? { subtopic: r.subtopicSlug } : {}),', '')).ok],
  ];
  for (const [name, run] of neg) {
    let res;
    try { res = await run(); } catch (e) { res = `error: ${e.message}`; }
    check(`${name} FAILS`, res === false, `the check still passed (${res})`);
  }
} catch (e) {
  check('MOCK-MEDIUM ran', false, e.stack || e.message);
}

console.log(`\nMOCK-MEDIUM: ${failed === 0 ? `${passed}/${passed} passed` : `${failed} FAILED of ${passed + failed}`}`);
process.exit(failed === 0 ? 0 : 1);
})();
