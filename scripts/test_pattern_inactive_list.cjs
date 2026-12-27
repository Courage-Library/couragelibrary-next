#!/usr/bin/env node
/**
 * PATTERN-INACTIVE-LIST (owner, URGENT 2026-12-06) — offline gate (no network, no DB).
 * Mock Tests › Patterns showed ALL 0 / "No patterns yet" right after Pattern from AI created an INACTIVE pattern for a
 * DRAFT exam (SSC GD): the list read with the signed-in client, and the public policy on exam_patterns is
 * is_active = true. The admin list now reads with the service role (admin pages only, after requireAdminPage) and a
 * failed read THROWS (the admin error page: "This page could not be loaded"), never an empty list.
 *   P-1 getAdminPatterns (real code, fake clients that apply the public policies to the signed-in client): the INACTIVE
 *       pattern of the DRAFT exam is listed with its exam; the active pattern too; ALL = 2, ACTIVE = 1, INACTIVE = 1
 *   P-2 the exam filter (Pattern from AI's back link ?category=<exam id>) lists the draft exam's inactive pattern
 *   P-3 a failed exam_patterns read throws ADMIN_PATTERNS_READ_FAILED (no empty list)
 *   C-1 PATTERN-SECTION-COUNT (owner, 2026-12-06): each card counts ITS pattern's sections (the CGL card said 5 = the
 *       legacy subjects row count, CGL has 4); C-2 a failed sections read throws (no wrong count)
 *   S-1 getAdminSections: the sections of the INACTIVE pattern keep their pattern + exam; the exam filter finds them
 *   S-2 a failed pattern_sections read throws ADMIN_SECTIONS_READ_FAILED (never the "subjects as sections" fallback)
 *   W-1 every caller of getAdminPatterns / getAdminSections is an admin page that calls requireAdminPage first
 *   W-2 Mock Tests (mock creation) offers ACTIVE patterns only; Sections keeps every pattern
 *   W-3 the activate toggle: guardAdminAction first, service-role update, revalidates Patterns + Sections + exam pages +
 *       the "learn" tag; the patterns UI shows the toggle and the empty state only when nothing is listed
 *   W-4 the admin error boundary exists and shows an error, never "no data"
 *   G-1 registered in the CI offline list
 *   N-1…N-6 negative controls (each must FAIL): the signed-in client in getAdminPatterns; no throw on a failed patterns
 *       read; the signed-in client in getAdminSections; no throw on a failed sections read; Mock Tests without the
 *       active filter; a caller without requireAdminPage; N-7 the card count from the legacy subjects table
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

let passed = 0;
let failed = 0;
const lines = [];
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  lines.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 600)}`}`);
};

const F = {
  service: 'services/admin.service.ts',
  helper: 'lib/admin/admin-exam-options.ts',
  mocksPage: 'app/(site)/admin/mock-tests/page.tsx',
  patternsPage: 'app/(site)/admin/mock-tests/patterns/page.tsx',
  // ADMIN-UX-12 (owner D4): the Sections page is retired; each pattern's page shows its sections
  patternPage: 'app/(site)/admin/mock-tests/patterns/[id]/page.tsx',
  importPage: 'app/(site)/admin/questions/add/bulk/page.tsx', // ADMIN-UX-11: the bulk importer page moved (import → add/bulk), same rules
  actions: 'app/(site)/admin/actions.ts',
  patternsUi: 'components/admin/admin-patterns-manager.tsx',
  errorPage: 'app/(site)/admin/error.tsx',
  ci: '.github/workflows/ci-gates.yml',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));

const transpile = (text, f) => ts.transpileModule(text, { fileName: f, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
let n = 0;
function loadWith(rel, text, stubs) {
  const f = path.join(ROOT, rel.replace(/\.ts$/, `.__pil${n++}.ts`));
  const m = new Module(f, module);
  m.filename = f;
  m.paths = Module._nodeModulePaths(path.dirname(f));
  m.require = (id) => {
    if (id in stubs) return stubs[id];
    return require(id);
  };
  m._compile(transpile(text, f), f);
  return m.exports;
}
const helper = loadWith(F.helper, SRC.helper, {});

// ---------- fixtures: SSC CGL (active exam, active pattern) + SSC GD (DRAFT exam, INACTIVE pattern) ----------
const EX = { cgl: { id: 'e-cgl', title: 'SSC CGL', slug: 'ssc-cgl', is_active: true }, gd: { id: 'e-gd', title: 'SSC GD Constable', slug: 'ssc-gd-constable', is_active: false } };
const examEmbed = (e, role) => (role === 'service' || e.is_active ? { id: e.id, title: e.title, slug: e.slug } : null); // public policy: exams.is_active = true
const PAT = [
  { id: 'p-gd', name: 'Tier 1', tier_name: 'Tier 1 (CBE)', is_active: false, created_at: '2026-12-06T10:00:00Z', exam: EX.gd, cycle: { id: 'c-gd', cycle_year: 2026, status: 'upcoming' } },
  { id: 'p-cgl', name: 'Tier 1', tier_name: 'Tier 1 (CBE)', is_active: true, created_at: '2026-11-01T10:00:00Z', exam: EX.cgl, cycle: { id: 'c-cgl', cycle_year: 2026, status: 'active' } },
];
const patternRow = (p, role) => ({
  id: p.id, name: p.name, tier_name: p.tier_name, duration_minutes: 60, total_questions: 80, total_marks: 160, negative_mark_value: 0.25,
  is_active: p.is_active, created_at: p.created_at,
  exam_cycles: { ...p.cycle, exam_id: p.exam.id, exams: examEmbed(p.exam, role) },
});
const visible = (p, role) => role === 'service' || p.is_active; // public policy: exam_patterns.is_active = true
const SECTIONS = [
  { id: 's-gd-1', section_name: 'Elementary Mathematics', pattern: PAT[0], order: 1 },
  { id: 's-gd-2', section_name: 'General Knowledge and General Awareness', pattern: PAT[0], order: 2 },
  { id: 's-cgl-1', section_name: 'Quantitative Aptitude', pattern: PAT[1], order: 1 },
];
const sectionRow = (s, role) => ({
  id: s.id, section_name: s.section_name, num_questions: 20, marks_per_question: 2, negative_mark: 0.5, section_order: s.order,
  created_at: '2026-12-06T10:00:00Z', pattern_id: s.pattern.id, subject_id: null, subjects: null,
  exam_patterns: visible(s.pattern, role) ? { id: s.pattern.id, name: s.pattern.name, duration_minutes: 60, exam_cycles: { exam_id: s.pattern.exam.id, exams: examEmbed(s.pattern.exam, role) } } : null,
});

/** a fake supabase-js client; role 'user' applies the public RLS policies, 'service' sees everything */
function fakeClient(role, fail) {
  const answer = (table) => {
    if (fail && fail[table]) return { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
    if (table === 'exam_patterns') return { data: PAT.filter((p) => visible(p, role)).map((p) => patternRow(p, role)), error: null };
    if (table === 'pattern_sections') return { data: SECTIONS.map((s) => sectionRow(s, role)), error: null };
    if (table === 'exams') return { data: Object.values(EX).filter((e) => role === 'service' || e.is_active).map(({ id, title, slug }) => ({ id, title, slug })), error: null };
    if (table === 'subjects') return { data: null, count: 5, error: null }; // prod: 5 legacy rows — never a pattern's section count
    if (table === 'canonical_taxonomy_nodes') return { data: [{ id: 'n-qa', name: 'Quantitative Aptitude', slug: 'qa', is_active: true, topics: [] }], error: null };
    return { data: [], error: null };
  };
  return {
    from(table) {
      const res = answer(table);
      const b = new Proxy({}, {
        get(_t, prop) {
          if (prop === 'then') return (ok, ko) => Promise.resolve(res).then(ok, ko);
          return () => b;
        },
      });
      return b;
    },
  };
}

function loadService(text, fail) {
  const stubs = {
    '@/lib/ops/write-failure': { errorCode: () => 'X', reportWriteFailure: () => {} },
    '@/lib/qa/fixtures': { QA_RUN_SLUG_LIKE: 'qa-%' },
    '@/lib/supabase/server': {
      createServerSupabaseClient: async () => fakeClient('user', fail),
      createAdminServerSupabaseClient: () => fakeClient('service', fail),
    },
    '@/lib/supabase/page-all': { readAllRows: async () => ({ data: [], error: null }) },
    '@/lib/mocks/server-reads': { publishedStaticMocksByTemplate: async () => new Map() },
    '@/lib/admin/admin-exam-options': helper,
    '@/services/user-profile.service': { UserProfileService: {} },
    // MOCK-SAFETY-1: the section cards' counts come from fn_mock_section_counts (gated by SECTION-CARDS); none here
    '@/services/mock-readiness.service': { MockReadinessService: { sectionCounts: async () => new Map() } },
    '@/lib/mocks/mock-plan': { storedNumber: (v, f) => (v === null || v === undefined || v === '' ? f : Number.isFinite(Number(v)) ? Number(v) : f) },
    // RBAC-FIX R-A: the service reads access via lib/auth/access (getAccess); the list functions never call it
    '@/lib/auth/access': { getAccess: async () => { throw new Error('getAccess is not part of the admin lists'); } },
    '@/lib/questions/answer-key': { validAnswerKey: () => true },
    '@/lib/questions/past-paper': loadWith('lib/questions/past-paper.ts', fs.readFileSync(path.join(ROOT, 'lib/questions/past-paper.ts'), 'utf8'), {}), // IMPORTER-POLISH-B (the real file)
    '@/lib/mocks/rules': loadWith('lib/mocks/rules.ts', fs.readFileSync(path.join(ROOT, 'lib/mocks/rules.ts'), 'utf8'), {}), // MOCK-RULES 2a: the daily program's weekday field (the real file, no imports)
    '@/lib/utils': { getIstCurrentDateTime: () => '', getIstTomorrowDateStr: () => '', validateFutureLaunchDateTime: () => null, mapUiTestTypeToDbTestType: (x) => x },
  };
  return loadWith(F.service, text, stubs).AdminService;
}

// ---------- the checks, as functions of the source (so the negative controls can run them on a broken copy) ----------
async function patternsListed(svcText) {
  const list = await loadService(svcText).getAdminPatterns();
  const gd = list.find((p) => p.id === 'p-gd');
  const cgl = list.find((p) => p.id === 'p-cgl');
  const counts = { ALL: list.length, ACTIVE: list.filter((p) => p.isActive).length, INACTIVE: list.filter((p) => !p.isActive).length };
  const ok = !!gd && gd.isActive === false && gd.categoryId === 'e-gd' && gd.categoryName === 'SSC GD Constable' && !!cgl && cgl.isActive === true && counts.ALL === 2 && counts.ACTIVE === 1 && counts.INACTIVE === 1;
  return { ok, detail: JSON.stringify(counts) };
}
async function sectionCounts(svcText) {
  const list = await loadService(svcText).getAdminPatterns();
  const c = Object.fromEntries(list.map((p) => [p.id, p.sectionsCount]));
  return { ok: c['p-gd'] === 2 && c['p-cgl'] === 1, detail: JSON.stringify(c) };
}
async function patternsFiltered(svcText) {
  const byId = await loadService(svcText).getAdminPatterns('e-gd');
  const bySlug = await loadService(svcText).getAdminPatterns('ssc-gd-constable');
  return { ok: byId.length === 1 && byId[0].id === 'p-gd' && bySlug.length === 1, detail: `${byId.length}/${bySlug.length}` };
}
async function throwsOn(svcText, fn, table, code) {
  try {
    const r = await fn(loadService(svcText, { [table]: true }));
    return { ok: false, detail: `returned ${Array.isArray(r) ? r.length + ' rows' : typeof r} instead of throwing` };
  } catch (e) {
    return { ok: e.message === code, detail: e.message };
  }
}
async function sectionsKeepExam(svcText) {
  const list = await loadService(svcText).getAdminSections();
  const gd = list.filter((s) => s.patternId === 'p-gd');
  const filtered = await loadService(svcText).getAdminSections(undefined, 'e-gd');
  const ok = gd.length === 2 && gd.every((s) => s.categoryId === 'e-gd' && s.categoryName === 'SSC GD Constable' && s.patternName === 'Tier 1') && filtered.length === 2;
  return { ok, detail: JSON.stringify(gd.map((s) => [s.categoryName, s.patternName])) + ` filtered=${filtered.length}` };
}
const CALLERS = ['mocksPage', 'patternsPage', 'patternPage', 'importPage']; // ADMIN-UX-12: the pattern page replaced Sections
function guardFirst(text) {
  const g = text.indexOf('await requireAdminPage(');
  const c = text.search(/AdminService\.getAdmin(Patterns|Sections)\(/);
  return g > -1 && c > -1 && g < c;
}
const mocksActiveOnly = (text) => /patterns=\{patterns\.filter\(\(p\) => p\.isActive\)\}/.test(text);

const svc = SRC.service;
const brk = (re, to) => { const out = svc.replace(re, to); if (out === svc) throw new Error(`negative control did not change the source: ${re}`); return out; };
const fnBody = (name) => { const i = svc.indexOf(`static async ${name}(`); return svc.slice(i, svc.indexOf('\n  /**', i)); };

(async () => {
  let r;
  r = await patternsListed(svc); check('P-1 the INACTIVE pattern of the DRAFT exam is listed with its exam; ALL 2 / ACTIVE 1 / INACTIVE 1', r.ok, r.detail);
  r = await patternsFiltered(svc); check('P-2 the exam filter (Pattern from AI back link, id or slug) lists the draft exam\'s inactive pattern', r.ok, r.detail);
  r = await throwsOn(svc, (S) => S.getAdminPatterns(), 'exam_patterns', 'ADMIN_PATTERNS_READ_FAILED'); check('P-3 a failed patterns read throws (error page), never an empty list', r.ok, r.detail);
  r = await sectionCounts(svc); check('C-1 each card counts its own pattern\'s sections only (GD 2, CGL 1 in the fixture; not the 5 legacy subjects)', r.ok, r.detail);
  r = await throwsOn(svc, (S) => S.getAdminPatterns(), 'pattern_sections', 'ADMIN_PATTERNS_READ_FAILED'); check('C-2 a failed sections read on the Patterns list throws, never a wrong count', r.ok, r.detail);
  r = await sectionsKeepExam(svc); check('S-1 the INACTIVE pattern\'s sections keep their pattern + exam; the exam filter finds them', r.ok, r.detail);
  r = await throwsOn(svc, (S) => S.getAdminSections(), 'pattern_sections', 'ADMIN_SECTIONS_READ_FAILED'); check('S-2 a failed sections read throws, never the "subjects as sections" fallback', r.ok, r.detail);

  const pBody = fnBody('getAdminPatterns');
  const sBody = fnBody('getAdminSections');
  check('S-3 both functions read with the service role, not the signed-in client', /const sb = createAdminServerSupabaseClient\(\);/.test(pBody) && /const sb = createAdminServerSupabaseClient\(\);/.test(sBody) && !/createServerSupabaseClient\(/.test(pBody + sBody));

  const callers = fs.readdirSync(path.join(ROOT, 'app'), { recursive: true }).map((f) => path.join('app', String(f)).replace(/\\/g, '/')).filter((f) => /\.(ts|tsx)$/.test(f)).filter((f) => /AdminService\.getAdmin(Patterns|Sections)\(/.test(read(f)));
  const expected = CALLERS.map((k) => F[k]).sort();
  check('W-1a the callers are exactly the four admin pages', JSON.stringify(callers.sort()) === JSON.stringify(expected), callers.join(', '));
  for (const k of CALLERS) check(`W-1b ${F[k]} calls requireAdminPage before the read`, guardFirst(SRC[k]));
  check('W-2a Mock Tests (mock creation) offers ACTIVE patterns only', mocksActiveOnly(SRC.mocksPage));
  // ADMIN-UX-12: the pattern page finds ITS pattern among every pattern (active or not) — no active filter
  check('W-2b the pattern page and Patterns use every pattern (no active filter)', /const pattern = patterns\.find\(\(p\) => p\.id === id\);/.test(SRC.patternPage) && !/isActive/.test(SRC.patternPage) && /patterns=\{patterns\}/.test(SRC.patternsPage));

  const tBody = (() => { const a = SRC.actions; const i = a.indexOf('export async function togglePatternStatusAction('); return a.slice(i, a.indexOf('\n}\n', i)); })();
  // RBAC-FIX R-A: was allowStaff (staff + admin) → mocks.edit, held by the Staff and Admin presets
  const { presets } = require(path.join(ROOT, 'scripts/lib/rbac-access-fixture.cjs')).readPresets(ROOT);
  check('W-3a toggle: guard first, service-role update of is_active', presets.staff.permissions.includes('mocks.edit') && presets.admin.permissions.includes('mocks.edit') && /const authCheck = await guardAdminAction\(\{ permission: "mocks\.edit" \}\);\n\s+if \(!authCheck\.ok\) return authCheck;/.test(tBody) && /createAdminServerSupabaseClient\(\)/.test(tBody) && /\.from\("exam_patterns"\)\.update\(\{ is_active: !currentActive \}\)\.eq\("id", patternId\)/.test(tBody));
  check('W-3b toggle revalidates Patterns, Sections, exam pages and the "learn" tag', ['revalidatePath("/admin/mock-tests/patterns")', 'revalidatePath("/admin/mock-tests/sections")', 'revalidatePath("/exams/[slug]", "page")', 'revalidateTag("learn")'].every((s) => tBody.includes(s)));
  // ADMIN-UX-12 (owner design #148): the counter boxes are gone; the list still shows inactive patterns (no filter drops
  // them) with their status tag, and each row offers the toggle (Make inactive… / Make active…)
  check('W-3c the patterns UI lists inactive patterns with their tag and has the toggle', /togglePatternStatusAction\(pattern\.id, pattern\.isActive\)/.test(SRC.patternsUi) && /<StatusChip status=\{pattern\.isActive \? "ACTIVE" : "INACTIVE"\} \/>/.test(SRC.patternsUi) && /label: pattern\.isActive \? "Make inactive…" : "Make active…"/.test(SRC.patternsUi) && !/isActive\) return false/.test(SRC.patternsUi));
  check('W-4 the admin error boundary shows an error with Retry', /This page could not be loaded/.test(SRC.errorPage) && /onClick=\{reset\}/.test(SRC.errorPage));
  check('G-1 registered in the CI offline list', /q PATTERN-INACTIVE-LIST node scripts\/test_pattern_inactive_list\.cjs \|\| fail=1/.test(SRC.ci));

  // ---------- negative controls: each broken copy must make its check FAIL ----------
  const neg = async (name, fn) => { let res; try { res = await fn(); } catch (e) { res = { ok: false, detail: e.message }; } check(`${name} (must fail)`, !res.ok, 'the broken copy still passed'); };
  const userPatterns = brk(/(static async getAdminPatterns[\s\S]*?)const sb = createAdminServerSupabaseClient\(\);/, '$1const sb = await createServerSupabaseClient();');
  const userSections = brk(/(static async getAdminSections[\s\S]*?)const sb = createAdminServerSupabaseClient\(\);/, '$1const sb = await createServerSupabaseClient();');
  await neg('N-1 getAdminPatterns with the signed-in client hides the inactive pattern', () => patternsListed(userPatterns));
  await neg('N-2 no throw on a failed patterns read → empty list', () => throwsOn(brk(/\n\s+if \(patternsRes\.error\) throw new Error\("ADMIN_PATTERNS_READ_FAILED"\);/, ''), (S) => S.getAdminPatterns(), 'exam_patterns', 'ADMIN_PATTERNS_READ_FAILED'));
  await neg('N-3 getAdminSections with the signed-in client loses the inactive pattern\'s exam', () => sectionsKeepExam(userSections));
  await neg('N-4 no throw on a failed sections read → the fallback list', () => throwsOn(brk(/\n\s+if \(patternSectionsRes\.error\) throw new Error\("ADMIN_SECTIONS_READ_FAILED"\);/, ''), (S) => S.getAdminSections(), 'pattern_sections', 'ADMIN_SECTIONS_READ_FAILED'));
  await neg('N-7 the card count from the legacy subjects table', () => sectionCounts(brk('sectionsCount: sectionsByPattern.get(p.id) ?? 0,', 'sectionsCount: 5,')));
  await neg('N-5 Mock Tests without the active filter', async () => ({ ok: mocksActiveOnly(SRC.mocksPage.replace('patterns={patterns.filter((p) => p.isActive)}', 'patterns={patterns}')) }));
  await neg('N-6 a caller reading before requireAdminPage', async () => ({ ok: guardFirst('const x = await AdminService.getAdminPatterns();\nawait requireAdminPage({});') }));

  for (const l of lines) console.log(l);
  console.log(`\nPATTERN-INACTIVE-LIST: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FAIL  PATTERN-INACTIVE-LIST crashed:', e.message); process.exit(1); });
