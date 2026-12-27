/**
 * GAP2-4b batch 2 — syllabus readers re-pointed to the canonical read model (+ GAP2-4c: legacy tables retired).
 *
 * Static (no network):
 *   R-01 no runtime file (app / components / services / lib / actions / middleware) reads the legacy syllabus tables
 *        exam_syllabi / exam_topics / exam_unit_mappings / exam_topic_mappings / taxonomy_aliases (comments
 *        ignored), and none imports a module of the reconciliation workbench retired in GAP2-4c
 *   R-02 the exam hub and cycle pages render ExamSyllabusSection from the candidate service, which reads ONLY
 *        fn_exam_syllabus_read_model; the legacy navigator, ExamSyllabusService, mapUnitToExam, the onboarding
 *        projection and every B-CURRICULUM-MAPPING tag are gone; the workbench pages / API routes / services and
 *        its sidebar link are gone
 *   R-03 ExamSyllabusSection is built from components/ui and has the three honest states
 * DB (couragelibrary-next, verified TLS, every write inside BEGIN … ROLLBACK — nothing persists):
 *   R-04 SSC CGL now (QB-KEY-1 round 2 amendment; was pinned to NO_SYLLABUS): the read model (anon) agrees with the
 *        DB — a PUBLISHED version ⇔ AVAILABLE with that version — and the section renders it: AVAILABLE → every
 *        paper / section title, no "Syllabus coming soon", no legacy SSC GD topic outside the read model;
 *        NO_SYLLABUS → "Syllabus coming soon" with no topics, counts or tiers
 *   R-05 a published TEST version on the inactive QA exam (rolled back) → AVAILABLE, rendered as the section / unit
 *        tree with weightage tier, the expected range only when known, and live topic counts. EXAM-QUESTION-LINK-1
 *        (159): counts are the exam's OWN questions — compared > 0 on a QA question PUBLISHED on the QA exam (rolled
 *        back); negative control: the read model re-created without the exam filter (rolled back) FAILS the comparison
 *   R-06 coverage: with the published rows as they are now → UNAVAILABLE; with the TEST version published (same
 *        PostgREST rules as the service: UNIT nodes of PUBLISHED + active versions) → AVAILABLE and the unit carries
 *        the exam derived from the mapping
 * Optional live check (a local production build):
 *   R-07 --base=http://localhost:3100 → GET /exams/ssc-cgl: the syllabus section matches the read model (same rule
 *        as R-04; scripts/smoke/_syllabus-expect.cjs) and shows no legacy SSC GD topic outside it
 * DB + PostgREST (GAP2-4c, migration 084):
 *   R-08 exam_syllabi / exam_topics / exam_unit_mappings / taxonomy_aliases exist only in schema retired with their
 *        rows; anon / authenticated have no USAGE on retired and no privilege on the tables; PostgREST answers
 *        "not found" for each table as anon and as qa-student
 * Static, also --offline (READERS-PAGING, owner 2026-12-27 — R-06 failed in dispatch 52113503919 once questions passed
 * 1,000 rows: the mock ignored .range(), so pageAll saw a full page every time and the read came back "cut short"):
 *   R-10 the mock serves only the .range(from, to) slice; the coverage read through it with 1,000 and 2,500 questions is
 *        AVAILABLE and counts every question; negative control: a range-ignoring mock FAILS the same check
 *
 * Run: node scripts/test_gap2_4b_readers.cjs [--offline] [--base=http://localhost:3100] [--local=<port>]
 * MFA-FACTOR-REMOVED-SESSION (owner 2026-12-21): staff / admin act through a real AAL2 session row (scripts/live/
 * _qa-aal2-session.cjs, rolled back with the transaction); R-05's negative control is the same staff token claiming AAL1
 * (refused while the flag is on). --local=<port>: the throwaway local copy (stand-in QA accounts; it has no schema
 * retired and no PostgREST, so R-04 / R-07 / R-08 are SKIPPED there, never counted as passed).
 */
require('./db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const { safeBegin } = require('./db/live-safety.cjs'); // LIVE-LOCK-SWEEP: the one safe BEGIN (timeouts + rollback on stop)
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const { qaTopic, publishQaQuestion, readModelCountingAllExams } = require('./live/_qa-course.cjs');
const { checkSyllabusSection, checkSyllabusFresh, syllabusSectionText } = require('./smoke/_syllabus-expect.cjs');
const ARGS = process.argv.slice(2);
const OFFLINE = ARGS.includes('--offline');
const LOCAL = (ARGS.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const AAL2 = require('./live/_qa-aal2-session.cjs');
const BASE = (ARGS.find((a) => a.startsWith('--base=')) || '').slice(7).replace(/\/$/, '');

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return originalResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return originalResolve.call(this, request, parent, isMain, options);
};
const transpile = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } });
  module._compile(out.outputText, filename);
};
require.extensions['.ts'] = transpile;
require.extensions['.tsx'] = transpile;
const MOCKS = {
  'server-only': {},
  '@/lib/supabase/server': {
    createServerSupabaseClient: async () => { throw new Error('test must pass a client'); },
    createAdminServerSupabaseClient: () => { throw new Error('test must pass a client'); },
  },
};
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(MOCKS, request)) return MOCKS[request];
  return originalLoad.call(this, request, parent, isMain);
};

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { const info = await fn(); passed++; console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`); } catch (e) { failed++; console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 2000)}`); }
}
const assert = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!['node_modules', '.next'].includes(e.name)) walk(p, acc); } else if (/\.(ts|tsx)$/.test(e.name)) acc.push(p);
  }
  return acc;
}
/** Thenable query builder mock: every chained call returns itself; awaiting yields the table's result. */
// READERS-PAGING (owner 2026-12-27): .range(from, to) is honoured like PostgREST (inclusive slice), so pageAll (pages of
// 1,000) ends on a short page instead of seeing every row on every page. R-10 proves it.
function mockClient(results, { ignoreRange = false } = {}) {
  return {
    from(table) {
      const res = results[table] || { data: [], error: null };
      let range = null;
      const b = new Proxy({}, {
        get(_, prop) {
          if (prop === 'then') {
            const out = range && Array.isArray(res.data) ? { ...res, data: res.data.slice(range[0], range[1] + 1) } : res;
            return (ok, ko) => Promise.resolve(out).then(ok, ko);
          }
          if (prop === 'range' && !ignoreRange) return (from, to) => { range = [from, to]; return b; };
          return () => b;
        },
      });
      return b;
    },
  };
}
const LEGACY = /\b(exam_syllabi|exam_topics|exam_unit_mappings|exam_topic_mappings|taxonomy_aliases)\b/;
// modules of the reconciliation workbench retired in GAP2-4c
const WORKBENCH = /@\/(services\/(exam-syllabus-resolution|exam-syllabus-reconciliation|exam-syllabus-readiness|exam-syllabus-tree-importer|operational-syllabus-reconciliation)\.service|services\/reconciliation-normalizer|types\/dynamic-syllabus-reconciliation|lib\/syllabus\/reconciliation-rows|components\/admin\/syllabus-reconciliation\/)/;
const RETIRED_TABLES = ['exam_syllabi', 'exam_topics', 'exam_unit_mappings', 'taxonomy_aliases'];

(async () => {
  console.log('GAP2-4b readers (canonical syllabus read model)');
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { ExamSyllabusSection } = require(path.join(ROOT, 'components/exams/exam-syllabus-section.tsx'));
  const render = (syllabus) => renderToStaticMarkup(React.createElement(ExamSyllabusSection, { syllabus, examTitle: 'Test Exam' }));

  // ---------------- static ----------------
  await test('R-01 no runtime reader of the legacy / retired syllabus tables; no import of a retired workbench module', async () => {
    const files = ['app', 'components', 'services', 'lib', 'actions', 'hooks'].flatMap((d) => walk(path.join(ROOT, d)));
    if (exists('middleware.ts')) files.push(path.join(ROOT, 'middleware.ts'));
    assert(files.length >= 300, `files scanned ${files.length} (min 300)`); // GATE-HYGIENE-1
    const bad = [];
    for (const f of files) {
      const rel = path.relative(ROOT, f).replace(/\\/g, '/');
      if (rel === 'types/database.ts') continue;
      stripComments(fs.readFileSync(f, 'utf8')).split('\n').forEach((l, i) => { if (LEGACY.test(l) || WORKBENCH.test(l)) bad.push(`${rel}:${i + 1}: ${l.trim().slice(0, 120)}`); });
    }
    assert(bad.length === 0, bad.join('\n        '));
    return `${files.length} files`;
  });

  await test('R-02 hub reads only the read model; legacy navigator / service / mapUnitToExam / projection / B-tags / workbench gone', async () => {
    const bad = [];
    for (const page of ['app/(site)/exams/[slug]/page.tsx', 'app/(site)/exams/[slug]/cycle/[cycleYear]/page.tsx']) {
      const s = read(page);
      if (!/<ExamSyllabusSection\b/.test(s) || !/id="syllabus"/.test(s)) bad.push(`${page}: syllabus section not rendered from ExamSyllabusSection`);
      if (/exam-syllabus-navigator|ExamSyllabusNavigator|curriculum\b/.test(stripComments(s))) bad.push(`${page}: legacy curriculum / navigator reference`);
    }
    const cand = stripComments(read('services/exam-knowledge/exam-knowledge-candidate.service.ts'));
    if (!/rpc\('fn_exam_syllabus_read_model'/.test(cand)) bad.push('candidate service does not call fn_exam_syllabus_read_model');
    if (/\.from\('(topics|subjects|questions)'\)/.test(cand)) bad.push('candidate service still derives a syllabus from tables');
    for (const gone of ['components/exams/exam-syllabus-navigator.tsx', 'services/exam-syllabus.service.ts']) if (exists(gone)) bad.push(`${gone} still exists`);
    const code = ['app', 'components', 'services', 'lib', 'actions'].flatMap((d) => walk(path.join(ROOT, d))).map((f) => [path.relative(ROOT, f).replace(/\\/g, '/'), fs.readFileSync(f, 'utf8')]);
    assert(code.length >= 300, `files scanned ${code.length} (min 300)`); // GATE-HYGIENE-1
    for (const [rel, s] of code) {
      if (/\bmapUnitToExam\b|saveSyllabusProjection|upsertExamUnitMapping/.test(s)) bad.push(`${rel}: mapUnitToExam / syllabus projection writer still present`);
      if (/B-CURRICULUM-MAPPING/.test(s)) bad.push(`${rel}: B-CURRICULUM-MAPPING tag`);
    }
    for (const gone of ['app/(site)/admin/syllabus-reconciliation', 'app/api/admin/syllabus-reconciliation', 'components/admin/syllabus-reconciliation',
      'services/exam-syllabus-tree-importer.service.ts', 'services/exam-syllabus-resolution.service.ts', 'services/operational-syllabus-reconciliation.service.ts',
      'services/exam-syllabus-reconciliation.service.ts', 'services/exam-syllabus-readiness.service.ts', 'services/reconciliation-normalizer.ts',
      'types/dynamic-syllabus-reconciliation.ts', 'lib/syllabus/reconciliation-rows.ts']) if (exists(gone)) bad.push(`${gone} still exists (GAP2-4c)`);
    if (/syllabus-reconciliation/.test(read('components/admin/admin-sidebar.tsx'))) bad.push('admin sidebar still links the workbench');
    assert(bad.length === 0, bad.join('\n        '));
  });

  await test('R-03 ExamSyllabusSection: components/ui only; NO_SYLLABUS / UNAVAILABLE / AVAILABLE states', async () => {
    const s = read('components/exams/exam-syllabus-section.tsx');
    const imports = [...s.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    assert(imports.length >= 1, 'no imports parsed from exam-syllabus-section.tsx'); // GATE-HYGIENE-1
    // SYLLABUS-UI-1: + the shared syllabus browser (client UI only: no data or service import)
    // TEST-CONTENT-155: + next/link and the pure Current Affairs row helper (label + href from a count; no data access)
    const foreign = imports.filter((i) => !/^@\/components\/ui\/|^@\/components\/syllabus\/syllabus-browser$|^@\/lib\/format$|^@\/types\/syllabus$|^lucide-react$|^next\/link$|^@\/lib\/learning\/current-affairs-row$/.test(i));
    assert(foreign.length === 0, `unexpected imports: ${foreign}`);
    const none = render({ state: 'NO_SYLLABUS', exam_id: 'x', version: null, nodes: [], totals: null });
    assert(/Syllabus coming soon/.test(none) && !/<li/.test(none), 'NO_SYLLABUS must show only the coming-soon state');
    const un = render({ state: 'UNAVAILABLE' });
    assert(/could not be loaded/.test(un) && !/<li/.test(un), 'UNAVAILABLE must show only the notice');
  });

  // READERS-PAGING: the coverage read (the one R-06 makes) through the mock with more questions than one 1,000-row page
  await test('R-10 the mock honours .range(): coverage read with 1,000 and 2,500 questions is AVAILABLE and counts every question; a range-ignoring mock fails', async () => {
    const { CurriculumCoverageService } = require(path.join(ROOT, 'services/curriculum-coverage.service.ts'));
    const tables = (n) => ({
      exams: { data: [], error: null },
      subjects: { data: [{ id: 's-1', name: 'R-10 subject', slug: 'r-10-subject', display_order: 1 }], error: null },
      topics: { data: [{ id: 't-1', subject_id: 's-1', name: 'R-10 topic', slug: 'r-10-topic', display_order: 1 }], error: null },
      learning_units: { data: [{ id: 'u-1', topic_id: 't-1', subtopic_id: null, title: 'R-10 unit', slug: 'r-10-unit', unit_type: 'CONCEPT_LESSON', display_order: 1, is_active: true }], error: null },
      learning_documents: { data: [], error: null },
      document_versions: { data: [], error: null },
      questions: { data: Array.from({ length: n }, (_, i) => ({ id: `q-${String(i).padStart(5, '0')}`, canonical_topic_id: 't-1', status: 'published' })), error: null },
      exam_syllabus_canonical_mappings: { data: [{ topic_id: 't-1', node: { weightage_tier: 'CORE', required_cognitive_depth: null, is_mandatory: true, version: { exam_id: 'e-1', exam: { id: 'e-1', title: 'R-10 exam' } } } }], error: null },
    });
    const readsAll = async (n, opts) => {
      const m = await CurriculumCoverageService.getCurriculumCoverageMatrix(mockClient(tables(n), opts));
      const total = m.overall && m.overall.totalLinkedQuestions;
      return { ok: m.status === 'AVAILABLE' && total === n, detail: `${n} → ${m.status}${m.unavailableReason ? ` (${m.unavailableReason})` : ''}, ${total} counted` };
    };
    const good = [await readsAll(1000), await readsAll(2500)];
    const bad = good.filter((r) => !r.ok).map((r) => r.detail);
    assert(bad.length === 0, `coverage read through the mock: ${bad.join('; ')}`);
    // negative control: the old range-ignoring mock must FAIL the same check (every page full → 20 pages → cut short)
    const ctl = await readsAll(1000, { ignoreRange: true });
    assert(!ctl.ok, `negative control did not fail: range-ignoring mock gave ${ctl.detail}`);
    return `${good.map((r) => r.detail).join('; ')}; control (range ignored): ${ctl.detail} → FAILS`;
  });

  if (OFFLINE) {
    console.log('  SKIP  R-04 … R-08 (--offline)');
    return finish();
  }

  // ---------------- DB ----------------
  const { Client } = require('pg');
  const { dbTarget } = require('./db/_db-env.cjs');
  if (LOCAL && !/^\d{4,5}$/.test(LOCAL)) throw new Error('--local=<port>');
  const c = new Client(LOCAL ? require('./live/_local-throwaway.cjs').localTarget(LOCAL).pg : { ...dbTarget().pg, port: 6543 });
  c.on('error', () => {});
  await c.connect();
  const q = async (sql, p) => (await c.query(sql, p)).rows;
  const one = async (sql, p) => (await q(sql, p))[0];
  let CLAIMS = {};
  const aal2T = AAL2.tracker();
  const rpc = async (who, fnName, args) => {
    await c.query(`SET LOCAL ROLE ${who === 'anon' ? 'anon' : 'authenticated'}`);
    await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(CLAIMS[who] || {})]);
    const ph = args.map((_, i) => `$${i + 1}`).join(', ');
    try {
      return (await one(`SELECT public.${fnName}(${ph}) AS r`, args)).r;
    } finally {
      await c.query('RESET ROLE');
    }
  };
  const tx = async (mode, fn) => {
    await safeBegin(c, { readOnly: /READ ONLY/.test(mode) });
    try {
      await aal2T.begin(c, Object.values(CLAIMS)); // READ WRITE: live AAL2 session rows (READ ONLY: none, no team call)
      return await fn();
    } finally {
      await c.query('ROLLBACK').catch(() => {});
    }
  };
  // same rules as PUBLISHED_TOPIC_MAPPINGS_SELECT + filters in services/curriculum-coverage.service.ts
  // CA-2 (116): the coverage reader keys mappings by their topic roll-up (topic_id), as the service selects it
  const publishedMappingRows = () => q(`SELECT m.topic_id::text AS topic_id,
        json_build_object('weightage_tier', n.weightage_tier, 'required_cognitive_depth', n.required_cognitive_depth, 'is_mandatory', n.is_mandatory,
          'version', json_build_object('exam_id', v.exam_id, 'exam', (SELECT json_build_object('id', e.id, 'title', e.title) FROM public.exams e WHERE e.id = v.exam_id))) AS node
      FROM public.exam_syllabus_canonical_mappings m
      JOIN public.exam_syllabus_nodes n ON n.id = m.syllabus_node_id AND n.node_kind = 'UNIT'
      JOIN public.exam_syllabus_versions v ON v.id = n.syllabus_version_id AND v.status = 'PUBLISHED' AND v.is_active`);
  const coverageTables = async () => ({
    exams: { data: await q(`SELECT id::text, title, slug FROM public.exams WHERE is_active`), error: null },
    subjects: { data: await q(`SELECT id::text, name, slug, display_order FROM public.subjects ORDER BY display_order`), error: null },
    topics: { data: await q(`SELECT id::text, subject_id::text, name, slug, display_order FROM public.topics ORDER BY display_order`), error: null },
    learning_units: { data: await q(`SELECT id::text, topic_id::text, subtopic_id::text, title, slug, unit_type, display_order, is_active FROM public.learning_units ORDER BY display_order`), error: null },
    learning_documents: { data: await q(`SELECT id::text, learning_unit_id::text, canonical_slug, document_type, status, updated_at FROM public.learning_documents`), error: null },
    document_versions: { data: await q(`SELECT id::text, document_id::text, version_number, review_status, author_type, is_published, updated_at FROM public.document_versions`), error: null },
    questions: { data: await q(`SELECT id::text, canonical_topic_id::text, status FROM public.questions`), error: null },
    exam_syllabus_canonical_mappings: { data: await publishedMappingRows(), error: null },
  });

  try {
    const fx = await tx('READ ONLY', async () => ({
      ids: Object.fromEntries((await q(`SELECT email, id FROM auth.users WHERE email IN ('qa-staff@courage-library.test','qa-admin@courage-library.test')`)).map((r) => [r.email, r.id])),
      exams: Object.fromEntries((await q(`SELECT slug, id, is_active FROM public.exams WHERE slug IN ('ssc-cgl','qa-syllabus-test')`)).map((r) => [r.slug, r])),
      // GAP2-4c: the legacy SSC GD topics now live in schema retired (owner connection only)
      gdTopics: LOCAL ? [] : (await q(`SELECT DISTINCT t.name FROM retired.exam_topics et JOIN public.canonical_taxonomy_nodes t ON t.id = et.topic_id`)).map((r) => r.name),
      // LIVE-REAL-ROW-WRITES (owner 2026-12-10): no real topic any more (was: the top-2 topics by published questions —
      // the owner deletes every question). R-05 builds two QA_FIXTURE topics under the QA lesson topic's subject instead.
      qaLesson: await one(`SELECT u.topic_id::text topic_id FROM public.learning_documents d JOIN public.learning_units u ON u.id = d.learning_unit_id
                            WHERE d.canonical_slug = 'qa-number-system-concept-lesson'`),
    }));
    assert(fx.ids['qa-staff@courage-library.test'] && fx.ids['qa-admin@courage-library.test'], 'QA staff / admin identities missing');
    assert(fx.exams['ssc-cgl'] && fx.exams['qa-syllabus-test'], 'ssc-cgl or the QA test exam (migration 081) missing');
    assert(fx.exams['qa-syllabus-test'].is_active === false, 'the QA test exam must stay inactive');
    assert(fx.qaLesson, 'the QA lesson topic (qa-number-system-concept-lesson) is missing');
    // GATE-HYGIENE-1: R-04 / R-07 legacy-topic leak checks iterate gdTopics — an empty set would pass vacuously
    if (!LOCAL) assert(fx.gdTopics.length >= 1, 'no legacy SSC GD topic names resolved from retired.exam_topics');
    fx.topic = null; // R-05's QA fixture topics (R-06 reads the coverage snapshot R-05 took inside its transaction)
    fx.topic2 = null;
    CLAIMS = {
      staff: { sub: fx.ids['qa-staff@courage-library.test'], role: 'authenticated', email: 'qa-staff@courage-library.test', app_metadata: { role: 'staff' } },
      admin: { sub: fx.ids['qa-admin@courage-library.test'], role: 'authenticated', email: 'qa-admin@courage-library.test', app_metadata: { role: 'admin' } },
    };
    const FLAG = await AAL2.flagOn(c);
    const aal2Before = await AAL2.snapshot(c);
    const skipLocal = (name) => console.log(`  SKIP  ${name} — needs the project database (schema retired / PostgREST); not counted`);

    // QB-KEY-1 round 2 (audited amendment; was: pinned NO_SYLLABUS + "Syllabus coming soon"): the read model must agree
    // with the DB (a PUBLISHED version ⇔ AVAILABLE with that version) and the section must render what it says.
    if (LOCAL) skipLocal('R-04 SSC CGL now (legacy SSC GD topics)');
    else await test('R-04 SSC CGL now: read model (anon) agrees with the DB (PUBLISHED ⇔ AVAILABLE) and the section renders it', async () =>
      tx('READ ONLY', async () => {
        // GATE-SCOPE-SWEEP: several tiers may be PUBLISHED — expect the version the read model's documented order picks
        const published = (await q(`SELECT id::text FROM public.exam_syllabus_versions WHERE exam_id = $1 AND status = 'PUBLISHED' AND is_active
            ORDER BY (exam_cycle_id IS NULL) DESC, (tier IS NULL) DESC, tier, published_at DESC`, [fx.exams['ssc-cgl'].id])).map((r) => r.id);
        const rm = await rpc('anon', 'fn_exam_syllabus_read_model', [fx.exams['ssc-cgl'].id, null]);
        const html = render(rm);
        const sy = checkSyllabusSection(`<section id="syllabus">${html}</section>`, rm);
        if (published.length) {
          assert(rm.state === 'AVAILABLE' && rm.version && rm.version.id === published[0] && rm.nodes.length > 0, `CGL read model ${rm.state} vs ${published.length} PUBLISHED`);
          assert(sy.ok, sy.detail);
          // nothing beyond the read model: a legacy SSC GD topic name may appear only as a topic of the read model
          const modelTopics = new Set(rm.nodes.flatMap((n) => (n.topics || []).map((t) => t.name)));
          for (const t of fx.gdTopics) assert(!html.includes(t) || modelTopics.has(t), `legacy SSC GD topic rendered outside the read model: ${t}`);
          return sy.detail;
        }
        assert(rm.state === 'NO_SYLLABUS' && rm.nodes.length === 0, `CGL read model: ${rm.state} (no PUBLISHED version)`);
        assert(sy.ok, sy.detail);
        assert(!/practice question|lesson|High yield|Core|questions expected/i.test(html.replace(/We are preparing[^<]*/, '')), 'fabricated syllabus content rendered');
        for (const t of fx.gdTopics) assert(!html.includes(t), `legacy SSC GD topic rendered: ${t}`);
        return 'NO_SYLLABUS';
      }));

    let published = null;
    await test('R-05 published TEST version (QA exam, rolled back) → AVAILABLE tree: tier, expected range only when known, live counts', async () =>
      tx('READ WRITE', async () => {
        const exam = fx.exams['qa-syllabus-test'].id;
        // LIVE-REAL-ROW-WRITES: the two mapped topics are the transaction's own QA_FIXTURE topics (rolled back)
        const fixtureTopic = async (k, name) => ({ id: String(await qaTopic(q, fx.qaLesson.topic_id, `gap2-4b-fixture-topic-${k}`, name)), name });
        fx.topic = await fixtureTopic(1, 'GAP2-4b fixture topic one');
        fx.topic2 = await fixtureTopic(2, 'GAP2-4b fixture topic two');
        // the negative control: the same staff token (same live session) claiming AAL1 — always undone
        const a1 = await (async () => {
          await c.query('SAVEPOINT a1');
          try {
            await c.query('SET LOCAL ROLE authenticated');
            await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(AAL2.aal1Of(CLAIMS.staff))]);
            await c.query('SELECT public.fn_syllabus_create_draft($1, null, null, null)', [exam]);
            return 'OK';
          } catch (e) { return e.code; } finally { await c.query('ROLLBACK TO SAVEPOINT a1'); await c.query('RESET ROLE'); }
        })();
        assert(a1 === (FLAG ? '42501' : 'OK'), `AAL1 control: staff draft at AAL1 → ${a1} (flag ${FLAG ? 'on: must be 42501' : 'off: must succeed'})`);
        const d = await rpc('staff', 'fn_syllabus_create_draft', [exam, null, null, null]);
        const sec = (await rpc('staff', 'fn_syllabus_upsert_node', [d.version_id, { kind: 'SECTION', title: 'GAP2-4b Section', weightage_tier: 'HIGH_YIELD' }])).node_id;
        const u1 = (await rpc('staff', 'fn_syllabus_upsert_node', [d.version_id, { kind: 'UNIT', title: 'GAP2-4b Unit known', parent_id: sec, weightage_tier: 'CORE', expected_questions_min: 3, expected_questions_max: 5 }])).node_id;
        const u2 = (await rpc('staff', 'fn_syllabus_upsert_node', [d.version_id, { kind: 'UNIT', title: 'GAP2-4b Unit unknown', parent_id: sec }])).node_id;
        await rpc('staff', 'fn_syllabus_set_unit_mappings', [u1, [fx.topic.id], null]);
        // EXAM-QUESTION-LINK-1 (159): the unknown unit also maps a QA fixture topic (rolled back) with one question
        // PUBLISHED on the QA exam (official path) → a compared count > 0. LIVE-REAL-ROW-WRITES: the other-exam question of
        // the negative control is the gate's own too (was: fx.topic's real questions) — one QA fixture question PUBLISHED on
        // SSC CGL on the fixture topic fx.topic (a QA_FIXTURE topic may hold any exam's question, 158): own ≠ all by construction
        const QT = await qaTopic(q, fx.topic.id, 'gap2-4b-qa-topic', 'GAP2-4b QA topic');
        await publishQaQuestion(q, QT, CLAIMS.admin.sub, 'GAP2-4b');
        await publishQaQuestion(q, fx.topic.id, CLAIMS.admin.sub, 'GAP2-4b other-exam', { examId: fx.exams['ssc-cgl'].id });
        await rpc('staff', 'fn_syllabus_set_unit_mappings', [u2, [fx.topic2.id, QT], null]);
        const pubRes = await rpc('admin', 'fn_syllabus_publish', [d.version_id]);
        assert(pubRes && pubRes.success === true, `publish refused: ${JSON.stringify(pubRes).slice(0, 600)}`);
        const rm = await rpc('anon', 'fn_exam_syllabus_read_model', [exam, null]);
        assert(rm.state === 'AVAILABLE' && rm.version.id === d.version_id, `state ${rm.state}`);
        const html = render(rm);
        const own = `SELECT count(*)::int n FROM public.questions x WHERE x.canonical_topic_id = $1 AND x.status = 'published' AND x.exam_id = $2`;
        const indep = { qn: (await one(own, [fx.topic.id, exam])).n, qt: (await one(own, [QT, exam])).n,
          all: (await one(`SELECT count(*)::int n FROM public.questions x WHERE x.canonical_topic_id = $1 AND x.status = 'published'`, [fx.topic.id])).n };
        const bad = [];
        const rmTopics = rm.nodes.flatMap((n) => n.topics || []);
        const rmQ = (id) => (rmTopics.find((t) => t.topic_id === id) || {}).published_questions;
        if (indep.qt !== 1 || rmQ(QT) !== 1) bad.push(`compared count must be > 0: QA topic rm q${rmQ(QT)} vs ${indep.qt}`);
        if (rmQ(fx.topic.id) !== indep.qn) bad.push(`${fx.topic.name}: rm q${rmQ(fx.topic.id)} vs own ${indep.qn}`);
        if (indep.all <= indep.qn) bad.push(`negative control void: ${fx.topic.name} has no published question of another exam`);
        // the fixture exactly: fx.topic holds 0 QA-exam questions and the 1 SSC CGL fixture question
        if (indep.qn !== 0 || indep.all !== 1) bad.push(`fixture question counts on ${fx.topic.name}: own ${indep.qn} (want 0), all ${indep.all} (want 1)`);
        if (!html.includes('1 practice question')) bad.push('QA topic count "1 practice question" not rendered');
        for (const s of ['GAP2-4b Section', 'GAP2-4b Unit known', 'GAP2-4b Unit unknown', fx.topic.name, 'High yield', 'Core', '3–5 questions expected']) if (!html.includes(s)) bad.push(`missing "${s}"`);
        const expectQ = indep.qn > 0 ? `${indep.qn.toLocaleString('en-IN')} practice question` : 'Questions coming soon';
        if (!html.includes(expectQ)) bad.push(`question count "${expectQ}" not rendered`);
        // the unknown unit shows no range at all (never "0 questions")
        // SYLLABUS-UI-1: the topic row (in the topic list — the rail lists the name too)
        const list = html.slice(html.indexOf('data-topic-list'));
        const unknownLi = list.slice(list.indexOf('GAP2-4b Unit unknown'), list.indexOf('</li>', list.indexOf('GAP2-4b Unit unknown')));
        if (/questions expected|0 questions/.test(unknownLi)) bad.push('unknown range rendered as a value');
        // SYLLABUS-UI-1: topics are collapsible rows (buttons with aria-expanded), every body in the server HTML
        if (!/data-syllabus-browser/.test(html) || !/aria-expanded="false"/.test(html) || !/data-topic-body/.test(html)) bad.push('section is not the collapsible syllabus browser');
        assert(bad.length === 0, bad.join('\n        '));
        // a learning unit on the mapped topic (rolled back) so the coverage matrix has a unit to attach the exam to
        await q(`INSERT INTO public.learning_units (topic_id, title, slug, unit_type, estimated_minutes, display_order, is_active)
                 VALUES ($1, 'GAP2-4b test unit', 'gap2-4b-test-unit', 'CONCEPT_LESSON', 10, 999, true)`, [fx.topic.id]);
        published = { cov: await coverageTables() };
        // negative control (same rolled-back transaction): a read model that counted every exam FAILS this comparison
        await readModelCountingAllExams(q);
        const rmAll = await rpc('anon', 'fn_exam_syllabus_read_model', [exam, null]);
        const allQ = (rmAll.nodes.flatMap((n) => n.topics || []).find((t) => t.topic_id === fx.topic.id) || {}).published_questions;
        assert(allQ === indep.all && allQ !== indep.qn, `negative control did not fail: all-exams read model q${allQ}, own ${indep.qn}`);
        return `units 2, topic q=${indep.qn} (QA exam's own), QA topic q=${indep.qt}; negative control: all-exams read model q=${allQ} ≠ ${indep.qn} → FAILS; staff at AAL1 ${FLAG ? 'refused (flag on)' : 'allowed (flag off)'}`;
      }));

    await test('R-06 coverage: UNAVAILABLE with nothing published; AVAILABLE + derived exam with the TEST version published', async () => {
      const { CurriculumCoverageService } = require(path.join(ROOT, 'services/curriculum-coverage.service.ts'));
      const now = await tx('READ ONLY', coverageTables);
      const realPublished = now.exam_syllabus_canonical_mappings.data.length;
      const m0 = await CurriculumCoverageService.getCurriculumCoverageMatrix(mockClient(now));
      if (realPublished === 0) {
        assert(m0.status === 'UNAVAILABLE' && /no published syllabus/.test(m0.unavailableReason), `nothing published but ${m0.status}`);
        assert(m0.subjects.length === 0 && Object.values(m0.overall).every((v) => v === 0), 'figures without a published syllabus');
      }
      assert(published, 'R-05 did not capture the published state');
      const m1 = await CurriculumCoverageService.getCurriculumCoverageMatrix(mockClient(published.cov));
      assert(m1.status === 'AVAILABLE', `with a published version: ${m1.status} ${m1.unavailableReason || ''}`);
      const units = m1.subjects.flatMap((s) => s.topics).filter((t) => t.topicId === fx.topic.id || t.id === fx.topic.id).flatMap((t) => t.units);
      assert(units.length > 0, 'the mapped topic has no units in the matrix');
      const qa = fx.exams['qa-syllabus-test'].id;
      assert(units.every((u) => u.mappedExams.some((e) => e.examId === qa)), 'unit does not carry the exam derived from the published mapping');
      const others = m1.subjects.flatMap((s) => s.topics).filter((t) => ![fx.topic.id, fx.topic2.id].includes(t.topicId || t.id)).flatMap((t) => t.units);
      assert(!others.some((u) => u.mappedExams.some((e) => e.examId === qa)), 'exam attached to an unmapped topic');
      return `now ${m0.status} (${realPublished} published mappings); with TEST version AVAILABLE, ${units.length} unit(s) derived`;
    });

    if (LOCAL) skipLocal('R-08 legacy tables in schema retired; PostgREST');
    else await test('R-08 legacy tables only in schema retired (rows kept, no anon / authenticated access); PostgREST "not found" as anon and qa-student', async () => {
      const cat = await tx('READ ONLY', async () => ({
        where: await q(`SELECT c.relname, n.nspname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'r' AND c.relname = ANY($1)`, [RETIRED_TABLES]),
        counts: (await q(`SELECT (SELECT count(*)::int FROM retired.exam_syllabi) exam_syllabi, (SELECT count(*)::int FROM retired.exam_topics) exam_topics,
                                 (SELECT count(*)::int FROM retired.exam_unit_mappings) exam_unit_mappings, (SELECT count(*)::int FROM retired.taxonomy_aliases) taxonomy_aliases`))[0],
        usage: (await q(`SELECT has_schema_privilege('anon', 'retired', 'USAGE') a, has_schema_privilege('authenticated', 'retired', 'USAGE') u`))[0],
        privs: await q(`SELECT c.relname, r.rolname FROM pg_class c CROSS JOIN (VALUES ('anon'), ('authenticated')) r(rolname)
                         WHERE c.relnamespace = 'retired'::regnamespace AND c.relname = ANY($1)
                           AND (has_table_privilege(r.rolname, c.oid, 'SELECT') OR has_table_privilege(r.rolname, c.oid, 'INSERT')
                                OR has_table_privilege(r.rolname, c.oid, 'UPDATE') OR has_table_privilege(r.rolname, c.oid, 'DELETE'))`, [RETIRED_TABLES]),
      }));
      const bad = [];
      for (const t of RETIRED_TABLES) {
        const at = cat.where.filter((w) => w.relname === t).map((w) => w.nspname);
        if (JSON.stringify(at) !== JSON.stringify(['retired'])) bad.push(`${t} lives in ${at.join(',') || 'nowhere'}`);
      }
      if (JSON.stringify(cat.counts) !== JSON.stringify({ exam_syllabi: 1, exam_topics: 18, exam_unit_mappings: 0, taxonomy_aliases: 0 })) bad.push(`row counts ${JSON.stringify(cat.counts)}`);
      if (cat.usage.a || cat.usage.u) bad.push('anon / authenticated have USAGE on retired');
      if (cat.privs.length) bad.push(`privileges remain: ${cat.privs.map((p) => p.relname + ':' + p.rolname).join(', ')}`);
      // PostgREST: the tables are not exposed (public schema only) — as anon and as the permanent QA student
      const { readEnv } = require('./db/_db-env.cjs');
      const env = readEnv();
      const url = env('NEXT_PUBLIC_SUPABASE_URL');
      const anon = env('NEXT_PUBLIC_SUPABASE_ANON_KEY');
      // CI-FIX-1 (#74): CAPTCHA-safe QA session (magic-link token minted server-side; no password sign-in)
      const { qaAccessToken } = require('./live/qa-session.cjs');
      const student = await qaAccessToken('qa-student@courage-library.test').catch((e) => assert(false, `qa-student session failed (${e.code || e.name})`));
      const seen = [];
      for (const t of RETIRED_TABLES) {
        for (const [who, bearer] of [['anon', anon], ['student', student]]) {
          let res = null;
          for (let i = 1; i <= 3 && !res; i++) res = await fetch(`${url}/rest/v1/${t}?select=*&limit=1`, { headers: { apikey: anon, Authorization: `Bearer ${bearer}` } }).catch(() => null);
          assert(res, `${t}:${who} request failed`);
          const body = await res.json().catch(() => null);
          const code = body && !Array.isArray(body) ? body.code : null;
          // 404 + PGRST205 = relation not in the exposed schema cache; 401/403/42501 = permission error
          const ok = res.status === 404 || res.status === 401 || res.status === 403 || code === 'PGRST205' || code === '42501';
          if (!ok) bad.push(`${t}:${who} → ${res.status}${Array.isArray(body) ? ' rows ' + body.length : ' ' + code}`);
          seen.push(`${res.status}${code ? '/' + code : ''}`);
        }
      }
      assert(bad.length === 0, bad.join('\n        '));
      return `retired only; rows 1/18/0/0; REST ${[...new Set(seen)].join(', ')} (anon + student × ${RETIRED_TABLES.length})`;
    });

    if (BASE && !LOCAL) {
      // QB-KEY-1 round 2 (audited amendment; was: pinned "Syllabus coming soon")
      await test(`R-07 ${BASE}/exams/ssc-cgl syllabus section matches the read model; no legacy SSC GD topic outside it`, async () => {
        let html = '';
        let rm = null;
        const sy = await checkSyllabusFresh(async () => {
          const res = await fetch(`${BASE}/exams/ssc-cgl`, { redirect: 'manual' });
          assert(res.status === 200, `status ${res.status}`);
          html = await res.text();
          rm = await tx('READ ONLY', () => rpc('anon', 'fn_exam_syllabus_read_model', [fx.exams['ssc-cgl'].id, null]));
          return { html, rm };
        });
        assert(sy.ok, sy.detail);
        const sec = syllabusSectionText(html);
        const modelTopics = new Set((rm.nodes || []).flatMap((n) => (n.topics || []).map((t) => t.name)));
        for (const t of fx.gdTopics) assert(!sec.includes(t) || modelTopics.has(t), `legacy topic in the syllabus section outside the read model: ${t}`);
        return sy.detail;
      });
    }
    await test('AAL2-FIXTURE after the run: no fixture session / factor row left; the QA factor count unchanged', async () => {
      const aal2Left = await AAL2.afterRun(c, aal2Before, aal2T, { exact: Boolean(LOCAL) });
      assert(!aal2Left, aal2Left);
      return `${aal2T.sessions.length} session row(s) made and rolled back; flag ${FLAG ? 'on' : 'off'}`;
    });
  } finally {
    await c.end().catch(() => {});
  }
  finish();
})().catch((e) => { console.error('FATAL', e && e.message); process.exit(1); });

function finish() {
  console.log(`\nGAP2-4b readers: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
}
