#!/usr/bin/env node
/**
 * COVERAGE-MAPPINGS-PAGING (owner, 2026-12-28) — offline gate COVERAGE-PAGING (no network, no DB).
 * The Data API returns at most Max rows = 1,000 per request and says nothing when it cuts — also for a `.limit(5000)`.
 * Seven reads now take EVERY row through lib/supabase/page-all.ts (pages of 1,000, stable order + .range) and fail
 * loudly instead of returning a shorter list. Each read runs through a PostgREST-faithful fake (the .range slice, then
 * the 1,000-row cap) at 999 / 1,000 / 2,500 rows and must see every row; negative controls per read: the OLD unpaged
 * read (the pre-fix text, put back) and a range-ignoring fake must FAIL the same check.
 *   CP-1 publish-impact (lib/syllabus/publish-impact.ts): published questions / lessons / lesson progress of a removed
 *        topic — every row counted (they decide the typed confirmation); a failed read → null (publish stays off)
 *   CP-2 coverage matrix (services/curriculum-coverage.service.ts): ALL 8 reads of the block paged (static: every
 *        `.from(` of the Promise.all is inside pagedRead / pageAll with .range(from, to)); each table at 999 / 1,000 /
 *        2,500 rows read in full, matrix AVAILABLE; cut short → UNAVAILABLE "<table>: cut short"
 *   CP-3 curriculum blueprint (canonical-curriculum-blueprint.service.ts): totalQuestionVersions counts every version
 *   CP-4 admin review stats (lib/admin/today.ts getMyReviewStats): every review event read; a failed read → null
 *   CP-5 exam-topic questions (services/learning/exam-topic.service.ts): the read expression AS WRITTEN in the file,
 *        run on the fake: every question id; cut short = a failed read (must() throws)
 *   CP-6 practice pool (lib/practice/server.ts): every servable question; SAME filters as before (the builder calls of
 *        the old read minus .limit, plus .order("id") + .range only); SAME picks: the unchanged engine (pickSet /
 *        pickDiagnostic) with a seeded rng picks the same questions from the old and the new pool when both are whole;
 *        PRO-reserved questions still dropped; a failed read → no pool
 *   CP-7 landing count (lib/landing/public-stats.server.ts loadServableQuestionCount): pageAll up to QUESTION_LIMIT
 *        (rows needed: reserved ids + fixture topics are dropped in the app), never a request past row 4,999, same
 *        filters as before; 999 / 1,000 / 2,500 counted exactly; at QUESTION_LIMIT → null; a read error → null
 * Run: node scripts/test_coverage_mappings_paging.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const SIZES = [999, 1000, 2500];
const MAX_ROWS = 1000;

let passed = 0;
let failed = 0;
const results = [];
const test = (name, fn) => results.push([name, fn]);
const assert = (c, m) => { if (!c) throw new Error(m); };
const mut = (s, a, b) => { assert(s.split(a).length === 2, `anchor missing or not unique: ${a.slice(0, 70)}`); return s.replace(a, b); };

// ------------------------------------------------------------------ module loading (TS transpile, @/ alias, stubs)
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
const transpile = (src, filename) => ts.transpileModule(src, { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText;
require.extensions['.ts'] = (m, filename) => m._compile(transpile(fs.readFileSync(filename, 'utf8'), filename), filename);
const current = { admin: null, logs: [] };
const STUBS = {
  'server-only': {},
  'next/cache': { unstable_cache: (fn) => (...a) => fn(...a), revalidateTag: () => {}, revalidatePath: () => {} },
  '@/lib/supabase/server': { createAdminServerSupabaseClient: () => current.admin, createServerSupabaseClient: async () => current.admin },
  '@/lib/ops/write-failure': { reportWriteFailure: (f) => current.logs.push(f), WRITE_FAILURE_TAG: 'write-failure' },
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(STUBS, request)) return STUBS[request];
  return origLoad.call(this, request, parent, isMain);
};
/** the module at `rel`, compiled from `src` (default: the file as it is) — a fresh instance every call */
function load(rel, src) {
  const filename = path.join(ROOT, rel);
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(transpile(src ?? read(rel), filename), filename);
  return m.exports;
}

// ------------------------------------------------------------------ a PostgREST-faithful fake
/**
 * from(table) records every builder call; awaiting applies the table's rows (an array, or a function of the recorded
 * calls), then the .range(from, to) slice (unless ignoreRange), then the Max rows cap of 1,000 — exactly what the Data
 * API does. served[table] = rows handed out in all requests; requests[table] = the recorded call lists.
 */
function fakeDb(tables, { ignoreRange = false, fail = [], rpc = {} } = {}) {
  const served = {};
  const requests = {};
  const run = (table, rec) => {
    if (fail.includes(table)) return { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
    const src = tables[table];
    let rows = typeof src === 'function' ? src(rec) : (src || []);
    const range = rec.calls.find((c) => c[0] === 'range');
    if (range && !ignoreRange) rows = rows.slice(range[1][0], range[1][1] + 1);
    const limit = rec.calls.find((c) => c[0] === 'limit');
    if (limit) rows = rows.slice(0, limit[1][0]);
    rows = rows.slice(0, MAX_ROWS);
    served[table] = (served[table] || 0) + rows.length;
    return { data: rows, error: null };
  };
  const from = (table) => {
    const rec = { table, calls: [] };
    (requests[table] ||= []).push(rec.calls);
    const b = new Proxy({}, {
      get(_, prop) {
        if (prop === 'then') return (ok, ko) => Promise.resolve(run(table, rec)).then(ok, ko);
        if (prop === 'maybeSingle' || prop === 'single') return () => { const r = run(table, rec); return Promise.resolve({ data: r.data ? r.data[0] ?? null : null, error: r.error }); };
        return (...args) => { rec.calls.push([prop, args]); return b; };
      },
    });
    return b;
  };
  return { from, rpc: async (fn) => (fail.includes(fn) ? { data: null, error: { message: 'rpc failed' } } : { data: rpc[fn] ?? [], error: null }), served, requests };
}
const eqOf = (rec, col) => { const c = rec.calls.find((x) => x[0] === 'eq' && x[1][0] === col); return c ? c[1][1] : undefined; };
const ids = (n, p) => Array.from({ length: n }, (_, i) => `${p}-${String(i).padStart(5, '0')}`);
/** run `check(size)` for 999 / 1,000 / 2,500 and the two negative controls (old read put back, range ignored) at 2,500 */
async function sizesAndControls(label, check, { oldVariant, rangeIgnored }) {
  const lines = [];
  for (const n of SIZES) {
    const r = await check(n, {});
    assert(r.ok, `${label} at ${n} rows: ${r.detail}`);
    lines.push(`${n}: ${r.detail}`);
  }
  const ctl = [];
  if (oldVariant) { const r = await check(2500, { old: true }); assert(!r.ok, `${label}: negative control (old unpaged read) did not fail: ${r.detail}`); ctl.push(`old read → ${r.detail}`); }
  if (rangeIgnored) { const r = await check(2500, { ignoreRange: true }); assert(!r.ok, `${label}: negative control (range-ignoring fake) did not fail: ${r.detail}`); ctl.push(`range ignored → ${r.detail}`); }
  return `${lines.join(' · ')}; controls FAIL as they must (${ctl.join('; ')})`;
}

// ------------------------------------------------------------------ CP-1 publish-impact
const PI = 'lib/syllabus/publish-impact.ts';
const PI_NEW = read(PI);
const PI_OLD = mut(PI_NEW, PI_NEW.slice(PI_NEW.indexOf('  // COVERAGE-MAPPINGS-PAGING (owner, 2026-12-28): these counts'), PI_NEW.indexOf('  const count = (rows')),
  `  const [docs, qs, prog] = await Promise.all([
    db.from("learning_documents").select("node_id").eq("status", "PUBLISHED").in("node_id", nodeIds),
    db.from("questions").select("canonical_topic_id").eq("status", "published").in("canonical_topic_id", allTopics).limit(100000),
    removedIds.length ? db.from("user_lesson_progress").select("node_id").in("node_id", removedIds.flatMap(subtree)).limit(100000) : Promise.resolve({ data: [], error: null }),
  ]);
`);
function impactWorld(n) {
  const V = { exam_id: 'e-1', exam_cycle_id: null, tier: null, is_active: true };
  const versions = [{ id: 'v-new', version_number: 2, status: 'DRAFT', published_at: null, ...V }, { id: 'v-old', version_number: 1, status: 'PUBLISHED', published_at: '2026-12-01T00:00:00Z', ...V }];
  const units = { 'v-old': [{ id: 'u-old', raw_title: 'Unit', exam_syllabus_canonical_mappings: [{ canonical_node_id: 't-keep' }, { canonical_node_id: 't-drop' }] }], 'v-new': [{ id: 'u-new', raw_title: 'Unit', exam_syllabus_canonical_mappings: [{ canonical_node_id: 't-keep' }] }] };
  return {
    exam_syllabus_versions: (rec) => (eqOf(rec, 'id') ? versions.filter((v) => v.id === eqOf(rec, 'id')) : versions.filter((v) => v.status === eqOf(rec, 'status'))),
    canonical_taxonomy_nodes: [{ id: 's-1', parent_id: null, node_type: 'SUBJECT', name: 'S' }, { id: 't-keep', parent_id: 's-1', node_type: 'TOPIC', name: 'Keep' }, { id: 't-drop', parent_id: 's-1', node_type: 'TOPIC', name: 'Drop' }],
    exam_syllabus_nodes: (rec) => units[eqOf(rec, 'syllabus_version_id')] || [],
    questions: ids(n, 'q').map(() => ({ canonical_topic_id: 't-drop' })),
    learning_documents: ids(n, 'd').map(() => ({ node_id: 't-drop' })),
    user_lesson_progress: ids(n, 'p').map(() => ({ node_id: 't-drop' })),
  };
}
test('CP-1 publish-impact: every published question / lesson / progress row of a removed topic counted (typed confirmation); old read + range-ignoring fake fail; error → null', async () => {
  const { needsTypedConfirm } = load('lib/syllabus/editor-assist.ts');
  const check = async (n, { old, ignoreRange } = {}) => {
    const db = fakeDb(impactWorld(n), { ignoreRange });
    const imp = await load(PI, old ? PI_OLD : PI_NEW).computePublishImpact('v-new', db);
    const t = imp && imp.topicsRemoved.find((x) => x.id === 't-drop');
    const ok = Boolean(t) && t.publishedQuestions === n && t.publishedLessons === n && t.progressRows === n && needsTypedConfirm(imp);
    return { ok, detail: t ? `questions ${t.publishedQuestions}, lessons ${t.publishedLessons}, progress ${t.progressRows}` : `impact ${imp === null ? 'null' : 'without the removed topic'}` };
  };
  const info = await sizesAndControls('publish-impact', check, { oldVariant: true, rangeIgnored: true });
  for (const table of ['questions', 'learning_documents', 'user_lesson_progress']) {
    const imp = await load(PI).computePublishImpact('v-new', fakeDb(impactWorld(5), { fail: [table] }));
    assert(imp === null, `a failed ${table} read must give null (publish stays off), got an impact`);
  }
  return `${info}; failed read → null ×3`;
});

// ------------------------------------------------------------------ CP-2 coverage matrix
const COV = 'services/curriculum-coverage.service.ts';
const COV_NEW = read(COV);
const COV_TABLES = ['exams', 'subjects', 'topics', 'learning_units', 'learning_documents', 'document_versions', 'questions', 'exam_syllabus_canonical_mappings'];
function coverageBlock(src) {
  const i = src.indexOf('] = await Promise.all([', src.indexOf('static async getCurriculumCoverageMatrix('));
  return src.slice(i, src.indexOf('\n    ]);', i));
}
/** the pre-fix text of one read of the block (the old unpaged read) */
const COV_OLD_READ = {
  exams: [`pagedRead('exams', (from, to) => supabase.from('exams').select('id, title, slug').eq('is_active', true).order('id').range(from, to)),`, `supabase.from('exams').select('id, title, slug').eq('is_active', true),`],
  learning_documents: [`pagedRead('learning_documents', (from, to) => supabase.from('learning_documents').select('id, learning_unit_id, canonical_slug, document_type, status, updated_at').order('id').range(from, to)),`, `supabase.from('learning_documents').select('id, learning_unit_id, canonical_slug, document_type, status, updated_at'),`],
  exam_syllabus_canonical_mappings: [`        .eq('node.version.is_active', true)\n        .order('id')\n        .range(from, to)),`, `        .eq('node.version.is_active', true),`],
};
function coverageWorld(big, n) {
  const one = {
    exams: [{ id: 'e-1', title: 'Exam', slug: 'exam' }],
    subjects: [{ id: 's-1', name: 'Subject', slug: 'subject', display_order: 1 }],
    topics: [{ id: 't-1', subject_id: 's-1', name: 'Topic', slug: 'topic', display_order: 1 }],
    learning_units: [{ id: 'u-1', topic_id: 't-1', subtopic_id: null, title: 'Unit', slug: 'unit', unit_type: 'CONCEPT_LESSON', display_order: 1, is_active: true }],
    learning_documents: [],
    document_versions: [],
    questions: [{ id: 'q-1', canonical_topic_id: 't-1', status: 'published' }],
    exam_syllabus_canonical_mappings: [{ topic_id: 't-1', node: { weightage_tier: 'CORE', required_cognitive_depth: null, is_mandatory: true, version: { exam_id: 'e-1', exam: { id: 'e-1', title: 'Exam' } } } }],
  };
  const many = {
    exams: ids(n, 'e').map((id) => ({ id, title: id, slug: id })),
    subjects: ids(n, 's').map((id, i) => ({ id, name: id, slug: id, display_order: i + 2 })),
    topics: ids(n, 't').map((id, i) => ({ id, subject_id: 's-1', name: id, slug: id, display_order: i + 2 })),
    learning_units: ids(n, 'u').map((id, i) => ({ id, topic_id: 't-1', subtopic_id: null, title: id, slug: id, unit_type: 'CONCEPT_LESSON', display_order: i + 2, is_active: true })),
    learning_documents: ids(n, 'd').map((id) => ({ id, learning_unit_id: 'u-1', canonical_slug: id, document_type: 'CONCEPT_LESSON', status: 'DRAFT', updated_at: '2026-12-01T00:00:00Z' })),
    document_versions: ids(n, 'v').map((id) => ({ id, document_id: 'd-x', version_number: 1, review_status: 'DRAFT', author_type: 'HUMAN', is_published: false, updated_at: '2026-12-01T00:00:00Z' })),
    questions: ids(n, 'q').map((id) => ({ id, canonical_topic_id: 't-1', status: 'published' })),
    exam_syllabus_canonical_mappings: ids(n, 'm').map((id) => ({ topic_id: 't-1', node: { weightage_tier: 'CORE', required_cognitive_depth: null, is_mandatory: true, version: { exam_id: id, exam: { id, title: id } } } })),
  };
  return { ...one, [big]: big === 'subjects' || big === 'topics' || big === 'learning_units' || big === 'exams' ? [...one[big], ...many[big].slice(0, n - 1)] : many[big] };
}
test('CP-2 coverage matrix: all 8 reads paged (static); each table at 999 / 1,000 / 2,500 rows read in full and AVAILABLE; old reads + range-ignoring fake fail; cut short → "<table>: cut short"', async () => {
  const block = coverageBlock(COV_NEW);
  const froms = block.match(/\.from\(/g) || [];
  const paged = block.match(/(?:pagedRead\('[a-z_]+', |pageAll\()\((?:from(?:: number)?), (?:to(?:: number)?)\) => supabase[\s\S]*?\.range\(from, to\)\)/g) || [];
  assert(froms.length === 8 && paged.length === 8, `every read of the coverage block must be paged: ${froms.length} .from( / ${paged.length} paged reads`);
  for (const t of COV_TABLES) assert(block.includes(`from('${t}')`), `the block reads ${t}`);
  const lines = [];
  for (const big of COV_TABLES) {
    const check = async (n, { old, ignoreRange } = {}) => {
      const src = old ? mut(COV_NEW, COV_OLD_READ[big][0], COV_OLD_READ[big][1]) : COV_NEW;
      const db = fakeDb(coverageWorld(big, n), { ignoreRange });
      const m = await load(COV, src).CurriculumCoverageService.getCurriculumCoverageMatrix(db);
      return { ok: m.status === 'AVAILABLE' && db.served[big] === n, detail: `${db.served[big]} of ${n} ${big} rows, ${m.status}${m.unavailableReason ? ` (${m.unavailableReason})` : ''}` };
    };
    lines.push(`${big}: ${await sizesAndControls(`coverage ${big}`, check, { oldVariant: Boolean(COV_OLD_READ[big]), rangeIgnored: true })}`);
  }
  // cut short (pageAll max): every page full → UNAVAILABLE naming the table
  const m = await load(COV).CurriculumCoverageService.getCurriculumCoverageMatrix(fakeDb(coverageWorld('exam_syllabus_canonical_mappings', 1000), { ignoreRange: true }));
  assert(m.status === 'UNAVAILABLE' && /exam_syllabus_canonical_mappings: cut short/.test(m.unavailableReason || ''), `cut short must be UNAVAILABLE "exam_syllabus_canonical_mappings: cut short", got ${m.status} (${m.unavailableReason})`);
  return `8/8 reads paged; ${lines.length} tables in full at 999 / 1,000 / 2,500; old reads (exams, learning_documents, mappings) and range-ignoring fake fail; cut short → "${m.unavailableReason}"`;
});

// ------------------------------------------------------------------ CP-3 blueprint versions
const BP = 'services/canonical-curriculum-blueprint.service.ts';
const BP_NEW = read(BP);
const BP_OLD = mut(mut(BP_NEW, `      readAllRows('curriculum blueprint (question_versions)', (from: number, to: number) => (supabaseClient
        ? supabase.from('question_versions').select('id, question_id')
        : createAdminServerSupabaseClient().from('question_versions').select('id, question_id').in('lifecycle_status', ['PUBLISHED', 'SUPERSEDED'])
      ).order('id').range(from, to)),`, `      supabaseClient
        ? supabase.from('question_versions').select('id, question_id')
        : createAdminServerSupabaseClient().from('question_versions').select('id, question_id').in('lifecycle_status', ['PUBLISHED', 'SUPERSEDED']),`), '    const versions = versionsRes;', '    const versions = versionsRes?.data || [];');
test('CP-3 curriculum blueprint: totalQuestionVersions counts every version; old read + range-ignoring fake fail', async () => {
  const check = async (n, { old, ignoreRange } = {}) => {
    const db = fakeDb({ subjects: [], topics: [], questions: [], question_versions: ids(n, 'v').map((id) => ({ id, question_id: id })) }, { ignoreRange });
    let r;
    try { r = await load(BP, old ? BP_OLD : BP_NEW).CanonicalCurriculumBlueprintService.auditQuestionBankCoverage(db); } catch (e) { return { ok: false, detail: `threw ${e.name}: ${e.message}` }; }
    return { ok: r.totalQuestionVersions === n, detail: `${r.totalQuestionVersions} of ${n} versions` };
  };
  return sizesAndControls('blueprint', check, { oldVariant: true, rangeIgnored: true });
});

// ------------------------------------------------------------------ CP-4 admin review stats
const TD = 'lib/admin/today.ts';
const TD_NEW = read(TD);
const TD_OLD = mut(TD_NEW, TD_NEW.slice(TD_NEW.indexOf('  // COVERAGE-MAPPINGS-PAGING (owner, 2026-12-28): every review'), TD_NEW.indexOf('  return computeReviewStats(')),
  `  const { data, error } = await sb.from("admin_audit_logs").select("created_at").eq("actor_id", userId).in("action_type", [...REVIEW_ACTIONS]).gte("created_at", since60).limit(5000);
  if (error) {
    logRead("admin_audit_logs.reviews", error.code);
    return null;
  }
`);
test('CP-4 admin review stats: every review event read; old read + range-ignoring fake fail; a failed read → null', async () => {
  const check = async (n, { old, ignoreRange } = {}) => {
    const now = Date.now();
    current.admin = fakeDb({ admin_audit_logs: ids(n, 'a').map((_, i) => ({ created_at: new Date(now - 3600e3 - i * 60e3).toISOString() })) }, { ignoreRange });
    const r = await load(TD, old ? TD_OLD : TD_NEW).getMyReviewStats('u-1', 10);
    return { ok: r !== null && current.admin.served.admin_audit_logs === n, detail: `${current.admin.served.admin_audit_logs} of ${n} events, stats ${r === null ? 'null' : 'shown'}` };
  };
  const info = await sizesAndControls('review stats', check, { oldVariant: true, rangeIgnored: true });
  current.admin = fakeDb({}, { fail: ['admin_audit_logs'] });
  assert((await load(TD).getMyReviewStats('u-1', 10)) === null, 'a failed read must give null');
  return `${info}; failed read → null`;
});

// ------------------------------------------------------------------ CP-5 exam-topic questions (the expression as written)
const ET = 'services/learning/exam-topic.service.ts';
const ET_SRC = read(ET);
function etExpr(src) {
  const a = src.indexOf('pageAll((from, to) => admin.from("questions")');
  const b = src.indexOf('.then((r) => asReadResult(r, "topic questions"))', a);
  assert(a >= 0 && b > a, 'exam-topic: the paged questions read (pageAll … asReadResult(r, "topic questions")) not found');
  const helperAt = src.indexOf('function asReadResult<T>(');
  const helperEnd = src.indexOf('\n}\n', helperAt) + 2;
  assert(helperAt >= 0, 'exam-topic: asReadResult helper not found');
  return { read: src.slice(a, b + '.then((r) => asReadResult(r, "topic questions"))'.length), helper: src.slice(helperAt, helperEnd) };
}
const ET_OLD_READ = 'admin.from("questions").select("id").eq("canonical_topic_id", master.node.topicId).eq("status", "published").eq("exam_id", exam.id).limit(5000)';
function etRun(readExpr, helper, admin) {
  const js = transpile(`${helper}\nmodule.exports = (admin, master, exam, pageAll, must) => Promise.resolve(${readExpr}).then((r) => must(r, "topic questions"));`, path.join(ROOT, 'cp5.ts'));
  const m = new Module(path.join(ROOT, 'cp5.ts'), module);
  m._compile(js, path.join(ROOT, 'cp5.ts'));
  const { pageAll } = load('lib/supabase/page-all.ts');
  const { must } = load('lib/data/read-error.ts');
  return m.exports(admin, { node: { topicId: 't-1' } }, { id: 'e-1' }, pageAll, must);
}
test('CP-5 exam-topic questions: the read as written in the file sees every question id; old .limit(5000) read + range-ignoring fake fail; cut short = a failed read', async () => {
  const { read: expr, helper } = etExpr(ET_SRC);
  assert(/\.order\("id"\)\.range\(from, to\)/.test(expr) && !/\.limit\(/.test(expr), 'exam-topic: stable order + .range, no .limit');
  const check = async (n, { old, ignoreRange } = {}) => {
    const db = fakeDb({ questions: ids(n, 'q').map((id) => ({ id })) }, { ignoreRange });
    let rows;
    try { rows = await etRun(old ? ET_OLD_READ : expr, helper, db); } catch (e) { return { ok: false, detail: `threw ${e.name}` }; }
    return { ok: rows.length === n && new Set(rows.map((r) => r.id)).size === n, detail: `${rows.length} of ${n} ids` };
  };
  const info = await sizesAndControls('exam-topic', check, { oldVariant: true, rangeIgnored: true });
  let threw = null;
  try { await etRun(expr, helper, fakeDb({ questions: ids(1000, 'q').map((id) => ({ id })) }, { ignoreRange: true })); } catch (e) { threw = e; }
  assert(threw && threw.name === 'PublicReadError', `cut short must throw PublicReadError (a failed read), got ${threw ? threw.name : 'rows'}`);
  return `${info}; cut short → PublicReadError`;
});

// ------------------------------------------------------------------ CP-6 practice pool
const PR = 'lib/practice/server.ts';
const PR_NEW = read(PR);
const PR_OLD = mut(PR_NEW, PR_NEW.slice(PR_NEW.indexOf('  // COVERAGE-MAPPINGS-PAGING (owner, 2026-12-28): the WHOLE pool'), PR_NEW.indexOf('  const setKeys = new Set<string>();', PR_NEW.indexOf('async function practicePool('))),
  `  const { data } = await createAdminServerSupabaseClient()
    .from("questions")
    .select("id, canonical_topic_id, question_versions!inner(id, passage_version_id)")
    .eq("status", "published")
    .in("exam_id", examIds)
    .eq("question_versions.is_current", true)
    .eq("question_versions.lifecycle_status", "PUBLISHED")
    .eq("time_sensitive", false)
    // PASSAGE-GROUPS P2b: set members join through wholeSets (P2B gate)
    .in("canonical_topic_id", topicIds)
    .limit(5000);
`);
function poolDb(n, opts = {}) {
  const pool = ids(n, 'q').map((id, i) => ({ id, canonical_topic_id: i % 3 === 0 ? 't-b' : 't-a', question_versions: [{ id: `v-${id}` }] }));
  const db = fakeDb({ questions: pool, practice_answers: [] }, { ...opts, rpc: { fn_reserved_question_ids: opts.reserved || [] } });
  current.admin = db;
  return db;
}
/** a seeded rng (mulberry32): the same picks for the same pool */
const seeded = (seed) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
test('CP-6 practice pool: every servable question; same filters (old calls − .limit + .order/.range); same picks from the same whole pool; reserved dropped; failed read → no pool', async () => {
  const E = load('lib/practice/engine.ts');
  const candidates = async (src, n, opts) => {
    const db = poolDb(n, opts);
    const by = await load(PR, src).topicCandidates(db, 'user-1', ['t-a', 't-b'], 'e-1');
    return { db, by, total: [...by.values()].reduce((a, l) => a + l.length, 0) };
  };
  const check = async (n, { old, ignoreRange } = {}) => {
    const { db, total } = await candidates(old ? PR_OLD : PR_NEW, n, { ignoreRange });
    return { ok: total === n && db.served.questions === n, detail: `${total} of ${n} candidates` };
  };
  const info = await sizesAndControls('practice pool', check, { oldVariant: true, rangeIgnored: true });
  // same filters: the new read's builder calls = the old read's, minus .limit, plus .order("id") + .range only
  const callsOf = async (src) => { const { db } = await candidates(src, 10); return db.requests.questions[0].map(([m, a]) => `${m}(${JSON.stringify(a)})`); };
  const oldCalls = (await callsOf(PR_OLD)).filter((c) => !c.startsWith('limit('));
  const newCalls = await callsOf(PR_NEW);
  assert(JSON.stringify(newCalls.filter((c) => !c.startsWith('order(') && !c.startsWith('range('))) === JSON.stringify(oldCalls), `filters changed:\n old ${oldCalls.join(' ')}\n new ${newCalls.join(' ')}`);
  assert(newCalls.filter((c) => c.startsWith('order(')).join() === 'order(["id"])' && newCalls.some((c) => c.startsWith('range(')), `paging calls: ${newCalls.filter((c) => /^(order|range)\(/.test(c)).join(' ')}`);
  // same picks: the engine (unchanged) on the old and the new pool when both are whole (999 rows) — identical with one seed
  const a = await candidates(PR_OLD, 999);
  const b = await candidates(PR_NEW, 999);
  for (const [t, n] of [['t-a', 10], ['t-b', 25]]) {
    const pa = E.pickSet(a.by.get(t), n, seeded(7));
    const pb = E.pickSet(b.by.get(t), n, seeded(7));
    assert(JSON.stringify(pa) === JSON.stringify(pb) && pa.length === n, `pickSet ${t}: old ${pa.slice(0, 3)} … new ${pb.slice(0, 3)} …`);
  }
  const sections = (by) => [{ sectionId: 's-a', candidates: by.get('t-a') }, { sectionId: 's-b', candidates: by.get('t-b') }];
  assert(JSON.stringify(E.pickDiagnostic(sections(a.by), 20, seeded(11))) === JSON.stringify(E.pickDiagnostic(sections(b.by), 20, seeded(11))), 'pickDiagnostic: the same picks from the same pool');
  // still dropped: PRO-reserved questions; a failed read or an unreadable reserved list → no pool (+ a server log line)
  const r = await candidates(PR_NEW, 2500, { reserved: ['q-00000', 'q-02499'] });
  assert(r.total === 2498 && ![...r.by.values()].flat().some((c) => c.questionId === 'q-00000' || c.questionId === 'q-02499'), `reserved must stay out: ${r.total}`);
  current.logs = [];
  const f = await candidates(PR_NEW, 10, { fail: ['questions'] });
  assert(f.total === 0 && current.logs.some((l) => l.fn === 'PracticeServablePool'), `failed read → no pool + server log (${f.total}, ${current.logs.length} log lines)`);
  return `${info}; filters identical (+ order id, range); pickSet ×2 + pickDiagnostic identical; reserved dropped at 2,500; failed read → no pool + log`;
});

// ------------------------------------------------------------------ CP-7 landing count
const LS = 'lib/landing/public-stats.server.ts';
const LS_NEW = read(LS);
const LS_OLD = mut(LS_NEW, LS_NEW.slice(LS_NEW.indexOf('    // COVERAGE-MAPPINGS-PAGING (owner, 2026-12-28): pages of 1,000 up to QUESTION_LIMIT'), LS_NEW.indexOf('      "questions",\n    ).then((r) => must(r, "questions")),')),
  `    bounded(
      admin
        .from("questions")
        .select("id, canonical_topic_id, question_versions!inner(id, passage_version_id, passage_versions(is_current, lifecycle_status, passages(status)))")
        .eq("status", "published")
        .eq("time_sensitive", false) // IMPORTER-POLISH-B
        // PASSAGE-GROUPS P2b: the passage filter is onPublishedPassage (PUBLIC-STATS S-4 / S-6, PG-07)
        .eq("question_versions.is_current", true)
        .eq("question_versions.lifecycle_status", "PUBLISHED")
        .limit(QUESTION_LIMIT),
`);
test('CP-7 landing count: pageAll up to QUESTION_LIMIT, never past row 4,999, same filters; 999 / 1,000 / 2,500 exact; at the bound → null; old read + range-ignoring fake fail; read error → null', async () => {
  const LIMIT = Number((/const QUESTION_LIMIT = (\d+);/.exec(LS_NEW) || [])[1]);
  assert(LIMIT === 5000, `QUESTION_LIMIT ${LIMIT}`);
  const world = (n, opts = {}) => {
    const db = fakeDb({ questions: ids(n, 'q').map((id) => ({ id, canonical_topic_id: 't-1', question_versions: [{ id: `v-${id}` }] })), canonical_taxonomy_nodes: [] }, { ...opts, rpc: { fn_reserved_question_ids: opts.reserved || [] } });
    current.admin = db;
    return db;
  };
  const count = (src) => load(LS, src).loadServableQuestionCount();
  const check = async (n, { old, ignoreRange } = {}) => {
    const db = world(n, { ignoreRange });
    const c = await count(old ? LS_OLD : LS_NEW);
    return { ok: c === n && db.served.questions === n, detail: `count ${c} of ${n}` };
  };
  const info = await sizesAndControls('landing count', check, { oldVariant: true, rangeIgnored: true });
  // never a request past row LIMIT − 1; at the bound (pageAll stopped at its max) → null, never a possibly cut number
  const big = world(7000);
  assert((await count(LS_NEW)) === null, 'at QUESTION_LIMIT rows the count must be null');
  const ranges = big.requests.questions.map((calls) => calls.find((c) => c[0] === 'range')[1]);
  assert(ranges.length === LIMIT / 1000 && Math.max(...ranges.map((r) => r[1])) === LIMIT - 1, `ranges ${JSON.stringify(ranges)}`);
  // same filters as before (old calls − .limit, + .order("id") / .range)
  const callsOf = async (src) => { const db = world(10); await count(src); return db.requests.questions[0].map(([m, a]) => `${m}(${JSON.stringify(a)})`); };
  const oldCalls = (await callsOf(LS_OLD)).filter((c) => !c.startsWith('limit('));
  const newCalls = await callsOf(LS_NEW);
  assert(JSON.stringify(newCalls.filter((c) => !/^(order|range)\(/.test(c))) === JSON.stringify(oldCalls), `filters changed:\n old ${oldCalls.join(' ')}\n new ${newCalls.join(' ')}`);
  // reserved still dropped; a read error → no number
  world(2500, { reserved: ['q-00001'] });
  assert((await count(LS_NEW)) === 2499, 'a PRO-reserved question is not counted');
  world(10, { fail: ['questions'] });
  assert((await count(LS_NEW)) === null, 'a read error must give null (no number shown)');
  return `${info}; bound → null after ${ranges.length} pages (last row ${LIMIT - 1}); filters identical; reserved dropped; error → null`;
});

(async () => {
  console.log('COVERAGE-PAGING (COVERAGE-MAPPINGS-PAGING): 7 reads read every row or fail loudly');
  for (const [name, fn] of results) {
    try {
      const info = await fn();
      passed++;
      console.log(`  PASS  ${name}${info ? ` — ${info}` : ''}`);
    } catch (e) {
      failed++;
      console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 1500)}`);
    }
  }
  console.log(`\nCOVERAGE-PAGING: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
