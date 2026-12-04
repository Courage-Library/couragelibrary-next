#!/usr/bin/env node
/**
 * EXAM-INTAKE-1 E2 (screens 2–4, readers by explicit mappings, 308s) — DB gate EXAM-INTAKE-E2-LIVE. READ ONLY: service-role
 * selects and read RPCs, no write, no transaction. The REAL TypeScript readers are loaded as they are (transpiled); the
 * only stubs: "server-only", next/cache (no cache), the server client (= the service-role client) and the admin guard.
 *   L-0 E2 adds NO migration (the newest is 154) and changes NO database function: fn_exam_course_outline,
 *       fn_exam_syllabus_read_model, fn_taxonomy_outline_set hash to 154's definitions
 *   L-1 SSC CGL course + read model unchanged by E2: every reader of the course / read model is byte-identical to main;
 *       the CGL course and read model are read through those RPCs (counts reported) and mapped 147 SUBTOPIC / 0 TOPIC
 *   L-2 explicit-mapping lesson-page rule on real data: for EVERY active exam with a published syllabus, every node of its
 *       course (fn_exam_course_outline) lists that exam on its lesson page (explicitExamUnits = the lesson page's reader)
 *       and no lesson-page exam is outside that exam's mapped ∪ CONCEPT-children set
 *   L-3 the topic of a mapped CGL subtopic (the topic itself unmapped) no longer lists SSC CGL (the old rule did): counted
 *   L-4 the exam topic route: a mapped CGL subtopic → the exam-topic page; its unmapped topic → 308 to /learn/<path>; a
 *       node of a subject CGL does not map at all → 404 (null)
 *   L-5 no new exam-data store: exams / exam_cycles / exam_patterns / pattern_sections / exam_selection_stages carry no
 *       E2 column and the 154 functions are the only E2 write path (registry check of their grants)
 * Run: node scripts/live/test_exam_intake_e2.cjs   (the project database, read only)
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const Module = require('module');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..', '..');
const { supabaseAdmin, pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));

const CGL = 'ssc-cgl';
const CGL_MAPPINGS = { SUBTOPIC: 147, TOPIC: 0 };
const POST_MD5 = { outline: 'dcbc19221086f4a467236df3d4e1937a', read_model: '171744f4444a87004331d4fbf9c80c71', outline_set: '301da216d208a265d334553cd0357bdd' };
const SIGS = { outline: 'public.fn_exam_course_outline(uuid,uuid,text)', read_model: 'public.fn_exam_syllabus_read_model(uuid,uuid)', outline_set: 'public.fn_taxonomy_outline_set(uuid,text[],text,uuid,text)' };
/** every reader of the course outline / read model (grep fn_exam_course_outline|fn_exam_syllabus_read_model) — must equal main */
const COURSE_READERS = [
  'services/learning/course.service.ts',
  'services/learning/coverage.service.ts',
  'services/exam-knowledge/exam-knowledge-candidate.service.ts',
  'services/exam-onboarding/exam-readiness.service.ts',
  'app/(site)/onboarding/page.tsx',
  'lib/landing/landing-data.ts',
  'lib/learning/course-structure.ts',
  'lib/syllabus/publish-impact.ts',
];
const CONCURRENCY = 6;

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 900)}`}`);
};
const md5 = (x) => crypto.createHash('md5').update(typeof x === 'string' ? x : JSON.stringify(x)).digest('hex');

// ---------------------------------------------------------------- the REAL readers, transpiled; 4 stubs
let SB = null;
const stub = (rel, exports) => {
  const f = rel.startsWith('/') || /^[A-Z]:/i.test(rel) ? rel : path.join(ROOT, rel);
  const m = new Module(f);
  m.loaded = true;
  m.exports = exports;
  require.cache[f] = m;
  return f;
};
const STUBS = {
  'server-only': stub(path.join(ROOT, '__e2_server_only__.js'), {}),
  'next/cache': stub(path.join(ROOT, '__e2_next_cache__.js'), { unstable_cache: (fn) => fn, revalidateTag: () => {}, revalidatePath: () => {} }),
};
stub('lib/supabase/server.ts', { createAdminServerSupabaseClient: () => SB, createServerSupabaseClient: async () => SB, createPublicServerSupabaseClient: () => SB });
stub('lib/auth/require-admin.ts', { guardAdminAction: async () => ({ ok: true, userId: null, userEmail: 'system:exam-intake-e2-gate' }) });
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (STUBS[request]) return STUBS[request];
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
require.extensions['.ts'] = require.extensions['.tsx'] = (module, filename) =>
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, filename);

async function pool(items, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k]);
    }
  }));
  return out;
}

(async () => {
  SB = supabaseAdmin();
  const M = require(path.join(ROOT, 'services/learning/exam-membership.service.ts'));
  const T = require(path.join(ROOT, 'services/learning/exam-topic.service.ts'));
  const pg = pgClient();
  await pg.connect();
  const q = async (s, p) => (await pg.query(s, p)).rows;
  try {
    // ---------------------------------------------------------------- L-0
    const migs = fs.readdirSync(path.join(ROOT, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
    check('L-0a E2 adds no migration: the newest is 154', /_154_/.test(migs[migs.length - 1]) || migs[migs.length - 1].includes('000154_'), migs[migs.length - 1]);
    const live = {};
    for (const [k, sig] of Object.entries(SIGS)) live[k] = (await q(`select md5(pg_get_functiondef($1::regprocedure)) m`, [sig]))[0].m;
    check('L-0b course outline / read model / outline_set = the 154 definitions (E2 changes no function)', Object.keys(POST_MD5).every((k) => live[k] === POST_MD5[k]), JSON.stringify(live));

    // ---------------------------------------------------------------- L-1
    let base = 'main';
    try {
      execFileSync('git', ['rev-parse', '--verify', '--quiet', 'refs/heads/main'], { cwd: ROOT, stdio: 'pipe' });
    } catch {
      base = 'origin/main';
    }
    const changed = COURSE_READERS.filter((f) => {
      try {
        const old = execFileSync('git', ['show', `${base}:${f}`], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8');
        return old.replace(/\r\n/g, '\n') !== fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
      } catch {
        return true;
      }
    });
    check(`L-1a every course / read-model reader byte-identical to ${base} (${COURSE_READERS.length} files)`, changed.length === 0, changed.join(', '));
    const cgl = (await q(`select id from public.exams where slug = $1`, [CGL]))[0];
    if (!cgl) throw new Error('SSC CGL missing');
    const maps = Object.fromEntries((await q(`select m.canonical_node_type t, count(*)::int n from public.exam_syllabus_canonical_mappings m
        join public.exam_syllabus_nodes sn on sn.id = m.syllabus_node_id join public.exam_syllabus_versions v on v.id = sn.syllabus_version_id
       where v.exam_id = $1 and v.status = 'PUBLISHED' and v.is_active group by 1`, [cgl.id])).map((r) => [r.t, r.n]));
    check(`L-1b SSC CGL PUBLISHED maps ${maps.SUBTOPIC || 0} SUBTOPIC / ${maps.TOPIC || 0} TOPIC (expected ${CGL_MAPPINGS.SUBTOPIC} / ${CGL_MAPPINGS.TOPIC})`, (maps.SUBTOPIC || 0) === CGL_MAPPINGS.SUBTOPIC && (maps.TOPIC || 0) === CGL_MAPPINGS.TOPIC, JSON.stringify(maps));
    const cglEn = (await SB.rpc('fn_exam_course_outline', { p_exam_id: cgl.id, p_language: 'en' })).data;
    const cglRm = (await q(`select public.fn_exam_syllabus_read_model($1, null) r`, [cgl.id]))[0].r;
    const lessonsOf = (o) => (o && Array.isArray(o.chapters) ? o.chapters.flatMap((c) => c.lessons || []) : []);
    check('L-1c SSC CGL course and read model readable through their RPCs', cglEn && cglEn.state === 'AVAILABLE' && cglRm && cglRm.state === 'AVAILABLE' && Array.isArray(cglRm.nodes) && cglRm.nodes.length > 0, JSON.stringify({ c: cglEn && cglEn.state, r: cglRm && cglRm.state }));
    console.log(`INFO  L-1 SSC CGL course: ${lessonsOf(cglEn).length} lessons in ${(cglEn.chapters || []).length} chapters (md5 ${md5(cglEn).slice(0, 10)}); read model md5 ${md5(cglRm).slice(0, 10)}`);

    // ---------------------------------------------------------------- L-2 every exam's course ⇒ its lesson pages list it
    const exams = await q(`select distinct e.id, e.slug, e.title from public.exams e join public.exam_syllabus_versions v on v.exam_id = e.id
       where e.is_active and v.status = 'PUBLISHED' and v.is_active order by e.slug`);
    const nodeMeta = new Map();
    const courseOf = new Map();
    for (const e of exams) {
      const o = (await SB.rpc('fn_exam_course_outline', { p_exam_id: e.id, p_language: 'en' })).data;
      const ls = lessonsOf(o);
      courseOf.set(e.id, new Set(ls.map((l) => l.node_id)));
      for (const l of ls) nodeMeta.set(l.node_id, null);
    }
    const ids = [...nodeMeta.keys()];
    for (let k = 0; k < ids.length; k += 200) {
      for (const r of await q(`select id, node_type, parent_id, hierarchy_path from public.canonical_taxonomy_nodes where id = any($1::uuid[])`, [ids.slice(k, k + 200)])) nodeMeta.set(r.id, r);
    }
    const t0 = Date.now();
    const listed = new Map();
    await pool(ids, async (id) => {
      const n = nodeMeta.get(id);
      const units = await M.explicitExamUnits(SB, { id, nodeType: n.node_type, parentId: n.parent_id });
      listed.set(id, new Set(units.map((u) => u.examId)));
    });
    const missing = [];
    const extra = [];
    for (const e of exams) for (const id of courseOf.get(e.id)) if (!listed.get(id).has(e.id)) missing.push(`${e.slug}:${nodeMeta.get(id).hierarchy_path}`);
    for (const [id, set] of listed) for (const ex of set) if (courseOf.has(ex) && !courseOf.get(ex).has(id)) extra.push(`${exams.find((e) => e.id === ex)?.slug}:${nodeMeta.get(id).hierarchy_path}`);
    check(`L-2a every course node of ${exams.length} exam(s) lists its exam on the lesson page (${ids.length} nodes, ${Math.round((Date.now() - t0) / 1000)} s)`, missing.length === 0, missing.slice(0, 10).join('; '));
    check('L-2b no lesson page lists an exam whose course does not hold the node (lessons + explicit rule agree)', extra.length === 0, extra.slice(0, 10).join('; '));

    // ---------------------------------------------------------------- L-3 / L-4 the topic of a mapped subtopic
    const topics = await q(`select distinct t.id, t.hierarchy_path
        from public.exam_syllabus_canonical_mappings m
        join public.exam_syllabus_nodes sn on sn.id = m.syllabus_node_id
        join public.exam_syllabus_versions v on v.id = sn.syllabus_version_id and v.exam_id = $1 and v.status = 'PUBLISHED' and v.is_active
        join public.canonical_taxonomy_nodes s on s.id = m.canonical_node_id and s.node_type = 'SUBTOPIC' and s.is_active
        join public.canonical_taxonomy_nodes t on t.id = s.parent_id and t.node_type = 'TOPIC' and t.is_active and not t.is_internal
       where not exists (select 1 from public.exam_syllabus_canonical_mappings m2 join public.exam_syllabus_nodes sn2 on sn2.id = m2.syllabus_node_id
                          join public.exam_syllabus_versions v2 on v2.id = sn2.syllabus_version_id and v2.exam_id = $1 and v2.status = 'PUBLISHED' and v2.is_active
                         where m2.canonical_node_id = t.id)
       order by t.hierarchy_path`, [cgl.id]);
    const stillListed = [];
    await pool(topics, async (t) => {
      const u = await M.explicitExamUnits(SB, { id: t.id, nodeType: 'TOPIC', parentId: null }, cgl.id);
      if (u.length) stillListed.push(t.hierarchy_path);
    });
    check(`L-3 ${topics.length} unmapped CGL topic(s) above mapped subtopics no longer list SSC CGL (the old rule did)`, topics.length > 0 && stillListed.length === 0, `topics ${topics.length}; still listed: ${stillListed.slice(0, 8).join('; ')}`);

    const seg = (p) => p.split('.');
    // a mapped subtopic with a servable lesson (so the master page exists)
    const pageSub = (await q(`select s.hierarchy_path from public.fn_servable_node_lessons() l join public.canonical_taxonomy_nodes s on s.id = l.node_id
        where s.node_type = 'SUBTOPIC' and s.id = any($1::uuid[]) order by 1 limit 1`, [[...courseOf.get(cgl.id)]]))[0];
    const lessonTopic = (await q(`select t.hierarchy_path from public.fn_servable_node_lessons() l join public.canonical_taxonomy_nodes t on t.id = l.node_id
        where t.id = any($1::uuid[]) order by 1 limit 1`, [topics.map((t) => t.id)]))[0];
    const unrelated = (await q(`select n.hierarchy_path from public.fn_servable_node_lessons() l join public.canonical_taxonomy_nodes n on n.id = l.node_id
        where n.is_active and not n.is_internal and n.root_subject_id not in (
          select c.root_subject_id from public.exam_syllabus_canonical_mappings m join public.exam_syllabus_nodes sn on sn.id = m.syllabus_node_id
            join public.exam_syllabus_versions v on v.id = sn.syllabus_version_id and v.exam_id = $1 and v.status = 'PUBLISHED' and v.is_active
            join public.canonical_taxonomy_nodes c on c.id = m.canonical_node_id where c.root_subject_id is not null)
        order by 1 limit 1`, [cgl.id]))[0];
    if (pageSub) {
      const r = await T.resolveExamTopic(CGL, seg(pageSub.hierarchy_path));
      check('L-4a a mapped CGL subtopic → the exam-topic page', r && r.kind === 'page', JSON.stringify(r && { kind: r.kind }));
    } else check('L-4a a mapped CGL subtopic with a lesson exists', false, 'none');
    if (lessonTopic) {
      const r = await T.resolveExamTopic(CGL, seg(lessonTopic.hierarchy_path));
      check('L-4b its unmapped topic → 308 to its /learn page', r && r.kind === 'learn' && r.href === `/learn/${seg(lessonTopic.hierarchy_path).join('/')}`, JSON.stringify(r && (r.kind === 'learn' ? r : { kind: r.kind })));
    } else console.log('INFO  L-4b no unmapped CGL topic has its own lesson page: the 308 is covered by the server-checks run');
    if (unrelated) {
      const r = await T.resolveExamTopic(CGL, seg(unrelated.hierarchy_path));
      check('L-4c a node of a subject CGL does not map → 404 (null)', r === null, JSON.stringify(r && { kind: r.kind }));
    } else console.log('INFO  L-4c no lesson outside the CGL subjects');

    // ---------------------------------------------------------------- L-5
    const cols = await q(`select table_name, column_name from information_schema.columns where table_schema = 'public'
        and table_name in ('exams','exam_cycles','exam_patterns','pattern_sections','exam_selection_stages') and column_name ~ '(intake|e2_)'`);
    check('L-5a the exam-setup tables carry no intake column (no new exam-data store)', cols.length === 0, JSON.stringify(cols));
    const grants = await q(`select p.proname, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth, has_function_privilege('anon', p.oid, 'EXECUTE') anon
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
       where p.proname in ('fn_syllabus_exam_draft_open','fn_syllabus_exam_intake_create','fn_syllabus_exam_intake_set_outline_action','fn_syllabus_exam_intake_import')`);
    check('L-5b the E2 write path = the 4 service-role-only 154 functions', grants.length === 4 && grants.every((g) => !g.auth && !g.anon), JSON.stringify(grants));
  } catch (e) {
    check('gate ran', false, e && e.message);
  } finally {
    await pg.end().catch(() => {});
  }
  console.log(`\nEXAM-INTAKE-E2-LIVE: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
