#!/usr/bin/env node
/**
 * EXPO-1 scene 2 / LANDING-2 D3 helper — READ-ONLY. Lists the published question ids that pass EVERY rule of the
 * landing "Try a question" reader (lib/landing/public-stats.server.ts sampleQuestionsUncached: published + current
 * published English version, not PRO-reserved, never in a live / upcoming / scheduled shared mock, active public
 * non-fixture topic WITH a lesson, no images, valid answer key, explanation present). The rules are not copied: the
 * real module is loaded (in memory, with its private reader exported) so the list can never drift from what "/" shows.
 *
 *   node scripts/landing/sample-candidates.cjs        → one line per candidate: id · subject · topic · explanation chars · learn link
 *
 * Writes nothing. SAFE-NET first (masked output). The owner picks 1–3 ids; they go into
 * content/landing-page/sample-questions.ts in a release (that list also feeds the landing section).
 */
require('../db/safe-net.cjs');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const { supabaseAdmin } = require('../db/safe-net.cjs');
const { readEnv } = require('../db/_db-env.cjs');

const ROOT = path.resolve(__dirname, '..', '..');

// the app's admin client reads these from process.env (values are never printed)
const env = readEnv();
for (const k of ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) process.env[k] = env(k);
globalThis.WebSocket ??= class {};

// ---------------------------------------------------------------- TS loader ("server-only" and next/cache stubbed)
const stub = (name, exports) => {
  const f = path.join(ROOT, `__${name}_stub__.js`);
  const m = new Module(f);
  m.loaded = true;
  m.exports = exports;
  require.cache[f] = m;
  return f;
};
const STUBS = {
  'server-only': stub('server_only', {}),
  'next/cache': stub('next_cache', { unstable_cache: (fn) => fn, revalidateTag: () => {} }),
};
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (STUBS[request]) return STUBS[request];
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
const transpile = (text, f) => ts.transpileModule(text, { fileName: f, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
require.extensions['.ts'] = (module, filename) => module._compile(transpile(fs.readFileSync(filename, 'utf8'), filename), filename);

const rel = 'lib/landing/public-stats.server.ts';
const file = path.join(ROOT, rel);
const m = new Module(file, module);
m.filename = file;
m.paths = Module._nodeModulePaths(path.dirname(file));
m._compile(transpile(`${fs.readFileSync(file, 'utf8')}\nexport { sampleQuestionsUncached };\n`, file), file);
const { sampleQuestionsUncached } = m.exports;
if (typeof sampleQuestionsUncached !== 'function') throw new Error('reader not found in public-stats.server.ts');

(async () => {
  const sb = supabaseAdmin();
  const ids = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('questions').select('id').eq('status', 'published').order('id').range(from, from + 999);
    if (error) throw new Error(`questions read failed (${error.code || 'error'})`);
    ids.push(...data.map((r) => r.id));
    if (data.length < 1000) break;
  }
  const out = [];
  for (let i = 0; i < ids.length; i += 100) out.push(...(await sampleQuestionsUncached(ids.slice(i, i + 100))));
  console.log(`published questions scanned: ${ids.length} · pass every landing sample rule: ${out.length}`);
  for (const q of out) console.log(`${q.id} · ${q.subject} · topic "${q.topic.name}" · explanation ${q.explanation.length} chars · learn ${q.topic.learnHref}`);
})().catch((e) => {
  console.error(`SAMPLE-CANDIDATES: FAILED — ${e && e.message ? e.message : String(e)}`);
  process.exit(1);
});
