#!/usr/bin/env node
/**
 * TEST-CONTENT-PUBLIC-COUNT (migration 155 + app, owner GO 2026-12-04) — offline gate TEST-CONTENT-155.
 *   M-1 the read model: ONE lesson set (xl) for per-node AND totals — explicit nodes (+ CONCEPT children), never test
 *       content, never a Current Affairs lesson; totals = count(DISTINCT document) of that set (v_docs)
 *   M-2 the course outline: a test-content lesson is never in it (Current Affairs stays: the course drops it itself)
 *   M-3 preflight pins 154's definitions; no BEGIN / COMMIT; fn_servable_node_lessons untouched
 *   M-4 the rollback restores 154's two definitions byte for byte (the same text as in 154)
 *   U-1 currentAffairsRow: ≥ 1 published article → "Current affairs: live feed" + /current-affairs; 0 / null / error →
 *       "Coming soon", no link; isCurrentAffairsUnit = every mapped topic is "current-affairs"
 *   U-2 the exam page and the course render the SAME row and link only when live (both states)
 *   U-3 landing samples: "its topic has a servable lesson" ignores test-content lessons (b)
 *   G-1 registered: offline list, live gate in the db shard, caps, canon
 *   N-* negative controls (each must FAIL its check)
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');

const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
require.extensions['.ts'] = (module, filename) =>
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename);
const loadText = (rel, text) => {
  const f = path.join(ROOT, rel);
  const m = new Module(f, module);
  m.filename = f;
  m.paths = Module._nodeModulePaths(path.dirname(f));
  m._compile(ts.transpileModule(text, { fileName: f, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, f);
  return m.exports;
};

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 600)}`}`);
};

const F = {
  mig: 'supabase/migrations/20261204000155_test_content_public_count.sql',
  m154: 'supabase/migrations/20261204000154_exam_intake_e1.sql',
  rb: 'docs/database/rollback/155_rollback.sql',
  row: 'lib/learning/current-affairs-row.ts',
  status: 'services/learning/current-affairs-status.service.ts',
  section: 'components/exams/exam-syllabus-section.tsx',
  examPage: 'app/(site)/exams/[slug]/page.tsx',
  courseUi: 'components/learning/course-ui.tsx',
  subjectPage: 'app/(site)/exams/[slug]/course/[subject]/page.tsx',
  stats: 'lib/landing/public-stats.server.ts',
};
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));
const fnText = (sql, name) => {
  const a = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  if (a < 0) return '';
  const end = sql.indexOf('$function$;', a);
  return end < 0 ? '' : sql.slice(a, end + '$function$;'.length);
};

// ---------------------------------------------------------------- M-1 … M-4
function migProblems(src) {
  const p = [];
  const rm = fnText(src.mig, 'fn_exam_syllabus_read_model');
  const ol = fnText(src.mig, 'fn_exam_course_outline');
  if (!rm || !ol) return ['a function is missing'];
  const xl = rm.slice(rm.indexOf('xl AS ('), rm.indexOf('td AS ('));
  if (!xl) p.push('read model: no xl set');
  if ((xl.match(/NOT d\.is_test_content/g) || []).length !== 2) p.push('read model: a branch of xl counts test content');
  if ((xl.match(/<> 'current-affairs'/g) || []).length !== 2) p.push('read model: a branch of xl counts Current Affairs');
  if (!/s\.node_id IN \(SELECT m\.node_id FROM m\s+UNION\s+SELECT c\.id FROM public\.canonical_taxonomy_nodes c JOIN m ON c\.parent_id = m\.node_id\s+WHERE c\.is_active AND c\.node_type = 'CONCEPT'\)/.test(xl)) p.push('read model: xl is not the explicit set');
  if (!/td AS \(SELECT xl\.topic_id, count\(\*\)::int AS c FROM xl WHERE/.test(rm)) p.push('read model: td is not from xl');
  if (!/\(SELECT count\(DISTINCT xl\.document_id\)::int FROM xl WHERE xl\.topic_id IN \(SELECT topic_id FROM t\)\)\s+INTO v_nodes, v_docs/.test(rm)) p.push('read model: totals are not the distinct lessons of xl');
  if (!/'servable_documents', COALESCE\(v_docs, 0\)\)/.test(rm)) p.push('read model: totals.servable_documents is not v_docs');
  if (/fn_servable_node_lessons\(\) s WHERE s\.topic_id = x\.topic_id/.test(rm)) p.push('read model: the old per-topic totals are back');
  if (!/AND NOT EXISTS \(SELECT 1 FROM public\.learning_documents d WHERE d\.id = s\.document_id AND d\.is_test_content\)/.test(ol)) p.push('outline: test content not excluded');
  if (/current-affairs/.test(ol)) p.push('outline: Current Affairs filtered in SQL (the course page drops it itself)');
  if (!/STABLE SECURITY DEFINER/.test(rm) || /SECURITY DEFINER/.test(ol)) p.push('security mode changed');
  return p;
}
check('M-1/M-2 one lesson set (explicit, no test content, no Current Affairs) for per-node and totals; the outline drops test content only', migProblems(SRC).length === 0, migProblems(SRC).join('; '));

function preflightProblems(src) {
  const p = [];
  if (!src.mig.includes("'dcbc19221086f4a467236df3d4e1937a'") || !src.mig.includes("'171744f4444a87004331d4fbf9c80c71'")) p.push('preflight does not pin the 154 definitions');
  if (!/20261204000154_exam_intake_e1\.sql' AND status = 'APPLIED'/.test(src.mig)) p.push('preflight does not require 154');
  if (/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im.test(src.mig) || /^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im.test(src.rb)) p.push('transaction control in a file');
  if (/CREATE OR REPLACE FUNCTION public\.fn_servable_node_lessons/.test(src.mig)) p.push('fn_servable_node_lessons changed');
  return p;
}
check('M-3 preflight pins 154 (applied, both definitions); no BEGIN / COMMIT; fn_servable_node_lessons untouched', preflightProblems(SRC).length === 0, preflightProblems(SRC).join('; '));

function rollbackProblems(src) {
  const p = [];
  for (const n of ['fn_exam_course_outline', 'fn_exam_syllabus_read_model']) if (fnText(src.rb, n) !== fnText(src.m154, n) || !fnText(src.rb, n)) p.push(`${n} differs from 154`);
  if (!/^-- ROLLBACK-CHAIN: run first: /m.test(src.rb)) p.push('no ROLLBACK-CHAIN line');
  return p;
}
check('M-4 the rollback restores both 154 definitions byte for byte', rollbackProblems(SRC).length === 0, rollbackProblems(SRC).join('; '));

// ---------------------------------------------------------------- U-1 … U-3
function rowProblems(rowSrc) {
  const p = [];
  const R = loadText(F.row, rowSrc);
  const live = R.currentAffairsRow(3);
  const one = R.currentAffairsRow(1);
  for (const [k, v] of [['0', R.currentAffairsRow(0)], ['null', R.currentAffairsRow(null)], ['undefined', R.currentAffairsRow(undefined)]]) {
    if (v.live || v.href !== null || v.label !== 'Coming soon') p.push(`${k}: not "Coming soon" without a link`);
  }
  if (!live.live || live.href !== '/current-affairs' || live.label !== 'Current affairs: live feed' || !one.live) p.push('≥ 1: not the live feed link');
  if (!R.isCurrentAffairsUnit([{ slug: 'current-affairs' }]) || R.isCurrentAffairsUnit([{ slug: 'current-affairs' }, { slug: 'number-system' }]) || R.isCurrentAffairsUnit([])) p.push('isCurrentAffairsUnit');
  return p;
}
check('U-1 both states: ≥ 1 published article → "Current affairs: live feed" + /current-affairs; 0 / null → "Coming soon", no link', rowProblems(SRC.row).length === 0, rowProblems(SRC.row).join('; '));

function uiProblems(src) {
  const p = [];
  if (!/isCurrentAffairsUnit\(node\.topics\) \? \(/.test(src.section) || !/currentAffairs\.href \? \(\s*<Link href=\{currentAffairs\.href\}/.test(src.section)) p.push('exam page: the CA row does not link only when live');
  if (!/data-lesson-status="current-affairs-soon"/.test(src.section)) p.push('exam page: no "Coming soon" state');
  if (!/currentAffairs = currentAffairsRow\(0\)/.test(src.section)) p.push('exam page: the default is not "Coming soon"');
  if (!/currentAffairs=\{currentAffairsRow\(caArticles\)\}/.test(src.examPage) || !/publishedCurrentAffairsCount/.test(src.examPage)) p.push('exam page: the count is not loaded');
  if (!/\{currentAffairs\.label\}/.test(src.courseUi) || !/currentAffairs\.href \? \(\s*<ButtonLink href=\{CURRENT_AFFAIRS_HREF\}/.test(src.courseUi) || /Updated daily in Current Affairs/.test(src.courseUi)) p.push('course: the CA row is not the shared row');
  if (!/currentAffairs = currentAffairsRow\(0\)/.test(src.courseUi)) p.push('course: the default is not "Coming soon"');
  if (!/currentAffairs=\{currentAffairs\}/.test(src.subjectPage) || !/publishedCurrentAffairsCount/.test(src.subjectPage)) p.push('course: the count is not loaded');
  if (!/\.eq\("status", "PUBLISHED"\)/.test(src.status) || !/return r\.error \? 0 : r\.count \?\? 0;/.test(src.status)) p.push('status: not "published articles, 0 on error"');
  return p;
}
check('U-2 the exam page and the course show the same CA row and link only when live (both states wired)', uiProblems(SRC).length === 0, uiProblems(SRC).join('; '));

function statsProblems(src) {
  const p = [];
  if (!/\.eq\("is_test_content", true\)/.test(src.stats) || !/servableRows\.filter\(\(r\) => !testDocs\.has\(r\.document_id\)\)\.map\(\(r\) => r\.node_id\)/.test(src.stats)) p.push('samples: test-content lessons count as "the topic has a lesson"');
  if (!/"samples", "v2"/.test(src.stats)) p.push('samples cache key not bumped');
  return p;
}
check('U-3 landing samples: "its topic has a servable lesson" ignores test-content lessons; cache key bumped', statsProblems(SRC).length === 0, statsProblems(SRC).join('; '));

// ---------------------------------------------------------------- G-1
{
  const yml = read('.github/workflows/ci-gates.yml');
  const caps = JSON.parse(read('scripts/ci/live-gate-caps.json'));
  const canon = read('scripts/ci/test_ci_scripts.cjs');
  check('G-1a offline list runs TEST-CONTENT-155', /q TEST-CONTENT-155 node scripts\/test_test_content_155\.cjs \|\| fail=1/.test(yml));
  check('G-1b live gate in the db shard + capped + canon', /"\$Q TEST-CONTENT-155-LIVE -- node scripts\/live\/test_test_content_155\.cjs"/.test(yml) && Boolean((caps.gates || caps)['TEST-CONTENT-155-LIVE']) && /'TEST-CONTENT-155-LIVE'/.test(canon));
}

// ---------------------------------------------------------------- negative controls
const sw = (s, a, b) => {
  if (!s.includes(a)) throw new Error(`negative control anchor missing: ${a.slice(0, 70)}`);
  return s.replace(a, b);
};
const N = [
  ['N-1 test content back in the node-lesson branch', () => migProblems({ ...SRC, mig: sw(SRC.mig, "          WHERE NOT d.is_test_content AND split_part(sn.hierarchy_path, '.', 2) <> 'current-affairs'", "          WHERE split_part(sn.hierarchy_path, '.', 2) <> 'current-affairs'") })],
  ['N-2 totals counted per topic again (not distinct)', () => migProblems({ ...SRC, mig: sw(SRC.mig, "'servable_documents', COALESCE(v_docs, 0))", "'servable_documents', COALESCE(sum((SELECT count(*) FROM public.fn_servable_node_lessons() s WHERE s.topic_id = x.topic_id)), 0))") })],
  ['N-3 the outline without the test-content filter', () => migProblems({ ...SRC, mig: sw(SRC.mig, '                   AND NOT EXISTS (SELECT 1 FROM public.learning_documents d WHERE d.id = s.document_id AND d.is_test_content)),', '                   ),') })],
  ['N-4 Current Affairs counted', () => migProblems({ ...SRC, mig: sw(SRC.mig, "            AND NOT d.is_test_content AND split_part(coalesce(tn.hierarchy_path, ''), '.', 2) <> 'current-affairs'", '            AND NOT d.is_test_content') })],
  ['N-5 a rollback that is not 154', () => rollbackProblems({ ...SRC, rb: sw(SRC.rb, "'covered_nodes', (SELECT count(DISTINCT id) FROM covered)", "'covered_nodes', 0") })],
  ['N-6 the CA row links with 0 articles', () => rowProblems(sw(SRC.row, 'typeof publishedArticles === "number" && publishedArticles > 0', 'true'))],
  ['N-7 the course CA row always links', () => uiProblems({ ...SRC, courseUi: sw(SRC.courseUi, 'currentAffairs.href ? (\n          <ButtonLink', '(\n          <ButtonLink') })],
  ['N-8 samples count a test lesson', () => statsProblems({ ...SRC, stats: sw(SRC.stats, 'servableRows.filter((r) => !testDocs.has(r.document_id)).map((r) => r.node_id)', 'servableRows.map((r) => r.node_id)') })],
];
for (const [name, fn] of N) {
  let r;
  try {
    r = fn();
  } catch (e) {
    check(`${name} — control ran`, false, e.message);
    continue;
  }
  check(`${name} → caught`, Array.isArray(r) && r.length > 0, 'not caught');
}
console.log(`\nTEST-CONTENT-155: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
