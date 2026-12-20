#!/usr/bin/env node
/**
 * ADMIN-DRAFT-EXAMS (owner, 2026-12-05) — offline gate (no network, no DB). A pattern is set up BEFORE an exam goes live,
 * so the admin setup pickers list DRAFT exams too; nothing public changes.
 *   D-1 the helper (lib/admin/admin-exam-options.ts) on fixtures: active exams kept; a DRAFT exam added and marked
 *       "(Draft)"; an internal (QA) exam left out; no duplicates; draft counts skip archived cycles and inactive patterns;
 *       resolveExam fills a hidden embedded exam from the cycle's exam_id
 *   D-2 wiring: Mock Tests › Patterns, Mock Tests › Sections and Exams › Cycles call getAdminCategories({ includeDrafts:
 *       true }) after requireAdminPage; the includeDrafts path reads with the service role and THROWS on a failed read;
 *       patterns / sections / cycles rows resolve their exam by exam_id. Mock Tests (mock creation) and the question
 *       import keep getAdminCategories() — no draft exams where mocks for students are made
 *   D-3 the pattern form: the label is "Exam" (no "Exam category"); both exam selects (and the cycles page's) use
 *       examOptionLabel
 *   D-4 server: createPatternAction and createScheduleAction check the exam exists (adminFormExam), active OR draft (no
 *       is_active filter); who may create is unchanged (guardAdminAction({ allowStaff: true }) first)
 *   D-5 public stays hidden: only admin pages / admin.service.ts use the helper or includeDrafts; the public exam reads
 *       (sitemap, landing, course, exam topic, OG image, practice, onboarding, category data) keep is_active = true
 *   G-1 registered in the CI offline list
 *   N-1…N-7 negative controls (each must FAIL): patterns page without drafts; internal exam not excluded; the old label;
 *       the server refusing draft exams; the sitemap without is_active; drafts in the Mock Tests page; a public file
 *       importing the helper
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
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
const transpile = (text, f) => ts.transpileModule(text, { fileName: f, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const loadText = (rel, text) => {
  const f = path.join(ROOT, rel);
  const m = new Module(f, module);
  m.filename = f;
  m._compile(transpile(text, f), f);
  return m.exports;
};

const F = {
  helper: 'lib/admin/admin-exam-options.ts',
  service: 'services/admin.service.ts',
  patternsPage: 'app/(site)/admin/mock-tests/patterns/page.tsx',
  // ADMIN-UX-12 (owner D4): the Sections page is retired; a pattern's sections live on its own page
  patternPage: 'app/(site)/admin/mock-tests/patterns/[id]/page.tsx',
  cyclesPage: 'app/(site)/admin/exams/cycles/page.tsx',
  mocksPage: 'app/(site)/admin/mock-tests/page.tsx',
  importPage: 'app/(site)/admin/questions/add/bulk/page.tsx', // ADMIN-UX-11: the bulk importer page moved (import → add/bulk), same rules
  patternsUi: 'components/admin/admin-patterns-manager.tsx',
  schedulesUi: 'components/admin/cycles/recruitment-cycles.tsx', // ADMIN-UX-5: Exams › Cycles (was admin-schedules-manager.tsx)
  actions: 'app/(site)/admin/actions.ts',
  sitemap: 'app/sitemap.ts',
  landing: 'lib/landing/landing-page-data.ts',
  course: 'services/learning/course.service.ts',
  examTopic: 'services/learning/exam-topic.service.ts',
  og: 'app/(site)/exams/[slug]/opengraph-image.tsx',
  practice: 'lib/practice/server.ts',
  onboarding: 'lib/onboarding/server.ts',
  categoryData: 'lib/exams/category-data.ts',
  ci: '.github/workflows/ci-gates.yml',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));

/** every source file under app / lib / services / components (to find who uses the helper) */
function walk(dir, out = []) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(rel, out);
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(rel);
  }
  return out;
}
const ALL = ['app', 'lib', 'services', 'components'].flatMap((d) => walk(d)).map((f) => [f, read(f)]);

// fixtures
const item = (id, title, isActive = true) => ({ id, title, slug: id, category: 'ssc', description: null, isActive, patternsCount: 1, schedulesCount: 1, mockTestsCount: 0, questionsCount: 0, createdAt: '2026-01-01' });
const row = (id, title, category_id = 'cat-ssc', is_active = false) => ({ id, title, slug: id, category: 'ssc', category_id, description: null, is_active, created_at: '2026-01-01' });
const listed = [item('cgl', 'SSC CGL')];
const drafts = [row('gd', 'SSC GD Constable'), row('qa', 'QA Syllabus Test', 'cat-internal'), row('cgl', 'SSC CGL', 'cat-ssc', true), row('chsl', 'SSC CHSL')];
const cycles = [
  { exam_id: 'gd', status: 'active', exam_patterns: [{ id: 'p1', is_active: true, total_questions: 80 }, { id: 'p2', is_active: false, total_questions: 50 }] },
  { exam_id: 'gd', status: 'archived', exam_patterns: [{ id: 'p3', is_active: true, total_questions: 99 }] },
];

/** Every rule on a helper module + the sources; returns the failed rule names. */
function rules(H, src, all) {
  const bad = [];
  const rule = (name, ok, detail = '') => { if (!ok) bad.push(`${name}${detail ? ` (${String(detail).slice(0, 300)})` : ''}`); };

  // D-1
  const out = H.withDraftExams(listed, drafts, ['cat-internal'], cycles);
  const ids = out.map((e) => e.id).join(',');
  rule('D-1a active kept first, drafts added by title, internal + duplicate left out', ids === 'cgl,chsl,gd', ids);
  const gd = out.find((e) => e.id === 'gd');
  rule('D-1b a draft exam is marked "(Draft)"; an active one is not', gd && H.examOptionLabel(gd) === 'SSC GD Constable (Draft)' && H.examOptionLabel(out[0]) === 'SSC CGL');
  rule('D-1c draft counts skip archived cycles and inactive patterns', gd && gd.schedulesCount === 1 && gd.patternsCount === 1 && gd.questionsCount === 80 && gd.mockTestsCount === 0 && gd.isActive === false, JSON.stringify(gd));
  const byId = new Map([['gd', { id: 'gd', title: 'SSC GD Constable', slug: 'ssc-gd-constable' }]]);
  rule('D-1d resolveExam: hidden embed → looked up by exam_id; a visible embed wins; unknown → {}', H.resolveExam(null, 'gd', byId).title === 'SSC GD Constable' && H.resolveExam({ id: 'x', title: 'X', slug: 'x' }, 'gd', byId).title === 'X' && Object.keys(H.resolveExam(null, 'zz', byId)).length === 0);

  // D-2
  // ADMIN-UX-12: the pattern page (where the sections moved) reads with the draft-aware service reads (getAdminPatterns()
  // and getAdminSections(id): every pattern of active AND draft exams, adminExamsById) after its guard, never narrowed
  rule(`D-2a ${F.patternPage} reads draft exams' patterns + sections after requireAdminPage`, src.patternPage.indexOf('requireAdminPage(') > -1 && src.patternPage.indexOf('requireAdminPage(') < src.patternPage.indexOf('AdminService.getAdminPatterns()') && /AdminService\.getAdminSections\(id\)/.test(src.patternPage) && !/getAdminCategories\(\)|isActive/.test(src.patternPage));
  for (const p of ['patternsPage', 'cyclesPage']) {
    const s = src[p];
    rule(`D-2a ${F[p]} lists drafts after requireAdminPage`, /AdminService\.getAdminCategories\(\{ includeDrafts: true \}\)/.test(s) && s.indexOf('requireAdminPage(') > -1 && s.indexOf('requireAdminPage(') < s.indexOf('getAdminCategories('));
  }
  for (const p of ['mocksPage']) rule(`D-2b ${F[p]} keeps getAdminCategories() without drafts`, /AdminService\.getAdminCategories\(\)/.test(src[p]) && !/includeDrafts/.test(src[p]));
  // EXAM-QUESTION-LINK-1 (decision #91): questions are exam-specific — the question import lists draft exams too
  rule(`D-2b2 ${F.importPage} lists drafts after requireAdminPage (a draft exam's question bank)`, /AdminService\.getAdminCategories\(\{ includeDrafts: true \}\)/.test(src.importPage) && src.importPage.indexOf('requireAdminPage(') > -1 && src.importPage.indexOf('requireAdminPage(') < src.importPage.indexOf('getAdminCategories('));
  const svc = src.service;
  rule('D-2c includeDrafts path: service role, internal excluded, throws on a failed read', /if \(!opts\.includeDrafts\) return listed;\n[\s\S]{0,600}?const admin = createAdminServerSupabaseClient\(\);[\s\S]{0,700}?\.eq\("is_internal", true\)[\s\S]{0,400}?throw new Error\("ADMIN_DRAFT_EXAMS_READ_FAILED"\);\n\s+return withDraftExams\(/.test(svc));
  rule('D-2d patterns / sections / cycles resolve their exam by exam_id', /resolveExam\(p\.exam_cycles\?\.exams, p\.exam_cycles\?\.exam_id, examById\)/.test(svc) && /resolveExam\(pat\.exam_cycles\?\.exams, pat\.exam_cycles\?\.exam_id, examById\)/.test(svc) && /resolveExam\(c\.exams, c\.exam_id, examById\)/.test(svc));

  // D-3
  // ADMIN-UX-5 (decision 137): the exam choices are the shared picker — its default label is "Exam" and it tags every
  // exam Live / Draft (examOptionLabel's "(Draft)" marker became the picker's Draft tag; never hidden on these forms)
  const pickers = (s) => s.match(/<ExamPicker[\s\S]*?\/>/g) || [];
  rule('D-3a the pattern form says "Exam", never "Exam category"', !/label="Exam category"/.test(src.patternsUi) && !/Exam category/.test(src.patternsUi) && pickers(src.patternsUi).length === 2 && pickers(src.patternsUi).every((p) => !/label=/.test(p)));
  rule('D-3b exam choices mark drafts (shared picker, tag shown: patterns 2, cycles 2)', pickers(src.patternsUi).length === 2 && pickers(src.schedulesUi).length === 2 && [...pickers(src.patternsUi), ...pickers(src.schedulesUi)].every((p) => !/hideTag/.test(p)) && !/<select[^>]*name="categoryId"/.test(src.patternsUi + src.schedulesUi));

  // D-4
  const fn = (src.actions.match(/async function adminFormExam\([\s\S]*?\n\}\n/) || [''])[0];
  rule('D-4a adminFormExam: exists check, NO is_active filter', /\.from\("exams"\)\.select\("id"\)\.eq\("id", examId\)\.maybeSingle\(\)/.test(fn) && !/is_active/.test(fn), fn.slice(0, 200));
  // RBAC-FIX R-A: the guard names its permission (was allowStaff: true) — mocks.edit, which the Staff preset holds
  // RBAC-RB (owner 20 Dec 2026): exams.edit (= the Cycles page key; the Staff preset holds it too)
  const DE_P = require('./lib/rbac-access-fixture.cjs').readPresets(ROOT);
  for (const [a, k] of [['createPatternAction', 'mocks.edit'], ['createScheduleAction', 'exams.edit']]) {
    const body = (src.actions.match(new RegExp(`export async function ${a}\\([\\s\\S]*?\\n\\}\\n`)) || [''])[0];
    rule(`D-4b ${a}: guard first (allowStaff unchanged), then the exam check`, new RegExp(`const authCheck = await guardAdminAction\\(\\{ permission: "${k.replace('.', '\\.')}" \\}\\);\\n\\s+if \\(!authCheck\\.ok\\) return authCheck;`).test(body) && DE_P.presets.staff.permissions.includes(k) && new RegExp(`await adminFormExam\\(supabase, categoryId, "${a}"\\);\\n\\s+if \\(examCheck\\) return examCheck;`).test(body));
  }

  // D-5
  const users = all.filter(([f, t]) => f !== F.helper && /admin-exam-options|includeDrafts|adminExamsById/.test(t)).map(([f]) => f);
  // PATTERN-INTAKE-1 P2: the "Pattern from AI" service (guarded admin + staff; gate PATTERN-INTAKE-P2 G-3 / G-7) is admin code too
  const outside = users.filter((f) => !(f.startsWith('app/(site)/admin/') || f === F.service || f === F.patternsUi || f === F.schedulesUi || f === 'services/patterns/pattern-intake.service.ts'));
  rule('D-5a only admin pages / admin.service / the admin forms use the draft-exam helper', outside.length === 0, outside.join(', '));
  const pub = [
    ['sitemap', /\.from\("exams"\)\s*\n\s*\.select\("id, slug, updated_at, category_id"\)\s*\n\s*\.eq\("is_active", true\)/],
    ['landing', /sb\.from\("exams"\)\.select\("id, slug, title, category_id"\)\.eq\("is_active", true\)/],
    ['course', /admin\.from\("exams"\)\.select\("id, slug, title"\)\.eq\("slug", examSlug\)\.eq\("is_active", true\)/],
    ['examTopic', /admin\.from\("exams"\)\.select\("id, slug, title, is_active"\)\.eq\("slug", examSlug\)\.eq\("is_active", true\)/],
    ['og', /sb\.from\("exams"\)\.select\("title"\)\.eq\("slug", slug\)\.eq\("is_active", true\)/],
    ['practice', /supabase\.from\("exams"\)\.select\("id, slug, title"\)\.eq\("is_active", true\)/],
    ['onboarding', /supabase\.from\("exams"\)\.select\("id, title, slug, category_id"\)\.eq\("is_active", true\)/],
    ['categoryData', /sb\.from\("exams"\)\.select\("category_id"\)\.eq\("is_active", true\)/],
  ];
  for (const [k, re] of pub) rule(`D-5b ${F[k]} keeps is_active = true`, re.test(src[k]));
  return bad;
}

const H = require.extensions['.ts'] ? require(path.join(ROOT, F.helper)) : loadText(F.helper, SRC.helper);
const real = rules(H, SRC, ALL);
const groups = { 'D-1': 'helper: drafts added + marked, internal out, counts mirror the public policies', 'D-2': 'wiring: the 3 setup pages list drafts; Mock Tests + import do not; rows keep their exam', 'D-3': 'pattern form: label "Exam"; draft marker in the selects', 'D-4': 'server: exam must exist (active or draft); guard unchanged', 'D-5': 'public stays hidden: helper only in admin code; public reads keep is_active = true' };
for (const [g, label] of Object.entries(groups)) {
  const f = real.filter((x) => x.startsWith(g));
  check(`${g} ${label}`, f.length === 0, f.join('; '));
}
check('G-1 registered in the CI offline list', /q ADMIN-DRAFT-EXAMS node scripts\/test_admin_draft_exams\.cjs \|\| fail=1/.test(SRC.ci));

// ---------------------------------------------------------------- negative controls
const mut = (text, a, b) => {
  if (!text.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 80)}`);
  return text.replace(a, b);
};
const NEG = [
  ['N-1 the patterns page without drafts', { patternsPage: mut(SRC.patternsPage, 'getAdminCategories({ includeDrafts: true })', 'getAdminCategories()') }],
  ['N-2 the internal (QA) exam not excluded', { helper: mut(SRC.helper, ' && !(d.category_id && internal.has(d.category_id))', '') }],
  ['N-3 the old label "Exam category"', { patternsUi: mut(SRC.patternsUi, '<ExamPicker exams={pickerExams} name="categoryId"', '<ExamPicker label="Exam category" exams={pickerExams} name="categoryId"') }],
  ['N-3b the cycle form hides the Draft tag', { schedulesUi: mut(SRC.schedulesUi, '<ExamPicker exams={pickerExams} name="categoryId"', '<ExamPicker hideTag exams={pickerExams} name="categoryId"') }],
  ['N-4 the server refusing draft exams', { actions: mut(SRC.actions, '.from("exams").select("id").eq("id", examId).maybeSingle()', '.from("exams").select("id").eq("id", examId).eq("is_active", true).maybeSingle()') }],
  ['N-5 the sitemap without is_active', { sitemap: mut(SRC.sitemap, '.select("id, slug, updated_at, category_id")\n        .eq("is_active", true)', '.select("id, slug, updated_at, category_id")') }],
  ['N-6 draft exams in the Mock Tests page', { mocksPage: mut(SRC.mocksPage, 'AdminService.getAdminCategories(),', 'AdminService.getAdminCategories({ includeDrafts: true }),') }],
  ['N-7 a public file using the helper', { extra: ['lib/landing/landing-page-data.ts', `${SRC.landing}\nimport { withDraftExams } from "@/lib/admin/admin-exam-options";\n`] }],
];
for (const [name, over] of NEG) {
  let caught;
  try {
    const { extra, ...rest } = over;
    const src = { ...SRC, ...rest };
    const mod = rest.helper ? loadText(F.helper, rest.helper) : H;
    const all = extra ? ALL.map(([f, t]) => (f === extra[0] ? [f, extra[1]] : [f, t])) : ALL;
    caught = rules(mod, src, all).length > 0;
  } catch (e) {
    caught = false;
    console.log(`        (${e.message})`);
  }
  check(`${name} → caught`, caught);
}

console.log(`\nADMIN-DRAFT-EXAMS: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
