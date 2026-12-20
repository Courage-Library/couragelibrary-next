#!/usr/bin/env node
/**
 * BULK-IMPORTER-2 (decision #157; owner answers 15 Dec 2026) — offline gate. No network, no DB, no build.
 * Each rule runs on the real source AND on a broken copy (negative control: the rule must fire).
 *   B-01 route: the SAME address (/admin/questions/add/bulk), staff guard first, no Add questions shell / title / tabs;
 *        h1 "Bulk importer"; Add questions keeps 2 sub-tabs + a quiet "Bulk import" link; old addresses still redirect;
 *        the top-bar path is Content / Questions / Add questions / Bulk importer (the REAL nav); no section tabs above it
 *   B-02 mechanism: handleGeneratePrompt / CopyPrompt / FilesUpload / ValidateCsv byte-identical to main; handleImportTo-
 *        Database = its main body + exactly ONE line (the confirmed subtopic, owner #4 b); the studio calls the import
 *        action exactly twice: the unchanged commit (inside handleImportToDatabase) and one "dry-run" (the check). The
 *        REAL importer + resolver: a subtopic of the row's topic is accepted, one of ANOTHER topic and an unknown one are
 *        rejected by the server (the browser cannot widen what the import accepts)
 *   B-03 the new data is read-only: lib/admin/bulk-import-reads.ts and the page's actions file select only (no insert /
 *        update / delete / upsert / rpc / revalidate); every action guards first (staff allowed — reading only); the
 *        Review batch filter uses only the existing listReviewQueue({ batchId })
 *   B-04 duplicate labels = the REAL Gate 5's messages: exact and near ≥ 0.85 duplicates of the bank → "Already in bank",
 *        a copy inside the CSV → "Repeated", near 0.70–0.85 → a warning that still imports (owner #3), the REAL resolver's
 *        "topic not found" → To fix + topic ✗. The action's "Row N: …" format is pinned so the parse cannot drift
 *   B-05 owner #2: ALL rows go to the import — parsedRows is never narrowed (the subtopic overlay maps rows 1:1); the
 *        check sends the import's own 20-row slices and the same 15 fields, so "will be skipped" = the dry-run's rejected
 *        rows, the same rows Gate 5 / the checks reject at import; "Import N as drafts" + "M will be skipped by checks"
 *   B-06 Pick edits the CSV text in the browser only (no server call; nothing writes the master tree); the CSV writer
 *        round-trips through the REAL parser (quotes, commas, new lines, JSON options); withRow changes one cell
 *   B-07 answer spread + explanations: right numbers; warnings only (never in the import button's disabled rule)
 *   B-08 recent imports: grouping (same person, exam, section ≤ 10 min), approved = APPROVED + PUBLISHED, no person id
 *        reaches the browser, "Mine"; Review's ?batch= takes ≤ 50 well-formed ids only
 *   B-09 layout + views: desktop fixed height with inner scrolling (table, prompt, images), phone normal scrolling; one
 *        primary per view (Import N in the check view, Review this batch in the done view); sentence-case labels
 *   B-10 the Images step is byte-pinned to main (CF-IMAGES-HEALTH owns upload code); the preview drawer unchanged
 * Run: node scripts/test_bulk_importer2.cjs
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/(^|[^:"'`])\/\/.*$/gm, '$1');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const note = await fn();
    passed++;
    console.log(`  PASS  ${name}${note ? ` — ${note}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${e && e.message ? e.message : e}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m);
};
const fires = async (rule, label) => {
  let threw = false;
  try {
    await rule();
  } catch {
    threw = true;
  }
  assert(threw, `negative control did not fire: ${label}`);
};
const swap = (s, a, b) => {
  if (!s.includes(a)) {
    const e = new Error(`negative control setup: "${a.slice(0, 60)}" not in the source`);
    throw e;
  }
  return s.replace(a, b);
};
function body(src, name) {
  const i = src.indexOf(name);
  if (i < 0) return null;
  const open = src.indexOf('{', src.indexOf(')', i));
  let d = 0;
  for (let k = open; k < src.length; k++) {
    if (src[k] === '{') d++;
    else if (src[k] === '}' && --d === 0) return src.slice(i, k + 1);
  }
  return null;
}
function loader(stubs = {}, overrides = {}) {
  const cache = new Map();
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const file = path.join(ROOT, rel);
    const src = overrides[rel] ?? read(rel);
    const js = ts.transpileModule(src, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    const m = new Module(file, module);
    cache.set(rel, m);
    m.filename = file;
    m.paths = Module._nodeModulePaths(path.dirname(file));
    m.require = (id) => {
      if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
      let t = null;
      if (id.startsWith('@/')) t = id.slice(2);
      else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
      if (t !== null) {
        const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
        if (!cand) throw new Error(`unresolved ${id}`);
        return load(cand);
      }
      return require(id);
    };
    m._compile(js, file);
    return m.exports;
  };
  return load;
}

const F = {
  page: 'app/(site)/admin/questions/add/bulk/page.tsx',
  actions: 'app/(site)/admin/questions/add/bulk/actions.ts',
  studio: 'components/admin/admin-bulk-import-studio.tsx',
  reads: 'lib/admin/bulk-import-reads.ts',
  check: 'lib/admin/bulk-check.ts',
  ui: 'components/admin/questions/question-ui.tsx',
  nav: 'lib/admin/nav.ts',
  redirects: 'lib/admin/nav-redirects.ts',
  bar: 'components/admin/admin-section-bar.tsx',
  reviewPage: 'app/(site)/admin/questions/review/page.tsx',
  reviewQueue: 'components/admin/questions/review-queue.tsx',
  adminActions: 'app/(site)/admin/actions.ts',
};
const STAFF_B2 = require('./lib/rbac-access-fixture.cjs').readPresets(ROOT).presets.staff.permissions; // RBAC-FIX R-A
const SRC = Object.fromEntries(Object.entries(F).map(([k, v]) => [k, read(v)]));

// --------------------------------------------------------------------------------------------------------- B-01 route
function ruleRoute(s, navOverride) {
  const page = code(s.page);
  // RBAC-FIX R-A: the staff guard names questions.add, a key the Staff preset holds (was allowStaff: true)
  assert(STAFF_B2.includes('questions.add'), 'questions.add is in the Staff preset');
  assert(/^\s*const ctx = await requireAdminPage\(\{ permission: "questions\.add", path: "\/admin\/questions\/add\/bulk" \}\);/m.test(page) && page.indexOf('requireAdminPage(') < page.indexOf('getAdminCategories('), 'bulk page: the staff guard is not first');
  assert(!/AddQuestionsShell|AddQuestionsTabs|Add questions/.test(page), 'bulk page: the Add questions shell / title / tabs are back');
  assert(/<StudioPageHeader\s+title="Bulk importer"/.test(code(s.studio)), 'the h1 is not "Bulk importer"');
  const ui = code(s.ui);
  const tabs = [...ui.slice(ui.indexOf('export const ADD_TABS'), ui.indexOf('] as const;')).matchAll(/href: "([^"]+)"/g)].map((m) => m[1]);
  assert(tabs.join() === '/admin/questions/add,/admin/questions/add/generate', `Add questions sub-tabs: ${tabs.join()}`);
  assert(/<Link href=\{BULK_IMPORTER_HREF\} className=\{cn\(chipClass\(false\), "sm:ml-auto"\)\} data-add-bulk-link="">\s*Bulk import →\s*<\/Link>/.test(ui) && /export const BULK_IMPORTER_HREF = "\/admin\/questions\/add\/bulk";/.test(ui), 'the quiet "Bulk import" link on Add questions');
  const r = code(s.redirects);
  for (const from of ['/admin/bulk-import', '/admin/questions/import']) assert(r.includes(`{ from: "${from}", to: "/admin/questions/add/bulk" }`), `old address ${from} no longer redirects`);
  const NAV = loader({}, navOverride ? { [F.nav]: navOverride } : {})(F.nav);
  const p = NAV.breadcrumbs('/admin/questions/add/bulk', NAV.ADMIN_NAV).map((c) => c.label);
  assert(p.join(' / ') === 'Content / Questions / Add questions / Bulk importer', `path: ${p.join(' / ')}`);
  assert(/if \(a\.tab\?\.pages\?\.some\(\(p\) => pathname === p\.href \|\| pathname\.startsWith\(p\.href \+ "\/"\)\)\) return null;/.test(code(s.bar)), 'section tabs shown above the Bulk importer');
}

// ----------------------------------------------------------------------------------------------------- B-02 mechanism
const PIN_BULK_FNS = {
  'function handleGeneratePrompt': '9d1a69b6b050efcc',
  'function handleCopyPrompt': 'cedb24604fd8d628',
  'async function handleFilesUpload': 'fe4fca9a79be25b0', // CF-IMAGES-HEALTH's upload (main 78155566), unchanged here
  'function handleValidateCsv': 'c34e847a68eebd48',
  'async function handleImportToDatabase': '20df203f2fc7dc00',
};
const SUBTOPIC_LINE = '\n        ...(r.confirmed_subtopic_id ? { subtopic: r.confirmed_subtopic_id } : {}),';
function ruleMechanism(studio) {
  for (const [fn, want] of Object.entries(PIN_BULK_FNS)) {
    let b = body(studio, fn);
    assert(b, `${fn} missing`);
    if (fn === 'async function handleImportToDatabase') {
      // IMPORTER-POLISH-B (owner, 2026-12-17): the two approved lines (optional columns, AI mark) are taken out before the hash
      b = require('./image-slots-prompt.cjs').importBefore(b);
      assert(b.split(SUBTOPIC_LINE).length === 2, 'handleImportToDatabase: not exactly one subtopic line');
      assert(b.indexOf(SUBTOPIC_LINE) === b.indexOf('        language: r.language,') + '        language: r.language,'.length, 'handleImportToDatabase: the subtopic line is not right after language');
      b = b.replace(SUBTOPIC_LINE, '');
    }
    // IMAGE-SLOTS (owner, 16 Dec 2026): the 13 approved prompt pieces are put back before the hash (scripts/image-slots-prompt.cjs); the pin is the old one
    if (fn === 'function handleGeneratePrompt') b = require('./image-slots-prompt.cjs').promptBefore(b);
    if (fn === 'function handleValidateCsv') b = require('./image-slots-prompt.cjs').validateBefore(b); // IMPORTER-POLISH-B
    assert(sha(b) === want, `${fn} differs from main beyond the approved line (${sha(b)} ≠ ${want})`);
  }
  const c = code(studio);
  const calls = [...c.matchAll(/importBulkQuestionsAction\(((?:[^()]|\([^()]*\))*)\)/g)].map((m) => m[1]);
  // IMPORTER-FIXPACK (F8, owner 2026-12-17): each call also passes the rows' CSV text (the server counts the cells itself)
  assert(calls.length === 2 && calls.includes('batchRecords, "commit", csvSourceAt(i, slice.length)') && calls.includes('slice.map(checkRecord), "dry-run", csv'), `import action calls: ${JSON.stringify(calls)}`);
}
/** a tiny read-only Supabase double (select / eq / in / order / limit / range / maybeSingle) over in-memory tables */
function fakeDb(tables) {
  const q = (table) => {
    let rows = [...(tables[table] || [])];
    let single = false;
    const b = {
      select: () => b,
      eq: (col, v) => ((rows = rows.filter((r) => r[col] === v)), b),
      in: (col, vs) => ((rows = rows.filter((r) => vs.includes(r[col]))), b),
      order: () => b,
      limit: () => b,
      range: () => b,
      maybeSingle: () => ((single = true), b),
      then: (res, rej) => Promise.resolve(single ? { data: rows[0] ?? null, error: null } : { data: rows, error: null }).then(res, rej),
    };
    return b;
  };
  return {
    from: q,
    rpc: () => {
      throw new Error('no rpc in this test');
    },
  };
}
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DB = {
  pattern_sections: [{ id: U(800), subject_id: U(11) }],
  subjects: [{ id: U(11), name: 'Quantitative Aptitude', slug: 'quant', is_active: true }],
  topics: [
    { id: U(21), name: 'Percentage', slug: 'percentage', subject_id: U(11), is_active: true, description: '', subjects: { id: U(11), name: 'Quantitative Aptitude', is_active: true } },
    { id: U(22), name: 'Profit and Loss', slug: 'profit-loss', subject_id: U(11), is_active: true, description: '', subjects: { id: U(11), name: 'Quantitative Aptitude', is_active: true } },
  ],
  subtopics: [
    { id: U(31), name: 'Percentage of a number', slug: 'pct-number', topic_id: U(21), is_active: true, description: '' },
    { id: U(33), name: 'Discount', slug: 'discount', topic_id: U(22), is_active: true, description: '' },
  ],
  exams: [{ id: U(1), title: 'SSC CGL', slug: 'ssc-cgl', is_active: true, exam_categories: { is_internal: false } }],
  mistake_cognitive_types: [],
};
const ROW = {
  question_text: 'What is 35% of 240?', options: JSON.stringify({ A: '74', B: '84', C: '94', D: '64' }), options_type: 'text', correct_answer: 'B', difficulty: 'easy',
  topic: 'Percentage', explanation: 'Ten percent of 240 is 24, so thirty percent is 72 and five percent is 12: together 84.', category_id: U(1), pattern_section_id: U(800),
  section_name: 'Quantitative Aptitude', question_image: '', pyq_year: '', pyq_source: '', is_active: 'true', language: 'english',
};
async function serverSubtopicRun(rows) {
  const load = loader({ 'server-only': {} });
  const { QuestionCsvImporterService } = load('services/question-factory/question-csv-importer.service.ts');
  const { QuestionTaxonomyResolver } = load('services/question-factory/question-taxonomy-resolver.ts');
  const db = fakeDb(DB);
  const resolver = new QuestionTaxonomyResolver(db);
  const lookups = {
    resolveTarget: (t) => resolver.resolveTarget(t),
    rebuildContextHash: async () => '',
    resolveExamSlug: async () => null,
    findExactDuplicates: async (_topic, stems) => stems.map((s, i) => ({ index: i, checksum: `c${i}:${s}`, duplicateVersionId: null, duplicateExamTitle: null })),
    listExistingStems: async () => [],
    listExamStems: async () => [],
  };
  return QuestionCsvImporterService.run({ rows, mode: 'dry-run', actorId: U(999), supabase: db, lookups });
}
async function ruleServerSubtopic(run = serverSubtopicRun) {
  const out = await run([{ ...ROW }, { ...ROW, question_text: 'What is 45% of 240?', subtopic: U(31) }, { ...ROW, question_text: 'What is 55% of 240?', subtopic: U(33) }, { ...ROW, question_text: 'What is 65% of 240?', subtopic: U(39) }]);
  const [plain, own, other, unknown] = out.rows;
  assert(plain.status === 'ACCEPTED', `control row not accepted: ${plain.errors.join(' ')}`);
  assert(own.status === 'ACCEPTED', `a subtopic of the row's topic is refused: ${own.errors.join(' ')}`);
  assert(other.status === 'REJECTED' && other.errors.some((e) => /^Subtopic '.*' not found under topic 'Percentage'/.test(e)), `a subtopic of ANOTHER topic is not refused: ${other.status} ${other.errors.join(' ')}`);
  assert(unknown.status === 'REJECTED' && unknown.errors.some((e) => /^Subtopic '.*' not found/.test(e)), 'an unknown subtopic is not refused');
  return out;
}

// ---------------------------------------------------------------------------------------------------- B-03 read-only
function ruleReadOnly(s) {
  for (const k of ['reads', 'actions']) {
    const c = code(s[k]);
    assert(!/\.(insert|update|delete|upsert|rpc)\(|revalidatePath|revalidateTag/.test(c), `${F[k]} writes / revalidates / calls an RPC`);
  }
  const a = code(s.actions);
  const fns = [...a.matchAll(/export async function (\w+)\([^)]*\) \{\n([\s\S]*?)\n\}/g)];
  assert(fns.length === 3, `actions: ${fns.length} exported (want 3)`);
  for (const [, name, b] of fns) {
    assert(/^\s*const __auth = await guardAdminAction\(\{ permission: "questions\.add" \}\);\n\s*if \(!__auth\.ok\) return __auth;/.test(b), `${name}: the guard is not first`); // RBAC-FIX R-A
    assert(/sanitizeActionResult\(/.test(b), `${name}: result not sanitized`);
  }
  assert(/^"use server";/.test(s.actions) && /^import "server-only";/.test(s.reads), 'actions / reads: wrong module kind');
  const rp = code(s.reviewPage);
  assert(!/\.(from|insert|update|delete|upsert|rpc)\(/.test(rp) && /AdminQuestionFactoryService\.listReviewQueue\(\{ batchId, limit: 500 \}\)/.test(rp) && /parseBatchParam\(/.test(rp), 'Review batch filter: not the existing listReviewQueue({ batchId })');
}

// ------------------------------------------------------------------------------------------- B-04 duplicate labels
async function ruleDuplicates(checkOverride) {
  const load = loader({ 'server-only': {} }, checkOverride ? { [F.check]: checkOverride } : {});
  const { QuestionValidationService, jaccardSimilarity } = load('services/question-factory/question-validation.service.ts');
  const { QuestionTaxonomyResolver } = load('services/question-factory/question-taxonomy-resolver.ts');
  const C = load(F.check);
  // the action's row format is pinned: "Row N: " + the row's errors joined by spaces
  assert(/\.map\(\(r\) => `Row \$\{r\.row\}: \$\{r\.errors\.join\(" "\) \|\| "Rejected\."\}`\);/.test(SRC.adminActions) && /\.map\(\(r\) => `Row \$\{r\.row\}: \$\{r\.warnings\.join\(" "\)\}`\);/.test(SRC.adminActions), 'the import action\'s "Row N:" format changed');
  // stems for each Gate 5 band, found with the REAL similarity
  const base = 'A train three hundred metres long crosses a platform two hundred metres long in twenty five seconds find its speed in kilometres per hour today';
  const words = base.split(' ');
  const variant = (k) => words.map((w, i) => (i < k ? `zq${i}x` : w)).join(' ');
  let near = null;
  let warn = null;
  for (let k = 1; k < words.length && (!near || !warn); k++) {
    const s = jaccardSimilarity(variant(k), base);
    if (!near && s >= 0.85) near = variant(k);
    if (!warn && s >= 0.7 && s < 0.85) warn = variant(k);
  }
  assert(near && warn, 'could not build near / warn stems');
  const stems = ['What is the exact copy in the bank question about rivers of India today', near, warn, 'Completely unrelated question about the boiling point of water at sea level', 'Completely unrelated question about the boiling point of water at sea level'];
  const reports = stems.map((_, i) => ({ index: i, clientRef: `row-${i + 1}`, passed: true, gates: { GATE_5_ANTI_DUPLICATE: { gateId: 'GATE_5_ANTI_DUPLICATE', passed: true, errors: [], warnings: [] } }, errors: [], warnings: [], nearDuplicates: [] }));
  // IMPORTER-FIXPACK (owner rule 17 Dec 2026): questions are compared with their options and right answer; a close copy WARNS
  const OPTS = ['60', '72', '84', '96'].map((text, i) => ({ key: 'ABCD'[i], text }));
  await QuestionValidationService.gate5Batch(U(21), reports, stems.map((stem) => ({ stem, options: OPTS, correctKey: 'B' })), {
    findExactDuplicates: async (_t, ss) => ss.map((s, i) => ({ index: i, checksum: `k:${s}`, duplicateVersionId: i === 0 ? '0000c0de-0000-4000-8000-000000000001' : null, duplicateExamTitle: i === 0 ? 'SSC CGL' : null })),
    listExistingStems: async () => [{ versionId: '0000beef-0000-4000-8000-000000000002', stem: base, checksum: `k:${base}`, options: OPTS.map((o) => ({ ...o, option_image_url: null })), correctKey: 'B' }],
    listExamStems: async () => [],
  }, U(1));
  const line = (r) => ({ err: r.gates.GATE_5_ANTI_DUPLICATE.errors.map((e) => `[GATE_5_ANTI_DUPLICATE] ${e}`).join(' '), warn: r.gates.GATE_5_ANTI_DUPLICATE.warnings.map((w) => `[GATE_5_ANTI_DUPLICATE] ${w}`).join(' ') });
  const errLines = reports.map((r, i) => [i + 1, line(r)]).filter(([, l]) => l.err).map(([n, l]) => `Row ${n}: ${l.err}`);
  const warnLines = reports.map((r, i) => [i + 1, line(r)]).filter(([, l]) => l.warn).map(([n, l]) => `Row ${n}: ${l.warn}`);
  const got = C.checksForSlice(stems.length, errLines, warnLines).map((x) => x.status);
  // an uncomparable bank copy is refused (fail closed); close copies with the same options import with "Likely duplicate"
  assert(got.join() === 'inBank,ready,ready,ready,repeat', `Gate 5 bands → ${got.join()} (want inBank,ready,ready,ready,repeat)`);
  const checked = C.checksForSlice(stems.length, errLines, warnLines);
  assert([1, 2].every((i) => checked[i].warnings.some((w) => /^\[GATE_5_ANTI_DUPLICATE\] Likely duplicate \(0\.\d\d\): all 4 options are the same as existing question "A train three hundred/.test(w))), 'the close-copy warning is lost');
  // the REAL resolver's "topic not found"
  const res = await new QuestionTaxonomyResolver(fakeDb(DB)).resolveByReferences({ subject: U(11), topic: 'Time and Work', exam: U(1) });
  const t = C.classifyRow(res.error);
  assert(t.status === 'problem' && t.topicFound === false, `topic not found → ${t.status} / ${t.topicFound}`);
  // a refused session is not a check: the studio requires every row back (inserted + failed = slice length)
  assert(/if \(!res \|\| res\.inserted \+ res\.failed !== slice\.length\) throw new Error\("incomplete"\);/.test(code(SRC.studio)), 'the check accepts an incomplete answer');
  return `${errLines.length} error lines, ${warnLines.length} warning line`;
}

// ------------------------------------------------------------------------------------------- B-05 all rows imported
function ruleAllRows(studio, checkSrc) {
  const c = code(studio);
  const sets = [...c.matchAll(/setParsedRows\(/g)].length;
  assert(sets === 3, `setParsedRows called ${sets} times (validate, reset, the subtopic overlay)`);
  const overlay = c.slice(c.indexOf('    setParsedRows((rows) => {'), c.indexOf('  }, [confirmed, checkRun]);'));
  assert(/const next = rows\.map\(\(r\) => \{/.test(overlay) && /return changed \? next : rows;/.test(overlay) && !/\.filter\(|\.slice\(|\.splice\(/.test(overlay), 'the overlay narrows parsedRows');
  const slice = Number((/const SLICE = (\d+);/.exec(c) || [])[1]);
  const batch = Number((/const BATCH_SIZE = (\d+);/.exec(body(c, 'async function handleImportToDatabase')) || [])[1]);
  assert(slice > 0 && slice === batch, `check slices ${slice} ≠ import slices ${batch}`);
  const fieldsOf = (s) => [...s.matchAll(/^\s+(\w+): r\.\w+,$/gm)].map((m) => m[1]).join();
  const imp = fieldsOf(body(c, 'async function handleImportToDatabase'));
  const chk = fieldsOf(body(c, 'function checkRecord'));
  assert(imp.split(',').length === 15 && imp === chk, `the check sends other fields than the import (${chk} vs ${imp})`);
  assert(/onClick=\{runImport\}/.test(c) && /await handleImportToDatabase\(\);/.test(body(c, 'async function runImport')), 'Import does not run the unchanged import');
  const C = loader({}, checkSrc ? { [F.check]: checkSrc } : {})(F.check);
  const checks = ['', '', '[GATE_5_ANTI_DUPLICATE] Exact duplicate of existing question version 0000c0de on this topic — already in exam: SSC CGL.', '', "Topic 'Time and Work' not found — create it via curriculum/onboarding first.", ''].map((e) => C.classifyRow(e));
  const n = C.countChecks(checks);
  const l = C.importLabel(n);
  assert(n.ready === 4 && n.skipped === 2 && l.button === 'Import 4 as drafts' && l.note === '2 will be skipped by checks', `label: ${JSON.stringify(l)}`);
  assert(C.importLabel({ ready: 3, skipped: 0 }).note === null, 'a "0 will be skipped" note');
}

// ------------------------------------------------------------------------------------------------ B-06 Pick + CSV
function rulePick(studio, checkSrc) {
  const C = loader({}, checkSrc ? { [F.check]: checkSrc } : {})(F.check);
  const { parseCSV } = loader()('lib/admin/csv-parser.ts');
  const fields = ['question_text', 'options', 'topic', 'explanation'];
  const rows = [
    { question_text: 'He said "stop", then left, at 5,000 m.', options: JSON.stringify({ A: 'x "y"', B: '2', C: '3', D: '4' }), topic: 'Speed Distance Time', explanation: 'Line one\nLine two' },
    { question_text: 'Second', options: JSON.stringify({ A: '1', B: '2', C: '3', D: '4' }), topic: 'Time and Work', explanation: '' },
  ];
  const back = parseCSV(C.toCsv(fields, rows));
  assert(JSON.stringify(back.fields) === JSON.stringify(fields) && JSON.stringify(back.data) === JSON.stringify(rows), 'the CSV writer does not round-trip through the real parser');
  // STEP3-ALIGN: the Pick is one field of the row editor; the one-row writer is lib/admin/csv-row-edit.ts
  const E = loader({}, checkSrc ? { [F.check]: checkSrc } : {})('lib/admin/csv-row-edit.ts');
  const picked = parseCSV(E.withRow(C.toCsv(fields, rows), 1, { topic: 'Time & Work' })).data;
  assert(picked[1].topic === 'Time & Work' && JSON.stringify({ ...picked[1], topic: rows[1].topic }) === JSON.stringify(rows[1]) && JSON.stringify(picked[0]) === JSON.stringify(rows[0]), 'withRow changed more than one cell');
  const p = body(code(studio), 'function saveRow');
  // IMAGE-SLOTS: the Pick edits the CSV as pasted, so its image markers stay markers
  assert(p && /const next = withRow\(csvSource, index, patch\);/.test(p) && /setCsvSource\(next\);/.test(p) && !/Action\(|await |fetch\(/.test(p), 'Pick calls the server');
  assert(!/master-tree|taxonomy\.actions|createTaxonomy|fn_taxonomy/.test(code(studio)), 'the studio reaches a master-tree writer');
  const top = C.matchTopic('time-work', [{ id: '1', name: 'Time & Work', slug: 'time-work' }]);
  assert(top && C.closestTopics('Time and Work', [{ id: '1', name: 'Time & Work', slug: 'time-work' }, { id: '2', name: 'Algebra', slug: 'algebra' }])[0].id === '1', 'topic match / closest');
}

// ------------------------------------------------------------------------------------------------- B-07 warnings
function ruleWarnings(studio, checkSrc) {
  const C = loader({}, checkSrc ? { [F.check]: checkSrc } : {})(F.check);
  const rows = (letters, expl = true) => letters.split('').map((k) => ({ correct_answer: k, explanation: expl ? 'x' : '' }));
  const ok = C.answerSpread(rows('ABCDABCDBC'));
  assert(!ok.warn && ok.counts.B === 3, `even spread warned: ${JSON.stringify(ok)}`);
  assert(C.answerSpread(rows('BBBBBBACDB')).warn, 'a 70 % "B" spread is not warned');
  assert(C.answerSpread(rows('ABCABCABCA')).warn, 'a missing letter is not warned');
  assert(!C.answerSpread(rows('BBB')).warn, 'too few rows judged');
  const e = C.explanationCheck([...rows('AB'), ...rows('C', false)]);
  assert(e.have === 2 && e.total === 3 && e.warn, 'explanations count');
  const dis = (/onClick=\{runImport\} disabled=\{([^}]*)\}/.exec(code(studio)) || [])[1] || '';
  assert(dis && !/spread|expl|nearDup/.test(dis), `the import is blocked by a warning: ${dis}`);
}

// ------------------------------------------------------------------------------------------- B-08 recent imports
function ruleRecent(checkSrc, readsSrc) {
  const C = loader({}, checkSrc ? { [F.check]: checkSrc } : {})(F.check);
  const row = (id, at, who, extra = {}) => ({ id, createdAt: at, who, mine: who === 'me', examTitle: 'SSC GD', sectionName: 'Quant', total: 20, approved: 5, ...extra });
  const g = C.groupImports([
    row('b1', '2026-12-15T10:00:00Z', 'me'),
    row('b2', '2026-12-15T10:04:00Z', 'me'),
    row('b3', '2026-12-15T10:20:00Z', 'me'),
    row('b4', '2026-12-15T10:05:00Z', 'other'),
    row('b5', '2026-12-15T10:03:00Z', 'me', { sectionName: 'Reasoning' }),
  ]);
  assert(g.length === 4, `groups: ${g.length}`);
  const two = g.find((x) => x.batchIds.includes('b1'));
  assert(two && two.batchIds.sort().join() === 'b1,b2' && two.count === 40 && two.approved === 10 && two.mine, `the 10-minute group: ${JSON.stringify(two)}`);
  assert(g[0].batchIds.includes('b3') && g.every((x) => !('who' in x)), 'order / a person id reaches the browser');
  assert(C.parseBatchParam([...Array(60)].map((_, i) => U(i + 1)).join(',') + ',nope,' + U(1)).length === 50 && C.parseBatchParam('x,y').length === 0 && C.reviewBatchHref(['a', 'b']) === '/admin/questions/review?batch=a,b', 'batch param');
  const r = code(readsSrc ?? SRC.reads);
  assert(/v\.lifecycle_status === "APPROVED" \|\| v\.lifecycle_status === "PUBLISHED"/.test(r) && /mine: !!x\.created_by && x\.created_by === viewerId/.test(r), 'approved = APPROVED + PUBLISHED / mine on the server');
}

// ------------------------------------------------------------------------------------------- B-09 layout + views
const primaries = (s) => (code(s).replace(/^import [\s\S]*?;$/gm, '').match(/\bstudioPrimaryAction\b/g) || []).length;
function ruleLayout(studio) {
  const c = code(studio);
  assert(c.includes('<div className={`flex w-full flex-col gap-4 pb-8 ${rowsShown ? "desk:h-[calc(100dvh-7rem)] desk:overflow-hidden desk:pb-0" : "lg:h-[calc(100dvh-7rem)] lg:overflow-hidden lg:pb-0"}`} data-bulk-import=""'), 'desktop: the page is not fixed height');
  assert(/className="relative overflow-auto [^"]*desk:min-h-0 desk:flex-1" data-bulk-table=""/.test(c), 'the table does not scroll inside (or the page scrolls with it)');
  assert(/data-bulk-images-wrap=""/.test(c) && /"lg:min-h-0 lg:flex-1 lg:overflow-y-auto"/.test(c), 'the Images step does not scroll inside');
  assert(/flex flex-none flex-wrap items-center justify-between gap-3 rounded-b-card border-t[^"]*" data-bulk-import-bar=""/.test(c), 'the import bar is not fixed at the bottom of the step');
  const root = ((/<div className=\{`([^`]*)`\} data-bulk-import=""/.exec(c) || [])[1] || '').replace(/["$?{}]/g, ' ');
  assert(!root.split(' ').some((k) => /^(h-|overflow-hidden$|h-dvh)/.test(k)), 'phone: the page does not scroll normally');
  const doneAt = c.indexOf('{importFinished ? (');
  const doneView = c.slice(doneAt, c.indexOf(') : !rowsShown ? (', doneAt));
  assert(primaries(studio) === 2 && primaries(doneView) === 1 && /data-bulk-import-button=""/.test(c.slice(c.indexOf(') : !rowsShown ? ('))), `primaries: ${primaries(studio)} (done view ${primaries(doneView)})`);
  for (const l of ['Edit CSV', 'Check the CSV', 'Import more', 'Review this batch →', 'Preview as student', 'Change', 'Load a sample', 'Recent imports']) assert(c.includes(`>${l}<`) || c.includes(`> ${l}<`) || new RegExp(`>\\s*${l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*<`).test(c), `label "${l}" missing`);
  assert(/<StartOver onConfirm=\{startOver\}/.test(c) && /> Start over\n/.test(read('components/admin/questions/start-over.tsx')), 'label "Start over" missing');
  for (const l of ['"All"', '"Problems"', '"Duplicates"']) assert(read('components/admin/questions/bulk-check-view.tsx').includes(l), `chip ${l} missing`);
  assert(!/>[^<{]*\b(Import As|Check The|Edit Csv|Start Over|Review This)\b/.test(c), 'a Title Case label');
}

// ------------------------------------------------------------------------------------------- B-10 images pinned
// the Images step = main 78155566's bytes (CF-IMAGES-HEALTH owns the upload code; re-pinned on the rebase, same meaning)
const IMAGES_PIN = '601ff29597013c6c';
// BULK-IMPORT-IMAGES (2026-12-16): the step's ONE change is the note (images are imported now). The pin is the same: the old
// note is put back before the hash, so any other change in the step still fails
const IMAGES_NOTE = "Only images uploaded here are accepted. Paste a copied link into the question_image column, or use it as an option (options_type image or mixed). A link to another website, or an image written into the text itself, is not imported. A plain link typed into the text is imported, but as text: students see the link, not the picture.";
const IMAGES_NOTE_BEFORE = "You can upload images and copy their links, but today&apos;s checks do not import a row that uses an image: the image column, image options, or an image written into the question, an option or the explanation. Such rows are listed as not imported. A plain link typed into the text is imported, but as text: students see the link, not the picture.";
// ADMIN-CONSISTENCY-1 (15 Dec): re-pinned — the drawer's one change is the "Explanation" title, uppercase eyebrow → sentence case
// BULK-IMPORT-IMAGES (owner, 2026-12-16): re-pinned — the preview reads a row as the import does (an option link is an image)
const DRAWER_PIN = 'd953cfbcfb3535dc';
// UNDERLINE-RENDER (2026-12-17): the drawer's ONE change is the explanation through the shared [[u]] renderer; the old text is
// put back before the hash (the same pin), so any other change in the drawer still fails
const DRAWER_EXPLANATION = '<UnderlineText text={currentPreviewQuestion.explanation} />';
function ruleImages(studio) {
  const a = studio.indexOf('      {/* ============================== STEP 2 · IMAGES');
  // IMAGE-SLOTS (2026-12-16): the old panel is folded inside step 2 (BulkImageSlots). Its ONE change: the tabpanel role moved to
  // the step's wrapper; it is put back before the hash (the same pin)
  const b = studio.indexOf('      </BulkImageSlots>\n      </div>\n\n      {/* ============================== STEP 3', a);
  const PANEL = '        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">';
  const raw = studio.slice(a, b);
  assert(a > 0 && b > a && raw.split(PANEL).length === 2 && studio.slice(0, a).includes('<div role="tabpanel" id="bi-panel-images" aria-labelledby="bi-tab-images" className={activeTab === "images"'), 'the old panel is not folded in step 2, or step 2 is not the tab panel');
  const step = raw.replace(PANEL, () => PANEL.replace('<div ', '<div role="tabpanel" id="bi-panel-images" aria-labelledby="bi-tab-images" '));
  assert(step.split(IMAGES_NOTE).length === 2, 'the Images step does not say which images are accepted');
  const before = step.replace(IMAGES_NOTE, () => IMAGES_NOTE_BEFORE);
  assert(a > 0 && b > a && sha(before) === IMAGES_PIN, `the Images step changed (${a > 0 && b > a ? sha(before) : 'missing'} ≠ ${IMAGES_PIN})`);
  const d = studio.indexOf('      {/* PREVIEW AS STUDENT');
  const e = studio.indexOf('    </div>\n  );\n}\n', d);
  assert(d > 0 && studio.slice(d, e).split(DRAWER_EXPLANATION).length === 2, 'the preview drawer shows raw marks in the explanation');
  assert(sha(studio.slice(d, e).replace(DRAWER_EXPLANATION, () => '{currentPreviewQuestion.explanation}')) === DRAWER_PIN, 'the preview drawer changed');
}

(async () => {
  console.log('BULK-IMPORTER-2 · the bulk importer page — offline gate');

  await test('B-01 own page, same address, staff guard; 4-part path; Add questions keeps 2 tabs + the Bulk import link', async () => {
    ruleRoute(SRC);
    await fires(() => ruleRoute({ ...SRC, page: swap(SRC.page, 'return <AdminBulkImportStudio', 'return <AddQuestionsShell active="type"><AdminBulkImportStudio') }), 'the Add questions shell is back');
    await fires(() => ruleRoute(SRC, swap(SRC.nav, ', pages: [{ label: "Bulk importer", href: "/admin/questions/add/bulk" }]', '')), 'the path lost its 4th part');
    await fires(() => ruleRoute({ ...SRC, ui: swap(SRC.ui, '  { key: "generate", label: "Generate with AI", href: "/admin/questions/add/generate" },\n', '  { key: "generate", label: "Generate with AI", href: "/admin/questions/add/generate" },\n  { key: "bulk", label: "Bulk import", href: "/admin/questions/add/bulk" },\n') }), 'bulk back as a sub-tab');
    await fires(() => ruleRoute({ ...SRC, redirects: swap(SRC.redirects, '{ from: "/admin/questions/import", to: "/admin/questions/add/bulk" }', '') }), 'an old address stopped redirecting');
    return 'Content / Questions / Add questions / Bulk importer';
  });
  await test('B-02 mechanism: 4 functions byte-identical, the import + ONE subtopic line; the server refuses a wrong subtopic', async () => {
    ruleMechanism(SRC.studio);
    await fires(() => ruleMechanism(swap(SRC.studio, SUBTOPIC_LINE, SUBTOPIC_LINE + '\n        topic: r.topic,')), 'a second field changed');
    await fires(() => ruleMechanism(swap(SRC.studio, SUBTOPIC_LINE, '\n        ...(r.subtopic ? { subtopic: r.subtopic } : {}),')), 'a raw CSV subtopic column passed instead of the confirmed one');
    await fires(() => ruleMechanism(swap(SRC.studio, 'slice.map(checkRecord), "dry-run")', 'slice.map(checkRecord), "commit")')), 'the check commits');
    await fires(() => ruleMechanism(swap(SRC.studio, 'Copy prompt', 'Copy the prompt').replace('setGeneratedPrompt(promptStr);', 'setGeneratedPrompt(promptStr + " ");')), 'the prompt text changed');
    const out = await ruleServerSubtopic();
    await fires(() => ruleServerSubtopic(async (rows) => serverSubtopicRun(rows.map((r) => ({ ...r, subtopic: undefined })))), 'negative control: without the field nothing is refused');
    return `real importer: ${out.rows.map((r) => r.status).join(' · ')}`;
  });
  await test('B-03 the new data is read-only; actions guard first; Review uses the existing batch filter', async () => {
    ruleReadOnly(SRC);
    await fires(() => ruleReadOnly({ ...SRC, reads: swap(SRC.reads, '.from("question_import_batches")\n    .select("id")', '.from("question_import_batches").delete()\n    .select("id")') }), 'a delete in the reads');
    await fires(() => ruleReadOnly({ ...SRC, actions: swap(SRC.actions, '  const __auth = await guardAdminAction({ permission: "questions.add" });\n  if (!__auth.ok) return __auth;\n  const data = await loadRecentImports', '  const __auth = { ok: true, userId: "" };\n  const data = await loadRecentImports') }), 'an action without its guard');
    await fires(() => ruleReadOnly({ ...SRC, reviewPage: swap(SRC.reviewPage, 'AdminQuestionFactoryService.listReviewQueue({ batchId, limit: 500 })', 'createAdminServerSupabaseClient().from("question_versions").select("*")') }), 'Review reads the table itself');
    return '3 actions, 3 loaders';
  });
  await test('B-04 duplicate labels come from the REAL Gate 5 and resolver messages; 0.70–0.85 warns and imports', async () => {
    const note = await ruleDuplicates();
    // IMPORTER-FIXPACK (owner 2026-12-17): the control follows the new Gate 5 wording; the swap runs OUTSIDE fires() so a stale
    // control fails loudly instead of "firing" on its own setup error
    const oldWording = swap(SRC.check, 'const BANK_DUP = /^\\[GATE_5_ANTI_DUPLICATE\\] Exact duplicate of (?:existing question|an existing question)/;', 'const BANK_DUP = /^\\[GATE_5_ANTI_DUPLICATE\\] Exact duplicate of existing question version/;');
    await fires(() => ruleDuplicates(oldWording), 'the page reads the old Gate 5 wording (a bank copy is not labelled "in bank")');
    await fires(() => ruleDuplicates(swap(SRC.check, "const TOPIC_MISSING = /^Topic '.*' (not found|is ambiguous)/;", "const TOPIC_MISSING = /^Topic: (not found)/;")), 'topic not found missed');
    return note;
  });
  await test('B-05 ALL rows go to the import (owner #2); "will be skipped" = the dry-run rejections of the same slices', async () => {
    ruleAllRows(SRC.studio);
    await fires(() => ruleAllRows(swap(SRC.studio, '      const next = rows.map((r) => {', '      const next = rows.filter((r) => r).map((r) => {')), 'the overlay narrows the rows');
    await fires(() => ruleAllRows(swap(SRC.studio, 'const SLICE = 20;', 'const SLICE = 25;')), 'other slices than the import');
    await fires(() => ruleAllRows(swap(SRC.studio, '    pyq_source: r.pyq_source,\n    is_active: r.is_active,', '    pyq_source: r.pyq_source,\n    is_active: "true",')), 'the check sends another value');
    await fires(() => ruleAllRows(SRC.studio, swap(SRC.check, 'button: `Import ${c.ready} as drafts`', 'button: `Import ${c.ready + c.skipped} as drafts`')), 'the button counts skipped rows');
    return 'Import 4 as drafts · 2 will be skipped by checks';
  });
  await test('B-06 Pick edits the CSV text in the browser only; the CSV writer round-trips through the real parser', async () => {
    rulePick(SRC.studio);
    await fires(() => rulePick(SRC.studio, swap(SRC.check, '.replace(/"/g, \'""\')', '')), 'quotes not doubled');
    await fires(() => rulePick(swap(SRC.studio, '    setCsvSource(next);\n', '    void bulkSubjectVocabAction(next);\n    setCsvSource(next);\n')), 'Pick calls the server');
    return 'quotes, commas, new lines, JSON options';
  });
  await test('B-07 answer spread + explanations: right numbers, warnings only', async () => {
    ruleWarnings(SRC.studio);
    await fires(() => ruleWarnings(swap(SRC.studio, 'disabled={isImporting || !checked || counts.ready === 0 || validationErrorsCount !== 0}', 'disabled={isImporting || !checked || counts.ready === 0 || validationErrorsCount !== 0 || spread.warn}')), 'a warning blocks the import');
    await fires(() => ruleWarnings(SRC.studio, swap(SRC.check, 'warn: max / n > 0.4 || missing', 'warn: max / n > 0.9')), 'an uneven spread not warned');
    return 'spread · explanations';
  });
  await test('B-08 recent imports: 10-minute groups, approved = APPROVED + PUBLISHED, no person id in the browser; ?batch= ≤ 50 ids', async () => {
    ruleRecent();
    await fires(() => ruleRecent(swap(SRC.check, 'export const IMPORT_WINDOW_MIN = 10;', 'export const IMPORT_WINDOW_MIN = 60;')), 'a 60-minute window');
    await fires(() => ruleRecent(undefined, swap(SRC.reads, 'v.lifecycle_status === "APPROVED" || v.lifecycle_status === "PUBLISHED"', 'v.lifecycle_status === "APPROVED"')), 'published not counted');
    await fires(() => ruleRecent(swap(SRC.check, 'return out.map(({ key, at, examTitle, sectionName, count, approved, batchIds, mine }) => ({ key, at, examTitle, sectionName, count, approved, batchIds, mine }));', 'return out;')), 'the person id reaches the browser');
    return 'groups · counts · Mine';
  });
  await test('B-09 desktop fixed height + inner scrolling, phone normal scrolling; one primary per view; sentence case', async () => {
    ruleLayout(SRC.studio);
    await fires(() => ruleLayout(swap(SRC.studio, 'className={studioQuietAction} data-bulk-change=""', 'className={studioPrimaryAction} data-bulk-change=""')), 'a second primary');
    await fires(() => ruleLayout(swap(SRC.studio, '<div className={`flex w-full flex-col gap-4 pb-8 ${rowsShown', '<div className={`flex h-dvh w-full flex-col gap-4 overflow-hidden pb-8 ${rowsShown')), 'the phone cannot scroll');
    await fires(() => ruleLayout(swap(SRC.studio, 'className="relative overflow-auto', 'className="overflow-auto')), 'the page scrolls behind the list');
    await fires(() => ruleLayout(swap(SRC.studio, '>Edit CSV<', '>Edit the CSV file<')), 'a label renamed');
    return '2 views × 1 primary';
  });
  await test('B-10 the Images step and the preview drawer are byte-pinned to main', async () => {
    ruleImages(SRC.studio);
    await fires(() => ruleImages(swap(SRC.studio, 'No images yet. Paste, drop or choose images on the left.', 'No images yet.')), 'the Images step changed');
    await fires(() => ruleImages(swap(SRC.studio, 'Preview ${examPreviewIndex + 1} of ${parsedRows.length}', 'Preview ${examPreviewIndex + 1}')), 'the drawer changed');
    return `${IMAGES_PIN} · ${DRAWER_PIN}`;
  });

  console.log(`\nBULK-IMPORTER-2: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
