#!/usr/bin/env node
/**
 * EXAM-QUESTION-LINK-1 Step 1 (owner decision #91, 2026-12-06) — offline gate (no network, no DB).
 * QUESTIONS ARE EXAM-SPECIFIC: every question carries ONE required exam (questions.exam_id, migrations 158 + 159).
 * Every import path requires the exam; every exam-scoped reader filters by it; the topic-scoped features stay by topic.
 *   S-1 admin section counts = questions of THAT exam only (GD sections show 0 until GD questions exist; no exam → 0)
 *   B-1 backfill classification: 682 GD (source row "SSC GD Constable") + 103 CGL (before 2026-09-01) + 10 CGL archived
 *       (no_evidence_default) = 795; every question gets exactly one exam
 *   B-2 any count off the approved numbers, or a question no rule covers / two rules cover → REFUSED (no question
 *       without an exam)
 *   W-1 writers: the import function needs the exam (QF_EXAM_REQUIRED / QF_EXAM_INVALID / QF_EXAM_INTERNAL) and writes
 *       questions.exam_id, never exam_question_mappings; the importer refuses before the RPC; validation G1 needs it
 *   W-2 manual create: the exam picker value is sent and the action refuses without it
 *   W-3 CSV / bulk: every row resolves its exam (no exam column → refused; internal exams never offered)
 *   W-4 content-import-1.cjs refuses to start without --exam (run for real)
 *   W-5 editing never changes the exam (trigger QUESTION_EXAM_IMMUTABLE; no app code updates questions.exam_id)
 *   W-6 the import function refuses the internal QA exam with a NON-QA topic (only a QA_FIXTURE topic may use it)
 *   W-7 the duplicate check stays GLOBAL (no exam in the lookup) and its message names the exam that has the question
 *   R-1 readers: mock pool, practice, adaptive (session + remediation + fallback), readiness, content health, review
 *       queue, exam topic page and the syllabus read model all filter by the exam
 *   R-2 no app code reads or writes exam_question_mappings any more (the table stays, empty)
 *   R-3 landing totals stay site-wide (no exam filter)
 *   R-4 stay by topic: Mistake Vault, Learn more, mistake drills, Memory Lock, topic analytics carry no exam filter
 *   M-1 migrations: 158 adds the nullable column + FK + index, preflights the mappings empty; 159 sets NOT NULL only when
 *       no question is without an exam; both rollbacks exist and 158's says "run first: 159_rollback.sql"
 *   G-1 registered in the CI offline list; MOCK-SECTION-PATTERN (a GD mock never draws a CGL question, M-8 / N-3) too
 *   N-1 negative control: count every exam's questions → S-1 FAILS
 *   N-2 negative control: 681 GD questions → B-2 REFUSES; an unclassifiable question → REFUSED
 *   N-3 negative control: practice without .in("exam_id") / adaptive without the exam filter → R-1 FAILS
 *   N-4 negative control: a reader of exam_question_mappings → R-2 FAILS; an exam filter in Mistake Vault → R-4 FAILS
 *   N-5 negative control: the manual action without its exam check → W-2 FAILS
 *   N-6 negative control: the QA_FIXTURE condition dropped / the internal refusal removed → W-6 FAILS
 *   N-7 negative control: a duplicate check scoped to the exam, or a message without the exam → W-7 FAILS
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const flat = (s) => s.replace(/\s+/g, ' ');

let passed = 0;
let failed = 0;
const lines = [];
const check = (name, fn) => {
  let ok = false;
  let detail = '';
  try { const r = fn(); ok = r === true || (r && r.ok === true); detail = r && r.detail ? r.detail : ''; } catch (e) { detail = e.message; }
  if (ok) passed++;
  else failed++;
  lines.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 500)}`}`);
};
const must = (cond, msg) => { if (!cond) throw new Error(msg); };

// ---------- S-1: section counts (the real countExamQuestions, compiled from the source) ----------
const ADMIN = read('services/admin.service.ts');
function loadCount(src) {
  const i = src.indexOf('export function countExamQuestions(');
  must(i >= 0, 'countExamQuestions missing');
  const end = src.indexOf('\n}\n', i) + 3;
  const js = ts.transpileModule(src.slice(i, end), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const m = { exports: {} };
  new Function('module', 'exports', js)(m, m.exports);
  return m.exports.countExamQuestions;
}
const TOPICS = [
  { questions: [{ exam_id: 'e-cgl' }, { exam_id: 'e-cgl' }, { exam_id: 'e-gd' }] },
  { questions: [{ exam_id: 'e-cgl' }] },
  { questions: null },
];
const s1 = (count) => {
  must(count(TOPICS, 'e-cgl') === 3, `CGL section: ${count(TOPICS, 'e-cgl')} (expected 3)`);
  must(count(TOPICS, 'e-gd') === 1, `GD section: ${count(TOPICS, 'e-gd')} (expected 1)`);
  must(count([{ questions: [{ exam_id: 'e-cgl' }] }], 'e-gd') === 0, 'a GD section shows 0 until GD questions exist');
  must(count(TOPICS, undefined) === 0 && count(TOPICS, null) === 0, 'no exam → 0 (never every exam)');
  return true;
};
check('S-1 admin section counts = questions of THAT exam only (GD 0 until GD questions exist; no exam → 0)', () => {
  s1(loadCount(ADMIN));
  must(/countExamQuestions\(topics, exam\.id\)/.test(ADMIN), 'the section card counts by the pattern\'s exam');
  must(/questions\(id, exam_id\)/.test(flat(ADMIN)), 'getAdminSections embeds questions(id, exam_id)');
  return true;
});

// ---------- B: backfill classification (the real classify) ----------
const BF = require(path.join(ROOT, 'scripts/db/backfill-question-exam.cjs'));
function rows({ gd = 682, aug = 103, arch = 10, extra = [] } = {}) {
  const out = [];
  for (let i = 0; i < gd; i++) out.push({ id: `gd${i}`.padEnd(10, 'x'), gd_source: true, created_at: '2026-10-02T00:00:00Z', status: 'review' });
  for (let i = 0; i < aug; i++) out.push({ id: `cg${i}`.padEnd(10, 'x'), gd_source: false, created_at: '2026-08-15T00:00:00Z', status: 'published' });
  for (let i = 0; i < arch; i++) out.push({ id: `ar${i}`.padEnd(10, 'x'), gd_source: false, created_at: '2026-10-05T00:00:00Z', status: 'archived' });
  return out.concat(extra);
}
check('B-1 backfill: 682 GD + 103 CGL + 10 CGL (no_evidence_default) = 795; each question exactly one exam', () => {
  const r = BF.classify(rows());
  must(r.problems.length === 0, r.problems.join('; '));
  must(r.counts.GD_PYQ_SOURCE === 682 && r.counts.CGL_LEGACY_AUG === 103 && r.counts.CGL_NO_EVIDENCE === 10 && r.counts.TOTAL === 795, JSON.stringify(r.counts));
  const perExam = {};
  for (const [rule, ids] of Object.entries(r.byRule)) perExam[BF.RULE_EXAM[rule]] = (perExam[BF.RULE_EXAM[rule]] || 0) + ids.length;
  must(perExam['ssc-cgl'] === 113 && perExam['ssc-gd-constable'] === 682, JSON.stringify(perExam));
  must(BF.EXPECT.TOTAL === 795 && BF.CUTOFF === '2026-09-01T00:00:00Z', 'approved numbers / cutoff');
  const src = read('scripts/db/backfill-question-exam.cjs');
  must(/no_evidence_default/.test(src) && /QUESTION_EXAM_BACKFILL/.test(src), 'audit note no_evidence_default + QUESTION_EXAM_BACKFILL');
  return true;
});
const b2 = (classify) => {
  const off = classify(rows({ gd: 681 }));
  must(off.problems.some((p) => /GD_PYQ_SOURCE: 681/.test(p)), 'a count off the approved number is REFUSED');
  const orphan = classify(rows({ extra: [{ id: 'orphan0000', gd_source: false, created_at: '2026-10-05T00:00:00Z', status: 'published' }] }));
  must(orphan.problems.some((p) => /no rule/.test(p)), 'a question no rule covers is REFUSED (never a question without an exam)');
  return true;
};
check('B-2 backfill REFUSES any count off 103+10 / 682 / 795 and any question without exactly one rule', () => b2(BF.classify));

// ---------- W: writers ----------
const M158 = read('supabase/migrations/20261206000158_exam_question_link_1.sql');
const M159 = read('supabase/migrations/20261206000159_exam_question_link_2.sql');
check('W-1 import function needs the exam and writes questions.exam_id (never the mapping); importer + G1 refuse first', () => {
  for (const code of ['QF_EXAM_REQUIRED', 'QF_EXAM_INVALID', 'QF_EXAM_INTERNAL']) must(M158.includes(code), `158 lacks ${code}`);
  must(/INSERT INTO public\.questions\s*\([^)]*exam_id/i.test(M158), '158 inserts questions.exam_id');
  must(!/INSERT INTO public\.exam_question_mappings/i.test(M158.replace(/position\('INSERT INTO public\.exam_question_mappings'/g, '')), '158 never inserts a mapping');
  const imp = read('services/question-factory/question-factory-importer.service.ts');
  must(/errorCode: 'QF_EXAM_REQUIRED'/.test(imp) && /target_exam_id: typedSpec\.target\.examId/.test(imp), 'importer refuses without the exam and sends it');
  const val = read('services/question-factory/question-validation.service.ts');
  must(/target\.examId is required/.test(val), 'validation G1 requires target.examId');
  return true;
});
const ACTIONS = read('app/(site)/admin/actions.ts');
const w2 = (src) => {
  const i = src.indexOf('export async function createQuestionHierarchyAction(');
  must(i >= 0, 'createQuestionHierarchyAction missing');
  const fn = src.slice(i, i + 2500);
  must(/const examId = \(\(formData\.get\("examId"\) as string\) \|\| ""\)\.trim\(\);\s*if \(!examId\) \{/.test(fn), 'the action refuses without an exam');
  must(/createManualDraft\(\{ topicId, examId \}/.test(fn), 'the draft carries the exam');
  return true;
};
check('W-2 manual create: the exam picker value is sent and the action refuses without it', () => {
  w2(ACTIONS);
  // ADMIN-UX-11: manual create moved from the Bank's add drawer to Add questions › Type a question (same action)
  const tq = read('components/admin/questions/type-question-form.tsx');
  must(/formData\.append\("examId", examId\)/.test(tq) && /if \(!examId\) missing\.push\("the exam"\);/.test(tq) && /if \(!ready \|\| isPending\) return;/.test(tq), 'the form sends the chosen exam (and cannot save without one)');
  return true;
});
check('W-3 CSV / bulk: every row resolves its exam (none → refused); internal exams never offered; drafts allowed', () => {
  const r = read('services/question-factory/question-taxonomy-resolver.ts');
  must(/if \(!examRef\) return \{ target: null, error: 'Every question needs its exam/.test(r), 'a row without an exam is refused');
  must(/const exams = await this\.listTargetExams\(\);/.test(r) && /filter\(\(e: ExamRowWithCategory\) => !isInternalExamRow\(e\)\)/.test(r), 'rows resolve against non-internal exams only');
  // ADMIN-UX-11: the AI flow moved from the Factory's Generate tab to Add questions › Generate with AI
  const gen = read('components/admin/questions/generate-questions.tsx');
  must(/Choose the exam/.test(gen) && /disabled=\{!topicId \|\| !examId \|\|/.test(gen), 'AI import: the exam is chosen (no prompt without one)');
  return true;
});
check('W-4 content-import-1.cjs refuses to start without --exam (run for real, no DB)', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/content/content-import-1.cjs'), '--src=__none__'], { encoding: 'utf8', timeout: 30000 });
  const out = `${r.stdout}${r.stderr}`;
  must(/--exam=<exam slug> is required/.test(out), `no exam refusal: ${out.slice(0, 200)}`);
  return true;
});
check('W-5 editing never changes the exam: QUESTION_EXAM_IMMUTABLE trigger; no app code updates questions.exam_id', () => {
  must(/QUESTION_EXAM_IMMUTABLE/.test(M158) && /CREATE TRIGGER/i.test(M158), '158 trigger missing');
  const hits = walk(['app', 'lib', 'services', 'components']).filter((f) => /from\(["']questions["']\)\s*\.update\(\{[^}]*exam_id/.test(flat(read(f))));
  must(hits.length === 0, `exam_id updated in ${hits.join(', ')}`);
  return true;
});

const fnBody = (sql) => { const i = sql.indexOf('CREATE OR REPLACE FUNCTION public.fn_import_question_drafts'); must(i >= 0, 'import function missing'); return sql.slice(i, sql.indexOf('$function$;', i)); };
const w6 = (sql) => {
  const b = flat(fnBody(sql));
  const m = b.match(/IF EXISTS \(SELECT 1 FROM public\.exams e JOIN public\.exam_categories ec ON ec\.id = e\.category_id WHERE e\.id = v_exam_id AND ec\.is_internal\) AND NOT EXISTS \(SELECT 1 FROM public\.canonical_taxonomy_nodes n WHERE n\.id = v_topic_id AND n\.metadata->>'source' = 'QA_FIXTURE'\) THEN RAISE EXCEPTION 'QF_EXAM_INTERNAL/);
  must(m, 'the internal exam is not refused for a non-QA topic');
  must(b.indexOf("RAISE EXCEPTION 'QF_EXAM_INTERNAL") < b.indexOf('INSERT INTO public.questions'), 'the refusal comes before any question insert');
  return true;
};
check('W-6 the import function refuses the internal QA exam with a NON-QA topic (QF_EXAM_INTERNAL; QA_FIXTURE only)', () => w6(M158));
const w7 = (sql) => {
  const b = flat(fnBody(sql));
  const i = b.indexOf('INTO v_dup, v_dup_exam');
  must(i >= 0, 'the duplicate lookup does not read the exam');
  const where = b.slice(i, b.indexOf('LIMIT 1', i));
  must(/WHERE q\.canonical_topic_id = v_topic_id AND qv\.content_checksum = v_checksum/.test(where) && !/exam_id = v_exam_id/.test(where), 'the duplicate check must stay global (not scoped to the exam)');
  must(/QF_DUPLICATE: % duplicates existing question version % \(already in exam: %\)', v_label, left\(v_dup::text, 8\), v_dup_exam/.test(b), 'the message names the exam');
  return true;
};
check('W-7 the duplicate check stays GLOBAL and names the exam that has the question (DB + the G5 lookup)', () => {
  w7(M158);
  const imp = read('services/question-factory/question-factory-importer.service.ts');
  must(/duplicateExamTitle: r\.duplicate_version_id \? examOf\.get\(r\.duplicate_version_id\) \?\? null : null/.test(imp), 'the G5 lookup reads the exam title');
  must(/already in exam: \$\{row\.duplicateExamTitle \|\| 'no exam yet'\}/.test(read('services/question-factory/question-validation.service.ts')), 'the G5 message names the exam');
  return true;
});

// ---------- R: readers ----------
function walk(dirs) {
  const out = [];
  const go = (rel) => {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) return;
    for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
      const r = `${rel}/${ent.name}`;
      if (ent.isDirectory()) { if (ent.name !== 'node_modules') go(r); } else if (/\.(ts|tsx)$/.test(ent.name)) out.push(r);
    }
  };
  dirs.forEach(go);
  return out;
}
const READERS = {
  // MOCK-SAFETY-1 (160): the mock pool moved from assessment.service.ts into fn_mock_build / fn_mock_section_counts
  'supabase/migrations/20261206000160_mock_safety_1.sql': [/WHERE q\.exam_id = v_exam AND t\.root_subject_id = v_ps\.subject_id/, /WHERE q\.exam_id = p_exam_id AND t\.root_subject_id = s\.sid/],
  'services/assessment.service.ts': [/servableTopicCounts\(sb, wrongTopicIds, examId \?\? "PUBLIC_EXAMS"\)/],
  'lib/practice/server.ts': [/\.eq\("status", "published"\)\s*\.in\("exam_id", examIds\)/, /if \(!examIds \|\| examIds\.length === 0\) return out;/],
  'services/adaptive/adaptive-selection.service.ts': [/\.eq\("questions\.exam_id", examId\)/],
  'services/adaptive/adaptive-remediation.service.ts': [/if \(vaultRow\.topic_id && remediationExamId\)/, /\.eq\("exam_id", remediationExamId\) \/\/ EXAM-QUESTION-LINK-1: the fallback/],
  'services/exam-onboarding/exam-readiness.service.ts': [/\.from\('questions'\)\s*\.select\('\*', \{ count: 'exact', head: true \}\)\s*\.eq\('exam_id', examId\)/],
  // ADMIN-UX-15: the admin home counts questions per exam for content readiness through fn_mock_section_counts (160 above:
  // q.exam_id = p_exam_id) — a question counts for exactly its own exam, as Today's content health did
  'lib/admin/dashboard.ts': [/sb\.rpc\("fn_mock_section_counts", \{ p_exam_id: e\.id, p_subject_ids: subjects \}\)/],
  'services/question-factory/admin-question-factory.service.ts': [/query = query\.eq\('questions\.exam_id', filters\.examId\)/],
  'services/learning/exam-topic.service.ts': [/\.eq\("status", "published"\)\.eq\("exam_id", exam\.id\)/],
};
const r1 = (srcOf) => {
  for (const [file, res] of Object.entries(READERS)) for (const re of res) must(re.test(srcOf(file)), `${file}: missing ${re}`);
  must(/q\.exam_id = p_exam_id/.test(M159), '159: the syllabus read model counts by q.exam_id');
  return true;
};
check('R-1 readers filter by the exam: mock pool, practice, adaptive (+ remediation + fallback), readiness, dashboard readiness, review queue, exam topic, read model', () => r1(read));
const MAP_RE = /from\(\s*["']exam_question_mappings["']\s*\)/;
const r2 = (files, srcOf) => {
  const hits = files.filter((f) => MAP_RE.test(srcOf(f)));
  must(hits.length === 0, `exam_question_mappings still read/written in ${hits.join(', ')}`);
  return true;
};
const APP_FILES = walk(['app', 'lib', 'services', 'components']);
check('R-2 no app code reads or writes exam_question_mappings (the table stays in place, empty)', () => r2(APP_FILES, read));
check('R-3 landing totals stay site-wide (no exam filter)', () => {
  const s = read('lib/landing/public-stats.server.ts');
  must(/\.from\("questions"\)/.test(s) && !/exam_id/.test(s), 'the landing question total gained an exam filter');
  return true;
});
const STAY_BY_TOPIC = ['services/mistake.service.ts', 'services/mistakes/drill-payload.ts', 'lib/memory-lock/server.ts', 'lib/memory-lock/scheduler.ts', 'services/adaptive/adaptive-analytics.service.ts', 'services/mistake-longitudinal-intelligence.service.ts', 'components/assessment/question-review-card.tsx'];
const r4 = (srcOf) => {
  const hits = STAY_BY_TOPIC.filter((f) => /exam_id/.test(srcOf(f)));
  must(hits.length === 0, `an exam filter entered a stay-by-topic feature: ${hits.join(', ')}`);
  return true;
};
check('R-4 stay by topic: Mistake Vault, Learn more, mistake drills, Memory Lock, topic analytics carry no exam filter', () => r4(read));

// ---------- M: migrations + rollbacks ----------
check('M-1 158 = nullable column + FK + index (mappings preflighted empty); 159 = NOT NULL only with no NULL exam; rollbacks chained', () => {
  must(/ADD COLUMN exam_id uuid\b(?![^;]*NOT NULL)[^;]*REFERENCES public\.exams/i.test(M158), '158 adds a NULLABLE exam_id with the FK');
  must(/CREATE INDEX[^;]*idx_questions_exam_id/i.test(M158), '158 index');
  must(/exam_question_mappings has rows \(expected 0\)/.test(M158), '158 preflights the mappings empty');
  must(/ALTER COLUMN exam_id SET NOT NULL/i.test(M159) && /exam_id IS NULL/i.test(M159), '159 sets NOT NULL after checking no NULL');
  const rb158 = read('docs/database/rollback/158_rollback.sql');
  const rb159 = read('docs/database/rollback/159_rollback.sql');
  must(/run first: 159_rollback\.sql/.test(rb158) && /DROP NOT NULL/i.test(rb159), 'rollback chain');
  return true;
});
check('G-1 registered in the CI offline list (with MOCK-SECTION-PATTERN: a GD mock never draws a CGL question)', () => {
  const ci = read('.github/workflows/ci-gates.yml');
  must(/q EXAM-QUESTION-LINK node scripts\/test_exam_question_link\.cjs/.test(ci), 'EXAM-QUESTION-LINK not registered');
  must(/q MOCK-SECTION-PATTERN node scripts\/test_mock_section_pattern\.cjs/.test(ci), 'MOCK-SECTION-PATTERN not registered');
  const mg = read('scripts/test_mock_section_pattern.cjs');
  must(/W-2 EXAM-QUESTION-LINK-1/.test(mg) && /N-3 negative control/.test(mg), 'the mock gate keeps W-2 / N-3 (MOCK-SAFETY-1: the exam filter is in fn_mock_build)');
  return true;
});

// ---------- N: negative controls (each mutation must make its check FAIL) ----------
const fails = (fn) => { try { fn(); return false; } catch { return true; } };
check('N-1 negative control: counting every exam\'s questions → S-1 FAILS', () =>
  fails(() => s1(loadCount(ADMIN.replace('.filter((q) => q.exam_id === examId).length', '.length').replace('if (!examId) return 0;', '')))));
check('N-2 negative control: 681 GD → REFUSED; unclassifiable question → REFUSED (a classify that ignores both FAILS B-2)', () =>
  fails(() => b2((r) => ({ ...BF.classify(r), problems: [] }))));
check('N-3 negative control: practice without .in("exam_id") / adaptive without the exam → R-1 FAILS', () => {
  const noPractice = (f) => (f === 'lib/practice/server.ts' ? read(f).replace('.in("exam_id", examIds)\n', '') : read(f));
  const noAdaptive = (f) => (f === 'services/adaptive/adaptive-selection.service.ts' ? read(f).replace('.eq("questions.exam_id", examId)', '') : read(f));
  return fails(() => r1(noPractice)) && fails(() => r1(noAdaptive));
});
check('N-4 negative control: a mappings reader → R-2 FAILS; an exam filter in Mistake Vault → R-4 FAILS', () => {
  const withReader = (f) => (f === 'lib/admin/dashboard.ts' ? `${read(f)}\nsb.from("exam_question_mappings").select("question_id");` : read(f));
  const withExam = (f) => (f === 'services/mistake.service.ts' ? `${read(f)}\n// .eq("exam_id", x)` : read(f));
  return fails(() => r2(APP_FILES, withReader)) && fails(() => r4(withExam));
});
check('N-5 negative control: the manual action without its exam check → W-2 FAILS', () =>
  fails(() => w2(ACTIONS.replace('if (!examId) {', 'if (false) {'))));

check('N-6 negative control: the QA_FIXTURE condition dropped / the internal refusal removed → W-6 FAILS', () =>
  fails(() => w6(M158.replace("AND NOT EXISTS (SELECT 1 FROM public.canonical_taxonomy_nodes n WHERE n.id = v_topic_id AND n.metadata->>'source' = 'QA_FIXTURE')", '')))
  && fails(() => w6(M158.replace("RAISE EXCEPTION 'QF_EXAM_INTERNAL: an internal exam takes QA fixture questions only';", 'NULL;'))));
check('N-7 negative control: a duplicate check scoped to the exam, or a message without the exam → W-7 FAILS', () =>
  fails(() => w7(M158.replace('AND qv.content_checksum = v_checksum', 'AND qv.content_checksum = v_checksum AND q.exam_id = v_exam_id')))
  && fails(() => w7(M158.replace(' (already in exam: %)', ''))));

console.log(lines.join('\n'));
console.log(`\nEXAM-QUESTION-LINK: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
