#!/usr/bin/env node
/**
 * ROW-LIMIT-FIX (owner, 2026-12-05) — offline gate ROW-LIMIT-FIX (no network, no DB). The Data API returns at most
 * "Max rows" = 1000 rows per read and says nothing when it cuts (the setting is never changed). Questions are at 795
 * (2026-12-05) and the Hindi.csv import adds 240, so every list read of a LISTED table must be paged or bounded.
 *   R-1 pageAll / readAllRows: pages of 1,000 until a short page; an error or `max` → readAllRows THROWS (RowLimitError),
 *       never a shorter list (run on a fake builder: 2,345 rows → all of them; 2,000 with max 1,500 → throws; error →
 *       throws; pageAll keeps `truncated`)
 *   R-2 the fixed reads: the admin question bank (admin.service.ts), the exam-knowledge import allow-list, the mock
 *       question pool (since MOCK-SAFETY-1 picked in SQL by fn_mock_build, migration 160) and the curriculum blueprint read `questions`
 *       through readAllRows with a stable order (+ .range); curriculum coverage through pageAll (cut short = a failed
 *       read → "unavailable"); the intake items (intake.service.ts) and the map items (map-intake.service.ts) through
 *       pageAll with a stable order, and a cut-short read is a DB_ERROR
 *   R-3 SCAN: every `.from("<listed table>")` in runtime code (app / lib / services / components / actions) is bounded —
 *       its chain has .range( (inside pageAll / readAllRows), .limit(, .single(), .maybeSingle(), a count-only head
 *       select, or an id filter (.eq("id" / .in("id" with an id list) — or it is on the REVIEWED list below with a reason.
 *       A new unpaged read of a listed table FAILS. The reviewed list must stay exact (a stale entry FAILS too).
 *       COVERAGE-MAPPINGS-PAGING (owner, 2026-12-28): a .limit(N) bounds a read only when N ≤ 1,000 — the Data API
 *       still cuts a .limit(5000) at Max rows = 1,000. N is a number or a const of the same file (const X = 5000);
 *       N > 1,000 counts as UNBOUNDED. A limit that is a variable (.limit(remaining)) is NOT flagged (its value is not
 *       known statically). No allow-list for big limits: page the read instead.
 *   N-1..N-8 negative controls: the scan / checks catch each broken variant
 * Run: node scripts/test_row_limit_fix.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

/** the tables whose list reads must be paged (questions pass 1,000 with the Hindi.csv import) */
const LISTED = ['questions', 'syllabus_intake_items', 'syllabus_map_items'];
/**
 * Reviewed reads that stay as they are (file + a unique fragment of the chain → reason). Exact: every entry must still
 * match exactly one unbounded read, and nothing else may be unbounded.
 */
const REVIEWED = [
  { file: 'services/adaptive/adaptive-analytics.service.ts', frag: '.select("id, question_text, topic_id, difficulty")',
    why: 'legacy adaptive item intelligence: selects columns `questions` does not have → 42703 today, always 0 rows (checked read-only 2026-12-05); no cut possible — fixing the columns is its own item' },
  { file: 'services/adaptive/adaptive-analytics.service.ts', frag: '.select("id, topic_id, question_text")',
    why: 'legacy adaptive diagnostics: same missing columns → 42703, always 0 rows; its own item' },
];

let passed = 0;
let failed = 0;
const results = [];
function test(name, fn) { results.push([name, fn]); }
function assert(c, m) { if (!c) throw new Error(m); }

// ------------------------------------------------------------------ the module under test
function loadPageAll(src) {
  const f = path.join(ROOT, 'lib/supabase/page-all.ts');
  const m = new Module(f, module);
  m.filename = f;
  m._compile(ts.transpileModule(src ?? read('lib/supabase/page-all.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, f);
  return m.exports;
}
/** a fake paged builder over `n` rows that honours (from, to) like .range(); optional error */
const fakeRows = (n, err = null) => {
  const calls = [];
  const build = (from, to) => { calls.push([from, to]); return Promise.resolve(err ? { data: null, error: err } : { data: Array.from({ length: Math.max(0, Math.min(to, n - 1) - from + 1) }, (_, i) => ({ id: from + i })), error: null }); };
  return { build, calls };
};
async function checkHelper(src) {
  const P = loadPageAll(src);
  const all = fakeRows(2345);
  const rows = await P.readAllRows('t', all.build);
  assert(rows.length === 2345 && rows[2344].id === 2344 && all.calls.length === 3 && all.calls[1][0] === 1000 && all.calls[1][1] === 1999, `readAllRows read ${rows.length} rows in ${all.calls.length} pages`);
  const exact = fakeRows(2000);
  assert((await P.readAllRows('t', exact.build)).length === 2000 && exact.calls.length === 3, 'an exact multiple of 1,000 reads one more (empty) page');
  let threw = null;
  try { await P.readAllRows('t', fakeRows(2000).build, 1500); } catch (e) { threw = e; }
  assert(threw && threw.name === 'RowLimitError' && /more than 1500 rows/.test(threw.message), `max reached must throw RowLimitError, got ${threw && threw.message}`);
  threw = null;
  try { await P.readAllRows('t', fakeRows(10, { code: '57014' }).build); } catch (e) { threw = e; }
  assert(threw && threw.name === 'RowLimitError' && /read failed/.test(threw.message), `an error must throw RowLimitError, got ${threw && threw.message}`);
  const pa = await P.pageAll(fakeRows(2000).build, 1500);
  assert(pa.truncated === true && pa.data.length === 1500, `pageAll keeps truncated (${pa.truncated}, ${pa.data.length})`);
  return '2,345 rows → 3 pages, all rows; max → RowLimitError; error → RowLimitError; pageAll.truncated kept';
}

// ------------------------------------------------------------------ R-2 the fixed reads
function checkFixed(files = {}) {
  const src = (rel) => files[rel] ?? read(rel);
  const adm = src('services/admin.service.ts');
  assert(/readAllRows\("admin question bank \(questions\)", \(from, to\) => sb\n\s+\.from\("questions"\)/.test(adm), 'admin question bank reads questions through readAllRows');
  assert(/\.order\("created_at", \{ ascending: false \}\)\n\s+\.order\("id", \{ ascending: true \}\)\n\s+\.range\(from, to\)\),/.test(adm), 'admin question bank: stable order (created_at, id) + .range');
  assert(/const questions: AdminQuestionHierarchyItem\[\] = questionsRes\.map\(/.test(adm), 'admin question bank maps the full list (no `.data || []` fallback)');
  const imp = src('services/exam-knowledge/exam-knowledge-importer.service.ts');
  assert(/readAllRows\('exam-knowledge import question allow-list', \(from: number, to: number\) => supabaseClient\.from\('questions'\)\.select\('id'\)\.order\('id'\)\.range\(from, to\)\)/.test(imp), 'import allow-list reads every question id through readAllRows');
  const ink = src('services/syllabus/intake.service.ts');
  assert(/pageAll\(\(from, to\) => c\.supabase\n\s+\.from\("syllabus_intake_items"\)[\s\S]{0,400}?\.eq\("session_id", sessionId\)\n\s+\.order\("id"\)\n\s+\.range\(from, to\)\),/.test(ink), 'intake items through pageAll (order id + range)');
  assert(/if \(items\.truncated\) return fail\("DB_ERROR", /.test(ink), 'intake items: a cut-short read is a DB_ERROR');
  const map = src('services/syllabus/map-intake.service.ts');
  assert(/pageAll\(\(from, to\) => c\.db\.from\("syllabus_map_items"\)\.select\("\*"\)\.eq\("session_id", sessionId\)\.order\("position"\)\.order\("id"\)\.range\(from, to\)\),/.test(map), 'map items through pageAll (order position, id + range)');
  assert(/if \(it\.truncated\) return fail\("DB_ERROR", /.test(map), 'map items: a cut-short read is a DB_ERROR');
  const asm = src('services/assessment.service.ts');
  // MOCK-SAFETY-1 (160): the mock question pool is picked in SQL by fn_mock_build (no client row limit), not in the app
  assert(!/mock question pool/.test(asm) && /row_number\(\) OVER \(ORDER BY q\.created_at, q\.id\)/.test(src('supabase/migrations/20261206000160_mock_safety_1.sql')), 'mock question pool picked in SQL by fn_mock_build (order created_at, id); no app-side pool read');
  assert(/readAllRows\('curriculum blueprint \(questions\)'/.test(src('services/canonical-curriculum-blueprint.service.ts')), 'curriculum blueprint reads every question');
  assert(/r\.truncated \? \{ message: 'questions: cut short' \}/.test(src('services/curriculum-coverage.service.ts')), 'curriculum coverage: cut short = a failed read');
  return 'question bank, import allow-list, mock pool, blueprint: readAllRows; coverage: pageAll (cut short = failed read); intake + map items: pageAll, truncated → DB_ERROR';
}

// ------------------------------------------------------------------ R-3 scan
const RUNTIME_DIRS = ['app', 'lib', 'services', 'components', 'actions'];
function walk(dir) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  const out = [];
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...walk(rel));
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.d\.ts$/.test(e.name)) out.push(rel);
  }
  return out;
}
/** the chain after .from("<t>"): up to the end of the expression (balanced brackets; stops at ; or a closing ) / ] / , at depth 0) */
function chainAt(src, i) {
  let depth = 0;
  let j = i;
  let q = null;
  for (; j < src.length && j < i + 4000; j++) {
    const ch = src[j];
    if (q) { if (ch === '\\') { j++; continue; } if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { q = ch; continue; }
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) { if (depth === 0) break; depth--; }
    else if ((ch === ';' || ch === ',') && depth === 0) break;
  }
  return src.slice(i, j);
}
const BOUNDED = [
  /\.range\(/, /\.single\(\)/, /\.maybeSingle\(\)/, /head:\s*true/, /\bhead\b(?!er)/,
  /\.eq\(\s*["']id["']/, /\.in\(\s*["']id["']/,
];
/** COVERAGE-MAPPINGS-PAGING: the Data API's Max rows — a .limit above it is cut there anyway */
const MAX_ROWS = 1000;
/** the number a .limit( argument stands for: a literal, or a same-file const; null for a variable (not flagged) */
function limitValue(arg, src) {
  if (/^[0-9][0-9_]*$/.test(arg)) return Number(arg.replace(/_/g, ''));
  const c = new RegExp(`\\bconst\\s+${arg}\\s*=\\s*([0-9][0-9_]*)\\s*;`).exec(src);
  return c ? Number(c[1].replace(/_/g, '')) : null;
}
/** true when the chain has a .limit( and none of its limits is a known number above MAX_ROWS */
function limitBounds(chain, src) {
  const args = [...chain.matchAll(/\.limit\(\s*([A-Za-z_$][\w$]*|[0-9][0-9_]*)?/g)].map((m) => m[1] ?? '');
  if (args.length === 0) return false;
  return args.every((a) => { const n = limitValue(a, src); return n === null || n <= MAX_ROWS; });
}
function scan(files) {
  const unbounded = [];
  const sites = [];
  for (const [rel, src] of Object.entries(files)) {
    for (const t of LISTED) {
      const re = new RegExp(`\\.from\\(\\s*["'\`]${t}["'\`]\\s*\\)`, 'g');
      let m;
      while ((m = re.exec(src))) {
        const chain = chainAt(src, m.index);
        const line = src.slice(0, m.index).split('\n').length;
        sites.push(`${rel}:${line}`);
        if (/^\s*\.(insert|update|upsert|delete)\(/.test(chain.slice(m[0].length))) continue; // a write, not a list read
        if (BOUNDED.some((b) => b.test(chain))) continue;
        if (limitBounds(chain, src)) continue; // COVERAGE-MAPPINGS-PAGING: only a .limit(N ≤ 1,000) bounds a read
        unbounded.push({ rel, line, table: t, chain });
      }
    }
  }
  return { unbounded, sites };
}
function checkScan(files) {
  const { unbounded, sites } = scan(files);
  const used = new Set();
  const bad = [];
  for (const u of unbounded) {
    const k = REVIEWED.findIndex((r) => r.file === u.rel && u.chain.includes(r.frag));
    if (k >= 0 && !used.has(k)) used.add(k);
    else bad.push(`${u.rel}:${u.line} ${u.table}`);
  }
  const stale = REVIEWED.filter((_, k) => !used.has(k)).map((r) => `${r.file} "${r.frag.slice(0, 40)}"`);
  assert(bad.length === 0, `unpaged read(s) of a listed table (page with pageAll / readAllRows, bound it, or review it): ${bad.join(' | ')}`);
  assert(stale.length === 0, `stale REVIEWED entr(ies) — the read changed or is gone: ${stale.join(' | ')}`);
  return `${sites.length} read(s) of ${LISTED.join(' / ')} in runtime code; all bounded or paged; ${REVIEWED.length} reviewed (adaptive legacy, 42703)`;
}
const runtimeFiles = () => Object.fromEntries(RUNTIME_DIRS.flatMap(walk).map((f) => [f, read(f)]));

test('R-1 pageAll / readAllRows: every row in pages of 1,000; error or max → RowLimitError (never a shorter list)', () => checkHelper());
test('R-2 the fixed reads: question bank, import allow-list, mock pool, blueprint via readAllRows; coverage, intake + map items via pageAll, cut short fails', () => checkFixed());
test('R-3 scan: no unpaged / unbounded list read of questions / syllabus_intake_items / syllabus_map_items in runtime code', () => checkScan(runtimeFiles()));
test('N negative controls: each broken variant is caught', async () => {
  const pageSrc = read('lib/supabase/page-all.ts');
  const mut = (s, a, b) => { assert(s.split(a).length === 2, `anchor missing or not unique: ${a.slice(0, 60)}`); return s.replace(a, b); };
  const files = runtimeFiles();
  const cases = [
    ['N-1 readAllRows ignores truncated (silent cut)', () => checkHelper(mut(pageSrc, '  if (r.truncated) throw', '  if (false) throw'))],
    ['N-2 readAllRows swallows an error', () => checkHelper(mut(pageSrc, '  if (r.error) throw', '  if (false) throw'))],
    ['N-3 a new unpaged questions read in a service', () => checkScan({ ...files, 'services/new-thing.service.ts': 'export const f = (sb: any) => sb.from("questions").select("id, status");\n' })],
    ['N-4 the question bank back to one unpaged read', () => checkScan({ ...files, 'services/admin.service.ts': mut(files['services/admin.service.ts'], '          .order("created_at", { ascending: false })\n          .order("id", { ascending: true })\n          .range(from, to)),', '          .order("created_at", { ascending: false })\n          ),') /* ADMIN-UX-11: anchored on the QUESTIONS read (the subtopics read pages the same way) */ })],
    ['N-5 intake items: the truncated check dropped', () => checkFixed({ 'services/syllabus/intake.service.ts': mut(read('services/syllabus/intake.service.ts'), '    if (items.truncated) return fail(', '    if (false) return fail(') })],
    ['N-7 a questions read "bounded" by .limit(5000) (still cut at 1,000)', () => checkScan({ ...files, 'services/new-thing.service.ts': 'export const f = (sb: any) => sb.from("questions").select("id").eq("status", "published").limit(5000);\n' })],
    ['N-8 a .limit of a same-file const above 1,000', () => checkScan({ ...files, 'services/new-thing.service.ts': 'const BIG_LIMIT = 2000;\nexport const f = (sb: any) => sb.from("questions").select("id").limit(BIG_LIMIT);\n' })],
    ['N-6 a stale REVIEWED entry (the adaptive read fixed or removed)', () => checkScan({ ...files, 'services/adaptive/adaptive-analytics.service.ts': mut(files['services/adaptive/adaptive-analytics.service.ts'], '.select("id, topic_id, question_text")', '.select("id, canonical_topic_id").limit(1)') })],
  ];
  const missed = [];
  for (const [name, fn] of cases) {
    let caught = false;
    try { await fn(); } catch (e) { if (/anchor missing/.test(String(e.message))) { missed.push(`${name}: ${e.message}`); continue; } caught = true; }
    if (!caught) missed.push(name);
  }
  assert(missed.length === 0, `not caught: ${missed.join(' | ')}`);
  return `${cases.length}/${cases.length} broken variants caught`;
});

(async () => {
  for (const [name, fn] of results) {
    try {
      const info = await fn();
      passed++;
      console.log(`  PASS  ${name}${info ? ` — ${info}` : ''}`);
    } catch (e) {
      failed++;
      console.log(`  FAIL  ${name}\n        ${e.message}`);
    }
  }
  console.log(`\nROW-LIMIT-FIX: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
