#!/usr/bin/env node
/**
 * EXAM-INTAKE-1 E2 (screens 2–4, readers, pattern cycle) — offline gate EXAM-INTAKE-E2 (no network, no DB). The database
 * half is scripts/live/test_exam_intake_e2.cjs (EXAM-INTAKE-E2-LIVE). Owner decisions of 2026-12-04:
 *   C-1 the subject paste (contract 4, lib/syllabus/exam-intake-contract.ts): a good answer passes with keys t1 / t1.1 and
 *       the meter; refused with a plain fix: another exam / subject, contract 3, "concepts", a sub-subtopic, a 31-line
 *       outline ("Make X a topic with its own subtopics"), duplicates, unknown fields, markup
 *   C-2 tier slug ("Tier 1 (CBE)" → "tier-1"); Hindi (decision 4): only a Hindi-LANGUAGE subject needs Hindi topic names
 *   C-3 the view model: subject rows (Add / Review / Added + Update / Needs Hindi names first), publish readiness, item
 *       states, "reuse all exact" parents first, "approve all new subtopics", the open count, outline conflict = the DB rule
 *   S-1 NO NEW EXAM-DATA STORE: no E2 file writes exams / exam_cycles / exam_patterns / pattern_sections /
 *       exam_selection_stages; the draft's paper is the pattern's NAME only (decision 2); only the 154 + v3 RPCs are called
 *   S-2 admin only: every E2 page requireAdminPage without allowStaff; every action guardAdminAction() first
 *   S-3 close matches one at a time: the E2 bulk allows LINK_EXACT and APPROVE_CHILDREN only; no "Reuse all close matches"
 *   S-4 labels: "Edit in Mock Tests › Patterns"; no "Edit in Exams"; "Start next cycle" is not in E2 (NEXT-CYCLE-1)
 *   R-1 CONTENT explicit, LABELS upward (owner, 2026-12-04): the lesson generator calls explicitExamUnits; the lesson
 *       page's exam list and the exam topic page call coveringExamUnits (node OR a descendant mapped); the ancestor
 *       expansion is gone; the exam topic page shows the lesson summary only when the node itself is mapped
 *   R-2 explicitExamUnits on a fake client: a mapped subtopic lists its exam; its topic does NOT; a CONCEPT under a mapped
 *       subtopic does; a DRAFT / ARCHIVED / inactive version never counts; the course cycle (exam-wide first, else the
 *       latest published) is the only cycle read
 *   R-5 coveringExamUnits + mappedChildren on a fake client: a topic whose subtopic is mapped is covered; the topic page
 *       lists ONLY the mapped subtopic (an unmapped sibling and a draft-only sibling never appear); a flagged topic does
 *       not list the subtopic it serves; a branch with nothing mapped is not covered
 *   R-3 308: the exam topic route answers permanentRedirect(learn) for kind "learn" in generateMetadata AND the page; the
 *       legacy rule is used ONLY to choose 308 vs 404
 *   P-1 Mock Tests › Patterns chooses the cycle: the action reads cycleId, checks it belongs to the exam, refuses a missing
 *       cycle when the exam has more than one; the form shows the cycle select
 *   G-1 registered: offline list, live shard db, caps, canon
 *   N-1…N-8 negative controls (each must FAIL): a write to exam_patterns; papers with numbers; allowStaff on a page; ALIAS
 *       in the E2 bulk; the ancestor expansion back in the lesson page; no 308; the topic counted for a mapped subtopic;
 *       the pattern action without the cycle check; N-9 an unpaged alias read; N-10 an unmapped sibling listed;
 *       N-11 the lesson summary shown on a topic only its subtopics map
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

// ---------------------------------------------------------------- TS loader (real modules; "server-only" stubbed)
const STUB = path.join(ROOT, '__server_only_stub__.js');
{
  const m = new Module(STUB);
  m.loaded = true;
  m.exports = {};
  require.cache[STUB] = m;
}
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request === 'server-only') return STUB;
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
const transpile = (text, f) => ts.transpileModule(text, { fileName: f, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
require.extensions['.ts'] = (module, filename) => module._compile(transpile(fs.readFileSync(filename, 'utf8'), filename), filename);
/** a module from SOURCE TEXT (the negative controls load mutated copies) */
const loadText = (rel, text) => {
  const f = path.join(ROOT, rel);
  const m = new Module(f, module);
  m.filename = f;
  m.paths = Module._nodeModulePaths(path.dirname(f));
  m._compile(transpile(text, f), f);
  return m.exports;
};

const C = require(path.join(ROOT, 'lib/syllabus/exam-intake-contract.ts'));
const V = require(path.join(ROOT, 'lib/syllabus/exam-intake-view.ts'));

const F = {
  service: 'services/syllabus/exam-intake.service.ts',
  actions: 'app/(site)/admin/syllabus/exams/actions.ts',
  page2: 'app/(site)/admin/syllabus/exams/[examId]/page.tsx',
  page3: 'app/(site)/admin/syllabus/exams/[examId]/add/page.tsx',
  page4: 'app/(site)/admin/syllabus/exams/[examId]/review/[sessionId]/page.tsx',
  screen2: 'components/admin/syllabus/exam-intake/exam-screen.tsx',
  screen3: 'components/admin/syllabus/exam-intake/add-subject.tsx',
  screen4: 'components/admin/syllabus/exam-intake/review-subject.tsx',
  ui: 'components/admin/syllabus/exam-intake/ui.tsx',
  contract: 'lib/syllabus/exam-intake-contract.ts',
  view: 'lib/syllabus/exam-intake-view.ts',
  membership: 'services/learning/exam-membership.service.ts',
  master: 'services/learning/master-lesson.service.ts',
  examTopic: 'services/learning/exam-topic.service.ts',
  authoring: 'services/lessons/lesson-authoring.service.ts',
  route: 'app/(site)/exams/[slug]/[moduleSlug]/[...rest]/page.tsx',
  patternAction: 'app/(site)/admin/actions.ts',
  patternManager: 'components/admin/admin-patterns-manager.tsx',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));
const E2_FILES = ['service', 'actions', 'page2', 'page3', 'page4', 'screen2', 'screen3', 'screen4', 'ui', 'contract', 'view'];

// ---------------------------------------------------------------- C-1 the subject paste
const ctx = { examSlug: 'ssc-gd-constable', subjectName: 'General Knowledge and General Awareness' };
const good = () => ({
  contract_version: 4,
  exam: 'ssc-gd-constable',
  subject: 'General Knowledge & General Awareness',
  based_on: 'SSC GD 2026 notice and papers 2018–2025',
  topics: [
    { name: 'History', outline: ['Harappan civilisation', 'Vedic age'], subtopics: [{ name: 'Ancient India', outline: ['Mauryas', 'Guptas'] }, { name: 'Modern India' }] },
    { name: 'Physics', subtopics: [{ name: 'Motion', weightage_tier: 'CORE', origin: 'PYQ_TREND' }] },
  ],
});
{
  const r = C.checkSubjectPaste(good(), ctx);
  check('C-1a a good answer passes ("&" = "and" for the subject)', r.ok === true, JSON.stringify(r.errors));
  if (r.ok) {
    check('C-1b keys t1 / t1.1 / t2.1, topics have parent_key null', r.items.map((i) => `${i.key}:${i.parent_key}`).join(',') === 't1:null,t1.1:t1,t1.2:t1,t2:null,t2.1:t2');
    check('C-1c meter: 5 items, 2 topics, 3 subtopics, 4 outline lines, longest 2', r.meter.items === 5 && r.meter.topics === 2 && r.meter.subtopics === 3 && r.meter.outlineLines === 4 && r.meter.longestOutline === 2, JSON.stringify(r.meter));
    check('C-1d outlines carried on the items', JSON.stringify(r.items[1].outline) === '["Mauryas","Guptas"]');
  }
  const bad = (name, mut, re) => {
    const x = good();
    mut(x);
    const r2 = C.checkSubjectPaste(x, ctx);
    check(`C-1 refused: ${name}`, r2.ok === false && r2.errors.some((e) => re.test(e.message)), JSON.stringify(r2.errors));
  };
  bad('another exam', (x) => (x.exam = 'ssc-cgl'), /this page adds a subject to ssc-gd-constable/);
  bad('another subject', (x) => (x.subject = 'Reasoning'), /Paste the answer for General Knowledge/);
  bad('contract 3', (x) => (x.contract_version = 3), /contract_version must be 4/);
  bad('"concepts"', (x) => (x.topics[0].subtopics[0].concepts = ['a']), /"concepts" is not allowed/);
  bad('a sub-subtopic', (x) => (x.topics[0].subtopics[0].subtopics = [{ name: 'x' }]), /cannot have its own subtopics/);
  bad('a 31-line topic outline', (x) => (x.topics[1].outline = Array.from({ length: 31 }, (_, i) => `line ${i}`)), /Split Physics into subtopics/);
  bad('a 31-line subtopic outline', (x) => (x.topics[1].subtopics[0].outline = Array.from({ length: 31 }, (_, i) => `l ${i}`)), /Make Motion a topic with its own subtopics/);
  bad('a duplicate topic', (x) => x.topics.push({ name: 'history' }), /appears twice in this subject/);
  bad('a duplicate outline line', (x) => (x.topics[0].outline = ['A', 'a']), /appears twice in the outline/);
  bad('an unknown field', (x) => (x.papers = []), /Unknown field "papers"/);
  bad('markup', (x) => (x.topics[0].name = '<b>History</b>'), /Plain text/);
  bad('no based_on', (x) => delete x.based_on, /"based_on" is required/);
  bad('more than 1000 items', (x) => (x.topics = Array.from({ length: 1001 }, (_, i) => ({ name: `T${i}` }))), /at most 1000 per subject/);
}

// ---------------------------------------------------------------- C-2 tier + Hindi
check('C-2a tier slug "Tier 1 (CBE)" → tier-1', C.tierSlugOf('Tier 1 (CBE)') === 'tier-1');
check('C-2b tier slug "Single stage" → single-stage; empty → null', C.tierSlugOf('Single stage') === 'single-stage' && C.tierSlugOf('') === null && C.tierSlugOf(null) === null);
check('C-2c Hindi subject without Hindi topic names → blocked', C.needsHindiNames({ name: 'General Hindi', slug: 'general-hindi' }, [{ nameHi: 'संधि' }, { nameHi: null }]) === true);
check('C-2d Hindi subject with every Hindi name → open', C.needsHindiNames({ name: 'Hindi', slug: 'hindi' }, [{ nameHi: 'संधि' }]) === false);
check('C-2e a non-Hindi subject is never blocked by Hindi names', C.needsHindiNames({ name: 'Elementary Mathematics', slug: 'mathematics' }, [{ nameHi: null }]) === false);
check('C-2f the prompt carries contract 4, the exam slug and the master names', (() => {
  const p = C.buildSubjectPrompt({ examTitle: 'SSC GD Constable', examSlug: 'ssc-gd-constable', cycleYear: 2026, tierLabel: null, subjectName: 'Reasoning', sectionQuestions: 20, preferred: [{ topic: 'Analogy', subtopics: ['Number Analogy'] }] });
  return p.includes('"contract_version": 4') && p.includes('ssc-gd-constable') && p.includes('Analogy: Number Analogy') && p.includes('20 questions');
})());

// ---------------------------------------------------------------- C-3 view model
{
  const base = { subjectId: 's', name: 'S', questions: 20, needsHindi: false, inDraft: false, openReview: null, counts: null };
  const r = (o) => V.subjectRow({ ...base, ...o });
  check('C-3a not added → Add', r({}).status === 'NOT_ADDED' && r({}).actions.join() === 'ADD');
  check('C-3b open review with 3 undecided → "3 to decide", Review', r({ openReview: { sessionId: 'x', undecided: 2, outlineOpen: 1 } }).label === '3 to decide');
  check('C-3c open review, nothing open → Ready to add', r({ openReview: { sessionId: 'x', undecided: 0, outlineOpen: 0 } }).status === 'READY_TO_ADD');
  check('C-3d added → View + Update', r({ inDraft: true }).actions.join() === 'VIEW,UPDATE');
  check('C-3e Hindi subject not added → "Needs Hindi names first", no action', r({ needsHindi: true }).label === 'Needs Hindi names first' && r({ needsHindi: true }).actions.length === 0);
  const sums = { questionsOk: true, marksOk: true, questions: 80, marks: 160, paperQuestions: 80, paperMarks: 160 };
  check('C-3f publish: 2 of 3 added → not ready, 1 left', (() => { const p = V.publishReadiness([r({ inDraft: true }), r({ inDraft: true }), r({})], { exists: true }, sums); return !p.ready && p.left === 1; })());
  check('C-3g publish: all added + draft → ready', V.publishReadiness([r({ inDraft: true })], { exists: true }, sums).ready === true);
  check('C-3h publish: no draft → not ready', V.publishReadiness([r({ inDraft: true })], { exists: false }, sums).ready === false);

  const it = (o) => ({ id: o.id, parentId: o.parentId ?? null, level: o.level ?? 'SUBTOPIC', name: o.id, match: o.match ?? 'NEW', matchedNodeId: o.matchedNodeId ?? null, decision: o.decision ?? null, decisionNodeId: o.decisionNodeId ?? null, outline: o.outline ?? null, outlineAction: o.outlineAction ?? null });
  // the SUBJECT root is stored pre-linked by fn_syllabus_exam_intake_create (LINK to the chosen subject); topics hang under it
  const items = [
    it({ id: 's', level: 'SUBJECT', match: 'EXACT', matchedNodeId: 'subj', decision: 'LINK', decisionNodeId: 'subj' }),
    it({ id: 't1', parentId: 's', level: 'TOPIC', match: 'EXACT', matchedNodeId: 'n1' }),
    it({ id: 't1.1', parentId: 't1', match: 'EXACT', matchedNodeId: 'n2' }),
    it({ id: 't2', parentId: 's', level: 'TOPIC', match: 'EXACT', matchedNodeId: 'n3', decision: 'LINK', decisionNodeId: 'n3', outline: ['a', 'b'] }),
    it({ id: 't2.1', parentId: 't2', match: 'NEW' }),
    it({ id: 't2.2', parentId: 't2', match: 'CLOSE' }),
    it({ id: 't3', parentId: 's', level: 'TOPIC', match: 'CLOSE' }),
    it({ id: 't3.1', parentId: 't3', match: 'NEW' }),
  ];
  const m = V.reviewModel(items, new Map([['n3', ['a']]]));
  check('C-3i reuse all exact = parents first (t1 before t1.1)', m.exactIds.join() === 't1,t1.1', m.exactIds.join());
  check('C-3j approve all new subtopics = only under a decided topic', m.newSubtopicIds.join() === 't2.1', m.newSubtopicIds.join());
  check('C-3k a close match is never in a bulk list', !m.exactIds.includes('t2.2') && !m.newSubtopicIds.includes('t2.2') && !m.exactIds.includes('t3'));
  check('C-3l a decided topic whose master outline differs = shared-outline conflict', m.states.get('t2') === 'CONFLICT_OPEN');
  check('C-3m open = 6 undecided + 1 conflict', m.open === 7, String(m.open));
  check('C-3p "Needs you" = the open count; "Reused" = decided only; stats from the same states', m.filters.needsYou.length === m.open && m.filters.reused.join() === 't2' && m.counts.reused === 1 && m.counts.newToMaster === 2 && m.counts.close === 2 && m.counts.sharedOutline === 1, JSON.stringify({ n: m.filters.needsYou.length, r: m.filters.reused, c: m.counts }));
  check('C-3n waiting for the parent', m.states.get('t3.1') === 'WAIT_PARENT');
  check('C-3o outline conflict = the DB rule (empty master or empty paste never conflicts)', V.outlineConflict(['a'], ['a', 'b']) && !V.outlineConflict([], ['a']) && !V.outlineConflict(['a'], []) && !V.outlineConflict(['a'], ['a']));
}

// ---------------------------------------------------------------- S-1 … S-4 structure
const EXAM_TABLES = ['exams', 'exam_cycles', 'exam_patterns', 'pattern_sections', 'exam_selection_stages'];
const ALLOWED_RPC = new Set(['fn_syllabus_exam_draft_open', 'fn_syllabus_exam_intake_create', 'fn_syllabus_exam_intake_summary', 'fn_syllabus_exam_intake_set_outline_action', 'fn_syllabus_exam_intake_import', 'fn_taxonomy_node_used_by']);
function storeProblems(src) {
  const p = [];
  for (const [k, text] of Object.entries(src)) {
    for (const t of EXAM_TABLES) {
      const re = new RegExp(`from\\(\\s*["'\`]${t}["'\`]\\s*\\)[\\s\\S]{0,200}?\\.(insert|update|upsert|delete)\\(`, 'g');
      if (re.test(text)) p.push(`${k} writes ${t}`);
    }
    for (const m of text.matchAll(/\.rpc\(\s*["'`]([a-z_0-9]+)["'`]/g)) if (!ALLOWED_RPC.has(m[1])) p.push(`${k} calls ${m[1]}`);
  }
  const papers = (src.service.match(/p_papers:\s*([^\n]+)/) || [])[1] || '';
  if (!/^\[\{ name: paperName \}\]/.test(papers.trim())) p.push(`papers = ${papers.trim()}`);
  if (/total_questions|total_marks|duration_minutes|negative_mark/.test(src.service.slice(src.service.indexOf('async function openDraftWith')))) p.push('openDraft carries pattern numbers');
  return p;
}
const e2src = Object.fromEntries(E2_FILES.map((k) => [k, SRC[k]]));
check('S-1 no new exam-data store; the paper = the pattern NAME only; only the 154 RPCs', storeProblems(e2src).length === 0, storeProblems(e2src).join('; '));

// RBAC-FIX R-A: guards name their permission; admin only = syllabus.intake, a key the Staff preset lacks
const E2_P = require('./lib/rbac-access-fixture.cjs').readPresets(ROOT);
function adminProblems(src) {
  const p = [];
  if (!E2_P.all.includes('syllabus.intake') || E2_P.presets.staff.permissions.includes('syllabus.intake')) p.push('the Staff preset must lack syllabus.intake');
  for (const k of ['page2', 'page3', 'page4']) {
    const first = src[k].slice(src[k].indexOf('export default async function'));
    if (!/^[^\n]*\n\s*await requireAdminPage\(\{ permission: "syllabus\.intake", path: "\/admin\/syllabus" \}\);/.test(first)) p.push(`${k}: requireAdminPage is not first`);
    if (/allowStaff/.test(src[k])) p.push(`${k}: allowStaff`);
  }
  const fns = src.actions.split(/\nexport async function /).slice(1);
  if (fns.length !== 8) p.push(`actions: ${fns.length} exported (8 expected)`);
  for (const f of fns) if (!/^[^\n]*\n\s*const a = await guardAdminAction\(\{ permission: "syllabus\.intake" \}\);\n\s*if \(!a\.ok\) return a;/.test(f)) p.push(`action ${f.slice(0, 30)}: guard not first`);
  if (/allowStaff/.test(src.actions) || /allowStaff/.test(src.service)) p.push('allowStaff in actions / service');
  if (!/const auth = await guardAdminAction\(\{ permission: "syllabus\.intake" \}\);/.test(src.service)) p.push('service ctx without the admin guard');
  return p;
}
check('S-2 admin only: pages guard first (no staff), every action guarded first', adminProblems(SRC).length === 0, adminProblems(SRC).join('; '));

function bulkProblems(src) {
  const p = [];
  const m = src.actions.match(/const E2_BULK = \[([^\]]*)\] as const;/);
  if (!m || m[1].replace(/\s/g, '') !== '"LINK_EXACT","APPROVE_CHILDREN"') p.push(`E2_BULK = ${m ? m[1] : 'missing'}`);
  if (!/if \(!\(E2_BULK as readonly string\[\]\)\.includes\(action\)\)/.test(src.actions)) p.push('bulk action not checked against E2_BULK');
  if (/Reuse all close/i.test(src.screen4)) p.push('"Reuse all close matches" on screen 4');
  for (const a of (src.screen4.match(/bulkExamItemsAction\([^)]*"([A-Z_]+)"/g) || [])) if (!/LINK_EXACT|APPROVE_CHILDREN/.test(a)) p.push(`screen 4 bulk ${a}`);
  return p;
}
check('S-3 close matches one at a time (bulk = exact + new subtopics only)', bulkProblems(SRC).length === 0, bulkProblems(SRC).join('; '));
check('S-3b "Same thing: reuse it" saves the alias (ALIAS, one item)', /decide\("ALIAS", pick\)/.test(SRC.screen4) && /Same thing: reuse it/.test(SRC.screen4));
check('S-4a "Edit in Mock Tests › Patterns" on screen 2, no "Edit in Exams"', /Edit in Mock Tests › Patterns/.test(SRC.screen2) && !/Edit in Exams/.test(SRC.screen2));
check('S-4b no "Start next cycle" in E2 (NEXT-CYCLE-1)', !E2_FILES.some((k) => /Start (next|20\d\d)|next cycle/i.test(SRC[k])));
check('S-4c publish = the existing validate + publish actions', /validateSyllabusVersionAction\(draftId\)/.test(SRC.screen2) && /publishSyllabusVersionAction\(draftId/.test(SRC.screen2));
check('S-4d paste disabled for a subject that needs Hindi names (UI and server)', /Needs Hindi names first/.test(SRC.screen3) && /if \(a\.data\.subject\.needsHindi\) return fail/.test(SRC.service));

// ---------------------------------------------------------------- R-1 … R-3 readers
function readerProblems(src) {
  const p = [];
  if (!/await explicitExamUnits\(/.test(src.authoring)) p.push('authoring (content) does not call explicitExamUnits');
  for (const k of ['master', 'examTopic']) if (!/await coveringExamUnits\(/.test(src[k]) || /explicitExamUnits/.test(src[k])) p.push(`${k} (labels) does not read coveringExamUnits`);
  if (!/const v = selfMapped \? \(master\.lesson\?\.en \?\? null\) : null;/.test(src.examTopic)) p.push('exam topic: the lesson summary is not limited to a mapped node');
  if (/\.\.\.ancestors\.map\(\(a\) => a\.id\)/.test(src.master)) p.push('master: ancestor ids in the mapping read');
  if (/\.\.\.\(kids\.data \|\| \[\]\)\.map\(\(k\) => k\.id\)/.test(src.master)) p.push('master: child ids in the mapping read');
  const cov = src.authoring.slice(src.authoring.indexOf('member = await explicitExamUnits'), src.authoring.indexOf('member = await explicitExamUnits') + 600);
  if (/ancestorsOf|descendantsOf/.test(cov)) p.push('authoring: ancestor / descendant in the exam coverage');
  const resolver = src.examTopic.slice(0, src.examTopic.indexOf('async function legacyCovers'));
  if ((resolver.match(/legacyCovers\(/g) || []).length !== 1 || !/\? \{ kind: "learn", href: learnHref\(hierarchyPath\) \} : null/.test(resolver)) p.push('exam topic: the legacy rule decides more than 308 vs 404');
  return p;
}
check('R-1 content (generator) explicit; labels (lesson page, exam topic page) node-or-descendant; summary only when mapped', readerProblems(SRC).length === 0, readerProblems(SRC).join('; '));

function routeProblems(src) {
  const p = [];
  const meta = src.route.slice(src.route.indexOf('export async function generateMetadata'), src.route.indexOf('export default'));
  const page = src.route.slice(src.route.indexOf('export default'));
  for (const [n, s] of [['generateMetadata', meta], ['page', page]]) if (!/if \(r\?\.kind === "learn"\) permanentRedirect\(r\.href\);/.test(s)) p.push(`${n}: no 308`);
  return p;
}
check('R-3 308 to the /learn page in generateMetadata and the page', routeProblems(SRC).length === 0, routeProblems(SRC).join('; '));

// R-4 ROW-LIMIT (Max rows = 1000, never changed): the reads that can pass 1000 rows are paged or scoped
function rowLimitProblems(src) {
  const p = [];
  for (const t of ['syllabus_intake_items', 'taxonomy_node_aliases']) {
    if (!new RegExp(`pageAll\\(\\(from, to\\) =>\\s*(c\\.)?db\\s*\\.from\\("${t}"\\)[\\s\\S]{0,400}?\\.range\\(from, to\\)`).test(src.service)) p.push(`service: ${t} not paged`);
  }
  for (const m of src.service.matchAll(/\.eq\("root_subject_id", subjectId\)/g)) {
    const before = src.service.slice(Math.max(0, m.index - 300), m.index);
    if (!/pageAll\(/.test(before)) p.push('service: a subject tree read is not paged');
  }
  const legacy = src.examTopic.slice(src.examTopic.indexOf('async function legacyCovers'));
  if (/from\("canonical_taxonomy_nodes"\)\.select\("[^"]*"\)\.eq\("is_active", true\)\s*,/.test(legacy)) p.push('legacyCovers: reads the whole taxonomy');
  if (!/\.like\("hierarchy_path", like\)/.test(legacy) || !/pageAll\(/.test(legacy)) p.push('legacyCovers: descendants not scoped + paged');
  return p;
}
check('R-4 ROW-LIMIT: items, aliases, subject trees paged; the 308 check reads only the node\'s own branch', rowLimitProblems(SRC).length === 0, rowLimitProblems(SRC).join('; '));

// R-2: explicitExamUnits on an in-memory client
function fakeClient(tables) {
  return {
    from(table) {
      let rows = (tables[table] || []).slice();
      const qb = {
        select: () => qb,
        in: (col, vals) => ((rows = rows.filter((r) => vals.includes(r[col]))), qb),
        eq: (col, v) => ((rows = rows.filter((r) => r[col] === v)), qb),
        like: (col, pat) => ((rows = rows.filter((r) => String(r[col]).startsWith(pat.slice(0, -1).replace(/\\(.)/g, '$1')))), qb),
        order: () => qb,
        range: (from, to) => ((rows = rows.slice(from, to + 1)), qb),
        then: (res, rej) => Promise.resolve({ data: rows, error: null }).then(res, rej),
      };
      return qb;
    },
  };
}
const DB = {
  exam_syllabus_canonical_mappings: [
    { canonical_node_id: 'sub-a', syllabus_node_id: 'u1' }, // CGL published 2026 maps the subtopic
    { canonical_node_id: 'sub-b', syllabus_node_id: 'u2' }, // only a DRAFT maps sub-b
    { canonical_node_id: 'sub-c', syllabus_node_id: 'u3' }, // CGL 2025 (not the course cycle)
    { canonical_node_id: 'sub-d', syllabus_node_id: 'u4' }, // CHSL exam-wide (cycle null) wins over its 2026 cycle
    { canonical_node_id: 'sub-e', syllabus_node_id: 'u5' }, // CHSL 2026 — not the course cycle (exam-wide exists)
  ],
  // R-5: top-a has sub-a (mapped), sub-x (unmapped sibling), sub-b (draft only); con-a under sub-a; top-z maps nothing
  canonical_taxonomy_nodes: [
    { id: 'sub-a', parent_id: 'top-a', name: 'A', node_type: 'SUBTOPIC', hierarchy_path: 'm.top-a.sub-a', display_order: 2, is_active: true, is_internal: false },
    { id: 'sub-x', parent_id: 'top-a', name: 'X', node_type: 'SUBTOPIC', hierarchy_path: 'm.top-a.sub-x', display_order: 1, is_active: true, is_internal: false },
    { id: 'sub-b', parent_id: 'top-a', name: 'B', node_type: 'SUBTOPIC', hierarchy_path: 'm.top-a.sub-b', display_order: 3, is_active: true, is_internal: false },
    { id: 'con-a', parent_id: 'sub-a', name: 'CA', node_type: 'CONCEPT', hierarchy_path: 'm.top-a.sub-a.con-a', display_order: 1, is_active: true, is_internal: false },
    { id: 'sub-z', parent_id: 'top-z', name: 'Z', node_type: 'SUBTOPIC', hierarchy_path: 'm.top-z.sub-z', display_order: 1, is_active: true, is_internal: false },
  ],
  exam_syllabus_nodes: [
    { id: 'u1', syllabus_version_id: 'v-cgl-26' },
    { id: 'u2', syllabus_version_id: 'v-cgl-draft' },
    { id: 'u3', syllabus_version_id: 'v-cgl-25' },
    { id: 'u4', syllabus_version_id: 'v-chsl-all' },
    { id: 'u5', syllabus_version_id: 'v-chsl-26' },
  ],
  exam_syllabus_versions: [
    { id: 'v-cgl-26', exam_id: 'cgl', exam_cycle_id: 'c26', published_at: '2026-06-01', tier: 'tier-1', status: 'PUBLISHED', is_active: true },
    { id: 'v-cgl-25', exam_id: 'cgl', exam_cycle_id: 'c25', published_at: '2025-06-01', tier: 'tier-1', status: 'PUBLISHED', is_active: true },
    { id: 'v-cgl-draft', exam_id: 'cgl', exam_cycle_id: 'c26', published_at: null, tier: 'tier-2', status: 'DRAFT', is_active: true },
    { id: 'v-chsl-all', exam_id: 'chsl', exam_cycle_id: null, published_at: '2024-01-01', tier: null, status: 'PUBLISHED', is_active: true },
    { id: 'v-chsl-26', exam_id: 'chsl', exam_cycle_id: 'h26', published_at: '2026-07-01', tier: null, status: 'PUBLISHED', is_active: true },
  ],
};
async function membershipChecks(membershipSrc, label) {
  const M = loadText(F.membership, membershipSrc);
  const sb = fakeClient(DB);
  const exams = async (node) => [...new Set((await M.explicitExamUnits(sb, node)).map((u) => u.examId))].sort().join(',');
  const res = {
    sub: await exams({ id: 'sub-a', nodeType: 'SUBTOPIC', parentId: 'top-a' }),
    topic: await exams({ id: 'top-a', nodeType: 'TOPIC', parentId: 'subj' }),
    concept: await exams({ id: 'con-a', nodeType: 'CONCEPT', parentId: 'sub-a' }),
    draftOnly: await exams({ id: 'sub-b', nodeType: 'SUBTOPIC', parentId: 'top-a' }),
    oldCycle: await exams({ id: 'sub-c', nodeType: 'SUBTOPIC', parentId: 'top-a' }),
    examWide: await exams({ id: 'sub-d', nodeType: 'SUBTOPIC', parentId: 'top-d' }),
    notCourseCycle: await exams({ id: 'sub-e', nodeType: 'SUBTOPIC', parentId: 'top-d' }),
    oneExam: (await M.explicitExamUnits(sb, { id: 'sub-a', nodeType: 'SUBTOPIC', parentId: 'top-a' }, 'chsl')).length,
  };
  const expect = { sub: 'cgl', topic: '', concept: 'cgl', draftOnly: '', oldCycle: '', examWide: 'chsl', notCourseCycle: '', oneExam: 0 };
  const bad = Object.keys(expect).filter((k) => res[k] !== expect[k]);
  if (label) return bad;
  check('R-2a a mapped subtopic lists its exam; its topic does NOT (explicit only)', !bad.includes('sub') && !bad.includes('topic'), JSON.stringify(res));
  check('R-2b a CONCEPT belongs to the exam of its mapped parent', !bad.includes('concept'), JSON.stringify(res));
  check('R-2c a DRAFT never counts', !bad.includes('draftOnly'), JSON.stringify(res));
  check('R-2d only the course cycle: latest published, exam-wide first', !bad.includes('oldCycle') && !bad.includes('examWide') && !bad.includes('notCourseCycle'), JSON.stringify(res));
  check('R-2e examId limits the read to one exam', !bad.includes('oneExam'), JSON.stringify(res));
  return bad;
}

// R-5: labels upward (coveringExamUnits) + the topic page's mapped children (mappedChildren)
async function coverageChecks(membershipSrc, label) {
  const M = loadText(F.membership, membershipSrc);
  const sb = fakeClient(DB);
  const topA = { id: 'top-a', nodeType: 'TOPIC', parentId: 'subj', hierarchyPath: 'm.top-a' };
  const covA = await M.coveringExamUnits(sb, topA);
  const covZ = await M.coveringExamUnits(sb, { id: 'top-z', nodeType: 'TOPIC', parentId: 'subj', hierarchyPath: 'm.top-z' });
  const covSub = await M.coveringExamUnits(sb, { id: 'sub-a', nodeType: 'SUBTOPIC', parentId: 'top-a', hierarchyPath: 'm.top-a.sub-a' }, 'cgl');
  const cglA = await M.coveringExamUnits(sb, topA, 'cgl');
  const res = {
    topicCovered: [...new Set(covA.units.map((u) => u.examId))].sort().join(','),
    nothingMapped: covZ.units.length,
    subCovered: covSub.units.length > 0,
    children: M.mappedChildren('top-a', 'top-a', cglA.descendants, cglA.units).map((c) => c.id).join(','),
    flagged: M.mappedChildren('top-a', 'sub-a', cglA.descendants, cglA.units).map((c) => c.id).join(','),
  };
  const expect = { topicCovered: 'cgl', nothingMapped: 0, subCovered: true, children: 'sub-a', flagged: '' };
  const bad = Object.keys(expect).filter((k) => res[k] !== expect[k]);
  if (label) return bad;
  check('R-5a a topic whose subtopic is mapped is covered (labels upward); a branch with nothing mapped is not', !bad.includes('topicCovered') && !bad.includes('nothingMapped') && !bad.includes('subCovered'), JSON.stringify(res));
  check('R-5b the topic page lists ONLY the mapped subtopic (unmapped sibling sub-x and draft-only sub-b absent)', !bad.includes('children'), JSON.stringify(res));
  check('R-5c a flagged topic does not list the subtopic it serves', !bad.includes('flagged'), JSON.stringify(res));
  return bad;
}

// ---------------------------------------------------------------- P-1 the pattern's cycle
function patternProblems(src) {
  const p = [];
  const fn = src.patternAction.slice(src.patternAction.indexOf('export async function createPatternAction'));
  const body = fn.slice(0, fn.indexOf('\nexport async function', 10) > 0 ? fn.indexOf('\nexport async function', 10) : undefined);
  if (!/formData\.get\("cycleId"\)/.test(body)) p.push('cycleId not read');
  if (!/This exam has more than one cycle\. Choose the cycle for the pattern\./.test(body)) p.push('no refusal without a cycle');
  if (!body.includes('if (!chosen || chosen.exam_id !== categoryId) return')) p.push('the cycle is not checked against the exam');
  if (!/name="cycleId"/.test(src.patternManager) || !/data-pattern-cycle/.test(src.patternManager)) p.push('no cycle select in the form');
  return p;
}
check('P-1 Mock Tests › Patterns chooses (and checks) the cycle of a new pattern', patternProblems(SRC).length === 0, patternProblems(SRC).join('; '));

// ---------------------------------------------------------------- G-1 registration
{
  const yml = read('.github/workflows/ci-gates.yml');
  const caps = JSON.parse(read('scripts/ci/live-gate-caps.json'));
  const canon = read('scripts/ci/test_ci_scripts.cjs');
  const offline = read('scripts/ci/run-offline-local.cjs');
  check('G-1a offline list runs EXAM-INTAKE-E2', /q EXAM-INTAKE-E2 node scripts\/test_exam_intake_e2\.cjs \|\| fail=1/.test(yml) && (/EXAM-INTAKE-E2/.test(offline) || /ci-gates\.yml/.test(offline)));
  check('G-1b live gate in the db shard + capped + canon', /"\$Q EXAM-INTAKE-E2-LIVE -- node scripts\/live\/test_exam_intake_e2\.cjs"/.test(yml) && Boolean((caps.gates || caps)['EXAM-INTAKE-E2-LIVE']) && /'EXAM-INTAKE-E2-LIVE'/.test(canon));
}

// ---------------------------------------------------------------- negative controls
(async () => {
  const badMembership = await membershipChecks(SRC.membership, null);
  const badCoverage = await coverageChecks(SRC.membership, null);
  const sw = (s, a, b) => {
    if (!s.includes(a)) throw new Error(`negative control anchor missing: ${a.slice(0, 60)}`);
    return s.replace(a, b);
  };
  const N = [
    ['N-1 a write to exam_patterns', () => storeProblems({ ...e2src, service: SRC.service + '\nawait db.from("exam_patterns").update({ name: "x" }).eq("id", id);' })],
    ['N-2 papers with numbers', () => storeProblems({ ...e2src, service: sw(SRC.service, 'p_papers: [{ name: paperName }]', 'p_papers: [{ name: paperName, questions: p.totalQuestions }]') })],
    ['N-3 allowStaff on screen 2', () => adminProblems({ ...SRC, page2: sw(SRC.page2, 'requireAdminPage({ permission: "syllabus.intake", path: "/admin/syllabus" })', 'requireAdminPage({ permission: "syllabus.edit", path: "/admin/syllabus" })') })], // RBAC-FIX R-A: a key the Staff preset holds
    ['N-4 ALIAS in the E2 bulk', () => bulkProblems({ ...SRC, actions: sw(SRC.actions, '["LINK_EXACT", "APPROVE_CHILDREN"]', '["LINK_EXACT", "APPROVE_CHILDREN", "ALIAS"]') })],
    ['N-5 the ancestor expansion back in the lesson page', () => readerProblems({ ...SRC, master: SRC.master + '\nconst related = [node.id, ...ancestors.map((a) => a.id), ...(kids.data || []).map((k) => k.id)];' })],
    ['N-6 no 308 in generateMetadata', () => routeProblems({ ...SRC, route: sw(SRC.route, 'if (r?.kind === "learn") permanentRedirect(r.href);', 'if (r?.kind === "learn") notFound();') })],
    ['N-7 the topic counted for a mapped subtopic', async () => membershipChecks(sw(SRC.membership, 'return node.nodeType === "CONCEPT" && node.parentId ? [node.id, node.parentId] : [node.id];', 'return [node.id, "sub-a"];'), 'neg')],
    ['N-9 an unpaged alias read', () => rowLimitProblems({ ...SRC, service: SRC.service.replace(/pageAll\(\(from, to\) => db\.from\("taxonomy_node_aliases"\)[^\n]*\n/, '    db.from("taxonomy_node_aliases").select("node_id, normalized_alias"),\n') })],
    ['N-10 an unmapped sibling listed on the topic page', async () => coverageChecks(sw(SRC.membership, 'if (cur && cur.parentId === nodeId && cur.id !== lessonNodeId) picked.add(cur.id);', 'if (cur && cur.parentId === nodeId && cur.id !== lessonNodeId) for (const d of descendants) if (d.parentId === nodeId) picked.add(d.id);'), 'neg')],
    ['N-11 the lesson summary on a topic only its subtopics map', () => readerProblems({ ...SRC, examTopic: sw(SRC.examTopic, 'const v = selfMapped ? (master.lesson?.en ?? null) : null;', 'const v = master.lesson?.en ?? null;') })],
    ['N-8 the pattern action without the cycle check', () => patternProblems({ ...SRC, patternAction: sw(SRC.patternAction, 'if (!chosen || chosen.exam_id !== categoryId) return', 'if (!chosen) return') })],
  ];
  for (const [name, fn] of N) {
    let r;
    try {
      r = await fn();
    } catch (e) {
      r = null;
      check(`${name} — control ran`, false, e.message);
      continue;
    }
    check(`${name} → caught`, Array.isArray(r) && r.length > 0, 'not caught');
  }
  if (badMembership.length) check('R-2 summary', false, badMembership.join(','));
  if (badCoverage.length) check('R-5 summary', false, badCoverage.join(','));
  console.log(`\nEXAM-INTAKE-E2: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
