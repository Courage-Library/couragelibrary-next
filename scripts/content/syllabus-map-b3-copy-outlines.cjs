#!/usr/bin/env node
/**
 * SYLLABUS-MAP-1 B3 step 1 (owner 2026-12-03) — COPY the exam-unit outlines to the master outlines.
 * docs/syllabus/SYLLABUS_MAP_1_DESIGN.md §E / §G B3. Data only: no migration, no reader change (the reader switch is a
 * separate release after this copy is verified in production).
 *
 * For every master node the LESSON prompt reader gives MUST COVER lines for today, the SAME lines (the REAL reader,
 * mustCoverFor in services/lessons/lesson-authoring.service.ts, run unchanged on the committed data) are written to
 * taxonomy_node_outlines through the existing audited fn_taxonomy_outline_set (138), source MIGRATED_FROM_EXAM, actor
 * SYSTEM (actor id NULL, e-mail "system:syllabus-map-b3" — never the owner's account). ONE transaction (safeBegin);
 * without --apply it ROLLS BACK (dry run); with --apply it commits ONLY when every check passed.
 * The table has no column for the source exam / version (and the audit row keeps only items + source): the per-node
 * source version id is printed in the report and written to the local report file instead.
 *
 * Checks (all inside the transaction, before the commit decision):
 *   C-1 plan: exactly EXPECT nodes / lines (147 / 512, baseline 2026-12-03); every node an active, non-internal TOPIC or
 *       SUBTOPIC; ≤ 30 lines; every line valid for fn_outline_lines_valid; no master outline on these nodes yet
 *   C-2 write: every call reports changed = true
 *   C-3 the master rows: EXPECT rows / lines; per node items = the reader's lines (same order); source MIGRATED_FROM_EXAM;
 *       updated_by NULL; updated_by_email = the system actor
 *   C-4 audit: exactly one TAXONOMY_OUTLINE_SET row per node, actor_id NULL, actor_email = the system actor
 *   C-5 rerun: the same calls again → changed = false for all; no new audit row; the rows unchanged
 *   C-6 untouched: the SSC CGL and SSC GD versions / units (metadata.outlines included) / mappings, the master nodes and
 *       aliases hash the same before and after; the GD DRAFT is still DRAFT
 *   C-7 the reader after the copy (still the unit metadata today) gives the same lines as before
 * Run: node scripts/content/syllabus-map-b3-copy-outlines.cjs [--apply]
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const { pgClient, supabaseAdmin } = require('../db/safe-net.cjs');
const { safeBegin } = require('../db/live-safety.cjs'); // LIVE-LOCK-SWEEP: the one safe BEGIN

const ROOT = path.resolve(__dirname, '..', '..');
const ACTOR = 'system:syllabus-map-b3';
const SOURCE = 'MIGRATED_FROM_EXAM';
const EXPECT = { nodes: 147, lines: 512 }; // the B3 Step 0 baseline (read-only, 2026-12-03)
const OUTLINE_MAX = 30;
const READER_FILE = 'services/lessons/lesson-authoring.service.ts';

/**
 * The REAL reader: the service source transpiled unchanged, with ONE line appended that exports the readers.
 * SYLLABUS-MAP-1 B3 reader switch: the copy's reader is mustCoverFromUnits (the legacy unit-outline reader, body
 * unchanged); name = 'mustCoverFor' gives the master-first reader (INTAKE-ASSIST-1 L-01).
 */
function loadReader(overrideSource, name = 'mustCoverFromUnits') {
  const file = path.join(ROOT, READER_FILE);
  const src = (overrideSource ?? fs.readFileSync(file, 'utf8')) + '\nexport { mustCoverFor, mustCoverFromUnits };\n';
  const stubs = {
    'server-only': {}, // EXAM-INTAKE-E2: the generator imports exam-membership (server-only)
    '@/lib/auth/require-admin': { guardAdminAction: async () => ({ ok: false }) },
    '@/lib/supabase/server': { createAdminServerSupabaseClient: () => { throw new Error('B3: the reader gets its client as an argument'); } },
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
  return load(READER_FILE, src)[name];
}

/** fn_outline_lines_valid (138), mirrored: 1–30 lines, each trimmed, 1–200 characters, one line, no duplicate (case-insensitive) */
function linesValid(items) {
  if (!Array.isArray(items) || items.length < 1 || items.length > OUTLINE_MAX) return false;
  if (items.some((l) => typeof l !== 'string' || l !== l.trim() || l.length < 1 || l.length > 200 || /[\r\n\t]/.test(l))) return false;
  return new Set(items.map((l) => l.toLowerCase())).size === items.length;
}

/** C-1: what must hold before anything is written. plan = [{ nodeId, nodeType, active, internal, lines, existing }] */
function planProblems(plan, expect = EXPECT) {
  const out = [];
  const lines = plan.reduce((a, p) => a + p.lines.length, 0);
  if (plan.length !== expect.nodes) out.push(`${plan.length} nodes, expected ${expect.nodes}`);
  if (lines !== expect.lines) out.push(`${lines} lines, expected ${expect.lines}`);
  for (const p of plan) {
    if (!['TOPIC', 'SUBTOPIC'].includes(p.nodeType)) out.push(`${p.nodeId}: a ${p.nodeType} cannot hold an outline`);
    if (!p.active || p.internal) out.push(`${p.nodeId}: inactive or internal`);
    if (!linesValid(p.lines)) out.push(`${p.nodeId}: ${p.lines.length} line(s) the outline table refuses`);
    if (p.existing) out.push(`${p.nodeId}: already has a master outline (${p.existing.source})`);
  }
  return out;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function main() {
  const APPLY = process.argv.includes('--apply');
  const reader = loadReader();
  const sb = supabaseAdmin();
  const c = pgClient();
  c.on('error', () => {});
  await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  let fails = 0;
  const check = (name, ok, detail = '') => {
    if (!ok) fails++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  };
  const report = { mode: APPLY ? 'APPLY' : 'DRY_RUN', at: new Date().toISOString(), actor: ACTOR, source: SOURCE, nodes: [] };
  // the exam-side rows that must not change (CGL + GD: versions, units incl. metadata.outlines, mappings), the master tree
  const HASHES = `
    with ex as (select id from public.exams where slug in ('ssc-cgl', 'ssc-gd-constable')),
         ver as (select v.* from public.exam_syllabus_versions v where v.exam_id in (select id from ex)),
         nod as (select n.* from public.exam_syllabus_nodes n where n.syllabus_version_id in (select id from ver)),
         map as (select m.* from public.exam_syllabus_canonical_mappings m where m.syllabus_node_id in (select id from nod))
    select (select md5(coalesce(string_agg(ver::text, '|' order by id), '')) from ver) versions,
           (select md5(coalesce(string_agg(nod::text, '|' order by id), '')) from nod) units,
           (select md5(coalesce(string_agg(coalesce(metadata->'outlines', 'null'::jsonb)::text, '|' order by id), '')) from nod) unit_outlines,
           (select md5(coalesce(string_agg(map::text, '|' order by syllabus_node_id, canonical_node_id), '')) from map) mappings,
           (select md5(string_agg(t::text, '|' order by id)) from public.canonical_taxonomy_nodes t) master_nodes,
           (select md5(coalesce(string_agg(a::text, '|' order by a.id), '')) from public.taxonomy_node_aliases a) aliases,
           (select string_agg(e.slug || ':' || v.status || ':' || v.id, ',' order by e.slug, v.id) from ver v join public.exams e on e.id = v.exam_id) version_states`;
  try {
    await safeBegin(c);
    const before = (await q(HASHES))[0];

    // the nodes the reader serves lines for today: every node mapped to a PUBLISHED / DRAFT unit that keeps an outline for it
    const cands = await q(`
      select distinct n.id, n.node_type, n.is_active, n.is_internal
        from public.exam_syllabus_canonical_mappings m
        join public.exam_syllabus_nodes u on u.id = m.syllabus_node_id
        join public.exam_syllabus_versions v on v.id = u.syllabus_version_id and v.status in ('PUBLISHED', 'DRAFT')
        join public.canonical_taxonomy_nodes n on n.id = m.canonical_node_id
       where jsonb_typeof(u.metadata->'outlines'->(n.id::text)->'items') = 'array'
       order by n.id`);
    const src = await q(`
      select m.canonical_node_id node_id, string_agg(distinct v.id::text || ' (' || e.slug || ' ' || v.status || ')', ', ') versions
        from public.exam_syllabus_canonical_mappings m
        join public.exam_syllabus_nodes u on u.id = m.syllabus_node_id
        join public.exam_syllabus_versions v on v.id = u.syllabus_version_id and v.status in ('PUBLISHED', 'DRAFT')
        join public.exams e on e.id = v.exam_id
       where jsonb_typeof(u.metadata->'outlines'->(m.canonical_node_id::text)->'items') = 'array'
       group by 1`);
    const srcOf = new Map(src.map((r) => [r.node_id, r.versions]));
    const existing = new Map((await q(`select node_id, source, items from public.taxonomy_node_outlines`)).map((r) => [r.node_id, r]));
    const plan = [];
    for (const n of cands) plan.push({ nodeId: n.id, nodeType: n.node_type, active: n.is_active, internal: n.is_internal, lines: await reader({ supabase: sb }, n.id), existing: existing.get(n.id) || null });
    const probs = planProblems(plan);
    check(`C-1 plan: ${plan.length} nodes / ${plan.reduce((a, p) => a + p.lines.length, 0)} lines from the real reader; all valid, none has a master outline yet`, probs.length === 0, probs.slice(0, 5).join(' | '));
    const auditBefore = (await q(`select count(*)::int n from public.admin_audit_logs where action_type = 'TAXONOMY_OUTLINE_SET'`))[0].n;

    if (!probs.length) {
      // write
      let changed = 0;
      for (const p of plan) {
        const r = (await q(`select public.fn_taxonomy_outline_set($1, $2::text[], $3, NULL, $4) r`, [p.nodeId, p.lines, SOURCE, ACTOR]))[0].r;
        if (r && r.changed === true && r.lines === p.lines.length) changed++;
        report.nodes.push({ node_id: p.nodeId, lines: p.lines.length, source_versions: srcOf.get(p.nodeId) || null });
      }
      check(`C-2 write: ${changed} of ${plan.length} calls changed the node`, changed === plan.length);

      // the master rows
      const rows = await q(`select node_id, node_type, items, source, updated_by, updated_by_email, updated_at from public.taxonomy_node_outlines order by node_id`);
      const byId = new Map(rows.map((r) => [r.node_id, r]));
      const lines = rows.reduce((a, r) => a + r.items.length, 0);
      const mismatch = plan.filter((p) => !byId.has(p.nodeId) || !same(byId.get(p.nodeId).items, p.lines)).map((p) => p.nodeId);
      const badMeta = rows.filter((r) => r.source !== SOURCE || r.updated_by !== null || r.updated_by_email !== ACTOR).length;
      check(`C-3 master rows: ${rows.length} rows / ${lines} lines; per node equal to the reader's lines, in order; source ${SOURCE}; actor ${ACTOR}`, rows.length === EXPECT.nodes && lines === EXPECT.lines && mismatch.length === 0 && badMeta === 0, JSON.stringify({ mismatch: mismatch.slice(0, 3), badMeta }));

      // audit
      const audit = await q(`select target_id, actor_id, actor_email, new_value->>'source' src from public.admin_audit_logs
                              where action_type = 'TAXONOMY_OUTLINE_SET' order by created_at desc, id desc limit $1`, [plan.length + 5]);
      const auditAfter = (await q(`select count(*)::int n from public.admin_audit_logs where action_type = 'TAXONOMY_OUTLINE_SET'`))[0].n;
      const mine = audit.filter((a) => a.actor_email === ACTOR);
      const targets = new Set(mine.map((a) => a.target_id));
      check(`C-4 audit: ${auditAfter - auditBefore} TAXONOMY_OUTLINE_SET rows, one per node, actor id NULL, actor ${ACTOR}, source ${SOURCE}`,
        auditAfter - auditBefore === plan.length && mine.length === plan.length && targets.size === plan.length && plan.every((p) => targets.has(p.nodeId)) && mine.every((a) => a.actor_id === null && a.src === SOURCE),
        JSON.stringify({ added: auditAfter - auditBefore, mine: mine.length }));

      // rerun = no-op
      let again = 0;
      for (const p of plan) {
        const r = (await q(`select public.fn_taxonomy_outline_set($1, $2::text[], $3, NULL, $4) r`, [p.nodeId, p.lines, SOURCE, ACTOR]))[0].r;
        if (r && r.changed === false) again++;
      }
      const auditRerun = (await q(`select count(*)::int n from public.admin_audit_logs where action_type = 'TAXONOMY_OUTLINE_SET'`))[0].n;
      const rows2 = await q(`select node_id, items, source, updated_by, updated_by_email, updated_at from public.taxonomy_node_outlines order by node_id`);
      check(`C-5 rerun: ${again} of ${plan.length} calls changed nothing; no new audit row; the rows unchanged`, again === plan.length && auditRerun === auditAfter && same(rows2, rows.map(({ node_type, ...r }) => r)));

      // untouched
      const after = (await q(HASHES))[0];
      const diff = Object.keys(before).filter((k) => before[k] !== after[k]);
      const gdDraft = (after.version_states || '').split(',').filter((s) => s.startsWith('ssc-gd-constable:'));
      check('C-6 untouched: CGL + GD versions, units, unit metadata.outlines, mappings, master nodes and aliases hash the same; the GD DRAFT is still DRAFT',
        diff.length === 0 && gdDraft.length === 1 && gdDraft[0].startsWith('ssc-gd-constable:DRAFT:'), JSON.stringify({ changed: diff, gd: gdDraft.length }));

      // the reader still answers the same (it reads committed unit metadata; the copy changes nothing it reads)
      let readerSame = 0;
      for (const p of plan) if (same(await reader({ supabase: sb }, p.nodeId), p.lines)) readerSame++;
      check(`C-7 the reader after the copy: ${readerSame} of ${plan.length} nodes give the same lines`, readerSame === plan.length);
    }

    if (APPLY && fails === 0) await c.query('COMMIT');
    else await c.query('ROLLBACK');
  } catch (e) {
    fails++;
    console.log(`FAIL  stopped: ${e.code || ''} ${e.message}`);
    await c.query('ROLLBACK').catch(() => {});
  } finally {
    await c.end().catch(() => {});
  }
  report.result = fails ? 'FAILED (rolled back)' : APPLY ? 'COMMITTED' : 'DRY RUN OK (rolled back)';
  const file = path.join(os.tmpdir(), `syllabus-map-b3-copy-${report.mode.toLowerCase()}-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify(report, null, 2));
  const versions = [...new Set(report.nodes.map((n) => n.source_versions))];
  console.log(`\nsource versions: ${versions.length ? versions.join(' ; ') : 'none'}`);
  console.log(`B3 copy: ${report.result} (report: ${path.basename(file)} in the temp folder)`);
  process.exit(fails ? 1 : 0);
}

module.exports = { ACTOR, SOURCE, EXPECT, loadReader, linesValid, planProblems };
if (require.main === module) main();
