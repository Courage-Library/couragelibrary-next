#!/usr/bin/env node
/**
 * PATTERN-INTAKE-1 P2 (owner GO 2026-12-05) — offline gate PATTERN-INTAKE-P2 (no network, no DB): the "Pattern from AI"
 * page, its server action and service, the screen, and the link on Mock Tests › Patterns.
 *   G-1 page: requireAdminPage({ allowStaff: true }) is the FIRST awaited call (= the Patterns page; who may create patterns
 *       is unchanged); force-dynamic; noindex
 *   G-2 action: guardAdminAction({ allowStaff: true }) first; only PatternIntakeService.create; sanitized; revalidates
 *       the Patterns + Sections pages; never touches is_active
 *   G-3 service: guard first (allowStaff); draft exams through getAdminCategories({ includeDrafts: true }) (never the
 *       internal QA category); archived cycles left out; every list read paged (ROW-LIMIT); the cycle must belong to the
 *       exam; create checks the paste with checkPatternPaste BEFORE the RPC and writes ONLY through
 *       fn_exam_pattern_intake_create (no direct exam_patterns / pattern_sections / exam_selection_stages write); the
 *       prompt is the ACTIVE template (code v1 until activated) rendered with patternPromptValues
 *   G-4 mapCreateError: the function's own message (after "PATTERN_INTAKE: "), plain fallbacks; never raw SQL text
 *   G-5 screen: checks live with checkPatternPaste; the review renders only for a passing check; Create needs the
 *       "I checked every number" box; says inactive; draft exams marked "(Draft)"; uncertain values marked "Check";
 *       "choose one" groups shown; an unknown subject links to Master tree; no dangerouslySetInnerHTML
 *   G-6 Mock Tests › Patterns links to it (with the filtered exam)
 *   G-7 nothing public imports the service, the action or the screen
 *   G-8 registered in the CI offline list
 *   N-1…N-7 negative controls (each must FAIL)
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

const F = {
  page: 'app/(site)/admin/mock-tests/patterns/from-ai/page.tsx',
  action: 'app/(site)/admin/mock-tests/patterns/from-ai/actions.ts',
  service: 'services/patterns/pattern-intake.service.ts',
  view: 'components/admin/patterns/pattern-from-ai.tsx',
  manager: 'components/admin/admin-patterns-manager.tsx',
  ci: '.github/workflows/ci-gates.yml',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

/** mapCreateError, transpiled out of the service (the service itself imports "server-only") */
function loadMap(src) {
  const m = src.match(/function mapCreateError\([\s\S]*?\n\}\n/);
  if (!m) throw new Error('mapCreateError not found');
  const js = ts.transpileModule(`${m[0]}\nmodule.exports = mapCreateError;`, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const mod = new Module('mapCreateError');
  mod._compile(js, path.join(ROOT, F.service));
  return mod.exports;
}

function publicImporters() {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (rel === 'app/(site)/admin' || e.name === 'node_modules') continue;
        walk(rel);
      } else if (/\.(tsx?|jsx?)$/.test(e.name)) {
        const s = fs.readFileSync(path.join(ROOT, rel), 'utf8');
        if (/patterns\/pattern-intake\.service|patterns\/from-ai\/actions|admin\/patterns\/pattern-from-ai/.test(s)) out.push(rel);
      }
    }
  };
  walk('app');
  return out;
}

function rules(src) {
  const bad = [];
  const rule = (name, ok, detail = '') => { if (!ok) bad.push(`${name}${detail ? ` (${String(detail).slice(0, 300)})` : ''}`); };
  const page = strip(src.page);
  const action = strip(src.action);
  const svc = strip(src.service);
  const view = strip(src.view);

  // G-1
  const firstAwait = (page.match(/await [^\n;]+/) || [''])[0];
  // RBAC-FIX R-A: guards name their permission (was allowStaff: true) — mocks.edit (= createPatternAction), which the Staff preset holds
  rule('G-1a requireAdminPage({ permission: "mocks.edit" }) is the first awaited call', /^await requireAdminPage\(\{ permission: "mocks\.edit", path: "\/admin\/mock-tests\/patterns" \}\)/.test(firstAwait) && require('./lib/rbac-access-fixture.cjs').readPresets(ROOT).presets.staff.permissions.includes('mocks.edit'), firstAwait);
  rule('G-1b force-dynamic + noindex', /export const dynamic = "force-dynamic";/.test(page) && /robots: \{ index: false, follow: false \}/.test(page));

  // G-2
  const fn = (action.match(/export async function createPatternFromAiAction[\s\S]*?\n\}\n/) || [''])[0];
  rule('G-2a the action guards first (admin + staff) and returns a denial as it is', /\{\n\s+const a = await guardAdminAction\(\{ permission: "mocks\.edit" \}\);\n\s+if \(!a\.ok\) return a;/.test(fn));
  rule('G-2b only PatternIntakeService.create; sanitized; revalidates Patterns + Sections', /PatternIntakeService\.create\(/.test(fn) && /sanitizeActionResult\("createPatternFromAiAction"/.test(fn) && /revalidatePath\("\/admin\/mock-tests\/patterns"\)/.test(fn) && /revalidatePath\("\/admin\/mock-tests\/sections"\)/.test(fn));
  rule('G-2c "use server"; one exported action; never is_active', /^"use server";/.test(src.action) && (action.match(/export async function/g) || []).length === 1 && !/is_active/.test(action));

  // G-3
  rule('G-3a the service guards first with mocks.edit (= createPatternAction)', /const auth = await guardAdminAction\(\{ permission: "mocks\.edit" \}\);\s+if \(!auth\.ok\) return null;/.test(svc) && /static async screen\([^\n]*\{\n\s+const c = await ctx\(\);\n\s+if \(!c\) return fail\("UNAUTHORIZED"/.test(svc) && /static async create\([^\n]*\{\n\s+const c = await ctx\(\);\n\s+if \(!c\) return fail\("UNAUTHORIZED"/.test(svc));
  rule('G-3b draft exams via getAdminCategories({ includeDrafts: true }); archived cycles left out', /AdminService\.getAdminCategories\(\{ includeDrafts: true \}\)/.test(svc) && /\.neq\("status", "archived"\)/.test(svc));
  rule('G-3c list reads paged (exam_cycles, SUBJECT nodes, aliases) and a cut-short read refused', (svc.match(/pageAll</g) || []).length >= 3 && /cyclesRes\.error \|\| cyclesRes\.truncated/.test(svc) && /subjRes\.error \|\| subjRes\.truncated/.test(svc) && /aliasRes\.error \|\| aliasRes\.truncated/.test(svc));
  rule('G-3d active master SUBJECT nodes only', /\.eq\("node_type", "SUBJECT"\)\.eq\("is_active", true\)/.test(svc));
  rule('G-3e the cycle must belong to the exam', /if \(!cycle \|\| cycle\.examId !== exam\.id\) return fail\("NOT_FOUND"/.test(svc));
  const create = (svc.match(/static async create\([\s\S]*?\n {2}\}\n/) || [''])[0];
  const iChk = create.indexOf('checkPatternPaste(');
  const iRpc = create.indexOf('rpc("fn_exam_pattern_intake_create"');
  rule('G-3f create: checkPatternPaste (refused → errors) BEFORE the RPC; payload = the checked payload', iChk > 0 && iRpc > iChk && /if \(!chk\.ok\) return fail\("VALIDATION", "The answer has errors\.", chk\.errors\);/.test(create) && /p_payload: JSON\.parse\(JSON\.stringify\(chk\.payload\)\)/.test(create));
  rule('G-3g writes only through fn_exam_pattern_intake_create', !/from\("(exam_patterns|pattern_sections|exam_selection_stages|admin_audit_logs)"\)\.(insert|update|upsert|delete)/.test(svc) && !/\.from\("exam_patterns"\)[^;]*\.(insert|update|upsert|delete)\(/.test(svc));
  rule('G-3h the prompt = the ACTIVE PATTERN template rendered with patternPromptValues', /PromptTemplateService\.getActiveBody\("PATTERN"\)/.test(svc) && /renderTemplate\("PATTERN", active\.body, patternPromptValues\(/.test(svc));
  rule('G-3i the exam + cycle come from the screen, never from the paste', /examSlug: sel\.exam\.slug, cycleYear: sel\.cycle\.year/.test(create) && /p_exam_id: sel\.exam\.id,\n\s+p_cycle_id: sel\.cycle\.id,/.test(create));

  // G-4
  let map = null;
  try {
    map = loadMap(src.service);
  } catch (e) {
    rule('G-4 mapCreateError loads', false, e.message);
  }
  if (map) {
    const own = map({ code: '22023', message: 'PATTERN_INTAKE: stage "Tier 1": the sections give 70 questions / 140.00 marks, the stage says 80 / 160' });
    const dup = map({ code: '23505', message: 'PATTERN_INTAKE: the cycle already has a pattern for stage "Tier 1" — edit it in Mock Tests › Patterns' });
    const raw = map({ code: '23503', message: 'insert or update on table "pattern_sections" violates foreign key constraint "fk_x" DETAIL: Key (subject_id)=(…)' });
    const sel = map({ code: '23514', message: 'new row for relation "exam_selection_stages" violates check constraint "chk_selection_stage_paper"' });
    const perm = map({ code: '42501', message: 'permission denied for function fn_exam_pattern_intake_create' });
    rule('G-4 mapCreateError: the function\'s own message; 23505 → CONFLICT; constraint / permission text never shown',
      own.code === 'VALIDATION' && /^stage "Tier 1": the sections give 70/.test(own.error) && dup.code === 'CONFLICT' && /already has a pattern/.test(dup.error)
        && raw.code === 'DB_ERROR' && !/violates|constraint|Key \(/.test(raw.error) && sel.code === 'VALIDATION' && !/violates|constraint/.test(sel.error)
        && perm.code === 'FORBIDDEN' && !/fn_exam/.test(perm.error), JSON.stringify({ own, dup, raw, sel, perm }));
  }

  // G-5
  rule('G-5a live check with checkPatternPaste on the screen\'s exam / cycle / subjects / tiers', /checkPatternPaste\(x\.data, \{ examSlug: sel\.exam\.slug, cycleYear: sel\.cycle\.year, subjects: sel\.subjects, existingTiers: sel\.existingTiers \}\)/.test(view));
  rule('G-5b the review + Create render only for a passing check', /\{check\?\.ok && \(\n\s+<>\n\s+<Review value=\{check\.value\} \/>/.test(view));
  rule('G-5c Create needs the "I checked every number" box and says inactive', /disabled=\{!confirmed \|\| pending\} onClick=\{submit\} data-pattern-create=""/.test(view) && /I checked every number above against the official notification\./.test(view) && /\(inactive\)/.test(view) && /setConfirmed\(false\);/.test(view));
  // ADMIN-UX-5 (decision 137): the exam choice is the shared picker, which tags drafts "Draft" (tag never hidden here)
  rule('G-5d draft exams marked Draft (shared picker, tag shown); uncertain → "Check"; choose-one groups shown; unknown subject → Master tree', /<ExamPicker\s+exams=\{pickerExams\}\s+selectedId=\{chosenExam\}/.test(view) && !/<ExamPicker[^>]*hideTag/.test(view) && /<Chip tone="amber">Check/.test(view) && /Choose one: \{s\.choiceGroup\}/.test(view) && /href="\/admin\/master-tree"/.test(view));
  rule('G-5e no dangerouslySetInnerHTML; a client component', !/dangerouslySetInnerHTML/.test(view) && /^"use client";/.test(src.view));

  // G-6
  rule('G-6 Patterns links to Pattern from AI (with the filtered exam)', /href=\{currentCategory \? `\/admin\/mock-tests\/patterns\/from-ai\?exam=\$\{currentCategory\}` : "\/admin\/mock-tests\/patterns\/from-ai"\}/.test(src.manager));
  return bad;
}

const real = rules(SRC);
const groups = {
  'G-1': 'page: guard first (admin + staff), force-dynamic, noindex',
  'G-2': 'action: guard first, only the service, sanitized',
  'G-3': 'service: guard, drafts, paged reads, re-check before the RPC, writes only through the function',
  'G-4': 'mapCreateError: plain messages, never raw SQL',
  'G-5': 'screen: live check, review only when it passes, confirm box, inactive',
  'G-6': 'Patterns links to it',
};
for (const [g, label] of Object.entries(groups)) {
  const f = real.filter((x) => x.startsWith(g));
  check(`${g} ${label}`, f.length === 0, f.join('; '));
}
const pub = publicImporters();
check('G-7 nothing outside /admin imports the service, the action or the screen', pub.length === 0, pub.join(', '));
check('G-8 registered in the CI offline list', /q PATTERN-INTAKE-P2 node scripts\/test_pattern_intake_p2\.cjs \|\| fail=1/.test(SRC.ci));

const mut = (text, a, b) => {
  if (!text.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 80)}`);
  return text.replace(a, () => b);
};
const NEG = [
  ['N-1 the action without its guard', { action: mut(SRC.action, '  const a = await guardAdminAction({ permission: "mocks.edit" });\n  if (!a.ok) return a;\n', '') }],
  ['N-2 create without the server-side check', { service: mut(SRC.service, '    if (!chk.ok) return fail("VALIDATION", "The answer has errors.", chk.errors);\n', '') }],
  ['N-3 a direct exam_patterns insert in the service', { service: mut(SRC.service, '    const { data, error } = await c.db.rpc(', '    await c.db.from("exam_patterns").insert({});\n    const { data, error } = await c.db.rpc(') }],
  ['N-4 Create without the confirm box', { view: mut(SRC.view, 'disabled={!confirmed || pending} onClick={submit}', 'disabled={pending} onClick={submit}') }],
  ['N-5 raw database text shown', { service: mut(SRC.service, '  return { code: "DB_ERROR", error: "Could not create the pattern. Nothing was saved; try again." };', '  return { code: "DB_ERROR", error: m };') }],
  ['N-6 the page without its guard first', { page: mut(SRC.page, '  await requireAdminPage({ permission: "mocks.edit", path: "/admin/mock-tests/patterns" }); // first\n', '') }],
  ['N-7 the exam slug taken from the paste', { service: mut(SRC.service, '{ examSlug: sel.exam.slug, cycleYear: sel.cycle.year, subjects: sel.subjects', '{ examSlug: String((x.data as { exam?: string }).exam), cycleYear: sel.cycle.year, subjects: sel.subjects') }],
];
for (const [name, over] of NEG) {
  let caught;
  try {
    caught = rules({ ...SRC, ...over }).length > 0;
  } catch (e) {
    caught = false;
    console.log(`        (${e.message})`);
  }
  check(`${name} → caught`, caught);
}

console.log(`\nPATTERN-INTAKE-P2: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
