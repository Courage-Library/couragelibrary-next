#!/usr/bin/env node
/**
 * MUSTCOVER-FALLBACK-REMOVAL (owner, 2026-12-04; was the SYLLABUS-MAP-1 B3 PRE/POST reader-switch gate) — live gate
 * SYLLABUS-MAP-B3-READER-LIVE (READ ONLY: service-role selects, no write, no transaction). The REAL lesson generator
 * (LessonAuthoringService.generator, services/lessons/lesson-authoring.service.ts transpiled as it is) renders the full
 * LESSON prompt for EVERY node with a master outline (taxonomy_node_outlines). MUST COVER comes ONLY from that row:
 *   R-0 the master outlines: >= 147 rows (the one-time B3 copy; new exams add rows), every row has at least one line
 *   R-1 every generator call succeeds and reads the master row (counted through a transparent proxy)
 *   R-2 the prompt's MUST COVER block = mustCoverBlock(the master lines, case-insensitive de-dup, capped), exactly once
 *   Negative controls (a proxy over the service-role client changes ONLY the master read, one node each):
 *   N-1 the master read ERRORS          → the generator FAILS visibly (DB_ERROR, the outline message), no prompt
 *   N-2 the master row removed          → the prompt has NO MUST COVER block (that node has no outline)
 *   N-3 one master line altered         → R-2's comparison FAILS
 *   N-4 the master lines reordered      → R-2's comparison FAILS
 *   R-0 after: the master outlines unchanged
 * Run: node scripts/live/test_syllabus_map_b3_reader.cjs   (the project database, read only)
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
const MIN_ROWS = 147; // the one-time B3 copy (2026-12-03); new exams' outlines add rows
const ACTOR = 'system:syllabus-map-b3-reader-gate';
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
  return { svc: load(SERVICE, source).LessonAuthoringService, L: load('lib/prompts/lesson-prompt.ts') };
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
  const src = fs.readFileSync(path.join(ROOT, SERVICE), 'utf8');
  const { svc: GEN, L } = loadService(src);
  const failedMsg = (src.match(/const MUST_COVER_READ_FAILED = "([^"]+)";/) || [])[1];
  check('setup: the service has no unit-outline fallback and names its read-failure message', !/mustCoverFromUnits\(/.test(src) && Boolean(failedMsg));

  // ------------------------------------------------------------------ R-0
  const { data: master, error: mErr } = await sb.from('taxonomy_node_outlines').select('node_id, items').order('node_id');
  const lines = (master || []).reduce((n, r) => n + (r.items || []).length, 0);
  const empty = (master || []).filter((r) => !Array.isArray(r.items) || !r.items.length).length;
  check(`R-0 master outlines: >= ${MIN_ROWS} rows, none empty`, !mErr && master.length >= MIN_ROWS && empty === 0, mErr ? mErr.code : `${(master || []).length} rows / ${lines} lines, ${empty} empty`);
  if (mErr || !master.length) {
    console.log(`\nSYLLABUS-MAP-B3-READER-LIVE: ${passed}/${passed + failed} passed`);
    process.exit(1);
  }
  const masterOf = new Map(master.map((r) => [r.node_id, r.items]));
  const expectBlock = (items) => {
    const out = [];
    const seen = new Set();
    for (const x of items || []) {
      if (typeof x !== 'string' || seen.has(x.toLowerCase()) || out.length >= L.MUST_COVER_MAX) continue;
      seen.add(x.toLowerCase());
      out.push(x);
    }
    return L.mustCoverBlock(out);
  };
  /** R-2's comparison: the prompt holds the expected block exactly once, and exactly one MUST COVER heading */
  const blockOk = (prompt, items) => {
    const want = expectBlock(items);
    return Boolean(want) && prompt.split(want).length === 2 && prompt.split(L.MUST_COVER_HEADING).length === 2;
  };

  // ------------------------------------------------------------------ R-1 / R-2
  const masterHits = new Set();
  const counting = proxyClient(sb, (nodeId, r) => {
    if (r && r.data && Array.isArray(r.data.items) && r.data.items.length) masterHits.add(nodeId);
    return r;
  });
  const render = async (client, nodeId) => {
    currentClient = client;
    const r = await GEN.generator(nodeId);
    return r.success ? { ok: true, prompt: r.data.prompt } : { ok: false, code: r.code, error: r.error };
  };
  // the pool runs calls in parallel and the client is a module-level value: every pooled call uses the SAME counting
  // proxy; the negative controls below run one at a time, after the pool
  const rows = await pool(master.map((r) => r.node_id), async (id) => ({ id, out: await render(counting, id) })).catch((e) => {
    console.log(`FAIL  unexpected: ${e && e.message}`);
    process.exit(1);
  });
  const notOk = rows.filter((x) => !x.out.ok);
  check(`R-1 ${rows.length} / ${master.length} generator calls succeed`, rows.length === master.length && notOk.length === 0, notOk.slice(0, 5).map((x) => `${x.id.slice(0, 8)} ${x.out.code}`).join(', '));
  check(`R-1 the master row was read for ${masterHits.size} / ${master.length} nodes`, masterHits.size === master.length);
  const bad = rows.filter((x) => x.out.ok && !blockOk(x.out.prompt, masterOf.get(x.id)));
  check(`R-2 ${rows.length - notOk.length - bad.length} / ${master.length} prompts: MUST COVER = the master lines, exactly once`, bad.length === 0 && notOk.length === 0,
    bad.slice(0, 5).map((x) => `${x.id.slice(0, 8)} ${sha(x.out.prompt)}`).join(', '));
  const bytes = rows.reduce((n, x) => n + (x.out.prompt ? Buffer.byteLength(x.out.prompt) : 0), 0);
  console.log(`      ${rows.length} prompts, ${bytes} bytes; digest ${sha(rows.map((x) => x.out.prompt || '').join('\u0000'))}`);

  // ------------------------------------------------------------------ negative controls
  const one = rows.find((x) => x.out.ok);
  const multi = rows.find((x) => x.out.ok && new Set((masterOf.get(x.id) || []).map((l) => l.toLowerCase())).size >= 2);
  const withChange = (nodeId, change) => proxyClient(sb, (id, r) => (id === nodeId ? change(r) : r));
  const n1 = await render(withChange(one.id, () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } })), one.id);
  check('N-1 the master read errors → the generator FAILS visibly (DB_ERROR + the outline message), no prompt',
    !n1.ok && n1.code === 'DB_ERROR' && n1.error === failedMsg && n1.prompt === undefined, JSON.stringify({ ok: n1.ok, code: n1.code }));
  const n2 = await render(withChange(one.id, (r) => ({ ...r, data: null })), one.id);
  check('N-2 the master row removed → the prompt has NO MUST COVER block', n2.ok && !n2.prompt.includes(L.MUST_COVER_HEADING), JSON.stringify({ ok: n2.ok }));
  const n3 = await render(withChange(one.id, (r) => ({ ...r, data: r.data && { ...r.data, items: [`${r.data.items[0]} (altered)`, ...r.data.items.slice(1)] } })), one.id);
  check('N-3 one master line altered → the R-2 comparison FAILS', n3.ok && !blockOk(n3.prompt, masterOf.get(one.id)));
  if (multi) {
    const n4 = await render(withChange(multi.id, (r) => ({ ...r, data: r.data && { ...r.data, items: [...r.data.items].reverse() } })), multi.id);
    check('N-4 the master lines reordered → the R-2 comparison FAILS', n4.ok && !blockOk(n4.prompt, masterOf.get(multi.id)));
  } else check('N-4 a node with 2+ distinct master lines exists for the reorder control', false);

  // ------------------------------------------------------------------ R-0 after
  const { data: after } = await sb.from('taxonomy_node_outlines').select('node_id, items').order('node_id');
  check('R-0 after: the master outlines are unchanged (read-only gate)', JSON.stringify(after) === JSON.stringify(master));

  console.log(`\nSYLLABUS-MAP-B3-READER-LIVE: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.log(`FAIL  unexpected: ${e && e.message}`);
  process.exit(1);
});
