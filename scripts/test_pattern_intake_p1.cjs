#!/usr/bin/env node
/**
 * PATTERN-INTAKE-1 P1 (owner GO 2026-12-05) — offline gate PATTERN-INTAKE-P1 (no network, no DB). "Pattern from AI":
 * the PATTERN prompt type, the paste contract + checker (lib/patterns/pattern-intake-contract.ts) and migration 157
 * (pattern_sections.choice_group, the PATTERN template type, fn_exam_pattern_intake_create).
 *   C-1 contract: a correct answer passes; subject names resolve to master ids (name or alias); the payload carries ids,
 *       never names; "choose one" groups count ONE section; uncertain values are listed
 *   C-2 refusals with a plain message: unknown subject, PET as a section, PET as a tier, sums that do not add up, a group
 *       of one, a group with different sizes, a tier the cycle already has, a tier twice, wrong exam / cycle / contract,
 *       unknown key, "none" with a value, negative mark > marks per question, section time > stage, bad choice_group,
 *       3 decimals, 6 stages, 21 sections, a non-object answer
 *   P-1 prompt: PATTERN_TEMPLATE_V1 is valid for PATTERN; rendered with real values its JSON example parses and passes
 *       the checker once the placeholder subjects are the master names; EXISTING_TIERS rule only when there are tiers
 *   S-1 SQL ↔ TS parity: PATTERN placeholders (allowed + required), the template type list (CHECK + save_draft) =
 *       TEMPLATE_TYPES, the choice_group format (column CHECK + function) = CHOICE_GROUP_RE, the limits (stages, sections,
 *       questions, marks, minutes, negative)
 *   M-1 migration hygiene: no BEGIN / COMMIT; preflight (156 applied, 157 not, no PATTERN rows, md5 pins); patterns are
 *       inserted INACTIVE; audited PATTERN_INTAKE_CREATE; INVOKER (no SECURITY DEFINER), search_path ''; service_role only
 *   R-1 rollback: ROLLBACK-CHAIN line; refuses while PATTERN rows / choice groups exist; drops the function + column;
 *       restores the CHECK without PATTERN; md5 proof of the restored bodies
 *   W-1 wiring: CODE_V1 serves PATTERN (no seeded active row — DEPLOY-BEFORE-ACTIVATE); the editor labels the type
 *   G-1 registered in the CI offline list (and the DB gate in the live list + caps + CANON)
 *   N-1…N-8 negative controls (each must FAIL)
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
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 900)}`}`);
};

const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
const transpile = (text, f) => ts.transpileModule(text, { fileName: f, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
require.extensions['.ts'] = (m, filename) => m._compile(transpile(fs.readFileSync(filename, 'utf8'), filename), filename);
const loadText = (rel, text) => {
  const f = path.join(ROOT, rel);
  const m = new Module(f, module);
  m.filename = f;
  m.paths = Module._nodeModulePaths(path.dirname(f));
  m._compile(transpile(text, f), f);
  return m.exports;
};

const F = {
  contract: 'lib/patterns/pattern-intake-contract.ts',
  prompt: 'lib/prompts/pattern-prompt.ts',
  template: 'lib/prompts/template.ts',
  service: 'services/prompts/prompt-template.service.ts',
  editor: 'components/admin/prompts/prompt-templates-editor.tsx',
  sql: 'supabase/migrations/20261205000157_pattern_intake_p1.sql',
  rollback: 'docs/database/rollback/157_rollback.sql',
  ci: '.github/workflows/ci-gates.yml',
  caps: 'scripts/ci/live-gate-caps.json',
  canon: 'scripts/ci/test_ci_scripts.cjs',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));

const SUBJECTS = [
  { id: '00000000-0000-4000-8000-000000000001', name: 'General Intelligence and Reasoning', aliases: ['Reasoning'] },
  { id: '00000000-0000-4000-8000-000000000002', name: 'General Knowledge and General Awareness', aliases: [] },
  { id: '00000000-0000-4000-8000-000000000003', name: 'Elementary Mathematics', aliases: [] },
  { id: '00000000-0000-4000-8000-000000000004', name: 'English', aliases: [] },
  { id: '00000000-0000-4000-8000-000000000005', name: 'Hindi', aliases: [] },
];
const CTX = { examSlug: 'ssc-gd-constable', cycleYear: 2026, subjects: SUBJECTS, existingTiers: [] };
const sec = (subject, extra = {}) => ({ subject, questions: 20, marks_per_question: 2, negative_mark: 0.5, ...extra });
const GOOD = () => ({
  contract: 'pattern-intake',
  contract_version: 1,
  exam: 'ssc-gd-constable',
  cycle_year: 2026,
  source: { notification: 'Constable (GD) examination notice', date: '2025-12-01', url: 'https://ssc.gov.in/notice' },
  stages: [
    {
      tier: 'CBE',
      questions: 80,
      marks: 160,
      duration_minutes: 60,
      negative_marking: { type: 'fixed', value: 0.5 },
      sections: [
        sec('Reasoning'),
        sec('General Knowledge and General Awareness', { uncertain: true, uncertain_reason: 'split not stated' }),
        sec('elementary  mathematics'),
        sec('English', { choice_group: 'language' }),
        sec('Hindi', { choice_group: 'language' }),
      ],
    },
  ],
  selection_process: [{ stage: 'PET', name: 'Physical Efficiency Test', nature: 'QUALIFYING', details: { male: '5 km in 24 minutes' } }],
});
const tweak = (fn) => {
  const g = GOOD();
  fn(g);
  return g;
};
const S0 = (g) => g.stages[0];

const sqlArr = (s) => [...s.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
const sameSet = (a, b) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

function rules(M, src) {
  const C = M.contract;
  const bad = [];
  const rule = (name, ok, detail = '') => { if (!ok) bad.push(`${name}${detail ? ` (${String(detail).slice(0, 400)})` : ''}`); };
  const refuses = (name, input, ctx, re) => {
    const r = C.checkPatternPaste(input, ctx || CTX);
    rule(name, r.ok === false && r.errors.some((e) => re.test(e.message)), JSON.stringify(r.ok ? 'passed' : r.errors));
  };

  // C-1
  const ok = C.checkPatternPaste(GOOD(), CTX);
  rule('C-1a a correct answer passes', ok.ok, JSON.stringify(ok.errors));
  if (ok.ok) {
    const st = ok.value.stages[0];
    rule('C-1b names / aliases resolve to master ids', st.sections.map((s) => s.subjectId.slice(-1)).join('') === '12345' && st.sections[0].name === 'General Intelligence and Reasoning');
    rule('C-1c one section per choice group is counted', st.counted.questions === 80 && st.counted.marks === 160);
    rule('C-1d the uncertain value is listed', ok.value.uncertain.length === 1 && ok.value.uncertain[0].path === 'stages[0].sections[1]');
    const p = JSON.stringify(ok.payload);
    rule('C-1e the payload carries ids, never subject names or section uncertain flags', /"subject_id":"00000000-0000-4000-8000-000000000001"/.test(p) && !/"subject":/.test(p) && !/sections[^\]]*"uncertain"/.test(p), p);
    rule('C-1f the payload keeps choice_group + the selection process', /"choice_group":"language"/.test(p) && /"selection_process":\[\{"stage":"PET"/.test(p));
    rule('C-1g the payload never carries the exam, cycle or contract', !/"exam"|"cycle_year"|"contract"/.test(p));
  }
  const noneOk = C.checkPatternPaste(tweak((g) => { S0(g).negative_marking = { type: 'none', value: 0 }; S0(g).sections.forEach((s) => (s.negative_mark = 0)); }), CTX);
  rule('C-1h no negative marking (type none, value 0) passes', noneOk.ok, JSON.stringify(noneOk.errors));

  // C-2
  refuses('C-2a unknown subject → create it in Master tree', tweak((g) => (S0(g).sections[0].subject = 'Computer Knowledge')), null, /not in the master tree\..*create it in Master tree first/);
  refuses('C-2b PET as a section → selection_process', tweak((g) => (S0(g).sections[0].subject = 'PET')), null, /selection stage, not a written section/);
  refuses('C-2c PET as a tier → selection_process', tweak((g) => (S0(g).tier = 'PET')), null, /not a written stage/);
  refuses('C-2d stage questions ≠ sections', tweak((g) => (S0(g).questions = 100)), null, /sections give 80 questions/);
  refuses('C-2e stage marks ≠ sections', tweak((g) => (S0(g).marks = 200)), null, /sections give 160 marks/);
  refuses('C-2f a choice group of one', tweak((g) => S0(g).sections.pop()), null, /has one section/);
  refuses('C-2g a choice group with different sizes', tweak((g) => (S0(g).sections[4].questions = 25)), null, /must have the same questions/);
  refuses('C-2h a tier the cycle already has', GOOD(), { ...CTX, existingTiers: ['cbe'] }, /already has a pattern for "CBE"/);
  refuses('C-2i a tier twice', tweak((g) => g.stages.push(JSON.parse(JSON.stringify(S0(g))))), null, /appears twice/);
  refuses('C-2j another exam', tweak((g) => (g.exam = 'ssc-cgl')), null, /this page sets up ssc-gd-constable/);
  refuses('C-2k another cycle', tweak((g) => (g.cycle_year = 2025)), null, /the chosen cycle is 2026/);
  refuses('C-2l another contract', tweak((g) => (g.contract = 'EXAM_MAP')), null, /not a pattern answer/);
  refuses('C-2m unknown key', tweak((g) => (S0(g).sections[0].weight = 1)), null, /Unknown field "weight"/);
  refuses('C-2n "none" with a value', tweak((g) => (S0(g).negative_marking = { type: 'none', value: 0.5 })), null, /the value is 0/);
  refuses('C-2o negative mark > marks per question', tweak((g) => (S0(g).sections[0].negative_mark = 3)), null, /cannot be more than the marks per question/);
  refuses('C-2p section time > stage', tweak((g) => (S0(g).sections[0].duration_minutes = 61)), null, /cannot be longer than the stage/);
  refuses('C-2q bad choice_group', tweak((g) => { S0(g).sections[3].choice_group = 'Language'; S0(g).sections[4].choice_group = 'Language'; }), null, /short lower-case key/);
  refuses('C-2r 3 decimals', tweak((g) => (S0(g).negative_marking.value = 0.333)), null, /At most 2 decimals/);
  refuses('C-2s 6 stages', tweak((g) => { for (let i = 0; i < 5; i++) g.stages.push({ ...JSON.parse(JSON.stringify(S0(g))), tier: `T${i}` }); }), null, /1–5 written stages/);
  refuses('C-2t 21 sections', tweak((g) => { S0(g).sections = Array.from({ length: 21 }, () => sec('English')); }), null, /1–20 sections/);
  refuses('C-2u a non-object answer', [GOOD()], null, /must be one JSON object/);
  refuses('C-2v a "fixed" marking of 0', tweak((g) => (S0(g).negative_marking = { type: 'fixed', value: 0 })), null, /needs a value above 0/);
  refuses('C-2w "none" stage with a section negative mark', tweak((g) => { S0(g).negative_marking = { type: 'none', value: 0 }; }), null, /no negative marking, so this section's negative mark is 0/);
  refuses('C-2x source missing', tweak((g) => delete g.source), null, /source is required/);
  refuses('C-2y http (not https) link', tweak((g) => (g.source.url = 'http://ssc.gov.in')), null, /https:\/\/ link/);

  // P-1
  const T = M.template;
  const P = M.prompt;
  rule('P-1a PATTERN_TEMPLATE_V1 is valid for PATTERN', T.templateProblems('PATTERN', P.PATTERN_TEMPLATE_V1).length === 0, T.templateProblems('PATTERN', P.PATTERN_TEMPLATE_V1).join(' '));
  const ctxP = { examName: 'SSC GD Constable', examSlug: 'ssc-gd-constable', cycleYear: 2026, subjects: SUBJECTS.map((s) => s.name), existingTiers: [] };
  let rendered = '';
  try {
    rendered = T.renderTemplate('PATTERN', P.PATTERN_TEMPLATE_V1, P.patternPromptValues(ctxP));
  } catch (e) {
    rule('P-1b the prompt renders', false, e.message);
  }
  rule('P-1b every master subject is listed; no placeholder left; no existing-tier rule without tiers', SUBJECTS.every((s) => rendered.includes(`- ${s.name}`)) && !/\{\{/.test(rendered) && !/already has these tiers/.test(rendered));
  const withTiers = T.renderTemplate('PATTERN', P.PATTERN_TEMPLATE_V1, P.patternPromptValues({ ...ctxP, existingTiers: ['Tier 1', 'Tier 2'] }));
  rule('P-1c existing tiers → rule 6 names them', /already has these tiers — leave them OUT of the answer: Tier 1, Tier 2/.test(withTiers));
  const json = (rendered.split('Exactly this shape:\n')[1] || '')
    // OFFICIAL-SECTION-NAMES-1: the example's official section names (students see these; "subject" stays the master)
    .replace('<official section name 1>', 'Elementary Mathematics').replace('<official section name 2>', 'Reasoning Ability').replace('<official section name 3>', 'General Knowledge and General Awareness')
    .replace('<official language A section>', 'English Language').replace('<official language B section>', 'Hindi Language')
    .replace('<master subject 1>', SUBJECTS[0].name).replace('<master subject 2>', SUBJECTS[1].name).replace('<master subject 3>', SUBJECTS[2].name)
    .replace('"YYYY-MM-DD"', '"2025-12-01"').replace('<language A>', 'English').replace('<language B>', 'Hindi');
  let example = null;
  try {
    example = JSON.parse(json);
  } catch (e) {
    rule('P-1d the example parses', false, e.message);
  }
  if (example) {
    const r = C.checkPatternPaste(example, CTX);
    rule('P-1d the prompt example passes the checker (contract, exam, cycle, sums, choice group)', r.ok, JSON.stringify(r.errors));
  }

  // S-1 parity
  const S = src.sql;
  const branch = (S.match(/WHEN 'PATTERN' THEN\n\s+v_allowed := ARRAY\[([^\]]*)\];\n\s+v_required := ARRAY\[([^\]]*)\];/) || []);
  const spec = T.TEMPLATE_PLACEHOLDERS.PATTERN;
  rule('S-1a SQL PATTERN placeholders = TS (allowed + required)', branch.length === 3 && sameSet(sqlArr(branch[1]), [...spec.allowed]) && sameSet(sqlArr(branch[2]), [...spec.required]), branch.slice(1).join(' | '));
  const chk = (S.match(/prompt_templates_template_type_check\n\s+CHECK \(template_type = ANY \(ARRAY\[([^\]]*)\]\)\)/) || [])[1] || '';
  const saveList = (S.match(/IF p_type NOT IN \(([^)]*)\) THEN RAISE EXCEPTION 'PROMPT_TEMPLATE: unknown template type'/) || [])[1] || '';
  rule('S-1b the CHECK + save_draft type lists = TEMPLATE_TYPES', sameSet(sqlArr(chk), [...T.TEMPLATE_TYPES]) && sameSet(sqlArr(saveList), [...T.TEMPLATE_TYPES]), `${chk} | ${saveList}`);
  const reSrc = C.CHOICE_GROUP_RE.source;
  rule('S-1c choice_group format: column CHECK + function = CHOICE_GROUP_RE', S.includes(`choice_group ~ '${reSrc}'`) && S.includes(`v_group !~ '${reSrc}'`), reSrc);
  rule('S-1d limits: stages 1–5, sections 1–20 (TS = SQL)', C.STAGES_MAX === 5 && C.SECTIONS_MAX === 20 && /jsonb_array_length\(p_payload -> 'stages'\) NOT BETWEEN 1 AND 5/.test(S) && /jsonb_array_length\(v_stage -> 'sections'\) NOT BETWEEN 1 AND 20/.test(S));
  rule('S-1e limits: questions 1–500, marks (0, 2000], minutes 1–600, negative ≤ 10', /v_q NOT BETWEEN 1 AND 500/.test(S) && /v_marks <= 0 OR v_marks > 2000/.test(S) && /v_dur NOT BETWEEN 1 AND 600/.test(S) && /v_neg > 10/.test(S));
  rule('S-1f the sums count ONE section per choice group (TS countedTotals = SQL DISTINCT ON)', /SELECT DISTINCT ON \(x ->> 'choice_group'\)/.test(S) && /WHERE NULLIF\(x ->> 'choice_group', ''\) IS NULL/.test(S));
  rule('S-1g a subject must be an active master SUBJECT', S.includes("FROM public.canonical_taxonomy_nodes WHERE id = (v_sec ->> 'subject_id')::uuid AND node_type = 'SUBJECT' AND is_active)"));
  const fnDef = (s, name) => { const i = s.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`); return i < 0 ? '' : s.slice(i, s.indexOf('$function$', s.indexOf('$function$', i) + 10) + 10); };
  const probs157 = fnDef(S, 'fn_prompt_template_problems');
  rule('S-1i 157 changes the 2 re-created functions ONLY by the PATTERN branch / the PATTERN type (= the restored pre-157 bodies otherwise)',
    probs157 && probs157.replace(/        WHEN 'PATTERN' THEN\n[\s\S]*?(?=        ELSE\n)/, '') === fnDef(src.rollback, 'fn_prompt_template_problems')
      && fnDef(S, 'fn_prompt_template_save_draft').replace(", 'PATTERN')", ')') === fnDef(src.rollback, 'fn_prompt_template_save_draft') && fnDef(src.rollback, 'fn_prompt_template_save_draft') !== '');
  rule('S-1h the payload keys = toCreatePayload keys', /'source', 'stages', 'selection_process'/.test(S) && /'subject_id', 'name', 'questions', 'marks_per_question', 'negative_mark', 'duration_minutes', 'choice_group'/.test(S));

  // M-1 hygiene
  const fn = (S.match(/CREATE FUNCTION public\.fn_exam_pattern_intake_create[\s\S]*?\n\$fn\$;/) || [''])[0];
  rule('M-1a no BEGIN; / COMMIT; in the migration', !/^\s*(BEGIN|COMMIT)\s*;/im.test(S));
  rule('M-1b preflight: 156 applied, 157 not, no PATTERN rows, md5 pins', /156 is not applied/.test(S) && /157 is already applied/.test(S) && /PATTERN template rows already exist/.test(S) && /58844c52e9e00f0a00007b77bbc1f173/.test(S) && /61e8a3468008170efd72a238ecdbbb33/.test(S) && /059367899a74570554515da4f8a0fec9/.test(S));
  rule('M-1c patterns are inserted INACTIVE (is_active false, never true)', /v_tier, v_dur, v_q, v_marks, v_neg_type, v_neg, false\)/.test(fn) && !/is_active\s*=\s*true|, true\)\n\s+RETURNING id INTO v_pattern/.test(fn));
  rule('M-1d audited PATTERN_INTAKE_CREATE with the source + active false', /'PATTERN_INTAKE_CREATE'/.test(fn) && /'active', false/.test(fn));
  rule('M-1e INVOKER, search_path \'\'', fn && !/SECURITY DEFINER/i.test(fn) && /SET search_path = ''/.test(fn));
  rule('M-1f service_role only (REVOKE PUBLIC / anon / authenticated)', /REVOKE ALL ON FUNCTION public\.fn_exam_pattern_intake_create\(uuid, uuid, jsonb, uuid, text\) FROM PUBLIC, anon, authenticated;/.test(S) && /GRANT EXECUTE ON FUNCTION public\.fn_exam_pattern_intake_create\(uuid, uuid, jsonb, uuid, text\) TO service_role;/.test(S));
  rule('M-1g an existing tier of the cycle is refused (23505), never overwritten', /already has a pattern for/.test(fn) && /ERRCODE = '23505'/.test(fn) && !/UPDATE public\.exam_patterns/.test(fn) && !/ON CONFLICT/.test(fn));
  rule('M-1h one advisory lock per cycle', /pg_advisory_xact_lock\(hashtextextended\('pattern_intake:' \|\| p_cycle_id::text, 0\)\)/.test(fn));
  rule('M-1i no PATTERN template row seeded (DEPLOY-BEFORE-ACTIVATE)', !/INSERT INTO public\.prompt_templates[^;]*'PATTERN'/.test(S));
  rule('M-1j the selection process goes in as a DRAFT through fn_selection_stages_save_draft, never over an open draft', /public\.fn_selection_stages_save_draft\(p_exam_id, p_cycle_id/.test(fn) && /already has a draft selection process/.test(fn));

  // R-1 rollback
  const R = src.rollback;
  rule('R-1a ROLLBACK-CHAIN line', /^-- ROLLBACK-CHAIN: run first: none$/m.test(R));
  rule('R-1b refuses while PATTERN rows or choice groups exist', /157_ROLLBACK: PATTERN template rows exist/.test(R) && /157_ROLLBACK: sections with a choice_group exist/.test(R));
  rule('R-1c drops the function + the column; the CHECK without PATTERN', /DROP FUNCTION public\.fn_exam_pattern_intake_create\(uuid, uuid, jsonb, uuid, text\);/.test(R) && /DROP COLUMN choice_group;/.test(R) && /'EXAM_NOTE'::text\]\)\)/.test(R) && !/'PATTERN'::text/.test(R));
  rule('R-1d md5 proof of the restored bodies', /58844c52e9e00f0a00007b77bbc1f173/.test(R) && /61e8a3468008170efd72a238ecdbbb33/.test(R) && /157_ROLLBACK_PROOF/.test(R));
  rule('R-1e no BEGIN; / COMMIT; in the rollback', !/^\s*(BEGIN|COMMIT)\s*;/im.test(R));

  // W-1 wiring
  rule('W-1a CODE_V1 serves PATTERN from code', /PATTERN: PATTERN_TEMPLATE_V1 \};/.test(src.service) && /import \{ PATTERN_TEMPLATE_V1 \} from "@\/lib\/prompts\/pattern-prompt";/.test(src.service));
  rule('W-1b the editor labels the type', /PATTERN: "Exam pattern" \};/.test(src.editor));
  return bad;
}

const load = (over = {}) => ({
  contract: over.contract ? loadText(F.contract, over.contract) : require(path.join(ROOT, F.contract)),
  prompt: require(path.join(ROOT, F.prompt)),
  template: over.template ? loadText(F.template, over.template) : require(path.join(ROOT, F.template)),
});
const real = rules(load(), SRC);
const groups = {
  'C-1': 'contract: a correct answer passes; ids resolved; one section per choice group',
  'C-2': 'contract: refusals with a plain message',
  'P-1': 'prompt: valid for PATTERN; its example passes the checker',
  'S-1': 'SQL ↔ TS parity (placeholders, types, choice_group format, limits, sums, payload keys)',
  'M-1': 'migration hygiene (preflight, INACTIVE, audit, INVOKER, grants, no seeded row)',
  'R-1': 'rollback (chain line, guard, restore, proof)',
  'W-1': 'wiring (code v1, editor label)',
};
for (const [g, label] of Object.entries(groups)) {
  const f = real.filter((x) => x.startsWith(g));
  check(`${g} ${label}`, f.length === 0, f.join('; '));
}
check('G-1 registered: offline list + live list + caps + CANON',
  /q PATTERN-INTAKE-P1 node scripts\/test_pattern_intake_p1\.cjs \|\| fail=1/.test(SRC.ci) &&
    /"\$Q PATTERN-INTAKE-P1-LIVE -- node scripts\/live\/test_pattern_intake_p1\.cjs"/.test(SRC.ci) &&
    /"PATTERN-INTAKE-P1-LIVE": \{/.test(SRC.caps) && /'PATTERN-INTAKE-P1-LIVE'/.test(SRC.canon));

const mut = (text, a, b) => {
  if (!text.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 80)}`);
  return text.replace(a, b);
};
const NEG = [
  ['N-1 every section of a choice group counted', { contract: mut(SRC.contract, '      if (seen.has(s.choiceGroup)) continue;\n', '') }],
  ['N-2 the existing-tier check dropped', { contract: mut(SRC.contract, 'if (existing.has(tier.toLowerCase())) err(', 'if (false) err(') }],
  ['N-3 an unknown subject matched to the first master subject', { contract: mut(SRC.contract, '?? null;\n}', '?? subjects[0] ?? null;\n}') }],
  ['N-4 patterns inserted ACTIVE', { sql: mut(SRC.sql, 'v_tier, v_dur, v_q, v_marks, v_neg_type, v_neg, false)', 'v_tier, v_dur, v_q, v_marks, v_neg_type, v_neg, true)') }],
  ['N-5 the function granted to authenticated', { sql: mut(SRC.sql, 'FROM PUBLIC, anon, authenticated;', 'FROM PUBLIC, anon;') }],
  ['N-6 TS placeholders drift from SQL', { template: mut(SRC.template, 'allowed: ["EXAM_NAME", "EXAM_SLUG", "CYCLE", "SUBJECTS", "EXISTING_TIERS"]', 'allowed: ["EXAM_NAME", "EXAM_SLUG", "CYCLE", "SUBJECTS", "EXISTING_TIERS", "TIER"]') }],
  ['N-7 the rollback without its chain line', { rollback: mut(SRC.rollback, '-- ROLLBACK-CHAIN: run first: none\n', '') }],
  ['N-8 a group of one accepted', { contract: mut(SRC.contract, 'if (list.length < 2) err(', 'if (list.length < 1) err(') }],
  ['N-10 another branch of the template checker changed by 157', { sql: mut(SRC.sql, "v_required := ARRAY['TOPIC_NAME', 'QUESTION_SPEC'];", "v_required := ARRAY['TOPIC_NAME'];") }],
  ['N-9 a PATTERN row seeded active in the migration', { sql: SRC.sql + "\nINSERT INTO public.prompt_templates (template_type, version, body, status) VALUES ('PATTERN', 1, 'x', 'ACTIVE');\n" }],
];
for (const [name, over] of NEG) {
  let caught;
  try {
    caught = rules(load(over), { ...SRC, ...over }).length > 0;
  } catch (e) {
    caught = false;
    console.log(`        (${e.message})`);
  }
  check(`${name} → caught`, caught);
}

console.log(`\nPATTERN-INTAKE-P1: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
