#!/usr/bin/env node
/**
 * OFFICIAL-SECTION-NAMES-1 (owner rule 2026-12-06) — offline gate OFFICIAL-SECTION-NAMES (no network, no DB).
 * Students see the exam's OFFICIAL section name (pattern_sections.section_name); the section stays linked to the shared
 * master subject, so lessons and questions are still shared. SSC GD: "Elementary Mathematics" → master "Quantitative
 * Aptitude", "General Knowledge and General Awareness" → master "General Awareness". SSC CGL keeps its own names.
 *   O-1 GD fixture: the exam syllabus SECTION titles read "Elementary Mathematics" / "General Knowledge and General
 *       Awareness"; ids, slugs, units and mapped master topics unchanged
 *   O-2 CGL fixture (section names = master names): the syllabus comes back IDENTICAL (same object)
 *   O-3 a hand-written official title ("Section I: …") is kept; only an exact master name is switched
 *   O-4 two tiers share a subject → the lowest section_order wins; malformed rows skipped; examSubjectName falls back
 *   O-5 the course: with GD names the subject cards read the official names; slugs, topics, lessons, order and practice
 *       links are the same as with master names (lessons / questions still shared via the master)
 *   O-6 Pattern from AI: an unknown subject gets "Did you mean …?" + a LINK_SUBJECT fix; linking keeps the pasted name as
 *       the official name and the master as the subject; the prompt asks for "name" (official) + "subject" (master);
 *       the review shows "official → master"
 *   W-1 wiring: exam syllabus (exam page + cycle page) and course map SECTION titles; course cache key bumped; the exam
 *       topic breadcrumb uses the exam's name; the /learn header uses the course subject only with ?course=; the
 *       names come from ACTIVE patterns via the service-role helper (fail-soft); the shared /learn data stays master
 *   W-2 Sections form: rename keeps subject_id (never written), refuses a duplicate name, revalidates the course cache;
 *       the screen shows the master subject and says only the student-facing name changes
 *   G-1 registered in the CI offline list
 *   N-1…N-9 negative controls (each must FAIL)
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

const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
const transpile = (text, f) => ts.transpileModule(text, { fileName: f, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText;
require.extensions['.ts'] = (m, filename) => m._compile(transpile(fs.readFileSync(filename, 'utf8'), filename), filename);
const loadText = (rel, text) => {
  const f = path.join(ROOT, rel);
  const m = new Module(f, module);
  m.filename = f;
  m.paths = Module._nodeModulePaths(path.dirname(f));
  m._compile(transpile(text, f), f);
  return m.exports;
};
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

const F = {
  names: 'lib/exams/section-names.ts',
  namesServer: 'lib/exams/section-names-server.ts',
  knowledge: 'services/exam-knowledge/exam-knowledge-candidate.service.ts',
  course: 'services/learning/course.service.ts',
  topicPage: 'app/(site)/exams/[slug]/[moduleSlug]/[...rest]/page.tsx',
  lessonPage: 'components/learning/master-lesson-page.tsx',
  master: 'services/learning/master-lesson.service.ts',
  actions: 'app/(site)/admin/actions.ts',
  sections: 'components/admin/admin-sections-manager.tsx',
  adminSvc: 'services/admin.service.ts',
  contract: 'lib/patterns/pattern-intake-contract.ts',
  prompt: 'lib/prompts/pattern-prompt.ts',
  view: 'components/admin/patterns/pattern-from-ai.tsx',
  ci: '.github/workflows/ci-gates.yml',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));
const CS = require(path.join(ROOT, 'lib/learning/course-structure.ts'));

// ---- fixtures (made-up ids; names as on the real exams) ------------------------------------------------------------
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const QA = U(1), GIR = U(2), EN = U(3), GA = U(4);
const MASTER = { [QA]: 'Quantitative Aptitude', [GIR]: 'General Intelligence and Reasoning', [EN]: 'English Comprehension', [GA]: 'General Awareness' };
const row = (subjectId, sectionName, sectionOrder) => ({ subjectId, sectionName, sectionOrder, masterName: MASTER[subjectId] });
const GD_ROWS = [row(GIR, 'General Intelligence and Reasoning', 1), row(GA, 'General Knowledge and General Awareness', 2), row(QA, 'Elementary Mathematics', 3), row(EN, 'English Comprehension', 4)];
const CGL_ROWS = [row(QA, 'Quantitative Aptitude', 1), row(GIR, 'General Intelligence and Reasoning', 2), row(EN, 'English Comprehension', 3), row(GA, 'General Awareness', 4)];

const topic = (tid, nid) => ({ topic_id: tid, name: `T${tid.slice(-2)}`, slug: `t-${tid.slice(-2)}`, subject_id: null, node_id: nid, node_type: 'TOPIC', node_name: 'x', weight: 1, published_questions: 3, servable_documents: 1 });
function syllabus(titles) {
  const nodes = [{ id: U(100), parent_id: null, kind: 'PAPER', title: 'Tier 1', slug: 'tier-1', order: 1, depth: 0, topics: [] }];
  titles.forEach((t, i) => {
    const sec = U(200 + i), unit = U(300 + i);
    nodes.push({ id: sec, parent_id: U(100), kind: 'SECTION', title: t, slug: `sec-${i}`, order: i + 1, depth: 1, topics: [] });
    nodes.push({ id: unit, parent_id: sec, kind: 'UNIT', title: `Unit ${i}`, slug: `unit-${i}`, order: 1, depth: 2, topics: [topic(U(400 + i), U(500 + i))] });
  });
  return { state: 'AVAILABLE', exam_id: U(9), version: { id: U(8), version_number: 1 }, nodes, totals: { nodes: nodes.length } };
}
const MASTER_TITLES = ['General Intelligence and Reasoning', 'General Awareness', 'Quantitative Aptitude', 'English Comprehension'];
const lessons = MASTER_TITLES.map((_, i) => ({ documentId: U(600 + i), nodeId: U(500 + i), title: `L${i}`, href: `/learn/x${i}`, status: 'NOT_STARTED', access: 'FREE', locked: false, minutes: 3 }));
const paths = Object.fromEntries(MASTER_TITLES.flatMap((_, i) => [[U(500 + i), `subj${i}.topic${i}`]]));
const practice = new Map(MASTER_TITLES.map((_, i) => [U(400 + i), 12]));

// ---- the rules (run on the real sources, and on mutated ones for the negative controls) -----------------------------
function rules(src) {
  const bad = [];
  const rule = (name, ok, detail = '') => { if (!ok) bad.push(`${name}${detail ? ` (${String(detail).slice(0, 300)})` : ''}`); };
  let N, C;
  try {
    N = loadText(F.names, src.names);
    C = loadText(F.contract, src.contract);
  } catch (e) {
    return [`load: ${e.message}`];
  }

  // O-1 GD
  const gd = N.examSectionNames(GD_ROWS);
  const gdIn = syllabus(MASTER_TITLES);
  const gdOut = N.withOfficialSectionTitles(gdIn, gd);
  const secTitles = (m) => m.nodes.filter((n) => n.kind === 'SECTION').map((n) => n.title);
  rule('O-1a GD titles official', JSON.stringify(secTitles(gdOut)) === JSON.stringify(['General Intelligence and Reasoning', 'General Knowledge and General Awareness', 'Elementary Mathematics', 'English Comprehension']), JSON.stringify(secTitles(gdOut)));
  const sameShape = (a, b) => a.nodes.length === b.nodes.length && a.nodes.every((n, i) => n.id === b.nodes[i].id && n.slug === b.nodes[i].slug && n.kind === b.nodes[i].kind && n.parent_id === b.nodes[i].parent_id && JSON.stringify(n.topics) === JSON.stringify(b.nodes[i].topics) && (n.kind === 'SECTION' || n.title === b.nodes[i].title));
  rule('O-1b GD ids / slugs / units / mapped master topics unchanged', sameShape(gdIn, gdOut));
  rule('O-1c input not mutated', JSON.stringify(secTitles(gdIn)) === JSON.stringify(MASTER_TITLES));

  // O-2 CGL
  const cgl = N.examSectionNames(CGL_ROWS);
  const cglIn = syllabus(MASTER_TITLES);
  const cglOut = N.withOfficialSectionTitles(cglIn, cgl);
  rule('O-2 CGL syllabus unchanged', JSON.stringify(cglOut) === JSON.stringify(cglIn), JSON.stringify(secTitles(cglOut)));

  // O-3 hand-written titles kept
  const hand = syllabus(['Section I: General Intelligence and Reasoning', 'Section II: General Awareness', 'Section III: Quantitative Aptitude', 'Maths']);
  rule('O-3 hand-written official titles kept', JSON.stringify(secTitles(N.withOfficialSectionTitles(hand, gd))) === JSON.stringify(secTitles(hand)), JSON.stringify(secTitles(N.withOfficialSectionTitles(hand, gd))));
  rule('O-3b no names → same object', N.withOfficialSectionTitles(gdIn, N.NO_SECTION_NAMES) === gdIn);

  // O-4 order + fallbacks
  const two = N.examSectionNames([row(QA, 'Mathematics (Tier 2)', 5), row(QA, 'Elementary Mathematics', 1), { subjectId: null, sectionName: 'x', sectionOrder: 0, masterName: 'Quantitative Aptitude' }, { subjectId: GA, sectionName: '  ', sectionOrder: 0, masterName: 'General Awareness' }]);
  rule('O-4a lowest section_order wins', N.examSubjectName(two, QA, 'Quantitative Aptitude') === 'Elementary Mathematics');
  rule('O-4b malformed rows skipped; fallback = master', N.examSubjectName(two, GA, 'General Awareness') === 'General Awareness' && N.examSubjectName(two, null, 'M') === 'M');
  rule('O-4c title match is the taxonomy normalisation', N.examSectionTitle(gd, 'quantitative  aptitude') === 'Elementary Mathematics');
  const rows = N.sectionNameRows([{ pattern_sections: [{ subject_id: QA, section_name: 'Elementary Mathematics', section_order: 1, master: { name: 'Quantitative Aptitude' } }, { subject_id: GA, section_name: 'GK', section_order: 2, master: [{ name: 'General Awareness' }] }] }, null, { pattern_sections: 'x' }]);
  rule('O-4d PostgREST rows parsed defensively', rows.length === 2 && rows[0].masterName === 'Quantitative Aptitude' && rows[1].masterName === 'General Awareness', JSON.stringify(rows));

  // O-5 the course: titles official; everything students reach (slugs, lessons, order, practice) unchanged
  const nodesMaster = CS.readModelNodes(syllabus(MASTER_TITLES));
  const nodesGd = N.withOfficialSectionTitles({ nodes: CS.readModelNodes(syllabus(MASTER_TITLES)) }, gd).nodes;
  const a = CS.buildCourseStructure({ nodes: nodesMaster, lessons, paths, practice });
  const b = CS.buildCourseStructure({ nodes: nodesGd, lessons, paths, practice });
  rule('O-5a course subject cards read the official names', JSON.stringify(b.subjects.map((s) => s.title)) === JSON.stringify(['General Intelligence and Reasoning', 'General Knowledge and General Awareness', 'Elementary Mathematics', 'English Comprehension']), JSON.stringify(b.subjects.map((s) => s.title)));
  const shape = (x) => JSON.stringify({ subjects: x.subjects.map((s) => ({ slug: s.slug, topics: s.topics, totals: s.totals })), order: x.order, totals: x.totals });
  rule('O-5b slugs, topics, lessons, order and practice links identical (shared via the master)', shape(a) === shape(b));
  rule('O-5c every lesson still in the course', b.order.length === lessons.length);

  // O-6 Pattern from AI
  const subjects = Object.entries(MASTER).map(([id, name]) => ({ id, name, aliases: [] }));
  const ctx = { examSlug: 'ssc-gd-constable', cycleYear: 2026, subjects, existingTiers: [] };
  const sec = (subject, extra = {}) => ({ subject, questions: 20, marks_per_question: 2, negative_mark: 0.5, ...extra });
  const paste = (secs) => ({ contract: C.PATTERN_INTAKE_CONTRACT, contract_version: C.PATTERN_INTAKE_VERSION, exam: 'ssc-gd-constable', cycle_year: 2026, source: { notification: 'SSC GD notice' }, stages: [{ tier: 'CBE', questions: 80, marks: 160, duration_minutes: 60, negative_marking: { type: 'fixed', value: 0.5 }, sections: secs }] });
  const p1 = paste([sec('General Intelligence and Reasoning'), sec('General Knowledge and General Awareness'), sec('Elementary Mathematics'), sec('English Comprehension')]);
  const r1 = C.checkPatternPaste(p1, ctx);
  const fixes = r1.errors.filter((e) => e.fix && e.fix.kind === 'LINK_SUBJECT');
  rule('O-6a unknown subjects → LINK_SUBJECT fixes with their indexes', !r1.ok && fixes.length === 2 && fixes[0].fix.section === 1 && fixes[1].fix.section === 2 && fixes[0].fix.pasted === 'General Knowledge and General Awareness', JSON.stringify(r1.errors));
  const gaFix = fixes.find((e) => e.fix.section === 1);
  rule('O-6b "Did you mean" suggests General Awareness for GK & GA', !!gaFix && gaFix.fix.suggestions[0] === 'General Awareness' && /Did you mean "General Awareness"/.test(gaFix.message), gaFix && JSON.stringify(gaFix));
  // the screen's link: subject = master, name = the pasted official name
  const linked = JSON.parse(JSON.stringify(p1));
  linked.stages[0].sections[1] = { ...linked.stages[0].sections[1], name: 'General Knowledge and General Awareness', subject: 'General Awareness' };
  linked.stages[0].sections[2] = { ...linked.stages[0].sections[2], name: 'Elementary Mathematics', subject: 'Quantitative Aptitude' };
  const r2 = C.checkPatternPaste(linked, ctx);
  const s2 = r2.ok ? r2.value.stages[0].sections : [];
  rule('O-6c linked: official name kept, master subject id resolved', r2.ok && s2[2].name === 'Elementary Mathematics' && s2[2].subjectId === QA && s2[1].name === 'General Knowledge and General Awareness' && s2[1].subjectId === GA, JSON.stringify(r2.ok ? s2 : r2.errors));
  const payload = r2.ok ? r2.payload : null;
  rule('O-6d the create payload carries the official name + the master id', !!payload && JSON.stringify(payload).includes('"name":"Elementary Mathematics"') && JSON.stringify(payload).includes(`"subject_id":"${QA}"`), JSON.stringify(payload || r2).slice(0, 300));
  const prompt = strip(src.prompt);
  rule('O-6e prompt asks for the official "name" and the master "subject"', /"name": the section's OFFICIAL name/.test(src.prompt) && /"subject": the master subject/.test(src.prompt) && /"name": "<official section name 1>", "subject": "<master subject 1>"/.test(prompt));
  const view = strip(src.view);
  rule('O-6f review shows official → master; Link control applies the fix', /function SectionNames/.test(view) && /<SectionNames name=\{s\.name\} master=\{s\.subjectName\}/.test(view) && /sec\.subject = master/.test(view) && /sec\.name = fix\.pasted/.test(view) && /onLink=\{linkSubject\}/.test(view) && /<LinkSubject key=\{`\$\{e\.fix\.stage\}-\$\{e\.fix\.section\}-\$\{e\.fix\.pasted\}`\}/.test(view));

  // W-1 wiring
  const kn = strip(src.knowledge);
  rule('W-1a exam syllabus mapped (exam + cycle pages share this service)', /loadExamSectionNames\(examRecord\.id\)/.test(kn) && /withOfficialSectionTitles\(parsed, sectionNames\)/.test(kn));
  const co = strip(src.course);
  rule('W-1b course nodes mapped; cache key bumped', /withOfficialSectionTitles\(\{ nodes: readModelNodes\(rm\) \}, sectionNames\)\.nodes/.test(co) && /loadExamSectionNames\(exam\.id\)/.test(co) && /"course-ux-1", "v5"/.test(src.course));
  const tp = strip(src.topicPage);
  rule('W-1c exam topic breadcrumb uses the exam name', /examSubjectName\(sectionNames, d\.node\.subjectId, d\.node\.subjectName\)/.test(tp) && /\{subjectLabel && <span>\/ \{subjectLabel\}<\/span>\}/.test(tp) && !/d\.node\.subjectName && <span>/.test(tp));
  const lp = strip(src.lessonPage);
  rule('W-1d /learn header: the course subject only with ?course=, else master', /const courseSubject = course && lessonId \?/.test(lp) && /\[courseSubject \?\? data\.node\.subjectName, data\.node\.topicName\]/.test(lp));
  rule('W-1e master service exposes subjectId; master names untouched', /subjectId: subject\?\.id \?\? null/.test(src.master) && /subjectName: subject\?\.name \?\? null/.test(src.master) && !/section-names/.test(src.master));
  const ns = strip(src.namesServer);
  rule('W-1f names from ACTIVE patterns, service role, fail-soft', /\.eq\("is_active", true\)/.test(ns) && /\.eq\("exam_cycles\.exam_id", examId\)/.test(ns) && /if \(error\) return NO_SECTION_NAMES/.test(ns) && /catch \{\s+return NO_SECTION_NAMES/.test(ns));

  // W-2 Sections form
  const act = strip(src.actions);
  const upd = (act.match(/export async function updateSectionAction[\s\S]*?\n\}\n/) || [''])[0];
  const updWrite = (upd.match(/from\("pattern_sections"\)\.update\(\{[\s\S]*?\}\)/) || [''])[0];
  rule('W-2a rename never writes subject_id', !!updWrite && !/subject_id/.test(updWrite) && /section_name: name/.test(updWrite), updWrite);
  rule('W-2b duplicate name in the pattern refused', /\.ilike\("section_name", name\)\.neq\("id", id\)/.test(upd) && /already exists in this pattern/.test(upd));
  rule('W-2c rename revalidates the course cache + exam pages', /revalidateTag\("learn"\)/.test(upd) && /revalidatePath\("\/exams\/\[slug\]", "page"\)/.test(upd));
  const sm = strip(src.sections);
  rule('W-2d screen shows the master subject + what a rename changes', /Master subject: \{sec\.subjectName\}/.test(sm) && /Renaming changes only the name students see/.test(sm) && /subjectName: subj\.name/.test(src.adminSvc));
  return bad;
}

// ---- run -------------------------------------------------------------------------------------------------------------
const real = rules(SRC);
for (const id of ['O-1', 'O-2', 'O-3', 'O-4', 'O-5', 'O-6', 'W-1', 'W-2']) {
  const mine = real.filter((b) => b.startsWith(id) || b.startsWith('load'));
  check(`${id}`, mine.length === 0, mine.join('; '));
}
check('G-1 registered in the CI offline list', /node scripts\/test_official_section_names\.cjs/.test(SRC.ci));

const mutate = (key, from, to) => {
  if (!SRC[key].includes(from)) return null;
  return { ...SRC, [key]: SRC[key].replace(from, to) };
};
const NEG = [
  ['N-1 every SECTION title replaced (not only exact master names)', mutate('names', 'return (key && names.byMasterName.get(key)) || title;', 'return names.byMasterName.values().next().value || title;')],
  ['N-2 the highest section_order wins', mutate('names', 'if (!prev || order < prev.order)', 'if (!prev || order > prev.order)')],
  ['N-3 the exam page syllabus not mapped', mutate('knowledge', 'withOfficialSectionTitles(parsed, sectionNames)', 'parsed')],
  ['N-4 the rename writes subject_id', mutate('actions', '    section_name: name,\n    num_questions: questionCount,\n    marks_per_question: marksPerQuestion,\n    negative_mark: negativeMark,\n    updated_at', '    section_name: name,\n    subject_id: null,\n    num_questions: questionCount,\n    marks_per_question: marksPerQuestion,\n    negative_mark: negativeMark,\n    updated_at')],
  ['N-5 the mapping also renames slugs (course links break)', mutate('names', '{ ...n, title: examSectionTitle(names, n.title) }', '{ ...n, title: examSectionTitle(names, n.title), slug: examSectionTitle(names, n.title) }')],
  ['N-6 no "Did you mean" suggestions', mutate('contract', 'const near = suggestSubjects(ctx.subjects, subjName);', 'const near: string[] = [];')],
  ['N-9 the Link control keyed by list position (a stale choice carries over after a link)', mutate('view', '<LinkSubject key={`${e.fix.stage}-${e.fix.section}-${e.fix.pasted}`} fix', '<LinkSubject fix')],
  ['N-7 the breadcrumb keeps the master name', mutate('topicPage', '{subjectLabel && <span>/ {subjectLabel}</span>}', '{d.node.subjectName && <span>/ {d.node.subjectName}</span>}')],
  ['N-8 the shared /learn header switched to the course name without a course', mutate('lessonPage', 'const courseSubject = course && lessonId ?', 'const courseSubject = lessonId ?')],
];
for (const [name, src] of NEG) {
  if (!src) { check(`${name} → caught`, false, 'mutation target not found'); continue; }
  const b = rules(src);
  check(`${name} → caught`, b.length > 0, 'not caught');
}

console.log(`\nOFFICIAL-SECTION-NAMES: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
