#!/usr/bin/env node
/**
 * QA-EXAM-GUARD (owner decision 2026-12-09) — offline gate (no network, no DB).
 * SYLLABUS-MAP-B1-LIVE and EXAM-INTAKE-E1-LIVE crashed with `SYLLABUS_IMMUTABLE: PUBLISHED syllabus version … is read-only
 * (exam_syllabus_canonical_mappings)` once SSC GD (ssc-gd-constable) v2 was published (2026-12-08): the gates wrote real
 * exams' syllabus data inside rolled-back blocks. Rule: these two gates write syllabus data (versions, nodes, mappings,
 * selection stages, cycles) ONLY on a QA exam (slug "qa-…"), and ask scripts/live/_qa-exam-guard.cjs first.
 *   Q-1 assertQaExam (stub client, both client forms): refuses ssc-gd-constable / ssc-cgl / an unknown id / no id; accepts
 *       qa-syllabus-test
 *   Q-2 clear154Guarded (scripts/live/_rollback-prep.cjs, stub q): a real exam holding mapping positions → QA_EXAM_GUARD
 *       BEFORE any UPDATE / DELETE of a mapping; only QA exams → the positions are cleared
 *   Q-3 each gate loads the guard and calls `await assertQaExam(` before its first exam-syllabus write statement
 *   Q-4 no real exam slug in a write path: B1 names no non-qa exam slug at all; E1 names one only in a READ statement whose
 *       variable never reaches a write (SSC CGL is read for E-0b / E-12); no non-qa QA_EXAM constant
 *   Q-5 negative controls: each mutant (real slug back, guard call dropped, guard loosened, helper unguarded) must fail
 * Run: node scripts/test_qa_exam_guard.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const B1 = 'scripts/live/test_syllabus_map_b1.cjs';
const E1 = 'scripts/live/test_exam_intake_e1.cjs';
const GUARD = 'scripts/live/_qa-exam-guard.cjs';
const PREP = 'scripts/live/_rollback-prep.cjs';

let ok = true;
const check = (n, cond, info) => {
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${n}${cond ? '' : ' — ' + String(info ?? '').slice(0, 600)}`);
};

/** load a module from (possibly mutated) source, resolving its relative requires against the real file's folder */
function loadFrom(src, file, overrides = {}) {
  const abs = path.join(ROOT, file);
  const m = new Module(abs, module);
  m.filename = abs;
  m.paths = Module._nodeModulePaths(path.dirname(abs));
  const req = m.require.bind(m);
  m.require = (id) => (overrides[id] ? overrides[id] : req(id));
  m._compile(src, abs);
  return m.exports;
}

const EXAMS = { 'e-gd': 'ssc-gd-constable', 'e-cgl': 'ssc-cgl', 'e-qa': 'qa-syllabus-test' };
const stubClient = { query: async (_s, p) => ({ rows: EXAMS[p[0]] ? [{ slug: EXAMS[p[0]] }] : [] }) };
const stubQ = async (_s, p) => (EXAMS[p[0]] ? [{ slug: EXAMS[p[0]] }] : []);

// ------------------------------------------------------------------ Q-1 the guard itself (stub client)
async function guardProblems(guard) {
  const p = [];
  const refuses = async (client, id) => {
    try {
      await guard.assertQaExam(client, id);
      return false;
    } catch (e) {
      return /^QA_EXAM_GUARD: /.test(e.message);
    }
  };
  for (const client of [stubClient, stubQ]) {
    const form = client === stubClient ? 'client.query' : 'q()';
    if (!(await refuses(client, 'e-gd'))) p.push(`${form}: ssc-gd-constable not refused`);
    if (!(await refuses(client, 'e-cgl'))) p.push(`${form}: ssc-cgl not refused`);
    if (!(await refuses(client, 'e-missing'))) p.push(`${form}: an unknown exam not refused`);
    if (!(await refuses(client, null))) p.push(`${form}: no exam id not refused`);
    try {
      if ((await guard.assertQaExam(client, 'e-qa')) !== 'qa-syllabus-test') p.push(`${form}: qa-syllabus-test not returned`);
    } catch (e) {
      p.push(`${form}: qa-syllabus-test refused (${e.message})`);
    }
  }
  return p;
}

// ------------------------------------------------------------------ Q-2 clear154Guarded with a stub q
async function prepProblems(prepSrc, guard) {
  const p = [];
  const run = async (heldExam) => {
    const log = [];
    const q = async (sql, params) => {
      const s = sql.replace(/\s+/g, ' ').toLowerCase();
      log.push(s);
      if (s.includes('now() < statement_timestamp()')) return [{ in_tx: true }];
      if (s.includes('information_schema.columns')) return [{ has: true }];
      if (s.includes('select distinct v.exam_id')) return [{ id: heldExam }];
      if (s.includes('from public.exams where id')) return EXAMS[params[0]] ? [{ slug: EXAMS[params[0]] }] : [];
      return [{ n: 1 }];
    };
    const prep = loadFrom(prepSrc, PREP, { './_qa-exam-guard.cjs': guard });
    let err = null;
    try {
      await prep.clear154Guarded(q);
    } catch (e) {
      err = e;
    }
    const mappingWrites = log.filter((s) => /update public\.exam_syllabus_canonical_mappings|delete from public\.exam_syllabus_canonical_mappings/.test(s));
    return { err, mappingWrites };
  };
  const real = await run('e-gd');
  if (!real.err || !/QA_EXAM_GUARD/.test(real.err.message)) p.push(`a real exam (ssc-gd-constable) holding positions is not refused (${real.err ? real.err.message : 'no error'})`);
  if (real.mappingWrites.length) p.push('a mapping UPDATE / DELETE ran although a real exam holds positions');
  const qa = await run('e-qa');
  if (qa.err) p.push(`only the QA exam holding positions → refused (${qa.err.message})`);
  if (qa.mappingWrites.length !== 1) p.push(`only the QA exam holding positions → ${qa.mappingWrites.length} mapping write(s), expected 1`);
  return p;
}

// ------------------------------------------------------------------ Q-3 / Q-4 static rules over the two gates
/** the gate's code without comment lines and trailing " // " comments (string URLs like https:// are kept) */
const code = (src) => src.split(/\r?\n/).map((l) => (/^\s*(\/\/|\*|\/\*\*)/.test(l) ? '' : l.replace(/\s\/\/\s.*$/, ''))).join('\n');
/** a statement that writes an exam's syllabus data (or calls a helper / function that does) */
const WRITE = /insert into public\.exam_|update public\.exam_|delete from public\.exam_|set choice_group|fn_selection_stages_|fn_syllabus_exam_draft_open|fn_syllabus__insert_node|fn_syllabus_exam_intake_(create|import)|fn_syllabus_archive_version|publishMapped\(|openDraft\(|clear154Guarded\(/i;
/** exam slugs named in SQL (slug = / <> / != / in ('…')) or as a slug-ish constant */
const slugLiterals = (c) => [
  ...[...c.matchAll(/slug\s*(?:=|<>|!=|in\s*\()\s*'([^']+)'/gi)].map((m) => m[1]),
  ...[...c.matchAll(/const\s+[A-Z_]*(?:EXAM|SLUG)[A-Z_]*\s*=\s*'([^']+)'/g)].map((m) => m[1]),
];
const isReal = (slug) => !slug.startsWith('qa-');

function gateProblems(name, src, { allowReadOnlyReal }) {
  const p = [];
  const c = code(src);
  const lines = c.split('\n');
  if (!/const \{[^}]*\bassertQaExam\b[^}]*\} = require\([^)]*_qa-exam-guard\.cjs'\)\)/.test(c)) p.push(`${name}: does not load assertQaExam from ${GUARD}`);
  const firstCall = c.indexOf('await assertQaExam(');
  // the first write in the gate's main flow (from its top-level `  try {`; helper definitions above it such as
  // `const openDraft = …` call the guard themselves)
  const main = Math.max(0, lines.findIndex((l) => /^  try \{$/.test(l)));
  const rel = lines.slice(main).findIndex((l) => WRITE.test(l));
  const writeAt = rel < 0 ? -1 : main + rel;
  const firstWrite = writeAt < 0 ? -1 : lines.slice(0, writeAt).join('\n').length;
  if (firstCall < 0) p.push(`${name}: never calls await assertQaExam(`);
  else if (firstWrite >= 0 && firstCall > firstWrite) p.push(`${name}: the first exam-syllabus write (line ${writeAt + 1}) comes before the first assertQaExam call`);
  const real = slugLiterals(c).filter(isReal);
  if (!allowReadOnlyReal && real.length) p.push(`${name}: names a real exam slug: ${[...new Set(real)].join(', ')}`);
  if (allowReadOnlyReal) {
    for (const m of c.matchAll(/const\s+[A-Z_]*(?:EXAM|SLUG)[A-Z_]*\s*=\s*'([^']+)'/g)) if (isReal(m[1])) p.push(`${name}: a slug constant names a real exam: ${m[1]}`);
    // each statement that names a real slug: read only, and the variable it binds never reaches a write
    const stmts = c.split(/;\s*\n/);
    for (const s of stmts) {
      const names = [...s.matchAll(/slug\s*(?:=|<>|!=|in\s*\()\s*'([^']+)'/gi)].map((m) => m[1]).filter(isReal);
      if (!names.length) continue;
      if (WRITE.test(s)) p.push(`${name}: a real exam slug (${names.join(', ')}) in a write statement: ${s.trim().slice(0, 160)}`);
      const bound = /^\s*(?:const|let)\s+(?:\[\s*)?(\w+)/.exec(s);
      if (!bound) {
        p.push(`${name}: a real exam slug (${names.join(', ')}) outside a plain read binding: ${s.trim().slice(0, 160)}`);
        continue;
      }
      const v = bound[1];
      for (const l of lines) if (WRITE.test(l) && new RegExp(`\\b${v}\\.id\\b`).test(l)) p.push(`${name}: ${v} (a real exam: ${names.join(', ')}) reaches a write: ${l.trim().slice(0, 160)}`);
    }
  }
  return p;
}

const staticProblems = (srcs) => [
  ...gateProblems('B1', srcs.b1, { allowReadOnlyReal: false }),
  ...gateProblems('E1', srcs.e1, { allowReadOnlyReal: true }),
];

(async () => {
  const srcs = { b1: read(B1), e1: read(E1) };
  const guardSrc = read(GUARD);
  const prepSrc = read(PREP);
  const guard = loadFrom(guardSrc, GUARD);

  const g = await guardProblems(guard);
  check('Q-1 assertQaExam (stub client, client.query and q() forms): refuses ssc-gd-constable, ssc-cgl, an unknown exam, no id; accepts qa-syllabus-test', g.length === 0, g.join(' | '));
  const pp = await prepProblems(prepSrc, guard);
  check('Q-2 clear154Guarded: a real exam holding mapping positions → QA_EXAM_GUARD before any mapping write; QA exams only → cleared', pp.length === 0, pp.join(' | '));
  const st = staticProblems(srcs);
  const q3 = st.filter((x) => /assertQaExam|first exam-syllabus write/.test(x));
  const q4 = st.filter((x) => !q3.includes(x));
  check('Q-3 B1 and E1 load the guard and call assertQaExam before their first exam-syllabus write', q3.length === 0, q3.join(' | '));
  check('Q-4 no real exam slug in a write path (B1: none at all; E1: SSC CGL in read statements only, never reaching a write)', q4.length === 0, q4.join(' | '));

  // ---------------------------------------------------------------- Q-5 negative controls
  const mut = (s, a, b) => {
    if (!s.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 70)}`);
    return s.split(a).join(b);
  };
  const staticCases = [
    ['B1 targets ssc-gd-constable again', () => ({ ...srcs, b1: mut(srcs.b1, "const [qa] = await q(`select id from public.exams where slug = $1`, [QA_EXAM]);", "const [qa] = await q(`select id from public.exams where slug = 'ssc-gd-constable'`);") })],
    ['B1 QA_EXAM constant replaced by a real slug', () => ({ ...srcs, b1: srcs.b1.replace("const { assertQaExam, QA_EXAM } = require(path.join(ROOT, 'scripts/live/_qa-exam-guard.cjs'));", "const { assertQaExam } = require(path.join(ROOT, 'scripts/live/_qa-exam-guard.cjs'));\nconst QA_EXAM = 'ssc-gd-constable';") })],
    ['B1 drops every guard call', () => ({ ...srcs, b1: mut(srcs.b1, 'await assertQaExam(', 'await Promise.resolve(') })],
    ['B1 drops the preflight guard call only (D-3 writes first)', () => ({ ...srcs, b1: mut(srcs.b1, '    await assertQaExam(c, qa.id); // before any write', '    // before any write') })],
    ['B1 never loads the guard', () => ({ ...srcs, b1: mut(srcs.b1, "const { assertQaExam, QA_EXAM } = require(path.join(ROOT, 'scripts/live/_qa-exam-guard.cjs'));", "const QA_EXAM = 'qa-syllabus-test'; const assertQaExam = async () => {};") })],
    ['E1 QA_EXAM constant = ssc-cgl', () => ({ ...srcs, e1: mut(srcs.e1, "const QA_EXAM = 'qa-syllabus-test';", "const QA_EXAM = 'ssc-cgl';") })],
    ['E1 opens the exam draft on SSC CGL', () => ({ ...srcs, e1: mut(srcs.e1, 'const opened = await openDraft(qa.id);', 'const opened = await openDraft(cgl.id);') })],
    ['E1 publishes a fixture version on SSC CGL', () => ({ ...srcs, e1: mut(srcs.e1, "await publishMapped(qa.id, [[[T, null]], [[Y, 1], [X, 2]]], 'e1-course');", "await publishMapped(cgl.id, [[[T, null]], [[Y, 1], [X, 2]]], 'e1-course');") })],
    ['E1 writes a version on ssc-gd-constable', () => ({ ...srcs, e1: mut(srcs.e1, "const [old] = await q(`insert into public.exam_syllabus_versions (exam_id, version_tag, version_number, status, tier)", "const [old] = await q(`insert into public.exam_syllabus_versions (exam_id, version_tag, version_number, status, tier) select (select id from public.exams where slug = 'ssc-gd-constable'),") })],
    ['E1 drops every guard call', () => ({ ...srcs, e1: mut(srcs.e1, 'await assertQaExam(', 'await Promise.resolve(') })],
  ];
  const missed = [];
  for (const [name, make] of staticCases) {
    try {
      if (staticProblems(make()).length === 0) missed.push(name);
    } catch (e) {
      missed.push(`${name} (${e.message})`);
    }
  }
  const runtimeCases = [
    ['the guard accepts any slug', async () => (await guardProblems(loadFrom(mut(guardSrc, 'if (!slug.startsWith(QA_PREFIX))', 'if (false)'), GUARD))).length > 0],
    ['the guard checks "qa" without the dash', async () => (await guardProblems(loadFrom(mut(guardSrc, "const QA_PREFIX = 'qa-';", "const QA_PREFIX = '';"), GUARD))).length > 0],
    ['clear154Guarded without the guard call', async () => (await prepProblems(mut(prepSrc, 'for (const e of held) await assertQaExam(q, e.id);', 'void held;'), guard)).length > 0],
    ['clear154Guarded guards AFTER the positions update', async () => {
      const moved = mut(mut(prepSrc, 'for (const e of held) await assertQaExam(q, e.id);', 'void held;'),
        "select count(*)::int n from d`) : 0;\n  return", "select count(*)::int n from d`) : 0;\n  for (const e of await q(`select distinct v.exam_id id from x`)) await assertQaExam(q, e.id);\n  return");
      return (await prepProblems(moved, guard)).length > 0;
    }],
  ];
  for (const [name, caught] of runtimeCases) {
    try {
      if (!(await caught())) missed.push(name);
    } catch (e) {
      missed.push(`${name} (${e.message})`);
    }
  }
  const total = staticCases.length + runtimeCases.length;
  check(`Q-5 negative controls: ${total - missed.length}/${total} caught (real slug back in B1 / E1, guard call dropped, guard loosened, helper unguarded)`, missed.length === 0, missed.join(' | '));

  console.log(ok ? 'QA-EXAM-GUARD: ALL PASS' : 'QA-EXAM-GUARD: FAILURES');
  process.exit(ok ? 0 : 1);
})();
