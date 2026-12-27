#!/usr/bin/env node
/**
 * LESSON-EMBED-SERVABLE (owner 27 Dec 2026, found in the PASSAGE-GROUPS P2 Step 0 read) — offline, no network, no DB.
 *
 * A lesson (Content Studio) may embed a Question Bank question by question_version_id. The compile-time check in
 * services/learning/reference-catalog.ts accepted any current PUBLISHED version of a published question; it skipped the
 * two exclusions of fn_qf_version_is_servable, so a passage-set question (shown without its passage) or a time-sensitive
 * one (an answer that can go out of date) could be embedded. Now both are refused with a named status and a plain error.
 *
 *   LE-1  source: the catalog reads passage_version_id and questions.time_sensitive, and maps both to a refusal status
 *   LE-2  behaviour (fake client): a normal question → PUBLISHED; a set question → PASSAGE_SET; time-sensitive →
 *         TIME_SENSITIVE; both → refused; a set question that is also not current → NOT_CURRENT (still refused)
 *   LE-3  resolver: PASSAGE_SET / TIME_SENSITIVE → QUESTION_INACTIVE with plain words; the normal question resolves
 *   LE-4  full compile path (ControlledContentCompiler.compile with real catalogs): a set question and a time-sensitive
 *         one each fail the compile with QUESTION_INACTIVE; the normal question compiles
 *   LE-5  rows without the new fields (older fixtures, e.g. GAP2-2B R-02) stay servable: no false refusals
 *   N-1   negative control: the catalog source with the two new conditions removed lets the set question through as
 *         PUBLISHED — proves LE-2 can see the hole
 *   N-2   negative control: a resolver that ignores the status lets a refused version resolve — proves LE-3 can see it
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// ---------- TS transpile + @/ alias (as GAP2-2B) ----------
const originalResolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return originalResolveFilename.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return originalResolveFilename.call(this, request, parent, isMain, options);
};
const transpileSource = (src, filename) =>
  ts.transpileModule(src, {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
const transpile = (module, filename) => module._compile(transpileSource(fs.readFileSync(filename, 'utf8'), filename), filename);
require.extensions['.ts'] = transpile;
require.extensions['.tsx'] = transpile;
globalThis.fetch = async () => { throw new Error('network disabled offline'); };

const freshRequire = (rel) => {
  for (const k of Object.keys(require.cache)) if (k.startsWith(path.join(ROOT, 'services')) || k.startsWith(path.join(ROOT, 'lib'))) delete require.cache[k];
  return require(path.join(ROOT, rel));
};
/** Load a module from a (possibly mutated) source string, resolving its imports from the real file's folder. */
const requireFromSource = (rel, src) => {
  const filename = path.join(ROOT, rel);
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(transpileSource(src, filename), filename);
  return m.exports;
};

// ---------- a minimal fake Supabase client: from(t).select(s).eq(c, v).maybeSingle() ----------
function fakeDb(tables) {
  return {
    from(table) {
      const filters = [];
      const chain = {
        select: () => chain,
        eq: (c, v) => { filters.push([c, v]); return chain; },
        maybeSingle: async () => ({ data: (tables[table] || []).find((r) => filters.every(([c, v]) => r[c] === v)) || null, error: null }),
      };
      return chain;
    },
  };
}
const storage = { providerType: 'memory', put: async () => ({}), get: async () => null, exists: async () => false, delete: async () => ({}) };

const UUID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const base = (n, extra = {}) => ({
  id: UUID(n), question_id: UUID(n + 500), version_number: 1, question_text: `Question ${n}`, options_type: 'SINGLE_CHOICE',
  lifecycle_status: 'PUBLISHED', is_current: true, passage_version_id: null, questions: { status: 'published', time_sensitive: false }, ...extra,
});
const ROWS = {
  normal: base(1),
  set: base(2, { passage_version_id: UUID(900) }),
  timeSensitive: base(3, { questions: { status: 'published', time_sensitive: true } }),
  both: base(4, { passage_version_id: UUID(901), questions: { status: 'published', time_sensitive: true } }),
  setNotCurrent: base(5, { passage_version_id: UUID(902), is_current: false }),
  legacy: (() => { const r = base(6); delete r.passage_version_id; r.questions = { status: 'published' }; return r; })(),
};
const db = fakeDb({ question_versions: Object.values(ROWS) });

let passed = 0, failed = 0;
const results = [];
async function test(name, fn) {
  try { await fn(); passed++; results.push(`  PASS  ${name}`); } catch (e) { failed++; results.push(`  FAIL  ${name}\n        ${e && e.message ? e.message : e}`); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

(async () => {
  console.log('LESSON-EMBED-SERVABLE (offline)');
  const CAT = 'services/learning/reference-catalog.ts';
  const RES = 'services/question-reference.service.ts';
  const catSrc = read(CAT);
  const resSrc = read(RES);

  await test('LE-1 the catalog reads passage_version_id + questions.time_sensitive and maps both to a refusal status', async () => {
    assert(/\.select\('[^']*\bpassage_version_id\b[^']*questions!inner\(status, time_sensitive\)'\)/.test(catSrc), 'select does not read passage_version_id and questions.time_sensitive');
    assert(/const inPassageSet = data\.passage_version_id != null;/.test(catSrc), 'no passage-set condition');
    assert(/const timeSensitive = q\?\.time_sensitive === true;/.test(catSrc), 'no time-sensitive condition');
    assert(/inPassageSet\s*\?\s*'PASSAGE_SET'/.test(catSrc) && /timeSensitive\s*\?\s*'TIME_SENSITIVE'/.test(catSrc), 'statuses PASSAGE_SET / TIME_SENSITIVE missing');
    assert(!/const servable = data\.is_current === true && data\.lifecycle_status === 'PUBLISHED' && q\?\.status === 'published';/.test(catSrc), 'the old 3-condition servable check is still there');
  });

  const { createQuestionBankClient } = freshRequire(CAT);
  const client = createQuestionBankClient(db);
  const statusOf = async (row) => (await client.fetchQuestionVersion(row.id)).status;

  await test('LE-2 statuses: normal PUBLISHED · set PASSAGE_SET · time-sensitive TIME_SENSITIVE · both refused · set + not current NOT_CURRENT', async () => {
    const got = {};
    for (const [k, r] of Object.entries(ROWS)) if (k !== 'legacy') got[k] = await statusOf(r);
    assert(got.normal === 'PUBLISHED', `normal → ${got.normal}`);
    assert(got.set === 'PASSAGE_SET', `set → ${got.set}`);
    assert(got.timeSensitive === 'TIME_SENSITIVE', `time-sensitive → ${got.timeSensitive}`);
    assert(got.both !== 'PUBLISHED' && got.both === 'PASSAGE_SET', `both → ${got.both}`);
    assert(got.setNotCurrent === 'NOT_CURRENT', `set + not current → ${got.setNotCurrent}`);
  });

  const { QuestionReferenceService } = freshRequire(RES);
  await test('LE-3 resolver: PASSAGE_SET / TIME_SENSITIVE → QUESTION_INACTIVE in plain words; the normal question resolves', async () => {
    const ok = await QuestionReferenceService.resolve(ROWS.normal.id, 'why', client);
    assert(ok.error === null && ok.resolved && ok.resolved.questionVersionId === ROWS.normal.id, `normal: ${JSON.stringify(ok.error)}`);
    const s = await QuestionReferenceService.resolve(ROWS.set.id, 'why', client);
    assert(s.resolved === null && s.error && s.error.code === 'QUESTION_INACTIVE' && /belongs to a passage set/.test(s.error.message) && /cannot be embedded in a lesson/.test(s.error.message), `set: ${JSON.stringify(s.error)}`);
    const t = await QuestionReferenceService.resolve(ROWS.timeSensitive.id, 'why', client);
    assert(t.resolved === null && t.error && t.error.code === 'QUESTION_INACTIVE' && /time-sensitive/.test(t.error.message) && /cannot be embedded in a lesson/.test(t.error.message), `time-sensitive: ${JSON.stringify(t.error)}`);
    assert(/raw\.status === 'PASSAGE_SET'/.test(resSrc) && /raw\.status === 'TIME_SENSITIVE'/.test(resSrc), 'resolver has no named branches');
  });

  await test('LE-4 full compile path: a set question and a time-sensitive one fail the compile (QUESTION_INACTIVE); the normal one compiles', async () => {
    const { createReferenceCatalogs } = freshRequire(CAT);
    const { ControlledContentCompiler } = freshRequire('services/controlled-content-compiler.service.ts');
    const catalogs = createReferenceCatalogs(db, storage);
    const specOf = (qv) => {
      const s = minimalSpec();
      s.authenticPyqReferences = [{ questionVersionId: qv, relevanceRationale: 'Direct application.' }];
      return s;
    };
    const codes = (r) => (r.errors || []).map((e) => e.code).sort().join(',');
    const good = await ControlledContentCompiler.compile(specOf(ROWS.normal.id), catalogs);
    assert(!(good.errors || []).some((e) => e.code === 'QUESTION_INACTIVE' || e.code === 'QUESTION_NOT_FOUND'), `normal: ${codes(good)}`);
    for (const k of ['set', 'timeSensitive']) {
      const r = await ControlledContentCompiler.compile(specOf(ROWS[k].id), catalogs);
      assert(!r.success && (r.errors || []).some((e) => e.code === 'QUESTION_INACTIVE'), `${k}: success=${r.success} ${codes(r)}`);
    }
  });

  await test('LE-5 rows without the new fields stay servable (no false refusals for older fixtures)', async () => {
    assert((await statusOf(ROWS.legacy)) === 'PUBLISHED', 'a row without passage_version_id / time_sensitive was refused');
  });

  await test('N-1 negative control: the catalog without the two new conditions lets the set question through', async () => {
    const mutated = catSrc
      .replace('const inPassageSet = data.passage_version_id != null;', 'const inPassageSet = false;')
      .replace('const timeSensitive = q?.time_sensitive === true;', 'const timeSensitive = false;');
    assert(mutated !== catSrc, 'mutation did not apply');
    const m = requireFromSource(CAT, mutated);
    const c = m.createQuestionBankClient(db);
    const st = (await c.fetchQuestionVersion(ROWS.set.id)).status;
    const tt = (await c.fetchQuestionVersion(ROWS.timeSensitive.id)).status;
    assert(st === 'PUBLISHED' && tt === 'PUBLISHED', `the broken copy still refused (set ${st}, time-sensitive ${tt}) — LE-2 could not see the hole`);
  });

  await test('N-2 negative control: a resolver that ignores the status resolves a refused version', async () => {
    const mutated = resSrc.replace("if (raw.status === 'PASSAGE_SET') {", "if (false) {").replace("if (raw.status !== 'PUBLISHED') {", 'if (false) {');
    assert(mutated !== resSrc, 'mutation did not apply');
    const { QuestionReferenceService: Broken } = requireFromSource(RES, mutated);
    const r = await Broken.resolve(ROWS.set.id, 'why', client);
    assert(r.error === null && r.resolved, 'the broken resolver still refused — LE-3 could not see the hole');
  });

  console.log(results.join('\n'));
  console.log(`\nLESSON-EMBED-SERVABLE: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('LESSON-EMBED-SERVABLE crashed:', e && e.stack ? e.stack : e); process.exit(1); });

// The controlled-content lesson spec GAP2-2B compiles (no references of its own; LE-4 adds one question reference).
function minimalSpec() {
  return JSON.parse(JSON.stringify(require(path.join(__dirname, "fixtures/gap2_2b_lesson_spec.json"))));
}
