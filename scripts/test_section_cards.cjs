#!/usr/bin/env node
/**
 * SECTION-CARDS (MOCK-SAFETY-1, owner 2026-12-06) — offline gate (no network, no DB).
 * The admin section cards show "N in the bank · M published"; Enough / Short use M (published questions a mock can
 * draw) with the same rule as the "mock is buildable" check — never the bank, which counts drafts.
 * The real AdminService.getAdminSections + the real MockReadinessService.sectionCounts run against a fake client whose
 * rpc fn_mock_section_counts answers per exam (the database rule itself is pinned by MOCK-SAFETY / MOCK-SAFETY-LIVE):
 *   C-1 mapping: each section's bank and published counts are the rpc's in_bank / eligible for ITS exam + subject
 *   C-2 one rpc call per exam, with that exam's id and only its sections' subjects
 *   C-3 a failed rpc → ADMIN_SECTIONS_READ_FAILED (never a guessed count)
 *   C-4 Enough / Short (the card's `ready`): a drafts-only section (bank 30, published 0, needs 25) is Short; 25
 *       published is Enough; 24 published is Short
 *   C-5 the same rule as the build check: shortMessage flags exactly the sections the card calls Short
 *   C-6 the card text: "{bank} in the bank · {published} published", "— {needs − published} short" when Short
 *   G-1 registered in the CI offline list
 * Negative controls (each must FAIL):
 *   N-1 `ready` on the bank → a drafts-only section is "Enough" → C-4
 *   N-2 published taken from in_bank → C-1
 *   N-3 the rpc failure swallowed (empty counts) → C-3
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const F = {
  service: 'services/admin.service.ts',
  readiness: 'services/mock-readiness.service.ts',
  plan: 'lib/mocks/mock-plan.ts',
  helper: 'lib/admin/admin-exam-options.ts',
  choice: 'lib/mocks/choice.ts',
  medium: 'lib/mocks/medium.ts', // MOCK-MEDIUM (163): the readiness imports it (the real module, no I/O)
  ui: 'components/admin/admin-sections-manager.tsx',
  ci: '.github/workflows/ci-gates.yml',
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
const brk = (src, from, to) => { if (!src.includes(from)) throw new Error(`negative control did not change the source: ${from.slice(0, 80)}`); return src.replace(from, to); };

const transpile = (text, f) => ts.transpileModule(text, { fileName: f, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.React } }).outputText;
let n = 0;
function loadWith(rel, text, stubs) {
  const f = path.join(ROOT, rel.replace(/\.tsx?$/, `.__sc${n++}.ts`));
  const m = new Module(f, module);
  m.filename = f;
  m.paths = Module._nodeModulePaths(path.dirname(f));
  m.require = (id) => (id in stubs ? stubs[id] : require(id));
  m._compile(transpile(text, f), f);
  return m.exports;
}
const plan = loadWith(F.plan, SRC.plan, {});
const helper = loadWith(F.helper, SRC.helper, {});
const choice = loadWith(F.choice, SRC.choice, {});
const medium = loadWith(F.medium, SRC.medium, {});

// ---------- fixtures: SSC CGL (2 sections) and SSC GD (2 sections) ----------
const EX = { cgl: { id: 'e-cgl', title: 'SSC CGL', slug: 'ssc-cgl' }, gd: { id: 'e-gd', title: 'SSC GD Constable', slug: 'ssc-gd-constable' } };
const SECTIONS = [
  { id: 's-cgl-qa', exam: EX.cgl, pattern: 'p-cgl', subject: 'sub-qa', name: 'Quantitative Aptitude', need: 25, order: 1 },
  { id: 's-cgl-en', exam: EX.cgl, pattern: 'p-cgl', subject: 'sub-en', name: 'English Comprehension', need: 25, order: 2 },
  { id: 's-gd-hi', exam: EX.gd, pattern: 'p-gd', subject: 'sub-hi', name: 'Hindi', need: 20, order: 1 },
  { id: 's-gd-en', exam: EX.gd, pattern: 'p-gd', subject: 'sub-en', name: 'English', need: 20, order: 2 },
];
// what fn_mock_section_counts answers: per exam + subject (bank counts drafts; eligible = published + servable)
const COUNTS = {
  'e-cgl': { 'sub-qa': { in_bank: 30, eligible: 25 }, 'sub-en': { in_bank: 31, eligible: 24 } },
  'e-gd': { 'sub-hi': { in_bank: 174, eligible: 0 }, 'sub-en': { in_bank: 138, eligible: 1 } },
};
const sectionRow = (s) => ({
  id: s.id, section_name: s.name, num_questions: s.need, marks_per_question: 2, negative_mark: s.exam === EX.gd ? 0.25 : 0.5, section_order: s.order,
  created_at: '2026-12-06T10:00:00Z', pattern_id: s.pattern, subject_id: s.subject,
  exam_patterns: { id: s.pattern, name: 'Tier 1', duration_minutes: 60, exam_cycles: { exam_id: s.exam.id, exams: { ...s.exam } } },
  subjects: { id: s.subject, name: s.name, slug: s.subject, topics: [] },
});

function fakeClient(opts, calls) {
  const answer = (table) => {
    if (table === 'pattern_sections') return { data: SECTIONS.map(sectionRow), error: null };
    if (table === 'exams') return { data: Object.values(EX), error: null };
    return { data: [], error: null };
  };
  return {
    from(table) {
      const res = answer(table);
      const b = new Proxy({}, { get(_t, prop) { if (prop === 'then') return (ok, ko) => Promise.resolve(res).then(ok, ko); return () => b; } });
      return b;
    },
    async rpc(fn, args) {
      calls.push({ fn, args });
      if (fn !== 'fn_mock_section_counts') return { data: null, error: { message: `unexpected rpc ${fn}` } };
      if (opts.failRpc) return { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
      const per = COUNTS[args.p_exam_id] || {};
      return { data: args.p_subject_ids.filter((s) => per[s]).map((s) => ({ subject_id: s, ...per[s] })), error: null };
    },
  };
}

async function sections(svcText, readinessText, opts = {}) {
  const calls = [];
  const client = fakeClient(opts, calls);
  const sbStub = { createServerSupabaseClient: async () => client, createAdminServerSupabaseClient: () => client };
  const readiness = loadWith(F.readiness, readinessText, { '@/lib/supabase/server': sbStub, '@/lib/mocks/mock-plan': plan, '@/lib/mocks/choice': choice, '@/lib/mocks/medium': medium });
  const svc = loadWith(F.service, svcText, {
    '@/lib/ops/write-failure': { errorCode: () => 'X', reportWriteFailure: () => {} },
    '@/lib/qa/fixtures': { QA_RUN_SLUG_LIKE: 'qa-%' },
    '@/lib/supabase/server': sbStub,
    '@/lib/supabase/page-all': { readAllRows: async () => ({ data: [], error: null }) },
    '@/lib/mocks/server-reads': { publishedStaticMocksByTemplate: async () => new Map() },
    '@/lib/admin/admin-exam-options': helper,
    '@/services/user-profile.service': { UserProfileService: {} },
    // RBAC-FIX R-A: the service reads access via lib/auth/access (getAccess); getAdminSections never calls it
    '@/lib/auth/access': { getAccess: async () => { throw new Error('getAccess is not part of getAdminSections'); } },
    '@/services/mock-readiness.service': readiness,
    '@/lib/mocks/mock-plan': plan,
    '@/lib/questions/answer-key': { validAnswerKey: () => true },
    '@/lib/questions/past-paper': loadWith('lib/questions/past-paper.ts', fs.readFileSync(path.join(ROOT, 'lib/questions/past-paper.ts'), 'utf8'), {}), // IMPORTER-POLISH-B (the real file)
    '@/lib/mocks/rules': loadWith('lib/mocks/rules.ts', fs.readFileSync(path.join(ROOT, 'lib/mocks/rules.ts'), 'utf8'), {}), // MOCK-RULES 2a: the daily program's weekday field (the real file, no imports)
    '@/lib/utils': { getIstCurrentDateTime: () => '', getIstTomorrowDateStr: () => '', validateFutureLaunchDateTime: () => null, mapUiTestTypeToDbTestType: (x) => x },
  }).AdminService;
  const list = await svc.getAdminSections();
  return { list, calls };
}
const byId = (list) => Object.fromEntries(list.map((s) => [s.id, s]));

async function c1(svcText, rdText) {
  const { list } = await sections(svcText, rdText);
  const m = byId(list);
  const got = SECTIONS.map((s) => [s.id, m[s.id]?.questionsInBank, m[s.id]?.questionsPublished]);
  const want = SECTIONS.map((s) => [s.id, COUNTS[s.exam.id][s.subject].in_bank, COUNTS[s.exam.id][s.subject].eligible]);
  return { ok: JSON.stringify(got) === JSON.stringify(want), detail: JSON.stringify(got) };
}
async function c3(svcText, rdText) {
  try {
    const { list } = await sections(svcText, rdText, { failRpc: true });
    return { ok: false, detail: `returned ${list.length} rows instead of throwing` };
  } catch (e) {
    return { ok: e.message === 'ADMIN_SECTIONS_READ_FAILED', detail: e.message };
  }
}
// the card's Enough rule, taken from the component source and run on its own
function readyFrom(uiText) {
  const m = /const ready = \(s: AdminSectionItem\) => ([^;]+);/.exec(uiText);
  if (!m) throw new Error('the card\'s ready rule was not found');
  // eslint-disable-next-line no-new-func
  return new Function('s', `return ${m[1]};`);
}
function c4(uiText) {
  const ready = readyFrom(uiText);
  const drafts = { questionCount: 25, questionsInBank: 30, questionsPublished: 0 };
  const full = { questionCount: 25, questionsInBank: 30, questionsPublished: 25 };
  const one = { questionCount: 25, questionsInBank: 40, questionsPublished: 24 };
  const r = [ready(drafts), ready(full), ready(one)];
  return { ok: JSON.stringify(r) === JSON.stringify([false, true, false]), detail: JSON.stringify(r) };
}

(async () => {
  try {
    let r = await c1(SRC.service, SRC.readiness); check('C-1 each card\'s bank / published = the rpc\'s in_bank / eligible for its exam + subject', r.ok, r.detail);
    {
      const { calls } = await sections(SRC.service, SRC.readiness);
      const per = calls.map((c) => `${c.fn}:${c.args.p_exam_id}:${[...c.args.p_subject_ids].sort().join('+')}`).sort();
      check('C-2 one rpc per exam, with that exam\'s id and only its sections\' subjects', JSON.stringify(per) === JSON.stringify(['fn_mock_section_counts:e-cgl:sub-en+sub-qa', 'fn_mock_section_counts:e-gd:sub-en+sub-hi']), JSON.stringify(per));
    }
    r = await c3(SRC.service, SRC.readiness); check('C-3 a failed rpc → ADMIN_SECTIONS_READ_FAILED (never a guessed count)', r.ok, r.detail);
    r = c4(SRC.ui); check('C-4 Enough / Short use PUBLISHED: drafts-only 30 → Short; 25 published → Enough; 24 → Short', r.ok, r.detail);
    {
      const { list } = await sections(SRC.service, SRC.readiness);
      const ready = readyFrom(SRC.ui);
      const cardShort = list.filter((s) => !ready(s)).map((s) => s.name).sort();
      const msg = plan.shortMessage(list.map((s) => ({ name: s.name, required: s.questionCount, eligible: s.questionsPublished, inBank: s.questionsInBank, short: 0 }))) || '';
      const checkShort = list.filter((s) => msg.includes(`${s.name} needs`)).map((s) => s.name).sort();
      check('C-5 the card and the build check call the same sections Short', JSON.stringify(cardShort) === JSON.stringify(checkShort) && cardShort.length === 3, `card ${cardShort} · check ${checkShort}`);
    }
    // ADMIN-UX-12 (owner design #148): the pattern page's row says "{short} short · {bank} in bank" (orange) or
    // "Ready · {bank} in bank" (green) + "{published} of {needed} published" — the same three numbers as the old card
    check('C-6 the row text: "{short} short · {bank} in bank" / "Ready · {bank} in bank" + "{published} of {needed} published"',
      /const short = sec\.questionCount - \(sec\.questionsPublished \|\| 0\);/.test(SRC.ui)
      && /label=\{ok \? `Ready · \$\{sec\.questionsInBank \|\| 0\} in bank` : `\$\{short\} short · \$\{sec\.questionsInBank \|\| 0\} in bank`\}/.test(SRC.ui)
      && /\{sec\.questionsPublished \|\| 0\} of \{sec\.questionCount\} published/.test(SRC.ui)
      && /const ok = ready\(sec\);/.test(SRC.ui) && /data-section-counts/.test(SRC.ui));
    check('G-1 registered in the CI offline list', /q SECTION-CARDS node scripts\/test_section_cards\.cjs \|\| fail=1/.test(SRC.ci));

    const nc = (name, res) => check(`${name} (must fail)`, !res.ok, 'the broken copy still passed');
    nc('N-1 `ready` on the bank → a drafts-only section is "Enough" → C-4', c4(brk(SRC.ui, 'const ready = (s: AdminSectionItem) => (s.questionsPublished || 0) >= s.questionCount;', 'const ready = (s: AdminSectionItem) => (s.questionsInBank || 0) >= s.questionCount;')));
    nc('N-2 published taken from in_bank → C-1', await c1(brk(SRC.service, 'it.questionsPublished = c ? c.eligible : 0;', 'it.questionsPublished = c ? c.inBank : 0;'), SRC.readiness));
    nc('N-3 the rpc failure swallowed → C-3', await c3(SRC.service, brk(SRC.readiness, '    if (error) throw new Error("MOCK_SECTION_COUNTS_READ_FAILED");\n', '    if (error) return out;\n')));
  } catch (e) {
    check('SECTION-CARDS ran', false, e.stack);
  }
  for (const l of lines) console.log(l);
  console.log(`\nSECTION-CARDS: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
