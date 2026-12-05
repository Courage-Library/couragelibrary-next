#!/usr/bin/env node
/**
 * HINDI-EMPTY-SUBJECT (owner, 2026-12-05) — offline gate (no network, no DB). The route: the owner creates an EMPTY
 * "Hindi" subject in the master tree, adds it as a section of SSC GD's pattern, then pastes its topics on the exam screen.
 *   H-1 an EMPTY Hindi subject is pasteable (needsHindiNames(hindi, []) = false; the server's hindiBlocked no longer
 *       blocks a subject with no topics); a Hindi subject whose EXISTING topic has no Hindi name stays blocked
 *   H-2 the paste check for a Hindi subject (checkSubjectPaste with hindiSubject): a topic / subtopic without "name_hi"
 *       is refused; a Devanagari "name" is refused; an accented / non-ASCII "name" is refused; a Latin "name_hi" is
 *       refused; near-identical siblings (same slug, e.g. "Kaal & Kriya" / "Kaal Kriya") are refused; a good answer passes
 *   H-3 non-Hindi subjects unchanged: the same answer without "name_hi" (and with a Devanagari name) passes when the
 *       subject is not Hindi; isHindiLanguageSubject is false for Mathematics; the prompt has no Hindi block
 *   H-4 the prompt for a Hindi subject states the rule with the example ("name": "Sandhi", "name_hi": "संधि") and warns
 *       against near-identical sibling names
 *   H-5 wiring: the server (createPaste) and the screen (add-subject.tsx) pass hindiSubject from isHindiLanguageSubject;
 *       the add page passes hindiSubject to the prompt; the server refuses with the plain messages ("The answer has errors.")
 *   G-1 registered in the CI offline list
 *   N-1…N-6 negative controls (each must FAIL): empty subject blocked again; name_hi not required; Devanagari name
 *       accepted; the Hindi rule applied to every subject; the server not passing hindiSubject; the prompt block missing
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
const transpile = (text, f) => ts.transpileModule(text, { fileName: f, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
require.extensions['.ts'] = (module, filename) => module._compile(transpile(fs.readFileSync(filename, 'utf8'), filename), filename);
const loadText = (rel, text) => {
  const f = path.join(ROOT, rel);
  const m = new Module(f, module);
  m.filename = f;
  m.paths = Module._nodeModulePaths(path.dirname(f));
  m._compile(transpile(text, f), f);
  return m.exports;
};

const F = {
  contract: 'lib/syllabus/exam-intake-contract.ts',
  service: 'services/syllabus/exam-intake.service.ts',
  screen: 'components/admin/syllabus/exam-intake/add-subject.tsx',
  page: 'app/(site)/admin/syllabus/exams/[examId]/add/page.tsx',
  ci: '.github/workflows/ci-gates.yml',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));

const HINDI = { name: 'Hindi', slug: 'hindi' };
const MATHS = { name: 'Elementary Mathematics', slug: 'mathematics' };
const ctxH = { examSlug: 'ssc-gd-constable', subjectName: 'Hindi', hindiSubject: true };
const ctxM = { examSlug: 'ssc-gd-constable', subjectName: 'Elementary Mathematics' };
const paste = (subject, topics) => ({ contract_version: 4, exam: 'ssc-gd-constable', subject, based_on: 'SSC GD 2026 notice and papers 2018–2025', topics });
const goodHindi = () => paste('Hindi', [
  { name: 'Sandhi', name_hi: 'संधि', subtopics: [{ name: 'Swar Sandhi', name_hi: 'स्वर संधि', outline: ['Deergh sandhi', 'Gun sandhi'] }, { name: 'Vyanjan Sandhi', name_hi: 'व्यंजन संधि' }] },
  { name: 'Samas', name_hi: 'समास' },
]);
const errPaths = (r) => (r.ok ? [] : r.errors.map((e) => e.path));
const promptOf = (C, hindiSubject) => C.buildSubjectPrompt({ examTitle: 'SSC GD Constable', examSlug: 'ssc-gd-constable', cycleYear: 2026, tierLabel: null, subjectName: hindiSubject ? 'Hindi' : 'Elementary Mathematics', sectionQuestions: 20, preferred: [], hindiSubject });

/** Every rule, on a contract module + the sources; returns the failed rule names (empty = all hold). */
function rules(C, src) {
  const bad = [];
  const rule = (name, ok, detail = '') => { if (!ok) bad.push(`${name}${detail ? ` (${String(detail).slice(0, 300)})` : ''}`); };

  // H-1
  rule('H-1a empty Hindi subject is pasteable', C.needsHindiNames(HINDI, []) === false);
  rule('H-1b Hindi subject with an existing topic lacking name_hi stays blocked', C.needsHindiNames(HINDI, [{ nameHi: 'संधि' }, { nameHi: null }]) === true);
  rule('H-1c Hindi subject whose topics all have Hindi names is open', C.needsHindiNames(HINDI, [{ nameHi: 'संधि' }]) === false);
  rule('H-1d server hindiBlocked does not block an empty subject (no [{ nameHi: null }] probe)', !/needsHindiNames\(s, \[\{ nameHi: null \}\]\)/.test(src.service) && /if \(!isHindiLanguageSubject\(s\)\) continue;/.test(src.service));

  // H-2
  const g = C.checkSubjectPaste(goodHindi(), ctxH);
  rule('H-2a a good Hindi answer passes', g.ok === true, JSON.stringify(g.errors));
  const noHiTopic = goodHindi(); delete noHiTopic.topics[1].name_hi;
  rule('H-2b topic missing name_hi refused', errPaths(C.checkSubjectPaste(noHiTopic, ctxH)).includes('topics[1].name_hi'));
  const noHiSub = goodHindi(); delete noHiSub.topics[0].subtopics[1].name_hi;
  rule('H-2c subtopic missing name_hi refused', errPaths(C.checkSubjectPaste(noHiSub, ctxH)).includes('topics[0].subtopics[1].name_hi'));
  const deva = goodHindi(); deva.topics[1].name = 'समास';
  const rd = C.checkSubjectPaste(deva, ctxH);
  rule('H-2d Devanagari-only name refused, with the plain fix', errPaths(rd).includes('topics[1].name') && !rd.ok && rd.errors.some((e) => /Latin transliteration/.test(e.message)));
  const acc = goodHindi(); acc.topics[1].name = 'Samās';
  rule('H-2e accented name refused', errPaths(C.checkSubjectPaste(acc, ctxH)).includes('topics[1].name'));
  const latHi = goodHindi(); latHi.topics[1].name_hi = 'Samas';
  rule('H-2f Latin name_hi refused', errPaths(C.checkSubjectPaste(latHi, ctxH)).includes('topics[1].name_hi'));
  const twin = goodHindi(); twin.topics.push({ name: 'Kaal & Kriya', name_hi: 'काल और क्रिया' }, { name: 'Kaal Kriya', name_hi: 'काल क्रिया' });
  const rt = C.checkSubjectPaste(twin, ctxH);
  rule('H-2g near-identical sibling topics refused', errPaths(rt).includes('topics[3].name') && rt.errors.some((e) => /too similar/.test(e.message)));
  const twinSub = goodHindi(); twinSub.topics[0].subtopics.push({ name: 'Swar-Sandhi', name_hi: 'स्वर संधि २' });
  rule('H-2h near-identical sibling subtopics refused', errPaths(C.checkSubjectPaste(twinSub, ctxH)).includes('topics[0].subtopics[2].name'));
  rule('H-2i isHindiLanguageSubject("Hindi") is true', C.isHindiLanguageSubject(HINDI) === true);

  // H-3 non-Hindi unchanged
  const m = paste('Elementary Mathematics', [{ name: 'Percentage', subtopics: [{ name: 'Successive Change' }] }, { name: 'प्रतिशत लाभ' }, { name: 'Kaal & Kriya' }, { name: 'Kaal Kriya' }]);
  const rm = C.checkSubjectPaste(m, ctxM);
  rule('H-3a non-Hindi: no name_hi, Devanagari name, similar siblings → still passes', rm.ok === true, JSON.stringify(rm.errors));
  rule('H-3b non-Hindi with hindiSubject false behaves the same', C.checkSubjectPaste(m, { ...ctxM, hindiSubject: false }).ok === true);
  rule('H-3c Mathematics is not a Hindi subject', C.isHindiLanguageSubject(MATHS) === false && C.needsHindiNames(MATHS, [{ nameHi: null }]) === false);
  rule('H-3d non-Hindi prompt has no Hindi block', !/HINDI SUBJECT NAMES/.test(promptOf(C, false)));

  // H-4 prompt
  const ph = promptOf(C, true);
  rule('H-4a Hindi prompt states both names with the example', /HINDI SUBJECT NAMES/.test(ph) && ph.includes('{ "name": "Sandhi", "name_hi": "संधि" }') && /plain English letters only/.test(ph));
  rule('H-4b Hindi prompt warns against near-identical siblings', /near-identical names such as "Kaal & Kriya" and "Kaal Kriya"/.test(ph));

  // H-5 wiring
  rule('H-5a server createPaste passes hindiSubject from isHindiLanguageSubject', /checkSubjectPaste\(x\.data, \{ examSlug: a\.data\.exam\.slug, subjectName: a\.data\.subject\.name, hindiSubject: isHindiLanguageSubject\(\{ name: a\.data\.subject\.name, slug: a\.data\.subject\.slug \}\) \}\);\n\s+if \(!chk\.ok\) return fail\("VALIDATION", "The answer has errors\.", chk\.errors\);/.test(src.service));
  rule('H-5b screen passes hindiSubject', /checkSubjectPaste\(x\.data, \{ examSlug: screen\.exam\.slug, subjectName: screen\.subject\.name, hindiSubject: isHindiLanguageSubject\(\{ name: screen\.subject\.name, slug: screen\.subject\.slug \}\) \}\)/.test(src.screen));
  rule('H-5c add page passes hindiSubject to the prompt', /hindiSubject: isHindiLanguageSubject\(\{ name: a\.subject\.name, slug: a\.subject\.slug \}\),\n\s+\}\);/.test(src.page));
  return bad;
}

const C = require(path.join(ROOT, F.contract));
const real = rules(C, SRC);
for (const n of ['H-1', 'H-2', 'H-3', 'H-4', 'H-5']) {
  const f = real.filter((x) => x.startsWith(n));
  check(`${n} ${{ 'H-1': 'empty Hindi subject pasteable; existing topic without Hindi name still blocks', 'H-2': 'Hindi paste: name_hi required, Latin slug-safe name, Devanagari name_hi, no near-identical siblings', 'H-3': 'non-Hindi subjects unchanged', 'H-4': 'Hindi prompt: both names, the Sandhi example, the sibling warning', 'H-5': 'server, screen and prompt pass hindiSubject' }[n]}`, f.length === 0, f.join('; '));
}
check('G-1 registered in the CI offline list', /q HINDI-EMPTY-SUBJECT node scripts\/test_hindi_empty_subject\.cjs \|\| fail=1/.test(SRC.ci));

// ---------------------------------------------------------------- negative controls
const mut = (text, a, b) => {
  if (!text.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 80)}`);
  return text.replace(a, b);
};
const NEG = [
  ['N-1 the empty Hindi subject blocked again', { contract: mut(SRC.contract, 'return topics.some((t) => !t.nameHi || !t.nameHi.trim());', 'return topics.length === 0 || topics.some((t) => !t.nameHi || !t.nameHi.trim());') }],
  ['N-2 name_hi not required', { contract: mut(SRC.contract, '  if (!nameHi) out.push(', '  if (!nameHi) void (') }],
  ['N-3 a Devanagari name accepted', { contract: mut(mut(SRC.contract, '  if (DEVANAGARI.test(name)) {', '  if (false) {'), "} else if (!/^[\\x20-\\x7E]+$/.test(name) || !sqlSlug(name)) {", '} else if (false) {') }],
  ['N-4 the Hindi rule applied to every subject', { contract: mut(SRC.contract, '    if (!ctx.hindiSubject) return;\n', '') }],
  ['N-5 the server not passing hindiSubject', { service: mut(SRC.service, ', hindiSubject: isHindiLanguageSubject({ name: a.data.subject.name, slug: a.data.subject.slug }) });', ' });') }],
  ['N-6 the prompt block missing', { contract: mut(SRC.contract, 'const hindiBlock = i.hindiSubject ? `\\n\\n${HINDI_PROMPT_BLOCK}` : "";', 'const hindiBlock = "";') }],
];
for (const [name, over] of NEG) {
  let caught;
  try {
    const src = { ...SRC, ...over };
    const mod = over.contract ? loadText(F.contract, over.contract) : C;
    caught = rules(mod, src).length > 0;
  } catch (e) {
    caught = false;
    console.log(`        (${e.message})`);
  }
  check(`${name} → caught`, caught);
}

console.log(`\nHINDI-EMPTY-SUBJECT: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
