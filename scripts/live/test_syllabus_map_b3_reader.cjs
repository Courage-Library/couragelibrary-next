#!/usr/bin/env node
/**
 * SYLLABUS-MAP-1 B3 reader switch — HARD-STOP live gate SYLLABUS-MAP-B3-READER-LIVE (READ ONLY: service-role selects,
 * no write, no transaction). The REAL lesson generator (LessonAuthoringService.generator, services/lessons/
 * lesson-authoring.service.ts transpiled as it is) renders the full LESSON prompt for every node that has a master outline
 * twice:
 *   PRE  = the same source with the generator's reader swapped back to mustCoverFromUnits — the reader as it was before
 *          the switch (its body is pinned byte-for-byte to f8b47d6 by INTAKE-ASSIST-1 L-01)
 *   POST = the source as it is: mustCoverFor reads taxonomy_node_outlines first
 *   R-0 production master outlines = 147 rows / 512 lines (the B3 copy)
 *   R-1 147 / 147 generator calls succeed both ways, and POST takes the master row for every node (not the fallback)
 *   R-2 HARD STOP: 147 / 147 prompts byte-identical PRE vs POST (a difference is re-rendered PRE once: a PRE ≠ PRE
 *       difference is reported as non-determinism, still a FAIL)
 *   Negative controls (a proxy over the service-role client changes ONLY what POST's master read returns, one node each):
 *   N-1 one master line altered            → the comparison FAILS (prompts differ)
 *   N-2 the master row removed             → the fallback gives the identical prompt (PASS)
 *   N-3 the master lines reordered         → the comparison FAILS (prompts differ)
 * Run: node scripts/live/test_syllabus_map_b3_reader.cjs   (the project database — ONLY with the owner present)
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..', '..');
const { supabaseAdmin } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));

const SERVICE = 'services/lessons/lesson-authoring.service.ts';
const EXPECT = { rows: 147, lines: 512 };
const ACTOR = 'system:syllabus-map-b3-reader-gate';
const GENERATOR_READ = '\n      mustCoverFor(c, nodeId),\n';
const CONCURRENCY = 6;

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 12);

/** the client the service gets: swapped per run (the real one, or a proxy for a negative control) */
let currentClient = null;

/** the REAL service, transpiled from `source`; the admin guard + the server client are the only stubs */
function loadService(source) {
  const stubs = {
    '@/lib/auth/require-admin': { guardAdminAction: async () => ({ ok: true, userId: null, userEmail: ACTOR }) },
    '@/lib/supabase/server': { createAdminServerSupabaseClient: () => currentClient },
    'server-only': {},
  };
  const cache = new Map();
  const load = (rel, text) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const f = path.join(ROOT, rel);
    const js = ts.transpileModule(text ?? fs.readFileSync(f, 'utf8'), { fileName: f, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    const m = new Module(f, module);
    cache.set(rel, m);
    m.filename = f;
    m.paths = Module._nodeModulePaths(path.dirname(f));
    m.require = (id) => {
      if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
      let t = null;
      if (id.startsWith('@/')) t = id.slice(2);
      else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(f), id)).split(path.sep).join('/');
      if (t !== null) {
        const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
        if (!cand) throw new Error(`unresolved ${id}`);
        return load(cand);
      }
      return require(id);
    };
    m._compile(js, f);
    return m.exports;
  };
  return load(SERVICE, source).LessonAuthoringService;
}

/**
 * A proxy over the real client: every builder method passes through; for taxonomy_node_outlines the awaited result goes
 * through `onMaster(nodeId, result)` (the node from .eq("node_id", …)). Everything else is untouched.
 */
function proxyClient(real, onMaster) {
  const wrap = (b, table, state) =>
    new Proxy(b, {
      get(t, k) {
        if (k === 'then') {
          return (res, rej) => t.then((r) => (table === 'taxonomy_node_outlines' ? onMaster(state.nodeId, r) : r)).then(res, rej);
        }
        const v = t[k];
        if (typeof v !== 'function') return v;
        return (...a) => {
          if (k === 'eq' && a[0] === 'node_id') state.nodeId = a[1];
          const out = v.apply(t, a);
          return out && typeof out.then === 'function' ? wrap(out, table, state) : out;
        };
      },
    });
  return new Proxy(real, {
    get(t, k) {
      if (k === 'from') return (table) => wrap(t.from(table), table, { nodeId: null });
      const v = t[k];
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
}

async function pool(items, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k], k);
    }
  }));
  return out;
}

(async () => {
  const sb = supabaseAdmin();
  const postSource = fs.readFileSync(path.join(ROOT, SERVICE), 'utf8');
  const preSource = postSource.replace(GENERATOR_READ, '\n      mustCoverFromUnits(c, nodeId),\n');
  check('setup: the PRE source (generator reads mustCoverFromUnits) differs from POST in exactly that call', preSource !== postSource && postSource.split(GENERATOR_READ).length === 2);
  const PRE = loadService(preSource);
  const POST = loadService(postSource);

  // ------------------------------------------------------------------ R-0
  const { data: master, error: mErr } = await sb.from('taxonomy_node_outlines').select('node_id, items').order('node_id');
  const lines = (master || []).reduce((n, r) => n + (r.items || []).length, 0);
  check(`R-0 production master outlines = ${EXPECT.rows} rows / ${EXPECT.lines} lines`, !mErr && master.length === EXPECT.rows && lines === EXPECT.lines, mErr ? mErr.code : `${master.length} rows / ${lines} lines`);
  if (mErr || !master.length) {
    console.log(`\nSYLLABUS-MAP-B3-READER-LIVE: ${passed}/${passed + failed} passed`);
    process.exit(1);
  }
  const masterOf = new Map(master.map((r) => [r.node_id, r.items]));

  // ------------------------------------------------------------------ R-1 / R-2
  const masterHits = new Set();
  const counting = proxyClient(sb, (nodeId, r) => {
    if (r && r.data && Array.isArray(r.data.items) && r.data.items.length) masterHits.add(nodeId);
    return r;
  });
  const render = async (svc, client, nodeId) => {
    currentClient = client;
    const r = await svc.generator(nodeId);
    return r.success ? { ok: true, prompt: r.data.prompt } : { ok: false, code: r.code };
  };
  // PRE and POST for one node back to back. Both use the SAME transparent counting proxy (the pool runs calls in
  // parallel and the client is a module-level value); only POST reads taxonomy_node_outlines, so the count is POST's.
  // The negative controls below run one at a time, after the pool.
  const rows = await pool(master.map((r) => r.node_id), async (id) => {
    const pre = await render(PRE, counting, id);
    const post = await render(POST, counting, id);
    return { id, pre, post };
  }).catch((e) => {
    console.log(`FAIL  unexpected: ${e && e.message}`);
    process.exit(1);
  });
  const notOk = rows.filter((x) => !x.pre.ok || !x.post.ok);
  check(`R-1 ${rows.length} / ${EXPECT.rows} generator calls succeed both ways`, rows.length === EXPECT.rows && notOk.length === 0, notOk.slice(0, 5).map((x) => `${x.id.slice(0, 8)} ${x.pre.code || ''}/${x.post.code || ''}`).join(', '));
  check(`R-1 POST took the master row for ${masterHits.size} / ${EXPECT.rows} nodes (no fallback)`, masterHits.size === EXPECT.rows);
  const diff = rows.filter((x) => x.pre.ok && x.post.ok && x.pre.prompt !== x.post.prompt);
  const nondet = [];
  for (const x of diff) {
    const again = await render(PRE, counting, x.id);
    if (!again.ok || again.prompt !== x.pre.prompt) nondet.push(x.id);
  }
  const same = rows.filter((x) => x.pre.ok && x.post.ok && x.pre.prompt === x.post.prompt).length;
  check(`R-2 HARD STOP: ${same} / ${EXPECT.rows} prompts byte-identical PRE vs POST`, same === EXPECT.rows,
    diff.slice(0, 5).map((x) => `${x.id.slice(0, 8)} pre ${sha(x.pre.prompt)} post ${sha(x.post.prompt)}${nondet.includes(x.id) ? ' (PRE not deterministic)' : ''}`).join(', '));
  const bytes = rows.reduce((n, x) => n + (x.post.prompt ? Buffer.byteLength(x.post.prompt) : 0), 0);
  console.log(`      ${rows.length} prompts, ${bytes} bytes; digest of all POST prompts ${sha(rows.map((x) => x.post.prompt || '').join('\u0000'))}`);

  // ------------------------------------------------------------------ negative controls
  const multi = rows.find((x) => (masterOf.get(x.id) || []).length >= 2 && x.pre.ok);
  const one = rows.find((x) => x.pre.ok);
  const control = async (name, nodeId, change, expectSame) => {
    const px = proxyClient(sb, (id, r) => (id === nodeId ? change(r) : r));
    const post = await render(POST, px, nodeId);
    const pre = rows.find((x) => x.id === nodeId).pre;
    const isSame = post.ok && post.prompt === pre.prompt;
    check(name, isSame === expectSame, `${expectSame ? 'identical' : 'differs'} expected; got ${isSame ? 'identical' : 'differs'}`);
  };
  await control('N-1 negative control: one master line altered → the comparison FAILS', one.id,
    (r) => ({ ...r, data: r.data && { ...r.data, items: [`${r.data.items[0]} (altered)`, ...r.data.items.slice(1)] } }), false);
  await control('N-2 negative control: the master row removed → the fallback prompt is identical (PASS)', one.id,
    (r) => ({ ...r, data: null }), true);
  await control('N-3 negative control: the master lines reordered → the comparison FAILS', multi.id,
    (r) => ({ ...r, data: r.data && { ...r.data, items: [...r.data.items].reverse() } }), false);

  // ------------------------------------------------------------------ R-0 after
  const { data: after } = await sb.from('taxonomy_node_outlines').select('node_id, items').order('node_id');
  check('R-0 after: the master outlines are unchanged (read-only gate)', JSON.stringify(after) === JSON.stringify(master));

  console.log(`\nSYLLABUS-MAP-B3-READER-LIVE: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.log(`FAIL  unexpected: ${e && e.message}`);
  process.exit(1);
});
